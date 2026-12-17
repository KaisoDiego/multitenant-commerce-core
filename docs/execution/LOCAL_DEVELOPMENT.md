# Desarrollo local

## Requisitos

- Node 26.15.0, según `.node-version`, y pnpm 12.29.0. La instalación rechaza otra versión mayor de Node.
- En este equipo ambos son portables y no alteran el Node del sistema. En Git Bash, desde la raíz: `source spikes/f1-riesgos/env.sh`.

## Comandos

| Comando | Qué hace |
|---|---|
| `pnpm install --frozen-lockfile` | Instala las versiones exactas |
| `pnpm check` | Lint, compilación, tipos y pruebas. Ejecutarlo antes de cada commit de código |
| `pnpm start:api` / `pnpm start:worker` | Arranca lo compilado con `.env` y `.env.auth` / `.env.worker` |
| `pnpm start:platform` | Arranca la administración de la plataforma, solo en `http://127.0.0.1:3100` |
| `pnpm platform:admin` | Nombra y retira administradores de plataforma. Sin argumentos muestra el uso |
| `pnpm db:local up` / `down` | Crea o arranca la base local / la detiene sin borrar datos. Requiere Docker y `pnpm build` |
| `pnpm db:migrate` | Aplica las migraciones pendientes. Con `--to NOMBRE`, hasta la indicada |
| `pnpm auth:account` | Crea, recupera, suspende y reactiva cuentas. Sin argumentos muestra el uso |
| `pnpm audit:verify` / `audit:check` | Comprueba la auditoría completa, contra los checkpoints guardados / desde PostgreSQL, sin leer registros |
| `pnpm audit:checkpoint` | Verifica lo nuevo y guarda un checkpoint en `.checkpoints/`, que simula el destino externo |
| `pnpm db:check` | Comprueba huellas, RLS y funciones instaladas |
| `pnpm inventory:reconcile` | Compara cada inventario con sus registros y su auditoría, en todos los comercios. Una línea JSON por diferencia; código 1 si hay alguna. No corrige nada. Usa `.env.admin` |
| `pnpm test:db` | Pruebas de aislamiento, migraciones y autenticación. Crea y borra sus propios contenedores (`saas-test-<corrida>-…`, en puertos libres): uno compartido y uno por cada archivo que afecta a todo el servidor (D-KIT-070). Tres archivos a la vez (D-KIT-102). `pnpm test:audit` sigue usando `saas-test-pg18` en el puerto 55433 |
| `pnpm test:audit` | Pruebas de la auditoría separada de Fase 1, con el mismo contenedor. Escriben su evidencia en `docs/evidence/f1-audit-*` solo con `SAAS_AUDIT_EVIDENCE=1` (D-KIT-085); sin la variable no tocan el árbol. No se ejecutan en `pnpm check` ni en `pnpm test:db` |
| `pnpm test:quick [ref]` | Desarrollo diario: solo las pruebas relacionadas con lo cambiado desde `ref` (por defecto `main`), y C3 y B6A-03 con una muestra fija. Si cambia `package.json` o la configuración de Vitest, las ejecuta todas. No sustituye a `pnpm check` ni a las corridas de cierre |
| `pnpm test:db:block` | Cierre de bloque (N2, `QUALITY_AND_ACCEPTANCE.md` §3.1): todo `test:db` con `SAAS_TEST_QUICK=1`, que reduce las cuatro pruebas de carga (C3: 2 de 5 cortes; B6-06: 20 de 200; B8-19: 1 de 3 semillas; B6-26: 20 de 100). El cierre de fase usa `pnpm test:db`, a intensidad completa |
| `pnpm preflight` | Antes de una corrida de cierre: versiones, Git, Docker, contenedores de prueba y ajenos, memoria, reloj, puertos en `TIME_WAIT` y evento 4227 de Windows. Solo lee; si algo falla, el cierre no empieza. Un contenedor ajeno se acepta con `--allow-running=nombre` |
| `pnpm defects --changed=<ref>` | Cierre de bloque (N2): solo los casos de defecto relacionados con lo cambiado desde `ref`, incluidos los archivos sin commit: casos nuevos, cambios `file` sobre archivos cambiados, cambios `function` cuya definición cambió, casos `sql` si cambió `db/migrations/` o `db/admin/`, y casos cuya prueba (`*.test.ts` fuera de `audit/`) cambió. Imprime el motivo de cada caso; con `--check` solo lista la selección. No se combina con `--only`. El cierre de fase ejecuta `pnpm defects` completo |
| `pnpm defects --workers=N` | Reparte los casos entre N trabajadores (1 a 8; el cierre de fase usa 3, D-KIT-102). La corrida base sigue siendo una, en el árbol real. Cada trabajador ejecuta sus casos en una copia de `HEAD` (`git worktree`, en `..\saas-defects-<familia>`) con sus propios contenedores (`saas-test-<familia>…`); el reparto usa las duraciones del último informe. Exige el árbol sin cambios de código: las copias son del último commit. Un solo informe. Si un corte no deja limpiar (`taskkill /F`, apagado), `pnpm defects --restore` quita las copias y sus contenedores |
| `SAAS_TEST_TIMING=<archivo>` | Con `test:db` o `pnpm defects`, anota en ese archivo (fuera del repositorio) la duración de cada paso de la preparación. Sin la variable no hace nada |

