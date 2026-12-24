import Link from "next/link";
import { createClient, exigirModulo } from "@/lib/supabase/server";
import { CUENTA_POR_DEFECTO, hoyBogota, leerFiltros, rangosRapidos, sumarDias } from "@/lib/filtros";
import { dinero, entero, fechaHora, haceCuanto, pct } from "@/lib/formato";
import { esMarca } from "@/lib/marcas";
import { SITUACIONES, efectividad, enlacePedido, infoSituacion, type DatosPedidos, type FilaPedido } from "@/lib/pedidos";
import type { Tienda } from "@/lib/conexiones";
import { FiltrosPedidos } from "@/components/filtros-pedidos";
import { Marca } from "@/components/marca";
import { OrdenesDeEffi } from "@/components/ordenes-effi";
import { getFuentes } from "@/lib/effi";
import { Panel, TablaScroll, Vacio } from "@/components/ui";

const ORIGEN = { contraentrega: "Contraentrega", en_linea: "Pago en línea" } as const;

// 🛍️ Pedidos de Dittuti y Party Queen: del pedido en Shopify a la orden, la guía y la entrega en Effi.
export default async function PedidosPage({ searchParams }: PageProps<"/pedidos">) {
  await exigirModulo("pedidos");
  const sp = await searchParams;
  if (!(await getFuentes()).tienda) return <OrdenesDeEffi sp={sp} />;
  const hoy = hoyBogota();
  const { desde, hasta } = leerFiltros({ ...sp, d: sp.d ?? sumarDias(hoy, -29), h: sp.h ?? hoy });
  const marca = esMarca(sp.marca) ? sp.marca : null;
  const situacion = SITUACIONES.find((s) => s.id === sp.s)?.id ?? null;
  const buscar = typeof sp.q === "string" ? sp.q.slice(0, 80) : "";
  const pagina = Math.min(Math.max(Math.trunc(Number(sp.p)) || 1, 1), 10_000);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("dpq_panel_pedidos", {
    p_marca: marca, p_desde: desde, p_hasta: hasta, p_situacion: situacion, p_buscar: buscar || null, p_pagina: pagina,
  });
  const d = data as DatosPedidos | null;
  const dir = (cambios: Record<string, string | null>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ d: desde, h: hasta, marca, s: situacion, q: buscar, p: null, ...cambios })) if (v) p.set(k, v);
    return `/pedidos?${p.toString()}`;
  };

  return (
    <>
      <div className="mb-6 space-y-4 pt-8">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">Pedidos</h1>
          <p className="mt-1.5 text-sm text-muted">De la tienda a la entrega: cada pedido con su orden, su guía y el estado que reporta Effi.</p>
        </div>
        <FiltrosPedidos key={buscar} rangos={rangosRapidos(hoy)} hoy={hoy} desde={desde} hasta={hasta} marca={marca} buscar={buscar} />
      </div>
      {error || !d ? (
        <div role="alert" className="card p-5 text-sm">
          <p className="font-semibold text-red">No se pudieron cargar los pedidos.</p>
          <p className="mt-1 text-muted">{error?.message ?? "La base no devolvió datos."}</p>
          <Link href={dir({})} className="mt-3 inline-block text-blue-2 underline underline-offset-4">Volver a intentar</Link>
        </div>
      ) : (
        <>
          <Resumen d={d} />
          <Recorrido d={d} situacion={situacion} dir={dir} />
          <Panel className="mt-3" titulo={situacion ? infoSituacion(situacion).label : "Todos los pedidos"}
            detalle={`${entero(d.total)} ${d.total === 1 ? "pedido" : "pedidos"}${buscar ? ` con «${buscar}»` : ""}`}
            accion={situacion || buscar ? <Link href={dir({ s: null, q: null })} className="text-xs text-blue-2 underline underline-offset-4">Quitar filtros</Link> : undefined}>
            {d.filas.length ? <Lista filas={d.filas} marca={marca} /> : (
              <Vacio>
                {d.total > 0 ? "Esta página ya no tiene pedidos." : situacion || buscar ? "Ningún pedido coincide con estos filtros." : "No hay pedidos en estas fechas. Aparecen aquí apenas entran por la tienda."}
              </Vacio>
            )}
            <Paginas pagina={pagina} paginas={Math.ceil(d.total / d.por_pagina)} dir={dir} />
          </Panel>
        </>
      )}
    </>
  );
}

function Resumen({ d }: { d: DatosPedidos }) {
  if (!d.resumen.length) return null;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {d.resumen.map((r) => (
        <section key={r.marca} className="card p-4 sm:p-5">
          <h2 className="text-sm font-semibold"><Marca id={r.marca} /></h2>
          <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="num text-3xl font-semibold leading-none">{entero(r.pedidos)}</span>
            <span className="text-sm text-muted">{r.pedidos === 1 ? "pedido" : "pedidos"} por <span className="num text-text">{dinero(r.valor, CUENTA_POR_DEFECTO)}</span></span>
          </div>
          <dl className="mt-4 grid grid-cols-3 gap-3 text-sm">
            <Dato t="Contraentrega" v={entero(r.contraentrega)} />
            <Dato t="Pago en línea" v={entero(r.en_linea)} />
            <Dato t="Efectividad" v={pct(efectividad(r), 0)} ayuda="Entregados sobre los que ya terminaron (entregados y devueltos)" />
          </dl>
        </section>
      ))}
    </div>
  );
}

