# Defectos introducidos a propósito (`pnpm defects`)

- Commit: `4d1672f47f317d89ef756c6c0bd1f2b00a8e36c6`. Archivos con seguimiento: sin cambios.
- Node v26.15.0, win32. Fecha: 2026-12-13T20:22:38.584Z.
- Corrida base sin defectos: pasa (db).
- Casos: 1. Aplicable: 1.
- Resultados: DETECTADO: 1.

| Caso | Bloque | Clase | Defecto introducido | Resultado esperado o motivo | Resultado | Evidencia |
|---|---|---|---|---|---|---|
| B6A-08 | B6A | Aplicable | quitar el estado en auth al autenticar | Prueba esperada cambiada tras la corrida completa: la del registro de F1-B6A recorre órdenes al azar; esta fija el peor orden y es determinista. Falla «B6-27 iniciar sesión a la vez que se suspende > el peor caso sin azar: sesión creada después del borrado. No sirve, y desaparece al reactivar» | DETECTADO | B6-27 iniciar sesión a la vez que se suspende > el peor caso sin azar: sesión creada después del borrado. No sirve, y desaparece al reactivar :: AssertionError: expected 200 to be 401 // Object.is equality |
