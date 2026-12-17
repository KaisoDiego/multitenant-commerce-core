# Pruebas: diagnóstico de funcionamiento y consumo, y plan de optimización

- **Fecha:** 2026-12-14. **Autor:** el agente de ejecución, a petición del usuario.
- **Estado:** revisión 2 aprobada. P0 y P1 integradas en `main` (D-KIT-068, D-KIT-069). **P2 integrada** con el diseño de D-KIT-070 y un trabajador (D-KIT-071, D-KIT-072) ([informe](../evidence/opt-p2-20261215-informe.md)). **P3 integrada** (D-KIT-073, D-KIT-074). **Dos trabajadores** en `test:db` integrados (D-KIT-075, D-KIT-076) ([informe](../evidence/opt-workers-20261216-informe.md)). Informe de P3: [aquí](../evidence/opt-p3-20261215-informe.md). **Ventana de `deadlocks()`** integrada (D-KIT-077, D-KIT-080) ([informe](../evidence/opt-deadlocks-20261216-informe.md)). **P4 O6** integrado (D-KIT-083, D-KIT-084) ([informe](../evidence/opt-p4-o6-20261216-informe.md)). **P4 O9** integrado (D-KIT-085, D-KIT-086); plan completo ([informe](../evidence/opt-p4-o9-20261216-informe.md)). P4 sin autorizar. La revisión 1 (desde «Resumen») se conserva tal como se aprobó provisionalmente (D-KIT-059); donde difiere de la revisión 2, prevalece la revisión 2.
- **Cómo se hizo:** leyendo el código y los registros guardados, sin ejecutar pruebas ni usar Docker, mientras corrían las corridas de cierre sobre `42cad5b`.
- **Etiquetas:**
  - [TEST-RESULT]: medido en un registro existente.
  - [CODE]: leído en el código.
  - [INFERENCE]: deducido, sin medir.
  - [PROPOSAL]: propuesta.
- **Ninguna estimación de ahorro es una medida.** Las cifras de §5 son órdenes de magnitud para decidir; la fase P0 (§7) existe para medirlas antes de comprometer nada.

## Revisión 2 (2026-12-14, sobre `main` en `5dfbd72`; D-KIT-066)

Revisión del plan contra el código y los registros posteriores a A-07, A-08 y A-09. Hecha leyendo, sin ejecutar pruebas.

**Datos de P0:** [informe de medición](../evidence/opt-p0-20261215-informe.md) (2026-12-15). Sus ahorros recalculados (§5) sustituyen a las estimaciones de esta revisión; O2 queda descartado y O3 pasa a `STRATEGY WAL_LOG`.

### R2.1 Cifras que cambiaron [TEST-RESULT]

Fuente: registros `f1-b9-20261214/32` a `39` y el [informe final](../evidence/F1-20261214-informe-final.md), sobre `7f2931a`.

| Cifra | Revisión 1 (`5c89a52`) | Hoy (`7f2931a`) |
|---|---|---|
| `pnpm test:db` | 33 archivos, 722 pruebas; 470–477 s | Igual; 476–482 s |
| `pnpm check` | — | Linux 109/109; Windows 106 + 3 omitidas |
| `pnpm test:audit` | «16 pruebas» (eran archivos) | 17 archivos, 182 pruebas |
| Casos de defectos | 291 clasificados, 265 aplicables (y «264» en el resumen) | 295 clasificados, 269 aplicables (B9-22 a B9-25) |
| `pnpm defects` | 43,3 min, base 476 s | 46,8 min, base 476 s; casos ~39 min |
| Cierre completo | ~71 min | ~73 min (22:01–23:14) |
| Retroceso del reloj | hasta 1,5 s | 282 retrocesos, máx. 1977 ms en el cierre; 4463 ms según el auditor |

La mediana de 5,2 s de coste fijo por caso (§2.2) es de corridas anteriores: P0 la vuelve a medir.

### R2.2 O2 tal como estaba no es viable [CODE]

- `db/admin/guard-functions.sql`: abrir un acceso de soporte exige `current_setting('fsync') = 'on'` (si no, `GD015`) y fuerza `synchronous_commit = on`. B6-31 (`db/test/support-access.test.ts`) apaga `fsync` con `ALTER SYSTEM` y espera `GD015`.
- Con `fsync=off`, fallarían todas las pruebas de soporte: no sería equivalente. Un `-c` en `docker run` prevalece sobre `postgresql.auto.conf`, y B6-31 ya no podría apagar `fsync`. `synchronous_commit=off` en el servidor perdería commits confirmados en `killAndRestart`.
- **O2 revisado:** `fsync` y `synchronous_commit` no se tocan. Solo candidatos sin efecto en el comportamiento (`full_page_writes=off`, `max_wal_size`, `checkpoint_timeout`, `shared_buffers`), nunca `-c fsync`, y solo si P0 mide una ganancia clara. El ahorro de 15–40 % de §5 ya no se sostiene.

