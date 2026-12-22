# Pendientes técnicos (se cierran con accesos del cliente)

1. **Cuerpo de `POST api/orden_v`**: contrastado con la referencia pública de Effi (`packages/cod/src/effi-orden.ts`). Falta probarlo
   con la API key del cliente en una orden anulable, y definir con contabilidad si el IVA se discrimina.
2. ~~**Cruce pedido ↔ guía**~~: hecho el 17-dic-2026 por orden → remisión → guía. Las órdenes remisionadas
   tarde se releen cada hora hasta 60 días. Falta verlo con datos reales.
3. ~~**Pedidos pagados con Mercado Pago → Effi**~~: hecho, función `shopify-webhook` (orders/paid) con reintento en `tiendas-sync`.
4. **Ciudades de Effi**: script listo (`pnpm integracion:ciudades`); se corre con la API key del cliente.
5. **Mapa de variantes**: script listo (`pnpm integracion:variantes --marca <marca> --cruce <archivo.json>`); se corre cuando el cliente confirme el
   cruce. Va por el id del artículo de Effi: 45 referencias se repiten entre colores y 81 artículos no tienen referencia.
6. ~~**Funciones con import map**~~: las ocho funciones contratadas empaquetan con edge-runtime 1.77.4 y responden en la pila local.
7. ~~**Panel**~~: hecho el 17-dic-2026 (pedidos por tienda, LucidBot, conexiones, permisos por módulos). LucidBot es un enlace por tienda
   hasta que el cliente entregue su cuenta y la documentación de su API.
8. **Cancelar en devolución**: `tiendas-sync` no cancela pedidos en Shopify por devolución hasta que el cliente lo apruebe.
9. ~~**Entorno**~~: hecho el 14-dic-2026 (`pnpm-lock.yaml`, tipos, pruebas y build del panel en el nodo `casa`).
10. **Temas**: capas de marca, contraentrega, analítica, mayoristas y legales en borrador; `pnpm temas` los arma y
    `pnpm temas:revisar` los revisa. Falta verlos en una tienda real.
11. **Límite por IP del formulario**: `cod-pedido` toma la primera dirección de `x-forwarded-for`, que quien ataca puede inventar. Frena
    descuidos, no un ataque. Comprobar en el proyecto real qué cabecera pone Supabase y usar esa; si hay abuso, sumar un captcha.
12. **Dos envíos simultáneos con la misma llave**: el registro se guarda después de crear el pedido, así que dos peticiones en el mismo
    instante podrían crear dos pedidos en Shopify. El botón se bloquea al primer clic. Cerrarlo del todo exige reservar la llave antes.
13. **Publicidad**: el gasto entra por archivos del administrador de anuncios. La conexión por API no está en el contrato.
14. **Releasit**: el código reconoce sus pedidos por la app, la etiqueta o la pasarela, pero falta ver uno real. Con el primer pedido de
    prueba confirmar esas huellas, que lleguen departamento y ciudad, y qué hace con las ofertas posteriores (¿mismo pedido u otro?).
    Los pedidos con anticipo no se envían solos: quedan «Por revisar».
