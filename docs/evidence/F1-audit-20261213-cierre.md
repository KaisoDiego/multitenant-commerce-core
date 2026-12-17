# Auditoría de cierre de Fase 1 — informe

- Fecha: 2026-12-13. Paso 4 de §10 del [diseño F1-B9](../architecture/F1-B9-DISENO-AUDITORIA.md), autorizado por D-KIT-053.
- Commit de cierre auditado: `3993a60`. Commit del paquete: `15c15ac`. Rama del auditor: `audit/f1`, creada sobre `15c15ac`. Sin push y sin integrar.
- Registros: [f1-audit-20261213/](f1-audit-20261213/). Paquete de revisión directa: [25-paquete-revision-directa.md](f1-audit-20261213/25-paquete-revision-directa.md).
- Etiquetas: **[TEST-RESULT]** ejecutado en esta auditoría; **[CODE]** leído en el código auditado; **[DOC]** fuente documental; **[INFERENCE]** deducido, sin probar.

## Resultado

**Fase 1 no puede declararse `VERIFIED`.** Lo impiden:

1. **A-02 (medio, clasificación aceptada por el usuario):** una repetición con el identificador de operación del servidor devuelve el resultado original sin comprobar la autorización vigente, lo que incumple la decisión 8. B9-06 queda en `FAIL` y la condición de salida 6, también. Bloquea el cierre por §5.4: muestra que una regla aprobada no se cumple.
2. **A-01 (bajo):** una clave foránea entre tablas con comercio no incluye el comercio (punto 7). Hay que corregirla o aceptarla expresamente.
3. **O-001 sigue abierto** (B9-09). Resolverlo no corresponde al auditor.
4. **`pnpm check` en Linux: `NOT DEMONSTRATED`** (B9-03). Sin red no hay binarios musl en el almacén; decisión del usuario (`06-decisiones-usuario.md`).
5. **B9-11:** falta la decisión del usuario sobre la aceptación de los riesgos residuales (§8 de este informe).

Lo demás pasa con evidencia propia. Las tres pasadas de `pnpm test:db` dieron 639/639 cada una. `pnpm defects` detectó los 242 casos aplicables. Las 39 rutas del panel resisten la manipulación de identificadores, la matriz de roles coincide con ENT-006 §4.3, la revocación concurrente se comporta como dice F1-B4-D14, y el catálogo de la base coincide exactamente con la lista cerrada.

## 1. Quién auditó y con qué independencia

**Auditoría separada** (decisión 1 del diseño), no independiente. La hizo una sesión de Claude Code distinta de la del autor, sin acceso a su conversación, con mandato escrito ([F1-B9-MANDATO-AUDITOR.md](../execution/F1-B9-MANDATO-AUDITOR.md)), sobre una copia aislada (`c:\saas-audit-f1`, clonada de `C:\saas-comercios` sin modificar el origen) y con pruebas propias.

**Límites:**
- Es el mismo modelo y la misma familia de herramientas que el autor.
- Ha leído la documentación del autor, con el riesgo de compartir sus supuestos.
- No es una auditoría externa: la condición 9 del riesgo 1 sigue abierta para antes de producción.
- La revisión humana de la muestra (§5.3) la hizo el usuario con el paquete de revisión directa.

**Comprobaciones previas (§3 del mandato):**
- El diff de `3993a60` a `15c15ac` fuera de `docs/` está vacío.
- La huella de las fuentes, `b9e282fe…9f3e`, coincide.
- `3993a60` no está en `origin/main` (`38a351c`).
- `origin/feat/f1-b9-base-aislada` está en `e83f491`. Ese commit solo registra D-KIT-053 (DECISION_LOG, STATUS, TASKS, WORKLOG) y no cambia el mandato.

## 2. Entorno

