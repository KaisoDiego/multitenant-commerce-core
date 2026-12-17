import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { genesisHash, hashFields, microseconds, recordHash } from "../src/audit-format.js";
import { auditProblems, type AuditReport, verifyAudit } from "../src/audit-verify.js";
import { type CheckpointStore, folderStore, publishCheckpoint, type PublishResult } from "../src/checkpoints.js";
import { addUser, createProduct, type TestDatabase } from "./support/database.js";
import { alone, asMember, at, calls, createShop, deadlocks, newDeadlocks, enter, newToken, outcome, run } from "./support/shop.js";

let db: TestDatabase;
let directory: string;
beforeEach(async () => {
  db = await createProduct();
  directory = mkdtempSync(join(tmpdir(), "saas-checkpoints-"));
});
afterEach(async () => {
  await db.close();
  await rm(directory, { recursive: true, force: true });
});

const withClient = async <T>(role: "postgres" | "saas_platform", work: (c: Client) => Promise<T>): Promise<T> => {
  const c = new Client({ connectionString: db.url(role) });
  c.on("error", () => undefined);
  await c.connect();
  try {
    return await work(c);
  } finally {
    await c.end().catch(() => undefined);
  }
};
const verify = async (): Promise<AuditReport> => withClient("postgres", async (c) => verifyAudit(c, folderStore(directory)));
const publish = async (store: CheckpointStore = folderStore(directory)): Promise<PublishResult> => withClient("saas_platform", async (c) => publishCheckpoint(c, store));
interface Automatic extends Record<string, unknown> { chain_id: string; last_number: string | null; in_doubt: boolean | null; problem_number: string | null; problem: string | null }
const automatic = async (full = true): Promise<Automatic[]> => (await db.shared("saas_platform").query<Automatic>("select * from guard.verify_chains($1)", [full])).rows;
const chainOf = async (tenant: string | null): Promise<string> =>
  (await db.admin<{ id: string }>("select id from app.audit_chains where tenant_id is not distinct from $1", [tenant]))[0]?.id ?? "";
/** Como el administrador de PostgreSQL, que sí puede desactivar los disparadores. */
const tamper = async (text: string, values: unknown[] = []) => {
  await withClient("postgres", async (c) => {
    await c.query("set session_replication_role = replica");
    await c.query(text, values);
  });
};

/** Comercio con cinco registros: cadena creada y cuatro cambios. */
async function shopWithRecords(changes = 4): Promise<{ tenant: string; owner: string; chain: string }> {
  const shop = await createShop(db);
  const owner = at(shop.members, 0).user;
  for (let n = 1; n <= changes; n++) await asMember(db, owner, shop.id, calls.update(owner, `Nombre ${String(n)}`, n));
  return { tenant: shop.id, owner, chain: await chainOf(shop.id) };
}

/** Ambas verificaciones señalan lo mismo, la cadena queda en duda y no se publica nada. */
async function detected(chain: string, number: number, kind: string): Promise<void> {
  const snapshot = async () => db.admin("select * from app.audit_logs order by chain_id, number, id");
  const before = await snapshot();
  const report = await verify();
  expect(report.chains.filter((c) => c.problem)).toEqual([{ chainId: chain, verified: kind === "head_mismatch" ? number : number - 1, confirmed: expect.any(Number) as unknown, problem: { number, kind } }]);
  const rows = (await automatic()).filter((r) => r.problem !== null);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ chain_id: chain, problem_number: String(number), problem: kind });
  // C5: la marca sobrevive y se ve desde otra conexión.
  if (kind !== "missing_chain") expect(await db.admin("select in_doubt from app.audit_chains where id = $1", [chain])).toEqual([{ in_doubt: true }]);
  if (kind !== "missing_chain") expect(await publish()).toMatchObject({ status: "stopped", reason: "chain_problem" });
  expect(await snapshot()).toEqual(before); // nadie corrige nada
}

const record = async (tenant: string, owner: string, version: number) => asMember(db, owner, tenant, calls.update(owner, `N${String(version)}`, version));

