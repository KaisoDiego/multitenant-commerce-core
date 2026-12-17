/**
 * `pnpm defects`: introduce cada defecto aplicable de uno en uno y comprueba que la prueba esperada lo detecta
 * (diseño F1-B9 §3.1). Fuera de `pnpm check`.
 *
 * Aislamiento: solo usa contenedores de pruebas propios y desechables (saas-test-<corrida>-…, puertos libres) y sus
 * bases. Los arranca una vez y los reutiliza entre casos (D-KIT-073); tras cada caso borra las bases sobrantes y
 * compara el estado global de cada uno, y si cambió lo sustituye. Los casos que cambian archivos de db/ usan
 * contenedores nuevos, como db/test/support/servers.ts. Los archivos que modifica se anotan antes en
 * .defects/journal.json y se restauran después de cada caso, también si se interrumpe.
 *
 *   pnpm defects --check          comprueba clases y anclajes contra el código actual, sin ejecutar pruebas
 *   pnpm defects --list           lista los casos y su clase
 *   pnpm defects [--only=a,b]     corrida base sin defectos y después cada caso aplicable
 *                                 Sin --only, la corrida base de db ejecuta todo test:db y es la tercera pasada del
 *                                 cierre (D-KIT-083); su informe queda en .defects/<fecha>/baseline-db.json.
 *   pnpm defects --changed=<ref>  solo los casos relacionados con lo cambiado desde <ref> (cierre de bloque, N2,
 *                                 D-KIT-087; ver defects/changed.ts). Con --check, solo muestra la selección.
 *   pnpm defects --workers=N      reparte los casos entre N trabajadores (D-KIT-100). La corrida base se ejecuta una
 *                                 vez aquí; cada trabajador usa una copia `git worktree` del commit en curso, con sus
 *                                 propios contenedores (defects/workers.ts). Exige que no haya cambios sin confirmar
 *                                 en el código. Se combina con --only y --changed.
 *   pnpm defects --restore        restaura los archivos de una corrida interrumpida
 *   pnpm defects --discover=a,b   introduce esos casos y muestra la primera prueba que falla, sin corrida base.
 *                                 Solo para elegir la prueba esperada de un caso cuyo registro no la guardó.
 */
