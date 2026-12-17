import { randomUUID } from "node:crypto";
import type { AccountOperations, AuthenticatedUser, Dependency, ErrorDescription, NewOperation, UserStates } from "@saas/application";
import { describeError, trustAuthenticatedUser } from "@saas/application";
import { openPool, type PoolOptions } from "@saas/db";
import { DomainError } from "@saas/domain";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { Kysely, PostgresDialect, sql } from "kysely";
import { z } from "zod";
import {
  accountAdmin, type AccountAdmin, closeSessions, CREDENTIAL, forgetConfirmations, insertAccount, RECONCILE_AFTER_SECONDS, removeSecondFactor, setPassword,
} from "./accounts.js";
import { settle, TrackedOperations } from "./operations.js";
import { BASE_PATH, CLIENT_IP_HEADER, createBetterAuth } from "./options.js";
import type { AuthSchema } from "./schema.js";
import type { AuthSettings } from "./settings.js";
import { emailKey, Throttle, TooManyAttempts } from "./throttle.js";

/** Lo único de la petición que llega a la autenticación. */
export interface Client {
  cookie: string | undefined;
  origin: string | undefined;
  userAgent: string | undefined;
  /** Calculada por la API con sus proxies de confianza. */
  ip: string;
  /** Identificador que el servidor dio a la petición. Queda en la auditoría. */
  requestId: string;
}

export interface Session {
  /** Única forma de obtener un usuario de confianza en la API. */
  readonly user: AuthenticatedUser;
  readonly sessionId: string;
  readonly name: string;
  readonly email: string;
  /** Si la cuenta lo tiene activo. Si ESTA sesión lo pasó, está en `user.secondFactor`. */
  readonly secondFactorEnabled: boolean;
}

export interface OpenSession {
  id: string;
  current: boolean;
  createdAt: Date;
  lastUsedAt: Date;
  ipAddress: string | null;
  userAgent: string | null;
}

export type SecondFactorCode = { method: "totp" | "backup_code"; code: string };

/** Cookies que la API debe enviar, completas. Contienen el secreto de la sesión: no registrar. */
export interface WithCookies<T> { value: T; cookies: string[] }

/** Evento propio para los registros: sin correos, contraseñas, códigos ni cookies. */
export interface AuthEvent {
  operation: string;
  outcome: "ok" | "denied" | "throttled" | "error";
  userId?: string;
  reason?: string;
  error?: ErrorDescription;
}

export interface Auth extends Dependency {
  authenticate(client: Client): Promise<WithCookies<Session | undefined>>;
  signIn(client: Client, input: { email: string; password: string }): Promise<WithCookies<"signed_in" | "second_factor_required">>;
  secondFactor(client: Client, input: SecondFactorCode): Promise<WithCookies<undefined>>;
  signOut(client: Client): Promise<WithCookies<undefined>>;
  sessions(client: Client): Promise<OpenSession[]>;
  revokeSession(client: Client, id: string): Promise<void>;
  revokeOtherSessions(client: Client): Promise<void>;
  changePassword(client: Client, input: { currentPassword: string; newPassword: string }): Promise<void>;
  enroll(client: Client, input: { password: string }): Promise<{ totpUri: string; backupCodes: string[] }>;
  activate(client: Client, input: { code: string }): Promise<WithCookies<undefined>>;
  regenerateBackupCodes(client: Client, input: { password: string }): Promise<string[]>;
  resetSecondFactor(client: Client, input: SecondFactorCode & { password: string }): Promise<WithCookies<undefined>>;
  /** Confirma la identidad de ESTA sesión durante diez minutos (F1-B6, §2.2). */
  confirm(client: Client, input: { password: string; secondFactor?: SecondFactorCode | undefined }): Promise<void>;
  /**
   * Crea la cuenta de una persona invitada. `begin` comprueba la invitación y deja la intención; si responde falso, no se crea.
   * Falso también si el correo ya tiene cuenta: quien llama responde lo mismo en ambos casos.
   */
  createInvitedAccount(
    input: { email: string; name: string; password: string }, begin: (operation: { operationId: string; userId: string }) => Promise<boolean>,
  ): Promise<{ userId: string } | undefined>;
  /** Nombre y correo declarado. Quien llama debe haber comprobado antes que puede verlos. */
  profiles(userIds: readonly string[]): Promise<Map<string, { name: string; email: string }>>;
  /** Termina las operaciones de cuenta de la API que quedaron a medias. Devuelve cuántas. */
  reconcile(olderThanSeconds?: number): Promise<number>;
  close(): Promise<void>;
}

