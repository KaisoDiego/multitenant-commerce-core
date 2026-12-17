# Plataforma, comercios y soporte (Fase 1, bloque 6B) — 2026-12-12

**Autorización:** D-KIT-033, con los ajustes A1 a A3. **Estado: implementado y probado en local; integración en `main` autorizada por el usuario (D-KIT-035).**
**Diseño:** [F1-B6](../architecture/F1-B6-DISENO-PERMISOS-PLATAFORMA.md); lo que se decidió al implementar está en su §15, aprobada. **Rama:** `feat/f1-b6b-plataforma`, código en los commits `1ded2c1` a `179ad69`. Cómo usarlo: [LOCAL_DEVELOPMENT.md](../execution/LOCAL_DEVELOPMENT.md).

## Resultado

| Comprobación | Resultado | Registro |
|---|---|---|
| `pnpm test:db`, Windows 11 contra PostgreSQL 18 en contenedor | [TEST-RESULT] Tres pasadas sobre `179ad69`: 520 de 520 en la primera y la tercera. En la segunda falló una prueba de 6A por un salto del reloj del contenedor, no del código: ver «Hallazgos», punto 5 | [01](f1-b6b-20261212/01-test-db.txt) |
| `pnpm check`, Windows | [TEST-RESULT] 89 pasan; 3 omitidas porque Windows no entrega `SIGTERM` | — |
| `pnpm check`, copia limpia en Linux, `node:26.15.0-alpine` | [TEST-RESULT] 92 de 92, incluidas las 3 que Windows omite | [02](f1-b6b-20261212/02-check-linux.txt) |
| 104 defectos introducidos a propósito: los 47 de 6A y 57 nuevos | [TEST-RESULT] 101 detectados a la primera y 104 tras corregir una prueba y dos defectos mal planteados | [03](f1-b6b-20261212/03-defectos.txt) |
| Base local de 6A, actualizada con `pnpm db:local up` | [TEST-RESULT] `pnpm db:check` sin problemas | — |
| API, plataforma y comandos compilados, con personas inventadas | [TEST-RESULT] Recorrido completo como se esperaba; registros y auditoría sin correos, contraseñas, códigos ni cookies | [04](f1-b6b-20261212/04-procesos-reales.txt) |

**Omitido:** `pnpm test:db` con Node sobre Linux (el servidor PostgreSQL de las pruebas sí es Linux), el túnel SSH, navegadores reales y rendimiento. Los tres primeros necesitan un servidor o una interfaz que aún no existen.

## Migraciones y permisos

- **Migración `0005_platform_support.sql`:** tablas `platform_admins`, `support_grants` y `support_accesses`, con RLS forzada, y columna `surface` en `auth.sessions`.
- **Rol nuevo `saas_support`:** solo lectura de cuatro tablas, sin credenciales de integraciones, y solo con un intento confirmado para esa transacción.
- **`saas_platform`:** lee el directorio de comercios y los administradores, y ejecuta las funciones nuevas de `guard`. No recibe nada sobre `memberships`.
- **`saas_app`:** lee las solicitudes de soporte de su comercio y ejecuta las funciones para decidirlas y revocarlas.
- Doce funciones nuevas en `guard` y dos en `access`. Nombrar administradores no lo puede ejecutar ningún rol del producto.

## Criterios de aceptación del mandato

