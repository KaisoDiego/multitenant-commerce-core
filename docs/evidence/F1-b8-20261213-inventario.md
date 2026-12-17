# Inventario y movimientos (Fase 1, bloque 8) — 2026-12-13

**Autorización:** D-KIT-043, sobre el diseño aprobado con sus catorce decisiones (D-KIT-042); corrección focalizada del hallazgo 12, D-KIT-044. **Estado: implementado y probado en local. Integración en `main` autorizada por el usuario (D-KIT-046). Elecciones de implementación (§14 del diseño) aprobadas (D-KIT-045).**
**Diseño:** [F1-B8](../architecture/F1-B8-DISENO-INVENTARIO.md), revisión 3; lo que se decidió al implementar está en su §14. **Rama:** `feat/f1-b8-inventario`, código en los commits `d90394a`, `3e3ee85` y `0ba7adf`; corrección del hallazgo 12 en `9a5b08a`. Cómo usarlo: [LOCAL_DEVELOPMENT.md](../execution/LOCAL_DEVELOPMENT.md).

## Resultado

Según la regla de pruebas D-KIT-034: tres pasadas completas, porque el bloque cambia RLS, bloqueos, transacciones e inventario.

| Comprobación | Resultado | Registro |
|---|---|---|
| `pnpm test:db`, Windows 11 contra PostgreSQL 18 en contenedor | [TEST-RESULT] Tres pasadas sobre `0ba7adf`: 637 de 637 en cada una, a la primera | [01](f1-b8-20261213/01-test-db.txt) |
| `pnpm check`, Windows | [TEST-RESULT] Sobre `d90394a`, `3e3ee85` (cada uno en una copia aparte) y `0ba7adf`: 90 pasan; 3 omitidas porque Windows no entrega `SIGTERM` | — |
| `pnpm check`, copia limpia en Linux, `node:26.15.0-alpine` | [TEST-RESULT] 93 de 93 sobre `0ba7adf`, incluidas las 3 que Windows omite | [02](f1-b8-20261213/02-check-linux.txt) |
| 51 defectos introducidos a propósito, más 4 de la corrección | [TEST-RESULT] 42 de 51 detectados a la primera; 49 tras corregir un defecto mal planteado y el ejecutor y añadir dos pruebas. En la corrección, 54 de 55: el 20, que había dado por equivalente, se detecta con un caso nuevo; el 21 es el único equivalente (ver «Hallazgos») | [03](f1-b8-20261213/03-defectos.txt), [07](f1-b8-20261213/07-correccion-hallazgo-12.txt) |
| Corrección del hallazgo 12 (D-KIT-044) | [TEST-RESULT] La sonda demostró el fallo antes de `0011` y recibe `IN001` después; una pasada completa de `pnpm test:db` sobre `9a5b08a`, 639 de 639, y `pnpm check` en Windows, 90 pasan y 3 omitidas | [07](f1-b8-20261213/07-correccion-hallazgo-12.txt) |
| Base local de los bloques anteriores, actualizada con `pnpm db:local up` | [TEST-RESULT] `0008` a `0010` aplicadas; `pnpm db:check` sin problemas; `pnpm inventory:reconcile` sin diferencias. La base no tenía productos | [04](f1-b8-20261213/04-base-local.txt) |
| Nombre de cada prueba del bloque 8 | [TEST-RESULT] 49 de 49 en `db/test/inventory-data`, `inventory-migration`, `inventory-concurrency` y `apps/api/test/db/inventory` | [05](f1-b8-20261213/05-pruebas-b8.txt) |
| Carga mezclada de B8-19, tres semillas de 500 operaciones con 8 conexiones | [TEST-RESULT] 0 bloqueos mutuos, 0 reintentos, 0 conexiones ocupadas en las tres; reconciliación vacía | [06](f1-b8-20261213/06-carga.txt) |

**Omitido, y por qué:**

- `pnpm test:db` con Node sobre Linux. El servidor PostgreSQL de las pruebas sí es Linux.
- Recorrido con los procesos compilados y personas inventadas. Las rutas se prueban con la aplicación real, montada como en `main.ts`, contra PostgreSQL; D-KIT-034 no lo exige.
- Rendimiento: la carga de B8-19 busca bloqueos mutuos y diferencias, no mide tiempos. No hay cifras de rendimiento.
- Relleno de datos reales en la base local: no tenía productos. El relleno con datos se prueba en B8-25 con el migrador real.

Durante el desarrollo, según D-KIT-034, se ejecutaron solo las pruebas de los archivos afectados y `pnpm check` antes de los commits de código.

## Migraciones y permisos

