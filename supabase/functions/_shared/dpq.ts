// Pegamento de Supabase para las funciones de las tiendas (cod-pedido, shopify-webhook, tiendas-sync).
// La lógica de negocio vive en packages/* (con pruebas); aquí solo se conectan la base (PostgREST), Shopify y Effi.
// Se importa con ruta relativa y usa el import map de la función que lo importe (`@dpq/*`).

import {
  ordenDesdeGraphql, ORDEN_PARA_EFFI, type DepsEnvioEffi, type DepsPagado, type DepsReintento, type DepsWebhookPagado, type FilaTiendaEffi, type RegistroPagado,
} from '@dpq/cod';
import { EffiClient } from '@dpq/effi';
import { ShopifyAdmin, crearProveedorToken } from '@dpq/shopify';

export type Sb = (path: string, init?: RequestInit) => Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Rpc = (fn: string, args?: Record<string, unknown>) => Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function crearSupabase(url: string, serviceKey: string): { sb: Sb; rpc: Rpc } {
  const cab = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };
  const sb: Sb = async (path, init = {}) => {
    const res = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...cab, ...(init.headers ?? {}) } });
    const text = await res.text();
    if (!res.ok) throw new Error(`supabase ${path.split('?')[0]} HTTP ${res.status}: ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };
  const rpc: Rpc = (fn, args = {}) => sb(`rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });
  return { sb, rpc };
}

/**
 * Cliente de la Admin API de una tienda con token por client credentials.
 * Variables: SHOPIFY_<MARCA>_CLIENT_ID y SHOPIFY_<MARCA>_CLIENT_SECRET (secretos de la función, nunca en el repo).
 * El token se pide al primer uso de cada instancia de la función y se renueva solo.
 */
const clientes = new Map<string, ShopifyAdmin>();
export function shopifyDe(marca: string, shop: string, version: string): ShopifyAdmin {
  // Un cliente por tienda y por instancia de la función: así el token (24 h) se reutiliza en vez de pedirse en cada llamada.
  const clave = `${marca}|${shop}|${version}`;
  let c = clientes.get(clave);
  if (!c) {
    const m = marca.toUpperCase();
    const token = crearProveedorToken({
      tienda: shop,
      clientId: Deno.env.get(`SHOPIFY_${m}_CLIENT_ID`) ?? '',
      clientSecret: Deno.env.get(`SHOPIFY_${m}_CLIENT_SECRET`) ?? '',
    });
    c = new ShopifyAdmin({ tienda: shop, token, version });
    clientes.set(clave, c);
  }
  return c;
}

/** Secreto con el que Shopify firma los webhooks de la app de una tienda: es el client secret de esa misma app. */
export const secretoWebhook = (marca: string) => Deno.env.get(`SHOPIFY_${marca.toUpperCase()}_CLIENT_SECRET`) ?? '';

export function depsEnvioEffi({ sb, rpc }: { sb: Sb; rpc: Rpc }): DepsEnvioEffi {
  let claves: Promise<{ slug: string; api_key: string }[]> | null = null;
  return {
    async apiKey(cuenta) {
      claves ??= rpc('effi_get_api_keys');
      return (await claves).find((c) => c.slug === cuenta)?.api_key ?? null;
    },
    async articulos(marca, variantIds) {
      if (!variantIds.length) return [];
      const lista = encodeURIComponent(variantIds.map((v) => `"${v}"`).join(','));
      return await sb(`dpq_mapa_variantes?marca=eq.${encodeURIComponent(marca)}&variant_id=in.(${lista})&select=variant_id,effi_articulo`);
    },
    async ciudad(departamento, ciudadNormalizada) {
      const [f] = await sb(
        `dpq_ciudades_effi?departamento_codigo=eq.${encodeURIComponent(departamento)}&ciudad_normalizada=eq.${encodeURIComponent(ciudadNormalizada)}&select=id_provincia,id_ciudad`,
      );
      return f ?? null;
    },
    postOrden: (apiKey, cuerpo) => {
      const baseUrl = Deno.env.get('EFFI_API_BASE');
      return new EffiClient(baseUrl ? { apiKey, baseUrl } : { apiKey }).post('orden_v', cuerpo);
    },
  };
}

const aRegistro = (r: Record<string, any>): RegistroPagado => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
  marca: r.marca, shopifyId: r.shopify_id, shopifyNombre: r.shopify_nombre, estado: r.estado, motivo: r.motivo, medioPago: r.medio_pago, effiRespuesta: r.effi_respuesta,
  effiOrdenId: r.effi_orden_id, effiSucursal: r.effi_sucursal, error: r.error, intentosEffi: r.intentos_effi ?? 0,
});
const aFila = (r: RegistroPagado) => ({
  marca: r.marca, shopify_id: r.shopifyId, shopify_nombre: r.shopifyNombre ?? null, estado: r.estado, motivo: r.motivo ?? null,
  medio_pago: r.medioPago ?? null,
  effi_respuesta: r.effiRespuesta ?? null, effi_orden_id: r.effiOrdenId ?? null, effi_sucursal: r.effiSucursal ?? null, error: r.error ?? null,
  intentos_effi: r.intentosEffi, actualizado_en: new Date().toISOString(),
});

