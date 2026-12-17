# Diseño — Categorías, productos y variantes

- Estado: **revisión 2, `APPROVED`**: el usuario aprobó las once decisiones de §10 (D-KIT-037). Implementación autorizada (D-KIT-038) y hecha; sus elecciones, en §14, aprobadas (D-KIT-039). Integración en `main` autorizada (D-KIT-040). Fase 1, bloque 7
- Fecha: 2026-12-13. Historial en §13
- Base aprobada: diseños de los bloques [4](F1-B4-DISENO-ROLES-RLS.md), [5](F1-B5-DISENO-AUTENTICACION.md) y [6](F1-B6-DISENO-PERMISOS-PLATAFORMA.md); F1-B4-D14 (orden de bloqueos); D8 del bloque 4; decisión 10 del bloque 6 (D-KIT-031); D-KIT-032 a D-KIT-035; regla de pruebas D-KIT-034 ([registro](../decisions/DECISION_LOG.md); texto en [QUALITY_AND_ACCEPTANCE.md](../governance/QUALITY_AND_ACCEPTANCE.md) §3.1)
- Fuentes: ENT-005 D29, D31, D34 a D36, §4.1, §4.2, §4.6, §5, §6, §7, §11 (DB-01 a DB-06) y §12 A; ENT-006 D41 a D47, D51, D53, D55, D56 y D60; ENT-009 §4.1 y §12.4; ENT-003 §8.1 y §18. Para PostgreSQL 18, su documentación oficial

Etiquetas: **[CODE]** comprobado en el código actual; **[DOC]** establecido en las fuentes o en documentación, propia o de PostgreSQL 18; **[INFERENCE]** deducido, sin probar; **[PROPOSAL]** solución nueva que espera aprobación (§10).

## 1. Alcance

| Incluido | No incluido |
|---|---|
| Categorías: crear, modificar, activar y desactivar | Inventario, movimientos y reservas: bloque 8 |
| Productos directos o con variantes (D29), con precio vigente y reglas de cantidad | Catálogo público, carrito, pedidos y checkout: Fase 2 |
| Variantes de un producto | Imágenes y almacenamiento (P-001). Decisión 6 |
| SKU opcional, único por comercio entre productos y variantes (D36) | Historial de precios (D31 lo excluye) |
| Estado operativo y publicación, como dimensiones separadas (ENT-006 D55) | Atributos combinables y conversión de unidades (ENT-005 §4.2 y §13) |
| Visibilidad pública del comercio, solo como dato (decisión 8) | Borrado físico (D34: desactivación lógica) |
| Rutas privadas, auditoría y pruebas | Roles nuevos o cambios de permisos; idempotencia general de Fase 2; pantallas; lectura de soporte sobre el catálogo; despliegue |

**Qué demuestra el bloque:** la condición de salida «Categorías, productos/variantes [...] funcionan dentro de tenant», y que las relaciones del catálogo no pueden cruzar comercios (ENT-005 DB-02 y §12 A). El inventario, que completa esa condición, es el bloque 8.

## 2. Idea central

Se sigue el patrón aprobado del bloque 6 (D-KIT-031, decisión 10):

1. **`saas_app` solo lee el catálogo.** Toda escritura pasa por funciones de `guard`, que comprueban al actor, toman los bloqueos, validan, cambian y auditan en una transacción. [PROPOSAL, decisión 1]
2. **PostgreSQL impide por sí solo lo que no debe existir:** relaciones entre comercios, variante en un producto directo, cambio de modalidad, precio con más decimales que la moneda, SKU o nombre repetido y filas de SKU incompletas. No depende de que la API o `guard` acierten. [PROPOSAL]
3. **Ningún cambio sobrescribe otro más reciente:** cada registro tiene versión y los cambios exigen `If-Match`, como en el bloque 6 (ENT-006 D60). [CODE para el patrón]

**Alternativa descartada, por si se prefiere:** dar a `saas_app` `INSERT` y `UPDATE` y confiar en RLS y restricciones. Sería más simple, pero rompe la regla del bloque 6 «`saas_app` sin escrituras», deja la auditoría a cargo de la API y amplía lo que podría hacer una inyección de SQL (riesgo 1 del bloque 4).

### 2.1 Roles y qué demuestra cada prueba

Las garantías se prueban con los roles reales. Cada uno demuestra una cosa distinta, y ninguno sustituye al superusuario. [DOC, diseño del bloque 4; CODE para las políticas de `saas_guard`]

| Rol | Qué puede hacer con el catálogo | Qué demuestra una prueba con él |
|---|---|---|
| `saas_app` | Solo `SELECT`, con la política `tenant_isolation` y el contexto del comercio | RLS: solo ve su comercio y no escribe nada |
| `saas_guard` | Dueño de las funciones de `guard`. Tiene la política `guard_access` (`USING (true)`) y permisos de escritura **por columna**. Es `NOLOGIN`: las pruebas lo asumen con `SET ROLE` desde la conexión de pruebas | Como RLS no lo limita, una escritura directa con este rol **solo la detienen las restricciones de PostgreSQL**: foráneas, `CHECK`, índices únicos, disparadores y permisos por columna. Es la prueba de que la base protege aunque `guard` tenga un error |
| `saas_owner`, dueño de las tablas | Con `FORCE ROW LEVEL SECURITY` y sin política propia, no ve ni escribe filas | Que `FORCE` se aplica también al dueño. **No** prueba nada frente a un superusuario |
| Rol de sonda, solo en pruebas | Se crea dentro de una transacción que se revierte, con el permiso exacto que se quiere tentar (por ejemplo `UPDATE (sale_mode)`) y una política propia | Que un disparador detiene a un rol no superusuario que **sí** tiene permiso. Al revertir, el catálogo queda igual |
| Superusuario o administrador total de PostgreSQL | Todo: salta RLS y puede desactivar disparadores y restricciones | **No se afirma protección frente a él.** Las pruebas lo usan solo para leer el catálogo del sistema y preparar datos, nunca como prueba de resistencia |

## 3. Modelo

### 3.1 Tablas

Todas con `tenant_id` como primera columna de la clave primaria, `ENABLE` y `FORCE ROW LEVEL SECURITY`, política `tenant_isolation` de solo lectura para `saas_app` y política `guard_access` para `saas_guard`, igual que las tablas del bloque 6. Todas las foráneas, con `NO ACTION` al actualizar. [PROPOSAL; CODE para el patrón]

**`app.currencies`** (§3.4)

| Columna | Regla |
|---|---|
| `code` | Clave primaria. `CHECK (code ~ '^[A-Z]{3}$')` |
| `minor_units` | `smallint NOT NULL`, de 0 a 4. `UNIQUE (code, minor_units)`, para las foráneas de precio |

Sin `tenant_id`: es una tabla global de referencia, como `users`. Sin RLS de comercio; `saas_app` y `saas_guard` solo la leen. Solo una migración la cambia. Contenido inicial: `CLP`, 0.

**`app.categories`**

| Columna | Regla |
|---|---|
| `tenant_id`, `id` | Clave primaria compuesta |
| `name` | `NOT NULL`, 1 a 120 caracteres, normalizado (§3.6). Único en el comercio sin distinguir mayúsculas |
| `description` | Opcional, hasta 1000 caracteres |
| `display_order` | Entero de 0 a 100000; por defecto 0 |
| `status` | `active` o `inactive` |
| `version`, `created_at`, `updated_at` | Como en `tenants` |

**`app.products`**

