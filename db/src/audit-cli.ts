import { parseArgs } from "node:util";
import { Client } from "pg";
import { auditProblems, verifyAudit } from "./audit-verify.js";
import { folderStore, publishCheckpoint } from "./checkpoints.js";

const USAGE = `Uso:
  verify --directory CARPETA       Verificación independiente: recalcula todo y lo compara con los
                                   checkpoints externos. Usa ADMIN_DATABASE_URL.
  check                            Verificación automática, dentro de PostgreSQL. Marca en duda la cadena
                                   alterada. Usa PLATFORM_DATABASE_URL.
  checkpoint --directory CARPETA   Verifica lo nuevo y publica un checkpoint. Usa PLATFORM_DATABASE_URL.
Terminan con error si encuentran una alteración. No la corrigen: conservar una copia e investigar.`;

/** Cada orden, con su credencial y ninguna otra (F1-B6, §4.1). */
const CREDENTIALS = { verify: "ADMIN_DATABASE_URL", check: "PLATFORM_DATABASE_URL", checkpoint: "PLATFORM_DATABASE_URL" } as const;
const ALL = ["DATABASE_URL", "AUTH_DATABASE_URL", "PLATFORM_DATABASE_URL", "SUPPORT_DATABASE_URL", "MIGRATOR_DATABASE_URL", "ADMIN_DATABASE_URL"];

const write = (value: unknown) => { console.log(JSON.stringify({ time: new Date().toISOString(), service: "audit", ...(typeof value === "object" ? value : {}) })); };

async function run(command: keyof typeof CREDENTIALS, directory: string): Promise<number> {
  const name = CREDENTIALS[command];
  const foreign = ALL.filter((v) => v !== name && process.env[v] !== undefined);
  if (foreign.length > 0) throw new Error(`Credenciales que no corresponden a este proceso: ${foreign.join(", ")}`);
  const connectionString = process.env[name];
  if (connectionString === undefined || connectionString === "") throw new Error(`Falta la variable ${name}`);
  const client = new Client({ connectionString, application_name: "saas-audit", connectionTimeoutMillis: 5_000 });
  client.on("error", () => undefined);
  await client.connect();
  try {
    if (command === "verify") {
      const report = await verifyAudit(client, folderStore(directory));
      const problems = auditProblems(report);
      const unconfirmed = report.chains.reduce((n, c) => n + c.verified - c.confirmed, 0);
      write({ command, outcome: problems.length === 0 ? "ok" : "altered", chains: report.chains, unconfirmed, problems });
      return problems.length === 0 ? 0 : 1;
    }
    if (command === "check") {
      const { rows } = await client.query<{ chain_id: string; in_doubt: boolean | null; problem: string | null; problem_number: string | null }>("select * from guard.verify_chains(true)");
      const problems = rows.filter((r) => r.problem !== null || r.in_doubt === true)
        .map((r) => `cadena ${r.chain_id}, registro ${r.problem_number ?? "-"}: ${r.problem ?? "in_doubt"}`);
      write({ command, outcome: problems.length === 0 ? "ok" : "altered", chains: rows.length, problems });
      return problems.length === 0 ? 0 : 1;
    }
    try {
      const result = await publishCheckpoint(client, folderStore(directory));
      write({ command, outcome: result.status, ...result });
      return result.status === "confirmed" ? 0 : 1;
    } catch (error) {
      const { rows } = await client.query<{ minutes: number }>("select extract(epoch from now() - prepared_at)::float8 / 60 as minutes from guard.prepare_checkpoint()");
      const minutes = Math.floor(rows[0]?.minutes ?? 0);
      write({ command, outcome: "unavailable", pending_minutes: minutes, alert: minutes >= 15, error: error instanceof Error ? error.name : "error" });
      return 1;
    }
  } finally {
    await client.end();
  }
}

try {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { directory: { type: "string" } } });
  const [command] = positionals;
  if ((command !== "verify" && command !== "check" && command !== "checkpoint") || (command !== "check" && values.directory === undefined)) {
    console.error(USAGE);
    process.exitCode = 2;
  } else {
    process.exitCode = await run(command, values.directory ?? "");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "error desconocido");
  process.exitCode = 1;
}
