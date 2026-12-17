# Auditoría separada de Fase 1 — Reverificación limitada de A-07 y A-08

- **Mandato:** [F1-B9-MANDATO-REVERIFICACION-A07-A08.md](../execution/F1-B9-MANDATO-REVERIFICACION-A07-A08.md). Siguen vigentes el [mandato original](../execution/F1-B9-MANDATO-AUDITOR.md) y los de las reverificaciones anteriores ([primera](../execution/F1-B9-MANDATO-REVERIFICACION.md) y [A-05](../execution/F1-B9-MANDATO-REVERIFICACION-A05.md)).
- **Quién:** el auditor de cierre, en una sesión separada del autor. Es una **auditoría separada**, no independiente, con los mismos límites que los informes anteriores.
- **Commit de cierre auditado:** `42cad5b`. **Paquete:** `69b50ed`, rama `fix/f1-b9-hallazgos`. **Rama del auditor:** `audit/f1-p5c`, creada desde `69b50ed` en `C:\saas-audit-f1`.
- **Fecha:** 2026-12-14.
- **Registros:** [f1-audit-20261214-p5c/](f1-audit-20261214-p5c/).
- **Informe anterior:** [F1-audit-20261214-reverificacion-a05.md](F1-audit-20261214-reverificacion-a05.md). Este informe solo recoge lo que cambia respecto de él.

## Resumen

1. **A-07 está cerrado.** La huella del control incluye ahora la fila de `app.tenants`, y mi mutante M2 se detecta. B9-21 es el mismo cambio, y `pnpm defects` lo detecta.
2. **A-08 está cerrado en lo que corrigió el autor, pero sigue abierto (bajo) por dos dependencias residuales del reloj:**
   - `db/test/support-access.test.ts:362` envejece un intento de soporte exactamente 5 minutos, sin margen. Lo demostré con un retroceso simulado de 700 ms.
   - El margen de 3 s de la prueba de 27 y 33 s es menor que el retroceso de **4463 ms** que midió el vigilante en esta sesión.
3. **Nuevo A-09 (bajo, no bloquea): tres comprobaciones se debilitaron** con los cambios de `42cad5b`. Lo demostré con mutantes que la versión anterior de las pruebas detectaba y la actual no:
   - el orden de `own_support_grants`;
   - el orden descendente de los movimientos de inventario, que exige el diseño F1-B8 §549;
   - la resolución del límite de 30 s del acceso de soporte, que pasa de ±1 s a ±3 s.
4. **La regresión es reproducible en este equipo**, con el vigilante del reloj en marcha:
   - `pnpm test:db`: 3 pasadas de 722/722;
   - `pnpm defects`: 291 casos clasificados y 265/265 detectados;
   - `pnpm check` en Windows pasa;
   - `pnpm test:audit`: 182/182.
5. **`pnpm check` en Linux pasa: 109/109,** en el tercer intento. En los dos primeros, la red de la máquina virtual de Docker estaba degradada y el `pnpm` descargado se atascó o murió con un fallo de segmentación (§2.2).
6. **Ningún hallazgo crítico ni alto.**

## 1. Comprobaciones previas (§2 del mandato)

| Comprobación | Resultado |
|---|---|
| Solo `docs/` cambia entre `42cad5b` y `69b50ed` | Sí: `git diff --quiet 42cad5b 69b50ed -- . ":(exclude)docs"` sale sin diferencias. Cambian 14 archivos, todos en `docs/` y ninguno en `docs/architecture/source` |
| Hash de las fuentes normativas | `b9e282fe86374427e7d2f86f4fd0dbc55731772d1505eac128c1193f9c0e9f3e`: coincide |
| Fuera de `docs/` entre `d8d2400` y `42cad5b` | 16 archivos. Los 5 de `db/test/audit/` son de mi `b76617c`, idénticos a `audit/f1-p5b`. `66b9006` toca `retry-authorization.test.ts` y `defects/cases/b9.ts`. `42cad5b` toca los 9 archivos de prueba de §3 del mandato. Los merges y `3a25a66` no añaden nada fuera de `docs/`. Ningún archivo de producto |
| Mi informe anterior y sus registros | Llegaron sin cambios (`git diff audit/f1-p5b 69b50ed` vacío en esas rutas) |
| Lockfile | Sin cambios. El hash `2e3f4d7a…7438` es el mismo en Linux antes y después de la instalación fallida |

## 2. Entorno y qué se ejecutó

