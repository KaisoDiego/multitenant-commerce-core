# Recomendación de stack — 2026-12-12

**Origen:** `prompts/02_STACK_RECOMMENDATION.md`.
**Naturaleza:** resumen de la recomendación. Lo aprobado consta únicamente en [DECISION_LOG.md](../decisions/DECISION_LOG.md).
**Precios:** consultados el 2026-12-12, sin impuestos salvo indicación. Deben revisarse antes de contratar.

## Criterios del usuario

Backend revisable en TypeScript o Python; hasta USD 25 mensuales de infraestructura, sin IA ni WhatsApp; repositorio en la carpeta actual.

## Comparación

Escala relativa: 3 es el mejor ajuste y 1 el peor. Es criterio técnico, no una medición.

| Área | Opción | Seguridad e integridad | Productividad | Costo y operación |
|---|---|:-:|:-:|:-:|
| Backend | **Fastify** | 3 | 3 | 3 |
| | NestJS | 3 | 2 | 2 |
| | FastAPI | 3 | 2 | 3 |
| Datos | **Kysely + SQL** | 3 | 2 | 3 |
| | Drizzle | 2 | 3 | 3 |
| | Prisma | 2 | 3 | 2 |
| Frontend | **React Router 8** | 3 | 3 | 3 |
| | Next.js 16 | 3 | 3 | 2 |
| Autenticación | **Better Auth** | 2 | 3 | 3 |
| | Servicio gestionado | 3 | 3 | 2 |
| Tareas | **pg-boss** | 3 | 3 | 3 |
| | Graphile Worker | 3 | 2 | 3 |
| Hosting | **VPS** | 2 | 2 | 3 |
| | VPS + base gestionada | 3 | 3 | 1 |

**Alternativa global viable:** FastAPI, SQLAlchemy/Alembic y Procrastinate, con los mismos frontends.

## Estimación mensual de infraestructura

Escenario con elementos que siguen en propuesta (P-001 a P-005 y P-014). No autoriza gastos.

| Concepto | USD | Certeza |
|---|---:|---|
| VPS producción: 4 vCPU, 8 GB | 10,00 | Fuente secundaria; OVHcloud anuncia «desde 8,50» |
| VPS staging: 2 vCPU, 4 GB | 5,35 | Fuente secundaria; OVHcloud anuncia «desde 4,54» |
| GitHub Pro | ~4 | Precio estimado |
| R2, Grafana Cloud y Resend en plan gratuito | 0 | Página oficial |
| Dominio prorrateado | ~1 | Estimación |
| **Subtotal** | **~20** | |
| **Con 19 % de IVA, si corresponde** | **~24** | Estimación |

## WhatsApp

- Meta cobra los mensajes de servicio tras 1.000 gratuitos al mes por número desde el 2026-10-01 (página oficial).
- Tarifa en Chile de unos USD 0,02 por mensaje (fuente secundaria).
- [INFERENCE] 2.000 respuestas al mes costarían unos USD 20 a un comercio.
- [CODE] En Evolution API 2.3.8, `main` y 2.4.0-rc2, el webhook de Meta no valida la firma y responde sin garantizar la persistencia del evento.

## Candidatos de IA para el benchmark

| Candidato | Entrada / salida por millón de tokens | Certeza |
|---|---|---|
| Claude Haiku 5.5 | USD 0,10 / 0,50 | Página oficial |
| GPT-6 Luna | USD 0,10 / 0,50 | Página oficial |
| Gemini Flash-Lite | Desde USD 0,25 / 1,50 | Fuentes secundarias |

La recomendación la redactó un modelo de Anthropic, uno de los candidatos. El benchmark debe ser reproducible e independiente de esa circunstancia.

## Fuentes

- WhatsApp: [precios de Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing), [tarifas en Chile](https://apolloti.cl/blog/cuanto-cuesta-whatsapp-business-api-chile)
- Evolution: [versiones](https://github.com/evolution-foundation/evolution-api/releases), [webhook 2.3.8](https://github.com/evolution-foundation/evolution-api/blob/2.3.8/src/api/integrations/channel/meta/meta.router.ts)
- Hosting: [OVHcloud](https://us.ovhcloud.com/vps/), [OVH sin compromiso](https://bestusavps.com/reviews/ovh/), [Hetzner](https://www.hetzner.com/cloud/cost-optimized), [Lightsail](https://aws.amazon.com/lightsail/pricing/), [Supabase](https://supabase.com/pricing)
- Servicios: [R2](https://developers.cloudflare.com/r2/pricing/), [Grafana](https://grafana.com/pricing/), [Resend](https://resend.com/pricing), [planes de GitHub](https://docs.github.com/en/get-started/learning-about-github/githubs-plans)
- Plataforma: [Node](https://nodejs.org/en/blog/announcements/evolving-the-nodejs-release-schedule), [PostgreSQL](https://www.postgresql.org/support/versioning/), [pg-boss](https://github.com/timgit/pg-boss), [Drizzle](https://orm.drizzle.team/docs/latest-releases)
- Better Auth: [junio](https://better-auth.com/blog/security-update-june-2026), [noviembre](https://vercel.com/kb/bulletin/better-auth-november-2026-security-release), [2FA y caché de sesión](https://osv.dev/vulnerability/GHSA-xg6x-h9c9-2m83)
- IA: [Claude](https://platform.claude.com/docs/en/about-claude/pricing), [OpenAI](https://developers.openai.com/api/docs/pricing), [Gemini](https://www.requesty.ai/blog/gemini-api-pricing)
- Ley 21.719: [aprobación en el Congreso](https://www.bezal.cl/blog/congreso-despacha-postergacion-ley-21719), [posible publicación](https://impulsify.cl/impulsos/ley-21719-datos-personales-entrada-en-vigencia)

## Limitaciones

No se ejecutó ninguna prueba del stack, medición de latencia ni contratación.
