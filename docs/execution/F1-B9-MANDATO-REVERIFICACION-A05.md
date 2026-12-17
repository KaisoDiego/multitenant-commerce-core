# Mandato del auditor — Reverificación limitada de A-05

- Redactado por el autor con la autorización D-KIT-056, punto 5, y actualizado por D-KIT-057. Fecha: 2026-12-14.
- **Este documento no abre la sesión.** La abre el usuario.
- Siguen vigentes el [mandato original](F1-B9-MANDATO-AUDITOR.md) y el de la [primera reverificación](F1-B9-MANDATO-REVERIFICACION.md), salvo lo que cambia aquí.

## 1. Qué verificas

Solo tres cosas, con evidencia que produces tú:

1. Que la corrección de A-05 cierra el hallazgo.
2. Que el cambio de la prueba de repeticiones del autor observa lo que dice.
3. Que no rompe nada de lo que diste por `PASS` en tu [informe de reverificación](../evidence/F1-audit-20261214-reverificacion.md).

**No reevalúas A-06.** El usuario lo aceptó como riesgo residual (D-KIT-056, punto 2).

## 2. Material

| Qué | Valor |
|---|---|
| Commit de cierre nuevo | `5c89a52` (rama `fix/f1-b9-hallazgos`). Sustituye a `ead4e2e`; el intermedio `3b122a1` tuvo un cierre fallido (§3). No está en `main` |
| Commit del paquete | El último que actualiza este mandato, en la misma rama; el usuario te da el identificador |
| Tu informe anterior | [F1-audit-20261214-reverificacion.md](../evidence/F1-audit-20261214-reverificacion.md), traído sin cambios con tu rama `audit/f1-p5` (merge `42c0edc`) |
| Corridas del autor | [Evidencia](../evidence/F1-b9-20261214-correcciones.md), §2: son del autor y las rehaces |

**Antes de empezar**, comprueba:

- que entre el commit de cierre y el del paquete solo cambia `docs/`;
- que el hash de las fuentes normativas sigue siendo `b9e282fe86374427e7d2f86f4fd0dbc55731772d1505eac128c1193f9c0e9f3e`;
- qué cambió fuera de `docs/` desde tu reverificación: `git diff --stat b0c470d 5c89a52 -- . ":(exclude)docs"`. Debe limitarse a tu rama y a lo de §3.

**Copia de trabajo:** en `C:\saas-audit-f1`, `git fetch C:\saas-comercios fix/f1-b9-hallazgos` y crea la rama `audit/f1-p5b` desde el commit del paquete.

## 3. Lo que el autor dice haber cambiado

| Qué | Cambio | Dónde |
|---|---|---|
| A-05 | Al repetir con el mismo identificador, `accept_invitation` devuelve `true` solo si el usuario, su membresía y el comercio siguen activos. Si no, devuelve `false` sin escribir | `db/admin/guard-functions.sql` y su `.lock.json` (solo cambia `accept_invitation`) |
| Regresión | Los 4 casos de tu informe y el control, comparando todas las filas del comercio | `db/test/retry-authorization.test.ts`, bloque «guard.accept_invitation» |
| Prueba de repeticiones | El control sin revocar confirma la repetición y compara todas las filas del comercio en las tablas de `app` con `tenant_id`; antes la revertía | Mismo archivo |
| Defecto nuevo | B9-20: la repetición devuelve `true` sin comprobar el estado. 290 casos clasificados y 264 aplicables | `defects/cases/b9.ts` |
| Pruebas intermitentes (D-KIT-057) | El primer cierre sobre `3b122a1` falló en dos pruebas que no habían cambiado. Las operaciones de cuenta pasan a ordenarse por el número de su registro de auditoría «started» y no por `created_at`, porque el reloj de la máquina virtual de Docker retrocede hasta 870 ms. Las pruebas de procesos compilados tienen 20 s | `apps/api/test/db/operations.test.ts`, `tests/processes.test.ts`; diagnóstico en la evidencia, §3 |

**El autor modificó uno de tus archivos.** En `db/test/audit/p5.audit.test.ts`, la repetición tras revocar pasa de esperar `"true"` a `"false"`, y cambia el comentario. Comprueba que no cambia nada más.

**Observación del autor sobre tu registro 20:** `pnpm test:audit` dio 167 a las 07:43, antes de que ajustaras `p5.audit.test.ts` al linter, cuando ese archivo tenía 83 pruebas. Hoy tiene 85, y `pnpm test:audit` da 169. Confírmalo o corrígelo en tu informe.

## 4. Puntos que vuelves a evaluar

1. **A-05, punto 9 y B9-06**, con tu prueba y la del autor:
   - los 4 casos y el control;
   - una aceptación nueva sigue funcionando.
2. **Los cambios de las pruebas del autor:**
   - que, si una repetición confirmada escribiera, el control de la prueba de repeticiones lo detectaría;
   - que el nuevo orden de `operations.test.ts` sigue comprobando lo mismo, y que el diagnóstico del reloj se sostiene. Para esto basta un vigilante del reloj en un contenedor sin montajes, como el del autor.
3. **Regresión:**
   - tres pasadas de `pnpm test:db`;
   - `pnpm defects` completo;
   - `pnpm check` en Windows;
   - `pnpm test:audit`.
4. **`pnpm check` en Linux:** solo si el usuario te autoriza la misma descarga que la vez anterior. Si no, queda `NOT DEMONSTRATED` para este commit.

## 5. Cuándo te detienes y hablas con el usuario

1. Al empezar: las comprobaciones de §2, tu plan y la pregunta del punto 4 de §4.
2. Un hallazgo crítico o alto, en cuanto lo confirmes.
3. Al terminar: el informe.

## 6. Informe

Archivo `docs/evidence/F1-audit-AAAAMMDD-reverificacion-a05.md` en `audit/f1-p5b`, con sus registros en `docs/evidence/f1-audit-AAAAMMDD-p5b/`. Incluye:

1. El estado de A-05.
2. Los puntos, los criterios B9-01 a B9-13 y las condiciones de salida que cambian respecto de tu informe anterior.
3. La declaración de secretos y la inspección de los registros.

Haz commit en `audit/f1-p5b`. Sin push y sin integrar.
