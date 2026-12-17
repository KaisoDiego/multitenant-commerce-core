import { randomUUID } from "node:crypto";
import { copyFile, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate } from "../src/migrator.js";
import { asRole, catalog } from "./support/catalog.js";
import { addUser, createEmpty, createProduct, migrationsDirectory, type TestDatabase } from "./support/database.js";
import {
  addPlatformAdmin, alone, approvedGrant, asMember, at, type Call, calls, createShop, deadlocks, newDeadlocks, enter, inShop, type Member, ordered, outcome, pidOf, run,
  startReader, waitUntilBlocked,
} from "./support/shop.js";

let db: TestDatabase;
let platformAdmin: string;
type Shop = { id: string; members: Member[] };
let a: Shop;
let b: Shop;
/** Owner, Admin y Operator de A; Owner y Admin de B. */
let owner: string, admin: string, operator: string, adminB: string;
/** Datos de partida de cada comercio, creados por las funciones reales. */
const seed: Record<string, { category: string; direct: string; withVariants: string; variant: string }> = {};

beforeAll(async () => {
  db = await createProduct({ fullPath: true });
  platformAdmin = await addPlatformAdmin(db);
  a = await createShop(db, ["owner", "admin", "operator"]);
  b = await createShop(db, ["owner", "admin"]);
  [owner, admin, operator] = [at(a.members, 0).user, at(a.members, 1).user, at(a.members, 2).user];
  adminB = at(b.members, 1).user;
  for (const [shop, actor] of [[a, admin], [b, adminB]] as const) {
    const category = String(await asMember(db, actor, shop.id, catalog.createCategory(actor, "Panadería")));
    const direct = String(await asMember(db, actor, shop.id, catalog.createDirect(actor, { category, sku: "PAN-1" })));
    const withVariants = String(await asMember(db, actor, shop.id, catalog.createWithVariants(actor, "Polera", category)));
    const variant = String(await asMember(db, actor, shop.id, catalog.createVariant(actor, withVariants, "Talla M", { sku: "POL-M" })));
    seed[shop.id] = { category, direct, withVariants, variant };
  }
});
afterAll(async () => { await db.close(); });

const of = (shop: Shop) => seed[shop.id] ?? (() => { throw new Error("sin datos"); })();
const inA = async (call: Call, actor = admin) => asMember(db, actor, a.id, call);
const guard = async (statements: (string | [string, unknown[]])[], prepare?: (c: PoolClient) => Promise<void>) => asRole(db.shared("postgres"), "saas_guard", statements, prepare);
/** Código y detalle de un error de PostgreSQL. */
const failure = async (work: Promise<unknown>) => work.then(() => ({ code: "ok", detail: undefined }), (e: unknown) => ({
  code: e instanceof Error && "code" in e && typeof e.code === "string" ? e.code : "error",
  detail: e instanceof Error && "detail" in e && typeof e.detail === "string" ? e.detail : undefined,
}));
const version = async (table: string, id: string) => Number((await db.admin<{ v: number }>(`select version v from app.${table} where id = $1`, [id]))[0]?.v);
/** Todo el catálogo y la auditoría, para comprobar que nada cambió. */
const snapshot = async () => db.admin(`select
  (select jsonb_agg(t order by t.id) from app.tenants t) tenants, (select jsonb_agg(c order by c.id) from app.categories c) categories,
  (select jsonb_agg(p order by p.id) from app.products p) products, (select jsonb_agg(v order by v.id) from app.product_variants v) variants,
  (select jsonb_agg(s order by s.id) from app.catalog_skus s) skus, (select count(*) from app.audit_logs) audit, (select jsonb_agg(c order by c.code) from app.currencies c) currencies`);

// Filas de cada tabla, completas, para escribir como saas_guard sin pasar por las funciones.
const productRow = (tenant: string, o: { category?: string | null; mode?: string; unit?: string | null; scale?: number | null; step?: string | null; price?: string | null; currency?: string; minor?: number; name?: string } = {}): [string, unknown[]] => [
  "insert into app.products (tenant_id, id, category_id, name, sale_mode, unit, quantity_scale, quantity_step, price, currency, currency_minor_units) values ($1, gen_random_uuid(), $2, $3, $4, $5, $6, $7, $8, $9, $10)",
  [tenant, o.category ?? null, o.name ?? "Producto directo", o.mode ?? "direct", o.unit === undefined ? "unit" : o.unit, o.scale === undefined ? 0 : o.scale,
    o.step === undefined ? "1" : o.step, o.price === undefined ? "100" : o.price, o.currency ?? "CLP", o.minor ?? 0],
];
const variantRow = (tenant: string, product: string, name = "Variante", price = "100", currency = "CLP", minor = 0): [string, unknown[]] => [
  "insert into app.product_variants (tenant_id, id, product_id, name, unit, quantity_scale, quantity_step, price, currency, currency_minor_units) values ($1, gen_random_uuid(), $2, $3, 'unit', 0, 1, $4, $5, $6)",
  [tenant, product, name, price, currency, minor],
];
const skuRow = (tenant: string, sku: string, product: string | null, mode: string | null, variant: string | null): [string, unknown[]] => [
  "insert into app.catalog_skus (tenant_id, id, sku, product_id, product_mode, variant_id) values ($1, gen_random_uuid(), $2, $3, $4, $5)", [tenant, sku, product, mode, variant],
];
const categoryRow = (tenant: string, name: string): [string, unknown[]] => ["insert into app.categories (tenant_id, id, name) values ($1, gen_random_uuid(), $2)", [tenant, name]];
const XTS = async (c: PoolClient) => { await c.query("insert into app.currencies (code, minor_units) values ('XTS', 2)"); };

