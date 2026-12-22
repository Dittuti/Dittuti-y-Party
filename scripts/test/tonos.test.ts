import { beforeAll, describe, expect, it } from 'vitest';

type Tonos = { parsear: (t: string) => Record<string, string>; buscar: (m: Record<string, string>, v: string) => string | null; normalizar: (s: string) => string };
let T: Tonos;
beforeAll(async () => {
  await import('../../themes/_compartido/assets/tonos.js');
  T = (globalThis as unknown as { DPQTonos: Tonos }).DPQTonos;
});

describe('mapa de tonos', () => {
  const mapa = () => T.parsear('02 SOFT BEIGE=#E8C9A8\nDivine Rose = #C97B8F\nmalo=rojo\n=#000000\nsin igual\nTONO 1=#abc\nCafé=#6B4F3A');

  it('lee NOMBRE=#RRGGBB y descarta lo que no tiene formato', () => {
    expect(Object.values(mapa())).toEqual(['#e8c9a8', '#c97b8f', '#6b4f3a']);
  });
  it('no inventa colores: lo que no está en la lista no tiene punto', () => {
    expect(T.buscar(mapa(), 'TONO 2')).toBeNull();
    expect(T.buscar({}, 'AZUL')).toBeNull();
    expect(T.parsear('')).toEqual({});
  });
  it('encuentra sin importar mayúsculas, tildes ni espacios', () => {
    expect(T.buscar(mapa(), '02 soft beige')).toBe('#e8c9a8');
    expect(T.buscar(mapa(), 'CAFE')).toBe('#6b4f3a');
    expect(T.buscar(mapa(), '  divine   rose ')).toBe('#c97b8f');
  });
  it('acepta el nombre sin el código numérico del inicio', () => {
    const m = T.parsear('SOFT BEIGE=#E8C9A8');
    expect(T.buscar(m, '02 Soft Beige')).toBe('#e8c9a8');
    expect(T.buscar(m, 'Tono 02 Soft Beige')).toBe('#e8c9a8');
  });
});
