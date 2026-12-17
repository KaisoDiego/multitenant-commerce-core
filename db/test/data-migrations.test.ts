import { randomUUID } from "node:crypto";
import { connect, createServer } from "node:net";
import { Client, type Pool, type PoolClient } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseDataMigration } from "../src/data-migration-file.js";
import { migrate, type MigrationReport } from "../src/migrator.js";
import { createEmpty, directoryWith, rolledBack, testServer, type TestDatabase } from "./support/database.js";
import { killAndRestart } from "./support/server.js";

/** Dos tablas sin clave foránea entre ellas: la añade una migración de datos. */
const ORDERS = `
  CREATE TABLE app.parents (tenant_id uuid NOT NULL REFERENCES app.tenants (id), id int NOT NULL, PRIMARY KEY (tenant_id, id));
  CREATE TABLE app.children (tenant_id uuid NOT NULL REFERENCES app.tenants (id), id int NOT NULL, parent_id int, PRIMARY KEY (tenant_id, id));
  ALTER TABLE app.parents ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
  ALTER TABLE app.children ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
  CREATE POLICY tenant_isolation ON app.parents TO saas_app USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());
  CREATE POLICY tenant_isolation ON app.children TO saas_app USING (tenant_id = app.current_tenant()) WITH CHECK (tenant_id = app.current_tenant());`;
const PROMOTE = (where = "role = 'operator'") => `-- @data-migration
-- @table app.memberships
-- @pending
role = 'operator'
-- @update
UPDATE app.memberships SET role = 'admin' WHERE ${where};
`;
const FOREIGN_KEY = "-- @data-migration\n-- @foreign-key app.children children_parent_fk (tenant_id, parent_id) references app.parents (tenant_id, id)\n";
const PLAIN_FOREIGN_KEY = "ALTER TABLE app.children ADD CONSTRAINT children_parent_fk FOREIGN KEY (tenant_id, parent_id) REFERENCES app.parents (tenant_id, id);";

let db: TestDatabase;
let tenants: { a: string; b: string; suspended: string };

beforeEach(async () => {
  db = await createEmpty();
  tenants = { a: randomUUID(), b: randomUUID(), suspended: randomUUID() };
  const base = await migrate({ connectionString: db.url("saas_migrator"), directory: await directoryWith({ "0002_orders.sql": ORDERS }) });
  if (base.outcome !== "applied") throw new Error("Base de partida fallida", { cause: base.error });
  for (const [name, id] of Object.entries(tenants)) {
    await db.admin("insert into app.tenants (id, name, slug, status, timezone, currency) values ($1, $2, $2, $3, 'UTC', 'CLP')", [id, name, name === "suspended" ? "suspended" : "active"]);
    await db.admin("insert into app.memberships (tenant_id, user_id, role, status) select $1, gen_random_uuid(), r, 'active' from unnest(array['owner', 'operator', 'operator']) r", [id]);
    await db.admin("insert into app.parents values ($1, 1)", [id]);
    await db.admin("insert into app.children values ($1, 1, 1), ($1, 2, null)", [id]);
  }
});
afterEach(async () => { await db.close(); });

interface RunOptions { url?: string; lockTimeoutMs?: number; onPhase?: (phase: number) => Promise<void> }
const run = async (text: string, o: RunOptions = {}): Promise<MigrationReport> =>
  migrate({
    connectionString: o.url ?? db.url("saas_migrator"), directory: await directoryWith({ "0002_orders.sql": ORDERS, "0003_datos.sql": text }),
    lockTimeoutMs: o.lockTimeoutMs ?? 5_000, ...(o.onPhase ? { onPhase: o.onPhase } : {}),
  });

