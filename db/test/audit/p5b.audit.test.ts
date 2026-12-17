/**
 * Auditoría separada F1, reverificación limitada de A-05 (mandato F1-B9-MANDATO-REVERIFICACION-A05.md, §4.1).
 *
 * accept_invitation con el mismo identificador de operación, después de la corrección (3b122a1):
 * 1. Una aceptación nueva sigue funcionando: true, membresía activa con el rol invitado, invitación aceptada, un
 *    registro invitation.accepted con ese identificador y las cadenas sin problemas.
 * 2. Los cuatro casos (usuario suspendido, membresía revocada, membresía suspendida, comercio suspendido): la repetición
 *    devuelve false y no escribe nada. Huella completa: todas las filas del comercio en las tablas de `app` con
 *    tenant_id, la fila de app.tenants, el estado del usuario y la cadena de plataforma; verify_chains sin problemas.
 * 3. Control sin cambios: true y la misma huella.
 * 4. Reactivación: un miembro revocado que vuelve con otra invitación. La repetición de la aceptación ORIGINAL devuelve
 *    true mientras vuelve a estar activo y false si se revoca otra vez: la respuesta sigue el estado vigente, no el
 *    histórico.
 */
import { randomUUID } from "node:crypto";
import { evidence } from "./evidence.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { codeOf, nth } from "./narrow.js";
import { addUser, createProduct, type TestDatabase } from "../support/database.js";
import { addPlatformAdmin, alone, asMember, calls, createShop, type Member, newToken } from "../support/shop.js";

const OUT = new URL("../../../docs/evidence/f1-audit-20261214-p5b/", import.meta.url);
const write = evidence(OUT);
const lines: string[] = [];
const log = (line: string) => { lines.push(line); };

let db: TestDatabase;
let platformAdmin: string;
beforeAll(async () => {
  db = await createProduct();
  platformAdmin = await addPlatformAdmin(db);
});
afterAll(async () => {
  write("20-accept-invitation-a05.txt", `# A-05: accept_invitation, repetición con el mismo identificador (p5b.audit.test.ts)\n${lines.join("\n")}\n`, "utf8");
  await db.close();
});

let tenantTables: string[] = [];
/** Huella: filas del comercio en toda tabla base de `app` con tenant_id, su fila de tenants, el estado del usuario y la cadena de plataforma. */
async function snapshot(shop: string, user: string): Promise<string> {
  if (tenantTables.length === 0) {
    tenantTables = (await db.admin<{ t: string }>("select c.table_name t from information_schema.columns c join information_schema.tables b on b.table_schema = c.table_schema and b.table_name = c.table_name and b.table_type = 'BASE TABLE' where c.table_schema = 'app' and c.column_name = 'tenant_id' order by 1")).map((r) => r.t);
  }
  const parts = tenantTables.map((t) => `(select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from app.${t} x where x.tenant_id = $1)`);
  const [r] = await db.admin<{ h: string }>(`select md5(concat_ws(',', ${parts.join(", ")},
    (select t::text from app.tenants t where t.id = $1),
    (select coalesce(string_agg(s::text, '|'), '') from app.user_states s where s.user_id = $2),
    (select count(*)::text || ':' || coalesce(max(l.number), 0)::text from app.audit_logs l where l.tenant_id is null))) h`, [shop, user]);
  return r?.h ?? "";
}
const chainProblems = async () => (await db.shared("saas_platform").query<{ problem: string | null }>("select * from guard.verify_chains(true)")).rows.filter((r) => r.problem !== null).length;
const acceptedLogs = async (op: string) => (await db.admin<{ n: number }>("select count(*)::int n from app.audit_logs where operation_id = $1 and action = 'invitation.accepted'", [op]))[0]?.n ?? -1;

async function invite(shop: string, owner: Member, email: string): Promise<string> {
  const token = newToken();
  await asMember(db, owner.user, shop, calls.invite(owner.user, email, "operator", token));
  return token;
}

async function accepted() {
  const shop = await createShop(db, ["owner"]);
  const owner = nth(shop.members, 0);
  const email = `p5b-${randomUUID()}@prueba.invalid`;
  const token = await invite(shop.id, owner, email);
  const user = await addUser(db);
  const op = randomUUID();
  const first = String((await alone(db, calls.accept(token, user, email, op)))?.r);
  const [m] = await db.admin<{ id: string; role: string; status: string; version: number }>("select id, role, status, version from app.memberships where tenant_id = $1 and user_id = $2", [shop.id, user]);
  const [i] = await db.admin<{ status: string; accepted_by: string | null }>("select status, accepted_by from app.invitations where tenant_id = $1 and token_sha256 = sha256(convert_to($2, 'UTF8'))", [shop.id, token]);
  return { shop: shop.id, owner, email, token, user, op, first, m, i };
}
const replay = async (a: { token: string; user: string; email: string; op: string }) =>
  alone(db, calls.accept(a.token, a.user, a.email, a.op)).then((r) => String(r?.r), codeOf);

