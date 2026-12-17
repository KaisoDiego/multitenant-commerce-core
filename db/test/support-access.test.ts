import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProduct, rolledBack, testServer, type TestDatabase } from "./support/database.js";
import { killAndRestart } from "./support/server.js";
import {
  addMember, addPlatformAdmin, alone, approvedGrant, asMember, at, calls, createShop, type Member, outcome, outside, pidOf, type Reader, run, startReader, waitUntilBlocked,
} from "./support/shop.js";

let db: TestDatabase;
let admin: string;
let shop: { id: string; members: Member[] };
let other: { id: string; members: Member[] };
beforeAll(async () => {
  db = await createProduct();
  admin = await addPlatformAdmin(db);
  shop = await createShop(db, ["owner", "admin", "operator"]);
  other = await createShop(db, ["owner", "operator"]);
  for (const s of [shop, other]) {
    await db.admin("insert into app.integrations (tenant_id, provider, external_id, credentials_ref, status) values ($1, 'whatsapp', gen_random_uuid()::text, 'ref-secreta', 'active')", [s.id]);
  }
});
afterAll(async () => { await db.close(); });

const ALL = ["settings", "members", "integrations", "audit"];
const TABLES = { settings: "app.tenants", members: "app.memberships", integrations: "app.integrations", audit: "app.audit_logs" };

/** Comercios que esta transacción ve en cada tabla, sin filtro propio: solo actúan las políticas. */
async function visible(c: PoolClient): Promise<Record<string, string[]>> {
  const seen: Record<string, string[]> = {};
  for (const [scope, table] of Object.entries(TABLES)) {
    const column = scope === "settings" ? "id" : "tenant_id";
    const { rows } = await c.query<{ t: string }>(`select distinct ${column} t from ${table} where ${column} is not null`);
    if (rows.length > 0) seen[scope] = rows.map((r) => r.t);
  }
  return seen;
}

/** Transacción lectora abierta, que siempre se revierte al terminar. */
async function reading<T>(work: (c: PoolClient, reader: Reader) => Promise<T>): Promise<T> {
  const c = await db.shared("saas_support").connect();
  try {
    return await work(c, await startReader(c));
  } finally {
    await c.query("rollback");
    c.release();
  }
}
const open = async (grant: string, scope: string, reader: Reader, actor = admin, access: string = randomUUID()) => {
  await alone(db, calls.openAccess(actor, grant, scope, access, reader), "saas_platform");
  return access;
};
const entered = async (c: PoolClient, access: string, user = admin) => (await c.query<{ tenant_id: string }>("select * from access.enter_as_support($1, $2)", [access, user])).rows;
const grantFor = async (scopes = ALL, minutes = 60, target = shop) => {
  await db.admin("update app.support_grants set status = 'closed', closed_at = now() where requested_by = $1 and status in ('requested', 'approved')", [admin]);
  return approvedGrant(db, target, admin, scopes, minutes);
};
const set = async (value: string) => {
  await db.admin(`alter system ${value}`);
  await db.admin("select pg_reload_conf()");
};
const shown = async () => (await db.shared("saas_platform").query<{ fsync: string }>("show fsync")).rows[0]?.fsync;
/** Simula el paso del tiempo: mueve las fechas, no el reloj. */
const age = async (grant: string, interval: string) =>
  db.admin("update app.support_grants set created_at = created_at - $2::interval, request_expires_at = request_expires_at - $2::interval, decided_at = decided_at - $2::interval, expires_at = expires_at - $2::interval where id = $1", [grant, interval]);
/**
 * Deja el intento con la edad dada según el reloj de PostgreSQL y lee. El reloj de la máquina virtual de Docker salta
 * hacia atrás (hasta 4,5 s observados, A-08): si salta mientras se lee, la edad leída no es la fijada, así que se mide
 * el reloj antes y después y se repite la lectura. Un salto menor que lo que dura la lectura no se ve, pero son
 * milisegundos frente al medio segundo de margen.
 */
