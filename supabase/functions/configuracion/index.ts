// configuracion: conecta Effi desde la pantalla Conexiones. Solo el dueño, con su sesión.
// La llave se prueba contra Effi antes de guardarla cifrada en Vault; nunca se devuelve ni se escribe en los registros.
//
// POST /functions/v1/configuracion   (Authorization: Bearer <sesión del usuario>)   { llave }

import { crearSupabase } from '../_shared/dpq.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const { rpc } = crearSupabase(SUPABASE_URL, SERVICE_KEY);
const EFFI_API = Deno.env.get('EFFI_API_BASE') ?? 'https://effi.com.co/api';
// Lo mínimo que la llave debe poder consultar para que Ventas funcione.
const CONSULTAS = [['articulo', 'artículos'], ['orden_v', 'órdenes de venta'], ['remision_v', 'remisiones de venta']] as const;

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'content-type, apikey, authorization, x-client-info',
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

/** Error que se le puede mostrar al dueño tal cual. */
class Aviso extends Error {}

// app_es_owner corre con la sesión de quien llama, no con la llave de servicio.
async function esDueno(sesion: string) {
  if (!/^Bearer \S+$/i.test(sesion)) return false;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/app_es_owner`, {
    method: 'POST', headers: { apikey: SERVICE_KEY, Authorization: sesion, 'Content-Type': 'application/json' }, body: '{}',
  });
  return res.ok && (await res.json()) === true;
}

async function probar(llave: string) {
  for (const [ruta, nombre] of CONSULTAS) {
    const res = await fetch(`${EFFI_API}/${ruta}?por_pagina=1&pagina=1`, {
      headers: { Authorization: `Bearer ${llave}`, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000),
    }).catch(() => { throw new Aviso('Effi no respondió. Intenta de nuevo en un momento.'); });
    const crudo = await res.text();
    if (res.status === 401) throw new Aviso('Effi rechazó la llave. Revisa que esté completa y vigente.');
    if (res.status === 403) throw new Aviso(`La llave no puede consultar ${nombre}. Dale ese permiso al usuario en Effi.`);
    if (!res.ok || !/^\s*\{\s*"ok"\s*:\s*true/.test(crudo)) throw new Aviso(`Effi no aceptó la consulta de ${nombre} (código ${res.status}).`);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json(405, { ok: false, mensaje: 'Solo POST' });
  try {
    if (!(await esDueno(req.headers.get('authorization') ?? ''))) return json(403, { ok: false, mensaje: 'Solo el dueño puede cambiar las conexiones.' });
    const cuerpo = await req.json().catch(() => null);
    const llave = typeof cuerpo?.llave === 'string' ? cuerpo.llave.trim() : '';
    if (llave.length < 20 || /\s/.test(llave)) throw new Aviso('Esa llave no parece completa. Cópiala de nuevo desde Effi.');
    await probar(llave);
    await rpc('dpq_conectar_effi', { p_llave: llave });
    return json(200, { ok: true, mensaje: 'Effi quedó conectado. Las ventas de los últimos 60 días llegan en unos minutos.' });
  } catch (e) {
    if (e instanceof Aviso) return json(400, { ok: false, mensaje: e.message });
    console.error('configuracion', (e as Error).message);
    return json(500, { ok: false, mensaje: 'No se pudo guardar la llave. Intenta de nuevo.' });
  }
});
