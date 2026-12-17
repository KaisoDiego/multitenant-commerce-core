# Diseño — Inventario y movimientos

- Estado: **revisión 3, `APPROVED`**: el usuario aprobó las catorce decisiones de §10 tal como se recomiendan (D-KIT-042). La implementación no está autorizada. Fase 1, bloque 8
- Fecha: 2026-12-13. Historial en §13
- Base aprobada: diseños de los bloques [4](F1-B4-DISENO-ROLES-RLS.md), [6](F1-B6-DISENO-PERMISOS-PLATAFORMA.md) y [7](F1-B7-DISENO-CATALOGO.md), con sus decisiones y elecciones (D-KIT-031, D-KIT-037, D-KIT-039); F1-B4-D14 (orden de bloqueos); D8 del bloque 4; procedimiento de migración de datos (§4.2 del bloque 4, decisión 12, demostrado con B4-23, B4-33, B4-34 y B4-35); regla de pruebas D-KIT-034 ([registro](../decisions/DECISION_LOG.md); texto en [QUALITY_AND_ACCEPTANCE.md](../governance/QUALITY_AND_ACCEPTANCE.md) §3.1); D-KIT-017 (la solicitud de compra es un pedido; el adelanto a Fase 2, en propuesta P-016)
- Fuentes: ENT-003 §8; ENT-005 §4.2 (`inventory`, `inventory_movements`, `stock_reservations`), §8, §11 (DB-04, DB-05, DB-10 a DB-12, DB-15, DB-20, DB-22, DB-23), §12 B y anexo B; ENT-006 D47, D58, D59, §4.3, §12.4 y API-09 a API-11; ENT-007 R04; ENT-009 §5
- PostgreSQL 18, documentación oficial consultada el 2026-12-13 (§3.0): [5.9 Row Security Policies](https://www.postgresql.org/docs/18/ddl-rowsecurity.html), [5.5 Constraints](https://www.postgresql.org/docs/18/ddl-constraints.html), [SET CONSTRAINTS](https://www.postgresql.org/docs/18/sql-set-constraints.html), [CREATE TRIGGER](https://www.postgresql.org/docs/18/sql-createtrigger.html), [37.1 Overview of Trigger Behavior](https://www.postgresql.org/docs/18/trigger-definition.html), [CREATE FUNCTION](https://www.postgresql.org/docs/18/sql-createfunction.html), [13.3 Explicit Locking](https://www.postgresql.org/docs/18/explicit-locking.html)

Etiquetas: **[CODE]** comprobado en el código actual; **[DOC]** establecido en las fuentes, en documentación propia o en la de PostgreSQL 18 (§3.0); **[TEST-RESULT]** resultado de una prueba ya ejecutada en este proyecto; **[INFERENCE]** deducido, sin probar; **[PROPOSAL]** solución nueva que espera aprobación (§10).

## 1. Alcance

| Incluido | No incluido |
|---|---|
| Un inventario por elemento vendible (producto directo o variante), creado con él (DB-04) | Reservas por pedido (`stock_reservations`) y sus operaciones: Fase 2. Decisión 1 |
| Dos modalidades: disponibilidad simple y existencias cuantificadas (ENT-003 §8.1; ENT-006 D59) | Validación de cantidades en carrito y confirmación: Fase 2 |
| Ajustes explícitos de existencias, con movimiento trazable (D58) | Mostrar cantidades al cliente según la configuración del comercio (D59): Fase 2, con el catálogo público |
| Cambio de modalidad y de disponibilidad simple, cada uno con su registro | Expiración de reservas y reconciliación avanzada (ENT-006, diferidos, punto 10) |
| Clave de idempotencia del cliente en los ajustes (D47) | Sucursales o varias ubicaciones (ENT-006, diferidos, punto 13) |
| Comprobación de reconciliación de solo lectura (DB-20; R04) | Corrección automática de diferencias; carga masiva; pantallas; despliegue; sistema genérico de eventos |
| Inventario de los elementos vendibles que ya existan, en la migración | Lectura de soporte o de plataforma sobre el inventario |

**Qué demuestra el bloque:** completa la condición de salida «Categorías, productos/variantes e inventario funcionan dentro de tenant» y la prueba del plan: «Ajustes concurrentes y reconciliación» frente al riesgo R04 (existencias inconsistentes).

**Qué no demuestra:** **R04 no queda cerrado en Fase 1.** La evidencia de cierre que pide ENT-007 («pruebas concurrentes de compra, cancelación, rechazo, liberación y consumo de reservas») necesita pedidos y reservas, y se ejecutará en Fase 2 (decisión 1). El bloque 8 solo cubre la parte de R04 que no depende de ellos: ajustes, recuentos, invariantes de cantidades, movimientos y reconciliación. [DOC]

## 2. Idea central

Se mantiene el patrón aprobado de los bloques 6 y 7:

1. **`saas_app` solo lee.** Toda escritura pasa por funciones de `guard`, que comprueban al actor, bloquean, validan, cambian, registran el movimiento o el cambio de disponibilidad y auditan en una transacción. [CODE para el patrón]
2. **PostgreSQL impide por sí solo lo que no debe existir,** con la división de §3.2.3 entre restricciones declarativas, disparadores y `guard`: cantidades negativas o fuera de rango, reservado distinto de 0 en Fase 1, cantidades en un inventario simple, más decimales que el elemento admite (DB-05), inventario de otro comercio o de un producto con variantes, cero o dos inventarios para un elemento (DB-04), inventarios reasignados o borrados, **un cambio de existencias, modalidad o disponibilidad sin su registro**, y registros modificados, borrados o incoherentes con el inventario (DB-12). [PROPOSAL]
3. **Los ajustes de suma o resta no necesitan versión; el recuento sí.** Sumar 5 y restar 2 dan el mismo resultado en cualquier orden, así que dos empleados que reciben mercadería a la vez no se anulan. Un recuento fija un valor absoluto y sí pisaría un ajuste ajeno: exige la versión leída. [PROPOSAL, decisión 5]
4. **Un ajuste repetido por el cliente no se aplica dos veces:** clave de idempotencia obligatoria (D47 cita «ajustes de inventario»). [PROPOSAL, decisión 6]

### 2.1 Roles y qué demuestra cada prueba

Igual que en el bloque 7 (§2.1 de su diseño): `saas_app` prueba RLS; `saas_guard` directo prueba que solo las restricciones y los disparadores detienen una escritura indebida; `saas_owner` prueba `FORCE`; un rol de sonda, en una transacción revertida, prueba que un disparador detiene a quien sí tiene permiso. **No se afirma protección frente a un superusuario ni frente al dueño de las tablas con una migración.** [DOC, diseños de los bloques 4 y 7]

## 3. Modelo

### 3.0 Comportamiento de PostgreSQL 18 en que se apoya el diseño

Citas de la documentación oficial (enlaces en la cabecera). Lo que la documentación **no** dice se marca, y se prueba antes de apoyarse en ello. **Ninguna fila marcada [INFERENCE] se presenta como garantía de PostgreSQL:** su criterio de aceptación la demuestra o la refuta.

| # | Garantía | Fuente | Estado |
|:-:|---|---|---|
| P1 | «Referential integrity checks, such as unique or primary key constraints and foreign key references, always bypass row security» | 5.9 | [DOC]. **Con una excepción ya medida en este proyecto:** la validación inicial de `ALTER TABLE ... ADD FOREIGN KEY` sí quedó sujeta a `FORCE` y aceptó una fila inválida [TEST-RESULT, B4-23]. Por eso P1 no se da por cierta en caminos que el proyecto no haya probado; B8-05 prueba el lado que hace referencia |
| P2 | El dueño de la tabla queda sujeto a RLS con `FORCE ROW LEVEL SECURITY`; superusuarios y roles con `BYPASSRLS` nunca | 5.9 | [DOC] |
| P3 | Las acciones referenciales (`ON UPDATE CASCADE`) «are performed via ordinary SQL `UPDATE` or `DELETE` commands on the referencing table», disparan los disparadores de esa tabla y «are never deferred» | 37.1; CREATE TRIGGER | [DOC]. **No dice con qué rol se ejecutan ni si RLS o `FORCE` les afectan** |
| P4 | `NO ACTION` comprueba la foránea con el estado posterior al cambio y **puede diferirse**; `RESTRICT` no | 5.5.5 | [DOC] |
| P5 | Solo `UNIQUE`, `PRIMARY KEY`, `REFERENCES` y `EXCLUDE` pueden diferirse. «`NOT NULL` and `CHECK` constraints are always checked immediately when a row is inserted or modified» | SET CONSTRAINTS | [DOC] |
| P6 | Al pasar una restricción de `DEFERRED` a `IMMEDIATE`, «any outstanding data modifications that would have been checked at the end of the transaction are instead checked during the execution of the `SET CONSTRAINTS` command»; si falla, falla el comando. El modo vale solo para la transacción en curso | SET CONSTRAINTS | [DOC] |
| P7 | Un disparador de restricción es `AFTER ... FOR EACH ROW`; puede ejecutarse al final de la instrucción o, diferido, al final de la transacción; su nombre sirve en `SET CONSTRAINTS`. **Su condición `WHEN` se evalúa en el momento del cambio, no al ejecutarse**: si es falsa, el disparador no se encola | CREATE TRIGGER | [DOC] |
| P8 | «The trigger will always run as the role that queued the trigger event, unless the trigger function is marked as `SECURITY DEFINER`, in which case it will run as the function owner» | 37.1 | [DOC]. Vale también para los diferidos, porque habla del rol que encoló el evento. Que las políticas RLS evaluadas sean las de ese rol es [INFERENCE], probado en B8-06 |
| P9 | `SECURITY DEFINER` ejecuta con los privilegios del dueño; debe fijarse `search_path` sin esquemas que otros puedan escribir, con `pg_temp` al final | CREATE FUNCTION | [DOC] |
| P10 | Una `UPDATE` «that modifies the values» de columnas con un índice único utilizable por una foránea toma `FOR UPDATE` sobre la fila; cualquier otra `UPDATE`, `FOR NO KEY UPDATE`. `FOR KEY SHARE` solo choca con `FOR UPDATE` | 13.3.2 | [DOC]. Que asignar el mismo valor no cuente como modificación es [INFERENCE] de esa redacción |
| P11 | PostgreSQL detecta los bloqueos mutuos y aborta una de las transacciones; también pueden producirse con bloqueos de fila implícitos. La defensa es tomar los bloqueos en un orden constante | 13.3.4 | [DOC] |
| P12 | Las comprobaciones de foránea toman `FOR KEY SHARE` sobre la fila referenciada | — | **No lo dice la página consultada.** [INFERENCE] del comportamiento conocido de PostgreSQL; el diseño del bloque 7 lo daba por documentado. Se observa en B8-19 con `pg_locks` |
| P13 | Qué tupla ve un disparador `AFTER` diferido si la fila cambia otra vez antes de confirmar | — | **No lo dice la documentación consultada.** [INFERENCE]: recibe la versión de la fila del momento del evento. B8-31 lo prueba con dos cambios en una transacción |

### 3.1 `app.inventory`

`tenant_id` primera columna de la clave primaria, `ENABLE` y `FORCE ROW LEVEL SECURITY`, política `tenant_isolation` de solo lectura para `saas_app` y `guard_access` (`USING (true) WITH CHECK (true)`) para `saas_guard`, como en el bloque 7. [PROPOSAL; CODE para el patrón]

| Columna o restricción | Regla |
|---|---|
| `tenant_id`, `id` | Clave primaria compuesta |
| `product_id`, `product_mode` | Ambos presentes o ambos nulos. `CHECK (product_mode = 'direct')`. Foránea `(tenant_id, product_id, product_mode)` → `products (tenant_id, id, sale_mode)`: solo un producto **directo** del mismo comercio |
| `variant_id` | Opcional. Foránea `(tenant_id, variant_id)` → `product_variants (tenant_id, id)` |
| Exactamente un elemento | Mismo `CHECK` que `catalog_skus` (bloque 7, §3.3): o producto y modalidad, o variante, nunca ambos ni ninguno |
| Un inventario por elemento | `UNIQUE (tenant_id, product_id)` y `UNIQUE (tenant_id, variant_id)` |
| `quantity_scale` | `smallint NOT NULL`. Copia de la escala del elemento, comprobada por foránea (§3.3) |
| `tracking_mode` | `simple` o `quantified` |
| `is_available` | Obligatorio en `simple`; nulo en `quantified` |
| `quantity_on_hand` | `numeric(12,3)`. Obligatorio en `quantified`, nulo en `simple`. `≥ 0` |
| `quantity_reserved` | `numeric(12,3)`. Obligatorio en `quantified`, nulo en `simple`. `0 ≤ reservado ≤ existente` (DB-10) |
| Sin reservas en Fase 1 | `CHECK (quantity_reserved IS NULL OR quantity_reserved = 0)`, con nombre propio, que Fase 2 retirará por migración al crear las reservas (decisión 1) |
| Decimales | `CHECK (quantity_on_hand = trunc(quantity_on_hand, quantity_scale))`, igual para `quantity_reserved` |
| `version` | `integer NOT NULL`, 1 al crear. Sube en 1 con cada cambio de modalidad, disponibilidad o cantidades, y solo entonces (§3.2.2) |
| `created_at`, `updated_at` | Como en el catálogo |

- **Disponible = existente − reservado** (ENT-005 §8; ENT-009 §5.1). No se guarda: se calcula al leer. En `simple`, disponible es `is_available`. [DOC]
- **El inventario simple no lleva cantidades ficticias:** un `CHECK` exige cantidades nulas en `simple` y `is_available` nulo en `quantified`. [DOC, ENT-005 §4.2]
- **Producto con variantes:** no tiene inventario propio; lo tiene cada variante. La foránea con `product_mode = 'direct'` lo impone. [DOC, ENT-005 §4.2]
- **Elemento inactivo:** conserva su inventario y se puede ajustar; las existencias físicas no dependen del estado comercial. [INFERENCE]
- **Rango:** `numeric(12,3)` limita los valores a menos de 10⁹ en valor absoluto, con 3 decimales como máximo; los `CHECK` añaden el mínimo 0. [DOC, tipo `numeric`]
- **Permisos por columna, borrado y reasignación:** §3.4.

### 3.2 Registros de cambios: movimientos y disponibilidad

Cada versión del inventario a partir de la 2 queda explicada por **exactamente un registro**, en una de dos tablas con responsabilidades separadas: [PROPOSAL, decisión 12]

| Tabla | Qué registra | Tipos |
|---|---|---|
| `app.inventory_movements` | Cantidades físicas y transiciones del seguimiento cuantificado (ENT-005 §4.2) | `adjustment`, `count` (físicos); `tracking_started`, `tracking_stopped` (inicio y fin del seguimiento) |
| `app.inventory_availability_changes` (§3.2.4) | Cambios de disponibilidad de un inventario simple, que no son movimientos físicos | Uno solo |

No hay una tabla genérica de eventos: cada tabla tiene sus columnas y sus restricciones propias.

**`app.inventory_movements`.** Mismos principios de RLS y políticas. **Solo inserción:** `saas_guard` recibe `SELECT` e `INSERT`; nadie recibe `UPDATE`, `DELETE` ni `TRUNCATE`, y dos disparadores `app.reject_record_change()` (`BEFORE UPDATE OR DELETE` por fila y `BEFORE UPDATE OR DELETE OR TRUNCATE` por instrucción) rechazan cualquier cambio, como `app.reject_audit_change` en la auditoría. [PROPOSAL; CODE para el precedente, `0004_members_audit.sql`]

| Columna | Regla |
|---|---|
| `tenant_id`, `id` | Clave primaria compuesta |
| `inventory_id` | Foránea `(tenant_id, inventory_id)` → `inventory`, `NO ACTION` |
| `inventory_version` | Versión del inventario **después** del cambio. `≥ 2` (la 1 es el alta, que no lleva registro). `UNIQUE (tenant_id, inventory_id, inventory_version)` |
| `kind` | `adjustment`, `count`, `tracking_started`, `tracking_stopped`. Fase 2 añadirá el consumo de reservas por migración |
| `quantity_before`, `difference`, `quantity_after` | `numeric(12,3)`. Por tipo, en §3.2.1 |
| `available_after` | `boolean`. Solo en `tracking_stopped`: disponibilidad con la que el inventario vuelve a simple |
| `reason` | Lista cerrada en `adjustment`: `restock` (reposición), `shrinkage` (merma o pérdida), `return` (devolución), `correction`, `other`. **Sin texto libre** (decisión 7) |
| `origin_type`, `origin_id` | En Fase 1, `CHECK (origin_type = 'manual' AND origin_id IS NULL)`. Fase 2 lo amplía por migración para el pedido |
| `actor_type`, `actor_id` | En Fase 1, `CHECK (actor_type = 'member')` y `actor_id NOT NULL` |
| `client_key` | `CHECK (client_key ~ '^[A-Za-z0-9_-]{8,128}$')`. `UNIQUE (tenant_id, actor_id, client_key)` (§5.2) |
| `request_hash` | `bytea`, `CHECK (octet_length(request_hash) = 32)` |
| `operation_id`, `request_id`, `created_at` | `NOT NULL`, como en la auditoría |

#### 3.2.1 Forma de cada tipo de movimiento (restricciones declarativas)

Un solo `CHECK` por tipo, con nombre, sobre la fila. Todo lo de esta tabla lo impone PostgreSQL ante cualquier escritura, también directa de `saas_guard`. [PROPOSAL; DOC para P5: los `CHECK` se comprueban siempre al escribir la fila]

| Columna | `adjustment` | `count` | `tracking_started` | `tracking_stopped` |
|---|---|---|---|---|
| `quantity_before` | `≥ 0` | `≥ 0` | Nulo | `≥ 0` |
| `difference` | `≠ 0` | Cualquiera, también 0 | Nulo | Nulo |
| `quantity_after` | `≥ 0` y `= before + difference` | `≥ 0` y `= before + difference` | `≥ 0` | Nulo |
| `available_after` | Nulo | Nulo | Nulo | Obligatorio |
| `reason` | Obligatorio, de la lista | Nulo | Nulo | Nulo |
| `client_key`, `request_hash` | Obligatorios | Obligatorios | Nulos | Nulos |

**Lo que estos `CHECK` no garantizan, porque solo ven la fila:** que `quantity_before` sea lo que había, que el tipo corresponda a la modalidad previa, que los decimales sean los del elemento y que exista un registro para cada cambio. Eso es §3.2.2.

#### 3.2.2 Trazabilidad obligatoria (disparadores)

Objetivo: **ninguna escritura, tampoco una directa de `saas_guard`, puede cambiar modalidad, disponibilidad o cantidades de un inventario sin un registro coherente en la misma transacción.** [PROPOSAL, decisión 13]

| Disparador | Momento | Qué exige | Lee otras tablas |
|---|---|---|---|
| D1 `app.inventory_insert_rules()` | `BEFORE INSERT`, por fila, inmediato | Se nace `simple`, versión 1 y cantidades nulas. Un inventario cuantificado solo se alcanza con un cambio de versión, que exige registro | No |
| D2 `app.inventory_update_rules()` | `BEFORE UPDATE`, por fila, inmediato | (a) No cambian `tenant_id`, `id`, `product_id`, `product_mode`, `variant_id` ni `created_at` (§3.4), ni, con la opción C de §3.3, `quantity_scale`. (b) Si cambia `tracking_mode`, `is_available`, `quantity_on_hand` o `quantity_reserved`, `NEW.version = OLD.version + 1`. (c) Si cambia `version`, debe ser `OLD.version + 1` | No |
| D3 `app.require_inventory_record()` | Disparador de restricción `AFTER UPDATE ... DEFERRABLE INITIALLY DEFERRED`, `WHEN (OLD.version IS DISTINCT FROM NEW.version)` | Al confirmar, existe **un** registro de `NEW.version` en la tabla que corresponde a la transición, ninguno en la otra, y es coherente con `OLD` y `NEW` (tabla siguiente) | Sí: ambas tablas de registros |
| D4 `app.require_record_applied()` | Disparador de restricción `AFTER INSERT ... DEFERRABLE INITIALLY DEFERRED`, en **ambas** tablas de registros | Al confirmar: bloquea la fila del inventario con `FOR NO KEY UPDATE`; comprueba que su versión actual es al menos la del registro y que la otra tabla no tiene un registro de la misma versión | Sí: `inventory` y la otra tabla |

**Coherencia que comprueba D3**, con el registro `R` de la versión nueva:

| `OLD.tracking_mode` → `NEW.tracking_mode` | Registro admitido | Igualdades exigidas |
|---|---|---|
| `quantified` → `quantified` | Movimiento `adjustment` o `count` | `R.quantity_before = OLD.quantity_on_hand`; `R.quantity_after = NEW.quantity_on_hand` |
| `simple` → `quantified` | Movimiento `tracking_started` | `R.quantity_after = NEW.quantity_on_hand` |
| `quantified` → `simple` | Movimiento `tracking_stopped` | `R.quantity_before = OLD.quantity_on_hand`; `R.available_after = NEW.is_available` |
| `simple` → `simple` | Cambio de disponibilidad (§3.2.4) | `R.available_before = OLD.is_available`; `R.available_after = NEW.is_available` |

**Por qué basta con esto, por inducción** [INFERENCE, a probar en B8-31]: la versión 1 es el alta simple (D1); toda versión posterior sube de una en una (D2) y tiene exactamente un registro (D3, D4 y los índices únicos de cada tabla); y no hay registros sin cambio (D4, y `inventory_version ≥ 2` impide uno para el alta). Entonces los registros de un inventario, tomados de las dos tablas, forman una cadena continua 2, 3, …, versión actual, cada eslabón coherente con el estado anterior y el siguiente.

**Por qué D4 bloquea la fila del inventario:** la unicidad de una versión entre dos tablas no se puede declarar. Sin bloqueo, dos transacciones podrían insertar a la vez registros de la misma versión, uno en cada tabla, y ninguna vería el de la otra al confirmar. Con el bloqueo se ejecutan de una en una, y la segunda, en `READ COMMITTED`, ve lo que confirmó la primera. En el camino de `guard` la fila ya está bloqueada por la misma transacción (4e) y no hay espera. [INFERENCE, a probar en B8-31 con dos conexiones; el bloqueo exige que el rol tenga `UPDATE` sobre alguna columna, que `saas_guard` tiene: INFERENCE de las reglas de `SELECT ... FOR NO KEY UPDATE`, no incluidas en las páginas consultadas]

**Decimales de los movimientos:** `quantity_after` es igual a `NEW.quantity_on_hand` y `quantity_before` a `OLD.quantity_on_hand`, y ambos cumplían el `CHECK` de decimales del inventario al escribirse. Lo garantiza la igualdad de D3, **no** un `CHECK` del movimiento. Con la opción C de §3.3 la escala no cambia, así que todos los movimientos de un inventario usan la misma; con la A, cada uno usa la vigente al escribirse. [PROPOSAL]

**Seguridad de los disparadores** (la parte que no puede depender de variables de sesión):

- Son funciones `SECURITY INVOKER` del esquema `app`, propiedad de `saas_owner`, con `SET search_path = pg_catalog, pg_temp` y nombres calificados, como `app.reject_sale_mode_change` del bloque 7. **No llaman a `app.current_tenant()`, `current_setting` ni `set_config`.** [PROPOSAL; DOC para P9]
- Por P8, D3 y D4 se ejecutan con el rol que encoló el evento. Si fue `saas_guard` (las funciones de `guard` y las escrituras directas con ese rol), las políticas que aplican son `guard_access`, `USING (true)`, que no dependen del contexto: ven el inventario y los registros de todos los comercios. [DOC para P8; CODE para `guard_access` en `0006_catalog.sql`; INFERENCE para la evaluación de políticas, probada en B8-06]
- Si el evento lo encoló otro rol, el resultado **falla cerrado**: `saas_owner`, con `FORCE` y sin política, no ve el registro y la confirmación falla [DOC, P2]; un rol de sonda que no vea la fila tampoco. `saas_app` no puede escribir. Un superusuario ve todo.
- **Por qué no `SECURITY DEFINER`:** propiedad de `saas_owner`, no vería nada por `FORCE`; en el esquema `guard`, `db:install guard` retira y vuelve a crear todas las funciones de `guard` [CODE, cabecera de `guard-functions.sql`], lo que chocaría con disparadores que dependen de ellas; y la revisión de funciones da por no revisada toda función `SECURITY DEFINER` fuera de `access` y `guard` [CODE, `db/src/reviewed-functions.ts`].
- **Límites:** un superusuario o el dueño con una migración pueden desactivar disparadores; la lista cerrada del catálogo (B8-01) detecta un disparador ausente o desactivado, y la reconciliación (§5.5) detecta los datos que hubieran quedado incoherentes.

**Errores en la confirmación:** una violación detectada por D3 o D4 aparece al confirmar, fuera del bloque `EXCEPTION` de la función. Las funciones de `guard` escriben siempre inventario y registro juntos, así que solo un error de `guard` o una escritura directa llegarían a ese punto. Para que un error así no se confunda con uno interno, las funciones de `guard` que cambian el inventario ejecutan `SET CONSTRAINTS app.require_inventory_record, app.require_record_applied IMMEDIATE` antes de auditar, lo que adelanta la comprobación dentro de la función (P6). [PROPOSAL]

#### 3.2.3 Quién garantiza qué

| Garantía | Restricción declarativa | Disparador | `guard` |
|---|---|---|---|
| Comercio de inventario y registros | Foráneas compuestas | — | — |
| Forma de cada tipo, aritmética, no negativos, rango | `CHECK` (§3.2.1 y §3.2.4) | — | Traduce a GD010 o GD017 |
| Una sola fila por versión dentro de cada tabla, y por clave | Índices únicos | — | Busca la clave antes (§5.2) |
| Una sola fila por versión entre las dos tablas | — | D3 y D4 (con bloqueo) | — |
| Registro por cada cambio, coherente con el estado previo y el nuevo | — | D1 a D4 | Escribe ambos |
| Decimales de los valores del movimiento | `CHECK` del inventario; foránea de escala (§3.3) | Igualdad de D3 | — |
| Inalterabilidad de ambas tablas | Sin permisos | `reject_record_change` | — |
| Que `actor_id` sea quien llama, que `request_hash` corresponda al contenido y que el motivo sea cierto | — | — | **Solo `guard`.** PostgreSQL no puede comprobarlo |

#### 3.2.4 `app.inventory_availability_changes`

Registro acotado de la disponibilidad de un inventario simple. Mismos principios que los movimientos: `tenant_id` primero en la clave primaria, `ENABLE` y `FORCE`, `tenant_isolation` de solo lectura para `saas_app`, `guard_access` para `saas_guard`, solo inserción y `app.reject_record_change()` por fila y por instrucción. [PROPOSAL, decisión 12]

| Columna o restricción | Regla |
|---|---|
| `tenant_id`, `id` | Clave primaria compuesta |
| `inventory_id` | Foránea `(tenant_id, inventory_id)` → `inventory`, `NO ACTION` |
| `inventory_version` | `≥ 2`. `UNIQUE (tenant_id, inventory_id, inventory_version)` |
| `available_before`, `available_after` | `boolean NOT NULL`, `CHECK (available_before <> available_after)`: el mismo valor no se registra |
| `actor_type`, `actor_id` | `CHECK (actor_type = 'member')`, `actor_id NOT NULL` |
| `operation_id`, `request_id`, `created_at` | `NOT NULL` |

- Sin cantidades, motivo ni clave de idempotencia: la operación lleva versión (`If-Match`), y un reintento con la versión consumida recibe `409` sin escribir (§5.2).
- Sin responsabilidades duplicadas: los movimientos no tienen un tipo de disponibilidad, y esta tabla no registra cantidades ni modalidades. La única disponibilidad que queda en movimientos es `available_after` de `tracking_stopped`, porque es parte de esa transición.
- Lectura: `saas_app` la lee con RLS; F1 no añade ruta de lista (§7). Cada cambio también queda en la auditoría (§6).

### 3.3 Decimales según el elemento (DB-05) y compatibilidad con el bloque 7

Un `CHECK` solo ve su fila. Como en el precio del bloque 7, el inventario copia `quantity_scale` y una foránea asegura que sea la del elemento. **Toda opción con esa foránea toca lo aprobado del bloque 7**, porque necesita `UNIQUE (tenant_id, id, quantity_scale)` en `products` y `product_variants`, y con eso la escala pasa a ser columna de clave (P10). [PROPOSAL, decisiones 4 y 14]

**Qué hace hoy el bloque 7** [CODE, `guard-functions.sql`]:

- `update_product` y `update_variant` bloquean la fila con `SELECT ... FOR NO KEY UPDATE` (posición 4b o 4c) y después ejecutan una `UPDATE` que **asigna siempre** `quantity_scale`, cambie o no.
- `reference_product` toma `FOR KEY SHARE` sobre el producto al crear o cambiar variantes.
- `saas_guard` tiene `UPDATE (quantity_scale)` en ambas tablas [CODE, `0006_catalog.sql`].
- El diseño aprobado (§5.1 del bloque 7) afirma que las funciones «nunca usan `FOR UPDATE` y nunca cambian columnas de clave (`tenant_id`, `id`, `sale_mode`)».

**Común a las opciones viables:**

1. `UNIQUE (tenant_id, id, quantity_scale)` en `products` y `product_variants`.
2. Foráneas `inventory (tenant_id, product_id, quantity_scale)` → `products` e `inventory (tenant_id, variant_id, quantity_scale)` → `product_variants`, `MATCH SIMPLE`: la del elemento que no corresponde queda nula y no se comprueba; el `CHECK` de un solo elemento asegura que la que corresponde se comprueba entera (bloque 7, §3.3). [DOC]
3. El `CHECK` de decimales del §3.1 usa `quantity_scale`, y se comprueba siempre al escribir (P5).

**Opción C, recomendada: escala fija desde que se crea el elemento.**

| Barrera | Qué detiene | Tipo |
|---|---|---|
| 1. Se retira a `saas_guard` `UPDATE (quantity_scale)` en `products` y `product_variants`, y no se le concede en `inventory` | Cualquier `UPDATE ... SET quantity_scale`, aunque el valor sea el mismo | Permisos |
| 2. Disparador `app.reject_scale_change()`, `BEFORE UPDATE ... WHEN (OLD.quantity_scale IS DISTINCT FROM NEW.quantity_scale)`, en `products` y `product_variants`, que lanza GD007; y la regla (a) de D2 en `inventory` | Un rol que tuviera el permiso | Disparador, mismo patrón aprobado que `reject_sale_mode_change` (bloque 7, §3.2) |
| 3. `update_product` y `update_variant` comparan la escala recibida con la guardada: si difiere, GD007 / `409 transition_not_allowed`; y quitan `quantity_scale` de su `UPDATE` | El intento por la API, con un error claro | `guard` |
| 4. Foránea en el lado que hace referencia, al crear el inventario | Un inventario con una escala distinta de la de su elemento | Declarativa; si la comprobación no viera el elemento por RLS, fallaría cerrada (error), nunca abierta |

- **Concurrencia:** la escala nunca cambia, así que ninguna `UPDATE` cambia una columna de clave y **los modos de bloqueo del bloque 7 no cambian**: `FOR NO KEY UPDATE` sigue bastando (P10).
- **Integridad referencial:** solo se apoya en la comprobación del lado que hace referencia, al insertar el inventario. Un fallo de visibilidad ahí produce un error, no una fila inválida. La comprobación del lado referenciado (al cambiar la escala del elemento) nunca llega a ejecutarse con datos, porque la escala no cambia.
- **RLS:** no depende de ningún comportamiento no documentado. B8-05 comprueba igualmente P1 en el lado que hace referencia.
- **Coste:** **quita una capacidad del bloque 7.** Su §5 y §8 permiten cambiar la escala con `PATCH`. Con C, para cambiarla, el comercio crea otro elemento y desactiva el anterior, como con la modalidad de venta. Cambia permisos de `0006`, dos funciones del bloque 7 y las pruebas que cambian la escala. Es la decisión 14.

**Opción A: foráneas `NO ACTION DEFERRABLE INITIALLY IMMEDIATE`, y `guard` actualiza ambas escalas.**

| Paso en `update_product` o `update_variant`, solo si cambia la escala | Fundamento |
|---|---|
| 1. `SET CONSTRAINTS` de la foránea del inventario `DEFERRED` | P4 |
| 2. `UPDATE` de la escala del elemento: **toma `FOR UPDATE`** sobre su fila (P10) | — |
| 3. `UPDATE` de `inventory.quantity_scale`; el `CHECK` de decimales falla en el acto si las existencias no caben | P5 |
| 4. `SET CONSTRAINTS ... IMMEDIATE`: la foránea se comprueba dentro del bloque `EXCEPTION`, que traduce a GD010 | P6 |

- **Concurrencia:** contradice la afirmación aprobada del bloque 7 sobre `FOR UPDATE`. El orden no cambia. En Fase 1, quien toma `FOR KEY SHARE` sobre productos (foráneas de variantes, SKU e inventario; `reference_product`) lo hace dentro de funciones de `guard` que ya pasaron por el bloqueo 2, así que la elevación a `FOR UPDATE` no debería esperar [INFERENCE, B8-19]. En Fase 2, los ítems de pedido tomarán `FOR KEY SHARE` sobre productos y la elevación podría formar un ciclo si no respetan el mismo orden (§12).
- **Integridad referencial y RLS:** ante una escritura directa de `saas_guard` que cambie solo la escala del elemento, la protección depende de la **comprobación `NO ACTION` del lado referenciado**, que debe ver las filas de `inventory` con `FORCE`. P1 dice que sí; B4-23 demostró que otro camino referencial no lo hizo. Si no las viera, **fallaría abierto**: escala del elemento cambiada, inventario desalineado y sin error. Solo la reconciliación lo detectaría.
- **Coste:** mantiene la capacidad del bloque 7, pero exige enmendar su protocolo de bloqueos (decisión 14) y depende de B8-05 para la protección ante escrituras directas.

**Opción B, descartada: `ON UPDATE CASCADE`.** La propagación es una `UPDATE` corriente sobre `inventory` (P3), pero **la documentación no dice con qué rol se ejecuta ni si RLS o `FORCE` le afectan**. Si le afectaran, actualizaría cero filas sin error (falla abierto) y dispararía D2 con un rol desconocido. Tiene además el mismo `FOR UPDATE` que A.

**Opción descartada sin foránea: validar con disparadores que lean la escala del elemento.** No convierte la escala en clave, pero el disparador del inventario tendría que leer el producto y el del producto, el inventario, con bloqueos en sentidos opuestos (4e → 4b y 4b → 4e), lo que **sí contradice el orden de F1-B4-D14**. No se propone.

**Conclusión:** no hay una opción que conserve a la vez la capacidad de cambiar la escala, el protocolo de bloqueos del bloque 7 y una protección ante escrituras directas que no dependa de un comportamiento sin demostrar. **C** conserva el protocolo y no depende de nada sin demostrar, a costa de una capacidad. **A** conserva la capacidad, a costa del protocolo y de B8-05. Recomiendo C porque las garantías que el diseño atribuye a PostgreSQL quedan todas documentadas o fallan cerradas. **Ninguna de las dos está aprobada, y cualquiera exige la decisión 14.**

### 3.4 Todo elemento vendible tiene exactamente un inventario (DB-04)

| Vía para romper DB-04 | Qué la cierra | Tipo |
|---|---|---|
| Crear un elemento sin inventario | Disparador de restricción `app.require_inventory()`, `AFTER INSERT ... DEFERRABLE INITIALLY DEFERRED`, en `products` con `WHEN (NEW.sale_mode = 'direct')` y en `product_variants`: al confirmar, el elemento tiene inventario | Disparador |
| Crear un segundo inventario | `UNIQUE (tenant_id, product_id)` y `UNIQUE (tenant_id, variant_id)` | Declarativa |
| Inventario de un producto con variantes, de otro comercio, o con dos elementos | Foránea con `product_mode = 'direct'`; foráneas compuestas; `CHECK` de un elemento | Declarativa |
| Desvincular o reasignar un inventario | Ningún rol recibe `UPDATE` de `tenant_id`, `id`, `product_id`, `product_mode` ni `variant_id`; y D2 lo rechaza también para un rol que tuviera el permiso | Permisos y disparador |
| Borrar un inventario | Nadie recibe `DELETE` ni `TRUNCATE`; `app.reject_inventory_removal()`, `BEFORE DELETE` por fila y `BEFORE TRUNCATE` por instrucción, lo rechaza también para un rol que tuviera el permiso | Permisos y disparador |
| Borrar el elemento o cambiar su modalidad o su producto | Sin `DELETE` en el catálogo (D34); `sale_mode` inmutable; `product_variants.product_id` sin permiso de `UPDATE` | Ya existente [CODE, `0006_catalog.sql`] |

[PROPOSAL, decisión 3]

**`app.require_inventory()`** sigue las reglas de seguridad de §3.2.2: `SECURITY INVOKER`, propiedad de `saas_owner`, `search_path` fijo, sin variables de sesión. Se ejecuta con el rol que insertó el elemento (P8): `saas_guard`, que ve el inventario por `guard_access`. Si lo insertara otro rol que no ve el inventario, falla cerrado. Su `WHEN` se evalúa al insertar (P7), así que un producto con variantes no se encola. [DOC; INFERENCE para la visibilidad bajo RLS, a probar en B8-06]

**Permisos de `saas_guard`**, por columna, con la opción C de §3.3:

| Tabla | `SELECT` | `INSERT` | `UPDATE` | `DELETE`, `TRUNCATE` |
|---|---|---|---|---|
| `inventory` | Todas | `tenant_id`, `id`, `product_id`, `product_mode`, `variant_id`, `quantity_scale`, `is_available`. El resto toma su valor por defecto, y D1 exige `simple`, versión 1 y cantidades nulas | `tracking_mode`, `is_available`, `quantity_on_hand`, `quantity_reserved`, `version`, `updated_at` | No |
| `inventory_movements` | Todas | Todas salvo `created_at` | Ninguna | No |
| `inventory_availability_changes` | Todas | Todas salvo `created_at` | Ninguna | No |
| `products`, `product_variants` | Sin cambios | Sin cambios | Las del bloque 7 **menos `quantity_scale`** (decisión 14, opción C) | Sin cambios |

Con la opción A, `inventory` añadiría `UPDATE (quantity_scale)` y `products` y `product_variants` lo conservarían; D2 dejaría de rechazar el cambio de escala en el inventario.

`saas_app`: solo `SELECT` en las tres tablas nuevas, con `tenant_isolation`. `saas_owner`, `saas_support`, `saas_platform`, `saas_resolver`, `saas_worker` y `saas_auth`: nada.

- **Inventario inicial de un elemento nuevo:** modalidad `simple`, disponible. Su estado y su publicación siguen gobernando si se ofrece. Para cuantificarlo, el comercio lo cambia con una cantidad inicial (§5.3). [PROPOSAL, decisión 2]
- `create_product` (si es directo) y `create_variant` crean el inventario en la misma transacción. **Cambian dos funciones del bloque 7.**
- **Consecuencia en pruebas del bloque 7:** las que insertan productos directos o variantes como `saas_guard` y **confirman** la transacción fallarán por `require_inventory`. Las que revierten no, porque un disparador diferido solo actúa al confirmar. Con la opción C, también las que cambian la escala. Se ajustarán las afectadas al implementar. [INFERENCE]

### 3.5 Migración

| Paso | Archivo | Contenido |
|---|---|---|
| 1 | `0008_inventory.sql` | Tablas, `UNIQUE` nuevos en `products` y `product_variants`, foráneas, disparadores, RLS, políticas, permisos por columna y, con la opción C, la retirada de `UPDATE (quantity_scale)` |
| 2 | `0009_inventory_products.sql` | `@data-migration` `@insert`: inventario `simple` y disponible de cada producto directo que no lo tenga |
| 3 | `0010_inventory_variants.sql` | Lo mismo para cada variante |

**Por qué hace falta ampliar el migrador.** Con `FORCE`, el dueño no ve filas: un `INSERT ... SELECT` desde `products` no copiaría nada, **sin error** [DOC, P2; TEST-RESULT del precedente en B4-23]. El procedimiento de §4.2 del bloque 4 lo resuelve con políticas temporales, pero el código solo admite `UPDATE` y foráneas: `db/src/data-migration-file.ts` dice «INSERT y DELETE no se admiten todavía: requieren diseñar antes cómo se inventarían». [CODE]

**Relación con lo aprobado en el bloque 4.** La estrategia aprobada (decisión 12 del bloque 4) ya prevé en su §4.2 «`INSERT` o `DELETE` solo si el archivo los declara y se revisan; en `tenants`, nunca». Pero lo demostrado (B4-23, B4-33, B4-34 y B4-35) y lo implementado cubren solo `UPDATE` y foráneas. **Esa aprobación no autoriza por sí sola esta ampliación,** y este diseño no modifica ninguna decisión del bloque 4: la ampliación es la decisión 8, independiente, con sus propias pruebas (B8-26) y sus defectos intencionales. [DOC]

#### 3.5.1 Contrato de `@insert`, limitado al relleno del inventario

**Alcance cerrado.** `@insert` **no es una capacidad general de inserción.** El migrador solo lo acepta con:

| Destino | Origen | Columnas admitidas en `@columns` |
|---|---|---|
| `app.inventory` | `app.products` | `id`, `product_id`, `product_mode`, `quantity_scale`, `is_available` |
| `app.inventory` | `app.product_variants` | `id`, `variant_id`, `quantity_scale`, `is_available` |

Cualquier otro destino, origen o columna se rechaza antes de ejecutar. Usarlo para otra tabla exigirá un diseño y una decisión nuevos. [PROPOSAL, decisión 8]

**Sintaxis**, una directiva por línea, como hoy:

```
-- @data-migration
-- @insert app.inventory
-- @source app.products
-- @pending
-- s.sale_mode = 'direct'
-- @columns
-- id = gen_random_uuid()
-- product_id = s.id
-- product_mode = s.sale_mode
-- quantity_scale = s.quantity_scale
-- is_available = true
-- @match
-- product_id = s.id
```

| Directiva | Regla |
|---|---|
| `@insert` | Solo `app.inventory`. Una por archivo |
| `@source` | Exactamente una, de la tabla de arriba. Por eso productos y variantes van en dos archivos |
| `@pending` | Condición booleana sobre la fila de origen `s`. Elige qué filas de origen deben tener inventario |
| `@columns` | Lista cerrada `columna = expresión`, solo con las columnas de la tabla de arriba. Las expresiones solo pueden usar `s.columna`, constantes y `gen_random_uuid()`. `tenant_id` **no se declara**: lo pone el procedimiento, igual a `s.tenant_id` |
| `@match` | `product_id = s.id` o `variant_id = s.id`, según el origen |
| Exclusiones | `@insert` no se combina con `@update`, `@table` ni `@foreign-key`. Sin punto y coma ni comentarios dentro de las expresiones. Cualquier otra directiva o forma: el archivo se rechaza antes de ejecutar |

**El procedimiento construye la única instrucción;** el archivo no la escribe:

`INSERT INTO app.inventory (tenant_id, columnas…) SELECT s.tenant_id, expresiones… FROM origen s WHERE s.tenant_id = app.current_tenant() AND (pending) AND NOT EXISTS (SELECT 1 FROM app.inventory d WHERE d.tenant_id = s.tenant_id AND match)`

Así no puede insertar filas fuera del conjunto «origen pendiente y sin inventario» del comercio en curso. El archivo es un artefacto revisado del repositorio, no un dato de usuario, así que la regla R1 no se debilita. Además, las restricciones del inventario siguen actuando: D1 exige `simple` y versión 1, y la foránea exige la escala del elemento. [PROPOSAL]

**Validación previa**, sin escribir nada, dentro de la fase 1 del bloque 4: destino, origen y columnas dentro de la lista cerrada; columnas existentes y no repetidas; ninguna política existente se aplica a `saas_owner`; no hay políticas restrictivas desconocidas. Si algo falla, no empieza.

**Fases**, las del bloque 4 (§4.2), con estas diferencias:

| Fase | Con `@insert` |
|---|---|
| 1. Comprobación previa | Bloquea `tenants`, origen y destino en orden fijo, más la validación anterior |
| 2. Inventario | T1 en `tenants`; T2 (solo `SELECT`) en origen y destino. Por comercio, **sin filtrar por estado**: `esperados` = filas de origen que cumplen `@pending` y no tienen inventario según `@match`; además, el número de filas del destino. Se retiran T1 y T2 |
| 3. Migración | T3 y T4 en ambas tablas. En el **origen, T3 solo concede `SELECT`**; en el destino, `INSERT` y `SELECT`. T4, restrictiva, limita las dos al comercio del contexto. Por cada comercio de la lista guardada se fija el contexto y se ejecuta la instrucción construida. **Las filas insertadas deben ser exactamente las esperadas de ese comercio, también cuando son cero** |
| 4. Verificación global | T1 y T2 otra vez. Quedan **cero** pendientes. Por comercio, el destino creció exactamente en las insertadas, y el origen no cambió. Los comercios procesados son la lista inicial |
| 5 a 7 | Igual: limpieza, catálogo idéntico salvo lo declarado, `COMMIT`, comprobación posterior desde otra conexión |

**Garantías del bloque 4 que se conservan,** una por una (decisión 12 del bloque 4): aplicación y worker detenidos; una sola transacción; sin quitar `FORCE` ni usar `BYPASSRLS`; inventario completo de comercios, también los suspendidos; políticas temporales solo para `saas_owner`; T1 y T2 nunca a la vez que un permiso de escritura (§4.3 del bloque 4); T4 restrictiva durante la escritura; limpieza antes del `COMMIT`; comprobación posterior obligatoria; evidencia sin datos personales; `tenants` nunca como destino. **Lo único nuevo** es que la operación de la fase 3 es una inserción construida por el procedimiento, sobre un destino y un origen fijos.

**Disparadores del destino.** Lo que encole la inserción se ejecutaría al confirmar como `saas_owner`, ya sin políticas temporales, y un disparador diferido que leyera tablas fallaría cerrado y revertiría todo (P2, P8). Con el inventario no ocurre: D1 no lee tablas, y D3 y D4 no se encolan con una inserción. B8-25 lo comprueba. [PROPOSAL; DOC para P7]

**Atomicidad y errores:** una sola transacción; cualquier diferencia, error o tiempo de espera agotado revierte todo, también las políticas temporales (§4.5 del bloque 4).

**Evidencia,** también si falla: nombre y SHA-256 del archivo, versión de PostgreSQL, inicio y fin, por comercio `esperados`, `insertadas` y filas del destino antes y después, catálogo antes y después, y resultado de la fase 7. Solo identificadores y cantidades.

**Repetición:** un archivo ya registrado no se vuelve a ejecutar. Si se ejecutara sobre una base donde ya existen los inventarios (por ejemplo, creados después con `guard`), `esperados` es cero en cada comercio y no inserta nada. Sin inventarios repetidos: además del `NOT EXISTS`, los índices únicos lo impiden.

**Estado actual de las bases:** la base local de desarrollo no tiene productos ni variantes (consulta de solo lectura, 2026-12-13) y las de prueba se recrean en cada pasada. Los pasos 2 y 3 no cambiarían hoy ninguna fila, pero el diseño no depende de eso. [CODE]

## 4. Permisos

Capacidades que ya existen en `packages/domain/src/permissions.ts`, sin cambiarlas: [CODE]

| Operación | Capacidad | Roles |
|---|---|---|
| Ver inventario y movimientos | `commerce.view` | Owner, Admin, Operator |
| Ajustar, contar, cambiar modalidad y disponibilidad | `inventory.adjust` | Owner, Admin (ENT-006 §4.3, «Ajustar inventario») |

- `asMember` y `guard.require_role` como en el bloque 7: usuario, membresía y comercio activos (D8), segundo factor del Owner y capacidad. [CODE]
- **Cambiar la modalidad y la disponibilidad** se trata como «ajustar inventario», no como «modificar productos». [INFERENCE de ENT-006 §4.3] Decisión 9.
- Ninguna operación pide confirmar la identidad: la matriz no lo exige.
- Permisos de base de datos por columna: §3.4.

## 5. Funciones de `guard`

| Función | Hace |
|---|---|
| `adjust_inventory` | Suma o resta (`adjustment`) o fija un recuento (`count`) en un inventario cuantificado; registra el movimiento |
| `set_inventory_tracking` | `simple` → `quantified` con cantidad inicial (`tracking_started`); `quantified` → `simple` con disponibilidad (`tracking_stopped`) |
| `set_inventory_availability` | Disponibilidad de un inventario simple. Inserta un registro en `inventory_availability_changes` (§3.2.4) y audita. No toca los movimientos |
| `inventory_discrepancies` | Solo lectura: reconciliación (§5.5) |
| Cambios en `create_product` y `create_variant` | Crean el inventario (§3.4) |
| Cambios en `update_product` y `update_variant` | Con la opción C (§3.3), rechazan con GD007 una escala distinta de la guardada y quitan `quantity_scale` de su `UPDATE`. Con la A, actualizan también la escala del inventario y adelantan la comprobación de la foránea |

**Pasos de cada función de escritura**, en el orden de los bloques 6 y 7:

1. `guard.lock_for_member`: bloqueos 1 a 3 de §5.1.
2. Identificador de operación: si ya figura en la auditoría, devuelve el resultado anterior.
3. `guard.require_role` con `inventory.adjust`.
4. Clave de idempotencia del cliente, solo en `adjust_inventory` (§5.2).
5. Bloqueo del inventario (4e). Versión (GD004) cuando se exige.
6. Escribe inventario y registro, y adelanta D3 y D4 con `SET CONSTRAINTS ... IMMEDIATE` (§3.2.2). Las restricciones y los disparadores son la última barrera; sus errores se traducen.
7. `guard.append_audit` (§6).

> **Corrección posterior (D-KIT-054, hallazgo A-02 de la auditoría separada de Fase 1):** los pasos 2 y 3 van en orden inverso, por la decisión 8 del [diseño F1-B9](F1-B9-DISENO-AUDITORIA.md) (D-KIT-048). El texto original se conserva como historia.

| Error | Código de la API | Cuándo |
|---|---|---|
| GD017, nuevo | `409 insufficient_stock` (`state_conflict`) | La resta dejaría existencias negativas, o por debajo de lo reservado |
| GD018, nuevo | `409 idempotency_key_reused` (`state_conflict`) | Misma clave con otro contenido (§5.2) |
| GD007 | `409 transition_not_allowed` | Ajustar o contar un inventario simple; disponibilidad en uno cuantificado; cambiar a la modalidad actual; pasar a simple con reservado mayor que 0; con la opción C, cambiar la escala de un elemento |
| GD004 | `409 stale_version` | Recuento, modalidad o disponibilidad con versión anticuada |
| GD010 | `400 invalid_value` | Cantidad con más decimales que la escala, cero en `adjustment`, fuera de rango, motivo fuera de la lista; con la opción A, escala que no admite las existencias |
| GD006 | `404 not_found` | Inventario de otro comercio o inexistente |

Una violación de D1 a D4 o de `require_inventory` solo puede venir de un error de `guard`. No tiene código de API propio: se registra y responde como error interno. [PROPOSAL]

**Instalación:** funciones nuevas, cambios en cuatro del bloque 7 (`create_product`, `create_variant`, `update_product`, `update_variant`), huellas regeneradas y listas cerradas ampliadas en las pruebas de los bloques 4 y 7.

### 5.1 Orden de bloqueos

Se extiende el de F1-B4-D14 y del bloque 7 **sin alterar el orden ni, con la opción C, los modos**: el inventario es la posición 4e, después de las filas del catálogo, y los registros se escriben después. [PROPOSAL]

| Orden | Fila | Modo |
|:-:|---|---|
| 1 | Estado del actor | `FOR SHARE` |
| 2 | El comercio | `FOR NO KEY UPDATE` |
| 3 | Membresía del actor | `FOR NO KEY UPDATE` |
| 4a a 4d | Categoría, producto, variante, SKU | Como en el bloque 7 [CODE]. **Solo con la opción A**, el producto o la variante cuya escala cambia pasa a `FOR UPDATE` (P10) |
| 4e | Inventario | `FOR NO KEY UPDATE` explícito antes de cambiarlo; D4 vuelve a pedirlo al confirmar, ya concedido |
| 4f | Registro nuevo (movimiento o cambio de disponibilidad) | Lo toma el `INSERT`; su foránea toma `FOR KEY SHARE` sobre el inventario (P12), ya bloqueado por la misma transacción |
| 5 | Cadena de auditoría | Dentro de `append_audit` |

[CODE para 1 a 3, `guard.lock_for_member`]

**Bloqueos efectivos por operación**, incluidos los implícitos:

| Operación | Secuencia |
|---|---|
| Ajuste o recuento | 1, 2, 3; lectura de la clave en movimientos, sin bloqueo; 4e explícito; `UPDATE` del inventario (`FOR NO KEY UPDATE`, P10: no cambia columnas de clave); `INSERT` del movimiento con `FOR KEY SHARE` implícito sobre el inventario y espera por índice único si otra transacción insertó la misma clave; `SET CONSTRAINTS ... IMMEDIATE`: D3 lee sin bloquear y D4 pide 4e, ya concedido; 5 |
| Modalidad o disponibilidad | Igual, sin la clave; el registro va a movimientos o a cambios de disponibilidad |
| Alta de producto directo o de variante | Las del bloque 7; `INSERT` del inventario, con `FOR KEY SHARE` implícito sobre el producto o la variante recién creados y sobre el producto padre; 5. Al confirmar, `require_inventory` lee sin bloquear |
| Modificación de producto o variante (opción C) | Las del bloque 7 sin cambios: `FOR NO KEY UPDATE` sobre la fila; la escala no se escribe |
| Modificación que cambia la escala (solo opción A) | Las del bloque 7 hasta 4b o 4c; la `UPDATE` **eleva** la fila a `FOR UPDATE`; 4e; `UPDATE` del inventario; `SET CONSTRAINTS ... IMMEDIATE` con `FOR KEY SHARE` sobre el elemento, ya bloqueado por la misma transacción; 5 |
| Relleno de la migración (§3.5) | Bloqueos de tabla de §4.4 del bloque 4, con la aplicación detenida |

**Ciclos identificados** [INFERENCE, salvo lo marcado]:

| # | Posible ciclo | Por qué no se espera en Fase 1 | Qué lo vigila |
|:-:|---|---|---|
| K1 | Dos escrituras del mismo comercio | Toda función de `guard` de comercio toma el bloqueo 2 antes que cualquier fila del catálogo o del inventario [CODE, `lock_for_member`], así que nunca tienen a la vez filas de 4a a 5 | B8-19, pares y carga |
| K2 | Solo opción A: elevación a `FOR UPDATE` sobre un producto mientras otro tiene `FOR KEY SHARE` | En Fase 1, solo toman `FOR KEY SHARE` sobre productos funciones de `guard` que ya pasaron por el bloqueo 2; `saas_app` lee sin bloquear filas | B8-19, par K2, solo si se elige A |
| K3 | D4 bloquea el inventario al confirmar, en una escritura directa que ya tiene otras filas | En el camino de `guard`, 4e ya está concedido. Una escritura directa fuera de `guard` puede tomar filas en otro orden; no es un camino de la aplicación | B8-31, par de escrituras directas |
| K4 | Funciones de plataforma (`set_tenant_state`) | Toman el comercio en la posición 2 y no tocan catálogo ni inventario [CODE] | B8-19, par K4 |
| K5 | Espera por índice único de movimientos | Solo entre transacciones con la misma clave, que ya se serializaron en el bloqueo 2 | B8-18 |
| K6 | Migración frente a la aplicación | La aplicación está detenida (§4.2 del bloque 4) | B8-25 |

Los disparadores D3 y `require_inventory` solo leen, sin `FOR …`; una lectura no espera por bloqueos de fila.

**Lo que no se afirma:** que no existan bloqueos mutuos en general. Las pruebas cubren pares concretos y una carga mezclada; no demuestran la ausencia (P11). Si ocurren, PostgreSQL aborta una transacción; `withRetries` la repite entera hasta 3 veces y lo registra; `limitLockWait` corta las esperas de más de 5 segundos con conflicto, sin repetir. [CODE]

**Consecuencia:** los ajustes de un mismo comercio se hacen de uno en uno. El bloqueo de la fila del inventario es una segunda barrera; la primera es el comercio. Para Fase 2, ver §12.

### 5.2 Idempotencia de los ajustes (D47)

El identificador de operación del servidor (bloque 7, §5.2) evita aplicar dos veces una transacción que **el servidor** repite. No sirve si **el cliente** pierde la respuesta y reenvía: sería otra petición y, en una suma, otra suma. D47 nombra los ajustes de inventario entre las operaciones que deben protegerse. [DOC] [PROPOSAL, decisión 6]

| Aspecto | Definición |
|---|---|
| Cabecera | `Idempotency-Key`, obligatoria en `POST …/inventory/adjustments`. Texto de 8 a 128 caracteres `[A-Za-z0-9_-]` |
| Ámbito | Comercio y actor: `UNIQUE (tenant_id, actor_id, client_key)` en los movimientos. «Por operación y contexto, no una clave global» (ENT-009 §5.3) |
| Huella | `request_hash`: SHA-256 del contenido normalizado (inventario, tipo, cantidad, motivo, versión esperada) |
| Misma clave, mismo contenido | Devuelve el movimiento original con `200`, sin cambiar nada ni auditar otra vez |
| Misma clave, otro contenido | GD018, `409 idempotency_key_reused`. Nada cambia |
| Dos peticiones simultáneas con la misma clave | La segunda espera en el bloqueo 2; al continuar ve el movimiento confirmado y devuelve el original. Si la primera se revirtió, la segunda se ejecuta. Respaldo: el índice único |
| Retención (DB-22) | Indefinida: los movimientos no se borran |
| Modalidad y disponibilidad | Sin clave: llevan versión, y un reintento con la versión ya consumida recibe `409` sin cambiar nada |

**Límite:** una petición con **otra** clave es otra operación. Es responsabilidad del cliente reutilizar la clave al reintentar. [INFERENCE]

No se adelanta el registro general de idempotencia de Fase 2 (P-016): la clave vive en el movimiento, que ya es permanente.

### 5.3 Modalidad

| Cambio | Exige | Efecto |
|---|---|---|
| `simple` → `quantified` | Versión y cantidad inicial (≥ 0, con la escala del elemento) | Movimiento `tracking_started`; `is_available` pasa a nulo; reservado 0 |
| `quantified` → `simple` | Versión, disponibilidad, y reservado 0 | Movimiento `tracking_stopped` con la cantidad que había; cantidades a nulo |
| A la modalidad actual | — | GD007 |

### 5.4 Ajustes y recuentos

| Tipo | Cuerpo | Versión | Resultado |
|---|---|---|---|
| `adjustment` | Diferencia con signo, distinta de 0, y motivo | **No** (decisión 5) | `existente + diferencia`; si queda por debajo de 0 o de lo reservado, GD017 y nada cambia |
| `count` | Cantidad contada (≥ 0) | **Sí**, en el cuerpo como `expected_version`, porque la ruta es de colección (ENT-006 §12.4) | Fija la cantidad; si queda por debajo de lo reservado, GD017. Diferencia 0 deja movimiento |

La resta y el `CHECK` de §3.1 hacen la misma comprobación: `guard` traduce a GD017 antes de escribir para dar un error claro, y el `CHECK` detiene lo que se le escape. [PROPOSAL]

**Por qué un recuento con diferencia 0 deja movimiento:** confirmar que hay lo que el sistema dice es un hecho operativo con fecha y responsable. La regla «un cambio sin diferencias no escribe» (bloque 7, §14.3) trata de ediciones del catálogo, no de recuentos. Es parte de la decisión 5. La disponibilidad simple sí sigue esa regla: el mismo valor no escribe, y el `CHECK` de §3.2.4 lo impide también en la base.

### 5.5 Reconciliación (DB-20; R04)

`guard.inventory_discrepancies()` lee y devuelve una fila por diferencia: `(tenant_id, inventory_id, tipo, versión, detalle)`. **No corrige nada:** la corrección es un ajuste o recuento explícito y auditado, como pide la contingencia de R04. [PROPOSAL, decisión 10]

Con los disparadores de §3.2.2 activos, ninguna diferencia debería existir. La reconciliación existe para lo que **no** detienen: disparadores desactivados por un superusuario o por una migración, errores en los propios disparadores, o datos anteriores a ellos.

**Algoritmo**, por cada inventario `I` con versión actual `V`. «Registros» son los movimientos y los cambios de disponibilidad de `I`, juntos y ordenados por versión:

1. **Elemento.** `I` apunta a un elemento vendible que existe, de su comercio y con la misma escala. Además, por separado: cada producto directo y cada variante tiene exactamente un inventario. Diferencias: `item_without_inventory`, `item_with_several_inventories`, `scale_mismatch`.
2. **Cobertura de versiones.** Las versiones de los registros deben ser exactamente {2, …, V}, una vez cada una. Una versión que falta es `version_without_record` (una versión consumida sin operación legítima); una versión mayor que `V` es `record_without_change`; una versión con registro en las dos tablas es `duplicate_record`.
3. **Reproducción.** Se parte del estado de la versión 1: `simple`, con disponibilidad desconocida. Para cada registro, en orden de versión:
   - Su tipo debe corresponder a la modalidad del estado anterior (tabla de D3). Si no: `incompatible_record`.
   - Si lleva `quantity_before`, debe ser igual a la cantidad del estado anterior; si es un cambio de disponibilidad y la disponibilidad anterior se conoce, `available_before` debe ser igual a ella. Si no: `broken_chain`.
   - `quantity_after = quantity_before + difference` cuando las tres existen. Si no: `arithmetic`.
   - El estado siguiente es el que dice el registro: cantidad `quantity_after` y modalidad `quantified`; o `available_after` y modalidad `simple`.
4. **Estado final.** El estado reproducido en `V` debe ser igual a la fila actual: modalidad, `quantity_on_hand` e `is_available`. Si no: `balance_mismatch`. Si no hay registros (`V = 1`), la fila debe ser simple y sin cantidades.
5. **Suma.** Desde el último `tracking_started`: su cantidad más la suma de diferencias posteriores debe dar `quantity_on_hand`. Repite el paso 4 por otro camino. Si no: `sum_mismatch`.
6. **Forma.** Reservado distinto de 0 o de nulo según la modalidad (`reserved_not_zero`); cantidades en un simple o su ausencia en un cuantificado (`mode_shape`); decimales por encima de la escala (`scale_decimals`).
7. **Auditoría.** Cada registro tiene un registro de auditoría con su `operation_id`, la acción que corresponde a su tipo y el mismo inventario. Si no: `record_without_audit`. La integridad de la cadena de auditoría ya la verifica `audit:verify`.

| Diferencia | Cómo se provoca en la prueba, sin tocar datos reales |
|---|---|
| Todas | Superusuario, en una transacción que se revierte al terminar, sobre la base de prueba, con `SET LOCAL session_replication_role = replica` para que no actúen los disparadores, incluidos los de las foráneas [INFERENCE; se comprueba en la propia prueba que la inconsistencia quedó escrita]. Se escribe la inconsistencia, se llama a la función, se compara la salida con la esperada y se revierte |
| `version_without_record` | Subir la versión de un inventario sin registro |
| `record_without_change` | Insertar un registro con versión mayor que la actual |
| `duplicate_record` | Insertar un cambio de disponibilidad con la versión de un movimiento existente |
| `broken_chain` | Movimiento con `quantity_before` distinto del anterior `quantity_after`; cambio de disponibilidad con `available_before` distinto del anterior |
| `incompatible_record` | Cambio de disponibilidad sobre un inventario cuantificado |
| `balance_mismatch`, `sum_mismatch` | Cambiar `quantity_on_hand` sin registro y sin versión |
| `arithmetic`, `mode_shape`, `scale_decimals`, `reserved_not_zero` | `session_replication_role` no desactiva los `CHECK` [INFERENCE]: la prueba retira el `CHECK` correspondiente con `ALTER TABLE ... DROP CONSTRAINT` dentro de la misma transacción revertida, escribe la fila y comprueba la salida. Al revertir, el `CHECK` vuelve. B8-01 se ejecuta fuera de esa transacción y confirma que el esquema sigue igual |
| Elemento | Borrar el inventario de un producto directo; insertar un segundo inventario |
| `record_without_audit` | Insertar un registro sin registro de auditoría |

- Se ejecuta con `pnpm inventory:reconcile`, con la misma conexión de administración local que `pnpm audit:verify` y el mismo formato de salida: una línea JSON por diferencia y código de salida distinto de 0 si hay alguna. [PROPOSAL]
- Las pruebas también la ejecutan, y esperan salida vacía, después de cada escenario de concurrencia (B8-15 a B8-19).

## 6. Auditoría

| Acción | Contexto |
|---|---|
| `inventory.adjusted` | Inventario, movimiento, tipo, versión nueva. **Sin cantidades:** ya están en el movimiento, que es el registro comercial |
| `inventory.tracking_changed` | Inventario, movimiento, versión, `{ "from": modalidad, "to": modalidad }` |
| `inventory.availability_changed` | Inventario, cambio de disponibilidad, versión, `{ "from": antes, "to": después }` |

- El alta del inventario con su producto o variante no añade otro registro: forma parte de `product.created` o `variant.created`.
- Una repetición idempotente no audita otra vez.
- Si la auditoría falla, nada cambia: comparten transacción.
- Las cantidades no son precios; D31 no las afecta. Se dejan fuera de la auditoría por minimización (ENT-005 §4.6), no por prohibición. [INFERENCE]

## 7. Lecturas

`saas_app` con RLS, Kysely y parámetros. [CODE para el patrón]

| Lista | Paginación | Filtros |
|---|---|---|
| Inventario | Cursor por nombre del producto, nombre de la variante e identificador; hasta 100 | Modalidad, disponible o sin existencias, producto, estado del elemento |
| Movimientos | Cursor por fecha descendente e identificador; hasta 100 | Inventario, tipo, rango de fechas |
| Un inventario | — | Incluye el producto o la variante y la versión (`ETag`) |

- Cada inventario devuelve existente, reservado y **disponible calculado**, como texto decimal con la escala del elemento (bloque 7, §14.8).
- Cursor mal formado: `400 invalid_cursor`, como en el bloque 7.
- Los cambios de disponibilidad no tienen ruta de lista en Fase 1: constan en su tabla y en la auditoría. Una lista para pantallas queda para Fase 2.
- **Soporte y plataforma no leen el inventario,** como el catálogo.

## 8. Rutas

Bajo `/api/v1/tenants/{tenant_id}`. Las tres primeras son las de ENT-006 §12.4. Contratos Zod estrictos.

| Ruta | Capacidad |
|---|---|
| `GET …/inventory` | Ver |
| `POST …/inventory/adjustments` | Ajustar. `Idempotency-Key` obligatoria. Cuerpo `{ inventory_id, kind, quantity, reason?, expected_version? }` |
| `GET …/inventory/movements` | Ver |
| `GET …/inventory/{inventory_id}` | Ver. Con `ETag` |
| `POST …/inventory/{inventory_id}/tracking` | Ajustar. `If-Match`. `{ mode: "quantified", quantity }` o `{ mode: "simple", is_available }` |
| `POST …/inventory/{inventory_id}/availability` | Ajustar. `If-Match`. `{ is_available }` |

- Identificador de otro comercio: `404`, sin decir si existe.
- Las cantidades viajan como texto decimal, nunca como número de coma flotante.
- `GET …/products/{id}` no cambia; incluir el inventario en él queda para las pantallas de Fase 2.
- Con la opción C, el `PATCH` de productos y variantes del bloque 7 responde `409 transition_not_allowed` si trae una escala distinta.

## 9. Orden de trabajo

Una sola parte, un commit por unidad verificable:

1. Directiva `@insert` del migrador, limitada al inventario, con sus pruebas (decisión 8).
2. `0008_inventory.sql`, `0009_inventory_products.sql` y `0010_inventory_variants.sql`.
3. Funciones de `guard`, cambios en cuatro funciones del bloque 7, huellas y listas cerradas.
4. `packages/db/src/inventory.ts`, contratos en `packages/contracts/src/inventory.ts`, rutas en `apps/api`.
5. `guard.inventory_discrepancies` y `pnpm inventory:reconcile`.
6. Pruebas, ajuste de las pruebas anteriores afectadas, documentación y evidencia.

**Estimación:** unas 10 horas de agente, más que en la revisión 2 por la tabla de disponibilidad, la decisión de escala y las pruebas de carga mezclada; con el margen de 2,6 a 3,8, de 26 a 38 horas, sin contar la revisión del usuario. Con la opción A en vez de la C, una hora más de agente por las foráneas diferibles y sus pruebas.

## 10. Decisiones que necesito

**Las catorce están aprobadas por el usuario (D-KIT-042)**, tal como se recomiendan en la tabla: en la 4 y la 14, la opción C; en la 12, la tabla propia; en la 8, `@insert` limitado al inventario. Aprobarlas no autoriza la implementación. Las decisiones conservan su número desde la revisión 1; la 12 y la 13 se añadieron en la revisión 2 y la 14 en la 3. La columna «Cambios» indica qué se reformuló y por qué.

| # | Decisión | Recomendación | Si no se aprueba | Cambios |
|---|---|---|---|---|
| 1 | **Reservas fuera de Fase 1.** Sin tabla `stock_reservations` ni operaciones de reserva, liberación o consumo; existen ya `quantity_reserved` y un `CHECK` que lo fija en 0 hasta Fase 2. Las reservas llegan con los pedidos (D-KIT-017, P-016), porque cada reserva debe asociarse a un pedido (ENT-006 D59) y aún no hay pedidos. **R04 no queda cerrado:** sus pruebas de compra, cancelación, rechazo, liberación y consumo son de Fase 2 | Sí | Crear ya la tabla sin pedido, con una foránea que habría que añadir después por migración de datos, y probar reservas sin un flujo que las use | Rev. 2: `CHECK` de reservado 0; R04 explícitamente abierto |
| 2 | Inventario inicial de un elemento: `simple` y disponible, también para los existentes (§3.4 y §3.5) | Sí | Inicial no disponible, o cuantificado con 0 (no permitido en simple: cantidades ficticias) | Rev. 2: D1 lo impone en PostgreSQL |
| 3 | DB-04 en PostgreSQL: disparador diferido de existencia, índices únicos, permisos por columna y disparadores que impiden reasignar y borrar (§3.4). Cambia `create_product` y `create_variant` | Sí | Solo `guard` y la reconciliación: una escritura directa podría dejar un elemento sin inventario, que solo se detectaría después | Rev. 2: reasignación, borrado y permisos |
| 4 | **Cómo se protege DB-05 en el inventario** (§3.3): escala copiada con foránea y `CHECK`. **C:** escala fija desde la creación. **A:** foráneas diferibles y `guard` actualiza ambas escalas. **B:** `ON UPDATE CASCADE`, descartada | **C**, con la decisión 14 | A: exige enmendar el protocolo de bloqueos del bloque 7 y depende de B8-05 ante escrituras directas. Sin foránea: DB-05 quedaría solo en `guard` | **Rev. 3: cambia la recomendación de A a C.** A no tiene una solución compatible con el protocolo aprobado del bloque 7 sin enmendarlo, y su protección ante escrituras directas depende de un comportamiento sin demostrar (P1 frente a B4-23). Rev. 2 la había cambiado de B a A |
| 5 | Ajustes de suma o resta sin versión; recuento con versión; el recuento con diferencia 0 deja movimiento (§2, §5.4) | Sí | Todos con versión: dos ajustes simultáneos se rechazan entre sí y hay que reintentarlos a mano | Sin cambios |
| 6 | Clave de idempotencia obligatoria en los ajustes, guardada en el movimiento (§5.2) | Sí: D47 lo pide | Un reintento del cliente duplica la suma o la resta | Sin cambios |
| 7 | Motivo de lista cerrada, sin texto libre en los movimientos (§3.2) | Sí: un movimiento no se borra ni se modifica, y un texto libre podría contener datos personales imposibles de anonimizar después (DB-16) | Nota libre de hasta 200 caracteres, con ese riesgo | Sin cambios |
| 8 | Ampliar el procedimiento de migración de datos con `@insert`, **limitado al relleno de `app.inventory` desde productos y variantes** (§3.5.1). Cambia código del bloque 4, sin modificar sus decisiones. La aprobación del bloque 4 no lo cubre | Sí | Sin relleno: una base con productos quedaría sin inventario hasta que alguien lo cree; el disparador de la decisión 3 no actúa sobre filas existentes | Rev. 3: lista cerrada de destino, orígenes y columnas; garantías del bloque 4 enumeradas |
| 9 | Modalidad y disponibilidad bajo `inventory.adjust`, no `products.manage` (§4) | Sí | Bajo `products.manage`. Mismos roles hoy; cambia solo si la matriz cambia | Sin cambios |
| 10 | Reconciliación de solo lectura, sin corrección automática, con comando local (§5.5) | Sí | Corrección automática, que contradice la contingencia de R04 y produciría movimientos sin responsable | Rev. 2: algoritmo; rev. 3: dos tablas de registros y `duplicate_record` |
| 11 | Revisión humana antes de integrar en `main` (el plan dice «Sí» para este bloque) | Sí | — | Sin cambios |
| 12 | **Registro separado para la disponibilidad simple:** tabla `app.inventory_availability_changes` (§3.2.4); los movimientos quedan para cantidades y transiciones del seguimiento | Sí | (a) Disponibilidad como tipo no físico dentro de movimientos: una tabla menos, pero mezcla responsabilidades que ENT-005 asigna a cambios físicos. (b) Sin registro: PostgreSQL no podría exigir su trazabilidad y la reconciliación no distinguiría un cambio legítimo de una versión sin operación | **Rev. 3: reformulada.** En la rev. 2 recomendaba (a); por la revisión del usuario se separa |
| 13 | Trazabilidad obligatoria en PostgreSQL con D1 a D4 sobre las dos tablas de registros (§3.2.2) | Sí | Solo `guard` y la reconciliación: una escritura directa de `saas_guard` podría cambiar existencias o disponibilidad sin registro, y solo se detectaría después | Rev. 3: D3 y D4 cubren las dos tablas; D4 bloquea el inventario para la unicidad entre tablas |
| 14 | **Nueva. Modificación delimitada del bloque 7 que exige la decisión 4.** Con C: la escala de productos y variantes queda fija tras crearlos; se retira a `saas_guard` `UPDATE (quantity_scale)`, se añade `app.reject_scale_change()` y `update_product` y `update_variant` responden GD007 / `409`. Con A: `update_product` y `update_variant` toman `FOR UPDATE` sobre la fila solo cuando cambia la escala, y se enmienda la frase de §5.1 del bloque 7 sobre `FOR UPDATE` | La variante C | Sin la 14, ninguna opción con foránea es compatible con lo aprobado del bloque 7, y la decisión 4 queda bloqueada | Nueva en la rev. 3, por C1 |

### 10.1 Compatibilidad con lo aprobado

- No cambia el stack, los roles de base de datos, la matriz de permisos ni el modelo multi-tenant. No amplía `saas_resolver` (D13), `saas_support` ni `saas_platform`.
- **Bloque 4.** No cambia el orden de F1-B4-D14 ni ninguna decisión del bloque 4. El procedimiento de migración de datos se amplía solo con la decisión 8, limitada al inventario y con todas las garantías de su §4.2 (§3.5.1). D8: un comercio suspendido no establece contexto y no puede ajustar inventario (B8-20, B8-21).
- **Bloque 6.** Mismo patrón aprobado (decisión 10 del bloque 6): `saas_app` sin escrituras, funciones de `guard` con `lock_for_member`, `require_role`, identificador de operación y auditoría encadenada en la misma transacción. Soporte y plataforma sin acceso al inventario.
- **Bloque 7.** Toca lo aprobado en cuatro puntos, cada uno sujeto a una decisión de este diseño:
  - `create_product` y `create_variant`: decisión 3.
  - `UNIQUE` nuevos en `products` y `product_variants`: decisión 4.
  - Escala: decisión 14. Con C, retira una capacidad aprobada (cambiar la escala) sin tocar el protocolo de bloqueos; con A, conserva la capacidad y enmienda la afirmación de su §5.1 sobre `FOR UPDATE`.
  - La regla «`NO ACTION`» del bloque 7: C y A la respetan; B no.
- D-KIT-017 adelanta a Fase 2 «confirmación atómica, snapshots, reservas e idempotencia» y su contenido sigue en propuesta (P-016). La decisión 1 no lo resuelve: solo deja las reservas fuera de Fase 1.

## 11. Criterios de aceptación

Todos `PENDING`. Contra PostgreSQL 18, con dos comercios A y B, los roles de §2.1 y las rutas reales. **Evidencia común:** salida de Vitest con el nombre de cada prueba, guardada en la evidencia del bloque.

Tipos: **PG** restricciones; **TR** disparadores; **RLS**; **GU** funciones de `guard`; **API**; **CC** concurrencia y bloqueos; **AU** auditoría; **PE** permisos; **MG** migración; **RC** reconciliación. **EM** marca los criterios que comprueban empíricamente una fila [INFERENCE] de §3.0; su resultado se registra tal cual, y uno negativo detiene la parte del diseño que dependa de él.

| ID | Tipo | Condición | Rol y comercio | Operación | Resultado esperado |
|---|---|---|---|---|---|
| B8-01 | PG, RLS | Esquema revisado | Superusuario, solo para leer el catálogo del sistema | Comparar tablas, políticas, permisos por columna, disparadores, su momento, su condición `WHEN` y si son `SECURITY INVOKER`, el texto de sus funciones, índices y foráneas (con su modo diferible) con la lista cerrada | `ENABLE` y `FORCE`; solo `tenant_isolation` y `guard_access`; permisos exactamente los de §3.4; nadie con `DELETE` ni `TRUNCATE`; D1 a D4, `require_inventory`, `reject_inventory_removal`, `reject_record_change` y, con C, `reject_scale_change`, presentes y activos; sus funciones son `SECURITY INVOKER` y no contienen `current_setting`, `set_config` ni `current_tenant`; nada para soporte, plataforma, `saas_resolver`, `saas_worker` ni `saas_auth`. Una diferencia es FAIL |
| B8-02 | RLS | `saas_app` solo ve su comercio y no escribe | `saas_app`; con A, sin contexto | Leer y escribir las tres tablas | Con A, solo A; sin contexto, nada; toda escritura, error de permisos |
| B8-03 | RLS | `FORCE` alcanza al dueño | `saas_owner` | `SELECT` e `INSERT` en las tres tablas | Cero filas; `INSERT` rechazado |
| B8-04 | PG, TR | Ninguna relación cruza comercios ni modalidades; no se reasigna ni se borra | `saas_guard` directo; rol de sonda con `UPDATE` de las columnas del elemento y `DELETE`, en transacción revertida | Inventario de A hacia producto o variante de B; hacia un producto con variantes; con producto y variante; sin ninguno; segundo inventario del mismo elemento; registro de A hacia inventario de B en cada tabla; cambiar `product_id`, `variant_id` o `tenant_id`; borrar o truncar | Error de foránea, `CHECK` o índice único en las altas. Reasignar o borrar: `saas_guard`, error de permisos; sonda, error del disparador. Nada cambia |
| B8-05 | PG, TR, GU, EM | DB-05 y foráneas de escala con `FORCE` | `saas_guard` directo; rol de sonda; Admin de A por la API | **Común:** cantidad con más decimales que la escala; inventario con escala distinta de la del elemento. **P1 en el lado que hace referencia:** un rol de sonda con `INSERT` en `inventory` y política propia en `inventory`, **sin** política en `products`, inserta un inventario con la escala correcta y otro con la incorrecta. **Opción C:** `UPDATE` de la escala de producto, variante e inventario como `saas_guard`; lo mismo con una sonda con permiso; `PATCH` con escala distinta y con la misma. **Opción A, solo si se elige:** cambiar solo la escala del elemento como `saas_guard` y como sonda **sin** política en `inventory`; solo la del inventario; diferir y confirmar sin corregir; subir y bajar por la API con cantidades que caben y que no; adelantar con `SET CONSTRAINTS ... IMMEDIATE` dentro de la función y comprobar que el error se traduce | Común: error de `CHECK` o de foránea. P1: escala correcta, pasa; incorrecta, error. **Si la correcta falla, P1 no se cumple en ese camino:** se registra; falla cerrado y no afecta a la seguridad, pero sí al camino de `guard` si también le afecta. C: `saas_guard`, error de permisos; sonda, GD007 del disparador; `PATCH` distinto, `409` sin cambios; igual, pasa. A: cambios directos aislados, error de foránea al final de la instrucción o al confirmar; **si el cambio de la sonda sin política en `inventory` pasa sin error, la comprobación del lado referenciado falla abierta: FAIL de la opción A** y se detiene; por la API, subir alinea ambas, bajar con 2,5 kg da `400` sin cambios |
| B8-06 | TR, RLS, EM | Disparadores que leen tablas, bajo los roles reales y sin depender del contexto | `saas_guard` por las funciones de `guard`; `saas_guard` directo con el contexto vacío, con el de B y con un valor arbitrario fijado con `set_config`; `saas_app` que fija el contexto de B antes de llamar a una función de A; rol de sonda con permisos de escritura y una política que **no** le deja ver el inventario o los registros; superusuario | `require_inventory`: confirmar productos directos y variantes con y sin inventario. D3 y D4: confirmar cambios de inventario con su registro correcto, sin registro y con registro en la tabla equivocada | Con `saas_guard`, el resultado es el mismo con cualquier contexto: sin inventario o sin registro, la confirmación falla entera; con ellos, pasa. `saas_app` no cambia el resultado de la función. Sonda que no ve la fila: **falla cerrado** aunque los datos sean correctos. Superusuario: igual que `saas_guard`. Comprueba P8 y la evaluación de políticas del rol que encoló |
| B8-07 | PG | Modalidades y cantidades | `saas_guard` directo | Simple con cantidades; cuantificado sin cantidades o con `is_available`; existente negativo; reservado negativo, mayor que existente o distinto de 0 | Error de `CHECK` en cada caso |
| B8-08 | PG, TR | Registros inalterables (DB-12) | `saas_guard`; rol de sonda con `UPDATE` y `DELETE`, en transacción revertida | `UPDATE`, `DELETE` y `TRUNCATE` de un movimiento y de un cambio de disponibilidad | `saas_guard`: error de permisos. Sonda: el disparador lo rechaza. Nada cambia |
| B8-09 | PG | Forma de los registros (§3.2.1 y §3.2.4) | `saas_guard` directo | Un movimiento que incumpla cada celda de la tabla de §3.2.1; un cambio de disponibilidad con valores iguales o nulos; versión 1 en cada tabla; dos registros con la misma versión en una tabla; clave mal formada; huella de otra longitud; origen o actor distintos de los de Fase 1 | Error de `CHECK` o de índice único en cada caso |
| B8-31 | TR, CC, EM | Trazabilidad obligatoria (§3.2.2) | `saas_guard` directo; dos conexiones para la unicidad entre tablas | Insertar un inventario cuantificado o con versión distinta de 1; cambiar cantidades, modalidad o disponibilidad sin subir la versión; subir la versión en 2; subir la versión sin registro; con un registro de tipo, `quantity_before`, `quantity_after`, `available_before` o `available_after` incoherentes; con el registro en la tabla equivocada; insertar un registro sin cambiar el inventario; cambiar la escala del inventario (rechazado con C); dos cambios correctos en una transacción. Concurrencia: dos conexiones insertan a la vez, sin confirmar, un movimiento y un cambio de disponibilidad de la misma versión, y luego confirman | Rechazo inmediato por D1 o D2, o fallo al confirmar por D3 o D4, en cada caso incorrecto. Dos cambios correctos: pasan, con dos registros (comprueba P13). Concurrencia: la segunda espera en el bloqueo de D4 y falla al confirmar; queda un solo registro de esa versión |
| B8-10 | GU, API | Alta con inventario | Admin de A | Crear producto directo, producto con variantes y variante | Directo y variante: un inventario `simple` disponible, en la misma transacción. Con variantes: ninguno propio |
| B8-11 | GU, API | Cambio de modalidad | Admin de A | A cuantificado con 10; otra vez a cuantificado; a simple; con versión anticuada; cantidad inicial con decimales no admitidos | Movimientos `tracking_started` y `tracking_stopped` correctos; repetido: GD007; anticuada: `409`; decimales: `400` |
| B8-12 | GU, API | Ajustes y recuentos | Admin de A | Sumar 5, restar 3, restar más de lo que hay, ajustar un simple, recontar con versión correcta y anticuada, recontar sin cambio | Existencias y movimientos con antes, diferencia y después correctos; exceso: GD017 / `409 insufficient_stock` sin cambios; simple: GD007; anticuada: `409`; sin cambio: movimiento con diferencia 0 |
| B8-13 | GU, API | Disponibilidad simple | Admin de A | Cambiar con versión; mismo valor; en un cuantificado | Cambia con un registro en `inventory_availability_changes`, ningún movimiento, y audita; mismo valor: sin cambio ni registro; cuantificado: GD007 |
| B8-14 | GU, API | Idempotencia del cliente (D47) | Admin de A | Repetir un ajuste con la misma clave y contenido; misma clave con otra cantidad; sin cabecera; la misma clave usada por otro actor | Repetición: mismo movimiento, una sola suma, un solo registro de auditoría; otra cantidad: `409 idempotency_key_reused`; sin cabecera: `400`; otro actor: operación distinta |
| B8-15 | CC, RC | Ajustes concurrentes sin pérdida | Varias conexiones de Admin de A | 20 sumas y restas simultáneas sobre un inventario con 50 | Resultado igual a 50 más la suma de diferencias; 20 movimientos con cadena continua; reconciliación sin diferencias |
| B8-16 | CC, RC | Sin existencias negativas bajo concurrencia | Varias conexiones | 10 restas de 1 a la vez sobre 5 | Exactamente 5 pasan y 5 reciben GD017; queda 0; 5 movimientos; reconciliación sin diferencias |
| B8-17 | CC | Recuento frente a ajuste | Dos Admin de A, orden fijado | Leer versión, ajustar en otra conexión y luego recontar con la versión leída | El recuento recibe `409`; el ajuste no se pierde |
| B8-18 | CC | Misma clave a la vez (K5) | Dos conexiones, la primera sin confirmar | Confirmar la primera; repetir revirtiéndola | Confirmada: la segunda devuelve el original, un movimiento. Revertida: la segunda lo crea |
| B8-19 | CC, RC, EM | Ciclos de §5.1 y bloqueos reales | Pares de conexiones de A en ambos sentidos, con orden fijado por puntos de espera; después, una carga mezclada | **Pares, uno por ciclo:** K1, ajuste frente a alta de variante, modificación de producto y cambio de SKU del mismo producto; K2, solo con la opción A, cambio de escala frente a alta de variante y frente a `set_variant_state` del mismo producto; K4, ajuste frente a suspensión del comercio por la plataforma. En cada par, `pg_locks` mientras uno espera. **Carga:** 8 conexiones, 500 operaciones elegidas al azar con semilla registrada entre ajustes, recuentos, modalidad, disponibilidad, altas y modificaciones de productos y variantes, cambios de SKU y estados, en dos comercios a la vez; tres semillas distintas | Pares: cada uno termina o recibe `409`; `pg_locks` muestra la espera en la fila del comercio (posición 2) y, con A, el `FOR UPDATE` del elemento y quién tenía `FOR KEY SHARE` (comprueba P12). Carga: se registran por semilla las operaciones, los bloqueos mutuos detectados, las repeticiones de `withRetries` y los cortes de `limitLockWait`; esperado: ningún bloqueo mutuo; reconciliación vacía al terminar. **Un bloqueo mutuo se investiga y su ciclo se documenta antes de cerrar el bloque. La prueba no demuestra la ausencia general de bloqueos mutuos** |
| B8-20 | PE | Matriz de permisos | Owner, Admin, Operator, sin sesión, membresía, usuario o comercio suspendidos, Owner sin segundo factor | Cada ruta de §8 | Operator lee y no ajusta (`403`); los demás según §4; denegado sin cambios y con registro según `asMember` |
| B8-21 | PE, CC | Suspensión a mitad de la operación | Admin de A; otra conexión suspende | Suspender membresía, usuario o comercio entre la entrada y la función | GD003; nada cambia ni se audita |
| B8-22 | API | Identificadores de otro comercio | Owner de A | Rutas de A con inventario, movimiento o cursor de B | `404`; nada cambia |
| B8-23 | AU | Contenido de la auditoría | Admin de A | Cada acción de §6 con cantidades reconocibles | Un registro por acción; sin cantidades; `from` y `to` en modalidad y disponibilidad |
| B8-24 | AU | Auditoría en la misma transacción | Admin de A | Cada acción con la escritura de auditoría fallando (técnica de B6-16) | Nada cambia: ni inventario ni registros |
| B8-25 | MG | Relleno de los elementos existentes | Base desechable con el migrador real | Aplicar `0008` a `0010` con productos directos, con variantes y con variantes en dos comercios, uno suspendido; repetir con la base vacía | Un inventario `simple` disponible por elemento vendible, en cada comercio, también el suspendido; evidencia por comercio con esperados e insertados; ningún disparador diferido encolado; base vacía: cero en cada comercio; comprobación posterior sin políticas temporales |
| B8-26 | MG | Contrato de `@insert` (§3.5.1) | Pruebas del migrador | Archivo bien formado para productos y para variantes; destino distinto de `app.inventory`; origen fuera de la lista; columna fuera de la lista, inexistente o repetida; sin `@source`, `@pending`, `@columns` o `@match`; dos orígenes; combinado con `@update` o `@foreign-key`; expresión con punto y coma o con otra tabla; `tenant_id` declarado; `@pending` que intenta leer otro comercio; insertadas distintas de esperadas, provocado con un disparador de prueba; repetir un archivo cuyos inventarios ya existen | Solo los dos bien formados se aceptan. Los demás, rechazados antes de ejecutar. Otro comercio: no se lee nada (T4). Diferencia: se revierte entera, sin políticas temporales, con evidencia del fallo. Repetición: cero insertadas |
| B8-27 | RC | Reconciliación (§5.5) | Superusuario provoca cada diferencia de la tabla de §5.5, en una transacción revertida; administración local ejecuta | Cada tipo por separado y una base sin diferencias | Cada diferencia aparece con su tipo, su inventario y, si corresponde, su versión, y ninguna otra; sin diferencias, salida vacía y código 0; nada se corrige |
| B8-28 | API | Listas y contratos | Operator y Admin de A | Paginación, filtros, cursor mal formado, campos desconocidos, cantidad como número | Resultados correctos; `400 invalid_cursor`; `400` en contratos |
| B8-29 | RLS | Soporte y plataforma sin inventario | `saas_support` con autorización activa de cada grupo; `saas_platform` | `SELECT` en las tres tablas | Error de permisos |
| B8-30 | API | Límites del repositorio | — | Prueba de límites y lint | Sin SQL construido ni `sql.raw`; las reglas del bloque 7 siguen |

### 11.1 Pruebas según D-KIT-034

Tal como dice la regla, sin cambiarla:

- **En cada cambio:** solo las pruebas de los archivos afectados, incluidas las de bloques anteriores que dependan de las listas de migraciones, de las listas cerradas, de inserciones directas de productos (§3.4), del cambio de escala (con C) o del migrador. Antes de cada commit de código, `pnpm check`.
- **Al cerrar el bloque:** **tres pasadas de `pnpm test:db`**, porque el bloque cambia concurrencia, bloqueos, RLS y transacciones, y `pnpm check` en una copia limpia en Linux.
- **Defectos intencionales,** solo en código crítico. Nuevos: quitar `FORCE` o una política; aflojar el `CHECK` de no negativos, el de reservado, el de un tipo de movimiento o el de disponibilidad; quitar o desactivar D1, D2, D3, D4, `require_inventory`, `reject_inventory_removal`, `reject_record_change` o `reject_scale_change`; que D3 no compare `quantity_before` o `available_before`; que D3 no mire la otra tabla; que D4 no bloquee el inventario; convertir D3 en `SECURITY DEFINER` de `saas_owner` (debe fallar cerrado); que un disparador lea `current_setting`; conceder `DELETE` o `UPDATE` sobre registros, `UPDATE (product_id)` sobre el inventario o, con C, `UPDATE (quantity_scale)`; quitar el bloqueo del inventario; saltarse la comprobación de existencias en `guard`; saltarse la clave de idempotencia o la comparación de la huella; saltarse la versión del recuento; que `update_product` acepte otra escala (C) o no actualice la del inventario (A); quitar `require_role`; auditar fuera de la transacción; que la reconciliación ignore un tipo de diferencia; que `@insert` no compruebe los pendientes, no fije el comercio, no compare esperados con insertados o acepte otro destino. Antiguos cuyo código cambie: los de `create_product`, `create_variant`, `update_product`, `update_variant` y el procedimiento de migración de datos.
- El ejecutor se detiene en el primer fallo de cada defecto; si hay que repetir, solo los afectados. Las pruebas largas, en segundo plano. Un fallo se investiga siempre. La evidencia indica qué se ejecutó, qué se omitió y por qué.
- Sin duplicar: la forma de los registros se prueba solo en B8-09, la trazabilidad solo en B8-31, los disparadores bajo roles y contexto solo en B8-06, las foráneas de escala solo en B8-05 y cada diferencia de la reconciliación solo en B8-27.

## 12. Riesgos residuales y puntos abiertos

| Riesgo o punto | Mitigación | Queda |
|---|---|---|
| **R04 no queda cerrado:** reservas, compras, cancelaciones, rechazos, liberaciones y consumos sin probar | Decisión 1; Fase 2 con los pedidos | Sí, hasta Fase 2 |
| En Fase 2, las reservas cambiarán `quantity_reserved` y la liberación no genera movimiento físico (ENT-009 §5.2). D2 y D3 exigirían un registro por versión | Fase 2 tendrá que ampliar D3 para aceptar como registro la reserva correspondiente, y retirar el `CHECK` de reservado 0 | Diseño de Fase 2 |
| Las escrituras de un comercio se serializan en su fila (bloqueo 2). En Fase 2, la confirmación de pedidos también esperaría ahí | Volumen bajo en comercios locales | **Fase 2 debe medirlo** antes de decidir si la confirmación usa el mismo orden o solo los bloqueos de inventario |
| Solo con la opción A: en Fase 2, ítems de pedido que tomen `FOR KEY SHARE` sobre productos sin pasar por el bloqueo 2 podrían formar un ciclo con un cambio de escala | Opción C, o que Fase 2 respete el orden de §5.1 | Depende de la decisión 4 |
| Solo con la opción A: la comprobación `NO ACTION` del lado referenciado con `FORCE` no está demostrada (P1 frente a B4-23) y fallaría abierta | B8-05 la detiene si falla; la reconciliación detecta `scale_mismatch` | Hasta implementar, si se elige A |
| Filas [INFERENCE] de §3.0 (P8 en cuanto a políticas, P10 con el mismo valor, P12, P13) y el bloqueo de D4 | B8-05, B8-06, B8-19, B8-31 | Hasta implementar |
| Una escritura directa que bloquee filas en otro orden y luego confirme puede chocar con D4 (K3) | No es un camino de la aplicación; PostgreSQL lo detecta | Sí, fuera de la aplicación |
| Un cliente que reintenta con otra clave duplica el ajuste | Documentado en el contrato | Sí, responsabilidad del cliente |
| Superusuario, o dueño con una migración, pueden desactivar disparadores y restricciones | Lista cerrada; huellas; reconciliación | **No se afirma protección frente a ellos** |
| `actor_id`, `request_hash` y el motivo solo los garantiza `guard` | Pruebas de `guard`; auditoría encadenada | Sí |
| La reconciliación se ejecuta a mano | Comando local; en producción, programarla lo decidirá la operación (Fase 5) | Sí |
| Mostrar cantidades al cliente (D59) | Catálogo público de Fase 2 | Fase 2 |

## 13. Historial

| Revisión | Fecha | Cambio |
|---|---|---|
| 1 | 2026-12-13 | Primera versión, autorizada solo como diseño (D-KIT-041). Decisiones sin aprobar |
| 2 | 2026-12-13 | Corrección focalizada de los hallazgos 1 a 8 de la revisión del usuario, con citas de la documentación de PostgreSQL 18 (§3.0). **1:** trazabilidad obligatoria con D1 a D4 (§3.2.2). **2:** forma de cada tipo de movimiento y división entre restricciones, disparadores y `guard` (§3.2.1, §3.2.3). **3:** análisis de `ON UPDATE CASCADE` con `FORCE`; se recomienda la opción A, foráneas diferibles, porque la propagación no tiene comportamiento documentado bajo RLS y fallaría abierta (§3.3). **4:** DB-04 cerrada frente a reasignación y borrado, disparadores `SECURITY INVOKER` sin variables de sesión y permisos por columna (§3.4). **5:** contrato completo de `@insert` y su relación con la aprobación del bloque 4 (§3.5). **6:** bloqueos efectivos, incluido el `FOR UPDATE` que trae la escala, y análisis de ciclos sin afirmar su ausencia general (§5.1). **7:** algoritmo de reconciliación y una prueba por tipo de diferencia (§5.5). **8:** decisiones 12 y 13 nuevas; criterios B8-01, B8-04 a B8-06, B8-09, B8-13, B8-19, B8-25 a B8-27 ajustados y B8-31 nuevo; R04 explícitamente abierto hasta Fase 2. Decisiones sin aprobar |
| 3 | 2026-12-13 | Corrección final focalizada C1 a C4 de la revisión del usuario sobre la revisión 2. **C1:** lectura del código del bloque 7 (`FOR NO KEY UPDATE` explícito y `UPDATE` que asigna siempre la escala); ninguna opción con foránea es compatible con todo lo aprobado del bloque 7; la recomendación de la decisión 4 pasa de A a C, y la modificación delimitada del bloque 7 se presenta como decisión 14 (§3.3, §5.1). **C2:** tabla separada `inventory_availability_changes` para la disponibilidad simple; los movimientos quedan para cantidades y transiciones del seguimiento; D3 y D4 cubren las dos tablas y D4 bloquea el inventario para la unicidad entre ellas; reconciliación con `duplicate_record` (§3.2, §3.2.4, §5.5). **C3:** B8-05, B8-06 y B8-19 reescritos para demostrar cada garantía atribuida y marcar con EM lo que es empírico; B8-31 con concurrencia entre tablas. **C4:** `@insert` limitado al relleno de `app.inventory` desde productos y variantes, con lista cerrada y las garantías del bloque 4 enumeradas (§3.5.1). Comprobación de coherencia final. Estimación: de 26 a 38 horas con margen. Decisiones 1 a 14 sin aprobar |
| 3 | 2026-12-13 | El usuario aprobó las catorce decisiones de §10 tal como se recomiendan (D-KIT-042). Sin cambios en el diseño. La implementación sigue sin autorizar |
| 3 | 2026-12-13 | Implementación autorizada (D-KIT-043). Se añade §14 con las elecciones de implementación, pendientes de la aprobación del usuario |

## 14. Elecciones de implementación

**Aprobadas por el usuario (D-KIT-045), con la 12 en su versión corregida (D-KIT-044, `0011`).** Ninguna cambia una de las catorce decisiones aprobadas (D-KIT-042). Cada una dice en qué se separa del texto del diseño.

| # | Elección | Motivo | Diferencia con el diseño |
|:-:|---|---|---|
| 1 | **Códigos de los disparadores:** `IN001` para D1 a D4, `require_inventory` y `reject_inventory_removal`; `GD012` para `reject_record_change`, como la auditoría; `GD007` para `reject_scale_change`. `IN001` no pertenece a la clase 23 a propósito | Solo puede venir de un error de `guard` o de una escritura directa. Fuera de la clase 23, el bloque de errores de `guard` no lo traduce y llega a la API como error interno, no como `400` | El diseño no fijaba los códigos |
| 2 | **El cambio de escala del propio inventario lo rechaza D2 con `IN001`** | D2 ya protege la identidad del inventario, y la escala forma parte de ella | B8-05 decía «GD007 del disparador» para la sonda. Se cumple en productos y variantes; en el inventario el código es `IN001` |
| 3 | **Las violaciones de restricciones dentro de `guard` llegan como `GD010`** (`raise_inventory_error`). `GD017` sale solo de la comprobación previa de existencias | Un `CHECK` que salta dentro de `guard` indica un dato inválido. «Sin existencias» es una condición de negocio y tiene su propio código | Concreta §5.4 |
| 4 | **Tipo nuevo de diferencia en la reconciliación: `inventory_without_item`.** Un inventario cuyo elemento no existe o no es directo | Completa el paso 1 de §5.5, que comprobaba un solo sentido | Se añade un tipo a la tabla de §5.5; B8-27 lo prueba |
| 5 | **`expected_version` está prohibido en un `adjustment` y `reason` en un `count`**, tanto en el contrato (`400`) como en `guard` (`GD010`) | Así una petición no puede tener un significado ambiguo y la huella de idempotencia es única | Concreta §5.2 y §8 |
| 6 | **Contrato estricto de `@insert`:** se exigen exactamente las columnas de la lista cerrada; `@pending` no admite punto y coma, comentarios ni `select`; una línea de SQL sin comentar dentro de una sección se rechaza | Hace que §3.5.1 sea comprobable antes de ejecutar nada. Lo prueba B8-26 | Concreta §3.5.1 |
| 7 | **`adjustment_hash` tiene un cuerpo de texto (`AS $$ … $$`), no `RETURN`** | Un cuerpo `RETURN` crea una dependencia con `hash_fields`, y `db:install guard` no podría retirar las funciones en cualquier orden | Detalle no tratado en el diseño |
| 8 | **La huella compara la cantidad normalizada (`trim_scale`).** `2` y `2.000` son la misma petición; repetirla devuelve `200` con el movimiento original | Un cliente puede enviar la misma cantidad con otro formato | Concreta §5.2 |
| 9 | **Las cantidades se devuelven como texto, con los decimales de la escala del elemento** (`"7.500"` con escala 3) | No se pierden decimales en JSON, como precio e incremento en el bloque 7 | Detalle no tratado en el diseño |
| 10 | **`TRUNCATE` sin `CASCADE` del inventario lo rechaza PostgreSQL (`0A000`) antes del disparador**, porque los registros hacen referencia a él. Con `CASCADE` y permiso, lo rechaza el disparador (`IN001`) | Comportamiento de PostgreSQL 18 observado en B8-04 | B8-04 esperaba el error del disparador; con `CASCADE` se cumple |
| 11 | **`sum_mismatch` no aparece nunca sola.** Si la aritmética de cada registro y la cadena son correctas, la suma coincide por construcción. B8-27 la provoca junto con `arithmetic` | Es un segundo camino de comprobación, como pide §5.5 paso 5 | B8-27 pedía «ninguna otra» diferencia; en este tipo se espera también `arithmetic` |
| 12 | **D3 y D4 solo comprueban con un rol que ve todas las filas de las dos tablas de registros** (`0011_inventory_record_visibility.sql`). Si quien las ejecuta no es `saas_guard` ni superusuario ni `BYPASSRLS`, fallan cerradas con `IN001`. Corrección del fallo demostrado con una sonda: un rol con `INSERT` en una tabla y sin política en la otra insertaba una versión ya registrada en la otra tabla, porque la comprobación de «no existe» no veía la fila. Ningún rol real tenía esa combinación (matriz de permisos fijada por una prueba) | Una comprobación de «no existe» no puede fallar cerrada sin ver la tabla; la precondición la hace independiente de los permisos que se concedan después. `current_user` no es una variable de sesión: no se puede cambiar sin pertenecer al rol, y nadie pertenece a `saas_guard` | §3.2.2 decía que, con otro rol, los disparadores fallan cerrados; solo era cierto para las comprobaciones de «existe». Nombra `saas_guard` en dos funciones de `app` |
| 13 | **La carga de B8-19 pasa por `packages/db`** (`createDatabase` con `onWarning`), con semillas fijas 20261213, 8 y 424242. Ajustes y recuentos se aplican sobre un inventario cuantificado del comercio | Así cuenta las repeticiones de `withRetries` y los cortes de `limitLockWait` (`busy`), como pide B8-19 | Concreta B8-19 |
| 14 | **Lo que no aplica con la opción C:** los pares K2 y P12 de B8-19 y las ramas «Opción A» de B8-05 | Solo existen con la opción A | Ninguna |
| 15 | **Filtro `availability=available`:** un inventario simple marcado disponible, o uno cuantificado con disponible mayor que 0 | Lo que un panel entiende por «hay» | Concreta §7 |
