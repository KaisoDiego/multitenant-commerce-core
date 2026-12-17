/**
 * Auditoría separada F1, punto 6 (plataforma, soporte y cuenta) y parte del punto 8 (plataforma y soporte separados).
 * Ruta elegida por el usuario para su revisión directa: POST /api/v1/platform/support-requests/:request/read con una
 * solicitud de otro administrador o de otro comercio.
 */
import { evidence } from "../../../../../db/test/audit/evidence.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProduct, type TestDatabase } from "../../../../../db/test/support/database.js";
import { type Answer, type Api, Browser, ownerWithShop, type Person, startApi } from "../../../../api/test/db/support.js";
import { listIn, strOrNull } from "../../../../../db/test/audit/narrow.js";
import { type Admin, adminOf, at, enterPlatform, grantOf, newShop, type Platform, read, REASON, startPlatform } from "../support.js";

const OUT = new URL("../../../../../docs/evidence/f1-audit-20261213/", import.meta.url);
const write = evidence(OUT);

let db: TestDatabase; let api: Api; let platform: Platform;
type Owner = Person & { shop: string };
let A: Owner; let B: Owner; let X: Admin; let Y: Admin;
let grantXB: string; let grantXA: string; let grantYB: string;
const log: string[] = [];
const note = (what: string, r: Answer) => { log.push(`${what} | ${String(r.status)} ${r.code ?? ""}`); return r; };
const denied = (r: Answer) => [401, 403, 404].includes(r.status);

beforeAll(async () => {
  db = await createProduct();
  api = startApi(db);
  platform = startPlatform(db);
  A = await ownerWithShop(db, api);
  B = await ownerWithShop(db, api);
  X = await adminOf(db, api, platform);
  Y = await adminOf(db, api, platform);
  grantXB = await grantOf(X, B.shop, ["settings", "audit"], B);   // aprobada por el Owner de B
  grantXA = await grantOf(X, A.shop, ["settings"]);               // pendiente, sin aprobar
  grantYB = await grantOf(Y, B.shop, ["members"], B);              // de otro administrador, aprobada
}, 180_000);
afterAll(async () => {
  write("17-plataforma-soporte-cuenta.txt", `# Punto 6 y 8: plataforma, soporte y cuenta\n${log.join("\n")}\n`, "utf8");
  await platform.close(); await api.close(); await db.close();
});

describe("ruta elegida (3): lectura de soporte con solicitudes ajenas", () => {
  it("control: X lee lo que B le aprobó", async () => {
    const r = note("X lee su solicitud aprobada de B (settings)", await read(X, grantXB, "settings"));
    expect(r.status).toBe(200);
    expect(r.text).toContain(B.shop);
  });

  it("Y no lee con la solicitud de X, aunque esté aprobada", async () => {
    const r = note("Y lee con la solicitud de X", await read(Y, grantXB, "settings"));
    expect(denied(r)).toBe(true);
    expect(r.text).not.toContain(B.shop);
  });

  it("X no lee con la de Y (otro administrador, otro grupo)", async () => {
    const r = note("X lee con la solicitud de Y", await read(X, grantYB, "members"));
    expect(denied(r)).toBe(true);
  });

  it("X no lee con una solicitud suya sin aprobar (comercio A)", async () => {
    const r = note("X lee su solicitud pendiente de A", await read(X, grantXA, "settings"));
    // Sin aprobar no hay lectura: 409 transition_not_allowed, sin datos.
    expect(denied(r) || (r.status === 409 && r.code === "transition_not_allowed")).toBe(true);
    expect(r.text).not.toContain(A.shop);
  });

  it("X no amplía el grupo: members con una solicitud de settings y audit", async () => {
    const r = note("X lee members con su solicitud de settings/audit", await read(X, grantXB, "members"));
    expect(denied(r)).toBe(true);
  });

  it("cursor manipulado en la lectura de audit: solo entradas del comercio aprobado", async () => {
    const r = note("X lee audit con cursor 999999", await read(X, grantXB, "audit", { cursor: "999999", limit: 500 }));
    expect(r.status).toBe(200);
    const entries = listIn(r.body, "entries");
    expect(entries.length).toBeGreaterThan(0);
    expect(r.text).not.toContain(A.shop);
  });

  it("Y no cierra la solicitud de X; X sí", async () => {
    const r = note("Y cierra la solicitud de X", await Y.b.send("POST", at(`/support-requests/${grantXB}/close`)));
    expect(denied(r)).toBe(true);
    expect(note("X lee después del intento de Y", await read(X, grantXB, "settings")).status).toBe(200);
  });
});

describe("plataforma separada del panel", () => {
  it("un Owner con sesión en la plataforma no es administrador: no lista, no suspende, no crea", async () => {
    if (A.factor === undefined) throw new Error("sin factor");
    const b = await enterPlatform(platform, A.a, A.factor);
    expect(denied(note("Owner A lista comercios en la plataforma", await b.send("GET", at("/tenants"))))).toBe(true);
    expect(denied(note("Owner A suspende el comercio B", await b.send("POST", at(`/tenants/${B.shop}/suspend`), { reason: REASON })))).toBe(true);
    expect(denied(note("Owner A crea un comercio", await b.send("POST", at("/tenants"), newShop(A.a.email))))).toBe(true);
    expect(denied(note("Owner A pide soporte para B", await b.send("POST", at("/support-requests"), { tenant_id: B.shop, scopes: ["settings"], reason: REASON })))).toBe(true);
    expect((await db.admin<{ status: string }>("select status from app.tenants where id = $1", [B.shop]))[0]?.status).toBe("active");
  });

  it("la sesión del panel no sirve en la plataforma, ni la de la plataforma en el panel", async () => {
    const panelCookies = X.panel.copy();
    panelCookies.headers = { ...panelCookies.headers, origin: "http://localhost:3100" };
    const asPlatform = new Browser(platform);
    for (const [k, v] of X.panel.jar) asPlatform.jar.set(k, v);
    asPlatform.headers = X.b.headers;
    expect(denied(note("cookie del panel en la plataforma", await asPlatform.send("GET", at("/tenants"))))).toBe(true);
    const asPanel = new Browser(api);
    for (const [k, v] of X.b.jar) asPanel.jar.set(k, v);
    expect(denied(note("cookie de la plataforma en el panel", await asPanel.send("GET", `/api/v1/tenants/${B.shop}`)))).toBe(true);
  });

  it("un administrador de plataforma no entra como miembro en un comercio por el panel", async () => {
    expect(denied(note("X (panel) pide el comercio B", await X.panel.send("GET", `/api/v1/tenants/${B.shop}`)))).toBe(true);
  });
});

describe("cuenta: identificadores ajenos", () => {
  it("select-tenant con un comercio del que no es miembro", async () => {
    const r = note("Owner A selecciona el comercio B", await A.b.post("select-tenant", { tenant_id: B.shop }));
    expect(denied(r)).toBe(true);
    expect(r.text).not.toContain("Tienda");
  });

  it("revocar la sesión de otra persona no la cierra", async () => {
    const list = await B.b.get("sessions");
    const id = strOrNull(listIn(list.body, "sessions").find((s) => s["current"] === true)?.["id"]) ?? "";
    expect(id).not.toBe("");
    const r = note("Owner A revoca la sesión de B", await A.b.post("sessions/revoke", { session_id: id }));
    log.push(`sesión de B tras el intento | ${String(await B.b.alive())}`);
    expect(await B.b.alive()).toBe(200);
    expect(r.status === 204 || denied(r)).toBe(true);
  });
});
