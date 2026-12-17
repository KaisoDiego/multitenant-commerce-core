import { Client, type PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readLocks } from "../src/reviewed-files.js";
import { describeFunctions, functionDifferences } from "../src/reviewed-functions.js";
import { createProduct, rolledBack, type TestDatabase } from "./support/database.js";

/** Base solo con lo que entrega el producto: aquí no se añade nada de las pruebas. */
let db: TestDatabase;
beforeAll(async () => { db = await createProduct(); });
afterAll(async () => { await db.close(); });

type Queryable = Pick<PoolClient, "query">;
const ROLES = ["saas_app", "saas_auth", "saas_guard", "saas_migrator", "saas_owner", "saas_platform", "saas_resolver", "saas_support", "saas_worker"];
const lines = async (c: Queryable, text: string, values: unknown[] = []) =>
  (await c.query<{ line: string }>(text, values)).rows.map((r) => r.line);

/** Todo lo que el catálogo dice sobre roles, dueños, RLS y permisos efectivos. */
async function describeProduct(c: Queryable) {
  const user = "n.nspname !~ '^pg_' and n.nspname <> 'information_schema'";
  return {
    roles: await lines(c, `
      select format('%s login=%s', rolname, rolcanlogin) || case when rolsuper or rolbypassrls or rolcreatedb or rolcreaterole or rolreplication then ' ESPECIAL' else '' end line
        from pg_roles where rolname like 'saas\\_%' order by 1`),
    settings: await lines(c, `
      select format('%s %s', coalesce(r.rolname, '*'), array_to_string(s.setconfig, ',')) line from pg_db_role_setting s left join pg_roles r on r.oid = s.setrole`),
    memberships: await lines(c, `
      select format('%s -> %s inherit=%s set=%s admin=%s', g.rolname, m.rolname, a.inherit_option, a.set_option, a.admin_option) line
        from pg_auth_members a join pg_roles g on g.oid = a.roleid join pg_roles m on m.oid = a.member
       where g.rolname = any($1) or m.rolname = any($1) order by 1`, [ROLES]),
    /** Incluye las pertenencias indirectas. */
    capabilities: await lines(c, `
      select format('%s -> %s member=%s usage=%s set=%s', a.rolname, b.rolname,
                    pg_has_role(a.oid, b.oid, 'MEMBER'), pg_has_role(a.oid, b.oid, 'USAGE'), pg_has_role(a.oid, b.oid, 'SET')) line
        from pg_roles a, pg_roles b
       where a.rolname = any($1) and a.oid <> b.oid and pg_has_role(a.oid, b.oid, 'MEMBER') order by 1`, [ROLES]),
    owners: await lines(c, `
      select * from (
        select format('schema %s %s', n.nspname, pg_get_userbyid(n.nspowner)) line from pg_namespace n where ${user}
        union all select format('table %s.%s %s', n.nspname, c.relname, pg_get_userbyid(c.relowner)) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                   where ${user} and c.relkind not in ('i', 'I')
        union all select format('function %s.%s %s', n.nspname, p.proname, pg_get_userbyid(p.proowner)) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where ${user}
      ) o order by 1`),
    rls: await lines(c, `
      select format('%s enable=%s force=%s', c.relname, c.relrowsecurity, c.relforcerowsecurity) line
        from pg_class c where c.relnamespace = 'app'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f') order by 1`),
    policies: await lines(c, `
      select format('%s.%s %s %s to %s using %s check %s', schemaname, tablename, policyname, permissive || ' ' || cmd, array_to_string(roles, ','), qual, with_check) line
        from pg_policies order by 1`),
    /** Efectivos: incluyen lo que llegue por PUBLIC o por herencia. saas_owner es dueño de lo suyo y no se lista. */
    privileges: await lines(c, `
      with r as (select rolname, oid from pg_roles where rolname = any($1) and rolname <> 'saas_owner'),
           t as (select c.oid, format('%s.%s', n.nspname, c.relname) name from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where ${user} and c.relkind in ('r', 'p', 'v', 'm', 'f'))
      select * from (
        select format('%s database %s', r.rolname, p) line from r, unnest(array['CONNECT', 'CREATE', 'TEMPORARY']) p where has_database_privilege(r.oid, current_database(), p)
        union all select format('%s schema %s %s', r.rolname, n.nspname, p) from r, pg_namespace n, unnest(array['USAGE', 'CREATE']) p
                   where ${user} and has_schema_privilege(r.oid, n.oid, p) and pg_get_userbyid(n.nspowner) <> r.rolname
        union all select format('%s %s %s', r.rolname, t.name, p) from r, t, unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) p
                   where has_table_privilege(r.oid, t.oid, p)
        union all select format('%s %s %s (%s)', r.rolname, t.name, p, string_agg(a.attname, ', ' order by a.attnum))
                    from r, t, pg_attribute a, unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) p
                   where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped and has_column_privilege(r.oid, t.oid, a.attnum, p) and not has_table_privilege(r.oid, t.oid, p)
                   group by r.rolname, t.name, p
        union all select format('%s execute %s.%s', r.rolname, n.nspname, f.proname) from r, pg_proc f join pg_namespace n on n.oid = f.pronamespace
                   where ${user} and has_function_privilege(r.oid, f.oid, 'EXECUTE') and pg_get_userbyid(f.proowner) <> r.rolname
        union all select format('%s sequence %s', r.rolname, c.relname) from r, pg_class c join pg_namespace n on n.oid = c.relnamespace
                   where ${user} and c.relkind = 'S' and has_sequence_privilege(r.oid, c.oid, 'USAGE, SELECT, UPDATE')
      ) x order by 1`, [ROLES]),
  };
}

