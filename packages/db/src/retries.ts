import { DomainError } from "@saas/domain";
import { type Kysely, sql } from "kysely";

/** Errores de las funciones de `guard` (db/admin/guard-functions.sql) que el cliente puede entender. */
const GUARD_ERRORS: Readonly<Record<string, () => DomainError>> = {
  GD003: () => new DomainError("authorization_error", "permission_denied", "Tu rol no permite esta operación."),
  GD004: () => new DomainError("concurrency_conflict", "stale_version", "Alguien lo cambió antes. Vuelve a cargarlo."),
  GD005: () => new DomainError("state_conflict", "last_owner", "El comercio debe conservar al menos un dueño activo."),
  GD006: () => new DomainError("not_found", "not_found", "El recurso no existe."),
  GD007: () => new DomainError("state_conflict", "transition_not_allowed", "Su estado actual no permite este cambio."),
  GD008: () => new DomainError("duplicate_operation", "invitation_pending", "Ya hay una invitación pendiente para ese correo."),
  GD009: () => new DomainError("state_conflict", "operation_not_allowed", "Hay otro cambio sin terminar en esa cuenta."),
  GD010: () => new DomainError("validation_error", "invalid_value", "Algún dato no es válido."),
  GD011: () => new DomainError("duplicate_operation", "slug_in_use", "Ya existe un comercio con ese identificador."),
  GD013: () => new DomainError("authorization_error", "own_request", "Quien pide el acceso no puede decidirlo."),
  GD014: () => new DomainError("state_conflict", "audit_in_doubt", "La auditoría tiene una discrepancia sin resolver: el soporte está detenido."),
  GD015: () => new DomainError("external_dependency_error", "durability_required", "El servidor no puede garantizar el registro del acceso."),
  GD016: () => new DomainError("state_conflict", "name_in_use", "Ya existe otro con ese nombre."),
  GD017: () => new DomainError("state_conflict", "insufficient_stock", "No hay existencias suficientes para este cambio."),
  GD018: () => new DomainError("state_conflict", "idempotency_key_reused", "Esa clave de idempotencia ya se usó con otro contenido."),
  "55P03": () => new DomainError("concurrency_conflict", "busy", "Hay otro cambio en curso. Inténtalo de nuevo."),
};
/** PostgreSQL deshizo la transacción entera: se puede repetir. No debería ocurrir (F1-B6, §3.4). */
const ROLLED_BACK = new Set(["40P01", "40001"]);

const codeOf = (error: unknown): string => (error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "");
/** GD016 indica en DETAIL si es el nombre o el SKU (F1-B7 §5). */
const detailOf = (error: unknown): string => (error instanceof Error && "detail" in error && typeof error.detail === "string" ? error.detail : "");
/** `pg` no siempre da un código. Al fallar la confirmación, Kysely intenta deshacer y ese segundo error, sobre la conexión ya rota, es el que llega. */
const LOST_MESSAGE = /^connection terminated|^client (has encountered a connection error|was closed) and is not queryable/i;
const connectionLost = (error: unknown): boolean =>
  /^(08...|57P0[123]|ECONNRESET|EPIPE|ETIMEDOUT)$/.test(codeOf(error)) || (error instanceof Error && codeOf(error) === "" && LOST_MESSAGE.test(error.message));

const ATTEMPTS = 3;

/**
 * Repite la operación ENTERA tras un bloqueo mutuo, o si se perdió la conexión y no se sabe si se aplicó.
 * Solo es seguro porque `work` lleva siempre el mismo identificador de operación: la base reconoce lo ya hecho.
 */
export async function withRetries<T>(work: () => Promise<T>, onRetry: (error: unknown) => void, attempts = ATTEMPTS): Promise<T> {
  let uncertain = false;
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      const lost = connectionLost(error);
      if ((lost || ROLLED_BACK.has(codeOf(error))) && attempt < attempts) {
        uncertain ||= lost;
        onRetry(error);
        await new Promise((r) => { setTimeout(r, Math.random() * 50 * attempt); });
        continue;
      }
      // Un fallo al repetir puede deberse a que la primera vez sí se aplicó, por ejemplo al quitarse el propio rol.
      if (lost || uncertain) throw new DomainError("external_dependency_error", "outcome_unknown", "No se pudo confirmar el resultado. Comprueba si el cambio se aplicó.", { cause: error });
      if (codeOf(error) === "GD016" && detailOf(error) === "sku") throw new DomainError("state_conflict", "sku_in_use", "Ese SKU ya está en uso en el comercio.");
      throw GUARD_ERRORS[codeOf(error)]?.() ?? error;
    }
  }
}

/** Tiempo máximo de espera por un bloqueo, solo para esta transacción. */
export const limitLockWait = async <S>(trx: Kysely<S>): Promise<void> => { await sql`set local lock_timeout = '5s'`.execute(trx); };