### R2.3 Pruebas que dependían del reloj (A-08) [CODE]

Ya no dependen del reloj de pared:
- `agePending` envejece las operaciones pendientes.
- Los listados se comparan contra `created_at` guardado o por identificador.
- El intento de soporte se envejece 6 min.

Siguen **sensibles a la carga**, y O4 y O5 pueden volver a exponerlas:
1. `atAge` (`db/test/support-access.test.ts`): exige que fijar y leer tarde menos de 0,4 s, con 10 intentos.
2. `expect.poll` sin `timeout` (1 s por defecto) para esperas de bloqueo en `operations`, `suspension`, `identity`, `auth`, `retries`, `data-migrations`, `context` y `support-access`.
3. `deadlocks()` (`db/test/support/shop.ts`): pausa fija de 1,2 s antes de leer `pg_stat_database`.
4. C3 de suspensión: carreras escalonadas con `setTimeout`.

[INFERENCE] Los contenedores comparten el reloj de la misma máquina virtual: el paralelismo no crea retrocesos, pero puede aumentarlos si dependen de la carga. Ante una intermitencia se baja N. Ensanchar ventanas de prueba es cambiar pruebas, y necesita decisión del usuario.

### R2.4 El impedimento de §8

- La reverificación del auditor terminó, y D-KIT-061 cerró A-08 y A-09 sin otra. [INFERENCE] No hay ninguna sesión del auditor activa.
- El choque técnico sigue: nombre y puerto fijos (`saas-test-pg18`, 55433) en `server.ts`, `defects/run.ts` y la copia del auditor. Hasta P2, sin sesión del auditor con Docker mientras se mide. P2 los hace únicos por corrida.

### R2.5 Riesgos que la revisión 1 no recogía

| # | Riesgo | Mitigación |
|---|---|---|
| R1 | O2 y `fsync` (R2.2) | O2 reducido y medido |
| R2 | El `ALTER SYSTEM` de B6-31 persiste en el servidor. Con contenedor reutilizado (O5), un caso interrumpido lo deja al siguiente | Comprobar `pg_settings`, `pg_roles` y `pg_database` tras cada caso; contenedor nuevo si difiere |
| R3 | Sensibilidad a la carga (R2.3) | N pequeño; tres pasadas con vigilante del reloj; D-KIT-057 |
| R4 | B9-10 del informe final se apoya en que «cada base de prueba aplica 0001 a 0013 desde cero». O3 cambia esa base | Decisión del usuario. §4.2 sigue desde cero. Prueba de equivalencia entre plantilla y camino completo |
| R5 | `pnpm test:audit` usa el mismo `server.ts`, y los scripts del auditor asumen el nombre y el puerto | La equivalencia incluye `test:audit`. Los archivos del auditor no se tocan sin O9 |
| R6 | Plantilla obsoleta con O5: unos 27 cambios `file` de defectos tocan el migrador, las migraciones de datos, `roles.sql`, `0001` o el instalador | Huella de las entradas de la plantilla; si difiere, camino completo |
| R7 | ~109 cambios `file` modifican el árbol de trabajo | En serie, salvo que P0 justifique una copia por trabajador |
| R8 | Puertos efímeros de Windows y RAM (WSL 7 GB y otros contenedores) | Medir en P0 y P2; O10 |
| R9 | Secretos en registros (B5-30 guardó una cookie) | La evidencia de P0 guarda solo tiempos; inspección antes de cada commit |
| R10 | Comparar antes y después cuando `main` avanza con docs | «Mismo producto» = mismo hash de árbol de las rutas del producto, registrado en la evidencia |
| R11 | Un contenedor por trabajador (`VITEST_POOL_ID`) | Con él, `killAndRestart` solo tumba el suyo y desaparece F12 |

### R2.6 Fases revisadas [PROPOSAL]

Cada fase necesita autorización expresa en el DECISION_LOG. Cada una va en su rama y su PR, sin integrar sin autorización.

