// Webhooks de pedidos de Shopify → orden de venta en Effi, para los pedidos que NO nacen en nuestro formulario:
//   - `orders/paid`: pagados en línea (Mercado Pago).
//   - `orders/create`: contraentrega de Releasit, que llegan sin pagar. Un pedido en línea sin pagar se deja `omitido` (espera_pago) y
//     se reabre cuando llega su `orders/paid`.
//
// Reglas (CLAUDE.md): el aviso NO es de fiar ni con firma válida → se verifica el HMAC, se descartan repetidos y se VUELVE A LEER
// el pedido por la Admin API antes de actuar; toda escritura a Effi lleva idempotency_key (misma llave en cada reintento).
//
// Dos pasos para responder rápido (Shopify da 5 s y reintenta 8 veces en 4 h si no recibe 2xx):
//   1. `recibirWebhookPagado`: verifica firma, guarda el pedido como `recibido`, marca el webhook como visto y responde 200.
//   2. `procesarPagado`: relee el pedido y crea la orden en Effi. Se ejecuta en segundo plano tras responder y también lo llama el
//      reintento programado (tiendas-sync) sobre todo lo que quedó `recibido` o `effi_pendiente`. Nada se pierde si algo cae.
//
// ⚠️ CRÍTICO: `tiendas-sync` marca pagado un pedido contraentrega al entregarse, y eso dispara `orders/paid`. Esos pedidos ya
// tienen su orden en Effi: se reconocen (etiqueta, atributo, origen, pasarela o presencia en `cod_pedidos`) y NO crean otra.

import { verificarWebhookShopify } from '@dpq/shopify';
import {
  enviarOrdenAEffi, type DepsEnvioEffi, type FilaTiendaEffi,
} from './orden-effi-tienda.ts';
import { esContraentregaExterna, esDeNuestroFormulario, pedidoDesdeOrden, type OrdenShopify } from './pedido-shopify.ts';

export const MAX_INTENTOS_EFFI = 5;

/**
 * Minutos que espera un contraentrega de Releasit antes de ir a Effi: la app ofrece productos extra DESPUÉS de confirmar y la orden de
 * Effi no se corrige sola. Lo retoma `tiendas-sync` (cada 5 min). También da margen para cancelar.
 */
export const ESPERA_RELEASIT_MIN = 10;

const TOPICOS = new Set(['orders/paid', 'orders/create']);

export type EstadoPagado = 'recibido' | 'effi_pendiente' | 'creado' | 'omitido';

export interface RegistroPagado {
  marca: string;
  /** gid://shopify/Order/... */
  shopifyId: string;
  shopifyNombre?: string | null;
  estado: EstadoPagado;
  /** Por qué se omitió o sigue sin crearse (contraentrega, prueba, cancelado, no_pagado, pedido_nuevo, espera_oferta, espera_pago). */
  motivo?: string | null;
  /** Cómo se paga; `null` mientras no se haya leído el pedido. */
  medioPago?: 'contraentrega' | 'en_linea' | null;
  effiRespuesta?: unknown;
  effiOrdenId?: number | null;
  effiSucursal?: number | null;
  error?: string | null;
  intentosEffi: number;
}

export interface DepsPagado {
  buscarPagado(marca: string, shopifyId: string): Promise<RegistroPagado | null>;
  guardarPagado(r: RegistroPagado): Promise<void>;
  /** Lee el pedido en la Admin API (query `ORDEN_PARA_EFFI`). `null` si no existe. */
  leerOrden(marca: string, shopifyId: string): Promise<OrdenShopify | null>;
  /** ¿Ese pedido de Shopify está en `cod_pedidos`? */
  existeCod(marca: string, shopifyId: string): Promise<boolean>;
  tienda(marca: string): Promise<FilaTiendaEffi | null>;
  envio: DepsEnvioEffi;
}

