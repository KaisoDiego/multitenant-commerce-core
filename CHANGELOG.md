# Changelog

## 2.10.0 — 2026-12-13

- Bloque 8: inventario de cada producto directo y variante, en modalidad simple (disponible o no) o cuantificada (existencias), con movimientos inalterables.
- Ajustes con motivo y recuentos con versión, con la cabecera `Idempotency-Key` obligatoria. Las existencias nunca quedan negativas.
- PostgreSQL exige que cada cambio del inventario tenga su registro coherente, también fuera de las funciones revisadas.
- La escala de cantidades de un producto o una variante ya no se puede cambiar.
- `pnpm inventory:reconcile` compara cada inventario con sus registros y su auditoría.
- Migraciones `0008_inventory.sql`, `0009_inventory_products.sql` y `0010_inventory_variants.sql`. Las dos últimas crean el inventario de los elementos existentes con `@insert`.
- `0011_inventory_record_visibility.sql`: las comprobaciones de trazabilidad fallan cerradas si las ejecuta un rol que no ve todos los registros.

## 2.9.0 — 2026-12-13

- Bloque 7: categorías, productos y variantes del catálogo privado, con SKU único por comercio y precio en la moneda del comercio.
- Rutas del panel para listar, crear, cambiar, activar, desactivar, publicar y retirar; `POST …/visibility` para la visibilidad pública del comercio.
- La modalidad de venta de un producto y la moneda de un comercio no se pueden cambiar. Un comercio solo se crea con una moneda de `app.currencies` (por ahora, CLP).
- Migraciones `0006_catalog.sql` y `0007_tenant_currency.sql`. Esta última se detiene si algún comercio tiene una moneda no listada.

## 2.8.0 — 2026-12-12

- Bloque 6B: administración de la plataforma en un proceso aparte, `pnpm start:platform`, accesible solo desde el propio equipo.
- Crear comercios con su primer Owner; suspender y reactivar comercios y usuarios.
- Acceso de soporte de solo lectura, aprobado por un Owner, con vencimiento y registro previo de cada consulta.
- Administradores de plataforma con `pnpm platform:admin`. Rol `saas_support` y archivo `.env.support`.

## 2.7.0 — 2026-12-12

- Bloque 6A: matriz de permisos, miembros, invitaciones por enlace y configuración del comercio.
- Confirmar la identidad antes de cambiar miembros. Suspender y reactivar usuarios con `pnpm auth:account`.
- Auditoría encadenada por comercio, con verificación y checkpoints: `pnpm audit:verify`, `audit:check` y `audit:checkpoint`.
- `saas_app` ya no puede escribir en las tablas comerciales: solo mediante funciones revisadas.
- Un comercio ajeno responde 404 en lugar de 403.

## 2.6.0 — 2026-12-12

- Bloque 5: inicio de sesión, sesiones, segundo factor y límites de intentos, con Better Auth 1.7.30.
- El Owner no entra en su comercio sin segundo factor.
- Comando `pnpm auth:account` para crear y recuperar cuentas.
- Las migraciones avanzan por tramos. `pnpm db:local up` actualiza una base del bloque 4.

## 2.5.0 — 2026-12-12

- Bloque 4: roles, tablas `tenants`, `memberships` e `integrations` con RLS, funciones de entrada y comando de migraciones.
- Base local de desarrollo en un contenedor propio: `pnpm db:local up`.
- Pruebas de aislamiento contra PostgreSQL 18: `pnpm test:db`.
- Corregido: una conexión cortada mientras se usaba terminaba el proceso de la API o del worker.

## 2.4.1 — 2026-12-12

- Aprobadas P-019 (roles y RLS) y P-024 (control de migraciones). El bloque 4 sigue sin autorizar.

## 2.4.0 — 2026-12-12

- Esqueleto del monorepo: API, worker y cuatro paquetes, sin funciones comerciales.
- Comando único `pnpm check` y prueba automática de límites entre módulos.
- Aprobadas P-020, P-026 y Vitest (D-KIT-024).
- Añadida la guía de desarrollo local.

## 2.3.0 — 2026-12-12

- Ejecutadas las cuatro pruebas técnicas de Fase 1: tres pasan y la de 2FA queda parcial (O-007).
- Añadidos P-026 (lint), O-007 y O-008 (2FA), sin aprobar ni resolver.
- Código de prueba desechable en `spikes/f1-riesgos/`. Sin funciones del producto.

## 2.2.0 — 2026-12-12

- Aprobadas P-007 a P-011 y P-025; P-019 `PENDING`; P-024 reformulada, sin aprobar.
- Autorizados solo los bloques 1 y 2 de Fase 1 (D-KIT-022).
- Iniciado el repositorio Git local, con los ENT y los prompts protegidos de conversiones de final de línea.

## 2.1.0 — 2026-12-12

- Registrado el baseline tecnológico aprobado y las decisiones D-KIT-009 a D-KIT-021.
- Separadas las propuestas sin aprobar (P-001 a P-025) y los asuntos abiertos (O-001 a O-006).
- Añadidos diez ADR y dos documentos de evidencia.
- Roadmap: pedido en `pending_merchant` adelantado a Fase 2 y WhatsApp Cloud API directa en Fase 3. Se conservan las cinco fases.
- Precedencia: las decisiones posteriores registradas del usuario prevalecen sobre los ENT.
- Añadido el plan de fundaciones de Fase 1, en propuesta.
- Sin código, Git, dependencias ni infraestructura. Mandato macro pendiente.

## 2.0.0 — 2026-12-12

- Migración completa de la orientación Cursor a Claude Code (VS Code extension/CLI) y Claude Desktop.
- Añadido `CLAUDE.md` como instrucciones persistentes principales y `AGENTS.md` de compatibilidad.
- Eliminadas reglas `.cursor/rules/`; no se mantienen configuraciones de Cursor.
- Añadidas guías separadas para Claude Code local y Claude Code Projects.
- Añadidas instrucciones listas para pegar en Project settings y prompt de coordinación con threads.
- Documentadas diferencias entre sesiones locales, cloud threads y Remote Control; se advierte que cloud threads no heredan `.claude/settings.json`, hooks ni permisos locales.
- Se preservan sin cambios los nueve ENT originales, el roadmap de cinco fases y las políticas de arquitectura, autonomía y Git.
- Refuerzo de la secuencia de aprobación: auditoría read-only → baseline aprobado → mandato macro aprobado → autorización de remoto → ejecución.

## 1.1.0 — 2026-12-11

- Incorporado protocolo Git, granularidad de commits y plantilla de Pull Request.
- Incorporado protocolo de autonomía y escalamiento.
