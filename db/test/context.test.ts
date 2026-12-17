import { randomUUID } from "node:crypto";
import { trustAuthenticatedUser, trustVerifiedWebhook } from "@saas/application";
import { type Database, SecondFactorRequired, TenantAccessDenied } from "@saas/db";
import { sql } from "kysely";
import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addUser } from "./support/database.js";
import { createWorld, PER_TENANT, type World } from "./support/fixtures.js";

/** Con segundo factor: la regla del Owner se prueba aparte. */
const member = (userId: string, secondFactor = true) => trustAuthenticatedUser(userId, { secondFactor, identityConfirmed: false });

let w: World;
beforeAll(async () => { w = await createWorld(); });
afterAll(async () => { await w.db.close(); });

const context = async (c: Pool | PoolClient) =>
  (await c.query<{ v: string | null }>("select current_setting('app.tenant_id', true) v")).rows[0]?.v ?? "";
const visible = async (c: Pool | PoolClient) =>
  (await c.query<{ n: number }>("select count(*)::int n from isolation_test.parent_items")).rows[0]?.n;
const enter = async (c: Pool | PoolClient, user: string, tenant: string) =>
  (await c.query<{ role: string }>("select role from access.enter_as_member($1, $2)", [user, tenant])).rows;

describe("B4-04 el contexto persiste al salir de la función y termina con la transacción", () => {
  it.each(["commit", "rollback"])("tras %s", async (end) => {
    const pool = w.db.pool("saas_app");
    const c = await pool.connect();
    await c.query("begin");
    expect(await enter(c, w.a.owner, w.a.id)).toEqual([{ role: "owner" }]);
    expect(await context(c)).toBe(w.a.id);
    expect(await visible(c)).toBe(PER_TENANT);
    await c.query(end);
    expect(await context(c)).toBe("");
    expect(await visible(c)).toBe(0);
    c.release();
  });

  it("fuera de una transacción muere con la instrucción", async () => {
    const pool = w.db.pool("saas_app");
    expect(await enter(pool, w.a.owner, w.a.id)).toHaveLength(1);
    expect(await visible(pool)).toBe(0);
  });

  it("volver a un punto anterior a la entrada lo vacía", async () => {
    const c = await w.db.pool("saas_app").connect();
    await c.query("begin; savepoint antes");
    await enter(c, w.a.owner, w.a.id);
    await c.query("rollback to savepoint antes");
    expect(await context(c)).toBe("");
    expect(await visible(c)).toBe(0);
    await c.query("rollback");
    c.release();
  });
});

describe("B4-07 contexto ausente, vacío y mal formado", () => {
  const insert = "insert into isolation_test.parent_items (tenant_id, code) values ($1, 'x')";

  it("ausente o vacío: cero filas e inserción rechazada", async () => {
    const pool = w.db.pool("saas_app");
    expect(await context(pool)).toBe("");
    expect(await visible(pool)).toBe(0);
    await expect(pool.query(insert, [w.a.id])).rejects.toMatchObject({ code: "42501" });
    await pool.query("select set_config('app.tenant_id', '', false)");
    expect(await visible(pool)).toBe(0);
    await expect(pool.query(insert, [w.a.id])).rejects.toMatchObject({ code: "42501" });
  });

  it("mal formado: error, nunca datos", async () => {
    // `pool.query` descarta la conexión que falla; aquí hace falta conservarla.
    const c = await w.db.pool("saas_app").connect();
    await c.query("select set_config('app.tenant_id', 'no-es-uuid', false)");
    await expect(visible(c)).rejects.toMatchObject({ code: "22P02" });
    await expect(c.query(insert, [w.a.id])).rejects.toMatchObject({ code: "22P02" });
    c.release();
  });
});

