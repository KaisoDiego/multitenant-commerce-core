import { type Kysely, sql } from "kysely";
import { type CatalogSnapshot, differences, snapshot, TEMPORARY_POLICY_PREFIX } from "./catalog.js";
import type { DataMigration, ForeignKey, InsertMigration } from "./data-migration-file.js";

export interface DataMigrationOptions {
  /** Espera máxima por un bloqueo. Sin valor por defecto: el diseño aún no lo fija (§4.4). */
  lockTimeoutMs: number;
  /** Aviso al empezar cada fase. Sirve para el registro y para probar interrupciones. */
  onPhase?: (phase: number) => Promise<void>;
}

export interface TenantCount {
  tenantId: string;
  expected: number;
  updated: number;
}

/** Con `@insert`: insertadas y filas del destino antes y después, por comercio (F1-B8, §3.5.1). */
export interface TenantInsertCount {
  tenantId: string;
  expected: number;
  inserted: number;
  destinationBefore: number;
  destinationAfter?: number;
}

/** Evidencia: solo identificadores y cantidades, sin datos personales (§4.5). */
export interface DataMigrationEvidence {
  before?: CatalogSnapshot;
  after?: CatalogSnapshot;
  tenants: TenantCount[];
  inserts?: TenantInsertCount[];
}

type Trx = Kysely<unknown>;
const TENANTS = "app.tenants";
const T = TEMPORARY_POLICY_PREFIX;
const tenantColumn = (table: string): string => (table === TENANTS ? "id" : "tenant_id");

/**
 * Fases 1 a 5 del procedimiento de §4.2, dentro de la transacción de Kysely. La 6 es su COMMIT y la 7
 * la hace `migrate` desde otra conexión. `evidence` se completa sobre la marcha para conservarla si falla.
 */
