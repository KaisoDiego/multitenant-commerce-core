# Miembros, permisos, suspensión y auditoría (Fase 1, bloque 6A) — 2026-12-12

**Autorización:** D-KIT-031, con las condiciones C1 a C5. **Estado: implementado y probado en local; integración en `main` autorizada por el usuario (D-KIT-032).**
**Diseño:** [F1-B6](../architecture/F1-B6-DISENO-PERMISOS-PLATAFORMA.md), revisión 2; lo que se decidió al implementar está en su §14. **Rama:** `feat/f1-b6a-permisos`, commits `6ee6af3` a `afb6996`. Cómo usarlo: [LOCAL_DEVELOPMENT.md](../execution/LOCAL_DEVELOPMENT.md).

## Resultado

| Comprobación | Resultado | Registro |
|---|---|---|
| `pnpm test:db`, Windows 11 contra PostgreSQL 18 en contenedor | [TEST-RESULT] 395 de 395, tres pasadas seguidas sobre `afb6996`. En las tres anteriores, sobre `f1b6255`, hubo dos con un fallo: ver «Problemas de las propias pruebas» | [01](f1-b6a-20261212/01-test-db.txt) |
| `pnpm check`, Windows | [TEST-RESULT] 67 pasan; 2 omitidas porque Windows no entrega `SIGTERM` | — |
| `pnpm check`, copia limpia en Linux, `node:26.15.0-alpine` | [TEST-RESULT] 69 de 69 en `afb6996`. En `3d56669` y `f1b6255` fallaba una prueba, ya corregida | [02](f1-b6a-20261212/02-check-linux.txt) |
| 47 defectos introducidos a propósito, incluidos todos los de §11 que corresponden a 6A | [TEST-RESULT] 45 detectados a la primera y 47 tras corregir una prueba y un defecto mal escrito | [03](f1-b6a-20261212/03-defectos.txt) |
| Base local del bloque 5, actualizada con `pnpm db:local up` | [TEST-RESULT] `pnpm db:check` sin problemas | — |
| API compilada, comando de cuentas y comandos de auditoría, con personas inventadas | [TEST-RESULT] Recorrido completo como se esperaba; registros y auditoría sin correos, contraseñas, códigos, enlaces ni cookies | [04](f1-b6a-20261212/04-procesos-reales.txt) |

`pnpm test:db` no se ha ejecutado con Node sobre Linux. El servidor PostgreSQL de las pruebas sí es Linux.

## Condiciones de la aprobación

| Condición | Resultado | Prueba |
|---|---|---|
| C1: solo `READ COMMITTED` | Pasa. Las funciones que cambian datos rechazan los demás aislamientos | `db/test/members` |
| C2: comercio tomado solo del contexto | Pasa. Sin contexto, o con una membresía de otro comercio, no hacen nada | `db/test/members` |
| C3: una reactivación antigua no anula una suspensión posterior | Pasa en 100 combinaciones de orden y corte. Un índice de la base impide dos operaciones pendientes | `apps/api/test/db/suspension`, `db/test/suspension` |
| C4: correo comprobado antes de crear la cuenta | Pasa. Con otro correo no se crea ninguna cuenta | `apps/api/test/db/members`, `db/test/members` |
| C5: la discrepancia se devuelve y la marca persiste | Pasa, vista desde otra conexión | `db/test/audit` |

## Criterios de 6A

Los de la parte 6B siguen en `PENDING`. De los marcados «A y B» solo se probó lo que existe en 6A.