describe("B4-08 una transacción, un comercio", () => {
  it.each(["a", "b"] as const)("entrar otra vez (%s) falla y no cambia el contexto", async (other) => {
    const c = await w.db.pool("saas_app").connect();
    await c.query("begin");
    await enter(c, w.shared, w.a.id);
    const entries: [string, unknown[]][] = [
      ["select * from access.enter_as_member($1, $2)", [w.shared, w[other].id]],
      ["select * from access.enter_by_slug($1)", [w[other].slug]],
      ["select * from access.enter_by_integration('whatsapp', $1)", [w[other].externalId]],
    ];
    for (const [text, values] of entries) {
      await c.query("savepoint s");
      await expect(c.query(text, values)).rejects.toMatchObject({ code: "TC001" });
      await c.query("rollback to savepoint s");
      expect(await context(c)).toBe(w.a.id);
    }
    await c.query("rollback");
    c.release();
  });
});

describe("B4-09 pool compartido", () => {
  it("200 transacciones alternadas en dos conexiones, con errores, cancelaciones y cortes", async () => {
    const api = w.db.api(2);
    const faults: Record<number, string> = {
      3: "select 1/0", 7: "select pg_cancel_backend(pg_backend_pid()), pg_sleep(1)", 13: "select pg_terminate_backend(pg_backend_pid()), pg_sleep(1)",
    };
    let failed = 0;
    const pids = new Set<number>();
    await Promise.all(Array.from({ length: 200 }, async (_, i) => {
      const t = i % 2 === 0 ? w.a : w.b;
      const fault = faults[i % 20];
      const work = api.tenants.asMember({ user: member(w.shared), tenantId: t.id }, "tenant.view", async ({ trx }) => {
        const { rows } = await sql<{ tenant_id: string; pid: number }>`select tenant_id, pg_backend_pid() pid from isolation_test.parent_items, pg_sleep(0.001)`.execute(trx);
        expect(rows).toHaveLength(PER_TENANT);
        for (const r of rows) { expect(r.tenant_id).toBe(t.id); pids.add(r.pid); }
        if (fault) await sql.raw(fault).execute(trx);
      });
      if (fault === undefined) await work;
      else { await expect(work).rejects.toThrow(); failed++; }
    }));
    expect(failed).toBe(30);
    expect(pids.size).toBeGreaterThan(2); // las cortadas se reemplazaron
    await api.close();
  });
});

describe("B4-16 límite aceptado (F1-B4-D1)", () => {
  it("SQL arbitrario con saas_app SÍ cambia de comercio: RLS no lo mitiga", async () => {
    const c = await w.db.pool("saas_app").connect();
    await c.query("begin");
    await enter(c, w.a.owner, w.a.id);
    await c.query("select set_config('app.tenant_id', $1, true)", [w.b.id]);
    const { rows } = await c.query<{ tenant_id: string }>("select distinct tenant_id from isolation_test.parent_items");
    expect(rows).toEqual([{ tenant_id: w.b.id }]);
    await c.query("rollback");
    c.release();
  });
});

describe("B4-22 revocación concurrente", () => {
  const user = randomUUID();
  const setStatus = "update app.memberships set status = $1 where tenant_id = $2 and user_id = $3";
  beforeAll(async () => {
    await addUser(w.db, user);
    await w.db.admin("insert into app.memberships (tenant_id, user_id, role, status) values ($1, $2, 'admin', 'active')", [w.a.id, user]);
  });

  it("sin confirmar: no tiene efecto y la entrada no espera", async () => {
    const admin = await w.db.pool("postgres").connect();
    await admin.query("begin");
    await admin.query(setStatus, ["revoked", w.a.id, user]);
    const pool = w.db.pool("saas_app");
    await pool.query("set lock_timeout = '500ms'");
    expect(await enter(pool, user, w.a.id)).toHaveLength(1);
    await admin.query("rollback");
    admin.release();
  });

  it("confirmada después de entrar: esa transacción termina y la siguiente se deniega", async () => {
    const pool = w.db.pool("saas_app");
    const c = await pool.connect();
    await c.query("begin");
    expect(await enter(c, user, w.a.id)).toHaveLength(1);
    await w.db.admin(setStatus, ["revoked", w.a.id, user]);
    expect(await visible(c)).toBe(PER_TENANT);
    await c.query("commit");
    c.release();
    expect(await enter(pool, user, w.a.id)).toEqual([]);
  });

  it("confirmada antes de entrar, aunque la transacción ya estuviera abierta: denegado", async () => {
    await w.db.admin(setStatus, ["active", w.a.id, user]);
    const c = await w.db.pool("saas_app").connect();
    await c.query("begin isolation level read committed");
    await c.query("select 1 from app.tenants");
    await w.db.admin(setStatus, ["revoked", w.a.id, user]);
    expect(await enter(c, user, w.a.id)).toEqual([]);
    await c.query("rollback");
    c.release();
  });
});

