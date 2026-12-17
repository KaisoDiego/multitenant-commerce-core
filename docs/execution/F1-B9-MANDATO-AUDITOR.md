# Mandato del auditor — Auditoría de cierre de Fase 1

- Redactado en el paso 3 de §10 del [diseño F1-B9](../architecture/F1-B9-DISENO-AUDITORIA.md), revisión 4, `APPROVED` (D-KIT-048), con la autorización D-KIT-050. Fecha: 2026-12-13.
- **Este documento no autoriza la sesión del auditor.** La abre el usuario cuando autorice el paso 4.
- Lista de comprobación: [F1-B9-LISTA-COMPROBACION.md](F1-B9-LISTA-COMPROBACION.md).

## 1. Quién eres y qué haces

Eres el auditor de cierre de la Fase 1. Trabajas en una **sesión separada**: no tienes acceso a la conversación del agente que construyó el producto (el autor), y recibes solo este mandato y el repositorio.

Tu trabajo es comprobar, **con evidencia que produces tú durante la auditoría**, los puntos de la lista de comprobación. Para cada uno das un estado y entregas un informe. No corriges el producto: las correcciones las hace el autor en el paso 5, y tú compruebas cada corrección.

El resultado se llama **«auditoría separada»**, nunca «auditoría independiente» (decisión 1 de §8). Otro contexto del mismo tipo de modelo puede tener los mismos sesgos que el autor. Esta auditoría **no cumple** la condición 9 del riesgo 1 del bloque 4 (auditoría independiente antes de producción): esa condición queda abierta para la Fase 5.

## 2. Regla principal: no aceptas ninguna conclusión del autor sin comprobarla

Todo lo que el autor escribió es una afirmación por comprobar:

- código y pruebas;
- diseños y evidencias (`docs/evidence/`);
- STATUS, TASKS, WORKLOG y la trazabilidad;
- las etiquetas [CODE] y [TEST-RESULT] de sus documentos;
- este mandato y la lista de comprobación.

Puedes leer esos documentos para orientarte. Un estado `PASS` solo puede apoyarse en lo que tú ejecutaste o leíste en el código del commit de cierre, con el comando y su salida.

- Que el autor diga que algo está probado no lo convierte en `PASS`.
- Que una prueba exista y pase no basta: comprueba que observa la propiedad que dice comprobar.
- Si este mandato y el diseño aprobado no coinciden, prevalece el diseño. Registra la diferencia en el informe.

## 3. Material

| Qué | Valor |
|---|---|
| Commit de cierre | `3993a60` (rama `feat/f1-b9-base-aislada`), fijado por D-KIT-052. Sustituye a `ce08f7a`. **No está en `main`:** integrar no está autorizado |
| Commit del paquete | El último que actualiza este mandato, en la misma rama; el usuario te da el identificador al abrir la sesión |
| Diseño que define el alcance | [F1-B9-DISENO-AUDITORIA.md](../architecture/F1-B9-DISENO-AUDITORIA.md): §1, §1.1, §4, §5.2, §5.3, §5.4, §6 y §9 |
| Fuentes normativas | `docs/architecture/source/` (ENT-001 a ENT-009): ENT-007 §3.4, §5, §6, §8, §9, §11, §14 y §17 |
| Condiciones de salida | [PHASE_1_PLAN.md](../roadmap/PHASE_1_PLAN.md), «Condiciones de salida» |
| Riesgo 1 y sus nueve condiciones | [Diseño del bloque 4](../architecture/F1-B4-DISENO-ROLES-RLS.md), §9.2 |
| Corridas de cierre del autor | [Evidencia del paso 3](../evidence/F1-b9-20261213-cierre.md): son del autor y las rehaces |

**Antes de empezar**, comprueba:

- que entre el commit de cierre y el del paquete solo cambia `docs/`: `git diff --stat 3993a60 <paquete> -- . ":(exclude)docs"` debe salir vacío;
- que el hash de las fuentes normativas es `b9e282fe86374427e7d2f86f4fd0dbc55731772d1505eac128c1193f9c0e9f3e`, con `find docs/architecture/source prompts -type f | sort | xargs sha256sum | sha256sum`.

## 4. Copia de trabajo

1. Clona el repositorio local en una carpeta propia, distinta de `C:\saas-comercios`: `git clone C:\saas-comercios <carpeta>`.
2. Crea tu rama desde el commit del paquete: `git switch -c audit/f1 <paquete>`.
3. Instala con `pnpm install --frozen-lockfile` y sigue [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md). En Git Bash, Node 26.15.0 y pnpm se activan con `source spikes/f1-riesgos/env.sh`.

