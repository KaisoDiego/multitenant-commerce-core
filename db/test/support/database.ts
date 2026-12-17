import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createDatabase, type Database } from "@saas/db";
import { Client, Pool, type PoolClient, type QueryResultRow } from "pg";
import { expect, inject } from "vitest";
import { migrate } from "../../src/migrator.js";
import { readLock, readLocks, readScript } from "../../src/reviewed-files.js";
import { checkFunctions, installFunctions } from "../../src/reviewed-functions.js";
import { ISOLATED, LOGIN_ROLES, repositoryPath, type Server } from "./servers.js";
import { timed } from "./timing.js";

export type Role = "postgres" | "saas_migrator" | "saas_app" | "saas_worker" | "saas_auth" | "saas_platform" | "saas_support";

const read = async (file: string) => readFile(new URL(`../../${file}`, import.meta.url), "utf8");
export const migrationsDirectory = fileURLToPath(new URL("../../migrations", import.meta.url));
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

/** Archivo de prueba en curso, relativo a la raíz; vacío fuera de una prueba. */
const currentFile = (): string => {
  try {
    const path = expect.getState().testPath;
    return path === undefined ? "" : repositoryPath(ROOT, path);
  } catch {
    return "";
  }
};
/** Para las marcas de tiempo de P0 (`timing.ts`). */
const testFile = (): string => ((process.env["SAAS_TEST_TIMING"] ?? "") === "" ? "" : currentFile());

/** Claves de los roles, si la corrida no las reparte (`pnpm test:audit`): comunes a todas las bases del proceso. */
const passwords = new Map<Role, string>();

/**
 * Contenedor de la prueba en curso. `pnpm test:db` (servers.ts) elige por archivo: el suyo si es de los aislados,
 * el compartido si no. `pnpm test:audit` (server.ts) tiene uno solo, sin plantilla.
 */
function target(): Server {
  const servers = inject("servers");
  if (servers === undefined) return { ...inject("pg"), template: false };
  const file = currentFile();
  // Un archivo aislado nunca puede caer en el contenedor compartido: sus efectos alcanzarían a los demás.
  if (file === "" || ((ISOLATED as readonly string[]).includes(file) && servers.isolated[file] === undefined)) {
    throw new Error(`No hay contenedor para «${file}»`);
  }
  const server = servers.isolated[file] ?? servers.shared;
  if (server === undefined) throw new Error(`No hay contenedor para «${file}»`);
  return server;
}

/** Contenedor y clave de administrador de la prueba en curso, para `killAndRestart` y los intermediarios. */
export function testServer(): { container: string; port: number; password: string } {
  const { container, port, password } = target();
  return { container, port, password };
}

function passwordOf(role: Exclude<Role, "postgres">): string {
  const servers = inject("servers");
  if (servers !== undefined) return servers.roles[role];
  const password = passwords.get(role) ?? randomBytes(16).toString("hex");
  passwords.set(role, password);
  return password;
}

export class TestDatabase {
  readonly #server = target();
  readonly #open: { end(): Promise<void> }[] = [];
  #admin: Pool | undefined;
  readonly #shared = new Map<Role, Pool>();
  /** Cómo se preparó: copia de la plantilla o camino completo (roles, migraciones, instalador). */
  origin: "template" | "full" = "full";

  constructor(readonly name = `t_${randomUUID().replaceAll("-", "")}`) {}

