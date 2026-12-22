import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Pruebas de la migración de integraciones (webhook de pagos, configuración de Effi por tienda).
// Reusa los STUBS de Supabase de `migraciones.test.ts` leyendo ese archivo (sin editarlo ni duplicarlos).
const SUPABASE = fileURLToPath(new URL('..', import.meta.url));
const MIGRACIONES = join(SUPABASE, 'migrations');
const STUBS = readFileSync(join(SUPABASE, 'test', 'migraciones.test.ts'), 'utf8').match(/const STUBS = `([\s\S]*?)`;\n/)?.[1];
if (!STUBS) throw new Error('No se encontraron los STUBS en migraciones.test.ts');

let db: PGlite;
const dueno = '00000000-0000-0000-0000-0000000000a1';
const otro = '00000000-0000-0000-0000-0000000000a2';
const GID1 = 'gid://shopify/Order/6012345678901';

async function como<T>(userId: string | null, rol: 'authenticated' | 'anon', fn: () => Promise<T>): Promise<T> {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId ?? '']);
  await db.exec(`set role ${rol}`);
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
  }
}

describe('migración de integraciones Shopify ↔ Effi', () => {
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(STUBS!);
    for (const f of readdirSync(MIGRACIONES).filter((x) => x.endsWith('.sql')).sort()) {
      const sql = readFileSync(join(MIGRACIONES, f), 'utf8').replace(/create\s+extension\s+(if\s+not\s+exists\s+)?"?(pg_cron|pg_net)"?[^;]*;/gi, '');
      try { await db.exec(sql); } catch (e) { throw new Error(`Falló la migración ${f}: ${(e as Error).message}`); }
    }
    // El primer usuario queda como dueño (trigger app_nuevo_usuario).
    await db.query("insert into auth.users (id, email) values ($1, 'dueno@example.com'), ($2, 'otro@example.com')", [dueno, otro]);
    await db.exec(`
      insert into public.dpq_tiendas (marca, shop) values ('partyqueen', 'pq.myshopify.com'), ('dituti', 'dt.myshopify.com');
    `);
  }, 180_000);
  afterAll(async () => { await db?.close(); });

  describe('configuración de Effi por tienda', () => {
    it('trae los datos que exige orden_v, vacíos hasta que se configuren, y Colombia (47) por defecto', async () => {
      const r = await db.query<Record<string, unknown>>('select * from public.dpq_tiendas where marca = $1', ['partyqueen']);
      const t = r.rows[0]!;
      for (const c of ['effi_cliente', 'effi_centro_costos', 'effi_forma_pago_cod', 'effi_forma_pago_linea', 'effi_articulo_flete', 'effi_vendedor']) {
        expect(t, c).toHaveProperty(c, null);
      }
      expect(t.effi_pais).toBe(47);
      expect(t.effi_dias_entrega).toBe(0);
    });
    it('rechaza una fecha de entrega fuera de rango', async () => {
      await expect(db.exec("update public.dpq_tiendas set effi_dias_entrega = 90 where marca = 'dituti'")).rejects.toThrow();
    });
  });

  describe('dpq_pedidos_pagados', () => {
    it('guarda un pedido por id de Shopify: un segundo aviso no pisa lo ya procesado', async () => {
      await db.query("insert into public.dpq_pedidos_pagados (marca, shopify_id, estado) values ('partyqueen', $1, 'recibido') on conflict do nothing", [GID1]);
      await db.query("update public.dpq_pedidos_pagados set estado = 'creado', effi_orden_id = 21 where shopify_id = $1", [GID1]);
      await db.query("insert into public.dpq_pedidos_pagados (marca, shopify_id, estado) values ('partyqueen', $1, 'recibido') on conflict do nothing", [GID1]);
      const r = await db.query<{ estado: string; n: number }>("select estado, count(*) over ()::int as n from public.dpq_pedidos_pagados where shopify_id = $1", [GID1]);
      expect(r.rows).toEqual([{ estado: 'creado', n: 1 }]);
    });
    it('el mismo pedido puede existir en las dos tiendas sin chocar (la llave incluye la marca)', async () => {
      await db.query("insert into public.dpq_pedidos_pagados (marca, shopify_id, estado) values ('dituti', $1, 'recibido')", [GID1]);
      const r = await db.query<{ n: number }>('select count(*)::int as n from public.dpq_pedidos_pagados where shopify_id = $1', [GID1]);
      expect(r.rows[0]!.n).toBe(2);
    });
    it('valida el formato del id y los estados', async () => {
      await expect(db.exec("insert into public.dpq_pedidos_pagados (marca, shopify_id, estado) values ('dituti', '123', 'recibido')")).rejects.toThrow();
      await expect(db.exec("insert into public.dpq_pedidos_pagados (marca, shopify_id, estado) values ('dituti', 'gid://shopify/Order/9', 'raro')")).rejects.toThrow();
      await expect(db.exec("insert into public.dpq_pedidos_pagados (marca, shopify_id, estado) values ('otra', 'gid://shopify/Order/9', 'recibido')")).rejects.toThrow();
    });
    it('solo el dueño los ve; otros usuarios y anónimos no', async () => {
      const q = () => db.query<{ n: number }>('select count(*)::int as n from public.dpq_pedidos_pagados');
      expect((await como(dueno, 'authenticated', q)).rows[0]!.n).toBe(2);
      expect((await como(otro, 'authenticated', q)).rows[0]!.n).toBe(0);
      await expect(como(null, 'anon', q)).rejects.toThrow(/permission denied/);
    });
    it('nadie escribe desde el navegador', async () => {
      await expect(
        como(dueno, 'authenticated', () => db.exec("insert into public.dpq_pedidos_pagados (marca, shopify_id, estado) values ('dituti', 'gid://shopify/Order/5', 'creado')")),
      ).rejects.toThrow();
    });
  });

  describe('dpq_webhook_nuevo (avisos repetidos)', () => {
    const nuevo = async (id: string) => (await db.query<{ ok: boolean }>("select public.dpq_webhook_nuevo($1, 'partyqueen', 'orders/paid') as ok", [id])).rows[0]!.ok;
    it('la primera vez es nuevo y las siguientes no', async () => {
      expect(await nuevo('wh-1')).toBe(true);
      expect(await nuevo('wh-1')).toBe(false);
      expect(await nuevo('wh-1')).toBe(false);
      expect(await nuevo('wh-2')).toBe(true);
    });
    it('olvida los avisos de más de 30 días', async () => {
      await db.exec("insert into public.dpq_webhooks_vistos (webhook_id, marca, topico, recibido_en) values ('wh-viejo', 'partyqueen', 'orders/paid', now() - interval '31 days')");
      expect(await nuevo('wh-otro')).toBe(true);
      const r = await db.query<{ n: number }>("select count(*)::int as n from public.dpq_webhooks_vistos where webhook_id = 'wh-viejo'");
      expect(r.rows[0]!.n).toBe(0);
      expect(await nuevo('wh-viejo')).toBe(true);
    });
    it('solo el servidor puede usarla y nadie lee la tabla desde el navegador', async () => {
      for (const rol of ['anon', 'authenticated']) {
        const g = await db.query<{ ok: boolean }>("select has_function_privilege($1, 'public.dpq_webhook_nuevo(text, text, text)', 'execute') as ok", [rol]);
        expect(g.rows[0]!.ok, rol).toBe(false);
      }
      const s = await db.query<{ ok: boolean }>("select has_function_privilege('service_role', 'public.dpq_webhook_nuevo(text, text, text)', 'execute') as ok");
      expect(s.rows[0]!.ok).toBe(true);
      await expect(como(dueno, 'authenticated', () => db.query('select * from public.dpq_webhooks_vistos'))).rejects.toThrow(/permission denied/);
    });
    it('tiene RLS activado', async () => {
      const r = await db.query<{ relname: string; rowsecurity: boolean }>("select relname, relrowsecurity as rowsecurity from pg_class where relname in ('dpq_webhooks_vistos', 'dpq_pedidos_pagados') order by 1");
      expect(r.rows).toEqual([{ relname: 'dpq_pedidos_pagados', rowsecurity: true }, { relname: 'dpq_webhooks_vistos', rowsecurity: true }]);
    });
  });
});