describe("B7-01 esquema: disparadores e índices del catálogo", () => {
  it("los disparadores del catálogo existen, están activos y son los únicos; con F1-B8, escala fija e inventario obligatorio", async () => {
    expect(await db.admin("select tgrelid::regclass::text t, tgname, tgenabled from pg_trigger where not tgisinternal and tgrelid = any($1::regclass[]) order by 1, 2",
      [["app.tenants", "app.categories", "app.products", "app.product_variants", "app.catalog_skus", "app.currencies"]]))
      .toEqual([
        { t: "app.product_variants", tgname: "product_variants_scale_fixed", tgenabled: "O" }, { t: "app.product_variants", tgname: "require_inventory", tgenabled: "O" },
        { t: "app.products", tgname: "products_sale_mode_fixed", tgenabled: "O" }, { t: "app.products", tgname: "products_scale_fixed", tgenabled: "O" },
        { t: "app.products", tgname: "require_inventory", tgenabled: "O" }, { t: "app.tenants", tgname: "tenants_currency_fixed", tgenabled: "O" },
      ]);
  });

  it("los índices del catálogo son los revisados", async () => {
    expect((await db.admin<{ i: string }>("select tablename || ' ' || indexname i from pg_indexes where schemaname = 'app' and tablename = any($1) order by 1",
      [["categories", "products", "product_variants", "catalog_skus", "currencies"]])).map((r) => r.i)).toEqual([
      "catalog_skus catalog_skus_pkey", "catalog_skus catalog_skus_tenant_id_product_id_key", "catalog_skus catalog_skus_tenant_id_sku_key_key", "catalog_skus catalog_skus_tenant_id_variant_id_key",
      "categories categories_name_key", "categories categories_pkey",
      "currencies currencies_code_minor_units_key", "currencies currencies_pkey",
      "product_variants product_variants_id_scale_key", "product_variants product_variants_name_key", "product_variants product_variants_pkey",
      "products products_category_idx", "products products_id_scale_key", "products products_name_idx", "products products_pkey", "products products_tenant_id_id_sale_mode_key",
    ]);
  });
});

describe("B7-02 y B7-03 RLS", () => {
  const TABLES = ["categories", "products", "product_variants", "catalog_skus"];

  it("B7-02 saas_app solo ve su comercio, sin contexto nada, y no escribe", async () => {
    const c = await db.shared("saas_app").connect();
    try {
      expect(await enter(c, admin, a.id)).toBe(true);
      for (const t of TABLES) {
        const { rows } = await c.query<{ tenant_id: string }>(`select distinct tenant_id from app.${t}`);
        expect(rows.map((r) => r.tenant_id), t).toEqual([a.id]);
      }
      await c.query("rollback");
      for (const t of TABLES) expect((await c.query(`select 1 from app.${t}`)).rowCount, t).toBe(0);
      expect(await outcome(c.query("select 1 from app.currencies"))).toBe("42501");
      await enter(c, admin, a.id);
      for (const text of [
        "insert into app.categories (tenant_id, name) values (app.current_tenant(), 'x')", "update app.categories set name = 'x'", "delete from app.categories",
        "update app.products set price = 0", "delete from app.products", "update app.product_variants set price = 0", "delete from app.catalog_skus",
        "update app.catalog_skus set sku = 'X'", "update app.tenants set is_public = true",
      ]) {
        await c.query("savepoint s");
        expect(await outcome(c.query(text)), text).toBe("42501");
        await c.query("rollback to savepoint s");
      }
      await c.query("rollback");
    } finally {
      c.release();
    }
  });

  it("B7-03 FORCE alcanza al dueño: no ve filas y RLS rechaza su INSERT (no es una prueba frente a un superusuario)", async () => {
    const counts = TABLES.map((t) => `do $$ begin if exists (select 1 from app.${t}) then raise exception 've filas' using errcode = 'ZZ002'; end if; end $$`);
    expect(await asRole(db.shared("postgres"), "saas_owner", [...counts, categoryRow(a.id, "Del dueño")])).toEqual([...TABLES.map(() => "ok"), "42501"]);
    expect(await db.admin("select 1 from app.categories where name = 'Del dueño'")).toEqual([]);
  });
});

describe("B7-04 y B7-05 relaciones y modalidades, escribiendo como saas_guard", () => {
  it("B7-04 ninguna relación cruza comercios", async () => {
    const sb = of(b);
    const before = await snapshot();
    expect(await guard([
      productRow(a.id, { category: sb.category }),
      variantRow(a.id, sb.withVariants),
      skuRow(a.id, "CRUZADO-1", sb.direct, "direct", null),
      skuRow(a.id, "CRUZADO-2", null, null, sb.variant),
      productRow(a.id, { currency: "XTS", minor: 2 }), // moneda que existe, pero no es la del comercio
    ], XTS)).toEqual(["23503", "23503", "23503", "23503", "23503"]);
    expect(await snapshot()).toEqual(before);
  });

  it("B7-05 modalidades excluyentes", async () => {
    const sa = of(a);
    expect(await guard([
      variantRow(a.id, sa.direct),
      productRow(a.id, { price: null }),
      productRow(a.id, { unit: null }),
      productRow(a.id, { mode: "variants", unit: null, scale: null, step: null, price: "100" }),
      productRow(a.id, { mode: "variants", unit: null, scale: null, step: null, price: null }),
    ])).toEqual(["23503", "23514", "23514", "23514", "ok"]);
  });
});

