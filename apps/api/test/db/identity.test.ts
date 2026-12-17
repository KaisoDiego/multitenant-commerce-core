import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProduct, type TestDatabase } from "../../../../db/test/support/database.js";
import { accountsOf, type Api, Browser, confirm, createAccount, enroll, newIp, ownerWithShop, type Person, person, startApi, totp, withFactor, wrongCode } from "./support.js";

let db: TestDatabase;
let api: Api;
beforeAll(async () => { db = await createProduct(); api = startApi(db); });
afterAll(async () => { await api.close(); await db.close(); });

/** Una entrada por sesión abierta: si tiene la identidad confirmada; primero las no confirmadas, sin depender del reloj (A-08). */
const confirmed = async (p: Person) =>
  (await db.admin<{ c: boolean }>("select confirmed_at is not null c from auth.sessions where user_id = $1 order by c", [p.a.id])).map((r) => r.c);
/** Otra sesión de la misma cuenta. */
async function another(p: Person): Promise<Person> {
  const b = new Browser(api);
  await b.signIn(p.a);
  if (p.factor) expect((await b.post("second-factor", { method: "totp", code: totp(p.factor.secret) })).status).toBe(204);
  return { ...p, b };
}
/** Cambia algo que exige la identidad confirmada. */
const sensitive = async (b: Browser, shop: string) => {
  const r = await b.send("POST", `/api/v1/tenants/${shop}/invitations`, { email: `${crypto.randomUUID()}@prueba.invalid`, role: "operator" });
  return r.status === 201 ? "ok" : r.code;
};

/**
 * La confirmación ya comprobó la contraseña y espera para guardar; entretanto, otra operación cambia los datos de acceso.
 * Se fija el orden bloqueando la fila de la cuenta, que es lo primero que toma al guardar.
 */
async function interleave(p: Person, change: () => Promise<void>): Promise<string | undefined> {
  const lock = await db.pool("postgres").connect();
  try {
    await lock.query("begin");
    await lock.query("select 1 from auth.users where id = $1 for update", [p.a.id]);
    const pending = confirm(p);
    await expect.poll(async () => db.admin("select 1 from pg_stat_activity where datname = current_database() and usename = 'saas_auth' and wait_event_type = 'Lock'")).toHaveLength(1);
    await change();
    await lock.query("commit");
    return (await pending).code;
  } finally {
    lock.release();
  }
}

describe("B6-36 la confirmación es de una sesión y la decide el servidor", () => {
  it("ni otra sesión de la misma cuenta, ni otra cuenta", async () => {
    const owner = await ownerWithShop(db, api);
    const second = await another(owner);
    const partner = await person(db, api, true);
    await db.admin("insert into app.memberships (tenant_id, user_id, role, status) values ($1, $2, 'owner', 'active')", [owner.shop, partner.a.id]);
    expect([await sensitive(owner.b, owner.shop), await sensitive(second.b, owner.shop), await sensitive(partner.b, owner.shop)])
      .toEqual(["ok", "identity_confirmation_required", "identity_confirmation_required"]);
    expect(await confirmed(owner)).toEqual([false, true]);
  });

  it("enviar el dato desde el cliente no sirve", async () => {
    const owner = await ownerWithShop(db, api, false);
    const { a, b, factor } = owner;
    const good = { password: a.password, second_factor: { method: "totp", code: totp(factor?.secret ?? Buffer.alloc(0)) } };
    for (const extra of [{ confirmed_at: new Date().toISOString() }, { confirmed: true }, { session_id: crypto.randomUUID() }]) {
      expect((await b.post("confirm", { ...good, ...extra })).code).toBe("invalid_input");
    }
    b.headers = { ...b.headers, "x-confirmed-at": new Date().toISOString() };
    expect(await sensitive(b, owner.shop)).toBe("identity_confirmation_required");
    expect((await b.get("session")).text).not.toContain("confirm");
  });

  it("con factor hace falta el código, aunque la contraseña sea buena; sin factor, no se admite", async () => {
    const { a, b, factor } = await ownerWithShop(db, api, false);
    const secret = factor?.secret ?? Buffer.alloc(0);
    expect((await b.post("confirm", { password: a.password })).code).toBe("second_factor_code_required");
    expect((await b.post("confirm", { password: a.password, second_factor: { method: "totp", code: wrongCode(secret) } })).code).toBe("invalid_code");
    expect((await b.post("confirm", { password: "equivocada", second_factor: { method: "totp", code: totp(secret) } })).code).toBe("invalid_password");
    expect(await confirmed({ a, b })).toEqual([false]);
    const backup = { method: "backup_code", code: factor?.backupCodes[0] };
    expect((await b.post("confirm", { password: a.password, second_factor: backup })).status).toBe(204);
    expect(await confirmed({ a, b })).toEqual([true]);
    expect((await b.post("confirm", { password: a.password, second_factor: backup })).code).toBe("invalid_code"); // sirve una vez

    const plain = await person(db, api);
    expect((await plain.b.post("confirm", { password: plain.a.password, second_factor: { method: "totp", code: "000000" } })).code).toBe("second_factor_not_active");
    expect((await confirm(plain)).status).toBe(204);
    expect((await new Browser(api).post("confirm", { password: plain.a.password })).code).toBe("not_authenticated");
  });

  it("una sesión robada no sirve para adivinar la contraseña, aunque cambie de IP", async () => {
    const { b } = await person(db, api);
    const codes: (string | undefined)[] = [];
    for (let i = 0; i < 10; i++) {
      b.ip = newIp();
      codes.push((await b.post("confirm", { password: "equivocada" })).code);
    }
    expect(codes.filter((c) => c === "too_many_attempts").length).toBeGreaterThanOrEqual(2);
  });
});

