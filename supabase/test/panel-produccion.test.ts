import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Pruebas de la migración de panel y producción: cruce pedido ↔ guía, consultas del panel y tareas programadas.
const SUPABASE = fileURLToPath(new URL('..', import.meta.url));
const MIGRACIONES = join(SUPABASE, 'migrations');
const STUBS = readFileSync(join(SUPABASE, 'test', 'migraciones.test.ts'), 'utf8').match(/const STUBS = `([\s\S]*?)`;\n/)?.[1];
if (!STUBS) throw new Error('No se encontraron los STUBS en migraciones.test.ts');

let db: PGlite;
const dueno = '00000000-0000-0000-0000-0000000000a1';
const comercial = '00000000-0000-0000-0000-0000000000a2';
const sinPermiso = '00000000-0000-0000-0000-0000000000a3';
const gid = (n: number) => `gid://shopify/Order/${n}`;

async function como<T>(userId: string | null, rol: 'authenticated' | 'anon', fn: () => Promise<T>): Promise<T> {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId ?? '']);
  await db.exec(`set role ${rol}`);
  try { return await fn(); } finally { await db.exec('reset role'); }
}

interface Fila { marca: string; clave: string; situacion: string; guia: string | null; total: number | null; origen: string; pedido: string; error: string | null }
interface Pedidos { total: number; resumen: Record<string, number | string>[]; situaciones: Record<string, number>; filas: Fila[] }
const pedidos = async (args = '') => (await db.query<{ r: Pedidos }>(`select public.dpq_panel_pedidos(${args}) as r`)).rows[0]!.r;
const porReflejar = async (marca: string) =>
  (await db.query<{ clave: string; estado_effi: string }>('select clave, estado_effi from public.dpq_pedidos_con_estado($1)', [marca])).rows;

