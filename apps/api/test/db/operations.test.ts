import { randomUUID } from "node:crypto";
import type { NewOperation } from "@saas/application";
import { CreateInvitationResponseSchema } from "@saas/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cuttingProxy } from "../../../../db/test/support/cutting-proxy.js";
import { createProduct, type TestDatabase } from "../../../../db/test/support/database.js";
import { type Account, agePending, type Api, Browser, createAccount, enroll, ownerWithShop, startApi, totp, withFactor, wrongCode } from "./support.js";

const NEXT = "una-clave-nueva-larga";
const down = async () => Promise.reject(new Error("base comercial no disponible"));

let db: TestDatabase;
let proxy: Awaited<ReturnType<typeof cuttingProxy>>;
/** Sin cortes: prepara las cuentas y reconcilia, como la API al volver a arrancar. */
let api: Api;
/** Cada prueba cambia aquí lo que falla. */
let broken: { begin?: (operation: NewOperation) => Promise<void>; finish?: () => Promise<void> } = {};
let cut: Api;
const open: Api[] = [];
beforeAll(async () => {
  db = await createProduct();
  proxy = await cuttingProxy(db.url("saas_auth"));
  api = startApi(db);
  cut = startApi(db, {
    authUrl: proxy.url,
    operations: (real) => ({
      begin: async (o) => (broken.begin ? broken.begin(o) : real.begin(o)), finish: async (id, r) => (broken.finish ? broken.finish() : real.finish(id, r)),
      pending: async (s) => real.pending(s),
    }),
  });
  open.push(api, cut);
});
afterAll(async () => {
  for (const a of open) await a.close();
  await proxy.close();
  await db.close();
});

async function signedIn(a: Account): Promise<Browser> {
  const b = new Browser(cut);
  expect((await b.signIn(a)).status).toBe(200);
  return b;
}
/**
 * Estado de cada operación de la API sobre esa cuenta, en el orden en que empezaron. No se ordena por `created_at`:
 * es `now()`, y el reloj de la máquina virtual de Docker retrocede hasta casi un segundo (D-KIT-057). El número del
 * registro de auditoría «started» lo asigna la cadena con bloqueo y sigue el orden real.
 */
const operations = async (a: Account) =>
  (await db.admin<{ o: string }>(`select o.action || ': ' || o.status o from app.account_operations o
    where o.user_id = $1 and o.origin = 'saas_app'
    order by (select l.number from app.audit_logs l where l.operation_id = o.id and l.result = 'started')`, [a.id])).map((r) => r.o);
const audited = async (a: Account) =>
  (await db.admin<{ o: string }>("select action || ': ' || result o from app.audit_logs where object_id = $1 and action like 'account.%' and actor_id = $1 order by number", [a.id])).map((r) => r.o);
const worksWith = async (a: Account, password: string) => (await new Browser(api).signIn({ ...a, password })).status === 200;
const change = async (b: Browser, a: Account) => b.post("password", { current_password: a.password, new_password: NEXT });

