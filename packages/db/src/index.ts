import type { AccountOperations, Dependency, UserStates } from "@saas/application";
import { Kysely, PostgresDialect, sql } from "kysely";
import { createAccountOperations } from "./account-operations.js";
import { type Catalog, createCatalog } from "./catalog.js";
import { createInventory, type Inventory } from "./inventory.js";
import { createTenantDirectory, isActiveAdmin, type PlatformDatabase } from "./platform.js";
import { openPool, type PoolOptions } from "./pool.js";
import type { Schema } from "./schema.js";
import { createSupportAccess } from "./support-access.js";
import { createTenantAccess, type TenantAccess } from "./tenant-access.js";
import { createInvitations, createTenantAdministration, type Invitations, type TenantAdministration } from "./tenant-administration.js";

export { openPool, type PoolOptions } from "./pool.js";
export type { PlatformActor, PlatformDatabase, TenantDirectory, TenantSummary } from "./platform.js";
export type {
  AdjustmentReason, CatalogStatus, InvitationStatus, MembershipStatus, MovementKind, SaleMode, Schema, SupportGrantStatus, TenantStatus, TrackingMode, Unit,
} from "./schema.js";
export type { Adjustment, Inventory, InventoryFilter, InventoryItem, Movement, MovementFilter, TrackingChange } from "./inventory.js";
export type { Catalog, Category, CategoryChange, NewProduct, NewVariant, Product, ProductChange, ProductFilter, QuantityRules, Variant, VariantChange } from "./catalog.js";
export type { OwnGrant, SupportAccess, SupportData, SupportReading, SupportScope } from "./support-access.js";
export { type MemberAccess, type Membership, SecondFactorRequired, type TenantAccess, TenantAccessDenied, type TenantTransaction } from "./tenant-access.js";
export type { Access, AuditEntry, Invitation, Invitations, Member, SupportRequest, TenantAdministration, TenantDetails } from "./tenant-administration.js";

export interface DatabaseOptions extends PoolOptions {
  /** Algo que no debería ocurrir pero no impide responder: un reintento, o una denegación sin anotar. */
  onWarning?: (error: unknown) => void;
}

/** No expone Kysely: los datos de un comercio solo se alcanzan a través de `tenants` y `administration`. */
export interface Database extends Dependency {
  readonly tenants: TenantAccess;
  readonly administration: TenantAdministration;
  readonly invitations: Invitations;
  readonly catalog: Catalog;
  readonly inventory: Inventory;
  readonly accountOperations: AccountOperations;
  close(): Promise<void>;
}

const connect = (options: PoolOptions) => new Kysely<Schema>({ dialect: new PostgresDialect({ pool: openPool(options) }) });

/** Con la credencial `saas_app`. */
export function createDatabase({ onWarning = () => undefined, ...options }: DatabaseOptions): Database {
  const db = connect(options);
  const tenants = createTenantAccess(db, onWarning);
  return {
    name: "database",
    tenants,
    administration: createTenantAdministration(tenants, onWarning),
    invitations: createInvitations(db, onWarning),
    catalog: createCatalog(tenants, onWarning),
    inventory: createInventory(tenants, onWarning),
    accountOperations: createAccountOperations(db, onWarning),
    async check() { await sql`select 1`.execute(db); },
    async close() { await db.destroy(); },
  };
}

/** Para el comando de cuentas, con la credencial `saas_platform`. La API no la tiene. */
export function createPlatformOperations({ onWarning = () => undefined, ...options }: DatabaseOptions): AccountOperations & UserStates & { close(): Promise<void> } {
  const db = connect(options);
  return { ...createAccountOperations(db, onWarning), async close() { await db.destroy(); } };
}

export interface PlatformDatabaseOptions extends Omit<DatabaseOptions, "connectionString"> {
  /** `saas_platform`: registra y administra; no lee datos de comercios. */
  platformUrl: string;
  /** `saas_support`: lee lo autorizado; no escribe nada. */
  supportUrl: string;
}

/** Solo para `apps/platform`. */
export function createPlatformDatabase({ platformUrl, supportUrl, onWarning = () => undefined, ...options }: PlatformDatabaseOptions): PlatformDatabase {
  const platform = connect({ ...options, connectionString: platformUrl });
  const support = connect({ ...options, connectionString: supportUrl, applicationName: `${options.applicationName}-support` });
  return {
    dependencies: [["platform-database", platform] as const, ["support-database", support] as const]
      .map(([name, db]) => ({ name, async check() { await sql`select 1`.execute(db); } })),
    tenants: createTenantDirectory(platform, onWarning),
    support: createSupportAccess(platform, support, onWarning),
    accountOperations: createAccountOperations(platform, onWarning),
    isAdmin: async (userId) => isActiveAdmin(platform, userId),
    async close() { await Promise.all([platform.destroy(), support.destroy()]); },
  };
}
