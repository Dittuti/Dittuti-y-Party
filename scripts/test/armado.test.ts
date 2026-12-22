import { describe, expect, it } from 'vitest';
// @ts-expect-error módulo .mjs sin tipos
import { ErrorCapa, aplicarCapa, aplicarParche, armarTema, crearZip, crc32, fusionarJson, hashContenido, leerTar, listarZip, parsearJson, validarArbol } from '../lib/armado.mjs';
import { tarGz } from './ayuda-tar.ts';

const mapa = (o: Record<string, string>) => new Map(Object.entries(o));
const capa = (nombre: string, archivos: Record<string, string>, manifiesto: Record<string, unknown> = {}, fusionar: Record<string, string> = {}) => ({
  nombre, archivos: mapa(archivos), fusionar: mapa(fusionar), manifiesto,
});

describe('capas', () => {
  const dawn = mapa({ 'layout/theme.liquid': '<head>{{ content_for_header }}</head>', 'templates/index.json': '{}', 'sections/a.liquid': 'a' });

  it('suma archivos nuevos y recuerda de dónde viene cada uno', () => {
    const { arbol, origen } = armarTema({ dawn, capas: [capa('compartido', { 'assets/x.js': 'x' })] });
    expect(arbol.get('assets/x.js')).toBe('x');
    expect(origen.get('assets/x.js')).toBe('compartido');
    expect(origen.get('sections/a.liquid')).toBe('dawn');
  });

  it('un choque no declarado con Dawn falla con mensaje claro', () => {
    expect(() => armarTema({ dawn, capas: [capa('marca', { 'templates/index.json': '{"a":1}' })] })).toThrow(/choca con el de dawn.*sobrescribe/);
  });

  it('un choque declarado se acepta y gana la capa de arriba', () => {
    const { arbol } = armarTema({ dawn, capas: [capa('marca', { 'templates/index.json': '{"a":1}' }, { sobrescribe: ['templates/index.json'] })] });
    expect(arbol.get('templates/index.json')).toBe('{"a":1}');
  });

  it('declarar un reemplazo que no choca (el archivo ya no existe en Dawn) falla', () => {
    expect(() => armarTema({ dawn, capas: [capa('marca', { 'templates/otro.json': '{}' }, { sobrescribe: ['templates/otro.json'] })] })).toThrow(/no existe en las capas de abajo/);
  });

  it('declarar un reemplazo que la capa no trae falla', () => {
    expect(() => armarTema({ dawn, capas: [capa('marca', {}, { sobrescribe: ['templates/index.json'] })] })).toThrow(/no trae ese archivo/);
  });

  it('un archivo requerido que falta falla', () => {
    expect(() => armarTema({ dawn, capas: [capa('marca', {}, { requeridos: ['assets/marca.css'] })] })).toThrow(/falta el archivo requerido "assets\/marca.css"/);
  });

  it('dos capas no pueden pisarse entre sí sin declararlo', () => {
    expect(() => armarTema({ dawn, capas: [capa('compartido', { 'assets/x.js': '1' }), capa('marca', { 'assets/x.js': '2' })] })).toThrow(/choca con el de compartido/);
  });
});

describe('parches de texto', () => {
  const t = 'a {{ x }} b';
  it('inserta antes, después y reemplaza', () => {
    expect(aplicarParche(t, { archivo: 'f', ancla: '{{ x }}', modo: 'antes', contenido: '[' }, 'c')).toBe('a [{{ x }} b');
    expect(aplicarParche(t, { archivo: 'f', ancla: '{{ x }}', modo: 'despues', contenido: ']' }, 'c')).toBe('a {{ x }}] b');
    expect(aplicarParche(t, { archivo: 'f', ancla: '{{ x }}', modo: 'reemplazar', contenido: 'Z' }, 'c')).toBe('a Z b');
  });
  it('un ancla que no está avisa que quizá cambió Dawn', () => {
    expect(() => aplicarParche(t, { archivo: 'f', ancla: 'no', contenido: 'x' }, 'c')).toThrow(/Cambió la versión de Dawn/i);
  });
  it('un ancla repetida falla', () => {
    expect(() => aplicarParche('aa', { archivo: 'f', ancla: 'a', contenido: 'x' }, 'c')).toThrow(/aparece 2 veces/);
  });
  it('un modo desconocido falla', () => {
    expect(() => aplicarParche(t, { archivo: 'f', ancla: 'a', modo: 'raro', contenido: 'x' }, 'c')).toThrow(/modo/);
  });
  it('la capa aplica los parches y los anota en el origen', () => {
    const dawn = mapa({ 'layout/theme.liquid': '<head>{{ content_for_header }}</head>' });
    const { arbol, origen } = armarTema({ dawn, capas: [capa('c', {}, { parches: [{ archivo: 'layout/theme.liquid', ancla: '{{ content_for_header }}', modo: 'antes', contenido: 'X' }] })] });
    expect(arbol.get('layout/theme.liquid')).toBe('<head>X{{ content_for_header }}</head>');
    expect(origen.get('layout/theme.liquid')).toBe('dawn+parche:c');
  });
  it('un parche sobre un archivo que no existe falla', () => {
    expect(() => aplicarCapa(new Map(), new Map(), capa('c', {}, { parches: [{ archivo: 'x', ancla: 'a', contenido: 'b' }] }))).toThrow(/no existe/);
  });
});

