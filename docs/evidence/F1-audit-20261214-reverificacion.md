# Auditoría separada de Fase 1 — Reverificación de las correcciones (paso 5)

- **Mandato:** [F1-B9-MANDATO-REVERIFICACION.md](../execution/F1-B9-MANDATO-REVERIFICACION.md), con el [mandato original](../execution/F1-B9-MANDATO-AUDITOR.md) vigente.
- **Quién:** el auditor de cierre, en una sesión separada del autor. Es una **auditoría separada**, no independiente: otro contexto del mismo tipo de modelo, con los mismos límites que el informe anterior ([F1-audit-20261213-cierre.md](F1-audit-20261213-cierre.md), §1).
- **Commit de cierre auditado:** `ead4e2e`. **Paquete:** `b0c470d`, rama `fix/f1-b9-hallazgos`. **Rama del auditor:** `audit/f1-p5`, creada desde `b0c470d` en `C:\saas-audit-f1`.
- **Fecha:** 2026-12-14.
- **Registros:** [f1-audit-20261214-p5/](f1-audit-20261214-p5/).

## Resumen

1. **A-02 y A-04 están corregidos.** Las 19 funciones de `guard` comprueban la autorización vigente antes de devolver una repetición. Lo demostré en los tres casos de revocación y con los cinco puntos de B9-06, **confirmando** la transacción de la repetición (la prueba del autor la revierte).
2. **A-01 está corregido** para el caso que describía: un registro de un comercio ya no puede pasar a la cadena de otro. **Queda un resto, A-06 (bajo, no bloquea):** los registros con comercio nulo pueden cruzar entre la cadena de plataforma y la de un comercio sin que lo impida ninguna foránea; `verify_chains` lo detecta.
3. **A-03 está corregido:** la batería detecta B4-08 por su aserción, en unos 6 s.
4. **`accept_invitation` es A-05 (bajo).** Repetir la aceptación con el mismo identificador devuelve `true` sin volver a comprobar el estado del usuario, de su membresía ni del comercio. Incumple la decisión 8 tal como está aprobada. No hay mutación ni datos expuestos. **Bloquea por §5.4 mientras la regla aprobada sea esa:** se cierra corrigiéndolo o con tu decisión sobre la regla de esta función.
5. **Regresión:**
   - `pnpm test:db`, 3 × 717/717;
   - `pnpm defects`, 289 casos clasificados y 263/263 aplicables detectados por su prueba esperada;
   - `pnpm check`, Windows 106 + 3 omitidas por diseño en win32, y **Linux 109/109**, con la descarga que autorizaste;
   - mis pruebas, 167/167.
6. **Ningún hallazgo crítico ni alto.** Siguen abiertos O-001 y tu decisión sobre los riesgos residuales (B9-11).

## 1. Comprobaciones previas (§2 del mandato)

| Comprobación | Resultado |
|---|---|
| Solo `docs/` cambia entre `ead4e2e` y `b0c470d` | Sí: `git diff --stat ead4e2e b0c470d -- . ":(exclude)docs"` vacío |
| Hash de las fuentes normativas | `b9e282fe86374427e7d2f86f4fd0dbc55731772d1505eac128c1193f9c0e9f3e`: coincide. Entre `3993a60` y `b0c470d` no cambia ningún archivo de `docs/architecture/source` ni de `prompts` |
| Diff fuera de `docs/` desde `3993a60` | 33 archivos: 14 son míos (`audit/f1`, traídos sin cambios por `a8c0b45`) y 21 del autor. Todos se corresponden con §3 del mandato. No los nombra §3, pero son coherentes con él: `db/test/audit.test.ts` (prueba de A-01), `db/test/isolation.test.ts` (34 → 35 foráneas), `defects/model.ts` y `defects/cases/index.ts` (bloque B9), y `package.json`, `tsconfig.json` y las tres configuraciones de Vitest (`test:audit`). Es una diferencia menor de documentación, no un hallazgo |
| Mis archivos modificados por el autor | `revocation.audit.test.ts`: solo las 3 `it.fails` pasan a `it`, más el comentario. `cross-tenant-fk.audit.test.ts`: solo la lista de aceptadas pasa a `[]`, más el comentario |
| `pnpm test:audit` incluye mis pruebas | Sí: los 13 archivos de prueba (más el auxiliar `narrow.ts`; §3 habla de «14 pruebas»). `vitest.db.config.ts` excluye `**/audit/**`, que no deja fuera `db/test/audit.test.ts` |
| Dependencias | Entre `3993a60` y `ead4e2e` solo cambia el script `test:audit`. Lockfile sin cambios |

