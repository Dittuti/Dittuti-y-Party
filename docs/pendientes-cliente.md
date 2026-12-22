# Lo que falta del cliente (Comercializadora PAMT SAS)

Estado al 14 de diciembre de 2026. El plazo de 4 semanas corre desde el **Día de Inicio**, que exige
(a) contrato firmado, (b) anticipo pagado y (c) los accesos iniciales del Anexo 2.

## Antes del Día de Inicio
| # | Qué | Para qué | Estado |
|---|---|---|---|
| 1 | Copia del contrato v3 firmado por ambas partes | Día de Inicio | Firmado según Alexander; falta guardar la copia firmada en Drive |
| 2 | Confirmar el anticipo de COP 1.950.000 (factura INV-45) acreditado | Día de Inicio | El contrato dice "ya pagado": verificar en Stripe/Mercury |
| 3 | Dos cuentas de Shopify a nombre del cliente, con plan, y acceso de colaborador para IA Master Tech | Construir las tiendas | Vacío en la hoja |
| 4 | Exportación CSV de productos de WooCommerce (incluye SKU, stock, peso) o confirmar uso del acceso WordPress | Catálogo completo | El catálogo público ya está extraído; faltan SKU, stock y peso |
| 5 | Logos en vector (SVG/AI), patrones de marca y licencia web de las fuentes The Seasons, Zawya Pro y Bubblegum | Diseño | Manuales recibidos; los manuales usan la versión DEMO de The Seasons |
| 6 | Fecha del Día de Inicio acordada con el cliente | Cronograma | Por fijar |
| 7 | Persona que aprueba diseño y entregas (y respuesta en ≤ 2 días hábiles) | Control | Por confirmar (¿Daniela?) |

## Semana 1
| # | Qué | Detalle |
|---|---|---|
| 8 | Decidir 11 productos sin marca clara | 7 de Mascotas (comederos, carrusel), Papel Spirit, Desodorante íntimo, Baby Yoda, Cera gel Indian Red. ¿Dituti, Party Queen o no se migran? |
| 9 | Confirmar qué artículo de Effi es cada variante | El inventario se cruza por el código del artículo en Effi; no hace falta cambiar los SKU de la tienda |
| 10 | Confirmar precios (se puso el de las demás del mismo producto) | Maleta de maquillaje L LED (Negro), Iluminador multiusos (05 Butterscotch), Iluminador líquido (06 Sole y 02 Rosy Glow), Lápiz labios (9) |
| 11 | Fotos reales de producto donde existan; peso por producto | Fichas y cálculo de envío |
| 12 | Políticas: privacidad (Ley 1581), términos, cambios y devoluciones | Páginas legales y formulario |
| 13 | Tarifa de envío contraentrega (valor fijo, gratis desde, o por ciudad) | Formulario |

## Semana 2
| # | Qué | Detalle |
|---|---|---|
| 14 | Dominio de Dituti y dominio propio de Party Queen, con acceso al DNS | El contrato dice dituti.com; el sitio actual es **dittuti.com** (doble t). Confirmar cuál |
| 15 | API key de Effi con permisos de integración (pedidos, guías, novedades, wallet, artículos con stock: funciones 155 y 156) | Formulario, inventario y panel |
| 16 | Sucursal y bodega de Effi que despachan cada marca; transportadoras | Orden en Effi e inventario |
| 17 | Mercado Pago: credenciales de integración | Pasarela en Shopify |
| 18 | Cuenta de alojamiento y base de datos a nombre del cliente con medio de pago (Supabase sugerido) | Formulario, sincronización y panel |

## Semana 3
| # | Qué | Detalle |
|---|---|---|
| 19 | Google Tag Manager (crear desde cero, con acceso a la cuenta de Google del cliente) | Analítica |
| 20 | Acceso al Business Manager de Meta y a TikTok Ads (o IDs de píxel) | Píxeles |
| 21 | Usuarios del panel | Ya en la hoja: Andrés Acosta (total), Daniela Zapata (total), Bibiana Ríos (información comercial) |

## Seguridad
La hoja compartida trae contraseñas de WordPress y de Effi en texto plano. Sugerencia para el cliente: cambiarlas,
compartir accesos por usuario propio (no la cuenta del gerente) y dejar de guardarlas en la hoja (cláusula 10.3 c).
