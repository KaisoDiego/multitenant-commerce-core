# ADR-0005 — Tareas asíncronas y outbox

- Estado: APPROVED solo en «Decisión aprobada»; PROPOSED en «Detalles propuestos»
- Fecha: 2026-12-12
- Contexto y fuentes: ENT-004 §10, ENT-006 D80 y D81, ENT-009 §9; [recomendación de stack](../../evidence/F0-stack-20261212-recommendation.md)

## Decisión aprobada

D-KIT-013: pg-boss.

## Detalles propuestos

**Estado: PROPOSED.** No son decisiones; requieren aprobación expresa.

P-013, forma de uso:

- Encolar dentro de la misma transacción que el cambio de dominio.
- Guardar en la cola solo identificadores; el worker revalida el tenant.
- Mantener los eventos de negocio en las tablas propias de ENT-005.
- No añadir Redis ni un broker.

## Alternativas consideradas

- Graphile Worker: alternativa directa y también válida.
- Broker externo: sin necesidad demostrada; ENT-009 no lo exige.

## Consecuencias positivas

Un servicio menos que operar y atomicidad con PostgreSQL.

## Costos y riesgos

- La cola comparte recursos con la base.
- El encolado transaccional con Kysely pasó las [pruebas técnicas](../../evidence/F1-riesgos-20261212-pruebas-tecnicas.md). Si se omite la opción `db`, la tarea queda fuera de la transacción sin ningún aviso.

## Impacto en seguridad, tenancy y privacidad

Las tablas de la cola no tienen RLS por tenant; por eso P-013 evita guardar datos comerciales en ellas.

## Aprobación requerida

P-013.