import { type ChildProcess, spawn, spawnSync, execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { connect } from "node:net";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { stripVTControlCharacters } from "node:util";
import { z } from "zod";
import { credentials, ISOLATED, isolatedName, RUN_PREFIX_ENV, type Server, type Servers, SERVERS_ENV, sharedName, startContainer } from "../db/test/support/containers.ts";
import { cases } from "./cases/index.ts";
import { type ChangeSet, definition, reasons } from "./changed.ts";
import { onInterrupt } from "./interrupt.ts";
import type { Change, DefectCase, Expected } from "./model.ts";
import { family, leftovers, partition, poolRunId, type ReferenceByRole } from "./workers.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OUT = join(ROOT, ".defects");
const JOURNAL = join(OUT, "journal.json");
/** Contenedores de las pruebas: los de cada corrida (servers.ts) y el de `pnpm test:audit` (saas-test-pg18). */
const TEST_CONTAINER = /^saas-test-/;
const RUN_TIMEOUT_MS = 20 * 60_000;

const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const write = (path: string, content: string) => { writeFileSync(join(ROOT, path), content, "utf8"); };
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const occurrences = (text: string, part: string) => text.split(part).length - 1;

class AnchorError extends Error {}

// ───────────────────────── Plan de cada caso: lo que cambia, sin tocar nada ─────────────────────────

interface Plan {
  readonly sql: string;
  /** Contenido modificado de cada archivo. */
  readonly files: ReadonlyMap<string, string>;
}

function applyEdits(text: string, edits: readonly (readonly [string, string])[], where: string): string {
  let result = text;
  for (const [before, after] of edits) {
    const n = occurrences(result, before);
    if (n !== 1) throw new AnchorError(`${where}: el anclaje aparece ${String(n)} veces: ${JSON.stringify(before.slice(0, 90))}`);
    result = result.replace(before, () => after);
  }
  return result;
}


function functionSql(change: Extract<Change, { kind: "function" }>): string {
  const text = read(change.file);
  const found = [...text.matchAll(definition(change.schema, change.name))];
  if (found.length !== 1) throw new AnchorError(`${change.file}: ${change.schema}.${change.name} se define ${String(found.length)} veces`);
  if (change.file.startsWith("db/migrations/")) {
    // Una migración posterior que la redefine haría que el caso sustituyera una versión que ya no está en uso.
    const later = readdirSync(join(ROOT, "db/migrations")).filter((f) => `db/migrations/${f}` > change.file && f.endsWith(".sql"));
    for (const f of later) {
      if (definition(change.schema, change.name).test(read(`db/migrations/${f}`))) throw new AnchorError(`${change.schema}.${change.name} se redefine en ${f}`);
    }
  }
  const start = found[0]?.index ?? 0;
  const end = text.indexOf("$$;", start);
  if (end === -1) throw new AnchorError(`${change.file}: ${change.schema}.${change.name} sin cierre $$;`);
  const body = applyEdits(text.slice(start, end + 2), change.edits, `${change.file} ${change.name}`);
  const signature = body.slice(body.indexOf("FUNCTION ") + "FUNCTION ".length);
  return `set role ${change.owner}; create or replace function ${signature}; reset role`;
}

function plan(c: DefectCase): Plan {
  const statements: string[] = [];
  const files = new Map<string, string>();
  for (const change of c.changes) {
    switch (change.kind) {
      case "sql": {
        statements.push(change.sql);
        break;
      }
      case "function": {
        statements.push(functionSql(change));
        break;
      }
      case "file": {
        if (!existsSync(join(ROOT, change.file))) throw new AnchorError(`${change.file} no existe`);
        files.set(change.file, applyEdits(files.get(change.file) ?? read(change.file), change.edits, change.file));
        break;
      }
    }
  }
  return { sql: statements.join(";\n"), files };
}

// ───────────────────────── Comprobación estática de clases y anclajes ─────────────────────────

const changesKey = (c: DefectCase) => JSON.stringify(c.changes);

function validate(all: readonly DefectCase[]): string[] {
  const problems: string[] = [];
  const byId = new Map<string, DefectCase>();
  for (const c of all) {
    if (byId.has(c.id)) problems.push(`${c.id}: identificador repetido`);
    byId.set(c.id, c);
    for (const t of c.tests) if (!existsSync(join(ROOT, t))) problems.push(`${c.id}: no existe la prueba ${t}`);
  }
  const applicableKeys = new Map<string, string>();
  for (const c of all) {
    const s = c.status;
    const anchored = (() => { try { plan(c); return undefined; } catch (error) { return error instanceof AnchorError ? error.message : String(error); } })();
    switch (s.class) {
      case "applicable": {
        if (anchored !== undefined) problems.push(`${c.id}: ${anchored}`);
        if ("test" in s.expected ? s.expected.test === "" : s.expected.setupError === "") problems.push(`${c.id}: sin resultado esperado`);
        if (c.changes.length === 0) problems.push(`${c.id}: aplicable sin cambios`);
        const same = applicableKeys.get(changesKey(c));
        if (same !== undefined) problems.push(`${c.id}: mismos cambios que ${same}; debe ser duplicado`);
        applicableKeys.set(changesKey(c), c.id);
        break;
      }
      case "obsolete": {
        if (anchored === undefined) problems.push(`${c.id}: clasificado obsoleto, pero su anclaje sigue existiendo`);
        if (s.reason === "" || s.ref === "") problems.push(`${c.id}: obsoleto sin motivo o sin el cambio que lo dejó sin objeto`);
        break;
      }
      case "duplicate": {
        const target = all.find((x) => x.id === s.of);
        if (target?.status.class !== "applicable") problems.push(`${c.id}: duplicado de ${s.of}, que no es un caso aplicable`);
        else if (changesKey(target) !== changesKey(c)) problems.push(`${c.id}: no es idéntico a ${s.of}`);
        break;
      }
      case "equivalent": {
        if (s.reason === "" || s.proof.length === 0) problems.push(`${c.id}: equivalencia sin motivo o sin prueba`);
        for (const p of s.proof) if (all.find((x) => x.id === p)?.status.class !== "applicable") problems.push(`${c.id}: la prueba ${p} no es un caso aplicable`);
        break;
      }
      case "not-applicable":
      case "undetectable": {
        if (s.reason === "") problems.push(`${c.id}: sin justificación`);
        break;
      }
      case "in-suite": {
        if (s.test === "") problems.push(`${c.id}: sin la prueba de la batería`);
        break;
      }
    }
  }
  return problems;
}

// ───────────────────────── Vitest ─────────────────────────

const Assertion = z.object({ ancestorTitles: z.array(z.string()), title: z.string(), status: z.string(), failureMessages: z.array(z.string()) });
const Report = z.object({
  success: z.boolean(),
  testResults: z.array(z.object({ name: z.string(), status: z.string(), message: z.string(), assertionResults: z.array(Assertion) })),
});
type Report = z.infer<typeof Report>;

const nameOf = (a: z.infer<typeof Assertion>) => [...a.ancestorTitles, a.title].join(" > ");
const firstLine = (text: string) => (text.split("\n").find((l) => l.trim() !== "") ?? "").trim().slice(0, 300);
const escapeRegex = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

interface Run {
  readonly code: number | null;
  readonly report: Report | undefined;
  readonly seconds: number;
  readonly log: string;
}

async function vitest(config: DefectCase["config"], tests: readonly string[], extra: readonly string[], defectSql: string, label: string, servers?: Servers): Promise<Run> {
  const output = join(OUT, "current", `${label}.json`);
  const log = join(OUT, "current", `${label}.log`);
  rmSync(output, { force: true });
  // Un defecto en SQL puede cambiar roles, que son de todo el servidor: con otro archivo a la vez, su `roles.sql`
  // lo desharía a mitad de prueba. Esos casos van de un archivo en uno, como antes de D-KIT-070.
  const serial = config === "db" && defectSql !== "" ? ["--maxWorkers=1"] : [];
  const args = ["node_modules/vitest/vitest.mjs", "run", "--config", config === "db" ? "vitest.db.config.ts" : "vitest.config.ts", "--reporter=default", "--reporter=json", `--outputFile.json=${output}`, ...serial, ...extra, ...tests];
  const env: NodeJS.ProcessEnv = { ...process.env };
  if (defectSql === "") delete env["DEFECT_SQL"];
  else env["DEFECT_SQL"] = defectSql;
  if (servers === undefined) delete env[SERVERS_ENV];
  else env[SERVERS_ENV] = JSON.stringify(servers);
  const started = Date.now();
  const code = await new Promise<number | null>((done) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
    activeChild = child;
    const chunks: Buffer[] = [];
    child.stdout.on("data", (d: Buffer) => chunks.push(d));
    child.stderr.on("data", (d: Buffer) => chunks.push(d));
    const timer = setTimeout(() => { child.kill(); }, RUN_TIMEOUT_MS);
    child.on("close", (c) => {
      clearTimeout(timer);
      if (activeChild === child) activeChild = undefined;
      writeFileSync(log, Buffer.concat(chunks));
      done(c);
    });
  });
  const report = existsSync(output) ? Report.safeParse(JSON.parse(readFileSync(output, "utf8"))) : undefined;
  return { code, report: report?.success === true ? report.data : undefined, seconds: Math.round((Date.now() - started) / 1000), log };
}

const assertions = (report: Report | undefined) => (report?.testResults ?? []).flatMap((r) => r.assertionResults);

// ───────────────────────── Entorno: lo que no debe cambiar ─────────────────────────

interface Environment {
  readonly containers: string;
  readonly git: string;
}

function environment(): Environment {
  const containers = execFileSync("docker", ["ps", "-a", "--no-trunc", "--format", "{{.ID}} {{.Names}} {{.State}} {{.Image}}"], { encoding: "utf8" })
    .split("\n").filter((l) => l !== "" && !TEST_CONTAINER.test(l.split(" ")[1] ?? "")).toSorted().join("\n");
  const git = execFileSync("git", ["status", "--porcelain=v1", "--untracked-files=all"], { cwd: ROOT, encoding: "utf8" });
  return { containers, git };
}

const containerNames = (): string[] => execFileSync("docker", ["ps", "-a", "--format", "{{.Names}}"], { encoding: "utf8" }).split("\n").filter((n) => n !== "");

/** Contenedores de pruebas que no son del grupo reutilizado `own` (prefijo de sus nombres). */
function testContainers(own?: string): string[] {
  return containerNames().filter((name) => TEST_CONTAINER.test(name) && (own === undefined || !name.startsWith(own)));
}

// ───────────────────────── Contenedores reutilizados (D-KIT-073) ─────────────────────────

interface Pool {
  /** Prefijo de los nombres de sus contenedores. */
  readonly prefix: string;
  readonly servers: Servers;
  /** Estado global de cada contenedor tras la corrida base, sin defectos. */
  readonly reference: Map<string, string>;
  /** Estado global de cada contenedor tras el último caso. */
  readonly state: Map<string, string>;
  /** Casos tras los que se sustituyó un contenedor, con el contenedor. */
  readonly replaced: string[];
}

