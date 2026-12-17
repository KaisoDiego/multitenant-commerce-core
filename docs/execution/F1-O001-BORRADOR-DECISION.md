# O-001: búsqueda de D125–D154 y decisión formal

**Estado:** decisión aprobada por el usuario el 14-12-2026 como D-KIT-060 (vía 2). Cierra O-001 solo administrativamente.
**Fecha:** 14-12-2026
**Base:** [diseño del bloque 9 §7](../architecture/F1-B9-DISENO-AUDITORIA.md), D-KIT-048, comprobación B9-09 de la [lista](F1-B9-LISTA-COMPROBACION.md).

## 1. El problema

[DOC] ENT-009 cita las decisiones D125–D154 en dos lugares, pero no enumera ninguna:

- línea 7: «Base documental: Entregables 0.1–0.8 y decisiones D125–D154»;
- §19, línea 1026: «Las decisiones D125–D154 complementan los entregables anteriores y quedan incorporadas a esta referencia».

El diseño §7 exige una de dos vías para cerrar O-001:

- recuperar el texto de esas decisiones;
- o una decisión formal del usuario con seis contenidos mínimos.

Mientras no se adopte una, O-001 bloquea `VERIFIED`.

## 2. Registro de la búsqueda

Todos los intentos fueron de solo lectura, el 14-12-2026.

| # | Dónde se buscó | Resultado |
|---|---|---|
| 1 | Repositorio completo, todas las ramas e historia (`git log --all -S "D125"`) | D125 solo aparece en ENT-009 líneas 7 y 1026 y en documentos de gobernanza que citan O-001. El primer commit que lo contiene es `44591e8`, la línea base documental. Ningún commit contuvo el texto de las decisiones. |
| 2 | Los nueve ENT (`grep` de D125 a D154 una por una) | Solo ENT-009 menciona el rango, y nunca una decisión concreta. |
| 3 | Estructura de ENT-009 (secciones 1 a 20) | No tiene sección de decisiones. §17 trata decisiones técnicas *pendientes* (stack), sin números D. §19 solo trae la frase citada. |
| 4 | Paquete original `Entregables-Saas.zip` (sha256 `31e35ba2…c6be`) y su carpeta extraída, en Descargas del usuario | Contiene solo `ENT-001.md` a `ENT-009.md`. Los nueve archivos son idénticos byte a byte (sha256) a las copias de `docs/architecture/source/`. No trae ningún anexo ni registro de decisiones. |
| 5 | Archivos `.md` en Descargas, Documentos y Escritorio del usuario (`grep -rl D125`) | Ninguno fuera del paquete. |

### Patrón de los otros entregables

[DOC] Cada uno de los entregables 0.1 a 0.8 enumera sus decisiones una por una:

| Entregable | Decisiones | Cómo las enumera |
|---|---|---|
| ENT-001 | D01–D05 | §2, tabla |
| ENT-002 | D06–D13 | §2, tabla |
| ENT-003 | D14–D21 | §2, tabla |
| ENT-004 | D22–D28 | §2, tabla |
| ENT-005 | D29–D40 | §2, tabla |
| ENT-006 | D41–D82 | «Decisión D41: …» en el texto |
| ENT-007 | D83–D106 | §16, tabla de 24 filas |
| ENT-008 | D107–D124 | §4.1–4.3, tablas; además «Decisiones incorporadas: D107–D124» |
| ENT-009 | D125–D154 (citadas) | **no las enumera** |

[INFERENCE] Siguiendo el patrón, D125–D154 serían las 30 decisiones tomadas en la conversación que produjo ENT-009. Esa conversación no está en el repositorio ni en el paquete. No se puede saber, sin su texto, si el cuerpo de ENT-009 refleja las 30 decisiones, solo algunas, o ninguna en forma literal.

### Vía que sigue abierta

[INFERENCE] La única fuente probable del texto es el historial de la conversación donde se elaboró ENT-009. Solo el usuario puede consultarla; el agente no tiene ni debe pedir acceso a ella.

- Si el texto aparece, se usa la vía 1 de §7: se registra la lista como fuente y se contrasta con lo construido en la Fase 1.
- Si no aparece, o el usuario prefiere no buscarlo, se usa la vía 2: la decisión formal de §4 de este documento.

## 3. Efecto en la Fase 1 (base para el punto 4 de la decisión)