| Elemento | Valor |
|---|---|
| Sistema | Windows 10.0.26300 (Windows 11 Pro), Git Bash |
| Node / pnpm | v26.15.0 / 12.29.0, portables (`spikes/f1-riesgos/env.sh`) |
| PostgreSQL | 18.7 (`postgres:18-alpine`) en contenedores: `saas-test-pg18` (55433, lo crean y retiran las pruebas) y `saas-audit-pg18` (55434, base aislada de `db:local`) |
| Docker | 29.1.3 |
| `saas-dev-pg18` | No se tocó. Antes y después: `StartedAt 2026-12-13T17:52:39.010481965Z`, id `98575df8…2897e`, `running`. Idénticos (`01-entorno.txt`, `26-limpieza.txt`) |

## 3. Qué se ejecutó y qué se omitió

**Ejecutado** [TEST-RESULT]:

| Qué | Resultado | Registro |
|---|---|---|
| `pnpm install --frozen-lockfile --offline` | exit 0; 127 paquetes reutilizados, 0 descargados | `02-install.txt` |
| `pnpm check` (Windows) | exit 0; 106 pasan, 3 omitidas (`skipIf(win32)`, SIGTERM) | `03-check-windows.txt` |
| `pnpm test:db` × 3, seguidas | 31 archivos, 639/639 cada pasada, exit 0 | `04-test-db-pasada-{1,2,3}.txt` |
| `pnpm defects:check` y `pnpm defects` | 269 casos clasificados; 242/242 aplicables detectados; índice de Git sin cambios | `08-*.txt`, `09-defects-corrida.txt`, `10-defects-informe.*` |
| `pnpm defects --discover` en B4-08 y B8-21 | «ninguna prueba falló» en ambos | `11-defects-discover-B4-08-B8-21.txt` |
| Base aislada según LOCAL_DEVELOPMENT.md (`pnpm build`, `LOCAL_DB_NAME=saas-audit-pg18 LOCAL_DB_PORT=55434 pnpm db:local up`, `db:migrate`, `db:check`, `inventory:reconcile`, `audit:check`, `audit:checkpoint`, `audit:verify`) | Todo exit 0, sin problemas | `12-base-aislada.txt` |
| Dos comercios en la base aislada, por la vía documentada | Ver punto 1 | `13-dos-comercios-local.txt`, `scripts/local-two-tenants.mjs.txt` |
| Pruebas nuevas del auditor (13 archivos de base y 1 unitario), juntas | Corrida final: 125 pasan y 3 «expected fail» (la reproducción de A-02); unitarias, 3/3. Una corrida anterior tuvo un fallo intermitente a nivel de archivo en `cut-connection.audit.test.ts`, de causa no registrada (ver «Observaciones») | `24-suite-auditor.txt` |
| `pnpm check` final, con las pruebas del auditor ya en el árbol (Windows) | exit 0; 11 archivos, 109 pasan, 3 omitidas | `27-check-final.txt` |
| Limpieza | Contenedor y volumen retirados, 7 `.env` borrados sin abrirlos, `.checkpoints/` y `.defects/` borrados | `26-limpieza.txt` |

**Pruebas nuevas** (solo archivos nuevos, en carpetas nuevas):
- `db/test/audit/`: `catalog`, `closed-list`, `reviewed-functions`, `context`, `cross-tenant-fk`, `revocation`, `records-inventory`, `cut-connection` (`*.audit.test.ts`).
- `apps/api/test/db/audit/`: `routes`, `matrix`, `sessions`.
- `apps/platform/test/db/audit/platform.audit.test.ts`.
- `tests/audit/boundaries.audit.test.ts`.
- `db/test/audit/narrow.ts`: ayudas de estrechamiento de tipos, para que las pruebas pasen el linter del proyecto sin aserciones `as`.
- `docs/evidence/f1-audit-20261213/scripts/local-two-tenants.mjs.txt`: el guion de dos comercios en local. Lleva `.txt` para que el linter no lo recorra; para ejecutarlo, copiarlo como `.mjs` y lanzar `node local-two-tenants.mjs <raíz>` con la API y la plataforma compiladas y la base aislada en marcha.

Para repetirlas: `pnpm vitest run --config vitest.db.config.ts db/test/audit apps/api/test/db/audit apps/platform/test/db/audit` y `pnpm vitest run tests/audit`.