let activePool: Pool | undefined;
/** El Vitest en marcha: un corte lo para antes de restaurar (D-KIT-081). */
let activeChild: ChildProcess | undefined;
/** Familia de nombres de este proceso cuando es un trabajador de `--workers` (defects/workers.ts). */
let workerFamily: string | undefined;
/** Corrida repartida en marcha: sus trabajadores, sus copias y el prefijo de todos sus contenedores. */
let activeSplit: { prefix: string; worktrees: string[]; children: ChildProcess[]; replaced: string[] } | undefined;

const poolServers = (pool: Pool): Server[] => [...(pool.servers.shared === undefined ? [] : [pool.servers.shared]), ...Object.values(pool.servers.isolated)];

/**
 * Estado de todo el servidor que un caso podría dejar cambiado: roles, pertenencias, ajustes por rol y base, bases,
 * espacios de tablas, configuración y ALTER SYSTEM. No cuenta lo que las pruebas crean siempre igual: el rol
 * auxiliar de `fixtures.ts` y las plantillas, que deben seguir cerradas. Las contraseñas no se comparan: cada
 * preparación las vuelve a dar, con otra sal.
 */
const GLOBAL_STATE = String.raw`
select 'rol ' || rolname || ' ' || concat_ws(' ', rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolreplication, rolbypassrls, rolconnlimit, rolvaliduntil, rolconfig::text)
  from pg_roles where rolname <> 'isolation_test_resolver'
union all select 'pertenencia ' || g.rolname || ' ' || m.rolname || ' ' || concat_ws(' ', a.admin_option, a.inherit_option, a.set_option)
  from pg_auth_members a join pg_roles g on g.oid = a.roleid join pg_roles m on m.oid = a.member
union all select 'ajuste ' || coalesce(d.datname, '*') || ' ' || coalesce(r.rolname, '*') || ' ' || s.setconfig::text
  from pg_db_role_setting s left join pg_database d on d.oid = s.setdatabase left join pg_roles r on r.oid = s.setrole
union all select 'base ' || datname || ' ' || concat_ws(' ', datistemplate, datallowconn, datconnlimit, datacl::text) from pg_database where datname !~ '^(t_|saas_test_template_)'
union all select 'plantilla abierta ' || datname from pg_database where datname ~ '^saas_test_template_' and (not datistemplate or datallowconn)
union all select 'espacio ' || spcname from pg_tablespace
union all select 'configuración ' || name || '=' || setting || ' ' || source from pg_settings where source not in ('default', 'client', 'session', 'override')
union all select 'archivo ' || name || '=' || coalesce(setting, '') from pg_file_settings where sourcefile like '%postgresql.auto.conf'
order by 1;`;

/** Borra las bases que dejaron las pruebas (las de un caso que falla a mitad) y devuelve el estado global. */
async function globalState(container: string): Promise<string> {
  const input = String.raw`select format('drop database %I with (force)', datname) from pg_database where datname ~ '^t_[0-9a-f]{32}$'
\gexec
\echo ====
` + GLOBAL_STATE;
  const output = await new Promise<string>((resolve, reject) => {
    const child = spawn("docker", ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-AtX", "-v", "ON_ERROR_STOP=1"], { stdio: ["pipe", "pipe", "pipe"] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (d: Buffer) => out.push(d));
    child.stderr.on("data", (d: Buffer) => err.push(d));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(out).toString("utf8"));
      else reject(new Error(`${container}: psql terminó con ${String(code)}: ${Buffer.concat(err).toString("utf8").slice(0, 300)}`));
    });
    child.stdin.end(input);
  });
  return output.slice(output.indexOf("====\n") + "====\n".length);
}

const reachable = async (port: number) => new Promise<boolean>((resolve) => {
  const socket = connect(port, "127.0.0.1");
  socket.once("connect", () => { socket.destroy(); resolve(true); });
  socket.once("error", () => { resolve(false); });
});

/** La imagen arranca dos veces al inicializar: solo la definitiva acepta conexiones por TCP. */
async function ready(server: Server): Promise<void> {
  for (let i = 0; ; i++) {
    if (spawnSync("docker", ["exec", server.container, "pg_isready", "-q", "-h", "127.0.0.1", "-U", "postgres"]).status === 0 && await reachable(server.port)) return;
    if (i >= 120) throw new Error(`${server.container} no acepta conexiones`);
    await new Promise((r) => { setTimeout(r, 500); });
  }
}

async function startServer(name: string, password: string, shared: boolean): Promise<Server> {
  const server: Server = { container: name, port: await startContainer(name, password, shared), password, template: shared };
  await ready(server);
  return server;
}

/** El contenedor compartido y los tres aislados, como los de una corrida de `pnpm test:db`. */
async function startPool(runId = `d${randomBytes(3).toString("hex")}`): Promise<Pool> {
  const { password, roles } = credentials();
  const pool: Pool = { prefix: `saas-test-${runId}-`, servers: { isolated: {}, roles }, reference: new Map(), state: new Map(), replaced: [] };
  activePool = pool;
  const [shared, isolated] = await Promise.all([
    startServer(sharedName(runId), password, true),
    Promise.all(ISOLATED.map(async (file) => [file, await startServer(isolatedName(runId, file), password, false)] as const)),
  ]);
  pool.servers.shared = shared;
  for (const [file, server] of isolated) pool.servers.isolated[file] = server;
  for (const server of poolServers(pool)) pool.state.set(server.container, await globalState(server.container));
  return pool;
}

function removePool(pool: Pool): void {
  const names = execFileSync("docker", ["ps", "-a", "--format", "{{.Names}}"], { encoding: "utf8" }).split("\n").filter((n) => n.startsWith(pool.prefix));
  if (names.length > 0) execFileSync("docker", ["rm", "-f", "-v", ...names], { stdio: "ignore" });
  if (activePool === pool) activePool = undefined;
}

/** Tras la corrida base: el estado que deja una corrida sin defectos es la referencia de cada contenedor. */
async function setReference(pool: Pool): Promise<void> {
  for (const server of poolServers(pool)) {
    const state = await globalState(server.container);
    pool.reference.set(server.container, state);
    pool.state.set(server.container, state);
  }
}

/** Papel de cada contenedor del grupo: `shared` o el archivo aislado que lo usa. */
function containerRoles(pool: Pool): Map<string, string> {
  const map = new Map<string, string>();
  if (pool.servers.shared !== undefined) map.set(pool.servers.shared.container, "shared");
  for (const [file, server] of Object.entries(pool.servers.isolated)) map.set(server.container, file);
  return map;
}

function referenceByRole(pool: Pool): ReferenceByRole {
  return Object.fromEntries([...containerRoles(pool)].map(([container, role]) => [role, pool.reference.get(container) ?? ""]));
}

/** Un trabajador toma la referencia de la corrida base: sus contenedores nuevos pasan de vacíos a ella al usarse. */
function adoptReference(pool: Pool, reference: ReferenceByRole): void {
  for (const [container, role] of containerRoles(pool)) {
    const state = reference[role];
    if (state === undefined) throw new Error(`falta la referencia de ${role}`);
    pool.reference.set(container, state);
  }
}