- [DOC] La Fase 1 se construyó y se trazó contra el **cuerpo** de ENT-009, no contra decisiones D125–D154 sueltas. Por ejemplo, el [plan de la fase](../roadmap/PHASE_1_PLAN.md) cita ENT-009 §9, §12.1 y §13. La auditoría del bloque 9 verificó la Fase 1 contra ese cuerpo y contra ENT-001 a ENT-008.
- [DOC] ENT-009 §19 dice que esas decisiones «quedan incorporadas a esta referencia». [INFERENCE] Leída al pie de la letra, la frase indica que su efecto ya está en el cuerpo del documento. Esto es una lectura de la frase, no una comprobación.
- [DOC] Los documentos que la Fase 1 implementó son ENT-001 a ENT-008 (decisiones D01–D124), el cuerpo de ENT-009 y las decisiones D-KIT. Todos están disponibles completos.
- [INFERENCE] El riesgo concreto es que alguna de las D125–D154 fije una regla que no aparece en el cuerpo de ENT-009 o que lo matice: aislamiento, autorización, inventario, retención, etc. Si fuera así, la Fase 1 podría no cumplirla y nadie lo detectaría. No hay evidencia ni a favor ni en contra.
- [INFERENCE] Las áreas de la Fase 1 con más exposición son las que el cuerpo de ENT-009 trata en detalle y la Fase 1 ya implementó:
  - aislamiento (§3.3);
  - identidad y autorización (§3.2);
  - inventario y reservas (§5);
  - seguridad y auditoría (§12).

## 4. Borrador de decisión formal (vía 2 de §7)

> Texto aprobado por el usuario el 14-12-2026: confirmó el punto 3 tal como estaba propuesto y eligió el alcance del punto 6.

**D-KIT-060 — Tratamiento de las decisiones D125–D154 citadas por ENT-009 (O-001).**

1. **Texto no disponible.** El texto original de las decisiones D125 a D154 no está disponible:
   - no está en el repositorio;
   - no está en el paquete `Entregables-Saas.zip` (sha256 `31e35ba2cc73e05ac12e8fb4a32bdac7074f444e8024716ed01a10179a64c6be`);
   - no está en ningún otro documento entregado.
2. **Intentos de recuperación.** Se hicieron los cinco de [§2](#2-registro-de-la-búsqueda). Fallaron porque esas decisiones se tomaron en una conversación de elaboración y nunca se enumeraron en un entregable. El usuario intentó recuperarlas por su cuenta y no fue posible (14-12-2026).
3. **Tratamiento de la referencia de ENT-009.** La referencia «decisiones D125–D154» de ENT-009 se trata así:
   - el contenido normativo de esas decisiones es el que está escrito en el cuerpo de ENT-009 (§1 a §20);
   - ninguna regla no escrita en ENT-009 obliga al proyecto por pertenecer a ese rango;
   - el registro de fuentes y ENT-009 no se editan: la nota va en `SOURCE_REGISTER.md`, como se hizo con los estados impresos.
4. **Efecto en la Fase 1.** La Fase 1 se implementó y auditó contra ENT-001 a ENT-008 y el cuerpo de ENT-009, que siguen siendo la referencia. La decisión no cambia ningún requisito ni ningún resultado de la auditoría. No permite afirmar que la Fase 1 cumple el contenido de D125–D154, porque ese contenido no se conoce.
5. **Riesgo residual.** Puede que una o más de las D125–D154 fijen una regla ausente del cuerpo de ENT-009, o distinta de él. Si es así, las fases construidas podrían no cumplirla sin que nadie lo detecte. Las áreas con más exposición son:
   - aislamiento;
   - autorización;
   - inventario y reservas;
   - seguridad y auditoría.

   Se registra en el registro de riesgos residuales de la Fase 1 (B9-11). Si el texto aparece después, se contrasta con lo construido y cada diferencia se trata como hallazgo.
6. **Aceptación.** Acepta el riesgo el usuario, como responsable técnico y de producto, para las fases 1 a 5. Se revisa al cierre de cada fase y antes de producción.

**Cierre:** esta vía cierra O-001 solo **administrativamente**. La comprobación B9-09 pasa a `PASS` con esa salvedad en el informe final. El informe no puede decir que se verificó el contenido de D125–D154.

## 5. Resultado

El usuario no pudo recuperar el texto, así que se siguió la vía 2. La decisión está registrada como D-KIT-060 en el [registro de decisiones](../decisions/DECISION_LOG.md), y la nota en el [registro de fuentes](../architecture/SOURCE_REGISTER.md). El riesgo residual del punto 5 pasa al registro de riesgos residuales de la Fase 1 (B9-11).
