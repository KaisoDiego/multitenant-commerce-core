import { randomUUID } from "node:crypto";
import { CreateAccountResponseSchema, CreatedResponseSchema, SessionResponseSchema, SuspendUserResponseSchema, TenantListResponseSchema } from "@saas/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProduct, type TestDatabase } from "../../../../db/test/support/database.js";
import { type Answer, type Api, Browser, createAccount, ownerWithShop, person, shopWith, startApi, totp } from "../../../api/test/db/support.js";
import { type Admin, adminOf, at, confirmPlatform, enterPlatform, grantOf, newShop, type Platform, platformBrowser, read, REASON, startPlatform } from "./support.js";

let db: TestDatabase;
let api: Api;
let platform: Platform;
let admin: Admin;
beforeAll(async () => {
  db = await createProduct();
  api = startApi(db);
  platform = startPlatform(db);
  admin = await adminOf(db, api, platform);
});
afterAll(async () => { await platform.close(); await api.close(); await db.close(); });

const seen = (r: Answer) => [r.status, r.code];
const NOBODY = "00000000-0000-4000-8000-000000000001";
const newEmail = () => `${randomUUID()}@prueba.invalid`;

/** Todas las rutas privadas. `confirmed`: exigen además identidad confirmada (ajuste A2). */
const ROUTES: readonly { method: "GET" | "POST"; path: string; body?: object; confirmed?: true }[] = [
  { method: "GET", path: "/auth/session" },
  { method: "GET", path: "/tenants" },
  { method: "POST", path: "/tenants", body: newShop("nadie@prueba.invalid"), confirmed: true },
  { method: "POST", path: `/tenants/${NOBODY}/suspend`, body: { reason: REASON }, confirmed: true },
  { method: "POST", path: `/tenants/${NOBODY}/reactivate`, body: { reason: REASON }, confirmed: true },
  { method: "POST", path: "/users", body: { email: "nadie@prueba.invalid", name: "Nadie", reason: REASON }, confirmed: true },
  { method: "POST", path: "/users/suspend", body: { email: "nadie@prueba.invalid", reason: REASON }, confirmed: true },
  { method: "POST", path: "/users/reactivate", body: { email: "nadie@prueba.invalid", reason: REASON }, confirmed: true },
  { method: "GET", path: "/support-requests" },
  { method: "POST", path: "/support-requests", body: { tenant_id: NOBODY, scopes: ["members"], reason: REASON }, confirmed: true },
  { method: "POST", path: `/support-requests/${NOBODY}/close` },
  { method: "POST", path: `/support-requests/${NOBODY}/read`, body: { scope: "members" } },
];
const send = async (b: Browser, r: (typeof ROUTES)[number]) => b.send(r.method, at(r.path), r.body);
async function all(b: Browser, expected: unknown, routes = ROUTES): Promise<void> {
  for (const r of routes) expect(seen(await send(b, r)), `${r.method} ${r.path}`).toEqual(expected);
}