/**
 * Tras cada caso, cada contenedor debe seguir como antes del caso o como tras una corrida sin defectos (un
 * contenedor nuevo pasa de vacío a la referencia al usarse). Si no, se sustituye por uno nuevo, con el mismo nombre.
 */
async function checkPool(pool: Pool, id: string): Promise<void> {
  await Promise.all(poolServers(pool).map(async (server) => {
    const state = await globalState(server.container);
    if (state === pool.state.get(server.container) || state === pool.reference.get(server.container)) {
      pool.state.set(server.container, state);
      return;
    }
    const before = new Set((pool.state.get(server.container) ?? "").split("\n"));
    const changed = state.split("\n").filter((l) => !before.has(l)).slice(0, 5).join(" | ");
    console.log(`${id}: ${server.container} quedó con cambios globales (${changed}); se sustituye`);
    pool.replaced.push(`${id} (${server.container})`);
    execFileSync("docker", ["rm", "-f", "-v", server.container], { stdio: "ignore" });
    const fresh = await startServer(server.container, server.password, server.template);
    server.port = fresh.port;
    pool.state.set(server.container, await globalState(server.container));
  }));
}

/** Casos que cambian lo que prepara las bases (0001, roles.sql, migrador, instalador): contenedores nuevos, como en P2. */
const touchesSetup = (c: DefectCase) => c.changes.some((x) => x.kind === "file" && x.file.startsWith("db/"));

// ───────────────────────── Restauración ─────────────────────────

function saveJournal(originals: ReadonlyMap<string, string>): void {
  writeFileSync(JOURNAL, JSON.stringify(Object.fromEntries(originals)), "utf8");
}

const Journal = z.record(z.string(), z.string());

function restoreJournal(): string[] {
  if (!existsSync(JOURNAL)) return [];
  const originals = Journal.parse(JSON.parse(readFileSync(JOURNAL, "utf8")));
  for (const [path, content] of Object.entries(originals)) write(path, content);
  const wrong = Object.entries(originals).filter(([path, content]) => sha(read(path)) !== sha(content)).map(([path]) => path);
  if (wrong.length === 0) rmSync(JOURNAL);
  return wrong;
}

// ───────────────────────── Un caso ─────────────────────────

type Outcome = "detected" | "other" | "missed" | "error";

interface Result {
  readonly id: string;
  readonly outcome: Outcome;
  readonly evidence: string;
  readonly seconds: number;
}

/** Aplica los archivos del caso, ejecuta `work` y los restaura siempre; después comprueba que quedaron idénticos. */
async function withDefect<T>(c: DefectCase, p: Plan, work: () => Promise<T>): Promise<T> {
  const originals = new Map([...p.files.keys()].map((f) => [f, read(f)] as const));
  saveJournal(originals);
  let outcome: { ok: true; value: T } | { ok: false; error: unknown };
  try {
    for (const [f, content] of p.files) write(f, content);
    outcome = { ok: true, value: await work() };
  } catch (error) {
    outcome = { ok: false, error };
  }
  const wrong = restoreJournal();
  if (wrong.length > 0) throw new Error(`${c.id}: no se pudieron restaurar ${wrong.join(", ")}; usa --restore`);
  for (const [f, content] of originals) if (sha(read(f)) !== sha(content)) throw new Error(`${c.id}: ${f} no quedó idéntico`);
  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}

async function runCase(c: DefectCase, expected: Expected, before: Environment, pool: Pool): Promise<Result> {
  const p = plan(c);
  const servers = c.config === "db" && !touchesSetup(c) ? pool.servers : undefined;
  const result = await withDefect(c, p, async () => detect(c, expected, p.sql, servers));
  // Comprobación de que no queda nada: además de los archivos, Git, los contenedores de pruebas y el resto del equipo.
  const after = environment();
  if (after.git !== before.git) throw new Error(`${c.id}: el estado de Git cambió:\n${after.git}`);
  if (after.containers !== before.containers) throw new Error(`${c.id}: cambiaron los contenedores del equipo`);
  const left = workerFamily === undefined ? testContainers(pool.prefix) : leftovers(containerNames(), workerFamily);
  if (left.length > 0) throw new Error(`${c.id}: siguen existiendo contenedores de pruebas: ${left.join(", ")}`);
  await checkPool(pool, c.id);
  return result;
}

async function detect(c: DefectCase, expected: Expected, defectSql: string, servers: Servers | undefined): Promise<Result> {
  if ("test" in expected) {
    const first = await vitest(c.config, c.tests, ["-t", `^${escapeRegex(expected.test)}$`], defectSql, c.id, servers);
    const target = assertions(first.report).find((a) => nameOf(a) === expected.test);
    if (target?.status === "failed") return { id: c.id, outcome: "detected", evidence: `${expected.test} :: ${firstLine(target.failureMessages[0] ?? "")}`, seconds: first.seconds };
    const second = await vitest(c.config, c.tests, ["--bail=1"], defectSql, `${c.id}-all`, servers);
    // Algunas pruebas dependen de lo que preparan las anteriores del mismo archivo: con el archivo completo, cuenta la esperada.
    const same = assertions(second.report).find((a) => a.status === "failed" && nameOf(a) === expected.test);
    if (same !== undefined) return { id: c.id, outcome: "detected", evidence: `${expected.test} (con el archivo completo) :: ${firstLine(same.failureMessages[0] ?? "")}`, seconds: first.seconds + second.seconds };
    const failed = assertions(second.report).find((a) => a.status === "failed");
    const suite = second.report?.testResults.find((r) => r.status === "failed" && r.message !== "");
    const seconds = first.seconds + second.seconds;
    if (second.report === undefined) return { id: c.id, outcome: "error", evidence: `sin informe de Vitest (código ${String(second.code)}); ver ${second.log}`, seconds };
    if (failed !== undefined) return { id: c.id, outcome: "other", evidence: `${nameOf(failed)} :: ${firstLine(failed.failureMessages[0] ?? "")}`, seconds };
    if (suite !== undefined) return { id: c.id, outcome: "other", evidence: `preparación de ${suite.name} :: ${firstLine(suite.message)}`, seconds };
    return { id: c.id, outcome: "missed", evidence: target === undefined ? "la prueba esperada no se ejecutó" : `la prueba esperada pasó (${target.status})`, seconds };
  }
  const run = await vitest(c.config, [expected.file], ["--bail=1"], defectSql, c.id, servers);
  if (run.report === undefined) return { id: c.id, outcome: "error", evidence: `sin informe de Vitest (código ${String(run.code)}); ver ${run.log}`, seconds: run.seconds };
  const results = run.report.testResults.filter((r) => r.name.replaceAll("\\", "/").endsWith(expected.file));
  const passed = results.flatMap((r) => r.assertionResults).filter((a) => a.status === "passed").length;
  // La causa de un error de preparación (por ejemplo, los problemas del migrador) solo aparece en la salida normal.
  const texts = [...results.flatMap((r) => [r.message, ...r.assertionResults.flatMap((a) => a.failureMessages)]), stripVTControlCharacters(readFileSync(run.log, "utf8"))];
  const hit = texts.find((t) => t.includes(expected.setupError));
  if (hit !== undefined && passed === 0) return { id: c.id, outcome: "detected", evidence: `preparación de ${expected.file} :: ${firstLine(hit.slice(hit.indexOf(expected.setupError)))}`, seconds: run.seconds };
  const failed = assertions(run.report).find((a) => a.status === "failed");
  if (failed !== undefined || results.some((r) => r.status === "failed")) return { id: c.id, outcome: "other", evidence: failed === undefined ? `preparación :: ${firstLine(results[0]?.message ?? "")}` : `${nameOf(failed)} :: ${firstLine(failed.failureMessages[0] ?? "")}`, seconds: run.seconds };
  return { id: c.id, outcome: "missed", evidence: "ninguna prueba falló", seconds: run.seconds };
}

