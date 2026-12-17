/**
 * Evidencia de las pruebas de la auditoría separada de Fase 1 (O9, D-KIT-085). Solo se escribe con
 * `SAAS_AUDIT_EVIDENCE=1`: sin la variable, `pnpm test:audit` hace las mismas comprobaciones sin tocar `docs/evidence/`,
 * y una corrida de cierre deja el árbol limpio. Con ella escribe exactamente lo mismo que antes.
 *
 *   SAAS_AUDIT_EVIDENCE=1 pnpm test:audit
 */
import { mkdirSync, writeFileSync } from "node:fs";

export const WRITES_EVIDENCE = process.env["SAAS_AUDIT_EVIDENCE"] === "1";

/** Devuelve la función que escribe `name` dentro de `dir`, o que no hace nada si no se pide la evidencia. */
export function evidence(dir: URL): (name: string, text: string, encoding?: BufferEncoding) => void {
  if (WRITES_EVIDENCE) mkdirSync(dir, { recursive: true });
  return (name, text, encoding) => {
    if (WRITES_EVIDENCE) writeFileSync(new URL(name, dir), text, encoding);
  };
}
