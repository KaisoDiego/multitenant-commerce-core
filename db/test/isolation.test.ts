import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rolledBack } from "./support/database.js";
import { createWorld, PER_TENANT, type Tenant, type World } from "./support/fixtures.js";

let w: World;
beforeAll(async () => { w = await createWorld(); });
afterAll(async () => { await w.db.close(); });

const TABLES = ["app.tenants", "app.memberships", "app.integrations", "isolation_test.parent_items", "isolation_test.child_items"] as const;
const tenantColumn = (t: string) => (t === "app.tenants" ? "id" : "tenant_id");
const insertFor = (table: (typeof TABLES)[number], tenant: Tenant): string => ({
  "app.tenants": "insert into app.tenants (name, slug, status, timezone, currency) values ('x', 'intrusa', 'active', 'UTC', 'CLP')",
  "app.memberships": `insert into app.memberships (tenant_id, user_id, role, status) values ('${tenant.id}', gen_random_uuid(), 'owner', 'active')`,
  "app.integrations": `insert into app.integrations (tenant_id, provider, external_id, status) values ('${tenant.id}', 'x', 'y', 'active')`,
  "isolation_test.parent_items": `insert into isolation_test.parent_items (tenant_id, code) values ('${tenant.id}', 'intrusa')`,
  "isolation_test.child_items": `insert into isolation_test.child_items (tenant_id, parent_id) values ('${tenant.id}', '${tenant.parents[0] ?? ""}')`,
})[table];

async function fails(c: PoolClient, text: string, code: string, values: unknown[] = []): Promise<string> {
  await c.query("savepoint f");
  const error: unknown = await c.query(text, values).then(() => undefined, (e: unknown) => e);
  await c.query("rollback to savepoint f");
  expect(error, text).toMatchObject({ code });
  return error instanceof Error ? error.message : "";
}
/** saas_app dentro de A, con permisos temporales sobre todo: así responde RLS y no la falta de permiso. */
async function asA<T>(work: (c: PoolClient) => Promise<T>): Promise<T> {
  return rolledBack(w.db.pool("postgres"), async (c) => {
    await c.query(`grant select, insert, update, delete on ${TABLES.join(", ")} to saas_app`);
    await c.query("set local role saas_app");
    await c.query("select * from access.enter_as_member($1, $2)", [w.a.owner, w.a.id]);
    return work(c);
  });
}

describe("B4-05 operaciones cruzadas", () => {
  it.each(TABLES)("%s", async (table) => {
    const column = tenantColumn(table);
    const before = await w.db.admin(`select * from ${table} where ${column} = $1 order by 1, 2`, [w.b.id]);
    expect(before.length).toBeGreaterThan(0);
    await asA(async (c) => {
      const own = await c.query(`select * from ${table}`);
      expect(own.rows.length).toBeGreaterThan(0);
      expect((await c.query(`select 1 from ${table} where ${column} <> $1`, [w.a.id])).rows).toEqual([]);
      expect((await c.query(`select 1 from ${table} where ${column} = $1`, [w.b.id])).rows).toEqual([]);
      expect((await c.query(`update ${table} set ${column} = ${column} where ${column} = $1`, [w.b.id])).rowCount).toBe(0);
      expect((await c.query(`delete from ${table} where ${column} = $1`, [w.b.id])).rowCount).toBe(0);
      expect(await fails(c, insertFor(table, w.b), "42501")).toContain("row-level security");
      expect(await fails(c, `update ${table} set ${column} = $1`, "42501", [w.b.id])).toContain("row-level security");
    });
    expect(await w.db.admin(`select * from ${table} where ${column} = $1 order by 1, 2`, [w.b.id])).toEqual(before);
  });

  it("con los permisos reales, conocer el identificador de B no sirve", async () => {
    await rolledBack(w.db.pool("saas_app"), async (c) => {
      await c.query("select * from access.enter_as_member($1, $2)", [w.a.owner, w.a.id]);
      const id = w.b.parents[0];
      expect((await c.query("select 1 from isolation_test.parent_items where id = $1", [id])).rows).toEqual([]);
      expect((await c.query("update isolation_test.parent_items set code = 'robo' where id = $1", [id])).rowCount).toBe(0);
      expect((await c.query("delete from isolation_test.parent_items where id = $1", [id])).rowCount).toBe(0);
      expect((await c.query("update isolation_test.parent_items set code = 'propia' where id = $1", [w.a.parents[0]])).rowCount).toBe(1);
      // Sin permiso, además de la política.
      await fails(c, "update isolation_test.parent_items set tenant_id = tenant_id", "42501");
      await fails(c, "update isolation_test.parent_items set job_id = gen_random_uuid()", "42501");
      await fails(c, "update isolation_test.child_items set note = 'x'", "42501");
      await fails(c, "select credentials_ref from app.integrations", "42501");
      await fails(c, "update app.tenants set name = 'x'", "42501");
    });
  });

  it("los códigos se repiten entre comercios, pero no dentro de uno", async () => {
    await asA(async (c) => {
      await fails(c, `insert into isolation_test.parent_items (tenant_id, code) values ('${w.a.id}', 'c0')`, "23505");
    });
  });
});

