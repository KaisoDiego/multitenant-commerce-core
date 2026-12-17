import { createHash, randomUUID } from "node:crypto";
import { CreateInvitationResponseSchema } from "@saas/contracts";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createProduct, type TestDatabase } from "../../../../db/test/support/database.js";
import { accountsOf, type Answer, type Api, Browser, confirm, createAccount, enroll, ownerWithShop, startApi, totp, wrongCode } from "./support.js";

let db: TestDatabase;
let api: Api;
beforeAll(async () => { db = await createProduct(); api = startApi(db); });
afterAll(async () => { await api.close(); await db.close(); });

// Las dependencias pueden escribir en la consola sin pasar por nuestro registro.
const METHODS = ["log", "info", "warn", "error", "debug"] as const;
beforeEach(() => { for (const m of METHODS) vi.spyOn(console, m); });
afterEach(() => {
  const written = METHODS.flatMap((m) => vi.mocked(console[m]).mock.calls);
  vi.restoreAllMocks();
  expect(written).toEqual([]);
});

describe("B5-11 respuestas y registros de todos los flujos", () => {
  it("sin contraseñas, códigos, correos ni secreto de sesión, salvo la entrega única", async () => {
    const a = await createAccount(db);
    const next = "clave-nueva-muy-larga";
    const secrets = new Set<string>([a.password, next]);
    const answers: { name: string; answer: Answer }[] = [];
    const run = async (name: string, b: Browser, body?: object) => {
      answers.push({ name, answer: await b.post(name, body) });
      for (const { token } of await db.admin<{ token: string }>("select token from auth.sessions")) secrets.add(token);
    };
    const b = new Browser(api);
    await run("sign-in", b, { email: a.email, password: "equivocada-equivocada" });
    await run("sign-in", b, { email: a.email, password: a.password });
    const factor = await enroll(b, a);
    for (const s of [factor.uri, new URL(factor.uri).searchParams.get("secret") ?? "", ...factor.backupCodes]) secrets.add(s);
    const code = () => {
      const c = totp(factor.secret);
      secrets.add(c);
      return c;
    };
    await run("second-factor/activate", b, { code: wrongCode(factor.secret) });
    await run("second-factor/activate", b, { code: code() });
    for (const name of ["session", "sessions"]) answers.push({ name, answer: await b.get(name) });
    await run("password", b, { current_password: a.password, new_password: next });
    const c = new Browser(api);
    await run("sign-in", c, { email: a.email, password: next });
    await run("second-factor", c, { method: "backup_code", code: "aaaaa-aaaaa" });
    await run("second-factor", c, { method: "backup_code", code: factor.backupCodes[0] });
    await run("sessions/revoke-others", c);
    await run("second-factor/reset", c, { password: next, second_factor: { method: "totp", code: code() } });
    const d = new Browser(api);
    await run("sign-in", d, { email: a.email, password: next });
    await run("sign-out", d);
    expect(answers.map((x) => x.answer.status)).toEqual([401, 200, 401, 204, 200, 200, 204, 200, 401, 204, 204, 204, 200, 204]);
    expect(secrets.size).toBeGreaterThan(14);

    for (const { name, answer } of answers) {
      for (const s of secrets) expect(answer.text, name).not.toContain(s);
      if (name !== "session") expect(answer.text, name).not.toContain(a.email); // la sesión sí muestra el correo a su dueño
      expect(answer.headers["cache-control"], name).toBe("no-store");
    }
    const log = api.log();
    for (const s of [...secrets, a.email, "saas.session_token", "saas.two_factor"]) expect(log).not.toContain(s);
    // Y lo que sí debe constar: operación, resultado y usuario.
    expect(log).toContain('{"auth":{"operation":"sign_in","outcome":"denied","reason":"invalid_credentials"}}');
    expect(log).toContain(`{"auth":{"operation":"activate_second_factor","outcome":"ok","userId":"${a.id}"}}`);
  });

  it("B6-19 miembros, invitaciones, confirmación y suspensión: tampoco, ni en la auditoría", async () => {
    const owner = await ownerWithShop(db, api);
    const guest = { email: `${randomUUID()}@prueba.invalid`, name: "Nombre Reservado", password: "clave-de-la-invitada" };
    const url = `/api/v1/tenants/${owner.shop}`;
    const invited = await owner.b.send("POST", `${url}/invitations`, { email: guest.email, role: "admin" });
    const { token } = CreateInvitationResponseSchema.parse(invited.body); // única entrega del enlace
    const b = new Browser(api);
    const answers = [
      await b.post("invitations/preview", { token }), await b.post("invitations/accept", { token, account: { ...guest, email: "otro@prueba.invalid" } }),
      await b.post("invitations/accept", { token, account: guest }), await b.post("invitations/accept", { token, account: guest }),
      await confirm(owner), await owner.b.post("confirm", { password: "equivocada", second_factor: { method: "totp", code: "000000" } }),
      await owner.b.send("PATCH", url, { name: "Otro" }, { "if-match": '"1"' }), await owner.b.send("GET", `${url}/audit-logs`), await owner.b.send("GET", `${url}/invitations`),
      await b.send("GET", url), await b.post("sign-in", { email: guest.email, password: guest.password }), await b.post("select-tenant", { tenant_id: owner.shop }),
      await b.send("GET", `${url}/members`), await b.post("password", { current_password: guest.password, new_password: "clave-nueva-muy-larga" }),
    ];
    const admin = accountsOf(db);
    await admin.suspend({ email: guest.email, reason: "Prueba" });
    await admin.reactivate({ email: guest.email, reason: "Prueba" });
    await admin.close();
    expect(answers.map((r) => r.status)).toEqual([200, 409, 200, 409, 204, 401, 200, 200, 200, 401, 200, 200, 403, 204]);
    const secrets = [token, createHash("sha256").update(token).digest("hex"), guest.password, owner.a.password, guest.email, owner.a.email, guest.name];
    for (const [i, r] of answers.entries()) for (const s of secrets) expect(r.text, String(i)).not.toContain(s);
    for (const r of answers) expect(r.headers["cache-control"]).toBe("no-store");
    const audit = (await db.admin<{ l: string }>("select to_json(l)::text l from app.audit_logs l")).map((r) => r.l).join("\n");
    const operations = (await db.admin<{ l: string }>("select to_json(o)::text l from app.account_operations o")).map((r) => r.l).join("\n");
    for (const place of [api.log(), audit, operations]) for (const s of [...secrets, "@"]) expect(place).not.toContain(s);
    // Solo quien administra los miembros ve sus nombres y correos declarados.
    expect((await owner.b.send("GET", `${url}/members`)).text).toContain(guest.email);
  });

  it("un fallo interno no revela nada en la respuesta y queda registrado", async () => {
    const a = await createAccount(db);
    await db.admin("revoke select on auth.accounts from saas_auth");
    try {
      const r = await new Browser(api).signIn(a);
      expect([r.status, r.code]).toEqual([500, "internal_error"]);
      expect(r.text).not.toMatch(/accounts|permission|better/i);
      expect(api.log()).toContain('"operation":"library","outcome":"error"');
      expect(api.log()).toContain('"code":"42501"');
      expect(api.log()).not.toContain(a.email);
    } finally {
      await db.admin("grant select on auth.accounts to saas_auth");
    }
  });
});
