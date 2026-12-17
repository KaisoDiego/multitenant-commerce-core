import { randomUUID } from "node:crypto";
import { OwnSupportRequestsResponseSchema, TenantSupportListResponseSchema } from "@saas/contracts";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cuttingProxy } from "../../../../db/test/support/cutting-proxy.js";
import { createProduct, type TestDatabase } from "../../../../db/test/support/database.js";
import { type Answer, type Api, confirm, ownerWithShop, type Person, person, SECRETS, startApi } from "../../../api/test/db/support.js";
import { type Admin, adminOf, at, decide, enterPlatform, grantOf, newShop, type Platform, read, readingOf, REASON, startPlatform } from "./support.js";

let db: TestDatabase;
let api: Api;
let platform: Platform;
let admin: Admin;
let owner: Person & { shop: string };
beforeAll(async () => {
  db = await createProduct();
  api = startApi(db);
  platform = startPlatform(db);
  admin = await adminOf(db, api, platform);
  owner = await ownerWithShop(db, api);
  await db.admin("insert into app.integrations (tenant_id, provider, external_id, credentials_ref, status) values ($1, 'whatsapp', 'numero-1', 'ref-secreta', 'active')", [owner.shop]);
});
afterAll(async () => { await platform.close(); await api.close(); await db.close(); });
// Una persona solo puede tener una solicitud abierta por comercio.
afterEach(async () => { await db.admin("update app.support_grants set status = 'closed', closed_at = now() where status in ('requested', 'approved')"); });

const seen = (r: Answer) => [r.status, r.code];
const ALL = ["settings", "members", "integrations", "audit"];
const DENIED = [409, "transition_not_allowed"];
/** Con un permiso retirado mientras dura. */
const broken = async (statement: string, undo: string, work: () => Promise<Answer>): Promise<Answer> => {
  await db.admin(statement);
  try { return await work(); } finally { await db.admin(undo); }
};
interface Attempt { status: string; scope: string; row_count: number | null }
// Sin orden por tiempo: opened_at depende del reloj de la máquina virtual de Docker, que retrocede (A-08, D-KIT-058).
const attempts = async (grant: string) => db.admin<Attempt & Record<string, unknown>>("select status, scope, row_count from app.support_accesses where grant_id = $1 order by scope, status, row_count", [grant]);

describe("recorrido completo", () => {
  it("se pide, un Owner aprueba, se lee solo lo autorizado y todo queda en la auditoría del comercio", async () => {
    const id = await grantOf(admin, owner.shop, ["members", "settings", "integrations", "audit"]);
    expect(seen(await read(admin, id, "members"))).toEqual(DENIED); // sin aprobar
    const url = `/api/v1/tenants/${owner.shop}/support-requests`;
    const [request] = TenantSupportListResponseSchema.parse((await owner.b.send("GET", url)).body).requests;
    expect(request).toMatchObject({ id, requested_by: { id: admin.a.id, name: "Persona de Prueba" }, scopes: ALL.toSorted(), duration_minutes: 60, status: "requested", reason: REASON });
    expect((await decide(owner, owner.shop, id, "approve")).status).toBe(204);

    const settings = readingOf(await read(admin, id, "settings"));
    expect(settings).toMatchObject({ scope: "settings", tenant_id: owner.shop, settings: [{ id: owner.shop, name: "Tienda" }] });
    const members = await read(admin, id, "members");
    expect(readingOf(members)).toMatchObject({ scope: "members", members: [{ user_id: owner.a.id, role: "owner" }] });
    expect(members.text).not.toContain(owner.a.email);
    expect(members.body).toMatchObject({ limit_reached: false });
    expect((await read(admin, id, "members", { limit: 1 })).body).toMatchObject({ limit_reached: true });
    const integrations = await read(admin, id, "integrations");
    expect(readingOf(integrations)).toMatchObject({ scope: "integrations", integrations: [{ external_id: "numero-1" }] });
    expect(integrations.text).not.toContain("ref-secreta");

    const first = readingOf(await read(admin, id, "audit", { limit: 2 }));
    if (first.scope !== "audit") throw new Error("grupo equivocado");
    expect(first.entries.map((e) => e.action)).toEqual(["support.opened", "support.closed"]); // este intento ya consta al leer
    const second = readingOf(await read(admin, id, "audit", { limit: 2, cursor: first.next_cursor }));
    expect(second.scope === "audit" && second.entries.every((e) => e.number < Number(first.next_cursor))).toBe(true);

    expect(await attempts(id)).toEqual([["audit", 2], ["audit", 2], ["integrations", 1], ["members", 1], ["members", 1], ["settings", 1]].map(([scope, row_count]) => ({ status: "completed", scope, row_count })));
    // El Owner ve cada consulta: quién, cuándo, qué grupo y en qué petición.
    const logs = await owner.b.send("GET", `/api/v1/tenants/${owner.shop}/audit-logs`);
    expect(logs.text).toContain(String(members.headers["x-request-id"]));
    expect(logs.text).toContain(`"actor_id":"${admin.a.id}"`);

    expect((await admin.b.send("POST", at(`/support-requests/${id}/close`))).status).toBe(204);
    expect(seen(await read(admin, id, "members"))).toEqual(DENIED);
    const mine = OwnSupportRequestsResponseSchema.parse((await admin.b.send("GET", at("/support-requests"))).body).requests;
    expect(mine.find((g) => g.id === id)).toMatchObject({ status: "closed", tenant_id: owner.shop });
  });
});

