# Diseño — Auditoría de cierre de Fase 1

- Estado: **revisión 4, `APPROVED`**: el usuario aprobó las ocho decisiones de §8 tal como se recomiendan (D-KIT-048). Diseño autorizado por D-KIT-047. O-001 sigue abierto y bloquea `VERIFIED`. No está autorizado preparar el cierre, crear el ejecutor de defectos, redactar el mandato definitivo, abrir la sesión del auditor ni ejecutar la auditoría. Fase 1, bloque 9
- Fecha: 2026-12-13. Historial en §13
- Base aprobada: bloques 1 a 8 integrados en `main` (hasta D-KIT-046); plan de fundaciones (P-025), bloque 9: «Auditoría independiente», ENT-007 §11, criterio «Condiciones de salida demostradas», con revisión humana; regla de pruebas D-KIT-034 ([QUALITY_AND_ACCEPTANCE.md](../governance/QUALITY_AND_ACCEPTANCE.md) §3.1); riesgo 1 del bloque 4 y sus nueve condiciones ([diseño del bloque 4](F1-B4-DISENO-ROLES-RLS.md) §9.2); orden de bloqueos F1-B4-D14 ([diseño del bloque 6](F1-B6-DISENO-PERMISOS-PLATAFORMA.md) §2.1)
- Fuentes: ENT-007 §3.4, §5 (R01, R02, R04), §6.1, §6.2, §7, §8, §9, §10, §11, §14, §15 y §17; ENT-009 (cita D125–D154, §7); [PHASE_1_PLAN.md](../roadmap/PHASE_1_PLAN.md) (objetivo y condiciones de salida); [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md); CLAUDE.md («No marques una fase `VERIFIED` sin auditoría y criterios de salida demostrados»)

Etiquetas: **[CODE]** comprobado leyendo el código actual (sin ejecutar nada en esta revisión); **[DOC]** establecido en las fuentes o en la documentación del proyecto; **[TEST-RESULT]** resultado de una prueba ya ejecutada en un bloque anterior; **[INFERENCE]** deducido, sin probar; **[PROPOSAL]** propuesta que espera aprobación (§8).

## 1. Qué es el bloque 9 y qué no

El bloque 9 cierra la Fase 1: comprueba, con evidencia producida durante la propia auditoría, las nueve condiciones de salida del plan. Corresponde al gate 3 de ENT-007 §11 (calidad y seguridad) **para el alcance de Fase 1**, no para el sistema completo.

| Incluido | No incluido |
|---|---|
| Las nueve condiciones de salida de Fase 1 | Gates 2 y 4 de ENT-007 §11 (cierre funcional global y lanzamiento) |
| Controles y evidencia de cierre de R01 y R02 (ENT-007 §5), en lo que existe en Fase 1 | R03 y R05 a R12: sus módulos no existen todavía |
| La parte de R04 que no depende de pedidos ni reservas | Cierre de R04: necesita reservas y compras (Fase 2) |
| Escenarios integrales 4 y 5 de ENT-007 §8 (manipulación de identificadores; revocación durante una sesión activa) | Los otros ocho escenarios de §8: dependen de catálogo público, pedidos, mensajería, workers con tareas o copias |
| Revisión de las nueve condiciones del riesgo 1 del bloque 4 | Cumplir la condición 9 (auditoría independiente antes de producción): queda abierta para Fase 5 (§2) |
| Reproducibilidad desde las instrucciones documentadas | Rendimiento, disponibilidad y RPO/RTO: no hay objetivos medibles en Fase 1 |
| Clasificación de hallazgos (ENT-007 §9) y su corrección con regresión | Contratar servicios o auditores externos: no está autorizado |

**Qué no demuestra, aunque salga bien:** que no haya defectos (ENT-007 §17, condición 2); que el sistema esté listo para producción (siguen abiertos P-003, el destino externo de los checkpoints, P-001, P-004 y P-015); ni aislamiento en procesos asíncronos: [CODE] el worker no tiene tareas (`apps/worker/src/main.ts`: «Sin tareas todavía»), y [CODE] el esquema `pgboss` no existe (prueba B4-14). Esa parte de la evidencia de R01 queda `OUT OF SCOPE / DEFERRED` hasta la primera cola real.

### 1.1 Estados de cada resultado

| Estado | Significado |
|---|---|
| `PASS` | Evidencia nueva y suficiente, producida en la auditoría: la condición se cumple |
| `FAIL` | Evidencia de incumplimiento |
| `NOT DEMONSTRATED` | No se pudo demostrar, por cualquier motivo, incluido un límite de esta auditoría |
| `OUT OF SCOPE / DEFERRED` | No corresponde a Fase 1, y tiene una fase o un hito de resolución identificado |

**Una condición obligatoria con `FAIL` o `NOT DEMONSTRATED` impide declarar la Fase 1 `VERIFIED`.** Explicar por qué no se pudo probar algo no lo convierte en `PASS`. Solo puede ser `OUT OF SCOPE / DEFERRED` lo que este diseño ya identifica como tal (tabla de §1 y §4), con su hito; el auditor no puede declarar fuera de alcance una condición obligatoria.

