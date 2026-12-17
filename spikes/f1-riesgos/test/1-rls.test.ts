import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { conTenant, crearDb, crearPool } from "../src/db.js";

const A = randomUUID();
const B = randomUUID();
const POR_TENANT = 5;

const admin = crearPool("postgres", 1);
const pool1 = crearPool("app", 1); // una sola conexion: la reutilizacion es segura, no casual
const pool2 = crearPool("app", 2);
const db1 = crearDb(pool1);
const db2 = crearDb(pool2);

const pid = async () => (await pool1.query<{ pid: number }>("select pg_backend_pid() pid")).rows[0]?.pid;
const visibles = async (q: pg.Pool) =>
  (await q.query<{ n: number }>("select count(*)::int n from tienda.categoria")).rows[0]?.n;
const deB = async () =>
  (await admin.query<{ id: string; nombre: string }>("select id, nombre from tienda.categoria where tenant_id=$1 order by id", [B])).rows;

beforeAll(async () => {
  for (const t of [A, B]) {
    for (let i = 0; i < POR_TENANT; i++) {
      await admin.query("insert into tienda.categoria(tenant_id,nombre) values ($1,$2)", [t, `c${String(i)}`]);
    }
  }
});
afterAll(async () => {
  await admin.query("delete from tienda.producto where tenant_id in ($1,$2)", [A, B]);
  await admin.query("delete from tienda.categoria where tenant_id in ($1,$2)", [A, B]);
  await Promise.all([db1.destroy(), db2.destroy(), admin.end()]);
});

