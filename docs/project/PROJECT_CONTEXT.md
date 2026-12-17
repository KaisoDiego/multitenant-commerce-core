# Contexto del proyecto

**Fecha de corte:** 11-12-2026  
**Tipo:** greenfield; el estado del entorno debe verificarse.  
**Fase de diseño:** Fase 0 completada; nueve entregables aprobados según confirmación expresa del usuario.  
**Implementación:** no autorizada hasta completar las puertas de stack y mandato macro.

## Producto

SaaS multi-tenant para comercios locales que combina catálogo web público, panel administrativo y ventas conversacionales por WhatsApp. Permite administrar comercios, usuarios/membresías, productos, categorías, variantes, inventario, clientes, carritos, conversaciones, pedidos, integraciones y mensajería.

El MVP debe demostrar operación aislada de al menos dos comercios sobre una misma plataforma. El backend y el dominio son la fuente de verdad comercial.

## Actores

- Owner, Admin y Operator de comercios, con membresías por tenant.
- Clientes finales independientes por comercio.
- Administradores de plataforma con acceso excepcional, justificado, temporal, limitado, auditado y revocable.

## Restricciones de producto

No incluir en MVP pagos online, logística avanzada, app móvil nativa, canales adicionales a WhatsApp, fidelización, reviews, analítica avanzada ni CMS arbitrario. El MVP conversacional es texto; transcripción de audio queda fuera del compromiso inicial y solo puede incorporarse tras evaluación separada de beneficio, costo, complejidad y autorización.

## Estado desconocido que Claude Code debe verificar

No asumir la existencia o ausencia de repositorio, código, herramientas, infraestructura, hosting, cuentas, base de datos o configuración. La primera actividad es inventario read-only. Si el entorno está vacío, documentarlo y pasar a recomendación de stack, no inicializarlo.
