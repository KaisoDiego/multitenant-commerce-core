import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addUser, createProduct, type TestDatabase } from "./support/database.js";
import { QUICK } from "./support/quick.js";
import {
  addMember, addPlatformAdmin, alone, asMember, at, type Call, calls, createShop, deadlocks, newDeadlocks, enter, inShop, newToken, ordered, outcome, outside, pidOf, run, type ShopRole, waitUntilBlocked,
} from "./support/shop.js";

let db: TestDatabase;
beforeAll(async () => { db = await createProduct(); });
afterAll(async () => { await db.close(); });

const member = async (id: string) => (await db.admin<{ role: string; status: string; version: number }>("select role, status, version from app.memberships where id = $1", [id]))[0];
const availableOwners = async (tenant: string) => Number((await db.admin<{ n: string }>(
  `select count(*) n from app.memberships m left join app.user_states s using (user_id)
    where m.tenant_id = $1 and m.role = 'owner' and m.status = 'active' and coalesce(s.status, 'active') = 'active'`, [tenant]))[0]?.n);
const actions = async (tenant: string) => (await db.admin<{ action: string }>("select action from app.audit_logs where tenant_id = $1 order by number", [tenant])).map((r) => r.action);
const emailOf = (user: string) => `${user}@prueba.invalid`;
async function invite(tenant: string, owner: string, role: ShopRole = "operator", user?: string) {
  const invited = user ?? await addUser(db);
  const token = newToken();
  const id = String(await asMember(db, owner, tenant, calls.invite(owner, emailOf(invited), role, token)));
  return { token, id, user: invited, email: emailOf(invited) };
}
const preview = (token: string): Call => ({ text: "select * from guard.preview_invitation($1)", values: [token] });

describe("C1 y C2: condiciones de entrada de las funciones", () => {
  it.each(["repeatable read", "serializable"])("ninguna función que cambia datos trabaja en %s", async (level) => {
    const shop = await createShop(db, ["owner", "owner"]);
    const a = at(shop.members, 0);
    const inside = [
      calls.change(a.user, a.id, { role: "admin" }), calls.update(a.user, "x"), calls.invite(a.user, "a@prueba.invalid", "admin", newToken()), calls.revokeInvitation(a.user, randomUUID()),
      calls.decide(a.user, randomUUID(), "approved"),
    ];
    const admin = await addPlatformAdmin(db);
    const others: ["saas_app" | "saas_platform", Call[]][] = [
      ["saas_app", [
        calls.accept(newToken(), a.user, "x"), calls.beginInvited(newToken(), "x"), calls.deny(a.user, shop.id), calls.begin(randomUUID(), "account.password_changed", a.user, a.user),
        calls.finish(randomUUID(), "completed"),
      ]],
      ["saas_platform", [
        calls.setState(randomUUID(), a.user, "suspended"), calls.begin(randomUUID(), "user.reactivated", a.user, null, "x"), { text: "select * from guard.verify_chains(true)", values: [] },
        calls.createTenant(admin, `s-${randomUUID()}`, a.user), calls.tenantState(admin, shop.id, "suspended"), calls.requestSupport(admin, shop.id, ["members"]),
        calls.closeGrant(admin, randomUUID()), calls.openAccess(admin, randomUUID(), "members", randomUUID(), { pid: 1, started: "now" }), calls.closeAccess(randomUUID(), "failed"),
        { text: "select * from guard.prepare_checkpoint()", values: [] }, { text: "select guard.confirm_checkpoint(1, 'x')", values: [] },
      ]],
    ];
    for (const [role, list] of [["saas_app", inside] as const, ...others]) {
      const c = await db.shared(role).connect();
      for (const call of list) {
        await c.query(`begin isolation level ${level}`);
        if (list === inside) await c.query("select * from access.enter_as_member($1, $2)", [a.user, shop.id]);
        expect(await outcome(run(c, call)), call.text).toBe("GD001");
        await c.query("rollback");
      }
      c.release();
    }
    expect(await member(a.id)).toEqual({ role: "owner", status: "active", version: 1 });
  });

  it("sin comercio en el contexto fallan: no es un parámetro", async () => {
    const shop = await createShop(db, ["owner", "owner"]);
    const [a, b] = [at(shop.members, 0), at(shop.members, 1)];
    for (const call of [calls.change(a.user, b.id, { role: "admin" }), calls.update(a.user, "x"), calls.invite(a.user, "a@prueba.invalid", "admin", newToken()), calls.revokeInvitation(a.user, randomUUID())]) {
      expect(await outcome(alone(db, call)), call.text).toBe("GD002");
    }
  });

  it("una membresía o una invitación de otro comercio no existe", async () => {
    const [mine, other] = [await createShop(db), await createShop(db, ["owner", "operator"])];
    const [owner, victim] = [at(mine.members, 0), at(other.members, 1)];
    const foreign = await invite(other.id, at(other.members, 0).user);
    const steal = calls.change(owner.user, victim.id, { role: "admin", status: "active" });
    expect(await outcome(asMember(db, owner.user, mine.id, steal))).toBe("GD006");
    expect(await outcome(asMember(db, owner.user, mine.id, calls.revokeInvitation(owner.user, foreign.id)))).toBe("GD006");
    // Aunque la persona sea Owner de ambos, manda el comercio en el que entró.
    await addMember(db, other.id, "owner", "active", owner.user);
    expect(await outcome(asMember(db, owner.user, mine.id, steal))).toBe("GD006");
    expect(await member(victim.id)).toEqual({ role: "operator", status: "active", version: 1 });
  });
});

