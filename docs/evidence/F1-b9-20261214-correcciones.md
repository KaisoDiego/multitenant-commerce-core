# Bloque 9, paso 5: corrección de hallazgos y corridas de cierre

- **Fecha:** 2026-12-14. **Autorización:** D-KIT-054 a D-KIT-058.
- **Rama:** `fix/f1-b9-hallazgos`, sin integrar y sin push.
- **Commit de cierre final:** `7f2931a` (A-08 residual y A-09, solo pruebas; D-KIT-061), con sus corridas en el [informe final](F1-20261214-informe-final.md) §5. Antes, `42cad5b`. Sustituye a `3993a60` y a los commits de cierre intermedios de este paso: `4196639`, `ead4e2e`, `3b122a1` y `5c89a52` (§2 y §3).
- **Informes del auditor:** [F1-audit-20261213-cierre.md](F1-audit-20261213-cierre.md), traído de `C:\saas-audit-f1` (rama `audit/f1`, commits `4488af9` y `6ab4a8e`), la [reverificación](F1-audit-20261214-reverificacion.md) (rama `audit/f1-p5`, merge `42c0edc`) y la [reverificación de A-05](F1-audit-20261214-reverificacion-a05.md) (rama `audit/f1-p5b`, merge `a886463`), sin cambios.
- **Registros:** [f1-b9-20261214/](f1-b9-20261214/).
- **Estado:** hecho por el autor. Las reverificaciones del auditor cerraron A-01 a A-05; A-06 está aceptado (D-KIT-056); A-07 y A-08 corregidos por D-KIT-058. Falta la reverificación limitada de A-07 y A-08 ([mandato](../execution/F1-B9-MANDATO-REVERIFICACION-A07-A08.md)) y la revisión humana de los cambios de autorización antes de integrar.

## 1. Correcciones

| Hallazgo | Cambio [CODE] | Antes de corregir [TEST-RESULT] | Después |
|---|---|---|---|
| A-02 | `require_role` antes de devolver el resultado de una repetición, en las 14 funciones de catálogo e inventario (`d4898f7`) | Con el SQL anterior, `retry-authorization.test.ts` falla en las 57 repeticiones tras revocar y pasa en los 19 controles ([01](f1-b9-20261214/01-a02-a04-rojo-codigo-anterior.txt)) | Pasan las 76, y las 3 pruebas del auditor que reproducían A-02, ya como `it` |
| **A-04 (nuevo, del autor)** | El mismo defecto en `change_member`, `update_tenant`, `create_invitation`, `revoke_invitation` y `decide_support`. Corregido en el mismo commit | Incluido en las 57 de [01](f1-b9-20261214/01-a02-a04-rojo-codigo-anterior.txt) | Igual |
| A-01 | Clave `(tenant_id, id)` en `audit_chains` (`0012`) y foránea `(tenant_id, chain_id)` en `audit_logs` (`0013`, migración de datos). La simple se conserva para los registros de plataforma (`76ab503`) | Sin la migración, la prueba de foráneas del auditor sigue aceptando `audit_logs_chain_id_fkey` ([02](f1-b9-20261214/02-a01-rojo-sin-migracion.txt)) | Rechazado con `23503 audit_logs_chain_tenant_fkey` |
| A-03 | `db/test/cut-connection.test.ts`, basada en la del auditor; B4-08 pasa a aplicable (`896b9fd`). Reescrita en `ead4e2e` para que falle por su aserción y observe el descarte | B4-08 era no detectable | Detectado en 6 s por su aserción; ver §3 |
| B6-25 | Por D-KIT-055, el Owner que se degrada a sí mismo recibe `GD003` al repetir (`4196639`) | — | `members.test.ts` lo exige |
| A-05 (reverificación) | Por D-KIT-056, `accept_invitation` devuelve `true` al repetir solo si el usuario, su membresía y el comercio siguen activos; si no, `false`, sin escribir (`3b122a1`) | La prueba del auditor obtenía `true` en los 4 casos. Con el defecto B9-20, la regresión falla con «expected true to be false» | La regresión y la prueba del auditor, ya con `"false"`, pasan |
| A-06 (reverificación) | Sin cambios: aceptado como riesgo residual bajo (D-KIT-056, punto 2) | — | — |
| Prueba de repeticiones | El control sin revocar confirma la repetición y compara todas las filas del comercio en las tablas de `app` con `tenant_id` (`3b122a1`) | Antes la revertía: «no escribe otra vez» se cumplía por construcción | Pasa en las 19 funciones. No se demostró con un defecto que haga escribir a una repetición que termina bien |
| Pruebas intermitentes | Orden de las operaciones de cuenta por el número de auditoría (`5c89a52`) y 20 s para las pruebas de procesos (`f57183c`), por D-KIT-057 | Fallaron en el cierre sobre `3b122a1`; ver §3 | Sin fallos en el cierre sobre `5c89a52` |
| A-07 (reverificación de A-05) | La huella del control incluye la fila de `app.tenants` del comercio; defecto B9-21, la mutante M2 del auditor (`66b9006`) | El control no veía M2 (informe del auditor) | B9-21 detectado en 6 s |
| A-08 (reverificación de A-05) | Las pruebas dejan de depender del reloj de pared (`42cad5b`): envejecen las operaciones pendientes antes de reconciliar con 0 s (`agePending`), buscan por identificador o comparan sin orden en las listas ordenadas por tiempo, y dejan márgenes de al menos 3 s en vencimientos y límites. Solo cambian pruebas | Fallos intermitentes en el cierre del auditor sobre `5c89a52` (C3 y A3) | Con una operación fechada 1,5 s en el futuro, `pending_account_operations(0)` no la ve; tras `agePending`, sí (prueba temporal, fuera de Git). Cierre sobre `42cad5b` sin fallos con 293 retrocesos del reloj, hasta 2068 ms |