describe("B6-11 quién entra en la plataforma", () => {
  it("la lista de rutas de esta prueba está completa", () => {
    const printed = platform.app.printRoutes({ commonPrefix: false }).match(/\([A-Z, ]+\)/g) ?? [];
    const methods = printed.flatMap((p) => p.slice(1, -1).split(", ")).filter((m) => m !== "HEAD");
    // Más dos de salud y cuatro de entrar, segundo factor, salir y confirmar.
    expect(methods).toHaveLength(ROUTES.length + 6);
  });

  it("sin sesión, con la del panel, sin segundo factor o sin ser administrador: nada", async () => {
    await all(platformBrowser(platform), [401, "not_authenticated"]);

    // La cookie del panel, tal cual y con el nombre que usa la plataforma.
    const panel = platformBrowser(platform);
    const renamed = platformBrowser(platform);
    for (const [k, v] of admin.panel.jar) {
      panel.jar.set(k, v);
      renamed.jar.set(k.replace("saas.", "saas-platform."), v);
    }
    expect([...renamed.jar.keys()]).toEqual(["__Secure-saas-platform.session_token"]);
    expect(await admin.panel.alive()).toBe(200);
    await all(panel, [401, "not_authenticated"]);
    await all(renamed, [401, "not_authenticated"]);

    const ordinary = await person(db, api, true);
    if (ordinary.factor === undefined) throw new Error("falta el factor");
    const outsider = await enterPlatform(platform, ordinary.a, ordinary.factor);
    expect((await confirmPlatform(outsider, ordinary.a, ordinary.factor)).status).toBe(204);
    await all(outsider, [403, "permission_denied"]);

    // Administrador que nunca activó el segundo factor.
    const single = await createAccount(db);
    await db.admin("insert into app.platform_admins (user_id, status) values ($1, 'active')", [single.id]);
    const b = platformBrowser(platform);
    expect((await b.send("POST", at("/auth/sign-in"), { email: single.email, password: single.password })).text).toBe('{"status":"signed_in"}');
    await all(b, [403, "second_factor_required"]);
  });

  it("y al revés: la sesión de la plataforma no vale en la API", async () => {
    const b = new Browser(api);
    for (const [k, v] of admin.b.jar) {
      b.jar.set(k, v);
      b.jar.set(k.replace("saas-platform.", "saas."), v);
    }
    expect(await b.alive()).toBe(401);
    expect((await b.send("GET", `/api/v1/tenants/${NOBODY}/members`)).status).toBe(401);
    // Y la API no tiene ninguna de sus rutas.
    for (const r of ROUTES) expect((await admin.panel.send(r.method, at(r.path), r.body)).code, r.path).toBe("route_not_found");
  });

  it("a medio entrar, sin el segundo factor, no hay sesión", async () => {
    const b = platformBrowser(platform);
    await b.send("POST", at("/auth/sign-in"), { email: admin.a.email, password: admin.a.password });
    await all(b, [401, "not_authenticated"]);
    // Ese paso intermedio tampoco se puede terminar en el panel.
    const panel = new Browser(api);
    for (const [k, v] of b.jar) panel.jar.set(k.replace("saas-platform.", "saas."), v);
    const crossed = await panel.post("second-factor", { method: "totp", code: totp(admin.factor.secret) });
    if (crossed.status === 204) expect((await panel.get("session")).text).toContain(admin.a.id); // la sesión que nace es del panel, no de la plataforma
    const back = platformBrowser(platform);
    for (const [k, v] of panel.jar) back.jar.set(k.replace("saas.", "saas-platform."), v);
    await all(back, [401, "not_authenticated"]);
  });

  it("lo sensible exige identidad confirmada; lo demás, no", async () => {
    const { b, a, factor } = await adminOf(db, api, platform, false);
    await all(b, [403, "identity_confirmation_required"], ROUTES.filter((r) => r.confirmed));
    for (const r of ROUTES.filter((x) => !x.confirmed)) expect((await send(b, r)).code, r.path).not.toBe("identity_confirmation_required");
    expect((await b.send("POST", at("/auth/confirm"), { password: a.password })).status).toBe(401); // el segundo factor también
    expect((await confirmPlatform(b, a, factor)).status).toBe(204);
    expect((await b.send("POST", at("/users"), { email: newEmail(), name: "Otra", reason: REASON })).status).toBe(201);
    await db.admin("update auth.sessions set confirmed_at = now() - interval '11 minutes' where user_id = $1", [a.id]);
    await all(b, [403, "identity_confirmation_required"], ROUTES.filter((r) => r.confirmed));
  });

  it("retirado o suspendido, con la sesión abierta: rechazado en la petición siguiente", async () => {
    const [removed, suspended] = [await adminOf(db, api, platform), await adminOf(db, api, platform)];
    expect((await send(removed.b, { method: "GET", path: "/tenants" })).status).toBe(200);
    await db.admin("select guard.set_platform_admin($1, false, 'Motivo', gen_random_uuid())", [removed.a.id]);
    await all(removed.b, [403, "permission_denied"]);
    expect((await admin.b.send("POST", at("/users/suspend"), { email: suspended.a.email, reason: REASON })).status).toBe(200);
    await all(suspended.b, [401, "not_authenticated"]);
    expect((await suspended.panel.get("session")).status).toBe(401);
  });

  it("toda escritura exige un origen permitido, con cookie o sin ella", async () => {
    for (const origin of ["https://panel.prueba.invalid", "http://localhost:9999", "null"]) {
      const b = platformBrowser(platform);
      for (const [k, v] of admin.b.jar) b.jar.set(k, v);
      b.headers = { ...b.headers, origin };
      await all(b, [403, "origin_not_allowed"], ROUTES.filter((r) => r.method === "POST"));
    }
  });
});

