import {
  auditEntryResponse, AuditLogQuerySchema, type AuditLogResponse, CreateInvitationRequestSchema, type CreateInvitationResponse, EmptyRequestSchema, type InvitationListResponse,
  InvitationParamsSchema, type MemberListResponse, MemberParamsSchema, type MemberResponse, TenantParamsSchema, type TenantResponse, type TenantSupportListResponse,
  TenantSupportParamsSchema, UpdateMemberRequestSchema, UpdateTenantRequestSchema, VisibilityRequestSchema,
} from "@saas/contracts";
import type { Access, Member, TenantDetails } from "@saas/db";
import { etag, expectedVersion, parseInput, tenantAccess } from "@saas/http";
import type { FastifyInstance } from "fastify";
import { API_PREFIX, type Identity } from "./identity.js";

const path = (rest = "") => `${API_PREFIX}/tenants/:tenant${rest}`;

export const tenantResponse = ({ id, name, slug, timezone, currency, isPublic, version }: TenantDetails): TenantResponse =>
  ({ id, name, slug, timezone, currency, is_public: isPublic, version });

const isoOrNull = (d: Date | null) => d?.toISOString() ?? null;

/** Rutas de un comercio. Ninguna decide permisos: cada operación exige su capacidad en la misma transacción. */
export function registerTenantRoutes(app: FastifyInstance, { auth, administration }: Identity): void {
  const accessTo = tenantAccess(auth);

  const membersResponse = async (members: readonly Member[]): Promise<MemberResponse[]> => {
    const profiles = await auth.profiles(members.map((m) => m.userId));
    return members.map((m) => ({
      id: m.id, user_id: m.userId, name: profiles.get(m.userId)?.name ?? "", email: profiles.get(m.userId)?.email ?? "", role: m.role, status: m.status,
      version: m.version, created_at: m.createdAt.toISOString(),
    }));
  };

  app.get(path(), async (request, reply): Promise<TenantResponse> => {
    const { tenant } = parseInput(TenantParamsSchema, request.params);
    const details = await administration.view(await accessTo(request, reply, tenant));
    reply.header("etag", etag(details.version));
    return tenantResponse(details);
  });

  app.patch(path(), async (request, reply): Promise<TenantResponse> => {
    const { tenant } = parseInput(TenantParamsSchema, request.params);
    const access = await accessTo(request, reply, tenant);
    const details = await administration.configure(access, { ...parseInput(UpdateTenantRequestSchema, request.body), version: expectedVersion(request) });
    reply.header("etag", etag(details.version));
    return tenantResponse(details);
  });

  // Visibilidad pública, solo como dato en Fase 1 (F1-B7 §5.3). Ninguna ruta pública la usa todavía.
  app.post(path("/visibility"), async (request, reply): Promise<TenantResponse> => {
    const { tenant } = parseInput(TenantParamsSchema, request.params);
    const access = await accessTo(request, reply, tenant);
    const { is_public } = parseInput(VisibilityRequestSchema, request.body);
    const details = await administration.setVisibility(access, { isPublic: is_public, version: expectedVersion(request) });
    reply.header("etag", etag(details.version));
    return tenantResponse(details);
  });

  app.get(path("/members"), async (request, reply): Promise<MemberListResponse> => {
    const { tenant } = parseInput(TenantParamsSchema, request.params);
    return { members: await membersResponse(await administration.members(await accessTo(request, reply, tenant))) };
  });

  app.patch(path("/members/:member"), async (request, reply): Promise<MemberResponse> => {
    const { tenant, member } = parseInput(MemberParamsSchema, request.params);
    const access = await accessTo(request, reply, tenant);
    const changed = await administration.changeMember(access, member, { ...parseInput(UpdateMemberRequestSchema, request.body), version: expectedVersion(request) });
    const [response] = await membersResponse([changed]);
    if (response === undefined) throw new Error("Falta el miembro cambiado");
    reply.header("etag", etag(changed.version));
    return response;
  });

  app.get(path("/invitations"), async (request, reply): Promise<InvitationListResponse> => {
    const { tenant } = parseInput(TenantParamsSchema, request.params);
    const invitations = await administration.invitations(await accessTo(request, reply, tenant));
    return {
      invitations: invitations.map((i) => ({
        id: i.id, email: i.email, role: i.role, status: i.status, expires_at: i.expiresAt.toISOString(), created_at: i.createdAt.toISOString(),
      })),
    };
  });

  app.post(path("/invitations"), async (request, reply): Promise<CreateInvitationResponse> => {
    const { tenant } = parseInput(TenantParamsSchema, request.params);
    const access = await accessTo(request, reply, tenant);
    const { id, token, expiresAt } = await administration.invite(access, parseInput(CreateInvitationRequestSchema, request.body));
    reply.code(201);
    return { id, token, expires_at: expiresAt.toISOString() };
  });

  app.post(path("/invitations/:invitation/revoke"), async (request, reply) => {
    const { tenant, invitation } = parseInput(InvitationParamsSchema, request.params);
    const access = await accessTo(request, reply, tenant);
    parseInput(EmptyRequestSchema, request.body ?? undefined);
    await administration.revokeInvitation(access, invitation);
    return reply.code(204).send();
  });

  app.get(path("/support-requests"), async (request, reply): Promise<TenantSupportListResponse> => {
    const { tenant } = parseInput(TenantParamsSchema, request.params);
    const requests = await administration.supportRequests(await accessTo(request, reply, tenant));
    // El nombre de quien pide, para que el Owner sepa a quién autoriza. Su correo, no.
    const profiles = await auth.profiles([...new Set(requests.map((r) => r.requestedBy))]);
    return {
      requests: requests.map((r) => ({
        id: r.id, requested_by: { id: r.requestedBy, name: profiles.get(r.requestedBy)?.name ?? "" }, reason: r.reason, scopes: r.scopes, duration_minutes: r.durationMinutes,
        status: r.status, created_at: r.createdAt.toISOString(), request_expires_at: r.requestExpiresAt.toISOString(), decided_by: r.decidedBy, decided_at: isoOrNull(r.decidedAt),
        expires_at: isoOrNull(r.expiresAt), closed_at: isoOrNull(r.closedAt),
      })),
    };
  });

  const supportActions = {
    approve: async (access, id) => administration.decideSupport(access, id, "approved"),
    reject: async (access, id) => administration.decideSupport(access, id, "rejected"),
    revoke: async (access, id) => administration.revokeSupport(access, id),
  } satisfies Record<string, (access: Access, id: string) => Promise<void>>;
  for (const [name, act] of Object.entries(supportActions)) {
    app.post(path(`/support-requests/:request/${name}`), async (request, reply) => {
      const { tenant, request: id } = parseInput(TenantSupportParamsSchema, request.params);
      const access = await accessTo(request, reply, tenant);
      parseInput(EmptyRequestSchema, request.body ?? undefined);
      await act(access, id);
      return reply.code(204).send();
    });
  }

  app.get(path("/audit-logs"), async (request, reply): Promise<AuditLogResponse> => {
    const { tenant } = parseInput(TenantParamsSchema, request.params);
    const access = await accessTo(request, reply, tenant);
    const { cursor, limit } = parseInput(AuditLogQuerySchema, request.query);
    const entries = await administration.auditLogs(access, { before: cursor === undefined ? undefined : Number(cursor), limit });
    const last = entries.at(-1);
    return {
      entries: entries.map(auditEntryResponse),
      // El número 1 es el primero de la cadena: después no queda nada.
      next_cursor: entries.length === limit && last !== undefined && last.number > 1 ? String(last.number) : null,
    };
  });
}