- **Equipo y herramientas:** los mismos que en el informe anterior: Node 26.15.0 y pnpm 12.29.0 (`spikes/f1-riesgos/env.sh`), Docker 29.1.3 con WSL2, y PostgreSQL 18 en `saas-test-pg18`, que crea y borra cada corrida.
- **Mutaciones:**
  - las SQL se instalan con `DEFECT_SQL` y `CREATE OR REPLACE`, como su propietario (`saas_guard` o `saas_resolver`), solo en las bases desechables;
  - O2 y O3 cambian `packages/db/src/inventory.ts` en esta copia de auditoría y lo restauran con `git checkout`, como hace `pnpm defects` con su diario;
  - las versiones de `d8d2400` de las tres pruebas se copiaron junto a las actuales y se borraron al terminar.
  - Tras los mutantes, `git status` solo muestra mis archivos nuevos.
- **Vigilante del reloj:** `node:26.15.0-alpine`, sin montajes y con `--network none`. Lee `Date.now()` cada 5 ms desde las 19:55 hasta las 21:39 hora local. Cubre la prueba de A-08, los mutantes y toda la regresión.
- **Desfase entre el equipo y la máquina virtual:** cada 30 s, con `docker exec` en el contenedor del vigilante (`host-offset.ts`).

| Qué | Resultado | Registro |
|---|---|---|
| `apps/api/test/db/audit/p5c.audit.test.ts` (A-08) | 4 de 4 | `30` |
| Mutante M2 (A-07) | Detectado | `20` |
| Mutantes O1, L25-L35, O2 y O3 (A-08 y A-09), sobre la prueba actual y la de `d8d2400` | Ver §3.2 | `31`, `32`, `33`, `mutantes/` |
| `pnpm test:db`, tres pasadas | **722/722, 722/722 y 722/722** (484, 476 y 480 s) | `40` |
| `pnpm defects` completo | 291 casos clasificados; anclajes y clases correctos. Base db y unit pasan. **265/265 detectados por la prueba esperada**, B9-21 incluido (2636 s) | `41` |
| `pnpm check` en Windows | Lint, build y tipos correctos; 106 pasan y 3 se omiten en win32, como antes | `50` |
| `pnpm check` en Linux | **109/109** en el tercer intento; los dos primeros, sin ejecutar (§2.2) | `51a`, `51b`, `51` |
| `pnpm test:audit` | 17 archivos, **182/182**: las 178 anteriores y mis 4 | `60` |
| Vigilante del reloj | 396 retrocesos; el mayor, de **4463 ms** | `70` |
| Desfase entre el equipo y la máquina virtual | 206 lecturas, entre −2844 ms y +1232 ms | `71` |

### 2.1 Incidencias

- **Mi primer `pnpm check` en Windows falló por mis scripts.** `clock-watch.js` y `host-offset.mjs` no pasaban el linter de tipos.
  - Con tu autorización, los pasé a TypeScript sin cambiar lo que hacen y repetí `check`, que pasó. Las dos corridas constan en `50`.
  - El vigilante y el medidor que corrieron son las versiones JavaScript, idénticas salvo los tipos.
- **`pnpm test:audit` reescribe los registros de mis informes anteriores** (`f1-audit-20261213/` y `f1-audit-20261214-p5/`). Los restauré con `git restore`, así que no cambian en esta rama.
- **Los registros `*.full` contienen la salida completa.** En `41-defects.txt.full` enmascaré el valor de una cookie de sesión de una base de prueba ya destruida (§6).

### 2.2 `pnpm check` en Linux: tres intentos

- **Procedimiento:** el mismo de las veces anteriores (`db/test/audit/p5b/check-linux.sh`), con el árbol de `42cad5b` sacado con `git archive`, sin el socket de Docker y con la descarga que autorizaste en esta sesión. Cada reintento lo autorizaste tú.

| Intento | Qué ocurrió |
|---|---|
| 1 (`51a`) | `npm install -g pnpm@12.29.0` estuvo 13 minutos con 0,2 % de CPU y 7,48 MB recibidos. Lo cancelé con `docker stop` |
| 2 (`51b`) | La instalación terminó tras unos 9 minutos. `pnpm` murió con `Segmentation fault` las tres veces que se llamó (`-v`, `install`, `check`): exit=139 |
| 3 (`51`) | pnpm 12.29.0 se instaló enseguida; las dependencias, en 23,5 s. Lint, build y tipos correctos; **109/109**, exit=0. El lockfile tiene el mismo hash antes y después |

