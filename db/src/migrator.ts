import { CompiledQuery, Kysely, PostgresDialect, sql } from "kysely";
import { type Migration, Migrator } from "kysely/migration";
import { Pool } from "pg";
import { type CatalogSnapshot, differences, isolationProblems, snapshot } from "./catalog.js";
import { type DataMigrationEvidence, runDataMigration } from "./data-migration.js";
import { type MigrationFile, readMigrations } from "./migration-files.js";

export interface MigrateOptions {
  /** Credencial de `saas_migrator`. */
  connectionString: string;
  directory: string;
  /** Última migración que se aplica. Por defecto, todas. */
  to?: string;
  /** Obligatorio para una migración de datos. */
  lockTimeoutMs?: number;
  onPhase?: (phase: number) => Promise<void>;
}

export interface MigrationReport {
  /**
   * Resultado del último tramo ejecutado; los anteriores quedaron confirmados y figuran en `files`.
   * `unknown`: no se pudo comprobar desde una conexión nueva. No arrancar la aplicación: ejecutar `check`.
   */
  outcome: "applied" | "nothing_pending" | "reverted" | "unknown";
  startedAt: string;
  finishedAt: string;
  serverVersion?: string;
  /** Aplicadas y confirmadas en esta ejecución. */
  files: AppliedFile[];
  /** Tramo en el que se detuvo, si no se aplicó o no se sabe. */
  stoppedAt?: string[];
  /** Una por cada migración de datos ejecutada, por nombre. */
  evidence?: Record<string, DataMigrationEvidence>;
  /** Comprobación posterior, desde otra conexión (fase 7). Vacío si todo está bien. */
  problems: string[];
  error?: unknown;
}

interface AppliedFile { name: string; sha256: string }

// El registro no contiene datos de comercios y vive fuera de `app`, donde todo lleva RLS.
const SCHEMA = "public";

/** Se conecta como `saas_migrator` y actúa como `saas_owner`, que no tiene conexión propia. */
export function connectAsOwner(connectionString: string): Kysely<unknown> {
  const pool = new Pool({ connectionString, max: 1, application_name: "saas-migrator", connectionTimeoutMillis: 5_000 });
  // Un corte entre consultas no debe terminar el proceso: la consulta siguiente ya fallará.
  pool.on("error", () => undefined);
  pool.on("connect", (client) => { client.on("error", () => undefined); });
  return new Kysely<unknown>({
    dialect: new PostgresDialect({
      pool,
      onCreateConnection: async (connection) => { await connection.executeQuery(CompiledQuery.raw("set role saas_owner")); },
    }),
  });
}

/** Huellas registradas. Falla si un archivo ya aplicado cambió o desapareció. */
async function appliedMigrations(db: Kysely<unknown>, files: readonly MigrationFile[]): Promise<Set<string>> {
  const exists = await sql<{ ok: boolean }>`select to_regclass('public.migration_checksum') is not null ok`.execute(db);
  if (exists.rows[0]?.ok !== true) return new Set();
  const { rows } = await sql<{ name: string; sha256: string }>`select name, sha256 from public.migration_checksum order by name`.execute(db);
  for (const row of rows) {
    const file = files.find((f) => f.name === row.name);
    if (file === undefined) throw new Error(`Falta el archivo de una migración aplicada: ${row.name}`);
    if (file.sha256 !== row.sha256) throw new Error(`Cambió una migración ya aplicada: ${row.name}`);
  }
  return new Set(rows.map((r) => r.name));
}

/** Cada migración de datos va sola; las corrientes seguidas van juntas. Cada tramo es una transacción. */
export function segmentsOf(files: readonly MigrationFile[]): MigrationFile[][] {
  const segments: MigrationFile[][] = [];
  for (const file of files) {
    const current = segments.at(-1);
    if (current === undefined || file.data || current[0]?.data) segments.push([file]);
    else current.push(file);
  }
  return segments;
}

/** Aplica lo pendiente por tramos y se detiene en el primero que falle o deje algún problema (F1-B5, §6.2). */
export async function migrate(options: MigrateOptions): Promise<MigrationReport> {
  const startedAt = new Date().toISOString();
  const all = await readMigrations(options.directory);
  const last = options.to === undefined ? all.length - 1 : all.findIndex((f) => f.name === options.to);
  if (last < 0) throw new Error(options.to === undefined ? "No hay migraciones" : `No existe la migración ${options.to}`);

  const { applied, serverVersion } = await readState(options.connectionString, all);
  const pending = all.slice(0, last + 1).filter((f) => !applied.has(f.name));
  // Antes de aplicar nada: si no, se detendría a medio camino por un dato que ya se sabe que falta.
  if (options.lockTimeoutMs === undefined && pending.some((f) => f.data)) throw new Error("Una migración de datos exige un tiempo máximo de espera");

  const files: AppliedFile[] = [];
  const evidence: Record<string, DataMigrationEvidence> = {};
  const report = (r: Pick<MigrationReport, "outcome" | "problems"> & Partial<MigrationReport>): MigrationReport => ({
    startedAt, finishedAt: new Date().toISOString(), files, ...(serverVersion ? { serverVersion } : {}),
    ...(Object.keys(evidence).length > 0 ? { evidence } : {}), ...r,
  });
  const segments = segmentsOf(pending);
  if (segments.length === 0) return report({ outcome: "nothing_pending", problems: await postCheck(options.connectionString, all) });

  let result: SegmentResult = { outcome: "applied", problems: [] };
  for (const segment of segments) {
    result = await runSegment(segment, all, options, evidence);
    if (result.outcome !== "applied") return report({ ...result, stoppedAt: segment.map((f) => f.name) });
    files.push(...segment.map(({ name, sha256 }) => ({ name, sha256 })));
    if (result.problems.length > 0) break;
  }
  return report(result);
}

