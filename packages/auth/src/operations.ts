import type { AccountOperations, NewOperation, OperationResult, PendingOperation } from "@saas/application";
import { DomainError } from "@saas/domain";
import type { Kysely, Transaction } from "kysely";
import type { AuthSchema } from "./schema.js";

/*
 * Operaciones que cruzan `auth` y `app` (F1-B6, §6.5). No hay transacción común: intención en `app`, cambio en `auth`
 * con una fila en `auth.operation_results`, y resultado en `app`. Esa fila dice siempre si el cambio se aplicó.
 */

export type Trx = Transaction<AuthSchema>;

const abandoned = () => new DomainError("state_conflict", "operation_abandoned", "La operación caducó antes de terminar. Vuelve a intentarlo.");

/**
 * Primera instrucción del cambio, antes de bloquear nada más. Falso: ya se aplicó y no hay que repetirlo.
 * Si otra transacción ocupa el mismo sitio, espera a saber cómo termina.
 */
export async function claim(trx: Trx, id: string): Promise<boolean> {
  const { numInsertedOrUpdatedRows } = await trx.insertInto("auth.operation_results").values({ operation_id: id, outcome: "completed" })
    .onConflict((c) => c.column("operation_id").doNothing()).executeTakeFirstOrThrow();
  if (numInsertedOrUpdatedRows === 1n) return true;
  if ((await outcomeOf(trx, id)) === "completed") return false;
  throw abandoned();
}

/** Impide que una operación aún sin aplicar llegue a aplicarse. */
export async function abandon(db: Kysely<AuthSchema>, id: string): Promise<void> {
  await db.insertInto("auth.operation_results").values({ operation_id: id, outcome: "abandoned" }).onConflict((c) => c.column("operation_id").doNothing()).execute();
}

const outcomeOf = async (db: Kysely<AuthSchema>, id: string) =>
  (await db.selectFrom("auth.operation_results").select("outcome").where("operation_id", "=", id).executeTakeFirst())?.outcome;

/** Las ejecuta Better Auth en sus propias transacciones: su fila se escribe después y no se pueden impedir. */
const BY_LIBRARY: readonly PendingOperation["action"][] = ["account.second_factor_activated", "account.backup_codes_regenerated"];

/** Averigua, sin suponer, cómo terminó una operación de cuenta. `ifNot` es el nombre de «no llegó a aplicarse». */
export async function settle(db: Kysely<AuthSchema>, operation: Pick<PendingOperation, "id" | "action">, ifNot: "failed" | "not_applied"): Promise<OperationResult> {
  const library = BY_LIBRARY.includes(operation.action);
  if (!library) await abandon(db, operation.id);
  if ((await outcomeOf(db, operation.id)) === "completed") return "completed";
  return library ? "unknown" : ifNot;
}

export class TrackedOperations {
  readonly #db: Kysely<AuthSchema>;
  readonly #operations: AccountOperations;
  readonly #onError: (error: unknown) => void;

  /** `onError`: fallos que no cambian la respuesta, porque la reconciliación los resuelve después. */
  constructor(db: Kysely<AuthSchema>, operations: AccountOperations, onError: (error: unknown) => void) {
    this.#db = db;
    this.#operations = operations;
    this.#onError = onError;
  }

  /** Cambio en una sola transacción nuestra. Si no se puede anotar la intención, no se ejecuta. */
  async change(operation: NewOperation, work: (trx: Trx) => Promise<void>): Promise<void> {
    await this.#operations.begin(operation);
    await this.changeBegun(operation, work);
  }

  /** Igual, con la intención ya anotada. */
  async changeBegun(operation: Pick<NewOperation, "id" | "action">, work: (trx: Trx) => Promise<void>): Promise<void> {
    try {
      await this.#db.transaction().execute(async (trx) => { if (await claim(trx, operation.id)) await work(trx); });
    } catch (error) {
      // Puede haberse perdido la conexión justo al confirmar: lo dice la fila, no el error.
      const result = await settle(this.#db, operation, "failed").catch((e: unknown) => { this.#onError(e); });
      if (result !== undefined) await this.finish(operation.id, result);
      if (result !== "completed") throw error;
      this.#onError(error);
      return;
    }
    await this.finish(operation.id, "completed");
  }

  /** Cambio que hace Better Auth. `after` va en la misma transacción que la fila de resultado. `work` devuelve nada si lo rechazó. */
  async byLibrary<T>(operation: NewOperation, work: () => Promise<{ done: T } | { rejected: Error }>, after: (trx: Trx) => Promise<void>): Promise<T> {
    await this.#operations.begin(operation);
    let reply: Awaited<ReturnType<typeof work>>;
    try {
      reply = await work();
    } catch (error) {
      await this.finish(operation.id, "unknown");
      throw error;
    }
    if ("rejected" in reply) {
      await this.finish(operation.id, "failed");
      throw reply.rejected;
    }
    await this.#db.transaction().execute(async (trx) => { if (await claim(trx, operation.id)) await after(trx); });
    await this.finish(operation.id, "completed");
    return reply.done;
  }

  /** Si falla, la operación queda pendiente y la reconciliación anotará lo mismo. */
  async finish(id: string, result: OperationResult): Promise<void> {
    await this.#operations.finish(id, result).catch(this.#onError);
  }
}
