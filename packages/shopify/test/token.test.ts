import { describe, expect, it } from 'vitest';
import { ShopifyAdmin, ShopifyError, crearProveedorToken, type ProveedorToken } from '../src/index.ts';

const SECRETO = 'shpss_secreto_que_no_debe_salir';

function armar(respuestas: Array<Response | Error>, reloj = { t: 1_000_000 }) {
  const llamadas: { url: string; init: RequestInit }[] = [];
  const proveedor = crearProveedorToken({
    tienda: 'prueba.myshopify.com', clientId: 'cid-123', clientSecret: SECRETO,
    ahora: () => reloj.t,
    fetch: (async (url: string, init: RequestInit) => {
      llamadas.push({ url, init });
      const r = respuestas.shift();
      if (!r) throw new Error('sin respuesta preparada');
      if (r instanceof Error) throw r;
      return r;
    }) as typeof fetch,
  });
  return { proveedor, llamadas, reloj };
}
const tokenOk = (token: string, expires_in = 86399) => Response.json({ access_token: token, scope: 'write_orders,read_products', expires_in });

describe('proveedor de token (client credentials)', () => {
  it('pide el token por POST form-urlencoded, sin scope', async () => {
    const { proveedor, llamadas } = armar([tokenOk('tok-1')]);
    expect(await proveedor.obtener()).toBe('tok-1');
    expect(llamadas[0]!.url).toBe('https://prueba.myshopify.com/admin/oauth/access_token');
    expect(llamadas[0]!.init.method).toBe('POST');
    const cab = new Headers(llamadas[0]!.init.headers);
    expect(cab.get('content-type')).toBe('application/x-www-form-urlencoded');
    const cuerpo = new URLSearchParams(String(llamadas[0]!.init.body));
    expect(Object.fromEntries(cuerpo)).toEqual({ grant_type: 'client_credentials', client_id: 'cid-123', client_secret: SECRETO });
  });

  it('guarda en memoria: dos lecturas, una sola petición', async () => {
    const { proveedor, llamadas } = armar([tokenOk('tok-1')]);
    await proveedor.obtener();
    await proveedor.obtener();
    expect(llamadas).toHaveLength(1);
  });

  it('renueva antes de que venza (margen de 5 minutos por defecto)', async () => {
    const { proveedor, llamadas, reloj } = armar([tokenOk('tok-1', 86399), tokenOk('tok-2')]);
    expect(await proveedor.obtener()).toBe('tok-1');
    reloj.t += (86399 - 301) * 1000; // faltan 301 s: aún sirve
    expect(await proveedor.obtener()).toBe('tok-1');
    reloj.t += 2 * 1000; // faltan 299 s: dentro del margen
    expect(await proveedor.obtener()).toBe('tok-2');
    expect(llamadas).toHaveLength(2);
  });

  it('con lecturas simultáneas hace una sola petición', async () => {
    const { proveedor, llamadas } = armar([tokenOk('tok-1')]);
    const r = await Promise.all([1, 2, 3, 4, 5].map(() => proveedor.obtener()));
    expect(new Set(r)).toEqual(new Set(['tok-1']));
    expect(llamadas).toHaveLength(1);
  });

  it('renovar(tokenRechazado) pide uno nuevo una sola vez aunque lo pidan varios a la vez', async () => {
    const { proveedor, llamadas } = armar([tokenOk('tok-1'), tokenOk('tok-2')]);
    const viejo = await proveedor.obtener();
    const r = await Promise.all([proveedor.renovar(viejo), proveedor.renovar(viejo), proveedor.renovar(viejo)]);
    expect(r).toEqual(['tok-2', 'tok-2', 'tok-2']);
    expect(llamadas).toHaveLength(2);
  });

  it('renovar con un token que ya no es el actual devuelve el actual sin pedir otro', async () => {
    const { proveedor, llamadas } = armar([tokenOk('tok-1'), tokenOk('tok-2')]);
    const viejo = await proveedor.obtener();
    await proveedor.renovar(viejo);
    expect(await proveedor.renovar(viejo)).toBe('tok-2');
    expect(llamadas).toHaveLength(2);
  });

  it('un fallo no queda guardado: la siguiente lectura vuelve a intentar', async () => {
    const { proveedor, llamadas } = armar([new Response('', { status: 500 }), tokenOk('tok-1')]);
    await expect(proveedor.obtener()).rejects.toBeInstanceOf(ShopifyError);
    expect(await proveedor.obtener()).toBe('tok-1');
    expect(llamadas).toHaveLength(2);
  });

  describe('errores claros, sin filtrar el secreto', () => {
    const casos: [string, string, RegExp][] = [
      ['shop_not_permitted', 'Oauth error shop_not_permitted: Client credentials cannot be performed on this shop.', /misma organizaci[óo]n/i],
      ['app_not_installed', 'Oauth error app_not_installed: The application is not installed on this shop.', /instalad/i],
      ['application_cannot_be_found', 'Oauth error application_cannot_be_found: Could not find Shopify API application with api_key cid-123', /client id/i],
      ['invalid_client', 'invalid client credentials', /client id|secret/i],
    ];
    for (const [codigo, descripcion, esperado] of casos) {
      it(codigo, async () => {
        const { proveedor } = armar([Response.json({ error: codigo, error_description: descripcion }, { status: 400 })]);
        const err = await proveedor.obtener().catch((e) => e as Error);
        expect(err).toBeInstanceOf(ShopifyError);
        expect((err as Error).message).toContain(codigo);
        expect((err as Error).message).toMatch(esperado);
        expect((err as Error).message).toContain('prueba.myshopify.com');
        expect((err as Error).message).not.toContain(SECRETO);
        expect(JSON.stringify(err)).not.toContain(SECRETO);
      });
    }

    it('si la descripción del error trae el secreto, se tacha', async () => {
      const { proveedor } = armar([Response.json({ error: 'otro', error_description: `rechazado ${SECRETO}` }, { status: 400 })]);
      const err = (await proveedor.obtener().catch((e) => e)) as ShopifyError;
      expect(err.message).not.toContain(SECRETO);
      expect(JSON.stringify(err.detalle ?? null)).not.toContain(SECRETO);
    });

    it('si fetch falla con un mensaje que trae el secreto, se tacha', async () => {
      const { proveedor } = armar([new Error(`boom client_secret=${SECRETO}`)]);
      const err = (await proveedor.obtener().catch((e) => e)) as Error;
      expect(err.message).not.toContain(SECRETO);
    });

    it('respuesta 200 sin access_token es error', async () => {
      const { proveedor } = armar([Response.json({ scope: 'x' })]);
      await expect(proveedor.obtener()).rejects.toThrow(/access_token/);
    });
  });

  it('valida los datos de entrada', () => {
    const base = { tienda: 'prueba.myshopify.com', clientId: 'a', clientSecret: 'b' };
    expect(() => crearProveedorToken({ ...base, tienda: 'dittuti.com' })).toThrow(/tienda/i);
    expect(() => crearProveedorToken({ ...base, clientId: '' })).toThrow(/CLIENT_ID/);
    expect(() => crearProveedorToken({ ...base, clientSecret: '' })).toThrow(/CLIENT_SECRET/);
  });
});

