import { type BetterAuthOptions, betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { twoFactor } from "better-auth/plugins/two-factor";
import type { Kysely } from "kysely";
import type { AuthSchema } from "./schema.js";
import { type AuthSettings, PASSWORD_LENGTH } from "./settings.js";
import { emailKey, Throttle, TooManyAttempts } from "./throttle.js";

/** Sin uso. Se renueva como mucho una vez por hora. */
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const SESSION_REFRESH_SECONDS = 60 * 60;
/** Cabecera interna: la petición a Better Auth se construye desde cero, así que el cliente no puede fijarla. */
export const CLIENT_IP_HEADER = "x-saas-client-ip";
export const BASE_PATH = "/api/auth";
/** Únicas operaciones que crean una sesión con segundo factor. */
const SECOND_FACTOR_PATHS: readonly (string | undefined)[] = ["/two-factor/verify-totp", "/two-factor/verify-backup-code"];

/** Toda la configuración de Better Auth. Sus rutas no se publican (F1-B5, §2). */
export function configure(db: Kysely<AuthSchema>, settings: AuthSettings) {
  const throttle = new Throttle(db);
  return {
    appName: "SaaS Comercios",
    baseURL: settings.allowedOrigins[0] ?? "",
    basePath: BASE_PATH,
    trustedOrigins: [...settings.allowedOrigins],
    secrets: settings.secrets.map((s) => ({ ...s })),
    telemetry: { enabled: false },
    // Sus mensajes pueden llevar correos: se descartan y solo se conserva qué error fue.
    logger: { level: "error", log: () => { settings.onLibraryError(undefined); } },
    // Sin esto, su enrutador escribe el error completo en la consola, con los datos que lleve. Lo recoge quien llama.
    onAPIError: { throw: true },
    database: { db: db.withSchema("auth"), type: "postgres" },
    advanced: {
      database: { generateId: "uuid", validateSchema: false }, // lo compara una prueba, no cada arranque
      // Nombres distintos: a través del túnel, ambos procesos pueden compartir nombre de equipo en el navegador.
      cookiePrefix: settings.surface === "panel" ? "saas" : "saas-platform",
      useSecureCookies: settings.secureCookies,
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      disableOriginCheck: false,
      disableCSRFCheck: false,
    },
    user: {
      modelName: "users",
      fields: { emailVerified: "email_verified", createdAt: "created_at", updatedAt: "updated_at" },
    },
    session: {
      modelName: "sessions",
      fields: { userId: "user_id", ipAddress: "ip_address", userAgent: "user_agent", expiresAt: "expires_at", createdAt: "created_at", updatedAt: "updated_at" },
      additionalFields: {
        secondFactor: { type: "boolean", required: true, defaultValue: false, input: false, fieldName: "second_factor" },
        surface: { type: "string", required: true, defaultValue: settings.surface, input: false },
      },
      expiresIn: SESSION_SECONDS,
      updateAge: SESSION_REFRESH_SECONDS,
      cookieCache: { enabled: false }, // P-009: cada petición consulta la base
    },
    account: {
      modelName: "accounts",
      fields: {
        userId: "user_id", accountId: "account_id", providerId: "provider_id", accessToken: "access_token", refreshToken: "refresh_token", idToken: "id_token",
        accessTokenExpiresAt: "access_token_expires_at", refreshTokenExpiresAt: "refresh_token_expires_at", createdAt: "created_at", updatedAt: "updated_at",
      },
    },
    verification: { modelName: "verifications", fields: { expiresAt: "expires_at", createdAt: "created_at", updatedAt: "updated_at" } },
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: PASSWORD_LENGTH.min, maxPasswordLength: PASSWORD_LENGTH.max },
    // Por defecto, Better Auth solo los activa en producción y los guarda en memoria.
    rateLimit: { enabled: true, storage: "database", modelName: "rate_limits", fields: { lastRequest: "last_request" } },
    hooks: {
      // Después del límite por IP y antes de comprobar la contraseña: una IP ya frenada no gasta intentos de la cuenta.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/email") return;
        const body: unknown = ctx.body;
        if (typeof body !== "object" || body === null || !("email" in body) || typeof body.email !== "string") return;
        try {
          await throttle.begin(emailKey(body.email));
        } catch (error) {
          if (!(error instanceof TooManyAttempts)) throw error;
          throw new APIError("TOO_MANY_REQUESTS", { code: "ACCOUNT_THROTTLED", message: error.message, retryAfter: error.retryAfterSeconds });
        }
      }),
    },
    databaseHooks: {
      session: {
        create: {
          // Decide la operación, nunca los datos: al activar el factor, Better Auth copia los campos de la sesión anterior.
          before: async (session, context) => {
            const user = await db.selectFrom("auth.users").select("status").where("id", "=", session.userId).executeTakeFirst();
            // Con la misma respuesta que una contraseña incorrecta (F1-B6, §4.3). `authenticate` lo comprueba otra vez.
            if (user?.status !== "active") throw new APIError("UNAUTHORIZED", { code: "INVALID_EMAIL_OR_PASSWORD" });
            return { data: { ...session, secondFactor: SECOND_FACTOR_PATHS.includes(context?.path), surface: settings.surface } };
          },
        },
      },
    },
    plugins: [
      twoFactor({
        issuer: "SaaS Comercios",
        trustDeviceMaxAge: 0, // sin dispositivos de confianza (O-008); además, las rutas rechazan `trustDevice`
        twoFactorTable: "two_factors",
        accountLockout: { enabled: true, maxFailedAttempts: 10, durationSeconds: 15 * 60 },
        schema: {
          user: { fields: { twoFactorEnabled: "two_factor_enabled" } },
          twoFactor: {
            fields: {
              backupCodes: "backup_codes", userId: "user_id", failedVerificationCount: "failed_verification_count", lockedUntil: "locked_until",
            },
          },
        },
      }),
    ],
  } satisfies BetterAuthOptions;
}

export const createBetterAuth = (db: Kysely<AuthSchema>, settings: AuthSettings) => betterAuth(configure(db, settings));