function Dato({ t, v, ayuda }: { t: string; v: string; ayuda?: string }) {
  return <div title={ayuda}><dt className="text-xs text-muted">{t}</dt><dd className="num mt-0.5 font-semibold">{v}</dd></div>;
}

// El flujo completo; cada paso filtra la lista.
function Recorrido({ d, situacion, dir }: { d: DatosPedidos; situacion: string | null; dir: (c: Record<string, string | null>) => string }) {
  // Un estado de Effi que aún no conocemos también se muestra: no se pierde ningún pedido del conteo.
  const extra = Object.keys(d.situaciones).filter((k) => !SITUACIONES.some((s) => s.id === k)).map(infoSituacion);
  const pasos = [...SITUACIONES.filter((s) => s.siempre || d.situaciones[s.id] || s.id === situacion), ...extra];
  return (
    <nav aria-label="Filtrar por situación" className="mt-3 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:thin]">
      {pasos.map((s) => {
        const n = d.situaciones[s.id] ?? 0;
        const on = s.id === situacion;
        return (
          <Link key={s.id} href={dir({ s: on ? null : s.id })} scroll={false} aria-current={on ? "true" : undefined}
            className={`min-w-28 shrink-0 rounded-xl border px-3 py-2.5 transition-colors ${on ? "border-blue bg-blue/15" : "border-line bg-panel hover:bg-velo/[0.04]"}`}>
            <span className="num block text-xl font-semibold leading-none" style={{ color: n ? s.color : "var(--muted)" }}>{entero(n)}</span>
            <span className="mt-1.5 block whitespace-nowrap text-xs text-muted">{s.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

function Situacion({ f }: { f: FilaPedido }) {
  const s = infoSituacion(f.situacion);
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap" title={f.estado_effi ?? undefined}>
      <span className="size-2 shrink-0 rounded-full" style={{ background: s.color }} aria-hidden />{s.label}
    </span>
  );
}

const Pedido = ({ f, marca }: { f: FilaPedido; marca: string | null }) => (
  <Link href={enlacePedido(f.clave, marca)} className="font-semibold underline decoration-line-strong underline-offset-4 hover:decoration-current">{f.pedido ?? "Sin número"}</Link>
);

const Problema = ({ f }: { f: FilaPedido }) => f.error
  ? <p className="max-w-60 whitespace-normal text-xs text-red">{f.error}{f.intentos > 1 ? ` (${f.intentos} intentos)` : ""}</p>
  : null;

function Lista({ filas, marca }: { filas: FilaPedido[]; marca: string | null }) {
  const clave = (f: FilaPedido) => `${f.marca}|${f.origen}|${f.clave}`;
  return (
    <>
      {/* Celular: un bloque por pedido. */}
      <ul className="divide-y divide-line md:hidden">
        {filas.map((f) => (
          <li key={clave(f)} className="space-y-1.5 py-3 text-sm first:pt-0">
            <div className="flex items-center justify-between gap-3"><Pedido f={f} marca={marca} /><span className="num">{dinero(f.total, CUENTA_POR_DEFECTO)}</span></div>
            <div className="flex items-center justify-between gap-3"><Marca id={f.marca} className="text-xs" /><Situacion f={f} /></div>
            <p className="text-xs text-muted">
              {[fechaHora(f.creado_en), ORIGEN[f.origen], f.orden && `Orden ${f.orden}`, f.guia && `Guía ${f.guia}`, f.transportadora, f.ciudad].filter(Boolean).join(" · ")}
            </p>
            <Problema f={f} />
          </li>
        ))}
      </ul>
      <div className="hidden md:block">
        <TablaScroll>
          <thead><tr><th>Pedido</th><th>Tienda</th><th>Pago</th><th className="text-right">Total</th><th>Orden</th><th>Guía</th><th>Situación</th></tr></thead>
          <tbody>
            {filas.map((f) => (
              <tr key={clave(f)}>
                <td><Pedido f={f} marca={marca} /></td>
                <td><Marca id={f.marca} /></td>
                <td>{ORIGEN[f.origen]}<span className="block text-xs text-muted">{fechaHora(f.creado_en)}</span></td>
                <td className="num text-right">{dinero(f.total, CUENTA_POR_DEFECTO)}</td>
                <td className="num">{f.orden ?? "—"}</td>
                <td><span className="num">{f.guia ?? "—"}</span>{f.guia && <span className="block text-xs text-muted">{[f.transportadora, f.ciudad].filter(Boolean).join(" · ")}</span>}</td>
                <td><Situacion f={f} />{f.cambio_guia && <span className="block text-xs text-muted">{haceCuanto(f.cambio_guia)}</span>}<Problema f={f} /></td>
              </tr>
            ))}
          </tbody>
        </TablaScroll>
      </div>
    </>
  );
}

function Paginas({ pagina, paginas, dir }: { pagina: number; paginas: number; dir: (c: Record<string, string | null>) => string }) {
  if (paginas <= 1 && pagina === 1) return null;
  const boton = "inline-flex min-h-9 items-center rounded-full border border-line px-4 text-xs transition-colors hover:bg-velo/[0.04]";
  return (
    <nav aria-label="Páginas" className="mt-4 flex items-center justify-between gap-3 text-xs text-muted">
      {pagina > 1 ? <Link href={dir({ p: String(Math.min(pagina - 1, Math.max(paginas, 1))) })} className={boton}>Anterior</Link> : <span />}
      <span>Página {pagina} de {Math.max(paginas, 1)}</span>
      {pagina < paginas ? <Link href={dir({ p: String(pagina + 1) })} className={boton}>Siguiente</Link> : <span />}
    </nav>
  );
}
