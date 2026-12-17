/**
 * Auditoría separada F1 (puntos 2, 3, 4 y 7 de la lista de comprobación; diseño F1-B9 §4.1 y §4.2).
 * Consultas propias, de solo lectura, sobre una base nueva del commit de cierre. No reutiliza las consultas
 * de db/test/catalog.test.ts: las deriva otra vez, con un alcance más amplio (todos los roles no de sistema,
 * roles predefinidos, ACL nulas resueltas con acldefault, PUBLIC, pg_default_acl, secuencias y columnas).
 * Vuelca cada resultado en docs/evidence/f1-audit-20261213/catalogo/ y comprueba lo que se puede afirmar.
 */
import { evidence } from "./evidence.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { byText, str, strs, strsOrNull } from "./narrow.js";
import { createProduct, type TestDatabase } from "../support/database.js";

const OUT = new URL("../../../docs/evidence/f1-audit-20261213/catalogo/", import.meta.url);
const write = evidence(OUT);

let db: TestDatabase;
beforeAll(async () => { db = await createProduct(); });
afterAll(async () => { await db.close(); });

const SCHEMAS = ["app", "auth", "access", "guard", "public"];
const LOGIN_ROLES = ["saas_app", "saas_worker", "saas_auth", "saas_platform", "saas_support", "saas_migrator"];

async function dump(name: string, text: string, values: unknown[] = []): Promise<Record<string, unknown>[]> {
  const rows = await db.admin<Record<string, unknown>>(text, values);
  const lines = rows.map((r) => Object.values(r).map((v) => (v === null ? "∅" : typeof v === "string" ? v : JSON.stringify(v))).join(" | "));
  write(`${name}.txt`, `# ${name}\n# ${text.replaceAll(/\s+/g, " ").trim()}\n${lines.join("\n")}\n`, "utf8");
  return rows;
}

describe("auditoría §4.1: roles y privilegios", () => {
  it("roles no de sistema y sus atributos: ninguno especial salvo postgres", async () => {
    const rows = await dump("roles", `
      select rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication, rolbypassrls, rolconnlimit, rolvaliduntil is not null as caduca
        from pg_roles where rolname !~ '^pg_' order by 1`);
    const special = rows.filter((r) => r["rolname"] !== "postgres" && (r["rolsuper"] || r["rolcreaterole"] || r["rolcreatedb"] || r["rolreplication"] || r["rolbypassrls"]));
    expect(special).toEqual([]);
    expect(rows.map((r) => str(r["rolname"])).toSorted(byText)).toEqual(
      ["postgres", "saas_app", "saas_auth", "saas_guard", "saas_migrator", "saas_owner", "saas_platform", "saas_resolver", "saas_support", "saas_worker"]);
  });

  it("membresías completas (pg_auth_members), incluidos roles predefinidos", async () => {
    const rows = await dump("membresias", `
      select g.rolname as rol, m.rolname as miembro, a.inherit_option, a.set_option, a.admin_option, gr.rolname as concedido_por
        from pg_auth_members a join pg_roles g on g.oid = a.roleid join pg_roles m on m.oid = a.member join pg_roles gr on gr.oid = a.grantor
       where m.rolname !~ '^pg_' order by 1, 2`);
    // Lo único que no es de postgres: el migrador puede hacer SET ROLE saas_owner sin heredar sus permisos.
    expect(rows.filter((r) => r["miembro"] !== "postgres").map((r) => `${String(r["rol"])}<-${String(r["miembro"])} i=${String(r["inherit_option"])} s=${String(r["set_option"])} a=${String(r["admin_option"])}`))
      .toEqual(["saas_owner<-saas_migrator i=false s=true a=false"]);
  });

  it("alcance efectivo de cada rol del proyecto sobre cualquier otro rol (MEMBER, USAGE, SET), incluidos pg_*", async () => {
    const rows = await dump("alcance-roles", `
      select a.rolname, b.rolname as sobre, pg_has_role(a.oid, b.oid, 'MEMBER') member, pg_has_role(a.oid, b.oid, 'USAGE') usage, pg_has_role(a.oid, b.oid, 'SET') set
        from pg_roles a, pg_roles b
       where a.rolname like 'saas\\_%' and a.oid <> b.oid and (pg_has_role(a.oid, b.oid, 'MEMBER') or pg_has_role(a.oid, b.oid, 'SET')) order by 1, 2`);
    expect(rows.map((r) => `${String(r["rolname"])}->${String(r["sobre"])} m=${String(r["member"])} u=${String(r["usage"])} s=${String(r["set"])}`))
      .toEqual(["saas_migrator->saas_owner m=true u=false s=true"]);
  });

  it("configuración por rol o base (pg_db_role_setting)", async () => {
    const rows = await dump("ajustes-rol", `select coalesce(r.rolname, '*') rol, coalesce(d.datname, '*') base, s.setconfig from pg_db_role_setting s left join pg_roles r on r.oid = s.setrole left join pg_database d on d.oid = s.setdatabase`);
    expect(rows).toEqual([]);
  });

  it("base de datos: dueño y ACL efectiva (acldefault si es nula), con PUBLIC", async () => {
    const rows = await dump("base-acl", `
      select d.datname, pg_get_userbyid(d.datdba) dueno, d.datacl is null as acl_nula,
             (select string_agg(format('%s:%s', case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end, x.privilege_type), ', ' order by 1)
                from aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) x) acl
        from pg_database d where d.datname = current_database()`);
    expect(String(rows[0]?.["acl"])).not.toMatch(/PUBLIC:/);
  });

  it("privilegios por defecto (pg_default_acl)", async () => {
    await dump("default-acl", `
      select pg_get_userbyid(d.defaclrole) rol, coalesce(n.nspname, '*') esquema, d.defaclobjtype tipo, d.defaclacl
        from pg_default_acl d left join pg_namespace n on n.oid = d.defaclnamespace order by 1, 2, 3`);
  });
});

