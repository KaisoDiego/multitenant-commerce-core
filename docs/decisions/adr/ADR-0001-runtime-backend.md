# ADR-0001 — Runtime y backend

- Estado: APPROVED solo en «Decisión aprobada»; PROPOSED en «Detalles propuestos»
- Fecha: 2026-12-12
- Contexto y fuentes: ENT-006 §2, ENT-009 §2 y §17; [recomendación de stack](../../evidence/F0-stack-20261212-recommendation.md)

## Decisión aprobada

- D-KIT-009: Node 26, TypeScript, Fastify y Zod.
- D-KIT-024: Vitest. P-026: `oxlint` para el lint.
- P-020: una prueba impide que el dominio importe Fastify, Kysely o proveedores.

## Detalles propuestos

**Estado: PROPOSED.** No son decisiones; requieren aprobación expresa.

- P-023: generar OpenAPI desde los contratos Zod.

## Alternativas consideradas

- NestJS: más estructura y más ceremonia.
- FastAPI (Python): viable; separa el lenguaje del backend y el de los frontends.

## Consecuencias positivas

Un lenguaje para backend, worker y frontends. Contratos validados en tiempo de ejecución.

## Costos y riesgos

- TypeScript 7 funcionó con build, pruebas y `oxlint`; `typescript-eslint` 8.75.0 no lo admite, por eso se usa `oxlint`. Ver [pruebas técnicas](../../evidence/F1-riesgos-20261212-pruebas-tecnicas.md).
- Node 26.15.0 se usa en versión portable; el Node 22 del equipo no cambió.

## Impacto en seguridad, tenancy y privacidad

Los contratos estrictos rechazan entradas no previstas. No sustituyen la autorización en backend.

## Aprobación requerida

P-023.
