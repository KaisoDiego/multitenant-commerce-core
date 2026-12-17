// Auditoría separada F1, reverificación limitada de A-07 y A-08 (mandato F1-B9-MANDATO-REVERIFICACION-A07-A08.md, §4.2).
// Mutantes SQL como los de `pnpm defects` (defects/run.ts): la función con un reemplazo exacto, instalada con
// CREATE OR REPLACE por su propietario en cada base de prueba desechable mediante DEFECT_SQL.
// No modifica ningún archivo del repositorio. Uso: node db/test/audit/p5c/mutants.ts <carpeta de salida>
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const read = (file: string) => readFileSync(new URL(`../../../admin/${file}`, import.meta.url), "utf8");
const FILES = { guard: { sql: read("guard-functions.sql"), owner: "saas_guard" }, access: { sql: read("access-functions.sql"), owner: "saas_resolver" } };

function mutant(schema: keyof typeof FILES, name: string, before: string, after: string): string {
  const { sql, owner } = FILES[schema];
  const found = [...sql.matchAll(new RegExp(`CREATE FUNCTION ${schema}\\.${name}\\(`, "g"))];
  if (found.length !== 1) throw new Error(`${name}: ${String(found.length)} definiciones`);
  const start = found[0]?.index ?? 0;
  const body = sql.slice(start, sql.indexOf("$$;", start) + 2);
  if (body.split(before).length !== 2) throw new Error(`${name}: el anclaje no aparece exactamente una vez`);
  const changed = body.replace(before, after);
  return `set role ${owner}; create or replace function ${changed.slice(changed.indexOf("FUNCTION ") + "FUNCTION ".length)}; reset role`;
}

const LIMIT = "     AND a.opened_at > clock_timestamp() - interval '30 seconds'\n";
const limit = (seconds: number) => mutant("access", "support_tenant", LIMIT, LIMIT.replace("30 seconds", `${String(seconds)} seconds`));
const MUTANTS: Record<string, string> = {
  // Orden de la lista de permisos propios: lo más reciente primero (A3, cambiado en 42cad5b a búsqueda por identificador).
  "O1-own_support_grants-ascendente": mutant("guard", "own_support_grants", "ORDER BY g.created_at DESC, g.id", "ORDER BY g.created_at ASC, g.id"),
  // Resolución del límite de 30 s de un intento de soporte (antes probado a 29 s y 30 s; desde 42cad5b a 27 s y 33 s).
  "L25-support_tenant-25s": limit(25),
  "L28-support_tenant-28s": limit(28),
  "L32-support_tenant-32s": limit(32),
  "L35-support_tenant-35s": limit(35),
};

const out = process.argv[2];
if (out === undefined || out === "") throw new Error("falta la carpeta de salida");
mkdirSync(out, { recursive: true });
for (const [id, sql] of Object.entries(MUTANTS)) writeFileSync(join(out, `${id}.sql`), `${sql}\n`, "utf8");
console.log(Object.keys(MUTANTS).join("\n"));
