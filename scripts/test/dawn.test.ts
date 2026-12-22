import { mkdtempSync, readdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error módulo .mjs sin tipos
import { hashContenido } from '../lib/armado.mjs';
// @ts-expect-error módulo .mjs sin tipos
import { obtenerDawn, urlTar, verificarContraLock } from '../lib/dawn.mjs';
import { tarGz } from './ayuda-tar.ts';

const COMMIT = 'a'.repeat(40);
const OTRO = 'b'.repeat(40);
const ARCHIVOS = { 'layout/theme.liquid': '<html></html>', 'config/settings_data.json': '{}' };
const arbol = new Map(Object.entries(ARCHIVOS).map(([k, v]) => [k, Buffer.from(v)]));
const lock = { repositorio: 'Shopify/dawn', etiqueta: 'v0', commit: COMMIT, contenido_sha256: hashContenido(arbol) };
const dirs: string[] = [];
const tmp = () => (dirs[dirs.push(mkdtempSync(join(tmpdir(), 'dawn-'))) - 1] as string);
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

describe('descarga de Dawn', () => {
  it('baja por SHA del commit, no por etiqueta', () => {
    expect(urlTar('Shopify/dawn', COMMIT)).toBe(`https://codeload.github.com/Shopify/dawn/tar.gz/${COMMIT}`);
  });

  it('acepta el tar con el commit correcto y escribe la caché solo después de verificar', async () => {
    const cache = tmp();
    const urls: string[] = [];
    const r = await obtenerDawn({ lock, cacheDir: cache, descargarFn: async (u: string) => (urls.push(u), tarGz(ARCHIVOS, COMMIT)) });
    expect(r.arbol.size).toBe(2);
    expect(urls[0]).toContain(COMMIT);
    expect(existsSync(join(cache, COMMIT, 'layout', 'theme.liquid'))).toBe(true);
  });

  it('sin comentario de commit en el tar es error y no deja caché', async () => {
    const cache = tmp();
    await expect(obtenerDawn({ lock, cacheDir: cache, descargarFn: async () => tarGz(ARCHIVOS, null) })).rejects.toThrow(/no trae el comentario/);
    expect(readdirSync(cache)).toEqual([]);
  });

  it('con otro commit en el tar es error y no deja caché', async () => {
    const cache = tmp();
    await expect(obtenerDawn({ lock, cacheDir: cache, descargarFn: async () => tarGz(ARCHIVOS, OTRO) })).rejects.toThrow(/lock fija/);
    expect(readdirSync(cache)).toEqual([]);
  });

  it('contenido distinto con el commit correcto también falla', async () => {
    const cache = tmp();
    await expect(obtenerDawn({ lock, cacheDir: cache, descargarFn: async () => tarGz({ ...ARCHIVOS, 'x.liquid': 'm' }, COMMIT) })).rejects.toThrow(/no coincide/);
    expect(readdirSync(cache)).toEqual([]);
  });

  it('una caché alterada se descarta y se baja de nuevo', async () => {
    const cache = tmp();
    await obtenerDawn({ lock, cacheDir: cache, descargarFn: async () => tarGz(ARCHIVOS, COMMIT) });
    const archivo = join(cache, COMMIT, 'layout', 'theme.liquid');
    writeFileSync(archivo, '<script>malo</script>');
    let bajadas = 0;
    const r = await obtenerDawn({ lock, cacheDir: cache, descargarFn: async () => (bajadas++, tarGz(ARCHIVOS, COMMIT)) });
    expect(bajadas).toBe(1);
    expect(r.fuente).toMatch(/descarga/);
    expect(readFileSync(archivo, 'utf8')).toBe('<html></html>');
  });

  it('caché alterada y sin red: error, no usa la caché mala', async () => {
    const cache = tmp();
    await obtenerDawn({ lock, cacheDir: cache, descargarFn: async () => tarGz(ARCHIVOS, COMMIT) });
    writeFileSync(join(cache, COMMIT, 'layout', 'theme.liquid'), 'x');
    await expect(obtenerDawn({ lock, cacheDir: cache, sinRed: true })).rejects.toThrow(/sin-red/);
  });

  it('la caché buena se usa sin descargar', async () => {
    const cache = tmp();
    await obtenerDawn({ lock, cacheDir: cache, descargarFn: async () => tarGz(ARCHIVOS, COMMIT) });
    const r = await obtenerDawn({ lock, cacheDir: cache, descargarFn: async () => { throw new Error('no debía bajar'); } });
    expect(r.fuente).toMatch(/caché/);
  });

  it('fijar: ignora la caché, exige el commit pedido y no escribe caché', async () => {
    const cache = tmp();
    await obtenerDawn({ lock, cacheDir: cache, descargarFn: async () => tarGz(ARCHIVOS, COMMIT) });
    let bajadas = 0;
    const r = await obtenerDawn({ lock, cacheDir: cache, fijarCommit: OTRO, descargarFn: async () => (bajadas++, tarGz({ 'a.liquid': 'n' }, OTRO)) });
    expect(bajadas).toBe(1);
    expect(r.arbol.has('a.liquid')).toBe(true);
    expect(readdirSync(cache)).toEqual([COMMIT]); // nada nuevo
    await expect(obtenerDawn({ lock, cacheDir: cache, fijarCommit: OTRO, descargarFn: async () => tarGz(ARCHIVOS, COMMIT) })).rejects.toThrow(/declara el commit/);
    await expect(obtenerDawn({ lock, cacheDir: cache, fijarCommit: OTRO, descargarFn: async () => tarGz(ARCHIVOS, null) })).rejects.toThrow(/ninguno/);
    await expect(obtenerDawn({ lock, cacheDir: cache, fijarCommit: 'v16.2.0' })).rejects.toThrow(/40 caracteres/);
  });

  it('verificarContraLock exige el comentario cuando se pide', () => {
    expect(verificarContraLock(arbol, lock, COMMIT, { exigirComentario: true })).toBeNull();
    expect(verificarContraLock(arbol, lock, undefined, { exigirComentario: true })).toMatch(/comentario/);
    expect(verificarContraLock(arbol, { ...lock, contenido_sha256: null }, COMMIT, { exigirComentario: true })).toMatch(/contenido_sha256/);
  });
});
