# Esqueleto del monorepo (Fase 1, bloque 3) — 2026-12-12

**Autorización:** D-KIT-023. **Criterio del plan:** build, lint, tipos y pruebas desde una instalación limpia.
**Código verificado:** commit `f82ccc9`. Cómo usarlo: [LOCAL_DEVELOPMENT.md](../execution/LOCAL_DEVELOPMENT.md).

## Resultado: criterio cumplido

| Comprobación | Resultado | Registro |
|---|---|---|
| Clon limpio en Windows 11, Node 26.15.0 | [TEST-RESULT] Pasa: 37 pruebas; 2 omitidas porque Windows no entrega `SIGTERM` | [01](f1-b3-20261212/01-clon-limpio-windows.txt) |
| Copia limpia en Linux, `node:26.15.0-alpine` | [TEST-RESULT] Pasa: 39 de 39 | [02](f1-b3-20261212/02-clon-limpio-linux.txt) |
| Defectos a propósito: promesa sin esperar, error de tipos e importación prohibida | [TEST-RESULT] Los tres hacen fallar `pnpm check` (ejecutado sobre `7badf90`) | [03](f1-b3-20261212/03-inversas.txt) |
| API compilada contra PostgreSQL 18.7 real | [TEST-RESULT] 200 disponible, 503 con la base congelada, 200 al recuperarse y tras cortar conexiones | [04](f1-b3-20261212/04-api-con-postgresql.txt) |

Comando: `pnpm install --frozen-lockfile && pnpm check`.

## Qué se creó

| Módulo | Contenido | Fuente |
|---|---|---|
| `packages/domain` | Clases de error | ENT-006 §3.4 y §9.4 |
| `packages/application` | Comprobación de dependencias y resumen seguro de errores | ENT-006 §2.1 |
| `packages/contracts` | Formato de error y de salud | ENT-006 §3.4 (D45) |
| `packages/db` | Conexión y cierre | ENT-009 §9 |
| `apps/api` | Configuración, errores uniformes, `/health/live` y `/health/ready` | ENT-009 §10, §13.4 y §14 |
| `apps/worker` | Configuración, vigilancia de la base y cierre ordenado | ENT-009 §9.3 |
| `tests` | Límites entre módulos y arranque de los procesos compilados | P-020 |

## Comportamiento comprobado

- El proceso no arranca con configuración inválida. Nombra las variables, nunca sus valores.
- `APP_ENV` es obligatorio: no se supone desarrollo.
- Los errores internos no exponen SQL, mensajes ni valores en la respuesta o en los registros. A cambio, el registro no guarda el mensaje original: conserva tipo, código, causas y ubicación.
- Los registros guardan el patrón de la ruta, no la URL, y omiten cabeceras, cuerpo y dirección del cliente.
- `request_id` lo genera siempre el servidor.

## Problemas y soluciones

| Problema | Solución |
|---|---|
| Con una URL mal formada, Fastify omitía el formato uniforme y devolvía la URL recibida | Mismo manejador mediante `frameworkErrors`, con prueba |
| El registro de un 503 no decía qué dependencia falló | Se registran la dependencia y el código de la causa, con prueba |
| El lint no resolvía los tipos de `tests/` | `tsconfig.json` cubre también las pruebas; la compilación usa `tsconfig.build.json` |
| `requestIdLogLabel` está obsoleto en Fastify | Sustituido por `logController` |

## Límites

- No hay tablas, roles, RLS, migraciones, pg-boss, autenticación ni funciones comerciales.
- Las comprobaciones son locales: no existe CI en un servidor porque no hay remoto y GitHub Actions no está aprobado. Nada obliga a ejecutarlas antes de un commit.
- La lectura de configuración está repetida en la API y el worker. Se unificará si crece.
- `pino` 10.4.0 es dependencia directa del worker; es el mismo registrador que incluye Fastify.
- No se midió rendimiento.
