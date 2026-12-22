-- Dituti y Party Queen: integraciones Shopify ↔ Effi (webhook de pagos, configuración de la orden de venta, reintentos).
-- Todo es solo del servidor (service_role) salvo la lectura de pedidos para el dueño en el panel.

-- Datos de Effi que la orden de venta (POST api/orden_v) exige y que dependen de la empresa: NO se inventan, se configuran por tienda.
-- Los ids salen de la propia API de Effi (api/cliente, api/centro_costos, api/forma_pago, api/articulo, api/empleado).
alter table public.dpq_tiendas
  add column effi_cliente int,                 -- `codigo` del tercero con el que se registran las órdenes de la tienda
  add column effi_centro_costos int,           -- id de api/centro_costos (ingresos)
  add column effi_forma_pago_cod int,          -- id de api/forma_pago para pedidos contraentrega
  add column effi_forma_pago_linea int,        -- id de api/forma_pago para pedidos pagados en línea (Mercado Pago)
  add column effi_articulo_flete int,          -- id de api/articulo del servicio "flete" (el envío entra como un concepto más)
  add column effi_vendedor int,                -- código del empleado vendedor, solo si la empresa lo exige en órdenes de venta
  add column effi_dias_entrega int not null default 0 check (effi_dias_entrega between 0 and 30),  -- fecha_entrega = hoy + N días
  add column effi_pais int not null default 47;  -- id de api/pais; Colombia = 47

create index cod_pedidos_shopify on public.cod_pedidos (marca, shopify_id);

-- Pedidos pagados en línea que llegan por el webhook `orders/paid`. Una fila por pedido de Shopify (la llave es el id del pedido),
-- así dos avisos distintos del mismo pedido nunca crean dos órdenes en Effi.
--   recibido        llegó el aviso; falta releer el pedido y crear la orden
--   effi_pendiente  Effi no la creó todavía (caído, rechazo, configuración o datos por completar); el reintento la retoma
--   creado          orden de venta creada en Effi (o ya existía: 409 por idempotency_key)
--   omitido         no corresponde crear orden (contraentrega, prueba, cancelado, no encontrado); `motivo` dice por qué
create table public.dpq_pedidos_pagados (
  marca text not null references public.dpq_tiendas(marca),
  shopify_id text not null check (shopify_id ~ '^gid://shopify/Order/[0-9]+$'),
  shopify_nombre text,
  estado text not null check (estado in ('recibido', 'effi_pendiente', 'creado', 'omitido')),
  motivo text,
  effi_respuesta jsonb,
  effi_orden_id bigint,
  effi_sucursal int,
  error text,
  intentos_effi int not null default 0,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  primary key (marca, shopify_id)
);
create index dpq_pedidos_pagados_pendientes on public.dpq_pedidos_pagados (creado_en) where estado in ('recibido', 'effi_pendiente');

-- Avisos de Shopify ya vistos (X-Shopify-Webhook-Id): Shopify puede entregar el mismo aviso más de una vez.
create table public.dpq_webhooks_vistos (
  webhook_id text primary key check (length(webhook_id) between 1 and 200),
  marca text not null,
  topico text not null,
  recibido_en timestamptz not null default now()
);
create index dpq_webhooks_vistos_antiguos on public.dpq_webhooks_vistos (recibido_en);

-- true si el aviso es nuevo (lo registra), false si ya se había visto. Limpia los de más de 30 días (Shopify reintenta solo por horas).
create function public.dpq_webhook_nuevo(p_id text, p_marca text, p_topico text) returns boolean
language plpgsql security definer set search_path = public as $$
declare nuevo boolean;
begin
  delete from dpq_webhooks_vistos where recibido_en < now() - interval '30 days';
  insert into dpq_webhooks_vistos (webhook_id, marca, topico) values (p_id, p_marca, p_topico)
    on conflict (webhook_id) do nothing returning true into nuevo;
  return coalesce(nuevo, false);
end $$;

alter table public.dpq_pedidos_pagados enable row level security;
alter table public.dpq_webhooks_vistos enable row level security;

-- El dueño ve los pedidos pagados en el panel; nadie escribe desde el navegador. Los avisos vistos no se exponen a nadie.
create policy dpq_pedidos_pagados_dueno on public.dpq_pedidos_pagados for select to authenticated using (public.app_es_owner());

revoke all on public.dpq_pedidos_pagados from anon;
revoke all on public.dpq_webhooks_vistos from anon, authenticated;
revoke all on function public.dpq_webhook_nuevo(text, text, text) from public, anon, authenticated;
grant execute on function public.dpq_webhook_nuevo(text, text, text) to service_role;
