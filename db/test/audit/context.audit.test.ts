/**
 * Auditoría separada F1, punto 5 (riesgo 1, condiciones 5 y 6; R01): contexto del comercio ausente, vacío,
 * ajeno y manipulado, y que el contexto no pase a la transacción siguiente en un pool compartido.
 * Con la credencial real saas_app, en una base nueva del producto.
 */
import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { trustAuthenticatedUser } from "@saas/application";
import type { Database } from "@saas/db";
import { sql } from "kysely";
import { codeOf, first } from "./narrow.js";
import { createProduct, type TestDatabase } from "../support/database.js";
import { createShop, type Member } from "../support/shop.js";

let db: TestDatabase;
let app: Pool;
let a: { id: string; owner: Member }; let b: { id: string; owner: Member };
let catA: string; let catB: string;

beforeAll(async () => {
  db = await createProduct();
  app = db.pool("saas_app", 2);
  const sa = await createShop(db, ["owner"]); const sb = await createShop(db, ["owner"]);
  a = { id: sa.id, owner: first(sa.members) }; b = { id: sb.id, owner: first(sb.members) };
  catA = randomUUID(); catB = randomUUID();
  await db.admin("insert into app.categories (tenant_id, id, name) values ($1, $2, 'cat A'), ($3, $4, 'cat B')", [a.id, catA, b.id, catB]);
});
afterAll(async () => { await db.close(); });

/** Transacción READ COMMITTED con saas_app que siempre se revierte. */
async function tx<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await app.connect();
  try {
    await c.query("begin isolation level read committed");
    return await work(c);
  } finally {
    await c.query("rollback").catch(() => undefined);
    c.release(true);
  }
}
const outcomeOf = async (p: Promise<unknown>) => p.then(() => "ok", codeOf);
const create = (c: PoolClient, actor: string) => c.query("select guard.create_category($1, 'nueva', null, 0, $2, $3) r", [actor, randomUUID(), randomUUID()]);
const visible = async (c: PoolClient) => (await c.query<{ id: string }>("select id from app.categories order by id")).rows.map((r) => r.id);

describe("punto 5: contexto ausente, vacío, ajeno y manipulado", () => {
  it("ausente: saas_app no ve filas de ningún comercio y guard rechaza con GD002", async () => {
    await tx(async (c) => {
      expect(await visible(c)).toEqual([]);
      expect((await c.query("select count(*)::int n from app.tenants")).rows[0]).toEqual({ n: 0 });
      expect(await outcomeOf(create(c, a.owner.user))).toBe("GD002");
    });
  });

  it("vacío: current_tenant() es nulo, no ve nada y guard rechaza con GD002", async () => {
    await tx(async (c) => {
      await c.query("select set_config('app.tenant_id', '', true)");
      expect((await c.query("select app.current_tenant() t")).rows[0]).toEqual({ t: null });
      expect(await visible(c)).toEqual([]);
      expect(await outcomeOf(create(c, a.owner.user))).toBe("GD002");
    });
  });

  it("ajeno: entrar en B como Owner de A no devuelve fila ni fija contexto", async () => {
    await tx(async (c) => {
      const r = await c.query("select role from access.enter_as_member($1, $2)", [a.owner.user, b.id]);
      expect(r.rows).toEqual([]);
      expect((await c.query("select app.current_tenant() t")).rows[0]).toEqual({ t: null });
      expect(await visible(c)).toEqual([]);
    });
  });

  it("entrada válida: solo ve lo suyo", async () => {
    await tx(async (c) => {
      expect((await c.query("select role from access.enter_as_member($1, $2)", [a.owner.user, a.id])).rows).toEqual([{ role: "owner" }]);
      expect(await visible(c)).toEqual([catA]);
    });
  });

  it("segunda entrada en la misma transacción: TC001", async () => {
    await tx(async (c) => {
      await c.query("select role from access.enter_as_member($1, $2)", [a.owner.user, a.id]);
      expect(await outcomeOf(c.query("select role from access.enter_as_member($1, $2)", [b.owner.user, b.id]))).toBe("TC001");
    });
  });

  it("manipulado con texto no uuid: las consultas fallan, no ven datos", async () => {
    await tx(async (c) => {
      await c.query("select set_config('app.tenant_id', 'x'' or true --', true)");
      expect(await outcomeOf(visible(c))).toBe("22P02");
    });
  });

  it("manipulado tras entrar en A: guard no escribe en B con el actor de A (GD003, nada cambia)", async () => {
    await tx(async (c) => {
      await c.query("select role from access.enter_as_member($1, $2)", [a.owner.user, a.id]);
      await c.query("select set_config('app.tenant_id', $1, true)", [b.id]);
      expect(await outcomeOf(create(c, a.owner.user))).toBe("GD003");
    });
    expect((await db.admin("select count(*)::int n from app.categories where tenant_id = $1", [b.id]))[0]).toEqual({ n: 1 });
  });

  it("RIESGO 1 (aceptado), observado: con SQL arbitrario, saas_app que fija el contexto a mano LEE otro comercio", async () => {
    // No es un fallo nuevo: es el riesgo residual 1 del bloque 4. Se registra la observación con evidencia.
    await tx(async (c) => {
      await c.query("select set_config('app.tenant_id', $1, true)", [b.id]);
      expect(await visible(c)).toEqual([catB]);
      // Y con el usuario de B, que la entrada toma como parámetro, también escribiría en B.
      expect(await outcomeOf(create(c, b.owner.user))).toBe("ok");
    });
  });
});

