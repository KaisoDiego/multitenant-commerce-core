import type { PostgresPool, PostgresPoolClient } from "kysely";
import type { Pool, PoolClient } from "pg";

/** SQLSTATE de las funciones de entrada cuando ya había un comercio fijado. */
export const CONTEXT_ALREADY_SET = "TC001";

/**
 * Pool que destruye una conexión en tres casos que Kysely no cubre:
 * - Una función de entrada la encontró con un comercio ya fijado. El `ROLLBACK` funciona, pero un
 *   valor fijado para toda la sesión sobreviviría y llegaría a la siguiente petición.
 * - Se cortó mientras estaba en uso. `pg` solo escucha los errores de las conexiones inactivas:
 *   sin este manejador, el corte terminaría el proceso. La consulta en curso recibe su propio error.
 * - El servidor la cortó durante una consulta (`pg_terminate_backend`, apagado): llega un error de
 *   severidad FATAL. `pg` solo hace fallar esa consulta y la sigue dando por usable hasta que se cierra
 *   el socket; liberada antes, el pool se la daría a la petición siguiente (hallazgo de B5-20, D-KIT-078).
 */
export function discardingPool(pool: Pool): PostgresPool {
  return {
    options: pool.options,
    connect: async () => wrap(await pool.connect()),
    end: async () => { await pool.end(); },
  };
}

function wrap(client: PoolClient): PostgresPoolClient {
  let discard = false;
  const onError = (): void => { discard = true; };
  client.on("error", onError);
  const query = async (text: string, values: readonly unknown[]): Promise<unknown> => {
    try {
      return await client.query(text, [...values]);
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === CONTEXT_ALREADY_SET) discard = true;
      if (error instanceof Error && "severity" in error && (error.severity === "FATAL" || error.severity === "PANIC")) discard = true;
      throw error;
    }
  };
  return {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Kysely declara otra variante para cursores, que aquí no se usa
    query: query as PostgresPoolClient["query"],
    release: (destroy?: boolean) => {
      client.release(destroy === true || discard);
      // Después de liberar: para entonces `pg` ya vuelve a escuchar los errores.
      client.off("error", onError);
    },
  };
}