## 2. Entorno y qué se ejecutó

- **Equipo:** Windows 11, Node 26.15.0 y pnpm 12.29.0 (`spikes/f1-riesgos/env.sh`), Docker 29.1.3, PostgreSQL 18 en `saas-test-pg18` (lo crea y borra cada corrida).
- **Instalación:** `pnpm install --frozen-lockfile --offline`, desde el almacén local.
- **Linux:** `node:26.15.0-alpine`, árbol de `ead4e2e` obtenido con `git archive` (sin `.git`), montado en solo lectura y copiado dentro, **sin el socket de Docker**.
  - Con tu autorización expresa en esta sesión (la misma descarga que D-KIT-054, punto 4), dentro del contenedor se descargaron `pnpm@12.29.0` (el de `packageManager`) y las dependencias del lockfile tal como está, incluidos los binarios musl.
  - El hash del lockfile es igual antes y después.
  - Sin `apk`, sin `git` y sin `pnpm audit`.
  - El autor no documentó cómo obtuvo `pnpm` en el contenedor; yo lo descargué con `npm i -g pnpm@12.29.0`.

| Qué | Resultado | Registro |
|---|---|---|
| Prueba nueva `db/test/audit/p5.audit.test.ts` (inventario, 19 funciones con commit, `accept_invitation`, registros de plataforma) | 85/85 | `21-p5-sola.txt`, `10`–`13` |
| `pnpm test:audit`: mis 13 archivos anteriores y el nuevo | 167/167. La evidencia que reescriben mis pruebas antiguas se copió a `rehechas-20261213/`, y la carpeta del 13 se restauró sin cambios | `20-test-audit.txt`, `rehechas-20261213/` |
| `pnpm test:db`, tres pasadas | 3 × 717/717 (33 archivos) | `31`–`33` |
| `pnpm defects` completo | 289 clasificados; 263/263 aplicables detectados por la prueba esperada | `40-defects.txt` |
| `pnpm check` en Windows | Lint, build y tipos correctos; 106 pasan y 3 omitidas (`tests/processes.test.ts`, `skipIf(win32)`), igual que en mi auditoría anterior | `50-check-windows.txt` |
| `pnpm check` en Linux | Lint correcto; 109/109 | `51-check-linux.txt` |

**Omitido:** `pnpm test:db` sobre Linux (decisión 7). Es una omisión, no un resultado.

**Incidencias:**
- **Mi prueba nueva no pasaba el linter.** El primer `pnpm check` en Windows falló en `p5.audit.test.ts` por aserciones de tipo. La ajusté con `nth()`, sin cambiar lo que comprueba, y la volví a ejecutar (85/85) antes del `pnpm check` registrado.
- **El equipo se reinició durante la sesión**, con Docker parado.
  - A tu petición, arranqué Docker Desktop.
  - `saas-dev-pg18` conserva su Id y su `StartedAt` (`2026-12-13T17:52:39Z`). Quedó parado por el reinicio, sin política de reinicio, y no lo arranqué (`00-entorno.txt`).
  - La auditoría no lo usó en ningún momento.
