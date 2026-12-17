# Optimización de las pruebas, fase P2: informe

- **Fecha:** 2026-12-15.
- **Autorización:** D-KIT-070 (diseño) y D-KIT-071 (un trabajador).
- **Rama:** `test/opt-p2`, sin integrar. **Necesita revisión humana antes del merge:** cambia la base de B9-10.
- **Plan:** [revisión 2](../execution/TESTING_DIAGNOSTICO_Y_PLAN.md), informes de [P0](opt-p0-20261215-informe.md) y [P1](opt-p1-20261215-informe.md).
- **Entorno:** el mismo que en P0 y P1:
  - Windows 11, Node 26.15.0 y pnpm 12.29.0;
  - Docker Desktop 29.1.3 con WSL2;
  - los contenedores ajenos, parados.
- **Etiquetas:** [TEST-RESULT] medido; [CODE] leído en el código; [INFERENCE] deducido; [PROPOSAL] propuesta.

## 1. Qué cambia [CODE]

| Commit | Qué |
|---|---|
| `912e791` | D-KIT-070 en `DECISION_LOG` |
| `edaa8a4` | Contenedores por archivo, plantilla por corrida, candado de los roles y prueba de equivalencia de la plantilla |
| `5b94108` | `pnpm defects` reconoce los contenedores `saas-test-*` |

### Contenedores

`vitest.db.config.ts` usa la nueva preparación global `db/test/support/servers.ts`.
- **Contenedor compartido.** Lo usan los archivos sin efectos sobre todo el servidor.
- **Contenedores aislados.** Cada archivo de `ISOLATED` tiene el suyo: `context`, `data-migrations` y `support-access` (`db/test`). Estos archivos:
  - limitan las conexiones de un rol;
  - cambian `fsync` con `ALTER SYSTEM`;
  - reinician PostgreSQL.
- **Nombres y puertos.** Los nombres son `saas-test-<corrida>-…` y los puertos los elige el sistema. Desaparece el choque con `saas-test-pg18`, el contenedor del auditor (§R2.4).
- **Solo los necesarios.** Se arrancan únicamente los contenedores que usarán los archivos de la corrida. Para saber cuáles son, se lee un campo interno de Vitest. Si ese campo cambia, se arrancan todos: cuesta tiempo, no calidad.
- **Configuración del servidor.** Solo el compartido lleva `-c max_connections=400`. Los aislados no llevan parámetros, porque `-c` impediría a B6-31 cambiar `fsync`. `fsync` y `synchronous_commit` no se tocan.

### Elección del contenedor en `database.ts`

`database.ts` elige el contenedor por el archivo en curso:
- Si el archivo es aislado y no tiene contenedor, falla. Nunca cae en el compartido.
- Las contraseñas de los roles son las mismas en todos los contenedores de una corrida.
- `testServer()` sustituye a `inject("pg")` en los dos archivos que reinician el servidor o usan un intermediario.

### Plantilla

Solo existe en el contenedor compartido:
- **Construcción.** Se construye la primera vez que hace falta, una por corrida, bajo un candado de asesoría. Sigue el camino completo (`roles.sql`, contraseñas, migrador, instalador) y no incluye el defecto de `pnpm defects`.
- **Protección.** Queda con `IS_TEMPLATE` y sin conexiones permitidas.
- **Copias.** Cada `createProduct`:
  - copia la plantilla con `STRATEGY WAL_LOG`;
  - vuelve a dar los permisos de la base en el orden de la plantilla y comprueba que coinciden;
  - comprueba todas las funciones de `access` y `guard` contra sus candados con `checkFunctions`;
  - y solo después aplica `DEFECT_SQL`, como antes.

### Camino completo

Siguen por el camino completo:
- los archivos de §4.2 con `createProduct({ fullPath: true })`: `auth-schema`, `catalog-data`, `functions-install` e `inventory-data`;
- `migrations`, `data-migrations` e `inventory-migration`, que ya usaban `createEmpty`;
- todos los archivos aislados.

### Candado de los roles

Bajo el mismo candado de asesoría van:
- `roles.sql` y las contraseñas;
- el rol auxiliar `isolation_test_resolver` de `fixtures.ts`.

### Prueba nueva: `db/test/template.test.ts`

Compara una copia de la plantilla con una base preparada por el camino completo:
- el volcado `pg_dump --create --schema-only`, con los permisos de la base;
- las filas de cada tabla;
- el registro de migraciones.

### `pnpm defects`

- Reconoce los contenedores `saas-test-*`, tanto en la comprobación del entorno como en la de una corrida en marcha.
- Los casos con `DEFECT_SQL` corren con `--maxWorkers=1`. Un defecto que cambia roles es de todo el servidor, y el `roles.sql` de otro archivo lo desharía a mitad de prueba.

### Lo que no cambia

- **`pnpm test:audit`:** `server.ts`, `saas-test-pg18` en el puerto 55433 y el camino completo en cada base. Sus 182 pruebas dan lo mismo.
- **El producto:** `git diff main` de `apps/*/src`, `packages/*/src`, `db/src`, `db/migrations`, `db/admin`, los candados y el lockfile está vacío.
- **Las fuentes:** el hash de los ENT y `prompts/` sigue siendo `b9e282fe…9f3e`.
- **Las pruebas existentes:** mismos nombres y mismas aserciones. Solo cambian la opción `fullPath` y `testServer()`.

## 2. Un trabajador, no dos [TEST-RESULT]

Pasada de `test:db` con `maxWorkers: 2`: 723/725 en 210 s. Fallaron dos pruebas sensibles a la carga, ya señaladas en §R2.3 del plan ([04](opt-p2-20261215/04-mediciones-p2.txt)).

