# Bloque 9: guía de tu revisión de los cambios de alto impacto

**Estado:** revisión hecha: bloques A, B y C aprobados por el usuario (D-KIT-061), 14-12-2026, con el punto 5 de §2 aceptado como está.
**Para qué:** CLAUDE.md, D-KIT-054 y D-KIT-056 exigen tu revisión antes de integrar los cambios que tocan autorización, auditoría y migraciones. Esta guía reúne qué cambió, qué mirar y con qué comandos.

## 1. Alcance

Ya revisaste una muestra (§5.3 del diseño) sobre `3993a60`, con el [paquete de revisión directa](../evidence/f1-audit-20261213/25-paquete-revision-directa.md) del auditor. Esta guía cubre solo lo que cambió después, hasta el commit de cierre `42cad5b`.

[TEST-RESULT] `git diff --stat 3993a60 42cad5b -- . ':!docs'`: 48 archivos. Cuatro son de producto (A y B); `package.json` y `tsconfig.json` solo cambian scripts y configuración de pruebas. C es el propio `3993a60`:

| # | Archivo | Hallazgos | Commits | Impacto |
|---|---|---|---|---|
| A | `db/admin/guard-functions.sql` y su `.lock.json` | A-02, A-04, B6-25 (D-KIT-055), A-05 | `d4898f7`, `3b122a1` | Autorización: 20 funciones `SECURITY DEFINER` |
| B | `db/migrations/0012_audit_chain_tenant_key.sql`, `0013_audit_chain_tenant_fkey.sql` | A-01 | `76ab503` | Aislamiento de la auditoría; migración de datos |
| C | `db/src/local-target.ts`, `db/src/local.ts` | D-KIT-051, D-KIT-052 | `3993a60` | Solo herramienta local. Es el commit de tu muestra; se incluye porque también va a integrarse |

Los otros 42 archivos son pruebas, casos de defectos y configuración de Vitest (§5). [TEST-RESULT] `git diff 42cad5b HEAD -- . ':!docs'` está vacío: después del commit de cierre solo cambió documentación.

## 2. A: la decisión 8 en las funciones `guard`

### Qué cambió

[CODE] Antes, 19 funciones devolvían el resultado de una operación ya hecha (mismo `p_operation`) **antes** de comprobar el rol vigente. Así, un usuario revocado o degradado que repetía el identificador seguía obteniendo el resultado (A-02 en catálogo e inventario; A-04 en miembros, comercio y soporte). Ahora `guard.require_role` va **antes** de esa búsqueda. Si la autorización ya no vale, la repetición recibe `GD003` y no escribe nada.

| Grupo | Funciones | Rol exigido |
|---|---|---|
| Catálogo (A-02) | `create_category`, `update_category`, `set_category_state`, `create_product`, `update_product`, `set_product_state`, `set_product_publication`, `create_variant`, `update_variant`, `set_variant_state`, `set_tenant_visibility` | owner, admin |
| Inventario (A-02) | `adjust_inventory`, `set_inventory_tracking`, `set_inventory_availability` | owner, admin |
| Miembros y comercio (A-04) | `change_member`, `create_invitation`, `revoke_invitation` | owner |
| | `update_tenant` | owner, admin |
| Soporte (A-04) | `decide_support` | owner |

En las 19 el cambio es mover una línea, sin otra lógica. Además, `earlier_result` solo cambia su comentario: dice que quien lo use debe comprobar antes la autorización.

**`accept_invitation` (A-05, D-KIT-056).** No tiene actor con rol. Al repetir, devuelve `true` solo si se cumplen las tres condiciones de `require_role` sin el rol:

- el usuario no está suspendido;
- su membresía en ese comercio está activa;
- el comercio está activo.

Si alguna falla, devuelve `false` y no escribe.

### Qué mirar