| Columna | Regla |
|---|---|
| `tenant_id`, `id` | Clave primaria compuesta. Además `UNIQUE (tenant_id, id, sale_mode)`, que usan variantes y SKU |
| `category_id` | Opcional. Foránea `(tenant_id, category_id)` → `categories` |
| `name` | `NOT NULL`, 1 a 200 caracteres, normalizado (§3.6). **Sin unicidad** (decisión 5) |
| `description` | Opcional, hasta 2000 caracteres |
| `sale_mode` | `direct` o `variants`. **Inmutable** (§3.2) |
| `unit`, `quantity_scale`, `quantity_step`, `price` | Obligatorios si `sale_mode = 'direct'`; nulos si es `variants`. Un `CHECK` lo asegura (ENT-005 §4.2, regla fundamental) |
| `currency`, `currency_minor_units` | `NOT NULL`. Copia de la moneda del comercio, comprobada por foráneas (§3.4) |
| `status` | `active` o `inactive` (estado operativo) |
| `is_published` | Publicación, independiente del estado. Por defecto falso |
| `version`, `created_at`, `updated_at` | |

**`app.product_variants`**

| Columna | Regla |
|---|---|
| `tenant_id`, `id` | Clave primaria compuesta |
| `product_id` | `NOT NULL` |
| `sale_mode` | `NOT NULL`, `CHECK (sale_mode = 'variants')`. Foránea `(tenant_id, product_id, sale_mode)` → `products (tenant_id, id, sale_mode)` |
| `name` | `NOT NULL`, 1 a 120 caracteres, normalizado. Único dentro del producto sin distinguir mayúsculas |
| `unit`, `quantity_scale`, `quantity_step`, `price` | `NOT NULL` |
| `currency`, `currency_minor_units` | `NOT NULL`, como en productos |
| `status` | `active` o `inactive` |
| `version`, `created_at`, `updated_at` | |

**`app.catalog_skus`**: el espacio compartido de SKU. Definición completa en §3.3.

**Cambios en una tabla del bloque 4, `app.tenants`** (decisión 7): foránea `currency` → `currencies (code)`, `UNIQUE (id, currency)` para las foráneas de precio y disparador que impide cambiar la moneda (§3.4).

### 3.2 Modalidad de venta (DB-03): inmutable en PostgreSQL

La modalidad se elige al crear el producto y no cambia en ningún sentido: ni `direct` → `variants` ni `variants` → `direct`. [PROPOSAL, decisión 2]

**Por qué no bastan las foráneas.** La foránea de las variantes exige `sale_mode = 'variants'` en el padre, y la del SKU de producto exige `direct`. Cambiar la modalidad falla mientras existan esas filas, pero **un producto sin variantes ni SKU podría cambiar** sin que ninguna foránea lo detenga. [INFERENCE de las reglas de foráneas de PostgreSQL]

**Tres barreras, cada una independiente de la API:**

| Barrera | Qué detiene | Límite |
|---|---|---|
| 1. Permisos por columna | Ningún rol recibe `UPDATE (sale_mode)`, tampoco `saas_guard`: `UPDATE ... SET sale_mode` da error de permisos | El dueño de la tabla podría concederlo con una migración |
| 2. Disparador `app.reject_sale_mode_change()`, `BEFORE UPDATE ... FOR EACH ROW WHEN (OLD.sale_mode IS DISTINCT FROM NEW.sale_mode)`, que lanza GD007 | Cualquier `UPDATE` que cambie el valor, de cualquier rol que tenga permiso, incluido el dueño si un día tuviera política. **El disparador no depende de RLS ni del rol:** actúa sobre toda fila que un `UPDATE` llegue a cambiar | Un superusuario o el dueño pueden desactivarlo. La comparación del catálogo con la lista cerrada detecta un disparador ausente o desactivado (B7-01) |
| 3. `guard.update_product` recibe la modalidad que el cliente cree que tiene el producto y la compara con la guardada antes de escribir nada. Si difiere, GD007 | El intento por la API, con un error claro | Es la barrera de la aplicación; las dos anteriores no dependen de ella |

Es el mismo mecanismo que ya protege la auditoría (`app.reject_audit_change`, bloque 6). [CODE para el precedente]

**Rutas de escritura cubiertas:** solo `UPDATE` puede cambiar una columna de una fila existente. `INSERT` crea con la modalidad elegida; `DELETE` no está concedido a nadie. Un `INSERT ... ON CONFLICT DO UPDATE` es también un `UPDATE` y activa el disparador. [DOC, PostgreSQL 18]

- Un producto con variantes **no tiene precio ni unidad** (ENT-009 §4.1).
- Para pasar de una modalidad a otra, el comercio crea otro producto y desactiva el anterior.
- **Elemento vendible**, para el bloque 8 y Fase 2: un producto directo, o una variante. [INFERENCE de ENT-005 §4.2 y §5]

### 3.3 SKU (D36 y DB-06)

Dos tablas no pueden compartir una restricción única. Por eso el SKU vive solo en `app.catalog_skus`. [PROPOSAL, decisión 3]

| Columna o restricción | Definición |
|---|---|
| `tenant_id` | `uuid NOT NULL`, foránea a `tenants` |
| `id` | `uuid NOT NULL`. **Clave primaria `(tenant_id, id)`** |
| `sku` | `text NOT NULL`, `CHECK (sku ~ '^[A-Za-z0-9._/-]{1,64}$')`: letras ASCII, dígitos y `. _ / -`, sin espacios |
| `sku_key` | `text GENERATED ALWAYS AS (upper(sku)) STORED`. Nadie puede escribirla. Como `sku` solo admite ASCII, `upper` no depende de la intercalación |
| Unicidad del SKU | `UNIQUE (tenant_id, sku_key)` |
| `product_id`, `product_mode` | Ambos presentes o ambos nulos. `CHECK (product_mode = 'direct')` |
| `variant_id` | Opcional |
| Exactamente un dueño | `CHECK ((product_id IS NOT NULL AND product_mode IS NOT NULL AND variant_id IS NULL) OR (product_id IS NULL AND product_mode IS NULL AND variant_id IS NOT NULL))` |
| Foránea de producto | `(tenant_id, product_id, product_mode)` → `products (tenant_id, id, sale_mode)`. Solo un producto **directo** del mismo comercio |
| Foránea de variante | `(tenant_id, variant_id)` → `product_variants (tenant_id, id)` |
| Un SKU por elemento | `UNIQUE (tenant_id, product_id)` y `UNIQUE (tenant_id, variant_id)` |

**Por qué no quedan filas a medias.** Las foráneas son `MATCH SIMPLE`: no se comprueban si alguna columna es nula. El `CHECK` de un dueño obliga a que, en la rama usada, todas sus columnas estén presentes. Así, la foránea que corresponde siempre se comprueba entera, y la otra queda nula. `MATCH FULL` no sirve, porque `tenant_id` nunca es nulo. [DOC, PostgreSQL 18]

| Operación | Comportamiento |
|---|---|
| Asignar | `guard` inserta la fila |
| Cambiar | `guard` actualiza `sku` en la fila; `sku_key` se recalcula |
| Quitar | `guard` borra la fila. **Es el único `DELETE` concedido**, solo a `saas_guard` y solo en esta tabla. El SKU queda libre |
| Desactivar el producto o la variante | La fila no cambia y el SKU sigue ocupado, para que un pedido histórico no se confunda con otro elemento que lo reutilice |
| Mismo SKU en otro comercio | Permitido (ENT-005 §7) |
| Producto con variantes | No lleva SKU: la foránea exige `direct` |

[PROPOSAL, decisiones 3 y 4]

### 3.4 Cantidades, precio y moneda (D35, DB-05)

| Campo | Regla |
|---|---|
| `unit` | Lista cerrada: `unit` (unidad), `kg`, `g`, `l`, `ml`. Se amplía por migración [PROPOSAL, decisión 4] |
| `quantity_scale` | Decimales permitidos en la cantidad: 0 a 3 |
| `quantity_step` | `numeric(12,3)`, mayor que cero, con no más decimales que `quantity_scale`: `CHECK (quantity_step = trunc(quantity_step, quantity_scale))` |
| `price` | `numeric(14,4)`, cero o más, con no más decimales que la moneda: `CHECK (price = trunc(price, currency_minor_units))` |

