import {
  type AdjustmentResponse, AdjustmentRequestSchema, AvailabilityRequestSchema, InventoryListQuerySchema, type InventoryListResponse,
  InventoryParamsSchema, type InventoryResponse, MovementListQuerySchema, type MovementListResponse, type MovementResponse, TenantParamsSchema,
  TrackingRequestSchema,
} from "@saas/contracts";
import type { InventoryItem, Movement } from "@saas/db";
import { etag, expectedVersion, idempotencyKey, parseInput, tenantAccess, versioned } from "@saas/http";
import type { FastifyInstance } from "fastify";
import { API_PREFIX, type Identity } from "./identity.js";

/** Inventario (diseño F1-B8, §8). Ninguna ruta decide permisos: cada operación exige su capacidad. */

const path = (rest: string) => `${API_PREFIX}/tenants/:tenant/inventory${rest}`;
const iso = (d: Date) => d.toISOString();

const inventoryResponse = (i: InventoryItem): InventoryResponse => ({
  id: i.id, product_id: i.productId, product_name: i.productName, variant_id: i.variantId, variant_name: i.variantName, item_status: i.itemStatus,
  quantity_scale: i.quantityScale, tracking_mode: i.trackingMode, is_available: i.isAvailable, quantity_on_hand: i.quantityOnHand,
  quantity_reserved: i.quantityReserved, quantity_available: i.quantityAvailable, version: i.version, created_at: iso(i.createdAt), updated_at: iso(i.updatedAt),
});
const movementResponse = (m: Movement): MovementResponse => ({
  id: m.id, inventory_id: m.inventoryId, inventory_version: m.inventoryVersion, kind: m.kind, quantity_before: m.quantityBefore, difference: m.difference,
  quantity_after: m.quantityAfter, available_after: m.availableAfter, reason: m.reason, actor_id: m.actorId, created_at: iso(m.createdAt),
});

export function registerInventoryRoutes(app: FastifyInstance, { auth, inventory }: Pick<Identity, "auth" | "inventory">): void {
  const accessTo = tenantAccess(auth);

  app.get(path(""), async (request, reply): Promise<InventoryListResponse> => {
    const { tenant } = parseInput(TenantParamsSchema, request.params);
    const access = await accessTo(request, reply, tenant);
    const q = parseInput(InventoryListQuerySchema, request.query);
    const { items, nextCursor } = await inventory.inventories(access, {
      cursor: q.cursor, limit: q.limit, trackingMode: q.tracking_mode, availability: q.availability, productId: q.product_id, status: q.status,
    });
    return { inventory: items.map(inventoryResponse), next_cursor: nextCursor };
  });

  app.post(path("/adjustments"), async (request, reply): Promise<AdjustmentResponse> => {
    const { tenant } = parseInput(TenantParamsSchema, request.params);
    const access = await accessTo(request, reply, tenant);
    const key = idempotencyKey(request);
    const body = parseInput(AdjustmentRequestSchema, request.body);
    const { movement, inventory: item, replayed } = await inventory.adjust(access, body.kind === "adjustment"
      ? { inventoryId: body.inventory_id, kind: "adjustment", quantity: body.quantity, reason: body.reason }
      : { inventoryId: body.inventory_id, kind: "count", quantity: body.quantity, expectedVersion: body.expected_version }, key);
    reply.code(replayed ? 200 : 201);
    reply.header("etag", etag(item.version));
    return { movement: movementResponse(movement), inventory: inventoryResponse(item) };
  });

  app.get(path("/movements"), async (request, reply): Promise<MovementListResponse> => {
    const { tenant } = parseInput(TenantParamsSchema, request.params);
    const access = await accessTo(request, reply, tenant);
    const q = parseInput(MovementListQuerySchema, request.query);
    const { movements, nextCursor } = await inventory.movements(access, {
      cursor: q.cursor, limit: q.limit, inventoryId: q.inventory_id, kind: q.kind,
      from: q.from === undefined ? undefined : new Date(q.from), to: q.to === undefined ? undefined : new Date(q.to),
    });
    return { movements: movements.map(movementResponse), next_cursor: nextCursor };
  });

  app.get(path("/:inventory"), async (request, reply): Promise<InventoryResponse> => {
    const { tenant, inventory: id } = parseInput(InventoryParamsSchema, request.params);
    return versioned(reply, inventoryResponse(await inventory.inventory(await accessTo(request, reply, tenant), id)));
  });

  app.post(path("/:inventory/tracking"), async (request, reply): Promise<InventoryResponse> => {
    const { tenant, inventory: id } = parseInput(InventoryParamsSchema, request.params);
    const access = await accessTo(request, reply, tenant);
    const body = parseInput(TrackingRequestSchema, request.body);
    const version = expectedVersion(request);
    const change = body.mode === "quantified" ? { mode: "quantified" as const, quantity: body.quantity } : { mode: "simple" as const, isAvailable: body.is_available };
    return versioned(reply, inventoryResponse(await inventory.setTracking(access, id, change, version)));
  });

  app.post(path("/:inventory/availability"), async (request, reply): Promise<InventoryResponse> => {
    const { tenant, inventory: id } = parseInput(InventoryParamsSchema, request.params);
    const access = await accessTo(request, reply, tenant);
    const { is_available } = parseInput(AvailabilityRequestSchema, request.body);
    return versioned(reply, inventoryResponse(await inventory.setAvailability(access, id, is_available, expectedVersion(request))));
  });
}
