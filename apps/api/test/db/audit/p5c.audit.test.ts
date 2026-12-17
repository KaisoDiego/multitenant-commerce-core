/**
 * Auditoría separada F1, reverificación limitada de A-07 y A-08 (mandato F1-B9-MANDATO-REVERIFICACION-A07-A08.md, §4.2).
 *
 * 1. Demostración del autor, rehecha: una operación de cuenta pendiente fechada 1,5 s en el futuro (lo que deja un
 *    retroceso del reloj de la máquina virtual de Docker) queda fuera de pending_account_operations(0); tras
 *    `agePending`, el ayudante real de las pruebas, entra.
 * 2. `agePending` solo envejece las operaciones pendientes de esa persona: ni las terminadas ni las de otra persona.
 * 3. Dependencia que el autor no cambió: db/test/support-access.test.ts:362 envejece un intento de soporte exactamente
 *    5 minutos, que es el límite de pending_support_accesses() y de close_support_access(..., 'unknown'). Se simula
 *    un retroceso de 700 ms fechando el intento en el futuro antes de envejecerlo, como hace esa prueba.
 *
 * Todo ocurre en la base desechable de la prueba. Escribe su evidencia en docs/evidence/f1-audit-20261214-p5c/.
 */
import { randomUUID } from "node:crypto";
import { evidence } from "../../../../../db/test/audit/evidence.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addUser, createProduct, type TestDatabase } from "../../../../../db/test/support/database.js";
import { addPlatformAdmin, alone, approvedGrant, calls, createShop, outcome, startReader } from "../../../../../db/test/support/shop.js";
import { agePending } from "../support.js";

const OUT = new URL("../../../../../docs/evidence/f1-audit-20261214-p5c/", import.meta.url);
const write = evidence(OUT);
const lines: string[] = [];

let db: TestDatabase;
beforeAll(async () => { db = await createProduct(); });
afterAll(async () => {
  write("30-a08-reloj.txt", `# A-08: demostración del autor, alcance de agePending y límite de 5 minutos (p5c.audit.test.ts)\n${lines.join("\n")}\n`, "utf8");
  await db.close();
});

const pendingOps = async (seconds: number) =>
  (await db.shared("saas_platform").query<{ operation_id: string }>("select operation_id from guard.pending_account_operations($1)", [seconds])).rows.map((r) => r.operation_id);

/** Suspensión empezada por saas_platform y no terminada: queda pendiente. */
async function suspension(user: string): Promise<string> {
  const op = randomUUID();
  await alone(db, calls.setState(op, user, "suspended"), "saas_platform");
  return op;
}
const createdOf = async (op: string) =>
  (await db.admin<{ t: string; status: string }>("select created_at::text t, status from app.account_operations where id = $1", [op]))[0];

describe("A-08: reconciliación con 0 s y agePending", () => {
  it("demostración del autor: fechada 1,5 s en el futuro queda fuera de reconcile(0); tras agePending entra", async () => {
    const user = await addUser(db);
    const op = await suspension(user);
    await db.admin("update app.account_operations set created_at = clock_timestamp() + interval '1.5 seconds' where id = $1", [op]);
    const before = (await pendingOps(0)).includes(op);
    await agePending(db, user);
    const after = (await pendingOps(0)).includes(op);
    lines.push(`demostración | fechada +1,5 s: incluida=${String(before)} | tras agePending: incluida=${String(after)}`);
    expect([before, after]).toEqual([false, true]);
  });

  it("agePending solo mueve las pendientes de esa persona", async () => {
    const [a, b] = [await addUser(db), await addUser(db)];
    const done = await suspension(a);
    await alone(db, calls.finish(done, "completed"), "saas_platform");
    const mine = await suspension(a);
    const theirs = await suspension(b);
    const before = { done: await createdOf(done), mine: await createdOf(mine), theirs: await createdOf(theirs) };
    await agePending(db, a);
    const after = { done: await createdOf(done), mine: await createdOf(mine), theirs: await createdOf(theirs) };
    const [moved] = await db.admin<{ s: number }>("select extract(epoch from $1::timestamptz - $2::timestamptz)::float8 s", [before.mine?.t, after.mine?.t]);
    lines.push(`alcance | terminada de A: ${String(before.done?.status)} sin cambio=${String(before.done?.t === after.done?.t)} | pendiente de A movida ${String(moved?.s)} s | pendiente de B sin cambio=${String(before.theirs?.t === after.theirs?.t)}`);
    expect([before.done?.status, before.done?.t === after.done?.t, moved?.s, before.theirs?.t === after.theirs?.t]).toEqual(["completed", true, 3600, true]);
  });
});

describe("A-08: intento de soporte envejecido exactamente 5 minutos (db/test/support-access.test.ts:362)", () => {
  let admin: string;
  let grant: string;
  beforeAll(async () => {
    admin = await addPlatformAdmin(db);
    const shop = await createShop(db, ["owner"]);
    grant = await approvedGrant(db, shop, admin, ["members"]);
  });

  /** Abre un intento como lo hace la prueba; `ahead` lo fecha en el futuro (un retroceso simulado) antes de envejecerlo 5 minutos. */
  async function agedFive(ahead: string | null): Promise<{ listed: boolean; closed: string }> {
    const c = await db.shared("saas_support").connect();
    const access = randomUUID();
    try {
      await alone(db, calls.openAccess(admin, grant, "members", access, await startReader(c)), "saas_platform");
    } finally {
      await c.query("rollback");
      c.release();
    }
    if (ahead !== null) await db.admin("update app.support_accesses set opened_at = clock_timestamp() + $2::interval where id = $1", [access, ahead]);
    await db.admin("update app.support_accesses set opened_at = opened_at - interval '5 minutes' where id = $1", [access]);
    const listed = (await db.shared("saas_platform").query<{ access_id: string }>("select access_id from guard.pending_support_accesses()")).rows.some((r) => r.access_id === access);
    const closed = await outcome(alone(db, calls.closeAccess(access, "unknown"), "saas_platform"));
    return { listed, closed };
  }

  it("control, sin retroceso: figura como pendiente y se cierra como desconocido", async () => {
    const r = await agedFive(null);
    lines.push(`5 minutos, control | en pending_support_accesses=${String(r.listed)} | cerrar 'unknown'=${r.closed}`);
    expect(r).toEqual({ listed: true, closed: "ok" });
  });

  it("con un retroceso simulado de 700 ms: no figura y cerrar como desconocido se rechaza (GD010)", async () => {
    const r = await agedFive("700 milliseconds");
    lines.push(`5 minutos, retroceso simulado de 700 ms | en pending_support_accesses=${String(r.listed)} | cerrar 'unknown'=${r.closed}`);
    expect(r).toEqual({ listed: false, closed: "GD010" });
  });
});