const clock = async () => Number((await db.admin<{ t: string }>("select extract(epoch from clock_timestamp())::text t"))[0]?.t);
const atAge = async <T>(access: string, seconds: number, read: () => Promise<T>): Promise<T> => {
  for (let attempt = 1; ; attempt++) {
    const [fixed] = await db.admin<{ t: string }>(
      "update app.support_accesses set opened_at = clock_timestamp() - make_interval(secs => $2) where id = $1 returning extract(epoch from clock_timestamp())::text t",
      [access, seconds]);
    const result = await read();
    const elapsed = (await clock()) - Number(fixed?.t);
    if (elapsed >= 0 && elapsed < 0.4) return result;
    if (attempt === 10) throw new Error(`el reloj saltó en las 10 lecturas (${String(elapsed)} s)`);
  }
};
const accessRow = async (id: string) => (await db.admin<{ status: string; row_count: number | null }>("select status, row_count from app.support_accesses where id = $1", [id]))[0];

describe("B6-13 y B6-14 sin registro previo no se ve nada; con él, solo ese comercio y ese grupo", () => {
  it("cada grupo abre su tabla y ninguna otra", async () => {
    const grant = await grantFor();
    for (const scope of ALL) {
      await reading(async (c, reader) => {
        expect(await visible(c)).toEqual({});
        const access = await open(grant, scope, reader);
        expect(await entered(c, access)).toEqual([{ tenant_id: shop.id, scope }]);
        expect(await visible(c)).toEqual({ [scope]: [shop.id] });
      });
    }
  });

  it("B6-14 grupo no autorizado, o comercio y autorización que no son suyos", async () => {
    const grant = await grantFor(["members"]);
    await reading(async (_, reader) => {
      expect(await outcome(open(grant, "audit", reader))).toBe("GD003");
      expect(await outcome(open(randomUUID(), "members", reader))).toBe("GD006");
      const stranger = await addPlatformAdmin(db);
      expect(await outcome(open(grant, "members", reader, stranger))).toBe("GD006"); // autorización de otra persona
    });
  });

  it("A1: fijar a mano el contexto del comercio no abre nada, ni antes ni después de un intento", async () => {
    const grant = await grantFor(["members"]);
    await reading(async (c, reader) => {
      await c.query("select set_config('app.tenant_id', $1, true)", [other.id]);
      expect(await visible(c)).toEqual({});
      await open(grant, "members", reader);
      expect(await visible(c)).toEqual({ members: [shop.id] });
    });
  });

  it("registro todavía sin confirmar, o revertido: cero filas", async () => {
    const grant = await grantFor();
    await reading(async (c, reader) => {
      const writer = await db.shared("saas_platform").connect();
      const access = randomUUID();
      await outside(calls.openAccess(admin, grant, "members", access, reader))(writer);
      expect([await entered(c, access), await visible(c)]).toEqual([[], {}]);
      await writer.query("rollback");
      writer.release();
      expect([await entered(c, access), await visible(c)]).toEqual([[], {}]);
      expect(await accessRow(access)).toBeUndefined();
    });
  });

  it.each([
    ["vencida", async (grant: string) => age(grant, "61 minutes")],
    ["revocada por el Owner", async (grant: string) => asMember(db, at(shop.members, 0).user, shop.id, calls.closeGrant(at(shop.members, 0).user, grant))],
    ["cerrada por quien la pidió", async (grant: string) => alone(db, calls.closeGrant(admin, grant), "saas_platform")],
    ["de una persona suspendida", async () => alone(db, calls.setState(randomUUID(), admin, "suspended"), "saas_platform")],
    ["de un comercio suspendido", async () => db.admin("update app.tenants set status = 'suspended' where id = $1", [shop.id])],
  ])("autorización %s: no se abre otro intento, y el ya abierto deja de ver en la consulta siguiente", async (_, end) => {
    const grant = await grantFor();
    try {
      await reading(async (c, reader) => {
        const access = await open(grant, "members", reader);
        expect(await visible(c)).toEqual({ members: [shop.id] });
        await end(grant);
        expect([await entered(c, access), await visible(c)]).toEqual([[], {}]);
      });
      await reading(async (c, reader) => {
        expect(await outcome(open(grant, "members", reader))).toMatch(/^GD00[37]$/);
        expect(await visible(c)).toEqual({});
      });
    } finally {
      await db.admin("update app.user_states set status = 'active' where user_id = $1", [admin]);
      await db.admin("update app.tenants set status = 'active' where id = $1", [shop.id]);
    }
  });

  it("solicitud sin responder, rechazada o caducada: no abre", async () => {
    await grantFor();
    await db.admin("update app.support_grants set status = 'closed', closed_at = now() where requested_by = $1 and status = 'approved'", [admin]);
    const owner = at(shop.members, 0).user;
    const grant = String((await alone(db, calls.requestSupport(admin, shop.id, ["members"]), "saas_platform"))?.r);
    await reading(async (_, reader) => { expect(await outcome(open(grant, "members", reader))).toBe("GD007"); });
    await age(grant, "25 hours");
    expect(await outcome(asMember(db, owner, shop.id, calls.decide(owner, grant, "approved")))).toBe("GD007");
    const second = String((await alone(db, calls.requestSupport(admin, shop.id, ["members"]), "saas_platform"))?.r); // la caducada no estorba
    await asMember(db, owner, shop.id, calls.decide(owner, second, "rejected"));
    await reading(async (_, reader) => { expect(await outcome(open(second, "members", reader))).toBe("GD007"); });
    expect(await outcome(asMember(db, owner, shop.id, calls.decide(owner, second, "approved")))).toBe("GD007");
  });

  it("administrador retirado: no abre intentos, aunque su autorización siga vigente", async () => {
    const grant = await grantFor();
    await db.admin("update app.platform_admins set status = 'removed' where user_id = $1", [admin]);
    await reading(async (_, reader) => { expect(await outcome(open(grant, "members", reader))).toBe("GD003"); });
    await db.admin("update app.platform_admins set status = 'active' where user_id = $1", [admin]);
  });
});

