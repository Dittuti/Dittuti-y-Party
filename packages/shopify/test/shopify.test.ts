import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  INVENTORY_SET, ShopifyAdmin, aplicarInventario, disponiblesEnTienda, clasificarErroresInventario, ShopifyError, accionParaEstado, etiquetasConEstado, planInventario, stockEffiDeArticulos, totalPedido,
  variablesInventorySet, variablesOrderCreate, verificarWebhookShopify, type PedidoCod,
} from '../src/index.ts';

const pedido: PedidoCod = {
  llave: 'llave-prueba-123456', marca: 'partyqueen', nombre: 'Ana', apellido: 'Gómez', telefono: '3001234567',
  departamentoCodigo: 'ANT', ciudad: 'Envigado', direccion: 'Cra 43 # 30 sur 10', indicaciones: 'Apto 201',
  lineas: [{ variantId: 'gid://shopify/ProductVariant/1', cantidad: 2, precioUnitario: 25000 }],
  envio: { titulo: 'Envío contraentrega', valor: 12000 }, atribucion: { utm_source: 'meta' },
};

describe('pedido contraentrega', () => {
  it('suma líneas y envío', () => expect(totalPedido(pedido)).toBe(62000));
  it('arma orderCreate pendiente de pago, con etiqueta y transacción por el total', () => {
    const v = variablesOrderCreate(pedido);
    expect(v.order.financialStatus).toBe('PENDING');
    expect(v.order.tags).toEqual(['CONTRAENTREGA', 'marca:partyqueen']);
    expect(v.order.shippingAddress.countryCode).toBe('CO');
    expect(v.order.transactions[0]!.amountSet.shopMoney).toEqual({ amount: '62000.00', currencyCode: 'COP' });
    expect(v.order.customAttributes).toContainEqual({ key: 'llave_cod', value: 'llave-prueba-123456' });
    expect(v.options.inventoryBehaviour).toBe('DECREMENT_OBEYING_POLICY');
    expect(v.options.sendReceipt).toBe(false);
  });
});

describe('webhook de Shopify', () => {
  const cuerpo = '{"id":1}';
  const firma = createHmac('sha256', 'secreto').update(cuerpo).digest('base64');
  it('acepta la firma de referencia y rechaza alterada', async () => {
    expect(await verificarWebhookShopify(cuerpo, firma, 'secreto')).toBe(true);
    expect(await verificarWebhookShopify(cuerpo + ' ', firma, 'secreto')).toBe(false);
    expect(await verificarWebhookShopify(cuerpo, null, 'secreto')).toBe(false);
  });
});

describe('estado de Effi → Shopify', () => {
  it('entregado marca pagado y devolución cancela', () => {
    expect(accionParaEstado('ENTREGADO')).toMatchObject({ marcarPagado: true, eventoEnvio: 'DELIVERED' });
    expect(accionParaEstado('DEVOLUCION').cancelar).toBe(true);
  });
  it('deja una sola etiqueta effi:*', () => {
    expect(etiquetasConEstado(['CONTRAENTREGA', 'effi:pendiente'], 'EN_TRANSITO')).toEqual(['CONTRAENTREGA', 'effi:en-transito']);
  });
});