const sharedUser = () => member(w.shared);
const count = async (api: Database) =>
  api.tenants.asMember({ user: sharedUser(), tenantId: w.a.id }, "tenant.view", async ({ trx }) => (await sql`select 1 from isolation_test.parent_items`.execute(trx)).rows.length);

describe("B4-25 y B4-37 destino de cada conexión", () => {
  interface Backend { pid: number; started: string }
  const backends = async () =>
    w.db.admin<Backend>("select pid, backend_start::text started from pg_stat_activity where usename = 'saas_app' and application_name = 'test-api' and datname = current_database()");

  /** Pool de una conexión, ya usada una vez. */
  async function oneConnection(): Promise<{ api: Database; before: Backend }> {
    const api = w.db.api(1);
    expect(await count(api)).toBe(PER_TENANT);
    const [before, ...others] = await backends();
    if (before === undefined || others.length > 0) throw new Error("Se esperaba una sola conexión");
    return { api, before };
  }
  async function expectReused(api: Database, before: Backend) {
    expect(await count(api)).toBe(PER_TENANT);
    expect(await backends()).toEqual([before]);
    await api.close();
  }
  async function expectReplaced(api: Database, before: Backend) {
    await expect.poll(async () => (await backends()).some((b) => b.pid === before.pid && b.started === before.started)).toBe(false);
    expect(await count(api)).toBe(PER_TENANT); // el pool recupera su capacidad
    const after = await backends();
    expect(after).toHaveLength(1);
    expect(after).not.toEqual([before]);
    await api.close();
  }

  it("acceso denegado: se reutiliza", async () => {
    const { api, before } = await oneConnection();
    await expect(api.tenants.asMember({ user: sharedUser(), tenantId: randomUUID() }, "tenant.view", async () => Promise.resolve())).rejects.toThrow(TenantAccessDenied);
    await expectReused(api, before);
  });

  it("B4-25 sesión contaminada: no se lee nada y la conexión se destruye", async () => {
    const { api, before } = await oneConnection();
    await api.tenants.asMember({ user: sharedUser(), tenantId: w.b.id }, "tenant.view", async ({ trx }) => { await sql`select set_config('app.tenant_id', ${w.b.id}, false)`.execute(trx); });
    expect(await backends()).toEqual([before]); // sigue en el pool, contaminada
    let reached = false;
    await expect(api.tenants.asMember({ user: sharedUser(), tenantId: w.a.id }, "tenant.view", async () => { reached = true; return Promise.resolve(); })).rejects.toMatchObject({ code: "TC001" });
    expect(reached).toBe(false);
    await expectReplaced(api, before);
  });

  it("error posterior: se reutiliza, sin contexto", async () => {
    const { api, before } = await oneConnection();
    await expect(api.tenants.asMember({ user: sharedUser(), tenantId: w.a.id }, "tenant.view", async ({ trx }) => sql`select 1/0`.execute(trx))).rejects.toMatchObject({ code: "22012" });
    await expectReused(api, before);
  });

  it("falla el propio ROLLBACK: se destruye", async () => {
    const { api, before } = await oneConnection();
    await expect(api.tenants.asMember({ user: sharedUser(), tenantId: w.a.id }, "tenant.view", async ({ trx }) => {
      await w.db.admin("select pg_terminate_backend($1)", [before.pid]);
      return sql`select 1`.execute(trx);
    })).rejects.toThrow();
    await expectReplaced(api, before);
  });

  it("falla al conectar: la petición falla y el lugar en el pool queda libre", async () => {
    const api = w.db.api(1);
    await w.db.admin("alter role saas_app connection limit 0");
    try {
      await expect(count(api)).rejects.toMatchObject({ code: "53300" });
      await expect(count(api)).rejects.toMatchObject({ code: "53300" });
    } finally {
      await w.db.admin("alter role saas_app connection limit -1");
    }
    expect(await count(api)).toBe(PER_TENANT);
    await api.close();
  });

  it("corte de una conexión inactiva: el pool la retira", async () => {
    const { api, before } = await oneConnection();
    await w.db.admin("select pg_terminate_backend($1)", [before.pid]);
    await expectReplaced(api, before);
  });
});