## 2. Independencia: auditoría separada

[DOC] ENT-007 y el plan piden una auditoría **independiente**. [CODE] Todo el código, las pruebas, los defectos intencionales y la evidencia de los bloques 1 a 8 los escribió el mismo agente. Si ese agente se audita a sí mismo, el resultado es una revisión del autor, con sus puntos ciegos: [TEST-RESULT] el hallazgo 12 del bloque 8, y el defecto 20 de ese bloque, que el autor declaró equivalente sin serlo, lo muestran.

Ninguna opción disponible sin gasto es plenamente independiente.

| Opción | Quién audita | Independencia | Coste y límites |
|---|---|---|---|
| **A** | Auditor humano externo | Real | Contratación y gasto: no autorizados |
| **B** | Una sesión de agente separada (§5) | Parcial: otro contexto, mismo tipo de modelo y posibles mismos sesgos | Necesita tu autorización expresa al empezar (CLAUDE.md: no usar subagentes salvo que se pidan) |
| **C** | B, más tu revisión directa de una muestra (§5.3) y tu aprobación final | Parcial, con una comprobación humana | De 1 a 2 horas tuyas, estimación orientativa, no un compromiso [INFERENCE] |

[PROPOSAL] **Recomiendo C.** El resultado se llama **«auditoría separada»**, nunca «auditoría independiente», en el informe, en STATUS y en la trazabilidad. **La condición 9 del riesgo 1 del bloque 4 sigue abierta**: la cumple una auditoría externa antes de producción (Fase 5, punto 1), no esta.

## 3. Preparación del cierre, a cargo del autor

[DOC] D-KIT-034 exige al cierre de fase, antes de la auditoría, «la lista completa de defectos y tres pasadas de `pnpm test:db`».

### 3.1 Los ejecutores de defectos no están en el repositorio

[CODE] Los ejecutores de los bloques 4 a 8 están en la carpeta temporal de la sesión del agente, fuera del repositorio: `mutants.sh` y `mutants2.sh` (bloque 4), `mutants_b5.py`, `mutants_b6.py`, `mutants_6b.py`, `mutants_b7.py` y `mutants_b8.py`. [DOC] Según las evidencias son unos 270 defectos, con algunos repetidos entre bloques (bloque 4: 23 y 16; bloque 5: 36; bloque 6: 104, de ellos 47 de 6A; bloque 7: 35, de ellos 6 antiguos; bloque 8: 55). Tres problemas:

1. **No son reproducibles por otra persona:** rutas fijas de esta máquina y una carpeta que se puede borrar.
2. **Usan Python y bash, que no forman parte del stack aprobado** (D-KIT-009 a D-KIT-015).
3. **No se pueden portar sin revisarlos:** el código cambió después de cada bloque, y un defecto cuyo anclaje ya no existe no prueba nada.

[PROPOSAL] **Opción (a) de la decisión 2: un ejecutor en TypeScript dentro del repositorio**, sin dependencias nuevas, ejecutado con `pnpm defects`, **fuera de `pnpm check`**. No se crea en este bloque de diseño.

**Clasificación individual obligatoria.** Antes de portar nada, cada uno de los ~270 casos recibe una clase:

| Clase | Qué se hace |
|---|---|
| Aplicable al código actual | Se porta con todos los campos de abajo |
| Obsoleto por cambios posteriores | Se retira, citando el cambio (commit o migración) que lo dejó sin objeto |
| Duplicado o equivalente a otro caso | Se retira, citando el caso que lo cubre; la equivalencia se demuestra como abajo |
| No aplicable | Se retira con su justificación |
| Aplicable pero no detectable | Se registra individualmente como **hallazgo** o como **limitación justificada**; nunca se descarta |

**Aplicables no detectables.** La regla tiene tres partes:

- **Lo que se exige:** todos los casos se clasifican uno por uno. Todo caso aplicable y detectable se detecta, con su evidencia. Todo caso aplicable que no sea detectable se registra por separado, como hallazgo o como limitación justificada. La justificación dice por qué ninguna prueba disponible puede observar el defecto, y el auditor la revisa.
- **Lo que no se exige:** detectar lo que, con justificación, no es detectable. Que un caso no se detecte no es, por sí solo, un incumplimiento del ejecutor.
- **Lo que no se permite:** descartar un caso por no ser detectable, o clasificarlo así para ocultar un fallo de las pruebas.

Cada caso no detectable se evalúa según §5.4. Si demuestra que una mitigación aprobada no funciona, o constituye un hallazgo crítico o alto, aplican los bloqueos de §5.4.

**Campos de cada caso aplicable:** identificador estable; bloque de origen; anclaje verificado contra el código actual antes de ejecutar (si no aparece exactamente una vez, el caso falla y no cuenta como detectado); precondiciones; defecto introducido; resultado esperado; evidencia de detección (prueba y aserción que fallan); restauración, y comprobación de que no queda nada (archivos idénticos, sin funciones, roles ni políticas residuales).

