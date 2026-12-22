// Cliente mínimo de la Admin GraphQL API de Shopify.
// - El token lo entrega un `ProveedorToken` (client credentials, ver token.ts): se renueva solo y, si Shopify responde 401, se pide
//   uno nuevo UNA vez y se repite la petición. Ningún secreto va en el repo: client ID/secret van en variables de entorno.
// - `fetch` inyectable para probar sin llamar a Shopify.
// - Shopify responde 200 con `errors` (consulta inválida) o con `userErrors` (dato inválido): los dos se tratan como error.

import type { ProveedorToken } from './token.ts';

export class ShopifyError extends Error {
  constructor(message: string, readonly detalle?: unknown) {
    super(message);
    this.name = 'ShopifyError';
  }
}

export interface OpcionesShopify {
  /** dominio myshopify, p. ej. `dituti.myshopify.com` */
  tienda: string;
  token: ProveedorToken;
  /** Versión estable de la Admin API, p. ej. `2026-10`. Se fija en .env para que no cambie sola. */
  version: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

export class ShopifyAdmin {
  private readonly o: Required<OpcionesShopify>;

  constructor(opciones: OpcionesShopify) {
    if (!/^[a-z0-9-]+\.myshopify\.com$/.test(opciones.tienda)) throw new Error(`Dominio de tienda inválido: ${opciones.tienda}`);
    if (!opciones.token) throw new Error('Falta el proveedor de token de la Admin API de Shopify');
    if (!/^\d{4}-\d{2}$/.test(opciones.version)) throw new Error('SHOPIFY_API_VERSION debe tener la forma AAAA-MM');
    this.o = {
      fetch: globalThis.fetch.bind(globalThis),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      ...opciones,
    };
  }

  async graphql<T = unknown>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    let token = await this.o.token.obtener();
    let renovado = false;
    let intento = 0;
    for (;;) {
      const res = await this.o.fetch(`https://${this.o.tienda}/admin/api/${this.o.version}/graphql.json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
        body: JSON.stringify({ query, variables }),
      });
      if (res.status === 401 && !renovado) {
        // Token vencido o revocado: se pide otro una sola vez y se repite. Un segundo 401 ya es un error de credenciales.
        renovado = true;
        token = await this.o.token.renovar(token);
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && intento < 3) {
        await this.o.sleep(1000 * (intento + 1));
        intento++;
        continue;
      }
      const j = (await res.json().catch(() => null)) as { data?: T; errors?: { message: string }[] } | null;
      if (!res.ok || !j) throw new ShopifyError(`Shopify HTTP ${res.status}`);
      const throttled = j.errors?.some((e) => /throttled/i.test(e.message));
      if (throttled && intento < 3) {
        await this.o.sleep(2000);
        intento++;
        continue;
      }
      if (j.errors?.length) throw new ShopifyError(j.errors.map((e) => e.message).join('; '), j.errors);
      return j.data as T;
    }
  }
}

/** Lanza si la mutación devolvió `userErrors`. */
export function exigirSinErrores(payload: { userErrors?: { field?: string[] | null; message: string }[] } | null | undefined, que: string) {
  const errs = payload?.userErrors ?? [];
  if (errs.length) throw new ShopifyError(`${que}: ${errs.map((e) => `${(e.field ?? []).join('.')} ${e.message}`.trim()).join('; ')}`, errs);
}
