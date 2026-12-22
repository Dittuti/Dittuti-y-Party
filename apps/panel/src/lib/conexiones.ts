// Estado de las conexiones de cada tienda (rpc dpq_panel_tiendas). Los campos de configuración solo llegan si quien mira es el dueño.

export type Tienda = {
  marca: string; shop: string; activa: boolean; lucidbot_url: string | null;
  cuenta?: string | null; ultimo_sync_en?: string | null; ultimo_sync?: unknown; api_key?: boolean;
  variantes?: number; variantes_shopify?: number | null; variantes_sin_effi?: number; ciudades?: number; falta?: string[];
};

const CAMPOS: Record<string, string> = {
  cuenta_effi: "cuenta de Effi", location_id: "ubicación de inventario en Shopify", effi_sucursal: "sucursal", effi_bodega: "bodega",
  effi_cliente: "cliente genérico", effi_centro_costos: "centro de costos", effi_forma_pago_cod: "forma de pago contraentrega",
  effi_forma_pago_linea: "forma de pago en línea", effi_articulo_flete: "artículo de flete",
};

export type Revision = { titulo: string; estado: "bien" | "falta" | "espera"; detalle: string };

const MINUTOS_SIN_SYNC = 20; // corre cada 5 minutos: cuatro turnos perdidos ya es una falla

/** Lista de revisión de una tienda, en el orden en que conviene resolverla. */
export function revisarTienda(t: Tienda, ahora = Date.now()): Revision[] {
  const falta = (t.falta ?? []).map((c) => CAMPOS[c] ?? c);
  // Las variantes que no cruzan no llegan a la tabla del cruce: se cuentan contra el total de Shopify.
  const total = Math.max(t.variantes ?? 0, t.variantes_shopify ?? 0);
  const sinEffi = total - (t.variantes ?? 0) + (t.variantes_sin_effi ?? 0);
  const problemas = problemasSync(t.ultimo_sync);
  const hace = t.ultimo_sync_en ? (ahora - Date.parse(t.ultimo_sync_en)) / 60_000 : null;
  return [
    { titulo: "Datos de Effi", estado: falta.length ? "falta" : "bien", detalle: falta.length ? `Falta: ${falta.join(", ")}` : `Cuenta ${t.cuenta}` },
    { titulo: "API key de Effi", estado: t.api_key ? "bien" : "falta", detalle: t.api_key ? "Guardada y cifrada" : "Sin guardar" },
    {
      titulo: "Productos cruzados con Effi", estado: t.variantes && !sinEffi ? "bien" : "falta",
      detalle: !t.variantes ? "El catálogo todavía no está cruzado" : sinEffi ? `${sinEffi} de ${total} variantes sin artículo de Effi` : `${t.variantes} variantes`,
    },
    { titulo: "Ciudades de Effi", estado: t.ciudades ? "bien" : "falta", detalle: t.ciudades ? `${t.ciudades} ciudades` : "Sin cargar" },
    { titulo: "Tienda activa", estado: t.activa ? "bien" : "espera", detalle: t.activa ? "Recibe pedidos y se sincroniza" : "Apagada: no recibe pedidos ni se sincroniza" },
    !t.activa
      ? { titulo: "Sincronización", estado: "espera", detalle: "Empieza cuando la tienda se active" }
      : hace == null
        ? { titulo: "Sincronización", estado: "falta", detalle: "Todavía no ha corrido" }
        : hace > MINUTOS_SIN_SYNC
          ? { titulo: "Sincronización", estado: "falta", detalle: `Sin correr hace ${Math.round(hace)} minutos (corre cada 5)` }
          : { titulo: "Sincronización", estado: problemas.length ? "falta" : "bien", detalle: problemas.join(" · ") || "Al día" },
  ];
}

type Paso = { error?: unknown; errores?: unknown; omitido?: unknown; sinCruce?: unknown };

/** Qué falló en la última corrida de tiendas-sync, en palabras. Vacío si todo salió bien. */
export function problemasSync(r: unknown): string[] {
  if (!r || typeof r !== "object") return [];
  const d = r as Record<string, unknown>;
  if (typeof d.error === "string") return [d.error];
  const salida: string[] = [];
  for (const [clave, nombre] of [["catalogo", "Catálogo"], ["inventario", "Inventario"], ["estados", "Estados"], ["reintento", "Reintentos"]] as const) {
    const p = d[clave];
    if (typeof p === "string") salida.push(`${nombre}: ${p}`);
    if (!p || typeof p !== "object") continue;
    const paso = p as Paso;
    if (paso.error) salida.push(`${nombre}: ${String(paso.error)}`);
    if (paso.omitido) salida.push(`${nombre}: ${String(paso.omitido)}`);
    if (typeof paso.sinCruce === "number" && paso.sinCruce > 0) salida.push(`${nombre}: ${paso.sinCruce} ${paso.sinCruce === 1 ? "producto" : "productos"} de la tienda sin cruce`);
    if (Array.isArray(paso.errores) && paso.errores.length) salida.push(`${nombre}: ${paso.errores.length} ${paso.errores.length === 1 ? "pedido" : "pedidos"} con error (${String(paso.errores[0])})`);
  }
  // reintento = { cod: {pendientes, errores}, pagados: {…} }: todo lo que se intentó reenviar y sigue sin orden en Effi.
  const re = d.reintento as Record<string, { pendientes?: number; errores?: number } | undefined> | null | undefined;
  const sinOrden = [re?.cod, re?.pagados].reduce((n, x) => n + (Number(x?.pendientes) || 0) + (Number(x?.errores) || 0), 0);
  if (sinOrden) salida.push(`Reintentos: ${sinOrden} ${sinOrden === 1 ? "pedido sigue" : "pedidos siguen"} sin orden en Effi`);
  return salida;
}
