# Bitácora de ejecución

## 2026-12-11 — Preparación del kit

- [DOC] Incorporados los nueve documentos originales de Fase 0 desde `Entregables-Saas.zip` sin reescritura.
- [DOC] Preparado contexto, baseline operativa, roadmap oficial de cinco fases, gobernanza, reglas Claude Code, prompts y archivos de continuidad.
- [DOC] Se registra que el usuario confirmó aprobación posterior de ENT-008 y ENT-009, aunque los metadatos impresos de los originales conservan su estado histórico.
- [INFERENCE] El entorno de desarrollo real todavía debe auditarse; no asumir que está vacío.
- [NEXT] Ejecutar auditoría inicial en Plan Mode y read-only.

## 2026-12-12 — Auditoría, recomendación y baseline

- [DOC] Auditoría de solo lectura entregada: [evidencia](../evidence/F0-audit-20261212-initial-read-only.md).
- [DOC] Recomendación de stack entregada: [evidencia](../evidence/F0-stack-20261212-recommendation.md).
- [DOC] El usuario aprobó el baseline y decisiones de producto: D-KIT-005 y D-KIT-009 a D-KIT-021.
- [DOC] El usuario aclaró que las configuraciones específicas de Better Auth no están aprobadas; constan como P-008 a P-011.
- [DOC] Creados diez ADR en `docs/decisions/adr/`. Alineados roadmap, planes, trazabilidad y precedencia.
- [DOC] Los cambios se prepararon y validaron en una copia externa antes de publicarse. Los ENT y los prompts no se modificaron.
- [PROPOSAL] Plan de fundaciones en [PHASE_1_PLAN.md](../roadmap/PHASE_1_PLAN.md).
- [BLOCKER] Implementación bloqueada hasta el mandato macro (D-KIT-006).
- [NEXT] Decisión del usuario sobre las propuestas y el mandato macro.

## 2026-12-12 — Autorización de los bloques 1 y 2

- [DOC] Publicación documental verificada (9 de 9) y aceptada por el usuario.
- [DOC] Aprobadas P-007 a P-011 y P-025. P-019 queda `PENDING` y P-024 `REFORMULATE`. D-KIT-006 sigue `PENDING`.
- [DOC] D-KIT-022 registra la autorización limitada a los bloques 1 y 2.
- [CODE] P-024 replanteada tras leer el migrador de Kysely 0.29.9. Queda a la espera de aprobación.

## 2026-12-12 — Bloques 1 y 2 de Fase 1

- [CODE] Git local iniciado en `main`, sin remotos. Primer commit: `44591e8e9fb5baf173d247636389c7469010a090`.
- [TEST-RESULT] Los nueve ENT y los seis prompts conservan sus SHA-256, también en un clon nuevo con `core.autocrlf=true`.
- [CODE] Pruebas desechables en `spikes/f1-riesgos/`, rama `test/f1-riesgos-tecnicos`.
- [TEST-RESULT] Pruebas 1, 2 y 4: pasan. Prueba 3: parcial por O-007. Detalle en la [evidencia](../evidence/F1-riesgos-20261212-pruebas-tecnicas.md).
- [DOC] Añadidos P-026, O-007 y O-008. P-019 sigue `PENDING`, P-024 `REFORMULATE` y D-KIT-006 `PENDING`.
- [NEXT] Detenido a la espera de autorización para el bloque 3.

## 2026-12-12 — Bloque 3 de Fase 1

- [DOC] Pruebas técnicas integradas en `main` (`a717bd8`). Autorizado el bloque 3 (D-KIT-023). Aprobadas P-020, P-026 y Vitest (D-KIT-024).
- [CODE] Esqueleto del monorepo: `7badf90` y `f82ccc9`.
- [TEST-RESULT] `pnpm check` pasa desde una copia limpia en Windows y en Linux. Detalle en la [evidencia](../evidence/F1-b3-20261212-esqueleto.md).
- [NEXT] Detenido a la espera de P-019, P-024 y la autorización del bloque 4.

## 2026-12-12 — Aprobación de P-019 y P-024

- [DOC] El usuario aprobó P-019 y P-024, y autorizó integrar el bloque 3 en `main`.
- [NEXT] Falta la autorización expresa del bloque 4 (roles, migraciones y RLS).

## 2026-12-12 — Bloque 4, paso 1: diseño

- [DOC] El usuario autorizó solo el paso 1: diseño de roles, privilegios, RLS y funciones previas al comercio.
- [PROPOSAL] Entregado el [diseño](../architecture/F1-B4-DISENO-ROLES-RLS.md), en la rama `docs/f1-b4-diseno-rls`. Sin cambios en código, dependencias, esquema ni configuración, y sin pruebas ejecutadas.
- [CODE] Leídos, sin ejecutar, Kysely 0.29.9 (descarta la conexión si falla el `ROLLBACK`) y pg-boss 12.41.0 (qué opciones crean tablas en ejecución).
- [NEXT] Detenido a la espera de revisión y de las decisiones 1 a 5 del diseño.

## 2026-12-12 — Bloque 4, paso 1: revisión 2 del diseño

- [DOC] El usuario revisó el diseño y pidió corregir H1 a H5 y diez observaciones. Solo documentación.
- [PROPOSAL] Corregido el [diseño](../architecture/F1-B4-DISENO-ROLES-RLS.md); cambios y trazabilidad en su §13. Sigue `PROPOSED`. Criterios B4-01 a B4-26 en `PENDING`, ninguno ejecutado.
- [DOC] P-013 y P-015 siguen `PROPOSED`. Sin cambios en ADR ni en el registro de decisiones.
- [NEXT] Detenido a la espera de las decisiones 1 a 5 y 11 a 13. Los pasos 2 a 5 siguen sin autorizar.

## 2026-12-12 — Bloque 4, paso 1: revisiones 3 a 5 del diseño

- [PROPOSAL] Revisiones 3 (`bd2b03e`) y 4 (`a381a2c`): tareas vinculadas a trabajos autorizados y migraciones de datos. Detalle en la §13 del [diseño](../architecture/F1-B4-DISENO-ROLES-RLS.md).
- [DOC] Revisión 5: registradas F1-B4-D1 a D5 y D11 a D13, aprobadas expresamente por el usuario en la conversación. Aclarados B4-25 y B4-37.
- [DOC] El usuario aceptó la revisión 5 como base y aprobó F1-B4-D8: un comercio suspendido no puede establecer contexto. Siguen diferidas D6, D7, D9, D10 y D14.
- [DOC] Riesgo 1: registradas las nueve condiciones de aceptación indicadas por el usuario. El alcance de F1-B4-D1 no cambia.
- [DOC] Solo documentación. Los 37 criterios siguen en `PENDING`; ninguna prueba ejecutada.
- [DOC] El usuario dio por revisados los ajustes de cierre y autorizó integrar el diseño en `main`.
- [NEXT] Detenido a la espera de la autorización de los pasos 2 a 5.

## 2026-12-12 — Bloque 4, pasos 2 a 5: implementación

- [DOC] El usuario autorizó los pasos 2 a 5 (D-KIT-025), sin integrar en `main`.
- [CODE] Rama `feat/f1-b4-roles-rls`: roles, migración `0001`, funciones de entrada, comando de migraciones, base local y módulo de contexto.
- [TEST-RESULT] Los criterios del bloque 4 pasan en local contra PostgreSQL 18. Detalle y límites en la [evidencia](../evidence/F1-b4-20261212-aislamiento.md).
- [TEST-RESULT] Confirmado el riesgo 19: con `FORCE`, PostgreSQL acepta una clave foránea sobre filas inválidas.
- [DOC] Diseño actualizado a la revisión 6, con las elecciones nuevas señaladas para revisión.
- [NEXT] Detenido a la espera de la revisión del usuario.

## 2026-12-12 — Integración del bloque 4

- [DOC] El usuario autorizó integrar el bloque 4 en `main` (D-KIT-026).
- [NEXT] Detenido a la espera de O-007, O-008 y la autorización del bloque 5.

## 2026-12-12 — Bloque 5: diseño

- [DOC] El usuario aprobó O-007, O-008 y F1-B4-D6, y autorizó el bloque 5 (D-KIT-027).
- [CODE] Leído, sin ejecutar, Better Auth 1.7.30: segundo factor, sesiones, límites de intentos y claves.
- [PROPOSAL] Entregado el [diseño](../architecture/F1-B5-DISENO-AUTENTICACION.md), revisión 1. Sin código ni pruebas.
- [NEXT] Detenido a la espera de la revisión y de seis decisiones.

## 2026-12-12 — Bloque 5: implementación

- [DOC] El usuario aprobó el diseño y sus seis decisiones (D-KIT-028).
- [CODE] Rama `feat/f1-b5-autenticacion`: esquema `auth`, migraciones por tramos, `packages/auth`, rutas de la API y comando de cuentas.
- [TEST-RESULT] Los 20 criterios pasan en local. Detalle, hallazgos y límites en la [evidencia](../evidence/F1-b5-20261212-autenticacion.md).
- [TEST-RESULT] Una prueba no detectaba el defecto que decía cubrir; corregida.
- [CODE] Corregido: una dependencia escribía errores completos en la consola, con posibles datos personales.
- [DOC] Diseño actualizado a la revisión 2, con las elecciones nuevas en §12 para revisión.
- [NEXT] Detenido a la espera de la revisión del usuario. Sin integrar en `main`.

