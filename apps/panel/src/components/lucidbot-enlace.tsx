"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

// El dueño guarda la dirección con la que se entra al LucidBot de una tienda. Vacío = desconectar.
export function LucidbotEnlace({ marca, url }: { marca: string; url: string | null }) {
  const router = useRouter();
  const [valor, setValor] = useState(url ?? "");
  const [estado, setEstado] = useState<"listo" | "guardando" | "guardado">("listo");
  const [error, setError] = useState<string | null>(null);
  const limpio = valor.trim();

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    if (limpio && !/^https:\/\/[^\s]+\.[^\s]+$/.test(limpio)) { setError("Pega la dirección completa, empezando por https://"); return; }
    setError(null); setEstado("guardando");
    const { error: err } = await createClient().rpc("dpq_lucidbot_guardar", { p_marca: marca, p_url: limpio });
    if (err) { setEstado("listo"); setError(err.message); return; }
    setEstado("guardado");
    router.refresh();
  }

  const id = `lucidbot-${marca}`;
  return (
    <form onSubmit={guardar} noValidate className="mt-4 border-t border-line pt-4">
      <label htmlFor={id} className="text-xs text-muted">Dirección de acceso a LucidBot</label>
      <div className="mt-1.5 flex flex-wrap gap-2">
        <input id={id} type="url" inputMode="url" value={valor} placeholder="https://" aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => { setValor(e.target.value); setEstado("listo"); setError(null); }}
          className="h-10 min-w-0 flex-1 basis-56 rounded-xl border border-line bg-velo/[0.03] px-3 text-sm aria-invalid:border-red" />
        <button disabled={estado === "guardando" || limpio === (url ?? "")}
          className="h-10 rounded-xl border border-blue/50 bg-blue/15 px-4 text-sm font-semibold transition-colors hover:bg-blue/25 disabled:opacity-50">
          {estado === "guardando" ? "Guardando…" : "Guardar"}
        </button>
      </div>
      {error && <p id={`${id}-error`} role="alert" className="mt-1.5 text-xs text-red">{error}</p>}
      <p role="status" className="mt-1.5 text-xs text-green">{estado === "guardado" ? "Guardado" : ""}</p>
    </form>
  );
}
