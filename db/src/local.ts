import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseEnv, promisify } from "node:util";
import { Client } from "pg";
import { migrate } from "./migrator.js";
import { readLock, readScript } from "./reviewed-files.js";
import { installFunctions } from "./reviewed-functions.js";
import { localTarget } from "./local-target.js";

/**
 * Base de DESARROLLO en un contenedor propio. No usa ni toca otras instancias de PostgreSQL, y no
 * sirve para ningún servidor: allí la instalación de funciones exige una autorización aparte.
 * Contenedor, volumen y puerto: `local-target.ts`.
 */
const target = (() => {
  try {
    return localTarget(process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "configuración no válida");
    return process.exit(2);
  }
})();
const NAME = target.name;
const PORT = target.port;
const IMAGE = "postgres:18-alpine";
const DATABASE = "saas_dev";

const path = (relative: string) => fileURLToPath(new URL(`../${relative}`, import.meta.url));
const root = (file: string) => fileURLToPath(new URL(`../../${file}`, import.meta.url));
const run = promisify(execFile);
const docker = async (args: string[], env: Record<string, string> = {}) => (await run("docker", args, { env: { ...process.env, ...env } })).stdout.trim();
const url = (user: string, password: string) => `postgresql://${user}:${password}@127.0.0.1:${String(PORT)}/${DATABASE}`;

const password = () => randomBytes(24).toString("hex");
const containerExists = async () => (await docker(["ps", "-aq", "--filter", `name=^${NAME}$`])) !== "";

async function waitForServer(connectionString: string): Promise<void> {
  for (let i = 0; ; i++) {
    const client = new Client({ connectionString, connectionTimeoutMillis: 2_000 });
    client.on("error", () => undefined);
    try {
      await client.connect();
      await client.end();
      return;
    } catch (error) {
      await client.end().catch(() => undefined);
      if (i >= 60) throw error;
      await new Promise((r) => { setTimeout(r, 500); });
    }
  }
}

const header = "# Generado por pnpm db:local up. Solo desarrollo local. Excluido de Git.\n";
/** Sin nadie más conectado, basta una espera corta. */
const LOCK_TIMEOUT_MS = 5_000;

/** Lo que la API necesita para la autenticación. Aparte de `.env`, que no se sobrescribe, para poder añadirlo a una base anterior. */
const AUTH_FILE = ".env.auth";
const authFile = (authPassword: string) =>
  `${header}AUTH_DATABASE_URL=${url("saas_auth", authPassword)}\nAUTH_SECRETS=1:${randomBytes(32).toString("hex")}\nALLOWED_ORIGINS=http://localhost:5173\n`;

/** Comando de cuentas y publicación de checkpoints. La API no la carga y se niega a arrancar si la encuentra. */
const PLATFORM_FILE = ".env.platform";
const platformFile = (platformPassword: string) => `${header}PLATFORM_DATABASE_URL=${url("saas_platform", platformPassword)}\n`;

/** Lo que solo usa `apps/platform`. Con `.env.platform` y `.env.auth` completa su configuración. */
const SUPPORT_FILE = ".env.support";
const supportFile = (supportPassword: string) =>
  `${header}APP_ENV=development\nLOG_LEVEL=info\nPLATFORM_PORT=3100\nPLATFORM_ALLOWED_ORIGINS=http://localhost:3100\nSUPPORT_DATABASE_URL=${url("saas_support", supportPassword)}\n`;

/** Una credencial por archivo. La API carga dos, `.env` y `.env.auth`; ningún otro proceso carga la de otro. */
function envFiles(passwords: Record<"postgres" | "saas_migrator" | "saas_app" | "saas_worker" | "saas_auth" | "saas_platform" | "saas_support", string>): Record<string, string> {
  const process = `${header}APP_ENV=development\nLOG_LEVEL=info\nDATABASE_MAX_CONNECTIONS=10\n`;
  return {
    ".env": `${process}API_HOST=127.0.0.1\nAPI_PORT=3000\nDATABASE_URL=${url("saas_app", passwords.saas_app)}\n`,
    ".env.worker": `${process}DATABASE_URL=${url("saas_worker", passwords.saas_worker)}\n`,
    ".env.migrator": `${header}MIGRATOR_DATABASE_URL=${url("saas_migrator", passwords.saas_migrator)}\nMIGRATION_LOCK_TIMEOUT_MS=${String(LOCK_TIMEOUT_MS)}\n`,
    [AUTH_FILE]: authFile(passwords.saas_auth),
    [PLATFORM_FILE]: platformFile(passwords.saas_platform),
    [SUPPORT_FILE]: supportFile(passwords.saas_support),
    ".env.admin": `${header}ADMIN_DATABASE_URL=${url("postgres", passwords.postgres)}\n`,
  };
}

async function setUpRoles(admin: string, passwords: Record<string, string>): Promise<void> {
  const client = new Client({ connectionString: admin });
  await client.connect();
  try {
    await client.query(await readFile(path("admin/roles.sql"), "utf8"));
    for (const [role, value] of Object.entries(passwords)) await client.query(`ALTER ROLE ${role} PASSWORD '${value}'`);
  } finally {
    await client.end();
  }
}