  get template(): boolean { return this.#server.template; }

  url(role: Role, database = this.name): string {
    const pg = this.#server;
    const password = role === "postgres" ? pg.password : inject("servers")?.roles[role] ?? passwords.get(role) ?? "";
    return `postgresql://${role}:${password}@127.0.0.1:${String(pg.port)}/${database}`;
  }

  /** Conexión del administrador a la base `postgres` del mismo servidor. */
  async root(): Promise<Client> {
    const client = new Client({ connectionString: this.url("postgres", "postgres") });
    client.on("error", () => undefined);
    await client.connect();
    return client;
  }

  pool(role: Role, max = 1): Pool {
    const pool = new Pool({ connectionString: this.url(role), max, connectionTimeoutMillis: 5_000 });
    pool.on("error", () => undefined);
    pool.on("connect", (client) => { client.on("error", () => undefined); });
    this.#open.push({ end: async () => { if (!pool.ended) await pool.end(); } });
    return pool;
  }

  /** Pool común de la base para un rol: abrir uno por llamada agota los puertos de Windows. */
  shared(role: Role): Pool {
    const pool = this.#shared.get(role) ?? this.pool(role, 25);
    this.#shared.set(role, pool);
    return pool;
  }

  /** El producto tal como lo usaría la API. */
  api(max = 1): Database {
    const db = createDatabase({ connectionString: this.url("saas_app"), maxConnections: max, applicationName: "test-api", onIdleError: () => undefined });
    this.#open.push({ end: async () => db.close() });
    return db;
  }

  /** Prepara datos y consulta el catálogo. Reutiliza la conexión: abrir una por consulta agota los puertos de Windows. */
  async admin<R extends QueryResultRow>(text: string, values: unknown[] = []): Promise<R[]> {
    this.#admin ??= this.pool("postgres", 4);
    const client = await this.#admin.connect();
    try {
      const { rows } = await client.query<R>(text, values);
      await client.query("reset role"); // algunas preparaciones actúan como otro rol
      client.release();
      return rows;
    } catch (error) {
      client.release(true);
      throw error;
    }
  }

  /** Cierra las conexiones abiertas por las pruebas, sin borrar la base. */
  async closePools(): Promise<void> {
    // Si una prueba falla sin liberar su conexión, el pool no termina nunca: la corta DROP DATABASE.
    await timed("db.close-pools", async () => {
      const ended = Promise.allSettled(this.#open.map(async (o) => o.end()));
      await Promise.race([ended, new Promise((r) => { setTimeout(r, 2_000); })]);
    }, { file: testFile() });
  }

  async close(): Promise<void> {
    await this.closePools();
    await timed("db.drop", async () => {
      const client = await this.root();
      await client.query(`drop database if exists ${this.name} with (force)`);
      await client.end();
    }, { file: testFile() });
  }
}

/**
 * Serializa lo que crea o cambia roles, que son de todo el servidor: en el contenedor compartido, varios archivos
 * preparan bases a la vez. El candado es de sesión y se suelta al cerrar la conexión, también si `work` falla.
 */
export async function withRolesLock<T>(db: TestDatabase, work: () => Promise<T>): Promise<T> {
  const client = await db.root();
  try {
    await timed("db.roles-lock", async () => client.query("select pg_advisory_lock(7031001)"), { file: testFile() });
    return await work();
  } finally {
    await client.end();
  }
}

/** Base nueva con los roles reales, como la dejaría el administrador de PostgreSQL. */
export async function createEmpty(): Promise<TestDatabase> {
  return prepareEmpty(new TestDatabase());
}

async function prepareEmpty(db: TestDatabase): Promise<TestDatabase> {
  const file = testFile();
  await timed("db.create", async () => {
    const root = await db.root();
    await root.query(`create database ${db.name}`);
    await root.end();
  }, { file });
  await withRolesLock(db, async () => {
    await timed("db.roles", async () => db.admin(await read("admin/roles.sql")), { file });
    await timed("db.passwords", async () => {
      for (const role of LOGIN_ROLES) await db.admin(`alter role ${role} password '${passwordOf(role)}'`);
    }, { file });
  });
  return db;
}

/** Roles, migraciones y funciones revisadas por el camino real, como en una instalación nueva. */
async function prepareProduct(db: TestDatabase): Promise<void> {
  await prepareEmpty(db);
  const report = await timed("db.migrate", async () => migrate({ connectionString: db.url("saas_migrator"), directory: migrationsDirectory, lockTimeoutMs: 5_000 }), { file: testFile() });
  if (report.outcome !== "applied" || report.problems.length > 0) throw new Error("Migración fallida", { cause: report.error ?? report.problems });
  await installReviewedFunctions(db);
}

export interface ProductOptions {
  /**
   * Camino completo aunque el contenedor tenga plantilla. Lo usan las pruebas del migrador, del instalador y de las
   * migraciones de datos (§4.2 del plan de pruebas), y la prueba de equivalencia de la plantilla.
   */
  readonly fullPath?: boolean;
}

/**
 * Base con las migraciones y las funciones reales, sin nada añadido por las pruebas. En el contenedor compartido de
 * `pnpm test:db` es una copia de la plantilla de la corrida, construida por el camino completo (D-KIT-070).
 */
export async function createProduct(options: ProductOptions = {}): Promise<TestDatabase> {
  const db = new TestDatabase();
  const file = testFile();
  if (db.template && options.fullPath !== true) await copyTemplate(db);
  else await prepareProduct(db);
  // Solo `pnpm defects` la define: el defecto del caso, en la base desechable de esta prueba (diseño F1-B9 §3.1).
  const defect = process.env["DEFECT_SQL"];
  if (defect !== undefined && defect !== "") await timed("db.defect", async () => db.admin(defect), { file });
  return db;
}

/**
 * La plantilla lleva en el nombre la huella de lo que la construye: migraciones, `db/admin` (roles, funciones y
 * candados) y `db/src` (migrador e instalador). Si `pnpm defects` cambia uno de esos archivos con contenedores
 * reutilizados (D-KIT-073), el nombre cambia y se construye otra: nunca se copia una plantilla vieja.
 */
const TEMPLATE = (() => {
  const hash = createHash("sha256");
  for (const directory of ["migrations", "admin", "src"]) {
    const root = fileURLToPath(new URL(`../../${directory}`, import.meta.url));
    for (const file of readdirSync(root, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)).toSorted()) {
      hash.update(`${directory}/${file.slice(root.length)}\0`).update(readFileSync(file)).update("\0");
    }
  }
  return `saas_test_template_${hash.digest("hex").slice(0, 16)}`;
})();

/**
 * La plantilla se construye una vez por corrida y contenedor, la primera vez que se necesita, sin el defecto de
 * `pnpm defects`. Queda marcada como plantilla y sin conexiones permitidas: nadie puede cambiarla después.
 */
async function ensureTemplate(db: TestDatabase): Promise<void> {
  const root = await db.root();
  try {
    await root.query("select pg_advisory_lock(7031002)");
    const { rows } = await root.query<{ ready: boolean }>("select datistemplate and not datallowconn ready from pg_database where datname = $1", [TEMPLATE]);
    if (rows[0]?.ready === true) return;
    await timed("db.template-build", async () => {
      await root.query(`drop database if exists ${TEMPLATE} with (force)`); // una construcción interrumpida
      const template = new TestDatabase(TEMPLATE);
      await prepareProduct(template);
      await template.closePools();
      await root.query(`alter database ${TEMPLATE} with is_template true allow_connections false`);
      // Sin sesiones abiertas: CREATE DATABASE … TEMPLATE no copia una base en uso.
      await root.query("select pg_terminate_backend(pid) from pg_stat_activity where datname = $1", [TEMPLATE]);
    }, { file: testFile() });
  } finally {
    await root.end();
  }
}

/**
 * Copia de la plantilla. CREATE DATABASE copia el contenido de la base, pero no sus permisos: se vuelven a dar los
 * de la plantilla, que son los que dejó `roles.sql`, y se comprueba que coinciden. Las funciones revisadas se
 * comparan con sus candados, como al instalarlas.
 */
async function copyTemplate(db: TestDatabase): Promise<void> {
  const file = testFile();
  await ensureTemplate(db);
  const root = await db.root();
  try {
    await timed("db.copy", async () => root.query(`create database ${db.name} template ${TEMPLATE} strategy wal_log`), { file });
    await timed("db.acl", async () => {
      const { rows } = await root.query<{ grantee: string; privilege: string; grantable: boolean }>(
        `select case when a.grantee = 0 then 'public' else quote_ident(g.rolname) end grantee, a.privilege_type privilege, a.is_grantable grantable
           from pg_database d cross join aclexplode(d.datacl) with ordinality a left join pg_roles g on g.oid = a.grantee
          where d.datname = $1 order by a.ordinality`, [TEMPLATE]); // en su orden: el volcado de la base sale igual
      const { rows: [current] } = await root.query<{ empty: boolean }>("select datacl is null empty from pg_database where datname = $1", [TEMPLATE]);
      if (current?.empty === false) {
        await root.query(`revoke all on database ${db.name} from public, current_user`);
        for (const r of rows) await root.query(`grant ${r.privilege} on database ${db.name} to ${r.grantee}${r.grantable ? " with grant option" : ""}`);
      }
      const acl = `(select (datacl is null, array(select unnest(datacl)::text order by 1)) from pg_database where datname = $%s)`;
      const { rows: [same] } = await root.query<{ same: boolean }>(`select ${acl.replace("%s", "1")} = ${acl.replace("%s", "2")} same`, [db.name, TEMPLATE]);
      if (same?.same !== true) throw new Error(`Los permisos de ${db.name} no son los de la plantilla`);
    }, { file });
  } finally {
    await root.end();
  }
  await timed("db.check-functions", async () => checkFunctions(db.url("postgres"), await readLocks()), { file });
  db.origin = "template";
}

/** Las funciones revisadas de `access` y `guard`, como `db:install`. */
export async function installReviewedFunctions(db: TestDatabase): Promise<void> {
  for (const schema of ["access", "guard"] as const) {
    await timed(`db.install-${schema}`, async () => {
      const lock = await readLock(schema);
      await installFunctions({ connectionString: db.url("postgres"), schema, script: await readScript(schema), reviewedSha256: lock.scriptSha256, lock });
    }, { file: testFile() });
  }
}

/** Usuario global mínimo: las membresías exigen que exista. */
export async function addUser(db: TestDatabase, id: string = randomUUID()): Promise<string> {
  await db.admin("insert into auth.users (id, name, email) values ($1::uuid, 'Prueba', $1::text || '@prueba.invalid')", [id]);
  return id;
}

/** Carpeta temporal con la primera migración real y las que añada la prueba. */
export async function directoryWith(files: Record<string, string>): Promise<string> {
  const directory = mkdtempSync(join(tmpdir(), "saas-migrations-"));
  await copyFile(new URL("../../migrations/0001_tenancy.sql", import.meta.url), join(directory, "0001_tenancy.sql"));
  for (const [name, content] of Object.entries(files)) await writeFile(join(directory, name), content);
  return directory;
}

/** Transacción que siempre se revierte. Sirve para permisos temporales y defectos introducidos a propósito. */
export async function rolledBack<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    return await work(client);
  } finally {
    await client.query("rollback");
    client.release();
  }
}