describe("A-05: aceptación nueva", () => {
  it("true, membresía activa con el rol invitado, invitación aceptada, un registro y cadenas sin problemas", async () => {
    const a = await accepted();
    const logsN = await acceptedLogs(a.op);
    const problems = await chainProblems();
    log(`aceptación nueva | resultado=${a.first} | membresía=${a.m?.role ?? "?"}/${a.m?.status ?? "?"} | invitación=${a.i?.status ?? "?"}, aceptada por el usuario=${String(a.i?.accepted_by === a.user)} | registros invitation.accepted=${String(logsN)} | cadenas con problemas=${String(problems)}`);
    expect(a.first).toBe("true");
    expect(a.m).toMatchObject({ role: "operator", status: "active" });
    expect(a.i).toEqual({ status: "accepted", accepted_by: a.user });
    expect(logsN).toBe(1);
    expect(problems).toBe(0);
  });
});

type Case = "usuario suspendido" | "membresía revocada" | "membresía suspendida" | "comercio suspendido";
const CASES: Case[] = ["usuario suspendido", "membresía revocada", "membresía suspendida", "comercio suspendido"];

describe("A-05: repetición con el mismo identificador después de aceptar", () => {
  it.each(CASES)("%s: false, sin escribir nada", async (c) => {
    const a = await accepted();
    expect(a.first).toBe("true");
    if (c === "usuario suspendido") await alone(db, calls.setState(randomUUID(), a.user, "suspended"), "saas_platform");
    else if (c === "comercio suspendido") await alone(db, calls.tenantState(platformAdmin, a.shop, "suspended"), "saas_platform");
    else await asMember(db, a.owner.user, a.shop, calls.change(a.owner.user, a.m?.id ?? "", { role: "operator", status: c === "membresía revocada" ? "revoked" : "suspended", version: a.m?.version ?? 1 }));
    const before = await snapshot(a.shop, a.user);
    const r = await replay(a);
    const unchanged = before === await snapshot(a.shop, a.user);
    const logsN = await acceptedLogs(a.op);
    const problems = await chainProblems();
    log(`${c} | repetición=${r} | sin cambios=${String(unchanged)} | registros invitation.accepted=${String(logsN)} | cadenas con problemas=${String(problems)}`);
    expect(r).toBe("false");
    expect(unchanged).toBe(true);
    expect(logsN).toBe(1);
    expect(problems).toBe(0);
  });

  it("control sin cambios: true, sin escribir nada", async () => {
    const a = await accepted();
    const before = await snapshot(a.shop, a.user);
    const r = await replay(a);
    const unchanged = before === await snapshot(a.shop, a.user);
    log(`control sin cambios | repetición=${r} | sin cambios=${String(unchanged)} | registros invitation.accepted=${String(await acceptedLogs(a.op))}`);
    expect(r).toBe("true");
    expect(unchanged).toBe(true);
  });

  it("reactivación con otra invitación: la repetición original sigue el estado vigente", async () => {
    const a = await accepted();
    await asMember(db, a.owner.user, a.shop, calls.change(a.owner.user, a.m?.id ?? "", { role: "operator", status: "revoked", version: a.m?.version ?? 1 }));
    const whileRevoked = await replay(a);
    const token2 = await invite(a.shop, a.owner, a.email);
    const op2 = randomUUID();
    const second = String((await alone(db, calls.accept(token2, a.user, a.email, op2)))?.r);
    const afterReactivation = await replay(a);
    const [m] = await db.admin<{ version: number; status: string }>("select version, status from app.memberships where id = $1", [a.m?.id ?? ""]);
    await asMember(db, a.owner.user, a.shop, calls.change(a.owner.user, a.m?.id ?? "", { role: "operator", status: "revoked", version: m?.version ?? 1 }));
    const before = await snapshot(a.shop, a.user);
    const afterSecondRevoke = await replay(a);
    const secondReplay = await replay({ ...a, token: token2, op: op2 });
    const unchanged = before === await snapshot(a.shop, a.user);
    log(`reactivación | revocada: repetición original=${whileRevoked} | segunda aceptación=${second}, membresía=${m?.status ?? "?"} | repetición original tras reactivar=${afterReactivation} | revocada otra vez: repetición original=${afterSecondRevoke}, repetición de la segunda=${secondReplay}, sin cambios=${String(unchanged)}`);
    expect([whileRevoked, second, m?.status, afterReactivation, afterSecondRevoke, secondReplay, unchanged]).toEqual(["false", "true", "active", "true", "false", "false", true]);
  });
});