- **Corrección de mi informe anterior:** su corrida conjunta de «13 archivos de base, 128 pruebas» incluyó por error `db/test/audit.test.ts`, del producto, porque el filtro `db/test/audit` también coincide con ese archivo. Mis pruebas eran 12 archivos de base y 1 unitario, con 81 + 3 pruebas. Ahora el archivo del producto tiene 48 pruebas: 47 + 1 de A-01.

## 3. Estado de los hallazgos

| ID | Severidad | Estado | Evidencia |
|---|---|---|---|
| A-02 | Medio | **Cerrado** | Las 14 funciones tienen `require_role` antes de `IF v_done.id IS NOT NULL` (diff leído). Reproducción original: `rehechas-20261213/18-revocacion.txt`, servidor en los 3 casos → `GD003`, nada devuelto. Prueba nueva con commit: `11-repeticion-19-funciones.txt` |
| A-04 | Medio (mismo defecto que A-02) | **Cerrado** | Las 5 funciones (`change_member`, `update_tenant`, `create_invitation`, `revoke_invitation`, `decide_support`): `require_role` antes de buscar la repetición. Los tres casos y los cinco puntos: `11-*` |
| A-01 | Bajo | **Cerrado** para registros con comercio | `0012` (clave `(tenant_id, id)`) y `0013` (foránea compuesta). Intento real: `23503 audit_logs_chain_tenant_fkey` (`rehechas-20261213/15-foraneas-intentos.txt`). Detectado como B9-19 en `pnpm defects` |
| A-03 | Bajo (cobertura) | **Cerrado** | `db/test/cut-connection.test.ts` en la batería. B4-08 se detecta en 6 s con «escuchadores de error en la conexión prestada: expected +0 to be 1». Además observa que la conexión cortada se devuelve marcada para destruir |
| **A-05** | **Bajo** | **Abierto**; bloquea por §5.4 mientras la regla aprobada sea la decisión 8 | Ver §3.1 |
| **A-06** | **Bajo** | **Abierto**; no bloquea | Ver §3.2 |

### 3.1 A-05: `accept_invitation` devuelve `true` al repetir sin comprobar el estado vigente

- **Punto:** 9 y B9-06; decisión 8.
- **Descripción:** en `guard.accept_invitation` (`db/admin/guard-functions.sql:381-383`), la búsqueda del registro `invitation.accepted` con el mismo identificador de operación devuelve `true` antes de `usable_invitation`, del estado del usuario (`user_states`) y del de la membresía. Una aceptación nueva sí comprueba todo eso.
- **Reproducción:** `p5.audit.test.ts`, bloque «accept_invitation» (`12-accept-invitation.txt`).
  - Tras aceptar, se suspende al usuario, se revoca o suspende su membresía o se suspende el comercio. La repetición con el mismo identificador devuelve `true` en los 4 casos, sin mutación.
  - **Control:** con el usuario o el comercio suspendidos antes de la primera aceptación, devuelve `false` y no crea membresía. La comprobación existe, pero la repetición la salta.
- **Por qué incumple la decisión 8:** su texto es general: «la autorización vigente debe comprobarse antes de devolver el resultado de una operación idempotente previamente ejecutada». `true` es ese resultado.
- **Clasificación: bajo** (ENT-007 §9):
  - Lo devuelto es un booleano sobre un acto de la propia persona: no hay datos protegidos ni de otro comercio.
  - No hay segunda mutación, y la membresía queda como la dejó la revocación.
  - El identificador lo genera el servidor en cada petición (`randomUUID()` fuera de `withRetries`, `packages/db/src/tenant-administration.ts:186-189`). Por eso la repetición solo ocurre dentro de los reintentos de una misma petición, y la API respondería «aceptada» a alguien revocado en esa ventana.
  - Entrar después se deniega (punto 9).
