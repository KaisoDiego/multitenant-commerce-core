import { randomBytes, randomUUID } from "node:crypto";
import type { AccountOperations, NewOperation, Requester, Suspension, UserStates } from "@saas/application";
import { DomainError } from "@saas/domain";
import { hashPassword } from "better-auth/crypto";
import { type Kysely, sql } from "kysely";
import { abandon, claim, settle, TrackedOperations, type Trx } from "./operations.js";
import type { AuthSchema } from "./schema.js";

/** Better Auth guarda así la contraseña propia, a diferencia de las cuentas de terceros. */
export const CREDENTIAL = "credential";

// Orden de bloqueos en `auth`: resultado de la operación, usuario, contraseña, factor y sesiones.

export async function closeSessions(trx: Kysely<AuthSchema>, userId: string, except?: string): Promise<void> {
  let query = trx.deleteFrom("auth.sessions").where("user_id", "=", userId);
  if (except !== undefined) query = query.where("id", "<>", except);
  await query.execute();
}

/** La contraseña y el cierre de sesiones van en la misma transacción. La que se conserva deja de tener la identidad confirmada. */
export async function setPassword(trx: Trx, userId: string, hash: string, keepSession?: string): Promise<void> {
  const { numUpdatedRows } = await trx.updateTable("auth.accounts").set({ password: hash, updated_at: new Date() })
    .where("user_id", "=", userId).where("provider_id", "=", CREDENTIAL).executeTakeFirstOrThrow();
  if (numUpdatedRows !== 1n) throw new Error("La cuenta no tiene contraseña propia");
  await closeSessions(trx, userId, keepSession);
  await trx.updateTable("auth.sessions").set({ confirmed_at: null }).where("user_id", "=", userId).execute();
}

/** Tras cambiar el factor o sus códigos: ninguna sesión conserva la identidad confirmada, y una confirmación a medias lo nota. */
export async function forgetConfirmations(trx: Trx, userId: string): Promise<void> {
  await trx.updateTable("auth.users").set({ updated_at: sql<Date>`clock_timestamp()` }).where("id", "=", userId).execute();
  await trx.updateTable("auth.sessions").set({ confirmed_at: null }).where("user_id", "=", userId).execute();
}

/** Retira el factor y cierra TODAS las sesiones, también la actual: ninguna conserva la marca. */
export async function removeSecondFactor(trx: Trx, userId: string): Promise<void> {
  await trx.updateTable("auth.users").set({ two_factor_enabled: false, updated_at: sql<Date>`clock_timestamp()` }).where("id", "=", userId).execute();
  await trx.deleteFrom("auth.two_factors").where("user_id", "=", userId).execute();
  await closeSessions(trx, userId);
}

/** La cuenta nace con el correo sin verificar (F1-B6, §3.1). */
export async function insertAccount(trx: Trx, account: { id: string; email: string; name: string; hash: string }): Promise<void> {
  const created = await trx.insertInto("auth.users").values({ id: account.id, name: account.name, email: account.email.toLowerCase() })
    .onConflict((c) => c.column("email").doNothing()).returning("id").executeTakeFirst();
  if (created === undefined) throw new DomainError("duplicate_operation", "email_in_use", "Ya existe una cuenta con ese correo.");
  await trx.insertInto("auth.accounts").values({ user_id: account.id, account_id: account.id, provider_id: CREDENTIAL, password: account.hash }).execute();
}

/**
 * Administración de cuentas ajenas (F1-B5, §8; F1-B6, §4). La API no la tiene. Desde la plataforma, con `actorId`, la base solo
 * admite crear, suspender y reactivar, y comprueba que quien lo pide sea administrador; lo demás es solo del comando del servidor.
 */
export interface AccountAdmin {
  /** Devuelven la contraseña aleatoria: se muestra una sola vez. */
  create(input: { email: string; name: string; reason?: string | undefined } & Requester): Promise<{ userId: string; password: string }>;
  resetPassword(email: string): Promise<{ userId: string; password: string }>;
  removeSecondFactor(email: string): Promise<{ userId: string }>;
  /** Falla si no existe. */
  find(email: string): Promise<{ userId: string }>;
  /** Al terminar no puede operar, entrar ni usar sus sesiones. Indica los comercios que quedan sin dueño disponible. */
  suspend(input: { email: string; reason: string } & Requester): Promise<{ userId: string; tenantsWithoutOwner: string[] }>;
  reactivate(input: { email: string; reason: string } & Requester): Promise<{ userId: string }>;
  /** Termina lo que quedó a medias. Una reactivación interrumpida deja al usuario suspendido: hay que repetirla. */
  reconcile(olderThanSeconds?: number): Promise<{ id: string; action: string; result: string }[]>;
}