/** Reescribe la cadena desde `from`, con huellas correctas, como haría quien controle PostgreSQL. */
const rewrite = async (chain: string, from: number) => {
  await tamper(`do $do$
    declare r app.audit_logs; h bytea;
    begin
      select previous_hash into h from app.audit_logs where chain_id = '${chain}' and number = ${String(from)};
      for r in select * from app.audit_logs where chain_id = '${chain}' and number >= ${String(from)} order by number loop
        r.previous_hash := h; r.reason := gen_random_uuid()::text; r.hash := guard.audit_hash(r); h := r.hash;
        update app.audit_logs set previous_hash = r.previous_hash, reason = r.reason, hash = r.hash where chain_id = r.chain_id and number = r.number;
      end loop;
      update app.audit_chains set last_hash = h where id = '${chain}';
    end $do$`);
};

const cut = async (chain: string, last: number) => {
  await tamper("delete from app.audit_logs where chain_id = $1 and number > $2", [chain, last]);
  await tamper("update app.audit_chains c set last_number = $2, last_hash = (select hash from app.audit_logs where chain_id = $1 and number = $2) where id = $1", [chain, last]);
};

const failing = (over: Partial<CheckpointStore>): CheckpointStore => ({ ...folderStore(directory), ...over });
const down = async (): Promise<never> => Promise.reject(new Error("sin conexión"));

describe("B6-16 y B6-17 el registro", () => {
  it("cada acción deja quién, qué, sobre qué y en qué petición", async () => {
    const { tenant, owner, chain } = await shopWithRecords(1);
    const rows = await db.admin("select number::int, actor_type, actor_id, action, object_type, object_id, result, request_id is not null request, operation_id is not null operation from app.audit_logs where tenant_id = $1 order by number", [tenant]);
    expect(rows).toEqual([
      { number: 1, actor_type: "system", actor_id: null, action: "chain.created", object_type: "audit_chain", object_id: chain, result: "ok", request: true, operation: false },
      { number: 2, actor_type: "user", actor_id: owner, action: "tenant.updated", object_type: "tenant", object_id: tenant, result: "ok", request: true, operation: true },
    ]);
    // La creación de la cadena consta también en la de plataforma.
    expect(await db.admin("select number::int, action, object_id, context from app.audit_logs where tenant_id is null order by number")).toMatchObject([
      { number: 1, action: "chain.created" }, { number: 2, action: "tenant.chain_created", object_id: chain, context: JSON.stringify({ tenant_id: tenant }).replace(":", ": ") },
    ]);
  });

  it("si el registro falla, el cambio se revierte", async () => {
    const shop = await createShop(db, ["owner", "operator"]);
    const [owner, m] = [at(shop.members, 0).user, at(shop.members, 1)];
    const guest = await addUser(db);
    const token = newToken();
    await asMember(db, owner, shop.id, calls.invite(owner, "a@prueba.invalid", "admin", token));
    const state = async () => db.admin("select (select jsonb_agg(t) from app.tenants t) t, (select jsonb_agg(m order by m.id) from app.memberships m) m, (select jsonb_agg(i) from app.invitations i) i, (select jsonb_agg(s) from app.user_states s where s.status = 'suspended') s, (select jsonb_agg(o) from app.account_operations o) o, (select jsonb_agg(c order by c.id) from app.audit_chains c) c");
    const before = await state();
    await db.admin("create function public.fail() returns trigger language plpgsql as 'begin raise exception ''sin registro'' using errcode = ''ZZ001''; end'; create trigger fail before insert on app.audit_logs for each row execute function public.fail()");
    for (const call of [calls.update(owner, "x"), calls.change(owner, m.id, { role: "admin" }), calls.invite(owner, "b@prueba.invalid", "admin", newToken())]) {
      expect(await outcome(asMember(db, owner, shop.id, call))).toBe("ZZ001");
    }
    expect(await outcome(alone(db, calls.accept(token, guest, "a@prueba.invalid")))).toBe("ZZ001");
    expect(await outcome(alone(db, calls.beginInvited(token, "a@prueba.invalid")))).toBe("ZZ001");
    expect(await outcome(alone(db, calls.begin(randomUUID(), "account.password_changed", owner, owner)))).toBe("ZZ001");
    expect(await outcome(alone(db, calls.setState(randomUUID(), owner, "suspended"), "saas_platform"))).toBe("ZZ001");
    expect(await state()).toEqual(before);
  });

  it("nadie lo modifica, borra ni vacía: ni los roles de ejecución ni el dueño de las tablas", async () => {
    await shopWithRecords(1);
    const before = await db.admin("select * from app.audit_logs order by chain_id, number");
    const attempts = ["update app.audit_logs set action = 'user.suspended'", "delete from app.audit_logs", "truncate app.audit_logs", "truncate app.tenants cascade"];
    for (const role of ["saas_app", "saas_worker", "saas_platform", "saas_auth"] as const) {
      for (const text of attempts) expect(await outcome(db.shared(role).query(text)), `${role}: ${text}`).toBe("42501");
    }
    for (const role of ["saas_owner", "saas_guard", "postgres"]) {
      for (const text of attempts) {
        const code = await withClient("postgres", async (c) => {
          await c.query(`set role ${role}`);
          return outcome(c.query(text));
        });
        // guard ni siquiera tiene permiso; al dueño y al administrador los detiene el disparador.
        expect(code, `${role}: ${text}`).toBe(role === "saas_guard" ? "42501" : "GD012");
      }
    }
    expect(await db.admin("select * from app.audit_logs order by chain_id, number")).toEqual(before);
  });
});

