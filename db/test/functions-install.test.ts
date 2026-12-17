import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sha256 } from "../src/migration-files.js";
import { readLock, readLocks, readScript } from "../src/reviewed-files.js";
import { checkFunctions, type FunctionsLock, installFunctions, type ReviewedSchema } from "../src/reviewed-functions.js";
import { createProduct, type TestDatabase } from "./support/database.js";

let db: TestDatabase;
let script: string;
let lock: FunctionsLock;
beforeEach(async () => {
  db = await createProduct({ fullPath: true });
  [script, lock] = [await readScript("access"), await readLock("access")];
});
afterEach(async () => { await db.close(); });

const install = async (over: { script?: string; reviewed?: string; lock?: FunctionsLock } = {}) =>
  installFunctions({ connectionString: db.url("postgres"), schema: "access", script: over.script ?? script, reviewedSha256: over.reviewed ?? lock.scriptSha256, lock: over.lock ?? lock });
/** Como si esa versión sí estuviera revisada: así responde el paso que se quiere probar y no la huella. */
const installAsReviewed = async (changed: string) =>
  install({ script: changed, reviewed: sha256(changed), lock: { ...lock, scriptSha256: sha256(changed) } });
const oids = async () => db.admin("select oid::text, proname from pg_proc where pronamespace = 'access'::regnamespace order by 1");
const check = async () => checkFunctions(db.url("postgres"), await readLocks());

describe("B4-36 instalación de las funciones de entrada", () => {
  it("(a) archivo alterado, o huella distinta de la revisada: no se ejecuta", async () => {
    const before = await oids();
    await expect(install({ script: `${script}\n-- cambio` })).rejects.toThrow("no es el revisado");
    await expect(install({ reviewed: sha256("otro") })).rejects.toThrow("no es el revisado");
    expect(await oids()).toEqual(before);
  });

  it("(b) error a mitad del script: sigue la versión anterior completa", async () => {
    const before = await oids();
    const broken = script.replace("CREATE FUNCTION access.enter_by_slug", "SELECT 1/0;\nCREATE FUNCTION access.enter_by_slug");
    await expect(installAsReviewed(broken)).rejects.toMatchObject({ code: "22012" });
    expect(await oids()).toEqual(before);
    await check();
  });

  it("(c) un permiso antiguo no previsto desaparece", async () => {
    await db.admin("grant execute on function access.enter_as_member(uuid, uuid) to saas_worker, public");
    await expect(check()).rejects.toThrow("execute distinto");
    const { previous } = await install();
    expect(previous.find((f) => f.signature.startsWith("access.enter_as_member"))?.execute).toContain("saas_worker"); // queda como evidencia
    await check();
  });

  it("(d) una versión con otros parámetros desaparece", async () => {
    await db.admin("set role saas_resolver; create function access.enter_by_slug(p_slug text, p_extra int) returns int language sql as 'select 1'");
    await expect(check()).rejects.toThrow("función no revisada");
    await install();
    await check();
  });

  it("(e) una función cambiada después de instalar se detecta", async () => {
    await db.admin(`set role saas_resolver; create or replace function access.enter_by_slug(p_slug text) returns table (tenant_id uuid)
      language plpgsql volatile security definer set search_path = pg_catalog, pg_temp as 'begin return; end'`);
    await expect(check()).rejects.toThrow("bodySha256 distinto");
  });

  it("una función con resultado distinto del revisado no se confirma", async () => {
    const before = await oids();
    const weaker = script.replace("AND t.status = 'active' AND t.is_public", "AND t.is_public");
    expect(weaker).not.toBe(script);
    await expect(installAsReviewed(weaker)).rejects.toThrow("bodySha256 distinto");
    await expect(installAsReviewed(`${script}\nGRANT EXECUTE ON FUNCTION access.enter_by_slug(text) TO saas_worker;`)).rejects.toThrow("execute distinto");
    await expect(installAsReviewed(`${script}\nCOMMIT;`)).rejects.toThrow("prohibida");
    expect(await oids()).toEqual(before);
  });

  it("inversa (§12.3): fijar el contexto para toda la sesión sobrevive a COMMIT", async () => {
    const changed = script.replaceAll("::text, true);", "::text, false);");
    expect(changed).not.toBe(script);
    await db.admin("drop schema access cascade; create schema access authorization saas_resolver");
    await db.admin(`set role saas_resolver; ${changed}`);
    await db.admin("insert into app.tenants (name, slug, status, is_public, timezone, currency) values ('x', 'x', 'active', true, 'UTC', 'CLP')");
    const c = await db.pool("saas_app").connect();
    await c.query("begin");
    await c.query("select * from access.enter_by_slug('x')");
    await c.query("commit");
    expect((await c.query<{ t: string }>("select current_setting('app.tenant_id', true) t")).rows[0]?.t).not.toBe("");
    await expect(c.query("select * from access.enter_by_slug('x')")).rejects.toMatchObject({ code: "TC001" }); // la siguiente entrada lo detecta
    c.release();
  });
});

const reinstall = async (schema: ReviewedSchema) => {
  const reviewed = await readLock(schema);
  await installFunctions({ connectionString: db.url("postgres"), schema, script: await readScript(schema), reviewedSha256: reviewed.scriptSha256, lock: reviewed });
};
const guardOids = async () => db.admin("select oid::text from pg_proc where pronamespace = 'guard'::regnamespace order by 1");

describe("B6-39 cada esquema con su dueño, y ninguna función con privilegios fuera de ellos", () => {
  it("una función añadida en guard se detecta, e instalar la retira", async () => {
    await db.admin("set role saas_guard; create function guard.extra() returns int language sql security definer as 'select 1'");
    await expect(check()).rejects.toThrow("función no revisada: guard.extra()");
    await reinstall("guard");
    await check();
  });

  it("una función de guard cambiada, borrada o con permisos de más se detecta", async () => {
    for (const [defect, problem] of [
      ["set role saas_guard; create or replace function guard.require_read_committed() returns void language plpgsql volatile set search_path = pg_catalog, pg_temp as 'begin end'", "bodySha256 distinto"],
      ["drop function guard.require_role(uuid, uuid, text[])", "falta la función guard.require_role"],
      ["grant execute on function guard.lock_users(uuid, uuid) to saas_app", "execute distinto"],
      ["alter function guard.verify_chains(boolean) owner to saas_owner", "owner distinto"],
      ["alter function guard.verify_chains(boolean) set search_path = public", "config distinto"],
    ] as const) {
      await db.admin(defect);
      await expect(check(), defect).rejects.toThrow(problem);
      await db.admin("drop schema guard cascade; create schema guard authorization saas_guard");
      await reinstall("guard");
      await check();
    }
  });

  it.each(["app", "public", "auth", "otro", "pg_catalog"])("una función con privilegios en %s se detecta, también al instalar", async (schema) => {
    const create = `create function ${schema}.extra() returns int language sql security definer as 'select 1'`;
    await db.admin(schema === "otro" ? `create schema otro; ${create}` : `set allow_system_table_mods = on; ${create}; reset allow_system_table_mods`);
    await expect(check()).rejects.toThrow("función no revisada");
    for (const s of ["access", "guard"] as const) await expect(reinstall(s)).rejects.toThrow("función no revisada");
  });

  it("instalar un esquema no toca el otro", async () => {
    const before = await guardOids();
    await reinstall("access");
    expect(await guardOids()).toEqual(before);
  });
});
