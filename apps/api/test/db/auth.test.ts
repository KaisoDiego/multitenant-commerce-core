import { createHmac, randomUUID } from "node:crypto";
import { BackupCodesResponseSchema, ErrorResponseSchema, SessionListResponseSchema, SessionResponseSchema } from "@saas/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProduct, type TestDatabase } from "../../../../db/test/support/database.js";
import { type Account, accountsOf, type Api, Browser, createAccount, enroll, newIp, ORIGIN, type Role, SECRETS, shopWith, startApi, totp, withFactor, wrongCode } from "./support.js";

let db: TestDatabase;
let api: Api;
beforeAll(async () => { db = await createProduct(); api = startApi(db); });
afterAll(async () => { await api.close(); await db.close(); });

const tenantWith = async (members: Record<string, Role>) => shopWith(db, members);
async function signedIn(a?: Account): Promise<{ a: Account; b: Browser }> {
  const account = a ?? await createAccount(db);
  const b = new Browser(api);
  expect((await b.signIn(account)).body).toEqual({ status: "signed_in" });
  return { a: account, b };
}
/** Hasta la contraseña, con el factor pendiente. */
async function pending(a: Account): Promise<Browser> {
  const b = new Browser(api);
  expect((await b.signIn(a)).body).toEqual({ status: "second_factor_required" });
  return b;
}
const sessionRows = async (a: Account) => db.admin<{ second_factor: boolean }>("select second_factor from auth.sessions where user_id = $1", [a.id]);
const delay = async (ms: number) => new Promise((r) => { setTimeout(r, ms); });

describe("B5-03 entrar y salir", () => {
  it("la cookie anterior deja de servir al salir", async () => {
    const { a, b } = await signedIn();
    const session = SessionResponseSchema.parse((await b.get("session")).body);
    expect(session).toEqual({ user: { id: a.id, name: "Persona de Prueba", email: a.email }, second_factor: { enabled: false, completed: false }, memberships: [] });
    const copied = b.copy();
    expect((await b.post("sign-out")).status).toBe(204);
    expect(b.jar.size).toBe(0);
    expect((await copied.get("session")).code).toBe("not_authenticated");
    expect((await new Browser(api).post("sign-out")).status).toBe(204); // sin sesión no es un error
  });

  it("cookie con los atributos aprobados", async () => {
    const [cookie = "", ...others] = (await new Browser(api).signIn(await createAccount(db))).cookies;
    expect(others).toEqual([]);
    expect(cookie).toMatch(/^__Secure-saas\.session_token=/);
    for (const attribute of [/; HttpOnly/i, /; Secure/i, /; SameSite=Lax/i, /; Path=\/(;|$)/i, /; Max-Age=604800/i]) expect(cookie).toMatch(attribute);
    expect(cookie).not.toMatch(/Domain/i);
  });

  it("una sesión vencida no sirve, y una usada se prolonga", async () => {
    const { a, b } = await signedIn();
    const days = async () => (await db.admin<{ days: number }>("select extract(epoch from expires_at - now())::float8 / 86400 days from auth.sessions where user_id = $1", [a.id]))[0]?.days ?? 0;
    expect(await days()).toBeCloseTo(7, 2);
    await db.admin("update auth.sessions set expires_at = now() + interval '3 days' where user_id = $1", [a.id]);
    expect((await b.get("session")).cookies.join()).toMatch(/session_token=.*Max-Age=604800/i);
    expect(await days()).toBeCloseTo(7, 2);
    await db.admin("update auth.sessions set expires_at = now() - interval '1 hour' where user_id = $1", [a.id]);
    expect(await b.alive()).toBe(401);
  });

  it("una cookie alterada no sirve", async () => {
    const { b } = await signedIn();
    for (const [name, value] of b.jar) b.jar.set(name, value.replace(/^./, (c) => (c === "a" ? "b" : "a")));
    expect(await b.alive()).toBe(401);
  });

  it("no hay caché: borrar la sesión en la base tiene efecto en la petición siguiente", async () => {
    const { a, b } = await signedIn();
    await db.admin("delete from auth.sessions where user_id = $1", [a.id]);
    expect(await b.alive()).toBe(401);
  });
});

