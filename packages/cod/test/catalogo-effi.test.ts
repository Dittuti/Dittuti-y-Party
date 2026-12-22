import { describe, expect, it } from 'vitest';
import { aplicarCruceConfirmado, codigoDepartamento, cruzarCiudades, cruzarVariantes, diferenciarFilas, normalizarCiudad } from '../src/index.ts';

describe('cruce de variantes de Shopify con artículos de Effi', () => {
  const v = (n: number, sku: string | null) => ({ variantId: `gid://shopify/ProductVariant/${n}`, inventoryItemId: `gid://shopify/InventoryItem/${n}`, sku, titulo: `Producto ${n}` });
  const a = (id: number, referencia: string | null) => ({ id, referencia, descripcion: `Art ${id}` });

  it('cruza por SKU = referencia, sin importar mayúsculas ni espacios', () => {
    const r = cruzarVariantes([v(1, 'pq-001'), v(2, ' DT-002 ')], [a(101, 'PQ-001'), a(102, 'dt-002')]);
    expect(r.mapa).toEqual([
      { variant_id: 'gid://shopify/ProductVariant/1', inventory_item_id: 'gid://shopify/InventoryItem/1', sku: 'pq-001', effi_articulo: '101' },
      { variant_id: 'gid://shopify/ProductVariant/2', inventory_item_id: 'gid://shopify/InventoryItem/2', sku: ' DT-002 '.trim(), effi_articulo: '102' },
    ]);
    expect(r.sinCruce).toEqual([]);
  });

  it('usa el id del artículo cuando no tiene referencia (igual que la sincronización de inventario)', () => {
    expect(cruzarVariantes([v(1, '555')], [a(555, null)]).mapa[0]).toMatchObject({ effi_articulo: '555' });
  });

  it('reporta lo que no cruza: variantes sin SKU, SKU sin artículo y artículos sin variante', () => {
    const r = cruzarVariantes([v(1, null), v(2, 'NO-EXISTE'), v(3, 'OK-1')], [a(1, 'OK-1'), a(2, 'HUERFANO')]);
    expect(r.mapa).toHaveLength(1);
    expect(r.sinSku.map((x) => x.variantId)).toEqual(['gid://shopify/ProductVariant/1']);
    expect(r.sinCruce.map((x) => x.sku)).toEqual(['NO-EXISTE']);
    expect(r.articulosSinVariante.map((x) => x.id)).toEqual([2]);
  });

  it('no adivina cuando hay ambigüedad: SKU repetido en Shopify o referencia repetida en Effi', () => {
    const r = cruzarVariantes([v(1, 'REP'), v(2, 'REP'), v(3, 'DOS'), v(4, 'OK')], [a(1, 'REP'), a(2, 'DOS'), a(3, 'DOS'), a(4, 'OK')]);
    expect(r.mapa.map((m) => m.sku)).toEqual(['OK']);
    expect(r.ambiguos.map((x) => `${x.sku}:${x.motivo}`).sort()).toEqual(['DOS:referencia_repetida_en_effi', 'REP:sku_repetido_en_shopify']);
  });
});

describe('cruce confirmado por el cliente (por id del artículo)', () => {
  const v = (n: number, handle: string, opcion: string, sku: string | null = '17062') => ({ variantId: `v${n}`, inventoryItemId: `i${n}`, sku, titulo: handle, handle, opcion });
  const articulos = [{ id: 348, referencia: '17062' }, { id: 349, referencia: '17062' }, { id: 600, referencia: null }];

  it('separa colores que comparten SKU y referencia, y sirve sin SKU ni referencia', () => {
    const r = aplicarCruceConfirmado(
      [v(1, 'carrusel', 'AMARILLO'), v(2, 'carrusel', 'AZUL'), v(3, 'rizador', 'Default Title', null)],
      articulos,
      [{ handle: 'carrusel', opcion: 'amarillo', articulo: 348 }, { handle: 'carrusel', opcion: 'AZUL', articulo: '349' }, { handle: 'rizador', opcion: '', articulo: 600 }],
    );
    expect(r.problemas).toEqual([]);
    expect(r.mapa.map((m) => [m.variant_id, m.effi_articulo, m.sku])).toEqual([['v1', '348', '17062'], ['v2', '349', '17062'], ['v3', '600', '']]);
    expect(r.articulosSinVariante).toEqual([]);
  });

  it('lo que no está en la lista queda sin cruce aunque su SKU exista en Effi', () => {
    const r = aplicarCruceConfirmado([v(1, 'carrusel', 'AMARILLO'), v(2, 'ovalado', 'Default Title', '17062')], articulos, [{ handle: 'carrusel', opcion: 'AMARILLO', articulo: 348 }]);
    expect(r.mapa).toHaveLength(1);
    expect(r.sinCruce.map((x) => x.variantId)).toEqual(['v2']);
  });

  it('señala los errores de la lista: repetidas, que no existen y un artículo para dos variantes', () => {
    const r = aplicarCruceConfirmado([v(1, 'carrusel', 'AMARILLO'), v(2, 'carrusel', 'AZUL'), v(3, 'rizador', '')], articulos, [
      { handle: 'carrusel', opcion: 'AMARILLO', articulo: 348 },
      { handle: 'carrusel', opcion: 'AMARILLO', articulo: 349 },
      { handle: 'carrusel', opcion: 'AZUL', articulo: 348 },
      { handle: 'carrusel', opcion: 'VERDE', articulo: 349 },
      { handle: 'rizador', opcion: '', articulo: 9999 },
    ]);
    expect(r.mapa.map((m) => m.variant_id)).toEqual(['v1']);
    expect(r.problemas).toHaveLength(4);
    expect(r.problemas.join('\n')).toMatch(/dos veces[\s\S]*mismas existencias[\s\S]*no existe en la tienda[\s\S]*9999 no existe en Effi/);
  });
});

