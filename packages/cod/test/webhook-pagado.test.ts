import { describe, expect, it } from 'vitest';
import { firmarShopify } from '@dpq/shopify';
import {
  ESPERA_RELEASIT_MIN, MAX_INTENTOS_EFFI, ordenDesdeGraphql, procesarPagado, recibirWebhookPagado,
  type DepsPagado, type DepsWebhookPagado, type FilaTiendaEffi, type OrdenShopify, type RegistroPagado,
} from '../src/index.ts';

const SECRETO = 'secreto-de-la-app-partyqueen';
const SHOP = 'pq.myshopify.com';
const GID = 'gid://shopify/Order/6012345678901';
const m = (a: string) => ({ shopMoney: { amount: a, currencyCode: 'COP' } });

const tienda: FilaTiendaEffi = {
  marca: 'partyqueen', cuenta_effi: 'CUENTA_CO', effi_sucursal: 1, effi_bodega: 2, effi_cliente: 55, effi_centro_costos: 7,
  effi_forma_pago_cod: 11, effi_forma_pago_linea: 12, effi_articulo_flete: 900, effi_vendedor: null, effi_dias_entrega: 0, effi_pais: 47,
};

function ordenCruda(extra: Record<string, unknown> = {}) {
  return {
    id: GID, name: '#1077', tags: ['marca:partyqueen'], sourceName: 'web', displayFinancialStatus: 'PAID', cancelledAt: null, test: false,
    email: 'ana@example.com', phone: null, customAttributes: [], paymentGatewayNames: ['Mercado Pago'],
    customer: { firstName: 'Ana', lastName: 'Gómez', email: 'ana@example.com', phone: null },
    shippingAddress: { firstName: 'Ana', lastName: 'Gómez', phone: '3001234567', address1: 'Cra 43 # 30 sur 10', address2: null, city: 'Envigado', provinceCode: 'ANT', countryCodeV2: 'CO' },
    shippingLines: { nodes: [{ title: 'Envío', discountedPriceSet: m('12000') }] },
    lineItems: { nodes: [{ quantity: 2, title: 'Globos', variant: { id: 'gid://shopify/ProductVariant/1' }, originalUnitPriceSet: m('25000'), totalDiscountSet: m('0') }] },
    ...extra,
  };
}

interface Estado {
  orden: OrdenShopify | null;
  filas: Map<string, RegistroPagado>;
  vistos: Set<string>;
  cod: Set<string>;
  posts: Record<string, unknown>[];
  respuestaEffi: { status: number; ok: boolean; respuesta: unknown };
  leerFalla: boolean;
}
function mundo(parcial: Partial<Estado> = {}) {
  const e: Estado = {
    orden: ordenDesdeGraphql(ordenCruda()), filas: new Map(), vistos: new Set(), cod: new Set(), posts: [], leerFalla: false,
    respuestaEffi: { status: 201, ok: true, respuesta: { ok: true, data: { sucursal: 1, id: 21, id_transaccion: 'OV-21' } } },
    ...parcial,
  };
  const clave = (marca: string, id: string) => `${marca}|${id}`;
  const base: DepsPagado = {
    buscarPagado: async (marca, id) => e.filas.get(clave(marca, id)) ?? null,
    guardarPagado: async (r) => { e.filas.set(clave(r.marca, r.shopifyId), r); },
    leerOrden: async () => { if (e.leerFalla) throw new Error('Shopify caído'); return e.orden; },
    existeCod: async (_m, id) => e.cod.has(id),
    tienda: async () => tienda,
    envio: {
      apiKey: async () => 'KEY',
      articulos: async () => [{ variant_id: 'gid://shopify/ProductVariant/1', effi_articulo: '101' }],
      ciudad: async () => ({ id_provincia: 776, id_ciudad: 12601 }),
      postOrden: async (_k, cuerpo) => { e.posts.push(cuerpo); return e.respuestaEffi; },
      ahora: () => new Date('2026-12-14T15:00:00Z'),
    },
  };
  const web: DepsWebhookPagado = {
    ...base,
    credenciales: async (shop) => (shop === SHOP ? { marca: 'partyqueen', secreto: SECRETO } : null),
    registrarEntrega: async (id) => { if (e.vistos.has(id)) return false; e.vistos.add(id); return true; },
    registrarRecibido: async (r) => { const k = clave(r.marca, r.shopifyId); if (!e.filas.has(k)) e.filas.set(k, r); },
    reabrirPorPago: async (marca, id) => {
      const f = e.filas.get(clave(marca, id));
      if (f?.estado === 'omitido' && f.motivo === 'espera_pago') e.filas.set(clave(marca, id), { ...f, estado: 'recibido', motivo: null });
    },
  };
  return { e, base, web };
}

