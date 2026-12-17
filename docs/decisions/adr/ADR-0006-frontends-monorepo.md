# ADR-0006 — Frontends y monorepo

- Estado: APPROVED solo en «Decisión aprobada»; PROPOSED en «Detalles propuestos»
- Fecha: 2026-12-12
- Contexto y fuentes: ENT-008, ENT-009 §11 y §13.2; [recomendación de stack](../../evidence/F0-stack-20261212-recommendation.md)

## Decisión aprobada

- D-KIT-011: React Router 8.
- D-KIT-014: monorepo pnpm con raíz en `c:\saas-comercios`.
- P-020, aprobada el 2026-12-12: estructura siguiente y comprobación automática de límites. Cada carpeta se crea cuando hay algo que poner en ella.
  - `apps/`: api, worker, panel, storefront.
  - `packages/`: domain, application, contracts, db, adapters, ui.
  - `db/`, `infra/` y `tests/`.

Las importaciones permitidas están en `tests/boundaries.test.ts`.

## Detalles propuestos

**Estado: PROPOSED.** No son decisiones; requieren aprobación expresa.

- P-012: panel como SPA y catálogo con render en servidor.
## Alternativas consideradas

- Next.js: más capacidades de las necesarias.
- Repositorios separados: añaden versionado de contratos sin beneficio actual.

## Consecuencias positivas

Contratos, backend y frontends cambian juntos y se revisan en un solo PR.

## Costos y riesgos

- Los límites entre paquetes requieren control automático.
- Los ENT deben excluirse de la conversión de finales de línea antes del primer commit.

## Impacto en seguridad, tenancy y privacidad

La interfaz no es frontera de seguridad (ENT-008 §14).

## Aprobación requerida

P-012.
