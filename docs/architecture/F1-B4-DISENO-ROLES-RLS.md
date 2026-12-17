# Diseño — Roles, privilegios y aislamiento en PostgreSQL

- Estado: revisión 6. La 5 fue aceptada por el usuario como base documental, con los ajustes de cierre de la decisión 8. **Decisiones 1 a 8 y 11 a 14 aprobadas**; 9 y 10, diferidas (§11). Fase 1, bloque 4. **Revisión 6: pasos 2 a 5 implementados y probados en local; integración autorizada por el usuario** (D-KIT-025 y D-KIT-026); cambios en §13.6 y resultados en la [evidencia](../evidence/F1-b4-20261212-aislamiento.md).
- Fecha: 2026-12-12
- Base aprobada: [ADR-0003](../decisions/adr/ADR-0003-aislamiento-roles.md) (P-019) y [ADR-0002](../decisions/adr/ADR-0002-datos-migraciones.md) (P-024)
- Fuentes: ENT-001 D01 a D05, §4, §5, §7 y §8; ENT-004 §8; ENT-005 §4, §6 y §11; ENT-006 §3.3, §4 y §8; ENT-009 §3, §9, §11.3 y §12; ENT-007 §6.2
- Cambios y trazabilidad: §13

El texto de §1 a §11 es el diseño aprobado antes de implementar y conserva su redacción, salvo lo indicado en §13.6. El SQL vigente está en `db/`.

**Origen de cada punto:** **[A]** requisito aprobado o exigido por un ENT; **[D]** derivación técnica necesaria; **[N]** decisión o supuesto nuevo, que no procede de un ENT. La etiqueta indica el origen, no el estado: un punto **[N]** sigue pendiente salvo que lo cubra una decisión aprobada de §11.

**Base de cada afirmación técnica:** **[DOC]** documentación oficial o fuente normativa; **[CODE]** leído en el código, sin ejecutar; **[INFERENCE]** deducción sin comprobar; **[TEST-RESULT]** prueba ejecutada.

## 1. Idea central

1. La aplicación se conecta con un rol que no es dueño de nada y no puede saltarse RLS. [A]
2. Cada operación sobre datos de un comercio ocurre en una transacción. Su primera instrucción llama a una función de entrada, que comprueba el acceso y fija el comercio en un solo paso. [D]
3. Las políticas comparan el `tenant_id` de cada fila con ese comercio. Sin él, no hay filas. [A]
4. Al terminar la transacción, el contexto desaparece. [A]

**Límite:** RLS no impide que alguien capaz de ejecutar SQL arbitrario con las credenciales de `saas_app` cambie de comercio. Ver §9.

## 2. Roles

Ninguno tiene `SUPERUSER`, `BYPASSRLS`, `CREATEDB`, `CREATEROLE` ni `REPLICATION`. Los nombres están aprobados (decisión 5); eso no autoriza a crear los roles. [D; nombres N]

| Rol | Conexión | Responsabilidad | Origen | Se crea en |
|---|:-:|---|:-:|---|
| `saas_owner` | No | Dueño de tablas, políticas y colas | A | Bloque 4 |
| `saas_migrator` | Sí | Comando de migraciones. Solo puede asumir `saas_owner` | A | Bloque 4 |
| `saas_resolver` | No | Dueño de las funciones de entrada. **Ningún rol puede asumirlo** | D | Bloque 4 |
| `saas_app` | Sí | API: panel, catálogo y webhooks | A | Bloque 4 |
| `saas_worker` | Sí | Tareas en segundo plano | N | Bloque 4 |
| `saas_auth` | Sí | Better Auth, solo en el esquema `auth` | N | Bloque 5 |
| `saas_platform` | Sí | Administración de la plataforma (§8) | N | Bloque 6 |
| `saas_support` | Sí | Acceso excepcional (§8) | N | Bloque 6 |

Las revisiones 2 a 5 no añaden roles al producto. Aprobar los nombres de `saas_auth`, `saas_platform` y `saas_support` no resuelve las decisiones 6 y 7. Ambas se aprobaron después (D-KIT-027 y D-KIT-030).

### 2.1 Pertenencia entre roles

**Solo existe una concesión: `saas_owner` a `saas_migrator`, con `INHERIT FALSE, SET TRUE, ADMIN FALSE`.** [D]

- `INHERIT FALSE` evita el uso accidental de los permisos, **pero no impide `SET ROLE`**. Por eso la separación con `saas_resolver` consiste en no conceder la pertenencia, no en configurarla.
- `saas_app` y `saas_worker` no pertenecen a ningún rol y nadie pertenece a ellos.
- Nadie recibe `ADMIN OPTION`: ningún rol del producto puede conceder pertenencias. Solo puede hacerlo el administrador de PostgreSQL.
- Una política se aplica también a quien hereda el rol. Una concesión errónea de `saas_resolver` a `saas_app` abriría las tres tablas de resolución de todos los comercios; B4-17 y B4-18 lo detectan.

### 2.2 Cómo se crean las funciones de `saas_resolver`

PostgreSQL solo permite transferir una función a otro rol si quien la transfiere puede asumir ese rol. Por eso el migrador no puede entregarlas sin recibir justo el permiso que se quiere evitar.

| Alternativa | Ventaja | Inconveniente |
|---|---|---|
| **A. Las instala el administrador de PostgreSQL con un script propio, actuando como `saas_resolver`** | El migrador nunca puede ser `saas_resolver`; sin roles nuevos | Un segundo paso de despliegue cuando cambie una función |
| B. El migrador puede asumir `saas_resolver` (revisión 1) | Un solo comando | Su credencial lee membresías e integraciones de todos los comercios |
| C. Concederle la pertenencia y retirarla en cada cambio | Permiso temporal | Si se olvida retirarla, equivale a B |
| D. `saas_owner` es dueño de las funciones | Más simple | Las funciones correrían con permisos de dueño: un error en ellas alcanzaría todas las tablas |
| E. Un rol con conexión solo para instalarlas | Evita usar al administrador | Otra credencial permanente con el mismo alcance que B |

**Aprobada: A.** [N, decisión 11] Son pocas funciones, cambian poco y ya requieren revisión humana.

- Los scripts se guardan en Git, separados de las migraciones numeradas, con su SHA-256. Una prueba compara las funciones instaladas con los archivos (B4-03).
- **Orden ante un cambio conjunto:** migración que añade, instalación de funciones y migración que retira. No forman una sola transacción, así que cada paso debe funcionar con el anterior.
- Las funciones de `access` no llaman a funciones de `saas_owner`. Si lo hicieran, el migrador podría modificar código que se ejecuta como `saas_resolver`. [D]

#### Procedimiento de instalación (decisión 11)

Procedimiento aprobado. **Ejecutarlo requiere una autorización independiente.** [N]

| Paso | Qué se hace | Si falla |
|---|---|---|
| 1. Revisión | Una persona revisa el script completo en un commit concreto y registra su SHA-256 | No se continúa |
| 2. Identidad | El administrador de PostgreSQL entra con una cuenta personal, no compartida, desde el servidor | No se continúa |
| 3. Integridad | Se calcula el SHA-256 del archivo que se va a ejecutar y se compara con el revisado | No se continúa |
| 4. Estado previo | Se guardan la definición y los metadatos actuales de las funciones de `access`, incluidos dueños y permisos | No se continúa |
| 5. Instalación | **Una sola transacción**, actuando como `saas_resolver`: elimina las versiones retiradas, crea las nuevas, retira `EXECUTE` a `PUBLIC` y a los roles anteriores, y lo concede solo al previsto | Se revierte completa |
| 6. Comprobación interna | Antes de confirmar, se comparan con lo revisado: lista de funciones, parámetros, dueño, `SECURITY DEFINER`, `search_path`, lenguaje, volatilidad, tipo devuelto, permisos y código | Se revierte |
| 7. Comprobación externa | Desde otra conexión, se repite el paso 6 y se ejecutan las pruebas negativas con los roles reales | Se reinstala la versión anterior desde Git con este mismo procedimiento |

- **Los permisos anteriores se retiran de forma explícita:** [DOC] reemplazar una función conserva su dueño y sus permisos. Además, cambiar sus parámetros crea otra función y deja la antigua instalada.
- **Fallo parcial:** con una sola transacción no debería quedar una instalación a medias. Si se pierde la conexión al confirmar, el resultado es desconocido y se ejecuta el paso 7 antes de seguir.
- **Instalación incompleta:** la aplicación no se pone en marcha con funciones que no coincidan con las revisadas.
- **Qué demuestra el SHA-256:** solo que el archivo es el revisado. **No demuestra que la función instalada sea equivalente.** Para eso se compara el catálogo, y aun así el comportamiento depende de tablas, permisos y versión: lo demuestran las pruebas.
- **Límite:** el administrador puede abandonar el papel de `saas_resolver` durante el script. Lo controla la revisión, no PostgreSQL.

### 2.3 Quién ejecuta cada operación

| Operación | Se conecta | Actúa como |
|---|---|---|
| Crear roles, base y esquemas; retirar permisos a `PUBLIC`; fijar permisos por defecto | Administrador de PostgreSQL | Él mismo |
| Crear tablas, claves, políticas y permisos de tablas | `saas_migrator` | `saas_owner` |
| Conceder a `saas_resolver` la lectura de columnas y su política | `saas_migrator` | `saas_owner`; no requiere pertenecer a `saas_resolver` |
| Crear o cambiar funciones de `access` y conceder `EXECUTE` | Administrador de PostgreSQL | `saas_resolver` |
| Migrar datos | `saas_migrator` | `saas_owner`, con el procedimiento de §4.2 |
| Instalar pg-boss y crear colas (primera cola real) | `saas_migrator` | `saas_owner` |
| Cambiar contraseñas o pertenencias | Administrador de PostgreSQL | Él mismo |

### 2.4 Privilegios efectivos de la credencial del migrador

| Situación | Alcance |
|---|---|
| Recién conectado, sin `SET ROLE` | Ningún dato ni objeto |
| Como `saas_owner` | Crear y cambiar tablas. Ninguna fila de datos, porque `FORCE` se aplica y ninguna política permanente lo incluye |
| Uso malicioso como `saas_owner` | **Puede desactivar RLS o crear una política y leerlo todo** |

La corrección elimina el acceso directo en la operación normal, no el poder propio de quien modifica el esquema. Por eso la credencial solo existe en el entorno del comando de migraciones, nunca en el de la API o el worker. [D]

## 3. Propietarios y privilegios

| Esquema | Dueño | Contenido | Existe desde |
|---|---|---|---|
| `app` | `saas_owner` | Comercios, membresías, integraciones, datos comerciales y auditoría | Bloque 4 |
| `access` | `saas_resolver` | Solo las funciones de entrada | Bloque 4 |
| `auth` | `saas_owner` | Tablas de Better Auth | Bloque 5 |
| `pgboss` | `saas_owner` | Tablas de pg-boss | Primera cola real |

Todo permiso se concede de forma explícita. Lo que no aparece en estas matrices está prohibido. [D]

### 3.1 Matriz de `saas_app` en el bloque 4

| Objeto | Permiso |
|---|---|
| Esquemas | `USAGE` en `app` y `access` |
| `app.tenants`, `app.memberships` | `SELECT` |
| `app.integrations` | `SELECT`, salvo la referencia de credenciales |
| Funciones | `app.current_tenant()` y, en `access`, las cuatro de §7.1 a §7.4 |
| Escritura en tablas reales | Ninguna. Los bloques 6 y siguientes la pedirán tabla por tabla |

### 3.2 Matriz de `saas_worker`

La decisión 2 aprueba el rol, con proceso y credenciales separados de `saas_app` y privilegios mínimos. **Los permisos concretos de pg-boss y la columna de la primera cola real siguen pendientes.**