describe("B5-04 cerrar sesiones y cambiar la contraseña", () => {
  it("ver y cerrar una sesión desde otra, con identificador público", async () => {
    const { a, b } = await signedIn();
    const { b: other } = await signedIn(a);
    const { sessions } = SessionListResponseSchema.parse((await b.get("sessions")).body);
    expect(sessions).toHaveLength(2);
    expect(new Set(sessions.map((s) => s.ip_address))).toEqual(new Set([b.ip, other.ip]));
    expect(sessions.find((s) => s.current)?.ip_address).toBe(b.ip);
    expect((await b.post("sessions/revoke", { session_id: sessions.find((s) => !s.current)?.id })).status).toBe(204);
    expect([await b.alive(), await other.alive()]).toEqual([200, 401]);
  });

  it("no se puede cerrar la sesión de otra persona", async () => {
    const victim = await signedIn();
    const { b } = await signedIn();
    const [row] = await db.admin<{ id: string }>("select id from auth.sessions where user_id = $1", [victim.a.id]);
    expect((await b.post("sessions/revoke", { session_id: row?.id })).code).toBe("session_not_found");
    expect(await victim.b.alive()).toBe(200);
  });

  it("cerrar las demás", async () => {
    const { a, b } = await signedIn();
    const { b: other } = await signedIn(a);
    expect((await b.post("sessions/revoke-others")).status).toBe(204);
    expect([await b.alive(), await other.alive()]).toEqual([200, 401]);
  });

  it("cambiar la contraseña exige la actual, cierra las demás y conserva la marca de segundo factor", async () => {
    const a = await createAccount(db);
    const { browser, factor } = await withFactor(api, a);
    const second = await pending(a);
    expect((await second.post("second-factor", { method: "totp", code: totp(factor.secret) })).status).toBe(204);
    const next = "una-clave-nueva-larga";
    expect((await browser.post("password", { current_password: "equivocada", new_password: next })).code).toBe("invalid_password");
    expect((await browser.post("password", { current_password: a.password, new_password: "corta" })).code).toBe("invalid_input");
    expect(await second.alive()).toBe(200);
    expect((await browser.post("password", { current_password: a.password, new_password: next })).status).toBe(204);
    expect(await second.alive()).toBe(401);
    expect(SessionResponseSchema.parse((await browser.get("session")).body).second_factor).toEqual({ enabled: true, completed: true });
    expect((await new Browser(api).signIn(a)).code).toBe("invalid_credentials");
    await pending({ ...a, password: next });
  });
});

