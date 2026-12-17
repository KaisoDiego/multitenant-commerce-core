import { randomUUID } from "node:crypto";
import {
  AcceptInvitationResponseSchema, AuditLogResponseSchema, CreateInvitationResponseSchema, InvitationListResponseSchema, InvitationPreviewResponseSchema,
  MemberListResponseSchema, MemberSchema, SelectTenantResponseSchema, SessionResponseSchema, TenantResponseSchema,
} from "@saas/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProduct, type TestDatabase } from "../../../../db/test/support/database.js";
import { type Account, type Answer, type Api, Browser, confirm, createAccount, ownerWithShop, type Person, person, type Role, shopWith, startApi, totp } from "./support.js";

let db: TestDatabase;
let api: Api;
beforeAll(async () => { db = await createProduct(); api = startApi(db); });
afterAll(async () => { await api.close(); await db.close(); });

const url = (shop: string, rest = "") => `/api/v1/tenants/${shop}${rest}`;
const seen = (r: Answer) => [r.status, r.code];
const join = async (shop: string, user: string, role: Role) =>
  db.admin("insert into app.memberships (tenant_id, user_id, role, status) values ($1, $2, $3, 'active')", [shop, user, role]);
const membershipOf = async (shop: string, user: string) =>
  (await db.admin<{ id: string; role: string; status: string; version: number }>("select id, role, status, version from app.memberships where tenant_id = $1 and user_id = $2", [shop, user]))[0];
const invite = async (p: Person & { shop: string }, email: string, role: Role = "admin") => {
  const r = await p.b.send("POST", url(p.shop, "/invitations"), { email, role });
  expect(r.status).toBe(201);
  return CreateInvitationResponseSchema.parse(r.body);
};
const actionsOf = async (shop: string) => (await db.admin<{ action: string }>("select action from app.audit_logs where tenant_id = $1 order by number", [shop])).map((l) => l.action);
const usersWith = async (email: string) => db.admin<{ id: string; email_verified: boolean }>("select id, email_verified from auth.users where email = $1", [email]);
const newEmail = () => `${randomUUID()}@prueba.invalid`;

const accept = async (b: Browser, token: string, account?: object) => b.post("invitations/accept", { token, ...(account ? { account } : {}) });

