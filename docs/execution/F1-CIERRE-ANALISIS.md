# Fase 1: qué bloquea el cierre y qué no

**Estado:** puntos 1 a 3 de §4 aprobados por el usuario (D-KIT-061), 14-12-2026. Falta el punto 4; nada de esto declara la Fase 1 `VERIFIED`.
**Base:**
- el [informe de reverificación de A-07 y A-08](../evidence/F1-audit-20261214-reverificacion-a07-a08.md), rama `audit/f1-p5c`, traída sin cambios en `5b67967`;
- el [diseño del bloque 9](../architecture/F1-B9-DISENO-AUDITORIA.md), §5.4 y §10;
- D-KIT-060.

**Objetivo:** terminar la Fase 1 sin otra ronda de auditoría. Para eso:
- corrijo lo fácil;
- separo lo que bloquea de lo que no;
- reúno en un solo lugar las decisiones que faltan.

## 1. El informe del auditor

[DOC] Resultado sobre `42cad5b`:

- **Pasan:**
  - B9-01, B9-02, B9-03, B9-04, B9-06, B9-08, B9-12 y B9-13;
  - la condición de salida «migraciones reproducibles y pruebas ejecutables»;
  - 3 × 722/722;
  - `pnpm defects` 265/265;
  - `pnpm check` en Windows y en Linux;
  - `pnpm test:audit` 182/182.
- **No pasan:**
  - B9-09: el informe es anterior a D-KIT-060;
  - B9-11: faltan tus decisiones sobre los riesgos residuales.
- **Ningún hallazgo crítico ni alto.**
- **A-07:** cerrado.
- **A-08:** abierto, bajo, por dos dependencias residuales del reloj.
- **A-09:** nuevo, bajo. Tres comprobaciones se debilitaron con `42cad5b`.

[INFERENCE] Coincido con sus clasificaciones. Los dos hallazgos afectan solo a las pruebas: el producto cumple las tres propiedades de A-09, como mostraban las pruebas anteriores. Ninguno es un riesgo de aislamiento, autorización ni inventario.

Un dato nuevo y relevante: el reloj de la máquina virtual de Docker retrocedió hasta **4463 ms** en su sesión, frente a 2068 ms en la mía. Lo recojo en el riesgo R-RELOJ de §3.

## 2. Lo corregido (fácil, solo pruebas)

Commit `7f2931a`. No cambia ningún archivo de producto ni el candado de funciones.

| Hallazgo | Cambio | Cómo se demuestra |
|---|---|---|
| A-08, línea 362 | El intento se envejece 6 minutos, no exactamente 5, el límite. Así queda un minuto de margen | Ya no depende del reloj: haría falta un retroceso de más de 60 s |
| A-08 y A-09, límite de 30 s | Se mide a 29,5 s y a 30,5 s respecto del reloj de PostgreSQL. Antes y después de cada lectura se lee el reloj: si retrocedió o avanzó más de 0,4 s, se repite (hasta 10 veces) | Defectos **B9-23** y **B9-24**, los mutantes L28 y L32 del auditor |
| A-09, orden de `own_support_grants` | Se comprueba que la lista viene por `created_at` descendente, con `created_at` tal como quedó guardado, no con el orden de creación. El permiso envejecido 2 horas garantiza al menos dos fechas distintas | Defecto **B9-22**, el mutante O1 |
| A-09, orden de los movimientos (diseño F1-B8 §549) | Los identificadores de las páginas, en orden, deben coincidir con `order by created_at desc, id desc` de lo guardado | Defecto **B9-25**, el mutante O3 |
| Comentarios «hasta 1,5 s» | Corregidos a la cifra observada | — |

[TEST-RESULT] Antes del commit, en Windows con Node 26.15.0:
- `support-access.test.ts` e `inventory.test.ts`: 64 de 64;
- tras corregir dos avisos del lint, `support-access.test.ts` de nuevo: 53 de 53;
- `pnpm lint` y `pnpm typecheck`: sin errores.

- [TEST-RESULT] `pnpm defects --only=B9-22,B9-23,B9-24,B9-25`, local:
  - 295 casos clasificados; anclajes y clases correctos;
  - base db pasa;
  - **4 de 4 detectados por la prueba esperada**, en 6 a 9 s.
- **Corrección de la primera versión:** B9-22 se detectaba por la aserción equivocada. Al ejecutar la prueba sola, el administrador solo tenía un permiso y fallaba la comprobación de «dos fechas distintas».
  - Corregido: la prueba crea su propio permiso nuevo.
  - Comprobado: la prueba sola y su archivo completo, 53 de 53.
  - Repetido el defecto: B9-22 detectado por la comparación del orden («expected [ {…}, {…} ] to deeply equal [ {…}, {…} ]»).
- Las otras tres fallan por la aserción buscada:
  - B9-23: a 29,5 s ya no se ve el comercio;
  - B9-24: a 30,5 s todavía se ve;
  - B9-25: los identificadores no coinciden con el orden guardado.
- [TEST-RESULT] Sin defecto, cada prueba sola pasa: el límite de 30 s, 1 de 1; la paginación B8-28, 1 de 1.
- Registros: `.defects/2026-12-15T00-54-57-111Z/` y `.defects/2026-12-15T00-57-36-998Z/`, fuera de Git.

## 3. Qué bloquea y qué no

### Bloquea `VERIFIED`