describe("B6-05 y §3.2: cambios de miembros", () => {
  it("cada transición permitida, y ninguna otra", async () => {
    const states = [["operator", "active"], ["admin", "active"], ["operator", "suspended"], ["operator", "revoked"]] as const;
    const allowed: string[] = [];
    const shop = await createShop(db);
    const owner = at(shop.members, 0);
    for (const [role, status] of states) {
      for (const [toRole, toStatus] of [...states, ["admin", "suspended"]] as const) {
        const m = await addMember(db, shop.id, role, status);
        const result = await outcome(asMember(db, owner.user, shop.id, calls.change(owner.user, m.id, { role: toRole, status: toStatus })));
        expect(["ok", "GD007"]).toContain(result);
        if (result === "ok") allowed.push(`${role} ${status} → ${toRole} ${toStatus}`);
        expect(await member(m.id)).toEqual(result === "ok" ? { role: toRole, status: toStatus, version: 2 } : { role, status, version: 1 });
      }
    }
    expect(allowed.toSorted()).toEqual([
      "admin active → admin suspended", "admin active → operator active", "operator active → admin active", "operator active → operator suspended", "operator active → operator revoked",
      "operator suspended → operator active", "operator suspended → operator revoked",
    ].toSorted());
  });

  it("el último Owner no se puede degradar, suspender ni revocar; tampoco si el otro está suspendido en toda la plataforma", async () => {
    const shop = await createShop(db, ["owner", "owner"]);
    const [a, b] = [at(shop.members, 0), at(shop.members, 1)];
    await alone(db, calls.setState(randomUUID(), b.user, "suspended"), "saas_platform");
    for (const change of [{ role: "admin" }, { status: "suspended" }, { status: "revoked" }] as const) {
      expect(await outcome(asMember(db, a.user, shop.id, calls.change(a.user, a.id, change)))).toBe("GD005");
    }
    expect(await member(a.id)).toEqual({ role: "owner", status: "active", version: 1 });
  });

  it("solo un Owner activo; Admin, Operator, ajenos y expulsados no, aunque estén en el contexto", async () => {
    const shop = await createShop(db, ["owner", "admin", "operator"]);
    const [owner, admin, operator] = [at(shop.members, 0), at(shop.members, 1), at(shop.members, 2)];
    const expelled = await addMember(db, shop.id, "owner", "revoked");
    for (const actor of [admin.user, operator.user, await addUser(db), expelled.user]) {
      const c = await db.shared("saas_app").connect();
      for (const call of [calls.change(actor, operator.id, { role: "admin" }), calls.invite(actor, "a@prueba.invalid", "admin", newToken()), calls.revokeInvitation(actor, randomUUID())]) {
        await enter(c, owner.user, shop.id);
        expect(await outcome(run(c, call)), call.text).toBe("GD003");
        await c.query("rollback");
      }
      c.release();
    }
  });

  it("con SQL directo, saas_app no escribe nada en app ni llega a las funciones internas", async () => {
    const shop = await createShop(db, ["owner", "operator"]);
    const owner = at(shop.members, 0).user;
    const c = await db.shared("saas_app").connect();
    await enter(c, owner, shop.id);
    for (const text of [
      "insert into app.memberships (tenant_id, user_id, role, status) select tenant_id, user_id, 'owner', 'active' from app.memberships", "update app.memberships set role = 'owner'",
      "delete from app.memberships", "update app.tenants set name = 'x'", "delete from app.invitations", "update app.invitations set status = 'pending'",
      "insert into app.audit_logs (action) values ('x')", "delete from app.audit_logs", "update app.audit_chains set last_number = 0", "select * from app.audit_chains",
      "select token_sha256 from app.invitations", "select * from app.user_states", "select * from app.account_operations", "select * from app.audit_checkpoints",
      `select guard.append_audit(null, null, 'user.suspended', 'user', '${owner}', 'ok', null, null, null, null)`, "select guard.verify_chains(true)",
      `select guard.set_user_state('${owner}', '${owner}', 'suspended', null, 'x', null)`,
    ]) {
      await c.query("savepoint s");
      expect(await outcome(c.query(text)), text).toBe("42501");
      await c.query("rollback to s");
    }
    await c.query("rollback");
    c.release();
  });

  it("B6-21 versión anticuada: conflicto sin cambios", async () => {
    const shop = await createShop(db, ["owner", "operator"]);
    const [owner, m] = [at(shop.members, 0), at(shop.members, 1)];
    await asMember(db, owner.user, shop.id, calls.change(owner.user, m.id, { role: "admin", status: "active" }));
    expect(await outcome(asMember(db, owner.user, shop.id, calls.change(owner.user, m.id, { role: "operator", status: "active" })))).toBe("GD004");
    expect(await member(m.id)).toEqual({ role: "admin", status: "active", version: 2 });
    await asMember(db, owner.user, shop.id, calls.update(owner.user, "Nuevo"));
    expect(await outcome(asMember(db, owner.user, shop.id, calls.update(owner.user, "Otro")))).toBe("GD004");
    expect(await db.admin("select name, version from app.tenants where id = $1", [shop.id])).toEqual([{ name: "Nuevo", version: 2 }]);
  });

  it("configuración: Owner y Admin, con una zona horaria existente", async () => {
    const shop = await createShop(db, ["owner", "admin", "operator"]);
    const [admin, operator] = [at(shop.members, 1).user, at(shop.members, 2).user];
    expect(await outcome(asMember(db, operator, shop.id, calls.update(operator, "x")))).toBe("GD003");
    expect(await outcome(asMember(db, admin, shop.id, calls.update(admin, "x", 1, randomUUID(), "America/Inventada")))).toBe("GD010");
    expect(await asMember(db, admin, shop.id, calls.update(admin, "x", 1, randomUUID(), "UTC"))).toBe(2);
    const [log] = await db.admin<{ context: string }>("select context from app.audit_logs where tenant_id = $1 and action = 'tenant.updated'", [shop.id]);
    expect(JSON.parse(log?.context ?? "")).toEqual({ version: 2, name_changed: true, timezone_changed: true });
  });
});

