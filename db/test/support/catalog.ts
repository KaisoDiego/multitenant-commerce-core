import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { TestDatabase } from "./database.js";
import type { Call } from "./shop.js";

/** Lo que define un elemento vendible: producto directo o variante. */
export interface Sellable { unit?: string; scale?: number; step?: string; price?: string; sku?: string | null }
const sellable = (s: Sellable) => [s.unit ?? "unit", s.scale ?? 0, s.step ?? "1", s.price ?? "1000", s.sku ?? null];
type Product = Sellable & { category?: string | null; name?: string; description?: string | null };

/** Llamadas del catálogo tal como las hace `packages/db`, con valores completos. */
export const catalog = {
  createCategory: (actor: string, name: string, operation: string = randomUUID()): Call => ({
    text: "select guard.create_category($1, $2, $3, $4, $5, $6) r", values: [actor, name, null, 0, operation, randomUUID()],
  }),
  updateCategory: (actor: string, id: string, name: string, version = 1, operation: string = randomUUID(), description: string | null = null): Call => ({
    text: "select guard.update_category($1, $2, $3, $4, $5, $6, $7, $8) r", values: [actor, id, name, description, 0, version, operation, randomUUID()],
  }),
  categoryState: (actor: string, id: string, status: string, version = 1, operation: string = randomUUID()): Call => ({
    text: "select guard.set_category_state($1, $2, $3, $4, $5, $6) r", values: [actor, id, status, version, operation, randomUUID()],
  }),
  createDirect: (actor: string, p: Product = {}, operation: string = randomUUID()): Call => ({
    text: "select guard.create_product($1, $2, $3, $4, 'direct', $5, $6, $7, $8, $9, $10, $11) r",
    values: [actor, p.category ?? null, p.name ?? "Pan amasado", p.description ?? null, ...sellable(p), operation, randomUUID()],
  }),
  createWithVariants: (actor: string, name = "Polera", category: string | null = null, operation: string = randomUUID()): Call => ({
    text: "select guard.create_product($1, $2, $3, null, 'variants', null, null, null, null, null, $4, $5) r", values: [actor, category, name, operation, randomUUID()],
  }),
  /** Valores completos de un producto directo; `mode` es la modalidad que quien llama cree que tiene. */
  updateDirect: (actor: string, id: string, p: Product, version = 1, operation: string = randomUUID(), mode = "direct"): Call => ({
    text: "select guard.update_product($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) r",
    values: [actor, id, mode, p.category ?? null, p.name ?? "Pan amasado", p.description ?? null, ...sellable(p), version, operation, randomUUID()],
  }),
  updateWithVariants: (actor: string, id: string, name: string, version = 1, operation: string = randomUUID(), mode = "variants"): Call => ({
    text: "select guard.update_product($1, $2, $3, null, $4, null, null, null, null, null, null, $5, $6, $7) r", values: [actor, id, mode, name, version, operation, randomUUID()],
  }),
  productState: (actor: string, id: string, status: string, version = 1, operation: string = randomUUID()): Call => ({
    text: "select guard.set_product_state($1, $2, $3, $4, $5, $6) r", values: [actor, id, status, version, operation, randomUUID()],
  }),
  publication: (actor: string, id: string, published: boolean, version = 1, operation: string = randomUUID()): Call => ({
    text: "select guard.set_product_publication($1, $2, $3, $4, $5, $6) r", values: [actor, id, published, version, operation, randomUUID()],
  }),
  createVariant: (actor: string, product: string, name = "Talla M", s: Sellable = {}, operation: string = randomUUID()): Call => ({
    text: "select guard.create_variant($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) r", values: [actor, product, name, ...sellable(s), operation, randomUUID()],
  }),
  updateVariant: (actor: string, product: string, id: string, name: string, s: Sellable = {}, version = 1, operation: string = randomUUID()): Call => ({
    text: "select guard.update_variant($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) r", values: [actor, product, id, name, ...sellable(s), version, operation, randomUUID()],
  }),
  variantState: (actor: string, product: string, id: string, status: string, version = 1, operation: string = randomUUID()): Call => ({
    text: "select guard.set_variant_state($1, $2, $3, $4, $5, $6, $7) r", values: [actor, product, id, status, version, operation, randomUUID()],
  }),
  visibility: (actor: string, isPublic: boolean, version = 1, operation: string = randomUUID()): Call => ({
    text: "select guard.set_tenant_visibility($1, $2, $3, $4, $5) r", values: [actor, isPublic, version, operation, randomUUID()],
  }),
};

