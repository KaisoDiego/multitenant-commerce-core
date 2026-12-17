/**
 * Archivo de migración de datos (diseño F1-B4, §4.2). Declara qué cambia para poder comprobarlo:
 *
 *   -- @data-migration
 *   -- @table app.memberships
 *   -- @pending
 *   role = 'operator' AND …            condición de las filas que faltan por cambiar
 *   -- @update
 *   UPDATE app.memberships SET … WHERE …
 *   -- @foreign-key app.a nombre_fk (tenant_id, b_id) references app.b (tenant_id, id)
 *
 * `@table`, `@pending` y `@update` van juntos; `@foreign-key` puede repetirse o ir solo.
 *
 * `@insert` (diseño F1-B8, §3.5.1) no es una inserción general: solo rellena `app.inventory` desde
 * `app.products` o `app.product_variants`, con las columnas de `INSERTS`. El archivo no contiene SQL:
 * cada línea de `@pending`, `@columns` y `@match` va comentada, y el procedimiento construye la instrucción.
 *
 *   -- @data-migration
 *   -- @insert app.inventory
 *   -- @source app.products
 *   -- @pending
 *   -- s.sale_mode = 'direct'
 *   -- @columns
 *   -- id = gen_random_uuid()
 *   -- …
 *   -- @match
 *   -- product_id = s.id
 *
 * DELETE no se admite.
 */
export interface DataMigration {
  update?: { table: string; pending: string; statement: string };
  insert?: InsertMigration;
  foreignKeys: ForeignKey[];
}

export interface InsertMigration {
  table: string;
  source: string;
  /** Condición sobre la fila de origen `s`. */
  pending: string;
  columns: { column: string; expression: string }[];
  /** Columna del destino que debe ser igual a `s.id`. */
  match: string;
}

export interface ForeignKey {
  child: string;
  name: string;
  columns: string[];
  parent: string;
  parentColumns: string[];
  onDelete?: string;
}

/** Lista cerrada de §3.5.1: cualquier otro destino, origen o columna exige un diseño nuevo. */
export const INSERTS: Readonly<Record<string, Readonly<Record<string, { columns: readonly string[]; match: string }>>>> = {
  "app.inventory": {
    "app.products": { columns: ["id", "product_id", "product_mode", "quantity_scale", "is_available"], match: "product_id" },
    "app.product_variants": { columns: ["id", "variant_id", "quantity_scale", "is_available"], match: "variant_id" },
  },
};

const TABLE = String.raw`[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*`;
const COLUMN = "[a-z_][a-z0-9_]*";
const COLUMNS = String.raw`\(\s*(${COLUMN}(?:\s*,\s*${COLUMN})*)\s*\)`;
const FOREIGN_KEY = new RegExp(
  String.raw`^(${TABLE})\s+(${COLUMN})\s+${COLUMNS}\s+references\s+(${TABLE})\s+${COLUMNS}(?:\s+on delete (cascade|restrict|no action|set null \(${COLUMN}\)))?$`,
);
/** Una columna de `s`, una constante o `gen_random_uuid()`; nada más. */
const EXPRESSION = new RegExp(String.raw`^(s\.${COLUMN}|gen_random_uuid\(\)|true|false|null|-?\d+(\.\d+)?|'[^'\\]*')$`);
const ASSIGNMENT = new RegExp(String.raw`^(${COLUMN})\s*=\s*(.+)$`);
const SINGLE = ["data-migration", "table", "pending", "update", "insert", "source", "columns", "match"];
const INSERT_DIRECTIVES = ["insert", "source", "columns", "match"];