/** Rol de sonda, solo dentro de una transacción revertida: con permiso para cambiar la columna y una política propia. */
const probe = (column: string, table: string) => async (c: PoolClient) => {
  await c.query("create role b7_probe nologin");
  await c.query("grant usage on schema app to b7_probe");
  await c.query(`grant select, insert, update (${column}) on app.${table} to b7_probe`);
  await c.query(`create policy b7_probe on app.${table} to b7_probe using (true) with check (true)`);
};

describe("B7-06 y B7-07 la modalidad de venta no cambia", () => {

  it("B7-06 saas_guard no tiene permiso; con permiso, el disparador lo impide; también con ON CONFLICT", async () => {
    const sa = of(a);
    const before = await snapshot();
    const attempts: [string, unknown[]][] = [
      ["update app.products set sale_mode = 'variants' where id = $1", [sa.direct]],
      ["update app.products set sale_mode = 'direct' where id = $1", [sa.withVariants]],
      ["insert into app.products (tenant_id, id, name, sale_mode, currency, currency_minor_units) select tenant_id, id, name, sale_mode, currency, currency_minor_units from app.products where id = $1 on conflict (tenant_id, id) do update set sale_mode = 'direct'", [sa.withVariants]],
    ];
    expect(await guard(attempts)).toEqual(["42501", "42501", "42501"]);
    expect(await asRole(db.shared("postgres"), "b7_probe", attempts, probe("sale_mode", "products"))).toEqual(["GD007", "GD007", "GD007"]);
    // El superusuario solo comprueba que el disparador se ejecuta.
    expect(await asRole(db.shared("postgres"), "postgres", [attempts[0] ?? ["", []]])).toEqual(["GD007"]);
    expect(await snapshot()).toEqual(before);
    expect(await db.admin("select 1 from pg_roles where rolname = 'b7_probe'")).toEqual([]);
    expect(await db.admin("select 1 from pg_policies where policyname = 'b7_probe'")).toEqual([]);
  });

  it("B7-07 update_product rechaza otra modalidad en ambos sentidos, sin cambiar ni auditar; con la misma, pasa", async () => {
    const sa = of(a);
    const before = await snapshot();
    expect(await outcome(inA(catalog.updateDirect(admin, sa.direct, { name: "Otro" }, await version("products", sa.direct), randomUUID(), "variants")))).toBe("GD007");
    expect(await outcome(inA(catalog.updateWithVariants(admin, sa.withVariants, "Otra", await version("products", sa.withVariants), randomUUID(), "direct")))).toBe("GD007");
    expect(await snapshot()).toEqual(before);
    const product = String(await inA(catalog.createDirect(admin, { name: "Para renombrar" })));
    expect(await inA(catalog.updateDirect(admin, product, { name: "Renombrado" }, 1))).toBe(2);
  });
});

describe("B7-08, B7-09, B7-11, B7-12 y B7-13 moneda y precio", () => {
  it("B7-08 los decimales del precio son los de la moneda del comercio", async () => {
    expect(await guard([
      productRow(a.id, { price: "100.25" }), productRow(a.id, { price: "100" }), productRow(a.id, { price: "-1" }),
      productRow(a.id, { minor: 2 }), productRow(a.id, { currency: "XTS", minor: 2 }),
      variantRow(a.id, of(a).withVariants, "Decimales", "100.5"),
    ], XTS)).toEqual(["23514", "ok", "23514", "23503", "23503", "23514"]);
  });

  it("B7-09 una moneda con decimales se admite sin rediseño, y todo queda igual al revertir", async () => {
    const before = await snapshot();
    const tenant = randomUUID();
    expect(await guard([productRow(tenant, { price: "100.25", currency: "XTS", minor: 2 }), productRow(tenant, { price: "100.255", currency: "XTS", minor: 2 })], async (c) => {
      await XTS(c);
      await c.query("insert into app.tenants (id, name, slug, status, timezone, currency) values ($1::uuid, 'Con XTS', 'xts-' || $1::text, 'active', 'UTC', 'XTS')", [tenant]);
    })).toEqual(["ok", "23514"]);
    expect(await snapshot()).toEqual(before);
  });

  it("B7-11 la moneda del comercio no cambia; con productos, además, lo impide la foránea", async () => {
    const before = await snapshot();
    const change: [string, unknown[]] = ["update app.tenants set currency = 'XTS' where id = $1", [a.id]];
    expect(await guard([change], XTS)).toEqual(["42501"]);
    const withProbe = async (c: PoolClient) => {
      await XTS(c);
      await probe("currency", "tenants")(c);
    };
    expect(await asRole(db.shared("postgres"), "b7_probe", [change], withProbe)).toEqual(["GD007"]);
    // Sin el disparador (solo en esta transacción revertida), la foránea de los precios lo impide.
    expect(await asRole(db.shared("postgres"), "b7_probe", [change], async (c) => {
      await withProbe(c);
      await c.query("alter table app.tenants disable trigger tenants_currency_fixed");
    })).toEqual(["23503"]);
    expect(await snapshot()).toEqual(before);
    expect(await db.admin("select tgenabled from pg_trigger where tgname = 'tenants_currency_fixed'")).toEqual([{ tgenabled: "O" }]);
  });

  it("B7-13 los comercios nuevos solo con monedas listadas", async () => {
    const owner2 = await addUser(db);
    const [bad, good] = [`c-${randomUUID()}`, `c-${randomUUID()}`];
    const audit = async () => Number((await db.admin<{ n: string }>("select count(*) n from app.audit_logs"))[0]?.n);
    const before = await audit();
    const xyz = calls.createTenant(platformAdmin, bad, owner2);
    expect(await outcome(alone(db, { ...xyz, text: xyz.text.replace("'CLP'", "'XYZ'") }, "saas_platform"))).toBe("GD010");
    expect(await db.admin("select 1 from app.tenants where slug = $1", [bad])).toEqual([]);
    expect(await audit()).toBe(before);
    expect(await outcome(alone(db, calls.createTenant(platformAdmin, good, owner2), "saas_platform"))).toBe("ok");
    expect(await db.admin("select currency from app.tenants where slug = $1", [good])).toEqual([{ currency: "CLP" }]);
  });
});

