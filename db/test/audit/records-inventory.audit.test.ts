/**
 * Auditoría separada F1, puntos 11 y 12 (muestra justificada).
 *
 * Punto 11, registro de auditoría (bloque 6):
 *  - la cadena se verifica (guard.verify_chains(true)) y detecta un registro alterado;
 *  - el registro va en la misma transacción: si no puede escribirse (cadena bloqueada, lock_timeout), la operación no
 *    deja nada; si la transacción se revierte, tampoco queda registro;
 *  - no guarda datos que no corresponden: sin correos, contraseñas, tokens ni cantidades del ajuste (F1-B8 §531).
 * Punto 12, catálogo e inventario (condición de salida 7; R04 parcial):
 *  - saldo (5 + 2 = 7) más 7 ajustes de −1 concurrentes: no queda negativo, exactamente 7 confirmados y 7 GD017;
 *  - el saldo es el quantity_after del último movimiento, cada movimiento encadena con el anterior, versiones consecutivas; guard.inventory_discrepancies() vacío;
 *  - una alteración directa del saldo la detecta la reconciliación.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { evidence } from "./evidence.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { first, str } from "./narrow.js";
import { createProduct, type TestDatabase } from "../support/database.js";
import { asMember, calls, createShop, type Member } from "../support/shop.js";
import { catalog, inventoryOf, inventoryRow, newKey, stock } from "../support/catalog.js";

const OUT = new URL("../../../docs/evidence/f1-audit-20261213/", import.meta.url);
const write = evidence(OUT);
const log: string[] = [];
let db: TestDatabase;
let shop: string;
let owner: Member;
let inventory: string;

beforeAll(async () => {
  db = await createProduct();
  const s = await createShop(db, ["owner"]);
  shop = s.id;
  owner = first(s.members);
  await asMember(db, owner.user, shop, catalog.createCategory(owner.user, "Pan"));
  const product = str(await asMember(db, owner.user, shop, catalog.createDirect(owner.user, { name: "Marraqueta" })));
  inventory = await inventoryOf(db, product);
  const v = (await inventoryRow(db, inventory)).version;
  await asMember(db, owner.user, shop, stock.quantify(owner.user, inventory, "5", v));
  await asMember(db, owner.user, shop, calls.invite(owner.user, "invitada@prueba.invalid", "operator", randomBytes(32).toString("base64url")));
}, 120_000);

afterAll(async () => {
  write("22-auditoria-inventario.txt", `${log.join("\n")}\n`);
  await db.close();
});

const verify = async () => db.admin<{ chain_id: string; problem: string | null; problem_number: string | null }>("select chain_id, problem, problem_number::text from guard.verify_chains(true)");

describe("auditoría F1 punto 11: registro de auditoría", () => {
  it("la cadena se verifica, y un registro alterado se detecta", async () => {
    const ok = await verify();
    log.push(`verify_chains: ${String(ok.length)} cadenas, problemas=${JSON.stringify(ok.filter((r) => r.problem !== null))}`);
    expect(ok.filter((r) => r.problem !== null)).toEqual([]);
    const pg = db.pool("postgres", 1);
    const c = await pg.connect();
    try {
      await c.query("begin");
      await c.query("alter table app.audit_logs disable trigger user");
      await c.query(`update app.audit_logs set context = '{"version": 9}'::jsonb where tenant_id = $1 and action = 'category.created'`, [shop]);
      const bad = (await c.query<{ problem: string | null; problem_number: string }>("select problem, problem_number::text from guard.verify_chains(true) where problem is not null")).rows;
      log.push(`alterado (en transacción revertida): ${JSON.stringify(bad)}`);
      expect(bad.length).toBeGreaterThan(0);
    } finally { await c.query("rollback"); c.release(); await pg.end(); }
    expect((await verify()).filter((r) => r.problem !== null)).toEqual([]);
  });

  it("misma transacción: si el registro no puede escribirse, la operación no deja nada", async () => {
    const pg = db.pool("postgres", 1);
    const holder = await pg.connect();
    const app = await db.shared("saas_app").connect();
    const name = `Bloqueada ${randomUUID().slice(0, 6)}`;
    const op = randomUUID();
    let code = "ok";
    try {
      await holder.query("begin");
      await holder.query("select 1 from app.audit_chains where tenant_id = $1 for update", [shop]);
      await app.query("begin isolation level read committed");
      await app.query("set local lock_timeout = '700ms'");
      await app.query("select * from access.enter_as_member($1, $2)", [owner.user, shop]);
      const call = catalog.createCategory(owner.user, name, op);
      await app.query(call.text, call.values).catch((e: { code?: string }) => { code = e.code ?? "error"; });
      await app.query("rollback");
    } finally { await holder.query("rollback"); holder.release(); app.release(); await pg.end(); }
    const n = (await db.admin<{ n: number }>("select count(*)::int n from app.categories where tenant_id = $1 and name = $2", [shop, name]))[0]?.n;
    const a = (await db.admin<{ n: number }>("select count(*)::int n from app.audit_logs where operation_id = $1", [op]))[0]?.n;
    log.push(`cadena bloqueada: código=${code} | categoría=${String(n)} | registro=${String(a)}`);
    expect(code).toBe("55P03");
    expect([n, a]).toEqual([0, 0]);
    // Y si la transacción se revierte después de una operación correcta, tampoco queda registro.
    const c = await db.shared("saas_app").connect();
    const op2 = randomUUID();
    try {
      await c.query("begin isolation level read committed");
      await c.query("select * from access.enter_as_member($1, $2)", [owner.user, shop]);
      const call = catalog.createCategory(owner.user, `Revertida ${randomUUID().slice(0, 6)}`, op2);
      await c.query(call.text, call.values);
    } finally { await c.query("rollback"); c.release(); }
    const a2 = (await db.admin<{ n: number }>("select count(*)::int n from app.audit_logs where operation_id = $1", [op2]))[0]?.n;
    log.push(`revertida: registro=${String(a2)}`);
    expect(a2).toBe(0);
  });

  it("no guarda datos que no corresponden", async () => {
    await asMember(db, owner.user, shop, stock.adjust(owner.user, inventory, "2", "restock", newKey()));
    const rows = await db.admin<{ action: string; context: unknown; reason: string | null }>("select action, context, reason from app.audit_logs where tenant_id = $1 order by number", [shop]);
    const bad: string[] = [];
    for (const r of rows) {
      const text = JSON.stringify(r.context ?? {}) + (r.reason ?? "");
      if (/@|password|contrase|token|secret|hash/i.test(text)) bad.push(`${r.action}: ${text}`);
      if (r.action === "inventory.adjusted" && /quantity|difference|cantidad/i.test(text)) bad.push(`${r.action} con cantidades: ${text}`);
      log.push(`registro ${r.action}: ${text}`);
    }
    expect(bad).toEqual([]);
  });
});

describe("auditoría F1 punto 12: inventario", () => {
  it("saldo+7 ajustes de −1 concurrentes: tantos confirmados como el saldo, nunca negativo, cuadra y reconcilia", async () => {
    const before = await inventoryRow(db, inventory);
    const start = Number(before.quantity_on_hand);
    const results = await Promise.all(Array.from({ length: start + 7 }, async () =>
      asMember(db, owner.user, shop, stock.adjust(owner.user, inventory, "-1", "shrinkage", newKey())).then(() => "ok", (e: { code?: string }) => e.code ?? "error")));
    const after = await inventoryRow(db, inventory);
    const counts = results.reduce<Record<string, number>>((m, r) => ({ ...m, [r]: (m[r] ?? 0) + 1 }), {});
    const [sum] = await db.admin<{ s: string; n: number; gaps: number; breaks: number }>(`
      select (array_agg(quantity_after order by inventory_version desc))[1]::text s, count(*)::int n,
             count(*) filter (where inventory_version <> prev_v + 1)::int gaps,
             count(*) filter (where difference is not null and (quantity_before <> prev_q or quantity_after <> quantity_before + difference))::int breaks
      from (select difference, quantity_before, quantity_after, inventory_version,
                   lag(inventory_version, 1, inventory_version - 1) over (order by inventory_version) prev_v,
                   lag(quantity_after) over (order by inventory_version) prev_q
            from app.inventory_movements where inventory_id = $1) m`, [inventory]);
    const discrepancies = await db.admin("select * from guard.inventory_discrepancies()");
    log.push(`concurrencia: inicio=${String(start)} | resultados=${JSON.stringify(counts)} | final=${String(after.quantity_on_hand)} | último quantity_after=${String(sum?.s)} | movimientos=${String(sum?.n)} | saltos de versión=${String(sum?.gaps)} | eslabones rotos=${String(sum?.breaks)} | discrepancias=${String(discrepancies.length)}`);
    expect(counts["ok"]).toBe(start);
    expect(Number(after.quantity_on_hand)).toBe(0);
    expect(Number(sum?.s)).toBe(Number(after.quantity_on_hand));
    expect([sum?.gaps, sum?.breaks]).toEqual([0, 0]);
    expect(discrepancies).toEqual([]);
  }, 120_000);

  it("la reconciliación detecta un saldo alterado fuera de guard", async () => {
    const pg = db.pool("postgres", 1);
    const c = await pg.connect();
    try {
      await c.query("begin");
      await c.query("alter table app.inventory disable trigger user");
      await c.query("update app.inventory set quantity_on_hand = quantity_on_hand + 3 where id = $1", [inventory]);
      const found = (await c.query<{ kind: string; detail: string }>("select kind, detail from guard.inventory_discrepancies() where inventory_id = $1", [inventory])).rows;
      log.push(`saldo alterado (revertido): ${JSON.stringify(found)}`);
      expect(found.length).toBeGreaterThan(0);
    } finally { await c.query("rollback"); c.release(); await pg.end(); }
  });
});
