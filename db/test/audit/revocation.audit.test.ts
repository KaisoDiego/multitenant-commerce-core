/**
 * Auditoría separada F1, punto 9 (diseño F1-B9 §4.3; B9-06; decisión 8).
 *
 * Revocación concurrente: tres casos (membresía revocada, usuario suspendido, comercio suspendido) y dos variantes:
 *  - V1: A entra en el comercio y se detiene ANTES de guard.lock_for_member; B revoca y confirma; A sigue.
 *  - V2: A queda detenida DESPUÉS de los bloqueos 1 a 3 y antes de escribir (C retiene la fila de la cadena de
 *        auditoría, que A pide al final); B revoca y debe quedar esperando a A; C suelta; A confirma; B confirma.
 * Barreras: pg_blocking_pids. Operación protegida: guard.create_category, por un Admin.
 *
 * Repetición idempotente después de una revocación (escenario distinto, sin concurrencia en la repetición):
 * tres casos × dos mecanismos (Idempotency-Key del cliente; identificador de operación del servidor, earlier_result),
 * por la vía del producto (entrar con access.enter_as_member) y por la función, con la entrada hecha antes de revocar
 * (la ventana de un reintento de withRetries). Se comprueban los cinco puntos de B9-06.
 */
import { randomUUID } from "node:crypto";
import { evidence } from "./evidence.js";
import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { codeOf, nth } from "./narrow.js";
import { createProduct, type TestDatabase } from "../support/database.js";
import { addPlatformAdmin, alone, asMember, calls, createShop, type Member, waitUntilBlocked } from "../support/shop.js";
import { catalog, inventoryOf, newKey, stock } from "../support/catalog.js";

const OUT = new URL("../../../docs/evidence/f1-audit-20261213/", import.meta.url);
const write = evidence(OUT);
const log: string[] = [];

let db: TestDatabase;
let platformAdmin: string;
let appPool: Pool;
beforeAll(async () => {
  db = await createProduct();
  platformAdmin = await addPlatformAdmin(db);
  appPool = db.pool("saas_app", 4);
});
afterAll(async () => {
  write("18-revocacion.txt", `# Punto 9: revocación concurrente y repetición idempotente\n${log.join("\n")}\n`, "utf8");
  await db.close();
});

type Case = "membresía" | "usuario" | "comercio";
const CASES: Case[] = ["membresía", "usuario", "comercio"];
interface World { shop: string; owner: Member; actor: Member }

async function world(): Promise<World> {
  const s = await createShop(db, ["owner", "admin"]);
  return { shop: s.id, owner: nth(s.members, 0), actor: nth(s.members, 1) };
}

/** B: revoca, suspende al usuario o suspende el comercio, y confirma. */
async function revoke(w: World, c: Case): Promise<string> {
  const run = async () => {
    if (c === "membresía") {
      const [m] = await db.admin<{ version: number }>("select version from app.memberships where id = $1", [w.actor.id]);
      return asMember(db, w.owner.user, w.shop, calls.change(w.owner.user, w.actor.id, { role: "admin", status: "revoked", version: m?.version ?? 1 }));
    }
    if (c === "usuario") return alone(db, calls.setState(randomUUID(), w.actor.user, "suspended"), "saas_platform");
    return alone(db, calls.tenantState(platformAdmin, w.shop, "suspended"), "saas_platform");
  };
  return run().then(() => "ok", (e: { code?: string; message?: string }) => e.code ?? e.message ?? "error");
}

async function entered(w: World): Promise<PoolClient> {
  const c = await appPool.connect();
  await c.query("begin isolation level read committed");
  const r = await c.query("select role from access.enter_as_member($1, $2)", [w.actor.user, w.shop]);
  if (r.rows.length !== 1) { await c.query("rollback"); c.release(); throw new Error("no entró"); }
  return c;
}
const pidOf = async (c: PoolClient) => (await c.query<{ pid: number }>("select pg_backend_pid() pid")).rows[0]?.pid ?? 0;
const outcomeOf = async (p: Promise<unknown>) => p.then(() => "ok", codeOf);
const createCall = (actor: string, name: string, op = randomUUID()) => catalog.createCategory(actor, name, op);
const categoryCount = async (shop: string, name: string) => (await db.admin<{ n: number }>("select count(*)::int n from app.categories where tenant_id = $1 and name = $2", [shop, name]))[0]?.n ?? -1;
const auditFor = async (op: string) => (await db.admin<{ n: number }>("select count(*)::int n from app.audit_logs where operation_id = $1", [op]))[0]?.n ?? -1;
/** ¿Puede el actor operar después? Por el producto (entrar) y por la función con el contexto fijado a mano. */
async function laterDenied(w: World): Promise<[string, string]> {
  const c = await appPool.connect();
  try {
    await c.query("begin isolation level read committed");
    const entry = (await c.query("select role from access.enter_as_member($1, $2)", [w.actor.user, w.shop])).rows.length === 1 ? "entra" : "denegada";
    await c.query("select set_config('app.tenant_id', $1, true)", [w.shop]);
    const call = createCall(w.actor.user, `después ${randomUUID()}`);
    const fn = await outcomeOf(c.query(call.text, call.values));
    return [entry, fn];
  } finally { await c.query("rollback"); c.release(); }
}

