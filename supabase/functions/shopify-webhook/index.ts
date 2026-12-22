// Webhooks `orders/paid` (Mercado Pago) y `orders/create` (contraentrega de Releasit) de Shopify → orden de venta en Effi.
// URL a registrar en cada app de Shopify (Dev Dashboard, versión de la app, webhooks):
//   https://<proyecto>.supabase.co/functions/v1/shopify-webhook      tópicos: orders/paid y orders/create
// Se despliega SIN verificación de JWT (Shopify no manda uno): supabase functions deploy shopify-webhook --no-verify-jwt
//
// Shopify firma cada entrega con el client secret de la app (X-Shopify-Hmac-Sha256): el secreto es el mismo
// SHOPIFY_<MARCA>_CLIENT_SECRET que sirve para pedir el token; no hay un secreto de webhook aparte.
// Responde 200 en milisegundos (Shopify da 5 s): verifica la firma, guarda el pedido y descarta repetidos
// (X-Shopify-Webhook-Id); lo demás (releer el pedido por API y crear la orden en Effi) corre después de responder.
// Si algo queda a medias, el reintento de tiendas-sync lo retoma. La lógica y las pruebas están en packages/cod/src/webhook-pagado.ts.
// ⚠️ Los pedidos contraentrega que tiendas-sync marca pagados al entregar también disparan este aviso: NO crean otra orden.

import { recibirWebhookPagado, type DepsWebhookPagado } from '@dpq/cod';
import { crearSupabase, depsPagado, secretoWebhook, shopifyDe } from '../_shared/dpq.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const VERSION = Deno.env.get('SHOPIFY_API_VERSION') ?? '';
const MAX_BYTES = 1_000_000;
const base = crearSupabase(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const { sb, rpc } = base;

const shops = new Map<string, string>(); // marca → dominio, por instancia
async function shopDe(marca: string): Promise<string> {
  if (!shops.has(marca)) {
    const [t] = await sb(`dpq_tiendas?marca=eq.${encodeURIComponent(marca)}&select=shop`);
    if (!t) throw new Error(`Tienda ${marca} sin configurar`);
    shops.set(marca, t.shop);
  }
  return shops.get(marca)!;
}

const deps: DepsWebhookPagado = {
  ...depsPagado(base, async (marca) => shopifyDe(marca, await shopDe(marca), VERSION)),
  async credenciales(shopDomain) {
    if (!/^[a-z0-9-]+\.myshopify\.com$/.test(shopDomain)) return null;
    const [t] = await sb(`dpq_tiendas?shop=eq.${encodeURIComponent(shopDomain)}&select=marca`);
    const secreto = t ? secretoWebhook(t.marca) : '';
    return t && secreto ? { marca: t.marca, secreto } : null;
  },
  registrarEntrega: async (webhookId, marca, topico) => Boolean(await rpc('dpq_webhook_nuevo', { p_id: webhookId, p_marca: marca, p_topico: topico })),
};

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { ok: false });
  const cuerpo = await req.text();
  if (cuerpo.length > MAX_BYTES) return json(413, { ok: false });
  const cabeceras: Record<string, string> = {};
  req.headers.forEach((v, k) => { cabeceras[k.toLowerCase()] = v; });
  try {
    const r = await recibirWebhookPagado({ cuerpo, cabeceras }, deps);
    if (r.procesar) {
      const trabajo = r.procesar().catch((e) => console.error('shopify-webhook: procesar', e instanceof Error ? e.message : e));
      if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(trabajo);
      else await trabajo;
    }
    return json(r.status, r.cuerpo);
  } catch (e) {
    console.error('shopify-webhook', e instanceof Error ? e.message : e);
    return json(500, { ok: false });
  }
});
