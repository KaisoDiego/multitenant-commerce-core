# TP-C: `pnpm defects --changed=<ref>` (decisión 4 de D-KIT-087)

Fecha: 2026-12-16. Rama `test/defects-changed`. Verificado sobre `e42702a`; rebasada después sobre `main`, que solo añadió los dos archivos de B5-13 (D-KIT-093), verificados aparte. Registros en [defects-changed-20261216/](defects-changed-20261216/).

## 1. Qué cambia

- [CODE] `defects/changed.ts` decide qué casos tocan lo cambiado desde `<ref>`, contando también los archivos sin commit y los no versionados. Un caso se selecciona si cumple alguna de estas condiciones:
  - es nuevo, porque su id no existe en `<ref>`;
  - es un cambio `file` sobre un archivo que cambió;
  - es un cambio `function` cuya definición (de `CREATE` a `$$;`) cambió en su archivo;
  - es un caso `sql` y cambió algo en `db/migrations/` o `db/admin/`;
  - cambió una de sus pruebas. Solo cuentan los `*.test.ts` fuera de `audit/`: el soporte de las pruebas y los archivos del auditor no seleccionan nada.
- [CODE] `defects/run.ts` acepta `--changed=<ref>`, que no se combina con `--only`. Imprime el motivo de cada caso seleccionado, y con `--check` solo lista la selección. Sin `--changed`, el ejecutor hace lo de siempre.
- [CODE] `tests/defects-changed.test.ts`: 7 pruebas unitarias de la selección.
- [DOC] `QUALITY_AND_ACCEPTANCE.md` §3.2 (N2) y `LOCAL_DEVELOPMENT.md`.
- No cambia el producto.

## 2. Equivalencia

Cierre completo sobre una copia limpia de `e42702a`, con el protocolo de D-KIT-083, comparado con el de O9 (`ecf40f9`). Detalle en `02-comparacion.txt`.

| Paso | Resultado |
|---|---|
| `pnpm check` Windows | aprobado; las únicas diferencias son las 7 pruebas nuevas de `tests/defects-changed.test.ts` |
| `test:db` 1.ª, 2.ª y 3.ª pasada | 726/726 cada una; sin diferencias |
| `pnpm defects` completo | 270/270 detectados por la prueba esperada; sin diferencias por caso |
| `pnpm test:audit` | 182/182; sin diferencias |
| `pnpm check` Linux | aprobado |
| Árbol tras todo | limpio |

## 3. Corrida real con `--changed`

[TEST-RESULT] En la misma copia, `pnpm defects --changed=c002f57`, que equivale a un bloque con los cambios de TP-B (`03-defects-changed.txt`):

- selección: 5 casos de 296, con su motivo:
  - B6A-10 y B6A-11, porque cambió `db/test/suspension.test.ts`;
  - B8-29, B8-30 y B8-33, porque cambió `db/test/inventory-concurrency.test.ts`;
- base: 2 archivos y 19 pruebas en 28 s;
- resultado: 5/5 detectados por la prueba esperada;
- duración: **54 s**, frente a **1834 s** del `pnpm defects` completo de la misma corrida.

[TEST-RESULT] Sobre la rama ya rebasada, `--changed=c002f57 --check` selecciona 38 casos (`04-seleccion-tras-rebase.txt`):
- B9-27 y B9-28, como «caso nuevo»;
- los 5 anteriores;
- 31 casos de B5.

## 4. Límites conocidos

- [INFERENCE] **Casos que declaran un directorio como prueba.** Los casos de B5 declaran `apps/api/test/db` en lugar de un archivo, así que cualquier cambio en un `*.test.ts` de ese directorio selecciona los 31. Sobra selección, no falta. A unos 4–9 s por caso, son unos 2–5 min, dentro del presupuesto de N2.
- **No hay análisis de dependencias.** Si cambia un módulo que usan las funciones de un caso, sin cambiar el archivo ni la definición del propio caso, ese caso no se selecciona. Por eso el cierre de fase (N3) sigue ejecutando `pnpm defects` completo.
- **Cambios en el soporte de las pruebas.** Un cambio en `db/test/support/` o en `apps/api/test/db/support.ts` no selecciona nada. Si un bloque toca ese soporte, conviene ejecutar `pnpm defects` completo.
