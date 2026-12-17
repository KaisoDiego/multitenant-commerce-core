import { randomUUID } from "node:crypto";
import { AdjustmentResponseSchema, InventoryListResponseSchema, InventorySchema, MovementListResponseSchema } from "@saas/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProduct, type TestDatabase } from "../../../../db/test/support/database.js";
import { type Answer, type Api, Browser, ownerWithShop, type Person, person, type Role, startApi } from "./support.js";

// Inventario por la API (F1-B8 §8): B8-10 a B8-14, B8-20, B8-22, B8-28 y el PATCH con otra escala (B8-05, opción C).

let db: TestDatabase;
let api: Api;
beforeAll(async () => { db = await createProduct(); api = startApi(db); });
afterAll(async () => { await api.close(); await db.close(); });

const url = (shop: string, rest = "") => `/api/v1/tenants/${shop}${rest}`;
const seen = (r: Answer) => [r.status, r.code];
const join = async (shop: string, user: string, role: Role) =>
  db.admin("insert into app.memberships (tenant_id, user_id, role, status) values ($1, $2, $3, 'active')", [shop, user, role]);
const ifMatch = (version: number | undefined) => ({ "if-match": `"${String(version ?? 0)}"` });
const key = () => ({ "idempotency-key": `k-${randomUUID()}` });
const idOf = (body: unknown): string => {
  if (typeof body === "object" && body !== null && "id" in body && typeof body.id === "string") return body.id;
  throw new Error("respuesta sin id");
};
const DIRECT = { sale_mode: "direct", unit: "unit", quantity_scale: 0, quantity_step: "1", price: "1990" };
const VARIANT = { unit: "unit", quantity_scale: 0, quantity_step: "1", price: "2990" };
const inventoryOf = async (item: string) => String((await db.admin<{ id: string }>("select id from app.inventory where product_id = $1 or variant_id = $1", [item]))[0]?.id);
const versionOf = async (inventory: string) => (await db.admin<{ version: number }>("select version from app.inventory where id = $1", [inventory]))[0]?.version;
/** Inventario, registros y auditoría del comercio, para comprobar que nada cambió. */
const stateOf = async (shop: string) => db.admin(`select
  (select jsonb_agg(i order by i.id) from app.inventory i where i.tenant_id = $1) i, (select jsonb_agg(m order by m.id) from app.inventory_movements m where m.tenant_id = $1) m,
  (select jsonb_agg(c order by c.id) from app.inventory_availability_changes c where c.tenant_id = $1) c,
  (select count(*) from app.audit_logs l where l.tenant_id = $1 and l.action <> 'access.denied') a`, [shop]);

/** Comercio con Owner, Admin y Operator; un producto directo y una variante creados por la ruta. */
async function inventoryShop() {
  const owner = await ownerWithShop(db, api, false);
  const [admin, operator] = [await person(db, api), await person(db, api)];
  await join(owner.shop, admin.a.id, "admin");
  await join(owner.shop, operator.a.id, "operator");
  const post = async (rest: string, body: object) => {
    const r = await admin.b.send("POST", url(owner.shop, rest), body);
    expect(r.status, r.text).toBe(201);
    return idOf(r.body);
  };
  const direct = await post("/products", { ...DIRECT, name: "Pan" });
  const withVariants = await post("/products", { sale_mode: "variants", name: "Polera" });
  const variant = await post(`/products/${withVariants}/variants`, { ...VARIANT, name: "Talla M" });
  const bulk = await post("/products", { ...DIRECT, name: "Harina", unit: "kg", quantity_scale: 3, quantity_step: "0.001" });
  return {
    owner, admin, operator, shop: owner.shop, direct, withVariants, variant, bulk,
    directInventory: await inventoryOf(direct), variantInventory: await inventoryOf(variant), bulkInventory: await inventoryOf(bulk),
  };
}
type Shop = Awaited<ReturnType<typeof inventoryShop>>;
const quantify = async (s: Shop, inventory: string, quantity: string, by: Pick<Person, "b"> = s.admin) =>
  by.b.send("POST", url(s.shop, `/inventory/${inventory}/tracking`), { mode: "quantified", quantity }, ifMatch(await versionOf(inventory)));
const adjust = async (s: Shop, inventory: string, quantity: string, headers: Record<string, string> = key(), by: Pick<Person, "b"> = s.admin) =>
  by.b.send("POST", url(s.shop, "/inventory/adjustments"), { inventory_id: inventory, kind: "adjustment", quantity, reason: quantity.startsWith("-") ? "shrinkage" : "restock" }, headers);