describe("B6-32 la misma huella en PostgreSQL y en Node", () => {
  it.each<[string, (string | null)[]]>([
    ["vacío", [""]], ["nulo", [null]], ["acentos y emojis", ["ñandú café", "🧾"]], ["separadores dentro del texto", ["1:a,", ":", ",", "-,"]],
    ["nulo y vacío juntos", [null, "", null]], ["límites distintos", ["ab", "c"]], ["saltos de línea y comillas", ["a\nb\t\"'\\"]],
  ])("%s", async (_, fields) => {
    const [row] = await db.admin<{ h: string }>("select encode(guard.hash_fields(variadic $1::text[]), 'hex') h", [fields]);
    expect(row?.h).toBe(hashFields(fields));
  });

  it("valores fijos: un cambio del formato no pasa inadvertido", () => {
    expect(hashFields([null])).not.toBe(hashFields([""]));
    expect(hashFields(["ab", "c"])).not.toBe(hashFields(["a", "bc"]));
    // Calculados aparte: sha256("3:abc,0:,-,7:ñandú,") con la longitud en bytes, y el génesis del identificador cero.
    expect(hashFields(["abc", "", null, "ñandú"])).toBe("ee9923a735e60509e70a370845e9b734c0a3c735ebc217f935bf84c2ba6418a1");
    expect(genesisHash("00000000-0000-0000-0000-000000000000")).toBe("bf695de942ac8a477c0057537c2ff4433e63b35f3089da5e3599c14c7157fc1e");
    expect(microseconds("1970-01-01T00:00:01.000002")).toBe("1000002");
    expect(microseconds("2026-12-12T10:20:30.123456")).toBe("1797070830123456");
  });

  it("registros reales, con todos los campos, nulos y microsegundos", async () => {
    const { tenant } = await shopWithRecords(2);
    const user = await addUser(db);
    await alone(db, calls.setState(randomUUID(), user, "suspended", null, "Señal: abuso, ñ 🧾"), "saas_platform");
    await tamper("update app.audit_logs set occurred_at = '2026-02-28 23:59:59.000001-03' where tenant_id = $1 and number = 2", [tenant]);
    const rows = await withClient("postgres", async (c) => (await c.query<Parameters<typeof recordHash>[0] & { expected: string }>(`
      select l.version, l.chain_id, l.number::text, encode(l.previous_hash, 'hex') previous_hash, l.id, l.tenant_id, l.actor_type, l.actor_id, l.action, l.object_type, l.object_id, l.result,
             to_char(l.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') occurred_at, l.operation_id, l.request_id, l.reason, l.context, '' as hash, encode(guard.audit_hash(l), 'hex') expected
        from app.audit_logs l`)).rows);
    expect(rows.length).toBeGreaterThanOrEqual(6);
    for (const r of rows) expect(recordHash(r)).toBe(r.expected);
  });
});