**Equivalencias:** no basta la afirmación del autor. Se demuestran con una prueba que muestre qué otra garantía cubre la misma propiedad, y que esa garantía sigue activa en el código actual: por ejemplo, retirarla junto con el caso y comprobar que entonces se detecta (técnica de los defectos 53 y 54 del bloque 8).

**Aislamiento del ejecutor:** solo usa las bases y el contenedor de pruebas (`saas-test-pg18`, creados por `db/test/support/server.ts`) y una copia de trabajo restaurable. No toca la base local de desarrollo (`saas-dev-pg18`), las instancias de PostgreSQL del equipo ni otros contenedores.

Coste estimado en §11.

### 3.2 Corridas de cierre

Sobre el commit de cierre, en una copia limpia del repositorio:

1. `pnpm check` en Windows y en Linux (`node:26.15.0-alpine`).
2. Tres pasadas de `pnpm test:db`, una tras otra.
3. `pnpm defects` con la lista clasificada de §3.1.
4. Base local: `pnpm db:local up`, `pnpm db:check`, `pnpm inventory:reconcile` y verificación de la cadena de auditoría.

**Limitación declarada, `pnpm test:db` sobre Linux (decisión 7):** [DOC] ningún bloque lo ejecutó con Node sobre Linux. Las pruebas arrancan su propio contenedor; hacerlo desde otro contenedor exige montar el socket de Docker, lo que daría a ese contenedor control sobre todos los del equipo, incluidos los `deploy-*` que no se deben tocar. [PROPOSAL] No montarlo. La omisión se registra como tal: **no es una ejecución satisfactoria**. El servidor PostgreSQL de las pruebas sí es Linux; el código Node sobre Linux se comprueba solo con `pnpm check`. No afecta a ninguna condición obligatoria, porque ninguna exige Linux.

## 4. Lo que comprueba la auditoría

Cada punto se comprueba con evidencia producida **durante la auditoría**. El auditor puede releer la evidencia anterior, pero debe rehacer lo marcado «Sí»; en «Muestra» elige los casos y lo justifica, y el resto lo cubren las pruebas completas de §3.2, ejecutadas sobre el commit de cierre.

| # | Área | Fuente | Cómo | Rehacer |
|---|---|---|---|:-:|
| 1 | Dos comercios en local y en pruebas | Condición de salida 1 | Base local y bases de prueba | Sí |
| 2 | Roles y privilegios | Riesgo 1, condiciones 2 y 9; R01 | §4.1 | Sí |
| 3 | Frontera de los esquemas y RLS | R01; condición de salida 4 | §4.2 | Sí |
| 4 | Funciones `SECURITY DEFINER` | Riesgo 1, condición 9 | Inventario completo: dueño, `search_path`, `EXECUTE` (incluido `PUBLIC`), validación de entradas, si construyen SQL, y huellas revisadas (`guard-functions.lock.json`, y la de `access`) | Sí |
| 5 | Contexto del comercio | Riesgo 1, condiciones 5 y 6; R01 | Solo el módulo autorizado fija contexto o rol; el contexto no pasa a la transacción siguiente en un pool compartido; contexto ausente, vacío, ajeno o manipulado | Sí |
| 6 | Manipulación de identificadores | ENT-007 §6.2 y §8, escenario 4; condición de salida 5 | **Pruebas nuevas del auditor:** cada ruta del panel, de plataforma y de soporte con identificadores y cursores de otro comercio. El auditor entrega el inventario de rutas antes de que elijas las tres de §5.3 | Sí |
| 7 | Relaciones cruzadas | ENT-007 §6.2; condición de salida 3 | Toda foránea entre tablas con comercio incluye el comercio, y un intento real por relación | Sí |
| 8 | Matriz de permisos | R02; condición de salida 2 | Owner, Admin y Operator en cada ruta; plataforma y soporte separados; autorizaciones de soporte | Muestra |
| 9 | Revocación y suspensión concurrentes | R02; ENT-007 §8, escenario 5; condición de salida 6 | §4.3 | Sí |
| 10 | Autenticación, sesiones y segundo factor | R02; bloque 5 | Rutas protegidas sin segundo factor; revocación; cierre de sesiones | Muestra |
| 11 | Registro de auditoría | Bloque 6 | Cadena verificable; escritura en la misma transacción; sin datos que no corresponden | Muestra |
| 12 | Catálogo e inventario | Condición de salida 7; R04 parcial | Invariantes, concurrencia y reconciliación | Muestra |
| 13 | SQL construido con entradas | Riesgo 1, condiciones 3 y 4 | Regla de `tests/boundaries` y revisión de cada excepción permitida | Sí |
| 14 | Reproducibilidad | Condición de salida 8 | Desde una copia limpia, siguiendo solo [LOCAL_DEVELOPMENT.md](../execution/LOCAL_DEVELOPMENT.md) | Sí |
| 15 | Dependencias | Riesgo 1 (dependencias vulnerables, §9.2) | §4.4 | Sí |
| 16 | Riesgos residuales y bloqueos | ENT-007 §3.4 y §14 | §5.4 | Sí |
| — | Aislamiento en procesos asíncronos | R01; ENT-007 §6.2 | `OUT OF SCOPE / DEFERRED`: hasta la primera cola real (§1) | — |