| Fase | Qué cambia | Archivos |
|---|---|---|
| **P0. Medir** (autorizada, D-KIT-066) | Marcas de tiempo opcionales (`SAAS_TEST_TIMING`); script de equivalencia; `docker stats`, `docker events` y vigilante del reloj fuera de Git; microensayos en contenedores propios | `db/test/support/{server,database,timing}.ts`, `scripts/compare-test-reports.ts`, `tsconfig.json` |
| **P1. Bajo riesgo** | O10 (comprobación previa de solo lectura), O7 (`test:db:quick`; el cierre no cambia), O8, O2 reducido si P0 lo justifica | `package.json`, `apps/api/test/db/support.ts`, `db/test/support/server.ts`, `scripts/*` |
| **P2. Plantilla y paralelismo** | O4 (un contenedor por trabajador, nombre y puerto únicos, N desde 2) y O3 (plantilla verificada en cada copia; §4.2 desde cero; prueba de equivalencia de plantilla). Necesita revisión humana | `db/test/support/*`, `vitest.db.config.ts`, `defects/run.ts` (filtro de contenedores), una prueba nueva en `db/test/` |
| **P3. Ejecutor de defectos** | O5 (contenedor por trabajador; contenedor nuevo para los casos globales; `file` en serie; comprobación de contaminación con control negativo) | `defects/run.ts`, `defects/model.ts`, `db/test/support/server.ts` |
| **P4. Protocolo de cierre** | O6 (la corrida base reutiliza el JSON de la tercera pasada; siguen siendo tres pasadas) y O9 | `defects/run.ts`, `QUALITY_AND_ACCEPTANCE.md` §3.1, archivos del auditor (solo O9) |

**Equivalencia en cada fase**, sobre la misma huella de producto:
1. Producto intacto, candados iguales y hash de las fuentes normativas.
2. `node scripts/compare-test-reports.ts vitest` sin diferencias en `test:db` ×3, `test:audit` y las unitarias.
3. Tres pasadas de `test:db` con el vigilante del reloj.
4. `pnpm defects` 269/269, comparado caso a caso con `compare-test-reports.ts defects`.
5. `pnpm check` en Windows y en Linux (`node:26.15.0-alpine`, sin el socket de Docker).

**Decisiones del usuario por delante:**
- alcance de P1 a P4, con los datos de P0;
- los `deploy-*` durante los cierres (O10);
- la base de B9-10 (O3) y N;
- bajar N o tocar ventanas de prueba;
- la revisión del auditor (O5);
- cambiar D-KIT-034 (O6);
- el acuerdo del auditor (O9).

**Estimación** [INFERENCE]: 4,5 días base del agente; con el margen de 2,6–3,8× de CLAUDE.md, **unos 12–17 días**:

| Fase | Con margen |
|---|---|
| P0 | 1,3–1,9 días |
| P1 | 1,6–2,3 días |
| P2 | 3,9–5,7 días |
| P3 | 3,9–5,7 días |
| P4 | 1,0–1,5 días |

No incluye las esperas de decisiones. Sustituye a la estimación de §7.

## Revisión 1 (sobre `5c89a52`)

## Resumen

1. **Hoy, un cierre completo tarda unos 71 minutos.** [TEST-RESULT] Sobre `5c89a52`, de 14:40 a 15:51, con este reparto:

   | Etapa | Tiempo |
   |---|---|
   | Tres pasadas de `pnpm test:db` | 24 min |
   | `pnpm defects` | 43 min: su corrida base, 8 min, y 264 casos, 35 min |
   | `pnpm check` en Linux, con la instalación | 2,5 min |
   | `pnpm check` en Windows y `pnpm test:audit` | algo más de 1 min |

2. **El tiempo no se va en las pruebas, sino en prepararlas y en repetirlas.** En los casos de defectos, cada caso dedica una mediana de **5,2 s** a arrancar Vitest, crear un contenedor de PostgreSQL nuevo, esperar a que acepte conexiones y preparar la base. Sus pruebas tardan una mediana de **0,1 s** (§3.2). Y el cierre ejecuta la batería de base de datos completa **cuatro veces**: tres pasadas y la corrida base de defectos.
3. **Todo corre en serie y en un único núcleo útil.** Un archivo de base de datos tras otro, y un caso de defecto tras otro, aunque Docker tiene 8 CPU asignadas.
4. **PostgreSQL de pruebas corre con la configuración durable de producción**, con `fsync` y `full_page_writes` activados, y crea varias bases desde cero por archivo: 13 migraciones e instalación de 73 funciones verificada dos veces.
5. **Hay un plan de cinco fases** (§7). Con él estimo [INFERENCE]:

   | Qué | Hoy | Estimado |
   |---|---|---|
   | Cierre completo | 71 min | 20–25 min |
   | Una pasada de `pnpm test:db` | 8 min | 2–3 min |
   | `pnpm defects` | 43 min | 10–12 min |

   No se quita ninguna prueba del cierre, y cada fase tiene una comprobación de equivalencia.
6. **Cuándo implementarlo:** después de la decisión de cierre de la Fase 1 y antes de empezar la Fase 2 (§8). La fase P0 de medición puede adelantarse en cuanto el auditor termine su reverificación.

