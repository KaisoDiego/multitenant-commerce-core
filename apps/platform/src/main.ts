import { describeError } from "@saas/application";
import { createAccountAdmin, createAuth } from "@saas/auth";
import { createPlatformDatabase } from "@saas/db";
import { runProcess } from "@saas/http";
import { createPlatform } from "./app.js";
import { type Config, HOST, loadConfig } from "./config.js";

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
  maxConnections: config.maxConnections,
  onIdleError: (error: Error) => { app.log.error({ error: describeError(error) }, "idle database connection failed"); },
};
const onWarning = (error: unknown) => { app.log.warn({ error: describeError(error) }, "database operation retried or not recorded"); };
const database = createPlatformDatabase({
  ...pool, platformUrl: config.secrets.platformUrl, supportUrl: config.secrets.supportUrl, applicationName: "saas-platform", onWarning,
});
const authPool = { ...pool, connectionString: config.secrets.authUrl, applicationName: "saas-platform-auth" };
const auth = createAuth({
  pool: authPool, operations: database.accountOperations, secrets: config.secrets.authSecrets, surface: "platform",
  allowedOrigins: config.allowedOrigins,
  secureCookies: config.env !== "development",
  onEvent: (event) => { app.log[event.outcome === "error" ? "error" : "info"]({ auth: event }, "auth event"); },
});
const accounts = createAccountAdmin({ pool: authPool, operations: database.accountOperations, onError: onWarning });
const app = createPlatform({ logLevel: config.logLevel, auth, accounts, database, allowedOrigins: config.allowedOrigins });

await runProcess({
  app, host: HOST, port: config.port,
  reconcile: async () => (await accounts.reconcile()).length + (await database.support.reconcile()),
  close: async () => Promise.all([database.close(), auth.close(), accounts.close()]),
});
