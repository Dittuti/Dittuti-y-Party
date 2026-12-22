# Salir a producción

Guía en orden. **Nada de esto se ha ejecutado en cuentas del cliente**: cada paso que toca Shopify, Effi, Supabase o el dominio
espera el sí de Alexander.

En cualquier momento, `pnpm produccion:revisar` dice qué está listo (🟢), qué hay que mirar (🟡) y qué falta (🔴). Solo lee.

## 0. Antes de empezar
- [ ] Día de Inicio confirmado y accesos del cliente (`docs/pendientes-cliente.md`).
- [ ] Contraseñas de la hoja compartida cambiadas por el cliente.
- [ ] Rama `main` al día y `pnpm check` en verde.
- [ ] `.env` creado desde `.env.example` en el equipo que corre los scripts. No se sube a git ni se pega en un chat.
- [ ] A medida que exista cada cuenta, conectarla para Claude según `docs/arnes.md` y revisar con `/conexiones`.

## 1. Supabase
1. Crear el proyecto en la cuenta del cliente. El plan gratuito se pausa si nadie lo usa; para una tienda que vende, plan de pago.
2. Aplicar las migraciones de `supabase/migrations` con el CLI: enlazar el proyecto, simular (`--dry-run`) y aplicar.
   Comandos en https://supabase.com/docs/guides/deployment/database-migrations. **No incluir los seeds**: `supabase/seed/` son datos
   de demostración.
3. **Authentication › URL Configuration**: Site URL = dirección del panel, y en Redirect URLs `https://<panel>/nueva-clave`.

Las tareas programadas no llaman a nadie hasta el paso 5, cuando se guarda la dirección del proyecto.

## 2. Secretos y funciones
1. Guardar los secretos de las funciones (Edge Functions › Secrets): `SHOPIFY_API_VERSION`, `SHOPIFY_DITUTI_CLIENT_ID`,
   `SHOPIFY_DITUTI_CLIENT_SECRET`, `SHOPIFY_PARTYQUEEN_CLIENT_ID`, `SHOPIFY_PARTYQUEEN_CLIENT_SECRET`, `COD_ALLOWED_ORIGINS`, `COD_IP_SALT`.
   `COD_ALLOWED_ORIGINS` lleva los dos dominios con `https://` y, mientras se prueba, también los `.myshopify.com`.
2. Publicar todas las funciones con el CLI desde la raíz del repo. `supabase/config.toml` ya deja fuera las que no están en el contrato y
   fija que se autentican solas. Comandos en https://supabase.com/docs/guides/functions/deploy.

Los pasos 1.2 y 2.2 los corre Alexander con el CLI, o Claude con `dpq-supabase` cuando Alexander lo pida: en el servidor el CLI está
bloqueado para Claude.

## 3. Effi
1. SQL Editor › `supabase/scripts/conectar-cuenta-effi.sql` con la API key. Debe poder **crear** órdenes de venta, no solo consultar.
2. `pnpm integracion:ids --cuenta PAMT_CO` lista sucursales, bodegas, centros de costos, formas de pago y el artículo de flete.
   El cliente (tercero) de las órdenes se elige en Effi y se copia su código.
3. En Effi, registrar un webhook por evento (los eventos están en `docs/referencia/effi-api.md`) con la dirección
   `https://<REF>.supabase.co/functions/v1/effi-webhook?cuenta=PAMT_CO`, y guardar su secreto con `effi_set_webhook_secreto`.

## 4. Shopify
**Hecho el 21-dic-2026:** catálogo activo en la tienda en línea con inventario 0 (43 en Dituti y 35 en Party Queen) y tema subido sin publicar en las dos tiendas. Los SKU
provisionales se pueden quedar: el inventario cruza por el código del artículo en Effi. Las 5 variantes sin precio en la web llevan el de las demás de su producto: el cliente debe confirmarlo.

`docs/shopify-paso-a-paso.md` explica cuentas, app y permisos. Con la app instalada en cada tienda:
1. Importar el catálogo de `catalogo/` con el precio de cada variante.
2. Subir el tema sin publicar. En **Configuración del tema › Contraentrega** se deja **vacía** la dirección (el contraentrega lo toma
   Releasit) y se llenan marca y WhatsApp. **Analítica** queda en «Desactivada».
3. Activar Mercado Pago en modo prueba.
4. Instalar en cada tienda, con las cuentas publicitarias **del cliente** y un píxel por tienda: Facebook & Instagram
   (`apps.shopify.com/facebook`), TikTok (`/tiktok`), Google & YouTube (`/google`) y Releasit (`/releasit-cod-order-form`). Lo hace una
   persona: Shopify no deja instalarlas por API.
