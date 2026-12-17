import type { AccountAdmin, Auth } from "@saas/auth";
import type { PlatformDatabase } from "@saas/db";
import { createServer, registerSessionRoutes, requireAllowedOrigin } from "@saas/http";
import type { FastifyInstance } from "fastify";
import { adminGuard, PREFIX } from "./admin.js";
import { registerAdministrationRoutes } from "./administration-routes.js";
import { registerSupportRoutes } from "./support-routes.js";

export interface PlatformOptions {
  logLevel: string;
  auth: Auth;
  /** Solo lo que la base admite con un administrador como actor: crear, suspender y reactivar. */
  accounts: Pick<AccountAdmin, "create" | "find" | "suspend" | "reactivate">;
  database: Omit<PlatformDatabase, "accountOperations" | "close">;
  allowedOrigins: readonly string[];
  logStream?: { write(line: string): void };
}

export function createPlatform({ logLevel, auth, accounts, database, allowedOrigins, logStream }: PlatformOptions): FastifyInstance {
  const app = createServer({ service: "platform", logLevel, dependencies: [...database.dependencies, auth], privatePrefix: PREFIX, logStream });
  requireAllowedOrigin(app, { allowedOrigins, always: PREFIX });
  registerSessionRoutes(app, auth, `${PREFIX}/auth`);
  const requireAdmin = adminGuard(auth, database);
  registerAdministrationRoutes(app, { requireAdmin, accounts, tenants: database.tenants });
  registerSupportRoutes(app, { requireAdmin, support: database.support });
  return app;
}
