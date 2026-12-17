import { describeError } from "@saas/application";
import { TooManyAttempts } from "@saas/auth";
import type { ErrorResponse } from "@saas/contracts";
import { SecondFactorRequired, TenantAccessDenied } from "@saas/db";
import { DomainError, type ErrorCategory } from "@saas/domain";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { InvalidInputError } from "./input.js";

const STATUS: Record<ErrorCategory, number> = {
  validation_error: 400,
  authentication_error: 401,
  authorization_error: 403,
  not_found: 404,
  state_conflict: 409,
  concurrency_conflict: 409,
  duplicate_operation: 409,
  external_dependency_error: 503,
  internal_error: 500,
};

type Body = Omit<ErrorResponse, "request_id">;

function toResponse(error: unknown): { status: number; body: Body } {
  if (error instanceof InvalidInputError) {
    return { status: 400, body: { category: "validation_error", code: "invalid_input", message: error.message, details: error.details } };
  }
  if (error instanceof DomainError) {
    return { status: STATUS[error.category], body: { category: error.category, code: error.code, message: error.message, details: [] } };
  }
  if (error instanceof TooManyAttempts) {
    return { status: 429, body: { category: "authentication_error", code: "too_many_attempts", message: error.message, details: [] } };
  }
  if (error instanceof TenantAccessDenied) {
    // Ajeno, inexistente o suspendido: como cualquier otro recurso que no existe, sin motivo (F1-B6, §2).
    return { status: 404, body: { category: "not_found", code: "not_found", message: "El recurso no existe.", details: [] } };
  }
  if (error instanceof SecondFactorRequired) {
    return { status: 403, body: { category: "authorization_error", code: "second_factor_required", message: error.message, details: [] } };
  }
  // Errores 4xx del propio Fastify: JSON mal formado, cuerpo demasiado grande, tipo no admitido.
  const status: unknown = error instanceof Error && "statusCode" in error ? error.statusCode : undefined;
  if (typeof status === "number" && status >= 400 && status < 500) {
    return { status, body: { category: "validation_error", code: "invalid_request", message: "La solicitud no es válida.", details: [] } };
  }
  return { status: 500, body: { category: "internal_error", code: "internal_error", message: "Ocurrió un error inesperado.", details: [] } };
}

export function sendError(error: unknown, request: FastifyRequest, reply: FastifyReply): void {
  const { status, body } = toResponse(error);
  if (status >= 500) request.log.error({ error: describeError(error) }, "request failed");
  if (error instanceof TooManyAttempts) reply.header("retry-after", String(error.retryAfterSeconds));
  reply.code(status).send({ ...body, request_id: request.id } satisfies ErrorResponse);
}

export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler(sendError);
  app.setNotFoundHandler((request, reply) =>
    reply.code(404).send({
      category: "not_found", code: "route_not_found", message: "El recurso no existe.", details: [], request_id: request.id,
    } satisfies ErrorResponse),
  );
}
