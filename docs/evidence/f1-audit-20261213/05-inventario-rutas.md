# Inventario de rutas (punto 6), commit 3993a60

Obtenido leyendo el código, no la documentación:
`grep -nE "\.(get|post|put|patch|delete)\(" apps/api/src/*-routes.ts apps/platform/src/*-routes.ts packages/http/src/session-routes.ts`,
y los bucles `STATES` (activate/deactivate), `PUBLICATION` (publish/unpublish), `supportActions` (approve/reject/revoke) y `suspend/reactivate`.

Prefijo del panel: `/api/v1/tenants/:tenant`. Columna «Ids»: identificadores manipulables en la ruta, la consulta o el cuerpo.

## Panel (API), con comercio en la ruta: 39

| # | Método y ruta | Ids manipulables |
|---|---|---|
| P1 | GET `` (el comercio) | tenant |
| P2 | PATCH `` | tenant |
| P3 | POST `/visibility` | tenant |
| P4 | GET `/members` | tenant |
| P5 | PATCH `/members/:member` | tenant, member |
| P6 | GET `/invitations` | tenant |
| P7 | POST `/invitations` | tenant |
| P8 | POST `/invitations/:invitation/revoke` | tenant, invitation |
| P9 | GET `/support-requests` | tenant |
| P10–P12 | POST `/support-requests/:request/{approve,reject,revoke}` | tenant, request |
| P13 | GET `/audit-logs?cursor=` | tenant, cursor (número de entrada) |
| C1 | GET `/categories` | tenant |
| C2 | POST `/categories` | tenant |
| C3 | GET `/categories/:category` | tenant, category |
| C4 | PATCH `/categories/:category` | tenant, category |
| C5–C6 | POST `/categories/:category/{activate,deactivate}` | tenant, category |
| C7 | GET `/products?cursor=&category_id=` | tenant, cursor (base64url: nombre e id), category_id |
| C8 | POST `/products` | tenant, category_id en el cuerpo |
| C9 | GET `/products/:product` | tenant, product |
| C10 | PATCH `/products/:product` | tenant, product, category_id en el cuerpo |
| C11–C14 | POST `/products/:product/{activate,deactivate,publish,unpublish}` | tenant, product |
| C15 | GET `/products/:product/variants` | tenant, product |
| C16 | POST `/products/:product/variants` | tenant, product |
| C17 | GET `/products/:product/variants/:variant` | tenant, product, variant |
| C18 | PATCH `/products/:product/variants/:variant` | tenant, product, variant |
| C19–C20 | POST `/products/:product/variants/:variant/{activate,deactivate}` | tenant, product, variant |
| I1 | GET `/inventory?cursor=&product_id=` | tenant, cursor (producto, variante, id), product_id |
| I2 | POST `/inventory/adjustments` | tenant, inventory_id en el cuerpo, Idempotency-Key |
| I3 | GET `/inventory/movements?cursor=&inventory_id=` | tenant, cursor (fecha, etiqueta, id), inventory_id |
| I4 | GET `/inventory/:inventory` | tenant, inventory |
| I5 | POST `/inventory/:inventory/tracking` | tenant, inventory |
| I6 | POST `/inventory/:inventory/availability` | tenant, inventory |

## Cuenta (API, `/api/v1/auth`), sin comercio en la ruta: 12 + 4 de sesión

GET `session`, GET `sessions`, POST `sessions/revoke` (id de sesión), `sessions/revoke-others`, `password`, `second-factor/{enroll,activate,backup-codes,reset}`, **POST `select-tenant` (tenant en el cuerpo)**, **POST `invitations/preview` y `invitations/accept` (token)**; y `sign-in`, `second-factor`, `sign-out`, `confirm`.

## Plataforma (`apps/platform`, `/api/v1/platform`): 8

GET `auth/session`; GET `tenants?cursor=` (slug); POST `users`; POST `tenants`; **POST `tenants/:tenant/{suspend,reactivate}`**; POST `users/{suspend,reactivate}` (usuario en el cuerpo). Más las 4 de sesión.

## Soporte (`apps/platform`, `/api/v1/platform/support-requests`): 4

POST `` (tenant en el cuerpo); GET ``; **POST `/:request/close`**; **POST `/:request/read` (scope, cursor numérico)**.

## Rutas candidatas para la revisión directa (§5.3)

Ver la propuesta en la conversación con el usuario; la elección se registra en el informe.