describe("auditoría §4.1 y §4.2: esquemas, objetos y PUBLIC", () => {
  it("esquemas del usuario: dueño y ACL efectiva", async () => {
    const rows = await dump("esquemas", `
      select n.nspname, pg_get_userbyid(n.nspowner) dueno,
             (select string_agg(format('%s:%s', case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end, x.privilege_type), ', ' order by 1)
                from aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) x) acl
        from pg_namespace n where n.nspname !~ '^pg_' and n.nspname <> 'information_schema' order by 1`);
    expect(rows.map((r) => str(r["nspname"])).toSorted(byText)).toEqual(["access", "app", "auth", "guard", "public"]);
    expect(rows.filter((r) => /PUBLIC:CREATE/.test(String(r["acl"])))).toEqual([]);
  });

  it("toda concesión a PUBLIC en esquemas, relaciones, columnas y funciones de los esquemas del proyecto (ACL nula = acldefault)", async () => {
    const rows = await dump("public-concesiones", `
      select * from (
        select 'relación' tipo, format('%s.%s', n.nspname, c.relname) objeto, x.privilege_type
          from pg_class c join pg_namespace n on n.oid = c.relnamespace,
               aclexplode(coalesce(c.relacl, acldefault(case when c.relkind = 'S' then 's'::"char" else 'r'::"char" end, c.relowner))) x
         where n.nspname = any($1) and c.relkind in ('r','p','v','m','f','S') and x.grantee = 0
        union all
        select 'columna', format('%s.%s.%s', n.nspname, c.relname, a.attname), x.privilege_type
          from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace, aclexplode(a.attacl) x
         where n.nspname = any($1) and a.attacl is not null and x.grantee = 0
        union all
        select 'función', p.oid::regprocedure::text, x.privilege_type
          from pg_proc p join pg_namespace n on n.oid = p.pronamespace, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
         where n.nspname = any($1) and x.grantee = 0
      ) z order by 1, 2`, [SCHEMAS]);
    expect(rows).toEqual([]);
  });

  it("dueños de relaciones y funciones de los esquemas del proyecto", async () => {
    const rows = await dump("duenos", `
      select * from (
        select format('%s %s.%s', case c.relkind when 'S' then 'secuencia' when 'v' then 'vista' else 'tabla' end, n.nspname, c.relname) objeto, pg_get_userbyid(c.relowner) dueno
          from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = any($1) and c.relkind in ('r','p','v','m','f','S')
        union all
        select format('función %s', p.oid::regprocedure), pg_get_userbyid(p.proowner) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = any($1)
      ) z order by 1`, [SCHEMAS]);
    // Ningún rol con LOGIN es dueño de nada: los dueños son roles sin login (o el de la base, para public).
    expect(rows.filter((r) => LOGIN_ROLES.includes(String(r["dueno"])))).toEqual([]);
  });

  it("privilegios efectivos de cada rol con LOGIN: base, esquemas, tablas, columnas, secuencias y funciones", async () => {
    const rows = await dump("privilegios-efectivos", `
      with r as (select oid, rolname from pg_roles where rolname = any($2)),
           t as (select c.oid, c.relkind, format('%s.%s', n.nspname, c.relname) nombre from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = any($1) and c.relkind in ('r','p','v','m','f'))
      select * from (
        select r.rolname, 'base' tipo, current_database()::text objeto, p priv from r, unnest(array['CONNECT','CREATE','TEMPORARY']) p where has_database_privilege(r.oid, current_database(), p)
        union all select r.rolname, 'esquema', n.nspname::text, p from r, pg_namespace n, unnest(array['USAGE','CREATE']) p where n.nspname = any($1) and has_schema_privilege(r.oid, n.oid, p)
        union all select r.rolname, 'tabla', t.nombre, p from r, t, unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p where has_table_privilege(r.oid, t.oid, p)
        union all select r.rolname, 'columnas', t.nombre, p || ' (' || string_agg(a.attname, ',' order by a.attnum) || ')'
                    from r, t, pg_attribute a, unnest(array['SELECT','INSERT','UPDATE','REFERENCES']) p
                   where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped and has_column_privilege(r.oid, t.oid, a.attnum, p) and not has_table_privilege(r.oid, t.oid, p)
                   group by r.rolname, t.nombre, p
        union all select r.rolname, 'secuencia', format('%s.%s', n.nspname, c.relname), p from r, pg_class c join pg_namespace n on n.oid = c.relnamespace, unnest(array['USAGE','SELECT','UPDATE']) p
                   where n.nspname = any($1) and c.relkind = 'S' and has_sequence_privilege(r.oid, c.oid, p)
        union all select r.rolname, 'función', f.oid::regprocedure::text, 'EXECUTE' from r, pg_proc f join pg_namespace n on n.oid = f.pronamespace
                   where n.nspname = any($1) and has_function_privilege(r.oid, f.oid, 'EXECUTE')
      ) z order by 1, 2, 3, 4`, [SCHEMAS, LOGIN_ROLES]);
    const of = (role: string, kind: string) => rows.filter((r) => r["rolname"] === role && r["tipo"] === kind);
    // R01 y riesgo 1, condición 2: saas_app no escribe directamente en ninguna tabla.
    expect(of("saas_app", "tabla").filter((r) => r["priv"] !== "SELECT")).toEqual([]);
    expect(of("saas_app", "columnas").filter((r) => !String(r["priv"]).startsWith("SELECT"))).toEqual([]);
    // Ningún rol con login crea objetos en los esquemas ni en la base, salvo el migrador vía SET ROLE (no heredado).
    expect(rows.filter((r) => r["priv"] === "CREATE")).toEqual([]);
    // Ningún rol de la aplicación llega a auth.
    for (const role of ["saas_app", "saas_worker", "saas_support"]) {
      expect(rows.filter((r) => r["rolname"] === role && String(r["objeto"]).startsWith("auth."))).toEqual([]);
    }
    // Riesgo 1, condición 8: saas_worker independiente de saas_app: ni tablas, ni funciones de guard o access.
    expect(of("saas_worker", "tabla")).toEqual([]);
    expect(of("saas_worker", "función").filter((r) => /^(guard|access)\./.test(String(r["objeto"])))).toEqual([]);
  });
});