async function entrega(cuerpoObj: unknown, opts: { id?: string; secreto?: string; shop?: string; topico?: string } = {}) {
  const cuerpo = JSON.stringify(cuerpoObj);
  return {
    cuerpo,
    cabeceras: {
      'x-shopify-shop-domain': opts.shop ?? SHOP,
      'x-shopify-topic': opts.topico ?? 'orders/paid',
      'x-shopify-webhook-id': opts.id ?? 'wh-1',
      'x-shopify-hmac-sha256': await firmarShopify(cuerpo, opts.secreto ?? SECRETO),
    } as Record<string, string>,
  };
}
const payload = { id: 6012345678901, admin_graphql_api_id: GID, name: '#1077', financial_status: 'paid' };

describe('webhook orders/paid: recepción', () => {
  it('firma inválida: 401 y no toca nada', async () => {
    const { e, web } = mundo();
    const r = await recibirWebhookPagado(await entrega(payload, { secreto: 'otro-secreto' }), web);
    expect(r.status).toBe(401);
    expect(r.procesar).toBeUndefined();
    expect(e.filas.size).toBe(0);
    expect(e.vistos.size).toBe(0);
  });

  it('tienda desconocida: 401', async () => {
    const { web } = mundo();
    expect((await recibirWebhookPagado(await entrega(payload, { shop: 'otra.myshopify.com' }), web)).status).toBe(401);
  });

  it('cuerpo alterado después de firmar: 401', async () => {
    const { web } = mundo();
    const ent = await entrega(payload);
    ent.cuerpo = ent.cuerpo.replace('1077', '1078');
    expect((await recibirWebhookPagado(ent, web)).status).toBe(401);
  });

  it('otro tópico: 200 sin hacer nada', async () => {
    const { e, web } = mundo();
    const r = await recibirWebhookPagado(await entrega(payload, { topico: 'orders/updated' }), web);
    expect(r.status).toBe(200);
    expect(r.procesar).toBeUndefined();
    expect(e.filas.size).toBe(0);
  });

  it('firma buena: guarda el pedido como recibido, responde 200 y deja el trabajo para después', async () => {
    const { e, web } = mundo();
    const r = await recibirWebhookPagado(await entrega(payload), web);
    expect(r.status).toBe(200);
    expect(typeof r.procesar).toBe('function');
    expect(e.filas.get(`partyqueen|${GID}`)).toMatchObject({ estado: 'recibido', shopifyNombre: '#1077' });
    expect(e.posts).toHaveLength(0); // aún no se llamó a Effi: la respuesta a Shopify no espera a Effi
  });

  it('el mismo webhook repetido (mismo X-Shopify-Webhook-Id) se descarta', async () => {
    const { web } = mundo();
    const primero = await recibirWebhookPagado(await entrega(payload, { id: 'wh-9' }), web);
    const segundo = await recibirWebhookPagado(await entrega(payload, { id: 'wh-9' }), web);
    expect(primero.procesar).toBeDefined();
    expect(segundo).toMatchObject({ status: 200, cuerpo: { duplicado: true } });
    expect(segundo.procesar).toBeUndefined();
  });

  it('si no hay id de webhook o el cuerpo no trae pedido: 400', async () => {
    const { web } = mundo();
    const sinId = await entrega(payload);
    delete sinId.cabeceras['x-shopify-webhook-id'];
    expect((await recibirWebhookPagado(sinId, web)).status).toBe(400);
    expect((await recibirWebhookPagado(await entrega({ x: 1 }, { id: 'wh-2' }), web)).status).toBe(400);
  });

  it('si no se pudo guardar, responde 500 para que Shopify reintente y el id no queda marcado como visto', async () => {
    const { e, web } = mundo();
    web.registrarRecibido = async () => { throw new Error('base caída'); };
    const r = await recibirWebhookPagado(await entrega(payload), web);
    expect(r.status).toBe(500);
    expect(e.vistos.size).toBe(0);
  });
});