## 1. Cómo funcionan hoy las pruebas

### 1.1 Comandos

| Comando | Qué ejecuta | Necesita Docker |
|---|---|---|
| `pnpm check` | `lint` (oxlint con tipos), `build` (`tsc -b`), `typecheck` y `test` (`vitest.config.ts`): pruebas unitarias de `apps/*/test`, `packages/*/test` y `tests/`, sin las de base de datos ni las de auditoría | No |
| `pnpm test:db` | `vitest.db.config.ts`: 33 archivos de `db/test` y de `{apps,packages}/*/test/db`, sin las de auditoría; 722 pruebas | Sí |
| `pnpm test:audit` | `vitest.audit.config.ts`: las 16 pruebas de los auditores, que reescriben su evidencia en `docs/evidence/` | Sí |
| `pnpm defects` | `defects/run.ts`: 291 casos clasificados, 265 aplicables. Corrida base y después un proceso de Vitest por caso | Sí |

### 1.2 El cierre (D-KIT-034 y diseño F1-B9 §10)

Se ejecuta en una copia limpia (`git clone`), una corrida tras otra y nunca en paralelo:

1. `pnpm check` en Linux, en `node:26.15.0-alpine` sin el socket de Docker, con la instalación del lockfile.
2. Instalación sin red y `pnpm check` en Windows.
3. Tres pasadas de `pnpm test:db`.
4. `pnpm defects` completo, que incluye su propia corrida base.

Desde D-KIT-083 (O6): dos pasadas de `pnpm test:db` y `pnpm defects` completo, cuya corrida base ejecuta todos los archivos de `test:db` y es la tercera pasada.
5. `pnpm test:audit`.

### 1.3 PostgreSQL y Docker en `pnpm test:db` [CODE]

- **Servidor**
  - `globalSetup` (`db/test/support/server.ts`) borra el contenedor `saas-test-pg18` si existe y crea uno nuevo, `postgres:18-alpine`, en `127.0.0.1:55433`, con una contraseña aleatoria del administrador.
  - Espera hasta 30 s, preguntando cada 500 ms, porque la imagen arranca dos veces al inicializar.
  - Al terminar lo borra con su volumen.
  - Hay **un servidor por corrida**.
- **Una base por archivo, y a veces por prueba.** `createProduct()` (`db/test/support/database.ts`) hace:
  1. `CREATE DATABASE t_<uuid>`, con la plantilla por defecto.
  2. `roles.sql`, que crea los roles si no existen y revoca permisos de la base. Los roles son **globales del servidor**.
  3. Seis `ALTER ROLE … PASSWORD`, con una contraseña por rol y por proceso de pruebas.
  4. Las 13 migraciones con el migrador real: sumas de comprobación, tabla de control y migraciones de datos (`0003`, `0007`, `0009`, `0010` y `0013`).
  5. `installReviewedFunctions` para `access` y `guard`. Para cada esquema: conectar, describir las funciones, `BEGIN`, borrar todas, ejecutar el script (`guard`, 1764 líneas y 67 funciones; `access`, 115 líneas y 6), describirlas otra vez y comparar con el `.lock.json`, `COMMIT`, y **abrir otra conexión para comprobarlas una segunda vez**.
  6. Solo con `pnpm defects`, el SQL del defecto (`DEFECT_SQL`).
- **Cuántas bases se crean**
  - 30 de los 33 archivos llaman a `createProduct` o `createEmpty`. Varios lo hacen más de una vez: `auth-schema` 4, y `catalog-data`, `inventory-data`, `inventory-migration` e `inventory-concurrency` 2 cada uno.
  - Cinco archivos crean una base **antes de cada prueba** (`beforeEach`):
    - con `createProduct`: `audit.test.ts`, con unas 48 pruebas, y `functions-install.test.ts`;
    - con `createEmpty`: `data-migrations.test.ts`, `migrations.test.ts` y `auth-schema.test.ts`.
  - [INFERENCE] En total, unas 130 bases por pasada de `test:db`. Es un recuento sobre el código, no una medida.
- **Cierre de cada base:** `close()` termina los pools, espera como mucho 2 s y hace `DROP DATABASE … WITH (FORCE)`.
- **Conexiones:** cada base mantiene pools por rol, de hasta 25 conexiones en `shared()`. Las pruebas de API arrancan además Fastify y Better Auth con sus propios pools.
- **Sin paralelismo**, por dos motivos declarados en `vitest.db.config.ts`:
  - los roles son globales, y sus contraseñas se fijan por proceso: dos procesos en paralelo se las pisarían;
  - dos archivos reinician el servidor con `killAndRestart` (`data-migrations` y `support-access` de `db/test`), lo que tumbaría a cualquier otro archivo en curso.

