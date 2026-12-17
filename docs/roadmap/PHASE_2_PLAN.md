# Plan de ejecución — Fase 2: Catálogo web y panel administrativo

**`FROZEN` (D-KIT-111, 2026-12-17).** Primero va el [corte vertical del bot](CORTE_VERTICAL_BOT_PLAN.md). Este plan se conserva sin cambios para cuando se retome.

## Objetivo

Publicar catálogo por comercio y permitir que clientes preparen solicitudes de compra, administradas desde el panel.

## Bloques

1. Identidad visual y configuración pública del comercio según sistema UX.
2. Página pública resuelta por slug; solo datos públicos.
3. Navegación, categorías, búsqueda y tarjetas.
4. Carrito y validación de precio/stock según contratos.
5. Checkout con rutas públicas y sesión anónima para invitados (D-KIT-018). La solicitud se registra como pedido en `pending_merchant`, sin pago ni aceptación automática del comercio (D-KIT-017).
6. Panel autenticado, selector tenant y autorización por operación.
7. Dashboard, catálogo CRUD, stock, lista/detalle y estados permitidos por rol.
8. Responsive, accesibilidad y pruebas E2E.

La gestión de clientes en el panel forma parte de esta fase (P-007, `APPROVED`).

## Detalles en propuesta

`[PROPOSAL]`, sin aprobar; ver [DECISION_LOG.md](../decisions/DECISION_LOG.md):

- P-016: confirmación atómica, snapshots, reservas, idempotencia y eventos del pedido.
- P-017: aprobación del comercio siempre manual en esta fase.
- P-018: rutas concretas, cookie opaca y carritos que nunca se fusionan.

Los cambios sobre pedidos, inventario, reservas y confirmación requieren revisión humana previa. Las reglas de O-004 deben definirse antes de calcular totales.

## Salida

Cliente explora, arma carrito y envía solicitud; comercio la ve/gestiona en panel. Aislamiento, permisos, estados y contratos se prueban. No introducir pagos online.
