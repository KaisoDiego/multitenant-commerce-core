import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { type DataMigration, parseDataMigration } from "./data-migration-file.js";

export interface MigrationFile {
  /** Nombre sin extensión: `0001_tenancy`. */
  name: string;
  sha256: string;
  sql: string;
  /** Presente si el archivo declara el procedimiento para datos. */
  data?: DataMigration;
}

const FILE_NAME = /^(\d{4})_[a-z0-9_]+\.sql$/;
// Confirmar o cambiar de rol dentro del archivo rompería la transacción única y el procedimiento.
const FORBIDDEN = /^\s*(begin|start\s+transaction|commit|end|rollback|abort|savepoint|release|prepare\s+transaction|(re)?set\s+(session\s+|local\s+)?(role|session\s+authorization))\b[^;]*;/im;

export const sha256 = (content: string | Buffer): string => createHash("sha256").update(content).digest("hex");

/** Sin comentarios ni cuerpos de función: ahí `END;` o `BEGIN` no son control de transacciones. */
function statements(sql: string): string[] {
  const bare = sql.replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, "''").replace(/--.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  return bare.split(";").map((s) => s.trim());
}

export function controlStatement(sql: string): string | undefined {
  return statements(sql).map((s) => FORBIDDEN.exec(`${s};`)?.[0]).find((s) => s !== undefined);
}

/**
 * Con `FORCE`, el dueño no ve filas: un UPDATE cambia cero y una clave foránea se da por válida aunque
 * haya filas inválidas, las dos sin error (B4-23). Solo se admiten con `@data-migration`.
 * No detecta lo que haya dentro de un bloque DO: lo controla la revisión.
 */
const SILENT = /^(update|delete|merge|with)\b|^alter\s+table\b[\s\S]*\b(foreign\s+key|references)\b/i;
export const silentStatement = (sql: string): string | undefined => statements(sql).find((s) => SILENT.test(s));

/** Lee y valida todos los archivos antes de tocar la base. */
export async function readMigrations(directory: string): Promise<MigrationFile[]> {
  const prefixes = new Set<string>();
  const files: MigrationFile[] = [];
  for (const file of (await readdir(directory)).toSorted()) {
    const prefix = FILE_NAME.exec(file)?.[1];
    if (prefix === undefined) throw new Error(`Nombre de migración no válido: ${file}`);
    if (prefixes.has(prefix)) throw new Error(`Número de migración repetido: ${file}`);
    prefixes.add(prefix);
    const content = await readFile(join(directory, file));
    const sql = content.toString("utf8");
    const control = controlStatement(sql);
    if (control !== undefined) throw new Error(`${file} contiene una instrucción prohibida: ${control}`);
    const data = parseDataMigration(file, sql);
    const silent = data ? undefined : silentStatement(sql);
    if (silent !== undefined) throw new Error(`${file} cambia datos o añade una clave foránea: debe declararse con @data-migration`);
    files.push({ name: file.replace(/\.sql$/, ""), sha256: sha256(content), sql, ...(data ? { data } : {}) });
  }
  return files;
}