export interface DepsWebhookPagado extends DepsPagado {
  /** Secreto con el que Shopify firma los webhooks de esa tienda (el client secret de su app). */
  credenciales(shopDomain: string): Promise<{ marca: string; secreto: string } | null>;
  /** Guarda el X-Shopify-Webhook-Id. `false` si ya estaba (entrega repetida). */
  registrarEntrega(webhookId: string, marca: string, topico: string): Promise<boolean>;
  /** Crea la fila `recibido` si no existe; nunca pisa una existente. */
  registrarRecibido(r: RegistroPagado): Promise<void>;
  /** Llegó el pago: si la fila estaba `omitido` por `espera_pago`, vuelve a `recibido`. No toca ninguna otra. */
  reabrirPorPago(marca: string, shopifyId: string): Promise<void>;
}

export interface EntradaWebhook {
  cuerpo: string;
  /** Cabeceras en minúsculas. */
  cabeceras: Record<string, string | null | undefined>;
}

export interface RespuestaWebhook {
  status: 200 | 400 | 401 | 500;
  cuerpo: Record<string, unknown>;
  /** Trabajo para después de responder (segundo plano). */
  procesar?: () => Promise<unknown>;
}

export async function recibirWebhookPagado(entrada: EntradaWebhook, deps: DepsWebhookPagado): Promise<RespuestaWebhook> {
  const h = entrada.cabeceras;
  const shop = h['x-shopify-shop-domain'] ?? '';
  const cred = shop ? await deps.credenciales(shop) : null;
  if (!cred || !(await verificarWebhookShopify(entrada.cuerpo, h['x-shopify-hmac-sha256'], cred.secreto))) {
    return { status: 401, cuerpo: { ok: false } };
  }
  const topico = h['x-shopify-topic'] ?? '';
  if (!TOPICOS.has(topico)) return { status: 200, cuerpo: { ok: true, ignorado: 'topico' } };

  const webhookId = h['x-shopify-webhook-id'];
  let p: { id?: unknown; admin_graphql_api_id?: unknown; name?: unknown } = {};
  try { p = JSON.parse(entrada.cuerpo); } catch { /* se rechaza abajo */ }
  const shopifyId = typeof p.admin_graphql_api_id === 'string' && /^gid:\/\/shopify\/Order\/\d+$/.test(p.admin_graphql_api_id)
    ? p.admin_graphql_api_id
    : typeof p.id === 'number' || (typeof p.id === 'string' && /^\d+$/.test(p.id)) ? `gid://shopify/Order/${p.id}` : null;
  if (!webhookId || !shopifyId) return { status: 400, cuerpo: { ok: false } };

  try {
    // Primero se guarda el pedido y después se marca el webhook como visto: si algo falla en medio, Shopify reintenta con el
    // mismo id y no se pierde (guardar es idempotente).
    await deps.registrarRecibido({
      marca: cred.marca, shopifyId, shopifyNombre: typeof p.name === 'string' ? p.name : null, estado: 'recibido', intentosEffi: 0,
      motivo: topico === 'orders/create' ? 'pedido_nuevo' : null,
    });
    if (topico === 'orders/paid') await deps.reabrirPorPago(cred.marca, shopifyId);
    if (!(await deps.registrarEntrega(webhookId, cred.marca, topico))) return { status: 200, cuerpo: { ok: true, duplicado: true } };
  } catch (e) {
    console.error('webhook pagado: no se pudo registrar', e);
    return { status: 500, cuerpo: { ok: false } };
  }
  return { status: 200, cuerpo: { ok: true }, procesar: () => procesarPagado(cred.marca, shopifyId, deps) };
}

/**
 * Relee el pedido y, si corresponde, crea su orden en Effi. Idempotente: se puede llamar cuantas veces haga falta.
 * Lanza solo si no pudo leer Shopify o la base (el registro queda como estaba y el reintento programado lo retoma).
 */
