import { describe, expect, it } from 'vitest';
import { enviarOrdenAEffi, normalizarCiudad, type DepsEnvioEffi, type FilaTiendaEffi, type PedidoParaEffi } from '../src/index.ts';

const tienda: FilaTiendaEffi = {
  marca: 'partyqueen', cuenta_effi: 'CUENTA_CO', effi_sucursal: 1, effi_bodega: 2, effi_cliente: 55, effi_centro_costos: 7,
  effi_forma_pago_cod: 11, effi_forma_pago_linea: 12, effi_articulo_flete: 900, effi_vendedor: null, effi_dias_entrega: 0, effi_pais: 47,
};
const pedido: PedidoParaEffi = {
  llave: 'k', marca: 'partyqueen', nombre: 'Ana', apellido: 'Gómez', telefono: '3001234567', departamentoCodigo: 'ANT', ciudad: 'Medellín',
  direccion: 'Cra 1 # 2-3', lineas: [{ variantId: 'gid://shopify/ProductVariant/1', cantidad: 1, precioUnitario: 1000 }], envio: { titulo: 'Envío', valor: 500 },
  medioPago: 'en_linea',
};
const orden = { id: 'gid://shopify/Order/77', name: '#1' };

function fakes(sobre: Partial<DepsEnvioEffi> = {}) {
  const posts: { apiKey: string; cuerpo: Record<string, unknown> }[] = [];
  const consultasCiudad: string[] = [];
  const deps: DepsEnvioEffi = {
    apiKey: async () => 'KEY',
    articulos: async () => [{ variant_id: 'gid://shopify/ProductVariant/1', effi_articulo: '101' }],
    ciudad: async (d, c) => { consultasCiudad.push(`${d}|${c}`); return { id_provincia: 776, id_ciudad: 12601 }; },
    postOrden: async (apiKey, cuerpo) => { posts.push({ apiKey, cuerpo }); return { status: 201, ok: true, respuesta: { ok: true, data: { sucursal: 1, id: 9, id_transaccion: 'OV-9' } } }; },
    ahora: () => new Date('2026-12-14T15:00:00Z'),
    ...sobre,
  };
  return { deps, posts, consultasCiudad };
}

describe('enviarOrdenAEffi', () => {
  it('arma el cuerpo con la configuración de la tienda y lo manda con la API key de la cuenta', async () => {
    const { deps, posts, consultasCiudad } = fakes();
    const r = await enviarOrdenAEffi(tienda, pedido, orden, deps);
    expect(r).toMatchObject({ ok: true, duplicada: false, ordenId: 9, sucursal: 1, transaccion: 'OV-9' });
    expect(posts).toHaveLength(1);
    expect(posts[0]!.apiKey).toBe('KEY');
    expect(posts[0]!.cuerpo).toMatchObject({ sucursal: 1, bodega: 2, cliente: 55, centro_costos: 7, t_forma_pago: [12], articulo: [101, 900] });
    expect(consultasCiudad).toEqual(['ANT|medellin']);
  });

  it('un 409 (ya estaba creada) es éxito y no pide nada más', async () => {
    const { deps } = fakes({ postOrden: async () => ({ status: 409, ok: false, respuesta: { ok: false, mensaje: 'ya creada OV-9' } }) });
    expect(await enviarOrdenAEffi(tienda, pedido, orden, deps)).toMatchObject({ ok: true, duplicada: true, ordenId: 9 });
  });

  it('un rechazo de Effi devuelve ok:false con su mensaje, para reintentar', async () => {
    const { deps } = fakes({ postOrden: async () => ({ status: 400, ok: false, respuesta: { ok: false, mensaje: 'Sin existencias' } }) });
    const r = await enviarOrdenAEffi(tienda, pedido, orden, deps);
    expect(r).toMatchObject({ ok: false, error: 'Sin existencias' });
    expect(r.porConfiguracion).toBeFalsy();
  });

  it('una caída de red no es un error de configuración', async () => {
    const { deps } = fakes({ postOrden: async () => { throw new Error('ECONNRESET'); } });
    const r = await enviarOrdenAEffi(tienda, pedido, orden, deps);
    expect(r).toMatchObject({ ok: false });
    expect(r.porConfiguracion).toBeFalsy();
    expect(r.error).toContain('ECONNRESET');
  });

  it('si falta configuración o un cruce, no llama a Effi y lo marca "por configuración"', async () => {
    for (const [t, sobre] of [
      [{ ...tienda, cuenta_effi: null }, {}],
      [{ ...tienda, effi_cliente: null }, {}],
      [tienda, { apiKey: async () => null }],
      [tienda, { ciudad: async () => null }],
      [tienda, { articulos: async () => [] }],
    ] as [FilaTiendaEffi, Partial<DepsEnvioEffi>][]) {
      const { deps, posts } = fakes(sobre);
      const r = await enviarOrdenAEffi(t, pedido, orden, deps);
      expect(r.ok).toBe(false);
      expect(r.porConfiguracion).toBe(true);
      expect(posts).toHaveLength(0);
    }
  });
});

describe('normalizarCiudad', () => {
  it('quita tildes, mayúsculas y espacios de más', () => {
    expect(normalizarCiudad('  Medellín ')).toBe('medellin');
    expect(normalizarCiudad('BOGOTÁ  D.C.')).toBe('bogota');
  });
});
