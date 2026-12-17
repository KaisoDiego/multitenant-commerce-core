# Protocolo de autonomía y escalamiento

## 1. Objetivo

Permitir que Claude Code construya el producto completo sin supervisión humana por tarea, manteniendo control explícito sobre decisiones de alto impacto, datos, seguridad, costos y efectos externos.

## 2. Gates de autorización

### Gate A — Auditoría inicial

Read-only. Puede inspeccionar carpeta, Git, herramientas, versiones, archivos de configuración no secretos, documentación y estado local. No puede crear/modificar archivos, instalar, inicializar, migrar, desplegar ni crear recursos.

### Gate B — Baseline tecnológico

El agente presenta comparación de opciones y recomendación. El usuario aprueba explícitamente stack, proveedores principales, arquitectura de ejecución/hosting inicial, estrategia de repositorios/proyectos y decisiones fundacionales. Sin esta aprobación no hay scaffolding.

### Gate C — Mandato macro

El usuario autoriza explícitamente construcción autónoma de las cinco fases dentro del alcance y límites. Sin este mandato no se implementa.

## 3. Niveles de acción tras Gate B y C

### Verde — autónomo

- Crear/modificar archivos dentro del proyecto.
- Implementar/refactorizar dentro del alcance y stack aprobados.
- Instalar dependencias aprobadas.
- Crear y aplicar migraciones en DB local/test.
- Crear datos sintéticos y fixtures.
- Ejecutar pruebas, lint, type-check, builds y análisis estático.
- Corregir errores ordinarios y reordenar tareas.
- Delegar tareas independientes y revisar resultados.
- Actualizar documentación, estado y evidencias.

### Ámbar — proceder con cautela y registrar

- Dependencia adicional menor, compatible y reversible dentro del stack aprobado.
- Decisiones internas equivalentes no fijadas por documentos.
- Reorganización de módulos sin cambiar límites ni contratos.
- Ajustes de estrategia de test o delegación.

Si la decisión cambia costo recurrente, superficie de ataque, arquitectura o mantenimiento de forma material, escalar.

### Rojo — autorización explícita previa

- Cambiar stack, proveedor principal, arquitectura aprobada, tenancy, seguridad, contratos o alcance.
- Configurar o crear inicialmente un remoto compartido, desplegar/publicar o cambiar infraestructura/cuentas externas. Una vez autorizado y configurado el remoto y habilitado el flujo Git, se permite push autónomo únicamente a ramas de trabajo y apertura de PR; nunca push directo a `main`.
- Acceder, crear, copiar, rotar o transmitir secretos/credenciales reales.
- Operaciones destructivas o irreversibles sobre datos no locales/compartidos.
- Crear servicios cloud o costos externos nuevos/relevantes.
- Usar datos personales/producción no anonimizados sin autorización.
- Reducir controles, ignorar fallos críticos o falsear evidencia.

## 4. Bloqueos

No escalar errores ordinarios corregibles. Escalar contradicciones documentales materiales, requisito con impacto comercial/seguridad no especificado, dependencia externa inaccesible, riesgo de pérdida/exposición de datos, acción roja o imposibilidad de cumplir aceptación sin cambiar baseline.

Formato de escalamiento: problema; evidencia; impacto; tareas bloqueadas/no bloqueadas; opciones; recomendación; decisión exacta requerida.

## 5. Continuidad

Mantener `STATUS.md`, `TASKS.md`, `WORKLOG.md`, decisiones y evidencias. Antes de detenerse, registrar estado exacto, commit/hash si existe, pruebas ejecutadas, fallos conocidos, archivos modificados y siguiente acción. Al reanudar, inspeccionar Git y estos archivos antes de continuar.

## 6. Git, commits y Pull Requests

Aplicar el protocolo detallado de `GIT_WORKFLOW.md`. La autorización inicial para crear/configurar el remoto debe ser explícita. Después de esa autorización, Claude Code puede crear ramas, hacer commits, publicar ramas de trabajo y abrir PR sin aprobación por operación, siempre que no cambie permisos/configuración externa y respete los controles. No se permite force-push ni reescritura de historia compartida. `main` debe estar protegida y solo recibe cambios mediante PR.

## 7. Revisión independiente

Para seguridad, RLS, auth, autorización, migraciones sensibles, inventario, confirmación de pedidos, idempotencia y privacidad, exigir revisión independiente mediante agente separado cuando esté disponible y/o pruebas automatizadas específicas. El agente revisor no debe limitarse a aceptar el resumen del implementador: inspecciona diffs y evidencia.


## 7. Consideraciones específicas de Claude Code Projects

Claude Projects es un coordinador de trabajo continuo que puede iniciar threads paralelos, habitualmente sesiones cloud. No equivale a abrir varias conversaciones locales ni a un simple contenedor de archivos. Cada thread tiene contexto propio y trabaja en una rama separada.

- No usar threads cloud para la auditoría inicial ni antes de autorizar el repositorio remoto y las conexiones externas.
- Copiar `docs/execution/CLAUDE_PROJECT_INSTRUCTIONS.md` al campo Project instructions.
- Los threads cloud reciben `CLAUDE.md` de los repositorios y las instrucciones/memoria del Project, pero no las reglas locales de permisos, hooks ni variables de `.claude/settings.json`. Las restricciones críticas deben figurar en ambos documentos de instrucciones.
- Empezar con dos threads simultáneos como máximo. Aumentar solo después de verificar calidad, coordinación y revisión.
- Toda tarea paralela debe tener alcance, entregables, criterios, pruebas, archivos/áreas permitidas y dependencias explícitas.
- Las tareas que requieran herramientas locales deben ejecutarse en local o mediante una sesión local conectada por Remote Control.
- El coordinador no puede aprobar por el usuario cambios de arquitectura, seguridad, datos reales, secretos, despliegues, permisos ni gastos.
