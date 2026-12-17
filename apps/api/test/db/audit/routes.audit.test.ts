/**
 * Auditoría separada F1, punto 6 (ENT-007 §6.2 y §8, escenario 4; condición de salida 5): cada ruta del panel
 * con identificadores y cursores de otro comercio. Inventario de rutas: docs/evidence/f1-audit-20261213/05-inventario-rutas.md.
 *
 * - Serie 1: comercio ajeno en la ruta (Owner de A, con segundo factor e identidad confirmada, contra B).
 * - Serie 2: comercio propio en la ruta con identificadores, filtros y cursores de B.
 * - Control positivo al final: el Owner de B, con las mismas peticiones sobre su comercio, llega a la operación
 *   (no 404 ni error de entrada): así un 404 de las series 1 y 2 no se debe a una petición mal formada.
 * - Los datos de B no cambian (huella de cada tabla con comercio) y ninguna respuesta contiene un identificador de B.
 */
import { randomUUID } from "node:crypto";
import { evidence } from "../../../../../db/test/audit/evidence.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProduct, type TestDatabase } from "../../../../../db/test/support/database.js";
import { first, listIn, rec, str, strOrNull } from "../../../../../db/test/audit/narrow.js";
import { type Answer, type Api, ownerWithShop, type Person, startApi } from "../support.js";

const OUT = new URL("../../../../../docs/evidence/f1-audit-20261213/", import.meta.url);
const write = evidence(OUT);

let db: TestDatabase;
let api: Api;
type Owner = Person & { shop: string };
let A: Owner; let B: Owner;
type Ids = {
  category: string; product: string; variantProduct: string; variant: string; inventory: string; member: string; invitation: string; request: string;
  cursorProducts: string; cursorInventory: string; cursorMovements: string; cursorAudit: string;
};
let idsA: Ids; let idsB: Ids;
const log: string[] = [];

const T = (t: string, rest = "") => `/api/v1/tenants/${t}${rest}`;
const ok = (r: Answer, what: string) => { if (r.status >= 300) throw new Error(`${what}: ${String(r.status)} ${r.text}`); return rec(r.body, what); };
const idOf = (r: Answer, what: string) => str(ok(r, what)["id"], what);
const v1 = { "if-match": '"1"' };

async function seed(o: Owner, tag: string): Promise<Ids> {
  const s = (m: "GET" | "POST" | "PATCH", p: string, body?: object, h: Record<string, string> = {}) => o.b.send(m, T(o.shop, p), body, h);
  const category = idOf(await s("POST", "/categories", { name: `Cat ${tag}` }), "categoría");
  const direct = { sale_mode: "direct", unit: "unit", quantity_scale: 0, quantity_step: "1", price: "1000" };
  const product = idOf(await s("POST", "/products", { ...direct, category_id: category, name: `Prod ${tag} 1`, sku: `${tag}-1` }), "producto");
  ok(await s("POST", "/products", { ...direct, category_id: category, name: `Prod ${tag} 2`, sku: `${tag}-2` }), "producto 2");
  const variantProduct = idOf(await s("POST", "/products", { sale_mode: "variants", name: `Var ${tag}` }), "con variantes");
  const variant = idOf(await s("POST", `/products/${variantProduct}/variants`, { name: "M", unit: "unit", quantity_scale: 0, quantity_step: "1", price: "1000" }), "variante");
  const inventory = str(first(listIn(ok(await s("GET", `/inventory?product_id=${product}`), "inventario"), "inventory"))["id"]);
  ok(await s("POST", `/inventory/${inventory}/tracking`, { mode: "quantified", quantity: "5" }, v1), "cuantificar");
  ok(await s("POST", "/inventory/adjustments", { inventory_id: inventory, kind: "adjustment", quantity: "1", reason: "restock" }, { "idempotency-key": `k-${randomUUID()}` }), "ajuste");
  const invitation = idOf(await s("POST", "/invitations", { email: `inv-${tag.toLowerCase()}-${randomUUID().slice(0, 6)}@prueba.invalid`, role: "operator" }), "invitación");
  const member = str(first(listIn(ok(await s("GET", "/members"), "miembros"), "members"))["id"]);
  // Solicitud de soporte pendiente de un administrador de plataforma, como la crea guard.request_support.
  const admin = randomUUID(); const request = randomUUID();
  await db.admin("insert into auth.users (id, name, email) values ($1::uuid, 'Plataforma', $1::text || '@prueba.invalid')", [admin]);
  await db.admin("insert into app.platform_admins (user_id, status) values ($1, 'active')", [admin]);
  await db.admin(`insert into app.support_grants (tenant_id, id, requested_by, reason, scopes, duration_minutes, status, request_expires_at)
                  values ($1, $2, $3, 'motivo', array['settings'], 60, 'requested', now() + interval '1 day')`, [o.shop, request, admin]);
  const cursor = async (p: string) => strOrNull(ok(await s("GET", p), `cursor ${p}`)["next_cursor"]) ?? "";
  return {
    category, product, variantProduct, variant, inventory, member, invitation, request,
    cursorProducts: await cursor("/products?limit=1"), cursorInventory: await cursor("/inventory?limit=1"),
    cursorMovements: await cursor("/inventory/movements?limit=1"), cursorAudit: await cursor("/audit-logs?limit=1"),
  };
}

