import type { PostgresPool } from "kysely";
import { Pool } from "pg";
import { discardingPool } from "./discarding-pool.js";

export interface PoolOptions {
  connectionString: string;
  maxConnections: number;
  applicationName: string;
  /** Fallo de una conexión inactiva. Sin este manejador, `pg` terminaría el proceso. */
  onIdleError: (error: Error) => void;
}

/** Pool para Kysely que sobrevive a una conexión cortada. Solo para este paquete y para `packages/auth`. */
export function openPool(options: PoolOptions): PostgresPool {
  const pool = new Pool({
    connectionString: options.connectionString,
    max: options.maxConnections,
    application_name: options.applicationName,
    connectionTimeoutMillis: 5_000,
  });
  pool.on("error", options.onIdleError);
  return discardingPool(pool);
}