| # | Qué | Estado | Quién |
|---|---|---|---|
| 1 | **B9-11: riesgos residuales** documentados, con tu decisión sobre cada uno (registro de §3.1) | Falta tu decisión | Tú |
| 2 | **Revisión humana de los cambios de alto impacto** (A: funciones `guard`; B: migraciones 0012 y 0013; C: `db:local`), con la [guía](F1-B9-GUIA-REVISION-HUMANA.md). CLAUDE.md la exige antes de integrar | Falta tu decisión | Tú |
| 3 | **Corridas de cierre sobre el nuevo commit**: `7f2931a` cambia pruebas, así que por la regla de D-KIT-057 se repiten completas. Las hago yo, sin el auditor | Pendiente de tu visto bueno (§4, punto 1) | Autor |
| 4 | **Informe final y decisión de fase** (paso 6 de §10) | Cuando 1 a 3 estén hechos | Autor redacta; tú decides |

### No bloquea

| Qué | Por qué |
|---|---|
| B9-09 / O-001 | Cerrado administrativamente por D-KIT-060. B9-09 pasa a `PASS` con la salvedad de que el contenido de D125–D154 no se verificó |
| A-06 (bajo) | Ya aceptado como riesgo residual (D-KIT-056) |
| A-08 y A-09 (bajos) | Corregidos en §2. Aunque no lo estuvieran, los bajos solo se documentan (§5.4) |
| Integración en `main`, remoto y PR (O-006) | Es después de la decisión de fase y tiene su propia autorización |
| Plan de optimización de pruebas (D-KIT-059) | Para después del cierre |

### 3.1 Registro de riesgos residuales (B9-11)

[PROPOSAL] La columna «Propuesta» es mi recomendación. La aceptación es tuya, y la tomas en los dos papeles que pide ENT-007 §3.4.

| ID | Riesgo | Estado tras la auditoría | Severidad residual | Propuesta |
|---|---|---|---|---|
| R01 | Acceso cruzado entre comercios | Controles verificados: RLS y `FORCE`, foráneas con comercio (A-01 corregido), contexto centralizado, ninguna ruta con acceso cruzado. Queda el riesgo 1 | Bajo, salvo el riesgo 1 | Aceptar para la Fase 1; revisarlo en cada fase que añada tablas o rutas |
| R02 | Autorización incorrecta o revocación ineficaz | Matriz verificada en 39 rutas; revocación concurrente correcta; repeticiones tras revocar corregidas (A-02, A-04, A-05). Quedan dos puntos de diseño: (a) la matriz vive en el código, y `guard` solo vuelve a comprobar el rol de las capacidades sensibles; (b) quien pide soporte podría aprobarlo con otra cuenta Owner suya | Bajo | Aceptar (a) y (b) para el MVP; revisar (b) antes de producción |
| R04 | Sobreventa e inconsistencias de inventario | Ajustes atómicos bajo concurrencia, sin negativos; la reconciliación detecta alteraciones. Las reservas y los pedidos no son de la Fase 1, así que la sobreventa en la compra no está probada | Bajo en la Fase 1 | Aceptar para la Fase 1. La sobreventa se prueba en la Fase 2, con pedidos y reservas |
| Riesgo 1 | SQL arbitrario con `saas_app` puede fijar cualquier comercio | Condiciones 2 a 8 en `PASS`; la 9 (auditoría externa) sigue abierta | **Alto**, ya aceptado para el MVP (F1-B4-D1) | Confirmar que sigue aceptado; la condición 9 queda para antes de producción |
| A-06 | Los registros de plataforma, con comercio nulo, pueden cruzar entre cadenas sin que lo impida una foránea; `verify_chains` lo detecta | Aceptado (D-KIT-056) | Bajo | Ya decidido |
| R-OTP | Un código de un solo uso puede repetirse mientras sigue vigente, unos 90 s (bloque 5, §11 de su diseño) | Sin cambios | Bajo | Aceptar para el MVP |
| R-RELOJ | El reloj del servidor de base de datos retrocede a saltos: hasta 4463 ms observados en la máquina virtual de Docker. Puede invertir en los listados el orden de filas creadas con menos de esa diferencia (miembros, invitaciones, permisos de soporte, movimientos, sesiones) y acortar en esa misma cantidad el cálculo de una antigüedad. La reconciliación espera 300 s y no se ve afectada | Pruebas ya independientes del reloj (§2); el producto no cambia | Bajo | Aceptar para la Fase 1. Antes de producción, exigir el reloj del servidor de base de datos sincronizado (condición de despliegue) |
| R-D125 | Alguna de D125–D154 pudo fijar una regla que no está en ENT-009 | Aceptado (D-KIT-060) | No cuantificable | Ya decidido: revisión al cierre de cada fase |

## 4. Qué decides

1. **A-08 y A-09.**
   - [PROPOSAL] Los doy por corregidos con la evidencia del autor: los cuatro mutantes del propio auditor, ahora casos B9-22 a B9-25 de `pnpm defects`, más las corridas de cierre completas sobre el nuevo commit. **Sin otra reverificación del auditor.**
   - §5.4 del diseño dice que el auditor comprueba las correcciones; para los bajos basta documentarlos. Omitir la reverificación necesita tu decisión expresa.
   - Las corridas de cierre llevan aproximadamente 1,5–2 h.
2. **B9-11:** aceptar o no cada riesgo de §3.1, con el alcance propuesto o con otro.
3. **Revisión humana:** aprobar o pedir cambios en los bloques A, B y C de la [guía](F1-B9-GUIA-REVISION-HUMANA.md).
4. **Con 1 a 3 hechos:** redacto el informe final. La decisión de declarar la Fase 1 `VERIFIED` es tuya.
