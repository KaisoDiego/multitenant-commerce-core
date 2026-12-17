# Auditoría separada de Fase 1 — Reverificación limitada de A-05

- **Mandato:** [F1-B9-MANDATO-REVERIFICACION-A05.md](../execution/F1-B9-MANDATO-REVERIFICACION-A05.md). Siguen vigentes el [mandato original](../execution/F1-B9-MANDATO-AUDITOR.md) y el de la [primera reverificación](../execution/F1-B9-MANDATO-REVERIFICACION.md).
- **Quién:** el auditor de cierre, en una sesión separada del autor. Es una **auditoría separada**, no independiente, con los mismos límites que los informes anteriores.
- **Commit de cierre auditado:** `5c89a52`. **Paquete:** `d8d2400`, rama `fix/f1-b9-hallazgos`. **Rama del auditor:** `audit/f1-p5b`, creada desde `d8d2400` en `C:\saas-audit-f1`.
- **Fecha:** 2026-12-14.
- **Registros:** [f1-audit-20261214-p5b/](f1-audit-20261214-p5b/).
- **Informe anterior:** [F1-audit-20261214-reverificacion.md](F1-audit-20261214-reverificacion.md). Este informe solo recoge lo que cambia respecto de él. A-06 no se reevalúa (D-KIT-056, punto 2).

## Resumen

1. **A-05 está cerrado.** Al repetir con el mismo identificador, `accept_invitation` devuelve `false` y no escribe nada en los 4 casos. En el control devuelve `true` y tampoco escribe.
   - Una aceptación nueva sigue funcionando.
   - La respuesta sigue el estado vigente: tras una reactivación con otra invitación, la repetición original vuelve a dar `true`, y `false` si se revoca otra vez.
   - Cada una de las tres comprobaciones es necesaria: quitar cualquiera hace fallar justo los casos que la necesitan.
2. **El control nuevo del autor detecta una repetición confirmada que escribe**, si escribe en una tabla con `tenant_id`. **Nuevo A-07 (bajo, no bloquea):** no la detecta si escribe en `app.tenants`, que no tiene esa columna. Mi prueba anterior tiene el mismo hueco.
3. **El nuevo orden de `operations.test.ts` comprueba lo mismo, y el diagnóstico del reloj se sostiene.** El reloj de la máquina virtual de Docker retrocedió 407 veces, hasta 1453 ms.
4. **Regresión: el cierre de `5c89a52` no es reproducible en este equipo.**
   - `pnpm test:db`: 2 de 3 pasadas limpias.
   - `pnpm defects`: la corrida base falló, así que no se ejecutó ningún caso.
   - Las dos fallas son de pruebas que no cambiaron, y las explica el mismo retroceso del reloj. Lo demostré para la reconciliación (§4). **Nuevo A-08 (bajo):** varias pruebas dependen del reloj de pared.
   - `pnpm check` pasa en Windows y en Linux, y `pnpm test:audit` da 178 de 178.
5. **Ningún hallazgo crítico ni alto.** B9-02 queda en `FAIL` por tu decisión en esta sesión (opción 2: no repetir las pasadas). B9-04 queda en `NOT DEMONSTRATED`.

## 1. Comprobaciones previas (§2 del mandato)

| Comprobación | Resultado |
|---|---|
| Solo `docs/` cambia entre `5c89a52` y `d8d2400` | Sí: `git diff --stat 5c89a52 d8d2400 -- . ":(exclude)docs"` sale vacío. En total cambian 14 archivos, todos en `docs/` |
| Hash de las fuentes normativas | `b9e282fe86374427e7d2f86f4fd0dbc55731772d1505eac128c1193f9c0e9f3e`: coincide |
| Fuera de `docs/` entre `b0c470d` y `5c89a52` | 7 archivos: `p5.audit.test.ts` es mío (merge `42c0edc`) y el resto corresponde a §3 del mandato. Por commit: `3b122a1` toca la SQL, el `.lock.json`, `retry-authorization.test.ts`, `b9.ts` y `p5.audit.test.ts`; `f57183c` toca `tests/processes.test.ts`; `5c89a52` toca `apps/api/test/db/operations.test.ts`. Entre mi `b57606f` y `5c89a52` no cambia nada más |
| Mi archivo modificado por el autor | `p5.audit.test.ts`: un solo bloque de 2 líneas (línea 235). Cambia el comentario y `expect(replay).toBe("true")` pasa a `"false"` |
| Lockfile | Sin cambios: el hash es `2e3f4d7a…7b438`, igual en Linux antes y después de instalar |

