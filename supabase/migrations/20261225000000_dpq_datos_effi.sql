-- Datos, Pedidos y Dinero con lo que PAMT sí registra en Effi: remisiones, facturas, órdenes y movimientos de caja y bancos.
-- Las pantallas de guías siguen igual: si algún día hay guías, vuelven a mostrarse solas (dpq_panel_fuentes).
--   * Una factura es venta aparte solo si no salió de una remisión; si salió de una, ya está contada en ella.
--   * No se guarda ningún dato del comprador: solo la ciudad.

-- ── Ventas: facturas, ciudad, vendedor y saldo por cobrar ────────────────────
alter table public.dpq_ventas drop constraint dpq_ventas_tipo_check;
alter table public.dpq_ventas add constraint dpq_ventas_tipo_check check (tipo in ('orden', 'remision', 'factura'));
alter table public.dpq_ventas
  add column ciudad text,
  add column vendedor text,
  add column por_cobrar numeric,
  add column factura_sucursal int,     -- solo remisiones: la factura que salió de ella
  add column factura_id bigint;
create index dpq_ventas_factura on public.dpq_ventas (cuenta, factura_sucursal, factura_id) where factura_id is not null;

create or replace function public.dpq_guardar_ventas(p_cuenta text, p_filas jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  insert into public.dpq_ventas (cuenta, tipo, sucursal, id, fecha, estado, vigente, canal, total, remision_sucursal, remision_id,
    ciudad, vendedor, por_cobrar, factura_sucursal, factura_id)
  select p_cuenta, r.tipo, r.sucursal, r.id, r.fecha, r.estado, r.vigente, r.canal, r.total, r.remision_sucursal, r.remision_id,
    r.ciudad, r.vendedor, r.por_cobrar, r.factura_sucursal, r.factura_id
  from jsonb_to_recordset(p_filas) r(tipo text, sucursal int, id bigint, fecha timestamptz, estado text, vigente boolean, canal text,
    total numeric, remision_sucursal int, remision_id bigint, ciudad text, vendedor text, por_cobrar numeric, factura_sucursal int, factura_id bigint)
  on conflict (cuenta, tipo, sucursal, id) do update set fecha = excluded.fecha, estado = excluded.estado, vigente = excluded.vigente,
    canal = excluded.canal, total = excluded.total, remision_sucursal = excluded.remision_sucursal, remision_id = excluded.remision_id,
    ciudad = excluded.ciudad, vendedor = excluded.vendedor, por_cobrar = excluded.por_cobrar,
    factura_sucursal = excluded.factura_sucursal, factura_id = excluded.factura_id, actualizado_en = now();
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

-- ── Movimientos de caja y bancos ─────────────────────────────────────────────
create table public.dpq_movimientos (
  cuenta text not null references public.effi_accounts (slug) on update cascade,
  id bigint not null,
  fecha date not null,
  tipo text,                          -- comprobante de ingreso, remisión, factura, egreso…
  medio text,                         -- transferencia, efectivo…
  lugar text not null,                -- el banco, o la caja si fue en efectivo
  entra boolean not null,
  valor numeric not null,
  actualizado_en timestamptz not null default now(),
  primary key (cuenta, id)
);
create index dpq_movimientos_fecha on public.dpq_movimientos (cuenta, fecha desc);
alter table public.dpq_movimientos enable row level security;
revoke all on public.dpq_movimientos from anon, authenticated;
grant select, insert, update, delete on public.dpq_movimientos to service_role;

create function public.dpq_guardar_movimientos(p_cuenta text, p_filas jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  insert into public.dpq_movimientos (cuenta, id, fecha, tipo, medio, lugar, entra, valor)
  select p_cuenta, r.id, r.fecha, r.tipo, r.medio, r.lugar, r.entra, r.valor
  from jsonb_to_recordset(p_filas) r(id bigint, fecha date, tipo text, medio text, lugar text, entra boolean, valor numeric)
  on conflict (cuenta, id) do update set fecha = excluded.fecha, tipo = excluded.tipo, medio = excluded.medio, lugar = excluded.lugar,
    entra = excluded.entra, valor = excluded.valor, actualizado_en = now();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.dpq_guardar_movimientos(text, jsonb) from public, anon, authenticated;
grant execute on function public.dpq_guardar_movimientos(text, jsonb) to service_role;

-- ── Panel ────────────────────────────────────────────────────────────────────
-- Qué fuentes tienen datos: decide qué pantallas se muestran. Solo dice sí o no; no entrega ningún dato.
create function public.dpq_panel_fuentes() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'guias', exists (select 1 from public.effi_guias),
    'wallet', exists (select 1 from public.effi_wallet),
    'tienda', exists (select 1 from public.cod_pedidos) or exists (select 1 from public.dpq_pedidos_pagados))
  where exists (select 1 from public.app_usuarios u where u.user_id = (select auth.uid()) and u.activo)
$$;
revoke all on function public.dpq_panel_fuentes() from public, anon;
grant execute on function public.dpq_panel_fuentes() to authenticated;

-- Datos: lo vendido (remisiones y facturas directas) por día, mes, ciudad y vendedor.
create function public.dpq_panel_datos(p_marca text default null, p_desde date default null, p_hasta date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_cuentas text[] := public.app_cuentas_visibles('resumen');
  v_zona constant text := 'America/Bogota';
  v_hasta date := coalesce(p_hasta, (now() at time zone v_zona)::date);
  v_desde date := least(coalesce(p_desde, v_hasta - 29), v_hasta);
  v_antes date := v_desde - (v_hasta - v_desde + 1);
  v_mes date := (date_trunc('month', v_hasta) - interval '11 months')::date;
  r jsonb;
begin
  with vendidas as materialized (
    select v.* , (v.fecha at time zone v_zona)::date as dia
    from public.dpq_ventas v
    where v.cuenta = any (v_cuentas) and v.vigente
      and v.fecha >= (least(v_antes, v_mes)::timestamp at time zone v_zona) and v.fecha < ((v_hasta + 1)::timestamp at time zone v_zona)
      and (v.tipo = 'remision' or (v.tipo = 'factura' and not exists (
        select 1 from public.dpq_ventas m where m.cuenta = v.cuenta and m.tipo = 'remision' and m.vigente
          and m.factura_sucursal = v.sucursal and m.factura_id = v.id)))
  ), lineas as materialized (
    select v.cuenta, v.tipo, v.sucursal, v.id, v.dia, coalesce(v.ciudad, 'Sin ciudad') as ciudad, coalesce(v.vendedor, 'Sin vendedor') as vendedor,
      coalesce(a.grupo, 'sin_marca') as marca, coalesce(l.cantidad, 0) as cantidad, coalesce(l.valor, v.total) as valor
    from vendidas v
    left join public.dpq_ventas_lineas l on l.cuenta = v.cuenta and l.tipo = v.tipo and l.sucursal = v.sucursal and l.venta_id = v.id
    left join public.dpq_articulos a on a.cuenta = v.cuenta and a.id = l.articulo
    where p_marca is null or coalesce(a.grupo, 'sin_marca') = p_marca
  ), rango as (select * from lineas where dia >= v_desde),
  ciudades as (
    select ciudad as nombre, count(distinct (cuenta, tipo, sucursal, id)) as ventas, sum(valor) as valor from rango group by 1),
  vendedores as (
    select vendedor as nombre, count(distinct (cuenta, tipo, sucursal, id)) as ventas, sum(valor) as valor from rango group by 1)
  select jsonb_build_object(
    'desde', v_desde, 'hasta', v_hasta,
    'primera', (select (min(fecha) at time zone v_zona)::date from public.dpq_ventas where tipo = 'remision' and cuenta = any (v_cuentas)),
    'total', (select jsonb_build_object('ventas', count(distinct (cuenta, tipo, sucursal, id)), 'valor', coalesce(sum(valor), 0), 'unidades', coalesce(sum(cantidad), 0)) from rango),
    'anterior', (select jsonb_build_object('desde', v_antes, 'hasta', v_desde - 1, 'valor', coalesce(sum(valor), 0)) from lineas where dia >= v_antes and dia < v_desde),
    'tipos', coalesce((select jsonb_object_agg(tipo, jsonb_build_object('ventas', t.ventas, 'valor', t.valor)) from (
      select tipo, count(distinct (cuenta, sucursal, id)) as ventas, sum(valor) as valor from rango group by tipo) t), '{}'::jsonb),
    'dias', coalesce((select jsonb_agg(d order by d.dia, d.marca) from (select dia, marca, sum(valor) as valor from rango group by 1, 2) d), '[]'::jsonb),
    'meses', coalesce((select jsonb_agg(m order by m.mes desc) from (
      select to_char(dia, 'YYYY-MM') as mes, count(distinct (cuenta, tipo, sucursal, id)) as ventas, sum(valor) as valor
      from lineas where dia >= v_mes group by 1) m), '[]'::jsonb),
    'ciudades', coalesce((select jsonb_agg(c order by c.valor desc, c.nombre) from (select * from ciudades order by valor desc, nombre limit 10) c), '[]'::jsonb),
    'otras_ciudades', (select greatest(count(*) - 10, 0) from ciudades),
    'vendedores', coalesce((select jsonb_agg(c order by c.valor desc, c.nombre) from vendedores c), '[]'::jsonb),
    'actualizado_en', (select max(ultimo_ok) from public.effi_sync_state where recurso = 'ventas' and cuenta = any (v_cuentas))
  ) into r;
  return r;
end $$;
revoke all on function public.dpq_panel_datos(text, date, date) from public, anon;
grant execute on function public.dpq_panel_datos(text, date, date) to authenticated;

-- Pedidos: las órdenes de venta de Effi. En Effi una orden deja de estar vigente al despacharse y también al anularse.
create function public.dpq_panel_ordenes(
  p_marca text default null, p_desde date default null, p_hasta date default null, p_situacion text default null,
  p_buscar text default null, p_pagina int default 1
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_cuentas text[] := public.app_cuentas_visibles('pedidos');
  v_zona constant text := 'America/Bogota';
  v_por_pagina constant int := 30;
  v_buscar text := lower(nullif(btrim(p_buscar), ''));
  v_hasta date := coalesce(p_hasta, (now() at time zone v_zona)::date);
  v_desde date := least(coalesce(p_desde, v_hasta - 29), v_hasta);
  r jsonb;
begin
  with ordenes as materialized (
    select o.sucursal, o.id, o.fecha, o.canal, o.ciudad, o.vendedor, o.total, o.remision_sucursal, o.remision_id,
      case when o.remision_id is not null then 'despachada' when o.vigente then 'por_despachar' else 'anulada' end as situacion,
      sum(coalesce(l.valor, o.total)) as valor, sum(coalesce(l.cantidad, 0)) as unidades,
      string_agg(coalesce(a.descripcion, l.descripcion), ', ' order by l.linea) as productos,
      array_agg(distinct coalesce(a.grupo, 'sin_marca')) as marcas
    from public.dpq_ventas o
    left join public.dpq_ventas_lineas l on l.cuenta = o.cuenta and l.tipo = o.tipo and l.sucursal = o.sucursal and l.venta_id = o.id
    left join public.dpq_articulos a on a.cuenta = o.cuenta and a.id = l.articulo
    where o.tipo = 'orden' and o.cuenta = any (v_cuentas)
      and o.fecha >= (v_desde::timestamp at time zone v_zona) and o.fecha < ((v_hasta + 1)::timestamp at time zone v_zona)
      and (p_marca is null or coalesce(a.grupo, 'sin_marca') = p_marca)
    group by o.cuenta, o.tipo, o.sucursal, o.id
  ), halladas as (
    select * from ordenes where v_buscar is null
      or strpos(lower(concat_ws(' ', id, remision_id, canal, ciudad, vendedor, productos)), v_buscar) > 0
  ), lista as (select * from halladas where p_situacion is null or situacion = p_situacion)
  select jsonb_build_object(
    'por_pagina', v_por_pagina, 'total', (select count(*) from lista),
    'situaciones', coalesce((select jsonb_object_agg(situacion, jsonb_build_object('ordenes', s.n, 'valor', s.valor)) from (
      select situacion, count(*) as n, sum(valor) as valor from halladas group by 1) s), '{}'::jsonb),
    'filas', coalesce((select jsonb_agg(to_jsonb(p) order by p.fecha desc, p.id desc) from (
      select * from lista order by fecha desc, id desc limit v_por_pagina offset (greatest(coalesce(p_pagina, 1), 1) - 1) * v_por_pagina) p), '[]'::jsonb),
    'actualizado_en', (select max(ultimo_ok) from public.effi_sync_state where recurso = 'ventas' and cuenta = any (v_cuentas))
  ) into r;
  return r;
end $$;
revoke all on function public.dpq_panel_ordenes(text, date, date, text, text, int) from public, anon;
grant execute on function public.dpq_panel_ordenes(text, date, date, text, text, int) to authenticated;

-- Dinero: lo que entró y salió de cajas y bancos, y lo que falta por cobrar de los últimos 90 días (lo que se relee cada noche).
-- Al anular un pago Effi crea el movimiento contrario: por eso se suman todos y el neto queda bien.
create function public.dpq_panel_dinero(p_desde date default null, p_hasta date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_cuentas text[] := public.app_cuentas_visibles('dinero');
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_hasta date := coalesce(p_hasta, v_hoy);
  v_desde date := least(coalesce(p_desde, v_hasta - 29), v_hasta);
  r jsonb;
begin
  with m as materialized (
    select * from public.dpq_movimientos where cuenta = any (v_cuentas) and fecha between v_desde and v_hasta
  ), deuda as (
    select v.tipo, v.por_cobrar from public.dpq_ventas v
    where v.cuenta = any (v_cuentas) and v.vigente and v.por_cobrar > 0 and v.fecha >= ((v_hoy - 89)::timestamp at time zone 'America/Bogota')
      and (v.tipo = 'factura' or (v.tipo = 'remision' and v.factura_id is null))
  )
  select jsonb_build_object(
    'desde', v_desde, 'hasta', v_hasta,
    'primera', (select min(fecha) from public.dpq_movimientos where cuenta = any (v_cuentas)),
    'entro', (select coalesce(sum(valor) filter (where entra), 0) from m),
    'salio', (select coalesce(sum(valor) filter (where not entra), 0) from m),
    'movimientos', (select count(*) from m),
    'por_cobrar', (select jsonb_build_object('ventas', count(*), 'valor', coalesce(sum(por_cobrar), 0)) from deuda),
    'lugares', coalesce((select jsonb_agg(x order by x.entro desc, x.lugar) from (
      select lugar, count(*) as movimientos, coalesce(sum(valor) filter (where entra), 0) as entro, coalesce(sum(valor) filter (where not entra), 0) as salio
      from m group by lugar) x), '[]'::jsonb),
    'dias', coalesce((select jsonb_agg(x order by x.fecha) from (
      select fecha, coalesce(sum(valor) filter (where entra), 0) as entro, coalesce(sum(valor) filter (where not entra), 0) as salio from m group by fecha) x), '[]'::jsonb),
    'filas', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'fecha', x.fecha, 'tipo', x.tipo, 'medio', x.medio, 'lugar', x.lugar, 'entra', x.entra, 'valor', x.valor)
      order by x.fecha desc, x.id desc) from (select * from m order by fecha desc, id desc limit 50) x), '[]'::jsonb),
    'actualizado_en', (select max(ultimo_ok) from public.effi_sync_state where recurso = 'movimientos' and cuenta = any (v_cuentas))
  ) into r;
  return r;
end $$;
revoke all on function public.dpq_panel_dinero(date, date) from public, anon;
grant execute on function public.dpq_panel_dinero(date, date) to authenticated;
