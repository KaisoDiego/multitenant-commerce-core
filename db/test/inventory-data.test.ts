import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { asRole, catalog, inventoryOf, inventoryRow, newKey, stock } from "./support/catalog.js";
import { createProduct, type TestDatabase } from "./support/database.js";
import { addPlatformAdmin, alone, approvedGrant, asMember, at, type Call, calls, createShop, enter, type Member, outcome, pidOf, run, startReader, waitUntilBlocked } from "./support/shop.js";

// Listas cerradas del esquema (F1-B8 §3; B8-01), tal como las escribe PostgreSQL 18.
const TRIGGERS = [
  "CREATE CONSTRAINT TRIGGER require_inventory_record AFTER UPDATE ON app.inventory DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN ((old.version IS DISTINCT FROM new.version)) EXECUTE FUNCTION app.require_inventory_record()",
  "CREATE TRIGGER inventory_insert_rules BEFORE INSERT ON app.inventory FOR EACH ROW EXECUTE FUNCTION app.inventory_insert_rules()",
  "CREATE TRIGGER inventory_no_removal_rows BEFORE DELETE ON app.inventory FOR EACH ROW EXECUTE FUNCTION app.reject_inventory_removal()",
  "CREATE TRIGGER inventory_no_removal_statements BEFORE TRUNCATE ON app.inventory FOR EACH STATEMENT EXECUTE FUNCTION app.reject_inventory_removal()",
  "CREATE TRIGGER inventory_update_rules BEFORE UPDATE ON app.inventory FOR EACH ROW EXECUTE FUNCTION app.inventory_update_rules()",
  "CREATE CONSTRAINT TRIGGER require_record_applied AFTER INSERT ON app.inventory_availability_changes DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.require_record_applied()",
  "CREATE TRIGGER inventory_availability_changes_rows BEFORE DELETE OR UPDATE ON app.inventory_availability_changes FOR EACH ROW EXECUTE FUNCTION app.reject_record_change()",
  "CREATE TRIGGER inventory_availability_changes_statements BEFORE DELETE OR UPDATE OR TRUNCATE ON app.inventory_availability_changes FOR EACH STATEMENT EXECUTE FUNCTION app.reject_record_change()",
  "CREATE CONSTRAINT TRIGGER require_record_applied AFTER INSERT ON app.inventory_movements DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.require_record_applied()",
  "CREATE TRIGGER inventory_movements_rows BEFORE DELETE OR UPDATE ON app.inventory_movements FOR EACH ROW EXECUTE FUNCTION app.reject_record_change()",
  "CREATE TRIGGER inventory_movements_statements BEFORE DELETE OR UPDATE OR TRUNCATE ON app.inventory_movements FOR EACH STATEMENT EXECUTE FUNCTION app.reject_record_change()",
  "CREATE CONSTRAINT TRIGGER require_inventory AFTER INSERT ON app.product_variants DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.require_inventory()",
  "CREATE TRIGGER product_variants_scale_fixed BEFORE UPDATE ON app.product_variants FOR EACH ROW WHEN ((old.quantity_scale IS DISTINCT FROM new.quantity_scale)) EXECUTE FUNCTION app.reject_scale_change()",
  "CREATE CONSTRAINT TRIGGER require_inventory AFTER INSERT ON app.products DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN ((new.sale_mode = 'direct'::text)) EXECUTE FUNCTION app.require_inventory()",
  "CREATE TRIGGER products_sale_mode_fixed BEFORE UPDATE ON app.products FOR EACH ROW WHEN ((old.sale_mode IS DISTINCT FROM new.sale_mode)) EXECUTE FUNCTION app.reject_sale_mode_change()",
  "CREATE TRIGGER products_scale_fixed BEFORE UPDATE ON app.products FOR EACH ROW WHEN ((old.quantity_scale IS DISTINCT FROM new.quantity_scale)) EXECUTE FUNCTION app.reject_scale_change()",
];
const CONSTRAINTS = [
  "inventory inventory_mode_shape CHECK ( CASE tracking_mode WHEN 'simple'::text THEN ((is_available IS NOT NULL) AND (quantity_on_hand IS NULL) AND (quantity_reserved IS NULL)) ELSE ((is_available IS NULL) AND (quantity_on_hand IS NOT NULL) AND (quantity_reserved IS NOT NULL)) END)",
  "inventory inventory_no_reservations CHECK (((quantity_reserved IS NULL) OR (quantity_reserved = (0)::numeric)))",
  "inventory inventory_one_item CHECK ((((product_id IS NOT NULL) AND (product_mode IS NOT NULL) AND (variant_id IS NULL)) OR ((product_id IS NULL) AND (product_mode IS NULL) AND (variant_id IS NOT NULL))))",
  "inventory inventory_pkey PRIMARY KEY (tenant_id, id)",
  "inventory inventory_product_fkey FOREIGN KEY (tenant_id, product_id, product_mode) REFERENCES app.products(tenant_id, id, sale_mode)",
  "inventory inventory_product_mode_check CHECK ((product_mode = 'direct'::text))",
  "inventory inventory_product_scale_fkey FOREIGN KEY (tenant_id, product_id, quantity_scale) REFERENCES app.products(tenant_id, id, quantity_scale)",
  "inventory inventory_quantities CHECK (((quantity_on_hand >= (0)::numeric) AND (quantity_reserved >= (0)::numeric) AND (quantity_reserved <= quantity_on_hand)))",
  "inventory inventory_scale_decimals CHECK (((quantity_on_hand = trunc(quantity_on_hand, (quantity_scale)::integer)) AND (quantity_reserved = trunc(quantity_reserved, (quantity_scale)::integer))))",
  "inventory inventory_tenant_id_product_id_key UNIQUE (tenant_id, product_id)",
  "inventory inventory_tenant_id_variant_id_key UNIQUE (tenant_id, variant_id)",
  "inventory inventory_tracking_mode_check CHECK ((tracking_mode = ANY (ARRAY['simple'::text, 'quantified'::text])))",
  "inventory inventory_variant_fkey FOREIGN KEY (tenant_id, variant_id) REFERENCES app.product_variants(tenant_id, id)",
  "inventory inventory_variant_scale_fkey FOREIGN KEY (tenant_id, variant_id, quantity_scale) REFERENCES app.product_variants(tenant_id, id, quantity_scale)",
  "inventory inventory_version_check CHECK ((version >= 1))",
  "inventory require_inventory_record TRIGGER DEFERRABLE INITIALLY DEFERRED",
  "inventory_availability_changes inventory_availability_change_tenant_id_inventory_id_invent_key UNIQUE (tenant_id, inventory_id, inventory_version)",
  "inventory_availability_changes inventory_availability_changes_actor CHECK ((actor_type = 'member'::text))",
  "inventory_availability_changes inventory_availability_changes_differ CHECK ((available_before <> available_after))",
  "inventory_availability_changes inventory_availability_changes_inventory_fkey FOREIGN KEY (tenant_id, inventory_id) REFERENCES app.inventory(tenant_id, id)",
  "inventory_availability_changes inventory_availability_changes_inventory_version_check CHECK ((inventory_version >= 2))",
  "inventory_availability_changes inventory_availability_changes_pkey PRIMARY KEY (tenant_id, id)",
  "inventory_availability_changes require_record_applied TRIGGER DEFERRABLE INITIALLY DEFERRED",
  "inventory_movements inventory_movements_actor CHECK ((actor_type = 'member'::text))",
  "inventory_movements inventory_movements_adjustment CHECK (((kind <> 'adjustment'::text) OR ((quantity_before IS NOT NULL) AND (difference IS NOT NULL) AND (quantity_after IS NOT NULL) AND (quantity_before >= (0)::numeric) AND (difference <> (0)::numeric) AND (quantity_after >= (0)::numeric) AND (quantity_after = (quantity_before + difference)) AND (available_after IS NULL) AND (reason IS NOT NULL) AND (client_key IS NOT NULL) AND (request_hash IS NOT NULL))))",
  "inventory_movements inventory_movements_client_key_check CHECK ((client_key ~ '^[A-Za-z0-9_-]{8,128}$'::text))",
  "inventory_movements inventory_movements_count CHECK (((kind <> 'count'::text) OR ((quantity_before IS NOT NULL) AND (difference IS NOT NULL) AND (quantity_after IS NOT NULL) AND (quantity_before >= (0)::numeric) AND (quantity_after >= (0)::numeric) AND (quantity_after = (quantity_before + difference)) AND (available_after IS NULL) AND (reason IS NULL) AND (client_key IS NOT NULL) AND (request_hash IS NOT NULL))))",
  "inventory_movements inventory_movements_inventory_fkey FOREIGN KEY (tenant_id, inventory_id) REFERENCES app.inventory(tenant_id, id)",
  "inventory_movements inventory_movements_inventory_version_check CHECK ((inventory_version >= 2))",
  "inventory_movements inventory_movements_kind_check CHECK ((kind = ANY (ARRAY['adjustment'::text, 'count'::text, 'tracking_started'::text, 'tracking_stopped'::text])))",
  "inventory_movements inventory_movements_origin CHECK (((origin_type = 'manual'::text) AND (origin_id IS NULL)))",
  "inventory_movements inventory_movements_pkey PRIMARY KEY (tenant_id, id)",
  "inventory_movements inventory_movements_reason_check CHECK ((reason = ANY (ARRAY['restock'::text, 'shrinkage'::text, 'return'::text, 'correction'::text, 'other'::text])))",
  "inventory_movements inventory_movements_request_hash_check CHECK ((octet_length(request_hash) = 32))",
  "inventory_movements inventory_movements_tenant_id_actor_id_client_key_key UNIQUE (tenant_id, actor_id, client_key)",
  "inventory_movements inventory_movements_tenant_id_inventory_id_inventory_versio_key UNIQUE (tenant_id, inventory_id, inventory_version)",
  "inventory_movements inventory_movements_tracking_started CHECK (((kind <> 'tracking_started'::text) OR ((quantity_before IS NULL) AND (difference IS NULL) AND (quantity_after IS NOT NULL) AND (quantity_after >= (0)::numeric) AND (available_after IS NULL) AND (reason IS NULL) AND (client_key IS NULL) AND (request_hash IS NULL))))",
  "inventory_movements inventory_movements_tracking_stopped CHECK (((kind <> 'tracking_stopped'::text) OR ((quantity_before IS NOT NULL) AND (quantity_before >= (0)::numeric) AND (difference IS NULL) AND (quantity_after IS NULL) AND (available_after IS NOT NULL) AND (reason IS NULL) AND (client_key IS NULL) AND (request_hash IS NULL))))",
  "inventory_movements require_record_applied TRIGGER DEFERRABLE INITIALLY DEFERRED",
];
const INDEXES = [
  "inventory inventory_pkey",
  "inventory inventory_tenant_id_product_id_key",
  "inventory inventory_tenant_id_variant_id_key",
  "inventory_availability_changes inventory_availability_change_tenant_id_inventory_id_invent_key",
  "inventory_availability_changes inventory_availability_changes_pkey",
  "inventory_movements inventory_movements_pkey",
  "inventory_movements inventory_movements_recent_idx",
  "inventory_movements inventory_movements_tenant_id_actor_id_client_key_key",
  "inventory_movements inventory_movements_tenant_id_inventory_id_inventory_versio_key",
];


