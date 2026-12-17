import { z } from "zod";
import { RoleSchema } from "./role.js";

export const TenantParamsSchema = z.strictObject({ tenant: z.uuid() });
export const MemberParamsSchema = z.strictObject({ tenant: z.uuid(), member: z.uuid() });
export const InvitationParamsSchema = z.strictObject({ tenant: z.uuid(), invitation: z.uuid() });

const atLeastOne = (change: object) => Object.values(change).some((v) => v !== undefined);

export const UpdateTenantRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(200).optional(), timezone: z.string().min(1).max(100).optional(),
}).refine(atLeastOne);
const MembershipStatusSchema = z.enum(["active", "suspended", "revoked"]);
export const UpdateMemberRequestSchema = z.strictObject({ role: RoleSchema.optional(), status: MembershipStatusSchema.optional() }).refine(atLeastOne);
export const CreateInvitationRequestSchema = z.strictObject({ email: z.email().max(254), role: RoleSchema });
export const AuditLogQuerySchema = z.strictObject({
  cursor: z.string().regex(/^[1-9]\d{0,14}$/).optional(), limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const TenantResponseSchema = z.strictObject({
  id: z.uuid(), name: z.string(), slug: z.string(), timezone: z.string(), currency: z.string(), is_public: z.boolean(), version: z.number().int(),
});
export type TenantResponse = z.infer<typeof TenantResponseSchema>;
/** Ayuda al panel a mostrar lo que corresponde. No autoriza nada: cada petición lo comprueba otra vez. */
export const SelectTenantResponseSchema = z.strictObject({ tenant: TenantResponseSchema, role: RoleSchema, capabilities: z.array(z.string()) });
export type SelectTenantResponse = z.infer<typeof SelectTenantResponseSchema>;

export const MemberSchema = z.strictObject({
  id: z.uuid(), user_id: z.uuid(), name: z.string(),
  /** Declarado por la persona: no está verificado. */
  email: z.string(), role: RoleSchema, status: MembershipStatusSchema, version: z.number().int(), created_at: z.iso.datetime(),
});
export type MemberResponse = z.infer<typeof MemberSchema>;
export const MemberListResponseSchema = z.strictObject({ members: z.array(MemberSchema) });
export type MemberListResponse = z.infer<typeof MemberListResponseSchema>;

export const InvitationListResponseSchema = z.strictObject({
  invitations: z.array(z.strictObject({
    id: z.uuid(),
    /** Solo mientras está pendiente: después se borra. */
    email: z.string().nullable(), role: RoleSchema, status: z.enum(["pending", "accepted", "revoked", "expired"]), expires_at: z.iso.datetime(), created_at: z.iso.datetime(),
  })),
});
export type InvitationListResponse = z.infer<typeof InvitationListResponseSchema>;
/** Única entrega del secreto del enlace. El panel lo pone tras `#`, para que no llegue a los registros de ningún servidor. */
export const CreateInvitationResponseSchema = z.strictObject({ id: z.uuid(), token: z.string(), expires_at: z.iso.datetime() });
export type CreateInvitationResponse = z.infer<typeof CreateInvitationResponseSchema>;

export const AuditEntrySchema = z.strictObject({
  id: z.uuid(), number: z.number().int(), occurred_at: z.iso.datetime(), actor_type: z.string(), actor_id: z.uuid().nullable(), action: z.string(),
  object_type: z.string(), object_id: z.uuid(), result: z.string(), operation_id: z.uuid().nullable(), request_id: z.uuid().nullable(),
  reason: z.string().nullable(), context: z.unknown(),
});
export const AuditLogResponseSchema = z.strictObject({
  entries: z.array(AuditEntrySchema),
  next_cursor: z.string().nullable(),
});
export type AuditLogResponse = z.infer<typeof AuditLogResponseSchema>;

/** Un registro de auditoría, tal como lo entregan la API y la plataforma. */
export const auditEntryResponse = (e: {
  id: string; number: number; occurredAt: Date; actorType: string; actorId: string | null; action: string; objectType: string; objectId: string; result: string;
  operationId: string | null; requestId: string | null; reason: string | null; context: unknown;
}): z.infer<typeof AuditEntrySchema> => ({
  id: e.id, number: e.number, occurred_at: e.occurredAt.toISOString(), actor_type: e.actorType, actor_id: e.actorId, action: e.action,
  object_type: e.objectType, object_id: e.objectId, result: e.result, operation_id: e.operationId, request_id: e.requestId, reason: e.reason, context: e.context,
});
