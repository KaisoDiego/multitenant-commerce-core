import type { Dependency } from "@saas/application";
import { ErrorCategorySchema, ErrorResponseSchema, HealthResponseSchema } from "@saas/contracts";
import { DomainError } from "@saas/domain";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { parseInput } from "@saas/http";
import { createApp } from "../src/app.js";
import type { Identity } from "../src/identity.js";

const ok: Dependency = { name: "database", check: () => Promise.resolve() };
const down: Dependency = { name: "database", check: () => Promise.reject(new Error("host db-interna clave=secreta")) };
const Body = z.strictObject({ name: z.string().min(1) });

/** Aquí no se prueba la autenticación: cualquier uso falla. Sus pruebas están en `test/db`. */
const unused = async () => Promise.reject(new Error("no previsto"));
const identity: Identity = {
  auth: {
    ...ok, authenticate: unused, signIn: unused, secondFactor: unused, signOut: unused, sessions: unused, revokeSession: unused, revokeOtherSessions: unused,
    changePassword: unused, enroll: unused, activate: unused, regenerateBackupCodes: unused, resetSecondFactor: unused, confirm: unused,
    createInvitedAccount: unused, profiles: unused, reconcile: unused, close: unused,
  },
  tenants: { membershipsOf: unused },
  administration: {
    view: unused, configure: unused, setVisibility: unused, members: unused, changeMember: unused, invitations: unused, invite: unused, revokeInvitation: unused, auditLogs: unused,
    supportRequests: unused, decideSupport: unused, revokeSupport: unused,
  },
  invitations: { preview: unused, accept: unused, beginAccount: unused },
  catalog: {
    categories: unused, category: unused, createCategory: unused, updateCategory: unused, setCategoryState: unused, products: unused, product: unused,
    createProduct: unused, updateProduct: unused, setProductState: unused, setProductPublication: unused, variants: unused, variant: unused,
    createVariant: unused, updateVariant: unused, setVariantState: unused,
  },
  inventory: { inventories: unused, inventory: unused, movements: unused, adjust: unused, setTracking: unused, setAvailability: unused },
  allowedOrigins: ["https://panel.prueba.invalid"],
};

let app: FastifyInstance;
let lines: string[];
function start(dependencies: Dependency[] = [ok]): FastifyInstance {
  lines = [];
  app = createApp({ logLevel: "info", dependencies, identity, readinessTimeoutMs: 100, logStream: { write: (l) => { lines.push(l); } } });
  app.post("/test/body", (request) => ({ name: parseInput(Body, request.body).name }));
  app.get("/test/fail", () => { throw Object.assign(new Error("select * from pedidos"), { detail: "ana@example.com" }); });
  app.get<{ Params: { category: string } }>("/test/domain/:category", (request) => {
    throw new DomainError(ErrorCategorySchema.parse(request.params.category), "test_code", "Mensaje público.");
  });
  return app;
}
afterEach(async () => { await app.close(); });

describe("salud", () => {
  it("live responde aunque falle una dependencia; ready no", async () => {
    start([down]);
    const live = await app.inject("/health/live");
    expect([live.statusCode, HealthResponseSchema.parse(live.json())]).toEqual([200, { status: "alive" }]);
    const ready = await app.inject("/health/ready");
    expect(ready.statusCode).toBe(503);
    expect(ErrorResponseSchema.parse(ready.json()).category).toBe("external_dependency_error");
    expect(ready.body).not.toMatch(/database|db-interna|secreta/);
    expect(lines.join("")).not.toContain("secreta");
    expect(lines.join("")).toContain('"code":"database"'); // los registros sí dicen qué falló
  });

  it("ready responde 200 cuando todo está disponible", async () => {
    const r = await start().inject("/health/ready");
    expect([r.statusCode, HealthResponseSchema.parse(r.json())]).toEqual([200, { status: "ready" }]);
  });
});

describe("formato uniforme de errores", () => {
  it.each([
    ["validation_error", 400], ["authentication_error", 401], ["authorization_error", 403], ["not_found", 404],
    ["state_conflict", 409], ["concurrency_conflict", 409], ["duplicate_operation", 409],
    ["external_dependency_error", 503], ["internal_error", 500],
  ])("%s responde %i", async (category, status) => {
    const r = await start().inject(`/test/domain/${category}`);
    expect(r.statusCode).toBe(status);
    expect(ErrorResponseSchema.parse(r.json())).toMatchObject({ category, code: "test_code", message: "Mensaje público." });
  });

  it("indica el campo inválido sin devolver el valor recibido", async () => {
    const r = await start().inject({ method: "POST", url: "/test/body", payload: { name: "", extra: "valor-privado" } });
    expect(r.statusCode).toBe(400);
    const body = ErrorResponseSchema.parse(r.json());
    expect(body.code).toBe("invalid_input");
    expect(body.details).toContainEqual({ path: "name", issue: "too_small" });
    expect(r.body).not.toContain("valor-privado");
  });

  it("JSON mal formado y ruta inexistente usan el mismo formato", async () => {
    start();
    const bad = await app.inject({ method: "POST", url: "/test/body", headers: { "content-type": "application/json" }, payload: "{" });
    expect([bad.statusCode, ErrorResponseSchema.parse(bad.json()).category]).toEqual([400, "validation_error"]);
    const badUrl = await app.inject("/%zz?token=tk-000");
    expect([badUrl.statusCode, ErrorResponseSchema.parse(badUrl.json()).category]).toEqual([400, "validation_error"]);
    expect(badUrl.body).not.toContain("tk-000");
    const missing = await app.inject("/no-existe");
    expect([missing.statusCode, ErrorResponseSchema.parse(missing.json()).category]).toEqual([404, "not_found"]);
    expect(lines.join("")).not.toContain("tk-000");
  });

  it("un error inesperado no expone detalles ni en la respuesta ni en los registros", async () => {
    const r = await start().inject("/test/fail");
    expect(r.statusCode).toBe(500);
    expect(ErrorResponseSchema.parse(r.json()).code).toBe("internal_error");
    expect(lines.some((l) => l.includes("request failed"))).toBe(true);
    for (const text of [r.body, lines.join("")]) expect(text).not.toMatch(/select \*|ana@example/);
  });
});

describe("registros", () => {
  it("correlacionan con request_id y no incluyen URL, cabeceras ni cuerpo", async () => {
    const r = await start().inject({
      method: "POST", url: "/test/body?token=tk-123", payload: { name: "Ana Perez" },
      headers: { authorization: "Bearer tk-456", cookie: "sesion=tk-789", origin: "https://panel.prueba.invalid", "x-request-id": "elegido-por-el-cliente" },
    });
    expect(r.statusCode).toBe(200);
    const id = String(r.headers["x-request-id"]);
    expect(z.uuid().safeParse(id).success).toBe(true);
    const own = lines.filter((l) => l.includes(`"request_id":"${id}"`));
    expect(own.length).toBeGreaterThanOrEqual(2);
    expect(own.join("")).toContain('"route":"/test/body"');
    expect(lines.join("")).not.toMatch(/tk-\d|Ana Perez|elegido-por|127\.0\.0\.1/);
  });
});