## 2. Entorno y qué se ejecutó

- **Equipo:** Windows 11 Pro (compilación 26300), Ryzen 5 5500 y 16 GB de RAM.
- **Herramientas:** Node 26.15.0 y pnpm 12.29.0 (`spikes/f1-riesgos/env.sh`); Docker 29.1.3 con backend WSL2, limitado por `.wslconfig` a 8 CPU y 7 GB.
- **Base de datos:** PostgreSQL 18 en `saas-test-pg18`, que crea y borra cada corrida.
- **Carga del equipo:** durante la sesión había 1,3 GB de RAM libre. Una de mis consultas tardó 58 minutos en devolver el resultado, sin causa establecida.
- **Linux:** como en la reverificación anterior. Se usa `node:26.15.0-alpine` con el árbol de `5c89a52` obtenido con `git archive`, montado en solo lectura y copiado dentro, **sin el socket de Docker**.
  - Con tu autorización expresa en esta sesión, la misma descarga que D-KIT-054, punto 4, se descargaron `pnpm@12.29.0` (`npm i -g`) y las dependencias del lockfile tal como está.
  - Sin `apk` y sin `git`.
- **Mutaciones:** se aplican con el mecanismo de `pnpm defects` (`DEFECT_SQL`, `CREATE OR REPLACE` como `saas_guard`) solo en las bases desechables. No se modificó ningún archivo existente.

| Qué | Resultado | Registro |
|---|---|---|
| `db/test/audit/p5b.audit.test.ts` (A-05) | 7 de 7 | `20` |
| Bloque A-05 del autor y mi `p5`, sin mutar | 5 de 5 y 6 de 6 | `21`, `21b` |
| 6 mutantes (§3.2) | M1, M3 y M4a/b/c detectadas; M2 no | `22-*`, `mutantes/` |
| `pnpm test:db`, tres pasadas | 722/722, **721/722** y 722/722 | `30` |
| Demostración del reloj en la reconciliación (`p5b-clock.audit.test.ts`) | 2 de 2 | `35` |
| Vigilante del reloj | 407 retrocesos, el mayor de 1453 ms | `36` |
| `pnpm defects` completo | 290 casos clasificados; anclajes y clases correctos. **La corrida base falla** (711 pruebas, 1 fallo) y no se ejecutó ningún caso | `40`, `41` |
| `pnpm check` en Windows | Lint, build y tipos correctos; 106 pasan y 3 se omiten por diseño en win32 | `50` |
| `pnpm check` en Linux | 109/109 | `51` |
| `pnpm test:audit` | 16 archivos, 178/178 | `60` |

**Incidencias:**

- **Mi primer `pnpm check` en Windows falló por mi script** `audit/p5b/mutants.mjs`: el linter rechazaba sus tipos.
  - Lo pasé a TypeScript y lo moví, con los otros dos scripts, a `db/test/audit/p5b/`. `audit/` no entra en `tsconfig.json`, que no puedo cambiar.
  - Las mutantes que genera son idénticas byte a byte (`diff -r`). El `check` registrado es el posterior.
- **`pnpm test:audit` y mi `p5` reescriben los registros de mis informes anteriores.** Después de cada corrida los restauré con `git restore`, así que quedan sin cambios en esta rama. La salida nueva de A-05 de `p5` está en `21b`.

