# ADR-0002 — Datos y migraciones

- Estado: APPROVED
- Fecha: 2026-12-12
- Contexto y fuentes: ENT-001 D05, ENT-005, ENT-009 §9 y §13.3; [recomendación de stack](../../evidence/F0-stack-20261212-recommendation.md)

## Decisión aprobada

D-KIT-010: PostgreSQL 18, Kysely y migraciones SQL.

### P-024, aprobada: ejecución y control de migraciones

El usuario aprobó este texto, ya reformulado, el 2026-12-12. **No añade ninguna herramienta:** usa el migrador que ya trae Kysely.

| Aspecto | Decisión |
|---|---|
| Responsabilidad | Cada cambio de esquema es un archivo `.sql` escrito y revisado a mano. Kysely solo lo ejecuta. La aplicación nunca migra al arrancar: lo hace un comando aparte, con un rol distinto al de la aplicación |
| Lectura de `.sql` | El lector de archivos de Kysely carga módulos JavaScript o TypeScript, no `.sql`. Hace falta un proveedor propio y pequeño |
| Orden | Prefijo numérico de ancho fijo: `0001_nombre.sql`. Se mantiene el orden estricto de Kysely, que rechaza una migración intercalada |
| Registro | Tabla `kysely_migration` (nombre y fecha). Kysely **no** guarda una huella del contenido: se añade el SHA-256 de cada archivo y detenerse si cambia uno ya aplicado |
| Ejecución | Todas las pendientes en una sola transacción |
| Concurrencia | Kysely toma un bloqueo consultivo de PostgreSQL por sesión; una segunda ejecución espera. Requiere conexión directa, no un pool en modo transacción |
| Errores | Si una falla, se revierte el lote completo, el comando termina con error y el despliegue se detiene |
| Reversión | Solo hacia delante: un error ya aplicado se corrige con otra migración. Para recuperar datos se usa el backup |
| Fuera de transacción | Operaciones como `CREATE INDEX CONCURRENTLY` no admiten transacción, y Kysely la desactiva para todo el lote. Irían en una ejecución separada, con revisión |

[CODE] El orden, el registro, la transacción y el bloqueo se comprobaron leyendo el código de Kysely 0.29.9 (`migrator.js` y `postgres-adapter.js`). Falta probarlos en ejecución, al empezar el bloque 4.

### F1-B4-D11 y F1-B4-D12, aprobadas

- Las funciones de `access` se instalan fuera de las migraciones numeradas, con el procedimiento del [diseño F1-B4](../../architecture/F1-B4-DISENO-ROLES-RLS.md), §2.2.
- Las migraciones de datos en tablas con `FORCE` siguen su §4.2. Sin probar todavía.

Ninguna autoriza a ejecutar nada.

## Detalles propuestos

Ninguno.

## Alternativas consideradas

- Drizzle: 1.0 en versión candidata con cambios incompatibles a la fecha.
- Prisma: RLS, bloqueos y restricciones avanzadas exigen salir a SQL con frecuencia.

## Consecuencias positivas

RLS, claves compuestas, índices parciales y bloqueos quedan visibles y revisables en SQL.

## Costos y riesgos

- Más SQL manual y tipos que mantener sincronizados con el esquema.
- Kysely aún publica versiones 0.x.

## Impacto en seguridad, tenancy y privacidad

Facilita revisar el aislamiento. Las migraciones sensibles requieren revisión humana.

## Aprobación requerida

Revisión humana de las migraciones sensibles.
