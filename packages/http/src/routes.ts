import type { Auth } from "@saas/auth";
import { IdempotencyKeySchema } from "@saas/contracts";
import type { Access } from "@saas/db";
import { DomainError } from "@saas/domain";
import type { FastifyReply, FastifyRequest } from "fastify";
import { requireSession } from "./session.js";

/** Comunes a las rutas de un comercio. Deciden quién llama; nunca qué puede hacer: cada operación exige su capacidad. */

/** Quién llama y a qué comercio: exige la sesión, sin decidir permisos. */
export const tenantAccess = (auth: Auth) => async (request: FastifyRequest, reply: FastifyReply, tenantId: string): Promise<Access> =>
  ({ user: (await requireSession(auth, request, reply)).user, tenantId, requestId: request.id });

export const etag = (version: number) => `"${String(version)}"`;

/** La versión que el cliente leyó (ENT-006 §5.4). Sin ella no se cambia nada. */
export function expectedVersion(request: FastifyRequest): number {
  const version = /^"(\d{1,9})"$/.exec(request.headers["if-match"] ?? "")?.[1];
  if (version === undefined) throw new DomainError("validation_error", "version_required", "Indica en If-Match la versión que leíste.");
  return Number(version);
}

/** Obligatoria donde un reintento repetiría el efecto: sin ella, un ajuste sumaría dos veces. */
export function idempotencyKey(request: FastifyRequest): string {
  const parsed = IdempotencyKeySchema.safeParse(request.headers["idempotency-key"]);
  if (!parsed.success) throw new DomainError("validation_error", "idempotency_key_required", "Indica en Idempotency-Key una clave de 8 a 128 caracteres.");
  return parsed.data;
}

/** Con su versión en `ETag`, para el siguiente cambio. */
export function versioned<T extends { version: number }>(reply: FastifyReply, value: T): T {
  reply.header("etag", etag(value.version));
  return value;
}