describe("B5-05 y B5-06 segundo factor", () => {
  it("B5-05 tras la contraseña y antes del código no responde ninguna ruta privada", async () => {
    const a = await createAccount(db);
    const tenant = await tenantWith({ [a.id]: "operator" });
    await withFactor(api, a);
    const b = await pending(a);
    expect([...b.jar.keys()]).toEqual(["__Secure-saas.two_factor"]);
    const answers = [
      await b.get("session"), await b.get("sessions"), await b.enter(tenant), await b.post("sessions/revoke-others"), await b.post("sessions/revoke", { session_id: randomUUID() }),
      await b.post("password", { current_password: a.password, new_password: "una-clave-nueva-larga" }), await b.post("second-factor/enroll", { password: a.password }),
      await b.post("second-factor/activate", { code: "000000" }), await b.post("second-factor/backup-codes", { password: a.password }),
      await b.post("second-factor/reset", { password: a.password, second_factor: { method: "totp", code: "000000" } }),
    ];
    for (const r of answers) expect([r.status, r.code]).toEqual([401, "not_authenticated"]);
  });

  it("B5-06 el Owner sin segundo factor no entra en su comercio; sí en otro donde es Operator", async () => {
    const { a, b } = await signedIn();
    const own = await tenantWith({ [a.id]: "owner" });
    const other = await tenantWith({ [a.id]: "operator" });
    expect(await b.enter(own)).toMatchObject({ status: 403, code: "second_factor_required" });
    expect(await b.enter(other)).toMatchObject({ status: 200, body: { role: "operator" } });
    expect(SessionResponseSchema.parse((await b.get("session")).body).memberships).toHaveLength(2); // ve sus comercios
    const factor = await enroll(b, a);
    expect((await b.enter(own)).code).toBe("second_factor_required"); // solicitar la clave no basta
    expect((await b.post("second-factor/activate", { code: wrongCode(factor.secret) })).code).toBe("invalid_code");
    expect((await b.enter(own)).code).toBe("second_factor_required");
    expect((await b.post("second-factor/activate", { code: totp(factor.secret) })).status).toBe(204);
    expect(await b.enter(own)).toMatchObject({ status: 200, body: { role: "owner" } });
  });

  it("activar sin haber solicitado la clave", async () => {
    const { b } = await signedIn();
    expect((await b.post("second-factor/activate", { code: "000000" })).code).toBe("second_factor_not_enrolled");
  });

  it("entrar con código de la aplicación y con código de respaldo deja la sesión marcada", async () => {
    const a = await createAccount(db);
    const own = await tenantWith({ [a.id]: "owner" });
    const { factor } = await withFactor(api, a);
    for (const input of [{ method: "totp", code: totp(factor.secret) }, { method: "backup_code", code: factor.backupCodes[0] }]) {
      const b = await pending(a);
      expect((await b.post("second-factor", { method: "totp", code: wrongCode(factor.secret) })).code).toBe("invalid_code");
      expect((await b.post("second-factor", input)).status).toBe(204);
      expect((await b.enter(own)).status).toBe(200);
      expect([...b.jar.keys()]).toEqual(["__Secure-saas.session_token"]);
    }
  });

  it("sin inicio pendiente, con uno vencido o ya usado: hay que volver a empezar", async () => {
    const a = await createAccount(db);
    const { factor, browser } = await withFactor(api, a);
    const code = () => ({ method: "totp", code: totp(factor.secret) });
    expect((await new Browser(api).post("second-factor", code())).code).toBe("second_factor_expired");
    expect((await browser.post("second-factor", code())).code).toBe("second_factor_expired"); // tener sesión no cuenta
    const b = await pending(a);
    const copied = b.copy();
    expect((await b.post("second-factor", code())).status).toBe(204);
    expect((await copied.post("second-factor", code())).code).toBe("second_factor_expired");
    const late = await pending(a);
    await db.admin("update auth.verifications set expires_at = now() - interval '1 hour' where value = $1", [a.id]);
    expect((await late.post("second-factor", code())).code).toBe("second_factor_expired");
  });
});

describe("B5-07 y B5-08 O-007", () => {
  it("B5-07 activar el factor cierra las demás sesiones, y sus filas desaparecen", async () => {
    const { a, b } = await signedIn();
    const { b: earlier } = await signedIn(a);
    const old = b.copy();
    const factor = await enroll(b, a);
    expect((await b.post("second-factor/activate", { code: totp(factor.secret) })).status).toBe(204);
    expect([await b.alive(), await earlier.alive(), await old.alive()]).toEqual([200, 401, 401]);
    expect(await sessionRows(a)).toEqual([{ second_factor: true }]);
  });

  it("B5-08 inicios simultáneos con la activación: ninguna sesión sin segundo factor sirve", async () => {
    let completed = 0;
    for (let round = 0; round < 8; round++) {
      const { a, b } = await signedIn();
      const own = await tenantWith({ [a.id]: "owner" });
      const factor = await enroll(b, a);
      const rivals = Array.from({ length: 4 }, () => new Browser(api));
      const [activation, ...answers] = await Promise.all([
        delay(round * 15).then(async () => b.post("second-factor/activate", { code: totp(factor.secret) })),
        ...rivals.map(async (r, i) => delay(i * 15).then(async () => r.signIn(a))),
      ]);
      expect(activation.status).toBe(204);
      completed += answers.filter((r) => r.text.includes("signed_in")).length;
      for (const rival of rivals) expect([(await rival.enter(own)).status, await rival.alive()]).toEqual([401, 401]);
      expect((await b.enter(own)).status).toBe(200);
    }
    expect(completed).toBeGreaterThan(0); // si ninguno hubiera entrado, la prueba no probaría nada
  }, 120_000);

  it("el peor caso sin azar: sesión creada después del cierre, con la cuenta leída antes de activar", async () => {
    const a = await createAccount(db);
    const own = await tenantWith({ [a.id]: "owner" });
    const shop = await tenantWith({ [a.id]: "admin" });
    const { b: rival } = await signedIn(a);
    const [row] = await db.admin<{ token: string }>("select token from auth.sessions where user_id = $1", [a.id]);
    const { browser } = await withFactor(api, a);
    expect(await sessionRows(a)).toHaveLength(1);
    await db.admin("insert into auth.sessions (user_id, token, expires_at) values ($1, $2, now() + interval '7 days')", [a.id, row?.token]);
    // Con el factor activo no vale para ningún rol, no solo para el Owner.
    for (const tenant of [own, shop]) expect(await rival.enter(tenant)).toMatchObject({ status: 401, code: "not_authenticated" });
    expect((await browser.enter(own)).status).toBe(200);
  });
});

