-- Dituti y Party Queen: lo que faltaba para producción.
--   1. Cruce pedido ↔ guía por la cadena real de Effi: orden de venta → remisión → guía.
--   2. Memoria de lo ya reflejado en Shopify, para no releer todos los pedidos en cada corrida.
--   3. Consultas del panel (pedidos por marca, estado de las tiendas, LucidBot).
--   4. Tareas programadas: se agenda tiendas-sync y se quitan las de módulos que el cliente no contrató.

-- ── Columnas ──────────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.cod_pedidos
  add column estado_reflejado text,            -- último estado de la guía que ya se llevó a Shopify
  add column reflejado_en timestamptz,
  add column reflejo_fallido_en timestamptz;   -- último intento fallido: ese pedido pasa al final de la fila
alter table public.dpq_pedidos_pagados
  add column estado_reflejado text,
  add column reflejado_en timestamptz,
  add column reflejo_fallido_en timestamptz;
alter table public.dpq_tiendas
  add column lucidbot_url text check (lucidbot_url ~ '^https://[^\s]+$' and length(lucidbot_url) <= 500),
  add column ultimo_sync_en timestamptz,       -- última corrida de tiendas-sync para esta tienda
  add column ultimo_sync jsonb,                -- qué hizo o qué falló, por paso
  add column variantes_shopify int;            -- cuántas variantes tiene la tienda: las que no cruzan con Effi no están en dpq_mapa_variantes

create index if not exists effi_guias_remision on public.effi_guias (cuenta, id_ref) where t_trans_ref = 4;

-- ── Base común: una fila por pedido de las tiendas con su orden, remisión y guía ──────────────────────────────────
-- Effi encadena orden de venta → nota de remisión → guía. La guía apunta a la REMISIÓN (t_trans_ref = 4, id_ref), no a la orden:
-- auto_ordenes (la llena auto-vigilancia) es la que sabe qué remisión salió de cada orden. Comparar id_ref con el número de la
-- orden traería guías ajenas, porque los dos documentos llevan numeraciones distintas.
create function public.dpq_pedidos_base()
returns table (
  marca text, cuenta text, origen text, clave text, shopify_id text, shopify_nombre text, estado text, error text, intentos int,
  orden_id bigint, creado_en timestamptz, estado_reflejado text, total numeric, orden_anulada boolean, remision_id bigint,
  guia text, transportadora text, ciudad text, estado_guia text, estado_guia_effi text, cambio_guia timestamptz,
  tienda_activa boolean, reflejo_fallido_en timestamptz, orden_en timestamptz
)
language sql stable security definer set search_path = '' as $$
  with pedidos as (
    select p.marca, 'contraentrega'::text as origen, p.llave as clave, p.shopify_id, p.shopify_nombre, p.estado, p.error, p.intentos_effi,
           p.effi_orden_id, p.effi_sucursal, p.creado_en, p.estado_reflejado, p.reflejo_fallido_en
    from public.cod_pedidos p
    union all
    select p.marca, 'en_linea', p.shopify_id, p.shopify_id, p.shopify_nombre, p.estado, p.error, p.intentos_effi,
           p.effi_orden_id, p.effi_sucursal, p.creado_en, p.estado_reflejado, p.reflejo_fallido_en
    from public.dpq_pedidos_pagados p
    where p.estado <> 'omitido'
  )
  select p.marca, t.cuenta_effi, p.origen, p.clave, p.shopify_id, p.shopify_nombre, p.estado, p.error, p.intentos_effi,
         p.effi_orden_id, p.creado_en, p.estado_reflejado, o.total,
         o.orden_vigente is false and o.id_remision is null, -- en algunas cuentas la orden deja de estar vigente al pasar a remisión
         o.id_remision::bigint,
         g.guia, g.nombre_transportadora_efficommerce, coalesce(g.nombre_ciudad_destinatario, o.ciudad),
         -- Igual que v_guias: si el wallet ya pagó el recaudo, está entregada aunque Effi no haya movido el estado.
         case when g.fecha_recaudo is not null then 'ENTREGADO'
              when g.id is not null then public.effi_estado_unificado(g.est_guia_efficommerce) end,
         g.estado_efficommerce, g.ultimo_cambio_estado, t.activa, p.reflejo_fallido_en, coalesce(o.fecha_orden, p.creado_en)
  from pedidos p
  join public.dpq_tiendas t on t.marca = p.marca
  left join public.auto_ordenes o
    on o.cuenta = t.cuenta_effi and o.id = p.effi_orden_id and o.sucursal = coalesce(p.effi_sucursal, t.effi_sucursal)
  left join lateral (
    select x.* from public.effi_guias x
    where x.cuenta = o.cuenta and x.t_trans_ref = 4 and x.id_ref = o.id_remision
      and (x.sucursal_ref is null or x.sucursal_ref = o.sucursal_remision) and x.vigente is not false
    order by x.fecha_trans desc nulls last, x.id desc
    limit 1
  ) g on true;