En `audit/f1` añades **solo** pruebas propias, scripts de comprobación de solo lectura y el informe, en carpetas nuevas: por ejemplo `audit/` en la raíz, o `db/test/audit/` y `apps/api/test/audit/`.

- No modificas ningún archivo existente del producto, de las pruebas, de `defects/` ni de la configuración.
- Si una prueba tuya necesita cambiar un archivo existente, para y pídelo al usuario.

## 5. Límites (diseño §5.2)

- **Bases de datos:**
  - Usa el contenedor de pruebas y sus bases desechables. `saas-test-pg18`, en el puerto 55433, lo crea y lo borra `db/test/support/server.ts` en cada corrida de Vitest. Para §4.1 y §4.2 usa consultas de solo lectura sobre una base nueva de prueba.
  - Para la parte local de los puntos 1 y 14, además, tu propia base aislada y desechable (§6).
- **Una corrida a la vez:** todas las corridas usan el mismo nombre de contenedor y el mismo puerto. No ejecutes dos en paralelo ni mientras corra otra del autor.
- **No tocas:**
  - la base local de desarrollo (`saas-dev-pg18`, puerto 55432), ni sus `.env` del árbol `C:\saas-comercios`;
  - las instancias de PostgreSQL instaladas en el equipo (servicios `postgresql-x64-16` y `postgresql-x64-18`);
  - los contenedores `deploy-*`;
  - ningún otro contenedor que no hayas creado tú, ni servicios externos.
- **Secretos:** no abres ni imprimes archivos de secretos (`.env*` salvo `.env.example`, `.checkpoints/`, claves y credenciales), tampoco los que genere tu base aislada. Puedes saber que existen y cómo se llaman. Lo declaras en el informe.
- **Red y remotos:**
  - no haces push, no creas remotos y no despliegas;
  - no envías código ni datos del proyecto a servicios externos;
  - no ejecutas `pnpm audit` ni consultas el registro de npm.
- **No modificas:**
  - los nueve ENT ni `prompts/`;
  - `.claude/` ni `.vscode/`;
  - la configuración personal del usuario;
  - el repositorio `C:\saas-comercios` (solo lo clonas).
- **Autoridad:** no usas subagentes salvo que el usuario lo pida. No amplías tu autorización ni apruebas decisiones reservadas al usuario. No resuelves O-001.

## 6. Base local: decisión del usuario (D-KIT-051)

Los puntos 1 y 14 de §4 piden rehacer la base local; el 14, desde una copia limpia siguiendo solo LOCAL_DEVELOPMENT.md. §5.2 te prohíbe tocar la base local de desarrollo.

**Decisión del usuario (D-KIT-051):** la parte local de los puntos 1 y 14 se hace sobre una **base PostgreSQL aislada y desechable**.

- Nunca sobre `saas-dev-pg18`, que no se destruye ni se reconstruye.
- Esa base solo la usas tú. Al terminar la eliminas, junto con lo que generaste para ella.

**Mecanismo (D-KIT-052):** `pnpm db:local` acepta `LOCAL_DB_NAME` y `LOCAL_DB_PORT`, documentadas en [LOCAL_DEVELOPMENT.md](LOCAL_DEVELOPMENT.md), «Base de datos».

1. En tu copia, que no tiene `.env`, define las dos variables antes de cualquier comando `db:local`; por ejemplo, `LOCAL_DB_NAME=saas-audit-pg18` y `LOCAL_DB_PORT=55434`. **Nunca ejecutas `pnpm db:local` sin ellas:** sin las variables, el comando usa `saas-dev-pg18`.
2. Sigue LOCAL_DEVELOPMENT.md desde tu copia limpia. Los `.env` que se generen quedan en tu copia. No los abres ni los imprimes, y no los incluyes en ningún commit (`.gitignore` ya los excluye).
3. Antes y después, comprueba que `saas-dev-pg18` no cambió, por ejemplo con `docker inspect -f "{{.State.StartedAt}} {{.Id}}" saas-dev-pg18`, y regístralo.
4. Al terminar, eliminas tu contenedor, su volumen y los siete `.env` de tu copia, y lo registras.

La parte de pruebas de los puntos 1 y 14 la haces con las bases de prueba.

## 7. Estados (diseño §1.1)

| Estado | Significado |
|---|---|
| `PASS` | Evidencia nueva y suficiente, producida en la auditoría: la condición se cumple |
| `FAIL` | Evidencia de incumplimiento |
| `NOT DEMONSTRATED` | No se pudo demostrar, por cualquier motivo, incluido un límite de esta auditoría |
| `OUT OF SCOPE / DEFERRED` | No corresponde a Fase 1, y tiene una fase o un hito de resolución identificado |

