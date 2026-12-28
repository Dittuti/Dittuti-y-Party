"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { Search, X } from "lucide-react";
import type { Rango } from "@/lib/filtros";
import { MARCAS } from "@/lib/marcas";
import { SelectorFechas } from "./selector-fechas";

// Fechas, marca y búsqueda de Pedidos y Ventas. Todo queda en la dirección: se puede compartir o volver atrás.
// Cambiar cualquier filtro vuelve a la primera página.
export function FiltrosPedidos({ rangos, hoy, desde, hasta, marca, buscar, ayuda = "Pedido, orden o guía", minimo, canal }: {
  rangos: Rango[]; hoy: string; desde: string; hasta: string; marca: string | null; buscar?: string; ayuda?: string; minimo?: string;
  /** Solo donde se puede separar el canal digital. null es todo el negocio. */
  canal?: "digital" | null;
}) {
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const [pendiente, start] = useTransition();
  const [texto, setTexto] = useState(buscar ?? "");

  const ir = (cambios: Record<string, string | null>) => {
    const p = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries({ ...cambios, p: null })) (v ? p.set(k, v) : p.delete(k));
    start(() => router.push(`${path}?${p.toString()}`, { scroll: false }));
  };
  const opcion = (id: string | null, nombre: string, color?: string, param = "marca", actual: string | null | undefined = marca) => {
    const on = actual === id;
    return (
      <button key={nombre} type="button" role="radio" aria-checked={on} onClick={() => !on && ir({ [param]: id })}
        className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs transition-colors ${on ? "border-blue/50 bg-blue/15 text-text" : "border-line text-muted hover:text-text"}`}>
        {color && <span className="size-2 rounded-full" style={{ background: color }} aria-hidden />}
        {nombre}
      </button>
    );
  };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <SelectorFechas desde={desde} hasta={hasta} rangos={rangos} hoy={hoy} minimo={minimo} onAplicar={(d, h) => ir({ d, h })} />
      {/* En pantallas grandes la marca se elige en el menú, que siempre está a la vista. */}
      <div className="flex flex-wrap items-center gap-1.5 lg:hidden" role="radiogroup" aria-label="Marca">
        {opcion(null, "Las dos")}
        {MARCAS.map((m) => opcion(m.id, m.nombre, m.color))}
      </div>
      {canal !== undefined && (
        <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Canal de venta">
          {opcion(null, "Todo el negocio", undefined, "canal", canal)}
          {opcion("digital", "Canal digital", undefined, "canal", canal)}
        </div>
      )}
      {buscar != null && <form role="search" onSubmit={(e) => { e.preventDefault(); ir({ q: texto.trim() || null }); }} className="relative w-full sm:ml-auto sm:w-72">
        <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
        <input value={texto} onChange={(e) => setTexto(e.target.value)} aria-label={`Buscar por ${ayuda.toLowerCase()}`} placeholder={ayuda}
          className="h-10 w-full rounded-full border border-line bg-velo/[0.03] pl-9 pr-10 text-sm placeholder:text-muted" />
        {texto && (
          <button type="button" aria-label="Borrar búsqueda" onClick={() => { setTexto(""); if (buscar) ir({ q: null }); }}
            className="absolute right-1 top-1 grid size-8 place-items-center rounded-full text-muted hover:text-text"><X size={14} /></button>
        )}
      </form>}
      <span role="status" className={pendiente ? "text-xs text-blue-2" : "sr-only"}>{pendiente ? "Actualizando…" : ""}</span>
    </div>
  );
}
