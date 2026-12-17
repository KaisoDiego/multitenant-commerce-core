# ADR-0003 — Aislamiento y roles de base de datos

- Estado: APPROVED
- Fecha: 2026-12-12
- Contexto y fuentes: ENT-001 D05, §5 y MT-01 a MT-07; ENT-009 §3.3; [recomendación de stack](../../evidence/F0-stack-20261212-recommendation.md)

## Decisión aprobada

P-019, aprobada por el usuario el 2026-12-12. Concreta cómo cumplir ENT-001.

Siguen vigentes los requisitos de ENT-001: PostgreSQL compartido, `tenant_id`, RLS, claves compuestas, rol de aplicación sin bypass y contexto por transacción.

- Roles separados para migraciones y para la aplicación; este último no es propietario de tablas.
- `FORCE ROW LEVEL SECURITY` en las tablas comerciales.
- Contexto fijado con `set_config(..., true)`, que termina con la transacción.
- Sin contexto, ninguna fila es visible.
- Slug, membresías e integración se consultan antes de conocer el tenant mediante funciones SQL mínimas y auditadas.

Evidencia preliminar: [pruebas técnicas](../../evidence/F1-riesgos-20261212-pruebas-tecnicas.md). No sustituye la auditoría de aislamiento de Fase 1.

## Detalles propuestos

Ninguno. El [diseño F1-B4](../../architecture/F1-B4-DISENO-ROLES-RLS.md) concreta esta decisión. Sus decisiones F1-B4-D1 a D5, D8 y D11 a D13 están aprobadas; la implementación no está autorizada.

## Alternativas consideradas

- Filtrar solo en la aplicación: incumple ENT-001.
- Una base por tenant: excluida del MVP por ENT-001.

## Consecuencias positivas

Un error de aplicación no basta para cruzar comercios.

## Costos y riesgos

- Las funciones previas al contexto son superficie sensible.
- RLS mal configurado puede fallar sin aviso; exige pruebas negativas con el rol real.
- RLS no mitiga el SQL arbitrario ejecutado con `saas_app`. Es un riesgo residual alto, aceptado para el MVP (F1-B4-D1) con las nueve condiciones del [diseño F1-B4](../../architecture/F1-B4-DISENO-ROLES-RLS.md), §9.2. Revisión obligatoria antes de producción.

## Impacto en seguridad, tenancy y privacidad

Control principal frente a R01.

## Aprobación requerida

Revisión humana del diseño y las pruebas del bloque 4 antes de integrarlos.
