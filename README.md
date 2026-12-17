# Multi-tenant commerce SaaS — core platform

A multi-tenant backend for local shops (catalog, inventory, members and audit), built test-first with AI coding agents under explicit human approval gates. PostgreSQL row-level security isolates every shop. The application role can only read, and every write goes through reviewed database functions.

> **Status:** learning and portfolio project. Phase 1 of 5 (multi-tenant core) is complete and verified. The rest of the roadmap (public catalog, WhatsApp ordering, hardening) is frozen and kept only as design documents. The project docs are written in Spanish; this README is the English entry point.

## Why it is interesting

- **Tenant isolation in the database, not only in the code.**
  - Nine PostgreSQL roles, none with `BYPASSRLS`.
  - `FORCE ROW LEVEL SECURITY` on 20 tables, with 44 policies.
  - The tenant is set per transaction. The application role has `SELECT` only.
  - Writes go through 67 functions in a `guard` schema, installed by an admin role. A lock file seals each function's signature, owner and body hash.
- **Security tests use the real application role, never a superuser.** Negative tests check that each shop cannot reach another shop's data.
  - Authentication with a mandatory second factor for owners, and session revocation.
  - Database-backed rate limiting and an origin check.
  - A hash-chained audit log, with checkpoints stored outside the database.
- **A test suite that proves it catches bugs.**
  - 726 database tests and 128 unit/integration tests.
  - 298 hand-written defect cases. Each one injects a specific bug and names the test that must fail.
  - Phase closing runs three full passes, all defect cases and a separate audit regression, on a clean copy.
- **Measured test-time work, with no test removed.**
  - The phase closing went from 88.4 to 27.6 minutes, measured back to back on the same machine.
  - A later run with three workers took 18.8 minutes, against 24.0 for the two-worker control.
  - Along the way it found a real product bug: the connection pool reused a connection the server had cut mid-query.

  Reports: [comparison](docs/evidence/cierre-comparado-20261217-informe.md), [three workers](docs/evidence/three-workers-20261217-informe.md), [pool fix](docs/evidence/fix-pool-20261216-informe.md).
- **Agent work under governance.** Every change went through a short branch, Conventional Commits, a pull request and recorded evidence (28 PRs).
  - Decisions are logged (110 entries, 10 ADRs).
  - Agents could not merge, deploy or widen their own authority.
  - Instructions live in [`CLAUDE.md`](CLAUDE.md) and [`docs/governance/`](docs/governance/).

## Architecture

```mermaid
flowchart LR
  subgraph apps
    API[apps/api<br/>tenant API]
    PLAT[apps/platform<br/>platform admin]
    WORK[apps/worker]
  end
  subgraph packages
    HTTP[http<br/>sessions, errors, route helpers]
    AUTH[auth<br/>Better Auth + 2FA]
    APP[application<br/>ports]
    DOM[domain<br/>rules, permissions]
    DB[db<br/>Kysely repositories]
    CON[contracts<br/>Zod schemas]
  end
  subgraph PostgreSQL 18
    RLS[(tables with<br/>FORCE RLS)]
    GUARD[[guard.* functions<br/>sealed by lock file]]
  end
  API --> HTTP --> AUTH --> DB
  API --> CON
  HTTP --> APP --> DOM
  DB -- "saas_app: SELECT only" --> RLS
  DB -- "EXECUTE" --> GUARD --> RLS
```

The module boundaries are enforced by a test ([`tests/boundaries.test.ts`](tests/boundaries.test.ts)). Design per block: [roles and RLS](docs/architecture/F1-B4-DISENO-ROLES-RLS.md), [authentication](docs/architecture/F1-B5-DISENO-AUTENTICACION.md), [permissions and platform](docs/architecture/F1-B6-DISENO-PERMISOS-PLATAFORMA.md), [catalog](docs/architecture/F1-B7-DISENO-CATALOGO.md), [inventory](docs/architecture/F1-B8-DISENO-INVENTARIO.md), [audit](docs/architecture/F1-B9-DISENO-AUDITORIA.md).

**Stack:** Node.js 26, TypeScript 7, Fastify 5, PostgreSQL 18, Kysely, Better Auth, Zod, Vitest 5, oxlint, pnpm workspaces.

## Run it

You need Node 26.15.0, pnpm 12.29.0 and Docker.

```bash
pnpm install --frozen-lockfile
pnpm check                  # lint, build, types and unit/integration tests (no Docker)
pnpm test:db                # 726 database tests; creates and removes its own disposable PostgreSQL containers
pnpm defects --changed=main # defect cases related to what changed since main
```

Tested on Windows 11 and on Ubuntu 24.04 (WSL2) ([Linux run](docs/evidence/linux-testdb-20261217-informe.md)). For a local database with generated credentials, see [`docs/execution/LOCAL_DEVELOPMENT.md`](docs/execution/LOCAL_DEVELOPMENT.md).

## Where to look

| If you want to see | Read |
| --- | --- |
| The specification, condensed | [`docs/architecture/source/`](docs/architecture/source/) (in the public repository, condensed versions; the originals are private) and the [baseline summary](docs/architecture/ARCHITECTURE_BASELINE_SUMMARY.md) |
| How tests are written and when each level runs | [`docs/execution/TESTING_PROTOCOLO.md`](docs/execution/TESTING_PROTOCOLO.md), [`QUALITY_AND_ACCEPTANCE.md`](docs/governance/QUALITY_AND_ACCEPTANCE.md) |
| Defect cases | [`defects/`](defects/) |
| Decisions and their reasons | [`DECISION_LOG.md`](docs/decisions/DECISION_LOG.md), [`adr/`](docs/decisions/adr/) |
| The Phase 1 closing, with an independent audit | [final report](docs/evidence/F1-20261214-informe-final.md) |
| How the AI agents were governed | [`CLAUDE.md`](CLAUDE.md), [`AUTONOMY_PROTOCOL.md`](docs/governance/AUTONOMY_PROTOCOL.md), [`GIT_WORKFLOW.md`](docs/governance/GIT_WORKFLOW.md) |
| The roadmap that was planned and then frozen | [`PRODUCT_BUILD_ROADMAP.md`](docs/roadmap/PRODUCT_BUILD_ROADMAP.md) |

## What it is not

- It is not deployed and has no user interface.
- It holds no real data and no real credentials.
- Accepted risks are listed in the [final report](docs/evidence/F1-20261214-informe-final.md) §6.
- Performance targets in the specification are targets, not measurements.