describe("B6-16 y B6-38 cambiar la contraseña, cortada en cada paso", () => {
  it("sin cortes: intención y resultado, con quién y en qué petición", async () => {
    const a = await createAccount(db);
    const r = await change(await signedIn(a), a);
    expect([r.status, await operations(a), await audited(a)]).toEqual([204, ["account.password_changed: completed"], ["account.password_changed: started", "account.password_changed: completed"]]);
    expect(await db.admin("select distinct actor_type, request_id::text from app.audit_logs where actor_id = $1", [a.id])).toEqual([{ actor_type: "user", request_id: r.headers["x-request-id"] }]);
  });

  it("1. no se puede anotar la intención: no se ejecuta", async () => {
    const a = await createAccount(db);
    const b = await signedIn(a);
    broken = { begin: down };
    const r = await change(b, a);
    broken = {};
    expect([r.status, await worksWith(a, a.password), await operations(a)]).toEqual([500, true, []]);
  });

  it("2. la conexión se pierde justo al confirmar el cambio: se averigua que sí se aplicó", async () => {
    const a = await createAccount(db);
    const b = await signedIn(a);
    const cuts = proxy.cuts();
    // Antes del cambio no hay ninguna otra transacción con `commit` explícito.
    proxy.cutNextCommit();
    const r = await change(b, a);
    expect([proxy.cuts() - cuts, r.status, await worksWith(a, NEXT), await operations(a)]).toEqual([1, 204, true, ["account.password_changed: completed"]]);
  });

  it("3. el cambio se rechaza dentro de la transacción: fallida, y nada cambia", async () => {
    const a = await createAccount(db);
    const b = await signedIn(a);
    await db.admin("revoke delete on auth.sessions from saas_auth"); // la última instrucción del cambio
    const r = await change(b, a);
    await db.admin("grant delete on auth.sessions to saas_auth");
    expect([r.status, await worksWith(a, a.password), await operations(a)]).toEqual([500, true, ["account.password_changed: failed"]]);
  });

  it("4. no se puede anotar el resultado: el cambio vale, y la reconciliación lo completa una vez", async () => {
    const a = await createAccount(db);
    const b = await signedIn(a);
    broken = { finish: down };
    const r = await change(b, a);
    broken = {};
    expect([r.status, await operations(a)]).toEqual([204, ["account.password_changed: pending"]]);
    const { auth } = api;
    expect(await auth.reconcile()).toBe(0); // reciente: quizá sigue en curso
    await agePending(db, a.id);
    expect([await auth.reconcile(0), await auth.reconcile(0)]).toEqual([1, 0]);
    expect([await worksWith(a, NEXT), await audited(a)]).toEqual([true, ["account.password_changed: started", "account.password_changed: completed"]]);
  });

  it("5. el proceso cae tras la intención: no aplicada. Si en realidad era lento, su cambio ya no puede entrar", async () => {
    const a = await createAccount(db);
    const b = await signedIn(a);
    const paused = Promise.withResolvers<undefined>();
    const started = Promise.withResolvers<undefined>();
    const database = db.api(1);
    broken = { begin: async (o) => { await database.accountOperations.begin(o); started.resolve(undefined); await paused.promise; } };
    const pending = change(b, a);
    await started.promise;
    broken = {};
    await agePending(db, a.id);
    expect(await api.auth.reconcile(0)).toBe(1);
    expect(await operations(a)).toEqual(["account.password_changed: not_applied"]);
    paused.resolve(undefined);
    const r = await pending;
    expect([r.status, r.code, await worksWith(a, a.password), await operations(a)]).toEqual([409, "operation_abandoned", true, ["account.password_changed: not_applied"]]);
  });

  it("6. se reconcilia mientras el cambio sigue abierto: espera y dice la verdad", async () => {
    const a = await createAccount(db);
    const b = await signedIn(a);
    const lock = await db.pool("postgres").connect();
    await lock.query("begin");
    await lock.query("select 1 from auth.accounts where user_id = $1 for update", [a.id]);
    const waiting = async () => (await db.admin("select 1 from pg_stat_activity where datname = current_database() and usename = 'saas_auth' and wait_event_type = 'Lock'")).length;
    const pending = change(b, a);
    await expect.poll(waiting).toBe(1);
    await agePending(db, a.id);
    const reconciled = api.auth.reconcile(0);
    await expect.poll(waiting).toBe(2);
    await lock.query("commit");
    lock.release();
    expect([(await pending).status, await reconciled, await worksWith(a, NEXT), await operations(a)]).toEqual([204, 1, true, ["account.password_changed: completed"]]);
  });
});

describe("B6-38 cuenta de una persona invitada", () => {
  it("cortada tras la intención, no hay cuenta y el enlace sigue valiendo; tras crearla, entra con ella y acepta", async () => {
    const owner = await ownerWithShop(db, api);
    const email = `${randomUUID()}@prueba.invalid`;
    const invitation = await owner.b.send("POST", `/api/v1/tenants/${owner.shop}/invitations`, { email, role: "admin" });
    const { token } = CreateInvitationResponseSchema.parse(invitation.body);
    const account = { email, name: "Nueva", password: NEXT };
    const accept = async (b: Browser, body: object) => b.post("invitations/accept", { token, ...body });

    await db.admin("revoke insert on auth.accounts from saas_auth");
    const failed = await accept(new Browser(cut), { account });
    await db.admin("grant insert on auth.accounts to saas_auth");
    expect([failed.status, await db.admin("select 1 from auth.users where email = $1", [email])]).toEqual([500, []]);

    // Se crea, pero la aceptación falla: queda una cuenta sin comercios.
    await db.admin("revoke insert on app.memberships from saas_guard");
    const half = await accept(new Browser(cut), { account });
    await db.admin("grant insert on app.memberships to saas_guard");
    expect([half.status, await db.admin("select 1 from app.memberships m join auth.users u on u.id = m.user_id where u.email = $1", [email])]).toEqual([500, []]);
    expect((await accept(new Browser(cut), { account })).code).toBe("invitation_not_accepted"); // ya existe: no se sustituye su contraseña
    const b = new Browser(cut);
    expect((await b.signIn({ id: "", email, password: NEXT })).status).toBe(200);
    expect((await accept(b, {})).status).toBe(200);
    expect((await b.enter(owner.shop)).body).toEqual({ role: "admin" });
  });
});