**Cómo PostgreSQL garantiza los decimales del precio, sin consultar otra tabla en un `CHECK`.** Un `CHECK` solo ve la fila. Por eso cada producto y variante lleva `currency` y `currency_minor_units`, y dos foráneas aseguran que sean los correctos: [PROPOSAL, decisión 7]

1. `(tenant_id, currency)` → `tenants (id, currency)`: la moneda es la del comercio.
2. `(currency, currency_minor_units)` → `currencies (code, minor_units)`: los decimales son los de esa moneda.
3. El `CHECK` de `price` usa `currency_minor_units`. Con `CLP` (0), `100.25` falla y `100` pasa. También con una escritura directa de `saas_guard`.

| Propiedad | Cómo se cumple |
|---|---|
| Sin validación duplicada | `guard` no cuenta decimales. Copia moneda y decimales del comercio y traduce el error de `CHECK` o de foránea a GD010. La API solo valida que el precio sea un número decimal escrito como texto, sin conocer la moneda |
| Sin dependencias frágiles | Todo es declarativo: foráneas y `CHECK`, sin disparadores que lean otras tablas ni carreras con un cambio de moneda |
| Moneda fija | La moneda de un comercio no cambia: ningún rol recibe `UPDATE (currency)` en `tenants`, y un disparador `app.reject_currency_change()` lo rechaza con GD007, como en §3.2. Además, la foránea 1 impide cambiarla mientras haya productos |
| Decimales de una moneda fijos | La foránea 2, con `NO ACTION`, impide cambiar `minor_units` de una moneda en uso |
| Ampliable sin rediseño | Para una moneda con dos decimales basta una migración que inserte su fila. `numeric(14,4)` admite hasta 4 decimales y el `CHECK` ya los limita por moneda |

- El precio viaja en JSON como texto decimal, nunca como número de coma flotante.
- **Unidades:** el bloque 8 y los pedidos validarán cantidades por unidad, y la IA de Fase 3 no debe interpretar texto libre. ENT-003 §18 deja pendiente «unidades de medida y precisión decimal por categoría de producto». ENT-005, posterior, las fija por elemento vendible (D35). Este diseño sigue a ENT-005 y no inventa reglas por categoría. [INFERENCE] Queda abierto en §12.
- **Impuestos y redondeo:** no se tocan (O-004). El precio es el vigente que declara el comercio.

#### Migración de la moneda (aclaración A)

| Caso | Comportamiento |
|---|---|
| Moneda nula | No puede existir: `tenants.currency` ya es `NOT NULL` desde el bloque 4 [CODE] |
| Moneda distinta de `CLP` | La migración añade la foránea `tenants.currency → currencies`. PostgreSQL la valida contra **todas** las filas, porque las comprobaciones de integridad referencial no aplican RLS [DOC, PostgreSQL 18]. Si un comercio tiene otra moneda, la validación falla, **la migración entera se revierte y no cambia ningún dato**. No asigna monedas ni corrige nada: alguien decide qué hacer con ese comercio |
| Comercios nuevos | La plataforma indica la moneda al crearlos, como hoy. Debe existir en `currencies`; hoy, solo `CLP`. `guard.create_tenant` traduce el error de foránea a GD010. **Es un cambio en una función del bloque 6** |
| Comercios de prueba existentes | Las pruebas de base crean comercios con `CLP` [CODE]. La base de pruebas se recrea en cada pasada. La base local de desarrollo, si tuviera otra moneda, haría fallar la migración como arriba |

**Consecuencias en pruebas de bloques anteriores**, que se cambiarán al implementar: una prueba de migraciones de datos actualiza la moneda de los comercios a `USD` (`db/test/data-migrations.test.ts`) [CODE] y tendrá que usar otra columna. La lista cerrada de foráneas sin `tenant_id` de `db/test/isolation.test.ts` recibirá las foráneas hacia `currencies`.

### 3.5 Estado y publicación (ENT-006 D55)

| Dimensión | Valores | Efecto en Fase 1 |
|---|---|---|
| Estado del producto o la variante | `active`, `inactive` | Ninguno visible todavía. En Fase 2, «un producto no operativo no debe ofrecerse para nuevas compras» |
| Publicación del producto | Sí o no | Ninguno: no hay catálogo público. Solo se guarda |
| Estado de la categoría | `active`, `inactive` | Solo afecta a la categoría. **Desactivarla no desactiva sus productos**, que siguen vendibles. Se puede asignar un producto a una categoría inactiva (decisión 5) |

- **Pendiente para el catálogo público (aclaración E):** cómo se muestran los productos de una categoría inactiva lo decidirá el diseño del catálogo público de Fase 2. Fase 1 no lo anticipa.
- Las dimensiones son independientes: se puede publicar un producto inactivo y desactivar uno publicado.
- **Vendible en Fase 2:** producto directo activo, o variante activa de un producto activo. [INFERENCE]
- **Sin borrado:** ni rutas `DELETE` ni permiso `DELETE` en categorías, productos o variantes, para nadie, `guard` incluido (D34). El único `DELETE` es el de §3.3.

### 3.6 Normalización y unicidad de nombres (aclaración D)

| Regla | Cómo |
|---|---|
| Normalizar espacios | Sin espacios al principio ni al final, y cada grupo de espacios internos reducido a uno. `guard` normaliza; PostgreSQL lo exige con `CHECK (name = btrim(regexp_replace(name, '\s+', ' ', 'g')))`, así que una escritura directa sin normalizar falla |
| Categorías únicas por comercio | Índice único `(tenant_id, lower(name))` |
| Variantes únicas por producto | Índice único `(tenant_id, product_id, lower(name))` |
| Productos | Misma normalización, **sin unicidad** (decisión 5) |

**Límite:** `lower` sigue la intercalación de la base. Para letras sin acento y con los acentos habituales del español funciona como se espera; no se promete equivalencia entre `é` y `e`. [INFERENCE] La unicidad del SKU no tiene este límite, porque solo admite ASCII.

## 4. Permisos

Capacidades que ya existen en `packages/domain/src/permissions.ts`, sin cambiarlas: [CODE]

| Operación | Capacidad | Roles |
|---|---|---|
| Ver categorías, productos y variantes | `commerce.view` | Owner, Admin, Operator |
| Crear, modificar, activar y desactivar | `products.manage` | Owner, Admin |
| Publicar y retirar la publicación | `products.publish` | Owner, Admin |
| Visibilidad pública del comercio (decisión 8) | `tenant.configure` | Owner, Admin. Sensible; sin confirmación de identidad |

- `asMember` comprueba, como hoy: usuario, membresía y comercio activos; segundo factor del Owner; y capacidad. Registra la denegación según su lista de causas. [CODE]
- Cada función de `guard` vuelve a comprobar el rol con `guard.require_role`, que también exige membresía, usuario y comercio activos (D8). Una membresía suspendida a mitad de la petición no termina el cambio. [CODE para `require_role`]
- Ninguna operación de este bloque pide confirmar la identidad: la matriz no lo exige. No se añade ningún otro mecanismo de autorización.

## 5. Funciones de `guard`

| Función | Hace |
|---|---|
| `create_category`, `update_category`, `set_category_state` | Alta; nombre, descripción y orden; estado |
| `create_product` | Alta con su modalidad; si es directo, precio, unidad, reglas de cantidad y SKU opcional |
| `update_product` | Categoría, nombre, descripción; si es directo, precio, unidad, reglas y SKU. Recibe la modalidad esperada y rechaza con GD007 si no coincide (§3.2) |
| `set_product_state`, `set_product_publication` | Estado operativo; publicación |
| `create_variant`, `update_variant`, `set_variant_state` | Lo mismo para variantes |
| `set_tenant_visibility` | Solo si se aprueba la decisión 8 (§5.3) |

