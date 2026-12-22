// Lógica pura de los scripts que cargan los cruces con Effi (scripts/mapa-variantes.mjs y scripts/ciudades-effi.mjs):
//   - `dpq_mapa_variantes`: variante de Shopify ↔ artículo de Effi, por cruce confirmado o por SKU = referencia.
//   - `dpq_ciudades_effi`: departamento + ciudad ↔ id_provincia / id_ciudad de Effi (api/provincia, api/ciudad).
// Aquí no hay red ni base de datos: se prueba con datos de ejemplo. Lo que no cruza se REPORTA, nunca se adivina.

import { DEPARTAMENTOS } from './departamentos.ts';
import { normalizarCiudad } from './orden-effi-tienda.ts';

// ── Variantes ↔ artículos ──────────────────────────────────────────────────────────────────────────────────────────────

export interface VarianteCatalogo {
  variantId: string;
  inventoryItemId: string | null;
  sku: string | null;
  titulo: string;
  /** Identificador del producto en la dirección de la tienda. */
  handle?: string | null;
  /** Color o tono; "Default Title" si el producto no tiene opciones. */
  opcion?: string | null;
}
export interface ArticuloCatalogo {
  id: number | string;
  referencia?: string | null;
  descripcion?: string | null;
}
export interface FilaMapaVariante {
  variant_id: string;
  inventory_item_id: string | null;
  sku: string;
  effi_articulo: string;
}
export interface CruceVariantes {
  mapa: FilaMapaVariante[];
  sinSku: VarianteCatalogo[];
  sinCruce: VarianteCatalogo[];
  ambiguos: { sku: string; motivo: 'sku_repetido_en_shopify' | 'referencia_repetida_en_effi'; detalle: string[] }[];
  articulosSinVariante: ArticuloCatalogo[];
}

const claveSku = (s: string) => s.trim().toUpperCase();

/** SKU de Shopify = `referencia` del artículo en Effi (o su id si no tiene referencia). */
export function cruzarVariantes(variantes: VarianteCatalogo[], articulos: ArticuloCatalogo[]): CruceVariantes {
  const porClaveEffi = new Map<string, ArticuloCatalogo[]>();
  for (const a of articulos) {
    const k = claveSku(String(a.referencia || a.id));
    porClaveEffi.set(k, [...(porClaveEffi.get(k) ?? []), a]);
  }
  const porClaveShopify = new Map<string, VarianteCatalogo[]>();
  for (const v of variantes) {
    if (!v.sku?.trim()) continue;
    const k = claveSku(v.sku);
    porClaveShopify.set(k, [...(porClaveShopify.get(k) ?? []), v]);
  }

  const r: CruceVariantes = { mapa: [], sinSku: [], sinCruce: [], ambiguos: [], articulosSinVariante: [] };
  const usadas = new Set<string>();
  const ambiguasVistas = new Set<string>();
  for (const v of variantes) {
    if (!v.sku?.trim()) { r.sinSku.push(v); continue; }
    const k = claveSku(v.sku);
    const enShopify = porClaveShopify.get(k)!;
    const enEffi = porClaveEffi.get(k) ?? [];
    if (enShopify.length > 1) {
      if (!ambiguasVistas.has(`s|${k}`)) {
        ambiguasVistas.add(`s|${k}`);
        r.ambiguos.push({ sku: k, motivo: 'sku_repetido_en_shopify', detalle: enShopify.map((x) => x.variantId) });
      }
      continue;
    }
    if (!enEffi.length) { r.sinCruce.push(v); continue; }
    if (enEffi.length > 1) {
      if (!ambiguasVistas.has(`e|${k}`)) {
        ambiguasVistas.add(`e|${k}`);
        r.ambiguos.push({ sku: k, motivo: 'referencia_repetida_en_effi', detalle: enEffi.map((x) => String(x.id)) });
      }
      continue;
    }
    usadas.add(k);
    r.mapa.push({ variant_id: v.variantId, inventory_item_id: v.inventoryItemId, sku: v.sku.trim(), effi_articulo: String(enEffi[0]!.id) });
  }
  r.articulosSinVariante = articulos.filter((a) => !porClaveShopify.has(claveSku(String(a.referencia || a.id))));
  return r;
}

