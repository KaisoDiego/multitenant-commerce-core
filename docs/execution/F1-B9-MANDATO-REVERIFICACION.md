# Mandato del auditor — Reverificación de las correcciones (paso 5)

- Redactado por el autor en el paso 5 de §10 del [diseño F1-B9](../architecture/F1-B9-DISENO-AUDITORIA.md), con la autorización D-KIT-054. Fecha: 2026-12-14.
- **Este documento no abre la sesión.** La abre el usuario.
- Sigue vigente todo el [mandato original](F1-B9-MANDATO-AUDITOR.md) (§2 regla principal, §5 límites, §6 base aislada, §7 estados, §8 hallazgos y §11 informe), salvo lo que cambia aquí.

## 1. Qué verificas

Que cada corrección cierra su hallazgo, con evidencia que produces tú, y que no rompe nada de lo que diste por `PASS`. Lo que el autor afirma abajo es una afirmación por comprobar, no una conclusión.

## 2. Material

| Qué | Valor |
|---|---|
| Commit de cierre nuevo | `ead4e2e` (rama `fix/f1-b9-hallazgos`). Sustituye a `3993a60`. No está en `main` |
| Commit del paquete | El último que actualiza este mandato, en la misma rama; el usuario te da el identificador |
| Tu informe anterior | [F1-audit-20261213-cierre.md](../evidence/F1-audit-20261213-cierre.md), traído a esta rama sin cambios (commit `6ab4a8e`) |
| Corridas del autor | [Evidencia del paso 5](../evidence/F1-b9-20261214-correcciones.md): son del autor y las rehaces |

**Antes de empezar**, comprueba:

- que entre el commit de cierre y el del paquete solo cambia `docs/`;
- que el hash de las fuentes normativas sigue siendo `b9e282fe86374427e7d2f86f4fd0dbc55731772d1505eac128c1193f9c0e9f3e`;
- qué cambió fuera de `docs/` desde tu auditoría: `git diff --stat 3993a60 ead4e2e -- . ":(exclude)docs"`. Debe limitarse a lo de §3.

**Copia de trabajo:** puedes reutilizar `C:\saas-audit-f1` con `git fetch C:\saas-comercios fix/f1-b9-hallazgos` y crear la rama `audit/f1-p5` desde el commit del paquete, o clonar de nuevo. Mismas reglas de §4 del mandato original.

## 3. Lo que el autor dice haber cambiado

| Hallazgo | Cambio | Dónde |
|---|---|---|
| A-02 | `require_role` antes de devolver el resultado de una repetición, en las 14 funciones que señalaste | `db/admin/guard-functions.sql` y su `.lock.json` |
| **A-04, nuevo, encontrado por el autor** | El mismo defecto en 5 funciones que el informe no nombraba: `change_member`, `update_tenant`, `create_invitation`, `revoke_invitation` y `decide_support`. Corregido igual | Mismo archivo |
| A-01 | Clave `(tenant_id, id)` en `audit_chains` y foránea `(tenant_id, chain_id)` en `audit_logs`; la simple se conserva para los registros de plataforma | `db/migrations/0012_*` y `0013_*` |
| A-03 | Prueba de batería de corte de conexión, basada en la tuya; B4-08 pasa a aplicable con ella. En `ead4e2e` se reescribió para que falle por su aserción, no por tiempo agotado, y observe que la conexión cortada se devuelve marcada para destruir | `db/test/cut-connection.test.ts`, `defects/cases/b4.ts` |
| Regresión | `db/test/retry-authorization.test.ts`: las 19 funciones, sin revocar y con los tres casos de revocación. 20 defectos nuevos (B9-00 a B9-19) | `defects/cases/b9.ts` |
| Bloque 6, B6-25 | El Owner que se degrada a sí mismo recibe `GD003` al repetir, por la decisión del usuario D-KIT-055 (prevalece la decisión 8). Pruebas de actualización con `0012` y `0013` | `db/test/members.test.ts`, `db/test/auth-schema.test.ts`, nota en el diseño F1-B6 |
| B9-03 | `pnpm check` en Linux, con las dependencias descargadas dentro del contenedor (D-KIT-054, punto 4) | Evidencia del paso 5 |

**El autor modificó tres de tus archivos.** Revisa que solo cambian lo que dicen:

- `db/test/audit/revocation.audit.test.ts`: las 3 `it.fails` de A-02 pasan a `it`.
- `db/test/audit/cross-tenant-fk.audit.test.ts`: la lista de foráneas aceptadas pasa de `["audit_logs_chain_id_fkey"]` a `[]`.
- **Tus pruebas ya no corren en `pnpm check` ni en `pnpm test:db`**, porque reescriben tu evidencia. Se ejecutan con `pnpm test:audit` (`vitest.audit.config.ts`). Comprueba que este comando incluye las 14 que escribiste.

## 4. Puntos que vuelves a evaluar

1. **Punto 9 y B9-06:** los cinco puntos de evidencia, en los dos mecanismos y los tres casos, ahora también para las 5 funciones de A-04. Busca por tu cuenta otras repeticiones por identificador de operación en `guard` y `access`. No te limites a la lista del autor.
2. **Punto 7:** un intento real por relación. Comprueba también que los registros de plataforma (comercio nulo) se siguen escribiendo y verificando.
3. **Punto 19:** B4-08 detectado por su prueba esperada; B9-00 a B9-19, cada uno detectado por la suya. Revisa que esas pruebas observan la propiedad y no solo el texto.
4. **Punto 17 (B9-03):** ver §5.
5. **Regresión:** tres pasadas de `pnpm test:db`, `pnpm defects` completo y `pnpm check` en Windows.
6. **`accept_invitation`:** el autor no lo cambió. Repetir la aceptación devuelve `true` sin volver a comprobar el estado del usuario. Evalúa si incumple la decisión 8 y clasifícalo. Qué regla aplicar ahí lo decide el usuario.

## 5. Linux sin red

Tu mandato te prohíbe la red, y las dependencias de Linux no están en el almacén del equipo. Si el usuario no te autoriza expresamente la misma descarga que al autor (D-KIT-054, punto 4), el punto 17 en Linux queda `NOT DEMONSTRATED` en tu informe, aunque el autor lo haya ejecutado. Pregúntaselo al empezar.

## 6. Cuándo te detienes y hablas con el usuario

1. Al empezar: las comprobaciones de §2, tu plan y la pregunta de §5.
2. Un hallazgo crítico o alto, en cuanto lo confirmes.
3. Al terminar: el informe.

## 7. Informe

Archivo `docs/evidence/F1-audit-AAAAMMDD-reverificacion.md` en `audit/f1-p5`, con sus registros en `docs/evidence/f1-audit-AAAAMMDD-p5/`.

1. Estado de cada hallazgo: A-01 a A-04, y `accept_invitation`.
2. Los puntos de §4 que cambian de estado respecto de tu informe anterior, con su evidencia.
3. B9-01 a B9-13 y las condiciones de salida, actualizados.
4. La declaración de secretos de B9-12 y la inspección de los registros.

Haz commit en `audit/f1-p5`. Sin push y sin integrar.
