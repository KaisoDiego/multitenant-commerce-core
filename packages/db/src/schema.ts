import type { MembershipRole } from "@saas/domain";
import type { Generated } from "kysely";

export type MembershipStatus = "active" | "suspended" | "revoked";
export type TenantStatus = "active" | "suspended";
/** `expired` no se guarda: se deduce de la hora. */
export type SupportGrantStatus = "requested" | "approved" | "rejected" | "closed" | "expired";
export type InvitationStatus = "pending" | "accepted" | "revoked" | "expired";
export type CatalogStatus = "active" | "inactive";
export type SaleMode = "direct" | "variants";
export type Unit = "unit" | "kg" | "g" | "l" | "ml";
export type TrackingMode = "simple" | "quantified";
export type MovementKind = "adjustment" | "count" | "tracking_started" | "tracking_stopped";
export type AdjustmentReason = "restock" | "shrinkage" | "return" | "correction" | "other";

/** Solo las columnas que alguna credencial de ejecución puede leer. Cuáles ve cada una lo decide la base. */
export interface Schema {
  "app.tenants": {
    id: Generated<string>;
    name: string;
    slug: string;
    status: TenantStatus;
    is_public: Generated<boolean>;
    timezone: string;
    currency: string;
    version: Generated<number>;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
  };
  "app.categories": {
    tenant_id: string;
    id: string;
    name: string;
    description: string | null;
    display_order: number;
    status: CatalogStatus;
    version: number;
    created_at: Date;
    updated_at: Date;
  };
  /** Los decimales llegan como texto, sin pasar por coma flotante. */
  "app.products": {
    tenant_id: string;
    id: string;
    category_id: string | null;
    name: string;
    description: string | null;
    sale_mode: SaleMode;
    unit: Unit | null;
    quantity_scale: number | null;
    quantity_step: string | null;
    price: string | null;
    currency: string;
    currency_minor_units: number;
    status: CatalogStatus;
    is_published: boolean;
    version: number;
    created_at: Date;
    updated_at: Date;
  };
  "app.product_variants": {
    tenant_id: string;
    id: string;
    product_id: string;
    sale_mode: "variants";
    name: string;
    unit: Unit;
    quantity_scale: number;
    quantity_step: string;
    price: string;
    currency: string;
    currency_minor_units: number;
    status: CatalogStatus;
    version: number;
    created_at: Date;
    updated_at: Date;
  };
  /** Diseño F1-B8 §3. Cantidades como texto. */
  "app.inventory": {
    tenant_id: string;
    id: string;
    product_id: string | null;
    product_mode: "direct" | null;
    variant_id: string | null;
    quantity_scale: number;
    tracking_mode: TrackingMode;
    is_available: boolean | null;
    quantity_on_hand: string | null;
    quantity_reserved: string | null;
    version: number;
    created_at: Date;
    updated_at: Date;
  };
  "app.inventory_movements": {
    tenant_id: string;
    id: string;
    inventory_id: string;
    inventory_version: number;
    kind: MovementKind;
    quantity_before: string | null;
    difference: string | null;
    quantity_after: string | null;
    available_after: boolean | null;
    reason: AdjustmentReason | null;
    actor_id: string;
    operation_id: string;
    created_at: Date;
  };
  "app.catalog_skus": {
    tenant_id: string;
    id: string;
    sku: string;
    sku_key: string;
    product_id: string | null;
    product_mode: "direct" | null;
    variant_id: string | null;
  };
  "app.memberships": {
    tenant_id: string;
    id: Generated<string>;
    user_id: string;
    role: MembershipRole;
    status: MembershipStatus;
    version: Generated<number>;
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
  };
  "app.platform_admins": { user_id: string; status: "active" | "removed" };
  "app.support_grants": {
    tenant_id: string;
    id: string;
    requested_by: string;
    reason: string;
    scopes: string[];
    duration_minutes: number;
    status: Exclude<SupportGrantStatus, "expired">;
    created_at: Date;
    request_expires_at: Date;
    decided_by: string | null;
    decided_at: Date | null;
    expires_at: Date | null;
    closed_at: Date | null;
  };
  "app.invitations": {
    tenant_id: string;
    id: string;
    email: string | null;
    role: MembershipRole;
    status: InvitationStatus;
    invited_by: string;
    accepted_by: string | null;
    expires_at: Date;
    created_at: Date;
  };
  "app.audit_logs": {
    tenant_id: string | null;
    number: string;
    id: string;
    occurred_at: Date;
    actor_type: string;
    actor_id: string | null;
    action: string;
    object_type: string;
    object_id: string;
    result: string;
    operation_id: string | null;
    request_id: string | null;
    reason: string | null;
    context: string | null;
  };
  "app.integrations": {
    tenant_id: string;
    id: Generated<string>;
    provider: string;
    external_id: string;
    status: "active" | "suspended" | "revoked";
    created_at: Generated<Date>;
    updated_at: Generated<Date>;
  };
}
