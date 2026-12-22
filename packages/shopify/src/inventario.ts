// Inventario: Effi manda (contrato: "el inventario real de Effi se muestra en la tienda y deja de vender el producto
// cuando se agota"). Effi no tiene webhook de stock: se consulta `GET api/articulo` cada pocos minutos y se aplica
// con `inventorySetQuantities` solo lo que cambió.
// Verificado en shopify.dev (API 2026-10): desde 2026-04 la mutación EXIGE `@idempotent(key:)` y cada cantidad lleva
// `changeFromQuantity` (comparar-y-cambiar: si el valor de Shopify ya no es el que leímos, devuelve CHANGE_FROM_QUANTITY_STALE
// y el próximo ciclo lo corrige). `ignoreCompareQuantity` ya no existe.

export const INVENTORY_SET = /* GraphQL */ `
  mutation FijarInventario($input: InventorySetQuantitiesInput!, $idempotencyKey: String!) {
    inventorySetQuantities(input: $input) @idempotent(key: $idempotencyKey) {
      inventoryAdjustmentGroup { reason }
      userErrors { code field message }
    }
  }
`;

export interface StockEffi {
  /** Id del artículo en Effi. Con él se cruza: las referencias se repiten entre colores y hay artículos sin referencia. */
  articulo: string;
  /** Stock en la bodega que despacha la tienda. */
  stock: number;
}

/** Fila de `GET api/articulo` (solo lo que se usa). */
export interface ArticuloEffi {
  id?: number | string;
  stock_empresa?: number | string | null;
  lista_stock_bodegas?: { sucursal?: number | string; bodega?: number | string; stock?: number | string }[] | null;
}

/**
 * Stock que muestra la tienda: el de SU bodega (y sucursal) en Effi. Si la tienda no tiene bodega configurada se usa el total de la
 * empresa. Si la tienda tiene bodega pero el artículo no aparece en ella, el stock es 0 (no se cae al total de otras bodegas).
 */
export function stockEffiDeArticulos(filas: ArticuloEffi[], donde: { sucursal?: number | null; bodega?: number | null }): StockEffi[] {
  const salida: StockEffi[] = [];
  for (const a of filas) {
    const articulo = String(a.id ?? '').trim();
    if (!articulo) continue;
    let stock: number;
    if (donde.bodega != null) {
      const fila = (a.lista_stock_bodegas ?? []).find(
        (b) => Number(b.bodega) === donde.bodega && (donde.sucursal == null || Number(b.sucursal) === donde.sucursal),
      );
      stock = Number(fila?.stock ?? 0);
    } else {
      stock = Number(a.stock_empresa ?? 0);
    }
    salida.push({ articulo, stock: Number.isFinite(stock) ? stock : 0 });
  }
  return salida;
}

export interface VarianteShopify {
  /** Artículo de Effi asignado en `dpq_mapa_variantes`; `null` si todavía no tiene. */
  articulo: string | null;
  /** Solo para nombrarla en los avisos. */
  sku: string;
  inventoryItemId: string;
  /** Lo que Shopify cree que hay hoy. */
  disponible: number;
}

export interface PlanInventario {
  cambios: { inventoryItemId: string; locationId: string; quantity: number; sku: string; antes: number }[];
  sinCruce: string[];
}

/** Compara Effi contra Shopify y devuelve solo los cambios. Negativos de Effi se tratan como 0. */
export function planInventario(effi: StockEffi[], shopify: VarianteShopify[], locationId: string): PlanInventario {
  const porArticulo = new Map(effi.map((e) => [e.articulo, Math.max(0, Math.floor(e.stock))]));
  const cambios: PlanInventario['cambios'] = [];
  const sinCruce: string[] = [];
  for (const v of shopify) {
    const real = v.articulo ? porArticulo.get(v.articulo.trim()) : undefined;
    if (real === undefined) {
      sinCruce.push(v.sku);
      continue;
    }
    if (real !== v.disponible) cambios.push({ inventoryItemId: v.inventoryItemId, locationId, quantity: real, sku: v.sku, antes: v.disponible });
  }
  return { cambios, sinCruce };
}

