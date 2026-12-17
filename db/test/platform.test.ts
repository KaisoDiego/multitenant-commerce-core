import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addUser, createProduct, type TestDatabase } from "./support/database.js";
import { addPlatformAdmin, alone, approvedGrant, asMember, at, calls, createShop, deadlocks, newDeadlocks, enter, inShop, ordered, outcome, outside, run } from "./support/shop.js";

let db: TestDatabase;
let admin: string;
beforeAll(async () => {
  db = await createProduct();
  admin = await addPlatformAdmin(db);
});
afterAll(async () => { await db.close(); });

const newSlug = () => `c-${randomUUID()}`;
const tenantCount = async (slug: string) => (await db.admin("select 1 from app.tenants where slug = $1", [slug])).length;
const platform = async (call: ReturnType<typeof calls.createTenant>) => alone(db, call, "saas_platform");
const name = async (user: string, active: boolean, reason = "Motivo de prueba") =>
  db.admin("select guard.set_platform_admin($1, $2, $3, gen_random_uuid())", [user, active, reason]);

describe("B6-10 la plataforma crea comercio y Owner juntos, y no puede tocar uno existente", () => {
  it("quedan el comercio activo, un solo Owner y el registro en ambas cadenas", async () => {
    const owner = await addUser(db);
    const slug = newSlug();
    const id = String((await platform(calls.createTenant(admin, slug, owner)))?.r);
    expect(await db.admin("select name, slug, status, is_public, timezone, currency from app.tenants where id = $1", [id]))
      .toEqual([{ name: "Comercio nuevo", slug, status: "active", is_public: false, timezone: "America/Santiago", currency: "CLP" }]);
    expect(await db.admin("select user_id, role, status from app.memberships where tenant_id = $1", [id])).toEqual([{ user_id: owner, role: "owner", status: "active" }]);
    expect(await db.admin("select actor_id, object_id, reason, context::json ->> 'owner' owner from app.audit_logs where tenant_id = $1 and action = 'tenant.created'", [id]))
      .toEqual([{ actor_id: admin, object_id: id, reason: "Alta de prueba", owner }]);
    expect(await db.admin("select 1 from app.audit_logs where tenant_id is null and action = 'tenant.chain_created' and context::json ->> 'tenant_id' = $1", [id])).toHaveLength(1);
    const c = await db.shared("saas_app").connect();
    expect(await enter(c, owner, id)).toBe(true);
    await c.query("rollback");
    c.release();
  });

  it("sin Owner válido, sin ser administrador o con datos no válidos: no queda nada a medias", async () => {
    const owner = await addUser(db);
    const suspended = await addUser(db);
    await alone(db, calls.setState(randomUUID(), suspended, "suspended"), "saas_platform");
    const slug = newSlug();
    for (const [call, code] of [
      [calls.createTenant(admin, slug, randomUUID()), "GD006"], [calls.createTenant(admin, slug, suspended), "GD007"], [calls.createTenant(owner, slug, owner), "GD003"],
      [{ ...calls.createTenant(admin, slug, owner), values: [admin, slug, null, randomUUID(), randomUUID()] }, "GD010"],
      [{ ...calls.createTenant(admin, slug, owner), values: [null, slug, owner, randomUUID(), randomUUID()] }, "GD003"],
      [calls.createTenant(admin, "Con Espacios", owner), "GD010"],
      [{ ...calls.createTenant(admin, slug, owner), text: calls.createTenant(admin, slug, owner).text.replace("America/Santiago", "Marte/Olimpo") }, "GD010"],
    ] as const) expect(await outcome(platform({ text: call.text, values: [...call.values] }))).toBe(code);
    expect(await tenantCount(slug)).toBe(0);
    expect(await db.admin("select 1 from app.memberships where user_id = any($1)", [[owner, suspended]])).toEqual([]);
  });

  it("el slug es único, también a la vez, y repetir la operación no crea otro", async () => {
    const owner = await addUser(db);
    const slug = newSlug();
    const results = await Promise.all(Array.from({ length: 10 }, async () => outcome(platform(calls.createTenant(admin, slug, owner)))));
    expect([results.filter((r) => r === "ok").length, results.filter((r) => r === "GD011").length]).toEqual([1, 9]);
    const [operation, another] = [randomUUID(), newSlug()];
    const ids = await Promise.all([1, 2, 3].map(async () => (await platform(calls.createTenant(admin, another, owner, operation)))?.r));
    expect([new Set(ids).size, await tenantCount(another)]).toEqual([1, 1]);
  });

  it("si la auditoría falla, no hay comercio ni membresía", async () => {
    const owner = await addUser(db);
    const slug = newSlug();
    await db.admin("alter table app.audit_logs add constraint falla check (action <> 'tenant.created') not valid");
    expect(await outcome(platform(calls.createTenant(admin, slug, owner)))).toBe("23514");
    await db.admin("alter table app.audit_logs drop constraint falla");
    expect([await tenantCount(slug), await db.admin("select 1 from app.memberships where user_id = $1", [owner])]).toEqual([0, []]);
  });

  it.each([
    "insert into app.memberships (tenant_id, user_id, role, status) values (gen_random_uuid(), gen_random_uuid(), 'owner', 'active')",
    "update app.memberships set role = 'owner'", "select * from app.memberships", "select id from app.integrations", "select timezone from app.tenants",
    "update app.tenants set status = 'active'", "insert into app.tenants (name) values ('x')",
    "insert into app.platform_admins (user_id, status) values (gen_random_uuid(), 'active')", "update app.platform_admins set status = 'active'",
    "select guard.set_platform_admin(gen_random_uuid(), true, 'x', gen_random_uuid())",
    "select guard.change_member(null, null, null, null, null, null, null)", "select guard.create_invitation(null, null, null, null, null, null)",
    "select guard.accept_invitation(null, null, null, null, null)", "select * from access.enter_as_member(null, null)",
  ])("saas_platform no puede: %s", async (statement) => {
    expect(await outcome(db.shared("saas_platform").query(statement))).toBe("42501");
  });
});

