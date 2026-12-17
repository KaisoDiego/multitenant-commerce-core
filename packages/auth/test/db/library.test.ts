import { randomBytes } from "node:crypto";
import { openPool } from "@saas/db";
import { getMigrations } from "better-auth/db/migration";
import { Kysely, PostgresDialect } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Api, Browser, startApi } from "../../../../apps/api/test/db/support.js";
import { createProduct, type TestDatabase } from "../../../../db/test/support/database.js";
import { configure, createBetterAuth } from "../../src/options.js";
import type { AuthSchema } from "../../src/schema.js";

let db: TestDatabase;
let api: Api;
let kysely: Kysely<AuthSchema>;
const settings = {
  secrets: [{ version: 1, value: randomBytes(32).toString("hex") }], allowedOrigins: ["https://panel.prueba.invalid"], secureCookies: true, surface: "panel" as const, onLibraryError: () => undefined,
};
beforeAll(async () => {
  db = await createProduct();
  api = startApi(db);
  // Su inspector busca en el esquema por defecto de la conexión.
  const connectionString = `${db.url("saas_auth")}?options=${encodeURIComponent("-c search_path=auth")}`;
  kysely = new Kysely({ dialect: new PostgresDialect({ pool: openPool({ connectionString, maxConnections: 1, applicationName: "test-schema", onIdleError: () => undefined }) }) });
});
afterAll(async () => { await kysely.destroy(); await api.close(); await db.close(); });

const missing = async () => {
  const { toBeCreated, toBeAdded } = await getMigrations(configure(kysely, settings));
  return [...toBeCreated, ...toBeAdded].flatMap((t) => [t.table, ...Object.keys(t.fields)]);
};

describe("B5-02 esquema que espera Better Auth", () => {
  it("coincide con el creado por la migración", async () => { expect(await missing()).toEqual([]); });

  it("inversa: detecta una columna y una tabla que falten", async () => {
    await db.admin("alter table auth.sessions rename column second_factor to otra");
    expect(await missing()).toContain("second_factor");
    await db.admin("alter table auth.sessions rename column otra to second_factor");
    await db.admin("alter table auth.rate_limits rename to otra");
    expect(await missing()).toContain("rate_limits");
    await db.admin("alter table auth.otra rename to rate_limits");
    expect(await missing()).toEqual([]);
  });
});

describe("B5-10 rutas de Better Auth", () => {
  it("ninguna responde en la API, ni con su prefijo ni con el nuestro", async () => {
    const paths = Object.values(createBetterAuth(kysely, settings).api)
      .map((e: unknown) => (typeof e === "function" && "path" in e ? e.path : undefined)).filter((p) => typeof p === "string");
    expect(paths.length).toBeGreaterThan(30);
    for (const p of ["/sign-up/email", "/two-factor/disable", "/update-user"]) expect(paths).toContain(p);
    const b = new Browser(api);
    const answered: string[] = [];
    for (const path of new Set(paths)) {
      for (const prefix of ["/api/auth", "/api/v1/auth"]) {
        for (const method of ["GET", "POST"] as const) {
          const { status } = await b.send(method, prefix + path, method === "POST" ? {} : undefined);
          if (status !== 404) answered.push(`${method} ${prefix}${path}`);
        }
      }
    }
    expect(answered).toEqual(["POST /api/v1/auth/sign-out"]); // la nuestra, con el mismo nombre
  });
});
