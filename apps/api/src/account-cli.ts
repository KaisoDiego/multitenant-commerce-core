import { parseArgs } from "node:util";
import { describeError } from "@saas/application";
import { createAccountAdmin } from "@saas/auth";
import { createPlatformOperations } from "@saas/db";
import { DomainError } from "@saas/domain";
import { z } from "zod";

/**
 * Administración de cuentas hasta que exista en el panel (F1-B5, §8; F1-B6, §4.3). Solo en el servidor, con las credenciales
 * `saas_auth` y `saas_platform`. No comprueba la identidad de quien lo pide: hay que hacerlo antes, por otro medio.
 */
const USAGE = `Uso (requiere AUTH_DATABASE_URL y PLATFORM_DATABASE_URL):
  create --email CORREO --name NOMBRE       Crea la cuenta y muestra una contraseña, una sola vez.
  reset-password --email CORREO             Cambia la contraseña y cierra todas las sesiones. No reactiva a un suspendido.
  remove-second-factor --email CORREO       Retira el segundo factor y cierra todas las sesiones.
  suspend --email CORREO --reason MOTIVO    Impide entrar y operar en todos los comercios.
  reactivate --email CORREO --reason MOTIVO Lo permite de nuevo. Las sesiones anteriores no vuelven.
  reconcile                                 Termina lo que quedó a medias. Programarlo cada cinco minutos.
El motivo queda en la auditoría: sin correos ni otros datos personales.`;
const COMMANDS = ["create", "reset-password", "remove-second-factor", "suspend", "reactivate", "reconcile"] as const;
const FOREIGN = ["DATABASE_URL", "SUPPORT_DATABASE_URL", "MIGRATOR_DATABASE_URL", "ADMIN_DATABASE_URL"];

const Email = z.email().max(254);
const Name = z.string().trim().min(1).max(200);
const Reason = z.string().trim().min(1).max(500).regex(/^[^@]*$/);

function argument<T>(schema: z.ZodType<T>, name: string, value: string | undefined): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new Error(`Falta --${name} o no es válido`);
  return r.data;
}

function credential(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`Falta la variable ${name}`);
  return value;
}

async function main(): Promise<number> {
  const { positionals, values } = parseArgs({
    allowPositionals: true, options: { email: { type: "string" }, name: { type: "string" }, reason: { type: "string" } },
  });
  const command = COMMANDS.find((c) => c === positionals[0]);
  if (command === undefined) {
    console.error(USAGE);
    return 2;
  }
  const foreign = FOREIGN.filter((name) => process.env[name] !== undefined);
  if (foreign.length > 0) throw new Error(`Credenciales que no corresponden a este proceso: ${foreign.join(", ")}`);
  const email = command === "reconcile" ? "" : argument(Email, "email", values.email);
  const pool = { maxConnections: 1, applicationName: "saas-account-admin", onIdleError: () => undefined };
  const [authUrl, platformUrl] = [credential("AUTH_DATABASE_URL"), credential("PLATFORM_DATABASE_URL")];
  // El registro va a stderr y la contraseña a stdout: guardar uno no guarda la otra.
  const log = (fields: object) => { console.error(JSON.stringify({ time: new Date().toISOString(), service: "account-admin", operation: command, ...fields })); };
  const onError = (error: unknown) => { log({ outcome: "warning", error: describeError(error) }); };
  const platform = createPlatformOperations({ ...pool, connectionString: platformUrl, onWarning: onError });
  const accounts = createAccountAdmin({ pool: { ...pool, connectionString: authUrl }, operations: platform, onError });
  const ok = (userId: string) => { log({ outcome: "ok", userId }); };
  try {
    switch (command) {
      case "create":
      case "reset-password": {
        const { userId, password } = command === "create"
          ? await accounts.create({ email, name: argument(Name, "name", values.name) })
          : await accounts.resetPassword(email);
        ok(userId);
        console.log(password);
        break;
      }
      case "remove-second-factor":
        ok((await accounts.removeSecondFactor(email)).userId);
        break;
      case "suspend": {
        const { userId, tenantsWithoutOwner } = await accounts.suspend({ email, reason: argument(Reason, "reason", values.reason) });
        ok(userId);
        if (tenantsWithoutOwner.length > 0) console.error(`Aviso: quedan sin ningún dueño disponible los comercios ${tenantsWithoutOwner.join(", ")}`);
        break;
      }
      case "reactivate":
        ok((await accounts.reactivate({ email, reason: argument(Reason, "reason", values.reason) })).userId);
        break;
      case "reconcile":
        for (const { id, action, result } of await accounts.reconcile()) log({ outcome: "ok", operationId: id, action, result });
        break;
    }
    return 0;
  } finally {
    await Promise.all([accounts.close(), platform.close()]);
  }
}

try {
  process.exitCode = await main();
} catch (error) {
  const known = error instanceof DomainError || (error instanceof Error && error.constructor === Error);
  console.error(known ? error.message : JSON.stringify({ error: describeError(error) }));
  process.exitCode = 1;
}
