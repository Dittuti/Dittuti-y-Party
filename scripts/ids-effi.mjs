#!/usr/bin/env node
// Lista los ids de Effi que pide supabase/scripts/configurar-tiendas.sql: sucursales, bodegas, centros de costos, formas de pago y flete.
// SOLO LEE. No muestra clientes: el tercero con el que se registran las órdenes se elige en Effi con el cliente y se copia su código.
//
// Uso:  pnpm integracion:ids --cuenta PAMT_CO
// Necesita: SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY. La API key de Effi se lee de Vault.

import { EffiClient } from '../packages/effi/src/index.ts';
import { crearSupabase, exigirEntorno, leerArgumentos, linea } from './lib-integraciones.mjs';

const args = leerArgumentos(process.argv.slice(2));
if (typeof args.cuenta !== 'string') throw new Error('Indica la cuenta de Effi: --cuenta PAMT_CO');
exigirEntorno(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);
const { rpc } = crearSupabase(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const apiKey = (await rpc('effi_get_api_keys')).find((c) => c.slug === args.cuenta)?.api_key;
if (!apiKey) throw new Error(`Sin API key de Effi en Vault para ${args.cuenta}`);
const effi = new EffiClient({ apiKey, baseUrl: process.env.EFFI_API_BASE || undefined });

const leer = async (ruta) => {
  const filas = [];
  for await (const pag of effi.paginas(ruta, {})) filas.push(...(JSON.parse(pag.raw).data ?? []));
  return filas;
};
const nombre = (f) => f.nombre ?? f.descripcion ?? f.razon_social ?? '(sin nombre)';
const mostrar = (titulo, filas) => {
  linea(`\n${titulo}`);
  for (const f of filas) linea(`  ${f.id} · ${nombre(f)}`);
  if (!filas.length) linea('  (ninguno)');
};

for (const [titulo, ruta] of [['Sucursales (v_sucursal)', 'sucursal'], ['Centros de costos (v_centro_costos)', 'centro_costos'], ['Formas de pago (v_forma_pago_cod y v_forma_pago_linea)', 'forma_pago']]) {
  try { mostrar(titulo, await leer(ruta)); }
  catch (e) { linea(`\n${titulo}\n  no se pudo leer: ${e.message}`); }
}
const articulos = await leer('articulo');
const bodegas = new Map();
for (const a of articulos) {
  for (const b of a.lista_stock_bodegas ?? []) {
    const k = `sucursal ${b.sucursal} · bodega ${b.bodega}`;
    const x = bodegas.get(k) ?? { articulos: 0, unidades: 0 };
    if (Number(b.stock) > 0) { x.articulos++; x.unidades += Number(b.stock); }
    bodegas.set(k, x);
  }
}
linea('\nBodegas (v_bodega), según el stock de los artículos');
for (const [k, x] of bodegas) linea(`  ${k} · ${x.articulos} artículos con stock, ${x.unidades} unidades`);
mostrar('Artículos que parecen flete o envío (v_articulo_flete)', articulos.filter((a) => /flete|env[ií]o|domicilio/i.test(nombre(a))));
