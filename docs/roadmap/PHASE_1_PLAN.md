# Plan de ejecución — Fase 1: Núcleo multi-tenant

**Fase 1 `VERIFIED` el 2026-12-14 (D-KIT-063)**, sobre el commit `7f2931a`: [informe final](../evidence/F1-20261214-informe-final.md). Integrada en `main` (D-KIT-064).

El stack está aprobado (D-KIT-009 a D-KIT-015). Los nueve bloques se autorizaron uno a uno; el mandato macro (D-KIT-006) sigue pendiente. Este plan queda como registro histórico.

## Objetivo

Administrar dos comercios independientes y demostrar aislamiento de datos, permisos, catálogo e inventario.

## Bloques sugeridos

1. Fundaciones del proyecto y configuración por entorno.
2. PostgreSQL, migraciones y estrategia de test.
3. Identidad/autenticación y sesiones.
4. Tenants, memberships, roles y revocación.
5. Resolución tenant y contexto transaccional.
6. RLS, constraints compuestas y rol de aplicación sin bypass.
7. Categorías.
8. Productos y variantes.
9. Inventario básico y movimientos.
10. Pruebas multi-tenant negativas/positivas y revisión independiente.

## Condiciones de salida

- Dos tenants creados en entorno local/test.
- Usuarios/membresías y permisos correctos.
- Consultas, mutaciones y relaciones aisladas.
- RLS probado con rol de aplicación real.
- Manipulación de tenant/IDs no permite acceso cruzado.
- Revocación/suspensión impide operaciones nuevas.
- Categorías, productos/variantes e inventario funcionan dentro de tenant.
- Migraciones reproducibles y pruebas ejecutables desde instrucciones documentadas.
- Auditoría independiente de aislamiento y evidencia guardada.

## No incluido en esta fase

Catálogo público completo, checkout, pedidos integrales, WhatsApp, LLM, pagos y despliegue. No construirlos por anticipación.

## Plan de fundaciones

**Estado: `APPROVED` (P-025), con los ajustes del 2026-12-12.** Ordena los bloques anteriores sin cambiar el objetivo ni las condiciones de salida.

### Ajustes acordados

- Bloques 1, 2 y 3 ejecutados. El bloque 4 está implementado y su integración en `main`, autorizada (D-KIT-026).
- P-007 queda aprobada: MFA y administración mínima de plataforma forman parte de Fase 1.
- P-019 y P-024 están aprobadas. El bloque 4 se autorizó en dos partes: diseño y, después, pasos 2 a 5 (D-KIT-025).
- La prueba 1 del bloque 2 es preliminar: no sustituye la auditoría de aislamiento.
- O-007 y O-008 están resueltas y el bloque 5, autorizado (D-KIT-027) con su diseño aprobado (D-KIT-028). Está implementado y su integración en `main`, autorizada (D-KIT-029).
- Del bloque 6 está autorizada la parte 6A, con condiciones (D-KIT-031). Está implementada y su integración en `main`, autorizada (D-KIT-032). La 6B está autorizada con su diseño y tres ajustes (D-KIT-033). Está implementada y su integración en `main`, autorizada (D-KIT-035).
- Bloque 7: diseño autorizado (D-KIT-036), [diseño](../architecture/F1-B7-DISENO-CATALOGO.md), revisión 2, con sus once decisiones aprobadas (D-KIT-037). Implementación autorizada (D-KIT-038) y hecha en la rama `feat/f1-b7-catalogo` ([evidencia](../evidence/F1-b7-20261213-catalogo.md)); elecciones aprobadas (D-KIT-039) e integración en `main` autorizada (D-KIT-040).
- Bloque 8: diseño autorizado (D-KIT-041), [diseño](../architecture/F1-B8-DISENO-INVENTARIO.md), revisión 3, con sus catorce decisiones aprobadas (D-KIT-042). Implementación autorizada (D-KIT-043) y hecha en la rama `feat/f1-b8-inventario` ([evidencia](../evidence/F1-b8-20261213-inventario.md)); corrección del hallazgo 12 (D-KIT-044); §14 aprobada (D-KIT-045); integración en `main` autorizada (D-KIT-046).
- Bloque 9: diseño autorizado (D-KIT-047), [diseño](../architecture/F1-B9-DISENO-AUDITORIA.md), revisión 4, con sus ocho decisiones aprobadas (D-KIT-048). Paso 2 de §10 hecho (D-KIT-049): [evidencia](../evidence/F1-b9-20261213-defectos.md). Paso 3 hecho (D-KIT-050), repetido sobre el commit de cierre `3993a60` con la base aislada de `db:local` (D-KIT-051, D-KIT-052): [evidencia](../evidence/F1-b9-20261213-cierre.md). Paso 4 hecho por el auditor (D-KIT-053): [informe](../evidence/F1-audit-20261213-cierre.md). Paso 5 hecho por el autor (D-KIT-054 a D-KIT-058), commit de cierre `42cad5b`, con dos reverificaciones del auditor ([primera](../evidence/F1-audit-20261214-reverificacion.md), [A-05](../evidence/F1-audit-20261214-reverificacion-a05.md)): [evidencia](../evidence/F1-b9-20261214-correcciones.md); A-08 y A-09 cerrados sin otra reverificación (D-KIT-061). Paso 6 hecho: O-001 cerrado administrativamente (D-KIT-060) y Fase 1 `VERIFIED` (D-KIT-063).
- El código del bloque 2 es de prueba y no se reutiliza como base del producto sin revisión.