describe("B6-02 cada ruta con cada rol, sin membresía y en otro comercio", () => {
  /** Estado esperado para dueño, administrador y operador. */
  const ROUTES: [method: "GET" | "POST" | "PATCH", rest: string, body: object | undefined, expected: [number, number, number]][] = [
    ["GET", "", undefined, [200, 200, 200]],
    ["PATCH", "", { name: "Otro nombre" }, [200, 200, 403]],
    ["GET", "/members", undefined, [200, 403, 403]],
    ["PATCH", "/members/:member", { role: "operator" }, [200, 403, 403]],
    ["GET", "/invitations", undefined, [200, 403, 403]],
    ["POST", "/invitations", { email: "invitada@prueba.invalid", role: "operator" }, [201, 403, 403]],
    ["POST", "/invitations/:invitation/revoke", undefined, [204, 403, 403]],
    ["GET", "/audit-logs", undefined, [200, 200, 403]],
  ];

  it("solo lo permitido, y lo ajeno no existe", async () => {
    const owner = await ownerWithShop(db, api);
    const stranger = await ownerWithShop(db, api);
    const [admin, operator, target] = [await person(db, api), await person(db, api), await person(db, api)];
    for (const p of [admin, operator]) expect((await confirm(p)).status).toBe(204); // para que solo decida el rol
    await join(owner.shop, admin.a.id, "admin");
    await join(owner.shop, operator.a.id, "operator");
    await join(owner.shop, target.a.id, "admin");
    const { id: invitation } = await invite(owner, newEmail());
    const member = (await membershipOf(owner.shop, target.a.id))?.id ?? "";
    const send = async (p: Person, shop: string, [method, rest, body]: (typeof ROUTES)[number]) => {
      const [tenant] = await db.admin<{ version: number }>("select version from app.tenants where id = $1", [shop]);
      const version = rest === "" ? tenant?.version ?? 1 : (await membershipOf(owner.shop, target.a.id))?.version;
      return p.b.send(method, url(shop, rest.replace(":member", member).replace(":invitation", invitation)), body, { "if-match": `"${String(version)}"` });
    };
    for (const route of ROUTES) {
      const name = `${route[0]} ${route[1]}`;
      // Primero quienes no pueden: si algo cambiara, el dueño lo notaría después.
      expect(seen(await send({ a: owner.a, b: new Browser(api) }, owner.shop, route)), name).toEqual([401, "not_authenticated"]);
      const foreign = await send(stranger, owner.shop, route);
      const missing = await send(stranger, randomUUID(), route);
      expect([seen(foreign), seen(missing)], name).toEqual([[404, "not_found"], [404, "not_found"]]);
      for (const [i, p] of [operator, admin, owner].entries()) {
        const r = await send(p, owner.shop, route);
        const expected = route[3][2 - i];
        expect(r.status, `${name} ${r.text}`).toBe(expected);
        if (expected === 403) expect(r.code).toBe("permission_denied");
      }
    }
  });

  it("los recursos de otro comercio no existen dentro del propio", async () => {
    const [one, two] = [await ownerWithShop(db, api), await ownerWithShop(db, api)];
    const { id } = await invite(two, newEmail());
    const member = (await membershipOf(two.shop, two.a.id))?.id ?? "";
    expect(seen(await one.b.send("POST", url(one.shop, `/invitations/${id}/revoke`)))).toEqual([404, "not_found"]);
    expect(seen(await one.b.send("PATCH", url(one.shop, `/members/${member}`), { role: "admin" }, { "if-match": '"1"' }))).toEqual([404, "not_found"]);
    expect(await membershipOf(two.shop, two.a.id)).toMatchObject({ role: "owner", version: 1 });
  });

  it("las denegaciones quedan en la auditoría de la plataforma, una por persona y comercio", async () => {
    const { shop } = await ownerWithShop(db, api);
    const other = await person(db, api);
    for (let i = 0; i < 3; i++) await other.b.send("GET", url(shop));
    expect(await db.admin("select result, context::json ->> 'cause' cause from app.audit_logs where actor_id = $1 and action = 'access.denied'", [other.a.id]))
      .toEqual([{ result: "denied", cause: "not_a_member" }]);
  });
});

describe("elegir comercio", () => {
  it("devuelve rol y capacidades; no autoriza a nadie más ni deja nada elegido", async () => {
    const operator = await person(db, api);
    const shop = await shopWith(db, { [operator.a.id]: "operator" });
    const r = SelectTenantResponseSchema.parse((await operator.b.post("select-tenant", { tenant_id: shop })).body);
    expect(r).toMatchObject({ tenant: { id: shop, name: "Tienda", version: 1 }, role: "operator" });
    expect(r.capabilities.toSorted()).toEqual(["commerce.view", "conversations.view", "orders.fulfil", "tenant.view"]);
    expect(seen(await operator.b.post("select-tenant", { tenant_id: randomUUID() }))).toEqual([404, "not_found"]);
  });

  it("un dueño sin segundo factor en la sesión tampoco", async () => {
    const p = await person(db, api);
    const shop = await shopWith(db, { [p.a.id]: "owner" });
    expect(seen(await p.b.post("select-tenant", { tenant_id: shop }))).toEqual([403, "second_factor_required"]);
    expect(seen(await p.b.send("GET", url(shop, "/members")))).toEqual([403, "second_factor_required"]);
  });
});