describe("B6-06 escenarios de §3.3 con el orden fijado", () => {
  it("1. dos Owner que se revocan entre sí", async () => {
    for (const [i, j] of [[0, 1], [1, 0]] as const) {
      const shop = await createShop(db, ["owner", "owner"]);
      const [a, b] = [at(shop.members, i), at(shop.members, j)];
      expect(await ordered(db,
        inShop(a.user, shop.id, calls.change(a.user, b.id, { status: "revoked" })), inShop(b.user, shop.id, calls.change(b.user, a.id, { status: "revoked" })),
      )).toEqual(["ok", "GD003"]);
      expect(await availableOwners(shop.id)).toBe(1);
    }
  });

  it("2. dos Owner que se degradan a sí mismos", async () => {
    const shop = await createShop(db, ["owner", "owner"]);
    const [a, b] = [at(shop.members, 0), at(shop.members, 1)];
    expect(await ordered(db,
      inShop(a.user, shop.id, calls.change(a.user, a.id, { role: "admin" })), inShop(b.user, shop.id, calls.change(b.user, b.id, { role: "admin" })),
    )).toEqual(["ok", "GD005"]);
    expect(await availableOwners(shop.id)).toBe(1);
  });

  it("3. el único Owner se revoca mientras alguien acepta una invitación de Owner", async () => {
    const shop = await createShop(db);
    const owner = at(shop.members, 0);
    const invited = await invite(shop.id, owner.user, "owner");
    expect(await ordered(db,
      outside(calls.accept(invited.token, invited.user, invited.email)), inShop(owner.user, shop.id, calls.change(owner.user, owner.id, { status: "revoked" })),
    )).toEqual(["ok", "ok"]);
    expect(await availableOwners(shop.id)).toBe(1);

    const other = await createShop(db);
    const only = at(other.members, 0);
    const late = await invite(other.id, only.user, "owner");
    expect(await outcome(asMember(db, only.user, other.id, calls.change(only.user, only.id, { status: "revoked" })))).toBe("GD005");
    expect(await alone(db, calls.accept(late.token, late.user, late.email))).toEqual({ r: true });
    expect(await availableOwners(other.id)).toBe(2);
  });

  it("4 y B6-04. configuración contra revocación, en ambos órdenes", async () => {
    const shop = await createShop(db, ["owner", "owner"]);
    const [a, b] = [at(shop.members, 0), at(shop.members, 1)];
    expect(await ordered(db, inShop(a.user, shop.id, calls.update(a.user, "Primero")), inShop(b.user, shop.id, calls.change(b.user, a.id, { status: "revoked" })))).toEqual(["ok", "ok"]);
    const other = await createShop(db, ["owner", "owner"]);
    const [c, d] = [at(other.members, 0), at(other.members, 1)];
    expect(await ordered(db, inShop(d.user, other.id, calls.change(d.user, c.id, { status: "revoked" })), inShop(c.user, other.id, calls.update(c.user, "Tarde")))).toEqual(["ok", "GD003"]);
    expect(await db.admin("select name from app.tenants where id = $1", [other.id])).toEqual([{ name: "Comercio" }]);
  });

  it("5. el comercio se suspende durante un cambio de miembros", async () => {
    const shop = await createShop(db, ["owner", "operator"]);
    const [owner, m] = [at(shop.members, 0), at(shop.members, 1)];
    const root = await db.pool("postgres", 1).connect();
    await root.query("begin");
    await root.query("update app.tenants set status = 'suspended' where id = $1", [shop.id]);
    const c = await db.shared("saas_app").connect();
    const pid = await pidOf(c);
    const pending = outcome(inShop(owner.user, shop.id, calls.change(owner.user, m.id, { role: "admin", status: "active" }))(c));
    await waitUntilBlocked(db, pid);
    await root.query("commit");
    expect(await pending).toBe("GD003");
    await c.query("rollback");
    c.release();
    root.release();
  });

  it("D14: una membresía bloqueada por el administrador también se espera y se vuelve a leer", async () => {
    const shop = await createShop(db, ["owner", "operator"]);
    const [owner, m] = [at(shop.members, 0), at(shop.members, 1)];
    const root = await db.pool("postgres", 1).connect();
    await root.query("begin");
    await root.query("update app.memberships set status = 'revoked' where id = $1", [owner.id]);
    const c = await db.shared("saas_app").connect();
    const pid = await pidOf(c);
    const pending = outcome(inShop(owner.user, shop.id, calls.change(owner.user, m.id, { role: "admin", status: "active" }))(c));
    await waitUntilBlocked(db, pid);
    expect((await root.query<{ ok: boolean }>("select version = 1 ok from app.memberships where id = $1", [m.id])).rows).toEqual([{ ok: true }]);
    await root.query("commit");
    expect(await pending).toBe("GD003");
    await c.query("rollback");
    c.release();
    root.release();
  });

  it("200 repeticiones al azar: siempre queda un Owner y ningún bloqueo mutuo", async () => {
    const before = await deadlocks(db);
    const codes = new Set<string>();
    // En el modo rápido (O7), 20 rondas; en `test:db`, `pnpm defects` y los cierres, siempre 200.
    for (let round = 0; round < (QUICK ? 20 : 200); round++) {
      const shop = await createShop(db, ["owner", "owner", "admin"]);
      const [a, b, c] = [at(shop.members, 0), at(shop.members, 1), at(shop.members, 2)];
      const invited = await invite(shop.id, b.user, "owner");
      const work = [
        async () => asMember(db, a.user, shop.id, calls.change(a.user, b.id, { status: "revoked" })), async () => asMember(db, b.user, shop.id, calls.change(b.user, a.id, { status: "revoked" })),
        async () => asMember(db, a.user, shop.id, calls.change(a.user, a.id, { role: "operator" })), async () => asMember(db, b.user, shop.id, calls.change(b.user, b.id, { role: "operator" })),
        async () => asMember(db, a.user, shop.id, calls.update(a.user, "x")), async () => asMember(db, c.user, shop.id, calls.update(c.user, "y")),
        async () => alone(db, calls.accept(invited.token, invited.user, invited.email)), async () => asMember(db, a.user, shop.id, calls.change(a.user, c.id, { role: "owner" })),
      ].map((job) => ({ job, order: Math.random() })).toSorted((x, y) => x.order - y.order);
      for (const code of await Promise.all(work.map(async ({ job }) => outcome(job())))) codes.add(code);
      expect(await availableOwners(shop.id)).toBeGreaterThanOrEqual(1);
    }
    expect([...codes].filter((x) => !["ok", "DENIED", "GD003", "GD004", "GD005", "GD007"].includes(x))).toEqual([]);
    expect(await newDeadlocks(db, before)).toBe(0);
  }, 120_000);
});

