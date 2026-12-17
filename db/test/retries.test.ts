import { randomUUID } from "node:crypto";
import { trustAuthenticatedUser } from "@saas/application";
import { createDatabase, type Database } from "@saas/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cuttingProxy } from "./support/cutting-proxy.js";
import { createProduct, type TestDatabase } from "./support/database.js";
import { addMember, at, createShop, deadlocks } from "./support/shop.js";

let db: TestDatabase;
let proxy: Awaited<ReturnType<typeof cuttingProxy>>;
let product: Database;
const warnings: unknown[] = [];
beforeAll(async () => {
  db = await createProduct();
  proxy = await cuttingProxy(db.url("saas_app"));
  product = createDatabase({ connectionString: proxy.url, maxConnections: 3, applicationName: "test-cuts", onIdleError: () => undefined, onWarning: (e) => { warnings.push(e); } });
});
afterAll(async () => { await product.close(); await proxy.close(); await db.close(); });

const access = (user: string, tenantId: string) =>
  ({ user: trustAuthenticatedUser(user, { secondFactor: true, identityConfirmed: true }), tenantId, requestId: randomUUID() });
const logged = async (tenant: string, action: string) => db.admin("select 1 from app.audit_logs where tenant_id = $1 and action = $2", [tenant, action]);

/** Corta en la confirmación y comprueba que hubo un corte. */
async function cut<T>(work: () => Promise<T>): Promise<T> {
  const [cuts, retries] = [proxy.cuts(), warnings.length];
  proxy.cutNextCommit();
  const result = await work();
  expect([proxy.cuts() - cuts, warnings.length - retries]).toEqual([1, 1]);
  return result;
}

describe("B6-25 la conexión se pierde justo al confirmar", () => {
  it("cada cambio se aplica una vez, con un solo registro, y quien llama recibe el resultado", async () => {
    const { id, members } = await createShop(db, ["owner", "owner"]);
    const owner = access(at(members, 0).user, id);
    expect(await cut(async () => product.administration.configure(owner, { name: "Nuevo", version: 1 }))).toMatchObject({ name: "Nuevo", version: 2 });
    const target = await addMember(db, id, "admin");
    expect(await cut(async () => product.administration.changeMember(owner, target.id, { role: "operator", version: 1 }))).toMatchObject({ role: "operator", version: 2 });
    const email = `${randomUUID()}@prueba.invalid`;
    const invited = await cut(async () => product.administration.invite(owner, { email, role: "admin" }));
    expect(await product.invitations.preview(invited.token)).toMatchObject({ role: "admin" }); // el enlace entregado es el que vale
    await db.admin("insert into auth.users (id, name, email) values ($1, 'x', $2)", [invited.id, email]);
    expect(await cut(async () => product.invitations.accept({ token: invited.token, userId: invited.id, email, requestId: randomUUID() }))).toBe(true);
    const second = await product.administration.invite(owner, { email: "otra@prueba.invalid", role: "admin" });
    await cut(async () => product.administration.revokeInvitation(owner, second.id));
    for (const [action, count] of [["tenant.updated", 1], ["member.changed", 1], ["invitation.created", 2], ["invitation.accepted", 1], ["invitation.revoked", 1]] as const) {
      expect(await logged(id, action), action).toHaveLength(count);
    }
  });

  it("las operaciones de cuenta tampoco se repiten", async () => {
    const { members } = await createShop(db);
    const operation = { id: randomUUID(), action: "account.password_changed", userId: at(members, 0).user, actorId: at(members, 0).user } as const;
    await cut(async () => product.accountOperations.begin(operation));
    await cut(async () => product.accountOperations.finish(operation.id, "completed"));
    expect(await db.admin("select result from app.audit_logs where operation_id = $1 order by number", [operation.id])).toEqual([{ result: "started" }, { result: "completed" }]);
  });

  it("si el corte le quitó a uno mismo el permiso, dice que no puede confirmarlo, no que fue denegado", async () => {
    const { id, members } = await createShop(db, ["owner", "owner"]);
    const self = at(members, 0);
    await expect(cut(async () => product.administration.changeMember(access(self.user, id), self.id, { status: "revoked", version: 1 })))
      .rejects.toMatchObject({ code: "outcome_unknown" });
    expect(await logged(id, "member.changed")).toHaveLength(1);
  });
});

describe("B6-25 bloqueos", () => {
  it("un bloqueo mutuo provocado desde fuera: se repite y termina bien, una sola vez", async () => {
    const { id, members } = await createShop(db);
    const owner = access(at(members, 0).user, id);
    await product.administration.configure(owner, { name: "Uno", version: 1 }); // crea la cadena
    const before = await deadlocks(db);
    const rival = await db.pool("postgres").connect();
    await rival.query("begin");
    await rival.query("select 1 from app.audit_chains where tenant_id = $1 for update", [id]); // orden contrario al del producto
    const retries = warnings.length;
    const change = product.administration.configure(owner, { name: "Dos", version: 2 });
    await expect.poll(async () => db.admin("select 1 from pg_stat_activity where datname = current_database() and application_name = 'test-cuts' and wait_event_type = 'Lock'")).toHaveLength(1);
    await rival.query("select 1 from app.tenants where id = $1 for update", [id]);
    await rival.query("commit");
    rival.release();
    expect(await change).toMatchObject({ name: "Dos", version: 3 });
    expect(warnings.length - retries).toBe(1);
    // PostgreSQL publica la cuenta cuando la sesión que la sufrió vuelve a estar libre: con carga, más tarde (D-KIT-075).
    await expect.poll(async () => await deadlocks(db) - before, { timeout: 12_000, interval: 300 }).toBe(1);
    expect(await logged(id, "tenant.updated")).toHaveLength(2);
  }, 30_000);

  it("espera máxima por un bloqueo: conflicto, sin repetir ni cambiar nada", async () => {
    const { id, members } = await createShop(db);
    const lock = await db.pool("postgres").connect();
    await lock.query("begin");
    await lock.query("select 1 from app.tenants where id = $1 for update", [id]);
    const retries = warnings.length;
    await expect(product.administration.configure(access(at(members, 0).user, id), { name: "x", version: 1 })).rejects.toMatchObject({ code: "busy", category: "concurrency_conflict" });
    await lock.query("rollback");
    lock.release();
    expect(warnings).toHaveLength(retries);
    expect(await logged(id, "tenant.updated")).toEqual([]);
  }, 20_000);
});