const RELATIONS = ["app.inventory", "app.inventory_movements", "app.inventory_availability_changes", "app.products", "app.product_variants"];
const TABLES = ["inventory", "inventory_movements", "inventory_availability_changes"];
const TRIGGER_FUNCTIONS = [
  "app.inventory_insert_rules()", "app.inventory_update_rules()", "app.reject_inventory_removal()", "app.reject_record_change()", "app.reject_sale_mode_change()",
  "app.reject_scale_change()", "app.require_inventory()", "app.require_inventory_record()", "app.require_record_applied()",
];

let db: TestDatabase;
let platformAdmin: string;
type Shop = { id: string; members: Member[] };
let a: Shop;
let b: Shop;
/** Owner y Admin de A; Admin de B. */
let owner: string, admin: string, adminB: string;
/** Producto directo cuantificado con 10 y variante simple no disponible, en cada comercio, creados por las funciones reales. */
interface Seed { direct: string; withVariants: string; variant: string; directInventory: string; variantInventory: string }
const seed: Record<string, Seed> = {};

beforeAll(async () => {
  db = await createProduct({ fullPath: true });
  platformAdmin = await addPlatformAdmin(db);
  a = await createShop(db, ["owner", "admin", "operator"]);
  b = await createShop(db, ["owner", "admin"]);
  [owner, admin] = [at(a.members, 0).user, at(a.members, 1).user];
  adminB = at(b.members, 1).user;
  for (const [shop, actor] of [[a, admin], [b, adminB]] as const) {
    const go = async (call: Call) => asMember(db, actor, shop.id, call);
    const direct = String(await go(catalog.createDirect(actor, { name: "Pan" })));
    const withVariants = String(await go(catalog.createWithVariants(actor, "Polera")));
    const variant = String(await go(catalog.createVariant(actor, withVariants, "Talla M")));
    const [directInventory, variantInventory] = [await inventoryOf(db, direct), await inventoryOf(db, variant)];
    await go(stock.quantify(actor, directInventory, "10", 1));
    await go(stock.availability(actor, variantInventory, false, 1));
    seed[shop.id] = { direct, withVariants, variant, directInventory, variantInventory };
  }
});
afterAll(async () => { await db.close(); });

const of = (shop: Shop): Seed => seed[shop.id] ?? (() => { throw new Error("sin datos"); })();
const inA = async (call: Call, actor = admin) => asMember(db, actor, a.id, call);
type Statement = string | [string, unknown[]];
const as = async (role: string, statements: Statement[], prepare?: (c: PoolClient) => Promise<void>) => asRole(db.shared("postgres"), role, statements, prepare);
const guard = async (statements: Statement[], prepare?: (c: PoolClient) => Promise<void>) => as("saas_guard", statements, prepare);
/** Adelanta los disparadores diferidos, como lo haría la confirmación. */
const IMMEDIATE = "set constraints all immediate";
const snapshot = async () => db.admin(`select
  (select jsonb_agg(i order by i.id) from app.inventory i) inventory, (select jsonb_agg(m order by m.id) from app.inventory_movements m) movements,
  (select jsonb_agg(c order by c.id) from app.inventory_availability_changes c) changes, (select jsonb_agg(p order by p.id) from app.products p) products,
  (select jsonb_agg(v order by v.id) from app.product_variants v) variants, (select count(*) from app.audit_logs) audit`);
/** Fila completa para escribir sin pasar por las funciones. Los nombres de columna son constantes de la prueba. */
const insertRow = (table: string, row: Record<string, unknown>): [string, unknown[]] => {
  const columns = Object.keys(row);
  return [`insert into app.${table} (${columns.join(", ")}) values (${columns.map((_, i) => `$${String(i + 1)}`).join(", ")})`, Object.values(row)];
};
const productRow = (tenant: string, id: string, scale = 0): [string, unknown[]] => [
  "insert into app.products (tenant_id, id, name, sale_mode, unit, quantity_scale, quantity_step, price, currency, currency_minor_units) values ($1, $2, $3, 'direct', 'unit', $4, 1, 100, 'CLP', 0)",
  [tenant, id, `Directo ${id}`, scale],
];
const variantRow = (tenant: string, id: string, product: string): [string, unknown[]] => [
  "insert into app.product_variants (tenant_id, id, product_id, name, unit, quantity_scale, quantity_step, price, currency, currency_minor_units) values ($1, $2, $3, $4, 'unit', 0, 1, 100, 'CLP', 0)",
  [tenant, id, product, `Variante ${id}`],
];
const inventoryFor = (tenant: string, item: { product?: string; variant?: string }, scale = 0): [string, unknown[]] =>
  insertRow("inventory", { tenant_id: tenant, ...(item.product === undefined ? {} : { product_id: item.product, product_mode: "direct" }), ...(item.variant === undefined ? {} : { variant_id: item.variant }), quantity_scale: scale, is_available: true });
const ids = () => ({ actor_id: admin, operation_id: randomUUID(), request_id: randomUUID() });
const movement = (tenant: string, inventory: string, version: number, row: Record<string, unknown>) =>
  insertRow("inventory_movements", { tenant_id: tenant, inventory_id: inventory, inventory_version: version, ...ids(), ...row });
const change = (tenant: string, inventory: string, version: number, before: boolean, after: boolean) =>
  insertRow("inventory_availability_changes", { tenant_id: tenant, inventory_id: inventory, inventory_version: version, available_before: before, available_after: after, ...ids() });
const HASH = Buffer.alloc(32, 7);

/** Rol de sonda, solo dentro de una transacción revertida: sin una política, no ve filas de esa tabla. */
const probe = (grants: string[], policies: string[] = []) => async (c: PoolClient) => {
  await c.query("create role b8_probe nologin");
  await c.query("grant usage on schema app to b8_probe");
  for (const g of grants) await c.query(`grant ${g} to b8_probe`);
  for (const [i, p] of policies.entries()) await c.query(`create policy b8_probe_${String(i)} on ${p}`);
};
const both = (...steps: ((c: PoolClient) => Promise<void>)[]) => async (c: PoolClient) => { for (const step of steps) await step(c); };
/** Asignaciones del inventario escritas directamente; las columnas son constantes de la prueba. */
const setRow = (inventory: string, assignments: string): [string, unknown[]] => [`update app.inventory set ${assignments} where id = $1`, [inventory]];
const bump = (inventory: string, assignments: string) => setRow(inventory, `${assignments}, version = version + 1`);
const bySuperuser = (s: [string, unknown[]]) => async (c: PoolClient) => { await c.query(s[0], s[1]); };
const withContext = (value: string | null) => async (c: PoolClient) => { if (value !== null) await c.query("select set_config('app.tenant_id', $1, true)", [value]); };
const found = (kind: string, inventory: string | null, version: number | null = null, detail: string | null = null) => ({ inventory_id: inventory, kind, version, detail });
const lines = (output: string) => output.trim().split("\n").map((l) => JSON.parse(l) as unknown);
/** Los casos de §3.2.2 y §3.4 para B8-06, cada uno en su transacción, con la confirmación adelantada. */
async function triggerCases() {
  const sa = of(a);
  const simple = await inventoryRow(db, sa.variantInventory);
  const [product, variant] = [randomUUID(), randomUUID()];
  const flip = bump(sa.variantInventory, "is_available = not is_available");
  const next = simple.version + 1;
  const available = simple.is_available === true;
  return [
    { label: "producto sin inventario", statements: [productRow(a.id, product), IMMEDIATE], expected: ["ok", "IN001"] },
    { label: "producto con inventario", statements: [productRow(a.id, product), inventoryFor(a.id, { product }), IMMEDIATE], expected: ["ok", "ok", "ok"] },
    { label: "variante sin inventario", statements: [variantRow(a.id, variant, sa.withVariants), IMMEDIATE], expected: ["ok", "IN001"] },
    { label: "variante con inventario", statements: [variantRow(a.id, variant, sa.withVariants), inventoryFor(a.id, { variant }), IMMEDIATE], expected: ["ok", "ok", "ok"] },
    { label: "cambio con su registro", statements: [flip, change(a.id, sa.variantInventory, next, available, !available), IMMEDIATE], expected: ["ok", "ok", "ok"] },
    { label: "cambio sin registro", statements: [flip, IMMEDIATE], expected: ["ok", "IN001"] },
    { label: "registro en la tabla equivocada", statements: [flip, movement(a.id, sa.variantInventory, next, { kind: "tracking_started", quantity_after: 1 }), IMMEDIATE], expected: ["ok", "ok", "IN001"] },
    { label: "registro sin cambio", statements: [change(a.id, sa.variantInventory, next, available, !available), IMMEDIATE], expected: ["ok", "IN001"] },
  ] satisfies { label: string; statements: Statement[]; expected: string[] }[];
}
/** «ok» si el rol no ve ningún registro del inventario en esa tabla; si ve alguno, división por cero (22012). */
const none = (table: string, id: string): Statement => [`select 1 / (count(*) = 0)::int from app.${table} where inventory_id = $1`, [id]];
/** «ok» si el rol ve el inventario. */
const one = (id: string): Statement => ["select 1 / (count(*) = 1)::int from app.inventory where id = $1", [id]];
/** Registros insertados por el superusuario sin disparadores, para preparar un estado que D4 no admitiría. */
const recorded = (...rows: [string, unknown[]][]) => async (c: PoolClient) => {
  await c.query("set local session_replication_role = replica");
  for (const [text, values] of rows) await c.query(text, values);
  await c.query("set local session_replication_role = origin");
};
const noProbeLeft = async () => {
  expect(await db.admin("select 1 from pg_roles where rolname = 'b8_probe'")).toEqual([]);
  expect(await db.admin("select 1 from pg_policies where policyname like 'b8_probe%'")).toEqual([]);
};

