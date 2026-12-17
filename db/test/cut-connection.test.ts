/**
 * B4-08 (hallazgo A-03 de la auditoría separada de Fase 1, D-KIT-054): una conexión prestada que se corta entre
 * consultas. Basada en `db/test/audit/cut-connection.audit.test.ts`, del auditor, sin escribir evidencia.
 *
 * Al prestar una conexión, pg-pool le quita su escuchador de errores. Entre consultas, el evento `error` de un corte
 * solo lo atiende el de `discardingPool`: sin él sería una excepción no capturada y la conexión no se marcaría para
 * descartar. La prueba no provoca esa excepción, que tumbaría el proceso de Vitest: comprueba que el escuchador
 * existe y que, tras el corte, la conexión se devuelve marcada para destruir. Que no vuelva al pool no distingue nada,
 * porque pg descarta por su cuenta una conexión terminada.
 *
 * Corte durante una consulta (hallazgo de B5-20, D-KIT-078): la consulta falla con FATAL antes de que se cierre el
 * socket. Liberada en ese momento, sin el arreglo volvía al pool y la consulta siguiente fallaba.
 */
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { discardingPool } from "../../packages/db/src/discarding-pool.js";
import { createProduct, type TestDatabase } from "./support/database.js";

let db: TestDatabase;
beforeAll(async () => { db = await createProduct(); });
afterAll(async () => db.close());

/** La conexión de `discardingPool` sigue la interfaz de Kysely: `query(sql, parámetros)`. */
interface Queryable { query: (sql: string, parameters: readonly unknown[]) => Promise<{ rows: unknown[] }> }
const pidOf = async (c: Queryable) => {
  const [row] = (await c.query("select pg_backend_pid() p", [])).rows;
  return typeof row === "object" && row !== null && "p" in row ? Number(row.p) : Number.NaN;
};

describe("B4-08: corte de una conexión prestada entre consultas", () => {
  it("la prestada tiene el escuchador del producto y, tras el corte, se devuelve marcada para destruir", async () => {
    const raw = new Pool({ connectionString: db.url("saas_app"), max: 1, application_name: "b4-08" });
    raw.on("error", () => undefined);
    let borrowed: PoolClient | undefined;
    raw.on("acquire", (c) => { borrowed = c; });
    const pool = discardingPool(raw);
    try {
      const c = await pool.connect();
      // pg-pool asigna `release` después de emitir `acquire`: se envuelve ahora, antes de que discardingPool la llame.
      let destroyed: boolean | undefined;
      const client = borrowed;
      if (client !== undefined) {
        const original = client.release.bind(client);
        client.release = (destroy?: Error | boolean) => { destroyed = destroy !== undefined && destroy !== false; original(destroy); };
      }
      try {
        const pid = await pidOf(c);
        expect(client?.listenerCount("error"), "escuchadores de error en la conexión prestada").toBe(1);
        // Se sabe que el evento llegó; este espía no impide la excepción si faltara el escuchador del producto.
        const seen = new Promise<void>((resolve) => { client?.once("error", () => { resolve(); }); });
        await db.admin("select pg_terminate_backend($1)", [pid]);
        await seen;
      } finally {
        // Siempre se devuelve: con una conexión prestada, pool.end() esperaría hasta agotar el tiempo de la prueba.
        c.release();
      }
      expect(destroyed, "la conexión cortada se devuelve marcada para destruir").toBe(true);
      // El pool sigue sirviendo con una conexión nueva.
      const next = await pool.connect();
      try {
        expect(await pidOf(next)).toBeGreaterThan(0);
      } finally {
        next.release();
      }
    } finally {
      await pool.end();
    }
  });
});

describe("B4-08: corte de una conexión prestada durante una consulta", () => {
  it("liberada en cuanto falla la consulta, antes de cerrarse el socket, se destruye y la siguiente consulta funciona", async () => {
    const raw = new Pool({ connectionString: db.url("saas_app"), max: 1, application_name: "b4-08-consulta" });
    raw.on("error", () => undefined);
    let borrowed: PoolClient | undefined;
    raw.on("acquire", (c) => { borrowed = c; });
    const pool = discardingPool(raw);
    try {
      const c = await pool.connect();
      let destroyed: boolean | undefined;
      const client = borrowed;
      if (client !== undefined) {
        const original = client.release.bind(client);
        client.release = (destroy?: Error | boolean) => { destroyed = destroy !== undefined && destroy !== false; original(destroy); };
      }
      let failure: unknown;
      try {
        const pid = await pidOf(c);
        const running = c.query("select pg_sleep(30)", []).then(() => undefined, (error: unknown) => error);
        await expect.poll(async () => db.admin("select 1 from pg_stat_activity where pid = $1 and query like '%pg_sleep%'", [pid]), { timeout: 5_000 }).toHaveLength(1);
        await db.admin("select pg_terminate_backend($1)", [pid]);
        failure = await running;
      } finally {
        // Se libera sin esperar nada más: es el momento en que el socket todavía puede seguir abierto.
        c.release();
      }
      expect(failure, "la consulta cortada falla con 57P01").toMatchObject({ code: "57P01", severity: "FATAL" });
      expect(destroyed, "la conexión cortada se devuelve marcada para destruir").toBe(true);
      const next = await pool.connect();
      try {
        expect(await pidOf(next)).toBeGreaterThan(0);
      } finally {
        next.release();
      }
    } finally {
      await pool.end();
    }
  });
});
