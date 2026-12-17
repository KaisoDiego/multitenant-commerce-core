# Matriz de trazabilidad de alto nivel

Esta matriz orienta la descomposición. Los IDs detallados de cada fuente (Dxx, invariantes, riesgos, VG y criterios) deben extraerse y mapearse a tareas/pruebas concretas durante la planificación de fase. No sustituye la trazabilidad granular exigida por ENT-007.

| Dominio/requisito | Fuente primaria | Riesgo/criterio asociado | Fase principal | Evidencia mínima |
|---|---|---|---|---|
| Resolución tenant, memberships, RLS, constraints | ENT-001, ENT-005, ENT-006, P-019, F1-B4-D1 a D5, D8 y D11 a D13 | Acceso cruzado; autorización | F1 | Pruebas positivas/negativas con 2 tenants y rol real. Auditoría separada de Fase 1: [informe](../evidence/F1-audit-20261213-cierre.md); correcciones de A-01, A-02 y A-04 (autorización vigente en repeticiones, decisión 8; cadena de auditoría del propio comercio): [evidencia](../evidence/F1-b9-20261214-correcciones.md); el auditor las dio por cerradas en la [reverificación](../evidence/F1-audit-20261214-reverificacion.md) (A-01 con el resto A-06, bajo). Cierre de Fase 1: [informe final](../evidence/F1-20261214-informe-final.md) y [auditoría separada](../evidence/F1-audit-20261213-cierre.md). |
| Usuarios, roles y revocación | ENT-001, ENT-006 | Acceso indebido/revocación | F1 | Matriz de permisos y pruebas de revocación. Cierre de Fase 1: [informe final](../evidence/F1-20261214-informe-final.md) y [auditoría separada](../evidence/F1-audit-20261213-cierre.md). |
| MFA y administración mínima de plataforma | ENT-001, ENT-006, ENT-009, P-007 | Acceso indebido | F1 | Segundo factor exigido, revocación y acceso auditado. MFA de Owner y revocación: [bloque 5](../evidence/F1-b5-20261212-autenticacion.md); permisos, suspensión y auditoría: [6A](../evidence/F1-b6a-20261212-miembros-auditoria.md); plataforma y soporte: [6B](../evidence/F1-b6b-20261212-plataforma-soporte.md). Cierre de Fase 1: [informe final](../evidence/F1-20261214-informe-final.md) y [auditoría separada](../evidence/F1-audit-20261213-cierre.md). |
| Categorías, productos, variantes | ENT-005, ENT-006, ENT-008, D-KIT-037 | Integridad catálogo | F1/F2 | CRUD, constraints y pruebas de tenant. Catálogo privado: [bloque 7](../evidence/F1-b7-20261213-catalogo.md), criterios B7-01 a B7-34 del [diseño](F1-B7-DISENO-CATALOGO.md) §11; catálogo público en F2. Cierre de Fase 1: [informe final](../evidence/F1-20261214-informe-final.md) y [auditoría separada](../evidence/F1-audit-20261213-cierre.md). |
| Inventario y movimientos | ENT-003, ENT-005, ENT-006, D-KIT-042 | Sobreventa/doble descuento | F1/F2/F4 | Atomicidad, concurrencia y reconciliación. Inventario manual: [bloque 8](../evidence/F1-b8-20261213-inventario.md), criterios B8-01 a B8-31 del [diseño](F1-B8-DISENO-INVENTARIO.md) §11. R04 sigue abierto: reservas, confirmación, cancelación y consumo llegan en F2. Cierre de Fase 1: [informe final](../evidence/F1-20261214-informe-final.md) y [auditoría separada](../evidence/F1-audit-20261213-cierre.md). |
| Catálogo público, navegación y UX | ENT-008, ENT-009 | Errores de experiencia/filtración | F2 | Pruebas funcionales, responsive y accesibilidad |
| Panel administrativo | ENT-006, ENT-008, ENT-009 | Autorización/usabilidad | F2 | Pruebas por rol y flujos end-to-end |
| Clientes, direcciones y carritos | ENT-003, ENT-005, ENT-006 | Datos cruzados/estado incorrecto | F2/F4 | Pruebas tenant, snapshots y concurrencia |
| Compra como invitado y sesión anónima | ENT-006, ENT-008, ENT-009, D-KIT-018 | Exposición de datos/carrito ajeno | F2 | Pruebas de sesión, token y aislamiento |
| WhatsApp, webhooks e identidad | ENT-004, ENT-006, ENT-007, D-KIT-016 | Webhook falso/duplicado/tenant equivocado | F3 | Firma, replay, idempotencia y aislamiento |
| Motor conversacional y LLM | ENT-002, ENT-003, ENT-009 | Falsa confirmación/interpretación | F3 | Dataset reproducible y pruebas de policy gates |
| Pedido, confirmación y reservas | ENT-003, ENT-005, ENT-006, D-KIT-017 | Duplicación/sobreventa/precio incorrecto | F2/F4 | Atomicidad, idempotencia, aceptación explícita |
| Outbox, notificaciones y workers | ENT-004, ENT-006, ENT-007 | Pérdida/duplicación async | F4 | Recuperación tras interrupción y reconciliación |
| Seguridad, privacidad y retención | ENT-001, ENT-005, ENT-007, ENT-009 | Exposición/pérdida/retención incorrecta | F5 | Auditoría, anonimización, backups/restauración |
| Observabilidad y operación | ENT-007, ENT-009 | Detección tardía/recuperación | F5 | Logs, métricas, alertas y runbooks probados |

D-KIT-017 adelanta el pedido en `pending_merchant` a Fase 2. El reparto exacto de snapshots, reservas e idempotencia entre F2 y F4 es `[PROPOSAL]` P-016.

## Regla de ejecución

Antes de implementar una tarea, asociarla a: fuente + sección/ID exacto → riesgo → criterio de aceptación → prueba → componente/archivo → evidencia → resultado. Si falta el criterio o la fuente es ambigua, registrar `[BLOCKER]` o `[PROPOSAL]` según corresponda.
