# Auditoría inicial de solo lectura — 2026-12-12

**Origen:** `prompts/01_INITIAL_READ_ONLY_AUDIT.md`, sesión local de Claude Code en Plan mode.
**Naturaleza:** resumen del informe entregado en la conversación. Describe lo observado ese día.

## Resultado

Entorno **parcialmente preparado**: herramientas instaladas y proyecto solo documental.

## Hechos observados

- [CODE] 47 archivos Markdown. Sin código, manifests, CI ni repositorio Git.
- [CODE] Los SHA-256 de los nueve ENT coincidían con [SOURCE_CHECKSUMS.md](../architecture/SOURCE_CHECKSUMS.md).
- [CODE] Windows 11 Pro, 6 núcleos, 15,9 GB de RAM, 151,7 GB libres.
- [CODE] Node 22.19.0, npm 10.9.3, Python 3.13.7, OpenJDK 17.0.15, .NET SDK 8.0.411, Go 1.25.5, Rust 1.97.1.
- [CODE] Docker 29.1.3 (detenido), WSL2 con Ubuntu (detenido), Git 2.49.0, GitHub CLI 2.96.0, AWS CLI 2.27.37.
- [CODE] PostgreSQL 16.9 en el puerto 5432, PostgreSQL 18.4 en el 5433 y MySQL 8.0, activos. Redirección de los puertos 8080 a 8082 hacia WSL. No hubo conexión a ninguna base.
- [CODE] Los ENT usan CRLF y Git tiene `core.autocrlf=true`.

## Hallazgos y seguimiento

| Hallazgo | Estado |
|---|---|
| La «solicitud» de Fase 2 no existía en ENT-003 | Resuelto por D-KIT-017 |
| El invitado no tenía rutas viables para el carrito | Resuelto por D-KIT-018; el detalle sigue en propuesta (P-018) |
| Evolution API frente a proveedor pendiente | Resuelto por D-KIT-016 |
| Precedencia contradictoria entre documentos | Resuelto por D-KIT-021 |
| D125–D154 citadas sin detalle | Abierto: O-001 |
| Funciones sin fase asignada | Propuesta P-007 |
| Reglas comerciales y retención pendientes | Abierto: O-004 y O-005 |
| Política de push contradictoria | Abierto: O-006 |
| Finales de línea de los ENT | Previsto en el plan de fundaciones propuesto (P-025) |

## Corrección posterior

El informe indicó que la Ley 21.719 tenía vigencia prevista desde diciembre de 2026. Al preparar la recomendación se encontraron fuentes según las cuales el Congreso aprobó postergarla al 15 de octubre de 2027. Solo una afirma que el cambio ya se publicó. Debe verificarse en el Diario Oficial (O-005).

## Limitaciones

No se comprobaron sesiones de GitHub o AWS, contenido de bases, reglas del firewall, `pg_hba.conf`, propietario de los puertos redirigidos ni disponibilidad de Claude Projects.

## Integridad

La auditoría no modificó el proyecto.