### 1.4 `pnpm defects` [CODE]

1. Valida los 291 casos: anclajes únicos, clases y pruebas esperadas.
2. **Corrida base:** un Vitest con todos los archivos de los casos (31 de base de datos y 2 unitarios). En la práctica es una pasada casi completa de `test:db`, con informe JSON.
3. **Por cada caso aplicable**, en serie:
   1. Si es de tipo `file`, aplica el cambio al árbol de trabajo con un diario de restauración.
   2. Lanza un proceso de Vitest nuevo con `-t ^<prueba esperada>$`. **Ese proceso ejecuta el `globalSetup` entero: otro contenedor nuevo, `initdb` incluido.**
   3. Si la prueba esperada no falla, lanza un segundo proceso con el archivo completo y `--bail=1`.
   4. Restaura los archivos y compara `docker ps -a` y `git status` con el estado inicial.

### 1.5 La máquina

| Qué | Valor |
|---|---|
| Sistema | Windows 11 Pro |
| CPU y memoria | Ryzen 5 5500 (6 núcleos, 12 hilos) y 16 GB de RAM |
| Docker | Docker Desktop sobre WSL2, limitado por `.wslconfig` a 8 CPU y 7 GB |
| Otros contenedores | Durante los cierres había otros en marcha, de otro proyecto: `deploy-db`, `deploy-api`, `deploy-ollama` y otros. El auditor midió 1,3 GB de RAM libre |
| Reloj | El de la máquina virtual de Docker retrocede hasta 1,5 s (A-08) |

## 2. Medidas disponibles

### 2.1 Cierres [TEST-RESULT]

| Corrida | `ead4e2e` | `3b122a1` | `5c89a52` |
|---|---|---|---|
| `pnpm check` en Linux, con la instalación | 2,8 min | 2,4 min | 2,5 min |
| `pnpm check` en Windows | ~17 s | ~23 s | ~17 s |
| `pnpm test:db` (pasadas 1, 2 y 3) | 490, 494 y 501 s | 504, 565 y 532 s | 477, 470 y 474 s |
| `pnpm defects` | 43,9 min (base 470 s) | falló la base (503 s) | 43,3 min (base 476 s) |
| `pnpm test:audit` | ~50 s | ~72 s | ~57 s |
| **Total** | **~73 min** | — | **~71 min** |

### 2.2 Dónde se va el tiempo de un caso de defecto [TEST-RESULT]

- **Fuente:** los informes JSON de Vitest que el ejecutor guarda por caso en `.defects/current`: 279 informes, de varias corridas entre el 13 y el 14 de diciembre. De ellos se leyeron solo los campos de tiempo.
- **Desde el inicio del proceso hasta que empieza el archivo:** mediana **5,2 s**, p90 6,6 s. Incluye arrancar Vitest, el `globalSetup` (borrar, crear y esperar el contenedor), importar los módulos y preparar la base.
- **Tiempo del archivo:** mediana **0,1 s**, p90 1,7 s. Con `-t` solo corre la prueba esperada: una por caso, de mediana.
- **Unitarios, para comparar:** un caso tarda alrededor de 1 s en total, sin Docker. [INFERENCE] Por tanto, el contenedor y la preparación de la base cuestan unos 4 s por caso, y Vitest alrededor de 1 s.
- **Reparto:** de los 35 minutos de casos, **más del 90 % es coste fijo.** [INFERENCE]
- **Peso de la corrida base:** 476 s, el 18 % de `pnpm defects` y lo mismo que una pasada de `test:db`.

### 2.3 Lo que no se puede medir con los registros actuales

- **La duración por archivo de `pnpm test:db`:** Vitest no la imprime cuando todo pasa y la salida no es una terminal.
- **El coste por separado** de `docker run`, `initdb`, la espera, `createProduct`, las migraciones y cada `installFunctions`.
- **La CPU y la memoria** del contenedor y de los procesos de Node durante las corridas.

Lo cubre la fase P0 (§7).

## 3. Falencias, de mayor a menor impacto

