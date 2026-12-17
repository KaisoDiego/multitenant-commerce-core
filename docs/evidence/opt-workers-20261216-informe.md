# Optimización de las pruebas: dos trabajadores en `pnpm test:db`

- **Fecha:** 2026-12-16.
- **Autorización:** D-KIT-075. La propuesta venía de D-KIT-071.
- **Rama:** `test/opt-workers`, sin integrar. **Necesita revisión humana antes del merge:** cambia dos pruebas.
- **Plan:** [revisión 2](../execution/TESTING_DIAGNOSTICO_Y_PLAN.md) e informes de [P2](opt-p2-20261215-informe.md) y [P3](opt-p3-20261215-informe.md).
- **Entorno:** el mismo que en P0 a P3: Windows 11, Node 26.15.0, pnpm 12.29.0 y Docker Desktop 29.1.3 con WSL2. Los contenedores ajenos estaban parados.
- **Etiquetas:** [TEST-RESULT] medido; [CODE] leído en el código; [INFERENCE] deducido; [PROPOSAL] propuesta.

## 1. Qué cambia [CODE]

| Commit | Qué |
|---|---|
| `ea3c74f` | D-KIT-075 en `DECISION_LOG` |
| `4aa172e` | `maxWorkers: 2` en `vitest.db.config.ts`, y las dos pruebas |

### B6-25 (`db/test/retries.test.ts`)

- **Antes:** la cuenta de bloqueos mutuos de `pg_stat_database` se leía una sola vez, tras la pausa fija de 1,2 s de `deadlocks()`.
- **Ahora:** se espera con `expect.poll`, hasta 12 s, a que la diferencia sea exactamente 1. El tiempo máximo de la prueba pasa de 20 s a 30 s.
- **Por qué:** PostgreSQL publica la cuenta cuando la sesión que sufrió el bloqueo queda libre. Con carga, eso tarda más.
- **Lo que no cambia:** la aserción sigue siendo un bloqueo y solo uno, y el resto de la prueba queda igual.

### B6-09 (`apps/api/test/db/suspension.test.ts`)

- **Lo que se sigue comparando exactamente:** en cada uno de los 7 intentos de las tres cuentas, el estado, la categoría, el código, el mensaje, los detalles, las cookies y si la respuesta trae `Retry-After`.
- **Lo que admite tolerancia:** solo el valor de `Retry-After` puede diferir en ±1 s del de la contraseña equivocada.
- **Por qué:** son los segundos que faltan para que termine el freno, redondeados, y dependen de lo que tardan las peticiones.

### Lo que no cambia

- El nombre de las dos pruebas.
- Las demás pruebas.
- El producto, las migraciones, las funciones y sus candados, el lockfile y el hash de las fuentes (`b9e282fe…9f3e`).
- `pnpm defects` sigue corriendo con un trabajador los casos con defecto en SQL (D-KIT-070).

## 2. Equivalencia [TEST-RESULT]

Copia limpia de `4aa172e`, después de `pnpm preflight` con código 0, comparada con la línea base de P0 (`main` en `5dfbd72`). Registros [01](opt-workers-20261216/01-equivalencia-4aa172e.txt) y [02](opt-workers-20261216/02-comparacion.txt).

| Corrida | Línea base `5dfbd72` | `4aa172e` | Comparación |
|---|---|---|---|
| `pnpm check` en Windows | 106 + 3 omitidas | 106 + 3 omitidas | Sin diferencias |
| `pnpm check` en Linux, sin el socket de Docker | 109/109 | 109/109 | — |
| `pnpm test:db` ×3, **con dos trabajadores** | 722/722 ×3 | 725/725 ×3 | Igual que en P2 y P3: solo se añade `template.test.ts`. Ningún fallo |
| `pnpm defects` | 269/269 | 269/269 | Sin diferencias caso a caso ([03](opt-workers-20261216/03-defectos-informe-4aa172e.md), con dos valores `[REDACTADO]`). Ninguna sustitución de contenedor |
| `pnpm test:audit` | 182/182 | 182/182 | Sin diferencias |
| Reloj | 341 retrocesos, máx. 708 ms | 73 retrocesos, máx. 57 ms | — |

- **B6A-09** quita la comprobación del estado al entrar, y su prueba esperada es B6-09. Se sigue detectando: el usuario suspendido entra y la respuesta ya no tiene la forma de un error.
- **Un solo juego de tres pasadas.** Las pasadas existen para descubrir intermitencias (B9-02). [INFERENCE] Una prueba que falle por carga solo de vez en cuando podría no haber salido en estas tres.

## 3. Tiempos [TEST-RESULT]

Medidas de estas corridas, no garantías.

| Corrida | P0 `5dfbd72` | P3 `970841e` | Dos trabajadores `4aa172e` |
|---|---|---|---|
| `pnpm test:db`, cada pasada | 530, 586 y 591 s | 387, 379 y 385 s | **213, 210 y 210 s** |
| `pnpm defects` | 3206 s (53,4 min) | 1693 s (28,2 min) | **1424 s (23,7 min)** |
| Su corrida base | 579 s | 366 s | 199 s |
| Segundos por caso dentro de Vitest, suma | 2492 s | 1184 s | 1063 s |
| `pnpm check` en Linux | 49 s | 1520 s (descarga de paquetes) | 49 s |
| Pasos del cierre | 5078 s (84,6 min) | 4466 s (74,4 min) | **2227 s (37,1 min)** |
| Pasos del cierre, sin `check` en Linux | 5029 s (83,8 min) | 2946 s (49,1 min) | 2178 s (36,3 min) |

**Memoria:** el contenedor compartido llegó a 311 MiB con dos archivos a la vez (100 MiB con uno), y los aislados a 86 MiB. El preflight exige 2048 MiB libres en la máquina virtual, y había 6011.

## 4. Riesgos y lo que queda

- **Las otras siete comprobaciones de `deadlocks()`.** Comprueban que *no* hubo un bloqueo mutuo: `audit`, `catalog-data`, `inventory-concurrency` (dos), `members`, `platform` y `suspension`. Siguen con la pausa fija de 1,2 s. [INFERENCE] Con dos trabajadores, PostgreSQL puede tardar más en publicar la cuenta. Si un bloqueo real se publicara tarde, esas pruebas no fallarían: no lo verían. No fallan por carga, pero vigilan menos. No se tocan: D-KIT-075 cubre solo B6-25 y B6-09.
  - [PROPOSAL] Que esas siete esperen la cuenta durante una ventana fija, por ejemplo 3 s, leyéndola varias veces.
- **Otras pruebas sensibles a la carga** (§R2.3 del plan): `atAge`, con su límite de 0,4 s, y los `expect.poll` de 1 s por defecto. No fallaron en estas tres pasadas, pero una intermitencia rara podría aparecer más adelante. Ante cualquier fallo se aplica D-KIT-057: investigar, no repetir hasta que pase. Bajar a un trabajador es un cambio de una línea.
- [PROPOSAL] **Lo que queda del plan:** P4. O6 reutilizaría la tercera pasada como corrida base de `pnpm defects`, ahorrando ahora unos 3 min, y cambia D-KIT-034. O9 haría que las pruebas del auditor escriban su evidencia solo con una variable.