const user = (m: Member) => trustAuthenticatedUser(m.user, { secondFactor: true, identityConfirmed: true });

describe("punto 5: el contexto no pasa a la transacción siguiente en un pool compartido", () => {
  let database: Database;
  beforeAll(() => { database = db.api(1); });

  it("misma conexión, transacción siguiente: sin contexto anterior", async () => {
    const pids: number[] = [];
    const seen = await database.tenants.asMember({ user: user(a.owner), tenantId: a.id }, "tenant.view", async (t) => {
      const { rows } = await sql<{ pid: number; t: string }>`select pg_backend_pid() pid, app.current_tenant()::text t`.execute(t.trx);
      pids.push(rows[0]?.pid ?? 0);
      return rows[0]?.t;
    });
    expect(seen).toBe(a.id);
    // Fuera de asMember no hay forma de consultar con saas_app a través del producto. Se comprueba con la siguiente entrada:
    const next = await database.tenants.asMember({ user: user(b.owner), tenantId: b.id }, "tenant.view", async (t) => {
      const { rows } = await sql<{ pid: number; t: string; cats: string[] }>`select pg_backend_pid() pid, app.current_tenant()::text t, array(select id::text from app.categories) cats`.execute(t.trx);
      return rows[0];
    });
    expect(next?.pid).toBe(pids[0]); // la misma conexión del pool
    expect(next?.t).toBe(b.id);
    expect(next?.cats).toEqual([catB]);
  });

  it("conexión contaminada a nivel de sesión: la siguiente entrada la detecta (TC001), la descarta y la de después no hereda nada", async () => {
    const pid = await database.tenants.asMember({ user: user(a.owner), tenantId: a.id }, "tenant.view", async (t) => {
      const { rows } = await sql<{ pid: number }>`select pg_backend_pid() pid, set_config('app.tenant_id', ${a.id}, false)`.execute(t.trx);
      return rows[0]?.pid;
    });
    // El valor de sesión sobrevive al COMMIT en esa conexión: la entrada siguiente debe negarse.
    const second = await database.tenants.asMember({ user: user(b.owner), tenantId: b.id }, "tenant.view", async () => "entró").then((x) => x, codeOf);
    expect(second).toBe("TC001");
    const third = await database.tenants.asMember({ user: user(b.owner), tenantId: b.id }, "tenant.view", async (t) => {
      const { rows } = await sql<{ pid: number; cats: string[] }>`select pg_backend_pid() pid, array(select id::text from app.categories) cats`.execute(t.trx);
      return rows[0];
    });
    expect(third?.pid).not.toBe(pid);
    expect(third?.cats).toEqual([catB]);
  });
});
