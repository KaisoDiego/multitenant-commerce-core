import { z } from "zod";
import { RoleSchema } from "./role.js";

/*
 * Cuerpos estrictos: un campo desconocido, como `trustDevice`, se rechaza (F1-B5, §2 y §3.3).
 * Ninguna respuesta incluye el secreto de la sesión: solo viaja en la cookie.
 */

/** Al entrar no se exige la longitud mínima: revelaría por qué falla. */
const CurrentPassword = z.string().min(1).max(128);
const NewPassword = z.string().min(12).max(128);
const TotpCode = z.string().regex(/^\d{6}$/);

export const SecondFactorRequestSchema = z.discriminatedUnion("method", [
  z.strictObject({ method: z.literal("totp"), code: TotpCode }),
  z.strictObject({ method: z.literal("backup_code"), code: z.string().regex(/^[A-Za-z0-9]{5}-[A-Za-z0-9]{5}$/) }),
]);
export const SignInRequestSchema = z.strictObject({ email: z.email().max(254), password: CurrentPassword });
export const PasswordRequestSchema = z.strictObject({ password: CurrentPassword });
export const ChangePasswordRequestSchema = z.strictObject({ current_password: CurrentPassword, new_password: NewPassword });
export const ActivateSecondFactorRequestSchema = z.strictObject({ code: TotpCode });
export const ResetSecondFactorRequestSchema = z.strictObject({ password: CurrentPassword, second_factor: SecondFactorRequestSchema });
export const RevokeSessionRequestSchema = z.strictObject({ session_id: z.uuid() });
/** El código se exige si la cuenta tiene segundo factor. */
export const ConfirmIdentityRequestSchema = z.strictObject({ password: CurrentPassword, second_factor: SecondFactorRequestSchema.optional() });
export const SelectTenantRequestSchema = z.strictObject({ tenant_id: z.uuid() });

/** 32 bytes en base64url: el secreto que el enlace lleva tras `#`. */
const InvitationToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const PreviewInvitationRequestSchema = z.strictObject({ token: InvitationToken });
/** Con sesión abierta, solo el enlace: cuenta el correo de la cuenta. Sin sesión, los datos de la cuenta nueva. */
export const AcceptInvitationRequestSchema = z.strictObject({
  token: InvitationToken,
  account: z.strictObject({ email: z.email().max(254), name: z.string().trim().min(1).max(200), password: NewPassword }).optional(),
});

/** Para las operaciones sin datos: sin cuerpo o con un objeto vacío. */
export const EmptyRequestSchema = z.strictObject({}).optional();

export const SignInResponseSchema = z.strictObject({ status: z.enum(["signed_in", "second_factor_required"]) });
export type SignInResponse = z.infer<typeof SignInResponseSchema>;

export const SessionResponseSchema = z.strictObject({
  user: z.strictObject({ id: z.uuid(), name: z.string(), email: z.string() }),
  /** `enabled`: la cuenta lo tiene activo. `completed`: esta sesión lo pasó; el Owner lo necesita para entrar en su comercio. */
  second_factor: z.strictObject({ enabled: z.boolean(), completed: z.boolean() }),
  memberships: z.array(z.strictObject({ tenant_id: z.uuid(), name: z.string(), slug: z.string(), role: RoleSchema })),
});
export type SessionResponse = z.infer<typeof SessionResponseSchema>;

export const SessionListResponseSchema = z.strictObject({
  sessions: z.array(z.strictObject({
    id: z.uuid(), current: z.boolean(), created_at: z.iso.datetime(), last_used_at: z.iso.datetime(), ip_address: z.string().nullable(), user_agent: z.string().nullable(),
  })),
});
export type SessionListResponse = z.infer<typeof SessionListResponseSchema>;

/** Única entrega de la clave y de los códigos de respaldo. */
export const EnrollSecondFactorResponseSchema = z.strictObject({ totp_uri: z.string(), backup_codes: z.array(z.string()) });
export type EnrollSecondFactorResponse = z.infer<typeof EnrollSecondFactorResponseSchema>;
export const BackupCodesResponseSchema = z.strictObject({ backup_codes: z.array(z.string()) });
export type BackupCodesResponse = z.infer<typeof BackupCodesResponseSchema>;

/** No indica el correo invitado, quién invita ni otros miembros. */
export const InvitationPreviewResponseSchema = z.strictObject({ tenant_name: z.string(), role: RoleSchema, expires_at: z.iso.datetime() });
export type InvitationPreviewResponse = z.infer<typeof InvitationPreviewResponseSchema>;
/** `signed_in`: falso si la cuenta acaba de crearse y falta entrar con ella. */
export const AcceptInvitationResponseSchema = z.strictObject({ status: z.literal("accepted"), signed_in: z.boolean() });
export type AcceptInvitationResponse = z.infer<typeof AcceptInvitationResponseSchema>;
