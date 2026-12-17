import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rolledBack } from "./support/database.js";
import { createWorld, PER_TENANT, type World } from "./support/fixtures.js";

/**
 * B4-12 y B4-21, SIMULADAS: sin pg-boss y con una función `enter_for_job` que solo existe en las pruebas.
 * No cierran VG-07 ni demuestran la primera cola real (B4-27 a B4-30).
 */
let w: World;
beforeAll(async () => { w = await createWorld(); });
afterAll(async () => { await w.db.close(); });

interface Job { queue: string; id: string; payload?: { parentId: string } }
type Entry = (job: Job) => [string, unknown[]];
const byRegistry: Entry = (job) => ["select * from isolation_test.enter_for_job($1, $2)", [job.queue, job.id]];

/** Procesador mínimo: entra por el registro y exige que el contenido coincida con el trabajo autorizado. */
async function process(pool: Pool, job: Job, entry = byRegistry): Promise<"done" | "denied" | "rejected"> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    const entered = (await c.query(...entry(job))).rows.length === 1;
    if (!entered) {
      expect((await c.query<{ t: string }>("select coalesce(current_setting('app.tenant_id', true), '') t")).rows[0]?.t).toBe("");
      expect((await c.query("select 1 from isolation_test.parent_items")).rows).toEqual([]);
      await c.query("rollback");
      return "denied";
    }
    const { rows } = await c.query<{ id: string; tenant_id: string }>(
      "select id, tenant_id from isolation_test.parent_items where queue_name = $1 and job_id = $2 and status = 'pending' for update", [job.queue, job.id]);
    const work = rows[0];
    if (work === undefined || (job.payload && job.payload.parentId !== work.id)) {
      await c.query("rollback");
      return "rejected";
    }
    await c.query("insert into isolation_test.child_items (tenant_id, parent_id, note) values ($1, $2, 'efecto')", [work.tenant_id, work.id]);
    await c.query("update isolation_test.parent_items set status = 'completed' where id = $1", [work.id]);
    await c.query("commit");
    return "done";
  } finally {
    c.release();
  }
}

async function createJob(tenant: { id: string }, over: { status?: string; expires?: string } = {}): Promise<Job & { parentId: string }> {
  const id = randomUUID();
  const [p] = await w.db.admin<{ id: string }>(
    `insert into isolation_test.parent_items (tenant_id, code, status, queue_name, job_id, expires_at) values ($1, $2::uuid::text, $3, 'notify', $2::uuid, now() + $4::interval) returning id`,
    [tenant.id, id, over.status ?? "pending", over.expires ?? "1 hour"]);
  return { queue: "notify", id, parentId: p?.id ?? "" };
}
const effects = async (parentId: string) =>
  (await w.db.admin<{ tenant_id: string }>("select tenant_id from isolation_test.child_items where parent_id = $1 and note = 'efecto'", [parentId])).map((r) => r.tenant_id);

describe("B4-12 tareas de ambos comercios", () => {
  it("cada una opera solo en el suyo, por la misma conexión", async () => {
    const pool = w.db.pool("saas_worker");
    for (const t of [w.a, w.b, w.a]) {
      const job = await createJob(t);
      expect(await process(pool, job)).toBe("done");
      expect(await effects(job.parentId)).toEqual([t.id]);
    }
  });

  it("comercio suspendido: cero filas y sin efecto", async () => {
    const job = await createJob(w.suspended);
    expect(await process(w.db.pool("saas_worker"), job)).toBe("denied");
    expect(await effects(job.parentId)).toEqual([]);
  });
});