const guardPolicy = (table: string) => `app.${table} guard_access PERMISSIVE ALL to saas_guard using true check true`;
const policy = (table: string, column: string) => [
  `app.${table} resolver_lookup PERMISSIVE SELECT to saas_resolver using true check `,
  `app.${table} tenant_isolation PERMISSIVE ALL to saas_app using (${column} = app.current_tenant()) check (${column} = app.current_tenant())`,
];
const sorted = (l: string[]) => l.toSorted((a, b) => (a < b ? -1 : 1));

const AUTH_TABLES = ["users", "sessions", "accounts", "verifications", "two_factors", "rate_limits", "login_attempts"];
const GUARD_TABLES = ["account_operations", "audit_chains", "audit_checkpoints", "audit_logs", "invitations", "memberships", "platform_admins", "support_accesses", "support_grants", "tenants", "user_states"];
/** Las que puede ejecutar cada credencial (F1-B6 §7.3). Las demás de `guard` son internas. */
const ACCOUNT_FUNCTIONS = ["begin_account_operation", "finish_account_operation", "pending_account_operations"];
const APP_FUNCTIONS = ["change_member", "update_tenant", "create_invitation", "revoke_invitation", "preview_invitation", "accept_invitation", "begin_invited_account", "record_denial", "decide_support"];
/** Catálogo (F1-B7 §5). También de la API. */
const CATALOG_FUNCTIONS = [
  "create_category", "update_category", "set_category_state", "create_product", "update_product", "set_product_state", "set_product_publication",
  "create_variant", "update_variant", "set_variant_state", "set_tenant_visibility",
];
const CATALOG_TABLES = ["categories", "products", "product_variants", "catalog_skus"];
/** Inventario (F1-B8 §5). También de la API. La reconciliación no se concede a nadie: la llama la administración. */
const INVENTORY_FUNCTIONS = ["adjust_inventory", "set_inventory_tracking", "set_inventory_availability"];
const INVENTORY_TABLES = ["inventory", "inventory_movements", "inventory_availability_changes"];
/** Disparadores del inventario y de la escala fija (F1-B8 §3.2.2, §3.3 y §3.4): SECURITY INVOKER, de saas_owner. */
const INVENTORY_TRIGGER_FUNCTIONS = [
  "reject_scale_change", "reject_record_change", "reject_inventory_removal", "inventory_insert_rules", "inventory_update_rules",
  "require_inventory_record", "require_record_applied", "require_inventory",
];
/** También la plataforma, para quien la pidió. */
const SHARED_FUNCTIONS = [...ACCOUNT_FUNCTIONS, "close_support_grant"];
const PLATFORM_FUNCTIONS = [
  "set_user_state", "verify_chains", "prepare_checkpoint", "confirm_checkpoint", "create_tenant", "set_tenant_state", "request_support", "own_support_grants",
  "open_support_access", "close_support_access", "pending_support_accesses",
];
const INTERNAL_FUNCTIONS = [
  "append_audit", "audit_hash", "audit_operation", "context_tenant", "genesis_hash", "hash_fields", "is_available_owner", "lock_for_member", "lock_users",
  "require_read_committed", "require_reason", "require_role", "usable_invitation", "write_record",
  "end_support_grant", "require_platform_admin",
  "set_platform_admin", // la usa el administrador de PostgreSQL
  "normalized", "raise_catalog_error", "set_sku", "earlier_result", "reference_category", "reference_product", "changed_fields",
  "raise_inventory_error", "lock_inventory", "valid_quantity", "adjustment_hash", "inventory_discrepancies",
];
const GUARD_FUNCTIONS = [...SHARED_FUNCTIONS, ...APP_FUNCTIONS, ...CATALOG_FUNCTIONS, ...INVENTORY_FUNCTIONS, ...PLATFORM_FUNCTIONS, ...INTERNAL_FUNCTIONS];
const LOG_COLUMNS = "number, id, tenant_id, occurred_at, actor_type, actor_id, action, object_type, object_id, result, operation_id, request_id, reason, context";

