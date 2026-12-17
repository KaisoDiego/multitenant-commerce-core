import type { Auth, Session } from "@saas/auth";
import type { PlatformActor, PlatformDatabase } from "@saas/db";
import { DomainError } from "@saas/domain";
import { requireSession } from "@saas/http";
import type { FastifyReply, FastifyRequest } from "fastify";

export const PREFIX = "/api/v1/platform";

/** Quien actúa, ya comprobado. `confirmed`: exige además identidad confirmada hace menos de diez minutos (ajuste A2). */
export type RequireAdmin = (request: FastifyRequest, reply: FastifyReply, options?: { confirmed: true }) => Promise<PlatformActor & { session: Session }>;

/** Toda ruta de la plataforma, salvo las de entrar y salir, empieza por aquí. */
export const adminGuard = (auth: Auth, { isAdmin }: Pick<PlatformDatabase, "isAdmin">): RequireAdmin => async (request, reply, options) => {
  const session = await requireSession(auth, request, reply);
  if (!session.user.secondFactor) throw new DomainError("authorization_error", "second_factor_required", "El segundo factor es obligatorio en la plataforma.");
  // En cada petición: retirar a alguien surte efecto en la siguiente.
  if (!(await isAdmin(session.user.userId))) throw new DomainError("authorization_error", "permission_denied", "No tienes permiso para esta operación.");
  if (options?.confirmed === true && !session.user.identityConfirmed) {
    throw new DomainError("authorization_error", "identity_confirmation_required", "Confirma tu contraseña para continuar.");
  }
  return { userId: session.user.userId, requestId: request.id, session };
};