/** Una fila del cruce que confirmó el cliente: qué artículo de Effi es cada variante (`opcion` vacía si no tiene opciones). */
export interface CruceConfirmado { handle: string; opcion: string; articulo: number | string }

const SIN_OPCIONES = 'default title';
const claveVariante = (handle: string | null | undefined, opcion: string | null | undefined) => {
  const o = (opcion ?? '').trim().toLowerCase();
  return `${(handle ?? '').trim().toLowerCase()}|${o === SIN_OPCIONES ? '' : o}`;
};

/**
 * Cruce por el id del artículo, sin mirar SKU ni referencia: en Effi varios colores comparten referencia y hay artículos sin ella.
 * Las variantes que no están en la lista quedan en `sinCruce`: no se intentan por SKU, porque podrían caer en otro producto.
 * `problemas` son errores de la lista; con uno solo no se debe cargar nada.
 */
export function aplicarCruceConfirmado(variantes: VarianteCatalogo[], articulos: ArticuloCatalogo[], confirmados: CruceConfirmado[]) {
  const enEffi = new Set(articulos.map((a) => String(a.id)));
  const enTienda = new Set(variantes.map((v) => claveVariante(v.handle, v.opcion)));
  const elegido = new Map<string, string>();
  const usadoPor = new Map<string, string>();
  const problemas: string[] = [];
  for (const c of confirmados) {
    const clave = claveVariante(c.handle, c.opcion);
    const nombre = [c.handle, c.opcion].filter(Boolean).join(' / ');
    const articulo = String(c.articulo ?? '').trim();
    if (elegido.has(clave)) { problemas.push(`${nombre}: está dos veces en el cruce`); continue; }
    if (!enTienda.has(clave)) { problemas.push(`${nombre}: no existe en la tienda`); continue; }
    if (!enEffi.has(articulo)) { problemas.push(`${nombre}: el artículo ${articulo || '(vacío)'} no existe en Effi`); continue; }
    const otro = usadoPor.get(articulo);
    if (otro) { problemas.push(`${nombre}: el artículo ${articulo} ya es de ${otro} y venderían las mismas existencias`); continue; }
    elegido.set(clave, articulo);
    usadoPor.set(articulo, nombre);
  }
  const mapa: FilaMapaVariante[] = [];
  const sinCruce: VarianteCatalogo[] = [];
  for (const v of variantes) {
    const articulo = elegido.get(claveVariante(v.handle, v.opcion));
    if (articulo) mapa.push({ variant_id: v.variantId, inventory_item_id: v.inventoryItemId, sku: v.sku?.trim() ?? '', effi_articulo: articulo });
    else sinCruce.push(v);
  }
  return { mapa, sinCruce, problemas, articulosSinVariante: articulos.filter((a) => !usadoPor.has(String(a.id))) };
}

// ── Ciudades ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const PORNOMBRE = new Map(Object.entries(DEPARTAMENTOS).map(([codigo, nombre]) => [sinTildes(nombre), codigo]));

/** Código de departamento de Shopify (ANT, DC, SAP…) a partir del nombre de la provincia en Effi. `null` si no se reconoce. */
export function codigoDepartamento(nombreProvincia: string): string | null {
  const n = sinTildes(nombreProvincia);
  const exacto = PORNOMBRE.get(n);
  if (exacto) return exacto;
  if (n.startsWith('bogota') || n === 'distrito capital') return 'DC';
  if (n.includes('san andres')) return 'SAP';
  if (n.includes('guajira')) return 'LAG';
  if (n === 'valle') return 'VAC';
  return null;
}