/** Lista cerrada (§3, §5 y F1-B5 §6.1). Cambiarla es cambiar permisos: exige revisión humana. */
const EXPECTED: Awaited<ReturnType<typeof describeProduct>> = {
  roles: ["saas_app login=t", "saas_auth login=t", "saas_guard login=f", "saas_platform login=t", "saas_migrator login=t", "saas_owner login=f", "saas_resolver login=f", "saas_support login=t", "saas_worker login=t"],
  settings: [],
  memberships: ["saas_owner -> saas_migrator inherit=f set=t admin=f"],
  capabilities: ["saas_migrator -> saas_owner member=t usage=f set=t"],
  owners: [
    "schema access saas_resolver", "schema app saas_owner", "schema auth saas_owner", "schema guard saas_guard", "schema public pg_database_owner",
    ...AUTH_TABLES.map((t) => `table auth.${t} saas_owner`),
    "table auth.operation_results saas_owner", "table app.integrations saas_owner", ...GUARD_TABLES.map((t) => `table app.${t} saas_owner`),
    ...GUARD_FUNCTIONS.map((f) => `function guard.${f} saas_guard`), "function app.reject_audit_change saas_owner",
    "function app.reject_currency_change saas_owner", "function app.reject_sale_mode_change saas_owner",
    ...["currencies", ...CATALOG_TABLES, ...INVENTORY_TABLES].map((t) => `table app.${t} saas_owner`),
    ...INVENTORY_TRIGGER_FUNCTIONS.map((f) => `function app.${f} saas_owner`),
    "table public.kysely_migration saas_owner", "table public.kysely_migration_lock saas_owner", "table public.migration_checksum saas_owner",
    "function access.enter_as_member saas_resolver", "function access.enter_by_integration saas_resolver", "function access.enter_by_slug saas_resolver",
    "function access.memberships_of_user saas_resolver", "function app.current_tenant saas_owner",
    "function access.enter_as_support saas_resolver", "function access.support_tenant saas_resolver", "function app.support_tenant saas_owner",
  ],
  rls: ["integrations", ...GUARD_TABLES, "currencies", ...CATALOG_TABLES, ...INVENTORY_TABLES].map((t) => `${t} enable=t force=t`),
  policies: [
    ...policy("integrations", "tenant_id"), ...policy("memberships", "tenant_id"), ...policy("tenants", "id"), ...GUARD_TABLES.map(guardPolicy),
    ...["audit_logs", "invitations", "support_grants", ...CATALOG_TABLES, ...INVENTORY_TABLES].map((t) => `app.${t} tenant_isolation PERMISSIVE SELECT to saas_app using (tenant_id = app.current_tenant()) check `),
    ...CATALOG_TABLES.map(guardPolicy), ...INVENTORY_TABLES.map(guardPolicy), "app.currencies reference_read PERMISSIVE SELECT to saas_guard using true check ",
    ...["user_states", "support_accesses", "support_grants"].map((t) => `app.${t} resolver_lookup PERMISSIVE SELECT to saas_resolver using true check `),
    ...["platform_admins", "tenants"].map((t) => `app.${t} platform_read PERMISSIVE SELECT to saas_platform using true check `),
    // Ajuste A1: ninguna depende de una variable de sesión.
    ...[["tenants", "id", "settings"], ["memberships", "tenant_id", "members"], ["integrations", "tenant_id", "integrations"], ["audit_logs", "tenant_id", "audit"]].map(([t, column, scope]) =>
      `app.${t ?? ""} support_read PERMISSIVE SELECT to saas_support using (${column ?? ""} = ( SELECT app.support_tenant('${scope ?? ""}'::text) AS support_tenant)) check `),
  ],
  privileges: [
    "saas_app database CONNECT", "saas_migrator database CONNECT", "saas_worker database CONNECT", "saas_auth database CONNECT", "saas_platform database CONNECT", "saas_support database CONNECT",
    "saas_auth schema auth USAGE", ...AUTH_TABLES.flatMap((t) => ["SELECT", "INSERT", "UPDATE", "DELETE"].map((p) => `saas_auth auth.${t} ${p}`)),
    "saas_app schema access USAGE", "saas_app schema app USAGE", "saas_resolver schema app USAGE",
    "saas_app app.tenants SELECT", "saas_app app.memberships SELECT",
    "saas_app app.integrations SELECT (tenant_id, id, provider, external_id, status, created_at, updated_at)",
    "saas_app execute app.current_tenant", "saas_app execute access.memberships_of_user", "saas_app execute access.enter_as_member",
    "saas_app execute access.enter_by_slug", "saas_app execute access.enter_by_integration",
    "saas_resolver app.tenants SELECT (id, name, slug, status, is_public)",
    "saas_resolver app.memberships SELECT (tenant_id, user_id, role, status)",
    "saas_resolver app.integrations SELECT (tenant_id, id, provider, external_id, status)",
    "saas_resolver app.user_states SELECT (user_id, status)",
    "saas_auth auth.operation_results SELECT", "saas_auth auth.operation_results INSERT",
    // saas_app no escribe en ninguna tabla: solo ejecuta funciones de guard.
    "saas_app app.invitations SELECT (tenant_id, id, email, role, status, invited_by, accepted_by, expires_at, created_at)",
    `saas_app app.audit_logs SELECT (${LOG_COLUMNS})`,
    "saas_app schema guard USAGE", ...[...SHARED_FUNCTIONS, ...APP_FUNCTIONS, ...CATALOG_FUNCTIONS, ...INVENTORY_FUNCTIONS].map((f) => `saas_app execute guard.${f}`),
    // Catálogo e inventario: saas_app solo lee (F1-B7 §2; F1-B8 §3.4).
    ...[...CATALOG_TABLES, ...INVENTORY_TABLES].map((t) => `saas_app app.${t} SELECT`),
    "saas_platform schema guard USAGE", ...[...SHARED_FUNCTIONS, ...PLATFORM_FUNCTIONS].map((f) => `saas_platform execute guard.${f}`),
    // La plataforma ve qué comercios y administradores hay. Nada más, y sin escribir.
    "saas_platform schema app USAGE", "saas_platform app.tenants SELECT (id, name, slug, status, created_at, updated_at)", "saas_platform app.platform_admins SELECT (user_id, status)",
    // Soporte solo lee, y solo lo que abren sus políticas.
    "saas_support schema app USAGE", "saas_support schema access USAGE", "saas_support execute access.enter_as_support", "saas_support execute access.support_tenant",
    "saas_support execute app.support_tenant",
    "saas_support app.tenants SELECT (id, name, slug, status, is_public, timezone, currency, created_at, updated_at, version)",
    "saas_support app.memberships SELECT (tenant_id, id, user_id, role, status, created_at, updated_at, version)",
    "saas_support app.integrations SELECT (tenant_id, id, provider, external_id, status, created_at, updated_at)", `saas_support app.audit_logs SELECT (${LOG_COLUMNS})`,
    "saas_app app.support_grants SELECT (tenant_id, id, requested_by, reason, scopes, duration_minutes, status, created_at, request_expires_at, decided_by, decided_at, expires_at, closed_at)",
    "saas_resolver app.support_grants SELECT (tenant_id, id, requested_by, scopes, status, expires_at)",
    "saas_resolver app.support_accesses SELECT (tenant_id, id, grant_id, scope, reader_pid, reader_started_at, opened_at)",
    "saas_guard schema app USAGE",
    "saas_guard app.tenants SELECT (id, name, status, is_public, timezone, currency, version)", "saas_guard app.tenants UPDATE (name, status, is_public, timezone, updated_at, version)",
    // Nadie actualiza tenant_id, id, sale_mode, currency ni currency_minor_units; DELETE, solo en catalog_skus (F1-B7 §3).
    "saas_guard app.currencies SELECT", ...CATALOG_TABLES.map((t) => `saas_guard app.${t} SELECT`),
    "saas_guard app.categories INSERT (tenant_id, id, name, description, display_order)",
    "saas_guard app.categories UPDATE (name, description, display_order, status, version, updated_at)",
    "saas_guard app.products INSERT (tenant_id, id, category_id, name, description, sale_mode, unit, quantity_scale, quantity_step, price, currency, currency_minor_units)",
    // La escala queda fija al crear el elemento (F1-B8, decisión 14).
    "saas_guard app.products UPDATE (category_id, name, description, unit, quantity_step, price, status, is_published, version, updated_at)",
    "saas_guard app.product_variants INSERT (tenant_id, id, product_id, name, unit, quantity_scale, quantity_step, price, currency, currency_minor_units)",
    "saas_guard app.product_variants UPDATE (name, unit, quantity_step, price, status, version, updated_at)",
    // Inventario (F1-B8 §3.4): sin UPDATE de identidad ni escala, sin DELETE; registros solo con INSERT.
    ...INVENTORY_TABLES.map((t) => `saas_guard app.${t} SELECT`),
    "saas_guard app.inventory INSERT (tenant_id, id, product_id, product_mode, variant_id, quantity_scale, is_available)",
    "saas_guard app.inventory UPDATE (tracking_mode, is_available, quantity_on_hand, quantity_reserved, version, updated_at)",
    "saas_guard app.inventory_movements INSERT (tenant_id, id, inventory_id, inventory_version, kind, quantity_before, difference, quantity_after, available_after, reason, origin_type, origin_id, actor_type, actor_id, client_key, request_hash, operation_id, request_id)",
    "saas_guard app.inventory_availability_changes INSERT (tenant_id, id, inventory_id, inventory_version, available_before, available_after, actor_type, actor_id, operation_id, request_id)",
    "saas_guard app.catalog_skus INSERT (tenant_id, id, sku, product_id, product_mode, variant_id)", "saas_guard app.catalog_skus UPDATE (sku)", "saas_guard app.catalog_skus DELETE",
    "saas_guard app.tenants INSERT (id, name, slug, status, timezone, currency)",
    "saas_guard app.platform_admins SELECT (user_id, status)", "saas_guard app.platform_admins INSERT (user_id, status)", "saas_guard app.platform_admins UPDATE (status, updated_at)",
    "saas_guard app.memberships SELECT (tenant_id, id, user_id, role, status, version)", "saas_guard app.memberships INSERT (tenant_id, id, user_id, role, status)",
    "saas_guard app.memberships UPDATE (role, status, updated_at, version)",
    "saas_guard app.user_states SELECT (user_id, status)", "saas_guard app.user_states INSERT (user_id, status)", "saas_guard app.user_states UPDATE (status, updated_at)",
    ...["invitations", "audit_chains", "audit_logs", "audit_checkpoints", "account_operations", "support_grants", "support_accesses"].flatMap((t) => [`saas_guard app.${t} SELECT`, `saas_guard app.${t} INSERT`]),
    "saas_guard app.invitations UPDATE (email, status, accepted_by, updated_at)", "saas_guard app.audit_chains UPDATE (last_number, last_hash, in_doubt)",
    "saas_guard app.audit_checkpoints UPDATE (status, confirmed_at)", "saas_guard app.account_operations UPDATE (status, finished_at)",
    "saas_guard app.support_grants UPDATE (status, decided_by, decided_at, expires_at, closed_at)", "saas_guard app.support_accesses UPDATE (status, row_count, closed_at)",
  ],
};