describe("B7-12 migración de la moneda del comercio", () => {
  let fresh: TestDatabase;
  beforeAll(async () => { fresh = await createEmpty(); });
  afterAll(async () => { await fresh.close(); });

  it("con un comercio en USD falla, se revierte entera y los datos no cambian; con todos en CLP se aplica", async () => {
    const directory = await mkdtemp(join(tmpdir(), "saas-b7-"));
    const files = (await readdir(migrationsDirectory)).filter((f) => f.endsWith(".sql")).toSorted();
    const currencyFile = files.indexOf("0007_tenant_currency.sql"); // las posteriores no intervienen
    expect(currencyFile).toBeGreaterThan(0);
    for (const f of files.slice(0, currencyFile)) await copyFile(join(migrationsDirectory, f), join(directory, f));
    const migrateFresh = async () => migrate({ connectionString: fresh.url("saas_migrator"), directory, lockTimeoutMs: 5_000 });
    expect((await migrateFresh()).outcome).toBe("applied");

    const [clp, usd] = [randomUUID(), randomUUID()];
    for (const [id, currency] of [[clp, "CLP"], [usd, "USD"]]) {
      await fresh.admin("insert into app.tenants (id, name, slug, status, timezone, currency) values ($1::uuid, 'Comercio', 's-' || $1::text, 'active', 'UTC', $2)", [id, currency]);
    }
    expect(await outcome(fresh.admin("insert into app.tenants (id, name, slug, status, timezone, currency) values (gen_random_uuid(), 'Nula', 'nula', 'active', 'UTC', null)"))).toBe("23502");
    const state = async () => ({
      tenants: await fresh.admin("select * from app.tenants order by id"),
      constraints: await fresh.admin("select conname from pg_constraint where conrelid = 'app.tenants'::regclass order by 1"),
      applied: await fresh.admin("select name from public.migration_checksum order by 1"),
      policies: await fresh.admin("select tablename, policyname from pg_policies order by 1, 2"),
    });
    const before = await state();
    await copyFile(join(migrationsDirectory, "0007_tenant_currency.sql"), join(directory, "0007_tenant_currency.sql"));
    const failed = await migrateFresh();
    expect(failed.outcome).toBe("reverted");
    expect(await state()).toEqual(before);

    await fresh.admin("delete from app.tenants where id = $1", [usd]);
    const applied = await migrateFresh();
    expect([applied.outcome, applied.problems]).toEqual(["applied", []]);
    expect(await fresh.admin("select conname from pg_constraint where conname = 'tenants_currency_fkey'")).toEqual([{ conname: "tenants_currency_fkey" }]);
  });
});