export async function procesarPagado(marca: string, shopifyId: string, deps: DepsPagado): Promise<RegistroPagado> {
  const previo = await deps.buscarPagado(marca, shopifyId);
  if (previo?.estado === 'creado' || (previo?.estado === 'omitido' && previo.motivo !== 'espera_pago')) return previo;
  if (previo?.estado === 'effi_pendiente' && previo.intentosEffi >= MAX_INTENTOS_EFFI) return previo;
  const base: RegistroPagado = previo ?? { marca, shopifyId, estado: 'recibido', intentosEffi: 0 };

  const orden = await deps.leerOrden(marca, shopifyId);
  const guardar = async (cambios: Partial<RegistroPagado>) => {
    const r: RegistroPagado = { ...base, shopifyNombre: orden?.name ?? base.shopifyNombre ?? null, ...cambios };
    await deps.guardarPagado(r);
    return r;
  };

  if (!orden) return guardar({ estado: 'omitido', motivo: 'pedido_no_encontrado' });
  if (orden.test) return guardar({ estado: 'omitido', motivo: 'prueba' });
  if (orden.cancelledAt) return guardar({ estado: 'omitido', motivo: 'cancelado' });
  if (esDeNuestroFormulario(orden) || (await deps.existeCod(marca, shopifyId))) return guardar({ estado: 'omitido', motivo: 'contraentrega' });

  const pago = orden.displayFinancialStatus;
  const externa = esContraentregaExterna(orden);
  // Ya pagado = lo cobrado no lo debe volver a cobrar la transportadora.
  const medioPago = externa && pago !== 'PAID' ? 'contraentrega' as const : 'en_linea' as const;
  if (externa) {
    // Pagado y sin seguimiento previo: es un contraentrega viejo que alguien marcó pagado al entregar; no se crea una orden tarde.
    if (pago === 'PAID' && !(previo && (previo.estado === 'effi_pendiente' || previo.motivo === 'pedido_nuevo' || previo.motivo === 'espera_oferta'))) {
      return guardar({ estado: 'omitido', motivo: 'contraentrega' });
    }
    if (pago === 'PARTIALLY_PAID') {
      const msg = 'Pedido con anticipo: crea la orden en Effi a mano por el saldo, para que la transportadora no cobre de más';
      return guardar({ estado: 'effi_pendiente', motivo: null, medioPago, error: msg, effiRespuesta: { error: msg } });
    }
    if (pago !== 'PENDING' && pago !== 'PAID') return guardar({ estado: 'omitido', motivo: 'pago_anulado', medioPago });
    const ahora = (deps.envio.ahora ?? (() => new Date()))().getTime();
    if (orden.creadoEn && ahora - Date.parse(orden.creadoEn) < ESPERA_RELEASIT_MIN * 60_000) {
      return guardar({ estado: 'recibido', motivo: 'espera_oferta', medioPago });
    }
  } else if (pago !== 'PAID') {
    // Vale lo que dice la API, no el aviso. Si el aviso era de pedido nuevo, se cierra hasta que llegue el de pago; si era de pago, sigue
    // abierto y el reintento lo retoma.
    const nuevo = base.motivo === 'pedido_nuevo' || base.motivo === 'espera_pago';
    return guardar(nuevo ? { estado: 'omitido', motivo: 'espera_pago' } : { estado: previo?.estado ?? 'recibido', motivo: 'no_pagado' });
  }

  // A partir de aquí hay que crear la orden. Fallos de datos o de configuración no gastan intentos: se arreglan y el próximo ciclo sigue.
  const pendiente = (error: string, respuesta: unknown, cuenta: boolean) =>
    guardar({ estado: 'effi_pendiente', motivo: null, medioPago, error, effiRespuesta: respuesta, intentosEffi: base.intentosEffi + (cuenta ? 1 : 0) });

  const tienda = await deps.tienda(marca);
  if (!tienda) return pendiente(`Tienda ${marca} sin configurar`, { error: 'tienda sin configurar' }, false);
  let pedido;
  try {
    pedido = { ...pedidoDesdeOrden(orden, marca as 'dituti' | 'partyqueen'), medioPago };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return pendiente(msg, { error: msg }, false);
  }

  const r = await enviarOrdenAEffi(tienda, pedido, { id: orden.id, name: orden.name }, deps.envio);
  if (r.ok) {
    return guardar({
      estado: 'creado', motivo: r.duplicada ? 'ya_existia_en_effi' : null, medioPago, error: null, effiRespuesta: r.respuesta,
      effiOrdenId: r.ordenId ?? null, effiSucursal: r.sucursal ?? null,
    });
  }
  return pendiente(r.error ?? 'Effi no creó la orden', r.respuesta, !r.porConfiguracion);
}