describe("B6-13 y B6-14 denegaciones por la ruta real", () => {
  it("rechazada, revocada, vencida, caducada sin responder o de otra persona", async () => {
    const rejected = await grantOf(admin, owner.shop, ["members"]);
    expect((await decide(owner, owner.shop, rejected, "reject")).status).toBe(204);
    expect(seen(await read(admin, rejected, "members"))).toEqual(DENIED);

    const revoked = await grantOf(admin, owner.shop, ["members"], owner);
    expect((await read(admin, revoked, "members")).status).toBe(200);
    expect((await decide(owner, owner.shop, revoked, "revoke")).status).toBe(204);
    expect(seen(await read(admin, revoked, "members"))).toEqual(DENIED);

    const expired = await grantOf(admin, owner.shop, ["members"], owner);
    const colleague = await adminOf(db, api, platform);
    expect(seen(await read(colleague, expired, "members"))).toEqual([404, "not_found"]); // ni siquiera otro administrador
    await db.admin(`update app.support_grants set created_at = created_at - interval '61 minutes', decided_at = decided_at - interval '61 minutes',
      expires_at = expires_at - interval '61 minutes' where id = $1`, [expired]);
    expect(seen(await read(admin, expired, "members"))).toEqual(DENIED);

    const unanswered = await grantOf(admin, owner.shop, ["members"]);
    await db.admin("update app.support_grants set created_at = created_at - interval '25 hours', request_expires_at = request_expires_at - interval '25 hours' where id = $1", [unanswered]);
    expect(seen(await decide(owner, owner.shop, unanswered, "approve"))).toEqual(DENIED);
    const listed = TenantSupportListResponseSchema.parse((await owner.b.send("GET", `/api/v1/tenants/${owner.shop}/support-requests`)).body).requests;
    expect(Object.fromEntries(listed.map((r) => [r.id, r.status]))).toMatchObject({ [rejected]: "rejected", [revoked]: "closed", [expired]: "expired", [unanswered]: "expired" });
    for (const id of [rejected, expired, unanswered]) expect(await attempts(id)).toEqual([]);
  });

  it("un grupo no autorizado, y un comercio ajeno para quien aprueba", async () => {
    const id = await grantOf(admin, owner.shop, ["settings"], owner);
    for (const scope of ["members", "integrations", "audit"]) expect((await read(admin, id, scope)).status, scope).toBe(403);
    expect(seen(await read(admin, id, "orders"))).toEqual([400, "invalid_input"]);
    const stranger = await ownerWithShop(db, api);
    for (const action of ["approve", "reject", "revoke"] as const) {
      expect(seen(await decide(stranger, owner.shop, id, action))).toEqual([404, "not_found"]); // no es miembro
      expect(seen(await decide(stranger, stranger.shop, id, action))).toEqual([404, "not_found"]); // desde su propio comercio
    }
    expect((await read(admin, id, "settings")).status).toBe(200); // sigue vigente
  });

  it("solo un Owner con la identidad confirmada decide; ni Admin ni Operador ven las solicitudes", async () => {
    const id = await grantOf(admin, owner.shop, ["settings"]);
    for (const role of ["admin", "operator"]) {
      const p = await person(db, api, true);
      await db.admin("insert into app.memberships (tenant_id, user_id, role, status) values ($1, $2, $3, 'active')", [owner.shop, p.a.id, role]);
      await confirm(p);
      expect(seen(await p.b.send("GET", `/api/v1/tenants/${owner.shop}/support-requests`))).toEqual([403, "permission_denied"]);
      expect(seen(await decide(p, owner.shop, id, "approve"))).toEqual([403, "permission_denied"]);
    }
    await db.admin("update auth.sessions set confirmed_at = null where user_id = $1", [owner.a.id]);
    for (const action of ["approve", "reject", "revoke"] as const) expect(seen(await decide(owner, owner.shop, id, action))).toEqual([403, "identity_confirmation_required"]);
    expect((await confirm(owner)).status).toBe(204);
    expect((await decide(owner, owner.shop, id, "approve")).status).toBe(204);
    expect(seen(await decide(owner, owner.shop, id, "approve"))).toEqual(DENIED); // ya decidida: el plazo no se renueva
  });

  it("B6-15 quien pide no aprueba su solicitud, aunque sea Owner; ni amplía grupos o plazo", async () => {
    await db.admin("insert into app.memberships (tenant_id, user_id, role, status) values ($1, $2, 'owner', 'active')", [owner.shop, admin.a.id]);
    await confirm({ a: admin.a, b: admin.panel, factor: admin.factor });
    const id = await grantOf(admin, owner.shop, ["settings"]);
    expect(seen(await decide({ b: admin.panel }, owner.shop, id, "approve"))).toEqual([403, "own_request"]);
    await db.admin("delete from app.memberships where tenant_id = $1 and user_id = $2", [owner.shop, admin.a.id]);
    // El cuerpo no admite nada: se aprueba lo que se pidió.
    expect(seen(await owner.b.send("POST", `/api/v1/tenants/${owner.shop}/support-requests/${id}/approve`, { scopes: ALL, duration_minutes: 240 }))).toEqual([400, "invalid_input"]);
    for (const bad of [{ duration_minutes: 241 }, { duration_minutes: 0 }, { scopes: [] }, { scopes: ["orders"] }, { reason: "" }, { approved: true }]) {
      expect(seen(await admin.b.send("POST", at("/support-requests"), { tenant_id: owner.shop, scopes: ["settings"], reason: REASON, ...bad })), JSON.stringify(bad)).toEqual([400, "invalid_input"]);
    }
    expect(seen(await admin.b.send("POST", at("/support-requests"), { tenant_id: randomUUID(), scopes: ["settings"], reason: REASON }))).toEqual([404, "not_found"]);
    expect(seen(await admin.b.send("POST", at("/support-requests"), { tenant_id: owner.shop, scopes: ["members"], reason: REASON }))).toEqual(DENIED); // una a la vez
  });
});

