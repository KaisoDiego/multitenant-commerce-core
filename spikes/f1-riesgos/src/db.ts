import { loadEnvFile } from "node:process";
import { type Generated, Kysely, PostgresDialect, sql, type Transaction } from "kysely";
import pg from "pg";

export interface Esquema {
  "tienda.categoria": { tenant_id: string; id: Generated<string>; nombre: string };
  "tienda.producto": { tenant_id: string; id: Generated<string>; categoria_id: string | null; nombre: string };
}

export type Rol = "app" | "auth_app" | "postgres";

export function crearPool(rol: Rol, max: number): pg.Pool {
  if (process.env["PG_APP"] === undefined) loadEnvFile(new URL("../.env", import.meta.url));
  const password = rol === "postgres" ? process.env["PG_ADMIN"] : process.env["PG_APP"];
  if (password === undefined) throw new Error("Falta .env: ejecutar ./db.sh arriba");
  return new pg.Pool({ host: "127.0.0.1", port: 55432, database: "spike", user: rol, password, max });
}

export function crearDb(pool: pg.Pool): Kysely<Esquema> {
  return new Kysely<Esquema>({ dialect: new PostgresDialect({ pool }) });
}

/** Ejecuta `fn` en una transaccion cuyo contexto de tenant termina con ella. */
export async function conTenant<T>(
  db: Kysely<Esquema>,
  tenantId: string,
  fn: (trx: Transaction<Esquema>) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await sql`select set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
    return fn(trx);
  });
}