describe('migración de panel y producción', () => {
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(STUBS!);
    for (const f of readdirSync(MIGRACIONES).filter((x) => x.endsWith('.sql')).sort()) {
      const sql = readFileSync(join(MIGRACIONES, f), 'utf8').replace(/create\s+extension\s+(if\s+not\s+exists\s+)?"?(pg_cron|pg_net)"?[^;]*;/gi, '');
      try { await db.exec(sql); } catch (e) { throw new Error(`Falló la migración ${f}: ${(e as Error).message}`); }
    }
    await db.query("insert into auth.users (id, email) values ($1, 'dueno@example.com'), ($2, 'comercial@example.com'), ($3, 'nadie@example.com')", [dueno, comercial, sinPermiso]);
    await db.exec(`
      insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, activa) values ('PRUEBA_CO', 'Prueba', 'tienda', 'CO', 'COP', true);
      insert into public.dpq_tiendas (marca, shop, cuenta_effi, effi_sucursal, activa) values
        ('dituti', 'dt.myshopify.com', 'PRUEBA_CO', 1, true), ('partyqueen', 'pq.myshopify.com', 'PRUEBA_CO', 2, false);
      update public.app_usuarios set activo = true, rol = 'empleado' where user_id in ('${comercial}', '${sinPermiso}');
      insert into public.app_permisos (user_id, cuenta, modulos) values
        ('${comercial}', 'PRUEBA_CO', '{pedidos}'), ('${sinPermiso}', 'PRUEBA_CO', '{guias}');

      -- Orden 50 (sucursal 1) → remisión 900 → guía 1. La orden 900 NO tiene guía: su número coincide con el de la remisión ajena.
      insert into public.auto_ordenes (cuenta, sucursal, id, fecha_orden, total, orden_vigente, sucursal_remision, id_remision) values
        ('PRUEBA_CO', 1, 50, now(), 60000, true, 1, 900),
        ('PRUEBA_CO', 1, 900, now(), 45000, true, null, null),
        ('PRUEBA_CO', 2, 50, now(), 80000, true, 2, 901),
        ('PRUEBA_CO', 1, 51, now(), 30000, false, null, null);
      insert into public.effi_guias (cuenta, empresa, sucursal, id, guia, t_trans_ref, sucursal_ref, id_ref, est_guia_efficommerce, estado_efficommerce, vigente, fecha_trans) values
        ('PRUEBA_CO', 7, 1, 1, 'G-1', 4, 1, 900, 2, 'En tránsito', true, now()),
        ('PRUEBA_CO', 7, 1, 2, 'G-VIEJA', 4, 1, 900, 7, 'Cancelada por transportadora', false, now() + interval '1 hour'),
        ('PRUEBA_CO', 7, 2, 3, 'G-3', 4, 2, 901, 4, 'Entregado', true, now());
      insert into public.cod_pedidos (llave, marca, estado, shopify_id, shopify_nombre, effi_orden_id, effi_sucursal, error, intentos_effi) values
        ('llave-con-guia-001', 'dituti', 'creado', '${gid(1)}', '#1001', 50, 1, null, 0),
        ('llave-sin-guia-001', 'dituti', 'creado', '${gid(2)}', '#1002', 900, null, null, 0),
        ('llave-pendiente-01', 'dituti', 'effi_pendiente', '${gid(3)}', '#1003', null, null, null, 1),
        ('llave-revisar-0001', 'dituti', 'effi_pendiente', '${gid(4)}', '#1004', null, null, 'Ciudad sin cruce', 0),
        ('llave-anulada-0001', 'dituti', 'creado', '${gid(5)}', '#1005', 51, 1, null, 0);
      insert into public.dpq_pedidos_pagados (marca, shopify_id, shopify_nombre, estado, motivo, effi_orden_id, effi_sucursal) values
        ('partyqueen', '${gid(1)}', '#2001', 'creado', null, 50, 2),
        ('partyqueen', '${gid(2)}', '#2002', 'omitido', 'contraentrega', null, null);
    `);
  }, 180_000);
  afterAll(async () => { await db?.close(); });

  describe('cruce pedido ↔ guía', () => {
    it('sigue orden → remisión → guía y no confunde el número de la orden con el de una remisión', async () => {
      expect(await porReflejar('dituti')).toEqual([{ clave: 'llave-con-guia-001', estado_effi: 'EN_TRANSITO' }]);
    });
    it('incluye los pagados en línea', async () => {
      expect(await porReflejar('partyqueen')).toEqual([{ clave: gid(1), estado_effi: 'ENTREGADO' }]);
    });
    it('lo ya reflejado no se repite hasta que la guía cambia de estado', async () => {
      await db.query("select public.dpq_marcar_reflejado('dituti', 'contraentrega', 'llave-con-guia-001', 'EN_TRANSITO')");
      expect(await porReflejar('dituti')).toEqual([]);
      await db.exec("update public.effi_guias set est_guia_efficommerce = 3 where guia = 'G-1'");
      expect(await porReflejar('dituti')).toEqual([{ clave: 'llave-con-guia-001', estado_effi: 'NOVEDAD' }]);
      await db.exec("update public.effi_guias set est_guia_efficommerce = 2 where guia = 'G-1'");
    });
    it('marcar en una marca no toca el pedido con el mismo id de la otra', async () => {
      await db.query("select public.dpq_marcar_reflejado('dituti', 'en_linea', $1, 'ENTREGADO')", [gid(1)]);
      expect(await porReflejar('partyqueen')).toHaveLength(1);
      await expect(db.query("select public.dpq_marcar_reflejado('dituti', 'otro', 'x', 'ENTREGADO')")).rejects.toThrow(/Origen/);
    });
  });

  describe('detalle de un pedido', () => {
    const detalle = async (clave: string) =>
      (await db.query<{ r: (Fila & { lineas: { producto: string; valor: number }[]; historial: { estado: string }[] }) | null }>('select public.dpq_panel_pedido($1) as r', [clave])).rows[0]!.r;
    it('trae la misma fila de la lista, los productos de su orden y el recorrido de la guía', async () => {
      await db.exec('begin');
      try {
        await db.exec(`
          insert into public.dpq_ventas (cuenta, tipo, sucursal, id, fecha, vigente, total) values
            ('PRUEBA_CO', 'orden', 1, 50, now(), true, 60000), ('PRUEBA_CO', 'orden', 2, 50, now(), true, 80000);
          insert into public.dpq_ventas_lineas (cuenta, tipo, sucursal, venta_id, linea, articulo, descripcion, cantidad, valor) values
            ('PRUEBA_CO', 'orden', 1, 50, 1, 9, 'Cepillo', 2, 60000), ('PRUEBA_CO', 'orden', 2, 50, 1, 8, 'De la otra sucursal', 1, 80000);
          insert into public.effi_guia_estados (cuenta, empresa, sucursal, id_guia, fecha_hist_est, guia_inicial_adicional, est_guia_new, guia, estado_new) values
            ('PRUEBA_CO', 7, 1, 1, now(), true, 2, 'G-1', 'En tránsito'), ('PRUEBA_CO', 7, 1, 1, now() - interval '1 day', true, 1, 'G-1', 'Generada');`);
        const d = (await como(dueno, 'authenticated', () => detalle('llave-con-guia-001')))!;
        const enLista = (await como(dueno, 'authenticated', () => pedidos())).filas.find((x) => x.pedido === '#1001');
        expect(d).toMatchObject({ ...enLista });
        expect(d.lineas.map((l) => [l.producto, l.valor])).toEqual([['Cepillo', 60000]]);
        expect(d.historial.map((h) => h.estado)).toEqual(['Generada', 'En tránsito']);
      } finally { await db.exec('rollback'); }
    });
    it('encuentra los pagados en línea por el número de Shopify y los que no tienen número de pedido', async () => {
      expect((await como(dueno, 'authenticated', () => detalle('1')))!.pedido).toBe('#2001');
      await db.exec('begin');
      try {
        await db.exec("update public.cod_pedidos set shopify_nombre = null where llave = 'llave-sin-guia-001'");
        expect((await como(dueno, 'authenticated', () => detalle('llave-sin-guia-001')))!.situacion).toBe('sin_guia');
      } finally { await db.exec('rollback'); }
    });
    it('sin permiso o con una clave que no existe no devuelve nada, y anónimo no la llama', async () => {
      expect((await como(comercial, 'authenticated', () => detalle('llave-con-guia-001')))!.pedido).toBe('#1001');
      expect(await como(sinPermiso, 'authenticated', () => detalle('llave-con-guia-001'))).toBeNull();
      expect(await como(dueno, 'authenticated', () => detalle('no-existe'))).toBeNull();
      await expect(como(null, 'anon', () => detalle('llave-con-guia-001'))).rejects.toThrow(/permission denied/);
    });
    it('la última lectura pide sesión, y nadie puede preguntar desde afuera si falta el dueño', async () => {
      await expect(como(null, 'anon', () => db.query('select public.app_ultimo_sync()'))).rejects.toThrow(/permission denied/);
      expect((await db.query("select 1 from pg_proc where proname = 'app_hay_owner'")).rows).toHaveLength(0);
    });
  });

  describe('casos que se quedaban atascados', () => {
    const enPrueba = async (fn: () => Promise<void>) => { await db.exec('begin'); try { await fn(); } finally { await db.exec('rollback'); } };
    const situacion = async (pedido: string) => {
      const f = (await como(dueno, 'authenticated', () => pedidos("p_desde => '2020-01-01'"))).filas.find((x) => x.pedido === pedido)!;
      return [f.situacion, f.error];
    };
    it('un contraentrega de Releasit sale como contraentrega y se puede marcar como reflejado', () => enPrueba(async () => {
      await db.query("update public.dpq_pedidos_pagados set medio_pago = 'contraentrega' where shopify_id = $1", [gid(1)]);
      const { rows } = await db.query<{ origen: string; clave: string }>("select origen, clave from public.dpq_pedidos_con_estado('partyqueen')");
      expect(rows).toEqual([{ origen: 'contraentrega', clave: gid(1) }]);
      await db.query("select public.dpq_reflejo_fallido('partyqueen', 'contraentrega', $1)", [gid(1)]);
      expect((await db.query('select 1 from public.dpq_pedidos_pagados where reflejo_fallido_en is not null')).rows).toHaveLength(1);
      await db.query("select public.dpq_marcar_reflejado('partyqueen', 'contraentrega', $1, 'ENTREGADO')", [gid(1)]);
      expect(await porReflejar('partyqueen')).toEqual([]);
    }));
    it('con el recaudo pagado la guía cuenta como entregada aunque Effi no haya movido el estado', () => enPrueba(async () => {
      await db.exec("update public.effi_guias set fecha_recaudo = now() where guia = 'G-1'");
      expect(await porReflejar('dituti')).toEqual([{ clave: 'llave-con-guia-001', estado_effi: 'ENTREGADO' }]);
      expect(await situacion('#1001')).toEqual(['entregado', null]);
    }));
    it('un pedido que falla pasa al final de la fila y, al lograrse, sale de ella', () => enPrueba(async () => {
      await db.exec(`
        update public.cod_pedidos set estado_reflejado = null;
        update public.effi_guias set ultimo_cambio_estado = now() - interval '2 days' where guia = 'G-1';
        insert into public.auto_ordenes (cuenta, sucursal, id, fecha_orden, orden_vigente, sucursal_remision, id_remision) values ('PRUEBA_CO', 1, 60, now(), true, 1, 960);
        insert into public.effi_guias (cuenta, empresa, sucursal, id, guia, t_trans_ref, sucursal_ref, id_ref, est_guia_efficommerce, vigente, ultimo_cambio_estado) values
          ('PRUEBA_CO', 7, 1, 60, 'G-60', 4, 1, 960, 4, true, now());
        insert into public.cod_pedidos (llave, marca, estado, shopify_id, effi_orden_id, effi_sucursal) values ('llave-nueva-00060', 'dituti', 'creado', '${gid(60)}', 60, 1);`);
      const claves = async () => (await porReflejar('dituti')).map((x) => x.clave);
      expect(await claves()).toEqual(['llave-con-guia-001', 'llave-nueva-00060']);
      await db.query("select public.dpq_reflejo_fallido('dituti', 'contraentrega', 'llave-con-guia-001')");
      expect(await claves()).toEqual(['llave-nueva-00060', 'llave-con-guia-001']);
      await db.query("select public.dpq_marcar_reflejado('dituti', 'contraentrega', 'llave-con-guia-001', 'EN_TRANSITO')");
      expect(await claves()).toEqual(['llave-nueva-00060']);
    }));
    it('pide releer los días de órdenes viejas sin remisión, y no las anuladas ni las que ya la tienen', () => enPrueba(async () => {
      const dias = async () => (await db.query<{ d: string }>("select d::text from public.dpq_dias_sin_remision('PRUEBA_CO') d")).rows.map((x) => x.d);
      const antes = "(date_trunc('month', now() at time zone 'America/Bogota') - interval '3 days 12 hours') at time zone 'America/Bogota'";
      expect(await dias()).toEqual([]);
      await db.exec(`update public.auto_ordenes set fecha_orden = ${antes}; update public.cod_pedidos set creado_en = ${antes};`);
      const esperado = (await db.query<{ d: string }>(`select (${antes} at time zone 'America/Bogota')::date::text as d`)).rows[0]!.d;
      expect(await dias()).toEqual([esperado]);
      await db.exec('update public.auto_ordenes set id_remision = 999 where sucursal = 1 and id = 900');
      expect(await dias()).toEqual([]);
    }));
    it('«por enviar» solo si de verdad se va a reintentar', () => enPrueba(async () => {
      expect(await situacion('#1003')).toEqual(['por_enviar', null]);
      await db.exec("update public.cod_pedidos set creado_en = now() - interval '15 days' where shopify_nombre = '#1003'");
      expect(await situacion('#1003')).toEqual(['revisar', expect.stringContaining('14 días')]);
      await db.exec("update public.cod_pedidos set creado_en = now() where shopify_nombre = '#1003'; update public.dpq_tiendas set activa = false");
      expect(await situacion('#1003')).toEqual(['revisar', expect.stringContaining('apagada')]);
    }));
    it('una orden que dejó de estar vigente por pasar a remisión no es una orden anulada', () => enPrueba(async () => {
      await db.exec('update public.auto_ordenes set orden_vigente = false where sucursal = 1 and id = 50');
      expect((await situacion('#1001'))[0]).toBe('en_transito');
    }));
  });

  describe('pedidos en el panel', () => {
    it('clasifica cada pedido y deja fuera los omitidos', async () => {
      const r = await como(dueno, 'authenticated', () => pedidos());
      expect(Object.fromEntries(r.filas.map((f) => [f.pedido, f.situacion]))).toEqual({
        '#1001': 'en_transito', '#1002': 'sin_guia', '#1003': 'por_enviar', '#1004': 'revisar', '#1005': 'anulada', '#2001': 'entregado',
      });
      expect(r.total).toBe(6);
      expect(r.situaciones).toMatchObject({ revisar: 1, entregado: 1 });
    });
    it('resume por marca y no suma el valor de las órdenes anuladas', async () => {
      const r = await como(dueno, 'authenticated', () => pedidos());
      expect(r.resumen).toMatchObject([
        { marca: 'dituti', pedidos: 5, contraentrega: 5, en_linea: 0, valor: 105000 },
        { marca: 'partyqueen', pedidos: 1, contraentrega: 0, en_linea: 1, entregados: 1, valor: 80000 },
      ]);
    });
    it('filtra por marca, situación, búsqueda y fechas, y pagina', async () => {
      await como(dueno, 'authenticated', async () => {
        expect((await pedidos("p_marca => 'partyqueen'")).total).toBe(1);
        expect((await pedidos("p_situacion => 'revisar'")).filas.map((f) => f.error)).toEqual(['Ciudad sin cruce']);
        expect((await pedidos("p_buscar => 'g-1'")).filas.map((f) => f.pedido)).toEqual(['#1001']);
        expect((await pedidos("p_buscar => '%'")).total).toBe(0);
        expect((await pedidos("p_desde => '2020-01-01', p_hasta => '2020-01-31'")).total).toBe(0);
        const p2 = await pedidos('p_pagina => 2');
        expect([p2.total, p2.filas.length]).toEqual([6, 0]);
      });
    });
    it('exige el módulo pedidos; anónimos no entran', async () => {
      expect((await como(comercial, 'authenticated', () => pedidos())).total).toBe(6);
      expect((await como(sinPermiso, 'authenticated', () => pedidos())).total).toBe(0);
      await expect(como(null, 'anon', () => pedidos())).rejects.toThrow(/permission denied/);
    });
  });

  it('dice de qué tienda salió cada guía a quien ve pedidos o novedades', async () => {
    const q = async () => (await db.query<{ r: unknown }>("select public.dpq_marcas_de_guias('PRUEBA_CO') as r")).rows[0]!.r;
    expect(await como(comercial, 'authenticated', q)).toEqual([
      { guia: 'G-1', marca: 'dituti', pedido: '#1001' }, { guia: 'G-3', marca: 'partyqueen', pedido: '#2001' },
    ]);
    expect(await como(sinPermiso, 'authenticated', q)).toEqual([]);
  });

  it('el feed de cambios trae todas las columnas que pide el panel', async () => {
    const feed = readFileSync(join(SUPABASE, '..', 'apps/panel/src/components/feed.tsx'), 'utf8');
    const columnas = [feed.match(/\.select\("([^"]+)"\)/)![1]!, ...[...feed.matchAll(/q\.(?:in|gte)\("([^"]+)"/g)].map((m) => m[1]!)];
    await expect(db.query(`select ${columnas.join(',')} from public.v_feed_estados limit 1`)).resolves.toBeDefined();
  });

  it('configurar-tiendas.sql: deja las tiendas apagadas, se puede repetir y no pisa lo que no se llena', async () => {
    const script = readFileSync(join(SUPABASE, 'scripts', 'configurar-tiendas.sql'), 'utf8');
    const llenar = (c: Record<string, string>) => Object.entries(c).reduce((s, [k, v]) => {
      const r = s.replace(new RegExp(`(  ${k}\\s+\\w+\\s*:= )(null|'[^']*')`), (_, a) => `${a}${v}`);
      if (r === s) throw new Error(`El script no tiene ${k}`);
      return r;
    }, script);
    const url = "'https://abcdefghijklmnopqrst.supabase.co'";
    const leer = async () => (await db.query<Record<string, unknown>>(
      "select marca, shop, activa, cuenta_effi, effi_bodega, effi_cliente, envio_valor, envio_gratis_desde from public.dpq_tiendas where marca = 'dituti'")).rows[0]!;
    await db.exec('begin');
    try {
      await db.exec('truncate public.dpq_tiendas cascade');
      await db.exec(llenar({ v_proyecto: url, v_cuenta: "'PRUEBA_CO'", v_shop_dituti: "'nueva.myshopify.com'", v_bodega: '3', v_cliente: '77', v_envio_valor: '12000', v_envio_gratis_desde: '150000' }));
      expect(await leer()).toEqual({ marca: 'dituti', shop: 'nueva.myshopify.com', activa: false, cuenta_effi: 'PRUEBA_CO', effi_bodega: 3, effi_cliente: 77, envio_valor: 12000, envio_gratis_desde: 150000 });
      await db.exec(llenar({ v_proyecto: url, v_cuenta: "'PRUEBA_CO'", v_shop_dituti: "'nueva.myshopify.com'", v_bodega: '4', v_envio_gratis_desde: '0' }));
      expect(await leer()).toMatchObject({ effi_bodega: 4, effi_cliente: 77, envio_valor: 12000, envio_gratis_desde: null });
      expect((await db.query<{ u: string }>('select public.effi_functions_url() u')).rows[0]!.u).toBe('https://abcdefghijklmnopqrst.supabase.co/functions/v1/');
    } finally { await db.exec('rollback'); }
    await expect(db.exec(script)).rejects.toThrow(/v_proyecto/);
    await expect(db.exec(llenar({ v_proyecto: url, v_cuenta: "'NO_HAY_CO'", v_shop_dituti: "'x.myshopify.com'" }))).rejects.toThrow(/conectar-cuenta-effi/);
    await expect(db.exec(llenar({ v_proyecto: url, v_cuenta: "'PRUEBA_CO'", v_shop_dituti: "'dituti.com'" }))).rejects.toThrow(/myshopify/);
  });

  describe('tiendas y LucidBot', () => {
    const tiendas = async () => (await db.query<{ r: Record<string, unknown>[] }>('select public.dpq_panel_tiendas() as r')).rows[0]!.r;
    it('el dueño ve qué falta; los demás solo la marca y el enlace', async () => {
      const d = await como(dueno, 'authenticated', tiendas);
      expect(d.map((t) => t.marca)).toEqual(['dituti', 'partyqueen']);
      expect(d[0]).toMatchObject({ api_key: false, variantes: 0, shop: 'dt.myshopify.com' });
      expect(d[0]!.falta).toContain('effi_bodega');
      expect(d[0]!.falta).not.toContain('effi_sucursal');
      const c = await como(comercial, 'authenticated', tiendas);
      expect(Object.keys(c[0]!).sort()).toEqual(['activa', 'lucidbot_url', 'marca', 'shop']);
      expect(await como(sinPermiso, 'authenticated', tiendas)).toEqual([]);
    });
    it('solo el dueño guarda el enlace, y solo https', async () => {
      const guardar = (url: string) => db.query("select public.dpq_lucidbot_guardar('dituti', $1)", [url]);
      await expect(como(comercial, 'authenticated', () => guardar('https://ejemplo.com'))).rejects.toThrow(/Solo el dueño/);
      await expect(como(dueno, 'authenticated', () => guardar('javascript:alert(1)'))).rejects.toThrow();
      await como(dueno, 'authenticated', () => guardar(' https://ejemplo.com/bandeja '));
      expect((await como(dueno, 'authenticated', tiendas))[0]!.lucidbot_url).toBe('https://ejemplo.com/bandeja');
      await como(dueno, 'authenticated', () => guardar(''));
      expect((await como(dueno, 'authenticated', tiendas))[0]!.lucidbot_url).toBeNull();
    });
  });

  it('las funciones internas son solo del servidor', async () => {
    for (const f of ['dpq_pedidos_base()', 'dpq_pedidos_con_estado(text, int)', 'dpq_marcar_reflejado(text, text, text, text)', 'dpq_reflejo_fallido(text, text, text)', 'dpq_dias_sin_remision(text)']) {
      for (const rol of ['anon', 'authenticated']) {
        const r = await db.query<{ ok: boolean }>("select has_function_privilege($1, $2, 'execute') as ok", [rol, `public.${f}`]);
        expect(r.rows[0]!.ok, `${rol} ${f}`).toBe(false);
      }
    }
  });

  it('programa tiendas-sync y quita lo que el contrato no incluye', async () => {
    const jobs = (await db.query<{ jobname: string; schedule: string; command: string }>('select jobname, schedule, command from cron.job')).rows;
    const nombres = jobs.map((j) => j.jobname);
    const sync = jobs.find((j) => j.jobname === 'tiendas-sync')!;
    expect(sync.schedule).toBe('*/5 * * * *');
    expect(sync.command).toContain("'Bearer '");
    await db.exec(sync.command); // el SQL del cron es válido y, sin URL en Vault, no llama a nadie
    for (const j of ['auto-convertir', 'proveeduria-30min', 'proveeduria-ventas-10min', 'meta-gasto-hora', 'trm-diaria']) expect(nombres).not.toContain(j);
    for (const j of ['effi-sync', 'auto-vigilancia', 'auto-vigilancia-mes', 'effi-novedades-hora']) expect(nombres).toContain(j);
  });
});
