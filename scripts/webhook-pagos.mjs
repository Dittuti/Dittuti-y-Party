#!/usr/bin/env node
// Registra en Shopify los avisos que crean en Effi la orden de los pedidos pagados en línea (`orders/paid`) y de los contraentrega
// de Releasit (`orders/create`).
// SIMULA por defecto: lee los avisos que hay y dice qué haría. Solo registra con --aplicar. Nunca borra ni cambia los que existan.
//
// Uso:
//   pnpm produccion:webhook --marca dituti
//   pnpm produccion:webhook --marca dituti --aplicar
// Necesita: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SHOPIFY_API_VERSION y el CLIENT_ID/CLIENT_SECRET de la marca.

import { exigirSinErrores } from '../packages/shopify/src/index.ts';
import { crearSupabase, exigirEntorno, leerArgumentos, linea } from './lib-integraciones.mjs';
import { TOPICOS_PEDIDOS, avisosDePedidos, exigirMarca, shopifyDeMarca, urlWebhook, variablesShopify } from './lib/tienda.mjs';

const args = leerArgumentos(process.argv.slice(2));
const marca = exigirMarca(args.marca);
exigirEntorno(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', ...variablesShopify(marca)]);
const { sb } = crearSupabase(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const [tienda] = await sb(`dpq_tiendas?marca=eq.${marca}&select=shop`);
if (!tienda) throw new Error(`La tienda ${marca} no está en dpq_tiendas: corre supabase/scripts/configurar-tiendas.sql`);

const uri = urlWebhook();
if (!uri.startsWith('https://')) throw new Error('Shopify solo acepta direcciones https: revisa SUPABASE_URL');
const shopify = shopifyDeMarca(marca, tienda.shop);
const avisos = await avisosDePedidos(shopify);

linea(`${args.aplicar ? 'APLICANDO' : 'SIMULACIÓN'} · ${marca} · ${tienda.shop}`);
for (const a of avisos) linea(`  ya hay: ${a.topic} → ${a.uri}${a.uri === uri ? '  ← este es' : ''}`);
const faltan = TOPICOS_PEDIDOS.filter((t) => !avisos.some((a) => a.topic === t && a.uri === uri));
if (!faltan.length) linea('Los avisos ya están registrados. No hay nada que hacer.');
for (const t of faltan) {
  if (!args.aplicar) { linea(`Registraría ${t} → ${uri}`); continue; }
  const d = await shopify.graphql(
    `mutation($t:WebhookSubscriptionTopic!,$w:WebhookSubscriptionInput!){ webhookSubscriptionCreate(topic:$t, webhookSubscription:$w){ webhookSubscription{ id } userErrors{ field message } } }`,
    { t, w: { uri, format: 'JSON' } });
  exigirSinErrores(d.webhookSubscriptionCreate, 'webhookSubscriptionCreate');
  linea(`Listo: ${t} → ${uri} (${d.webhookSubscriptionCreate.webhookSubscription.id})`);
}
if (faltan.length && !args.aplicar) linea('Simulación: no se escribió nada. Repite con --aplicar.');