describe("B4-06 relaciones cruzadas", () => {
  const insert = "insert into isolation_test.child_items (tenant_id, parent_id, related_id) values ($1, $2, $3)";

  it("la foránea obligatoria y la opcional rechazan registros de B", async () => {
    await asA(async (c) => {
      await fails(c, insert, "23503", [w.a.id, w.b.parents[0], null]);
      await fails(c, insert, "23503", [w.a.id, w.a.parents[0], w.b.parents[0]]);
      expect((await c.query(insert, [w.a.id, w.a.parents[0], null])).rowCount).toBe(1);
    });
  });

  it("borrar el relacionado solo anula related_id; borrar el principal borra el detalle", async () => {
    await asA(async (c) => {
      const [main, related] = w.a.parents;
      const { rows } = await c.query<{ id: string }>(`${insert} returning id`, [w.a.id, main, related]);
      await c.query("delete from isolation_test.parent_items where id = $1", [related]);
      const child = "select tenant_id, parent_id, related_id from isolation_test.child_items where id = $1";
      expect((await c.query(child, [rows[0]?.id])).rows).toEqual([{ tenant_id: w.a.id, parent_id: main, related_id: null }]);
      await c.query("delete from isolation_test.parent_items where id = $1", [main]);
      expect((await c.query(child, [rows[0]?.id])).rows).toEqual([]);
    });
    expect(await w.db.admin("select 1 from isolation_test.child_items where tenant_id = $1", [w.b.id])).toHaveLength(PER_TENANT);
  });

  it("toda foránea compuesta incluye el comercio y usa NO ACTION al actualizar", async () => {
    const rows = await w.db.admin<{ name: string; update: string; match: string; first: string }>(`
      select k.conname name, k.confupdtype::text update, k.confmatchtype::text match,
             (select attname::text from pg_attribute where attrelid = k.conrelid and attnum = k.conkey[1]) first
        from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace
       where k.contype = 'f' and n.nspname in ('app', 'isolation_test')
       order by 1`);
    for (const r of rows) expect(r).toMatchObject({ update: "a", match: "s" });
    // Excepciones cerradas: los usuarios son globales (F1-B5, §6.2), y una cadena o una operación pueden no tener comercio (F1-B6, §7.1).
    expect(rows.filter((r) => r.first !== "tenant_id").map((r) => r.name)).toEqual([
      "account_operations_replaces_fkey", "audit_logs_chain_id_fkey", "memberships_user_id_fkey", "platform_admins_user_id_fkey",
      // Las monedas son globales (F1-B7, §3.4).
      "product_variants_currency_fkey", "products_currency_fkey",
      "support_grants_requested_by_fkey", "tenants_currency_fkey", "user_states_user_id_fkey",
    ]);
    expect(rows).toHaveLength(35); // F1-B8: cuatro del inventario y una de cada tabla de registros; A-01: la cadena de cada registro
  });

  it("inversa (§12.3): sin limitar SET NULL a related_id, el borrado falla", async () => {
    await rolledBack(w.db.pool("postgres"), async (c) => {
      await c.query(`alter table isolation_test.child_items drop constraint child_related_fk,
        add constraint child_related_fk foreign key (tenant_id, related_id) references isolation_test.parent_items (tenant_id, id) on delete set null`);
      await c.query(insert, [w.a.id, w.a.parents[0], w.a.parents[1]]);
      await fails(c, "delete from isolation_test.parent_items where id = $1", "23502", [w.a.parents[1]]);
    });
  });
});

async function asADefect<T>(defect: string, work: (c: PoolClient) => Promise<T>): Promise<T> {
  return rolledBack(w.db.pool("postgres"), async (c) => {
    await c.query(defect);
    await c.query("set local role saas_app");
    await c.query("select * from access.enter_as_member($1, $2)", [w.a.owner, w.a.id]);
    return work(c);
  });
}

const leaks = async (defect: string) => asADefect(defect, async (c) => (await c.query("select 1 from isolation_test.parent_items where tenant_id <> $1", [w.a.id])).rows.length);

describe("inversas (§12.3): cada defecto deja ver o tocar datos ajenos", () => {
  it("control: sin defecto no hay fuga", async () => { expect(await leaks("select 1")).toBe(0); });
  it("política USING (true) de más", async () => {
    expect(await leaks("create policy extra on isolation_test.parent_items for select to saas_app using (true)")).toBe(2 * PER_TENANT);
  });
  it("RLS desactivada", async () => {
    expect(await leaks("alter table isolation_test.parent_items disable row level security")).toBe(2 * PER_TENANT);
  });
  it("WITH CHECK permisivo", async () => {
    const defect = "drop policy tenant_isolation on isolation_test.parent_items; create policy tenant_isolation on isolation_test.parent_items to saas_app using (tenant_id = app.current_tenant()) with check (true)";
    expect(await asADefect(defect, async (c) => (await c.query(insertFor("isolation_test.parent_items", w.b))).rowCount)).toBe(1);
  });
  it("saas_app con saas_resolver", async () => {
    const n = await asADefect("grant saas_resolver to saas_app with inherit true", async (c) => (await c.query("select 1 from app.tenants")).rows.length);
    expect(n).toBe(3);
  });
});
