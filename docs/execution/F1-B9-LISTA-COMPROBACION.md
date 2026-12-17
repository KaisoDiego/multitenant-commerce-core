# Lista de comprobación — Auditoría de cierre de Fase 1

- Extraída de §4 del [diseño F1-B9](../architecture/F1-B9-DISENO-AUDITORIA.md), revisión 4, `APPROVED` (D-KIT-048). La usa el auditor según su [mandato](F1-B9-MANDATO-AUDITOR.md). Fecha: 2026-12-13.
- La columna «Estado» la rellena el auditor con los estados de §1.1: `PASS`, `FAIL`, `NOT DEMONSTRATED` u `OUT OF SCOPE / DEFERRED`.
- **Rehacer:**
  - «Sí»: el auditor lo comprueba entero, con evidencia propia.
  - «Muestra»: elige los casos y justifica la elección; el resto lo cubren las corridas completas de §3.2, que el auditor repite sobre el commit de cierre (puntos 17 a 19).
- Si este resumen y el diseño no coinciden, prevalece el diseño.

## Puntos de §4

| # | Área | Qué se comprueba | Evidencia esperada | Rehacer | Criterio | Estado |
|---|---|---|---|:-:|---|---|
| 1 | Dos comercios | Dos comercios en las bases de prueba y en la base local | Prueba con dos comercios en `audit/f1`. Parte local: sobre tu base aislada y desechable, con `LOCAL_DB_NAME` y `LOCAL_DB_PORT`, nunca `saas-dev-pg18` (D-KIT-051, D-KIT-052, mandato §6) | Sí | B9-01 | |
| 2 | Roles y privilegios | §4.1:<br>- atributos;<br>- membresías con `inherit_option`, `set_option` y `admin_option`;<br>- roles predefinidos;<br>- dueños y ACL de `app`, `auth`, `access`, `guard` y `public`;<br>- `PUBLIC` y `pg_default_acl`;<br>- privilegios efectivos con `has_*_privilege` y `pg_has_role`, por columna donde corresponda.<br>Todo se deriva del catálogo de una base nueva y se compara con las listas cerradas de `db/test/catalog` | Consultas y su salida. Cada diferencia es un hallazgo | Sí | B9-05, B9-07 | |
| 3 | Esquemas y RLS | §4.2:<br>- dueño, `USAGE` y `CREATE` de cada esquema por rol y por `PUBLIC`;<br>- en `app`, RLS y `FORCE` en cada tabla, y cada política con su rol y sus expresiones;<br>- quién llega a `auth`;<br>- en `access` y `guard`, solo funciones;<br>- las tablas sin `tenant_id`, sacadas del catálogo y justificadas una a una | Consultas y su salida | Sí | B9-01, B9-05 | |
| 4 | Funciones `SECURITY DEFINER` | Inventario completo:<br>- dueño;<br>- `search_path`;<br>- `EXECUTE`, también de `PUBLIC`;<br>- validación de entradas;<br>- si construyen SQL;<br>- huellas de `db/admin/guard-functions.lock.json` y del `.lock.json` de `access` | Consultas, lectura del SQL y comparación de huellas | Sí | B9-07 | |
| 5 | Contexto del comercio | Solo el módulo autorizado fija el contexto o el rol. El contexto no pasa a la transacción siguiente en un pool compartido. Casos: ausente, vacío, ajeno y manipulado | Pruebas propias | Sí | B9-06, B9-07 | |
| 6 | Manipulación de identificadores | Cada ruta del panel, de plataforma y de soporte, con identificadores y cursores de otro comercio. **El inventario de rutas va antes**, para que el usuario elija tres (§5.3) | Inventario y pruebas nuevas en `audit/f1` | Sí | B9-01, B9-06 | |
| 7 | Relaciones cruzadas | Toda clave foránea entre tablas con comercio incluye el comercio. Un intento real por relación | Consulta de las foráneas y una prueba por relación | Sí | B9-01 | |
| 8 | Matriz de permisos | Owner, Admin y Operator en cada ruta. Plataforma y soporte, separados. Autorizaciones de soporte | Muestra justificada y pruebas | Muestra | B9-01 | |
| 9 | Revocación y suspensión concurrentes | §4.3:<br>- tres casos: revocar una membresía, suspender un usuario, suspender un comercio;<br>- dos variantes: antes y después de `lock_for_member`.<br>**Aparte:** la repetición idempotente después de una revocación, en los tres casos y con los dos mecanismos (`Idempotency-Key` y `guard.earlier_result`). Se comprueban los cinco puntos de B9-06 y la decisión 8 | Pruebas en `audit/f1`, con dos conexiones y barreras de sincronización. Una prueba concurrente no sustituye la de repetición | Sí | B9-01, B9-06 | |
| 10 | Autenticación, sesiones y segundo factor | Rutas protegidas sin segundo factor; revocación; cierre de sesiones | Muestra justificada y pruebas | Muestra | B9-01 | |
| 11 | Registro de auditoría | La cadena se puede verificar. Se escribe en la misma transacción. No guarda datos que no corresponden | Muestra justificada y pruebas | Muestra | B9-01 | |
| 12 | Catálogo e inventario | Invariantes, concurrencia y reconciliación | Muestra justificada y pruebas | Muestra | B9-01 | |
| 13 | SQL construido con entradas | La regla de `tests/boundaries` y cada excepción permitida | Lectura de la regla y de cada excepción; una prueba de que la regla rechaza un caso nuevo | Sí | B9-07 | |
| 14 | Reproducibilidad | Desde una copia limpia, siguiendo solo [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md) | Registro paso a paso. Parte local: como en el punto 1 | Sí | B9-01, B9-10 | |
| 15 | Dependencias | §4.4, sin red:<br>- versiones de `pnpm-lock.yaml`;<br>- scripts de instalación permitidos;<br>- dependencias directas y su uso;<br>- avisos locales disponibles.<br>Sin `pnpm audit` | Informe con la limitación declarada | Sí | B9-13 | |
| 16 | Riesgos residuales y bloqueos | §5.4: R01, R02, R04 y el riesgo 1, con su estado; los hallazgos que bloquean | Informe | Sí | B9-08, B9-11 | |
| — | Aislamiento en procesos asíncronos | El worker no tiene tareas y el esquema `pgboss` no existe | Comprobar las dos cosas en el código y el catálogo | — | — | `OUT OF SCOPE / DEFERRED`, hasta la primera cola real |