**Omitido, con su motivo:**
- `pnpm check` en Linux (`node:26.15.0-alpine`). El almacén no tiene binarios musl, y descargarlos incumpliría el mandato (sin red). El usuario eligió `NOT DEMONSTRATED`.
- `pnpm test:db` en Linux: omisión prevista por la decisión 7.
- `pnpm audit` y cualquier consulta al registro de npm: prohibidas por el mandato. Sin base de avisos local, no se comprobaron vulnerabilidades conocidas (punto 15).
- Auditoría externa: es la condición 9 del riesgo 1, para antes de producción.
- No se modificó ningún archivo existente, y tampoco la columna «Estado» de la lista de comprobación: los estados están en este informe. La actualización de REQUIREMENT_TRACEABILITY, STATUS, TASKS y WORKLOG (diseño §6) corresponde al autor.

## 4. Lista de comprobación

| # | Área | Estado | Evidencia | Si no es `PASS`, qué falta |
|---|---|---|---|---|
| 1 | Dos comercios | `PASS` | En las pruebas, A y B en `routes`, `context`, `cross-tenant-fk` y `platform`. En local, dos comercios creados por la plataforma; cada Owner crea su categoría; el acceso cruzado da 404; cada lista muestra solo lo suyo; `db:check`, reconciliación y verificación de auditoría correctas (`13-dos-comercios-local.txt`) | — |
| 2 | Roles y privilegios | `PASS` | `catalog.audit.test.ts` (17) y `closed-list.audit.test.ts` (2). Comparación exacta con la lista cerrada: roles 9, ajustes 0, membresías 1, capacidades 1, dueños 122, RLS 20, políticas 44, privilegios 174. La inversa detecta un permiso de más, un rol predefinido heredado y una política de más (`catalogo/`) | — |
| 3 | Esquemas y RLS | `PASS` | RLS y FORCE en todas las tablas de `app`; ninguna política para PUBLIC; las de `saas_app` usan `current_tenant`; ningún CREATE de PUBLIC; `access` y `guard` sin relaciones; `saas_app`, `saas_worker` y `saas_support` no llegan a `auth` (`catalogo/esquemas.txt`, `rls.txt`, `politicas.txt`, `tablas-sin-tenant.txt`) | — |
| 4 | Funciones `SECURITY DEFINER` | `PASS` | Todas con `search_path=pg_catalog, pg_temp`, sin EXECUTE de PUBLIC y sin SQL dinámico (`execute`). Huellas de los scripts iguales al lock (guard `4e217f33…`, 67 funciones; access `a8172ded…`, 6). Cada función instalada coincide con su entrada del lock, incluido `sha256(prosrc)` (`reviewed-functions.audit.test.ts`). Lectura del SQL de las funciones de mayor riesgo (paquete §4) | — |
| 5 | Contexto del comercio | `PASS` | `context.audit.test.ts` (10): ausente, vacío, ajeno, segunda entrada (`TC001`), inyección en el valor (`22P02`), contexto manipulado tras entrar (`GD003` en la función). En el pool compartido, una conexión contaminada para la sesión se descarta y la siguiente llega limpia. `git grep` confirma que el contexto y el rol solo se fijan en `access`/`guard` y en las herramientas de `db/src` (`14-contexto-codigo.txt`). Se observa el riesgo 1: `set_config` a mano con `saas_app` lee otro comercio (riesgo aceptado, §8) | — |
| 6 | Manipulación de identificadores | `PASS` | Inventario (`05-inventario-rutas.md`). Serie 1: las 39 rutas con el comercio B como Owner de A dan 404. Serie 2: 33 rutas con ids de B dan 404, y las listas con cursores y filtros de B dan 200 sin datos de B. La huella de B no cambia. Control positivo con el Owner de B. Plataforma, soporte y cuenta (`platform.audit.test.ts`, 12). Las tres rutas elegidas por el usuario, incluidas (`16-*`, `17-*`) | — |
| 7 | Relaciones cruzadas | `FAIL` | Un intento real por relación (`cross-tenant-fk.audit.test.ts`): 12 rechazadas con 23503. **`audit_logs_chain_id_fkey` aceptó un registro de A apuntando a la cadena de B**; `verify_chains(true)` lo detecta como `missing_record` (`15-foraneas-intentos.txt`) | A-01: incluir `tenant_id` en la foránea, o aceptarla expresamente como hallazgo bajo |
| 8 | Matriz de permisos | `PASS` (muestra) | Muestra: las 39 rutas × Owner, Admin y Operator, contra ENT-006 §4.3 y F1-B6 §624 (`matrix.audit.test.ts`). Las 38 denegaciones dan 403 `permission_denied` y la huella no cambia; las permitidas llegan a la operación (200/201/204 o 409 por versión). Ninguna ruta cierra ni borra el comercio. Plataforma y soporte, separados (punto 6). Justificación: todas las rutas del panel, porque la matriz vive en el código (F1-B6 §2) y solo las sensibles se comprueban de nuevo en `guard` | — |
| 9 | Revocación y suspensión concurrentes | `FAIL` | Concurrente, `PASS`. V1, 3 casos: B confirma, A recibe `GD003` y no escribe ni audita. V2, 3 casos: B queda bloqueada por A, orden A>B, y después A no opera. Repetición idempotente: la vía del producto da DENIED; la clave del cliente da `GD003` sin devolver nada; **el identificador de operación del servidor devuelve el movimiento original** (3 casos). Sin mutación duplicada y con el original intacto (`18-revocacion.txt`) | A-02 |
| 10 | Autenticación, sesiones, segundo factor | `PASS` (muestra) | `sessions.audit.test.ts`. Un Owner sin segundo factor recibe 403 `second_factor_required` al leer y al escribir; un Operator sin factor lee. Revocar una sesión, cerrar las demás, cerrar sesión y cambiar la contraseña anulan las cookies copiadas (`21-sesiones.txt`). Justificación: son las vías por las que una sesión robada seguiría sirviendo | — |
| 11 | Registro de auditoría | `PASS` (muestra) | `records-inventory.audit.test.ts`. `verify_chains(true)` sin problemas, y detecta un registro alterado (`altered_record`). Con la cadena bloqueada, la operación falla (`55P03`) sin categoría ni registro; una transacción revertida no deja registro. Los registros no guardan correos, contraseñas, tokens ni cantidades del ajuste (`22-auditoria-inventario.txt`). Además, `audit:checkpoint` y `audit:verify` en la base aislada | — |
| 12 | Catálogo e inventario | `PASS` (muestra) | Saldo 7 y 14 ajustes de −1 concurrentes: 7 confirmados y 7 `GD017`; saldo final 0, nunca negativo; movimientos encadenados sin saltos de versión; `inventory_discrepancies()` vacío. Un saldo alterado fuera de `guard` lo detecta la reconciliación (`balance_mismatch`, `sum_mismatch`). Catálogo dentro del comercio: puntos 1, 6 y 8 | — |
| 13 | SQL construido con entradas | `PASS` | `boundaries.audit.test.ts` lee los patrones de la regla sin modificarla: detecta los 10 casos nuevos. Única excepción permitida, `discarding-pool.ts`: pasa `text` y `values` parametrizados. **Limitación:** es una búsqueda de texto; no ve `client['query']`, `sql.ref`, `sql.id`, `sql.table` ni `db.dynamic` (hoy no se usan). No recorre `db/src`; leídos a mano, sus usos son constantes o consultas parametrizadas (`20-regla-limites.txt`) | — |
| 14 | Reproducibilidad | `PASS` | Desde una copia limpia, solo con LOCAL_DEVELOPMENT.md (`12-base-aislada.txt`, `13-*`). Desviación: `--offline` al instalar, por el mandato. Observación: la guía no menciona el límite de 3 inicios de sesión por ventana e IP, que obligó a espaciar el guion | — |
| 15 | Dependencias | `PASS`, con limitación | Versiones exactas y 212 resoluciones con sha512, sin fuentes git, URL ni directorio. `minimumReleaseAge` 1440 estricto, `engineStrict`, `allowBuilds {}`, sin scripts de instalación. Todas las directas se usan y todas las importaciones están declaradas (`07-dependencias.md`). **Limitación:** sin base de avisos local no se comprobaron vulnerabilidades conocidas | — |
| 16 | Riesgos residuales y bloqueos | `PASS` (documentado) | §7 y §8 de este informe | Tu decisión de aceptación (B9-11) |
| — | Aislamiento en procesos asíncronos | `OUT OF SCOPE / DEFERRED` | `apps/worker/src/main.ts:24`: «Sin tareas todavía». El esquema `pgboss` no existe en la base aislada | Hasta la primera cola real |
| 17 | `pnpm check` Windows / Linux | Windows `PASS`; Linux `NOT DEMONSTRATED` | `03-check-windows.txt`; `06-decisiones-usuario.md` | Ejecutarlo en Linux con red o con los binarios musl en el almacén |
| 18 | Tres pasadas de `pnpm test:db` | `PASS` | 3 × 639/639 | — |
| 19 | `pnpm defects` y revisión | `PASS` | Ver la revisión siguiente | — |