describe("auditoría §4.2: RLS y políticas", () => {
  it("toda tabla de app tiene RLS y FORCE", async () => {
    const rows = await dump("rls", `
      select n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = any($1) and c.relkind in ('r','p') order by 1, 2`, [SCHEMAS]);
    expect(rows.filter((r) => r["nspname"] === "app" && !(r["relrowsecurity"] && r["relforcerowsecurity"]))).toEqual([]);
  });

  it("cada política con su orden, roles y expresiones", async () => {
    const rows = await dump("politicas", `
      select n.nspname, c.relname, p.polname, case when p.polpermissive then 'PERMISSIVE' else 'RESTRICTIVE' end tipo, p.polcmd,
             array(select case when r = 0 then 'PUBLIC' else pg_get_userbyid(r)::text end from unnest(p.polroles) r order by 1)::text[] roles,
             pg_get_expr(p.polqual, p.polrelid) usando, pg_get_expr(p.polwithcheck, p.polrelid) comprobando
        from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace order by 1, 2, 3`);
    // Ninguna política para PUBLIC; ninguna restrictiva.
    expect(rows.filter((r) => strs(r["roles"]).includes("PUBLIC") || r["tipo"] !== "PERMISSIVE")).toEqual([]);
    // Las de saas_app filtran por app.current_tenant() en USING y, si escriben, en WITH CHECK.
    const app = rows.filter((r) => strs(r["roles"]).includes("saas_app"));
    expect(app.length).toBeGreaterThan(0);
    expect(app.filter((r) => !/app\.current_tenant\(\)/.test(String(r["usando"])) || (r["polcmd"] !== "r" && !/app\.current_tenant\(\)/.test(String(r["comprobando"]))))).toEqual([]);
  });

  it("tablas sin tenant_id, sacadas del catálogo", async () => {
    await dump("tablas-sin-tenant", `
      select n.nspname, c.relname, (select string_agg(a.attname, ',' order by a.attnum) from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) columnas
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = any($1) and c.relkind in ('r','p')
         and not exists (select from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped) order by 1, 2`, [SCHEMAS]);
  });

  it("access y guard solo contienen funciones", async () => {
    const rows = await dump("access-guard-objetos", `
      select n.nspname, c.relname, c.relkind from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('access', 'guard') order by 1, 2`);
    expect(rows).toEqual([]);
  });
});

