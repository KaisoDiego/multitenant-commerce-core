/**
 * Selección de casos por código cambiado (nivel N2, D-KIT-087): `pnpm defects --changed=<referencia>` ejecuta solo los
 * casos aplicables relacionados con lo que cambió desde la referencia. Es la idea de Google de mutar solo el código
 * cambiado. El cierre de fase (N3) sigue ejecutando la lista completa.
 *
 * Un caso se selecciona si se cumple cualquiera de estas condiciones, y la selección prefiere sobrar a faltar:
 * - cambia un archivo (`file`) que cambió;
 * - sustituye una función (`function`) cuya definición cambió, o que no existía en la referencia;
 * - ejecuta SQL (`sql`) y cambió alguna migración o algo en `db/admin/` (roles, permisos o políticas);
 * - una de sus pruebas (`tests`, archivos o carpetas) cambió: solo archivos `*.test.ts` fuera de `audit/`, que es lo
 *   que ejecutan `test:db` y `pnpm check`;
 * - es nuevo: su identificador no existía en la referencia.
 *
 * No selecciona por cambios en el soporte de las pruebas (`test/support`): esos cambios los cubre la pasada de
 * `test:db` del cierre de bloque, y seleccionar por ellos equivaldría casi siempre a la lista completa.
 */
import type { DefectCase } from "./model.ts";

export const definition = (schema: string, name: string) => new RegExp(String.raw`CREATE (?:OR REPLACE )?FUNCTION ${schema}\.${name}\(`, "g");

/** Texto de la definición de `schema.name` en `text`, hasta su `$$;`, o `undefined` si no está una sola vez. */
export function functionText(text: string, schema: string, name: string): string | undefined {
  const found = [...text.matchAll(definition(schema, name))];
  if (found.length !== 1) return undefined;
  const start = found[0]?.index ?? 0;
  const end = text.indexOf("$$;", start);
  return end === -1 ? undefined : text.slice(start, end + 3);
}

export interface ChangeSet {
  /** Rutas cambiadas desde la referencia, relativas a la raíz y con `/`. */
  readonly files: ReadonlySet<string>;
  /** Contenido de un archivo en la referencia, o `undefined` si no existía. */
  readonly before: (path: string) => string | undefined;
  /** Contenido actual de un archivo. */
  readonly now: (path: string) => string;
  /** Identificadores de caso que existían en la referencia. */
  readonly knownIds: ReadonlySet<string>;
}

/** Motivos por los que el caso está relacionado con el cambio; vacío si no lo está. */
export function reasons(c: DefectCase, changes: ChangeSet): string[] {
  const why: string[] = [];
  if (!changes.knownIds.has(c.id)) why.push("caso nuevo");
  const schemaChanged = [...changes.files].some((f) => f.startsWith("db/migrations/") || f.startsWith("db/admin/"));
  for (const change of c.changes) {
    switch (change.kind) {
      case "file": {
        if (changes.files.has(change.file)) why.push(`cambió ${change.file}`);
        break;
      }
      case "function": {
        if (!changes.files.has(change.file)) break;
        const before = changes.before(change.file);
        const old = before === undefined ? undefined : functionText(before, change.schema, change.name);
        if (old !== functionText(changes.now(change.file), change.schema, change.name)) why.push(`cambió ${change.schema}.${change.name}`);
        break;
      }
      case "sql": {
        if (schemaChanged) why.push("SQL del caso y cambios en db/migrations o db/admin");
        break;
      }
    }
  }
  const testFiles = [...changes.files].filter((f) => f.endsWith(".test.ts") && !f.split("/").includes("audit"));
  for (const t of c.tests) if (testFiles.some((f) => f === t || f.startsWith(`${t.replace(/\/$/, "")}/`))) why.push(`cambió su prueba ${t}`);
  return [...new Set(why)];
}
