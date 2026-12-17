import { appendFileSync } from "node:fs";

/**
 * Marcas de tiempo de la preparación de las pruebas (plan de optimización, fase P0, D-KIT-066). Solo actúan si
 * `SAAS_TEST_TIMING` nombra un archivo, que debe estar fuera del repositorio; sin ella, `timed` solo ejecuta `work`.
 * Cada línea es un JSON con la fase, el inicio (ms desde la época, reloj monotónico del proceso) y la duración.
 * No registra valores: ni SQL, ni contraseñas, ni URL de conexión.
 */
const target = (): string | undefined => {
  const file = process.env["SAAS_TEST_TIMING"];
  return file === undefined || file === "" ? undefined : file;
};

const now = () => performance.timeOrigin + performance.now();

export async function timed<T>(phase: string, work: () => Promise<T>, detail: Readonly<Record<string, string | number>> = {}): Promise<T> {
  const file = target();
  if (file === undefined) return work();
  const start = now();
  let ok = false;
  try {
    const value = await work();
    ok = true;
    return value;
  } finally {
    const line = { phase, start: Math.round(start), ms: Math.round((now() - start) * 10) / 10, ok, pid: process.pid, worker: process.env["VITEST_POOL_ID"] ?? "", ...detail };
    appendFileSync(file, `${JSON.stringify(line)}\n`, "utf8");
  }
}
