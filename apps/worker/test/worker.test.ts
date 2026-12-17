import type { Dependency } from "@saas/application";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { loadConfig } from "../src/config.js";
import { startMonitor } from "../src/monitor.js";

const Line = z.object({ msg: z.string() });

describe("worker", () => {
  it("registra solo los cambios de disponibilidad y se detiene", async () => {
    const messages: string[] = [];
    const log = pino({ base: null, timestamp: false }, { write: (l: string) => { messages.push(l); } });
    let available = true;
    let checks = 0;
    const database: Dependency = {
      name: "database",
      check: () => { checks++; return available ? Promise.resolve() : Promise.reject(new Error("clave-secreta")); },
    };
    const monitor = startMonitor({ dependencies: [database], log, intervalMs: 5, timeoutMs: 100 });
    await expect.poll(() => checks).toBeGreaterThan(3);
    expect(messages).toHaveLength(1);
    available = false;
    await expect.poll(() => messages.length).toBe(2);
    available = true;
    await expect.poll(() => messages.length).toBe(3);
    await monitor.stop();
    const stoppedAt = checks;
    await new Promise((r) => { setTimeout(r, 40); });
    expect(checks).toBe(stoppedAt);
    expect(messages.map((m) => Line.parse(JSON.parse(m)).msg)).toEqual(["ready", "not ready", "ready"]);
    expect(messages.join("")).not.toContain("clave-secreta");
  });

  it("valida su configuración sin mostrar valores", () => {
    expect(() => loadConfig({ APP_ENV: "otro", DATABASE_URL: "clave-secreta" })).toThrow(/^Configuración inválida o ausente: APP_ENV, DATABASE_URL$/);
  });

  it.each(["AUTH_DATABASE_URL", "AUTH_SECRETS", "PLATFORM_DATABASE_URL", "SUPPORT_DATABASE_URL", "MIGRATOR_DATABASE_URL", "ADMIN_DATABASE_URL"])("no arranca con %s, que es de otro proceso", (name) => {
    expect(() => loadConfig({ APP_ENV: "development", DATABASE_URL: "postgresql://w:x@h/x", [name]: "clave-secreta" })).toThrow(new RegExp(`corresponden a este proceso: ${name}$`));
  });
});