const reject = async (i: { token: string; user: string; email: string }) => {
  const memberships = async () => db.admin("select id, role, status, version from app.memberships where user_id = $1", [i.user]);
  const before = await memberships();
  expect(await alone(db, calls.accept(i.token, i.user, i.email))).toEqual({ r: false });
  expect(await memberships()).toEqual(before);
};

describe("B6-07 invitaciones que no valen", () => {
  it("vencida, revocada, usada, de otro correo, inexistente o conociendo solo la huella", async () => {
    const shop = await createShop(db);
    const owner = at(shop.members, 0).user;
    const expired = await invite(shop.id, owner);
    await db.admin("update app.invitations set expires_at = now() - interval '1 minute' where id = $1", [expired.id]); // margen frente al reloj (A-08)
    await reject(expired);
    expect(await alone(db, preview(expired.token))).toBeUndefined();
    const revoked = await invite(shop.id, owner);
    await asMember(db, owner, shop.id, calls.revokeInvitation(owner, revoked.id));
    await reject(revoked);
    const used = await invite(shop.id, owner);
    expect(await alone(db, calls.accept(used.token, used.user, used.email))).toEqual({ r: true });
    const second = await addUser(db);
    await reject({ ...used, user: second });
    const other = await invite(shop.id, owner);
    await reject({ ...other, email: emailOf(second) });
    await reject({ ...other, user: second, email: emailOf(second) });
    await reject({ ...other, token: newToken() });
    const [hash] = await db.admin<{ h: string }>("select encode(token_sha256, 'hex') h from app.invitations where id = $1", [other.id]);
    await reject({ ...other, token: hash?.h ?? "" });
  });

  it.each([
    ["comercio suspendido", "update app.tenants set status = 'suspended' where id = $1", 1],
    ["Owner que invitó, expulsado", "update app.memberships set status = 'revoked' where tenant_id = $1 and user_id = $2", 2],
    ["Owner que invitó, degradado", "update app.memberships set role = 'admin' where tenant_id = $1 and user_id = $2", 2],
    ["Owner que invitó, suspendido", "update app.user_states set status = 'suspended' where $1::uuid is not null and user_id = $2", 2],
    ["usuario suspendido", "insert into app.user_states (user_id, status) select $3, 'suspended' where $1::uuid is not null and $2::uuid is not null", 3],
  ])("%s", async (_, defect, parameters) => {
    const shop = await createShop(db, ["owner", "owner"]);
    const owner = at(shop.members, 0).user;
    const i = await invite(shop.id, owner);
    await db.admin(defect, [shop.id, owner, i.user].slice(0, parameters));
    await reject(i);
  });

  it("a quien ya es miembro no le cambia nada; a quien fue revocado lo reactiva con el rol nuevo", async () => {
    const shop = await createShop(db);
    const owner = at(shop.members, 0).user;
    for (const status of ["active", "suspended"]) {
      const m = await addMember(db, shop.id, "operator", status);
      await reject(await invite(shop.id, owner, "admin", m.user));
    }
    const gone = await addMember(db, shop.id, "operator", "revoked");
    const back = await invite(shop.id, owner, "admin", gone.user);
    expect(await alone(db, calls.accept(back.token, back.user, back.email))).toEqual({ r: true });
    expect(await member(gone.id)).toEqual({ role: "admin", status: "active", version: 2 });
  });

  it("una pendiente por correo y comercio; una vencida se sustituye; el correo se borra al dejar de estarlo", async () => {
    const shop = await createShop(db);
    const owner = at(shop.members, 0).user;
    const first = await invite(shop.id, owner);
    const again = calls.invite(owner, first.email.toUpperCase(), "admin", newToken());
    expect(await outcome(asMember(db, owner, shop.id, again))).toBe("GD008");
    await db.admin("update app.invitations set expires_at = now() where id = $1", [first.id]);
    expect(await outcome(asMember(db, owner, shop.id, again))).toBe("ok");
    const revoked = await invite(shop.id, owner);
    await asMember(db, owner, shop.id, calls.revokeInvitation(owner, revoked.id));
    expect(await outcome(asMember(db, owner, shop.id, calls.revokeInvitation(owner, revoked.id)))).toBe("GD007");
    expect(await db.admin("select status, email from app.invitations where id = any($1) order by status", [[first.id, revoked.id]]))
      .toEqual([{ status: "expired", email: null }, { status: "revoked", email: null }]);
    const [row] = await db.admin<{ hours: number }>(
      "select extract(epoch from expires_at - created_at)::float / 3600 hours from app.invitations where tenant_id = $1 and status = 'pending'", [shop.id]);
    expect(row?.hours).toBeCloseTo(72, 1);
  });
});

