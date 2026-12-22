# Shopify: crear, probar y transferir las tiendas

Verificado con la documentación de Shopify el 14-dic-2026. Enlaces al final.

## Por qué tres tiendas
- **Dituti** y **Party Queen** se crean como *client transfer store*: ahí van el tema y el catálogo.
- En esas tiendas **no se pueden instalar apps personalizadas** ni hacer ventas reales mientras estén en nuestra organización.
- Por eso la app (contraentrega, inventario y estados) se prueba en una **dev store** aparte, que no se transfiere.

## 1. Crear las tiendas (Alexander)
**Hecho el 21-dic-2026** (pasos 1 a 3): Dittuti `dittuti-k218it0g.myshopify.com` y Party Qeen `party-qeen-kna6tybk.myshopify.com`,
las dos «Para transferir a clientes». Falta la tienda de pruebas `pamt-pruebas` (paso 4) y corregir nombre y zona horaria.

1. Entra a https://dev.shopify.com/dashboard › **Stores** › **Create store** › **Client transfer store**.
2. Crea `Dituti`: país Colombia. Verifica que la moneda quede en COP. No actives Shopify Plus.
3. Repite para `Party Queen`.
4. Crea una **Dev store** llamada `pamt-pruebas`.
5. Comparte las tres direcciones `.myshopify.com` (no son secretas).

No escribas los datos de PAMT en la información del negocio de las dos tiendas: si comparten tu entidad, cambiarías los tuyos.

## 2. App de pruebas (Alexander, en la misma organización)
1. Dev Dashboard › **Apps** › **Create app**: `PAMT Effi (pruebas)`.
2. Crea una versión con estos permisos: `read_products`, `read_orders`, `write_orders`, `write_customers`,
   `read_locations`, `read_inventory`, `write_inventory`.
3. Instálala en `pamt-pruebas`.
4. En **Settings** están el Client ID y el Client secret. El secret va directo a los secretos del proyecto, nunca al chat.

Los tokens duran 24 horas y el código los pide y renueva solo. No hay ningún token fijo que copiar.

## 3. Tema y catálogo
Con las direcciones y el sí de Alexander: se sube el tema sin publicar y se importan los CSV en borrador.

## 4. Transferir (al empezar la semana 3, no al final)
1. **Stores** › menú ⋯ de la tienda › **Transfer store** › correo del cliente. La invitación vence en 7 días.
2. El cliente acepta, elige y paga su plan. No hay prueba gratis ni promociones en una tienda transferida.
3. Nosotros conservamos acceso de colaborador.

## 5. App definitiva (en la organización del cliente)
El cliente crea la app en **su** Dev Dashboard con los mismos permisos y la instala en sus tiendas.
- Si la app fuera nuestra, Shopify exige desde el 20-nov-2026 una lista de IP fijas, y las funciones de Supabase no tienen IP fija.
- El canje de Client ID y secret solo funciona si la app y la tienda están en la misma organización.
- Si Dituti y Party Queen quedan en organizaciones distintas, hace falta una app por tienda. El código admite ambos casos.

## Fuentes
- https://shopify.dev/docs/apps/build/stores/client-transfer-stores
- https://shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant
- https://shopify.dev/docs/apps/build/dev-dashboard/ip-allowlist
