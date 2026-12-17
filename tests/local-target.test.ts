import { describe, expect, it } from "vitest";
import { DEFAULT_TARGET, localTarget } from "../db/src/local-target.js";

describe("base local: contenedor y puerto (D-KIT-052)", () => {
  it("sin variables, la de siempre", () => {
    expect(localTarget({})).toEqual({ name: "saas-dev-pg18", port: 55432 });
    expect(DEFAULT_TARGET).toEqual({ name: "saas-dev-pg18", port: 55432 });
  });

  it("otra base aislada con nombre y puerto propios", () => {
    expect(localTarget({ LOCAL_DB_NAME: "saas-audit-pg18", LOCAL_DB_PORT: "55434" })).toEqual({ name: "saas-audit-pg18", port: 55434 });
  });

  it.each([
    ["deploy-db-1", "55434"],
    ["saas-test-pg18", "55434"],
    ["Saas-Audit", "55434"],
    ["saas-", "55434"],
    ["saas-audit;rm", "55434"],
    ["", "55434"],
  ])("rechaza el nombre %j", (name, port) => {
    expect(() => localTarget({ LOCAL_DB_NAME: name, LOCAL_DB_PORT: port })).toThrow(/LOCAL_DB_NAME/);
  });

  it.each(["55433", "80", "70000", "5543x", "", "55434.5", " 55434"])("rechaza el puerto %j", (port) => {
    expect(() => localTarget({ LOCAL_DB_NAME: "saas-audit-pg18", LOCAL_DB_PORT: port })).toThrow(/LOCAL_DB_PORT/);
  });

  it("nombre y puerto van juntos: nunca otra base en el puerto de la de siempre, ni la de siempre en otro puerto", () => {
    expect(() => localTarget({ LOCAL_DB_NAME: "saas-audit-pg18" })).toThrow(/van juntos/);
    expect(() => localTarget({ LOCAL_DB_PORT: "55434" })).toThrow(/van juntos/);
    expect(() => localTarget({ LOCAL_DB_NAME: "saas-dev-pg18", LOCAL_DB_PORT: "55434" })).toThrow(/van juntos/);
  });
});
