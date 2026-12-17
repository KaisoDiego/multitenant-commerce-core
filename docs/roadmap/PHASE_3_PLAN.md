# Plan de ejecución — Fase 3: WhatsApp e IA

## Objetivo

Habilitar conversaciones por WhatsApp que preparan compras con backend como fuente de verdad.

## Bloques

1. Adaptador de WhatsApp Cloud API directa (D-KIT-016). Antes, verificar los requisitos de Meta para operar cuentas de varios comercios (O-002).
2. Recepción, autenticación y persistencia durable de webhooks.
3. Resolución tenant por integración registrada.
4. Normalización e idempotencia de mensajes.
5. Persistencia de conversaciones y estados.
6. Parser determinista y Decision Model.
7. LLM fallback con Structured Outputs y policy engine; proveedor elegido por benchmark (D-KIT-020).
8. Búsqueda de productos y validación backend de stock/precio.
9. Plantillas de respuesta, aclaraciones y fallback humano.
10. Dataset español chileno y pruebas de falsas confirmaciones.

Las recomendaciones de productos forman parte de esta fase (P-007, `APPROVED`).

## Salida

Conversación prepara carrito/solicitud; ninguna respuesta del LLM confirma pedido. Texto es MVP. Transcripción de audio solo tras evaluación separada y autorización, sin bloquear la fase.
