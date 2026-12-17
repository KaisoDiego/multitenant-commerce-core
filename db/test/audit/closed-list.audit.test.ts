/**
 * Auditoría separada F1, punto 2 y B9-05: la derivación propia del catálogo, comparada con la lista cerrada
 * del autor (EXPECTED de db/test/catalog.test.ts). La lista se lee como texto del archivo, sin importarlo ni
 * modificarlo: se quitan los tipos con node:module stripTypeScriptTypes y se evalúan solo sus constantes con node:vm.
 * Cada diferencia, en cualquiera de los dos sentidos, se vuelca y hace fallar la prueba.
 */
import { readFileSync } from "node:fs";
import { evidence } from "./evidence.js";
import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rec, strs } from "./narrow.js";
import { createProduct, type TestDatabase } from "../support/database.js";

const OUT = new URL("../../../docs/evidence/f1-audit-20261213/catalogo/", import.meta.url);
const write = evidence(OUT);

function authorExpected(): Record<string, string[]> {
  const source = readFileSync(new URL("../catalog.test.ts", import.meta.url), "utf8");
  const start = source.indexOf("const guardPolicy");
  const end = source.indexOf("const KEYS");
  if (start < 0 || end < 0) throw new Error("no se encontró la lista cerrada");
  const js = stripTypeScriptTypes(source.slice(start, end), { mode: "strip" })
    .replace(/const EXPECTED\s*=/, "return");
  // Código del propio repositorio, solo constantes, en un contexto aislado de vm; el resultado se comprueba.
  const value: unknown = runInNewContext(`(() => {${js}})()`);
  return Object.fromEntries(Object.entries(rec(value, "EXPECTED")).map(([k, v]) => [k, strs(v, k)]));
}

let db: TestDatabase;
beforeAll(async () => { db = await createProduct(); });
afterAll(async () => { await db.close(); });

const lines = async (text: string) => (await db.admin<{ l: string }>(text)).map((r) => r.l);
const USER = "n.nspname !~ '^pg_' and n.nspname <> 'information_schema'";

/** Derivación del auditor, con sus propias consultas, en el formato de línea de la lista cerrada. */
async function derive(): Promise<Record<string, string[]>> {
  return {
    roles: await lines(`select rolname || ' login=' || case when rolcanlogin then 't' else 'f' end
      || case when rolsuper or rolbypassrls or rolcreatedb or rolcreaterole or rolreplication then ' ESPECIAL' else '' end l from pg_roles where rolname ~ '^saas_'`),
    settings: await lines(`select coalesce(r.rolname, '*') || ' ' || array_to_string(s.setconfig, ',') l from pg_db_role_setting s left join pg_roles r on r.oid = s.setrole`),
    memberships: await lines(`select g.rolname || ' -> ' || m.rolname || ' inherit=' || left(a.inherit_option::text, 1) || ' set=' || left(a.set_option::text, 1) || ' admin=' || left(a.admin_option::text, 1) l
      from pg_auth_members a join pg_roles g on g.oid = a.roleid join pg_roles m on m.oid = a.member where g.rolname ~ '^saas_' or m.rolname ~ '^saas_'`),
    capabilities: await lines(`select a.rolname || ' -> ' || b.rolname || ' member=' || left(pg_has_role(a.oid, b.oid, 'MEMBER')::text, 1)
      || ' usage=' || left(pg_has_role(a.oid, b.oid, 'USAGE')::text, 1) || ' set=' || left(pg_has_role(a.oid, b.oid, 'SET')::text, 1) l
      from pg_roles a cross join pg_roles b where a.rolname ~ '^saas_' and a.oid <> b.oid and pg_has_role(a.oid, b.oid, 'MEMBER')`),
    owners: await lines(`
      select 'schema ' || n.nspname || ' ' || pg_get_userbyid(n.nspowner) l from pg_namespace n where ${USER}
      union all select 'table ' || n.nspname || '.' || c.relname || ' ' || pg_get_userbyid(c.relowner) from pg_class c join pg_namespace n on n.oid = c.relnamespace where ${USER} and c.relkind not in ('i','I')
      union all select 'function ' || n.nspname || '.' || p.proname || ' ' || pg_get_userbyid(p.proowner) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where ${USER}`),
    rls: await lines(`select c.relname || ' enable=' || left(c.relrowsecurity::text, 1) || ' force=' || left(c.relforcerowsecurity::text, 1) l
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'app' and c.relkind in ('r','p','v','m','f')`),
    // Desde pg_policy, no desde la vista pg_policies.
    policies: await lines(`select n.nspname || '.' || c.relname || ' ' || p.polname || ' ' || case when p.polpermissive then 'PERMISSIVE' else 'RESTRICTIVE' end || ' '
        || case p.polcmd when '*' then 'ALL' when 'r' then 'SELECT' when 'a' then 'INSERT' when 'w' then 'UPDATE' when 'd' then 'DELETE' end
        || ' to ' || array_to_string(array(select case when r = 0 then 'public' else pg_get_userbyid(r) end from unnest(p.polroles) r), ',')
        || ' using ' || coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' check ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '') l
      from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace`),
    privileges: await lines(`
      with r as (select oid, rolname from pg_roles where rolname ~ '^saas_' and rolname <> 'saas_owner'),
           t as (select c.oid, n.nspname || '.' || c.relname nm from pg_class c join pg_namespace n on n.oid = c.relnamespace where ${USER} and c.relkind in ('r','p','v','m','f'))
      select r.rolname || ' database ' || p l from r, unnest(array['CONNECT','CREATE','TEMPORARY']) p where has_database_privilege(r.oid, current_database(), p)
      union all select r.rolname || ' schema ' || n.nspname || ' ' || p from r, pg_namespace n, unnest(array['USAGE','CREATE']) p
                 where ${USER} and n.nspowner <> r.oid and has_schema_privilege(r.oid, n.oid, p)
      union all select r.rolname || ' ' || t.nm || ' ' || p from r, t, unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p where has_table_privilege(r.oid, t.oid, p)
      union all select r.rolname || ' ' || t.nm || ' ' || p || ' (' || string_agg(a.attname, ', ' order by a.attnum) || ')'
                  from r, t, pg_attribute a, unnest(array['SELECT','INSERT','UPDATE','REFERENCES']) p
                 where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped and has_column_privilege(r.oid, t.oid, a.attnum, p) and not has_table_privilege(r.oid, t.oid, p)
                 group by r.rolname, t.nm, p
      union all select r.rolname || ' execute ' || n.nspname || '.' || f.proname from r, pg_proc f join pg_namespace n on n.oid = f.pronamespace
                 where ${USER} and f.proowner <> r.oid and has_function_privilege(r.oid, f.oid, 'EXECUTE')
      union all select r.rolname || ' sequence ' || c.relname from r, pg_class c join pg_namespace n on n.oid = c.relnamespace
                 where ${USER} and c.relkind = 'S' and (has_sequence_privilege(r.oid, c.oid, 'USAGE') or has_sequence_privilege(r.oid, c.oid, 'SELECT') or has_sequence_privilege(r.oid, c.oid, 'UPDATE'))`),
  };
}