export interface AuthOptions extends Omit<AuthSettings, "onLibraryError"> {
  pool: PoolOptions;
  /** Intención y resultado de cada operación, en la base comercial. */
  operations: AccountOperations;
  onEvent: (event: AuthEvent) => void;
}

const denied = (code: string, message: string, options?: ErrorOptions) => new DomainError("authentication_error", code, message, options);
const notAuthenticated = () => denied("not_authenticated", "Inicia sesión para continuar.");
const invalidCode = () => denied("invalid_code", "El código no es válido.");
const signInAgain = () => denied("second_factor_expired", "El inicio de sesión caducó. Vuelve a empezar.");
const conflict = (code: string, message: string) => new DomainError("state_conflict", code, message);

/** Respuesta de error de Better Auth. Solo se usa su código: el mensaje no sale de aquí. */
const Failure = z.object({ code: z.string().default(""), retryAfter: z.number().optional() });
const SignedIn = z.object({ twoFactorRedirect: z.boolean().optional(), user: z.object({ id: z.string() }).optional() });
const Verified = z.object({ user: z.object({ id: z.string() }) });
const Enrolled = z.object({ totpURI: z.string(), backupCodes: z.array(z.string()).min(1) });
const NewCodes = z.object({ backupCodes: z.array(z.string()).min(1) });

type Reply = { ok: true; body: unknown; cookies: string[] } | { ok: false; code: string; body: unknown; cookies: string[] };

const unexpected = (reply: Reply & { ok: false }) => new Error(`Respuesta no prevista de Better Auth: ${reply.code}`);

const codePath = (method: SecondFactorCode["method"]) => (method === "totp" ? "/two-factor/verify-totp" : "/two-factor/verify-backup-code");

const newOperation = (client: Client, userId: string, action: NewOperation["action"]): NewOperation =>
  ({ id: randomUUID(), action, userId, actorId: userId, requestId: client.requestId });