### 4.1 Roles y privilegios (punto 2)

Se deriva del catálogo de PostgreSQL, en una base nueva del commit de cierre, y se compara con las listas cerradas de `db/test/catalog`. **Permisos efectivos**, no solo los concedidos directamente:

- Roles y sus atributos: `SUPERUSER`, `BYPASSRLS`, `CREATEROLE`, `CREATEDB`, `REPLICATION`, `LOGIN`, `INHERIT`.
- Membresías: quién pertenece a quién, con herencia y con la posibilidad de `SET ROLE` (`pg_auth_members`: `inherit_option`, `set_option`, `admin_option`). Se incluyen los roles predefinidos de PostgreSQL concedidos a roles del proyecto.
- Dueños y ACL de los esquemas, tablas, secuencias y funciones de `app`, `auth`, `access`, `guard` y `public`.
- Privilegios de `PUBLIC` en esos objetos y en la base.
- Privilegios por defecto (`pg_default_acl`).
- Privilegios efectivos por rol, con `has_*_privilege`, incluidos los que llegan por pertenencia; por columna donde corresponda.

**Cómo se derivan los privilegios efectivos.** Se obtienen del catálogo y de las funciones de privilegio efectivo de PostgreSQL (`has_*_privilege`, `pg_has_role`), no solo de los grants directos. Tienen en cuenta:

- membresías directas e indirectas;
- herencia;
- la posibilidad de `SET ROLE`;
- roles predefinidos;
- el atributo `INHERIT` y las opciones de membresía que ofrezca la versión instalada.

Cubren los privilegios sobre esquemas, tablas, secuencias, funciones y la base de datos. No se dan por supuestos nombres de roles, opciones ni capacidades que el catálogo de la versión instalada no muestre.

Cualquier diferencia con las listas cerradas es un hallazgo.

### 4.2 Frontera de los esquemas y RLS (punto 3)

[CODE] Los esquemas del proyecto son `app`, `auth`, `access` y `guard`; `pgboss` no existe. El auditor revisa:

- **Cada esquema:** dueño, `USAGE` y `CREATE` por rol y por `PUBLIC`, y qué rol puede crear objetos en él.
- **`app`:** toda tabla con RLS y `FORCE`; cada política, su rol, su orden y sus expresiones.
- **`auth`:** tablas de autenticación, quién las lee y escribe, y que ningún rol de comercio llegue a ellas.
- **`access` y `guard`:** solo funciones; quién las ejecuta.
- **Tablas sin `tenant_id`:** el auditor las enumera desde el catálogo y, para cada una, justifica por qué no lo llevan y quién puede leerlas o modificarlas. [INFERENCE] Entre ellas estarán al menos `app.tenants`, `app.currencies`, `app.user_states`, `app.platform_admins` y las de `auth`; la lista vale solo si sale del catálogo.

### 4.3 Revocación concurrente (punto 9)

**Mecanismo aprobado** [DOC, F1-B4-D14, bloque 6 §2.1] y **comprobado en el código** [CODE]: las funciones de `guard` que operan en un comercio empiezan con `guard.lock_for_member`, que bloquea el estado del actor en `app.user_states` (`FOR SHARE`), el comercio (`FOR NO KEY UPDATE`) y la membresía del actor (`FOR NO KEY UPDATE`). Después, `guard.require_role` vuelve a leer membresía, comercio y estado del usuario con la versión ya confirmada. Suspender toma esas mismas filas en un modo que choca con los anteriores.

**Pruebas, con dos conexiones y barreras de sincronización:**

1. La conexión A empieza una operación protegida y queda detenida en el punto anterior a la escritura.
2. La conexión B revoca la membresía, suspende al usuario o suspende el comercio.
3. A intenta continuar.
4. Se comprueba el resultado y el estado final.

Dos variantes por caso, porque el resultado depende de si A ya tiene los bloqueos:

| Variante | Barrera | Resultado aceptable [INFERENCE, a demostrar] |
|---|---|---|
| A detenida **antes** de `lock_for_member` (técnica de B7-21 y B8-21) | Pausa entre la entrada al comercio y la llamada a la función | B confirma; A recibe `GD003` y no cambia nada ni deja auditoría |
| A detenida **después** de tomar los bloqueos 1 a 3 y antes de escribir | Una tercera conexión retiene una fila que A pide después (por ejemplo, la del inventario o la de la cadena de auditoría), y se espera con `pg_locks` a que A quede bloqueada en ella | B queda esperando a A; A confirma; luego B confirma. La operación de A queda ordenada antes de la revocación, y cualquier operación siguiente de A recibe `GD003` |

**Casos, por separado:** revocación de membresía; suspensión de usuario; suspensión de comercio. En ningún caso se confirma una operación que no estuviera autorizada en el momento en que A tenía los bloqueos.

**Pendiente de precisión:**

- La repetición idempotente después de una revocación se trata aparte, en la subsección siguiente.
- La sesión de `auth` de una persona revocada puede seguir viva mientras termina una petición; la garantía que se prueba es la de la base, no la de la sesión.

#### Repetición idempotente después de una revocación