## 3. A-05 y los cambios de las pruebas del autor

### 3.1 A-05: cerrado

**Código** (`db/admin/guard-functions.sql:383-389`):

- La repetición devuelve `NOT EXISTS (user_states con estado distinto de active) AND EXISTS (membresía activa JOIN comercio activo)`.
- Es la misma condición que `require_role`, sin el rol. El `.lock.json` cambia solo en `accept_invitation` y en el hash del script. La instalación lo compara en cada base de prueba y no falló.
- La comprobación del usuario por `NOT EXISTS` equivale al `JOIN` de `require_role`. `lock_users` crea la fila si falta, y en una repetición ya existe, así que no se escribe nada.
- Las filas del usuario, del comercio, de las membresías y de la invitación se bloquean antes de la repetición.

**Pruebas:**

| Caso | Repetición | Sin escribir nada (huella completa) | Registros `invitation.accepted` | Cadenas |
|---|---|---|---|---|
| Usuario suspendido | `false` | Sí | 1 | Sin problemas |
| Membresía revocada | `false` | Sí | 1 | Sin problemas |
| Membresía suspendida | `false` | Sí | 1 | Sin problemas |
| Comercio suspendido | `false` | Sí | 1 | Sin problemas |
| Control sin cambios | `true` | Sí | 1 | — |

- **Huella:** todas las tablas base de `app` con `tenant_id`, la fila de `app.tenants`, el estado del usuario y la cadena de plataforma.
- **Aceptación nueva:** devuelve `true`, crea la membresía `operator/active`, deja la invitación `accepted` por ese usuario, escribe un solo registro y las cadenas quedan sin problemas.
- **Reactivación:**
  - Revocada, la repetición original da `false`.
  - Una segunda invitación aceptada da `true` y deja la membresía activa. La repetición original pasa a dar `true`.
  - Revocada otra vez, las dos repeticiones dan `false` y no escriben.
- **Lo mismo en mi `p5` y en el bloque del autor** (`21`, `21b`). En `p5` sigue el control de la primera aceptación: con el usuario o el comercio ya suspendidos, devuelve `false` y no crea membresía.

**Cada comprobación observa su propiedad** (`22-mutante-M4*`):

| Mutante | Qué hace | Lo detectan el autor, `p5` y `p5b` |
|---|---|---|
| M4a | Quita la comprobación del usuario | Solo «usuario suspendido» |
| M4b | Quita el estado de la membresía | «Membresía revocada» y «suspendida», y en `p5b` la reactivación |
| M4c | Quita el estado del comercio | Solo «comercio suspendido» |

**B9-20:** su defecto revierte la corrección entera. Contiene los tres casos de M4, así que su prueba esperada («membresía revocada…») lo detectaría. **No se demostró con `pnpm defects`**, porque su corrida base falló (§4).

### 3.2 El control de repeticiones del autor

**Cambio:** el control sin revocar ahora confirma la repetición (`commit`) y compara la huella de todas las filas del comercio en las tablas de `app` con `tenant_id`. Con eso queda atendida mi observación anterior de que la prueba revertía la transacción.

| Mutante | Qué escribe la repetición | Resultado |
|---|---|---|
| M1, `change_member` | `memberships.updated_at` | **Detectada** por el control del autor, solo por la huella (la auditoría sigue en 1), y por el mío |
| M3, `accept_invitation` | `memberships.updated_at` | **Detectada** en los 5 casos del autor, en los 5 de `p5` y en 6 de 7 de `p5b` |
| M2, `update_tenant` | `app.tenants.updated_at` | **No detectada**, ni por el control del autor ni por el mío de `p5` → A-07 |

### 3.3 `operations.test.ts` y el reloj

