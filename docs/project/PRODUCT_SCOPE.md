# Alcance de producto y exclusiones

## Incluido en el producto objetivo

1. Multi-tenancy, usuarios, membresías y autorización.
2. Catálogo, categorías, productos/variantes e inventario.
3. Catálogo web público y panel administrativo responsive.
4. Clientes, direcciones, carritos y pedidos.
5. WhatsApp mediante adaptador desacoplado; webhooks, conversaciones y mensajería asíncrona.
6. Motor conversacional híbrido con parser determinista, modelo de decisión y LLM fallback controlado.
7. Integración end-to-end, confirmación explícita, reservas/consumo de inventario, notificaciones y outbox.
8. Seguridad, privacidad, auditoría, retención, backups, monitoreo y procedimientos operativos.

## Exclusiones expresas del MVP

Pagos online, logística avanzada, aplicación móvil nativa, canales adicionales, fidelización, reseñas, analítica avanzada, CMS arbitrario, procesamiento de imagen/audio como interfaz comercial. La posible transcripción de audio es una evaluación opcional y no debe bloquear el flujo principal.

## Principios de producto

- Confirmar pedido requiere aceptación explícita del cliente y revalidación transaccional.
- Pedido confirmado no significa pagado.
- El LLM no puede autorizar ni ejecutar operaciones comerciales.
- Cambios relevantes de precio/stock requieren nuevo resumen y aceptación.
- No sobrearquitecturar ni ampliar alcance silenciosamente.