describe("B8-01 esquema del inventario", () => {
  it("disparadores: definición, momento, condición WHEN y modo diferible; activos y los únicos", async () => {
    expect(await db.admin("select pg_get_triggerdef(oid) d, tgenabled e from pg_trigger where not tgisinternal and tgrelid = any($1::regclass[]) order by tgrelid::regclass::text, 1", [RELATIONS]))
      .toEqual(TRIGGERS.map((d) => ({ d, e: "O" })));
  });

  it("sus funciones son SECURITY INVOKER, con search_path fijo y sin variables de sesión", async () => {
    const rows = await db.admin<{ f: string; definer: boolean; config: string[] | null; src: string }>(
      "select distinct p.oid::regprocedure::text f, p.prosecdef definer, p.proconfig config, p.prosrc src from pg_trigger t join pg_proc p on p.oid = t.tgfoid where not t.tgisinternal and t.tgrelid = any($1::regclass[])",
      [RELATIONS]);
    expect(rows.map((r) => r.f).toSorted()).toEqual(TRIGGER_FUNCTIONS);
    for (const r of rows) {
      expect(r.definer, r.f).toBe(false);
      expect(r.config, r.f).toEqual(["search_path=pg_catalog, pg_temp"]);
      expect(r.src, r.f).not.toMatch(/current_setting|set_config|current_tenant/i);
    }
  });

  it("restricciones con su definición, foráneas no diferibles, e índices", async () => {
    const constraints = await db.admin<{ c: string }>(
      "select substr(conrelid::regclass::text, 5) || ' ' || conname || ' ' || pg_get_constraintdef(oid) c from pg_constraint where contype <> 'n' and conrelid = any($1::regclass[])",
      [TABLES.map((t) => `app.${t}`)]);
    expect(constraints.map((r) => r.c.replace(/\s+/g, " ")).toSorted()).toEqual([...CONSTRAINTS].toSorted());
    expect((await db.admin<{ i: string }>("select tablename || ' ' || indexname i from pg_indexes where schemaname = 'app' and tablename = any($1)", [TABLES])).map((r) => r.i).toSorted())
      .toEqual([...INDEXES].toSorted());
  });
});

