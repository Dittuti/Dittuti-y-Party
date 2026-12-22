import { expect, it, vi } from 'vitest';
import { depsReintento } from '../functions/_shared/dpq.ts';

// Los nombres @dpq/* los resuelve el mapa de cada función en Deno; aquí se apuntan a los mismos archivos.
vi.mock('@dpq/cod', () => import('../../packages/cod/src/index.ts'));
vi.mock('@dpq/effi', () => import('../../packages/effi/src/index.ts'));
vi.mock('@dpq/shopify', () => import('../../packages/shopify/src/index.ts'));

// 15 pedidos trabados por configuración no deben tapar a los nuevos: la fila va por la última revisión, no por antigüedad.
it('los reintentos de contraentrega y de pagados se piden por la última revisión', async () => {
  const rutas: string[] = [];
  const deps = depsReintento({ sb: async (r) => { rutas.push(r); return []; }, rpc: async () => null }, async () => { throw new Error('no se usa'); });
  await deps.pendientesCod('dituti', 15);
  await deps.pendientesPagados('dituti', 15);
  expect(rutas).toHaveLength(2);
  for (const r of rutas) expect(r).toContain('order=actualizado_en.asc');
});
