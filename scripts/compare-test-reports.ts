/**
 * Equivalencia de las pruebas entre dos corridas (plan de optimización §6, D-KIT-066).
 *
 *   node scripts/compare-test-reports.ts vitest <antes.json> <después.json>
 *     Informes JSON de Vitest (`--reporter=json`): mismos archivos, mismas pruebas con el mismo nombre completo,
 *     mismos recuentos y todas aprobadas u omitidas igual en las dos.
 *   node scripts/compare-test-reports.ts defects <antes/report.json> <después/report.json>
 *     Informes de `pnpm defects`: mismos casos y todos detectados por su prueba esperada en las dos.
 *
 * Las rutas se comparan desde la raíz del repositorio, para poder comparar copias limpias en carpetas distintas.
 * Termina con código 1 si hay cualquier diferencia o fallo, y lo imprime.
 */
import { readFileSync } from "node:fs";
import { z } from "zod";

const Assertion = z.object({ ancestorTitles: z.array(z.string()), title: z.string(), status: z.string() });
const Vitest = z.object({
  numTotalTests: z.number(),
  testResults: z.array(z.object({ name: z.string(), status: z.string(), assertionResults: z.array(Assertion) })),
});
const Defects = z.object({ commit: z.string(), results: z.array(z.object({ id: z.string(), outcome: z.string() })) });

const relative = (path: string) => path.replaceAll("\\", "/").replace(/^.*?\/(?=(?:db|apps|packages|tests)\/)/, "");
const load = (file: string): unknown => JSON.parse(readFileSync(file, "utf8"));

function difference(label: string, before: readonly string[], after: readonly string[]): string[] {
  const a = new Set(before);
  const b = new Set(after);
  return [
    ...before.filter((x) => !b.has(x)).map((x) => `${label} solo antes: ${x}`),
    ...after.filter((x) => !a.has(x)).map((x) => `${label} solo después: ${x}`),
  ];
}

function duplicates(label: string, items: readonly string[]): string[] {
  const seen = new Set<string>();
  return items.filter((x) => (seen.has(x) ? true : (seen.add(x), false))).map((x) => `${label} repetida: ${x}`);
}

function view(file: string) {
  const report = Vitest.parse(load(file));
  const files = report.testResults.map((r) => relative(r.name)).toSorted();
  const tests = report.testResults.flatMap((r) => r.assertionResults.map((a) => ({ name: `${relative(r.name)} :: ${[...a.ancestorTitles, a.title].join(" > ")}`, status: a.status })));
  return { report, files, tests };
}

function vitest(beforeFile: string, afterFile: string): string[] {
  const before = view(beforeFile);
  const after = view(afterFile);
  const problems = [
    ...difference("Archivo", before.files, after.files),
    ...difference("Prueba", before.tests.map((t) => t.name), after.tests.map((t) => t.name)),
    ...duplicates("Prueba (antes)", before.tests.map((t) => t.name)),
    ...duplicates("Prueba (después)", after.tests.map((t) => t.name)),
  ];
  for (const [label, side] of [["antes", before], ["después", after]] as const) {
    for (const r of side.report.testResults) if (r.status !== "passed") problems.push(`Archivo ${r.status} (${label}): ${relative(r.name)}`);
    for (const t of side.tests) if (t.status !== "passed" && t.status !== "skipped" && t.status !== "pending") problems.push(`Prueba ${t.status} (${label}): ${t.name}`);
  }
  const statusBefore = new Map(before.tests.map((t) => [t.name, t.status]));
  for (const t of after.tests) {
    const s = statusBefore.get(t.name);
    if (s !== undefined && s !== t.status) problems.push(`Estado distinto: ${t.name} (${s} → ${t.status})`);
  }
  const count = (side: ReturnType<typeof view>) => `${String(side.files.length)} archivos, ${String(side.tests.length)} pruebas (${String(side.tests.filter((t) => t.status === "passed").length)} aprobadas)`;
  console.log(`Antes:   ${count(before)}\nDespués: ${count(after)}`);
  return problems;
}

function defects(beforeFile: string, afterFile: string): string[] {
  const before = Defects.parse(load(beforeFile));
  const after = Defects.parse(load(afterFile));
  const problems = difference("Caso", before.results.map((r) => r.id), after.results.map((r) => r.id));
  for (const [label, side] of [["antes", before], ["después", after]] as const) {
    for (const r of side.results) if (r.outcome !== "detected") problems.push(`Caso ${r.id} ${r.outcome} (${label})`);
  }
  const detected = (side: typeof before) => side.results.filter((r) => r.outcome === "detected").length;
  console.log(`Antes:   ${String(detected(before))}/${String(before.results.length)} detectados (${before.commit})\nDespués: ${String(detected(after))}/${String(after.results.length)} detectados (${after.commit})`);
  return problems;
}

const [mode, beforeFile, afterFile] = process.argv.slice(2);
if ((mode !== "vitest" && mode !== "defects") || beforeFile === undefined || afterFile === undefined) {
  console.error("Uso: node scripts/compare-test-reports.ts vitest|defects <antes.json> <después.json>");
  process.exit(2);
}
const problems = mode === "vitest" ? vitest(beforeFile, afterFile) : defects(beforeFile, afterFile);
console.log(problems.length === 0 ? "Equivalentes: sin diferencias." : `${String(problems.length)} diferencias:\n${problems.join("\n")}`);
process.exitCode = problems.length === 0 ? 0 : 1;
