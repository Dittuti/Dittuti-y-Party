import { CircleAlert, CircleCheck, CircleDashed } from "lucide-react";
import { redirect } from "next/navigation";
import { createClient, getUsuario } from "@/lib/supabase/server";
import { haceCuanto } from "@/lib/formato";
import { primeraRuta } from "@/lib/modulos";
import { revisarTienda, type Revision, type Tienda } from "@/lib/conexiones";
import { ConectarEffi } from "@/components/conectar-effi";
import { Marca } from "@/components/marca";
import { Vacio } from "@/components/ui";

const ICONO = {
  bien: { I: CircleCheck, color: "text-green", texto: "Listo" },
  falta: { I: CircleAlert, color: "text-red", texto: "Falta" },
  espera: { I: CircleDashed, color: "text-muted", texto: "En espera" },
} satisfies Record<Revision["estado"], unknown>;

// 🔌 Conexiones (solo el dueño): qué le falta a cada tienda para vender y si la sincronización va bien.
export default async function ConexionesPage() {
  const u = await getUsuario();
  if (!u) redirect("/login");
  if (u.rol !== "owner") redirect(primeraRuta(u));
  const supabase = await createClient();
  const [{ data, error }, { data: effi, error: errorEffi }] = await Promise.all([supabase.rpc("dpq_panel_tiendas"), supabase.rpc("dpq_estado_effi")]);
  const tiendas = (data ?? []) as Tienda[];
  return (
    <>
      <div className="mb-6 pt-8">
        <h1 className="font-display text-3xl font-semibold tracking-tight">Conexiones</h1>
        <p className="mt-1.5 max-w-2xl text-sm text-muted">Shopify y Effi en cada tienda: qué está listo, qué falta y cómo va la sincronización.</p>
      </div>
      <Effi e={effi as EstadoEffi | null} error={errorEffi?.message} />
      {error ? <p role="alert" className="text-sm text-red">No se pudieron cargar las conexiones: {error.message}</p> : !tiendas.length ? (
        <div className="card p-5"><Vacio>Todavía no hay tiendas. Se crean con supabase/scripts/configurar-tiendas.sql; el orden completo está en docs/produccion.md.</Vacio></div>
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {tiendas.map((t) => {
            const lista = revisarTienda(t);
            const falta = lista.filter((r) => r.estado === "falta").length;
            return (
              <section key={t.marca} className="card p-4 sm:p-5">
                <header className="flex flex-wrap items-baseline justify-between gap-2">
                  <div><h2 className="font-semibold"><Marca id={t.marca} /></h2><p className="mt-0.5 break-all text-xs text-muted">{t.shop}</p></div>
                  <p className={`text-sm font-semibold ${falta ? "text-red" : t.activa ? "text-green" : "text-amber"}`}>
                    {falta ? `${falta} por resolver` : t.activa ? "Funcionando" : "Lista para activar"}
                  </p>
                </header>
                <ul className="mt-3 divide-y divide-line">
                  {lista.map((r) => {
                    const { I, color, texto } = ICONO[r.estado];
                    return (
                      <li key={r.titulo} className="flex gap-3 py-2.5">
                        <I size={18} className={`mt-0.5 shrink-0 ${color}`} aria-label={texto} />
                        <div className="min-w-0"><p className="text-sm font-medium">{r.titulo}</p><p className="break-words text-xs text-muted">{r.detalle}</p></div>
                      </li>
                    );
                  })}
                </ul>
                {t.ultimo_sync_en && <p className="mt-2 text-xs text-muted">Última sincronización {haceCuanto(t.ultimo_sync_en)}.</p>}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}

type EstadoEffi = { conectada: boolean; guardada_en: string | null; ventas_ok: string | null; ventas_error: string | null };

// Una sola cuenta de Effi para las dos marcas.
function Effi({ e, error }: { e: EstadoEffi | null; error?: string }) {
  return (
    <section className="card mb-3 p-4 sm:p-5">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <div><h2 className="font-semibold">Effi</h2><p className="mt-0.5 text-xs text-muted">Una cuenta para Dittuti y Party Queen</p></div>
        {e && <p className={`text-sm font-semibold ${!e.conectada || e.ventas_error ? "text-red" : "text-green"}`}>{!e.conectada ? "Sin conectar" : e.ventas_error ? "Con problemas" : "Conectada"}</p>}
      </header>
      {e?.conectada && (
        <p className="mt-3 text-sm text-muted">
          Llave guardada {haceCuanto(e.guardada_en)}. {e.ventas_ok ? `Ventas al día ${haceCuanto(e.ventas_ok)}.` : "Las ventas todavía no han llegado."}
        </p>
      )}
      {e?.ventas_error && <p className="mt-2 break-words text-sm text-red">La última lectura falló: {e.ventas_error}</p>}
      {e ? <ConectarEffi conectada={e.conectada} /> : <p role="alert" className="mt-3 text-sm text-red">No se pudo leer el estado de Effi{error ? `: ${error}` : "."}</p>}
    </section>
  );
}