describe("B6-03 cambios en la membresía con la sesión abierta", () => {
  it("suspendida, revocada o con menos rol: efecto en la petición siguiente; su otro comercio sigue", async () => {
    const owner = await ownerWithShop(db, api);
    const p = await person(db, api);
    await join(owner.shop, p.a.id, "admin");
    const other = await shopWith(db, { [p.a.id]: "admin" });
    const id = (await membershipOf(owner.shop, p.a.id))?.id ?? "";
    const change = async (body: object, version: number) => {
      const r = await owner.b.send("PATCH", url(owner.shop, `/members/${id}`), body, { "if-match": `"${String(version)}"` });
      expect(r.status, r.text).toBe(200);
      expect(r.headers["etag"]).toBe(`"${String(version + 1)}"`);
      return MemberSchema.parse(r.body);
    };
    const logs = async () => seen(await p.b.send("GET", url(owner.shop, "/audit-logs")));
    expect((await logs())[0]).toBe(200);
    expect(await change({ role: "operator" }, 1)).toMatchObject({ role: "operator", status: "active", email: p.a.email, name: "Persona de Prueba" });
    expect(await logs()).toEqual([403, "permission_denied"]);
    await change({ role: "admin" }, 2);
    expect((await logs())[0]).toBe(200);
    for (const [body, version] of [[{ status: "suspended" }, 3], [{ status: "revoked" }, 4]] as const) {
      await change(body, version);
      expect(await logs()).toEqual([404, "not_found"]);
    }
    expect((await p.b.send("GET", url(other, "/audit-logs"))).status).toBe(200);
    expect(await p.b.alive()).toBe(200);
  });
});

describe("B6-05, B6-21 y configuración, por la ruta", () => {
  it("el último dueño no se puede degradar, suspender ni revocar", async () => {
    const owner = await ownerWithShop(db, api);
    const id = (await membershipOf(owner.shop, owner.a.id))?.id ?? "";
    for (const body of [{ role: "admin" }, { status: "suspended" }, { status: "revoked" }]) {
      expect(seen(await owner.b.send("PATCH", url(owner.shop, `/members/${id}`), body, { "if-match": '"1"' }))).toEqual([409, "last_owner"]);
    }
    expect(await membershipOf(owner.shop, owner.a.id)).toEqual({ id, role: "owner", status: "active", version: 1 });
  });

  it("quien se quita su propio rol recibe el resultado, y la petición siguiente ya no puede", async () => {
    const owner = await ownerWithShop(db, api);
    const second = await person(db, api, true);
    await join(owner.shop, second.a.id, "owner");
    const id = (await membershipOf(owner.shop, owner.a.id))?.id ?? "";
    expect((await owner.b.send("PATCH", url(owner.shop, `/members/${id}`), { status: "revoked" }, { "if-match": '"1"' })).status).toBe(200);
    expect(seen(await owner.b.send("GET", url(owner.shop)))).toEqual([404, "not_found"]);
  });

  it("sin versión, mal escrita o anticuada: sin cambios", async () => {
    const owner = await ownerWithShop(db, api);
    const patch = async (headers: Record<string, string>) => owner.b.send("PATCH", url(owner.shop), { name: "Nuevo" }, headers);
    for (const headers of [{}, { "if-match": "1" }, { "if-match": "*" }, { "if-match": 'W/"1"' }]) expect(seen(await patch(headers))).toEqual([400, "version_required"]);
    expect(seen(await patch({ "if-match": '"2"' }))).toEqual([409, "stale_version"]);
    expect(TenantResponseSchema.parse((await owner.b.send("GET", url(owner.shop))).body)).toMatchObject({ name: "Tienda", version: 1 });
    const ok = await patch({ "if-match": '"1"' });
    expect([ok.status, ok.headers["etag"], TenantResponseSchema.parse(ok.body)]).toMatchObject([200, '"2"', { name: "Nuevo", timezone: "UTC", version: 2 }]);
    expect(seen(await patch({ "if-match": '"1"' }))).toEqual([409, "stale_version"]);
    expect(seen(await owner.b.send("PATCH", url(owner.shop), { timezone: "Marte/Olimpo" }, { "if-match": '"2"' }))).toEqual([400, "invalid_value"]);
    for (const body of [{}, { slug: "otro" }, { status: "suspended" }, { name: "" }]) {
      expect(seen(await owner.b.send("PATCH", url(owner.shop), body, { "if-match": '"2"' }))).toEqual([400, "invalid_input"]);
    }
  });
});