| # | Falencia | Coste actual | Base |
|---|---|---|---|
| F1 | **El cierre ejecuta la batería de base de datos completa cuatro veces:** las tres pasadas de `test:db` y la corrida base de `pnpm defects`, que repite casi los mismos 31 archivos | ~32 de 71 min | [TEST-RESULT] §2.1; [CODE] `run.ts:412-420` |
| F2 | **Coste fijo por caso de defecto:** proceso de Vitest nuevo, contenedor nuevo con `initdb`, espera al servidor y base desde cero. Las pruebas son menos del 10 % | ~30 de 35 min de casos | [TEST-RESULT] §2.2 |
| F3 | **Todo en serie:** `fileParallelism: false` en `test:db` y casos uno a uno en `pnpm defects`. Con 8 CPU para Docker, se usa una conexión de prueba a la vez | Sin medir; es el mayor margen | [CODE] `vitest.db.config.ts`, `run.ts:435` |
| F4 | **Base desde cero cada vez:** 13 migraciones e instalación doble de funciones en cada `createProduct`. Unas 130 bases por pasada, muchas de ellas una por prueba (§1.3) | Sin medir; [INFERENCE] 1,5–3 s por base | [CODE] §1.3 |
| F5 | **PostgreSQL durable en pruebas:** `fsync`, `full_page_writes` y `synchronous_commit` activados. Cada `COMMIT` espera al disco virtual de WSL2. `CREATE DATABASE` (estrategia `WAL_LOG`) escribe todas las páginas en el WAL | Sin medir | [CODE] `server.ts:23` |
| F6 | **Pruebas combinatorias pesadas** que siempre se ejecutan enteras: C3 de suspensión (100 combinaciones con HTTP real y una cuenta por combinación), las 200 repeticiones al azar de B6A-03 y la concurrencia de inventario | B5-31 29 s y B6A-03 25 s como casos; en `test:db`, sin medir | [TEST-RESULT] diagnóstico de los casos más lentos |
| F7 | **`createAccount` crea un administrador de cuentas, con su pool, por cada cuenta**, y calcula el hash de la contraseña con el coste de producción. C3 crea 100 cuentas; `suspension` 13 llamadas, `auth` 16, `operations` 12 | Sin medir | [CODE] `apps/api/test/db/support.ts:59` |
| F8 | **Sin observabilidad:** ni duraciones por archivo ni por fase, y nada de CPU o memoria. Cada optimización se decide a ciegas | — | §2.3 |
| F9 | **Las pruebas de auditoría reescriben su evidencia en cada corrida.** Obliga a `git restore` después, ensucia el árbol de trabajo, choca con la comprobación de `git status` de `pnpm defects` e impide paralelizarlas | ~1 min y fricción | [CODE] `vitest.audit.config.ts`; experiencia de los cierres |
| F10 | **El entorno no se controla:** otros contenedores, poca RAM y un reloj que retrocede. Los fallos intermitentes de los cierres sobre `3b122a1` y `5c89a52` vinieron de ahí, y cada repetición cuesta otro cierre entero | 70 min por cada cierre fallido | [TEST-RESULT] registros 17 y 18; informe del auditor sobre A-08 |
| F11 | **Segundo proceso por caso** cuando la prueba esperada no falla con `-t`: arranque y contenedor otra vez | 7 de 279 casos | [TEST-RESULT] §2.2 |
| F12 | **Contraseñas de rol por proceso y roles globales.** Es lo que hoy obliga a la serie: no es un coste en sí, pero bloquea la mayor optimización (F3) | — | [CODE] `database.ts:20,89-93` |

## 4. Lo que no se puede tocar sin perder calidad

Son las propiedades que hoy dan valor a las pruebas. Toda optimización debe conservarlas o sustituirlas de forma equivalente y demostrada.

1. **Cada prueba de base de datos corre contra el producto real:** las migraciones reales, las funciones revisadas con su huella y los roles reales.
2. **Las pruebas del migrador, del instalador y de las migraciones de datos** (`migrations`, `data-migrations`, `inventory-migration`, `auth-schema`, `functions-install`, `catalog-data` e `inventory-data`) recorren el camino completo.
3. **Las pruebas de corte de energía** (`killAndRestart`) ejercitan la recuperación real de PostgreSQL.
4. **`pnpm defects` aplica cada defecto en una base desechable** y exige que lo detecte su prueba esperada. Los defectos de `roles.sql`, del migrador o del instalador cambian el camino de preparación.
5. **El cierre se ejecuta sobre una copia limpia** y con comprobaciones de entorno.
6. **Las tres pasadas existen para descubrir intermitencias** (B9-02): una pasada no puede sustituir a otra.

## 5. Optimizaciones propuestas [PROPOSAL]

Las estimaciones son [INFERENCE] y se validan en P0.

