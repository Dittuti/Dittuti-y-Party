// Pegamento entre la base y Effi para crear UNA orden de venta: junta la configuración de la tienda (`dpq_tiendas`), el cruce de
// variantes (`dpq_mapa_variantes`) y el de ciudades (`dpq_ciudades_effi`), arma el cuerpo con `cuerpoOrdenEffi` y lo envía.
// Lo comparten el formulario contraentrega, el webhook de pagos y el reintento. Todo lo externo entra por `deps`.

import {
  ErrorConfigEffi, cuerpoOrdenEffi, interpretarRespuestaOrdenEffi, type PedidoParaEffi, type ResultadoOrdenEffi,
} from './effi-orden.ts';

/** Columnas de `dpq_tiendas` que usa Effi. */
export interface FilaTiendaEffi {
  marca: string;
  cuenta_effi: string | null;
  effi_sucursal: number | null;
  effi_bodega: number | null;
  effi_cliente: number | null;
  effi_centro_costos: number | null;
  effi_forma_pago_cod: number | null;
  effi_forma_pago_linea: number | null;
  effi_articulo_flete: number | null;
  effi_vendedor: number | null;
  effi_dias_entrega: number | null;
  effi_pais: number | null;
}

export interface DepsEnvioEffi {
  /** API key de la cuenta Effi (Vault). */
  apiKey(cuenta: string): Promise<string | null>;
  articulos(marca: string, variantIds: string[]): Promise<{ variant_id: string; effi_articulo: string | null }[]>;
  ciudad(departamentoCodigo: string, ciudadNormalizada: string): Promise<{ id_provincia: number; id_ciudad: number } | null>;
  postOrden(apiKey: string, cuerpo: Record<string, unknown>): Promise<{ status: number; ok: boolean; respuesta: unknown }>;
  ahora?: () => Date;
}

export interface ResultadoEnvioEffi extends ResultadoOrdenEffi {
  /** Lo que respondió Effi (o el motivo si nunca se llamó), para guardarlo tal cual. */
  respuesta: unknown;
  /**
   * El fallo es de configuración o de cruces que faltan (cliente, forma de pago, API key, ciudad, artículo): reintentar sin que
   * alguien lo arregle no sirve y no debe gastar los intentos. Cuando se corrige, el próximo ciclo lo toma.
   */
  porConfiguracion?: boolean;
}

/** Clave de búsqueda de una ciudad: sin tildes ni mayúsculas, y sin el sufijo "D.C." ("Bogotá D.C." = "bogota"). */
export const normalizarCiudad = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[,;]/g, ' ').replace(/\s+/g, ' ').trim().replace(/\s+d\.?\s?c\.?$/, '');

export async function enviarOrdenAEffi(
  tienda: FilaTiendaEffi,
  p: PedidoParaEffi,
  pedidoShopify: { id: string; name: string },
  deps: DepsEnvioEffi,
): Promise<ResultadoEnvioEffi> {
  const sinLlamar = (error: string): ResultadoEnvioEffi => ({ ok: false, duplicada: false, error, respuesta: { error }, porConfiguracion: true });
  if (!tienda.cuenta_effi) return sinLlamar('Tienda sin cuenta Effi configurada');
  const apiKey = await deps.apiKey(tienda.cuenta_effi);
  if (!apiKey) return sinLlamar('Sin API key de Effi en Vault');

  const mapa = await deps.articulos(p.marca, p.lineas.map((l) => l.variantId));
  const ubic = await deps.ciudad(p.departamentoCodigo, normalizarCiudad(p.ciudad));
  let cuerpo: Record<string, unknown>;
  try {
    cuerpo = cuerpoOrdenEffi(p, pedidoShopify, {
      sucursal: tienda.effi_sucursal, bodega: tienda.effi_bodega, centroCostos: tienda.effi_centro_costos, cliente: tienda.effi_cliente,
      formaPagoContraentrega: tienda.effi_forma_pago_cod, formaPagoEnLinea: tienda.effi_forma_pago_linea,
      articuloFlete: tienda.effi_articulo_flete, vendedor: tienda.effi_vendedor,
      paisId: tienda.effi_pais ?? 47, diasEntrega: tienda.effi_dias_entrega ?? 0,
      resolverCiudad: () => (ubic ? { idProvincia: ubic.id_provincia, idCiudad: ubic.id_ciudad } : null),
      articuloDe: (v) => mapa.find((m) => m.variant_id === v)?.effi_articulo ?? null,
      ahora: deps.ahora,
    });
  } catch (e) {
    // Config incompleta o cruce de ciudad/artículo que falta: se arregla con datos, no reintentando.
    return sinLlamar(e instanceof ErrorConfigEffi || e instanceof Error ? e.message : String(e));
  }

  try {
    const r = await deps.postOrden(apiKey, cuerpo);
    return { ...interpretarRespuestaOrdenEffi(r), respuesta: r.respuesta };
  } catch (e) {
    const error = String(e instanceof Error ? e.message : e).slice(0, 500);
    return { ok: false, duplicada: false, error, respuesta: { error } };
  }
}
