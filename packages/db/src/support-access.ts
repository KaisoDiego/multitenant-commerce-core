import { randomUUID } from "node:crypto";
import { DomainError } from "@saas/domain";
import { type Kysely, sql } from "kysely";
import { guardCall, type PlatformActor } from "./platform.js";
import { limitLockWait, withRetries } from "./retries.js";
import type { Schema, SupportGrantStatus } from "./schema.js";
import { auditEntries, type AuditEntry } from "./tenant-administration.js";

/** Grupos de datos que se pueden pedir (F1-B6, §5). Cada uno lo abre su propia política de la base. */
export type SupportScope = "settings" | "members" | "integrations" | "audit";

export interface OwnGrant {
  id: string; tenantId: string; reason: string; scopes: SupportScope[]; durationMinutes: number; status: SupportGrantStatus; createdAt: Date; validUntil: Date;
}

export interface SupportedMember { id: string; userId: string; role: string; status: string; version: number; createdAt: Date }
export interface SupportedIntegration { id: string; provider: string; externalId: string; status: string; createdAt: Date }
export interface SupportedSettings {
  id: string; name: string; slug: string; status: string; isPublic: boolean; timezone: string; currency: string; version: number; createdAt: Date; updatedAt: Date;
}
export type SupportData =
  | { scope: "settings"; rows: SupportedSettings[] }
  | { scope: "members"; rows: SupportedMember[] }
  | { scope: "integrations"; rows: SupportedIntegration[] }
  | { scope: "audit"; rows: AuditEntry[] };
export type SupportReading = SupportData & { accessId: string; tenantId: string };

export interface SupportAccess {
  /** Solo pide: aprueba un Owner del comercio, que no puede ser la misma persona. */
  request(actor: PlatformActor, input: { tenantId: string; scopes: SupportScope[]; durationMinutes: number; reason: string }): Promise<{ id: string }>;
  mine(actor: PlatformActor): Promise<OwnGrant[]>;
  close(actor: PlatformActor, grantId: string): Promise<void>;
  /** Confirma el registro, lee y confirma el resultado. Solo entonces devuelve datos (§5.1). */
  read(actor: PlatformActor, input: { grantId: string; scope: SupportScope; before?: number | undefined; limit: number }): Promise<SupportReading>;
  /** Anota como «resultado desconocido» los intentos que llevan cinco minutos sin él. Devuelve cuántos. */
  reconcile(): Promise<number>;
}

const unavailable = () => new DomainError("authorization_error", "support_not_authorized", "La autorización de soporte no está vigente.");
const notRecorded = (cause?: unknown) =>
  new DomainError("external_dependency_error", "support_result_not_recorded", "No se pudo registrar el resultado, así que los datos no se entregan.", { cause });

async function readScope(trx: Kysely<Schema>, tenantId: string, scope: SupportScope, before: number | undefined, limit: number): Promise<SupportData> {
  if (scope === "settings") {
    return { scope, rows: await trx.selectFrom("app.tenants")
      .select(["id", "name", "slug", "status", "is_public as isPublic", "timezone", "currency", "version", "created_at as createdAt", "updated_at as updatedAt"]).where("id", "=", tenantId).execute() };
  }
  if (scope === "members") { // sin nombre ni correo: están en `auth`, que soporte no alcanza
    return { scope, rows: await trx.selectFrom("app.memberships").select(["id", "user_id as userId", "role", "status", "version", "created_at as createdAt"])
      .where("tenant_id", "=", tenantId).orderBy("created_at").orderBy("id").limit(limit).execute() };
  }
  if (scope === "integrations") {
    return { scope, rows: await trx.selectFrom("app.integrations").select(["id", "provider", "external_id as externalId", "status", "created_at as createdAt"])
      .where("tenant_id", "=", tenantId).orderBy("created_at").orderBy("id").limit(limit).execute() };
  }
  return { scope, rows: await auditEntries(trx, tenantId, { before, limit }) };
}

