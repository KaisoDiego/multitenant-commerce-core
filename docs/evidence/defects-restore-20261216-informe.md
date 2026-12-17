# Ejecutor de defectos: limpieza ante cualquier corte

- **Fecha:** 2026-12-16.
- **Autorización:** D-KIT-081.
- **Rama:** `test/defects-restore`, sin integrar. Cambia el ejecutor de defectos, que es herramienta de pruebas, no producto.
- **Origen:** la incidencia del [informe del arreglo del pool](fix-pool-20261216-informe.md), §4. Al cortar `pnpm defects | head`, el ejecutor murió con la mutación de B4-12 aplicada en `db/src/data-migration.ts` y con cuatro contenedores en marcha.
- **Entorno:** Windows 11, Node 26.15.0, pnpm 12.29.0 y Docker Desktop 29.1.3 con WSL2. Los contenedores ajenos estaban parados.
- **Etiquetas:** [TEST-RESULT] medido; [CODE] leído en el código; [INFERENCE] deducido.

## 1. Causa [CODE]

`defects/run.ts` solo restauraba ante SIGINT. Con la salida cerrada, `process.stdout` emite `error` (EPIPE) en la escritura siguiente, y nadie lo atendía. Para entonces el bucle ya había aplicado el caso siguiente y lanzado su Vitest, así que el error no capturado terminó el proceso con el archivo cambiado.

## 2. Qué cambia [CODE]

| Commit | Qué |
|---|---|
| `62e1eb4` | `defects/interrupt.ts`, su uso en `defects/run.ts` y la prueba |
| `98ee050` | D-KIT-081 en `DECISION_LOG` |

- **`defects/interrupt.ts`:** `onInterrupt(cleanUp)` ejecuta la limpieza una sola vez, de forma síncrona, y sale con su código ante cualquiera de estos cortes:

  | Corte | Código de salida |
  |---|---|
  | SIGINT | 130 |
  | SIGTERM | 143 |
  | SIGHUP | 129 |
  | SIGBREAK | 149 |
  | Error en `stdout`/`stderr` (EPIPE) | 1 |
  | Error no capturado, también una promesa rechazada | 1 |
  | `process.exit` y la salida normal, por el evento `exit` | el suyo |

- **`defects/run.ts`:**
  - guarda el Vitest en marcha (`activeChild`);
  - `cleanUp()` hace, en este orden:
    1. para ese Vitest;
    2. restaura el diario;
    3. quita los contenedores de la corrida (si eso falla, lo dice y no impide restaurar).
  - `onInterrupt` se registra después de comprobar que no queda un diario pendiente. Así, la orden que avisa de un diario pendiente no lo restaura por su cuenta.
- **Lo que no se puede atender:** SIGKILL, `taskkill /F` y un apagado siguen dejando el diario. La corrida siguiente se niega a empezar hasta `pnpm defects --restore`, y también si quedan contenedores `saas-test-`. Eso ya existía.
- **`tests/defects-interrupt.test.ts`** y su proceso hijo `tests/defects-interrupt.child.ts`: el hijo registra `onInterrupt` con una limpieza que deja una marca. Cada prueba lo corta de una forma y exige la marca, una sola vez, y el código de salida.
  - Señales: SIGINT, SIGTERM y SIGHUP, solo fuera de Windows, porque allí `kill` termina el proceso sin entregar la señal.
  - Salida cerrada mientras escribe.
  - `throw`, promesa rechazada, `process.exit(3)` y fin normal.
- **Lo que no cambia:** el producto, las pruebas de `test:db` y `test:audit`, los casos de defecto y el hash de las fuentes (`b9e282fe…9f3e`).

## 3. Verificación [TEST-RESULT]

Registros [01](defects-restore-20261216/01-equivalencia-62e1eb4.txt), [02](defects-restore-20261216/02-comparacion.txt) y [03](defects-restore-20261216/03-defectos-informe-62e1eb4.md). En el 03 hay dos valores con forma de token redactados.

**Control negativo:** con `onInterrupt` sin efecto, fallan las 5 pruebas que corren en Windows.

**Corte real a mitad de caso:** `pnpm defects --only=B4-12,B4-13,B4-14,B4-15 | head -4`, en el árbol de trabajo.
- El corte llegó con B4-14 ya en marcha: su informe se había borrado al empezar y no se volvió a escribir.
- `pnpm` salió con 1.
- A los 10 s no quedaba ningún proceso, ni el diario, ni contenedores `saas-test-`, ni archivos cambiados.

**Equivalencia:** sobre una copia limpia de `62e1eb4`, comparada con la corrida de la ventana de `deadlocks()` (`5fff21c`):

| Paso | Resultado | Diferencias |
|---|---|---|
| `pnpm check`, Windows | 111 + 6 omitidas | solo las 8 pruebas nuevas (5 pasan, 3 omitidas) |
| `pnpm test:db` ×3 | 726/726 en cada pasada (233, 230 y 220 s) | ninguna |
| `pnpm defects` | base en 208 s; 270/270 detectados por su prueba esperada (22,3 min) | ninguna, caso a caso |
| `pnpm test:audit` | 182/182 | ninguna |
| `pnpm check`, Linux (`node:26.15.0-alpine`, sin socket de Docker) | 117/117, con las 8 nuevas y las de señales | — |

- Reloj: 72 retrocesos, el mayor de 525 ms.
- `git diff main` del producto: vacío.