/** Todo lo que una migración revertida debe dejar igual. */
const state = async () => ({
  memberships: await db.admin("select tenant_id, id, role from app.memberships order by 1, 2"),
  tenants: await db.admin("select * from app.tenants order by id"),
  policies: await db.admin("select * from pg_policies order by schemaname, tablename, policyname"),
  constraints: await db.admin("select conname from pg_constraint order by 1"),
  applied: await db.admin("select name from public.migration_checksum order by 1"),
});
async function expectReverted(text: string, error: unknown, o: RunOptions = {}): Promise<void> {
  const before = await state();
  expect(await run(text, o)).toMatchObject({ outcome: "reverted", problems: [], error });
  expect(await state()).toEqual(before);
}
const message = (part: string): unknown => ({ message: expect.stringContaining(part) as unknown });
const migratorPid = async () =>
  (await db.admin<{ pid: number }>("select pid from pg_stat_activity where usename = 'saas_migrator' and datname = current_database()"))[0]?.pid;
async function asOwner<T>(pool: Pool, work: (c: PoolClient) => Promise<T>): Promise<T> {
  return rolledBack(pool, async (c) => { await c.query("set local role saas_owner"); return work(c); });
}

describe("B4-23 migración de datos", () => {
  it("completa: cambia todos los comercios, también el suspendido, y no deja rastro", async () => {
    const before = await state();
    const phases: number[] = [];
    const report = await run(PROMOTE(), { onPhase: async (p) => { phases.push(p); return Promise.resolve(); } });
    expect(report).toMatchObject({ outcome: "applied", problems: [] });
    expect(phases).toEqual([1, 2, 3, 4, 5, 6]);
    expect(report.evidence?.["0003_datos"]?.tenants).toEqual(Object.values(tenants).toSorted().map((tenantId) => ({ tenantId, expected: 2, updated: 2 })));
    expect(await db.admin("select 1 from app.memberships where role = 'operator'")).toEqual([]);
    const after = await state();
    expect(after.policies).toEqual(before.policies);
    expect(after.constraints).toEqual(before.constraints);
    expect(await run(PROMOTE())).toMatchObject({ outcome: "nothing_pending", problems: [] });
  });

  it.each(["a", "suspended"] as const)("omite el comercio %s: se revierte", async (t) => {
    await expectReverted(PROMOTE(`role = 'operator' AND tenant_id <> '${tenants[t]}'`), message(`Comercio ${tenants[t]}: se esperaban 2 filas y cambiaron 0`));
  });

  it("omite una fila, o cambia una de más: se revierte", async () => {
    const [row] = await db.admin<{ id: string }>("select id from app.memberships where role = 'operator' limit 1");
    await expectReverted(PROMOTE(`role = 'operator' AND id <> '${row?.id ?? ""}'`), message("cambiaron 1"));
    await expectReverted(PROMOTE("true"), message("cambiaron 3"));
  });

  it("cambia las filas pero no las deja como se declaró: se revierte", async () => {
    await expectReverted(PROMOTE().replace("role = 'admin'", "updated_at = now()"), message("Quedan filas por cambiar en 3"));
  });

  it("intenta mover una fila a otro comercio: se revierte", async () => {
    await expectReverted(PROMOTE().replace("SET role = 'admin'", `SET role = 'admin', tenant_id = '${tenants.b}'`), { code: "42501" });
  });

  it("cambia el catálogo sin declararlo, a través de una función: se revierte en la fase 5", async () => {
    await db.admin("set role saas_owner; create function app.oculta() returns boolean language plpgsql as 'begin create table if not exists app.no_declarada (id int); return true; end'");
    await expectReverted(PROMOTE("role = 'operator' AND app.oculta()"), message("Cambios no declarados en el catálogo"));
    expect(await db.admin("select to_regclass('app.no_declarada')::text t")).toEqual([{ t: null }]);
  });

  it("migra la propia tabla tenants", async () => {
    const report = await run("-- @data-migration\n-- @table app.tenants\n-- @pending\ncurrency = 'CLP'\n-- @update\nUPDATE app.tenants SET currency = 'USD' WHERE currency = 'CLP'\n");
    expect(report).toMatchObject({ outcome: "applied", problems: [] });
    expect(report.evidence?.["0003_datos"]?.tenants.map((t) => t.updated)).toEqual([1, 1, 1]);
    expect(await db.admin("select distinct currency from app.tenants")).toEqual([{ currency: "USD" }]);
  });

  it("exige tiempo máximo de espera, sin aplicar nada antes, y la aplicación detenida", async () => {
    const directory = await directoryWith({ "0002_orders.sql": ORDERS, "0003_datos.sql": PROMOTE() });
    await expect(migrate({ connectionString: db.url("saas_migrator"), directory })).rejects.toThrow("tiempo máximo");
    for (const role of ["saas_app", "saas_worker", "saas_auth"] as const) {
      const app = await db.pool(role).connect();
      await expectReverted(PROMOTE(), message(`La aplicación sigue conectada: ${role}`));
      app.release(true);
      await expect.poll(async () => db.admin("select 1 from pg_stat_activity where usename = $1 and datname = current_database()", [role])).toEqual([]);
    }
  });

  it("archivo mal declarado: no toca la base", () => {
    const cases: [string, string][] = [
      ["-- @table app.x\n", "falta @data-migration"], ["-- @data-migration\n", "no declara ningún cambio"], ["SELECT 1;\n-- @data-migration\n", "antes de la primera"],
      ["-- @data-migration\n-- @table app.x\n-- @pending\ntrue\n", "van juntos"], [PROMOTE().replace("UPDATE app.memberships", "DELETE FROM app.memberships"), "debe ser un UPDATE"],
      [PROMOTE().replace("UPDATE app.memberships", "UPDATE app.tenants"), "debe ser un UPDATE"], [PROMOTE("true; DELETE FROM app.memberships"), "una instrucción"],
      ["-- @data-migration\n-- @otra\n", "desconocida"], ["-- @data-migration\n-- @foreign-key app.a x (b) references app.c (d, e)\n", "distinto número"],
    ];
    for (const [text, reason] of cases) expect(() => parseDataMigration("f.sql", text), text).toThrow(reason);
  });
});

