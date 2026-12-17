import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { controlStatement } from "../src/migration-files.js";
import { migrate } from "../src/migrator.js";
import { createEmpty, directoryWith, type TestDatabase } from "./support/database.js";

let db: TestDatabase;
beforeEach(async () => { db = await createEmpty(); });
afterEach(async () => { await db.close(); });

const run = async (directory: string, to?: string) => migrate({ connectionString: db.url("saas_migrator"), directory, ...(to === undefined ? {} : { to }) });
const tables = async () => (await db.admin<{ n: string }>("select relname::text n from pg_class where relnamespace = 'app'::regnamespace and relkind = 'r' order by 1")).map((r) => r.n);
const table = (name: string) => `CREATE TABLE app.${name} (id int); ALTER TABLE app.${name} ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;`;
const REAL = ["integrations", "memberships", "tenants"];

describe("comando de migraciones", () => {
  it("aplica, registra la huella y no repite", async () => {
    const directory = await directoryWith({});
    const first = await run(directory);
    expect(first).toMatchObject({ outcome: "applied", problems: [], files: [{ name: "0001_tenancy" }] });
    expect(first.serverVersion).toMatch(/^18\./);
    expect(await run(directory)).toMatchObject({ outcome: "nothing_pending", files: [], problems: [] });
    expect(await db.admin("select name, sha256 from public.migration_checksum")).toEqual(first.files);
  });

  it("si un archivo falla, se revierte todo el lote", async () => {
    const report = await run(await directoryWith({ "0002_ok.sql": table("ok"), "0003_mal.sql": `${table("mal")} SELECT 1/0;` }));
    expect(report).toMatchObject({ outcome: "reverted", error: { code: "22012" } });
    expect(await tables()).toEqual([]);
  });

  it("varias ejecuciones a la vez: se aplica una sola vez", async () => {
    const directory = await directoryWith({ "0002_lenta.sql": `SELECT pg_sleep(0.5); ${table("lenta")}` });
    const reports = await Promise.all([run(directory), run(directory), run(directory)]);
    for (const r of reports) expect(r).toMatchObject({ outcome: "applied", problems: [] });
    expect(await tables()).toEqual([...REAL, "lenta"].toSorted());
    expect(await db.admin("select 1 from public.migration_checksum")).toHaveLength(2);
  });

  it("archivo ya aplicado que cambia, aunque sea un espacio, o desaparece: no se ejecuta nada", async () => {
    const directory = await directoryWith({ "0002_uno.sql": table("uno") });
    await run(directory);
    await writeFile(join(directory, "0003_dos.sql"), table("dos"));
    await writeFile(join(directory, "0002_uno.sql"), `${table("uno")} `);
    await expect(run(directory)).rejects.toThrow("Cambió una migración ya aplicada: 0002_uno");
    await rm(join(directory, "0002_uno.sql"));
    await expect(run(directory)).rejects.toThrow("Falta el archivo de una migración aplicada: 0002_uno");
    expect(await tables()).not.toContain("dos");
  });

  it("archivo nuevo anterior a uno ya aplicado: no se ejecuta", async () => {
    const directory = await directoryWith({ "0003_tres.sql": table("tres") });
    await run(directory);
    await writeFile(join(directory, "0002_dos.sql"), table("dos"));
    const report = await run(directory);
    expect(report.outcome).toBe("reverted");
    expect(report.error).toBeInstanceOf(Error);
    expect(await tables()).not.toContain("dos");
  });

  it("--to aplica hasta la indicada", async () => {
    const directory = await directoryWith({ "0002_dos.sql": table("dos"), "0003_tres.sql": table("tres") });
    expect((await run(directory, "0002_dos")).files.map((f) => f.name)).toEqual(["0001_tenancy", "0002_dos"]);
    expect(await tables()).not.toContain("tres");
    await expect(run(directory, "0009_no")).rejects.toThrow("No existe la migración 0009_no");
  });

  it("nombres no válidos, números repetidos e instrucciones prohibidas: no toca la base", async () => {
    const cases: [Record<string, string>, string][] = [
      [{ "2_x.sql": "" }, "no válido"], [{ "0002_x.txt": "" }, "no válido"], [{ "0001_otra.sql": "" }, "repetido"],
      [{ "0002_x.sql": "SELECT 1; COMMIT; SELECT 2;" }, "prohibida"], [{ "0002_x.sql": "reset role" }, "prohibida"],
      [{ "0002_x.sql": "/* a */ SET LOCAL ROLE saas_migrator;" }, "prohibida"],
    ];
    for (const [files, message] of cases) await expect(run(await directoryWith(files))).rejects.toThrow(message);
    expect(await tables()).toEqual([]);
  });

  it("el filtro no confunde cuerpos de función ni comentarios", () => {
    expect(controlStatement("CREATE FUNCTION f() AS $$ BEGIN x; END; $$ LANGUAGE plpgsql; -- commit;")).toBeUndefined();
    for (const s of ["begin;", "START TRANSACTION;", "end;", "rollback;", "savepoint a;", "set session authorization x;"]) expect(controlStatement(s), s).toBeDefined();
  });

  it("la comprobación posterior avisa de una tabla sin RLS, una política temporal y una que alcance al dueño", async () => {
    const report = await run(await directoryWith({
      "0002_x.sql": `CREATE TABLE app.abierta (id int);
        CREATE POLICY datamig_olvidada ON app.tenants FOR SELECT TO saas_app USING (false);
        CREATE POLICY publica ON app.tenants FOR SELECT USING (false);`,
    }));
    expect(report.outcome).toBe("applied");
    expect(report.problems.toSorted()).toEqual([
      "política aplicable a saas_owner: publica en app.tenants", "política temporal: datamig_olvidada en app.tenants", "sin ENABLE y FORCE: app.abierta",
    ]);
  });

  it("credencial equivocada: error, sin resultado inventado", async () => {
    const url = db.url("saas_migrator").replace(/:[^:@]+@/, `:${randomUUID()}@`);
    await expect(migrate({ connectionString: url, directory: await directoryWith({}) })).rejects.toMatchObject({ code: "28P01" });
  });
});
