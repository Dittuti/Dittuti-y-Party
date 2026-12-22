#!/usr/bin/env node
// Convierte el catálogo público de WooCommerce (dittuti.com, Store API) en CSV de importación de Shopify,
// uno por tienda, más uno de productos sin marca clara para que el cliente decida.
//
// Uso:  node scripts/catalogo-woo-a-shopify.mjs [carpeta-fuente] [carpeta-salida]
//   carpeta-fuente: productos.json y variaciones.json descargados de
//     https://dittuti.com/wp-json/wc/store/v1/products?per_page=100
//     https://dittuti.com/wp-json/wc/store/v1/products?type=variation&per_page=100&page=N
//
// Lo que este script NO puede saber (viene del cliente o de Effi, ver docs/pendientes-cliente.md):
//   - SKU real: el WooCommerce no tiene SKU. Se generan SKU provisionales (DT-/PQ-/XX- + id de Woo) que hay que
//     reemplazar por el código del artículo en Effi antes de importar, porque el inventario se cruza por SKU.
//   - Inventario: la Store API solo dice "hay / no hay". Se importa en 0 y la sincronización con Effi pone el real.
//   - Peso: no está publicado. Se deja vacío.
// Todos los productos se importan en estado BORRADOR (draft): nada queda a la venta hasta revisarlo.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const fuente = process.argv[2] ?? 'catalogo/fuente';
const salida = process.argv[3] ?? 'catalogo';
const productos = JSON.parse(readFileSync(join(fuente, 'productos.json'), 'utf8'));
const variaciones = JSON.parse(readFileSync(join(fuente, 'variaciones.json'), 'utf8'));

const COLUMNAS = [
  'Handle', 'Title', 'Body (HTML)', 'Vendor', 'Product Category', 'Type', 'Tags', 'Published',
  'Option1 Name', 'Option1 Value', 'Variant SKU', 'Variant Grams', 'Variant Inventory Tracker', 'Variant Inventory Qty',
  'Variant Inventory Policy', 'Variant Fulfillment Service', 'Variant Price', 'Variant Compare At Price',
  'Variant Requires Shipping', 'Variant Taxable', 'Image Src', 'Image Position', 'Image Alt Text', 'Variant Image',
  'SEO Title', 'SEO Description', 'Status',
];

const MARCAS = {
  dittuti: { vendor: 'Dituti', prefijo: 'DT', archivo: 'dituti-shopify.csv' },
  partyqueen: { vendor: 'Party Queen', prefijo: 'PQ', archivo: 'partyqueen-shopify.csv' },
  por_definir: { vendor: 'POR DEFINIR', prefijo: 'XX', archivo: 'por-definir-shopify.csv' },
};

