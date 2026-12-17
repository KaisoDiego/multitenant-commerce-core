# Validación comercial del producto (investigación de escritorio)

**Fecha:** 2026-12-17. **Método:** búsqueda web de estadísticas, precios y competidores, con un subagente de investigación (Sonnet). Ni cifras propias ni entrevistas. **Límite principal:** no hay datos primarios de comercios; varias cifras vienen de proveedores y no tienen muestra publicada.

## Datos

| Dato | Fuente | Calidad |
| --- | --- | --- |
| Más de 1,2 millones de mipymes en Chile, 98,5 % de las empresas | Ministerio de Economía (cifra del resumen de búsqueda; el PDF no se pudo leer) | Oficial, no leída de primera mano |
| Entre las empresas con ventas: 74,9 % micro, 21,0 % pequeñas | [INE, RUE 2025](https://www.ine.gob.cl/docs/default-source/estadisticas-experimentales-rue/rue-demografia-de-empresas.html) | Oficial |
| El 63 % de las empresas chilenas usa WhatsApp como canal de ventas | HubSpot, citado por [ecosistemastartup](https://ecosistemastartup.com/whatsapp-api-63-empresas-chilenas-migran-de-chat-a-canal-de-ventas-en-2026/) | Proveedor, sin muestra |
| Solo el 23,1 % de las pymes tiene sitio web | Tiendanube, citado por [Emol, 2024](https://www.emol.com/noticias/Economia/2024/09/13/1142761/digitalizacion-de-las-pyme.html) | Proveedor, 2024 |
| Tiendanube: $7.999, $19.999 y $59.999 + IVA al mes, 0 % de comisión, con usos de IA incluidos | [Página oficial de precios](https://www.tiendanube.com/cl/planes-y-precios), consultada el 2026-12-17 | Oficial |
| Meta Business AI se conecta al catálogo de Tiendanube para responder y cerrar ventas en el chat | [Xataka México](https://www.xataka.com.mx/comercio-electronico/whatsapp-principal-medio-para-vender-mexico-meta-tiendanube-creen-que-ahora-la-ia-puede-hacer-trabajo) | Prensa; disponibilidad en Chile sin verificar |
| WhatsApp Business trae catálogo y carrito gratis | [Guía de Cliengo](https://guiawabusiness.cliengo.com/whatsapp-commerce) | Proveedor |
| Chatbots de WhatsApp en Chile: desde unos $30.000 hasta más de $500.000 al mes | Blog de Chattigo | Proveedor |
| Abandono mensual de clientes en SaaS para pymes: meta «buena» bajo 4 % | [Lenny's Newsletter](https://www.lennysnewsletter.com/p/monthly-churn-benchmarks) | Secundaria |

No se encontraron estudios cuantitativos de sobreventa o quiebre de stock en pymes de la región; la evidencia del dolor de inventario es anecdótica.

## Veredicto

[INFERENCE] El dolor de vender por WhatsApp existe, pero no está validado que alguien pague por esta solución:
- El catálogo web y el panel (fases 1 y 2) reproducen lo que la pyme ya consigue gratis o desde unos $8.000 al mes.
- El rigor transaccional (aislamiento, auditoría, integridad) da confianza, pero no es lo que el comercio compra.
- El único diferenciador plausible es el pedido por conversación en español chileno, conectado al inventario y sin que la IA confirme operaciones (Fase 3). Meta junto con Tiendanube atacan el mismo hueco con más distribución.
- Supuesto más riesgoso: que un comercio pague una suscripción mensual por esto en vez de usar WhatsApp Business gratis. Segundo: que el costo de la API de WhatsApp y del LLM por conversación deje margen.
- El plan no tiene precios, cliente ideal, facturación ni un paso de validación con usuarios.

## Decisión del usuario

Congelar la Fase 2 y preparar un corte vertical del bot (D-KIT-111, [plan](../roadmap/CORTE_VERTICAL_BOT_PLAN.md)), con validación en paralelo mediante entrevistas.