| Aspecto | Bloque 4 | Primera cola real (hipótesis, sin aprobar) |
|---|---|---|
| Esquemas | **Ninguno del producto** | `USAGE` en `app`, `access` y `pgboss` |
| Tablas consultables | **Ninguna** | El registro de autorización y las tablas de esa tarea |
| Tablas insertables | **Ninguna** | Resultado de la tarea, como los intentos de envío |
| Tablas modificables | **Ninguna** | Solo columnas de estado e intento |
| Tablas eliminables | **Ninguna** | Ninguna de `app` |
| Columnas sensibles | Sin acceso | Referencia de credenciales: solo lectura, en Fase 3 y con aprobación propia |
| Funciones | **Ninguna del producto** | `app.current_tenant()` y `access.enter_for_job` |
| pg-boss | **Ninguno** | §3.3, parte B |

En el bloque 4 el rol existe y se puede conectar, pero solo recibe permisos en la base de pruebas: `USAGE` en `isolation_test` y en `app`, `EXECUTE` de `app.current_tenant()` y de la función simulada, `SELECT` en las dos tablas auxiliares, `UPDATE` de la columna de estado de `parent_items` e `INSERT` en `child_items`.

**Prohibido siempre:** [D]

- asumir otro rol o ser dueño de objetos;
- crear, alterar o vaciar tablas, y desactivar RLS;
- leer `memberships`, el esquema `auth` o el historial de migraciones;
- ejecutar las funciones de entrada de miembro, slug o integración;
- modificar `tenant_id` o los datos que vinculan una tarea con su trabajo;
- modificar o borrar auditoría.

### 3.3 Permisos sobre pg-boss

#### A. Bloque 4

**Ninguno.** No hay colas, así que no se instala pg-boss, no existe el esquema `pgboss` y ningún rol recibe permisos sobre él. [D]

#### B. Primera cola real

**Es una hipótesis**, basada en leer el paquete 12.41.0. No está probada ni aprobada. B4-27 debe confirmarla con esa versión y PostgreSQL 18.

| Acción | `saas_app` | `saas_worker` | Base de la hipótesis |
|---|---|---|---|
| Encolar | `INSERT` en tareas; `SELECT` de la definición de colas | Igual, solo si una tarea crea otra | [CODE] `send` consulta la cola e inserta |
| Consultar identificadores | `SELECT` solo de `id` | `SELECT` | [CODE] `send` devuelve el `id` |
| Reclamar y procesar | No | `SELECT` y `UPDATE` | [CODE] Marca la tarea como activa |
| Completar | No | `UPDATE` | [CODE] |
| Reintentar | No | `DELETE` e `INSERT` | [CODE] Un fallo borra la fila y la inserta otra vez con el mismo `id` |
| Arrancar la biblioteca | `SELECT` de la versión instalada | Igual | [CODE] Con `migrate: false` comprueba la versión y falla si no puede leerla |
| Ejecutar funciones de `pgboss` | `EXECUTE` solo de las que use al encolar, como `job_now` | Solo las que use al procesar | [CODE] Sus consultas las llaman. Hace falta concederlas porque se retira `EXECUTE` a `PUBLIC` |
| Registrar la instancia | No: se desactiva (`registerInstance: false`) | Igual | [CODE] Está activo por defecto y escribe en una tabla propia |
| Mantenimiento | No | `SELECT`, `UPDATE` y `DELETE` | Por verificar; se evaluará separarlo del proceso que ejecuta tareas |
| Consultar contenido | **No** | Sí, aunque irá vacío (§6.3) | — |
| Crear o modificar estructuras | No | No | Lo hace `saas_migrator` como `saas_owner` |

**Antes de ampliar un permiso** porque la biblioteca lo pida, se buscará una opción más restrictiva:

- no migrar al arrancar (`migrate: false`) ni guardar estadísticas (`persistQueueStats` crea y borra tablas en ejecución); [CODE]
- desactivar en la API la supervisión y las tareas programadas;
- si los permisos por columna no bastan para encolar, estudiar una función mínima que solo encole.

Configurar la biblioteca no aísla comercios: las tablas de pg-boss no tienen RLS por comercio.

#### C. Prohibiciones permanentes

Ni `saas_app` ni `saas_worker` podrán crear, alterar, borrar o vaciar tablas de `pgboss`, crear o eliminar colas, modificar la versión instalada, ser dueños de sus objetos ni conceder permisos. `saas_app` tampoco podrá leer contenido, reclamar, completar, modificar o borrar tareas.

### 3.4 Privilegios especiales

- **`TRUNCATE`, `REFERENCES` y `TRIGGER`:** no se conceden. Los dos primeros no pasan por RLS. [D]
- **`tenant_id`:** sin permiso de `UPDATE`, además de `WITH CHECK`. [D]
- **`PUBLIC`:** se le retira todo en la base (incluidas tablas temporales), en los esquemas y en la ejecución de funciones. Para funciones futuras hace falta un `ALTER DEFAULT PRIVILEGES` global: limitado a un esquema no tiene efecto. [D]
- **Vistas:** solo con `security_invoker = true`. Sin vistas materializadas de datos comerciales, porque no admiten RLS. [D]
- **Funciones `SECURITY DEFINER`:** solo en `access`. [D]

### 3.5 Privilegios de `saas_resolver`

#### A. Bloque 4: privilegios efectivos

| Tabla | Columnas con `SELECT` | Política |
|---|---|---|
| `app.tenants` | `id`, `name`, `slug`, `status` y visibilidad pública | `FOR SELECT USING (true)` |
| `app.memberships` | `tenant_id`, `user_id`, `role`, `status` | `FOR SELECT USING (true)` |
| `app.integrations` | `tenant_id`, `id`, `provider`, `external_id`, `status` | `FOR SELECT USING (true)` |

| Función instalada | Única que puede ejecutarla |
|---|---|
| `memberships_of_user`, `enter_as_member`, `enter_by_slug`, `enter_by_integration` | `saas_app` |

No tiene más permisos: ni escritura, ni otras tablas, ni registros de trabajo. `enter_for_job` **no se instala**. [D]

#### B. Primera cola real: ampliación pendiente

`enter_for_job` necesitará leer una tabla más. **Este permiso no se concede ni se aprueba ahora.** Se revisará cuando exista la primera cola real. [N]

| Aspecto | Propuesta conceptual |
|---|---|
| Tabla | `work_authorizations` (§6.3). No figura en ENT-005, así que añadirla también requiere aprobación |
| Columnas | `tenant_id`, `queue_name`, `job_id`, `integration_id`, estado y vencimiento. **No** `work_id` ni contenido |
| Política | `FOR SELECT`, limitada a la fila cuya cola e identificador coinciden con los solicitados en esa transacción y que siga activa. No `USING (true)` |
| Trabajos de otros comercios | La función busca por clave única y devuelve como máximo una confirmación. Si su consulta olvidara el filtro, la política seguiría mostrando una sola fila |
| Acceso transversal permanente | Nadie puede asumir `saas_resolver`, la función no lista ni busca, y solo `saas_worker` puede ejecutarla |

## 4. `FORCE ROW LEVEL SECURITY`

- Toda tabla de `app` lleva `ENABLE` y `FORCE`. [A para comerciales; D para el resto]
- **El dueño no lee todas las filas.** Con `FORCE` necesita una política que lo incluya, y no hay ninguna permanente. [D]
- `FORCE` protege de errores, no de un dueño malicioso, que puede desactivarlo. [D]
- `auth` y `pgboss` no tienen comercio. Se protegen con permisos y, en pg-boss, con las reglas de §6.3. [D]

### 4.1 Migraciones de datos: por qué necesitan un procedimiento

1. Sin una política aplicable, un `UPDATE` del dueño afecta a cero filas **y no falla**.
2. **Añadir una clave foránea a una tabla con datos podría aceptar filas inválidas.** [CODE] En PostgreSQL 18, `RI_Initial_Check` valida con una consulta normal del dueño. [INFERENCE] Con `FORCE` y sin política, esa consulta no vería filas y la daría por válida. [TEST-RESULT] **B4-23 lo confirmó:** la clave queda marcada como válida con una fila inválida dentro. Por eso se trata como migración de datos y se crea en la fase 4 de §4.2. El comando rechaza los archivos corrientes que la añadan o que modifiquen filas.

### 4.2 Procedimiento propuesto

Estado: **estrategia aprobada** (decisión 12), con todas las condiciones de esta sección. **Demostrada en local** con B4-23, B4-33, B4-34 y B4-35. [N]

| Aspecto | Definición |
|---|---|
| Quién se conecta | `saas_migrator` |
| Quién crea y retira las políticas, y migra | `saas_owner`, mediante `SET ROLE` |
| Tablas | `app.tenants`, solo lectura, y las tablas que el archivo declare |
| Operaciones | `SELECT` y `UPDATE`. `INSERT` o `DELETE` solo si el archivo los declara y se revisan; en `tenants`, nunca |
| Claves foráneas sobre tablas con datos | Se crean en la fase 4. La tabla referenciada también se trata como afectada |
| Transacción | Una sola para todo. Se ejecuta como único archivo pendiente, para no alargar los bloqueos de otras migraciones |
| Aplicación | API y worker **detenidos** durante el proceso |

**Políticas temporales**, todas solo para `saas_owner`:

| Política | Tabla | Tipo | `USING` | `WITH CHECK` | Vigencia |
|---|---|---|---|---|---|
| T1 | `tenants` | Permisiva, `SELECT` | `true` | — | Solo fases 2 y 4 |
| T2 | Afectadas, salvo `tenants`, que ya cubre T1 | Permisiva, `SELECT` | `true` | — | Solo fases 2 y 4 |
| T3 | Afectadas | Permisiva, operación declarada y `SELECT` | comercio de la fila = contexto | Igual | Solo fase 3 |
| T4 | Afectadas | **Restrictiva**, `ALL` | comercio de la fila = contexto | Igual | Solo fase 3 |

En `tenants`, el «comercio de la fila» es su `id`.

**Fases:**

1. **Comprobación previa.** Se bloquean las tablas en orden fijo, con `tenants` primero. Se guarda el estado del catálogo. Ninguna política existente puede aplicarse a `saas_owner`, ni por nombre ni por `PUBLIC`, y no puede haber políticas restrictivas desconocidas. Si algo no coincide, se aborta.
2. **Inventario.** Con T1 se obtiene la lista de comercios **sin filtrar por estado**, incluidos los suspendidos. Con T1 y T2 se cuentan las filas que deben cambiar, en total y por comercio. La lista y los recuentos se guardan en memoria, dentro de la transacción. Después se retiran T1 y T2.
3. **Migración.** Se crean T3 y T4. Por cada comercio **de la lista guardada** se fija el contexto con alcance de transacción y se ejecuta el cambio; no se vuelve a consultar `tenants` para saber cuáles faltan. Las filas afectadas deben ser exactamente las del inventario, también cuando sean cero. Si el archivo solo crea claves foráneas, esta fase se omite.
4. **Verificación global y claves foráneas.** Se retiran T3 y T4, se vacía el contexto y se vuelven a crear T1 y T2.
   - No quedan filas por cambiar, el total coincide y el número de filas por comercio solo varió en lo declarado.
   - Los comercios procesados son exactamente la lista inicial, y `tenants` sigue conteniendo los mismos.
   - Si hay claves foráneas nuevas, **primero se cuentan las filas sin correspondencia**, que deben ser cero, y después se crea la clave. Así el resultado no depende solo de la validación interna de PostgreSQL. Ambas tablas son visibles por completo en ese momento.
5. **Limpieza.** Se retiran T1 y T2. El catálogo debe ser idéntico al inicial, salvo los cambios que el archivo declare. Si no lo es, se aborta.
6. **Confirmación.** `COMMIT`.
7. **Comprobación posterior**, desde una conexión nueva: ninguna política temporal, `ENABLE` y `FORCE` activos, catálogo igual a la lista cerrada, contexto vacío y migración registrada. Solo entonces vuelve a arrancar la aplicación.

