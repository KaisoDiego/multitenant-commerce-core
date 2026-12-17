import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { AuthenticatedUser } from "@saas/application";
import { DomainError, type MembershipRole } from "@saas/domain";
import { type Kysely, sql } from "kysely";
import { limitLockWait, withRetries } from "./retries.js";
import type { InvitationStatus, MembershipStatus, Schema, SupportGrantStatus } from "./schema.js";
import type { TenantAccess, TenantTransaction } from "./tenant-access.js";

/** Quién, en qué comercio y en qué petición. La petición queda en la auditoría. */
export interface Access { user: AuthenticatedUser; tenantId: string; requestId: string }

export interface TenantDetails { id: string; name: string; slug: string; timezone: string; currency: string; isPublic: boolean; version: number; role: MembershipRole }
export interface Member { id: string; userId: string; role: MembershipRole; status: MembershipStatus; version: number; createdAt: Date }
export interface Invitation { id: string; email: string | null; role: MembershipRole; status: InvitationStatus; expiresAt: Date; createdAt: Date }
export interface AuditEntry {
  /** Orden total dentro del comercio. También sirve de cursor. */
  number: number;
  id: string; occurredAt: Date; actorType: string; actorId: string | null; action: string; objectType: string; objectId: string; result: string;
  operationId: string | null; requestId: string | null; reason: string | null; context: unknown;
}

/** Solicitud de soporte, como la ve el Owner. */
export interface SupportRequest {
  id: string; requestedBy: string; reason: string; scopes: string[]; durationMinutes: number; status: SupportGrantStatus;
  createdAt: Date; requestExpiresAt: Date; decidedBy: string | null; decidedAt: Date | null; expiresAt: Date | null; closedAt: Date | null;
}

/** Operaciones de un comercio. Cada una exige su capacidad; las que cambian algo usan las funciones de `guard`. */
export interface TenantAdministration {
  view(access: Access): Promise<TenantDetails>;
  configure(access: Access, change: { name?: string | undefined; timezone?: string | undefined; version: number }): Promise<TenantDetails>;
  /** Visibilidad pública, solo como dato en Fase 1 (F1-B7 §5.3). */
  setVisibility(access: Access, change: { isPublic: boolean; version: number }): Promise<TenantDetails>;
  members(access: Access): Promise<Member[]>;
  changeMember(access: Access, membershipId: string, change: { role?: MembershipRole | undefined; status?: MembershipStatus | undefined; version: number }): Promise<Member>;
  invitations(access: Access): Promise<Invitation[]>;
  /** `token` es el secreto del enlace: se entrega una vez y no se guarda. No registrar. */
  invite(access: Access, invitation: { email: string; role: MembershipRole }): Promise<{ id: string; token: string; expiresAt: Date }>;
  revokeInvitation(access: Access, invitationId: string): Promise<void>;
  auditLogs(access: Access, page: { before?: number | undefined; limit: number }): Promise<AuditEntry[]>;
  supportRequests(access: Access): Promise<SupportRequest[]>;
  /** Aprueba o rechaza tal como se pidió: ni grupos ni plazo se pueden cambiar aquí. */
  decideSupport(access: Access, requestId: string, decision: "approved" | "rejected"): Promise<void>;
  revokeSupport(access: Access, requestId: string): Promise<void>;
}

/** Fuera de un comercio: quien las usa aún no es miembro y no ve nada más de él. */
export interface Invitations {
  preview(token: string): Promise<{ tenantName: string; role: MembershipRole; expiresAt: Date } | undefined>;
  /** Falso si no vale, sin motivo. Entrar en el comercio es otra petición. */
  accept(input: { token: string; userId: string; email: string; requestId: string }): Promise<boolean>;
  /** Comprueba en la base que el correo sea el invitado y deja la intención de crear la cuenta. Falso: no crearla. */
  beginAccount(input: { token: string; email: string; operationId: string; userId: string; requestId: string }): Promise<boolean>;
}

const notFound = () => new DomainError("not_found", "not_found", "El recurso no existe.");

