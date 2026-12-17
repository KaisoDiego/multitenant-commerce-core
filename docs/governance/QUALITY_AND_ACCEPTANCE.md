# Calidad, verificación y aceptación

## 1. Principio

Una fase se acepta solo con criterios demostrados y evidencia reproducible. Compilar no equivale a aceptar. Código generado no equivale a código verificado.

## 2. Bloqueos de lanzamiento

Defectos críticos/altos y riesgos críticos de aislamiento, seguridad, integridad comercial o pérdida de datos bloquean lanzamiento. Los riesgos residuales solo pueden aceptarse por responsables técnicos y de producto con justificación, mitigación y seguimiento documentados.

## 3. Pruebas obligatorias por naturaleza

- Unitarias: reglas de dominio, transiciones, cálculos y políticas.
- Integración: DB, constraints, RLS, transacciones, repositorios y adaptadores.
- Seguridad: dos tenants, IDs manipulados, referencias cruzadas, roles, revocación, contexto ausente/incorrecto y rol real de aplicación.
- Concurrencia/idempotencia: doble confirmación, stock simultáneo, webhooks duplicados, workers reiniciados y resultados inciertos.
- E2E: flujos de catálogo, panel, conversación y pedido.
- Conversacional: dataset reproducible de español chileno; evaluar ambigüedad y falsas confirmaciones. Objetivo inicial propuesto de 200–300 mensajes y cero falsas confirmaciones observadas en el conjunto crítico, sin presentarlo como garantía universal.
- Operación: backup, restauración real verificada, recuperación, observabilidad y alertas.
- UX: responsive, teclado, estados vacíos/error/carga y accesibilidad con objetivo WCAG 2.2 AA.

### 3.1 Qué pruebas ejecutar en cada momento

Regla del usuario (D-KIT-034), con el cambio de D-KIT-083 en el cierre de fase y los niveles y presupuestos de D-KIT-087. La investigación y los datos que la sostienen están en [TESTING_PROTOCOLO.md](../execution/TESTING_PROTOCOLO.md).

| Nivel | Momento | Qué se ejecuta | Presupuesto |
|---|---|---|---|
| N0 | Cada cambio | `pnpm test:quick`: las pruebas afectadas por el cambio, con intensidad reducida | ≤ 2 min |
| N1 | Antes de cada commit de código | `pnpm check` | ≤ 1 min |
| N2 | Cierre de bloque, o PR de alto impacto | Una pasada de `test:db` con intensidad reducida (`pnpm test:db:block`); tres a intensidad completa si el bloque cambia concurrencia, bloqueos, RLS o transacciones. `pnpm check` en una copia limpia en Linux. Defectos intencionales del código cambiado (§3.2) | ≤ 15 min, sin contar las tres pasadas |
| N3 | Cierre de fase, antes de la auditoría independiente y antes de producción | `pnpm check` en Windows y en Linux, dos pasadas de `pnpm test:db` y `pnpm defects` completo, cuya corrida base ejecuta todo `test:db` y es la tercera pasada (D-KIT-083); los casos, con `--workers=3` (D-KIT-100, D-KIT-102). Todo a intensidad completa. `pnpm test:audit`, regresión fija de la auditoría de Fase 1 (D-KIT-096) | ≤ 45 min |

- **Intensidad:**
  - completa por defecto: `pnpm test:db` y `pnpm defects` sin variables;
  - la reducida es explícita: una muestra fija de las pruebas de carga.

  Olvidar una variable ejecuta más, nunca menos.
- **Presupuestos:** superarlos obliga a revisar en el cierre siguiente qué creció y por qué (§3.4). No autoriza a quitar pruebas sin la decisión del usuario.
- **Defectos intencionales, solo en código crítico:** aislamiento entre comercios y RLS, permisos, autenticación y sesiones, auditoría, soporte, inventario, reservas, pedidos, pagos y transacciones. En pantallas, textos y funciones simples bastan las pruebas normales.
- **El ejecutor de defectos se detiene en el primer fallo de cada defecto.** Si hay que repetir, ejecuta solo los defectos afectados, no la tanda entera.
- **Las pruebas largas corren en segundo plano.** Mientras tanto se avanza en trabajo que no interfiera, como documentación o diseño ya autorizado. Si es seguro, se usa una copia aislada del repositorio para no bloquear el código.
- **Un fallo se investiga siempre:** no se repite hasta que pase ni se omite (D-KIT-057). La evidencia indica qué se ejecutó, qué se omitió y por qué, y el fallo se anota en el registro de inestables (§3.5).
- **Esta regla no reduce los criterios de aceptación ni los controles de seguridad aprobados.** Si el mandato de un bloque exige más, prevalece el mandato.

### 3.2 Cuándo crear una prueba y de qué tipo (D-KIT-087)

