import { randomUUID } from "node:crypto";
import { DomainError } from "@saas/domain";
import { type ExpressionBuilder, type Kysely, sql } from "kysely";
import { limitLockWait, withRetries } from "./retries.js";
import type { CatalogStatus, SaleMode, Schema, Unit } from "./schema.js";
import type { Access } from "./tenant-administration.js";
import type { TenantAccess, TenantTransaction } from "./tenant-access.js";

/** Diseño F1-B7. Lee con `saas_app` y RLS; toda escritura es una función de `guard` (§2). */

export interface Category {
  id: string; name: string; description: string | null; displayOrder: number; status: CatalogStatus; version: number; createdAt: Date; updatedAt: Date;
}
export interface QuantityRules { unit: Unit; quantityScale: number; quantityStep: string; price: string }
export interface Product {
  id: string; categoryId: string | null; name: string; description: string | null; saleMode: SaleMode;
  unit: Unit | null; quantityScale: number | null; quantityStep: string | null; price: string | null; currency: string; sku: string | null;
  status: CatalogStatus; isPublished: boolean; version: number; createdAt: Date; updatedAt: Date;
}
export interface Variant extends QuantityRules {
  id: string; productId: string; name: string; currency: string; sku: string | null; status: CatalogStatus; version: number; createdAt: Date; updatedAt: Date;
}

/** `undefined`: no cambia. `null`: se quita. */
export interface CategoryChange { name?: string | undefined; description?: string | null | undefined; displayOrder?: number | undefined }
/** Cada campo de las reglas de cantidad, opcional. */
type QuantityChange = { [K in keyof QuantityRules]?: QuantityRules[K] | undefined };
export interface ProductChange extends QuantityChange {
  saleMode?: SaleMode | undefined; categoryId?: string | null | undefined; name?: string | undefined; description?: string | null | undefined;
  sku?: string | null | undefined;
}
export interface VariantChange extends QuantityChange { name?: string | undefined; sku?: string | null | undefined }
export type NewProduct =
  | ({ saleMode: "direct"; categoryId?: string | null | undefined; name: string; description?: string | null | undefined; sku?: string | null | undefined } & QuantityRules)
  | { saleMode: "variants"; categoryId?: string | null | undefined; name: string; description?: string | null | undefined };
export interface NewVariant extends QuantityRules { name: string; sku?: string | null | undefined }

export interface ProductFilter {
  cursor?: string | undefined; limit: number; categoryId?: string | undefined; status?: CatalogStatus | undefined;
  published?: boolean | undefined; saleMode?: SaleMode | undefined; text?: string | undefined;
}

/** Cada operación exige su capacidad en la misma transacción. Los cambios exigen la versión leída. */
export interface Catalog {
  categories(access: Access, filter: { status?: CatalogStatus | undefined }): Promise<Category[]>;
  category(access: Access, id: string): Promise<Category>;
  createCategory(access: Access, input: { name: string; description?: string | null | undefined; displayOrder?: number | undefined }): Promise<Category>;
  updateCategory(access: Access, id: string, change: CategoryChange, version: number): Promise<Category>;
  setCategoryState(access: Access, id: string, status: CatalogStatus, version: number): Promise<Category>;

  products(access: Access, filter: ProductFilter): Promise<{ products: Product[]; nextCursor: string | null }>;
  product(access: Access, id: string): Promise<Product & { variants: Variant[] }>;
  createProduct(access: Access, input: NewProduct): Promise<Product>;
  updateProduct(access: Access, id: string, change: ProductChange, version: number): Promise<Product>;
  setProductState(access: Access, id: string, status: CatalogStatus, version: number): Promise<Product>;
  setProductPublication(access: Access, id: string, published: boolean, version: number): Promise<Product>;

  variants(access: Access, productId: string, filter: { status?: CatalogStatus | undefined }): Promise<Variant[]>;
  variant(access: Access, productId: string, id: string): Promise<Variant>;
  createVariant(access: Access, productId: string, input: NewVariant): Promise<Variant>;
  updateVariant(access: Access, productId: string, id: string, change: VariantChange, version: number): Promise<Variant>;
  setVariantState(access: Access, productId: string, id: string, status: CatalogStatus, version: number): Promise<Variant>;
}