- **Diagnóstico, de solo lectura:**
  - El kernel de la máquina virtual registra `pnpm: potentially unexpected fatal signal 11` en un `execve` que devolvió `EFAULT`, y `WSL ERROR: CheckConnection: getaddrinfo() failed` (-3 y -5).
  - Con la misma imagen y sin red, Node y npm funcionan.
  - No hay OOM: 5,3 GB libres en Windows y 5,6 GB en la máquina virtual.
  - Los metadatos de `pnpm` tardaron 58 s en llegar del registro.
  - pnpm 12 instala un ejecutable nativo como dependencia opcional (`@pnpm/exe.linux-x64-musl`).
- [INFERENCE] La red degradada de la máquina virtual explica la demora. El fallo de segmentación encaja con un ejecutable nativo mal instalado, pero no lo demostré. El tercer intento, con el mismo procedimiento y la red ya estable, pasó.

## 3. A-07 y A-08

### 3.1 A-07: cerrado

- **Cambio** (`66b9006`): la huella de `retry-authorization.test.ts` empieza con `md5` de la fila de `app.tenants` del comercio y sigue con las tablas de `app` con `tenant_id`.
- **M2:** la repetición de `update_tenant` escribe `tenants.updated_at`. **Detectado** por «sin revocar: devuelve el resultado original y, confirmada, no escribe otra vez»: la huella `tenants=` cambia (`20`).
- **B9-21:** es exactamente el reemplazo de M2, y `pnpm defects` lo detecta con esa misma prueba (`41`).

### 3.2 A-08: los cambios de `42cad5b`

**Lo que corrige el autor se sostiene:**

- **Demostración del autor, rehecha** (`30`): una operación pendiente fechada 1,5 s en el futuro queda fuera de `pending_account_operations(0)`. Tras `agePending`, entra.
- **`agePending` solo mueve lo suyo:** la pendiente de esa persona retrocede exactamente 3600 s. Su operación terminada y la pendiente de otra persona no cambian. Lo hace el administrador de PostgreSQL; el producto no cambia.
- **Reconciliación:** la primera prueba sigue comprobando que `reconcile()` sin argumento no toma una operación reciente. En `suspension.test.ts:306`, `pending` está sustituido, así que `agePending` allí no influye.
- **Sin pérdida:**
  - **Vencimiento de invitaciones a 1 minuto:** antes tampoco se probaba el límite exacto.
  - **Intentos de soporte en `apps/platform`:** el orden era el de la consulta de la propia prueba, no el del producto.
  - **Sesiones confirmadas en `identity.test.ts`:** ya no se sabe cuál de las dos filas está confirmada. Lo sigue comprobando el resultado por sesión, que la misma prueba verifica con `sensitive()`: ok en la primera y `identity_confirmation_required` en la segunda.

**Lo que se perdió (A-09).** Mutantes sobre la prueba actual y sobre la de `d8d2400`:

| Mutante | Qué cambia | `42cad5b` | `d8d2400` |
|---|---|---|---|
| O1 | `own_support_grants`: `created_at DESC` pasa a `ASC` | **No detectado** (67/67) | Detectado (A3) |
| L25 / L35 | Límite de `support_tenant` a 25 o 35 s | Detectado | Detectado |
| L28 / L32 | Límite a 28 o 32 s | **No detectado** | Detectado |
| O2 | Movimientos: solo el orden pasa a ascendente | Detectado, por la paginación (el cursor compara con `<`) | Detectado |
| O3 | Movimientos: orden ascendente con el cursor coherente (`>`) | **No detectado** (11/11) | Detectado (B8-11 y B8-28) |

- Ningún caso de `pnpm defects` cubre estos tres órdenes ni la resolución del límite. El caso de b6b sobre el límite quita la condición entera, y se sigue detectando.

### 3.3 A-08: dependencias que quedan

Busqué en las pruebas y en el SQL de `guard`/`access`:

- `now()` y `clock_timestamp()` con intervalos;
- `created_at`/`opened_at` desplazados;
- listas del producto ordenadas por tiempo: miembros, invitaciones, solicitudes de soporte, lecturas de soporte, sesiones y pendientes.

