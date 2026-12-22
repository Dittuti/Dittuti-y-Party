// Lógica pura para armar los temas de Shopify: Dawn (fijo) + capa compartida + capa de marca.
// Nada aquí toca la red ni el disco: todo entra y sale como Map<ruta, Buffer|string>, para poder probarlo.
// El script scripts/armar-tema.mjs se ocupa de descargar, leer carpetas y escribir dist/.
//
// Reglas de las capas (cada capa trae su capa.json):
//   - Un archivo de una capa que ya existe en las capas de abajo solo se acepta si la capa lo declara en "sobrescribe".
//   - Lo declarado en "sobrescribe" tiene que existir abajo y tiene que traerlo la capa (si no, el manifiesto quedó viejo).
//   - Los archivos de <capa>/fusionar/<ruta> se mezclan con el de abajo (JSON): matrices se suman, objetos se mezclan,
//     un valor distinto en la misma llave es un choque.
//   - "parches" cambian un texto de un archivo de abajo: el ancla tiene que aparecer exactamente una vez.
//   - "requeridos" tienen que existir al final.

import { createHash } from 'node:crypto';
import { gunzipSync, deflateRawSync } from 'node:zlib';

export class ErrorCapa extends Error {
  constructor(mensaje) {
    super(mensaje);
    this.name = 'ErrorCapa';
  }
}

const EXT_TEXTO = new Set(['.liquid', '.json', '.css', '.js', '.svg', '.md', '.yml', '.yaml', '.txt', '.html']);
const extension = (ruta) => {
  const i = ruta.lastIndexOf('.');
  return i < 0 ? '' : ruta.slice(i).toLowerCase();
};
export const esTexto = (ruta) => EXT_TEXTO.has(extension(ruta));

/** Texto de un archivo (Buffer o string) con saltos de línea LF. */
export function comoTexto(contenido) {
  return (typeof contenido === 'string' ? contenido : contenido.toString('utf8')).replace(/\r\n/g, '\n');
}

export const sha256 = (datos) => createHash('sha256').update(datos).digest('hex');

/** Hash estable del contenido de un árbol: ruta + hash de cada archivo, ordenados por ruta. */
export function hashContenido(arbol) {
  const h = createHash('sha256');
  for (const ruta of [...arbol.keys()].sort()) {
    const c = arbol.get(ruta);
    h.update(`${ruta}\0${sha256(typeof c === 'string' ? Buffer.from(c) : c)}\n`);
  }
  return h.digest('hex');
}

// ---------------------------------------------------------------------------------------------------------------------
// JSON con comentarios (las plantillas y ajustes de Shopify los admiten)
// ---------------------------------------------------------------------------------------------------------------------

export function parsearJson(texto, ruta = '(texto)') {
  let salida = '';
  let enCadena = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    const d = texto[i + 1];
    if (enCadena) {
      salida += c;
      if (c === '\\') {
        salida += d ?? '';
        i++;
      } else if (c === '"') enCadena = false;
      continue;
    }
    if (c === '"') {
      enCadena = true;
      salida += c;
    } else if (c === '/' && d === '*') {
      const fin = texto.indexOf('*/', i + 2);
      if (fin < 0) throw new ErrorCapa(`${ruta}: comentario /* sin cerrar`);
      i = fin + 1;
    } else if (c === '/' && d === '/') {
      while (i < texto.length && texto[i] !== '\n') i++;
    } else salida += c;
  }
  try {
    return JSON.parse(salida);
  } catch (e) {
    throw new ErrorCapa(`${ruta}: JSON inválido (${e.message})`);
  }
}

const claveElemento = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? (x.id ?? x.name ?? null) : null);

/** Mezcla `extra` sobre `base` sin pisar nada: los choques son errores. */
export function fusionarJson(base, extra, ruta = '(json)', camino = '') {
  if (Array.isArray(base) && Array.isArray(extra)) {
    const usadas = new Set(base.map(claveElemento).filter((k) => k != null));
    for (const e of extra) {
      const k = claveElemento(e);
      if (k != null && usadas.has(k)) throw new ErrorCapa(`${ruta}: "${camino || '/'}" ya tiene un elemento "${k}"; renómbralo para fusionar.`);
    }
    return [...base, ...extra];
  }
  if (base && extra && typeof base === 'object' && typeof extra === 'object' && !Array.isArray(base) && !Array.isArray(extra)) {
    const salida = { ...base };
    for (const [k, v] of Object.entries(extra)) {
      salida[k] = k in base ? fusionarJson(base[k], v, ruta, `${camino}/${k}`) : v;
    }
    return salida;
  }
  if (JSON.stringify(base) === JSON.stringify(extra)) return base;
  throw new ErrorCapa(`${ruta}: choque en "${camino || '/'}": la capa de abajo ya define otro valor.`);
}

