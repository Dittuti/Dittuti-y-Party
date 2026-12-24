-- Ventas: desde cuándo hay datos, búsqueda en la lista, detalle de una venta y descarga.
-- Todas revisan los mismos permisos que la pantalla (módulo `pedidos`) y ninguna trae datos del comprador ni costos.

-- Cambia la firma (p_buscar), por eso se reemplaza. El panel ya publicado llama por nombre sin p_buscar y sigue funcionando.
drop function public.dpq_panel_ventas(text, date, date, int);
create function public.dpq_panel_ventas(
  p_marca text default null, p_desde date default null, p_hasta date default null, p_pagina int default 1,
  p_buscar text default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_cuentas text[] := public.app_cuentas_visibles('pedidos');
  v_zona constant text := 'America/Bogota';
  v_por_pagina constant int := 30;
  v_buscar text := lower(nullif(btrim(p_buscar), ''));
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
  ), lista as (
    -- La búsqueda solo recorta la lista: los totales siguen siendo los de las fechas y la marca elegidas.
    select * from ventas x where v_buscar is null or exists (
      select 1 from vista b where b.cuenta = x.cuenta and b.sucursal = x.sucursal and b.id = x.id
        and strpos(lower(concat_ws(' ', b.id, b.canal, b.producto, b.referencia)), v_buscar) > 0)
  ), pagina as (
    select x.*, (select jsonb_agg(m.marca order by m.valor desc, m.marca) from (
        select g.marca, sum(g.valor) as valor from rango g
        where g.cuenta = x.cuenta and g.sucursal = x.sucursal and g.id = x.id group by g.marca) m) as marcas
    from lista x order by fecha desc, id desc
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
    -- Desde cuándo hay ventas guardadas: antes de ese día un cero no significa que no se vendió.
    'primera', (select (min(fecha) at time zone v_zona)::date from public.dpq_ventas where tipo = 'remision' and cuenta = any (v_cuentas)),
    'encontradas', (select count(*) from lista),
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
revoke all on function public.dpq_panel_ventas(text, date, date, int, text) from public, anon;
grant execute on function public.dpq_panel_ventas(text, date, date, int, text) to authenticated;

-- Una venta con sus productos. null si no existe o el usuario no puede verla.
create function public.dpq_panel_venta(p_sucursal int, p_id bigint) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', v.id, 'sucursal', v.sucursal, 'fecha', v.fecha, 'estado', v.estado, 'vigente', v.vigente, 'canal', v.canal, 'total', v.total,
    'orden', (select jsonb_build_object('id', o.id, 'fecha', o.fecha) from public.dpq_ventas o
      where o.cuenta = v.cuenta and o.tipo = 'orden' and o.remision_sucursal = v.sucursal and o.remision_id = v.id order by o.fecha limit 1),
    'lineas', coalesce((select jsonb_agg(jsonb_build_object('linea', l.linea, 'producto', coalesce(a.descripcion, l.descripcion, 'Artículo ' || l.articulo),
        'referencia', a.referencia, 'marca', coalesce(a.grupo, 'sin_marca'), 'unidades', l.cantidad, 'valor', l.valor) order by l.linea)
      from public.dpq_ventas_lineas l left join public.dpq_articulos a on a.cuenta = l.cuenta and a.id = l.articulo
      where l.cuenta = v.cuenta and l.tipo = v.tipo and l.sucursal = v.sucursal and l.venta_id = v.id), '[]'::jsonb))
  from public.dpq_ventas v
  where v.tipo = 'remision' and v.sucursal = p_sucursal and v.id = p_id and v.cuenta = any (public.app_cuentas_visibles('pedidos'))
  limit 1
$$;
revoke all on function public.dpq_panel_venta(int, bigint) from public, anon;
grant execute on function public.dpq_panel_venta(int, bigint) to authenticated;

-- Las mismas ventas de la lista, una fila por producto, para descargar.
create function public.dpq_panel_ventas_descarga(
  p_marca text default null, p_desde date default null, p_hasta date default null, p_buscar text default null
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_cuentas text[] := public.app_cuentas_visibles('pedidos');
  v_zona constant text := 'America/Bogota';
  v_buscar text := lower(nullif(btrim(p_buscar), ''));
  v_hasta date := coalesce(p_hasta, (now() at time zone v_zona)::date);
  v_desde date := least(coalesce(p_desde, v_hasta - 29), v_hasta);
  r jsonb;
begin
  with vista as materialized (
    select v.cuenta, v.sucursal, v.id, v.fecha, v.estado, v.canal, coalesce(l.linea, 0) as linea,
      coalesce(a.descripcion, l.descripcion, 'Artículo ' || l.articulo) as producto, a.referencia,
      coalesce(a.grupo, 'sin_marca') as marca, coalesce(l.cantidad, 0) as unidades, coalesce(l.valor, v.total) as valor
    from public.dpq_ventas v
    left join public.dpq_ventas_lineas l on l.cuenta = v.cuenta and l.tipo = v.tipo and l.sucursal = v.sucursal and l.venta_id = v.id
    left join public.dpq_articulos a on a.cuenta = v.cuenta and a.id = l.articulo
    where v.tipo = 'remision' and v.vigente and v.cuenta = any (v_cuentas)
      and v.fecha >= (v_desde::timestamp at time zone v_zona) and v.fecha < ((v_hasta + 1)::timestamp at time zone v_zona)
      and (p_marca is null or coalesce(a.grupo, 'sin_marca') = p_marca)
  ), elegidas as (
    select distinct cuenta, sucursal, id from vista
    where v_buscar is null or strpos(lower(concat_ws(' ', id, canal, producto, referencia)), v_buscar) > 0
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'fecha', to_char(fecha at time zone v_zona, 'YYYY-MM-DD HH24:MI'), 'estado', estado,
    'canal', canal, 'producto', producto, 'referencia', referencia, 'marca', marca, 'unidades', unidades, 'valor', valor)
    order by fecha desc, id desc, linea), '[]'::jsonb)
  into r from vista join elegidas using (cuenta, sucursal, id);
  return r;
end $$;
revoke all on function public.dpq_panel_ventas_descarga(text, date, date, text) from public, anon;
grant execute on function public.dpq_panel_ventas_descarga(text, date, date, text) to authenticated;
