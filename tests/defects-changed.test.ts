/** Selección de casos de defecto por código cambiado (D-KIT-087, `defects/changed.ts`), con casos y cambios sintéticos. */
import { describe, expect, it } from "vitest";
import { type ChangeSet, functionText, reasons } from "../defects/changed.ts";
import { expectTest, file, guard, GUARD, sql } from "../defects/model.ts";
import type { DefectCase } from "../defects/model.ts";

const fn = (name: string, body: string) => `CREATE OR REPLACE FUNCTION guard.${name}(p integer) RETURNS integer LANGUAGE sql AS $$ ${body} $$;\n`;
const before = fn("uno", "select 1") + fn("dos", "select 2");
const now = fn("uno", "select 1") + fn("dos", "select 22") + fn("tres", "select 3");

const changes = (files: string[], extra: Partial<ChangeSet> = {}): ChangeSet => ({
  files: new Set(files),
  before: (path) => (path === GUARD ? before : undefined),
  now: (path) => (path === GUARD ? now : ""),
  knownIds: new Set(["F", "G1", "G2", "G3", "S", "T"]),
  ...extra,
});
const make = (id: string, c: DefectCase["changes"], tests: string[] = ["db/test/x.test.ts"]): DefectCase =>
  ({ id, block: "B9", title: id, changes: c, tests, config: "db", status: expectTest("x") });

describe("defectos por código cambiado", () => {
  it("un archivo cambiado selecciona sus casos y no los de otros archivos", () => {
    expect(reasons(make("F", [file("db/src/a.ts", ["a", "b"])]), changes(["db/src/a.ts"]))).toEqual(["cambió db/src/a.ts"]);
    expect(reasons(make("F", [file("db/src/a.ts", ["a", "b"])]), changes(["db/src/b.ts"]))).toEqual([]);
  });

  it("en un archivo de funciones, solo las funciones cuya definición cambió o que son nuevas", () => {
    const set = changes([GUARD]);
    expect(reasons(make("G1", [guard("uno", ["1", "9"])]), set)).toEqual([]);
    expect(reasons(make("G2", [guard("dos", ["2", "9"])]), set)).toEqual(["cambió guard.dos"]);
    expect(reasons(make("G3", [guard("tres", ["3", "9"])]), set)).toEqual(["cambió guard.tres"]);
  });

  it("un caso de SQL se selecciona si cambió una migración o db/admin", () => {
    expect(reasons(make("S", [sql("select 1")]), changes(["db/migrations/0014.sql"]))).toHaveLength(1);
    expect(reasons(make("S", [sql("select 1")]), changes(["apps/api/src/x.ts"]))).toEqual([]);
  });

  it("cambiar la prueba del caso lo selecciona, también si es una carpeta", () => {
    expect(reasons(make("T", [], ["apps/api/test/db"]), changes(["apps/api/test/db/auth.test.ts"]))).toEqual(["cambió su prueba apps/api/test/db"]);
  });

  it("no cuentan las pruebas del auditor ni el soporte de las pruebas", () => {
    expect(reasons(make("T", [], ["apps/api/test/db"]), changes(["apps/api/test/db/audit/routes.audit.test.ts", "apps/api/test/db/support.ts"]))).toEqual([]);
  });

  it("un caso nuevo se selecciona aunque no cambie nada más", () => {
    expect(reasons(make("NUEVO", [file("db/src/a.ts", ["a", "b"])]), changes([]))).toEqual(["caso nuevo"]);
  });

  it("functionText devuelve la definición hasta su $$; y nada si falta o está repetida", () => {
    expect(functionText(now, "guard", "dos")).toBe(fn("dos", "select 22").trimEnd());
    expect(functionText(now, "guard", "cuatro")).toBeUndefined();
    expect(functionText(now + fn("uno", "select 1"), "guard", "uno")).toBeUndefined();
  });
});