describe("B7-14 a B7-17 SKU, nombres y cantidades", () => {
  it("B7-14 las filas de SKU siempre están completas", async () => {
    const sa = of(a);
    const product = String(await inA(catalog.createDirect(admin, { name: "Sin SKU" })));
    expect(await guard([
      skuRow(a.id, "AMBOS", product, "direct", sa.variant),
      skuRow(a.id, "NINGUNO", null, null, null),
      skuRow(a.id, "SIN-MODO", product, null, null),
      skuRow(a.id, "OTRO-MODO", product, "variants", null),
      skuRow(a.id, "CON-VARIANTES", sa.withVariants, "direct", null),
      skuRow(a.id, "con espacio", product, "direct", null),
      ["insert into app.catalog_skus (tenant_id, sku, sku_key, product_id, product_mode) values ($1, 'CLAVE', 'OTRA', $2, 'direct')", [a.id, product]],
      ["update app.catalog_skus set product_mode = null where tenant_id = $1", [a.id]],
      skuRow(a.id, "VALIDO-1", product, "direct", null),
    ])).toEqual(["23514", "23514", "23514", "23514", "23503", "23514", "428C9", "42501", "ok"]);
  });

  it("B7-15 SKU único por comercio sin distinguir mayúsculas, compartido entre productos y variantes", async () => {
    const sa = of(a);
    const used = "sku-unico-1";
    const first = String(await inA(catalog.createDirect(admin, { name: "Con SKU", sku: used })));
    for (const call of [
      catalog.createDirect(admin, { sku: used.toUpperCase() }), catalog.createVariant(admin, sa.withVariants, "Otra talla", { sku: "Sku-Unico-1" }),
      catalog.updateVariant(admin, sa.withVariants, sa.variant, "Talla M", { sku: "SKU-unico-1" }, await version("product_variants", sa.variant)),
    ]) expect(await failure(inA(call))).toEqual({ code: "GD016", detail: "sku" });
    expect(await outcome(asMember(db, adminB, b.id, catalog.createDirect(adminB, { sku: used })))).toBe("ok");
    // Desactivado sigue ocupado; quitado queda libre.
    expect(await inA(catalog.productState(admin, first, "inactive", 1))).toBe(2);
    expect((await failure(inA(catalog.createDirect(admin, { sku: used })))).code).toBe("GD016");
    expect(await inA(catalog.updateDirect(admin, first, { name: "Con SKU", sku: null }, 2))).toBe(3);
    expect(await outcome(inA(catalog.createDirect(admin, { sku: used })))).toBe("ok");
    expect((await failure(inA(catalog.createDirect(admin, { sku: "con espacio" })))).code).toBe("GD010");
  });

  it("B7-16 nombres normalizados y únicos en la base", async () => {
    const sa = of(a);
    const other = String(await inA(catalog.createWithVariants(admin, "Chaqueta")));
    expect(await guard([
      categoryRow(a.id, " Bebidas"), categoryRow(a.id, "Bebidas  frías"), categoryRow(a.id, "Bebidas"), categoryRow(a.id, "bebidas"), categoryRow(b.id, "Bebidas"),
      variantRow(a.id, sa.withVariants, "Talla L"), variantRow(a.id, sa.withVariants, "talla l"), variantRow(a.id, other, "Talla L"),
      productRow(a.id, { name: "Repetido" }), productRow(a.id, { name: "Repetido" }), productRow(a.id, { name: "Con  dos espacios" }),
    ])).toEqual(["23514", "23514", "ok", "23505", "ok", "ok", "23505", "ok", "ok", "ok", "23514"]);
    // Las funciones normalizan antes de escribir y traducen el índice único.
    const category = String(await inA(catalog.createCategory(admin, "  Lácteos   y   huevos ")));
    expect(await db.admin("select name from app.categories where id = $1", [category])).toEqual([{ name: "Lácteos y huevos" }]);
    expect(await failure(inA(catalog.createCategory(admin, "LÁCTEOS Y HUEVOS")))).toEqual({ code: "GD016", detail: "name" });
    expect(await outcome(asMember(db, adminB, b.id, catalog.createCategory(adminB, "Lácteos y huevos")))).toBe("ok");
  });

  it("B7-17 valores de cantidad", async () => {
    for (const s of [{ scale: 4 }, { scale: -1 }, { scale: 1, step: "0.25" }, { step: "0" }, { unit: "docena" }, { price: "-1" }, { price: "100.5" }]) {
      expect(await outcome(inA(catalog.createDirect(admin, s))), JSON.stringify(s)).toBe("GD010");
      expect(await outcome(inA(catalog.createVariant(admin, of(a).withVariants, `V ${randomUUID()}`, s))), JSON.stringify(s)).toBe("GD010");
    }
    expect(await outcome(inA(catalog.createDirect(admin, { unit: "kg", scale: 3, step: "0.250", price: "4990" })))).toBe("ok");
  });
});

describe("B7-18 y B7-19 en las funciones, sin la comprobación previa de la API", () => {
  it("variante bajo otro producto, y categoría, producto o variante de otro comercio: GD006, sin cambios", async () => {
    const [sa, sb] = [of(a), of(b)];
    const other = String(await inA(catalog.createWithVariants(admin, "Otro producto")));
    const own = String(await inA(catalog.createDirect(admin, { name: "Para mover" })));
    const vv = await version("product_variants", sa.variant);
    const before = await snapshot();
    for (const call of [
      catalog.updateVariant(admin, other, sa.variant, "Movida", { sku: "POL-M" }, vv), catalog.variantState(admin, other, sa.variant, "inactive", vv),
      catalog.updateVariant(admin, sb.withVariants, sb.variant, "Ajena", {}, 1), catalog.variantState(admin, sb.withVariants, sb.variant, "inactive", 1),
      catalog.createVariant(admin, sb.withVariants, "Ajena"), catalog.createDirect(admin, { category: sb.category }),
      catalog.updateDirect(admin, own, { name: "Para mover", category: sb.category }, 1),
      catalog.updateDirect(admin, sb.direct, { name: "Ajeno" }, 1), catalog.productState(admin, sb.direct, "inactive", 1), catalog.publication(admin, sb.direct, true, 1),
      catalog.updateCategory(admin, sb.category, "Ajena", 1), catalog.categoryState(admin, sb.category, "inactive", 1),
    ]) expect(await outcome(inA(call)), call.text).toBe("GD006");
    expect(await snapshot()).toEqual(before);
  });
});