| Dependencia | Margen | Clasificación |
|---|---|---|
| `db/test/support-access.test.ts:362`: el intento se envejece **exactamente 5 minutos**, el límite de `pending_support_accesses()` y de `close_support_access(..., 'unknown')` | **0**, más el tiempo real transcurrido (ms) | **Residual de A-08.** Demostrado (`30`): con un retroceso simulado de 700 ms el intento no figura como pendiente y cerrarlo como `unknown` da `GD010`. El control pasa |
| `db/test/support-access.test.ts:182-184`: 27 s y 33 s frente al límite de 30 s | 3 s | **Residual de A-08.** A 33 s, un retroceso de más de 3 s dentro de la prueba la haría fallar. El vigilante midió uno de 4463 ms durante `pnpm defects`. La ventana dura unos 100 ms y no falló |
| `auth.test.ts:50-54`: caducidad de Better Auth (reloj del equipo) frente a `now()` (máquina virtual) | 432 s | Sin riesgo observado: el desfase medido no pasó de 2,9 s |
| Confirmación de identidad a 9 y 11 minutos | 1 min | Sin riesgo: el límite lo calcula PostgreSQL con `now()` (`auth.ts:176`) |
| Bloqueos e intentos (`abuse.test.ts`), 6 minutos frente a 5, horas y días | ≥ 1 min | Sin riesgo |
| Listas del producto leídas en las pruebas | — | Sin riesgo: se buscan por identificador, se ordenan antes de comparar o tienen un solo elemento |

**Vigilante:**

- **Retrocesos:** 396 en 1 h 44 min. 65 de 1 s o más, 26 de 1,5 s o más y uno solo por encima de 2,1 s: **4463 ms**, a las 20:38:49 hora local, durante `pnpm defects`.
- **Deriva:** el reloj de pared terminó 339 s por detrás de `performance.now()`, mientras el desfase con el equipo se mantuvo en ±3 s.
- [INFERENCE] El reloj monotónico de la máquina virtual adelanta, y la sincronización devuelve el reloj de pared hacia atrás a saltos. Ese es el retroceso que ven las pruebas.
- **Los comentarios de las pruebas dicen «hasta 1,5 s».** La cifra observada en esta sesión es casi el triple.

## 4. Hallazgos

### A-08 (bajo): sigue abierto, solo por lo residual

- **Punto:** 18 y 19, en su robustez. En esta sesión no causó ningún fallo.
- **Clasificación: bajo**, igual que antes: solo afecta a las pruebas y no hay acceso cruzado, mutación ni exposición.
- **Bloquea:** no. B9-02 y B9-04 se demostraron sobre `42cad5b`.
- **Qué lo cerraría:**
  - envejecer el intento de la línea 362 con margen, por ejemplo 6 minutos, como hace `apps/platform`;
  - y medir el límite de 30 s sin depender de que el reloj no retroceda más de 3 s, o ampliar el margen.

### A-09 (bajo, nuevo): comprobaciones debilitadas por las correcciones de A-08

- **Punto:** 12 y 6 en su cobertura (listas e inventario), y el criterio del mandato «no debilitan lo que las pruebas cambiadas comprobaban».
- **Descripción:**
  1. Ninguna prueba comprueba el orden de `own_support_grants` (O1).
  2. Ninguna comprueba que los movimientos se listen por fecha descendente, como exige el diseño F1-B8 §549 (O3). Solo se detecta un orden incoherente con el cursor (O2).
  3. El límite de 30 s se prueba con ±3 s: un límite de 28 o 32 s pasa (L28, L32).
- **Reproducción:** registros `31`, `32` y `33`.
- **Clasificación: bajo.** Es cobertura de pruebas: el producto no cambió y hoy cumple las tres propiedades, como muestran las pruebas de `d8d2400`. No afecta al aislamiento.
- **Bloquea:** no.
- **Qué lo cerraría:** comprobar los órdenes sin depender del reloj y el límite con más resolución. Por ejemplo:
  - fijar `created_at` de las filas con valores separados por minutos, como administrador de PostgreSQL, antes de leer la lista;
  - y medir el límite a ambos lados con valores fijados, no desplazados respecto de `now()`.

| ID | Severidad | Estado |
|---|---|---|
| A-01 a A-05 | — | Cerrados (informes anteriores); sus pruebas pasan en las 3 pasadas y en `test:audit` |
| A-06 | Bajo | Abierto; aceptado por ti como riesgo residual (D-KIT-056, punto 2); no se reevalúa |
| **A-07** | Bajo | **Cerrado** (§3.1) |
| **A-08** | Bajo | **Abierto, solo por dos dependencias residuales** (§3.3); no bloquea |
| **A-09** | Bajo | **Abierto, nuevo** (§3.2); no bloquea |

## 5. Puntos, criterios y condiciones que cambian

| Punto | Antes | Ahora | Base |
|---|---|---|---|
| 17 `pnpm check` | `PASS` Windows y Linux, sobre `5c89a52` | `PASS` Windows y Linux, sobre `42cad5b` | `50`, `51` |
| 18 Tres pasadas de `test:db` | `FAIL` | **`PASS`** | 3 × 722/722 sobre `42cad5b` |
| 19 `pnpm defects` | `NOT DEMONSTRATED` | **`PASS`** | 291 clasificados; 265/265 detectados |

