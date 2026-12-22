// Armado del pedido contraentrega en Shopify con la mutación `orderCreate`.
// El pedido queda PENDIENTE de pago (se cobra al entregar), con la etiqueta CONTRAENTREGA y la pasarela "Contraentrega".
// El inventario se descuenta en Shopify respetando la política de la variante (no se vende lo agotado).

export const ORDER_CREATE = /* GraphQL */ `
  mutation CrearPedidoCod($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
    orderCreate(order: $order, options: $options) {
      order { id name legacyResourceId }
      userErrors { field message }
    }
  }
`;

export interface LineaPedido {
  /** gid://shopify/ProductVariant/... */
  variantId: string;
  cantidad: number;
  /** Precio unitario en COP, tal como lo calculó el servidor (nunca el que manda el navegador). */
  precioUnitario: number;
  /** Nombre del producto: va como `descripcion` del concepto en la orden de Effi. */
  titulo?: string;
  /** Descuento TOTAL de la línea en COP (no por unidad). Solo lo traen los pedidos pagados en línea con código de descuento. */
  descuento?: number;
}

export interface PedidoCod {
  /** Llave de idempotencia del formulario: se guarda como atributo y evita pedidos dobles. */
  llave: string;
  nombre: string;
  apellido: string;
  telefono: string;
  email?: string;
  departamentoCodigo: string;
  ciudad: string;
  direccion: string;
  indicaciones?: string;
  lineas: LineaPedido[];
  envio: { titulo: string; valor: number };
  /** Atribución de campañas (utm_*, fbclid, ttclid) para los píxeles y el dashboard. */
  atribucion?: Record<string, string>;
  marca: 'dituti' | 'partyqueen';
}

const dinero = (valor: number) => ({ shopMoney: { amount: valor.toFixed(2), currencyCode: 'COP' } });

export function totalPedido(p: PedidoCod): number {
  return p.lineas.reduce((s, l) => s + l.cantidad * l.precioUnitario - (l.descuento ?? 0), 0) + p.envio.valor;
}

/** Variables para `orderCreate`. Función pura: se prueba sin Shopify. */
export function variablesOrderCreate(p: PedidoCod) {
  const direccion = {
    firstName: p.nombre,
    lastName: p.apellido,
    phone: p.telefono,
    address1: p.direccion,
    address2: p.indicaciones || undefined,
    city: p.ciudad,
    provinceCode: p.departamentoCodigo,
    countryCode: 'CO',
  };
  const atributos = Object.entries({ llave_cod: p.llave, ...(p.atribucion ?? {}) }).map(([key, value]) => ({ key, value }));
  return {
    order: {
      currency: 'COP',
      email: p.email || undefined,
      phone: p.telefono,
      financialStatus: 'PENDING',
      sourceName: 'formulario-cod',
      sourceIdentifier: p.llave,
      tags: ['CONTRAENTREGA', `marca:${p.marca}`],
      customAttributes: atributos,
      shippingAddress: direccion,
      billingAddress: direccion,
      customer: { toUpsert: { firstName: p.nombre, lastName: p.apellido, phone: p.telefono, email: p.email || undefined } },
      lineItems: p.lineas.map((l) => ({ variantId: l.variantId, quantity: l.cantidad, priceSet: dinero(l.precioUnitario) })),
      shippingLines: [{ title: p.envio.titulo, priceSet: dinero(p.envio.valor) }],
      transactions: [
        { kind: 'SALE', status: 'PENDING', gateway: 'Contraentrega', amountSet: dinero(totalPedido(p)) },
      ],
    },
    options: { inventoryBehaviour: 'DECREMENT_OBEYING_POLICY', sendReceipt: Boolean(p.email) },
  };
}