const KEYS = ["roles", "settings", "memberships", "capabilities", "owners", "rls", "policies", "privileges"] as const;

async function check(c: Queryable): Promise<string[]> {
  const actual = await describeProduct(c);
  return KEYS.filter((k) => JSON.stringify(sorted(actual[k])) !== JSON.stringify(sorted(EXPECTED[k])));
}

describe("catálogo del producto: B4-01, 02, 14, 17, 18, 24 y 31", () => {
  it.each(KEYS)("%s coincide con la lista cerrada", async (key) => {
    const actual = await describeProduct(db.shared("postgres"));
    expect(sorted(actual[key])).toEqual(sorted(EXPECTED[key]));
  });

  it("B4-03 funciones de access y SECURITY DEFINER iguales a lo revisado; sin enter_for_job", async () => {
    const client = new Client({ connectionString: db.url("postgres") });
    await client.connect();
    const installed = await describeFunctions(client);
    await client.end();
    expect(functionDifferences(installed, Object.values(await readLocks()))).toEqual([]);
    const names = installed.map((f) => f.signature.split("(")[0] ?? "");
    expect(names.filter((n) => n.startsWith("access."))).toEqual(["access.enter_as_member", "access.enter_as_support", "access.enter_by_integration", "access.enter_by_slug", "access.memberships_of_user", "access.support_tenant"]);
    expect(sorted(names.filter((n) => n.startsWith("guard.")))).toEqual(sorted(GUARD_FUNCTIONS.map((f) => `guard.${f}`)));
    expect(names).toHaveLength(6 + GUARD_FUNCTIONS.length);
  });

  it("no falta ninguna sección por comparar", () => { expect(Object.keys(EXPECTED).toSorted()).toEqual(KEYS.toSorted()); });

  /** La lista cerrada dice qué permisos hay; esto, que PostgreSQL rechaza lo demás a quien actúa como el dueño de las funciones. */
  it.each<[string, string]>([
    ["saas_resolver", "select version from app.memberships"],
    ["saas_resolver", "select timezone from app.tenants"],
    ["saas_resolver", "select credentials_ref from app.integrations"],
    ["saas_resolver", "select updated_at from app.user_states"],
    ["saas_resolver", "select id from app.invitations"],
    ["saas_resolver", "select id from app.audit_logs"],
    ["saas_resolver", "select id from auth.users"],
    ["saas_resolver", "insert into app.user_states (user_id, status) values (gen_random_uuid(), 'active')"],
    ["saas_resolver", "update app.memberships set role = 'owner'"],
    ["saas_resolver", "delete from app.tenants"],
    // Ni motivos ni decisiones (§7.4).
    ["saas_resolver", "select reason from app.support_grants"],
    ["saas_resolver", "select decided_by from app.support_grants"],
    ["saas_resolver", "select status from app.support_accesses"],
    ["saas_resolver", "select user_id from app.platform_admins"],
    ["saas_resolver", "update app.support_grants set status = 'approved'"],
    ["saas_guard", "select id from auth.users"],
    ["saas_guard", "select token from auth.sessions"],
    ["saas_guard", "select credentials_ref from app.integrations"],
    ["saas_guard", "insert into app.tenants (id, is_public) values (gen_random_uuid(), true)"],
    ["saas_guard", "update app.audit_logs set reason = 'x'"],
    ...GUARD_TABLES.map((t) => ["saas_guard", `delete from app.${t}`] satisfies [string, string]),
    // F1-B7: sin borrado, sin cambiar modalidad, moneda ni pertenencia, y sin escribir en monedas.
    ...["categories", "products", "product_variants", "currencies"].map((t) => ["saas_guard", `delete from app.${t}`] satisfies [string, string]),
    ["saas_guard", "update app.products set sale_mode = 'direct'"],
    ["saas_guard", "update app.products set currency = 'CLP'"],
    ["saas_guard", "update app.products set tenant_id = gen_random_uuid()"],
    ["saas_guard", "update app.product_variants set product_id = gen_random_uuid()"],
    ["saas_guard", "update app.tenants set currency = 'CLP'"],
    ["saas_guard", "insert into app.currencies (code, minor_units) values ('USD', 2)"],
    ["saas_guard", "update app.catalog_skus set product_id = null"],
  ])("B6-20 y B6-42 %s no puede: %s", async (role, statement) => {
    await rolledBack(db.shared("postgres"), async (c) => {
      await c.query(`set local role ${role}`);
      await expect(c.query(statement)).rejects.toMatchObject({ code: "42501" });
    });
  });

  it("B4-14 no existe pgboss", async () => {
    expect(await db.admin("select 1 from pg_namespace where nspname = 'pgboss'")).toEqual([]);
  });

  /** §12.3: si el defecto no cambia el resultado, la comprobación no sirve. */
  it.each([
    ["quitar FORCE", "alter table app.tenants no force row level security", "rls"],
    ["quitar ENABLE", "alter table app.memberships disable row level security", "rls"],
    ["quitar WITH CHECK", "drop policy tenant_isolation on app.memberships; create policy tenant_isolation on app.memberships to saas_app using (tenant_id = app.current_tenant())", "policies"],
    ["política de más", "create policy extra on app.tenants for select to saas_app using (true)", "policies"],
    ["saas_resolver a saas_app", "grant saas_resolver to saas_app", "capabilities"],
    ["saas_resolver a saas_migrator", "grant saas_resolver to saas_migrator with inherit false", "capabilities"],
    ["pertenencia indirecta", "create role x; grant saas_resolver to x; grant x to saas_migrator", "capabilities"],
    ["rol predefinido", "grant pg_read_all_data to saas_worker", "memberships"],
    ["ADMIN OPTION", "grant saas_owner to saas_migrator with admin true", "memberships"],
    ["permiso de más al worker", "grant usage on schema app to saas_worker", "privileges"],
    ["saas_guard a saas_platform", "grant saas_guard to saas_platform", "capabilities"],
    ["saas_app escribe en una tabla", "grant update (role) on app.memberships to saas_app", "privileges"],
    ["saas_app llega a una función interna", "grant execute on function guard.append_audit(uuid, uuid, text, text, uuid, text, uuid, uuid, text, jsonb) to saas_app", "privileges"],
    ["saas_guard alcanza auth", "grant usage on schema auth to saas_guard", "privileges"],
    ["saas_app alcanza auth", "grant usage on schema auth to saas_app", "privileges"],
    ["saas_auth alcanza app", "grant select on app.tenants to saas_auth", "privileges"],
    ["permiso por PUBLIC", "grant select on app.tenants to public", "privileges"],
    ["columna de más", "grant select (credentials_ref) on app.integrations to saas_app", "privileges"],
    ["la plataforma lee miembros", "grant select on app.memberships to saas_platform", "privileges"],
    ["soporte escribe", "grant update (name) on app.tenants to saas_support", "privileges"],
    ["soporte llega a guard", "grant usage on schema guard to saas_support", "privileges"],
    ["política de soporte abierta", "alter policy support_read on app.memberships using (true)", "policies"],
    ["cualquier rol nombra administradores", "grant execute on function guard.set_platform_admin(uuid, boolean, text, uuid) to saas_platform", "privileges"],
    ["tabla sin RLS", "create table app.nueva (id int)", "rls"],
    ["dueño equivocado", "alter table app.tenants owner to saas_app", "owners"],
    ["contexto por defecto", "alter role saas_app set app.tenant_id = 'x'", "settings"],
    ["BYPASSRLS", "alter role saas_app bypassrls", "roles"],
    // F1-B7.
    ["saas_app escribe en el catálogo", "grant insert on app.products to saas_app", "privileges"],
    ["saas_guard cambia la modalidad", "grant update (sale_mode) on app.products to saas_guard", "privileges"],
    ["saas_guard borra productos", "grant delete on app.products to saas_guard", "privileges"],
    ["política de catálogo abierta", "alter policy tenant_isolation on app.products using (true)", "policies"],
    ["catálogo sin FORCE", "alter table app.catalog_skus no force row level security", "rls"],
    ["soporte lee el catálogo", "grant select on app.products to saas_support", "privileges"],
    // F1-B8 (B8-01).
    ["saas_app escribe en el inventario", "grant update (quantity_on_hand) on app.inventory to saas_app", "privileges"],
    ["saas_guard reasigna un inventario", "grant update (product_id) on app.inventory to saas_guard", "privileges"],
    ["saas_guard cambia la escala", "grant update (quantity_scale) on app.products to saas_guard", "privileges"],
    ["saas_guard borra movimientos", "grant delete on app.inventory_movements to saas_guard", "privileges"],
    ["saas_guard cambia disponibilidades", "grant update on app.inventory_availability_changes to saas_guard", "privileges"],
    ["inventario sin FORCE", "alter table app.inventory no force row level security", "rls"],
    ["política de inventario abierta", "alter policy tenant_isolation on app.inventory_movements using (true)", "policies"],
    ["soporte lee el inventario", "grant select on app.inventory to saas_support", "privileges"],
    ["la plataforma reconcilia", "grant execute on function guard.inventory_discrepancies() to saas_platform", "privileges"],
  ])("inversa: detecta %s", async (_, defect, where) => {
    await rolledBack(db.shared("postgres"), async (c) => {
      await c.query(defect);
      expect(await check(c)).toContain(where);
    });
    expect(await check(db.shared("postgres"))).toEqual([]);
  });
});

