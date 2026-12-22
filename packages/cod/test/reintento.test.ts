import { describe, expect, it } from 'vitest';
import {
  ordenDesdeGraphql, reintentarPendientes, type DepsReintento, type FilaTiendaEffi, type OrdenShopify, type PendienteCod, type RegistroPagado,
} from '../src/index.ts';

const m = (a: string) => ({ shopMoney: { amount: a, currencyCode: 'COP' } });
const gid = (n: number) => `gid://shopify/Order/${n}`;
const tienda: FilaTiendaEffi = {
  marca: 'dituti', cuenta_effi: 'C_CO', effi_sucursal: 1, effi_bodega: 2, effi_cliente: 55, effi_centro_costos: 7,
  effi_forma_pago_cod: 11, effi_forma_pago_linea: 12, effi_articulo_flete: 900, effi_vendedor: null, effi_dias_entrega: 0, effi_pais: 47,
};
const orden = (n: number, extra: Record<string, unknown> = {}): OrdenShopify => ordenDesdeGraphql({
  id: gid(n), name: `#${n}`, tags: ['CONTRAENTREGA'], sourceName: 'formulario-cod', displayFinancialStatus: 'PENDING', cancelledAt: null, test: false,
  email: null, phone: null, customAttributes: [{ key: 'llave_cod', value: `llave-${n}-0123456789` }], paymentGatewayNames: ['Contraentrega'], customer: null,
  shippingAddress: { firstName: 'Ana', lastName: 'Gómez', phone: '3001234567', address1: 'Cra 1 # 2-3', address2: null, city: 'Envigado', provinceCode: 'ANT', countryCodeV2: 'CO' },
  shippingLines: { nodes: [{ title: 'Envío', discountedPriceSet: m('10000') }] },
  lineItems: { nodes: [{ quantity: 1, title: 'Globos', variant: { id: 'gid://shopify/ProductVariant/1' }, originalUnitPriceSet: m('20000'), totalDiscountSet: m('0') }] },
  ...extra,
})!;

function mundo() {
  const posts: Record<string, unknown>[] = [];
  const cod: PendienteCod[] = [];
  const actualizaciones: { llave: string; c: Record<string, unknown> }[] = [];
  const pagados: string[] = [];
  const filas = new Map<string, RegistroPagado>();
  const ordenes = new Map<string, OrdenShopify | Error>();
  let respuesta: { status: number; ok: boolean; respuesta: unknown } = { status: 201, ok: true, respuesta: { ok: true, data: { sucursal: 1, id: 50, id_transaccion: 'OV-50' } } };
  const limites: number[] = [];
  const deps: DepsReintento = {
    buscarPagado: async (ma, id) => filas.get(`${ma}|${id}`) ?? null,
    guardarPagado: async (r) => { filas.set(`${r.marca}|${r.shopifyId}`, r); },
    leerOrden: async (_m, id) => { const o = ordenes.get(id); if (o instanceof Error) throw o; return o ?? null; },
    existeCod: async () => false,
    tienda: async () => tienda,
    envio: {
      apiKey: async () => 'KEY',
      articulos: async () => [{ variant_id: 'gid://shopify/ProductVariant/1', effi_articulo: '101' }],
      ciudad: async () => ({ id_provincia: 776, id_ciudad: 12601 }),
      postOrden: async (_k, cuerpo) => { posts.push(cuerpo); return respuesta; },
    },
    pendientesCod: async (_m, limite) => { limites.push(limite); return cod; },
    actualizarCod: async (llave, c) => { actualizaciones.push({ llave, c: c as unknown as Record<string, unknown> }); },
    pendientesPagados: async (_m, limite) => { limites.push(limite); return pagados; },
  };
  return { deps, posts, cod, actualizaciones, pagados, filas, ordenes, limites, responder: (r: typeof respuesta) => { respuesta = r; } };
}

