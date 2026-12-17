# Protocolo de pruebas para la Fase 2 en adelante: investigación, auditoría y propuesta

- **Estado:** aprobada por el usuario con las recomendaciones de §6 (D-KIT-087). La decisión 7 queda pendiente de la consulta al auditor. La regla vigente está en [QUALITY_AND_ACCEPTANCE.md](../governance/QUALITY_AND_ACCEPTANCE.md) §3; este documento guarda la investigación, la auditoría y el porqué.
- **Fecha:** 2026-12-16. Base: `main` en `ba8aef0`; O9 se integró después (`18a1ebc`, D-KIT-086).
- **Etiquetas:** [DOC] fuente externa o del proyecto; [TEST-RESULT] medido; [INFERENCE] deducido; [PROPOSAL] propuesta.

## 1. Resumen

[INFERENCE] El protocolo actual ya hace lo más difícil y valioso:
- prueba contra PostgreSQL real, con RLS y los roles reales;
- comprueba que las pruebas detectan defectos introducidos a propósito (`pnpm defects`, una forma de *mutation testing*);
- exige tres pasadas al cierre.

Lo que le falta no es calidad, sino **reglas de crecimiento**:
- cuándo una prueba merece existir y en qué nivel;
- cuánto tiempo puede costar cada nivel;
- qué se ejecuta en cada momento;
- cómo se retira lo que deja de aportar.

Sin eso, la Fase 2 hará crecer el cierre en línea con el producto.

[PROPOSAL] En pocas palabras:
1. **Cuatro niveles con presupuesto de tiempo:** por cambio, por commit, por bloque y por fase. Cada nivel solo ejecuta lo que su riesgo justifica.
2. **Toda prueba nueva entra con su justificación:** qué requisito o riesgo cubre y en qué nivel. Si protege código crítico, debe demostrar que falla ante el defecto que pretende detectar.
3. **Las pruebas de carga y aleatorias se gradúan:** una muestra fija en el día a día, la intensidad completa solo al cierre.
4. **Los defectos intencionales se concentran en lo que cambia,** como hace Google, y la lista completa queda para el cierre de fase.
5. **Una depuración guiada por datos (§5):** el ahorro real está en tiempo y mantenimiento, no en el número de pruebas.

## 2. Qué dicen las fuentes

