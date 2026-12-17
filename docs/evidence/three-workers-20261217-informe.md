# Tres trabajadores en `test:db` y en `pnpm defects`

Fecha: 2026-12-17. Autorización: D-KIT-102 (medir tres trabajadores). Rama `test/three-workers`, commit `8e2a79e`: `maxWorkers: 3` en `vitest.db.config.ts` y `pnpm defects --workers=3`. Registros en [three-workers-20261217/](three-workers-20261217/).

Entorno: Windows 11, Node 26.15.0 portátil, pnpm 12.29.0, Docker Desktop (WSL2, 8 CPU y 6,8 GiB para Docker). Cada cierre se hizo en una copia limpia nueva, con el procedimiento de cierre vigente.

## 1. Procedimiento

1. **Cierre con tres trabajadores:** `8e2a79e`, `pnpm defects --workers=3`, de 03:50:57 a 04:09:43.
2. **Control con dos trabajadores:** `c720ee9`, el `main` vigente, `pnpm defects --workers=2`, de 04:21:31 a 04:45:29.
3. **Antes de cada cierre** (`03-orden-y-preflight.txt`): `TIME_WAIT` por debajo de 200, 10 min de reposo y `pnpm preflight` aprobado. La regla viene del informe del [cierre comparado](cierre-comparado-20261217-informe.md).

## 2. Equivalencia

[TEST-RESULT] Tres frente a dos, sin ninguna diferencia (`04-comparacion.txt`):

| Paso | Tres | Dos |
|---|---|---|
| `pnpm check` Windows y pruebas unitarias | aprobado | aprobado |
| `test:db` 1.ª, 2.ª y 3.ª pasada | 726/726 cada una | 726/726 cada una |
| `pnpm defects` | 272/272 detectados por la prueba esperada | 272/272 detectados por la prueba esperada |
| Contenedores sustituidos | ninguno | ninguno |
| `test:audit` | 182/182 | 182/182 |
| `check` Linux | aprobado | aprobado |
| Fallos | ninguno | ninguno |

Vigilante del reloj: 76 retrocesos, el mayor de 1009 ms, con tres trabajadores; 100 retrocesos, el mayor de 1032 ms, con dos.

## 3. Tiempo

[TEST-RESULT]

| Paso | Tres | Dos | Diferencia |
|---|---|---|---|
| `test:db`, 1.ª pasada | 168 s | 218 s | −23 % |
| `test:db`, 2.ª pasada | 158 s | 216 s | −27 % |
| Corrida base de `pnpm defects` (3.ª pasada) | 154 s | 209 s | −26 % |
| `pnpm defects` completo | 667 s | 862 s | −23 % |
| Suma de los casos | 1213 s | 1090 s | +11 % por caso |
| **Cierre completo** | **18,8 min** | **24,0 min** | **−22 %** |

Uso de Docker durante el cierre (`docker stats` cada 5 s):

| | Tres | Dos |
|---|---|---|
| CPU media | 88 % | 60 % |
| CPU máxima | 662 % | 503 % |
| Memoria máxima | 997 MiB | 792 MiB |

El 100 % es una CPU; Docker tiene 8 (800 %).

- Con tres a la vez, cada caso tarda un 11 % más, como ya se vio con dos en TP-D (un 8 %), pero el total baja.
- [INFERENCE] La máquina va lejos de su límite: la CPU media es baja y la memoria no llega a 1 GiB de 6,8.
- Es una sola pareja de corridas, en el mismo estado de la máquina: no es una media. El control tardó menos que los 27,6 min del cierre comparado, de dos horas antes, porque la máquina iba más rápida. Por eso se compara con el control y no con aquel.

## 4. Riesgos y límites

- **Pruebas sensibles a la carga** (R3, `deadlocks()`, `Retry-After`): ninguna falló con tres. Siguen en el [registro de inestables](REGISTRO_INESTABLES.md), y cualquier fallo nuevo se investiga según D-KIT-057 antes de seguir.
- **Por qué no se probó con cuatro:** el límite pasa a ser el archivo más largo, `functions-install`, de 44 s, y el riesgo de fallos por carga crece con cada trabajador.
- **Los casos de defecto en SQL** siguen con un archivo a la vez (`--maxWorkers=1`): un defecto que cambia roles es de todo el servidor.

## 5. Propuesta

[PROPOSAL] Adoptar tres trabajadores: `maxWorkers: 3` en `vitest.db.config.ts`, y `pnpm defects --workers=3` en el cierre de fase (QUALITY §3.1, N3).
