# Registro de fallos investigados e inestabilidad

Regla: [QUALITY_AND_ACCEPTANCE.md](../governance/QUALITY_AND_ACCEPTANCE.md) §3.5 (D-KIT-087).

- **Qué se anota:** cada fallo de una corrida que se investiga según D-KIT-057, se repita o no.
- **Clasificación:**
  - **producto:** el código del producto estaba mal;
  - **prueba:** la prueba dependía de tiempos, orden o carga;
  - **entorno:** la máquina, Docker o el sistema operativo.
- **Reincidencia:** una prueba que aparece dos veces se corrige, o se baja su intensidad con aprobación, antes de seguir.

Las entradas anteriores a D-KIT-087 se reconstruyeron desde el `DECISION_LOG` y la evidencia citada.

| Fecha | Prueba | Corrida | Clase | Causa | Arreglo o decisión |
|---|---|---|---|---|---|
| 2026-12-14 | `tests/processes.test.ts` | Cierre de Fase 1 sobre `3b122a1` | prueba | Tiempo agotado: con el equipo cargado, arrancar y salir un proceso de Node pasó de 5 s | Límite de 20 s (D-KIT-057) |
| 2026-12-14 | B6-38 | Corrida base de `pnpm defects`, mismo cierre | prueba | Orden invertido: dependía del reloj, que retrocede en Docker | Orden monótono o sin orden (D-KIT-057) |
| 2026-12-15 | `audit.test.ts` «cambiar result» | Equivalencia de P0 (`35d239b`), corrida base de `pnpm defects` | entorno | `EADDRINUSE`: agotamiento de puertos locales de Windows (evento 4227) tras tres pasadas seguidas | Repetir solo `pnpm defects` (D-KIT-067); `pnpm preflight` comprueba el evento 4227 y los puertos en `TIME_WAIT` |
| 2026-12-15 | B6-25 (`db/test/retries.test.ts`) | P2 con dos trabajadores | prueba | Leía la cuenta de bloqueos mutuos tras una pausa fija de 1,2 s; con carga, PostgreSQL la publicaba más tarde | Un trabajador (D-KIT-071); después, espera con límite de 12 s y dos trabajadores (D-KIT-075) |
| 2026-12-15 | B6-09 (`apps/api/test/db/suspension.test.ts`) | P2 con dos trabajadores | prueba | `Retry-After` en segundos dependía de lo que tardaban 7 peticiones | Un trabajador (D-KIT-071); después, ±1 s en ese valor (D-KIT-075) |
| 2026-12-16 | B5-20 (`apps/api/test/db/auth.test.ts`) | Equivalencia de la ventana de `deadlocks()` (`e495bfc`), corrida base de `pnpm defects` | **producto** | `discardingPool` devolvía al pool una conexión cortada durante una consulta; la petición siguiente fallaba con 500 | Arreglo, prueba y caso B9-26 (D-KIT-078, D-KIT-079) |
| 2026-12-16 | Siete comprobaciones de `deadlocks()` | Riesgo detectado al pasar a dos trabajadores; no llegó a fallar | prueba | Misma pausa fija que B6-25: un bloqueo publicado tarde no se vería | Ventana de 3 s (D-KIT-077, D-KIT-080) |
| 2026-12-16 | B5-13 (`apps/api/test/db/auth.test.ts`) | Verificación de TP-B (`f34510c`), segunda pasada de `test:db` | prueba | `Retry-After` "2" frente a "1" en el 7.º intento: la espera es `blocked_until - now()` redondeada hacia arriba, y el reloj retrocedió 303 y 491 ms durante el archivo (vigilante del reloj, 23:08:19 UTC). La primera y la tercera pasada pasaron | ±1 s en ese valor, como B6-09 (D-KIT-091) |
| 2026-12-16 | `p5b-clock.audit.test.ts` «retroceso simulado de 700 ms» (auditor) | Verificación de TP-B (`f34510c`), `pnpm test:audit` | prueba | Fija `created_at` 700 ms en el futuro y espera 1 s con el reloj del equipo; el reloj de PostgreSQL retrocedió 368 y 502 ms durante el archivo (23:40:52 UTC), así que aún no la alcanzaba | Hasta 5 s de reintentos tras la espera de 1 s (D-KIT-097; [informe](p5b-clock-window-20261216-informe.md)) |
| 2026-12-17 | B5-13 (`apps/api/test/db/auth.test.ts`) en el código de `5dfbd72` | Medición comparada del cierre ([informe](cierre-comparado-20261217-informe.md)), cierre original, segunda pasada de `test:db` | prueba | `Retry-After` "1" frente a "2": retrocesos del reloj de Docker de unos 600–800 ms cada ~29 s. Es el código anterior a la tolerancia de ±1 s | Ninguna: ya corregido en `main` (D-KIT-091). No cuenta como reincidencia en el código vigente |
| 2026-12-17 | `audit.test.ts` «cambiar request_id» | Misma medición, cierre actual (`c720ee9`) lanzado justo después del original, segunda pasada de `test:db` | entorno | `connect EADDRINUSE`: agotamiento de puertos locales de Windows (evento 4227 a las 02:28:12; 1367 puertos en `TIME_WAIT`) tras unos 90 min seguidos del cierre original. Segunda vez en `audit.test.ts`, de nuevo por el entorno | No encadenar cierres; `pnpm preflight` antes de cada uno. El mismo cierre, tras el reposo y `preflight`, no falló |
