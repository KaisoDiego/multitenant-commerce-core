# Optimización de las pruebas, fase P0: medición e informe

- **Fecha:** 2026-12-15.
- **Autorización:** D-KIT-066 (solo P0) y D-KIT-067 (repetición de `pnpm defects` tras el fallo por puertos).
- **Rama:** `test/opt-p0-medir`, sin integrar.
- **Plan:** [revisión 2](../execution/TESTING_DIAGNOSTICO_Y_PLAN.md).
- **Entorno:**
  - Windows 11 Pro, Ryzen 5 5500, 16 GB.
  - Docker Desktop 29.1.3 sobre WSL2: 8 CPU y 6,8 GiB.
  - `postgres:18-alpine`.
  - Node 26.15.0 y pnpm 12.29.0, instalados para esta sesión en `%LOCALAPPDATA%\saas-tools`, con autorización del usuario. Node con su SHA256 oficial verificado. El Node 22 del sistema no se tocó.
  - Durante todas las corridas, los contenedores ajenos (`deploy-*`, `saas-dev-pg18`) estaban **parados** y no se usaron.
- **Etiquetas:** [TEST-RESULT] medido; [INFERENCE] deducido de las medidas, sin medir; [PROPOSAL] propuesta.

## 1. Qué cambia la rama

| Commit | Qué |
|---|---|
| `a1f36bc` | Revisión 2 del plan; D-KIT-066 |
| `e83d18a` | Marcas de tiempo opcionales en `db/test/support/` (`timing.ts`, `server.ts`, `database.ts`). Solo actúan con `SAAS_TEST_TIMING`; no guardan SQL, contraseñas ni URL |
| `35d239b` | `scripts/compare-test-reports.ts`, para comparar informes de Vitest y de `pnpm defects`; `tsconfig.json` incluye `scripts` |

**No se tocaron:**
- el código del producto, las migraciones, las funciones `guard`/`access` ni su candado, el lockfile ni la configuración de Vitest o de `pnpm defects`;
- los ENT y `prompts/`: el hash sigue siendo `b9e282fe…9f3e`.

Las huellas de árbol del producto son iguales en `main` y en la rama: `db/migrations` `22fc826`, `db/admin` `36bdc56`, `db/src` `f55e327`, `apps` `7a7967a`, `packages` `d18cbae`, lockfile `c677d61`.

## 2. Equivalencia [TEST-RESULT]

Dos copias limpias (`git clone`), con los mismos comandos y el mismo vigilante del reloj (`node:26.15.0-alpine`, `--network none`) más `docker stats` y `docker events`. Registros [01](opt-p0-20261215/01-linea-base-5dfbd72.txt), [02](opt-p0-20261215/02-equivalencia-rama-35d239b.txt) y [03](opt-p0-20261215/03-comparacion.txt).

| Corrida | `main` `5dfbd72` | Rama `35d239b` | Comparación |
|---|---|---|---|
| `pnpm check` en Windows | 106 + 3 omitidas | 106 + 3 omitidas | Sin diferencias (informe JSON de las unitarias) |
| `pnpm check` en Linux, sin el socket de Docker | 109/109 | 109/109 | — |
| `pnpm test:db`, 3 pasadas | 722/722 ×3 (530, 586, 591 s) | 722/722 ×3 (592, 557, 531 s) | Sin diferencias en las tres: 33 archivos, nombres y estados |
| `pnpm defects` | 269/269 (53,4 min; base 579 s) | **1.ª: falló la corrida base** (§3); repetición: 269/269 (54,5 min; base 580 s) | Sin diferencias caso a caso |
| `pnpm test:audit` | 182/182 | 182/182 | Sin diferencias |
| Reloj | 341 retrocesos, máx. 708 ms | 163 y 223 retrocesos, máx. 1191 ms | — |

Informes de defectos: [05](opt-p0-20261215/05-defectos-informe-5dfbd72.md) y [06](opt-p0-20261215/06-defectos-informe-35d239b.md).

**Secretos:** ambos informes traían en B5-30 un fragmento del token de sesión de una base de prueba ya destruida. Está sustituido por `[REDACTADO]`. Al localizarlo, el fragmento apareció en la salida del agente; no se guardó en ningún archivo del repositorio. Los JSON por caso no se guardan.

## 3. Hallazgo: agotamiento de puertos de Windows (R8) [TEST-RESULT]

Registro [04](opt-p0-20261215/04-fallo-puertos.txt).

- **Qué falló:** en la rama, la corrida base de `pnpm defects` falló en 1 de 711 pruebas. La migración de `audit.test.ts` recibió `connect EADDRINUSE 127.0.0.1:55433`.
- **Qué registró Windows:** el evento TCP/IP 4227, agotamiento de puertos locales hacia el mismo extremo, a las 01:59:56. Fue el único en 6 horas; la línea base no lo tuvo.
- **Causa:** del entorno, no del cambio. Sin la variable, la rama no abre conexiones.
- **Repetición:** solo `pnpm defects` (D-KIT-067): 269/269, con un máximo de 1887 conexiones en `TIME_WAIT` y ningún evento.
- [INFERENCE] **Contexto:**
  - El cierre de la Fase 1 hace la misma secuencia: cuatro baterías seguidas contra un único extremo, 127.0.0.1:55433. Es un riesgo de intermitencia del protocolo actual, no de P0.
  - Con contenedores y puertos distintos por trabajador (O4), el `TIME_WAIT` se reparte entre extremos y el riesgo baja.
  - Más velocidad sin eso lo subiría.

## 4. Dónde se va el tiempo [TEST-RESULT]