interface Route { id: string; method: "GET" | "POST" | "PATCH"; path: string; body?: object; headers?: Record<string, string> }
/** Las 39 rutas del panel con comercio en la ruta, con el comercio `t` y los identificadores `x`. */
function routes(t: string, x: Ids): Route[] {
  const direct = { sale_mode: "direct", unit: "unit", quantity_scale: 0, quantity_step: "1", price: "1000" };
  return [
    { id: "P1", method: "GET", path: T(t) },
    { id: "P2", method: "PATCH", path: T(t), body: { name: "Cambiado" }, headers: v1 },
    { id: "P3", method: "POST", path: T(t, "/visibility"), body: { is_public: true }, headers: v1 },
    { id: "P4", method: "GET", path: T(t, "/members") },
    { id: "P5", method: "PATCH", path: T(t, `/members/${x.member}`), body: { role: "admin" }, headers: v1 },
    { id: "P6", method: "GET", path: T(t, "/invitations") },
    { id: "P7", method: "POST", path: T(t, "/invitations"), body: { email: `nueva-${randomUUID().slice(0, 6)}@prueba.invalid`, role: "operator" } },
    { id: "P8", method: "POST", path: T(t, `/invitations/${x.invitation}/revoke`) },
    { id: "P9", method: "GET", path: T(t, "/support-requests") },
    { id: "P10", method: "POST", path: T(t, `/support-requests/${x.request}/approve`) },
    { id: "P11", method: "POST", path: T(t, `/support-requests/${x.request}/reject`) },
    { id: "P12", method: "POST", path: T(t, `/support-requests/${x.request}/revoke`) },
    { id: "P13", method: "GET", path: T(t, `/audit-logs?cursor=${x.cursorAudit}`) },
    { id: "C1", method: "GET", path: T(t, "/categories") },
    { id: "C2", method: "POST", path: T(t, "/categories"), body: { name: `Nueva ${randomUUID().slice(0, 6)}` } },
    { id: "C3", method: "GET", path: T(t, `/categories/${x.category}`) },
    { id: "C4", method: "PATCH", path: T(t, `/categories/${x.category}`), body: { name: "Cambiada" }, headers: v1 },
    { id: "C5", method: "POST", path: T(t, `/categories/${x.category}/deactivate`), headers: v1 },
    { id: "C6", method: "POST", path: T(t, `/categories/${x.category}/activate`), headers: v1 },
    { id: "C7", method: "GET", path: T(t, `/products?cursor=${x.cursorProducts}&category_id=${x.category}`) },
    { id: "C8", method: "POST", path: T(t, "/products"), body: { ...direct, category_id: x.category, name: `Nuevo ${randomUUID().slice(0, 6)}` } },
    { id: "C9", method: "GET", path: T(t, `/products/${x.product}`) },
    // Producto de x con categoría de x; en la serie 2 se añade aparte el producto propio con categoría ajena.
    { id: "C10", method: "PATCH", path: T(t, `/products/${x.product}`), body: { name: "Cambiado", category_id: x.category }, headers: v1 },
    { id: "C11", method: "POST", path: T(t, `/products/${x.product}/deactivate`), headers: v1 },
    { id: "C12", method: "POST", path: T(t, `/products/${x.product}/activate`), headers: v1 },
    { id: "C13", method: "POST", path: T(t, `/products/${x.product}/publish`), headers: v1 },
    { id: "C14", method: "POST", path: T(t, `/products/${x.product}/unpublish`), headers: v1 },
    { id: "C15", method: "GET", path: T(t, `/products/${x.variantProduct}/variants`) },
    { id: "C16", method: "POST", path: T(t, `/products/${x.variantProduct}/variants`), body: { name: `T${randomUUID().slice(0, 4)}`, unit: "unit", quantity_scale: 0, quantity_step: "1", price: "1000" } },
    { id: "C17", method: "GET", path: T(t, `/products/${x.variantProduct}/variants/${x.variant}`) },
    { id: "C18", method: "PATCH", path: T(t, `/products/${x.variantProduct}/variants/${x.variant}`), body: { name: "L" }, headers: v1 },
    { id: "C19", method: "POST", path: T(t, `/products/${x.variantProduct}/variants/${x.variant}/deactivate`), headers: v1 },
    { id: "C20", method: "POST", path: T(t, `/products/${x.variantProduct}/variants/${x.variant}/activate`), headers: v1 },
    { id: "I1", method: "GET", path: T(t, `/inventory?cursor=${x.cursorInventory}&product_id=${x.product}`) },
    { id: "I2", method: "POST", path: T(t, "/inventory/adjustments"), body: { inventory_id: x.inventory, kind: "adjustment", quantity: "1", reason: "restock" }, headers: { "idempotency-key": `k-${randomUUID()}` } },
    { id: "I3", method: "GET", path: T(t, `/inventory/movements?cursor=${x.cursorMovements}&inventory_id=${x.inventory}`) },
    { id: "I4", method: "GET", path: T(t, `/inventory/${x.inventory}`) },
    { id: "I5", method: "POST", path: T(t, `/inventory/${x.inventory}/tracking`), body: { mode: "simple", is_available: true }, headers: { "if-match": '"3"' } },
    { id: "I6", method: "POST", path: T(t, `/inventory/${x.inventory}/availability`), body: { is_available: false }, headers: { "if-match": '"3"' } },
  ];
}

