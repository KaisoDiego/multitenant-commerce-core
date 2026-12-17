# Roles, migraciones y RLS (Fase 1, bloque 4) — 2026-12-12

**Autorización:** D-KIT-025, pasos 2 a 5. **Estado: implementado y probado en local; integración en `main` autorizada por el usuario (D-KIT-026).**
**Diseño:** [F1-B4](../architecture/F1-B4-DISENO-ROLES-RLS.md), revisión 6. **Rama:** `feat/f1-b4-roles-rls`. Cómo usarlo: [LOCAL_DEVELOPMENT.md](../execution/LOCAL_DEVELOPMENT.md).

## Resultado

| Comprobación | Resultado | Registro |
|---|---|---|
| `pnpm test:db`, Windows 11 contra PostgreSQL 18 en contenedor | [TEST-RESULT] 143 de 143 | [01](f1-b4-20261212/01-test-db.txt) |
| `pnpm check`, Windows | [TEST-RESULT] 44 pasan; 2 omitidas porque Windows no entrega `SIGTERM` | — |
| `pnpm check`, copia limpia en Linux, `node:26.15.0-alpine` | [TEST-RESULT] 46 de 46 | [02](f1-b4-20261212/02-check-linux.txt) |
| 23 defectos introducidos a propósito, en un clon desechable | [TEST-RESULT] Los 23 se detectan | [03](f1-b4-20261212/03-defectos.txt) |
| Base local nueva, con la API y el worker compilados | [TEST-RESULT] API disponible (200); cada proceso se conecta con su propio rol | — |

`pnpm test:db` no se ha ejecutado con Node sobre Linux. El servidor PostgreSQL de las pruebas sí es Linux.

## Criterios del bloque 4

| Criterio | Resultado | Prueba (`db/test/`) |
|---|---|---|
| B4-01, 02, 14, 17, 18, 24 y 31: roles, RLS, permisos efectivos y pertenencias | Pasa. Iguales a la lista cerrada; 16 defectos de catálogo detectados | `catalog`, `jobs` |
| B4-03: funciones de entrada | Pasa. Solo las cuatro revisadas; `enter_for_job` no existe | `catalog` |
| B4-04, 07, 08: contexto | Pasa | `context` |
| B4-05, 06: accesos y relaciones cruzadas | Pasa. Cero filas ajenas en las cinco tablas | `isolation` |
| B4-09: 200 transacciones en dos conexiones, 30 con error, cancelación o corte | Pasa. Cero filas ajenas | `context` |
| B4-10, 11: membresías, slug, integración y comercio suspendido o con estado desconocido | Pasa | `context` |
| B4-12, 21: tareas | Pasa, **solo simulado** y sin pg-boss | `jobs` |
| B4-13: límites del dueño y de los roles de ejecución | Pasa | `catalog` |
| B4-15, 19, 20: reglas de código y tipos de confianza | Pasa en lo que toca al bloque 4. Son búsquedas de texto y tipos: evitan descuidos, no un uso malicioso | `tests/boundaries`, `packages/db/test/types` |
| B4-16: riesgo aceptado | **Confirmado:** SQL arbitrario con `saas_app` sí cambia de comercio | `context` |
| B4-22: revocación concurrente | Pasa los tres casos | `context` |
| B4-23, 33, 34, 35: migraciones de datos | Pasa | `data-migrations` |
| B4-25, 37: destino de cada conexión | Pasa los seis casos | `context` |
| B4-36: instalación de funciones | Pasa los cinco casos | `access-install` |

B4-26 a B4-30 y B4-32 pertenecen a otros bloques y siguen en `PENDING`.

## Hallazgos

1. **Riesgo 19, confirmado.** Con `FORCE`, PostgreSQL acepta una clave foránea aunque existan filas inválidas, y un `UPDATE` del dueño cambia cero filas sin avisar. El comando rechaza ambos fuera del procedimiento para datos. No ve lo que haya dentro de un bloque `DO`: eso depende de la revisión.
2. **Una conexión cortada mientras se usaba terminaba el proceso entero.** `pg` solo escucha los errores de las conexiones inactivas. Corregido: se descarta esa conexión y solo falla su petición.
3. **Bloqueos, confirmados.** Crear o retirar una política toma `ACCESS EXCLUSIVE` hasta el final. Quien llega mientras la migración espera se pone en cola detrás de ella, aunque solo lea.
4. **`GRANT` sin derecho a conceder** puede dar solo un aviso, no un error. La prueba comprueba que no tuvo efecto.

## Problemas de las propias pruebas

| Problema | Solución |
|---|---|
| Los primeros defectos «detectados» no valían: en una ruta con espacios la preparación fallaba y no se ejecutaba ninguna prueba | Corregida la ruta. Ahora se exige que el clon sin defectos pase antes |
| Fallos intermitentes al cancelar y al reiniciar el servidor | Tres causas: una cancelación que alcanzaba al `ROLLBACK`, bases acumuladas que alargaban la recuperación y puertos de Windows agotados por abrir una conexión por consulta. Tras corregirlas, ocho pasadas completas seguidas sin fallos |
| Un defecto sobrevivió: cambiar el catálogo sin declararlo en una migración de datos | Añadida la prueba que faltaba |

## Límites

- Todo se ejecutó en contenedores locales con datos ficticios. No se usó ningún servidor ni se tocaron otras instancias de PostgreSQL.
- Las funciones de `access` se instalaron solo en esos contenedores. Hacerlo en un servidor requiere la autorización de F1-B4-D11.
- Las pruebas las escribió el mismo agente que el código. **No sustituyen la revisión humana ni la auditoría independiente de Fase 1.**
- VG-07 no se cierra con tareas simuladas. No se midió rendimiento.
- Better Auth, usuarios y la clave foránea de `memberships.user_id` llegan en el bloque 5.