| # | Optimización | Ataca | Ahorro estimado | Riesgo para la calidad | Esfuerzo |
|---|---|---|---|---|---|
| O1 | **Medir antes de cambiar:** informe JSON por archivo en `test:db`, `docker events`, `docker stats` y marcas de tiempo por fase activadas por una variable de entorno | F8 | 0 directo; evita optimizar a ciegas | Ninguno | Bajo |
| O2 | **PostgreSQL de pruebas sin durabilidad de disco:** `fsync=off`, `full_page_writes=off`, más `shared_buffers` y `max_connections` acordes. Sin `tmpfs` en el contenedor que se reinicia | F5 | 15–40 % en la parte de base de datos | Bajo: no cambia la semántica SQL ni la recuperación ante la caída del proceso, porque el sistema de la máquina virtual conserva lo escrito. Se comprueba con las dos pruebas de `killAndRestart` | Bajo |
| O3 | **Base plantilla por corrida:** se construye una vez, con migraciones, funciones y comprobación de huellas, y cada `createProduct` hace `CREATE DATABASE … TEMPLATE … STRATEGY FILE_COPY` y vuelve a aplicar los permisos de la base, que no se copian. Los archivos de §4.2 y los defectos que cambian la preparación siguen por el camino completo | F4 | 30–50 % de `test:db` | Medio: una plantilla mal hecha pasaría por buena en todo. Se mitiga comprobando la huella y la lista cerrada del catálogo en cada copia, que es barato, y manteniendo el camino completo en los archivos de §4.2 | Medio |
| O4 | **Paralelismo con un contenedor por trabajador:** N trabajadores de Vitest (3–4 según P0), cada uno con su contenedor y su puerto. Los dos archivos de `killAndRestart` en un grupo aparte, en serie | F3, F12 | `test:db` de 8 min a 2–3 min, con O2 y O3 | Medio: la competencia por CPU puede hacer intermitentes las pruebas sensibles al tiempo. Se mide con tres pasadas paralelas y con el vigilante del reloj | Medio |
| O5 | **Ejecutor de defectos:** un contenedor por trabajador para toda la corrida, no uno por caso; un contenedor nuevo solo para los casos que tocan lo global (roles, `roles.sql`, migrador e instalador); N trabajadores para los casos `sql` y `function`, y los `file` en serie o con una copia del árbol por trabajador | F2, F3, F11 | Casos de 35 min a 8–10 min | Medio: si un defecto deja huella en el servidor, contaminaría el siguiente caso. Se mitiga clasificando los casos globales y comparando, al terminar cada caso, la lista de roles y bases del servidor | Medio-alto |
| O6 | **Protocolo de cierre:** la tercera pasada de `test:db` emite su informe JSON, y `pnpm defects` lo usa como corrida base si el commit, el árbol y Node son los mismos. Las tres pasadas siguen siendo tres | F1 | ~8 min | Bajo: la corrida base sigue existiendo, de la misma corrida de cierre | Bajo; **necesita cambiar D-KIT-034** |
| O7 | **Niveles de ejecución:** uno rápido para el desarrollo diario (unitarias y archivos de base de datos afectados, en paralelo) y el completo para el cierre. Las variantes combinatorias exhaustivas (C3 completo y 200 repeticiones) se marcan y corren enteras en el cierre; en el nivel rápido corre una muestra fija | F6 | Desarrollo diario: de 8 min a 1–2 min. Cierre: 0 | Bajo para el cierre, que no cambia; en el día a día se detecta algo más tarde | Bajo |
| O8 | **Datos de prueba más baratos:** un solo administrador de cuentas por archivo, y un hash precalculado, con el algoritmo real, para las cuentas que no prueban la contraseña | F7 | 5–15 % de los archivos de API | Bajo: las pruebas de autenticación siguen calculando hashes reales | Bajo |
| O9 | **Evidencia de auditoría solo cuando se pide:** las pruebas de auditoría escriben su evidencia solo con una variable de entorno | F9 | ~1 min y sin `git restore` | Ninguno, si lo acepta el auditor. **Son sus archivos:** necesita su acuerdo y el tuyo | Bajo |
| O10 | **Comprobación del entorno antes del cierre:** RAM libre mínima, que no haya otros contenedores pesados, el estado del reloj y límites de recursos del contenedor de pruebas. Si no se cumple, el cierre no empieza y avisa | F10 | Evita cierres fallidos de 70 min | Ninguno | Bajo |

**Descartadas:**

- **Ejecutar varias pruebas de defecto en un solo proceso de Vitest**, cambiando `DEFECT_SQL` por archivo: Vitest no lo permite de forma limpia, y mezclaría estados. O5 obtiene casi el mismo ahorro.
- **Usar `tmpfs` para todo:** rompe `killAndRestart`, porque `docker start` vacía el `tmpfs`. Solo valdría para los contenedores de los trabajadores sin reinicio, y O2 consigue casi lo mismo.
- **Quitar pasadas del cierre:** reduciría la detección de intermitencias (§4.6). No se propone.

**Estimación conjunta del cierre** [INFERENCE]:

