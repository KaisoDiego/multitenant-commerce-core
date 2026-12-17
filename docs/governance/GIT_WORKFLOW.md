# Protocolo Git y Pull Requests

**Estado:** política operativa propuesta para el proyecto; se aplica tras su aprobación dentro del mandato de ejecución y la autorización inicial del remoto.

## 1. Objetivo

Mantener un historial comprensible, facilitar revisión y recuperación, permitir autonomía del agente y proteger `main` y las decisiones de arquitectura/seguridad.

## 2. Estrategia de ramas

Se utiliza trunk-based development ligero:

- `main`: rama estable e integrable; siempre debe permanecer en estado verificable.
- No se crea `develop`.
- Todo trabajo se realiza en ramas cortas: `feat/<tema>`, `fix/<tema>`, `refactor/<tema>`, `test/<tema>`, `docs/<tema>` o `chore/<tema>`.
- Las ramas se mantienen acotadas a una funcionalidad o cambio coherente. Tras el merge pueden eliminarse cuando el proveedor lo permita; esta regla no impide proteger `main` contra eliminación.

## 3. Commits y unidades lógicas verificables

Un commit debe representar un conjunto coherente de cambios que implementa una responsabilidad, comportamiento, corrección o requisito identificable y cuyo resultado puede comprobarse.

No significa un commit por función, archivo o cantidad fija de líneas. La granularidad se decide por cohesión y verificabilidad:

- Suficientemente pequeño para comprender, revisar, diagnosticar y revertir.
- Suficientemente completo para tener sentido técnico.
- No mezclar funcionalidades independientes sin una razón técnica.
- No dividir artificialmente getters, campos, líneas o funciones solo para multiplicar commits.
- No acumular una funcionalidad enorme en un único commit si puede dividirse en unidades coherentes.

Ejemplo ilustrativo para categorías:

1. `feat: add category persistence model`
2. `feat: add category CRUD endpoints`
3. `test: verify category tenant isolation`
4. `docs: document category API`

Los ejemplos no imponen esa división: si dos cambios deben permanecer juntos para que el sistema sea consistente, pueden compartir commit.

Usar Conventional Commits, por ejemplo `feat:`, `fix:`, `test:`, `refactor:`, `docs:`, `chore:`, `build:` y `ci:`. Añadir scope cuando ayude, por ejemplo `feat(catalog): add category CRUD`.

## 4. Verificación por commit y TDD

Ejecutar las verificaciones pertinentes al alcance del cambio antes de considerar el commit listo: pruebas específicas, lint, type-check u otras comprobaciones aplicables. Registrar comandos, entorno y resultados en evidencia/PR cuando sean relevantes.

TDD es preferente para reglas críticas, contratos, lógica de negocio y defectos reproducibles: definir prueba, comprobar que detecta el fallo/comportamiento ausente, implementar y verificar. No se exige mecánicamente para cambios triviales, documentación o exploraciones descartables. Nunca alterar pruebas solo para hacerlas pasar sin justificación y revisión.

## 5. Pull Requests

Un PR agrupa uno o varios commits relacionados y propone integrar una funcionalidad o cambio coherente. No se crea necesariamente un PR por commit.

Un PR debe ser revisable y describir:

- Objetivo y problema que resuelve.
- Alcance incluido y exclusiones relevantes.
- Requisitos/criterios de aceptación relacionados.
- Decisiones técnicas y migraciones/impactos de datos.
- Componentes/archivos principales.
- Pruebas ejecutadas, comandos y resultados reales.
- Riesgos, limitaciones y evidencia asociada.
- Pasos de despliegue/rollback si aplica (sin ejecutar despliegues no autorizados).

Dividir PR grandes en PR incrementales cuando sea posible sin dejar `main` en un estado inconsistente. Evitar PR gigantes que combinen módulos no relacionados.

## 6. Push, remoto y protección de main

La creación/configuración inicial del repositorio remoto, la conexión de cuentas y los cambios de permisos/configuración externa requieren autorización explícita.

Una vez que el usuario autorice configurar el remoto y habilite el flujo Git, Claude Code puede autónomamente:

- Crear ramas de trabajo.
- Crear commits.
- Publicar/pushear ramas de trabajo.
- Abrir y actualizar PR.
- Responder a observaciones y actualizar la rama.

Restricciones permanentes:

- Nunca hacer push directo a `main`.
- Nunca usar force-push ni reescribir historia compartida.
- No cambiar permisos, protecciones ni configuración externa sin autorización.
- `main` debe requerir PR y checks automatizados; bloquear force-push y push directo según capacidades del proveedor.

## 7. Revisión, CI y merge

Antes de integrar:

1. CI y checks requeridos en verde.
2. Diff inspeccionado; sin secretos, artefactos temporales ni cambios ajenos.
3. Criterios de aceptación y pruebas pertinentes demostrados.
4. Revisión independiente cuando la criticidad lo requiera; el revisor inspecciona diff y evidencia, no solo el resumen del implementador.
5. Hallazgos corregidos y controles repetidos.

Se permite merge autónomo para cambios rutinarios, acotados y dentro del baseline aprobado, si se cumplen todos los controles. Requieren aprobación humana previa los cambios de stack/arquitectura/alcance y los que afecten sustancialmente RLS/aislamiento, autenticación/autorización, privacidad, secretos, integridad transaccional, inventario, confirmación de pedidos o debilitamiento de controles.

Un check fallido, riesgo crítico/alto sin resolver o evidencia insuficiente bloquea el merge.

## 8. Revisión independiente y paralelismo

Usar un agente revisor separado cuando esté disponible para cambios críticos. La revisión no sustituye pruebas automatizadas. Worktrees son opcionales y se reservan para tareas independientes con límites claros; no se paralelizan cambios que compitan por contratos, migraciones o archivos compartidos sin coordinación.

## 9. Tags y cierre de fase

Después de auditoría y aceptación de cada fase, se puede crear un tag anotado de hito si forma parte del plan de release aprobado. Los tags identifican hitos; no representan automáticamente releases comerciales ni autorización de despliegue.

## 10. Registros y recuperación

Actualizar `STATUS.md`, `TASKS.md`, `WORKLOG.md`, trazabilidad y evidencia. Registrar PR/commit, pruebas, hallazgos, decisiones y siguiente paso. No declarar completado un cambio por la existencia de un commit o PR: el criterio es la evidencia de aceptación.


## 11. Threads de Claude Projects

Los threads cloud que modifiquen código deben trabajar en ramas separadas y entregar PR o una rama revisable según la política del repositorio. El coordinador debe evitar que dos threads modifiquen simultáneamente la misma migración, contrato compartido o componente crítico. La revisión de un PR de thread sigue los mismos criterios que cualquier otro PR: CI, diff, pruebas, trazabilidad y revisión independiente cuando corresponda.