describe("B6-12 suspender y reactivar un comercio", () => {
  it("efecto en la operación siguiente, también con la transacción ya abierta; reactivar lo devuelve igual", async () => {
    const shop = await createShop(db, ["owner", "admin"]);
    const owner = at(shop.members, 0).user;
    await db.admin("update app.memberships set status = 'revoked' where id = $1", [at(shop.members, 1).id]);
    const before = await db.admin("select user_id, role, status, version from app.memberships where tenant_id = $1 order by id", [shop.id]);
    const c = await db.shared("saas_app").connect();
    expect(await enter(c, owner, shop.id)).toBe(true);
    await platform(calls.tenantState(admin, shop.id, "suspended"));
    expect(await outcome(run(c, calls.update(owner, "Cambiado")))).toBe("GD003"); // había entrado antes de la suspensión
    await c.query("rollback");
    for (const { user } of shop.members) expect(await enter(c, user, shop.id)).toBe(false);
    await c.query("rollback");
    expect((await c.query("select * from access.memberships_of_user($1)", [owner])).rows).toEqual([]);
    expect(await outcome(platform(calls.tenantState(admin, shop.id, "suspended")))).toBe("GD007");
    await platform(calls.tenantState(admin, shop.id, "active"));
    expect(await enter(c, owner, shop.id)).toBe(true);
    await c.query("rollback");
    expect(await enter(c, at(shop.members, 1).user, shop.id)).toBe(false); // la revocada sigue revocada
    await c.query("rollback");
    c.release();
    expect(await db.admin("select user_id, role, status, version from app.memberships where tenant_id = $1 order by id", [shop.id])).toEqual(before);
    expect(await db.admin("select action, actor_id, reason from app.audit_logs where tenant_id = $1 and action like 'tenant.%' order by number", [shop.id])).toEqual([
      { action: "tenant.suspended", actor_id: admin, reason: "Motivo de prueba" }, { action: "tenant.reactivated", actor_id: admin, reason: "Motivo de prueba" },
    ]);
  });

  it("suspender cierra el soporte vigente y pendiente; reactivar no lo devuelve", async () => {
    const shop = await createShop(db);
    const [approved, waiting] = [await addPlatformAdmin(db), await addPlatformAdmin(db)];
    await approvedGrant(db, shop, approved, ["members"]);
    await platform(calls.requestSupport(waiting, shop.id, ["members"]));
    await platform(calls.tenantState(admin, shop.id, "suspended"));
    expect(await outcome(platform(calls.requestSupport(await addPlatformAdmin(db), shop.id, ["members"])))).toBe("GD006");
    await platform(calls.tenantState(admin, shop.id, "active"));
    expect(await db.admin("select status from app.support_grants where tenant_id = $1", [shop.id])).toEqual([{ status: "closed" }, { status: "closed" }]);
    expect(await db.admin("select context::json ->> 'cause' cause from app.audit_logs where tenant_id = $1 and action = 'support.grant_closed'", [shop.id]))
      .toEqual([{ cause: "tenant_suspended" }, { cause: "tenant_suspended" }]);
  });

  it.each(["suspend", "change"] as const)("a la vez que una operación sensible, primero %s", async (first) => {
    const shop = await createShop(db);
    const owner = at(shop.members, 0).user;
    const change = async (c: PoolClient) => {
      await c.query("savepoint s").catch(() => undefined);
      return inShop(owner, shop.id, calls.update(owner, "Cambiado"))(c);
    };
    const suspend = outside(calls.tenantState(admin, shop.id, "suspended"));
    const entered = async (c: PoolClient) => {
      await enter(c, owner, shop.id); // entra mientras la suspensión aún no se confirma
      return run(c, calls.update(owner, "Cambiado"));
    };
    const results = first === "change" ? await ordered(db, change, suspend, ["saas_app", "saas_platform"]) : await ordered(db, suspend, entered, ["saas_platform", "saas_app"]);
    expect(results).toEqual(first === "change" ? ["ok", "ok"] : ["ok", "GD003"]);
    expect(await db.admin("select name, status from app.tenants where id = $1", [shop.id])).toEqual([{ name: first === "change" ? "Cambiado" : "Comercio", status: "suspended" }]);
  });

  it("solo un administrador activo; con comercio inexistente o estado desconocido, error", async () => {
    const shop = await createShop(db);
    expect(await outcome(platform(calls.tenantState(at(shop.members, 0).user, shop.id, "suspended")))).toBe("GD003");
    expect(await outcome(platform(calls.tenantState(admin, randomUUID(), "suspended")))).toBe("GD006");
    const call = calls.tenantState(admin, shop.id, "suspended");
    expect(await outcome(platform({ ...call, values: call.values.map((v) => (v === "suspended" ? "cerrado" : v)) }))).toBe("GD010");
    expect(await outcome(asMember(db, at(shop.members, 0).user, shop.id, call))).toBe("42501");
  });
});

