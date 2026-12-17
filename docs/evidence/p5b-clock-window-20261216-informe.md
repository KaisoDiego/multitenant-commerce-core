# `p5b-clock`: hasta 5 s de reintentos tras la espera de 1 s (D-KIT-097)

Fecha: 2026-12-16. Rama `test/p5b-clock-window`, desde `main` (`b676dd4`). Registros en [p5b-clock-window-20261216/](p5b-clock-window-20261216/).

## 1. Motivo

[TEST-RESULT] En la verificación de TP-B, `p5b-clock.audit.test.ts` falló una vez: «retroceso simulado de 700 ms: la misma pendiente queda fuera de reconcile(0) hasta que el reloj la alcanza». La prueba fija `created_at` 700 ms en el futuro y espera 1 s exacto. El reloj de PostgreSQL retrocedió 368 y 502 ms durante el archivo, así que tras ese segundo aún no la alcanzaba. Detalle en el [informe de TP-B](load-intensity-20261216-informe.md), §4.

## 2. Qué cambia

[CODE] Solo `db/test/audit/p5b-clock.audit.test.ts`:
- se mantiene la comprobación de que al instante la pendiente queda fuera de `reconcile(0)`;
- se mantiene la espera de 1 s;
- después se reintenta cada 250 ms, hasta 5 s, a que entre. Si no entra en ese plazo, falla como antes.

No cambian el producto, ni `test:db`, ni `pnpm defects`: `vitest.db.config.ts` excluye `**/audit/**`, y ningún caso de defecto tiene esta prueba como esperada. Por eso la equivalencia se limita a `test:audit`.

## 3. Verificación

[TEST-RESULT]

| Comprobación | Resultado |
|---|---|
| `pnpm check` Windows | 118 + 6 omitidas |
| `pnpm test:audit`, tres pasadas | 182/182 en cada una; mismos archivos y nombres que `ecf40f9`, sin diferencias (`scripts/compare-test-reports.ts`) |
| Control negativo: `created_at` 10 s en el futuro, fuera de la ventana | La prueba falla tras unos 6 s («× … 6197ms»), como debe |
| El archivo, tras volver a aplicar el cambio (ver §4) | 2/2 |

## 4. Incidencia durante la verificación

[DOC] Para deshacer el control negativo, el autor usó `git checkout --` sobre el archivo. Eso borró también el cambio, que aún no tenía commit. Se volvió a aplicar el mismo texto y se comprobó de nuevo con `pnpm check` y con el archivo en Docker (2/2). Las tres pasadas y el control negativo se hicieron con el cambio puesto.
