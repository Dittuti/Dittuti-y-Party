// Reglas de la revisión previa a producción: reciben lo que se leyó y dicen qué está bien, qué falta y qué hay que mirar.
// Sin red: la lectura la hace scripts/revisar-produccion.mjs.

export const PERMISOS_SHOPIFY = ['read_products', 'read_orders', 'write_orders', 'write_customers', 'read_locations', 'read_inventory', 'write_inventory'];

/** Campos de dpq_tiendas sin los que no se puede crear la orden en Effi ni sincronizar el inventario. */
export const CAMPOS_TIENDA = [
  'cuenta_effi', 'location_id', 'effi_sucursal', 'effi_bodega', 'effi_cliente', 'effi_centro_costos', 'effi_forma_pago_cod', 'effi_forma_pago_linea', 'effi_articulo_flete',
];

/**
 * Qué debe responder cada función contratada a una llamada sin credenciales. Otro código significa que no está publicada o quedó abierta.
 * `revisarFunciones` las llama con un cuerpo vacío: ninguna llega a escribir.
 */
export const FUNCIONES = {
  'cod-pedido': 403, 'shopify-webhook': 401, 'tiendas-sync': 401, 'effi-sync': 401, 'effi-webhook': 400, 'auto-vigilancia': 401, novedades: 401, registro: 400,
  'effi-ventas': 401, configuracion: 403,
};

export const bien = (titulo, detalle = '') => ({ estado: 'bien', titulo, detalle });
export const falta = (titulo, detalle = '') => ({ estado: 'falta', titulo, detalle });
export const mirar = (titulo, detalle = '') => ({ estado: 'mirar', titulo, detalle });

/** En Shopify, `write_x` incluye `read_x`. */
export function revisarPermisos(concedidos) {
  const tiene = (p) => concedidos.includes(p) || concedidos.includes(p.replace(/^read_/, 'write_'));
  const faltan = PERMISOS_SHOPIFY.filter((p) => !tiene(p));
  return faltan.length ? falta('Permisos de la app', `Faltan: ${faltan.join(', ')}`) : bien('Permisos de la app');
}

export function revisarTienda(t) {
  if (!t) return [falta('Configuración', 'No está en dpq_tiendas: corre supabase/scripts/configurar-tiendas.sql')];
  const vacios = CAMPOS_TIENDA.filter((c) => t[c] == null);
  return [
    vacios.length ? falta('Configuración', `Sin valor: ${vacios.join(', ')}`) : bien('Configuración', `cuenta ${t.cuenta_effi}`),
    t.envio_valor > 0 || t.envio_gratis_desde === 0
      ? bien('Envío contraentrega', `$${t.envio_valor}${t.envio_gratis_desde ? `, gratis desde $${t.envio_gratis_desde}` : ''}`)
      : mirar('Envío contraentrega', 'Está en $0: confirma con el cliente que el envío no se cobra'),
    t.activa ? mirar('Encendida', 'Ya recibe pedidos y sincroniza') : bien('Apagada', 'Se enciende al final'),
  ];
}

export function revisarShopify({ shop, ubicaciones }, tienda) {
  const r = [shop.currencyCode === 'COP' ? bien('Moneda', 'COP') : falta('Moneda', `Está en ${shop.currencyCode}; debe ser COP`)];
  if (shop.ianaTimezone !== 'America/Bogota') r.push(mirar('Zona horaria', `${shop.ianaTimezone}; lo normal es America/Bogota`));
  const lista = ubicaciones.map((u) => `${u.name} = ${u.id}`).join(' · ');
  const u = ubicaciones.find((x) => x.id === tienda.location_id);
  r.push(!u ? falta('Ubicación de inventario', `La configurada no existe. Disponibles: ${lista || 'ninguna'}`)
    : u.isActive ? bien('Ubicación de inventario', u.name) : falta('Ubicación de inventario', `${u.name} está inactiva`));
  return r;
}

/** Debe haber exactamente un aviso por tema (pagados y pedidos nuevos) y apuntar a la función de este proyecto. */
export function revisarWebhook(avisos, esperado, topicos) {
  const faltan = topicos.filter((t) => !avisos.some((a) => a.topic === t && a.uri === esperado));
  const otros = avisos.filter((a) => a.uri !== esperado).length;
  if (faltan.length) return falta('Avisos de pedidos', `Sin registrar ${faltan.join(' y ')}${otros ? ` (hay ${otros} que apunta a otra parte)` : ''}: pnpm produccion:webhook --marca <marca>`);
  if (avisos.length > topicos.length) return mirar('Avisos de pedidos', `Registrados, pero hay ${avisos.length} en total: revisa los que sobran`);
  return bien('Avisos de pedidos');
}

/** Compara contra las variantes que hay en Shopify: las que no cruzaron nunca llegan a dpq_mapa_variantes. */
export function revisarCruce(variantes, mapa) {
  const total = variantes.length;
  const cruzadas = new Map(mapa.map((m) => [m.variant_id, m]));
  const sinEffi = variantes.filter((v) => !cruzadas.get(v.variantId)?.effi_articulo).length;
  const sinInventario = variantes.filter((v) => cruzadas.has(v.variantId) && !cruzadas.get(v.variantId).inventory_item_id).length;
  if (!total) return falta('Productos cruzados', 'La tienda no tiene productos: importa el catálogo');
  if (!mapa.length) return falta('Productos cruzados', 'Ninguno: pnpm integracion:variantes --marca <marca>');
  if (sinEffi || sinInventario) return falta('Productos cruzados', `${total} variantes; ${sinEffi} sin artículo de Effi y ${sinInventario} sin inventario de Shopify`);
  return bien('Productos cruzados', `${total} variantes`);
}

export function revisarFuncion(nombre, codigo) {
  if (codigo === FUNCIONES[nombre]) return bien(nombre, 'publicada y cerrada');
  if (codigo === 404) return falta(nombre, 'sin publicar');
  if (codigo >= 200 && codigo < 300) return falta(nombre, `respondió ${codigo} sin credenciales: revisar antes de seguir`);
  return falta(nombre, `respondió ${codigo}; se esperaba ${FUNCIONES[nombre]}`);
}

export function revisarVariables(v) {
  const faltan = Object.entries(v).filter(([, hay]) => !hay).map(([k]) => k);
  return faltan.length ? falta('Secretos de las funciones', `Sin valor: ${faltan.join(', ')}`) : bien('Secretos de las funciones');
}

const SIGNO = { bien: '🟢', mirar: '🟡', falta: '🔴' };
export const renglon = (r) => `  ${SIGNO[r.estado]} ${r.titulo}${r.detalle ? `: ${r.detalle}` : ''}`;
export const resumen = (todo) => {
  const n = (e) => todo.filter((r) => r.estado === e).length;
  return `${n('bien')} bien · ${n('mirar')} por mirar · ${n('falta')} por resolver`;
};