describe("Prueba 1: RLS y pool compartido", () => {
  it("1.1 el rol real no es propietario, superusuario ni tiene BYPASSRLS", async () => {
    const r = await pool1.query(
      `select current_user u, session_user s, r.rolsuper, r.rolbypassrls,
        (select bool_or(pg_has_role(current_user, c.relowner, 'MEMBER')) from pg_class c
          where c.relnamespace='tienda'::regnamespace) es_propietario,
        (select bool_and(relrowsecurity and relforcerowsecurity) from pg_class c
          where c.relnamespace='tienda'::regnamespace and relkind='r') rls_forzado
       from pg_roles r where r.rolname=current_user`,
    );
    expect(r.rows[0]).toEqual({
      u: "app", s: "app", rolsuper: false, rolbypassrls: false, es_propietario: false, rls_forzado: true,
    });
  });

  it("1.2 cada contexto ve solo sus filas", async () => {
    for (const t of [A, B]) {
      const filas = await conTenant(db1, t, (trx) => trx.selectFrom("tienda.categoria").selectAll().execute());
      expect(filas).toHaveLength(POR_TENANT);
      expect(filas.every((f) => f.tenant_id === t)).toBe(true);
    }
  });

  it("1.3 sin contexto no hay filas ni inserciones", async () => {
    expect(await visibles(pool1)).toBe(0);
    await expect(pool1.query("insert into tienda.categoria(tenant_id,nombre) values ($1,'x')", [A])).rejects.toMatchObject({ code: "42501" });
  });

  it("1.4 con contexto de A no se puede tocar B aunque se conozca su ID", async () => {
    const antes = await deB();
    const id = antes[0]?.id ?? "";
    await conTenant(db1, A, async (trx) => {
      expect(await trx.selectFrom("tienda.categoria").selectAll().where("id", "=", id).execute()).toEqual([]);
      const u = await trx.updateTable("tienda.categoria").set({ nombre: "robo" }).where("id", "=", id).executeTakeFirst();
      expect(u.numUpdatedRows).toBe(0n);
      const d = await trx.deleteFrom("tienda.categoria").where("id", "=", id).executeTakeFirst();
      expect(d.numDeletedRows).toBe(0n);
    });
    await expect(
      conTenant(db1, A, (trx) => trx.insertInto("tienda.categoria").values({ tenant_id: B, nombre: "intrusa" }).execute()),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      conTenant(db1, A, (trx) => trx.updateTable("tienda.categoria").set({ tenant_id: B }).execute()),
    ).rejects.toMatchObject({ code: "42501" });
    expect(await deB()).toEqual(antes);
  });

  it("1.5 tras COMMIT la misma conexion no conserva el contexto", async () => {
    const p = await pid();
    await conTenant(db1, A, async (trx) => {
      const r = await sql<{ pid: number }>`select pg_backend_pid() pid`.execute(trx);
      expect(r.rows[0]?.pid).toBe(p);
    });
    expect(await pid()).toBe(p);
    expect(await visibles(pool1)).toBe(0);
    const r = await pool1.query<{ v: string | null }>("select current_setting('app.tenant_id', true) v");
    expect(r.rows[0]?.v).toBe(""); // '' y no NULL: por eso la politica usa nullif
  });

  it("1.6 tampoco tras ROLLBACK ni tras un error SQL", async () => {
    const p = await pid();
    await expect(
      conTenant(db1, A, async (trx) => {
        await trx.insertInto("tienda.categoria").values({ tenant_id: A, nombre: "temporal" }).execute();
        throw new Error("rollback voluntario");
      }),
    ).rejects.toThrow("rollback voluntario");
    expect(await pid()).toBe(p);
    expect(await visibles(pool1)).toBe(0);

    await expect(conTenant(db1, A, (trx) => sql`select 1/0`.execute(trx))).rejects.toMatchObject({ code: "22012" });
    expect(await pid()).toBe(p);
    expect(await visibles(pool1)).toBe(0);
    expect(await conTenant(db1, A, (trx) => trx.selectFrom("tienda.categoria").selectAll().execute())).toHaveLength(POR_TENANT);
  });

  it("1.7 pool de 2 y 200 transacciones concurrentes sin filas ajenas", async () => {
    const pids = new Set<number>();
    let fallosProvocados = 0;
    await Promise.all(
      Array.from({ length: 200 }, async (_, i) => {
        const t = i % 2 === 0 ? A : B;
        const falla = i % 10 === 3;
        try {
          await conTenant(db2, t, async (trx) => {
            const r = await sql<{ pid: number; tenant_id: string }>`
              select pg_backend_pid() pid, tenant_id from tienda.categoria, pg_sleep(0.002)`.execute(trx);
            expect(r.rows).toHaveLength(POR_TENANT);
            for (const f of r.rows) {
              pids.add(f.pid);
              expect(f.tenant_id).toBe(t);
            }
            if (falla) await sql`select 1/0`.execute(trx);
          });
        } catch (e) {
          if (!falla || (e as { code?: string }).code !== "22012") throw e;
          fallosProvocados++;
        }
      }),
    );
    expect(pids.size).toBe(2);
    expect(fallosProvocados).toBe(20);
    expect(await visibles(pool2)).toBe(0);
  });

  it("1.8 la clave foranea compuesta impide relacionar tenants", async () => {
    const ajena = (await deB())[0]?.id ?? "";
    await expect(
      conTenant(db1, A, (trx) =>
        trx.insertInto("tienda.producto").values({ tenant_id: A, categoria_id: ajena, nombre: "p" }).execute()),
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("1.9 inversa: con contexto de sesion la contaminacion SI aparece", async () => {
    await pool1.query("select set_config('app.tenant_id', $1, false)", [A]);
    expect(await visibles(pool1)).toBe(POR_TENANT);
    await pool1.query("reset app.tenant_id");
    expect(await visibles(pool1)).toBe(0);
  });

  it("extra: FORCE aplica RLS tambien al propietario", async () => {
    const c = await admin.connect();
    try {
      await c.query("begin");
      await c.query("set local role propietario");
      expect((await c.query<{ n: number }>("select count(*)::int n from tienda.categoria")).rows[0]?.n).toBe(0);
      await c.query("reset role");
      await c.query("alter table tienda.categoria no force row level security");
      await c.query("set local role propietario");
      expect((await c.query<{ n: number }>("select count(*)::int n from tienda.categoria")).rows[0]?.n).toBe(2 * POR_TENANT);
    } finally {
      await c.query("rollback");
      c.release();
    }
  });
});
