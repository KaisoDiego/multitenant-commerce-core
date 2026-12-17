import { z } from "zod";

const list = (text: string) => text.split(",").map((s) => s.trim()).filter((s) => s !== "");
const isOrigin = (text: string) => URL.canParse(text) && new URL(text).origin === text;

export const PostgresUrl = z.url({ protocol: /^postgres(ql)?$/ });

/** `2:clave-nueva,1:clave-anterior`. La primera es la vigente; las demás permiten cambiarla sin perder los segundos factores. */
export const AuthSecrets = z.string()
  .refine((text) => list(text).length > 0 && list(text).every((s) => /^\d+:.{32,}$/.test(s)))
  .transform((text) => list(text).map((s) => ({ version: Number(s.split(":")[0]), value: s.slice(s.indexOf(":") + 1) })))
  .refine((secrets) => new Set(secrets.map((s) => s.version)).size === secrets.length);

/** Orígenes exactos, separados por comas. */
export const Origins = z.string().transform(list).refine((origins) => origins.length > 0 && origins.every(isOrigin));

/**
 * Valida la configuración al iniciar. El error nombra las variables, nunca sus valores. `foreign` son las credenciales de
 * otros procesos: encontrarlas aquí es un error de despliegue (F1-B6, §4.1).
 */
export function loadEnvironment<T extends z.ZodType>(schema: T, env: NodeJS.ProcessEnv, foreign: readonly string[]): z.output<T> {
  const found = foreign.filter((name) => env[name] !== undefined);
  if (found.length > 0) throw new Error(`Credenciales que no corresponden a este proceso: ${found.join(", ")}`);
  const r = schema.safeParse(env);
  if (r.success) return r.data;
  const names = [...new Set(r.error.issues.map((i) => i.path.join(".")))];
  throw new Error(`Configuración inválida o ausente: ${names.join(", ")}`);
}
