import { randomUUID } from "node:crypto";
import type { AccountOperations, UserStates } from "@saas/application";
import { createAccountAdmin } from "@saas/auth";
import { ErrorResponseSchema } from "@saas/contracts";
import { createPlatformOperations } from "@saas/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProduct, type TestDatabase } from "../../../../db/test/support/database.js";
import { QUICK } from "../../../../db/test/support/quick.js";
import { accountsOf, type Account, agePending, type Api, Browser, createAccount, type Person, person, shopWith, startApi, totp, withFactor } from "./support.js";

type Ports = AccountOperations & UserStates;
type Admin = ReturnType<typeof createAccountAdmin>;
const REASON = { reason: "Motivo de prueba" };

let db: TestDatabase;
let api: Api;
let platform: ReturnType<typeof createPlatformOperations>;
let admin: Admin;
const open: Admin[] = [];
beforeAll(async () => {
  db = await createProduct();
  api = startApi(db);
  platform = createPlatformOperations({ connectionString: db.url("saas_platform"), maxConnections: 4, applicationName: "test-platform", onIdleError: () => undefined });
  admin = adminWith(platform);
});
afterAll(async () => {
  await Promise.all(open.map(async (a) => a.close()));
  await platform.close();
  await api.close();
  await db.close();
});

function adminWith(operations: Ports): Admin {
  const created = createAccountAdmin({
    pool: { connectionString: db.url("saas_auth"), maxConnections: 2, applicationName: "test-admin", onIdleError: () => undefined }, operations, onError: () => undefined,
  });
  open.push(created);
  return created;
}

/** Estado en cada base, y operaciones de estado sin terminar. */
async function states(a: Account): Promise<{ auth: string | undefined; app: string | undefined; pending: number }> {
  const [row] = await db.admin<{ auth: string; app: string; pending: number }>(
    `select u.status auth, s.status app, (select count(*)::int from app.account_operations o where o.user_id = u.id and o.status = 'pending') pending
       from auth.users u left join app.user_states s on s.user_id = u.id where u.id = $1`, [a.id]);
  return { auth: row?.auth, app: row?.app, pending: row?.pending ?? -1 };
}
const SUSPENDED = { auth: "suspended", app: "suspended", pending: 0 };
const ACTIVE = { auth: "active", app: "active", pending: 0 };
const signIn = async (a: Account) => new Browser(api).signIn(a);

