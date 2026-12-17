import { randomUUID } from "node:crypto";
import {
  CategoryListResponseSchema, CategorySchema, ProductDetailSchema, ProductListResponseSchema, ProductSchema, TenantResponseSchema, VariantListResponseSchema,
  VariantSchema,
} from "@saas/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProduct, type TestDatabase } from "../../../../db/test/support/database.js";
import { type Answer, type Api, Browser, ownerWithShop, type Person, person, type Role, startApi } from "./support.js";

let db: TestDatabase;
let api: Api;
beforeAll(async () => { db = await createProduct(); api = startApi(db); });
afterAll(async () => { await api.close(); await db.close(); });

const url = (shop: string, rest = "") => `/api/v1/tenants/${shop}${rest}`;
const seen = (r: Answer) => [r.status, r.code];
const join = async (shop: string, user: string, role: Role) =>
  db.admin("insert into app.memberships (tenant_id, user_id, role, status) values ($1, $2, $3, 'active')", [shop, user, role]);
const ifMatch = (version: number | undefined) => ({ "if-match": `"${String(version ?? 0)}"` });
const versionOf = async (table: string, id: string) => (await db.admin<{ version: number }>(`select version from app.${table} where id = $1`, [id]))[0]?.version;
const uniq = () => randomUUID().slice(0, 8);
const idOf = (body: unknown): string => {
  if (typeof body === "object" && body !== null && "id" in body && typeof body.id === "string") return body.id;
  throw new Error("respuesta sin id");
};
const DIRECT = { sale_mode: "direct", unit: "unit", quantity_scale: 0, quantity_step: "1", price: "1990" };
const VARIANT = { unit: "unit", quantity_scale: 0, quantity_step: "1", price: "2990" };
/** Catálogo, auditoría y comercio de un comercio, para comprobar que nada cambió. */
const stateOf = async (shop: string) => db.admin(`select
  (select jsonb_agg(c order by c.id) from app.categories c where c.tenant_id = $1) c, (select jsonb_agg(p order by p.id) from app.products p where p.tenant_id = $1) p,
  (select jsonb_agg(v order by v.id) from app.product_variants v where v.tenant_id = $1) v, (select jsonb_agg(s order by s.id) from app.catalog_skus s where s.tenant_id = $1) s,
  (select count(*) from app.audit_logs l where l.tenant_id = $1 and l.action <> 'access.denied') a, (select row_to_json(t)::text from app.tenants t where t.id = $1) t`, [shop]);

/** Comercio con Owner, Admin y Operator, y un elemento de cada tipo creado por la ruta. */
async function catalogShop() {
  const owner = await ownerWithShop(db, api, false);
  const [admin, operator] = [await person(db, api), await person(db, api)];
  await join(owner.shop, admin.a.id, "admin");
  await join(owner.shop, operator.a.id, "operator");
  const post = async (rest: string, body: object) => {
    const r = await admin.b.send("POST", url(owner.shop, rest), body);
    expect(r.status, r.text).toBe(201);
    return idOf(r.body);
  };
  const category = await post("/categories", { name: `Categoría ${uniq()}` });
  const direct = await post("/products", { ...DIRECT, name: "Pan", category_id: category, sku: `PAN-${uniq()}` });
  const withVariants = await post("/products", { sale_mode: "variants", name: "Polera", category_id: category });
  const variant = await post(`/products/${withVariants}/variants`, { ...VARIANT, name: "Talla M" });
  return { owner, admin, operator, shop: owner.shop, category, direct, withVariants, variant };
}
type CatalogShop = Awaited<ReturnType<typeof catalogShop>>;
const cat = async (s: CatalogShop) => versionOf("categories", s.category);
const prod = async (s: CatalogShop) => versionOf("products", s.direct);
const variant = async (s: CatalogShop) => versionOf("product_variants", s.variant);