**Pasos de cada función**, en el orden del bloque 6:

1. `guard.lock_for_member`: bloqueos 1 a 3 de §5.1 y comercio del contexto.
2. Identificador de operación (§5.2): si ya figura en la auditoría, devuelve el resultado anterior.
3. `guard.require_role` con la capacidad de §4.
4. Bloqueos del catálogo, en el orden de §5.1. Compara la versión (GD004).
5. Escribe. Las restricciones de la base son la última barrera: sus errores se traducen a GD010 (valor no válido), GD016 (nombre o SKU en uso) o GD007 (cambio no permitido).
6. `guard.append_audit` (§6).

> **Corrección posterior (D-KIT-054, hallazgo A-02 de la auditoría separada de Fase 1):** los pasos 2 y 3 van en orden inverso. La decisión 8 del [diseño F1-B9](F1-B9-DISENO-AUDITORIA.md) (D-KIT-048) exige comprobar la autorización vigente antes de devolver el resultado de una operación ya hecha. El texto original se conserva como historia.

**Errores:** GD016 es nuevo: nombre o SKU ya en uso, mostrado como `state_conflict`, con `details.field` `sku` o `name`. Los demás ya existen.

**Instalación:** funciones nuevas de `guard` y un cambio en `create_tenant`; se regeneran sus huellas y se amplían las listas cerradas de catálogo y permisos de las pruebas del bloque 4.

### 5.1 Orden global de bloqueos (aclaración C)

Se extiende el orden único de F1-B4-D14 sin alterarlo: el catálogo ocupa la posición 4, la misma de invitaciones y autorizaciones de soporte, que nunca coinciden con él en una función. [PROPOSAL]

| Orden | Fila | Modo |
|:-:|---|---|
| 1 | Estado del actor | `FOR SHARE` |
| 2 | El comercio | `FOR NO KEY UPDATE` |
| 3 | Membresía del actor | `FOR NO KEY UPDATE` |
| 4a | Categoría | `FOR NO KEY UPDATE` si se cambia; `FOR KEY SHARE` si solo se referencia |
| 4b | Producto | `FOR NO KEY UPDATE` si se cambia; `FOR KEY SHARE` si solo se referencia |
| 4c | Variante | `FOR NO KEY UPDATE` |
| 4d | Fila de SKU | `FOR NO KEY UPDATE`, o la que tome el `INSERT` o `DELETE` |
| 5 | Cadena de auditoría del comercio | `FOR NO KEY UPDATE`, dentro de `append_audit` |

| Operación | Bloqueos, en orden |
|---|---|
| Crear, modificar o cambiar el estado de una categoría | 1, 2, 3, 4a (cambio), 5 |
| Crear un producto con categoría | 1, 2, 3, 4a (referencia), alta del producto, 4d si lleva SKU, 5 |
| Modificar un producto, también si cambia de categoría | 1, 2, 3, 4a de la categoría nueva (referencia), 4b (cambio), 4d si cambia el SKU, 5 |
| Estado o publicación de un producto | 1, 2, 3, 4b (cambio), 5 |
| Crear una variante | 1, 2, 3, 4b (referencia), alta de la variante, 4d si lleva SKU, 5 |
| Modificar o cambiar el estado de una variante | 1, 2, 3, 4b (referencia), 4c, 4d si cambia el SKU, 5 |
| Visibilidad del comercio | 1, 2 (el comercio ya está bloqueado), 3, 5 |

**Por qué no hay ciclos previsibles:**

- **El bloqueo 2 ordena todo el comercio.** Toda función de `guard` lo toma antes que cualquier fila del catálogo, así que dos escrituras del mismo comercio no llegan nunca a tener filas del catálogo a la vez. [CODE para `lock_for_member`; INFERENCE para la conclusión]
- **Entre comercios no hay filas compartidas** que se bloqueen al escribir: las foráneas impiden relaciones cruzadas. `currencies` solo recibe `FOR KEY SHARE`, que no choca entre sí.
- **Los bloqueos implícitos de las foráneas** (`FOR KEY SHARE` sobre la fila referenciada) no chocan con `FOR NO KEY UPDATE`. Por eso las funciones nunca usan `FOR UPDATE` y nunca cambian columnas de clave (`tenant_id`, `id`, `sale_mode`), que ningún rol puede actualizar. [DOC, PostgreSQL 18]
- **Las lecturas de `saas_app` no bloquean.** Las funciones de plataforma toman el comercio en la posición 2, también del orden aprobado.
- **Si algo espera más de lo previsto,** `limitLockWait` corta a los 5 segundos con conflicto, sin repetir. Un bloqueo mutuo que informe PostgreSQL se repite entero, hasta 3 veces, y se registra, como en el bloque 6. [CODE]

### 5.2 Identificador de operación e idempotencia (H4)

Hay que distinguir dos casos:

| Caso | Qué pasa | ¿Duplica? |
|---|---|---|
| **Repetición de la misma operación identificada.** El servidor genera un identificador por petición y lo reutiliza solo cuando él mismo repite la transacción: conexión perdida al confirmar o bloqueo mutuo (bloque 6, §3.4) | La función encuentra el identificador en la auditoría y devuelve el resultado anterior, sin cambiar nada | No |
| **Reintento independiente del cliente.** Ha perdido la respuesta y vuelve a enviar la petición | Es otra petición, con **otro identificador**. El servidor no puede saber que es la misma | En altas, **sí**: puede crear dos categorías, productos o variantes. En cambios y estados, no: la segunda llega con una versión anticuada y recibe `409` |

**Lo que garantiza el identificador del servidor:** que la operación no se aplique dos veces aunque la transacción se repita. **Lo que no garantiza:** nada sobre peticiones distintas del cliente. El diseño no ofrece esa garantía en las altas, y no la afirma. [PROPOSAL, decisión 10]

**Dos ejecuciones simultáneas de la misma operación identificada** (por ejemplo, un reintento por conexión perdida mientras la primera aún confirma):

1. Ambas esperan en el bloqueo 2. La segunda continúa solo cuando la primera termina.
2. En `READ COMMITTED`, cada consulta de una función `VOLATILE` usa una imagen nueva [DOC]: la segunda ve el registro de auditoría que confirmó la primera y devuelve su resultado. Si la primera se revirtió, no hay registro y la segunda la ejecuta.
3. **Respaldo:** el índice único `audit_logs_operation_idx (operation_id, action, result, chain_id)` impide dos registros con la misma operación. Si algo saltara los pasos anteriores, la segunda falla entera, sin dejar el cambio. [CODE]

No se adelanta el sistema de idempotencia de Fase 2: ENT-006 D47 lo exige para pedidos, webhooks, ajustes de inventario, mensajes, aprobaciones y cancelaciones, no para altas del catálogo. Revisado: no hay contradicción normativa que obligue a incluirlo. [DOC]

### 5.3 Visibilidad pública del comercio (H3)

Solo si se aprueba la decisión 8.