describe("B6-29 un intento sirve para una sola transacción", () => {
  it("ni otra transacción de la misma conexión, ni otra conexión, ni pasados 30 segundos", async () => {
    const grant = await grantFor();
    const c = await db.shared("saas_support").connect();
    const reader = await startReader(c);
    const access = await open(grant, "members", reader);
    expect(await entered(c, access)).toHaveLength(1);
    await reading(async (second) => { expect([await entered(second, access), await visible(second)]).toEqual([[], {}]); });
    await c.query("commit");
    await c.query("begin");
    expect(await pidOf(c)).toBe(reader.pid);
    expect([await entered(c, access), await visible(c)]).toEqual([[], {}]);
    await c.query("rollback");
    c.release();

    await reading(async (third, r) => {
      const late = await open(grant, "members", r);
      expect(await visible(third)).toEqual({ members: [shop.id] });
      // A medio segundo a cada lado del límite de 30 s, sin depender de que el reloj no retroceda (A-08, A-09).
      expect(await atAge(late, 29.5, async () => visible(third))).toEqual({ members: [shop.id] });
      expect(await atAge(late, 30.5, async () => [await entered(third, late), await visible(third)])).toEqual([[], {}]);
    });
  });

  it("la misma hora de inicio en otro proceso no basta: cuentan los dos datos", async () => {
    const grant = await grantFor();
    await reading(async (c, reader) => {
      const access = await open(grant, "members", { ...reader, pid: reader.pid + 100_000 });
      expect([await visible(c), await entered(c, access)]).toEqual([{}, []]);
    });
  });

  it("B6-42 intento de otra persona, o segundo intento en la misma transacción", async () => {
    const grant = await grantFor();
    await reading(async (c, reader) => {
      const access = await open(grant, "members", reader);
      expect(await entered(c, access, await addPlatformAdmin(db))).toEqual([]);
      expect(await outcome(open(grant, "audit", reader))).toBe("23505");
      expect(await visible(c)).toEqual({ members: [shop.id] });
    });
  });

  it("B6-42 un intento del comercio A no puede apuntar a una autorización de B", async () => {
    const grant = await grantFor(ALL, 60, other);
    await expect(db.admin(
      `insert into app.support_accesses (tenant_id, id, grant_id, scope, reader_pid, reader_started_at, opened_at, status)
       values ($1, gen_random_uuid(), $2, 'members', 1, now(), now(), 'open')`, [shop.id, grant])).rejects.toMatchObject({ code: "23503" });
  });
});

