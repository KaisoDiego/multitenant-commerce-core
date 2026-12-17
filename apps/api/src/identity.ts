import type { Auth } from "@saas/auth";
import type { Catalog, Inventory, Invitations, TenantAccess, TenantAdministration } from "@saas/db";

export interface Identity {
  auth: Auth;
  tenants: Pick<TenantAccess, "membershipsOf">;
  administration: TenantAdministration;
  invitations: Invitations;
  catalog: Catalog;
  inventory: Inventory;
  /** Orígenes exactos del panel. */
  allowedOrigins: readonly string[];
}

export const API_PREFIX = "/api/v1";
export const AUTH_PREFIX = `${API_PREFIX}/auth`;