export function parseDataMigration(file: string, sql: string): DataMigration | undefined {
  const fail = (reason: string): never => { throw new Error(`${file}: ${reason}`); };
  if (!/^--\s*@/m.test(sql)) return undefined;
  if (!/^\s*--\s*@data-migration\s*$/m.test(sql)) return fail("falta @data-migration");

  const single = new Map<string, { argument: string; body: string; commented: string[] }>();
  const foreignKeys: ForeignKey[] = [];
  const [before = "", ...sections] = sql.split(/^--\s*@/m);
  if (stripComments(before) !== "") return fail("hay SQL antes de la primera directiva");
  for (const section of sections) {
    const [header = "", ...rest] = section.split("\n");
    const [directive = "", ...words] = header.trim().split(/\s+/);
    const argument = words.join(" ");
    const body = stripComments(rest.join("\n"));
    if (directive === "foreign-key") {
      const m = FOREIGN_KEY.exec(argument);
      if (m === null || body !== "") return fail(`@foreign-key no válida: ${argument}`);
      const [, child = "", name = "", columns = "", parent = "", parentColumns = "", onDelete] = m;
      const key = { child, name, columns: list(columns), parent, parentColumns: list(parentColumns), ...(onDelete ? { onDelete } : {}) };
      if (key.columns.length !== key.parentColumns.length) return fail(`@foreign-key con distinto número de columnas: ${name}`);
      foreignKeys.push(key);
    } else if (SINGLE.includes(directive)) {
      if (single.has(directive)) return fail(`@${directive} repetida`);
      single.set(directive, { argument, body, commented: commentedLines(rest) });
    } else {
      return fail(`directiva desconocida: @${directive}`);
    }
  }

  if (INSERT_DIRECTIVES.some((d) => single.has(d))) {
    if (single.has("table") || single.has("update") || foreignKeys.length > 0) return fail("@insert no se combina con @table, @update ni @foreign-key");
    return { insert: parseInsert(single, fail), foreignKeys };
  }
  for (const [directive, { argument, body }] of single) {
    const wantsArgument = directive === "table";
    const wantsBody = directive === "pending" || directive === "update";
    if (wantsArgument !== (argument !== "") || wantsBody !== (body !== "")) return fail(`@${directive} mal formada`);
  }
  const table = single.get("table")?.argument;
  const pending = single.get("pending")?.body;
  const statement = single.get("update")?.body.replace(/;\s*$/, "");
  if (table === undefined && pending === undefined && statement === undefined) {
    return foreignKeys.length > 0 ? { foreignKeys } : fail("no declara ningún cambio");
  }
  if (table === undefined || pending === undefined || statement === undefined) return fail("@table, @pending y @update van juntos");
  if (!new RegExp(`^${TABLE}$`).test(table)) return fail("@table no válida");
  if (pending.includes(";") || statement.includes(";")) return fail("solo se admite una instrucción, sin punto y coma intermedio");
  if (!new RegExp(String.raw`^update\s+${table.replace(".", String.raw`\.`)}\s`, "i").test(statement)) return fail(`@update debe ser un UPDATE de ${table}`);
  return { update: { table, pending, statement }, foreignKeys };
}

type Sections = Map<string, { argument: string; body: string; commented: string[] }>;

function parseInsert(single: Sections, fail: (reason: string) => never): InsertMigration {
  for (const [directive, { argument, body, commented }] of single) {
    if (body !== "") return fail(`@${directive}: en un archivo con @insert no puede haber SQL, solo comentarios`);
    const wantsArgument = directive === "insert" || directive === "source";
    const wantsLines = directive === "pending" || directive === "columns" || directive === "match";
    if (wantsArgument !== (argument !== "") || wantsLines !== (commented.length > 0)) return fail(`@${directive} mal formada`);
  }
  const table = single.get("insert")?.argument;
  const source = single.get("source")?.argument;
  const pending = single.get("pending")?.commented.join(" ");
  const assignments = single.get("columns")?.commented;
  const match = single.get("match")?.commented;
  if (table === undefined || source === undefined || pending === undefined || assignments === undefined || match === undefined) {
    return fail("@insert, @source, @pending, @columns y @match van juntos");
  }
  const allowed = INSERTS[table];
  if (allowed === undefined) return fail(`@insert solo admite ${Object.keys(INSERTS).join(", ")}`);
  const origin = allowed[source];
  if (origin === undefined) return fail(`@source no admitida para ${table}: ${source}`);
  if (/;|--|\/\*|\bselect\b/i.test(pending)) return fail("@pending: sin punto y coma, comentarios ni subconsultas");

  const columns: InsertMigration["columns"] = [];
  for (const line of assignments) {
    const m = ASSIGNMENT.exec(line);
    const [, column = "", expression = ""] = m ?? [];
    if (m === null || !EXPRESSION.test(expression.trim())) return fail(`@columns no válida: ${line}`);
    if (!origin.columns.includes(column)) return fail(`@columns: ${column} no está entre las columnas admitidas desde ${source}`);
    if (columns.some((c) => c.column === column)) return fail(`@columns: ${column} repetida`);
    columns.push({ column, expression: expression.trim() });
  }
  const missing = origin.columns.filter((c) => !columns.some((x) => x.column === c));
  if (missing.length > 0) return fail(`@columns: faltan ${missing.join(", ")}`);
  if (match.length !== 1 || match[0] !== `${origin.match} = s.id`) return fail(`@match debe ser ${origin.match} = s.id`);
  return { table, source, pending, columns, match: origin.match };
}

/** Contenido de las líneas comentadas, sin `--` ni las vacías. */
const commentedLines = (lines: string[]): string[] =>
  lines.map((l) => /^\s*--(.*)$/.exec(l)?.[1]?.trim() ?? "").filter((l) => l !== "");
const list = (columns: string): string[] => columns.split(",").map((c) => c.trim());
const stripComments = (sql: string): string => sql.replace(/--.*$/gm, "").trim();
