// Descarga y verificación de Dawn (Shopify/dawn) en una etiqueta fija. Es la única parte que usa red.
// La verificación tiene dos candados: el commit que GitHub escribe dentro del tar.gz y el hash del contenido
// extraído, ambos guardados en scripts/dawn.lock.json. Si cualquiera no coincide, no se arma nada.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { ErrorCapa, hashContenido, leerTarGz } from './armado.mjs';

export const EXCLUIR_DAWN = ['.github', '.gitignore', '.prettierrc.json', 'release-notes.md', 'README.md'];

export function leerLock(ruta) {
  let lock;
  try {
    lock = JSON.parse(readFileSync(ruta, 'utf8'));
  } catch (e) {
    throw new ErrorCapa(`No pude leer ${ruta}: ${e.message}`);
  }
  for (const k of ['repositorio', 'etiqueta', 'commit']) if (!lock[k]) throw new ErrorCapa(`${ruta}: falta "${k}".`);
  if (!/^[0-9a-f]{40}$/.test(lock.commit)) throw new ErrorCapa(`${ruta}: "commit" tiene que ser un SHA de 40 caracteres.`);
  return lock;
}

/** Se descarga por el SHA del commit, no por la etiqueta (las etiquetas se pueden mover). */
export function urlTar(repositorio, commit) {
  return `https://codeload.github.com/${repositorio}/tar.gz/${commit}`;
}

/** Verifica un árbol de Dawn contra el lock. Devuelve null si está bien o un mensaje si no. */
/**
 * Verifica un árbol de Dawn contra el lock. Devuelve null si está bien o un mensaje si no.
 * `exigirComentario`: en descargas el tar.gz TIENE que traer el commit y ser igual al del lock (si falta, es error).
 */
export function verificarContraLock(arbol, lock, comentarioCommit, { exigirComentario = false } = {}) {
  if (exigirComentario) {
    if (!comentarioCommit) return 'El tar.gz no trae el comentario con el commit: no se puede verificar el origen. No se arma.';
    if (comentarioCommit !== lock.commit) {
      return `El tar.gz es del commit ${comentarioCommit} y el lock fija ${lock.commit}. No se arma.`;
    }
  }
  if (!lock.contenido_sha256) return 'dawn.lock.json no tiene "contenido_sha256". Corre `pnpm temas -- --fijar-dawn --commit <sha>`, revisa y haz commit.';
  const hash = hashContenido(arbol);
  if (hash !== lock.contenido_sha256) {
    return `El contenido de Dawn ${lock.etiqueta} (${hash}) no coincide con el lock (${lock.contenido_sha256}).`;
  }
  return null;
}

function listarDisco(dir, base = dir, salida = new Map()) {
  for (const nombre of readdirSync(dir)) {
    const ruta = join(dir, nombre);
    if (statSync(ruta).isDirectory()) listarDisco(ruta, base, salida);
    else salida.set(relative(base, ruta).split(sep).join('/'), readFileSync(ruta));
  }
  return salida;
}

export function leerCarpeta(dir) {
  return listarDisco(dir);
}

function escribirCarpeta(dir, arbol) {
  rmSync(dir, { recursive: true, force: true });
  for (const [ruta, c] of arbol) {
    const destino = join(dir, ...ruta.split('/'));
    mkdirSync(dirname(destino), { recursive: true });
    writeFileSync(destino, c);
  }
}

export async function descargar(url, intentos = 3) {
  let ultimo;
  for (let i = 1; i <= intentos; i++) {
    try {
      const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      ultimo = e;
      if (i < intentos) await new Promise((r) => setTimeout(r, 1000 * i));
    }
  }
  throw new ErrorCapa(`No pude descargar ${url} tras ${intentos} intentos (${ultimo?.message}). Sin red, usa --dawn-dir con una copia local.`);
}

/**
 * Devuelve { arbol, comentario, fuente }. Orden: --dawn-dir, caché verificada por contenido, descarga por SHA.
 * - La caché solo se escribe después de verificar commit (comentario del tar) y hash del contenido.
 * - `fijarCommit` (modo --fijar-dawn): ignora la caché, descarga fresco ese commit, exige que el tar lo declare igual,
 *   NO escribe caché (el hash aún no está fijado) y devuelve el árbol para calcular el hash.
 * - `descargarFn` se inyecta en las pruebas.
 */
export async function obtenerDawn({ lock, cacheDir, dawnDir, sinRed = false, fijarCommit = null, descargarFn = descargar }) {
  if (fijarCommit) {
    if (!/^[0-9a-f]{40}$/.test(fijarCommit)) throw new ErrorCapa('--commit tiene que ser un SHA completo de 40 caracteres.');
    const { archivos, comentario } = leerTarGz(await descargarFn(urlTar(lock.repositorio, fijarCommit)));
    if (comentario !== fijarCommit) throw new ErrorCapa(`El tar.gz declara el commit "${comentario ?? 'ninguno'}" y se pidió ${fijarCommit}.`);
    return { arbol: archivos, comentario, fuente: `descarga fresca del commit ${fijarCommit}` };
  }
  if (dawnDir) {
    const arbol = leerCarpeta(dawnDir);
    const problema = verificarContraLock(arbol, lock, null);
    if (problema) throw new ErrorCapa(`${dawnDir}: ${problema}`);
    return { arbol, comentario: null, fuente: `carpeta ${dawnDir}` };
  }
  const carpeta = join(cacheDir, lock.commit);
  if (existsSync(carpeta)) {
    const arbol = leerCarpeta(carpeta);
    if (!verificarContraLock(arbol, lock, null)) return { arbol, comentario: null, fuente: `caché ${carpeta}` };
    rmSync(carpeta, { recursive: true, force: true }); // caché alterada o vieja: se descarta
  }
  if (sinRed) throw new ErrorCapa(`No hay caché verificada de Dawn ${lock.etiqueta} y se pidió --sin-red.`);
  const { archivos, comentario } = leerTarGz(await descargarFn(urlTar(lock.repositorio, lock.commit)));
  if (!archivos.size) throw new ErrorCapa('El archivo descargado de Dawn venía vacío.');
  const problema = verificarContraLock(archivos, lock, comentario, { exigirComentario: true });
  if (problema) throw new ErrorCapa(problema);
  escribirCarpeta(carpeta, archivos); // solo después de verificar
  return { arbol: archivos, comentario, fuente: `descarga del commit ${lock.commit}` };
}
