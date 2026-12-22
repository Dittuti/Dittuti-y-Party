# Plan de trabajo · Dituti y Party Queen (IMT-CTO-0007)

Cliente: Comercializadora PAMT SAS (Dituti y Party Queen). Prestador: SICOMMER INT LLC · IA Master Tech.
Valor COP 3.900.000 (50 % anticipo INV-45, 50 % a la entrega). Plazo: 4 semanas desde el **Día de Inicio (por fijar)**,
que exige contrato firmado, anticipo y accesos iniciales. Las fechas se corren si faltan accesos o aprobaciones del cliente.

## Ya adelantado (antes del Día de Inicio, 14-dic-2026)
- Contrato, propuesta, brief y los dos manuales de marca leídos.
- Catálogo público de dittuti.com extraído: 78 productos y 227 variantes; 43 de Dituti (con los 11 que estaban sin marca) y 35 de Party Queen.
  CSV de importación de Shopify por tienda, en borrador.
- Repositorio privado `El-Master-IA/dituti-partyqueen` con: formulario contraentrega (tema + función), creación del pedido en
  Shopify y en Effi, sincronización de inventario y estados, esquema de base de datos y el panel base.
- Temas de las dos tiendas armados sobre Dawn y pagos de Mercado Pago → Effi sin gastar en Shopify ni Effi.
- Panel con los módulos contratados y salida a producción preparada: `docs/produccion.md` y `pnpm produccion:revisar` (17-dic-2026).
- Línea de diseño propuesta para cada tienda (paleta, tipografías, estructura del home y ficha).

## Fase 1 · Diseño y catálogo (semana 1 · D1–D5)
**Entregables**: línea base (ventas actuales ~6/mes y cómo se gestionan hoy pedidos y novedades); diseño de ambas tiendas
aprobado; banners con IA; estructura de colecciones; plantilla de producto y catálogo limpio con SKU de Effi.
**Necesita del cliente**: cuentas Shopify, logos en vector y licencias de fuentes, 
SKU de Effi y precios faltantes, fotos reales, persona que aprueba.
**Hito**: aprobación escrita de la línea de diseño (ronda 1 por tienda).

## Fase 2 · Construcción de las tiendas (semana 2 · D6–D10)
**Entregables**: Dawn + capa de marca en cada tienda, páginas legales, carga masiva del catálogo, colecciones y menús,
dominios conectados (sin publicar hasta aprobar), primera ronda de ajustes.
**Necesita**: dominios con DNS, políticas legales, tarifa de envío, cuenta de Supabase del cliente, API key de Effi.

## Fase 3 · Formulario e integración con Effi (semana 3 · D11–D15)
**Entregables**: formulario contraentrega en la ficha de producto; pedido → Shopify → Effi; estados de Effi → tienda;
inventario de Effi → tienda cada 5 min; pedidos con Mercado Pago → Effi; GTM, píxel de Meta y píxel de TikTok
(eventos de inicio de compra y compra con event_id para deduplicar).
**Necesita**: credenciales de Mercado Pago, acceso a GTM, Meta y TikTok, sucursal y bodega de Effi.

## Fase 4 · Panel, pruebas y capacitación (semana 4 · D16–D20)
**Entregables**: panel con datos reales de Effi (pedidos y su flujo, novedades con gestión, devoluciones, wallet, P&G),
usuarios y permisos, sección LucidBot lista para conectar; pruebas punta a punta; segunda ronda de ajustes; informe de
entrega; dos capacitaciones (tiendas y panel) con documentación breve.

## Criterios de aceptación (Anexo 1)
1. Dos tiendas publicadas en su dominio, con el diseño aprobado y las páginas legales del cliente.
2. Hasta 150 productos con variantes de color cargados (hoy 78).
3. Pedido de prueba contraentrega: llega a Effi con datos completos y un cambio de estado en Effi se ve en la tienda.
4. Pago de prueba con Mercado Pago (modo prueba) registrado en la tienda y en Effi.
5. Stock de Effi visible en la tienda; agotado deja de venderse.
6. GTM, Meta y TikTok verificados con las herramientas de cada plataforma.
7. Panel con datos reales de Effi y los usuarios designados (Andrés, Daniela, Bibiana).
8. Capacitación e informe de entrega. Revisión: 5 días hábiles; sin respuesta se entiende aceptado.

## Riesgos y cómo se manejan
- **Effi**: la creación de órdenes por API no está documentada en lo que tenemos; no hay webhook de stock (por eso
  sincronización cada 5 min, con un margen pequeño de sobreventa). Mitigación: validar con una orden de prueba anulable en
  la primera semana con API; pedido nunca se pierde (queda en Shopify y se reintenta).
- **Datos del catálogo**: sin SKU, sin stock, sin peso y 5 variantes sin precio. Mitigación: exportación de WooCommerce y
  SKU = código Effi antes de importar.
- **Fuentes**: The Seasons (en DEMO en los manuales), Zawya Pro y Bubblegum son comerciales. Sin licencia web se usan
  alternas gratuitas.
- **Dominio**: el contrato dice dituti.com y el sitio es dittuti.com. Confirmar antes de conectar.
- **Alojamiento**: el contrato estima USD 5/mes. Supabase gratis puede pausarse por inactividad y tiene límites; definir
  plan con el cliente.
- **Margen**: el valor es fijo por entregables; el alcance real (2 tiendas + integración + panel) es más que 20 horas.
  Cualquier pedido fuera del Anexo 1 se cotiza aparte (landing de papel Spirit, LucidBot, más de 150 productos).
- **Seguridad**: el cliente compartió contraseñas en una hoja en texto plano. Pedir rotarlas y accesos por usuario.

## Lo que espera el sí de Alexander
Crear o tocar las tiendas, importar el catálogo, publicar temas, conectar la API de Effi del cliente, registrar webhooks,
desplegar funciones o el panel, conectar dominios o pagos, y cualquier mensaje al cliente.
