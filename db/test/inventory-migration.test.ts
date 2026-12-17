import { randomUUID } from "node:crypto";
import { copyFile, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseDataMigration } from "../src/data-migration-file.js";
import { migrate } from "../src/migrator.js";
import { createEmpty, installReviewedFunctions, migrationsDirectory, type TestDatabase } from "./support/database.js";

// Relleno del inventario (F1-B8 §3.5; B8-25) y contrato de `@insert` (§3.5.1; B8-26), con el migrador real.

const PRODUCTS = "0009_inventory_products.sql";
const VARIANTS = "0010_inventory_variants.sql";
const read = async (name: string) => readFile(join(migrationsDirectory, name), "utf8");
const real = async () => (await readdir(migrationsDirectory)).filter((f) => f.endsWith(".sql")).toSorted();

/** Carpeta con las migraciones reales hasta `last`, incluida, y los archivos añadidos. */
async function directory(last: string, extra: Record<string, string> = {}): Promise<string> {
  const target = await mkdtemp(join(tmpdir(), "saas-b8-"));
  const files = await real();
  for (const f of files.slice(0, files.indexOf(last) + 1)) await copyFile(join(migrationsDirectory, f), join(target, f));
  for (const [name, content] of Object.entries(extra)) await writeFile(join(target, name), content);
  return target;
}
const run = async (db: TestDatabase, dir: string) => migrate({ connectionString: db.url("saas_migrator"), directory: dir, lockTimeoutMs: 5_000 });

/** Dos comercios, uno suspendido, con productos directos de distinta escala, uno con variantes y sus variantes; antes de 0008. */
async function seed(db: TestDatabase, withItems = true): Promise<{ tenants: string[]; items: Record<string, { tenant: string; scale: number }> }> {
  const tenants = [randomUUID(), randomUUID()].toSorted();
  const items: Record<string, { tenant: string; scale: number }> = {};
  for (const [i, tenant] of tenants.entries()) {
    await db.admin("insert into app.tenants (id, name, slug, status, timezone, currency) values ($1::uuid, 'Comercio', 's-' || $1::text, $2, 'UTC', 'CLP')", [tenant, i === 0 ? "active" : "suspended"]);
    if (!withItems) continue;
    for (const scale of [0, 3]) {
      const id = randomUUID();
      await db.admin("insert into app.products (tenant_id, id, name, sale_mode, unit, quantity_scale, quantity_step, price, currency, currency_minor_units) values ($1, $2, $3, 'direct', 'kg', $4, 1, 100, 'CLP', 0)",
        [tenant, id, `Directo ${id}`, scale]);
      items[id] = { tenant, scale };
    }
    const product = randomUUID();
    await db.admin("insert into app.products (tenant_id, id, name, sale_mode, currency, currency_minor_units) values ($1, $2, 'Con variantes', 'variants', 'CLP', 0)", [tenant, product]);
    for (const scale of [0, 2]) {
      const id = randomUUID();
      await db.admin("insert into app.product_variants (tenant_id, id, product_id, name, unit, quantity_scale, quantity_step, price, currency, currency_minor_units) values ($1, $2, $3, $4, 'l', $5, 1, 100, 'CLP', 0)",
        [tenant, id, product, `Variante ${id}`, scale]);
      items[id] = { tenant, scale };
    }
  }
  return { tenants, items };
}
const temporaryPolicies = async (db: TestDatabase) => db.admin("select tablename, policyname from pg_policies where policyname like 'datamig%'");
const inventories = async (db: TestDatabase) =>
  db.admin<{ tenant_id: string; item: string; quantity_scale: number; tracking_mode: string; is_available: boolean; version: number }>(
    "select tenant_id, coalesce(product_id, variant_id) item, quantity_scale, tracking_mode, is_available, version from app.inventory order by 2");