describe("B6-28 escrituras simultáneas", () => {
  it("50 en una cadena, una parte revertida, y otras en varias cadenas: sin huecos, sin bloqueos mutuos", async () => {
    const before = await deadlocks(db);
    const shops = await Promise.all(Array.from({ length: 5 }, async () => createShop(db)));
    const main = at(shops, 0);
    const owner = at(main.members, 0).user;
    const invite = async (tenant: string, user: string, revert: boolean) => {
      const c = await db.shared("saas_app").connect();
      await enter(c, user, tenant);
      await run(c, calls.invite(user, `${randomUUID()}@prueba.invalid`, "operator", newToken()));
      await c.query(revert ? "rollback" : "commit");
      c.release();
    };
    await Promise.all([
      ...Array.from({ length: 50 }, async (_, i) => invite(main.id, owner, i % 5 === 0)),
      ...shops.slice(1).flatMap((s) => Array.from({ length: 5 }, async () => invite(s.id, at(s.members, 0).user, false))),
      ...shops.flatMap((s) => Array.from({ length: 3 }, async () => alone(db, calls.deny(at(s.members, 0).user, randomUUID())))),
    ]);
    const [row] = await db.admin<{ n: number; last: number }>("select count(*)::int n, max(number)::int last from app.audit_logs where tenant_id = $1", [main.id]);
    expect(row).toEqual({ n: 41, last: 41 });
    expect(auditProblems(await verify())).toEqual([]);
    expect((await automatic()).filter((r) => r.problem !== null)).toEqual([]);
    expect(await newDeadlocks(db, before)).toBe(0);
  });
});

describe("B6-18 y B6-43 alteraciones hechas por el administrador", () => {
  const other = "'11111111-1111-4111-8111-111111111111'";
  it.each([
    ["version", "'SAAS-AUDIT-V2'"], ["id", other], ["tenant_id", "null"], ["occurred_at", "occurred_at + interval '1 microsecond'"], ["actor_type", "'system'"], ["actor_id", other],
    ["action", "'member.changed'"], ["object_type", "'membership'"], ["object_id", other], ["result", "'failed'"], ["operation_id", "null"], ["request_id", "null"], ["reason", "''"],
    ["context", "context || ' '"], ["hash", "sha256('x')"],
  ])("cambiar %s", async (column, value) => {
    const { chain } = await shopWithRecords();
    await db.admin("alter table app.audit_logs drop constraint audit_logs_version_check; alter table app.audit_logs drop constraint audit_logs_check");
    await tamper(`update app.audit_logs set ${column} = ${value} where chain_id = $1 and number = 3`, [chain]);
    await detected(chain, 3, "altered_record");
  });

  it.each([
    ["la huella anterior", "update app.audit_logs set previous_hash = sha256('x') where chain_id = $1 and number = 3", 3, "broken_link"],
    ["el número", "update app.audit_logs set number = 9 where chain_id = $1 and number = 3", 3, "missing_record"],
    ["borrar en medio", "delete from app.audit_logs where chain_id = $1 and number = 3", 3, "missing_record"],
    ["borrar el primero", "delete from app.audit_logs where chain_id = $1 and number = 1", 1, "missing_record"],
    ["borrar el final", "delete from app.audit_logs where chain_id = $1 and number >= 4", 4, "missing_record"],
    ["cambiar el génesis", "update app.audit_logs set previous_hash = sha256('x') where chain_id = $1 and number = 1", 1, "broken_link"],
    ["cambiar la última huella guardada", "update app.audit_chains set last_hash = sha256('x') where id = $1", 5, "head_mismatch"],
    ["insertar al final", "insert into app.audit_logs select version, chain_id, 6, hash, gen_random_uuid(), tenant_id, occurred_at, actor_type, actor_id, action, object_type, object_id, result, gen_random_uuid(), request_id, reason, context, hash from app.audit_logs where chain_id = $1 and number = 5", 6, "altered_record"],
    ["reordenar", "update app.audit_logs set number = -number where chain_id = $1 and number in (3, 4)", 3, "broken_link"],
  ])("%s", async (_, text, number, kind) => {
    const { chain } = await shopWithRecords();
    await db.admin("alter table app.audit_logs drop constraint audit_logs_number_check");
    await tamper(text, [chain]);
    if (text.includes("-number")) await tamper("update app.audit_logs set number = case number when -3 then 4 else 3 end where chain_id = $1 and number < 0", [chain]);
    await detected(chain, number, kind);
  });

  it("insertar un número repetido", async () => {
    const { chain } = await shopWithRecords();
    await db.admin("alter table app.audit_logs drop constraint audit_logs_pkey cascade");
    await tamper(`insert into app.audit_logs select version, chain_id, number, previous_hash, 'ffffffff-ffff-4fff-bfff-ffffffffffff', tenant_id, occurred_at, actor_type, actor_id, action, object_type, object_id,
      result, gen_random_uuid(), request_id, reason, context, hash from app.audit_logs where chain_id = $1 and number = 3`, [chain]);
    const report = await verify();
    expect(report.chains.find((c) => c.chainId === chain)?.problem?.number).toBeLessThanOrEqual(4);
    expect((await automatic()).find((r) => r.chain_id === chain)?.problem).not.toBeNull();
  });

  it("borrar entera la cadena de un comercio", async () => {
    const { chain } = await shopWithRecords();
    await shopWithRecords(1);
    await tamper("with l as (delete from app.audit_logs where chain_id = $1) delete from app.audit_chains where id = $1", [chain]);
    await detected(chain, 1, "missing_chain");
  });

  it("la verificación automática no entrega registros, y una cadena en duda sigue creciendo", async () => {
    const { tenant, owner, chain } = await shopWithRecords();
    await tamper("update app.audit_logs set reason = 'x' where chain_id = $1 and number = 3", [chain]);
    const rows = await automatic();
    expect(Object.keys(rows[0] ?? {})).toEqual(["chain_id", "last_number", "last_hash", "in_doubt", "problem_number", "problem"]);
    expect(await asMember(db, owner, tenant, calls.update(owner, "Sigue", 5))).toBe(6);
    expect(await outcome(db.shared("saas_platform").query("update app.audit_chains set in_doubt = false"))).toBe("42501");
  });
});

