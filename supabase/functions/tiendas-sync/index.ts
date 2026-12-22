// Sincronización programada entre Effi y las dos tiendas Shopify (pg_cron cada 5 min, con el token de Vault).
//   1. Inventario: GET api/articulo en Effi → inventorySetQuantities en Shopify, solo lo que cambió.
//      (Effi no tiene webhook de stock; por eso es programado.)
//   2. Estados: pedidos cuya guía cambió en effi_guias (las llena effi-sync / effi-webhook) → etiqueta effi:* en el pedido y
//      marcar pagado al entregar. Solo los que cambiaron desde la última vez.
//   3. Reintento: pedidos contraentrega en `effi_pendiente` y pagados en línea `recibido`/`effi_pendiente` → vuelve a crear la
//      orden en Effi con la misma llave de idempotencia (máx. 5 intentos; los fallos de configuración no gastan intentos).
// Cada paso es independiente: si uno falla, los otros corren igual y el error queda en la tienda (panel, Conexiones) y en los logs.
//
// POST /functions/v1/tiendas-sync                   → corrida en segundo plano, responde 202 (pg_net solo espera 5 s)
// POST /functions/v1/tiendas-sync?esperar=1         → misma corrida, espera y devuelve el resultado (pruebas)
// POST /functions/v1/tiendas-sync?accion=variables  → qué secretos tienen las funciones (solo sí/no, nunca el valor); no llama a nadie

import { EffiClient } from '@dpq/effi';
import { reintentarPendientes } from '@dpq/cod';
import {
  type ErrorInventario, type NodoInventario, type PedidoPorReflejar, type ShopifyAdmin, type StockEffi, INVENTORY_SET, aplicarInventario, disponiblesEnTienda,
  planInventario, reflejarEstados, stockEffiDeArticulos, variablesInventorySet,
} from '@dpq/shopify';
import { crearSupabase, depsReintento, shopifyDe } from '../_shared/dpq.ts';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const VERSION = Deno.env.get('SHOPIFY_API_VERSION') ?? '';
const base = crearSupabase(SUPABASE_URL, SERVICE_KEY);
const { sb, rpc } = base;

interface Tienda { marca: string; shop: string; cuenta_effi: string | null; location_id: string | null; effi_sucursal: number | null; effi_bodega: number | null }

async function inventario(t: Tienda, shopify: ShopifyAdmin, effi: EffiClient) {
  if (!t.location_id) return { omitido: 'sin location_id' };
  // Stock de la bodega de la tienda en Effi (GET api/articulo → lista_stock_bodegas).
  const stock: StockEffi[] = [];
  for await (const pag of effi.paginas('articulo', {})) {
    stock.push(...stockEffiDeArticulos(JSON.parse(pag.raw).data ?? [], { sucursal: t.effi_sucursal, bodega: t.effi_bodega }));
  }
  const variantes: { sku: string; inventory_item_id: string; effi_articulo: string | null }[] =
    await sb(`dpq_mapa_variantes?marca=eq.${t.marca}&inventory_item_id=not.is.null&select=sku,inventory_item_id,effi_articulo`);
  // Lo que Shopify tiene hoy en la ubicación.
  const actuales = new Map<string, number>();
  for (let i = 0; i < variantes.length; i += 100) {
    const ids = variantes.slice(i, i + 100).map((v) => v.inventory_item_id);
    const d = await shopify.graphql<{ nodes: NodoInventario[] }>(
      `query($ids:[ID!]!,$loc:ID!){ nodes(ids:$ids){ ... on InventoryItem { id inventoryLevel(locationId:$loc){ quantities(names:["available"]){ name quantity } } } } }`,
      { ids, loc: t.location_id });
    for (const [id, n] of disponiblesEnTienda(d.nodes)) actuales.set(id, n);
  }
  // Las borradas de Shopify, o que no se manejan en esta ubicación, se apartan: mandarlas haría que Shopify rechace el lote.
  const enTienda = variantes.filter((v) => actuales.has(v.inventory_item_id));
  const fuera = variantes.filter((v) => !actuales.has(v.inventory_item_id)).map((v) => v.sku);
  const plan = planInventario(stock, enTienda.map((v) => ({ articulo: v.effi_articulo, sku: v.sku, inventoryItemId: v.inventory_item_id, disponible: actuales.get(v.inventory_item_id)! })), t.location_id);
  // Llave de idempotencia nueva por envío (la API 2026-04+ la exige); los reintentos de red dentro de graphql() reusan las mismas variables.
  const r = await aplicarInventario(plan, async (lote) =>
    (await shopify.graphql<{ inventorySetQuantities: { userErrors: ErrorInventario[] } }>(INVENTORY_SET, variablesInventorySet(lote, crypto.randomUUID())))
      .inventorySetQuantities.userErrors);
  const problemas = [
    ...(fuera.length ? [`${fuera.length} sin inventario en la tienda (borrados o en otra ubicación): ${fuera.slice(0, 5).join(', ')}`] : []),
    ...(r.fallas.length ? [`${r.fallas.length} rechazados por Shopify: ${r.fallas.slice(0, 5).join('; ')}`] : []),
  ];
  return { cambios: r.aplicados, sinCruce: plan.sinCruce.length, obsoletos: r.obsoletos, ...(problemas.length ? { error: problemas.join('. ') } : {}) };
}