### 4.3 Combinación de políticas

[DOC] Una fila es accesible si **al menos una** política permisiva la admite y **todas** las restrictivas la admiten.

- **Crear una política permisiva nunca limita.** Si ya hubiera otra más amplia para `saas_owner`, T3 no la reduciría.
- Por eso hay dos defensas: la fase 1 exige que no exista ninguna aplicable, y T4, al ser restrictiva, limita aunque apareciera una.
- **Una restrictiva previa también es un riesgo:** ocultaría filas tanto al contar como al modificar, y los recuentos coincidirían siendo incompletos. Por eso la fase 1 aborta si la encuentra.
- T1 y T2 no conviven con T4 en ninguna tabla: la restrictiva impediría el recuento global y, al migrar `tenants`, ocultaría los demás comercios.
- T1 y T2 permiten leer todos los comercios. Nunca coinciden con permiso de escritura, para que no se puedan copiar datos entre comercios.

### 4.4 Bloqueos y disponibilidad

| Punto | Qué se sabe |
|---|---|
| Bloqueo que toman crear y retirar políticas | [CODE] `ACCESS EXCLUSIVE` en PostgreSQL 18 (`policy.c`). La página de documentación consultada no lo menciona: **hay que verificarlo en ejecución** |
| Lecturas concurrentes | [DOC] Ese bloqueo también detiene un `SELECT` corriente |
| Escrituras concurrentes | [DOC] También quedan detenidas |
| Duración | [DOC] Normalmente hasta el final de la transacción, no solo durante la instrucción |
| Transacciones ya abiertas que usaron la tabla | [DOC] La migración espera a que terminen |
| Operaciones que llegan mientras la migración espera | [INFERENCE] Pueden quedar en cola detrás de ella. Por verificar |
| Alcance | Toda función de entrada lee `tenants`, así que bloquearla detiene toda operación con comercio |
| Deadlock | [DOC] PostgreSQL lo detecta y aborta una de las transacciones. El orden fijo y la aplicación detenida lo reducen, no lo eliminan |

El bloqueo no sustituye la ventana de mantenimiento. Habrá un tiempo máximo de espera: **parámetro sin valor fijado**. Si se agota, se revierte todo.

### 4.5 Errores e interrupciones

| Situación | Qué hace PostgreSQL | Qué hace la operación |
|---|---|---|
| Error, discrepancia o cancelación | Revierte todo, incluidas las políticas: crear y retirar políticas es transaccional | Se corrige el archivo y se repite desde cero |
| Se pierde la conexión antes de `COMMIT` | La transacción no se confirma. El servidor puede tardar en notarlo y mantener los bloqueos | Se comprueba que la sesión terminó antes de reintentar |
| Se pierde durante `COMMIT` | Puede haberse confirmado o no | **Resultado desconocido:** se consulta el registro de migraciones y se ejecuta la fase 7 |
| Se detiene PostgreSQL | Lo no confirmado no sobrevive al reinicio | Fase 7 antes de arrancar la aplicación |
| La fase 7 encuentra una política temporal o una diferencia | No la corrige por sí solo | La aplicación sigue detenida. Se revisa, se restaura el catálogo aprobado y se repite la fase 7 |

El `ROLLBACK` restaura la base, pero no demuestra que el operador sepa qué ocurrió. Por eso la fase 7 es obligatoria siempre, también después de un error.

Una política temporal solo podría sobrevivir si el archivo confirmara sin la fase 5 o se ejecutara fuera de una transacción. Las migraciones de datos no podrán usar la ejecución separada que P-024 reserva para operaciones sin transacción.

**Evidencia que se conserva,** también si falla: nombre y SHA-256 del archivo, versión de PostgreSQL, inicio y fin, recuento esperado y real por comercio, estado del catálogo antes y después, y resultado de la fase 7. Solo identificadores y cantidades, sin datos personales.

### 4.6 Alternativas

| Alternativa | Inconveniente |
|---|---|
| Función permanente que liste los comercios | Añade un acceso sin contexto que existiría siempre |
| Quitar `FORCE` durante la transacción | Es más simple, pero el cambio se haría sin aislamiento y debilitaría un control aprobado en P-019 |
| Rol con `BYPASSRLS` | Contradice ENT-001 D04 y D05 |

## 5. Políticas RLS

Una función única, `app.current_tenant()`, lee el contexto: [D]

```sql
-- Ilustrativo. nullif: tras una transacción el valor queda como '' y no como NULL.
-- app.current_tenant(): nullif(current_setting('app.tenant_id', true), '')::uuid
CREATE POLICY tenant_isolation ON app.<tabla>
  FOR ALL TO <roles con permiso sobre la tabla>
  USING      (tenant_id = app.current_tenant())
  WITH CHECK (tenant_id = app.current_tenant());
```

| Caso | Regla | Origen |
|---|---|:-:|
| Tabla corriente | Una sola política, que cubre leer, insertar, modificar y borrar. Solo incluye roles de ejecución con permiso sobre ella, nunca a `saas_owner` | A; lista de roles D |
| `tenants` | Igual, comparando `id` | D |
| `tenants`, `memberships`, `integrations` | Además, `FOR SELECT TO saas_resolver USING (true)`, limitada por columnas | D |
| `audit_logs` sin comercio | Invisible para la aplicación; la leerá `saas_platform` | D |
| `tenant_id` opcional en `app` | Solo en `audit_logs`. En `idempotency_records` será obligatorio para operaciones comerciales | N |

- **Políticas adicionales:** PostgreSQL une las permisivas con `OR`, así que una más solo puede ampliar el acceso. B4-02 compara nombre, tipo, operación, roles y expresión de cada política con una lista cerrada. [D]
- **Claves:** la primaria empieza por `tenant_id` y las foráneas lo incluyen. Es imprescindible, porque PostgreSQL comprueba las claves foráneas sin aplicar RLS. [A]
- **Roles comerciales:** RLS no distingue Owner, Admin y Operator. Esa matriz se comprueba en el backend (bloque 6). [A]

## 6. Contexto

### 6.1 Por transacción

1. `BEGIN`.
2. `SELECT * FROM access.enter_…(…)`. Comprueba el acceso y ejecuta `set_config('app.tenant_id', …, true)`.
3. Si no devuelve fila, el acceso se deniega, el contexto queda vacío y la transacción se revierte.
4. Operaciones del dominio.
5. `COMMIT` o `ROLLBACK`. El contexto termina en ambos casos.

Reglas:

- **Una transacción, un comercio:** la función falla si ya hay un contexto. [D]
- **Propagación en el código:** el contexto viaja como un objeto de transacción que solo crea `packages/db`. Los repositorios exigen ese tipo. No se guarda en variables globales. [D]
- **Un solo lugar:** una comprobación automática prohíbe `app.tenant_id`, `set_config` y `SET ROLE` fuera del módulo de contexto y de las migraciones. [D]
- **Nivel de aislamiento:** `READ COMMITTED`, o la entrada como primera instrucción. Así la membresía no se lee de una imagen anterior. [D]
- **Sin llamadas externas** dentro de la transacción. [D]
- **Tiempos máximos** de consulta, de transacción y de transacción inactiva: **parámetros sin valor fijado**. Se propondrán con mediciones. [N]

### 6.2 Conexiones reutilizadas y sesión contaminada

| Situación | Resultado esperado |
|---|---|
| Transacción terminada; otro comercio reutiliza la conexión | Contexto `''`, que equivale a ninguno |
| Función de entrada fuera de una transacción | El contexto muere con esa instrucción; la siguiente no ve filas |
| `ROLLBACK TO SAVEPOINT` anterior a la entrada | Contexto vacío: ninguna fila |

**Qué ocurre con la conexión ante cada error:**

| Caso | Comportamiento leído en el código | Resultado exigido | Por verificar con Kysely 0.29.9 |
|---|---|---|---|
| Acceso denegado: la entrada devuelve cero filas | Se revierte y la conexión vuelve al pool | Puede reutilizarse: contexto vacío | Que la siguiente transacción funcione |
| **La entrada falla por un contexto previo en la sesión** | [CODE] El `ROLLBACK` funciona y la conexión **vuelve al pool, aún contaminada** | Debe descartarse | Que el mecanismo propio la descarte |
| La conexión se corta mientras está en uso | [TEST-RESULT] `pg` emite un error que nadie escuchaba y **terminaba el proceso entero** | Descartada; solo falla esa petición | Resuelto en la misma capa del pool (B4-09, B4-37) |
| Error de una consulta posterior | [CODE] `ROLLBACK` y vuelta al pool | Reutilizable, sin contexto | Contexto vacío después |
| Falla el propio `ROLLBACK` | [CODE] Kysely la marca y la libera con orden de destruirla | Descartada | Que el pool abra otra |
| Falla al conectar o al validar una conexión nueva | [CODE] `pg-pool` puede validar conexiones nuevas, no las reutilizadas | La petición falla; no se usa la conexión | Que libere su lugar en el pool |
| Descarte por el pool | [CODE] `pg-pool` la elimina si se libera con error o ya no es utilizable | No vuelve a entregarse | Comparar el proceso de PostgreSQL antes y después |

**Corrección de la revisión 2:** afirmaba que una conexión contaminada se descartaría. Kysely no lo hace por sí solo si el `ROLLBACK` funciona. Hace falta un mecanismo propio. Opción preferida, sin probar: una capa sobre el pool, cuya interfaz es pública en Kysely, que reconozca el error específico de la función de entrada y libere esa conexión con orden de destruirla. [TEST-RESULT] Implementada en `packages/db/src/discarding-pool.ts`; B4-25 y B4-37 pasan.

**Evidencia exigida del descarte:** el número de proceso de PostgreSQL **y su hora de inicio**, antes y después, porque el número puede reutilizarse. También debe verse que el proceso anterior ya no existe.

**Límite:** si la sesión está contaminada y alguien consulta sin llamar a la función de entrada, RLS usará ese valor. Lo evitan el tipo de transacción obligatorio y la comprobación del código, no la base de datos. Ningún rol ni base tendrá `app.tenant_id` como valor por defecto (B4-01).

[TEST-RESULT] El [bloque 2](../evidence/F1-riesgos-20261212-pruebas-tecnicas.md) comprobó la reutilización con 200 transacciones y dos conexiones, con un esquema desechable y sin funciones de entrada.

### 6.3 Vínculo entre una tarea y su trabajo autorizado

**Diseño conceptual para la primera cola real. No se implementa en el bloque 4** y P-013 sigue `PROPOSED`.

**El fallo de la revisión 2:** la tarea decía qué comercio y qué trabajo ejecutar, y la función solo comprobaba que ese trabajo existiera. Una tarea de A modificada para señalar un trabajo pendiente de B habría sido aceptada.

**Principio:** la tarea no dice qué hacer. Solo se identifica, y todo lo demás sale de un registro que el worker no puede alterar.

#### Registro de autorización

Tabla conceptual `work_authorizations`, con RLS por comercio: [N]

| Dato | Función |
|---|---|
| `tenant_id` | Comercio propietario; único origen del comercio efectivo |
| `queue_name` y `job_id` | Tarea concreta autorizada. **Únicos en toda la plataforma** |
| `work_id` e `integration_id` | Trabajo e integración autorizados |
| Estado, intento y vencimiento | Ejecución e idempotencia |

**Un trabajo tiene como máximo una autorización activa.** Una restricción única sobre comercio, cola y `work_id`, aplicada solo a las activas, impide crear la segunda. «Activa» significa pendiente o en curso, aunque haya vencido: para autorizar de nuevo hay que cerrar antes la anterior. Aceptar las que están en curso permite reintentar tras una caída.

Cada cola admite un solo tipo de trabajo, así que `queue_name` fija la operación permitida. Ningún rol de ejecución puede modificar `tenant_id`, `queue_name`, `job_id`, `work_id` ni `integration_id`.