## 2026-12-12 — Integración del bloque 5

- [DOC] El usuario aprobó las elecciones de §12 y autorizó integrar el bloque 5 en `main` (D-KIT-029).
- [NEXT] Detenido a la espera de la autorización del bloque 6.

## 2026-12-12 — Bloque 6: diseño

- [DOC] El usuario autorizó el diseño del bloque 6 y aprobó F1-B4-D7 y D14 (D-KIT-030).
- [CODE] Omisión detectada: la suspensión global de usuarios, prevista para el bloque 5, no existe. Se incluye en este diseño.
- [PROPOSAL] Entregado el [diseño](../architecture/F1-B6-DISENO-PERMISOS-PLATAFORMA.md), revisión 1. Sin código ni pruebas.
- [NEXT] Detenido a la espera de la revisión y de nueve decisiones.

## 2026-12-12 — Bloque 6: revisión 2 y autorización de 6A

- [DOC] Diseño corregido a la revisión 2 tras los hallazgos B6-H1 a B6-H5 del usuario.
- [DOC] Revisión de aceptación: `GO_WITH_CONDITIONS`. La hizo el mismo agente que escribió el diseño: no es independiente.
- [DOC] El usuario aprobó nueve decisiones, en el alcance de 6A, y autorizó 6A con C1 a C5 (D-KIT-031).

## 2026-12-12 — Bloque 6A: implementación

- [CODE] Rama `feat/f1-b6a-permisos`: funciones de `guard`, auditoría encadenada, matriz de permisos, miembros, invitaciones, identidad confirmada y suspensión de usuarios.
- [TEST-RESULT] Los criterios de 6A y las condiciones C1 a C5 pasan en local. Detalle, hallazgos y límites en la [evidencia](../evidence/F1-b6a-20261212-miembros-auditoria.md).
- [CODE] Corregido: si la conexión se perdía justo al confirmar, el error llegaba cambiado y el cambio no se repetía.
- [DOC] Elecciones nuevas en §14 del diseño, para revisión.
- [DOC] El usuario aprobó las elecciones de §14 y autorizó integrar 6A en `main` (D-KIT-032).
- [NEXT] Detenido a la espera de las decisiones y la autorización de 6B.

## 2026-12-12 — Bloque 6B: implementación

- [DOC] El usuario autorizó 6B, aprobó sus decisiones y los ajustes A1 a A3 (D-KIT-033).
- [CODE] Rama `feat/f1-b6b-plataforma`: proceso `apps/platform`, comercios, administradores, suspensión y soporte con registro previo. Lo común con la API pasó a `packages/http`.
- [TEST-RESULT] Los 15 criterios del mandato pasan en local: 520 pruebas contra PostgreSQL; en una de tres pasadas falló una de 6A por un salto del reloj del contenedor. 104 defectos detectados. Detalle y límites en la [evidencia](../evidence/F1-b6b-20261212-plataforma-soporte.md).
- [DOC] Regla de pruebas por momento, desde el bloque siguiente (D-KIT-034).
- [DOC] Elecciones nuevas en §15 del diseño, para revisión.
- [DOC] El usuario aprobó las elecciones de §15 y autorizó integrar 6B en `main` (D-KIT-035).
- [NEXT] Detenido a la espera de la autorización del bloque siguiente.

## 2026-12-12 — Bloque 7: diseño

- [DOC] El usuario autorizó solo el diseño del bloque 7 (D-KIT-036).
- [DOC] [Diseño](../architecture/F1-B7-DISENO-CATALOGO.md), revisión 1: tablas con claves compuestas, modalidad de venta asegurada por la base, SKU en una tabla propia, escrituras solo por `guard`, rutas, auditoría, 18 criterios y pruebas según D-KIT-034.
- [DOC] Once decisiones en §10. La 11 propone revisión humana antes de integrar, aunque el plan diga «No», porque el bloque añade políticas RLS.
- [NEXT] Detenido a la espera de la revisión del usuario. Sin implementar.

## 2026-12-13 — Bloque 7: diseño, revisión 2

- [DOC] El usuario revisó el diseño y pidió corregir los hallazgos H1 a H5 y las aclaraciones A a F, solo en documentación.
- [DOC] Revisión 2: modalidad inmutable en PostgreSQL (permisos por columna y disparador); decimales del precio comprobados por foráneas y `CHECK`; migración de moneda que se revierte sin tocar datos; `catalog_skus` completa; nombres normalizados con índices únicos; orden de bloqueos por operación; alcance real del identificador de operación; visibilidad del comercio con versión y auditoría; auditoría sin valores comerciales; criterios B7-01 a B7-34.
- [DOC] Ninguna de las once decisiones está aprobada. La 7 amplía lo que cambia de los bloques 4 y 6 (`tenants`, `create_tenant` y dos pruebas). La excepción de la 9 queda explícitamente pendiente.
- [NEXT] Detenido a la espera de la revisión del usuario. Sin implementar.

## 2026-12-13 — Bloque 7: decisiones aprobadas

- [DOC] El usuario aprobó las once decisiones del diseño del bloque 7 (D-KIT-037).
- [NEXT] Detenido a la espera de la autorización de la implementación.

## 2026-12-13 — Bloque 7: implementación

- [DOC] El usuario autorizó la implementación del bloque 7 (D-KIT-038). Rama `feat/f1-b7-catalogo`.
- [CODE] Rama `feat/f1-b7-catalogo`, commits `cbff87c` (base de datos), `ffb5a4c` (API), `6a445de` y `390800a` (pruebas): tablas del catálogo con RLS forzada, once funciones de `guard`, rutas del panel y visibilidad del comercio.
- [TEST-RESULT] Tres pasadas de `pnpm test:db` sobre `390800a`: 579 de 579 en cada una. Una primera ronda sobre `6a445de` falló en 3 pruebas de `db/test/auth-schema`, que esperaban la lista anterior de migraciones; no la había incluido entre las afectadas. `pnpm check` en Linux limpio: 93 de 93. Defectos: 35 de 35, tras corregir uno mal planteado y añadir una prueba de `guard` que faltaba. Detalle en la [evidencia](../evidence/F1-b7-20261213-catalogo.md).
- [DOC] Base local actualizada a `0006` y `0007` sin problemas.
- [DOC] Elecciones de implementación en §14 del diseño, para revisión. La primera corrige §3.4 A: la foránea de moneda va por el procedimiento de migración de datos.
- [NEXT] Detenido para la revisión humana del código y de §14. Sin integrar en `main`, sin push y sin empezar el bloque 8.

## 2026-12-13 — Bloque 7: elecciones aprobadas

- [DOC] El usuario aprobó las elecciones de §14 del diseño del bloque 7 (D-KIT-039).
- [NEXT] Detenido a la espera de la decisión sobre la integración en `main`. Sin push y sin empezar el bloque 8.

## 2026-12-13 — Bloque 7: integración

- [DOC] El usuario autorizó integrar el bloque 7 en `main` (D-KIT-040).
- [CODE] Merge local de `feat/f1-b7-catalogo` en `main`, sin push.
- [NEXT] Detenido a la espera de la autorización del bloque siguiente.

## 2026-12-13 — Bloque 8: diseño

- [DOC] El usuario autorizó el diseño del bloque 8 (D-KIT-041). Rama `docs/f1-b8-diseno`.
- [DOC] [Diseño](../architecture/F1-B8-DISENO-INVENTARIO.md), revisión 1: inventario por elemento vendible en dos modalidades, movimientos inalterables, ajustes con clave de idempotencia, reconciliación de solo lectura y relleno de los elementos existentes.
- [PROPOSAL] Once decisiones, sin aprobar. La 1 deja las reservas para Fase 2, con los pedidos. La 3, la 4 y la 8 cambian código de los bloques 4 y 7.
- [CODE] Consulta de solo lectura a la base local: 0 productos y 0 variantes.
- [NEXT] Detenido para la revisión del usuario. Sin implementar, sin push.

## 2026-12-13 — Bloque 8: diseño, revisión 2

- [DOC] El usuario autorizó solo la corrección documental de los hallazgos 1 a 8 del diseño del bloque 8, sin commit.
- [DOC] [Diseño](../architecture/F1-B8-DISENO-INVENTARIO.md), revisión 2, `PROPOSED`: trazabilidad obligatoria con disparadores; forma de cada tipo de movimiento; escala con foráneas diferibles en lugar de `ON UPDATE CASCADE`; DB-04 cerrada frente a reasignación y borrado; contrato de `@insert`; bloqueos efectivos; algoritmo de reconciliación.
- [DOC] Comportamiento de PostgreSQL 18 citado de su documentación oficial (§3.0). Lo no documentado queda marcado para probar: la propagación en cascada con `FORCE`, la comprobación `NO ACTION` del lado referenciado con `FORCE`, la tupla que ve un disparador diferido y el bloqueo implícito de las foráneas.
- [PROPOSAL] Decisiones 12 (disponibilidad como movimiento no físico) y 13 (trazabilidad en PostgreSQL), nuevas. La 4 cambia de recomendación y señala una incompatibilidad con el bloque 7: cambiar la escala tomaría `FOR UPDATE`.
- [NEXT] Detenido para la revisión humana de la revisión 2. Sin commit, sin implementar.

## 2026-12-13 — Bloque 8: diseño, revisión 3

