-- Ventas de Effi por marca (Dittuti y Party Queen).
-- El cliente vende por órdenes y remisiones, casi siempre sin guía: el panel de guías no ve esas ventas.
--   * Una venta es una nota de remisión vigente. Las órdenes que siguen vigentes y sin remisión están por despachar.
--     (En Effi la orden deja de estar vigente al pasar a remisión, y también al anularse.)
--   * La marca sale del artículo, línea por línea: una venta con productos de las dos marcas se reparte entre ellas.
--   * No se guarda ningún dato del comprador.

-- ── Tablas ───────────────────────────────────────────────────────────────────
create function public.dpq_grupo_marca(p_nombre text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select case upper(btrim(coalesce(p_nombre, '')))
    when 'DITTUTI' then 'dituti' when 'DITUTI' then 'dituti' when 'PARTY QUEEN' then 'partyqueen'
    when '' then 'sin_marca' else 'otras' end;
$$;

create table public.dpq_articulos (
  cuenta text not null references public.effi_accounts (slug) on update cascade,
  id bigint not null,
  descripcion text not null,
  referencia text,
  marca_effi text,
  grupo text not null generated always as (public.dpq_grupo_marca(marca_effi)) stored,
  stock numeric,
  vigente boolean not null default true,
  actualizado_en timestamptz not null default now(),
  primary key (cuenta, id)
);

create table public.dpq_ventas (
  cuenta text not null references public.effi_accounts (slug) on update cascade,
  tipo text not null check (tipo in ('orden', 'remision')),
  sucursal int not null,
  id bigint not null,
  fecha timestamptz not null,
  estado text,
  vigente boolean not null,
  canal text,                         -- tienda en línea que la creó; null si se hizo a mano en Effi
  total numeric not null,
  remision_sucursal int,              -- solo órdenes: la remisión que salió de ella
  remision_id bigint,
  actualizado_en timestamptz not null default now(),
  primary key (cuenta, tipo, sucursal, id)
);
create index dpq_ventas_fecha on public.dpq_ventas (cuenta, tipo, fecha desc);

create table public.dpq_ventas_lineas (
  cuenta text not null,
  tipo text not null,
  sucursal int not null,
  venta_id bigint not null,
  linea int not null,
  articulo bigint,
  descripcion text,
  cantidad numeric not null,
  valor numeric not null,             -- parte del total de la venta que le toca a esta línea (con descuentos e impuestos)
  primary key (cuenta, tipo, sucursal, venta_id, linea),
  foreign key (cuenta, tipo, sucursal, venta_id) references public.dpq_ventas (cuenta, tipo, sucursal, id) on delete cascade on update cascade
);

-- Sin políticas: el panel solo lee por las funciones de abajo, que revisan los permisos.
alter table public.dpq_articulos enable row level security;
alter table public.dpq_ventas enable row level security;
alter table public.dpq_ventas_lineas enable row level security;
revoke all on public.dpq_articulos, public.dpq_ventas, public.dpq_ventas_lineas from anon, authenticated;
grant select, insert, update, delete on public.dpq_articulos, public.dpq_ventas, public.dpq_ventas_lineas to service_role;

-- ── Guardar lo que trae effi-ventas ──────────────────────────────────────────
create function public.dpq_guardar_articulos(p_cuenta text, p_filas jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  insert into public.dpq_articulos (cuenta, id, descripcion, referencia, marca_effi, stock, vigente)
  select p_cuenta, r.id, r.descripcion, r.referencia, r.marca_effi, r.stock, r.vigente
  from jsonb_to_recordset(p_filas) r(id bigint, descripcion text, referencia text, marca_effi text, stock numeric, vigente boolean)
  on conflict (cuenta, id) do update set descripcion = excluded.descripcion, referencia = excluded.referencia,
    marca_effi = excluded.marca_effi, stock = excluded.stock, vigente = excluded.vigente, actualizado_en = now();
  get diagnostics n = row_count;
  return n;
end $$;

create function public.dpq_guardar_ventas(p_cuenta text, p_filas jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  insert into public.dpq_ventas (cuenta, tipo, sucursal, id, fecha, estado, vigente, canal, total, remision_sucursal, remision_id)
  select p_cuenta, r.tipo, r.sucursal, r.id, r.fecha, r.estado, r.vigente, r.canal, r.total, r.remision_sucursal, r.remision_id
  from jsonb_to_recordset(p_filas) r(tipo text, sucursal int, id bigint, fecha timestamptz, estado text, vigente boolean, canal text,
    total numeric, remision_sucursal int, remision_id bigint)
  on conflict (cuenta, tipo, sucursal, id) do update set fecha = excluded.fecha, estado = excluded.estado, vigente = excluded.vigente,
    canal = excluded.canal, total = excluded.total, remision_sucursal = excluded.remision_sucursal, remision_id = excluded.remision_id,
    actualizado_en = now();
  get diagnostics n = row_count;

  -- Las líneas se reemplazan completas: en Effi se puede editar una venta y quitarle productos.
  delete from public.dpq_ventas_lineas l
  using jsonb_to_recordset(p_filas) r(tipo text, sucursal int, id bigint)
  where l.cuenta = p_cuenta and l.tipo = r.tipo and l.sucursal = r.sucursal and l.venta_id = r.id;
  insert into public.dpq_ventas_lineas (cuenta, tipo, sucursal, venta_id, linea, articulo, descripcion, cantidad, valor)
  select p_cuenta, r.tipo, r.sucursal, r.id, l.linea, l.articulo, l.descripcion, l.cantidad, l.valor
  from jsonb_to_recordset(p_filas) r(tipo text, sucursal int, id bigint, lineas jsonb)
  cross join lateral jsonb_to_recordset(r.lineas) l(linea int, articulo bigint, descripcion text, cantidad numeric, valor numeric);
  return n;
end $$;
revoke all on function public.dpq_grupo_marca(text), public.dpq_guardar_articulos(text, jsonb), public.dpq_guardar_ventas(text, jsonb) from public, anon, authenticated;
grant execute on function public.dpq_grupo_marca(text), public.dpq_guardar_articulos(text, jsonb), public.dpq_guardar_ventas(text, jsonb) to service_role;

-- ── Panel ────────────────────────────────────────────────────────────────────
-- Lo ve el dueño y quien tenga el módulo `pedidos`. No trae costos ni datos del comprador.
-- Con p_marca, los valores y unidades son solo los de esa marca aunque la venta lleve otras.
create function public.dpq_panel_ventas(
  p_marca text default null, p_desde date default null, p_hasta date default null, p_pagina int default 1
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_cuentas text[] := public.app_cuentas_visibles('pedidos');
  v_zona constant text := 'America/Bogota';
  v_por_pagina constant int := 30;
  v_hasta date := coalesce(p_hasta, (now() at time zone v_zona)::date);
  v_desde date := least(coalesce(p_desde, v_hasta - 29), v_hasta);
  v_antes date := v_desde - (v_hasta - v_desde + 1);
  r jsonb;
begin
  with lineas as materialized (
    select v.cuenta, v.sucursal, v.id, v.fecha, (v.fecha at time zone v_zona)::date as dia, v.estado, v.vigente, v.canal, v.total,
      l.articulo, coalesce(a.descripcion, l.descripcion, 'Artículo ' || l.articulo) as producto, a.referencia, a.stock,
      coalesce(a.grupo, 'sin_marca') as marca, coalesce(l.cantidad, 0) as cantidad, coalesce(l.valor, v.total) as valor
    from public.dpq_ventas v
    left join public.dpq_ventas_lineas l on l.cuenta = v.cuenta and l.tipo = v.tipo and l.sucursal = v.sucursal and l.venta_id = v.id
    left join public.dpq_articulos a on a.cuenta = v.cuenta and a.id = l.articulo
    where v.tipo = 'remision' and v.cuenta = any (v_cuentas)
      and v.fecha >= (v_antes::timestamp at time zone v_zona) and v.fecha < ((v_hasta + 1)::timestamp at time zone v_zona)
  ), rango as (
    select * from lineas where dia >= v_desde and vigente
  ), vista as (
    select * from rango where p_marca is null or marca = p_marca
  ), anterior as (
    select * from lineas where dia < v_desde and vigente and (p_marca is null or marca = p_marca)
  ), ventas as (
    select cuenta, sucursal, id, fecha, estado, canal, total, sum(valor) as valor, sum(cantidad) as unidades
    from vista group by 1, 2, 3, 4, 5, 6, 7
  ), pagina as (
    select x.*, (select jsonb_agg(m.marca order by m.valor desc, m.marca) from (
        select g.marca, sum(g.valor) as valor from rango g
        where g.cuenta = x.cuenta and g.sucursal = x.sucursal and g.id = x.id group by g.marca) m) as marcas
    from ventas x order by fecha desc, id desc
    limit v_por_pagina offset (greatest(coalesce(p_pagina, 1), 1) - 1) * v_por_pagina
  ), pendientes as (
    -- Por despachar: se cuentan todas, sin importar las fechas elegidas; una orden vieja sin despachar es la que más urge ver.
    select o.sucursal, o.id, o.fecha, sum(coalesce(l.valor, o.total)) as valor
    from public.dpq_ventas o
    left join public.dpq_ventas_lineas l on l.cuenta = o.cuenta and l.tipo = o.tipo and l.sucursal = o.sucursal and l.venta_id = o.id
    left join public.dpq_articulos a on a.cuenta = o.cuenta and a.id = l.articulo
    where o.tipo = 'orden' and o.vigente and o.remision_id is null and o.cuenta = any (v_cuentas)
      and (p_marca is null or coalesce(a.grupo, 'sin_marca') = p_marca)
    group by 1, 2, 3
  )
  select jsonb_build_object(
    'desde', v_desde, 'hasta', v_hasta, 'por_pagina', v_por_pagina,
    'total', (select jsonb_build_object('ventas', count(*), 'valor', coalesce(sum(valor), 0), 'unidades', coalesce(sum(unidades), 0)) from ventas),
    'anterior', (select jsonb_build_object('desde', v_antes, 'hasta', v_desde - 1, 'ventas', count(distinct (cuenta, sucursal, id)), 'valor', coalesce(sum(valor), 0)) from anterior),
    'anuladas', (select count(distinct (cuenta, sucursal, id)) from lineas where dia >= v_desde and not vigente and (p_marca is null or marca = p_marca)),
    'marcas', coalesce((select jsonb_agg(m order by m.valor desc) from (
      select marca, count(distinct (cuenta, sucursal, id)) as ventas, sum(cantidad) as unidades, sum(valor) as valor from rango group by marca) m), '[]'::jsonb),
    'dias', coalesce((select jsonb_agg(d order by d.dia, d.marca) from (
      select dia, marca, sum(valor) as valor from vista group by dia, marca) d), '[]'::jsonb),
    'productos', coalesce((select jsonb_agg(p order by p.valor desc, p.producto) from (
      select articulo, max(producto) as producto, max(referencia) as referencia, marca, max(stock) as stock, sum(cantidad) as unidades, sum(valor) as valor
      from vista where articulo is not null group by articulo, marca order by sum(valor) desc, max(producto) limit 10) p), '[]'::jsonb),
    'por_despachar', (select jsonb_build_object('ordenes', count(*), 'valor', coalesce(sum(valor), 0), 'mas_vieja', min(fecha)) from pendientes),
    'filas', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'sucursal', sucursal, 'fecha', fecha, 'estado', estado, 'canal', canal,
      'total', total, 'valor', valor, 'unidades', unidades, 'marcas', marcas) order by fecha desc, id desc) from pagina), '[]'::jsonb),
    'actualizado_en', (select max(ultimo_ok) from public.effi_sync_state where recurso = 'ventas' and cuenta = any (v_cuentas))
  ) into r;
  return r;
