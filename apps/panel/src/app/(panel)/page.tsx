import { exigirModulo } from "@/lib/supabase/server";
import { hoyBogota, leerFiltros } from "@/lib/filtros";
import { infoCuenta } from "@/lib/paises";
import { Encabezado } from "@/components/encabezado";
import { Panel } from "@/components/ui";
import { DespachoEntregado } from "@/components/despacho-entregado";
import { ResumenDiario } from "@/components/resumen-diario";
import { FeedEstados } from "@/components/feed";
import { EstadoPyG } from "@/components/estado-pyg";
import { CuadrosDatos } from "@/components/cuadros-datos";
import { DatosDeEffi } from "@/components/datos-effi";
import { getFuentes } from "@/lib/effi";

// 📊 Datos: un país a la vez (nunca se suman países).
export default async function DatosPage({ searchParams }: PageProps<"/">) {
  await exigirModulo("resumen");
  const sp = await searchParams;
  if (!(await getFuentes()).guias) return <DatosDeEffi sp={sp} />;
  const f = leerFiltros(sp);
  const cuenta = f.cuentas?.[0] ?? "";
  const pais = infoCuenta(cuenta);

  return (
    <>
      <Encabezado
        titulo="Datos"
        subtitulo={`${pais.bandera} ${pais.nombre} · montos en ${pais.divisa}. Guías y órdenes creadas en el periodo con su estado actual; el wallet y la cartera mandan (si hay pago, cuenta como entregada).`}
        f={f}
      />
      <DespachoEntregado f={f} />
      <div className="mt-3">
        <ResumenDiario f={f} sp={sp} hoy={hoyBogota()} />
      </div>
      <EstadoPyG f={f} />
      <CuadrosDatos f={f} parte="pendientes" />
      <Panel titulo="Cambios de estado en vivo" detalle="Se actualiza solo · Effi se sincroniza cada minuto" className="mt-3">
        <FeedEstados cuentas={f.cuentas} />
      </Panel>
      <CuadrosDatos f={f} parte="gastos" />
    </>
  );
}