**Pruebas del auditor:**
- Salen de `pnpm check` y `pnpm test:db`, porque reescriben su evidencia. Se ejecutan con `pnpm test:audit` (`7d38fc9`).
- El autor modificó solo `revocation.audit.test.ts` (3 `it.fails` pasan a `it`), `cross-tenant-fk.audit.test.ts` (lista de aceptadas vacía) y, tras la reverificación, `p5.audit.test.ts` (la repetición tras revocar espera `"false"`).

**Defectos nuevos:**
- B9-00 a B9-18: devolver la repetición antes de `require_role`, uno por función.
- B9-19: quitar la foránea nueva.
- B9-20: la repetición de `accept_invitation` devuelve `true` sin comprobar el estado (D-KIT-056).
- B9-21: la repetición de `update_tenant` escribe en `app.tenants` (D-KIT-058).
- Con B4-08 aplicable, B9-20 y B9-21, son 291 casos clasificados y 265 aplicables.

## 2. Corridas de cierre sobre `42cad5b`

Todas en una copia limpia nueva (`git clone`), una tras otra, nunca en paralelo, de 18:28 a 19:41 del 2026-12-14, con un vigilante del reloj en marcha. Los contenedores ajenos (`deploy-*`) siguieron en marcha.

| Corrida | Resultado [TEST-RESULT] | Registro |
|---|---|---|
| `pnpm check` en Linux (`node:26.15.0-alpine`, sin el socket de Docker, dependencias descargadas con el lockfile por D-KIT-054, punto 4) | 109 de 109 | [25](f1-b9-20261214/25-check-linux-42cad5b.txt) |
| `pnpm check` en Windows | 106 aprobadas, 3 omitidas (`SIGTERM`, `skipIf(win32)`) | [26](f1-b9-20261214/26-check-windows-42cad5b.txt) |
| `pnpm test:db`, tres pasadas | 722 de 722 en cada una (479 s, 480 s y 483 s) | [27](f1-b9-20261214/27-test-db-tres-pasadas-42cad5b.txt) |
| `pnpm defects` | 291 clasificados; 265 de 265 aplicables detectados por su prueba esperada; corrida base sin fallos (482 s); B9-21 en 6 s | [28](f1-b9-20261214/28-defectos-salida-42cad5b.txt), [29](f1-b9-20261214/29-defectos-informe-42cad5b.md) |
| `pnpm test:audit` | 178 de 178 en 16 archivos | [30](f1-b9-20261214/30-test-audit-42cad5b.txt) |
| Vigilante del reloj | 293 retrocesos, el mayor de 2068 ms | [31](f1-b9-20261214/31-reloj-cierre-42cad5b.txt) |