describe("B5-09 dispositivos de confianza", () => {
  it("trustDevice se rechaza en todas las rutas con código", async () => {
    const a = await createAccount(db);
    const { factor, browser } = await withFactor(api, a);
    const b = await pending(a);
    const code = { method: "totp", code: totp(factor.secret) };
    for (const extra of [{ trustDevice: true }, { trust_device: true }, { disableSession: true }]) {
      expect((await b.post("second-factor", { ...code, ...extra })).code).toBe("invalid_input");
      expect((await browser.post("second-factor/activate", { code: code.code, ...extra })).code).toBe("invalid_input");
      expect((await b.post("sign-in", { email: a.email, password: a.password, ...extra })).code).toBe("invalid_input");
    }
    expect((await b.post("second-factor", code)).status).toBe(204);
    expect([...b.jar.keys()]).toEqual(["__Secure-saas.session_token"]);
  });

  it("una cookie de confianza no evita el segundo factor, ni siquiera firmada con la clave real", async () => {
    const a = await createAccount(db);
    await withFactor(api, a);
    const key = SECRETS[0]?.value ?? "";
    const identifier = `trust-device-${randomUUID()}`;
    const value = `${createHmac("sha256", key).update(`${a.id}!${identifier}`).digest("base64url")}!${identifier}`;
    await db.admin("insert into auth.verifications (identifier, value, expires_at) values ($1, $2, now() + interval '30 days')", [identifier, a.id]);
    const b = new Browser(api);
    b.jar.set("__Secure-saas.trust_device", encodeURIComponent(`${value}.${createHmac("sha256", key).update(value).digest("base64")}`));
    expect((await b.signIn(a)).body).toEqual({ status: "second_factor_required" });
  });
});

describe("B5-13 no revela si un correo existe", () => {
  it("misma respuesta con correo inexistente y con contraseña equivocada, también al frenar", async () => {
    const a = await createAccount(db);
    const answers: unknown[][] = [];
    const waits: (number | undefined)[][] = [];
    for (const email of [a.email, `${randomUUID()}@prueba.invalid`]) {
      const seen: unknown[] = [];
      const wait: (number | undefined)[] = [];
      for (let i = 0; i < 7; i++) {
        const r = await new Browser(api).post("sign-in", { email, password: "equivocada-equivocada" });
        const { category, code, message, details } = ErrorResponseSchema.parse(r.body);
        const after = r.headers["retry-after"];
        seen.push([r.status, category, code, message, details, r.cookies, after === undefined ? "sin retry-after" : "con retry-after"]);
        wait.push(after === undefined ? undefined : Number(after));
      }
      answers.push(seen);
      waits.push(wait);
    }
    expect(answers[0]).toEqual(answers[1]);
    // Retry-After cuenta los segundos que faltan, redondeados hacia arriba con el reloj de PostgreSQL, que en Docker
    // retrocede: uno más o uno menos (D-KIT-091, como B6-09 en D-KIT-075).
    waits[0]?.forEach((seconds, i) => {
      const reference = waits[1]?.[i];
      if (seconds !== undefined && reference !== undefined) expect(Math.abs(seconds - reference)).toBeLessThanOrEqual(1);
    });
    expect(answers[0]?.at(0)).toContain("invalid_credentials");
    expect(answers[0]?.at(-1)).toContain("too_many_attempts");
  });
});

