# `pnpm defects --workers=N` — informe de verificación

Rama `test/defects-workers`, commits `214455c`, `1f45619` y `1d07ced`. Autorización: D-KIT-100, que revoca la parte de D-KIT-095 que dejaba la paralelización sin implementar. Dato de partida: la medición de TP-D ([informe](defects-parallel-20261216-informe.md)).

Entorno: Windows 11, Node 26.15.0 portátil, pnpm 12.29.0, Docker Desktop (WSL2). Copia limpia `C:\saas-opt-wk` de `1d07ced`.

## 1. Qué cambia

[CODE]

- `defects/run.ts`:
  - `--workers=N` (1 a 8). La corrida base se hace una vez, en el árbol real, y sigue siendo la tercera pasada de `test:db` (D-KIT-083).
  - Después, el estado de referencia de cada contenedor se guarda por papel (`shared`, `context`, …) y se reparten los casos entre N procesos trabajadores.
  - Cada trabajador ejecuta sus casos en una copia de `HEAD` (`git worktree add --detach`, en `..\saas-defects-<familia>`), con dependencias desde el almacén local (`pnpm install --frozen-lockfile --offline`).
  - Cada trabajador tiene su propio grupo de contenedores, `saas-test-<familia>p-…`, y la misma comprobación de estado global tras cada caso. Sus casos `file` editan su copia, no el árbol real.
  - El reparto (LPT) usa las duraciones del último informe; un caso sin duración conocida cuenta 5 s.
  - Un solo informe, en el orden de siempre, con la línea «Trabajadores: N».
  - Exige el árbol sin cambios de código, porque las copias son del último commit.
  - Al terminar o ante un corte que Node puede atender, para los trabajadores y quita sus copias y contenedores.
  - `--restore` quita también las copias `saas-defects-*` y sus contenedores que deja un corte sin limpieza.
  - Cada trabajador sale si su proceso principal desaparece. En Linux, sin eso seguiría solo; en Windows muere con el padre (job de Node).
- `defects/workers.ts`: reparto, nombres de familia y contenedores sobrantes. Pruebas unitarias en `tests/defects-workers.test.ts` (4).
- `db/test/support/servers.ts`: `SAAS_TEST_RUN_PREFIX` antepone la familia al nombre de los contenedores nuevos, para que cada trabajador reconozca los suyos. Sin la variable, no cambia nada.
- **No cambia:**
  - el producto: migraciones, `db/admin`, `db/src`, `apps`, `packages` y lockfile, con los mismos árboles que en `e42702a` (`01-resumen.txt`);
  - un defecto por base desechable, detectado por su prueba esperada;
  - `killAndRestart`, el camino completo de migrador, instalador y migraciones de datos;
  - las tres pasadas.

## 2. Equivalencia

[TEST-RESULT] Cierre completo sobre la copia limpia, con el protocolo de D-KIT-083 y `pnpm defects --workers=2` (`01-resumen.txt`, `02-comparacion.txt`):

| Paso | Resultado | Frente a |
|---|---|---|
| `pnpm check` Windows | aprobado; las únicas diferencias son las 4 pruebas nuevas de `tests/defects-workers.test.ts` | `e42702a` |
| `test:db` 1.ª, 2.ª y 3.ª pasada | 726/726 cada una; sin diferencias | `e42702a` |
| `pnpm defects --workers=2` | 272/272 detectados por la prueba esperada; sin diferencias por caso | `499d1c3`, el último cierre en serie con 272 casos |
| Contenedores sustituidos por cambios globales | ninguno | — |
| `pnpm test:audit` | 182/182; sin diferencias | `e42702a` |
| `pnpm check` Linux | aprobado | — |
| Árbol de la copia tras todo | limpio; sin copias `saas-defects-*` ni contenedores `saas-test-*` | — |

- Frente a `e42702a`, `pnpm defects` solo difiere en B9-27 y B9-28, que se añadieron después de ese cierre.
- [TEST-RESULT] Vigilante del reloj: 96 retrocesos, el mayor de 819 ms, sin ningún fallo.

## 3. Tiempo

[TEST-RESULT] Control en serie, `pnpm defects` sin `--workers`, en la misma copia y justo después del cierre (`04-control-serie.txt`): 272/272, sin diferencias por caso.

| | `--workers=2` | Serie (control) |
|---|---|---|
| `pnpm defects` completo | **847 s** | **1703 s** |
| Corrida base | 205 s | 219 s |
| Suma de los casos | 1060 s (136 + 136 casos) | 1282 s |

- El cierre completo, con el `pnpm check` de Linux, tardó **23,5 min** (23:47:30 a 00:11:03). Los dos últimos cierres en serie, de la tarde anterior y con el mismo procedimiento, tardaron 44,5 min (`499d1c3`) y 42,5 min (`e42702a`), en otro estado de la máquina: sus pasadas de `test:db` tardaron 275–289 s, frente a 214–219 s en este.
- [INFERENCE] La reducción de este par (50 %) es mayor que la de TP-D (37 %). La suma de los casos en serie es un 21 % mayor, con una base solo un 7 % más lenta. La máquina pudo ir más lenta durante el control. Otra causa posible es que cada contenedor compartido acumule la mitad de bases. No se ha medido cuál de las dos pesa. La cifra prudente sigue siendo la de TP-D, un 37 % menos.

## 4. Cortes

| Prueba | Resultado |
|---|---|
| **Corte atendible:** salida cerrada (`… \| head -n 9`) con dos trabajadores en marcha | [TEST-RESULT] Limpieza completa: sin contenedores, sin copias, sin procesos `node` y árbol limpio |
| **Corte duro:** `Stop-Process -Force` del proceso principal, solo de él | [TEST-RESULT] En Windows, los trabajadores murieron con él (job de Node) sin limpiar: quedaron la copia de cada uno, el diario de defectos dentro de la copia y sus contenedores. El árbol real quedó intacto |
| `pnpm defects --restore` tras el corte duro | [TEST-RESULT] Quitó las copias y sus contenedores |

Con el corte duro, la corrida siguiente se negaría igualmente a empezar mientras queden contenedores `saas-test-*`.

## 5. Muestra

[TEST-RESULT] `pnpm defects --workers=2 --only=B4-21,B6A-12,B6A-01,B4-01,B9-26,B9-27` sobre `214455c` (`03-muestra.txt`):
- casos: unit, `sql`, `function`, `file` sobre `db/` (contenedor nuevo) y `file` fuera de `db/`;
- resultado: 6/6 detectados en 77 s, sin restos.

## 6. Límites

- Las copias son de `HEAD`: con código sin commit, `--workers` se niega. N2 (`--changed`) no lo necesita.
- Con N trabajadores hay N grupos de contenedores. La medición de TP-D vio un máximo de 234 % de CPU por contenedor con dos. No se ha probado con más de dos.
- El informe completo de `pnpm defects` no se versiona: incluye un fragmento de una cookie de sesión de una base de prueba desechable (R9).