| Prueba | Qué falló | Por qué |
|---|---|---|
| **B6-25** (`retries.test.ts:86`) | La cuenta de bloqueos mutuos salió 0 | `deadlocks()` lee `pg_stat_database` tras una pausa fija de 1,2 s. El reintento sí ocurrió: la aserción anterior pasó |
| **B6-09** (`suspension.test.ts:87`) | `Retry-After` salió «2» en lugar de «1» | El valor es un redondeo de segundos que depende de lo que tardan 7 peticiones |

- Solas y en serie, las dos pasan (17/17).
- En las pasadas en serie de P0 y P1 no fallaron nunca.
- [INFERENCE] La causa es la carga de dos archivos a la vez, no la plantilla.

Por D-KIT-071 queda un solo trabajador y no se tocan sus ventanas de tiempo. La separación por contenedores ya admite subir el número.

## 3. Equivalencia [TEST-RESULT]

Copia limpia de `5b94108`, después de `pnpm preflight` con código 0, comparada con la línea base de P0 (`main` en `5dfbd72`). Registros [01](opt-p2-20261215/01-equivalencia-5b94108.txt) y [02](opt-p2-20261215/02-comparacion.txt).

| Corrida | Línea base `5dfbd72` | P2 `5b94108` | Comparación |
|---|---|---|---|
| `pnpm check` en Windows | 106 + 3 omitidas | 106 + 3 omitidas | Sin diferencias |
| `pnpm check` en Linux, sin el socket de Docker | 109/109 | 109/109 | — |
| `pnpm test:db` ×3 | 722/722 ×3 | 725/725 ×3 | Solo se añaden `template.test.ts` y sus 3 pruebas. Las 722 anteriores, iguales en nombre y estado |
| `pnpm defects` | 269/269 | 269/269 | Sin diferencias caso a caso ([03](opt-p2-20261215/03-defectos-informe-5b94108.md); B5-30 y un valor de B5 con `[REDACTADO]`) |
| `pnpm test:audit` | 182/182 | 182/182 | Sin diferencias |
| Reloj y puertos | 341 retrocesos, máx. 708 ms | 277 retrocesos, máx. 1480 ms; ningún evento 4227 | — |

**Control negativo**, en la copia desechable, restaurada después ([04](opt-p2-20261215/04-mediciones-p2.txt)):
- **(a)** Sin volver a dar los permisos de la base a la copia, la comprobación de `copyTemplate` falla: «Los permisos de … no son los de la plantilla».
- **(b)** Quitando además esa comprobación, la prueba de plantilla falla por su cuenta: falta `GRANT CONNECT … TO saas_app` en el volcado.

## 4. Tiempos [TEST-RESULT]

Medidos en las mismas condiciones que la línea base: copia limpia, misma máquina y contenedores ajenos parados. Son medidas de estas corridas, no garantías.

| Corrida | Línea base `5dfbd72` | P2 `5b94108` | Cambio |
|---|---|---|---|
| `pnpm test:db`, cada pasada | 530, 586 y 591 s | 383, 380 y 376 s | −28 % a −36 % |
| `pnpm defects` | 3206 s (53,4 min); base 579 s | 2692 s (44,9 min); base 374 s | −514 s (−16 %) |
| `pnpm test:audit` | 87 s | 67 s | Sin cambio de código: variación de la corrida |
| `pnpm check` en Windows y Linux | 17 y 49 s | 17 y 64 s | Sin cambio de código |
| Suma de los pasos del cierre | 5078 s (84,6 min) | 3990 s (66,5 min) | −18 min (−21 %) |

**Preparación de las bases** (pasada con `SAAS_TEST_TIMING` y un trabajador):
- 72 copias de plantilla, a unos 112 ms cada una: copia 53 ms, permisos 30 ms y huellas 29 ms;
- 25 bases por el camino completo, con 1,5 s de `migrate` cada una;
- una construcción de la plantilla, de 2,0 s.

En P0, las 159 bases de una pasada se preparaban todas por el camino completo.

**Memoria:** el contenedor compartido llega a 100 MiB, como el único de la línea base. Los aislados no pasan de 79,5 MiB.

[INFERENCE] `pnpm defects` gana menos que `test:db`: cada caso sigue arrancando sus contenedores, y la mayoría prueba un solo archivo con una sola base. Ahí está el margen de P3 (O5).

## 5. Riesgos y lo que queda

- **B9-10 cambia de base (R4).** El texto nuevo está en D-KIT-070 y en una nota del [informe final de F1](F1-20261214-informe-final.md), al pie de §3. La equivalencia de esta fase y la prueba `template.test.ts` sostienen el cambio.
- **Campo interno de Vitest.** Si una versión nueva lo cambia, se arrancan todos los contenedores. Es más lento, pero no menos correcto.
- **Un puerto por contenedor, no uno por trabajador.** [INFERENCE] En Windows, que el destino tenga varios puertos no da más puertos locales. Con un trabajador, la cuestión no se plantea. Pico de `TIME_WAIT` en el preflight: 948.
- **Documentos de F1 cerrados.** Citan `saas-test-pg18` y 55433 como contenedor de las pruebas: el diseño F1-B9, la guía de revisión humana y el mandato del auditor. Se conservan tal como se aprobaron. Siguen valiendo para `pnpm test:audit`.
- [PROPOSAL] **Subir a dos trabajadores** (~210 s por pasada) exige cambiar B6-25 y B6-09. B6-25 esperaría la cuenta con un límite, en lugar de la pausa fija. B6-09 compararía `Retry-After` con una tolerancia. Necesita tu decisión y una nueva equivalencia.
- Las copias `C:\saas-opt-base`, `C:\saas-opt-p0`, `C:\saas-opt-p1` y `C:\saas-opt-p2` quedan en el disco, para que las borres tú.
