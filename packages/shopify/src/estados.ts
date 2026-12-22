import { unificarEstado, type EstadoUnificado } from '@dpq/core';
import { exigirSinErrores, type ShopifyAdmin } from './admin.ts';

// Qué se refleja en el pedido de Shopify cuando cambia el estado de la guía en Effi (contrato, Anexo 1:
// "un cambio de estado en Effi se refleja en la tienda"). Se usan etiquetas `effi:<estado>` porque el cliente
// las ve en el admin y en la app de Shopify sin desarrollo extra; la guía va como número de seguimiento.

export interface AccionShopify {
  /** Etiqueta que queda (se quitan las demás `effi:*`). */
  etiqueta: string;
  /** Marcar el pedido como pagado: en contraentrega el recaudo llega al entregar. */
  marcarPagado: boolean;
  /** Estado de envío para el evento de fulfillment, si aplica. */
  eventoEnvio: 'IN_TRANSIT' | 'DELIVERED' | 'FAILURE' | 'ATTEMPTED_DELIVERY' | 'READY_FOR_PICKUP' | null;
  /** Cancelar el pedido en Shopify y reponer inventario (devolución o guía cancelada). */
  cancelar: boolean;
}

const MAPA: Record<EstadoUnificado, AccionShopify> = {
  PENDIENTE: { etiqueta: 'effi:pendiente', marcarPagado: false, eventoEnvio: null, cancelar: false },
  EN_TRANSITO: { etiqueta: 'effi:en-transito', marcarPagado: false, eventoEnvio: 'IN_TRANSIT', cancelar: false },
  EN_OFICINA: { etiqueta: 'effi:en-oficina', marcarPagado: false, eventoEnvio: 'READY_FOR_PICKUP', cancelar: false },
  NOVEDAD: { etiqueta: 'effi:novedad', marcarPagado: false, eventoEnvio: 'ATTEMPTED_DELIVERY', cancelar: false },
  ENTREGADO: { etiqueta: 'effi:entregado', marcarPagado: true, eventoEnvio: 'DELIVERED', cancelar: false },
  DEVOLUCION: { etiqueta: 'effi:devolucion', marcarPagado: false, eventoEnvio: 'FAILURE', cancelar: true },
  INDEMNIZACION: { etiqueta: 'effi:indemnizacion', marcarPagado: false, eventoEnvio: 'FAILURE', cancelar: false },
  EXCLUIDA: { etiqueta: 'effi:cancelada', marcarPagado: false, eventoEnvio: null, cancelar: true },
};

export function accionParaEstado(estado: EstadoUnificado): AccionShopify {
  return MAPA[estado];
}

/** Etiquetas finales: conserva las ajenas y deja una sola `effi:*`. */
export function etiquetasConEstado(actuales: string[], estado: EstadoUnificado): string[] {
  return [...actuales.filter((t) => !t.startsWith('effi:')), MAPA[estado].etiqueta];
}

/** Pedido cuya guía cambió de estado en Effi y todavía no se ha llevado a Shopify (rpc `dpq_pedidos_con_estado`). */
export interface PedidoPorReflejar {
  origen: 'contraentrega' | 'en_linea';
  clave: string;
  shopify_id: string;
  estado_effi: string | null;
}

/** Estados unificados de la base (`effi_estado_unificado`), que ya vienen en mayúsculas y con guion bajo. */
const DE_LA_BASE: Record<string, EstadoUnificado> = {
  PENDIENTE: 'PENDIENTE', EN_TRANSITO: 'EN_TRANSITO', EN_OFICINA: 'EN_OFICINA', NOVEDAD: 'NOVEDAD', ENTREGADO: 'ENTREGADO',
  DEVOLUCION: 'DEVOLUCION', INDEMNIZACION: 'INDEMNIZACION', CANCELADA: 'EXCLUIDA', EXCLUIDA: 'EXCLUIDA',
};

/** Estados de pago con saldo por cobrar. Con los demás (pagado, reembolsado, anulado) Shopify rechaza orderMarkAsPaid. */
const POR_COBRAR = new Set(['PENDING', 'PARTIALLY_PAID', 'AUTHORIZED']);

type ErroresUsuario = { userErrors: { field: string[]; message: string }[] };

/**
 * Lleva los estados a Shopify: etiqueta `effi:*` y, al entregar un contraentrega, marcar pagado. Cada pedido va aparte: si uno falla,
 * los demás siguen, se anota el fallo (pasa al final de la fila) y se reintenta. Solo se anota como reflejado cuando TODO quedó hecho en Shopify.
 * Cancelar y reponer en devolución sigue apagado hasta que el cliente lo apruebe (docs/pendientes-tecnicos.md).
 */
export async function reflejarEstados(
  filas: PedidoPorReflejar[],
  shopify: Pick<ShopifyAdmin, 'graphql'>,
  marcarReflejado: (f: PedidoPorReflejar) => Promise<void>,
  marcarFallido: (f: PedidoPorReflejar) => Promise<void>,
): Promise<{ actualizados: number; errores: string[] }> {
  let actualizados = 0;
  const errores: string[] = [];
  for (const f of filas) {
    try {
      const estado = DE_LA_BASE[f.estado_effi ?? ''] ?? unificarEstado(f.estado_effi);
      if (!estado) throw new Error(`estado desconocido: ${f.estado_effi}`);
      const { order } = await shopify.graphql<{ order: { tags: string[]; displayFinancialStatus: string; cancelledAt: string | null } | null }>(
        'query($id:ID!){ order(id:$id){ tags displayFinancialStatus cancelledAt } }', { id: f.shopify_id });
      if (order) {
        // Primero el pago y después la etiqueta: si marcar pagado falla, la etiqueta no da el pedido por terminado.
        const cobrar = accionParaEstado(estado).marcarPagado && f.origen === 'contraentrega' && !order.cancelledAt;
        if (cobrar && POR_COBRAR.has(order.displayFinancialStatus)) {
          const m = await shopify.graphql<{ orderMarkAsPaid: ErroresUsuario }>(
            'mutation($input:OrderMarkAsPaidInput!){ orderMarkAsPaid(input:$input){ userErrors{ field message } } }', { input: { id: f.shopify_id } });
          exigirSinErrores(m.orderMarkAsPaid, 'orderMarkAsPaid');
        }
        const tags = etiquetasConEstado(order.tags, estado);
        if (tags.join('|') !== order.tags.join('|')) {
          const r = await shopify.graphql<{ orderUpdate: ErroresUsuario }>(
            'mutation($input:OrderInput!){ orderUpdate(input:$input){ userErrors{ field message } } }', { input: { id: f.shopify_id, tags } });
          exigirSinErrores(r.orderUpdate, 'orderUpdate');
        }
      }
      await marcarReflejado(f); // un pedido borrado en Shopify también se anota: no hay nada más que hacer con él
      actualizados++;
    } catch (e) {
      errores.push(`${f.shopify_id}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300));
      await marcarFallido(f).catch((x) => console.error('reflejarEstados: no se pudo anotar el fallo', x));
    }
  }
  return { actualizados, errores };
}
