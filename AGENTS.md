# Instrucciones para agentes de programación

La fuente principal de instrucciones de este proyecto es [`CLAUDE.md`](./CLAUDE.md). Cualquier agente que lea `AGENTS.md` (Codex, Cursor, Gemini CLI u otros) debe leer `CLAUDE.md` antes de actuar y respetar lo mismo: autoridad documental, aprobaciones, límites de escalamiento, comandos de prueba, política Git y criterios de evidencia.

Lo mínimo, por si la herramienta no sigue enlaces:

- El estado y lo que está autorizado hoy están en `docs/execution/STATUS.md`. Cada fase, bloque o integración en `main` necesita una autorización expresa del usuario.
- Nunca leer ni imprimir `.env*`, `.checkpoints/`, credenciales ni datos personales.
- Nada de push directo a `main`, force-push, despliegues, secretos reales ni gastos sin autorización.
- `pnpm check` antes de cada commit de código. No declarar una prueba exitosa sin ejecutarla.

Este archivo no concede autorización de implementación.
