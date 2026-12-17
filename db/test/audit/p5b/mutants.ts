// Auditoría separada F1, reverificación de A-05 (mandato F1-B9-MANDATO-REVERIFICACION-A05.md, §4.2).
// Genera mutantes de guard-functions.sql como `pnpm defects` (defects/run.ts): la función con un reemplazo exacto,
// instalada como saas_guard con CREATE OR REPLACE en cada base de prueba desechable mediante DEFECT_SQL.
// No modifica ningún archivo del repositorio. Uso: node db/test/audit/p5b/mutants.ts <carpeta de salida>
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SQL: string = readFileSync(new URL("../../../admin/guard-functions.sql", import.meta.url), "utf8");

function mutant(name: string, before: string, after: string): string {
  const found = [...SQL.matchAll(new RegExp(`CREATE FUNCTION guard\\.${name}\\(`, "g"))];
  if (found.length !== 1) throw new Error(`${name}: ${String(found.length)} definiciones`);
  const start = found[0]?.index ?? 0;
  const end = SQL.indexOf("$$;", start);
  const body = SQL.slice(start, end + 2);
  if (body.split(before).length !== 2) throw new Error(`${name}: el anclaje no aparece exactamente una vez`);
  const changed = body.replace(before, after);
  const signature = changed.slice(changed.indexOf("FUNCTION ") + "FUNCTION ".length);
  return `set role saas_guard; create or replace function ${signature}; reset role`;
}

const ACCEPT_REPLAY_USER = "    RETURN NOT EXISTS (SELECT FROM app.user_states s WHERE s.user_id = p_user AND s.status <> 'active')\n       AND EXISTS";
const MUTANTS: Record<string, string> = {
  // Una repetición confirmada que escribe en una tabla con tenant_id (memberships): el control debe detectarlo.
  "M1-change_member-repeticion-escribe": mutant("change_member",
    "IF FOUND THEN RETURN (v_done::json ->> 'version')::integer; END IF;",
    "IF FOUND THEN UPDATE app.memberships m SET updated_at = now() + interval '1 second' WHERE m.tenant_id = v_tenant AND m.id = p_membership; RETURN (v_done::json ->> 'version')::integer; END IF;"),
  // Una repetición confirmada que escribe en app.tenants, que no tiene tenant_id: caracteriza el alcance de la huella.
  "M2-update_tenant-repeticion-escribe-tenants": mutant("update_tenant",
    "IF FOUND THEN RETURN (v_done::json ->> 'version')::integer; END IF;",
    "IF FOUND THEN UPDATE app.tenants t SET updated_at = now() + interval '1 second' WHERE t.id = v_tenant; RETURN (v_done::json ->> 'version')::integer; END IF;"),
  // La repetición de accept_invitation que escribe (membresía) antes de comprobar el estado.
  "M3-accept_invitation-repeticion-escribe": mutant("accept_invitation",
    "    -- Repetición: la decisión 8",
    "    UPDATE app.memberships m SET updated_at = now() + interval '1 second' WHERE m.tenant_id = v_found.tenant_id AND m.user_id = p_user;\n    -- Repetición: la decisión 8"),
  // Corrección parcial: sin la comprobación del usuario.
  "M4a-accept_invitation-sin-usuario": mutant("accept_invitation", ACCEPT_REPLAY_USER, "    RETURN true\n       AND EXISTS"),
  // Corrección parcial: sin la comprobación del estado de la membresía.
  "M4b-accept_invitation-sin-membresia": mutant("accept_invitation", "AND m.status = 'active' AND t.status = 'active');", "AND t.status = 'active');"),
  // Corrección parcial: sin la comprobación del estado del comercio.
  "M4c-accept_invitation-sin-comercio": mutant("accept_invitation", "AND m.status = 'active' AND t.status = 'active');", "AND m.status = 'active');"),
};

const out = process.argv[2];
if (out === undefined || out === "") throw new Error("falta la carpeta de salida");
mkdirSync(out, { recursive: true });
for (const [id, sql] of Object.entries(MUTANTS)) writeFileSync(join(out, `${id}.sql`), `${sql}\n`, "utf8");
console.log(Object.keys(MUTANTS).join("\n"));