describe("B7-20, B7-21 y B7-29 permisos y suspensión en las funciones", () => {
  it("Operator no escribe ni publica; la plataforma no tiene permiso; con la membresía suspendida no entra", async () => {
    const sa = of(a);
    const before = await snapshot();
    for (const call of [
      catalog.createCategory(operator, "Del operador"), catalog.categoryState(operator, sa.category, "inactive"), catalog.createDirect(operator),
      catalog.publication(operator, sa.direct, true, await version("products", sa.direct)), catalog.createVariant(operator, sa.withVariants, "Talla XS"),
      catalog.visibility(operator, true, await version("tenants", a.id)),
    ]) expect(await outcome(inA(call, operator)), call.text).toBe("GD003");
    expect(await outcome(alone(db, catalog.createCategory(platformAdmin, "Plataforma"), "saas_platform"))).toBe("42501");
    expect(await outcome(alone(db, catalog.visibility(platformAdmin, true), "saas_platform"))).toBe("42501");
    const suspended = at(a.members, 1);
    await db.admin("update app.memberships set status = 'suspended' where id = $1", [suspended.id]);
    expect(await outcome(inA(catalog.createCategory(admin, "Suspendido")))).toBe("DENIED");
    await db.admin("update app.memberships set status = 'active' where id = $1", [suspended.id]);
    expect(await snapshot()).toEqual(before);
  });

  it("B7-21 suspender membresía, usuario o comercio después de entrar y antes de la función: GD003, sin cambios", async () => {
    const shop = await createShop(db, ["owner", "admin"]);
    const actor = at(shop.members, 1);
    const cases: [string, string, unknown[]][] = [
      ["membresía", "update app.memberships set status = 'suspended' where id = $1", [actor.id]],
      ["usuario", "insert into app.user_states (user_id, status) values ($1, 'suspended') on conflict (user_id) do update set status = 'suspended'", [actor.user]],
      ["comercio", "update app.tenants set status = 'suspended' where id = $1", [shop.id]],
    ];
    const undo = ["update app.memberships set status = 'active' where id = $1", "update app.user_states set status = 'active' where user_id = $1", "update app.tenants set status = 'active' where id = $1"];
    for (const [i, [label, text, values]] of cases.entries()) {
      const before = await snapshot();
      const c = await db.shared("saas_app").connect();
      try {
        expect(await enter(c, actor.user, shop.id)).toBe(true);
        await db.admin(text, values);
        expect(await outcome(run(c, catalog.createCategory(actor.user, `Categoría ${label}`))), label).toBe("GD003");
      } finally {
        await c.query("rollback");
        c.release();
      }
      await db.admin(undo[i] ?? "", values);
      expect(await snapshot()).toEqual(before);
    }
  });

  it("B7-29 visibilidad: Owner y Admin cambian y auditan; anticuada GD004; mismo valor sin cambio ni registro", async () => {
    const v = await version("tenants", a.id);
    expect(await inA(catalog.visibility(owner, true, v), owner)).toBe(v + 1);
    expect(await outcome(inA(catalog.visibility(admin, false, v)))).toBe("GD004");
    const audit = async () => db.admin("select actor_id, object_type, object_id, context from app.audit_logs where tenant_id = $1 and action = 'tenant.visibility_changed' order by number", [a.id]);
    const count = (await audit()).length;
    expect(await inA(catalog.visibility(admin, true, v + 1))).toBe(v + 1);
    expect(await audit()).toHaveLength(count);
    expect(await inA(catalog.visibility(admin, false, v + 1))).toBe(v + 2);
    expect(await db.admin("select is_public from app.tenants where id = $1", [a.id])).toEqual([{ is_public: false }]);
    expect((await audit()).slice(-2).map((r) => ({ ...r, context: JSON.parse(String(r.context)) as unknown }))).toEqual([
      { actor_id: owner, object_type: "tenant", object_id: a.id, context: { version: v + 1, is_public: { from: false, to: true } } },
      { actor_id: admin, object_type: "tenant", object_id: a.id, context: { version: v + 2, is_public: { from: true, to: false } } },
    ]);
  });
});

