# Optimización de las pruebas: P4 O6, la tercera pasada es la corrida base de `pnpm defects`

- **Fecha:** 2026-12-16.
- **Autorización:** D-KIT-083 («autorizo P4 O6»). Cambia D-KIT-034 en el cierre de fase.
- **Rama:** `test/opt-p4-o6`, sin integrar. **Necesita revisión humana antes del merge:** cambia el protocolo de cierre y el ejecutor de defectos.
- **Plan:** [revisión 2](../execution/TESTING_DIAGNOSTICO_Y_PLAN.md), P4.
- **Entorno:** Windows 11, Node 26.15.0, pnpm 12.29.0 y Docker Desktop 29.1.3 con WSL2, con dos trabajadores en `test:db`. Los contenedores ajenos estaban parados.
- **Etiquetas:** [TEST-RESULT] medido; [CODE] leído en el código; [INFERENCE] deducido.

## 1. Concreción, distinta del texto del plan [INFERENCE]

El plan proponía que `pnpm defects` importara el JSON de la tercera pasada si coincidían el commit, el árbol y Node. Eso no basta. Desde P3 (D-KIT-073), la corrida base de `pnpm defects` cumple dos funciones:
- comprueba que las pruebas esperadas existen y pasan sin defectos;
- **fija el estado global de referencia de cada contenedor reutilizado**, contra el que se compara cada caso.

Los contenedores de `pnpm test:db` se borran al terminar, así que su JSON no da esa referencia.

En su lugar, en `pnpm defects` completo la corrida base ejecuta todos los archivos de `test:db`, sobre los contenedores que después reutilizan los casos, y esa corrida es la tercera pasada. Así la referencia sigue saliendo de una corrida sin defectos, y no hace falta comprobar que un JSON externo es del mismo commit, árbol y Node: lo produce el mismo proceso.

## 2. Qué cambia [CODE]

| Commit | Qué |
|---|---|
| `d299c89` | `defects/run.ts` |
| `5bbbb08` | D-KIT-083, `QUALITY_AND_ACCEPTANCE.md` §3.1 (D-KIT-034) y el procedimiento de cierre del plan (§1.2) |

- **`defects/run.ts`, corrida completa (sin `--only`):**
  - la base de `db` se lanza sin lista de archivos, así que Vitest ejecuta todos los de `vitest.db.config.ts`, como `pnpm test:db`, con la misma configuración y dos trabajadores;
  - los contenedores los arranca el ejecutor con el mismo `startContainer` que `globalSetup`;
  - su informe se copia a `.defects/<fecha>/baseline-db.json`;
  - la consola y el informe dicen el tamaño de la base y que es la tercera pasada.
- **Con `--only`:** la base sigue siendo la de los archivos de los casos elegidos.
- **Regla de cierre de fase (D-KIT-034 → D-KIT-083):** dos pasadas de `pnpm test:db` y `pnpm defects` completo. Siguen siendo tres pasadas, y la lista completa de defectos no cambia.
- **Lo que no cambia:**
  - el producto, las pruebas y los casos de defecto;
  - la corrida base, que sigue existiendo y ahora cubre todo `test:db`: antes, 31 de los 34 archivos;
  - el hash de las fuentes (`b9e282fe…9f3e`).

## 3. Cierre completo con el protocolo nuevo [TEST-RESULT]

- **Corrida:** copia limpia de `d299c89`, después de `pnpm preflight` con código 0.
- **Referencia:** el último cierre con el protocolo anterior (`62e1eb4`, misma huella de producto, corrida del [informe de la limpieza del ejecutor](defects-restore-20261216-informe.md)).
- **Registros:** [01](opt-p4-o6-20261216/01-cierre-d299c89.txt), [02](opt-p4-o6-20261216/02-comparacion.txt) y [03](opt-p4-o6-20261216/03-defectos-informe-d299c89.md). En el 03 hay dos valores con forma de token redactados.

| Paso | Protocolo anterior (`62e1eb4`) | Protocolo nuevo (`d299c89`) | Diferencias |
|---|---|---|---|
| `pnpm check`, Windows | 111 + 6 omitidas, 20 s | 111 + 6 omitidas, 16 s | ninguna |
| `test:db`, pasada 1 | 726/726, 234 s | 726/726, 219 s | ninguna |
| `test:db`, pasada 2 | 726/726, 232 s | 726/726, 218 s | ninguna |
| `test:db`, pasada 3 | 726/726, 222 s (`pnpm test:db`) | 726/726, 208 s (base de `pnpm defects`) | ninguna, prueba a prueba |
| `pnpm defects` | 270/270, 1340 s (incluye su base) | 270/270, 1321 s (incluye la pasada 3) | ninguna, caso a caso |
| `pnpm test:audit` | 182/182, 69 s | 182/182, 67 s | ninguna |
| `pnpm check`, Linux | 117/117, 69 s | 117/117, 84 s | — |
| **Pasos del cierre, en total** | **36,4 min** | **32,1 min** | |

- Con `--only=B9-26`, la base fue de 1 archivo y 2 pruebas, como antes.
- Reloj: 64 retrocesos, el mayor de 580 ms.
- `git diff main` del producto: vacío.

[INFERENCE] El ahorro es una pasada completa de `test:db`, unos 4 min. La base de `pnpm defects` tarda lo mismo que antes (208 s) aunque ahora ejecute los 34 archivos: los tres que se añaden son pequeños. Son tiempos de esta corrida, no una garantía.
