import { createClient } from "@/lib/supabase/server";
import { CUENTA_POR_DEFECTO, hoyBogota, leerFiltros, rangosRapidos, sumarDias } from "@/lib/filtros";
import { diaCorto, dinero, entero, haceCuanto, pct } from "@/lib/formato";
import { esMarca, infoMarca } from "@/lib/marcas";
import { cambio, serieDiaria } from "@/lib/ventas";
import type { DatosEffi } from "@/lib/effi";
import { VentasPorDia } from "./charts";
import { FiltrosPedidos } from "./filtros-pedidos";
import { Panel, TablaScroll, Vacio } from "./ui";
import { ErrorCarga } from "./error-carga";

const $ = (v: unknown) => dinero(v, CUENTA_POR_DEFECTO);
// Effi guarda los nombres en mayúsculas.
const nombrePropio = (n: string) => n.toLocaleLowerCase("es").replace(/(^|\s)\p{L}/gu, (l) => l.toLocaleUpperCase("es"));
const nombreMes = (mes: string) => new Intl.DateTimeFormat("es-CO", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(`${mes}-15T12:00:00Z`));

// Datos cuando no hay guías: lo vendido en Effi (remisiones y facturas directas) por día, mes, ciudad y vendedor.
export async function DatosDeEffi({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const hoy = hoyBogota();
  const { desde, hasta } = leerFiltros({ ...sp, d: sp.d ?? sumarDias(hoy, -29), h: sp.h ?? hoy });
  const marca = esMarca(sp.marca) ? sp.marca : null;
  const canal = sp.canal === "digital" ? "digital" : null;
  const { data, error } = await (await createClient()).rpc("dpq_panel_datos", { p_marca: marca, p_desde: desde, p_hasta: hasta, ...(canal && { p_canal: canal }) });
  const d = data as DatosEffi | null;
  const primera = d?.primera ?? undefined;

  return (
    <>
      <div className="mb-6 space-y-4 pt-8">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">Datos{marca ? ` de ${infoMarca(marca).nombre}` : ""}</h1>
          <p className="mt-1.5 text-sm text-muted">Remisiones y facturas de Effi, sin las anuladas{d?.actualizado_en ? `. Actualizado ${haceCuanto(d.actualizado_en)}` : ""}.</p>
        </div>
        <FiltrosPedidos rangos={rangosRapidos(hoy, primera)} minimo={primera} hoy={hoy} desde={desde} hasta={hasta} marca={marca} canal={canal} />
        {canal && d && (
          <p className="text-sm text-muted">
            Solo ventas de tiendas en línea{d.vendedores_digitales?.length ? ` y las que registra ${new Intl.ListFormat("es").format(new Set(d.vendedores_digitales.map(nombrePropio)))} por WhatsApp` : ". Falta elegir quién vende por WhatsApp para sumar esas ventas"}.
          </p>
        )}
      </div>
      {error || !d ? <ErrorCarga que="los datos" mensaje={error?.message} /> : (
        <div className="space-y-3">
          <Vendido d={d} />
          <div className="grid gap-3 lg:grid-cols-2">
            <Reparto titulo="Por ciudad" detalle={d.otras_ciudades > 0 ? `Las 10 primeras; hay ${entero(d.otras_ciudades)} más` : "Ciudad del comprador en Effi"} filas={d.ciudades} total={Number(d.total.valor)} />
            <Reparto titulo="Por vendedor" detalle="Quien aparece como vendedor en Effi" filas={d.vendedores} total={Number(d.total.valor)} />
          </div>
          <Panel titulo="Mes a mes" detalle="Los últimos 12 meses, sin importar la fecha de inicio elegida">
            {d.meses.length ? (
              <TablaScroll>
                <thead><tr><th>Mes</th><th className="!text-right">Ventas</th><th className="!text-right">Vendido</th></tr></thead>
                <tbody>{d.meses.map((m) => (
                  <tr key={m.mes}><td className="first-letter:uppercase">{nombreMes(m.mes)}</td><td className="num text-right">{entero(m.ventas)}</td><td className="num text-right font-semibold">{$(m.valor)}</td></tr>
                ))}</tbody>
              </TablaScroll>
            ) : <Vacio>Sin ventas en los últimos 12 meses.</Vacio>}
          </Panel>
        </div>
      )}
    </>
  );
}

function Vendido({ d }: { d: DatosEffi }) {
  const completo = d.primera != null && d.anterior.desde >= d.primera;
  const c = completo ? cambio(Number(d.total.valor), Number(d.anterior.valor)) : null;
  const serie = serieDiaria(d);
  const { remision, factura } = d.tipos;
  return (
    <section className="card min-w-0 p-4 sm:p-5">
      <h2 className="text-sm text-muted">Vendido del {diaCorto(d.desde)} al {diaCorto(d.hasta)}</h2>
      <p className="num mt-1 text-3xl font-semibold leading-tight sm:text-4xl">{$(d.total.valor)}</p>
      <p className="mt-1 text-sm">
        {entero(d.total.ventas)} {d.total.ventas === 1 ? "venta" : "ventas"}, {entero(d.total.unidades)} unidades.{" "}
        {c != null && <span className="text-muted"><span className={`num font-semibold ${c < 0 ? "text-red" : c > 0 ? "text-green" : "text-text"}`}>{c > 0 ? "+" : ""}{pct(c, 0)}</span> frente al {diaCorto(d.anterior.desde)} al {diaCorto(d.anterior.hasta)}.</span>}
      </p>
      <p className="mt-1 text-xs text-muted">
        {$(remision?.valor ?? 0)} en {entero(remision?.ventas ?? 0)} remisiones y {$(factura?.valor ?? 0)} en {entero(factura?.ventas ?? 0)} facturas.
      </p>
      <div className="mt-4 h-60"><VentasPorDia grupos={serie.grupos} filas={serie.filas} /></div>
    </section>
  );
}

function Reparto({ titulo, detalle, filas, total }: { titulo: string; detalle: string; filas: DatosEffi["ciudades"]; total: number }) {
  return (
    <Panel titulo={titulo} detalle={detalle}>
      {filas.length ? (
        <ul className="space-y-3 text-sm">
          {filas.map((f) => (
            <li key={f.nombre}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate" title={f.nombre}>{f.nombre} <span className="text-xs text-muted">{entero(f.ventas)} {f.ventas === 1 ? "venta" : "ventas"}</span></span>
                <span className="num shrink-0 font-semibold">{$(f.valor)}</span>
              </div>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-velo/5" aria-hidden><div className="h-full rounded-full bg-blue" style={{ width: `${total > 0 ? (Number(f.valor) / total) * 100 : 0}%` }} /></div>
            </li>
          ))}
        </ul>
      ) : <Vacio>Sin ventas en estas fechas.</Vacio>}
    </Panel>
  );
}