/** `platform` registra y no puede leer datos; `reader` lee y no puede registrar. Son dos credenciales. */
export function createSupportAccess(platform: Kysely<Schema>, reader: Kysely<Schema>, onWarning: (error: unknown) => void): SupportAccess {
  const finish = async (accessId: string, result: "completed" | "failed" | "unknown", rows: number | null, requestId: string | null): Promise<string | undefined> => {
    const done = await guardCall(platform, onWarning, async (trx) =>
      sql<{ status: string }>`select guard.close_support_access(${accessId}::uuid, ${result}::text, ${rows}::integer, ${requestId}::uuid) status`.execute(trx));
    return done.rows[0]?.status;
  };

  return {
    async request(actor, { tenantId, scopes, durationMinutes, reason }) {
      const operation = randomUUID();
      const { rows } = await guardCall(platform, onWarning, async (trx) => sql<{ id: string }>`select guard.request_support(${actor.userId}::uuid, ${tenantId}::uuid, ${scopes}::text[],
        ${durationMinutes}::integer, ${reason}::text, ${operation}::uuid, ${actor.requestId}::uuid) id`.execute(trx));
      const [created] = rows;
      if (created === undefined) throw new Error("La solicitud no devolvió su identificador");
      return created;
    },
    async mine({ userId }) {
      const { rows } = await sql<OwnGrant>`
        select grant_id id, tenant_id "tenantId", reason, scopes, duration_minutes "durationMinutes", status, created_at "createdAt", valid_until "validUntil"
          from guard.own_support_grants(${userId}::uuid)`.execute(platform);
      return rows;
    },
    async close(actor, grantId) {
      const operation = randomUUID();
      await guardCall(platform, onWarning, async (trx) =>
        sql`select guard.close_support_grant(${actor.userId}::uuid, ${grantId}::uuid, ${operation}::uuid, ${actor.requestId}::uuid)`.execute(trx));
    },

    async read(actor, { grantId, scope, before, limit }) {
      const accessId = randomUUID();
      const attempt = { recorded: false };
      let found: SupportData & { tenantId: string };
      try {
        // READ COMMITTED: el intento lo confirma otra conexión después de que empiece esta transacción.
        found = await reader.transaction().setIsolationLevel("read committed").setAccessMode("read only").execute(async (trx) => {
          await sql`set local statement_timeout = '10s'`.execute(trx);
          const { rows: [own] } = await sql<{ pid: number; started: string }>`select pg_backend_pid() pid, transaction_timestamp()::text started`.execute(trx);
          if (own === undefined) throw new Error("La transacción lectora no se identificó");
          // Sin reintentos: con la confirmación perdida no se sabe si quedó, y se trata como fallida.
          await withRetries(async () => platform.transaction().setIsolationLevel("read committed").execute(async (registry) => {
            await limitLockWait(registry);
            await sql`select guard.open_support_access(${actor.userId}::uuid, ${grantId}::uuid, ${scope}::text, ${accessId}::uuid, ${own.pid}::integer, ${own.started}::text,
              ${actor.requestId}::uuid)`.execute(registry);
            attempt.recorded = true; // desde aquí pudo confirmarse, aunque el COMMIT falle
          }), onWarning, 1);
          const { rows: [entry] } = await sql<{ tenantId: string }>`
            select tenant_id "tenantId" from access.enter_as_support(${accessId}::uuid, ${actor.userId}::uuid)`.execute(trx);
          if (entry === undefined) throw unavailable();
          return { ...(await readScope(trx, entry.tenantId, scope, before, limit)), tenantId: entry.tenantId };
        });
      } catch (error) {
        // El intento permanece. Si esto también falla, la reconciliación lo marcará como desconocido.
        if (attempt.recorded) await finish(accessId, "failed", null, actor.requestId).catch(onWarning);
        throw error;
      }
      const result = await finish(accessId, "completed", found.rows.length, actor.requestId).catch((error: unknown) => { throw notRecorded(error); });
      if (result !== "completed") throw notRecorded();
      return { ...found, accessId };
    },

    async reconcile() {
      const { rows } = await sql<{ id: string }>`select access_id id from guard.pending_support_accesses()`.execute(platform);
      for (const { id } of rows) await finish(id, "unknown", null, null);
      return rows.length;
    },
  };
}