end $$;
revoke all on function public.dpq_panel_ventas(text, date, date, int) from public, anon;
grant execute on function public.dpq_panel_ventas(text, date, date, int) to authenticated;

-- ── Conectar Effi desde el panel ─────────────────────────────────────────────
-- La llama la función `configuracion` después de probar la llave. Crea la cuenta si no existe y deja lista la carga de los últimos 60 días.
create function public.dpq_conectar_effi(p_llave text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_nueva boolean;
begin
  if length(coalesce(p_llave, '')) < 20 then raise exception 'La llave de Effi no está completa'; end if;
  insert into public.effi_accounts (slug, nombre, tipo, pais, divisa, activa, tz_offset_min)
  values ('PAMT_CO', 'PAMT Colombia', 'tienda', 'CO', 'COP', true, -300)
  on conflict (slug) do update set activa = true;
  select not exists (select 1 from vault.secrets where name = 'effi_api_key_PAMT_CO') into v_nueva;
  perform public.effi_set_api_key('PAMT_CO', p_llave);
  if v_nueva then
    insert into public.effi_sync_jobs (cuenta, recurso, desde_utc, hasta_utc, avance_utc)
    select 'PAMT_CO', t.recurso, now() - interval '60 days', now(), now() - interval '60 days'
    from unnest(array['guias', 'hist', 'wallet', 'novedades_1', 'novedades_2']) with ordinality t(recurso, orden) order by t.orden;
  end if;
end $$;
revoke all on function public.dpq_conectar_effi(text) from public, anon, authenticated;
grant execute on function public.dpq_conectar_effi(text) to service_role;

-- Estado de la conexión para la pantalla: nunca devuelve la llave.
create function public.dpq_estado_effi() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.app_es_owner(), false) then raise exception 'Solo el dueño puede ver las conexiones'; end if;
  return jsonb_build_object(
    'conectada', exists (select 1 from vault.secrets where name = 'effi_api_key_PAMT_CO'),
    'guardada_en', (select updated_at from vault.secrets where name = 'effi_api_key_PAMT_CO'),
    'ventas_ok', (select ultimo_ok from public.effi_sync_state where cuenta = 'PAMT_CO' and recurso = 'ventas'),
    'ventas_error', (select ultimo_error from public.effi_sync_state where cuenta = 'PAMT_CO' and recurso = 'ventas'));
end $$;
revoke all on function public.dpq_estado_effi() from public, anon;
grant execute on function public.dpq_estado_effi() to authenticated;

-- ── Tareas programadas ───────────────────────────────────────────────────────
-- Cada 10 minutos lo reciente; de madrugada (3:20 a. m. en Colombia) los últimos 90 días, por si anularon o editaron una venta vieja.
select cron.schedule('effi-ventas', '*/10 * * * *', $c$
  select net.http_post(url := public.effi_functions_url() || 'effi-ventas',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-sync-token', (select decrypted_secret from vault.decrypted_secrets where name = 'effi_sync_token')),
    body := '{}'::jsonb, timeout_milliseconds := 5000)
  where public.effi_functions_url() is not null;
$c$);
select cron.schedule('effi-ventas-repaso', '20 8 * * *', $c$
  select net.http_post(url := public.effi_functions_url() || 'effi-ventas?dias=90',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-sync-token', (select decrypted_secret from vault.decrypted_secrets where name = 'effi_sync_token')),
    body := '{}'::jsonb, timeout_milliseconds := 5000)
  where public.effi_functions_url() is not null;
$c$);