export function createAuth(options: AuthOptions): Auth {
  const db = new Kysely<AuthSchema>({ dialect: new PostgresDialect({ pool: openPool(options.pool) }) });
  const onLibraryError: AuthSettings["onLibraryError"] = (error) => {
    options.onEvent({ operation: "library", outcome: "error", ...(error ? { error } : {}) });
  };
  const library = createBetterAuth(db, { ...options, onLibraryError });
  const throttle = new Throttle(db);
  const tracked = new TrackedOperations(db, options.operations, (error) => {
    options.onEvent({ operation: "account_operation", outcome: "error", error: describeError(error) });
  });

  /** Solo pasan las cookies indicadas: ni la de dispositivo de confianza ni ninguna otra llegan a Better Auth. */
  async function cookieHeader(client: Client, which: "session" | "two_factor" | "none"): Promise<string> {
    if (which === "none" || client.cookie === undefined) return "";
    const context = await library.$context;
    const name = which === "session" ? context.authCookies.sessionToken.name : context.createAuthCookie("two_factor").name;
    return client.cookie.split(";").map((c) => c.trim()).filter((c) => c.startsWith(`${name}=`)).join("; ");
  }

  /** Llama al manejador, no a las funciones internas: los límites de intentos por IP solo están ahí. */
  async function call(client: Client, path: string, body: Record<string, unknown>, which: "session" | "two_factor" | "none"): Promise<Reply> {
    const headers = new Headers({ "content-type": "application/json", [CLIENT_IP_HEADER]: client.ip });
    const cookie = await cookieHeader(client, which);
    if (cookie !== "") headers.set("cookie", cookie);
    if (client.origin !== undefined) headers.set("origin", client.origin);
    if (client.userAgent !== undefined) headers.set("user-agent", client.userAgent.slice(0, 500));
    const request = new Request(`${options.allowedOrigins[0] ?? ""}${BASE_PATH}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
    const response = await library.handler(request).catch((error: unknown) => {
      onLibraryError(describeError(error));
      return undefined;
    });
    if (response === undefined || response.status >= 500) throw new Error("Better Auth respondió con un error interno");
    const cookies = response.headers.getSetCookie();
    const payload: unknown = await response.json();
    if (response.ok) return { ok: true, body: payload, cookies };
    const { code, retryAfter } = Failure.parse(payload);
    if (response.status === 429) {
      // Los bloqueos del segundo factor no indican cuánto falta: duran 15 minutos como máximo.
      const wait = retryAfter ?? Number(response.headers.get("x-retry-after") ?? (code === "ACCOUNT_TEMPORARILY_LOCKED" ? 15 * 60 : 1));
      throw new TooManyAttempts(wait);
    }
    return { ok: false, code, body: payload, cookies };
  }

  async function authenticate(client: Client): Promise<WithCookies<Session | undefined>> {
    const cookie = await cookieHeader(client, "session");
    if (cookie === "") return { value: undefined, cookies: [] };
    const { headers, response } = await library.api.getSession({ headers: new Headers({ cookie }), returnHeaders: true });
    const cookies = headers.getSetCookie();
    if (response === null) return { value: undefined, cookies };
    const { session, user } = response;
    const secondFactorEnabled = user.twoFactorEnabled === true;
    // Creada mientras se activaba el factor, o previa a él: no vale, sea cual sea el rol (F1-B5, §3.2).
    if (secondFactorEnabled && !session.secondFactor) return { value: undefined, cookies: [] };
    // Manda el estado de la cuenta, no que exista la sesión (F1-B6, §4.3). El plazo lo mide PostgreSQL.
    const state = await db.selectFrom("auth.sessions as s").innerJoin("auth.users as u", "u.id", "s.user_id")
      .select(["u.status", "s.surface", sql<boolean>`coalesce(s.confirmed_at > now() - interval '10 minutes', false)`.as("confirmed")])
      .where("s.id", "=", session.id).where("u.id", "=", user.id).executeTakeFirst();
    if (state?.status !== "active" || state.surface !== options.surface) return { value: undefined, cookies: [] };
    return {
      value: {
        user: trustAuthenticatedUser(user.id, { secondFactor: session.secondFactor, identityConfirmed: state.confirmed }),
        sessionId: session.id, name: user.name, email: user.email, secondFactorEnabled,
      },
      cookies,
    };
  }

  async function required(client: Client, note: Note): Promise<Session> {
    const { value } = await authenticate(client);
    if (value === undefined) throw notAuthenticated();
    note.userId = value.user.userId;
    return value;
  }

  /** Pide otra vez la contraseña. También con espera: una sesión robada no sirve para adivinarla. */
  async function confirmPassword(userId: string, password: string): Promise<string> {
    const key = `reauth:${userId}`;
    await throttle.begin(key);
    const account = await db.selectFrom("auth.accounts").select("password").where("user_id", "=", userId).where("provider_id", "=", CREDENTIAL).executeTakeFirst();
    if (typeof account?.password !== "string" || !(await verifyPassword({ hash: account.password, password }))) {
      throw denied("invalid_password", "La contraseña no es correcta.");
    }
    await throttle.clear(key);
    return account.password;
  }

  /** Con sesión abierta, Better Auth no cuenta los códigos fallidos: los frena esta espera. */
  async function checkCode(client: Client, userId: string, input: SecondFactorCode): Promise<void> {
    const key = `code:${userId}`;
    await throttle.begin(key);
    const reply = await call(client, codePath(input.method), { code: input.code }, "session");
    if (!reply.ok) throw invalidCode();
    await throttle.clear(key);
  }

  /** Lo vencido contiene direcciones IP: se borra al entrar alguien, sin tarea aparte. */
  async function purge(): Promise<void> {
    await db.deleteFrom("auth.sessions").where("expires_at", "<", sql<Date>`now()`).execute();
    await db.deleteFrom("auth.verifications").where("expires_at", "<", sql<Date>`now()`).execute();
    await db.deleteFrom("auth.login_attempts").where("updated_at", "<", sql<Date>`now() - interval '1 day'`).execute();
  }

  type Note = { userId?: string };
  async function record<T>(operation: string, work: (note: Note) => Promise<T>): Promise<T> {
    const note: Note = {};
    try {
      const result = await work(note);
      options.onEvent({ operation, outcome: "ok", ...note });
      return result;
    } catch (error) {
      if (error instanceof TooManyAttempts) options.onEvent({ operation, outcome: "throttled", ...note });
      else if (error instanceof DomainError) options.onEvent({ operation, outcome: "denied", reason: error.code, ...note });
      else options.onEvent({ operation, outcome: "error", ...note }); // el detalle lo registra quien lo reciba
      throw error;
    }
  }

  return {
    name: "auth-database",
    async check() { await sql`select 1`.execute(db); },
    async close() { await db.destroy(); },
    authenticate,

    signIn: async (client, input) => record("sign_in", async (note) => {
      const reply = await call(client, "/sign-in/email", { email: input.email, password: input.password }, "none");
      // Igual exista o no la cuenta.
      if (!reply.ok) throw denied("invalid_credentials", "El correo o la contraseña no son correctos.");
      await throttle.clear(emailKey(input.email));
      await purge();
      const body = SignedIn.parse(reply.body);
      if (body.user) note.userId = body.user.id;
      return { value: body.twoFactorRedirect === true ? "second_factor_required" : "signed_in", cookies: reply.cookies };
    }),

    // Sin la cookie de sesión: con ella, Better Auth no contaría los fallos.
    secondFactor: async (client, input) => record("second_factor", async (note) => {
      const reply = await call(client, codePath(input.method), { code: input.code }, "two_factor");
      if (!reply.ok) throw ["INVALID_CODE", "INVALID_BACKUP_CODE"].includes(reply.code) ? invalidCode() : signInAgain();
      note.userId = Verified.parse(reply.body).user.id;
      return { value: undefined, cookies: reply.cookies };
    }),

    signOut: async (client) => record("sign_out", async (note) => {
      const { value } = await authenticate(client);
      if (value) note.userId = value.user.userId;
      const reply = await call(client, "/sign-out", {}, "session");
      if (!reply.ok) throw unexpected(reply);
      return { value: undefined, cookies: reply.cookies };
    }),

    sessions: async (client) => record("list_sessions", async (note) => {
      const { user, sessionId } = await required(client, note);
      const rows = await db.selectFrom("auth.sessions")
        .select(["id", "created_at", "updated_at", "ip_address", "user_agent"])
        .where("user_id", "=", user.userId).where("expires_at", ">", sql<Date>`now()`).orderBy("updated_at", "desc").execute();
      return rows.map((r) => ({
        id: r.id, current: r.id === sessionId, createdAt: r.created_at, lastUsedAt: r.updated_at, ipAddress: r.ip_address, userAgent: r.user_agent,
      }));
    }),

    revokeSession: async (client, id) => record("revoke_session", async (note) => {
      const { user } = await required(client, note);
      const { numDeletedRows } = await db.deleteFrom("auth.sessions").where("id", "=", id).where("user_id", "=", user.userId).executeTakeFirstOrThrow();
      if (numDeletedRows === 0n) throw new DomainError("not_found", "session_not_found", "Esa sesión no existe.");
    }),

    revokeOtherSessions: async (client) => record("revoke_other_sessions", async (note) => {
      const { user, sessionId } = await required(client, note);
      await closeSessions(db, user.userId, sessionId);
    }),

    // No usa la ruta de Better Auth: al cerrar las demás sesiones crea una nueva, que perdería la marca de segundo factor.
    changePassword: async (client, input) => record("change_password", async (note) => {
      const { user, sessionId } = await required(client, note);
      await confirmPassword(user.userId, input.currentPassword);
      const hash = await hashPassword(input.newPassword);
      await tracked.change(newOperation(client, user.userId, "account.password_changed"), async (trx) => setPassword(trx, user.userId, hash, sessionId));
    }),

    enroll: async (client, input) => record("enroll_second_factor", async (note) => {
      const { user, secondFactorEnabled } = await required(client, note);
      if (secondFactorEnabled) throw conflict("second_factor_already_active", "El segundo factor ya está activo.");
      await confirmPassword(user.userId, input.password);
      const reply = await call(client, "/two-factor/enable", { password: input.password, method: "totp" }, "session");
      if (!reply.ok) throw reply.code === "TOTP_ALREADY_ENABLED" ? conflict("second_factor_already_active", "El segundo factor ya está activo.") : unexpected(reply);
      const body = Enrolled.parse(reply.body);
      return { totpUri: body.totpURI, backupCodes: body.backupCodes };
    }),

    activate: async (client, input) => record("activate_second_factor", async (note) => {
      const { user, secondFactorEnabled } = await required(client, note);
      if (secondFactorEnabled) throw conflict("second_factor_already_active", "El segundo factor ya está activo.");
      // Antes de anotar la intención: probar códigos no puede llenar la auditoría.
      const key = `code:${user.userId}`;
      await throttle.begin(key);
      const cookies = await tracked.byLibrary(newOperation(client, user.userId, "account.second_factor_activated"), async () => {
        const reply = await call(client, "/two-factor/verify-totp", { code: input.code }, "session");
        if (reply.ok) return { done: reply.cookies };
        if (reply.code === "INVALID_CODE") return { rejected: invalidCode() };
        if (reply.code === "TOTP_NOT_ENABLED") return { rejected: conflict("second_factor_not_enrolled", "Primero solicita la clave del segundo factor.") };
        return { rejected: signInAgain() };
      }, async (trx) => {
        await forgetConfirmations(trx, user.userId);
        // O-007. Antes de activarlo no podía haber sesiones marcadas, así que las demás son las que no lo están.
        await trx.deleteFrom("auth.sessions").where("user_id", "=", user.userId).where("second_factor", "=", false).execute();
      });
      await throttle.clear(key);
      return { value: undefined, cookies };
    }),

    regenerateBackupCodes: async (client, input) => record("regenerate_backup_codes", async (note) => {
      const { user } = await withSecondFactor(client, note);
      await confirmPassword(user.userId, input.password);
      return tracked.byLibrary(newOperation(client, user.userId, "account.backup_codes_regenerated"), async () => {
        const reply = await call(client, "/two-factor/generate-backup-codes", { password: input.password }, "session");
        return reply.ok ? { done: NewCodes.parse(reply.body).backupCodes } : { rejected: unexpected(reply) };
      }, async (trx) => forgetConfirmations(trx, user.userId));
    }),

    resetSecondFactor: async (client, input) => record("reset_second_factor", async (note) => {
      const { user } = await withSecondFactor(client, note);
      await confirmPassword(user.userId, input.password);
      await checkCode(client, user.userId, input);
      await tracked.change(newOperation(client, user.userId, "account.second_factor_removed"), async (trx) => removeSecondFactor(trx, user.userId));
      return { value: undefined, cookies: (await authenticate(client)).cookies }; // ya no hay sesión: borra la cookie
    }),

    confirm: async (client, input) => record("confirm_identity", async (note) => {
      const { user, sessionId } = await required(client, note);
      const state = (trx: Kysely<AuthSchema>) => trx.selectFrom("auth.users").where("id", "=", user.userId)
        .select(["two_factor_enabled", "status", sql<string>`updated_at::text`.as("version")]); // como texto: Date pierde los microsegundos
      const before = await state(db).executeTakeFirst();
      if (before === undefined) throw notAuthenticated();
      if (before.two_factor_enabled && input.secondFactor === undefined) throw denied("second_factor_code_required", "Indica también el código del segundo factor.");
      if (!before.two_factor_enabled && input.secondFactor !== undefined) throw conflict("second_factor_not_active", "El segundo factor no está activo.");
      const hash = await confirmPassword(user.userId, input.password);
      if (input.secondFactor !== undefined) await checkCode(client, user.userId, input.secondFactor);
      // Con las filas bloqueadas, la contraseña y el factor deben seguir siendo los que se acaban de comprobar.
      await db.transaction().execute(async (trx) => {
        const now = await state(trx).forNoKeyUpdate().executeTakeFirst();
        const account = await trx.selectFrom("auth.accounts").select("password").where("user_id", "=", user.userId).where("provider_id", "=", CREDENTIAL)
          .forNoKeyUpdate().executeTakeFirst();
        if (now?.status !== "active" || now.two_factor_enabled !== before.two_factor_enabled || now.version !== before.version || account?.password !== hash) {
          throw conflict("credentials_changed", "Tus datos de acceso cambiaron mientras tanto. Vuelve a confirmar.");
        }
        const { numUpdatedRows } = await trx.updateTable("auth.sessions").set({ confirmed_at: sql<Date>`now()` })
          .where("id", "=", sessionId).where("user_id", "=", user.userId).where("expires_at", ">", sql<Date>`now()`).executeTakeFirstOrThrow();
        if (numUpdatedRows !== 1n) throw notAuthenticated();
      });
    }),

    createInvitedAccount: async (input, begin) => record("create_invited_account", async (note) => {
      const hash = await hashPassword(input.password); // antes de comprobar nada: tarda lo mismo valga o no el correo
      const created = { operationId: randomUUID(), userId: randomUUID() };
      if (!(await begin(created))) return undefined;
      try {
        await tracked.changeBegun({ id: created.operationId, action: "account.created" }, async (trx) =>
          insertAccount(trx, { id: created.userId, email: input.email, name: input.name, hash }));
      } catch (error) {
        if (error instanceof DomainError && error.code === "email_in_use") return undefined;
        throw error;
      }
      note.userId = created.userId;
      return { userId: created.userId };
    }),

    async profiles(userIds) {
      if (userIds.length === 0) return new Map();
      const rows = await db.selectFrom("auth.users").select(["id", "name", "email"]).where("id", "in", [...userIds]).execute();
      return new Map(rows.map(({ id, name, email }) => [id, { name, email }]));
    },

    async reconcile(olderThanSeconds = RECONCILE_AFTER_SECONDS) {
      const pending = await options.operations.pending(olderThanSeconds);
      for (const p of pending) await options.operations.finish(p.id, await settle(db, p, "not_applied"));
      return pending.length;
    },
  };

  async function withSecondFactor(client: Client, note: Note): Promise<Session> {
    const session = await required(client, note);
    if (!session.user.secondFactor) throw conflict("second_factor_not_active", "El segundo factor no está activo.");
    return session;
  }
}

export interface AccountAdminOptions {
  pool: PoolOptions;
  /** Con la credencial de la plataforma. */
  operations: AccountOperations & UserStates;
  onError: (error: unknown) => void;
}

/** Para el comando de administración, con las credenciales `saas_auth` y `saas_platform`. */
export function createAccountAdmin({ pool, operations, onError }: AccountAdminOptions): AccountAdmin & { close(): Promise<void> } {
  const db = new Kysely<AuthSchema>({ dialect: new PostgresDialect({ pool: openPool(pool) }) });
  return { ...accountAdmin(db, operations, onError), async close() { await db.destroy(); } };
}
