# ADR-0007 — Hosting y backups

- Estado: APPROVED solo en «Decisión aprobada»; PROPOSED en «Detalles propuestos»
- Fecha: 2026-12-12
- Contexto y fuentes: ENT-007 §13, ENT-009 §13 y §14; [recomendación de stack](../../evidence/F0-stack-20261212-recommendation.md)

## Decisión aprobada

D-KIT-015: un VPS con staging separado como arquitectura de hosting.

Esta decisión **no** autoriza contratar, desplegar ni gastar.

## Detalles propuestos

**Estado: PROPOSED.** No son decisiones; requieren aprobación expresa.

- P-014: proveedor y tamaño del VPS, Docker Compose y Caddy.
- P-015: backup diario cifrado en un proveedor distinto al del VPS y restauración ensayada.
- P-001: Cloudflare R2 para archivos y copia externa.
- P-002: Grafana Cloud para observabilidad.
- P-004: SOPS + age para secretos; cifrado en base de datos para credenciales de comercios.

## Alternativas consideradas

- VPS con base gestionada: mejor recuperación; supera USD 25 con staging.
- Plataforma gestionada completa: menos operación y mayor costo.

## Consecuencias positivas

Costo bajo y portabilidad mediante contenedores estándar.

## Costos y riesgos

- Un solo servidor es un punto único de fallo.
- El margen frente a USD 25 mensuales es mínimo (O-003).
- La latencia desde Chile no está medida.

## Impacto en seguridad, tenancy y privacidad

Producción y staging aislados en configuración, credenciales y datos (ENT-009 §13.1).

## Aprobación requerida

P-001, P-002, P-004, P-014 y P-015. Toda contratación necesita autorización aparte.
