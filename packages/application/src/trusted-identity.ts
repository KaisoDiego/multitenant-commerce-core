declare const verified: unique symbol;

/** Usuario cuya sesión ya validó el backend. */
export interface AuthenticatedUser {
  readonly [verified]: "user";
  readonly userId: string;
  /** Si esta sesión pasó por el segundo factor. Que la cuenta lo tenga activo no basta. */
  readonly secondFactor: boolean;
  /** Si en esta sesión se confirmó la identidad hace menos de diez minutos. No sustituye ninguna otra comprobación. */
  readonly identityConfirmed: boolean;
}

/** Aviso cuya firma ya se comprobó. Identifica la integración; no prueba nada más. */
export interface VerifiedWebhook {
  readonly [verified]: "webhook";
  readonly provider: string;
  readonly externalId: string;
}

/*
 * Estos tipos evitan errores de programación; no son una frontera de seguridad: desaparecen al compilar.
 * `tests/boundaries.test.ts` enumera los únicos archivos que pueden llamar a estas dos funciones.
 */

/** Solo para el módulo de sesión, `packages/auth`, después de validar la sesión. */
export function trustAuthenticatedUser(userId: string, session: { secondFactor: boolean; identityConfirmed: boolean }): AuthenticatedUser {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- único lugar donde se crea este tipo
  return { userId, secondFactor: session.secondFactor, identityConfirmed: session.identityConfirmed } as AuthenticatedUser;
}

/** Solo para el validador de firma (Fase 3), después de comprobarla. */
export function trustVerifiedWebhook(provider: string, externalId: string): VerifiedWebhook {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- único lugar donde se crea este tipo
  return { provider, externalId } as VerifiedWebhook;
}