describe("administradores de plataforma", () => {
  it("se nombran y retiran solo con la credencial del administrador de PostgreSQL, y queda registrado", async () => {
    const user = await addUser(db);
    await name(user, true);
    expect(await outcome(name(user, true))).toBe("GD007");
    expect(await outcome(platform(calls.createTenant(user, newSlug(), user)))).toBe("ok");
    await name(user, false);
    expect(await outcome(platform(calls.createTenant(user, newSlug(), user)))).toBe("GD003");
    expect(await outcome(name(user, false))).toBe("GD007");
    expect(await outcome(name(await addUser(db), false))).toBe("GD007");
    expect(await outcome(name(user, true, "ana@prueba.invalid"))).toBe("GD010");
    expect(await db.admin("select action, actor_type, reason from app.audit_logs where object_id = $1 and action like 'platform_admin.%' order by number", [user])).toEqual([
      { action: "platform_admin.added", actor_type: "command", reason: "Motivo de prueba" }, { action: "platform_admin.removed", actor_type: "command", reason: "Motivo de prueba" },
    ]);
  });

  it("uno suspendido no actúa; y uno retirado a la vez que actúa, o termina antes o se rechaza", async () => {
    const user = await addPlatformAdmin(db);
    const target = await addUser(db);
    const c = await db.shared("saas_platform").connect();
    await outside(calls.createTenant(user, newSlug(), target))(c);
    const removal = name(user, false); // espera a que termine
    await c.query("commit");
    c.release();
    await removal;
    expect(await outcome(platform(calls.createTenant(user, newSlug(), target)))).toBe("GD003");
    await name(user, true);
    await platform(calls.setState(randomUUID(), user, "suspended", admin));
    expect(await outcome(platform(calls.createTenant(user, newSlug(), target)))).toBe("GD003");
  });

  it("operaciones de cuenta con actor: exigen ser administrador y solo crear, suspender y reactivar", async () => {
    const [user, nobody] = [await addUser(db), await addUser(db)];
    expect(await outcome(platform(calls.setState(randomUUID(), user, "suspended", nobody)))).toBe("GD003");
    for (const action of ["account.password_reset", "account.second_factor_removed"]) {
      expect(await outcome(platform(calls.begin(randomUUID(), action, user, admin, "x")))).toBe("GD009");
      expect(await outcome(platform(calls.begin(randomUUID(), action, user)))).toBe("ok"); // el comando del servidor, sin actor
    }
    expect(await outcome(platform(calls.begin(randomUUID(), "account.created", randomUUID(), nobody, "x")))).toBe("GD003");
    expect(await outcome(platform(calls.begin(randomUUID(), "account.created", randomUUID(), admin)))).toBe("GD010"); // sin motivo
    expect(await outcome(platform(calls.begin(randomUUID(), "account.created", randomUUID(), admin, "x")))).toBe("ok");
    await platform(calls.setState(randomUUID(), user, "suspended", admin));
    expect(await outcome(platform(calls.begin(randomUUID(), "user.reactivated", user, nobody, "x")))).toBe("GD003");
  });
});