describe("B8-25 relleno de los elementos existentes", () => {
  let db: TestDatabase;
  let empty: TestDatabase;
  beforeAll(async () => { [db, empty] = [await createEmpty(), await createEmpty()]; });
  afterAll(async () => { await Promise.all([db.close(), empty.close()]); });

  it("un inventario simple y disponible por elemento vendible, en cada comercio, también el suspendido; con evidencia por comercio", async () => {
    expect((await run(db, await directory("0007_tenant_currency.sql"))).outcome).toBe("applied");
    const { tenants, items } = await seed(db);
    const report = await run(db, migrationsDirectory);
    expect([report.outcome, report.problems]).toEqual(["applied", []]);
    expect(report.evidence?.["0009_inventory_products"]?.inserts).toEqual(tenants.map((tenantId) => ({ tenantId, expected: 2, inserted: 2, destinationBefore: 0, destinationAfter: 2 })));
    expect(report.evidence?.["0010_inventory_variants"]?.inserts).toEqual(tenants.map((tenantId) => ({ tenantId, expected: 2, inserted: 2, destinationBefore: 2, destinationAfter: 4 })));
    expect(await inventories(db)).toEqual(Object.entries(items).toSorted(([x], [y]) => (x < y ? -1 : 1)).map(([item, { tenant, scale }]) => ({
      tenant_id: tenant, item, quantity_scale: scale, tracking_mode: "simple", is_available: true, version: 1,
    })));
    expect(await temporaryPolicies(db)).toEqual([]);
    // La confirmación ya ejecutó todo disparador diferido; la reconciliación lo confirma desde fuera.
    await installReviewedFunctions(db);
    expect(await db.admin("select * from guard.inventory_discrepancies()")).toEqual([]);
  });

  it("comercios sin elementos: cero esperadas y cero insertadas en cada uno", async () => {
    expect((await run(empty, await directory("0007_tenant_currency.sql"))).outcome).toBe("applied");
    const { tenants } = await seed(empty, false);
    const report = await run(empty, migrationsDirectory);
    expect([report.outcome, report.problems]).toEqual(["applied", []]);
    for (const file of ["0009_inventory_products", "0010_inventory_variants"]) {
      expect(report.evidence?.[file]?.inserts, file).toEqual(tenants.map((tenantId) => ({ tenantId, expected: 0, inserted: 0, destinationBefore: 0, destinationAfter: 0 })));
    }
    expect(await temporaryPolicies(empty)).toEqual([]);
  });
});

