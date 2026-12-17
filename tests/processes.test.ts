import { type ChildProcess, spawn } from "node:child_process";
import { connect } from "node:net";
import { networkInterfaces } from "node:os";
import { afterEach, describe, expect, it } from "vitest";

// Arranca los procesos compilados: requiere `pnpm build` (lo hace `pnpm check`).
const SECRET = "clave-secreta";
const base = { APP_ENV: "development", API_PORT: "0", DATABASE_URL: `postgresql://u:${SECRET}@127.0.0.1:1/x` }; // puerto 1: sin base
const auth = { AUTH_DATABASE_URL: base.DATABASE_URL, AUTH_SECRETS: `1:${SECRET.repeat(4)}`, ALLOWED_ORIGINS: "http://localhost:5173" };
const platform = {
  ...auth, APP_ENV: "development", PLATFORM_PORT: "0", PLATFORM_DATABASE_URL: base.DATABASE_URL, SUPPORT_DATABASE_URL: base.DATABASE_URL, PLATFORM_ALLOWED_ORIGINS: "http://localhost:3100",
};
let child: ChildProcess | undefined;

function run(app: "api" | "worker" | "platform", env: Record<string, string>) {
  let output = "";
  const p = spawn(process.execPath, [`apps/${app}/dist/main.js`], {
    // Solo lo imprescindible del entorno real, para no heredar configuración del equipo.
    env: { ...(process.env["SystemRoot"] ? { SystemRoot: process.env["SystemRoot"] } : {}), ...env },
  });
  child = p;
  p.stdout.on("data", (d: Buffer) => { output += d.toString(); });
  p.stderr.on("data", (d: Buffer) => { output += d.toString(); });
  const exit = new Promise<number | null>((resolve) => { p.on("exit", resolve); });
  return { output: () => output, exit };
}
afterEach(() => { child?.kill(); });

const reaches = async (host: string, port: number) => new Promise<boolean>((resolve) => {
  const s = connect({ host, port, timeout: 1_000 });
  const end = (ok: boolean) => () => { s.destroy(); resolve(ok); };
  s.on("connect", end(true)).on("error", end(false)).on("timeout", end(false));
});

// Cada prueba arranca un proceso de Node: con el equipo cargado, arrancar y salir pasó de 5 s (D-KIT-057).
// Comprueban códigos de salida, salud y que no se muestran secretos, no la velocidad.
describe("procesos compilados", { timeout: 20_000 }, () => {
  it.each(["api", "worker"] as const)("%s no arranca con configuración inválida ni muestra secretos", async (app) => {
    const p = run(app, { DATABASE_URL: `mysql://u:${SECRET}@h/x` });
    expect(await p.exit).toBe(1);
    expect(p.output()).toContain("APP_ENV, DATABASE_URL");
    expect(p.output()).not.toContain(SECRET);
  });

  it("la API arranca sin base de datos: viva, pero no disponible", async () => {
    const p = run("api", { ...base, ...auth });
    await expect.poll(p.output, { timeout: 10_000 }).toContain("Server listening at");
    const url = /http:\/\/127\.0\.0\.1:\d+/.exec(p.output())?.[0] ?? "";
    expect((await fetch(`${url}/health/live`)).status).toBe(200);
    expect((await fetch(`${url}/health/ready`)).status).toBe(503);
    expect(p.output()).not.toContain(SECRET);
  });

  it("la plataforma solo escucha en el propio equipo, y no arranca con la credencial de la API", async () => {
    const p = run("platform", { ...platform, HOST: "0.0.0.0" });
    await expect.poll(p.output, { timeout: 10_000 }).toContain("Server listening at");
    const [, port] = /http:\/\/127\.0\.0\.1:(\d+)/.exec(p.output()) ?? [];
    expect((await fetch(`http://127.0.0.1:${String(port)}/health/live`)).status).toBe(200);
    expect((await fetch(`http://127.0.0.1:${String(port)}/health/ready`)).status).toBe(503);
    const outside = Object.values(networkInterfaces()).flat().filter((a) => a !== undefined && !a.internal && a.family === "IPv4").map((a) => a?.address ?? "");
    expect(await Promise.all(outside.map(async (host) => reaches(host, Number(port))))).toEqual(outside.map(() => false));
    expect(p.output()).not.toContain(SECRET);
    child?.kill();

    const foreign = run("platform", { ...platform, DATABASE_URL: base.DATABASE_URL });
    expect(await foreign.exit).toBe(1);
    expect(foreign.output()).toContain("Credenciales que no corresponden a este proceso: DATABASE_URL");
    expect(foreign.output()).not.toContain(SECRET);
  }, 20_000);

  it.each(["api", "worker"] as const)("%s no arranca con las credenciales de la plataforma ni de soporte", async (app) => {
    const p = run(app, { ...base, ...(app === "api" ? auth : {}), PLATFORM_DATABASE_URL: base.DATABASE_URL, SUPPORT_DATABASE_URL: base.DATABASE_URL });
    expect(await p.exit).toBe(1);
    expect(p.output()).toContain("PLATFORM_DATABASE_URL, SUPPORT_DATABASE_URL");
  });

  it("el worker arranca sin base de datos y lo informa", async () => {
    const p = run("worker", base);
    await expect.poll(p.output, { timeout: 10_000 }).toContain("not ready");
    expect(p.output()).toContain("started");
    expect(p.output()).not.toContain(SECRET);
  });

  // Windows no entrega SIGTERM: termina el proceso sin avisar. Se comprueba en Linux.
  it.skipIf(process.platform === "win32").each([["api", "Server listening at"], ["platform", "Server listening at"], ["worker", "not ready"]] as const)(
    "%s se cierra de forma ordenada con SIGTERM",
    async (app, started) => {
      const p = run(app, { api: { ...base, ...auth }, platform, worker: base }[app]);
      await expect.poll(p.output, { timeout: 10_000 }).toContain(started);
      child?.kill("SIGTERM");
      expect(await p.exit).toBe(0);
      expect(p.output()).toContain("shutting down");
    },
  );
});