**Revisión del punto 19:**
- **Duplicados** (B7-27…B7-33, B8-46, B8-47, B8-49): el ejecutor comprueba que son idénticos a su original.
- **Equivalente B8-21:** lo prueban B8-53 y B8-54. Si D3 no mira la otra tabla, D4 rechaza el registro duplicado al confirmar.
- **No detectable B4-08:** se confirma que la batería no lo detecta (`11-*`). Causa demostrada por `cut-connection.audit.test.ts` (`23-corte-conexion-B4-08.txt`):
  - Al prestar una conexión, pg-pool le quita su escuchador de errores; la conexión prestada solo tiene el de `discardingPool`.
  - Un corte entre consultas emite `error`. Sin ese escuchador sería una excepción no capturada.
  - Con él, la conexión se descarta y la siguiente es nueva.
  - Ninguna prueba de la batería corta una conexión prestada entre consultas: es A-03. **La mitigación funciona**, así que no bloquea.
- **Las 23 pruebas elegidas con `--discover`** (B4-01…B4-07, B4-09…B4-23, B5-10): revisadas una a una. Cada prueba elegida observa la propiedad que el defecto rompe: lista cerrada, migración de datos, migrador, instalador, reglas de código y límites por IP persistentes. No hay circularidad aparente.
- **Detectados en la preparación** (B4-01, B8-23, B8-43, B8-44): el defecto impide instalar o preparar la base, y el fallo nombra la propiedad. Detección válida.
- **Detecciones por un 500** (B5-05, B5-07, B5-16, B5-20): las pruebas comparan el código exacto, así que la detección es válida. En B5-05 y B5-07 la escritura sigue rechazada por otra capa, aunque con 500 en lugar de 403. Es una observación, no un hallazgo.

