import { ExternalLink } from "lucide-react";
import { createClient, exigirModulo } from "@/lib/supabase/server";
import type { Tienda } from "@/lib/conexiones";
import { Marca } from "@/components/marca";
import { LucidbotEnlace } from "@/components/lucidbot-enlace";
import { Vacio } from "@/components/ui";

// 💬 LucidBot: el acceso al chatbot de cada tienda. Hoy es un enlace; cuando el cliente entregue su cuenta y la documentación
// de la API se decide qué datos se traen al panel.
export default async function LucidbotPage() {
  const u = await exigirModulo("pedidos");
  const { data, error } = await (await createClient()).rpc("dpq_panel_tiendas");
  const tiendas = (data ?? []) as Tienda[];
  const dueno = u.rol === "owner";
  return (
    <>
      <div className="mb-6 pt-8">
        <h1 className="font-display text-3xl font-semibold tracking-tight">LucidBot</h1>
        <p className="mt-1.5 max-w-2xl text-sm text-muted">El chatbot que atiende a los clientes de cada tienda. Desde aquí se entra a sus conversaciones.</p>
      </div>
      {error ? <p role="alert" className="text-sm text-red">No se pudo cargar LucidBot: {error.message}</p> : !tiendas.length ? (
        <div className="card p-5"><Vacio>Todavía no hay tiendas configuradas.{dueno ? " Se crean con el paso «Configurar tiendas» de docs/produccion.md." : ""}</Vacio></div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {tiendas.map((t) => (
            <section key={t.marca} className="card p-4 sm:p-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-semibold"><Marca id={t.marca} /></h2>
                <span className={`text-xs ${t.lucidbot_url ? "text-green" : "text-amber"}`}>{t.lucidbot_url ? "Enlace listo" : "Sin conectar"}</span>
              </div>
              {t.lucidbot_url ? (
                <a href={t.lucidbot_url} target="_blank" rel="noreferrer"
                  className="btn-primary mt-4 inline-flex min-h-10 items-center gap-2 rounded-xl px-4 text-sm font-semibold text-sobre-accion">
                  Abrir conversaciones <ExternalLink size={15} aria-hidden />
                </a>
              ) : (
                <p className="mt-3 text-sm text-muted">{dueno ? "Pega la dirección con la que entras a LucidBot para esta tienda." : "Falta que el dueño del panel agregue el enlace."}</p>
              )}
              {dueno && <LucidbotEnlace marca={t.marca} url={t.lucidbot_url} />}
            </section>
          ))}
        </div>
      )}
    </>
  );
}