describe("B8-10 a B8-14 por la ruta", () => {
  let s: Shop;
  beforeAll(async () => { s = await inventoryShop(); });

  it("B8-10 el alta crea el inventario simple y disponible del producto directo y de la variante; el producto con variantes no tiene", async () => {
    const r = await s.operator.b.send("GET", url(s.shop, "/inventory"));
    expect(r.status, r.text).toBe(200);
    const list = InventoryListResponseSchema.parse(r.body).inventory;
    expect(list.map((i) => [i.product_id, i.variant_id, i.tracking_mode, i.is_available, i.version]).toSorted(byText)).toEqual([
      [s.bulk, null, "simple", true, 1], [s.direct, null, "simple", true, 1], [s.withVariants, s.variant, "simple", true, 1],
    ].toSorted(byText));
    expect(await db.admin("select 1 from app.inventory where product_id = $1", [s.withVariants])).toEqual([]);
  });

  it("B8-11 modalidad: a cuantificado con 10, repetido 409, anticuada 409, decimales no admitidos 400, y vuelta a simple", async () => {
    const before = await versionOf(s.directInventory);
    const r = await quantify(s, s.directInventory, "10");
    expect(r.status, r.text).toBe(200);
    expect(InventorySchema.parse(r.body)).toMatchObject({ tracking_mode: "quantified", quantity_on_hand: "10", quantity_available: "10", is_available: null, version: (before ?? 0) + 1 });
    expect(r.headers["etag"]).toBe(`"${String((before ?? 0) + 1)}"`);
    expect(seen(await quantify(s, s.directInventory, "10"))).toEqual([409, "transition_not_allowed"]);
    expect(seen(await s.admin.b.send("POST", url(s.shop, `/inventory/${s.directInventory}/tracking`), { mode: "simple", is_available: true }, ifMatch(before)))).toEqual([409, "stale_version"]);
    expect(seen(await quantify(s, s.variantInventory, "1.5"))).toEqual([400, "invalid_value"]);
    expect(seen(await s.admin.b.send("POST", url(s.shop, `/inventory/${s.directInventory}/tracking`), { mode: "simple", is_available: true }))).toEqual([400, expect.any(String)]);
    const stopped = await s.admin.b.send("POST", url(s.shop, `/inventory/${s.variantInventory}/tracking`), { mode: "quantified", quantity: "4" }, ifMatch(await versionOf(s.variantInventory)));
    expect(stopped.status).toBe(200);
    const back = await s.admin.b.send("POST", url(s.shop, `/inventory/${s.variantInventory}/tracking`), { mode: "simple", is_available: false }, ifMatch(await versionOf(s.variantInventory)));
    expect(InventorySchema.parse(back.body)).toMatchObject({ tracking_mode: "simple", is_available: false, quantity_on_hand: null });
    const moves = await s.admin.b.send("GET", url(s.shop, `/inventory/movements?inventory_id=${s.variantInventory}`));
    // Sin depender del orden: la lista va por created_at, y el reloj de la máquina virtual de Docker retrocede (A-08, D-KIT-058).
    expect(MovementListResponseSchema.parse(moves.body).movements.map((m) => [m.kind, m.quantity_before, m.quantity_after, m.available_after])
      .toSorted((x, y) => String(x[0]).localeCompare(String(y[0])))).toEqual([
      ["tracking_started", null, "4", null], ["tracking_stopped", "4", null, false],
    ]);
  });

  it("B8-12 ajustes y recuentos: antes, diferencia y después; exceso 409 sin cambios; simple 409; anticuada 409; sin cambio, diferencia 0", async () => {
    const inventory = s.bulkInventory;
    expect((await quantify(s, inventory, "2.5")).status).toBe(200);
    const plus = await adjust(s, inventory, "5");
    expect(plus.status, plus.text).toBe(201);
    expect(AdjustmentResponseSchema.parse(plus.body).movement).toMatchObject({ kind: "adjustment", quantity_before: "2.500", difference: "5.000", quantity_after: "7.500", reason: "restock" });
    const minus = AdjustmentResponseSchema.parse((await adjust(s, inventory, "-3")).body);
    expect([minus.movement.quantity_after, minus.inventory.quantity_on_hand]).toEqual(["4.500", "4.500"]);
    const before = await stateOf(s.shop);
    expect(seen(await adjust(s, inventory, "-4.501"))).toEqual([409, "insufficient_stock"]);
    expect(seen(await adjust(s, s.variantInventory, "1"))).toEqual([409, "transition_not_allowed"]);
    expect(await stateOf(s.shop)).toEqual(before);
    const version = await versionOf(inventory);
    const count = (quantity: string, expected: number | undefined) =>
      s.admin.b.send("POST", url(s.shop, "/inventory/adjustments"), { inventory_id: inventory, kind: "count", quantity, expected_version: expected ?? 0 }, key());
    expect(seen(await count("3", (version ?? 0) - 1))).toEqual([409, "stale_version"]);
    const counted = AdjustmentResponseSchema.parse((await count("3", version)).body).movement;
    expect(counted).toMatchObject({ kind: "count", quantity_before: "4.500", difference: "-1.500", quantity_after: "3.000", reason: null });
    const same = AdjustmentResponseSchema.parse((await count("3", await versionOf(inventory))).body).movement;
    expect(same).toMatchObject({ kind: "count", quantity_before: "3.000", difference: "0.000", quantity_after: "3.000" });
  });

  it("B8-13 disponibilidad simple: cambia con registro y auditoría, sin movimiento; mismo valor sin registro; cuantificado 409", async () => {
    const product = idOf((await s.admin.b.send("POST", url(s.shop, "/products"), { ...DIRECT, name: `Disponible ${randomUUID()}` })).body);
    const inventory = await inventoryOf(product);
    const records = async () => db.admin("select (select count(*)::int from app.inventory_availability_changes where inventory_id = $1) c, (select count(*)::int from app.inventory_movements where inventory_id = $1) m, (select count(*)::int from app.audit_logs where object_id = $1) a", [inventory]);
    const send = async (value: boolean) => s.admin.b.send("POST", url(s.shop, `/inventory/${inventory}/availability`), { is_available: value }, ifMatch(await versionOf(inventory)));
    const r = await send(false);
    expect(InventorySchema.parse(r.body)).toMatchObject({ is_available: false, version: 2 });
    expect(await records()).toEqual([{ c: 1, m: 0, a: 1 }]);
    expect(InventorySchema.parse((await send(false)).body)).toMatchObject({ is_available: false, version: 2 });
    expect(await records()).toEqual([{ c: 1, m: 0, a: 1 }]);
    expect(seen(await send(true))).toEqual([200, undefined]);
    expect((await quantify(s, inventory, "1")).status).toBe(200);
    expect(seen(await send(true))).toEqual([409, "transition_not_allowed"]);
  });

  it("B8-14 idempotencia: misma clave y contenido, mismo movimiento; otra cantidad 409; sin cabecera 400; otro actor, otra operación", async () => {
    const inventory = await inventoryOf(idOf((await s.admin.b.send("POST", url(s.shop, "/products"), { ...DIRECT, name: `Clave ${randomUUID()}` })).body));
    expect((await quantify(s, inventory, "10")).status).toBe(200);
    const headers = key();
    const first = await adjust(s, inventory, "2", headers);
    const again = await adjust(s, inventory, "2.000", headers);
    expect([first.status, again.status]).toEqual([201, 200]);
    expect(AdjustmentResponseSchema.parse(again.body).movement.id).toBe(AdjustmentResponseSchema.parse(first.body).movement.id);
    expect(seen(await adjust(s, inventory, "3", headers))).toEqual([409, "idempotency_key_reused"]);
    expect(seen(await adjust(s, inventory, "2", {}))).toEqual([400, "idempotency_key_required"]);
    expect(seen(await adjust(s, inventory, "2", { "idempotency-key": "corta" }))).toEqual([400, "idempotency_key_required"]);
    const other = await adjust(s, inventory, "2", headers, s.owner);
    expect(other.status).toBe(201);
    expect(await db.admin("select (select quantity_on_hand::int from app.inventory where id = $1) q, (select count(*)::int from app.audit_logs where object_id = $1 and action = 'inventory.adjusted') a", [inventory]))
      .toEqual([{ q: 14, a: 2 }]);
  });

  it("B8-05 PATCH con otra escala: 409 sin cambios; con la misma, pasa", async () => {
    const product = idOf((await s.admin.b.send("POST", url(s.shop, "/products"), { ...DIRECT, name: `Escala ${randomUUID()}` })).body);
    const before = await db.admin("select * from app.products where id = $1", [product]);
    const patch = async (body: object) => s.admin.b.send("PATCH", url(s.shop, `/products/${product}`), body, ifMatch(1));
    expect(seen(await patch({ unit: "kg", quantity_scale: 1, quantity_step: "0.1" }))).toEqual([409, "transition_not_allowed"]);
    expect(await db.admin("select * from app.products where id = $1", [product])).toEqual(before);
    expect((await patch({ quantity_scale: 0, name: "Escala igual" })).status).toBe(200);
  });
});