/** Cuántas variantes hay en Shopify: las que no cruzan con Effi no están en dpq_mapa_variantes y Conexiones debe avisarlo. */
async function catalogo(t: Tienda, shopify: ShopifyAdmin) {
  const d = await shopify.graphql<{ productVariantsCount: { count: number } }>('query{ productVariantsCount(limit:null){ count } }');
  const n = d.productVariantsCount.count;
  await sb(`dpq_tiendas?marca=eq.${t.marca}`, { method: 'PATCH', body: JSON.stringify({ variantes_shopify: n }) });
  return { variantes: n };
}

async function estados(t: Tienda, shopify: ShopifyAdmin) {
  const filas: PedidoPorReflejar[] = await rpc('dpq_pedidos_con_estado', { p_marca: t.marca });
  return reflejarEstados(filas, shopify,
    (f) => rpc('dpq_marcar_reflejado', { p_marca: t.marca, p_origen: f.origen, p_clave: f.clave, p_estado: f.estado_effi }),
    (f) => rpc('dpq_reflejo_fallido', { p_marca: t.marca, p_origen: f.origen, p_clave: f.clave }));
}

/** Deja en la tienda qué pasó en esta corrida: es lo que muestra el panel en Conexiones. */
const anotar = (marca: string, r: unknown) =>
  sb(`dpq_tiendas?marca=eq.${marca}`, { method: 'PATCH', body: JSON.stringify({ ultimo_sync_en: new Date().toISOString(), ultimo_sync: r }) })
    .catch((e) => console.error('tiendas-sync: no se pudo anotar la corrida', e));

const VARIABLES = [
  'SHOPIFY_API_VERSION', 'SHOPIFY_DITUTI_CLIENT_ID', 'SHOPIFY_DITUTI_CLIENT_SECRET', 'SHOPIFY_PARTYQUEEN_CLIENT_ID', 'SHOPIFY_PARTYQUEEN_CLIENT_SECRET',
  'COD_ALLOWED_ORIGINS', 'COD_IP_SALT',
];

async function correr() {
  const tiendas: Tienda[] = await sb('dpq_tiendas?activa=is.true&select=*');
  const claves: { slug: string; api_key: string }[] = await rpc('effi_get_api_keys');
  const resultado: Record<string, unknown> = {};
  for (const t of tiendas) {
    let shopify: ShopifyAdmin;
    try { shopify = shopifyDe(t.marca, t.shop, VERSION); }
    catch (e) { // faltan CLIENT_ID/CLIENT_SECRET
      resultado[t.marca] = { error: String(e instanceof Error ? e.message : e) };
      await anotar(t.marca, resultado[t.marca]);
      continue;
    }
    const apiKey = claves.find((c) => c.slug === t.cuenta_effi)?.api_key;
    const r: Record<string, unknown> = {};
    try { r.inventario = apiKey ? await inventario(t, shopify, new EffiClient({ apiKey, deadline: Date.now() + 60_000 })) : 'sin API key'; }
    catch (e) { r.inventario = { error: String(e) }; }
    try { r.catalogo = await catalogo(t, shopify); } catch (e) { r.catalogo = { error: String(e) }; }
    try { r.estados = await estados(t, shopify); } catch (e) { r.estados = { error: String(e) }; }
    try { r.reintento = await reintentarPendientes(t.marca, depsReintento(base, async () => shopify)); } catch (e) { r.reintento = { error: String(e) }; }
    resultado[t.marca] = r;
    await anotar(t.marca, r);
  }
  console.log(JSON.stringify(resultado));
  return resultado;
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (!(await rpc('effi_check_sync_token', { p_token: token }).catch(() => false))) return new Response('no', { status: 401 });
  const url = new URL(req.url);
  if (url.searchParams.get('accion') === 'variables') {
    return json(200, Object.fromEntries(VARIABLES.map((v) => [v, Boolean(Deno.env.get(v))])));
  }
  if (url.searchParams.get('esperar') === '1') return json(200, await correr());
  EdgeRuntime.waitUntil(correr().catch((e) => console.error('tiendas-sync', e)));
  return json(202, { ok: true });
});
