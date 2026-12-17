import type { Auth, Client, Session } from "@saas/auth";
import { DomainError } from "@saas/domain";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

const READ_ONLY = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Protege frente a escrituras enviadas desde otro sitio con la cookie del usuario, en TODAS las rutas.
 * Bajo `always` se exige también sin cookie: al iniciar sesión aún no la hay. Los webhooks no llevan cookie y pasan.
 */
export function requireAllowedOrigin(app: FastifyInstance, { allowedOrigins, always }: { allowedOrigins: readonly string[]; always: string }): void {
  app.addHook("onRequest", async (request) => {
    if (READ_ONLY.has(request.method)) return;
    const route = request.routeOptions.url ?? "";
    if (request.headers.cookie === undefined && !route.startsWith(`${always}/`)) return;
    const { origin } = request.headers;
    if (origin === undefined || !allowedOrigins.includes(origin)) {
      throw new DomainError("authorization_error", "origin_not_allowed", "El origen de la solicitud no está permitido.");
    }
  });
}

export const clientOf = (request: FastifyRequest): Client => ({
  cookie: request.headers.cookie, origin: request.headers.origin, userAgent: request.headers["user-agent"],
  ip: request.ip, // solo tiene en cuenta cabeceras de los proxies de confianza configurados
  requestId: request.id,
});

export function sendCookies(reply: FastifyReply, cookies: readonly string[]): void {
  if (cookies.length > 0) reply.header("set-cookie", [...cookies]);
}

/** Toda ruta privada empieza por aquí: es la única forma de obtener un usuario de confianza. */
export async function requireSession(auth: Auth, request: FastifyRequest, reply: FastifyReply): Promise<Session> {
  const { value, cookies } = await auth.authenticate(clientOf(request));
  sendCookies(reply, cookies);
  if (value === undefined) throw new DomainError("authentication_error", "not_authenticated", "Inicia sesión para continuar.");
  return value;
}
