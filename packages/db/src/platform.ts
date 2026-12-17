import { randomUUID } from "node:crypto";
import type { AccountOperations, Dependency, UserStates } from "@saas/application";
import { type Kysely, sql } from "kysely";
import { limitLockWait, withRetries } from "./retries.js";
import type { Schema, TenantStatus } from "./schema.js";
import type { SupportAccess } from "./support-access.js";

/** Quién actúa desde la plataforma y en qué petición. La base comprueba otra vez que siga siendo administrador. */
export interface PlatformActor { userId: string; requestId: string }

/** Lo único que la plataforma ve de un comercio (F1-B6, §4.2). */
export interface TenantSummary { id: string; name: string; slug: string; status: TenantStatus; createdAt: Date; updatedAt: Date }

export interface TenantDirectory {
  /** Por slug. `after` es el último de la página anterior. */
  list(page: { after?: string | undefined; limit: number }): Promise<TenantSummary[]>;
  /** Comercio y primer Owner juntos, o nada. La plataforma no puede nombrar otro después. */
  create(actor: PlatformActor, tenant: { name: string; slug: string; timezone: string; currency: string; ownerId: string; reason: string }): Promise<{ id: string }>;
  setStatus(actor: PlatformActor, tenantId: string, status: TenantStatus, reason: string): Promise<void>;
}

/** Con las credenciales `saas_platform` y `saas_support`. Solo las tiene `apps/platform`. */
export interface PlatformDatabase {
  readonly dependencies: readonly Dependency[];
  readonly tenants: TenantDirectory;
  readonly support: SupportAccess;
  readonly accountOperations: AccountOperations & UserStates;
  /** Se consulta en cada petición. Nombrarlos y retirarlos solo se puede con un comando del servidor. */
  isAdmin(userId: string): Promise<boolean>;
  close(): Promise<void>;
}

export const isActiveAdmin = async (db: Kysely<Schema>, userId: string): Promise<boolean> =>
  (await db.selectFrom("app.platform_admins").select("user_id").where("user_id", "=", userId).where("status", "=", "active").executeTakeFirst()) !== undefined;

/** Una llamada a `guard` en su propia transacción. Repetirla es seguro: lleva siempre el mismo identificador de operación. */
export const guardCall = async <T>(db: Kysely<Schema>, onRetry: (error: unknown) => void, work: (trx: Kysely<Schema>) => Promise<T>): Promise<T> =>
  withRetries(async () => db.transaction().setIsolationLevel("read committed").execute(async (trx) => {
    await limitLockWait(trx);
    return work(trx);
  }), onRetry);

export function createTenantDirectory(db: Kysely<Schema>, onRetry: (error: unknown) => void): TenantDirectory {
  return {
    async list({ after, limit }) {
      let query = db.selectFrom("app.tenants").select(["id", "name", "slug", "status", "created_at as createdAt", "updated_at as updatedAt"]);
      if (after !== undefined) query = query.where("slug", ">", after);
      return query.orderBy("slug").limit(limit).execute();
    },
    async create(actor, { name, slug, timezone, currency, ownerId, reason }) {
      const operation = randomUUID();
      const { rows } = await guardCall(db, onRetry, async (trx) => sql<{ id: string }>`select guard.create_tenant(${actor.userId}::uuid, ${name}::text, ${slug}::text,
        ${timezone}::text, ${currency}::text, ${ownerId}::uuid, ${reason}::text, ${operation}::uuid, ${actor.requestId}::uuid) id`.execute(trx));
      const [created] = rows;
      if (created === undefined) throw new Error("El comercio no devolvió su identificador");
      return created;
    },
    async setStatus(actor, tenantId, status, reason) {
      const operation = randomUUID();
      await guardCall(db, onRetry, async (trx) => sql`select guard.set_tenant_state(
        ${actor.userId}::uuid, ${tenantId}::uuid, ${status}::text, ${reason}::text, ${operation}::uuid, ${actor.requestId}::uuid)`.execute(trx));
    },
  };
}
