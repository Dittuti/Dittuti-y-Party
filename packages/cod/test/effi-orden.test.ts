import { describe, expect, it } from 'vitest';
import {
  ErrorConfigEffi, cuerpoOrdenEffi, fechaEntregaBogota, interpretarRespuestaOrdenEffi, llaveIdempotenciaEffi,
  type ConfigEffiTienda, type PedidoParaEffi,
} from '../src/index.ts';

// Campos y reglas verificados en la referencia pública de Effi (effi.com.co/public/js/app/api/api.js, `orden_v_crear`)
// y en la documentación del repo effi-system (modulos/02-integraciones/api-rest.md), diciembre de 2026.

const pedido: PedidoParaEffi = {
  llave: 'k', marca: 'partyqueen', nombre: 'Ana', apellido: 'Gómez', telefono: '3001234567', email: 'ana@example.com',
  departamentoCodigo: 'ANT', ciudad: 'Envigado', direccion: 'Cra 43 # 30 sur 10', indicaciones: 'Apto 201',
  lineas: [
    { variantId: 'v1', cantidad: 2, precioUnitario: 25000, titulo: 'Globos x50' },
    { variantId: 'v2', cantidad: 1, precioUnitario: 10000 },
  ],
  envio: { titulo: 'Envío contraentrega', valor: 12000 },
};
const orden = { id: 'gid://shopify/Order/6012345678901', name: '#1077' };
const cfg: ConfigEffiTienda = {
  sucursal: 3, bodega: 4, centroCostos: 7, cliente: 55, formaPagoContraentrega: 11, formaPagoEnLinea: 12, articuloFlete: 900,
  vendedor: 8, resolverCiudad: () => ({ idProvincia: 776, idCiudad: 12601 }), articuloDe: (v) => (v === 'v1' ? '101' : '102'),
  ahora: () => new Date('2026-12-14T15:00:00Z'),
};