describe("B7-20 matriz de permisos de cada ruta", () => {
  type Route = [method: "GET" | "POST" | "PATCH", rest: (s: CatalogShop) => string, body: (() => object) | undefined, version: ((s: CatalogShop) => Promise<number | undefined>) | undefined, expected: [number, number, number]];
  const ROUTES: Route[] = [
    ["GET", () => "/categories", undefined, undefined, [200, 200, 200]],
    ["POST", () => "/categories", () => ({ name: `Nueva ${uniq()}` }), undefined, [201, 201, 403]],
    ["GET", (s) => `/categories/${s.category}`, undefined, undefined, [200, 200, 200]],
    ["PATCH", (s) => `/categories/${s.category}`, () => ({ display_order: Math.floor(Math.random() * 1000) + 1 }), cat, [200, 200, 403]],
    ["POST", (s) => `/categories/${s.category}/deactivate`, undefined, cat, [200, 200, 403]],
    ["POST", (s) => `/categories/${s.category}/activate`, undefined, cat, [200, 200, 403]],
    ["GET", () => "/products", undefined, undefined, [200, 200, 200]],
    ["POST", () => "/products", () => ({ ...DIRECT, name: "Otro" }), undefined, [201, 201, 403]],
    ["GET", (s) => `/products/${s.direct}`, undefined, undefined, [200, 200, 200]],
    ["PATCH", (s) => `/products/${s.direct}`, () => ({ price: String(1000 + Math.floor(Math.random() * 1000)) }), prod, [200, 200, 403]],
    ["POST", (s) => `/products/${s.direct}/deactivate`, undefined, prod, [200, 200, 403]],
    ["POST", (s) => `/products/${s.direct}/activate`, undefined, prod, [200, 200, 403]],
    ["POST", (s) => `/products/${s.direct}/publish`, undefined, prod, [200, 200, 403]],
    ["POST", (s) => `/products/${s.direct}/unpublish`, undefined, prod, [200, 200, 403]],
    ["GET", (s) => `/products/${s.withVariants}/variants`, undefined, undefined, [200, 200, 200]],
    ["POST", (s) => `/products/${s.withVariants}/variants`, () => ({ ...VARIANT, name: `Talla ${uniq()}` }), undefined, [201, 201, 403]],
    ["GET", (s) => `/products/${s.withVariants}/variants/${s.variant}`, undefined, undefined, [200, 200, 200]],
    ["PATCH", (s) => `/products/${s.withVariants}/variants/${s.variant}`, () => ({ price: String(1000 + Math.floor(Math.random() * 1000)) }), variant, [200, 200, 403]],
    ["POST", (s) => `/products/${s.withVariants}/variants/${s.variant}/deactivate`, undefined, variant, [200, 200, 403]],
    ["POST", (s) => `/products/${s.withVariants}/variants/${s.variant}/activate`, undefined, variant, [200, 200, 403]],
    ["POST", () => "/visibility", () => ({ is_public: Math.random() < 0.5 }), async (s) => versionOf("tenants", s.shop), [200, 200, 403]],
  ];
  const send = async (p: Pick<Person, "b">, shop: string, s: CatalogShop, [method, rest, body, version]: Route) =>
    p.b.send(method, url(shop, rest(s)), body?.(), version ? ifMatch(await version(s)) : {});

  it("Owner, Admin y Operator según §4; sin sesión 401; ajeno o inexistente 404; los denegados no cambian nada", async () => {
    const s = await catalogShop();
    const stranger = await ownerWithShop(db, api, false);
    for (const route of ROUTES) {
      const name = `${route[0]} ${route[1](s)}`;
      const before = await stateOf(s.shop);
      expect(seen(await send({ b: new Browser(api) }, s.shop, s, route)), name).toEqual([401, "not_authenticated"]);
      expect([seen(await send(stranger, s.shop, s, route)), seen(await send(stranger, randomUUID(), s, route))], name).toEqual([[404, "not_found"], [404, "not_found"]]);
      const r = await send(s.operator, s.shop, s, route);
      expect([r.status, r.status === 403 ? r.code : undefined], `${name} ${r.text}`).toEqual([route[4][2], route[4][2] === 403 ? "permission_denied" : undefined]);
      expect(await stateOf(s.shop), name).toEqual(before);
      for (const [i, p] of [s.admin, s.owner].entries()) {
        const answer = await send(p, s.shop, s, route);
        expect(answer.status, `${name} ${answer.text}`).toBe(route[4][1 - i]);
      }
    }
    // La denegación por no ser miembro queda registrada, una por persona y comercio.
    expect(await db.admin("select context::json ->> 'cause' cause from app.audit_logs where actor_id = $1 and action = 'access.denied' and object_id = $2", [stranger.a.id, s.shop]))
      .toEqual([{ cause: "not_a_member" }]);
  });

  it("Owner sin segundo factor, membresía, usuario o comercio suspendidos: denegado y sin cambios", async () => {
    const s = await catalogShop();
    const noFactor = await person(db, api);
    await join(s.shop, noFactor.a.id, "owner");
    const [read, write] = ROUTES;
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

describe("B7-07, B7-10, B7-15, B7-17 y B7-32 reglas por la ruta", () => {
  let s: CatalogShop;
  beforeAll(async () => { s = await catalogShop(); });
  const patch = async (rest: string, body: object, table: string, id: string) => s.admin.b.send("PATCH", url(s.shop, rest), body, ifMatch(await versionOf(table, id)));

  it("B7-07 cambiar la modalidad en el PATCH: 409 en ambos sentidos, sin cambios; la misma modalidad pasa", async () => {
    const before = await stateOf(s.shop);
    expect(seen(await patch(`/products/${s.direct}`, { sale_mode: "variants" }, "products", s.direct))).toEqual([409, "transition_not_allowed"]);
    expect(seen(await patch(`/products/${s.withVariants}`, { sale_mode: "direct", name: "Otra" }, "products", s.withVariants))).toEqual([409, "transition_not_allowed"]);
    expect(await stateOf(s.shop)).toEqual(before);
    const r = await patch(`/products/${s.direct}`, { sale_mode: "direct", name: "Pan integral" }, "products", s.direct);
    expect(r.status, r.text).toBe(200);
    expect(ProductSchema.parse(r.body)).toMatchObject({ name: "Pan integral", sale_mode: "direct" });
  });

  it("B7-10 precio con decimales en CLP: 400 desde la restricción de la base, en producto y variante", async () => {
    expect(seen(await s.admin.b.send("POST", url(s.shop, "/products"), { ...DIRECT, name: "Decimal", price: "100.25" }))).toEqual([400, "invalid_value"]);
    expect(seen(await s.admin.b.send("POST", url(s.shop, `/products/${s.withVariants}/variants`), { ...VARIANT, name: "Decimal", price: "100.25" }))).toEqual([400, "invalid_value"]);
    expect(seen(await patch(`/products/${s.direct}`, { price: "0.5" }, "products", s.direct))).toEqual([400, "invalid_value"]);
  });

  it("B7-15 SKU y nombre en uso: 409 con su código; en otro comercio se admite", async () => {
    const sku = `DUP-${uniq()}`;
    expect((await s.admin.b.send("POST", url(s.shop, "/products"), { ...DIRECT, name: "Con SKU", sku })).status).toBe(201);
    expect(seen(await s.admin.b.send("POST", url(s.shop, "/products"), { ...DIRECT, name: "Otro", sku: sku.toLowerCase() }))).toEqual([409, "sku_in_use"]);
    expect(seen(await s.admin.b.send("POST", url(s.shop, `/products/${s.withVariants}/variants`), { ...VARIANT, name: "Con SKU", sku }))).toEqual([409, "sku_in_use"]);
    const other = await catalogShop();
    expect((await other.admin.b.send("POST", url(other.shop, "/products"), { ...DIRECT, name: "Con SKU", sku })).status).toBe(201);
    const name = `Única ${uniq()}`;
    expect((await s.admin.b.send("POST", url(s.shop, "/categories"), { name })).status).toBe(201);
    expect(seen(await s.admin.b.send("POST", url(s.shop, "/categories"), { name: name.toUpperCase() }))).toEqual([409, "name_in_use"]);
    expect(seen(await s.admin.b.send("POST", url(s.shop, `/products/${s.withVariants}/variants`), { ...VARIANT, name: "talla m" }))).toEqual([409, "name_in_use"]);
  });

  it("B7-17 cantidades: fuera de los límites del contrato o de la base, 400", async () => {
    for (const [body, code] of [
      [{ quantity_scale: 4 }, "invalid_input"], [{ quantity_scale: 1, quantity_step: "0.25" }, "invalid_value"], [{ quantity_step: "0" }, "invalid_value"],
      [{ unit: "docena" }, "invalid_input"],
    ] as const) expect(seen(await s.admin.b.send("POST", url(s.shop, "/products"), { ...DIRECT, name: "Cantidad", ...body })), JSON.stringify(body)).toEqual([400, code]);
  });

  it("B7-32 contratos estrictos: campos desconocidos, tipos erróneos y precio como número", async () => {
    const before = await stateOf(s.shop);
    for (const [rest, body] of [
      ["/categories", { name: "x", extra: 1 }], ["/categories", { name: 5 }], ["/categories", {}],
      ["/products", { ...DIRECT, name: "x", price: 1990 }], ["/products", { ...DIRECT, name: "x", tenant_id: randomUUID() }],
      ["/products", { sale_mode: "variants", name: "x", price: "10" }], ["/products", { sale_mode: "otro", name: "x" }], ["/products", { ...DIRECT, name: "x", sku: "con espacio" }],
      [`/products/${s.withVariants}/variants`, { ...VARIANT, name: "x", quantity_step: 1 }],
    ] as const) expect(seen(await s.admin.b.send("POST", url(s.shop, rest), body)), `${rest} ${JSON.stringify(body)}`).toEqual([400, "invalid_input"]);
    expect(seen(await patch(`/products/${s.direct}`, {}, "products", s.direct))).toEqual([400, "invalid_input"]);
    expect(seen(await patch(`/products/${s.direct}`, { status: "inactive" }, "products", s.direct))).toEqual([400, "invalid_input"]);
    expect(seen(await s.admin.b.send("POST", url(s.shop, `/products/${s.direct}/publish`), { now: true }, ifMatch(await versionOf("products", s.direct))))).toEqual([400, "invalid_input"]);
    expect(seen(await s.admin.b.send("GET", url(s.shop, "/products?limit=101")))).toEqual([400, "invalid_input"]);
    expect(seen(await s.admin.b.send("GET", url(s.shop, "/products?orden=nombre")))).toEqual([400, "invalid_input"]);
    expect(await stateOf(s.shop)).toEqual(before);
  });
});

describe("B7-18, B7-19 y B7-22 identificadores ajenos y versiones", () => {
  it("B7-18 identificadores de otro comercio: 404 sin datos y sin cambios; su cursor no muestra nada de B", async () => {
    const [a, b] = [await catalogShop(), await catalogShop()];
    for (let i = 0; i < 3; i++) expect((await b.admin.b.send("POST", url(b.shop, "/products"), { ...DIRECT, name: `B ${String(i)}` })).status).toBe(201);
    const [beforeA, beforeB] = [await stateOf(a.shop), await stateOf(b.shop)];
    const routes: ["GET" | "POST" | "PATCH", string, object | undefined][] = [
      ["GET", `/categories/${b.category}`, undefined], ["PATCH", `/categories/${b.category}`, { name: "Robada" }], ["POST", `/categories/${b.category}/deactivate`, undefined],
      ["GET", `/products/${b.direct}`, undefined], ["PATCH", `/products/${b.direct}`, { price: "1" }], ["POST", `/products/${b.direct}/publish`, undefined],
      ["POST", `/products/${b.direct}/deactivate`, undefined], ["GET", `/products/${b.withVariants}/variants`, undefined],
      ["POST", `/products/${b.withVariants}/variants`, { ...VARIANT, name: "Robada" }], ["GET", `/products/${b.withVariants}/variants/${b.variant}`, undefined],
      ["PATCH", `/products/${b.withVariants}/variants/${b.variant}`, { price: "1" }], ["POST", `/products/${b.withVariants}/variants/${b.variant}/deactivate`, undefined],
      ["POST", "/products", { ...DIRECT, name: "Con categoría ajena", category_id: b.category }],
      ["PATCH", `/products/${a.direct}`, { category_id: b.category }],
    ];
    for (const [method, rest, body] of routes) {
      const r = await a.owner.b.send(method, url(a.shop, rest), body, ifMatch(1));
      expect(seen(r), `${method} ${rest}`).toEqual([404, "not_found"]);
      expect(r.text).not.toContain(b.direct);
    }
    const page = ProductListResponseSchema.parse((await b.admin.b.send("GET", url(b.shop, "/products?limit=1"))).body);
    expect(page.next_cursor).not.toBeNull();
    const listed = ProductListResponseSchema.parse((await a.owner.b.send("GET", url(a.shop, `/products?cursor=${page.next_cursor ?? ""}`))).body);
    const ownIds = (await db.admin<{ id: string }>("select id from app.products where tenant_id = $1", [a.shop])).map((r) => r.id);
    for (const p of listed.products) expect(ownIds).toContain(p.id);
    expect([await stateOf(a.shop), await stateOf(b.shop)]).toEqual([beforeA, beforeB]);
  });

  it("B7-19 una variante bajo la ruta de otro producto del mismo comercio: 404", async () => {
    const s = await catalogShop();
    const r = await s.admin.b.send("POST", url(s.shop, "/products"), { sale_mode: "variants", name: "Otro con variantes" });
    const p2 = idOf(r.body);
    const before = await stateOf(s.shop);
    for (const [method, rest, body] of [
      ["GET", `/products/${p2}/variants/${s.variant}`, undefined], ["PATCH", `/products/${p2}/variants/${s.variant}`, { name: "Movida" }],
      ["POST", `/products/${p2}/variants/${s.variant}/deactivate`, undefined], ["GET", `/products/${s.direct}/variants/${s.variant}`, undefined],
    ] as const) expect(seen(await s.admin.b.send(method, url(s.shop, rest), body, ifMatch(1))), rest).toEqual([404, "not_found"]);
    expect(await stateOf(s.shop)).toEqual(before);
  });

  it("B7-22 versión anticuada 409 y sin If-Match 400, sin sobrescribir; el ETag sirve para el siguiente cambio", async () => {
    const s = await catalogShop();
    for (const [rest, table, id, body] of [
      [`/categories/${s.category}`, "categories", s.category, { name: `Cambiada ${uniq()}` }], [`/products/${s.direct}`, "products", s.direct, { name: "Cambiado" }],
      [`/products/${s.withVariants}/variants/${s.variant}`, "product_variants", s.variant, { name: "Cambiada" }],
    ] as const) {
      const v = (await versionOf(table, id)) ?? 0;
      const first = await s.admin.b.send("PATCH", url(s.shop, rest), body, ifMatch(v));
      expect([first.status, first.headers["etag"]], first.text).toEqual([200, `"${String(v + 1)}"`]);
      expect(seen(await s.owner.b.send("PATCH", url(s.shop, rest), { name: `Pisada ${uniq()}` }, ifMatch(v)))).toEqual([409, "stale_version"]);
      expect(seen(await s.owner.b.send("PATCH", url(s.shop, rest), { name: `Pisada ${uniq()}` }))).toEqual([400, "version_required"]);
      expect(seen(await s.owner.b.send("POST", url(s.shop, `${rest}/deactivate`)))).toEqual([400, "version_required"]);
      expect(await db.admin(`select name from app.${table} where id = $1`, [id])).toEqual([{ name: body.name }]);
    }
  });
});

describe("B7-25, B7-29 y B7-30", () => {
  it("B7-25 dos POST iguales sin SKU crean dos productos (documentado); con el mismo SKU, el segundo 409", async () => {
    const s = await catalogShop();
    const body = { ...DIRECT, name: "Reintento" };
    expect([(await s.admin.b.send("POST", url(s.shop, "/products"), body)).status, (await s.admin.b.send("POST", url(s.shop, "/products"), body)).status]).toEqual([201, 201]);
    expect(await db.admin("select count(*)::int n from app.products where tenant_id = $1 and name = 'Reintento'", [s.shop])).toEqual([{ n: 2 }]);
    const withSku = { ...body, sku: `REINT-${uniq()}` };
    expect((await s.admin.b.send("POST", url(s.shop, "/products"), withSku)).status).toBe(201);
    expect(seen(await s.admin.b.send("POST", url(s.shop, "/products"), withSku))).toEqual([409, "sku_in_use"]);
  });

  it("B7-29 visibilidad: Owner y Admin; Operator 403; sin If-Match 400; anticuada 409; mismo valor sin registro", async () => {
    const s = await catalogShop();
    const audit = async () => (await db.admin("select 1 from app.audit_logs where tenant_id = $1 and action = 'tenant.visibility_changed'", [s.shop])).length;
    const visibility = async (p: Person, isPublic: boolean, headers: Record<string, string> = {}) => p.b.send("POST", url(s.shop, "/visibility"), { is_public: isPublic }, headers);
    const v = (await versionOf("tenants", s.shop)) ?? 0;
    const opened = await visibility(s.owner, true, ifMatch(v));
    expect([opened.status, opened.headers["etag"]], opened.text).toEqual([200, `"${String(v + 1)}"`]);
    expect(TenantResponseSchema.parse(opened.body)).toMatchObject({ is_public: true, version: v + 1 });
    expect(seen(await visibility(s.operator, false, ifMatch(v + 1)))).toEqual([403, "permission_denied"]);
    expect(seen(await visibility(s.admin, false))).toEqual([400, "version_required"]);
    expect(seen(await visibility(s.admin, false, ifMatch(v)))).toEqual([409, "stale_version"]);
    expect(seen(await s.admin.b.send("POST", url(s.shop, "/visibility"), { is_public: "no" }, ifMatch(v + 1)))).toEqual([400, "invalid_input"]);
    expect(await audit()).toBe(1);
    expect((await visibility(s.admin, true, ifMatch(v + 1))).status).toBe(200);
    expect(await audit()).toBe(1);
    expect((await visibility(s.admin, false, ifMatch(v + 1))).status).toBe(200);
    expect(await audit()).toBe(2);
    expect(TenantResponseSchema.parse((await s.operator.b.send("GET", url(s.shop))).body)).toMatchObject({ is_public: false, version: v + 2 });
    // La plataforma no tiene ruta en esta API ni permiso en la base (B7-20 en db/test/catalog-data.test.ts).
  });

  it("B7-30 estado y publicación son independientes; no existe DELETE", async () => {
    const s = await catalogShop();
    const act = async (action: string) => {
      const r = await s.admin.b.send("POST", url(s.shop, `/products/${s.direct}/${action}`), undefined, ifMatch(await versionOf("products", s.direct)));
      expect(r.status, r.text).toBe(200);
      const p = ProductSchema.parse(r.body);
      return [p.status, p.is_published];
    };
    expect(await act("publish")).toEqual(["active", true]);
    expect(await act("deactivate")).toEqual(["inactive", true]);
    expect(await act("unpublish")).toEqual(["inactive", false]);
    expect(await act("activate")).toEqual(["active", false]);
    expect(await act("deactivate")).toEqual(["inactive", false]);
    expect(await act("publish")).toEqual(["inactive", true]);
    const category = await s.admin.b.send("POST", url(s.shop, `/categories/${s.category}/deactivate`), undefined, ifMatch(await versionOf("categories", s.category)));
    expect(CategorySchema.parse(category.body).status).toBe("inactive");
    expect(ProductDetailSchema.parse((await s.admin.b.send("GET", url(s.shop, `/products/${s.direct}`))).body)).toMatchObject({ status: "inactive", is_published: true });
    for (const rest of [`/products/${s.direct}`, `/categories/${s.category}`, `/products/${s.withVariants}/variants/${s.variant}`]) {
      const cookie = [...s.admin.b.jar].map(([k, v]) => `${k}=${v}`).join("; ");
      const r = await api.app.inject({ method: "DELETE", url: url(s.shop, rest), headers: { ...s.admin.b.headers, cookie, ...ifMatch(1) } });
      expect(r.statusCode, rest).toBe(404);
    }
    expect(await db.admin("select count(*)::int n from app.products where id = $1", [s.direct])).toEqual([{ n: 1 }]);
  });
});

describe("B7-31 listas", () => {
  it("paginación por cursor, filtros y texto con comodines buscados como texto", async () => {
    const s = await catalogShop();
    const post = async (body: object, rest = "/products") => {
      const r = await s.admin.b.send("POST", url(s.shop, rest), body);
      expect(r.status, r.text).toBe(201);
      return idOf(r.body);
    };
    const names = ["100% natural", "a_b", "back\\slash", "plain abc", "Zapato", "aXb", "100 natural"];
    const ids: Record<string, string> = {};
    for (const n of names) ids[n] = await post({ ...DIRECT, name: n, ...(n === "Zapato" ? { sku: "ZAP-777" } : {}) });
    await post({ ...VARIANT, name: "Con SKU buscado", sku: "VAR-888" }, `/products/${s.withVariants}/variants`);
    const list = async (query: string, who: Person = s.operator) => {
      const r = await who.b.send("GET", url(s.shop, `/products${query}`));
      expect(r.status, r.text).toBe(200);
      return ProductListResponseSchema.parse(r.body);
    };

    const all: string[] = [];
    let cursor: string | null = "";
    let pages = 0;
    while (cursor !== null) {
      const page = await list(`?limit=2${cursor === "" ? "" : `&cursor=${encodeURIComponent(cursor)}`}`);
      expect(page.products.length).toBeLessThanOrEqual(2);
      all.push(...page.products.map((p) => p.id));
      cursor = page.next_cursor;
      pages++;
    }
    const expected = await db.admin<{ id: string }>("select id from app.products where tenant_id = $1 order by name collate \"C\", id", [s.shop]);
    expect(new Set(all).size).toBe(all.length);
    expect(all.toSorted()).toEqual(expected.map((r) => r.id).toSorted());
    expect(pages).toBe(Math.ceil(expected.length / 2));
    expect((await list("")).products).toHaveLength(expected.length);

    const namesOf = async (query: string) => (await list(query)).products.map((p) => p.name).toSorted();
    expect(await namesOf("?q=%25")).toEqual(["100% natural"]);
    expect(await namesOf("?q=_")).toEqual(["a_b"]);
    expect(await namesOf(`?q=${encodeURIComponent("\\")}`)).toEqual(["back\\slash"]);
    expect(await namesOf("?q=ZAP-7")).toEqual(["Zapato"]);
    expect(await namesOf("?q=var-888")).toEqual(["Polera"]);
    expect(await namesOf(`?category_id=${s.category}`)).toEqual(["Pan", "Polera"]);
    expect(await namesOf("?sale_mode=variants")).toEqual(["Polera"]);

    const deactivated = await s.admin.b.send("POST", url(s.shop, `/products/${ids["Zapato"] ?? ""}/deactivate`), undefined, ifMatch(1));
    expect(deactivated.status).toBe(200);
    expect(await namesOf("?status=inactive")).toEqual(["Zapato"]);
    expect((await s.admin.b.send("POST", url(s.shop, `/products/${ids["a_b"] ?? ""}/publish`), undefined, ifMatch(1))).status).toBe(200);
    expect(await namesOf("?published=true")).toEqual(["a_b"]);
    expect(await namesOf("?published=false&status=active&q=natural")).toEqual(["100 natural", "100% natural"]);
    expect(seen(await s.operator.b.send("GET", url(s.shop, "/products?cursor=no-es-un-cursor")))).toEqual([400, "invalid_cursor"]);

    const categories = CategoryListResponseSchema.parse((await s.operator.b.send("GET", url(s.shop, "/categories?status=active"))).body);
    expect(categories.categories.map((c) => c.id)).toEqual([s.category]);
    const variants = VariantListResponseSchema.parse((await s.operator.b.send("GET", url(s.shop, `/products/${s.withVariants}/variants`))).body);
    expect(variants.variants.map((v) => v.name)).toEqual(["Con SKU buscado", "Talla M"]);
    expect(VariantSchema.parse(variants.variants[0]).sku).toBe("VAR-888");
    const detail = ProductDetailSchema.parse((await s.operator.b.send("GET", url(s.shop, `/products/${s.withVariants}`))).body);
    expect(detail.variants).toHaveLength(2);
    expect(ProductDetailSchema.parse((await s.operator.b.send("GET", url(s.shop, `/products/${s.direct}`))).body)).toMatchObject({ price: "1990", quantity_step: "1", currency: "CLP" });
  });
});