$$;
revoke all on function public.dpq_pedidos_base() from public, anon, authenticated;
grant execute on function public.dpq_pedidos_base() to service_role;

-- ── tiendas-sync: pedidos cuyo estado cambió y todavía no se ha llevado a Shopify ─────────────────────────────────
drop function public.dpq_pedidos_con_estado(text);
create function public.dpq_pedidos_con_estado(p_marca text, p_limite int default 100)
returns table (origen text, clave text, shopify_id text, estado_effi text)
language sql stable security definer set search_path = '' as $$
  select b.origen, b.clave, b.shopify_id, b.estado_guia
  from public.dpq_pedidos_base() b
  where b.marca = p_marca and b.shopify_id is not null and b.estado_guia is not null
    and b.estado_guia is distinct from b.estado_reflejado
    and b.creado_en > now() - interval '60 days'
  order by b.reflejo_fallido_en nulls first, b.cambio_guia nulls last, b.creado_en -- los que fallan no tapan a los demás
  limit least(greatest(p_limite, 1), 500);
$$;
revoke all on function public.dpq_pedidos_con_estado(text, int) from public, anon, authenticated;
grant execute on function public.dpq_pedidos_con_estado(text, int) to service_role;

create function public.dpq_marcar_reflejado(p_marca text, p_origen text, p_clave text, p_estado text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_origen = 'contraentrega' then
    update public.cod_pedidos set estado_reflejado = p_estado, reflejado_en = now(), reflejo_fallido_en = null where marca = p_marca and llave = p_clave;
  elsif p_origen = 'en_linea' then
    update public.dpq_pedidos_pagados set estado_reflejado = p_estado, reflejado_en = now(), reflejo_fallido_en = null where marca = p_marca and shopify_id = p_clave;
  else
    raise exception 'Origen desconocido: %', p_origen;
  end if;
end $$;
revoke all on function public.dpq_marcar_reflejado(text, text, text, text) from public, anon, authenticated;
grant execute on function public.dpq_marcar_reflejado(text, text, text, text) to service_role;

create function public.dpq_reflejo_fallido(p_marca text, p_origen text, p_clave text) returns void
language sql security definer set search_path = '' as $$
  update public.cod_pedidos set reflejo_fallido_en = now() where p_origen = 'contraentrega' and marca = p_marca and llave = p_clave;
  update public.dpq_pedidos_pagados set reflejo_fallido_en = now() where p_origen = 'en_linea' and marca = p_marca and shopify_id = p_clave;
$$;
revoke all on function public.dpq_reflejo_fallido(text, text, text) from public, anon, authenticated;
grant execute on function public.dpq_reflejo_fallido(text, text, text) to service_role;

-- Días con órdenes de las tiendas que siguen sin remisión y que auto-vigilancia ya no relee (solo trae los últimos 3 días y el mes en
-- curso). La corrida de cada hora los pide aparte; sin esto, una orden remisionada tarde no encontraría nunca su guía.
create function public.dpq_dias_sin_remision(p_cuenta text) returns setof date
language sql stable security definer set search_path = '' as $$
  select distinct (b.orden_en at time zone 'America/Bogota')::date as dia
  from public.dpq_pedidos_base() b
  where b.cuenta = p_cuenta and b.orden_id is not null and b.remision_id is null and b.orden_anulada is not true
    and b.creado_en > now() - interval '60 days'
    and b.orden_en < date_trunc('month', now() at time zone 'America/Bogota') at time zone 'America/Bogota'
  order by 1;
$$;
revoke all on function public.dpq_dias_sin_remision(text) from public, anon, authenticated;
grant execute on function public.dpq_dias_sin_remision(text) to service_role;

-- ── Panel: pedidos ────────────────────────────────────────────────────────────────────────────────────────────────
-- Lo ve el dueño y quien tenga el módulo `pedidos` en la cuenta Effi de la tienda. No trae datos del cliente final.
-- Situación: revisar (hay que hacer algo), por_enviar (se reintenta solo), anulada, sin_guia, o el estado de la guía en minúsculas.
create function public.dpq_panel_pedidos(
  p_marca text default null, p_desde date default null, p_hasta date default null, p_situacion text default null,
  p_buscar text default null, p_pagina int default 1
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_dueno boolean := public.app_es_owner();
  v_cuentas text[] := public.app_cuentas_visibles('pedidos');
  v_hoy date := (now() at time zone 'America/Bogota')::date;
  v_por_pagina constant int := 50;
  r jsonb;
begin
  with base as (
    select b.*, (b.creado_en at time zone 'America/Bogota')::date as dia,
      case
        when b.estado = 'error' or (b.estado <> 'creado' and (b.intentos >= 5 or b.error is not null)) then 'revisar'
        -- tiendas-sync solo reintenta tiendas activas y pedidos de los últimos 14 días: fuera de eso nadie lo va a reenviar.
        when b.estado <> 'creado' and (b.tienda_activa is not true or b.creado_en <= now() - interval '14 days') then 'revisar'
        when b.estado <> 'creado' then 'por_enviar'
        when b.orden_anulada then 'anulada'
        when b.estado_guia is null then 'sin_guia'
        else lower(b.estado_guia)
      end as situacion
    from public.dpq_pedidos_base() b
    where (v_dueno or b.cuenta = any (v_cuentas))
      and (p_marca is null or b.marca = p_marca)
  ), rango as (
    select * from base where dia between coalesce(p_desde, v_hoy - 29) and coalesce(p_hasta, v_hoy)
  ), filtro as (
    select * from rango
    where (p_situacion is null or situacion = p_situacion)
      and (nullif(trim(p_buscar), '') is null
           or strpos(lower(concat_ws(' ', shopify_nombre, orden_id, guia)), lower(trim(p_buscar))) > 0)
  ), pagina as (
    select * from filtro order by creado_en desc, clave
    limit v_por_pagina offset (greatest(coalesce(p_pagina, 1), 1) - 1) * v_por_pagina
  )
  select jsonb_build_object(
    'por_pagina', v_por_pagina,
    'total', (select count(*) from filtro),
    'resumen', coalesce((select jsonb_agg(x order by x.marca) from (
      select marca, count(*) as pedidos,
        count(*) filter (where origen = 'contraentrega') as contraentrega,
        count(*) filter (where origen = 'en_linea') as en_linea,
        count(*) filter (where situacion = 'entregado') as entregados,
        count(*) filter (where situacion = 'devolucion') as devueltos,
        coalesce(sum(total) filter (where orden_anulada is not true), 0) as valor
      from rango group by marca) x), '[]'::jsonb),
    'situaciones', coalesce((select jsonb_object_agg(situacion, n) from (select situacion, count(*) as n from rango group by 1) s), '{}'::jsonb),
    'filas', coalesce((select jsonb_agg(jsonb_build_object(
        'marca', marca, 'origen', origen, 'clave', clave, 'shopify_id', shopify_id, 'pedido', shopify_nombre, 'creado_en', creado_en,
        'situacion', situacion, 'error', case
          when estado = 'creado' then null
          when error is not null then left(error, 300)
          when situacion = 'revisar' and tienda_activa is not true then 'La tienda está apagada: no se reenvía a Effi'
          when situacion = 'revisar' and creado_en <= now() - interval '14 days' then 'Lleva más de 14 días sin llegar a Effi: ya no se reenvía solo'
        end, 'intentos', intentos,
        'orden', orden_id, 'remision', remision_id, 'total', total, 'guia', guia, 'transportadora', transportadora, 'ciudad', ciudad,
        'estado_effi', estado_guia_effi, 'cambio_guia', cambio_guia
      ) order by creado_en desc, clave) from pagina), '[]'::jsonb)
  ) into r;
  return r;
end $$;
revoke all on function public.dpq_panel_pedidos(text, date, date, text, text, int) from public, anon;
grant execute on function public.dpq_panel_pedidos(text, date, date, text, text, int) to authenticated;

-- ── Panel: tiendas y LucidBot ─────────────────────────────────────────────────────────────────────────────────────
-- Con el módulo `pedidos` se ve la marca y su enlace de LucidBot; qué falta por configurar y los errores, solo el dueño.
create function public.dpq_panel_tiendas() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_dueno boolean := public.app_es_owner();
  v_cuentas text[] := public.app_cuentas_visibles('pedidos');
begin
  return coalesce((select jsonb_agg(
    jsonb_build_object('marca', t.marca, 'shop', t.shop, 'activa', t.activa, 'lucidbot_url', t.lucidbot_url)
    || case when not v_dueno then '{}'::jsonb else jsonb_build_object(
      'cuenta', t.cuenta_effi, 'ultimo_sync_en', t.ultimo_sync_en, 'ultimo_sync', t.ultimo_sync,
      'api_key', exists (select 1 from vault.secrets s where s.name = 'effi_api_key_' || t.cuenta_effi),
      'variantes_shopify', t.variantes_shopify,
      'variantes', (select count(*) from public.dpq_mapa_variantes m where m.marca = t.marca),
      'variantes_sin_effi', (select count(*) from public.dpq_mapa_variantes m where m.marca = t.marca and m.effi_articulo is null),
      'ciudades', (select count(*) from public.dpq_ciudades_effi),
      'falta', to_jsonb(array_remove(array[
        case when t.cuenta_effi is null then 'cuenta_effi' end,
        case when t.location_id is null then 'location_id' end,
        case when t.effi_sucursal is null then 'effi_sucursal' end,
        case when t.effi_bodega is null then 'effi_bodega' end,
        case when t.effi_cliente is null then 'effi_cliente' end,
        case when t.effi_centro_costos is null then 'effi_centro_costos' end,
        case when t.effi_forma_pago_cod is null then 'effi_forma_pago_cod' end,
        case when t.effi_forma_pago_linea is null then 'effi_forma_pago_linea' end,
        case when t.effi_articulo_flete is null then 'effi_articulo_flete' end
      ], null))
    ) end order by t.marca)
    from public.dpq_tiendas t where v_dueno or t.cuenta_effi = any (v_cuentas)), '[]'::jsonb);
end $$;
revoke all on function public.dpq_panel_tiendas() from public, anon;
grant execute on function public.dpq_panel_tiendas() to authenticated;

create function public.dpq_lucidbot_guardar(p_marca text, p_url text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(public.app_es_owner(), false) then raise exception 'Solo el dueño puede cambiar LucidBot'; end if;
  update public.dpq_tiendas set lucidbot_url = nullif(trim(p_url), ''), actualizado_en = now() where marca = p_marca;
  if not found then raise exception 'La tienda % todavía no está configurada', p_marca; end if;
end $$;
revoke all on function public.dpq_lucidbot_guardar(text, text) from public, anon;
grant execute on function public.dpq_lucidbot_guardar(text, text) to authenticated;

-- De qué tienda y pedido salió cada guía: Novedades muestra y filtra la marca con esto. Una guía que no nació en las tiendas no sale.
-- Va en un solo jsonb porque PostgREST corta las tablas en 1000 filas sin avisar.
create function public.dpq_marcas_de_guias(p_cuenta text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x order by x.guia), '[]'::jsonb) from (
    select distinct on (b.guia) b.guia, b.marca, b.shopify_nombre as pedido
    from public.dpq_pedidos_base() b
    where b.cuenta = p_cuenta and b.guia is not null and b.creado_en > now() - interval '180 days'
      and b.cuenta = any (public.app_cuentas_visibles_en(array['pedidos', 'novedades']))
    order by b.guia, b.creado_en desc
  ) x;
$$;
revoke all on function public.dpq_marcas_de_guias(text) from public, anon;
grant execute on function public.dpq_marcas_de_guias(text) to authenticated;

-- El feed de Datos pide `pagada` desde que se hizo En vivo, pero la vista nunca la tuvo: la consulta fallaba y el feed salía vacío.
create or replace view public.v_feed_estados with (security_invoker = true) as
select e.cuenta, e.guia, e.fecha_hist_est, e.estado_new, e.estado_new_efficommerce, e.nombre_transportadora_efficommerce,
  g.nombre_ciudad_destinatario, g.nombre_provincia_destinatario, g.valor_recaudo, g.divisa, g.contenido,
  e.est_guia_new_efficommerce, g.fecha_recaudo is not null as pagada
from public.effi_guia_estados e
left join public.effi_guias g on g.cuenta = e.cuenta and g.empresa = e.empresa and g.sucursal = e.sucursal and g.id = e.id_guia;

-- ── Tareas programadas ────────────────────────────────────────────────────────────────────────────────────────────
-- tiendas-sync: inventario, estados y reintentos. No hace nada hasta que exista la URL de las funciones en Vault y haya una tienda activa.
select cron.schedule('tiendas-sync', '*/5 * * * *', $c$
  select net.http_post(url := public.effi_functions_url() || 'tiendas-sync',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'effi_sync_token')),
    body := '{}'::jsonb, timeout_milliseconds := 5000)
  where public.effi_functions_url() is not null and exists (select 1 from public.dpq_tiendas where activa);
$c$);

