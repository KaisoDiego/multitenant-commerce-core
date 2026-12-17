import {
  auditEntryResponse, type CreatedResponse, EmptyRequestSchema, type OwnSupportRequestsResponse, ReadSupportRequestSchema, type ReadSupportResponse, RequestSupportRequestSchema,
  SupportRequestParamsSchema,
} from "@saas/contracts";
import type { SupportAccess, SupportReading } from "@saas/db";
import { parseInput } from "@saas/http";
import type { FastifyInstance } from "fastify";
import { PREFIX, type RequireAdmin } from "./admin.js";

const path = (rest = "") => `${PREFIX}/support-requests${rest}`;
const at = (d: Date) => d.toISOString();

function readingResponse(r: SupportReading, limit: number): ReadSupportResponse {
  const common = { access_id: r.accessId, tenant_id: r.tenantId };
  if (r.scope === "settings") {
    return { ...common, scope: r.scope, settings: r.rows.map(({ isPublic, createdAt, updatedAt, ...t }) => ({ ...t, is_public: isPublic, created_at: at(createdAt), updated_at: at(updatedAt) })) };
  }
  if (r.scope === "members") {
    return { ...common, scope: r.scope, limit_reached: r.rows.length === limit, members: r.rows.map(({ userId, createdAt, ...m }) => ({ ...m, user_id: userId, created_at: at(createdAt) })) };
  }
  if (r.scope === "integrations") {
    return { ...common, scope: r.scope, limit_reached: r.rows.length === limit, integrations: r.rows.map(({ externalId, createdAt, ...i }) => ({ ...i, external_id: externalId, created_at: at(createdAt) })) };
  }
  const last = r.rows.at(-1);
  return { ...common, scope: r.scope, entries: r.rows.map(auditEntryResponse), next_cursor: r.rows.length === limit && last !== undefined && last.number > 1 ? String(last.number) : null };
}

/** Acceso excepcional de soporte (F1-B6, §5). Aquí se pide y se usa; aprobar solo se puede desde el comercio. */
export function registerSupportRoutes(app: FastifyInstance, { requireAdmin, support }: { requireAdmin: RequireAdmin; support: SupportAccess }): void {
  app.post(path(), async (request, reply): Promise<CreatedResponse> => {
    const actor = await requireAdmin(request, reply, { confirmed: true });
    const { tenant_id: tenantId, duration_minutes: durationMinutes, scopes, reason } = parseInput(RequestSupportRequestSchema, request.body);
    const { id } = await support.request(actor, { tenantId, scopes, durationMinutes, reason });
    reply.code(201);
    return { id };
  });

  app.get(path(), async (request, reply): Promise<OwnSupportRequestsResponse> => {
    const grants = await support.mine(await requireAdmin(request, reply));
    return {
      requests: grants.map((g) => ({
        id: g.id, tenant_id: g.tenantId, reason: g.reason, scopes: g.scopes, duration_minutes: g.durationMinutes, status: g.status, created_at: at(g.createdAt), valid_until: at(g.validUntil),
      })),
    };
  });

  app.post(path("/:request/close"), async (request, reply) => {
    const actor = await requireAdmin(request, reply);
    const { request: id } = parseInput(SupportRequestParamsSchema, request.params);
    parseInput(EmptyRequestSchema, request.body ?? undefined);
    await support.close(actor, id);
    return reply.code(204).send();
  });

  /** POST aunque solo lea: cada consulta deja un registro. */
  app.post(path("/:request/read"), async (request, reply): Promise<ReadSupportResponse> => {
    const actor = await requireAdmin(request, reply);
    const { request: grantId } = parseInput(SupportRequestParamsSchema, request.params);
    const { scope, cursor, limit } = parseInput(ReadSupportRequestSchema, request.body);
    return readingResponse(await support.read(actor, { grantId, scope, before: cursor === undefined ? undefined : Number(cursor), limit }), limit);
  });
}