const ok = async () => Promise.resolve("dentro");
const denied = async (work: Promise<unknown>) => {
  // Misma respuesta en todos los casos: no revela el motivo.
  await expect(work).rejects.toThrow(new TenantAccessDenied());
};
const hook = (id: string, provider = "whatsapp") => trustVerifiedWebhook(provider, id);
const tenantOf = async (tx: { tenantId: string }) => Promise.resolve(tx.tenantId);

describe("B4-10 y B4-11 funciones de entrada", () => {

  it("entran los miembros activos, cada uno con su rol, y el compartido en ambos", async () => {
    const { tenants } = w.db.api();
    for (const role of ["owner", "admin", "operator"] as const) {
      expect(await tenants.asMember({ user: member(w.a[role]), tenantId: w.a.id }, "tenant.view", async (_, r) => Promise.resolve(r))).toBe(role);
    }
    for (const t of [w.a, w.b]) expect(await tenants.asMember({ user: member(w.shared), tenantId: t.id }, "tenant.view", ok)).toBe("dentro");
    expect((await tenants.membershipsOf(member(w.shared))).map((m) => m.tenantId).toSorted()).toEqual([w.a.id, w.b.id].toSorted());
  });

  it("B5-06 Owner sin segundo factor en la sesión: no entra ni se ejecuta nada; los demás roles sí", async () => {
    const { tenants } = w.db.api();
    let reached = false;
    await expect(tenants.asMember({ user: member(w.a.owner, false), tenantId: w.a.id }, "tenant.view", async () => { reached = true; return Promise.resolve(); })).rejects.toThrow(SecondFactorRequired);
    expect(reached).toBe(false);
    expect(await tenants.membershipsOf(member(w.a.owner, false))).toHaveLength(1);
    for (const role of ["admin", "operator"] as const) expect(await tenants.asMember({ user: member(w.a[role], false), tenantId: w.a.id }, "tenant.view", ok)).toBe("dentro");
    // La misma persona, Operator en otro comercio, entra en ese.
    await w.db.admin("insert into app.memberships (tenant_id, user_id, role, status) values ($1, $2, 'operator', 'active')", [w.b.id, w.a.owner]);
    try {
      expect(await tenants.asMember({ user: member(w.a.owner, false), tenantId: w.b.id }, "tenant.view", ok)).toBe("dentro");
    } finally {
      await w.db.admin("delete from app.memberships where tenant_id = $1 and user_id = $2", [w.b.id, w.a.owner]);
    }
  });

  it("consultar membresías no da acceso ni fija contexto", async () => {
    const pool = w.db.pool("saas_app");
    await pool.query("begin");
    expect((await pool.query("select * from access.memberships_of_user($1)", [w.shared])).rows).toHaveLength(2);
    expect(await context(pool)).toBe("");
    expect(await visible(pool)).toBe(0);
    await pool.query("rollback");
  });

  it("comercio ajeno, inexistente o suspendido, y parámetros nulos", async () => {
    const { tenants } = w.db.api();
    await denied(tenants.asMember({ user: member(w.a.owner), tenantId: w.b.id }, "tenant.view", ok));
    await denied(tenants.asMember({ user: member(w.a.owner), tenantId: randomUUID() }, "tenant.view", ok));
    await denied(tenants.asMember({ user: member(w.suspended.owner), tenantId: w.suspended.id }, "tenant.view", ok));
    expect(await tenants.membershipsOf(member(w.suspended.owner))).toEqual([]);
    expect(await tenants.membershipsOf(member(randomUUID()))).toEqual([]);
    const pool = w.db.pool("saas_app");
    for (const call of ["enter_as_member(null, null)", "enter_by_slug(null)", "enter_by_integration(null, null)", "memberships_of_user(null)"]) {
      expect((await pool.query(`select * from access.${call}`)).rows).toEqual([]);
    }
  });

  it.each(["suspended", "revoked"])("membresía %s en A: denegada en A, sin afectar a B", async (status) => {
    const { tenants } = w.db.api();
    const set = "update app.memberships set status = $1 where tenant_id = $2 and user_id = $3";
    await w.db.admin(set, [status, w.a.id, w.shared]);
    try {
      await denied(tenants.asMember({ user: member(w.shared), tenantId: w.a.id }, "tenant.view", ok));
      expect(await tenants.asMember({ user: member(w.shared), tenantId: w.b.id }, "tenant.view", ok)).toBe("dentro");
      expect((await tenants.membershipsOf(member(w.shared))).map((m) => m.tenantId)).toEqual([w.b.id]);
    } finally {
      await w.db.admin(set, ["active", w.a.id, w.shared]);
    }
  });

  it("slug e integración: solo los activos y visibles", async () => {
    const { tenants } = w.db.api();
    expect(await tenants.bySlug(w.a.slug, tenantOf)).toBe(w.a.id);
    expect(await tenants.byIntegration(hook(w.a.externalId), tenantOf)).toBe(w.a.id);

    await denied(tenants.bySlug("no-existe", ok));
    await denied(tenants.bySlug(w.suspended.slug, ok));
    await denied(tenants.byIntegration(hook(randomUUID()), ok));
    await denied(tenants.byIntegration(hook(w.a.externalId, "otro"), ok));
    await denied(tenants.byIntegration(hook(w.suspended.externalId), ok));
    await w.db.admin("update app.tenants set is_public = false where id = $1", [w.a.id]);
    await denied(tenants.bySlug(w.a.slug, ok));
    await w.db.admin("update app.tenants set is_public = true where id = $1", [w.a.id]);
    for (const status of ["suspended", "revoked"]) {
      await w.db.admin("update app.integrations set status = $1 where tenant_id = $2", [status, w.a.id]);
      await denied(tenants.byIntegration(hook(w.a.externalId), ok));
    }
    await w.db.admin("update app.integrations set status = 'active' where tenant_id = $1", [w.a.id]);
  });

  it("F1-B4-D8 estado de comercio no reconocido o nulo: denegado en las tres entradas", async () => {
    // La tabla no permite guardarlo, así que se retiran sus restricciones solo para esta prueba.
    await w.db.admin("alter table app.tenants drop constraint tenants_status_check, alter column status drop not null");
    const { tenants } = w.db.api();
    for (const status of ["ACTIVE", "active ", "", "otro", null]) {
      await w.db.admin("update app.tenants set status = $1 where id = $2", [status, w.a.id]);
      await denied(tenants.asMember({ user: member(w.a.owner), tenantId: w.a.id }, "tenant.view", ok));
      await denied(tenants.bySlug(w.a.slug, ok));
      await denied(tenants.byIntegration(trustVerifiedWebhook("whatsapp", w.a.externalId), ok));
      expect(await tenants.membershipsOf(member(w.a.owner))).toEqual([]);
    }
    await w.db.admin("update app.tenants set status = 'active' where id = $1", [w.a.id]);
    await w.db.admin("alter table app.tenants alter column status set not null, add constraint tenants_status_check check (status in ('active', 'suspended'))");
  });
});
