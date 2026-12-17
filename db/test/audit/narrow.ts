/** Auditoría separada F1: estrechamiento comprobado de valores desconocidos, sin aserciones de tipo. */

export function rec(v: unknown, what = "valor"): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error(`${what}: no es un objeto`);
  return Object.fromEntries(Object.entries(v));
}

export function str(v: unknown, what = "valor"): string {
  if (typeof v !== "string") throw new Error(`${what}: no es texto`);
  return v;
}

export function strOrNull(v: unknown, what = "valor"): string | null {
  return v === null || v === undefined ? null : str(v, what);
}

export function strs(v: unknown, what = "valor"): string[] {
  if (!Array.isArray(v)) throw new Error(`${what}: no es una lista`);
  return v.map((x, i) => str(x, `${what}[${String(i)}]`));
}

export function strsOrNull(v: unknown, what = "valor"): string[] | null {
  return v === null || v === undefined ? null : strs(v, what);
}

export function recs(v: unknown, what = "valor"): Record<string, unknown>[] {
  if (!Array.isArray(v)) throw new Error(`${what}: no es una lista`);
  return v.map((x, i) => rec(x, `${what}[${String(i)}]`));
}

/** Lista de objetos dentro de un campo: `{ members: [...] }` → `[...]`. */
export const listIn = (body: unknown, field: string): Record<string, unknown>[] => recs(rec(body, "cuerpo")[field], field);

/** Código de un error de PostgreSQL o de la aplicación, o su mensaje. */
export function codeOf(e: unknown): string {
  if (typeof e === "object" && e !== null) {
    if ("code" in e && typeof e.code === "string") return e.code;
    if ("message" in e && typeof e.message === "string") return e.message;
  }
  return typeof e === "string" ? e : "error";
}

export function first<T>(list: readonly T[], what = "lista"): T {
  const [x] = list;
  if (x === undefined) throw new Error(`${what}: vacía`);
  return x;
}

export function nth<T>(list: readonly T[], i: number, what = "lista"): T {
  const x = list[i];
  if (x === undefined) throw new Error(`${what}: sin elemento ${String(i)}`);
  return x;
}

/** El mismo orden que `toSorted()` sin argumento para textos (unidades UTF-16). */
export const byText = (x: string, y: string): number => (x < y ? -1 : x > y ? 1 : 0);