describe("B6-30 registro previo y fallos", () => {
  let grant: string;
  beforeEach(async () => { grant = await grantOf(admin, owner.shop, ["members"], owner); });

  it("sin poder registrar, no se lee nada", async () => {
    const r = await broken("revoke insert on app.audit_logs from saas_guard", "grant insert on app.audit_logs to saas_guard", async () => read(admin, grant, "members"));
    expect([r.status, r.text.includes(owner.a.id), await attempts(grant)]).toEqual([500, false, []]);
  });

  it("si la lectura falla, el intento queda con su resultado", async () => {
    const r = await broken("revoke select on app.memberships from saas_support", "grant select (tenant_id, id, user_id, role, status, version, created_at) on app.memberships to saas_support", async () => read(admin, grant, "members"));
    expect([r.status, await attempts(grant)]).toEqual([500, [{ status: "failed", scope: "members", row_count: null }]]);
    expect((await read(admin, grant, "members")).status).toBe(200); // la autorización no se gasta
  });

  it("si no se puede anotar el resultado, los datos no se entregan; a los cinco minutos, resultado desconocido", async () => {
    const signature = "guard.close_support_access(uuid, text, integer, uuid)";
    const r = await broken(`revoke execute on function ${signature} from saas_platform`, `grant execute on function ${signature} to saas_platform`, async () => read(admin, grant, "members"));
    expect([...seen(r), r.text.includes(owner.a.id)]).toEqual([503, "support_result_not_recorded", false]);
    expect(await attempts(grant)).toEqual([{ status: "open", scope: "members", row_count: null }]);
    expect(await platform.reconcile()).toBe(0); // reciente
    await db.admin("update app.support_accesses set opened_at = opened_at - interval '6 minutes' where grant_id = $1", [grant]);
    expect([await platform.reconcile(), await platform.reconcile()]).toEqual([1, 0]);
    expect(await attempts(grant)).toEqual([{ status: "unknown", scope: "members", row_count: null }]);
  });

  it("conexión perdida justo al confirmar el registro: no se entrega nada y el intento consta", async () => {
    const proxy = await cuttingProxy(db.url("saas_platform"));
    const cut = startPlatform(db, { platform: proxy.url });
    const b = await enterPlatform(cut, admin.a, admin.factor);
    proxy.cutNextCommit(); // la primera transacción explícita de la lectura es la del registro
    const r = await read({ b }, grant, "members");
    expect([proxy.cuts(), r.status, r.text.includes(owner.a.id)]).toEqual([1, 503, false]);
    expect(await attempts(grant)).toEqual([{ status: "failed", scope: "members", row_count: null }]);
    await cut.close();
    await proxy.close();
  });

  it("conexión lectora perdida al terminar: los datos no se entregan y queda como fallida", async () => {
    const proxy = await cuttingProxy(db.url("saas_support"));
    const cut = startPlatform(db, { support: proxy.url });
    const b = await enterPlatform(cut, admin.a, admin.factor);
    proxy.cutNextCommit();
    const r = await read({ b }, grant, "members");
    expect([proxy.cuts(), r.status, r.text.includes(owner.a.id)]).toEqual([1, 500, false]);
    expect(await attempts(grant)).toEqual([{ status: "failed", scope: "members", row_count: null }]);
    await cut.close();
    await proxy.close();
  });

  it("toda respuesta con datos tiene un intento confirmado antes de leer", async () => {
    const answers = await Promise.all(Array.from({ length: 20 }, async () => read(admin, grant, "members")));
    const ids = answers.map((r) => readingOf(r).access_id);
    expect(new Set(ids).size).toBe(20);
    const rows = await db.admin<{ id: string }>("select id from app.support_accesses where grant_id = $1 and status = 'completed'", [grant]);
    expect(rows.map((r) => r.id).toSorted()).toEqual(ids.toSorted());
    expect(await db.admin("select 1 from app.audit_logs where object_id = any($1::uuid[]) and action = 'support.opened'", [ids])).toHaveLength(20);
  });
});

