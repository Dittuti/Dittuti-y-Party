import Link from "next/link";
import { createClient, exigirModulo } from "@/lib/supabase/server";
import { CUENTA_POR_DEFECTO, hoyBogota, leerFiltros, rangosRapidos, sumarDias } from "@/lib/filtros";
import { diaCorto, dinero, entero, fechaHora, haceCuanto, pct } from "@/lib/formato";
import { esMarca, infoMarca } from "@/lib/marcas";
import { cambio, enlaceVenta, serieDiaria, type DatosVentas } from "@/lib/ventas";
import { FiltrosPedidos } from "@/components/filtros-pedidos";
import { VentasPorDia } from "@/components/charts";
import { Marca } from "@/components/marca";
import { Panel, TablaScroll, Vacio } from "@/components/ui";

const $ = (v: unknown) => dinero(v, CUENTA_POR_DEFECTO);

// Ventas: lo que PAMT vende por Effi (remisiones), repartido por la marca de cada producto.
export default async function VentasPage({ searchParams }: PageProps<"/ventas">) {
  await exigirModulo("pedidos");
  const sp = await searchParams;
  const hoy = hoyBogota();
  const { desde, hasta } = leerFiltros({ ...sp, d: sp.d ?? sumarDias(hoy, -29), h: sp.h ?? hoy });
  const marca = esMarca(sp.marca) ? sp.marca : null;
  const buscar = typeof sp.q === "string" ? sp.q.trim().slice(0, 80) : "";
  const pagina = Math.min(Math.max(Math.trunc(Number(sp.p)) || 1, 1), 10_000);
  const { data, error } = await (await createClient()).rpc("dpq_panel_ventas", { p_marca: marca, p_desde: desde, p_hasta: hasta, p_pagina: pagina, p_buscar: buscar || null });
  const d = data as DatosVentas | null;
  const filtros = { d: desde, h: hasta, ...(marca ? { marca } : {}) };
  const conBusqueda = { ...filtros, ...(buscar ? { q: buscar } : {}) };
  const dir = (p: number) => `/ventas?${new URLSearchParams({ ...conBusqueda, ...(p > 1 ? { p: String(p) } : {}) })}`;
  const primera = d?.primera ?? undefined;

  return (
    <>
      <div className="mb-6 space-y-4 pt-8">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">Ventas{marca ? ` de ${infoMarca(marca).nombre}` : ""}</h1>
          <p className="mt-1.5 text-sm text-muted">Remisiones de Effi, sin las anuladas{d?.actualizado_en ? `. Actualizado ${haceCuanto(d.actualizado_en)}` : ""}.</p>
        </div>
        <FiltrosPedidos key={buscar} rangos={rangosRapidos(hoy, primera)} minimo={primera} hoy={hoy} desde={desde} hasta={hasta} marca={marca} buscar={buscar} ayuda="Remisión, producto o canal" />
        {primera && desde < primera && <p role="note" className="text-sm text-amber">El panel tiene ventas desde el {fechaLarga(primera)}. Lo anterior no aparece aquí, pero sí en Effi.</p>}
      </div>
      {error || !d ? (
        <div role="alert" className="card p-5 text-sm">
          <p className="font-semibold text-red">No se pudieron cargar las ventas.</p>
          <p className="mt-1 text-muted">{error?.message ?? "La base no devolvió datos."}</p>
          <Link href={dir(pagina)} className="mt-3 inline-block text-blue-2 underline underline-offset-4">Volver a intentar</Link>
        </div>
      ) : !d.actualizado_en ? (
        <div className="card p-5"><Vacio>Effi todavía no ha enviado ventas. Se conecta en Conexiones y la primera carga tarda unos minutos.</Vacio></div>
      ) : (
        <div className="space-y-3">
          <div className="grid gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Total d={d} />
            <div className="grid content-start gap-3 md:grid-cols-2 xl:grid-cols-1">
              <Reparto d={d} marca={marca} />
              <PorDespachar d={d} />
            </div>
          </div>
          <Panel titulo="Productos que más venden" detalle="Los 10 primeros por valor en estas fechas">
            {d.productos.length ? <Productos filas={d.productos} /> : <Vacio>Ningún producto vendido en estas fechas.</Vacio>}
          </Panel>
          <Panel titulo={buscar ? `Ventas con «${buscar}»` : "Últimas ventas"}
            detalle={`${entero(d.encontradas)} ${d.encontradas === 1 ? "venta" : "ventas"}${buscar ? " en estas fechas" : d.anuladas ? `, más ${entero(d.anuladas)} ${d.anuladas === 1 ? "anulada que no suma" : "anuladas que no suman"}` : ""}`}
            accion={<div className="flex shrink-0 flex-wrap items-center justify-end gap-x-4 gap-y-1 text-xs text-blue-2">
              {buscar && <Link href={`/ventas?${new URLSearchParams(filtros)}`} className="underline underline-offset-4">Quitar búsqueda</Link>}
              {d.encontradas > 0 && <a href={`/ventas/descargar?${new URLSearchParams(conBusqueda)}`} download className="underline underline-offset-4">Descargar para Excel</a>}
            </div>}>
            {d.filas.length ? <Lista filas={d.filas} marca={marca} /> : <Vacio>{d.encontradas ? "Esta página ya no tiene ventas." : buscar ? "Ninguna venta de estas fechas coincide." : "No hay ventas en estas fechas."}</Vacio>}
            <Paginas pagina={pagina} paginas={Math.ceil(d.encontradas / d.por_pagina)} dir={dir} />
          </Panel>
        </div>
      )}
    </>
  );
}