describe('procesar un pedido pagado', () => {
  it('pagado en línea: crea la orden en Effi con la forma de pago en línea y queda creado', async () => {
    const { e, base } = mundo();
    const r = await procesarPagado('partyqueen', GID, base);
    expect(r).toMatchObject({ estado: 'creado', effiOrdenId: 21, effiSucursal: 1 });
    expect(e.posts).toHaveLength(1);
    expect(e.posts[0]).toMatchObject({ t_forma_pago: [12], idempotency_key: 'dpq-partyqueen-6012345678901', valor_forma_pago: [62000] });
  });

  it('un pedido contraentrega que se pagó al entregar NO crea otra orden (etiqueta)', async () => {
    const { e, base } = mundo({ orden: ordenDesdeGraphql(ordenCruda({ tags: ['CONTRAENTREGA', 'effi:entregado'], paymentGatewayNames: ['Contraentrega'] })) });
    const r = await procesarPagado('partyqueen', GID, base);
    expect(r).toMatchObject({ estado: 'omitido', motivo: 'contraentrega' });
    expect(e.posts).toHaveLength(0);
  });

  it('un pedido que ya está en cod_pedidos tampoco duplica, aunque Shopify no traiga la etiqueta', async () => {
    const { e, base } = mundo({ cod: new Set([GID]) });
    const r = await procesarPagado('partyqueen', GID, base);
    expect(r).toMatchObject({ estado: 'omitido', motivo: 'contraentrega' });
    expect(e.posts).toHaveLength(0);
  });

  it('webhook repetido con otro id sobre un pedido ya creado: no vuelve a llamar a Effi', async () => {
    const { e, base } = mundo();
    await procesarPagado('partyqueen', GID, base);
    await procesarPagado('partyqueen', GID, base);
    expect(e.posts).toHaveLength(1);
  });

  it('Effi responde 409 (la orden ya existía): queda creado, sin error', async () => {
    const { base } = mundo({ respuestaEffi: { status: 409, ok: false, respuesta: { ok: false, mensaje: 'Ya creada OV-21' } } });
    const r = await procesarPagado('partyqueen', GID, base);
    expect(r).toMatchObject({ estado: 'creado', effiOrdenId: 21 });
    expect(r.error ?? null).toBeNull();
  });

  it('si Effi falla queda effi_pendiente con el error y un intento; los reintentos suman hasta el máximo', async () => {
    const { e, base } = mundo({ respuestaEffi: { status: 500, ok: false, respuesta: { ok: false, mensaje: 'Effi caído' } } });
    const r1 = await procesarPagado('partyqueen', GID, base);
    expect(r1).toMatchObject({ estado: 'effi_pendiente', intentosEffi: 1, error: 'Effi caído' });
    for (let i = 0; i < MAX_INTENTOS_EFFI + 3; i++) await procesarPagado('partyqueen', GID, base);
    expect(e.filas.get(`partyqueen|${GID}`)!.intentosEffi).toBe(MAX_INTENTOS_EFFI);
    expect(e.posts).toHaveLength(MAX_INTENTOS_EFFI);
  });

  it('cuando Effi vuelve, el reintento lo deja creado con la MISMA llave de idempotencia', async () => {
    const { e, base } = mundo({ respuestaEffi: { status: 500, ok: false, respuesta: { ok: false, mensaje: 'x' } } });
    await procesarPagado('partyqueen', GID, base);
    e.respuestaEffi = { status: 201, ok: true, respuesta: { ok: true, data: { sucursal: 1, id: 30, id_transaccion: 'OV-30' } } };
    const r = await procesarPagado('partyqueen', GID, base);
    expect(r).toMatchObject({ estado: 'creado', effiOrdenId: 30 });
    expect(new Set(e.posts.map((p) => p.idempotency_key)).size).toBe(1);
  });

  it('falta configuración (p. ej. cliente de Effi): queda pendiente pero NO gasta intentos', async () => {
    const { e, base } = mundo();
    base.tienda = async () => ({ ...tienda, effi_cliente: null });
    for (let i = 0; i < 8; i++) await procesarPagado('partyqueen', GID, base);
    const f = e.filas.get(`partyqueen|${GID}`)!;
    expect(f.estado).toBe('effi_pendiente');
    expect(f.intentosEffi).toBe(0);
    expect(f.error).toMatch(/cliente/);
    expect(e.posts).toHaveLength(0);
    base.tienda = async () => tienda; // se configuró
    expect((await procesarPagado('partyqueen', GID, base)).estado).toBe('creado');
  });

  it('el aviso no es de fiar: si la API dice que no está pagado, no se crea nada y puede reintentarse', async () => {
    const { e, base } = mundo({ orden: ordenDesdeGraphql(ordenCruda({ displayFinancialStatus: 'PENDING' })) });
    const r = await procesarPagado('partyqueen', GID, base);
    expect(r).toMatchObject({ estado: 'recibido', motivo: 'no_pagado' });
    expect(e.posts).toHaveLength(0);
    e.orden = ordenDesdeGraphql(ordenCruda());
    expect((await procesarPagado('partyqueen', GID, base)).estado).toBe('creado');
  });

  it('pedidos de prueba o cancelados se omiten para siempre', async () => {
    for (const extra of [{ test: true }, { cancelledAt: '2026-12-14T00:00:00Z' }]) {
      const { e, base } = mundo({ orden: ordenDesdeGraphql(ordenCruda(extra)) });
      expect((await procesarPagado('partyqueen', GID, base)).estado).toBe('omitido');
      expect(e.posts).toHaveLength(0);
    }
  });

  it('si Shopify no responde al releer el pedido, lanza y el registro queda como estaba (lo recoge el reintento)', async () => {
    const { e, base } = mundo({ leerFalla: true });
    await base.guardarPagado({ marca: 'partyqueen', shopifyId: GID, estado: 'recibido', intentosEffi: 0 });
    await expect(procesarPagado('partyqueen', GID, base)).rejects.toThrow(/Shopify caído/);
    expect(e.filas.get(`partyqueen|${GID}`)!.estado).toBe('recibido');
  });

  it('un pedido sin dirección completa queda pendiente por datos, sin llamar a Effi ni gastar intentos', async () => {
    const { e, base } = mundo({ orden: ordenDesdeGraphql(ordenCruda({ shippingAddress: null })) });
    const r = await procesarPagado('partyqueen', GID, base);
    expect(r).toMatchObject({ estado: 'effi_pendiente', intentosEffi: 0 });
    expect(r.error).toMatch(/direcci/i);
    expect(e.posts).toHaveLength(0);
  });
});

