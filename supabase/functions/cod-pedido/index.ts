// Formulario contraentrega → pedido en Shopify → orden en Effi.
// URL pública: https://<proyecto>.supabase.co/functions/v1/cod-pedido  (la llama el bloque cod-form del tema).
// Se despliega SIN verificación de JWT (es público): supabase functions deploy cod-pedido --no-verify-jwt
// Defensas: CORS solo para los dominios de las tiendas, freno por IP, campo trampa, precios del servidor,
// llave de idempotencia y validación estricta (packages/cod). La lógica vive en packages/cod y tiene pruebas.

import { enviarOrdenAEffi, procesarPedidoCod, type DepsCod } from '@dpq/cod';
import { ORDER_CREATE, exigirSinErrores, variablesOrderCreate, type PedidoCod } from '@dpq/shopify';
import { crearSupabase, depsEnvioEffi, shopifyDe } from '../_shared/dpq.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ORIGENES = (Deno.env.get('COD_ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const VERSION = Deno.env.get('SHOPIFY_API_VERSION') ?? '';
const SAL_IP = Deno.env.get('COD_IP_SALT') ?? '';

const base = crearSupabase(SUPABASE_URL, SERVICE_KEY);
const { sb, rpc } = base;

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const hashIp = async (ip: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(SAL_IP + ip)));

function corsDe(origen: string | null) {
  const permitido = origen && ORIGENES.includes(origen) ? origen : '';
  return {
    'Access-Control-Allow-Origin': permitido,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
}

Deno.serve(async (req) => {
  const cors = corsDe(req.headers.get('origin'));
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response(null, { status: cors['Access-Control-Allow-Origin'] ? 204 : 403, headers: cors });
  if (req.method !== 'POST') return json(405, { ok: false });
  if (!cors['Access-Control-Allow-Origin']) return json(403, { ok: false });

  const texto = await req.text();
  if (texto.length > 20_000) return json(413, { ok: false });
  let entrada: Record<string, unknown>;
  try { entrada = JSON.parse(texto); } catch { return json(400, { ok: false, errores: { _: 'JSON inválido' } }); }

  // IP que pone el borde de Supabase. Comprobado en el proyecto real (21-dic-2026): un X-Forwarded-For inventado no llega a la función.
  const ip = req.headers.get('sb-forwarded-for')?.trim() || req.headers.get('cf-connecting-ip')?.trim()
    || req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'sin-ip';
  if (!(await rpc('cod_permitir', { p_ip_hash: await hashIp(ip) }))) return json(429, { ok: false, errores: { _: 'Demasiados intentos. Espera unos minutos.' } });

  const marca = String(entrada.marca ?? '');
  const [tienda] = (await sb(`dpq_tiendas?marca=eq.${encodeURIComponent(marca)}&activa=is.true&select=*`)) ?? [];
  if (!tienda) return json(400, { ok: false, errores: { marca: 'Tienda no disponible' } });
  const shopify = shopifyDe(marca, tienda.shop, VERSION);

  const deps: DepsCod = {
    async buscarPorLlave(llave) {
      const [r] = await sb(`cod_pedidos?llave=eq.${encodeURIComponent(llave)}&select=*`);
      return r ? { llave: r.llave, marca: r.marca, estado: r.estado, shopifyId: r.shopify_id, shopifyNombre: r.shopify_nombre } : null;
    },
    reservar: async (llave, marca) => Boolean(await rpc('cod_reservar', { p_llave: llave, p_marca: marca })),
    async guardar(r) {
      await sb('cod_pedidos?on_conflict=llave', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify({
          llave: r.llave, marca: r.marca, estado: r.estado, shopify_id: r.shopifyId ?? null, shopify_nombre: r.shopifyNombre ?? null,
          effi_respuesta: r.effiRespuesta ?? null, effi_orden_id: r.effiOrdenId ?? null, effi_sucursal: r.effiSucursal ?? null,
          intentos_effi: r.intentosEffi ?? 0, error: r.error ?? null, actualizado_en: new Date().toISOString(),
        }),
      });
    },
    async cotizar(ids) {
      const d = await shopify.graphql<{ nodes: ({ id: string; price: string; availableForSale: boolean; displayName: string } | null)[] }>(
        `query($ids:[ID!]!){ nodes(ids:$ids){ ... on ProductVariant { id price availableForSale displayName } } }`, { ids });
      return d.nodes.filter(Boolean).map((n) => ({ variantId: n!.id, precio: Math.round(Number(n!.price)), disponible: n!.availableForSale, titulo: n!.displayName }));
    },
    envio(_marca, _dep, _ciudad, subtotal) {
      const gratis = tienda.envio_gratis_desde != null && subtotal >= tienda.envio_gratis_desde;
      return { titulo: gratis ? 'Envío gratis · pago contraentrega' : 'Envío · pago contraentrega', valor: gratis ? 0 : tienda.envio_valor };
    },
    async crearPedidoShopify(p: PedidoCod) {
      const d = await shopify.graphql<{ orderCreate: { order: { id: string; name: string } | null; userErrors: { field: string[]; message: string }[] } }>(
        ORDER_CREATE, variablesOrderCreate(p));
      exigirSinErrores(d.orderCreate, 'orderCreate');
      return d.orderCreate.order!;
    },
    // La orden en Effi la arma y la envía packages/cod (un solo lugar para el cuerpo de orden_v). Si falla, el pedido de Shopify
    // queda `effi_pendiente` y lo retoma el reintento de tiendas-sync con la misma llave de idempotencia.
    crearOrdenEffi: (p, pedido) => enviarOrdenAEffi(tienda, p, pedido, depsEnvioEffi(base)),
  };

  try {
    const r = await procesarPedidoCod(entrada, deps);
    return json(r.status, r.cuerpo);
  } catch (err) {
    console.error('cod-pedido', err);
    return json(500, { ok: false, errores: { _: 'No pudimos registrar el pedido. Intenta de nuevo en un momento.' } });
  }
});
