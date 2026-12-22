import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Pruebas de la migración de ventas: reparto por marca, órdenes por despachar, permisos y conexión de Effi.
const SUPABASE = fileURLToPath(new URL('..', import.meta.url));
const MIGRACIONES = join(SUPABASE, 'migrations');
const STUBS = readFileSync(join(SUPABASE, 'test', 'migraciones.test.ts'), 'utf8').match(/const STUBS = `([\s\S]*?)`;\n/)?.[1];
if (!STUBS) throw new Error('No se encontraron los STUBS en migraciones.test.ts');

let db: PGlite;
const [dueno, total, comercial, sinModulo, pendiente] = [1, 2, 3, 4, 5].map((n) => `00000000-0000-0000-0000-0000000000b${n}`) as [string, string, string, string, string];

async function como<T>(userId: string | null, rol: 'authenticated' | 'anon' | 'service_role', fn: () => Promise<T>): Promise<T> {
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [userId ?? '']);
  await db.exec(`set role ${rol}`);
  try { return await fn(); } finally { await db.exec('reset role'); }
}
interface Panel {
  total: { ventas: number; valor: number; unidades: number }; anterior: { ventas: number; valor: number }; anuladas: number;
  marcas: { marca: string; ventas: number; valor: number; unidades: number }[]; dias: { dia: string; marca: string; valor: number }[];
  productos: { articulo: number; producto: string; marca: string; valor: number }[]; por_despachar: { ordenes: number; valor: number };
  filas: { id: number; valor: number; total: number; marcas: string[] }[];
}
const panel = (marca: string | null = null, desde = '2026-12-01', hasta = '2026-12-20', pagina = 1) => async () =>
  (await db.query<{ r: Panel }>('select public.dpq_panel_ventas($1, $2, $3, $4) as r', [marca, desde, hasta, pagina])).rows[0]!.r;

const venta = (tipo: string, id: number, fecha: string, lineas: [number, number, number][], extra = {}) => ({
  tipo, sucursal: 1, id, fecha, estado: 'Generada', vigente: true, canal: null, total: lineas.reduce((a, l) => a + l[2], 0), remision_sucursal: null, remision_id: null,
  lineas: lineas.map(([articulo, cantidad, valor], i) => ({ linea: i + 1, articulo, descripcion: `Línea ${articulo}`, cantidad, valor })), ...extra,
});
const guardar = (filas: unknown[]) => como(null, 'service_role', () => db.query("select public.dpq_guardar_ventas('PAMT_CO', $1)", [JSON.stringify(filas)]));

