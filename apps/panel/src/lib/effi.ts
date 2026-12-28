// Datos, órdenes y dinero de Effi como los devuelve la base (rpc dpq_panel_datos, dpq_panel_ordenes, dpq_panel_dinero).
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

/** Qué fuentes tienen datos. Las pantallas de guías solo se muestran cuando hay guías. */
export type Fuentes = { guias: boolean; wallet: boolean; tienda: boolean };
// Si la consulta falla se muestra todo: es mejor una pantalla vacía que esconder una con datos.
export const getFuentes = cache(async (): Promise<Fuentes> => {
  const { data } = await (await createClient()).rpc("dpq_panel_fuentes");
  return (data as Fuentes | null) ?? { guias: true, wallet: true, tienda: true };
});

type Grupo = { nombre: string; ventas: number; valor: number };
export type DatosEffi = {
  desde: string; hasta: string; primera: string | null; actualizado_en: string | null;
  total: { ventas: number; valor: number; unidades: number };
  anterior: { desde: string; hasta: string; valor: number };
  tipos: Partial<Record<"remision" | "factura", { ventas: number; valor: number }>>;
  dias: { dia: string; marca: string; valor: number }[];
  meses: { mes: string; ventas: number; valor: number }[];
  ciudades: Grupo[]; otras_ciudades: number; vendedores: Grupo[];
  /** Quienes venden por WhatsApp: sus ventas cuentan como canal digital. */
  vendedores_digitales?: string[];
};

export type SituacionOrden = "por_despachar" | "despachada" | "anulada";
export type FilaOrden = {
  id: number; sucursal: number; fecha: string; canal: string | null; ciudad: string | null; vendedor: string | null; total: number; valor: number;
  unidades: number; productos: string | null; marcas: string[]; situacion: SituacionOrden; remision_id: number | null; remision_sucursal: number | null;
};
export type DatosOrdenes = {
  por_pagina: number; total: number; actualizado_en: string | null; filas: FilaOrden[];
  situaciones: Partial<Record<SituacionOrden, { ordenes: number; valor: number }>>;
};

export type DatosDinero = {
  desde: string; hasta: string; primera: string | null; actualizado_en: string | null; entro: number; salio: number; movimientos: number;
  por_cobrar: { ventas: number; valor: number };
  lugares: { lugar: string; movimientos: number; entro: number; salio: number }[];
  dias: { fecha: string; entro: number; salio: number }[];
  filas: { id: number; fecha: string; tipo: string | null; medio: string | null; lugar: string; entra: boolean; valor: number }[];
};
