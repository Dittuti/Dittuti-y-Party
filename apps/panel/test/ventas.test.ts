import { describe, expect, it } from 'vitest';
import { cambio, serieDiaria } from '../src/lib/ventas';
import { filtraPorMarca, infoMarca } from '../src/lib/marcas';

describe('ventas del panel', () => {
  it('sin período anterior no inventa un porcentaje', () => {
    expect(cambio(100, 0)).toBeNull();
    expect(cambio(150, 100)).toBe(0.5);
    expect(cambio(0, 100)).toBe(-1);
  });
  it('la serie trae los días sin ventas en cero y solo los grupos que aparecen', () => {
    const s = serieDiaria({ desde: '2026-12-30', hasta: '2027-01-01', dias: [{ dia: '2026-12-30', marca: 'sin_marca', valor: 5 }, { dia: '2027-01-01', marca: 'dituti', valor: 9 }] });
    expect(s.grupos).toEqual(['dituti', 'sin_marca']);
    expect(s.filas).toEqual([{ fecha: '2026-12-30', dituti: 0, sin_marca: 5 }, { fecha: '2026-12-31', dituti: 0, sin_marca: 0 }, { fecha: '2027-01-01', dituti: 9, sin_marca: 0 }]);
  });
  it('sabe qué pantallas cambian con la marca y nombra los grupos', () => {
    expect([filtraPorMarca('/ventas'), filtraPorMarca('/pedidos/abc'), filtraPorMarca('/dinero'), filtraPorMarca('/ventas-x')]).toEqual([true, true, false, false]);
    expect(infoMarca('dituti').nombre).toBe('Dittuti');
    expect(infoMarca('sin_marca').nombre).toBe('Sin marca en Effi');
  });
});
