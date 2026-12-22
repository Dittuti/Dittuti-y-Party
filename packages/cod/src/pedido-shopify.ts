// Pedido de Shopify (leído por la Admin API) → pedido para Effi.
// Se usa cuando el pedido NO nace en nuestro formulario: pagados en línea (Mercado Pago), contraentrega de Releasit y
// reintentos de pedidos que quedaron sin orden en Effi (se vuelve a leer Shopify: es la fuente de la verdad, no una copia guardada).
// Precios y descuentos salen siempre de Shopify; nada viene del navegador ni del cuerpo del webhook.

import type { LineaPedido } from '@dpq/shopify';
import { DEPARTAMENTOS } from './departamentos.ts';
import type { PedidoParaEffi } from './effi-orden.ts';
import { normalizarCelular } from './validar.ts';

// Campos verificados en shopify.dev (Admin GraphQL 2026-10): Order, LineItem y ShippingLine.
export const ORDEN_PARA_EFFI = /* GraphQL */ `
  query OrdenParaEffi($id: ID!) {
    order(id: $id) {
      id name createdAt app { name } tags sourceName displayFinancialStatus cancelledAt test email phone
      customAttributes { key value }
      paymentGatewayNames
      customer { firstName lastName email phone }
      shippingAddress { firstName lastName phone address1 address2 city provinceCode countryCodeV2 }
      shippingLines(first: 5) { nodes { title discountedPriceSet { shopMoney { amount currencyCode } } } }
      lineItems(first: 100) {
        nodes {
          quantity currentQuantity title
          variant { id }
          originalUnitPriceSet { shopMoney { amount currencyCode } }
          totalDiscountSet { shopMoney { amount currencyCode } }
        }
      }
    }
  }
`;

export interface OrdenShopify {
  id: string;
  name: string;
  /** ISO 8601. `null` si Shopify no la trajo. */
  creadoEn: string | null;
  /** Nombre de la app que creó el pedido (p. ej. "Releasit COD Form & Upsells"). */
  app: string | null;
  tags: string[];
  sourceName: string | null;
  displayFinancialStatus: string;
  cancelledAt: string | null;
  test: boolean;
  email: string | null;
  phone: string | null;
  customAttributes: { key: string; value: string | null }[];
  paymentGatewayNames: string[];
  customer: { firstName: string | null; lastName: string | null; email: string | null; phone: string | null } | null;
  shippingAddress: {
    firstName: string | null; lastName: string | null; phone: string | null; address1: string | null; address2: string | null;
    city: string | null; provinceCode: string | null; countryCodeV2: string | null;
  } | null;
  envios: { titulo: string; valor: number }[];
  lineas: { variantId: string | null; cantidad: number; titulo: string; precio: number; descuento: number }[];
}

