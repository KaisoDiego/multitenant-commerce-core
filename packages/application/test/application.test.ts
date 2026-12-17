import { DomainError } from "@saas/domain";
import { describe, expect, it } from "vitest";
import { checkReadiness, type Dependency, describeError } from "../src/index.js";

const ok: Dependency = { name: "ok", check: () => Promise.resolve() };
const failing: Dependency = { name: "cola", check: () => Promise.reject(Object.assign(new Error("interno"), { code: "ECONNREFUSED" })) };
const hung: Dependency = { name: "lenta", check: () => new Promise(() => {}) };

describe("checkReadiness", () => {
  it("termina si todas las dependencias responden", async () => {
    await expect(checkReadiness([ok, ok], 50)).resolves.toBeUndefined();
  });

  it.each([["falla", failing, "ECONNREFUSED"], ["no responde a tiempo", hung, "TIMEOUT"]])("rechaza si una %s y registra cuál y por qué", async (_caso, dependency, reason) => {
    const error: unknown = await checkReadiness([ok, dependency], 50).catch((e: unknown) => e);
    if (!(error instanceof DomainError)) throw new TypeError("se esperaba un DomainError");
    expect(error).toMatchObject({ category: "external_dependency_error", code: "dependency_unavailable" });
    expect(error.message).not.toContain(dependency.name); // el nombre interno no llega al cliente
    const failure = describeError(error).causes?.[0]?.causes?.[0];
    expect(failure).toMatchObject({ name: "DependencyFailure", code: dependency.name, causes: [{ code: reason }] });
    expect(JSON.stringify(describeError(error))).not.toContain("interno");
  });
});

describe("describeError", () => {
  it("conserva tipo, código y ubicación, pero no mensajes ni valores de filas", () => {
    const error = Object.assign(new Error("clave ana@example.com\nsegunda línea ana@example.com"), {
      code: "23505", detail: "Key (email)=(ana@example.com) already exists.",
    });
    const description = describeError(error);
    expect(description).toMatchObject({ name: "Error", code: "23505" });
    expect(description.stack).toContain("application.test.ts");
    expect(JSON.stringify(description)).not.toContain("ana@example.com");
  });

  it("admite valores que no son errores sin copiarlos", () => {
    expect(describeError("secreto")).toEqual({ name: "NonError" });
  });
});