async function details({ trx, tenantId }: TenantTransaction, role: MembershipRole): Promise<TenantDetails> {
  const row = await trx.selectFrom("app.tenants").select(["id", "name", "slug", "timezone", "currency", "is_public as isPublic", "version"]).where("id", "=", tenantId).executeTakeFirst();
  if (row === undefined) throw notFound();
  return { ...row, role };
}

const membersOf = ({ trx, tenantId }: TenantTransaction) =>
  trx.selectFrom("app.memberships").select(["id", "user_id as userId", "role", "status", "version", "created_at as createdAt"]).where("tenant_id", "=", tenantId);

/** En la auditoría es texto, y la restricción de la tabla asegura que sea un objeto JSON. */
const parsed = (context: string | null): unknown => (context === null ? null : JSON.parse(context));

/** También para soporte, que lo lee con otra credencial. */
export async function auditEntries(db: Kysely<Schema>, tenantId: string, { before, limit }: { before?: number | undefined; limit: number }): Promise<AuditEntry[]> {
  let query = db.selectFrom("app.audit_logs").select([
    "number", "id", "occurred_at as occurredAt", "actor_type as actorType", "actor_id as actorId", "action", "object_type as objectType", "object_id as objectId",
    "result", "operation_id as operationId", "request_id as requestId", "reason", "context",
  ]).where("tenant_id", "=", tenantId);
  if (before !== undefined) query = query.where("number", "<", String(before));
  const rows = await query.orderBy("app.audit_logs.number", "desc").limit(limit).execute();
  return rows.map((r) => ({ ...r, number: Number(r.number), context: parsed(r.context) }));
}