const expectDenied = async (c: Queryable, text: string, code: string | RegExp = "42501") => {
  const error: unknown = await c.query(text).then(() => undefined, (e: unknown) => e);
  expect(error, text).toMatchObject({ code: expect.stringMatching(code) as unknown });
};

describe("comandos con los roles reales", () => {
  it.each(["saas_app", "saas_worker", "saas_platform", "saas_support"] as const)("B4-13 y B4-18 %s", async (role) => {
    const c = await db.pool(role).connect();
    for (const other of [...ROLES.filter((r) => r !== role), "postgres", "pg_read_all_data"]) await expectDenied(c, `set role ${other}`);
    for (const text of [
      "truncate app.tenants", "create table app.x (id int)", "create table public.x (id int)", "create temp table x (id int)", "create schema x",
      "alter table app.tenants add column x int", "alter table app.tenants disable row level security", "alter table app.tenants no force row level security",
      "drop policy tenant_isolation on app.tenants", "create policy x on app.tenants using (true)", "drop table app.tenants",
      "select * from public.migration_checksum", "create role x", "alter role saas_app bypassrls", "insert into app.tenants (name) values ('x')",
      "delete from app.memberships", "alter function app.current_tenant() owner to " + role,
      "create function access.x() returns int language sql return 1",
    ]) await expectDenied(c, text);
    // Conceder sin tener derecho puede dar solo un aviso: se comprueba que no tuvo efecto.
    await c.query("grant select on app.tenants to public").catch(() => undefined);
    expect(await check(db.shared("postgres"))).toEqual([]);
    c.release();
  });

  it("B4-24 saas_worker no alcanza nada del producto", async () => {
    const c = await db.pool("saas_worker").connect();
    for (const t of ["tenants", "memberships", "integrations"]) await expectDenied(c, `select * from app.${t}`);
    for (const f of ["memberships_of_user(null)", "enter_as_member(null, null)", "enter_by_slug('x')", "enter_by_integration('x', 'y')"]) await expectDenied(c, `select * from access.${f}`);
    await expectDenied(c, "select app.current_tenant()");
    c.release();
  });

  it("B5-01 saas_auth solo alcanza auth, y nadie más entra ahí", async () => {
    const auth = await db.pool("saas_auth").connect();
    for (const role of ROLES.filter((r) => r !== "saas_auth")) await expectDenied(auth, `set role ${role}`);
    for (const t of ["tenants", "memberships", "integrations"]) await expectDenied(auth, `select * from app.${t}`);
    for (const f of ["memberships_of_user(null)", "enter_as_member(null, null)", "enter_by_slug('x')", "enter_by_integration('x', 'y')"]) await expectDenied(auth, `select * from access.${f}`);
    for (const text of ["select * from public.migration_checksum", "truncate auth.users", "drop table auth.users", "alter table auth.users add column x int", "create table auth.x (id int)", "create temp table x (id int)"]) {
      await expectDenied(auth, text);
    }
    for (const t of AUTH_TABLES) await auth.query(`select * from auth.${t}`);
    auth.release();
    for (const role of ["saas_app", "saas_worker", "saas_migrator", "saas_platform", "saas_support"] as const) {
      const c = await db.pool(role).connect();
      for (const t of AUTH_TABLES) await expectDenied(c, `select * from auth.${t}`);
      c.release();
    }
    for (const role of ["saas_resolver", "saas_guard"]) {
      await rolledBack(db.shared("postgres"), async (c) => {
        await c.query(`set local role ${role}`);
        await expectDenied(c, "select * from auth.users");
      });
    }
  });

  it("B4-17 saas_migrator no puede ser saas_resolver ni tocar access, ni siquiera como saas_owner", async () => {
    const c = await db.pool("saas_migrator").connect();
    for (const role of [undefined, "saas_owner"]) {
      if (role) await c.query(`set role ${role}`);
      for (const text of [
        "set role saas_resolver", "create function access.x() returns int language sql return 1", "alter function app.current_tenant() owner to saas_resolver",
        "create or replace function access.enter_by_slug(p_slug text) returns table (tenant_id uuid) language sql as 'select null::uuid'",
        "drop function access.enter_by_slug(text)", "grant execute on function access.enter_by_slug(text) to saas_worker", "select * from access.enter_by_slug('x')",
      ]) await expectDenied(c, text);
    }
    c.release();
  });

  it("B4-13 saas_owner no ve filas, ni siquiera con contexto", async () => {
    const [t] = await db.admin<{ id: string }>("insert into app.tenants (name, slug, status, timezone, currency) values ('x', 'x', 'active', 'UTC', 'CLP') returning id");
    const c = await db.pool("saas_migrator").connect();
    await expectDenied(c, "select * from app.tenants");
    await c.query("set role saas_owner");
    expect((await c.query("select * from app.tenants")).rows).toEqual([]);
    await c.query("select set_config('app.tenant_id', $1, false)", [t?.id]);
    expect((await c.query("select * from app.tenants")).rows).toEqual([]);
    expect((await c.query("update app.tenants set name = 'y'")).rowCount).toBe(0);
    c.release();
  });

  it("B4-31 saas_resolver solo lee sus columnas", async () => {
    await rolledBack(db.shared("postgres"), async (c) => {
      const columns = (await c.query<{ t: string; c: string }>("select table_name::text t, column_name::text c from information_schema.columns where table_schema = 'app'")).rows;
      await c.query("set local role saas_resolver");
      const readable: string[] = [];
      for (const column of columns) {
        await c.query("savepoint s");
        await c.query(`select ${column.c} from app.${column.t}`).then(() => { readable.push(`${column.t}.${column.c}`); }, async () => c.query("rollback to s"));
      }
      expect(sorted(readable)).toEqual(sorted([
        ...["id", "name", "slug", "status", "is_public"].map((x) => `tenants.${x}`),
        ...["tenant_id", "user_id", "role", "status"].map((x) => `memberships.${x}`),
        ...["tenant_id", "id", "provider", "external_id", "status"].map((x) => `integrations.${x}`),
        "user_states.user_id", "user_states.status",
        ...["id", "tenant_id", "requested_by", "scopes", "status", "expires_at"].map((x) => `support_grants.${x}`),
        ...["id", "tenant_id", "grant_id", "scope", "reader_pid", "reader_started_at", "opened_at"].map((x) => `support_accesses.${x}`),
      ]));
      for (const text of ["insert into app.tenants (name) values ('x')", "update app.tenants set status = 'active'", "update app.user_states set status = 'active'", "select * from app.invitations", "select * from app.audit_logs",
        "delete from app.memberships", "select * from public.migration_checksum"]) {
        await c.query("savepoint s");
        await expectDenied(c, text);
        await c.query("rollback to s");
      }
    });
  });
});
