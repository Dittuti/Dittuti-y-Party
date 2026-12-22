"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { MARCAS, esMarca, filtraPorMarca } from "@/lib/marcas";

// Dittuti, Party Queen o las dos. Va en la dirección, así el menú y los filtros la conservan.
export function SelectorMarca() {
  const path = usePathname();
  const sp = useSearchParams();
  const actual = sp.get("marca");
  const marca = esMarca(actual) ? actual : null;
  const href = (id: string | null) => {
    const p = new URLSearchParams(sp.toString());
    p.delete("p");
    if (id) p.set("marca", id); else p.delete("marca");
    const q = p.toString();
    return q ? `${path}?${q}` : path;
  };
  const clase = (on: boolean) => `grid h-11 place-items-center rounded-lg border px-2 transition-colors ${on ? "border-text bg-panel" : "border-transparent hover:bg-velo/[0.06]"}`;
  return (
    <div className="px-3 pb-4">
      <nav aria-label="Marca" className="grid grid-cols-[auto_1fr_1fr] gap-1 rounded-xl bg-panel-2 p-1">
        <Link href={href(null)} scroll={false} aria-current={marca === null ? "true" : undefined} className={`${clase(marca === null)} text-xs font-medium`}>Las dos</Link>
        {MARCAS.map((m) => (
          <Link key={m.id} href={href(m.id)} scroll={false} aria-current={marca === m.id ? "true" : undefined} className={clase(marca === m.id)}>
            {/* eslint-disable-next-line @next/next/no-img-element -- SVG propio, sin nada que optimizar */}
            <img src={`/marcas/${m.id}-logo.svg`} alt={m.nombre} className={m.id === "dituti" ? "h-7" : "w-full max-w-16"} />
          </Link>
        ))}
      </nav>
      {marca && !filtraPorMarca(path) && <p className="px-1 pt-2 text-xs text-muted">Los datos de esta pantalla son de las dos marcas.</p>}
    </div>
  );
}