describe('cuerpo de POST api/orden_v', () => {
  it('lleva la cabecera completa que exige Effi', () => {
    const c = cuerpoOrdenEffi(pedido, orden, cfg);
    expect(c).toMatchObject({
      idempotency_key: 'dpq-partyqueen-6012345678901', action: 1, sucursal: 3, bodega: 4, centro_costos: 7, fecha_entrega: '2026-12-14',
      divisa: 'COP', trm: 1, cliente: 55, vendedor: 8,
      id_pais_cliente: 47, id_provincia_cliente: 776, id_ciudad_cliente: 12601,
      direccion_cliente: 'Cra 43 # 30 sur 10', referencia_cliente: 'Apto 201',
    });
  });

  it('manda conceptos como arreglos paralelos del mismo largo, con envío como un concepto más', () => {
    const c = cuerpoOrdenEffi(pedido, orden, cfg);
    expect(c.articulo).toEqual([101, 102, 900]);
    expect(c.descripcion).toEqual(['Globos x50', 'Artículo 102', 'Envío contraentrega']);
    expect(c.cantidad).toEqual([2, 1, 1]);
    expect(c.precio).toEqual([25000, 10000, 12000]);
    expect(c.descuento).toEqual([0, 0, 0]);
    expect(c.gift).toEqual([0, 0, 0]);
    for (const k of ['articulo', 'descripcion', 'cantidad', 'precio', 'descuento', 'gift'] as const) expect(c[k]).toHaveLength(3);
  });

  it('no inventa campos que la API no tiene (nada de cliente_nombre ni valor_envio)', () => {
    const c = cuerpoOrdenEffi(pedido, orden, cfg) as Record<string, unknown>;
    for (const k of ['cliente_nombre', 'cliente_telefono', 'cliente_email', 'valor_envio']) expect(c).not.toHaveProperty(k);
  });

  it('la forma de pago es el id numérico de Effi y su valor suma el total de la orden', () => {
    const c = cuerpoOrdenEffi(pedido, orden, cfg);
    expect(c.t_forma_pago).toEqual([11]);
    expect(c.valor_forma_pago).toEqual([72000]); // 2×25000 + 10000 + 12000
  });

  it('pagado en línea usa la otra forma de pago', () => {
    const c = cuerpoOrdenEffi({ ...pedido, medioPago: 'en_linea' }, orden, cfg);
    expect(c.t_forma_pago).toEqual([12]);
    expect(c.observacion).toMatch(/pagado en línea/i);
  });

  it('envío gratis no agrega concepto ni exige artículo de flete', () => {
    const c = cuerpoOrdenEffi({ ...pedido, envio: { titulo: 'Gratis', valor: 0 } }, orden, { ...cfg, articuloFlete: undefined });
    expect(c.articulo).toEqual([101, 102]);
    expect(c.valor_forma_pago).toEqual([60000]);
  });

  it('con envío pagado pero sin artículo de flete configurado falla con un mensaje claro', () => {
    expect(() => cuerpoOrdenEffi(pedido, orden, { ...cfg, articuloFlete: null })).toThrow(ErrorConfigEffi);
    expect(() => cuerpoOrdenEffi(pedido, orden, { ...cfg, articuloFlete: null })).toThrow(/flete/i);
  });

  it('el descuento de una línea es el valor total de esa línea y baja el total a pagar', () => {
    const c = cuerpoOrdenEffi({ ...pedido, medioPago: 'en_linea', lineas: [{ ...pedido.lineas[0]!, descuento: 5000 }, pedido.lineas[1]!] }, orden, cfg);
    expect(c.descuento).toEqual([5000, 0, 0]);
    expect(c.valor_forma_pago).toEqual([67000]);
  });

  it('redondea el dinero a 2 decimales', () => {
    const c = cuerpoOrdenEffi({ ...pedido, lineas: [{ variantId: 'v1', cantidad: 3, precioUnitario: 3333.335 }], envio: { titulo: 'E', valor: 0 } }, orden, cfg);
    expect(c.valor_forma_pago).toEqual([10000.01]);
  });

  it('la fecha de entrega se cuenta en hora de Bogotá y suma los días configurados', () => {
    // 03:30 UTC del día 15 son las 22:30 del 14 en Bogotá
    expect(fechaEntregaBogota(new Date('2026-12-15T03:30:00Z'), 0)).toBe('2026-12-14');
    expect(fechaEntregaBogota(new Date('2026-12-15T03:30:00Z'), 3)).toBe('2026-12-17');
    expect(cuerpoOrdenEffi(pedido, orden, { ...cfg, diasEntrega: 2 }).fecha_entrega).toBe('2026-12-16');
  });

  it('la observación conserva los datos del comprador (el cliente de Effi es genérico) y respeta el máximo de 1020', () => {
    const c = cuerpoOrdenEffi(pedido, orden, cfg);
    expect(c.observacion).toContain('#1077');
    expect(c.observacion).toContain('Ana Gómez');
    expect(c.observacion).toContain('3001234567');
    expect(c.observacion).toContain('ana@example.com');
    const larga = cuerpoOrdenEffi({ ...pedido, indicaciones: 'x'.repeat(2000) }, orden, cfg);
    expect(larga.observacion.length).toBeLessThanOrEqual(1020);
  });

  it('falla si falta una pieza de configuración y las nombra todas', () => {
    const e = (() => { try { cuerpoOrdenEffi(pedido, orden, { ...cfg, cliente: null, centroCostos: undefined, formaPagoContraentrega: null }); } catch (x) { return x as ErrorConfigEffi; } })();
    expect(e).toBeInstanceOf(ErrorConfigEffi);
    expect(e!.message).toMatch(/cliente/);
    expect(e!.message).toMatch(/centro de costos/i);
    expect(e!.message).toMatch(/forma de pago/i);
  });

  it('falla si no hay cruce de ciudad o de artículo', () => {
    expect(() => cuerpoOrdenEffi(pedido, orden, { ...cfg, resolverCiudad: () => null })).toThrow(/Ciudad/);
    expect(() => cuerpoOrdenEffi(pedido, orden, { ...cfg, articuloDe: () => null })).toThrow(/artículo/i);
    expect(() => cuerpoOrdenEffi(pedido, orden, { ...cfg, articuloDe: () => 'ABC' })).toThrow(/artículo/i);
  });
});