describe("auditoría punto 4: funciones SECURITY DEFINER", () => {
  it("inventario: dueño, search_path, EXECUTE (también PUBLIC) y si ejecutan SQL dinámico", async () => {
    const rows = await dump("security-definer", `
      select p.oid::regprocedure::text firma, pg_get_userbyid(p.proowner) dueno, p.proconfig,
             (select string_agg(case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end, ',' order by 1)
                from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x where x.privilege_type = 'EXECUTE' and x.grantee <> p.proowner) execute_para,
             p.prosrc ~* '\\mexecute\\M\\s+(format|''|\\w+\\s*\\|\\||v_|p_|\\$)' as sql_dinamico,
             p.prosrc ~* '\\mexecute\\M' as menciona_execute
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.prosecdef order by 1`);
    expect(rows.length).toBeGreaterThan(0);
    // search_path fijo y seguro en todas.
    expect(rows.filter((r) => !strsOrNull(r["proconfig"])?.includes("search_path=pg_catalog, pg_temp"))).toEqual([]);
    // Ninguna ejecutable por PUBLIC; ninguna de un rol con login.
    expect(rows.filter((r) => String(r["execute_para"]).split(",").includes("PUBLIC"))).toEqual([]);
    expect(rows.filter((r) => LOGIN_ROLES.includes(String(r["dueno"])))).toEqual([]);
    // Ninguna construye SQL con EXECUTE.
    expect(rows.filter((r) => r["menciona_execute"])).toEqual([]);
  });

  it("funciones con search_path no fijado en los esquemas del proyecto (también INVOKER)", async () => {
    await dump("funciones-sin-search-path", `
      select p.oid::regprocedure::text, p.prosecdef, pg_get_userbyid(p.proowner) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = any($1) and (p.proconfig is null or not exists (select from unnest(p.proconfig) s where s like 'search_path=%')) order by 1`, [SCHEMAS]);
  });
});

describe("auditoría punto 7: claves foráneas entre tablas con comercio", () => {
  it("toda foránea entre dos tablas con tenant_id incluye tenant_id en ambos lados", async () => {
    const rows = await dump("foraneas", `
      select con.conname, format('%s.%s', cn.nspname, c.relname) hija, format('%s.%s', pn.nspname, p.relname) padre,
             array(select a.attname::text from unnest(con.conkey) k join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k) cols,
             array(select a.attname::text from unnest(con.confkey) k join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k) cols_padre,
             exists (select from pg_attribute a where a.attrelid = con.conrelid and a.attname = 'tenant_id') hija_con_tenant,
             exists (select from pg_attribute a where a.attrelid = con.confrelid and a.attname = 'tenant_id') padre_con_tenant
        from pg_constraint con join pg_class c on c.oid = con.conrelid join pg_namespace cn on cn.oid = c.relnamespace
        join pg_class p on p.oid = con.confrelid join pg_namespace pn on pn.oid = p.relnamespace
       where con.contype = 'f' and cn.nspname = any($1) order by 2, 1`, [SCHEMAS]);
    const both = rows.filter((r) => r["hija_con_tenant"] && r["padre_con_tenant"]);
    expect(both.length).toBeGreaterThan(0);
    // Hallazgo A-01 (bajo): audit_logs.chain_id -> audit_chains(id) no incluye el comercio. Única excepción observada.
    expect(both.filter((r) => !strs(r["cols"]).includes("tenant_id") || !strs(r["cols_padre"]).includes("tenant_id")).map((r) => r["conname"]))
      .toEqual(["audit_logs_chain_id_fkey"]);
  });
});