## Configuración

`pnpm db:local up` genera `.env`, `.env.auth`, `.env.platform`, `.env.support`, `.env.worker`, `.env.migrator` y `.env.admin`, con claves al azar y una credencial por proceso. No sobrescribe archivos existentes. Todos están excluidos de Git. No usar credenciales reales. Los procesos se detienen al iniciar si falta una variable, no es válida o encuentran la credencial de otro proceso.

## Base de datos

PostgreSQL 18 en el contenedor `saas-dev-pg18`, accesible solo desde este equipo en el puerto 55432. No usa otras instancias instaladas. Para empezar de cero: `docker rm -f saas-dev-pg18`, `docker volume rm saas-dev-pg18`, borrar los siete `.env` generados y `pnpm db:local up`.

**Otra base aislada y desechable** (por ejemplo, para una auditoría), sin tocar `saas-dev-pg18`: desde otra copia del repositorio, sin `.env`, definir `LOCAL_DB_NAME` y `LOCAL_DB_PORT` antes de `pnpm db:local up`. Por ejemplo, en Git Bash: `export LOCAL_DB_NAME=saas-audit-pg18 LOCAL_DB_PORT=55434`.

- Van juntas. El nombre empieza por `saas-` y no puede ser `saas-test-pg18`; el puerto no puede ser 55432 ni 55433.
- El contenedor y el volumen llevan ese nombre. Los `.env` que se generan apuntan a ese puerto, y los demás comandos (`db:check`, `inventory:reconcile`, `audit:*`) los usan sin más cambios.
- `db:local` se niega a usar unos `.env` de otra base: si su puerto no coincide, se detiene sin cambiar nada.
- Para borrarla: `docker rm -f NOMBRE`, `docker volume rm NOMBRE` y borrar los siete `.env` de esa copia.

- **Migraciones:** archivos `NNNN_nombre.sql` en `db/migrations/`. Una vez aplicados no se modifican. Se aplican por tramos, cada uno en su transacción; el comando se detiene en el primero que falla y conserva los anteriores. Los que cambian datos o añaden claves foráneas usan el formato descrito en `db/src/data-migration-file.ts` y exigen `MIGRATION_LOCK_TIMEOUT_MS`.
- **Funciones revisadas:** `access-functions.sql` (entrada a un comercio) y `guard-functions.sql` (única vía de escritura en `app`), en `db/admin/`, cada una con su archivo `.lock.json`. Cambiarlas exige revisión humana. `pnpm db:install access|guard --sha256 HUELLA` las instala; fuera de la base local requiere una autorización aparte (F1-B4-D11).
- **Datos de un comercio:** solo a través de `database.tenants.asMember`, que exige indicar la capacidad, o de `database.administration`. `saas_app` no puede escribir en `app`: los cambios pasan por las funciones de `guard`.

Sin base de datos, la API arranca: `/health/live` responde 200 y `/health/ready`, 503.

## Cuentas

