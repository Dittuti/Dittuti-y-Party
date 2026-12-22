// Reintento programado (lo llama `tiendas-sync` cada pocos minutos): pedidos que quedaron sin orden en Effi porque Effi estaba
// caído, la configuración estaba incompleta o el aviso de pago llegó antes de tiempo.
//  - Contraentrega (`cod_pedidos` en `effi_pendiente`): se vuelve a leer el pedido en Shopify y se reenvía con LA MISMA llave
//    de idempotencia (si la primera sí había llegado, Effi responde 409 y se da por creada).
//  - Pagados en línea (`dpq_pedidos_pagados` en `recibido` o `effi_pendiente`): se vuelven a procesar igual que desde el webhook.
// Máximo 5 intentos reales contra Effi por pedido; los fallos de configuración no cuentan.

import { enviarOrdenAEffi } from './orden-effi-tienda.ts';
import { pedidoDesdeOrden } from './pedido-shopify.ts';
import { MAX_INTENTOS_EFFI, procesarPagado, type DepsPagado } from './webhook-pagado.ts';

export interface PendienteCod {
  llave: string;
  marca: string;
  shopifyId: string;
  shopifyNombre: string | null;
  intentosEffi: number;
}

export interface DepsReintento extends DepsPagado {
  /** Pedidos de `cod_pedidos` en `effi_pendiente`, con `shopify_id`, menos de `MAX_INTENTOS_EFFI` intentos y de las últimas semanas. */
  pendientesCod(marca: string, limite: number): Promise<PendienteCod[]>;
  actualizarCod(
    llave: string,
    c: {
      estado: 'creado' | 'effi_pendiente' | 'error';
      effiRespuesta: unknown;
      effiOrdenId?: number | null;
      effiSucursal?: number | null;
      error?: string | null;
      intentosEffi: number;
    },
  ): Promise<void>;
  /** Ids de Shopify de pagados en `recibido`/`effi_pendiente` con menos de `MAX_INTENTOS_EFFI` intentos y recientes. */
  pendientesPagados(marca: string, limite: number): Promise<string[]>;
}

export interface ResumenReintento {
  revisados: number;
  creados: number;
  pendientes: number;
  errores: number;
}
const vacio = (): ResumenReintento => ({ revisados: 0, creados: 0, pendientes: 0, errores: 0 });

export async function reintentarPendientes(marca: string, deps: DepsReintento, limite = 15): Promise<{ cod: ResumenReintento; pagados: ResumenReintento }> {
  const cod = vacio();
  const pagados = vacio();

  for (const p of await deps.pendientesCod(marca, limite)) {
    cod.revisados++;
    try {
      const orden = await deps.leerOrden(marca, p.shopifyId);
      if (!orden || orden.cancelledAt) {
        await deps.actualizarCod(p.llave, { estado: 'error', effiRespuesta: null, error: orden ? 'Pedido cancelado en Shopify' : 'Pedido no encontrado en Shopify', intentosEffi: p.intentosEffi });
        continue;
      }
      const tienda = await deps.tienda(marca);
      if (!tienda) {
        await deps.actualizarCod(p.llave, { estado: 'effi_pendiente', effiRespuesta: { error: 'tienda sin configurar' }, error: 'Tienda sin configurar', intentosEffi: p.intentosEffi });
        cod.pendientes++;
        continue;
      }
      let pedido;
      try {
        pedido = pedidoDesdeOrden(orden, marca as 'dituti' | 'partyqueen');
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await deps.actualizarCod(p.llave, { estado: 'effi_pendiente', effiRespuesta: { error: msg }, error: msg, intentosEffi: p.intentosEffi });
        cod.pendientes++;
        continue;
      }
      const r = await enviarOrdenAEffi(tienda, { ...pedido, medioPago: 'contraentrega' }, { id: orden.id, name: orden.name }, deps.envio);
      if (r.ok) {
        await deps.actualizarCod(p.llave, {
          estado: 'creado', effiRespuesta: r.respuesta, effiOrdenId: r.ordenId ?? null, effiSucursal: r.sucursal ?? null, error: null, intentosEffi: p.intentosEffi,
        });
        cod.creados++;
      } else {
        await deps.actualizarCod(p.llave, {
          estado: 'effi_pendiente', effiRespuesta: r.respuesta, error: r.error ?? null, intentosEffi: p.intentosEffi + (r.porConfiguracion ? 0 : 1),
        });
        cod.pendientes++;
      }
    } catch (e) {
      console.error('reintento cod', p.llave, e);
      // Queda anotado como revisado: pasa al final de la fila y no tapa a los demás. No gasta intentos.
      const msg = e instanceof Error ? e.message : String(e);
      await deps.actualizarCod(p.llave, { estado: 'effi_pendiente', effiRespuesta: { error: msg }, error: msg, intentosEffi: p.intentosEffi })
        .catch((x) => console.error('reintento cod: no se pudo anotar', p.llave, x));
      cod.errores++;
    }
  }

  for (const shopifyId of await deps.pendientesPagados(marca, limite)) {
    pagados.revisados++;
    try {
      const r = await procesarPagado(marca, shopifyId, deps);
      if (r.estado === 'creado') pagados.creados++;
      else if (r.estado === 'effi_pendiente' && r.intentosEffi < MAX_INTENTOS_EFFI) pagados.pendientes++;
    } catch (e) {
      console.error('reintento pagado', shopifyId, e);
      pagados.errores++;
    }
  }
  return { cod, pagados };
}