| # | Criterio | Resultado | Prueba |
|:-:|---|---|---|
| 1 | Crear comercio con su primer Owner, de forma consistente | PASS | `db/test/platform` (B6-10), `apps/platform/test/db/administration` |
| 2 | Ningún Owner adicional por vías no autorizadas | PASS | `db/test/platform` (B6-10), `db/test/catalog`, `administration` |
| 3 | Suspender y reactivar comercios | PASS | `db/test/platform` (B6-12), `administration` |
| 4 | Suspensión global de usuarios y efecto en sesiones | PASS | `administration`, `apps/api/test/db/suspension`, `db/test/suspension` |
| 5 | Operaciones privilegiadas denegadas sin MFA o sin identidad confirmada | PASS | `administration` (B6-11, todas las rutas), `apps/platform/test/db/support-access` |
| 6 | Credenciales y permisos separados entre plataforma, API y soporte | PASS | `db/test/catalog` (lista cerrada), `tests/processes`, `apps/*/test/config` (B6-40) |
| 7 | Sin acceso entre comercios | PASS | `db/test/isolation`, `db/test/support-access` (B6-14, 42), `apps/platform/test/db/support-access` |
| 8 | Soporte sin aprobar, vencido o revocado, denegado | PASS | `db/test/support-access` (B6-13), `apps/platform/test/db/support-access` |
| 9 | Soporte no aprueba su solicitud ni modifica datos | PASS | Ambos `support-access` (B6-15, 44) |
| 10 | Cada consulta con registro previo y durable | PASS | `db/test/support-access` (B6-29 a 31, con caída brusca de PostgreSQL) |
| 11 | Un fallo parcial no deja accesos sin rastro | PASS | `apps/platform/test/db/support-access` (B6-30, conexiones cortadas al confirmar) |
| 12 | La concurrencia no produce estados no válidos ni evasiones | PASS | `db/test/platform`, ambos `support-access`, `db/test/suspension` |
| 13 | La auditoría registra bien y detecta las alteraciones previstas | PASS | `db/test/audit`, `db/test/support-access` (B6-16, 43) |
| 14 | Migraciones en base nueva y al actualizar | PASS | `db/test/auth-schema` (B6-22) y base local |
| 15 | Pruebas negativas y defectos demuestran las protecciones | PASS | [03](f1-b6b-20261212/03-defectos.txt) |

`PASS` significa que las pruebas indicadas pasan en local. Los límites de abajo siguen vigentes.

## Hallazgos

1. **La política de soporte aprobada en la revisión 2 era eludible.** `saas_support` podía fijar el comercio por su cuenta. Se corrigió antes de implementar, con el ajuste A1, y un defecto intencional lo vigila.
2. **Crear la cuenta y el comercio en una sola petición podía perder la contraseña** si fallaba el segundo paso. Por eso son dos rutas.
3. **Un origen mal escrito en la configuración** daba un error que no nombraba la variable. Corregido.
4. **Una lectura de soporte que alcanzaba el límite se cortaba sin avisar.** Ahora lo indica.
5. **El reloj del contenedor de PostgreSQL retrocede.** En la segunda pasada falló C3 (`apps/api/test/db/suspension`): tras reconciliar quedaba una suspensión pendiente. La reconciliación de la prueba, con antigüedad cero, compara la hora de inicio de la operación con la hora actual de otra conexión. Seis repeticiones del caso (600 combinaciones) pasaron. Una medición de lectura entre dos conexiones encontró retrocesos de hasta unos 29 segundos en uno de dos minutos medidos: el reloj de la máquina virtual de Docker Desktop se corrige a saltos. [TEST-RESULT] en `05-reloj.txt`. **No se cambió el código ni la prueba.** [INFERENCE] En producción, un salto así alargaría o acortaría unos segundos las ventanas de tiempo: vencimiento de soporte, 30 segundos del intento, 10 minutos de identidad confirmada. El servidor deberá sincronizar la hora sin saltos.

## Problemas de las propias pruebas

| Problema | Solución |
|---|---|
| Ninguna prueba comprobaba el número de proceso lector aparte de su hora de inicio | Prueba nueva. El código ya era correcto |
| El defecto «abrir sin bloqueo» solo quitaba uno de dos bloqueos que se respaldan | Ahora quita ambos, y se detecta |
| El defecto «la plataforma nombra administradores» se ejecutaba contra un archivo que no vigila ese permiso | Se ejecuta contra el catálogo, que lo detecta |
| La prueba de dos cuentas que se suspenden entre sí usaba personas que ya no pueden hacerlo | Ahora son administradores de plataforma |

## Límites y riesgos

- Todo se ejecutó en local con datos ficticios. No se contrató, publicó ni desplegó nada.
- Las pruebas las escribió el mismo agente que el código. **No sustituyen la revisión humana ni la auditoría independiente de Fase 1.**
- Los riesgos propios de 6B están en §15 del diseño. Los principales: el administrador ve la contraseña inicial del Owner, y una plataforma comprometida puede tomar la cuenta de un Owner.
- **Sin protección frente a quien controle PostgreSQL o el servidor.**
- El procedimiento de emergencia de §4.4 del diseño es solo un documento y exige tres personas.

## Bloqueos de producción que siguen abiertos

- Destino externo y durable de los checkpoints de auditoría.
- Recuperación de cuentas por correo (P-003).
- Auditoría de seguridad independiente de Fase 1, con la revisión de las condiciones del riesgo 1 del bloque 4.
- Proveedor de hosting, gestión de secretos y copias con restauración probada (P-001, P-004, P-015).
