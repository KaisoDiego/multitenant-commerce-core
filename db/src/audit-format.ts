import { sha256 } from "./migration-files.js";

/**
 * Segunda implementación de la huella de auditoría (F1-B6, §6.2), aparte de la de PostgreSQL
 * (`guard.audit_hash`): una función alterada en la base no puede engañar a las dos.
 */
export interface AuditRecord {
  version: string;
  chain_id: string;
  number: string;
  previous_hash: string;
  id: string;
  tenant_id: string | null;
  /** UTC con microsegundos: `2026-12-12T10:20:30.123456`. El tipo de fecha de JavaScript los pierde. */
  occurred_at: string;
  actor_type: string;
  actor_id: string | null;
  action: string;
  object_type: string;
  object_id: string;
  result: string;
  operation_id: string | null;
  request_id: string | null;
  reason: string | null;
  context: string | null;
  hash: string;
}

/** Longitud en bytes, dos puntos, contenido y coma. Un nulo es `-,`, distinto del texto vacío, `0:,`. */
export const hashFields = (fields: readonly (string | null)[]): string =>
  sha256(fields.map((f) => (f === null ? "-," : `${String(Buffer.byteLength(f))}:${f},`)).join(""));

export const genesisHash = (chainId: string): string => sha256(`SAAS-AUDIT-V1-GENESIS${chainId}`);

export function microseconds(utc: string): string {
  const [whole = "", fraction = ""] = utc.split(".");
  return String(BigInt(Date.parse(`${whole}Z`)) * 1000n + BigInt(fraction.padEnd(6, "0")));
}

/** El orden de los campos es parte del formato. */
export const recordHash = (r: AuditRecord): string => hashFields([
  r.version, r.chain_id, r.number, r.previous_hash, r.id, r.tenant_id, microseconds(r.occurred_at), r.actor_type, r.actor_id, r.action,
  r.object_type, r.object_id, r.result, r.operation_id, r.request_id, r.reason, r.context,
]);