type Dinero = { shopMoney?: { amount?: string | number } } | null | undefined;
const monto = (d: Dinero) => {
  const n = Number(d?.shopMoney?.amount ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** Normaliza la respuesta de `ORDEN_PARA_EFFI`. `null` si Shopify no encontró el pedido. */
export function ordenDesdeGraphql(crudo: unknown): OrdenShopify | null {
  if (!crudo || typeof crudo !== 'object') return null;
  const o = crudo as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  return {
    id: String(o.id),
    name: String(o.name ?? ''),
    creadoEn: o.createdAt ?? null,
    app: o.app?.name ?? null,
    tags: Array.isArray(o.tags) ? o.tags.map(String) : [],
    sourceName: o.sourceName ?? null,
    displayFinancialStatus: String(o.displayFinancialStatus ?? ''),
    cancelledAt: o.cancelledAt ?? null,
    test: Boolean(o.test),
    email: o.email ?? null,
    phone: o.phone ?? null,
    customAttributes: Array.isArray(o.customAttributes) ? o.customAttributes : [],
    paymentGatewayNames: Array.isArray(o.paymentGatewayNames) ? o.paymentGatewayNames.map(String) : [],
    customer: o.customer ?? null,
    shippingAddress: o.shippingAddress ?? null,
    envios: (o.shippingLines?.nodes ?? []).map((s: Record<string, any>) => ({ titulo: String(s.title ?? ''), valor: monto(s.discountedPriceSet) })), // eslint-disable-line @typescript-eslint/no-explicit-any
    // `quantity` es lo que se pidió al comienzo; `currentQuantity`, lo que queda después de quitar o reembolsar unidades. A Effi va lo que
    // queda, y del descuento (que Shopify da sobre lo pedido al comienzo) solo la parte de esas unidades.
    lineas: (o.lineItems?.nodes ?? []).flatMap((l: Record<string, any>) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      const pedidas = Number(l.quantity);
      const cantidad = Number(l.currentQuantity ?? l.quantity);
      if (cantidad === 0) return [];
      const descuento = monto(l.totalDiscountSet);
      return [{
        variantId: l.variant?.id ?? null,
        cantidad,
        titulo: String(l.title ?? ''),
        precio: monto(l.originalUnitPriceSet),
        descuento: cantidad < pedidas ? Math.round((descuento * cantidad * 100) / pedidas) / 100 : descuento,
      }];
    }),
  };
}

type Huellas = Pick<OrdenShopify, 'tags' | 'customAttributes' | 'sourceName' | 'paymentGatewayNames' | 'app'>;

const esReleasit = (o: Huellas) => /releasit/i.test(o.app ?? '') || o.tags.some((t) => /releasit/i.test(t));

/**
 * ¿Nació en NUESTRO formulario (`cod-pedido`)? Esos pedidos ya tienen (o reintentan) su propia orden en Effi: cuando `tiendas-sync` los
 * marca pagados al entregar, Shopify dispara `orders/paid` y NO debe crearse otra. El webhook revisa además `cod_pedidos` por id.
 * La etiqueta sola no basta si el pedido es de Releasit: allá se pueden configurar etiquetas y alguien podría poner la misma.
 */
export function esDeNuestroFormulario(o: Huellas): boolean {
  if (o.customAttributes.some((a) => a.key === 'llave_cod') || o.sourceName === 'formulario-cod') return true;
  return !esReleasit(o) && o.tags.some((t) => t.trim().toUpperCase() === 'CONTRAENTREGA');
}

/**
 * ¿Es contraentrega creado por fuera de nuestro formulario (Releasit)? Nadie más le crea la orden en Effi: le toca al webhook.
 * ⚠️ Huellas por confirmar con el primer pedido real de Releasit (docs/pendientes-tecnicos.md): se acepta la app, la etiqueta o la pasarela.
 */
export function esContraentregaExterna(o: Huellas): boolean {
  return !esDeNuestroFormulario(o) &&
    (esReleasit(o) || o.paymentGatewayNames.some((g) => /contra\s*entrega|cash on delivery|\bcod\b/i.test(g)));
}

export const esContraentrega = (o: Huellas): boolean => esDeNuestroFormulario(o) || esContraentregaExterna(o);

/** Arma el pedido para Effi desde lo que dice Shopify. Lanza si falta algo que Effi exige (dirección, variante). */
export function pedidoDesdeOrden(o: OrdenShopify, marca: 'dituti' | 'partyqueen'): PedidoParaEffi {
  const dir = o.shippingAddress;
  if (!dir?.address1 || !dir.city) throw new Error(`Pedido ${o.name} sin dirección de envío completa`);
  const depto = (dir.provinceCode ?? '').toUpperCase();
  if (!DEPARTAMENTOS[depto]) throw new Error(`Pedido ${o.name}: departamento desconocido (${dir.provinceCode ?? 'vacío'})`);
  const lineas: LineaPedido[] = o.lineas.map((l) => {
    if (!l.variantId) throw new Error(`Pedido ${o.name}: línea sin variante ("${l.titulo}")`);
    return { variantId: l.variantId, cantidad: l.cantidad, precioUnitario: l.precio, titulo: l.titulo, descuento: l.descuento };
  });
  if (!lineas.length) throw new Error(`Pedido ${o.name} sin líneas`);
  const telefonoCrudo = dir.phone ?? o.phone ?? o.customer?.phone ?? '';
  const llave = o.customAttributes.find((a) => a.key === 'llave_cod')?.value ?? `pagado-${o.id.split('/').pop()}`;
  return {
    llave,
    marca,
    nombre: dir.firstName ?? o.customer?.firstName ?? '',
    apellido: dir.lastName ?? o.customer?.lastName ?? '',
    telefono: normalizarCelular(telefonoCrudo) ?? telefonoCrudo.replace(/\D/g, ''),
    email: o.email ?? o.customer?.email ?? undefined,
    departamentoCodigo: depto,
    ciudad: dir.city,
    direccion: dir.address1,
    indicaciones: dir.address2 ?? undefined,
    lineas,
    envio: { titulo: o.envios[0]?.titulo || 'Envío', valor: o.envios.reduce((s, e) => s + e.valor, 0) },
    medioPago: esContraentrega(o) ? 'contraentrega' : 'en_linea',
  };
}
