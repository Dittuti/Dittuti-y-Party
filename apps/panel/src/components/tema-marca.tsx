"use client";

import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { esMarca } from "@/lib/marcas";

// Viste el panel con los colores de la marca elegida en la dirección (?marca=). Sin marca queda el tema neutro.
export function TemaMarca({ children }: { children: ReactNode }) {
  const marca = useSearchParams().get("marca");
  return <div data-marca={esMarca(marca) ? marca : undefined} className="min-h-dvh bg-bg text-text lg:flex">{children}</div>;
}