describe("concurrencia de la plataforma", () => {
  it("crear, suspender, pedir, aprobar y cambiar miembros a la vez: sin bloqueos mutuos y con las cadenas correctas", async () => {
    const shops = [await createShop(db, ["owner", "operator"]), await createShop(db, ["owner", "operator"])];
    const admins = [admin, await addPlatformAdmin(db), await addPlatformAdmin(db)];
    const before = await deadlocks(db);
    const tasks = Array.from({ length: 120 }, (_, i) => async () => {
      const shop = at(shops, i % 2);
      const actor = at(admins, i % 3);
      const owner = at(shop.members, 0).user;
      switch (i % 6) {
        case 0: return outcome(platform(calls.createTenant(actor, newSlug(), owner)));
        case 1: return outcome(platform(calls.tenantState(actor, shop.id, i % 4 === 1 ? "suspended" : "active")));
        case 2: return outcome(platform(calls.requestSupport(actor, shop.id, ["members"])));
        case 3: {
          const grants = await db.admin<{ id: string }>("select id from app.support_grants where tenant_id = $1 and status = 'requested' limit 1", [shop.id]);
          return outcome(asMember(db, owner, shop.id, calls.decide(owner, grants[0]?.id ?? randomUUID(), "approved")));
        }
        case 4: return outcome(platform(calls.setState(randomUUID(), at(shop.members, 1).user, "suspended", actor)));
        default: return outcome(asMember(db, owner, shop.id, calls.update(owner, "Nombre", 1 + (i % 3))));
      }
    });
    const results = await Promise.all(tasks.map(async (t) => t()));
    expect(results.filter((r) => !/^(ok|DENIED|GD00[34679])$/.test(r))).toEqual([]);
    expect(await newDeadlocks(db, before)).toBe(0);
    const { rows } = await db.shared("saas_platform").query<{ problem: string | null }>("select problem from guard.verify_chains(true)");
    expect(rows.filter((r) => r.problem !== null)).toEqual([]);
  });
});
