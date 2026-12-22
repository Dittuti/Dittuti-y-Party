"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

// El dueño pega aquí la API key de Effi. La función `configuracion` la prueba y la guarda cifrada; el panel nunca la vuelve a mostrar.
export function ConectarEffi({ conectada }: { conectada: boolean }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(!conectada);
  const [llave, setLlave] = useState("");
  const [probando, setProbando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setError(null); setOk(null); setProbando(true);
    const { data, error: err } = await createClient().functions.invoke("configuracion", { body: { llave: llave.trim() } });
    setProbando(false);
    if (err) {
      const detalle = err.context instanceof Response ? await err.context.json().catch(() => null) : null;
      setError(detalle?.mensaje ?? "No se pudo conectar. Revisa tu internet e intenta de nuevo.");
      return;
    }
    setLlave(""); setAbierto(false); setOk(data?.mensaje ?? "Effi quedó conectado.");
    router.refresh();
  }

  return (
    <div className="mt-4 border-t border-line pt-4">
      {abierto ? (
        <form onSubmit={guardar} noValidate>
          <label htmlFor="effi-llave" className="text-sm font-medium">API key de Effi</label>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <input id="effi-llave" type="password" autoComplete="off" spellCheck={false} value={llave} aria-invalid={!!error} aria-describedby={error ? "effi-error" : "effi-ayuda"}
              onChange={(e) => { setLlave(e.target.value); setError(null); }}
              className="h-10 min-w-0 flex-1 basis-64 rounded-xl border border-line-strong bg-panel px-3 text-sm aria-invalid:border-red" />
            <button disabled={probando || llave.trim().length < 20} className="btn-primary h-10 rounded-xl px-4 text-sm font-semibold disabled:opacity-50">{probando ? "Probando…" : "Probar y guardar"}</button>
            {conectada && <button type="button" onClick={() => { setAbierto(false); setLlave(""); setError(null); }} className="h-10 rounded-xl px-3 text-sm text-muted hover:text-text">Cancelar</button>}
          </div>
          {error ? <p id="effi-error" role="alert" className="mt-2 text-sm text-red">{error}</p>
            : <p id="effi-ayuda" className="mt-2 max-w-xl text-xs text-muted">En Effi: Administración, Usuarios, el usuario de la integración, Ver más detalles. Vence a los 360 días.</p>}
        </form>
      ) : (
        <button type="button" onClick={() => { setAbierto(true); setOk(null); }} className="h-10 rounded-xl border border-line-strong px-4 text-sm font-semibold transition-colors hover:bg-velo/[0.04]">Cambiar la llave</button>
      )}
      <p role="status" className="mt-2 text-sm text-green empty:hidden">{ok}</p>
    </div>
  );
}
