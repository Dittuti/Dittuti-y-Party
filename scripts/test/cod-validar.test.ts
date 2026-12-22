import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEPARTAMENTOS } from '../../packages/cod/src/departamentos.ts';
import { validarFormulario as servidor } from '../../packages/cod/src/validar.ts';

type Cliente = { validarFormulario: (e: unknown, o: { departamentos: string[] }) => { ok: boolean; errores?: Record<string, string>; datos?: Record<string, unknown> } };
let cliente: Cliente;
beforeAll(async () => {
  await import('../../themes/_compartido/assets/cod-validar.js');
  cliente = (globalThis as unknown as { DPQCodValidar: Cliente }).DPQCodValidar;
});

const OK = {
  llave: 'abcdefghijklmnop1234', marca: 'dituti', nombre: 'Ana', apellido: 'Pérez', telefono: '300 123 4567', email: 'ana@correo.co',
  departamento: 'ANT', ciudad: 'Medellín', direccion: 'Calle 10 # 20-30', indicaciones: 'Torre 2', lineas: [{ variantId: '123', cantidad: 2 }], sitio_web: '',
};
const codigos = Object.keys(DEPARTAMENTOS);

// Casos: se compara que cliente y servidor digan lo mismo (ok y qué campos fallan).
const CASOS: [string, Record<string, unknown>][] = [
  ['pedido correcto', {}],
  ['sin email', { email: '' }],
  ['email mal', { email: 'ana@' }],
  ['celular con +57', { telefono: '+57 300 123 4567' }],
  ['celular con guiones', { telefono: '300-123-4567' }],
  ['celular que no empieza por 3', { telefono: '200 123 4567' }],
  ['celular corto', { telefono: '300123' }],
  ['celular de 12 dígitos que no es 57', { telefono: '993001234567' }],
  ['nombre corto', { nombre: 'A' }],
  ['apellido vacío', { apellido: '  ' }],
  ['departamento desconocido', { departamento: 'XXX' }],
  ['departamento en minúscula', { departamento: 'ant' }],
  ['departamento vacío', { departamento: '' }],
  ['ciudad corta', { ciudad: 'Bo' }],
  ['dirección sin número', { direccion: 'Calle principal' }],
  ['dirección corta', { direccion: 'C 1' }],
  ['marca desconocida', { marca: 'otra' }],
  ['llave corta', { llave: 'corta' }],
  ['llave con símbolos', { llave: 'abcdefghijklmnop!!!!' }],
  ['trampa llena', { sitio_web: 'http://spam' }],
  ['sin líneas', { lineas: [] }],
  ['cantidad 0', { lineas: [{ variantId: '1', cantidad: 0 }] }],
  ['cantidad 11', { lineas: [{ variantId: '1', cantidad: 11 }] }],
  ['cantidad decimal', { lineas: [{ variantId: '1', cantidad: 1.5 }] }],
  ['variante inválida', { lineas: [{ variantId: 'abc', cantidad: 1 }] }],
  ['variante en gid', { lineas: [{ variantId: 'gid://shopify/ProductVariant/77', cantidad: 1 }] }],
  ['11 líneas', { lineas: Array.from({ length: 11 }, (_, i) => ({ variantId: String(i + 1), cantidad: 1 })) }],
  ['10 líneas', { lineas: Array.from({ length: 10 }, (_, i) => ({ variantId: String(i + 1), cantidad: 1 })) }],
  ['varios errores', { nombre: '', telefono: 'x', ciudad: '', direccion: '' }],
  ['espacios de más', { nombre: '  Ana   María ', ciudad: '  Cali  ' }],
];

describe('validación del cliente = validación del servidor', () => {
  for (const [nombre, cambio] of CASOS) {
    it(nombre, () => {
      const entrada = { ...OK, ...cambio };
      const s = servidor(entrada);
      const c = cliente.validarFormulario(entrada, { departamentos: codigos });
      expect(c.ok).toBe(s.ok);
      if (!s.ok && !c.ok) {
        expect(Object.keys(c.errores!).sort()).toEqual(Object.keys(s.errores).sort());
        expect(c.errores).toEqual(s.errores);
      }
      if (s.ok && c.ok) {
        const { atribucion: _a, ...sinAtrib } = s.datos as Record<string, unknown>;
        expect(c.datos).toEqual(JSON.parse(JSON.stringify(sinAtrib)));
      }
    });
  }
});

describe('opciones de departamento del tema', () => {
  const liquid = readFileSync(new URL('../../themes/_compartido/snippets/cod-departamentos.liquid', import.meta.url), 'utf8');
  const enTema = [...liquid.matchAll(/<option value="([A-Z]+)">([^<]+)<\/option>/g)].map((m) => [m[1], m[2]] as const);

  it('tiene exactamente los mismos códigos y nombres que packages/cod/src/departamentos.ts', () => {
    expect(Object.fromEntries(enTema)).toEqual(DEPARTAMENTOS);
    expect(enTema).toHaveLength(codigos.length);
  });

  it('no repite códigos', () => {
    expect(new Set(enTema.map(([c]) => c)).size).toBe(enTema.length);
  });
});