const newPassword = async () => {
  const password = randomBytes(18).toString("base64url"); // 24 caracteres
  return { password, hash: await hashPassword(password) };
};

/** Pendientes desde hace menos: quizá las está ejecutando otro proceso. */
export const RECONCILE_AFTER_SECONDS = 5 * 60;

export function accountAdmin(db: Kysely<AuthSchema>, operations: AccountOperations & UserStates, onError: (error: unknown) => void): AccountAdmin {
  const tracked = new TrackedOperations(db, operations, onError);

  async function userIdOf(email: string): Promise<string> {
    const user = await db.selectFrom("auth.users").select("id").where("email", "=", email.toLowerCase()).executeTakeFirst();
    if (user === undefined) throw new DomainError("not_found", "account_not_found", "No existe esa cuenta.");
    return user.id;
  }
  const change = async (action: NewOperation["action"], userId: string, work: (trx: Trx) => Promise<void>, by: Requester & { reason?: string | undefined } = {}) =>
    tracked.change({ id: randomUUID(), action, userId, ...by }, work);

  /** Segundo y tercer paso de una suspensión. Repetirlo no hace nada. */
  async function completeSuspension({ id, userId, replaces }: Suspension["operation"]): Promise<void> {
    await db.transaction().execute(async (trx) => {
      // Antes que el usuario: una reactivación en curso ocupa su sitio y después lo bloquea.
      if (replaces !== undefined) await abandon(trx, replaces);
      if (!(await claim(trx, id))) return;
      await trx.updateTable("auth.users").set({ status: "suspended", updated_at: new Date() }).where("id", "=", userId).execute();
      await closeSessions(trx, userId);
    });
    await operations.finish(id, "completed");
  }
  async function suspend(userId: string, reason: string, by: Requester = {}): Promise<Suspension> {
    const suspension = await operations.suspend({ id: randomUUID(), userId, reason, ...by });
    await completeSuspension(suspension.operation);
    return suspension;
  }

  return {
    async create({ email, name, ...by }) {
      const { password, hash } = await newPassword();
      const id = randomUUID();
      await change("account.created", id, async (trx) => insertAccount(trx, { email, name, id, hash }), by);
      return { userId: id, password };
    },
    async resetPassword(email) {
      const userId = await userIdOf(email);
      const { password, hash } = await newPassword();
      await change("account.password_reset", userId, async (trx) => setPassword(trx, userId, hash));
      return { userId, password };
    },
    async removeSecondFactor(email) {
      const userId = await userIdOf(email);
      await change("account.second_factor_removed", userId, async (trx) => removeSecondFactor(trx, userId));
      return { userId };
    },
    find: async (email) => ({ userId: await userIdOf(email) }),
    async suspend({ email, reason, ...by }) {
      const userId = await userIdOf(email);
      return { userId, tenantsWithoutOwner: (await suspend(userId, reason, by)).tenantsWithoutOwner };
    },
    async reactivate({ email, reason, ...by }) {
      const userId = await userIdOf(email);
      const id = randomUUID();
      await operations.begin({ id, action: "user.reactivated", userId, reason, ...by });
      // Orden contrario al de suspender: si se corta aquí, sigue sin poder operar.
      await db.transaction().execute(async (trx) => {
        if (!(await claim(trx, id))) return;
        await trx.updateTable("auth.users").set({ status: "active", updated_at: new Date() }).where("id", "=", userId).execute();
        await closeSessions(trx, userId); // las que se abrieran a la vez que se suspendía
      });
      await operations.reactivate({ id, userId, ...by });
      return { userId };
    },
    async reconcile(olderThanSeconds = RECONCILE_AFTER_SECONDS) {
      const done: { id: string; action: string; result: string }[] = [];
      for (const operation of await operations.pending(olderThanSeconds)) {
        const { id, action, userId } = operation;
        let result: string;
        if (action === "user.suspended") {
          await completeSuspension(operation);
          result = "completed";
        } else if (action === "user.reactivated") {
          await suspend(userId, "Reactivación interrumpida");
          result = "not_applied";
        } else {
          const settled = await settle(db, operation, "not_applied");
          await operations.finish(id, settled);
          result = settled;
        }
        done.push({ id, action, result });
      }
      return done;
    },
  };
}