`pnpm test:db` no se ejecutó con Node sobre Linux (decisión 7): es una omisión, no un resultado.

### Corridas anteriores sobre `5c89a52`

Sustituidas; se conservan como historial. De 14:40 a 15:51. El auditor no pudo reproducirlas: en su sesión fallaron una pasada de `test:db` y la corrida base de `pnpm defects` (A-08).

| Corrida | Resultado [TEST-RESULT] | Registro |
|---|---|---|
| `pnpm check` en Linux (`node:26.15.0-alpine`, sin el socket de Docker, dependencias descargadas con el lockfile por D-KIT-054, punto 4) | 109 de 109 | [19](f1-b9-20261214/19-check-linux-5c89a52.txt) |
| `pnpm check` en Windows | 106 aprobadas, 3 omitidas (`SIGTERM`, `skipIf(win32)`) | [20](f1-b9-20261214/20-check-windows-5c89a52.txt) |
| `pnpm test:db`, tres pasadas | 722 de 722 en cada una (477 s, 470 s y 474 s) | [21](f1-b9-20261214/21-test-db-tres-pasadas-5c89a52.txt) |
| `pnpm defects` | 290 clasificados; 264 de 264 aplicables detectados por su prueba esperada; corrida base sin fallos (476 s); B9-20 en 6 s | [22](f1-b9-20261214/22-defectos-salida-5c89a52.txt), [23](f1-b9-20261214/23-defectos-informe-5c89a52.md) |
| `pnpm test:audit` | 169 de 169 en 14 archivos | [24](f1-b9-20261214/24-test-audit-5c89a52.txt) |

`pnpm test:db` no se ejecutó con Node sobre Linux (decisión 7): es una omisión, no un resultado.

### Corridas anteriores sobre `3b122a1`: dos fallos

Linux 109 de 109; `pnpm test:db` 722 de 722 tres veces; `pnpm test:audit` 169 de 169. **Fallaron** `pnpm check` en Windows (tiempo agotado en `tests/processes.test.ts`) y la corrida base de `pnpm defects` (orden invertido en B6-38), así que no se ejecutó ningún caso ([17](f1-b9-20261214/17-cierre-fallido-3b122a1.txt)). Ver §3.

### Corridas anteriores sobre `ead4e2e`

Sustituidas; se conservan como historial. De 03:18 a 04:31.

| Corrida | Resultado [TEST-RESULT] | Registro |
|---|---|---|
| `pnpm check` en Linux (`node:26.15.0-alpine`, sin el socket de Docker, dependencias descargadas con el lockfile por D-KIT-054, punto 4) | 109 de 109 | [11](f1-b9-20261214/11-check-linux-ead4e2e.txt) |
| `pnpm check` en Windows | 106 aprobadas, 3 omitidas (`SIGTERM`, `skipIf(win32)`) | [12](f1-b9-20261214/12-check-windows-ead4e2e.txt) |
| `pnpm test:db`, tres pasadas | 717 de 717 en cada una (490 s, 494 s y 501 s) | [13](f1-b9-20261214/13-test-db-tres-pasadas-ead4e2e.txt) |
| `pnpm defects` | 289 clasificados; 263 de 263 aplicables detectados por su prueba esperada; corrida base sin fallos (470 s); B4-08 en 6 s por su aserción | [14](f1-b9-20261214/14-defectos-salida-ead4e2e.txt), [15](f1-b9-20261214/15-defectos-informe-ead4e2e.md) |
| `pnpm test:audit` | 84 de 84 en 13 archivos | [16](f1-b9-20261214/16-test-audit-ead4e2e.txt) |