#### Crear la tarea

En una sola transacción, con el contexto del comercio ya comprobado:

1. el backend genera un `job_id` aleatorio;
2. inserta la autorización; RLS impide crearla para otro comercio;
3. encola en pg-boss con ese mismo `id` y **sin contenido**.

Si pg-boss no devuelve el `id`, se revierte todo: ignora en silencio un identificador repetido. [CODE] Si ya hay una autorización activa para ese trabajo, también se revierte y no se encola nada.

#### Ejecutar la tarea

1. El worker recibe la tarea. Si trae contenido, la rechaza de forma permanente.
2. Llama a `enter_for_job(queue_name, job_id)`. **No hay parámetro de comercio ni de trabajo.**
3. La función busca la autorización, comprueba que esté activa y vigente, y que el comercio y la integración estén activos. Fija el comercio **del registro**.
4. Ya dentro del comercio, el worker bloquea la autorización, comprueba otra vez su estado y lee `work_id`. Después **bloquea el propio trabajo y comprueba que no esté terminado**. Si es de otro comercio, RLS no lo muestra y la tarea se rechaza. Si ya está hecho, cierra la autorización sin aplicar nada.
5. El efecto en la base, el cambio de estado del trabajo y el paso de la autorización a «completada» se confirman en la misma transacción.

#### Garantías del identificador en pg-boss 12.41.0

| Comportamiento [CODE] | Consecuencia |
|---|---|
| Se puede proporcionar el `id` al encolar | Permite crear tarea y autorización juntas |
| La clave es cola + `id`, no solo `id` | Hay que vincular ambos |
| Un reintento conserva cola e `id` | Los reintentos legítimos siguen autorizados |
| La copia a «dead letter» y el reenvío desde ella (`redrive`) generan otro `id` | **No quedan autorizados.** Reanudarlos exige una autorización nueva |
| `update` cambia el contenido, no el `id` | Sin efecto: el contenido no se usa |
| **PostgreSQL no impide cambiar el `id`** a quien pueda modificar la tabla | El `id` no es inmutable; ver los límites |
| Las tareas antiguas se borran | Un `id` podría reutilizarse; la unicidad de la autorización lo impide |

Todo procede de leer el código. B4-27 a B4-30 deben comprobarlo.

#### Idempotencia

- **Efectos en la base:** hay dos barreras. La autorización detiene una tarea repetida. El estado del trabajo detiene dos tareas distintas para el mismo trabajo, por ejemplo si se autoriza otra vez algo ya hecho. Los bloqueos ordenan las ejecuciones simultáneas.
- **Requisito para cada cola futura:** su trabajo debe tener un estado que distinga «pendiente» de «hecho». Sin él, la segunda barrera no existe y la cola no se aprueba.
- **Intentos agotados o vencidos:** la autorización debe cerrarse como fallida antes de crear otra. Quién puede cerrarla se definirá con la primera cola real.
- **Efectos externos, como un envío de WhatsApp: no se garantizan aquí.** Si el proceso cae después de enviar y antes de registrarlo, el resultado es incierto. Se resolverá en Fase 3 con los intentos de envío, según ENT-009 §9.3.

#### Qué impide y qué no

| Ataque | Resultado |
|---|---|
| Modificar el contenido de una tarea de A para señalar un trabajo de B | Rechazada. Aunque faltara esa comprobación, el comercio efectivo seguiría siendo A |
| Autorización de A que apunta a un trabajo de B | Rechazada: RLS no muestra el trabajo |
| Encolar una tarea sin autorización o con un `id` inventado | Rechazada |
| Encolar dos veces el mismo trabajo | La segunda autorización activa no se puede crear. Si el trabajo ya terminó, la tarea no aplica nada |
| Cambiar el `id` de una tarea de A por el de una de B | Si la tarea de B existe, choca con la clave. Si fue borrada y su autorización sigue pendiente, se ejecuta **el trabajo de B dentro de B**, una vez. No mezcla comercios, pero no se distingue de la tarea original |
| **Worker comprometido** | **No se impide.** Puede leer los identificadores pendientes y entrar en esos comercios, o fijar el contexto con SQL (§9.2) |

Con los permisos de §3.3, la API no puede modificar una tarea ya encolada: cambiar su `id` exige actuar como el worker o controlar el esquema.

La frontera de confianza es esta: protege de tareas manipuladas o equivocadas, no de quien controle el worker o pueda escribir libremente en las tablas de pg-boss.

#### Otros requisitos

- Cada transacción del worker entra de nuevo. La llamada externa se hace entre una que lee y otra que registra.
- Una tarea que entregue datos a un usuario comprueba también su membresía.
- Una autorización sin tarea se detecta comparando ambas tablas; nunca se ejecuta sola.
- Las tareas periódicas para todos los comercios se diseñarán con la primera que exista. [N]

## 7. Funciones previas al comercio

En el bloque 4 se instalarían las cuatro primeras. La quinta es un contrato futuro.

**Comunes a las cinco:** [D]

- **Dueño:** `saas_resolver`, sin superusuario ni `BYPASSRLS`. Son `SECURITY DEFINER`.
- **Lectura posible del dueño en el bloque 4:** solo las tres tablas y columnas de §3.5, parte A. `enter_for_job` necesitará una más, pendiente de aprobación (§3.5, parte B).
- **Objetos controlados:** `search_path` fijo en `pg_catalog, pg_temp`, nombres con esquema y sin SQL dinámico.
- **`EXECUTE`:** retirado a `PUBLIC` en la misma transacción de creación y concedido solo al rol indicado.
- **Ausencia o denegación:** cero filas y contexto vacío, sin indicar el motivo. Un parámetro nulo da el mismo resultado. Un error técnico se propaga y revierte.
- **Nunca devuelven:** credenciales ni su referencia, correos, teléfonos, datos de otros usuarios ni el motivo del rechazo.

**Límite común:** PostgreSQL no puede saber si el `user_id` pertenece a quien hace la petición ni si un webhook es auténtico. Eso lo garantiza el backend antes de llamar. Por eso el módulo de contexto no acepta textos: exige un tipo `AuthenticatedUser`, que solo crea el módulo de sesión, o `VerifiedWebhook`, que solo crea el validador de firma. [D]

**Qué aportan esos tipos:** reducen errores de programación, como pasar un identificador sin validar. **No son un mecanismo criptográfico ni una frontera de seguridad de PostgreSQL.** TypeScript los borra al compilar, y pueden eludirse con una conversión forzada, código comprometido o un error en los módulos que los crean. Autenticar al usuario y verificar la firma sigue siendo responsabilidad del backend.

### 7.1 `memberships_of_user(user_id)`

| Aspecto | Definición |
|---|---|
| Ejecuta | `saas_app` |
| Origen del parámetro | Sesión autenticada y validada por el backend; nunca la ruta, el cuerpo ni una cabecera |
| Consulta | `memberships`, `tenants` |
| Valida | Membresía activa y comercio activo. El estado del usuario se comprobará con la sesión ([bloque 6](F1-B6-DISENO-PERMISOS-PLATAFORMA.md), §4.3) |
| Devuelve | Por comercio: `id`, nombre, slug y rol |
| Fija contexto | No. Consultar membresías no autoriza ni da acceso (§7.8) |
| Nunca devuelve | Membresías suspendidas o revocadas, ni otros miembros |
| Pruebas negativas | Usuario sin membresías, suspendido, revocado o en comercio suspendido: cero filas. Tras llamarla, las tablas siguen sin mostrar filas |

### 7.2 `enter_as_member(user_id, tenant_id)`

| Aspecto | Definición |
|---|---|
| Ejecuta | `saas_app` |
| Origen de los parámetros | `user_id`: igual que en §7.1. `tenant_id`: puede venir de la ruta, porque es una solicitud que se comprueba |
| Consulta | `memberships`, `tenants` |
| Valida | Que no haya contexto previo; membresía y comercio activos **en ese momento** |
| Devuelve | Rol en ese comercio |
| Fija contexto | Sí |
| Nunca devuelve | Si el comercio existe cuando se deniega |
| Pruebas negativas | Comercio ajeno, inexistente, suspendido o con estado no reconocido; membresía suspendida o revocada; segunda entrada; sesión contaminada |

### 7.3 `enter_by_slug(slug)`

| Aspecto | Definición |
|---|---|
| Ejecuta | `saas_app` |
| Origen del parámetro | URL pública; no concede permisos |
| Consulta | `tenants` |
| Valida | Que no haya contexto previo; comercio activo y visible al público |
| Devuelve | `id` del comercio |
| Fija contexto | Sí |
| Nunca devuelve | Si el slug existe pero está suspendido u oculto |
| Pruebas negativas | Slug inexistente, suspendido, oculto o de un comercio con estado no reconocido; segunda entrada |

**Atención:** tras entrar por slug, RLS permite a `saas_app` ver **todo** lo que tenga permitido de ese comercio, no solo lo publicado. En el bloque 4 no la usa ninguna ruta. **No debe usarse en rutas públicas hasta resolver la decisión 9.**

### 7.4 `enter_by_integration(provider, external_id)`

| Aspecto | Definición |
|---|---|
| Ejecuta | `saas_app` |
| Origen de los parámetros | Webhook con firma ya comprobada. El identificador externo no prueba autenticidad |
| Consulta | `integrations`, `tenants` |
| Valida | Que no haya contexto previo; integración habilitada y comercio activo |
| Devuelve | `id` del comercio y de la integración |
| Fija contexto | Sí |
| Nunca devuelve | Credenciales ni su referencia |
| Pruebas negativas | Integración inexistente, suspendida o revocada; proveedor distinto; comercio suspendido o con estado no reconocido; segunda entrada |

Si la firma falla o la integración no se valida, **no se guarda el contenido**: solo un contador y un registro técnico sin datos. Un aviso con números de varios comercios abre una transacción por cada uno.

### 7.5 `enter_for_job(queue_name, job_id)`: contrato futuro

**No está lista para instalarse.** La decisión 13, aprobada, la aplaza junto con sus privilegios hasta la primera cola real. Antes de usarla habrá que definir e implementar autorización, unicidad, concurrencia y recuperación. [N]

| Aspecto | Estado |
|---|---|
| Contrato conceptual | El de esta ficha |
| Diseño implementable | Pendiente: tabla, restricciones, estados, vencimiento y errores |
| Privilegios | Pendientes de aprobación: §3.3, parte B, y §3.5, parte B |
| Pruebas | Simulación en el bloque 4 (B4-12 y B4-21); reales con la primera cola (B4-27 a B4-30 y B4-32) |

| Aspecto | Contrato |
|---|---|
| Ejecuta | Solo `saas_worker` |
| Origen de los parámetros | Cola e `id` de la tarea que pg-boss entregó. Identifican, no autorizan |
| Consulta | `work_authorizations`, `tenants` e `integrations` |
| Valida | Sin contexto previo; autorización existente, activa y vigente; comercio activo; integración habilitada, si la hay |
| Devuelve | Confirmación. El worker lee `work_id` después, ya limitado por RLS |
| Fija contexto | Sí, con el comercio **del registro** |
| Nunca devuelve | El motivo del rechazo, otro comercio ni contenido |
| Pruebas negativas | Tarea sin autorización, completada, vencida, de otra cola o con contenido añadido; comercio o integración suspendidos; segunda entrada |

La revisión 1 recibía el comercio, y la 2 el comercio y el trabajo. Esta no recibe ninguno de los dos.

### 7.6 Otros casos

- **Enlace privado de pedido y sesión anónima:** la URL incluye el slug y el hash se busca dentro del comercio. Sin función nueva. [N]
- **Suspensión global del usuario:** **no está cubierta.** El bloque 5 no la incluyó; se propone en el [bloque 6](F1-B6-DISENO-PERMISOS-PLATAFORMA.md), §4.3.
- **Invitaciones:** quien acepta aún no es miembro. Se diseñará en el bloque 6.

