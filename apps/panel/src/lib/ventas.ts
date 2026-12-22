// Ventas de Effi como las devuelve la base (rpc dpq_panel_ventas).
import { GRUPOS } from "./marcas";

export type DatosVentas = {
  desde: string; hasta: string; por_pagina: number; anuladas: number; actualizado_en: string | null;
  total: { ventas: number; valor: number; unidades: number };
  anterior: { desde: string; hasta: string; ventas: number; valor: number };
  marcas: { marca: string; ventas: number; unidades: number; valor: number }[];
  dias: { dia: string; marca: string; valor: number }[];
  productos: { articulo: number; producto: string; referencia: string | null; marca: string; stock: number | null; unidades: number; valor: number }[];
  por_despachar: { ordenes: number; valor: number; mas_vieja: string | null };
  filas: { id: number; sucursal: number; fecha: string; estado: string | null; canal: string | null; total: number; valor: number; unidades: number; marcas: string[] | null }[];
};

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
