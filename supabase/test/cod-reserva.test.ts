import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Reserva de la llave del formulario contraentrega (cod_reservar): un solo envío gana aunque lleguen juntos.
const SUPABASE = fileURLToPath(new URL('..', import.meta.url));
const MIGRACIONES = join(SUPABASE, 'migrations');
const STUBS = readFileSync(join(SUPABASE, 'test', 'migraciones.test.ts'), 'utf8').match(/const STUBS = `([\s\S]*?)`;\n/)?.[1];
if (!STUBS) throw new Error('No se encontraron los STUBS en migraciones.test.ts');

let db: PGlite;
const reservar = async (llave: string) =>
  (await db.query<{ r: boolean }>("select public.cod_reservar($1, 'dituti') as r", [llave])).rows[0]!.r;

describe('cod_reservar', () => {
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(STUBS!);
    for (const f of readdirSync(MIGRACIONES).filter((x) => x.endsWith('.sql')).sort()) {
      const sql = readFileSync(join(MIGRACIONES, f), 'utf8').replace(/create\s+extension\s+(if\s+not\s+exists\s+)?"?(pg_cron|pg_net)"?[^;]*;/gi, '');
      try { await db.exec(sql); } catch (e) { throw new Error(`Falló la migración ${f}: ${(e as Error).message}`); }
    }
    await db.exec(`
      insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, activa) values ('PRUEBA_CO', 'Prueba', 'tienda', 'CO', 'COP', true);
      insert into public.dpq_tiendas (marca, shop, cuenta_effi, activa) values ('dituti', 'dt.myshopify.com', 'PRUEBA_CO', true);
    `);
  });
  afterAll(async () => { await db.close(); });

  it('la primera reserva gana y la segunda espera', async () => {
    expect(await reservar('llave-reserva-0001')).toBe(true);
    expect(await reservar('llave-reserva-0001')).toBe(false);
  });

  it('un intento que falló de verdad se puede reintentar; uno con pedido en Shopify no', async () => {
    await reservar('llave-reserva-0002');
    await db.exec("update public.cod_pedidos set error = 'Shopify caído' where llave = 'llave-reserva-0002'");
    expect(await reservar('llave-reserva-0002')).toBe(true);
    await db.exec("update public.cod_pedidos set estado = 'creado', shopify_id = 'gid://shopify/Order/1', error = null where llave = 'llave-reserva-0002'");
    expect(await reservar('llave-reserva-0002')).toBe(false);
  });

  it('una reserva de más de 2 minutos se retoma', async () => {
    await reservar('llave-reserva-0003');
    await db.exec("update public.cod_pedidos set actualizado_en = now() - interval '3 minutes' where llave = 'llave-reserva-0003'");
    expect(await reservar('llave-reserva-0003')).toBe(true);
  });

  it('nadie la llama desde el navegador', async () => {
    const r = await db.query<{ anon: boolean; aut: boolean }>(
      "select has_function_privilege('anon', 'public.cod_reservar(text, text)', 'execute') as anon, has_function_privilege('authenticated', 'public.cod_reservar(text, text)', 'execute') as aut");
    expect(r.rows[0]).toEqual({ anon: false, aut: false });
  });
});
