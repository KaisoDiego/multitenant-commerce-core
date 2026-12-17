# B5-13: ±1 s en `Retry-After` y sus casos de defecto (D-KIT-091)

Fecha: 2026-12-16. Rama `test/b5-13-retry-after`. Verificado sobre `499d1c3`; rebasada después sobre `main`, que solo añadió los seis archivos de TP-B (D-KIT-092), verificados aparte y sin relación con estos. Registros en [b5-13-retry-after-20261216/](b5-13-retry-after-20261216/).

## 1. Motivo

[TEST-RESULT] En la verificación de TP-B (`f34510c`), la 2.ª pasada de `test:db` falló en B5-13. Lo único distinto entre los dos correos fue el `Retry-After` del 7.º intento: "2" frente a "1". Detalle en el [informe de TP-B](load-intensity-20261216-informe.md), §4.

[CODE] El producto (`packages/auth/src/throttle.ts`) bloquea 1 s tras el 6.º fallo. En el 7.º calcula `blocked_until - now()` y lo redondea hacia arriba, así que solo puede dar 2 s si el reloj de PostgreSQL retrocede entre los dos intentos. El vigilante registró retrocesos de 303 y 491 ms durante el archivo. Es el mismo problema que B6-09 (D-KIT-075).

## 2. Qué cambia

- [CODE] `apps/api/test/db/auth.test.ts`, B5-13: las 7 respuestas de cada correo se siguen comparando enteras (estado, categoría, código, mensaje, detalles, cookies y si hay `Retry-After`). Solo el valor de esa cabecera admite ±1 s entre los dos correos.
- [CODE] `defects/cases/b9.ts`: dos casos nuevos con B5-13 como prueba esperada. Hasta ahora B5-13 no tenía ninguno (regla §3.2):
  - **B9-27:** frena solo los correos que tienen cuenta, de modo que uno sin cuenta nunca recibe 429;
  - **B9-28:** da 2 s más de `Retry-After` a los correos con cuenta. Demuestra que la tolerancia no oculta una diferencia mayor.
- No cambia el producto.

## 3. Resultados

| Comprobación | Resultado |
|---|---|
| `pnpm check` Windows (rama) | 111 + 6 omitidas |
| `pnpm defects --check` | 298 casos clasificados, anclajes correctos |
| `pnpm defects --only=B9-27,B9-28` (árbol de trabajo) | 2/2 detectados por B5-13. B9-28 falla en la comprobación nueva: «expected 2 to be less than or equal to 1» |

Cierre completo sobre una copia limpia de `499d1c3`, con el protocolo de D-KIT-083, comparado con el de O9 (`ecf40f9`), en `02-comparacion.txt`:

| Paso | Resultado |
|---|---|
| `pnpm check` Windows | aprobado |
| `test:db` 1.ª, 2.ª y 3.ª pasada | 726/726 cada una; sin diferencias |
| `pnpm defects` | 272/272 detectados por la prueba esperada. Diferencias: solo B9-27 y B9-28, nuevos (`03-casos-nuevos.txt`) |
| `pnpm test:audit` | 182/182; sin diferencias |
| `pnpm check` Linux | aprobado |

[TEST-RESULT] El reloj siguió retrocediendo durante el cierre: 178 retrocesos, el mayor de 934 ms. No falló ninguna prueba.

[TEST-RESULT] Tiempos (s): `test:db` 289 y 282; `pnpm defects` 1810; `test:audit` 94; `check` Linux 150. Son tan lentos como los de la corrida de TP-B, y por la misma razón: el estado de la máquina.
