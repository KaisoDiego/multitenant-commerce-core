# TP-B: intensidad graduada de las pruebas de carga (decisión 3 de D-KIT-087)

Fecha: 2026-12-16. Rama `test/load-intensity`. Verificado sobre `f34510c`; rebasada después sobre `main` sin cambios de código (`git diff f34510c HEAD -- db apps packages scripts package.json defects` vacío). Registros en [load-intensity-20261216/](load-intensity-20261216/).

## 1. Qué cambia

- [CODE] `SAAS_TEST_QUICK=1` reduce las cuatro pruebas de carga; sin la variable, que es lo de defecto, van completas:

  | Prueba | Completa | Reducida |
  |---|---|---|
  | C3 (`apps/api/test/db/suspension.test.ts`) | 5 cortes | 2 |
  | B6-06 (`db/test/members.test.ts`) | 200 repeticiones | 20 |
  | B8-19 carga mezclada (`db/test/inventory-concurrency.test.ts`) | 3 semillas | 1 (20261213) |
  | B6-26 (`db/test/suspension.test.ts`) | 100 repeticiones | 20 |

  C3 y B6-06 ya tenían el modo reducido (D-KIT-069); esta rama añade B8-19 y B6-26.
- [CODE] `pnpm test:db:block` (`scripts/test-db-block.ts`): todo `test:db` con la variable, para el cierre de bloque (N2).
- [DOC] `QUALITY_AND_ACCEPTANCE.md` §3.1 (N2) y `LOCAL_DEVELOPMENT.md` nombran el comando.
- No cambia el producto: `git diff main...HEAD` sobre `db/migrations`, `db/admin`, `db/src`, `apps/*/src`, `packages/*/src` y `pnpm-lock.yaml` está vacío.

## 2. Equivalencia a intensidad completa

Cierre sobre una copia limpia (`C:\saas-opt-tpb`), con el protocolo de D-KIT-083, comparado con el de O9 (`ecf40f9`). Detalle en `02-comparacion.txt`.

| Paso | Resultado |
|---|---|
| `pnpm check` Windows | 111 + 6 omitidas, como antes |
| `test:db` 1.ª pasada | 726/726; sin diferencias |
| `test:db` 2.ª pasada | 725/726: **B5-13** falló (§4) |
| `test:db` 3.ª pasada (base de `pnpm defects`) | 726/726; sin diferencias |
| `pnpm defects` | 270/270 detectados por la prueba esperada; sin diferencias por caso |
| `pnpm test:audit` | 181/182: **`p5b-clock`** falló (§4) |
| `pnpm check` Linux | aprobado |
| Árbol tras todo | limpio |

[TEST-RESULT] Mismos archivos y mismos nombres de prueba en todos los informes. Los casos de los modos reducidos se comprobaron antes, con `SAAS_TEST_QUICK=1 pnpm defects --only=B6A-03,B6A-20,B6A-21,B6A-22`: 4/4 detectados.

## 3. Tiempos medidos

[TEST-RESULT] En esta corrida todo fue más lento que en la de O9, también lo que no usa la base (`pnpm check` Linux 136 s frente a 49 s). Es el estado de la máquina: no hubo contenedores ajenos en marcha. Por eso solo se comparan pasadas de la misma corrida:

| Pasada | Reloj | Suma de pruebas | Las 4 de carga |
|---|---|---|---|
| 1.ª completa | 285 s | 455 s | 82 s |
| 2.ª completa | 264 s | 434 s | 77 s |
| 3.ª completa | 251 s | 422 s | 80 s |
| `test:db:block` | 245 s | 393 s | 29 s |

[INFERENCE] La intensidad reducida quita unos 50 s de trabajo, pero el reloj de la pasada solo baja unos 6–40 s. Con dos trabajadores, la pasada la marca el trabajador que acaba más tarde, y los otros archivos largos (`functions-install`, `data-migrations`, `auth-schema`) siguen ahí. El ahorro real en N2 es pequeño; lo que se gana sobre todo es menos carga de CPU durante la pasada.

## 4. Fallos, investigados según D-KIT-057

Los dos dependen del reloj de la máquina virtual de Docker, que retrocede unos 0,3–0,5 s cada ~29 s (`05-reloj.txt`: 172 retrocesos, el mayor de 904 ms). Ninguno toca un archivo de esta rama.

1. **B5-13** (`apps/api/test/db/auth.test.ts`), 2.ª pasada. `Retry-After` "2" frente a "1" en el 7.º intento. El producto calcula `blocked_until - now()` redondeado hacia arriba, y el reloj retrocedió 303 y 491 ms a las 23:08:19 UTC, durante el archivo (23:08:03–23:08:28). Clase **prueba**. Arreglo aprobado aparte: ±1 s, como B6-09 (D-KIT-091, rama propia).
2. **`p5b-clock.audit.test.ts`** (archivo del auditor). La prueba fija `created_at` 700 ms en el futuro, espera 1 s con el reloj del equipo y exige que PostgreSQL ya la vea. El reloj retrocedió 368 y 502 ms a las 23:40:52 UTC, durante el archivo (23:40:51,97–23:40:53,04). Clase **prueba**. Es un archivo del auditor: no se toca; va a la consulta de TP-E.

Ambos quedan en el [registro de inestables](REGISTRO_INESTABLES.md).

## 5. Registros

| Archivo | Contenido |
|---|---|
| `01-resumen.txt` | Pasos, tiempos, códigos de salida y huellas del árbol del producto |
| `02-comparacion.txt` | `scripts/compare-test-reports.ts` de cada informe frente a `ecf40f9` |
| `03-test-db-block.txt` | Resultado de `pnpm test:db:block` |
| `04-fallos.txt` | Los dos fallos, con los identificadores redactados |
| `05-reloj.txt` | Retrocesos del vigilante del reloj en las dos ventanas |