describe("B5-14 origen de las escrituras", () => {
  it.each([["ausente", undefined], ["ajeno", "https://otro.invalid"], ["null", "null"], ["parecido", `${ORIGIN}.otro.invalid`], ["sin HTTPS", ORIGIN.replace("https", "http")]])("%s: rechazada", async (_, origin) => {
    const { a, b } = await signedIn();
    b.headers = origin === undefined ? {} : { origin };
    for (const r of [await b.post("sign-out"), await b.post("sessions/revoke-others"), await b.send("POST", "/test/write", {})]) {
      expect([r.status, r.code]).toEqual([403, "origin_not_allowed"]);
    }
    const anonymous = new Browser(api);
    anonymous.headers = b.headers;
    expect((await anonymous.signIn(a)).code).toBe("origin_not_allowed"); // también sin cookie
    expect(await b.alive()).toBe(200); // leer sí se puede, y la sesión sigue
  });

  it("sin cookie y fuera de /auth no se exige: lo necesitarán los webhooks", async () => {
    const b = new Browser(api);
    b.headers = {};
    expect((await b.send("POST", "/test/write", {})).status).toBe(200);
  });
});

describe("B5-15 códigos de respaldo", () => {
  it("usado dos veces, también a la vez: solo funciona una", async () => {
    const a = await createAccount(db);
    const { factor } = await withFactor(api, a);
    const body = { method: "backup_code", code: factor.backupCodes[0] };
    const browsers: Browser[] = [];
    for (let i = 0; i < 5; i++) browsers.push(await pending(a));
    const answers = await Promise.all(browsers.map(async (b) => b.post("second-factor", body)));
    expect(answers.filter((r) => r.status === 204)).toHaveLength(1);
    // Quien pierde la carrera por poco debe empezar de nuevo: Better Auth ya consumió su inicio.
    expect(answers.filter((r) => ["invalid_code", "second_factor_expired"].includes(r.code ?? ""))).toHaveLength(4);
    expect((await (await pending(a)).post("second-factor", body)).code).toBe("invalid_code");
  });

  it("generar códigos nuevos exige segundo factor y contraseña, y anula los anteriores", async () => {
    const plain = await signedIn();
    expect((await plain.b.post("second-factor/backup-codes", { password: plain.a.password })).code).toBe("second_factor_not_active");
    const a = await createAccount(db);
    const { factor, browser } = await withFactor(api, a);
    expect((await browser.post("second-factor/backup-codes", { password: "equivocada" })).code).toBe("invalid_password");
    const { backup_codes: codes } = BackupCodesResponseSchema.parse((await browser.post("second-factor/backup-codes", { password: a.password })).body);
    expect(codes).toHaveLength(10);
    const b = await pending(a);
    expect((await b.post("second-factor", { method: "backup_code", code: factor.backupCodes[0] })).code).toBe("invalid_code");
    expect((await b.post("second-factor", { method: "backup_code", code: codes[0] })).status).toBe(204);
  });
});

describe("B5-16 retirar el factor", () => {
  it("exige segundo factor en la sesión, contraseña y código; después cierra todas las sesiones", async () => {
    const plain = await signedIn();
    const zero = { method: "totp", code: "000000" };
    expect((await plain.b.post("second-factor/reset", { password: plain.a.password, second_factor: zero })).code).toBe("second_factor_not_active");

    const a = await createAccount(db);
    const { factor, browser } = await withFactor(api, a);
    const reset = async (password: string, code: string) => browser.post("second-factor/reset", { password, second_factor: { method: "totp", code } });
    expect((await reset(a.password, wrongCode(factor.secret))).code).toBe("invalid_code");
    expect((await reset("equivocada", totp(factor.secret))).code).toBe("invalid_password");
    expect((await browser.post("second-factor/reset", { password: a.password })).code).toBe("invalid_input");
    // Tampoco se puede sustituir sin retirarlo antes.
    expect((await browser.post("second-factor/enroll", { password: a.password })).code).toBe("second_factor_already_active");
    expect(await browser.alive()).toBe(200);
    browser.ip = newIp();
    expect((await reset(a.password, totp(factor.secret))).status).toBe(204);
    expect(browser.jar.size).toBe(0);
    expect(await sessionRows(a)).toEqual([]);
    expect(await db.admin("select 1 from auth.two_factors where user_id = $1", [a.id])).toEqual([]);
    await signedIn(a); // solo la contraseña, hasta activar otro
  });

  it("una sesión robada no sirve para adivinar el código, aunque cambie de IP", async () => {
    const a = await createAccount(db);
    const { factor, browser } = await withFactor(api, a);
    const codes: (string | undefined)[] = [];
    for (let i = 0; i < 12; i++) {
      browser.ip = newIp();
      codes.push((await browser.post("second-factor/reset", { password: a.password, second_factor: { method: "totp", code: wrongCode(factor.secret) } })).code);
    }
    expect(codes.slice(0, 6)).toEqual(Array.from({ length: 6 }, () => "invalid_code"));
    expect(codes.filter((c) => c === "too_many_attempts").length).toBeGreaterThanOrEqual(3);
  });
});

