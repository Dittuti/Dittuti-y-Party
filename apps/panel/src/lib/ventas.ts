// Ventas de Effi como las devuelve la base (rpc dpq_panel_ventas).
import { GRUPOS, infoMarca } from "./marcas";

export type DatosVentas = {
  /** Primer día con ventas guardadas. null si no hay ninguna. */
  primera: string | null;
  /** Cuántas ventas quedan en la lista después de buscar. */
  encontradas: number;
  desde: string; hasta: string; por_pagina: number; anuladas: number; actualizado_en: string | null;
  total: { ventas: number; valor: number; unidades: number };
  anterior: { desde: string; hasta: string; ventas: number; valor: number };
  marcas: { marca: string; ventas: number; unidades: number; valor: number }[];
  dias: { dia: string; marca: string; valor: number }[];
  productos: { articulo: number; producto: string; referencia: string | null; marca: string; stock: number | null; unidades: number; valor: number }[];
  por_despachar: { ordenes: number; valor: number; mas_vieja: string | null };
  filas: { id: number; sucursal: number; fecha: string; estado: string | null; canal: string | null; total: number; valor: number; unidades: number; marcas: string[] | null }[];
};

export type DetalleVenta = {
  id: number; sucursal: number; fecha: string; estado: string | null; vigente: boolean; canal: string | null; total: number;
  orden: { id: number; fecha: string } | null;
  lineas: { linea: number; producto: string; referencia: string | null; marca: string; unidades: number; valor: number }[];
};

export type FilaDescarga = {
  id: number; fecha: string; estado: string | null; canal: string | null; producto: string | null; referencia: string | null;
  marca: string; unidades: number; valor: number;
};

/** Sucursal y número: el mismo número de remisión puede repetirse en otra sucursal de Effi. */
export const enlaceVenta = (f: { sucursal: number; id: number }, marca: string | null) => `/ventas/${f.sucursal}-${f.id}${marca ? `?marca=${marca}` : ""}`;

/** CSV para Excel en español: punto y coma, coma decimal y BOM para las tildes. */
export function csvVentas(filas: FilaDescarga[]) {
  // Un texto que empieza por = + - @ Excel lo ejecuta como fórmula: se le antepone un apóstrofo.
  const texto = (v: string | null) => `"${(v ?? "").replace(/^(?=[=+\-@\t\r])/, "'").replaceAll('"', '""')}"`;
  const num = (v: number) => String(Number(v)).replace(".", ",");
  const cabecera = ["Remisión", "Fecha", "Estado", "Canal", "Producto", "Referencia", "Marca", "Unidades", "Valor"].join(";");
  const cuerpo = filas.map((f) => [f.id, f.fecha, texto(f.estado), texto(f.canal ?? "Directo en Effi"), texto(f.producto), texto(f.referencia),
    texto(infoMarca(f.marca).nombre), num(f.unidades), num(f.valor)].join(";"));
  return `\uFEFF${[cabecera, ...cuerpo].join("\r\n")}\r\n`;
}

/** Cambio frente al período anterior. null si antes no hubo ventas: no hay contra qué comparar. */
export const cambio = (ahora: number, antes: number) => (antes > 0 ? (ahora - antes) / antes : null);

/** Una fila por día del rango, también los días sin ventas, con el valor de cada grupo que aparece. */
export function serieDiaria(d: Pick<DatosVentas, "desde" | "hasta" | "dias">) {
  const grupos = GRUPOS.map((g) => g.id).filter((id) => d.dias.some((x) => x.marca === id));
  const filas = new Map<string, Record<string, number | string>>();
  for (let t = Date.parse(`${d.desde}T12:00:00Z`); t <= Date.parse(`${d.hasta}T12:00:00Z`); t += 86_400_000) {
    const fecha = new Date(t).toISOString().slice(0, 10);
    filas.set(fecha, { fecha, ...Object.fromEntries(grupos.map((g) => [g, 0])) });
  }
  for (const x of d.dias) {
    const f = filas.get(x.dia);
    if (f) f[x.marca] = Number(f[x.marca] ?? 0) + Number(x.valor);
  }
  return { grupos, filas: [...filas.values()] };
}