describe("B8-26 contrato de @insert", () => {
  it("solo los dos archivos reales se aceptan; los mal formados se rechazan antes de ejecutar", async () => {
    const [products, variants] = [await read(PRODUCTS), await read(VARIANTS)];
    expect(parseDataMigration(PRODUCTS, products)).toEqual({ foreignKeys: [], insert: {
      table: "app.inventory", source: "app.products", pending: "s.sale_mode = 'direct'", match: "product_id",
      columns: [["id", "gen_random_uuid()"], ["product_id", "s.id"], ["product_mode", "s.sale_mode"], ["quantity_scale", "s.quantity_scale"], ["is_available", "true"]].map(([column, expression]) => ({ column, expression })),
    } });
    expect(parseDataMigration(VARIANTS, variants)).toEqual({ foreignKeys: [], insert: {
      table: "app.inventory", source: "app.product_variants", pending: "true", match: "variant_id",
      columns: [["id", "gen_random_uuid()"], ["variant_id", "s.id"], ["quantity_scale", "s.quantity_scale"], ["is_available", "true"]].map(([column, expression]) => ({ column, expression })),
    } });
    const swap = (from: string, to: string) => {
      expect(products, from).toContain(from);
      return products.replace(from, to);
    };
    const cases: [string, string, string][] = [
      ["otro destino", swap("-- @insert app.inventory", "-- @insert app.products"), "@insert solo admite"],
      ["origen fuera de la lista", swap("-- @source app.products", "-- @source app.categories"), "@source no admitida"],
      ["columna fuera de la lista", swap("-- is_available = true", "-- is_available = true\n-- tracking_mode = 'simple'"), "no está entre"],
      ["columna repetida", swap("-- is_available = true", "-- is_available = true\n-- is_available = false"), "repetida"],
      ["tenant_id declarado", swap("-- is_available = true", "-- is_available = true\n-- tenant_id = s.tenant_id"), "no está entre"],
      ["falta una columna", swap("-- is_available = true\n", ""), "faltan is_available"],
      ["sin @source", swap("-- @source app.products\n", ""), "van juntos"],
      ["sin @pending", swap("-- @pending\n-- s.sale_mode = 'direct'\n", ""), "van juntos"],
      ["sin @columns", products.replace(/-- @columns\n(-- .*\n)*?(?=-- @match)/, ""), "van juntos"],
      ["sin @match", swap("-- @match\n-- product_id = s.id\n", ""), "van juntos"],
      ["dos orígenes", `${products}-- @source app.product_variants\n`, "@source repetida"],
      ["con @update", `${products}-- @update\n`, "no se combina"],
      ["con @table", `${products}-- @table app.inventory\n`, "no se combina"],
      ["con @foreign-key", `${products}-- @foreign-key app.inventory x (product_id) references app.products (id)\n`, "no se combina"],
      ["expresión con punto y coma", swap("-- is_available = true", "-- is_available = true; drop table app.tenants"), "@columns no válida"],
      ["expresión con otra tabla", swap("-- product_id = s.id\n-- product_mode", "-- product_id = x.id\n-- product_mode"), "@columns no válida"],
      ["expresión con una función", swap("-- is_available = true", "-- is_available = public.algo()"), "@columns no válida"],
      ["@pending con punto y coma", swap("-- s.sale_mode = 'direct'", "-- s.sale_mode = 'direct'; delete from app.inventory"), "@pending"],
      ["@pending con subconsulta", swap("-- s.sale_mode = 'direct'", "-- s.id in (select id from app.products)"), "@pending"],
      ["@pending con comentario", swap("-- s.sale_mode = 'direct'", "-- s.sale_mode = 'direct' /* x */"), "@pending"],
      ["SQL sin comentar", swap("-- s.sale_mode = 'direct'", "s.sale_mode = 'direct'"), "no puede haber SQL"],
      ["@match de otra columna", swap("-- @match\n-- product_id = s.id", "-- @match\n-- variant_id = s.id"), "@match debe ser"],
      ["@insert sin destino", swap("-- @insert app.inventory", "-- @insert"), "mal formada"],
    ];
    for (const [label, text, reason] of cases) expect(() => parseDataMigration("f.sql", text), label).toThrow(reason);
  });

  describe("al ejecutar", () => {
    let db: TestDatabase;
    beforeAll(async () => {
      db = await createEmpty();
      expect((await run(db, await directory("0007_tenant_currency.sql"))).outcome).toBe("applied");
      await seed(db);
      expect((await run(db, await directory("0008_inventory.sql"))).outcome).toBe("applied");
    });
    afterAll(async () => { await db.close(); });
    const state = async () => ({
      inventory: await db.admin("select * from app.inventory order by id"), policies: await db.admin("select tablename, policyname from pg_policies order by 1, 2"),
      applied: await db.admin("select name from public.migration_checksum order by 1"),
    });
    const reverted = async (content: string, reason: string) => {
      const before = await state();
      const report = await run(db, await directory("0008_inventory.sql", { "0009_prueba.sql": content }));
      expect(report).toMatchObject({ outcome: "reverted", error: { message: expect.stringContaining(reason) as unknown } });
      expect(await state()).toEqual(before);
      expect(await temporaryPolicies(db)).toEqual([]);
    };

    it("una columna de origen inexistente: se rechaza antes de escribir", async () => {
      await reverted((await read(PRODUCTS)).replace("-- quantity_scale = s.quantity_scale", "-- quantity_scale = s.no_existe"), "no tiene la columna no_existe");
    });

    it("insertadas distintas de esperadas, provocado con un disparador de prueba: se revierte entera", async () => {
      await db.admin(`create function public.b8_skip() returns trigger language plpgsql as $$
        begin if NEW.quantity_scale = 3 then return null; end if; return NEW; end $$;
        create trigger b8_skip before insert on app.inventory for each row execute function public.b8_skip()`);
      try {
        await reverted(await read(PRODUCTS), "se esperaban 2 filas nuevas y se insertaron 1");
      } finally {
        await db.admin("drop trigger b8_skip on app.inventory; drop function public.b8_skip()");
      }
    });

    it("@pending que intenta mirar otro comercio: dentro del comercio en curso no ve nada de los demás (T4) y la diferencia revierte", async () => {
      // Con todo visible (fase 2), cada producto tiene productos de otro comercio: se espera 0. Si en la fase 3 la función
      // viera otro comercio, insertaría 0 y la migración se aplicaría; como no ve ninguno, inserta y se revierte.
      await db.admin("create function public.b8_others(t uuid) returns bigint language sql stable as 'select count(*) from app.products where tenant_id <> t'");
      try {
        await reverted((await read(PRODUCTS)).replace("-- s.sale_mode = 'direct'", "-- s.sale_mode = 'direct' and public.b8_others(s.tenant_id) = 0"), "se esperaban 0 filas nuevas y se insertaron 2");
      } finally {
        await db.admin("drop function public.b8_others(uuid)");
      }
    });

    it("los archivos reales se aplican; repetidos con otro nombre, cero insertadas", async () => {
      const first = await run(db, migrationsDirectory);
      expect([first.outcome, first.problems]).toEqual(["applied", []]);
      const count = (await db.admin("select count(*)::int n from app.inventory"))[0];
      const files = await real();
      const again = await run(db, await directory(files.at(-1) ?? "", { "9998_otra_vez.sql": await read(PRODUCTS), "9999_otra_vez.sql": await read(VARIANTS) }));
      expect([again.outcome, again.problems]).toEqual(["applied", []]);
      for (const file of ["9998_otra_vez", "9999_otra_vez"]) {
        expect(again.evidence?.[file]?.inserts, file).toHaveLength(2);
        for (const t of again.evidence?.[file]?.inserts ?? []) expect([file, t.expected, t.inserted]).toEqual([file, 0, 0]);
      }
      expect((await db.admin("select count(*)::int n from app.inventory"))[0]).toEqual(count);
      expect(await temporaryPolicies(db)).toEqual([]);
    });
  });
});