export interface ProvinciaEffi { id: number | string; nombre: string }
export interface CiudadEffi { id: number | string; nombre: string; provincia: number | string; vigente?: number | string }
export interface FilaCiudad { departamento_codigo: string; ciudad_normalizada: string; id_provincia: number; id_ciudad: number }
export interface CruceCiudades {
  filas: FilaCiudad[];
  provinciasSinCodigo: string[];
  ambiguas: { departamento: string; clave: string; ciudades: string[] }[];
  avisos: string[];
}

export function cruzarCiudades(provincias: ProvinciaEffi[], ciudades: CiudadEffi[]): CruceCiudades {
  const r: CruceCiudades = { filas: [], provinciasSinCodigo: [], ambiguas: [], avisos: [] };
  for (const p of provincias) {
    const depto = codigoDepartamento(p.nombre);
    const propias = ciudades.filter((c) => String(c.provincia) === String(p.id) && String(c.vigente ?? 1) !== '0');
    if (!depto) {
      if (propias.length) r.provinciasSinCodigo.push(p.nombre);
      continue;
    }
    const fila = (c: CiudadEffi, clave: string): FilaCiudad => ({ departamento_codigo: depto, ciudad_normalizada: clave, id_provincia: Number(p.id), id_ciudad: Number(c.id) });
    const completas = new Map<string, CiudadEffi>();
    for (const c of propias) if (!completas.has(normalizarCiudad(c.nombre))) completas.set(normalizarCiudad(c.nombre), c);
    for (const [k, c] of completas) r.filas.push(fila(c, k));
    // Nombres con paréntesis ("Medellín (Altavista)"): también sirven sin él si no hay uno simple con ese nombre y es el único.
    const porBase = new Map<string, CiudadEffi[]>();
    for (const [k, c] of completas) {
      if (!k.includes('(')) continue;
      const base = k.replace(/\s*\(.*$/, '').trim();
      if (base && !completas.has(base)) porBase.set(base, [...(porBase.get(base) ?? []), c]);
    }
    for (const [base, cs] of porBase) {
      if (cs.length === 1) r.filas.push(fila(cs[0]!, base));
      else r.ambiguas.push({ departamento: depto, clave: base, ciudades: cs.map((c) => c.nombre) });
    }
  }
  // Bogotá: Shopify la trae como departamento DC; si en Effi cuelga de otra provincia, se duplica bajo DC.
  if (!r.filas.some((f) => f.departamento_codigo === 'DC' && f.ciudad_normalizada === 'bogota')) {
    const b = r.filas.find((f) => f.ciudad_normalizada === 'bogota');
    if (b) {
      r.filas.push({ ...b, departamento_codigo: 'DC' });
      r.avisos.push(`Bogotá está en Effi bajo ${b.departamento_codigo}: se agregó también como DC (departamento que usa Shopify).`);
    }
  }
  return r;
}

// ── Simulación ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Compara lo que ya hay en la base con lo que el script cargaría. Solo mira las columnas que trae la fila nueva. */
export function diferenciarFilas<T extends Record<string, unknown>, E extends Record<string, unknown>>(
  existentes: E[],
  nuevas: T[],
  clave: (f: T | E) => string,
): { nuevas: T[]; cambiadas: { antes: E; despues: T }[]; iguales: number; soloEnBase: E[] } {
  const porClave = new Map(existentes.map((f) => [clave(f), f]));
  const vistas = new Set<string>();
  const r = { nuevas: [] as T[], cambiadas: [] as { antes: E; despues: T }[], iguales: 0, soloEnBase: [] as E[] };
  for (const n of nuevas) {
    const k = clave(n);
    vistas.add(k);
    const e = porClave.get(k);
    if (!e) r.nuevas.push(n);
    else if (Object.keys(n).every((c) => String(e[c] ?? '') === String(n[c] ?? ''))) r.iguales++;
    else r.cambiadas.push({ antes: e, despues: n });
  }
  r.soloEnBase = existentes.filter((f) => !vistas.has(clave(f)));
  return r;
}
