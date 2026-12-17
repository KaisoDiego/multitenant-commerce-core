# Decisiones previas a la Fase 2

**Fase 2 congelada (D-KIT-111).** Las decisiones 1 a 4 reaparecen, recortadas, en el [corte vertical del bot](../roadmap/CORTE_VERTICAL_BOT_PLAN.md) §5. Las 5 a 7 esperan a que se retome la Fase 2. La 8 quedó resuelta con la congelación.

**Estado:** PROPOSED. Nada de este documento está aprobado. Cada punto necesita una decisión expresa del usuario, que se registra en el DECISION_LOG.
**Origen:** [auditoría previa a la Fase 2](../evidence/F1-20261217-auditoria-previa-f2.md), lista MUST.

La Fase 2 no empieza sin autorización (D-KIT-099). Estas decisiones son las que el diseño del primer bloque necesita para no rellenar huecos con supuestos.

| # | Decisión | Por qué bloquea | Recomendación del agente | Alto impacto |
| --- | --- | --- | --- | --- |
| 1 | **O-004:** impuestos, redondeo, despacho y cancelaciones | Sin estas reglas no se calculan totales ni el snapshot del pedido (ENT-003 §335 lo deja para el diseño comercial) | Ver §1 | No, pero condiciona el pedido |
| 2 | **P-016:** contenido del adelanto: confirmación atómica, snapshots, reservas, idempotencia y eventos | Define el modelo de datos del pedido | Aprobar. Los eventos se escriben en una tabla outbox dentro de la misma transacción, sin consumidor hasta que se decida P-013 (pg-boss) | **Sí** (pedidos, reservas, transacciones) |
| 3 | **P-017:** aprobación del comercio siempre manual en la Fase 2 | Define las transiciones del pedido | Aprobar. Es lo más simple y lo que ENT-003 permite («el silencio nunca equivale a aprobación») | **Sí** (confirmación de pedidos) |
| 4 | **P-018:** rutas públicas, cookie opaca y carritos que no se fusionan | Define la API pública y la sesión anónima | Aprobar | **Sí** (autenticación, tenant) |
| 5 | **Acceso público y anónimo:** rol o función de lectura del catálogo publicado, sesión anónima, límite de peticiones en rutas públicas y almacén de idempotencia con caducidad (F1-B4-D9, ENT-006 §3.6 y §4.4) | No existe ningún rol público (`db/admin/roles.sql`); la idempotencia actual solo vive en el inventario y no caduca | Diseñarlo en el bloque B0 con criterios numerados y revisión humana, antes de cualquier migración | **Sí** (RLS, autenticación) |
| 6 | **P-012:** panel como SPA y catálogo con render en servidor | Decide la arquitectura de los dos frontends. React Router 8 nunca se probó | Aprobar con un spike corto de React Router 8 (render en servidor, SPA, build con TS y oxlint) antes de B6. El spike instala dependencias: necesita autorización | No |
| 7 | **P-006:** herramientas de prueba de la interfaz, y CI | La Fase 2 exige E2E, responsive y accesibilidad. No hay CI y `main` no tiene protección técnica | Aprobar Playwright y axe. Diferir k6 hasta la Fase 5. CI mínima en GitHub Actions (lint, build, typecheck, `pnpm test`); `test:db` sigue en local. [INFERENCE] Verificar antes los minutos gratis del plan de GitHub para repositorios privados. P-005 (GitHub Pro) tiene costo: decisión aparte | No; la CI es un cambio externo |
| 8 | **Alcance de la Fase 2** | La validación comercial (2026-12-17) concluye que el diferenciador es la Fase 3 (WhatsApp) | Decidir si la Fase 2 se mantiene completa o se aligera para llegar antes a un piloto de WhatsApp con un comercio real | Cambia el alcance aprobado |
| 9 | **Autorización de la Fase 2** | D-KIT-099 | Por bloques, como en la Fase 1, empezando solo por el diseño B0 | — |

## 1. O-004: propuesta para el MVP

[PROPOSAL] Solo como punto de partida para la decisión del usuario:

- **Precios con IVA incluido.** [INFERENCE] En Chile el precio al consumidor se informa como precio final; hay que confirmarlo con la normativa vigente antes de producción. El snapshot guarda precio unitario final, cantidad y total.
- **Redondeo:** pesos chilenos enteros, sin decimales. Las líneas se calculan en enteros; no hay descuentos ni promociones en la Fase 2.
- **Despacho:** cada comercio elige retiro en tienda o despacho con un costo fijo que configura. El costo queda en el snapshot.
- **Cancelación:** el cliente puede cancelar mientras el pedido esté en `pending_merchant`; después, solo el comercio. Cancelar o rechazar libera las reservas. Un pedido cancelado no se reactiva (ENT-003).

## 2. Lo que no se decide aquí

- O-005 (retención, Ley 21.719): no bloquea el desarrollo con datos sintéticos, sí cualquier dato real.
- P-013 (pg-boss) y la integración del worker: hasta que un evento necesite consumidor.
- P-023 (OpenAPI): no bloquea; puede decidirse con los contratos de B2.
