import { randomUUID } from "node:crypto";
import { DomainError } from "@saas/domain";
import { type Kysely, sql } from "kysely";
import { limitLockWait, withRetries } from "./retries.js";
import type { AdjustmentReason, CatalogStatus, MovementKind, Schema, TrackingMode } from "./schema.js";
import type { Access } from "./tenant-administration.js";
import type { TenantAccess, TenantTransaction } from "./tenant-access.js";

/** Diseño F1-B8. Lee con `saas_app` y RLS; toda escritura es una función de `guard` (§5). Cantidades como texto, con la escala del elemento. */

export interface InventoryItem {
  id: string;
  productId: string; productName: string; variantId: string | null; variantName: string | null;
  /** Estado comercial del producto directo o de la variante. */
  itemStatus: CatalogStatus;
  quantityScale: number; trackingMode: TrackingMode; isAvailable: boolean | null;
  quantityOnHand: string | null; quantityReserved: string | null;
  /** Existente menos reservado; no se guarda (§3.1). Nulo en un inventario simple. */
  quantityAvailable: string | null;
  version: number; createdAt: Date; updatedAt: Date;
}

export interface Movement {
  id: string; inventoryId: string; inventoryVersion: number; kind: MovementKind;
  quantityBefore: string | null; difference: string | null; quantityAfter: string | null; availableAfter: boolean | null;
  reason: AdjustmentReason | null; actorId: string; createdAt: Date;
}

export type Adjustment =
  | { inventoryId: string; kind: "adjustment"; quantity: string; reason: AdjustmentReason }
  | { inventoryId: string; kind: "count"; quantity: string; expectedVersion: number };
export type TrackingChange = { mode: "quantified"; quantity: string } | { mode: "simple"; isAvailable: boolean };

export interface InventoryFilter {
  cursor?: string | undefined; limit: number; trackingMode?: TrackingMode | undefined;
  /** Disponible: simple marcado disponible, o cuantificado con disponible mayor que 0. */
  availability?: "available" | "unavailable" | undefined;
  productId?: string | undefined; status?: CatalogStatus | undefined;
}
export interface MovementFilter {
  cursor?: string | undefined; limit: number; inventoryId?: string | undefined; kind?: MovementKind | undefined;
  from?: Date | undefined; to?: Date | undefined;
}

/** Cada operación exige su capacidad en la misma transacción. */
export interface Inventory {
  inventories(access: Access, filter: InventoryFilter): Promise<{ items: InventoryItem[]; nextCursor: string | null }>;
  inventory(access: Access, id: string): Promise<InventoryItem>;
  movements(access: Access, filter: MovementFilter): Promise<{ movements: Movement[]; nextCursor: string | null }>;
  /** `replayed`: la misma clave con el mismo contenido ya estaba aplicada; nada cambió (§5.2). */
  adjust(access: Access, adjustment: Adjustment, idempotencyKey: string): Promise<{ movement: Movement; inventory: InventoryItem; replayed: boolean }>;
  setTracking(access: Access, id: string, change: TrackingChange, version: number): Promise<InventoryItem>;
  setAvailability(access: Access, id: string, isAvailable: boolean, version: number): Promise<InventoryItem>;
}

type Db = Kysely<Schema>;
const notFound = () => new DomainError("not_found", "not_found", "El recurso no existe.");
const found = <T>(row: T | undefined): T => {
  if (row === undefined) throw notFound();
  return row;
};

/** Inventario con su elemento: el producto directo, o la variante y su producto. */
const inventoriesOf = (trx: Db, tenantId: string) =>
  trx.selectFrom("app.inventory as i")
    .leftJoin("app.product_variants as v", (j) => j.onRef("v.tenant_id", "=", "i.tenant_id").onRef("v.id", "=", "i.variant_id"))
    .innerJoin("app.products as p", (j) => j.onRef("p.tenant_id", "=", "i.tenant_id").on((eb) => eb("p.id", "=", eb.fn.coalesce("i.product_id", "v.product_id"))))
    .select([
      "i.id", "p.id as productId", "p.name as productName", "v.id as variantId", "v.name as variantName",
      sql<CatalogStatus>`coalesce(v.status, p.status)`.as("itemStatus"), "i.quantity_scale as quantityScale", "i.tracking_mode as trackingMode",
      "i.is_available as isAvailable", sql<string | null>`round(i.quantity_on_hand, i.quantity_scale)::text`.as("quantityOnHand"),
      sql<string | null>`round(i.quantity_reserved, i.quantity_scale)::text`.as("quantityReserved"),
      sql<string | null>`round(i.quantity_on_hand - i.quantity_reserved, i.quantity_scale)::text`.as("quantityAvailable"),
      "i.version", "i.created_at as createdAt", "i.updated_at as updatedAt",
    ])
    .where("i.tenant_id", "=", tenantId);

