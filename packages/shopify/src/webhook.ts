// Webhooks de Shopify: firma HMAC-SHA256 del cuerpo crudo, en base64, en `X-Shopify-Hmac-Sha256`.
// El secreto es el "client secret" de la app (o el de la tienda si se crea desde el admin).
// Igual que con Effi: aun con firma válida, se vuelve a leer el pedido por API antes de actuar.

const b64 = (buf: ArrayBuffer) => {
  let s = '';
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s);
};

export async function firmarShopify(cuerpo: string, secreto: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secreto), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64(await crypto.subtle.sign('HMAC', key, enc.encode(cuerpo)));
}

function igualesSeguro(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verificarWebhookShopify(cuerpo: string, cabeceraHmac: string | null | undefined, secreto: string): Promise<boolean> {
  if (!cabeceraHmac || !secreto) return false;
  return igualesSeguro(await firmarShopify(cuerpo, secreto), cabeceraHmac.trim());
}
