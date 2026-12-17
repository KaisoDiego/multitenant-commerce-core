/**
 * El ejecutor de defectos limpia ante cualquier corte que Node pueda atender (D-KIT-081). Un proceso hijo registra
 * `onInterrupt` con una limpieza que deja una marca; cada prueba lo corta de una forma y comprueba la marca, una sola
 * vez, y el código de salida. Las señales solo se prueban fuera de Windows: allí `kill` termina el proceso sin señal.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

let child: ChildProcess | undefined;
let dir: string | undefined;
afterEach(() => {
  child?.kill();
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
});

function start(mode: string) {
  dir = mkdtempSync(join(tmpdir(), "defects-interrupt-"));
  const marker = join(dir, "marca");
  const p = spawn(process.execPath, ["tests/defects-interrupt.child.ts", marker, mode]);
  child = p;
  let output = "";
  p.stdout.on("data", (d: Buffer) => { output += d.toString(); });
  const exit = new Promise<number | null>((resolve) => { p.on("exit", resolve); });
  const cleaned = () => { try { return readFileSync(marker, "utf8"); } catch { return ""; } };
  return { p, exit, cleaned, ready: async () => expect.poll(() => output, { timeout: 10_000 }).toContain("listo") };
}

describe("ejecutor de defectos: limpieza ante un corte", { timeout: 20_000 }, () => {
  it.skipIf(process.platform === "win32").each([["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]] as const)("%s: limpia y sale con %i", async (signal, code) => {
    const c = start("wait");
    await c.ready();
    c.p.kill(signal);
    expect(await c.exit).toBe(code);
    expect(c.cleaned()).toBe("limpio\n");
  });

  it("salida cerrada mientras escribe (EPIPE): limpia y sale con 1", async () => {
    const c = start("write");
    await c.ready();
    c.p.stdout?.destroy();
    expect(await c.exit).toBe(1);
    expect(c.cleaned()).toBe("limpio\n");
  });

  it.each([["throw", 1], ["reject", 1], ["exit", 3], ["end", 0]] as const)("%s: limpia una vez y sale con %i", async (mode, code) => {
    const c = start(mode);
    expect(await c.exit).toBe(code);
    expect(c.cleaned()).toBe("limpio\n");
  });
});
