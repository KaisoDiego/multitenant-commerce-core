import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import { addUser, type TestDatabase } from "./database.js";

export type ShopRole = "owner" | "admin" | "operator";
export interface Member { user: string; id: string }

/** Comercio activo con miembros activos. */
export async function createShop(db: TestDatabase, roles: ShopRole[] = ["owner"]): Promise<{ id: string; members: Member[] }> {
  const id = randomUUID();
  await db.admin("insert into app.tenants (id, name, slug, status, timezone, currency) values ($1::uuid, 'Comercio', 's-' || $1::text, 'active', 'America/Santiago', 'CLP')", [id]);
  const members: Member[] = [];
  for (const role of roles) members.push(await addMember(db, id, role));
  return { id, members };
}

export async function addMember(db: TestDatabase, tenant: string, role: ShopRole, status = "active", user?: string): Promise<Member> {
  const member = { user: user ?? await addUser(db), id: randomUUID() };
  await db.admin("insert into app.memberships (tenant_id, id, user_id, role, status) values ($1, $2, $3, $4, $5)", [tenant, member.id, member.user, role, status]);
  return member;
}

export interface Call { text: string; values: unknown[] }
type Change = { role?: ShopRole; status?: "active" | "suspended" | "revoked"; version?: number; operation?: string };

/** Llamadas tal como las hace `packages/db`. */
export const calls = {
  change: (actor: string, membership: string, c: Change): Call => ({
    text: "select guard.change_member($1, $2, $3, $4, $5, $6, $7) r",
    values: [actor, membership, c.role ?? "owner", c.status ?? "active", c.version ?? 1, c.operation ?? randomUUID(), randomUUID()],
  }),
  update: (actor: string, name: string, version = 1, operation: string = randomUUID(), timezone = "America/Santiago"): Call => ({
    text: "select guard.update_tenant($1, $2, $3, $4, $5, $6) r", values: [actor, name, timezone, version, operation, randomUUID()],
  }),
  invite: (actor: string, email: string, role: ShopRole, token: string, operation: string = randomUUID()): Call => ({
    text: "select invitation_id r, valid_until from guard.create_invitation($1, $2, $3, $4, $5, $6)",
    values: [actor, email, role, createHash("sha256").update(token).digest(), operation, randomUUID()],
  }),
  revokeInvitation: (actor: string, invitation: string, operation: string = randomUUID()): Call => ({
    text: "select guard.revoke_invitation($1, $2, $3, $4) r", values: [actor, invitation, operation, randomUUID()],
  }),
  accept: (token: string, user: string, email: string, operation: string = randomUUID()): Call => ({
    text: "select guard.accept_invitation($1, $2, $3, $4, $5) r", values: [token, user, email, operation, randomUUID()],
  }),
  beginInvited: (token: string, email: string, operation: string = randomUUID(), user: string = randomUUID()): Call => ({
    text: "select guard.begin_invited_account($1, $2, $3, $4, $5) r", values: [token, email, operation, user, randomUUID()],
  }),
  deny: (user: string, tenant: string, cause = "not_a_member"): Call => ({
    text: "select guard.record_denial($1, $2, $3, $4) r", values: [user, tenant, cause, randomUUID()],
  }),
  begin: (operation: string, action: string, user: string, actor: string | null = null, reason: string | null = null): Call => ({
    text: "select guard.begin_account_operation($1, $2, $3, $4, $5, $6) r", values: [operation, action, user, actor, reason, randomUUID()],
  }),
  finish: (operation: string, result: string): Call => ({ text: "select guard.finish_account_operation($1, $2) r", values: [operation, result] }),
  setState: (operation: string, user: string, status: "active" | "suspended", actor: string | null = null, reason: string | null = "Motivo de prueba"): Call => ({
    text: "select operation_id r, replaced, tenants_without_owner from guard.set_user_state($1, $2, $3, $4, $5, $6)",
    values: [operation, user, status, actor, reason, randomUUID()],
  }),
  // Plataforma y soporte.
  createTenant: (actor: string, slug: string, owner: string, operation: string = randomUUID()): Call => ({
    text: "select guard.create_tenant($1, 'Comercio nuevo', $2, 'America/Santiago', 'CLP', $3, 'Alta de prueba', $4, $5) r", values: [actor, slug, owner, operation, randomUUID()],
  }),
  tenantState: (actor: string, tenant: string, status: "active" | "suspended", operation: string = randomUUID()): Call => ({
    text: "select guard.set_tenant_state($1, $2, $3, 'Motivo de prueba', $4, $5) r", values: [actor, tenant, status, operation, randomUUID()],
  }),
  requestSupport: (actor: string, tenant: string, scopes: string[], minutes = 60, operation: string = randomUUID()): Call => ({
    text: "select guard.request_support($1, $2, $3, $4, 'Motivo de prueba', $5, $6) r", values: [actor, tenant, scopes, minutes, operation, randomUUID()],
  }),
  decide: (actor: string, grant: string, decision: string, operation: string = randomUUID()): Call => ({
    text: "select guard.decide_support($1, $2, $3, $4, $5) r", values: [actor, grant, decision, operation, randomUUID()],
  }),
  closeGrant: (actor: string, grant: string, operation: string = randomUUID()): Call => ({
    text: "select guard.close_support_grant($1, $2, $3, $4) r", values: [actor, grant, operation, randomUUID()],
  }),
  openAccess: (actor: string, grant: string, scope: string, access: string, reader: Reader): Call => ({
    text: "select guard.open_support_access($1, $2, $3, $4, $5, $6, $7) r", values: [actor, grant, scope, access, reader.pid, reader.started, randomUUID()],
  }),
  closeAccess: (access: string, result: string, rows: number | null = null): Call => ({
    text: "select guard.close_support_access($1, $2, $3, $4) r", values: [access, result, rows, randomUUID()],
  }),
};