const none = async () => Promise.resolve({});
const byText = (x: unknown, y: unknown) => (JSON.stringify(x) < JSON.stringify(y) ? -1 : 1);

describe("B8-20 matriz de permisos de cada ruta", () => {
  type Route = [method: "GET" | "POST", rest: (s: Shop) => string, body: ((s: Shop) => object) | undefined, headers: (s: Shop) => Promise<Record<string, string>>, expected: [owner: number, admin: number, operator: number]];
  const ROUTES: Route[] = [
    ["GET", () => "/inventory", undefined, none, [200, 200, 200]],
    ["GET", (s) => `/inventory/${s.directInventory}`, undefined, none, [200, 200, 200]],
    ["GET", () => "/inventory/movements", undefined, none, [200, 200, 200]],
    ["POST", () => "/inventory/adjustments", (s) => ({ inventory_id: s.directInventory, kind: "adjustment", quantity: "1", reason: "restock" }), async () => Promise.resolve(key()), [201, 201, 403]],
    ["POST", (s) => `/inventory/${s.variantInventory}/availability`, () => ({ is_available: Math.random() < 0.5 }), async (s) => ifMatch(await versionOf(s.variantInventory)), [200, 200, 403]],
    ["POST", (s) => `/inventory/${s.bulkInventory}/tracking`, () => ({}), async (s) => ifMatch(await versionOf(s.bulkInventory)), [200, 200, 403]],
  ];
  /** La modalidad se alterna para que cada llamada sea un cambio. */
  const bodyOf = async (s: Shop, route: Route) => {
    if (!route[1](s).endsWith("/tracking")) return route[2]?.(s);
    const mode = (await db.admin<{ m: string }>("select tracking_mode m from app.inventory where id = $1", [s.bulkInventory]))[0]?.m;
    return mode === "simple" ? { mode: "quantified", quantity: "1" } : { mode: "simple", is_available: true };
  };
  const send = async (p: Pick<Person, "b">, shop: string, s: Shop, route: Route) => p.b.send(route[0], url(shop, route[1](s)), await bodyOf(s, route), await route[3](s));

  it("Owner y Admin escriben, Operator lee y no ajusta; sin sesión 401; ajeno 404; los denegados no cambian nada", async () => {
    const s = await inventoryShop();
    const qa = await quantify(s, s.directInventory, "100");
    expect(qa.status).toBe(200);
    const stranger = await ownerWithShop(db, api, false);
    for (const route of ROUTES) {
      const name = `${route[0]} ${route[1](s)}`;
      const before = await stateOf(s.shop);
      expect(seen(await send({ b: new Browser(api) }, s.shop, s, route)), name).toEqual([401, "not_authenticated"]);
      expect([seen(await send(stranger, s.shop, s, route)), seen(await send(stranger, randomUUID(), s, route))], name).toEqual([[404, "not_found"], [404, "not_found"]]);
      const r = await send(s.operator, s.shop, s, route);
      expect([r.status, r.status === 403 ? r.code : undefined], `${name} ${r.text}`).toEqual([route[4][2], route[4][2] === 403 ? "permission_denied" : undefined]);
      expect(await stateOf(s.shop), name).toEqual(before);
      for (const [i, p] of [s.owner, s.admin].entries()) {
        const answer = await send(p, s.shop, s, route);
        expect(answer.status, `${name} ${answer.text}`).toBe(route[4][i]);
      }
    }
  });

  it("Owner sin segundo factor, membresía, usuario o comercio suspendidos: denegado y sin cambios", async () => {
    const s = await inventoryShop();
    expect((await quantify(s, s.directInventory, "100")).status).toBe(200);
    const noFactor = await person(db, api);
    await join(s.shop, noFactor.a.id, "owner");
    const [read, , , write] = ROUTES;
    if (read === undefined || write === undefined) throw new Error("faltan rutas");
    const before = await stateOf(s.shop);
    for (const route of [read, write]) expect(seen(await send(noFactor, s.shop, s, route))).toEqual([403, "second_factor_required"]);
    const cases: [string, string, unknown[], string, unknown[]][] = [
      ["membresía", "update app.memberships set status = 'suspended' where tenant_id = $1 and user_id = $2", [s.shop, s.admin.a.id],
        "update app.memberships set status = 'active' where tenant_id = $1 and user_id = $2", [s.shop, s.admin.a.id]],
      ["usuario", "insert into app.user_states (user_id, status) values ($1, 'suspended') on conflict (user_id) do update set status = 'suspended'", [s.admin.a.id],
        "update app.user_states set status = 'active' where user_id = $1", [s.admin.a.id]],
      ["comercio", "update app.tenants set status = 'suspended' where id = $1", [s.shop], "update app.tenants set status = 'active' where id = $1", [s.shop]],
    ];
    for (const [label, suspend, values, undo, undoValues] of cases) {
      await db.admin(suspend, values);
      for (const route of [read, write]) {
        const r = await send(s.admin, s.shop, s, route);
        expect([401, 403, 404], `${label} ${r.text}`).toContain(r.status);
      }
      await db.admin(undo, undoValues);
    }
    expect(await stateOf(s.shop)).toEqual(before);
  });
});

