import { beforeAll, describe, expect, it } from 'vitest';

type Api = Record<string, (...a: any[]) => any>; // eslint-disable-line @typescript-eslint/no-explicit-any
let A: Api;
beforeAll(async () => {
  await import('../../themes/_compartido/assets/analitica.js');
  A = (globalThis as unknown as { DPQAnalitica: Api }).DPQAnalitica;
});

const GTM = 'GTM-ABC1234';
const META = '123456789012345';
const TIKTOK = 'ABCDEFGHIJ0123456789';

describe('validación de IDs por formato', () => {
  it('GTM', () => {
    expect(A.validarId('gtm', GTM)).toBe(GTM);
    expect(A.validarId('gtm', ' gtm-abc1234 ')).toBe(GTM);
    for (const malo of ['', 'GTM-', 'GTM-ABC', 'GTM-ABCDEFGHIJK', 'G-12345', 'GTM-AB C1', '<script>', 'GTM-AB"C1234', null, 42]) expect(A.validarId('gtm', malo)).toBeNull();
  });
  it('Meta: 15 o 16 dígitos', () => {
    expect(A.validarId('meta', META)).toBe(META);
    expect(A.validarId('meta', '1234567890123456')).toBe('1234567890123456');
    for (const malo of ['12345678901234', '12345678901234567', '12345678901234a', '', 'fbq(1)']) expect(A.validarId('meta', malo)).toBeNull();
  });
  it('TikTok: 16 a 24 letras mayúsculas y números', () => {
    expect(A.validarId('tiktok', TIKTOK)).toBe(TIKTOK);
    for (const malo of ['ABC', 'A'.repeat(25), 'ABCDEFGHIJ012345-', '', 'abc def ghi jkl mnop']) expect(A.validarId('tiktok', malo)).toBeNull();
  });
  it('un tipo desconocido no valida nada', () => {
    expect(A.validarId('otro', GTM)).toBeNull();
  });
});

describe('configuración: un solo modo y nada si está vacío', () => {
  it('por defecto y con modos raros no hay nada', () => {
    expect(A.normalizarConfig(undefined).modo).toBe('desactivado');
    expect(A.normalizarConfig({ modo: 'todo' }).modo).toBe('desactivado');
    expect(A.normalizarConfig({ modo: 'gtm', gtm: '' }).modo).toBe('desactivado');
    expect(A.normalizarConfig({ modo: 'directo' }).modo).toBe('desactivado');
  });
  it('gtm usa solo GTM y descarta los píxeles aunque vengan llenos', () => {
    const c = A.normalizarConfig({ modo: 'gtm', gtm: GTM, meta: META, tiktok: TIKTOK });
    expect(c).toMatchObject({ modo: 'gtm', gtm: GTM, meta: null, tiktok: null });
  });
  it('directo usa solo los píxeles y descarta GTM', () => {
    const c = A.normalizarConfig({ modo: 'directo', gtm: GTM, meta: META, tiktok: 'mal' });
    expect(c).toMatchObject({ modo: 'directo', gtm: null, meta: META, tiktok: null });
    expect(c.avisos.join()).toMatch(/TikTok/);
  });
  it('app no carga ninguno', () => {
    expect(A.normalizarConfig({ modo: 'app', gtm: GTM, meta: META })).toMatchObject({ modo: 'app', gtm: null, meta: null, tiktok: null });
  });
  it('moneda y contenido con valores seguros', () => {
    expect(A.normalizarConfig({ modo: 'app', moneda: 'xx', contenido: 'raro' })).toMatchObject({ moneda: 'COP', contenido: 'variante' });
    expect(A.normalizarConfig({ modo: 'app', moneda: 'COP', contenido: 'producto' }).contenido).toBe('producto');
  });
});

describe('event_id estable', () => {
  it('la compra usa la llave tal cual (compatible con la API de conversiones)', () => {
    expect(A.construirEventId('compra_cod', 'abc123_DEF-456')).toBe('abc123_DEF-456');
  });
  it('inicio y ver producto llevan prefijo y es determinista', () => {
    expect(A.construirEventId('inicio_cod', 'k1')).toBe('ic_k1');
    expect(A.construirEventId('ver_producto', 'k1')).toBe('vp_k1');
    expect(A.construirEventId('inicio_cod', 'k1')).toBe(A.construirEventId('inicio_cod', 'k1'));
  });
  it('limpia caracteres raros, limita a 64 y rechaza vacío o tipo desconocido', () => {
    expect(A.construirEventId('compra_cod', 'a b$c<>')).toBe('abc');
    expect(A.construirEventId('compra_cod', 'x'.repeat(100))).toHaveLength(64);
    expect(A.construirEventId('inicio_cod', 'x'.repeat(100))).toHaveLength(64);
    expect(A.construirEventId('compra_cod', '')).toBe('');
    expect(A.construirEventId('otro', 'k')).toBe('');
  });
});

describe('sin datos personales', () => {
  it('quita claves y valores que parecen datos personales', () => {
    const limpio = A.sinPII({ value: 10, email: 'a@b.co', nombre: 'Ana', phone: '3001234567', anidado: { direccion: 'Calle 1 # 2-3', ok: 1 }, texto: 'escribe a ana@mail.com', cel: 'llama al 300 123 4567', id: 'abc123' });
    expect(limpio).toEqual({ value: 10, anidado: { ok: 1 }, id: 'abc123' });
  });
  it('no confunde un event_id hexadecimal con un celular', () => {
    const id = '3123456789abcdef3123456789abcdef';
    expect(A.sinPII({ event_id: id })).toEqual({ event_id: id });
  });
});

