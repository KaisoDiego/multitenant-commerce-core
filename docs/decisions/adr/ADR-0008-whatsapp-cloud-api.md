# ADR-0008 — WhatsApp Cloud API directa

- Estado: APPROVED solo en «Decisión aprobada»; PROPOSED en «Detalles propuestos»
- Fecha: 2026-12-12
- Contexto y fuentes: ENT-001 §4.3, ENT-004, ENT-006 §8, R07 y R09; [recomendación de stack](../../evidence/F0-stack-20261212-recommendation.md)

## Decisión aprobada

- D-KIT-016: WhatsApp Cloud API directa en lugar de Evolution API. Modifica el entregable de Fase 3 del roadmap.
- D-KIT-019: cada comercio paga su consumo de Meta.

## Detalles propuestos

**Estado: PROPOSED.** No son decisiones; requieren aprobación expresa.

- P-021: agrupar respuestas para reducir mensajes cobrables y avisar en el panel cuando un comercio se acerque a su límite gratuito o no tenga medio de pago.

## Alternativas consideradas

- Evolution API para todo: descartada. En 2.3.8, `main` y 2.4.0-rc2 su webhook de Meta no valida la firma ni garantiza persistir antes del acuse.
- Evolution API solo para envíos: descartada; añade otro servicio y otra base.

## Consecuencias positivas

Menos componentes y cumplimiento directo de ENT-004.

## Costos y riesgos

- Desde el 2026-10-01 Meta cobra los mensajes de servicio tras 1.000 gratuitos al mes por número.
- Falta verificar los requisitos de Meta para operar cuentas de varios comercios (O-002).

## Impacto en seguridad, tenancy y privacidad

ENT-004 ya exige autenticar el webhook, resolver el tenant por la integración registrada y persistir antes del acuse.

## Aprobación requerida

P-021. Crear cuentas o usar credenciales de Meta requiere autorización aparte.
