import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { fromKysely, PgBoss } from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { conTenant, crearDb, crearPool } from "../src/db.js";

const COLA = "spike-evento";
const T = randomUUID();
const admin = crearPool("postgres", 1); // mira desde fuera, sin RLS
const pool = crearPool("app", 4);
const db = crearDb(pool);
const boss = new PgBoss({ db: { executeSql: (t, v) => pool.query(t, v as unknown[]) }, schema: "pgboss", createSchema: false, schedule: false });
const errores: unknown[] = [];
boss.on("error", (e) => errores.push(e));

const tareas = async (clave: string) =>
  (await admin.query<{ n: number }>("select count(*)::int n from pgboss.job where data->>'clave'=$1", [clave])).rows[0]?.n;
const cambios = async (clave: string) =>
  (await admin.query<{ n: number }>("select count(*)::int n from tienda.categoria where nombre=$1", [clave])).rows[0]?.n;

beforeAll(async () => { await boss.start(); await boss.createQueue(COLA); });
afterAll(async () => {
  await boss.stop({ graceful: false });
  await admin.query("delete from tienda.categoria where tenant_id=$1", [T]);
  await Promise.all([db.destroy(), admin.end()]);
});

describe("Prueba 2: pg-boss dentro de una transaccion de Kysely", () => {
  it("2.1 y 2.2 misma conexion y transaccion; invisible hasta confirmar", async () => {
    const clave = randomUUID();
    await conTenant(db, T, async (trx) => {
      await trx.insertInto("tienda.categoria").values({ tenant_id: T, nombre: clave }).execute();
      const id = await boss.send(COLA, { clave }, { db: fromKysely(trx) });
      expect(id).toEqual(expect.any(String));
      const r = await sql<{ misma: boolean }>`
        select j.xmin = c.xmin as misma from pgboss.job j, tienda.categoria c
        where j.data->>'clave' = ${clave} and c.nombre = ${clave}`.execute(trx);
      expect(r.rows).toEqual([{ misma: true }]); // la misma transaccion escribio ambas filas
      expect(await tareas(clave)).toBe(0);
      expect(await cambios(clave)).toBe(0);
    });
    expect([await tareas(clave), await cambios(clave)]).toEqual([1, 1]);
  });

  it("2.3 ROLLBACK elimina el cambio y la tarea", async () => {
    const clave = randomUUID();
    await expect(conTenant(db, T, async (trx) => {
      await trx.insertInto("tienda.categoria").values({ tenant_id: T, nombre: clave }).execute();
      expect(await boss.send(COLA, { clave }, { db: fromKysely(trx) })).not.toBeNull();
      throw new Error("rollback voluntario");
    })).rejects.toThrow("rollback voluntario");
    expect([await tareas(clave), await cambios(clave)]).toEqual([0, 0]);
  });

  it("2.4 un error SQL posterior elimina el cambio y la tarea", async () => {
    const clave = randomUUID();
    await expect(conTenant(db, T, async (trx) => {
      await trx.insertInto("tienda.categoria").values({ tenant_id: T, nombre: clave }).execute();
      expect(await boss.send(COLA, { clave }, { db: fromKysely(trx) })).not.toBeNull();
      await trx.insertInto("tienda.categoria").values({ tenant_id: T, nombre: "" }).execute();
    })).rejects.toMatchObject({ code: "23514" });
    expect([await tareas(clave), await cambios(clave)]).toEqual([0, 0]);
  });

  it("2.6 inversa: fuera de la transaccion la tarea SI sobrevive al ROLLBACK", async () => {
    const clave = randomUUID();
    await expect(conTenant(db, T, async (trx) => {
      await trx.insertInto("tienda.categoria").values({ tenant_id: T, nombre: clave }).execute();
      await boss.send(COLA, { clave }); // sin la opcion db
      throw new Error("rollback voluntario");
    })).rejects.toThrow("rollback voluntario");
    expect([await tareas(clave), await cambios(clave)]).toEqual([1, 0]);
  });

  it("2.5 tras COMMIT un worker procesa la tarea una vez", async () => {
    const clave = randomUUID();
    const vistas: string[] = [];
    await boss.work<{ clave: string }>(COLA, { pollingIntervalSeconds: 0.5 }, (lote) => {
      for (const j of lote) vistas.push(j.data.clave);
      return Promise.resolve();
    });
    await conTenant(db, T, async (trx) => {
      await trx.insertInto("tienda.categoria").values({ tenant_id: T, nombre: clave }).execute();
      await boss.send(COLA, { clave }, { db: fromKysely(trx) });
    });
    await expect.poll(() => vistas.includes(clave), { timeout: 15_000 }).toBe(true);
    await expect.poll(async () => (await admin.query<{ state: string }>("select state from pgboss.job where data->>'clave'=$1", [clave])).rows[0]?.state, { timeout: 15_000 }).toBe("completed");
    await new Promise((r) => setTimeout(r, 1500));
    expect(vistas.filter((c) => c === clave)).toHaveLength(1);
    expect(errores).toEqual([]);
  });
});
