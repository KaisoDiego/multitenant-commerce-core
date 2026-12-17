import { defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";

const conditions = ["source", ...defaultServerConditions];

/**
 * Requiere Docker. Varios archivos a la vez (D-KIT-070): comparten un contenedor salvo los que afectan a todo el
 * servidor, que tienen el suyo (`db/test/support/servers.ts`).
 */
export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    include: ["db/test/**/*.test.ts", "{apps,packages}/*/test/db/**/*.test.ts"],
    // Las pruebas de la auditoría separada escriben su evidencia: se ejecutan aparte, con `pnpm test:audit`.
    exclude: ["**/node_modules/**", "**/audit/**"],
    globalSetup: ["db/test/support/servers.ts"],
    // Tres archivos a la vez (D-KIT-102; antes dos, D-KIT-075), con B6-25 y B6-09 ajustadas a la carga.
    // `pnpm defects` corre con uno los casos con defecto en SQL.
    fileParallelism: true,
    maxWorkers: 3,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
