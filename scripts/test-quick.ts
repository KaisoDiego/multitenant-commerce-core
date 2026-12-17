/**
 * `pnpm test:quick [referencia]`: nivel rápido del desarrollo diario (plan de optimización, O7, D-KIT-068).
 *
 * Ejecuta solo las pruebas relacionadas con lo cambiado desde la referencia (por defecto `main`), según el grafo de
 * módulos de Vitest (`--changed`): primero las unitarias y después las de base de datos, estas con `SAAS_TEST_QUICK=1`,
 * que reduce a una muestra fija las cuatro pruebas de carga (ver `db/test/support/quick.ts`).
 *
 * No sustituye a nada: antes de cada commit, `pnpm check`; en el cierre de bloque o de fase, lo que diga D-KIT-034.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const since = process.argv[2] ?? "main";
const vitest = (config: string, env: NodeJS.ProcessEnv): number => {
  const args = ["node_modules/vitest/vitest.mjs", "run", "--config", config, "--changed", since, "--passWithNoTests"];
  return spawnSync(process.execPath, args, { cwd: ROOT, env, stdio: "inherit" }).status ?? 1;
};

console.log(`Pruebas relacionadas con lo cambiado desde ${since}. No sustituye a pnpm check ni a las corridas de cierre.`);
const unit = vitest("vitest.config.ts", process.env);
const db = vitest("vitest.db.config.ts", { ...process.env, SAAS_TEST_QUICK: "1" });
process.exitCode = unit === 0 && db === 0 ? 0 : 1;
