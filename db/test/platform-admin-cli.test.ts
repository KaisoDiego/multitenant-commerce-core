import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addUser, createProduct, type TestDatabase } from "./support/database.js";

const SCRIPT = fileURLToPath(new URL("../src/platform-admin-cli.ts", import.meta.url));
let db: TestDatabase;
beforeAll(async () => { db = await createProduct(); });
afterAll(async () => { await db.close(); });

const command = async (env: Record<string, string>, ...args: string[]) => new Promise<{ code: number; output: string }>((resolve) => {
  execFile(process.execPath, [SCRIPT, ...args], { env: { ...(process.env["SystemRoot"] ? { SystemRoot: process.env["SystemRoot"] } : {}), ...env } }, (error, stdout, stderr) => {
    resolve({ code: typeof error?.code === "number" ? error.code : 0, output: stdout + stderr });
  });
});
const statusOf = async (user: string) => (await db.admin<{ status: string }>("select status from app.platform_admins where user_id = $1", [user]))[0]?.status;

describe("comando de administradores de plataforma", () => {
  it("nombra y retira, con registro, y sin mostrar correo ni credencial", async () => {
    const user = await addUser(db);
    const admin = { ADMIN_DATABASE_URL: db.url("postgres") };
    const about = ["--email", `${user}@PRUEBA.invalid`, "--reason", "Alta del equipo"];
    const added = await command(admin, "add", ...about);
    expect([added.code, await statusOf(user)]).toEqual([0, "active"]);
    expect(added.output).toContain(user);
    expect(added.output.toLowerCase()).not.toContain("@prueba.invalid");
    expect(await command(admin, "add", ...about)).toEqual({ code: 1, output: "Ya está en ese estado.\n" });
    expect([(await command(admin, "remove", ...about)).code, await statusOf(user)]).toEqual([0, "removed"]);
    expect(await db.admin("select action, actor_id, reason from app.audit_logs where object_id = $1 order by number", [user]))
      .toEqual(["platform_admin.added", "platform_admin.removed"].map((action) => ({ action, actor_id: null, reason: "Alta del equipo" })));
  });

  it("rechaza cuentas inexistentes, motivos con correo, usos incompletos y credenciales de otro proceso", async () => {
    const user = await addUser(db);
    const admin = { ADMIN_DATABASE_URL: db.url("postgres") };
    const email = ["--email", `${user}@prueba.invalid`];
    expect(await command(admin, "add", "--email", "nadie@prueba.invalid", "--reason", "x")).toEqual({ code: 1, output: "No existe esa cuenta.\n" });
    expect((await command(admin, "add", ...email, "--reason", "de ana@prueba.invalid")).output).toContain("El motivo no es válido");
    expect((await command(admin, "add", ...email)).code).toBe(2);
    expect((await command({ ...admin, SUPPORT_DATABASE_URL: "x" }, "add", ...email, "--reason", "x")).output).toContain("SUPPORT_DATABASE_URL");
    // Ninguna credencial de ejecución puede hacerlo, aunque alguien la use aquí.
    for (const role of ["saas_platform", "saas_support", "saas_app", "saas_auth"] as const) {
      expect((await command({ ADMIN_DATABASE_URL: db.url(role) }, "add", ...email, "--reason", "x")).output, role).toBe("Error 42501\n");
    }
    expect(await statusOf(user)).toBeUndefined();
  });
});
