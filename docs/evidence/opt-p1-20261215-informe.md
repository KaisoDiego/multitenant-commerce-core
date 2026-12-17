# Optimización de las pruebas, fase P1: informe

- **Fecha:** 2026-12-15.
- **Autorización:** D-KIT-068.
- **Rama:** `test/opt-p1`, sin integrar.
- **Plan:** [revisión 2](../execution/TESTING_DIAGNOSTICO_Y_PLAN.md) e [informe de P0](opt-p0-20261215-informe.md).
- **Entorno:** el mismo que en P0: Windows 11, Node 26.15.0, pnpm 12.29.0, Docker Desktop 29.1.3 con WSL2, y los contenedores ajenos parados.
- **Etiquetas:** [TEST-RESULT] medido; [INFERENCE] deducido; [PROPOSAL] propuesta.

## 1. Qué cambia

| Commit | Qué | Optimización |
|---|---|---|
| `6f920de` | `pnpm preflight` (`scripts/preflight-closing.ts`), comprobación previa al cierre | O10 |
| `b7defdc` | `pnpm test:quick [ref]` (`scripts/test-quick.ts`); `db/test/support/quick.ts`; muestra fija de C3 y B6A-03 solo con `SAAS_TEST_QUICK=1` | O7 |
| `e320a12` | Marca de tiempo opcional en `createAccount` (`SAAS_TEST_TIMING`) | Medida de O8 |

**Qué comprueba `pnpm preflight`.** Solo lee, y falla con código 1 si algo no se cumple:
- las versiones de Node y pnpm;
- el estado de Git;
- que Docker responda;
- que no queden contenedores de prueba de otra corrida;
- que no haya contenedores ajenos en marcha. No los para: o los paras tú, o se aceptan con `--allow-running`;
- la memoria disponible en la máquina virtual (mínimo 2048 MiB) y los retrocesos del reloj, que solo informan (R-RELOJ);
- los puertos en `TIME_WAIT` (máximo 4000) y los eventos 4227 de los últimos 30 min.

Lo único que crea es un contenedor propio con `--rm` y sin red. Los umbrales son [PROPOSAL] a partir de P0.

**Qué cambia el modo rápido.** C3 recorre sus 20 órdenes sin corte y con corte tras R1, es decir, 40 combinaciones de 100. B6A-03 hace 20 rondas en lugar de 200. Las aserciones son las mismas. **Sin la variable no cambia nada:** `pnpm check`, `test:db`, `pnpm defects` y los cierres corren todas las variantes, con los mismos nombres.

**Qué no se toca:**
- el producto: `git diff main` de `apps/*/src`, `packages/*/src`, `db/src`, `db/migrations`, `db/admin` y el lockfile está vacío;
- las funciones y su candado, la configuración de Vitest y `pnpm defects`;
- los ENT y `prompts/`: el hash sigue siendo `b9e282fe…9f3e`;
- D-KIT-034.

## 2. O8 descartado, con datos [TEST-RESULT]

- `createAccount`: 201 cuentas en los cinco archivos que más la usan, **27,4 s en total**, mediana 134 ms.
- Casi todo es el alta real del producto (`admin.create`, 134,8 ms); cerrar el comando cuesta 0,2 ms.
- [INFERENCE] Reutilizar el comando de cuentas ahorraría milisegundos y arriesgaría intermitencias por conexiones cortadas.
- Precalcular el hash se saltaría el camino real de alta.
- El techo, ~5 % de una pasada, no compensa ese riesgo. Se descarta, como O2. La marca de tiempo queda para medir P2.

## 3. Equivalencia [TEST-RESULT]

Copia limpia de `e320a12`, después de `pnpm preflight` con código 0, comparada con la línea base de P0 (`main` en `5dfbd72`). Registros [01](opt-p1-20261215/01-equivalencia-e320a12.txt) y [02](opt-p1-20261215/02-comparacion.txt).

| Corrida | Línea base `5dfbd72` | P1 `e320a12` | Comparación |
|---|---|---|---|
| `pnpm check` en Windows | 106 + 3 omitidas | 106 + 3 omitidas | Sin diferencias |
| `pnpm check` en Linux, sin el socket de Docker | 109/109 | 109/109 | — |
| `pnpm test:db` ×3 | 722/722 ×3 (530, 586, 591 s) | 722/722 ×3 (581, 593, 589 s) | Sin diferencias |
| `pnpm defects` | 269/269 (53,4 min) | 269/269 (53,9 min; base 583 s) | Sin diferencias caso a caso ([03](opt-p1-20261215/03-defectos-informe-e320a12.md), B5-30 con `[REDACTADO]`) |
| `pnpm test:audit` | 182/182 | 182/182 | Sin diferencias |
| Reloj y puertos | — | 356 retrocesos, máx. 1553 ms; ningún evento 4227 | — |

Los tiempos del cierre no cambian, como se esperaba: P1 no toca lo que corre en él.

## 4. Lo que gana P1 [TEST-RESULT]

Registro [04](opt-p1-20261215/04-mediciones-p1.txt).

- **Desarrollo diario:** con un cambio solo en `db/test/members.test.ts`, `pnpm test:quick HEAD` ejecutó ese archivo, 32 pruebas, en **16 s**. Una pasada completa de `test:db` dura ~9–10 min.
- **Con `package.json` cambiado,** Vitest ejecuta todo: 722/722 en 548 s con la muestra, frente a ~581 s sin ella.
- **`pnpm preflight`:** pasa en un entorno correcto. Falla con umbrales imposibles y con un contenedor ajeno simulado, y acepta ese contenedor con `--allow-running`.
- **Cierre:** sin cambios en el tiempo. P1 no lo acelera; evita empezar cierres en un entorno que los haría fallar (F10, R8).

## 5. Siguiente

P2 (O3 con `WAL_LOG` y O4) es la fase con más ganancia. Necesita tu autorización y tu decisión sobre B9-10 (R4).
