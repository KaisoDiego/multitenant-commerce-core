import { describeError } from "@saas/application";
import { createDatabase } from "@saas/db";
import { pino } from "pino";
import { type Config, loadConfig } from "./config.js";
import { startMonitor } from "./monitor.js";

function readConfig(): Config {
  try {
    return loadConfig(process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Configuración inválida");
    return process.exit(1);
  }
}

const config = readConfig();
const log = pino({ level: config.logLevel, base: { service: "worker" } });
const database = createDatabase({
  connectionString: config.secrets.databaseUrl,
  maxConnections: config.databaseMaxConnections,
  applicationName: "saas-worker",
  onIdleError: (error) => { log.error({ error: describeError(error) }, "idle database connection failed"); },
});
// Sin tareas todavía: pg-boss y los permisos de saas_worker llegan con la primera cola real.
const monitor = startMonitor({ dependencies: [database], log, intervalMs: 30_000, timeoutMs: 2_000 });
log.info("started");

let closing = false;
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  log.info({ signal }, "shutting down");
  await monitor.stop();
  await database.close();
}
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    shutdown(signal).catch((error: unknown) => {
      log.error({ error: describeError(error) }, "shutdown failed");
      process.exit(1);
    });
  });
}
