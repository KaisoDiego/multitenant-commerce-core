import { isIP } from "node:net";
import { AuthSecrets, loadEnvironment, Origins, PostgresUrl } from "@saas/http";
import { z } from "zod";

const list = (text: string) => text.split(",").map((s) => s.trim()).filter((s) => s !== "");
/** Dirección o rango: `10.0.0.0/8`. */
const isNetwork = (text: string) => /^[\da-fA-F:.]+(\/\d{1,3})?$/.test(text) && isIP(text.split("/")[0] ?? "") !== 0;

const EnvSchema = z.object({
  APP_ENV: z.enum(["development", "staging", "production"]),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug"]).default("info"),
  API_HOST: z.string().min(1).default("127.0.0.1"),
  API_PORT: z.coerce.number().int().min(0).max(65_535).default(3000),
  DATABASE_MAX_CONNECTIONS: z.coerce.number().int().min(1).max(100).default(10),
  DATABASE_URL: PostgresUrl,
  AUTH_DATABASE_URL: PostgresUrl,
  AUTH_SECRETS: AuthSecrets,
  ALLOWED_ORIGINS: Origins,
  TRUSTED_PROXIES: z.string().default("").transform(list).refine((networks) => networks.every(isNetwork)),
}).refine((e) => e.APP_ENV === "development" || e.ALLOWED_ORIGINS.every((o) => o.startsWith("https://")), { path: ["ALLOWED_ORIGINS"] });

export interface Config {
  env: "development" | "staging" | "production";
  logLevel: "fatal" | "error" | "warn" | "info" | "debug";
  host: string;
  port: number;
  /** Por credencial: la API abre dos grupos de conexiones. */
  databaseMaxConnections: number;
  allowedOrigins: string[];
  trustedProxies: string[];
  /** Separados de los parámetros (ENT-009 §13.4). No registrar. */
  secrets: { databaseUrl: string; authDatabaseUrl: string; authSecrets: { version: number; value: string }[] };
}

/** Credenciales de otros procesos: encontrarlas aquí es un error de despliegue (F1-B6, §4.1). */
const FOREIGN = ["PLATFORM_DATABASE_URL", "SUPPORT_DATABASE_URL", "MIGRATOR_DATABASE_URL", "ADMIN_DATABASE_URL"];

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const e = loadEnvironment(EnvSchema, env, FOREIGN);
  return {
    env: e.APP_ENV,
    logLevel: e.LOG_LEVEL,
    host: e.API_HOST,
    port: e.API_PORT,
    databaseMaxConnections: e.DATABASE_MAX_CONNECTIONS,
    allowedOrigins: e.ALLOWED_ORIGINS,
    trustedProxies: e.TRUSTED_PROXIES,
    secrets: { databaseUrl: e.DATABASE_URL, authDatabaseUrl: e.AUTH_DATABASE_URL, authSecrets: e.AUTH_SECRETS },
  };
}
