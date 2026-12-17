# Optimización de las pruebas: ventana de espera en las comprobaciones de `deadlocks()`

- **Fecha:** 2026-12-16.
- **Autorización:** D-KIT-077. Es la propuesta de riesgo residual del [informe de dos trabajadores](opt-workers-20261216-informe.md).
- **Rama:** `test/opt-deadlocks`, sin integrar. **Necesita revisión humana antes del merge:** cambia siete comprobaciones de seis archivos de prueba.
- **Base:** `main` en `82df58a`, ya con el [arreglo del pool](fix-pool-20261216-informe.md) (D-KIT-078, D-KIT-079). La primera equivalencia, sobre `e495bfc` y antes del arreglo, se detuvo en B5-20; de ahí salió ese arreglo.
- **Entorno:** Windows 11, Node 26.15.0, pnpm 12.29.0 y Docker Desktop 29.1.3 con WSL2, con dos trabajadores en `test:db`. Los contenedores ajenos estaban parados.
- **Etiquetas:** [TEST-RESULT] medido; [CODE] leído en el código; [INFERENCE] deducido.

## 1. Qué cambia [CODE]

| Commit | Qué |
|---|---|
| `5fff21c` | `newDeadlocks()` y su uso en las siete comprobaciones |
| `1e881ca` | D-KIT-077 en `DECISION_LOG` |

- **`db/test/support/shop.ts`:** nueva `newDeadlocks(db, before, windowMs = 3_000)`. Lee la cuenta de bloqueos mutuos de `pg_stat_database` cada 250 ms durante 3 s, con `performance.now()`, que no retrocede como el reloj de pared, y devuelve en cuanto la cuenta cambia.
- **Antes:** una sola lectura tras la pausa fija de 1,2 s de `deadlocks()`. Si PostgreSQL publicaba tarde un bloqueo real, por ejemplo con carga, la comprobación no lo veía.
- **Comprobaciones afectadas:** pasan de `expect(await deadlocks(db)).toBe(before)` a `expect(await newDeadlocks(db, before)).toBe(0)`:
  - `db/test/audit.test.ts`;
  - `db/test/catalog-data.test.ts`;
  - `db/test/inventory-concurrency.test.ts` (dos: K1/K4 y las tres semillas de la carga mezclada, donde `found` usa la ventana);
  - `db/test/members.test.ts`;
  - `db/test/platform.test.ts`;
  - `db/test/suspension.test.ts`.
- **Lo que no cambia:**
  - las lecturas iniciales (`before`), que siguen con la pausa de `deadlocks()`;
  - B6-25, que espera exactamente un bloqueo con `expect.poll`;
  - los nombres de las pruebas, el producto y el hash de las fuentes (`b9e282fe…9f3e`).

## 2. Equivalencia [TEST-RESULT]

Sobre una copia limpia de `5fff21c`, después de `pnpm preflight` con código 0, comparada con la corrida del arreglo del pool (`fa5b9ce`, mismo producto sin la ventana). Registros [01](opt-deadlocks-20261216/01-equivalencia-5fff21c.txt), [02](opt-deadlocks-20261216/02-comparacion.txt) y [03](opt-deadlocks-20261216/03-defectos-informe-5fff21c.md). En el 03 hay dos valores con forma de token redactados.

| Paso | Resultado | Diferencias |
|---|---|---|
| `pnpm check`, Windows | 106 + 3 omitidas | ninguna |
| `pnpm test:db` ×3 | 726/726 en cada pasada (265, 260 y 249 s) | ninguna |
| `pnpm defects` | base en 258 s; 270/270 detectados por su prueba esperada (28,7 min) | ninguna, caso a caso |
| `pnpm test:audit` | 182/182 | ninguna |
| `pnpm check`, Linux (`node:26.15.0-alpine`, sin socket de Docker) | 109/109 | — |

- Reloj: 88 retrocesos, el mayor de 146 ms.
- `git diff main` del producto: vacío.

## 3. Coste [TEST-RESULT]

Suma de la duración de los 34 archivos, media de las tres pasadas: 412 s sin la ventana (`fa5b9ce`) y 425 s con ella.

| Archivo | Sin ventana | Con ventana |
|---|---|---|
| `inventory-concurrency` | 18,8 s | 26,8 s |
| `catalog-data` | 6,9 s | 9,4 s |
| `platform` | 5,8 s | 7,9 s |
| `suspension` | 7,3 s | 9,1 s |
| `members` | 25,6 s | 27,3 s |
| `audit` | 30,2 s | 30,9 s |

[INFERENCE] Lo esperado es unos 1,8 s por comprobación sin bloqueos (3 s frente a 1,2 s); `inventory-concurrency` tiene cuatro. En tiempo de reloj, `test:db` queda en 249–265 s, frente a 249–256 s sin la ventana en la misma tarde. Las medidas de esta mañana (210–213 s) se hicieron con la máquina en otro estado: son tiempos de cada corrida, no una garantía.