// ───────────────────────── Informe ─────────────────────────

const CLASS: Record<DefectCase["status"]["class"], string> = {
  applicable: "Aplicable",
  obsolete: "Obsoleto",
  duplicate: "Duplicado",
  equivalent: "Equivalente",
  "not-applicable": "No aplicable",
  undetectable: "Aplicable no detectable",
  "in-suite": "Aplicable, en la batería",
};
const OUTCOME: Record<Outcome, string> = { detected: "DETECTADO", other: "DETECTADO POR OTRA PRUEBA, REVISAR", missed: "NO DETECTADO", error: "ERROR" };
const cell = (text: string) => text.replaceAll("|", String.raw`\|`).replaceAll("\n", " ");

function detail(c: DefectCase): string {
  const s = c.status;
  switch (s.class) {
    case "applicable": return (c.note === undefined ? "" : `${c.note}. `) + ("test" in s.expected ? `Falla «${s.expected.test}»` : `La preparación de ${s.expected.file} falla con «${s.expected.setupError}»`);
    case "obsolete": return `${s.reason} (${s.ref})`;
    case "duplicate": return `Idéntico a ${s.of}`;
    case "equivalent": return `${s.reason}. Lo cubre ${s.of}; prueba: ${s.proof.join(", ")}`;
    case "not-applicable": return s.reason;
    case "undetectable": return `${s.record === "finding" ? "Hallazgo" : "Limitación"}: ${s.reason}`;
    case "in-suite": return `Prueba inversa de la batería: «${s.test}»`;
    default: {
      const unknown: never = s;
      return String(unknown);
    }
  }
}

function writeReport(dir: string, selected: readonly DefectCase[], results: ReadonlyMap<string, Result>, baseline: string, replaced: readonly string[], workers: number): void {
  const rows = selected.map((c) => {
    const r = results.get(c.id);
    const outcome = r === undefined ? "—" : OUTCOME[r.outcome];
    return `| ${c.id} | ${c.block} | ${CLASS[c.status.class]} | ${cell(c.title)} | ${cell(detail(c))} | ${outcome} | ${cell(r?.evidence ?? "")} |`;
  });
  const counts = Object.entries(Object.groupBy(selected, (c) => CLASS[c.status.class])).map(([k, v]) => `${k}: ${String(v?.length ?? 0)}`).join(" · ");
  const outcomes = Object.entries(Object.groupBy([...results.values()], (r) => OUTCOME[r.outcome])).map(([k, v]) => `${k}: ${String(v?.length ?? 0)}`).join(" · ");
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const md = [
    "# Defectos introducidos a propósito (`pnpm defects`)",
    "",
    `- Commit: \`${commit}\`. Archivos con seguimiento: ${execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], { cwd: ROOT, encoding: "utf8" }).trim() === "" ? "sin cambios" : "con cambios (ver `git status`)"}.`,
    `- Node ${process.version}, ${process.platform}. Fecha: ${new Date().toISOString()}.`,
    `- Corrida base sin defectos: ${baseline}.`,
    `- Contenedores reutilizados entre casos (D-KIT-073), salvo en los ${String(selected.filter((c) => c.status.class === "applicable" && touchesSetup(c)).length)} que cambian archivos de db/. Sustituidos por cambios globales: ${replaced.length === 0 ? "ninguno" : replaced.join(", ")}.`,
    `- Trabajadores: ${String(workers)}${workers > 1 ? ", cada uno con su copia `git worktree` y sus contenedores (D-KIT-100)" : ""}.`,
    `- Casos: ${String(selected.length)}. ${counts}.`,
    `- Resultados: ${outcomes === "" ? "ninguno ejecutado" : outcomes}.`,
    "",
    "| Caso | Bloque | Clase | Defecto introducido | Resultado esperado o motivo | Resultado | Evidencia |",
    "|---|---|---|---|---|---|---|",
    ...rows,
    "",
  ].join("\n");
  writeFileSync(join(dir, "report.md"), md, "utf8");
  writeFileSync(join(dir, "report.json"), JSON.stringify({ commit, results: [...results.values()] }, undefined, 1), "utf8");
}

// ───────────────────────── Selección por cambio (D-KIT-087) ─────────────────────────

const gitOut = (...args: string[]) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8" });

