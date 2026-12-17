/**
 * Auditoría separada F1, punto 8 (ENT-006 §4.3; R02; condición de salida 2): matriz Owner/Admin/Operator en las 39 rutas
 * del panel con comercio. Esperado, tomado de la documentación y no del código:
 * - ENT-006 §4.3 (consultar: todos; catálogo, publicación, inventario, configuración: Owner y Admin; miembros: Owner;
 *   auditoría: Owner y Admin).
 * - F1-B6 §624: solicitudes de soporte (listar, aprobar, rechazar, revocar) solo Owner. B6 decisión 1: ver miembros solo Owner.
 * Los tres miembros tienen la identidad confirmada, para que una denegación no se deba a la falta de confirmación.
 * Cada denegación debe dejar el comercio sin cambios (huella por tabla). Las permitidas deben llegar a la operación
 * (ni 401, ni 403, ni 404).
 */
import { randomUUID } from "node:crypto";
import { evidence } from "../../../../../db/test/audit/evidence.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProduct, type TestDatabase } from "../../../../../db/test/support/database.js";
import { first, listIn, rec, str } from "../../../../../db/test/audit/narrow.js";
import { type Answer, type Api, confirm, ownerWithShop, person, type Person, startApi } from "../support.js";

const OUT = new URL("../../../../../docs/evidence/f1-audit-20261213/", import.meta.url);
const write = evidence(OUT);

type Role = "owner" | "admin" | "operator";
const ALL: Role[] = ["owner", "admin", "operator"];
const MANAGERS: Role[] = ["owner", "admin"];
const OWNER: Role[] = ["owner"];

let db: TestDatabase;
let api: Api;
let shop: string;
const who: Partial<Record<Role, Person>> = {};
const log: string[] = [];
const T = (rest = "") => `/api/v1/tenants/${shop}${rest}`;
const v1 = { "if-match": '"1"' };
const ok = (r: Answer, what: string) => { if (r.status >= 300) throw new Error(`${what}: ${String(r.status)} ${r.text}`); return rec(r.body, what); };
const idOf = (r: Answer, what: string) => str(ok(r, what)["id"], what);
const short = () => randomUUID().slice(0, 6);

interface Ids { category: string; product: string; variantProduct: string; variant: string; inventory: string; member: string; invitation: string; request: string }
let x: Ids;