describe("B6-33 a B6-35 checkpoints", () => {
  it("publica todas las cadenas, encadenados, y deja constancia de lo aún no confirmado fuera", async () => {
    const { tenant, owner, chain } = await shopWithRecords();
    expect(await publish()).toEqual({ status: "confirmed", number: 1 });
    expect(await publish()).toEqual({ status: "confirmed", number: 2 }); // también sin eventos nuevos
    await record(tenant, owner, 5);
    const report = await verify();
    expect(auditProblems(report)).toEqual([]);
    expect(report.chains.find((c) => c.chainId === chain)).toEqual({ chainId: chain, verified: 6, confirmed: 5 });
    const content: unknown = JSON.parse(await folderStore(directory).read(2) ?? "");
    const id = expect.any(String) as unknown;
    expect(content).toEqual({
      version: "SAAS-CHECKPOINT-V1", number: 2, previous: expect.stringMatching(/^[\da-f]{64}$/) as unknown, created_at: expect.stringMatching(/^\d{16}$/) as unknown,
      chains: [{ id, number: expect.any(Number) as unknown, hash: id }, { id, number: expect.any(Number) as unknown, hash: id }],
    });
  });

  it("B6-33 recalcular la cadena entera o recortarla: se detecta solo si ya estaba confirmado fuera", async () => {
    const { chain } = await shopWithRecords();
    await rewrite(chain, 2);
    await cut(chain, 4);
    const unseen = await verify();
    expect(auditProblems(unseen)).toEqual([]); // límite conocido: aún no había nada fuera
    expect(unseen.chains.find((c) => c.chainId === chain)).toEqual({ chainId: chain, verified: 4, confirmed: 0 });

    expect(await publish()).toEqual({ status: "confirmed", number: 1 });
    await rewrite(chain, 2);
    expect((await verify()).chains.find((c) => c.chainId === chain)?.problem).toEqual({ number: 4, kind: "checkpoint_mismatch" });
    // B6-35: no se publica otro que la dé por buena.
    expect(await publish()).toMatchObject({ status: "stopped", reason: "chain_problem" });
    expect(await folderStore(directory).list()).toEqual([1]);
  });

  it("B6-33 recortar lo ya confirmado fuera", async () => {
    const { chain } = await shopWithRecords();
    await publish();
    await cut(chain, 3);
    expect((await verify()).chains.find((c) => c.chainId === chain)?.problem).toEqual({ number: 4, kind: "missing_record" });
    expect(await publish()).toMatchObject({ status: "stopped", reason: "chain_problem" });
  });

  it("B6-34 se recupera solo: caída tras preparar, destino caído y respuesta perdida", async () => {
    const { tenant, owner } = await shopWithRecords();
    await withClient("saas_platform", async (c) => c.query("select * from guard.prepare_checkpoint()")); // cae justo después
    const [prepared] = await db.admin<{ content: string }>("select content from app.audit_checkpoints");
    await record(tenant, owner, 5); // aunque haya registros nuevos, se envía lo mismo
    await expect(publish(failing({ list: down }))).rejects.toThrow("sin conexión");
    await expect(publish(failing({ create: down }))).rejects.toThrow("sin conexión");
    const real = folderStore(directory);
    await expect(publish(failing({ create: async (n, content) => { await real.create(n, content); await down(); } }))).rejects.toThrow("sin conexión");
    expect(await db.admin("select status from app.audit_checkpoints")).toEqual([{ status: "prepared" }]);
    expect(await publish()).toEqual({ status: "confirmed", number: 1 });
    expect(await real.read(1)).toBe(prepared?.content);
    expect(auditProblems(await verify())).toEqual([]);
  });

  it("una respuesta correcta sin el objeto guardado, o con otro contenido, no confirma", async () => {
    await shopWithRecords();
    await expect(publish(failing({ create: async () => Promise.resolve() }))).rejects.toThrow("no devolvió");
    expect(await publish(failing({ create: async () => Promise.resolve(), read: async () => Promise.resolve("{}") }))).toEqual({ status: "stopped", reason: "external_differs", details: ["1"] });
    expect(await db.admin("select status from app.audit_checkpoints")).toEqual([{ status: "prepared" }]);
    expect(await outcome(db.shared("saas_platform").query("select guard.confirm_checkpoint(1, 'otra')"))).toBe("GD007");
  });

  it("B6-34 alerta y se detiene: contenido distinto, número ausente y base restaurada", async () => {
    await shopWithRecords();
    const store = folderStore(directory);
    await store.create(1, "{\"otro\":true}");
    expect(await publish()).toEqual({ status: "stopped", reason: "external_differs", details: ["1"] });
    expect(await store.read(1)).toBe("{\"otro\":true}"); // nunca se sobrescribe
    await rm(join(directory, "0000000001.json"));
    for (let n = 1; n <= 3; n++) expect(await publish()).toEqual({ status: "confirmed", number: n });

    const second = await readFile(join(directory, "0000000002.json"), "utf8");
    await rm(join(directory, "0000000002.json"));
    expect(await publish()).toEqual({ status: "stopped", reason: "external_missing", details: ["2"] });
    expect(auditProblems(await verify())).toEqual([expect.stringContaining("checkpoint 2: falta") as unknown]);
    await writeFile(join(directory, "0000000002.json"), second.replace("V1", "V9"));
    expect(auditProblems(await verify())).toContain("checkpoint 2: distinto del que consta en la base");
    await writeFile(join(directory, "0000000002.json"), second);
    expect(await publish()).toEqual({ status: "confirmed", number: 4 });

    await tamper("delete from app.audit_checkpoints where number >= 2"); // como una copia antigua restaurada
    expect(auditProblems(await verify()).join()).toContain("va por delante de la base: 2, 3, 4");
    expect(await publish()).toMatchObject({ status: "stopped", reason: "external_ahead" });
  });

  it("dos publicadores a la vez: nunca dos contenidos para un número", async () => {
    await shopWithRecords();
    const results = await Promise.all(Array.from({ length: 6 }, async () => publish().catch(() => undefined)));
    expect(results.filter((r) => r?.status === "stopped")).toEqual([]);
    const rows = await db.admin<{ n: string }>("select number::text n from app.audit_checkpoints order by number");
    expect(rows.map((r) => Number(r.n))).toEqual(rows.map((_, i) => i + 1));
    expect(auditProblems(await verify())).toEqual([]);
  });
});

describe("A-01 la cadena de un registro es la de su comercio", () => {
  it("con los disparadores desactivados, un registro de A no puede pasar a la cadena de B", async () => {
    const [a, b] = [await shopWithRecords(1), await shopWithRecords(1)];
    const result = await withClient("postgres", async (c) => {
      await c.query("begin");
      try {
        // Solo los disparadores de usuario: las foráneas siguen activas, al contrario que con session_replication_role.
        await c.query("alter table app.audit_logs disable trigger user");
        return await c.query("update app.audit_logs set chain_id = $1, number = 999999 where tenant_id = $2 and number = 2", [b.chain, a.tenant])
          .then(() => "aceptado", (e: unknown) => (e instanceof Error && "code" in e && "constraint" in e ? `${String(e.code)} ${String(e.constraint)}` : "error"));
      } finally {
        await c.query("rollback");
      }
    });
    expect(result).toBe("23503 audit_logs_chain_tenant_fkey");
  });
});
