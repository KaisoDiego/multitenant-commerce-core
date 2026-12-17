import { describeError } from "@saas/application";
import type { FastifyInstance } from "fastify";

export interface ProcessOptions {
  app: FastifyInstance;
  host: string;
  port: number;
  /** Termina lo que una caída dejó a medias. Al arrancar y cada cinco minutos. Devuelve cuántas operaciones. */
  reconcile: () => Promise<number>;
  /** Cierra las conexiones propias. */
  close: () => Promise<unknown>;
}

const RECONCILE_EVERY_MS = 5 * 60_000;

/** Escucha, reconcilia y cierra de forma ordenada con SIGINT o SIGTERM. */
export async function runProcess({ app, host, port, reconcile, close }: ProcessOptions): Promise<void> {
  const settle = async () => {
    try {
      const settled = await reconcile();
      if (settled > 0) app.log.warn({ settled }, "interrupted operations reconciled");
    } catch (error) {
      app.log.error({ error: describeError(error) }, "interrupted operations could not be reconciled");
    }
  };
  const timer = setInterval(() => { void settle(); }, RECONCILE_EVERY_MS);
  app.addHook("onClose", async () => {
    clearInterval(timer);
    await close();
  });

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, "shutting down");
    await app.close();
  };
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      shutdown(signal).catch((error: unknown) => {
        app.log.error({ error: describeError(error) }, "shutdown failed");
        process.exit(1);
      });
    });
  }

  try {
    await app.listen({ host, port });
    await settle();
  } catch (error) {
    app.log.fatal({ error: describeError(error) }, "could not start");
    process.exitCode = 1;
    await app.close();
  }
}
