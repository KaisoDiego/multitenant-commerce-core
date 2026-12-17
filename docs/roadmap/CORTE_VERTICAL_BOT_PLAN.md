# Plan — Corte vertical del bot de WhatsApp

**Estado:** PROPOSED. Preparado por decisión del usuario (D-KIT-111). Desde D-KIT-112 el proyecto es una demostración técnica: este corte es la etapa 2 opcional, sin vía comercial; las entrevistas con comercios de §7 ya no aplican. **No hay nada autorizado para implementar:** cada bloque necesita su propia autorización, como en la Fase 1.
**Fecha:** 2026-12-17.

## 1. Por qué

La [validación comercial](../evidence/validacion-comercial-20261217.md) concluyó que las fases 1 y 2 cubren lo que las pymes ya consiguen barato (WhatsApp Business gratis, tiendas desde unos $8.000 + IVA al mes), y que el único diferenciador plausible es el pedido por conversación de la Fase 3. El usuario congeló la Fase 2 y pidió llegar antes a un bot que funcione sobre el catálogo e inventario de la Fase 1.

El roadmap sigue teniendo cinco fases. El corte adelanta una parte de la Fase 3 y lo mínimo de la Fase 2 que el bot necesita: un pedido en `pending_merchant` (D-KIT-017).

## 2. Objetivo y salida

Un cliente escribe por WhatsApp en español chileno, consulta productos, precios y disponibilidad, arma un carrito, ve un resumen y lo confirma de forma explícita. El backend registra un pedido en `pending_merchant`, y el comercio lo acepta o lo rechaza.

**Salida:**
- una demostración de punta a punta con el canal simulado, usable en las entrevistas con comercios;
- un informe de evaluación con el dataset en español chileno;
- **cero falsas confirmaciones** (ENT-002 §15.2);
- los gates VG-01 a VG-15 de ENT-002 §17 que apliquen, con su evidencia.

**Criterio fundamental (ENT-002 §17.1):** ninguna interpretación incorrecta se convierte en silencio en una operación comercial inválida.

## 3. Alcance

**Dentro:**
- Canal de WhatsApp detrás de un puerto, con dos adaptadores:
  - **simulado**, para desarrollo, pruebas y demostración: payloads con el formato de Meta y firma con un secreto de prueba;
  - **Cloud API**, que se conecta solo cuando se autoricen la cuenta y las credenciales.
- Webhook autenticado, persistencia antes del acuse, idempotencia por id de mensaje y tenant resuelto por la integración registrada (ENT-004).
- Conversación y carrito persistentes, parser determinista y Decision Model, búsqueda de productos, validación de precio y stock en el dominio, y respuestas con plantillas.
- LLM de respaldo detrás de un puerto (P-022), con Structured Outputs y validación. Queda **apagado** hasta tener el benchmark (D-KIT-020). El bot funciona sin él (VG-14).
- Dataset de 200–300 mensajes en español chileno y un arnés de evaluación reproducible (ENT-002 §15).
- Pedido mínimo: snapshot de lo aceptado, confirmación explícita del cliente y aceptación o rechazo del comercio por API.
- Fallback humano: el bot deriva al comercio cuando no entiende o cuando se lo piden.

**Fuera, por ahora:**
- catálogo web público y panel con interfaz (Fase 2, congelada);
- despacho, pagos, audio e imágenes;
- aprobación automática;
- recomendaciones (P-007; se pueden añadir después);
- despliegue y número real de WhatsApp, cada uno con su autorización.

## 4. Bloques