/** Ventana falsa que cuenta todo lo que se envía. */
function ventana() {
  const w: Record<string, any> = { dataLayer: [], llamadas: [] }; // eslint-disable-line @typescript-eslint/no-explicit-any
  w.fbq = (...a: unknown[]) => w.llamadas.push(['fbq', ...a]);
  w.ttq = { track: (...a: unknown[]) => w.llamadas.push(['ttq', ...a]) };
  w.Shopify = { analytics: { publish: (...a: unknown[]) => w.llamadas.push(['app', ...a]) } };
  return w;
}
const datos = { base: 'llave123456789012', valor: 49900, variantIds: ['111'], productId: '999', cantidad: 2, transaccion: '#1001' };

describe('emitir: un canal por modo, sin contar doble', () => {
  it('desactivado no envía nada', () => {
    const w = ventana();
    expect(A.emitir('compra_cod', datos, A.normalizarConfig({}), w)).toBeNull();
    expect(w.dataLayer).toEqual([]);
    expect(w.llamadas).toEqual([]);
  });
  it('gtm solo toca el dataLayer, con la compra en formato ecommerce', () => {
    const w = ventana();
    A.emitir('compra_cod', datos, A.normalizarConfig({ modo: 'gtm', gtm: GTM }), w);
    expect(w.llamadas).toEqual([]);
    expect(w.dataLayer[0]).toEqual({ ecommerce: null });
    expect(w.dataLayer[1]).toEqual({ event: 'purchase', event_id: 'llave123456789012', ecommerce: { currency: 'COP', value: 49900, items: [{ item_id: '111', quantity: 2 }], transaction_id: '1001', payment_type: 'contraentrega' } });
  });
  it('directo solo toca los píxeles con el event_id', () => {
    const w = ventana();
    A.emitir('compra_cod', datos, A.normalizarConfig({ modo: 'directo', meta: META, tiktok: TIKTOK }), w);
    expect(w.dataLayer).toEqual([]);
    expect(w.llamadas).toHaveLength(2);
    expect(w.llamadas[0]).toEqual(['fbq', 'track', 'Purchase', { value: 49900, currency: 'COP', content_ids: ['111'], content_type: 'product', num_items: 2 }, { eventID: 'llave123456789012' }]);
    expect(w.llamadas[1][0]).toBe('ttq');
    expect(w.llamadas[1][1]).toBe('CompletePayment');
    expect(w.llamadas[1][3]).toEqual({ event_id: 'llave123456789012' });
  });
  it('directo con solo Meta no toca TikTok', () => {
    const w = ventana();
    A.emitir('inicio_cod', { ...datos, transaccion: undefined }, A.normalizarConfig({ modo: 'directo', meta: META }), w);
    expect(w.llamadas.map((l: unknown[]) => l[0])).toEqual(['fbq']);
    expect(w.llamadas[0][4]).toEqual({ eventID: 'ic_llave123456789012' });
  });
  it('app publica con Shopify.analytics y nada más', () => {
    const w = ventana();
    A.emitir('ver_producto', datos, A.normalizarConfig({ modo: 'app' }), w);
    expect(w.dataLayer).toEqual([]);
    expect(w.llamadas).toHaveLength(1);
    expect(w.llamadas[0][0]).toBe('app');
    expect(w.llamadas[0][1]).toBe('dpq_view_item');
  });
  it('el mismo evento no se envía dos veces (clic repetido o recarga de la función)', () => {
    const w = ventana();
    const c = A.normalizarConfig({ modo: 'directo', meta: META });
    expect(A.emitir('compra_cod', datos, c, w)).not.toBeNull();
    expect(A.emitir('compra_cod', datos, c, w)).toBeNull();
    expect(w.llamadas).toHaveLength(1);
  });
  it('modo producto manda el ID del producto en vez de la variante', () => {
    const w = ventana();
    A.emitir('compra_cod', datos, A.normalizarConfig({ modo: 'directo', meta: META, contenido: 'producto' }), w);
    expect(w.llamadas[0][3].content_ids).toEqual(['999']);
  });
  it('nunca envía datos personales aunque lleguen en los datos', () => {
    const w = ventana();
    A.emitir('compra_cod', { ...datos, email: 'a@b.co', telefono: '3001234567', nombre: 'Ana' }, A.normalizarConfig({ modo: 'gtm', gtm: GTM }), w);
    expect(JSON.stringify(w)).not.toMatch(/a@b\.co|3001234567|Ana/);
  });
  it('un fallo del píxel no rompe la compra', () => {
    const w = ventana();
    w.fbq = () => { throw new Error('boom'); };
    expect(() => A.emitir('compra_cod', datos, A.normalizarConfig({ modo: 'directo', meta: META }), w)).not.toThrow();
  });
  it('un evento sin llave no se envía', () => {
    const w = ventana();
    expect(A.emitir('compra_cod', { ...datos, base: '' }, A.normalizarConfig({ modo: 'gtm', gtm: GTM }), w)).toBeNull();
    expect(w.dataLayer).toEqual([]);
  });
});