describe("punto 9, V1: A detenida antes de lock_for_member", () => {
  it.each(CASES)("%s: B confirma sin esperar; A recibe GD003, no escribe ni audita; después, A no opera", async (c) => {
    const w = await world();
    const a = await entered(w);                              // A entró (membresía, comercio y usuario activos)
    const b = await revoke(w, c);                            // B confirma: A aún no tiene bloqueos
    const name = `V1 ${c} ${randomUUID().slice(0, 6)}`; const op = randomUUID();
    const call = createCall(w.actor.user, name, op);
    const result = await outcomeOf(a.query(call.text, call.values));
    await a.query("rollback"); a.release();
    const after = await laterDenied(w);
    log.push(`V1 | ${c} | B=${b} | A=${result} | categoría=${String(await categoryCount(w.shop, name))} | auditoría=${String(await auditFor(op))} | después: entrada ${after[0]}, función ${after[1]}`);
    expect(b).toBe("ok");
    expect(result).toBe("GD003");
    expect(await categoryCount(w.shop, name)).toBe(0);
    expect(await auditFor(op)).toBe(0);
    expect(after).toEqual(["denegada", "GD003"]);
  });
});

describe("punto 9, V2: A detenida después de los bloqueos 1 a 3 y antes de escribir", () => {
  it.each(CASES)("%s: B espera a A; A confirma primero; B después; la siguiente de A, denegada", async (c) => {
    const w = await world();
    await asMember(db, w.actor.user, w.shop, createCall(w.actor.user, `preparación ${randomUUID()}`)); // la cadena existe
    const holder = db.pool("postgres", 1); const C = await holder.connect();
    await C.query("begin");
    await C.query("select 1 from app.audit_chains where tenant_id = $1 for update", [w.shop]);
    const a = await entered(w); const aPid = await pidOf(a);
    const name = `V2 ${c} ${randomUUID().slice(0, 6)}`; const op = randomUUID();
    const call = createCall(w.actor.user, name, op);
    const aDone = outcomeOf(a.query(call.text, call.values));
    await waitUntilBlocked(db, aPid);                        // A espera en la cadena: ya tiene los bloqueos 1 a 3
    // A espera exactamente a C, que solo retiene la fila de la cadena de auditoría.
    const cPid = await pidOf(C);
    const blockers = (await db.admin<{ b: number[] }>("select pg_blocking_pids($1) b", [aPid]))[0]?.b ?? [];
    const aWaitsOn = blockers.length === 1 && blockers[0] === cPid ? "app.audit_chains (fila retenida por C)" : `otro: ${JSON.stringify(blockers)}`;
    const order: string[] = [];
    const bDone = revoke(w, c).then((r) => { order.push("B"); return r; });
    // B debe quedar bloqueada por A.
    let bBlockedByA = false;
    for (let i = 0; i < 500 && !bBlockedByA; i++) {
      const [row] = await db.admin<{ n: number }>("select count(*)::int n from pg_stat_activity s where $1 = any(pg_blocking_pids(s.pid)) and s.pid <> $1", [aPid]);
      bBlockedByA = (row?.n ?? 0) > 0;
      if (!bBlockedByA) await new Promise((r) => { setTimeout(r, 10); });
    }
    await C.query("rollback"); C.release(); await holder.end();
    const aResult = await aDone;
    await a.query("commit"); order.push("A"); a.release();
    const bResult = await bDone;
    const after = await laterDenied(w);
    log.push(`V2 | ${c} | A esperaba en ${aWaitsOn} | B bloqueada por A=${String(bBlockedByA)} | A=${aResult} | B=${bResult} | orden=${order.join(">")} | categoría=${String(await categoryCount(w.shop, name))} | auditoría=${String(await auditFor(op))} | después: entrada ${after[0]}, función ${after[1]}`);
    expect(aWaitsOn).toContain("app.audit_chains");
    expect(bBlockedByA).toBe(true);
    expect(aResult).toBe("ok");
    expect(bResult).toBe("ok");
    expect(order).toEqual(["A", "B"]);
    expect(await categoryCount(w.shop, name)).toBe(1);
    expect(await auditFor(op)).toBe(1);
    expect(after).toEqual(["denegada", "GD003"]);
  });
});

async function state(shop: string, movement: string) {
  const [r] = await db.admin<{ snapshot: string; movements: number; audits: number }>(`
    select (select md5(m::text) from app.inventory_movements m where id = $2) snapshot,
           (select count(*)::int from app.inventory_movements where tenant_id = $1) movements,
           (select count(*)::int from app.audit_logs where tenant_id = $1 and action = 'inventory.adjusted') audits`, [shop, movement]);
  return { snapshot: r?.snapshot ?? "", movements: r?.movements ?? -1, audits: r?.audits ?? -1 };
}

