import { describe, expect, it } from 'vitest';
import { normalizarCelular, procesarPedidoCod, validarFormulario, type DepsCod, type RegistroPedido } from '../src/index.ts';

const base = {
  llave: 'abcdefghijklmnop1234', marca: 'dituti', nombre: 'Ana', apellido: 'Gómez', telefono: '+57 300 123 4567',
  departamento: 'ant', ciudad: 'Envigado', direccion: 'Cra 43 # 30 sur 10', lineas: [{ variantId: '111', cantidad: 1 }],
  atribucion: { utm_source: 'meta', otra: 'x' },
};

describe('validación', () => {
  it('normaliza celulares colombianos', () => {
    expect(normalizarCelular('+57 300-123-4567')).toBe('3001234567');
    expect(normalizarCelular('6041234567')).toBeNull();
  });
  it('acepta un formulario correcto y limpia la atribución', () => {
    const r = validarFormulario(base);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.datos.departamento).toBe('ANT');
      expect(r.datos.lineas[0]!.variantId).toBe('gid://shopify/ProductVariant/111');
      expect(r.datos.atribucion).toEqual({ utm_source: 'meta' });
    }
  });
  it('rechaza bots, cantidades raras y direcciones sin número', () => {
    expect(validarFormulario({ ...base, sitio_web: 'spam' }).ok).toBe(false);
    const r = validarFormulario({ ...base, direccion: 'mi casa', lineas: [{ variantId: '1', cantidad: 50 }] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errores).sort()).toEqual(['direccion', 'lineas']);
  });
});

function depsFalsas(opciones: { effiFalla?: boolean; effiConfig?: boolean; shopifyFalla?: boolean; agotado?: boolean } = {}) {
  const guardados: RegistroPedido[] = [];
  const creados: unknown[] = [];
  const reservadas = new Set<string>();
  const deps: DepsCod = {
    buscarPorLlave: async (l) => guardados.find((g) => g.llave === l && g.shopifyNombre) ?? null,
    reservar: async (l) => {
      const libre = !reservadas.has(l) || guardados.some((g) => g.llave === l && g.estado === 'error' && !g.shopifyId);
      reservadas.add(l);
      return libre;
    },
    guardar: async (r) => { guardados.push(r); },
    cotizar: async (ids) => ids.map((variantId) => ({ variantId, precio: 20000, disponible: !opciones.agotado, titulo: 'Globos x50' })),
    envio: () => ({ titulo: 'Envío', valor: 10000 }),
    crearPedidoShopify: async (p) => {
      if (opciones.shopifyFalla) throw new Error('caído');
      creados.push(p);
      return { id: 'gid://shopify/Order/9', name: '#1009' };
    },
    crearOrdenEffi: async () => (opciones.effiFalla
      ? { ok: false, respuesta: { ok: false, mensaje: 'x' }, porConfiguracion: opciones.effiConfig }
      : { ok: true, respuesta: { ok: true }, ordenId: 21, sucursal: 3 }),
  };
  return { deps, guardados, creados };
}

describe('procesarPedidoCod', () => {
  it('crea en Shopify con el precio del servidor y luego en Effi', async () => {
    const { deps, guardados, creados } = depsFalsas();
    const r = await procesarPedidoCod({ ...base, lineas: [{ variantId: '111', cantidad: 2, precio: 1 }] }, deps);
    expect(r).toEqual({ status: 200, cuerpo: { ok: true, pedido: '#1009' } });
    expect((creados[0] as { lineas: { precioUnitario: number }[] }).lineas[0]!.precioUnitario).toBe(20000);
    expect((creados[0] as { lineas: { titulo: string }[] }).lineas[0]!.titulo).toBe('Globos x50');
    expect(guardados.at(-1)!.estado).toBe('creado');
  });
  it('no duplica con la misma llave', async () => {
    const { deps, creados } = depsFalsas();
    await procesarPedidoCod(base, deps);
    const r = await procesarPedidoCod(base, deps);
    expect(r.cuerpo).toMatchObject({ ok: true, repetido: true });
    expect(creados).toHaveLength(1);
  });
  it('si Effi falla, el pedido queda en Shopify y marcado effi_pendiente', async () => {
    const { deps, guardados } = depsFalsas({ effiFalla: true });
    expect((await procesarPedidoCod(base, deps)).status).toBe(200);
    expect(guardados.at(-1)!.estado).toBe('effi_pendiente');
  });
  it('guarda el id de la orden de Effi (con él se cruza la guía) y los intentos', async () => {
    const ok = depsFalsas();
    await procesarPedidoCod(base, ok.deps);
    expect(ok.guardados.at(-1)).toMatchObject({ estado: 'creado', effiOrdenId: 21, effiSucursal: 3, intentosEffi: 0 });
    const mal = depsFalsas({ effiFalla: true });
    await procesarPedidoCod(base, mal.deps);
    expect(mal.guardados.at(-1)).toMatchObject({ estado: 'effi_pendiente', intentosEffi: 1 });
    const config = depsFalsas({ effiFalla: true, effiConfig: true });
    await procesarPedidoCod(base, config.deps);
    expect(config.guardados.at(-1)).toMatchObject({ estado: 'effi_pendiente', intentosEffi: 0 });
  });
  it('dos envíos simultáneos con la misma llave crean un solo pedido', async () => {
    const { deps, creados } = depsFalsas();
    const [a, b] = await Promise.all([procesarPedidoCod(base, deps), procesarPedidoCod(base, deps)]);
    expect(creados).toHaveLength(1);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
  });
  it('si Shopify falló, la misma llave se puede reintentar', async () => {
    const { deps, creados } = depsFalsas();
    const caido = { ...deps, crearPedidoShopify: async () => { throw new Error('caído'); } };
    expect((await procesarPedidoCod(base, caido)).status).toBe(502);
    expect((await procesarPedidoCod(base, deps)).status).toBe(200);
    expect(creados).toHaveLength(1);
  });
  it('agotado devuelve 409 y Shopify caído 502', async () => {
    expect((await procesarPedidoCod(base, depsFalsas({ agotado: true }).deps)).status).toBe(409);
    expect((await procesarPedidoCod(base, depsFalsas({ shopifyFalla: true }).deps)).status).toBe(502);
  });
});