function changeSet(since: string): ChangeSet {
  // Lo confirmado y lo pendiente frente a la referencia, más los archivos nuevos sin seguimiento.
  const files = new Set([...gitOut("diff", "--name-only", since).split("\n"), ...gitOut("ls-files", "--others", "--exclude-standard").split("\n")].filter((f) => f !== ""));
  const before = (path: string) => { try { return gitOut("show", `${since}:${path}`); } catch { return undefined; } };
  const knownIds = new Set(gitOut("ls-tree", "--name-only", since, "defects/cases/").split("\n").filter((f) => f.endsWith(".ts"))
    .flatMap((f) => [...(before(f) ?? "").matchAll(/id: "([^"]+)"/g)].map((m) => m[1] ?? "")));
  return { files, before, now: read, knownIds };
}

/** Casos aplicables o de la batería relacionados con lo cambiado desde `since`, con sus motivos en la consola. */
function selectChanged(since: string): string[] {
  const changes = changeSet(since);
  const chosen = cases.filter((c) => c.status.class === "applicable" || c.status.class === "in-suite").map((c) => [c, reasons(c, changes)] as const).filter(([, why]) => why.length > 0);
  console.log(`Cambios desde ${since}: ${String(changes.files.size)} archivos; ${String(chosen.length)} casos relacionados.`);
  for (const [c, why] of chosen) console.log(`  ${c.id}: ${why.join("; ")}`);
  return chosen.map(([c]) => c.id);
}

// ───────────────────────── Programa ─────────────────────────

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const flag = (name: string) => args.includes(`--${name}`);
  let only = args.find((a) => a.startsWith("--only="))?.slice("--only=".length).split(",").filter((x) => x !== "");
  const since = args.find((a) => a.startsWith("--changed="))?.slice("--changed=".length);
  if (since !== undefined && only !== undefined) {
    console.error("--changed y --only no se combinan.");
    return 1;
  }
  const value = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(`--${name}=`.length);
  const workers = Number(value("workers") ?? "1");
  if (!Number.isInteger(workers) || workers < 1 || workers > 8) {
    console.error("--workers va de 1 a 8.");
    return 1;
  }
  const worker = value("worker");
  mkdirSync(join(OUT, "current"), { recursive: true });

  if (flag("restore")) {
    const wrong = restoreJournal();
    const stale = removeStaleWorktrees();
    console.log(wrong.length === 0 ? "Restaurado (o nada que restaurar)." : `No se restauraron: ${wrong.join(", ")}`);
    if (stale.length > 0) console.log(`Copias de trabajadores quitadas, con sus contenedores: ${stale.join(", ")}`);
    return wrong.length === 0 ? 0 : 1;
  }
  if (existsSync(JOURNAL)) {
    console.error("Hay una corrida interrumpida sin restaurar: ejecuta `pnpm defects --restore` antes de seguir.");
    return 1;
  }
  // Desde aquí, cualquier corte que Node pueda atender restaura los archivos y quita los contenedores (D-KIT-081).
  onInterrupt(cleanUp);

  const discover = args.find((a) => a.startsWith("--discover="))?.slice("--discover=".length).split(",").filter((x) => x !== "");
  if (discover !== undefined) return discoverCases(discover);

  const problems = validate(cases);
  if (flag("list")) for (const c of cases) console.log(`${c.id}\t${CLASS[c.status.class]}\t${c.title}`);
  if (problems.length > 0) {
    console.error(`${String(problems.length)} problemas en la clasificación o en los anclajes:\n${problems.join("\n")}`);
    return 1;
  }
  console.log(`${String(cases.length)} casos clasificados; anclajes y clases correctos.`);
  if (since !== undefined) {
    only = selectChanged(since);
    if (only.length === 0) {
      console.log(`Ningún caso relacionado con lo cambiado desde ${since}.`);
      return 0;
    }
  }
  if (flag("check") || flag("list")) return 0;

  const selected = cases.filter((c) => only === undefined || only.includes(c.id));
  if (only !== undefined && selected.length !== only.length) {
    console.error(`Casos desconocidos: ${only.filter((id) => !cases.some((c) => c.id === id)).join(", ")}`);
    return 1;
  }
  const runnable = selected.filter((c) => c.status.class === "applicable");
  const inSuite = selected.filter((c) => c.status.class === "in-suite");
  if (worker !== undefined) {
    const reference = value("reference");
    const results = value("results");
    if (!/^[a-z0-9]+$/.test(worker) || reference === undefined || results === undefined) {
      console.error("--worker es interno de --workers: necesita --reference y --results.");
      return 1;
    }
    workerFamily = worker;
    return runWorkerPart(runnable, reference, results);
  }
  if (workers > 1) {
    const dirty = uncommittedCode();
    if (dirty.length > 0) {
      console.error(`--workers copia el commit en curso: confirma o aparta antes estos cambios:\n${dirty.join("\n")}`);
      return 1;
    }
  }
  if (testContainers().length > 0) {
    console.error("Ya existe un contenedor saas-test-…: otra corrida de pruebas está en marcha.");
    return 1;
  }
  const pool = await startPool();
  try {
    return await runSelected(selected, runnable, inSuite, pool, only === undefined, workers);
  } finally {
    removePool(pool);
  }
}

/**
 * Corrida base: sin defectos, las pruebas de los casos elegidos pasan, y existen las esperadas. Fija además el estado
 * de referencia de los contenedores reutilizados (D-KIT-073).
 *
 * En la corrida completa (sin `--only`), la base de `db` ejecuta todos los archivos de `pnpm test:db`, con su misma
 * configuración, y es la tercera pasada del cierre (O6, D-KIT-083): su informe se guarda como `baseline-db.json`.
 */
async function runSelected(selected: readonly DefectCase[], runnable: readonly DefectCase[], inSuite: readonly DefectCase[], pool: Pool, full: boolean, workers: number): Promise<number> {
  const passed = new Set<string>();
  let baseline = "no hacía falta";
  for (const config of ["db", "unit"] as const) {
    const files = [...new Set(selected.filter((c) => c.config === config && (c.status.class === "applicable" || c.status.class === "in-suite")).flatMap((c) => c.tests))].toSorted();
    if (files.length === 0) continue;
    const thirdPass = full && config === "db";
    // Sin archivos, Vitest ejecuta todos los de la configuración: los de `pnpm test:db`.
    const run = await vitest(config, thirdPass ? [] : files, [], "", `baseline-${config}`, config === "db" ? pool.servers : undefined);
    const size = `${String(run.report?.testResults.length ?? 0)} archivos, ${String(assertions(run.report).length)} pruebas`;
    console.log(`Base ${config}: ${run.report?.success === true ? "pasa" : "FALLA"} (${size}; ${String(run.seconds)} s)${thirdPass ? "; es la tercera pasada de test:db" : ""}`);
    if (run.report?.success !== true) { console.error(`La corrida base falla; ver ${run.log}`); return 1; }
    for (const a of assertions(run.report)) if (a.status === "passed") passed.add(nameOf(a));
    const note = `pasa (${config}: ${size}${thirdPass ? ", todos los de test:db: tercera pasada del cierre" : ""})`;
    baseline = baseline === "no hacía falta" ? note : `${baseline}, ${note}`;
  }
  await setReference(pool);
  const absent = [
    ...runnable.flatMap((c) => (c.status.class === "applicable" && "test" in c.status.expected && !passed.has(c.status.expected.test) ? [`${c.id}: ${c.status.expected.test}`] : [])),
    ...inSuite.flatMap((c) => (c.status.class === "in-suite" && !passed.has(c.status.test) ? [`${c.id}: ${c.status.test}`] : [])),
  ];
  if (absent.length > 0) {
    console.error(`Pruebas esperadas que no existen o no pasan sin defecto:\n${absent.join("\n")}`);
    return 1;
  }

  const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
  const dir = join(OUT, stamp);
  mkdirSync(dir, { recursive: true });
  for (const config of ["db", "unit"]) {
    const json = join(OUT, "current", `baseline-${config}.json`);
    if (existsSync(json)) copyFileSync(json, join(dir, `baseline-${config}.json`));
  }
  const { results, replaced } = workers > 1 && runnable.length > 1
    ? await runSplit(runnable, pool, workers, dir)
    : await runHere(runnable, pool, (partial) => { writeReport(dir, selected, partial, baseline, pool.replaced, 1); });
  writeReport(dir, selected, results, baseline, replaced, workers > 1 && runnable.length > 1 ? Math.min(workers, runnable.length) : 1);
  const bad = [...results.values()].filter((r) => r.outcome !== "detected");
  console.log(`\n${String(results.size - bad.length)}/${String(results.size)} detectados por la prueba esperada. Informe: ${join(dir, "report.md")}`);
  if (bad.length > 0) console.log(`A revisar: ${bad.map((r) => r.id).join(", ")}`);
  return bad.length === 0 ? 0 : 1;
}

/** Los casos de uno en uno, con este árbol de trabajo y este grupo de contenedores. */
async function runHere(runnable: readonly DefectCase[], pool: Pool, progress: (results: ReadonlyMap<string, Result>) => void): Promise<{ results: Map<string, Result>; replaced: readonly string[] }> {
  const results = new Map<string, Result>();
  const before = environment();
  for (const c of runnable) {
    if (c.status.class !== "applicable") continue;
    const r = await runCase(c, c.status.expected, before, pool);
    results.set(c.id, r);
    console.log(`${c.id} ${OUTCOME[r.outcome]} (${String(r.seconds)} s) ${c.title} :: ${r.evidence}`);
    progress(results);
  }
  return { results, replaced: pool.replaced };
}

// ───────────────────────── Trabajadores (D-KIT-100) ─────────────────────────

const ResultSchema = z.object({ id: z.string(), outcome: z.enum(["detected", "other", "missed", "error"]), evidence: z.string(), seconds: z.number() });
const WorkerResults = z.object({ results: z.array(ResultSchema), replaced: z.array(z.string()) });
const PreviousReport = z.object({ results: z.array(ResultSchema) });

/** Cambios del código sin confirmar: la copia de cada trabajador no los tendría. Las carpetas ocultas de la raíz no cuentan. */
function uncommittedCode(): string[] {
  return gitOut("status", "--porcelain=v1", "--untracked-files=all").split("\n").filter((l) => l !== "")
    .filter((l) => !(l.startsWith("?? ") && l.slice(3).startsWith(".")));
}

/** Duración de cada caso en el último informe completo de este directorio, para repartir. */
function previousSeconds(): Map<string, number> {
  const dirs = existsSync(OUT) ? readdirSync(OUT).filter((d) => /^\d{4}-/.test(d)).toSorted().toReversed() : [];
  for (const d of dirs) {
    const file = join(OUT, d, "report.json");
    if (!existsSync(file)) continue;
    const parsed = PreviousReport.safeParse(JSON.parse(readFileSync(file, "utf8")));
    if (parsed.success && parsed.data.results.length > 0) return new Map(parsed.data.results.map((r) => [r.id, r.seconds]));
  }
  return new Map();
}

/** Copia del commit en curso, con sus dependencias instaladas desde el almacén local de pnpm. */
function prepareWorktree(path: string): void {
  const pnpm = process.env["npm_execpath"];
  if (pnpm === undefined || pnpm === "") throw new Error("--workers necesita pnpm: usa `pnpm defects --workers=N`");
  const [command, prefix] = /\.c?js$/.test(pnpm) ? [process.execPath, [pnpm]] : [pnpm, []];
  execFileSync(command, [...prefix, "install", "--frozen-lockfile", "--offline"], { cwd: path, stdio: "ignore" });
}

function killTree(child: ChildProcess): void {
  if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else child.kill("SIGTERM");
}

/** Para los trabajadores, quita todos los contenedores de la corrida y las copias. Síncrona, para `cleanUp`. */
function removeSplit(split: NonNullable<typeof activeSplit>): string {
  for (const child of split.children) killTree(child);
  const names = containerNames().filter((n) => n.startsWith(split.prefix));
  if (names.length > 0) execFileSync("docker", ["rm", "-f", "-v", ...names], { stdio: "ignore" });
  for (const path of split.worktrees) {
    try {
      execFileSync("git", ["worktree", "remove", "--force", path], { cwd: ROOT, stdio: "ignore" });
    } catch {
      rmSync(path, { recursive: true, force: true });
    }
  }
  execFileSync("git", ["worktree", "prune"], { cwd: ROOT, stdio: "ignore" });
  const left = split.worktrees.filter((p) => existsSync(p));
  return left.length === 0 ? "" : `; quedan copias: ${left.join(", ")}`;
}

/**
 * Copias `saas-defects-<familia>` que dejó una corrida con `--workers` cortada sin limpieza (`taskkill /F`, apagado),
 * con los contenedores `saas-test-<familia>…` de cada una. En Windows, Node mete a los hijos en un job que muere con
 * el padre: los trabajadores caen con él sin limpiar, y esto es lo que queda.
 */
function removeStaleWorktrees(): string[] {
  const paths = gitOut("worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree "))
    .map((l) => l.slice("worktree ".length)).filter((p) => basename(p).startsWith("saas-defects-"));
  const families = paths.map((p) => basename(p).slice("saas-defects-".length)).filter((f) => /^[a-z0-9]+$/.test(f));
  const names = containerNames().filter((n) => families.some((f) => n.startsWith(`saas-test-${f}`)));
  if (names.length > 0) execFileSync("docker", ["rm", "-f", "-v", ...names], { stdio: "ignore" });
  for (const path of paths) {
    try {
      execFileSync("git", ["worktree", "remove", "--force", path], { cwd: ROOT, stdio: "ignore" });
    } catch {
      rmSync(path, { recursive: true, force: true });
    }
  }
  execFileSync("git", ["worktree", "prune"], { cwd: ROOT, stdio: "ignore" });
  return paths;
}