| Aspecto | Definición |
|---|---|
| Ruta | `POST /api/v1/tenants/{id}/visibility`, cuerpo `{ "is_public": true \| false }`, con `If-Match` de la versión del comercio. Responde el comercio con `is_public` y su `ETag` nuevo |
| Capacidad | `tenant.configure`, sin cambiar la matriz. Owner o Admin. El Owner necesita su segundo factor, como en todo el comercio |
| Protección de operación sensible | La que el bloque 6 ya aplica a la configuración del comercio: bloqueos 1 a 3 de F1-B4-D14 y nueva comprobación dentro de la función con `require_role`. Sin confirmación de identidad, porque la matriz no la pide para esta capacidad. Ningún mecanismo nuevo |
| Función | `guard.set_tenant_visibility(actor, is_public, version, operación, petición)`: pasos de §5, con la versión de `tenants`. Versión anticuada: GD004 y `409`. Valor igual al actual: devuelve la versión actual, sin cambiar nada ni auditar |
| Concurrencia | La versión es la del comercio, compartida con nombre y zona horaria: un cambio de nombre posterior a la lectura invalida la petición. Es el mismo recurso y el mismo `ETag` del bloque 6 |
| Permisos de base | `saas_guard` recibe `UPDATE (is_public)` en `tenants`. Ningún otro rol |
| Auditoría | Acción `tenant.visibility_changed`; objeto `tenant` y su identificador; actor, operación y petición; contexto `{ "version": nueva, "is_public": { "from": antes, "to": después } }`. Si la auditoría falla, la visibilidad no cambia |
| Plataforma y soporte | No pueden cambiarla |

**Compatibilidad:**

- Con ENT-006 D55: D55 separa estado y publicación de **productos**. La visibilidad del comercio es la otra separación que pide PHASE_1_PLAN: «visibilidad pública del comercio, separada de su estado operativo». Un comercio suspendido no puede establecer contexto (D8), así que tampoco cambiar su visibilidad.
- Con el bloque 6: misma capacidad, mismos bloqueos, misma auditoría encadenada y mismo control de versión que `update_tenant`.
- **Efecto real en Fase 1:** ninguno visible. `access.enter_by_slug` ya exige `is_public` [CODE], pero ninguna ruta lo usa [CODE]. Antes de la primera ruta pública, Fase 2 debe añadir el rol de solo lectura limitado a lo publicado (riesgo 9 del bloque 4), porque con el contexto de un comercio `saas_app` ve todo su catálogo.

## 6. Auditoría (H5)

Cada escritura deja un registro en la cadena del comercio, como en el bloque 6. ENT-005 §4.6 pide «contexto minimizado» y ENT-009 §12.4 fija lo que debe identificarse.

| Contenido | Se guarda |
|---|---|
| Actor, acción, objeto (tipo e identificador), operación, petición, fecha | Siempre |
| Versión nueva del registro | Siempre |
| **Nombres** de los campos que cambiaron, por ejemplo `["price", "name"]` | En altas y modificaciones |
| **Valores** de precio, nombre, descripción, unidad, reglas de cantidad, SKU, orden y categoría | **Nunca**, ni antes ni después |
| Valor anterior y nuevo del **estado** (`active`/`inactive`), de la **publicación** y de la **visibilidad** del comercio | Sí, como excepción (ver abajo) |

**Acciones:** `category.created`, `category.updated`, `category.state_changed`, `product.created`, `product.updated`, `product.state_changed`, `product.publication_changed`, `variant.created`, `variant.updated`, `variant.state_changed` y, con la decisión 8, `tenant.visibility_changed`.

**Compatibilidad de la excepción con D31.** D31 dice: «Precio vigente y snapshots históricos, sin historial general de precios». Prohíbe un historial de **precios**; no trata del estado ni de la publicación, que no son precios ni datos comerciales libres. Por eso no se ve contradicción. [INFERENCE] Como D31 no lo dice de forma expresa, la excepción **no se da por aprobada**: es parte de la decisión 9. Si no se aprueba, también el estado se registra solo como «campo cambiado».

**Por qué no se guardan los demás valores:** guardar precios convertiría la auditoría en un historial de precios, que D31 excluye, y ENT-005 §4.6 dice que la auditoría «no reemplaza el historial comercial». Para Fase 2 basta el snapshot de cada pedido.

Si la auditoría falla, el cambio se revierte: comparten transacción.

**Coste aceptado:** las escrituras de un mismo comercio se hacen de una en una (§5.1). Para un comercio local es aceptable; una carga masiva no está en Fase 1. [INFERENCE]

## 7. Lecturas

`saas_app` lee las tablas con RLS, mediante Kysely y parámetros. [CODE para el patrón]

| Lista | Paginación | Filtros |
|---|---|---|
| Categorías | Sin paginar, hasta 500, por `display_order` y nombre | Estado |
| Productos | Por cursor (ENT-006 D46), por nombre e identificador, hasta 100 por página | Categoría, estado, publicación, modalidad y texto en el nombre o el SKU |
| Variantes de un producto | Sin paginar, hasta 200, por nombre | Estado |