describe('inventario Effi → Shopify', () => {
  it('solo cambia lo distinto, pasa negativos a 0 y reporta lo que no cruza', () => {
    const plan = planInventario(
      [{ articulo: '101', stock: 5 }, { articulo: '102', stock: -3 }, { articulo: '103', stock: 7 }],
      [
        { articulo: '101', sku: 'PQ-001', inventoryItemId: 'i1', disponible: 5 },
        { articulo: '102', sku: 'PQ-002', inventoryItemId: 'i2', disponible: 4 },
        { articulo: '999', sku: 'PQ-009', inventoryItemId: 'i9', disponible: 1 },
      ],
      'loc',
    );
    expect(plan.cambios).toEqual([{ inventoryItemId: 'i2', locationId: 'loc', quantity: 0, sku: 'PQ-002', antes: 4 }]);
    expect(plan.sinCruce).toEqual(['PQ-009']);
    expect(variablesInventorySet(plan, 'clave-1').input.quantities).toHaveLength(1);
  });
  it('cruza por el artículo de Effi y no por el SKU: los colores que comparten referencia no se mezclan', () => {
    const plan = planInventario(
      stockEffiDeArticulos([{ id: 348, stock_empresa: 15 }, { id: 349, stock_empresa: 16 }], {}),
      [
        { articulo: '348', sku: '17062', inventoryItemId: 'amarillo', disponible: 0 },
        { articulo: '349', sku: '17062', inventoryItemId: 'azul', disponible: 0 },
        { articulo: null, sku: '348', inventoryItemId: 'sin-asignar', disponible: 8 },
      ],
      'loc',
    );
    expect(plan.cambios.map((c) => [c.inventoryItemId, c.quantity])).toEqual([['amarillo', 15], ['azul', 16]]);
    expect(plan.sinCruce).toEqual(['348']);
  });
  // `GET api/articulo` devuelve `lista_stock_bodegas` (no `stock_bodegas`) y `stock_empresa` como total de toda la empresa.
  it('toma el stock de la bodega de la tienda (y la sucursal) y no el de toda la empresa', () => {
    const filas = [
      { id: 101, referencia: 'pq-001', stock_empresa: 40, lista_stock_bodegas: [
        { sucursal: 1, bodega: 2, stock: 5 }, { sucursal: 1, bodega: 3, stock: 30 }, { sucursal: 2, bodega: 2, stock: 5 }] },
      { id: 102, referencia: '', stock_empresa: 7, lista_stock_bodegas: [{ sucursal: 1, bodega: 3, stock: 7 }] },
      { id: 103, referencia: 'PQ-003', stock_empresa: '12', lista_stock_bodegas: [] },
    ];
    expect(stockEffiDeArticulos(filas, { sucursal: 1, bodega: 2 })).toEqual([
      { articulo: '101', stock: 5 }, { articulo: '102', stock: 0 }, { articulo: '103', stock: 0 },
    ]);
    // sin bodega configurada se usa el total de la empresa
    expect(stockEffiDeArticulos(filas, {}).map((x) => x.stock)).toEqual([40, 7, 12]);
  });
  it('un cambio obsoleto (otro lo modificó mientras tanto) no es un error: se corrige en el próximo ciclo', () => {
    const r = clasificarErroresInventario([
      { code: 'CHANGE_FROM_QUANTITY_STALE', field: ['input', 'quantities', '0'], message: 'x' },
      { code: 'INVALID_QUANTITY_TOO_HIGH', field: ['input', 'quantities', '1'], message: 'y' },
    ]);
    expect(r.obsoletos).toBe(1);
    expect(r.graves).toHaveLength(1);
    expect(r.graves[0]!.code).toBe('INVALID_QUANTITY_TOO_HIGH');
    expect(clasificarErroresInventario(undefined)).toEqual({ obsoletos: 0, graves: [] });
  });
  it('lo borrado de Shopify o sin inventario en la ubicación no cuenta como existencia 0', () => {
    const m = disponiblesEnTienda([null, { id: 'i1', inventoryLevel: null }, { id: 'i2', inventoryLevel: { quantities: [{ quantity: 3 }] } }]);
    expect([...m]).toEqual([['i2', 3]]);
  });
  it('un artículo rechazado se aparta y los demás del lote y de los lotes siguientes se aplican', async () => {
    const cambios = ['A', 'B', 'C', 'D', 'E'].map((sku) => ({ sku, inventoryItemId: `i${sku}`, locationId: 'loc', quantity: 1, antes: 0 }));
    const lotes: string[] = [];
    const malos: Record<string, string> = { B: 'INVALID_INVENTORY_ITEM', E: 'CHANGE_FROM_QUANTITY_STALE' };
    const r = await aplicarInventario({ cambios, sinCruce: [] }, async (l) => {
      lotes.push(l.cambios.map((x) => x.sku).join(''));
      return l.cambios.flatMap((x, n) => (malos[x.sku] ? [{ code: malos[x.sku]!, field: ['input', 'quantities', String(n), 'inventoryItemId'], message: 'no' }] : []));
    }, 3);
    expect(lotes).toEqual(['ABC', 'AC', 'DE', 'D']);
    expect(r).toEqual({ aplicados: 3, obsoletos: 1, fallas: ['B: INVALID_INVENTORY_ITEM no'] });
  });
  it('un error que no señala artículo, o una caída, no repite el lote sin fin ni frena el siguiente', async () => {
    const cambios = ['A', 'B', 'C'].map((sku) => ({ sku, inventoryItemId: `i${sku}`, locationId: 'loc', quantity: 1, antes: 0 }));
    let n = 0;
    const r = await aplicarInventario({ cambios, sinCruce: [] }, async () => {
      n++;
      if (n === 1) return [{ code: 'INVALID_REASON', field: ['input', 'reason'], message: 'razón' }];
      if (n === 2) throw new Error('Shopify HTTP 503');
      return [];
    }, 1);
    expect(n).toBe(3);
    expect(r).toEqual({ aplicados: 1, obsoletos: 0, fallas: ['INVALID_REASON razón', 'Shopify HTTP 503'] });
  });
  // Verificado en shopify.dev (2026-10): desde 2026-04 cada cantidad lleva `changeFromQuantity` (o null) y la mutación exige
  // la directiva @idempotent; `ignoreCompareQuantity` ya no existe.
  it('cumple la firma de inventorySetQuantities de 2026-04 en adelante', () => {
    const plan = planInventario([{ articulo: '7', stock: 9 }], [{ articulo: '7', sku: 'A', inventoryItemId: 'i1', disponible: 4 }], 'loc');
    const v = variablesInventorySet(plan, 'clave-1');
    expect(v.input.quantities).toEqual([{ inventoryItemId: 'i1', locationId: 'loc', quantity: 9, changeFromQuantity: 4 }]);
    expect(v.input).not.toHaveProperty('ignoreCompareQuantity');
    expect(v.idempotencyKey).toBe('clave-1');
    expect(INVENTORY_SET).toContain('$idempotencyKey: String!');
    expect(INVENTORY_SET).toContain('@idempotent(key: $idempotencyKey)');
  });
});

