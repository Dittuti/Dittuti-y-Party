// Pedidos de las dos tiendas como los devuelve la base (rpc dpq_panel_pedidos).

export type FilaPedido = {
  marca: string; origen: "contraentrega" | "en_linea"; clave: string; shopify_id: string | null; pedido: string | null; creado_en: string;
  situacion: string; error: string | null; intentos: number; orden: number | null; remision: number | null; total: number | null;
  guia: string | null; transportadora: string | null; ciudad: string | null; estado_effi: string | null; cambio_guia: string | null;
};
export type ResumenMarca = {
  marca: string; pedidos: number; contraentrega: number; en_linea: number; entregados: number; devueltos: number; valor: number;
};
export type DatosPedidos = {
  por_pagina: number; total: number; resumen: ResumenMarca[]; situaciones: Record<string, number>; filas: FilaPedido[];
};

// Un pedido solo (rpc dpq_panel_pedido): la fila de la lista más los productos de su orden y el recorrido de la guía.
export type DetallePedido = FilaPedido & {
  lineas: { producto: string; referencia: string | null; cantidad: number; valor: number }[];
  historial: { fecha: string; estado: string | null }[];
};
/** Dirección del detalle. Los pagados en línea usan el número de Shopify, sin el prefijo gid://. */
export const enlacePedido = (clave: string, marca?: string | null) =>
  `/pedidos/${encodeURIComponent(clave.replace("gid://shopify/Order/", ""))}${marca ? `?marca=${marca}` : ""}`;

// El recorrido de un pedido, en orden. `siempre`: se muestra aunque esté en cero, para que el flujo se lea completo.
export const SITUACIONES: { id: string; label: string; color: string; siempre?: boolean }[] = [
  { id: "revisar", label: "Por revisar", color: "var(--red)", siempre: true },
  { id: "por_enviar", label: "Por enviar a Effi", color: "var(--amber)" },
  { id: "sin_guia", label: "Sin guía", color: "var(--muted)", siempre: true },
  { id: "pendiente", label: "Guía generada", color: "var(--cyan)", siempre: true },
  { id: "en_transito", label: "En tránsito", color: "var(--blue-2)", siempre: true },
  { id: "en_oficina", label: "En oficina", color: "var(--blue-2)" },
  { id: "novedad", label: "Novedad", color: "var(--amber)", siempre: true },
  { id: "entregado", label: "Entregado", color: "var(--green)", siempre: true },
  { id: "devolucion", label: "Devolución", color: "var(--red)", siempre: true },
  { id: "indemnizacion", label: "Indemnización", color: "var(--amber)" },
  { id: "cancelada", label: "Guía cancelada", color: "var(--muted)" },
  { id: "anulada", label: "Orden anulada", color: "var(--muted)" },
];
export const infoSituacion = (id: string) => SITUACIONES.find((s) => s.id === id) ?? { id, label: id, color: "var(--muted)" };

/** Entregados sobre los que ya terminaron (entregados + devueltos). null mientras no haya ninguno. */
export const efectividad = (r: Pick<ResumenMarca, "entregados" | "devueltos">) =>
  r.entregados + r.devueltos > 0 ? r.entregados / (r.entregados + r.devueltos) : null;

/** Dirección del pedido en el administrador de Shopify. null si falta el dominio o el id no es de un pedido. */
export function enlaceShopify(shop: string | null | undefined, shopifyId: string | null): string | null {
  const tienda = shop?.match(/^([a-z0-9-]+)\.myshopify\.com$/)?.[1];
  const id = shopifyId?.match(/^gid:\/\/shopify\/Order\/(\d+)$/)?.[1];
  return tienda && id ? `https://admin.shopify.com/store/${tienda}/orders/${id}` : null;
}