- **El cambio solo afecta al orden de la lista.** La lista pasa de ordenarse por `created_at` a ordenarse por el número de su registro «started». Las aserciones no cambian.
- **Ese número sigue el orden real.** `audit_operation` escribe con comercio nulo, es decir, en la cadena única de plataforma, que `append_audit` bloquea (`FOR NO KEY UPDATE`).
- **Si una operación tuviera dos registros «started»**, la subconsulta fallaría con un error visible: no ocultaría nada.
- **Las 3 pasadas de `test:db` pasaron** `operations.test.ts`.
- **Vigilante del reloj** (`node:26.15.0-alpine`, sin montajes, `--network none`, `Date.now()` cada 5 ms, durante unos 100 minutos):
  - 407 retrocesos, el mayor de **1453 ms**, por encima de los 870 ms del autor;
  - durante la carga de `test:db`, siguen un patrón regular: cada ~29 s, unos 480 ms y enseguida unos 670 ms;
  - el reloj de pared terminó 260 s por detrás de `performance.now()`. Incluye el periodo en que el equipo estuvo detenido, así que no lo tomo como medida de la deriva.
- **El diagnóstico del autor se sostiene.** Además, el mismo mecanismo explica las dos fallas nuevas (§4).

### 3.4 Registro 20 de mi reverificación anterior

**El autor tiene razón.**

- Mi registro 20 dice «commit `b0c470d` + `p5.audit.test.ts`». Corrió a las 07:43 sobre una copia de trabajo de `p5` sin commit, que no se conserva.
- La versión confirmada (`26e1ee8`, y la de `5c89a52`) tiene 85 pruebas: «85» en las corridas filtradas de `22-*`.
- `pnpm test:audit` da 178 con mis 9 pruebas nuevas, así que sin ellas son **169**.
- Corrijo mi informe anterior: con los archivos confirmados, `pnpm test:audit` da 169. El «167/167» corresponde a la copia de trabajo de las 07:43.

## 4. Las dos fallas intermitentes (A-08)

| Corrida | Prueba (sin cambios desde mi reverificación) | Qué salió |
|---|---|---|
| `test:db`, pasada 2 | `apps/api/test/db/suspension.test.ts`, C3, «S1 R1 R2 S2 R3 S3, corte tras S1» | Estado final distinto de `SUSPENDED`. Mi filtro perdió el detalle del campo: solo consta `{ auth: 'suspended', …(2) }` |
| `defects`, corrida base | `db/test/support-access.test.ts`, A3 | El primer permiso de la lista no es el recién creado (`approved`), sino otro anterior del mismo administrador (`closed`) |

**Mecanismo:**

- **C3:** `guard.pending_account_operations` (`guard-functions.sql:539`) elige las operaciones pendientes con `created_at <= clock_timestamp() - N`, y `created_at` es `now()` al empezar la operación. La prueba llama a `reconcile(0)` justo después del corte. Si el reloj retrocede entre los dos momentos, la suspensión cortada no se reconcilia.
- **Demostración** (`35`): con un retroceso de 700 ms simulado sobre una operación pendiente, `pending_account_operations(0)` no la incluye; un segundo después, sí. El control sin retroceso la incluye.
- **A3:** `guard.own_support_grants` ordena por `created_at DESC`, y la prueba toma el primer elemento. Un retroceso entre dos permisos invierte el orden. [INFERENCE] Es el mismo mecanismo, coherente con el patrón del vigilante; no lo demostré por separado.

**A-08 (bajo):** hay pruebas que dependen de que el reloj de pared no retroceda. En este equipo fallan de forma intermitente: 2 fallos en 4 corridas completas de la batería en esta sesión.

- **Pruebas expuestas:** las 12 llamadas a `reconcile(0)` en las pruebas, y las que toman el primer elemento de una lista ordenada por `created_at`.
- **Punto:** 18 y 19 (B9-02 y B9-04).
- **Clasificación: bajo** (ENT-007 §9):
  - No hay acceso cruzado, mutación indebida ni exposición de datos.
  - En el producto, la reconciliación espera 300 s (`RECONCILE_AFTER_SECONDS`), así que un retroceso de 1,5 s no cambia nada. Un orden invertido por menos de 1,5 s en una lista es cosmético.
  - Para producción, el riesgo del reloj ya es el residual que propuso el autor (B9-11).
