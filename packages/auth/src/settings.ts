import type { ErrorDescription } from "@saas/application";

// Sin importar Better Auth: así quien use este paquete no carga sus tipos.

export const PASSWORD_LENGTH = { min: 12, max: 128 } as const;

export type Surface = "panel" | "platform";

export interface AuthSettings {
  /** La primera es la vigente; las demás solo descifran lo anterior. No registrar. */
  secrets: readonly { version: number; value: string }[];
  /** Proceso al que pertenecen las sesiones. Las de uno no sirven en el otro (F1-B6, §4.1). */
  surface: Surface;
  /** Orígenes exactos desde los que se usa. */
  allowedOrigins: readonly string[];
  /** Falso solo en desarrollo, sin HTTPS. */
  secureCookies: boolean;
  onLibraryError: (error: ErrorDescription | undefined) => void;
}
