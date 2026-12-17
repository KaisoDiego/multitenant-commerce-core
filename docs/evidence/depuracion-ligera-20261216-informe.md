# Depuración ligera de las pruebas (TP-D, decisión 6 de D-KIT-087)

Fecha: 2026-12-16. Alcance aprobado: D-KIT-089 (depuración ligera, no revisión prueba a prueba).

## 1. Resumen

- [TEST-RESULT] De las 726 pruebas de `test:db`, 42 tardan más de 2 s de media y suman 190 s de los 376 s por pasada (50 %). Las otras 684 suman 186 s, y 388 de ellas tardan menos de 0,1 s.
- [INFERENCE] Todo ese tiempo se explica por cinco causas, y cuatro son garantías del §4 del plan de optimización (camino completo, caídas, concurrencia real, carga) o el núcleo de seguridad (matrices de permisos).
- [PROPOSAL] **No se recomienda retirar ninguna prueba.** No hay duplicados: el único título repetido entre archivos cubre rutas distintas (catálogo e inventario). Las 76 pruebas repetidas por título son una matriz de 4 comprobaciones × 19 funciones `guard`, y cada función es una implementación distinta.
- [PROPOSAL] La única graduación con efecto ya está hecha en TP-B: las 4 pruebas de carga (71 s). No se recomienda ninguna fusión: la candidata natural (`functions-install`) tocaría el camino completo, que no puede cambiar.
- [INFERENCE] En el cierre de fase pesan los defectos (22 de 31 min) y no `test:db`. Ahí la palanca es el paralelismo de los casos `file` (decisión 5, solo medir) y `--changed` en N2 (TP-C), no retirar pruebas.

## 2. Fuentes y método

- Duraciones por prueba: media de las tres pasadas `test:db` del cierre `dr-62e1eb4` (registros JSON de Vitest en el scratchpad de la sesión; aquí solo se copian tiempos).
- Casos de defectos: `defects/cases/*.ts` (296 clasificados, 270 aplicables) y el informe del cierre `ecf40f9` (O9): 933 s sumados de casos, 1315 s de `pnpm defects` con su pasada base.
- Títulos repetidos: comparación de los títulos normalizados de las 726 pruebas del informe `test-db-1.json` de `ecf40f9`.
- Solapes con el auditor: identificadores de requisito en los 17 archivos de `test:audit`.
- Criterios: los de `TESTING_PROTOCOLO.md` §5 (mantener, graduar, fusionar, retirar) y §3.2–3.4 de `QUALITY_AND_ACCEPTANCE.md`.

## 3. Las 42 pruebas de más de 2 s

| Grupo | Pruebas | s por pasada | Por qué cuestan | Clasificación |
|---|---|---|---|---|
| Carga | 4: C3 (22,0), B6-06 (21,5), B8-19 carga mezclada (19,7), B6-26 (7,5) | 70,7 | Repeticiones al azar y cortes | **Graduar**: hecho en TP-B (`test:db:block`); completas en N3 |
| Camino completo | 20: `functions-install` 15 (36,1), `auth-schema` 4 (17,1), `inventory-migration` B8-25 (2,1) | 55,3 | Una base por migrador e instalador reales en cada prueba; migración de bases de bloques anteriores | **Mantener** (§4.2) |
| Concurrencia real | 8: plataforma (5,5), B6-28 (5,3), B5-08 (5,3), B6-25 ×2 (8,6), B8-19 pares (4,8), B7-26 (4,7), B6-27 (2,6) | 36,8 | Sesiones simultáneas, esperas de bloqueo y la ventana de bloqueos mutuos | **Mantener** |
| Caídas | 3: B4-34 fases 3 y 6 (6,6), B6-30 (3,3) | 9,9 | `killAndRestart` | **Mantener** (§4) |
| Matrices de permisos | 3: B7-20 (3,0), B6-02 (2,9), B7-18 (2,2) | 8,1 | Cada ruta con cada rol | **Mantener**: núcleo de aislamiento |
| Otras | 4: B8-27 reconciliación (3,0), B6-09 (2,4), B5-12 (2,1), B6-37 (2,1) | 9,6 | Proceso hijo del comando, hash real, reloj desplazado | **Mantener** |
| **Total** | **42** | **190,4** | | |

### 3.1 Alternativas estudiadas y descartadas