### 7.7 Revocación concurrente

| Orden de los hechos | Resultado |
|---|---|
| La revocación se confirma antes de la entrada | Denegado |
| La entrada ocurre antes de confirmarse la revocación | Esa transacción puede terminar; la siguiente se deniega |
| Revocación aún sin confirmar | Todavía no tiene efecto; la entrada no espera |

Esto cumple ENT-006 §4.2, que bloquea operaciones **nuevas**. La ventana dura, como mucho, el tiempo máximo de transacción, aún sin fijar. Para operaciones sensibles, como cambiar miembros o credenciales, la alternativa es bloquear la fila de la membresía al confirmar. Se decidirá en el bloque 6. [N, decisión 14]

### 7.8 Comercios suspendidos (decisión 8)

Política provisional para el MVP, aprobada: **un comercio suspendido no puede establecer contexto.** [N]

- **Dónde se deniega:** en `enter_as_member`, `enter_by_slug` y `enter_by_integration`, cada una por su cuenta. Devuelven cero filas y dejan el contexto vacío, sin indicar el motivo.
- **Estado autoritativo:** cada función lee el estado en `app.tenants` al ejecutarse. No acepta el que aporten la petición, la sesión, una caché o el resultado de `memberships_of_user`.
- **Solo entra el estado activo.** Cualquier otro valor, nulo, desconocido o inválido, se deniega.
- **`memberships_of_user` solo consulta.** No autoriza ni establece contexto. Una membresía de un comercio suspendido no da acceso, aunque esté activa.
- **Fuera de esta decisión:** el procedimiento administrativo para suspender o reactivar comercios. Ni se define ni se autoriza a implementarlo.

## 8. Administración y auditoría

### 8.1 Plataforma y soporte (bloque 6)

| | `saas_platform` | `saas_support` |
|---|---|---|
| Responsabilidad | Crear comercios, cambiar su estado y gestionar permisos de soporte | Consultar datos de un comercio durante un acceso excepcional |
| Puede | Leer y modificar `tenants` y `platform_admins`; registrar permisos y auditoría | Solo `SELECT` en las tablas del alcance autorizado y la función `enter_as_support` |
| No puede | Leer clientes, pedidos, conversaciones o credenciales; entrar en un comercio | Escribir datos comerciales; crear, ampliar o modificar permisos y auditoría; entrar sin permiso vigente |

- **Escritura excepcional:** no se ofrece en el MVP. ENT-009 §12.3 exige autorizarla aparte. [N]
- **Superusuario en emergencia:** fuera de la aplicación, con acceso personal y registro manual. RLS no lo limita. [N]

### 8.2 Auditoría del diseño y de las funciones

Se hace antes de integrar cambios: [N, decisión 3, aprobada]

- revisión humana del código, los privilegios, las funciones `SECURITY DEFINER` y las políticas RLS;
- pruebas negativas y de regresión;
- comparación de lo instalado con lo revisado (B4-02 y B4-03).

### 8.3 Auditoría de operaciones

Se hace durante el uso. La persistencia en `audit_logs` llega con el bloque 6; antes solo hay registros técnicos. [N, decisión 3, aprobada]

| Se registra | Datos mínimos |
|---|---|
| Acceso excepcional: apertura, uso y cierre | Actor, motivo, alcance, comercio, autorizador y vencimiento |
| Denegación relevante: usuario autenticado sin membresía vigente, soporte sin permiso, tarea sin autorización vigente | Actor, acción, comercio solicitado y correlación |
| Cambio administrativo sensible: miembros, roles, credenciales, estado del comercio | Actor, acción, objeto y correlación |

No se registran las consultas ni las visitas rutinarias al catálogo, ni los slugs inexistentes.

- **El registro precede al acceso excepcional.** Lo escribe `saas_platform` y lo comprueba `saas_support` desde otra conexión, que solo ve datos confirmados. Si el registro no se confirma, no hay acceso. [D]
- **Una denegación revierte su transacción**, así que se registra en otra distinta. [D]

### 8.4 Copias de seguridad

Pendiente de P-015, que sigue `PROPOSED`. Este diseño no elige mecanismo ni aprueba un rol con `BYPASSRLS`. Solo aporta un requisito: con `FORCE`, no se puede suponer que una copia hecha por el dueño contenga todas las filas. La restauración ensayada deberá comprobarlo.

## 9. Alcance real de la protección

### 9.1 Qué cubre RLS

| Amenaza | ¿La mitiga? |
|---|---|
| Consulta sin filtro de comercio | Sí |
| Identificador de otro comercio | Sí |
| Escritura o relación cruzada por error | Sí, junto con `WITH CHECK` y las claves compuestas |
| Conexión reutilizada | Sí, con contexto por transacción |
| Error al validar la identidad en el backend | **No**: la base recibe un `user_id` que cree válido |
| Operador que excede su rol dentro de su comercio | **No**: lo comprueba el backend |
| SQL arbitrario con `saas_app` | **No** |
| Tarea manipulada | RLS sola no. Lo cubriría el registro de autorización (§6.3), aún sin demostrar |
| Compromiso de la API, del worker o de la credencial del migrador | **No** |

### 9.2 Riesgo de SQL arbitrario

**Inyección SQL explotable.** Quien la logre puede fijar otro comercio y leer o modificar los datos comerciales permitidos a `saas_app`, uno tras otro. Puede obtener los identificadores a partir de slugs públicos.

**Qué siguen impidiendo los privilegios restringidos:** crear o alterar objetos, desactivar RLS, asumir otros roles, leer sesiones y contraseñas, leer referencias de credenciales o contenido de tareas, y alterar la auditoría.

**Proceso de la API comprometido.** El atacante obtiene todas sus conexiones, incluida la de autenticación cuando exista, los secretos en memoria y los datos en tránsito. La separación de roles casi no ayuda. El worker queda a salvo solo si corre aparte y con credenciales propias.

**Por qué los controles reducen y no eliminan:** las consultas parametrizadas evitan que los datos se interpreten como SQL, y el módulo único deja pocos sitios que revisar. Ninguno de los dos impide un fragmento SQL escrito sin cuidado, una vulnerabilidad en una dependencia o una credencial robada.

**Aceptación del riesgo (decisión 1).** Es un riesgo residual **alto**, aceptado para el MVP. **RLS no mitiga el SQL arbitrario ejecutado con `saas_app`.** Su revisión es obligatoria antes de producción.

Nueve condiciones indicadas por el usuario:

1. **Alcance:** solo para el MVP. Se revisa tras la auditoría de Fase 1 y antes de producción.
2. **Privilegios mínimos** para `saas_app` (§3.1).
3. **Consultas parametrizadas** y Kysely.
4. **Prohibido** construir o ejecutar SQL arbitrario a partir de entradas del usuario.
5. **Contexto centralizado** en el módulo autorizado (§6.1).
6. **Revisión** de las consultas y del manejo del contexto.
7. **Pruebas de aislamiento** entre comercios, incluidas B4-16 y las pruebas negativas pertinentes (§12).
8. **`saas_worker` independiente** de `saas_app`, con proceso, credenciales y rol separados (§3.2). No es una garantía absoluta si el worker se ve comprometido (riesgo 14).
9. **Auditoría independiente antes de producción** de roles, privilegios, funciones `SECURITY DEFINER`, políticas RLS y aislamiento efectivo.

Estas condiciones reducen la exposición; no eliminan el riesgo.

### 9.3 Controles que se evaluarían después

| Control | Condición para que aporte algo |
|---|---|
| Comprobar la sesión dentro de la base | Ataría la base a Better Auth. No cubre slug, webhooks ni tareas. **No se introduce**; requeriría aprobación |
| Contexto firmado | La clave solo podría leerla `saas_resolver`, y solo sus funciones firmarían. Si la API tiene la clave, el atacante también firma. Aun así, podría pedir a la función un contexto legítimo con otro `user_id`. **Por sí solo no protege** |
| Roles de solo lectura para rutas públicas | Decisión 9. Reduce lo que se expone en la parte más accesible |
| Alertas por cambios anómalos de comercio | Detectan, no impiden |

### 9.4 Escenarios

| Escenario | Resultado esperado | Lo impide |
|---|---|---|
| A pide un registro de B | Cero filas; la API responde «no existe» | RLS |
| A inserta con el `tenant_id` de B | Error | `WITH CHECK` |
| A mueve una fila propia a B | Error | Sin `UPDATE` en `tenant_id`; `WITH CHECK` |
| A modifica o borra filas de B | Cero filas afectadas | `USING` |
| A relaciona un registro suyo con uno de B | Error | Clave foránea compuesta |
| Usuario de A pide entrar en B | Denegado, sin contexto | `enter_as_member` |
| Consulta sin entrar | Cero filas | Contexto `NULL` |
| Inserción sin entrar | Error | `WITH CHECK` |
| Contexto mal formado | Error; nunca datos | Conversión a `uuid` |
| Entrar en B dentro de una transacción de A | Error | Entrada única |
| Contexto previo en la sesión | Error y conexión descartada | Entrada única; descarte por verificar (§6.2) |
| Webhook que declara un comercio | Se ignora | Solo cuenta la integración registrada |
| Tarea de A modificada para señalar un trabajo pendiente de B | Rechazada; el comercio efectivo nunca es B | La tarea no aporta comercio ni trabajo (§6.3) |
| Tarea repetida | Un solo efecto en la base | Estado de la autorización |
| Worker comprometido que usa tareas pendientes de B | **No se impide** | — |
| SQL arbitrario con `saas_app` | **No se impide** | — |

## 10. Riesgos residuales

| # | Riesgo | Gravedad | Tratamiento | Criterio |
|---|---|:-:|---|---|
| 1 | SQL arbitrario con `saas_app` | Alta | **No se impide y RLS no lo mitiga.** Aceptado para el MVP (decisión 1), con las nueve condiciones de §9.2. Revisión obligatoria antes de producción | B4-16 |
| 2 | Error en una función de `access` | Alta | Pocas, cortas, columnas limitadas y revisión humana | B4-03, 10, 11, 31 |
| 3 | Tabla sin RLS o política de más | Alta | Comparación del catálogo con una lista cerrada | B4-02 |
| 4 | Uso malicioso de la credencial del migrador | Alta | Fuera de la API y del worker; migraciones revisadas | B4-17 |
| 5 | El backend pasa una identidad o un webhook no validado | Alta | Los tipos solo reducen errores; pruebas por la API en bloques posteriores | B4-19, 20 |
| 6 | Entrada por slug con permisos amplios | Alta al abrir rutas públicas | Sin rutas hasta la decisión 9 | — |
| 7 | Tarea manipulada o ajena | Alta al existir colas | Registro de autorización (§6.3). **Diseñado, no demostrado** | B4-12, 21, 28, 29 |
| 8 | Migración de datos incompleta o que deja acceso abierto | Alta | Procedimiento de §4.2, demostrado en local | B4-23, 33, 34 |
| 9 | Un fallo de contexto parece «no hay datos» | Media | Tipo de transacción obligatorio | B4-07, 15 |
| 10 | Función y migración desincronizadas, o instalación incompleta | Media | Orden de despliegue y procedimiento de §2.2 | B4-03, 36 |
| 11 | Ventana de revocación | Baja | Tiempo máximo de transacción; decisión 14 | B4-22 |
| 12 | Claves únicas globales revelan que un valor existe | Baja | Aceptado: ENT-005 §7 exige esa unicidad | — |
| 13 | Costo de una consulta más por transacción | Sin medir | Se medirá; no hay cifra | — |
| 14 | Worker comprometido: entra en comercios con tareas pendientes o cambia el contexto | Alta al existir colas | **No se impide.** Permisos mínimos, proceso y credenciales separados | B4-24 |
| 15 | Efecto externo repetido si el proceso cae antes de registrarlo | Media | Se resolverá en Fase 3 | B4-30 |
| 16 | Ampliación futura de `saas_resolver` | Media | Política de una sola fila, columnas mínimas y aprobación propia | B4-32 |
| 17 | pg-boss exige más permisos que los previstos | Media | Buscar una opción más restrictiva antes de ampliar | B4-27 |
| 18 | Conexión contaminada que vuelve al pool | Alta | Capa propia sobre el pool, demostrada en local | B4-25, 37 |
| 19 | Clave foránea validada sin ver filas, por `FORCE` | Media | **Confirmado.** Tratarla como migración de datos; el comando rechaza lo contrario, salvo dentro de un bloque `DO` | B4-23 |
| 20 | Aplicación detenida durante las migraciones de datos | Media | Ventana de mantenimiento y tiempo máximo de espera | B4-35 |
| 21 | Un trabajo se ejecuta dos veces por tareas distintas | Alta al existir colas | Una autorización activa por trabajo y estado propio del trabajo (§6.3). **Diseñado, no demostrado** | B4-30 |