`pnpm test:db` no se ejecutó con Node sobre Linux (decisión 7): es una omisión, no un resultado.

### Corridas anteriores sobre `4196639`

Sustituidas por las de `ead4e2e`; se conservan como historial. Mismos resultados salvo B4-08, detectado entonces por tiempo agotado (36 s).

| Corrida | Resultado [TEST-RESULT] | Registro |
|---|---|---|
| `pnpm check` en Linux | 109 de 109 | [04](f1-b9-20261214/04-check-linux-4196639.txt) |
| `pnpm check` en Windows | 106 aprobadas, 3 omitidas (`SIGTERM`, `skipIf(win32)`) | [05](f1-b9-20261214/05-check-windows-4196639.txt) |
| `pnpm test:db`, tres pasadas | 717 de 717 en cada una (498 s, 489 s y 513 s) | [06](f1-b9-20261214/06-test-db-tres-pasadas-4196639.txt) |
| `pnpm defects` | 289 clasificados; 263 de 263 aplicables detectados por su prueba esperada; corrida base sin fallos | [07](f1-b9-20261214/07-defectos-salida-4196639.txt), [08](f1-b9-20261214/08-defectos-informe-4196639.md) |
| `pnpm test:audit` | 84 de 84 en 13 archivos | [09](f1-b9-20261214/09-test-audit-4196639.txt) |

## 3. Lo que salió mal o queda por precisar

- **Primer intento de cierre fallido.** Sobre `896b9fd`, las tres pasadas de `pnpm test:db` dieron los mismos 4 fallos de 717, y `pnpm defects` se detuvo en la corrida base ([03](f1-b9-20261214/03-primer-cierre-896b9fd-fallos.txt)). Antes de esos commits solo se ejecutaron los archivos afectados, no la batería completa.
  - 3 eran listas de migraciones en `auth-schema.test.ts`.
  - 1 era el conflicto entre B6-25 y la decisión 8, que resolvió el usuario con D-KIT-055.
  - Antes de `4196639` se ejecutaron `pnpm check` y `pnpm test:db` completos: 717 de 717.
- **B4-08 se detectaba por tiempo agotado** (30 s) sobre `4196639`, no por el mensaje de su aserción ([10](f1-b9-20261214/10-b4-08-sonda.txt)).
  - Con el defecto, la conexión prestada tiene 0 escuchadores en lugar de 1, y la primera aserción falla. Después, `pool.end()` esperaba a la conexión aún prestada.
  - La segunda comprobación, que la conexión no vuelve al pool, no distinguía nada: `pg` descarta la conexión muerta en los dos casos.
  - **Corregido en `ead4e2e`** a petición del usuario: la conexión se libera siempre en el `finally`, y la segunda comprobación se sustituye por observar que `release` recibe la marca de destruir. Con el defecto falla en unos 2 s por «escuchadores de error en la conexión prestada: expected +0 to be 1»; con una variante que escucha pero no descarta, por «la conexión cortada se devuelve marcada para destruir». En la corrida de cierre: 6 s ([14](f1-b9-20261214/14-defectos-salida-ead4e2e.txt)).
- **Espejo de Alpine.** Por HTTPS dio errores TLS. Se usó `dl-cdn.alpinelinux.org` por HTTP; `apk` verifica las firmas de los paquetes.
- **`accept_invitation`**: el auditor lo clasificó como A-05 (bajo, bloqueante por §5.4) y el usuario decidió que la decisión 8 aplica también ahí (D-KIT-056). Corregido en `3b122a1`.
- **Cierre fallido sobre `3b122a1`** ([17](f1-b9-20261214/17-cierre-fallido-3b122a1.txt)): dos pruebas que no cambiaron fallaron una vez cada una.
  - `tests/processes.test.ts`: la API compilada tardó más de 5 s, el límite por defecto, en arrancar y salir. Dos pruebas del mismo bloque ya esperaban hasta 10 s con `expect.poll` dentro de ese límite. [INFERENCE] El equipo estaba cargado: la segunda pasada de `test:db` tardó 565 s, frente a unos 490 s.
  - B6-38 «cortada después de escribirla»: las dos operaciones correctas, en orden inverso. La prueba ordenaba por `created_at`, que es `now()`.
  - Por D-KIT-057 no se repitió sin corregir: primero el diagnóstico, después los arreglos y un nuevo commit de cierre.