| Criterio | Antes | Ahora | Motivo |
|---|---|---|---|
| B9-01 | `FAIL` | **`PASS`** | Todas las condiciones de salida en `PASS` con evidencia ejecutada en las auditorías; la que faltaba es «pruebas ejecutables» (puntos 18 y 19) |
| B9-02 | `FAIL` | **`PASS`** | 3 × 722/722 sobre `42cad5b`, con el vigilante en marcha |
| B9-03 | `PASS` | `PASS` | Windows y Linux sobre `42cad5b` (§2.2) |
| B9-04 | `NOT DEMONSTRATED` | **`PASS`** | 291 clasificados, 265/265 aplicables detectados, B9-21 incluido. Las limitaciones de A-09 constan como hallazgo |
| B9-06 | `PASS` | `PASS` | A-07 cerrado; las 19 funciones y `accept_invitation` siguen pasando |
| B9-08 | `PASS` | `PASS` | Ningún hallazgo crítico ni alto; A-08 y A-09 son de las pruebas |
| B9-09 | `FAIL` | `FAIL` | O-001 abierto |
| B9-11 | `NOT DEMONSTRATED` | `NOT DEMONSTRATED` | Faltan tus decisiones sobre los riesgos residuales; el del reloj tiene más evidencia (§3.3) |
| B9-12 | `PASS` | `PASS` | §6 |
| B9-13 | `PASS` | `PASS` | Lockfile sin cambios |

B9-05, B9-07 y B9-10 no cambian.

| Condición de salida | Antes | Ahora |
|---|---|---|
| Migraciones reproducibles y pruebas ejecutables | `FAIL` (A-08) | **`PASS`**: 3 pasadas limpias y `pnpm defects` completo en este equipo. Las dependencias residuales de A-08 no fallaron |

El resto de condiciones de salida y las del riesgo 1 no cambian. **La Fase 1 sigue sin poder declararse `VERIFIED`** por B9-09 y B9-11.

## 6. Secretos y datos personales (B9-12)

**Declaración:**

- No abrí ni imprimí archivos de secretos (`.env*`, `.checkpoints/`, claves ni credenciales). La copia de trabajo solo tiene `.env.example`, que no abrí, y el árbol de Linux sale de `git archive`.
- No usé `saas-dev-pg18` ni ningún contenedor que no creara yo.
- Mis contenedores ya no existen:
  - `saas-test-pg18`, de cada corrida;
  - `saas-audit-linux`, con `--rm`, tres veces; el primero detenido con `docker stop`;
  - `saas-audit-clock`, eliminado tras guardar su registro.
- Las consultas de diagnóstico de §2.2 se hicieron en contenedores con `--rm`. Solo leyeron metadatos del registro de npm.
- El informe de `pnpm defects` en `.defects/` está en `.gitignore` y no se incluye.

**Inspección antes del commit:** los 29 registros de `f1-audit-20261214-p5c/`, los 11 SQL de `mutantes/` (los 6 que genera `p5b/mutants.ts`, de los que solo se ejecutó M2, y los 5 de `p5c/mutants.ts`), este informe y mis archivos nuevos (`apps/api/test/db/audit/p5c.audit.test.ts`, `db/test/audit/p5c/`). Busqué:

- URL con credencial, `password=` y `POSTGRES_PASSWORD`;
- `session_token=`, `set-cookie` y `Bearer`;
- `otpauth://` y `secret=`;
- claves privadas y variables de secreto de autenticación;
- rutas con el nombre de usuario y el nombre o usuario del titular;
- direcciones de correo;
- cadenas hexadecimales de 32 caracteres.

**Resultado:**

- **Token de sesión:** `41-defects.txt.full` contenía el valor de una cookie de sesión de una base de prueba ya destruida, en el mensaje de B5-30. Lo sustituí por `<redactado por el auditor>`.
- **Correo:** solo aparece una dirección de prueba generada, `<uuid>@prueba.invalid`.
- **Hexadecimales:** son huellas md5 de datos de prueba, en el mensaje de aserción de M2.
- **Rutas y nombres:** ninguna coincidencia.

## 7. Qué necesita tu decisión

1. **A-08 residual y A-09:** corregirlos o aceptarlos (bajos, no bloquean).
2. **Siguen abiertos:**
   - O-001 (B9-09);
   - los riesgos residuales (B9-11), incluido el del reloj;
   - la revisión humana de los cambios de autorización (A-02, A-04 y A-05) y de `0012` y `0013` antes de integrar.