describe("B9-05: derivación del auditor frente a la lista cerrada", () => {
  it("cada sección coincide en ambos sentidos", async () => {
    const expected = authorExpected();
    const actual = await derive();
    const report: string[] = [];
    const differences: Record<string, { soloCatalogo: string[]; soloLista: string[] }> = {};
    for (const key of Object.keys(actual)) {
      const want = new Set(expected[key] ?? []);
      const got = new Set(actual[key]);
      const soloCatalogo = [...got].filter((x) => !want.has(x)).toSorted();
      const soloLista = [...want].filter((x) => !got.has(x)).toSorted();
      report.push(`## ${key}: catálogo ${String(got.size)}, lista cerrada ${String(want.size)}, solo en el catálogo ${String(soloCatalogo.length)}, solo en la lista ${String(soloLista.length)}`,
        ...soloCatalogo.map((x) => `+ ${x}`), ...soloLista.map((x) => `- ${x}`));
      if (soloCatalogo.length || soloLista.length) differences[key] = { soloCatalogo, soloLista };
    }
    expect(Object.keys(expected).toSorted()).toEqual(Object.keys(actual).toSorted());
    write("lista-cerrada-comparacion.txt", `${report.join("\n")}\n`, "utf8");
    expect(differences).toEqual({});
  });

  it("inversa: un permiso de más, una pertenencia indirecta y una política de más aparecen como diferencias", async () => {
    const expected = authorExpected();
    await db.admin(`grant select on app.currencies to saas_worker;
                    create role audit_tmp nologin; grant audit_tmp to saas_app; grant pg_read_all_data to audit_tmp;
                    create policy audit_tmp on app.tenants for select to saas_app using (true)`);
    try {
      const actual = await derive();
      const extra = (key: string) => actual[key]?.filter((x) => !(expected[key] ?? []).includes(x)) ?? [];
      expect(extra("privileges")).toContain("saas_worker app.currencies SELECT");
      expect(extra("memberships")).toContain("audit_tmp -> saas_app inherit=t set=t admin=f");
      expect(extra("capabilities").some((x) => x.startsWith("saas_app -> pg_read_all_data"))).toBe(true);
      expect(extra("policies").some((x) => x.startsWith("app.tenants audit_tmp"))).toBe(true);
    } finally {
      await db.admin(`drop policy audit_tmp on app.tenants; revoke select on app.currencies from saas_worker; drop role audit_tmp`);
    }
  });
});
