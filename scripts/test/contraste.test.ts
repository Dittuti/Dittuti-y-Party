import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const luz = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
export const contraste = (a: string, b: string) => {
  const [x, y] = [luz(a), luz(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

type Esquema = { settings: Record<string, string> };
const leer = (marca: string) => JSON.parse(readFileSync(new URL(`../../themes/${marca}/config/settings_data.json`, import.meta.url), 'utf8')).current as { color_schemes: Record<string, Esquema> };

describe('calculadora de contraste', () => {
  it('da los valores de referencia', () => {
    expect(contraste('#000000', '#FFFFFF')).toBeCloseTo(21, 0);
    expect(contraste('#F2721B', '#FFFFFF')).toBeLessThan(4.5); // por eso el naranja nunca lleva texto blanco
    expect(contraste('#947D6E', '#FFFFFF')).toBeLessThan(4.5); // el taupe no sirve para texto pequeño
  });
});

// AA texto normal: 4,5:1. Se revisan todas las parejas que Dawn pinta con los esquemas.
describe.each(['dituti', 'partyqueen'])('esquemas de color de %s', (marca) => {
  const esquemas = leer(marca).color_schemes;
  for (const [id, { settings: s }] of Object.entries(esquemas)) {
    it(`${id}: texto, botón y botón secundario cumplen AA`, () => {
      expect(contraste(s.text!, s.background!), 'texto / fondo').toBeGreaterThanOrEqual(4.5);
      expect(contraste(s.button_label!, s.button!), 'etiqueta / botón').toBeGreaterThanOrEqual(4.5);
      expect(contraste(s.secondary_button_label!, s.background!), 'botón secundario / fondo').toBeGreaterThanOrEqual(4.5);
      // El botón relleno también tiene que verse contra el fondo (componente de interfaz: 3:1).
      expect(contraste(s.button!, s.background!), 'botón / fondo').toBeGreaterThanOrEqual(3);
    });
  }
  it('los cinco esquemas existen', () => {
    expect(Object.keys(esquemas).sort()).toEqual(['scheme-1', 'scheme-2', 'scheme-3', 'scheme-4', 'scheme-5']);
  });
});

// Combinaciones que usa marca.css fuera de los esquemas.
describe('colores fijos de marca.css', () => {
  const pares: [string, string, string, number][] = [
    ['Dituti', 'precio morado sobre fondo', '#7A4699|#FFF9F3', 4.5],
    ['Dituti', 'precio morado sobre crema', '#7A4699|#FDF0BB', 4.5],
    ['Dituti', 'opción elegida: blanco sobre morado', '#FFFFFF|#7A4699', 4.5],
    ['Dituti', 'texto oscuro sobre naranja', '#1F1326|#F2721B', 4.5],
    ['Party Queen', 'opción elegida: blanco sobre negro', '#FFFFFF|#000000', 4.5],
    ['Party Queen', 'taupe de texto sobre blanco', '#6B574A|#FFFFFF', 4.5],
    ['Party Queen', 'texto negro sobre rosa', '#000000|#D0A1BA', 4.5],
    ['Party Queen', 'texto negro sobre dorado', '#000000|#DEBB8C', 4.5],
    ['Party Queen', 'línea taupe sobre blanco (componente: 3:1)', '#947D6E|#FFFFFF', 3],
    ['Común', 'WhatsApp flotante: blanco sobre verde oscuro', '#FFFFFF|#0B5D3B', 4.5],
    ['Común', 'WhatsApp flotante al pasar el mouse', '#FFFFFF|#08472D', 4.5],
    ['Común', 'error de campo sobre blanco', '#B3261E|#FFFFFF', 4.5],
    ['Común', 'aviso de error', '#7A1712|#FDECEA', 4.5],
  ];
  for (const [marca, descripcion, par, minimo] of pares) {
    it(`${marca}: ${descripcion}`, () => {
      const [a, b] = par.split('|') as [string, string];
      expect(contraste(a, b)).toBeGreaterThanOrEqual(minimo);
    });
  }
});
