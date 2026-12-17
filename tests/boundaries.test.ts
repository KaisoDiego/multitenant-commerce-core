import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";

/**
 * Límites de ENT-006 §2.1 y P-020: API → aplicación → dominio; la persistencia implementa puertos.
 * Cada módulo solo importa lo que figura aquí. Añadir una entrada es una decisión de arquitectura.
 */
const ALLOWED: Record<string, readonly string[]> = {
  "packages/domain": [],
  "packages/contracts": ["zod"],
  "packages/application": ["@saas/domain"],
  "packages/db": ["@saas/application", "@saas/domain", "kysely", "pg", "node:crypto"],
  // Único módulo que importa Better Auth; el resto usa su interfaz (ENT-009 §12.1, D-KIT-028).
  "packages/auth": ["@saas/application", "@saas/db", "@saas/domain", "better-auth", "better-auth/api", "better-auth/crypto", "better-auth/plugins/two-factor", "kysely", "zod", "node:crypto"],
  // Lo común a los procesos HTTP. Decide quién llama; nunca qué puede hacer.
  "packages/http": ["@saas/application", "@saas/auth", "@saas/contracts", "@saas/db", "@saas/domain", "fastify", "zod", "node:crypto"],
  // Herramientas de base de datos: no forman parte de la API ni del worker, y nadie las importa.
  db: ["kysely", "kysely/migration", "pg", "node:child_process", "node:crypto", "node:fs", "node:fs/promises", "node:path", "node:url", "node:util"],
  "apps/api": ["@saas/application", "@saas/auth", "@saas/contracts", "@saas/db", "@saas/domain", "@saas/http", "fastify", "zod", "node:net", "node:util"],
  "apps/platform": ["@saas/application", "@saas/auth", "@saas/contracts", "@saas/db", "@saas/domain", "@saas/http", "fastify", "zod"],
  "apps/worker": ["@saas/application", "@saas/db", "pino", "zod"],
};

const Manifest = z.object({ dependencies: z.record(z.string(), z.string()).default({}) });

function importsOf(source: string): string[] {
  const pattern = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']/g;
  return [...source.matchAll(pattern)].map((m) => m[1] ?? "");
}

function violations(module: string, file: string, source: string): string[] {
  const depth = file.split("/").length - module.split("/").length - 2; // carpetas bajo src/
  return importsOf(source).filter((i) => {
    if (i.startsWith("./")) return i.includes("/../");
    if (i.startsWith("../")) return (i.match(/\.\.\//g) ?? []).length > depth;
    return !(ALLOWED[module] ?? []).includes(i);
  });
}

describe("límites entre módulos", () => {
  it("todos los módulos del repositorio están declarados", () => {
    const found = globSync(["{apps,packages}/*/package.json", "db/package.json"]).map((f) => f.replaceAll("\\", "/").replace("/package.json", ""));
    expect(found.toSorted()).toEqual(Object.keys(ALLOWED).toSorted());
  });

  it.each(Object.keys(ALLOWED))("%s solo importa lo permitido", (module) => {
    const files = globSync(`${module}/src/**/*.{ts,tsx,mts,cts,js}`).map((f) => f.replaceAll("\\", "/"));
    expect(files.length).toBeGreaterThan(0);
    const found = files.flatMap((f) => violations(module, f, readFileSync(f, "utf8")).map((i) => `${f} → ${i}`));
    expect(found).toEqual([]);
    const declared = Object.keys(Manifest.parse(JSON.parse(readFileSync(`${module}/package.json`, "utf8"))).dependencies);
    expect(declared.filter((d) => !(ALLOWED[module] ?? []).includes(d))).toEqual([]);
  });

  it("inversa: detecta importaciones prohibidas", () => {
    const source = [
      'import Fastify from "fastify";', 'import { type Kysely,\n sql } from "kysely";', 'export * from "@saas/db";',
      'const x = await import("pg");', 'import "node:fs";', 'import { y } from "../../db/src/index.js";', 'import { z } from "./local.js";',
    ].join("\n");
    expect(violations("packages/domain", "packages/domain/src/a.ts", source)).toEqual([
      "fastify", "kysely", "@saas/db", "pg", "node:fs", "../../db/src/index.js",
    ]);
  });
});

/**
 * Reglas de código del diseño F1-B4 (B4-15, B4-19, B4-20 y condiciones de R1). Son búsquedas de texto:
 * detectan descuidos, no a quien quiera esquivarlas. Cada excepción exige revisión humana.
 */
interface CodeRule { name: string; pattern: RegExp; allowed: readonly string[]; example: string }
const RULES: readonly CodeRule[] = [
  {
    name: "el contexto y el rol solo los cambian las funciones de access",
    pattern: /set_config|current_setting|app\.tenant_id|\bset\s+(local\s+|session\s+)?(role|session\s+authorization)\b/i,
    allowed: [], example: "sql`SET LOCAL ROLE x`",
  },
  {
    name: "sin SQL construido como texto",
    pattern: /\bsql\.(raw|lit)\b|CompiledQuery|\.(query|executeQuery)\s*\(/,
    allowed: ["packages/db/src/discarding-pool.ts"], example: "sql.raw(input)",
  },
  {
    name: "identidades de confianza: solo el módulo de sesión y el validador de firma (Fase 3)",
    pattern: /trustAuthenticatedUser|trustVerifiedWebhook/,
    allowed: ["packages/application/src/trusted-identity.ts", "packages/application/src/index.ts", "packages/auth/src/auth.ts"], example: "trustAuthenticatedUser(req.body.id)",
  },
  {
    name: "conexiones abiertas solo por los paquetes de persistencia y autenticación",
    pattern: /\bopenPool\b/,
    allowed: ["packages/auth/src/auth.ts", "packages/db/src/index.ts", "packages/db/src/pool.ts"], example: "openPool(options)",
  },
  {
    // F1-B7 §5.3: con el contexto del comercio, saas_app ve todo su catálogo. Fase 2 añade antes el rol de solo lectura.
    name: "ninguna ruta entra por slug hasta que exista el rol público de Fase 2",
    pattern: /\bbySlug\b|enter_by_slug/,
    allowed: ["packages/db/src/tenant-access.ts"], example: "tenants.bySlug(request.params.slug, work)",
  },
  {
    name: "sin desactivar el linter: no se fuerzan tipos con `as`",
    pattern: /oxlint-disable|eslint-disable|@ts-(ignore|expect-error|nocheck)/,
    allowed: ["packages/application/src/trusted-identity.ts", "packages/db/src/discarding-pool.ts", "packages/db/src/tenant-access.ts"], example: "// oxlint-disable-next-line",
  },
];

describe("reglas de código de la API, el worker y los paquetes", () => {
  const files = globSync("{apps,packages}/*/src/**/*.{ts,tsx,mts,cts,js}").map((f) => f.replaceAll("\\", "/"));

  it.each(RULES)("$name", ({ pattern, allowed, example }) => {
    expect(files.length).toBeGreaterThan(0);
    expect(files.filter((f) => pattern.test(readFileSync(f, "utf8"))).toSorted()).toEqual(allowed.toSorted());
    expect(pattern.test(example)).toBe(true); // inversa
  });

  it("nadie importa las herramientas de base de datos", () => {
    expect(files.filter((f) => importsOf(readFileSync(f, "utf8")).some((i) => i === "@saas/db-tools" || /(^|\/)\.\.\/db\//.test(i)))).toEqual([]);
  });
});
