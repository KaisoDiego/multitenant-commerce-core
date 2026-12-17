# Optimización de las pruebas, fase P3: informe

- **Fecha:** 2026-12-15.
- **Autorización:** D-KIT-073.
- **Rama:** `test/opt-p3`, sin integrar. **Necesita revisión humana antes del merge:** cambia el ejecutor de defectos. La revisión del auditor, solo si la pides.
- **Plan:** [revisión 2](../execution/TESTING_DIAGNOSTICO_Y_PLAN.md) e informes de [P0](opt-p0-20261215-informe.md) y [P2](opt-p2-20261215-informe.md).
- **Entorno:** el mismo que en P0 a P2: Windows 11, Node 26.15.0, pnpm 12.29.0 y Docker Desktop 29.1.3 con WSL2. Los contenedores ajenos estaban parados.
- **Etiquetas:** [TEST-RESULT] medido; [CODE] leído en el código; [INFERENCE] deducido; [PROPOSAL] propuesta.

## 1. Qué cambia [CODE]

| Commit | Qué |
|---|---|
| `b024dbf` | D-KIT-073 en `DECISION_LOG` |
| `8bff014` | `db/test/support/containers.ts`, con lo común de los contenedores, que Node carga sin Vite. `servers.ts` usa los contenedores que le pasa `SAAS_TEST_SERVERS` y no los borra. La plantilla lleva en el nombre la huella de sus entradas |
| `970841e` | `pnpm defects` reutiliza los contenedores entre casos, comprueba su estado global tras cada caso y sustituye el que cambió |

### Ciclo de una corrida de `pnpm defects`

1. **Arranque.** Comprueba que no hay contenedores `saas-test-*`. Después arranca una vez el compartido y los tres aislados, con los mismos parámetros que `pnpm test:db` (D-KIT-070).
2. **Corrida base y casos.** Pasa esos contenedores a la corrida base y a cada caso.
3. **Referencia.** Tras la corrida base, guarda el estado global de cada contenedor.
4. **Casos que cambian archivos de `db/`.** Son 29 de 269: `0001`, `roles.sql`, el migrador, el instalador y las migraciones de datos. Siguen arrancando sus propios contenedores, como en P2, porque cambian lo que prepara las bases desde cero.
5. **Después de cada caso**, para cada contenedor reutilizado:
   - borra las bases `t_…` que dejó un caso que falló a mitad;
   - compara el estado global con el de antes del caso y con la referencia;
   - si no coincide con ninguno de los dos, escribe qué cambió y sustituye el contenedor por uno nuevo, con el mismo nombre.
6. **Final.** Al terminar, o con Ctrl+C, borra sus contenedores. El informe dice qué casos causaron una sustitución.

### Qué entra en el estado global

| Entra | No entra |
|---|---|
| Roles y sus atributos | Las contraseñas: cada preparación las vuelve a dar, con otra sal |
| Pertenencias | El rol auxiliar de `fixtures.ts` |
| Ajustes por rol y base | Las plantillas, salvo que alguna haya quedado abierta |
| Bases, con sus permisos | |
| Espacios de tablas | |
| Configuración que no es por defecto | |
| Lo escrito con `ALTER SYSTEM` | |

### Plantilla

La plantilla se llama `saas_test_template_<huella>`. La huella sale de `db/migrations`, `db/admin` y `db/src`. Si un caso cambiara alguno de esos archivos con un contenedor reutilizado, se construiría otra plantilla: nunca se copia una vieja.

### Casos de uno en uno

No se paralelizan. Lo descarta la sensibilidad a la carga vista en D-KIT-071: una prueba que falla por carga podría dar por detectado un defecto.

### Lo que no cambia

- Los 295 casos, sus clases y sus pruebas esperadas.
- La restauración de archivos y la comprobación de Git y de los contenedores ajenos.
- `pnpm test:db`, salvo el nombre de la plantilla, y `pnpm test:audit`.
- El producto, las migraciones, las funciones y sus candados, el lockfile y el hash de las fuentes (`b9e282fe…9f3e`).

## 2. Equivalencia [TEST-RESULT]

Copia limpia de `970841e` en la carpeta temporal del agente, después de `pnpm preflight` con código 0, comparada con la línea base de P0 (`main` en `5dfbd72`). Registros [01](opt-p3-20261215/01-equivalencia-970841e.txt) y [02](opt-p3-20261215/02-comparacion.txt).

