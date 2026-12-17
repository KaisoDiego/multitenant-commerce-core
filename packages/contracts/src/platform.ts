import { z } from "zod";
import { AuditEntrySchema } from "./tenants.js";

/** Queda en la auditoría, que no se puede borrar: sin correos. */
const Reason = z.string().trim().min(1).max(500).regex(/^[^@]*$/);
const Email = z.email().max(254);

export const ReasonRequestSchema = z.strictObject({ reason: Reason });
export const PlatformTenantParamsSchema = z.strictObject({ tenant: z.uuid() });
export const SupportRequestParamsSchema = z.strictObject({ request: z.uuid() });

export const CreateAccountRequestSchema = z.strictObject({ email: Email, name: z.string().trim().min(1).max(200), reason: Reason });
/** Única entrega de la contraseña. No registrar. */
export const CreateAccountResponseSchema = z.strictObject({ user_id: z.uuid(), password: z.string() });
export type CreateAccountResponse = z.infer<typeof CreateAccountResponseSchema>;
/** El correo va en el cuerpo: las direcciones quedan en registros. */
export const UserStateRequestSchema = z.strictObject({ email: Email, reason: Reason });
/** `tenants_without_owner`: comercios que quedan sin ningún dueño que pueda administrarlos. */
export const SuspendUserResponseSchema = z.strictObject({ user_id: z.uuid(), tenants_without_owner: z.array(z.uuid()) });
export type SuspendUserResponse = z.infer<typeof SuspendUserResponseSchema>;
export const ReactivateUserResponseSchema = z.strictObject({ user_id: z.uuid() });
export type ReactivateUserResponse = z.infer<typeof ReactivateUserResponseSchema>;

const Slug = z.string().max(63).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
export const CreateTenantRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(200), slug: Slug, timezone: z.string().min(1).max(100), currency: z.string().regex(/^[A-Z]{3}$/),
  /** Cuenta que ya existe. Si la persona no tiene, se crea antes. */
  owner_email: Email, reason: Reason,
});
export const CreatedResponseSchema = z.strictObject({ id: z.uuid() });
export type CreatedResponse = z.infer<typeof CreatedResponseSchema>;
export const TenantListQuerySchema = z.strictObject({ cursor: Slug.optional(), limit: z.coerce.number().int().min(1).max(100).default(50) });
export const TenantListResponseSchema = z.strictObject({
  tenants: z.array(z.strictObject({
    id: z.uuid(), name: z.string(), slug: z.string(), status: z.enum(["active", "suspended"]), created_at: z.iso.datetime(), updated_at: z.iso.datetime(),
  })),
  next_cursor: z.string().nullable(),
});
export type TenantListResponse = z.infer<typeof TenantListResponseSchema>;

export const SupportScopeSchema = z.enum(["settings", "members", "integrations", "audit"]);
const SupportStatusSchema = z.enum(["requested", "approved", "rejected", "closed", "expired"]);

/** Una hora si no se indica, y cuatro como máximo (F1-B6, §5). */
export const RequestSupportRequestSchema = z.strictObject({
  tenant_id: z.uuid(), scopes: z.array(SupportScopeSchema).min(1).max(4), duration_minutes: z.number().int().min(1).max(240).default(60), reason: Reason,
});
export const OwnSupportRequestsResponseSchema = z.strictObject({
  requests: z.array(z.strictObject({
    id: z.uuid(), tenant_id: z.uuid(), reason: z.string(), scopes: z.array(z.string()), duration_minutes: z.number().int(), status: SupportStatusSchema,
    created_at: z.iso.datetime(),
    /** Plazo para responder, o fin del acceso si se aprobó. */
    valid_until: z.iso.datetime(),
  })),
});
export type OwnSupportRequestsResponse = z.infer<typeof OwnSupportRequestsResponseSchema>;

export const ReadSupportRequestSchema = z.strictObject({
  scope: SupportScopeSchema, cursor: z.string().regex(/^[1-9]\d{0,14}$/).optional(), limit: z.number().int().min(1).max(500).default(100),
});
const Reading = { access_id: z.uuid(), tenant_id: z.uuid() };
export const ReadSupportResponseSchema = z.discriminatedUnion("scope", [
  z.strictObject({
    ...Reading, scope: z.literal("settings"),
    settings: z.array(z.strictObject({
      id: z.uuid(), name: z.string(), slug: z.string(), status: z.string(), is_public: z.boolean(), timezone: z.string(), currency: z.string(), version: z.number().int(),
      created_at: z.iso.datetime(), updated_at: z.iso.datetime(),
    })),
  }),
  z.strictObject({
    ...Reading, scope: z.literal("members"),
    /** Se alcanzó `limit`: puede haber más. */
    limit_reached: z.boolean(),
    /** Sin nombre ni correo. */
    members: z.array(z.strictObject({ id: z.uuid(), user_id: z.uuid(), role: z.string(), status: z.string(), version: z.number().int(), created_at: z.iso.datetime() })),
  }),
  z.strictObject({
    ...Reading, scope: z.literal("integrations"),
    limit_reached: z.boolean(),
    /** Sin credenciales. */
    integrations: z.array(z.strictObject({ id: z.uuid(), provider: z.string(), external_id: z.string(), status: z.string(), created_at: z.iso.datetime() })),
  }),
  z.strictObject({ ...Reading, scope: z.literal("audit"), entries: z.array(AuditEntrySchema), next_cursor: z.string().nullable() }),
]);
export type ReadSupportResponse = z.infer<typeof ReadSupportResponseSchema>;

export const PlatformSessionResponseSchema = z.strictObject({ user: z.strictObject({ id: z.uuid(), name: z.string(), email: z.string() }), identity_confirmed: z.boolean() });
export type PlatformSessionResponse = z.infer<typeof PlatformSessionResponseSchema>;

/** Para el Owner, en la API del comercio. */
export const TenantSupportParamsSchema = z.strictObject({ tenant: z.uuid(), request: z.uuid() });
export const TenantSupportListResponseSchema = z.strictObject({
  requests: z.array(z.strictObject({
    id: z.uuid(), requested_by: z.strictObject({ id: z.uuid(), name: z.string() }), reason: z.string(), scopes: z.array(z.string()), duration_minutes: z.number().int(),
    status: SupportStatusSchema, created_at: z.iso.datetime(), request_expires_at: z.iso.datetime(), decided_by: z.uuid().nullable(), decided_at: z.iso.datetime().nullable(),
    expires_at: z.iso.datetime().nullable(), closed_at: z.iso.datetime().nullable(),
  })),
});
export type TenantSupportListResponse = z.infer<typeof TenantSupportListResponseSchema>;
