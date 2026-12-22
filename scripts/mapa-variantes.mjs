#!/usr/bin/env node
// Llena `dpq_mapa_variantes`: cruza cada variante de Shopify con su artículo de Effi.
//   --cruce archivo.json   usa el cruce confirmado por el cliente: [{ "marca", "handle", "opcion", "articulo" }], con el id del artículo.
//   sin --cruce            cruza por SKU = referencia. En Effi hay referencias repetidas entre colores: esas no cruzan así.
// De este cruce dependen el inventario (tiendas-sync) y las órdenes de venta (cada concepto lleva el id del artículo de Effi).
//
// SIMULA por defecto: lee Shopify, Effi y la base, y muestra qué cargaría y qué NO cruza. Solo escribe con --aplicar.
// Nunca borra filas. Lo que no cruza no se adivina: se lista para que alguien lo agregue al cruce confirmado.
//
// Uso (desde la raíz del repo, con el .env del servidor/equipo del proyecto):
//   node --experimental-transform-types --env-file=.env scripts/mapa-variantes.mjs --marca dituti
//   node --experimental-transform-types --env-file=.env scripts/mapa-variantes.mjs --marca dituti --cruce ruta/cruce.json --aplicar
// Necesita: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SHOPIFY_API_VERSION, SHOPIFY_<MARCA>_CLIENT_ID y SHOPIFY_<MARCA>_CLIENT_SECRET.
// Permisos de la app de Shopify: read_products. Las API keys de Effi se leen de Vault (effi_get_api_keys), como las funciones.

import { readFileSync } from 'node:fs';
import { aplicarCruceConfirmado, cruzarVariantes, diferenciarFilas } from '../packages/cod/src/index.ts';
import { EffiClient } from '../packages/effi/src/index.ts';
import { crearSupabase, exigirEntorno, leerArgumentos, linea, subirPorLotes } from './lib-integraciones.mjs';
import { exigirMarca, shopifyDeMarca, variablesShopify, variantesDeShopify } from './lib/tienda.mjs';

const args = leerArgumentos(process.argv.slice(2));
const marca = exigirMarca(args.marca);
if (args.cruce !== undefined && typeof args.cruce !== 'string') throw new Error('Indica el archivo: --cruce ruta/cruce.json');
const confirmados = args.cruce ? JSON.parse(readFileSync(args.cruce, 'utf8')).filter((c) => c.marca === marca) : null;
if (confirmados && !confirmados.length) throw new Error(`El cruce no tiene filas de ${marca}`);
exigirEntorno(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', ...variablesShopify(marca)]);

const { sb, rpc, leerTodo } = crearSupabase(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const [tienda] = await sb(`dpq_tiendas?marca=eq.${marca}&select=shop,cuenta_effi`);
if (!tienda) throw new Error(`La tienda ${marca} no está en dpq_tiendas`);
if (!tienda.cuenta_effi) throw new Error(`La tienda ${marca} no tiene cuenta_effi configurada`);

// 1. Variantes de Shopify
const shopify = shopifyDeMarca(marca, tienda.shop);
const variantes = await variantesDeShopify(shopify);

// 2. Artículos de Effi
const claves = await rpc('effi_get_api_keys');
const apiKey = claves.find((c) => c.slug === tienda.cuenta_effi)?.api_key;
if (!apiKey) throw new Error(`Sin API key de Effi en Vault para ${tienda.cuenta_effi}`);
const effi = new EffiClient({ apiKey, baseUrl: process.env.EFFI_API_BASE || undefined });
const articulos = [];
for await (const pag of effi.paginas('articulo', {})) {
  for (const a of JSON.parse(pag.raw).data ?? []) articulos.push({ id: a.id, referencia: a.referencia ?? null, descripcion: a.descripcion ?? null });
}

// 3. Cruce y diferencia con lo que ya hay
const cruce = confirmados
  ? { sinSku: [], ambiguos: [], ...aplicarCruceConfirmado(variantes, articulos, confirmados) }
  : { problemas: [], ...cruzarVariantes(variantes, articulos) };
const filas = cruce.mapa.map((f) => ({ marca, ...f }));
const existentes = await leerTodo(`dpq_mapa_variantes?marca=eq.${marca}&select=variant_id,inventory_item_id,sku,effi_articulo`);
const dif = diferenciarFilas(existentes, filas, (f) => f.variant_id);

linea(`${args.aplicar ? 'APLICANDO' : 'SIMULACIÓN'} · ${marca} · ${variantes.length} variantes en Shopify · ${articulos.length} artículos en Effi`);
linea(`Cruzan: ${cruce.mapa.length}  →  nuevas ${dif.nuevas.length} · cambiadas ${dif.cambiadas.length} · iguales ${dif.iguales}`);
for (const c of dif.cambiadas) linea(`  cambia ${c.antes.sku}: artículo ${c.antes.effi_articulo} → ${c.despues.effi_articulo}`);
const lista = (titulo, xs, f) => { if (xs.length) { linea(`\n${titulo} (${xs.length}):`); for (const x of xs.slice(0, 50)) linea(`  - ${f(x)}`); if (xs.length > 50) linea(`  … y ${xs.length - 50} más`); } };
lista('Errores en el cruce confirmado (hay que corregirlos antes de aplicar)', cruce.problemas, (p) => p);
lista('Variantes SIN SKU en Shopify', cruce.sinSku, (v) => `${v.titulo} [${v.variantId}]`);
lista(confirmados ? 'Variantes que no están en el cruce confirmado' : 'SKU de Shopify que NO existe como referencia en Effi', cruce.sinCruce, (v) => `${v.sku ?? 'sin SKU'} · ${v.titulo}`);
lista('Ambiguos (no se cargan)', cruce.ambiguos, (x) => `${x.sku}: ${x.motivo} → ${x.detalle.join(', ')}`);
lista('Artículos de Effi sin variante en Shopify (informativo)', cruce.articulosSinVariante, (a) => `${a.referencia || a.id} · ${a.descripcion ?? ''}`);
lista('Filas que están en la base y ya no cruzan (no se borran)', dif.soloEnBase, (f) => `${f.sku} → ${f.effi_articulo}`);

if (args.aplicar && cruce.problemas.length) {
  linea('\nNo se escribió nada: corrige los errores del cruce y repite.');
  process.exitCode = 1;
} else if (!args.aplicar) {
  linea('\nSimulación: no se escribió nada. Revisa el reporte y repite con --aplicar.');
} else {
  const aSubir = [...dif.nuevas, ...dif.cambiadas.map((c) => c.despues)].map((f) => ({ ...f, actualizado_en: new Date().toISOString() }));
  await subirPorLotes(sb, 'dpq_mapa_variantes', 'marca,variant_id', aSubir);
  await sb(`dpq_tiendas?marca=eq.${marca}`, { method: 'PATCH', body: JSON.stringify({ variantes_shopify: variantes.length }) });
  linea(`\nListo: ${aSubir.length} filas escritas en dpq_mapa_variantes.`);
}