describe("B4-21 autorización de tareas", () => {
  it("inexistente, completada, vencida o de otra cola: denegada", async () => {
    const pool = w.db.pool("saas_worker");
    const pending = await createJob(w.a);
    const jobs = [
      { queue: "notify", id: randomUUID() }, await createJob(w.a, { status: "completed" }), await createJob(w.a, { expires: "-1 second" }), { ...pending, queue: "otra" },
    ];
    for (const job of jobs) expect(await process(pool, job)).toBe("denied");
    expect(await effects(pending.parentId)).toEqual([]);
  });

  it("tarea de A con un trabajo de B en su contenido: rechazada; el de B queda intacto y luego se ejecuta", async () => {
    const pool = w.db.pool("saas_worker");
    const [own, target] = [await createJob(w.a), await createJob(w.b)];
    expect(await process(pool, { ...own, payload: { parentId: target.parentId } })).toBe("rejected");
    expect(await effects(target.parentId)).toEqual([]);
    expect(await effects(own.parentId)).toEqual([]);
    expect(await process(pool, target)).toBe("done");
    expect(await effects(target.parentId)).toEqual([w.b.id]);
  });

  it("repetida o simultánea: un solo efecto", async () => {
    const pool = w.db.pool("saas_worker", 2);
    const job = await createJob(w.a);
    const results = await Promise.all([process(pool, job), process(pool, job)]);
    expect(results.filter((r) => r === "done")).toHaveLength(1);
    expect(await process(pool, job)).toBe("denied");
    expect(await effects(job.parentId)).toEqual([w.a.id]);
  });

  it("inversa (§12.3): tomar el comercio del contenido deja actuar en B", async () => {
    const pool = w.db.pool("saas_worker");
    const target = await createJob(w.b);
    const byPayload: Entry = () => ["select set_config('app.tenant_id', $1, true)", [w.b.id]];
    expect(await process(pool, target, byPayload)).toBe("done");
    expect(await effects(target.parentId)).toEqual([w.b.id]);
  });
});

describe("B4-24 y B4-31 en la base de pruebas", () => {
  it("B4-24 el worker solo tiene lo previsto en §3.2", async () => {
    const { rows } = await w.db.pool("postgres").query<{ line: string }>(`
      select format('%s.%s %s', table_schema, table_name, string_agg(distinct privilege_type || coalesce(' ' || col, ''), ', ' order by privilege_type || coalesce(' ' || col, ''))) line
        from (select table_schema, table_name, privilege_type, null col from information_schema.table_privileges where grantee in ('saas_worker', 'PUBLIC')
              union all select c.table_schema, c.table_name, c.privilege_type, c.column_name from information_schema.column_privileges c
               where c.grantee in ('saas_worker', 'PUBLIC') and c.privilege_type = 'UPDATE') g
       where table_schema not in ('pg_catalog', 'information_schema') group by table_schema, table_name order by 1`);
    expect(rows.map((r) => r.line)).toEqual(["isolation_test.child_items INSERT, SELECT", "isolation_test.parent_items SELECT, UPDATE status"]);
    const pool = w.db.pool("saas_worker");
    for (const text of [
      "update isolation_test.parent_items set tenant_id = tenant_id", "update isolation_test.parent_items set job_id = job_id", "update isolation_test.parent_items set queue_name = 'x'",
      "delete from isolation_test.parent_items", "truncate isolation_test.parent_items", "alter table isolation_test.parent_items disable row level security",
      "select * from app.memberships", "select * from app.tenants", "select * from access.enter_by_slug('x')", "create table isolation_test.x (id int)",
    ]) await expect(pool.query(text), text).rejects.toMatchObject({ code: "42501" });
  });

  it("B4-31 saas_resolver no lee las tablas de trabajo", async () => {
    await rolledBack(w.db.pool("postgres"), async (c) => {
      await c.query("set local role saas_resolver");
      await expect(c.query("select * from isolation_test.parent_items")).rejects.toMatchObject({ code: "42501" });
    });
  });

  it("los datos de partida siguen completos", async () => {
    for (const t of [w.a, w.b, w.suspended]) expect((await w.db.admin("select 1 from isolation_test.parent_items where id = any($1)", [t.parents])).length).toBe(PER_TENANT);
  });
});