## 5. Criterios B9-01 a B9-13

| ID | Estado | Motivo |
|---|---|---|
| B9-01 | `FAIL` | Las condiciones de salida 3 y 6 no están en `PASS` (§6) |
| B9-02 | `PASS` | 3 × 639/639 |
| B9-03 | `NOT DEMONSTRATED` | Windows pasa; Linux no se ejecutó. La omisión de `test:db` en Linux queda registrada |
| B9-04 | `PASS` | 269 clasificados, 242/242 aplicables detectados, revisión caso por caso; B4-08 registrado como A-03, con la mitigación demostrada |
| B9-05 | `PASS` | Coincidencia exacta con la lista cerrada. A-01 no está en la lista cerrada (es una foránea) y se trata en el punto 7 |
| B9-06 | `FAIL` | Puntos (3) y (5) se cumplen en los dos mecanismos. Los (1), (2) y (4) fallan en el identificador de operación del servidor (A-02). La clave del cliente los cumple |
| B9-07 | `PASS` | Condiciones 2 a 8 en `PASS`; la 9, abierta para producción (§6) |
| B9-08 | `FAIL` | Ningún hallazgo crítico ni alto. Pero A-02 muestra que la decisión 8, regla aprobada, no se cumple en un mecanismo; por §5.4 bloquea hasta corregirse con su regresión |
| B9-09 | `FAIL` | O-001 abierto; no corresponde al auditor |
| B9-10 | `PASS` | Punto 14 |
| B9-11 | `NOT DEMONSTRATED` | Riesgos documentados en §8; falta tu decisión |
| B9-12 | `PASS` | §9 |
| B9-13 | `PASS` | Punto 15, con la limitación declarada |

