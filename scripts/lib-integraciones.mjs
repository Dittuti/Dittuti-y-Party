// Utilidades de los scripts de integración (mapa de variantes y ciudades de Effi). Sin dependencias.
// Los scripts SIMULAN por defecto: leen y muestran qué cambiaría. Solo escriben con --aplicar.

/** `--marca dituti --aplicar` → { marca: 'dituti', aplicar: true }. Las banderas sin valor quedan en true. */
export function leerArgumentos(argv) {
  const r = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`Argumento inesperado: ${a}`);
    const k = a.slice(2);
    const sig = argv[i + 1];
    if (sig === undefined || sig.startsWith('--')) r[k] = true;
    else { r[k] = sig; i++; }
  }
  return r;
}

export function exigirEntorno(nombres) {
  const faltan = nombres.filter((n) => !process.env[n]);
  if (faltan.length) throw new Error(`Faltan variables de entorno: ${faltan.join(', ')} (corre con --env-file=.env)`);
}

/** Cliente mínimo de PostgREST con la service_role. SOLO para scripts locales: esa llave nunca va en el navegador. */
export function crearSupabase(url, serviceKey) {
  const cab = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };
  const sb = async (path, init = {}) => {
    const res = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...cab, ...(init.headers ?? {}) } });
    const texto = await res.text();
    if (!res.ok) throw new Error(`supabase ${path.split('?')[0]} HTTP ${res.status}: ${texto.slice(0, 200)}`);
    return texto ? JSON.parse(texto) : null;
  };
  const rpc = (fn, args = {}) => sb(`rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });
  /** PostgREST devuelve máximo 1000 filas por petición: se pide por tandas. */
  const leerTodo = async (path) => {
    const filas = [];
    for (let desde = 0; ; desde += 1000) {
      const t = await sb(path, { headers: { Range: `${desde}-${desde + 999}`, 'Range-Unit': 'items' } });
      filas.push(...t);
      if (t.length < 1000) return filas;
    }
  };
  return { sb, rpc, leerTodo };
}

export async function subirPorLotes(sb, tabla, conflicto, filas, tamano = 200) {
  for (let i = 0; i < filas.length; i += tamano) {
    await sb(`${tabla}?on_conflict=${conflicto}`, {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify(filas.slice(i, i + tamano)),
    });
  }
}

export const linea = (t = '') => console.log(t);