describe('ShopifyAdmin con proveedor de token', () => {
  function proveedorFalso(tokens: string[]) {
    const pedidos: string[] = [];
    const p: ProveedorToken = {
      obtener: async () => tokens[0]!,
      renovar: async (rechazado) => { pedidos.push(rechazado); tokens.shift(); return tokens[0]!; },
    };
    return { p, pedidos };
  }
  const armarAdmin = (p: ProveedorToken, respuestas: Response[]) => {
    const usados: (string | null)[] = [];
    const admin = new ShopifyAdmin({
      tienda: 'prueba.myshopify.com', token: p, version: '2026-10', sleep: async () => {},
      fetch: (async (_u: string, init: RequestInit) => { usados.push(new Headers(init.headers).get('x-shopify-access-token')); return respuestas.shift()!; }) as typeof fetch,
    });
    return { admin, usados };
  };

  it('envía el token del proveedor en X-Shopify-Access-Token', async () => {
    const { p } = proveedorFalso(['t1']);
    const { admin, usados } = armarAdmin(p, [Response.json({ data: { ok: 1 } })]);
    await admin.graphql('{ ok }');
    expect(usados).toEqual(['t1']);
  });

  it('con 401 renueva el token una vez y repite la petición', async () => {
    const { p, pedidos } = proveedorFalso(['viejo', 'nuevo']);
    const { admin, usados } = armarAdmin(p, [new Response('', { status: 401 }), Response.json({ data: { ok: 1 } })]);
    expect(await admin.graphql('{ ok }')).toEqual({ ok: 1 });
    expect(usados).toEqual(['viejo', 'nuevo']);
    expect(pedidos).toEqual(['viejo']);
  });

  it('si después de renovar sigue el 401, no insiste', async () => {
    const { p, pedidos } = proveedorFalso(['viejo', 'nuevo', 'otro']);
    const { admin, usados } = armarAdmin(p, [new Response('', { status: 401 }), new Response('', { status: 401 }), Response.json({ data: {} })]);
    await expect(admin.graphql('{ ok }')).rejects.toThrow(/401/);
    expect(usados).toHaveLength(2);
    expect(pedidos).toHaveLength(1);
  });

  it('un 401 no gasta los reintentos de 429', async () => {
    const { p } = proveedorFalso(['viejo', 'nuevo']);
    const { admin, usados } = armarAdmin(p, [
      new Response('', { status: 429 }), new Response('', { status: 429 }), new Response('', { status: 401 }), Response.json({ data: { ok: 1 } }),
    ]);
    expect(await admin.graphql('{ ok }')).toEqual({ ok: 1 });
    expect(usados).toHaveLength(4);
  });
});
