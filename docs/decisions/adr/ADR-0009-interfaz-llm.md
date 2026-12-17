# ADR-0009 — Interfaz y proveedor de IA

- Estado: APPROVED solo en «Decisión aprobada»; PROPOSED en «Detalles propuestos»
- Fecha: 2026-12-12
- Contexto y fuentes: ENT-002 D12 y §15, ENT-006 §9.2, ENT-009 §7.5; [recomendación de stack](../../evidence/F0-stack-20261212-recommendation.md)

## Decisión aprobada

D-KIT-020: el proveedor de IA se elegirá por benchmark.

## Detalles propuestos

**Estado: PROPOSED.** No son decisiones; requieren aprobación expresa.

- P-022: interfaz común, validación de la respuesta con Zod y límite de gasto por comercio.

## Alternativas consideradas

- Elegir proveedor ahora: contradice ENT-002, que exige evaluación previa.

## Consecuencias positivas

Permite sustituir el proveedor sin tocar el dominio.

## Costos y riesgos

- El benchmark necesita un dataset de 200 a 300 mensajes en español chileno.
- Structured Outputs debe comprobarse en cada modelo candidato.

## Impacto en seguridad, tenancy y privacidad

El modelo no elige tenant, no accede a la base ni confirma operaciones. Se envía el contexto mínimo.

## Aprobación requerida

P-022 y, más adelante, el resultado del benchmark.