describe("B6-38 operaciones de Better Auth, que no comparten transacción", () => {
  it("rechazada: fallida. Sin cortes: completada", async () => {
    const a = await createAccount(db);
    const b = await signedIn(a);
    const factor = await enroll(b, a);
    expect((await b.post("second-factor/activate", { code: wrongCode(factor.secret) })).code).toBe("invalid_code");
    expect((await b.post("second-factor/activate", { code: totp(factor.secret) })).status).toBe(204);
    expect((await b.post("second-factor/backup-codes", { password: a.password })).status).toBe(200);
    expect((await b.post("second-factor/reset", { password: a.password, second_factor: { method: "totp", code: totp(factor.secret) } })).status).toBe(204);
    expect(await operations(a)).toEqual([
      "account.second_factor_activated: failed", "account.second_factor_activated: completed", "account.backup_codes_regenerated: completed", "account.second_factor_removed: completed",
    ]);
  });

  it("cortada antes de escribir su fila: resultado desconocido, nunca completada ni no aplicada", async () => {
    const a = await createAccount(db);
    const b = await signedIn(a);
    const factor = await enroll(b, a);
    await db.admin("revoke insert on auth.operation_results from saas_auth");
    const r = await b.post("second-factor/activate", { code: totp(factor.secret) });
    await db.admin("grant insert on auth.operation_results to saas_auth");
    expect([r.status, await operations(a)]).toEqual([500, ["account.second_factor_activated: pending"]]);
    await agePending(db, a.id);
    expect(await api.auth.reconcile(0)).toBe(1);
    expect(await operations(a)).toEqual(["account.second_factor_activated: unknown"]);
  });

  it("cortada después de escribirla: completada", async () => {
    const a = await createAccount(db);
    const { browser } = await withFactor(cut, a);
    broken = { finish: down };
    expect((await browser.post("second-factor/backup-codes", { password: a.password })).status).toBe(200);
    broken = {};
    await agePending(db, a.id);
    expect(await api.auth.reconcile(0)).toBe(1);
    expect(await operations(a)).toEqual(["account.second_factor_activated: completed", "account.backup_codes_regenerated: completed"]);
  });

  it("probar códigos sin límite no llena la auditoría", async () => {
    const a = await createAccount(db);
    const b = await signedIn(a);
    const factor = await enroll(b, a);
    for (let i = 0; i < 12; i++) await b.post("second-factor/activate", { code: wrongCode(factor.secret) });
    expect((await operations(a)).length).toBeLessThanOrEqual(8);
  });
});

describe("la API no puede hacer lo que es de la plataforma", () => {
  it("ni anotar operaciones de otra persona o de otra lista, ni cambiar estados", async () => {
    const [a, other] = [await createAccount(db), await createAccount(db)];
    const { accountOperations } = db.api(1);
    for (const operation of [
      { action: "account.password_changed", actorId: other.id }, { action: "account.password_reset", actorId: a.id }, { action: "user.reactivated", actorId: a.id, reason: "x" },
      { action: "account.created", actorId: a.id },
    ] as const) await expect(accountOperations.begin({ id: randomUUID(), userId: a.id, ...operation })).rejects.toMatchObject({ code: "operation_not_allowed" });
    await expect(db.shared("saas_app").query("select guard.set_user_state($1, $2, 'suspended', null, 'x', null)", [randomUUID(), a.id])).rejects.toMatchObject({ code: "42501" });
  });
});
