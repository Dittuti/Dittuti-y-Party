// Cliente de Shopify de una tienda para los scripts, con las credenciales del .env.
import { ShopifyAdmin, crearProveedorToken } from '../../packages/shopify/src/index.ts';

export const MARCAS = ['dituti', 'partyqueen'];

export function exigirMarca(marca) {
  if (!MARCAS.includes(marca)) throw new Error('Indica --marca dituti o --marca partyqueen');
  return marca;
}

export const variablesShopify = (marca) => ['SHOPIFY_API_VERSION', `SHOPIFY_${marca.toUpperCase()}_CLIENT_ID`, `SHOPIFY_${marca.toUpperCase()}_CLIENT_SECRET`];

export function shopifyDeMarca(marca, shop) {
  const M = marca.toUpperCase();
  return new ShopifyAdmin({
    tienda: shop,
    version: process.env.SHOPIFY_API_VERSION,
    token: crearProveedorToken({ tienda: shop, clientId: process.env[`SHOPIFY_${M}_CLIENT_ID`], clientSecret: process.env[`SHOPIFY_${M}_CLIENT_SECRET`] }),
  });
}

/** Todas las variantes de la tienda, tengan o no SKU. */
export async function variantesDeShopify(shopify) {
  const variantes = [];
  for (let despues = null; ;) {
    const d = await shopify.graphql(
      `query($after:String){ productVariants(first:250, after:$after){ pageInfo{ hasNextPage endCursor } nodes{ id sku title inventoryItem{ id } product{ title handle } } } }`,
      { after: despues },
    );
    for (const n of d.productVariants.nodes) {
      variantes.push({ variantId: n.id, inventoryItemId: n.inventoryItem?.id ?? null, sku: n.sku ?? null, titulo: `${n.product?.title ?? ''} — ${n.title ?? ''}`.trim(), handle: n.product?.handle ?? null, opcion: n.title ?? null });
    }
    if (!d.productVariants.pageInfo.hasNextPage) return variantes;
    despues = d.productVariants.pageInfo.endCursor;
  }
}

export const urlWebhook = () => `${process.env.SUPABASE_URL.replace(/\/+$/, '')}/functions/v1/shopify-webhook`;

/** Avisos que necesita la tienda: pagados en línea y pedidos nuevos (contraentrega de Releasit). */
export const TOPICOS_PEDIDOS = ['ORDERS_PAID', 'ORDERS_CREATE'];

export async function avisosDePedidos(shopify) {
  const d = await shopify.graphql('query($t:[WebhookSubscriptionTopic!]){ webhookSubscriptions(first:50, topics:$t){ nodes{ id topic uri } } }', { t: TOPICOS_PEDIDOS });
  return d.webhookSubscriptions.nodes;
}