1. **Que la línea se movió y no se duplicó ni se perdió.** Mira el diff (§6, comando 1): cada bloque debe mostrar un `+ PERFORM guard.require_role` antes de la búsqueda y un `-` en su sitio anterior.
2. **Que no queda ninguna función que repita sin comprobar antes.** [TEST-RESULT] Recorrí con un script las 25 funciones del archivo que buscan `p_operation` en `app.audit_logs`. En la versión de `42cad5b` (idéntica a HEAD):
   - 20 llaman a `require_role` antes de la repetición;
   - 3 de plataforma (`create_tenant`, `set_tenant_state`, `request_support`) llaman antes a `require_platform_admin`;
   - `accept_invitation` hace su propia comprobación;
   - `earlier_result` es solo el auxiliar de búsqueda.
3. **Que `accept_invitation` equivale a `require_role` sin rol.** Compara las líneas 74–85 (`require_role`: membresía, comercio y usuario activos) con el bloque nuevo (§6, comando 2). Diferencia deliberada: no lanza `GD003`, sino que devuelve `false`, como el resto de casos fallidos de esa función.
4. **El cambio de comportamiento que aceptas.** Un cliente que reintenta después de perder el rol recibe `GD003` en vez del resultado original. El Owner que se degrada a sí mismo y repite también lo recibe (D-KIT-055, que deja sin efecto B6-25 en ese punto). La API lo traduce como cualquier `GD003`: `authorization_error` / `permission_denied` (`packages/db/src/retries.ts`).
5. **Un punto que no cambió y conviene que conozcas.** En `decide_support`, el `SELECT … FOR NO KEY UPDATE` del permiso de soporte sigue antes de `require_role`, como antes del cambio. [INFERENCE] Un llamante sin rol puede retener ese bloqueo hasta que falle su transacción. No da acceso a datos, y el auditor no lo señaló. Lo menciono para que lo valores, no como hallazgo.
6. **El candado de funciones revisadas.** `guard-functions.lock.json` cambia el `scriptSha256` (`a3d8cfb2…`) y el `bodySha256` de las 20 funciones. Ninguna otra cambia. [TEST-RESULT] La comparación de los dos candados (`3993a60` frente a `42cad5b`) da exactamente esas 20 funciones como cambiadas, ninguna nueva y ninguna eliminada.

### Evidencia

- Antes de la corrección, 57 repeticiones tras revocar fallaban: [01](../evidence/f1-b9-20261214/01-a02-a04-rojo-codigo-anterior.txt). Después pasan las 76 y las 3 pruebas del auditor. Ver la [evidencia de correcciones](../evidence/F1-b9-20261214-correcciones.md) §1.
- Defectos que lo vigilan, todos detectados en el cierre sobre `42cad5b` (265/265):
  - B9-00 a B9-18: devuelven la repetición antes de `require_role`, uno por función;
  - B9-20: revierte A-05;
  - B9-21: mutante M2 del auditor.
- El auditor cerró A-02, A-04 y A-05 en sus reverificaciones: [primera](../evidence/F1-audit-20261214-reverificacion.md) y [de A-05](../evidence/F1-audit-20261214-reverificacion-a05.md). Falta su informe sobre A-07 y A-08, que solo tocan pruebas.

## 3. B: migraciones 0012 y 0013 (A-01)

### Qué cambió

[CODE] Hasta ahora, `audit_logs.chain_id` solo referenciaba `audit_chains (id)`. Con los disparadores desactivados, un registro del comercio A podía quedar en la cadena de B.

- **0012** añade la clave única `(tenant_id, id)` en `audit_chains`. `id` ya era único, así que no rechaza filas existentes.
- **0013** añade la foránea compuesta `audit_logs (tenant_id, chain_id) → audit_chains (tenant_id, id)`.
  - Va como migración de datos (`@data-migration`): si alguna fila existente no cumple, se detiene y revierte.
  - Los registros de plataforma tienen `tenant_id` nulo. Con `MATCH SIMPLE` la compuesta no se comprueba para ellos y sigue valiendo la foránea simple, que se conserva.

### Qué mirar