-- auto-vigilancia y auto-vigilancia-mes solo leen Effi y dicen qué remisión y guía salió de cada orden: SE QUEDAN. La del mes y la del
-- catálogo de novedades se reprograman con la guarda de las demás (sin la URL de las funciones en Vault fallaban en cada turno).
select cron.schedule('auto-vigilancia-mes', '17 * * * *', $c$
  select public.auto_vigilancia_mes_disparar() where public.effi_functions_url() is not null;
$c$);
select cron.schedule('novedades-catalogo', '15 10 * * *', $c$
  select net.http_post(url := public.effi_functions_url() || 'novedades?accion=catalogo',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-sync-token', (select decrypted_secret from vault.decrypted_secrets where name = 'effi_sync_token')),
    body := '{}'::jsonb, timeout_milliseconds := 10000)
  where public.effi_functions_url() is not null;
$c$);

-- Módulos que el contrato no incluye: el agente que crea documentos en Effi, la proveeduría y el gasto de Meta con su TRM.
-- No deben correr en el proyecto del cliente. Para volver a encenderlos se repite el cron.schedule de su migración original.
do $$
declare j text;
begin
  foreach j in array array['auto-convertir', 'proveeduria-30min', 'proveeduria-ventas-10min', 'meta-gasto-hora', 'trm-diaria'] loop
    if exists (select 1 from cron.job where jobname = j) then perform cron.unschedule(j); end if;
  end loop;
end $$;
