/**
 * Defectos introducidos a propósito (diseño F1-B9 §3.1, decisión 2a).
 *
 * Cada caso de los bloques 4 a 9 tiene una clase. Solo los aplicables se ejecutan; los demás quedan
 * registrados con su motivo, y el ejecutor comprueba lo que se puede comprobar de ese motivo.
 */

/** Reemplazo exacto: `before` debe aparecer una sola vez donde se aplica, o el caso falla sin ejecutarse. */
export type Edit = readonly [before: string, after: string];

export type Change =
  /** SQL ejecutado como postgres en cada base de prueba, tras las migraciones y las funciones revisadas. */
  | { readonly kind: "sql"; readonly sql: string }
  /** Función sustituida en la base de prueba por su versión con el defecto, actuando como su dueño. */
  | {
      readonly kind: "function";
      readonly file: string;
      readonly schema: "access" | "app" | "guard";
      readonly name: string;
      readonly owner: "saas_guard" | "saas_owner" | "saas_resolver";
      readonly edits: readonly Edit[];
    }
  /** Archivo del repositorio modificado durante el caso y restaurado después. */
  | { readonly kind: "file"; readonly file: string; readonly edits: readonly Edit[] };

/** Lo que debe ocurrir si las pruebas detectan el defecto. */
export type Expected =
  /** Falla esta prueba, nombrada como en Vitest: describe y título separados por « > ». */
  | { readonly test: string }
  /**
   * La preparación del archivo falla (beforeAll) con este texto en el error, sin que pase ninguna prueba.
   * Solo para defectos que la base rechaza al prepararse, con el error propio de la garantía.
   */
  | { readonly setupError: string; readonly file: string };

export type Status =
  | { readonly class: "applicable"; readonly expected: Expected }
  /** Su anclaje o su objeto ya no existe por un cambio posterior. */
  | { readonly class: "obsolete"; readonly reason: string; readonly ref: string }
  /** El mismo defecto (mismos cambios) que otro caso aplicable; el ejecutor comprueba que son idénticos. */
  | { readonly class: "duplicate"; readonly of: string }
  /** Otro defecto distinto cubre la misma propiedad; `proof` son casos aplicables que lo demuestran. */
  | { readonly class: "equivalent"; readonly of: string; readonly reason: string; readonly proof: readonly string[] }
  | { readonly class: "not-applicable"; readonly reason: string }
  /** Aplicable, pero ninguna prueba puede observarlo: hallazgo o limitación justificada (§3.1). */
  | { readonly class: "undetectable"; readonly record: "finding" | "limitation"; readonly reason: string }
  /** Defecto que ya forma parte de la batería (prueba inversa): se comprueba en la corrida base. */
  | { readonly class: "in-suite"; readonly test: string };

export interface DefectCase {
  /** Estable: bloque e índice del ejecutor de origen (B4 desde 1; los demás desde 0, como sus registros). */
  readonly id: string;
  readonly block: "B4" | "B5" | "B6A" | "B6B" | "B7" | "B8" | "B9";
  /** Defecto introducido. */
  readonly title: string;
  readonly changes: readonly Change[];
  /** Precondición: archivos o carpetas de prueba que lo deben detectar. */
  readonly tests: readonly string[];
  readonly config: "db" | "unit";
  readonly status: Status;
  /** Cómo se portó: anclaje actualizado a código movido o reescrito, o prueba esperada elegida después. */
  readonly note?: string;
}

export const GUARD = "db/admin/guard-functions.sql";
export const ACCESS = "db/admin/access-functions.sql";

export const sql = (text: string): Change => ({ kind: "sql", sql: text });

export const guard = (name: string, ...edits: Edit[]): Change => ({ kind: "function", file: GUARD, schema: "guard", name, owner: "saas_guard", edits });

export const access = (name: string, ...edits: Edit[]): Change => ({ kind: "function", file: ACCESS, schema: "access", name, owner: "saas_resolver", edits });

export const app = (file: string, name: string, ...edits: Edit[]): Change => ({ kind: "function", file, schema: "app", name, owner: "saas_owner", edits });

export const file = (path: string, ...edits: Edit[]): Change => ({ kind: "file", file: path, edits });

export const expectTest = (test: string): Status => ({ class: "applicable", expected: { test } });