Registro [07](opt-p0-20261215/07-medida.txt). Una pasada de `test:db` con marcas y **sin** `docker stats` tardó 581 s, 722/722. La lentitud frente al cierre (476–482 s) no la causaba `docker stats`. [INFERENCE] Es variación del equipo entre días.

### 4.1 Preparación de bases en `test:db`

| Fase | Veces | Total | Mediana |
|---|---|---|---|
| Migraciones (`migrate`) | 94 | **177 s** | 1909 ms |
| `DROP DATABASE` | 159 | 13 s | 59 ms |
| Instalar `guard` | 95 | 10 s | 103 ms |
| `CREATE DATABASE` | 159 | 9,5 s | 55 ms |
| Contraseñas de rol | 159 | 8 s | 51 ms |
| Instalar `access` | 95 | 6 s | 61 ms |
| `roles.sql` | 159 | 4 s | 27 ms |
| `killAndRestart` | 3 | 9 s | 2779 ms |
| **Total de preparación** | **159 bases** | **228 s de 581 (39 %)** | — |

- La revisión 1 estimaba unas 130 bases por pasada; son **159**.
- Las migraciones son casi todo el coste.
- La doble comprobación de funciones es barata: 16 s en total.

### 4.2 Por archivo

- `db/test/audit.test.ts` crea **48 bases** (109 s de preparación) y tarda 98–126 s por pasada: el 23–26 % de `test:db`. No es un archivo de §4.2.
- `functions-install` crea 15 bases (30 s); `auth-schema` 8; `data-migrations` 46 vacías (9 s).

### 4.3 Casos de defectos

- **Línea base:** 269 casos, 41,5 min sumados; mediana 7 s y p90 20 s por caso. Hasta empezar el archivo, mediana **6,2 s**; el archivo en sí, 0,1 s.
- **Muestra medida de 14 casos (14/14 detectados):** el contenedor cuesta **~3,4 s por caso** (`run` 0,38 s, espera 2,59 s, borrado 0,41 s, `rm` 0,06 s), y cada caso crea ~2,3 bases a 1,9 s de migración cada una.

### 4.4 Microensayos (copia desechable, 8 repeticiones)

| Qué | Mediana |
|---|---|
| `createProduct` completo | 2125 ms |
| Copia de una plantilla, `STRATEGY FILE_COPY` | 584 ms (fuerza un checkpoint) |
| Copia de una plantilla, `STRATEGY WAL_LOG` | **71 ms** |
| `createProduct` con `full_page_writes=off` | 2145 ms: **sin ganancia** |

### 4.5 Paralelismo (copia desechable, un contenedor y un puerto por corrida, archivos repartidos en turno)

| N | Tiempo de pared | Resultado |
|---|---|---|
| 1 (pasada medida) | 581 s | 722/722 |
| 2 | 358 s | 345 + 377 = 722, todo aprobado |
| 3 | 309 s | 223 + 151 + 348 = 722, todo aprobado |

- Con N=3 el límite es el trabajador que lleva `audit.test.ts`.
- Por contenedor: CPU mediana 35–68 %, RAM 58–76 MiB.
- Es **una sola corrida por N**: no demuestra ausencia de intermitencias.

## 5. Ahorros recalculados [INFERENCE]

| # | Revisión 2 | Con los datos de P0 |
|---|---|---|
| O2 | Reducido, solo si se mide ganancia | **Descartar:** `full_page_writes=off` no gana nada, y `fsync`/`synchronous_commit` no se pueden tocar |
| O3 | Plantilla con `FILE_COPY` | **Plantilla con `WAL_LOG`**, 71 ms frente a 2,1 s. Con §4.2 por el camino completo, unas 70 de 94 bases pueden copiarse: ~130 s menos por pasada (~22 %), 90 s de ellos en `audit.test.ts` |
| O4 | N de 3 a 4 | N=2: −38 %; N=3: −47 %, con una corrida cada uno. Con O3, `audit.test.ts` deja de ser el cuello: estimo **180–240 s por pasada con N=3** |
| O5 | Casos de 35 min a 8–10 min | Reutilizar el contenedor quita ~3,4 s por caso y la plantilla ~1,9 s por base: **~7–10 min en serie** frente a 41,5 min |
| O6 | ~8 min | ~9,7 min (corrida base de 579–580 s) |
| O8 | 5–15 % de los archivos de API | Sin medir en detalle; `suspension` 30–35 s y `auth` 22–28 s por pasada son su techo |
| R8 | Riesgo | Observado (§3). O4 con puertos por trabajador lo reduce |

Cierre completo estimado con P1 a P4: de ~75–85 min hoy a **~25–35 min**. Es más alto que en la revisión 2 porque O2 desaparece y hoy el equipo va más lento.

## 6. Recomendación para P1 a P4 [PROPOSAL]

1. **P1:** O10 (con comprobación de `TIME_WAIT` y del evento 4227), O7 y O8. O2 fuera.
2. **P2:** O3 con `WAL_LOG` y O4 con N=2 y luego N=3, con tres pasadas paralelas con vigilante del reloj antes de subir N. Es la fase con más ganancia. Necesita tu decisión sobre B9-10 (R4).
3. **P3** (O5) y **P4** (O6, O9) como en la revisión 2.

## 7. Lo que no se pudo medir o queda pendiente

- Intermitencias con paralelismo: una corrida por N no basta. Es criterio de salida de P2.
- O8 en detalle.
- El coste de `docker stats` aislado.
- Las copias de trabajo `C:\saas-opt-base` y `C:\saas-opt-p0` siguen en el disco. Su borrado lo bloqueó la comprobación de seguridad del agente: las borra el usuario.