- **`0008_inventory.sql`:** `inventory`, `inventory_movements` e `inventory_availability_changes`, con RLS forzada. Foráneas compuestas con el comercio, la modalidad y la escala del elemento.
- **Disparadores:** D1 a D4 (alta simple en la versión 1, versión +1, un registro coherente por versión, ningún registro sin cambio); registros inalterables (GD012); escala fija (GD007); inventario sin reasignar ni borrar; todo elemento vendible con inventario al confirmar (DB-04). Todos `SECURITY INVOKER` con `search_path` fijo y sin variables de sesión.
- **`0009` y `0010`:** relleno de productos directos y variantes existentes con el paso `@insert` del migrador (§3.5.1), que exige insertar exactamente las filas que faltan.
- **`saas_app`** solo lee las tres tablas de su comercio. **`saas_guard`** escribe por columnas y no puede cambiar ni borrar registros. **`saas_support`, `saas_platform`, `saas_resolver`, `saas_worker` y `saas_auth`** no tienen nada sobre el inventario.
- **Funciones de `guard`:** `adjust_inventory` (ajuste y recuento), `set_inventory_tracking`, `set_inventory_availability` e `inventory_discrepancies`, más las internas. Bloqueo del comercio y luego del inventario; clave de idempotencia con huella (GD018); auditoría en la misma transacción. Cambian `create_product` y `create_variant`, que crean el inventario.
- **`pnpm inventory:reconcile`:** informa diferencias sin corregir nada; código 1 si hay alguna.
- **`0011_inventory_record_visibility.sql`** (corrección del hallazgo 12): D3 y D4 fallan cerrados si los ejecuta un rol que no sea `saas_guard`, superusuario ni `BYPASSRLS`, porque sus comprobaciones de «no existe» solo valen si se ven todas las filas.

## Criterios de aceptación del diseño (§11)

`PASS` significa que las pruebas indicadas pasan en local. Archivos: `db/test/inventory-data` (DB), `db/test/inventory-migration` (MG), `db/test/inventory-concurrency` (CC), `apps/api/test/db/inventory` (API), `db/test/catalog` (lista cerrada), `tests/boundaries`.

| ID | Criterio | Resultado | Prueba |
|---|---|:-:|---|
| B8-01 | Esquema revisado | PASS | Lista cerrada en `db/test/catalog`; disparadores, sus funciones, restricciones e índices en DB |
| B8-02 | `saas_app` solo ve su comercio y no escribe | PASS | DB |
| B8-03 | `FORCE` alcanza al dueño | PASS | DB. No es una prueba frente a un superusuario |
| B8-04 | Ninguna relación cruza comercios ni modalidades; no se reasigna ni se borra | PASS | DB, con rol de sonda en transacción revertida |
| B8-05 | DB-05 y foráneas de escala con `FORCE` | PASS | DB y API |
| B8-06 | Disparadores bajo los roles reales y sin depender del contexto | PASS | DB |
| B8-07 | Modalidades y cantidades | PASS | DB |
| B8-08 | Registros inalterables | PASS | DB, con rol de sonda |
| B8-09 | Forma de los registros | PASS | DB, una fila por celda |
| B8-10 | Alta con inventario | PASS | API |
| B8-11 | Cambio de modalidad | PASS | API |
| B8-12 | Ajustes y recuentos | PASS | API |
| B8-13 | Disponibilidad simple | PASS | API |
| B8-14 | Idempotencia del cliente | PASS | API |
| B8-15 | Ajustes concurrentes sin pérdida | PASS | CC |
| B8-16 | Sin existencias negativas bajo concurrencia | PASS | CC |
| B8-17 | Recuento frente a ajuste | PASS | CC |
| B8-18 | Misma clave a la vez | PASS | CC, confirmada y revertida |
| B8-19 | Ciclos de §5.1 y bloqueos reales | PASS | CC: pares en ambos sentidos con la espera en `app.tenants`; prueba directa de `lock_inventory`; carga de tres semillas |
| B8-20 | Matriz de permisos | PASS | API; DB (las funciones sin la comprobación de la API) |
| B8-21 | Suspensión a mitad de la operación | PASS | DB |
| B8-22 | Identificadores de otro comercio | PASS | API |
| B8-23 | Contenido de la auditoría | PASS | DB |
| B8-24 | Auditoría en la misma transacción | PASS | DB, con la técnica de B6-16 |
| B8-25 | Relleno de los elementos existentes | PASS | MG, base desechable con el migrador real |
| B8-26 | Contrato de `@insert` | PASS | MG: 23 archivos mal formados y la ejecución |
| B8-27 | Reconciliación | PASS | DB: 16 tipos de diferencia y el comando |
| B8-28 | Listas y contratos | PASS | API |
| B8-29 | Soporte y plataforma sin inventario | PASS | DB, con una autorización activa de cada grupo |
| B8-30 | Límites del repositorio | PASS | `tests/boundaries`: las reglas se aplican a todos los archivos nuevos |
| B8-31 | Trazabilidad obligatoria | PASS | DB, con dos conexiones para la unicidad entre tablas, y con un rol de sonda que no ve la otra tabla (corrección del hallazgo 12) |

## Hallazgos