describe('llave de idempotencia de Effi', () => {
  const valida = /^[A-Za-z0-9.\-_:]{8,36}$/;
  it('cumple el formato (8 a 36 caracteres) y es estable', () => {
    const k = llaveIdempotenciaEffi('partyqueen', 'gid://shopify/Order/6012345678901');
    expect(k).toMatch(valida);
    expect(k).toBe(llaveIdempotenciaEffi('partyqueen', 'gid://shopify/Order/6012345678901'));
  });
  it('si el id es larguísimo lo acorta sin perder unicidad', () => {
    const a = llaveIdempotenciaEffi('partyqueen', 'gid://shopify/Order/60123456789012345678901234');
    const b = llaveIdempotenciaEffi('partyqueen', 'gid://shopify/Order/60123456789012345678901235');
    expect(a).toMatch(valida);
    expect(b).toMatch(valida);
    expect(a).not.toBe(b);
  });
  it('rechaza ids que no son numéricos', () => {
    expect(() => llaveIdempotenciaEffi('dituti', 'gid://shopify/Order/abc')).toThrow();
  });
});

describe('respuesta de Effi al crear la orden', () => {
  it('201 es éxito y trae la transacción', () => {
    const r = interpretarRespuestaOrdenEffi({
      status: 201, ok: true, respuesta: { ok: true, data: { sucursal: 3, id: 1250, prefijo: 'OV', id_transaccion: 'OV-1250', total: '72000.0000' } },
    });
    expect(r).toMatchObject({ ok: true, duplicada: false, ordenId: 1250, sucursal: 3, transaccion: 'OV-1250' });
  });
  it('409 (misma idempotency_key) cuenta como éxito: la orden ya existe', () => {
    const r = interpretarRespuestaOrdenEffi({
      status: 409, ok: false, respuesta: { ok: false, mensaje: 'Esta petición ya fue procesada: transacción OV-1250', data: { sucursal: 3, id: 1250, id_transaccion: 'OV-1250' } },
    });
    expect(r).toMatchObject({ ok: true, duplicada: true, ordenId: 1250, transaccion: 'OV-1250' });
  });
  it('409 sin los datos estructurados saca el número del mensaje; si no puede, igual es éxito sin id', () => {
    expect(interpretarRespuestaOrdenEffi({ status: 409, ok: false, respuesta: { ok: false, mensaje: 'Ya creada: OV-77' } }))
      .toMatchObject({ ok: true, duplicada: true, transaccion: 'OV-77', ordenId: 77 });
    const r = interpretarRespuestaOrdenEffi({ status: 409, ok: false, respuesta: { ok: false, mensaje: 'duplicado' } });
    expect(r).toMatchObject({ ok: true, duplicada: true });
    expect(r.ordenId).toBeUndefined();
  });
  it('un 400 o 500 no es éxito y conserva el mensaje', () => {
    const r400 = interpretarRespuestaOrdenEffi({ status: 400, ok: false, respuesta: { ok: false, mensaje: 'El campo Cliente es obligatorio.' } });
    expect(r400).toMatchObject({ ok: false, error: 'El campo Cliente es obligatorio.' });
    expect(interpretarRespuestaOrdenEffi({ status: 500, ok: false, respuesta: { texto: 'boom' } }).ok).toBe(false);
  });
  it('un 201 que no trae ok:true no se da por bueno', () => {
    expect(interpretarRespuestaOrdenEffi({ status: 201, ok: false, respuesta: { ok: false, mensaje: 'x' } }).ok).toBe(false);
  });
});
