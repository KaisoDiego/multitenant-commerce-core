# Plan de ejecución — Fase 4: Integración end-to-end

## Objetivo

Unificar catálogo y WhatsApp en un ciclo comercial consistente.

## Relación con Fase 2

D-KIT-017 adelanta a Fase 2 el pedido en `pending_merchant`. Lo ya verificado allí se reutiliza y se extiende a WhatsApp. El reparto exacto es `[PROPOSAL]` P-016. `[PROPOSAL]` P-017: la aprobación automática configurable se añade en esta fase.

## Bloques

1. Casos de uso comunes de carrito y pedido.
2. Resumen comercial y aceptación explícita.
3. Revalidación transaccional de precio, stock, cantidades y total.
4. Reserva/consumo/liberación de inventario conforme a estados de dominio.
5. Snapshots de ítems/precios/direcciones.
6. Persistencia atómica e idempotencia.
7. Outbox y despacho de notificaciones.
8. Reintentos/reconciliación de estados inciertos.
9. Actualización de panel y conversación.
10. Pruebas de concurrencia, duplicación, worker interrumpido y recuperación.

## Salida

Pedido confirmado explícitamente, persistido y reflejado en inventario/panel sin inconsistencias ni duplicaciones. Proveedor WhatsApp permanece desacoplado del dominio.