describe('contraentrega de Releasit (orders/create)', () => {
  // `ahora` del mundo es 15:00Z; el pedido nació a las 14:00Z salvo que se diga otra cosa.
  const releasit = (extra: Record<string, unknown> = {}) => ordenDesdeGraphql(ordenCruda({
    displayFinancialStatus: 'PENDING', createdAt: '2026-12-14T14:00:00Z', app: { name: 'Releasit COD Form & Upsells' },
    paymentGatewayNames: ['Cash on Delivery (COD)'], ...extra,
  }));
  const nuevo = { topico: 'orders/create', id: 'wh-nuevo' };

  it('pendiente de pago: crea la orden con la forma de pago contraentrega', async () => {
    const { e, web } = mundo({ orden: releasit() });
    const r = await recibirWebhookPagado(await entrega(payload, nuevo), web);
    expect(await r.procesar!()).toMatchObject({ estado: 'creado', medioPago: 'contraentrega', effiOrdenId: 21 });
    expect(e.posts).toHaveLength(1);
    expect(e.posts[0]).toMatchObject({ t_forma_pago: [11], valor_forma_pago: [62000] });
  });

  it('se reconoce por la app, por la etiqueta o por la pasarela, aunque alguien configure la etiqueta CONTRAENTREGA', async () => {
    for (const huella of [
      { paymentGatewayNames: [] }, { app: null, paymentGatewayNames: [], tags: ['releasit_cod_form'] }, { app: null }, { tags: ['CONTRAENTREGA'] },
    ]) {
      const { base } = mundo({ orden: releasit(huella) });
      expect(await procesarPagado('partyqueen', GID, base)).toMatchObject({ estado: 'creado', medioPago: 'contraentrega' });
    }
  });

  it('recién creado espera por si la clienta acepta una oferta; después se envía con lo que diga Shopify', async () => {
    const reciente = new Date(Date.parse('2026-12-14T15:00:00Z') - (ESPERA_RELEASIT_MIN - 1) * 60_000).toISOString();
    const { e, base } = mundo({ orden: releasit({ createdAt: reciente }) });
    expect(await procesarPagado('partyqueen', GID, base)).toMatchObject({ estado: 'recibido', motivo: 'espera_oferta', medioPago: 'contraentrega' });
    expect(e.posts).toHaveLength(0);
    base.envio.ahora = () => new Date('2026-12-14T15:05:00Z');
    expect((await procesarPagado('partyqueen', GID, base)).estado).toBe('creado');
  });

  it('al entregar se marca pagado: el aviso de pago no crea otra orden', async () => {
    const { e, web } = mundo({ orden: releasit() });
    await (await recibirWebhookPagado(await entrega(payload, nuevo), web)).procesar!();
    e.orden = releasit({ displayFinancialStatus: 'PAID' });
    await (await recibirWebhookPagado(await entrega(payload, { id: 'wh-pago' }), web)).procesar!();
    expect(e.posts).toHaveLength(1);
  });

  it('pagado sin seguimiento previo se omite; pagado mientras esperaba va como pago en línea para no cobrarlo dos veces', async () => {
    const viejo = mundo({ orden: releasit({ displayFinancialStatus: 'PAID' }) });
    expect(await procesarPagado('partyqueen', GID, viejo.base)).toMatchObject({ estado: 'omitido', motivo: 'contraentrega' });
    const { e, base } = mundo({ orden: releasit({ displayFinancialStatus: 'PAID' }) });
    await base.guardarPagado({ marca: 'partyqueen', shopifyId: GID, estado: 'recibido', motivo: 'espera_oferta', intentosEffi: 0 });
    expect(await procesarPagado('partyqueen', GID, base)).toMatchObject({ estado: 'creado', medioPago: 'en_linea' });
    expect(e.posts[0]).toMatchObject({ t_forma_pago: [12] });
  });

  it('con anticipo no se envía solo: queda para revisar y no gasta intentos', async () => {
    const { e, base } = mundo({ orden: releasit({ displayFinancialStatus: 'PARTIALLY_PAID' }) });
    expect(await procesarPagado('partyqueen', GID, base)).toMatchObject({ estado: 'effi_pendiente', intentosEffi: 0, error: expect.stringContaining('anticipo') });
    expect(e.posts).toHaveLength(0);
  });

  it('un pedido de nuestro formulario también dispara orders/create y no se duplica', async () => {
    const { e, web } = mundo({ orden: releasit({ app: null, sourceName: 'formulario-cod' }) });
    const r = await recibirWebhookPagado(await entrega(payload, nuevo), web);
    expect(await r.procesar!()).toMatchObject({ estado: 'omitido', motivo: 'contraentrega' });
    expect(e.posts).toHaveLength(0);
  });

  it('en línea sin pagar: se omite al nacer y se reabre cuando llega el pago', async () => {
    const { e, web } = mundo({ orden: ordenDesdeGraphql(ordenCruda({ displayFinancialStatus: 'PENDING' })) });
    const r = await recibirWebhookPagado(await entrega(payload, nuevo), web);
    expect(await r.procesar!()).toMatchObject({ estado: 'omitido', motivo: 'espera_pago' });
    e.orden = ordenDesdeGraphql(ordenCruda());
    const pago = await recibirWebhookPagado(await entrega(payload, { id: 'wh-pago' }), web);
    expect(e.filas.get(`partyqueen|${GID}`)).toMatchObject({ estado: 'recibido' }); // si lo de abajo se cae, el reintento lo toma
    expect(await pago.procesar!()).toMatchObject({ estado: 'creado', medioPago: 'en_linea' });
    expect(e.posts).toHaveLength(1);
  });
});