describe("B8-02, B8-03 y B8-29 RLS", () => {
  it("B8-02 saas_app solo ve su comercio, sin contexto nada, y no escribe", async () => {
    const sa = of(a);
    const c = await db.shared("saas_app").connect();
    try {
      expect(await enter(c, admin, a.id)).toBe(true);
      for (const t of TABLES) {
        const { rows } = await c.query<{ tenant_id: string }>(`select distinct tenant_id from app.${t}`);
        expect(rows.map((r) => r.tenant_id), t).toEqual([a.id]);
      }
      for (const [text, values] of [
        inventoryFor(a.id, { variant: sa.variant }), ["update app.inventory set version = version + 1", []], ["delete from app.inventory", []], ["truncate app.inventory", []],
        movement(a.id, sa.directInventory, 99, { kind: "tracking_started", quantity_after: 1 }), ["update app.inventory_movements set reason = 'other'", []],
        ["delete from app.inventory_movements", []], ["truncate app.inventory_movements", []],
        change(a.id, sa.variantInventory, 99, false, true), ["update app.inventory_availability_changes set available_after = true", []],
        ["delete from app.inventory_availability_changes", []], ["truncate app.inventory_availability_changes", []],
      ] as [string, unknown[]][]) {
        await c.query("savepoint s");
        expect(await outcome(c.query(text, values)), text).toBe("42501");
        await c.query("rollback to savepoint s");
      }
      await c.query("rollback");
      for (const t of TABLES) expect((await c.query(`select 1 from app.${t}`)).rowCount, t).toBe(0);
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  });

  it("B8-03 FORCE alcanza al dueño: no ve filas ni inserta", async () => {
    const sa = of(a);
    expect(await as("saas_owner", [
      ...TABLES.map((t) => `do $$ begin if exists (select from app.${t}) then raise exception 'visible'; end if; end $$`),
      inventoryFor(a.id, { variant: sa.variant }),
      movement(a.id, sa.directInventory, 99, { kind: "tracking_started", quantity_after: 1 }),
      change(a.id, sa.variantInventory, 99, false, true),
    ])).toEqual(["ok", "ok", "ok", "42501", "42501", "42501"]);
  });

  it("matriz de permisos efectivos: solo saas_guard escribe registros y su política ve todas las filas; nadie más puede ser saas_guard ni saltarse RLS", async () => {
    const tables = ["app.inventory", "app.inventory_movements", "app.inventory_availability_changes"];
    const matrix = await db.admin<{ role: string; t: string; p: string }>(`select r.rolname role, t, concat_ws(',',
        case when has_table_privilege(r.oid, t, 'SELECT') then 'select' end, case when has_any_column_privilege(r.oid, t, 'INSERT') then 'insert' end,
        case when has_any_column_privilege(r.oid, t, 'UPDATE') then 'update' end, case when has_table_privilege(r.oid, t, 'DELETE') then 'delete' end,
        case when has_table_privilege(r.oid, t, 'TRUNCATE') then 'truncate' end) p
      from pg_roles r cross join unnest($1::text[]) t where r.rolname like 'saas%' order by 1, 2`, [tables]);
    const all = "select,insert,update,delete,truncate";
    const expected: Record<string, string[]> = {
      saas_app: ["select", "select", "select"], saas_guard: ["select,insert,update", "select,insert", "select,insert"], saas_owner: [all, all, all],
    };
    expect(matrix.map(({ role, t, p }) => [role, t, p])).toEqual(matrix.map(({ role, t }) => [role, t, (expected[role] ?? ["", "", ""])[tables.toSorted().indexOf(t)]]));
    expect(await db.admin("select tablename t, policyname, roles::text r, cmd, qual, with_check from pg_policies where schemaname = 'app' and tablename = any($1) order by 1, 2", [tables.map((t) => t.slice(4))])).toEqual(
      tables.toSorted().flatMap((t) => [
        { t: t.slice(4), policyname: "guard_access", r: "{saas_guard}", cmd: "ALL", qual: "true", with_check: "true" },
        { t: t.slice(4), policyname: "tenant_isolation", r: "{saas_app}", cmd: "SELECT", qual: "(tenant_id = app.current_tenant())", with_check: null },
      ]));
    expect(await db.admin("select relname, relforcerowsecurity f from pg_class where oid = any($1::regclass[]) order by 1", [tables])).toEqual(tables.toSorted().map((t) => ({ relname: t.slice(4), f: true })));
    expect(await db.admin("select rolname from pg_roles where (rolbypassrls or rolsuper) and rolname like 'saas%'")).toEqual([]);
    expect(await db.admin("select m.rolname member, g.rolname role from pg_auth_members a join pg_roles m on m.oid = a.member join pg_roles g on g.oid = a.roleid where g.rolname in ('saas_guard', 'saas_owner') order by 1, 2"))
      .toEqual([{ member: "saas_migrator", role: "saas_owner" }]);
  });

  it("B8-29 soporte y plataforma no leen el inventario, ni con una autorización activa de cada grupo", async () => {
    const grant = await approvedGrant(db, a, platformAdmin, ["settings", "members", "integrations", "audit"]);
    for (const scope of ["settings", "members", "integrations", "audit"]) {
      const c = await db.shared("saas_support").connect();
      try {
        const reader = await startReader(c);
        const access = randomUUID();
        await alone(db, calls.openAccess(platformAdmin, grant, scope, access, reader), "saas_platform");
        expect((await c.query("select * from access.enter_as_support($1, $2)", [access, platformAdmin])).rowCount).toBe(1);
        for (const t of TABLES) {
          await c.query("savepoint s");
          expect(await outcome(c.query(`select 1 from app.${t}`)), `${scope} ${t}`).toBe("42501");
          await c.query("rollback to savepoint s");
        }
      } finally {
        await c.query("rollback");
        c.release();
      }
    }
    for (const t of TABLES) expect(await outcome(db.shared("saas_platform").query(`select 1 from app.${t}`)), t).toBe("42501");
  });
});

describe("B8-04 y B8-05 relaciones y escala", () => {
  it("B8-04 ninguna relación cruza comercios ni modalidades; no se reasigna ni se borra", async () => {
    const [sa, sb] = [of(a), of(b)];
    const before = await snapshot();
    const reassign: Statement[] = [
      ["update app.inventory set product_id = $2 where id = $1", [sa.directInventory, sb.direct]],
      ["update app.inventory set variant_id = $2 where id = $1", [sa.variantInventory, sb.variant]],
      ["update app.inventory set tenant_id = $2 where id = $1", [sa.directInventory, b.id]],
      ["delete from app.inventory where id = $1", [sa.directInventory]],
      "truncate app.inventory",
    ];
    expect(await guard([
      inventoryFor(a.id, { product: sb.direct }), inventoryFor(a.id, { variant: sb.variant }), inventoryFor(a.id, { product: sa.withVariants }),
      inventoryFor(a.id, { product: sa.direct, variant: sa.variant }), inventoryFor(a.id, {}),
      inventoryFor(a.id, { product: sa.direct }), inventoryFor(a.id, { variant: sa.variant }),
      movement(a.id, sb.directInventory, 99, { kind: "tracking_started", quantity_after: 1 }), change(a.id, sb.variantInventory, 99, false, true),
      ...reassign,
    ])).toEqual(["23503", "23503", "23503", "23514", "23514", "23505", "23505", "23503", "23503", "42501", "42501", "42501", "42501", "42501"]);
    // TRUNCATE sin CASCADE lo rechaza PostgreSQL antes del disparador, porque los registros hacen referencia al inventario (0A000).
    expect(await as("b8_probe", [...reassign, "truncate app.inventory cascade"], probe(
      ["select, update (product_id, variant_id, tenant_id), delete, truncate on app.inventory", "truncate on app.inventory_movements", "truncate on app.inventory_availability_changes"],
      ["app.inventory to b8_probe using (true) with check (true)"])))
      .toEqual(["IN001", "IN001", "IN001", "IN001", "0A000", "IN001"]);
    expect(await snapshot()).toEqual(before);
    await noProbeLeft();
  });

  it("B8-05 decimales y foráneas de escala; con FORCE, la sonda sin política en products pasa la comprobación (P1)", async () => {
    const sa = of(a);
    const product = randomUUID();
    const withProduct = async (c: PoolClient) => { await c.query(productRow(a.id, product)[0], productRow(a.id, product)[1]); };
    expect(await guard([
      ["update app.inventory set quantity_on_hand = 1.5, version = version + 1 where id = $1", [sa.directInventory]],
      inventoryFor(a.id, { product }, 1), inventoryFor(a.id, { product }, 0),
    ], withProduct)).toEqual(["23514", "23503", "ok"]);
    expect(await as("b8_probe", [inventoryFor(a.id, { product }, 1), inventoryFor(a.id, { product }, 0)],
      both(withProduct, probe(["select, insert on app.inventory"], ["app.inventory to b8_probe using (true) with check (true)"])))).toEqual(["23503", "ok"]);
    await noProbeLeft();
  });

  it("B8-05 opción C: la escala no cambia, ni como saas_guard, ni con permiso, ni por las funciones", async () => {
    const sa = of(a);
    const before = await snapshot();
    const changes: Statement[] = [
      ["update app.products set quantity_scale = 1 where id = $1", [sa.direct]],
      ["update app.product_variants set quantity_scale = 1 where id = $1", [sa.variant]],
      ["update app.inventory set quantity_scale = 1 where id = $1", [sa.directInventory]],
    ];
    expect(await guard(changes)).toEqual(["42501", "42501", "42501"]);
    expect(await as("b8_probe", changes, probe(
      ["select, update (quantity_scale) on app.products", "select, update (quantity_scale) on app.product_variants", "select, update (quantity_scale) on app.inventory"],
      ["app.products to b8_probe using (true) with check (true)", "app.product_variants to b8_probe using (true) with check (true)", "app.inventory to b8_probe using (true) with check (true)"],
    ))).toEqual(["GD007", "GD007", "IN001"]);
    expect(await snapshot()).toEqual(before);
    await noProbeLeft();

    const product = String(await inA(catalog.createDirect(admin, { name: "Escala fija" })));
    const withVariants = String(await inA(catalog.createWithVariants(admin, "Escala de variantes")));
    const variant = String(await inA(catalog.createVariant(admin, withVariants, "Única")));
    const fixed = await snapshot();
    expect(await outcome(inA(catalog.updateDirect(admin, product, { name: "Escala fija", unit: "kg", scale: 1, step: "0.1" }, 1)))).toBe("GD007");
    expect(await outcome(inA(catalog.updateVariant(admin, withVariants, variant, "Única", { scale: 2, step: "0.01" }, 1)))).toBe("GD007");
    expect(await snapshot()).toEqual(fixed);
    expect(await inA(catalog.updateDirect(admin, product, { name: "Escala fija 2", unit: "kg" }, 1))).toBe(2);
    expect(await inA(catalog.updateVariant(admin, withVariants, variant, "Única 2", {}, 1))).toBe(2);
    expect(await db.admin("select quantity_scale from app.inventory where product_id = $1 or variant_id = $2", [product, variant])).toEqual([{ quantity_scale: 0 }, { quantity_scale: 0 }]);
  });
});

describe("B8-06 disparadores bajo los roles reales y sin depender del contexto", () => {
  it("saas_guard con el contexto vacío, con el de B y con un valor arbitrario; y el superusuario: el mismo resultado", async () => {
    const before = await snapshot();
    for (const [role, value] of [["saas_guard", null], ["saas_guard", b.id], ["saas_guard", "valor arbitrario"], ["postgres", null]] as const) {
      for (const { label, statements, expected } of await triggerCases()) expect(await as(role, statements, withContext(value)), `${role} ${String(value)} ${label}`).toEqual(expected);
    }
    expect(await snapshot()).toEqual(before);
  });

  it("saas_app que cambia el contexto no altera el resultado: ni opera en A desde B, ni evita el disparador al confirmar", async () => {
    const sa = of(a);
    const before = await snapshot();
    const c = await db.shared("saas_app").connect();
    try {
      expect(await enter(c, admin, a.id)).toBe(true);
      await c.query("select set_config('app.tenant_id', $1, true)", [b.id]);
      expect(await outcome(run(c, stock.adjust(admin, sa.directInventory, "1")))).toBe("GD003");
      await c.query("rollback");
      expect(await snapshot()).toEqual(before);
      for (const value of [b.id, ""]) {
        expect(await enter(c, admin, a.id)).toBe(true);
        const [row] = await run(c, catalog.createDirect(admin, { name: `Contexto ${randomUUID()}` }));
        await c.query("select set_config('app.tenant_id', $1, true)", [value]);
        await c.query("commit");
        expect(await inventoryRow(db, await inventoryOf(db, String(row?.r)))).toMatchObject({ tracking_mode: "simple", is_available: true, version: 1 });
      }
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
  });

  it("una sonda que no ve la fila que el disparador necesita falla cerrada, aunque los datos sean correctos", async () => {
    const sa = of(a);
    const before = await snapshot();
    const product = randomUUID();
    const simple = await inventoryRow(db, sa.variantInventory);
    const available = simple.is_available === true;
    const flip = bump(sa.variantInventory, "is_available = not is_available");
    const record = change(a.id, sa.variantInventory, simple.version + 1, available, !available);
    // require_inventory: inserta producto e inventario, pero no ve el inventario.
    const inventoryStatements: Statement[] = [productRow(a.id, product), inventoryFor(a.id, { product }), IMMEDIATE];
    expect(await as("b8_probe", inventoryStatements, probe(["select, insert on app.products", "select, insert on app.inventory"],
      ["app.products to b8_probe using (true) with check (true)", "app.inventory for insert to b8_probe with check (true)"]))).toEqual(["ok", "ok", "IN001"]);
    expect(await as("postgres", inventoryStatements)).toEqual(["ok", "ok", "ok"]);
    // D3: cambia el inventario, pero no ve su registro.
    const tables = ["select on app.inventory_movements", "select on app.inventory_availability_changes"];
    expect(await as("b8_probe", [flip, IMMEDIATE], both(bySuperuser(record), probe(["select, update (is_available, version, updated_at) on app.inventory", ...tables],
      ["app.inventory to b8_probe using (true) with check (true)"])))).toEqual(["ok", "IN001"]);
    // D4: inserta el registro, pero no ve el inventario.
    expect(await as("b8_probe", [record, IMMEDIATE], both(bySuperuser(flip), probe(["select, update (updated_at) on app.inventory", "select, insert on app.inventory_availability_changes", "select on app.inventory_movements"],
      ["app.inventory_availability_changes to b8_probe using (true) with check (true)"])))).toEqual(["ok", "IN001"]);
    expect(await as("postgres", [record, IMMEDIATE], bySuperuser(flip))).toEqual(["ok", "ok"]);
    expect(await snapshot()).toEqual(before);
    await noProbeLeft();
  });
});

describe("B8-07, B8-08 y B8-09 forma de las filas", () => {
  it("B8-07 modalidades y cantidades: cada fila mal formada, error de CHECK", async () => {
    const sa = of(a);
    const set = bump;
    expect(await guard([
      set(sa.variantInventory, "quantity_on_hand = 1, quantity_reserved = 0"),
      set(sa.directInventory, "quantity_on_hand = null, quantity_reserved = null"),
      set(sa.directInventory, "is_available = true"),
      set(sa.directInventory, "quantity_on_hand = -1"),
      set(sa.directInventory, "quantity_reserved = -1"),
      set(sa.directInventory, "quantity_reserved = quantity_on_hand + 1"),
      set(sa.directInventory, "quantity_reserved = 1"),
    ])).toEqual(["23514", "23514", "23514", "23514", "23514", "23514", "23514"]);
  });

  it("B8-08 los registros no cambian ni se borran: saas_guard sin permiso; con permiso, el disparador", async () => {
    const sa = of(a);
    const before = await snapshot();
    const [m] = await db.admin<{ id: string }>("select id from app.inventory_movements where inventory_id = $1 limit 1", [sa.directInventory]);
    const [ch] = await db.admin<{ id: string }>("select id from app.inventory_availability_changes where inventory_id = $1 limit 1", [sa.variantInventory]);
    const attempts: Statement[] = [
      ["update app.inventory_movements set reason = 'other' where id = $1", [m?.id]], ["delete from app.inventory_movements where id = $1", [m?.id]], "truncate app.inventory_movements",
      ["update app.inventory_availability_changes set actor_id = $2 where id = $1", [ch?.id, owner]], ["delete from app.inventory_availability_changes where id = $1", [ch?.id]],
      "truncate app.inventory_availability_changes",
    ];
    expect(await guard(attempts)).toEqual(Array.from({ length: 6 }, () => "42501"));
    expect(await as("b8_probe", attempts, probe(["select, update, delete, truncate on app.inventory_movements", "select, update, delete, truncate on app.inventory_availability_changes"],
      ["app.inventory_movements to b8_probe using (true) with check (true)", "app.inventory_availability_changes to b8_probe using (true) with check (true)"]))).toEqual(Array.from({ length: 6 }, () => "GD012"));
    expect(await snapshot()).toEqual(before);
    await noProbeLeft();
  });

  it("B8-09 cada celda de la forma de los registros, error de CHECK, NOT NULL o índice único", async () => {
    const sa = of(a);
    let version = 100;
    let key = 0;
    /** Versión nueva en cada fila, salvo que se indique; `auto` es una clave nueva. */
    const mov = (row: Record<string, unknown>) => {
      const full: Record<string, unknown> = { inventory_version: version++, ...row };
      return movement(a.id, sa.directInventory, Number(full["inventory_version"]), { ...full, client_key: full["client_key"] === "auto" ? `clave-${String(key++).padStart(4, "0")}` : full["client_key"] });
    };
    const adjustment = { kind: "adjustment", quantity_before: 10, difference: 1, quantity_after: 11, reason: "restock", client_key: "auto", request_hash: HASH };
    const count = { kind: "count", quantity_before: 10, difference: 0, quantity_after: 10, client_key: "auto", request_hash: HASH };
    const started = { kind: "tracking_started", quantity_after: 5 };
    const stopped = { kind: "tracking_stopped", quantity_before: 5, available_after: true };
    const changeRow = (row: Record<string, unknown>) => insertRow("inventory_availability_changes",
      { tenant_id: a.id, inventory_id: sa.variantInventory, inventory_version: version++, available_before: false, available_after: true, ...ids(), ...row });
    const cases: [string, [string, unknown[]], string][] = [
      ["ajuste válido", mov(adjustment), "ok"], ["recuento válido, también sin diferencia", mov(count), "ok"], ["inicio válido", mov(started), "ok"], ["fin válido", mov(stopped), "ok"],
      ["ajuste sin antes", mov({ ...adjustment, quantity_before: null }), "23514"], ["ajuste sin diferencia", mov({ ...adjustment, difference: null }), "23514"],
      ["ajuste sin después", mov({ ...adjustment, quantity_after: null }), "23514"], ["ajuste con antes negativo", mov({ ...adjustment, quantity_before: -1, quantity_after: 0 }), "23514"],
      ["ajuste de 0", mov({ ...adjustment, difference: 0, quantity_after: 10 }), "23514"], ["ajuste con después negativo", mov({ ...adjustment, difference: -11, quantity_after: -1 }), "23514"],
      ["ajuste con aritmética incorrecta", mov({ ...adjustment, quantity_after: 12 }), "23514"], ["ajuste con disponibilidad", mov({ ...adjustment, available_after: true }), "23514"],
      ["ajuste sin motivo", mov({ ...adjustment, reason: null }), "23514"], ["ajuste sin clave", mov({ ...adjustment, client_key: null }), "23514"],
      ["ajuste sin huella", mov({ ...adjustment, request_hash: null }), "23514"],
      ["recuento sin antes", mov({ ...count, quantity_before: null }), "23514"], ["recuento sin diferencia", mov({ ...count, difference: null }), "23514"],
      ["recuento sin después", mov({ ...count, quantity_after: null }), "23514"], ["recuento con antes negativo", mov({ ...count, quantity_before: -1, difference: 1, quantity_after: 0 }), "23514"],
      ["recuento con después negativo", mov({ ...count, quantity_before: 0, difference: -1, quantity_after: -1 }), "23514"],
      ["recuento con aritmética incorrecta", mov({ ...count, quantity_after: 11 }), "23514"], ["recuento con disponibilidad", mov({ ...count, available_after: true }), "23514"],
      ["recuento con motivo", mov({ ...count, reason: "other" }), "23514"], ["recuento sin clave", mov({ ...count, client_key: null }), "23514"],
      ["recuento sin huella", mov({ ...count, request_hash: null }), "23514"],
      ["inicio con antes", mov({ ...started, quantity_before: 5 }), "23514"], ["inicio con diferencia", mov({ ...started, difference: 1 }), "23514"],
      ["inicio sin después", mov({ ...started, quantity_after: null }), "23514"], ["inicio con después negativo", mov({ ...started, quantity_after: -1 }), "23514"],
      ["inicio con disponibilidad", mov({ ...started, available_after: true }), "23514"], ["inicio con motivo", mov({ ...started, reason: "other" }), "23514"],
      ["inicio con clave", mov({ ...started, client_key: "auto" }), "23514"], ["inicio con huella", mov({ ...started, request_hash: HASH }), "23514"],
      ["fin sin antes", mov({ ...stopped, quantity_before: null }), "23514"], ["fin con antes negativo", mov({ ...stopped, quantity_before: -1 }), "23514"],
      ["fin con diferencia", mov({ ...stopped, difference: 1 }), "23514"], ["fin con después", mov({ ...stopped, quantity_after: 1 }), "23514"],
      ["fin sin disponibilidad", mov({ ...stopped, available_after: null }), "23514"], ["fin con motivo", mov({ ...stopped, reason: "other" }), "23514"],
      ["fin con clave", mov({ ...stopped, client_key: "auto" }), "23514"], ["fin con huella", mov({ ...stopped, request_hash: HASH }), "23514"],
      ["tipo desconocido", mov({ ...started, kind: "transfer" }), "23514"], ["motivo desconocido", mov({ ...adjustment, reason: "lost" }), "23514"],
      ["movimiento en la versión 1", mov({ ...started, inventory_version: 1 }), "23514"],
      ["movimiento con versión repetida", mov({ ...started, inventory_version: 100 }), "23505"],
      ["clave corta", mov({ ...adjustment, client_key: "corta" }), "23514"], ["clave con espacios", mov({ ...adjustment, client_key: "clave con espacios" }), "23514"],
      ["huella de otra longitud", mov({ ...adjustment, request_hash: Buffer.alloc(31) }), "23514"],
      ["origen de pedido", mov({ ...started, origin_type: "order" }), "23514"], ["origen con identificador", mov({ ...started, origin_id: randomUUID() }), "23514"],
      ["actor cliente", mov({ ...started, actor_type: "customer" }), "23514"],
      ["cambio válido", changeRow({ inventory_version: 500 }), "ok"], ["cambio con valores iguales", changeRow({ available_before: true }), "23514"],
      ["cambio sin antes", changeRow({ available_before: null }), "23502"], ["cambio sin después", changeRow({ available_after: null }), "23502"],
      ["cambio en la versión 1", changeRow({ inventory_version: 1 }), "23514"], ["cambio con versión repetida", changeRow({ inventory_version: 500 }), "23505"],
      ["cambio de un cliente", changeRow({ actor_type: "customer" }), "23514"],
    ];
    const codes = await guard(cases.map(([, statement]) => statement));
    expect(cases.map(([label], i) => [label, codes[i]])).toEqual(cases.map(([label, , expected]) => [label, expected]));
  });
});

describe("B8-31 trazabilidad obligatoria", () => {
  const set = setRow;

  it("D1 y D2: alta solo simple y en la versión 1; cada cambio sube la versión exactamente en 1", async () => {
    const sa = of(a);
    const product = randomUUID();
    const withProduct = async (c: PoolClient) => { await c.query(productRow(a.id, product)[0], productRow(a.id, product)[1]); };
    const row = (extra: Record<string, unknown>) => insertRow("inventory", { tenant_id: a.id, product_id: product, product_mode: "direct", quantity_scale: 0, ...extra });
    expect(await as("postgres", [
      row({ tracking_mode: "quantified", quantity_on_hand: 1, quantity_reserved: 0 }), row({ is_available: true, version: 2 }), row({ is_available: true, quantity_on_hand: 1 }),
    ], withProduct)).toEqual(["IN001", "IN001", "IN001"]);
    expect(await guard([
      set(sa.variantInventory, "is_available = not is_available"), set(sa.directInventory, "quantity_on_hand = quantity_on_hand + 1"),
      set(sa.directInventory, "tracking_mode = 'simple', is_available = true, quantity_on_hand = null, quantity_reserved = null"),
      set(sa.variantInventory, "is_available = not is_available, version = version + 2"),
    ])).toEqual(["IN001", "IN001", "IN001", "IN001"]);
  });

  it("D3 y D4 al confirmar: registro ausente, incoherente, en la tabla equivocada o sin cambio; dos cambios correctos pasan", async () => {
    const sa = of(a);
    const before = await snapshot();
    const simple = await inventoryRow(db, sa.variantInventory);
    const quantified = await inventoryRow(db, sa.directInventory);
    const [s, sv] = [simple.is_available === true, simple.version];
    const [q, qv] = [Number(quantified.quantity_on_hand), quantified.version];
    const flip = set(sa.variantInventory, "is_available = not is_available, version = version + 1");
    const add = set(sa.directInventory, "quantity_on_hand = quantity_on_hand + 2, version = version + 1");
    const toSimple = set(sa.directInventory, "tracking_mode = 'simple', is_available = true, quantity_on_hand = null, quantity_reserved = null, version = version + 1");
    const toQuantified = set(sa.variantInventory, "tracking_mode = 'quantified', is_available = null, quantity_on_hand = 5, quantity_reserved = 0, version = version + 1");
    const adjust = (row: Record<string, unknown>) => movement(a.id, sa.directInventory, qv + 1, { kind: "adjustment", reason: "restock", client_key: newKey(), request_hash: HASH, ...row });
    const cases: [string, Statement[], string[]][] = [
      ["disponibilidad sin registro", [flip, IMMEDIATE], ["ok", "IN001"]],
      ["disponibilidad con antes y después invertidos", [flip, change(a.id, sa.variantInventory, sv + 1, !s, s), IMMEDIATE], ["ok", "ok", "IN001"]],
      // D2 admite subir la versión sin cambiar la disponibilidad: solo available_before delata este registro.
      ["versión sin cambio, con un registro de un cambio que no ocurrió", [set(sa.variantInventory, "version = version + 1"), change(a.id, sa.variantInventory, sv + 1, !s, s), IMMEDIATE], ["ok", "ok", "IN001"]],
      ["ajuste sin registro", [add, IMMEDIATE], ["ok", "IN001"]],
      ["ajuste con antes incoherente", [add, adjust({ quantity_before: q - 1, difference: 3, quantity_after: q + 2 }), IMMEDIATE], ["ok", "ok", "IN001"]],
      ["ajuste con después incoherente", [add, adjust({ quantity_before: q, difference: 3, quantity_after: q + 3 }), IMMEDIATE], ["ok", "ok", "IN001"]],
      ["ajuste registrado con otro tipo", [add, movement(a.id, sa.directInventory, qv + 1, { kind: "tracking_started", quantity_after: q + 2 }), IMMEDIATE], ["ok", "ok", "IN001"]],
      ["fin con antes incoherente", [toSimple, movement(a.id, sa.directInventory, qv + 1, { kind: "tracking_stopped", quantity_before: q + 1, available_after: true }), IMMEDIATE], ["ok", "ok", "IN001"]],
      ["fin con disponibilidad incoherente", [toSimple, movement(a.id, sa.directInventory, qv + 1, { kind: "tracking_stopped", quantity_before: q, available_after: false }), IMMEDIATE], ["ok", "ok", "IN001"]],
      ["inicio con después incoherente", [toQuantified, movement(a.id, sa.variantInventory, sv + 1, { kind: "tracking_started", quantity_after: 6 }), IMMEDIATE], ["ok", "ok", "IN001"]],
      ["disponibilidad registrada como movimiento", [flip, movement(a.id, sa.variantInventory, sv + 1, { kind: "tracking_started", quantity_after: 1 }), IMMEDIATE], ["ok", "ok", "IN001"]],
      ["ajuste registrado como disponibilidad", [add, change(a.id, sa.directInventory, qv + 1, false, true), IMMEDIATE], ["ok", "ok", "IN001"]],
      ["registro sin cambio", [movement(a.id, sa.directInventory, qv + 1, { kind: "count", quantity_before: q, difference: 0, quantity_after: q, client_key: newKey(), request_hash: HASH }), IMMEDIATE], ["ok", "IN001"]],
      ["correcto, para comparar", [add, adjust({ quantity_before: q, difference: 2, quantity_after: q + 2 }), IMMEDIATE], ["ok", "ok", "ok"]],
      ["ajuste correcto con un duplicado en los cambios de disponibilidad", [add, adjust({ quantity_before: q, difference: 2, quantity_after: q + 2 }), change(a.id, sa.directInventory, qv + 1, false, true), IMMEDIATE], ["ok", "ok", "ok", "IN001"]],
      ["dos cambios correctos en una transacción", [
        flip, change(a.id, sa.variantInventory, sv + 1, s, !s), flip, change(a.id, sa.variantInventory, sv + 2, !s, s), IMMEDIATE,
        ["select 1 / (count(*) = 2)::int from app.inventory_availability_changes where inventory_id = $1 and inventory_version > $2", [sa.variantInventory, sv]],
      ], ["ok", "ok", "ok", "ok", "ok", "ok"]],
    ];
    for (const [label, statements, expected] of cases) expect(await guard(statements), label).toEqual(expected);
    expect(await snapshot()).toEqual(before);
  });

  it("dos conexiones registran a la vez la misma versión, una en cada tabla: la segunda espera en D4 y falla al confirmar", async () => {
    const shop = await createShop(db, ["owner", "admin"]);
    const actor = at(shop.members, 1).user;
    const inventory = await inventoryOf(db, String(await asMember(db, actor, shop.id, catalog.createDirect(actor, { name: "Concurrencia" }))));
    const [x, y] = [await db.shared("postgres").connect(), await db.shared("postgres").connect()];
    try {
      for (const c of [x, y]) await c.query("begin; set local role saas_guard");
      await x.query("update app.inventory set is_available = false, version = 2 where id = $1", [inventory]);
      await x.query(...change(shop.id, inventory, 2, true, false));
      await y.query(...movement(shop.id, inventory, 2, { kind: "tracking_started", quantity_after: 1 }));
      const pid = await pidOf(y);
      const pending = outcome(y.query("commit"));
      await waitUntilBlocked(db, pid);
      expect(await outcome(x.query("commit"))).toBe("ok");
      expect(await pending).toBe("IN001");
    } finally {
      await x.query("rollback").catch(() => undefined);
      await y.query("rollback").catch(() => undefined);
      x.release();
      y.release();
    }
    expect(await db.admin("select (select count(*)::int from app.inventory_movements where inventory_id = $1) m, (select count(*)::int from app.inventory_availability_changes where inventory_id = $1) c", [inventory]))
      .toEqual([{ m: 0, c: 1 }]);
  });

  it("exclusión entre tablas: el duplicado de una versión ya registrada en la otra tabla se rechaza, también para un rol que no ve esa tabla", async () => {
    const shop = await createShop(db, ["owner", "admin"]);
    const actor = at(shop.members, 1).user;
    const go = async (call: Call) => asMember(db, actor, shop.id, call);
    const simple = await inventoryOf(db, String(await go(catalog.createDirect(actor, { name: "Exclusión simple" }))));
    const quantified = await inventoryOf(db, String(await go(catalog.createDirect(actor, { name: "Exclusión cuantificada" }))));
    await go(stock.availability(actor, simple, false, 1)); // versión 2, en los cambios de disponibilidad
    await go(stock.quantify(actor, quantified, "4", 1)); // versión 2, en los movimientos
    const before = await snapshot();
    const duplicates = { movement: movement(shop.id, simple, 2, { kind: "tracking_started", quantity_after: 1 }), change: change(shop.id, quantified, 2, true, false) };
    // La sonda escribe en una tabla, ve y bloquea el inventario, y tiene SELECT sobre la otra tabla pero ninguna política: RLS le oculta sus filas.
    const inventory = ["select, update (updated_at) on app.inventory"];
    const seesInventory = "app.inventory to b8_probe using (true) with check (true)";
    const writes = (table: string, other: string) => probe([...inventory, `select, insert on app.${table}`, `select on app.${other}`], [seesInventory, `app.${table} to b8_probe using (true) with check (true)`]);
    // Primero, que la sonda de verdad no ve el registro de la otra tabla y sí ve el inventario: 0 filas da «ok»; 1 fila, división por cero.
    expect(await as("b8_probe", [none("inventory_availability_changes", simple), one(simple)], writes("inventory_movements", "inventory_availability_changes"))).toEqual(["ok", "ok"]);
    expect(await as("b8_probe", [none("inventory_movements", quantified), one(quantified)], writes("inventory_availability_changes", "inventory_movements"))).toEqual(["ok", "ok"]);
    expect(await as("postgres", [none("inventory_availability_changes", simple), none("inventory_movements", quantified)])).toEqual(["22012", "22012"]);
    expect(await as("b8_probe", [duplicates.movement, IMMEDIATE], writes("inventory_movements", "inventory_availability_changes"))).toEqual(["ok", "IN001"]);
    expect(await as("b8_probe", [duplicates.change, IMMEDIATE], writes("inventory_availability_changes", "inventory_movements"))).toEqual(["ok", "IN001"]);
    // D3 aislado: los registros de la versión 3 ya existen, insertados por el superusuario sin disparadores, con un
    // duplicado en los movimientos que la sonda no ve. La sonda solo cambia el inventario: actúa D3, como la sonda.
    const version3 = change(shop.id, simple, 3, false, true);
    const hiddenDuplicate = movement(shop.id, simple, 3, { kind: "tracking_started", quantity_after: 1 });
    const flips = probe(["select, update (is_available, version, updated_at) on app.inventory", "select on app.inventory_availability_changes", "select on app.inventory_movements"],
      [seesInventory, "app.inventory_availability_changes to b8_probe using (true)"]);
    const flip = bump(simple, "is_available = true");
    expect(await as("b8_probe", [flip, IMMEDIATE], both(recorded(version3, hiddenDuplicate), flips))).toEqual(["ok", "IN001"]);
    expect(await as("postgres", [flip, IMMEDIATE], recorded(version3, hiddenDuplicate))).toEqual(["ok", "IN001"]);
    expect(await as("postgres", [flip, IMMEDIATE], recorded(version3))).toEqual(["ok", "ok"]);
    // saas_guard con el contexto vacío, el del comercio, el de B o uno arbitrario, y el superusuario.
    for (const [role, value] of [["saas_guard", null], ["saas_guard", shop.id], ["saas_guard", b.id], ["saas_guard", "valor arbitrario"], ["postgres", null]] as const) {
      for (const [label, duplicate] of Object.entries(duplicates)) expect(await as(role, [duplicate, IMMEDIATE], withContext(value)), `${role} ${String(value)} ${label}`).toEqual(["ok", "IN001"]);
    }
    // Al confirmar de verdad: la transacción entera se revierte.
    const c = await db.shared("postgres").connect();
    try {
      await c.query("begin; set local role saas_guard");
      await c.query(...duplicates.movement);
      expect(await outcome(c.query("commit"))).toBe("IN001");
    } finally {
      await c.query("rollback").catch(() => undefined);
      c.release();
    }
    expect(await snapshot()).toEqual(before);
    expect(await db.admin("select kind from guard.inventory_discrepancies() where tenant_id = $1", [shop.id])).toEqual([]);
    await noProbeLeft();
  });
});

describe("B8-20, B8-21, B8-23 y B8-24 permisos y auditoría en las funciones", () => {
  it("B8-20 en las funciones, sin la comprobación de la API: el operador recibe GD003 en cada acción, sin cambios", async () => {
    const sa = of(a);
    const operator = at(a.members, 2).user;
    const before = await snapshot();
    const [direct, variant] = [await inventoryRow(db, sa.directInventory), await inventoryRow(db, sa.variantInventory)];
    for (const call of [
      stock.adjust(operator, sa.directInventory, "1"), stock.count(operator, sa.directInventory, "3", direct.version),
      stock.simple(operator, sa.directInventory, true, direct.version), stock.quantify(operator, sa.variantInventory, "2", variant.version),
      stock.availability(operator, sa.variantInventory, true, variant.version),
    ]) expect(await outcome(inA(call, operator)), call.text).toBe("GD003");
    expect(await snapshot()).toEqual(before);
  });

  it("B8-21 suspender membresía, usuario o comercio después de entrar y antes de la función: GD003, sin cambios", async () => {
    const shop = await createShop(db, ["owner", "admin"]);
    const actor = at(shop.members, 1);
    const inventory = await inventoryOf(db, String(await asMember(db, actor.user, shop.id, catalog.createDirect(actor.user, { name: "Suspensión" }))));
    await asMember(db, actor.user, shop.id, stock.quantify(actor.user, inventory, "5", 1));
    const cases: [string, string, unknown[], string][] = [
      ["membresía", "update app.memberships set status = 'suspended' where id = $1", [actor.id], "update app.memberships set status = 'active' where id = $1"],
      ["usuario", "insert into app.user_states (user_id, status) values ($1, 'suspended') on conflict (user_id) do update set status = 'suspended'", [actor.user], "update app.user_states set status = 'active' where user_id = $1"],
      ["comercio", "update app.tenants set status = 'suspended' where id = $1", [shop.id], "update app.tenants set status = 'active' where id = $1"],
    ];
    for (const [label, text, values, undo] of cases) {
      const before = await snapshot();
      const c = await db.shared("saas_app").connect();
      try {
        expect(await enter(c, actor.user, shop.id)).toBe(true);
        await db.admin(text, values);
        for (const call of [stock.adjust(actor.user, inventory, "1"), stock.count(actor.user, inventory, "3", 2), stock.simple(actor.user, inventory, true, 2)]) {
          await c.query("savepoint s");
          expect(await outcome(run(c, call)), `${label} ${call.text}`).toBe("GD003");
          await c.query("rollback to savepoint s");
        }
      } finally {
        await c.query("rollback");
        c.release();
      }
      await db.admin(undo, values);
      expect(await snapshot()).toEqual(before);
    }
  });

  it("B8-23 un registro por acción, sin cantidades, con from y to en modalidad y disponibilidad", async () => {
    const shop = await createShop(db, ["owner", "admin"]);
    const actor = at(shop.members, 1).user;
    const go = async (call: Call) => asMember(db, actor, shop.id, call);
    const product = String(await go(catalog.createDirect(actor, { name: "Granel", unit: "kg", scale: 3, step: "0.001" })));
    const inventory = await inventoryOf(db, product);
    expect(await go(stock.quantify(actor, inventory, "4321.987", 1))).toBe(2);
    const adjusted = String(await go(stock.adjust(actor, inventory, "55.555")));
    const counted = String(await go(stock.count(actor, inventory, "9876.543", 3)));
    expect(await go(stock.simple(actor, inventory, true, 4))).toBe(5);
    expect(await go(stock.availability(actor, inventory, false, 5))).toBe(6);
    const movements = Object.fromEntries((await db.admin<{ v: number; id: string }>("select inventory_version v, id from app.inventory_movements where inventory_id = $1", [inventory])).map((r) => [r.v, r.id]));
    expect([movements[3], movements[4]]).toEqual([adjusted, counted]);
    const [changeRow] = await db.admin<{ id: string }>("select id from app.inventory_availability_changes where inventory_id = $1", [inventory]);
    const rows = await db.admin<{ action: string; actor_id: string; object_id: string; context: string }>(
      "select action, actor_id, object_id, context from app.audit_logs where tenant_id = $1 and object_type = 'inventory' order by number", [shop.id]);
    expect(rows.map((r) => ({ ...r, context: JSON.parse(r.context) as unknown }))).toEqual([
      ["inventory.tracking_changed", { version: 2, movement_id: movements[2], tracking_mode: { from: "simple", to: "quantified" } }],
      ["inventory.adjusted", { version: 3, movement_id: adjusted, kind: "adjustment" }],
      ["inventory.adjusted", { version: 4, movement_id: counted, kind: "count" }],
      ["inventory.tracking_changed", { version: 5, movement_id: movements[5], tracking_mode: { from: "quantified", to: "simple" } }],
      ["inventory.availability_changed", { version: 6, change_id: changeRow?.id, is_available: { from: true, to: false } }],
    ].map(([action, context]) => ({ action, actor_id: actor, object_id: inventory, context })));
    const text = JSON.stringify(await db.admin("select * from app.audit_logs where tenant_id = $1", [shop.id]));
    for (const value of ["4321.987", "55.555", "9876.543", "4377.542", "quantity"]) expect(text).not.toContain(value);
  });

  it("B8-24 si el registro de auditoría falla, ninguna acción del inventario cambia nada", async () => {
    const sa = of(a);
    const before = await snapshot();
    const simple = await inventoryRow(db, sa.variantInventory);
    const quantified = await inventoryRow(db, sa.directInventory);
    await db.admin("create function public.fail_b8() returns trigger language plpgsql as 'begin raise exception ''sin registro'' using errcode = ''ZZ001''; end'; create trigger fail_b8 before insert on app.audit_logs for each row execute function public.fail_b8()");
    try {
      for (const call of [
        catalog.createDirect(admin, { name: "Sin registro" }), catalog.createVariant(admin, sa.withVariants, "Sin registro"),
        stock.quantify(admin, sa.variantInventory, "3", simple.version), stock.availability(admin, sa.variantInventory, simple.is_available !== true, simple.version),
        stock.adjust(admin, sa.directInventory, "1"), stock.count(admin, sa.directInventory, "7", quantified.version), stock.simple(admin, sa.directInventory, true, quantified.version),
      ]) expect(await outcome(inA(call)), call.text).toBe("ZZ001");
    } finally {
      await db.admin("drop trigger fail_b8 on app.audit_logs; drop function public.fail_b8()");
    }
    expect(await snapshot()).toEqual(before);
  });
});

describe("B8-27 reconciliación", () => {
  let shop: Shop;
  let actor: string;
  /** I1: cuantificado con 15 en la versión 6; I2: simple disponible en la versión 3, con disponibilidad conocida. */
  let p2: string, i1: string, i2: string;
  const op: Record<string, string> = {};

  beforeAll(async () => {
    shop = await createShop(db, ["owner", "admin"]);
    actor = at(shop.members, 1).user;
    const go = async (call: Call) => asMember(db, actor, shop.id, call);
    i1 = await inventoryOf(db, String(await go(catalog.createDirect(actor, { name: "Uno" }))));
    p2 = String(await go(catalog.createDirect(actor, { name: "Dos" })));
    i2 = await inventoryOf(db, p2);
    await go(stock.availability(actor, i1, false, 1));
    await go(stock.availability(actor, i1, true, 2));
    await go(stock.quantify(actor, i1, "10", 3));
    await go(stock.adjust(actor, i1, "5"));
    await go(stock.count(actor, i1, "15", 5));
    await go(stock.availability(actor, i2, false, 1));
    await go(stock.availability(actor, i2, true, 2));
    for (const action of ["inventory.availability_changed", "inventory.tracking_changed", "inventory.adjusted"]) {
      op[action] = String((await db.admin<{ o: string }>("select operation_id o from app.audit_logs where object_id = $1 and action = $2 order by number limit 1", [i1, action]))[0]?.o);
    }
  });

  /** Diferencias del comercio con los cambios dados, provocados por el superusuario sin disparadores y revertidos. */
  const provoke = async (statements: Statement[]) => {
    const c = await db.shared("postgres").connect();
    try {
      await c.query("begin");
      await c.query("set local session_replication_role = replica");
      for (const s of statements) await (typeof s === "string" ? c.query(s) : c.query(s[0], s[1]));
      return (await c.query<ReturnType<typeof found>>("select inventory_id, kind, version, detail from guard.inventory_discrepancies() where tenant_id = $1", [shop.id])).rows;
    } finally {
      await c.query("rollback");
      c.release();
    }
  };
  const audited = (action: string) => ({ actor_id: actor, operation_id: op[action], request_id: randomUUID() });
  const adjustment = (version: number, before: number, difference: number, after: number) => insertRow("inventory_movements", {
    tenant_id: shop.id, inventory_id: i1, inventory_version: version, kind: "adjustment", quantity_before: before, difference, quantity_after: after, reason: "correction",
    client_key: newKey(), request_hash: HASH, ...audited("inventory.adjusted"),
  });

  it("sin diferencias, nada; cada tipo de §5.5 aparece solo, con su inventario y su versión; nada se corrige", async () => {
    const before = await snapshot();
    expect(await provoke([])).toEqual([]);
    const product = randomUUID();
    const orphan = randomUUID();
    const cases: [string, Statement[], ReturnType<typeof found>[]][] = [
      ["item_without_inventory", [productRow(shop.id, product)], [found("item_without_inventory", null, null, `product ${product}`)]],
      ["item_with_several_inventories", ["alter table app.inventory drop constraint inventory_tenant_id_product_id_key", inventoryFor(shop.id, { product: p2 })],
        [found("item_with_several_inventories", null, null, `product ${p2}`)]],
      ["inventory_without_item", [insertRow("inventory", { tenant_id: shop.id, id: orphan, variant_id: randomUUID(), quantity_scale: 0, is_available: true })], [found("inventory_without_item", orphan)]],
      ["scale_mismatch", [["update app.products set quantity_scale = 3 where id = $1", [p2]]], [found("scale_mismatch", i2)]],
      ["version_without_record", [["update app.inventory set version = 4 where id = $1", [i2]]], [found("version_without_record", i2, 4)]],
      ["record_without_change", [insertRow("inventory_movements", { tenant_id: shop.id, inventory_id: i1, inventory_version: 7, kind: "count", quantity_before: 15, difference: 0, quantity_after: 15,
        client_key: newKey(), request_hash: HASH, ...audited("inventory.adjusted") })], [found("record_without_change", i1, 7)]],
      ["duplicate_record", ["alter table app.inventory_movements drop constraint inventory_movements_tenant_id_inventory_id_inventory_versio_key",
        ["insert into app.inventory_movements (tenant_id, inventory_id, inventory_version, kind, quantity_before, difference, quantity_after, actor_id, client_key, request_hash, operation_id, request_id) select tenant_id, inventory_id, inventory_version, kind, quantity_before, difference, quantity_after, actor_id, $2, request_hash, operation_id, request_id from app.inventory_movements where inventory_id = $1 and inventory_version = 6", [i1, newKey()]]],
        [found("duplicate_record", i1, 6)]],
      ["incompatible_record", [["update app.inventory set version = 8 where id = $1", [i1]],
        insertRow("inventory_availability_changes", { tenant_id: shop.id, inventory_id: i1, inventory_version: 7, available_before: true, available_after: false, ...audited("inventory.availability_changed") }),
        insertRow("inventory_movements", { tenant_id: shop.id, inventory_id: i1, inventory_version: 8, kind: "tracking_started", quantity_after: 15, ...audited("inventory.tracking_changed") })],
        [found("incompatible_record", i1, 7, "availability")]],
      ["broken_chain", [["update app.inventory set version = 8 where id = $1", [i1]], adjustment(7, 16, 1, 17), adjustment(8, 16, -1, 15)],
        [found("broken_chain", i1, 7, "adjustment"), found("broken_chain", i1, 8, "adjustment")]],
      ["arithmetic", ["alter table app.inventory_movements drop constraint inventory_movements_adjustment", ["update app.inventory set version = 8 where id = $1", [i1]],
        adjustment(7, 15, 1, 15), adjustment(8, 15, -1, 15)], [found("arithmetic", i1, 7, "adjustment"), found("arithmetic", i1, 8, "adjustment")]],
      ["record_without_audit", [["update app.inventory set is_available = false, version = 4 where id = $1", [i2]],
        insertRow("inventory_availability_changes", { tenant_id: shop.id, inventory_id: i2, inventory_version: 4, available_before: true, available_after: false, actor_id: actor, operation_id: randomUUID(), request_id: randomUUID() })],
        [found("record_without_audit", i2, 4, "availability")]],
      ["balance_mismatch", [["update app.inventory set is_available = false where id = $1", [i2]]], [found("balance_mismatch", i2, 3)]],
      // Por construcción, la suma solo difiere si también lo hace la aritmética, la cadena o el saldo (§14).
      ["sum_mismatch", ["alter table app.inventory_movements drop constraint inventory_movements_adjustment", ["update app.inventory set quantity_on_hand = 16, version = 7 where id = $1", [i1]],
        adjustment(7, 15, 2, 16)], [found("arithmetic", i1, 7, "adjustment"), found("sum_mismatch", i1, 7)]],
      ["reserved_not_zero", ["alter table app.inventory drop constraint inventory_no_reservations", ["update app.inventory set quantity_reserved = 1 where id = $1", [i1]]], [found("reserved_not_zero", i1, 6)]],
      ["mode_shape", ["alter table app.inventory drop constraint inventory_mode_shape", ["update app.inventory set quantity_reserved = null where id = $1", [i1]]], [found("mode_shape", i1, 6)]],
      ["scale_decimals", ["alter table app.inventory drop constraint inventory_scale_decimals", ["update app.inventory set quantity_on_hand = 15.5, version = 7 where id = $1", [i1]],
        adjustment(7, 15, 0.5, 15.5)], [found("scale_decimals", i1, 7)]],
    ];
    expect(new Set(cases.map(([kind]) => kind)).size).toBe(16);
    for (const [kind, statements, expected] of cases) expect(await provoke(statements), kind).toEqual(expected);
    expect(await snapshot()).toEqual(before);
  });

  it("el comando: sin diferencias, código 0; con una, su línea y código 1; con argumentos u otra credencial, se niega", async () => {
    const script = fileURLToPath(new URL("../src/inventory-cli.ts", import.meta.url));
    const fresh = await createProduct({ fullPath: true });
    try {
      const command = async (env: Record<string, string>, ...args: string[]) => new Promise<{ code: number; output: string }>((resolve) => {
        execFile(process.execPath, [script, ...args], { env: { ...(process.env["SystemRoot"] ? { SystemRoot: process.env["SystemRoot"] } : {}), ...env } }, (error, stdout, stderr) => {
          resolve({ code: typeof error?.code === "number" ? error.code : 0, output: stdout + stderr });
        });
      });
      const other = await createShop(fresh, ["owner", "admin"]);
      const actor2 = at(other.members, 1).user;
      const inventory = await inventoryOf(fresh, String(await asMember(fresh, actor2, other.id, catalog.createDirect(actor2, { name: "Comando" }))));
      const env = { ADMIN_DATABASE_URL: fresh.url("postgres") };
      const clean = await command(env);
      expect(clean.code).toBe(0);
      expect(lines(clean.output)).toMatchObject([{ command: "reconcile", outcome: "ok", discrepancies: 0 }]);
      const c = await fresh.shared("postgres").connect();
      try {
        await c.query("begin");
        await c.query("set local session_replication_role = replica");
        await c.query("update app.inventory set version = 2 where id = $1", [inventory]);
        await c.query("commit");
      } finally {
        c.release();
      }
      const found2 = await command(env);
      expect(found2.code).toBe(1);
      expect(lines(found2.output)).toMatchObject([
        { discrepancy: { tenant_id: other.id, inventory_id: inventory, kind: "version_without_record", version: 2, detail: null } },
        { outcome: "discrepancies", discrepancies: 1 },
      ]);
      expect(await fresh.admin("select version from app.inventory where id = $1", [inventory])).toEqual([{ version: 2 }]);
      expect((await command(env, "--fix")).code).toBe(2);
      const foreign = await command({ ...env, DATABASE_URL: "x" });
      expect([foreign.code, foreign.output.includes("DATABASE_URL")]).toEqual([1, true]);
    } finally {
      await fresh.close();
    }
  });
});