interface Route { id: string; method: "GET" | "POST" | "PATCH"; path: string; allowed: Role[]; body?: object; headers?: Record<string, string> }
function routes(): Route[] {
  const direct = { sale_mode: "direct", unit: "unit", quantity_scale: 0, quantity_step: "1", price: "1000" };
  return [
    { id: "P1", method: "GET", path: T(), allowed: ALL },
    { id: "P2", method: "PATCH", path: T(), allowed: MANAGERS, body: { name: "Cambiado" }, headers: v1 },
    { id: "P3", method: "POST", path: T("/visibility"), allowed: MANAGERS, body: { is_public: true }, headers: v1 },
    { id: "P4", method: "GET", path: T("/members"), allowed: OWNER },
    { id: "P5", method: "PATCH", path: T(`/members/${x.member}`), allowed: OWNER, body: { role: "admin" }, headers: v1 },
    { id: "P6", method: "GET", path: T("/invitations"), allowed: OWNER },
    { id: "P7", method: "POST", path: T("/invitations"), allowed: OWNER, body: { email: `m-${short()}@prueba.invalid`, role: "operator" } },
    { id: "P8", method: "POST", path: T(`/invitations/${x.invitation}/revoke`), allowed: OWNER },
    { id: "P9", method: "GET", path: T("/support-requests"), allowed: OWNER },
    { id: "P10", method: "POST", path: T(`/support-requests/${x.request}/approve`), allowed: OWNER },
    { id: "P11", method: "POST", path: T(`/support-requests/${x.request}/reject`), allowed: OWNER },
    { id: "P12", method: "POST", path: T(`/support-requests/${x.request}/revoke`), allowed: OWNER },
    { id: "P13", method: "GET", path: T("/audit-logs"), allowed: MANAGERS },
    { id: "C1", method: "GET", path: T("/categories"), allowed: ALL },
    { id: "C2", method: "POST", path: T("/categories"), allowed: MANAGERS, body: { name: `N ${short()}` } },
    { id: "C3", method: "GET", path: T(`/categories/${x.category}`), allowed: ALL },
    { id: "C4", method: "PATCH", path: T(`/categories/${x.category}`), allowed: MANAGERS, body: { name: `Cambiada ${short()}` }, headers: v1 },
    { id: "C5", method: "POST", path: T(`/categories/${x.category}/deactivate`), allowed: MANAGERS, headers: v1 },
    { id: "C6", method: "POST", path: T(`/categories/${x.category}/activate`), allowed: MANAGERS, headers: v1 },
    { id: "C7", method: "GET", path: T(`/products?category_id=${x.category}`), allowed: ALL },
    { id: "C8", method: "POST", path: T("/products"), allowed: MANAGERS, body: { ...direct, name: `Nuevo ${short()}` } },
    { id: "C9", method: "GET", path: T(`/products/${x.product}`), allowed: ALL },
    { id: "C10", method: "PATCH", path: T(`/products/${x.product}`), allowed: MANAGERS, body: { name: `Cambiado ${short()}` }, headers: v1 },
    { id: "C11", method: "POST", path: T(`/products/${x.product}/deactivate`), allowed: MANAGERS, headers: v1 },
    { id: "C12", method: "POST", path: T(`/products/${x.product}/activate`), allowed: MANAGERS, headers: v1 },
    { id: "C13", method: "POST", path: T(`/products/${x.product}/publish`), allowed: MANAGERS, headers: v1 },
    { id: "C14", method: "POST", path: T(`/products/${x.product}/unpublish`), allowed: MANAGERS, headers: v1 },
    { id: "C15", method: "GET", path: T(`/products/${x.variantProduct}/variants`), allowed: ALL },
    { id: "C16", method: "POST", path: T(`/products/${x.variantProduct}/variants`), allowed: MANAGERS, body: { name: `T${short()}`, unit: "unit", quantity_scale: 0, quantity_step: "1", price: "1000" } },
    { id: "C17", method: "GET", path: T(`/products/${x.variantProduct}/variants/${x.variant}`), allowed: ALL },
    { id: "C18", method: "PATCH", path: T(`/products/${x.variantProduct}/variants/${x.variant}`), allowed: MANAGERS, body: { name: `L${short()}` }, headers: v1 },
    { id: "C19", method: "POST", path: T(`/products/${x.variantProduct}/variants/${x.variant}/deactivate`), allowed: MANAGERS, headers: v1 },
    { id: "C20", method: "POST", path: T(`/products/${x.variantProduct}/variants/${x.variant}/activate`), allowed: MANAGERS, headers: v1 },
    { id: "I1", method: "GET", path: T(`/inventory?product_id=${x.product}`), allowed: ALL },
    { id: "I2", method: "POST", path: T("/inventory/adjustments"), allowed: MANAGERS, body: { inventory_id: x.inventory, kind: "adjustment", quantity: "1", reason: "restock" }, headers: { "idempotency-key": `k-${randomUUID()}` } },
    { id: "I3", method: "GET", path: T(`/inventory/movements?inventory_id=${x.inventory}`), allowed: ALL },
    { id: "I4", method: "GET", path: T(`/inventory/${x.inventory}`), allowed: ALL },
    { id: "I5", method: "POST", path: T(`/inventory/${x.inventory}/tracking`), allowed: MANAGERS, body: { mode: "simple", is_available: true }, headers: { "if-match": '"3"' } },
    { id: "I6", method: "POST", path: T(`/inventory/${x.inventory}/availability`), allowed: MANAGERS, body: { is_available: false }, headers: { "if-match": '"3"' } },
  ];
}

async function fingerprint(): Promise<string> {
  const tables = await db.admin<{ t: string }>(`select c.oid::regclass::text t from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id'
                                                 where c.relnamespace = 'app'::regnamespace and c.relkind = 'r' order by 1`);
  const parts: string[] = [];
  for (const { t } of tables) {
    parts.push((await db.admin<{ h: string | null }>(`select md5(string_agg(md5(x::text), ',' order by md5(x::text))) h from ${t} x where tenant_id = $1`, [shop]))[0]?.h ?? "∅");
  }
  parts.push((await db.admin<{ h: string }>("select md5(x::text) h from app.tenants x where id = $1", [shop]))[0]?.h ?? "∅");
  return parts.join("|");
}

