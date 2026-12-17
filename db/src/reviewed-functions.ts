import { Client } from "pg";
import { controlStatement, sha256 } from "./migration-files.js";

/** Esquemas con funciones revisadas y el rol dueño de cada uno. Fuera de ellos no puede haber ninguna con privilegios. */
export const REVIEWED_SCHEMAS = { access: "saas_resolver", guard: "saas_guard" } as const;
export type ReviewedSchema = keyof typeof REVIEWED_SCHEMAS;
export const isReviewedSchema = (name: string | undefined): name is ReviewedSchema => name !== undefined && Object.hasOwn(REVIEWED_SCHEMAS, name);

/** Lo revisado: el archivo y cómo debe quedar cada función instalada. Vive en ESQUEMA-functions.lock.json. */
export interface FunctionsLock {
  scriptSha256: string;
  functions: InstalledFunction[];
}

export interface InstalledFunction {
  signature: string;
  returns: string;
  owner: string;
  language: string;
  volatility: string;
  securityDefiner: boolean;
  config: string[];
  /** Roles con EXECUTE, incluido `public` si lo tuviera. */
  execute: string[];
  bodySha256: string;
}

export interface InstallOptions {
  /** Credencial personal del administrador de PostgreSQL. */
  connectionString: string;
  schema: ReviewedSchema;
  script: string;
  /** Huella que anotó quien revisó el archivo. */
  reviewedSha256: string;
  lock: FunctionsLock;
}

/**
 * Todas las funciones de los esquemas revisados y, en cualquier otro, las que se ejecuten con permisos de su dueño.
 * Los objetos propios de PostgreSQL tienen un identificador menor que 16384.
 */
export async function describeFunctions(client: Client): Promise<InstalledFunction[]> {
  const { rows } = await client.query<Omit<InstalledFunction, "bodySha256"> & { body: string }>(`
    SELECT format('%s.%s(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)) AS signature,
           pg_get_function_result(p.oid) AS returns, pg_get_userbyid(p.proowner)::text AS owner, l.lanname::text AS language,
           CASE p.provolatile WHEN 'i' THEN 'immutable' WHEN 's' THEN 'stable' ELSE 'volatile' END AS volatility,
           p.prosecdef AS "securityDefiner", coalesce(p.proconfig, '{}') AS config,
           ARRAY(SELECT (CASE WHEN a.grantee = 0 THEN 'public' ELSE pg_get_userbyid(a.grantee) END)::text
                   FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                  WHERE a.privilege_type = 'EXECUTE' ORDER BY 1) AS execute,
           p.prosrc AS body
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_language l ON l.oid = p.prolang
     WHERE n.nspname = ANY ($1) OR (p.prosecdef AND p.oid >= 16384)
     ORDER BY 1`, [Object.keys(REVIEWED_SCHEMAS)]);
  return rows.map(({ body, ...f }) => ({ ...f, bodySha256: sha256(body) }));
}

const REVIEWED = ["signature", "returns", "owner", "language", "volatility", "securityDefiner", "config", "execute", "bodySha256"] as const satisfies readonly (keyof InstalledFunction)[];

/** Solo valida la forma: si falta un campo, la comparación con lo instalado falla. */
export function parseFunctionsLock(json: string): FunctionsLock {
  const value: unknown = JSON.parse(json);
  if (!isFunctionsLock(value)) throw new Error("El archivo de funciones revisadas no es válido");
  return value;
}

function isFunctionsLock(value: unknown): value is FunctionsLock {
  return typeof value === "object" && value !== null && "scriptSha256" in value && typeof value.scriptSha256 === "string"
    && "functions" in value && Array.isArray(value.functions)
    && value.functions.every((f: unknown) => typeof f === "object" && f !== null && REVIEWED.every((k) => k in f));
}

/** Diferencias entre lo instalado y lo revisado. Vacío si coinciden. */
export function functionDifferences(installed: readonly InstalledFunction[], locks: readonly FunctionsLock[]): string[] {
  const expected = new Map(locks.flatMap((l) => l.functions).map((f) => [f.signature, f]));
  const problems = installed.flatMap((f) => {
    const e = expected.get(f.signature);
    expected.delete(f.signature);
    if (e === undefined) return [`función no revisada: ${f.signature}`];
    return REVIEWED
      .filter((k) => JSON.stringify(f[k]) !== JSON.stringify(e[k])).map((k) => `${f.signature}: ${k} distinto de lo revisado`);
  });
  return [...problems, ...[...expected.keys()].map((s) => `falta la función ${s}`)];
}

/** Pasos 3 a 7 de §2.2. Devuelve lo que había antes (paso 4), para conservarlo como evidencia. */
export async function installFunctions(o: InstallOptions): Promise<{ previous: InstalledFunction[] }> {
  const actual = sha256(o.script);
  if (actual !== o.reviewedSha256 || actual !== o.lock.scriptSha256) throw new Error("El archivo no es el revisado: su SHA-256 no coincide");
  const control = controlStatement(o.script);
  if (control !== undefined) throw new Error(`El archivo contiene una instrucción prohibida: ${control}`);

  // El otro esquema revisado se comprueba con su propio archivo: aquí puede faltar o estar por actualizar.
  const inScope = (f: InstalledFunction) => {
    const schema = f.signature.split(".")[0];
    return schema === o.schema || !isReviewedSchema(schema);
  };
  const client = await connect(o.connectionString);
  let previous: InstalledFunction[];
  try {
    previous = (await describeFunctions(client)).filter(inScope);
    await client.query("BEGIN");
    try {
      await client.query(`SET LOCAL ROLE ${REVIEWED_SCHEMAS[o.schema]}`);
      // Borrar todo evita que sobrevivan permisos o versiones con otros parámetros.
      const { rows } = await client.query<{ f: string }>(
        "SELECT p.oid::regprocedure::text AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = $1", [o.schema]);
      for (const { f } of rows) await client.query(`DROP FUNCTION ${f}`);
      await client.query(o.script);
      assertMatches((await describeFunctions(client)).filter(inScope), [o.lock]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  } finally {
    await client.end().catch(() => undefined);
  }
  const second = await connect(o.connectionString);
  try {
    assertMatches((await describeFunctions(second)).filter(inScope), [o.lock]);
  } finally {
    await second.end();
  }
  return { previous };
}

/** Compara TODO lo instalado con los archivos de todos los esquemas. Detecta también cambios posteriores. */
export async function checkFunctions(connectionString: string, locks: Readonly<Record<ReviewedSchema, FunctionsLock>>): Promise<void> {
  const client = await connect(connectionString);
  try {
    assertMatches(await describeFunctions(client), Object.values(locks));
  } finally {
    await client.end();
  }
}

function assertMatches(installed: readonly InstalledFunction[], locks: readonly FunctionsLock[]): void {
  const problems = functionDifferences(installed, locks);
  if (problems.length > 0) throw new Error(`Las funciones instaladas no son las revisadas:\n${problems.join("\n")}`);
}

async function connect(connectionString: string): Promise<Client> {
  const client = new Client({ connectionString, application_name: "saas-functions-installer", connectionTimeoutMillis: 5_000 });
  client.on("error", () => undefined);
  await client.connect();
  return client;
}