/** Huella de todo lo que tiene un comercio, tabla por tabla. */
async function fingerprint(tenant: string): Promise<Record<string, string>> {
  const tables = await db.admin<{ t: string }>(`select c.oid::regclass::text t from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id'
                                                 where c.relnamespace = 'app'::regnamespace and c.relkind = 'r' order by 1`);
  const out: Record<string, string> = {};
  for (const { t } of tables) {
    out[t] = (await db.admin<{ h: string | null }>(`select md5(string_agg(md5(x::text), ',' order by md5(x::text))) h from ${t} x where tenant_id = $1`, [tenant]))[0]?.h ?? "∅";
  }
  out["app.tenants"] = (await db.admin<{ h: string }>("select md5(x::text) h from app.tenants x where id = $1", [tenant]))[0]?.h ?? "∅";
  return out;
}

const bIds = () => [B.shop, ...Object.values(idsB).filter((v) => /^[0-9a-f-]{36}$/.test(v))];
const leaks = (r: Answer) => bIds().filter((id) => r.text.includes(id));
const line = (serie: string, r: Route, a: Answer) => `${serie} | ${r.id} | ${r.method} ${r.path.replace(/\?.*$/, "?…")} | ${String(a.status)} ${a.code ?? ""}`;

beforeAll(async () => {
  db = await createProduct();
  api = startApi(db);
  A = await ownerWithShop(db, api);
  B = await ownerWithShop(db, api);
  idsA = await seed(A, "A");
  idsB = await seed(B, "B");
}, 120_000);
afterAll(async () => {
  write("16-rutas-manipulacion.txt", `# Punto 6: manipulación de identificadores por ruta (Owner de A contra B)\n${log.join("\n")}\n`, "utf8");
  await api.close();
  await db.close();
});

