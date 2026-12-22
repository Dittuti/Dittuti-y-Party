import { describe, expect, it } from 'vitest';
// @ts-expect-error módulo .mjs sin tipos
import { leerArgumentos } from '../lib-integraciones.mjs';

describe('argumentos de los scripts de integración', () => {
  it('lee valores y banderas; sin --aplicar no se escribe', () => {
    expect(leerArgumentos(['--marca', 'dituti'])).toEqual({ marca: 'dituti' });
    expect(leerArgumentos(['--marca', 'dituti', '--aplicar'])).toEqual({ marca: 'dituti', aplicar: true });
    expect(leerArgumentos(['--aplicar', '--cuenta', 'X_CO'])).toEqual({ aplicar: true, cuenta: 'X_CO' });
    expect(leerArgumentos([]).aplicar).toBeUndefined();
  });
  it('rechaza argumentos sueltos (un error de dedo no debe aplicar nada)', () => {
    expect(() => leerArgumentos(['aplicar'])).toThrow(/inesperado/);
  });
});