/** Transacción de `saas_support`, identificada como en F1-B6 §5.1. */
export interface Reader { pid: number; started: string }
export async function startReader(c: PoolClient): Promise<Reader> {
  await c.query("begin isolation level read committed");
  const { rows } = await c.query<Reader>("select pg_backend_pid() pid, transaction_timestamp()::text started");
  return at(rows, 0);
}

/** Nombrada por SQL directo: el comando se prueba aparte. */
export async function addPlatformAdmin(db: TestDatabase, user?: string): Promise<string> {
  const id = user ?? await addUser(db);
  await db.admin("insert into app.platform_admins (user_id, status) values ($1, 'active')", [id]);
  return id;
}

/** Solicitud ya aprobada por el primer miembro del comercio. */
export async function approvedGrant(db: TestDatabase, shop: { id: string; members: Member[] }, actor: string, scopes: string[], minutes = 60): Promise<string> {
  const grant = String((await alone(db, calls.requestSupport(actor, shop.id, scopes, minutes), "saas_platform"))?.r);
  const owner = at(shop.members, 0).user;
  await asMember(db, owner, shop.id, calls.decide(owner, grant, "approved"));
  return grant;
}

export const newToken = () => randomBytes(32).toString("base64url");
export const run = async <R extends QueryResultRow = { r: unknown }>(c: Pick<PoolClient, "query">, call: Call): Promise<R[]> => (await c.query<R>(call.text, call.values)).rows;
/** `ok` o el código de PostgreSQL. */
export const outcome = async (work: Promise<unknown>): Promise<string> =>
  work.then(() => "ok", (e: unknown) => (e instanceof Error && "code" in e && typeof e.code === "string" ? e.code : "error"));

export const DENIED = () => Object.assign(new Error("denegado"), { code: "DENIED" });

/** Transacción de `saas_app` que ya entró en el comercio y sigue abierta. */
export async function enter(c: PoolClient, user: string, tenant: string): Promise<boolean> {
  await c.query("begin isolation level read committed");
  return (await c.query("select * from access.enter_as_member($1, $2)", [user, tenant])).rowCount === 1;
}