Aprobar las decisiones de §11 no elimina ni rebaja ningún riesgo. Los controles del bloque 4 no protegen de forma absoluta frente a un proceso comprometido, ni garantizan que un efecto externo ocurra exactamente una vez.

## 11. Decisiones

El [registro de decisiones](../decisions/DECISION_LOG.md) contiene el estado oficial, con los identificadores F1-B4-D1 a F1-B4-D14. Lo ya aprobado no cambia: P-019, P-024 y P-011. P-013 y P-015 siguen `PROPOSED`.

**Aprobar una decisión no autoriza a implementarla.** Los pasos 2 a 5 necesitan su propia autorización.

### Aprobadas

Origen de las decisiones 1 a 5 y 11 a 13: aprobaciones expresas del usuario en la conversación, confirmadas el 2026-12-12 y consolidadas después en este documento. Origen de la 8: aprobación expresa del usuario, 2026-12-12.

| # | Decisión | Alcance aprobado y límites |
|---|---|---|
| 1 | Aceptar de forma explícita el riesgo residual de SQL arbitrario descrito en §9.2, y revisarlo tras la auditoría de Fase 1 | Solo para el MVP y con las nueve condiciones de §9.2, incluida la revisión obligatoria antes de producción. RLS no protege frente a SQL arbitrario |
| 2 | Rol independiente para el worker, con la matriz de §3.2 | Independiente de `saas_app`, con proceso y credenciales separados y privilegios mínimos. Los permisos concretos de pg-boss siguen pendientes |
| 3 | «Funciones auditadas» significa revisión humana (§8.2) más auditoría de eventos relevantes (§8.3) | Auditoría del diseño separada de la operativa. Registro selectivo: no se registra cada lectura rutinaria |
| 4 | Tablas para demostrar el aislamiento, según §11.1 | `parent_items` y `child_items`, ambas con `tenant_id`, `ENABLE`, `FORCE` y foráneas compuestas. `related_id` admite nulos; `tenant_id`, nunca. No sustituyen las pruebas sobre tablas comerciales reales |
| 5 | Nombres definitivos, según §11.2 | Roles, esquemas, contexto, funciones y la futura `work_authorizations`. No autoriza a crear esos objetos |
| 8 | Qué puede hacer un comercio suspendido | Provisional para el MVP: no puede establecer contexto (§7.8). No define ni autoriza el procedimiento de suspensión o reactivación |
| 11 | El administrador de PostgreSQL instala las funciones de `access` | Con el procedimiento completo de §2.2, para instalar y para reemplazar. Cada ejecución requiere autorización independiente |
| 12 | Políticas temporales para migrar datos | Estrategia de §4.2 con todas sus condiciones: API y worker detenidos, una transacción, sin quitar `FORCE` ni usar `BYPASSRLS`, inventario completo de comercios, políticas restringidas y limpieza antes del `COMMIT`. B4-23, B4-33, B4-34 y B4-35 deben demostrarla |
| 13 | No instalar `enter_for_job` en el bloque 4 | Se aplazan la función y sus privilegios hasta la primera cola real, con las condiciones de §7.5. **No se aprueba** ampliar `saas_resolver` ni implementar `work_authorizations` |

### Diferidas

**No están aprobadas.** Se conserva la recomendación original solo como referencia.

| # | Decisión | Recomendación | Antes de |
|---|---|---|---|
| 9 | Rol de solo lectura para el catálogo público | Sí, limitado a lo publicado | Primera ruta pública (Fase 2) |
| 10 | Mecanismo de copia de seguridad | Sin recomendación aquí; depende de P-015 | Contratar hosting |

La decisión 6, esquema y rol separados para Better Auth, se aprobó el 2026-12-12 y se aplica en el [bloque 5](F1-B5-DISENO-AUTENTICACION.md). La 7 y la 14 se aprobaron el mismo día, según la recomendación original, y se desarrollan en el [bloque 6](F1-B6-DISENO-PERMISOS-PLATAFORMA.md).

Ninguna diferida impide el bloque 4; la 9 solo impide usar la entrada por slug en rutas públicas.

### 11.1 Decisión 4: tablas de demostración

**Reales:** `tenants` (clave propia, sin `tenant_id`), `memberships` (única por comercio y usuario, con usuario global) e `integrations` (identificador externo único en toda la plataforma).

**Auxiliares**, en un esquema `isolation_test` que crean las pruebas y nunca las migraciones:

| | `parent_items` | `child_items` |
|---|---|---|
| Patrón | Registro modificable con estado. En la simulación de tareas hace a la vez de trabajo y de autorización | Detalle que solo se añade |
| Clave primaria | `tenant_id`, `id` | `tenant_id`, `id` |
| Otras restricciones | Código único por comercio. `queue_name` y `job_id`, únicos en conjunto en toda la tabla | Foránea obligatoria, con borrado en cascada, y foránea opcional |
| Permisos de `saas_app` | Leer, insertar, modificar (salvo `tenant_id` y los datos de la tarea) y borrar | Leer e insertar |
| RLS | La misma plantilla de §5, con `FORCE` y `WITH CHECK` | Igual |

La función simulada de tareas pertenece a un rol sin conexión que solo existe en la base de pruebas. Así `saas_resolver` no recibe permisos anticipados.

**Clave foránea opcional.** Une (`tenant_id`, `related_id`) con (`tenant_id`, `id`) de `parent_items`. Solo `related_id` admite nulos.

- **Al borrar el registro relacionado**, la acción debe ser `ON DELETE SET NULL` **limitada a `related_id`**. [DOC] PostgreSQL permite indicar la columna; si no se indica, intenta anular todas, incluida `tenant_id`.
- **Se conserva la integridad del comercio** porque `tenant_id` es `NOT NULL` y lo sigue exigiendo la foránea obligatoria. Si alguien olvidara indicar la columna, el borrado daría error en vez de perder el comercio.
- **Tipo de coincidencia:** debe ser `MATCH SIMPLE`, el valor por defecto. [DOC] Con `related_id` nulo no se comprueba la relación, que es lo buscado; con valor, se comprueba completa, comercio incluido. `MATCH FULL` no sirve: prohíbe que solo una de las columnas sea nula.
- **Al actualizar la clave referenciada**, la acción debe ser `NO ACTION`, en esta y en todas las foráneas compuestas. [DOC] PostgreSQL solo permite limitar las columnas al borrar, así que `ON UPDATE SET NULL` también intentaría anular `tenant_id`.

**Por qué representan a las futuras tablas comerciales:**

| Riesgo | Tabla futura | Dónde se prueba |
|---|---|---|
| Leer o cambiar datos ajenos | Productos, clientes, pedidos | `parent_items` |
| Relacionar registros de dos comercios | Ítems, variantes, reservas | `child_items` |
| Relación opcional mal definida | Producto con variante opcional | `child_items` |
| Alterar un historial | Movimientos, eventos, auditoría | `child_items` |
| Choque de códigos entre comercios | SKU, número de pedido | `parent_items` |

**Qué no representan:** concurrencia de inventario (bloque 8), auditoría sin comercio (bloque 6), colas reales ni rendimiento. La batería se escribirá para repetirse con cada tabla comercial nueva: estas pruebas no eximen a ninguna.

### 11.2 Decisión 5: nombres aprobados

| Tipo | Nombres | Cambio en la revisión 3 |
|---|---|---|
| Roles | Los ocho de §2 | Ninguno |
| Esquemas | `app`, `access`, `auth`, `pgboss` | Ninguno; `pgboss` se crea con la primera cola |
| Esquema de pruebas | `isolation_test` | Ninguno; no existe en el producto |
| Contexto | `app.tenant_id`, `app.current_tenant()` | Ninguno |
| Funciones de §7.1 a §7.4 | Las mismas | Ninguno |
| Función de tareas | `enter_for_job(queue_name, job_id)` | Parámetros nuevos; futura |
| Registro de autorización | `work_authorizations` | Nuevo; futuro |

## 12. Criterios de aceptación

**Estado:** los del bloque 4 **pasan en local**; el detalle, uno por uno, está en la [evidencia](../evidence/F1-b4-20261212-aislamiento.md). Los demás siguen en `PENDING`. Los del bloque 4 se ejecutan en PostgreSQL 18, en un contenedor propio, con las migraciones y los roles reales. El superusuario solo prepararía datos, con una excepción: en B4-31 y B4-32 actúa como `saas_resolver`, porque ningún otro rol puede asumirlo. Habría dos comercios, usuarios con los tres roles y uno que pertenece a ambos.

**Regla general: un solo dato de otro comercio leído, modificado o relacionado es FAIL del bloque completo.**

Un criterio pasa solo si se cumple todo lo indicado. «Cambio» indica la última revisión que lo modificó; «=» significa que no cambió desde la 2.

### 12.1 Criterios existentes

