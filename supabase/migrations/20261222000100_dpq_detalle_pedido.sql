-- Detalle de un pedido en el panel, y la última lectura de Effi, que el panel ya consultaba y no existía en la base.

-- Un pedido con su orden, los productos que quedaron en Effi y el recorrido de la guía. Mismos permisos que la lista de pedidos.
-- p_clave es la de la lista: la llave de contraentrega, o el número del pedido de Shopify si se pagó en línea.
-- No trae datos del comprador: la base no los guarda.
create function public.dpq_panel_pedido(p_clave text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_dueno boolean := public.app_es_owner();
  v_cuentas text[] := public.app_cuentas_visibles('pedidos');
  b record;
  v_dia date;
  v_filas jsonb;
  f jsonb;
begin
  select x.* into b from public.dpq_pedidos_base() x
  where x.clave in (p_clave, 'gid://shopify/Order/' || p_clave) and (v_dueno or x.cuenta = any (v_cuentas))
  limit 1;
  if not found then return null; end if;

  -- La situación y el error se calculan una sola vez, en la lista: aquí se toma su misma fila.
  -- Con el número del pedido sale en la primera página; sin número se recorren las de ese día.
  v_dia := (b.creado_en at time zone 'America/Bogota')::date;
  for n in 1..50 loop
    v_filas := public.dpq_panel_pedidos(b.marca, v_dia, v_dia, null, b.shopify_nombre, n) -> 'filas';
    select e.value into f from jsonb_array_elements(v_filas) e where e.value ->> 'clave' = b.clave and e.value ->> 'origen' = b.origen;
    exit when f is not null or jsonb_array_length(v_filas) = 0;
  end loop;

  return f || jsonb_build_object(
    'lineas', coalesce((
      select jsonb_agg(jsonb_build_object('producto', coalesce(a.descripcion, l.descripcion, 'Artículo ' || l.articulo),
        'referencia', a.referencia, 'cantidad', l.cantidad, 'valor', l.valor) order by l.linea)
      from public.dpq_ventas_lineas l
      left join public.dpq_articulos a on a.cuenta = l.cuenta and a.id = l.articulo
      where l.cuenta = b.cuenta and l.tipo = 'orden' and l.venta_id = b.orden_id
        and l.sucursal = coalesce(
          (select p.effi_sucursal from public.cod_pedidos p where p.marca = b.marca and p.llave = b.clave),
          (select p.effi_sucursal from public.dpq_pedidos_pagados p where p.marca = b.marca and p.shopify_id = b.clave),
          (select t.effi_sucursal from public.dpq_tiendas t where t.marca = b.marca))), '[]'::jsonb),
    'historial', coalesce((
      select jsonb_agg(jsonb_build_object('fecha', h.fecha_hist_est, 'estado', coalesce(h.estado_new_efficommerce, h.estado_new)) order by h.fecha_hist_est)
      from public.effi_guia_estados h
      where h.cuenta = b.cuenta and h.guia = b.guia), '[]'::jsonb));
end $$;
revoke all on function public.dpq_panel_pedido(text) from public, anon;
grant execute on function public.dpq_panel_pedido(text) to authenticated;

-- Última lectura de Effi, para el indicador del menú.
create or replace function public.app_ultimo_sync() returns timestamptz
language sql stable security definer set search_path = '' as $$
  select max(ultimo_ok) from public.effi_sync_state;
$$;
revoke all on function public.app_ultimo_sync() from public, anon;
grant execute on function public.app_ultimo_sync() to authenticated;