| Fuente | Idea | Cómo se aplica aquí |
|---|---|---|
| [Anthropic, buenas prácticas de Claude Code](https://code.claude.com/docs/en/best-practices) ([versión anterior](https://www.anthropic.com/engineering/claude-code-best-practices)) | Darle al agente una forma de verificar su trabajo. Flujo TDD: escribir las pruebas, **confirmar que fallan** y después implementar. Comprobar con un contexto separado para no sobreajustar | Una prueba nueva de código crítico debe verse fallar al menos una vez: en rojo antes del cambio o con un caso de defecto |
| [Anthropic, prompting para Claude 4](https://docs.anthropic.com/en/docs/build-with-claude/prompt-engineering/claude-4-best-practices) | Los modelos pueden centrarse en hacer pasar las pruebas en lugar de resolver el problema. Las pruebas verifican, no definen la solución; hay que avisar si una prueba parece incorrecta | Regla para el agente: nunca ajustar una prueba para que pase sin explicar por qué la prueba estaba mal. Ya es D-KIT-057; se generaliza |
| [Google, *Software Engineering at Google*, cap. 11](https://abseil.io/resources/swe-book/html/ch11.html), y [Test Sizes](https://testing.googleblog.com/2010/12/test-sizes.html) | Clasificar las pruebas por **tamaño**, según los recursos que usan (proceso, máquina, red), no por tipo. «Regla Beyoncé»: si algo importa, debe tener una prueba | Etiquetar nuestras pruebas: unitarias, con PostgreSQL y con reinicio o efectos globales |
| [Google, *Where do our flaky tests come from*](https://testing.googleblog.com/2017/04/where-do-our-flaky-tests-come-from.html) | Inestables en una semana: 0,5 % de las pequeñas, 1,6 % de las medianas y 14 % de las grandes. La memoria y el tamaño se correlacionan con la inestabilidad | Lo vimos al pasar a dos trabajadores (B6-25, B6-09) y en B5-20. Mantener pocas pruebas grandes y vigilarlas |
| [Google, *Practical Mutation Testing at Scale*](https://research.google/pubs/practical-mutation-testing-at-scale-a-view-from-google/) | Mutar **solo el código cambiado**, con límites de mutantes por línea y por revisión, y mostrarlos en la revisión de código | Ya es la regla de cierre de bloque de D-KIT-034. Se propone extenderla con límites y criterios explícitos |
| [Khorikov, *Unit Testing*, cap. 4](https://www.oreilly.com/library/view/unit-testing-principles/9781617296277/Text/kindle_split_015.html) | El valor de una prueba combina cuatro pilares: protección ante regresiones, resistencia a la refactorización, rapidez y mantenibilidad. Si uno es cero, la prueba no vale | El criterio de depuración de §5 |
| [Kent Beck, *Test Desiderata*](https://medium.com/@kentbeck_7670/test-desiderata-94150638a4b3) | Doce propiedades: aislada, determinista, rápida, predictiva, específica, sensible al comportamiento y no a la estructura, etc. Solo se renuncia a una a cambio de otra más valiosa | Justificación explícita cuando una prueba renuncia a «rápida» (carga) o a «aislada» (contenedor compartido) |
| [Fowler, *The Practical Test Pyramid*](https://martinfowler.com/articles/practical-test-pyramid.html) y [*On the Diverse And Fantastical Shapes of Testing*](https://martinfowler.com/articles/2021-test-shapes.html) | Lo importante es el alcance: cuanto más arriba, menos pruebas. La forma (pirámide, trofeo o panal) depende del sistema | Nuestro producto vive en PostgreSQL (RLS, funciones `guard`). Allí la prueba con base es la «unitaria» natural; la lógica pura de la Fase 2 (precios, estados de pedido) debería ir a pruebas sin base |
| [Fowler y Hammant, *The Rise of Test Impact Analysis*](https://martinfowler.com/articles/rise-test-impact-analysis.html) | Ejecutar solo las pruebas afectadas por el cambio | Ya existe como `pnpm test:quick` (O7); se convierte en el nivel 0 obligatorio |

## 3. El protocolo actual, con datos

### 3.1 Qué se ejecuta hoy [DOC]

| Momento | Qué | Tiempo medido [TEST-RESULT] |
|---|---|---|
| Cada cambio | Las pruebas afectadas (`pnpm test:quick`, opcional) | segundos a minutos |
| Cada commit | `pnpm check` | unos 10–20 s |
| Cierre de bloque | `test:db` ×1 (×3 si toca concurrencia), `check` en Linux, defectos nuevos y afectados | unos 5–10 min más los defectos |
| Cierre de fase | `check` en Windows y Linux, `test:db` ×2, `pnpm defects` completo (su base es la 3.ª pasada), `test:audit` | **32,1 min** (`d299c89`) |

Reparto del cierre de fase [TEST-RESULT]:

| Paso | Tiempo |
|---|---|
| `pnpm defects` | 22 min (69 %): 270 casos a unos 4,9 s cada uno |
| `test:db` ×2 | 7,3 min |
| `test:audit` | 1,1 min |
| `check` en Windows y Linux | 1,7 min |

### 3.2 Inventario de `test:db` [TEST-RESULT]

Medias de las tres pasadas de `62e1eb4`:
- 34 archivos, 726 pruebas y 376 s sumando archivos, que con dos trabajadores dan unos 220 s de reloj.
- **4 pruebas de carga suman unos 71 s, el 19 % del tiempo de pruebas:**
  - C3 (suspensión, 22 s);
  - B6-06 (200 repeticiones, 21,5 s);
  - B8-19 (500 operaciones por semilla, 19,7 s);
  - B6-26 (100 veces, 7,5 s).
- 42 pruebas pasan de 2 s; 388 tardan menos de 0,1 s.
- 186 de las 726 pruebas (26 %) son la prueba esperada de algún caso de defecto.
  - [INFERENCE] El 74 % restante no sobra por eso: muchas protegen comportamiento correcto (permisos, contratos, migraciones) que ningún caso de defecto muta.
- Los archivos más caros son preparación, no número de pruebas:

  | Archivo | Tiempo | Pruebas |
  |---|---|---|
  | `functions-install` | 36 s | 15 |
  | `data-migrations` | 34 s | 46 |
  | `suspension` (API) | 31 s | 12 |
  | `audit` | 28 s | 48 |

- Los archivos con muchas pruebas son baratos: `catalog.test.ts` tiene 104 pruebas y tarda 3 s; `retry-authorization` tiene 81 y tarda 5 s.
- Casos de defecto: 296 clasificados. Son aplicables 270; 16 ya están cubiertos por la batería, 9 son duplicados y 1 es equivalente.

### 3.3 Fortalezas que hay que conservar

- **Base real y roles reales:** ninguna prueba de aislamiento usa dobles de PostgreSQL.
- **Defectos intencionales con prueba esperada:** demuestran que cada prueba crítica detecta lo que dice. Es más fuerte que la cobertura de líneas.
- **Equivalencia antes de cambiar la infraestructura de pruebas,** con comparación prueba a prueba y caso a caso.
- **Ningún fallo se repite hasta que pase** (D-KIT-057). Aplicado, encontró un defecto real del producto (B5-20).
- **`pnpm preflight`** y la limpieza ante cortes.

### 3.4 Oportunidades

| # | Hallazgo | Efecto | Propuesta |
|---|---|---|---|
| A1 | No hay presupuesto de tiempo por nivel | El cierre crecerá con la Fase 2 sin que nadie lo decida | Presupuestos de §4.4. Superarlos obliga a revisar, no a cortar a ciegas |
| A2 | Las 4 pruebas de carga corren a intensidad completa en cada pasada | 19 % del tiempo de `test:db`, y son las más sensibles a la carga | Intensidad graduada: muestra fija en los niveles 0–2, completa al cierre de fase. `test:quick` ya lo hace con C3 y B6A-03 |
| A3 | `pnpm defects` es el 69 % del cierre de fase y crece con cada caso | Con la Fase 2 (pedidos, reservas, pagos) puede duplicarse | (a) Al cierre de bloque, solo los casos del código cambiado, como Google. (b) Al cierre de fase, la lista completa, pero con poda de casos duplicados o equivalentes y un máximo de casos por regla. (c) Volver a medir la paralelización de casos de SQL y funciones en dos contenedores, que se descartó en P3 por la carga |
| A4 | No hay regla escrita de cuándo crear una prueba ni de su nivel | El agente tiende a añadir pruebas en lugar de elegir dónde | Árbol de decisión de §4.2 |
| A5 | No hay registro de inestabilidad | Cada intermitencia se investiga, pero no se ve la tendencia | Registro de inestables en la evidencia de cada cierre (§4.5) |
| A6 | La lógica pura de la Fase 2 no tiene destino definido | Riesgo de probar reglas de precio o estado con una base de datos | Lógica pura en TypeScript, con pruebas sin base (unitarias); la base, para lo que vive en PostgreSQL |
| A7 | `test:audit` (182 pruebas) es la batería de la auditoría de Fase 1 | Algunas se solapan con la batería principal; p. ej., `cut-connection.audit` es el origen de `cut-connection.test` | Decidir su papel tras la Fase 1: mantenerla como regresión del informe del auditor, o integrar en la batería principal lo que no esté y retirar el resto. Necesita la opinión del auditor |
| A8 | Las pruebas no llevan etiqueta de tamaño ni de requisito de forma uniforme | No se puede filtrar por riesgo ni medir la cobertura por requisito | Convención de nombres de §4.3 |

## 4. Protocolo propuesto

### 4.1 Niveles

| Nivel | Cuándo | Qué se ejecuta | Presupuesto |
|---|---|---|---|
| N0. Cambio | Mientras se programa | `pnpm test:quick`: pruebas afectadas por el cambio, con intensidad reducida | ≤ 2 min |
| N1. Commit | Antes de cada commit de código | `pnpm check` (lint, tipos, unitarias) | ≤ 1 min |
| N2. Bloque | Al cerrar un bloque o PR de alto impacto | `test:db` ×1 con intensidad reducida (×3 si toca concurrencia, RLS o transacciones), `check` en Linux, **defectos del código cambiado** y los nuevos | ≤ 15 min |
| N3. Fase | Cierre de fase, antes de la auditoría y antes de producción | Lo de hoy: `check` en Windows y Linux, `test:db` ×2 más `pnpm defects` completo con intensidad completa, y `test:audit` si sigue vigente | ≤ 45 min |

### 4.2 Cuándo crear una prueba y de qué tipo

1. **¿Corrige un fallo?** Primero una prueba que lo reproduzca y falle; después el arreglo (B5-20 → B9-26).
2. **¿Es código crítico** (aislamiento, RLS, permisos, autenticación, auditoría, soporte, inventario, reservas, pedidos, pagos, transacciones)?
   - Prueba con PostgreSQL real del comportamiento visible: qué puede y qué no puede hacer cada rol.
   - **Un caso de defecto** que la haga fallar, con su prueba esperada. Sin ese caso, la prueba no está demostrada.
   - Concurrencia: orden fijado con `ordered`/`waitUntil` antes que repeticiones al azar. Las pruebas aleatorias solo con semilla fija y con intensidad graduada.
3. **¿Es lógica pura** (cálculos, validaciones, máquinas de estado en TypeScript)? Prueba unitaria sin base, en `pnpm check`.
4. **¿Es un contrato entre piezas** (rutas, esquemas Zod, OpenAPI)? Una prueba por contrato, no una por combinación.
5. **¿Es interfaz?** Pocas pruebas de extremo a extremo, solo de los flujos que venden o cobran.
6. **No se escribe una prueba** para detalles de implementación, para algo que ya garantiza el tipo o el esquema, ni para repetir otra con otros datos sin una clase de riesgo nueva.

### 4.3 Cómo escribirla

- **Nombre:** requisito o identificador, y después el comportamiento esperado (como ya se hace: «B6-25 bloqueos > …»).
- **Determinista:**
  - sin pausas fijas: esperar una condición con límite (`expect.poll`, ventanas como `newDeadlocks`);
  - reloj monótono para medir;
  - ningún dato compartido entre pruebas sin aislarlo.
- **Contenedor:** el compartido por defecto. Uno propio solo con un efecto global justificado (D-KIT-069, D-KIT-070).
- **Coste:** una prueba de más de 2 s lleva un comentario con el motivo. Si es de carga, usa el parámetro de intensidad.
- **Para el agente:**
  - nunca cambiar una prueba para que pase sin explicar por qué estaba mal;
  - toda prueba crítica nueva se ve fallar al menos una vez, y la evidencia lo registra.

### 4.4 Evaluación

- **Al revisar cada PR:** cada prueba nueva tiene requisito, nivel y, si es crítica, caso de defecto. Las que no, se justifican o se quitan.
- **En cada cierre de bloque:** comparar con el anterior:
  - tiempo por nivel frente a su presupuesto;
  - las 10 pruebas más lentas;
  - inestables;
  - casos no detectados.
- **En cada cierre de fase:** la depuración de §5 sobre lo añadido en la fase.

### 4.5 Análisis de fallos

- **Un fallo se investiga antes de repetir** (D-KIT-057). La evidencia registra:
  - si era del producto (B5-20);
  - si era de la prueba (B6-25, B6-09);
  - si era del entorno (puertos, Docker).
- **Registro de inestables** en `docs/evidence/`: prueba, fecha, causa, arreglo. Si una prueba aparece dos veces, se corrige o se baja su intensidad antes de seguir.

## 5. Depuración de las pruebas actuales

[PROPOSAL] Método:
1. **Datos por prueba:** coste (tiempo medio), si es prueba esperada de algún caso, requisito que cubre (`REQUIREMENT_TRACEABILITY.md`) y si falló alguna vez.
2. **Clasificar cada una:**
   - **Mantener:** crítica con caso de defecto, o la única que cubre un requisito.
   - **Graduar:** de carga o aleatoria, cara. Pasa a intensidad graduada sin perder la cobertura al cierre.
   - **Fusionar:** varias pruebas con la misma preparación costosa y el mismo riesgo. Se juntan en un archivo o en una preparación compartida, sin quitar aserciones.
   - **Retirar:**
     - duplicada de otra con la misma aserción sobre el mismo camino;
     - comprueba un detalle de implementación;
     - su riesgo ya lo cubre el tipo o el esquema.
3. **Retirar o debilitar pruebas de seguridad o integridad es un límite de escalamiento** (CLAUDE.md). La lista de candidatas se presenta con su motivo, y solo se retiran con tu aprobación, prueba a prueba o por grupos.
4. **Equivalencia:** tras la depuración, `pnpm defects` completo sigue detectando 270/270 con su prueba esperada o con otra de igual valor. Un caso que deje de detectarse bloquea la retirada.

[INFERENCE] Por los datos de §3.2, retirar pruebas ahorrará poco tiempo: las baratas cuestan menos de 0,1 s cada una. El ahorro está en:
- graduar las 4 de carga: hasta unos 60 s de los 370 s de pruebas fuera del cierre de fase;
- fusionar preparaciones caras: `functions-install`, `data-migrations` y `auth-schema` crean bases por el camino completo varias veces;
- concentrar `pnpm defects` en lo cambiado fuera del cierre de fase.

La depuración sirve sobre todo para reducir mantenimiento y ruido.

[TEST-RESULT] Resultado de la depuración ligera (D-KIT-089): [informe](../evidence/depuracion-ligera-20261216-informe.md). Ninguna retirada ni fusión recomendada; la graduación de las pruebas de carga va en TP-B.

## 6. Decisiones que necesito de ti

| # | Decisión | Recomendación |
|---|---|---|
| 1 | Adoptar los niveles N0–N3 y sus presupuestos como regla (amplía D-KIT-034) | Sí |
| 2 | Árbol de decisión y reglas de escritura (§4.2–4.3), incluida la de «toda prueba crítica nueva se ve fallar» | Sí |
| 3 | Intensidad graduada de las pruebas de carga (A2): muestra en N0–N2, completa en N3. Cambia 4 pruebas | Sí; con equivalencia y revisión |
| 4 | Defectos del código cambiado al cierre de bloque, con límites, y lista completa al cierre de fase (A3 a y b) | Sí |
| 5 | Volver a medir la paralelización de casos de defectos (A3 c) | Solo medir; decidir con datos |
| 6 | Hacer la depuración de §5 y presentar la lista de candidatas | Sí; nada se retira sin tu aprobación |
| 7 | Papel de `test:audit` tras la Fase 1 (A7) | Consultar al auditor antes de decidir. Sustituido por D-KIT-096: decide el autor con criterio (§7) |
| 8 | Registro de inestables (A5) | Sí |

**Estimación** (margen de 2,6–3,8× de CLAUDE.md):

| Trabajo | Estimación base del agente | Con margen |
|---|---|---|
| Documento del protocolo y regla (1, 2, 4, 8) | 0,5 días | 1,3–1,9 días |
| Intensidad graduada con equivalencia (3) | 0,5 días | 1,3–1,9 días |
| Depuración, hasta la lista de candidatas (6) | 1 día | 2,6–3,8 días |

Retirar las candidatas aprobadas lleva su propia equivalencia.

## 7. Papel de `test:audit` tras la Fase 1 (decisión 7, D-KIT-096)

El usuario decidió no consultar al auditor y que se decida con criterio. [PROPOSAL] Decisión del autor:

1. **Se queda en N3** como regresión fija de la auditoría de la Fase 1: 17 archivos y 182 pruebas, 68–94 s de los 45 min del presupuesto.
2. **No se integra ni se retira nada.** Los solapes con `test:db` ([depuración ligera](../evidence/depuracion-ligera-20261216-informe.md), §5) comparten identificador, pero no está demostrado que comprueben lo mismo. Retirar pruebas de seguridad es un límite de escalamiento, y el ahorro sería de 1–1,5 min por fase.
3. **No recibe pruebas nuevas.** Las de la Fase 2 en adelante van a `test:db`, con su caso de defecto (§3.2 de `QUALITY_AND_ACCEPTANCE.md`).
4. **Mantenimiento:** no hay sesiones del auditor previstas. Las mantiene el autor con las reglas de las pruebas de seguridad: cambiar lo que comprueban necesita la aprobación del usuario, y la evidencia solo se escribe con `SAAS_AUDIT_EVIDENCE=1` (O9).
5. **Inestabilidad:** sus fallos se investigan y registran como los demás ([registro de inestables](../evidence/REGISTRO_INESTABLES.md)). El de `p5b-clock` sigue el patrón del reloj de B6-09 y B5-13, y se corrige aparte, con autorización.
6. **Se revisa** si la batería pasa de 3 min, si una prueba falla dos veces por causas ajenas al producto, o antes de la auditoría de producción.

