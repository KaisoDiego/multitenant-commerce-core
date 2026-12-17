# Paquete de revisión directa (mandato §10.4, diseño §5.3)

Auditoría separada F1, rama `audit/f1` sobre `15c15ac` (cierre `3993a60`). Todos los comandos, desde `c:\saas-audit-f1` en Git Bash, tras `source spikes/f1-riesgos/env.sh`. Las pruebas usan `saas-test-pg18` (55433), que crean y retiran ellas mismas: una ejecución a la vez.

## 1. Matriz de §4.1 (privilegios efectivos)

- Prueba: `db/test/audit/catalog.audit.test.ts` (17 pruebas) y `db/test/audit/closed-list.audit.test.ts` (2: comparación con la lista cerrada y su inversa).
- Comando: `pnpm vitest run --config vitest.db.config.ts db/test/audit/catalog.audit.test.ts db/test/audit/closed-list.audit.test.ts`
- Salidas: `catalogo/privilegios-efectivos.txt`, `catalogo/alcance-roles.txt`, `catalogo/membresias.txt`, `catalogo/politicas.txt`, `catalogo/rls.txt`, `catalogo/security-definer.txt`, `catalogo/lista-cerrada-comparacion.txt`.
- Qué mirar: `saas_app` solo SELECT y EXECUTE de `access`/`guard`; ninguna concesión a PUBLIC; única pertenencia `saas_owner <- saas_migrator` (sin herencia); RLS y FORCE en todas las tablas de `app`; única clave foránea sin comercio, `audit_logs_chain_id_fkey` (A-01).

## 2. Inventario de rutas

- `05-inventario-rutas.md`: 39 rutas del panel con comercio, 12+4 de cuenta, 8 de plataforma, 4 de soporte.
- Manipulación de identificadores: `pnpm vitest run --config vitest.db.config.ts apps/api/test/db/audit/routes.audit.test.ts` → `16-rutas-manipulacion.txt`.
- Matriz de roles en las 39: `pnpm vitest run --config vitest.db.config.ts apps/api/test/db/audit/matrix.audit.test.ts` → `19-matriz-roles.txt`.
- Plataforma, soporte y cuenta: `pnpm vitest run --config vitest.db.config.ts apps/platform/test/db/audit/platform.audit.test.ts` → `17-plataforma-soporte-cuenta.txt`.
- Las tres rutas que eligió el usuario (`06-decisiones-usuario.md`): I2 con `inventory_id` de B, C7 con cursor y `category_id` de B, y `support-requests/:request/read` de plataforma con solicitud ajena.

## 3. Prueba concurrente de revocación (y repetición idempotente)

- `db/test/audit/revocation.audit.test.ts`: V1 y V2 × membresía, usuario, comercio; repetición × los dos mecanismos.
- Comando: `pnpm vitest run --config vitest.db.config.ts db/test/audit/revocation.audit.test.ts` → `18-revocacion.txt`. Resultado esperado hoy: 15 pasan y 3 «expected fail» (`it.fails`), que son la reproducción de A-02.
- Qué mirar: en V2, `B bloqueada por A=true`, `orden=A>B`; en la repetición, la línea «identificador de operación del servidor … ok, devolvió EL MOVIMIENTO ORIGINAL».

## 4. SQL de las funciones de mayor riesgo

Instaladas idénticas al lock (`reviewed-functions.audit.test.ts`; `catalogo/funciones-*-diferencias.txt` vacíos). Leer en `db/admin/`:

| Función | Archivo:línea |
|---|---|
| `access.enter_as_member` | `access-functions.sql:19` |
| `access.enter_as_support`, `access.support_tenant` | `access-functions.sql:94`, `:79` |
| `guard.lock_for_member`, `guard.require_role` | `guard-functions.sql:58`, `:74` |
| `guard.append_audit` | `guard-functions.sql:150` |
| `guard.change_member` | `guard-functions.sql:229` |
| `guard.create_invitation`, `revoke_invitation`, `accept_invitation` | `guard-functions.sql:297`, `:330`, `:357` |
| `guard.set_user_state`, `create_tenant`, `set_tenant_state` | `guard-functions.sql:540`, `:619`, `:667` |
| `guard.request_support`, `decide_support`, `close_support_grant`, `open_support_access`, `close_support_access` | `guard-functions.sql:700`, `:734`, `:758`, `:800`, `:836` |
| `guard.earlier_result` (A-02) | `guard-functions.sql:1044`; usada antes de `require_role` en 14 funciones, p. ej. `:1081` |
| `guard.adjust_inventory`, `set_inventory_tracking`, `set_inventory_availability` | `guard-functions.sql:1444`, `:1498`, `:1545` |

Comando para comprobar el orden de A-02: `grep -n -A6 "guard.earlier_result(v_tenant" db/admin/guard-functions.sql`.

## 5. Hallazgos críticos o altos

Ninguno confirmado como crítico o alto. A-02 se propone **medio**, pero bloquea el cierre igualmente: incumple la decisión 8 aprobada y deja B9-06 en `FAIL` (diseño §4.3, §5.4). Ver el informe.
