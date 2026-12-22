// Cuerpo de `POST api/orden_v` en Effi (crear orden de venta). ÚNICO lugar donde se arma; cambiarlo = cambiar este archivo y su prueba.
//
// Verificado en diciembre de 2026 contra:
//   - la referencia pública de la API (https://effi.com.co/public/js/app/api/api.js, entrada `orden_v_crear`),
//   - la documentación del repo effi-system (modulos/02-integraciones/api-rest.md),
//   - el uso real en producción de `POST api/remision_v` en `supabase/functions/auto-convertir`.
// Lo que se confirmó:
//   - Obligatorios: idempotency_key, sucursal, bodega, centro_costos, fecha_entrega (YYYY-MM-DD), divisa, trm (1 en COP), cliente
//     (código `codigo` del tercero en `api/cliente`), articulo[], descripcion[], cantidad[], precio[] (sin impuestos),
//     t_forma_pago[] (ids numéricos de `api/forma_pago`) y valor_forma_pago[] (la suma debe ser igual al total de la orden).
//   - Colombia es id_pais 47 en `api/pais` (el ejemplo de la API usa 47 / provincia 776 / ciudad 12601).
//   - NO existe un campo de flete ni de datos del comprador: el envío entra como un concepto más (artículo de servicio "flete")
//     y el comprador va en `observacion` (máx. 1020) porque el cliente de la orden es un tercero de Effi.
//   - La dirección va como datos (país, provincia, ciudad, dirección, referencia), nunca como id de dirección.
//   - idempotency_key: 8 a 36 caracteres [A-Za-z0-9.-_:]; repetirla responde 409 "indicando la transacción ya creada".
// Lo que NO se pudo confirmar sin la API key de la empresa (queda en configuración por tienda, ver `dpq_tiendas`):
//   - ids de forma de pago, centro de costos, cliente y artículo de flete; vendedor si la empresa lo exige.
//   - semántica exacta de `descuento[]` (se manda el valor TOTAL de la línea, como "Valor descuento" del formulario web).
//   - impuestos: no se envían (igual que `remision_v` en producción); si el IVA debe discriminarse hay que definirlo con contabilidad.
//   - el formato exacto del cuerpo del 409 (se lee con tolerancia: ver `interpretarRespuestaOrdenEffi`).

import type { PedidoCod } from '@dpq/shopify';

/** Pedido listo para Effi. `medioPago` decide la forma de pago y el texto de la observación. */
export interface PedidoParaEffi extends PedidoCod {
  medioPago?: 'contraentrega' | 'en_linea';
}

type Id = number | null | undefined;

export interface ConfigEffiTienda {
  sucursal: Id;
  bodega: Id;
  centroCostos: Id;
  /** `codigo` del tercero cliente con el que se registran las órdenes de esta tienda. */
  cliente: Id;
  /** Id de `api/forma_pago` para pedidos contraentrega. */
  formaPagoContraentrega?: Id;
  /** Id de `api/forma_pago` para pedidos pagados en línea (Mercado Pago). */
  formaPagoEnLinea?: Id;
  /** Id de `api/articulo` del servicio "flete"; obligatorio solo si algún pedido cobra envío. */
  articuloFlete?: Id;
  /** Código del empleado vendedor, si la empresa lo exige en órdenes de venta. */
  vendedor?: Id;
  /** Por defecto 47 (Colombia). */
  paisId?: number;
  /** Días a sumar a hoy para `fecha_entrega` (por defecto 0 = hoy, hora de Bogotá). */
  diasEntrega?: number;
  resolverCiudad: (departamentoCodigo: string, ciudad: string) => { idProvincia: number; idCiudad: number } | null;
  /** Cruce variante de Shopify → id numérico del artículo en Effi. */
  articuloDe: (variantId: string) => string | null;
  /** Reloj inyectable (pruebas). */
  ahora?: () => Date;
}

/** La tienda no tiene completa su configuración de Effi: no es un fallo de Effi ni del pedido, hay que configurarla. */
export class ErrorConfigEffi extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ErrorConfigEffi';
  }
}

const dinero = (n: number) => Math.round(n * 100) / 100;

/** `YYYY-MM-DD` en hora de Bogotá (UTC−5, sin horario de verano) más `dias`. */
export function fechaEntregaBogota(ahora: Date, dias = 0): string {
  return new Date(ahora.getTime() - 5 * 3_600_000 + dias * 86_400_000).toISOString().slice(0, 10);
}

/** Llave estable por pedido de Shopify: reintentar nunca crea dos órdenes en Effi. 8–36 caracteres [A-Za-z0-9.-_:]. */
export function llaveIdempotenciaEffi(marca: string, shopifyId: string): string {
  const num = shopifyId.split('/').pop() ?? '';
  if (!/^\d+$/.test(num)) throw new Error(`Id de pedido de Shopify inválido: ${shopifyId}`);
  const larga = `dpq-${marca}-${num}`;
  if (larga.length <= 36) return larga;
  return `dpq-${marca.slice(0, 2)}-${BigInt(num).toString(36)}`.slice(0, 36);
}