interface Worker {
  readonly label: string;
  readonly family: string;
  readonly ids: readonly string[];
  readonly path: string;
}

async function runWorkerProcess(w: Worker, referenceFile: string, dir: string, split: NonNullable<typeof activeSplit>): Promise<Result[]> {
  const resultsFile = join(dir, `${w.family}.json`);
  const logFile = join(dir, `${w.family}.log`);
  const args = ["defects/run.ts", `--worker=${w.family}`, `--only=${w.ids.join(",")}`, `--reference=${referenceFile}`, `--results=${resultsFile}`];
  const code = await new Promise<number | null>((done) => {
    const child = spawn(process.execPath, args, { cwd: w.path, env: { ...process.env, [RUN_PREFIX_ENV]: w.family }, stdio: ["ignore", "pipe", "pipe"] });
    split.children.push(child);
    const chunks: Buffer[] = [];
    let pending = "";
    const show = (line: string) => { if (line.trim() !== "") console.log(`[${w.label}] ${line.trimEnd()}`); };
    const onData = (d: Buffer) => {
      chunks.push(d);
      const lines = (pending + d.toString("utf8")).split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) show(line);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("close", (c) => {
      show(pending);
      writeFileSync(logFile, Buffer.concat(chunks));
      done(c);
    });
  });
  const parsed = existsSync(resultsFile) ? WorkerResults.safeParse(JSON.parse(readFileSync(resultsFile, "utf8"))) : undefined;
  const found = new Map((parsed?.success === true ? parsed.data.results : []).map((r) => [r.id, r]));
  if (parsed?.success === true) split.replaced.push(...parsed.data.replaced.map((r) => `${r} [${w.label}]`));
  return w.ids.map((id) => found.get(id) ?? { id, outcome: "error", evidence: `el trabajador ${w.label} terminó (código ${String(code)}) sin resultado de este caso; ver ${logFile}`, seconds: 0 });
}

