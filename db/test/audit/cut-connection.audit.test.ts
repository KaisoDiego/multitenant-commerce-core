/**
 * Auditoría separada F1, punto 19, caso no detectable B4-08 («no escuchar el corte en uso»).
 * Hipótesis del auditor: la batería no lo detecta porque ninguna prueba corta una conexión prestada **entre consultas**.
 * Mientras hay una consulta en curso, el error va a esa consulta; pg-pool quita su escuchador al prestar la conexión
 * (pg-pool `_acquireClient`: `client.removeListener('error', idleListener)`), así que entre consultas el evento `error`
 * solo lo atiende el escuchador de `discardingPool`. Sin él, EventEmitter lanzaría una excepción no capturada.
 *
 * La prueba no provoca esa excepción (tumbaría el proceso de Vitest): demuestra que el evento se emite, que la conexión
 * prestada solo tiene el escuchador del producto, y que con él la conexión se descarta y el pool sigue sirviendo.
 */
import { evidence } from "./evidence.js";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { discardingPool } from "../../../packages/db/src/discarding-pool.js";
import { createProduct, type TestDatabase } from "../support/database.js";

const OUT = new URL("../../../docs/evidence/f1-audit-20261213/", import.meta.url);
const write = evidence(OUT);
const log: string[] = [];
let db: TestDatabase;

beforeAll(async () => { db = await createProduct(); }, 120_000);
afterAll(async () => {
  write("23-corte-conexion-B4-08.txt", `${log.join("\n")}\n`);
  await db.close();
});

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("auditoría F1 punto 19: B4-08, corte de una conexión prestada entre consultas", () => {
  it("con discardingPool: el evento se atiende, la conexión se descarta y el pool sigue", async () => {
    const raw = new Pool({ connectionString: db.url("saas_app"), max: 1, application_name: "audit-b4-08" });
    raw.on("error", () => undefined);
    let borrowed: PoolClient | undefined;
    raw.on("acquire", (c) => { borrowed = c; });
    const pool = discardingPool(raw);
    try {
      const c = await pool.connect();
      const pid = Number(((await c.query("select pg_backend_pid() p", [])) as { rows: { p: number }[] }).rows[0]?.p);
      const listeners = borrowed?.listenerCount("error");
      const seen = { message: "" };
      borrowed?.on("error", (e: Error) => { seen.message = e.message; });             // espía, después del escuchador del producto
      await db.admin("select pg_terminate_backend($1)", [pid]);
      for (let i = 0; i < 50; i++) { if (seen.message !== "") break; await pause(100); }
      c.release();
      const c2 = await pool.connect();
      const pid2 = Number(((await c2.query("select pg_backend_pid() p", [])) as { rows: { p: number }[] }).rows[0]?.p);
      c2.release();
      log.push(`prestada: escuchadores de error=${String(listeners)} (solo el de discardingPool) | evento emitido entre consultas: ${seen.message === "" ? "no" : `sí («${seen.message}»)`} | pid ${String(pid)} → ${String(pid2)}`);
      expect(listeners).toBe(1);
      expect(seen.message).not.toBe("");
      expect(pid2).not.toBe(pid);
    } finally { await pool.end(); }
  });

  it("sin el escuchador (el defecto B4-08): la conexión prestada no tiene ninguno", async () => {
    const raw = new Pool({ connectionString: db.url("saas_app"), max: 1, application_name: "audit-b4-08-raw" });
    raw.on("error", () => undefined);
    try {
      const c = await raw.connect();
      const n = c.listenerCount("error");
      log.push(`pg.Pool sin envoltura: escuchadores de error en la prestada=${String(n)}; un corte entre consultas sería una excepción no capturada`);
      expect(n).toBe(0);
      c.release();
    } finally { await raw.end(); }
  });
});
