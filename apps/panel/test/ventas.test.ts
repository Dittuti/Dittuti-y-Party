import { describe, expect, it } from 'vitest';
import { cambio, csvVentas, enlaceVenta, serieDiaria } from '../src/lib/ventas';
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
  it('la descarga abre bien en Excel en español y no deja pasar fórmulas', () => {
    const base = { id: 7, fecha: '2026-12-20 22:00', estado: 'Pagada', canal: null, producto: '=HYPERLINK("x")', referencia: 'A;1', marca: 'dituti', unidades: 2, valor: 1500.5 };
    const csv = csvVentas([base]);
    expect(csv.startsWith('\uFEFFRemisión;Fecha;')).toBe(true);
    expect(csv.split('\r\n')[1]).toBe(`7;2026-12-20 22:00;"Pagada";"Directo en Effi";"'=HYPERLINK(""x"")";"A;1";"Dittuti";2;1500,5`);
    expect(enlaceVenta({ sucursal: 1, id: 7 }, 'dituti')).toBe('/ventas/1-7?marca=dituti');
  });
  it('sabe qué pantallas cambian con la marca y nombra los grupos', () => {
    expect([filtraPorMarca('/ventas'), filtraPorMarca('/pedidos/abc'), filtraPorMarca('/dinero'), filtraPorMarca('/ventas-x')]).toEqual([true, true, false, false]);
    expect(infoMarca('dituti').nombre).toBe('Dittuti');
    expect(infoMarca('sin_marca').nombre).toBe('Sin marca en Effi');
  });
});
