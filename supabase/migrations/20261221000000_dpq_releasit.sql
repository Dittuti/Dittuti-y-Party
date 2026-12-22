-- Releasit COD Form reemplaza al formulario propio en las dos tiendas: sus pedidos contraentrega llegan por el webhook `orders/create`
-- y se guardan en dpq_pedidos_pagados, junto a los pagados en línea. `medio_pago` los distingue en el panel y al reflejar estados
-- (un contraentrega se marca pagado al entregar; uno en línea no).
alter table public.dpq_pedidos_pagados add column medio_pago text check (medio_pago in ('contraentrega', 'en_linea'));
comment on table public.dpq_pedidos_pagados is
  'Pedidos de Shopify que no nacen en el formulario propio: pagados en línea y contraentrega de Releasit (medio_pago).';

create or replace function public.dpq_pedidos_base()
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
    select p.marca, coalesce(p.medio_pago, 'en_linea'), p.shopify_id, p.shopify_id, p.shopify_nombre, p.estado, p.error, p.intentos_effi,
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

-- El origen ya no dice en qué tabla está el pedido, pero la clave sí: la llave del formulario nunca tiene la forma gid://shopify/Order/….
create or replace function public.dpq_marcar_reflejado(p_marca text, p_origen text, p_clave text, p_estado text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_origen is null or p_origen not in ('contraentrega', 'en_linea') then
    raise exception 'Origen desconocido: %', p_origen;
  end if;
  update public.cod_pedidos set estado_reflejado = p_estado, reflejado_en = now(), reflejo_fallido_en = null where marca = p_marca and llave = p_clave;
  update public.dpq_pedidos_pagados set estado_reflejado = p_estado, reflejado_en = now(), reflejo_fallido_en = null where marca = p_marca and shopify_id = p_clave;
end $$;

create or replace function public.dpq_reflejo_fallido(p_marca text, p_origen text, p_clave text) returns void
language sql security definer set search_path = '' as $$
  update public.cod_pedidos set reflejo_fallido_en = now() where marca = p_marca and llave = p_clave;
  update public.dpq_pedidos_pagados set reflejo_fallido_en = now() where marca = p_marca and shopify_id = p_clave;
$$;