- El texto se busca con `ILIKE`, como parámetro, escapando `%`, `_` y `\`. Nunca se construye SQL con lo que escribe el usuario (condición R1).
- El cursor lleva solo nombre e identificador. Con un cursor de otro comercio no se ve nada, porque RLS filtra antes.
- **Soporte y plataforma no leen el catálogo:** `saas_support` y `saas_platform` no tienen permisos sobre estas tablas. Añadir un grupo «catálogo» al soporte cambiaría el diseño aprobado de 6B, y no se propone.

## 8. Rutas

Bajo `/api/v1/tenants/{tenant_id}` (ENT-006 D53 y D56). Contratos Zod estrictos: un campo desconocido es un error (D42).

| Ruta | Capacidad |
|---|---|
| `GET`, `POST …/categories` | Ver; gestionar |
| `GET`, `PATCH …/categories/{id}` | Ver; gestionar |
| `POST …/categories/{id}/activate`, `…/deactivate` | Gestionar |
| `GET`, `POST …/products` | Ver; gestionar |
| `GET`, `PATCH …/products/{id}` | Ver; gestionar. El `GET` incluye sus variantes. El `PATCH` admite `sale_mode` solo para comprobarlo: si difiere del guardado, `409` (§3.2) |
| `POST …/products/{id}/activate`, `…/deactivate` | Gestionar |
| `POST …/products/{id}/publish`, `…/unpublish` | Publicar |
| `GET`, `POST …/products/{id}/variants` | Ver; gestionar |
| `GET`, `PATCH …/products/{id}/variants/{variant_id}` | Ver; gestionar |
| `POST …/products/{id}/variants/{variant_id}/activate`, `…/deactivate` | Gestionar |
| `POST …/visibility` (del comercio) | Configurar el comercio; solo con la decisión 8 (§5.3) |

- `PATCH` y los cambios de estado exigen `If-Match` con la versión leída. Si está anticuada: `409 concurrency_conflict` (ENT-006 D60). Las respuestas llevan `ETag`.
- Un identificador de otro comercio, o una variante de otro producto en la ruta, responde `404 not_found`, sin decir si existe.
- Las altas no aceptan clave de idempotencia del cliente (§5.2).

## 9. Orden de trabajo

Una sola parte, con un commit por unidad verificable:

1. Migración `0006_catalog.sql`: monedas, tablas, foráneas, disparadores, RLS, permisos y cambios en `tenants`.
2. Funciones de `guard`, cambio en `create_tenant`, huellas y listas cerradas.
3. `packages/db/src/catalog.ts` y contratos en `packages/contracts/src/catalog.ts`.
4. Rutas en `apps/api`.
5. Pruebas, ajuste de las dos pruebas anteriores afectadas (§3.4), documentación y evidencia.

**Estimación:** unas 6 horas de agente; con el margen de 2,6 a 3,8, de 16 a 23 horas, sin contar la revisión del usuario. Sube respecto de la revisión 1 por los disparadores, las foráneas de moneda y los criterios nuevos.

## 10. Decisiones que necesito

**Las once están aprobadas por el usuario (D-KIT-037)**, tal como se recomiendan en la tabla, incluida la excepción de la 9 (estado, publicación y visibilidad con valor anterior y nuevo). Aprobarlas no autoriza la implementación. Las once conservan su número y su recomendación. La revisión 2 aclara varias, sin cambiar su sentido. Las decisiones ya aprobadas en que se apoyan son la decisión 10 del bloque 6 (D-KIT-031), F1-B4-D14, D8 del bloque 4 y la matriz de ENT-006 §4.3.

| # | Decisión | Recomendación | Si no se aprueba | Revisión 2 |
|---|---|---|---|---|
| 1 | Escrituras del catálogo solo por funciones de `guard`, con auditoría; `saas_app` solo lee (§2) | Sí | `saas_app` recibe `INSERT` y `UPDATE` y la auditoría queda a cargo de la API | Aclarada: `saas_guard` recibe `DELETE` solo en `catalog_skus`, para quitar un SKU |
| 2 | Modalidad de venta fija al crear el producto (§3.2) | Sí | Hay que diseñar el cambio de modalidad y, en el bloque 8, el traslado del inventario | Aclarada (H1): permisos por columna, disparador y comprobación en `update_product` |
| 3 | SKU en una tabla propia, solo en elementos vendibles (§3.3) | Sí | Disparadores con bloqueos para comprobar dos tablas, o SKU también en productos con variantes | Aclarada (B): definición completa |
| 4 | Formato de SKU, comparación sin mayúsculas, lista cerrada de unidades y escala de 0 a 3 (§3.3 y §3.4) | Sí | Indicar otro formato u otras unidades | Sin cambios |
| 5 | Nombres únicos: categorías por comercio y variantes por producto; productos sin esa regla. La categoría inactiva no afecta a sus productos (§3.5 y §3.6) | Sí | Se admiten duplicados | Aclarada (D y E): normalización e índices; la presentación pública queda para Fase 2 |
| 6 | Imágenes fuera de Fase 1, hasta decidir el almacenamiento (P-001) | Sí | Guardar una referencia de texto exige validar URLs ajenas | Sin cambios |
| 7 | Moneda fija al crear el comercio; `app.currencies` solo con CLP y foránea desde `tenants`. Cambia una tabla y una función de bloques anteriores (§3.4) | Sí | Indicar otras monedas, o validar el precio sin conocer sus decimales | **Ampliada** (H2 y A): moneda y decimales copiados en cada precio y comprobados por foráneas; disparador en `tenants`; cambio en `create_tenant`; dos pruebas anteriores que ajustar. Cambia más que en la revisión 1 |
| 8 | Visibilidad pública del comercio, solo como dato, sin catálogo público (§5.3) | Sí: PHASE_1_PLAN la sitúa en Fase 1 | Queda para Fase 2 | Aclarada (H3): ruta propia, versión, auditoría y pruebas. **Cambia la ruta:** operación explícita en vez de un campo del `PATCH` |
| 9 | Auditoría con nombres de campos, sin valores, salvo estado, publicación y visibilidad (§6) | Sí | La auditoría guarda precios; o, si se rechaza solo la excepción, tampoco guarda el estado | Aclarada (H5). La excepción queda explícitamente pendiente |
| 10 | Sin clave de idempotencia del cliente en las altas del catálogo (§5.2) | Sí | Hay que adelantar los registros de idempotencia de Fase 2 (P-016) | Aclarada (H4): qué garantiza y qué no el identificador del servidor |
| 11 | Revisión humana antes de integrar en `main`, aunque el plan diga «No», porque el bloque añade políticas RLS y CLAUDE.md la exige | Sí | Se integra con CI y evidencia, sin revisión | Sin cambios |

### 10.1 Compatibilidad con lo aprobado

- No cambia el stack, los roles de base de datos, la matriz de permisos ni el modelo multi-tenant.
- La decisión 7 toca el bloque 4 (`tenants`) y el bloque 6 (`create_tenant`). Las bases son locales y de prueba; la migración no borra ni corrige datos.
- La decisión 1 mantiene la idea central del bloque 6. No amplía `saas_resolver` (D13), `saas_support` ni `saas_platform`.
- **No se ha encontrado ninguna decisión que necesite aprobación adicional por contradicción normativa.** Las tensiones que quedan abiertas están en §12.

## 11. Criterios de aceptación

Todos `PENDING`: se ejecutarán cuando se autorice la implementación. Contra PostgreSQL 18, con dos comercios A y B, los roles de §2.1 y las rutas reales. **Evidencia común:** salida de Vitest con el nombre de cada prueba, guardada en la evidencia del bloque, y, cuando se indica, el resultado de la consulta al catálogo del sistema.

Tipos: **PG** restricciones y relaciones; **RLS**; **GU** funciones de `guard`; **API** rutas y contratos; **CC** concurrencia y bloqueos; **AU** auditoría transaccional; **PE** permisos y suspensión.

| ID | Tipo | Condición | Rol y comercio | Operación | Resultado esperado | Evidencia |
|---|---|---|---|---|---|---|
| B7-01 | PG, RLS | El esquema es el revisado | Superusuario, solo para leer el catálogo del sistema | Comparar tablas, políticas, permisos por columna, disparadores e índices con la lista cerrada | `ENABLE` y `FORCE` en las tablas con comercio; solo `tenant_isolation` (`saas_app`, `SELECT`) y `guard_access`; `saas_app` solo `SELECT`; `saas_guard` con escritura por columna y `DELETE` solo en `catalog_skus`; nadie con `UPDATE` en `sale_mode`, `currency`, `currency_minor_units`, `tenant_id` ni `id`; los dos disparadores nuevos presentes y activos; nada para `saas_support`, `saas_platform`, `saas_resolver`, `saas_worker` ni `saas_auth`. Una diferencia es FAIL | Prueba y salida de la consulta |
| B7-02 | RLS | `saas_app` solo ve su comercio y no escribe | `saas_app`; contexto A, luego sin contexto | `SELECT`, `INSERT`, `UPDATE` y `DELETE` en las tablas del catálogo | Con A: solo filas de A. Sin contexto: ninguna. Toda escritura: error de permisos | Prueba |
| B7-03 | RLS | `FORCE` alcanza al dueño | `saas_owner` | `SELECT` e `INSERT` en las tablas del catálogo | Cero filas; el `INSERT` lo rechaza RLS. No se presenta como prueba frente a un superusuario | Prueba |
| B7-04 | PG | Ninguna relación cruza comercios | `saas_guard` directo | Producto de A con categoría de B; variante de A en producto de B; SKU de A hacia un producto o una variante de B; producto de A con moneda de otro comercio | Error de foránea en cada caso | Prueba |
| B7-05 | PG | Modalidades excluyentes | `saas_guard` directo | Variante en producto directo; producto directo sin precio o sin unidad; producto con variantes con precio | Error de foránea o de `CHECK` | Prueba |
| B7-06 | PG | `sale_mode` inmutable en PostgreSQL (H1) | `saas_guard` directo; rol de sonda con `UPDATE (sale_mode)` y política propia, en una transacción revertida; superusuario solo para comprobar que el disparador se ejecuta | `direct` → `variants` y `variants` → `direct`, con y sin variantes y SKU; también con `INSERT ... ON CONFLICT DO UPDATE` | `saas_guard`: error de permisos. Sonda: GD007 del disparador. Ninguna fila cambia. El catálogo queda igual tras revertir | Prueba |
| B7-07 | GU, API | `update_product` rechaza el cambio de modalidad (H1) | Owner de A | `PATCH` con `sale_mode` distinto en ambos sentidos; llamada directa a la función con otra modalidad | `409` / GD007; nada cambia ni se audita. Con el mismo valor, el cambio pasa | Prueba |
| B7-08 | PG | Decimales del precio según la moneda (H2) | `saas_guard` directo | Precio `100.25` en CLP; `100`; negativo; `currency_minor_units` distinto del de la moneda; otra moneda que la del comercio | `100.25`, negativo y desajustes: error de `CHECK` o de foránea. `100`: pasa | Prueba |
| B7-09 | PG | Ampliable a monedas con decimales sin rediseño (H2) | Superusuario prepara, en una transacción revertida, la moneda de prueba `XTS` con 2 decimales y un comercio con ella; `saas_guard` escribe | Precios `100.25` y `100.255` | `100.25` pasa; `100.255` falla. Tras revertir, el catálogo queda igual | Prueba |
| B7-10 | GU, API | Precio rechazado por la aplicación sin validar dos veces (H2) | Admin de A | `POST` de producto y de variante con `"100.25"` en CLP | `400 validation_error` (GD010), procedente del `CHECK` | Prueba |
| B7-11 | PG | Moneda del comercio fija (H2) | `saas_guard` directo; rol de sonda con `UPDATE (currency)`, en transacción revertida | Cambiar `tenants.currency` con y sin productos | Error de permisos; sonda: GD007; con productos, además, la foránea | Prueba |
| B7-12 | PG | Migración de moneda segura (A) | Base de pruebas desechable, con el migrador | Aplicar la migración con un comercio en `USD`; también con todos en `CLP`. Intentar una moneda nula | Con `USD`: falla, se revierte entera y los datos son idénticos a los previos. Con `CLP`: aplica. Nula: `NOT NULL` lo impide | Prueba y recuento antes y después |
| B7-13 | GU | Comercios nuevos solo con monedas listadas (A) | Administrador de plataforma | Crear comercio con `XYZ` y con `CLP` | `XYZ`: GD010, sin comercio ni auditoría. `CLP`: se crea | Prueba |
| B7-14 | PG | Filas de SKU siempre completas (B) | `saas_guard` directo | Producto y variante a la vez; ninguno; `product_id` sin `product_mode`; `product_mode` distinto de `direct`; producto con variantes; caracteres no permitidos; escribir `sku_key` | Error en cada caso | Prueba |
| B7-15 | GU, API | Reglas del SKU (D36) | Admin de A; Admin de B | Repetido en productos, en variantes y entre ambos, con distinta mayúscula; el mismo en B; quitar y reutilizar; desactivar y reutilizar | Repetido: GD016 / `409`. En B: permitido. Quitado: libre. Desactivado: ocupado | Prueba |
| B7-16 | PG | Nombres normalizados y únicos en la base (D) | `saas_guard` directo | Categoría con espacios al borde o dobles; `Bebidas` y `bebidas` en A; la misma en B; variantes repetidas en un producto y en dos productos; dos productos con el mismo nombre | Sin normalizar: `CHECK`. Repetidos en el mismo ámbito: índice único. En otro comercio u otro producto: pasa. Productos repetidos: pasa | Prueba |
| B7-17 | GU | Valores de cantidad (D35) | Admin de A | Escala fuera de 0 a 3; incremento con más decimales que la escala; incremento cero; unidad fuera de la lista | GD010 / `400` | Prueba |
| B7-18 | API | Identificadores de otro comercio | Owner de A | Rutas de A con categoría, producto, variante y cursor de B | `404` sin datos de B; ninguna fila cambia | Prueba |
| B7-19 | API | Variante de otro producto | Owner de A | Variante de P2 bajo la ruta de P1 | `404` | Prueba |
| B7-20 | PE | Matriz de permisos | Owner, Admin, Operator, sin sesión, membresía suspendida, usuario suspendido, comercio suspendido, Owner sin segundo factor | Cada ruta de §8 | Según §4. Denegado: `401`, `403` o `404`, ninguna fila cambia y la denegación queda registrada según `asMember` | Prueba |
| B7-21 | PE, CC | Suspensión a mitad de la operación | Admin de A; otra conexión suspende | Con conexiones controladas: suspender la membresía, el usuario o el comercio después de la entrada y antes de la función | GD003; nada cambia ni se audita | Prueba |
| B7-22 | CC | Versión anticuada | Dos Admin de A | Dos cambios con la misma versión sobre un producto, una variante y una categoría | El segundo, `409`; no sobrescribe | Prueba |
| B7-23 | CC | Mismo SKU a la vez | Dos Admin de A | Dos altas con el mismo SKU, con el orden fijado por conexiones controladas | Una pasa; la otra, GD016; nada a medias | Prueba |
| B7-24 | CC, GU | Misma operación identificada dos veces a la vez (H4) | `saas_app` en dos conexiones con el mismo identificador | La primera queda sin confirmar mientras la segunda espera; luego se confirma. Se repite revirtiendo la primera | Confirmada: un registro, un registro de auditoría y la segunda devuelve el mismo resultado. Revertida: la segunda lo crea | Prueba |
| B7-25 | API | Límite del reintento independiente (H4) | Admin de A | Dos `POST` iguales de producto sin SKU; luego con el mismo SKU | Sin SKU: dos productos (comportamiento documentado). Con SKU: el segundo, `409` | Prueba |
| B7-26 | CC | Orden de bloqueos sin ciclos (C) | Pares de conexiones de A, con orden controlado en ambos sentidos | Cambiar categoría y crear producto en ella; modificar producto y crear variante; cambiar SKU y modificar variante; visibilidad y nombre del comercio | Ningún bloqueo mutuo; cada una termina o recibe `409`; la espera ocurre en la fila del comercio | Prueba y `pg_locks` durante la espera |
| B7-27 | AU | Contenido de la auditoría (H5) | Admin de A | Cada acción de §6 con precio, nombre, descripción y SKU reconocibles | Un registro por acción con actor, objeto, operación, petición, versión y campos cambiados. Ningún valor comercial aparece en el registro. Estado, publicación y visibilidad con `from` y `to`, si se aprueba la excepción | Prueba que busca los valores en el texto de la auditoría |
| B7-28 | AU | Auditoría en la misma transacción | Admin de A | Cada acción con la escritura de auditoría fallando, con la técnica de B6-16 | Nada cambia | Prueba |
| B7-29 | GU, PE, AU | Visibilidad del comercio (H3), si se aprueba la decisión 8 | Owner, Admin, Operator, membresías y usuario suspendidos, Owner sin segundo factor, plataforma | Cambiar con versión correcta, sin `If-Match`, con versión anticuada, con el mismo valor y con la auditoría fallando | Owner y Admin: cambia y audita `tenant.visibility_changed`. Operator: `403`. Sin `If-Match`: `400`. Anticuada: `409`. Mismo valor: sin cambio ni registro. Auditoría fallando: sin cambio. Plataforma: sin ruta ni permiso | Prueba |
| B7-30 | API | Estado y publicación | Admin de A | Todas las combinaciones; intento de `DELETE` | Independientes; `DELETE` no existe | Prueba |
| B7-31 | API | Listas | Operator de A | Paginación, filtros, límite y texto con `%`, `_` y `\` | Resultados correctos; comodines buscados como texto | Prueba |
| B7-32 | API | Contratos estrictos | Admin de A | Campos desconocidos o tipos erróneos; precio como número | `400 validation_error` | Prueba |
| B7-33 | RLS | Soporte y plataforma sin catálogo | `saas_support` con una autorización activa de cada grupo; `saas_platform` | `SELECT` en las tablas del catálogo | Error de permisos | Prueba |
| B7-34 | API | Límites del repositorio | — | Prueba de límites y lint | Sin SQL construido, sin `sql.raw`, sin `set_config` fuera de lo permitido; ninguna ruta usa `bySlug` | Prueba |

### 11.1 Pruebas según D-KIT-034

Tal como dice la regla, sin cambiarla:

- **En cada cambio:** solo las pruebas de los archivos afectados. Antes de cada commit de código, `pnpm check`.
- **Al cerrar el bloque:** una pasada completa de `pnpm test:db` y `pnpm check` en una copia limpia en Linux. **Tres pasadas de `pnpm test:db`**, porque el bloque cambia RLS, bloqueos y transacciones.
- **Defectos intencionales,** solo en código crítico. Nuevos: quitar `FORCE` o una política; aflojar una foránea compuesta o la de moneda; quitar el disparador de modalidad o el de moneda; conceder `UPDATE (sale_mode)` o escritura a `saas_app`; quitar `require_role`; saltarse la versión; auditar fuera de la transacción; saltarse la búsqueda del identificador de operación. Antiguos cuyo código o función SQL cambie: los de `create_tenant` y la prueba de aislamiento y, con la decisión 8, los de configuración del comercio. Formato de SKU, unidades y textos: bastan las pruebas normales.
- El ejecutor se detiene en el primer fallo de cada defecto; si hay que repetir, solo los afectados. Las pruebas largas, en segundo plano. Un fallo se investiga siempre. La evidencia indica qué se ejecutó, qué se omitió y por qué.
- No se repiten pruebas completas de bloques anteriores fuera de la pasada de `pnpm test:db`, que ya las incluye.

## 12. Riesgos residuales y puntos abiertos

| Riesgo o punto | Mitigación | Queda |
|---|---|---|
| Hasta el bloque 8, un elemento vendible no tiene inventario (DB-04) | El bloque 8 crea el inventario de los elementos existentes en su migración | Solo en local, entre bloques |
| Reintento independiente de un alta duplica el registro | Visible; se desactiva; el SKU no se duplica | Sí, aceptado si se aprueba la decisión 10 |
| Escrituras de un comercio en serie | Volumen bajo en comercios locales | Medir antes de cargas masivas |
| SQL arbitrario en `saas_app` podría llamar a las funciones en nombre de otro usuario | Riesgo 1 del bloque 4, aceptado con condiciones; las reglas no se pueden saltar | Igual que en el bloque 6 |
| Superusuario, o dueño de las tablas con una migración: pueden desactivar disparadores y restricciones | Lista cerrada del catálogo; huellas de las funciones | **No se afirma protección frente a ellos** |
| ENT-003 §18 deja pendientes las unidades «por categoría de producto»; ENT-005 D35 las fija por elemento vendible | El diseño sigue a ENT-005 y lo decide el usuario en la decisión 4 | Abierto hasta esa decisión |
| D31 no trata expresamente el estado y la publicación en la auditoría | Excepción dentro de la decisión 9 | Abierto hasta esa decisión |
| Monedas distintas de CLP | Se añaden por migración | Fuera de Fase 1 |
| Comparación de nombres con acentos (§3.6) | Se documenta el límite | Sí |
| Antes de la primera ruta pública, `saas_app` con contexto ve todo el catálogo del comercio | Rol de solo lectura limitado a lo publicado (riesgo 9 del bloque 4) | Fase 2 |

## 13. Historial

| Revisión | Fecha | Cambio |
|---|---|---|
| 1 | 2026-12-12 | Primera versión, autorizada solo como diseño (D-KIT-036) |
| 2 | 2026-12-13 | Corrección de los hallazgos H1 a H5 y las aclaraciones A a F de la revisión del usuario: modalidad inmutable en PostgreSQL (§3.2); decimales del precio comprobados por foráneas y `CHECK` (§3.4); migración de moneda (§3.4); definición completa de `catalog_skus` (§3.3); normalización y unicidad de nombres (§3.6); orden de bloqueos por operación (§5.1); alcance real del identificador de operación (§5.2); visibilidad del comercio (§5.3); contenido de la auditoría (§6); roles de las pruebas (§2.1); criterios B7-01 a B7-34. Decisiones sin aprobar |
| 2 | 2026-12-13 | El usuario aprobó las once decisiones de §10 (D-KIT-037). Sin cambios en el diseño. La implementación sigue sin autorizar |
| 2 | 2026-12-13 | Implementación autorizada (D-KIT-038) y hecha. Lo que se decidió al implementar está en §14, pendiente de revisión |
| 2 | 2026-12-13 | El usuario aprobó las elecciones de §14 (D-KIT-039). La integración en `main` sigue sin autorizar |
| 2 | 2026-12-13 | El usuario autorizó integrar el bloque 7 en `main` (D-KIT-040) |

## 14. Elecciones de implementación

**Aprobadas por el usuario (D-KIT-039).** Ninguna cambia una decisión aprobada. La primera corrige un error del propio diseño.

| # | Elección | Motivo | Diferencia con el diseño |
|:-:|---|---|---|
| 1 | **La foránea de `tenants.currency` hacia `currencies` se añade con el procedimiento de migración de datos** (`0007_tenant_currency.sql`, `@data-migration` y `@foreign-key`), no con un `ALTER TABLE` en `0006` | §3.4 A decía que al añadir la foránea PostgreSQL valida todas las filas porque la integridad referencial no aplica RLS. **Es incorrecto para este proyecto:** el migrador rechaza `ALTER TABLE ... FOREIGN KEY` desde el bloque 4 (B4-23), porque con `FORCE` la comprobación no garantiza ver todas las filas. El procedimiento ya aprobado cuenta, con políticas de lectura temporales, las filas que no cumplirían; si hay alguna, se detiene y revierte | El resultado es el que pedía §3.4: con un comercio en `USD` falla, se revierte entera y los datos quedan iguales; con todos en `CLP` se aplica. Lo prueba B7-12 contra una base nueva con el migrador real. Cambia el mecanismo, no el comportamiento |
| 2 | **Nombre o SKU en uso con dos códigos de error:** `name_in_use` y `sku_in_use`, ambos `409 state_conflict` | El formato común de error tiene `details`, una lista de `{path, issue}` que hoy solo se llena con los errores del contrato; los errores de dominio la envían vacía. Llenarla para GD016 obligaba a cambiar `DomainError` y su traducción, comunes a la API y la plataforma. Dos códigos dan la misma información sin tocar lo común | §5 decía `details.field` con `sku` o `name`. GD016 lleva `sku` o `name` en el `DETAIL` de PostgreSQL, y `withRetries` elige el código |
| 3 | **Un cambio sin diferencias** devuelve la versión actual, sin subirla, sin escribir y sin auditar, en categorías, productos, variantes, estado y publicación | Evita registros vacíos y versiones que suben sin cambio. Es lo que §5.3 definía para la visibilidad, aplicado a todo | Se generaliza la regla de §5.3 |
| 4 | **Las funciones de modificación reciben los valores completos.** La API combina lo que llega en el `PATCH` con la fila actual, en la misma transacción, y la función compara la versión | Una sola forma de llamar a cada función, sin parámetros «sin cambio». La versión impide pisar un cambio ajeno | Detalle no tratado en el diseño |
| 5 | **`currencies` solo la lee `saas_guard`** (política `reference_read`). `saas_app` no la lee: la moneda le llega en cada producto y variante | Nada de la API necesita la tabla | Detalle no tratado en el diseño |
| 6 | **La búsqueda por texto incluye el SKU de las variantes:** devuelve el producto padre | Quien busca un SKU de variante espera encontrar su producto | §7 decía «nombre o SKU» |
| 7 | **Un cursor mal formado responde `400 invalid_cursor`.** El cursor es `base64url` de `[nombre, id]`, validado antes de usarlo | Nunca llega a SQL un valor sin validar | Detalle no tratado en el diseño |
| 8 | **Precio e incremento se devuelven como texto,** redondeados a los decimales de la moneda y a la escala | No se pierden decimales en JSON; `1990` y no `1990.0000` | Detalle no tratado en el diseño |
| 9 | **Regla nueva en la prueba de límites:** ninguna ruta usa `bySlug` ni `enter_by_slug`, salvo su definición en `packages/db` | Es la condición de B7-34 y de §5.3: con el contexto del comercio, `saas_app` ve todo su catálogo hasta que Fase 2 cree el rol público | Concreta B7-34 |
| 10 | **El estado de un comercio, usuario o membresía suspendidos se prueba por la ruta aceptando `401`, `403` o `404`** | Es lo que dice B7-20. El código exacto lo deciden `asMember` y la sesión, ya probados en los bloques 5 y 6 | Ninguna |
