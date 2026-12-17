/**
 * Contenedor, volumen y puerto de la base local de desarrollo. Por defecto, `saas-dev-pg18` en 55432.
 * `LOCAL_DB_NAME` y `LOCAL_DB_PORT` crean otra base aislada y desechable, por ejemplo para una auditoría,
 * sin tocar la de siempre (D-KIT-051, D-KIT-052).
 */
export interface LocalTarget {
  readonly name: string;
  readonly port: number;
}

export const DEFAULT_TARGET: LocalTarget = { name: "saas-dev-pg18", port: 55432 };

/** Solo contenedores de este proyecto; nunca el de las pruebas, que se borra en cada corrida. */
const NAME = /^saas-[a-z0-9][a-z0-9-]{0,40}$/;
const RESERVED = new Set(["saas-test-pg18"]);
const RESERVED_PORTS = new Set([55433]);

export function localTarget(env: Readonly<Record<string, string | undefined>>): LocalTarget {
  const name = env["LOCAL_DB_NAME"] ?? DEFAULT_TARGET.name;
  const rawPort = env["LOCAL_DB_PORT"];
  if (!NAME.test(name) || RESERVED.has(name)) {
    throw new Error(`LOCAL_DB_NAME no válido: debe empezar por «saas-», usar minúsculas, cifras y guiones, y no ser saas-test-pg18`);
  }
  const port = rawPort === undefined ? DEFAULT_TARGET.port : Number(rawPort);
  if (!/^\d+$/.test(rawPort ?? String(port)) || !Number.isInteger(port) || port < 1024 || port > 65_535 || RESERVED_PORTS.has(port)) {
    throw new Error("LOCAL_DB_PORT no válido: un número entre 1024 y 65535, distinto de 55433 (pruebas)");
  }
  if ((name === DEFAULT_TARGET.name) !== (port === DEFAULT_TARGET.port)) {
    throw new Error("LOCAL_DB_NAME y LOCAL_DB_PORT van juntos: la base por defecto usa los dos valores por defecto, y otra base, otros dos");
  }
  return { name, port };
}