1. Que conservar la foránea simple es correcto. Sin ella, los registros de plataforma quedarían sin ninguna foránea, porque `MATCH SIMPLE` ignora la compuesta cuando hay un nulo.
2. Que ninguna función revisada cambia por esto (el candado lo confirma: 0013 no toca `guard`).
3. [INFERENCE] **Para producción, no para la Fase 1:** `ADD CONSTRAINT … FOREIGN KEY` valida toda `audit_logs` y la bloquea mientras tanto. Hoy no hay datos reales. Con una tabla grande convendría `NOT VALID` y luego `VALIDATE CONSTRAINT`. No es un hallazgo: es una nota para la fase de despliegue.

### Evidencia

- Sin la migración, la prueba del auditor aceptaba el cruce: [02](../evidence/f1-b9-20261214/02-a01-rojo-sin-migracion.txt).
- Con ella, se rechaza con `23503 audit_logs_chain_tenant_fkey`. Lo vigila el defecto B9-19.

## 4. C: base local aislada (`3993a60`)

[CODE] `LOCAL_DB_NAME` y `LOCAL_DB_PORT` crean otra base local desechable sin tocar `saas-dev-pg18`.

- Rechaza:
  - nombres que no empiecen por `saas-`;
  - el contenedor y el puerto de las pruebas (`saas-test-pg18`, 55433);
  - dar solo uno de los dos valores.
- `db:local` se niega a usar un `.env` cuyo puerto sea de otra base.
- Solo actúa sobre Docker local. Tiene su prueba en `tests/local-target.test.ts`.

Qué mirar: que no hay forma de apuntar a una base que no sea un contenedor local de este proyecto.

## 5. Lo que solo cambia pruebas

No necesita tu revisión de alto impacto, pero conviene que sepas qué hace:

| Qué | Dónde | Nota |
|---|---|---|
| Pruebas del auditor (A-01 a A-08) | `db/test/audit/`, `apps/*/test/db/audit/`, `tests/audit/` | Escritas por el auditor; van aparte (`pnpm test:audit`) |
| Repeticiones tras revocar | `db/test/retry-authorization.test.ts` | El control confirma la repetición y compara una huella de todas las filas del comercio, incluida la de `app.tenants` (A-07) |
| Corte de conexión (A-03) | `db/test/cut-connection.test.ts` | B4-08 pasa a ser detectable |
| Reloj de Docker (A-08) | `apps/api/test/db/support.ts` (`agePending`) y 7 archivos más | Las pruebas que reconcilian con 0 s retrasan 1 hora la fecha de las operaciones pendientes de su cuenta. Solo en la base de pruebas |
| Casos de defectos | `defects/cases/b9.ts` y otros | 291 clasificados, 265 aplicables |

## 6. Comandos

Todos son de solo lectura y no necesitan Docker.

```bash
# 1. Diff de las funciones guard entre tu muestra y el cierre
git diff 3993a60 42cad5b -- db/admin/guard-functions.sql

# 2. El bloque de accept_invitation y require_role en el cierre
git show 42cad5b:db/admin/guard-functions.sql | sed -n '74,85p'
git show 42cad5b:db/admin/guard-functions.sql | grep -n "Repetición: la decisión 8" -A6

# 3. Las dos migraciones
git show 42cad5b:db/migrations/0012_audit_chain_tenant_key.sql
git show 42cad5b:db/migrations/0013_audit_chain_tenant_fkey.sql

# 4. Base local aislada
git show 3993a60 -- db/src

# 5. Que después del cierre solo cambió documentación
git diff --stat 42cad5b HEAD -- . ':!docs'
```

Si quieres ver el comportamiento en una base, la prueba que lo ejercita es `db/test/retry-authorization.test.ts`, con `pnpm test:db`. No la lances mientras corre la sesión del auditor: comparten el contenedor y el puerto 55433.

## 7. Qué decides

Para cada bloque (A, B, C):

- **Aprobado:** queda autorizado para integrarse cuando cierre la Fase 1. Esa integración sigue necesitando su propia decisión: `main`, remoto y PR (O-006).
- **Cambios pedidos:** dime cuáles; se corrigen en esta rama, con prueba y regresión.

Y sobre el punto 5 de §2 (bloqueo antes de autorizar en `decide_support`): aceptarlo como está, o pedir que `require_role` pase delante del `SELECT … FOR NO KEY UPDATE`. Esto último cambiaría una función revisada y el candado.