const movementsOf = (trx: Db, tenantId: string) =>
  trx.selectFrom("app.inventory_movements as m")
    .innerJoin("app.inventory as i", (j) => j.onRef("i.tenant_id", "=", "m.tenant_id").onRef("i.id", "=", "m.inventory_id"))
    .select([
      "m.id", "m.inventory_id as inventoryId", "m.inventory_version as inventoryVersion", "m.kind",
      sql<string | null>`round(m.quantity_before, i.quantity_scale)::text`.as("quantityBefore"),
      sql<string | null>`round(m.difference, i.quantity_scale)::text`.as("difference"),
      sql<string | null>`round(m.quantity_after, i.quantity_scale)::text`.as("quantityAfter"),
      "m.available_after as availableAfter", "m.reason", "m.actor_id as actorId", "m.created_at as createdAt",
    ])
    .where("m.tenant_id", "=", tenantId);

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const invalidCursor = () => new DomainError("validation_error", "invalid_cursor", "El cursor no es válido.");
/** El cursor solo lleva lo necesario para ordenar. Con RLS, uno de otro comercio no muestra nada. */
const encodeCursor = (parts: string[]) => Buffer.from(JSON.stringify(parts)).toString("base64url");
function decodeCursor(cursor: string): [string, string, string] {
  let value: unknown;
  try { value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")); } catch { value = undefined; }
  if (Array.isArray(value) && value.length === 3 && value.every((v) => typeof v === "string")) {
    const [a, b, c] = value.map(String);
    if (a !== undefined && b !== undefined && c !== undefined && UUID.test(c)) return [a, b, c];
  }
  throw invalidCursor();
}

const actor = (access: Access) => access.user.userId;
const readInventory = async ({ trx, tenantId }: TenantTransaction, id: string) => found(await inventoriesOf(trx, tenantId).where("i.id", "=", id).executeTakeFirst());
const readMovement = async ({ trx, tenantId }: TenantTransaction, id: string) => found(await movementsOf(trx, tenantId).where("m.id", "=", id).executeTakeFirst());

export function createInventory(tenants: TenantAccess, onRetry: (error: unknown) => void): Inventory {
  /** Una escritura: capacidad, espera máxima por bloqueo y el mismo identificador de operación en cada intento. */
  const write = async <T>(access: Access, work: (tx: TenantTransaction, operation: string) => Promise<T>) => {
    const operation = randomUUID();
    return withRetries(async () => tenants.asMember(access, "inventory.adjust", async (tx) => {
      await limitLockWait(tx.trx);
      return work(tx, operation);
    }), onRetry);
  };
  const view = async <T>(access: Access, work: (tx: TenantTransaction) => Promise<T>) => tenants.asMember(access, "commerce.view", work);

  return {
    inventories: async (access, filter) => view(access, async ({ trx, tenantId }) => {
      let query = inventoriesOf(trx, tenantId);
      if (filter.trackingMode !== undefined) query = query.where("i.tracking_mode", "=", filter.trackingMode);
      if (filter.productId !== undefined) query = query.where("p.id", "=", filter.productId);
      if (filter.status !== undefined) query = query.where(sql<CatalogStatus>`coalesce(v.status, p.status)`, "=", filter.status);
      if (filter.availability !== undefined) {
        const available = sql<boolean>`coalesce(i.is_available, i.quantity_on_hand - i.quantity_reserved > 0)`;
        query = query.where(available, "=", filter.availability === "available");
      }
      if (filter.cursor !== undefined) {
        const [product, variant, id] = decodeCursor(filter.cursor);
        query = query.where(sql<boolean>`(p.name, coalesce(v.name, ''), i.id) > (${product}, ${variant}, ${id}::uuid)`);
      }
      const rows = await query.orderBy("p.name").orderBy(sql`coalesce(v.name, '')`).orderBy("i.id").limit(filter.limit + 1).execute();
      const items = rows.slice(0, filter.limit);
      const last = items.at(-1);
      return { items, nextCursor: rows.length > filter.limit && last !== undefined ? encodeCursor([last.productName, last.variantName ?? "", last.id]) : null };
    }),
    inventory: async (access, id) => view(access, async (tx) => readInventory(tx, id)),

    movements: async (access, filter) => view(access, async ({ trx, tenantId }) => {
      let query = movementsOf(trx, tenantId);
      if (filter.inventoryId !== undefined) query = query.where("m.inventory_id", "=", filter.inventoryId);
      if (filter.kind !== undefined) query = query.where("m.kind", "=", filter.kind);
      if (filter.from !== undefined) query = query.where("m.created_at", ">=", filter.from);
      if (filter.to !== undefined) query = query.where("m.created_at", "<", filter.to);
      if (filter.cursor !== undefined) {
        const [at, tag, id] = decodeCursor(filter.cursor);
        const date = new Date(at);
        if (tag !== "m" || Number.isNaN(date.getTime())) throw invalidCursor();
        // Microsegundos: la fecha del cursor es la de PostgreSQL, en texto, sin pasar por Date.
        query = query.where(sql<boolean>`(m.created_at, m.id) < (${at}::timestamptz, ${id}::uuid)`);
      }
      const rows = await query.select(sql<string>`m.created_at::text`.as("cursorAt"))
        .orderBy("m.created_at", "desc").orderBy("m.id", "desc").limit(filter.limit + 1).execute();
      const page = rows.slice(0, filter.limit);
      const last = page.at(-1);
      return {
        // `cursorAt` sobra en la respuesta, pero las rutas solo copian los campos del contrato.
        movements: page,
        nextCursor: rows.length > filter.limit && last !== undefined ? encodeCursor([last.cursorAt, "m", last.id]) : null,
      };
    }),

    adjust: async (access, adjustment, idempotencyKey) => write(access, async (tx, operation) => {
      const reason = adjustment.kind === "adjustment" ? adjustment.reason : null;
      const expected = adjustment.kind === "count" ? adjustment.expectedVersion : null;
      const { rows } = await sql<{ id: string }>`select guard.adjust_inventory(${actor(access)}::uuid, ${adjustment.inventoryId}::uuid, ${adjustment.kind}::text,
        ${adjustment.quantity}::numeric, ${reason}::text, ${expected}::integer, ${idempotencyKey}::text, ${operation}::uuid, ${access.requestId}::uuid) id`.execute(tx.trx);
      const movement = await readMovement(tx, found(rows[0]).id);
      const origin = await tx.trx.selectFrom("app.inventory_movements").select("operation_id").where("tenant_id", "=", tx.tenantId).where("id", "=", movement.id)
        .executeTakeFirstOrThrow();
      return { movement, inventory: await readInventory(tx, movement.inventoryId), replayed: origin.operation_id !== operation };
    }),
    setTracking: async (access, id, change, version) => write(access, async (tx, operation) => {
      const quantity = change.mode === "quantified" ? change.quantity : null;
      const isAvailable = change.mode === "simple" ? change.isAvailable : null;
      await sql`select guard.set_inventory_tracking(${actor(access)}::uuid, ${id}::uuid, ${change.mode}::text, ${quantity}::numeric, ${isAvailable}::boolean,
        ${version}::integer, ${operation}::uuid, ${access.requestId}::uuid)`.execute(tx.trx);
      return readInventory(tx, id);
    }),
    setAvailability: async (access, id, isAvailable, version) => write(access, async (tx, operation) => {
      await sql`select guard.set_inventory_availability(${actor(access)}::uuid, ${id}::uuid, ${isAvailable}::boolean, ${version}::integer, ${operation}::uuid,
        ${access.requestId}::uuid)`.execute(tx.trx);
      return readInventory(tx, id);
    }),
  };
}