| ID | Cambio | Prueba | Resultado esperado | Fuente | Riesgo | Se ejecuta en |
|---|:-:|---|---|---|:-:|---|
| B4-01 | = | Atributos de roles | Ninguno tiene atributos especiales; los de ejecución no son dueños de nada; ningún rol ni base define `app.tenant_id` por defecto | ENT-001 §5.1; P-019 | 3 | Bloque 4 |
| B4-02 | = | Catálogo | Toda tabla de `app` tiene `ENABLE` y `FORCE`; políticas y permisos, incluidos los de columna, iguales a la lista cerrada. Una política de más es FAIL | ENT-001 §5.1 | 3 | Bloque 4 |
| B4-03 | R4 | Funciones | En `access` existen solo las cuatro de §3.5, parte A; son las únicas `SECURITY DEFINER` del producto; dueño, `search_path`, lenguaje, volatilidad, tipo devuelto, `EXECUTE` y código iguales a lo revisado. **`enter_for_job` no existe** | P-019 | 2, 10 | Bloque 4 |
| B4-04 | = | Contexto tras la función | Persiste hasta el final de la transacción y no después. **Va primero:** si falla, se detiene el bloque | ENT-001 §5.2 | 9 | Bloque 4 |
| B4-05 | = | Operaciones cruzadas | Leer, modificar y borrar: cero filas. Insertar: error. En las cinco tablas. Donde el rol no tenga permiso, se concede uno temporal y se revierte, para probar RLS y no solo el permiso | ENT-001 MT-03 | 3 | Bloque 4 |
| B4-06 | R4 | Relaciones cruzadas | Error en la foránea obligatoria y en la opcional. Al borrar el registro relacionado, solo `related_id` queda nulo y `tenant_id` no cambia. El catálogo muestra `NO ACTION` al actualizar en toda foránea compuesta | ENT-001 MT-04 | 3 | Bloque 4 |
| B4-07 | = | Contexto ausente, vacío y mal formado | Ausente o vacío: leer da cero filas e insertar da error. Mal formado: error | ENT-001 MT-01 | 9 | Bloque 4 |
| B4-08 | = | Segunda entrada | Entrar dos veces, en el mismo comercio o en otro, da error y no cambia el contexto | ENT-001 MT-02 | 9 | Bloque 4 |
| B4-09 | = | Pool compartido | Al menos 200 transacciones alternadas en dos conexiones, con errores, cancelaciones y cortes: cero filas ajenas | ENT-001 MT-06 | 9 | Bloque 4 |
| B4-10 | R5 | Membresías y estado del comercio | Membresía suspendida, revocada o inexistente: cero filas, contexto vacío y respuesta idéntica. Lo mismo con una membresía activa en un comercio suspendido, o con estado no reconocido si la tabla permite guardarlo. Revocar en A no afecta a B | ENT-001 MT-14; decisión 8 | 2 | Bloque 4 |
| B4-11 | = | Slug e integración | Solo entran los activos; todas las pruebas negativas de §7.3 y §7.4 dan el resultado indicado allí | ENT-001 MT-08; ENT-004 §8 | 2 | Bloque 4 |
| B4-12 | R3 | Tareas de ambos comercios, **simuladas** y sin pg-boss | Cada una opera en el suyo; comercio suspendido: cero filas y sin efecto | ENT-001 MT-07 | 7 | Bloque 4 |
| B4-13 | = | Límites del dueño y de ejecución | `saas_owner` no ve filas, ni siquiera con contexto. `saas_app` y `saas_worker` reciben error al vaciar, crear o alterar tablas y al desactivar RLS | ENT-001 §5.1 | 4 | Bloque 4 |
| B4-14 | R3 | Ausencia de pg-boss | No existe el esquema `pgboss` y ningún rol tiene permisos sobre él. La prueba con la biblioteca pasa a B4-27 | H9 | 17 | Bloque 4 |
| B4-15 | = | Código | Usar `set_config` fuera de su módulo, o consultar sin transacción de comercio, hace fallar la comprobación | ENT-009 §3.3 | 9 | Bloque 4 |
| B4-16 | = | Riesgo aceptado | Se confirma y documenta que `set_config` manual con `saas_app` **sí** cambia de comercio | Decisión 1 | 1 | Bloque 4 |
| B4-17 | R3 | Migrador y resolver | **Catálogo:** `saas_resolver` no tiene miembros, directos ni indirectos; es dueño solo de `access` y sus funciones; `saas_migrator` no es dueño de nada. **Comandos:** `SET ROLE saas_resolver` da error con `saas_migrator`, también tras asumir `saas_owner`; crear o transferir una función en `access` da error | H1 | 4 | Bloque 4 |
| B4-18 | R4 | Pertenencias y privilegios efectivos | **Catálogo:** única pertenencia `saas_owner` → `saas_migrator`, con `INHERIT` falso, `SET` verdadero y `ADMIN OPTION` falso; nadie pertenece a roles predefinidos de PostgreSQL, como `pg_read_all_data`; para cada par de roles, las tres capacidades (pertenecer, heredar y asumir) iguales a lo previsto; atributos y dueño de cada objeto en la lista cerrada; privilegios **efectivos**, incluidos los que lleguen por `PUBLIC` o por herencia, iguales a las matrices. **Comandos:** todo `SET ROLE` a otro rol desde `saas_app` y `saas_worker` da error. Que un comando falle no basta para pasar | H1; ENT-001 §5.1 | 4 | Bloque 4 |
| B4-19 | R3 | Identidad autenticada | Pasar un `user_id` de texto al módulo de contexto no compila y el tipo solo se crea en el módulo de sesión. Demuestra que evita errores, **no que sea una frontera de seguridad** | H2; ENT-001 §4.1 | 5 | Bloque 4; por la API, bloque 5 |
| B4-20 | R3 | Webhook sin validar | Lo mismo con `VerifiedWebhook`. Firma falsa: rechazo y contenido no guardado | H2; ENT-004 §8 | 5 | Tipos, bloque 4; firma, Fase 3 |
| B4-21 | R3 | Autorización de tareas, **simulada** | Tarea inexistente, completada, vencida o de otra cola: cero filas y contexto vacío. Tarea de A con un trabajo pendiente de B en su contenido: rechazada y comercio efectivo nunca B. Repetida: un solo efecto | H6; ENT-001 §5.4 | 7 | Bloque 4 |
| B4-22 | = | Revocación concurrente | Con dos conexiones, los tres casos de §7.7 dan exactamente el resultado indicado | ENT-006 §4.2 | 11 | Bloque 4 |
| B4-23 | R4 | Migración de datos | Completa: pasa y no deja políticas ni contexto. Si omite un comercio, incluso suspendido, o una fila: error y lote revertido. Migrar la propia `tenants` procesa todos los comercios. Con el procedimiento, añadir una foránea da error si hay una sola fila inválida, **también si es de un comercio suspendido**, y funciona si no hay ninguna. **Se repite sin él** y se registra el resultado, para saber si el riesgo 19 es real | H8; P-024 | 8, 19 | Bloque 4 |
| B4-24 | R3 | Matriz del worker | Privilegios efectivos sobre el producto: ninguno, aparte de los que exige la base de pruebas según §3.2. Cada acción prohibida da error | H4 | 14 | Bloque 4 |
| B4-25 | R5 | Descarte de una conexión contaminada | Con un comercio fijado en la sesión antes de `BEGIN`: la entrada da error y no se lee ninguna fila. **El proceso de PostgreSQL de esa conexión, identificado por número y hora de inicio, se descarta: desaparece y no vuelve a entregarse**. La recuperación del pool se comprueba en B4-37 | ENT-001 MT-06 | 18 | Bloque 4 |
| B4-26 | = | Registro previo al acceso excepcional | Sin registro confirmado, vencido o revocado: cero filas. Si el registro se revierte: sin acceso | H5; ENT-009 §12.3 | — | Bloque 6 |

### 12.2 Criterios nuevos

| ID | Objetivo | Preparación | Acción | Resultado esperado | Fuente | Riesgo | Se ejecuta en |
|---|---|---|---|---|---|:-:|---|
| B4-27 | Permisos reales de pg-boss | pg-boss 12.41.0 instalado por `saas_owner`; permisos de §3.3, parte B; registro de instancia desactivado | Arrancar ambos procesos; encolar con la API; reclamar, completar, reintentar y mantener con el worker; intentar cada acción de la parte C | Lo previsto funciona sin crear tablas ni escribir en el registro de instancias. Toda acción prohibida da error. Si falta un permiso: FAIL y consulta | H9; O2; D-KIT-013 | 17 | Primera cola real |
| B4-28 | Rechazar una tarea de A dirigida a B | Trabajo legítimo y pendiente en B; tarea autorizada de A | (a) Poner en la tarea de A el comercio y el trabajo de B. (b) Crear en A una autorización hacia el trabajo de B. (c) Encolar un `id` sin autorización | Las tres se rechazan; el trabajo de B no cambia y su contexto nunca se establece. Después, la tarea legítima de B se ejecuta | H6; ENT-001 §5.4 | 7 | Primera cola real |
| B4-29 | Distinguir reintentos de tareas ajenas | Tarea legítima que falla una vez; otra que agota sus intentos | Dejar que reintente; procesar la copia de «dead letter»; reenviarla con `redrive` | El reintento conserva el `id` y se ejecuta. La copia y el reenvío tienen otro `id` y se rechazan | H6 | 7 | Primera cola real |
| B4-30 | Evitar efectos duplicados | Un trabajo pendiente con su tarea autorizada | (a) Ejecutar la tarea dos veces seguidas. (b) Dos a la vez. (c) Cortar el proceso antes y después de confirmar. (d) Crear una segunda autorización activa para el mismo trabajo, también desde dos conexiones a la vez. (e) Con el trabajo ya hecho, autorizar y ejecutar una tarea nueva | (a) a (c): un solo efecto en la base. (d): la segunda da error y no queda tarea encolada. (e): ningún efecto adicional. Los efectos externos se prueban en Fase 3 | H6; B1; ENT-009 §9.3 | 7, 15, 21 | Primera cola real |
| B4-31 | Alcance actual del resolver | Esquema del bloque 4 | Consultar el catálogo; después, el superusuario asume `saas_resolver` y lee cada tabla y columna | Solo las columnas de §3.5, parte A. Escribir, o leer otra columna, tabla o `isolation_test`, da error | H7 | 2 | Bloque 4 |
| B4-32 | Alcance futuro del resolver | Autorizaciones pendientes en A y B; ampliación aprobada | El superusuario asume `saas_resolver`: leer sin solicitud; solicitar una de A y consultar sin filtro | Sin solicitud: cero filas. Con ella: como máximo esa fila. Leer `work_id` da error | H7 | 16 | Primera cola real |
| B4-33 | Políticas que amplían o limitan sin avisar | Tabla con datos en A, B y un comercio suspendido | Repetir la migración con: (a) una política permisiva previa para `saas_owner`; (b) una igual para `PUBLIC`; (c) una restrictiva previa | Las tres abortan en la fase 1 sin modificar datos. Si se omite esa fase a propósito, con (a) y (b) sigue siendo imposible escribir fuera del comercio en curso | H8; documentación de políticas | 8 | Bloque 4 |
| B4-34 | Interrupción segura | Migración en curso | Cancelar, cortar la conexión en cada fase y detener PostgreSQL de golpe | Datos y catálogo iguales al inicio; sin políticas temporales. Si el corte coincide con `COMMIT`, la fase 7 determina el resultado | H8; P-024 | 8 | Bloque 4 |
| B4-35 | Conocer los bloqueos reales | Lectura y escritura concurrentes; una transacción abierta que ya usó la tabla | Crear y retirar una política; consultar los bloqueos; provocar un deadlock y agotar la espera | Queda registrado el tipo de bloqueo, quién espera y hasta cuándo. Si la migración pierde el deadlock o agota la espera, el lote se revierte entero. Si algo difiere de §4.4: FAIL y se corrige el diseño | H8 | 20 | Bloque 4 |
| B4-36 | Instalación segura de funciones | Versión anterior instalada | (a) Archivo alterado. (b) Error a mitad del script. (c) Permiso antiguo no previsto. (d) Cambio de parámetros. (e) Función cambiada después de instalar | (a) No se ejecuta. (b) Sigue la versión anterior completa. (c) y (d) No queda ni el permiso ni la función antigua. (e) Se detecta aunque el SHA-256 del archivo coincida | Observación 7.1; decisión 11 | 10 | Bloque 4 |
| B4-37 | Destino de cada conexión y recuperación del pool | Pool de una conexión | Provocar por separado los seis casos de §6.2 y comparar el proceso de PostgreSQL, por número y hora de inicio, antes y después | Cada caso da el resultado exigido en §6.2. Tras descartar una conexión, el pool recupera su capacidad con **una conexión nueva**, sin reutilizar la descartada, y la siguiente transacción funciona | Observación 7.2; ENT-001 MT-06 | 18 | Bloque 4 |

### 12.3 Comprobar las propias pruebas

Cada uno de estos defectos, introducido a propósito, debe hacer fallar al menos una:

- quitar `FORCE` o `WITH CHECK`;
- añadir una política `USING (true)`;
- conceder `saas_resolver` a `saas_app` o a `saas_migrator`;
- fijar el contexto para toda la sesión;
- omitir un comercio, o la fase de limpieza, en una migración de datos;
- dar al worker un permiso de más;
- tomar el comercio del contenido de la tarea;
- anular también `tenant_id` en la foránea opcional;
- crear una clave foránea en la fase 3 en lugar de la 4;
- quitar la restricción de una autorización activa por trabajo, o la comprobación del estado del trabajo (primera cola real).

**Quedan para otros bloques:** intentos cruzados por la API y matriz de permisos (bloques 5 y 6), acceso excepcional (VG-09, bloque 6), y cachés, archivos y exportaciones (VG-10).

