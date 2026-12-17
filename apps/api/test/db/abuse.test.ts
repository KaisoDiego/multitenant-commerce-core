import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProduct, type TestDatabase } from "../../../../db/test/support/database.js";
import { type Api, Browser, createAccount, newIp, SECRETS, startApi, totp, withFactor, wrongCode } from "./support.js";

let db: TestDatabase;
let api: Api;
beforeAll(async () => { db = await createProduct(); api = startApi(db); });
afterAll(async () => { await api.close(); await db.close(); });

const WRONG = "equivocada-equivocada";
const unknown = () => ({ email: `${randomUUID()}@prueba.invalid`, password: WRONG });

describe("B5-12 intentos repetidos", () => {
  it("desde una IP contra muchas cuentas: frenado, y reiniciar la API no borra el contador", async () => {
    const ip = newIp();
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await new Browser(api, ip).post("sign-in", unknown())).status);
    expect(statuses).toEqual([401, 401, 401, 429, 429]);
    const restarted = startApi(db);
    const r = await new Browser(restarted, ip).post("sign-in", unknown());
    expect([r.status, r.code]).toEqual([429, "too_many_attempts"]);
    expect(Number(r.headers["retry-after"])).toBeGreaterThan(0);
    // La memoria de la biblioteca sobrevive a un reinicio dentro del mismo proceso: lo anterior no basta para probarlo.
    // Si al borrar la fila se levanta el freno, la decisión sale de PostgreSQL.
    expect(await db.admin("delete from auth.rate_limits where key like $1 returning key", [`%${ip}%`])).not.toHaveLength(0);
    expect((await new Browser(restarted, ip).post("sign-in", unknown())).status).toBe(401);
    await restarted.close();
  });

  it.each(["x-forwarded-for", "x-saas-client-ip", "x-real-ip", "forwarded", "cf-connecting-ip"])("con una IP falsa en %s: frenado igual", async (header) => {
    const ip = newIp();
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      const b = new Browser(api, ip);
      b.headers = { ...b.headers, [header]: newIp() };
      statuses.push((await b.post("sign-in", unknown())).status);
    }
    expect(statuses).toEqual([401, 401, 401, 429]);
  });

  it("tras un proxy de confianza cuenta la IP que añadió el proxy, no la que escriba el cliente", async () => {
    const behind = startApi(db, { trustedProxies: ["10.0.0.0/8"] });
    const attempt = async (client: string, forged: string) => {
      const b = new Browser(behind, "10.1.2.3");
      b.headers = { ...b.headers, "x-forwarded-for": `${forged}, ${client}` };
      return (await b.post("sign-in", unknown())).status;
    };
    const real = newIp();
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push(await attempt(real, newIp()));
    expect(statuses).toEqual([401, 401, 401, 429]);
    expect(await attempt(newIp(), real)).toBe(401); // otro cliente del mismo proxy no queda frenado
    await behind.close();
  });

  it("desde muchas IP contra una cuenta: espera creciente con tope, y el dueño entra al cumplirse", async () => {
    const a = await createAccount(db);
    const fail = async (email = a.email) => new Browser(api).post("sign-in", { email, password: WRONG });
    const state = async () => (await db.admin<{ wait: number }>("select extract(epoch from blocked_until - updated_at)::float8 wait from auth.login_attempts where failures >= 6"))[0];
    for (let i = 0; i < 6; i++) expect((await fail()).status).toBe(401);
    const waits: number[] = [];
    for (let i = 0; i < 8; i++) {
      waits.push(Math.round((await state())?.wait ?? 0));
      await db.admin("update auth.login_attempts set blocked_until = now() + interval '1 minute' where failures >= 6");
      // También con la contraseña correcta: si no, el freno revelaría cuál es.
      expect((await new Browser(api).signIn(a)).code).toBe("too_many_attempts");
      await db.admin("update auth.login_attempts set blocked_until = now() where failures >= 6");
      expect((await fail(a.email.toUpperCase())).status).toBe(401); // cambiar mayúsculas no abre otro contador
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 32, 60, 60]);
    await db.admin("update auth.login_attempts set blocked_until = now() where failures >= 6");
    expect((await new Browser(api).signIn(a)).status).toBe(200);
    expect(await state()).toBeUndefined(); // acertar lo borra
  });

  it("muchos a la vez contra una cuenta: no se cuela ninguno de más", async () => {
    const a = await createAccount(db);
    const answers = await Promise.all(Array.from({ length: 30 }, async () => new Browser(api).post("sign-in", { email: a.email, password: WRONG })));
    const allowed = answers.filter((r) => r.status === 401).length;
    expect(allowed).toBeGreaterThanOrEqual(6);
    expect(allowed).toBeLessThanOrEqual(7); // uno más si la prueba tarda más de un segundo
    expect(answers.filter((r) => r.status === 429)).toHaveLength(30 - allowed);
  });

  it("una IP ya frenada no gasta intentos de la cuenta", async () => {
    const ip = newIp();
    const a = await createAccount(db);
    for (let i = 0; i < 12; i++) await new Browser(api, ip).post("sign-in", { email: a.email, password: WRONG });
    expect((await new Browser(api).signIn(a)).status).toBe(200);
  });

  it("el contador de la cuenta no guarda el correo en claro", async () => {
    const input = unknown();
    await new Browser(api).post("sign-in", input);
    const rows = await db.admin("select * from auth.login_attempts");
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain("@");
  });

  it("segundo factor: 10 fallos bloquean 15 minutos, aunque cambien la IP y el inicio", async () => {
    const a = await createAccount(db);
    const { factor } = await withFactor(api, a);
    const attempt = async (code: string) => {
      const b = new Browser(api);
      await b.signIn(a);
      return b.post("second-factor", { method: "totp", code });
    };
    for (let i = 0; i < 10; i++) expect((await attempt(wrongCode(factor.secret))).code).toBe("invalid_code");
    expect(await attempt(totp(factor.secret))).toMatchObject({ status: 429, code: "too_many_attempts" });
    const [row] = await db.admin<{ minutes: number }>("select extract(epoch from locked_until - now())::float8 / 60 minutes from auth.two_factors where user_id = $1", [a.id]);
    expect(row?.minutes).toBeGreaterThan(14);
    await db.admin("update auth.two_factors set locked_until = now() - interval '1 hour' where user_id = $1", [a.id]);
    expect((await attempt(totp(factor.secret))).status).toBe(204);
  });

  it("una sesión robada no sirve para adivinar la contraseña", async () => {
    const a = await createAccount(db);
    const b = new Browser(api);
    await b.signIn(a);
    const codes: (string | undefined)[] = [];
    for (let i = 0; i < 12; i++) {
      b.ip = newIp();
      codes.push((await b.post("second-factor/enroll", { password: `equivocada-${String(i)}` })).code);
    }
    expect(codes.slice(0, 6)).toEqual(Array.from({ length: 6 }, () => "invalid_password"));
    expect(codes.filter((c) => c === "too_many_attempts").length).toBeGreaterThanOrEqual(3);
  });
});

describe("clave de Better Auth (§7)", () => {
  it("cambiarla conservando la anterior mantiene los segundos factores; sin la anterior, se pierden", async () => {
    const a = await createAccount(db);
    const { factor } = await withFactor(api, a);
    const next = { version: 2, value: randomBytes(32).toString("hex") };
    const attempt = async (other: Api) => {
      const b = new Browser(other);
      await b.signIn(a);
      const { status } = await b.post("second-factor", { method: "totp", code: totp(factor.secret) });
      await other.close();
      return status;
    };
    expect(await attempt(startApi(db, { secrets: [next, ...SECRETS] }))).toBe(204);
    expect(await attempt(startApi(db, { secrets: [next] }))).toBe(500);
  });
});

describe("limpieza", () => {
  it("al entrar alguien se borran las sesiones vencidas, que contienen direcciones IP", async () => {
    const a = await createAccount(db);
    await new Browser(api).signIn(a);
    await db.admin("update auth.sessions set expires_at = now() - interval '1 hour' where user_id = $1", [a.id]);
    await new Browser(api).signIn(await createAccount(db));
    expect(await db.admin("select 1 from auth.sessions where user_id = $1", [a.id])).toEqual([]);
  });
});
