-- Datos: ver todo el negocio o solo el canal digital.
-- Es digital lo que creó una tienda en línea (canal) y lo que registra quien vende por WhatsApp: esas ventas se hacen a mano en Effi
-- y no traen canal. Quién vende por WhatsApp se guarda en una tabla porque cambia; el nombre va igual que en Effi.
create table public.dpq_vendedores_digitales (
  cuenta text not null references public.effi_accounts (slug) on update cascade,
  vendedor text not null,
  primary key (cuenta, vendedor)
);
alter table public.dpq_vendedores_digitales enable row level security;
revoke all on public.dpq_vendedores_digitales from anon, authenticated;
grant select, insert, update, delete on public.dpq_vendedores_digitales to service_role;

-- Se borra la versión de tres parámetros: con las dos, una llamada sin p_canal sería ambigua.
drop function public.dpq_panel_datos(text, date, date);
create function public.dpq_panel_datos(p_marca text default null, p_desde date default null, p_hasta date default null, p_canal text default null) returns jsonb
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
      and (p_canal is distinct from 'digital' or v.canal is not null or exists (
        select 1 from public.dpq_vendedores_digitales d where d.cuenta = v.cuenta and d.vendedor = v.vendedor))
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
    'vendedores_digitales', coalesce((select jsonb_agg(d.vendedor order by d.vendedor) from public.dpq_vendedores_digitales d where d.cuenta = any (v_cuentas)), '[]'::jsonb),
    'actualizado_en', (select max(ultimo_ok) from public.effi_sync_state where recurso = 'ventas' and cuenta = any (v_cuentas))
  ) into r;
  return r;
end $$;
revoke all on function public.dpq_panel_datos(text, date, date, text) from public, anon;
grant execute on function public.dpq_panel_datos(text, date, date, text) to authenticated;