const TABLE = (name: string) => `CREATE TABLE app.${name} (id int); ALTER TABLE app.${name} ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;`;
const applied = async () => (await db.admin<{ name: string }>("select name from public.migration_checksum order by 1")).map((r) => r.name);

const segments = async (data: string, after = TABLE("despues")) =>
  migrate({
    connectionString: db.url("saas_migrator"), lockTimeoutMs: 5_000,
    directory: await directoryWith({ "0002_orders.sql": ORDERS, "0003_antes.sql": TABLE("antes"), "0004_datos.sql": data, "0005_despues.sql": after }),
  });

describe("F1-B5-D6 migraciones por tramos", () => {
  it("una sola ejecución aplica los tres tramos", async () => {
    const report = await segments(PROMOTE());
    expect(report).toMatchObject({ outcome: "applied", problems: [] });
    expect(report.files.map((f) => f.name)).toEqual(["0003_antes", "0004_datos", "0005_despues"]);
    expect(report.evidence?.["0004_datos"]?.tenants).toHaveLength(3);
    expect(report).not.toHaveProperty("stoppedAt");
  });

  it("falla el tramo de datos: el anterior queda aplicado, ese se revierte y el siguiente no se intenta", async () => {
    const report = await segments(PROMOTE("false"));
    expect(report).toMatchObject({ outcome: "reverted", problems: [], files: [{ name: "0003_antes" }], stoppedAt: ["0004_datos"] });
    expect(await applied()).toEqual(["0001_tenancy", "0002_orders", "0003_antes"]);
    expect(await segments(PROMOTE())).toMatchObject({ outcome: "applied", files: [{ name: "0004_datos" }, { name: "0005_despues" }] }); // se reanuda
  });

  it("un tramo aplicado que deja un problema detiene los siguientes", async () => {
    const report = await migrate({
      connectionString: db.url("saas_migrator"), lockTimeoutMs: 5_000,
      directory: await directoryWith({ "0002_orders.sql": ORDERS, "0003_abierta.sql": "CREATE TABLE app.abierta (id int);", "0004_datos.sql": PROMOTE() }),
    });
    expect(report).toMatchObject({ outcome: "applied", files: [{ name: "0003_abierta" }], problems: ["sin ENABLE y FORCE: app.abierta"] });
    expect(await applied()).not.toContain("0004_datos");
  });

  it("dos ejecuciones a la vez: nada se aplica dos veces ni retrocede", async () => {
    const reports = await Promise.all([segments(PROMOTE()), segments(PROMOTE())]);
    for (const r of reports) expect(r).toMatchObject({ outcome: "applied", problems: [] });
    expect(await applied()).toEqual(["0001_tenancy", "0002_orders", "0003_antes", "0004_datos", "0005_despues"]);
  });
});

