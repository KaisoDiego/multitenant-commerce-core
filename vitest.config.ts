import { defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";

const conditions = ["source", ...defaultServerConditions];

export default defineConfig({
  // Las pruebas usan el código fuente de los paquetes internos, no un dist posiblemente antiguo.
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: { include: ["apps/*/test/**/*.test.ts", "packages/*/test/**/*.test.ts", "tests/**/*.test.ts"], exclude: ["**/node_modules/**", "**/test/db/**", "tests/audit/**"] },
});