- **Bloquea:** no como hallazgo. Pero impide demostrar B9-02 y B9-04, y esos criterios sí bloquean `VERIFIED`.
- **Qué lo cerraría:**
  - pruebas que no dependan del reloj de pared, por ejemplo reconciliando con una referencia de tiempo explícita u ordenando por un número asignado con bloqueo, como hizo el autor en `operations.test.ts`;
  - o un entorno con reloj estable.
  - Después, tres pasadas limpias y `pnpm defects` completo sobre el commit resultante.

## 5. A-07: el control de repeticiones no ve escrituras en `app.tenants`

- **Punto:** 9 y B9-06, en su cobertura.
- **Descripción:**
  - La huella de `retry-authorization.test.ts` solo recorre las tablas de `app` con `tenant_id`. `app.tenants` se identifica por `id`, así que una repetición confirmada que la modifique pasa el control.
  - Lo mismo ocurre con mi huella de `p5`. La de `p5b` sí incluye `app.tenants`, pero solo se aplica a `accept_invitation`.
- **Reproducción:** mutante M2 (`22-mutante-M2-*`). La repetición de `update_tenant` toca `tenants.updated_at`, y el control del autor y el mío pasan.
- **Clasificación: bajo.** Es una limitación de la prueba, no un defecto del producto: hoy ninguna repetición escribe. Solo `update_tenant` y `set_tenant_visibility` escriben en `app.tenants` en la primera ejecución.
- **Bloquea:** no.
- **Qué lo cerraría:** añadir la fila de `app.tenants` del comercio a la huella, y comprobarlo con M2.

## 6. Estado de los hallazgos

| ID | Severidad | Estado |
|---|---|---|
| A-01 a A-04 | — | Cerrados (informe anterior); sus pruebas pasan en las 3 pasadas |
| **A-05** | Bajo | **Cerrado** (§3.1) |
| A-06 | Bajo | Abierto; aceptado por ti como riesgo residual (D-KIT-056, punto 2); no se reevalúa |
| **A-07** | Bajo | **Abierto, nuevo**; no bloquea (§5) |
| **A-08** | Bajo | **Abierto, nuevo**; no bloquea como hallazgo, pero deja B9-02 y B9-04 sin demostrar (§4) |

## 7. Puntos, criterios y condiciones que cambian

| Punto | Antes | Ahora | Base |
|---|---|---|---|
| 9 Revocación y suspensión | `FAIL` solo por A-05 | **`PASS`** | §3.1; las 19 funciones de A-02 y A-04 pasan en las 3 pasadas de `test:db` y en `test:audit` |
| 17 `pnpm check` | `PASS` Windows y Linux | `PASS` Windows y Linux, sobre `5c89a52` | `50`, `51` |
| 18 Tres pasadas de `test:db` | `PASS` | **`FAIL`** | 2 de 3 limpias (A-08). Por tu decisión no se repitieron |
| 19 `pnpm defects` | `PASS` | **`NOT DEMONSTRATED`** | Falla la corrida base (A-08); no se ejecutó ningún caso. La clasificación de los 290 casos es correcta |

