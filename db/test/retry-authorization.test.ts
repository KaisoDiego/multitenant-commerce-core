/**
 * Decisión 8 de F1-B9 (D-KIT-048), hallazgos A-02 y A-04 (D-KIT-054): antes de devolver el resultado de una operación
 * ya hecha con el mismo identificador de operación, cada función de `guard` comprueba la autorización vigente.
 *
 * Para cada una de las 19 funciones que buscan ese resultado: la operación se hace una vez; después, en la ventana de
 * un reintento (ya dentro del comercio), se revoca la membresía, se suspende al usuario o se suspende el comercio, y
 * se repite con el mismo identificador. Debe recibir GD003, sin devolver nada y sin una segunda auditoría. El control,
 * sin revocar, devuelve el resultado original y, tras confirmar la repetición, nada del comercio ha cambiado (D-KIT-056).
 *
 * `accept_invitation` (A-05, D-KIT-056): la repetición de una aceptación devuelve true solo si el usuario, su membresía
 * y el comercio siguen activos; si no, false, sin escribir.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addUser, createProduct, type TestDatabase } from "./support/database.js";
import { catalog, inventoryOf, stock } from "./support/catalog.js";
import { addMember, addPlatformAdmin, alone, asMember, at, calls, type Call, createShop, enter, type Member, newToken, outcome } from "./support/shop.js";

let db: TestDatabase;
let platformAdmin: string;
beforeAll(async () => {
  db = await createProduct();
  platformAdmin = await addPlatformAdmin(db);
});
afterAll(async () => db.close());

interface World { shop: string; actor: Member; other: Member }
/** Prepara lo necesario y devuelve la llamada, con su identificador de operación fijo. */
type Setup = (w: World) => Promise<Call>;

const asActor = (w: World, call: Call) => asMember(db, w.actor.user, w.shop, call);
const asOther = (w: World, call: Call) => asMember(db, w.other.user, w.shop, call);
const newCategory = async (w: World) => String(await asOther(w, catalog.createCategory(w.other.user, `Cat ${randomUUID()}`)));
const newDirect = async (w: World) => String(await asOther(w, catalog.createDirect(w.other.user, { name: `Prod ${randomUUID()}` })));
const newWithVariants = async (w: World) => String(await asOther(w, catalog.createWithVariants(w.other.user, `Var ${randomUUID()}`)));
const newVariant = async (w: World, product: string) => String(await asOther(w, catalog.createVariant(w.other.user, product, `Talla ${randomUUID()}`)));