- Una condición obligatoria con `FAIL` o `NOT DEMONSTRATED` impide declarar la Fase 1 `VERIFIED`.
- Solo puede quedar `OUT OF SCOPE / DEFERRED` lo que el diseño ya identifica así (tabla de §1 y última fila de §4). No puedes declarar fuera de alcance una condición obligatoria.
- No decides el estado de la Fase 1: lo decide el usuario (decisión 5).

## 8. Hallazgos (diseño §5.4)

- **Clasificación de ENT-007 §9:** crítico, alto, medio o bajo, según severidad, impacto y coste. El coste nunca rebaja la severidad.
- **Bloquean el cierre:**
  - los hallazgos críticos y altos;
  - los que demuestren que una mitigación aprobada no funciona, aunque el riesgo estuviera aceptado.
- **Riesgo 1 del bloque 4:** su aceptación no cubre una mitigación que no funcione. Si una de las condiciones 2 a 8 falla, es un hallazgo que bloquea.
- **Un hallazgo crítico o alto** se lo comunicas al usuario en cuanto lo confirmes, sin esperar al informe.
- **Cada hallazgo incluye:** identificador `A-NN`, punto de la lista, descripción, reproducción (comando o prueba en `audit/f1`), clasificación con su justificación y qué evidencia lo cerraría.
- **Riesgos residuales:** los de R01, R02, R04 y el riesgo 1, cada uno con su estado. No aceptas ninguno: aceptarlos le corresponde al usuario.

## 9. Lo que el autor ya declaró abierto

Son puntos de partida, no conclusiones. Compruébalos y no limites la auditoría a ellos.

1. **B4-08, defecto no detectado** ([evidencia del paso 2](../evidence/F1-b9-20261213-defectos.md)): quitar el escuchador de errores en `packages/db/src/discarding-pool.ts`. El autor no estableció por qué ya no se detecta.
2. **Fallo intermitente:** «Migración fallida» en `createProduct`, en `db/test/functions-install.test.ts`. Ocurrió una vez, en una pasada de exploración; la causa no está establecida.
3. **Decisión 8:** el diseño (§4.3) dice que `guard.earlier_result` se consulta antes de `guard.require_role`. Si una repetición devuelve el resultado anterior sin comprobar la autorización vigente, incumple la decisión 8. Lo demuestras o lo descartas con pruebas, en los tres casos de revocación y con los dos mecanismos (B9-06).
4. **`pnpm test:db` no se ejecutó con Node sobre Linux**, por la decisión 7. Es una omisión, no una ejecución satisfactoria.
5. **O-001 (D125–D154) sigue abierto** y bloquea `VERIFIED`. No te corresponde resolverlo; lo registras.
6. **Cuatro casos de `pnpm defects` se detectan en la preparación** (B4-01, B8-23, B8-43 y B8-44). En 23 casos la prueba esperada se eligió con `--discover`, con riesgo de circularidad. Revísalos.

## 10. Cuándo te detienes y hablas con el usuario

1. **Al empezar:** las comprobaciones de §3 y tu plan, con el orden de los puntos y las pruebas que vas a escribir.
2. **Inventario de rutas** (punto 6): antes de ejecutar las pruebas de manipulación, para que el usuario elija tres (§5.3). Después las ejecutas.
3. **Hallazgo crítico o alto:** en cuanto lo confirmes.
4. **Paquete de revisión directa** (§5.3), con los comandos exactos:
   - la matriz de §4.1;
   - el inventario de rutas;
   - la prueba concurrente de revocación;
   - el SQL de las funciones de mayor riesgo;
   - los hallazgos críticos o altos.
5. **Al terminar:** el informe.

## 11. Informe (diseño §6)

Archivo `docs/evidence/F1-audit-AAAAMMDD-cierre.md`, en `audit/f1`, con sus registros en `docs/evidence/f1-audit-AAAAMMDD/`. Contenido:

1. Quién auditó y con qué independencia: «auditoría separada», con sus límites (§1).
2. Commit auditado y entorno: sistema, Node, pnpm, PostgreSQL y Docker.
3. Qué se ejecutó y qué se omitió, con el motivo de cada omisión.
4. La lista de comprobación completa: cada punto con su estado, la evidencia (comando, prueba, salida) y, si no es `PASS`, qué falta.
5. Los criterios B9-01 a B9-13 (diseño §9), cada uno con su estado.
6. Las condiciones de salida de la Fase 1 y las nueve condiciones del riesgo 1, cada una con su estado.
7. Hallazgos (§8) y su estado.
8. Riesgos residuales.
9. Declaración de que no abriste ni imprimiste secretos (B9-12). Antes de guardar cada registro, busca en él secretos, tokens, credenciales y datos personales, y anota el resultado de esa inspección.

Haz commit en `audit/f1` con Conventional Commits. Sin push y sin integrar.
