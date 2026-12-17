import type { AccountOperations, PendingOperation, UserStates } from "@saas/application";
import { type Kysely, sql } from "kysely";
import { limitLockWait, withRetries } from "./retries.js";
import type { Schema } from "./schema.js";

const pendingIn = async (trx: Kysely<Schema>, olderThanSeconds: number): Promise<PendingOperation[]> => {
  const { rows } = await sql<Omit<PendingOperation, "replaces"> & { replaces: string | null }>`
    select operation_id id, action, user_id "userId", replaces from guard.pending_account_operations(${olderThanSeconds}::integer)`.execute(trx);
  return rows.map((r) => ({ ...r, replaces: r.replaces ?? undefined }));
};

/** La base decide qué acciones admite según la credencial de esta conexión (F1-B6, §7.3). */
export function createAccountOperations(db: Kysely<Schema>, onRetry: (error: unknown) => void): AccountOperations & UserStates {
  const run = async <T>(work: (trx: Kysely<Schema>) => Promise<T>): Promise<T> =>
    withRetries(async () => db.transaction().setIsolationLevel("read committed").execute(async (trx) => {
      await limitLockWait(trx);
      return work(trx);
    }), onRetry);

  return {
    async begin({ id, action, userId, actorId, reason, requestId }) {
      await run(async (trx) => sql`select guard.begin_account_operation(
        ${id}::uuid, ${action}::text, ${userId}::uuid, ${actorId ?? null}::uuid, ${reason ?? null}::text, ${requestId ?? null}::uuid)`.execute(trx));
    },
    async finish(id, result) {
      await run(async (trx) => sql`select guard.finish_account_operation(${id}::uuid, ${result}::text)`.execute(trx));
    },
    pending: async (olderThanSeconds) => run(async (trx) => pendingIn(trx, olderThanSeconds)),
    async suspend({ id, userId, reason, actorId, requestId }) {
      return run(async (trx) => {
        const { rows } = await sql<{ id: string; replaces: string | null; tenants: string[] }>`
          select operation_id id, replaced replaces, tenants_without_owner tenants
            from guard.set_user_state(${id}::uuid, ${userId}::uuid, 'suspended', ${actorId ?? null}::uuid, ${reason}::text, ${requestId ?? null}::uuid)`.execute(trx);
        const [row] = rows;
        if (row === undefined) throw new Error("La suspensión no devolvió su operación");
        return { operation: { id: row.id, action: "user.suspended", userId, replaces: row.replaces ?? undefined }, tenantsWithoutOwner: row.tenants };
      });
    },
    async reactivate({ id, userId, actorId, requestId }) {
      await run(async (trx) => sql`select * from guard.set_user_state(${id}::uuid, ${userId}::uuid, 'active', ${actorId ?? null}::uuid, null, ${requestId ?? null}::uuid)`.execute(trx));
    },
  };
}