describe('migración de ventas', () => {
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(STUBS!);
    for (const f of readdirSync(MIGRACIONES).filter((x) => x.endsWith('.sql')).sort()) {
      const sql = readFileSync(join(MIGRACIONES, f), 'utf8').replace(/create\s+extension\s+(if\s+not\s+exists\s+)?"?(pg_cron|pg_net)"?[^;]*;/gi, '');
      try { await db.exec(sql); } catch (e) { throw new Error(`Falló la migración ${f}: ${(e as Error).message}`); }
    }
    for (const u of [dueno, total, comercial, sinModulo, pendiente]) await db.query('insert into auth.users (id, email) values ($1, $2)', [u, `${u.slice(-2)}@example.com`]);
    await como(null, 'service_role', () => db.query("select public.dpq_conectar_effi('llave-de-prueba-0123456789')"));
    await db.exec(`
      update public.app_usuarios set activo = true, rol = 'socio', sociedades = array['Principal'] where user_id = '${total}';
      update public.app_usuarios set activo = true, rol = 'empleado' where user_id in ('${comercial}', '${sinModulo}');
      insert into public.app_permisos (user_id, cuenta, modulos) values ('${comercial}', 'PAMT_CO', '{pedidos,novedades}'), ('${sinModulo}', 'PAMT_CO', '{guias}');`);
    await como(null, 'service_role', () => db.query("select public.dpq_guardar_articulos('PAMT_CO', $1)", [JSON.stringify([
      { id: 1, descripcion: 'Cepillo', referencia: 'C1', marca_effi: 'DITTUTI', stock: 5, vigente: true },
      { id: 2, descripcion: 'Base', referencia: 'B1', marca_effi: ' party queen ', stock: 0, vigente: true },
      { id: 3, descripcion: 'Collar', referencia: null, marca_effi: 'PETS N PALS', stock: 1, vigente: true },
      { id: 4, descripcion: 'Flete', referencia: null, marca_effi: null, stock: null, vigente: true }])]));
    await guardar([
      venta('remision', 10, '2026-12-10T15:00:00Z', [[1, 2, 100]]),
      venta('remision', 11, '2026-12-11T15:00:00Z', [[1, 1, 60], [2, 1, 40], [4, 1, 10]]), // mixta, con flete sin marca
      venta('remision', 12, '2026-12-12T15:00:00Z', [[2, 3, 300]], { vigente: false }), // anulada
      venta('remision', 13, '2026-12-13T15:00:00Z', [[3, 1, 50]]),
      venta('remision', 14, '2026-12-21T03:00:00Z', [[2, 1, 7]]), // 20 de diciembre a las 10 p. m. en Colombia
      venta('remision', 15, '2026-11-20T15:00:00Z', [[1, 1, 80]]), // período anterior
      venta('orden', 20, '2026-12-10T14:00:00Z', [[1, 2, 100]], { vigente: false, remision_sucursal: 1, remision_id: 10 }),
      venta('orden', 21, '2026-10-01T14:00:00Z', [[2, 1, 33]]), // vieja y sin despachar
      venta('orden', 22, '2026-12-15T14:00:00Z', [[1, 1, 44]], { vigente: false }), // anulada
      venta('orden', 23, '2026-12-15T14:00:00Z', [[1, 1, 44]], { remision_sucursal: 1, remision_id: 13 }),
    ]);
  }, 180_000);
  afterAll(async () => { await db?.close(); });

  it('suma solo remisiones vigentes y las marcas cuadran con el total', async () => {
    const r = await como(dueno, 'authenticated', panel());
    expect(r.total).toEqual({ ventas: 4, valor: 267, unidades: 7 });
    expect(r.anuladas).toBe(1);
    expect(r.marcas.map((m) => [m.marca, m.ventas, m.valor])).toEqual([['dituti', 2, 160], ['otras', 1, 50], ['partyqueen', 2, 47], ['sin_marca', 1, 10]]);
    expect(r.marcas.reduce((a, m) => a + Number(m.valor), 0)).toBe(r.total.valor);
    expect(r.dias.reduce((a, d) => a + Number(d.valor), 0)).toBe(r.total.valor);
  });

  it('una venta mixta se reparte entre las marcas y al filtrar muestra solo lo suyo', async () => {
    const r = await como(dueno, 'authenticated', panel('partyqueen'));
    expect(r.total).toEqual({ ventas: 2, valor: 47, unidades: 2 });
    expect(r.filas.find((f) => f.id === 11)).toMatchObject({ valor: 40, total: 110, marcas: ['dituti', 'partyqueen', 'sin_marca'] });
    expect(r.productos.map((p) => p.producto)).toEqual(['Base']);
  });

  it('el día es el de Colombia y el período anterior tiene la misma duración', async () => {
    const r = await como(dueno, 'authenticated', panel());
    expect(r.dias.at(-1)).toMatchObject({ dia: '2026-12-20', valor: 7 });
    expect(r.anterior).toMatchObject({ ventas: 1, valor: 80, desde: '2026-11-11', hasta: '2026-11-30' });
  });

  it('por despachar: solo órdenes vigentes sin remisión, sin importar la fecha', async () => {
    expect((await como(dueno, 'authenticated', panel())).por_despachar).toMatchObject({ ordenes: 1, valor: 33 });
    expect((await como(dueno, 'authenticated', panel('dituti'))).por_despachar).toMatchObject({ ordenes: 0, valor: 0 });
  });

  it('volver a guardar una venta reemplaza sus líneas en vez de duplicarlas', async () => {
    await db.exec('begin');
    try {
      await guardar([venta('remision', 10, '2026-12-10T15:00:00Z', [[2, 1, 25]])]);
      const r = await como(dueno, 'authenticated', panel());
      expect(r.total.valor).toBe(192);
    } finally { await db.exec('rollback'); }
  });

  it('una venta sin productos cuenta como sin marca y no se pierde', async () => {
    await db.exec('begin');
    try {
      await guardar([venta('remision', 16, '2026-12-16T15:00:00Z', [], { total: 500 })]);
      const r = await como(dueno, 'authenticated', panel());
      expect(r.total).toMatchObject({ ventas: 5, valor: 767 });
      expect(r.marcas.find((m) => m.marca === 'sin_marca')!.valor).toBe(510);
    } finally { await db.exec('rollback'); }
  });

  it('acceso total y comercial ven las ventas; sin el módulo o pendiente salen vacías', async () => {
    for (const u of [total, comercial]) expect((await como(u, 'authenticated', panel())).total.ventas).toBe(4);
    for (const u of [sinModulo, pendiente]) {
      const r = await como(u, 'authenticated', panel());
      expect([r.total.ventas, r.por_despachar.ordenes, r.productos.length, r.filas.length]).toEqual([0, 0, 0, 0]);
    }
  });

  it('nadie lee las tablas directo, y anónimo no llama las funciones', async () => {
    for (const t of ['dpq_articulos', 'dpq_ventas', 'dpq_ventas_lineas']) {
      for (const rol of ['anon', 'authenticated'] as const) await expect(como(dueno, rol, () => db.query(`select * from public.${t}`))).rejects.toThrow(/permission denied/);
    }
    await expect(como(null, 'anon', panel())).rejects.toThrow(/permission denied/);
    for (const f of ["dpq_guardar_ventas('PAMT_CO', '[]')", "dpq_guardar_articulos('PAMT_CO', '[]')", "dpq_conectar_effi('llave-de-prueba-0123456789')"]) {
      await expect(como(dueno, 'authenticated', () => db.query(`select public.${f}`))).rejects.toThrow(/permission denied/);
    }
  });

  it('conectar Effi crea la cuenta, no repite la carga y el estado no muestra la llave', async () => {
    await como(null, 'service_role', () => db.query("select public.dpq_conectar_effi('otra-llave-de-prueba-0123456789')"));
    expect((await db.query("select 1 from public.effi_sync_jobs where cuenta = 'PAMT_CO'")).rows).toHaveLength(5);
    const { rows } = await como(dueno, 'authenticated', () => db.query<{ r: Record<string, unknown> }>('select public.dpq_estado_effi() as r'));
    expect(rows[0]!.r).toMatchObject({ conectada: true });
    expect(JSON.stringify(rows[0]!.r)).not.toContain('llave-de-prueba');
    for (const u of [total, comercial]) await expect(como(u, 'authenticated', () => db.query('select public.dpq_estado_effi()'))).rejects.toThrow(/Solo el dueño/);
  });
});
