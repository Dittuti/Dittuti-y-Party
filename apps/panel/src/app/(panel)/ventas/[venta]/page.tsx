import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient, exigirModulo } from "@/lib/supabase/server";
import { CUENTA_POR_DEFECTO } from "@/lib/filtros";
import { dinero, entero } from "@/lib/formato";
import { esMarca } from "@/lib/marcas";
import type { DetalleVenta } from "@/lib/ventas";
import { Marca } from "@/components/marca";
import { Panel, TablaScroll, Vacio } from "@/components/ui";

const $ = (v: unknown) => dinero(v, CUENTA_POR_DEFECTO);
// Con año: hay ventas de más de doce meses.
const fecha = (iso: string) => new Intl.DateTimeFormat("es-CO", { timeZone: "America/Bogota", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

// Una venta: qué llevaba y de qué orden salió. Los datos del comprador no se guardan aquí: están en Effi.
export default async function VentaPage({ params, searchParams }: PageProps<"/ventas/[venta]">) {
  await exigirModulo("pedidos");
  const { venta } = await params;
  const { marca } = await searchParams;
  const m = /^(\d{1,6})-(\d{1,15})$/.exec(venta);
  if (!m) notFound();
  const { data, error } = await (await createClient()).rpc("dpq_panel_venta", { p_sucursal: Number(m[1]), p_id: Number(m[2]) });
  const v = data as DetalleVenta | null;
  if (!error && !v) notFound();
  const volver = <Link href={esMarca(marca) ? `/ventas?marca=${marca}` : "/ventas"} className="text-sm text-muted underline-offset-4 hover:text-text hover:underline">Volver a ventas</Link>;
  if (error || !v) {
    return (
      <div className="pt-8">
        {volver}
        <div role="alert" className="card mt-4 p-5 text-sm"><p className="font-semibold text-red">No se pudo cargar la venta.</p><p className="mt-1 text-muted">{error?.message}</p></div>
      </div>
    );
  }
  const unidades = v.lineas.reduce((a, l) => a + Number(l.unidades), 0);
  return (
    <>
      <div className="mb-6 pt-8">
        {volver}
        <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight">Remisión {v.id}</h1>
        <p className="mt-1.5 text-sm text-muted">{[fecha(v.fecha), v.canal ?? "Directo en Effi", v.estado].filter(Boolean).join(" · ")}</p>
        {!v.vigente && <p className="mt-2 text-sm font-semibold text-red">Anulada en Effi: no suma en las ventas.</p>}
      </div>
      <div className="grid items-start gap-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel titulo="Productos" detalle="El valor de cada uno ya trae los descuentos e impuestos de la venta">
          {v.lineas.length ? <Lineas filas={v.lineas} /> : <Vacio>Effi no envió productos para esta venta.</Vacio>}
        </Panel>
        <Panel titulo="Total">
          <p className="num text-3xl font-semibold leading-tight">{$(v.total)}</p>
          <p className="mt-1 text-sm text-muted">{entero(unidades)} {unidades === 1 ? "unidad" : "unidades"}</p>
          <p className="mt-4 border-t border-line pt-3 text-sm">{v.orden ? <>Salió de la orden <span className="num font-semibold">{v.orden.id}</span>, del {fecha(v.orden.fecha)}.</> : "Se hizo directo como remisión, sin orden previa guardada."}</p>
        </Panel>
      </div>
    </>
  );
}

function Lineas({ filas }: { filas: DetalleVenta["lineas"] }) {
  return (
    <>
      <ul className="divide-y divide-line md:hidden">
        {filas.map((l) => (
          <li key={l.linea} className="py-3 text-sm first:pt-0 last:pb-0">
            <div className="flex items-start justify-between gap-3"><span className="font-medium">{l.producto}</span><span className="num shrink-0 font-semibold">{$(l.valor)}</span></div>
            <div className="mt-1 flex items-center justify-between gap-3 text-xs text-muted"><Marca id={l.marca} /><span className="num">{entero(l.unidades)} und</span></div>
          </li>
        ))}
      </ul>
      <div className="hidden md:block">
        <TablaScroll>
          <thead><tr><th>Producto</th><th>Marca</th><th className="!text-right">Unidades</th><th className="!text-right">Valor</th></tr></thead>
          <tbody>
            {filas.map((l) => (
              <tr key={l.linea}>
                <td><span className="block max-w-md truncate" title={l.producto}>{l.producto}</span>{l.referencia && <span className="block text-xs text-muted">{l.referencia}</span>}</td>
                <td><Marca id={l.marca} /></td>
                <td className="num text-right">{entero(l.unidades)}</td>
                <td className="num text-right font-semibold">{$(l.valor)}</td>
              </tr>
            ))}
          </tbody>
        </TablaScroll>
      </div>
    </>
  );
}