| Bloque | Contenido | Alto impacto | Gates ENT-002 | Modelo |
| --- | --- | --- | --- | --- |
| CV0 | Diseño con criterios numerados y decisiones de §5 | Revisión humana del diseño | — | Opus |
| CV1 | Pedido mínimo: migración, funciones `guard`, RLS, snapshot, idempotencia de la confirmación, aceptación o rechazo del comercio con descuento atómico de stock | **Sí** (pedidos, inventario, transacciones, RLS) | VG-06, VG-07, VG-08 | Opus, en la sesión principal |
| CV2 | Canal: puerto, adaptador simulado, webhook con firma, persistencia antes del acuse, deduplicación, tenant por integración | **Sí** (autenticación, tenant) | VG-10, VG-12 | Opus |
| CV3 | Conversación y carrito persistentes, parser, Decision Model, búsqueda, policy engine, plantillas, fallback humano | Parcial (las operaciones pasan por el dominio) | VG-01 a VG-05, VG-08, VG-09, VG-11, VG-14 | Opus para el policy engine; Sonnet para las plantillas |
| CV4 | Dataset en español chileno y arnés de evaluación: intención, producto, cantidades, falsas confirmaciones, aclaraciones, latencia y costo por 1.000 mensajes. Puerto del LLM con un proveedor falso | No | VG-02, VG-13, VG-15 | Sonnet para el dataset, revisado por Opus; Haiku para variaciones mecánicas |
| CV5 | Benchmark de las alternativas A, B y C (ENT-002 §15) con proveedores reales | No, pero usa credenciales y gasto | VG-15 | Sonnet |
| CV6 | Demostración de punta a punta, pruebas integrales de §17.1 (incluidos los intentos de saltarse reglas y de usar productos de otro comercio), cierre e informe | — | Todos | Opus |

Cada bloque sigue el patrón de la Fase 1: diseño, rama, cierre N2 con sus casos de defecto, revisor independiente, evidencia, PR e integración solo con autorización.

Orden: CV0 → CV1 → CV2 → CV3 → CV6. CV4 puede avanzar en paralelo a CV1–CV3: no toca migraciones ni contratos. CV5 va cuando se autoricen las credenciales.

**Ejecución** (estrategia híbrida analizada el 2026-12-17):
- Una sesión principal con Opus hace en serie todo lo de alto impacto.
- Como máximo un carril en paralelo: el dataset y el arnés de CV4, con Sonnet, en un worktree.
- Un revisor de solo lectura, con Opus.
- Sin agent teams ni threads en la nube.

## 5. Decisiones que necesita CV0

| # | Decisión | Recomendación del agente |
| --- | --- | --- |
| 1 | **O-004 para el corte** | Precios con IVA incluido, en pesos enteros. **Solo retiro en tienda**, sin despacho. El cliente puede cancelar mientras el pedido esté en `pending_merchant`; después, solo el comercio. Un pedido cancelado no se reactiva |
| 2 | **Pedido mínimo (recorte de P-016)** | Snapshot e idempotencia de la confirmación. Precio y stock se validan al confirmar y otra vez al aceptar. El stock se descuenta de forma atómica cuando el comercio acepta, sin reservas: la aceptación manual evita la sobreventa sin construir reservas. Las reservas quedan para después |
| 3 | **P-017** | Aprobación del comercio siempre manual |
| 4 | **Cola de trabajo** (P-013) | Tabla de mensajes entrantes en PostgreSQL procesada por el worker, sin pg-boss todavía. Se reevalúa con la carga real |
| 5 | **P-022** | Aprobar: interfaz común, validación con Zod y límite de gasto por comercio |
| 6 | **Credenciales y gasto del benchmark** (CV5) | Autorización aparte, con un tope de gasto y claves que pone el usuario |
| 7 | **Cuenta de Meta y número de prueba** | Autorización aparte. Antes hay que verificar O-002, los requisitos de Meta para varios comercios |
| 8 | **Cómo ve el comercio sus pedidos** | Por ahora, por API y con un aviso por WhatsApp al número del comercio. La interfaz del panel queda congelada con la Fase 2 |

## 6. Esfuerzo [INFERENCE]

Estimación inicial del agente, en horas:

| CV0 | CV1 | CV2 | CV3 | CV4 | CV5 | CV6 | Total |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 4 | 6 | 6 | 8 | 8 | 3 | 5 | 40 |

Con el margen de 2,6–3,8× de `CLAUDE.md`: **104–152 h de agente**, sin contar las revisiones humanas ni las corridas de cierre. No es un compromiso.

## 7. Validación en paralelo y condición de cierre

Mientras se construye, el usuario entrevista a 15–20 comercios de un rubro con pedidos repetitivos por WhatsApp. Usa la demostración de CV6 cuando exista, o un video antes.

[PROPOSAL] Si tras las entrevistas no hay al menos 5 comercios dispuestos a pagar un piloto, se congela la vía comercial y el proyecto queda como demostración técnica. Es una meta orientativa, no un dato publicado; la decide el usuario.
