import { describe, expect, it } from "vitest";
import { HOST, loadConfig } from "../src/config.js";

const SECRET = "clave-secreta-de-al-menos-32-caracteres";
const valid = {
  APP_ENV: "production", PLATFORM_DATABASE_URL: "postgresql://p:clave-secreta@127.0.0.1:1/x", SUPPORT_DATABASE_URL: "postgresql://s:clave-secreta@127.0.0.1:1/x",
  AUTH_DATABASE_URL: "postgresql://a:clave-secreta@127.0.0.1:1/x", AUTH_SECRETS: `1:${SECRET}`, PLATFORM_ALLOWED_ORIGINS: "http://localhost:3100",
};

describe("loadConfig de la plataforma", () => {
  it("separa los secretos; la dirección en que escucha no es configurable", () => {
    expect(loadConfig({ ...valid, HOST: "0.0.0.0", PLATFORM_HOST: "0.0.0.0", API_HOST: "0.0.0.0" })).toEqual({
      env: "production", logLevel: "info", port: 3100, maxConnections: 5, allowedOrigins: ["http://localhost:3100"],
      secrets: {
        platformUrl: valid.PLATFORM_DATABASE_URL, supportUrl: valid.SUPPORT_DATABASE_URL, authUrl: valid.AUTH_DATABASE_URL, authSecrets: [{ version: 1, value: SECRET }],
      },
    });
    expect(HOST).toBe("127.0.0.1");
  });

  it.each(Object.keys(valid))("exige %s, sin mostrar valores", (name) => {
    expect(() => loadConfig({ ...valid, [name]: undefined })).toThrow(new RegExp(`^Configuración inválida o ausente: ${name}$`));
  });

  it.each(["https://plataforma.prueba.invalid", "http://10.0.0.1:3100", "*", "", "http://localhost.prueba.invalid:3100"])("rechaza el origen «%s»: solo el extremo local del túnel", (origin) => {
    expect(() => loadConfig({ ...valid, PLATFORM_ALLOWED_ORIGINS: origin })).toThrow("PLATFORM_ALLOWED_ORIGINS");
  });

  it.each(["DATABASE_URL", "MIGRATOR_DATABASE_URL", "ADMIN_DATABASE_URL"])("no arranca con %s, que es de otro proceso", (name) => {
    expect(() => loadConfig({ ...valid, [name]: "postgresql://x:clave-secreta@h/x" })).toThrow(new RegExp(`^Credenciales que no corresponden a este proceso: ${name}$`));
  });
});
