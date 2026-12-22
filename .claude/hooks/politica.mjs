// Política del arnés. Claude lee y escribe en todas las cuentas del cliente; lo único que se frena es actuar en la cuenta
// equivocada. Sin efectos, para poder probarla. Responde null (sigue el permiso normal) o 'deny'.

const pasa = null;
const niega = (motivo) => ({ decision: 'deny', motivo });

/** Servicios que el cliente también usa: por aquí solo se entra con los servidores dpq-*. */
const SERVICIOS_DEL_CLIENTE = /supabase|vercel|shopify|effi(?!x)|mercado_?pago|wordpress|railway|cloudflare|hostinger|namecheap/i;
/** Las pone Claude Code mientras falta iniciar sesión: solo dan el enlace para que la persona entre. */
const INICIO_SESION = new Set(['authenticate', 'complete_authentication']);

const SHOPIFY = { 'dpq-shopify-dituti': 'DPQ_SHOPIFY_DITUTI', 'dpq-shopify-partyqueen': 'DPQ_SHOPIFY_PARTYQUEEN' };
const SHOPIFY_LIBRE = new Set(['store_info', 'search_docs_chunks', 'graphql_schema', 'use_skill']);
/** Cambian la cuenta conectada al servidor: romperían la regla de un servidor = una tienda. */
const SHOPIFY_OTRA_TIENDA = new Set(['switch-shop', 'create_store', 'import_mock_shop']);

/** Consultan la cuenta o la documentación: sirven para saber dónde se entró y crear el proyecto. */
const SUPABASE_LIBRE = new Set(['search_docs', 'list_organizations', 'get_organization', 'list_projects', 'get_cost', 'confirm_cost']);

export function partes(nombre) {
  const m = /^mcp__(.+?)__(.+)$/.exec(nombre ?? '');
  return m ? { servidor: m[1], herramienta: m[2] } : null;
}

/** Dominio .myshopify.com que debe responder un servidor de Shopify, o null si aún no está configurado. */
export function tiendaEsperada(servidor, env) {
  const valor = env[SHOPIFY[servidor]] ?? '';
  return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(valor) ? valor : null;
}

/** ¿La respuesta de store_info es de la tienda esperada? El dominio debe aparecer completo, no como parte de otro. */
export function esLaTienda(respuesta, dominio) {
  if (!dominio) return false;
  const texto = typeof respuesta === 'string' ? respuesta : JSON.stringify(respuesta ?? '');
  const dominios = texto.match(/[a-z0-9-]+\.myshopify\.com/g) ?? [];
  return dominios.length > 0 && dominios.every((d) => d === dominio);
}

export function decidir({ nombre, entrada = {}, env = {}, tiendaVerificada = false }) {
  const p = partes(nombre);
  if (!p) return pasa;
  const { servidor, herramienta } = p;

  if (!servidor.startsWith('dpq-')) {
    return SERVICIOS_DEL_CLIENTE.test(servidor)
      ? niega(`«${servidor}» está conectado a otra cuenta, no a la de este cliente. Usa el servidor dpq-* que corresponda (docs/arnes.md).`)
      : pasa;
  }
  if (INICIO_SESION.has(herramienta)) return pasa;

  if (servidor in SHOPIFY) {
    if (SHOPIFY_OTRA_TIENDA.has(herramienta)) return niega('Cada servidor de Shopify tiene su tienda fija: no se cambia ni se crean tiendas desde aquí.');
    if (SHOPIFY_LIBRE.has(herramienta) && !entrada.store) return pasa;
    const tienda = tiendaEsperada(servidor, env);
    if (!tienda) return niega(`Falta el dominio de la tienda: ${SHOPIFY[servidor]} en .claude/settings.json.`);
    if (entrada.store && entrada.store !== tienda) return niega(`«store» no es la tienda de este servidor (${tienda}).`);
    if (!tiendaVerificada) return niega(`Primero llama store_info de ${servidor}: debe responder ${tienda}.`);
    return pasa;
  }

  if (servidor === 'dpq-supabase') {
    if (SUPABASE_LIBRE.has(herramienta)) return pasa;
    if (herramienta === 'create_project') {
      const org = env.DPQ_SUPABASE_ORG ?? '';
      if (!org || org === 'sin-organizacion') return niega('Falta la organización del cliente: DPQ_SUPABASE_ORG en .claude/settings.json (sale en list_organizations).');
      return entrada.organization_id === org ? pasa : niega(`El proyecto se crea solo en la organización del cliente (${org}).`);
    }
    const ref = env.DPQ_SUPABASE_REF ?? '';
    if (!/^[a-z]{20}$/.test(ref)) return niega('Falta el proyecto: DPQ_SUPABASE_REF en .claude/settings.json.');
    if (entrada.branch_id && !entrada.project_id) return pasa;
    return (entrada.project_id ?? entrada.id) === ref ? pasa : niega(`Pasa project_id="${ref}": tu usuario de Supabase puede ver otros proyectos.`);
  }

  if (servidor === 'dpq-vercel') {
    if (['list_teams', 'get_auth_user', 'search_vercel_documentation'].includes(herramienta)) return pasa;
    const equipo = env.DPQ_VERCEL_EQUIPO ?? '';
    if (!/^team_[A-Za-z0-9]+$/.test(equipo)) return niega('Falta el equipo: DPQ_VERCEL_EQUIPO (team_…) en .claude/settings.json.');
    if (entrada.teamId !== equipo || (entrada.slug && entrada.slug !== equipo)) return niega(`Pasa teamId="${equipo}" y no uses slug: tu usuario de Vercel puede ver otros equipos.`);
    return pasa;
  }

  return pasa;
}
