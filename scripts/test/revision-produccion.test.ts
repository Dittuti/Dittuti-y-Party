import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error módulo .mjs sin tipos
import { CAMPOS_TIENDA, FUNCIONES, resumen, revisarCruce, revisarFuncion, revisarPermisos, revisarShopify, revisarTienda, revisarVariables, revisarWebhook } from '../lib/revision-produccion.mjs';

const completa = { ...Object.fromEntries(CAMPOS_TIENDA.map((c: string) => [c, 1])), cuenta_effi: 'PAMT_CO', location_id: 'gid://shopify/Location/1', envio_valor: 12000, envio_gratis_desde: null, activa: false };
const estados = (rs: { estado: string }[]) => rs.map((r) => r.estado);

describe('revisión previa a producción', () => {
  it('permisos: write_x incluye read_x y dice cuáles faltan', () => {
    expect(revisarPermisos(['read_products', 'write_orders', 'write_customers', 'read_locations', 'write_inventory']).estado).toBe('bien');
    expect(revisarPermisos(['read_products', 'read_orders'])).toMatchObject({ estado: 'falta', detalle: expect.stringContaining('write_orders') });
  });
  it('tienda: avisa lo vacío, el envío en cero y si ya está encendida', () => {
    expect(estados(revisarTienda(undefined))).toEqual(['falta']);
    expect(estados(revisarTienda(completa))).toEqual(['bien', 'bien', 'bien']);
    expect(revisarTienda({ ...completa, effi_cliente: null })[0].detalle).toContain('effi_cliente');
    expect(estados(revisarTienda({ ...completa, envio_valor: 0, activa: true }))).toEqual(['bien', 'mirar', 'mirar']);
  });
  it('shopify: moneda y ubicación', () => {
    const ubicaciones = [{ id: 'gid://shopify/Location/1', name: 'Bodega', isActive: true }];
    expect(estados(revisarShopify({ shop: { currencyCode: 'COP', ianaTimezone: 'America/Bogota' }, ubicaciones }, completa))).toEqual(['bien', 'bien']);
    const r = revisarShopify({ shop: { currencyCode: 'USD', ianaTimezone: 'America/Bogota' }, ubicaciones }, { location_id: null });
    expect(estados(r)).toEqual(['falta', 'falta']);
    expect(r[1].detalle).toContain('Bodega = gid://shopify/Location/1'); // así se sabe qué id copiar
  });
  it('aviso de pagos: uno solo y al proyecto correcto', () => {
    const u = 'https://x.supabase.co/functions/v1/shopify-webhook';
    const t = ['ORDERS_PAID', 'ORDERS_CREATE'];
    const [pago, nuevo] = t.map((topic) => ({ topic, uri: u }));
    expect(revisarWebhook([pago, nuevo], u, t).estado).toBe('bien');
    expect(revisarWebhook([pago], u, t)).toMatchObject({ estado: 'falta', detalle: expect.stringContaining('ORDERS_CREATE') });
    expect(revisarWebhook([], u, t).estado).toBe('falta');
    expect(revisarWebhook(t.map((topic) => ({ topic, uri: 'https://otro' })), u, t).estado).toBe('falta');
    expect(revisarWebhook([pago, nuevo, nuevo], u, t).estado).toBe('mirar');
  });
  it('funciones: sin publicar o abiertas es rojo', () => {
    expect(revisarFuncion('tiendas-sync', 401).estado).toBe('bien');
    expect(revisarFuncion('tiendas-sync', 404).detalle).toBe('sin publicar');
    expect(revisarFuncion('tiendas-sync', 200).estado).toBe('falta');
  });
  it('cruce, secretos y resumen', () => {
    const v = (n: number) => ({ variantId: `v${n}` });
    const m = (n: number, effi: string | null = 'A') => ({ variant_id: `v${n}`, effi_articulo: effi, inventory_item_id: 'i' });
    expect(revisarCruce([], []).estado).toBe('falta');
    expect(revisarCruce([v(1)], []).detalle).toContain('Ninguno');
    expect(revisarCruce([v(1), v(2)], [m(1), m(2)]).estado).toBe('bien');
    // La 3 no cruzó, así que no está en la tabla; la 9 se borró de Shopify y no compensa.
    expect(revisarCruce([v(1), v(2), v(3)], [m(1), m(2, null), m(9)]).detalle).toContain('2 sin artículo de Effi');
    expect(revisarVariables({ A: true, B: false }).detalle).toBe('Sin valor: B');
    expect(resumen([{ estado: 'bien' }, { estado: 'falta' }])).toBe('1 bien · 0 por mirar · 1 por resolver');
  });
  it('las funciones que se revisan son las que config.toml publica', () => {
    const toml = readFileSync(new URL('../../supabase/config.toml', import.meta.url), 'utf8');
    const publicadas = toml.split(/^\[functions\./m).slice(1).filter((b) => !/^enabled = false/m.test(b)).map((b) => b.slice(0, b.indexOf(']')));
    expect(publicadas.sort()).toEqual(Object.keys(FUNCIONES).sort());
  });
});