describe('reintento de pedidos sin orden en Effi', () => {
  it('contraentrega: relee Shopify, crea la orden con la misma llave y guarda el id de Effi', async () => {
    const w = mundo();
    w.cod.push({ llave: 'llave-7-0123456789', marca: 'dituti', shopifyId: gid(7), shopifyNombre: '#7', intentosEffi: 1 });
    w.ordenes.set(gid(7), orden(7));
    const r = await reintentarPendientes('dituti', w.deps);
    expect(r.cod).toMatchObject({ revisados: 1, creados: 1, pendientes: 0, errores: 0 });
    expect(w.posts[0]).toMatchObject({ idempotency_key: 'dpq-dituti-7', t_forma_pago: [11], valor_forma_pago: [30000] });
    expect(w.actualizaciones[0]).toMatchObject({ llave: 'llave-7-0123456789', c: { estado: 'creado', effiOrdenId: 50, effiSucursal: 1 } });
  });

  it('contraentrega: si Effi sigue fallando suma un intento; si es por configuración no lo suma', async () => {
    const w = mundo();
    w.cod.push({ llave: 'llave-7-0123456789', marca: 'dituti', shopifyId: gid(7), shopifyNombre: '#7', intentosEffi: 1 });
    w.ordenes.set(gid(7), orden(7));
    w.responder({ status: 500, ok: false, respuesta: { ok: false, mensaje: 'caído' } });
    const r = await reintentarPendientes('dituti', w.deps);
    expect(r.cod.pendientes).toBe(1);
    expect(w.actualizaciones[0]!.c).toMatchObject({ estado: 'effi_pendiente', intentosEffi: 2, error: 'caído' });

    const w2 = mundo();
    w2.cod.push({ llave: 'llave-7-0123456789', marca: 'dituti', shopifyId: gid(7), shopifyNombre: '#7', intentosEffi: 1 });
    w2.ordenes.set(gid(7), orden(7));
    w2.deps.tienda = async () => ({ ...tienda, effi_cliente: null });
    await reintentarPendientes('dituti', w2.deps);
    expect(w2.posts).toHaveLength(0);
    expect(w2.actualizaciones[0]!.c).toMatchObject({ estado: 'effi_pendiente', intentosEffi: 1 });
  });

  it('contraentrega: un pedido cancelado en Shopify deja de reintentarse', async () => {
    const w = mundo();
    w.cod.push({ llave: 'llave-7-0123456789', marca: 'dituti', shopifyId: gid(7), shopifyNombre: '#7', intentosEffi: 1 });
    w.ordenes.set(gid(7), orden(7, { cancelledAt: '2026-12-14T00:00:00Z' }));
    await reintentarPendientes('dituti', w.deps);
    expect(w.posts).toHaveLength(0);
    expect(w.actualizaciones[0]!.c).toMatchObject({ estado: 'error' });
  });

  it('pagados: procesa los recibidos y pendientes', async () => {
    const w = mundo();
    w.pagados.push(gid(8));
    w.ordenes.set(gid(8), orden(8, { tags: [], customAttributes: [], sourceName: 'web', displayFinancialStatus: 'PAID', paymentGatewayNames: ['Mercado Pago'] }));
    const r = await reintentarPendientes('dituti', w.deps);
    expect(r.pagados).toMatchObject({ revisados: 1, creados: 1, pendientes: 0, errores: 0 });
    expect(w.posts[0]).toMatchObject({ t_forma_pago: [12] });
  });

  it('un pedido que falla al leerse no frena a los demás', async () => {
    const w = mundo();
    w.cod.push(
      { llave: 'llave-1-0123456789', marca: 'dituti', shopifyId: gid(1), shopifyNombre: '#1', intentosEffi: 0 },
      { llave: 'llave-2-0123456789', marca: 'dituti', shopifyId: gid(2), shopifyNombre: '#2', intentosEffi: 0 },
    );
    w.ordenes.set(gid(1), new Error('Shopify 500'));
    w.ordenes.set(gid(2), orden(2));
    const r = await reintentarPendientes('dituti', w.deps);
    expect(r.cod).toMatchObject({ revisados: 2, creados: 1, errores: 1 });
    // se anota sin gastar intentos: así pasa al final de la fila
    expect(w.actualizaciones[0]).toMatchObject({ llave: 'llave-1-0123456789', c: { estado: 'effi_pendiente', intentosEffi: 0, error: 'Shopify 500' } });
  });

  it('pide a la base un número acotado de pendientes', async () => {
    const w = mundo();
    await reintentarPendientes('dituti', w.deps, 7);
    expect(w.limites).toEqual([7, 7]);
  });
});
