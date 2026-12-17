/**
 * Auditoría separada F1, reverificación del paso 5 (mandato F1-B9-MANDATO-REVERIFICACION.md, §4).
 *
 * 1. Inventario propio, desde pg_proc de una base nueva: toda función de `guard` y `access` que repite por
 *    identificador de operación, y qué comprobación de autorización precede a la repetición.
 * 2. Punto 9 y B9-06 con commit: para cada función que repite dentro de un comercio, la operación se hace una vez;
 *    después, en la ventana de un reintento (ya dentro del comercio), se revoca la membresía, se suspende al usuario o
 *    se suspende el comercio, se repite con el mismo identificador y se CONFIRMA la transacción de la repetición. Se
 *    comprueban los cinco puntos: (1)(2) GD003 antes de devolver; (3) instantánea completa del comercio sin cambios;
 *    (4) nada devuelto y el resultado original no aparece en el error; (5) el registro original, idéntico, y
 *    verify_chains sin problemas. El control sin revocar, también confirmado: mismo resultado y nada escrito.
 * 3. accept_invitation: repetición después de suspender al usuario, revocar su membresía o suspender el comercio.
 * 4. Punto 7: registros de plataforma (comercio nulo) escritos y verificados; intentos de mover registros entre la
 *    cadena de plataforma y la de un comercio con los disparadores de usuario desactivados.
 */
import { randomUUID } from "node:crypto";
import { evidence } from "./evidence.js";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { codeOf, nth } from "./narrow.js";
import { addUser, createProduct, type TestDatabase } from "../support/database.js";
import { catalog, inventoryOf, stock } from "../support/catalog.js";
import { addMember, addPlatformAdmin, alone, asMember, calls, type Call, createShop, enter, type Member, newToken } from "../support/shop.js";

const OUT = new URL("../../../docs/evidence/f1-audit-20261214-p5/", import.meta.url);
const write = evidence(OUT);
const logs: Record<string, string[]> = { inventario: [], repeticion: [], aceptar: [], plataforma: [] };

let db: TestDatabase;
let platformAdmin: string;
beforeAll(async () => {
  db = await createProduct();
  platformAdmin = await addPlatformAdmin(db);
});
afterAll(async () => {
  write("10-inventario-repeticiones.txt", `# Repeticiones por identificador de operación en guard y access (pg_proc)\n${logs["inventario"]?.join("\n") ?? ""}\n`, "utf8");
  write("11-repeticion-19-funciones.txt", `# Punto 9 / B9-06: repetición tras revocar, con commit\n${logs["repeticion"]?.join("\n") ?? ""}\n`, "utf8");
  write("12-accept-invitation.txt", `# accept_invitation: repetición tras revocar\n${logs["aceptar"]?.join("\n") ?? ""}\n`, "utf8");
  write("13-registros-plataforma.txt", `# Punto 7: registros de plataforma\n${logs["plataforma"]?.join("\n") ?? ""}\n`, "utf8");
  await db.close();
});
const log = (k: string, line: string) => { logs[k]?.push(line); };

// ─────────────────────────────── 1. Inventario propio ───────────────────────────────

const firstAt = (src: string, re: RegExp) => { const m = re.exec(src); return m ? m.index : -1; };