## 6. Condiciones de salida y riesgo 1

| Condición de salida de Fase 1 | Estado | Base |
|---|---|---|
| Dos tenants creados en entorno local/test | `PASS` | 1 |
| Usuarios/membresías y permisos correctos | `PASS` | 2, 8, 10 |
| Consultas, mutaciones y relaciones aisladas | `FAIL` | 3 y 5 pasan; 7 falla solo por A-01 (bajo). En la práctica la relación solo la escribe `saas_guard` mediante `append_audit` [CODE], y `verify_chains` detecta la desviación [TEST-RESULT] |
| RLS probado con rol de aplicación real | `PASS` | 3, 5 (con `saas_app`) |
| Manipulación de tenant/IDs no permite acceso cruzado | `PASS` | 6 |
| Revocación/suspensión impide operaciones nuevas | `FAIL` | Las operaciones nuevas se impiden (9, V1 y V2), pero la repetición con el identificador del servidor devuelve el resultado sin autorización vigente (A-02), contra la decisión 8 que el diseño une a esta condición |
| Categorías, productos/variantes e inventario funcionan dentro de tenant | `PASS` | 12, 6, 8 |
| Migraciones reproducibles y pruebas ejecutables desde instrucciones documentadas | `PASS` | 14, 18, 17 en Windows (Linux en B9-03) |
| Auditoría independiente de aislamiento y evidencia guardada | `PASS` como «auditoría separada» | Este informe y sus registros, en `audit/f1` |

| Condición del riesgo 1 | Estado | Base |
|---|---|---|
| 1. Solo para el MVP; se revisa tras esta auditoría | Pendiente de tu revisión | §8 |
| 2. Privilegios mínimos de `saas_app` | `PASS` | 2: solo SELECT en tablas y EXECUTE en `access`/`guard`; sin CREATE |
| 3. Consultas parametrizadas y Kysely | `PASS` | 13 |
| 4. Prohibido SQL arbitrario desde entradas | `PASS` | 13, 4 (sin SQL dinámico en SECURITY DEFINER) |
| 5. Contexto centralizado | `PASS` | 5, `14-contexto-codigo.txt` |
| 6. Revisión de consultas y contexto | `PASS` | 4, 5, 13 y el paquete de revisión directa |
| 7. Pruebas de aislamiento, incluidas B4-16 y negativas | `PASS` | 18 (incluye B4-16), 5, 6, 7 |
| 8. `saas_worker` independiente | `PASS` | 2: sin tablas ni funciones de `access`/`guard`; proceso y `.env.worker` propios |
| 9. Auditoría independiente antes de producción | Abierta | Esta auditoría es separada, no externa |

## 7. Hallazgos

| ID | Severidad (ENT-007 §9) | Descripción | Bloquea | Estado |
|---|---|---|---|---|
| A-02 | **Medio** (propuesta del auditor, aceptada por el usuario) | En 14 funciones de `guard`, `guard.earlier_result` se consulta antes de `guard.require_role` (p. ej. `db/admin/guard-functions.sql:1081`). Si `withRetries` repite el trabajo con el mismo identificador y la revocación se confirma después de entrar, la función devuelve el resultado original sin comprobar la autorización vigente. Lo devuelto es el resultado de una operación que el mismo usuario hizo cuando estaba autorizado. No hay mutación duplicada ni datos de otro comercio, y por la vía normal (volver a entrar) se deniega. Reproducido en los tres casos (`revocation.audit.test.ts`, `it.fails`) | **Sí** (§5.4: decisión 8 aprobada; B9-06) | Abierto. Corrección del autor: comprobar `require_role` antes de devolver `earlier_result` en las 14 funciones, con prueba que lo reproduzca y la regresión de D-KIT-034. Al corregirse, las 3 `it.fails` fallarán y se pasarán a `it` |
| A-01 | Bajo | `audit_logs.chain_id → audit_chains(id)` no incluye `tenant_id`. Con `postgres` y los disparadores desactivados se acepta un registro de A en la cadena de B. Mitigación: solo `saas_guard` escribe, vía `append_audit`, y `verify_chains(true)` lo detecta | Sí, mientras el punto 7 siga en `FAIL`; corregir o aceptar expresamente | Abierto |
| A-03 | Bajo (cobertura) | Ninguna prueba de la batería detecta B4-08 (quitar el escuchador de errores de la conexión prestada). La mitigación funciona (`cut-connection.audit.test.ts`) | No | Abierto. Propuesta: integrar la prueba del auditor en la batería |