5. Releasit: en español, con nombre, apellido, celular, departamento, ciudad y dirección obligatorios; activarlo en el tema de la tienda.
   En **Settings & Integrations › Pixels** van los mismos píxeles, porque el contraentrega no pasa por el checkout. Plan gratis: 60 pedidos al mes.

## 5. Configurar tiendas
1. SQL Editor › `supabase/scripts/configurar-tiendas.sql` con los dominios `.myshopify.com`, los ids del paso 3 y la tarifa de envío.
   Las tiendas quedan apagadas. Si falta la ubicación de inventario, `pnpm produccion:revisar` muestra las que hay; se repite el script.
2. Cargar los cruces. Cada comando simula; se revisa el reporte y se repite con `--aplicar`:
   ```bash
   pnpm integracion:ciudades
   pnpm integracion:variantes --marca dituti --cruce <archivo.json>      # el cruce que confirmó el cliente
   pnpm integracion:variantes --marca partyqueen --cruce <archivo.json>
   pnpm produccion:webhook --marca dituti
   pnpm produccion:webhook --marca partyqueen
   ```

## 6. Panel
1. Publicar `apps/panel` (Node 22 o superior) con `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` y `NEXT_PUBLIC_CUENTA_EFFI`.
   Las tres se leen al compilar: si cambian, se publica de nuevo.
2. **Alexander se registra primero**: la primera persona queda como dueño. Después se comparte el link de registro.
3. En Usuarios, aprobar a Andrés Acosta y Daniela Zapata con acceso total, y a Bibiana Ríos con Pedidos y Datos.

## 7. Encender y probar, una tienda a la vez
Antes de encender: el inventario de Effi **reemplaza** el de Shopify en los productos cruzados. Confirmar que el stock de Effi es el real.

```sql
update public.dpq_tiendas set activa = true where marca = 'dituti';
```

| Prueba | Debe pasar |
|---|---|
| Pedido contraentrega desde el celular (Releasit) | Aparece en Shopify y, entre 10 y 15 minutos después, en Effi con productos, total y datos de quien compra, y en el panel (Pedidos) |
| Aceptar una oferta después de confirmar | Una sola orden en Effi, con el producto extra. Si Releasit crea otro pedido, salen dos: revisar |
| Compra contraentrega y compra en línea | Cada una cuenta UNA vez en Meta, TikTok y Google |
| Repetir el clic de confirmar | Un solo pedido en Shopify y una sola orden en Effi |
| Pago de prueba con Mercado Pago | Shopify no avisa a Effi los pedidos marcados como prueba: hacer un pago real pequeño y devolverlo. Una sola orden en Effi |
| Pasar la orden a remisión y guía en Effi | El pedido muestra la guía en el panel y la etiqueta `effi:*` en Shopify |
| Cambiar el stock de un artículo en Effi | Cambia en Shopify en unos 5 minutos; en 0 no se puede comprar |
| Entrar al panel como Bibiana | Solo ve Pedidos y Datos (y el glosario) |

Anular en Effi y cancelar en Shopify lo que se creó de prueba. Con la primera orden, contabilidad confirma si el IVA va discriminado.

## 8. Abrir al público
Conectar el dominio, quitar la contraseña de la tienda, pasar Mercado Pago a producción, publicar el tema y quitar los `.myshopify.com` de
`COD_ALLOWED_ORIGINS`. `pnpm produccion:revisar` queda sin rojos. Los primeros días, mirar a diario **Conexiones** y los pedidos «Por revisar».

## Si algo sale mal
| Qué | Cómo |
|---|---|
| Parar contraentrega, inventario y estados de una tienda | `update public.dpq_tiendas set activa = false where marca = '…';` |
| Quitar el botón de contraentrega | Apagar Releasit en el editor del tema (App embeds) |
| Cambiar un pedido de Releasit ya enviado a Effi | Shopify no deja editarlo: se duplica y se cancela el original. Anular a mano la orden original en Effi |
| Parar también los pedidos pagados en línea hacia Effi | Apagar la tienda **no** los detiene: hay que quitar los avisos `orders/paid` y `orders/create` en Shopify |
| Parar toda llamada programada | `delete from vault.secrets where name = 'effi_functions_url';` Para volver, repetir el paso 5.1 |
| Volver a una versión anterior | Panel: la publicación anterior en el alojamiento. Tema: publicar el anterior. Funciones: publicar desde el commit anterior |
| Un pedido no llegó a Effi | Está en Pedidos › Por revisar con el motivo. Se reintenta solo; los fallos de Effi gastan hasta 5 intentos |

Las migraciones no se devuelven: se corrige con una nueva.