export function createTenantAdministration(tenants: TenantAccess, onRetry: (error: unknown) => void): TenantAdministration {
  return {
    view: async (access) => tenants.asMember(access, "tenant.view", details),

    async configure(access, change) {
      const operation = randomUUID();
      return withRetries(async () => tenants.asMember(access, "tenant.configure", async (tx, role) => {
        await limitLockWait(tx.trx);
        const current = await details(tx, role);
        await sql`select guard.update_tenant(${access.user.userId}::uuid, ${change.name ?? current.name}::text, ${change.timezone ?? current.timezone}::text,
          ${change.version}::integer, ${operation}::uuid, ${access.requestId}::uuid)`.execute(tx.trx);
        return details(tx, role);
      }), onRetry);
    },

    async setVisibility(access, change) {
      const operation = randomUUID();
      return withRetries(async () => tenants.asMember(access, "tenant.configure", async (tx, role) => {
        await limitLockWait(tx.trx);
        await sql`select guard.set_tenant_visibility(${access.user.userId}::uuid, ${change.isPublic}::boolean, ${change.version}::integer, ${operation}::uuid,
          ${access.requestId}::uuid)`.execute(tx.trx);
        return details(tx, role);
      }), onRetry);
    },

    members: async (access) => tenants.asMember(access, "members.view", async (tx) => membersOf(tx).orderBy("created_at").orderBy("id").execute()),

    async changeMember(access, membershipId, change) {
      const operation = randomUUID();
      return withRetries(async () => tenants.asMember(access, "members.manage", async (tx) => {
        await limitLockWait(tx.trx);
        const current = await membersOf(tx).where("id", "=", membershipId).executeTakeFirst();
        if (current === undefined) throw notFound();
        await sql`select guard.change_member(${access.user.userId}::uuid, ${membershipId}::uuid, ${change.role ?? current.role}::text, ${change.status ?? current.status}::text,
          ${change.version}::integer, ${operation}::uuid, ${access.requestId}::uuid)`.execute(tx.trx);
        return membersOf(tx).where("id", "=", membershipId).executeTakeFirstOrThrow();
      }), onRetry);
    },

    invitations: async (access) => tenants.asMember(access, "members.view", async ({ trx, tenantId }) =>
      trx.selectFrom("app.invitations").select(["id", "email", "role", "status", "expires_at as expiresAt", "created_at as createdAt"])
        .where("tenant_id", "=", tenantId).orderBy("created_at", "desc").orderBy("id").limit(200).execute()),

    async invite(access, { email, role }) {
      const operation = randomUUID();
      const token = randomBytes(32).toString("base64url");
      const hash = createHash("sha256").update(token).digest();
      return withRetries(async () => tenants.asMember(access, "members.manage", async ({ trx }) => {
        await limitLockWait(trx);
        const { rows } = await sql<{ id: string; expiresAt: Date }>`select invitation_id id, valid_until "expiresAt" from guard.create_invitation(
          ${access.user.userId}::uuid, ${email}::text, ${role}::text, ${hash}::bytea, ${operation}::uuid, ${access.requestId}::uuid)`.execute(trx);
        const [created] = rows;
        if (created === undefined) throw new Error("La invitación no devolvió su identificador");
        return { ...created, token };
      }), onRetry);
    },

    async revokeInvitation(access, invitationId) {
      const operation = randomUUID();
      await withRetries(async () => tenants.asMember(access, "members.manage", async ({ trx }) => {
        await limitLockWait(trx);
        await sql`select guard.revoke_invitation(${access.user.userId}::uuid, ${invitationId}::uuid, ${operation}::uuid, ${access.requestId}::uuid)`.execute(trx);
      }), onRetry);
    },

    auditLogs: async (access, page) => tenants.asMember(access, "audit.view", async ({ trx, tenantId }) => auditEntries(trx, tenantId, page)),

    supportRequests: async (access) => tenants.asMember(access, "members.view", async ({ trx, tenantId }) =>
      trx.selectFrom("app.support_grants").select([
        "id", "requested_by as requestedBy", "reason", "scopes", "duration_minutes as durationMinutes", "created_at as createdAt", "request_expires_at as requestExpiresAt",
        "decided_by as decidedBy", "decided_at as decidedAt", "expires_at as expiresAt", "closed_at as closedAt",
        sql<SupportGrantStatus>`case when status = 'requested' and request_expires_at <= now() or status = 'approved' and expires_at <= now() then 'expired' else status end`.as("status"),
      ]).where("tenant_id", "=", tenantId).orderBy("created_at", "desc").orderBy("id").limit(200).execute()),

    async decideSupport(access, requestId, decision) {
      const operation = randomUUID();
      await withRetries(async () => tenants.asMember(access, "members.manage", async ({ trx }) => {
        await limitLockWait(trx);
        await sql`select guard.decide_support(${access.user.userId}::uuid, ${requestId}::uuid, ${decision}::text, ${operation}::uuid, ${access.requestId}::uuid)`.execute(trx);
      }), onRetry);
    },

    async revokeSupport(access, requestId) {
      const operation = randomUUID();
      await withRetries(async () => tenants.asMember(access, "members.manage", async ({ trx }) => {
        await limitLockWait(trx);
        await sql`select guard.close_support_grant(${access.user.userId}::uuid, ${requestId}::uuid, ${operation}::uuid, ${access.requestId}::uuid)`.execute(trx);
      }), onRetry);
    },
  };
}

export function createInvitations(db: Kysely<Schema>, onRetry: (error: unknown) => void): Invitations {
  const inTransaction = async (query: (trx: Kysely<Schema>) => Promise<{ rows: { done: boolean }[] }>): Promise<boolean> =>
    withRetries(async () => db.transaction().setIsolationLevel("read committed").execute(async (trx) => {
      await limitLockWait(trx);
      return (await query(trx)).rows[0]?.done === true;
    }), onRetry);

  return {
    async preview(token) {
      const { rows } = await sql<{ tenantName: string; role: MembershipRole; expiresAt: Date }>`
        select tenant_name "tenantName", role, valid_until "expiresAt" from guard.preview_invitation(${token}::text)`.execute(db);
      return rows[0];
    },
    async accept({ token, userId, email, requestId }) {
      const operation = randomUUID();
      return inTransaction(async (trx) => sql<{ done: boolean }>`
        select guard.accept_invitation(${token}::text, ${userId}::uuid, ${email}::text, ${operation}::uuid, ${requestId}::uuid) done`.execute(trx));
    },
    async beginAccount({ token, email, operationId, userId, requestId }) {
      return inTransaction(async (trx) => sql<{ done: boolean }>`
        select guard.begin_invited_account(${token}::text, ${email}::text, ${operationId}::uuid, ${userId}::uuid, ${requestId}::uuid) done`.execute(trx));
    },
  };
}