- **Bloquea:** sí, por §5.4, como A-02: muestra que una regla aprobada no se cumple. D-KIT-055 deja la regla de esta función a tu decisión.
- **Qué lo cerraría:**
  - **(a) Corregirlo:** al repetir, comprobar el estado del usuario y de la membresía y que el comercio sea operable, antes de devolver `true`, con una prueba de regresión y su defecto en `pnpm defects`.
  - **(b) Tu decisión** de que la aceptación repetida queda fuera de la decisión 8 o sigue otra regla, registrada en el DECISION_LOG.

### 3.2 A-06: los registros con comercio nulo pueden cruzar entre cadenas

- **Punto:** 7.
- **Descripción:** `0013` conserva `audit_logs_chain_id_fkey (chain_id)` para los registros de plataforma. Con `MATCH SIMPLE`, la foránea compuesta no se comprueba si `tenant_id` es nulo.
- **Reproducción:** con `postgres` y los disparadores de usuario desactivados, las foráneas aceptan estos tres cambios (`13-registros-plataforma.txt`):
  - mover un registro de plataforma a la cadena de un comercio;
  - poner a nulo el comercio de un registro y moverlo a la cadena de plataforma;
  - poner a nulo el comercio de un registro dentro de su cadena.

  `verify_chains(true)` detecta los tres: `missing_record` en los dos primeros y `altered_record` en el tercero.
- **Clasificación: bajo.** Es la misma vía y la misma mitigación que A-01:
  - requiere el administrador de PostgreSQL;
  - solo `saas_guard` escribe, mediante `append_audit`;
  - la verificación lo detecta.

  Además, no lleva datos de un comercio a otro.
- **Bloquea:** no. El punto 7 protege que una fila de A no apunte a un padre de B, y eso se cumple en todas las relaciones (§4).
- **Qué lo cerraría:** una restricción que no dependa de los disparadores, por ejemplo una foránea sobre una columna generada `coalesce(tenant_id, <uuid fijo de plataforma>)` en las dos tablas. O tu aceptación expresa.

## 4. Puntos que cambian de estado

| # | Antes | Ahora | Evidencia |
|---|---|---|---|
| 7 Relaciones cruzadas | `FAIL` (A-01) | **`PASS`** | Un intento real por relación: todas rechazadas con 23503, también `audit_logs → audit_chains`, rechazada por `audit_logs_chain_tenant_fkey` (`rehechas-20261213/15-*`, `catalogo/foraneas.txt`). Los registros de plataforma se siguen escribiendo en su cadena (`access.denied` y `tenant.chain_created`, con comercio nulo) y `verify_chains(true)` no da problemas (`13-*`). Resto: A-06, bajo |
| 9 Revocación y suspensión | `FAIL` (A-02) | **`FAIL` solo por A-05** | En las 19 funciones, con el identificador del servidor: GD003 en los 3 casos (57/57), con commit, y los cinco puntos (`11-*`). La clave del cliente y la vía del producto siguen correctas, igual que V1 y V2 (`rehechas-20261213/18-*`) |
| 17 `pnpm check` | Windows `PASS`; Linux `NOT DEMONSTRATED` | **`PASS`** en Windows y en Linux | `50-*`, `51-*`. Omisión de `test:db` en Linux registrada |
| 18 Tres pasadas de `test:db` | `PASS` (639) | `PASS` | 3 × 717/717 |
| 19 `pnpm defects` | `PASS` | `PASS` | 263/263. B4-08 ahora aplicable y detectado por su prueba. B9-00 a B9-18 los detecta el caso «membresía revocada» de su función: con el defecto, la repetición devuelve el resultado (p. ej. `{ result: 'ok', returned: 2 }`) en lugar de `GD003`, así que observan la propiedad. B9-19 quita la foránea y su prueba observa que la fila se acepta |

**Búsqueda propia de repeticiones** (punto 9 del mandato, §4.1): `10-inventario-repeticiones.txt` recorre `pg_proc` de una base nueva y encuentra **28 funciones** de `guard` que repiten por identificador de operación. `access` no tiene ninguna.