/** Operación completa, como la haría la API. */
export async function asMember(db: TestDatabase, user: string, tenant: string, call: Call): Promise<unknown> {
  const c = await db.shared("saas_app").connect();
  try {
    if (!(await enter(c, user, tenant))) throw DENIED();
    const [row] = await run(c, call);
    await c.query("commit");
    return row?.r;
  } catch (error) {
    await c.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    c.release();
  }
}

/** Fuera de un comercio: aceptar, denegaciones y operaciones de cuenta. */
export async function alone<R extends QueryResultRow = { r: unknown }>(db: TestDatabase, call: Call, role: "saas_app" | "saas_platform" = "saas_app"): Promise<R | undefined> {
  return (await db.shared(role).query<R>(call.text, call.values)).rows[0];
}

/** Espera a que esa conexión esté detenida por un bloqueo. */
export async function waitUntilBlocked(db: TestDatabase, pid: number): Promise<void> {
  for (let i = 0; i < 500; i++) {
    const [row] = await db.admin<{ blocked: boolean }>("select cardinality(pg_blocking_pids($1)) > 0 blocked", [pid]);
    if (row?.blocked === true) return;
    await new Promise((r) => { setTimeout(r, 10); });
  }
  throw new Error("La conexión no llegó a esperar");
}

export const pidOf = async (c: PoolClient): Promise<number> => (await c.query<{ p: number }>("select pg_backend_pid() p")).rows[0]?.p ?? 0;

/** Dos transacciones a la vez, con el orden fijado: la segunda empieza cuando la primera ya tiene sus bloqueos. */
export async function ordered(
  db: TestDatabase, first: (c: PoolClient) => Promise<unknown>, second: (c: PoolClient) => Promise<unknown>,
  roles: ["saas_app" | "saas_platform", "saas_app" | "saas_platform"] = ["saas_app", "saas_app"],
  whileBlocked?: (pid: number) => Promise<void>,
): Promise<[string, string]> {
  const [a, b] = [await db.shared(roles[0]).connect(), await db.shared(roles[1]).connect()];
  try {
    const before = await outcome(first(a));
    const pid = await pidOf(b);
    const pending = outcome(second(b).then(async () => b.query("commit")));
    await waitUntilBlocked(db, pid);
    if (whileBlocked) await whileBlocked(pid);
    await a.query(before === "ok" ? "commit" : "rollback");
    const after = await pending;
    if (after !== "ok") await b.query("rollback");
    return [before, after];
  } finally {
    a.release();
    b.release();
  }
}
export const inShop = (user: string, tenant: string, call: Call) => async (c: PoolClient) => {
  if (!(await enter(c, user, tenant))) throw DENIED();
  return run(c, call);
};
export const outside = (call: Call) => async (c: PoolClient) => {
  await c.query("begin");
  return run(c, call);
};

const pause = async (ms: number) => new Promise((r) => { setTimeout(r, ms); });
const readDeadlocks = async (db: TestDatabase) =>
  Number((await db.admin<{ n: string }>("select deadlocks n from pg_stat_database where datname = current_database()"))[0]?.n);

/** Se lee después de una pausa: PostgreSQL publica estas cuentas con retraso. */
export async function deadlocks(db: TestDatabase): Promise<number> {
  await pause(1_200);
  return readDeadlocks(db);
}

/**
 * Bloqueos mutuos nuevos desde `before`, vigilando la cuenta durante una ventana de 3 s
 * (D-KIT-077): con carga, PostgreSQL puede publicarla más tarde que la pausa de `deadlocks`.
 * Devuelve en cuanto la cuenta cambia. Usa un reloj monótono: el de pared retrocede en Docker.
 */
export async function newDeadlocks(db: TestDatabase, before: number, windowMs = 3_000): Promise<number> {
  const end = performance.now() + windowMs;
  for (;;) {
    const found = await readDeadlocks(db) - before;
    if (found !== 0 || performance.now() >= end) return found;
    await pause(250);
  }
}

export const at = <T>(list: readonly T[], index: number): T => {
  const value = list[index];
  if (value === undefined) throw new Error("falta el elemento");
  return value;
};
