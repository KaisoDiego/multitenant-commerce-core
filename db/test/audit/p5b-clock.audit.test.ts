/**
 * Auditoría separada F1, reverificación limitada de A-05: diagnóstico del fallo intermitente de la pasada 2 de
 * `pnpm test:db` (apps/api/test/db/suspension.test.ts, C3, «corte tras S1»).
 *
 * guard.pending_account_operations elige las pendientes con `created_at <= clock_timestamp() - N`. `created_at` es now()
 * al empezar la operación. Si el reloj de pared retrocede entre empezarla y reconciliar, como mide el vigilante en la
 * máquina virtual de Docker (hasta ~1,2 s, cada ~29 s), una pendiente recién cortada queda fuera de reconcile(0).
 *
 * El retroceso se simula desplazando `created_at` de una operación pendiente 700 ms hacia el futuro, en la base
 * desechable de la prueba, con postgres y los disparadores de usuario desactivados solo en esa transacción.
 */
import { randomUUID } from "node:crypto";
import { evidence } from "./evidence.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addUser, createProduct, type TestDatabase } from "../support/database.js";
import { alone, calls } from "../support/shop.js";

const OUT = new URL("../../../docs/evidence/f1-audit-20261214-p5b/", import.meta.url);
const write = evidence(OUT);
const lines: string[] = [];

let db: TestDatabase;
beforeAll(async () => { db = await createProduct(); });
afterAll(async () => {
  write("35-reconciliacion-reloj.txt", `# Reconciliación y retroceso del reloj (p5b-clock.audit.test.ts)\n${lines.join("\n")}\n`, "utf8");
  await db.close();
});

const pending = async (seconds: number) =>
  (await db.shared("saas_platform").query<{ operation_id: string }>("select operation_id from guard.pending_account_operations($1)", [seconds])).rows.map((r) => r.operation_id);

async function suspended(): Promise<string> {
  const user = await addUser(db);
  const op = randomUUID();
  await alone(db, calls.setState(op, user, "suspended"), "saas_platform");
  const [o] = await db.admin<{ status: string }>("select status from app.account_operations where id = $1", [op]);
  expect(o?.status).toBe("pending");
  return op;
}

describe("reconciliación con un reloj que retrocede", () => {
  it("control: una suspensión pendiente sin retroceso entra en reconcile(0)", async () => {
    const op = await suspended();
    const r = await pending(0);
    lines.push(`control | pendiente incluida en pending_account_operations(0)=${String(r.includes(op))}`);
    expect(r).toContain(op);
  });

  it("retroceso simulado de 700 ms: la misma pendiente queda fuera de reconcile(0) hasta que el reloj la alcanza", async () => {
    const op = await suspended();
    if (!/^[0-9a-f-]{36}$/.test(op)) throw new Error("identificador inesperado");
    await db.admin(`begin; set local session_replication_role = replica;
      update app.account_operations set created_at = clock_timestamp() + interval '700 milliseconds' where id = '${op}'; commit`);
    const now = await pending(0);
    await new Promise((r) => setTimeout(r, 1_000));
    // El reloj de PostgreSQL retrocede en Docker (~0,3–0,5 s cada ~29 s): tras 1 s puede no haberla alcanzado aún.
    // Se reintenta hasta 5 s; si nunca entra, falla igual (D-KIT-097).
    const start = performance.now();
    let later = await pending(0);
    while (!later.includes(op) && performance.now() - start < 5_000) {
      await new Promise((r) => setTimeout(r, 250));
      later = await pending(0);
    }
    lines.push(`retroceso simulado de 700 ms | incluida al instante=${String(now.includes(op))} | incluida 1 s después, con hasta 5 s de reintentos=${String(later.includes(op))}`);
    expect(now).not.toContain(op);
    expect(later).toContain(op);
  });
});