- **Diagnóstico de B6-38** ([18](f1-b9-20261214/18-diagnostico-b6-38.txt)) [TEST-RESULT]:
  - Dos tandas de 20 corridas de `operations.test.ts`, con un registro temporal fuera de Git y un vigilante del reloj dentro de la máquina virtual de Docker.
  - **El reloj de pared de la máquina virtual de Docker retrocede:** 27 y 19 retrocesos, de hasta 870 ms. Entre las dos operaciones de B6-38 pasaron de 124 a 168 ms.
  - La inversión no se reprodujo en las 40 corridas. En la primera tanda falló una vez otra prueba del mismo archivo («rechazada: fallida. Sin cortes: completada»), que también ordenaba por `created_at`; su mensaje no se guardó y no se repitió en la segunda tanda. [INFERENCE] La causa más probable de los dos fallos es el retroceso del reloj; no está demostrada.
  - Arreglo (`5c89a52`): las pruebas ordenan por el número del registro de auditoría «started», que asigna la cadena con bloqueo.
- **[PROPOSAL] Riesgo residual por decidir (B9-11), precisado por D-KIT-058:** el reloj de pared de la máquina virtual de Docker retrocede, hasta 2068 ms en el último cierre.
  - En el producto, los listados ordenados por tiempo pueden mostrar invertidas filas creadas con menos de esa diferencia: miembros, invitaciones, permisos de soporte, movimientos de inventario y sesiones.
  - La reconciliación del producto espera 300 s y no se ve afectada.
  - En producción se cubre exigiendo el reloj del servidor de base de datos sincronizado. No se cambió el producto.
- **A-08 en las pruebas** (`42cad5b`): ver §1. Quedan dos dependencias sin cambiar, anotadas en el mandato:
  - `auth.test.ts` compara la hora del equipo con la de la máquina virtual con una tolerancia de 432 s;
  - `deadlocks()` espera 1,2 s a las estadísticas de PostgreSQL.
- **Abiertos:** reverificación limitada de A-05, O-001 (bloquea `VERIFIED`), aceptación de riesgos residuales (B9-11) y revisión humana de los cambios de autorización (A-02, A-04 y A-05), de `0012` y `0013` y de `db:local` (`3993a60`).

## 4. Secretos

- No se abrieron ni imprimieron archivos de secretos. No se usó la base local de desarrollo: `saas-dev-pg18` no se tocó. El vigilante del reloj (`saas-diag-clock`) no montó nada ni recibió variables; se detuvo y se borró.
- Antes de guardar, los registros se inspeccionaron buscando credenciales en URL, `password=`, `session_token=`, `Bearer`, `otpauth://`, `secret=`, claves privadas, correos reales y rutas con el nombre de usuario.
- **Resultado:**
  - Un fragmento de token de sesión de prueba, del mensaje de aserción de B5-30, se sustituyó por `[REDACTADO]` en 07, 08, 14, 15, 22, 23, 28 y 29. Se borró la copia limpia con su carpeta `.defects`, que lo contenía.
  - Las rutas del directorio temporal se sustituyeron por `<scratchpad>` o `<usuario>`.
  - Los únicos correos son sintéticos (`@prueba.invalid`).
  - En 17, las líneas que contienen la palabra «secret» se omitieron al copiar el fallo de la prueba de procesos, por precaución; el nombre de la prueba se añadió a mano.