- [DOC] El usuario autorizó solo la corrección final C1 a C4 del diseño del bloque 8, sin commit.
- [CODE] `update_product` y `update_variant` bloquean con `FOR NO KEY UPDATE` y asignan siempre la escala. Ninguna opción con foránea de escala es compatible con todo lo aprobado del bloque 7.
- [PROPOSAL] Decisión 4: la recomendación pasa de A a C (escala fija), con la decisión 14 nueva, que delimita la modificación del bloque 7. Decisión 12 reformulada: tabla propia para la disponibilidad simple. Decisión 8 limitada al relleno del inventario.
- [DOC] B8-05, B8-06, B8-19 y B8-31 reescritos para demostrar cada garantía; las comprobaciones empíricas van marcadas. R04 sigue abierto hasta Fase 2.
- [NEXT] Detenido para la revisión humana de la revisión 3. Sin commit, sin implementar.

## 2026-12-13 — Bloque 8: decisiones aprobadas

- [DOC] El usuario aprobó las catorce decisiones del diseño del bloque 8 (D-KIT-042), tal como se recomiendan: opción C en la 4 y la 14, tabla propia en la 12 y `@insert` limitado al inventario en la 8.
- [NEXT] Detenido a la espera de la autorización de la implementación. Sin push.

## 2026-12-13 — Bloque 8: implementación

- [DOC] El usuario autorizó la implementación del bloque 8 (D-KIT-043), en local y con datos de prueba, sin integrar en `main`.
- [CODE] Commits `d90394a` (paso `@insert` del migrador), `3e3ee85` (migraciones `0008` a `0010`, funciones de `guard`, reconciliación y pruebas de la base) y `0ba7adf` (`packages/db`, contratos, rutas y pruebas de la API y de concurrencia).
- [TEST-RESULT] `pnpm test:db`: tres pasadas sobre `0ba7adf`, 637 de 637 en cada una. `pnpm check`: Windows 90 pasan y 3 omitidas en los tres commits; Linux limpio 93 de 93.
- [TEST-RESULT] 51 defectos introducidos a propósito: 42 detectados a la primera; 49 tras corregir el ejecutor y un defecto y añadir dos pruebas; 2 equivalentes.
- [TEST-RESULT] Base local actualizada a `0010`; `pnpm db:check` sin problemas; reconciliación sin diferencias.
- [DOC] §14 del diseño: quince elecciones de implementación, sin aprobar. [Evidencia](../evidence/F1-b8-20261213-inventario.md).
- [NEXT] Detenido para la revisión humana (decisión 11) y la aprobación de §14. Sin merge ni push.

## 2026-12-13 — Bloque 8: corrección del hallazgo 12

- [DOC] El usuario encargó la corrección focalizada de la exclusión entre tablas bajo RLS y la documentación de los dos defectos no detectados (D-KIT-044).
- [TEST-RESULT] Una sonda con `INSERT` en una tabla de registros y sin política en la otra insertó una versión ya registrada en la otra tabla, y D4 la aceptó. Ningún rol real tenía esa combinación: solo `saas_guard`, que ve todo, puede insertar registros.
- [CODE] `9a5b08a`: `0011_inventory_record_visibility.sql`. D3 y D4 fallan cerrados con un rol que no sea `saas_guard`, superusuario ni `BYPASSRLS`. Pruebas de la sonda en ambos sentidos, D3 aislado, contextos, confirmación real y matriz de permisos.
- [TEST-RESULT] El defecto 20, que había dado por equivalente, no lo era: caso añadido y detectado. El 21 es equivalente porque D4 lo cubre (defectos 53 y 54). `pnpm check` en Windows: 90 pasan y 3 omitidas. Una pasada completa de `pnpm test:db`: 639 de 639. Base local en `0011`.
- [NEXT] Detenido para una nueva revisión humana. Sin merge ni push.

## 2026-12-13 — Bloque 8: elecciones aprobadas

- [DOC] El usuario aprobó las quince elecciones de §14 del diseño del bloque 8 (D-KIT-045), con la 12 en su versión corregida.
- [NEXT] Detenido a la espera de la revisión humana y de la autorización para integrar. Sin merge ni push.

## 2026-12-13 — Bloque 8: integración

- [DOC] El usuario autorizó integrar el bloque 8 en `main` (D-KIT-046). Fusión local con `--no-ff`, como el bloque 7. Sin push.
- [NEXT] Decisión del usuario sobre el bloque 9.

## 2026-12-13 — Bloque 9: diseño

- [DOC] El usuario autorizó solo el diseño del bloque 9 (D-KIT-047). Rama `docs/f1-b9-diseno`.
- [DOC] [Diseño](../architecture/F1-B9-DISENO-AUDITORIA.md), revisión 1: auditoría de cierre de Fase 1 sobre las nueve condiciones de salida, R01, R02, la parte de R04 sin reservas, los escenarios 4 y 5 de ENT-007 §8 y las nueve condiciones del riesgo 1 del bloque 4.
- [CODE] Los ejecutores de unos 270 defectos de los bloques 4 a 8 solo existen en la carpeta temporal del agente, en Python y bash, y varios ya no se aplican al código actual. El worker no tiene tareas: el aislamiento asíncrono no se puede demostrar en Fase 1.
- [PROPOSAL] Siete decisiones, sin aprobar. La 1: el mismo agente no puede auditarse de forma independiente; se recomienda una auditoría separada más una revisión directa del usuario, sin llamarla independiente. La 4 es O-001, que bloquea el cierre.
- [NEXT] Detenido para la revisión del usuario. Sin ejecutar la auditoría, sin push.

## 2026-12-13 — Bloque 9: revisiones del diseño y decisiones

- [DOC] Revisiones 2 a 4 del [diseño](../architecture/F1-B9-DISENO-AUDITORIA.md), pedidas por el usuario: estados de resultado, clasificación individual de defectos y aplicables no detectables, privilegios efectivos, repetición idempotente tras revocación, contenido mínimo de la decisión formal sobre O-001 y una decisión 8 nueva.
- [DOC] El usuario aprobó las ocho decisiones de §8 (D-KIT-048). La 8 exige comprobar la autorización vigente antes de devolver el resultado de una operación idempotente repetida.
- [INFERENCE] `guard.earlier_result` se consulta antes de `require_role` en 14 llamadas; es probable que la auditoría lo registre como incumplimiento de la decisión 8. Corregirlo sería un cambio de autorización de alto impacto, con revisión humana previa. No se tocó código.
- [NEXT] Autorización del usuario para el primer paso de §10. O-001 sigue abierto. Sin pruebas ejecutadas, sin push.

## 2026-12-13 — Bloque 9: paso 2 (defectos)

- [DOC] El usuario autorizó el paso 2 de §10 (D-KIT-049). Rama `feat/f1-b9-defectos`.
- [CODE] `pnpm defects` en TypeScript (`defects/`), fuera de `pnpm check`. Comprueba anclajes, duplicados y pruebas esperadas, hace una corrida base y restaura y verifica el entorno después de cada caso. `db/test/support/database.ts` aplica `DEFECT_SQL` solo si el ejecutor la define.
- [DOC] 269 casos clasificados: 242 aplicables, 16 pruebas inversas de la batería, 9 duplicados idénticos, 1 equivalente (B8-21) y 1 no detectado (B4-08), registrado como hallazgo. Ningún obsoleto: 16 anclajes se actualizaron a código movido.
- [TEST-RESULT] Corrida completa sobre `5279caf`: 239 de 242 detectados por su prueba esperada y 3 por otra. Revisados esos 3 (`33e1b29`, `dfad6ce`), los tres se detectan con su nueva prueba esperada. `pnpm check`: 90 pasan y 3 omitidas.
- [TEST-RESULT] En una pasada de exploración de la batería falló 1 de 639 pruebas (`functions-install`, «Migración fallida»), sin causa establecida; aislado, pasa 3 de 3.
- [NEXT] Autorización del usuario para el paso 3 de §10. B4-08 sin corregir. Sin integrar ni push.

## 2026-12-13 — Bloque 9: paso 3 (corridas de cierre y paquete)

