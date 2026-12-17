import { randomUUID } from "node:crypto";
import { checkReadiness, type Dependency } from "@saas/application";
import type { HealthResponse } from "@saas/contracts";
import Fastify, { type FastifyInstance, type FastifyRequest, LogController } from "fastify";
import { registerErrorHandling, sendError } from "./errors.js";

export interface ServerOptions {
  /** Nombre del proceso en los registros. */
  service: string;
  logLevel: string;
  dependencies: readonly Dependency[];
  /** Prefijo de lo privado: sus respuestas no se guardan en ninguna copia intermedia. */
  privatePrefix: string;
  /** Direcciones o rangos de los proxies propios. Vacío: se ignora toda cabecera sobre la IP del cliente. */
  trustedProxies?: readonly string[] | undefined;
  readinessTimeoutMs?: number | undefined;
  /** Destino de los registros; por defecto, la salida estándar. */
  logStream?: { write(line: string): void } | undefined;
}

/** Base común de los procesos HTTP: registros sin datos personales, errores uniformes, identificador de petición y salud. */
export function createServer(options: ServerOptions): FastifyInstance {
  const app = Fastify({
    logger: {
      level: options.logLevel,
      base: { service: options.service },
      ...(options.logStream ? { stream: options.logStream } : {}),
      serializers: {
        // Se registra el patrón de la ruta y no la URL: las rutas y consultas pueden llevar tokens
        // o datos personales. Tampoco se registran cabeceras ni la dirección del cliente.
        req: (r: FastifyRequest) => ({ method: r.method, route: r.routeOptions.url ?? "(sin ruta)" }),
      },
    },
    trustProxy: options.trustedProxies?.length ? [...options.trustedProxies] : false,
    // Errores previos al enrutado, como una URL mal formada: no pasan por setErrorHandler.
    frameworkErrors: sendError,
    // El identificador lo genera siempre el servidor; no se acepta el que envíe el cliente.
    genReqId: () => randomUUID(),
    logController: new LogController({ requestIdLogLabel: "request_id" }),
  });

  app.addHook("onRequest", async (request, reply) => {
    reply.header("x-request-id", request.id);
  });
  app.addHook("onSend", async (request, reply) => {
    if (request.routeOptions.url?.startsWith(`${options.privatePrefix}/`)) reply.header("cache-control", "no-store");
  });
  registerErrorHandling(app);

  app.get("/health/live", (): HealthResponse => ({ status: "alive" }));
  app.get("/health/ready", async (): Promise<HealthResponse> => {
    await checkReadiness(options.dependencies, options.readinessTimeoutMs ?? 2_000);
    return { status: "ready" };
  });
  return app;
}