| Funciones | Qué precede a la repetición | Valoración |
|---|---|---|
| Las 19 de A-02 y A-04, y `close_support_grant` | `require_role` | Correctas |
| `create_tenant`, `set_tenant_state`, `request_support`, `set_user_state` | `require_platform_admin` | Correctas |
| `begin_account_operation` | Lista cerrada por credencial (`session_user`, el actor es el propio usuario) y `require_platform_admin` si hay actor de plataforma | Correcta |
| `finish_account_operation` | Ligada a la credencial de origen (`o.origin = session_user`) | Correcta (lectura manual) |
| `begin_invited_account` | Invitación utilizable y correo, antes de la repetición | Correcta (lectura manual; mi heurística la marcó «sin comprobación» porque no usa ninguna de las funciones de autorización que busca) |
| `accept_invitation` | Ninguna | A-05 |

**Observación:** en `decide_support`, el `SELECT … FOR NO KEY UPDATE` de la solicitud va antes de `require_role`. No devuelve nada ni cambia el resultado, así que no es un hallazgo.

**Observación sobre la prueba del autor:** `db/test/retry-authorization.test.ts` revierte la transacción de la repetición también en el control sin revocar. «Sin segunda auditoría» se cumple ahí por construcción, así que no observa una escritura duplicada. Mi prueba confirma la transacción y compara una instantánea de todas las tablas del comercio. Se recomienda lo mismo en la del autor; no cambia el resultado.

## 5. Criterios B9-01 a B9-13

| ID | Estado | Motivo |
|---|---|---|
| B9-01 | `FAIL` | Falla la condición de salida «revocación impide operaciones nuevas», por A-05 (§6) |
| B9-02 | `PASS` | 3 × 717/717 |
| B9-03 | **`PASS`** | Windows y Linux (`node:26.15.0-alpine`, sin el socket de Docker). La omisión de `test:db` en Linux queda registrada |
| B9-04 | `PASS` | 289 clasificados, 263/263 aplicables detectados; revisión en §4, punto 19 |
| B9-05 | `PASS` | `closed-list.audit.test.ts` y `catalog.audit.test.ts` pasan sobre `ead4e2e`: lista cerrada sin cambios |
| B9-06 | `FAIL` solo por A-05 | En las 19 funciones y los dos mecanismos se cumplen los cinco puntos, con commit (`11-*`, `rehechas-20261213/18-*`). En `accept_invitation` falla el (1). Pasa a `PASS` si A-05 se corrige o si decides que la regla no aplica ahí |
| B9-07 | `PASS` | Condiciones 2 a 8 del riesgo 1 en `PASS`; la 9, abierta para producción |
| B9-08 | `FAIL` | Ningún hallazgo crítico ni alto. A-05 muestra que la decisión 8 no se cumple en una función; por §5.4 bloquea hasta tu decisión o su corrección |
| B9-09 | `FAIL` | O-001 abierto; no corresponde al auditor |
| B9-10 | `PASS` (anterior, no reevaluado) | El punto 14 se demostró sobre `3993a60`. Desde entonces, cada base de prueba aplica `0001` a `0013` desde cero (717 × 3). La base local aislada no se rehízo: no lo pide el mandato de reverificación |
| B9-11 | `NOT DEMONSTRATED` | Falta tu decisión sobre los riesgos residuales |
| B9-12 | `PASS` | §8 |
| B9-13 | `PASS` | Lockfile y dependencias sin cambios desde `3993a60`; en Linux, el lockfile se instaló con `--frozen-lockfile` y su hash no cambió |

## 6. Condiciones de salida