describe("comercios", () => {
  it("cuenta, comercio y primer Owner; el Owner entra al panel y es el único", async () => {
    const email = newEmail();
    const made = await admin.b.send("POST", at("/users"), { email, name: "Dueña", reason: REASON });
    expect(made.status).toBe(201);
    const { user_id: ownerId, password } = CreateAccountResponseSchema.parse(made.body);
    const shop = newShop(email);
    const created = await admin.b.send("POST", at("/tenants"), shop);
    expect(created.status).toBe(201);
    const { id } = CreatedResponseSchema.parse(created.body);

    const b = new Browser(api);
    expect((await b.signIn({ id: ownerId, email, password })).status).toBe(200);
    expect(SessionResponseSchema.parse((await b.get("session")).body)).toMatchObject({ memberships: [{ tenant_id: id, role: "owner" }] });
    // Debe activar el segundo factor antes de operar.
    expect((await b.send("GET", `/api/v1/tenants/${id}/members`)).code).toBe("second_factor_required");

    expect(await db.admin("select action, actor_id, reason, request_id::text from app.audit_logs where tenant_id = $1 and action = 'tenant.created'", [id]))
      .toEqual([{ action: "tenant.created", actor_id: admin.a.id, reason: REASON, request_id: created.headers["x-request-id"] }]);
    expect(await db.admin("select distinct actor_id, reason, request_id::text from app.audit_logs where object_id = $1 and action = 'account.created' and result = 'started'", [ownerId]))
      .toEqual([{ actor_id: admin.a.id, reason: REASON, request_id: made.headers["x-request-id"] }]);

    // Repetir el alta con otro dueño no le añade un Owner.
    const other = await createAccount(db);
    expect(seen(await admin.b.send("POST", at("/tenants"), { ...shop, owner_email: other.email }))).toEqual([409, "slug_in_use"]);
    expect(await db.admin("select user_id from app.memberships where tenant_id = $1", [id])).toEqual([{ user_id: ownerId }]);
  });

  it("si el comercio no se crea, no queda nada a medias y la cuenta sigue sirviendo", async () => {
    const a = await createAccount(db);
    const shop = newShop(a.email);
    for (const [change, expected] of [
      [{ owner_email: newEmail() }, [404, "account_not_found"]], [{ timezone: "Marte/Olimpo" }, [400, "invalid_value"]], [{ slug: "Con Espacios" }, [400, "invalid_input"]],
      [{ reason: "llamar a ana@prueba.invalid" }, [400, "invalid_input"]], [{ reason: undefined }, [400, "invalid_input"]], [{ role: "owner" }, [400, "invalid_input"]],
    ] as const) expect(seen(await admin.b.send("POST", at("/tenants"), { ...shop, ...change })), JSON.stringify(change)).toEqual(expected);
    await db.admin("revoke insert on app.audit_logs from saas_guard");
    const failed = await admin.b.send("POST", at("/tenants"), shop);
    await db.admin("grant insert on app.audit_logs to saas_guard");
    expect([failed.status, await db.admin("select 1 from app.tenants where slug = $1", [shop.slug]), await db.admin("select 1 from app.memberships where user_id = $1", [a.id])]).toEqual([500, [], []]);
    expect((await admin.b.send("POST", at("/tenants"), shop)).status).toBe(201);
  });

  it("la lista solo muestra lo previsto, por páginas", async () => {
    const owner = await createAccount(db);
    for (let i = 0; i < 3; i++) await shopWith(db, { [owner.id]: "owner" });
    const found: string[] = [];
    let cursor: string | null = null;
    do {
      const r: Answer = await admin.b.send("GET", at(`/tenants?limit=2${cursor === null ? "" : `&cursor=${cursor}`}`));
      const page = TenantListResponseSchema.parse(r.body);
      found.push(...page.tenants.map((t) => t.slug));
      cursor = page.next_cursor;
    } while (cursor !== null);
    const slugs = (await db.admin<{ slug: string }>("select slug from app.tenants")).map((r) => r.slug);
    expect(found.toSorted()).toEqual(slugs.toSorted());
    expect(new Set(found).size).toBe(found.length);
  });

  it("B6-12 suspender: las sesiones abiertas y las peticiones a la vez dejan de poder; reactivar devuelve lo mismo, menos lo revocado", async () => {
    const owner = await ownerWithShop(db, api);
    const url = `/api/v1/tenants/${owner.shop}`;
    const operator = await person(db, api);
    await db.admin("insert into app.memberships (tenant_id, user_id, role, status) values ($1, $2, 'operator', 'revoked')", [owner.shop, operator.a.id]);
    const grant = await grantOf(admin, owner.shop, ["members"], owner);
    expect((await read(admin, grant, "members")).status).toBe(200);

    let done = false;
    const during = Promise.all(Array.from({ length: 6 }, async () => {
      const after: number[] = [];
      for (let i = 0; i < 12; i++) {
        const late = done; // la suspensión ya había respondido cuando se envió esta petición
        const { status } = await owner.b.send("GET", `${url}/members`);
        if (late) after.push(status);
      }
      return after;
    }));
    expect((await admin.b.send("POST", at(`/tenants/${owner.shop}/suspend`), { reason: REASON })).status).toBe(204);
    done = true;
    const late = (await during).flat();
    expect(late.length).toBeGreaterThan(0);
    expect(late.every((s) => s === 404)).toBe(true);
    expect((await read(admin, grant, "members")).status).toBe(409);
    expect(seen(await admin.b.send("POST", at(`/tenants/${owner.shop}/suspend`), { reason: REASON }))).toEqual([409, "transition_not_allowed"]);

    const back = await admin.b.send("POST", at(`/tenants/${owner.shop}/reactivate`), { reason: REASON });
    expect(back.status).toBe(204);
    expect((await owner.b.send("GET", `${url}/members`)).status).toBe(200);
    expect((await operator.b.send("GET", url)).status).toBe(404); // sigue revocado
    expect((await read(admin, grant, "members")).status).toBe(409); // el soporte no vuelve
    expect(await db.admin("select action, actor_id, reason from app.audit_logs where tenant_id = $1 and action in ('tenant.suspended', 'tenant.reactivated') order by number", [owner.shop]))
      .toEqual(["tenant.suspended", "tenant.reactivated"].map((action) => ({ action, actor_id: admin.a.id, reason: REASON })));
  });
});

