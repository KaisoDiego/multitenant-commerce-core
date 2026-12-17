# Reglas de ingeniería

## Principios

- Construir lo necesario para el alcance; evitar sobreingeniería y refactors cosméticos extensos.
- Preferir modular monolith; separar workers/procesos por razones operativas demostrables.
- Backend/dominio como fuente de verdad.
- Seguridad multi-tenant desde esquema, autorización, transacciones y tests.
- No añadir dependencias o infraestructura por moda o especulación.
- No llamar LLM en cada mensaje por defecto ni delegarle operaciones deterministas/comerciales.

## Flujo de cada unidad vertical

1. Recuperar contexto, estado y cambios existentes.
2. Asociar tarea a fuentes, criterios, riesgos y pruebas.
3. Implementar unidad pequeña.
4. Ejecutar pruebas enfocadas.
5. Revisar diff, seguridad, manejo de errores y observabilidad.
6. Ejecutar regresión relevante.
7. Registrar evidencia y actualizar estado.
8. Continuar automáticamente si no hay bloqueo.

## Estados

`PROPOSED`, `APPROVED`, `IMPLEMENTED`, `VERIFIED`, `BLOCKED`, `DEFERRED`. `IMPLEMENTED` no significa `VERIFIED`.

## Etiquetas

- `[DOC]`: decisión/documento.
- `[CODE]`: comportamiento observado en código.
- `[TEST-RESULT]`: prueba ejecutada realmente.
- `[INFERENCE]`: conclusión aún no verificada.
- `[PROPOSAL]`: recomendación pendiente.
- `[BLOCKER]`: impedimento que requiere decisión humana.

## Reglas de evidencia

Registrar comando, directorio, entorno/versiones relevantes, fecha, exit code, resultado y limitaciones. No inventar cobertura, resultados, rendimiento, disponibilidad, seguridad o cumplimiento. Objetivos no son resultados.

## Protección del trabajo existente

No sobrescribir ni borrar archivos/cambios preexistentes durante auditoría. Antes de cambios, inspeccionar `git status`, diffs y archivos sin seguimiento. No descartar trabajo ajeno sin autorización.
