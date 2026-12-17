# TP-D: paralelización de `pnpm defects`, solo medición (decisión 5 de D-KIT-087)

Fecha: 2026-12-16. Commit medido: `6573ef1` (`main`, 298 casos clasificados, 272 aplicables). Registros en [defects-parallel-20261216/](defects-parallel-20261216/).

> **Nota posterior (D-KIT-100):** el usuario revocó la propuesta de §4 y autorizó implementar la paralelización: `pnpm defects --workers=N` ([informe](defects-workers-20261217-informe.md)).

## 1. Método

- El ejecutor se niega a arrancar si ya hay contenedores `saas-test-…`, y tras cada caso exige que no quede ninguno ajeno. Así que dos ejecutores no pueden coexistir.
- Para medir sin tocar el repositorio:
  - se usaron dos copias desechables de `main` (`C:\saas-opt-par1` y `C:\saas-opt-par2`);
  - en cada una se desactivaron solo esas dos comprobaciones;
  - cada copia tiene su árbol, así que los casos `file` no se pisan.
- Los 272 casos aplicables se repartieron en dos mitades de duración parecida (135 y 137 casos, unos 679 s cada una según la corrida en serie de TP-C), y las dos se ejecutaron a la vez con `--only`.
- **Control:** justo después, una corrida en serie completa de `pnpm defects`, en una de las copias ya sin el parche, en el mismo estado de la máquina.
- Solo contenedores de prueba propios y desechables. Al terminar no quedó ninguno, y cada copia tenía solo su parche.

## 2. Resultados

[TEST-RESULT]

| | Dos a la vez | Serie (control) |
|---|---|---|
| Reloj | **825 s** (mitades: 823 y 825 s) | **1304 s** |
| Corrida base | 230 s y 228 s, a la vez (28 y 29 archivos) | 205 s (34 archivos, tercera pasada) |
| Suma de los casos | 1011 s (501 + 510) | 934 s |
| Detectados por la prueba esperada | 135/135 y 137/137 | 272/272 |
| CPU máxima de un contenedor | 234 % | — |

- Con dos a la vez, cada caso tarda de media un 8 % más (1011 s frente a 934 s). Ningún caso dejó de detectarse ni dio un error.
- [INFERENCE] La corrida en serie de TP-C, de esta misma tarde, tardó 1834 s. La diferencia con los 1304 s del control es el estado de la máquina, y por eso la comparación válida es la del control.

## 3. Lectura

- [INFERENCE] Dos trabajadores bajarían `pnpm defects` completo de unos 22 min a unos 14 min, un 37 % menos.
- Ese ahorro solo se nota en el cierre de fase (N3): en el cierre de bloque (N2), `pnpm defects --changed` ya ejecuta solo los casos relacionados (54 s en la corrida real de TP-C).
- **Coste de llevarlo al ejecutor:**
  - una copia del árbol de trabajo por trabajador para los casos `file`, que hoy editan el árbol real con su diario de restauración;
  - un grupo de contenedores por trabajador;
  - repartir los casos;
  - un solo informe.

  Es un cambio sobre el ejecutor revisado en P3, con su equivalencia completa. Estimación base del agente: 1–1,5 días; con el margen de 2,6–3,8×, 2,6–5,7 días.

## 4. Propuesta

[PROPOSAL] **No implementarlo ahora.** Ahorraría unos 8 min una vez por fase, a cambio de varios días y de reabrir un ejecutor ya revisado.

Se retoma si en la Fase 2 el cierre de fase supera su presupuesto de 45 min (`QUALITY_AND_ACCEPTANCE.md` §3.1), o si `pnpm defects` completo pasa de unos 30 min. Este informe queda como dato de partida: unos 2 trabajadores, un 37 % menos y un 8 % más por caso.
