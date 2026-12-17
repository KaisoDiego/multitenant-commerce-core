import { z } from "zod";
import { CatalogStatusSchema } from "./catalog.js";

/** Contratos del inventario (diseño F1-B8, §7 y §8). Estrictos: un campo desconocido es un error (ENT-006 D42). */

export const InventoryParamsSchema = z.strictObject({ tenant: z.uuid(), inventory: z.uuid() });

export const TrackingModeSchema = z.enum(["simple", "quantified"]);
export const MovementKindSchema = z.enum(["adjustment", "count", "tracking_started", "tracking_stopped"]);
/** Lista cerrada, sin texto libre (decisión 7). */
export const AdjustmentReasonSchema = z.enum(["restock", "shrinkage", "return", "correction", "other"]);

/** Cantidades como texto decimal, nunca como número de coma flotante (§8). La escala del elemento la comprueba la base. */
const Quantity = z.string().regex(/^\d{1,9}(\.\d{1,3})?$/);
const SignedQuantity = z.string().regex(/^-?\d{1,9}(\.\d{1,3})?$/);
/** Cabecera `Idempotency-Key` (§5.2). */
export const IdempotencyKeySchema = z.string().regex(/^[A-Za-z0-9_-]{8,128}$/);

/** `adjustment`: suma o resta, con motivo y sin versión. `count`: cantidad contada, con la versión leída (§5.4). */
export const AdjustmentRequestSchema = z.discriminatedUnion("kind", [
  z.strictObject({ inventory_id: z.uuid(), kind: z.literal("adjustment"), quantity: SignedQuantity, reason: AdjustmentReasonSchema }),
  z.strictObject({ inventory_id: z.uuid(), kind: z.literal("count"), quantity: Quantity, expected_version: z.number().int().min(1) }),
]);
export const TrackingRequestSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("quantified"), quantity: Quantity }),
  z.strictObject({ mode: z.literal("simple"), is_available: z.boolean() }),
]);
export const AvailabilityRequestSchema = z.strictObject({ is_available: z.boolean() });

const Page = { cursor: z.string().max(500).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) };
export const InventoryListQuerySchema = z.strictObject({
  ...Page, tracking_mode: TrackingModeSchema.optional(), availability: z.enum(["available", "unavailable"]).optional(),
  product_id: z.uuid().optional(), status: CatalogStatusSchema.optional(),
});
export const MovementListQuerySchema = z.strictObject({
  ...Page, inventory_id: z.uuid().optional(), kind: MovementKindSchema.optional(), from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});

export const InventorySchema = z.strictObject({
  id: z.uuid(), product_id: z.uuid(), product_name: z.string(), variant_id: z.uuid().nullable(), variant_name: z.string().nullable(),
  item_status: CatalogStatusSchema, quantity_scale: z.number().int(), tracking_mode: TrackingModeSchema, is_available: z.boolean().nullable(),
  quantity_on_hand: z.string().nullable(), quantity_reserved: z.string().nullable(), quantity_available: z.string().nullable(),
  version: z.number().int(), created_at: z.iso.datetime(), updated_at: z.iso.datetime(),
});
export type InventoryResponse = z.infer<typeof InventorySchema>;
export const InventoryListResponseSchema = z.strictObject({ inventory: z.array(InventorySchema), next_cursor: z.string().nullable() });
export type InventoryListResponse = z.infer<typeof InventoryListResponseSchema>;

export const MovementSchema = z.strictObject({
  id: z.uuid(), inventory_id: z.uuid(), inventory_version: z.number().int(), kind: MovementKindSchema,
  quantity_before: z.string().nullable(), difference: z.string().nullable(), quantity_after: z.string().nullable(), available_after: z.boolean().nullable(),
  reason: AdjustmentReasonSchema.nullable(), actor_id: z.uuid(), created_at: z.iso.datetime(),
});
export type MovementResponse = z.infer<typeof MovementSchema>;
export const MovementListResponseSchema = z.strictObject({ movements: z.array(MovementSchema), next_cursor: z.string().nullable() });
export type MovementListResponse = z.infer<typeof MovementListResponseSchema>;
export const AdjustmentResponseSchema = z.strictObject({ movement: MovementSchema, inventory: InventorySchema });
export type AdjustmentResponse = z.infer<typeof AdjustmentResponseSchema>;