export function depsPagado(
  base: { sb: Sb; rpc: Rpc },
  shopifyDeMarca: (marca: string) => Promise<ShopifyAdmin>,
): DepsPagado & Pick<DepsWebhookPagado, 'registrarRecibido' | 'reabrirPorPago'> {
  const { sb } = base;
  return {
    async buscarPagado(marca, shopifyId) {
      const [r] = await sb(`dpq_pedidos_pagados?marca=eq.${encodeURIComponent(marca)}&shopify_id=eq.${encodeURIComponent(shopifyId)}&select=*`);
      return r ? aRegistro(r) : null;
    },
    async guardarPagado(r) {
      await sb('dpq_pedidos_pagados?on_conflict=marca,shopify_id', {
        method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify(aFila(r)),
      });
    },
    async registrarRecibido(r) {
      await sb('dpq_pedidos_pagados?on_conflict=marca,shopify_id', {
        method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates' }, body: JSON.stringify(aFila(r)),
      });
    },
    async reabrirPorPago(marca, shopifyId) {
      await sb(
        `dpq_pedidos_pagados?marca=eq.${encodeURIComponent(marca)}&shopify_id=eq.${encodeURIComponent(shopifyId)}&estado=eq.omitido&motivo=eq.espera_pago`,
        { method: 'PATCH', body: JSON.stringify({ estado: 'recibido', motivo: null, actualizado_en: new Date().toISOString() }) },
      );
    },
    async leerOrden(marca, shopifyId) {
      const shopify = await shopifyDeMarca(marca);
      const d = await shopify.graphql<{ order: unknown }>(ORDEN_PARA_EFFI, { id: shopifyId });
      return ordenDesdeGraphql(d.order);
    },
    async existeCod(marca, shopifyId) {
      const f = await sb(`cod_pedidos?marca=eq.${encodeURIComponent(marca)}&shopify_id=eq.${encodeURIComponent(shopifyId)}&select=llave&limit=1`);
      return Array.isArray(f) && f.length > 0;
    },
    async tienda(marca) {
      const [t] = await sb(`dpq_tiendas?marca=eq.${encodeURIComponent(marca)}&select=*`);
      return (t as FilaTiendaEffi | undefined) ?? null;
    },
    envio: depsEnvioEffi(base),
  };
}

const MAX_INTENTOS = 5;
const ventana = (dias: number) => new Date(Date.now() - dias * 86_400_000).toISOString();

export function depsReintento(base: { sb: Sb; rpc: Rpc }, shopifyDeMarca: (marca: string) => Promise<ShopifyAdmin>): DepsReintento {
  const { sb } = base;
  return {
    ...depsPagado(base, shopifyDeMarca),
    // Por la última revisión y no por antigüedad: los que siguen atascados pasan al final y no tapan a los nuevos.
    async pendientesCod(marca, limite) {
      const f = await sb(
        `cod_pedidos?marca=eq.${encodeURIComponent(marca)}&estado=eq.effi_pendiente&shopify_id=not.is.null&intentos_effi=lt.${MAX_INTENTOS}` +
          `&creado_en=gt.${encodeURIComponent(ventana(14))}&order=actualizado_en.asc&limit=${limite}&select=llave,marca,shopify_id,shopify_nombre,intentos_effi`,
      );
      return f.map((r: Record<string, any>) => ({ llave: r.llave, marca: r.marca, shopifyId: r.shopify_id, shopifyNombre: r.shopify_nombre, intentosEffi: r.intentos_effi })); // eslint-disable-line @typescript-eslint/no-explicit-any
    },
    async actualizarCod(llave, c) {
      await sb(`cod_pedidos?llave=eq.${encodeURIComponent(llave)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          estado: c.estado, effi_respuesta: c.effiRespuesta ?? null, effi_orden_id: c.effiOrdenId ?? undefined, effi_sucursal: c.effiSucursal ?? undefined,
          error: c.error ?? null, intentos_effi: c.intentosEffi, actualizado_en: new Date().toISOString(),
        }),
      });
    },
    async pendientesPagados(marca, limite) {
      // `recibido` espera 2 minutos: el procesamiento en segundo plano del propio webhook ya está en curso.
      const filtro = `or=(estado.eq.effi_pendiente,and(estado.eq.recibido,creado_en.lt.${ventana(2 / 1440)}))`;
      const f = await sb(
        `dpq_pedidos_pagados?marca=eq.${encodeURIComponent(marca)}&${encodeURI(filtro)}&intentos_effi=lt.${MAX_INTENTOS}` +
          `&creado_en=gt.${encodeURIComponent(ventana(14))}&order=actualizado_en.asc&limit=${limite}&select=shopify_id` // los atascados no tapan a los nuevos,
      );
      return f.map((r: { shopify_id: string }) => r.shopify_id);
    },
  };
}
