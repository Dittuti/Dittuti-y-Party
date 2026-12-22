import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
// @ts-expect-error módulo .mjs sin tipos
import { listarZip } from '../lib/armado.mjs';
// @ts-expect-error módulo .mjs sin tipos
import { leerCarpeta, leerLock } from '../lib/dawn.mjs';
// @ts-expect-error módulo .mjs sin tipos
import { armarMarca } from '../armar-tema.mjs';

// Armado de verdad: necesita Dawn en la caché (.cache/dawn/<commit>, la deja `pnpm temas`). Sin caché se omite.
const raiz = new URL('../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const lock = leerLock(join(raiz, 'scripts', 'dawn.lock.json'));
const cache = join(raiz, '.cache', 'dawn', lock.commit);
const hayDawn = existsSync(cache);
const salida = mkdtempSync(join(tmpdir(), 'temas-'));
afterAll(() => rmSync(salida, { recursive: true, force: true }));

describe.skipIf(!hayDawn)('armado de los dos temas con Dawn real', () => {
  const dawn = hayDawn ? { arbol: leerCarpeta(cache) } : { arbol: new Map() };

  for (const marca of ['dituti', 'partyqueen']) {
    describe(marca, () => {
      let r: { archivos: number; zip: string; carpeta: string };
      it('se arma sin problemas', async () => {
        r = await armarMarca(marca, dawn, lock, salida);
        expect(r.archivos).toBeGreaterThan(400);
      });

      it('la contraentrega es la acción principal de la ficha y el checkout normal la segunda', () => {
        const p = JSON.parse(readFileSync(join(r.carpeta, 'templates', 'product.json'), 'utf8'));
        const orden: string[] = p.sections.main.block_order;
        const tipos = orden.map((id) => p.sections.main.blocks[id].type);
        expect(tipos.indexOf('cod')).toBeGreaterThan(-1);
        expect(tipos.indexOf('cod')).toBeLessThan(tipos.indexOf('buy_buttons'));
        expect(tipos.indexOf('variant_picker')).toBeLessThan(tipos.indexOf('cod'));
      });

      it('el layout carga estilos, configuración y GTM sin JavaScript', () => {
        const t = readFileSync(join(r.carpeta, 'layout', 'theme.liquid'), 'utf8');
        expect(t).toContain("render 'dpq-estilos'");
        expect(t).toContain("render 'dpq-head'");
        expect(t).toContain("render 'dpq-gtm-noscript'");
        expect(t.indexOf("render 'dpq-head'")).toBeLessThan(t.indexOf('{{ content_for_header }}'));
      });

      it('la analítica sale desactivada y la marca de contraentrega es la suya', () => {
        const d = JSON.parse(readFileSync(join(r.carpeta, 'config', 'settings_data.json'), 'utf8')).current;
        expect(d.dpq_analitica_modo).toBe('desactivado');
        expect(d.dpq_cod_marca).toBe(marca);
        expect(d.dpq_gtm_id ?? '').toBe('');
        expect(d.dpq_meta_pixel_id ?? '').toBe('');
        expect(d.dpq_tiktok_pixel_id ?? '').toBe('');
      });

      it('el zip trae los archivos del tema, sin legales ni archivos ocultos', () => {
        const nombres: string[] = listarZip(readFileSync(r.zip)).map((e: { nombre: string }) => e.nombre);
        expect(nombres).toContain('layout/theme.liquid');
        expect(nombres).toContain('assets/cod-form.js');
        expect(nombres).toContain('templates/page.mayoristas.json');
        expect(nombres.some((n) => n.startsWith('legales/') || n.startsWith('.') || n.includes('/.'))).toBe(false);
        expect(nombres.every((n) => ['assets', 'blocks', 'config', 'layout', 'locales', 'sections', 'snippets', 'templates'].includes(n.split('/')[0]!) || !n.includes('/'))).toBe(true);
      });

      it('no hay textos inventados de reseñas, cifras o urgencia', () => {
        const todo = ['templates/index.json', 'templates/product.json', 'templates/cart.json', 'sections/header-group.json', 'sections/footer-group.json']
          .map((f) => readFileSync(join(r.carpeta, f), 'utf8')).join('\n');
        expect(todo).not.toMatch(/\b\d+\s?%|últimas?\s+unidades|solo quedan|oferta por tiempo|reseñas?\b|testimonio|clientes felices|más de \d+/i);
      });
    });
  }
});

describe('Dawn fijado', () => {
  it('el lock tiene el commit completo y el hash del contenido', () => {
    expect(lock.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(lock.contenido_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(lock.etiqueta).toBe('v16.2.0');
  });
});
