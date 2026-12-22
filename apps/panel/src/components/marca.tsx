import { infoMarca } from "@/lib/marcas";

// Nombre de la tienda con su punto de color.
export function Marca({ id, className = "" }: { id: string; className?: string }) {
  const m = infoMarca(id);
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap ${className}`}>
      <span className="size-2 shrink-0 rounded-full" style={{ background: m.color }} aria-hidden />
      {m.nombre}
    </span>
  );
}