describe("revocación con consultas en curso", () => {
  it.each(["revoke", "suspend"] as const)("ninguna consulta enviada después de %s devuelve datos", async (how) => {
    const shop = await ownerWithShop(db, api);
    const grant = await grantOf(admin, shop.shop, ["members"], shop);
    let done = false;
    const readers = Promise.all(Array.from({ length: 4 }, async () => {
      const late: number[] = [];
      for (let i = 0; i < 15; i++) {
        const after = done;
        const { status } = await read(admin, grant, "members");
        if (after) late.push(status);
      }
      return late;
    }));
    const r = how === "revoke" ? await decide(shop, shop.shop, grant, "revoke") : await admin.b.send("POST", at(`/tenants/${shop.shop}/suspend`), { reason: REASON });
    expect(r.status).toBe(204);
    done = true;
    const late = (await readers).flat();
    expect(late.length).toBeGreaterThan(0);
    expect(late.every((s) => s === 409)).toBe(true);
    expect(await db.admin("select 1 from app.support_accesses where grant_id = $1 and status = 'open'", [grant])).toEqual([]);
  });
});

describe("B6-19 respuestas, registros y auditoría", () => {
  const METHODS = ["log", "info", "warn", "error", "debug"] as const;
  it("sin contraseñas, códigos, correos ni secretos, salvo la entrega única", async () => {
    for (const m of METHODS) vi.spyOn(console, m);
    const email = `${randomUUID()}@prueba.invalid`;
    const name = "Nombre Reservado";
    const made = await admin.b.send("POST", at("/users"), { email, name, reason: REASON });
    const password = /"password":"([^"]+)"/.exec(made.text)?.[1] ?? "";
    expect(password.length).toBeGreaterThanOrEqual(24);
    const grant = await grantOf(admin, owner.shop, ALL, owner);
    const answers = [
      await admin.b.send("POST", at("/users"), { email, name, reason: REASON }), await admin.b.send("POST", at("/tenants"), newShop(email)),
      await admin.b.send("POST", at("/users/suspend"), { email, reason: REASON }), await admin.b.send("POST", at("/users/reactivate"), { email, reason: REASON }),
      await admin.b.send("GET", at("/tenants")), await admin.b.send("GET", at("/support-requests")),
      ...await Promise.all(ALL.map(async (scope) => read(admin, grant, scope))),
      await owner.b.send("GET", `/api/v1/tenants/${owner.shop}/support-requests`),
    ];
    expect(answers.map((r) => r.status)).toEqual([409, 201, 200, 200, 200, 200, 200, 200, 200, 200, 200]);
    const tokens = (await db.admin<{ token: string }>("select token from auth.sessions")).map((r) => r.token);
    const secrets = [password, admin.a.password, email, admin.a.email, name, "ref-secreta", ...SECRETS.map((s) => s.value), ...tokens];
    for (const [i, r] of answers.entries()) for (const s of secrets) expect(r.text, String(i)).not.toContain(s);
    for (const r of [made, ...answers]) expect(r.headers["cache-control"]).toBe("no-store");
    const stored = (await db.admin<{ l: string }>(`select to_json(l)::text l from app.audit_logs l union all select to_json(g)::text from app.support_grants g
      union all select to_json(a)::text from app.support_accesses a union all select to_json(o)::text from app.account_operations o`)).map((r) => r.l).join("\n");
    for (const place of [platform.log(), stored]) for (const s of [...secrets, "@prueba"]) expect(place).not.toContain(s);
    const written = METHODS.flatMap((m) => vi.mocked(console[m]).mock.calls);
    vi.restoreAllMocks();
    expect(written).toEqual([]);
  });
});
