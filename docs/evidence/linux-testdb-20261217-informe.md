# `pnpm test:db` en Linux (Ubuntu WSL)

**Fecha:** 2026-12-17. **Autorización:** el usuario autorizó correr `test:db` en su Ubuntu de WSL. Cierra la limitación del informe final de la Fase 1 (§7, B9-03: «`pnpm test:db` no se ejecutó con Node sobre Linux»).

## Cómo

- Ubuntu 24.04.2 en WSL2 (kernel 6.18.58.1), con Node v26.15.0 y pnpm 12.29.0 instalados solo para el usuario (`~/.local/saas-node`; Node verificado con `SHASUMS256.txt`). El Node del sistema no se tocó.
- Copia limpia: `git clone` del repositorio local en el sistema de archivos de Ubuntu, `pnpm install --frozen-lockfile` y `pnpm build`. Sin archivos `.env`.
- Docker: el mismo servicio de Docker Desktop que usa Windows, con su integración de WSL. **No se montó el socket en ningún contenedor**, así que la decisión 7 del diseño B9 sigue en pie. Las pruebas crearon y borraron sus propios contenedores `saas-test-*`.
- Antes de la corrida, una prueba con un contenedor mínimo confirmó que Ubuntu llega a los puertos publicados en `127.0.0.1`.
- Se ejecutó después del cierre de bloque del refactor, nunca a la vez.

## Resultados

| Corrida | Commit | Resultado | Tiempo | Evidencia |
| --- | --- | --- | --- | --- |
| `pnpm test:db`, intensidad completa | `40bf099` (`main`) | [TEST-RESULT] 34 archivos, **726/726** | 147 s | [01](linux-testdb-20261217/01-test-db-40bf099.txt) |
| `pnpm check` | `2ebbb96` (rama `refactor/api-route-helpers`) | [TEST-RESULT] 13 archivos, 128/128; lint sin avisos | 9 s | [02](linux-testdb-20261217/02-check-2ebbb96.txt) |

Sin contenedores de prueba al terminar. Entorno y tiempos en [00](linux-testdb-20261217/00-entorno.txt); script en [script.sh](linux-testdb-20261217/script.sh).

## Límites

- Una sola pasada: muestra que la suite funciona en Linux, no mide su estabilidad.
- El servidor Docker es el mismo que en Windows; lo que cambia es el sistema operativo de Node y del arnés.
- [PROPOSAL] Si se quiere en cada cierre de fase, añadirlo a N3 es una decisión aparte.
