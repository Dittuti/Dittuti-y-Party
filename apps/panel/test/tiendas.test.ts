import { describe, expect, it } from 'vitest';
import { problemasSync, revisarTienda, type Tienda } from '../src/lib/conexiones';
import { efectividad, enlaceShopify } from '../src/lib/pedidos';

const AHORA = Date.parse('2026-12-17T15:00:00Z');
const lista: Tienda = {
  marca: 'dituti', shop: 'dituti-prueba.myshopify.com', activa: true, lucidbot_url: null, cuenta: 'PRUEBA_CO', api_key: true,
  variantes: 10, variantes_sin_effi: 0, ciudades: 1100, falta: [], ultimo_sync_en: '2026-12-17T14:57:00Z', ultimo_sync: {},
};
const estado = (t: Partial<Tienda>) => Object.fromEntries(revisarTienda({ ...lista, ...t }, AHORA).map((r) => [r.titulo, r]));

describe('conexiones', () => {
  it('una tienda completa y al día sale toda en bien', () => {
    expect(Object.values(estado({})).every((r) => r.estado === 'bien')).toBe(true);
  });
  it('dice en palabras lo que falta de Effi', () => {
    expect(estado({ falta: ['effi_bodega', 'location_id'] })['Datos de Effi']).toMatchObject({
      estado: 'falta', detalle: 'Falta: bodega, ubicación de inventario en Shopify',
    });
  });
  it('sin variantes cruzadas no da el catálogo por bueno', () => {
    expect(estado({ variantes: 0 })['Productos cruzados con Effi']!.estado).toBe('falta');
    expect(estado({ variantes_sin_effi: 2 })['Productos cruzados con Effi']!.detalle).toContain('2 de 10');
    expect(estado({ variantes: 40, variantes_shopify: 60 })['Productos cruzados con Effi']).toMatchObject({ estado: 'falta', detalle: expect.stringContaining('20 de 60') });
  });
  it('avisa si la sincronización dejó de correr, y no la exige con la tienda apagada', () => {
    expect(estado({ ultimo_sync_en: '2026-12-17T14:00:00Z' }).Sincronización!.estado).toBe('falta');
    expect(estado({ ultimo_sync_en: null }).Sincronización!.estado).toBe('falta');
    expect(estado({ activa: false, ultimo_sync_en: null }).Sincronización!.estado).toBe('espera');
  });
  it('resume los errores de la última corrida', () => {
    expect(problemasSync({ inventario: { error: 'Effi 401' }, estados: { errores: ['#1: no existe'] } })).toEqual([
      'Inventario: Effi 401', 'Estados: 1 pedido con error (#1: no existe)',
    ]);
    expect(problemasSync({ inventario: {}, estados: { errores: [] }, reintento: { cod: { pendientes: 1, errores: 5 }, pagados: { errores: 2 } } }))
      .toEqual(['Reintentos: 8 pedidos siguen sin orden en Effi']);
    expect(problemasSync({ reintento: { cod: { revisados: 3, creados: 3, pendientes: 0, errores: 0 }, pagados: { errores: 0 } } })).toEqual([]);
    expect(problemasSync(null)).toEqual([]);
  });
});

describe('pedidos', () => {
  it('la efectividad solo cuenta los que terminaron', () => {
    expect(efectividad({ entregados: 3, devueltos: 1 })).toBe(0.75);
    expect(efectividad({ entregados: 0, devueltos: 0 })).toBeNull();
  });
  it('solo enlaza a Shopify con un dominio y un id de pedido válidos', () => {
    expect(enlaceShopify('dituti-prueba.myshopify.com', 'gid://shopify/Order/12')).toBe('https://admin.shopify.com/store/dituti-prueba/orders/12');
    expect(enlaceShopify('otro.com', 'gid://shopify/Order/12')).toBeNull();
    expect(enlaceShopify('dituti-prueba.myshopify.com', 'gid://shopify/DraftOrder/12')).toBeNull();
  });
});