describe("B6-23 aceptar no da acceso hasta la transacción siguiente", () => {
  it("antes, durante y después de la función no se ve nada del comercio", async () => {
    const shop = await createShop(db, ["owner", "operator"]);
    const i = await invite(shop.id, at(shop.members, 0).user);
    await db.admin("insert into app.integrations (tenant_id, provider, external_id, status) values ($1, 'whatsapp', $2, 'active')", [shop.id, randomUUID()]);
    const c = await db.shared("saas_app").connect();
    expect(await enter(c, i.user, shop.id)).toBe(false);
    await c.query("rollback; begin");
    const nothing = async () => {
      expect((await c.query<{ v: string | null }>("select current_setting('app.tenant_id', true) v")).rows[0]?.v ?? "").toBe("");
      for (const t of ["tenants", "memberships", "integrations", "invitations", "audit_logs"]) expect((await c.query(`select id from app.${t}`)).rows).toEqual([]);
    };
    await nothing();
    expect(await run(c, preview(i.token))).toEqual([{ tenant_name: "Comercio", role: "operator", valid_until: expect.any(Date) as unknown }]);
    await nothing();
    expect(await run(c, calls.accept(i.token, i.user, i.email))).toEqual([{ r: true }]);
    await nothing();
    await c.query("commit");
    await nothing();
    expect(await enter(c, i.user, shop.id)).toBe(true);
    await c.query("rollback");
    c.release();
  });

  it("con un comercio ya fijado, rechaza", async () => {
    const shop = await createShop(db);
    const owner = at(shop.members, 0).user;
    const i = await invite(shop.id, owner);
    expect(await outcome(asMember(db, owner, shop.id, calls.accept(i.token, i.user, i.email)))).toBe("TC001");
  });
});

