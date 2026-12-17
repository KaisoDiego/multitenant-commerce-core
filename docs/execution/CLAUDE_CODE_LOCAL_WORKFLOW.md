# Flujo local — VS Code + Claude Code

## Inicio
1. Abrir la carpeta de trabajo en VS Code.
2. Abrir Claude Code desde la extensión (Command Palette → `Claude Code: Open in New Tab`) o iniciar `claude` desde la terminal integrada dentro de la carpeta correcta.
3. Confirmar que el panel corresponde a la carpeta esperada.
4. Para auditoría inicial, seleccionar Plan mode y entregar `prompts/01_INITIAL_READ_ONLY_AUDIT.md`.
5. Antes de cambiar el modo, comprobar que el informe de auditoría confirma cero modificaciones.

## Modos de permiso

Usar Plan mode para explorar y proponer sin implementar. Para trabajo autorizado, preferir un modo que solicite aprobación para acciones no cubiertas por permisos explícitos; no usar `bypassPermissions` como configuración habitual. Las opciones disponibles pueden variar por versión y superficie. Consultar el selector de modo de la extensión y la documentación oficial actual.

Los permisos locales deben ser de mínimo privilegio. No añadir reglas amplias que autoricen shell, Git remoto, despliegues o acceso a secretos de forma indiscriminada. Las reglas de `.claude/settings.json` sirven para sesiones locales; no son una protección aplicable a threads cloud de Projects.

## Continuidad

Antes de cerrar una sesión larga, pedir a Claude que actualice `STATUS.md`, `TASKS.md`, `WORKLOG.md` y la evidencia. En una sesión nueva, pedir reconstrucción de estado desde esos archivos y Git, no confiar en la memoria conversacional. Usa `/status` y `/context` cuando estén disponibles para revisar configuración/contexto; `/doctor` para diagnosticar instalación.

## Diferencias con Claude Desktop

Claude Desktop puede ofrecer la pestaña Code para iniciar/revisar sesiones Claude Code y trabajar con Projects. La extensión VS Code es la interfaz integrada en el editor. Ambas son interfaces del motor Claude Code, pero la elección del entorno local o cloud determina dónde están los archivos y comandos. No mantengas copias divergentes del mismo repositorio.