export async function runDataMigration(trx: Trx, migration: DataMigration, options: DataMigrationOptions, evidence: DataMigrationEvidence): Promise<void> {
  if (!trx.isTransaction) throw new Error("Una migración de datos exige una transacción");
  const exec = async (text: string) => sql.raw(text).execute(trx);
  const { update, insert, foreignKeys } = migration;
  // La tabla referenciada también cuenta como afectada, y con `@insert` también el origen.
  const affected = [...new Set([
    ...(update ? [update.table] : []), ...(insert ? [insert.table, insert.source] : []), ...foreignKeys.flatMap((k) => [k.child, k.parent]),
  ])].toSorted();
  if (affected.includes(TENANTS) && insert) throw new Error("app.tenants nunca es destino ni origen de @insert");
  const visible = [...new Set([TENANTS, ...affected])];

  const allowReadingAll = async () => {
    for (const t of visible) await exec(`CREATE POLICY ${T}read_all ON ${t} AS PERMISSIVE FOR SELECT TO saas_owner USING (true)`);
  };
  const stopReadingAll = async () => {
    for (const t of visible) await exec(`DROP POLICY ${T}read_all ON ${t}`);
  };

  // Fase 1: bloqueo en orden fijo, con tenants primero, y comprobación del catálogo.
  await options.onPhase?.(1);
  await exec(`SET LOCAL lock_timeout = ${String(Math.trunc(options.lockTimeoutMs))}`);
  for (const t of visible) await exec(`LOCK TABLE ${t} IN ACCESS EXCLUSIVE MODE`);
  await assertApplicationStopped(trx);
  for (const t of visible) await assertNoOtherPolicies(trx, t);
  if (insert) await assertColumnsExist(trx, insert);
  const before = await snapshot(trx);
  evidence.before = before;

  // Fase 2: inventario de todos los comercios, sin filtrar por estado.
  await options.onPhase?.(2);
  await allowReadingAll();
  const tenants = (await sql<{ id: string }>`select id from app.tenants order by id`.execute(trx)).rows.map((r) => r.id);
  const pending = update ? await countByTenant(trx, update.table, update.pending) : new Map<string, number>();
  const totals = update ? await countByTenant(trx, update.table) : new Map<string, number>();
  const missing = insert ? await countMissing(trx, insert) : new Map<string, number>();
  const sources = insert ? await countByTenant(trx, insert.source) : new Map<string, number>();
  const destinations = insert ? await countByTenant(trx, insert.table) : new Map<string, number>();
  await stopReadingAll();
  for (const id of [...totals.keys(), ...sources.keys(), ...destinations.keys()]) {
    if (!tenants.includes(id)) throw new Error(`Filas de un comercio inexistente: ${id}`);
  }
  evidence.tenants = tenants.map((tenantId) => ({ tenantId, expected: pending.get(tenantId) ?? 0, updated: 0 }));
  if (insert) {
    evidence.inserts = tenants.map((tenantId) => ({ tenantId, expected: missing.get(tenantId) ?? 0, inserted: 0, destinationBefore: destinations.get(tenantId) ?? 0 }));
  }

  // Fase 3: un comercio cada vez, sin volver a consultar tenants.
  await options.onPhase?.(3);
  if (update) {
    const own = `${tenantColumn(update.table)} = app.current_tenant()`;
    await exec(`CREATE POLICY ${T}select ON ${update.table} AS PERMISSIVE FOR SELECT TO saas_owner USING (${own})`);
    await exec(`CREATE POLICY ${T}update ON ${update.table} AS PERMISSIVE FOR UPDATE TO saas_owner USING (${own}) WITH CHECK (${own})`);
    await exec(`CREATE POLICY ${T}limit ON ${update.table} AS RESTRICTIVE FOR ALL TO saas_owner USING (${own}) WITH CHECK (${own})`);
    for (const t of evidence.tenants) {
      await sql`select set_config('app.tenant_id', ${t.tenantId}, true)`.execute(trx);
      t.updated = Number((await exec(update.statement)).numAffectedRows ?? 0n);
      if (t.updated !== t.expected) {
        throw new Error(`Comercio ${t.tenantId}: se esperaban ${String(t.expected)} filas y cambiaron ${String(t.updated)}`);
      }
    }
    for (const p of ["select", "update", "limit"]) await exec(`DROP POLICY ${T}${p} ON ${update.table}`);
  }
  if (insert && evidence.inserts) {
    // En el origen T3 solo concede leer; en el destino, leer e insertar. T4 limita ambos al comercio en curso.
    const own = "tenant_id = app.current_tenant()";
    const statement = insertStatement(insert);
    for (const t of [insert.source, insert.table]) {
      await exec(`CREATE POLICY ${T}select ON ${t} AS PERMISSIVE FOR SELECT TO saas_owner USING (${own})`);
      await exec(`CREATE POLICY ${T}limit ON ${t} AS RESTRICTIVE FOR ALL TO saas_owner USING (${own}) WITH CHECK (${own})`);
    }
    await exec(`CREATE POLICY ${T}insert ON ${insert.table} AS PERMISSIVE FOR INSERT TO saas_owner WITH CHECK (${own})`);
    for (const t of evidence.inserts) {
      await sql`select set_config('app.tenant_id', ${t.tenantId}, true)`.execute(trx);
      t.inserted = Number((await exec(statement)).numAffectedRows ?? 0n);
      if (t.inserted !== t.expected) {
        throw new Error(`Comercio ${t.tenantId}: se esperaban ${String(t.expected)} filas nuevas y se insertaron ${String(t.inserted)}`);
      }
    }
    for (const t of [insert.source, insert.table]) for (const p of ["select", "limit"]) await exec(`DROP POLICY ${T}${p} ON ${t}`);
    await exec(`DROP POLICY ${T}insert ON ${insert.table}`);
  }

  // Fase 4: verificación global y claves foráneas, con ambas tablas visibles por completo.
  await options.onPhase?.(4);
  await sql`select set_config('app.tenant_id', '', true)`.execute(trx);
  await allowReadingAll();
  const tenantsNow = (await sql<{ id: string }>`select id from app.tenants order by id`.execute(trx)).rows.map((r) => r.id);
  if (tenantsNow.join() !== tenants.join()) throw new Error("La lista de comercios cambió durante la migración");
  if (update) {
    const left = await countByTenant(trx, update.table, update.pending);
    if (left.size > 0) throw new Error(`Quedan filas por cambiar en ${String(left.size)} comercios`);
    const now = await countByTenant(trx, update.table);
    if (JSON.stringify([...now]) !== JSON.stringify([...totals])) throw new Error("Cambió el número de filas de algún comercio");
  }
  if (insert && evidence.inserts) {
    const left = await countMissing(trx, insert);
    if (left.size > 0) throw new Error(`Quedan filas sin ${insert.table} en ${String(left.size)} comercios`);
    if (JSON.stringify([...await countByTenant(trx, insert.source)]) !== JSON.stringify([...sources])) throw new Error(`Cambió ${insert.source}`);
    const now = await countByTenant(trx, insert.table);
    for (const t of evidence.inserts) {
      t.destinationAfter = now.get(t.tenantId) ?? 0;
      if (t.destinationAfter !== t.destinationBefore + t.inserted) throw new Error(`Comercio ${t.tenantId}: ${insert.table} no creció exactamente lo insertado`);
    }
    if ([...now.keys()].some((id) => !tenants.includes(id))) throw new Error(`Filas de ${insert.table} de un comercio inexistente`);
  }
  for (const key of foreignKeys) await addForeignKey(trx, key);

  // Fase 5: limpieza. Solo puede quedar lo declarado.
  await options.onPhase?.(5);
  await stopReadingAll();
  const after = await snapshot(trx);
  evidence.after = after;
  const unexpected = differences(before, after).filter((d) => !foreignKeys.some((k) => d.startsWith(`+ ${k.child} ${k.name} FOREIGN KEY `)));
  if (unexpected.length > 0) throw new Error(`Cambios no declarados en el catálogo:\n${unexpected.join("\n")}`);

  await options.onPhase?.(6);
}

