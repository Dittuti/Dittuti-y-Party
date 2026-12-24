import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { CUENTA_POR_DEFECTO, hoyBogota, leerFiltros, rangosRapidos, sumarDias } from "@/lib/filtros";
import { dinero, entero, fechaHora, haceCuanto } from "@/lib/formato";
import { esMarca, infoMarca } from "@/lib/marcas";
import { enlaceVenta } from "@/lib/ventas";
import type { DatosOrdenes, FilaOrden, SituacionOrden } from "@/lib/effi";
import { FiltrosPedidos } from "./filtros-pedidos";
import { Marca } from "./marca";
import { Panel, TablaScroll, Vacio } from "./ui";
import { ErrorCarga } from "./error-carga";

const $ = (v: unknown) => dinero(v, CUENTA_POR_DEFECTO);
const SITUACIONES: { id: SituacionOrden; label: string; color: string }[] = [
  { id: "por_despachar", label: "Por despachar", color: "var(--amber)" },
  { id: "despachada", label: "Con remisión", color: "var(--green)" },
  { id: "anulada", label: "Anuladas", color: "var(--muted)" },
];

// Pedidos mientras no entran por las tiendas: las órdenes de venta de Effi y si ya tienen remisión.
export async function OrdenesDeEffi({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const hoy = hoyBogota();
  const { desde, hasta } = leerFiltros({ ...sp, d: sp.d ?? sumarDias(hoy, -29), h: sp.h ?? hoy });
  const marca = esMarca(sp.marca) ? sp.marca : null;
  const situacion = SITUACIONES.find((s) => s.id === sp.s)?.id ?? null;
  const buscar = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const pagina = Math.min(Math.max(Math.trunc(Number(sp.p)) || 1, 1), 10_000);
  const { data, error } = await (await createClient()).rpc("dpq_panel_ordenes", {
    p_marca: marca, p_desde: desde, p_hasta: hasta, p_situacion: situacion, p_buscar: buscar || null, p_pagina: pagina,
  });
  const d = data as DatosOrdenes | null;
  const dir = (cambios: Record<string, string | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ d: desde, h: hasta, marca, s: situacion, q: buscar, p: null, ...cambios })) if (v) p.set(k, v);
    return `/pedidos?${p}`;
  };
  const paginas = d ? Math.max(Math.ceil(d.total / d.por_pagina), 1) : 1;
  const boton = "inline-flex min-h-9 items-center rounded-full border border-line-strong px-4 text-xs transition-colors hover:bg-velo/[0.04]";

  return (
    <>
      <div className="mb-6 space-y-4 pt-8">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">Pedidos{marca ? ` de ${infoMarca(marca).nombre}` : ""}</h1>
          <p className="mt-1.5 text-sm text-muted">Órdenes de venta de Effi{d?.actualizado_en ? `. Actualizado ${haceCuanto(d.actualizado_en)}` : ""}.</p>
        </div>
        <FiltrosPedidos key={buscar} rangos={rangosRapidos(hoy)} hoy={hoy} desde={desde} hasta={hasta} marca={marca} buscar={buscar} ayuda="Orden, producto o ciudad" />
      </div>
      {error || !d ? <ErrorCarga que="los pedidos" mensaje={error?.message} /> : (
        <>
          <nav aria-label="Filtrar por situación" className="grid gap-2 sm:grid-cols-3">
            {SITUACIONES.map((s) => {
              const x = d.situaciones[s.id], on = s.id === situacion;
              return (
                <Link key={s.id} href={dir({ s: on ? null : s.id })} scroll={false} aria-current={on ? "true" : undefined}
                  className={`rounded-xl border px-4 py-3 transition-colors ${on ? "border-blue bg-blue/15" : "border-line bg-panel hover:bg-velo/[0.04]"}`}>
                  <span className="flex items-center gap-1.5 text-xs text-muted"><span className="size-2 rounded-full" style={{ background: s.color }} aria-hidden />{s.label}</span>
                  <span className="num mt-1.5 block text-2xl font-semibold leading-none">{entero(x?.ordenes ?? 0)}</span>
                  <span className="num mt-1.5 block text-xs text-muted">{$(x?.valor ?? 0)}</span>
                </Link>
              );
            })}
          </nav>
          <Panel className="mt-3" titulo={SITUACIONES.find((s) => s.id === situacion)?.label ?? "Todas las órdenes"}
            detalle={`${entero(d.total)} ${d.total === 1 ? "orden" : "órdenes"}${buscar ? ` con «${buscar}»` : ""}`}
            accion={situacion || buscar ? <Link href={dir({ s: null, q: null })} className="text-xs text-blue-2 underline underline-offset-4">Quitar filtros</Link> : undefined}>
            {d.filas.length ? <Lista filas={d.filas} marca={marca} /> : <Vacio>{situacion || buscar ? "Ninguna orden coincide con estos filtros." : "No hay órdenes en estas fechas."}</Vacio>}
            {(paginas > 1 || pagina > 1) && (
              <nav aria-label="Páginas" className="mt-4 flex items-center justify-between gap-3 text-xs text-muted">
                {pagina > 1 ? <Link href={dir({ p: String(Math.min(pagina - 1, paginas)) })} className={boton}>Anterior</Link> : <span />}
                <span>Página {pagina} de {paginas}</span>
                {pagina < paginas ? <Link href={dir({ p: String(pagina + 1) })} className={boton}>Siguiente</Link> : <span />}
              </nav>
            )}
          </Panel>
        </>
      )}
    </>
  );
}