1. **Corrección de un fallo:** primero una prueba que lo reproduzca y falle; después el arreglo.
2. **Código crítico** (lista de §3.1):
   - prueba con PostgreSQL real del comportamiento visible para cada rol;
   - **y un caso de defecto** en `defects/cases/` cuya prueba esperada sea esa. Una prueba crítica sin caso que la haga fallar no está demostrada;
   - al cierre de bloque (N2) se ejecutan los casos nuevos y los de las funciones o archivos cambiados, con `pnpm defects --changed=<ref>` (`<ref>`: el commit de `main` del que parte el bloque). Como mínimo, uno por regla nueva o cambiada; más de tres por función necesitan una razón escrita;
   - los casos duplicados o equivalentes se clasifican como tales y no se ejecutan.
3. **Concurrencia:** orden fijado (`ordered`, `waitUntil`) antes que repeticiones al azar. Las pruebas aleatorias, con semilla fija y con intensidad graduada.
4. **Lógica pura en TypeScript** (cálculos, validaciones, máquinas de estado): pruebas unitarias sin base, dentro de `pnpm check`.
5. **Contratos entre piezas** (rutas, esquemas, OpenAPI): una prueba por contrato, no una por combinación.
6. **Interfaz:** pocas pruebas de extremo a extremo, solo de los flujos que venden o cobran.
7. **No se escribe una prueba** para:
   - un detalle de implementación;
   - algo que ya garantiza el tipo o el esquema;
   - repetir otra con otros datos sin una clase de riesgo nueva.

### 3.3 Cómo escribirla (D-KIT-087)

- **Nombre:** identificador o requisito, y después el comportamiento esperado.
- **Determinista:**
  - sin pausas fijas: esperar una condición con límite (`expect.poll`, `newDeadlocks`);
  - medir con reloj monótono;
  - ningún estado compartido entre pruebas sin aislarlo.
- **Contenedor:** el compartido por defecto. Uno propio solo si hay un efecto global del servidor que lo justifique (D-KIT-069, D-KIT-070).
- **Coste:** una prueba de más de 2 s lleva un comentario con el motivo. Si es de carga, usa la intensidad graduada.
- **Agentes:**
  - nunca cambiar una prueba para que pase sin explicar por qué la prueba estaba mal;
  - toda prueba crítica nueva se ve fallar al menos una vez, en rojo antes del cambio o con su caso de defecto, y la evidencia lo registra.

### 3.4 Evaluación (D-KIT-087)

- **En la revisión de cada PR:** cada prueba nueva tiene requisito, nivel y, si es crítica, caso de defecto. Las que no, se justifican o se quitan.
- **En cada cierre de bloque:** la evidencia compara con el cierre anterior:
  - tiempo por nivel frente a su presupuesto;
  - las diez pruebas más lentas;
  - inestables nuevas;
  - casos no detectados.
- **En cada cierre de fase:** depuración de lo añadido en la fase con el método de [TESTING_PROTOCOLO.md](../execution/TESTING_PROTOCOLO.md) §5. Retirar o debilitar pruebas de seguridad o integridad necesita la aprobación del usuario.

### 3.5 Análisis de fallos e inestabilidad (D-KIT-087)

- **Clasificación:** cada fallo investigado se clasifica como del producto, de la prueba o del entorno.
- **Registro:** se anota en el [registro de inestables](../evidence/REGISTRO_INESTABLES.md) con fecha, prueba, causa, clasificación y arreglo o decisión.
- **Reincidencia:** una prueba que aparece dos veces se corrige, o se baja su intensidad con aprobación, antes de seguir.

## 4. Objetivos iniciales de carga (no resultados)

Perfil de referencia: 20 comercios, 30 administradores concurrentes, 100 sesiones públicas, 10 mensajes/min sostenidos y pico 30 mensajes/min durante 5 minutos.

Objetivos P95: consultas API ≤500 ms; escrituras ≤800 ms; catálogo/carrito/confirmación ≤1000 ms; acuse webhook ≤2000 ms; procesamiento async ≤30 s; respuesta conversacional ≤10 s. Disponibilidad 99.5% mensual (no SLA), RPO ≤24 h, RTO ≤8 h, backup al menos diario y restauración verificada. Medir y reportar; no declarar cumplimiento sin ejecución representativa.

## 5. Gates

1. Cierre de módulo: criterios y pruebas del módulo.
2. Cierre funcional de fase: integración de entregables y regresión.
3. Calidad/seguridad: auditoría independiente, riesgos y defectos.
4. Lanzamiento: autorización explícita del usuario, controles operativos y restauración verificada. Ninguna fase autoriza por sí sola un despliegue.

## 6. Definición de terminado por tarea

- Implementación revisada.
- Pruebas pertinentes ejecutadas y registradas.
- No hay fallos críticos conocidos sin resolver.
- Documentación/trazabilidad actualizada.
- Diff inspeccionado.
- Evidencia guardada en `docs/evidence/` o enlazada desde el worklog.
