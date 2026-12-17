/**
 * Auditoría separada F1, punto 10 (R02; bloque 5), muestra justificada:
 * - un Owner sin segundo factor no opera su comercio (ruta protegida) y un Operator sin factor sí lee;
 * - revocar una sesión concreta la anula en otro navegador con la misma cookie;
 * - «cerrar las demás» deja viva solo la actual; cerrar sesión anula la cookie copiada;
 * - cambiar la contraseña cierra las demás sesiones.
 * Elegida porque son las tres vías por las que una sesión robada seguiría sirviendo.
 */
import { evidence } from "../../../../../db/test/audit/evidence.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProduct, type TestDatabase } from "../../../../../db/test/support/database.js";
import { listIn } from "../../../../../db/test/audit/narrow.js";
import { type Api, Browser, person, shopWith, startApi } from "../support.js";

const OUT = new URL("../../../../../docs/evidence/f1-audit-20261213/", import.meta.url);
const write = evidence(OUT);
let db: TestDatabase;
let api: Api;
const log: string[] = [];

beforeAll(async () => { db = await createProduct(); api = startApi(db); }, 120_000);
afterAll(async () => {
  write("21-sesiones.txt", `${log.join("\n")}\n`);
  await api.close();
  await db.close();
});

describe("auditoría F1 punto 10: sesiones y segundo factor", () => {
  it("Owner sin segundo factor: su comercio, denegado; Operator sin factor: lee", async () => {
    const owner = await person(db, api);
    const operator = await person(db, api);
    const shop = await shopWith(db, { [owner.a.id]: "owner", [operator.a.id]: "operator" });
    const o = await owner.b.send("GET", `/api/v1/tenants/${shop}/categories`);
    const w = await owner.b.send("POST", `/api/v1/tenants/${shop}/categories`, { name: "X" });
    const p = await operator.b.send("GET", `/api/v1/tenants/${shop}/categories`);
    const n = (await db.admin<{ n: number }>("select count(*)::int n from app.categories where tenant_id = $1", [shop]))[0]?.n;
    log.push(`owner sin factor: GET ${String(o.status)} ${o.code ?? ""} | POST ${String(w.status)} ${w.code ?? ""} | operator GET ${String(p.status)} | categorías=${String(n)}`);
    expect(o.status).toBe(403);
    expect(w.status).toBe(403);
    expect(p.status).toBe(200);
    expect(n).toBe(0);
  });

  it("revocar una sesión, cerrar las demás y cerrar sesión anulan las cookies copiadas", async () => {
    const p = await person(db, api);
    const stolen = p.b.copy();
    const other = new Browser(api);
    expect((await other.signIn(p.a)).status).toBe(200);
    const list = listIn((await p.b.get("sessions")).body, "sessions");
    const target = list.find((s) => s["current"] === false);
    // Revocar una sesión concreta (la de `other`): deja viva la actual y la copiada (que es la actual).
    const sessionsBefore = list.length;
    const r1 = await p.b.post("sessions/revoke", { session_id: target?.["id"] });
    const a1 = [await p.b.alive(), await stolen.alive(), await other.alive()];
    log.push(`revoke: ${String(r1.status)} | sesiones antes=${String(sessionsBefore)} | vivas actual/copiada/otra=${a1.join("/")}`);
    expect(a1).toEqual([200, 200, 401]);
    // Cerrar las demás: la otra vuelve a entrar y se cierra.
    const again = new Browser(api);
    expect((await again.signIn(p.a)).status).toBe(200);
    const r2 = await p.b.post("sessions/revoke-others");
    const a2 = [await p.b.alive(), await again.alive()];
    log.push(`revoke-others: ${String(r2.status)} | vivas actual/otra=${a2.join("/")}`);
    expect(a2).toEqual([200, 401]);
    // Cerrar sesión: la cookie copiada deja de valer.
    const r3 = await p.b.post("sign-out");
    const a3 = [await p.b.alive(), await stolen.alive()];
    log.push(`sign-out: ${String(r3.status)} | vivas actual/copiada=${a3.join("/")}`);
    expect(a3).toEqual([401, 401]);
  });

  it("cambiar la contraseña cierra las demás sesiones", async () => {
    const p = await person(db, api);
    const other = new Browser(api);
    expect((await other.signIn(p.a)).status).toBe(200);
    const r = await p.b.post("password", { current_password: p.a.password, new_password: `${p.a.password}x9!Q` });
    const a = [await p.b.alive(), await other.alive()];
    log.push(`password: ${String(r.status)} ${r.code ?? ""} | vivas actual/otra=${a.join("/")}`);
    expect(r.status).toBeLessThan(300);
    expect(a[1]).toBe(401);
  });
});