/**
 * Reparte los casos entre trabajadores (D-KIT-100). La corrida base ya pasó aquí y fijó la referencia de cada
 * papel de contenedor; cada trabajador la adopta, en su propia copia `git worktree` y con sus propios contenedores.
 */
async function runSplit(runnable: readonly DefectCase[], pool: Pool, n: number, dir: string): Promise<{ results: Map<string, Result>; replaced: readonly string[] }> {
  const reference = referenceByRole(pool);
  const run = pool.prefix.slice("saas-test-".length).replace(/-$/, "");
  removePool(pool);
  const referenceFile = join(dir, "reference.json");
  writeFileSync(referenceFile, JSON.stringify(reference), "utf8");
  const groups = partition(runnable.map((c) => c.id), previousSeconds(), n);
  const split = { prefix: `saas-test-${run}`, worktrees: [] as string[], children: [] as ChildProcess[], replaced: [] as string[] };
  activeSplit = split;
  try {
    const workers: Worker[] = groups.map((ids, i) => ({ label: `w${String(i + 1)}`, family: family(run, i + 1), ids, path: join(ROOT, "..", `saas-defects-${family(run, i + 1)}`) }));
    for (const w of workers) {
      rmSync(w.path, { recursive: true, force: true });
      execFileSync("git", ["worktree", "add", "--detach", w.path, "HEAD"], { cwd: ROOT, stdio: "ignore" });
      split.worktrees.push(w.path);
      prepareWorktree(w.path);
    }
    console.log(`${String(runnable.length)} casos en ${String(workers.length)} trabajadores: ${workers.map((w) => `${w.label} ${String(w.ids.length)}`).join(", ")}`);
    const parts = await Promise.all(workers.map(async (w) => runWorkerProcess(w, referenceFile, dir, split)));
    const byId = new Map(parts.flat().map((r) => [r.id, r]));
    const results = new Map<string, Result>();
    for (const c of runnable) {
      const r = byId.get(c.id);
      if (r !== undefined) results.set(c.id, r);
    }
    return { results, replaced: split.replaced };
  } finally {
    console.log(`Trabajadores: copias y contenedores quitados${removeSplit(split)}`);
    activeSplit = undefined;
  }
}

/** Un trabajador de `--workers`: sus casos, sin corrida base, con la referencia que fijó la del proceso principal. */
async function runWorkerPart(runnable: readonly DefectCase[], referenceFile: string, resultsFile: string): Promise<number> {
  const reference = z.record(z.string(), z.string()).parse(JSON.parse(readFileSync(referenceFile, "utf8")));
  // Si el proceso principal muere sin limpiar (SIGKILL en Linux), el trabajador no sigue solo: sale y su limpieza
  // (`onInterrupt`, evento `exit`) para Vitest, restaura su copia y quita sus contenedores. En Windows el trabajador
  // muere con el padre (job de Node) y lo que queda lo quita `--restore`.
  const parent = process.ppid;
  const watch = setInterval(() => {
    try {
      process.kill(parent, 0);
    } catch {
      process.stderr.write("El proceso principal terminó: el trabajador se detiene.\n");
      process.exit(1);
    }
  }, 2000);
  watch.unref();
  const pool = await startPool(poolRunId(workerFamily ?? ""));
  try {
    adoptReference(pool, reference);
    const save = (results: ReadonlyMap<string, Result>) => { writeFileSync(resultsFile, JSON.stringify({ results: [...results.values()], replaced: pool.replaced }), "utf8"); };
    const { results } = await runHere(runnable, pool, save);
    save(results);
    return 0;
  } finally {
    removePool(pool);
  }
}

/** Primera prueba que falla con cada caso, para elegir su prueba esperada. No es una corrida de cierre. */
async function discoverCases(ids: readonly string[]): Promise<number> {
  for (const id of ids) {
    const c = cases.find((x) => x.id === id);
    if (c === undefined) { console.error(`${id}: no existe`); return 1; }
    const p = plan(c);
    const run = await withDefect(c, p, async () => vitest(c.config, c.tests, ["--bail=1"], p.sql, `${c.id}-discover`));
    const failed = assertions(run.report).filter((a) => a.status === "failed").map((a) => `${nameOf(a)} :: ${firstLine(a.failureMessages[0] ?? "")}`);
    const suites = (run.report?.testResults ?? []).filter((r) => r.status === "failed" && r.message !== "").map((r) => `preparación de ${r.name} :: ${firstLine(r.message)}`);
    console.log(`${id} (${String(run.seconds)} s) ${c.title}\n  ${[...failed, ...suites].join("\n  ") || "ninguna prueba falló"}`);
  }
  return 0;
}

/** Síncrona, para `onInterrupt`: para Vitest, restaura los archivos del caso en curso y quita los contenedores. */
function cleanUp(): string {
  if (activeChild?.exitCode === null && activeChild.signalCode === null) activeChild.kill();
  const pending = existsSync(JOURNAL);
  const wrong = restoreJournal();
  let containers = "";
  if (activePool !== undefined) {
    try {
      removePool(activePool);
    } catch (error) {
      containers = `; no se quitaron los contenedores ${activePool.prefix}…: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
  if (workerFamily !== undefined) {
    // Contenedores nuevos de los casos que tocan la preparación, si el corte llegó en medio de uno.
    const left = leftovers(containerNames(), workerFamily);
    if (left.length > 0) {
      try {
        execFileSync("docker", ["rm", "-f", "-v", ...left], { stdio: "ignore" });
      } catch (error) {
        containers += `; no se quitaron ${left.join(", ")}: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
  }
  if (activeSplit !== undefined) {
    try {
      containers += removeSplit(activeSplit);
    } catch (error) {
      containers += `; no se quitaron los trabajadores ${activeSplit.prefix}…: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
  const files = wrong.length > 0 ? `sin restaurar: ${wrong.join(", ")}; usa --restore` : pending ? "archivos restaurados" : "sin archivos pendientes";
  return files + containers;
}

process.exitCode = await main();
