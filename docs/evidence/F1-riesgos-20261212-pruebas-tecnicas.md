# Pruebas técnicas cortas de Fase 1 (bloque 2) — 2026-12-12

**Autorización:** D-KIT-022. **Criterios previos:** [CRITERIOS.md](../../spikes/f1-riesgos/CRITERIOS.md), incluidos en el primer commit antes de escribir las pruebas.
**Código:** `spikes/f1-riesgos/`. Es desechable: no es la base del producto.

## Resultado

| Prueba | Resultado | Observación |
|---|---|---|
| 1. RLS y pool compartido | **PASA** 1.1 a 1.9 | Preliminar: no aprueba P-019 ni sustituye la auditoría |
| 2. pg-boss y Kysely | **PASA** 2.1 a 2.7 | Adaptador oficial `fromKysely`; sin Redis |
| 3. Better Auth y 2FA | **PARCIAL** | Cumple 3.1 a 3.9. No cumple 3.10: una sesión abierta antes de activar 2FA sigue siendo válida (O-007) |
| 4. TypeScript 7 y herramientas | **PASA** 4.1 a 4.5 | `typescript-eslint` no es compatible; `oxlint` sí |

El criterio 3.10 no figuraba en la lista previa. Se añadió durante la ejecución porque el usuario exige rechazar las sesiones que no completaron el segundo factor, y los criterios 3.1 a 3.9 no cubrían este caso.

## Entorno

[CODE] Windows 11, Node 26.15.0 portable (SHA-256 comprobado con el archivo oficial `SHASUMS256.txt`), pnpm 12.29.0, Docker 29.1.3.

| Componente | Versión |
|---|---|
| PostgreSQL | 18.7, imagen `postgres:18-alpine@sha256:160c9d77c84f677c94b26bd4756374f9e5a482a2d225b727776e4d8ad864bf58` |
| TypeScript | 7.0.2 |
| Fastify / Zod | 5.12.8 / 4.6.7 |
| Kysely / pg | 0.29.9 / 8.23.1 |
| pg-boss | 12.41.0 |
| Better Auth | 1.7.30 |
| Vitest / Vite | 5.1.2 / 8.4.2 |
| oxlint / oxlint-tsgolint | 1.97.0 / 7.0.2009 |

Todas son versiones estables. El árbol completo está en `pnpm-lock.yaml`.

PostgreSQL usó un contenedor propio, con datos en memoria, escuchando solo en `127.0.0.1:55432` y con contraseñas aleatorias. No se usaron las instancias ni los contenedores que ya existían.

## Cómo repetirlo

Desde `spikes/f1-riesgos`, en Git Bash, con Docker activo:

```bash
source env.sh
pnpm install --frozen-lockfile
./db.sh arriba      # base nueva
pnpm test           # pruebas 1, 2 y 3
./prueba4.sh        # prueba 4
./db.sh abajo
```

Cada ejecución de `pnpm test` necesita una base nueva.

## Registros

| Archivo | Contenido | Código |
|---|---|---:|
| [01](f1-riesgos-20261212/01-primera-ejecucion-con-fallo-3.8.txt) | Primera ejecución guardada, con el fallo de 3.8 | 1 |
| [02](f1-riesgos-20261212/02-prueba4-typescript-herramientas.txt) | Prueba 4 completa | 0 |
| [03](f1-riesgos-20261212/03-typescript-eslint-incompatible.txt) | Rechazo de `typescript-eslint` | error |
| [04-1](f1-riesgos-20261212/04-suite-ejecucion-1.txt), [04-2](f1-riesgos-20261212/04-suite-ejecucion-2.txt), [04-3](f1-riesgos-20261212/04-suite-ejecucion-3.txt) | Tres ejecuciones, cada una con una base nueva | 0 |

[TEST-RESULT] Las tres ejecuciones dan 25 pruebas correctas y 1 fallo esperado. Ese fallo es 3.10, marcado con `it.fails`: si algún día se corrige, la suite avisará.