- [DOC] El usuario autorizó el paso 3 de §10 (D-KIT-050). Rama `docs/f1-b9-cierre`; commit de cierre `ce08f7a`, que no está en `main`.
- [TEST-RESULT] Copia limpia del commit de cierre: `pnpm check` en Windows, 90 pasan y 3 omitidas; en Linux (`node:26.15.0-alpine`, sin el socket de Docker), 93 de 93; tres pasadas de `pnpm test:db`, 639 de 639 cada una; `pnpm defects`, 242 de 242 detectados por su prueba esperada, sin fallos de aislamiento.
- [TEST-RESULT] Base local, desde el árbol principal en `ce08f7a`: `db:local up`, `db:check`, `inventory:reconcile`, `audit:check` y `audit:verify` sin problemas. No es una reconstrucción desde cero.
- [DOC] [Mandato del auditor](F1-B9-MANDATO-AUDITOR.md) y [lista de comprobación](F1-B9-LISTA-COMPROBACION.md). [Evidencia](../evidence/F1-b9-20261213-cierre.md).
- [BLOCKER] Los puntos 1 y 14 de §4 piden rehacer la base local, §5.2 prohíbe al auditor tocarla y `db:local` usa un contenedor fijo. Bloquea solo esa parte; decisión del usuario pendiente.
- [NEXT] Autorización del usuario para el paso 4 de §10. B4-08 y el fallo intermitente siguen abiertos. Sin integrar ni push.
- [DOC] El usuario resolvió el conflicto con la opción (c) (D-KIT-051): auditoría sobre una base PostgreSQL aislada y desechable, sin destruir ni reconstruir `saas-dev-pg18`. Mandato §6 y lista actualizados.
- [BLOCKER] `db/src/local.ts` fija el contenedor, el volumen y el puerto: falta decidir cómo se crea esa base. Sin cambios de código.
- [DOC] El usuario aprobó el mecanismo 1, un nuevo commit de cierre y repetir las corridas (D-KIT-052). Rama `feat/f1-b9-base-aislada`.
- [CODE] `db:local` acepta `LOCAL_DB_NAME` y `LOCAL_DB_PORT`, que van juntas (`db/src/local-target.ts`); sin ellas, sigue `saas-dev-pg18`. Rechaza el contenedor y el puerto de las pruebas y los `.env` de otra base. Commit de cierre `3993a60`, que sustituye a `ce08f7a`. Necesita revisión humana antes de integrarse.
- [TEST-RESULT] Mecanismo probado: base aislada creada y comprobada desde una copia limpia en el puerto 55435, rechazos esperados, `saas-dev-pg18` sin cambios; todo borrado al terminar.
- [TEST-RESULT] Copia limpia de `3993a60`: `pnpm check` en Windows, 106 pasan y 3 omitidas; en Linux, 109 de 109; tres pasadas de `pnpm test:db`, 639 de 639 cada una; `pnpm defects`, 242 de 242, sin fallos de aislamiento. Base local por defecto sin problemas. El fallo intermitente no apareció.
- [DOC] Mandato §3, §5 y §6, fila 1 de la lista y evidencia actualizados.
- [NEXT] Autorización del usuario para el paso 4 de §10. B4-08, el fallo intermitente, la decisión 8 y O-001 siguen abiertos. Sin integrar ni push.

## 2026-12-13 — Bloque 9: paso 4 autorizado

- [DOC] El usuario autorizó el paso 4 de §10 (D-KIT-053). El autor no hace la auditoría: la sesión del auditor es separada y la abre el usuario (mandato §1).
- [TEST-RESULT] Comprobaciones previas del paquete, en Git Bash sobre el árbol principal: `15c15ac` es el último commit que modifica el mandato y la lista; `git diff --stat 3993a60 15c15ac -- . ":(exclude)docs"` sale vacío; el hash de `docs/architecture/source` y `prompts` es `b9e282fe…9e3e`, el esperado. No hay contenedor de pruebas en marcha.
- [NEXT] El usuario abre la sesión del auditor con el paquete `15c15ac`. Ninguna corrida del autor mientras dure. Sin integrar ni push.

## 2026-12-14 — Bloque 9: paso 5 (corrección de hallazgos)

- [DOC] El auditor entregó su [informe](../evidence/F1-audit-20261213-cierre.md) (A-01 bajo, A-02 medio y bloqueante, A-03 bajo). El autor confirmó A-01 y A-02 en el código. El usuario aprobó los puntos 1 a 5 (D-KIT-054). La rama `audit/f1` se trajo sin cambios a `fix/f1-b9-hallazgos`.
- [CODE] A-02: `require_role` antes de devolver una repetición en 14 funciones. A-04, encontrado por el autor: lo mismo en 5 funciones del bloque 6. A-01: migraciones `0012` y `0013`. A-03: `db/test/cut-connection.test.ts`, B4-08 aplicable. Defectos B9-00 a B9-19. Las pruebas del auditor pasan a `pnpm test:audit`.
- [TEST-RESULT] Con el código anterior, 57 de 76 fallan en `retry-authorization.test.ts`; sin `0012`/`0013`, la prueba de foráneas del auditor falla.
- [BLOCKER] Primer cierre sobre `896b9fd`: 4 fallos de 717 en las tres pasadas. Antes del commit solo se habían ejecutado los archivos afectados. 3 eran listas de migraciones; 1, el conflicto entre B6-25 y la decisión 8. El usuario decidió que prevalece la decisión 8 (D-KIT-055).
- [TEST-RESULT] Cierre sobre `4196639`, en una copia limpia: `pnpm check` en Linux 109 de 109 y en Windows 106 + 3 omitidas; `pnpm test:db` 717 de 717 tres veces; `pnpm defects` 263 de 263; `pnpm test:audit` 84 de 84. [Evidencia](../evidence/F1-b9-20261214-correcciones.md).
- [DOC] B4-08 se detecta por tiempo agotado: la causa está establecida y hay una propuesta en la evidencia, §3.
- [CODE] A petición del usuario, `cut-connection.test.ts` reescrita (`ead4e2e`): libera siempre la conexión y observa la marca de destruir. Con el defecto falla en unos 2 s por su aserción. Nuevo commit de cierre `ead4e2e`.
- [TEST-RESULT] Cierre sobre `ead4e2e`, en una copia limpia nueva: `pnpm check` en Linux 109 de 109 y en Windows 106 + 3 omitidas; `pnpm test:db` 717 de 717 tres veces (490, 494 y 501 s); `pnpm defects` 263 de 263, base 470 s, B4-08 en 6 s; `pnpm test:audit` 84 de 84. Registros 11 a 16 de la [evidencia](../evidence/F1-b9-20261214-correcciones.md).
- [NEXT] Reverificación del auditor ([mandato](F1-B9-MANDATO-REVERIFICACION.md)). Decisión del usuario sobre `accept_invitation`. Revisión humana antes de integrar. O-001 y B9-11 abiertos. Sin integrar ni push.

## 2026-12-14 — Bloque 9: reverificación del auditor y su cierre

- [DOC] El auditor entregó su [reverificación](../evidence/F1-audit-20261214-reverificacion.md): A-01 a A-04 cerrados; A-05 (`accept_invitation` repite sin comprobar el estado, bajo, bloquea por §5.4) y A-06 (registros con comercio nulo pueden cruzar cadenas, bajo). El autor confirmó ambos y que su prueba de repeticiones revertía el control. El usuario aprobó los puntos 1 a 5 (D-KIT-056). La rama `audit/f1-p5` se trajo sin cambios (`42c0edc`).
- [CODE] `3b122a1`: A-05 corregido; regresión con los 4 casos y el control; control de repeticiones confirmado y comparado fila a fila; defecto B9-20; la prueba del auditor espera `"false"`.
- [TEST-RESULT] B9-20 detectado en 6 s («expected true to be false»). Antes del commit: `pnpm check` 106 + 3 omitidas, `pnpm test:audit` 169 de 169, `pnpm test:db` 722 de 722.
- [BLOCKER] Cierre sobre `3b122a1`: fallaron `pnpm check` en Windows (tiempo agotado en `tests/processes.test.ts`) y la corrida base de `pnpm defects` (orden invertido en B6-38); lo demás sin fallos. El usuario aprobó diagnosticar y corregir sin repetir a ciegas (D-KIT-057).
- [TEST-RESULT] Diagnóstico: 2 × 20 corridas de `operations.test.ts` con un vigilante del reloj en la máquina virtual de Docker: 27 y 19 retrocesos, de hasta 870 ms; entre las dos operaciones de B6-38, 124 a 168 ms. La inversión no se reprodujo; otra prueba del mismo archivo falló una vez sin mensaje guardado. [INFERENCE] Causa probable: el retroceso del reloj.
- [CODE] `f57183c`: 20 s para las pruebas de procesos. `5c89a52`: las operaciones de cuenta se ordenan por el número de su auditoría «started».
- [TEST-RESULT] Cierre sobre `5c89a52`, copia limpia nueva: Linux 109 de 109; Windows 106 + 3 omitidas; `pnpm test:db` 722 de 722 tres veces; `pnpm defects` 264 de 264 (base 476 s); `pnpm test:audit` 169 de 169. Registros 17 a 24 de la [evidencia](../evidence/F1-b9-20261214-correcciones.md).
- [PROPOSAL] Riesgo residual para B9-11: la reconciliación calcula la antigüedad con `created_at`; con un reloj que retrocede, puede salir hasta casi un segundo menor.
- [NEXT] Reverificación limitada de A-05 ([mandato](F1-B9-MANDATO-REVERIFICACION-A05.md)). Revisión humana antes de integrar. O-001 y B9-11 abiertos. Sin integrar ni push.

## 2026-12-14 — Bloque 9: reverificación de A-05, A-07 y A-08