describe("B6-24 y B6-25 simultaneidad, cortes y repeticiones", () => {
  it("20 aceptaciones a la vez, con una cuenta y con varias", async () => {
    const shop = await createShop(db);
    const owner = at(shop.members, 0).user;
    const same = await invite(shop.id, owner);
    const results = await Promise.all(Array.from({ length: 20 }, async () => alone(db, calls.accept(same.token, same.user, same.email))));
    expect(results.filter((r) => r?.r === true)).toHaveLength(1);
    expect(await db.admin("select status from app.memberships where user_id = $1", [same.user])).toEqual([{ status: "active" }]);

    const i = await invite(shop.id, owner);
    const users = await Promise.all(Array.from({ length: 20 }, async () => addUser(db)));
    const several = await Promise.all(users.map(async (u) => alone(db, calls.accept(i.token, u, i.email)))); // el mismo correo declarado
    expect(several.filter((r) => r?.r === true)).toHaveLength(1);
    expect(await db.admin("select 1 from app.memberships where user_id = any($1)", [users])).toHaveLength(1);
    expect(await db.admin("select accepted_by = any($2) ok from app.invitations where id = $1", [i.id, users])).toEqual([{ ok: true }]);
  });

  it("la conexión cortada antes de confirmar no deja nada a medias", async () => {
    const shop = await createShop(db);
    const i = await invite(shop.id, at(shop.members, 0).user);
    for (const after of ["begin", "call"]) {
      const c = await db.pool("saas_app", 1).connect();
      const pid = await pidOf(c);
      await c.query("begin");
      if (after === "call") await run(c, calls.accept(i.token, i.user, i.email));
      const closed = new Promise((r) => { c.once("end", r); });
      await db.admin("select pg_terminate_backend($1)", [pid]);
      await closed;
      c.release(true);
      expect(await db.admin("select 1 from app.memberships where user_id = $1", [i.user])).toEqual([]);
      expect(await db.admin("select status from app.invitations where id = $1", [i.id])).toEqual([{ status: "pending" }]);
    }
    expect(await alone(db, calls.accept(i.token, i.user, i.email))).toEqual({ r: true });
  });

  it("repetir con el mismo identificador: mismo resultado, un solo efecto y un solo registro", async () => {
    const shop = await createShop(db, ["owner", "owner"]);
    const [a, b] = [at(shop.members, 0), at(shop.members, 1)];
    const guest = await addUser(db);
    const token = newToken();
    for (const call of [calls.update(a.user, "Nuevo"), calls.change(a.user, b.id, { role: "admin" }), calls.invite(a.user, emailOf(guest), "operator", token)]) {
      const first = await asMember(db, a.user, shop.id, call);
      expect(await asMember(db, a.user, shop.id, call)).toEqual(first);
    }
    const accept = calls.accept(token, guest, emailOf(guest));
    for (let n = 0; n < 2; n++) expect(await alone(db, accept)).toEqual({ r: true });
    const [joined] = await db.admin<{ id: string }>("select id from app.memberships where user_id = $1", [guest]);
    expect(await member(joined?.id ?? "")).toEqual({ role: "operator", status: "active", version: 1 });
    // Decisión 8 de F1-B9 (D-KIT-048), también para quien se degradó a sí mismo (decisión del usuario, 2026-12-14):
    // al repetir ya no es Owner, así que no recibe el resultado. Un solo efecto y un solo registro.
    const third = await addMember(db, shop.id, "owner");
    const demote = calls.change(third.user, third.id, { role: "admin" });
    expect(await asMember(db, third.user, shop.id, demote)).toBe(2);
    expect(await outcome(asMember(db, third.user, shop.id, demote))).toBe("GD003");
    expect(await member(third.id)).toEqual({ role: "admin", status: "active", version: 2 });
    expect(await actions(shop.id)).toEqual(["chain.created", "tenant.updated", "member.changed", "invitation.created", "invitation.accepted", "member.changed"]);
  });
});