Es un escenario **distinto** de las pruebas concurrentes anteriores. No hay operaciones simultáneas: la revocación ocurre entre una operación ya confirmada y su repetición. Una prueba concurrente no lo sustituye.

**Escenario obligatorio**, para cada uno de los tres casos (revocación de membresía, suspensión de usuario, suspensión de comercio):

1. El actor ejecuta correctamente una operación idempotente.
2. Se conservan la clave de idempotencia y el resultado.
3. Se revoca la membresía, se suspende al usuario o se suspende el comercio.
4. Se repite la operación con la misma clave.
5. Se comprueba que no hay una segunda mutación ni una segunda auditoría.
6. Se comprueba que no se devuelve información protegida a quien ya no tiene autorización vigente.

**Mecanismos que se prueban**, porque el código los comprueba en momentos distintos [CODE, `guard.adjust_inventory`]:

- **Clave del cliente** (`Idempotency-Key`, bloque 8 §5.2): se busca **después** de `guard.require_role`. Tras la revocación, la repetición debería recibir `GD003` [INFERENCE, a demostrar].
- **Identificador de operación del servidor** (`guard.earlier_result`, bloque 7 §5.2): se busca **antes** de `guard.require_role`. Tras la revocación, una repetición del servidor devolvería el resultado original sin escribir nada [INFERENCE, a demostrar]. La prueba simula ese reintento en la base, con el mismo identificador de operación.

**Regla de referencia: decisión 8 de §8** [PROPOSAL, pendiente de tu aprobación]. Antes de devolver el resultado de una operación idempotente ya ejecutada, se comprueba la autorización vigente. La clave de idempotencia no es una autorización ni permite eludir una revocación posterior.

[DOC] La decisión 8 precisa lo aprobado sin contradecirlo:

- ENT-007 R02 pide «validación de membresía y estado en cada operación» y «revocación efectiva de nuevas operaciones».
- ENT-009 §5.3 dice que la misma clave con la misma huella «recupera el resultado anterior **cuando corresponde**».
- El bloque 7 §5.2 y el bloque 8 §5.2 definen qué se devuelve en una repetición, pero no qué pasa después de una revocación.

**Qué comprueba el auditor, por separado**, en cada uno de los tres casos de revocación y para cada uno de los dos mecanismos:

1. Que no hay una segunda mutación ni una segunda auditoría.
2. Que se comprueba la autorización vigente antes de devolver el resultado anterior, y que el usuario revocado no recibe información protegida.
3. Que el registro de la operación original se conserva sin cambios: la revocación no elimina ni altera retroactivamente sus efectos.

Que no haya una segunda escritura no basta. Si un mecanismo devuelve el resultado anterior sin comprobar la autorización vigente, incumple la decisión 8 y es un hallazgo (§5.4). No se da por supuesto que ninguno de los dos mecanismos se comporte hoy como pide la decisión: lo demuestran las pruebas.

### 4.4 Dependencias, sin red (punto 15)

[PROPOSAL, decisión 6] Inspección local y limitada: versiones fijadas en `pnpm-lock.yaml`, configuración de instalación (scripts de instalación permitidos o no), dependencias directas y su uso, y los avisos de seguridad que ya estén disponibles en la copia local. **No equivale a una auditoría actualizada de vulnerabilidades** ni a consultar el registro de npm. No se ejecuta `pnpm audit`. El resultado se registra con esa limitación; la revisión con red queda para antes de producción.

## 5. Cómo se audita (opción C)

### 5.1 Mandato del auditor

Un documento escrito, que se redactará cuando se autorice el paso 3 de §10 (no en este diseño), con: alcance (§4), estados (§1.1), límites (§5.2), formato del informe (§6) y la regla de no aceptar ninguna conclusión del autor sin comprobarla.

### 5.2 Límites del auditor

- Sesión separada, **sin acceso a la conversación del autor**; recibe solo el mandato y el repositorio.
- Trabaja en una **copia aislada del commit de cierre** y en una rama propia (`audit/f1`). **Solo lectura sobre el código del producto:** añade pruebas propias, scripts de comprobación y el informe, y no modifica nada más.
- Ejecuta sus pruebas con el contenedor y las bases de prueba; para §4.1 y §4.2, consultas de solo lectura sobre una base nueva de prueba. No toca la base local de desarrollo, las instancias de PostgreSQL del equipo, los contenedores `deploy-*` ni servicios externos.
- No abre ni imprime archivos de secretos (`.env*` y similares). Puede conocer su existencia y nombre.
- No hace push, no crea remotos, no despliega, no envía código ni datos del proyecto a servicios externos, y no ejecuta `pnpm audit`.

Estos límites son compatibles con §4: todo lo que pide se hace con pruebas propias en bases de prueba y con lectura del catálogo y del código.

### 5.3 Tu revisión directa

[PROPOSAL] El auditor te prepara, con los comandos exactos:

1. La matriz de roles, privilegios, membresías y atributos de §4.1, contrastada con el catálogo real de PostgreSQL.
2. El inventario de rutas, para que elijas **tres** pruebas de manipulación de identificadores; luego las ejecuta.
3. La prueba concurrente de revocación durante una sesión activa (§4.3).
4. El SQL de las funciones de mayor riesgo: las que cambian miembros, comercios, soporte e inventario, y las de `access` que fijan el contexto.
5. Los hallazgos críticos o altos y la evidencia de sus correcciones.

### 5.4 Hallazgos y riesgos residuales

- Clasificación de ENT-007 §9: crítico, alto, medio o bajo, por severidad, impacto y coste; el coste nunca rebaja la severidad.
- **Bloquean el cierre de Fase 1:** los hallazgos críticos y altos nuevos, **y los que demuestren que una mitigación aprobada no funciona**, aunque el riesgo al que pertenece estuviera aceptado.
- **El riesgo 1 del bloque 4** (SQL arbitrario con `saas_app`) es residual alto, **aceptado para el MVP** con nueve condiciones. Esa aceptación no se reabre por sí sola: si las condiciones 2 a 8 siguen cumpliéndose, el riesgo se documenta como sigue aceptado, con la 9 abierta para producción. Pero **la aceptación no cubre una mitigación que no funcione**: si una condición falla, es un hallazgo que bloquea, no un riesgo ya aceptado.
- Las correcciones las hace el autor, en una rama, con una prueba que reproduzca el hallazgo y la regresión de D-KIT-034; el auditor comprueba la corrección.
- Medios: se aceptan solo con tu aprobación expresa, que ENT-007 §3.4 pide conjunta de responsable técnico y de producto (hoy ambos papeles son tuyos), con descripción, alcance, impacto, justificación, mitigación, responsable y condición de resolución. Bajos: se documentan.
- Los riesgos bloqueantes de D84 (seguridad, aislamiento, integridad, pérdida de datos) no se aceptan por la vía ordinaria.

## 6. Resultados

- `docs/evidence/F1-audit-AAAAMMDD-cierre.md`, con carpeta de registros: quién auditó y con qué independencia («auditoría separada»), qué se ejecutó y qué se omitió, cada punto de §4 con su estado (§1.1), hallazgos y su estado, y riesgos residuales.
- Las pruebas nuevas del auditor quedan en `audit/f1` y se integran solo con una autorización de integración.
- Actualización de [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md), STATUS, TASKS y WORKLOG.
- **Estado de Fase 1:** `VERIFIED` solo si se cumplen los criterios de §9 y lo apruebas expresamente (decisión 5). Si no, queda abierta con la lista de lo que falta.

## 7. O-001: bloquea el cierre

[DOC] ENT-009 dice «Base documental: Entregables 0.1–0.8 y decisiones D125–D154» y «Las decisiones D125–D154 complementan los entregables anteriores y quedan incorporadas a esta referencia», pero no las enumera. ENT-001 a ENT-008 enumeran hasta D124 (ENT-008 §4.3 termina en D124). [DOC] El [registro de fuentes](SOURCE_REGISTER.md) dice que los nueve ENT son copias de `Entregables-Saas.zip`; en el repositorio no hay otro documento ni registro con el texto de D125–D154.

**Fuente que falta:** el texto aprobado de las decisiones D125 a D154, es decir, la lista de decisiones del entregable 0.9 o el registro donde se aprobaron.

**Tratamiento:** O-001 sigue abierto y **bloquea `VERIFIED`**. No se reconstruyen esas decisiones por inferencia ni se declaran cubiertas por ENT-009 sin tener su texto. Se resuelve de una de dos formas: recuperar el texto y contrastarlo con lo construido en Fase 1, o una decisión formal tuya, registrada y trazable, que diga cómo se tratan.

**Contenido mínimo de la decisión formal.** Debe:

1. decir que el texto original de D125 a D154 no está disponible;
2. explicar qué intentos de recuperación se hicieron y por qué fallaron;
3. fijar cómo se trata la referencia de ENT-009 a esas decisiones;
4. evaluar el efecto en la Fase 1;
5. registrar el riesgo residual;
6. decir quién acepta ese riesgo y con qué alcance.

Esta vía cierra O-001 **administrativamente**. No puede afirmar que se verificó el contenido de D125 a D154. Hasta que se adopte una de las dos vías, O-001 bloquea `VERIFIED`.

## 8. Decisiones que necesito

