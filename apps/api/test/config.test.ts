import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const SECRET = "clave-secreta-de-al-menos-32-caracteres";
const valid = {
  APP_ENV: "staging", DATABASE_URL: "postgresql://u:clave-secreta@127.0.0.1:1/x", AUTH_DATABASE_URL: "postgresql://a:clave-secreta@127.0.0.1:1/x",
  AUTH_SECRETS: `2:${SECRET}:b,1:${SECRET}`, ALLOWED_ORIGINS: "https://panel.prueba.invalid",
};

describe("loadConfig de la API", () => {
  it("aplica valores por defecto y separa los secretos", () => {
    expect(loadConfig(valid)).toEqual({
      env: "staging", logLevel: "info", host: "127.0.0.1", port: 3000, databaseMaxConnections: 10,
      allowedOrigins: ["https://panel.prueba.invalid"], trustedProxies: [],
      secrets: {
        databaseUrl: valid.DATABASE_URL, authDatabaseUrl: valid.AUTH_DATABASE_URL,
        authSecrets: [{ version: 2, value: `${SECRET}:b` }, { version: 1, value: SECRET }],
      },
    });
  });

  it("exige el ambiente: no supone desarrollo", () => {
    expect(() => loadConfig({ ...valid, APP_ENV: undefined })).toThrow("APP_ENV");
  });

  it("nombra las variables inválidas sin mostrar sus valores", () => {
    const env = { ...valid, API_PORT: "abc", DATABASE_URL: "mysql://u:clave-secreta@h/x" };
    expect(() => loadConfig(env)).toThrow(/^Configuración inválida o ausente: API_PORT, DATABASE_URL$/);
  });

  it.each([
    ["AUTH_SECRETS", "1:corta"], ["AUTH_SECRETS", SECRET], ["AUTH_SECRETS", `1:${SECRET},1:${SECRET}`], ["AUTH_SECRETS", ""],
    ["ALLOWED_ORIGINS", ""], ["ALLOWED_ORIGINS", "*"], ["ALLOWED_ORIGINS", "https://x.invalid/"], ["ALLOWED_ORIGINS", "http://x.invalid"],
    ["TRUSTED_PROXIES", "true"], ["TRUSTED_PROXIES", "10.0.0.0/8,proxy.invalid"],
  ])("rechaza %s=%s", (name, value) => {
    expect(() => loadConfig({ ...valid, [name]: value })).toThrow(`Configuración inválida o ausente: ${name}`);
  });

  it("en desarrollo admite un origen sin HTTPS, y acepta varios proxies", () => {
    expect(loadConfig({ ...valid, APP_ENV: "development", ALLOWED_ORIGINS: "http://localhost:5173" }).allowedOrigins).toEqual(["http://localhost:5173"]);
    expect(loadConfig({ ...valid, TRUSTED_PROXIES: "10.0.0.0/8, ::1" }).trustedProxies).toEqual(["10.0.0.0/8", "::1"]);
  });

  it.each(["PLATFORM_DATABASE_URL", "SUPPORT_DATABASE_URL", "MIGRATOR_DATABASE_URL", "ADMIN_DATABASE_URL"])("no arranca con %s, que es de otro proceso", (name) => {
    expect(() => loadConfig({ ...valid, [name]: "postgresql://x:clave-secreta@h/x" })).toThrow(new RegExp(`^Credenciales que no corresponden a este proceso: ${name}$`));
  });
});
