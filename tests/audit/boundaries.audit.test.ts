/**
 * Auditoría separada F1, punto 13: las reglas de código de tests/boundaries.test.ts rechazan casos nuevos.
 * No modifica la regla: lee sus patrones del archivo como texto y los aplica a fragmentos escritos por el auditor.
 * Registra también lo que NO detectan y qué carpetas no recorren, para el informe.
 */
import { globSync, readFileSync } from "node:fs";
import { evidence } from "../../db/test/audit/evidence.js";
import { describe, expect, it } from "vitest";

const OUT = new URL("../../docs/evidence/f1-audit-20261213/", import.meta.url);
const write = evidence(OUT);
const source = readFileSync(new URL("../boundaries.test.ts", import.meta.url), "utf8");

function patternOf(name: string): RegExp {
  const at = source.indexOf(`name: "${name}"`);
  const m = /pattern:\s*\/(.+)\/([a-z]*),\n/.exec(source.slice(at));
  if (at < 0 || !m) throw new Error(`regla no encontrada: ${name}`);
  return new RegExp(m[1] ?? "", m[2]);
}

const CONTEXT = patternOf("el contexto y el rol solo los cambian las funciones de access");
const RAW_SQL = patternOf("sin SQL construido como texto");
const log: string[] = [];

describe("auditoría F1 punto 13: la regla rechaza casos nuevos", () => {
  it("detecta variantes nuevas de cambio de contexto o rol", () => {
    const cases = [
      "await sql`select set_config('app.tenant_id', ${id}, true)`.execute(db);",
      "await sql`SET ROLE saas_guard`.execute(trx);",
      "await sql`set session authorization postgres`.execute(trx);",
      "await sql`SET LOCAL app.tenant_id = '1'`.execute(trx);",
      "const t = sql`select current_setting('app.tenant_id')`;",
    ];
    for (const c of cases) log.push(`contexto | detecta=${String(CONTEXT.test(c))} | ${c}`);
    expect(cases.filter((c) => !CONTEXT.test(c))).toEqual([]);
  });

  it("detecta variantes nuevas de SQL construido como texto", () => {
    const cases = [
      "sql.raw(`select * from ${table}`)",
      "sql.lit(userInput)",
      "await pool.query(`select * from x where id = '${id}'`)",
      "await db.executeQuery(CompiledQuery.raw(text))",
      "client.query (text)",
    ];
    for (const c of cases) log.push(`sql-texto | detecta=${String(RAW_SQL.test(c))} | ${c}`);
    expect(cases.filter((c) => !RAW_SQL.test(c))).toEqual([]);
  });

  it("registra lo que la regla no ve (búsqueda de texto, no análisis)", () => {
    const evasions = [
      "client['query'](text)",
      "sql.ref(userColumn)",
      "sql.id(userIdentifier)",
      "sql.table(userTable)",
      "db.dynamic.ref(userColumn)",
      "const q = 'que' + 'ry'; client[q + ''](text)",
      "await sql`SET  ROLE x`.execute(trx)",
    ];
    const contextEvasions = ["await sql`SET  ROLE x`.execute(trx)", "await sql`select pg_catalog.set_config(${'app.tenant'}||'_id', ${id}, true)`"];
    for (const c of evasions) log.push(`no-ve? sql-texto | detecta=${String(RAW_SQL.test(c))} | ${c}`);
    for (const c of contextEvasions) log.push(`no-ve? contexto | detecta=${String(CONTEXT.test(c))} | ${c}`);
    // Alcance: qué carpetas con código de ejecución no recorre la regla.
    const scanned = new Set(globSync("{apps,packages}/*/src/**/*.{ts,tsx,mts,cts,js}").map((f) => f.replaceAll("\\", "/")));
    const outside = globSync("{apps,packages,db}/**/src/**/*.{ts,tsx,mts,cts,js,mjs,cjs}").map((f) => f.replaceAll("\\", "/")).filter((f) => !scanned.has(f) && !f.includes("node_modules"));
    log.push(`archivos de src fuera del recorrido: ${String(outside.length)}`);
    for (const f of outside.toSorted()) log.push(`  fuera: ${f} | sql-texto=${String(RAW_SQL.test(readFileSync(f, "utf8")))} | contexto=${String(CONTEXT.test(readFileSync(f, "utf8")))}`);
    write("20-regla-limites.txt", `${log.join("\n")}\n`);
    expect(log.length).toBeGreaterThan(0);
  });
});
