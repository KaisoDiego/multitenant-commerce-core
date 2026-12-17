import { type Kysely, sql } from "kysely";

/** Prefijo de las políticas temporales. Ninguna puede sobrevivir a una migración. */
export const TEMPORARY_POLICY_PREFIX = "datamig_";

/** Estado del catálogo que una migración de datos no puede alterar, salvo lo que declare. */
export interface CatalogSnapshot {
  relations: string[];
  columns: string[];
  policies: string[];
  constraints: string[];
  functions: string[];
}

const USER_SCHEMA = sql`n.nspname !~ '^pg_' and n.nspname <> 'information_schema'`;

export async function snapshot(db: Kysely<unknown>): Promise<CatalogSnapshot> {
  const lines = async (query: ReturnType<typeof sql<{ line: string }>>) => (await query.execute(db)).rows.map((r) => r.line);
  return {
    relations: await lines(sql`
      select format('%s.%s kind=%s owner=%s rls=%s force=%s acl=%s', n.nspname, c.relname, c.relkind, pg_get_userbyid(c.relowner),
                    c.relrowsecurity, c.relforcerowsecurity, c.relacl) line
        from pg_class c join pg_namespace n on n.oid = c.relnamespace where ${USER_SCHEMA} order by 1`),
    columns: await lines(sql`
      select format('%s.%s.%s %s notnull=%s default=%s acl=%s', n.nspname, c.relname, a.attname, format_type(a.atttypid, a.atttypmod),
                    a.attnotnull, pg_get_expr(d.adbin, d.adrelid), a.attacl) line
        from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
        left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
       where ${USER_SCHEMA} and a.attnum > 0 and not a.attisdropped order by 1`),
    policies: await lines(sql`
      select format('%s.%s %s permissive=%s cmd=%s roles=%s using=%s check=%s', n.nspname, c.relname, p.polname, p.polpermissive, p.polcmd,
                    (select string_agg(case when r = 0 then 'public' else pg_get_userbyid(r) end, ',' order by r) from unnest(p.polroles) r),
                    pg_get_expr(p.polqual, p.polrelid), pg_get_expr(p.polwithcheck, p.polrelid)) line
        from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace where ${USER_SCHEMA} order by 1`),
    constraints: await lines(sql`
      select format('%s.%s %s %s validated=%s', n.nspname, c.relname, k.conname, pg_get_constraintdef(k.oid), k.convalidated) line
        from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace where ${USER_SCHEMA} order by 1`),
    functions: await lines(sql`
      select format('%s.%s(%s) owner=%s definer=%s acl=%s body=%s', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid),
                    pg_get_userbyid(p.proowner), p.prosecdef, p.proacl, md5(p.prosrc || coalesce(pg_get_function_sqlbody(p.oid), ''))) line
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace where ${USER_SCHEMA} order by 1`),
  };
}

const SECTIONS = ["relations", "columns", "policies", "constraints", "functions"] as const satisfies readonly (keyof CatalogSnapshot)[];

/** Diferencias legibles entre dos estados. Vacío si son iguales. */
export function differences(before: CatalogSnapshot, after: CatalogSnapshot): string[] {
  return SECTIONS.flatMap((k) => [
    ...before[k].filter((l) => !after[k].includes(l)).map((l) => `- ${l}`),
    ...after[k].filter((l) => !before[k].includes(l)).map((l) => `+ ${l}`),
  ]);
}

/** Lo que nunca puede ocurrir al arrancar la aplicación. Vacío si todo está bien. */
export async function isolationProblems(db: Kysely<unknown>): Promise<string[]> {
  const { rows } = await sql<{ problem: string }>`
    select format('política temporal: %s en %s', polname, polrelid::regclass) problem from pg_policy
     where starts_with(polname, ${TEMPORARY_POLICY_PREFIX})
    union all
    select format('sin ENABLE y FORCE: %s', c.oid::regclass) from pg_class c
     where c.relnamespace = 'app'::regnamespace and c.relkind in ('r', 'p') and not (c.relrowsecurity and c.relforcerowsecurity)
    union all
    select format('política aplicable a saas_owner: %s en %s', p.polname, p.polrelid::regclass)
      from pg_policy p join pg_class c on c.oid = p.polrelid
     where c.relnamespace = 'app'::regnamespace
       and exists (select from unnest(p.polroles) r where r = 0 or pg_has_role('saas_owner', r, 'MEMBER'))
    union all
    select 'contexto presente en una conexión nueva' where coalesce(current_setting('app.tenant_id', true), '') <> ''
    order by 1`.execute(db);
  return rows.map((r) => r.problem);
}
