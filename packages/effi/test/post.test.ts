import { describe, expect, it } from 'vitest';
import { EffiClient } from '../src/index.ts';

describe('EffiClient.post', () => {
  const crear = (respuestas: Response[]) => {
    const cuerpos: string[] = [];
    const c = new EffiClient({
      apiKey: 'k', sleep: async () => {}, now: () => 0, minGapMs: 0,
      fetch: (async (_u: string, init: RequestInit) => { cuerpos.push(String(init.body)); return respuestas.shift()!; }) as typeof fetch,
    });
    return { c, cuerpos };
  };
  it('exige llave de idempotencia', async () => {
    const { c } = crear([]);
    let lanzo = false;
    try { await c.post('orden_v', {}); } catch { lanzo = true; }
    expect(lanzo).toBe(true);
  });
  it('reintenta 429 y no lanza con error de Effi', async () => {
    const { c, cuerpos } = crear([
      new Response('', { status: 429, headers: { 'retry-after': '1' } }),
      new Response('{"ok":false,"mensaje":"Artículo no existe"}', { status: 400 }),
    ]);
    const r = await c.post('orden_v', { idempotency_key: 'dpq-1' });
    expect(r).toEqual({ status: 400, ok: false, respuesta: { ok: false, mensaje: 'Artículo no existe' } });
    expect(cuerpos).toHaveLength(2);
  });
  it('ok solo con {ok:true}', async () => {
    const { c } = crear([new Response('{"ok":true,"data":{"id":5}}', { status: 200 })]);
    expect((await c.post('orden_v', { idempotency_key: 'dpq-2' })).ok).toBe(true);
  });
});
