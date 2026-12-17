# Autenticación, sesiones y segundo factor (Fase 1, bloque 5) — 2026-12-12

**Autorización:** D-KIT-027 y D-KIT-028. **Estado: implementado y probado en local; integración en `main` autorizada por el usuario (D-KIT-029).**
**Diseño:** [F1-B5](../architecture/F1-B5-DISENO-AUTENTICACION.md), revisión 2. **Rama:** `feat/f1-b5-autenticacion`, commits `4958355`, `caac122` y `862d9e3`. Cómo usarlo: [LOCAL_DEVELOPMENT.md](../execution/LOCAL_DEVELOPMENT.md).

## Resultado

| Comprobación | Resultado | Registro |
|---|---|---|
| `pnpm test:db`, Windows 11 contra PostgreSQL 18 en contenedor | [TEST-RESULT] 208 de 208, tres pasadas seguidas | [01](f1-b5-20261212/01-test-db.txt) |
| `pnpm check`, Windows | [TEST-RESULT] 57 pasan; 2 omitidas porque Windows no entrega `SIGTERM` | — |
| `pnpm check`, copia limpia en Linux, `node:26.15.0-alpine` | [TEST-RESULT] 59 de 59 en `862d9e3`; 46 de 46 en `4958355` | [02](f1-b5-20261212/02-check-linux.txt) |
| 36 defectos introducidos a propósito, incluidos los cinco de §10 | [TEST-RESULT] 35 detectados a la primera y 36 tras corregir una prueba. Ejecutados sobre `caac122`; los obligatorios, repetidos sobre `862d9e3` | [03](f1-b5-20261212/03-defectos.txt) |
| Base local del bloque 4, actualizada con `pnpm db:local up` | [TEST-RESULT] Migraciones aplicadas; `pnpm db:check` sin problemas | — |
| API compilada y comando de cuentas, con una cuenta inventada | [TEST-RESULT] Entrar 200; origen ajeno 403; contraseña incorrecta 401; tras salir, 401. Registro sin correo, contraseña ni cookie | — |

`pnpm test:db` no se ha ejecutado con Node sobre Linux. El servidor PostgreSQL de las pruebas sí es Linux. La base local no tenía membresías; la actualización con datos se prueba en B5-18.

## Criterios del bloque 5

| Criterio | Resultado | Prueba |
|---|---|---|
| B5-01: permisos | Pasa | `db/test/catalog` |
| B5-02: esquema esperado por Better Auth | Pasa, y detecta una columna o tabla que falte | `packages/auth/test/db/library` |
| B5-03, 04: entrar, salir, cerrar sesiones y cambiar la contraseña | Pasa | `apps/api/test/db/auth` |
| B5-05, 06: antes del código y Owner sin segundo factor | Pasa | `auth`, `db/test/context` |
| B5-07, 08: activación y sesiones simultáneas | Pasa, también el peor caso provocado sin depender del azar | `auth` |
| B5-09: dispositivos de confianza | Pasa, incluso con una cookie firmada con la clave real | `auth` |
| B5-10: rutas de Better Auth | Pasa. Ninguna responde | `library` |
| B5-11: datos sensibles en respuestas y registros | Pasa | `apps/api/test/db/leaks` |
| B5-12: intentos repetidos | Pasa en los tres casos | `apps/api/test/db/abuse` |
| B5-13: correo inexistente | Pasa. Compara respuestas; **no mide tiempos** | `auth` |
| B5-14: origen | Pasa | `auth` |
| B5-15, 16: códigos de respaldo y retirar el factor | Pasa | `auth` |
| B5-17: membresía revocada (MT-14) | Pasa | `auth` |
| B5-18: base nueva y base del bloque 4 | Pasa | `db/test/auth-schema` |
| B5-19: identidad solo desde la sesión | Pasa | `auth`, `packages/db/test/types` |
| B5-20: conexión cortada en uso | Pasa. Falla solo esa petición | `auth` |

## Hallazgos

1. **Better Auth no cuenta los fallos del código cuando ya hay una sesión abierta.** Una sesión robada serviría para adivinarlo. Se aplica la espera propia.
2. **Al cambiar la contraseña, Better Auth crea una sesión nueva**, que perdería la marca de segundo factor. Esa operación y otras usan SQL propio.
3. **Better Auth borra filas de su tabla de límites.** Por eso la espera por cuenta tiene tabla propia.
4. **Una dependencia de Better Auth escribía los errores internos completos en la consola**, fuera de nuestro registro, y podían llevar datos personales. Se descubrió al revisar la salida de las pruebas, no por una prueba. Corregido en `862d9e3`; B5-11 vigila ahora también la consola.
5. **Un código de la aplicación puede repetirse mientras siga vigente**, unos 90 segundos. No se ha corregido: riesgo residual, §11 del diseño.

## Problemas de las propias pruebas

| Problema | Solución |
|---|---|
| La prueba de que reiniciar la API no borra el contador por IP pasaba aunque estuviera en memoria: el reinicio ocurría en el mismo proceso | Ahora borra la fila en PostgreSQL y comprueba que eso levanta el freno. El código ya era correcto |
| El reloj del contenedor iba unos 30 segundos adelantado | Los márgenes de las pruebas son de una hora |
| Dos usos simultáneos de un código de respaldo: el perdedor recibe un error distinto según el momento | Ambos se aceptan; solo uno entra |

## Límites

- Todo se ejecutó en local con datos ficticios. No se contrató, publicó ni desplegó nada.
- Las pruebas las escribió el mismo agente que el código. **No sustituyen la revisión humana ni la auditoría independiente de Fase 1.**
- El administrador de plataforma, la matriz de permisos y la auditoría permanente son del bloque 6.
- **Sin recuperación por correo no se puede abrir a comercios reales** (P-003).
- No se midió rendimiento.
