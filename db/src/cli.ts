import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { migrate, postCheck } from "./migrator.js";
import { readMigrations } from "./migration-files.js";
import { checkFunctions, installFunctions, isReviewedSchema } from "./reviewed-functions.js";
import { readLock, readLocks, readScript } from "./reviewed-files.js";

const USAGE = `Uso:
  migrate [--to NOMBRE]          Aplica migraciones, por tramos. Usa MIGRATOR_DATABASE_URL y,
                                 para las de datos, MIGRATION_LOCK_TIMEOUT_MS.
  check                          Comprueba registro, RLS y funciones. Usa MIGRATOR_DATABASE_URL.
  install access|guard --sha256 HUELLA
                                 Instala las funciones revisadas de ese esquema. Usa ADMIN_DATABASE_URL.`;

const directory = fileURLToPath(new URL("../migrations", import.meta.url));

function env(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`Falta la variable ${name}`);
  return value;
}

/** Solo código y mensaje: los detalles de PostgreSQL pueden llevar valores de las filas. */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return "error desconocido";
  return "code" in error && typeof error.code === "string" ? `${error.code} ${error.message}` : error.message;
}

async function main(): Promise<number> {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { to: { type: "string" }, sha256: { type: "string" } } });
  switch (positionals[0]) {
    case "migrate": {
      const timeout = process.env["MIGRATION_LOCK_TIMEOUT_MS"];
      if (timeout !== undefined && !/^[1-9]\d*$/.test(timeout)) throw new Error("MIGRATION_LOCK_TIMEOUT_MS no es válida");
      const { error, evidence, ...report } = await migrate({
        connectionString: env("MIGRATOR_DATABASE_URL"), directory,
        ...(values.to === undefined ? {} : { to: values.to }),
        ...(timeout === undefined ? {} : { lockTimeoutMs: Number(timeout) }),
      });
      console.log(JSON.stringify({ ...report, ...(evidence ? { evidence } : {}), ...(error === undefined ? {} : { error: describe(error) }) }, null, 2));
      return error === undefined && report.problems.length === 0 && report.outcome !== "unknown" ? 0 : 1;
    }
    case "check": {
      const url = env("MIGRATOR_DATABASE_URL");
      const problems = await postCheck(url, await readMigrations(directory));
      await checkFunctions(url, await readLocks());
      for (const p of problems) console.error(p);
      if (problems.length === 0) console.log("Sin problemas.");
      return problems.length === 0 ? 0 : 1;
    }
    case "install": {
      const schema = positionals[1];
      if (!isReviewedSchema(schema)) throw new Error("Falta el esquema: access o guard");
      if (values.sha256 === undefined) throw new Error("Falta --sha256 con la huella revisada");
      const { previous } = await installFunctions({
        connectionString: env("ADMIN_DATABASE_URL"), schema, script: await readScript(schema), reviewedSha256: values.sha256, lock: await readLock(schema),
      });
      console.log(JSON.stringify({ installed: true, previous }, null, 2));
      return 0;
    }
    case undefined:
    default:
      console.error(USAGE);
      return 2;
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(describe(error));
  process.exitCode = 1;
}
