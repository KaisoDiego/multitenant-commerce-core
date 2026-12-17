import type { Client } from "pg";
import { type AuditRecord, genesisHash, recordHash } from "./audit-format.js";
import type { CheckpointStore } from "./checkpoints.js";
import { sha256 } from "./migration-files.js";

export interface ChainReport {
  chainId: string;
  /** Íntegra hasta este número. */
  verified: number;
  /** Confirmada fuera hasta este número. Lo posterior podría reescribirse sin dejar rastro. */
  confirmed: number;
  problem?: { number: number; kind: string };
}
export interface AuditReport { chains: ChainReport[]; checkpoints: string[] }

/** Vacío si todo encaja. */
export const auditProblems = (report: AuditReport): string[] => [
  ...report.checkpoints, ...report.chains.flatMap((c) => (c.problem ? [`cadena ${c.chainId}, registro ${String(c.problem.number)}: ${c.problem.kind}`] : [])),
];

interface Head { id: string; tenant_id: string | null; last_number: string; last_hash: string }
/** Por cadena, la huella que cada checkpoint publicó para cada número. */
type Published = Map<string, Map<number, string>>;

const PAGE = 1_000;
const COLUMNS = `version, chain_id::text, number::text, encode(previous_hash, 'hex') previous_hash, id::text, tenant_id::text,
  to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') occurred_at, actor_type, actor_id::text, action, object_type, object_id::text,
  result, operation_id::text, request_id::text, reason, context, encode(hash, 'hex') hash`;

function parseCheckpoint(content: string): { previous: unknown; number: unknown; chains: { id: string; number: number; hash: string }[] } | undefined {
  const value: unknown = JSON.parse(content);
  if (typeof value !== "object" || value === null || !("previous" in value) || !("number" in value) || !("chains" in value) || !Array.isArray(value.chains)) return undefined;
  const chains = value.chains.flatMap((c: unknown) =>
    typeof c === "object" && c !== null && "id" in c && "number" in c && "hash" in c && typeof c.id === "string" && typeof c.number === "number" && typeof c.hash === "string"
      ? [{ id: c.id, number: c.number, hash: c.hash }] : []);
  return chains.length === value.chains.length ? { previous: value.previous, number: value.number, chains } : undefined;
}

/** Comprueba que los checkpoints externos formen su propia cadena y reúne lo que publicaron. */
async function readCheckpoints(client: Client, store: CheckpointStore): Promise<{ published: Published; problems: string[] }> {
  const published: Published = new Map();
  const problems: string[] = [];
  const numbers = await store.list();
  let previous: string | null = null;
  let expected = 1;
  for (const number of numbers) {
    for (; expected < number; expected++) problems.push(`checkpoint ${String(expected)}: falta en el destino externo`);
    const content = await store.read(number) ?? "";
    const parsed = parseCheckpoint(content);
    if (parsed === undefined || parsed.number !== number || (problems.length === 0 && parsed.previous !== previous)) problems.push(`checkpoint ${String(number)}: no encaja con el anterior`);
    for (const c of parsed?.chains ?? []) {
      const known = published.get(c.id) ?? new Map<number, string>();
      if ((known.get(c.number) ?? c.hash) !== c.hash) problems.push(`checkpoint ${String(number)}: contradice a otro anterior`);
      published.set(c.id, known.set(c.number, c.hash));
    }
    previous = sha256(content);
    expected = number + 1;
  }
  const { rows } = await client.query<{ number: string; sha256: string; confirmed: boolean }>("select number::text, encode(sha256, 'hex') sha256, status = 'confirmed' confirmed from app.audit_checkpoints order by audit_checkpoints.number");
  for (const row of rows) {
    const content = await store.read(Number(row.number));
    if (content === undefined) {
      if (row.confirmed && Number(row.number) >= expected) problems.push(`checkpoint ${row.number}: falta en el destino externo`);
    } else if (sha256(content) !== row.sha256) problems.push(`checkpoint ${row.number}: distinto del que consta en la base`);
  }
  const ahead = numbers.filter((n) => n > Number(rows.at(-1)?.number ?? 0));
  if (ahead.length > 0) problems.push(`el destino externo va por delante de la base: ${ahead.join(", ")}`);
  return { published, problems };
}

async function verifyChain(client: Client, head: Head, published: Map<number, string>): Promise<ChainReport> {
  let next = 1;
  let previous = genesisHash(head.id);
  let confirmed = 0;
  let after: [string, string] = ["0", "00000000-0000-0000-0000-000000000000"];
  const report = (problem?: ChainReport["problem"]): ChainReport => ({ chainId: head.id, verified: next - 1, confirmed, ...(problem ? { problem } : {}) });
  for (;;) {
    const { rows } = await client.query<AuditRecord>(
      `select ${COLUMNS} from app.audit_logs where chain_id = $1 and (audit_logs.number, audit_logs.id) > ($2::bigint, $3::uuid) order by audit_logs.number, audit_logs.id limit ${String(PAGE)}`,
      [head.id, ...after]);
    for (const r of rows) {
      const number = Number(r.number);
      const kind = number > next ? "missing_record"
        : number < next ? "repeated_number"
        : r.previous_hash !== previous ? "broken_link"
        : number === 1 && r.action !== "chain.created" ? "wrong_genesis"
        : r.hash !== recordHash(r) || r.tenant_id !== head.tenant_id ? "altered_record"
        : (published.get(number) ?? r.hash) !== r.hash ? "checkpoint_mismatch" : undefined;
      if (kind !== undefined) return report({ number: next, kind });
      if (published.has(number)) confirmed = number;
      previous = r.hash;
      next = number + 1;
      after = [r.number, r.id];
    }
    if (rows.length < PAGE) break;
  }
  const last = Math.max(Number(head.last_number), ...published.keys());
  if (last > next - 1) return report({ number: next, kind: "missing_record" });
  if (Number(head.last_number) !== next - 1 || head.last_hash !== previous) return report({ number: next - 1, kind: "head_mismatch" });
  return report();
}

/**
 * Verificación independiente (§6.3): lee las filas, recalcula aquí y compara con los checkpoints externos.
 * Usa la credencial del administrador. No cambia nada.
 */
export async function verifyAudit(client: Client, store: CheckpointStore): Promise<AuditReport> {
  await client.query("begin isolation level repeatable read read only"); // una sola imagen de toda la base
  try {
    const { published, problems } = await readCheckpoints(client, store);
    const { rows: heads } = await client.query<Head>("select id::text, tenant_id::text, last_number::text, encode(last_hash, 'hex') last_hash from app.audit_chains order by audit_chains.tenant_id is null, audit_chains.id");
    const chains: ChainReport[] = [];
    for (const head of heads) chains.push(await verifyChain(client, head, published.get(head.id) ?? new Map<number, string>()));
    const created = await client.query<{ id: string }>("select object_id::text id from app.audit_logs where action = 'tenant.chain_created'");
    const known = new Set(heads.map((h) => h.id));
    const missing = new Set([...created.rows.map((r) => r.id), ...published.keys()].filter((id) => !known.has(id)));
    for (const chainId of [...missing].toSorted()) chains.push({ chainId, verified: 0, confirmed: 0, problem: { number: 1, kind: "missing_chain" } });
    return { chains, checkpoints: problems };
  } finally {
    await client.query("rollback");
  }
}