interface Prepared { w: World; inventory: string; key: string; op: string; movement: string; snapshot: string; movements: number; audits: number }
async function prepare(): Promise<Prepared> {
  const w = await world();
  const item = String(await asMember(db, w.owner.user, w.shop, catalog.createDirect(w.owner.user, { name: `Idem ${randomUUID().slice(0, 6)}` })));
  const inventory = await inventoryOf(db, item);
  await asMember(db, w.owner.user, w.shop, stock.quantify(w.owner.user, inventory, "10", 1));
  const key = newKey(); const op = randomUUID();
  const movement = String(await asMember(db, w.actor.user, w.shop, stock.adjust(w.actor.user, inventory, "3", "restock", key, op)));  // 1. operación correcta
  return { w, inventory, key, op, movement, ...(await state(w.shop, movement)) };
}
/** Repetición por la función, con la entrada hecha antes de revocar (ventana de un reintento). */
async function replayInWindow(p: Prepared, c: Case, sameOperation: boolean): Promise<{ revoked: string; result: string; returned: string | undefined }> {
  const a = await entered(p.w);
  const revoked = await revoke(p.w, c);
  const call = stock.adjust(p.w.actor.user, p.inventory, "3", "restock", p.key, sameOperation ? p.op : randomUUID());
  let returned: string | undefined;
  const result = await a.query<{ r: string }>(call.text, call.values).then((r) => { returned = r.rows[0]?.r; return "ok"; }, codeOf);
  await a.query("rollback"); a.release();
  return { revoked, result, returned };
}
async function replayByProduct(p: Prepared, c: Case): Promise<string> {
  await revoke(p.w, c);
  return outcomeOf(asMember(db, p.w.actor.user, p.w.shop, stock.adjust(p.w.actor.user, p.inventory, "3", "restock", p.key, p.op)));
}

describe("punto 9: repetición idempotente después de una revocación (decisión 8, B9-06)", () => {
  for (const c of CASES) {
    it(`${c}, vía del producto, ambos mecanismos: la entrada se deniega; sin segunda mutación ni auditoría; original intacto`, async () => {
      const p = await prepare();
      const r = await replayByProduct(p, c);
      const s = await state(p.w.shop, p.movement);
      log.push(`repetición producto | ${c} | resultado=${r} | movimientos ${String(p.movements)}→${String(s.movements)} | auditorías ${String(p.audits)}→${String(s.audits)} | original intacto=${String(s.snapshot === p.snapshot)}`);
      expect(r).toMatch(/^(DENIED|TenantAccessDenied|.*denegad.*)$/i);
      expect(s).toEqual({ snapshot: p.snapshot, movements: p.movements, audits: p.audits });
    });

    it(`${c}, Idempotency-Key en la ventana del reintento (operación nueva, misma clave): GD003, nada devuelto, nada escrito`, async () => {
      const p = await prepare();
      const r = await replayInWindow(p, c, false);
      const s = await state(p.w.shop, p.movement);
      log.push(`repetición clave del cliente | ${c} | B=${r.revoked} | resultado=${r.result} | devuelto=${String(r.returned)} | movimientos ${String(p.movements)}→${String(s.movements)} | auditorías ${String(p.audits)}→${String(s.audits)} | original intacto=${String(s.snapshot === p.snapshot)}`);
      expect(r.result).toBe("GD003");
      expect(r.returned).toBeUndefined();
      expect(s).toEqual({ snapshot: p.snapshot, movements: p.movements, audits: p.audits });
    });

    it(`${c}, identificador de operación del servidor en la ventana del reintento: sin segunda mutación ni auditoría; original intacto (observación)`, async () => {
      const p = await prepare();
      const r = await replayInWindow(p, c, true);
      const s = await state(p.w.shop, p.movement);
      log.push(`repetición operación del servidor | ${c} | B=${r.revoked} | resultado=${r.result} | devuelto=${r.returned === p.movement ? "EL MOVIMIENTO ORIGINAL" : String(r.returned)} | movimientos ${String(p.movements)}→${String(s.movements)} | auditorías ${String(p.audits)}→${String(s.audits)} | original intacto=${String(s.snapshot === p.snapshot)}`);
      expect(s).toEqual({ snapshot: p.snapshot, movements: p.movements, audits: p.audits });
    });

    // Decisión 8: «La autorización vigente debe comprobarse antes de devolver el resultado de una operación idempotente
    // previamente ejecutada». Era it.fails mientras el código la incumplía (hallazgo A-02); corregido por D-KIT-054.
    it(`${c}, decisión 8 con earlier_result: la repetición tras revocar debe recibir GD003 y no el resultado (A-02)`, async () => {
      const p = await prepare();
      const r = await replayInWindow(p, c, true);
      expect(r.result).toBe("GD003");
      expect(r.returned).toBeUndefined();
    });
  }
});
