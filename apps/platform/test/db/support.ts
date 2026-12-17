import { randomUUID } from "node:crypto";
import { createAccountAdmin, createAuth } from "@saas/auth";
import { CreatedResponseSchema, type ReadSupportResponse, ReadSupportResponseSchema } from "@saas/contracts";
import { createPlatformDatabase, type PlatformDatabase } from "@saas/db";
import { type Account, type Answer, type Api, Browser, confirm, type Factor, type Person, person, SECRETS, totp } from "../../../api/test/db/support.js";
import type { TestDatabase } from "../../../../db/test/support/database.js";
import { addPlatformAdmin } from "../../../../db/test/support/shop.js";
import { createPlatform } from "../../src/app.js";

export const PLATFORM_ORIGIN = "http://localhost:3100";
export const REASON = "Motivo de prueba";
export const at = (path: string) => `/api/v1/platform${path}`;

export interface Platform extends Api { database: PlatformDatabase; reconcile: () => Promise<number> }
/** Para cortar una conexión concreta. */
export interface Urls { platform?: string; support?: string; auth?: string }

/** La plataforma tal como la monta `main.ts`, con las mismas claves de sesión que la API: es el caso más favorable a confundirlas. */
export function startPlatform(db: TestDatabase, urls: Urls = {}): Platform {
  const lines: string[] = [];
  const note = (error: unknown) => { lines.push(`aviso: ${error instanceof Error ? error.name : "otro"}`); };
  const pool = { maxConnections: 5, onIdleError: () => undefined };
  const database = createPlatformDatabase({
    ...pool, platformUrl: urls.platform ?? db.url("saas_platform"), supportUrl: urls.support ?? db.url("saas_support"), applicationName: "test-platform", onWarning: note,
  });
  const authPool = { ...pool, connectionString: urls.auth ?? db.url("saas_auth"), applicationName: "test-platform-auth" };
  const auth = createAuth({
    pool: authPool, operations: database.accountOperations, secrets: SECRETS, surface: "platform", allowedOrigins: [PLATFORM_ORIGIN], secureCookies: true,
    onEvent: (event) => { lines.push(JSON.stringify({ auth: event })); },
  });
  const accounts = createAccountAdmin({ pool: authPool, operations: database.accountOperations, onError: note });
  const app = createPlatform({ logLevel: "debug", auth, accounts, database, allowedOrigins: [PLATFORM_ORIGIN], logStream: { write: (l) => { lines.push(l); } } });
  return {
    app, auth, database, log: () => lines.join("\n"), reconcile: async () => database.support.reconcile(),
    close: async () => { await app.close(); await Promise.all([auth.close(), accounts.close(), database.close()]); },
  };
}

/** Navegador en el extremo local del túnel. */
export function platformBrowser(platform: Api): Browser {
  const b = new Browser(platform);
  b.headers = { ...b.headers, origin: PLATFORM_ORIGIN };
  return b;
}

/** Entra en la plataforma con los dos factores. No comprueba si es administrador: eso lo hace cada ruta. */
export async function enterPlatform(platform: Api, a: Account, factor: Factor): Promise<Browser> {
  const b = platformBrowser(platform);
  const first = await b.send("POST", at("/auth/sign-in"), { email: a.email, password: a.password });
  if (first.text !== '{"status":"second_factor_required"}') throw new Error(`Entrada no prevista: ${first.text}`);
  const second = await b.send("POST", at("/auth/second-factor"), { method: "totp", code: totp(factor.secret) });
  if (second.status !== 204) throw new Error(`Segundo factor rechazado: ${second.text}`);
  return b;
}

export const confirmPlatform = async (b: Browser, a: Account, factor: Factor): Promise<Answer> =>
  b.send("POST", at("/auth/confirm"), { password: a.password, second_factor: { method: "totp", code: totp(factor.secret) } });

export interface Admin extends Person { factor: Factor; /** Su sesión en el panel. */ panel: Browser }

/** Administrador con sesión en la plataforma; activó su segundo factor en el panel. */
export async function adminOf(db: TestDatabase, api: Api, platform: Api, confirmed = true): Promise<Admin> {
  const { a, b: panel, factor } = await person(db, api, true);
  if (factor === undefined) throw new Error("falta el factor");
  await addPlatformAdmin(db, a.id);
  const b = await enterPlatform(platform, a, factor);
  if (confirmed) {
    const r = await confirmPlatform(b, a, factor);
    if (r.status !== 204) throw new Error(`Confirmación fallida: ${r.text}`);
  }
  return { a, b, factor, panel };
}

/** Pide soporte; con `owner`, ese dueño lo aprueba desde el panel. */
export async function grantOf(admin: Pick<Person, "b">, shop: string, scopes: string[], owner?: Person): Promise<string> {
  const r = await admin.b.send("POST", at("/support-requests"), { tenant_id: shop, scopes, reason: REASON });
  if (r.status !== 201) throw new Error(`Solicitud fallida: ${r.text}`);
  const { id } = CreatedResponseSchema.parse(r.body);
  if (owner !== undefined) {
    const decided = await decide(owner, shop, id, "approve");
    if (decided.status !== 204) throw new Error(`Aprobación fallida: ${decided.text}`);
  }
  return id;
}
export const decide = async (owner: Pick<Person, "b">, shop: string, id: string, action: "approve" | "reject" | "revoke"): Promise<Answer> =>
  owner.b.send("POST", `/api/v1/tenants/${shop}/support-requests/${id}/${action}`);
export const read = async (admin: Pick<Person, "b">, id: string, scope: string, more: object = {}): Promise<Answer> =>
  admin.b.send("POST", at(`/support-requests/${id}/read`), { scope, ...more });
export const readingOf = (r: Answer): ReadSupportResponse => {
  if (r.status !== 200) throw new Error(`Lectura fallida: ${r.text}`);
  return ReadSupportResponseSchema.parse(r.body);
};

export const newShop = (ownerEmail: string) =>
  ({ name: "Tienda Nueva", slug: `t-${randomUUID()}`, timezone: "America/Santiago", currency: "CLP", owner_email: ownerEmail, reason: REASON });
export { confirm };