describe("C4 la cuenta de una persona invitada", () => {
  it("solo con el enlace y el correo invitado queda una intención de crearla", async () => {
    const shop = await createShop(db);
    const owner = at(shop.members, 0).user;
    const token = newToken();
    const email = `${randomUUID()}@prueba.invalid`;
    const id = await asMember(db, owner, shop.id, calls.invite(owner, email, "operator", token));
    expect(await alone(db, calls.beginInvited(token, `x${email}`))).toEqual({ r: false });
    expect(await alone(db, calls.beginInvited(newToken(), email))).toEqual({ r: false });
    expect(await db.admin("select 1 from app.account_operations where invitation_id = $1", [id])).toEqual([]);
    expect(await outcome(alone(db, calls.begin(randomUUID(), "account.created", owner, owner)))).toBe("GD009"); // la API no tiene otra vía
    for (let n = 0; n < 10; n++) expect(await alone(db, calls.beginInvited(token, email.toUpperCase()))).toEqual({ r: true });
    expect(await alone(db, calls.beginInvited(token, email))).toEqual({ r: false }); // límite de intentos
  });
});

describe("denegaciones", () => {
  it("una por persona, comercio y hora, y diez por persona y hora", async () => {
    const user = await addUser(db);
    const tenant = randomUUID();
    const repeated = await Promise.all(Array.from({ length: 8 }, async () => alone(db, calls.deny(user, tenant))));
    expect(repeated.filter((r) => r?.r === true)).toHaveLength(1);
    await Promise.all(Array.from({ length: 20 }, async () => alone(db, calls.deny(user, randomUUID()))));
    const rows = await db.admin("select tenant_id from app.audit_logs where action = 'access.denied' and actor_id = $1", [user]);
    expect(rows).toHaveLength(10);
    expect(rows.every((r) => r["tenant_id"] === null)).toBe(true); // en la cadena de plataforma: ni siquiera confirma que el comercio exista
    expect(await outcome(alone(db, calls.deny(user, tenant, "otra")))).toBe("GD010");
  });
});