describe("B8-22 y B8-28 identificadores ajenos, listas y contratos", () => {
  let s: Shop;
  let other: Shop;
  beforeAll(async () => {
    [s, other] = [await inventoryShop(), await inventoryShop()];
    for (const shop of [s, other]) {
      expect((await quantify(shop, shop.directInventory, "10")).status).toBe(200);
      for (const q of ["1", "2", "3"]) expect((await adjust(shop, shop.directInventory, q)).status).toBe(201);
    }
  });

  it("B8-22 inventario, movimiento o cursor de B en las rutas de A: 404 o nada de B, sin cambios", async () => {
    const before = await stateOf(other.shop);
    const owner = s.owner;
    expect(seen(await owner.b.send("GET", url(s.shop, `/inventory/${other.directInventory}`)))).toEqual([404, "not_found"]);
    expect(seen(await adjust(s, other.directInventory, "1", key(), owner))).toEqual([404, "not_found"]);
    expect(seen(await owner.b.send("POST", url(s.shop, `/inventory/${other.variantInventory}/availability`), { is_available: false }, ifMatch(1)))).toEqual([404, "not_found"]);
    expect(seen(await owner.b.send("POST", url(s.shop, `/inventory/${other.bulkInventory}/tracking`), { mode: "quantified", quantity: "1" }, ifMatch(1)))).toEqual([404, "not_found"]);
    const theirs = await other.owner.b.send("GET", url(other.shop, `/inventory/movements?inventory_id=${other.directInventory}&limit=1`));
    const cursor = MovementListResponseSchema.parse(theirs.body).next_cursor;
    expect(cursor).not.toBeNull();
    const filtered = await owner.b.send("GET", url(s.shop, `/inventory/movements?inventory_id=${other.directInventory}`));
    expect(MovementListResponseSchema.parse(filtered.body).movements).toEqual([]);
    const page = await owner.b.send("GET", url(s.shop, `/inventory/movements?cursor=${encodeURIComponent(String(cursor))}`));
    expect(MovementListResponseSchema.parse(page.body).movements.every((m) => m.inventory_id !== other.directInventory)).toBe(true);
    expect(await stateOf(other.shop)).toEqual(before);
  });

  it("B8-28 paginación y filtros de inventario y movimientos; cursor mal formado 400", async () => {
    const all: string[] = [];
    let cursor: string | null = null;
    do {
      const r = await s.operator.b.send("GET", url(s.shop, `/inventory?limit=1${cursor === null ? "" : `&cursor=${encodeURIComponent(cursor)}`}`));
      const page = InventoryListResponseSchema.parse(r.body);
      all.push(...page.inventory.map((i) => i.id));
      cursor = page.next_cursor;
    } while (cursor !== null);
    expect(all.toSorted()).toEqual([s.directInventory, s.variantInventory, s.bulkInventory].toSorted());
    const only = async (query: string) => InventoryListResponseSchema.parse((await s.operator.b.send("GET", url(s.shop, `/inventory?${query}`))).body).inventory.map((i) => i.id).toSorted();
    expect(await only("tracking_mode=quantified")).toEqual([s.directInventory]);
    expect(await only("availability=available")).toEqual([s.directInventory, s.variantInventory, s.bulkInventory].toSorted());
    expect(await only(`product_id=${s.withVariants}`)).toEqual([s.variantInventory]);
    const moves: string[] = [];
    const ids: string[] = [];
    let next: string | null = null;
    do {
      const r = await s.operator.b.send("GET", url(s.shop, `/inventory/movements?limit=2${next === null ? "" : `&cursor=${encodeURIComponent(next)}`}`));
      const page = MovementListResponseSchema.parse(r.body);
      moves.push(...page.movements.map((m) => m.kind));
      ids.push(...page.movements.map((m) => m.id));
      next = page.next_cursor;
    } while (next !== null);
    // Todos, sin repetir ninguno, por fecha descendente (diseño F1-B8 §549). El orden esperado sale de created_at tal como
    // quedó guardado, no del orden en que se hicieron: el reloj de la máquina virtual de Docker retrocede (A-08, A-09).
    expect(moves.toSorted()).toEqual(["adjustment", "adjustment", "adjustment", "tracking_started"]);
    const stored = await db.admin<{ id: string }>("select id from app.inventory_movements where tenant_id = $1 order by created_at desc, id desc", [s.shop]);
    expect(ids).toEqual(stored.map((m) => m.id));
    const kind = MovementListResponseSchema.parse((await s.operator.b.send("GET", url(s.shop, "/inventory/movements?kind=tracking_started"))).body).movements;
    expect(kind.map((m) => m.kind)).toEqual(["tracking_started"]);
    for (const bad of ["x", "eyJ4IjoxfQ", "W10"]) {
      expect(seen(await s.operator.b.send("GET", url(s.shop, `/inventory?cursor=${bad}`))), bad).toEqual([400, "invalid_cursor"]);
      expect(seen(await s.operator.b.send("GET", url(s.shop, `/inventory/movements?cursor=${bad}`))), bad).toEqual([400, "invalid_cursor"]);
    }
  });

  it("B8-28 contratos estrictos: campos desconocidos, cantidad como número, tipos erróneos; nada cambia", async () => {
    const before = await stateOf(s.shop);
    const id = s.directInventory;
    for (const [rest, body, headers] of [
      ["/inventory/adjustments", { inventory_id: id, kind: "adjustment", quantity: 1, reason: "restock" }, key()],
      ["/inventory/adjustments", { inventory_id: id, kind: "adjustment", quantity: "1", reason: "restock", extra: true }, key()],
      ["/inventory/adjustments", { inventory_id: id, kind: "adjustment", quantity: "1", reason: "lo que sea" }, key()],
      ["/inventory/adjustments", { inventory_id: id, kind: "adjustment", quantity: "1", reason: "restock", expected_version: 2 }, key()],
      ["/inventory/adjustments", { inventory_id: id, kind: "count", quantity: "-1", expected_version: 2 }, key()],
      ["/inventory/adjustments", { inventory_id: id, kind: "transfer", quantity: "1" }, key()],
      ["/inventory/adjustments", { inventory_id: "no-uuid", kind: "adjustment", quantity: "1", reason: "restock" }, key()],
      [`/inventory/${id}/tracking`, { mode: "quantified", quantity: 5 }, ifMatch(1)],
      [`/inventory/${id}/availability`, { is_available: "true" }, ifMatch(1)],
    ] as [string, object, Record<string, string>][]) {
      expect(seen(await s.admin.b.send("POST", url(s.shop, rest), body, headers)), JSON.stringify(body)).toEqual([400, "invalid_input"]);
    }
    for (const query of ["limit=0", "limit=101", "unknown=1", "tracking_mode=otro"]) expect(seen(await s.operator.b.send("GET", url(s.shop, `/inventory?${query}`))), query).toEqual([400, "invalid_input"]);
    expect(seen(await s.operator.b.send("GET", url(s.shop, "/inventory/movements?from=ayer")))).toEqual([400, "invalid_input"]);
    expect(seen(await s.operator.b.send("GET", url(s.shop, "/inventory/no-uuid")))).toEqual([400, "invalid_input"]);
    expect(await stateOf(s.shop)).toEqual(before);
  });
});