/** Clave de idempotencia nueva (F1-B8 §5.2). */
export const newKey = () => `k-${randomUUID()}`;

/** Llamadas del inventario tal como las hace `packages/db` (F1-B8 §5). */
export const stock = {
  adjust: (actor: string, inventory: string, quantity: string, reason = "restock", key: string = newKey(), operation: string = randomUUID()): Call => ({
    text: "select guard.adjust_inventory($1, $2, 'adjustment', $3, $4, null, $5, $6, $7) r", values: [actor, inventory, quantity, reason, key, operation, randomUUID()],
  }),
  count: (actor: string, inventory: string, quantity: string, version: number, key: string = newKey(), operation: string = randomUUID()): Call => ({
    text: "select guard.adjust_inventory($1, $2, 'count', $3, null, $4, $5, $6, $7) r", values: [actor, inventory, quantity, version, key, operation, randomUUID()],
  }),
  quantify: (actor: string, inventory: string, quantity: string, version: number, operation: string = randomUUID()): Call => ({
    text: "select guard.set_inventory_tracking($1, $2, 'quantified', $3, null, $4, $5, $6) r", values: [actor, inventory, quantity, version, operation, randomUUID()],
  }),
  simple: (actor: string, inventory: string, available: boolean, version: number, operation: string = randomUUID()): Call => ({
    text: "select guard.set_inventory_tracking($1, $2, 'simple', null, $3, $4, $5, $6) r", values: [actor, inventory, available, version, operation, randomUUID()],
  }),
  availability: (actor: string, inventory: string, available: boolean, version: number, operation: string = randomUUID()): Call => ({
    text: "select guard.set_inventory_availability($1, $2, $3, $4, $5, $6) r", values: [actor, inventory, available, version, operation, randomUUID()],
  }),
};

/** Inventario de un producto directo o de una variante. */
export async function inventoryOf(db: TestDatabase, item: string): Promise<string> {
  const [row] = await db.admin<{ id: string }>("select id from app.inventory where product_id = $1 or variant_id = $1", [item]);
  if (row === undefined) throw new Error("sin inventario");
  return row.id;
}
export interface InventoryRow { tracking_mode: string; is_available: boolean | null; quantity_on_hand: string | null; quantity_reserved: string | null; version: number }
export async function inventoryRow(db: TestDatabase, id: string): Promise<InventoryRow> {
  const [row] = await db.admin<InventoryRow>("select tracking_mode, is_available, trim_scale(quantity_on_hand)::text quantity_on_hand, trim_scale(quantity_reserved)::text quantity_reserved, version from app.inventory where id = $1", [id]);
  if (row === undefined) throw new Error("sin inventario");
  return row;
}

/**
 * Cada sentencia, con un rol dado, dentro de una transacción que se revierte. Devuelve `ok` o el código de cada
 * una: un punto de guardado por sentencia, para que un error no impida probar la siguiente.
 */
export async function asRole(admin: Pool, role: string, statements: (string | [string, unknown[]])[], prepare?: (c: PoolClient) => Promise<void>): Promise<string[]> {
  const c = await admin.connect();
  const codes: string[] = [];
  try {
    await c.query("begin");
    if (prepare) await prepare(c);
    await c.query(`set local role ${role}`);
    for (const s of statements) {
      const [text, values] = typeof s === "string" ? [s, []] : s;
      await c.query("savepoint s");
      codes.push(await c.query(text, values).then(async () => { await c.query("release savepoint s"); return "ok"; }, async (e: unknown) => {
        await c.query("rollback to savepoint s");
        return e instanceof Error && "code" in e && typeof e.code === "string" ? e.code : "error";
      }));
    }
    return codes;
  } finally {
    await c.query("rollback");
    c.release();
  }
}
