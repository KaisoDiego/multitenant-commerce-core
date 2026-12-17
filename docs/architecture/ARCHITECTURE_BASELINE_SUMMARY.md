# Baseline arquitectónica consolidada — resumen operativo

**Uso:** índice operativo para Claude Code. **No sustituye** los nueve documentos originales. En caso de diferencia, revisar fuente y registrar conflicto.

## Baseline tecnológico aprobado (2026-12-12)

| Área | Decisión | Registro |
|---|---|---|
| Backend | Node 26, TypeScript, Fastify, Zod | D-KIT-009 |
| Datos | PostgreSQL 18, Kysely, migraciones SQL con el migrador de Kysely; roles separados, `FORCE RLS` y contexto por transacción | D-KIT-010, P-019, P-024 |
| Frontend | React Router 8 | D-KIT-011 |
| Autenticación | Better Auth: núcleo y 2FA, sin caché de sesión en cookies; membresías en tablas propias | D-KIT-012, P-008 a P-011 |
| Tareas asíncronas | pg-boss | D-KIT-013 |
| Repositorio | Monorepo pnpm | D-KIT-014 |
| Hosting | Un VPS con staging separado | D-KIT-015 |
| WhatsApp | Cloud API directa; cada comercio paga su consumo | D-KIT-016, D-KIT-019 |
| IA | Proveedor por benchmark | D-KIT-020 |

Nada de esto autoriza implementar, contratar ni desplegar. Propuestas y asuntos abiertos: [DECISION_LOG.md](../decisions/DECISION_LOG.md).

## Multi-tenancy y autorización

- Un comercio por tenant en MVP; sin sucursales inicialmente.
- PostgreSQL compartido con `tenant_id`, RLS, claves foráneas compuestas/equivalentes y contexto transaccional obligatorio.
- Rol de aplicación sin bypass RLS.
- Usuarios administrativos pueden pertenecer a varios tenants mediante memberships; roles Owner/Admin/Operator.
- Seleccionar tenant no concede permisos: backend valida membresía, estado y permiso en cada operación.
- Contexto tenant por transacción tras autorización; limpiarlo al finalizar. Workers establecen contexto explícitamente.
- Clientes finales separados por tenant.
- Panel: usuario autenticado → membresías → tenant seleccionado → validación backend. Catálogo: slug público resuelve tenant y expone solo recursos públicos. WhatsApp: identificador de número/cuenta registrado → integración → tenant. Nunca resolver por texto libre/LLM/payload no confiable.
- Administración global separada; acceso excepcional justificado, temporal, limitado, auditado y revocable.

## Dominio, datos e inventario

Entidades lógicas: users, tenants, memberships, platform_admins, customers, customer_addresses, customer_channel_identities, categories, products, product_variants, inventory, inventory_movements, stock_reservations, conversations, messages, carts, cart_items, orders, order_items, order_adjustments, fulfillment_details, order_events, integrations, inbound_events, outbound_messages, outbound_attempts, idempotency_records, audit_logs y configuración de retención.

- Productos directos o con variantes; inventario por elemento vendible.
- Precio vigente en catálogo y snapshots comerciales en pedido; sin historial general de precios en MVP.
- SKU opcional, único por comercio en espacio compartido de productos/variantes.
- Cantidades decimales y unidades por elemento vendible.
- Movimientos de inventario registrados y reconciliables.
- Un carrito activo por cliente+tenant; no reservar stock al agregar al carrito.
- Confirmar pedido: validar stock y reservar atómicamente cuando aplique.
- Rechazo/cancelación libera reserva; completar consume reserva y registra salida sin doble descuento.
- Direcciones múltiples; pedido conserva snapshot.
- Mensajes separados de eventos técnicos; desactivación lógica/anonimización y retención configurable.

## Estados comerciales y cumplimiento

Pedido: `pending_merchant`, `accepted`, `in_progress`, `completed`, `rejected`, `cancelled`.

Cumplimiento: `not_started`, `preparing`, `ready`, `out_for_delivery`, `fulfilled`; retiro puede omitir `out_for_delivery`.