describe("B6-37 cuándo deja de valer", () => {
  it("a los 9 minutos vale y a los 11 no", async () => {
    const owner = await ownerWithShop(db, api);
    for (const [minutes, expected] of [[9, "ok"], [11, "identity_confirmation_required"]] as const) {
      await db.admin("update auth.sessions set confirmed_at = now() - make_interval(mins => $2) where user_id = $1", [owner.a.id, minutes]);
      expect(await sensitive(owner.b, owner.shop)).toBe(expected);
    }
  });

  it("cambiar la contraseña la borra también en la sesión que se conserva", async () => {
    const owner = await ownerWithShop(db, api);
    expect((await owner.b.post("password", { current_password: owner.a.password, new_password: "una-clave-nueva-larga" })).status).toBe(204);
    expect(await confirmed(owner)).toEqual([false]);
    expect(await sensitive(owner.b, owner.shop)).toBe("identity_confirmation_required");
  });

  it("activar el factor la borra, y la sesión nueva no la hereda", async () => {
    const p = await person(db, api);
    expect((await confirm(p)).status).toBe(204);
    const factor = await enroll(p.b, p.a);
    expect((await p.b.post("second-factor/activate", { code: totp(factor.secret) })).status).toBe(204);
    expect(await confirmed(p)).toEqual([false]);
  });

  it("generar códigos nuevos la borra en todas las sesiones de la cuenta, y en ninguna otra", async () => {
    const owner = await ownerWithShop(db, api);
    const second = await another(owner);
    const bystander = await ownerWithShop(db, api);
    expect((await confirm(second)).status).toBe(204);
    expect(await confirmed(owner)).toEqual([true, true]);
    expect((await owner.b.post("second-factor/backup-codes", { password: owner.a.password })).status).toBe(200);
    expect([await confirmed(owner), await confirmed(bystander)]).toEqual([[false, false], [true]]);
  });

  it("cerrar, retirar el factor o restablecer por comando: desaparece con la sesión", async () => {
    const closed = await ownerWithShop(db, api);
    await closed.b.post("sign-out");
    const removed = await ownerWithShop(db, api);
    const code = { method: "totp", code: totp(removed.factor?.secret ?? Buffer.alloc(0)) };
    expect((await removed.b.post("second-factor/reset", { password: removed.a.password, second_factor: code })).status).toBe(204);
    const reset = await ownerWithShop(db, api);
    const admin = accountsOf(db);
    await admin.resetPassword(reset.a.email);
    await admin.close();
    for (const p of [closed, removed, reset]) expect(await confirmed(p)).toEqual([]);
  });

  it("nunca queda confirmada con la contraseña anterior", async () => {
    const p = await person(db, api);
    const other = await another(p);
    const code = await interleave(p, async () => {
      expect((await other.b.post("password", { current_password: p.a.password, new_password: "una-clave-nueva-larga" })).status).toBe(204);
    });
    expect(code).toBe("credentials_changed");
    expect(await confirmed(p)).toEqual([false]);
    expect(await interleave({ a: { ...p.a, password: "una-clave-nueva-larga" }, b: other.b }, async () => Promise.resolve())).toBeUndefined(); // inversa
    expect(await confirmed(p)).toEqual([true]);
  });

  it("ni si el factor o sus códigos cambian entretanto", async () => {
    const a = await createAccount(db);
    const { browser, factor } = await withFactor(api, a);
    for (const change of ["update auth.users set updated_at = clock_timestamp() where id = $1", "update auth.users set two_factor_enabled = false where id = $1"]) {
      const lock = await db.pool("postgres").connect();
      await lock.query("begin");
      await lock.query(change, [a.id]);
      const pending = confirm({ a, b: browser, factor });
      await expect.poll(async () => db.admin("select 1 from pg_stat_activity where datname = current_database() and usename = 'saas_auth' and wait_event_type = 'Lock'")).toHaveLength(1);
      await lock.query("commit");
      lock.release();
      expect((await pending).code).toBe("credentials_changed");
    }
    expect(await db.admin("select 1 from auth.sessions where user_id = $1 and confirmed_at is not null", [a.id])).toEqual([]);
  });
});