describe("B6-09 usuario suspendido", () => {
  it("con la sesión abierta, ninguna ruta privada responde; al reactivar no reviven sus sesiones", async () => {
    const p = await person(db, api);
    const shops = [await shopWith(db, { [p.a.id]: "admin" }), await shopWith(db, { [p.a.id]: "operator" })];
    for (const s of shops) expect((await p.b.enter(s)).status).toBe(200);
    expect(await admin.suspend({ email: p.a.email, ...REASON })).toEqual({ userId: p.a.id, tenantsWithoutOwner: [] });
    expect(await states(p.a)).toEqual(SUSPENDED);
    for (const r of [...await Promise.all(shops.map(async (s) => p.b.enter(s))), await p.b.get("session"), await p.b.get("sessions"), await p.b.post("sessions/revoke-others"), await p.b.post("confirm", { password: p.a.password })]) {
      expect([r.status, r.code]).toEqual([401, "not_authenticated"]);
    }
    const copied = p.b.copy();
    await admin.reactivate({ email: p.a.email, ...REASON });
    expect(await states(p.a)).toEqual(ACTIVE);
    expect(await copied.alive()).toBe(401);
    const b = new Browser(api);
    await b.signIn(p.a);
    expect((await b.enter(shops[0] ?? "")).body).toEqual({ role: "admin" }); // conserva rol y estado
  });

  it("al entrar, la misma respuesta que con la contraseña equivocada, también con segundo factor y al frenar", async () => {
    const plain = await createAccount(db);
    const strong = await createAccount(db);
    await withFactor(api, strong);
    for (const a of [plain, strong]) await admin.suspend({ email: a.email, ...REASON });
    const answers: unknown[][] = [];
    const waits: (number | undefined)[][] = [];
    for (const a of [plain, strong, { ...await createAccount(db), password: "equivocada-equivocada" }]) {
      const list: unknown[] = [];
      const wait: (number | undefined)[] = [];
      for (let i = 0; i < 7; i++) {
        const r = await signIn(a);
        const { category, code, message, details } = ErrorResponseSchema.parse(r.body);
        const after = r.headers["retry-after"];
        list.push([r.status, category, code, message, details, r.cookies, after === undefined ? "sin retry-after" : "con retry-after"]);
        wait.push(after === undefined ? undefined : Number(after));
      }
      answers.push(list);
      waits.push(wait);
    }
    expect(answers[0]).toEqual(answers[2]);
    expect(answers[1]).toEqual(answers[2]);
    // Retry-After cuenta los segundos que faltan, redondeados: según lo que tardan las peticiones, uno más o uno menos (D-KIT-075).
    for (const wait of waits.slice(0, 2)) {
      wait.forEach((seconds, i) => {
        const reference = waits[2]?.[i];
        if (seconds !== undefined && reference !== undefined) expect(Math.abs(seconds - reference)).toBeLessThanOrEqual(1);
      });
    }
    expect(answers[0]?.at(0)).toContain("invalid_credentials");
    for (const a of [plain, strong]) expect(await db.admin("select 1 from auth.sessions s join auth.users u on u.id = s.user_id where u.id = $1", [a.id])).toEqual([]);
  });

  it("con la contraseña ya aceptada y el código pendiente, tampoco entra", async () => {
    const a = await createAccount(db);
    const { factor } = await withFactor(api, a);
    const b = new Browser(api);
    expect((await b.signIn(a)).body).toEqual({ status: "second_factor_required" });
    await admin.suspend({ email: a.email, ...REASON });
    expect((await b.post("second-factor", { method: "totp", code: totp(factor.secret) })).status).toBe(401);
    expect(await b.alive()).toBe(401);
  });

  it("restablecer la contraseña o retirar el factor no lo reactiva", async () => {
    const a = await createAccount(db);
    await admin.suspend({ email: a.email, ...REASON });
    const { password } = await admin.resetPassword(a.email);
    await admin.removeSecondFactor(a.email);
    expect((await signIn({ ...a, password })).code).toBe("invalid_credentials");
    expect(await states(a)).toEqual(SUSPENDED);
  });

  it("avisa de los comercios sin dueño disponible, exige un motivo sin correos, y no reactiva a quien está activo", async () => {
    const [one, two] = [await createAccount(db), await createAccount(db)];
    const shared = await shopWith(db, { [one.id]: "owner", [two.id]: "owner" });
    const alone = await shopWith(db, { [one.id]: "owner" });
    expect((await admin.suspend({ email: one.email, ...REASON })).tenantsWithoutOwner).toEqual([alone]);
    expect((await admin.suspend({ email: two.email, ...REASON })).tenantsWithoutOwner).toEqual([shared]);
    const other = await createAccount(db);
    for (const reason of ["", "lo pidió ana@prueba.invalid"]) await expect(admin.suspend({ email: other.email, reason })).rejects.toMatchObject({ code: "invalid_value" });
    await expect(admin.reactivate({ email: other.email, ...REASON })).rejects.toMatchObject({ code: "transition_not_allowed" });
    await expect(admin.suspend({ email: "nadie@prueba.invalid", ...REASON })).rejects.toMatchObject({ code: "account_not_found" });
    expect((await signIn(other)).status).toBe(200);
  });
});

describe("B6-27 iniciar sesión a la vez que se suspende", () => {
  it("ninguna sesión sirve mientras esté suspendido", async () => {
    // La suspensión se reparte entre el comienzo y bastante después de lo que tarda entrar en este equipo.
    const first = await createAccount(db);
    const start = performance.now();
    await Promise.all(Array.from({ length: 4 }, async () => new Browser(api).signIn(first)));
    const step = (performance.now() - start) / 3;
    let entered = 0;
    for (let round = 0; round < 7; round++) {
      const a = await createAccount(db);
      const shop = await shopWith(db, { [a.id]: "admin" });
      const rivals = Array.from({ length: 4 }, () => new Browser(api));
      const [, ...answers] = await Promise.all([
        new Promise((r) => { setTimeout(r, round * step); }).then(async () => admin.suspend({ email: a.email, ...REASON })),
        ...rivals.map(async (b, i) => new Promise((r) => { setTimeout(r, i * 20); }).then(async () => b.signIn(a))),
      ]);
      entered += answers.filter((r) => r.status === 200).length;
      for (const b of rivals) expect([await b.alive(), (await b.enter(shop)).status]).toEqual([401, 401]);
    }
    expect(entered).toBeGreaterThan(0); // si ninguno hubiera entrado, la prueba no probaría nada
  }, 60_000);

  it("el peor caso sin azar: sesión creada después del borrado. No sirve, y desaparece al reactivar", async () => {
    const p = await person(db, api);
    const [row] = await db.admin<{ token: string }>("select token from auth.sessions where user_id = $1", [p.a.id]);
    await admin.suspend({ email: p.a.email, ...REASON });
    await db.admin("insert into auth.sessions (user_id, token, expires_at) values ($1, $2, now() + interval '7 days')", [p.a.id, row?.token]);
    expect(await p.b.copy().alive()).toBe(401);
    await admin.reactivate({ email: p.a.email, ...REASON });
    expect(await p.b.copy().alive()).toBe(401);
    expect(await db.admin("select 1 from auth.sessions where user_id = $1", [p.a.id])).toEqual([]);
  });

  it("suspendido en el comercio pero aún no en la cuenta: la sesión vive y ya no entra en ninguno", async () => {
    const p = await person(db, api);
    const shop = await shopWith(db, { [p.a.id]: "admin" });
    const { operation } = await platform.suspend({ id: randomUUID(), userId: p.a.id, ...REASON });
    expect(await states(p.a)).toEqual({ auth: "active", app: "suspended", pending: 1 });
    expect(await p.b.alive()).toBe(200);
    expect([(await p.b.enter(shop)).code, (await p.b.post("select-tenant", { tenant_id: shop })).code]).toEqual(["not_found", "not_found"]);
    await agePending(db, p.a.id);
    expect(await admin.reconcile(0)).toEqual([{ id: operation.id, action: "user.suspended", result: "completed" }]);
    expect(await states(p.a)).toEqual(SUSPENDED);
    expect(await p.b.alive()).toBe(401);
  });
});

