# Guía operativa — Claude Code Projects

**Objetivo:** explicar cómo incorporar Projects al flujo de ejecución sin confundirlo con Claude Code local ni perder las puertas de aprobación del proyecto.

## 1. Qué es Projects

Projects es un coordinador de una línea de trabajo continua. Recibe solicitudes en una conversación central, decide si responde allí o crea threads de trabajo y mantiene una vista general de su estado. Los threads tienen contextos separados y, en el modo cloud, trabajan como sesiones independientes sobre ramas propias y pueden producir PR.

No es lo mismo que: (a) una carpeta de proyecto abierta en VS Code; (b) una sesión local de Claude Code; (c) los Projects clásicos de Claude, que agrupan chats y archivos pero no coordinan threads paralelos.

## 2. Cuándo utilizarlo en este SaaS

**No usarlo todavía para la auditoría inicial.** La primera auditoría debe ejecutarse localmente desde VS Code, en Plan mode y solo lectura. Aún no existe autorización para crear el remoto, conectar GitHub o modificar el proyecto.

Incorporar Projects después de que se cumplan todas estas condiciones:
1. Auditoría inicial terminada.
2. Stack y baseline tecnológico aprobados.
3. Mandato macro de construcción aprobado.
4. Usuario autorizó crear/configurar el repositorio remoto y conectar las cuentas necesarias.
5. Repositorio de GitHub preparado y Claude GitHub App instalada con acceso limitado al repositorio correcto.
6. `CLAUDE.md`, los nueve ENT y las instrucciones del Project disponibles para los threads.

## 3. Configuración recomendada

1. Abrir Claude Desktop y seleccionar la pestaña **Code**, o ir a `claude.ai/code`.
2. Abrir **Projects** en la barra lateral (o en **More**, si aparece allí).
3. Crear un proyecto nuevo con nombre descriptivo, por ejemplo `SaaS multi-tenant — construcción`.
4. Si aparece el selector **Project coordinator**, dejarlo activado. Desactivarlo crea un Project clásico sin coordinación de threads.
5. Definir el objetivo como construcción del SaaS según los nueve entregables aprobados y las cinco fases oficiales.
6. Añadir únicamente el repositorio GitHub autorizado y los documentos de referencia necesarios. No adjuntar credenciales, `.env`, secretos ni dumps de datos reales.
7. En **Project settings / instructions**, pegar íntegramente `docs/execution/CLAUDE_PROJECT_INSTRUCTIONS.md`.
8. Configurar modelo/esfuerzo para coordinator y threads según el costo/beneficio. Mantener máximo dos threads simultáneos al comienzo.
9. Pedir que proponga threads y espere aprobación antes de iniciar el primer lote. Ejecutar primero una tarea pequeña y revisar rama, diff, PR y pruebas.

La disponibilidad de Projects puede depender del plan, despliegue gradual y configuración de la organización. Para trabajar con repositorios de código en cloud, la documentación actual requiere GitHub y Claude GitHub App instalada en el repositorio.

## 4. Qué contexto reciben los threads

Un thread cloud comienza con el contexto del Project, repositorios/archivos añadidos, instrucciones/memoria del Project y el `CLAUDE.md` de cada repositorio. No hereda automáticamente la configuración local del equipo: en particular, no carga los hooks, reglas de permisos ni variables de `.claude/settings.json` del repositorio. Tampoco debe asumirse que tiene acceso a DB local, emuladores, archivos fuera del repositorio o servicios privados.

Por eso:
- Las puertas de aprobación, límites de seguridad y reglas críticas deben estar en `CLAUDE.md` y en Project instructions.
- No depender exclusivamente de hooks o permisos locales para proteger un thread cloud.
- Si una tarea necesita DB local, emulador, servicio privado o herramientas instaladas en tu PC, ejecutarla en local o pedir que ese thread corra en tu computadora mediante Remote Control, si está disponible.
- La configuración local de Claude Code sigue siendo relevante para sesiones locales, pero no es una frontera de seguridad para cloud threads.

## 5. Reglas de paralelización para este producto

Comenzar con máximo dos threads en paralelo. Cada propuesta debe declarar: objetivo, fase, archivos/áreas, rama, PR esperado, dependencias, pruebas, criterio de aceptación y exclusiones.

**Adecuado para paralelizar (si los contratos ya están definidos):**
- Documentación operativa independiente.
- Pruebas de módulos no solapados.
- Componentes frontend independientes que consumen contratos congelados.
- Investigación técnica o auditorías separadas sin cambios simultáneos.

**No paralelizar sin coordinación explícita:**
- Migraciones/schema y cambios que dependan de ellas.
- RLS, resolución de tenant, autenticación y autorización.
- Contratos API compartidos.
- Inventario, reservas, confirmación de pedidos, idempotencia y transacciones.
- Cambios sobre los mismos archivos o módulos de alto acoplamiento.

El coordinador no inspecciona necesariamente cada paso interno de los threads; abre y revisa cada thread/PR. No aceptar el resumen del coordinador como evidencia de corrección.

## 6. Flujo de trabajo por lote

1. Especificar el resultado deseado en la conversación del Project.
2. Pedir una propuesta de threads antes de iniciarlos.
3. Revisar que no haya solapamiento de archivos ni dependencias no resueltas.
4. Autorizar el lote.
5. Revisar cada thread, diff, PR, CI y pruebas.
6. Solicitar revisión independiente para cambios críticos.
7. Integrar solo cuando se cumplan los criterios del PR y las autorizaciones humanas aplicables.
8. Actualizar `STATUS.md`, `TASKS.md`, `WORKLOG.md` y trazabilidad desde la rama integrada.

## 7. Cuándo usar VS Code/local en lugar de Projects cloud

Usa la sesión local de Claude Code cuando todo el trabajo requiera el mismo equipo, dependa de DB local/emuladores/servicios privados, o cuando la tarea sea una unidad pequeña que no justifique un thread cloud. Usa Projects cuando exista un flujo continuo de tareas relacionadas y una parte sustancial pueda ejecutarse de forma independiente en cloud.

## 8. Fuentes oficiales

- [Claude Code Projects](https://code.claude.com/docs/en/claude-projects): coordinación, threads, requisitos, contexto, configuración y límites.
- [How Claude Code works](https://code.claude.com/docs/en/how-claude-code-works): entornos local/cloud/Remote Control, sesiones, instrucciones y permisos.
- [Settings files and precedence](https://code.claude.com/docs/en/settings): alcance de configuraciones locales y compartidas.