const decodificar = (s) => String(s ?? '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#8217;|&rsquo;/g, '’');

/** La Store API llega con etiquetas a medias: se reconstruye HTML limpio de párrafos y viñetas. */
function cuerpoHtml(html) {
  const texto = decodificar(html).replace(/<\/(p|li|div|h\d)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '');
  const lineas = texto.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const out = [];
  let lista = [];
  const cerrarLista = () => { if (lista.length) out.push(`<ul>${lista.map((l) => `<li>${l}</li>`).join('')}</ul>`); lista = []; };
  for (const l of lineas) {
    // Frases cortas sin punto final después de "Características:" van como viñetas.
    const esVineta = l.length < 90 && /\.$/.test(l) && out.some((o) => /:<\/strong><\/p>$|:<\/p>$/.test(o)) && !/:$/.test(l);
    if (/:$/.test(l)) { cerrarLista(); out.push(`<p><strong>${l}</strong></p>`); continue; }
    if (esVineta) { lista.push(l.replace(/\.$/, '')); continue; }
    cerrarLista();
    out.push(`<p>${l}</p>`);
  }
  cerrarLista();
  return out.join('');
}

const textoPlano = (html, max) => decodificar(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

// Productos sin marca clara en WooCommerce: Alexander decidió el 21-dic-2026 que van en Dituti.
const DECIDIDOS_DITUTI = new Set([
  'papel-de-transferencia-termica-spirit-classic-100-hojas-oficio', 'comedero-gato-doble-orejitas', 'comedero-doble-madera',
  'comedero-flor-elevado', 'comedero-helado-elevado', 'comedero-frutas-elevado', 'comedero-ceramico-para-mascotas',
  'desodorante-intimo', 'carrusel-con-bolas-en-movimiento', 'baby-yoda', 'cera-gel-indian-red-200g',
]);

// Variantes sin precio en la web: Alexander decidió el 21-dic-2026 ponerles el de las demás del mismo producto.
const precioDeHermanas = (variantes) => {
  const precios = new Set(variantes.map((v) => Number(v.prices?.regular_price ?? v.prices?.price ?? 0)).filter(Boolean));
  return precios.size === 1 ? [...precios][0] : 0;
};

function marcaDe(p) {
  if (DECIDIDOS_DITUTI.has(p.slug)) return 'dittuti';
  const segs = new Set(p.categories.map((c) => (c.link?.split('/categoria-producto/')[1] ?? '').split('/')[0]));
  if (segs.has('partyqueen') && !segs.has('dittuti')) return 'partyqueen';
  if (segs.has('dittuti') && !segs.has('partyqueen')) return 'dittuti';
  return 'por_definir';
}

function tipoDe(p) {
  const hojas = p.categories.filter((c) => !['DITTUTI', 'PARTY QUEEN'].includes(c.name) && c.name !== 'TODOS LOS CEPILLOS');
  const nombre = (hojas[0] ?? p.categories[0])?.name ?? '';
  return nombre ? nombre.charAt(0) + nombre.slice(1).toLowerCase() : '';
}

const tituloBonito = (t) => decodificar(t).toLowerCase().replace(/(^|\s|\()(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
const csv = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

const varPorPadre = new Map();
for (const v of variaciones) {
  if (!varPorPadre.has(v.parent)) varPorPadre.set(v.parent, []);
  varPorPadre.get(v.parent).push(v);
}
for (const lista of varPorPadre.values()) lista.sort((a, b) => a.id - b.id);

const filasPorMarca = { dittuti: [], partyqueen: [], por_definir: [] };
const resumen = { dittuti: { productos: 0, variantes: 0, agotadas: 0 }, partyqueen: { productos: 0, variantes: 0, agotadas: 0 }, por_definir: { productos: 0, variantes: 0, agotadas: 0 } };
const avisos = [];

for (const p of productos) {
  const marca = marcaDe(p);
  const m = MARCAS[marca];
  const handle = p.slug;
  const titulo = tituloBonito(p.name);
  const etiquetas = [...new Set(p.categories.map((c) => tituloBonito(c.name)))].join(', ');
  const imagenes = p.images.map((i) => i.src);
  const base = {
    Handle: handle, Title: titulo, 'Body (HTML)': cuerpoHtml(p.description || p.short_description), Vendor: m.vendor,
    Type: tipoDe(p), Tags: etiquetas, Published: 'FALSE', 'SEO Title': `${titulo} | ${m.vendor}`,
    'SEO Description': textoPlano(p.short_description || p.description, 155), Status: 'draft',
  };
  const variantes = p.type === 'variable' ? (varPorPadre.get(p.id) ?? []) : [p];
  if (p.type === 'variable' && !variantes.length) avisos.push(`${titulo}: variable sin variaciones publicadas`);
  resumen[marca].productos++;
  variantes.forEach((v, i) => {
    const opcion = p.type === 'variable' ? (v.variation?.split(':').slice(1).join(':').trim() || `Opción ${i + 1}`) : 'Default Title';
    const publicado = Number(v.prices?.regular_price ?? v.prices?.price ?? 0);
    const precio = publicado || precioDeHermanas(variantes);
    const oferta = Number(v.prices?.sale_price ?? precio);
    if (!publicado && precio) avisos.push(`${titulo} / ${opcion}: sin precio en la web, se usa el de las demás (${precio})`);
    if (!precio) avisos.push(`${titulo} / ${opcion}: sin precio`);
    if (!v.is_in_stock) resumen[marca].agotadas++;
    resumen[marca].variantes++;
    const imgVar = v.images?.[0]?.src && v.images[0].src !== imagenes[0] ? v.images[0].src : '';
    filasPorMarca[marca].push({
      ...(i === 0 ? base : { Handle: handle }),
      'Option1 Name': p.type === 'variable' ? (p.attributes?.[0]?.name ?? 'Color') : 'Title',
      'Option1 Value': opcion,
      'Variant SKU': v.sku || `${m.prefijo}-${p.id}${p.type === 'variable' ? `-${v.id}` : ''}`,
      'Variant Inventory Tracker': 'shopify', 'Variant Inventory Qty': 0, 'Variant Inventory Policy': 'deny',
      'Variant Fulfillment Service': 'manual',
      'Variant Price': oferta && oferta < precio ? oferta : precio,
      'Variant Compare At Price': oferta && oferta < precio ? precio : '',
      'Variant Requires Shipping': 'TRUE', 'Variant Taxable': 'TRUE',
      'Variant Image': imgVar,
      ...(i === 0 && imagenes[0] ? { 'Image Src': imagenes[0], 'Image Position': 1, 'Image Alt Text': titulo } : {}),
    });
  });
  // Imágenes adicionales del producto, como filas solo-imagen.
  imagenes.slice(1).forEach((src, j) => filasPorMarca[marca].push({ Handle: handle, 'Image Src': src, 'Image Position': j + 2, 'Image Alt Text': titulo }));
}

mkdirSync(salida, { recursive: true });
for (const [marca, filas] of Object.entries(filasPorMarca)) {
  if (marca === 'por_definir' && !filas.length) continue;
  const contenido = [COLUMNAS.join(','), ...filas.map((f) => COLUMNAS.map((c) => csv(f[c])).join(','))].join('\n') + '\n';
  writeFileSync(join(salida, MARCAS[marca].archivo), contenido);
}
writeFileSync(join(salida, 'resumen.json'), JSON.stringify({ generado: new Date().toISOString(), resumen, avisos }, null, 2) + '\n');
console.log(JSON.stringify({ resumen, avisos }, null, 2));