| Corrida | Línea base `5dfbd72` | P3 `970841e` | Comparación |
|---|---|---|---|
| `pnpm check` en Windows | 106 + 3 omitidas | 106 + 3 omitidas | Sin diferencias |
| `pnpm check` en Linux, sin el socket de Docker | 109/109 | 109/109 | — |
| `pnpm test:db` ×3 | 722/722 ×3 | 725/725 ×3 | Igual que en P2: solo se añaden `template.test.ts` y sus 3 pruebas |
| `pnpm defects` | 269/269 | 269/269 | Sin diferencias caso a caso ([03](opt-p3-20261215/03-defectos-informe-970841e.md); B5-30 y un valor de B5 con `[REDACTADO]`). Ningún contenedor sustituido |
| `pnpm test:audit` | 182/182 | 182/182 | Sin diferencias |
| Reloj | 341 retrocesos, máx. 708 ms | 299 retrocesos, máx. 2636 ms | — |

### Control negativo

Lo hice en una copia, con dos casos sintéticos añadidos solo allí ([04](opt-p3-20261215/04-mediciones-p3.txt)). Los dos dejan un cambio global escondido en un `EXECUTE`, para que ninguna clasificación previa pudiera verlo:

| Caso | Cambio escondido | Resultado |
|---|---|---|
| NEG-01 | Límite de conexiones de `saas_app` | Detectado y contenedor sustituido |
| NEG-02 | Ajuste de `work_mem` en la base `postgres` | Detectado y contenedor sustituido |
| B6A-12, entre los dos | Ninguno | Corrió sobre el contenedor nuevo y no causó una sustitución falsa |

### Muestra previa

Antes de la equivalencia, en el árbol de trabajo, corrí 7 casos de todos los tipos: SQL, función, archivo de `db/`, archivo de la API, archivo aislado y unitario. Los 7 se detectaron y no quedó ningún contenedor.

## 3. Tiempos [TEST-RESULT]

Medidas de estas corridas, no garantías.

| Corrida | P0 `5dfbd72` | P2 `5b94108` | P3 `970841e` |
|---|---|---|---|
| `pnpm defects` | 3206 s (53,4 min) | 2692 s (44,9 min) | **1693 s (28,2 min)** |
| Su corrida base | 579 s | 374 s | 366 s |
| Segundos por caso dentro de Vitest, mediana | 7 s | 7 s | **3 s** |
| Los 240 casos que reutilizan contenedores (suma) | 2309 s | 2049 s | 1007 s |
| Los 29 casos que cambian `db/` (suma) | 183 s | 171 s | 177 s |
| `pnpm test:db`, cada pasada | 530, 586 y 591 s | 383, 380 y 376 s | 387, 379 y 385 s |
| Pasos del cierre, sin `check` en Linux | 5029 s (83,8 min) | 3926 s (65,4 min) | **2946 s (49,1 min)** |

- **Coste de las comprobaciones.** Restaurar archivos y comprobar el entorno y los contenedores añade unos 0,5 s por caso: 142 s en total.
- **`check` en Linux tardó 1520 s,** frente a 49–64 s antes. Pasó con 109/109.
  - Dentro de su contenedor, `pnpm install` descargó durante 4 min 52 s (antes, 12–26 s), y el resto se fue en `npm install -g pnpm`.
  - El lint (2,4 s) y Vitest (6,79 s) tardaron lo de siempre.
  - [INFERENCE] La causa es la red o el registro de paquetes, no el código de P3, que no interviene en ese paso. Por eso la última fila lo deja fuera en las tres columnas.

## 4. Riesgos y lo que queda

- **Estado previo de los casos.** Los casos que reutilizan contenedores encuentran los roles ya creados y la plantilla ya construida, como los archivos de una corrida de `pnpm test:db` desde P2. Los casos que podrían depender de un servidor vacío, los que cambian archivos de `db/`, siguen con contenedores propios.
- **Lo que la comprobación no ve.** No compara contraseñas, ni datos dentro de las bases de las pruebas: estas se borran tras cada caso. Un cambio de contraseña haría fallar las conexiones siguientes, y eso sí se vería.
- **Documentos de F1 cerrados.** El diseño F1-B9 §3.1 (aislamiento del ejecutor) y el mandato del auditor describen el contenedor único `saas-test-pg18`. Se conservan tal como se aprobaron.
- **Copias en el disco.** Las de esta fase están en la carpeta temporal del agente. `C:\saas-opt-base` y las de P0 a P2 siguen para que las borres tú.
- [PROPOSAL] **Lo que queda del plan:**
  - P4: O6, reutilizar la tercera pasada como corrida base de `pnpm defects`, lo que ahorraría unos 6 min y cambia D-KIT-034; y O9, la evidencia del auditor solo con una variable.
  - Los dos trabajadores de `test:db`, con B6-25 y B6-09 ajustadas.
