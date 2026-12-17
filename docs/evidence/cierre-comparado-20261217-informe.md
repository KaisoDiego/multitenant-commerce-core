# Cierre de fase antes y después, en el mismo estado de la máquina

Fecha: 2026-12-17. Petición del usuario: «quiero datos limpios». Las cifras anteriores comparaban corridas de días distintos, y el estado de la máquina cambia el tiempo de una misma corrida hasta un 40 %. Esta medición ejecuta, en la misma sesión de la máquina, el cierre del commit original y el cierre actual.

Registros en [cierre-comparado-20261217/](cierre-comparado-20261217/). Entorno: Windows 11, Node 26.15.0 portátil, pnpm 12.29.0, Docker Desktop (WSL2). Ningún contenedor ajeno en marcha al empezar cada cierre.

## 1. Qué se comparó

| | Original | Actual |
|---|---|---|
| Commit | `5dfbd72`: Fase 1 en `main` (D-KIT-064), el de la medición de P0 | `c720ee9`: `main` con `--workers` (D-KIT-101) |
| Protocolo | El de entonces: 3 pasadas de `test:db`, `pnpm defects` con su propia corrida base, `test:audit` y `check` en Windows y Linux | El vigente (QUALITY §3.1, N3): 2 pasadas de `test:db`, `pnpm defects --workers=2` cuya base es la 3.ª pasada, `test:audit` y `check` en Windows y Linux |
| Pruebas / defectos | 722 / 269 | 726 / 272 |
| Producto | — | Mismos árboles de `db/migrations`, `db/admin` y `db/src` (`01` y `04`) |

El cierre actual hace algo más de trabajo: 4 pruebas y 3 defectos más.

## 2. Orden y estado de partida

1. **Original:** de 00:53 a 02:21.
2. **Actual, justo después:** de 02:21 a 02:53 (`02-actual-tras-original.txt`).
   - [TEST-RESULT] Salió afectado: la segunda pasada falló por agotamiento de puertos (§4), y `pnpm defects` tardó 1185 s frente a 970 s en la corrida siguiente.
   - No se usa para la comparación.
3. **Actual, desde un estado limpio:** a petición del usuario, se esperó a que `TIME_WAIT` bajara de 200 y se dejaron 10 min de reposo. Tras ese reposo, `TIME_WAIT` estaba en 3 y `pnpm preflight` aprobó (`03-espera-y-preflight.txt`). El cierre fue de 03:04 a 03:32 (`04-actual-estado-limpio.txt`). Es el que se compara.

[INFERENCE] Las dos corridas se hicieron en el mismo estado general de la máquina: la primera pasada de `test:db` del actual tardó 273 s tras el original y 271 s tras el reposo. La comparación sigue siendo de un solo par; no es una media.

## 3. Resultado

[TEST-RESULT]

| Paso | Original | Actual |
|---|---|---|
| `install` | 4 s | 4 s |
| `check` Windows | 30 s | 27 s |
| Pruebas unitarias con informe | 12 s | 12 s |
| `test:db`, 1.ª pasada | 595 s | 271 s |
| `test:db`, 2.ª pasada | 593 s | 267 s |
| `test:db`, 3.ª pasada | 601 s | — (es la base de `pnpm defects`: 263 s) |
| `pnpm defects` | 3301 s (base 577 s) | 970 s (base 263 s) |
| `test:audit` | 87 s | 69 s |
| `check` Linux | 68 s | 33 s |
| **Cierre completo, de principio a fin** | **88,4 min** | **27,6 min** |
| Suma de pasos sin el `check` de Linux | 87,1 min | 27,0 min |

- **El cierre completo bajó un 69 %:** de 88,4 a 27,6 min, unas 3,2 veces más rápido.
- **Las tres pasadas de `test:db` y `pnpm defects` juntas:** 5090 s frente a 1508 s, un 70 % menos.
- **Una pasada de `test:db`:** 593–601 s frente a 267–271 s, un 55 % menos.

**Calidad:**
- [TEST-RESULT] Original: 269/269 defectos detectados por la prueba esperada.
- [TEST-RESULT] Actual: 272/272. Frente al original, solo cambian B9-26, B9-27 y B9-28, que se añadieron después (`05-comparacion.txt`).
- [TEST-RESULT] Actual: las tres pasadas y `test:audit` no difieren del cierre de `1d07ced` (`05-comparacion.txt`).

## 4. Fallos investigados (D-KIT-057)

Anotados en el [registro de inestables](REGISTRO_INESTABLES.md). Ninguno se repitió para que pasara.

| Corrida | Fallo | Causa | Clase |
|---|---|---|---|
| Original, 2.ª pasada | B5-13, `Retry-After` "1" frente a "2" | El retroceso del reloj de Docker, unos 600–800 ms cada ~29 s en esa ventana. El código de `5dfbd72` es anterior a la tolerancia de ±1 s (D-KIT-091) | prueba; ya corregida en `main` |
| Actual tras el original, 2.ª pasada | `audit.test.ts` «cambiar request_id»: `connect EADDRINUSE` | Agotamiento de puertos locales de Windows: evento 4227 a las 02:28:12 y 1367 puertos en `TIME_WAIT`, tras unos 90 min seguidos de conexiones del cierre original | entorno |

El cierre actual en estado limpio no tuvo ningún fallo. [TEST-RESULT] En esa corrida, el vigilante del reloj vio 114 retrocesos, el mayor de 1755 ms.

## 5. Lectura

- [INFERENCE] La cifra limpia es **−69 %, de 88 a 28 min**.
- La cifra anterior, de 84,6 a 23,5 min (−72 %), mezclaba días distintos. Los dos valores de entonces salieron más bajos que los de esta noche porque la máquina iba más rápida en esas corridas.
- No se deben encadenar cierres: el segundo hereda los puertos en `TIME_WAIT` del primero. `pnpm preflight` lo detecta antes de empezar.
