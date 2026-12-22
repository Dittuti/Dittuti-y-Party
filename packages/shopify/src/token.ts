// Token de la Admin API por "client credentials" (apps del Dev Dashboard).
// Verificado el 2026-12 en shopify.dev (apps/build/authentication-authorization/client-credentials-grant):
//   POST https://{tienda}.myshopify.com/admin/oauth/access_token, application/x-www-form-urlencoded,
//   grant_type=client_credentials + client_id + client_secret. NO se manda `scope`: el token trae los que la tienda concedió.
//   Responde { access_token, scope, expires_in: 86399 } (24 h).
// - El token vive solo en memoria (nunca en la base ni en el repo) y se renueva antes de vencer.
// - Una sola petición a la vez aunque lleguen muchas lecturas juntas.
// - `renovar(tokenRechazado)` es para el 401: renueva una vez y, si otro ya lo renovó, devuelve el vigente sin pedir más.
// - El client secret no aparece nunca en un mensaje de error.

import { ShopifyError } from './admin.ts';

export interface ProveedorToken {
  /** Token vigente (lo pide a Shopify solo si no hay uno bueno en memoria). */
  obtener(): Promise<string>;
  /** Shopify rechazó `tokenRechazado` (401): consigue otro. Varias llamadas simultáneas comparten una sola petición. */
  renovar(tokenRechazado: string): Promise<string>;
}

export interface OpcionesProveedorToken {
  /** dominio myshopify, p. ej. `dituti.myshopify.com` */
  tienda: string;
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
  /** reloj en ms (inyectable para probar) */
  ahora?: () => number;
  /** cuánto antes del vencimiento se renueva (por defecto 5 minutos) */
  margenMs?: number;
}

const PISTAS: Record<string, string> = {
  shop_not_permitted:
    'la app y la tienda no están en la misma organización del Dev Dashboard (el client credentials no alcanza tiendas de otra organización; revisa que la tienda aparezca en la organización de la app)',
  app_not_installed: 'la app no está instalada en esa tienda (instálala desde el Dev Dashboard; si alguien la desinstaló, hay que instalarla otra vez)',
  application_cannot_be_found: 'Shopify no encontró una app con ese client ID (revisa SHOPIFY_<MARCA>_CLIENT_ID: debe ser el Client ID de Configuración, no el número de la URL)',
  invalid_client: 'client ID o client secret inválidos (revisa SHOPIFY_<MARCA>_CLIENT_ID y SHOPIFY_<MARCA>_CLIENT_SECRET)',
};

export function crearProveedorToken(opciones: OpcionesProveedorToken): ProveedorToken {
  const { tienda, clientId, clientSecret } = opciones;
  if (!/^[a-z0-9-]+\.myshopify\.com$/.test(tienda)) throw new Error(`Dominio de tienda inválido: ${tienda}`);
  if (!clientId) throw new Error('Falta SHOPIFY_<MARCA>_CLIENT_ID');
  if (!clientSecret) throw new Error('Falta SHOPIFY_<MARCA>_CLIENT_SECRET');
  const hacerFetch = opciones.fetch ?? globalThis.fetch.bind(globalThis);
  const ahora = opciones.ahora ?? (() => Date.now());
  const margenMs = opciones.margenMs ?? 5 * 60_000;

  let actual: { token: string; vence: number } | null = null;
  let enCurso: Promise<string> | null = null;

  const tachar = (t: string) => t.split(clientSecret).join('***');

  async function pedir(): Promise<string> {
    let res: Response;
    try {
      res = await hacerFetch(`https://${tienda}/admin/oauth/access_token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }).toString(),
      });
    } catch (e) {
      throw new ShopifyError(tachar(`No se pudo pedir el token a ${tienda}: ${(e as Error).message}`));
    }
    const j = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number; error?: string; error_description?: string } | null;
    if (!res.ok) {
      const codigo = j?.error ?? `http_${res.status}`;
      const pista = PISTAS[codigo];
      const desc = j?.error_description ? ` — ${tachar(String(j.error_description)).slice(0, 300)}` : '';
      throw new ShopifyError(`Shopify no entregó el token de ${tienda} (${codigo})${pista ? `: ${pista}` : desc}`, { codigo, estado: res.status });
    }
    if (!j?.access_token) throw new ShopifyError(`Shopify respondió sin access_token para ${tienda}`);
    // expires_in llega siempre como 86399; si faltara, se asume una hora para renovar pronto.
    const vigenciaMs = (typeof j.expires_in === 'number' && j.expires_in > 0 ? j.expires_in : 3600) * 1000;
    actual = { token: j.access_token, vence: ahora() + vigenciaMs };
    return j.access_token;
  }

  function pedirUnaVez(): Promise<string> {
    if (!enCurso) enCurso = pedir().finally(() => { enCurso = null; });
    return enCurso;
  }

  return {
    async obtener() {
      if (actual && ahora() < actual.vence - margenMs) return actual.token;
      return pedirUnaVez();
    },
    async renovar(tokenRechazado) {
      if (!enCurso && actual && actual.token !== tokenRechazado && ahora() < actual.vence - margenMs) return actual.token;
      return pedirUnaVez();
    },
  };
}