| Criterio | Resultado | Prueba |
|---|---|---|
| B6-01: matriz de ENT-006 | Pasa. La prueba lee la tabla del propio documento | `packages/domain/test/permissions` |
| B6-02, 03, 08: rutas por rol, cambios de rol con la sesión abierta, identidad sin confirmar | Pasa | `apps/api/test/db/members` |
| B6-04, 05, 06: revocación simultánea, último Owner, escenarios de §3.3 | Pasa. Cero bloqueos mutuos en 200 repeticiones | `db/test/members`, `apps/api/test/db/members` |
| B6-07, 23, 24, 41: invitaciones | Pasa | `db/test/members`, `apps/api/test/db/members` |
| B6-09, 26, 27: usuario suspendido | Pasa | `apps/api/test/db/suspension`, `db/test/suspension` |
| B6-16, 38: operaciones registradas y cortadas en cada paso | Pasa. Las que ejecuta Better Auth pueden quedar como «resultado desconocido», según lo aprobado | `apps/api/test/db/operations`, `db/test/audit` |
| B6-17, 18, 28, 32, 43: auditoría encadenada | Pasa | `db/test/audit` |
| B6-19: datos sensibles | Pasa | `apps/api/test/db/leaks` |
| B6-20, 39, 42: permisos y funciones instaladas | Pasa | `db/test/catalog`, `db/test/functions-install` |
| B6-21: versión anticuada | Pasa | `db/test/members`, `apps/api/test/db/members` |
| B6-22: base nueva y base del bloque 5 con datos | Pasa | `db/test/auth-schema` |
| B6-25: repetir tras perder la conexión al confirmar | Pasa | `db/test/retries`, `db/test/members` |
| B6-33, 34, 35: checkpoints | Pasa. Lo alterado antes de un checkpoint confirmado **no se detecta**, como prevé el diseño | `db/test/audit` |
| B6-36, 37: identidad confirmada | Pasa | `apps/api/test/db/identity` |

## Hallazgos

1. **Un cambio podía quedar sin respuesta si la conexión se perdía justo al confirmar.** El error de la biblioteca de consultas tapaba el original y el reintento no se hacía. Corregido; lo vigila B6-25.
2. **El worker y la API ya no arrancan si encuentran la credencial de otro proceso.** En un servidor, cada uno necesita su propio archivo de variables.
3. **Better Auth admite tres entradas cada diez segundos por IP.** Varias personas en la misma red pueden recibir un 429. Es el valor aceptado en el bloque 5; no se ha cambiado.

## Problemas de las propias pruebas

| Problema | Solución |
|---|---|
| Quitar el bloqueo del estado del usuario no hacía fallar nada. El primer cambio de un comercio también espera por otros motivos, que tapaban la falta | Las pruebas cubren ahora comercios y personas con operaciones previas. El código ya era correcto |
| En Linux, la prueba de cierre pasaba al worker las credenciales de la API, que ahora rechaza | Corregida la prueba |
| Pasada 2: la carrera entre entrar y suspender suponía tiempos fijos, y nadie llegó a entrar | Se ajusta a lo que tarda entrar en ese equipo |
| Pasada 3: una prueba del bloque 4 agotó 30 segundos | **Causa no demostrada.** Coincidió con el inicio de una instalación de Windows Update. No se repitió en seis ejecuciones del archivo ni en tres pasadas completas. Sin cambios |
| La prueba que corta la conexión la cortaba al empezar, no al confirmar | Corregida la prueba |

## Límites

- Todo se ejecutó en local con datos ficticios. No se contrató, publicó ni desplegó nada.
- Las pruebas las escribió el mismo agente que el código. **No sustituyen la revisión humana ni la auditoría independiente de Fase 1.**
- Sin bloqueos mutuos en las pruebas no significa que sean imposibles.
- **Los checkpoints se guardan en una carpeta local, que no protege de quien controle el equipo.** Falta elegir un destino externo, y bloquea producción.
- Nadie ejecuta todavía los checkpoints ni la reconciliación del comando: hay que programarlos en el servidor.
- El correo de una invitación no está verificado: solo consta que quien la aceptó lo declaró y tenía el enlace.
- Crear comercios, administrarlos y dar soporte es de 6B. En el recorrido, los comercios los insertó el administrador de la base local.
- No se midió rendimiento.
