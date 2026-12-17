import { describeError } from "@saas/application";
import { createAuth } from "@saas/auth";
import { createDatabase } from "@saas/db";
import { runProcess } from "@saas/http";
import { createApp } from "./app.js";
import { type Config, loadConfig } from "./config.js";

function readConfig(): Config {
  try {
    return loadConfig(process.env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Configuración inválida");
    return process.exit(1);
  }
}

const config = readConfig();
const pool = {
  maxConnections: config.databaseMaxConnections,
  onIdleError: (error: Error) => { app.log.error({ error: describeError(error) }, "idle database connection failed"); },
};
const database = createDatabase({
  ...pool, connectionString: config.secrets.databaseUrl, applicationName: "saas-api",
  onWarning: (error) => { app.log.warn({ error: describeError(error) }, "database operation retried or not recorded"); },
});
const auth = createAuth({
  pool: { ...pool, connectionString: config.secrets.authDatabaseUrl, applicationName: "saas-api-auth" },
  operations: database.accountOperations,
  secrets: config.secrets.authSecrets,
  surface: "panel",
  allowedOrigins: config.allowedOrigins,
  secureCookies: config.env !== "development",
  onEvent: (event) => { app.log[event.outcome === "error" ? "error" : "info"]({ auth: event }, "auth event"); },
});
const app = createApp({
  logLevel: config.logLevel,
  dependencies: [database, auth],
  identity: {
    auth, tenants: database.tenants, administration: database.administration, invitations: database.invitations, catalog: database.catalog, inventory: database.inventory,
    allowedOrigins: config.allowedOrigins,
  },
  trustedProxies: config.trustedProxies,
});

await runProcess({
  app, host: config.host, port: config.port,
  reconcile: async () => auth.reconcile(), // operaciones de cuenta que una caída dejó a medias (F1-B6, §6.5)
  close: async () => Promise.all([database.close(), auth.close()]),
});