describe("B7-22 a B7-26 concurrencia", () => {
  it("B7-22 dos cambios con la misma versión: el segundo, GD004, sin sobrescribir", async () => {
    const sa = of(a);
    const category = String(await inA(catalog.createCategory(admin, "Versión")));
    const v = { p: await version("products", sa.direct), v: await version("product_variants", sa.variant) };
    for (const [first, second] of [
      [catalog.updateCategory(admin, category, "Versión A", 1), catalog.updateCategory(owner, category, "Versión B", 1)],
      [catalog.updateDirect(admin, sa.direct, { name: "Pan A", category: sa.category, sku: "PAN-1" }, v.p), catalog.updateDirect(owner, sa.direct, { name: "Pan B", category: sa.category, sku: "PAN-1" }, v.p)],
      [catalog.updateVariant(admin, sa.withVariants, sa.variant, "Talla A", { sku: "POL-M" }, v.v), catalog.updateVariant(owner, sa.withVariants, sa.variant, "Talla B", { sku: "POL-M" }, v.v)],
    ] as const) {
      const actors = [String(first.values[0]), String(second.values[0])];
      expect(await ordered(db, inShop(at(actors, 0), a.id, first), inShop(at(actors, 1), a.id, second))).toEqual(["ok", "GD004"]);
    }
    expect(await db.admin("select name from app.categories where id = $1", [category])).toEqual([{ name: "Versión A" }]);
    expect(await db.admin("select name from app.products where id = $1", [sa.direct])).toEqual([{ name: "Pan A" }]);
    expect(await db.admin("select name from app.product_variants where id = $1", [sa.variant])).toEqual([{ name: "Talla A" }]);
  });

  it("B7-23 dos altas con el mismo SKU a la vez: una pasa, la otra GD016, nada a medias", async () => {
    const before = Number((await db.admin<{ n: string }>("select count(*) n from app.products where tenant_id = $1", [a.id]))[0]?.n);
    expect(await ordered(db, inShop(admin, a.id, catalog.createDirect(admin, { sku: "A-LA-VEZ" })), inShop(owner, a.id, catalog.createDirect(owner, { sku: "a-la-vez" }))))
      .toEqual(["ok", "GD016"]);
    expect(Number((await db.admin<{ n: string }>("select count(*) n from app.products where tenant_id = $1", [a.id]))[0]?.n)).toBe(before + 1);
  });

  it("B7-24 la misma operación dos veces a la vez: confirmada, un registro; revertida, la segunda la crea", async () => {
    const operation = randomUUID();
    const call = catalog.createCategory(admin, "Misma operación", operation);
    const [x, y] = [await db.shared("saas_app").connect(), await db.shared("saas_app").connect()];
    try {
      const first = await inShop(admin, a.id, call)(x);
      const pid = await pidOf(y);
      const second = inShop(admin, a.id, call)(y);
      await waitUntilBlocked(db, pid);
      await x.query("commit");
      expect(await second).toEqual(first);
      await y.query("commit");
      expect(await db.admin("select count(*)::int n from app.categories where name = 'Misma operación'")).toEqual([{ n: 1 }]);
      expect(await db.admin("select count(*)::int n from app.audit_logs where operation_id = $1", [operation])).toEqual([{ n: 1 }]);

      const again = catalog.createCategory(admin, "Revertida", randomUUID());
      await inShop(admin, a.id, again)(x);
      const pending = inShop(admin, a.id, again)(y);
      await waitUntilBlocked(db, pid);
      await x.query("rollback");
      const [row] = await pending;
      await y.query("commit");
      expect(await db.admin("select id r from app.categories where name = 'Revertida'")).toEqual([{ r: row?.r }]);
      expect(await db.admin("select count(*)::int n from app.audit_logs where operation_id = $1", [again.values[4]])).toEqual([{ n: 1 }]);
    } finally {
      await x.query("rollback").catch(() => undefined);
      await y.query("rollback").catch(() => undefined);
      x.release();
      y.release();
    }
  });

  it("B7-26 pares en ambos sentidos: sin bloqueos mutuos, y la espera ocurre en la fila del comercio", async () => {
    const shop = await createShop(db, ["owner", "admin"]);
    const [o, ad] = [at(shop.members, 0).user, at(shop.members, 1).user];
    const inShop2 = async (call: Call) => asMember(db, ad, shop.id, call);
    const category = String(await inShop2(catalog.createCategory(ad, "Orden")));
    const product = String(await inShop2(catalog.createWithVariants(ad, "Orden", category)));
    const variant = String(await inShop2(catalog.createVariant(ad, product, "Única", { sku: "ORD-V" })));
    const direct = String(await inShop2(catalog.createDirect(ad, { name: "Directo", sku: "ORD-D" })));
    const pairs: (() => Promise<[Call, Call]>)[] = [
      async () => [catalog.updateCategory(ad, category, `Orden ${randomUUID()}`, await version("categories", category)), catalog.createDirect(o, { category, name: "En la categoría" })],
      async () => [catalog.updateWithVariants(ad, product, `Orden ${randomUUID()}`, await version("products", product)), catalog.createVariant(o, product, `Nueva ${randomUUID()}`)],
      async () => [catalog.updateDirect(ad, direct, { name: "Directo", sku: `ORD-${String(Date.now())}` }, await version("products", direct)),
        catalog.updateVariant(o, product, variant, `Única ${randomUUID()}`, { sku: "ORD-V" }, await version("product_variants", variant))],
      async () => [catalog.visibility(ad, true, await version("tenants", shop.id)), calls.update(o, `Nombre ${randomUUID()}`, await version("tenants", shop.id))],
    ];
    const before = await deadlocks(db);
    for (const pair of pairs) {
      for (const reversed of [false, true]) {
        const [p, q] = await pair();
        const [first, second] = reversed ? [q, p] : [p, q];
        const waits: string[] = [];
        const results = await ordered(db, inShop(String(first.values[0]), shop.id, first), inShop(String(second.values[0]), shop.id, second), undefined, async (pid) => {
          waits.push(...(await db.admin<{ r: string }>("select relation::regclass::text r from pg_locks where pid = $1 and locktype = 'tuple'", [pid])).map((r) => r.r));
        });
        expect(results[0]).toBe("ok");
        expect(["ok", "GD004"]).toContain(results[1]);
        expect(waits).toEqual(["app.tenants"]);
      }
    }
    expect(await newDeadlocks(db, before)).toBe(0);
  });
});

