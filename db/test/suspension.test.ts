import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addUser, createProduct, type TestDatabase } from "./support/database.js";
import { QUICK } from "./support/quick.js";
import { addMember, addPlatformAdmin, alone, at, calls, createShop, deadlocks, newDeadlocks, DENIED, enter, inShop, newToken, ordered, outcome, outside, run } from "./support/shop.js";

let db: TestDatabase;
beforeAll(async () => { db = await createProduct(); });
afterAll(async () => { await db.close(); });

const stateOf = async (user: string) => (await db.admin<{ status: string }>("select status from app.user_states where user_id = $1", [user]))[0]?.status;
const nameOf = async (tenant: string) => (await db.admin<{ name: string }>("select name from app.tenants where id = $1", [tenant]))[0]?.name;

/**
 * Con operaciones previas, lo único que hace esperar es el bloqueo de la fila de estado. La primera vez también esperan
 * el INSERT de esa fila y la creación de la cadena del comercio, y la prueba no notaría que falta el bloqueo.
 */
const CASES = [["change", false], ["change", true], ["suspend", false], ["suspend", true]] as const;
const addState = async (user: string) => db.admin("insert into app.user_states (user_id, status) values ($1, 'active')", [user]);

describe("B6-26 suspensión contra una operación sensible, con el orden fijado", () => {
  it.each(CASES)("primero %s, con operaciones previas: %s. La operación anterior termina; la posterior se rechaza", async (first, known) => {
    const { id, members } = await createShop(db);
    const { user } = at(members, 0);
    if (known) {
      const c = await db.shared("saas_app").connect();
      await inShop(user, id, calls.update(user, "Comercio"))(c); // crea la fila y la cadena
      await c.query("commit");
      c.release();
    }
    const update = calls.update(user, "Cambiado", known ? 2 : 1);
    const change = async (c: PoolClient) => {
      if (first === "suspend") {
        // Ya había entrado en el comercio cuando se confirmó la suspensión.
        if (!(await enter(c, user, id))) throw DENIED();
        return run(c, update);
      }
      return inShop(user, id, update)(c);
    };
    const suspend = outside(calls.setState(randomUUID(), user, "suspended"));
    const results = first === "change" ? await ordered(db, change, suspend, ["saas_app", "saas_platform"]) : await ordered(db, suspend, change, ["saas_platform", "saas_app"]);
    expect(results).toEqual(first === "change" ? ["ok", "ok"] : ["ok", "GD003"]);
    expect([await stateOf(user), await nameOf(id)]).toEqual(["suspended", first === "change" ? "Cambiado" : "Comercio"]);
  });

  it.each(CASES)("lo mismo al aceptar una invitación: primero %s, con operaciones previas: %s", async (first, known) => {
    const { id, members } = await createShop(db);
    const user = await addUser(db);
    if (known) await addState(user);
    const token = newToken();
    const c = await db.shared("saas_app").connect();
    await inShop(at(members, 0).user, id, calls.invite(at(members, 0).user, `${user}@prueba.invalid`, "admin", token))(c);
    await c.query("commit");
    c.release();
    const accept = async (client: PoolClient) => {
      await client.query("begin");
      const [row] = await run<{ r: boolean }>(client, calls.accept(token, user, `${user}@prueba.invalid`));
      return row?.r === true;
    };
    const suspend = outside(calls.setState(randomUUID(), user, "suspended"));
    await (first === "change" ? ordered(db, accept, suspend, ["saas_app", "saas_platform"]) : ordered(db, suspend, accept, ["saas_platform", "saas_app"]));
    expect(await db.admin("select 1 from app.memberships where tenant_id = $1 and user_id = $2", [id, user])).toHaveLength(first === "change" ? 1 : 0);
  });

  it("entre la autenticación y la entrada: denegada en todos sus comercios, y no aparece ninguno", async () => {
    const { id, members } = await createShop(db);
    const { user } = at(members, 0);
    const other = await createShop(db);
    await addMember(db, other.id, "admin", "active", user);
    const app = db.shared("saas_app");
    const enters = async (tenant: string) => {
      const c = await app.connect();
      const ok = await enter(c, user, tenant);
      await c.query("rollback");
      c.release();
      return ok;
    };
    expect([await enters(id), await enters(other.id)]).toEqual([true, true]);
    await alone(db, calls.setState(randomUUID(), user, "suspended"), "saas_platform");
    expect([await enters(id), await enters(other.id)]).toEqual([false, false]);
    expect((await app.query("select * from access.memberships_of_user($1)", [user])).rows).toEqual([]);
    // Las membresías no cambian: al reactivar conservan su rol y su estado.
    expect(await db.admin("select role, status from app.memberships where user_id = $1 order by role", [user])).toEqual([{ role: "admin", status: "active" }, { role: "owner", status: "active" }]);
  });

  it("dos cuentas que se suspenden entre sí, 100 veces: gana una y ningún bloqueo mutuo", async () => {
    const before = await deadlocks(db);
    // Intensidad reducida (D-KIT-087): 20 rondas en lugar de 100.
    for (let i = 0; i < (QUICK ? 20 : 100); i++) {
      const [a, b] = [await addPlatformAdmin(db), await addPlatformAdmin(db)];
      const results = await Promise.all([outcome(alone(db, calls.setState(randomUUID(), a, "suspended", b), "saas_platform")), outcome(alone(db, calls.setState(randomUUID(), b, "suspended", a), "saas_platform"))]);
      expect(results.toSorted()).toEqual(["GD003", "ok"]);
      expect(new Set([await stateOf(a), await stateOf(b)])).toEqual(new Set(["active", "suspended"]));
    }
    expect(await newDeadlocks(db, before)).toBe(0);
  }, 60_000);
});

describe("C3 una sola operación de estado pendiente por usuario", () => {
  it("la impone la base, también frente a inserciones directas del dueño de las tablas", async () => {
    const user = await addUser(db);
    await alone(db, calls.setState(randomUUID(), user, "suspended"), "saas_platform");
    await expect(db.admin("insert into app.account_operations (id, action, user_id, origin, status, reason) values ($1, 'user.reactivated', $2, 'saas_platform', 'pending', 'x')", [randomUUID(), user]))
      .rejects.toMatchObject({ code: "23505" });
  });

  it("suspender dos veces devuelve la misma operación; 20 a la vez, también", async () => {
    const user = await addUser(db);
    const found = await Promise.all(Array.from({ length: 20 }, async () => alone<{ r: string }>(db, calls.setState(randomUUID(), user, "suspended"), "saas_platform")));
    expect(new Set(found.map((f) => f?.r)).size).toBe(1);
    expect(await db.admin("select status from app.account_operations where user_id = $1", [user])).toEqual([{ status: "pending" }]);
  });
});