// ---------------------------------------------------------------------------------------------------------------------
// Parches de texto
// ---------------------------------------------------------------------------------------------------------------------

export function aplicarParche(texto, parche, capa) {
  const { archivo, ancla, modo = 'antes', contenido } = parche;
  const quien = `parche "${parche.id ?? ancla.slice(0, 30)}" de ${capa} sobre ${archivo}`;
  if (!ancla) throw new ErrorCapa(`${quien}: falta el ancla.`);
  if (!['antes', 'despues', 'reemplazar'].includes(modo)) throw new ErrorCapa(`${quien}: modo "${modo}" no existe (antes, despues, reemplazar).`);
  let veces = 0;
  let desde = 0;
  while (true) {
    const i = texto.indexOf(ancla, desde);
    if (i < 0) break;
    veces++;
    desde = i + ancla.length;
  }
  if (veces === 0) throw new ErrorCapa(`${quien}: el ancla no está en el archivo. ¿Cambió la versión de Dawn? Revisa el parche.`);
  if (veces > 1) throw new ErrorCapa(`${quien}: el ancla aparece ${veces} veces; tiene que ser única.`);
  const i = texto.indexOf(ancla);
  const antes = texto.slice(0, i);
  const despues = texto.slice(i + ancla.length);
  if (modo === 'antes') return `${antes}${contenido}${ancla}${despues}`;
  if (modo === 'despues') return `${antes}${ancla}${contenido}${despues}`;
  return `${antes}${contenido}${despues}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// Capas
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Aplica una capa sobre el árbol y devuelve uno nuevo.
 * capa = { nombre, archivos: Map, fusionar: Map, manifiesto: { sobrescribe, parches, requeridos } }
 */
export function aplicarCapa(arbol, origen, capa) {
  const m = capa.manifiesto ?? {};
  const sobrescribe = new Set(m.sobrescribe ?? []);
  const nuevo = new Map(arbol);
  const nuevoOrigen = new Map(origen);

  for (const ruta of sobrescribe) {
    if (!capa.archivos.has(ruta)) throw new ErrorCapa(`${capa.nombre}: capa.json declara sobrescribir "${ruta}" pero la capa no trae ese archivo.`);
    if (!arbol.has(ruta)) throw new ErrorCapa(`${capa.nombre}: capa.json declara sobrescribir "${ruta}" pero no existe en las capas de abajo (¿Dawn lo quitó?).`);
  }
  for (const [ruta, contenido] of capa.archivos) {
    if (arbol.has(ruta) && !sobrescribe.has(ruta)) {
      throw new ErrorCapa(`${capa.nombre}: "${ruta}" choca con el de ${origen.get(ruta)}. Si es a propósito, agrégalo a "sobrescribe" en capa.json; si no, renómbralo.`);
    }
    nuevo.set(ruta, contenido);
    nuevoOrigen.set(ruta, capa.nombre);
  }
  for (const [ruta, contenido] of capa.fusionar ?? []) {
    if (!nuevo.has(ruta)) throw new ErrorCapa(`${capa.nombre}: fusionar/${ruta} no tiene archivo base con quien mezclarse.`);
    const base = parsearJson(comoTexto(nuevo.get(ruta)), ruta);
    const extra = parsearJson(comoTexto(contenido), `${capa.nombre}/fusionar/${ruta}`);
    nuevo.set(ruta, `${JSON.stringify(fusionarJson(base, extra, ruta), null, 2)}\n`);
    nuevoOrigen.set(ruta, `${nuevoOrigen.get(ruta)}+${capa.nombre}`);
  }
  for (const p of m.parches ?? []) {
    if (!nuevo.has(p.archivo)) throw new ErrorCapa(`${capa.nombre}: parche sobre "${p.archivo}" que no existe.`);
    nuevo.set(p.archivo, aplicarParche(comoTexto(nuevo.get(p.archivo)), p, capa.nombre));
    const o = nuevoOrigen.get(p.archivo);
    if (!o.includes('parche')) nuevoOrigen.set(p.archivo, `${o}+parche:${capa.nombre}`);
  }
  for (const ruta of m.requeridos ?? []) {
    if (!nuevo.has(ruta)) throw new ErrorCapa(`${capa.nombre}: falta el archivo requerido "${ruta}".`);
  }
  return { arbol: nuevo, origen: nuevoOrigen };
}

/** Archivos que cada marca tiene que traer sí o sí para que la tienda tenga su identidad. */
export const REQUERIDOS_MARCA = [
  'config/settings_data.json',
  'assets/marca.css',
  'templates/index.json',
  'templates/product.json',
  'templates/collection.json',
  'templates/cart.json',
  'templates/page.contact.json',
  'templates/page.mayoristas.json',
  'sections/header-group.json',
  'sections/footer-group.json',
];

export function armarTema({ dawn, capas, excluirDawn = [] }) {
  let arbol = new Map();
  let origen = new Map();
  for (const [ruta, c] of dawn) {
    if (excluirDawn.some((p) => ruta === p || ruta.startsWith(p.endsWith('/') ? p : `${p}/`))) continue;
    arbol.set(ruta, c);
    origen.set(ruta, 'dawn');
  }
  for (const capa of capas) ({ arbol, origen } = aplicarCapa(arbol, origen, capa));
  return { arbol, origen };
}

// ---------------------------------------------------------------------------------------------------------------------
// Validaciones del tema ya armado (sin tienda no hay vista previa: aquí se atrapan los errores de estructura)
// ---------------------------------------------------------------------------------------------------------------------

export function extraerSchema(liquid) {
  const m = /\{%-?\s*schema\s*-?%\}([\s\S]*?)\{%-?\s*endschema\s*-?%\}/.exec(liquid);
  return m ? m[1] : null;
}

/** Ajustes (id) declarados por la sección o bloque. */
const idsDe = (lista) => new Set((lista ?? []).map((s) => s.id).filter(Boolean));

export function validarArbol(arbol, { marca = '', origen = new Map() } = {}) {
  const errores = [];
  const err = (m) => errores.push(m);

  // 1. Todo JSON se parsea.
  const json = new Map();
  for (const [ruta, c] of arbol) {
    if (!ruta.endsWith('.json')) continue;
    try {
      json.set(ruta, parsearJson(comoTexto(c), ruta));
    } catch (e) {
      err(e.message);
    }
  }

  // 2. Esquemas de las secciones.
  const secciones = new Map();
  for (const [ruta, c] of arbol) {
    const m = /^sections\/([^/]+)\.liquid$/.exec(ruta);
    if (!m) continue;
    const crudo = extraerSchema(comoTexto(c));
    if (crudo == null) {
      secciones.set(m[1], null);
      continue;
    }
    try {
      secciones.set(m[1], parsearJson(crudo, `${ruta} {% schema %}`));
    } catch (e) {
      err(e.message);
    }
  }

  // 3. Plantillas y grupos: tipos de sección, bloques y ajustes que existan.
  const revisarSecciones = (ruta, sec) => {
    for (const [id, s] of Object.entries(sec ?? {})) {
      if (!s?.type) continue;
      if (!secciones.has(s.type)) {
        err(`${ruta}: la sección "${id}" usa el tipo "${s.type}" y no hay sections/${s.type}.liquid`);
        continue;
      }
      const esquema = secciones.get(s.type);
      if (!esquema) continue;
      const ajustes = idsDe(esquema.settings);
      for (const k of Object.keys(s.settings ?? {})) {
        if (!ajustes.has(k)) err(`${ruta}: la sección "${id}" (${s.type}) trae el ajuste "${k}" que su esquema no declara`);
      }
      const tipos = new Map((esquema.blocks ?? []).map((b) => [b.type, b]));
      for (const [bid, b] of Object.entries(s.blocks ?? {})) {
        if (b.type === '@app') continue;
        const def = tipos.get(b.type);
        if (!def) {
          err(`${ruta}: el bloque "${bid}" de "${id}" es del tipo "${b.type}" y ${s.type} no lo declara`);
          continue;
        }
        const ids = idsDe(def.settings);
        for (const k of Object.keys(b.settings ?? {})) {
          if (!ids.has(k)) err(`${ruta}: el bloque "${bid}" (${b.type}) de "${id}" trae el ajuste "${k}" que no declara`);
        }
      }
      const orden = s.block_order ?? [];
      for (const bid of orden) if (!(bid in (s.blocks ?? {}))) err(`${ruta}: block_order de "${id}" nombra "${bid}" y no existe en blocks`);
      for (const bid of Object.keys(s.blocks ?? {})) if (!orden.includes(bid)) err(`${ruta}: el bloque "${bid}" de "${id}" no está en block_order`);
    }
    return Object.keys(sec ?? {});
  };
  for (const [ruta, j] of json) {
    if (!/^(templates|sections)\/[^/]+\.json$/.test(ruta) || !j?.sections) continue;
    if (origen.get(ruta) === 'dawn') continue; // lo de Dawn sin tocar no se revisa aquí
    const ids = revisarSecciones(ruta, j.sections);
    for (const id of j.order ?? []) if (!ids.includes(id)) err(`${ruta}: "order" nombra "${id}" y no existe en sections`);
    for (const id of ids) if (!(j.order ?? []).includes(id)) err(`${ruta}: la sección "${id}" no está en "order"`);
  }

  // 4. settings_data solo con ajustes que existen en settings_schema.
  const esquemaAjustes = json.get('config/settings_schema.json');
  const datos = json.get('config/settings_data.json');
  if (Array.isArray(esquemaAjustes) && datos) {
    const conocidos = new Set();
    for (const g of esquemaAjustes) for (const s of g.settings ?? []) if (s.id) conocidos.add(s.id);
    const actual = typeof datos.current === 'string' ? datos.presets?.[datos.current] : datos.current;
    if (!actual) err('config/settings_data.json: "current" no apunta a un preset que exista');
    else {
      for (const k of Object.keys(actual)) {
        if (k === 'sections' || k === 'content_for_index' || k === 'blocks') continue;
        if (!conocidos.has(k)) err(`config/settings_data.json: el ajuste "${k}" no está en settings_schema.json`);
      }
      const faltan = ['color_schemes'].filter((k) => !(k in actual));
      for (const k of faltan) err(`config/settings_data.json: falta "${k}"`);
    }
  }

  // 5. Shopify solo acepta estas carpetas en la raíz del tema.
  const permitidas = new Set(['assets', 'blocks', 'config', 'layout', 'locales', 'sections', 'snippets', 'templates']);
  for (const ruta of arbol.keys()) {
    const raiz = ruta.includes('/') ? ruta.slice(0, ruta.indexOf('/')) : null;
    if (raiz && !permitidas.has(raiz)) err(`${ruta}: Shopify no acepta la carpeta "${raiz}/" en un tema`);
  }

  // 6. Marca: archivos mínimos.
  if (marca) for (const ruta of REQUERIDOS_MARCA) if (!arbol.has(ruta)) err(`falta ${ruta} (requerido por cada marca)`);

  return errores;
}

// ---------------------------------------------------------------------------------------------------------------------
// tar.gz de GitHub
// ---------------------------------------------------------------------------------------------------------------------

function registrosPax(buf) {
  const salida = {};
  let i = 0;
  const bytes = buf;
  while (i < bytes.length) {
    const esp = bytes.indexOf(0x20, i);
    if (esp < 0) break;
    const largo = Number(bytes.subarray(i, esp).toString('utf8'));
    if (!largo) break;
    const registro = bytes.subarray(esp + 1, i + largo - 1).toString('utf8');
    const eq = registro.indexOf('=');
    if (eq > 0) salida[registro.slice(0, eq)] = registro.slice(eq + 1);
    i += largo;
  }
  return salida;
}

const cadena = (buf, desde, hasta) => {
  const trozo = buf.subarray(desde, hasta);
  const fin = trozo.indexOf(0);
  return trozo.subarray(0, fin < 0 ? trozo.length : fin).toString('utf8');
};

/** Lee un .tar (sin comprimir). Devuelve los archivos sin el primer nivel de carpeta y el comentario global (commit). */
export function leerTar(buf) {
  const archivos = new Map();
  let comentario = null;
  let pax = {};
  let off = 0;
  while (off + 512 <= buf.length) {
    const cab = buf.subarray(off, off + 512);
    if (cab.every((b) => b === 0)) break;
    const nombre = cadena(cab, 0, 100);
    const tamano = parseInt(cadena(cab, 124, 136).trim() || '0', 8);
    const tipo = String.fromCharCode(cab[156] || 0x30);
    const prefijo = cadena(cab, 345, 500);
    const datos = buf.subarray(off + 512, off + 512 + tamano);
    off += 512 + Math.ceil(tamano / 512) * 512;
    if (tipo === 'g') {
      const r = registrosPax(datos);
      if (r.comment) comentario = r.comment;
      continue;
    }
    if (tipo === 'x') {
      pax = registrosPax(datos);
      continue;
    }
    let ruta = pax.path ?? (prefijo ? `${prefijo}/${nombre}` : nombre);
    pax = {};
    if (tipo !== '0' && tipo !== '\0') continue; // solo archivos normales
    ruta = ruta.replace(/^\.\//, '');
    const corte = ruta.indexOf('/');
    if (corte < 0) continue;
    const relativa = ruta.slice(corte + 1);
    if (!relativa || relativa.includes('..')) continue;
    archivos.set(relativa, Buffer.from(datos));
  }
  return { archivos, comentario };
}

export const leerTarGz = (buf) => leerTar(gunzipSync(buf));

// ---------------------------------------------------------------------------------------------------------------------
// ZIP determinista (para subir a Shopify). Sin dependencias.
// ---------------------------------------------------------------------------------------------------------------------

const TABLA_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = TABLA_CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function crearZip(arbol, { excluir = () => false } = {}) {
  const partes = [];
  const central = [];
  let desplazamiento = 0;
  const FECHA = 0x0021; // 1980-01-01
  const HORA = 0x0000;
  for (const ruta of [...arbol.keys()].sort()) {
    if (excluir(ruta)) continue;
    const crudo = arbol.get(ruta);
    const datos = typeof crudo === 'string' ? Buffer.from(crudo, 'utf8') : crudo;
    const comprimido = deflateRawSync(datos, { level: 9 });
    const usar = comprimido.length < datos.length;
    const cuerpo = usar ? comprimido : datos;
    const nombre = Buffer.from(ruta, 'utf8');
    const crc = crc32(datos);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // nombres UTF-8
    local.writeUInt16LE(usar ? 8 : 0, 8);
    local.writeUInt16LE(HORA, 10);
    local.writeUInt16LE(FECHA, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(cuerpo.length, 18);
    local.writeUInt32LE(datos.length, 22);
    local.writeUInt16LE(nombre.length, 26);
    local.writeUInt16LE(0, 28);
    partes.push(local, nombre, cuerpo);
    const reg = Buffer.alloc(46);
    reg.writeUInt32LE(0x02014b50, 0);
    reg.writeUInt16LE(20, 4);
    reg.writeUInt16LE(20, 6);
    reg.writeUInt16LE(0x0800, 8);
    reg.writeUInt16LE(usar ? 8 : 0, 10);
    reg.writeUInt16LE(HORA, 12);
    reg.writeUInt16LE(FECHA, 14);
    reg.writeUInt32LE(crc, 16);
    reg.writeUInt32LE(cuerpo.length, 20);
    reg.writeUInt32LE(datos.length, 24);
    reg.writeUInt16LE(nombre.length, 28);
    reg.writeUInt32LE(desplazamiento, 42);
    central.push(reg, nombre);
    desplazamiento += local.length + nombre.length + cuerpo.length;
  }
  const dirCentral = Buffer.concat(central);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0);
  fin.writeUInt16LE(central.length / 2, 8);
  fin.writeUInt16LE(central.length / 2, 10);
  fin.writeUInt32LE(dirCentral.length, 12);
  fin.writeUInt32LE(desplazamiento, 16);
  return Buffer.concat([...partes, dirCentral, fin]);
}

/** Lista las entradas de un zip (para pruebas y verificación). */
export function listarZip(buf) {
  const fin = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (fin < 0) throw new ErrorCapa('zip inválido: sin directorio central');
  const total = buf.readUInt16LE(fin + 10);
  let off = buf.readUInt32LE(fin + 16);
  const entradas = [];
  for (let i = 0; i < total; i++) {
    const metodo = buf.readUInt16LE(off + 10);
    const crc = buf.readUInt32LE(off + 16);
    const tamComp = buf.readUInt32LE(off + 20);
    const tam = buf.readUInt32LE(off + 24);
    const n = buf.readUInt16LE(off + 28);
    const desplLocal = buf.readUInt32LE(off + 42);
    const nombre = buf.subarray(off + 46, off + 46 + n).toString('utf8');
    entradas.push({ nombre, metodo, crc, tamComp, tam, desplLocal });
    off += 46 + n;
  }
  return entradas;
}