describe("B6-08 operaciones que exigen identidad confirmada", () => {
  it("sin confirmarla, o ya vencida, no cambia nada; leer sí se puede", async () => {
    const owner = await ownerWithShop(db, api, false);
    const { id: pending } = await (async () => {
      expect((await confirm(owner)).status).toBe(204);
      const created = await invite(owner, newEmail());
      await db.admin("update auth.sessions set confirmed_at = now() - interval '11 minutes' where user_id = $1", [owner.a.id]);
      return created;
    })();
    const before = await actionsOf(owner.shop);
    const member = (await membershipOf(owner.shop, owner.a.id))?.id ?? "";
    for (let round = 0; round < 2; round++) {
      for (const r of [
        await owner.b.send("POST", url(owner.shop, "/invitations"), { email: newEmail(), role: "admin" }),
        await owner.b.send("POST", url(owner.shop, `/invitations/${pending}/revoke`)),
        await owner.b.send("PATCH", url(owner.shop, `/members/${member}`), { role: "admin" }, { "if-match": '"1"' }),
      ]) expect(seen(r)).toEqual([403, "identity_confirmation_required"]);
      await db.admin("update auth.sessions set confirmed_at = null where user_id = $1", [owner.a.id]);
    }
    expect(await actionsOf(owner.shop)).toEqual(before);
    for (const rest of ["", "/members", "/invitations", "/audit-logs"]) expect((await owner.b.send("GET", url(owner.shop, rest))).status).toBe(200);
  });
});