describe("B7-27 y B7-28 auditoría", () => {
  it("B7-27 un registro por acción, con los campos cambiados y sin ningún valor comercial", async () => {
    const shop = await createShop(db, ["owner", "admin"]);
    const actor = at(shop.members, 1).user;
    const go = async (call: Call) => asMember(db, actor, shop.id, call);
    const secret = { category: "Categoria-Reconocible", name: "Nombre-Reconocible", description: "Descripcion-Reconocible", price: "987654", sku: "SKU-RECONOCIBLE", variant: "Variante-Reconocible", order: 4321 };
    const category = String(await go(catalog.createCategory(actor, secret.category)));
    expect(await go({ ...catalog.updateCategory(actor, category, `${secret.category}-2`, 1, randomUUID(), secret.description) })).toBe(2);
    expect(await go(catalog.categoryState(actor, category, "inactive", 2))).toBe(3);
    const product = String(await go(catalog.createDirect(actor, { category, name: secret.name, description: secret.description, price: secret.price, sku: secret.sku })));
    expect(await go(catalog.updateDirect(actor, product, { category, name: `${secret.name}-2`, description: secret.description, price: "876543", sku: `${secret.sku}-2` }, 1))).toBe(2);
    expect(await go(catalog.productState(actor, product, "inactive", 2))).toBe(3);
    expect(await go(catalog.publication(actor, product, true, 3))).toBe(4);
    const withVariants = String(await go(catalog.createWithVariants(actor, `${secret.name}-3`)));
    const variant = String(await go(catalog.createVariant(actor, withVariants, secret.variant, { price: secret.price, sku: `${secret.sku}-3` })));
    expect(await go(catalog.updateVariant(actor, withVariants, variant, `${secret.variant}-2`, { price: "765432", sku: `${secret.sku}-4` }, 1))).toBe(2);
    expect(await go(catalog.variantState(actor, withVariants, variant, "inactive", 2))).toBe(3);
    expect(await go(catalog.visibility(actor, true, 1))).toBe(2);

    const rows = await db.admin<{ action: string; object_type: string; object_id: string; actor_id: string; operation: boolean; request: boolean; context: string }>(
      "select action, object_type, object_id, actor_id, operation_id is not null operation, request_id is not null request, context from app.audit_logs where tenant_id = $1 and actor_id is not null order by number",
      [shop.id]);
    expect(rows.map((r) => ({ ...r, context: JSON.parse(r.context) as unknown }))).toEqual([
      ["category.created", "category", category, { version: 1 }],
      ["category.updated", "category", category, { version: 2, changed: ["description", "name"] }],
      ["category.state_changed", "category", category, { version: 3, status: { from: "active", to: "inactive" } }],
      ["product.created", "product", product, { version: 1 }],
      ["product.updated", "product", product, { version: 2, changed: ["name", "price", "sku"] }],
      ["product.state_changed", "product", product, { version: 3, status: { from: "active", to: "inactive" } }],
      ["product.publication_changed", "product", product, { version: 4, is_published: { from: false, to: true } }],
      ["product.created", "product", withVariants, { version: 1 }],
      ["variant.created", "variant", variant, { version: 1, product_id: withVariants }],
      ["variant.updated", "variant", variant, { version: 2, product_id: withVariants, changed: ["name", "price", "sku"] }],
      ["variant.state_changed", "variant", variant, { version: 3, product_id: withVariants, status: { from: "active", to: "inactive" } }],
      ["tenant.visibility_changed", "tenant", shop.id, { version: 2, is_public: { from: false, to: true } }],
    ].map(([action, object_type, object_id, context]) => ({ action, object_type, object_id, actor_id: actor, operation: true, request: true, context })));
    const text = JSON.stringify(await db.admin("select * from app.audit_logs where tenant_id = $1", [shop.id]));
    for (const value of [secret.category, secret.name, secret.description, secret.price, "876543", "765432", secret.sku, secret.variant, "Reconocible"]) expect(text).not.toContain(value);
  });

  it("B7-28 si el registro falla, ninguna acción del catálogo cambia nada", async () => {
    const sa = of(a);
    const before = await snapshot();
    await db.admin("create function public.fail_b7() returns trigger language plpgsql as 'begin raise exception ''sin registro'' using errcode = ''ZZ001''; end'; create trigger fail_b7 before insert on app.audit_logs for each row execute function public.fail_b7()");
    try {
      const vp = await version("products", sa.direct);
      const vw = await version("products", sa.withVariants);
      const vv = await version("product_variants", sa.variant);
      for (const call of [
        catalog.createCategory(admin, "Sin registro"), catalog.updateCategory(admin, sa.category, "Sin registro", await version("categories", sa.category)),
        catalog.categoryState(admin, sa.category, "inactive", await version("categories", sa.category)),
        catalog.createDirect(admin, { sku: "SIN-REGISTRO" }), catalog.updateDirect(admin, sa.direct, { name: "Sin registro" }, vp),
        catalog.productState(admin, sa.direct, "inactive", vp), catalog.publication(admin, sa.direct, true, vp),
        catalog.createWithVariants(admin, "Sin registro"), catalog.updateWithVariants(admin, sa.withVariants, "Sin registro", vw),
        catalog.createVariant(admin, sa.withVariants, "Sin registro"), catalog.updateVariant(admin, sa.withVariants, sa.variant, "Sin registro", { sku: "POL-M" }, vv),
        catalog.variantState(admin, sa.withVariants, sa.variant, "inactive", vv), catalog.visibility(admin, true, await version("tenants", a.id)),
      ]) expect(await outcome(inA(call)), call.text).toBe("ZZ001");
    } finally {
      await db.admin("drop trigger fail_b7 on app.audit_logs; drop function public.fail_b7()");
    }
    expect(await snapshot()).toEqual(before);
  });
});

describe("B7-33 soporte y plataforma no leen el catálogo", () => {
  it("ni con una autorización activa de cada grupo", async () => {
    const TABLES = ["categories", "products", "product_variants", "catalog_skus", "currencies"];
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