1. **La API tapaba la comprobación de rol de dos funciones.** Al quitar `require_role` de `adjust_inventory` o de `set_inventory_availability`, las pruebas de la API seguían pasando: la ruta rechaza al Operator antes de llamar. Se añadió B8-20 en DB: el Operator llama a cada función directamente y recibe GD003. El código ya era correcto.
2. **El bloqueo del comercio tapa el del inventario.** Toda escritura de `guard` en un comercio toma antes la fila de `app.tenants` con `FOR NO KEY UPDATE`, así que quitar el bloqueo del inventario no cambia ningún resultado observable hoy. Se mantiene como defensa para flujos futuros y se prueba directamente: tras `lock_inventory`, otra conexión no puede bloquear la fila, pero sí referenciarla.
3. **De los dos defectos que di por equivalentes, uno no lo era** (corregido con D-KIT-044):
   - **20, D3 sin comparar `available_before`.** Afirmé que el `CHECK` `available_before <> available_after` lo cubría. Es falso: D2 admite subir la versión de un inventario simple sin cambiar la disponibilidad, y entonces un registro «de `false` a `true`» con el inventario en `true` pasa el `CHECK`; solo `available_before` lo rechaza. Caso añadido; el defecto se detecta.
   - **21, D3 sin mirar la otra tabla en la rama cuantificada.** Invariante: una versión tiene registro en una sola tabla. Lo garantiza también D4, que al confirmar rechaza todo registro con una versión ya registrada en la otra tabla, y que desde `0011` solo comprueba con un rol que ve las dos tablas. Evidencia: D4 sin su comprobación se detecta (defecto 53), y los dos a la vez también (54), con un caso que solo esas dos comprobaciones distinguen. Riesgo residual: si D4 se desactivara, la de D3 sería la única; la lista cerrada de B8-01 detecta un disparador desactivado.
4. **Tres defectos fallaban cerrados en la preparación de las pruebas**, con el error que se espera (IN001 o «sellable item without inventory»), y el ejecutor los contaba como no detectados. Se corrigió el ejecutor para contarlos solo si el error es ese, y se comprobó el mensaje en cada caso.
5. **Un defecto estaba mal planteado:** borraba el disparador de D3 y rompía `SET CONSTRAINTS` dentro de las funciones. Ahora anula su comprobación, y se detecta.
6. **La carga no es determinista entre ejecuciones.** La semilla fija la secuencia de operaciones, no el reparto entre conexiones; los recuentos de resultados varían algo. Lo que se exige no varía: ningún bloqueo mutuo y reconciliación vacía.

## Problemas de las propias pruebas

| Problema | Solución |
|---|---|
| `TRUNCATE` de la sonda daba 0A000 y no el error del disparador | PostgreSQL lo rechaza antes, porque hay referencias. Se espera 0A000 y se añadió el caso con `CASCADE` |
| `numeric(12,3)` devuelve «14.000» | `trim_scale` en los ayudantes de la base; la API conserva la escala del elemento y las pruebas la esperan |
| La consulta de la carga daba 22P02 | Conversión explícita del parámetro |
| La carga hacía pocos ajustes sobre inventarios cuantificados | Se cuantifican los elementos iniciales y los ajustes eligen entre ellos |
| Windows reservó el rango de puertos de las pruebas (WinNAT) | El usuario reinició WinNAT; nada cambió en el proyecto |

## Límites y riesgos

- Todo se ejecutó en local con datos ficticios. No se contrató, publicó ni desplegó nada. No hay remoto ni push.
- Las pruebas las escribió el mismo agente que el código. **No sustituyen la revisión humana, que la decisión 11 exige antes de integrar, ni la auditoría independiente de Fase 1.**
- **Exclusión entre tablas (hallazgo 12, corregido):** una sonda demostró que D4 aceptaba un duplicado si quien insertaba no veía la otra tabla. Ningún rol real podía hacerlo. Desde `0011`, D3 y D4 fallan cerrados con cualquier rol que no sea `saas_guard`, superusuario ni `BYPASSRLS`. Queda: el texto de §3.2.2 del diseño aprobado decía que fallaban cerrados con otro rol (§14, punto 12); y quien administre PostgreSQL puede desactivarlos o escribir con `session_replication_role = replica`, que la reconciliación detecta como `duplicate_record`.
- El riesgo R04 (sobreventa) sigue abierto: reservas, confirmación, cancelación y consumo llegan en Fase 2.
- **Sin protección frente a quien controle PostgreSQL o el servidor:** puede desactivar disparadores y restricciones. La lista cerrada, las huellas de las funciones y la reconciliación lo detectan después, no lo impiden.

## Bloqueos de producción que siguen abiertos

- Destino externo y durable de los checkpoints de auditoría.
- Recuperación de cuentas por correo (P-003).
- Auditoría de seguridad independiente de Fase 1, con la revisión de las condiciones del riesgo 1 del bloque 4.
- Proveedor de hosting, gestión de secretos y copias con restauración probada (P-001, P-004, P-015).