const fechaLarga = (iso: string) => new Intl.DateTimeFormat("es-CO", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${iso}T12:00:00Z`));

function Total({ d }: { d: DatosVentas }) {
  // Si el período anterior empieza antes de la primera venta guardada, está incompleto y el porcentaje engañaría.
  const completo = d.primera != null && d.anterior.desde >= d.primera;
  const c = completo ? cambio(Number(d.total.valor), Number(d.anterior.valor)) : null;
  const serie = serieDiaria(d);
  return (
    <section className="card flex min-w-0 flex-col p-4 sm:p-5">
      <h2 className="text-sm text-muted">Vendido del {diaCorto(d.desde)} al {diaCorto(d.hasta)}</h2>
      <p className="num mt-1 text-3xl font-semibold leading-tight sm:text-4xl">{$(d.total.valor)}</p>
      <p className="mt-1 text-sm">
        {entero(d.total.ventas)} {d.total.ventas === 1 ? "venta" : "ventas"}, {entero(d.total.unidades)} unidades
        {d.total.ventas > 0 && <>, {$(Number(d.total.valor) / d.total.ventas)} en promedio</>}.{" "}
        <span className="text-muted">
          {!completo ? "El período anterior no está completo en el panel, por eso no se compara." : c == null ? "Sin ventas en el período anterior para comparar." : <>
            <span className={`num font-semibold ${c < 0 ? "text-red" : c > 0 ? "text-green" : "text-text"}`}>{c > 0 ? "+" : ""}{pct(c, 0)}</span>
            {" "}frente al {diaCorto(d.anterior.desde)} al {diaCorto(d.anterior.hasta)} ({$(d.anterior.valor)}).
          </>}
        </span>
      </p>
      <div className="mt-4 h-60 xl:h-auto xl:min-h-60 xl:flex-1"><VentasPorDia grupos={serie.grupos} filas={serie.filas} /></div>
    </section>
  );
}

// Una sola barra partida por marca, con el color de cada una. La marca elegida queda resaltada.
function Reparto({ d, marca }: { d: DatosVentas; marca: string | null }) {
  const suma = d.marcas.reduce((a, m) => a + Number(m.valor), 0);
  return (
    <Panel titulo="Por marca" detalle="Según la marca de cada producto en Effi">
      {suma > 0 ? (
        <>
          <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" aria-hidden>
            {d.marcas.map((m) => <div key={m.marca} style={{ width: `${(Number(m.valor) / suma) * 100}%`, background: infoMarca(m.marca).color, opacity: marca && marca !== m.marca ? 0.35 : 1 }} />)}
          </div>
          <ul className="mt-4 space-y-3 text-sm">
            {d.marcas.map((m) => (
              <li key={m.marca} className="flex items-start justify-between gap-3">
                <div className={marca === m.marca ? "font-semibold" : ""}><Marca id={m.marca} /><p className="pl-3.5 text-xs font-normal text-muted">{entero(m.ventas)} {m.ventas === 1 ? "venta" : "ventas"}</p></div>
                <div className="text-right"><p className="num font-semibold">{$(m.valor)}</p><p className="num text-xs text-muted">{pct(Number(m.valor) / suma, 0)}</p></div>
              </li>
            ))}
          </ul>
        </>
      ) : <Vacio>Sin ventas en estas fechas.</Vacio>}
    </Panel>
  );
}

function PorDespachar({ d }: { d: DatosVentas }) {
  const p = d.por_despachar;
  return (
    <Panel titulo="Por despachar" detalle="Órdenes sin remisión, de cualquier fecha">
      {p.ordenes ? (
        <p className="text-sm"><span className="num text-2xl font-semibold">{entero(p.ordenes)}</span> {p.ordenes === 1 ? "orden" : "órdenes"} por {$(p.valor)}.
          {p.mas_vieja && <span className="mt-1 block text-xs text-muted">La más vieja es del {fechaHora(p.mas_vieja)}</span>}</p>
      ) : <p className="text-sm text-muted">Todas las órdenes tienen su remisión.</p>}
    </Panel>
  );
}

const Stock = ({ v }: { v: number | null }) => v == null ? <span className="text-muted">—</span>
  : <span className={Number(v) <= 0 ? "text-red" : ""}>{Number(v) <= 0 ? "Agotado" : entero(v)}</span>;

function Productos({ filas }: { filas: DatosVentas["productos"] }) {
  return (
    <>
      <ul className="divide-y divide-line md:hidden">
        {filas.map((p) => (
          <li key={p.articulo} className="py-3 text-sm first:pt-0 last:pb-0">
            <div className="flex items-start justify-between gap-3"><span className="font-medium">{p.producto}</span><span className="num shrink-0 font-semibold">{$(p.valor)}</span></div>
            <div className="mt-1 flex items-center justify-between gap-3 text-xs text-muted"><Marca id={p.marca} /><span className="num">{entero(p.unidades)} und · stock <Stock v={p.stock} /></span></div>
          </li>
        ))}
      </ul>
      <div className="hidden md:block">
        <TablaScroll>
          <thead><tr><th>Producto</th><th>Marca</th><th className="!text-right">Unidades</th><th className="!text-right">Vendido</th><th className="!text-right">Stock</th></tr></thead>
          <tbody>
            {filas.map((p) => (
              <tr key={p.articulo}>
                <td><span className="block max-w-md truncate" title={p.producto}>{p.producto}</span>{p.referencia && <span className="block text-xs text-muted">{p.referencia}</span>}</td>
                <td><Marca id={p.marca} /></td>
                <td className="num text-right">{entero(p.unidades)}</td>
                <td className="num text-right font-semibold">{$(p.valor)}</td>
                <td className="num text-right"><Stock v={p.stock} /></td>
              </tr>
            ))}
          </tbody>
        </TablaScroll>
      </div>
    </>
  );
}

const Marcas = ({ ids }: { ids: string[] | null }) => <span className="flex flex-wrap gap-x-3 gap-y-0.5">{(ids ?? []).map((m) => <Marca key={m} id={m} />)}</span>;

const Venta = ({ f, marca, texto }: { f: DatosVentas["filas"][number]; marca: string | null; texto: string }) => (
  <Link href={enlaceVenta(f, marca)} className="font-semibold underline decoration-line-strong underline-offset-4 hover:decoration-current">{texto}</Link>
);

function Lista({ filas, marca }: { filas: DatosVentas["filas"]; marca: string | null }) {
  const parcial = (f: DatosVentas["filas"][number]) => marca != null && Math.abs(Number(f.total) - Number(f.valor)) >= 1;
  return (
    <>
      <ul className="divide-y divide-line md:hidden">
        {filas.map((f) => (
          <li key={`${f.sucursal}-${f.id}`} className="space-y-1 py-3 text-sm first:pt-0">
            <div className="flex items-center justify-between gap-3"><Venta f={f} marca={marca} texto={`Remisión ${f.id}`} /><span className="num font-semibold">{$(f.valor)}</span></div>
            <div className="text-xs"><Marcas ids={f.marcas} /></div>
            <p className="text-xs text-muted">{[fechaHora(f.fecha), f.canal, f.estado, parcial(f) && `venta completa ${$(f.total)}`].filter(Boolean).join(" · ")}</p>
          </li>
        ))}
      </ul>
      <div className="hidden md:block">
        <TablaScroll>
          <thead><tr><th>Remisión</th><th>Fecha</th><th>Marcas</th><th>Estado</th><th className="!text-right">Unidades</th><th className="!text-right">Valor</th></tr></thead>
          <tbody>
            {filas.map((f) => (
              <tr key={`${f.sucursal}-${f.id}`}>
                <td className="num"><Venta f={f} marca={marca} texto={String(f.id)} /></td>
                <td className="num">{fechaHora(f.fecha)}</td>
                <td><Marcas ids={f.marcas} /></td>
                <td>{f.estado ?? "—"}<span className="block text-xs text-muted">{f.canal ?? "Directo en Effi"}</span></td>
                <td className="num text-right">{entero(f.unidades)}</td>
                <td className="num text-right font-semibold">{$(f.valor)}{parcial(f) && <span className="block text-xs font-normal text-muted">de {$(f.total)}</span>}</td>
              </tr>
            ))}
          </tbody>
        </TablaScroll>
      </div>
    </>
  );
}

function Paginas({ pagina, paginas, dir }: { pagina: number; paginas: number; dir: (p: number) => string }) {
  if (paginas <= 1 && pagina === 1) return null;
  const boton = "inline-flex min-h-9 items-center rounded-full border border-line-strong px-4 text-xs transition-colors hover:bg-velo/[0.04]";
  return (
    <nav aria-label="Páginas" className="mt-4 flex items-center justify-between gap-3 text-xs text-muted">
      {pagina > 1 ? <Link href={dir(Math.min(pagina - 1, Math.max(paginas, 1)))} className={boton}>Anterior</Link> : <span />}
      <span>Página {pagina} de {Math.max(paginas, 1)}</span>
      {pagina < paginas ? <Link href={dir(pagina + 1)} className={boton}>Siguiente</Link> : <span />}
    </nav>
  );
}