| # | Decisión | Opciones | Recomendación |
|:-:|---|---|---|
| 1 | Independencia | A, B o C (§2) | **C**: sesión separada sin el contexto del autor, mandato escrito, copia aislada, solo lectura del producto, pruebas propias, tu revisión de la muestra de §5.3 y tu aprobación final. Se llama «auditoría separada». La condición 9 del riesgo 1 queda abierta para una auditoría externa antes de producción |
| 2 | Ejecutores de defectos | (a) portarlos a TypeScript en el repositorio; (b) incorporar los de Python y bash; (c) dejarlos fuera y presentar solo sus salidas | **(a)**, con la clasificación individual y los campos de §3.1, equivalencias demostradas con prueba y ejecución aislada; `pnpm defects` fuera de `pnpm check` |
| 3 | Alcance | El de §1 y §4, o ampliarlo o reducirlo | El de §1 y §4 |
| 4 | O-001 (D125–D154) | Recuperar el texto y contrastarlo, o decisión formal trazable sobre cómo tratarlas | Sigue pendiente hasta una de las dos (§7). No hay recomendación técnica |
| 5 | Criterio para declarar Fase 1 `VERIFIED` | Los de §9 | Los de §9, con los estados de §1.1 y tu aprobación expresa |
| 6 | Revisión de dependencias | Sin red (§4.4), o con `pnpm audit` | Sin red, declarando que no es una auditoría actualizada de vulnerabilidades |
| 7 | `pnpm test:db` sobre Linux | Mantener la omisión, o ejecutarlo con el socket de Docker montado | Mantener la omisión, declarada y no presentada como ejecución satisfactoria |
| 8 | Autorización vigente en la repetición de operaciones idempotentes (§4.3) | Aprobar la regla propuesta, o fijar otra | Aprobar la regla: **«La autorización vigente debe comprobarse antes de devolver el resultado de una operación idempotente previamente ejecutada. La clave de idempotencia no constituye una autorización ni permite eludir una revocación posterior.»** Se aplica a los dos mecanismos: `Idempotency-Key` del cliente [CODE: hoy se busca después de `require_role`] e identificador de operación del servidor [CODE: `earlier_result`, hoy se busca antes de `require_role`]. Separa tres cosas: (a) **efectos duplicados:** la repetición nunca produce una segunda mutación; (b) **acceso al resultado:** quien no tiene autorización vigente no obtiene el resultado anterior, porque la idempotencia evita repetir efectos pero no garantiza acceso perpetuo al resultado; (c) **registro original:** la operación original permanece registrada, y la revocación no elimina ni altera retroactivamente sus efectos. No se da por supuesto que los mecanismos ya la cumplan |

Las ocho están aprobadas (D-KIT-048), tal como se recomiendan. Ninguna cambia el stack, los ENT ni decisiones aprobadas. Aprobarlas no autoriza los pasos de §10: cada uno necesita su propia autorización.

## 9. Criterios de aceptación del bloque

Todos son obligatorios. Cada uno termina en `PASS`, `FAIL`, `NOT DEMONSTRATED` u `OUT OF SCOPE / DEFERRED` (§1.1); **Fase 1 solo puede declararse `VERIFIED` si todos están en `PASS`** y lo apruebas.

| ID | Criterio | Evidencia | Decisión |
|---|---|---|:-:|
| B9-01 | Cada condición de salida de Fase 1 está en `PASS` con evidencia ejecutada durante la auditoría | Informe, tabla por condición | 3, 5 |
| B9-02 | Tres pasadas de `pnpm test:db` sobre el commit de cierre, desde una copia limpia, sin fallos | Registros | — |
| B9-03 | `pnpm check` en Windows y en Linux limpio sobre el commit de cierre, sin fallos. La omisión de `pnpm test:db` sobre Linux queda registrada como omisión | Registros | 7 |
| B9-04 | Los ~270 defectos clasificados uno por uno (§3.1), sin ninguno omitido. Todos los aplicables y detectables, detectados con su evidencia. Las equivalencias, demostradas con prueba. Los aplicables no detectables, registrados uno por uno como hallazgo o limitación justificada y evaluados según §5.4; bloquean si muestran una mitigación ineficaz o son hallazgos críticos o altos. Ninguno se descarta por no ser detectable | Registro de `pnpm defects` y tabla de clasificación | 2 |
| B9-05 | Matriz de §4.1 y frontera de §4.2 derivadas del catálogo; coinciden con las listas cerradas, o la diferencia queda como hallazgo y se resuelve | Consultas y su salida | 3 |
| B9-06 | Pruebas nuevas del auditor de manipulación de identificadores en cada ruta, de contexto manipulado y de revocación concurrente (§4.3), con los tres casos y las dos variantes. Además, **evidencia separada** de la repetición idempotente después de una revocación (§4.3), con los tres casos y los dos mecanismos, de que: (1) se comprueba la autorización vigente antes de devolver un resultado anterior; (2) ambos mecanismos cumplen la decisión 8; (3) no hay mutaciones duplicadas; (4) no se divulga información protegida a un usuario revocado; (5) el registro original se conserva. Una prueba concurrente no la sustituye. Impedir la segunda mutación pero devolver un resultado protegido sin autorización no cumple B9-06. Si la evidencia no permite comprobar alguno de los cinco puntos, B9-06 no puede quedar en `PASS` | Pruebas en `audit/f1` y su resultado | 1, 3, 8 |
| B9-07 | Las nueve condiciones del riesgo 1: de la 2 a la 8 en `PASS`; la 9, abierta para producción (§2) | Informe | 1 |
| B9-08 | Ningún hallazgo crítico ni alto abierto, incluidos los que muestren una mitigación aprobada ineficaz (§5.4) | Informe y regresiones | — |
| B9-09 | O-001 resuelto por una de las dos vías de §7, registrada y trazable. La primera vía es el texto recuperado y contrastado. La segunda es la decisión formal, con sus seis elementos y sin afirmar que se verificó el contenido. Hasta entonces, O-001 bloquea `VERIFIED` | DECISION_LOG | 4 |
| B9-10 | Entorno reconstruido siguiendo solo la documentación | Registro paso a paso | — |
| B9-11 | Riesgos residuales de R01, R02, R04 y del riesgo 1 documentados, con tu decisión sobre su aceptación | Registro de riesgos | — |
| B9-12 | El auditor no abre ni imprime archivos de secretos (lo declara en el informe y lo dice su mandato); los registros y artefactos de la auditoría se inspeccionan antes de guardarlos, buscando secretos, tokens, credenciales y datos personales, con el resultado registrado; no contienen secretos ni datos personales innecesarios | Informe y registro de la inspección | — |
| B9-13 | Revisión de dependencias de §4.4 hecha, con su limitación declarada | Informe | 6 |

