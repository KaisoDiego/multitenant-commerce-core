import {
  AcceptInvitationRequestSchema, type AcceptInvitationResponse, ActivateSecondFactorRequestSchema, type BackupCodesResponse, ChangePasswordRequestSchema,
  EmptyRequestSchema, type EnrollSecondFactorResponse,
  type InvitationPreviewResponse, PasswordRequestSchema, PreviewInvitationRequestSchema, ResetSecondFactorRequestSchema, RevokeSessionRequestSchema, SelectTenantRequestSchema,
  type SelectTenantResponse, type SessionListResponse,
  type SessionResponse,
} from "@saas/contracts";
import { capabilitiesOf, DomainError } from "@saas/domain";
import { clientOf, parseInput, requireSession, sendCookies } from "@saas/http";
import type { FastifyInstance } from "fastify";
import { AUTH_PREFIX, type Identity } from "./identity.js";
import { tenantResponse } from "./tenant-routes.js";

const path = (name: string) => `${AUTH_PREFIX}/${name}`;

/** Una sola respuesta: no dice si falla el enlace, el correo, o que ya existía una cuenta o una membresía (F1-B6, §3.1). */
const notAccepted = () => new DomainError("state_conflict", "invitation_not_accepted",
  "La invitación no vale para este correo, o ya no está disponible. Si ya tienes cuenta, entra con ella y vuelve a abrir el enlace.");

/** Con las de entrar y salir, de `packages/http`, son las únicas de autenticación. Las de Better Auth no se publican (F1-B5, §2). */
export function registerAuthRoutes(app: FastifyInstance, { auth, tenants, administration, invitations }: Identity): void {
  app.get(path("session"), async (request, reply): Promise<SessionResponse> => {
    const session = await requireSession(auth, request, reply);
    const memberships = await tenants.membershipsOf(session.user);
    return {
      user: { id: session.user.userId, name: session.name, email: session.email },
      second_factor: { enabled: session.secondFactorEnabled, completed: session.user.secondFactor },
      memberships: memberships.map(({ tenantId, name, slug, role }) => ({ tenant_id: tenantId, name, slug, role })),
    };
  });

  app.get(path("sessions"), async (request): Promise<SessionListResponse> => {
    const sessions = await auth.sessions(clientOf(request));
    return {
      sessions: sessions.map((s) => ({
        id: s.id, current: s.current, created_at: s.createdAt.toISOString(), last_used_at: s.lastUsedAt.toISOString(), ip_address: s.ipAddress, user_agent: s.userAgent,
      })),
    };
  });

  app.post(path("sessions/revoke"), async (request, reply) => {
    await auth.revokeSession(clientOf(request), parseInput(RevokeSessionRequestSchema, request.body).session_id);
    return reply.code(204).send();
  });

  app.post(path("sessions/revoke-others"), async (request, reply) => {
    parseInput(EmptyRequestSchema, request.body ?? undefined);
    await auth.revokeOtherSessions(clientOf(request));
    return reply.code(204).send();
  });

  app.post(path("password"), async (request, reply) => {
    const input = parseInput(ChangePasswordRequestSchema, request.body);
    await auth.changePassword(clientOf(request), { currentPassword: input.current_password, newPassword: input.new_password });
    return reply.code(204).send();
  });

  app.post(path("second-factor/enroll"), async (request): Promise<EnrollSecondFactorResponse> => {
    const { totpUri, backupCodes } = await auth.enroll(clientOf(request), parseInput(PasswordRequestSchema, request.body));
    return { totp_uri: totpUri, backup_codes: backupCodes };
  });

  app.post(path("second-factor/activate"), async (request, reply) => {
    const { cookies } = await auth.activate(clientOf(request), parseInput(ActivateSecondFactorRequestSchema, request.body));
    sendCookies(reply, cookies);
    return reply.code(204).send();
  });

  app.post(path("second-factor/backup-codes"), async (request): Promise<BackupCodesResponse> => ({
    backup_codes: await auth.regenerateBackupCodes(clientOf(request), parseInput(PasswordRequestSchema, request.body)),
  }));

  app.post(path("second-factor/reset"), async (request, reply) => {
    const input = parseInput(ResetSecondFactorRequestSchema, request.body);
    const { cookies } = await auth.resetSecondFactor(clientOf(request), { password: input.password, ...input.second_factor });
    sendCookies(reply, cookies);
    return reply.code(204).send();
  });

  // No deja ningún comercio elegido en el servidor: cada ruta lleva el suyo y lo comprueba.
  app.post(path("select-tenant"), async (request, reply): Promise<SelectTenantResponse> => {
    const { user } = await requireSession(auth, request, reply);
    const { tenant_id: tenantId } = parseInput(SelectTenantRequestSchema, request.body);
    const details = await administration.view({ user, tenantId, requestId: request.id });
    return { tenant: tenantResponse(details), role: details.role, capabilities: capabilitiesOf(details.role) };
  });

  app.post(path("invitations/preview"), async (request): Promise<InvitationPreviewResponse> => {
    const preview = await invitations.preview(parseInput(PreviewInvitationRequestSchema, request.body).token);
    if (preview === undefined) throw new DomainError("not_found", "invitation_not_found", "La invitación no existe o ya no está disponible.");
    return { tenant_name: preview.tenantName, role: preview.role, expires_at: preview.expiresAt.toISOString() };
  });

  app.post(path("invitations/accept"), async (request, reply): Promise<AcceptInvitationResponse> => {
    const { token, account } = parseInput(AcceptInvitationRequestSchema, request.body);
    const { value: session, cookies } = await auth.authenticate(clientOf(request));
    sendCookies(reply, cookies);
    if (session !== undefined) {
      if (account !== undefined) throw new DomainError("state_conflict", "already_signed_in", "Ya hay una sesión abierta. Ciérrala para crear otra cuenta.");
      if (!(await invitations.accept({ token, userId: session.user.userId, email: session.email, requestId: request.id }))) throw notAccepted();
      return { status: "accepted", signed_in: true };
    }
    if (account === undefined) throw new DomainError("authentication_error", "not_authenticated", "Inicia sesión para continuar.");
    // Antes de gastar cálculo en la contraseña. Quien no tiene el enlace no pasa de aquí.
    if ((await invitations.preview(token)) === undefined) throw notAccepted();
    const created = await auth.createInvitedAccount(account, async (operation) =>
      invitations.beginAccount({ token, email: account.email, ...operation, requestId: request.id }));
    if (created === undefined) throw notAccepted();
    // Son dos transacciones: si esta falla, queda una cuenta sin comercios y se repite entrando con ella.
    if (!(await invitations.accept({ token, userId: created.userId, email: account.email, requestId: request.id }))) throw notAccepted();
    return { status: "accepted", signed_in: false };
  });
}