/**
 * `clave` es la llave de idempotencia de ESTA corrida (un UUID nuevo por corrida; los reintentos de red reusan las mismas
 * variables, así que reusan la llave). No debe derivarse del contenido: Shopify guarda las llaves 24 h y repetir un mismo
 * cambio legítimo (A→B, B→A, A→B) devolvería la respuesta guardada sin aplicarlo.
 */
export function variablesInventorySet(plan: PlanInventario, clave: string) {
  return {
    input: {
      name: 'available',
      reason: 'correction',
      referenceDocumentUri: 'gid://dpq/SincronizacionInventario/effi',
      quantities: plan.cambios.map((c) => ({
        inventoryItemId: c.inventoryItemId,
        locationId: c.locationId,
        quantity: c.quantity,
        changeFromQuantity: c.antes,
      })),
    },
    idempotencyKey: clave,
  };
}

export interface ErrorInventario {
  code?: string | null;
  field?: string[] | null;
  message: string;
}

/** Separa los `userErrors` de inventorySetQuantities: CHANGE_FROM_QUANTITY_STALE es normal (se recalcula en el próximo ciclo). */
export function clasificarErroresInventario(errores: ErrorInventario[] | null | undefined) {
  const todos = errores ?? [];
  return {
    obsoletos: todos.filter((e) => e.code === 'CHANGE_FROM_QUANTITY_STALE').length,
    graves: todos.filter((e) => e.code !== 'CHANGE_FROM_QUANTITY_STALE'),
  };
}

/** Artículo de inventario tal como lo devuelve `nodes(ids:)`: `null` si ya no existe; `inventoryLevel` nulo si no se maneja en esa ubicación. */
export type NodoInventario = { id: string; inventoryLevel: { quantities: { quantity: number }[] } | null } | null;

/** Lo disponible hoy en la ubicación, solo de lo que se puede fijar. Lo que falte en el mapa no existe o no está en esa ubicación. */
export function disponiblesEnTienda(nodos: NodoInventario[]): Map<string, number> {
  const r = new Map<string, number>();
  for (const n of nodos) if (n?.inventoryLevel) r.set(n.id, n.inventoryLevel.quantities[0]?.quantity ?? 0);
  return r;
}

export interface ResultadoInventario { aplicados: number; obsoletos: number; fallas: string[] }

/**
 * Aplica los cambios por lotes. Un artículo que Shopify rechaza no frena a los demás: se aparta (Shopify dice cuál es en `field`:
 * input.quantities.<posición>) y el resto del lote se vuelve a mandar. Si el error no señala a ninguno, se anota y sigue el lote siguiente.
 */
export async function aplicarInventario(
  plan: PlanInventario,
  enviar: (lote: PlanInventario) => Promise<ErrorInventario[] | null | undefined>,
  tamano = 250,
): Promise<ResultadoInventario> {
  const r: ResultadoInventario = { aplicados: 0, obsoletos: 0, fallas: [] };
  const texto = (e: ErrorInventario) => `${e.code ?? ''} ${e.message}`.trim();
  for (let i = 0; i < plan.cambios.length; i += tamano) {
    let lote = plan.cambios.slice(i, i + tamano);
    while (lote.length) {
      let errores: ErrorInventario[];
      try { errores = (await enviar({ ...plan, cambios: lote })) ?? []; }
      catch (e) { r.fallas.push(e instanceof Error ? e.message : String(e)); break; }
      if (!errores.length) { r.aplicados += lote.length; break; }
      const apartados = new Map<number, ErrorInventario>();
      for (const e of errores) {
        const n = Number(e.field?.[2] ?? NaN);
        if (Number.isInteger(n) && lote[n] && !apartados.has(n)) apartados.set(n, e);
      }
      if (!apartados.size) {
        const { obsoletos, graves } = clasificarErroresInventario(errores);
        r.obsoletos += obsoletos;
        r.fallas.push(...graves.map(texto));
        break;
      }
      for (const [n, e] of apartados) {
        if (clasificarErroresInventario([e]).obsoletos) r.obsoletos++;
        else r.fallas.push(`${lote[n]!.sku}: ${texto(e)}`);
      }
      lote = lote.filter((_, n) => !apartados.has(n));
    }
  }
  return r;
}
