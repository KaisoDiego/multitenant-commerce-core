# Defectos introducidos a propósito (`pnpm defects`)

- Commit: `33e1b29e80e8b708aefb249c1a855277b8be2d5d`. Árbol de trabajo: con cambios (ver `git status`).
- Node v26.15.0, win32. Fecha: 2026-12-13T20:19:31.133Z.
- Corrida base sin defectos: pasa (db).
- Casos: 3. Aplicable: 3.
- Resultados: DETECTADO: 2 · DETECTADO POR OTRA PRUEBA, REVISAR: 1.

| Caso | Bloque | Clase | Defecto introducido | Resultado esperado o motivo | Resultado | Evidencia |
|---|---|---|---|---|---|---|
| B5-14 | B5 | Aplicable | cerrar sesiones de cualquiera | Prueba esperada cambiada tras la corrida completa: la del registro de F1-B5 era solo la primera que fallaba con --bail y, sola, no lo detecta; esta comprueba la propiedad que rompe el defecto. Falla «B5-04 cerrar sesiones y cambiar la contraseña > no se puede cerrar la sesión de otra persona» | DETECTADO | B5-04 cerrar sesiones y cambiar la contraseña > no se puede cerrar la sesión de otra persona :: AssertionError: expected undefined to be 'session_not_found' // Object.is equality |
| B6A-08 | B6A | Aplicable | quitar el estado en auth al autenticar | Falla «B6-27 iniciar sesión a la vez que se suspende > ninguna sesión sirve mientras esté suspendido» | DETECTADO POR OTRA PRUEBA, REVISAR | B6-27 iniciar sesión a la vez que se suspende > el peor caso sin azar: sesión creada después del borrado. No sirve, y desaparece al reactivar :: AssertionError: expected 200 to be 401 // Object.is equality |
| B6B-066 | B6B | Aplicable | B abrir sin auditoria | Prueba esperada cambiada tras la corrida completa: la del registro de F1-B6B era solo la primera que fallaba con --bail y, sola, no lo detecta; esta comprueba la auditoría que el defecto quita. Falla «B6-30 y B6-31 registro durable y resultado > cada paso queda en la cadena del comercio, con quién, por qué y el mismo identificador de intento» | DETECTADO | B6-30 y B6-31 registro durable y resultado > cada paso queda en la cadena del comercio, con quién, por qué y el mismo identificador de intento :: AssertionError: expected [ { …(6) }, { …(6) }, { …(6) }, …(1) ] to deeply equal [ { …(6) }, { …(6) }, { …(6) }, …(2) ] |