describe("inventario: repeticiones por identificador de operación", () => {
  it("cada función de guard/access que repite, con la autorización que la precede", async () => {
    const rows = await db.admin<{ name: string; src: string }>(`
      select n.nspname || '.' || p.proname name, p.prosrc src from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('guard', 'access') order by 1`);
    const replay = /operation_id\s*=\s*p_operation|IF v_done\.id IS NOT NULL|o\.id\s*=\s*p_operation/;
    const result: { name: string; kind: string }[] = [];
    for (const { name, src } of rows) {
      const r = firstAt(src, replay);
      if (r < 0) continue;
      const before = src.slice(0, r);
      const kind = /guard\.require_role\(/.test(before) ? "require_role antes"
        : /guard\.require_platform_admin\(/.test(before) ? "require_platform_admin antes"
        : /session_user/.test(before) ? "credencial (session_user) antes"
        : "SIN COMPROBACIÓN DE AUTORIZACIÓN ANTES";
      result.push({ name, kind });
      log("inventario", `${name} | ${kind}`);
    }
    log("inventario", `total: ${String(result.length)}`);
    // Todas las que usan require_role lo hacen antes de repetir.
    for (const { name, src } of rows) {
      if (!/guard\.require_role\(/.test(src)) continue;
      const r = firstAt(src, replay);
      if (r >= 0) expect(`${name}: ${String(firstAt(src, /guard\.require_role\(/) < r)}`).toBe(`${name}: true`);
    }
    expect(result.length).toBeGreaterThan(19);
  });
});

// ─────────────────────── 2. Repetición dentro de un comercio, con commit ───────────────────────

interface World { shop: string; actor: Member; other: Member }
type Setup = (w: World) => Promise<Call>;
const asOther = (w: World, call: Call) => asMember(db, w.other.user, w.shop, call);
const cat = async (w: World) => String(await asOther(w, catalog.createCategory(w.other.user, `Cat ${randomUUID()}`)));
const direct = async (w: World) => String(await asOther(w, catalog.createDirect(w.other.user, { name: `Prod ${randomUUID()}` })));
const withVariants = async (w: World) => String(await asOther(w, catalog.createWithVariants(w.other.user, `Var ${randomUUID()}`)));
const variant = async (w: World, p: string) => String(await asOther(w, catalog.createVariant(w.other.user, p, `Talla ${randomUUID()}`)));

const FUNCTIONS: [string, "owner" | "admin", Setup][] = [
  ["change_member", "owner", async (w) => calls.change(w.actor.user, (await addMember(db, w.shop, "operator")).id, { role: "admin", status: "active", version: 1, operation: randomUUID() })],
  ["update_tenant", "admin", async (w) => calls.update(w.actor.user, `N ${randomUUID().slice(0, 6)}`, 1, randomUUID())],
  ["create_invitation", "owner", async (w) => calls.invite(w.actor.user, `p5-${randomUUID()}@prueba.invalid`, "operator", newToken(), randomUUID())],
  ["revoke_invitation", "owner", async (w) => calls.revokeInvitation(w.actor.user, String(await asOther(w, calls.invite(w.other.user, `p5r-${randomUUID()}@prueba.invalid`, "operator", newToken()))), randomUUID())],
  ["decide_support", "owner", async (w) => calls.decide(w.actor.user, String((await alone(db, calls.requestSupport(platformAdmin, w.shop, ["members"]), "saas_platform"))?.r), "rejected", randomUUID())],
  ["create_category", "admin", async (w) => catalog.createCategory(w.actor.user, `C ${randomUUID()}`, randomUUID())],
  ["update_category", "admin", async (w) => catalog.updateCategory(w.actor.user, await cat(w), `C2 ${randomUUID()}`, 1, randomUUID())],
  ["set_category_state", "admin", async (w) => catalog.categoryState(w.actor.user, await cat(w), "inactive", 1, randomUUID())],
  ["create_product", "admin", async (w) => catalog.createDirect(w.actor.user, { name: `P ${randomUUID()}` }, randomUUID())],
  ["update_product", "admin", async (w) => catalog.updateDirect(w.actor.user, await direct(w), { name: `P2 ${randomUUID()}` }, 1, randomUUID())],
  ["set_product_state", "admin", async (w) => catalog.productState(w.actor.user, await direct(w), "inactive", 1, randomUUID())],
  ["set_product_publication", "admin", async (w) => catalog.publication(w.actor.user, await direct(w), true, 1, randomUUID())],
  ["create_variant", "admin", async (w) => catalog.createVariant(w.actor.user, await withVariants(w), `T ${randomUUID()}`, {}, randomUUID())],
  ["update_variant", "admin", async (w) => { const p = await withVariants(w); return catalog.updateVariant(w.actor.user, p, await variant(w, p), `T2 ${randomUUID()}`, {}, 1, randomUUID()); }],
  ["set_variant_state", "admin", async (w) => { const p = await withVariants(w); return catalog.variantState(w.actor.user, p, await variant(w, p), "inactive", 1, randomUUID()); }],
  ["set_tenant_visibility", "admin", async (w) => catalog.visibility(w.actor.user, true, 1, randomUUID())],
  ["adjust_inventory", "admin", async (w) => {
    const inv = await inventoryOf(db, await direct(w));
    await asOther(w, stock.quantify(w.other.user, inv, "10", 1));
    return stock.adjust(w.actor.user, inv, "3", "restock", undefined, randomUUID());
  }],
  ["set_inventory_tracking", "admin", async (w) => stock.quantify(w.actor.user, await inventoryOf(db, await direct(w)), "5", 1, randomUUID())],
  ["set_inventory_availability", "admin", async (w) => stock.availability(w.actor.user, await inventoryOf(db, await direct(w)), false, 1, randomUUID())],
];

type Case = "membresía revocada" | "usuario suspendido" | "comercio suspendido";
const CASES: Case[] = ["membresía revocada", "usuario suspendido", "comercio suspendido"];

async function revoke(w: World, c: Case): Promise<void> {
  if (c === "membresía revocada") {
    const [m] = await db.admin<{ role: "owner" | "admin"; version: number }>("select role, version from app.memberships where id = $1", [w.actor.id]);
    await asOther(w, calls.change(w.other.user, w.actor.id, { role: m?.role ?? "admin", status: "revoked", version: m?.version ?? 1 }));
  } else if (c === "usuario suspendido") {
    await alone(db, calls.setState(randomUUID(), w.actor.user, "suspended"), "saas_platform");
  } else {
    await alone(db, calls.tenantState(platformAdmin, w.shop, "suspended"), "saas_platform");
  }
}

let tenantTables: string[] = [];
/** Huella de todas las filas del comercio en todas las tablas de `app` con tenant_id, y del estado del usuario. */
async function snapshot(shop: string, user: string): Promise<string> {
  if (tenantTables.length === 0) {
    tenantTables = (await db.admin<{ t: string }>("select table_name t from information_schema.columns where table_schema = 'app' and column_name = 'tenant_id' and table_name in (select table_name from information_schema.tables where table_schema = 'app' and table_type = 'BASE TABLE') order by 1")).map((r) => r.t);
  }
  const parts = tenantTables.map((t) => `(select md5(coalesce(string_agg(x::text, '|' order by x::text), '')) from app.${t} x where x.tenant_id = $1)`);
  const [r] = await db.admin<{ h: string }>(`select md5(concat_ws(',', ${parts.join(", ")}, (select md5(coalesce(string_agg(s::text, '|'), '')) from app.user_states s where s.user_id = $2))) h`, [shop, user]);
  return r?.h ?? "";
}
const operationOf = (call: Call) => String(call.values.at(-2));
const originalRecord = async (op: string) => (await db.admin<{ h: string; n: number }>("select md5(string_agg(l::text, '|' order by l.id)) h, count(*)::int n from app.audit_logs l where l.operation_id = $1", [op]))[0];
const chainProblems = async () => (await db.shared("saas_platform").query<{ chain_id: string; problem: string | null }>("select * from guard.verify_chains(true)")).rows.filter((r) => r.problem !== null);

/** Repetición en una transacción que entró antes de `between`; se confirma (commit) si no falla. */
async function repeat(w: World, call: Call, between: () => Promise<void>) {
  const c = await db.shared("saas_app").connect();
  try {
    if (!(await enter(c, w.actor.user, w.shop))) throw new Error("no entró");
    await between();
    const before = await snapshot(w.shop, w.actor.user);
    let returned: unknown; let message = "";
    const result = await c.query<{ r: unknown }>(call.text, call.values).then((r) => { returned = r.rows[0]?.r; return "ok"; },
      (e: unknown) => { message = e instanceof Error ? e.message : ""; return codeOf(e); });
    await c.query(result === "ok" ? "commit" : "rollback");
    const after = await snapshot(w.shop, w.actor.user);
    return { result, returned, message, unchanged: before === after };
  } finally {
    await c.query("rollback").catch(() => undefined);
    c.release();
  }
}

async function prepared(role: "owner" | "admin", setup: Setup) {
  const shop = await createShop(db, ["owner", role]);
  const w: World = { shop: shop.id, other: nth(shop.members, 0), actor: nth(shop.members, 1) };
  const call = await setup(w);
  const first = await asMember(db, w.actor.user, w.shop, call);
  const original = await originalRecord(operationOf(call));
  expect(original?.n).toBe(1);
  return { w, call, first, original };
}

describe.each(FUNCTIONS)("guard.%s: repetición con el mismo identificador (commit)", (name, role, setup) => {
  it("control sin revocar: mismo resultado; nada escrito tras confirmar; registro original intacto", async () => {
    const { w, call, first, original } = await prepared(role, setup);
    const r = await repeat(w, call, async () => undefined);
    const after = await originalRecord(operationOf(call));
    log("repeticion", `${name} | control | resultado=${r.result} | igual al original=${String(JSON.stringify(r.returned) === JSON.stringify(first))} | comercio sin cambios=${String(r.unchanged)} | registro original intacto=${String(after?.h === original?.h)}`);
    expect(r.result).toBe("ok");
    expect(r.returned).toEqual(first);
    expect(r.unchanged).toBe(true);
    expect(after).toEqual(original);
  });

  it.each(CASES)("%s en la ventana del reintento: los cinco puntos de B9-06", async (c) => {
    const { w, call, first, original } = await prepared(role, setup);
    const r = await repeat(w, call, () => revoke(w, c));
    const after = await originalRecord(operationOf(call));
    const problems = await chainProblems();
    const leaks = typeof first === "string" && first.length > 8 && r.message.includes(first);
    log("repeticion", `${name} | ${c} | (1)(2) resultado=${r.result} | (4) devuelto=${String(r.returned)}, original en el error=${String(leaks)} | (3) comercio sin cambios=${String(r.unchanged)} | (5) registro original intacto=${String(after?.h === original?.h)}, cadenas con problemas=${String(problems.length)}`);
    expect(r.result).toBe("GD003");
    expect(r.returned).toBeUndefined();
    expect(leaks).toBe(false);
    expect(r.unchanged).toBe(true);
    expect(after).toEqual(original);
    expect(problems).toEqual([]);
  });
});

// ─────────────────────────────── 3. accept_invitation ───────────────────────────────

type AcceptCase = "usuario suspendido" | "membresía revocada" | "comercio suspendido" | "membresía suspendida";
const ACCEPT_CASES: AcceptCase[] = ["usuario suspendido", "membresía revocada", "membresía suspendida", "comercio suspendido"];

async function accepted() {
  const shop = await createShop(db, ["owner"]);
  const owner = nth(shop.members, 0);
  const email = `acc-${randomUUID()}@prueba.invalid`;
  const token = newToken();
  await asMember(db, owner.user, shop.id, calls.invite(owner.user, email, "operator", token));
  const user = await addUser(db);
  const op = randomUUID();
  const first = (await alone(db, calls.accept(token, user, email, op)))?.r;
  const [m] = await db.admin<{ id: string; version: number }>("select id, version from app.memberships where tenant_id = $1 and user_id = $2", [shop.id, user]);
  return { shop: shop.id, owner, email, token, user, op, first, membership: m?.id ?? "", version: m?.version ?? 1 };
}
const acceptState = async (shop: string, user: string) => (await db.admin<{ h: string }>(`
  select md5(concat_ws(',', (select string_agg(m::text, '|') from app.memberships m where m.tenant_id = $1 and m.user_id = $2),
                            (select string_agg(i::text, '|') from app.invitations i where i.tenant_id = $1),
                            (select count(*)::text from app.audit_logs l where l.tenant_id = $1))) h`, [shop, user]))[0]?.h ?? "";

describe("accept_invitation: repetición después de revocar (decisión 8, sin regla decidida para esta función)", () => {
  it.each(ACCEPT_CASES)("%s: resultado de la repetición y de una aceptación nueva; sin mutación", async (c) => {
    const a = await accepted();
    expect(a.first).toBe(true);
    if (c === "usuario suspendido") await alone(db, calls.setState(randomUUID(), a.user, "suspended"), "saas_platform");
    else if (c === "comercio suspendido") await alone(db, calls.tenantState(platformAdmin, a.shop, "suspended"), "saas_platform");
    else await asMember(db, a.owner.user, a.shop, calls.change(a.owner.user, a.membership, { role: "operator", status: c === "membresía revocada" ? "revoked" : "suspended", version: a.version }));
    const before = await acceptState(a.shop, a.user);
    const replay = await alone(db, calls.accept(a.token, a.user, a.email, a.op)).then((r) => String(r?.r), codeOf);
    const fresh = await alone(db, calls.accept(a.token, a.user, a.email)).then((r) => String(r?.r), codeOf);
    const unchanged = before === await acceptState(a.shop, a.user);
    const [m] = await db.admin<{ status: string }>("select status from app.memberships where id = $1", [a.membership]);
    log("aceptar", `${c} | repetición (mismo identificador)=${replay} | aceptación nueva=${fresh} (la invitación ya está consumida: no informa del estado) | sin mutación=${String(unchanged)} | membresía queda=${m?.status ?? "?"}`);
    expect(unchanged).toBe(true);
    expect(fresh).toBe("false");
    // A-05 corregido por D-KIT-056: la repetición comprueba el estado vigente y devuelve false.
    expect(replay).toBe("false");
  });

  it("control: sin revocar, la repetición devuelve true y no escribe", async () => {
    const a = await accepted();
    const before = await acceptState(a.shop, a.user);
    const replay = String((await alone(db, calls.accept(a.token, a.user, a.email, a.op)))?.r);
    log("aceptar", `control sin revocar | repetición=${replay} | sin mutación=${String(before === await acceptState(a.shop, a.user))}`);
    expect(replay).toBe("true");
    expect(before).toBe(await acceptState(a.shop, a.user));
  });

  it("primera aceptación con el usuario ya suspendido o el comercio suspendido: false (la comprobación existe fuera de la repetición)", async () => {
    for (const c of ["usuario suspendido", "comercio suspendido"] as const) {
      const shop = await createShop(db, ["owner"]);
      const owner = nth(shop.members, 0);
      const email = `pre-${randomUUID()}@prueba.invalid`; const token = newToken();
      await asMember(db, owner.user, shop.id, calls.invite(owner.user, email, "operator", token));
      const user = await addUser(db);
      if (c === "usuario suspendido") await alone(db, calls.setState(randomUUID(), user, "suspended"), "saas_platform");
      else await alone(db, calls.tenantState(platformAdmin, shop.id, "suspended"), "saas_platform");
      const r = await alone(db, calls.accept(token, user, email)).then((x) => String(x?.r), codeOf);
      const [n] = await db.admin<{ n: number }>("select count(*)::int n from app.memberships where tenant_id = $1 and user_id = $2", [shop.id, user]);
      log("aceptar", `primera aceptación, ${c} antes | resultado=${r} | membresías creadas=${String(n?.n)}`);
      expect(r).toBe("false");
      expect(n?.n).toBe(0);
    }
  });
});

// ─────────────────────────────── 4. Punto 7: plataforma ───────────────────────────────

async function asPostgres<T>(work: (c: Client) => Promise<T>): Promise<T> {
  const c = new Client({ connectionString: db.url("postgres") });
  c.on("error", () => undefined);
  await c.connect();
  try { return await work(c); } finally { await c.end().catch(() => undefined); }
}
/** Con los disparadores de usuario desactivados (las foráneas siguen activas), dentro de una transacción revertida. */
async function tamper(text: string, values: unknown[]): Promise<string> {
  return asPostgres(async (c) => {
    await c.query("begin");
    try {
      await c.query("alter table app.audit_logs disable trigger user");
      const r = await c.query(text, values).then((x) => `aceptado (${String(x.rowCount)} filas)`,
        (e: unknown) => (e instanceof Error && "code" in e ? `${String(e.code)} ${"constraint" in e ? String(e.constraint) : ""}` : "error"));
      return r;
    } finally { await c.query("rollback"); }
  });
}
/** Igual, pero confirmado, para ver si verify_chains lo detecta; después se restaura con la fila original. */
async function tamperAndVerify(text: string, values: unknown[], id: string): Promise<string> {
  const [orig] = await db.admin<{ row: string }>("select row_to_json(l)::text row from app.audit_logs l where id = $1", [id]);
  const applied = await asPostgres(async (c) => {
    await c.query("begin");
    await c.query("alter table app.audit_logs disable trigger user");
    const r = await c.query(text, values).then(() => "aplicado", codeOf);
    await c.query(r === "aplicado" ? "commit" : "rollback");
    return r;
  });
  if (applied !== "aplicado") return `no aplicado: ${applied}`;
  const problems = await chainProblems();
  await asPostgres(async (c) => {
    await c.query("begin");
    await c.query("alter table app.audit_logs disable trigger user");
    await c.query("update app.audit_logs l set (tenant_id, chain_id, number) = (select r.tenant_id, r.chain_id, r.number from json_populate_record(null::app.audit_logs, $1::json) r) where l.id = $2", [orig?.row, id]);
    await c.query("commit");
  });
  await db.admin("update app.audit_chains set in_doubt = false");
  return `aplicado; verify_chains: ${problems.length === 0 ? "SIN PROBLEMAS (no detectado)" : problems.map((p) => p.problem ?? "").join(",")}`;
}

describe("punto 7: registros de plataforma (comercio nulo)", () => {
  it("se escriben en la cadena de plataforma y verify_chains los verifica", async () => {
    const shop = await createShop(db, ["owner"]);
    const user = await addUser(db);
    const platformChain = async () => (await db.admin<{ id: string; n: string }>("select id, last_number::text n from app.audit_chains where tenant_id is null"))[0];
    const before = await platformChain();
    const denied = (await alone(db, calls.deny(user, shop.id)))?.r;
    const newTenant = (await alone(db, calls.createTenant(platformAdmin, `p5-${randomUUID().slice(0, 8)}`, await addUser(db)), "saas_platform"))?.r;
    const after = await platformChain();
    const rows = await db.admin<{ action: string; tenant: string | null; chain_is_platform: boolean }>(
      "select l.action, l.tenant_id::text tenant, l.chain_id = $1 chain_is_platform from app.audit_logs l where l.chain_id = $1 and l.number > $2::bigint order by l.number", [after?.id, before?.n ?? "0"]);
    const problems = await chainProblems();
    log("plataforma", `cadena de plataforma ${before?.n ?? "?"} → ${after?.n ?? "?"} | denegación=${String(denied)} | comercio creado=${String(newTenant !== undefined)}`);
    for (const r of rows) log("plataforma", `  registro nuevo en la cadena de plataforma: ${r.action} | tenant_id=${String(r.tenant)}`);
    log("plataforma", `verify_chains(true): ${String(problems.length)} cadenas con problemas`);
    expect(denied).toBe(true);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.tenant === null)).toBe(true);
    expect(problems).toEqual([]);
  });

  it("intentos de cruzar la cadena de plataforma y la de un comercio (disparadores de usuario desactivados)", async () => {
    const shop = await createShop(db, ["owner"]);
    const owner = nth(shop.members, 0).user;
    await asMember(db, owner, shop.id, calls.update(owner, "Uno", 1));
    await alone(db, calls.deny(await addUser(db), shop.id));
    const [tenantChain] = await db.admin<{ id: string }>("select id from app.audit_chains where tenant_id = $1", [shop.id]);
    const [platformChain] = await db.admin<{ id: string }>("select id from app.audit_chains where tenant_id is null");
    const [platformRec] = await db.admin<{ id: string }>("select id from app.audit_logs where tenant_id is null order by number desc limit 1");
    const [tenantRec] = await db.admin<{ id: string }>("select id from app.audit_logs where tenant_id = $1 order by number desc limit 1", [shop.id]);
    const attempts: [string, string, unknown[], string][] = [
      ["registro de plataforma → cadena del comercio", "update app.audit_logs set chain_id = $1, number = 999999 where id = $2", [tenantChain?.id, platformRec?.id], platformRec?.id ?? ""],
      ["registro del comercio → cadena de plataforma, comercio a nulo", "update app.audit_logs set tenant_id = null, chain_id = $1, number = 999999 where id = $2", [platformChain?.id, tenantRec?.id], tenantRec?.id ?? ""],
      ["registro del comercio → comercio a nulo, misma cadena", "update app.audit_logs set tenant_id = null where id = $1", [tenantRec?.id], tenantRec?.id ?? ""],
    ];
    for (const [what, text, values, id] of attempts) {
      const fk = await tamper(text, values);
      const verified = fk.startsWith("aceptado") ? await tamperAndVerify(text, values, id) : "—";
      log("plataforma", `${what} | foráneas: ${fk} | ${verified}`);
    }
    expect(await chainProblems()).toEqual([]);
  });
});
