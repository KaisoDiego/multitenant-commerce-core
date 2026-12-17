/**
 * Auditoría separada F1, punto 7: un intento real por relación. Para cada clave foránea entre dos tablas con
 * comercio (sacadas del catálogo, no de una lista), una fila real del comercio A se apunta al padre del comercio B.
 * Se hace como postgres, en una transacción que se revierte, con los disparadores de usuario desactivados
 * (ALTER TABLE ... DISABLE TRIGGER USER no toca los internos de las foráneas): así solo la foránea puede impedirlo.
 * Los datos de A y B se crean con las funciones reales de guard, como la API.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { evidence } from "./evidence.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { str } from "./narrow.js";
import { createProduct, type TestDatabase } from "../support/database.js";
import { createShop, type Call } from "../support/shop.js";
import { catalog, inventoryOf, stock } from "../support/catalog.js";

const OUT = new URL("../../../docs/evidence/f1-audit-20261213/", import.meta.url);
const write = evidence(OUT);

let db: TestDatabase;
const shops: Record<"A" | "B", { id: string; owner: string }> = { A: { id: "", owner: "" }, B: { id: "", owner: "" } };

async function as(tenant: { id: string; owner: string }, call: Call): Promise<unknown> {
  const c = await db.shared("saas_app").connect();
  try {
    await c.query("begin isolation level read committed");
    const entered = await c.query("select role from access.enter_as_member($1, $2)", [tenant.owner, tenant.id]);
    if (entered.rows.length !== 1) throw new Error("no entró");
    const r = await c.query<{ r: unknown }>(call.text, call.values);
    await c.query("commit");
    return r.rows[0]?.r;
  } catch (error) {
    await c.query("rollback");
    throw error;
  } finally { c.release(); }
}

beforeAll(async () => {
  db = await createProduct();
  const admin = randomUUID();
  await db.admin("insert into auth.users (id, name, email) values ($1::uuid, 'Plataforma', $1::text || '@prueba.invalid')", [admin]);
  await db.admin("insert into app.platform_admins (user_id, status) values ($1, 'active')", [admin]);
  for (const key of ["A", "B"] as const) {
    const s = await createShop(db, ["owner"]);
    const t = { id: s.id, owner: s.members[0]?.user ?? "" };
    shops[key] = t;
    const category = str(await as(t, catalog.createCategory(t.owner, `cat ${key}`)));
    const direct = str(await as(t, catalog.createDirect(t.owner, { category, sku: `SKU-${key}-D` })));
    const parent = str(await as(t, catalog.createWithVariants(t.owner, `con variantes ${key}`, category)));
    const variant = str(await as(t, catalog.createVariant(t.owner, parent, "M", { sku: `SKU-${key}-V` })));
    const invD = await inventoryOf(db, direct);
    const invV = await inventoryOf(db, variant);
    await as(t, stock.quantify(t.owner, invD, "5", 1));
    await as(t, stock.adjust(t.owner, invD, "2"));
    await as(t, stock.availability(t.owner, invV, false, 1));
    const token = randomBytes(32).toString("base64url");
    await as(t, { text: "select invitation_id r from guard.create_invitation($1, $2, 'operator', $3, $4, $5)",
      values: [t.owner, `inv-${key.toLowerCase()}@prueba.invalid`, createHash("sha256").update(token).digest(), randomUUID(), randomUUID()] });
    const grant = randomUUID();
    await db.admin(`insert into app.support_grants (tenant_id, id, requested_by, reason, scopes, duration_minutes, status, request_expires_at, decided_by, decided_at, expires_at)
                    values ($1, $2, $3, 'motivo', array['settings'], 60, 'approved', now() + interval '1 hour', $4, now(), now() + interval '1 hour')`, [t.id, grant, admin, t.owner]);
    await db.admin(`insert into app.support_accesses (tenant_id, id, grant_id, scope, reader_pid, reader_started_at, opened_at, status, row_count, closed_at)
                    values ($1, gen_random_uuid(), $2, 'settings', $3, now(), now(), 'completed', 1, now())`, [t.id, grant, key === "A" ? 1 : 2]);
  }
});
afterAll(async () => { await db.close(); });

interface Fk { conname: string; child: string; parent: string; cols: string[]; pcols: string[] }

describe("punto 7: relaciones cruzadas, un intento real por relación", () => {
  it("cada foránea entre tablas con comercio rechaza apuntar una fila de A a un padre de B", async () => {
    const fks = await db.admin<Fk>(`
      select con.conname, con.conrelid::regclass::text child, con.confrelid::regclass::text parent,
             array(select a.attname::text from unnest(con.conkey) with ordinality k(n, o) join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.n order by k.o) cols,
             array(select a.attname::text from unnest(con.confkey) with ordinality k(n, o) join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.n order by k.o) pcols
        from pg_constraint con
       where con.contype = 'f' and con.connamespace = 'app'::regnamespace
         and exists (select from pg_attribute a where a.attrelid = con.conrelid and a.attname = 'tenant_id')
         and exists (select from pg_attribute a where a.attrelid = con.confrelid and a.attname = 'tenant_id')
       order by 1`);
    const results: string[] = [];
    for (const fk of fks) {
      const moved = fk.cols.map((c, i) => [c, fk.pcols[i] ?? ""] as const).filter(([c]) => c !== "tenant_id");
      const c = await db.shared("postgres").connect();
      let outcome: string;
      try {
        await c.query("begin");
        await c.query(`alter table ${fk.child} disable trigger user`);
        // Fila hija real de A, y un padre de B compatible con sus demás columnas de la foránea (modalidad, escala):
        // así el único motivo para rechazar es que el padre es de otro comercio.
        const child = (await c.query<Record<string, unknown>>(`select ctid::text, ${moved.map(([ch]) => ch).join(", ")} from ${fk.child} where tenant_id = $1 and ${moved.map(([ch]) => `${ch} is not null`).join(" and ")} limit 1`, [shops.A.id])).rows[0];
        const rest = moved.slice(1);
        const parentRow = child === undefined ? undefined : (await c.query<Record<string, unknown>>(
          `select ${moved.map(([, p]) => p).join(", ")} from ${fk.parent} where tenant_id = $1 ${rest.map(([, p], i) => `and ${p} = $${String(i + 2)}`).join(" ")} limit 1`,
          [shops.B.id, ...rest.map(([ch]) => child[ch])])).rows[0];
        if (!parentRow || !child) {
          outcome = `SIN DATOS (padre B: ${String(Boolean(parentRow))}, hija A: ${String(Boolean(child))})`;
        } else {
          // audit_logs: la clave primaria es (chain_id, number); un número libre evita chocar con la de B.
          const extra = fk.child === "app.audit_logs" ? ", number = 999999" : "";
          const set = moved.map(([ch], i) => `${ch} = $${String(i + 2)}`).join(", ") + extra;
          const values = moved.map(([, p]) => parentRow[p]);
          outcome = await c.query(`update ${fk.child} set ${set} where ctid = $1::tid`, [String(child["ctid"]), ...values])
            .then((r) => `ACEPTADO (${String(r.rowCount)} fila)`, (e: { code?: string; constraint?: string }) => `${e.code ?? "?"} ${e.constraint ?? ""}`.trim());
          if (fk.child === "app.audit_logs" && outcome.startsWith("ACEPTADO")) {
            // A-01: la base lo acepta; ¿lo detecta la verificación de la cadena?
            const problems = await c.query<{ problem: string }>("select problem from guard.verify_chains(true) where problem is not null");
            outcome += `; verify_chains: ${problems.rows.map((p) => p.problem).join(",") || "sin problemas"}`;
          }
        }
      } finally {
        await c.query("rollback");
        c.release();
      }
      results.push(`${fk.conname} | ${fk.child}(${fk.cols.join(",")}) -> ${fk.parent}(${fk.pcols.join(",")}) | ${outcome}`);
    }
    write("15-foraneas-intentos.txt", `# Punto 7: intento real por relación (fila de A apuntada a un padre de B)\n${results.join("\n")}\n`, "utf8");
    expect(results.length).toBeGreaterThan(10);
    expect(results.filter((r) => r.includes("SIN DATOS"))).toEqual([]);
    // Todas rechazadas (23503). Antes se aceptaba audit_logs_chain_id_fkey (A-01); corregido por D-KIT-054 en 0012.
    const accepted = results.filter((r) => !/\| 23503 /.test(r));
    expect(accepted.map((r) => r.split(" | ")[0])).toEqual([]);
  });
});
