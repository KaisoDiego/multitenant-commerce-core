import type { Auth } from "@saas/auth";
import { ConfirmIdentityRequestSchema, EmptyRequestSchema, SecondFactorRequestSchema, SignInRequestSchema, type SignInResponse } from "@saas/contracts";
import type { FastifyInstance } from "fastify";
import { parseInput } from "./input.js";
import { clientOf, sendCookies } from "./session.js";

/** Entrar, segundo factor, salir y confirmar la identidad: iguales en la API y en la plataforma, cada una con sus sesiones. */
export function registerSessionRoutes(app: FastifyInstance, auth: Auth, prefix: string): void {
  app.post(`${prefix}/sign-in`, async (request, reply): Promise<SignInResponse> => {
    const { value, cookies } = await auth.signIn(clientOf(request), parseInput(SignInRequestSchema, request.body));
    sendCookies(reply, cookies);
    return { status: value };
  });

  app.post(`${prefix}/second-factor`, async (request, reply) => {
    const { cookies } = await auth.secondFactor(clientOf(request), parseInput(SecondFactorRequestSchema, request.body));
    sendCookies(reply, cookies);
    return reply.code(204).send();
  });

  app.post(`${prefix}/sign-out`, async (request, reply) => {
    parseInput(EmptyRequestSchema, request.body ?? undefined);
    const { cookies } = await auth.signOut(clientOf(request));
    sendCookies(reply, cookies);
    return reply.code(204).send();
  });

  app.post(`${prefix}/confirm`, async (request, reply) => {
    const input = parseInput(ConfirmIdentityRequestSchema, request.body);
    await auth.confirm(clientOf(request), { password: input.password, secondFactor: input.second_factor });
    return reply.code(204).send();
  });
}
