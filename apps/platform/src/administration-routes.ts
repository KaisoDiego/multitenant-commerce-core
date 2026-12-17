import type { AccountAdmin } from "@saas/auth";
import {
  CreateAccountRequestSchema, type CreateAccountResponse, type CreatedResponse, CreateTenantRequestSchema, type PlatformSessionResponse, PlatformTenantParamsSchema,
  type ReactivateUserResponse, ReasonRequestSchema, type SuspendUserResponse, TenantListQuerySchema, type TenantListResponse, UserStateRequestSchema,
} from "@saas/contracts";
import type { TenantDirectory } from "@saas/db";
import { parseInput } from "@saas/http";
import type { FastifyInstance } from "fastify";
import { PREFIX, type RequireAdmin } from "./admin.js";

interface Services {
  requireAdmin: RequireAdmin;
  accounts: Pick<AccountAdmin, "create" | "find" | "suspend" | "reactivate">;
  tenants: TenantDirectory;
}

/** Comercios y usuarios (F1-B6, §4.2). Todo cambio exige identidad confirmada y un motivo, y la base vuelve a comprobar a quien lo pide. */
export function registerAdministrationRoutes(app: FastifyInstance, { requireAdmin, accounts, tenants }: Services): void {
  app.get(`${PREFIX}/auth/session`, async (request, reply): Promise<PlatformSessionResponse> => {
    const { session } = await requireAdmin(request, reply);
    return { user: { id: session.user.userId, name: session.name, email: session.email }, identity_confirmed: session.user.identityConfirmed };
  });

  app.get(`${PREFIX}/tenants`, async (request, reply): Promise<TenantListResponse> => {
    await requireAdmin(request, reply);
    const { cursor, limit } = parseInput(TenantListQuerySchema, request.query);
    const found = await tenants.list({ after: cursor, limit });
    return {
      tenants: found.map((t) => ({ id: t.id, name: t.name, slug: t.slug, status: t.status, created_at: t.createdAt.toISOString(), updated_at: t.updatedAt.toISOString() })),
      next_cursor: found.length === limit ? (found.at(-1)?.slug ?? null) : null,
    };
  });

  /** Aparte de crear el comercio: si ese paso fallara, la contraseña, que se entrega una sola vez, no se perdería. */
  app.post(`${PREFIX}/users`, async (request, reply): Promise<CreateAccountResponse> => {
    const { userId: actorId, requestId } = await requireAdmin(request, reply, { confirmed: true });
    const { email, name, reason } = parseInput(CreateAccountRequestSchema, request.body);
    const { userId, password } = await accounts.create({ email, name, reason, actorId, requestId });
    reply.code(201);
    return { user_id: userId, password };
  });

  app.post(`${PREFIX}/tenants`, async (request, reply): Promise<CreatedResponse> => {
    const actor = await requireAdmin(request, reply, { confirmed: true });
    const { owner_email: ownerEmail, ...tenant } = parseInput(CreateTenantRequestSchema, request.body);
    const { userId: ownerId } = await accounts.find(ownerEmail);
    const { id } = await tenants.create(actor, { ...tenant, ownerId });
    reply.code(201);
    return { id };
  });

  for (const [name, status] of [["suspend", "suspended"], ["reactivate", "active"]] as const) {
    app.post(`${PREFIX}/tenants/:tenant/${name}`, async (request, reply) => {
      const actor = await requireAdmin(request, reply, { confirmed: true });
      const { tenant } = parseInput(PlatformTenantParamsSchema, request.params);
      await tenants.setStatus(actor, tenant, status, parseInput(ReasonRequestSchema, request.body).reason);
      return reply.code(204).send();
    });
  }

  app.post(`${PREFIX}/users/suspend`, async (request, reply): Promise<SuspendUserResponse> => {
    const { userId: actorId, requestId } = await requireAdmin(request, reply, { confirmed: true });
    const { userId, tenantsWithoutOwner } = await accounts.suspend({ ...parseInput(UserStateRequestSchema, request.body), actorId, requestId });
    return { user_id: userId, tenants_without_owner: tenantsWithoutOwner };
  });

  app.post(`${PREFIX}/users/reactivate`, async (request, reply): Promise<ReactivateUserResponse> => {
    const { userId: actorId, requestId } = await requireAdmin(request, reply, { confirmed: true });
    const { userId } = await accounts.reactivate({ ...parseInput(UserStateRequestSchema, request.body), actorId, requestId });
    return { user_id: userId };
  });
}