| Etapa | Hoy | Con el plan |
|---|---|---|
| `pnpm check` en Linux | 2,5 min | 2,5 min |
| `pnpm check` en Windows | 0,3 min | 0,3 min |
| Tres pasadas de `pnpm test:db` (O2, O3 y O4) | 24 min | 6–9 min |
| Corrida base de `pnpm defects` (O6) | 8 min | 0 |
| Casos de `pnpm defects` (O5) | 35 min | 8–10 min |
| `pnpm test:audit` (O2 y O9) | 1 min | 0,5 min |
| **Total** | **~71 min** | **~18–25 min** |

## 6. Cómo se conserva la calidad

Para cada fase:

1. **Equivalencia:** el mismo número de archivos y de pruebas, los mismos nombres y todas en verde. Se comparan los informes JSON antes y después del cambio, sobre el mismo commit de producto.
2. **Detección:** `pnpm defects` completo con los 265 aplicables detectados por su prueba esperada, también tras O5. Un caso que pase a no detectarse bloquea la fase.
3. **Intermitencias:** tres pasadas seguidas con el vigilante del reloj, y cada fallo analizado según D-KIT-057. Si el paralelismo introduce intermitencias, se baja el número de trabajadores.
4. **Camino completo:** los archivos de §4.2 siguen creando su base desde cero. Con O3, la plantilla se verifica igual que hoy cada base: huellas y lista cerrada.
5. **Revisión humana:** O3, O5 y O6 cambian piezas sobre las que descansan la auditoría y D-KIT-034. Necesitan tu aprobación, y conviene que el auditor revise el ejecutor de defectos modificado.

## 7. Plan por fases

| Fase | Contenido | Criterio de salida | Duración estimada (con el margen de 2,6–3,8× que pide CLAUDE.md) |
|---|---|---|---|
| **P0. Medir** | O1, sin cambiar el comportamiento: JSON por archivo de `test:db`, `docker stats` y `docker events` en el scratchpad, marcas de tiempo por fase desactivadas por defecto | Tabla de costes por fase y por archivo; ahorros de §5 recalculados con datos | 0,5–1 día |
| **P1. Sin riesgo** | O2, O8, O10 y O7 (niveles) | Equivalencia (§6.1) y tres pasadas limpias; tiempos comparados con P0 | 1–2 días |
| **P2. Plantilla y paralelismo** | O3 y O4 | Equivalencia, tres pasadas paralelas limpias con el vigilante del reloj y `pnpm defects` completo | 2–4 días |
| **P3. Ejecutor de defectos** | O5 | 265 de 265 detectados; comprobación de contaminación entre casos; revisión del auditor | 2–4 días |
| **P4. Protocolo de cierre** | O6 y O9, con la modificación de D-KIT-034 y el acuerdo del auditor | Un cierre completo con el protocolo nuevo, que reproduzca el resultado del último cierre con el antiguo | 0,5–1 día |

**Total:** 6–12 días de trabajo del agente. [INFERENCE] Por experiencia en este proyecto, lo realista es la parte alta.

## 8. Cuándo implementarlo: decisión del agente

**Después de tu decisión de cierre de la Fase 1, y antes de empezar la Fase 2, como primer bloque de esta.** La fase P0 puede adelantarse en cuanto el auditor termine la reverificación de A-07 y A-08.

**Por qué no ahora:**

- El cierre de la Fase 1 está en curso y su evidencia, sus tres reverificaciones y D-KIT-034 se apoyan en el ejecutor y el soporte de pruebas tal como están.
- Cambiarlos ahora invalidaría la comparación entre corridas y obligaría al auditor a reverificar también la infraestructura.
- El auditor y el autor usan el mismo contenedor y el mismo puerto: cualquier trabajo con Docker en paralelo choca con su sesión.

**Por qué no más tarde:**

- La Fase 2 añadirá pruebas, y con el diseño actual el tiempo crece en línea con ellas: cada archivo nuevo es otra base desde cero en serie, y cada defecto nuevo, unos 6 s de coste fijo.
- Cuanto más grande sea la batería, más caro será migrarla y demostrar la equivalencia.

**Por qué P0 antes:** solo lee y mide, no cambia el comportamiento. Puede hacerse sin Docker compartido con el auditor, en cuanto su sesión termine, y deja los datos listos para que la decisión de P1 a P4 se apoye en medidas.

**Qué necesito de ti, en su momento:**

1. Aprobar este plan, o la parte que elijas, como bloque de la Fase 2.
2. Autorizar el cambio de D-KIT-034 (O6) y consultar al auditor sobre O9 y O5.
3. Decidir si, durante los cierres, se paran los contenedores ajenos (`deploy-*`) o se acepta el riesgo (O10).
