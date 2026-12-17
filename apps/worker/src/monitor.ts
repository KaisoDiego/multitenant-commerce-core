import { checkReadiness, type Dependency, describeError } from "@saas/application";
import type { Logger } from "pino";

export interface MonitorOptions {
  dependencies: readonly Dependency[];
  log: Logger;
  intervalMs: number;
  timeoutMs: number;
}

/** Comprueba las dependencias periódicamente y registra solo los cambios de estado. */
export function startMonitor(options: MonitorOptions): { stop(): Promise<void> } {
  let ready: boolean | undefined;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;

  async function tick(): Promise<void> {
    let error: unknown;
    try {
      await checkReadiness(options.dependencies, options.timeoutMs);
    } catch (e) {
      error = e;
    }
    const now = error === undefined;
    if (now !== ready && !stopped) {
      if (now) options.log.info("ready");
      else options.log.error({ error: describeError(error) }, "not ready");
      ready = now;
    }
    if (!stopped) timer = setTimeout(() => { current = tick(); }, options.intervalMs);
  }

  let current = tick();
  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await current;
    },
  };
}
