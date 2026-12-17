# Optimización de las pruebas: P4 O9, evidencia del auditor solo a petición

- **Fecha:** 2026-12-16.
- **Autorización:** D-KIT-085 («autorizo 09»). El plan pedía también el acuerdo del auditor: no se consultó; lo autoriza el usuario.
- **Rama:** `test/opt-p4-o9`, sin integrar. **Necesita revisión humana antes del merge:** cambia los archivos de prueba del auditor.
- **Entorno:** Windows 11, Node 26.15.0, pnpm 12.29.0 y Docker Desktop 29.1.3 con WSL2. Los contenedores ajenos estaban parados.
- **Etiquetas:** [TEST-RESULT] medido; [CODE] leído en el código; [INFERENCE] deducido.

## 1. Problema [TEST-RESULT]

`pnpm test:audit` reescribía 38 archivos de `docs/evidence/f1-audit-*` en cada corrida. Diez cambiaban de contenido (identificadores y fechas), así que toda copia de cierre quedaba con cambios: las ocho copias de las corridas de optimización tenían esos diez.

## 2. Qué cambia [CODE]

| Commit | Qué |
|---|---|
| `ecf40f9` | `db/test/audit/evidence.ts`, los 16 archivos de prueba del auditor y el comentario de `vitest.audit.config.ts` |
| `5c024fd` | D-KIT-085 en `DECISION_LOG` |

- **`db/test/audit/evidence.ts`:** `evidence(dir)` devuelve una función de escritura. Con `SAAS_AUDIT_EVIDENCE=1` crea la carpeta y escribe como antes; sin la variable, no hace nada.
- **Los 16 archivos de prueba del auditor** (`db/test/audit`, `apps/api/test/db/audit`, `apps/platform/test/db/audit`, `tests/audit`):
  - `mkdirSync(OUT, …)` pasa a `const write = evidence(OUT)`;
  - cada `writeFileSync(new URL(nombre, OUT), …)` pasa a `write(nombre, …)`, con el mismo contenido y la misma codificación.

  Las comprobaciones no cambian.
- **Lo que no cambia:**
  - los guiones `p5b`/`p5c` del auditor;
  - el resto de las pruebas;
  - el producto y el hash de las fuentes (`b9e282fe…9f3e`).
- **Para regenerar la evidencia del auditor:** `SAAS_AUDIT_EVIDENCE=1 pnpm test:audit`.

## 3. Verificación [TEST-RESULT]

Registros [01](opt-p4-o9-20261216/01-cierre-ecf40f9.txt), [02](opt-p4-o9-20261216/02-comparacion.txt), [03](opt-p4-o9-20261216/03-escrituras-evidencia.txt) y [04](opt-p4-o9-20261216/04-defectos-informe-ecf40f9.md). En el 04 hay dos valores con forma de token redactados.

**Cierre completo con el protocolo de D-KIT-083,** sobre una copia limpia de `ecf40f9`, tras `pnpm preflight` con código 0, comparado con el cierre de P4 O6 (`d299c89`):

| Paso | Resultado | Diferencias |
|---|---|---|
| `pnpm check`, Windows | 111 + 6 omitidas | ninguna |
| `test:db`, pasadas 1 y 2 | 726/726 (219 y 220 s) | ninguna |
| `test:db`, pasada 3 (base de `pnpm defects`) | 726/726 (207 s) | ninguna |
| `pnpm defects` | 270/270 detectados por su prueba esperada (21,9 min) | ninguna, caso a caso |
| `pnpm test:audit` | 182/182 | ninguna |
| `pnpm check`, Linux | 117/117 | — |

**Escritura de la evidencia:**

| Corrida | Archivos de `docs/evidence` escritos | `git status` |
|---|---|---|
| `test:audit` sin la variable, en el cierre y otra vez | ninguno | limpio |
| `SAAS_AUDIT_EVIDENCE=1 pnpm test:audit` (`ecf40f9`) | 38 | los mismos 10 cambios de siempre |
| `pnpm test:audit` con el código anterior (`ba8aef0`) | 38 | — |

`diff` entre las dos listas de 38 archivos: vacío.

Otros datos:
- Reloj: 126 retrocesos, el mayor de 763 ms.
- `git diff main` del producto: vacío.
- Pasos del cierre: 31,2 min.