describe('ShopifyAdmin', () => {
  const tokenFijo = { obtener: async () => 'x', renovar: async () => 'x' };
  const crear = (respuestas: Response[]) => {
    const llamadas: RequestInit[] = [];
    const admin = new ShopifyAdmin({
      tienda: 'prueba.myshopify.com', token: tokenFijo, version: '2026-10', sleep: async () => {},
      fetch: (async (_u: string, init: RequestInit) => { llamadas.push(init); return respuestas.shift()!; }) as typeof fetch,
    });
    return { admin, llamadas };
  };
  it('reintenta 429 y devuelve data', async () => {
    const { admin, llamadas } = crear([new Response('', { status: 429 }), Response.json({ data: { shop: { name: 'x' } } })]);
    expect(await admin.graphql('{ shop { name } }')).toEqual({ shop: { name: 'x' } });
    expect(llamadas).toHaveLength(2);
  });
  it('lanza con errors de GraphQL', async () => {
    const { admin } = crear([Response.json({ errors: [{ message: 'Field x does not exist' }] })]);
    await expect(admin.graphql('{ x }')).rejects.toBeInstanceOf(ShopifyError);
  });
  it('rechaza dominios que no son myshopify', () => {
    expect(() => new ShopifyAdmin({ tienda: 'dittuti.com', token: tokenFijo, version: '2026-10' })).toThrow();
  });
});