La solicitud de compra enviada desde la web es un pedido en `pending_merchant` (D-KIT-017).

Pedido confirmado no implica pagado; pagos online fuera del MVP. Separar estado comercial, cumplimiento y estado de mensajería.

## Conversación e IA

- Motor híbrido: parser determinista, Decision Model, LLM fallback para solicitudes abiertas y Decision Policy Engine.
- LLM no selecciona tenant, no inventa IDs, no accede DB ni autoriza/ejecuta operaciones.
- No llamar LLM en cada mensaje por defecto.
- Agregar al carrito no es confirmar pedido. Resumen y aceptación explícita; backend revalida.
- Cambios relevantes de precio/stock requieren nuevo resumen y aceptación.
- Contrato normalizado: `intent`, `entities`, `candidate_refs`, `ambiguities`, `confidence`, `source`, `requires_clarification`.
- Benchmark inicial propuesto: 200–300 mensajes en español chileno; cero falsas confirmaciones observadas en conjunto crítico. No es garantía matemática.

## Mensajería y asincronía

- WhatsApp primero, con Cloud API directa (D-KIT-016), adaptador desacoplado y una integración por comercio inicialmente.
- Webhook: autenticar, resolver integración/tenant, normalizar, persistir durablemente, idempotencia, acuse rápido y procesamiento async.
- PostgreSQL y workers pueden bastar al inicio; broker no obligatorio.
- Estados proveedor normalizados más originales; eventos fuera de orden y resultados inciertos se reconcilian.
- Reintentos limitados para fallos transitorios; no reintentar errores permanentes ni resultados inciertos a ciegas.
- No prometer exactly-once. Idempotencia de mensajería separada de idempotencia comercial.

## API y límites

- REST `/api/v1`, JSON estricto; espacios `/auth`, `/public`, `/tenants/{tenant_id}` y rutas específicas de webhook.
- API → aplicación → dominio → persistencia/adaptadores. El dominio prevalece ante tensión de representación.
- Tenant explícito en rutas privadas, siempre validado en backend.
- Invitados: rutas públicas y sesión anónima (D-KIT-018); no usan rutas privadas.
- Errores uniformes; paginación híbrida; idempotencia según operación; concurrencia optimista.
- Rutas conceptuales; no exigir esquemas exhaustivos que no estén en fuente.
- Owner/Admin/Operator según matriz del entregable 0.6; no ampliar permisos por conveniencia.

## Seguridad, operación y aceptación

- MFA al menos para administradores de plataforma y Owner; autenticación reciente en operaciones sensibles.
- Webhooks autenticados; secretos protegidos; rate limits; auditoría; logs minimizados; backups cifrados y restauración verificada.
- Riesgos críticos de aislamiento, seguridad, integridad comercial y pérdida de datos bloquean lanzamiento.
- Pruebas negativas multi-tenant, manipulación de IDs, RLS, relaciones cruzadas, revocación, concurrencia, idempotencia, async, webhooks, anonimización y restauración.
- Objetivos iniciales de carga/latencia/disponibilidad/RPO/RTO del ENT-007 son objetivos, no resultados ni SLA.

## Infraestructura y diseño

- Dev/staging/prod aislados; backend/workers como procesos separados cuando convenga y compartiendo código; migraciones versionadas y revisables.
- Frontends panel/catálogo separados lógicamente; configuración externa validada al iniciar; despliegue controlado con health checks y rollback seguro.
- UX: catálogo público configurable mediante secciones predefinidas, panel responsive, checkout como solicitud/confirmación según reglas de dominio, link privado de pedido y objetivo WCAG 2.2 AA.
- No introducir CMS arbitrario, app nativa ni funciones excluidas.

## Decisiones aún abiertas

Siguen pendientes y no pueden decidirse unilateralmente:

- Las propuestas sin aprobar, entre ellas los secretos y los proveedores de servicios.
- El proveedor de IA, sujeto a benchmark.
- Los períodos de retención, los límites de reintentos y las reglas comerciales sin definir.
- Los asuntos O-001 a O-006.

Detalle en [DECISION_LOG.md](../decisions/DECISION_LOG.md).
