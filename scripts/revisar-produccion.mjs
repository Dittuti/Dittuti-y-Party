#!/usr/bin/env node
// Revisión previa a producción: recorre las conexiones y dice qué está listo y qué falta. SOLO LEE: no escribe en Supabase, Shopify ni Effi.
// Termina con código 1 si queda algo en rojo.
//
// Uso:  pnpm produccion:revisar            (las dos tiendas)
//       pnpm produccion:revisar --marca dituti
// Necesita el .env con los mismos valores que las funciones. No imprime ningún secreto.

import { EffiClient } from '../packages/effi/src/index.ts';
import { crearSupabase, exigirEntorno, leerArgumentos, linea } from './lib-integraciones.mjs';
import {
  FUNCIONES, bien, falta, mirar, renglon, resumen, revisarCruce, revisarFuncion, revisarPermisos, revisarShopify, revisarTienda, revisarVariables, revisarWebhook,
} from './lib/revision-produccion.mjs';
import { MARCAS, TOPICOS_PEDIDOS, avisosDePedidos, exigirMarca, shopifyDeMarca, urlWebhook, variablesShopify, variantesDeShopify } from './lib/tienda.mjs';

const args = leerArgumentos(process.argv.slice(2));
const marcas = args.marca === undefined ? MARCAS : [exigirMarca(args.marca)];
exigirEntorno(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);
const URL_SB = process.env.SUPABASE_URL.replace(/\/+$/, '');
const { sb, rpc, leerTodo } = crearSupabase(URL_SB, process.env.SUPABASE_SERVICE_ROLE_KEY);

const todo = [];
async function grupo(titulo, pasos) {
  linea(`\n${titulo}`);
  for (const [nombre, paso] of pasos) {
    let r;
    try { r = [await paso()].flat(); }
    catch (e) { r = [falta(nombre, String(e?.message ?? e).slice(0, 220))]; }
    for (const x of r) { todo.push(x); linea(renglon(x)); }
  }
}
const llamar = (fn, init = {}) => fetch(`${URL_SB}/functions/v1/${fn}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(30_000), ...init });

const tiendas = new Map();
let claves = [];
await grupo('Base de datos', [
  ['Migraciones', async () => {
    for (const t of await sb('dpq_tiendas?select=*')) tiendas.set(t.marca, t);
    await sb('dpq_tiendas?select=lucidbot_url,ultimo_sync_en&limit=1'); // columnas de la última migración
    return bien('Migraciones', 'al día');
  }],
  ['Dirección de las funciones', async () => {
    const u = await rpc('effi_functions_url');
    return u === `${URL_SB}/functions/v1/` ? bien('Dirección de las funciones') : falta('Dirección de las funciones', u ? 'apunta a otro proyecto' : 'sin guardar: configurar-tiendas.sql');
  }],
  ['Dueño del panel', async () => ((await sb('app_usuarios?rol=eq.owner&activo=is.true&select=user_id')).length
    ? bien('Dueño del panel') : falta('Dueño del panel', 'La primera persona que se registre queda como dueño: hazlo antes de compartir el link'))],
  ['Ciudades de Effi', async () => {
    const n = (await leerTodo('dpq_ciudades_effi?select=id_ciudad')).length;
    return n ? bien('Ciudades de Effi', `${n}`) : falta('Ciudades de Effi', 'pnpm integracion:ciudades');
  }],
]);

await grupo('Funciones', [
  ...Object.keys(FUNCIONES).map((f) => [f, async () => revisarFuncion(f, (await llamar(f)).status)]),
  ['Secretos de las funciones', async () => {
    const token = await rpc('effi_sync_token_valor');
    const res = await llamar('tiendas-sync?accion=variables', { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } });
    if (!res.ok) return falta('Secretos de las funciones', `no se pudo preguntar (HTTP ${res.status})`);
    return revisarVariables(await res.json());
  }],
]);

await grupo('Effi', [['API key', async () => {
  claves = await rpc('effi_get_api_keys');
  const cuentas = [...new Set([...tiendas.values()].map((t) => t.cuenta_effi).filter(Boolean))];
  if (!cuentas.length) return falta('API key', 'ninguna tienda tiene cuenta de Effi');
  return Promise.all(cuentas.map(async (c) => {
    const k = claves.find((x) => x.slug === c)?.api_key;
    if (!k) return falta(`API key de ${c}`, 'sin guardar: conectar-cuenta-effi.sql');
    const r = await new EffiClient({ apiKey: k, baseUrl: process.env.EFFI_API_BASE || undefined }).get('articulo', { por_pagina: 1 });
    return r.total ? bien(`API key de ${c}`, `${r.total} artículos`) : mirar(`API key de ${c}`, 'responde, pero sin artículos');
  }));
}]]);

for (const marca of marcas) {
  const t = tiendas.get(marca);
  const pasos = [['Configuración', async () => revisarTienda(t)]];
  if (t) {
    let shopify;
    const conexion = () => { exigirEntorno(variablesShopify(marca)); return (shopify ??= shopifyDeMarca(marca, t.shop)); };
    pasos.push(
      ['Shopify', async () => {
        const d = await conexion().graphql(
          'query{ currentAppInstallation{ accessScopes{ handle } } shop{ currencyCode ianaTimezone } locations(first:50){ nodes{ id name isActive } } }');
        return [bien('Token de Shopify', t.shop), revisarPermisos(d.currentAppInstallation.accessScopes.map((a) => a.handle)), ...revisarShopify({ shop: d.shop, ubicaciones: d.locations.nodes }, t)];
      }],
      ['Avisos de pedidos', async () => revisarWebhook(await avisosDePedidos(conexion()), urlWebhook(), TOPICOS_PEDIDOS)],
      ['Productos cruzados', async () => {
        const v = await leerTodo(`dpq_mapa_variantes?marca=eq.${marca}&select=variant_id,effi_articulo,inventory_item_id`);
        return revisarCruce(await variantesDeShopify(conexion()), v);
      }],
    );
  }
  await grupo(marca === 'dituti' ? 'Dituti' : 'Party Queen', pasos);
}

linea(`\n${resumen(todo)}`);
if (todo.some((r) => r.estado === 'falta')) process.exitCode = 1;