- [DOC] El auditor entregó la [reverificación de A-05](../evidence/F1-audit-20261214-reverificacion-a05.md): A-05 cerrado; A-07 (el control no ve escrituras en `app.tenants`) y A-08 (pruebas que dependen del reloj de pared), bajos. En su sesión, `pnpm test:db` dio 2 de 3 pasadas limpias y la corrida base de `pnpm defects` falló, con 407 retrocesos del reloj de hasta 1453 ms. El usuario aprobó los puntos 1 a 6 (D-KIT-058). La rama `audit/f1-p5b` se trajo sin cambios (`a886463`).
- [CODE] `66b9006`: la huella incluye `app.tenants`; defecto B9-21. `42cad5b`: `agePending` antes de reconciliar con 0 s; búsquedas por identificador y comparaciones sin orden; márgenes de 3 s, 1 minuto y 1 hora. Solo pruebas.
- [TEST-RESULT] B9-21 detectado en 6 s. Prueba temporal fuera de Git: con la operación 1,5 s en el futuro, `pending_account_operations(0)` no la ve; tras `agePending`, sí. Antes del commit: `pnpm check` 106 + 3 omitidas, `pnpm test:audit` 178 de 178, `pnpm test:db` 722 de 722.
- [TEST-RESULT] Cierre sobre `42cad5b`, copia limpia nueva, con vigilante del reloj: Linux 109 de 109; Windows 106 + 3 omitidas; `pnpm test:db` 722 de 722 tres veces (479, 480 y 483 s); `pnpm defects` 265 de 265 (base 482 s); `pnpm test:audit` 178 de 178. 293 retrocesos del reloj, hasta 2068 ms. Registros 25 a 31.
- [DOC] [Diagnóstico y plan de optimización de las pruebas](TESTING_DIAGNOSTICO_Y_PLAN.md) (`608eba9`), a petición del usuario. Sin implementar.
- [NEXT] Reverificación limitada de A-07 y A-08 ([mandato](F1-B9-MANDATO-REVERIFICACION-A07-A08.md)). Decisiones del usuario sobre B9-11 (incluido el riesgo del reloj), O-001 y la revisión humana antes de integrar. Sin integrar ni push.

## 2026-12-14 — Bloque 9: preparación del cierre mientras trabaja el auditor

- [DOC] O-001: búsqueda de solo lectura del texto de D125–D154 en el repositorio (todas las ramas e historia), los nueve ENT, el paquete original `Entregables-Saas.zip` y los `.md` de Descargas, Documentos y Escritorio. No aparece. El paquete solo trae los nueve ENT, idénticos byte a byte a `docs/architecture/source/`. ENT-001 a ENT-008 enumeran sus decisiones (D01–D124); ENT-009 cita el rango sin enumerarlo. [Búsqueda y borrador de la decisión formal](F1-O001-BORRADOR-DECISION.md), con los seis contenidos de §7; la aceptación del riesgo la deja al usuario.
- [DOC] [Guía de la revisión humana](F1-B9-GUIA-REVISION-HUMANA.md) de lo cambiado desde `3993a60`: 20 funciones `guard` (decisión 8), migraciones 0012 y 0013 (A-01) y `db:local`.
- [TEST-RESULT] Comprobaciones de solo lectura, sin Docker:
  - comparando los candados de `3993a60` y `42cad5b`, cambian exactamente esas 20 funciones;
  - en las 24 funciones que repiten operaciones, la autorización se comprueba antes de devolver el resultado anterior (la 25.ª que busca `p_operation` es el auxiliar `earlier_result`).
- [NEXT] Informe del auditor sobre A-07 y A-08. Decisiones del usuario: O-001 (vía 1 o 2), revisión humana por bloque, B9-11. Sin integrar ni push.

## 2026-12-14 — O-001 cerrado administrativamente

- [DOC] El usuario no pudo recuperar el texto de D125–D154. Confirmó el tratamiento propuesto (vale lo escrito en ENT-009) y aceptó el riesgo para las fases 1 a 5, con revisión al cierre de cada fase y antes de producción: D-KIT-060. Nota añadida al registro de fuentes. B9-09 puede pasar a `PASS` con la salvedad de que el contenido de D125–D154 no se verificó.
- [NEXT] Informe del auditor sobre A-07 y A-08; revisión humana por bloque ([guía](F1-B9-GUIA-REVISION-HUMANA.md)); B9-11, que incluye el riesgo de D-KIT-060. Sin integrar ni push.

## 2026-12-14 — Bloque 9: reverificación de A-07 y A-08 y qué falta para cerrar

- [DOC] Informe del auditor ([reverificación de A-07 y A-08](../evidence/F1-audit-20261214-reverificacion-a07-a08.md)): A-07 cerrado; A-08 abierto por dos dependencias residuales del reloj; A-09 nuevo (tres comprobaciones debilitadas); ningún crítico ni alto. Retroceso del reloj de hasta 4463 ms. Rama `audit/f1-p5c` traída sin cambios (`5b67967`).
- [CODE] `7f2931a`, solo pruebas, a petición del usuario («corrijas lo que es fácil»):
  - el intento se envejece 6 minutos;
  - el límite de 30 s se mide a ±0,5 s, repitiendo la lectura si el reloj salta;
  - el orden de `own_support_grants` y de los movimientos se comprueba contra `created_at` guardado;
  - defectos B9-22 a B9-25, que son los mutantes O1, L28, L32 y O3 del auditor.
- [TEST-RESULT] `pnpm defects --only=B9-22..25`: 4 de 4 detectados por la prueba esperada. B9-22 se detectaba al principio por la aserción equivocada; se corrigió y se repitió. `pnpm lint` y `pnpm typecheck` sin errores. Las pruebas cambiadas pasan solas y en su archivo.
- [DOC] [Qué bloquea y qué no](F1-CIERRE-ANALISIS.md), con el registro de riesgos residuales propuesto para B9-11.
- [NEXT] Decisiones del usuario: A-08/A-09 sin otra reverificación; B9-11; revisión humana. Después, corridas de cierre completas sobre el nuevo commit e informe final. Sin integrar ni push.

## 2026-12-14 — D-KIT-061

- [DOC] El usuario aprobó los puntos 1 a 3 de [qué bloquea y qué no](F1-CIERRE-ANALISIS.md) §4: A-08 y A-09 cerrados sin otra reverificación del auditor; riesgos residuales de §3.1 aceptados con el alcance propuesto (B9-11); revisión humana de los bloques A, B y C aprobada. Registrado como D-KIT-061.
- [NEXT] Corridas de cierre completas sobre `7f2931a`; después, el informe final y la decisión de fase. Sin integrar ni push.

- [DOC] D-KIT-062: si el cierre sobre `7f2931a` falla y la corrección solo toca archivos de prueba, se repite solo lo afectado (10 pasadas de esos archivos, sus casos de defectos, lint y tipos), con el diff como prueba. Aprobada antes de conocer los resultados.

## 2026-12-14 — Bloque 9: corridas de cierre sobre `7f2931a` e informe final

- [TEST-RESULT] Copia limpia nueva de `7f2931a`, de 22:01 a 23:14, con vigilante del reloj:
  - Linux 109 de 109;
  - Windows 106 + 3 omitidas;
  - `pnpm test:db` 722 de 722 tres veces (479, 482 y 476 s);
  - `pnpm defects`: 295 clasificados, 269 de 269 detectados, base 476 s;
  - `pnpm test:audit` 182 de 182;
  - 282 retrocesos del reloj, hasta 1977 ms.

  Registros 32 a 39. No hizo falta D-KIT-062.
- [DOC] Token de sesión de una base destruida, en el mensaje de B5-30, sustituido por `[REDACTADO]` en la evidencia. El autor vio un fragmento en su propia salida al localizarlo; no se guardó.
- [DOC] [Informe final](../evidence/F1-20261214-informe-final.md): los 13 criterios en `PASS`. Trazabilidad actualizada.
- [NEXT] Decisión del usuario sobre `VERIFIED`. Después, la integración en `main`, con su propia autorización (O-006). Sin integrar ni push.

## 2026-12-14 — Fase 1 `VERIFIED`

- [DOC] El usuario declaró la Fase 1 `VERIFIED` (D-KIT-063), sobre `7f2931a`, con el [informe final](../evidence/F1-20261214-informe-final.md). Primer repaso de R-D125: sin cambios.
- [NEXT] Con autorización propia cada uno: integración en `main` (O-006), plan de optimización de pruebas (D-KIT-059), Fase 2. Sin integrar ni push.

## 2026-12-14 — Integración de la Fase 1 en `main`

- [DOC] El usuario autorizó integrar en `main` (D-KIT-064): merge local sin fast-forward de `fix/f1-b9-hallazgos`, como el del bloque 8. Sin remoto ni push; O-006 sigue abierto.
- [NEXT] Revisar con el usuario el plan de optimización de pruebas (D-KIT-059) y autorizar la Fase 2.

## 2026-12-14 — Remoto en GitHub

- [DOC] El usuario autorizó crear el remoto (D-KIT-065): repositorio privado `KaisoDiego/saas-comercios`; primera subida de `main` y de las ramas de trabajo; protección de `main` como norma de trabajo, porque sin GitHub Pro no se aplica en repositorios privados. O-006 cerrado.
- [TEST-RESULT] Antes de subir, revisión de toda la historia (138 commits): ningún archivo `.env`, `.checkpoints` ni claves; las únicas URL con contraseña son datos inventados de las pruebas.
- [NEXT] Integrar este registro en `main` por PR, con tu autorización. Revisar el plan de optimización de pruebas (D-KIT-059) y autorizar la Fase 2.

## 2026-12-15 — Plan de optimización de pruebas: revisión 2 y fase P0

- [DOC] Revisión del plan (D-KIT-059) contra `main` (`5dfbd72`), solo lectura. Resultado en la [revisión 2](TESTING_DIAGNOSTICO_Y_PLAN.md):
  - cifras actualizadas: 295/269 casos de defectos, `test:audit` con 17 archivos y 182 pruebas, cierre de ~73 min;
  - O2 reducido: el producto exige `fsync` (`guard-functions.sql`, GD015) y B6-31 lo apaga con `ALTER SYSTEM`;
  - pruebas que siguen sensibles a la carga: `atAge`, `expect.poll` de 1 s, `deadlocks()`, C3;
  - riesgos R1 a R11 y fases revisadas.
