#!/usr/bin/env node
// Revisa los dos temas con theme check (el mismo motor de `shopify theme check`, paquete @shopify/theme-check-node).
//
//   pnpm temas:revisar                revisa dist/dituti y dist/partyqueen (los arma antes si faltan)
//   pnpm temas:revisar -- dituti      revisa uno
//
// Regla de aprobación:
//   1. Los archivos propios (capas _compartido y de marca) no pueden tener errores.
//   2. Los archivos de Dawn (sin tocar o con parche o reemplazados) no pueden tener errores NUEVOS respecto a Dawn solo:
//      se corre theme check sobre Dawn puro (línea base) y solo cuentan los errores que no estaban allí.
// Las advertencias y la información se muestran pero no reprueban. Sin tienda no hay vista previa: esto revisa
// estructura, Liquid, esquemas, referencias y accesibilidad estática, no cómo se ve.

import { existsSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErrorCapa } from './lib/armado.mjs';
import { EXCLUIR_DAWN, leerLock, obtenerDawn } from './lib/dawn.mjs';
import { MARCAS, armarMarca } from './armar-tema.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SEVERIDAD = ['error', 'advertencia', 'info'];

async function correrThemeCheck(carpeta) {
  const { check } = await import('@shopify/theme-check-node');
  const config = existsSync(join(carpeta, '.theme-check.yml')) ? join(carpeta, '.theme-check.yml') : undefined;
  const ofensas = await check(carpeta, config);
  return ofensas.map((o) => ({
    archivo: relative(carpeta, fileURLToPath(o.uri)).split(sep).join('/'),
    regla: o.check,
    severidad: o.severity,
    mensaje: o.message,
    linea: (o.start?.line ?? 0) + 1,
  }));
}

const clave = (o) => `${o.regla}|${o.archivo}|${o.mensaje}`;

export function evaluar(ofensas, origen, base) {
  const enBase = new Set(base.map(clave));
  const propiosConError = [];
  const nuevosEnDawn = [];
  const advertenciasPropias = [];
  for (const o of ofensas) {
    const de = origen[o.archivo] ?? 'dawn';
    // Propio = lo que escribimos nosotros (capas compartida y de marca, incluidos los reemplazos de archivos de Dawn).
    // "dawn", "dawn+parche:..." y "dawn+<capa>" siguen siendo archivos de Dawn: solo cuentan los errores nuevos.
    const propio = de !== 'dawn' && !de.startsWith('dawn+');
    if (o.severidad === 0) {
      if (propio) propiosConError.push(o);
      else if (!enBase.has(clave(o))) nuevosEnDawn.push(o);
    } else if (propio && o.severidad === 1) advertenciasPropias.push(o);
  }
  return { propiosConError, nuevosEnDawn, advertenciasPropias };
}

const mostrar = (o) => `    ${o.archivo}:${o.linea}  [${SEVERIDAD[o.severidad] ?? o.severidad}] ${o.regla}: ${o.mensaje}`;

export async function principal(argv) {
  const marcas = argv.filter((a) => MARCAS.includes(a));
  const objetivos = marcas.length ? marcas : [...MARCAS];
  const lock = leerLock(join(RAIZ, 'scripts', 'dawn.lock.json'));
  const dist = join(RAIZ, 'dist');
  mkdirSync(dist, { recursive: true });

  const dawn = await obtenerDawn({ lock, cacheDir: join(RAIZ, '.cache', 'dawn') });

  // Línea base: Dawn solo, con las mismas exclusiones del armado.
  const carpetaBase = join(dist, '_dawn-base');
  rmSync(carpetaBase, { recursive: true, force: true });
  for (const [ruta, c] of dawn.arbol) {
    if (EXCLUIR_DAWN.some((p) => ruta === p || ruta.startsWith(`${p}/`))) continue;
    const destino = join(carpetaBase, ...ruta.split('/'));
    mkdirSync(dirname(destino), { recursive: true });
    writeFileSync(destino, c);
  }
  const base = await correrThemeCheck(carpetaBase);
  const erroresBase = base.filter((o) => o.severidad === 0).length;
  console.log(`Dawn ${lock.etiqueta} solo: ${erroresBase} errores de línea base (${base.length} avisos en total).`);

  let fallo = false;
  for (const marca of objetivos) {
    const carpeta = join(dist, marca);
    if (!existsSync(join(dist, `${marca}.capa.json`))) await armarMarca(marca, dawn, lock, dist);
    const origen = JSON.parse(readFileSync(join(dist, `${marca}.capa.json`), 'utf8')).archivos;
    const ofensas = await correrThemeCheck(carpeta);
    const { propiosConError, nuevosEnDawn, advertenciasPropias } = evaluar(ofensas, origen, base);
    const total = (s) => ofensas.filter((o) => o.severidad === s).length;
    console.log(`\n${marca}: ${total(0)} errores, ${total(1)} advertencias, ${total(2)} info en ${Object.keys(origen).length} archivos.`);
    if (propiosConError.length) {
      fallo = true;
      console.log(`  ✖ ${propiosConError.length} error(es) en archivos propios:\n${propiosConError.map(mostrar).join('\n')}`);
    }
    if (nuevosEnDawn.length) {
      fallo = true;
      console.log(`  ✖ ${nuevosEnDawn.length} error(es) NUEVO(s) en archivos de Dawn (no están en Dawn solo):\n${nuevosEnDawn.map(mostrar).join('\n')}`);
    }
    if (advertenciasPropias.length) {
      console.log(`  ⚠ ${advertenciasPropias.length} advertencia(s) en archivos propios:\n${advertenciasPropias.map(mostrar).join('\n')}`);
    }
    if (!propiosConError.length && !nuevosEnDawn.length) console.log('  ✔ sin errores propios ni nuevos en Dawn');
  }
  if (fallo) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal(process.argv.slice(2)).catch((e) => {
    console.error(e instanceof ErrorCapa ? `✖ ${e.message}` : e);
    process.exit(1);
  });
}
