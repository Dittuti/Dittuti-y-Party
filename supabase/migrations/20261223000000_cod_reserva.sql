-- Reserva de la llave del formulario contraentrega ANTES de crear el pedido en Shopify.
-- Sin esto, dos envíos en el mismo instante con la misma llave podían crear dos pedidos: el registro se guardaba al final.
-- La reserva es una fila `error` con error = 'procesando' (no cambia los estados que leen el panel y el reintento).
-- Se puede retomar si el intento anterior falló de verdad (otro error, sin pedido en Shopify) o si la reserva lleva
-- más de 2 minutos (el intento murió a mitad).

create function public.cod_reservar(p_llave text, p_marca text) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_llave text;
begin
  insert into cod_pedidos as c (llave, marca, estado, error)
  values (p_llave, p_marca, 'error', 'procesando')
  on conflict (llave) do update set estado = 'error', error = 'procesando', actualizado_en = now()
    where c.estado = 'error' and c.shopify_id is null
      and (c.error is distinct from 'procesando' or c.actualizado_en < now() - interval '2 minutes')
  returning c.llave into v_llave;
  return v_llave is not null;
end $$;

revoke all on function public.cod_reservar(text, text) from public, anon, authenticated;
grant execute on function public.cod_reservar(text, text) to service_role;
