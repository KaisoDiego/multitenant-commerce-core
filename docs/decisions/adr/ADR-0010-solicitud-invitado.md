# ADR-0010 — Solicitud de compra e invitados

- Estado: APPROVED solo en «Decisión aprobada»; PROPOSED en «Detalles propuestos»
- Fecha: 2026-12-12
- Contexto y fuentes: ENT-001 D03, ENT-003 §4 a §8, ENT-005 D38, ENT-006 §7, ENT-008 §6, ENT-009 §6; [recomendación de stack](../../evidence/F0-stack-20261212-recommendation.md)

## Decisión aprobada

- D-KIT-017: la solicitud de compra es un pedido en `pending_merchant`, con su adelanto a Fase 2.
- D-KIT-018: rutas públicas y sesión anónima para invitados.

## Detalles propuestos

**Estado: PROPOSED.** No son decisiones; requieren aprobación expresa.

- P-016: contenido exacto del adelanto: confirmación atómica, snapshots, reservas, idempotencia y eventos del pedido. La opción elegida por el usuario mencionaba la confirmación atómica y las reservas; el resto es propuesta del agente.
- P-017: aprobación del comercio siempre manual en Fase 2 y automática configurable en Fase 4.
- P-018: rutas `/public/stores/{slug}/cart`, `/checkout/prepare`, `/checkout/confirm` y `/public/orders/{token}`; cookie opaca; el carrito del invitado se convierte en pedido y nunca se fusiona con otro.

## Alternativas consideradas

- Entidad «solicitud» separada: no existe en ENT-003 ni ENT-005 y sería transitoria.
- Rutas privadas para invitados: exigen una membresía que el invitado no tiene.

## Consecuencias positivas

Se evita una entidad desechable y se resuelven dos bloqueos de la auditoría.

## Costos y riesgos

- Fase 2 crece y recibe cambios de alto impacto.
- ENT-005 necesita entidades nuevas: sesión anónima, versión del resumen y token de consulta.

## Impacto en seguridad, tenancy y privacidad

Escribir un teléfono no demuestra identidad (ENT-001 D03); motiva la regla de no fusión de P-018.

## Aprobación requerida

P-016 a P-018. Pedidos, reservas y confirmación requieren revisión humana.
