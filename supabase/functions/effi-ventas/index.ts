// effi-ventas: trae de Effi las órdenes, remisiones, facturas, movimientos de dinero y artículos para el panel. Solo lee Effi.
//
// POST /functions/v1/effi-ventas            (cabecera x-sync-token) → corrida en segundo plano, responde 202
//   ?dias=N      cuántos días releer (1 a 400). Sin él: 3, o 60 si la cuenta nunca ha traído ventas.
//   ?esperar=1   espera y devuelve el resumen (pruebas)

import { EffiClient, sincronizarVentas } from '@dpq/effi';
import { crearSupabase } from '../_shared/dpq.ts';

const { sb, rpc } = crearSupabase(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const PRESUPUESTO_MS = 100_000;
const DIAS_RECIENTES = 3;
const DIAS_ARRANQUE = 60;
const ARTICULOS_CADA_MS = 6 * 3600_000;

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

type Estado = { recurso: string; ultimo_ok: string | null };

async function correr(diasPedidos: number | null) {
  const [cuentas, claves]: [{ slug: string; tz_offset_min: number }[], { slug: string; api_key: string }[]] = await Promise.all([
    sb('effi_accounts?select=slug,tz_offset_min&activa=eq.true'), rpc('effi_get_api_keys'),
  ]);
  const resumen: Record<string, unknown> = {};
  for (const c of cuentas) {
    const apiKey = claves.find((k) => k.slug === c.slug)?.api_key;
    if (!apiKey) { resumen[c.slug] = 'sin API key'; continue; }
    const guardarEstado = (recurso: string, e: Record<string, unknown>) => sb('effi_sync_state?on_conflict=cuenta,recurso', {
      method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ cuenta: c.slug, recurso, ...e }),
    });
    try {
      const estados: Estado[] = await sb(`effi_sync_state?cuenta=eq.${c.slug}&recurso=in.(ventas,articulos)&select=recurso,ultimo_ok`);
      const ultimo = (r: string) => Date.parse(estados.find((e) => e.recurso === r)?.ultimo_ok ?? '') || 0;
      const conArticulos = Date.now() - ultimo('articulos') > ARTICULOS_CADA_MS;
      const dias = diasPedidos ?? (ultimo('ventas') ? DIAS_RECIENTES : DIAS_ARRANQUE);
      // Más despacio que el mínimo de Effi: effi-sync usa la misma llave y el límite es por llave.
      const api = new EffiClient({ apiKey, minGapMs: 800, deadline: Date.now() + PRESUPUESTO_MS });
      const r = await sincronizarVentas(api, { tzOffsetMin: c.tz_offset_min, dias, conArticulos }, {
        guardarArticulos: (filas) => rpc('dpq_guardar_articulos', { p_cuenta: c.slug, p_filas: filas }),
        guardarVentas: (filas) => rpc('dpq_guardar_ventas', { p_cuenta: c.slug, p_filas: filas }),
        guardarMovimientos: (filas) => rpc('dpq_guardar_movimientos', { p_cuenta: c.slug, p_filas: filas }),
        catalogoListo: (n) => guardarEstado('articulos', { cursor_utc: new Date().toISOString(), ultimo_ok: new Date().toISOString(), ultimo_error: null, filas_ultima: n }),
      });
      const ahora = new Date().toISOString();
      await guardarEstado('ventas', { cursor_utc: ahora, ultimo_ok: ahora, ultimo_error: null, filas_ultima: r.ordenes + r.remisiones + r.facturas });
      await guardarEstado('movimientos', { cursor_utc: ahora, ultimo_ok: ahora, ultimo_error: null, filas_ultima: r.movimientos });
      resumen[c.slug] = { dias, ...r };
    } catch (e) {
      // Lo ya guardado queda; la próxima corrida relee el mismo tramo.
      await guardarEstado('ventas', { ultimo_error: String(e).slice(0, 500) }).catch(() => {});
      resumen[c.slug] = { error: String(e) };
    }
  }
  return resumen;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { ok: false, mensaje: 'Solo POST' });
  const token = req.headers.get('x-sync-token') ?? '';
  if (!token || !(await rpc('effi_check_sync_token', { p_token: token }).catch(() => false))) return json(401, { ok: false, mensaje: 'Token inválido' });
  const url = new URL(req.url);
  const n = Math.trunc(Number(url.searchParams.get('dias')));
  const dias = n > 0 ? Math.min(n, 400) : null;
  if (url.searchParams.get('esperar') === '1') return json(200, { ok: true, resumen: await correr(dias) });
  // @ts-ignore EdgeRuntime existe en Supabase Edge Functions
  EdgeRuntime.waitUntil(correr(dias).catch((e) => console.error('effi-ventas', e)));
  return json(202, { ok: true });
});