describe("B6-15 y B6-44 nadie reúne pedir, aprobar y leer", () => {
  it("quien pide no puede aprobar, aunque sea Owner; otro Owner sí", async () => {
    const both = await addMember(db, shop.id, "owner", "active", await addPlatformAdmin(db));
    const grant = String((await alone(db, calls.requestSupport(both.user, shop.id, ["members"]), "saas_platform"))?.r);
    expect(await outcome(asMember(db, both.user, shop.id, calls.decide(both.user, grant, "approved")))).toBe("GD013");
    for (const i of [1, 2]) {
      const { user } = at(shop.members, i); // administrador y operador
      expect(await outcome(asMember(db, user, shop.id, calls.decide(user, grant, "approved")))).toBe("GD003");
    }
    const stranger = at(other.members, 0).user; // Owner de otro comercio
    expect(await outcome(asMember(db, stranger, other.id, calls.decide(stranger, grant, "approved")))).toBe("GD006");
    expect(await outcome(asMember(db, stranger, other.id, calls.closeGrant(stranger, grant)))).toBe("GD006");
    const owner = at(shop.members, 0).user;
    expect(await outcome(asMember(db, owner, shop.id, calls.decide(owner, grant, "approved")))).toBe("ok");
    await db.admin("update app.memberships set status = 'revoked' where id = $1", [both.id]);
  });

  it("ni siquiera escribiendo como dueño de las funciones se aprueba la propia solicitud o se alarga el plazo", async () => {
    const grant = await grantFor(["members"], 30);
    await rolledBack(db.pool("postgres"), async (c) => {
      await c.query("set local role saas_guard");
      for (const [text, code] of [
        ["update app.support_grants set decided_by = requested_by where id = $1", "23514"],
        ["update app.support_grants set expires_at = expires_at + interval '1 minute' where id = $1", "23514"],
        ["update app.support_grants set scopes = '{audit}' where id = $1", "42501"],
        ["update app.support_grants set duration_minutes = 240 where id = $1", "42501"],
      ] as const) {
        await c.query("savepoint s");
        await expect(c.query(text, [grant])).rejects.toMatchObject({ code });
        await c.query("rollback to s");
      }
    });
  });

  it.each([
    ["saas_platform", "select guard.decide_support(null, null, 'approved', null, null)"],
    ["saas_platform", "update app.support_grants set status = 'approved'"],
    ["saas_platform", "update app.support_grants set scopes = '{audit}', duration_minutes = 240"],
    ["saas_platform", "select * from app.support_grants"],
    ["saas_platform", "select * from app.audit_logs"],
    ["saas_platform", "select * from access.enter_as_support(null, null)"],
    ["saas_support", "select guard.open_support_access(null, null, null, null, null, null, null)"],
    ["saas_support", "select guard.request_support(null, null, null, null, null, null, null)"],
    ["saas_support", "insert into app.support_accesses (id) values (gen_random_uuid())"],
    ["saas_support", "update app.support_grants set expires_at = now()"],
    ["saas_support", "select * from app.support_grants"],
    ["saas_support", "select * from app.support_accesses"],
    ["saas_support", "select * from app.invitations"],
    ["saas_support", "select credentials_ref from app.integrations"],
    ["saas_support", "update app.memberships set role = 'owner'"],
    ["saas_support", "delete from app.audit_logs"],
    ["saas_support", "select * from access.enter_as_member(null, null)"],
    ["saas_app", "select guard.request_support(null, null, null, null, null, null, null)"],
    ["saas_app", "select guard.open_support_access(null, null, null, null, null, null, null)"],
    ["saas_app", "select * from access.enter_as_support(null, null)"],
    ["saas_app", "select access.support_tenant('members')"],
  ] as const)("%s no puede: %s", async (role, statement) => {
    expect(await outcome(db.shared(role).query(statement))).toBe("42501");
  });

  it("soporte no escribe ni siquiera con un intento vigente", async () => {
    const grant = await grantFor(["members"]);
    await reading(async (c, reader) => {
      await open(grant, "members", reader);
      expect(await outcome(c.query("update app.memberships set role = 'owner' where tenant_id = $1", [shop.id]))).toBe("42501");
    });
  });

  it("la solicitud fija límites: grupos conocidos, de 1 minuto a 4 horas, motivo sin correos, y una a la vez", async () => {
    await grantFor();
    const fresh = await addPlatformAdmin(db);
    const ask = async (call: ReturnType<typeof calls.requestSupport>) => outcome(alone(db, call, "saas_platform"));
    for (const [scopes, minutes] of [[[], 60], [["orders"], 60], [["members", "orders"], 60], [["members"], 0], [["members"], 241]] as const) {
      expect(await ask(calls.requestSupport(fresh, shop.id, [...scopes], minutes))).toBe("GD010");
    }
    const withAddress = calls.requestSupport(fresh, shop.id, ["members"]);
    expect(await ask({ ...withAddress, text: withAddress.text.replace("Motivo de prueba", "ana@prueba.invalid") })).toBe("GD010");
    expect(await ask({ ...withAddress, text: withAddress.text.replace("Motivo de prueba", "  ") })).toBe("GD010");
    expect(await ask(calls.requestSupport(await addMember(db, shop.id, "operator").then((m) => m.user), shop.id, ["members"]))).toBe("GD003"); // no es administrador
    expect(await ask(calls.requestSupport(fresh, randomUUID(), ["members"]))).toBe("GD006");
    expect(await ask(calls.requestSupport(fresh, shop.id, ["members", "members"], 240))).toBe("ok");
    expect(await ask(calls.requestSupport(fresh, shop.id, ["audit"]))).toBe("GD007");
    expect(await db.admin("select scopes, duration_minutes from app.support_grants where requested_by = $1", [fresh])).toEqual([{ scopes: ["members"], duration_minutes: 240 }]);
  });

  it("A3: cada persona ve solo lo suyo, con el estado real, y nada si ya no es administradora", async () => {
    const grant = await grantFor(["members"]);
    const mine = async (user: string) =>
      (await db.shared("saas_platform").query<{ grant_id: string; status: string }>("select grant_id, status from guard.own_support_grants($1)", [user])).rows;
    // Por identificador, no el primero: la lista se ordena por created_at, que depende del reloj (A-08, D-KIT-058).
    expect((await mine(admin)).find((g) => g.grant_id === grant)).toEqual({ grant_id: grant, status: "approved" });
    await age(grant, "2 hours");
    expect((await mine(admin)).find((g) => g.grant_id === grant)).toEqual({ grant_id: grant, status: "expired" });
    // Orden: lo más reciente primero. Se compara con created_at tal como quedó guardado, no con el reloj. Un permiso nuevo
    // junto al envejecido dos horas garantiza al menos dos fechas distintas, aunque esta prueba corra sola (A-09).
    await grantFor(["members"]);
    const order = await db.shared("saas_platform").query<{ grant_id: string; k: string }>(
      "select grant_id, to_char(created_at at time zone 'UTC', 'YYYYMMDDHH24MISSUS') k from guard.own_support_grants($1)", [admin]);
    expect(new Set(order.rows.map((g) => g.k)).size).toBeGreaterThan(1);
    expect(order.rows).toEqual(order.rows.toSorted((x, y) => y.k.localeCompare(x.k) || x.grant_id.localeCompare(y.grant_id)));
    expect(await mine(await addPlatformAdmin(db))).toEqual([]);
    await db.admin("update app.platform_admins set status = 'removed' where user_id = $1", [admin]);
    expect(await mine(admin)).toEqual([]);
    await db.admin("update app.platform_admins set status = 'active' where user_id = $1", [admin]);
  });
});