const orphan = async (tenant: string) => db.admin("insert into app.children values ($1, 99, 99)", [tenant]);

describe("B4-23 claves foráneas y riesgo 19", () => {
  it("con el procedimiento y sin filas inválidas: se crea", async () => {
    expect(await run(FOREIGN_KEY)).toMatchObject({ outcome: "applied", problems: [] });
    await expect(orphan(tenants.a)).rejects.toMatchObject({ code: "23503" });
  });

  it.each(["a", "suspended"] as const)("con el procedimiento y una fila inválida en %s: se revierte", async (t) => {
    await orphan(tenants[t]);
    await expectReverted(FOREIGN_KEY, message("1 filas sin correspondencia"));
  });

  it("RIESGO 19: sin el procedimiento, PostgreSQL acepta la clave aunque haya una fila inválida", async () => {
    await orphan(tenants.a);
    await asOwner(db.pool("saas_migrator"), async (c) => {
      await c.query(PLAIN_FOREIGN_KEY);
      expect((await c.query("select convalidated from pg_constraint where conname = 'children_parent_fk'")).rows).toEqual([{ convalidated: true }]);
      expect((await c.query("update app.children set parent_id = 1 where parent_id = 99")).rowCount).toBe(0); // un UPDATE tampoco avisa
    });
    expect(await db.admin("select 1 from app.children where parent_id = 99")).toHaveLength(1);
  });

  it("por eso el comando los rechaza en un archivo corriente", async () => {
    for (const text of [PLAIN_FOREIGN_KEY, "ALTER TABLE app.children ADD COLUMN x uuid REFERENCES app.tenants (id);", "SELECT 1; UPDATE app.children SET id = 1;", "/* a */ DELETE FROM app.children;"]) {
      await expect(run(text), text).rejects.toThrow("debe declararse con @data-migration");
    }
  });

  it("inversa (§12.3): creada en la fase 3, solo valida el comercio en curso", async () => {
    await orphan(tenants.b);
    await asOwner(db.pool("postgres"), async (c) => {
      for (const t of ["parents", "children"]) await c.query(`create policy datamig_select on app.${t} for select to saas_owner using (tenant_id = app.current_tenant())`);
      await c.query("select set_config('app.tenant_id', $1, true)", [tenants.a]);
      await c.query(PLAIN_FOREIGN_KEY); // no falla, aunque B tiene una fila inválida
      expect((await c.query("select 1 from pg_constraint where conname = 'children_parent_fk' and convalidated")).rows).toHaveLength(1);
    });
  });
});

describe("B4-33 políticas previas", () => {
  const PRIOR: [string, string][] = [
    ["permisiva para saas_owner", "create policy previa on app.memberships to saas_owner using (true) with check (true)"],
    ["permisiva para PUBLIC", "create policy previa on app.memberships using (true) with check (true)"],
    ["restrictiva", "create policy previa on app.memberships as restrictive to saas_app using (true)"],
  ];

  it.each(PRIOR)("%s: aborta en la fase 1", async (_, policy) => {
    await db.admin(policy);
    const before = await state();
    const phases: number[] = [];
    const report = await run(PROMOTE(), { onPhase: async (p) => { phases.push(p); return Promise.resolve(); } });
    expect(report).toMatchObject({ outcome: "reverted", error: { message: "Políticas no previstas en app.memberships: previa" } });
    expect(phases).toEqual([1]);
    expect(await state()).toEqual(before);
  });

  it.each(PRIOR.slice(0, 2))("%s, omitiendo la fase 1: T4 impide escribir en otro comercio", async (_, policy) => {
    await db.admin(policy);
    const limit = "tenant_id = app.current_tenant()";
    await asOwner(db.pool("postgres"), async (c) => {
      await c.query("select set_config('app.tenant_id', $1, true)", [tenants.a]);
      const change = async () => (await c.query("update app.memberships set status = status where tenant_id = $1", [tenants.b])).rowCount;
      expect(await change()).toBe(3); // sin T4, la política previa sí lo permite
      await c.query(`create policy datamig_limit on app.memberships as restrictive to saas_owner using (${limit}) with check (${limit})`);
      expect(await change()).toBe(0);
      await expect(c.query("update app.memberships set tenant_id = $1", [tenants.b])).rejects.toMatchObject({ code: "42501" });
    });
  });
});

