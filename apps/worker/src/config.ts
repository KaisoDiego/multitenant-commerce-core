import { z } from "zod";

const EnvSchema = z.object({
  APP_ENV: z.enum(["development", "staging", "production"]),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug"]).default("info"),
  DATABASE_MAX_CONNECTIONS: z.coerce.number().int().min(1).max(100).default(10),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
});

export interface Config {
  env: "development" | "staging" | "production";
  logLevel: "fatal" | "error" | "warn" | "info" | "debug";
  databaseMaxConnections: number;
  /** Separados de los parámetros (ENT-009 §13.4). No registrar. */
  secrets: { databaseUrl: string };
}

/** Credenciales de otros procesos: encontrarlas aquí es un error de despliegue (F1-B6, §4.1). */
const FOREIGN = ["AUTH_DATABASE_URL", "AUTH_SECRETS", "PLATFORM_DATABASE_URL", "SUPPORT_DATABASE_URL", "MIGRATOR_DATABASE_URL", "ADMIN_DATABASE_URL"];

/** Valida la configuración al iniciar. El error nombra las variables, nunca sus valores. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const foreign = FOREIGN.filter((name) => env[name] !== undefined);
  if (foreign.length > 0) throw new Error(`Credenciales que no corresponden a este proceso: ${foreign.join(", ")}`);
  const r = EnvSchema.safeParse(env);
  if (!r.success) {
    const names = [...new Set(r.error.issues.map((i) => i.path.join(".")))];
    throw new Error(`Configuración inválida o ausente: ${names.join(", ")}`);
  }
  const e = r.data;
  return { env: e.APP_ENV, logLevel: e.LOG_LEVEL, databaseMaxConnections: e.DATABASE_MAX_CONNECTIONS, secrets: { databaseUrl: e.DATABASE_URL } };
}