describe('cruce de ciudades de Effi', () => {
  it('normaliza igual que el formulario: sin tildes, mayúsculas ni "D.C."', () => {
    expect(normalizarCiudad('  Medellín ')).toBe('medellin');
    expect(normalizarCiudad('BOGOTÁ  D.C.')).toBe('bogota');
    expect(normalizarCiudad('Bogotá, D.C.')).toBe('bogota');
    expect(normalizarCiudad('Medellín (Altavista)')).toBe('medellin (altavista)');
  });

  it('traduce el nombre de la provincia de Effi al código de departamento de Shopify', () => {
    expect(codigoDepartamento('Antioquia')).toBe('ANT');
    expect(codigoDepartamento('Norte de Santander')).toBe('NSA');
    expect(codigoDepartamento('Santander')).toBe('SAN');
    expect(codigoDepartamento('Nariño')).toBe('NAR');
    expect(codigoDepartamento('Bogotá D.C.')).toBe('DC');
    expect(codigoDepartamento('Archipiélago de San Andrés, Providencia y Santa Catalina')).toBe('SAP');
    expect(codigoDepartamento('Valle del Cauca')).toBe('VAC');
    expect(codigoDepartamento('Guajira')).toBe('LAG');
    expect(codigoDepartamento('Atlantida')).toBeNull();
  });

  const provincias = [{ id: 776, nombre: 'Antioquia' }, { id: 800, nombre: 'Provincia rara' }];
  it('arma las filas de dpq_ciudades_effi y prefiere el nombre sin paréntesis', () => {
    const r = cruzarCiudades(provincias, [
      { id: 12601, nombre: 'Medellín', provincia: 776 },
      { id: 48430, nombre: 'Medellín (Altavista)', provincia: 776 },
      { id: 12700, nombre: 'Envigado', provincia: 776 },
      { id: 9, nombre: 'Anulada', provincia: 776, vigente: 0 },
    ]);
    expect(r.filas).toEqual(expect.arrayContaining([
      { departamento_codigo: 'ANT', ciudad_normalizada: 'medellin', id_provincia: 776, id_ciudad: 12601 },
      { departamento_codigo: 'ANT', ciudad_normalizada: 'medellin (altavista)', id_provincia: 776, id_ciudad: 48430 },
      { departamento_codigo: 'ANT', ciudad_normalizada: 'envigado', id_provincia: 776, id_ciudad: 12700 },
    ]));
    expect(r.filas).toHaveLength(3);
  });

  it('un nombre con paréntesis sirve también sin él cuando no hay otro igual y es el único', () => {
    const r = cruzarCiudades(provincias, [{ id: 1, nombre: 'Rionegro (Antioquia)', provincia: 776 }]);
    expect(r.filas.map((f) => f.ciudad_normalizada).sort()).toEqual(['rionegro', 'rionegro (antioquia)']);
  });

  it('si varios con paréntesis comparten base y no hay uno simple, no adivina y lo reporta', () => {
    const r = cruzarCiudades(provincias, [
      { id: 1, nombre: 'Puerto (Norte)', provincia: 776 },
      { id: 2, nombre: 'Puerto (Sur)', provincia: 776 },
    ]);
    expect(r.filas.map((f) => f.ciudad_normalizada).sort()).toEqual(['puerto (norte)', 'puerto (sur)']);
    expect(r.ambiguas.map((x) => x.clave)).toEqual(['puerto']);
  });

  it('reporta provincias sin código de departamento y no carga sus ciudades', () => {
    const r = cruzarCiudades(provincias, [{ id: 5, nombre: 'Villa', provincia: 800 }]);
    expect(r.filas).toEqual([]);
    expect(r.provinciasSinCodigo).toEqual(['Provincia rara']);
  });

  it('Bogotá: si Effi la tiene bajo Cundinamarca, igual queda disponible para el departamento DC de Shopify', () => {
    const r = cruzarCiudades([{ id: 780, nombre: 'Cundinamarca' }], [{ id: 11001, nombre: 'Bogotá D.C.', provincia: 780 }]);
    expect(r.filas).toEqual(expect.arrayContaining([
      { departamento_codigo: 'CUN', ciudad_normalizada: 'bogota', id_provincia: 780, id_ciudad: 11001 },
      { departamento_codigo: 'DC', ciudad_normalizada: 'bogota', id_provincia: 780, id_ciudad: 11001 },
    ]));
    expect(r.avisos.join(' ')).toMatch(/Bogot/);
  });
});

describe('qué cambiaría al aplicar (simulación)', () => {
  const clave = (f: { k: string }) => f.k;
  it('separa filas nuevas, cambiadas e iguales, e ignora columnas que el script no maneja', () => {
    const existentes = [{ k: 'a', v: 1, actualizado_en: 'x' }, { k: 'b', v: 2, actualizado_en: 'x' }, { k: 'z', v: 9, actualizado_en: 'x' }];
    const nuevas = [{ k: 'a', v: 1 }, { k: 'b', v: 3 }, { k: 'c', v: 4 }];
    const d = diferenciarFilas(existentes, nuevas, clave);
    expect(d.iguales).toBe(1);
    expect(d.nuevas).toEqual([{ k: 'c', v: 4 }]);
    expect(d.cambiadas).toEqual([{ antes: { k: 'b', v: 2, actualizado_en: 'x' }, despues: { k: 'b', v: 3 } }]);
    expect(d.soloEnBase.map((f) => f.k)).toEqual(['z']);
  });
});