describe("B6-30 y B6-31 registro durable y resultado", () => {
  it("B6-31 aunque la sesión pida confirmación asíncrona, la del registro es síncrona", async () => {
    const grant = await grantFor();
    await reading(async (_, reader) => {
      const c = await db.shared("saas_platform").connect();
      await c.query("begin; set local synchronous_commit = off");
      expect((await c.query("show synchronous_commit")).rows).toEqual([{ synchronous_commit: "off" }]);
      await run(c, calls.openAccess(admin, grant, "members", randomUUID(), reader));
      expect((await c.query("show synchronous_commit")).rows).toEqual([{ synchronous_commit: "on" }]);
      await c.query("commit");
      c.release();
    });
  });

  it("B6-31 sin fsync en el servidor, no se registra ni se lee", async () => {
    const grant = await grantFor();
    await set("set fsync = off");
    try {
      await expect.poll(shown).toBe("off");
      await reading(async (c, reader) => {
        expect(await outcome(open(grant, "members", reader))).toBe("GD015");
        expect(await visible(c)).toEqual({});
      });
    } finally {
      await set("reset fsync");
      await expect.poll(shown).toBe("on");
    }
  });

  it("el resultado se anota una vez; repetirlo devuelve el primero", async () => {
    const grant = await grantFor();
    const access = await reading(async (_, reader) => open(grant, "members", reader));
    const close = async (result: string, rows: number | null = null) => alone(db, calls.closeAccess(access, result, rows), "saas_platform");
    for (const [result, rows] of [["completed", null], ["failed", 3], ["completed", -1], ["otro", null], ["unknown", null]] as const) {
      expect(await outcome(close(result, rows)), result).toBe("GD010"); // «unknown» tampoco: aún no pasaron cinco minutos
    }
    expect((await close("completed", 3))?.r).toBe("completed");
    expect((await close("failed"))?.r).toBe("completed");
    expect(await accessRow(access)).toEqual({ status: "completed", row_count: 3 });
    expect(await outcome(alone(db, calls.closeAccess(randomUUID(), "failed"), "saas_platform"))).toBe("GD006");
  });

  it("sin resultado, a los cinco minutos figura como desconocido, y quien llegue tarde no recibe «completada»", async () => {
    const grant = await grantFor();
    const access = await reading(async (_, reader) => open(grant, "members", reader));
    const pending = async () => (await db.shared("saas_platform").query<{ access_id: string }>("select access_id from guard.pending_support_accesses()")).rows.map((r) => r.access_id);
    expect(await pending()).not.toContain(access);
    // Seis minutos, no cinco: con el límite exacto, un retroceso del reloj lo dejaría fuera (A-08).
    await db.admin("update app.support_accesses set opened_at = opened_at - interval '6 minutes' where id = $1", [access]);
    expect(await pending()).toContain(access);
    expect((await alone(db, calls.closeAccess(access, "unknown"), "saas_platform"))?.r).toBe("unknown");
    expect((await alone(db, calls.closeAccess(access, "completed", 3), "saas_platform"))?.r).toBe("unknown");
  });

  it("cada paso queda en la cadena del comercio, con quién, por qué y el mismo identificador de intento", async () => {
    const own = await createShop(db);
    const grant = await grantFor(["members"], 60, own);
    const access = await reading(async (_, reader) => open(grant, "members", reader));
    await alone(db, calls.closeAccess(access, "completed", 1), "saas_platform");
    await alone(db, calls.closeGrant(admin, grant), "saas_platform");
    const rows = await db.admin<{ action: string; actor_id: string; result: string; object_id: string; reason: string | null; context: string }>(
      "select action, actor_id, result, object_id, reason, context from app.audit_logs where tenant_id = $1 and action like 'support.%' order by number", [own.id]);
    const owner = at(own.members, 0).user;
    expect(rows.map(({ context, ...r }) => ({ ...r, context: JSON.parse(context) as unknown }))).toEqual([
      { action: "support.requested", actor_id: admin, result: "ok", object_id: grant, reason: "Motivo de prueba", context: { scopes: ["members"], minutes: 60 } },
      { action: "support.decided", actor_id: owner, result: "ok", object_id: grant, reason: null, context: { decision: "approved" } },
      { action: "support.opened", actor_id: admin, result: "started", object_id: access, reason: null, context: { scope: "members", grant_id: grant } },
      { action: "support.closed", actor_id: admin, result: "completed", object_id: access, reason: null, context: { scope: "members", grant_id: grant, rows: 1 } },
      { action: "support.grant_closed", actor_id: admin, result: "ok", object_id: grant, reason: null, context: { cause: "requester" } },
    ]);
  });

  it("B6-16 si la auditoría no se puede escribir, no hay intento ni lectura", async () => {
    const grant = await grantFor();
    await db.admin("alter table app.audit_logs add constraint falla check (action <> 'support.opened') not valid");
    try {
      await reading(async (c, reader) => {
        const access = randomUUID();
        expect(await outcome(open(grant, "members", reader, admin, access))).toBe("23514");
        expect([await accessRow(access), await visible(c)]).toEqual([undefined, {}]);
      });
    } finally {
      await db.admin("alter table app.audit_logs drop constraint falla");
    }
  });

  it.each(["del comercio", "de la plataforma"])("B6-43 con la cadena %s en duda, soporte queda detenido", async (which) => {
    const grant = await grantFor();
    const filter = which === "del comercio" ? `tenant_id = '${shop.id}'` : "tenant_id is null";
    await db.admin(`update app.audit_chains set in_doubt = true where ${filter}`);
    try {
      await reading(async (c, reader) => {
        expect(await outcome(open(grant, "members", reader))).toBe("GD014");
        expect(await visible(c)).toEqual({});
      });
    } finally {
      await db.admin(`update app.audit_chains set in_doubt = false where ${filter}`);
    }
  });
});

