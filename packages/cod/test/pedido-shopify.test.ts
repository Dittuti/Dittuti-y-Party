import { describe, expect, it } from 'vitest';
import { esContraentrega, ordenDesdeGraphql, pedidoDesdeOrden, ORDEN_PARA_EFFI, type OrdenShopify } from '../src/index.ts';

const m = (amount: string) => ({ shopMoney: { amount, currencyCode: 'COP' } });

/** Forma que devuelve Shopify para `ORDEN_PARA_EFFI`. */
const crudo = (extra: Record<string, unknown> = {}) => ({
  id: 'gid://shopify/Order/6012345678901', name: '#1077', tags: ['marca:partyqueen'], sourceName: 'web', displayFinancialStatus: 'PAID',
  cancelledAt: null, test: false, email: 'ana@example.com', phone: null, customAttributes: [], paymentGatewayNames: ['Mercado Pago'],
  customer: { firstName: 'Ana', lastName: 'Gómez', email: 'ana@example.com', phone: '+573001234567' },
  shippingAddress: { firstName: 'Ana', lastName: 'Gómez', phone: '+57 300 123 4567', address1: 'Cra 43 # 30 sur 10', address2: 'Apto 201', city: 'Envigado', provinceCode: 'ANT', countryCodeV2: 'CO' },
  shippingLines: { nodes: [{ title: 'Envío estándar', discountedPriceSet: m('12000.0') }] },
  lineItems: { nodes: [
    { quantity: 2, title: 'Globos x50', variant: { id: 'gid://shopify/ProductVariant/1' }, originalUnitPriceSet: m('25000.0'), totalDiscountSet: m('5000.0') },
    { quantity: 1, title: 'Velas', variant: { id: 'gid://shopify/ProductVariant/2' }, originalUnitPriceSet: m('10000.0'), totalDiscountSet: m('0.0') },
  ] },
  ...extra,
});

describe('orden de Shopify → pedido para Effi', () => {
  it('la consulta pide los campos que se usan', () => {
    for (const campo of ['displayFinancialStatus', 'tags', 'customAttributes', 'paymentGatewayNames', 'shippingAddress', 'shippingLines', 'originalUnitPriceSet', 'totalDiscountSet', 'variant', 'currentQuantity']) {
      expect(ORDEN_PARA_EFFI).toContain(campo);
    }
  });

  it('arma el pedido con precios, descuento por línea, envío y dirección', () => {
    const o = ordenDesdeGraphql(crudo())!;
    const p = pedidoDesdeOrden(o, 'partyqueen');
    expect(p).toMatchObject({
      marca: 'partyqueen', nombre: 'Ana', apellido: 'Gómez', telefono: '3001234567', email: 'ana@example.com',
      departamentoCodigo: 'ANT', ciudad: 'Envigado', direccion: 'Cra 43 # 30 sur 10', indicaciones: 'Apto 201', medioPago: 'en_linea',
      envio: { titulo: 'Envío estándar', valor: 12000 },
    });
    expect(p.lineas).toEqual([
      { variantId: 'gid://shopify/ProductVariant/1', cantidad: 2, precioUnitario: 25000, titulo: 'Globos x50', descuento: 5000 },
      { variantId: 'gid://shopify/ProductVariant/2', cantidad: 1, precioUnitario: 10000, titulo: 'Velas', descuento: 0 },
    ]);
  });

  it('un pedido contraentrega se arma con medio de pago contraentrega y su llave', () => {
    const o = ordenDesdeGraphql(crudo({ tags: ['CONTRAENTREGA', 'marca:partyqueen'], customAttributes: [{ key: 'llave_cod', value: 'llave-abc-1234567890' }] }))!;
    const p = pedidoDesdeOrden(o, 'partyqueen');
    expect(p.medioPago).toBe('contraentrega');
    expect(p.llave).toBe('llave-abc-1234567890');
  });

  it('si editaron el pedido, a Effi va solo lo que queda, con su parte del descuento', () => {
    const linea = (quantity: number, currentQuantity: number, n: number, descuento: string) => ({
      quantity, currentQuantity, title: `P${n}`, variant: { id: `gid://shopify/ProductVariant/${n}` }, originalUnitPriceSet: m('25000.0'), totalDiscountSet: m(descuento) });
    const lineas = (nodes: unknown[]) => pedidoDesdeOrden(ordenDesdeGraphql(crudo({ lineItems: { nodes } }))!, 'dituti').lineas;
    expect(lineas([linea(3, 2, 1, '10000.0'), linea(1, 0, 2, '0.0'), linea(1, 1, 3, '500.0')])).toEqual([
      { variantId: 'gid://shopify/ProductVariant/1', cantidad: 2, precioUnitario: 25000, titulo: 'P1', descuento: 6666.67 },
      { variantId: 'gid://shopify/ProductVariant/3', cantidad: 1, precioUnitario: 25000, titulo: 'P3', descuento: 500 },
    ]);
    // un producto borrado de la tienda no frena el pedido si ya lo habían quitado
    expect(lineas([linea(1, 1, 1, '0.0'), { ...linea(1, 0, 2, '0.0'), variant: null }])).toHaveLength(1);
    expect(() => lineas([linea(1, 0, 1, '0.0')])).toThrow(/sin líneas/);
  });

  it('sin dirección de envío, o con una línea sin variante, no se puede armar', () => {
    expect(() => pedidoDesdeOrden(ordenDesdeGraphql(crudo({ shippingAddress: null }))!, 'dituti')).toThrow(/direcci/i);
    const sinVariante = crudo();
    (sinVariante.lineItems.nodes[0] as { variant: unknown }).variant = null;
    expect(() => pedidoDesdeOrden(ordenDesdeGraphql(sinVariante)!, 'dituti')).toThrow(/variante/i);
  });

  it('envío en cero si el pedido no trae línea de envío', () => {
    const p = pedidoDesdeOrden(ordenDesdeGraphql(crudo({ shippingLines: { nodes: [] } }))!, 'dituti');
    expect(p.envio.valor).toBe(0);
  });

  it('devuelve null si Shopify no encontró el pedido', () => {
    expect(ordenDesdeGraphql(null)).toBeNull();
  });
});

describe('¿es un pedido contraentrega?', () => {
  const base = (): OrdenShopify => ordenDesdeGraphql(crudo())!;
  it('un pedido pagado en línea no lo es', () => expect(esContraentrega(base())).toBe(false));
  it('lo es por la etiqueta (sin importar mayúsculas)', () => {
    expect(esContraentrega({ ...base(), tags: ['contraentrega'] })).toBe(true);
  });
  it('lo es por la llave del formulario o por su origen', () => {
    expect(esContraentrega({ ...base(), customAttributes: [{ key: 'llave_cod', value: 'x' }] })).toBe(true);
    expect(esContraentrega({ ...base(), sourceName: 'formulario-cod' })).toBe(true);
  });
  it('lo es por la pasarela "Contraentrega" (la que pone orderCreate)', () => {
    expect(esContraentrega({ ...base(), paymentGatewayNames: ['Contraentrega'] })).toBe(true);
    expect(esContraentrega({ ...base(), paymentGatewayNames: ['Cash on Delivery (COD)'] })).toBe(true);
  });
});
