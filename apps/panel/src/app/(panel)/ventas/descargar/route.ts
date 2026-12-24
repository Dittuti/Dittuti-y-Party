import type { NextRequest } from "next/server";
import { createClient, exigirModulo } from "@/lib/supabase/server";
import { hoyBogota, leerFiltros, sumarDias } from "@/lib/filtros";
import { esMarca } from "@/lib/marcas";
import { csvVentas, type FilaDescarga } from "@/lib/ventas";

// Las ventas de la pantalla, con los mismos filtros, en un archivo que abre Excel. Una fila por producto.
export async function GET(req: NextRequest) {
  await exigirModulo("pedidos");
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const hoy = hoyBogota();
  const { desde, hasta } = leerFiltros({ d: sp.d ?? sumarDias(hoy, -29), h: sp.h ?? hoy });
  const marca = esMarca(sp.marca) ? sp.marca : null;
  const { data, error } = await (await createClient()).rpc("dpq_panel_ventas_descarga", {
    p_marca: marca, p_desde: desde, p_hasta: hasta, p_buscar: sp.q?.slice(0, 80) || null,
  });
  if (error) return new Response("No se pudo preparar el archivo. Vuelve a intentarlo.", { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return new Response(csvVentas((data ?? []) as FilaDescarga[]), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="ventas-${marca ? `${marca}-` : ""}${desde}-a-${hasta}.csv"`,
    },
  });
}
