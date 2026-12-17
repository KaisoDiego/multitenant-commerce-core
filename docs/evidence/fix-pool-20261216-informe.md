# Arreglo del pool: conexión cortada durante una consulta (hallazgo de B5-20)

- **Fecha:** 2026-12-16.
- **Autorización:** D-KIT-078 («Corregir el pool primero»).
- **Rama:** `fix/pool-cut-query`, sin integrar. **Necesita revisión humana antes del merge:** cambia código del producto (`packages/db`).
- **Origen:** la equivalencia de la ventana de `deadlocks()` (D-KIT-077, rama `test/opt-deadlocks`) no llegó a los casos de `pnpm defects`: su corrida base falló en B5-20, en un archivo que esa rama no toca.
- **Entorno:** Windows 11, Node 26.15.0, pnpm 12.29.0 y Docker Desktop 29.1.3 con WSL2, con dos trabajadores en `test:db` (D-KIT-075). Los contenedores ajenos estaban parados.
- **Etiquetas:** [TEST-RESULT] medido; [CODE] leído en el código; [INFERENCE] deducido; [PROPOSAL] propuesta.

## 1. El fallo y su causa

[TEST-RESULT] En la corrida base de `pnpm defects` sobre `e495bfc`, B5-20 (`apps/api/test/db/auth.test.ts`, «falla solo esa petición y la API sigue») recibió 500 en la petición siguiente al corte, donde esperaba 200. Las tres pasadas de `test:db` de esa misma corrida la pasaron.

[CODE] Por qué:
- `pg` 8.23.1, en `_handleErrorMessage`: si llega un error del servidor con una consulta en curso, solo falla esa consulta. Así pasa con `57P01` y severidad FATAL tras `pg_terminate_backend`.
- La conexión sigue usable para `pg` hasta que llega el cierre del socket (`con.once('end')`), y solo entonces emite `error`.
- `discardingPool` solo descartaba en dos casos: si veía ese evento `error` antes de liberar la conexión, o si el error era `TC001`.
- Liberada en ese intervalo, la conexión vuelve al pool. pg-pool da primero la última liberada, así que la petición siguiente la recibe muerta y falla con «Connection terminated unexpectedly».

[INFERENCE] En la API el fallo es raro, porque entre el corte y la petición siguiente B5-20 hace un viaje de ida y vuelta a la base y para entonces el socket suele estar cerrado. Con la máquina cargada, el cierre llegó más tarde.

[TEST-RESULT] Reproducción sin ese retraso, fuera del repositorio:
- script `repro-b520.ts` del scratchpad, con `openPool` de `packages/db/dist` y un contenedor desechable `saas-test-repro`;
- secuencia: consulta en curso, corte, liberación inmediata y consulta nueva;
- sin el arreglo (`1dd7c20`), la consulta siguiente falló 650 de 650 veces;
- con el arreglo, 0 de 300.

## 2. Qué cambia [CODE]

| Commit | Qué |
|---|---|
| `fa5b9ce` | El arreglo, la prueba y el caso de defecto |
| `be70fec` | D-KIT-078 en `DECISION_LOG` |

- **`packages/db/src/discarding-pool.ts`:** si una consulta falla con severidad FATAL o PANIC, la conexión se marca para destruir. FATAL y PANIC son los errores tras los que el servidor cierra la sesión. Es la única línea de producto que cambia, más el comentario.
- **`db/test/cut-connection.test.ts`:** prueba nueva, «B4-08: corte de una conexión prestada durante una consulta». Corta la conexión con `pg_sleep` en curso y la libera en cuanto falla la consulta, antes de que pueda llegar el cierre del socket. Exige:
  - el error `57P01` FATAL;
  - que la conexión se devuelva marcada para destruir;
  - que la siguiente funcione.

  No depende de tiempos.
- **`defects/cases/b9.ts`:** caso B9-26, que quita el arreglo. La prueba esperada es la nueva.

**Lo que no cambia:** las migraciones, las funciones `guard`/`access` y sus candados, el lockfile, el resto de las pruebas y el hash de las fuentes (`b9e282fe…9f3e`).

## 3. Equivalencia [TEST-RESULT]

Sobre una copia limpia de `fa5b9ce`, comparada con la corrida de dos trabajadores (`4aa172e`). Registros [01](fix-pool-20261216/01-equivalencia-fa5b9ce.txt), [02](fix-pool-20261216/02-comparacion.txt) y [03](fix-pool-20261216/03-defectos-informe-fa5b9ce.md). En el 03 hay dos valores con forma de token redactados.

| Paso | Resultado | Diferencias |
|---|---|---|
| `pnpm check`, Windows | 106 + 3 omitidas | ninguna |
| `pnpm test:db` ×3 | 726/726 en cada pasada (249, 256 y 254 s) | solo la prueba nueva |
| `pnpm defects` | 270/270 detectados por su prueba esperada (28,6 min) | solo B9-26 |
| `pnpm test:audit` | 182/182 | ninguna |
| `pnpm check`, Linux (`node:26.15.0-alpine`, sin socket de Docker) | 109/109 | — |

- `pnpm defects --only=B4-07,B4-08,B9-26`: 3/3 detectados. B9-26 falla en «la conexión cortada se devuelve marcada para destruir».
- La prueba nueva pasó 3 de 3 veces sola antes de la corrida.
- Reloj: 89 retrocesos, el mayor de 1232 ms.
- `git diff main` del producto: solo `packages/db/src/discarding-pool.ts`.

[INFERENCE] `test:db` tardó aquí 249–256 s, frente a 210–213 s con dos trabajadores esta mañana, sin la ventana de `deadlocks()`. La subida de la corrida de D-KIT-077 (246–254 s) se debe por tanto sobre todo al estado de la máquina, no a la ventana.

## 4. Incidencia durante el trabajo

[TEST-RESULT] Un `pnpm defects --help` del agente arrancó una corrida completa, porque el ejecutor no tiene ayuda, y se cortó al cerrarse su salida.
- Quedaron 4 contenedores `saas-test-ddfc971-*`, borrados.
- `db/src/data-migration.ts` quedó con la mutación de B4-12; se devolvió a su versión del commit y se ejecutó `pnpm defects --restore`.

[INFERENCE] El ejecutor restaura si recibe `SIGINT`, pero no si se cierra su salida. [PROPOSAL] Restaurar también en `SIGHUP`, `SIGTERM` y `EPIPE`. No está hecho: lo decide el usuario.

## 5. Pendiente

- Revisión humana y merge de este PR.
- Después, `test/opt-deadlocks` (D-KIT-077) se pone sobre `main` con el arreglo y se repite su equivalencia.