No hay registro público ni recuperación por correo. Una persona puede crear su cuenta con una invitación de un Owner. `pnpm auth:account create --email CORREO --name NOMBRE` crea una cuenta y muestra la contraseña una sola vez. Usar solo datos inventados.

- **Base creada en un bloque anterior:** `pnpm db:local up` añade los roles, las tablas, las funciones y los `.env` que falten, sin borrar datos. Se detiene si alguna membresía no corresponde a un usuario.
- **Clave `AUTH_SECRETS`:** si se pierde, dejan de servir todos los segundos factores. Para cambiarla, añadir la nueva delante y conservar las anteriores.
- **Operaciones interrumpidas:** la API reconcilia las suyas al arrancar y cada cinco minutos; las del comando, con `pnpm auth:account reconcile`.
- **Escrituras:** las peticiones a `/api/v1/auth/` necesitan una cabecera `Origin` incluida en `ALLOWED_ORIGINS`.

## Plataforma y soporte

`apps/platform` es un proceso aparte, sin interfaz todavía: rutas bajo `/api/v1/platform`, con su propia sesión. Solo escucha en este equipo.

1. Crear la cuenta con `pnpm auth:account create` y activar su segundo factor a través de la API.
2. `pnpm platform:admin add --email CORREO --reason MOTIVO`.
3. Entrar en la plataforma con contraseña y segundo factor. Crear, suspender, reactivar y pedir soporte exigen además `POST auth/confirm`, válido diez minutos.

Para soporte: la plataforma pide (`POST support-requests`), un Owner aprueba desde la API (`POST /api/v1/tenants/ID/support-requests/ID/approve`) y la misma persona lee (`POST support-requests/ID/read`). Cada lectura queda en la auditoría del comercio. Las escrituras necesitan un `Origin` incluido en `PLATFORM_ALLOWED_ORIGINS`.

## Catálogo

Rutas bajo `/api/v1/tenants/ID`: `categories`, `products` y `products/ID/variants`, con `activate`, `deactivate`, `publish` y `unpublish`; y `POST visibility` para la visibilidad pública del comercio. Los cambios exigen `If-Match` con la versión leída (`ETag`). Precios y cantidades van como texto decimal; en CLP, sin decimales. Las únicas unidades son `unit`, `kg`, `g`, `l` y `ml`.

- **Base creada en un bloque anterior:** `pnpm db:local up` aplica `0006` y `0007`. La segunda se detiene, sin cambiar nada, si algún comercio tiene una moneda que no figura en `app.currencies` (por ahora, solo CLP).
- No hay catálogo público todavía: llega en Fase 2.

## Inventario

Rutas bajo `/api/v1/tenants/ID/inventory`: la lista, cada inventario, `movements`, `POST adjustments`, `POST ID/tracking` y `POST ID/availability`. Cada producto directo y cada variante tienen un inventario, que se crea con el elemento. Empieza en modalidad simple (disponible o no); en modalidad cuantificada lleva existencias.

- **Ajustes y recuentos:** `POST adjustments` exige la cabecera `Idempotency-Key`, de 8 a 128 caracteres. Si se repite la misma clave con el mismo contenido, devuelve el movimiento original (`200`); con otro contenido, `409 idempotency_key_reused`. Un ajuste lleva motivo; un recuento, `expected_version`. Las cantidades van como texto.
- **Modalidad y disponibilidad:** exigen `If-Match`, como el catálogo. La escala de un producto o una variante ya no se puede cambiar.
- **Base creada en un bloque anterior:** `pnpm db:local up` aplica `0008` a `0010`, que crean el inventario simple y disponible de cada elemento existente, comercio por comercio.
- **Reconciliación:** `pnpm inventory:reconcile`. Una diferencia se corrige con un ajuste o un recuento, nunca editando la base.

## Límites entre módulos

`tests/boundaries.test.ts` enumera lo que puede importar cada módulo. Añadir una entrada es una decisión de arquitectura, no un ajuste para que pase la prueba.

## Dependencias

Versiones exactas. pnpm rechaza las publicadas hace menos de 24 horas; si una corrección de seguridad urgente lo exige, se añade una excepción explícita y revisada en `pnpm-workspace.yaml`.
