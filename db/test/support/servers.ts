import { randomBytes } from "node:crypto";
import { isAbsolute, relative } from "node:path";
import type { TestProject } from "vitest/node";
import { credentials, docker, ISOLATED, isolatedName, RUN_PREFIX_ENV, type Server, type Servers, SERVERS_ENV, ServersSchema, sharedName, startContainer } from "./containers.js";
import { waitForServer } from "./server.js";
import { timed } from "./timing.js";

export { ISOLATED, LOGIN_ROLES, type Server, type Servers } from "./containers.js";

declare module "vitest" {
  export interface ProvidedContext {
    servers?: Servers;
  }
}

/** Ruta relativa a la raíz y con barras normales: así se comparan los archivos aquí y en `database.ts`. */
export const repositoryPath = (root: string, file: string): string =>
  (isAbsolute(file) ? relative(root, file) : file).replaceAll("\\", "/");

/**
 * Preparación de `pnpm test:db`. Los contenedores son propios de la corrida: nombre `saas-test-<corrida>-…` y un
 * puerto libre de este equipo. Solo arranca los que usarán los archivos de la corrida. Si `pnpm defects` le pasa
 * los suyos (`SAAS_TEST_SERVERS`), usa esos y no los borra: son del ejecutor, que los comprueba tras cada caso.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const given = process.env[SERVERS_ENV];
  if (given !== undefined && given !== "") {
    project.provide("servers", ServersSchema.parse(JSON.parse(given)));
    return async () => Promise.resolve();
  }

  const runId = (process.env[RUN_PREFIX_ENV] ?? "") + randomBytes(4).toString("hex");
  const { password, roles } = credentials();
  const files = await filesOfRun(project);
  const isolated = ISOLATED.filter((f) => files === undefined || files.includes(f));
  const needsShared = files === undefined || files.some((f) => !(ISOLATED as readonly string[]).includes(f));

  const started: string[] = [];
  const start = async (name: string, shared: boolean): Promise<Server> => {
    started.push(name);
    const port = await timed("server.run", async () => startContainer(name, password, shared), { container: name });
    await timed("server.wait", async () => waitForServer(port, password), { container: name });
    return { container: name, port, password, template: shared };
  };
  const teardown = async () => {
    await timed("server.teardown", async () => { if (started.length > 0) await docker("rm", "-f", "-v", ...started); });
  };

  try {
    const [shared, own] = await Promise.all([
      needsShared ? start(sharedName(runId), true) : Promise.resolve(undefined),
      Promise.all(isolated.map(async (file) => [file, await start(isolatedName(runId, file), false)] as const)),
    ]);
    const servers: Servers = { isolated: Object.fromEntries(own), roles };
    if (shared !== undefined) servers.shared = shared;
    project.provide("servers", servers);
  } catch (error) {
    await teardown().catch(() => undefined);
    throw error;
  }
  return teardown;
}

/**
 * Archivos que ejecutará la corrida, según los filtros de la línea de órdenes. Vitest no los ofrece a la preparación
 * global: se leen de un campo interno. Si cambia, se arrancan todos los contenedores; cuesta tiempo, no calidad.
 */
async function filesOfRun(project: TestProject): Promise<string[] | undefined> {
  const pattern: unknown = Reflect.get(project.vitest, "filenamePattern");
  if (pattern === undefined) return undefined;
  if (!Array.isArray(pattern) || !pattern.every((p) => typeof p === "string")) return undefined;
  const specifications = await project.vitest.globTestSpecifications(pattern);
  return specifications.filter((s) => s.project.name === project.name).map((s) => repositoryPath(project.config.root, s.moduleId));
}