describe("usuarios", () => {
  it("suspender cierra todas sus sesiones y avisa de los comercios sin dueño; reactivar no las devuelve", async () => {
    const owner = await ownerWithShop(db, api);
    const other = new Browser(api);
    await other.signIn(owner.a);
    const r = await admin.b.send("POST", at("/users/suspend"), { email: owner.a.email, reason: REASON });
    expect(SuspendUserResponseSchema.parse(r.body)).toEqual({ user_id: owner.a.id, tenants_without_owner: [owner.shop] });
    expect([await owner.b.alive(), (await new Browser(api).signIn(owner.a)).status]).toEqual([401, 401]);
    expect((await owner.b.send("GET", `/api/v1/tenants/${owner.shop}`)).status).toBe(401);
    expect((await admin.b.send("POST", at("/users/reactivate"), { email: owner.a.email, reason: REASON })).status).toBe(200);
    expect(await owner.b.alive()).toBe(401);
    expect((await new Browser(api).signIn(owner.a)).status).toBe(200);
    expect(await db.admin("select distinct action, actor_id, reason from app.audit_logs where object_id = $1 and action like 'user.%' and reason is not null order by action", [owner.a.id]))
      .toEqual(["user.reactivated", "user.suspended"].map((action) => ({ action, actor_id: admin.a.id, reason: REASON })));
  });

  it("un correo en uso no crea otra cuenta ni cambia su contraseña", async () => {
    const a = await createAccount(db);
    expect(seen(await admin.b.send("POST", at("/users"), { email: a.email.toUpperCase(), name: "Otra", reason: REASON }))).toEqual([409, "email_in_use"]);
    expect((await new Browser(api).signIn(a)).status).toBe(200);
  });

  it("la plataforma no restablece contraseñas ni retira factores: solo el comando del servidor", async () => {
    const a = await createAccount(db);
    for (const path of ["/users/reset-password", "/users/remove-second-factor", "/users/password", "/admins", `/tenants/${NOBODY}/members`]) {
      expect((await admin.b.send("POST", at(path), { email: a.email, reason: REASON })).code).toBe("route_not_found");
    }
    for (const action of ["account.password_reset", "account.second_factor_removed"] as const) {
      await expect(platform.database.accountOperations.begin({ id: randomUUID(), action, userId: a.id, actorId: admin.a.id, reason: REASON })).rejects.toMatchObject({ code: "operation_not_allowed" });
    }
  });
});