/** API y worker deben estar detenidos (§4.2). El bloqueo no sustituye esa parada. */
async function assertApplicationStopped(trx: Trx): Promise<void> {
  const { rows } = await sql<{ usename: string }>`
    select distinct usename from pg_stat_activity
     where datname = current_database() and usename in ('saas_app', 'saas_worker', 'saas_auth') order by 1`.execute(trx);
  if (rows.length > 0) throw new Error(`La aplicación sigue conectada: ${rows.map((r) => r.usename).join(", ")}`);
}

/** Una permisiva previa ampliaría el acceso; una restrictiva ocultaría filas a los recuentos (§4.3). */
async function assertNoOtherPolicies(trx: Trx, table: string): Promise<void> {
  const { rows } = await sql<{ polname: string }>`
    select polname from pg_policy
     where polrelid = ${table}::regclass
       and (not polpermissive or exists (select from unnest(polroles) r where r = 0 or pg_has_role('saas_owner', r, 'MEMBER')))
     order by 1`.execute(trx);
  if (rows.length > 0) throw new Error(`Políticas no previstas en ${table}: ${rows.map((r) => r.polname).join(", ")}`);
}

async function countByTenant(trx: Trx, table: string, condition = "true"): Promise<Map<string, number>> {
  const column = tenantColumn(table);
  const { rows } = await sql.raw<{ id: string; n: string }>(
    `SELECT ${column} AS id, count(*) AS n FROM ${table} WHERE (${condition}) GROUP BY 1 ORDER BY 1`).execute(trx);
  return new Map(rows.map((r) => [r.id, Number(r.n)]));
}

/** La única instrucción de `@insert`: la construye el procedimiento, no el archivo (F1-B8, §3.5.1). */
export function insertStatement(i: InsertMigration): string {
  return `INSERT INTO ${i.table} (tenant_id, ${i.columns.map((c) => c.column).join(", ")})
    SELECT s.tenant_id, ${i.columns.map((c) => c.expression).join(", ")} FROM ${i.source} s
     WHERE s.tenant_id = app.current_tenant() AND (${i.pending})
       AND NOT EXISTS (SELECT 1 FROM ${i.table} d WHERE d.tenant_id = s.tenant_id AND d.${i.match} = s.id)`;
}

/** Filas de origen pendientes que aún no tienen fila en el destino, por comercio. */
async function countMissing(trx: Trx, i: InsertMigration): Promise<Map<string, number>> {
  const { rows } = await sql.raw<{ id: string; n: string }>(
    `SELECT s.tenant_id AS id, count(*) AS n FROM ${i.source} s
      WHERE (${i.pending}) AND NOT EXISTS (SELECT 1 FROM ${i.table} d WHERE d.tenant_id = s.tenant_id AND d.${i.match} = s.id)
      GROUP BY 1 ORDER BY 1`).execute(trx);
  return new Map(rows.map((r) => [r.id, Number(r.n)]));
}

/** Columnas declaradas presentes en el destino, y las de `s` en el origen, antes de escribir nada. */
async function assertColumnsExist(trx: Trx, i: InsertMigration): Promise<void> {
  const wanted: [string, string][] = [
    ...i.columns.map((c): [string, string] => [i.table, c.column]), [i.table, i.match], [i.source, "id"],
    ...i.columns.flatMap((c): [string, string][] => (c.expression.startsWith("s.") ? [[i.source, c.expression.slice(2)]] : [])),
  ];
  for (const [table, column] of wanted) {
    const { rows } = await sql<{ n: string }>`
      select count(*) as n from pg_attribute where attrelid = ${table}::regclass and attname = ${column} and attnum > 0 and not attisdropped`.execute(trx);
    if (rows[0]?.n !== "1") throw new Error(`${table} no tiene la columna ${column}`);
  }
}

/** Cuenta antes las filas sin correspondencia: la validación de PostgreSQL podría no verlas (§4.1). */
async function addForeignKey(trx: Trx, k: ForeignKey): Promise<void> {
  const join = k.columns.map((c, i) => `p.${k.parentColumns[i] ?? ""} = c.${c}`).join(" AND ");
  const complete = k.columns.map((c) => `c.${c} IS NOT NULL`).join(" AND ");
  const { rows } = await sql.raw<{ n: string }>(
    `SELECT count(*) AS n FROM ${k.child} c WHERE ${complete} AND NOT EXISTS (SELECT FROM ${k.parent} p WHERE ${join})`).execute(trx);
  if (rows[0]?.n !== "0") throw new Error(`${k.name}: ${rows[0]?.n ?? "?"} filas sin correspondencia en ${k.parent}`);
  await sql.raw(
    `ALTER TABLE ${k.child} ADD CONSTRAINT ${k.name} FOREIGN KEY (${k.columns.join(", ")})
       REFERENCES ${k.parent} (${k.parentColumns.join(", ")})${k.onDelete ? ` ON DELETE ${k.onDelete.toUpperCase()}` : ""}`).execute(trx);
}