const notFound = () => new DomainError("not_found", "not_found", "El recurso no existe.");
const LIMITS = { categories: 500, variants: 200 } as const;

type Db = Kysely<Schema>;

const categoriesOf = (trx: Db, tenantId: string) =>
  trx.selectFrom("app.categories").select([
    "id", "name", "description", "display_order as displayOrder", "status", "version", "created_at as createdAt", "updated_at as updatedAt",
  ]).where("tenant_id", "=", tenantId);

/** El precio, con los decimales de su moneda; la cantidad, con los de su escala. */
const skuOf = (eb: ExpressionBuilder<Schema, "app.products">, tenantId: string) =>
  eb.selectFrom("app.catalog_skus as s").select("s.sku").where("s.tenant_id", "=", tenantId).whereRef("s.product_id", "=", "app.products.id").as("sku");

const productsOf = (trx: Db, tenantId: string) =>
  trx.selectFrom("app.products").select((eb) => [
    "id", "category_id as categoryId", "name", "description", "sale_mode as saleMode", "unit", "quantity_scale as quantityScale",
    sql<string | null>`round(quantity_step, quantity_scale)::text`.as("quantityStep"), sql<string | null>`round(price, currency_minor_units)::text`.as("price"),
    "currency", skuOf(eb, tenantId), "status", "is_published as isPublished", "version", "created_at as createdAt", "updated_at as updatedAt",
  ]).where("tenant_id", "=", tenantId);

const variantsOf = (trx: Db, tenantId: string, productId: string) =>
  trx.selectFrom("app.product_variants").select((eb) => [
    "id", "product_id as productId", "name", "unit", "quantity_scale as quantityScale",
    sql<string>`round(quantity_step, quantity_scale)::text`.as("quantityStep"), sql<string>`round(price, currency_minor_units)::text`.as("price"),
    "currency",
    eb.selectFrom("app.catalog_skus as s").select("s.sku").where("s.tenant_id", "=", tenantId).whereRef("s.variant_id", "=", "app.product_variants.id").as("sku"),
    "status", "version", "created_at as createdAt", "updated_at as updatedAt",
  ]).where("tenant_id", "=", tenantId).where("product_id", "=", productId);

const found = <T>(row: T | undefined): T => {
  if (row === undefined) throw notFound();
  return row;
};

/** El cursor solo lleva nombre e identificador. Con RLS, uno de otro comercio no muestra nada. */
const encodeCursor = (p: { name: string; id: string }) => Buffer.from(JSON.stringify([p.name, p.id])).toString("base64url");
function decodeCursor(cursor: string): [string, string] {
  let value: unknown;
  try { value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")); } catch { value = undefined; }
  if (Array.isArray(value) && value.length === 2 && typeof value[0] === "string" && typeof value[1] === "string"
      && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value[1])) return [value[0], value[1]];
  throw new DomainError("validation_error", "invalid_cursor", "El cursor no es válido.");
}

/** Comodines buscados como texto. */
const likePattern = (text: string) => `%${text.replaceAll(/[\\%_]/g, String.raw`\$&`)}%`;

const actor = (access: Access) => access.user.userId;
const readCategory = async ({ trx, tenantId }: TenantTransaction, id: string) => found(await categoriesOf(trx, tenantId).where("id", "=", id).executeTakeFirst());
const readProduct = async ({ trx, tenantId }: TenantTransaction, id: string) => found(await productsOf(trx, tenantId).where("id", "=", id).executeTakeFirst());
const readVariant = async ({ trx, tenantId }: TenantTransaction, productId: string, id: string) =>
  found(await variantsOf(trx, tenantId, productId).where("id", "=", id).executeTakeFirst());