/*
 * C3. Una reactivación (R) y una suspensión (S) de la misma persona, ya suspendida. Cada una tiene tres pasos: `app`, `auth` y `app`.
 * Se prueban los veinte órdenes posibles y, en cada uno, que cualquiera de las dos se corte después de cualquier paso.
 */
type Step = "R1" | "R2" | "R3" | "S1" | "S2" | "S3";
const orders = (r: Step[], s: Step[]): Step[][] => {
  const [a, ...ra] = r;
  const [b, ...sb] = s;
  if (a === undefined) return [s];
  if (b === undefined) return [r];
  return [...orders(ra, s).map((o) => [a, ...o]), ...orders(r, sb).map((o) => [b, ...o])];
};
const CUT = new Error("corte");

/** Deja avanzar un paso cada vez, en el orden indicado. Quien se corta o falla cede los que le quedan. */
class Turns {
  readonly #left: Step[];
  readonly #waiting = new Map<Step, () => void>();
  constructor(order: Step[], readonly cut?: Step) { this.#left = [...order]; }

  async take(step: Step): Promise<void> {
    if (this.#left[0] === step) return;
    await new Promise<void>((resolve) => { this.#waiting.set(step, resolve); });
  }
  /** El paso terminó. Si era el del corte, el proceso muere ahí. */
  done(step: Step): void {
    this.#left.shift();
    this.#next();
    if (this.cut === step) throw CUT;
  }
  leave(actor: "R" | "S"): void {
    for (let i = this.#left.length - 1; i >= 0; i--) if (this.#left[i]?.startsWith(actor) === true) this.#left.splice(i, 1);
    this.#next();
  }
  #next(): void {
    const step = this.#left[0];
    if (step !== undefined) this.#waiting.get(step)?.();
  }
}

/** El cambio en `auth` ocurre entre dos llamadas a estos puertos: se espera el turno antes de volver de la primera. */
function inTurns(turns: Turns): Ports {
  return {
    ...platform,
    async begin(operation) {
      await turns.take("R1");
      await platform.begin(operation);
      turns.done("R1");
      await turns.take("R2");
    },
    async reactivate(input) {
      turns.done("R2");
      await turns.take("R3");
      await platform.reactivate(input);
      turns.done("R3");
    },
    async suspend(input) {
      await turns.take("S1");
      const suspension = await platform.suspend(input);
      turns.done("S1");
      await turns.take("S2");
      return suspension;
    },
    async finish(id, result) {
      turns.done("S2");
      await turns.take("S3");
      await platform.finish(id, result);
      turns.done("S3");
    },
  };
}

describe("C3 reactivar y suspender, en todos los órdenes y con cortes", () => {
  const all = orders(["R1", "R2", "R3"], ["S1", "S2", "S3"]);

  it("una reactivación anterior nunca anula una suspensión posterior, y ambas bases coinciden", async () => {
    expect(all).toHaveLength(20);
    let reactivated = 0;
    for (const order of all) {
      // En el modo rápido (O7), los veinte órdenes sin corte y con corte tras R1; en `test:db`, `pnpm defects` y los cierres, los cinco.
      for (const cut of QUICK ? ([undefined, "R1"] as const) : ([undefined, "R1", "R2", "S1", "S2"] as const)) {
        const name = `${order.join(" ")}${cut ? `, corte tras ${cut}` : ""}`;
        const a = await createAccount(db);
        await admin.suspend({ email: a.email, ...REASON });
        const turns = new Turns(order, cut);
        const actor = adminWith(inTurns(turns));
        const results = await Promise.allSettled([
          actor.reactivate({ email: a.email, ...REASON }).finally(() => { turns.leave("R"); }), actor.suspend({ email: a.email, ...REASON }).finally(() => { turns.leave("S"); }),
        ]);
        // Antes de reconciliar, en ningún caso puede operar sin que la reactivación haya terminado.
        const middle = await states(a);
        if (results[0].status === "rejected") expect(middle.app, name).toBe("suspended");
        await agePending(db, a.id);
        await admin.reconcile(0);
        const final = await states(a);
        // Activa solo si la reactivación empezó con la suspensión ya terminada, y terminó.
        const after = order.join("") === "S1S2S3R1R2R3" && cut !== "R1" && cut !== "R2" && cut !== "S1" && cut !== "S2";
        if (after) reactivated++;
        expect(final, name).toEqual(after ? ACTIVE : SUSPENDED);
        // Desde cualquier desenlace se puede reactivar con normalidad.
        if (!after) {
          await admin.reactivate({ email: a.email, ...REASON });
          expect(await states(a), name).toEqual(ACTIVE);
        }
        open.splice(open.indexOf(actor), 1);
        await actor.close();
      }
    }
    expect(reactivated).toBe(1);
  }, 180_000);

  it("el cambio de la reactivación sigue abierto cuando llega la suspensión: espera, y queda suspendido", async () => {
    const a = await createAccount(db);
    await admin.suspend({ email: a.email, ...REASON });
    const lock = await db.pool("postgres").connect();
    await lock.query("begin");
    await lock.query("select 1 from auth.users where id = $1 for update", [a.id]);
    const waiting = async () => (await db.admin("select 1 from pg_stat_activity where datname = current_database() and usename = 'saas_auth' and wait_event_type = 'Lock'")).length;
    const reactivation = Promise.allSettled([admin.reactivate({ email: a.email, ...REASON })]);
    await expect.poll(waiting).toBe(1); // ocupó su sitio y espera al usuario
    const suspension = adminWith(platform).suspend({ email: a.email, ...REASON });
    await expect.poll(waiting).toBe(2);
    await lock.query("commit");
    lock.release();
    await suspension;
    expect((await reactivation)[0]).toMatchObject({ status: "rejected", reason: { code: "operation_not_allowed" } });
    expect(await states(a)).toEqual(SUSPENDED);
  });

  it("repetir un paso ya terminado no cambia nada", async () => {
    const a = await createAccount(db);
    const before: Person = { a, b: new Browser(api) };
    const { operation } = await platform.suspend({ id: randomUUID(), userId: a.id, ...REASON });
    // Un proceso lento: otro terminó su suspensión y después se reactivó a la persona.
    const finished = Promise.withResolvers<undefined>();
    const late = adminWith({
      ...platform, pending: async () => Promise.resolve([operation]),
      finish: async (id, result) => { await platform.finish(id, result); finished.resolve(undefined); },
    });
    await agePending(db, a.id);
    await admin.reconcile(0);
    await admin.reactivate({ email: a.email, ...REASON });
    expect((await before.b.signIn(a)).status).toBe(200);
    await late.reconcile(0);
    await finished.promise;
    expect(await states(a)).toEqual(ACTIVE);
    expect(await before.b.alive()).toBe(200); // ni se vuelve a suspender ni se cierran sus sesiones
  });
});

describe("cada operación de estado queda en la auditoría", () => {
  it("con intención, resultado y motivo, sin correo", async () => {
    const a = await createAccount(db);
    const other = accountsOf(db);
    await other.suspend({ email: a.email, reason: "Abuso confirmado" });
    await other.reactivate({ email: a.email, reason: "Revisado" });
    await other.close();
    const rows = await db.admin<{ action: string; result: string; reason: string | null; line: string }>(
      "select action, result, reason, to_json(l)::text line from app.audit_logs l where object_id = $1 order by number", [a.id]);
    expect(rows.map((r) => [r.action, r.result])).toEqual([
      ["account.created", "started"], ["account.created", "completed"], ["user.suspended", "started"], ["user.suspended", "completed"], ["user.reactivated", "started"], ["user.reactivated", "completed"],
    ]);
    expect(rows.map((r) => r.reason)).toContain("Abuso confirmado");
    for (const { line } of rows) expect(line).not.toContain("@");
  });
});
