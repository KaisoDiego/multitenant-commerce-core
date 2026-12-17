import { randomBytes } from "node:crypto";
import { betterAuth } from "better-auth";
import { twoFactor } from "better-auth/plugins/two-factor";
import type { Pool } from "pg";

/** Solo nucleo y 2FA (P-008), sin cache de sesion en cookies (P-009). */
export function crearAuth(pool: Pool, baseURL: string) {
  return betterAuth({
    appName: "spike",
    baseURL,
    secret: randomBytes(32).toString("base64url"), // efimero: nunca se guarda
    database: pool,
    emailAndPassword: { enabled: true },
    session: { cookieCache: { enabled: false } },
    telemetry: { enabled: false },
    plugins: [twoFactor()],
  });
}
export type Auth = ReturnType<typeof crearAuth>;