describe("invitaciones por las rutas (B6-07, B6-23, B6-41 y C4)", () => {
  it("con cuenta: ver, aceptar una sola vez y entrar en la petición siguiente", async () => {
    const owner = await ownerWithShop(db, api);
    const p = await person(db, api);
    const { id, token } = await invite(owner, p.a.email.toUpperCase(), "admin");
    const preview = await new Browser(api).post("invitations/preview", { token });
    expect(InvitationPreviewResponseSchema.parse(preview.body)).toMatchObject({ tenant_name: "Tienda", role: "admin" });
    expect(preview.text).not.toContain(p.a.email);

    // B6-23: con la invitación válida sin aceptar, ninguna ruta del comercio responde.
    for (const [method, rest, body] of [
      ["GET", "", undefined], ["PATCH", "", { name: "x" }], ["GET", "/members", undefined], ["GET", "/invitations", undefined], ["GET", "/audit-logs", undefined],
      ["POST", "/invitations", { email: newEmail(), role: "owner" }], ["POST", `/invitations/${id}/revoke`, undefined],
    ] as const) expect(seen(await p.b.send(method, url(owner.shop, rest), body, { "if-match": '"1"' }))).toEqual([404, "not_found"]);
    expect(seen(await p.b.post("select-tenant", { tenant_id: owner.shop }))).toEqual([404, "not_found"]);

    expect(AcceptInvitationResponseSchema.parse((await accept(p.b, token)).body)).toEqual({ status: "accepted", signed_in: true });
    expect((await p.b.send("GET", url(owner.shop))).status).toBe(200);
    expect(seen(await accept(p.b, token))).toEqual([409, "invitation_not_accepted"]);
    expect(seen(await new Browser(api).post("invitations/preview", { token }))).toEqual([404, "invitation_not_found"]);
    expect(InvitationListResponseSchema.parse((await owner.b.send("GET", url(owner.shop, "/invitations"))).body).invitations).toMatchObject([{ id, email: null, status: "accepted" }]);
    expect(await actionsOf(owner.shop)).toEqual(["chain.created", "invitation.created", "invitation.accepted"]);
  });

  it("sin cuenta: la crea con su contraseña, sin verificar el correo, y entra", async () => {
    const owner = await ownerWithShop(db, api);
    const account: Account = { id: "", email: newEmail(), password: "una-clave-propia-larga" };
    const { token } = await invite(owner, account.email, "owner");
    const b = new Browser(api);
    expect(seen(await accept(b, token))).toEqual([401, "not_authenticated"]);
    const r = await accept(b, token, { email: account.email, name: "Nueva", password: account.password });
    expect(AcceptInvitationResponseSchema.parse(r.body)).toEqual({ status: "accepted", signed_in: false });
    expect(b.jar.size).toBe(0);
    const [user] = await usersWith(account.email);
    expect(user?.email_verified).toBe(false); // B6-41
    expect((await b.signIn(account)).body).toEqual({ status: "signed_in" });
    const session = await b.get("session");
    expect(SessionResponseSchema.parse(session.body).memberships).toMatchObject([{ tenant_id: owner.shop, role: "owner" }]);
    const members = await owner.b.send("GET", url(owner.shop, "/members"));
    expect(MemberListResponseSchema.parse(members.body).members.map((m) => m.email).toSorted()).toEqual([owner.a.email, account.email].toSorted());
    for (const { text } of [session, members, r]) expect(text).not.toMatch(/verif/i); // ninguna respuesta lo presenta como verificado
    // El rol de dueño pide antes su segundo factor.
    expect(seen(await b.send("GET", url(owner.shop)))).toEqual([403, "second_factor_required"]);
    expect(await db.admin("select action, status, origin from app.account_operations where user_id = $1", [user?.id]))
      .toEqual([{ action: "account.created", status: "completed", origin: "saas_app" }]);
  });

  it("C4: enlace válido con otro correo, o correo que ya tiene cuenta: misma respuesta y ninguna cuenta nueva", async () => {
    const owner = await ownerWithShop(db, api);
    const existing = await createAccount(db);
    const other = newEmail();
    const { token } = await invite(owner, existing.email);
    const operations = async () => (await db.admin("select status from app.account_operations where invitation_id is not null and user_id not in (select id from auth.users)")).length;
    const [count] = await db.admin<{ n: string }>("select count(*) n from auth.users");
    const before = await operations();
    const account = { name: "x", password: "una-clave-propia-larga" };
    const answers = [
      await accept(new Browser(api), token, { ...account, email: other }), // enlace de otro correo
      await accept(new Browser(api), token, { ...account, email: existing.email }), // ya tiene cuenta
      await accept(new Browser(api), "A".repeat(43), { ...account, email: other }), // enlace inventado
    ];
    for (const r of answers) expect(seen(r)).toEqual([409, "invitation_not_accepted"]);
    expect(new Set(answers.map((r) => r.text.replace(/"request_id":"[^"]+"/, ""))).size).toBe(1);
    expect(await db.admin("select count(*) n from auth.users")).toEqual([count]);
    expect(await operations()).toBe(before + 1); // solo el correo invitado llegó a intentarse, y quedó como fallida
    expect((await new Browser(api).signIn(existing)).body).toEqual({ status: "signed_in" }); // su contraseña no cambió
    const p: Person = { a: existing, b: new Browser(api) };
    await p.b.signIn(existing);
    expect((await accept(p.b, token)).status).toBe(200); // y el enlace sigue valiendo para ella
  });

  it("de otro correo, revocada, vencida, de un dueño expulsado o de un comercio suspendido", async () => {
    const owner = await ownerWithShop(db, api);
    const second = await person(db, api, true);
    await join(owner.shop, second.a.id, "owner");
    const p = await person(db, api);
    const stranger = await person(db, api);
    const { token } = await invite(owner, p.a.email);
    const rejected = async () => {
      expect(seen(await accept(p.b, token))).toEqual([409, "invitation_not_accepted"]);
      expect(await membershipOf(owner.shop, p.a.id)).toBeUndefined();
    };
    expect(seen(await accept(stranger.b, token))).toEqual([409, "invitation_not_accepted"]);
    for (const [broken, restored] of [
      ["update app.tenants set status = 'suspended' where id = $1", "update app.tenants set status = 'active' where id = $1"],
      [`update app.memberships set status = 'revoked' where tenant_id = $1 and user_id = '${owner.a.id}'`, `update app.memberships set status = 'active' where tenant_id = $1 and user_id = '${owner.a.id}'`],
      // Vencida hace un minuto: margen frente al reloj de la máquina virtual de Docker (A-08, D-KIT-058).
      ["update app.invitations set expires_at = now() - interval '1 minute' where tenant_id = $1", "update app.invitations set expires_at = now() + interval '1 hour' where tenant_id = $1"],
    ] as const) {
      await db.admin(broken, [owner.shop]);
      await rejected();
      await db.admin(restored, [owner.shop]);
    }
    const [invitation] = InvitationListResponseSchema.parse((await owner.b.send("GET", url(owner.shop, "/invitations"))).body).invitations;
    expect((await owner.b.send("POST", url(owner.shop, `/invitations/${invitation?.id ?? ""}/revoke`))).status).toBe(204);
    await rejected();
  });

  it("invitar otra vez el mismo correo avisa de la pendiente; con sesión abierta no se crea otra cuenta", async () => {
    const owner = await ownerWithShop(db, api);
    const email = newEmail();
    const { token } = await invite(owner, email);
    expect(seen(await owner.b.send("POST", url(owner.shop, "/invitations"), { email: email.toUpperCase(), role: "admin" }))).toEqual([409, "invitation_pending"]);
    const p = await person(db, api);
    expect(seen(await accept(p.b, token, { email, name: "x", password: "una-clave-propia-larga" }))).toEqual([409, "already_signed_in"]);
    expect(await usersWith(email)).toEqual([]);
  });
});

describe("consultar la auditoría", () => {
  it("de lo último a lo primero, por páginas, sin repetir ni perder nada, y solo la propia", async () => {
    const owner = await ownerWithShop(db, api);
    await ownerWithShop(db, api).then(async (other) => invite(other, newEmail()));
    for (let i = 1; i <= 6; i++) expect((await owner.b.send("PATCH", url(owner.shop), { name: `Nombre ${String(i)}` }, { "if-match": `"${String(i)}"` })).status).toBe(200);
    const numbers: number[] = [];
    let cursor: string | null = "";
    for (let pages = 0; cursor !== null; pages++) {
      expect(pages).toBeLessThan(5);
      const r = await owner.b.send("GET", url(owner.shop, `/audit-logs?limit=3${cursor === "" ? "" : `&cursor=${cursor}`}`));
      const page = AuditLogResponseSchema.parse(r.body);
      numbers.push(...page.entries.map((e) => e.number));
      for (const e of page.entries.filter((x) => x.action === "tenant.updated")) expect(e).toMatchObject({ actor_id: owner.a.id, object_id: owner.shop, result: "ok", actor_type: "user" });
      if (pages === 0) expect(page.entries[0]?.request_id).toMatch(/^[\da-f-]{36}$/);
      cursor = page.next_cursor;
    }
    expect(numbers).toEqual([7, 6, 5, 4, 3, 2, 1]);
    for (const query of ["limit=0", "limit=101", "cursor=0", "cursor=x", "otro=1"]) {
      expect(seen(await owner.b.send("GET", url(owner.shop, `/audit-logs?${query}`)))).toEqual([400, "invalid_input"]);
    }
  });
});

describe("escrituras desde otro sitio", () => {
  it("las rutas nuevas también exigen el origen del panel", async () => {
    const owner = await ownerWithShop(db, api);
    owner.b.headers = { origin: "https://otro.invalid" };
    for (const r of [
      await owner.b.send("PATCH", url(owner.shop), { name: "x" }, { "if-match": '"1"' }), await owner.b.send("POST", url(owner.shop, "/invitations"), { email: newEmail(), role: "owner" }),
      await confirm(owner), await owner.b.post("invitations/accept", { token: "A".repeat(43) }),
    ]) expect(seen(r)).toEqual([403, "origin_not_allowed"]);
    expect(totp(owner.factor?.secret ?? Buffer.alloc(0))).toHaveLength(6);
  });
});