export function cuerpoOrdenEffi(p: PedidoParaEffi, pedidoShopify: { id: string; name: string }, cfg: ConfigEffiTienda) {
  const medio = p.medioPago ?? 'contraentrega';
  const formaPago = medio === 'en_linea' ? cfg.formaPagoEnLinea : cfg.formaPagoContraentrega;
  const faltan: string[] = [];
  if (!cfg.sucursal) faltan.push('sucursal');
  if (!cfg.bodega) faltan.push('bodega');
  if (!cfg.centroCostos) faltan.push('centro de costos');
  if (!cfg.cliente) faltan.push('cliente (código del tercero)');
  if (!formaPago) faltan.push(`forma de pago ${medio === 'en_linea' ? 'en línea' : 'contraentrega'}`);
  if (p.envio.valor > 0 && !cfg.articuloFlete) faltan.push('artículo de flete (el pedido cobra envío)');
  if (faltan.length) throw new ErrorConfigEffi(`Falta configurar en Effi para ${p.marca}: ${faltan.join(', ')}`);

  const ubic = cfg.resolverCiudad(p.departamentoCodigo, p.ciudad);
  if (!ubic) throw new Error(`Ciudad sin cruce en Effi: ${p.ciudad} (${p.departamentoCodigo})`);

  const idArticulo = (variantId: string) => {
    const art = cfg.articuloDe(variantId);
    const n = art === null ? NaN : Number(art);
    if (!Number.isInteger(n) || n <= 0) throw new Error(`Variante sin artículo de Effi: ${variantId}`);
    return n;
  };

  const articulo: number[] = [];
  const descripcion: string[] = [];
  const cantidad: number[] = [];
  const precio: number[] = [];
  const descuento: number[] = [];
  let total = 0;
  for (const l of p.lineas) {
    const id = idArticulo(l.variantId);
    articulo.push(id);
    descripcion.push(l.titulo?.trim().slice(0, 255) || `Artículo ${id}`);
    cantidad.push(l.cantidad);
    precio.push(dinero(l.precioUnitario));
    descuento.push(dinero(l.descuento ?? 0));
    total += l.cantidad * l.precioUnitario - (l.descuento ?? 0);
  }
  if (p.envio.valor > 0) {
    articulo.push(Number(cfg.articuloFlete));
    descripcion.push(p.envio.titulo.trim().slice(0, 255) || 'Envío');
    cantidad.push(1);
    precio.push(dinero(p.envio.valor));
    descuento.push(0);
    total += p.envio.valor;
  }

  const comprador = [`${p.nombre} ${p.apellido}`.trim(), `tel ${p.telefono}`, p.email].filter(Boolean).join(' · ');
  const observacion = [
    `Shopify ${pedidoShopify.name}`,
    medio === 'en_linea' ? 'pagado en línea' : 'contraentrega',
    comprador,
    [p.direccion, p.indicaciones].filter(Boolean).join(' · '),
  ].join(' | ').slice(0, 1020);

  return {
    idempotency_key: llaveIdempotenciaEffi(p.marca, pedidoShopify.id),
    action: 1,
    sucursal: Number(cfg.sucursal),
    bodega: Number(cfg.bodega),
    centro_costos: Number(cfg.centroCostos),
    fecha_entrega: fechaEntregaBogota((cfg.ahora ?? (() => new Date()))(), cfg.diasEntrega ?? 0),
    divisa: 'COP',
    trm: 1,
    cliente: Number(cfg.cliente),
    id_pais_cliente: cfg.paisId ?? 47,
    id_provincia_cliente: ubic.idProvincia,
    id_ciudad_cliente: ubic.idCiudad,
    direccion_cliente: p.direccion.slice(0, 250),
    ...(p.indicaciones ? { referencia_cliente: p.indicaciones.slice(0, 250) } : {}),
    ...(cfg.vendedor ? { vendedor: Number(cfg.vendedor) } : {}),
    observacion,
    articulo,
    descripcion,
    cantidad,
    precio,
    descuento,
    gift: articulo.map(() => 0),
    t_forma_pago: [Number(formaPago)],
    valor_forma_pago: [dinero(total)],
  };
}

export interface ResultadoOrdenEffi {
  ok: boolean;
  /** true si Effi respondió 409: la orden ya existía con esa idempotency_key (no se creó otra). */
  duplicada: boolean;
  ordenId?: number;
  sucursal?: number;
  /** p. ej. `OV-1250` */
  transaccion?: string;
  error?: string;
}

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
};

/**
 * Lee la respuesta de `POST api/orden_v`. 201 = creada. 409 = ya estaba creada con esa idempotency_key → se trata como éxito
 * (la orden existe) y se rescata la transacción si Effi la trae. El cuerpo exacto del 409 no está documentado: se busca en
 * `data`, en el primer nivel y, como último recurso, en el texto del mensaje (`OV-1250`).
 */
export function interpretarRespuestaOrdenEffi(r: { status: number; ok: boolean; respuesta: unknown }): ResultadoOrdenEffi {
  const j = (typeof r.respuesta === 'object' && r.respuesta !== null ? r.respuesta : {}) as Record<string, unknown>;
  const mensaje = typeof j.mensaje === 'string' ? j.mensaje : undefined;
  if (r.status === 409) {
    const d = (typeof j.data === 'object' && j.data !== null ? j.data : j) as Record<string, unknown>;
    let transaccion = typeof d.id_transaccion === 'string' ? d.id_transaccion : undefined;
    let ordenId = num(d.id);
    transaccion ??= mensaje?.match(/\b[A-Z]{1,6}-\d+\b/)?.[0];
    ordenId ??= num(transaccion?.match(/-(\d+)$/)?.[1]);
    return { ok: true, duplicada: true, ordenId, sucursal: num(d.sucursal), transaccion };
  }
  if (r.status === 201 && r.ok) {
    const d = (typeof j.data === 'object' && j.data !== null ? j.data : {}) as Record<string, unknown>;
    return { ok: true, duplicada: false, ordenId: num(d.id), sucursal: num(d.sucursal), transaccion: typeof d.id_transaccion === 'string' ? d.id_transaccion : undefined };
  }
  return { ok: false, duplicada: false, error: mensaje ?? (typeof j.texto === 'string' ? j.texto : `Effi HTTP ${r.status}`) };
}