export function createCatalog(tenants: TenantAccess, onRetry: (error: unknown) => void): Catalog {
  /** Una escritura: capacidad, espera máxima por bloqueo y el mismo identificador de operación en cada intento. */
  const write = async <T>(access: Access, capability: "products.manage" | "products.publish", work: (tx: TenantTransaction, operation: string) => Promise<T>) => {
    const operation = randomUUID();
    return withRetries(async () => tenants.asMember(access, capability, async (tx) => {
      await limitLockWait(tx.trx);
      return work(tx, operation);
    }), onRetry);
  };
  const view = async <T>(access: Access, work: (tx: TenantTransaction) => Promise<T>) => tenants.asMember(access, "commerce.view", work);

  return {
    categories: async (access, { status }) => view(access, async ({ trx, tenantId }) => {
      let query = categoriesOf(trx, tenantId);
      if (status !== undefined) query = query.where("status", "=", status);
      return query.orderBy("display_order").orderBy("name").orderBy("id").limit(LIMITS.categories).execute();
    }),
    category: async (access, id) => view(access, async (tx) => readCategory(tx, id)),

    createCategory: async (access, input) => write(access, "products.manage", async (tx, operation) => {
      const { rows } = await sql<{ id: string }>`select guard.create_category(${actor(access)}::uuid, ${input.name}::text, ${input.description ?? null}::text,
        ${input.displayOrder ?? 0}::integer, ${operation}::uuid, ${access.requestId}::uuid) id`.execute(tx.trx);
      return readCategory(tx, found(rows[0]).id);
    }),
    updateCategory: async (access, id, change, version) => write(access, "products.manage", async (tx, operation) => {
      const current = await readCategory(tx, id);
      await sql`select guard.update_category(${actor(access)}::uuid, ${id}::uuid, ${change.name ?? current.name}::text,
        ${change.description === undefined ? current.description : change.description}::text, ${change.displayOrder ?? current.displayOrder}::integer,
        ${version}::integer, ${operation}::uuid, ${access.requestId}::uuid)`.execute(tx.trx);
      return readCategory(tx, id);
    }),
    setCategoryState: async (access, id, status, version) => write(access, "products.manage", async (tx, operation) => {
      await sql`select guard.set_category_state(${actor(access)}::uuid, ${id}::uuid, ${status}::text, ${version}::integer, ${operation}::uuid, ${access.requestId}::uuid)`.execute(tx.trx);
      return readCategory(tx, id);
    }),

    products: async (access, filter) => view(access, async ({ trx, tenantId }) => {
      let query = productsOf(trx, tenantId);
      if (filter.categoryId !== undefined) query = query.where("category_id", "=", filter.categoryId);
      if (filter.status !== undefined) query = query.where("status", "=", filter.status);
      if (filter.published !== undefined) query = query.where("is_published", "=", filter.published);
      if (filter.saleMode !== undefined) query = query.where("sale_mode", "=", filter.saleMode);
      if (filter.text !== undefined) {
        const pattern = likePattern(filter.text);
        query = query.where((eb) => eb.or([
          eb("name", "ilike", pattern),
          eb.exists(eb.selectFrom("app.catalog_skus as s").select("s.id").where("s.tenant_id", "=", tenantId)
            .whereRef("s.product_id", "=", "app.products.id").where("s.sku", "ilike", pattern)),
          eb.exists(eb.selectFrom("app.catalog_skus as s").innerJoin("app.product_variants as v", (j) => j.onRef("v.tenant_id", "=", "s.tenant_id").onRef("v.id", "=", "s.variant_id"))
            .select("s.id").where("s.tenant_id", "=", tenantId).whereRef("v.product_id", "=", "app.products.id").where("s.sku", "ilike", pattern)),
        ]));
      }
      if (filter.cursor !== undefined) {
        const [name, id] = decodeCursor(filter.cursor);
        query = query.where((eb) => eb(eb.refTuple("name", "id"), ">", eb.tuple(name, id)));
      }
      const rows = await query.orderBy("name").orderBy("id").limit(filter.limit + 1).execute();
      const products = rows.slice(0, filter.limit);
      const last = products.at(-1);
      return { products, nextCursor: rows.length > filter.limit && last !== undefined ? encodeCursor(last) : null };
    }),
    product: async (access, id) => view(access, async (tx) => {
      const product = await readProduct(tx, id);
      const variants = await variantsOf(tx.trx, tx.tenantId, id).orderBy("name").orderBy("id").limit(LIMITS.variants).execute();
      return { ...product, variants };
    }),

    createProduct: async (access, input) => write(access, "products.manage", async (tx, operation) => {
      const direct = input.saleMode === "direct" ? input : undefined;
      const { rows } = await sql<{ id: string }>`select guard.create_product(${actor(access)}::uuid, ${input.categoryId ?? null}::uuid, ${input.name}::text,
        ${input.description ?? null}::text, ${input.saleMode}::text, ${direct?.unit ?? null}::text, ${direct?.quantityScale ?? null}::integer,
        ${direct?.quantityStep ?? null}::numeric, ${direct?.price ?? null}::numeric, ${direct?.sku ?? null}::text, ${operation}::uuid, ${access.requestId}::uuid) id`.execute(tx.trx);
      return readProduct(tx, found(rows[0]).id);
    }),
    updateProduct: async (access, id, change, version) => write(access, "products.manage", async (tx, operation) => {
      const current = await readProduct(tx, id);
      const pick = <K extends keyof ProductChange & keyof Product>(key: K) => (change[key] === undefined ? current[key] : change[key]);
      await sql`select guard.update_product(${actor(access)}::uuid, ${id}::uuid, ${change.saleMode ?? current.saleMode}::text, ${pick("categoryId")}::uuid,
        ${pick("name")}::text, ${pick("description")}::text, ${pick("unit")}::text, ${pick("quantityScale")}::integer, ${pick("quantityStep")}::numeric,
        ${pick("price")}::numeric, ${pick("sku")}::text, ${version}::integer, ${operation}::uuid, ${access.requestId}::uuid)`.execute(tx.trx);
      return readProduct(tx, id);
    }),
    setProductState: async (access, id, status, version) => write(access, "products.manage", async (tx, operation) => {
      await sql`select guard.set_product_state(${actor(access)}::uuid, ${id}::uuid, ${status}::text, ${version}::integer, ${operation}::uuid, ${access.requestId}::uuid)`.execute(tx.trx);
      return readProduct(tx, id);
    }),
    setProductPublication: async (access, id, published, version) => write(access, "products.publish", async (tx, operation) => {
      await sql`select guard.set_product_publication(${actor(access)}::uuid, ${id}::uuid, ${published}::boolean, ${version}::integer, ${operation}::uuid,
        ${access.requestId}::uuid)`.execute(tx.trx);
      return readProduct(tx, id);
    }),

    variants: async (access, productId, { status }) => view(access, async (tx) => {
      await readProduct(tx, productId);
      let query = variantsOf(tx.trx, tx.tenantId, productId);
      if (status !== undefined) query = query.where("status", "=", status);
      return query.orderBy("name").orderBy("id").limit(LIMITS.variants).execute();
    }),
    variant: async (access, productId, id) => view(access, async (tx) => readVariant(tx, productId, id)),

    createVariant: async (access, productId, input) => write(access, "products.manage", async (tx, operation) => {
      const { rows } = await sql<{ id: string }>`select guard.create_variant(${actor(access)}::uuid, ${productId}::uuid, ${input.name}::text, ${input.unit}::text,
        ${input.quantityScale}::integer, ${input.quantityStep}::numeric, ${input.price}::numeric, ${input.sku ?? null}::text, ${operation}::uuid,
        ${access.requestId}::uuid) id`.execute(tx.trx);
      return readVariant(tx, productId, found(rows[0]).id);
    }),
    updateVariant: async (access, productId, id, change, version) => write(access, "products.manage", async (tx, operation) => {
      const current = await readVariant(tx, productId, id);
      const pick = <K extends keyof VariantChange & keyof Variant>(key: K) => (change[key] === undefined ? current[key] : change[key]);
      await sql`select guard.update_variant(${actor(access)}::uuid, ${productId}::uuid, ${id}::uuid, ${pick("name")}::text, ${pick("unit")}::text,
        ${pick("quantityScale")}::integer, ${pick("quantityStep")}::numeric, ${pick("price")}::numeric, ${pick("sku")}::text, ${version}::integer,
        ${operation}::uuid, ${access.requestId}::uuid)`.execute(tx.trx);
      return readVariant(tx, productId, id);
    }),
    setVariantState: async (access, productId, id, status, version) => write(access, "products.manage", async (tx, operation) => {
      await sql`select guard.set_variant_state(${actor(access)}::uuid, ${productId}::uuid, ${id}::uuid, ${status}::text, ${version}::integer, ${operation}::uuid,
        ${access.requestId}::uuid)`.execute(tx.trx);
      return readVariant(tx, productId, id);
    }),
  };
}
