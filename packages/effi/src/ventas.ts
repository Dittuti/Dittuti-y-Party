// Ventas de Effi (orden_v, remision_v y factura_v), artículos y movimientos de caja y bancos, reducidos a lo que el panel necesita.
// Se copian campo por campo: la respuesta trae nombre, teléfono, correo y dirección del comprador, y nada de eso se guarda.

import { PAGINA_MAX, type EffiClient } from './cliente.ts';
import { DIA_MS, aHoraEmpresa, partirRango } from './fechas.ts';

export type TipoVenta = 'orden' | 'remision' | 'factura';

export interface LineaVenta { linea: number; articulo: number | null; descripcion: string | null; cantidad: number; valor: number }
export interface Venta {
  tipo: TipoVenta; sucursal: number; id: number; fecha: string; estado: string | null; vigente: boolean; canal: string | null; total: number;
  remision_sucursal: number | null; remision_id: number | null; ciudad: string | null; vendedor: string | null; por_cobrar: number | null;
  factura_sucursal: number | null; factura_id: number | null; lineas: LineaVenta[];
}
export interface Movimiento { id: number; fecha: string; tipo: string | null; medio: string | null; lugar: string; entra: boolean; valor: number }
export interface Articulo { id: number; descripcion: string; referencia: string | null; marca_effi: string | null; stock: number | null; vigente: boolean }

type Fila = Record<string, unknown>;

const numero = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const texto = (v: unknown): string | null => (v == null ? null : String(v).trim() || null);
const si = (v: unknown) => v === true || Number(v) === 1;

/** "2026-12-21 01:41:32" (Effi devuelve las fechas en UTC, sin zona) → ISO con zona. null si no es una fecha. */
export function fechaEffi(v: unknown): string | null {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(String(v ?? ''));
  const iso = m ? `${m[1]}T${m[2]}Z` : null;
  return iso && !Number.isNaN(Date.parse(iso)) ? iso : null;
}

/**
 * Reparte el total de la venta entre sus líneas según lo que vale cada una ya con descuento, así la suma siempre da el total
 * (los impuestos de Effi van en la venta, no en la línea). Si todas valen cero, se reparte por igual.
 */
export function repartirTotal(total: number, netos: number[]): number[] {
  if (!netos.length) return [];
  const base = netos.map((n) => Math.max(n, 0));
  const suma = base.reduce((a, b) => a + b, 0);
  const partes = base.map((n) => Math.round((suma > 0 ? (total * n) / suma : total / base.length) * 100) / 100);
  // El centavo que sobra del redondeo va a la línea más grande.
  const mayor = partes.indexOf(Math.max(...partes));
  partes[mayor] = Math.round((partes[mayor]! + total - partes.reduce((a, b) => a + b, 0)) * 100) / 100;
  return partes;
}

/** Una fila de orden_v, remision_v o factura_v → venta. null si le falta lo mínimo (número, sucursal, fecha o total). */
export function ventaDeEffi(tipo: TipoVenta, f: Fila): Venta | null {
  const id = numero(f.id), sucursal = numero(f.sucursal), total = numero(f.total), fecha = fechaEffi(f.fecha_trans);
  if (id == null || sucursal == null || total == null || !fecha) return null;
  const detalles = Array.isArray(f.lista_detalles) ? (f.lista_detalles as Fila[]) : [];
  const netos = detalles.map((d) => (numero(d.cantidad) ?? 0) * (numero(d.p_venta) ?? 0) - (numero(d.descuento) ?? 0));
  const valores = repartirTotal(total, netos);
  return {
    tipo, id, sucursal, fecha, total, estado: texto(f.estado), vigente: si(f.vigente), canal: texto(f.nombre_ecommerce),
    remision_sucursal: tipo === 'orden' ? numero(f.sucursal_remision_v) : null,
    remision_id: tipo === 'orden' ? numero(f.id_remision_v) : null,
    ciudad: texto(f.nombre_ciudad), vendedor: texto(f.nombre_vendedor), por_cobrar: numero(f.pdte_cobro),
    factura_sucursal: tipo === 'remision' ? numero(f.sucursal_factura_v) : null,
    factura_id: tipo === 'remision' ? numero(f.id_factura_v) : null,
    lineas: detalles.map((d, i) => ({
      linea: i + 1, articulo: numero(d.articulo), descripcion: texto(d.descripcion), cantidad: numero(d.cantidad) ?? 0, valor: valores[i]!,
    })),
  };
}

export function articuloDeEffi(f: Fila): Articulo | null {
  const id = numero(f.id);
  if (id == null) return null;
  return {
    id, descripcion: texto(f.descripcion) ?? `Artículo ${id}`, referencia: texto(f.referencia), marca_effi: texto(f.nombre_marca),
    stock: numero(f.stock_empresa), vigente: f.vigente == null ? true : si(f.vigente),
  };
}

