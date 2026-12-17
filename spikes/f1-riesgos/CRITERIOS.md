# Criterios de las cuatro pruebas técnicas

Definidos el 2026-12-12, **antes** de escribir o ejecutar las pruebas. Autorización: D-KIT-022.

## Reglas

- Cada prueba pasa solo si se cumplen todos sus criterios. No hay aprobación parcial.
- Un fallo se clasifica como **configuración** (se corrige y se repite, dejando constancia), **integración** (dos piezas no encajan) o **tecnología** (limitación real).
- Un fallo de integración o de tecnología detiene el bloque y se presenta al usuario. No se cambia el stack.
- Cada control se acompaña, cuando es posible, de una comprobación inversa: la prueba debe fallar si se quita el control.
- Los resultados no miden rendimiento ni demuestran seguridad en producción.

## Prueba 1 — RLS con pool compartido

Entorno: PostgreSQL 18 en contenedor propio. Rol de aplicación sin propiedad de tablas, sin superusuario y sin `BYPASSRLS`.

| ID | Pasa si |
|---|---|
| 1.1 | El rol real de conexión no es propietario, superusuario ni tiene `BYPASSRLS` |
| 1.2 | Con contexto de A solo se ven filas de A; con B, solo de B |
| 1.3 | Sin contexto no se ve ninguna fila y no se puede insertar |
| 1.4 | Con contexto de A no se puede leer, insertar, modificar, borrar ni reasignar filas de B, aunque se conozca su ID |
| 1.5 | Tras `COMMIT`, la misma conexión física no conserva el contexto |
| 1.6 | Igual tras `ROLLBACK` y tras un error SQL |
| 1.7 | Con un pool de 2 conexiones y 200 transacciones concurrentes alternando A y B no hay ninguna fila ajena |
| 1.8 | Una clave foránea compuesta impide relacionar filas de tenants distintos |
| 1.9 | Inversa: con contexto de sesión en vez de transacción, la contaminación **sí** aparece |

## Prueba 2 — pg-boss dentro de una transacción de Kysely

| ID | Pasa si |
|---|---|
| 2.1 | La tarea se encola con la misma conexión y transacción que el cambio de dominio |
| 2.2 | Antes de confirmar, otra conexión no ve la tarea |
| 2.3 | Tras `ROLLBACK` no existen ni el cambio ni la tarea |
| 2.4 | Tras un error SQL posterior al encolado no existen ni el cambio ni la tarea |
| 2.5 | Tras `COMMIT` existen ambos y un worker procesa la tarea una vez |
| 2.6 | Inversa: encolando fuera de la transacción, la tarea **sí** sobrevive al `ROLLBACK` |
| 2.7 | No se usa Redis |

## Prueba 3 — Better Auth y 2FA con Fastify

Configuración: núcleo y complemento 2FA; sin caché de sesión en cookies (P-008, P-009).

| ID | Pasa si |
|---|---|
| 3.1 | Registro e inicio de sesión con contraseña; la contraseña incorrecta se rechaza |
| 3.2 | Se activa TOTP y se exige en el siguiente inicio |
| 3.3 | Tras la contraseña y antes del segundo factor, la ruta protegida responde 401 |
| 3.4 | Un código TOTP incorrecto no da acceso; uno correcto sí |
| 3.5 | Una cuenta **sin** 2FA activado no alcanza la ruta que lo exige (403) |
| 3.6 | Tras cerrar sesión, la cookie anterior responde 401 |
| 3.7 | Al revocar una sesión desde otra, la revocada responde 401 en la siguiente petición |
| 3.8 | No se emite cookie de caché de sesión |
| 3.9 | Funciona dentro de Fastify, con las tablas en PostgreSQL y sin complementos extra |

## Prueba 4 — TypeScript 7 y herramientas en Node 26

Solo versiones estables, fijadas de forma exacta.

| ID | Pasa si |
|---|---|
| 4.1 | Node 26 y TypeScript 7 comprueban en modo estricto código real con Fastify, Zod, Kysely, pg-boss y Better Auth |
| 4.2 | El build genera JavaScript que arranca en Node 26 y responde una petición válida y rechaza una inválida |
| 4.3 | El ejecutor de pruebas funciona |
| 4.4 | Hay un lint con reglas basadas en tipos que funciona con TypeScript 7 y detecta un error introducido a propósito |
| 4.5 | Inversa: un error de tipos introducido a propósito hace fallar la comprobación |

Si una herramienta concreta no es compatible pero otra evaluada cumple 4.4, la prueba pasa y la incompatibilidad se registra.
