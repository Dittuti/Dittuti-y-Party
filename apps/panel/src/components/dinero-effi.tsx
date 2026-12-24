import { createClient } from "@/lib/supabase/server";
import { CUENTA_POR_DEFECTO, hoyBogota, leerFiltros, rangosRapidos, sumarDias } from "@/lib/filtros";
import { diaCorto, dinero, entero, haceCuanto } from "@/lib/formato";
import type { DatosDinero } from "@/lib/effi";
import { FechasDinero } from "./fechas-dinero";
import { Kpi, Panel, TablaScroll, Vacio } from "./ui";
import { ErrorCarga } from "./error-carga";

const $ = (v: unknown) => dinero(v, CUENTA_POR_DEFECTO);
const frase = (t: string | null) => (t ? t.charAt(0).toUpperCase() + t.slice(1).toLowerCase() : "Movimiento");

// Dinero cuando no hay wallet de guías: lo registrado en las cajas y bancos de Effi.
export async function DineroDeEffi({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const hoy = hoyBogota();
  const { desde, hasta } = leerFiltros({ ...sp, d: sp.d ?? sumarDias(hoy, -29), h: sp.h ?? hoy });
  const { data, error } = await (await createClient()).rpc("dpq_panel_dinero", { p_desde: desde, p_hasta: hasta });
  const d = data as DatosDinero | null;
  const primera = d?.primera ?? undefined;

  return (
    <>
      <div className="mb-6 space-y-4 pt-8">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">Dinero</h1>
          <p className="mt-1.5 text-sm text-muted">Pagos registrados en las cajas y bancos de Effi, de las dos marcas juntas{d?.actualizado_en ? `. Actualizado ${haceCuanto(d.actualizado_en)}` : ""}.</p>
        </div>
        <FechasDinero rangos={rangosRapidos(hoy, primera)} minimo={primera} hoy={hoy} desde={desde} hasta={hasta} />
      </div>
      {error || !d ? <ErrorCarga que="los movimientos" mensaje={error?.message} /> : (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <Kpi etiqueta="Entró" valor={$(d.entro)} nota={`${entero(d.movimientos)} movimientos en total`} />
            <Kpi etiqueta="Salió o se reversó" valor={$(d.salio)} nota="Casi no se registran gastos en Effi: esto no es la utilidad" />
            <Kpi etiqueta="Por cobrar" valor={$(d.por_cobrar.valor)} nota={`${entero(d.por_cobrar.ventas)} ventas de los últimos 90 días`} />
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            <Panel titulo="Por banco y caja">
              {d.lugares.length ? (
                <TablaScroll>
                  <thead><tr><th>Dónde</th><th className="!text-right">Entró</th><th className="!text-right">Salió</th></tr></thead>
                  <tbody>{d.lugares.map((l) => <tr key={l.lugar}><td>{frase(l.lugar)}<span className="block text-xs text-muted">{entero(l.movimientos)} movimientos</span></td><td className="num text-right font-semibold">{$(l.entro)}</td><td className="num text-right">{$(l.salio)}</td></tr>)}</tbody>
                </TablaScroll>
              ) : <Vacio>Sin movimientos en estas fechas.</Vacio>}
            </Panel>
            <Panel titulo="Por día">
              {d.dias.length ? (
                <div className="max-h-80 overflow-y-auto"><TablaScroll>
                  <thead><tr><th>Día</th><th className="!text-right">Entró</th><th className="!text-right">Salió</th></tr></thead>
                  <tbody>{[...d.dias].reverse().map((x) => <tr key={x.fecha}><td className="num">{diaCorto(x.fecha)}</td><td className="num text-right font-semibold">{$(x.entro)}</td><td className="num text-right">{$(x.salio)}</td></tr>)}</tbody>
                </TablaScroll></div>
              ) : <Vacio>Sin movimientos en estas fechas.</Vacio>}
            </Panel>
          </div>
          <Panel titulo="Últimos movimientos" detalle={d.movimientos > d.filas.length ? `Los ${d.filas.length} más recientes de ${entero(d.movimientos)}` : undefined}>
            {d.filas.length ? (
              <ul className="divide-y divide-line text-sm">
                {d.filas.map((f) => (
                  <li key={f.id} className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="min-w-0"><p>{frase(f.tipo)}</p><p className="text-xs text-muted">{[diaCorto(f.fecha), f.medio, frase(f.lugar)].filter(Boolean).join(" · ")}</p></div>
                    <span className={`num shrink-0 font-semibold ${f.entra ? "" : "text-red"}`}>{f.entra ? "" : "−"}{$(f.valor)}</span>
                  </li>
                ))}
              </ul>
            ) : <Vacio>Sin movimientos en estas fechas.</Vacio>}
          </Panel>
        </div>
      )}
    </>
  );
}