/** Una fila de trazabilidad_dinero → movimiento, sin el tercero ni el número de la cuenta bancaria. */
export function movimientoDeEffi(f: Fila): Movimiento | null {
  const id = numero(f.id), valor = numero(f.total), fecha = /^\d{4}-\d{2}-\d{2}/.exec(String(f.fecha_real ?? ''))?.[0];
  if (id == null || valor == null || !fecha || Number.isNaN(Date.parse(fecha))) return null;
  return {
    id, fecha, valor: Math.abs(valor), entra: si(f.credito_debito), tipo: texto(f.nombre_t_trans), medio: texto(f.tipo_medio_pago),
    lugar: texto(f.nombre_banco) ?? texto(f.nombre_caja) ?? 'Sin caja ni banco',
  };
}

// ── Lectura: el almacén se inyecta (PostgREST en producción, memoria en las pruebas) ──

export interface AlmacenVentas {
  guardarArticulos(filas: Articulo[]): Promise<number>;
  guardarVentas(filas: Venta[]): Promise<number>;
  guardarMovimientos(filas: Movimiento[]): Promise<number>;
  /** El catálogo quedó completo: si las ventas no alcanzan en esta corrida, la próxima no vuelve a leerlo. */
  catalogoListo?(articulos: number): Promise<unknown>;
}

export interface ResumenVentas { articulos: number; ordenes: number; remisiones: number; facturas: number; movimientos: number; ilegibles: number }

const RUTAS: Record<TipoVenta, string> = { orden: 'orden_v', remision: 'remision_v', factura: 'factura_v' };
const CUENTA_DE = { orden: 'ordenes', remision: 'remisiones', factura: 'facturas' } as const;

async function leerTodo<T>(
  api: EffiClient, path: string, params: Record<string, string | number>, convertir: (f: Fila) => T | null, guardar: (filas: T[]) => Promise<number>,
) {
  let filas = 0, ilegibles = 0;
  for (let p = 1, total = 1; p <= total; p++) {
    const { raw, paginas: n } = await api.get(path, { ...params, por_pagina: PAGINA_MAX, pagina: p });
    total = n;
    const crudas = (JSON.parse(raw) as { data?: Fila[] }).data ?? [];
    const utiles = crudas.map(convertir).filter((x) => x !== null);
    ilegibles += crudas.length - utiles.length;
    if (utiles.length) filas += await guardar(utiles);
  }
  return { filas, ilegibles };
}

/**
 * Lee los últimos `dias` días de órdenes, remisiones, facturas y movimientos (y, si se pide, el catálogo). Vuelve a leer lo ya guardado a propósito:
 * Effi no avisa cuando una venta se anula o se edita.
 */
export async function sincronizarVentas(
  api: EffiClient,
  o: { tzOffsetMin: number; dias: number; conArticulos: boolean; ahora?: number },
  almacen: AlmacenVentas,
): Promise<ResumenVentas> {
  const r: ResumenVentas = { articulos: 0, ordenes: 0, remisiones: 0, facturas: 0, movimientos: 0, ilegibles: 0 };
  // El catálogo va primero: las ventas toman de ahí la marca.
  if (o.conArticulos) {
    const a = await leerTodo(api, 'articulo', {}, articuloDeEffi, almacen.guardarArticulos);
    r.articulos = a.filas;
    r.ilegibles += a.ilegibles;
    await almacen.catalogoListo?.(a.filas);
  }
  const ahora = o.ahora ?? Date.now();
  const tramos = partirRango(ahora - o.dias * DIA_MS, ahora);
  // Órdenes, remisiones y facturas filtran con desde/hasta; fecha_desde/fecha_hasta los ignoran y devuelven el mes en curso.
  const rango = (a: number, b: number) => ({ desde: aHoraEmpresa(a, o.tzOffsetMin), hasta: aHoraEmpresa(b, o.tzOffsetMin) });
  for (const tipo of ['orden', 'remision', 'factura'] as const) {
    for (const [a, b] of tramos) {
      const x = await leerTodo(api, RUTAS[tipo], rango(a, b), (f) => ventaDeEffi(tipo, f), almacen.guardarVentas);
      r[CUENTA_DE[tipo]] += x.filas;
      r.ilegibles += x.ilegibles;
    }
  }
  for (const [a, b] of tramos) {
    // Este servicio es al revés: ignora desde/hasta y filtra con fecha_desde/fecha_hasta.
    const { desde, hasta } = rango(a, b);
    const x = await leerTodo(api, 'trazabilidad_dinero', { fecha_desde: desde, fecha_hasta: hasta }, movimientoDeEffi, almacen.guardarMovimientos);
    r.movimientos += x.filas;
    r.ilegibles += x.ilegibles;
  }
  return r;
}
