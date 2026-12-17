/**
 * `pnpm test:db:block [archivos o filtros de Vitest]`: una pasada de `test:db` con intensidad reducida para el cierre
 * de bloque (nivel N2, D-KIT-087). Es la misma batería y la misma configuración que `pnpm test:db`, con
 * `SAAS_TEST_QUICK=1`: las cuatro pruebas de carga corren una muestra fija (ver `db/test/support/quick.ts`).
 *
 * Si el bloque cambia concurrencia, bloqueos, RLS o transacciones, N2 exige tres pasadas de `pnpm test:db` a intensidad
 * completa. El cierre de fase (N3) nunca usa este script.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const args = ["node_modules/vitest/vitest.mjs", "run", "--config", "vitest.db.config.ts", ...process.argv.slice(2)];
console.log("test:db con intensidad reducida (N2). No sustituye a las pasadas completas de un cierre de fase.");
process.exitCode = spawnSync(process.execPath, args, { cwd: ROOT, env: { ...process.env, SAAS_TEST_QUICK: "1" }, stdio: "inherit" }).status ?? 1;
