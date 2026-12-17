import { randomUUID } from "node:crypto";
import { appendFile } from "node:fs/promises";
import { trustAuthenticatedUser } from "@saas/application";
import { createDatabase, type Database } from "@saas/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { catalog, inventoryOf, inventoryRow, newKey, stock } from "./support/catalog.js";
import { createProduct, type TestDatabase } from "./support/database.js";
import { QUICK } from "./support/quick.js";
import { addPlatformAdmin, asMember, at, type Call, calls, createShop, deadlocks, newDeadlocks, inShop, type Member, ordered, outcome, outside, pidOf, waitUntilBlocked } from "./support/shop.js";

// Concurrencia y bloqueos del inventario (F1-B8 §5.1, §5.2; B8-15 a B8-19).

let db: TestDatabase;
let platformAdmin: string;
type Shop = { id: string; members: Member[] };
let a: Shop;
let owner: string, admin: string;

beforeAll(async () => {
  db = await createProduct();
  platformAdmin = await addPlatformAdmin(db);
  a = await createShop(db, ["owner", "admin"]);
  [owner, admin] = [at(a.members, 0).user, at(a.members, 1).user];
});
afterAll(async () => { await db.close(); });

const inA = async (call: Call, actor = admin) => asMember(db, actor, a.id, call);
/** Inventario nuevo de A, cuantificado con la cantidad dada. */
async function quantified(quantity: string): Promise<string> {
  const inventory = await inventoryOf(db, String(await inA(catalog.createDirect(admin, { name: `Concurrencia ${randomUUID()}` }))));
  await inA(stock.quantify(admin, inventory, quantity, 1));
  return inventory;
}
const discrepancies = async (tenant: string) => db.admin("select * from guard.inventory_discrepancies() where tenant_id = $1", [tenant]);
const movements = async (inventory: string) =>
  db.admin<{ v: number; before: string | null; diff: string | null; after: string | null }>(
    "select inventory_version v, trim_scale(quantity_before)::text before, trim_scale(difference)::text diff, trim_scale(quantity_after)::text after from app.inventory_movements where inventory_id = $1 order by 1", [inventory]);

describe("B8-15 a B8-18 ajustes concurrentes", () => {
  it("B8-15 veinte sumas y restas a la vez sobre 50: nada se pierde, cadena continua, reconciliación vacía", async () => {
    const inventory = await quantified("50");
    const differences = [3, -2, 1, -4, 5, -1, 2, -3, 4, -5, 1, -2, 3, -1, 2, -4, 5, -3, 1, -2];
    const results = await Promise.all(differences.map(async (d) => outcome(inA(stock.adjust(admin, inventory, String(d), d > 0 ? "restock" : "shrinkage")))));
    expect(results).toEqual(differences.map(() => "ok"));
    expect(await inventoryRow(db, inventory)).toMatchObject({ quantity_on_hand: String(50 + differences.reduce((x, y) => x + y, 0)), version: 22 });
    const chain = (await movements(inventory)).slice(1);
    expect(chain.map((m) => m.v)).toEqual(differences.map((_, i) => i + 3));
    for (const [i, m] of chain.entries()) expect(m.before, `versión ${String(m.v)}`).toBe(i === 0 ? "50" : chain[i - 1]?.after);
    expect(await discrepancies(a.id)).toEqual([]);
  });

  it("B8-16 diez restas de 1 a la vez sobre 5: cinco pasan, cinco GD017, queda 0", async () => {
    const inventory = await quantified("5");
    const results = await Promise.all(Array.from({ length: 10 }, async () => outcome(inA(stock.adjust(admin, inventory, "-1", "shrinkage")))));
    expect(results.toSorted()).toEqual([...Array.from({ length: 5 }, () => "GD017"), ...Array.from({ length: 5 }, () => "ok")]);
    expect(await inventoryRow(db, inventory)).toMatchObject({ quantity_on_hand: "0", version: 7 });
    expect(await movements(inventory)).toHaveLength(6);
    expect(await discrepancies(a.id)).toEqual([]);
  });

  it("B8-17 recuento con la versión leída antes de un ajuste: GD004; el ajuste no se pierde", async () => {
    const inventory = await quantified("10");
    const { version } = await inventoryRow(db, inventory);
    expect(await inA(stock.adjust(owner, inventory, "4"), owner)).toEqual(expect.any(String));
    expect(await outcome(inA(stock.count(admin, inventory, "8", version)))).toBe("GD004");
    expect(await inventoryRow(db, inventory)).toMatchObject({ quantity_on_hand: "14", version: version + 1 });
  });

  it("B8-18 la misma clave a la vez: confirmada la primera, la segunda devuelve el original; revertida, la segunda lo crea", async () => {
    const inventory = await quantified("10");
    const [x, y] = [await db.shared("saas_app").connect(), await db.shared("saas_app").connect()];
    try {
      for (const commitFirst of [true, false]) {
        const key = newKey();
        const [first] = await inShop(admin, a.id, stock.adjust(admin, inventory, "1", "restock", key))(x);
        const pid = await pidOf(y);
        const second = inShop(admin, a.id, stock.adjust(admin, inventory, "1", "restock", key))(y);
        await waitUntilBlocked(db, pid);
        await x.query(commitFirst ? "commit" : "rollback");
        const [row] = await second;
        await y.query("commit");
        if (commitFirst) expect(row?.r).toBe(first?.r);
        expect(await db.admin("select id r from app.inventory_movements where client_key = $1", [key]), String(commitFirst)).toEqual([{ r: row?.r }]);
      }
      expect(await inventoryRow(db, inventory)).toMatchObject({ quantity_on_hand: "12" });
    } finally {
      await x.query("rollback").catch(() => undefined);
      await y.query("rollback").catch(() => undefined);
      x.release();
      y.release();
    }
  });
});

