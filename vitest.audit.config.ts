import { defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";

const conditions = ["source", ...defaultServerConditions];

/**
 * Pruebas de la auditoría separada de Fase 1 (rama `audit/f1`, D-KIT-054). Con `SAAS_AUDIT_EVIDENCE=1` escriben su
 * evidencia en `docs/evidence/f1-audit-*` (O9, D-KIT-085; ver `db/test/audit/evidence.ts`); sin ella, no tocan el árbol.
 * No forman parte de `pnpm check` ni de `pnpm test:db`.
 * Mismo servidor y mismas reglas que `vitest.db.config.ts`: requiere Docker y va de un archivo en uno.
 */
export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    include: ["db/test/audit/**/*.test.ts", "{apps,packages}/*/test/db/audit/**/*.test.ts", "tests/audit/**/*.test.ts"],
    globalSetup: ["db/test/support/server.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