- [DOC] El usuario aprobó el plan revisado y autorizó **solo P0** (D-KIT-066). Rama `test/opt-p0-medir`.
- [CODE] P0, sin commit todavía:
  - `db/test/support/timing.ts`, con marcas de tiempo activas solo con `SAAS_TEST_TIMING`;
  - `server.ts` y `database.ts` envuelven cada fase de la preparación;
  - `scripts/compare-test-reports.ts`, para comparar informes de Vitest y de `pnpm defects`;
  - `tsconfig.json` incluye `scripts`.
- [TEST-RESULT] Comprobación previa, **no válida como evidencia** (Node 22.19.0, no el 26.15.0 del proyecto), con los binarios locales:
  - `tsc -p tsconfig.json` y `oxlint --type-aware --deny-warnings`: código 0;
  - el script de equivalencia, sobre informes sintéticos: sin diferencias cuando coinciden, y código 1 con 5 diferencias detectadas cuando se cambia el nombre, el estado o la detección.
- [BLOCKER] Para P0 faltan Docker Desktop (apagado) y Node 26.15.0 con pnpm 12.29.0. En esta máquina solo está Node 22.19.0 y no hay pnpm en el PATH. Sin ellos no hay `pnpm check` ni corridas, y el código de P0 no lleva commit.
- [NEXT] Cuando el usuario arranque Docker y disponga Node 26 y pnpm, en este orden:
  1. `pnpm check`, y commit del código;
  2. línea base en `main`;
  3. equivalencia de la rama;
  4. corrida medida;
  5. PR.

## 2026-12-15 — Fase P0: corridas, equivalencia y medición

- [DOC] Docker arrancado por el usuario; sin sesiones del auditor. Node 26.15.0 (SHA256 oficial verificado) y pnpm 12.29.0 instalados en `%LOCALAPPDATA%\saas-tools` con su autorización, sin tocar el Node 22 del sistema.
- [CODE] Commits `e83d18a` (marcas de tiempo opcionales) y `35d239b` (script de equivalencia), tras `pnpm check` en Windows: 106 + 3 omitidas.
- [TEST-RESULT] Línea base en copia limpia de `main` (`5dfbd72`) y equivalencia en copia limpia de la rama (`35d239b`), con vigilante del reloj, `docker stats` y `docker events`. Sin diferencias en:
  - `check` en Windows y en Linux;
  - `test:db` 3 × 722/722;
  - `test:audit` 182/182.
- [TEST-RESULT] `pnpm defects` 269/269 en las dos, comparado caso a caso, tras una repetición:
  - en la rama, la corrida base falló primero por `EADDRINUSE` (evento de Windows 4227, agotamiento de puertos);
  - diagnosticado y repetido con la decisión del usuario (D-KIT-067).
- [TEST-RESULT] Medición:
  - 159 bases por pasada y 228 s de preparación de 581 s; la migración, 1,9 s por base;
  - `audit.test.ts`, el 23–26 % de cada pasada;
  - copia de plantilla con `WAL_LOG` en 71 ms frente a 2,1 s;
  - `full_page_writes=off` sin ganancia;
  - en paralelo, 358 s con N=2 y 309 s con N=3, con una corrida cada uno;
  - en los defectos, ~3,4 s de contenedor por caso.

  [Informe](../evidence/opt-p0-20261215-informe.md) y registros en `docs/evidence/opt-p0-20261215/`.
- [DOC] Fragmentos de tokens de sesión de bases destruidas, en B5-30, sustituidos por `[REDACTADO]`; vistos en la salida del agente, no guardados. Rutas locales del usuario quitadas de la evidencia.
- [NEXT] Tu decisión sobre el merge del PR de P0 y sobre P1 a P4. Las copias `C:\saas-opt-base` y `C:\saas-opt-p0` siguen en el disco: borrarlas te corresponde a ti.

## 2026-12-15 — Fase P0 integrada y fase P1

- [DOC] El usuario autorizó integrar P0 y empezar P1 (D-KIT-068). PR #2 integrado en `main` (`2c1683c`): el primer intento devolvió «Base branch was modified», y al reintentarlo se integró sin cambios.
- [CODE] En la rama `test/opt-p1`:
  - `pnpm preflight` (O10, `6f920de`);
  - `pnpm test:quick` con muestra de C3 y B6A-03 solo con `SAAS_TEST_QUICK=1` (O7, `b7defdc`);
  - marca de tiempo de `createAccount` (`e320a12`);
  - la guía de desarrollo local documenta los tres.
- [TEST-RESULT] Comprobaciones de P1:
  - `createAccount` cuesta 27,4 s por pasada, casi todo en el alta del producto: O8 descartado;
  - `pnpm test:quick` ejecuta 1 archivo en 16 s con un cambio aislado;
  - `pnpm preflight` pasa y falla cuando debe.
- [TEST-RESULT] Equivalencia sobre `e320a12` en copia limpia, frente a la línea base, sin diferencias:
  - `check` en Windows y en Linux;
  - `test:db` 3 × 722/722;
  - `pnpm defects` 269/269;
  - `test:audit` 182/182;
  - ningún evento 4227.

  [Informe](../evidence/opt-p1-20261215-informe.md).
- [NEXT] Tu decisión sobre el merge del PR de P1 y sobre P2 (O3 y O4, con la decisión sobre B9-10). La copia `C:\saas-opt-p1` queda en el disco, como las de P0.

## 2026-12-15 — Fase P1 integrada y fase P2

