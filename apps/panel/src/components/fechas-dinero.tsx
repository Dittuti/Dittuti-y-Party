"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Rango } from "@/lib/filtros";
import { SelectorFechas } from "./selector-fechas";

// Solo fechas: un pago no se puede repartir por marca.
export function FechasDinero({ rangos, hoy, desde, hasta, minimo }: { rangos: Rango[]; hoy: string; desde: string; hasta: string; minimo?: string }) {
  const router = useRouter(), path = usePathname(), sp = useSearchParams();
  return <SelectorFechas desde={desde} hasta={hasta} rangos={rangos} hoy={hoy} minimo={minimo} onAplicar={(d, h) => {
    const p = new URLSearchParams(sp.toString());
    p.set("d", d); p.set("h", h);
    router.push(`${path}?${p}`, { scroll: false });
  }} />;
}
