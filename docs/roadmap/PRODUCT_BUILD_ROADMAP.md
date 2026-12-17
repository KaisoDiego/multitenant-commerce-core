# Roadmap oficial de construcción del producto

**Este es el roadmap aprobado por el usuario. Conservar exactamente cinco fases.** Los criterios de salida explicitan verificación sin alterar el alcance.

**Cambios aprobados el 2026-12-12**, registrados en [DECISION_LOG.md](../decisions/DECISION_LOG.md): la solicitud web es un pedido en `pending_merchant` y se adelanta a Fase 2 (D-KIT-017); rutas públicas y sesión anónima para invitados (D-KIT-018); WhatsApp Cloud API directa en lugar de Evolution API en Fase 3 (D-KIT-016); MFA y administración mínima de plataforma en Fase 1, gestión de clientes en el panel en Fase 2 y recomendaciones en Fase 3 (P-007).

## Fase 1 — Núcleo multi-tenant

**Estado:** `VERIFIED` el 2026-12-14 (D-KIT-063): [informe final](../evidence/F1-20261214-informe-final.md).

**Objetivo:** plataforma capaz de administrar dos comercios independientes.

Entregables:
- Proyecto base.
- PostgreSQL.
- Migraciones.
- Entidades comerciales.
- Autenticación.
- Membresías.
- Resolución de tenant.
- RLS.
- Gestión de categorías.
- CRUD de productos.
- Gestión básica de inventario.

**Salida:** dos comercios aislados con usuarios, permisos, catálogo e inventario independientes; pruebas negativas de acceso cruzado con rol real de aplicación. No implementar aún catálogo público completo, WhatsApp ni motor conversacional salvo dependencias imprescindibles.

## Fase 2 — Catálogo web y panel administrativo

**Estado:** `FROZEN` el 2026-12-17 (D-KIT-111), tras la [validación comercial](../evidence/validacion-comercial-20261217.md). Antes se prepara el [corte vertical del bot](CORTE_VERTICAL_BOT_PLAN.md), que adelanta parte de la Fase 3 y solo lo mínimo de esta fase (el pedido en `pending_merchant`). El alcance de la fase no cambia; se retoma con una decisión del usuario.

**Objetivo:** un comercio puede publicar productos y recibir solicitudes de compra desde la web.

Entregables:
- Catálogo: página pública por comercio, identidad visual, buscador, categorías, tarjetas de productos, carrito, validación de precios y checkout.
- Panel: dashboard, CRUD productos, categorías, ajuste de stock, lista/detalle de pedidos y actualización de estados.
- Solicitud de compra como pedido en `pending_merchant` (D-KIT-017).
- Rutas públicas y sesión anónima para invitados (D-KIT-018).
- `[PROPOSAL]` P-016: confirmación atómica, snapshots, reservas, idempotencia y eventos del pedido en esta fase.

**Salida:** cliente explora catálogo, prepara compra y envía solicitud; comercio la administra desde panel. Checkout no implica pago ni aceptación automática del comercio: la solicitud queda en `pending_merchant`.

## Fase 3 — WhatsApp e IA

**Estado:** corte vertical en preparación ([plan](CORTE_VERTICAL_BOT_PLAN.md), PROPOSED). Nada autorizado para implementar.

**Objetivo:** cliente puede realizar pedidos por conversación.

Entregables:
- Adaptador de WhatsApp Cloud API directa (D-KIT-016).
- Recepción de webhooks.
- Identificación tenant.
- Normalización de mensajes.
- Persistencia de conversaciones.
- Parser determinista.
- Integración LLM.
- Structured Outputs.
- Búsqueda de productos.
- Validación de stock/precio.
- Respuestas automáticas.
- Fallback humano.
- Transcripción de audio solo si una evaluación posterior confirma costo, complejidad y beneficio; no debe retrasar flujo principal ni convertirlo en requisito de salida.

**Salida:** conversaciones funcionales que preparan compras sin que IA confirme operaciones comerciales. Texto es el alcance MVP aprobado; audio no forma parte del compromiso base.

## Fase 4 — Integración end-to-end

**Objetivo:** flujo comercial completo desde catálogo y WhatsApp hasta panel.

Flujo: cliente abre catálogo o escribe WhatsApp → carrito/conversación → selección de productos → validación transaccional de precio, stock, cantidades y total → confirmación explícita → aceptación cliente → pedido persistido → transacción/inventario → panel y WhatsApp.

Entregables:
- Conversión carrito a pedido.
- Confirmación transaccional.
- Descuento/reserva/consumo de stock según reglas de dominio.
- Snapshot de productos/precios.
- Notificación comercio/cliente.
- Actualización de estado.
- Outbox.
- Reintentos controlados.
- Registro de actividad.

Los entregables se conservan. Lo que Fase 2 ya haya verificado se reutiliza y se extiende a WhatsApp, sin reconstruirlo; el reparto exacto es `[PROPOSAL]` P-016.

**Salida:** pedido por cualquier canal se confirma explícitamente, persiste correctamente y se refleja en inventario y panel sin duplicaciones ni inconsistencias. Operación atómica/idempotente y resistente a concurrencia. Adaptador de WhatsApp desacoplado del dominio comercial.

## Fase 5 — Endurecimiento y preparación SaaS

**Objetivo:** preparar plataforma para comercios piloto con operación razonablemente segura y mantenible.

Entregables:
- Revisión de seguridad/aislamiento.
- Rate limiting.
- Protección de endpoints.
- Validación de archivos.
- Gestión segura de secretos.
- Backups automáticos.
- Monitoreo.
- Logs estructurados.
- Métricas básicas.
- Alertas de fallos.
- Procedimiento de recuperación.
- Documentación de operación.
- Procedimiento de alta de comercios.

**Salida:** controles de seguridad/operación verificados, procedimientos documentados y preparación para pilotos. No declarar producción segura solo por agregar controles: deben probarse.

## Reglas de secuenciación

- Mantener las cinco fases y su alcance. Las dependencias internas se pueden reordenar si no cambia el producto aprobado.
- Puede haber preparación técnica transversal, pero no anticipar funcionalidad fuera de fase sin justificación y trazabilidad.
- No convertir transcripción de audio en bloqueo.
- Las fases se cierran con evidencia y auditoría; no requieren aprobación manual de cada tarea técnica.
- El despliegue/publicación sigue siendo acción roja y requiere autorización explícita.