- [DOC] El usuario autorizó integrar P1 (PR #3, D-KIT-069) y dio su criterio de referencia para la arquitectura de pruebas: compartir lo que no tenga riesgo y aislar solo lo necesario. Después autorizó el diseño de P2 (D-KIT-070).
- [CODE] Vitest no corre en la misma corrida un grupo en serie a la vez que uno en paralelo: el contenedor se elige por archivo. En la rama `test/opt-p2`:
  - `db/test/support/servers.ts`: contenedor compartido y uno por archivo aislado (`context`, `data-migrations`, `support-access`), con nombre por corrida y puerto libre (`edaa8a4`);
  - plantilla por corrida con el camino real, copias con `WAL_LOG`, permisos de la base reaplicados y comprobados, y huellas comprobadas en cada copia;
  - camino completo explícito en los archivos de §4.2; candado de asesoría para `roles.sql` y el rol de `fixtures.ts`;
  - `db/test/template.test.ts`, nueva;
  - `pnpm defects` reconoce `saas-test-*` y corre con un trabajador los casos con `DEFECT_SQL` (`5b94108`).
- [TEST-RESULT] Con 2 trabajadores, `test:db` tardó 210 s pero fallaron B6-25 y B6-09, sensibles a la carga; solas y en serie pasan. El usuario eligió un trabajador sin tocar esas pruebas (D-KIT-071).
- [TEST-RESULT] Equivalencia sobre `5b94108` en copia limpia, tras `pnpm preflight`, frente a la línea base de P0:
  - `check` en Windows y en Linux sin diferencias;
  - `test:db` 3 × 725/725 (383, 380 y 376 s): las 722 anteriores iguales y 3 nuevas;
  - `pnpm defects` 269/269 caso a caso, 44,9 min;
  - `test:audit` 182/182;
  - ningún evento 4227;
  - control negativo de los permisos de la plantilla: lo detectan la comprobación y la prueba nueva.

  [Informe](../evidence/opt-p2-20261215-informe.md).
- [DOC] Nota sobre la nueva base de B9-10 en el informe final de F1. La guía de desarrollo local describe los contenedores nuevos.
- [DOC] En el informe de defectos, un fragmento de token de B5-30 y un valor de otro caso de B5 sustituidos por `[REDACTADO]`.
- [NEXT] Tu revisión humana del PR de P2 y la decisión sobre su merge. Propuesta aparte: dos trabajadores, si se ajustan B6-25 y B6-09. La copia `C:\saas-opt-p2` queda en el disco, como las anteriores.

- [DOC] El usuario hizo la revisión humana de P2 y aprobó el merge del PR #4 (D-KIT-072).

## 2026-12-15 — Fase P2 integrada y fase P3

- [DOC] PR #4 integrado en `main` (`5ee9851`, D-KIT-072). El primer intento devolvió «Base branch was modified»; al repetirlo se integró sin cambios.
- [DOC] El usuario eligió P3 como siguiente paso (D-KIT-073).
- [CODE] En la rama `test/opt-p3`:
  - `db/test/support/containers.ts`, común a `servers.ts` y a `pnpm defects`;
  - la plantilla lleva en el nombre la huella de sus entradas (`8bff014`);
  - `pnpm defects` arranca una vez los contenedores y los pasa a cada corrida de Vitest;
  - los casos que cambian archivos de `db/` siguen con contenedores propios;
  - tras cada caso, borra las bases sobrantes, compara el estado global y sustituye el contenedor que cambió (`970841e`).
- [TEST-RESULT] Muestra de 7 casos de todos los tipos: 7/7 detectados y ningún contenedor sobrante. Control negativo con dos casos sintéticos en una copia: los dos cambios globales ocultos se detectaron y sus contenedores se sustituyeron. El caso intermedio no causó una sustitución falsa.
- [TEST-RESULT] Equivalencia sobre `970841e` en copia limpia, tras `pnpm preflight`, frente a la línea base de P0:
  - `check` en Windows y en Linux;
  - `test:db` 3 × 725/725;
  - `pnpm defects` 269/269 caso a caso, en 28,2 min, sin sustituciones;
  - `test:audit` 182/182.

  `check` en Linux tardó 1520 s por la descarga de paquetes dentro de su contenedor; pasó 109/109. [Informe](../evidence/opt-p3-20261215-informe.md).
- [NEXT] Tu revisión humana del PR de P3 y la decisión sobre su merge. Quedan P4 (O6, O9) y los dos trabajadores de `test:db`, cada uno con su autorización.

- [DOC] El usuario hizo la revisión humana de P3 y aprobó el merge del PR #5 (D-KIT-074).

## 2026-12-16 — Fase P3 integrada y dos trabajadores

- [DOC] PR #5 integrado en `main` (`c8b8dae`, D-KIT-074). El usuario eligió como siguiente paso pasar `test:db` a dos trabajadores (D-KIT-075).
- [CODE] En la rama `test/opt-workers` (`4aa172e`):
  - B6-25 espera la cuenta de bloqueos mutuos con `expect.poll`, hasta 12 s;
  - B6-09 compara `Retry-After` con ±1 s y el resto de cada respuesta exactamente;
  - `maxWorkers: 2`.
- [BLOCKER] resuelto: Docker Desktop estaba apagado al empezar el día; el usuario lo arrancó.
- [TEST-RESULT] Equivalencia sobre `4aa172e` en copia limpia, tras `pnpm preflight`, frente a la línea base de P0:
  - `check` en Windows y en Linux;
  - `test:db` 3 × 725/725 con dos trabajadores (213, 210 y 210 s), sin ningún fallo;
  - `pnpm defects` 269/269 caso a caso en 23,7 min, B6A-09 incluido;
  - `test:audit` 182/182;
  - 73 retrocesos del reloj, máx. 57 ms.

  Pasos del cierre: 37,1 min, frente a 84,6 en P0. [Informe](../evidence/opt-workers-20261216-informe.md).
- [NEXT] Tu revisión humana del PR y la decisión sobre su merge. Propuesta aparte: las otras siete comprobaciones de `deadlocks()` con una ventana de espera. P4 sin autorizar.
- [DOC] El usuario hizo la revisión humana del PR #6 y aprobó su merge (D-KIT-076).

## 2026-12-16 — Ventana de `deadlocks()` y arreglo del pool

- [DOC] El usuario autorizó la ventana de espera de las siete comprobaciones negativas de `deadlocks()` (D-KIT-077). Rama `test/opt-deadlocks` (`e495bfc`), sin publicar.
- [TEST-RESULT] Su equivalencia (`check` Windows y Linux, `test:db` 3 × 725/725, `test:audit` 182/182) no llegó a los casos de `pnpm defects`: la corrida base falló en B5-20 (archivo no tocado), con 500 en la petición siguiente al corte.
- [INFERENCE] Causa en el producto: `discardingPool` devolvía al pool una conexión cortada durante una consulta antes de que se cerrara el socket. Reproducida 650/650 sin el retraso que la esconde.
- [DOC] El usuario eligió corregir el pool primero (D-KIT-078).
- [CODE] En la rama `fix/pool-cut-query` (`fa5b9ce`): descarte ante errores FATAL o PANIC, prueba nueva en `cut-connection.test.ts` y caso B9-26.
- [TEST-RESULT] Equivalencia sobre `fa5b9ce`: `test:db` 3 × 726/726, `pnpm defects` 270/270, `test:audit` 182/182, `check` en Windows y Linux; diferencias solo la prueba y el caso nuevos. Reproducción con el arreglo: 0/300. [Informe](../evidence/fix-pool-20261216-informe.md).
- [TEST-RESULT] Incidencia: un `pnpm defects --help` arrancó una corrida que se cortó; se borraron 4 contenedores de prueba huérfanos y se restauró `db/src/data-migration.ts`.
- [NEXT] Revisión humana y merge del arreglo; después, `test/opt-deadlocks` sobre él y su equivalencia.
- [DOC] El usuario hizo la revisión humana del PR #7 y aprobó su merge (D-KIT-079).
- [DOC] PR #7 integrado en `main` (`82df58a`). La rama `test/opt-deadlocks`, sin publicar, se rehizo sobre `main`: el mismo código (`5fff21c`) y D-KIT-077 en su orden.
- [TEST-RESULT] Equivalencia sobre `5fff21c`, frente a la corrida del arreglo: `check` en Windows y Linux, `test:db` 3 × 726/726 (265, 260 y 249 s), `pnpm defects` 270/270, `test:audit` 182/182; sin diferencias. La ventana suma unos 13 s a la suma de archivos. [Informe](../evidence/opt-deadlocks-20261216-informe.md).
- [NEXT] Tu revisión humana y la decisión sobre el merge del PR de la ventana. P4 sin autorizar.
- [DOC] El usuario hizo la revisión humana del PR #8 y aprobó su merge (D-KIT-080).
- [DOC] PR #8 integrado en `main` (`4bac996`). El usuario autorizó que el ejecutor de defectos limpie ante cualquier corte (D-KIT-081).
- [CODE] En la rama `test/defects-restore` (`62e1eb4`): `defects/interrupt.ts` (señales, EPIPE, errores no capturados, `exit`), uso en `defects/run.ts` con parada del Vitest en marcha, y `tests/defects-interrupt.test.ts`.
- [TEST-RESULT] Control negativo: sin el manejo fallan las 5 pruebas de Windows. Corte real con `| head` a mitad de B4-14: todo restaurado, sin procesos ni contenedores. Equivalencia sobre `62e1eb4`: `check` Windows 111 + 6 y Linux 117/117, `test:db` 3 × 726/726, `pnpm defects` 270/270, `test:audit` 182/182; diferencias solo las 8 pruebas nuevas. [Informe](../evidence/defects-restore-20261216-informe.md).
- [NEXT] Tu revisión humana y la decisión sobre el merge. P4 sin autorizar.
- [DOC] El usuario hizo la revisión humana del PR #9 y aprobó su merge (D-KIT-082).

## 2026-12-16 — P4 O6

- [DOC] PR #9 integrado en `main` (`fb3b6a5`). El usuario autorizó P4 O6 (D-KIT-083), con el cambio de D-KIT-034.
- [INFERENCE] Importar el JSON de la tercera pasada, como decía el plan, no basta: la corrida base fija la referencia de los contenedores reutilizados (D-KIT-073).
- [CODE] En la rama `test/opt-p4-o6` (`d299c89`): sin `--only`, la base de `db` ejecuta todo `test:db` y es la tercera pasada, con su informe en `baseline-db.json`. `QUALITY_AND_ACCEPTANCE.md` §3.1 y el procedimiento del plan, actualizados.
- [TEST-RESULT] Cierre completo con el protocolo nuevo sobre `d299c89`, frente al último con el anterior (`62e1eb4`): tres pasadas de 726/726, `pnpm defects` 270/270, `test:audit` 182/182, `check` en Windows y Linux; sin diferencias. Pasos del cierre de 36,4 a 32,1 min. [Informe](../evidence/opt-p4-o6-20261216-informe.md).
- [NEXT] Tu revisión humana y la decisión sobre el merge. O9 sin autorizar.
- [DOC] El usuario hizo la revisión humana del PR #10 y aprobó su merge (D-KIT-084).

## 2026-12-16 — P4 O9 y copias

- [DOC] PR #10 integrado en `main` (`ba8aef0`). El usuario autorizó O9 (D-KIT-085) y borrar las copias si es seguro.
- [TEST-RESULT] Copias: cada una era un clon con su commit presente en el repositorio, sin stashes ni procesos, con solo los 10 archivos que reescribe `test:audit`. Borradas `C:\saas-opt-base`, `-p0`, `-p1` y `-p2`; `-dl`, `-dr`, `-p4` y `-pool` quedaron vacías, retenidas por un proceso (probablemente un shell de la sesión). `C:\saas-audit-f1` no se tocó.
- [CODE] En la rama `test/opt-p4-o9` (`ecf40f9`): `db/test/audit/evidence.ts` y los 16 archivos de prueba del auditor escriben solo con `SAAS_AUDIT_EVIDENCE=1`.
- [TEST-RESULT] Cierre completo sobre `ecf40f9` sin diferencias frente a `d299c89`; `test:audit` sin la variable no escribe nada, con ella los mismos 38 archivos que `ba8aef0`. [Informe](../evidence/opt-p4-o9-20261216-informe.md).
- [DOC] Tarea secundaria del usuario: investigación y propuesta de protocolo de pruebas para la Fase 2, en borrador.
- [NEXT] Tu revisión humana y la decisión sobre el merge de O9; tus decisiones sobre la propuesta de protocolo.
- [DOC] El usuario hizo la revisión humana del PR #11 y aprobó su merge (D-KIT-086). Plan de optimización de las pruebas completo.

## 2026-12-16 — Protocolo de pruebas

- [DOC] PR #11 integrado en `main` (`18a1ebc`, D-KIT-086); plan de optimización completo. Copias `C:\saas-opt-o9-old` borrada; `C:\saas-opt-o9` y las otras cuatro, vacías y retenidas por un proceso.
- [DOC] Tarea secundaria del usuario: investigación de fuentes (Anthropic, Google, Khorikov, Beck, Fowler) y auditoría del protocolo con datos de `62e1eb4`. Propuesta aprobada con sus ocho recomendaciones (D-KIT-087).
- [DOC] En la rama `docs/testing-protocol`: [TESTING_PROTOCOLO.md](TESTING_PROTOCOLO.md), `QUALITY_AND_ACCEPTANCE.md` §3.1–3.5 y el [registro de inestables](../evidence/REGISTRO_INESTABLES.md), con los siete fallos ya investigados.
- [NEXT] Revisión y merge de TP-A; después TP-B, TP-C y TP-D. TP-E espera la consulta al auditor.
- [DOC] El usuario hizo la revisión humana del PR #12 y aprobó su merge (D-KIT-088).
- [DOC] El usuario aprobó la depuración ligera en lugar de la revisión prueba a prueba (D-KIT-089).
- [TEST-RESULT] Sobre los JSON de `dr-62e1eb4` y `ecf40f9`: 42 pruebas de más de 2 s suman 190 s de 376 s por pasada, en cinco grupos (carga, camino completo, concurrencia, caídas, matrices de permisos). Un solo título repetido entre archivos, en rutas distintas. Casos: 110 `file` (503 s), 121 `function` (300 s), 49 `sql` (130 s); las 13 funciones con más de 3 casos tienen una condición distinta por caso.
- [PROPOSAL] Ninguna retirada ni fusión; la graduación de las pruebas de carga ya está en TP-B. [Informe](../evidence/depuracion-ligera-20261216-informe.md).
- [DOC] El usuario hizo la revisión humana del PR #13 y aprobó su merge (D-KIT-090).
- [TEST-RESULT] Verificación de TP-B (`f34510c`): la segunda pasada de `test:db` falló en B5-13 (`Retry-After` "2" frente a "1") con retrocesos del reloj de 303 y 491 ms en esa ventana; primera y tercera pasada, 726/726. Clase «prueba», sin relación con TP-B.
- [DOC] El usuario autorizó la tolerancia de ±1 s en el `Retry-After` de B5-13 (D-KIT-091). Rama `test/b5-13-retry-after`; anotado en el [registro de inestables](../evidence/REGISTRO_INESTABLES.md).
- [TEST-RESULT] Verificación de TP-B (`f34510c`) frente a `ecf40f9`: mismos archivos y nombres de prueba, 270/270 defectos detectados. Fallos: B5-13 en la 2.ª pasada y `p5b-clock` (auditor) en `test:audit`, ambos con retrocesos del reloj de Docker en su ventana. `test:db:block`: 726/726 en 245 s frente a 251–285 s de las pasadas completas de la misma corrida; las cuatro de carga, de 77–82 s a 29 s. [Informe](../evidence/load-intensity-20261216-informe.md).
- [DOC] El usuario hizo la revisión humana del PR #14 y aprobó su merge (D-KIT-092).
- [TEST-RESULT] B5-13 (`499d1c3`): cierre completo sin diferencias frente a `ecf40f9`; `pnpm defects` 272/272, con B9-27 y B9-28 nuevos y detectados por B5-13. [Informe](../evidence/b5-13-retry-after-20261216-informe.md).
- [DOC] El usuario hizo la revisión humana del PR #15 y aprobó su merge (D-KIT-093).
- [TEST-RESULT] TP-C (`e42702a`): cierre completo sin diferencias frente a `ecf40f9` (270/270); `pnpm defects --changed=c002f57` seleccionó 5 casos y los detectó en 54 s, frente a 1834 s del completo. [Informe](../evidence/defects-changed-20261216-informe.md).
- [DOC] El usuario hizo la revisión humana del PR #16 y aprobó su merge (D-KIT-094).
- [TEST-RESULT] TP-D, paralelización de `pnpm defects` sobre `6573ef1`, en dos copias desechables: dos mitades a la vez en 825 s (272/272 detectados) frente a 1304 s de una corrida en serie de control en el mismo estado de la máquina; cada caso, un 8 % más lento. [PROPOSAL] No implementarla ahora: unos 8 min por cierre de fase frente a 2,6–5,7 días de cambio en el ejecutor. [Informe](../evidence/defects-parallel-20261216-informe.md).
- [DOC] El usuario hizo la revisión humana del PR #17 y aprobó su merge, con la propuesta de no paralelizar por ahora (D-KIT-095).
- [DOC] El usuario decidió no consultar al auditor y que el papel de `test:audit` se decida con criterio (D-KIT-096). Propuesta en `TESTING_PROTOCOLO.md` §7: se queda en N3 como regresión fija, sin pruebas nuevas; `p5b-clock` se corrige aparte.
- [DOC] El usuario hizo la revisión humana del PR #18, aprobó su merge y autorizó la corrección de `p5b-clock` (D-KIT-097).
- [TEST-RESULT] `p5b-clock`: hasta 5 s de reintentos tras la espera de 1 s. `test:audit` 182/182 en tres pasadas, sin diferencias frente a `ecf40f9`; con `created_at` 10 s en el futuro, falla como debe. [Informe](../evidence/p5b-clock-window-20261216-informe.md).
- [DOC] El usuario hizo la revisión humana del PR #19 y aprobó su merge (D-KIT-098). Protocolo de pruebas completo: TP-A a TP-E cerrados.
- [NEXT] Fase 2, con su propia autorización.
- [DOC] El usuario aprobó el merge del PR #20 y pidió no iniciar todavía la Fase 2 (D-KIT-099).
- [DOC] El usuario autorizó implementar la paralelización de `pnpm defects` (D-KIT-100, que revoca esa parte de D-KIT-095). Rama `test/defects-workers`.
- [CODE] `pnpm defects --workers=N`: una corrida base en el árbol real; N trabajadores, cada uno con una copia `git worktree` de `HEAD` y sus contenedores; reparto por duración; un informe. `--restore` quita las copias y contenedores que deja un corte duro.
- [TEST-RESULT] Corte duro (`Stop-Process -Force` del principal): en Windows los trabajadores mueren con él sin limpiar; `--restore` lo deja limpio. Corte por salida cerrada: limpieza completa.
- [TEST-RESULT] Cierre completo de `1d07ced` con `--workers=2`, sin diferencias frente a `e42702a` y `499d1c3` (726×3, 272/272, 182/182, check Windows y Linux), en 23,5 min. `pnpm defects`: 847 s frente a 1703 s del control en serie en la misma copia. [Informe](../evidence/defects-workers-20261217-informe.md).
- [NEXT] Revisión humana del PR y merge con autorización. La Fase 2 sigue sin iniciarse (D-KIT-099).
- [DOC] El usuario hizo la revisión humana del PR #21 y aprobó su merge (D-KIT-101). La Fase 2 sigue sin iniciarse (D-KIT-099).
- [TEST-RESULT] Medición comparada en el mismo estado de la máquina, a petición del usuario: cierre de `5dfbd72` con el protocolo de entonces, 88,4 min; cierre de `c720ee9` desde un estado limpio (reposo y `pnpm preflight`), 27,6 min (−69 %); 269/269 y 272/272 defectos. Dos fallos investigados y anotados: B5-13 en el código antiguo (reloj) y `EADDRINUSE` en el cierre lanzado justo tras el original (puertos). [Informe](../evidence/cierre-comparado-20261217-informe.md).
- [TEST-RESULT] Tres trabajadores (D-KIT-102), cada cierre desde un estado limpio: `8e2a79e` con `--workers=3` en 18,8 min frente al control `c720ee9` con dos en 24,0 min (−22 %); sin diferencias de pruebas ni de defectos, sin fallos. [PROPOSAL] Adoptarlo. [Informe](../evidence/three-workers-20261217-informe.md).
- [TEST-RESULT] Palancas restantes medidas a petición del usuario: 0,64 ms por consulta desde Windows frente a 0,14 ms dentro de Docker; 88 931 consultas de primer nivel por pasada compartida; hilos de Vitest sin ganancia (212 s frente a 213–214 s); `docker exec` 245 ms. [INFERENCE] Con tres trabajadores se llega al límite práctico: lo que queda suma 1–2 min y es menor que la variación de la máquina. [Informe](../evidence/limites-optimizacion-20261217-informe.md).
- [DOC] El usuario aprobó el merge de los PR #22 y #23 (D-KIT-103).
- [DOC] Validación comercial de escritorio ([informe](../evidence/validacion-comercial-20261217.md)): el dolor existe, falta validar que alguien pague; el diferenciador plausible es el pedido por WhatsApp.
- [DOC] El usuario congeló la Fase 2 y pidió preparar el corte vertical del bot (D-KIT-111). [Plan](../roadmap/CORTE_VERTICAL_BOT_PLAN.md) con bloques CV0 a CV6 y ocho decisiones previas.
- [NEXT] Decisiones de §5 del plan y autorización del diseño CV0.
- [DOC] El usuario decidió convertir el proyecto en una demostración técnica (D-KIT-112). Etapa 1: README en inglés, versiones condensadas de los ENT (todos los identificadores D, invariantes y VG conservados; ENT-006 §4.3 idéntico), cookies y rutas locales redactadas, y `scripts/export-public.sh`.