**Observaciones (no son hallazgos):**
- La regla de límites es una búsqueda de texto (punto 13).
- La guía local no menciona el límite de inicios de sesión.
- Detecciones por 500 en B5-05 y B5-07.
- Sin red no se puede ejecutar `pnpm check` en Linux.
- `cut-connection.audit.test.ts` falló una vez a nivel de archivo (sus 2 pruebas, omitidas) en una corrida conjunta, después de ajustar las pruebas al linter. El filtro de la salida ocultó la causa. Después pasó 2 veces sola y 1 en la corrida conjunta completa (`24-suite-auditor.txt`). Queda como fallo intermitente no explicado de una prueba del auditor, no del producto [INFERENCE]: si se integra, conviene repetirla varias veces.

## 8. Riesgos residuales

| Riesgo | Estado tras la auditoría | Residual |
|---|---|---|
| R01 Acceso cruzado entre tenants | Controles verificados: RLS y FORCE, foráneas con comercio salvo A-01, contexto centralizado, rutas sin acceso cruzado | Riesgo 1 (SQL arbitrario con `saas_app` fija cualquier comercio: observado en el punto 5); A-01 |
| R02 Autorización incorrecta | Matriz verificada en las 39 rutas; revocación concurrente correcta; sesiones y segundo factor correctos | A-02. La matriz vive en el código y `guard` solo vuelve a comprobar el rol de las capacidades sensibles [DOC, F1-B6 §2]. Quien pide soporte podría aprobarlo con otra cuenta Owner [DOC, F1-B6] |
| R04 Sobreventa e inconsistencias de inventario | Ajustes atómicos bajo concurrencia, sin negativos, reconciliación que detecta alteraciones | Las reservas y los pedidos no forman parte de Fase 1: la sobreventa en el checkout no está probada [INFERENCE] |
| Riesgo 1 (SQL arbitrario con `saas_app`) | Residual **alto**, aceptado para el MVP; condiciones 2 a 8 en `PASS` | Condición 9 abierta; revisión obligatoria antes de producción |

La aceptación de cada uno es tuya (B9-11).

## 9. Secretos y datos personales (B9-12)

**Declaración:** el auditor no abrió ni imprimió ningún archivo de secretos. Los `.env*` (salvo `.env.example`) y `.checkpoints/` solo se listaron por nombre y se borraron sin abrirlos. No se leyó ninguna contraseña generada: el guion de dos comercios las recibe en memoria y no las escribe (`scripts/local-two-tenants.mjs.txt`). No se tocó `saas-dev-pg18` ni sus `.env` en `C:\saas-comercios`.

**Inspección de los registros antes de guardarlos:** los 69 archivos del commit (`f1-audit-20261213/`, el informe y las pruebas nuevas), con búsquedas de:
- URL con credencial;
- `password=` o `PASSWORD=`;
- `session_token=` y cookies de Better Auth;
- `Bearer`;
- `otpauth://` y `secret=` en base32;
- claves privadas;
- variables de secreto de autenticación;
- dominios de correo reales;
- cualquier dirección de correo.

**Resultado:**
- Sin credenciales, tokens, claves ni secretos.
- Un fragmento de token de sesión de prueba, que aparecía en un mensaje de aserción de `pnpm defects`, se sustituyó por `[REDACTADO]` en `09-defects-corrida.txt` y `10-defects-informe.{md,json}`. Se borró también `.defects/`, que contenía el original.
- Los únicos correos son sintéticos: `@prueba.invalid` y `@auditoria.invalid`.
- Los identificadores son UUID generados en las pruebas.
- No hay datos personales.
