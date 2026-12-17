import { Client } from "pg";

/**
 * Reconciliación del inventario (diseño F1-B8, §5.5). Con la conexión de administración local, como `audit:verify`.
 * Una línea JSON por diferencia y un resumen; termina con error si encuentra alguna. No corrige nada: la corrección es
 * un ajuste o un recuento explícito y auditado.
 */
const NAME = "ADMIN_DATABASE_URL";
const ALL = ["DATABASE_URL", "AUTH_DATABASE_URL", "PLATFORM_DATABASE_URL", "SUPPORT_DATABASE_URL", "MIGRATOR_DATABASE_URL", "ADMIN_DATABASE_URL"];

interface Discrepancy { tenant_id: string; inventory_id: string | null; kind: string; version: number | null; detail: string | null }

const write = (value: object) => { console.log(JSON.stringify({ time: new Date().toISOString(), service: "inventory", ...value })); };

async function reconcile(): Promise<number> {
  const foreign = ALL.filter((v) => v !== NAME && process.env[v] !== undefined);
  if (foreign.length > 0) throw new Error(`Credenciales que no corresponden a este proceso: ${foreign.join(", ")}`);
  const connectionString = process.env[NAME];
  if (connectionString === undefined || connectionString === "") throw new Error(`Falta la variable ${NAME}`);
  const client = new Client({ connectionString, application_name: "saas-inventory", connectionTimeoutMillis: 5_000 });
  client.on("error", () => undefined);
  await client.connect();
  try {
    const { rows } = await client.query<Discrepancy>("select tenant_id, inventory_id, kind, version, detail from guard.inventory_discrepancies()");
    for (const r of rows) write({ command: "reconcile", discrepancy: r });
    write({ command: "reconcile", outcome: rows.length === 0 ? "ok" : "discrepancies", discrepancies: rows.length });
    return rows.length === 0 ? 0 : 1;
  } finally {
    await client.end();
  }
}

try {
  if (process.argv.length > 2) {
    console.error("Uso: inventory:reconcile, sin argumentos. Usa ADMIN_DATABASE_URL.");
    process.exitCode = 2;
  } else {
    process.exitCode = await reconcile();
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "error desconocido");
  process.exitCode = 1;
}
