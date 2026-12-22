import { describe, expect, it } from 'vitest';
import { reflejarEstados, type PedidoPorReflejar } from '../src/index.ts';

const fila = (n: number, estado: string, origen: PedidoPorReflejar['origen'] = 'contraentrega'): PedidoPorReflejar =>
  ({ origen, clave: `c${n}`, shopify_id: `gid://shopify/Order/${n}`, estado_effi: estado });

function shopifyFalso(o: { pago?: string; tags?: string[]; cancelado?: boolean; falla?: string; noExiste?: boolean } = {}) {
  const hechos: string[] = [];
  return {
    hechos,
    graphql: async (q: string, v: Record<string, unknown>) => {
      const userErrors = (que: string) => ({ [que]: { userErrors: o.falla === que ? [{ field: ['id'], message: 'no se pudo' }] : [] } });
      if (q.startsWith('query')) {
        return { order: o.noExiste ? null : { tags: o.tags ?? ['CONTRAENTREGA'], displayFinancialStatus: o.pago ?? 'PENDING', cancelledAt: o.cancelado ? '2026-12-01' : null } };
      }
      if (q.includes('orderMarkAsPaid')) { hechos.push('pagado'); return userErrors('orderMarkAsPaid'); }
      hechos.push(`tags:${(v.input as { tags: string[] }).tags.join(',')}`);
      return userErrors('orderUpdate');
    },
  } as never as { hechos: string[]; graphql: <T>(q: string, v?: Record<string, unknown>) => Promise<T> };
}

async function correr(filas: PedidoPorReflejar[], s: ReturnType<typeof shopifyFalso>) {
  const marcados: string[] = [];
  const fallidos: string[] = [];
  const r = await reflejarEstados(filas, s, async (f) => { marcados.push(f.clave); }, async (f) => { fallidos.push(f.clave); });
  return { ...r, marcados, fallidos, hechos: s.hechos };
}

describe('reflejarEstados (Effi → Shopify)', () => {
  it('contraentrega entregado: cobra primero y etiqueta después', async () => {
    expect(await correr([fila(1, 'ENTREGADO')], shopifyFalso()))
      .toEqual({ actualizados: 1, errores: [], marcados: ['c1'], fallidos: [], hechos: ['pagado', 'tags:CONTRAENTREGA,effi:entregado'] });
  });
  it('si marcar pagado falla, no etiqueta ni lo da por hecho: se reintenta', async () => {
    const r = await correr([fila(1, 'ENTREGADO')], shopifyFalso({ falla: 'orderMarkAsPaid' }));
    expect(r).toMatchObject({ actualizados: 0, marcados: [], fallidos: ['c1'], hechos: ['pagado'] });
    expect(r.errores[0]).toContain('orderMarkAsPaid');
  });
  it('con la etiqueta ya puesta pero sin pago, igual cobra', async () => {
    expect((await correr([fila(1, 'ENTREGADO')], shopifyFalso({ tags: ['effi:entregado'] }))).hechos).toEqual(['pagado']);
  });
  it('no cobra los pagados en línea, los ya pagados ni los cancelados', async () => {
    const solo = ['tags:CONTRAENTREGA,effi:entregado'];
    expect((await correr([fila(1, 'ENTREGADO', 'en_linea')], shopifyFalso({ pago: 'PARTIALLY_REFUNDED' }))).hechos).toEqual(solo);
    expect((await correr([fila(1, 'ENTREGADO')], shopifyFalso({ pago: 'PAID' }))).hechos).toEqual(solo);
    expect((await correr([fila(1, 'ENTREGADO')], shopifyFalso({ cancelado: true }))).hechos).toEqual(solo);
  });
  it('un contraentrega ya reembolsado o anulado se etiqueta sin cobrar: Shopify rechazaría el cobro siempre', async () => {
    for (const pago of ['REFUNDED', 'VOIDED', 'PARTIALLY_REFUNDED']) {
      expect(await correr([fila(1, 'ENTREGADO')], shopifyFalso({ pago, falla: 'orderMarkAsPaid' })))
        .toMatchObject({ marcados: ['c1'], errores: [], hechos: ['tags:CONTRAENTREGA,effi:entregado'] });
    }
  });
  it('devolución y cancelada por transportadora solo etiquetan: nunca cancelan el pedido', async () => {
    expect((await correr([fila(1, 'DEVOLUCION')], shopifyFalso())).hechos).toEqual(['tags:CONTRAENTREGA,effi:devolucion']);
    expect((await correr([fila(1, 'CANCELADA')], shopifyFalso())).hechos).toEqual(['tags:CONTRAENTREGA,effi:cancelada']);
  });
  it('un pedido con error no frena a los demás', async () => {
    const r = await correr([fila(1, 'ALGO_RARO'), fila(2, 'EN_TRANSITO')], shopifyFalso());
    expect(r).toMatchObject({ actualizados: 1, marcados: ['c2'] });
    expect(r.errores).toHaveLength(1);
  });
  it('un pedido que ya no existe en Shopify se anota y no vuelve', async () => {
    expect(await correr([fila(1, 'EN_TRANSITO')], shopifyFalso({ noExiste: true }))).toMatchObject({ actualizados: 1, marcados: ['c1'], hechos: [] });
  });
});
