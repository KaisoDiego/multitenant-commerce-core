/**
 * Contenedores de las pruebas de base de datos, comunes a la preparación de Vitest (`servers.ts`) y a
 * `pnpm defects` (`defects/run.ts`), que los reutiliza entre casos (D-KIT-073). Solo usa Node y zod: el ejecutor
 * de defectos lo carga con Node, sin Vite.
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { basename } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

const run = promisify(execFile);
export const docker = async (...args: string[]): Promise<string> => (await run("docker", args)).stdout.trim();

/**
 * Archivos con efectos sobre todo el servidor: cambian la configuración con `ALTER SYSTEM`, limitan las conexiones
 * de un rol o reinician PostgreSQL. Cada uno tiene su propio contenedor, con el camino completo. El resto comparte uno.
 */
export const ISOLATED = ["db/test/context.test.ts", "db/test/data-migrations.test.ts", "db/test/support-access.test.ts"] as const;

/** Roles del producto con contraseña: la misma en todos los contenedores de la corrida. */
export const LOGIN_ROLES = ["saas_migrator", "saas_app", "saas_worker", "saas_auth", "saas_platform", "saas_support"] as const;

/** Contenedores ya arrancados que `pnpm defects` pasa a cada corrida de Vitest, en JSON. */
export const SERVERS_ENV = "SAAS_TEST_SERVERS";

/**
 * Prefijo del identificador de corrida de los contenedores que arranca una corrida de Vitest. Lo fija cada trabajador
 * de `pnpm defects --workers` para reconocer los suyos (`defects/workers.ts`). Sin la variable, como siempre.
 */
export const RUN_PREFIX_ENV = "SAAS_TEST_RUN_PREFIX";

const ServerSchema = z.object({
  container: z.string().regex(/^saas-test-[a-z0-9-]+$/),
  port: z.number().int().min(1024).max(65_535),
  password: z.string().regex(/^[0-9a-f]{32}$/),
  /** Solo el contenedor compartido construye la plantilla. */
  template: z.boolean(),
});
const Secret = z.string().regex(/^[0-9a-f]{32}$/);
export const ServersSchema = z.object({
  shared: ServerSchema.optional(),
  /** Por archivo, con la ruta relativa a la raíz del repositorio y barras normales. */
  isolated: z.record(z.string(), ServerSchema),
  roles: z.object({ saas_migrator: Secret, saas_app: Secret, saas_worker: Secret, saas_auth: Secret, saas_platform: Secret, saas_support: Secret }),
});
export type Server = z.infer<typeof ServerSchema>;
export type Servers = z.infer<typeof ServersSchema>;

export const secret = (): string => randomBytes(16).toString("hex");

/** Claves de una corrida: la del administrador y las de los roles, iguales en todos sus contenedores. */
export const credentials = (): { password: string; roles: Servers["roles"] } => ({
  password: secret(),
  roles: { saas_migrator: secret(), saas_app: secret(), saas_worker: secret(), saas_auth: secret(), saas_platform: secret(), saas_support: secret() },
});

export const sharedName = (runId: string): string => `saas-test-${runId}-shared`;
export const isolatedName = (runId: string, file: string): string => `saas-test-${runId}-${basename(file, ".test.ts")}`;

/**
 * Arranca un contenedor en un puerto libre y devuelve el puerto, sin esperar a que acepte conexiones.
 * El compartido admite más conexiones: varios archivos abren sus pools contra él. `fsync` y `synchronous_commit`
 * no se tocan, y los aislados no llevan parámetros: `support-access` cambia `fsync` con ALTER SYSTEM, y `-c` lo impediría.
 */
export async function startContainer(name: string, password: string, shared: boolean): Promise<number> {
  const port = await freePort();
  await docker("run", "-d", "--name", name, "-p", `127.0.0.1:${String(port)}:5432`, "-e", `POSTGRES_PASSWORD=${password}`,
    "postgres:18-alpine", ...(shared ? ["-c", "max_connections=400"] : []));
  return port;
}

/** Puerto libre en 127.0.0.1, elegido por el sistema. */
async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (address === null || typeof address === "string") reject(new Error("sin puerto"));
        else resolve(address.port);
      });
    });
  });
}
