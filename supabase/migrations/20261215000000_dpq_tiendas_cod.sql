-- Dituti y Party Queen (IMT-CTO-0007): tiendas Shopify, formulario contraentrega e inventario desde Effi.
-- Todo es solo del servidor (service_role) salvo la lectura de pedidos para el dueño en el panel.

-- Una fila por tienda. Los tokens de Shopify NO van aquí: van en los secretos de las funciones.
create table public.dpq_tiendas (
  marca text primary key check (marca in ('dituti', 'partyqueen')),
  shop text not null check (shop ~ '^[a-z0-9-]+\.myshopify\.com$'),
  cuenta_effi text references public.effi_accounts(slug),
  location_id text,                         -- gid://shopify/Location/... de donde descuenta inventario
  effi_sucursal int,
  effi_bodega int,
  envio_valor int not null default 0,       -- COP; tarifa plana mientras no haya tabla por ciudad
  envio_gratis_desde int,                   -- COP; null = nunca gratis
  activa boolean not null default false,
  actualizado_en timestamptz not null default now()
);

-- Cruce variante de Shopify ↔ artículo de Effi (por SKU). Se llena al cargar el catálogo.
create table public.dpq_mapa_variantes (
  marca text not null references public.dpq_tiendas(marca),
  variant_id text not null,                 -- gid://shopify/ProductVariant/...
  inventory_item_id text,
  sku text not null,
  effi_articulo text,
  actualizado_en timestamptz not null default now(),
  primary key (marca, variant_id)
);
create index dpq_mapa_variantes_sku on public.dpq_mapa_variantes (marca, upper(sku));

-- Cruce departamento + ciudad → ids de Effi (id_provincia, id_ciudad), cargado desde la API de Effi.
create table public.dpq_ciudades_effi (
  departamento_codigo text not null,
  ciudad_normalizada text not null,
  id_provincia int not null,
  id_ciudad int not null,
  primary key (departamento_codigo, ciudad_normalizada)
);

-- Pedidos del formulario contraentrega. `llave` viene del navegador y evita pedidos dobles.
create table public.cod_pedidos (
  llave text primary key check (llave ~ '^[A-Za-z0-9_-]{16,64}$'),
  marca text not null references public.dpq_tiendas(marca),
  estado text not null check (estado in ('creado', 'effi_pendiente', 'error')),
  shopify_id text,
  shopify_nombre text,
  effi_respuesta jsonb,
  effi_orden_id bigint,                     -- id de la orden de venta (orden_v) que devolvió Effi
  effi_sucursal int,
  error text,
  intentos_effi int not null default 0,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now()
);
create index cod_pedidos_pendientes on public.cod_pedidos (estado) where estado <> 'creado';
create index cod_pedidos_creado on public.cod_pedidos (creado_en desc);

-- Freno por IP (hash, nunca la IP en claro) contra bots y pedidos falsos.
create table public.cod_intentos (
  ip_hash text not null,
  creado_en timestamptz not null default now()
);
create index cod_intentos_ip on public.cod_intentos (ip_hash, creado_en desc);

create function public.cod_permitir(p_ip_hash text, p_max int default 5, p_minutos int default 10) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  delete from cod_intentos where creado_en < now() - interval '1 day';
  select count(*) into n from cod_intentos where ip_hash = p_ip_hash and creado_en > now() - make_interval(mins => p_minutos);
  if n >= p_max then return false; end if;
  insert into cod_intentos (ip_hash) values (p_ip_hash);
  return true;
end $$;

alter table public.dpq_tiendas enable row level security;
alter table public.dpq_mapa_variantes enable row level security;
alter table public.dpq_ciudades_effi enable row level security;
alter table public.cod_pedidos enable row level security;
alter table public.cod_intentos enable row level security;

-- El dueño ve pedidos y configuración en el panel; nadie escribe desde el navegador.
create policy cod_pedidos_dueno on public.cod_pedidos for select to authenticated using (public.app_es_owner());
create policy dpq_tiendas_dueno on public.dpq_tiendas for select to authenticated using (public.app_es_owner());

-- Estado de la guía de cada pedido del formulario, para reflejarlo en Shopify (función tiendas-sync).
-- ⚠️ Cruce provisional: guía cuyo documento de referencia (id_ref) es la orden de venta creada por el formulario.
-- Si Effi encadena orden → remisión → guía, se ajusta aquí con la primera orden real (docs/pendientes-tecnicos.md).
create function public.dpq_pedidos_con_estado(p_marca text) returns table (shopify_id text, estado_effi text)
language sql stable security definer set search_path = public as $$
  select p.shopify_id, coalesce(g.estado_efficommerce, g.estado)
  from cod_pedidos p
  join dpq_tiendas t on t.marca = p.marca
  join effi_guias g on g.cuenta = t.cuenta_effi and g.id_ref = p.effi_orden_id
       and (p.effi_sucursal is null or g.sucursal_ref = p.effi_sucursal)
  where p.marca = p_marca and p.shopify_id is not null and p.effi_orden_id is not null
    and p.creado_en > now() - interval '60 days';
$$;

revoke all on public.dpq_tiendas, public.dpq_mapa_variantes, public.dpq_ciudades_effi, public.cod_pedidos, public.cod_intentos from anon;
revoke all on function public.cod_permitir(text, int, int) from public, anon, authenticated;
grant execute on function public.cod_permitir(text, int, int) to service_role;
revoke all on function public.dpq_pedidos_con_estado(text) from public, anon, authenticated;
grant execute on function public.dpq_pedidos_con_estado(text) to service_role;