**Aislamiento en procesos asíncronos:** `OUT OF SCOPE / DEFERRED` (§1); no impide `VERIFIED` de Fase 1 y no se presenta como demostrado.

## 10. Orden de trabajo

Cada paso necesita su propia autorización; este diseño no autoriza ninguno.

1. Tus decisiones de §8.
2. Preparación (§3.1): clasificación de los defectos y ejecutor en el repositorio, según la decisión 2.
3. Corridas de cierre (§3.2) y paquete de auditoría: mandato (§5.1) y lista de comprobación (§4).
4. Sesión del auditor y auditoría.
5. Corrección de hallazgos, con regresión y verificación del auditor.
6. Tu revisión (§5.3), informe final y tu decisión sobre el estado de Fase 1, con O-001 resuelto.

## 11. Estimación

| Paso | Estimación inicial | Con margen de 2,6 a 3,8 |
|---|---:|---:|
| Clasificación y ejecutor de defectos | 3 a 6 h | 8 a 23 h |
| Corridas de cierre (tres pasadas de unos 8 min y unos 15 s por defecto) | 1,5 a 2 h | 4 a 8 h |
| Paquete de auditoría | 1 h | 3 a 4 h |
| Auditoría separada | 3 a 5 h | 8 a 19 h |
| **Total** | **8,5 a 14 h** | **23 a 54 h** |
| Corrección de hallazgos | Desconocido | — |

Horas de agente, orientativas, antes de corregir hallazgos y sin tu tiempo. No son un compromiso. [INFERENCE]

## 12. Riesgos de este bloque

- **Falsa independencia:** la auditoría separada puede compartir los puntos ciegos del autor. Se mitiga con otra sesión, pruebas nuevas en lugar de repetir las del autor y tu revisión de §5.3; no se elimina.
- **Evidencia citada en vez de ejecutada:** se mitiga con §1.1, la columna «Rehacer» de §4 y B9-01.
- **Condiciones cerradas por documentarse:** se impide con §1.1: explicar por qué algo no se probó no es `PASS`.
- **Alcance que crece:** los hallazgos se corrigen con el mecanismo mínimo; lo que no pertenece a Fase 1 se registra para su fase.
- **Ejecutores desactualizados:** un defecto con anclaje ausente no cuenta como detectado; se clasifica.
- **Aceptación usada como tapadera:** se impide con §5.4.

## 13. Historial

| Revisión | Fecha | Cambio |
|---|---|---|
| 1 | 2026-12-13 | Primera versión, autorizada por D-KIT-047 |
| 2 | 2026-12-13 | Corrección tras la revisión técnica del usuario: estados de resultado (§1.1); denominación «auditoría separada» y contenido mínimo de tu revisión (§2, §5.3); clasificación individual y campos de cada defecto (§3.1); limitación de Linux declarada (§3.2); catálogo, membresías, `PUBLIC` y privilegios por defecto (§4.1); frontera de los esquemas `app`, `auth`, `access` y `guard`, y `pgboss` inexistente (§4.2); revocación concurrente con barreras, dos variantes y un punto pendiente de precisión (§4.3); dependencias sin red (§4.4); riesgo residual aceptado frente a mitigación ineficaz (§5.4); O-001 con su fuente faltante (§7); B9-12 verificable y B9-13 nuevo (§9); total de la estimación (§11) |
| 3 | 2026-12-13 | Ajustes focalizados tras la revisión del usuario: aplicables no detectables, que se registran sin exigir su detección ni permitir que oculten fallos, y se evalúan según §5.4 (§3.1, B9-04); repetición idempotente después de una revocación como escenario separado de las pruebas concurrentes, con lo no determinado por lo aprobado pendiente de decisión (§4.3, B9-06); contenido mínimo de la decisión formal sobre O-001 (§7, B9-09); derivación de privilegios efectivos (§4.1) |
| 4 | 2026-12-13 | Decisión 8, nueva y pendiente de aprobación: autorización vigente antes de devolver el resultado de una operación idempotente repetida (§8). §4.3 la toma como regla de referencia, con comprobaciones separadas de duplicados, divulgación y registro original. B9-06 exige cinco puntos de evidencia y pasa a depender también de la decisión 8 (§9) |
| 4 | 2026-12-13 | Las ocho decisiones de §8, aprobadas por el usuario (D-KIT-048); el contenido no cambia |