describe("B4-34 interrupciones", () => {
  it.each([1, 2, 3, 4, 5])("cancelar desde la fase %i", async (phase) => {
    const admin = new Client({ connectionString: db.url("postgres"), connectionTimeoutMillis: 5_000 });
    await admin.connect();
    const cancelling = { stop: false };
    let loop: Promise<void> | undefined;
    try {
      // Cancelar repetidamente puede alcanzar también al ROLLBACK: entonces Kysely descarta la conexión e
      // informa de eso en lugar de 57014. Lo exigible es lo mismo: todo revertido.
      await expectReverted(PROMOTE(), expect.any(Error), {
        onPhase: async (p) => {
          if (p !== phase) return;
          const pid = await migratorPid();
          loop = (async () => { while (!cancelling.stop) await admin.query("select pg_cancel_backend($1)", [pid]); })();
        },
      });
    } finally {
      cancelling.stop = true;
      await loop;
      await admin.end();
    }
    expect(loop).toBeDefined();
  });

  it.each([1, 2, 3, 4, 5, 6])("cortar la conexión en la fase %i", async (phase) => {
    await expectReverted(PROMOTE(), expect.any(Error), {
      onPhase: async (p) => { if (p === phase) await db.admin("select pg_terminate_backend($1, 5000)", [await migratorPid()]); },
    });
  });

  it.each([3, 6])("detener PostgreSQL de golpe en la fase %i", async (phase) => {
    await expectReverted(PROMOTE(), expect.any(Error), { onPhase: async (p) => { if (p === phase) await killAndRestart(testServer()); } });
  }, 120_000); // la recuperación de PostgreSQL puede tardar

  it("se pierde la respuesta al COMMIT: la fase 7 averigua que sí se aplicó", async () => {
    const { port } = testServer();
    let cut = false;
    // Intermediario que entrega el COMMIT de la migración al servidor y corta antes de devolver la respuesta.
    let armed = false;
    const proxy = createServer((client) => {
      const server = connect(port, "127.0.0.1");
      let committing = false;
      client.on("data", (d) => { if (armed && !cut && d.includes("commit")) committing = true; server.write(d); });
      server.on("data", (d) => {
        if (committing) { cut = true; client.destroy(); server.destroy(); } else client.write(d);
      });
      client.on("error", () => undefined).on("close", () => { server.destroy(); });
      server.on("error", () => undefined).on("close", () => { client.destroy(); });
    });
    await new Promise<void>((r) => { proxy.listen(0, "127.0.0.1", () => { r(); }); });
    const address = proxy.address();
    if (address === null || typeof address === "string") throw new Error("sin puerto");
    const report = await run(PROMOTE(), {
      url: db.url("saas_migrator").replace(`:${String(port)}/`, `:${String(address.port)}/`),
      onPhase: async (p) => { armed = p === 6; return Promise.resolve(); },
    });
    proxy.close();
    expect(cut).toBe(true);
    expect(report).toMatchObject({ outcome: "applied", problems: [], error: expect.any(Error) as unknown });
    expect(await db.admin("select 1 from app.memberships where role = 'operator'")).toEqual([]);
  });

  it("no se puede comprobar después: resultado desconocido", async () => {
    let report: MigrationReport;
    try {
      report = await run(PROMOTE(), { onPhase: async (p) => { if (p === 6) await db.admin("alter role saas_migrator connection limit 0"); } });
    } finally {
      await db.admin("alter role saas_migrator connection limit -1");
    }
    expect(report.outcome).toBe("unknown");
    expect(report.problems).toHaveLength(1);
    expect(await run(PROMOTE())).toMatchObject({ outcome: "nothing_pending", problems: [] });
  });
});

