import { describe, expect, it } from 'vitest';
import { EffiClient, articuloDeEffi, fechaEffi, repartirTotal, sincronizarVentas, ventaDeEffi, movimientoDeEffi, type Articulo, type Venta } from '../src/index.ts';

const remision = (extra: Record<string, unknown> = {}) => ({
  id: 12555, sucursal: 1, fecha_trans: '2026-12-21 01:41:32', estado: 'Pendiente de facturar', vigente: 1, total: '70000.0000', nombre_ecommerce: null,
  nombre_cliente: 'Persona Ficticia', telefono_cliente: '3000000000', email_cliente: 'ficticia@example.com', direccion_cliente: 'Calle 1', dni_cliente: '123',
  lista_detalles: [{ articulo: 735, descripcion: 'Cepillo', cantidad: '10.000', p_venta: '3500.0000', descuento: '0.0000' },
    { articulo: 9, descripcion: 'Base', cantidad: '1.000', p_venta: '40000.0000', descuento: '5000.0000' }],
  ...extra,
});

describe('ventas de Effi', () => {
  it('convierte la fecha de Effi (UTC sin zona) y rechaza lo que no es fecha', () => {
    expect(fechaEffi('2026-12-21 01:41:32')).toBe('2026-12-21T01:41:32Z');
    for (const x of [null, '', '0000-00-00 00:00:00', 'ayer']) expect(fechaEffi(x)).toBeNull();
  });

  it('no deja pasar ningún dato del comprador', () => {
    const s = JSON.stringify(ventaDeEffi('remision', remision()));
    for (const dato of ['Ficticia', '3000000000', 'example.com', 'Calle 1', '"123"']) expect(s).not.toContain(dato);
  });

  it('reparte el total por línea ya con descuento', () => {
    const v = ventaDeEffi('remision', remision())!;
    expect(v.lineas.map((l) => [l.articulo, l.cantidad, l.valor])).toEqual([[735, 10, 35000], [9, 1, 35000]]);
    expect(v).toMatchObject({ vigente: true, canal: null, remision_id: null, total: 70000 });
  });

  it('la suma del reparto siempre da el total, con impuestos, centavos o precios en cero', () => {
    for (const [total, netos] of [[100, [1, 1, 1]], [119, [50, 50]], [10, [0, 0, 0]], [99.99, [33, 33, 34]], [0, [5, 5]]] as const) {
      expect(repartirTotal(total, [...netos]).reduce((a, b) => a + b, 0)).toBeCloseTo(total, 6);
    }
    expect(repartirTotal(100, [])).toEqual([]);
  });

  it('una orden trae su remisión; una fila sin número o sin total se descarta', () => {
    expect(ventaDeEffi('orden', remision({ sucursal_remision_v: 1, id_remision_v: '900', vigente: '0' }))).toMatchObject({ remision_id: 900, vigente: false });
    expect(ventaDeEffi('orden', remision({ id: null }))).toBeNull();
    expect(ventaDeEffi('orden', remision({ total: '' }))).toBeNull();
  });

  it('un artículo sin marca queda con marca nula', () => {
    expect(articuloDeEffi({ id: '5', descripcion: ' Flete ', nombre_marca: '', stock_empresa: '3.000' }))
      .toEqual({ id: 5, descripcion: 'Flete', referencia: null, marca_effi: null, stock: 3, vigente: true });
  });

  it('pagina, parte el rango en 30 días, usa desde/hasta y trae primero el catálogo', async () => {
    const urls: string[] = [];
    const fetch = (async (u: string) => {
      urls.push(u);
      const url = new URL(u), articulo = url.pathname.endsWith('articulo');
      const data = articulo ? [{ id: 735, descripcion: 'Cepillo', nombre_marca: 'DITTUTI' }] : [remision(), { id: null }];
      return new Response(JSON.stringify({ ok: true, data, paginacion: { total: 1, total_paginas: articulo ? 2 : 1 } }));
    }) as unknown as typeof globalThis.fetch;
    const ventas: Venta[] = [], articulos: Articulo[] = [];
    const listo: number[][] = [];
    const r = await sincronizarVentas(new EffiClient({ apiKey: 'k', fetch, sleep: async () => {} }),
      { tzOffsetMin: -300, dias: 60, conArticulos: true, ahora: Date.parse('2026-12-21T12:00:00Z') },
      { guardarVentas: async (f) => ventas.push(...f) && f.length, guardarMovimientos: async (f) => f.length, guardarArticulos: async (f) => articulos.push(...f) && f.length,
        catalogoListo: async (n) => { listo.push([n, ventas.length]); } });
    expect(listo).toEqual([[2, 0]]); // avisa antes de leer las ventas: si se acaba el tiempo, el catálogo ya cuenta
    expect(r).toEqual({ articulos: 2, ordenes: 2, remisiones: 2, facturas: 2, movimientos: 0, ilegibles: 10 });
    expect(urls.map((u) => new URL(u).pathname.split('/').pop())).toEqual(['articulo', 'articulo', 'orden_v', 'orden_v', 'remision_v', 'remision_v', 'factura_v', 'factura_v', 'trazabilidad_dinero', 'trazabilidad_dinero']);
    expect(new URL(urls[2]!).searchParams.get('desde')).toBe('2026-10-22 07:00:00');
    expect(urls.every((u) => u.includes('fecha_desde') === u.includes('trazabilidad_dinero'))).toBe(true);
    expect(new Set(ventas.map((v) => v.tipo))).toEqual(new Set(['orden', 'remision', 'factura']));
  });

  it('una remisión facturada apunta a su factura y guarda ciudad, vendedor y saldo', () => {
    const f = remision({ nombre_ciudad: 'Envigado', nombre_vendedor: 'Vendedora', pdte_cobro: '500.0', sucursal_factura_v: '1', id_factura_v: '77' });
    expect(ventaDeEffi('remision', f)).toMatchObject({ ciudad: 'Envigado', vendedor: 'Vendedora', por_cobrar: 500, factura_sucursal: 1, factura_id: 77 });
    expect(ventaDeEffi('factura', f)).toMatchObject({ tipo: 'factura', factura_id: null });
  });

  it('un movimiento guarda el banco o la caja, nunca el tercero ni el número de cuenta', () => {
    const f = { id: 5, fecha_real: '2026-12-14', total: '917600.00', credito_debito: 0, nombre_t_trans: 'REMISIÓN DE VENTA', tipo_medio_pago: 'Transferencia bancaria',
      nombre_banco: 'BANCOLOMBIA', nombre_caja: 'PAMT', numero_cuenta: '99887766', nombre_tercero: 'Persona Ficticia' };
    expect(movimientoDeEffi(f)).toEqual({ id: 5, fecha: '2026-12-14', valor: 917600, entra: false, tipo: 'REMISIÓN DE VENTA', medio: 'Transferencia bancaria', lugar: 'BANCOLOMBIA' });
    expect(movimientoDeEffi({ ...f, nombre_banco: '', credito_debito: 1 })).toMatchObject({ lugar: 'PAMT', entra: true });
    expect(movimientoDeEffi({ ...f, fecha_real: '0000-00-00' })).toBeNull();
  });
});