describe("B8-19 ciclos de §5.1 y bloqueos reales", () => {
  // Hoy el bloqueo del comercio pone en serie todas las escrituras de un comercio y tapa este: se prueba solo.
  it("lock_inventory toma la fila con FOR NO KEY UPDATE: otra conexión no la bloquea, pero sí la referencia", async () => {
    const inventory = await quantified("1");
    const [x, y] = [await db.shared("postgres").connect(), await db.shared("postgres").connect()];
    try {
      await x.query("begin; set local role saas_guard");
      await x.query("select guard.lock_inventory($1, $2)", [a.id, inventory]);
      const lock = async (mode: string) => outcome(y.query(`select 1 from app.inventory where id = $1 for ${mode} nowait`, [inventory]));
      expect([await lock("no key update"), await lock("update"), await lock("key share")]).toEqual(["55P03", "55P03", "ok"]);
    } finally {
      await x.query("rollback");
      x.release();
      y.release();
    }
  });

  it("pares en ambos sentidos: cada uno termina o recibe un conflicto, y la espera ocurre en la fila del comercio", async () => {
    const shop = await createShop(db, ["owner", "admin"]);
    const [o, ad] = [at(shop.members, 0).user, at(shop.members, 1).user];
    const go = async (call: Call) => asMember(db, ad, shop.id, call);
    const version = async (table: string, id: string) => Number((await db.admin<{ v: number }>(`select version v from app.${table} where id = $1`, [id]))[0]?.v);
    const product = String(await go(catalog.createWithVariants(ad, "Con variantes")));
    const variant = String(await go(catalog.createVariant(ad, product, "Única", { sku: "PAR-V" })));
    const direct = String(await go(catalog.createDirect(ad, { name: "Directo", sku: "PAR-D" })));
    const [variantInventory, directInventory] = [await inventoryOf(db, variant), await inventoryOf(db, direct)];
    await go(stock.quantify(ad, variantInventory, "100", 1));
    await go(stock.quantify(ad, directInventory, "100", 1));
    // K1: ajuste frente a alta de variante, modificación del producto y cambio de SKU del mismo producto.
    const pairs: (() => Promise<[Call, Call]>)[] = [
      async () => Promise.resolve([stock.adjust(ad, variantInventory, "1"), catalog.createVariant(o, product, `Nueva ${randomUUID()}`)]),
      async () => [stock.adjust(ad, directInventory, "1"), catalog.updateDirect(o, direct, { name: `Directo ${randomUUID()}`, sku: "PAR-D" }, await version("products", direct))],
      async () => [stock.adjust(ad, directInventory, "-1", "shrinkage"), catalog.updateDirect(o, direct, { name: "Directo", sku: `PAR-${randomUUID().slice(0, 8)}` }, await version("products", direct))],
      async () => [stock.adjust(ad, variantInventory, "-1", "shrinkage"), catalog.updateVariant(o, product, variant, "Única", { sku: `PAR-${randomUUID().slice(0, 8)}` }, await version("product_variants", variant))],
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
        expect(results[0], first.text).toBe("ok");
        expect(["ok", "GD004"], second.text).toContain(results[1]);
        expect(waits, `${first.text} / ${second.text}`).toEqual(["app.tenants"]);
      }
    }
    // K4: ajuste frente a la suspensión del comercio por la plataforma, en ambos sentidos.
    for (const reversed of [false, true]) {
      const adjust = inShop(ad, shop.id, stock.adjust(ad, directInventory, "1"));
      const suspend = outside(calls.tenantState(platformAdmin, shop.id, "suspended"));
      const waits: string[] = [];
      const results = await ordered(db, reversed ? suspend : adjust, reversed ? adjust : suspend, reversed ? ["saas_platform", "saas_app"] : ["saas_app", "saas_platform"], async (pid) => {
        waits.push(...(await db.admin<{ r: string }>("select relation::regclass::text r from pg_locks where pid = $1 and locktype = 'tuple'", [pid])).map((r) => r.r));
      });
      // Suspendido antes, el ajuste ya no entra (access.enter_as_member) o lo rechaza require_role.
      expect(results).toEqual(reversed ? ["ok", expect.stringMatching(/^(GD003|DENIED)$/) as unknown] : ["ok", "ok"]);
      expect(waits).toEqual(["app.tenants"]);
      await db.admin("update app.tenants set status = 'active' where id = $1", [shop.id]);
    }
    expect(await newDeadlocks(db, before)).toBe(0);
  });

  it("carga mezclada en dos comercios, ocho conexiones, 500 operaciones por semilla: sin bloqueos mutuos y reconciliación vacía", async () => {
    const shops = await Promise.all([0, 1].map(async () => createShop(db, ["owner", "admin"])));
    const warnings: unknown[] = [];
    const database: Database = createDatabase({ connectionString: db.url("saas_app"), maxConnections: 8, applicationName: "test-b8-load", onIdleError: () => undefined, onWarning: (e) => { warnings.push(e); } });
    try {
      interface World { shop: Shop; actor: string; withVariants: string; directs: string[]; variants: string[] }
      const worlds: World[] = [];
      for (const shop of shops) {
        const actor = at(shop.members, 1).user;
        const go = async (call: Call) => asMember(db, actor, shop.id, call);
        const withVariants = String(await go(catalog.createWithVariants(actor, "Carga")));
        const directs = [String(await go(catalog.createDirect(actor, { name: "Carga 1" }))), String(await go(catalog.createDirect(actor, { name: "Carga 2" })))];
        const variants = [String(await go(catalog.createVariant(actor, withVariants, "Carga A")))];
        for (const item of [...directs, ...variants]) await go(stock.quantify(actor, await inventoryOf(db, item), "50", 1));
        worlds.push({ shop, actor, withVariants, directs, variants });
      }
      const access = (w: World) => ({ user: trustAuthenticatedUser(w.actor, { secondFactor: true, identityConfirmed: false }), tenantId: w.shop.id, requestId: randomUUID() });
      const row = async (table: string, id: string) => (await db.admin<{ version: number; status: string }>(`select version, status from app.${table} where id = $1`, [id]))[0] ?? { version: 0, status: "active" };
      /** Ajustes y recuentos, sobre un inventario cuantificado del comercio si lo hay. */
      const quantifiedOf = async (w: World, roll: number) => (await db.admin<{ id: string; version: number }>(
        "select id, version from app.inventory where tenant_id = $1 and tracking_mode = 'quantified' order by id offset floor($2::float8 * (select count(*) from app.inventory where tenant_id = $1 and tracking_mode = 'quantified')) limit 1",
        [w.shop.id, roll]))[0];
      const inv = async (item: string) => (await db.admin<{ id: string; version: number; tracking_mode: string; is_available: boolean | null }>(
        "select id, version, tracking_mode, is_available from app.inventory where product_id = $1 or variant_id = $1", [item]))[0];

      const summary: Record<string, unknown>[] = [];
      // Intensidad reducida (D-KIT-087): solo la primera semilla, con sus 500 operaciones.
      const seeds = QUICK ? [20261213] : [20261213, 8, 424242];
      for (const seedValue of seeds) {
        let state = seedValue;
        /** mulberry32: la misma semilla da las mismas operaciones. */
        const random = () => {
          state = (state + 0x6d2b79f5) | 0;
          let t = Math.imul(state ^ (state >>> 15), 1 | state);
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        const pick = <T>(list: readonly T[]): T => at(list, Math.floor(random() * list.length));
        const kinds = ["adjust", "adjust", "adjust", "count", "tracking", "availability", "createProduct", "updateProduct", "createVariant", "updateVariant", "productState", "variantState"] as const;
        const plan = Array.from({ length: 500 }, () => ({ kind: pick(kinds), world: pick(worlds), roll: random() }));
        const outcomes: Record<string, number> = {};
        const unexpected: string[] = [];
        const warningsBefore = warnings.length;
        const deadlocksBefore = await deadlocks(db);
        const execute = async ({ kind, world: w, roll }: (typeof plan)[number]) => {
          const item = roll < 0.5 ? at(w.directs, Math.floor(roll * 2 * w.directs.length)) : at(w.variants, Math.floor((roll - 0.5) * 2 * w.variants.length));
          switch (kind) {
            case "adjust": {
              const i = await quantifiedOf(w, roll) ?? await inv(item);
              const quantity = String(Math.floor(roll * 7) - 3 || 1);
              return database.inventory.adjust(access(w), { inventoryId: String(i?.id), kind: "adjustment", quantity, reason: quantity.startsWith("-") ? "shrinkage" : "restock" }, newKey());
            }
            case "count": {
              const i = await quantifiedOf(w, roll) ?? await inv(item);
              return database.inventory.adjust(access(w), { inventoryId: String(i?.id), kind: "count", quantity: String(Math.floor(roll * 20)), expectedVersion: i?.version ?? 0 }, newKey());
            }
            case "tracking": {
              const i = await inv(item);
              return database.inventory.setTracking(access(w), String(i?.id), i?.tracking_mode === "simple" ? { mode: "quantified", quantity: "10" } : { mode: "simple", isAvailable: true }, i?.version ?? 0);
            }
            case "availability": {
              const i = await inv(item);
              return database.inventory.setAvailability(access(w), String(i?.id), i?.is_available !== true, i?.version ?? 0);
            }
            case "createProduct": {
              const created = await database.catalog.createProduct(access(w), { saleMode: "direct", name: `Carga ${randomUUID()}`, unit: "unit", quantityScale: 0, quantityStep: "1", price: "100" });
              w.directs.push(created.id);
              return created;
            }
            case "updateProduct": {
              const product = pick(w.directs);
              return database.catalog.updateProduct(access(w), product, { name: `Carga ${randomUUID()}` }, (await row("products", product)).version);
            }
            case "createVariant": {
              const created = await database.catalog.createVariant(access(w), w.withVariants, { name: `Carga ${randomUUID()}`, unit: "unit", quantityScale: 0, quantityStep: "1", price: "100" });
              w.variants.push(created.id);
              return created;
            }
            case "updateVariant": {
              const variant = pick(w.variants);
              return database.catalog.updateVariant(access(w), w.withVariants, variant, { sku: `C-${randomUUID().slice(0, 12)}` }, (await row("product_variants", variant)).version);
            }
            case "productState": {
              const product = pick(w.directs);
              const current = await row("products", product);
              return database.catalog.setProductState(access(w), product, current.status === "active" ? "inactive" : "active", current.version);
            }
            case "variantState": {
              const variant = pick(w.variants);
              const current = await row("product_variants", variant);
              return database.catalog.setVariantState(access(w), w.withVariants, variant, current.status === "active" ? "inactive" : "active", current.version);
            }
          }
          return undefined;
        };
        const queue = [...plan];
        await Promise.all(Array.from({ length: 8 }, async () => {
          for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
            const result = await outcome(execute(next));
            const label = `${next.kind} ${result}`;
            outcomes[label] = (outcomes[label] ?? 0) + 1;
            if (!["ok", "stale_version", "insufficient_stock", "transition_not_allowed", "busy"].includes(result)) unexpected.push(label);
          }
        }));
        const found = await newDeadlocks(db, deadlocksBefore);
        const record = { seed: seedValue, operations: plan.length, deadlocks: found, retries: warnings.length - warningsBefore, busy: Object.entries(outcomes).filter(([k]) => k.endsWith(" busy")).reduce((n, [, v]) => n + v, 0), outcomes };
        summary.push(record);
        // Para la evidencia: B8_LOAD_LOG, si se define, recibe una línea JSON por semilla.
        const log = process.env["B8_LOAD_LOG"];
        if (log !== undefined) await appendFile(log, `${JSON.stringify(record)}\n`);
        expect(unexpected, String(seedValue)).toEqual([]);
        expect(found, String(seedValue)).toBe(0);
      }
      for (const w of worlds) expect(await discrepancies(w.shop.id), w.shop.id).toEqual([]);
      expect(summary).toHaveLength(seeds.length);
    } finally {
      await database.close();
    }
  });
});