## Corridas que el auditor repite (§3.2, B9-02 a B9-04)

| # | Corrida | Evidencia esperada | Criterio | Estado |
|---|---|---|---|---|
| 17 | `pnpm check` en Windows, desde su copia. En Linux (`node:26.15.0-alpine`), **sin montar el socket de Docker** | Salida completa. La omisión de `pnpm test:db` sobre Linux, registrada como omisión | B9-03 | |
| 18 | Tres pasadas de `pnpm test:db`, una tras otra | Salida de las tres | B9-02 | |
| 19 | `pnpm defects`, más la revisión de la clasificación:<br>- duplicados;<br>- el equivalente B8-21;<br>- el no detectable B4-08;<br>- las 23 pruebas elegidas con `--discover`;<br>- los cuatro casos detectados en la preparación | Informe de `.defects/` y revisión caso por caso | B9-04 | |

## Condiciones de salida de la Fase 1 ([PHASE_1_PLAN.md](../roadmap/PHASE_1_PLAN.md))

| Condición | Puntos | Estado |
|---|---|---|
| Dos tenants creados en entorno local/test | 1 | |
| Usuarios/membresías y permisos correctos | 2, 8, 10 | |
| Consultas, mutaciones y relaciones aisladas | 3, 5, 7 | |
| RLS probado con rol de aplicación real | 3, 5 | |
| Manipulación de tenant/IDs no permite acceso cruzado | 6 | |
| Revocación/suspensión impide operaciones nuevas | 9 | |
| Categorías, productos/variantes e inventario funcionan dentro de tenant | 12 | |
| Migraciones reproducibles y pruebas ejecutables desde instrucciones documentadas | 14, 17, 18 | |
| Auditoría independiente de aislamiento y evidencia guardada | Informe. Se hace como «auditoría separada» (decisión 1) | |

## Riesgo 1 del bloque 4 ([§9.2](../architecture/F1-B4-DISENO-ROLES-RLS.md))

| Condición | Puntos | Estado |
|---|---|---|
| 1. Solo para el MVP; se revisa tras esta auditoría | 16 | |
| 2. Privilegios mínimos de `saas_app` | 2 | |
| 3. Consultas parametrizadas y Kysely | 13 | |
| 4. Prohibido construir SQL con entradas del usuario | 13 | |
| 5. Contexto centralizado en el módulo autorizado | 5 | |
| 6. Revisión de las consultas y del manejo del contexto | 4, 5, 13 | |
| 7. Pruebas de aislamiento entre comercios | 3, 6, 7 | |
| 8. `saas_worker` independiente de `saas_app` | 2 | |
| 9. Auditoría independiente antes de producción | Queda abierta para la Fase 5 (§2) | Abierta |

## Criterios del bloque (§9) que no salen de un punto

- **B9-09:** O-001 resuelto por una de las dos vías de §7. El auditor no lo resuelve: lo registra con su estado.
- **B9-12:** no se abren ni se imprimen secretos, y cada registro se inspecciona antes de guardarlo.