const race = async (first: "revoke" | "open") => {
  const grant = await grantFor();
  const owner = at(shop.members, 0).user;
  return reading(async (c, reader) => {
    const access = randomUUID();
    const [app, platform] = [await db.shared("saas_app").connect(), await db.shared("saas_platform").connect()];
    const revoke = async () => {
      await app.query("begin");
      await app.query("select * from access.enter_as_member($1, $2)", [owner, shop.id]);
      await run(app, calls.closeGrant(owner, grant));
    };
    const attempt = async () => { await outside(calls.openAccess(admin, grant, "members", access, reader))(platform); };
    const [a, b, start, next] = first === "revoke" ? [app, platform, revoke, attempt] as const : [platform, app, attempt, revoke] as const;
    await start();
    const pid = await pidOf(b);
    const pending = outcome(next());
    await waitUntilBlocked(db, pid);
    await a.query("commit");
    const second = await pending;
    await b.query(second === "ok" ? "commit" : "rollback");
    app.release();
    platform.release();
    return { second, seen: await visible(c), recorded: (await accessRow(access)) !== undefined };
  });
};

describe("concurrencia", () => {
  it("revocar a la vez que se abre un intento: en ningún orden se lee después de la revocación", async () => {
    expect(await race("revoke")).toEqual({ second: "GD007", seen: {}, recorded: false });
    expect(await race("open")).toEqual({ second: "ok", seen: {}, recorded: true });
  });

  it("dos Owner que deciden a la vez: una sola decisión", async () => {
    await grantFor();
    await db.admin("update app.support_grants set status = 'closed', closed_at = now() where requested_by = $1 and status = 'approved'", [admin]);
    const second = await addMember(db, shop.id, "owner");
    for (let i = 0; i < 20; i++) {
      const grant = String((await alone(db, calls.requestSupport(admin, shop.id, ["members"]), "saas_platform"))?.r);
      const results = await Promise.all([[at(shop.members, 0).user, "approved"], [second.user, "rejected"]].map(async ([user = "", decision = ""]) =>
        outcome(asMember(db, user, shop.id, calls.decide(user, grant, decision)))));
      expect(results.toSorted()).toEqual(["GD007", "ok"]);
      expect(await db.admin("select 1 from app.audit_logs where object_id = $1 and action = 'support.decided'", [grant])).toHaveLength(1);
      await db.admin("update app.support_grants set status = 'closed', closed_at = now() where id = $1 and status = 'approved'", [grant]);
    }
  });

  it("20 solicitudes iguales a la vez: una sola abierta; repetir la misma operación devuelve la misma", async () => {
    const fresh = await addPlatformAdmin(db);
    const results = await Promise.all(Array.from({ length: 20 }, async () => outcome(alone(db, calls.requestSupport(fresh, shop.id, ["members"]), "saas_platform"))));
    // Con la solicitante bloqueada en modo compartido, quien decide es el bloqueo del comercio.
    expect(results.filter((r) => r === "ok")).toHaveLength(1);
    expect(results.filter((r) => r === "GD007")).toHaveLength(19);
    const operation = randomUUID();
    const again = await addPlatformAdmin(db);
    const ids = await Promise.all([1, 2, 3].map(async () => (await alone(db, calls.requestSupport(again, shop.id, ["members"], 60, operation), "saas_platform"))?.r));
    expect(new Set(ids).size).toBe(1);
  });
});

// Al final: reinicia el servidor y corta todas las conexiones.
describe("B6-30 caída brusca de PostgreSQL", () => {
  it("justo tras confirmar el intento, sigue ahí al arrancar", async () => {
    const grant = await grantFor();
    const access = randomUUID();
    const c = await db.pool("saas_support").connect();
    await alone(db, calls.openAccess(admin, grant, "members", access, await startReader(c)), "saas_platform");
    await killAndRestart(testServer());
    const [row] = await db.pool("postgres").query<{ status: string }>("select status from app.support_accesses where id = $1", [access]).then((r) => r.rows);
    expect(row).toEqual({ status: "open" });
    c.release(true);
  });
});
