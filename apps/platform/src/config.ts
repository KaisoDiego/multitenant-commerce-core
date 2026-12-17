import { AuthSecrets, loadEnvironment, Origins, PostgresUrl } from "@saas/http";
import { z } from "zod";

/** No se configura: solo se llega desde el propio servidor, por un túnel (F1-B6, §4.1). */
export const HOST = "127.0.0.1";

const isLoopback = (origin: string) => URL.canParse(origin) && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(origin).hostname);

const EnvSchema = z.object({
  APP_ENV: z.enum(["development", "staging", "production"]),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug"]).default("info"),
  PLATFORM_PORT: z.coerce.number().int().min(0).max(65_535).default(3100),
  PLATFORM_MAX_CONNECTIONS: z.coerce.number().int().min(1).max(20).default(5),
  PLATFORM_DATABASE_URL: PostgresUrl,
  SUPPORT_DATABASE_URL: PostgresUrl,
  AUTH_DATABASE_URL: PostgresUrl,
  AUTH_SECRETS: AuthSecrets,
  /** Direcciones del extremo local del túnel, por ejemplo `http://localhost:3100`. */
  PLATFORM_ALLOWED_ORIGINS: Origins.refine((origins) => origins.every(isLoopback)),
});

export interface Config {
  env: "development" | "staging" | "production";
  logLevel: "fatal" | "error" | "warn" | "info" | "debug";
  port: number;
  /** Por credencial. */
  maxConnections: number;
  allowedOrigins: string[];
  /** Separados de los parámetros (ENT-009 §13.4). No registrar. */
  secrets: { platformUrl: string; supportUrl: string; authUrl: string; authSecrets: { version: number; value: string }[] };
}

/** La plataforma no alcanza datos de comercios como la API, ni migra, ni administra PostgreSQL. */
const FOREIGN = ["DATABASE_URL", "MIGRATOR_DATABASE_URL", "ADMIN_DATABASE_URL"];

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const e = loadEnvironment(EnvSchema, env, FOREIGN);
  return {
    env: e.APP_ENV, logLevel: e.LOG_LEVEL, port: e.PLATFORM_PORT, maxConnections: e.PLATFORM_MAX_CONNECTIONS, allowedOrigins: e.PLATFORM_ALLOWED_ORIGINS,
    secrets: { platformUrl: e.PLATFORM_DATABASE_URL, supportUrl: e.SUPPORT_DATABASE_URL, authUrl: e.AUTH_DATABASE_URL, authSecrets: e.AUTH_SECRETS },
  };
}