/** Función, rol de quien actúa y preparación. `other` es siempre Owner: puede revocar y preparar. */
const FUNCTIONS: [string, "owner" | "admin", Setup][] = [
  ["change_member", "owner", async (w) => {
    const target = await addMember(db, w.shop, "operator");
    return calls.change(w.actor.user, target.id, { role: "admin", status: "active", version: 1, operation: randomUUID() });
  }],
  ["update_tenant", "admin", async (w) => calls.update(w.actor.user, "Nombre nuevo", 1, randomUUID())],
  ["create_invitation", "owner", async (w) => calls.invite(w.actor.user, `i-${randomUUID()}@prueba.invalid`, "operator", randomUUID(), randomUUID())],
  ["revoke_invitation", "owner", async (w) => {
    const invitation = String((await asOther(w, calls.invite(w.other.user, `r-${randomUUID()}@prueba.invalid`, "operator", randomUUID()))));
    return calls.revokeInvitation(w.actor.user, invitation, randomUUID());
  }],
  ["decide_support", "owner", async (w) => {
    const grant = String((await alone(db, calls.requestSupport(platformAdmin, w.shop, ["members"]), "saas_platform"))?.r);
    return calls.decide(w.actor.user, grant, "rejected", randomUUID());
  }],
  ["create_category", "admin", async (w) => catalog.createCategory(w.actor.user, `Nueva ${randomUUID()}`, randomUUID())],
  ["update_category", "admin", async (w) => catalog.updateCategory(w.actor.user, await newCategory(w), `Otra ${randomUUID()}`, 1, randomUUID())],
  ["set_category_state", "admin", async (w) => catalog.categoryState(w.actor.user, await newCategory(w), "inactive", 1, randomUUID())],
  ["create_product", "admin", async (w) => catalog.createDirect(w.actor.user, { name: `Nuevo ${randomUUID()}` }, randomUUID())],
  ["update_product", "admin", async (w) => catalog.updateDirect(w.actor.user, await newDirect(w), { name: `Otro ${randomUUID()}` }, 1, randomUUID())],
  ["set_product_state", "admin", async (w) => catalog.productState(w.actor.user, await newDirect(w), "inactive", 1, randomUUID())],
  ["set_product_publication", "admin", async (w) => catalog.publication(w.actor.user, await newDirect(w), true, 1, randomUUID())],
  ["create_variant", "admin", async (w) => catalog.createVariant(w.actor.user, await newWithVariants(w), `Talla ${randomUUID()}`, {}, randomUUID())],
  ["update_variant", "admin", async (w) => {
    const product = await newWithVariants(w);
    return catalog.updateVariant(w.actor.user, product, await newVariant(w, product), `Otra ${randomUUID()}`, {}, 1, randomUUID());
  }],
  ["set_variant_state", "admin", async (w) => {
    const product = await newWithVariants(w);
    return catalog.variantState(w.actor.user, product, await newVariant(w, product), "inactive", 1, randomUUID());
  }],
  ["set_tenant_visibility", "admin", async (w) => catalog.visibility(w.actor.user, true, 1, randomUUID())],
  ["adjust_inventory", "admin", async (w) => {
    const inventory = await inventoryOf(db, await newDirect(w));
    await asOther(w, stock.quantify(w.other.user, inventory, "10", 1));
    return stock.adjust(w.actor.user, inventory, "3", "restock", undefined, randomUUID());
  }],
  ["set_inventory_tracking", "admin", async (w) => stock.quantify(w.actor.user, await inventoryOf(db, await newDirect(w)), "5", 1, randomUUID())],
  ["set_inventory_availability", "admin", async (w) => stock.availability(w.actor.user, await inventoryOf(db, await newDirect(w)), false, 1, randomUUID())],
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

const operationOf = (call: Call) => String(call.values.at(-2));
const auditsOf = async (operation: string) =>
  (await db.admin<{ n: number }>("select count(*)::int n from app.audit_logs where operation_id = $1", [operation]))[0]?.n ?? -1;

/**
 * Huella del comercio: su fila de `app.tenants` (A-07, D-KIT-058) y todas sus filas en las tablas de `app` con
 * `tenant_id`, auditoría incluida.
 */
async function snapshot(tenant: string): Promise<string> {
  const tables = await db.admin<{ t: string }>(
    "select table_name t from information_schema.columns where table_schema = 'app' and column_name = 'tenant_id' order by 1");
  const [own] = await db.admin<{ h: string | null }>("select md5(x::text) h from app.tenants x where x.id = $1", [tenant]);
  const parts: string[] = [`tenants=${own?.h ?? "-"}`];
  for (const { t } of tables) {
    const [row] = await db.admin<{ h: string | null }>(`select md5(string_agg(x::text, '|' order by x::text)) h from app.${t} x where x.tenant_id = $1`, [tenant]);
    parts.push(`${t}=${row?.h ?? "-"}`);
  }
  return parts.join(" ");
}

/**
 * La repetición, dentro de una transacción que entró en el comercio antes de `between`. Con `confirm`, si termina bien
 * se confirma, para que lo que hubiera escrito quede a la vista.
 */
async function repeat(w: World, call: Call, between: () => Promise<void>, confirm = false): Promise<{ result: string; returned: unknown }> {
  const c = await db.shared("saas_app").connect();
  try {
    if (!(await enter(c, w.actor.user, w.shop))) throw new Error("no entró");
    await between();
    let returned: unknown;
    const result = await outcome(c.query<{ r: unknown }>(call.text, call.values).then((r) => { returned = r.rows[0]?.r; }));
    if (confirm && result === "ok") await c.query("commit");
    return { result, returned };
  } finally {
    await c.query("rollback").catch(() => undefined);
    c.release();
  }
}

async function prepared(role: "owner" | "admin", setup: Setup): Promise<{ w: World; call: Call; first: unknown }> {
  const shop = await createShop(db, ["owner", role]);
  const w = { shop: shop.id, other: at(shop.members, 0), actor: at(shop.members, 1) };
  const call = await setup(w);
  const first = await asActor(w, call);
  expect(await auditsOf(operationOf(call))).toBe(1);
  return { w, call, first };
}

describe.each(FUNCTIONS)("guard.%s: repetición con el mismo identificador de operación", (_name, role, setup) => {
  it("sin revocar: devuelve el resultado original y, confirmada, no escribe otra vez", async () => {
    const { w, call, first } = await prepared(role, setup);
    const before = await snapshot(w.shop);
    const again = await repeat(w, call, async () => undefined, true);
    expect(again).toEqual({ result: "ok", returned: first });
    expect(await auditsOf(operationOf(call))).toBe(1);
    expect(await snapshot(w.shop)).toBe(before);
  });

  it.each(CASES)("%s después de entrar: GD003, nada devuelto, sin segunda auditoría", async (c) => {
    const { w, call } = await prepared(role, setup);
    const again = await repeat(w, call, () => revoke(w, c));
    expect(again).toEqual({ result: "GD003", returned: undefined });
    expect(await auditsOf(operationOf(call))).toBe(1);
  });
});

type AcceptCase = "usuario suspendido" | "membresía revocada" | "membresía suspendida" | "comercio suspendido";
const ACCEPT_CASES: AcceptCase[] = ["usuario suspendido", "membresía revocada", "membresía suspendida", "comercio suspendido"];

/** Una invitación aceptada: la llamada de aceptación conserva su identificador de operación. */
async function acceptedInvitation(): Promise<{ shop: string; owner: Member; user: string; membership: string; accept: Call }> {
  const shop = await createShop(db, ["owner"]);
  const owner = at(shop.members, 0);
  const email = `a-${randomUUID()}@prueba.invalid`;
  const token = newToken();
  await asMember(db, owner.user, shop.id, calls.invite(owner.user, email, "operator", token));
  const user = await addUser(db);
  const accept = calls.accept(token, user, email, randomUUID());
  expect((await alone(db, accept))?.r).toBe(true);
  const [m] = await db.admin<{ id: string }>("select id from app.memberships where tenant_id = $1 and user_id = $2", [shop.id, user]);
  return { shop: shop.id, owner, user, membership: m?.id ?? "", accept };
}

describe("guard.accept_invitation: repetición con el mismo identificador de operación (A-05)", () => {
  it("sin cambios: devuelve true y no escribe otra vez", async () => {
    const a = await acceptedInvitation();
    const before = await snapshot(a.shop);
    expect((await alone(db, a.accept))?.r).toBe(true);
    expect(await snapshot(a.shop)).toBe(before);
  });

  it.each(ACCEPT_CASES)("%s después de aceptar: false, sin escribir", async (c) => {
    const a = await acceptedInvitation();
    if (c === "usuario suspendido") await alone(db, calls.setState(randomUUID(), a.user, "suspended"), "saas_platform");
    else if (c === "comercio suspendido") await alone(db, calls.tenantState(platformAdmin, a.shop, "suspended"), "saas_platform");
    else await asMember(db, a.owner.user, a.shop, calls.change(a.owner.user, a.membership,
      { role: "operator", status: c === "membresía revocada" ? "revoked" : "suspended", version: 1 }));
    const before = await snapshot(a.shop);
    expect((await alone(db, a.accept))?.r).toBe(false);
    expect(await snapshot(a.shop)).toBe(before);
  });
});
