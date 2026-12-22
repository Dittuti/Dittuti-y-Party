import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient, exigirModulo } from "@/lib/supabase/server";
import { CUENTA_POR_DEFECTO } from "@/lib/filtros";
import { dinero, entero, fechaHora } from "@/lib/formato";
import { esMarca } from "@/lib/marcas";
import { enlaceShopify, infoSituacion, type DetallePedido } from "@/lib/pedidos";
import type { Tienda } from "@/lib/conexiones";
import { Marca } from "@/components/marca";
import { Panel, TablaScroll, Vacio } from "@/components/ui";

const $ = (v: unknown) => dinero(v, CUENTA_POR_DEFECTO);

// Un pedido: en qué va, sus productos y el recorrido de la guía. Los datos del comprador no se guardan aquí: están en Shopify.
export default async function PedidoPage({ params, searchParams }: PageProps<"/pedidos/[llave]">) {
  await exigirModulo("pedidos");
  const { llave } = await params;
  const { marca } = await searchParams;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(llave)) notFound();
  const supabase = await createClient();
  const [{ data, error }, { data: tiendas }] = await Promise.all([supabase.rpc("dpq_panel_pedido", { p_clave: llave }), supabase.rpc("dpq_panel_tiendas")]);
  const p = data as DetallePedido | null;
  if (!error && !p) notFound();
  const volver = <Link href={esMarca(marca) ? `/pedidos?marca=${marca}` : "/pedidos"} className="text-sm text-muted underline-offset-4 hover:text-text hover:underline">Volver a pedidos</Link>;
  if (error || !p) {
    return (
      <div className="pt-8">
        {volver}
        <div role="alert" className="card mt-4 p-5 text-sm"><p className="font-semibold text-red">No se pudo cargar el pedido.</p><p className="mt-1 text-muted">{error?.message}</p></div>
      </div>
    );
  }
  const s = infoSituacion(p.situacion);
  const shopify = enlaceShopify(((tiendas ?? []) as Tienda[]).find((t) => t.marca === p.marca)?.shop, p.shopify_id);

  return (
    <>
      <div className="mb-6 pt-8">
        {volver}
        <div className="mt-2 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-3xl font-semibold tracking-tight">Pedido {p.pedido ?? "sin número"}</h1>
            <p className="mt-1.5 flex flex-wrap gap-x-3 text-sm text-muted"><Marca id={p.marca} /><span>{fechaHora(p.creado_en)}</span></p>
          </div>
          {shopify && <a href={shopify} target="_blank" rel="noreferrer" className="inline-flex min-h-10 items-center rounded-xl border border-line-strong bg-panel px-4 text-sm font-semibold transition-colors hover:bg-velo/[0.04]">Ver en Shopify</a>}
        </div>
      </div>
      {p.error && (
        <div role="alert" className="mb-3 rounded-2xl border border-red/40 bg-red/[0.06] p-4 text-sm">
          <p className="font-semibold text-red">Este pedido necesita revisión</p>
          <p className="mt-1">{p.error}{p.intentos > 1 ? ` (${p.intentos} intentos)` : ""}</p>
        </div>
      )}
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Panel titulo="Estado">
          <dl className="divide-y divide-line text-sm">
            <Dato t="Situación"><span className="inline-flex items-center gap-1.5 font-medium"><span className="size-2 rounded-full" style={{ background: s.color }} aria-hidden />{s.label}</span></Dato>
            <Dato t="Pago">{p.origen === "contraentrega" ? "Contraentrega" : "Pago en línea"}</Dato>
            <Dato t="Total">{$(p.total)}</Dato>
            <Dato t="Orden en Effi">{p.orden}</Dato>
            <Dato t="Remisión">{p.remision}</Dato>
            <Dato t="Guía">{p.guia}</Dato>
            <Dato t="Transportadora">{p.transportadora}</Dato>
            <Dato t="Ciudad">{p.ciudad}</Dato>
          </dl>
        </Panel>
        <div className="grid gap-3">
          <Panel titulo="Productos" detalle="Como quedaron en la orden de Effi">
            {p.lineas.length ? (
              <TablaScroll>
                <thead><tr><th>Producto</th><th className="!text-right">Unidades</th><th className="!text-right">Valor</th></tr></thead>
                <tbody>
                  {p.lineas.map((l, i) => (
                    <tr key={i}>
                      <td className="!whitespace-normal">{l.producto}{l.referencia && <span className="block text-xs text-muted">{l.referencia}</span>}</td>
                      <td className="num text-right">{entero(l.cantidad)}</td>
                      <td className="num text-right font-semibold">{$(l.valor)}</td>
                    </tr>
                  ))}
                </tbody>
              </TablaScroll>
            ) : <Vacio>{p.orden ? "Effi todavía no ha enviado los productos de esta orden." : "El pedido aún no tiene orden en Effi."}</Vacio>}
          </Panel>
          {p.guia && (
            <Panel titulo="Recorrido de la guía">
              {p.historial.length ? (
                <ol className="space-y-2.5 text-sm">
                  {p.historial.map((h, i) => <li key={i} className="flex flex-wrap gap-x-4"><span className="num w-36 shrink-0 text-muted">{fechaHora(h.fecha)}</span><span>{h.estado ?? "—"}</span></li>)}
                </ol>
              ) : <Vacio>La guía todavía no tiene cambios de estado.</Vacio>}
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}

function Dato({ t, children }: { t: string; children: ReactNode }) {
  return <div className="flex justify-between gap-4 py-2 first:pt-0 last:pb-0"><dt className="text-muted">{t}</dt><dd className="num text-right">{children ?? "—"}</dd></div>;
}
