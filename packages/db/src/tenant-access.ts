import type { AuthenticatedUser, VerifiedWebhook } from "@saas/application";
import { can, type Capability, DomainError, type MembershipRole, requiresConfirmedIdentity } from "@saas/domain";
import { type Kysely, type RawBuilder, sql, type Transaction } from "kysely";
import type { Schema } from "./schema.js";

declare const entered: unique symbol;

/**
 * Transacción que ya entró en un comercio. Solo la crea este módulo, así que un repositorio que la
 * exija no puede consultar sin contexto. Termina con la transacción: no guardarla.
 */
export interface TenantTransaction {
  readonly [entered]: true;
  readonly tenantId: string;
  readonly trx: Transaction<Schema>;
}

export interface Membership {
  tenantId: string;
  name: string;
  slug: string;
  role: MembershipRole;
}

/** Acceso denegado, sin motivo: el comercio puede no existir, estar suspendido o ser ajeno. */
export class TenantAccessDenied extends Error {
  override readonly name = "TenantAccessDenied";

  constructor() {
    super("Acceso al comercio denegado.");
  }
}

/** El Owner solo entra en su comercio si ESTA sesión pasó por el segundo factor (P-008, F1-B5 §3.1). */
export class SecondFactorRequired extends Error {
  override readonly name = "SecondFactorRequired";

  constructor() {
    super("El segundo factor es obligatorio para el dueño del comercio.");
  }
}

/** Quién entra, en qué comercio y en qué petición. */
export interface MemberAccess {
  user: AuthenticatedUser;
  tenantId: string;
  requestId?: string | undefined;
}

export interface TenantAccess {
  /** Solo consulta: no autoriza ni fija contexto. */
  membershipsOf(user: AuthenticatedUser): Promise<Membership[]>;
  /**
   * Única entrada a las operaciones de un miembro. En la misma transacción que `work` comprueba, en este orden: usuario,
   * membresía y comercio activos; segundo factor del Owner; capacidad del rol, e identidad confirmada si la exige.
   */
  asMember<T>(access: MemberAccess, capability: Capability, work: (tx: TenantTransaction, role: MembershipRole) => Promise<T>): Promise<T>;
  /**
   * Da acceso a TODO lo que `saas_app` puede leer de ese comercio, no solo a lo publicado.
   * No usar en rutas públicas hasta resolver F1-B4-D9.
   */
  bySlug<T>(slug: string, work: (tx: TenantTransaction) => Promise<T>): Promise<T>;
  byIntegration<T>(webhook: VerifiedWebhook, work: (tx: TenantTransaction, integrationId: string) => Promise<T>): Promise<T>;
}

/** Denegaciones que se auditan (bloque 4, §8.3): comercio ajeno y rol sin capacidad. */
const causeOf = (error: unknown) => {
  if (error instanceof TenantAccessDenied) return "not_a_member";
  return error instanceof DomainError && error.code === "permission_denied" ? "missing_capability" : undefined;
};

export function createTenantAccess(db: Kysely<Schema>, onError: (error: unknown) => void): TenantAccess {
  /** En otra transacción, porque la denegada se revierte. Si falla, la denegación se mantiene. */
  async function recordDenial({ user, tenantId, requestId }: MemberAccess, cause: string): Promise<void> {
    await sql`select guard.record_denial(${user.userId}::uuid, ${tenantId}::uuid, ${cause}::text, ${requestId ?? null}::uuid)`.execute(db).catch(onError);
  }

  /** Entra y trabaja en una sola transacción. Si la entrada no devuelve fila, se revierte. */
  async function enter<R, T>(
    entry: RawBuilder<R>,
    tenantOf: (row: R) => string,
    work: (tx: TenantTransaction, row: R) => Promise<T>,
  ): Promise<T> {
    // READ COMMITTED: la membresía se lee en el momento de entrar, no de una imagen anterior.
    return db.transaction().setIsolationLevel("read committed").execute(async (trx) => {
      const row = (await entry.execute(trx)).rows[0];
      if (row === undefined) throw new TenantAccessDenied();
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- único lugar donde se crea este tipo
      return work({ tenantId: tenantOf(row), trx } as TenantTransaction, row);
    });
  }

  return {
    async membershipsOf(user) {
      const { rows } = await sql<Membership>`
        select tenant_id as "tenantId", name, slug, role from access.memberships_of_user(${user.userId}::uuid)`.execute(db);
      return rows;
    },
    async asMember(access, capability, work) {
      const { user, tenantId } = access;
      const entry = sql<{ role: MembershipRole }>`
        select role from access.enter_as_member(${user.userId}::uuid, ${tenantId}::uuid)`;
      try {
        return await enter(entry, () => tenantId, async (tx, row) => {
          if (row.role === "owner" && !user.secondFactor) throw new SecondFactorRequired();
          if (!can(row.role, capability)) throw new DomainError("authorization_error", "permission_denied", "Tu rol no permite esta operación.");
          if (requiresConfirmedIdentity(capability) && !user.identityConfirmed) {
            throw new DomainError("authorization_error", "identity_confirmation_required", "Confirma tu contraseña para continuar.");
          }
          return work(tx, row.role);
        });
      } catch (error) {
        const cause = causeOf(error);
        if (cause !== undefined) await recordDenial(access, cause);
        throw error;
      }
    },
    async bySlug(slug, work) {
      const entry = sql<{ tenant_id: string }>`select tenant_id from access.enter_by_slug(${slug}::text)`;
      return enter(entry, (row) => row.tenant_id, async (tx) => work(tx));
    },
    async byIntegration(webhook, work) {
      const entry = sql<{ tenant_id: string; integration_id: string }>`
        select tenant_id, integration_id
          from access.enter_by_integration(${webhook.provider}::text, ${webhook.externalId}::text)`;
      return enter(entry, (row) => row.tenant_id, async (tx, row) => work(tx, row.integration_id));
    },
  };
}
