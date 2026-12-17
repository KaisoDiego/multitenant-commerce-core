import { createHmac, randomBytes, randomUUID } from "node:crypto";
import type { AccountOperations } from "@saas/application";
import { type Auth, createAccountAdmin, createAuth } from "@saas/auth";
import { createPlatformOperations } from "@saas/db";
import { EnrollSecondFactorResponseSchema } from "@saas/contracts";
import { requireSession } from "@saas/http";
import type { FastifyInstance } from "fastify";
import type { TestDatabase } from "../../../../db/test/support/database.js";
import { timed } from "../../../../db/test/support/timing.js";
import { createApp } from "../../src/app.js";

export const ORIGIN = "https://panel.prueba.invalid";
export const SECRETS = [{ version: 1, value: randomBytes(32).toString("hex") }];
const PREFIX = "/api/v1/auth/";

export interface Api { app: FastifyInstance; auth: Auth; log: () => string; close: () => Promise<void> }

/** La API tal como la monta `main.ts`, más dos rutas de prueba. */
export interface ApiOptions {
  secrets?: { version: number; value: string }[];
  trustedProxies?: string[];
  /** Para provocar fallos entre `auth` y `app`. */
  authUrl?: string;
  operations?: (real: AccountOperations) => AccountOperations;
}
export function startApi(db: TestDatabase, o: ApiOptions = {}): Api {
  const lines: string[] = [];
  const database = db.api(5);
  const auth = createAuth({
    pool: { connectionString: o.authUrl ?? db.url("saas_auth"), maxConnections: 5, applicationName: "test-auth", onIdleError: () => undefined },
    operations: o.operations?.(database.accountOperations) ?? database.accountOperations, secrets: o.secrets ?? SECRETS, allowedOrigins: [ORIGIN], secureCookies: true, surface: "panel",
    onEvent: (event) => { lines.push(JSON.stringify({ auth: event })); },
  });
  const app = createApp({
    logLevel: "debug", dependencies: [database, auth], 
    identity: { auth, tenants: database.tenants, administration: database.administration, invitations: database.invitations, catalog: database.catalog, inventory: database.inventory, allowedOrigins: [ORIGIN] },
    trustedProxies: o.trustedProxies ?? [], logStream: { write: (l) => { lines.push(l); } },
  });
  app.get<{ Params: { tenant: string } }>("/test/tenants/:tenant", async (request, reply) => {
    const { user } = await requireSession(auth, request, reply);
    return database.tenants.asMember({ user, tenantId: request.params.tenant, requestId: request.id }, "tenant.view", async (_, role) => Promise.resolve({ role }));
  });
  app.post("/test/write", async () => Promise.resolve({ done: true }));
  return {
    app, auth, log: () => lines.join("\n"),
    close: async () => { await app.close(); await Promise.all([auth.close(), database.close()]); },
  };
}

export interface Account { id: string; email: string; password: string }

/** El comando de cuentas, con sus dos credenciales. */
export function accountsOf(db: TestDatabase) {
  const pool = { maxConnections: 1, applicationName: "test-admin", onIdleError: () => undefined };
  const platform = createPlatformOperations({ ...pool, connectionString: db.url("saas_platform") });
  const admin = createAccountAdmin({ pool: { ...pool, connectionString: db.url("saas_auth") }, operations: platform, onError: () => undefined });
  return { ...admin, close: async () => { await Promise.all([admin.close(), platform.close()]); } };
}

export async function createAccount(db: TestDatabase): Promise<Account> {
  return timed("api.create-account", async () => {
    const admin = accountsOf(db);
    const email = `${randomUUID()}@prueba.invalid`;
    const { userId, password } = await admin.create({ email, name: "Persona de Prueba" });
    await admin.close();
    return { id: userId, email, password };
  });
}

let lastIp = 0;
export const newIp = () => { lastIp++; return `198.18.${String(lastIp >> 8)}.${String(lastIp & 255)}`; };

export interface Answer { status: number; code: string | undefined; body: unknown; text: string; cookies: string[]; headers: Record<string, unknown> }

/** Navegador mínimo: conserva las cookies y borra las que el servidor hace vencer. */
export class Browser {
  readonly jar = new Map<string, string>();
  readonly api: Api;
  /** Una distinta por navegador, salvo que se indique: los límites por IP se prueban aparte. */
  ip: string;
  headers: Record<string, string> = { origin: ORIGIN, "user-agent": "Navegador de prueba" };

  constructor(api: Api, ip = newIp()) {
    this.api = api;
    this.ip = ip;
  }

  /** Otro navegador con las mismas cookies, como si se hubieran copiado. */
  copy(): Browser {
    const other = new Browser(this.api);
    for (const [k, v] of this.jar) other.jar.set(k, v);
    return other;
  }