| Condición de salida de Fase 1 | Estado | Base |
|---|---|---|
| Dos tenants creados en entorno local/test | `PASS` | Informe anterior, punto 1 |
| Usuarios/membresías y permisos correctos | `PASS` | Puntos 2, 8 y 10 |
| Consultas, mutaciones y relaciones aisladas | **`PASS`** | Puntos 3, 5 y 7 (A-01 cerrado; A-06 bajo, sin acceso cruzado entre comercios) |
| RLS probado con rol de aplicación real | `PASS` | Puntos 3 y 5 |
| Manipulación de tenant/IDs no permite acceso cruzado | `PASS` | Punto 6 (`routes.audit` y `platform.audit` pasan sobre `ead4e2e`) |
| Revocación/suspensión impide operaciones nuevas | `FAIL` solo por A-05 | Operaciones nuevas impedidas; repeticiones correctas en las 19 funciones; `accept_invitation` devuelve `true` al repetir |
| Categorías, productos/variantes e inventario dentro del tenant | `PASS` | Puntos 12, 6 y 8 |
| Migraciones reproducibles y pruebas ejecutables | `PASS` | Puntos 14, 17 y 18 |
| Auditoría independiente de aislamiento y evidencia guardada | `PASS` como «auditoría separada» | Este informe y el anterior |

**Riesgo 1:** sin cambios. Las condiciones 2 a 8 siguen en `PASS`, y mis pruebas de catálogo, contexto y límites pasan sobre `ead4e2e`. La 9 sigue abierta para producción, y la 1 pendiente de tu revisión.

## 7. Riesgos residuales

Sin cambios respecto del informe anterior, salvo:
- **R01:** A-01 cerrado; A-06 añadido.
- **R02:** A-02 cerrado; A-05 añadido.

No acepto ninguno: es decisión tuya (B9-11).

## 8. Secretos y datos personales (B9-12)

**Declaración:**
- No abrí ni imprimí archivos de secretos (`.env*` salvo `.env.example`, `.checkpoints/`, claves ni credenciales). La copia de trabajo no tiene `.env`.
- El árbol de Linux se generó con `git archive`, que no incluye ningún `.env`.
- No usé `saas-dev-pg18` ni ningún contenedor que no creara yo. Los míos, `saas-test-pg18` (de cada corrida) y `saas-audit-linux` (`--rm`), ya no existen.

**Inspección de los registros antes de guardarlos:** los 23 archivos de `f1-audit-20261214-p5/`, este informe y la prueba nueva. Busqué:
- URL con credencial;
- `password=` y `POSTGRES_PASSWORD=`;
- `session_token=` y cookies;
- `Bearer`;
- `otpauth://` y `secret=` en base32;
- claves privadas;
- variables de secreto de autenticación;
- direcciones de correo;
- cadenas hexadecimales de 32 caracteres;
- rutas con el nombre de usuario.

**Resultado:**
- **`40-defects.txt`, caso B5-30:** el mensaje de aserción contenía un fragmento de token de sesión de prueba. Se sustituyó por `[REDACTADO]`, como hizo el autor. El informe `.defects/` original queda fuera de Git (está en `.gitignore`) y no se incluye.
- **`21-p5-sola.txt`:** un intento fallido con Docker parado imprimió la contraseña generada del contenedor de pruebas desechable. Se redactó y después el archivo se reemplazó por la corrida válida; ningún registro guardado la contiene.
- **Correos:** solo aparecen los de prueba `<uuid>@prueba.invalid`, a veces truncados en los mensajes de aserción.
- **Rutas:** no hay ninguna con el nombre de usuario.

## 9. Qué necesita tu decisión

1. **A-05:** corregirlo, o decidir la regla de `accept_invitation`. De eso dependen B9-06, B9-08, el punto 9 y la condición de salida de revocación.
2. **A-06:** corregirlo o aceptarlo (bajo, no bloquea).
3. **Siguen abiertos:** O-001 (B9-09), los riesgos residuales (B9-11), y la revisión humana de los cambios de autorización (A-02 y A-04) y de las migraciones `0012` y `0013` antes de integrar.