- **`functions-install` con una sola base por el camino completo por archivo** y copias para el resto: ahorraría unos 25 s por pasada. [PROPOSAL] No se recomienda: cada prueba altera funciones `guard`/`access` y reinstala, y una base compartida mezclaría los restos de una prueba con la siguiente; además cambia §4.2 («camino completo de migrador, instalador y migraciones de datos»), que no puede cambiar sin tu decisión.
- **`auth-schema`**: cada prueba necesita su base del bloque anterior; no hay preparación común que compartir.
- **Ventana de bloqueos mutuos** (`newDeadlocks`, D-KIT-080): [CODE] cuando no hay bloqueos, que es el resultado esperado, espera los 3 s completos; son 9 esperas por pasada a intensidad completa (7 llamadas, una dentro del bucle de semillas de B8-19), unos 27 s sumados y unos 13 s de reloj con 2 trabajadores. [INFERENCE] Acortarla exigiría forzar la publicación de estadísticas de otras sesiones, y PostgreSQL solo lo permite para la propia. Se deja como está: es la corrección de una intermitencia registrada en `REGISTRO_INESTABLES.md`, y el ahorro no compensa reabrirla.

## 4. Casos de defectos por función y por archivo

[TEST-RESULT] Por tipo: 110 `file` (503 s), 121 `function` (300 s), 49 `sql` (130 s) y 16 no aplicables.

Funciones con más de 3 casos (la regla §3.2 pide motivo a partir de 4):

| Función | Casos | s | Motivo para mantenerlos |
|---|---|---|---|
| `access.support_tenant` | 9 | 27 | Cada uno quita una condición distinta: otra transacción, otra conexión, caducidad, revocado, vencido, comercio suspendido, solicitante suspendido y los dos límites de 28 s y 32 s |
| `guard.open_support_access` | 9 | 30 | Autorización, grupo, autorización ajena, administrador, confirmación síncrona, `fsync`, auditoría en duda, bloqueos y auditoría |
| `guard.create_tenant` | 7 | 6 | 4 aplicables; 3 (B7-27 a B7-29) ya clasificados como `duplicate` de B6B-078 a 080 y no se ejecutan |
| `guard.adjust_inventory` | 7 | 16 | Existencias, idempotencia, huella, versión, rol, auditoría en la transacción y orden de la repetición |
| `guard.decide_support`, `guard.update_product`, `app.require_inventory_record` | 6 cada una | 13–19 | Una condición distinta por caso |
| 6 funciones más | 4 cada una | 4–31 | Una condición distinta por caso |

Archivos con más de 3 casos: `packages/auth/src/auth.ts` 23 (113 s), `db/src/data-migration.ts` 14 (74 s), `packages/auth/src/options.ts` 7, `packages/auth/src/accounts.ts` 7, `db/src/migrator.ts` 5, `packages/http/src/session.ts` 5, `packages/db/src/retries.ts` 5, `0001_tenancy.sql` 4, `packages/db/src/tenant-access.ts` 4. [INFERENCE] Son los archivos con más reglas de seguridad; cada caso quita una regla distinta y lo detecta una prueba distinta.

**Clasificación:** mantener todos. Los repetidos ya están marcados como `duplicate` y el ejecutor no los aplica.

## 5. Solapes con `test:audit` (para TP-E)

`test:audit` tarda 68 s y solo corre en N3. Solapes de identificador con `test:db`:

| Archivo del auditor | Identificadores | En `test:db` |
|---|---|---|
| `cut-connection.audit.test.ts` | B4-08 | `cut-connection.test.ts` (B4-08, incluida la del pool de D-KIT-078) |
| `p5b-clock.audit.test.ts` | C3, A-05 | `apps/api/test/db/suspension.test.ts` (C3) |
| `matrix.audit.test.ts`, `routes.audit.test.ts` | C1–C20 | `apps/api/test/db/suspension.test.ts` y matrices de rutas |
| `p5c.audit.test.ts` | A-07, A-08 | listados de soporte e inventario |
| `revocation.audit.test.ts` | A-02, B9-06 | `support-access`, `retry-authorization` |

[PROPOSAL] No se toca nada aquí: son archivos del auditor y su papel se decide en TP-E, con su consulta.

## 6. Qué cambia y qué no

- No se retira, fusiona ni modifica ninguna prueba en esta tarea. No hay cambios de código.
- Para la Fase 2 rige `QUALITY_AND_ACCEPTANCE.md` §3.2–3.4: cada prueba nueva entra con su clasificación, y al cierre de fase se repite esta revisión ligera (pruebas de más de 2 s, títulos repetidos y funciones con más de 3 casos).

## 7. Reproducción

Los cálculos se hicieron con scripts del scratchpad de la sesión sobre los JSON de los cierres `dr-62e1eb4` y `ecf40f9`:
- duración media por prueba de las tres pasadas;
- títulos normalizados repetidos;
- casos por función y archivo, cargando `defects/cases/index.ts` y cruzándolo con `defects-report.json`.

Nada de eso entra en Git. Para repetirlo basta un cierre con `pnpm test:db --reporter=default --reporter=json --outputFile.json=<ruta>` y el `defects-report.json` de `pnpm defects`.