**VG-07 (asincronía) no se cierra con la simulación.** ENT-001 exige procesar tareas de ambos comercios. Si Fase 1 termina sin una cola real, habrá que decidir cómo demostrarlo antes de cerrarla.

Aprobar el bloque 4 no sustituye la auditoría de aislamiento de Fase 1.

## 13. Cambios y trazabilidad

### 13.1 Revisión 4: defectos y observaciones

Origen: auditoría de solo lectura de las revisiones 2 y 3, hecha por el mismo agente que redactó el diseño, y autorización del usuario, 2026-12-12. **No sustituye una auditoría independiente. H6 a H9 siguen abiertos.**

| Punto | Corrección | Sección | Fuente | Riesgo | Criterios | Estado |
|---|---|---|---|:-:|---|---|
| B1. Dos autorizaciones para un mismo trabajo | Una activa por trabajo y comprobación del estado del trabajo | 6.3 | ENT-009 §9.3; ENT-005 DB-15 | 21 | B4-30 | Corregido en el diseño; sin demostrar |
| B2. Claves foráneas sin fase asignada | Recuento y creación en la fase 4, con ambas tablas visibles | 4.1, 4.2 | ENT-001 MT-04 | 19 | B4-23 | Corregido en el diseño; sin demostrar |
| B2. Migrar la propia `tenants` | Lista guardada en la fase 2; T1 no coincide con T4 | 4.2, 4.3 | P-019 | 8 | B4-23 | Corregido en el diseño; sin demostrar |
| O1. Pruebas que actúan como `saas_resolver` | Excepción explícita para el superusuario | 12 | ENT-001 §5.1 | 2, 16 | B4-31, 32 | Corregida |
| O2. Accesos de pg-boss al arrancar | Versión y funciones añadidas; registro de instancia desactivado | 3.3 | D-KIT-013 | 17 | B4-27 | Hipótesis por verificar |
| O3. Comparación de funciones | Lenguaje, volatilidad y tipo devuelto | 2.2 | P-019 | 10 | B4-03, 36 | Corregida |
| O4. Evidencia del descarte | Número de proceso y hora de inicio | 6.2 | ENT-001 MT-06 | 18 | B4-25, 37 | Corregida; el mecanismo sigue por elegir |
| O5. Foránea al actualizar | `NO ACTION` en todas las compuestas | 11.1 | ENT-001 MT-04 | 3 | B4-06 | Corregida |
| O6. Roles predefinidos | Se comprueba que nadie pertenezca a ellos | 12.1 | ENT-001 §5.1 | 4 | B4-18 | Corregida |

### 13.2 Revisión 3: hallazgos de la auditoría

Origen: mandato del usuario, 2026-12-12. **Ningún hallazgo se da por cerrado.** Las decisiones 2, 12 y 13 están aprobadas (revisión 5); faltan las pruebas y lo que cada fila indica.

| Hallazgo | Corrección | Sección | Fuente | Riesgo | Criterios | Decisión | Estado |
|---|---|---|---|:-:|---|:-:|---|
| H6 | La tarea solo se identifica; comercio y trabajo salen de un registro vinculado a ella | 6.3, 7.5, 9 | ENT-001 §5.4; ENT-009 §9.3 | 7, 14, 15 | B4-12, 21, 28, 29, 30 | 13 | **Abierto.** Mecanismo especificado, sin demostrar. No protege de un worker comprometido |
| H7 | Privilegios actuales del resolver separados de los futuros | 3.5, 7.5 | ENT-001 §5.1 | 2, 16 | B4-03, 31, 32 | 13 | **Abierto.** Contradicción corregida; la ampliación futura no está aprobada |
| H8 | Procedimiento por fases, combinación de políticas, bloqueos e interrupciones | 4.1 a 4.6 | P-019; P-024 | 8, 19, 20 | B4-23, 33, 34, 35 | 12 | **Abierto.** Especificado; estrategia aprobada (decisión 12), pruebas pendientes |
| H9 | Permisos de pg-boss separados: bloque 4, primera cola y prohibiciones | 3.2, 3.3 | D-KIT-013; ENT-001 §5.1 | 17 | B4-14, 24, 27 | 2 | **Abierto.** Contradicción corregida; la matriz futura es una hipótesis |

| Observación | Corrección | Sección | Riesgo | Criterios | Estado |
|---|---|---|:-:|---|---|
| 7.1 Instalación de funciones | Procedimiento de siete pasos y límite del SHA-256 | 2.2 | 10 | B4-03, 36 | Especificada; decisión 11 aprobada, prueba pendiente |
| 7.2 Pool | Seis casos separados; se corrige una afirmación errónea | 6.2 | 18 | B4-25, 37 | **Abierta:** el mecanismo de descarte está por elegir y probar |
| 7.3 Tipos de confianza | Se aclara que no son una frontera de seguridad | 7 | 5 | B4-19, 20 | Corregida |
| 7.4 `enter_for_job` | Contrato, diseño, privilegios y pruebas, separados | 7.5 | 7, 16 | B4-03, 12, 21 | Corregida |
| 7.5 Foránea opcional | Acción limitada a `related_id` y tipo de coincidencia | 11.1 | 3 | B4-06 | Corregida; prueba pendiente |
| 7.6 Catálogo de roles | Pertenencia, herencia, atributos, dueños y privilegios efectivos | 12.1 | 4 | B4-17, 18 | Corregida; prueba pendiente |

**Hallazgos propios de esta revisión:** la posible validación en vacío de claves foráneas con `FORCE` (§4.1) y la conexión contaminada que vuelve al pool (§6.2).

### 13.3 Pendiente de documentación oficial o de pruebas

| Punto | Base actual | Cómo se resuelve |
|---|---|---|
| Bloqueo que toman crear y retirar políticas, y cola de espera | Código de PostgreSQL 18 e inferencia | **Confirmado** por B4-35 |
| Validación de claves foráneas con `FORCE` | Inferencia a partir del código | **Confirmado** por B4-23: no ve las filas inválidas |
| Contexto que persiste al salir de la función de entrada | Inferencia | **Confirmado** por B4-04 |
| Descarte de conexiones con Kysely 0.29.9 y `pg-pool` 3.14.0 | Código | **Confirmado** por B4-25 y 37 |
| Conservación del `id` en los reintentos de pg-boss | Código 12.41.0 | B4-29 |
| Permisos mínimos de pg-boss | Código 12.41.0 | B4-27 |

Fuentes consultadas el 2026-12-12: documentación de PostgreSQL 18 sobre [bloqueos](https://www.postgresql.org/docs/18/explicit-locking.html), [políticas](https://www.postgresql.org/docs/18/sql-createpolicy.html), [RLS](https://www.postgresql.org/docs/18/ddl-rowsecurity.html), [tablas y claves](https://www.postgresql.org/docs/18/sql-createtable.html), [funciones](https://www.postgresql.org/docs/18/sql-createfunction.html) y [pertenencias](https://www.postgresql.org/docs/18/catalog-pg-auth-members.html); y el código de la rama `REL_18_STABLE` (`policy.c` y `ri_triggers.c`).

### 13.4 Revisión 2

| Hallazgo | Corrección | Sección | Criterios | Situación |
|---|---|---|---|---|
| H1 | El migrador no puede asumir `saas_resolver`; `saas_owner` sale de las políticas | 2.1 a 2.4, 4 | B4-13, 17, 18 | Se mantiene; decisión 11 aprobada, pruebas pendientes |
| H2 | Ficha por función; tipos para identidad y webhook | 7 | B4-10, 11, 19 a 22 | Se mantiene, salvo las tareas, que pasan a H6 |
| H3 | Amenazas cubiertas y no cubiertas | 9 | B4-16 | Se mantiene; riesgo aceptado para el MVP en la decisión 1 |
| H4 | Matriz concreta del worker | 3.2 | B4-24 | Corregida por H9 |
| H5 | Auditoría del diseño separada de la de operaciones | 8.2, 8.3 | B4-03, 26 | Se mantiene; decisión 3 aprobada |

| Observación de la revisión 2 | Dónde |
|---|---|
| Plataforma y soporte | 8.1 |
| El dueño no lee todas las filas | 4, 8.4; B4-13 |
| Filas y cobertura en migraciones | 4.2; B4-23 |
| Contexto previo en la sesión | 6.2; B4-25 |
| Revocación concurrente | 7.7; B4-22 |
| Tiempos máximos sin fijar | 4.4, 6.1 |
| Copias pendientes de P-015 | 8.4 |
| pg-boss 12.41.0 por verificar | 3.3; B4-27 |
| Políticas unidas con `OR` | 4.3, 5; B4-02, 33 |
| Control de `SECURITY DEFINER` | 2.2, 7; B4-03 |

### 13.5 Revisión 5: decisiones aprobadas

Origen: aprobaciones expresas del usuario en la conversación, su mandato de consolidación y su cierre de la decisión 8, 2026-12-12. Solo documentación.

| Cambio | Sección |
|---|---|
| Decisiones 1 a 5 y 11 a 13 aprobadas, con su alcance y sus límites | 11 y referencias en 2, 3.2, 4.2, 7.5 y 8 |
| Decisión 8 aprobada como política provisional: los comercios suspendidos no establecen contexto | 7.1 a 7.4, 7.8, 11; B4-10 y B4-11 |
| Nueve condiciones de aceptación del riesgo 1, indicadas por el usuario | 9.2, 10, 11 |
| Decisiones 6, 7, 9, 10 y 14 diferidas | 11 |
| B4-25 comprueba el descarte; B4-37, la recuperación del pool con una conexión nueva. El mecanismo sigue por elegir y probar | 6.2, 12.1, 12.2 |
| Límites frente a procesos comprometidos y efectos externos | 10 |

Los 37 criterios siguen en `PENDING`. La instalación de las funciones de `access` fuera de las migraciones numeradas consta en [ADR-0002](../decisions/adr/ADR-0002-datos-migraciones.md). Los ENT y los prompts no cambian.

### 13.6 Revisión 6: implementación de los pasos 2 a 5

Origen: autorización D-KIT-025 y resultados de las pruebas. Las decisiones de §11 no cambian. Lo marcado con **[N]** lo eligió el agente y se señaló al usuario antes de que autorizara la integración (D-KIT-026).

| Cambio | Origen | Sección |
|---|---|---|
| Riesgo 19 confirmado. El comando rechaza `UPDATE`, `DELETE`, `MERGE`, `WITH` y claves foráneas añadidas fuera de una migración de datos | Prueba; derivado de 4.1 | 4.1, 10 |
| Una conexión cortada en uso terminaba el proceso. Corregido en la capa del pool | Prueba | 6.2 |
| El error por contexto previo usa el código propio `TC001` | [N] | 6.2 |
| El registro de migraciones y sus huellas están en el esquema `public`, propiedad de `saas_owner`. Ningún otro rol los lee | [N] | 3 |
| Formato de archivo para migraciones de datos, limitado a `UPDATE` y claves foráneas. `INSERT` y `DELETE` se rechazan hasta diseñar su inventario | [N]; más estricto que 4.2 | 4.2 |
| Una migración de datos solo se ejecuta si es la única pendiente; `--to` permite avanzar por partes. Una instalación nueva con migraciones de datos históricas necesita varias ejecuciones. **Sustituido en el bloque 5 por migraciones por tramos** (D-KIT-028) | Derivado de 4.2 | 4.2 |
| La espera máxima por bloqueo no tiene valor por defecto: sin ella, la migración de datos no empieza | Derivado de 4.4 | 4.4 |
| Nuevo módulo `db/`, separado de la API y del worker, con su propia lista de importaciones | [N]; amplía P-020 | — |

**Sin resolver:** dónde se guarda la evidencia de cada migración de datos (hoy el comando la imprime) y los tiempos máximos de consulta y transacción (§6.1).
