import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createProduct, testServer, type TestDatabase } from "./support/database.js";

/**
 * La plantilla de `pnpm test:db` (D-KIT-070): una copia debe ser el mismo producto que una base preparada por el
 * camino completo (roles, migraciones e instalador). Se compara el volcado del esquema de cada una, con los permisos
 * de la base, y los datos que dejan las migraciones.
 */
const run = promisify(execFile);

let copy: TestDatabase;
let full: TestDatabase;

beforeAll(async () => {
  copy = await createProduct();
  full = await createProduct({ fullPath: true });
});
afterAll(async () => {
  await copy.close();
  await full.close();
});

/** `pg_dump` del propio contenedor, sin datos y con CREATE DATABASE y sus permisos. */
async function schema(db: TestDatabase): Promise<string> {
  const { stdout } = await run("docker", ["exec", testServer().container, "pg_dump", "-U", "postgres", "--create", "--schema-only", db.name], { maxBuffer: 64 * 1024 * 1024 });
  return stdout
    .replaceAll(db.name, "<base>")
    // Clave aleatoria de cada volcado (PostgreSQL 18), no del contenido.
    .replaceAll(/^\\(?:un)?restrict .*$/gmu, "\\restrict <clave>");
}

/** Filas de cada tabla y el registro de migraciones, sin las fechas de aplicación. */
async function data(db: TestDatabase): Promise<unknown> {
  const tables = await db.admin<{ name: string }>(`
    select format('%I.%I', schemaname, tablename) name from pg_tables
     where schemaname not in ('pg_catalog', 'information_schema') order by 1`);
  const counts: Record<string, number> = {};
  for (const { name } of tables) counts[name] = Number((await db.admin<{ n: string }>(`select count(*) n from ${name}`))[0]?.n);
  const migrations = await db.admin("select name, sha256 from public.migration_checksum order by name");
  return { counts, migrations };
}

describe("plantilla de las pruebas", () => {
  it("la copia viene de la plantilla y la otra base, del camino completo", () => {
    expect(copy.origin).toBe("template");
    expect(full.origin).toBe("full");
  });

  it("el esquema, las funciones, las políticas y los permisos son los mismos", async () => {
    const [a, b] = await Promise.all([schema(copy), schema(full)]);
    expect(a).toContain("CREATE DATABASE <base>");
    expect(a).toContain("GRANT CONNECT ON DATABASE <base> TO saas_app");
    expect(a).toBe(b);
  });

  it("los datos que dejan las migraciones son los mismos", async () => {
    expect(await data(copy)).toEqual(await data(full));
  });
});
