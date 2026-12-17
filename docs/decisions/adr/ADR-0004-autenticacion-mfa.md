# ADR-0004 — Autenticación y MFA

- Estado: APPROVED solo en «Decisión aprobada»; PROPOSED en «Detalles propuestos»
- Fecha: 2026-12-12
- Contexto y fuentes: ENT-006 §4, ENT-009 §12.1, R02; [recomendación de stack](../../evidence/F0-stack-20261212-recommendation.md)

## Decisión aprobada

- D-KIT-012: Better Auth como solución de autenticación.
- P-008: núcleo y complemento 2FA, sin complementos adicionales.
- P-009: sin caché de sesión en cookies.
- P-010: prioridad a las actualizaciones de seguridad.
- P-011: membresías y roles en tablas propias, sin el complemento de organizaciones.

Aprobadas por el usuario el 2026-12-12. No permiten añadir complementos, funciones ni configuraciones no contempladas.

## Detalles propuestos

**Estado: PROPOSED.** No son decisiones; requieren aprobación expresa.

- P-003: Resend para el correo transaccional.

## Alternativas consideradas

- Servicio gestionado: menos operación y más dependencia externa.
- Desarrollo propio: mayor riesgo en código crítico.

## Consecuencias positivas

Los datos de identidad quedan en la base propia.

## Costos y riesgos

- Avisos de seguridad en 2026: 14 en junio y 12 en noviembre, según las fuentes de la recomendación.
- La caché de sesión en cookies permitió eludir 2FA en versiones anteriores a 1.4.9; motiva P-009.

## Impacto en seguridad, tenancy y privacidad

La exigencia de MFA para Owner y administradores de plataforma viene de ENT-009 §12.1 y no depende de las propuestas. La revocación debe bloquear operaciones nuevas (MT-14).

Las [pruebas técnicas](../../evidence/F1-riesgos-20261212-pruebas-tecnicas.md) dejaron dos asuntos, ya decididos por el usuario: O-007 (cerrar las demás sesiones al activar 2FA) y O-008 (sin dispositivos de confianza para Owner y plataforma). Se aplican en el [diseño del bloque 5](../../architecture/F1-B5-DISENO-AUTENTICACION.md), aprobado con sus seis decisiones (D-KIT-028). Better Auth queda en la versión 1.7.30 exacta, dentro de `packages/auth`.

## Aprobación requerida

P-003. La implementación requiere revisión humana.
