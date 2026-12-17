import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { promisify } from "node:util";
import { Client } from "pg";
import type { TestProject } from "vitest/node";
import { timed } from "./timing.js";

const run = promisify(execFile);
const docker = async (...args: string[]) => (await run("docker", args)).stdout.trim();

/** Contenedor propio de las pruebas, con puerto propio. No usa ni toca otras instancias del equipo. */
const NAME = "saas-test-pg18";
const PORT = 55433;

declare module "vitest" {
  export interface ProvidedContext {
    pg: { container: string; port: number; password: string };
  }
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const password = randomBytes(16).toString("hex");
  await timed("server.rm", async () => docker("rm", "-f", "-v", NAME).catch(() => undefined));
  await timed("server.run", async () => docker("run", "-d", "--name", NAME, "-p", `127.0.0.1:${String(PORT)}:5432`, "-e", `POSTGRES_PASSWORD=${password}`, "postgres:18-alpine"));
  await timed("server.wait", async () => waitForServer(PORT, password));
  project.provide("pg", { container: NAME, port: PORT, password });
  return async () => { await timed("server.teardown", async () => docker("rm", "-f", "-v", NAME)); };
}

/** Detiene el servidor sin cierre ordenado y lo vuelve a arrancar, como en un corte de energía. */
export async function killAndRestart(pg: { container: string; port: number; password: string }): Promise<void> {
  await timed("server.kill-restart", async () => {
    await docker("kill", "-s", "KILL", pg.container);
    await docker("start", pg.container);
    await waitForServer(pg.port, pg.password);
  });
}

export async function waitForServer(port: number, password: string): Promise<void> {
  // La imagen arranca dos veces al inicializar: solo la definitiva acepta conexiones por TCP.
  for (let i = 0; ; i++) {
    const client = new Client({ host: "127.0.0.1", port, user: "postgres", password, database: "postgres", connectionTimeoutMillis: 2_000 });
    client.on("error", () => undefined);
    try {
      await client.connect();
      await client.query("select 1");
      await client.end();
      return;
    } catch (error) {
      await client.end().catch(() => undefined);
      if (i >= 60) throw error;
      await new Promise((r) => { setTimeout(r, 500); });
    }
  }
}
