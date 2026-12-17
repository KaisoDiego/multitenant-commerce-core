# Auditoría previa a la Fase 2

**Fecha:** 2026-12-17. **Alcance:** qué construyó la Fase 1 y cómo, si el plan original bastaba y qué falta antes de la Fase 2.
**Método:** lectura de fuentes, decisiones, evidencia y código, sin ejecutar pruebas ni modificar archivos. La hizo un subagente de solo lectura (Opus); el agente principal comprobó las afirmaciones que se usan aquí.

## Veredicto

[INFERENCE] La Fase 1 está sólida en aislamiento, autorización e integridad, y no deja deuda importante en el código. Lo planificado está hecho (informe final §3 y §4, condiciones de salida y criterios B9 en `PASS`). Lo que falta es preparar la Fase 2: sobre todo decisiones y un diseño del acceso público y anónimo. `PHASE_2_PLAN.md` no tiene todavía la secuencia de bloques con riesgos, criterios y revisión humana que tuvo la Fase 1.

## ¿Bastaba el plan original?

[INFERENCE] Para el núcleo, sí. No previó el coste de la verificación:
- el reloj de Docker que retrocede (R-RELOJ; A-08, A-09, B5-13);
- el pool que devolvía conexiones cortadas, un defecto real del producto (D-KIT-078);
- ninguna regla general de «idempotencia frente a revocación» (A-02, A-04, A-05, A-07);
- unas 20 decisiones y tres reverificaciones de la auditoría, y unas 40 de optimización de las pruebas.

## Hallazgos y qué se hizo

| Prioridad | Hallazgo | Evidencia | Estado |
| --- | --- | --- | --- |
| MUST | O-004, P-016 a P-018, acceso público y anónimo, P-012, P-006 y CI, autorización de la Fase 2 | `DECISION_LOG.md` (P-005 a P-023, O-004); `db/admin/roles.sql` sin rol público; sin `.github/workflows/` | Preparadas en [F2-DECISIONES-PREVIAS.md](../execution/F2-DECISIONES-PREVIAS.md); pendientes del usuario |
| SHOULD | `accessTo`, `etag`/`expectedVersion` e `idempotencyKey` repetidos en las rutas de la API | `apps/api/src/{catalog,inventory,tenant}-routes.ts` | Rama propia, con revisión humana: toca el camino de acceso |
| SHOULD | Documentos desactualizados | `STATUS.md`, `PHASE_1_PLAN.md`, `REQUIREMENT_TRACEABILITY.md`, `TASKS.md` (KIT-08), `CLAUDE.md`, `AGENTS.md` | Corregidos (`CLAUDE.md` y `AGENTS.md` en D-KIT-106; el resto en esta rama) |
| SHOULD | `pnpm test:db` nunca se ejecutó en Linux | Informe final §7 | Hecho en Ubuntu WSL: 726/726 ([informe](linux-testdb-20261217-informe.md)) |
| SHOULD | Sin línea base de latencia frente a ENT-007 (≤ 1.000 ms) | Informe final §7 | Pendiente: necesita una base desechable y la API en marcha. Propuesto para el bloque B0 |
| SHOULD | pg-boss y outbox sin integrar | `apps/worker/src/main.ts`; P-013 | Decisión 2 de F2-DECISIONES-PREVIAS |
| SHOULD | `guard-functions.sql` (1.764 líneas, un solo sello) crecerá con pedidos y reservas | `db/admin/guard-functions.sql`; `defects/model.ts` (casos anclados a texto) | Pendiente: plan de partición en el diseño B0. Toca `guard`: alto impacto |
| SHOULD | Sin datos semilla de demostración | — | Pendiente: con el catálogo público |
| COULD | Retirar `spikes/f1-riesgos/` | 19 archivos, excluidos de lint y workspace | No se retira: la evidencia de la Fase 1 cita sus archivos |
| COULD | Ramas locales ya integradas (15 el 2026-12-17) | `git branch --merged main` | Borradas en local |
| COULD | `DECISION_LOG.md` y `WORKLOG.md` grandes | 60 KB y 62 KB | No se archivan: `CLAUDE.md` ya no obliga a leerlos completos (D-KIT-106) |
| COULD | Métricas de latencia (P-002); R02(b) | Informe final §6 | Antes de la Fase 5 / de producción |

## Riesgos aceptados que siguen abiertos

Riesgo 1 (SQL arbitrario con `saas_app`), R02(a) y R02(b), R04 (sobreventa en la compra: se prueba en la Fase 2), A-06, R-OTP, R-RELOJ y R-D125/O-001 (revisión al cierre de cada fase). Sin cambios.
