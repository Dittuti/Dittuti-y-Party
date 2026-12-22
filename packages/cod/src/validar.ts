import { DEPARTAMENTOS } from './departamentos.ts';

// Validación del formulario de contraentrega. Lo que manda el navegador NO es confiable:
// aquí solo se aceptan datos de contacto, dirección y variantes con cantidades. Los precios los pone el servidor.

export interface EntradaFormulario {
  llave: string;
  marca: string;
  nombre: string;
  apellido: string;
  telefono: string;
  email?: string;
  departamento: string;
  ciudad: string;
  direccion: string;
  indicaciones?: string;
  lineas: { variantId: string; cantidad: number }[];
  atribucion?: Record<string, string>;
  /** Campo trampa: los humanos no lo ven; si viene lleno es un bot. */
  sitio_web?: string;
}

export type ResultadoValidacion<T> = { ok: true; datos: T } | { ok: false; errores: Record<string, string> };

const limpio = (v: unknown, max = 120) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** Celular colombiano: 10 dígitos que empiezan por 3. Acepta +57, espacios y guiones. */
export function normalizarCelular(v: string): string | null {
  let d = v.replace(/[^\d]/g, '');
  if (d.length === 12 && d.startsWith('57')) d = d.slice(2);
  return /^3\d{9}$/.test(d) ? d : null;
}

const ATRIBUCION_PERMITIDA = /^(utm_(source|medium|campaign|content|term)|fbclid|ttclid|gclid)$/;
const MAX_LINEAS = 10;
const MAX_CANTIDAD = 10;

export function validarFormulario(entrada: unknown): ResultadoValidacion<Omit<EntradaFormulario, 'sitio_web'> & { marca: 'dituti' | 'partyqueen' }> {
  const e = (entrada ?? {}) as Record<string, unknown>;
  const errores: Record<string, string> = {};

  if (limpio(e.sitio_web)) return { ok: false, errores: { _: 'rechazado' } };

  const llave = limpio(e.llave, 64);
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(llave)) errores.llave = 'Falta la llave del formulario';

  const marca = limpio(e.marca, 20);
  if (marca !== 'dituti' && marca !== 'partyqueen') errores.marca = 'Marca desconocida';

  const nombre = limpio(e.nombre, 60);
  const apellido = limpio(e.apellido, 60);
  if (nombre.length < 2) errores.nombre = 'Escribe tu nombre';
  if (apellido.length < 2) errores.apellido = 'Escribe tu apellido';

  const telefono = normalizarCelular(limpio(e.telefono, 20));
  if (!telefono) errores.telefono = 'Escribe un celular de 10 dígitos que empiece por 3';

  const email = limpio(e.email, 120).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errores.email = 'Revisa el correo';

  const departamento = limpio(e.departamento, 4).toUpperCase();
  if (!DEPARTAMENTOS[departamento]) errores.departamento = 'Elige el departamento';

  const ciudad = limpio(e.ciudad, 60);
  if (ciudad.length < 3) errores.ciudad = 'Escribe la ciudad o municipio';

  const direccion = limpio(e.direccion, 150);
  if (direccion.length < 6 || !/\d/.test(direccion)) errores.direccion = 'Escribe la dirección completa, con número';

  const indicaciones = limpio(e.indicaciones, 150);

  const lineasCrudas = Array.isArray(e.lineas) ? e.lineas.slice(0, MAX_LINEAS + 1) : [];
  const lineas: { variantId: string; cantidad: number }[] = [];
  for (const l of lineasCrudas as Record<string, unknown>[]) {
    const id = limpio(l?.variantId, 80);
    const variantId = /^\d+$/.test(id) ? `gid://shopify/ProductVariant/${id}` : id;
    const cantidad = Number(l?.cantidad);
    if (!/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(variantId) || !Number.isInteger(cantidad) || cantidad < 1 || cantidad > MAX_CANTIDAD) {
      errores.lineas = 'Producto o cantidad inválidos';
      break;
    }
    lineas.push({ variantId, cantidad });
  }
  if (!lineas.length) errores.lineas = 'Elige al menos un producto';
  if (lineasCrudas.length > MAX_LINEAS) errores.lineas = `Máximo ${MAX_LINEAS} productos por pedido`;

  const atribucion: Record<string, string> = {};
  if (e.atribucion && typeof e.atribucion === 'object') {
    for (const [k, v] of Object.entries(e.atribucion as Record<string, unknown>)) {
      if (ATRIBUCION_PERMITIDA.test(k)) atribucion[k] = limpio(v, 200);
    }
  }

  if (Object.keys(errores).length) return { ok: false, errores };
  return {
    ok: true,
    datos: {
      llave, marca: marca as 'dituti' | 'partyqueen', nombre, apellido, telefono: telefono!, email: email || undefined,
      departamento, ciudad, direccion, indicaciones: indicaciones || undefined, lineas, atribucion,
    },
  };
}