describe('fusionar', () => {
  it('suma matrices, mezcla objetos y rechaza valores en conflicto', () => {
    expect(fusionarJson([{ name: 'a' }], [{ name: 'b' }])).toEqual([{ name: 'a' }, { name: 'b' }]);
    expect(fusionarJson({ x: { a: 1 } }, { x: { b: 2 }, y: 3 })).toEqual({ x: { a: 1, b: 2 }, y: 3 });
    expect(fusionarJson({ a: 1 }, { a: 1 })).toEqual({ a: 1 });
    expect(() => fusionarJson({ a: 1 }, { a: 2 })).toThrow(ErrorCapa);
    expect(() => fusionarJson([{ id: 'z' }], [{ id: 'z' }])).toThrow(/ya tiene un elemento "z"/);
  });
  it('mezcla el archivo de fusionar/ con el de abajo', () => {
    const dawn = mapa({ 'config/settings_schema.json': '[{"name":"Dawn"}]' });
    const { arbol } = armarTema({ dawn, capas: [capa('c', {}, {}, { 'config/settings_schema.json': '[{"name":"Propio"}]' })] });
    expect(JSON.parse(arbol.get('config/settings_schema.json') as string)).toEqual([{ name: 'Dawn' }, { name: 'Propio' }]);
  });
  it('fusionar sin archivo base falla', () => {
    expect(() => armarTema({ dawn: new Map(), capas: [capa('c', {}, {}, { 'config/x.json': '{}' })] })).toThrow(/no tiene archivo base/);
  });
});

describe('JSON con comentarios', () => {
  it('lee comentarios sin tocar las cadenas', () => {
    expect(parsearJson('/* c */ { "a": "// no", // x\n "b": 1 }')).toEqual({ a: '// no', b: 1 });
    expect(() => parsearJson('{ a }', 'f.json')).toThrow(/f.json: JSON inválido/);
  });
});

describe('tar.gz, hash y zip', () => {
  it('lee el commit del encabezado global y quita la carpeta raíz', async () => {
    const { gunzipSync } = await import('node:zlib');
    const { archivos, comentario } = leerTar(gunzipSync(tarGz({ 'a/b.txt': 'hola' }, 'c'.repeat(40))));
    expect(comentario).toBe('c'.repeat(40));
    expect(archivos.get('a/b.txt')?.toString()).toBe('hola');
  });
  it('el hash no depende del orden y cambia con el contenido', () => {
    expect(hashContenido(mapa({ b: '2', a: '1' }))).toBe(hashContenido(mapa({ a: '1', b: '2' })));
    expect(hashContenido(mapa({ a: '1' }))).not.toBe(hashContenido(mapa({ a: '2' })));
  });
  it('el zip lista todos los archivos con CRC correcto y es determinista', () => {
    const arbol = mapa({ 'assets/a.js': 'x'.repeat(500), 'layout/b.liquid': 'hola', '.theme-check.yml': 'ocultos fuera' });
    const zip = crearZip(arbol, { excluir: (r: string) => r.startsWith('.') });
    const e = listarZip(zip);
    expect(e.map((x: { nombre: string }) => x.nombre)).toEqual(['assets/a.js', 'layout/b.liquid']);
    expect(e[1].crc).toBe(crc32(Buffer.from('hola')));
    expect(crearZip(arbol, { excluir: (r: string) => r.startsWith('.') }).equals(zip)).toBe(true);
  });
});

describe('validación del árbol armado', () => {
  const esquema = (s: unknown) => `{% schema %}${JSON.stringify(s)}{% endschema %}`;
  const base = () => mapa({
    'sections/s.liquid': esquema({ name: 's', settings: [{ id: 'a', type: 'text' }], blocks: [{ type: 'b', name: 'b', settings: [{ id: 'z', type: 'text' }] }] }),
  });
  it('acepta una plantilla correcta', () => {
    const t = base(); t.set('templates/index.json', JSON.stringify({ sections: { s: { type: 's', settings: { a: '1' }, blocks: { b1: { type: 'b', settings: { z: '1' } } }, block_order: ['b1'] } }, order: ['s'] }));
    expect(validarArbol(t)).toEqual([]);
  });
  it('detecta sección inexistente, ajuste y bloque que no existen, y orden roto', () => {
    const t = base(); t.set('templates/index.json', JSON.stringify({ sections: { x: { type: 'no-existe' }, s: { type: 's', settings: { malo: 1 }, blocks: { b1: { type: 'otro' } }, block_order: [] } }, order: ['s', 'fantasma'] }));
    const e = validarArbol(t).join('\n');
    expect(e).toMatch(/no-existe/);
    expect(e).toMatch(/ajuste "malo"/);
    expect(e).toMatch(/tipo "otro"/);
    expect(e).toMatch(/"fantasma"/);
  });
  it('rechaza carpetas que Shopify no acepta', () => {
    expect(validarArbol(mapa({ 'legales/x.md': 'x' })).join()).toMatch(/Shopify no acepta la carpeta "legales\/"/);
  });
  it('un JSON roto se reporta', () => {
    expect(validarArbol(mapa({ 'templates/x.json': '{' })).join()).toMatch(/JSON inválido/);
  });
});