async function readState(connectionString: string, all: readonly MigrationFile[]): Promise<{ applied: Set<string>; serverVersion: string | undefined }> {
  const db = connectAsOwner(connectionString);
  try {
    const { rows } = await sql<{ v: string }>`select current_setting('server_version') v`.execute(db);
    return { applied: await appliedMigrations(db, all), serverVersion: rows[0]?.v };
  } finally {
    await db.destroy().catch(() => undefined);
  }
}

interface SegmentResult { outcome: "applied" | "reverted" | "unknown"; problems: string[]; error?: unknown }

async function runSegment(
  segment: readonly MigrationFile[], all: readonly MigrationFile[], options: MigrateOptions, evidence: Record<string, DataMigrationEvidence>,
): Promise<SegmentResult> {
  const db = connectAsOwner(options.connectionString);
  let error: unknown;
  try {
    const migrator = new Migrator({
      db, migrationTableSchema: SCHEMA,
      provider: { getMigrations: () => Promise.resolve(Object.fromEntries(all.map((f) => [f.name, asKysely(f, all, options, evidence)]))) },
    });
    ({ error } = await migrator.migrateTo(segment.at(-1)?.name ?? ""));
  } finally {
    await db.destroy().catch(() => undefined);
  }
  const common = error === undefined ? {} : { error };
  try {
    // El COMMIT pudo confirmarse aunque se perdiera la respuesta: decide el registro, no el error.
    const done = await isApplied(options.connectionString, all, segment);
    const data = evidence[segment[0]?.name ?? ""];
    return { outcome: done ? "applied" : "reverted", problems: await postCheck(options.connectionString, all, done ? data?.after : data?.before), ...common };
  } catch (cause) {
    return { outcome: "unknown", problems: [`no se pudo comprobar: ${cause instanceof Error ? cause.message : "error"}`], ...common };
  }
}

function asKysely(file: MigrationFile, all: readonly MigrationFile[], options: MigrateOptions, evidence: Record<string, DataMigrationEvidence>): Migration {
  return {
    async up(trx: Kysely<unknown>) {
      await sql`create table if not exists public.migration_checksum (
        name text primary key, sha256 text not null, applied_at timestamptz not null default now())`.execute(trx);
      await appliedMigrations(trx, all); // otra vez, ya con el bloqueo tomado
      if (file.data) {
        if (options.lockTimeoutMs === undefined) throw new Error("Una migración de datos exige un tiempo máximo de espera");
        await runDataMigration(trx, file.data, { lockTimeoutMs: options.lockTimeoutMs, ...(options.onPhase ? { onPhase: options.onPhase } : {}) }, (evidence[file.name] = { tenants: [] }));
      } else {
        await sql.raw(file.sql).execute(trx);
      }
      await sql`insert into public.migration_checksum (name, sha256) values (${file.name}, ${file.sha256})`.execute(trx);
    },
  };
}

async function isApplied(connectionString: string, all: readonly MigrationFile[], files: readonly { name: string }[]): Promise<boolean> {
  const db = connectAsOwner(connectionString);
  try {
    const applied = await appliedMigrations(db, all);
    return files.every((f) => applied.has(f.name));
  } finally {
    await db.destroy().catch(() => undefined);
  }
}

/** Fase 7. La aplicación no vuelve a arrancar si devuelve algún problema. */
export async function postCheck(connectionString: string, all: readonly MigrationFile[], expected?: CatalogSnapshot): Promise<string[]> {
  const db = connectAsOwner(connectionString);
  try {
    await appliedMigrations(db, all);
    const problems = (await sql<{ ok: boolean }>`select to_regnamespace('app') is not null ok`.execute(db)).rows[0]?.ok
      ? await isolationProblems(db) : ["no existe el esquema app"];
    if (expected) problems.push(...differences(expected, await snapshot(db)).map((d) => `catálogo distinto: ${d}`));
    return problems;
  } finally {
    await db.destroy().catch(() => undefined);
  }
}