| Criterio | Antes | Ahora | Motivo |
|---|---|---|---|
| B9-01 | `FAIL` (A-05) | **`FAIL`** | Ahora por la condición «pruebas ejecutables» (puntos 18 y 19), no por la revocación |
| B9-02 | `PASS` | **`FAIL`** | 722 / 721 / 722 de 722 (A-08); tu decisión, opción 2 |
| B9-03 | `PASS` | `PASS` | Windows y Linux sobre `5c89a52` |
| B9-04 | `PASS` | **`NOT DEMONSTRATED`** | Corrida base fallida (A-08) |
| B9-05 | `PASS` | `PASS` | `closed-list.audit` y `catalog.audit` pasan en `test:audit` |
| B9-06 | `FAIL` solo por A-05 | **`PASS`** | §3.1 y las 19 funciones del informe anterior, que siguen pasando |
| B9-07 | `PASS` | `PASS` | Sin cambios en las condiciones 2 a 8 del riesgo 1 |
| B9-08 | `FAIL` (A-05) | **`PASS`** | Ningún hallazgo crítico ni alto. Ninguno muestra que no funcione una mitigación aprobada: A-07 es de cobertura y A-08 de las pruebas |
| B9-09 | `FAIL` | `FAIL` | O-001 abierto |
| B9-10 | `PASS` | `PASS` | Sin cambios; no reevaluado |
| B9-11 | `NOT DEMONSTRATED` | `NOT DEMONSTRATED` | Faltan tus decisiones sobre los riesgos residuales; el del reloj tiene más evidencia (§3.3, §4) |
| B9-12 | `PASS` | `PASS` | §8 |
| B9-13 | `PASS` | `PASS` | Lockfile sin cambios; mismo hash en Linux antes y después |

| Condición de salida | Antes | Ahora |
|---|---|---|
| Revocación/suspensión impide operaciones nuevas | `FAIL` solo por A-05 | **`PASS`** |
| Migraciones reproducibles y pruebas ejecutables | `PASS` | **`FAIL`**: las pruebas se ejecutan, pero no son reproducibles en este equipo (A-08; puntos 18 y 19) |

El resto de condiciones de salida y las del riesgo 1 no cambian.

## 8. Secretos y datos personales (B9-12)

**Declaración:**

- No abrí ni imprimí archivos de secretos (`.env*` salvo `.env.example`, `.checkpoints/`, claves ni credenciales). La copia de trabajo no tiene `.env`, y el árbol de Linux sale de `git archive`.
- No usé `saas-dev-pg18`, las instancias de PostgreSQL de Windows ni ningún contenedor que no creara yo.
- Mis contenedores ya no existen:
  - `saas-test-pg18`, de cada corrida;
  - `saas-audit-linux`, creado con `--rm`;
  - `saas-audit-clock`, eliminado tras guardar su registro.
- El informe de `pnpm defects` en `.defects/` está en `.gitignore` y no se incluye. Del registro base solo se guardó el extracto del fallo (`41`).

**Inspección de los registros antes del commit:** los 23 archivos de `f1-audit-20261214-p5b/`, este informe y los archivos nuevos de `db/test/audit/`. Busqué:

- URL con credencial, `password=` y `POSTGRES_PASSWORD`;
- `session_token`, cookies y `Bearer`;
- `otpauth://` y `secret=`;
- claves privadas y variables de secreto de autenticación;
- rutas con el nombre de usuario y el nombre o usuario del titular;
- direcciones de correo;
- cadenas hexadecimales de 32 caracteres.

**Resultado:**

- Ninguna coincidencia de secretos, rutas ni nombres.
- No aparece ningún correo, ni siquiera de prueba.
- Las cadenas hexadecimales son huellas md5 de datos de prueba, dentro de los mensajes de aserción de M1 y M3.

## 9. Qué necesita tu decisión

1. **A-08:**
   - que el autor haga las pruebas independientes del reloj, o se cierre en un entorno con reloj estable;
   - o tu decisión sobre B9-02 y B9-04 para `5c89a52`. Hasta entonces, la Fase 1 no puede declararse `VERIFIED`.
2. **A-07:** corregirlo o aceptarlo (bajo, no bloquea).
3. **Siguen abiertos:**
   - O-001 (B9-09);
   - los riesgos residuales (B9-11), incluido el del reloj;
   - la revisión humana de los cambios de autorización (A-02, A-04 y A-05) y de `0012` y `0013` antes de integrar.