function Situacion({ f, marca }: { f: FilaOrden; marca: string | null }) {
  const s = SITUACIONES.find((x) => x.id === f.situacion)!;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className="size-2 shrink-0 rounded-full" style={{ background: s.color }} aria-hidden />
      {f.remision_id != null && f.remision_sucursal != null
        ? <Link href={enlaceVenta({ sucursal: f.remision_sucursal, id: f.remision_id }, marca)} className="underline decoration-line-strong underline-offset-4 hover:decoration-current">Remisión {f.remision_id}</Link>
        : f.situacion === "anulada" ? "Anulada" : s.label}
    </span>
  );
}

const Marcas = ({ ids }: { ids: string[] }) => <span className="flex flex-wrap gap-x-3 gap-y-0.5">{ids.map((m) => <Marca key={m} id={m} />)}</span>;

function Lista({ filas, marca }: { filas: FilaOrden[]; marca: string | null }) {
  return (
    <>
      <ul className="divide-y divide-line md:hidden">
        {filas.map((f) => (
          <li key={`${f.sucursal}-${f.id}`} className="space-y-1 py-3 text-sm first:pt-0">
            <div className="flex items-center justify-between gap-3"><span className="font-semibold">Orden {f.id}</span><span className="num font-semibold">{$(f.valor)}</span></div>
            <p className="line-clamp-2">{f.productos ?? "Sin productos"}</p>
            <div className="flex items-center justify-between gap-3 text-xs"><Marcas ids={f.marcas} /><Situacion f={f} marca={marca} /></div>
            <p className="text-xs text-muted">{[fechaHora(f.fecha), f.ciudad, f.vendedor].filter(Boolean).join(" · ")}</p>
          </li>
        ))}
      </ul>
      <div className="hidden md:block">
        <TablaScroll>
          <thead><tr><th>Orden</th><th>Productos</th><th>Ciudad y vendedor</th><th>Situación</th><th className="!text-right">Valor</th></tr></thead>
          <tbody>
            {filas.map((f) => (
              <tr key={`${f.sucursal}-${f.id}`}>
                <td><span className="num font-semibold">{f.id}</span><span className="block text-xs text-muted">{fechaHora(f.fecha)}</span></td>
                <td><span className="block max-w-xs truncate" title={f.productos ?? undefined}>{f.productos ?? "—"}</span><span className="text-xs"><Marcas ids={f.marcas} /></span></td>
                <td>{f.ciudad ?? "—"}<span className="block max-w-52 truncate text-xs text-muted" title={f.vendedor ?? undefined}>{f.vendedor ?? "Sin vendedor"}</span></td>
                <td><Situacion f={f} marca={marca} /></td>
                <td className="num text-right font-semibold">{$(f.valor)}<span className="block text-xs font-normal text-muted">{entero(f.unidades)} und</span></td>
              </tr>
            ))}
          </tbody>
        </TablaScroll>
      </div>
    </>
  );
}