const blocked = async (text: string): Promise<boolean> => {
  const c = new Client({ connectionString: db.url("postgres"), connectionTimeoutMillis: 5_000 });
  await c.connect();
  await c.query("set lock_timeout = '100ms'");
  const error: unknown = await c.query(text).then(() => undefined, (e: unknown) => e);
  await c.end();
  if (error === undefined) return false;
  expect(error).toMatchObject({ code: "55P03" });
  return true;
};
const locks = async () => db.admin<{ mode: string; granted: boolean }>(
  "select l.mode, l.granted from pg_locks l join pg_stat_activity a using (pid) where a.usename = 'saas_migrator' and l.relation = 'app.tenants'::regclass and l.mode = 'AccessExclusiveLock'");

describe("B4-35 bloqueos", () => {
  it.each(["create policy x on app.tenants for select to saas_owner using (true)", "drop policy tenant_isolation on app.tenants"])("%s toma ACCESS EXCLUSIVE hasta el final", async (text) => {
    await rolledBack(db.pool("saas_migrator"), async (c) => {
      await c.query("set local role saas_owner");
      await c.query(text);
      expect(await locks()).toEqual([{ mode: "AccessExclusiveLock", granted: true }]);
      expect(await blocked("select 1 from app.tenants")).toBe(true);
    });
    expect(await blocked("select 1 from app.tenants")).toBe(false);
  });

  it("lecturas y escrituras esperan durante todas las fases, y dejan de esperar al confirmar", async () => {
    const seen: boolean[] = [];
    await run(PROMOTE(), {
      onPhase: async (p) => {
        if (p > 1) seen.push(await blocked("select 1 from app.tenants"), await blocked("update app.memberships set status = status"), await blocked("select 1 from app.parents"));
      },
    });
    expect(seen).toEqual(Array.from({ length: 5 }, () => [true, true, false]).flat()); // app.parents no se toca
    expect(await blocked("update app.tenants set name = name")).toBe(false);
  });

  it("una transacción abierta hace esperar a la migración, y quien llega después espera detrás", async () => {
    const reader = new Client({ connectionString: db.url("postgres"), connectionTimeoutMillis: 5_000 });
    await reader.connect();
    await reader.query("begin");
    await reader.query("select 1 from app.tenants");
    expect(await blocked("select 1 from app.tenants")).toBe(false);
    const migration = run(PROMOTE());
    await expect.poll(locks).toEqual([{ mode: "AccessExclusiveLock", granted: false }]);
    expect(await blocked("select 1 from app.tenants")).toBe(true); // compatible con el lector, pero en cola tras la migración
    await reader.query("commit");
    await reader.end();
    expect(await migration).toMatchObject({ outcome: "applied", problems: [] });
  });

  it("agota la espera: se revierte", async () => {
    const reader = new Client({ connectionString: db.url("postgres"), connectionTimeoutMillis: 5_000 });
    await reader.connect();
    await reader.query("begin");
    await reader.query("select 1 from app.memberships");
    await expectReverted(PROMOTE(), { code: "55P03" }, { lockTimeoutMs: 300 });
    await reader.end();
  });

  it("pierde un deadlock: se revierte", async () => {
    const before = await state();
    const other = new Client({ connectionString: db.url("postgres"), connectionTimeoutMillis: 5_000 });
    await other.connect();
    await other.query("set deadlock_timeout = '20s'"); // así lo detecta antes la migración
    await other.query("begin");
    await other.query("select 1 from app.memberships");
    const migration = run(PROMOTE(), { lockTimeoutMs: 10_000 });
    await expect.poll(locks).toEqual([{ mode: "AccessExclusiveLock", granted: true }]);
    const crossed = other.query("select 1 from app.tenants"); // cada uno espera al otro
    expect(await migration).toMatchObject({ outcome: "reverted", problems: [], error: { code: "40P01" } });
    await crossed;
    await other.query("commit");
    await other.end();
    expect(await state()).toEqual(before);
  });
});
