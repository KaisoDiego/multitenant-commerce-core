import { type AuthenticatedUser, trustAuthenticatedUser, trustVerifiedWebhook, type VerifiedWebhook } from "@saas/application";
import type { Database, TenantTransaction } from "@saas/db";
import { describe, expect, it } from "vitest";

const ok = async (): Promise<void> => Promise.resolve();

/**
 * B4-15, B4-19 y B4-20. Lo comprueba `pnpm typecheck`: si una línea marcada dejara de ser un error,
 * la compilación fallaría. Evita errores de programación; NO es una frontera de seguridad.
 */
export async function mustNotCompile(db: Database, user: AuthenticatedUser, webhook: VerifiedWebhook): Promise<void> {
  // @ts-expect-error: un identificador recibido en la petición no es un usuario autenticado
  await db.tenants.asMember({ user: "5f0c…", tenantId: "b1…" }, "tenant.view", ok);
  // @ts-expect-error: tampoco un objeto con la misma forma
  await db.tenants.asMember({ user: { userId: "5f0c…", secondFactor: true, identityConfirmed: true }, tenantId: "b1…" }, "tenant.view", ok);
  // @ts-expect-error: una capacidad sin declarar en la matriz (F1-B6, §2)
  await db.tenants.asMember({ user, tenantId: "b1…" }, "tenant.delete", ok);
  // @ts-expect-error: no se puede entrar sin indicar la capacidad
  await db.tenants.asMember({ user, tenantId: "b1…" }, ok);
  // @ts-expect-error: un webhook sin validar no identifica un comercio
  await db.tenants.byIntegration({ provider: "whatsapp", externalId: "1" }, ok);
  // @ts-expect-error: un tipo de confianza no sirve en lugar del otro
  await db.tenants.byIntegration(user, ok);
  // @ts-expect-error: un tipo de confianza no sirve en lugar del otro
  await db.tenants.membershipsOf(webhook);
  // @ts-expect-error: no hay forma de consultar sin entrar en un comercio
  await Promise.resolve(db.selectFrom);
  // @ts-expect-error: la transacción de comercio solo la crea packages/db
  const forged: TenantTransaction = { tenantId: "b1…", trx: undefined };
  await Promise.resolve(forged);
}

describe("identidades de confianza", () => {
  it("las dos funciones conservan el identificador; los errores de tipo los comprueba la compilación", () => {
    expect(trustAuthenticatedUser("u", { secondFactor: false, identityConfirmed: true })).toEqual({ userId: "u", secondFactor: false, identityConfirmed: true });
    expect(trustVerifiedWebhook("whatsapp", "1")).toEqual({ provider: "whatsapp", externalId: "1" });
    expect(mustNotCompile).toBeTypeOf("function");
  });
});
