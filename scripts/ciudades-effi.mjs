#!/usr/bin/env node
// Llena `dpq_ciudades_effi`: departamento de Shopify (ANT, DC…) + ciudad normalizada → id_provincia e id_ciudad de Effi.
// Sin este cruce no se puede crear la orden de venta (la dirección del cliente va como ids de país/provincia/ciudad).
// Fuente: GET api/provincia?pais=47 (Colombia) y GET api/ciudad?provincia=<id> de la cuenta Effi de la tienda (son tablas globales).
//
// SIMULA por defecto; solo escribe con --aplicar. Nunca borra filas. Lo que no cruza (provincias sin código de departamento,
// nombres repetidos) se lista, no se adivina.
//
// Uso:
//   node --experimental-transform-types --env-file=.env scripts/ciudades-effi.mjs [--cuenta SLUG] [--aplicar]
// Necesita: SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY. Sin --cuenta usa la cuenta Effi de la primera tienda de dpq_tiendas.

import { cruzarCiudades, diferenciarFilas } from '../packages/cod/src/index.ts';
import { EffiClient } from '../packages/effi/src/index.ts';
import { crearSupabase, exigirEntorno, leerArgumentos, linea, subirPorLotes } from './lib-integraciones.mjs';

const args = leerArgumentos(process.argv.slice(2));
exigirEntorno(['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);
const PAIS_COLOMBIA = 47;

const { sb, rpc, leerTodo } = crearSupabase(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
let cuenta = typeof args.cuenta === 'string' ? args.cuenta : null;
if (!cuenta) {
  const [t] = await sb('dpq_tiendas?cuenta_effi=not.is.null&select=cuenta_effi&limit=1');
  cuenta = t?.cuenta_effi ?? null;
}
if (!cuenta) throw new Error('No hay cuenta Effi: pasa --cuenta SLUG o configura cuenta_effi en dpq_tiendas');
const claves = await rpc('effi_get_api_keys');
const apiKey = claves.find((c) => c.slug === cuenta)?.api_key;
if (!apiKey) throw new Error(`Sin API key de Effi en Vault para ${cuenta}`);
const effi = new EffiClient({ apiKey, baseUrl: process.env.EFFI_API_BASE || undefined });

const leerEffi = async (ruta, params) => {
  const filas = [];
  for await (const pag of effi.paginas(ruta, params)) filas.push(...(JSON.parse(pag.raw).data ?? []));
  return filas;
};
const provincias = await leerEffi('provincia', { pais: PAIS_COLOMBIA });
const ciudades = [];
for (const p of provincias) ciudades.push(...(await leerEffi('ciudad', { provincia: p.id })));

const cruce = cruzarCiudades(provincias, ciudades);
const existentes = await leerTodo('dpq_ciudades_effi?select=departamento_codigo,ciudad_normalizada,id_provincia,id_ciudad');
const dif = diferenciarFilas(existentes, cruce.filas, (f) => `${f.departamento_codigo}|${f.ciudad_normalizada}`);

linea(`${args.aplicar ? 'APLICANDO' : 'SIMULACIÓN'} · cuenta ${cuenta} · ${provincias.length} provincias · ${ciudades.length} ciudades en Effi`);
linea(`Filas a cargar: ${cruce.filas.length}  →  nuevas ${dif.nuevas.length} · cambiadas ${dif.cambiadas.length} · iguales ${dif.iguales}`);
for (const c of dif.cambiadas.slice(0, 30)) linea(`  cambia ${c.antes.departamento_codigo}/${c.antes.ciudad_normalizada}: ${c.antes.id_ciudad} → ${c.despues.id_ciudad}`);
if (cruce.provinciasSinCodigo.length) linea(`\nProvincias de Effi sin código de departamento de Shopify (sus ciudades NO se cargan): ${cruce.provinciasSinCodigo.join(', ')}`);
if (cruce.ambiguas.length) {
  linea(`\nNombres ambiguos (no se cargan sin el paréntesis):`);
  for (const a of cruce.ambiguas) linea(`  - ${a.departamento}/${a.clave}: ${a.ciudades.join(' | ')}`);
}
for (const a of cruce.avisos) linea(`Aviso: ${a}`);
if (dif.soloEnBase.length) linea(`\nEn la base y ya no en Effi (no se borran): ${dif.soloEnBase.length}`);

if (!args.aplicar) {
  linea('\nSimulación: no se escribió nada. Revisa el reporte y repite con --aplicar.');
} else {
  await subirPorLotes(sb, 'dpq_ciudades_effi', 'departamento_codigo,ciudad_normalizada', [...dif.nuevas, ...dif.cambiadas.map((c) => c.despues)], 500);
  linea(`\nListo: ${dif.nuevas.length + dif.cambiadas.length} filas escritas en dpq_ciudades_effi.`);
}
