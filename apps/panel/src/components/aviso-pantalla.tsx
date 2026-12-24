import type { ReactNode } from "react";

// Lo que se ve cuando una pantalla no existe o falla.
export function AvisoPantalla({ titulo, children, acciones }: { titulo: string; children: ReactNode; acciones: ReactNode }) {
  return (
    <div className="mx-auto max-w-md px-4 pt-24 text-center">
      <h1 className="font-display text-2xl font-semibold tracking-tight">{titulo}</h1>
      <p className="mt-2 text-sm text-muted">{children}</p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-4 text-sm">{acciones}</div>
    </div>
  );
}

export const BOTON_AVISO = "btn-primary inline-flex min-h-10 items-center rounded-xl px-4 font-semibold";
