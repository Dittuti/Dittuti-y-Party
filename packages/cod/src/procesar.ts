import type { PedidoCod } from '@dpq/shopify';
import { validarFormulario } from './validar.ts';

// Orquestación del pedido contraentrega. Todo lo externo entra por `deps` para poder probarlo sin gastar:
//   1. Validar. 2. Idempotencia (misma llave = mismo pedido). 3. Precios y stock desde Shopify (no del navegador).
//   4. Crear el pedido en Shopify. 5. Crear la orden en Effi. 6. Guardar el resultado.
// Si Effi falla, el pedido de Shopify ya existe: queda en estado `effi_pendiente` y el reintento lo toma después.
// Nunca se pierde un pedido por una caída de Effi.

export interface VarianteCotizada {
  variantId: string;
  precio: number;
  disponible: boolean;
  /** Nombre del producto en Shopify (va como descripción del concepto en Effi). */
  titulo?: string;
}

export interface RegistroPedido {
  llave: string;
  marca: string;
  estado: 'creado' | 'effi_pendiente' | 'error';
  shopifyId?: string;
  shopifyNombre?: string;
  effiRespuesta?: unknown;
  /** Id y sucursal de la orden de venta que creó Effi: con ellos `dpq_pedidos_con_estado` cruza la guía. */
  effiOrdenId?: number | null;
  effiSucursal?: number | null;
  /** Intentos fallidos contra Effi (los fallos de configuración no cuentan). */
  intentosEffi?: number;
  error?: string;
}

export interface DepsCod {
  buscarPorLlave(llave: string): Promise<RegistroPedido | null>;
  /** Reserva la llave antes de crear nada; false si otro envío con la misma llave ya la tiene. */
  reservar(llave: string, marca: string): Promise<boolean>;
  guardar(r: RegistroPedido): Promise<void>;
  cotizar(variantIds: string[]): Promise<VarianteCotizada[]>;
  envio(marca: string, departamento: string, ciudad: string, subtotal: number): { titulo: string; valor: number };
  crearPedidoShopify(p: PedidoCod): Promise<{ id: string; name: string }>;
  crearOrdenEffi(
    p: PedidoCod,
    pedido: { id: string; name: string },
  ): Promise<{ ok: boolean; respuesta: unknown; ordenId?: number; sucursal?: number; porConfiguracion?: boolean }>;
}

export type RespuestaCod =
  | { status: 200; cuerpo: { ok: true; pedido: string; repetido?: boolean } }
  | { status: 400 | 409; cuerpo: { ok: false; errores: Record<string, string> } }
  | { status: 502; cuerpo: { ok: false; errores: Record<string, string> } };

export async function procesarPedidoCod(entrada: unknown, deps: DepsCod): Promise<RespuestaCod> {
  const v = validarFormulario(entrada);
  if (!v.ok) return { status: 400, cuerpo: { ok: false, errores: v.errores } };
  const d = v.datos;

  const previo = await deps.buscarPorLlave(d.llave);
  if (previo?.shopifyNombre) return { status: 200, cuerpo: { ok: true, pedido: previo.shopifyNombre, repetido: true } };
  if (!(await deps.reservar(d.llave, d.marca))) {
    return { status: 409, cuerpo: { ok: false, errores: { _: 'Tu pedido ya se está registrando. Espera unos segundos.' } } };
  }

  const cotizadas = await deps.cotizar(d.lineas.map((l) => l.variantId));
  const porId = new Map(cotizadas.map((c) => [c.variantId, c]));
  const agotadas = d.lineas.filter((l) => !porId.get(l.variantId)?.disponible);
  if (agotadas.length) return { status: 409, cuerpo: { ok: false, errores: { lineas: 'Uno de los productos se agotó. Recarga la página.' } } };

  const lineas = d.lineas.map((l) => ({ ...l, precioUnitario: porId.get(l.variantId)!.precio, titulo: porId.get(l.variantId)!.titulo }));
  const subtotal = lineas.reduce((s, l) => s + l.cantidad * l.precioUnitario, 0);
  const pedido: PedidoCod = {
    llave: d.llave, marca: d.marca, nombre: d.nombre, apellido: d.apellido, telefono: d.telefono, email: d.email,
    departamentoCodigo: d.departamento, ciudad: d.ciudad, direccion: d.direccion, indicaciones: d.indicaciones,
    lineas, envio: deps.envio(d.marca, d.departamento, d.ciudad, subtotal), atribucion: d.atribucion,
  };

  let creado: { id: string; name: string };
  try {
    creado = await deps.crearPedidoShopify(pedido);
  } catch (err) {
    await deps.guardar({ llave: d.llave, marca: d.marca, estado: 'error', error: String(err).slice(0, 500) });
    return { status: 502, cuerpo: { ok: false, errores: { _: 'No pudimos registrar el pedido. Intenta de nuevo en un momento.' } } };
  }

  let effi: Awaited<ReturnType<DepsCod['crearOrdenEffi']>>;
  try {
    effi = await deps.crearOrdenEffi(pedido, creado);
  } catch (err) {
    effi = { ok: false, respuesta: { error: String(err).slice(0, 500) } };
  }
  await deps.guardar({
    llave: d.llave, marca: d.marca, estado: effi.ok ? 'creado' : 'effi_pendiente',
    shopifyId: creado.id, shopifyNombre: creado.name, effiRespuesta: effi.respuesta,
    effiOrdenId: effi.ordenId ?? null, effiSucursal: effi.sucursal ?? null,
    intentosEffi: effi.ok || effi.porConfiguracion ? 0 : 1,
  });
  return { status: 200, cuerpo: { ok: true, pedido: creado.name } };
}