beforeAll(async () => {
  db = await createProduct();
  api = startApi(db);
  const owner = await ownerWithShop(db, api);
  shop = owner.shop;
  who.owner = owner;
  for (const role of ["admin", "operator"] as const) {
    const p = await person(db, api);
    await db.admin("insert into app.memberships (tenant_id, user_id, role, status) values ($1, $2, $3, 'active')", [shop, p.a.id, role]);
    const r = await confirm(p);
    if (r.status !== 204) throw new Error(`Confirmación ${role}: ${r.text}`);
    who[role] = p;
  }
  const s = (m: "GET" | "POST" | "PATCH", p: string, body?: object, h: Record<string, string> = {}) => owner.b.send(m, T(p), body, h);
  const category = idOf(await s("POST", "/categories", { name: "Cat M" }), "categoría");
  const direct = { sale_mode: "direct", unit: "unit", quantity_scale: 0, quantity_step: "1", price: "1000" };
  const product = idOf(await s("POST", "/products", { ...direct, category_id: category, name: "Prod M", sku: "M-1" }), "producto");
  const variantProduct = idOf(await s("POST", "/products", { sale_mode: "variants", name: "Var M" }), "con variantes");
  const variant = idOf(await s("POST", `/products/${variantProduct}/variants`, { name: "M", unit: "unit", quantity_scale: 0, quantity_step: "1", price: "1000" }), "variante");
  const inventory = str(first(listIn(ok(await s("GET", `/inventory?product_id=${product}`), "inventario"), "inventory"))["id"]);
  ok(await s("POST", `/inventory/${inventory}/tracking`, { mode: "quantified", quantity: "5" }, v1), "cuantificar");
  ok(await s("POST", "/inventory/adjustments", { inventory_id: inventory, kind: "adjustment", quantity: "1", reason: "restock" }, { "idempotency-key": `k-${randomUUID()}` }), "ajuste");
  const invitation = idOf(await s("POST", "/invitations", { email: `inv-m-${randomUUID().slice(0, 6)}@prueba.invalid`, role: "operator" }), "invitación");
  const member = str(listIn(ok(await s("GET", "/members"), "miembros"), "members").find((m) => m["role"] === "operator")?.["id"]);
  const admin = randomUUID(); const request = randomUUID();
  await db.admin("insert into auth.users (id, name, email) values ($1::uuid, 'Plataforma', $1::text || '@prueba.invalid')", [admin]);
  await db.admin("insert into app.platform_admins (user_id, status) values ($1, 'active')", [admin]);
  await db.admin(`insert into app.support_grants (tenant_id, id, requested_by, reason, scopes, duration_minutes, status, request_expires_at)
                  values ($1, $2, $3, 'motivo', array['settings'], 60, 'requested', now() + interval '1 day')`, [shop, request, admin]);
  x = { category, product, variantProduct, variant, inventory, member, invitation, request };
}, 240_000);

afterAll(async () => {
  write("19-matriz-roles.txt", `${log.join("\n")}\n`);
  await api.close();
  await db.close();
});

describe("auditoría F1 punto 8: matriz de permisos por ruta", () => {
  it("denegadas: Operator y, donde solo vale Owner, también Admin; 403 sin cambios", async () => {
    const denied: string[] = [];
    for (const role of ["operator", "admin"] as const) {
      for (const r of routes().filter((q) => !q.allowed.includes(role))) {
        const before = await fingerprint();
        const a = await who[role]!.b.send(r.method, r.path, r.body, r.headers ?? {});
        const after = await fingerprint();
        log.push(`denegada | ${role} | ${r.id} ${r.method} | ${String(a.status)} ${a.code ?? ""} | sin cambios=${String(before === after)}`);
        if (a.status !== 403 || before !== after) denied.push(`${role} ${r.id}: ${String(a.status)} ${a.code ?? ""} cambios=${String(before !== after)}`);
      }
    }
    expect(denied).toEqual([]);
  }, 300_000);

  it("permitidas: cada rol permitido llega a la operación (ni 401, ni 403, ni 404)", async () => {
    const bad: string[] = [];
    for (const role of ["operator", "admin", "owner"] as const) {
      for (const r of routes().filter((q) => q.allowed.includes(role))) {
        const a = await who[role]!.b.send(r.method, r.path, r.body, r.headers ?? {});
        log.push(`permitida | ${role} | ${r.id} ${r.method} | ${String(a.status)} ${a.code ?? ""}`);
        if ([401, 403, 404].includes(a.status) || a.status >= 500) bad.push(`${role} ${r.id}: ${String(a.status)} ${a.code ?? ""}`);
      }
    }
    expect(bad).toEqual([]);
  }, 300_000);

  it("ninguna ruta del panel cierra o elimina el comercio (ENT-006 §4.3, última fila)", () => {
    const closing = routes().filter((r) => /close|delete|destroy/i.test(r.path));
    log.push(`rutas de cierre o borrado: ${String(closing.length)}`);
    expect(closing).toEqual([]);
  });
});
