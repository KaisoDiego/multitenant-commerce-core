import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { Client } from "pg";

/**
 * Nombra y retira administradores de plataforma (F1-B6, §4.1). Solo en el servidor, con la credencial del administrador de
 * PostgreSQL: ninguna ruta ni credencial de ejecución puede hacerlo. No comprueba la identidad de la persona: hay que hacerlo antes.
 */
const USAGE = `Uso (requiere ADMIN_DATABASE_URL):
  add --email CORREO --reason MOTIVO      La cuenta debe existir. Necesitará segundo factor para entrar.
  remove --email CORREO --reason MOTIVO   Deja de poder actuar en la petición siguiente.
El motivo queda en la auditoría: sin correos ni otros datos personales.`;
const FOREIGN = ["DATABASE_URL", "AUTH_DATABASE_URL", "PLATFORM_DATABASE_URL", "SUPPORT_DATABASE_URL", "MIGRATOR_DATABASE_URL"];
/** Errores de guard.set_platform_admin. */
const KNOWN: Readonly<Record<string, string>> = { GD007: "Ya está en ese estado.", GD010: "El motivo no es válido: entre 1 y 500 caracteres, sin correos." };

async function main(): Promise<number> {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { email: { type: "string" }, reason: { type: "string" } } });
  const [command] = positionals;
  if ((command !== "add" && command !== "remove") || values.email === undefined || values.reason === undefined) {
    console.error(USAGE);
    return 2;
  }
  const foreign = FOREIGN.filter((name) => process.env[name] !== undefined);
  if (foreign.length > 0) throw new Error(`Credenciales que no corresponden a este proceso: ${foreign.join(", ")}`);
  const connectionString = process.env["ADMIN_DATABASE_URL"];
  if (connectionString === undefined || connectionString === "") throw new Error("Falta la variable ADMIN_DATABASE_URL");
  const client = new Client({ connectionString, application_name: "saas-platform-admin", connectionTimeoutMillis: 5_000 });
  client.on("error", () => undefined);
  await client.connect();
  try {
    const { rows: [user] } = await client.query<{ id: string }>("select id from auth.users where email = $1", [values.email.toLowerCase()]);
    if (user === undefined) throw new Error("No existe esa cuenta.");
    const operation = randomUUID();
    await client.query("select guard.set_platform_admin($1, $2, $3, $4)", [user.id, command === "add", values.reason, operation]);
    console.error(JSON.stringify({ time: new Date().toISOString(), service: "platform-admin", operation: command, outcome: "ok", userId: user.id, operationId: operation }));
    return 0;
  } finally {
    await client.end();
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  const code = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : undefined;
  // El mensaje de PostgreSQL puede llevar datos: solo se muestra su código.
  console.error(code === undefined ? (error instanceof Error ? error.message : "error desconocido") : (KNOWN[code] ?? `Error ${code}`));
  process.exitCode = 1;
}