## Detalle

### Prueba 1

- [TEST-RESULT] El rol `app` no es propietario ni superusuario, y no tiene `BYPASSRLS`.
- [TEST-RESULT] 200 transacciones alternando dos tenants sobre 2 conexiones, 20 de ellas con error provocado: ninguna fila ajena.
- [TEST-RESULT] Inversa: con contexto de sesión en lugar de transacción, la contaminación aparece. La prueba la detecta.
- [TEST-RESULT] Al terminar la transacción el parámetro queda como texto vacío, no como `NULL`. La política necesita `nullif`; sin él, la consulta daría error en vez de cero filas.
- [INFERENCE] RLS confía en el tenant que fija la aplicación. Si el backend fija un tenant sin validar la membresía, RLS no lo impide. Esa validación corresponde a los bloques 4 y 6.

### Prueba 2

- [TEST-RESULT] La fila de dominio y la tarea comparten la misma transacción de PostgreSQL (mismo `xmin`).
- [TEST-RESULT] Con `ROLLBACK` o con un error SQL posterior no queda ninguna de las dos. Con `COMMIT`, el worker la procesa una vez.
- [TEST-RESULT] Inversa: si se omite la opción `db`, la tarea sobrevive al `ROLLBACK`. Es un error fácil de cometer y no produce aviso; conviene un único punto de encolado.
- No se probaron la caída del worker, los reintentos ni la concurrencia. Haber visto un solo procesamiento no significa *exactly-once*.

### Prueba 3

- [TEST-RESULT] Tras la contraseña y antes del código TOTP, las rutas protegidas responden 401.
- [TEST-RESULT] Cerrar o revocar una sesión tiene efecto en la petición siguiente.
- [TEST-RESULT] **Hueco O-007.** Con una sesión abierta en otro equipo solo con contraseña, al activar 2FA esa sesión pasa de 403 a 200 en la ruta sensible.
  - Causa: `twoFactorEnabled` describe la cuenta, no la sesión.
  - Alternativa probada: revocar las demás sesiones al activar 2FA. La sesión previa pasa a 401.
  - Alternativa no probada: guardar en cada sesión si completó el segundo factor.
- [TEST-RESULT] **O-008.** El cliente puede enviar `trustDevice: true`; después, ese navegador entra solo con contraseña. [CODE] La duración por defecto es de 30 días.

### Prueba 4

- [TEST-RESULT] Comprobación de tipos estricta, build y arranque del JavaScript generado en Node 26.
- [TEST-RESULT] `oxlint` con reglas de tipos detecta una promesa sin esperar, introducida a propósito. `tsc` detecta un error de tipos introducido a propósito.
- [TEST-RESULT] `typescript-eslint` 8.75.0 se detiene con el mensaje «does not support TS 7.0».

## Problemas y soluciones

| Problema | Tipo | Solución |
|---|---|---|
| 3.8 falló: aparecía la cookie `session_data` | Prueba imprecisa | [CODE] Better Auth la envía vacía y caducada para borrarla. Ahora se exige que nunca lleve contenido, y una inversa confirma que la caché se detectaría |
| Los tipos de Better Auth citan `bun:sqlite` | Integración menor | Declaración local de dos líneas, sin desactivar `skipLibCheck: false` |
| pnpm exceptuó solo `fastify@5.12.9`, con menos de 24 h publicada | Configuración | Se usa 5.12.8 y `minimumReleaseAgeStrict: true` |
| `fromKysely` recibía un argumento de más | Error propio | Corregido; lo detectó `tsc` |
| Lint: acceso opcional inseguro en una prueba | Error propio | Validación con Zod |
| Red lenta y descargas interrumpidas | Entorno | Se reanudaron |

## Limitaciones

- No se midió rendimiento. No se probó en Linux ni en un VPS.
- Las pruebas no cubren códigos de respaldo, límite de intentos de 2FA ni recuperación de cuenta.
- React Router no formaba parte de estas pruebas.
