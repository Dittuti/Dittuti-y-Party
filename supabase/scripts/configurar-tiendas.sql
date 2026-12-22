-- ════════════════════════════════════════════════════════════════════════════
--  Configurar las dos tiendas (Dituti y Party Queen)
--  Dónde: Supabase → proyecto del cliente → SQL Editor → New query → pega todo.
--  Antes: conectar-cuenta-effi.sql (la cuenta de Effi debe existir).
--  Llena SOLO "TUS DATOS" y dale Run. Se puede repetir: lo que dejes en null conserva su valor.
--  NO escribas aquí el secreto de Shopify: va en los secretos de las funciones.
--
--  Las dos tiendas quedan APAGADAS. Se encienden al final con la última sección de docs/produccion.md.
--  Los ids de Effi salen de:  pnpm integracion:ids --cuenta PAMT_CO
-- ════════════════════════════════════════════════════════════════════════════

do $$
declare
  -- ─────────────── TUS DATOS ───────────────
  v_proyecto           text := 'https://REF_DEL_PROYECTO.supabase.co';  -- Settings → API → Project URL
  v_cuenta             text := 'PAMT_CO';        -- el mismo nombre corto de conectar-cuenta-effi.sql
  v_shop_dituti        text := null;             -- 'algo.myshopify.com'
  v_shop_partyqueen    text := null;             -- 'algo.myshopify.com'
  v_location_dituti    text := null;             -- 'gid://shopify/Location/123' (lo lista: pnpm produccion:revisar)
  v_location_partyqueen text := null;
  -- Ids de Effi (iguales para las dos tiendas; si cambian por tienda, corre el script una vez por tienda con la otra en null)
  v_sucursal           int  := null;
  v_bodega             int  := null;
  v_cliente            int  := null;             -- código del tercero con el que se registran las órdenes
  v_centro_costos      int  := null;
  v_forma_pago_cod     int  := null;             -- contraentrega
  v_forma_pago_linea   int  := null;             -- pago en línea (Mercado Pago)
  v_articulo_flete     int  := null;             -- artículo de servicio "flete"
  v_vendedor           int  := null;             -- solo si la empresa lo exige
  -- Envío del formulario contraentrega, en pesos
  v_envio_valor        int  := null;
  v_envio_gratis_desde int  := null;             -- null = no se toca; 0 = quitar el envío gratis
  -- ─────────────────────────────────────────
  v_marca text;
  v_shop text;
  v_location text;
  v_secreto uuid;
begin
  if v_proyecto !~ '^https://[a-z0-9]{20}\.supabase\.co$' then
    raise exception 'v_proyecto debe ser la URL del proyecto, p. ej. https://abcdefghijklmnopqrst.supabase.co';
  end if;
  if not exists (select 1 from public.effi_accounts where slug = v_cuenta) then
    raise exception 'La cuenta de Effi % no existe todavía: corre primero conectar-cuenta-effi.sql.', v_cuenta;
  end if;
  if v_shop_dituti is null and v_shop_partyqueen is null then
    raise exception 'Pon al menos una tienda (v_shop_dituti o v_shop_partyqueen).';
  end if;

  foreach v_marca in array array['dituti', 'partyqueen'] loop
    v_shop := case v_marca when 'dituti' then v_shop_dituti else v_shop_partyqueen end;
    v_location := case v_marca when 'dituti' then v_location_dituti else v_location_partyqueen end;
    continue when v_shop is null;
    if v_shop !~ '^[a-z0-9-]+\.myshopify\.com$' then
      raise exception 'La tienda % debe ser el dominio myshopify (algo.myshopify.com), no el dominio propio.', v_marca;
    end if;
    if v_location is not null and v_location !~ '^gid://shopify/Location/[0-9]+$' then
      raise exception 'La ubicación de % debe ser gid://shopify/Location/<número>.', v_marca;
    end if;
    insert into public.dpq_tiendas (marca, shop, activa) values (v_marca, v_shop, false) on conflict (marca) do nothing;
    update public.dpq_tiendas set
      shop = v_shop,
      cuenta_effi = v_cuenta,
      location_id = coalesce(v_location, location_id),
      effi_sucursal = coalesce(v_sucursal, effi_sucursal),
      effi_bodega = coalesce(v_bodega, effi_bodega),
      effi_cliente = coalesce(v_cliente, effi_cliente),
      effi_centro_costos = coalesce(v_centro_costos, effi_centro_costos),
      effi_forma_pago_cod = coalesce(v_forma_pago_cod, effi_forma_pago_cod),
      effi_forma_pago_linea = coalesce(v_forma_pago_linea, effi_forma_pago_linea),
      effi_articulo_flete = coalesce(v_articulo_flete, effi_articulo_flete),
      effi_vendedor = coalesce(v_vendedor, effi_vendedor),
      envio_valor = coalesce(v_envio_valor, envio_valor),
      envio_gratis_desde = case when v_envio_gratis_desde = 0 then null else coalesce(v_envio_gratis_desde, envio_gratis_desde) end,
      actualizado_en = now()
    where marca = v_marca;
  end loop;

  -- Con esto las tareas programadas saben a quién llamar (el token que usan lo creó la migración).
  select id into v_secreto from vault.secrets where name = 'effi_functions_url';
  if v_secreto is null then perform vault.create_secret(v_proyecto, 'effi_functions_url');
  else perform vault.update_secret(v_secreto, v_proyecto); end if;
end $$;

-- Cómo quedó (no muestra ningún secreto):
select marca, shop, activa, cuenta_effi, location_id, effi_sucursal, effi_bodega, effi_cliente, effi_centro_costos,
       effi_forma_pago_cod, effi_forma_pago_linea, effi_articulo_flete, envio_valor, envio_gratis_desde
from public.dpq_tiendas order by marca;