async function applyMigrations(connectionString: string): Promise<void> {
  const report = await migrate({ connectionString, directory: path("migrations"), lockTimeoutMs: LOCK_TIMEOUT_MS });
  if (!["applied", "nothing_pending"].includes(report.outcome) || report.problems.length > 0) {
    const reason = report.error instanceof Error ? report.error.message : report.problems.join("; ");
    throw new Error(`La migración se detuvo en ${report.stoppedAt?.join(", ") ?? "la comprobación posterior"}: ${reason}`);
  }
}

async function installReviewedFunctions(admin: string): Promise<void> {
  for (const schema of ["access", "guard"] as const) {
    const lock = await readLock(schema);
    await installFunctions({ connectionString: admin, schema, script: await readScript(schema), reviewedSha256: lock.scriptSha256, lock });
  }
}

const credential = async (file: string, name: string): Promise<string> => {
  const value = existsSync(root(file)) ? parseEnv(await readFile(root(file), "utf8"))[name] : undefined;
  if (value === undefined) throw new Error(`Falta ${name} en ${file}`);
  // Los `.env` de esta carpeta pueden ser de otra base local: nunca se usan contra una que no es la suya.
  if (new URL(value).port !== String(PORT)) throw new Error(`${file} es de otra base local, no de la del puerto ${String(PORT)}. No se cambia nada`);
  return value;
};

/** Base creada por un bloque anterior: añade los roles, esquemas, migraciones y funciones que falten, sin tocar los datos. */
async function upgrade(): Promise<void> {
  const admin = await credential(".env.admin", "ADMIN_DATABASE_URL");
  const migrator = await credential(".env.migrator", "MIGRATOR_DATABASE_URL");
  const missing = ([[AUTH_FILE, "saas_auth", authFile], [PLATFORM_FILE, "saas_platform", platformFile], [SUPPORT_FILE, "saas_support", supportFile]] as const)
    .filter(([file]) => !existsSync(root(file))).map(([file, role, content]) => ({ file, role, content, password: password() }));
  await waitForServer(admin);
  await setUpRoles(admin, Object.fromEntries(missing.map((m) => [m.role, m.password])));
  await applyMigrations(migrator);
  await installReviewedFunctions(admin);
  for (const m of missing) await writeFile(root(m.file), m.content(m.password), { flag: "wx", mode: 0o600 });
  console.log(`Base actualizada.${missing.length > 0 ? ` Credenciales nuevas en ${missing.map((m) => m.file).join(", ")}.` : ""}`);
}

async function create(): Promise<void> {
  const passwords = { postgres: password(), saas_migrator: password(), saas_app: password(), saas_worker: password(), saas_auth: password(), saas_platform: password(), saas_support: password() };
  const files = envFiles(passwords);
  const existing = Object.keys(files).filter((f) => existsSync(root(f)));
  if (existing.length > 0) throw new Error(`Ya existen ${existing.join(", ")}. No se sobrescriben: moverlos o borrarlos antes.`);
  if ((await docker(["volume", "ls", "-q", "--filter", `name=^${NAME}$`])) !== "") {
    throw new Error(`Ya existe el volumen ${NAME}, quizá con datos. Borrarlo a mano si no hacen falta.`);
  }
  await docker(["volume", "create", NAME]);
  try {
    // La clave viaja por el entorno y no por la línea de comandos, que otros procesos pueden leer.
    await docker(["run", "-d", "--name", NAME, "-p", `127.0.0.1:${String(PORT)}:5432`, "-v", `${NAME}:/var/lib/postgresql`,
      "-e", "POSTGRES_PASSWORD", "-e", `POSTGRES_DB=${DATABASE}`, IMAGE], { POSTGRES_PASSWORD: passwords.postgres });
    const admin = url("postgres", passwords.postgres);
    await waitForServer(admin);
    const { postgres: _, ...roles } = passwords;
    await setUpRoles(admin, roles);
    await applyMigrations(url("saas_migrator", passwords.saas_migrator));
    await installReviewedFunctions(admin);
    // "wx": falla si el archivo apareció mientras tanto.
    for (const [file, content] of Object.entries(files)) await writeFile(root(file), content, { flag: "wx", mode: 0o600 });
  } catch (error) {
    // Solo se borra lo que acaba de crear esta misma ejecución.
    await docker(["rm", "-f", NAME]).catch(() => undefined);
    await docker(["volume", "rm", NAME]).catch(() => undefined);
    throw error;
  }
  console.log(`Base lista en 127.0.0.1:${String(PORT)}. Credenciales en ${Object.keys(files).join(", ")}.`);
}

async function main(): Promise<number> {
  const command = process.argv[2];
  if (command === "up") {
    if (await containerExists()) {
      await docker(["start", NAME]);
      await upgrade();
    } else {
      await create();
    }
    return 0;
  }
  if (command === "down") {
    if (await containerExists()) await docker(["stop", NAME]);
    console.log("Contenedor detenido. Los datos se conservan.");
    return 0;
  }
  console.error("Uso: pnpm db:local up | down");
  return 2;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(error instanceof Error ? error.message : "error desconocido");
  process.exitCode = 1;
}
