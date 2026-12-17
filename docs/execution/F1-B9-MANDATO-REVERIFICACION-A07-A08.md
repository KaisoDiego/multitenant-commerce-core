# Mandato del auditor — Reverificación limitada de A-07 y A-08

- Redactado por el autor con la autorización D-KIT-058, punto 6. Fecha: 2026-12-14.
- **Este documento no abre la sesión.** La abre el usuario.
- Siguen vigentes el [mandato original](F1-B9-MANDATO-AUDITOR.md) y los de las reverificaciones anteriores ([primera](F1-B9-MANDATO-REVERIFICACION.md) y [A-05](F1-B9-MANDATO-REVERIFICACION-A05.md)), salvo lo que cambia aquí.

## 1. Qué verificas

Solo esto, con evidencia que produces tú:

1. Que los cambios cierran A-07 y A-08.
2. Que no debilitan lo que las pruebas cambiadas comprobaban.
3. Que la regresión completa es reproducible en este equipo: los puntos 18 y 19, y los criterios B9-02 y B9-04.

## 2. Material

| Qué | Valor |
|---|---|
| Commit de cierre nuevo | `42cad5b` (rama `fix/f1-b9-hallazgos`). Sustituye a `5c89a52`. No está en `main` |
| Commit del paquete | El último que actualiza este mandato, en la misma rama; el usuario te da el identificador |
| Tu informe anterior | [F1-audit-20261214-reverificacion-a05.md](../evidence/F1-audit-20261214-reverificacion-a05.md), traído sin cambios con tu rama `audit/f1-p5b` (merge `a886463`) |
| Corridas del autor | [Evidencia](../evidence/F1-b9-20261214-correcciones.md), §2: son del autor y las rehaces |

**Antes de empezar**, comprueba:

- que entre el commit de cierre y el del paquete solo cambia `docs/`;
- que el hash de las fuentes normativas sigue siendo `b9e282fe86374427e7d2f86f4fd0dbc55731772d1505eac128c1193f9c0e9f3e`;
- qué cambió fuera de `docs/` desde tu informe: `git diff --stat d8d2400 42cad5b -- . ":(exclude)docs"`. Debe limitarse a tu rama y a lo de §3.

**Copia de trabajo:** en `C:\saas-audit-f1`, `git fetch C:\saas-comercios fix/f1-b9-hallazgos` y crea la rama `audit/f1-p5c` desde el commit del paquete.

## 3. Lo que el autor dice haber cambiado

**Solo cambian pruebas y casos de defectos; el producto no cambia.**

| Hallazgo | Cambio | Dónde |
|---|---|---|
| A-07 | La huella del control incluye la fila de `app.tenants` del comercio. Defecto B9-21: tu mutante M2. 291 casos clasificados y 265 aplicables | `db/test/retry-authorization.test.ts`, `defects/cases/b9.ts` (`66b9006`) |
| A-08, reconciliación | Antes de reconciliar con 0 s, la prueba envejece una hora las operaciones pendientes de su cuenta, con `agePending`, como administrador de PostgreSQL. La prueba de plataforma ya envejecía 6 minutos | `apps/api/test/db/support.ts`, `operations.test.ts` y `suspension.test.ts` |
| A-08, orden | La lista de permisos propios se busca por identificador (tu A3). Los movimientos de inventario y los intentos de soporte se comparan sin depender del orden: en la paginación, además, se cuentan identificadores distintos. Las sesiones confirmadas se ordenan por estado | `db/test/support-access.test.ts`, `apps/api/test/db/inventory.test.ts`, `apps/platform/test/db/support-access.test.ts`, `apps/api/test/db/identity.test.ts` |
| A-08, márgenes | Las invitaciones vencidas lo están hace 1 minuto, antes 1 s. El límite de 30 s de un acceso de soporte se prueba a 27 s y a 33 s, antes a 29 s y 30 s | `db/test/members.test.ts`, `apps/api/test/db/members.test.ts`, `db/test/support-access.test.ts` |

Commits: A-07 en `66b9006`; A-08 en `42cad5b`.

**Demostración del autor:** con una operación pendiente fechada 1,5 s en el futuro, que es lo que deja un retroceso, `pending_account_operations(0)` no la incluye. Tras `agePending`, sí. Fue una prueba temporal y no está en Git.

**Cierre del autor sobre `42cad5b`:** sin fallos, con un vigilante del reloj que registró 293 retrocesos, el mayor de **2068 ms**, por encima de los 1453 ms de tu informe. Los márgenes de las pruebas son de 3 s, 1 minuto y 1 hora. Los comentarios de las pruebas dicen «hasta 1,5 s»; la cifra observada está en la [evidencia](../evidence/F1-b9-20261214-correcciones.md), registro 31.

**Dependencias que el autor dejó sin cambiar:**

- `auth.test.ts` compara la caducidad de una sesión, que fija Better Auth en Node con el reloj del equipo, con `now()` de PostgreSQL, que usa el reloj de la máquina virtual. La tolerancia es de 0,005 días (432 s).
- `deadlocks()` espera 1,2 s a que PostgreSQL publique sus estadísticas. No depende del orden del reloj.

## 4. Puntos que vuelves a evaluar

1. **A-07:** M2, o B9-21, detectada por el control del autor.
2. **A-08:**
   - que ninguna de las pruebas cambiadas pierde lo que comprobaba;
   - busca por tu cuenta otras dependencias del reloj de pared, en especial `created_at` u `opened_at` con `now()`, listas ordenadas por tiempo e intervalos cortos.

   Si encuentras alguna, clasifícala.
3. **Regresión:**
   - tres pasadas de `pnpm test:db`;
   - `pnpm defects` completo;
   - `pnpm check` en Windows;
   - `pnpm test:audit`.

   **Con un vigilante del reloj en marcha**, para relacionar cualquier fallo con un retroceso.
4. **`pnpm check` en Linux:** solo si el usuario te autoriza la misma descarga que las veces anteriores.

## 5. Cuándo te detienes y hablas con el usuario

1. Al empezar: las comprobaciones de §2, tu plan y la pregunta del punto 4 de §4.
2. Un hallazgo crítico o alto, en cuanto lo confirmes.
3. Un fallo de la regresión: antes de decidir si repetir.
4. Al terminar: el informe.

## 6. Informe

Archivo `docs/evidence/F1-audit-AAAAMMDD-reverificacion-a07-a08.md` en `audit/f1-p5c`, con sus registros en `docs/evidence/f1-audit-AAAAMMDD-p5c/`. Incluye:

1. El estado de A-07 y A-08.
2. Los puntos, los criterios B9-01 a B9-13 y las condiciones de salida que cambian respecto de tu informe anterior.
3. La declaración de secretos y la inspección de los registros.

Haz commit en `audit/f1-p5c`. Sin push y sin integrar.
