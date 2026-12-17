/**
 * Auditoría separada F1, punto 4: las funciones instaladas en una base nueva, comparadas campo por campo con
 * db/admin/{guard,access}-functions.lock.json, con consultas y huellas calculadas por el auditor
 * (sha256 del cuerpo en PostgreSQL, no con db/src/reviewed-functions.ts). Y la huella de cada script.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { evidence } from "./evidence.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { rec, recs, str, strs } from "./narrow.js";
import { createProduct, type TestDatabase } from "../support/database.js";

const OUT = new URL("../../../docs/evidence/f1-audit-20261213/catalogo/", import.meta.url);
const write = evidence(OUT);

interface LockFunction { signature: string; returns: string; owner: string; language: string; volatility: string; securityDefiner: boolean; config: string[]; execute: string[]; bodySha256: string }
interface Lock { scriptSha256: string; functions: LockFunction[] }
function lockOf(schema: string): Lock {
  const raw: unknown = JSON.parse(readFileSync(new URL(`../../admin/${schema}-functions.lock.json`, import.meta.url), "utf8"));
  const lock = rec(raw, "lock");
  return {
    scriptSha256: str(lock["scriptSha256"], "scriptSha256"),
    functions: recs(lock["functions"], "functions").map((f) => {
      const securityDefiner = f["securityDefiner"];
      if (typeof securityDefiner !== "boolean") throw new Error("securityDefiner: no es booleano");
      return {
        signature: str(f["signature"]), returns: str(f["returns"]), owner: str(f["owner"]), language: str(f["language"]), volatility: str(f["volatility"]),
        securityDefiner, config: strs(f["config"]), execute: strs(f["execute"]), bodySha256: str(f["bodySha256"]),
      };
    }),
  };
}
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

let db: TestDatabase;
beforeAll(async () => { db = await createProduct(); });
afterAll(async () => { await db.close(); });

describe("punto 4: funciones revisadas", () => {
  it.each(["guard", "access"])("%s: el script tiene la huella del lock", (schema) => {
    const script = readFileSync(new URL(`../../admin/${schema}-functions.sql`, import.meta.url));
    expect(sha(script)).toBe(lockOf(schema).scriptSha256);
  });

  it.each(["guard", "access"])("%s: lo instalado coincide con el lock, función por función", async (schema) => {
    const rows = await db.admin<{ signature: string; returns: string; owner: string; language: string; volatility: string; secdef: boolean; config: string[] | null; execute: string[] | null; body: string }>(`
      select regexp_replace(p.oid::regprocedure::text, '\\(.*$', '') || '(' || pg_get_function_identity_arguments(p.oid) || ')' signature,
             pg_get_function_result(p.oid) returns, pg_get_userbyid(p.proowner) owner, l.lanname language,
             case p.provolatile when 'i' then 'immutable' when 's' then 'stable' else 'volatile' end volatility, p.prosecdef secdef, p.proconfig config,
             array(select case when x.grantee = 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                    where x.privilege_type = 'EXECUTE' order by 1)::text[] execute,
             encode(sha256(convert_to(p.prosrc, 'UTF8')), 'hex') body
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang where n.nspname = $1 order by 1`, [schema]);
    const lock = lockOf(schema).functions;
    write(`funciones-${schema}.txt`, rows.map((r) => `${r.signature} | ${r.owner} | ${r.language} ${r.volatility} definer=${String(r.secdef)} | ${String(r.config)} | exec=${String(r.execute)} | ${r.body}`).join("\n") + "\n", "utf8");
    expect(rows.map((r) => r.signature).toSorted()).toEqual(lock.map((f) => f.signature).toSorted());
    const mismatches: string[] = [];
    for (const f of lock) {
      const r = rows.find((x) => x.signature === f.signature);
      if (!r) continue;
      const fields: [string, unknown, unknown][] = [
        ["returns", r.returns, f.returns], ["owner", r.owner, f.owner], ["language", r.language, f.language], ["volatility", r.volatility, f.volatility],
        ["securityDefiner", r.secdef, f.securityDefiner], ["config", JSON.stringify(r.config ?? []), JSON.stringify(f.config)],
        ["execute", JSON.stringify((r.execute ?? []).toSorted()), JSON.stringify(f.execute.toSorted())],
      ];
      for (const [k, a, b] of fields) if (a !== b) mismatches.push(`${f.signature} ${k}: instalado ${String(a)} / lock ${String(b)}`);
      // La huella del cuerpo del lock puede no ser sha256(prosrc): se registra aparte si no coincide.
      if (r.body !== f.bodySha256) mismatches.push(`${f.signature} body: sha256(prosrc) ${r.body} / lock ${f.bodySha256}`);
    }
    write(`funciones-${schema}-diferencias.txt`, mismatches.join("\n") + "\n", "utf8");
    expect(mismatches).toEqual([]);
    // Ninguna ejecutable por PUBLIC; todas con search_path fijo.
    expect(rows.filter((r) => r.execute?.includes("PUBLIC"))).toEqual([]);
    expect(rows.filter((r) => !(r.config ?? []).includes("search_path=pg_catalog, pg_temp"))).toEqual([]);
  });
});