### Secuencia

| # | Bloque | Fuentes | Riesgo principal | Criterio y prueba | Revisión humana |
|---|---|---|---|---|:-:|
| 1 | Git local y `.gitattributes` | GIT_WORKFLOW | Git altera los finales de línea de los ENT | Los nueve SHA-256 coinciden tras el primer commit | No |
| 2 | Prueba corta de riesgo | ENT-001 §5; ENT-009 §9 | El stack no cumple un requisito crítico | Las cuatro comprobaciones de abajo, con resultado registrado | Sí |
| 3 | Esqueleto, configuración y CI local | ENT-009 §13 | Límites entre módulos sin control | Build, lint, tipos y pruebas desde una instalación limpia | No |
| 4 | Roles, migraciones y RLS | ENT-001 §5; ENT-005 §6 | R01: acceso cruzado | Pruebas negativas con dos tenants y el rol real | Sí |
| 5 | Autenticación, sesiones y MFA | ENT-006 §4; ENT-009 §12.1 | R02: acceso indebido | Inicio, cierre, revocación y MFA de Owner | Sí |
| 6 | Tenants, membresías, permisos, administración mínima de plataforma y auditoría | ENT-001 D02 y §5.6; ENT-006 §4.3 | R02: permisos incorrectos | Matriz de permisos completa y revocación inmediata | Sí |
| 7 | Categorías, productos y variantes | ENT-005 §4.2; ENT-006 §5 | Relaciones entre tenants | CRUD, unicidad de SKU y claves compuestas | No |
| 8 | Inventario y movimientos | ENT-003 §8; ENT-005 §8 | R04: existencias inconsistentes | Ajustes concurrentes y reconciliación | Sí |
| 9 | Auditoría independiente | ENT-007 §11 | Cerrar sin evidencia | Condiciones de salida demostradas | Sí |

### Prueba corta de riesgo

Criterios de aprobación y fallo, definidos antes de ejecutar: [CRITERIOS.md](../../spikes/f1-riesgos/CRITERIOS.md).

1. RLS con un pool compartido: el contexto de un tenant no llega a la transacción siguiente.
2. pg-boss dentro de una transacción de Kysely: si hay rollback, la tarea no existe.
3. Better Auth con 2FA: una sesión sin segundo factor no alcanza rutas protegidas.
4. TypeScript 7 con las herramientas de lint, pruebas y build.

Si alguna falla, se detiene el bloque afectado y se consulta al usuario antes de cambiar el stack.

### Entorno local

PostgreSQL 18 en un contenedor con puerto propio, sin usar ni modificar las instancias ya instaladas en el equipo. Node 26 y las dependencias se instalan solo en el entorno local (autorizado en D-KIT-022).

### Datos que ENT-005 no contempla

- **Fase 1:** visibilidad pública del comercio, separada de su estado operativo.
- **Fase 2:** configuración de aprobación manual, sesión anónima, versión del resumen aceptado y token de consulta del pedido.

### Funciones sin fase asignada

P-007, `APPROVED`: MFA y administración mínima de plataforma en Fase 1; gestión de clientes en el panel en Fase 2; recomendaciones en Fase 3.

### Estimación

| Bloque | Estimación inicial | Con margen de 2,6 a 3,8 | Tiempo real |
|---|---:|---:|---|
| Documentación y 1 | 20 min | 52 a 76 min | Unos 10 min |
| 2 | 60 min | 156 a 228 min | Unos 30 min, incluidas interrupciones y red lenta |
| 3 | Sin registrar antes de empezar | — | Unos 25 min |

Son tiempos de agente, sin contar la revisión del usuario. Estos bloques eran pequeños y repetibles: no justifican reducir el margen en los siguientes.