describe("punto 6: manipulación de identificadores en cada ruta del panel", () => {
  let before: Record<string, string>;
  beforeAll(async () => { before = await fingerprint(B.shop); });

  it("serie 1: comercio B en la ruta, como Owner de A: 404 not_found en las 39, sin datos de B", async () => {
    const wrong: string[] = [];
    for (const r of routes(B.shop, idsB)) {
      const a = await A.b.send(r.method, r.path, r.body, r.headers);
      log.push(line("serie 1", r, a));
      if (a.status !== 404 || a.code !== "not_found" || leaks(a).length > 0) wrong.push(line("serie 1", r, a));
    }
    expect(routes(B.shop, idsB)).toHaveLength(39);
    expect(wrong).toEqual([]);
  });

  it("serie 2: comercio A en la ruta con identificadores, filtros y cursores de B", async () => {
    const wrong: string[] = [];
    // Solo las que llevan algún identificador de otro comercio. Las demás no tienen qué manipular.
    const manipulable = new Set(["P5", "P8", "P10", "P11", "P12", "P13", "C3", "C4", "C5", "C6", "C7", "C8", "C9", "C10", "C11", "C12", "C13", "C14", "C15", "C16", "C17", "C18", "C19", "C20", "I1", "I2", "I3", "I4", "I5", "I6"]);
    const lists = new Set(["P13", "C7", "I1", "I3"]);
    const attempts = routes(A.shop, idsB).filter((r) => manipulable.has(r.id));
    // Producto propio con categoría ajena, y variante ajena bajo un producto propio.
    attempts.push(
      { id: "C10b", method: "PATCH", path: T(A.shop, `/products/${idsA.product}`), body: { category_id: idsB.category }, headers: v1 },
      { id: "C17b", method: "GET", path: T(A.shop, `/products/${idsA.variantProduct}/variants/${idsB.variant}`) },
      { id: "C18b", method: "PATCH", path: T(A.shop, `/products/${idsA.variantProduct}/variants/${idsB.variant}`), body: { name: "L" }, headers: v1 },
    );
    for (const r of attempts) {
      const a = await A.b.send(r.method, r.path, r.body, r.headers);
      log.push(line("serie 2", r, a));
      const isList = lists.has(r.id);
      // Una lista con filtro o cursor ajeno responde 200 (o 400 si el cursor no vale), sin nada de B; el resto, 404.
      const fine = isList ? (a.status === 200 || (a.status === 400 && a.code === "invalid_cursor")) && leaks(a).length === 0 : a.status === 404 && a.code === "not_found";
      if (!fine) wrong.push(`${line("serie 2", r, a)} ${leaks(a).length > 0 ? "FUGA" : ""}`);
    }
    expect(wrong).toEqual([]);
  });

  it("los datos de B no cambiaron en ninguna tabla", async () => {
    expect(await fingerprint(B.shop)).toEqual(before);
  });

  it("control positivo: el Owner de B, con las mismas peticiones sobre lo suyo, llega a cada operación", async () => {
    const wrong: string[] = [];
    for (const r of routes(B.shop, idsB)) {
      const a = await B.b.send(r.method, r.path, r.body, r.headers);
      log.push(line("control", r, a));
      if ([401, 403, 404].includes(a.status) || a.code === "invalid_input" || a.code === "route_not_found") wrong.push(line("control", r, a));
    }
    expect(wrong).toEqual([]);
  });
});
