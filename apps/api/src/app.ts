import type { Dependency } from "@saas/application";
import { createServer, registerSessionRoutes, requireAllowedOrigin } from "@saas/http";
import type { FastifyInstance } from "fastify";
import { registerAuthRoutes } from "./auth-routes.js";
import { registerCatalogRoutes } from "./catalog-routes.js";
import { API_PREFIX, AUTH_PREFIX, type Identity } from "./identity.js";
import { registerInventoryRoutes } from "./inventory-routes.js";
import { registerTenantRoutes } from "./tenant-routes.js";

export interface AppOptions {
  logLevel: string;
  dependencies: readonly Dependency[];
  identity: Identity;
  /** Direcciones o rangos de los proxies propios. Vacío: se ignora toda cabecera sobre la IP del cliente. */
  trustedProxies?: readonly string[];
  readinessTimeoutMs?: number;
  /** Destino de los registros; por defecto, la salida estándar. */
  logStream?: { write(line: string): void };
}

export function createApp({ identity, ...options }: AppOptions): FastifyInstance {
  const app = createServer({ ...options, service: "api", privatePrefix: API_PREFIX });
  requireAllowedOrigin(app, { allowedOrigins: identity.allowedOrigins, always: AUTH_PREFIX });
  registerSessionRoutes(app, identity.auth, AUTH_PREFIX);
  registerAuthRoutes(app, identity);
  registerTenantRoutes(app, identity);
  registerCatalogRoutes(app, identity);
  registerInventoryRoutes(app, identity);
  return app;
}
