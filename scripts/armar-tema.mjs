#!/usr/bin/env node
// Arma los temas de Shopify: Dawn (etiqueta fija y verificada) + themes/_compartido + themes/<marca>.
//
//   pnpm temas                      arma las dos marcas
//   pnpm temas -- dituti            arma una
//   pnpm temas -- --dawn-dir RUTA   usa una copia local de Dawn (se verifica igual contra el lock)
//   pnpm temas -- --sin-red         solo con la caché de .cache/dawn
//   pnpm temas -- --fijar-dawn --commit SHA   descarga fresco ese commit y muestra el hash para escribir el lock
//                                    (cambiar de versión de Dawn exige pasar el commit nuevo a propósito)
//
// Salida (fuera de git): dist/<marca>/ (carpeta lista para `shopify theme push`), dist/<marca>.zip (para subir en el
// admin) y dist/<marca>.capa.json (de qué capa viene cada archivo; lo usa pnpm temas:revisar).
// Sin tienda no se sube nada: este script solo escribe en dist/.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ErrorCapa, armarTema, comoTexto, crearZip, esTexto, hashContenido, parsearJson, sha256, validarArbol } from './lib/armado.mjs';
import { EXCLUIR_DAWN, leerLock, obtenerDawn } from './lib/dawn.mjs';

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const MARCAS = ['dituti', 'partyqueen'];

function leerCapa(nombre, dir) {
  if (!existsSync(dir)) throw new ErrorCapa(`No existe la carpeta de la capa "${nombre}" (${dir}).`);
  const archivos = new Map();
  const fusionar = new Map();
  let excluir = [];
  const recorrer = (d) => {
    for (const e of readdirSync(d)) {
      const ruta = join(d, e);
      if (statSync(ruta).isDirectory()) {
        recorrer(ruta);
        continue;
      }
      const rel = relative(dir, ruta).split(sep).join('/');
      if (rel === 'capa.json' || excluir.some((p) => rel === p || rel.startsWith(`${p}/`))) continue;
      const crudo = readFileSync(ruta);
      const contenido = esTexto(rel) ? comoTexto(crudo) : crudo;
      if (rel.startsWith('fusionar/')) fusionar.set(rel.slice('fusionar/'.length), contenido);
      else archivos.set(rel, contenido);
    }
  };
  const rutaManifiesto = join(dir, 'capa.json');
  if (!existsSync(rutaManifiesto)) throw new ErrorCapa(`La capa "${nombre}" no tiene capa.json (${rutaManifiesto}).`);
  const manifiesto = parsearJson(readFileSync(rutaManifiesto, 'utf8'), rutaManifiesto);
  excluir = manifiesto.excluir ?? [];
  recorrer(dir);
  return { nombre, archivos, fusionar, manifiesto };
}

function escribirDist(dist, arbol) {
  rmSync(dist, { recursive: true, force: true });
  for (const [ruta, c] of arbol) {
    const destino = join(dist, ...ruta.split('/'));
    mkdirSync(dirname(destino), { recursive: true });
    writeFileSync(destino, c);
  }
}

// Al zip no van archivos ocultos ni documentación de la raíz (LICENSE.md se queda: es la licencia de Dawn).
export const excluirDelZip = (ruta) => ruta.startsWith('.') || ruta.includes('/.') || (!ruta.includes('/') && ruta.endsWith('.md') && ruta !== 'LICENSE.md');

export async function armarMarca(marca, dawn, lock, salida) {
  const capas = [leerCapa('_compartido', join(RAIZ, 'themes', '_compartido')), leerCapa(marca, join(RAIZ, 'themes', marca))];
  const { arbol, origen } = armarTema({ dawn: dawn.arbol, capas, excluirDawn: EXCLUIR_DAWN });
  const errores = validarArbol(arbol, { marca, origen });
  if (errores.length) throw new ErrorCapa(`El tema ${marca} armó pero tiene ${errores.length} problema(s):\n  - ${errores.join('\n  - ')}`);

  const carpeta = join(salida, marca);
  escribirDist(carpeta, arbol);
  const zip = crearZip(arbol, { excluir: excluirDelZip });
  writeFileSync(join(salida, `${marca}.zip`), zip);
  const mapa = {
    marca,
    dawn: { etiqueta: lock.etiqueta, commit: lock.commit },
    contenido_sha256: hashContenido(arbol),
    zip_sha256: sha256(zip),
    archivos: Object.fromEntries([...origen].sort(([a], [b]) => a.localeCompare(b))),
  };
  writeFileSync(join(salida, `${marca}.capa.json`), `${JSON.stringify(mapa, null, 2)}\n`);
  const propios = [...origen.values()].filter((o) => o !== 'dawn').length;
  return { marca, archivos: arbol.size, propios, zipBytes: zip.length, carpeta, zip: join(salida, `${marca}.zip`) };
}

function leerArgumentos(argv) {
  const a = { marcas: [], dawnDir: null, sinRed: false, fijarCommit: null, fijar: false };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === '--') continue;
    if (x === '--dawn-dir') a.dawnDir = resolve(argv[++i] ?? '');
    else if (x === '--sin-red') a.sinRed = true;
    else if (x === '--fijar-dawn') a.fijar = true;
    else if (x === '--commit') a.fijarCommit = argv[++i] ?? '';
    else if (MARCAS.includes(x)) a.marcas.push(x);
    else throw new ErrorCapa(`Argumento desconocido: ${x}. Marcas: ${MARCAS.join(', ')}.`);
  }
  if (a.fijar && !a.fijarCommit) throw new ErrorCapa('--fijar-dawn exige --commit <sha de 40 caracteres>.');
  if (!a.fijar && a.fijarCommit) throw new ErrorCapa('--commit solo se usa con --fijar-dawn.');
  if (!a.marcas.length) a.marcas = [...MARCAS];
  return a;
}

export async function principal(argv) {
  const args = leerArgumentos(argv);
  const lock = leerLock(join(RAIZ, 'scripts', 'dawn.lock.json'));
  const dawn = await obtenerDawn({ lock, cacheDir: join(RAIZ, '.cache', 'dawn'), dawnDir: args.dawnDir, sinRed: args.sinRed, fijarCommit: args.fijar ? args.fijarCommit : null });
  console.log(`Dawn ${lock.etiqueta} (${(args.fijarCommit ?? lock.commit).slice(0, 7)}) desde ${dawn.fuente}: ${dawn.arbol.size} archivos.`);
  if (args.fijar) {
    const hash = hashContenido(dawn.arbol);
    console.log(`\ncontenido_sha256: ${hash}\ncomentario del tar (commit): ${dawn.comentario ?? '(no disponible: no se descargó ahora)'}\narchivos: ${dawn.arbol.size}`);
    console.log(`\nEscribe en scripts/dawn.lock.json: commit ${args.fijarCommit}, contenido_sha256 y la etiqueta correspondiente; revisa el diff y haz commit.`);
    return;
  }
  const salida = join(RAIZ, 'dist');
  mkdirSync(salida, { recursive: true });
  for (const marca of args.marcas) {
    const r = await armarMarca(marca, dawn, lock, salida);
    console.log(`✔ ${marca}: ${r.archivos} archivos (${r.propios} propios o modificados) → ${relative(RAIZ, r.carpeta)}/ y ${relative(RAIZ, r.zip)} (${(r.zipBytes / 1024).toFixed(0)} KB)`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal(process.argv.slice(2)).catch((e) => {
    console.error(e instanceof ErrorCapa ? `✖ ${e.message}` : e);
    process.exit(1);
  });
}