describe("B5-17 membresía revocada con la sesión abierta (MT-14)", () => {
  it("denegada en la operación siguiente, sin afectar al otro comercio ni a la sesión", async () => {
    const { a, b } = await signedIn();
    const one = await tenantWith({ [a.id]: "admin" });
    const two = await tenantWith({ [a.id]: "admin" });
    expect([(await b.enter(one)).status, (await b.enter(two)).status]).toEqual([200, 200]);
    await db.admin("update app.memberships set status = 'revoked' where tenant_id = $1", [one]);
    expect(await b.enter(one)).toMatchObject({ status: 404, code: "not_found" });
    expect([(await b.enter(two)).status, await b.alive()]).toEqual([200, 200]);
  });
});

describe("B5-19 la identidad solo sale de la sesión", () => {
  it("ningún dato del cliente sirve como usuario", async () => {
    const a = await createAccount(db);
    const tenant = await tenantWith({ [a.id]: "admin" });
    const b = new Browser(api);
    b.headers = { ...b.headers, authorization: `Bearer ${a.id}`, "x-user-id": a.id };
    b.jar.set("__Secure-saas.session_token", a.id);
    expect((await b.send("GET", `/test/tenants/${tenant}?user_id=${a.id}&userId=${a.id}`)).status).toBe(401);
  });
});

describe("B5-20 conexión de auth cortada en uso", () => {
  it("falla solo esa petición y la API sigue", async () => {
    const { b } = await signedIn();
    const waiting = "from pg_stat_activity where usename = 'saas_auth' and wait_event_type = 'Lock' and datname = current_database()";
    const lock = await db.pool("postgres").connect();
    await lock.query("begin; lock table auth.sessions in access exclusive mode");
    const stuck = b.alive();
    await expect.poll(async () => db.admin(`select 1 ${waiting}`)).toHaveLength(1);
    await db.admin(`select pg_terminate_backend(pid) ${waiting}`);
    expect(await stuck).toBe(500);
    await lock.query("rollback");
    lock.release();
    expect(await b.alive()).toBe(200);
    expect((await api.app.inject("/health/ready")).statusCode).toBe(200);
  });
});

describe("comando de cuentas (§8)", () => {
  it("restablecer la contraseña cierra todas las sesiones y conserva el factor; retirarlo es aparte", async () => {
    const a = await createAccount(db);
    const { browser } = await withFactor(api, a);
    const admin = accountsOf(db);
    const { userId, password } = await admin.resetPassword(a.email.toUpperCase());
    expect(userId).toBe(a.id);
    expect(await browser.alive()).toBe(401);
    expect((await new Browser(api).signIn(a)).code).toBe("invalid_credentials");
    await pending({ ...a, password });
    expect(await admin.removeSecondFactor(a.email)).toEqual({ userId: a.id });
    await signedIn({ ...a, password });
    await expect(admin.create({ email: a.email.toUpperCase(), name: "x" })).rejects.toMatchObject({ code: "email_in_use" });
    await expect(admin.resetPassword("nadie@prueba.invalid")).rejects.toMatchObject({ code: "account_not_found" });
    await admin.close();
  });
});