  async send(method: "GET" | "POST" | "PATCH", url: string, payload?: object, headers: Record<string, string> = {}): Promise<Answer> {
    const cookie = [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const r = await this.api.app.inject({
      method, url, remoteAddress: this.ip, headers: { ...this.headers, ...headers, ...(cookie === "" ? {} : { cookie }) }, ...(payload ? { payload } : {}),
    });
    const header = r.headers["set-cookie"];
    const cookies = header === undefined ? [] : [header].flat();
    for (const c of cookies) {
      const pair = c.split(";")[0] ?? "";
      const at = pair.indexOf("=");
      if (/max-age=0/i.test(c)) this.jar.delete(pair.slice(0, at));
      else this.jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    const body: unknown = r.body === "" ? undefined : r.json();
    const code = typeof body === "object" && body !== null && "code" in body && typeof body.code === "string" ? body.code : undefined;
    return { status: r.statusCode, code, body, text: r.body, cookies, headers: r.headers };
  }

  async post(name: string, payload?: object): Promise<Answer> { return this.send("POST", PREFIX + name, payload); }
  async get(name: string): Promise<Answer> { return this.send("GET", PREFIX + name); }
  async signIn(a: Account): Promise<Answer> { return this.post("sign-in", { email: a.email, password: a.password }); }
  async enter(tenant: string): Promise<Answer> { return this.send("GET", `/test/tenants/${tenant}`); }
  /** 200 si la sesión vale, 401 si no. */
  async alive(): Promise<number> { return (await this.get("session")).status; }
}

/** Código de aplicación, calculado aquí según RFC 6238 y no con Better Auth. */
export function totp(secret: Buffer, step = 0): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + step));
  const h = createHmac("sha1", secret).update(counter).digest();
  const offset = (h.at(-1) ?? 0) & 15;
  return String((h.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** Un código que no vale en ninguna ventana cercana. */
export function wrongCode(secret: Buffer): string {
  const valid = new Set([-2, -1, 0, 1, 2].map((s) => totp(secret, s)));
  for (let i = 0; ; i++) {
    const code = String(i).padStart(6, "0");
    if (!valid.has(code)) return code;
  }
}

function secretOf(uri: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = (new URL(uri).searchParams.get("secret") ?? "").split("").map((c) => alphabet.indexOf(c).toString(2).padStart(5, "0")).join("");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2)));
}

export interface Factor { secret: Buffer; backupCodes: string[]; uri: string }

export async function enroll(b: Browser, a: Account): Promise<Factor> {
  const r = await b.post("second-factor/enroll", { password: a.password });
  if (r.status !== 200) throw new Error(`Alta fallida: ${r.text}`);
  const body = EnrollSecondFactorResponseSchema.parse(r.body);
  return { secret: secretOf(body.totp_uri), backupCodes: body.backup_codes, uri: body.totp_uri };
}

/**
 * Envejece una hora las operaciones de cuenta pendientes de esa persona, para reconciliarlas con 0 s sin depender del
 * reloj de pared: `created_at` es `now()` y el reloj de la máquina virtual de Docker retrocede (hasta 4,5 s observados; A-08,
 * D-KIT-058). Lo hace el administrador de PostgreSQL; el producto no puede cambiar esa columna.
 */
export async function agePending(db: TestDatabase, userId: string): Promise<void> {
  await db.admin("update app.account_operations set created_at = created_at - interval '1 hour' where user_id = $1 and status = 'pending'", [userId]);
}

/** Navegador de una cuenta que acaba de activar el factor. */
export async function withFactor(api: Api, a: Account): Promise<{ browser: Browser; factor: Factor }> {
  const browser = new Browser(api);
  const signed = await browser.signIn(a);
  if (signed.status !== 200) throw new Error(`Entrada fallida: ${signed.text}`);
  const factor = await enroll(browser, a);
  const r = await browser.post("second-factor/activate", { code: totp(factor.secret) });
  if (r.status !== 204) throw new Error(`Activación fallida: ${r.text}`);
  return { browser, factor };
}

export type Role = "owner" | "admin" | "operator";

/** Comercio activo con esos miembros activos. */
export async function shopWith(db: TestDatabase, members: Record<string, Role>): Promise<string> {
  const id = randomUUID();
  await db.admin("insert into app.tenants (id, name, slug, status, timezone, currency) values ($1::uuid, 'Tienda', $1::text, 'active', 'UTC', 'CLP')", [id]);
  for (const [user, role] of Object.entries(members)) {
    await db.admin("insert into app.memberships (tenant_id, user_id, role, status) values ($1, $2, $3, 'active')", [id, user, role]);
  }
  return id;
}

export interface Person { a: Account; b: Browser; factor?: Factor }

/** Cuenta con la sesión abierta; con segundo factor si se pide. */
export async function person(db: TestDatabase, api: Api, secondFactor = false): Promise<Person> {
  const a = await createAccount(db);
  if (secondFactor) {
    const { browser, factor } = await withFactor(api, a);
    return { a, b: browser, factor };
  }
  const b = new Browser(api);
  const r = await b.signIn(a);
  if (r.status !== 200) throw new Error(`Entrada fallida: ${r.text}`);
  return { a, b };
}

export const confirm = async ({ a, b, factor }: Person): Promise<Answer> =>
  b.post("confirm", { password: a.password, ...(factor ? { second_factor: { method: "totp", code: totp(factor.secret) } } : {}) });

/** Owner con su comercio y, salvo que se indique, la identidad confirmada. */
export async function ownerWithShop(db: TestDatabase, api: Api, confirmed = true): Promise<Person & { shop: string }> {
  const owner = await person(db, api, true);
  const shop = await shopWith(db, { [owner.a.id]: "owner" });
  if (confirmed) {
    const r = await confirm(owner);
    if (r.status !== 204) throw new Error(`Confirmación fallida: ${r.text}`);
  }
  return { ...owner, shop };
}
