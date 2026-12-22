/* Analítica de las tiendas Dituti y Party Queen (IA Master Tech · IMT-CTO-0007).
 *
 * Un solo modo a la vez, para que ningún evento se cuente doble:
 *   desactivado  no carga ni envía nada (por defecto).
 *   gtm          carga solo Google Tag Manager; los eventos van al dataLayer. Los píxeles se manejan dentro de GTM.
 *   directo      el tema carga el píxel de Meta y/o el de TikTok con su ID; sin GTM.
 *   app          el tema no carga nada y publica los eventos con Shopify.analytics.publish (para la app oficial).
 * Los IDs se validan por formato: si no cumplen, no se carga ni se envía nada.
 * Nunca se mandan datos personales: solo valor, moneda, IDs de producto, número de pedido y event_id.
 *
 * Es una IIFE sin dependencias; expone window.DPQAnalitica (y se puede importar en pruebas).
 */
(function (root) {
  'use strict';

  var RE_GTM = /^GTM-[A-Z0-9]{4,10}$/;
  var RE_META = /^\d{15,16}$/;
  var RE_TIKTOK = /^[A-Z0-9]{16,24}$/;
  var MODOS = ['desactivado', 'gtm', 'directo', 'app'];

  var NOMBRES = {
    ver_producto: { gtm: 'view_item', meta: 'ViewContent', tiktok: 'ViewContent', app: 'dpq_view_item' },
    inicio_cod: { gtm: 'begin_checkout', meta: 'InitiateCheckout', tiktok: 'InitiateCheckout', app: 'dpq_begin_checkout_cod' },
    compra_cod: { gtm: 'purchase', meta: 'Purchase', tiktok: 'CompletePayment', app: 'dpq_purchase_cod' },
  };

  /** Texto limpio: recorta y pasa a mayúsculas (los IDs de GTM y TikTok van en mayúsculas). */
  function limpiarId(v) {
    return typeof v === 'string' ? v.trim().toUpperCase() : '';
  }

  /** Devuelve el ID normalizado si cumple el formato del tipo ('gtm' | 'meta' | 'tiktok'); si no, null. */
  function validarId(tipo, v) {
    var s = limpiarId(v);
    var re = tipo === 'gtm' ? RE_GTM : tipo === 'meta' ? RE_META : tipo === 'tiktok' ? RE_TIKTOK : null;
    return re && re.test(s) ? s : null;
  }

  /** Configuración segura: lo inválido se descarta y un modo sin IDs válidos queda en 'desactivado'. */
  function normalizarConfig(raw) {
    var r = raw && typeof raw === 'object' ? raw : {};
    var modo = MODOS.indexOf(r.modo) >= 0 ? r.modo : 'desactivado';
    var cfg = {
      modo: modo,
      gtm: null,
      meta: null,
      tiktok: null,
      contenido: r.contenido === 'producto' ? 'producto' : 'variante',
      moneda: /^[A-Z]{3}$/.test(String(r.moneda || '')) ? r.moneda : 'COP',
      avisos: [],
    };
    if (modo === 'gtm') {
      cfg.gtm = validarId('gtm', r.gtm);
      if (!cfg.gtm) {
        cfg.modo = 'desactivado';
        cfg.avisos.push('El ID de GTM no tiene el formato GTM-XXXXXXX: no se carga nada.');
      }
    } else if (modo === 'directo') {
      cfg.meta = validarId('meta', r.meta);
      cfg.tiktok = validarId('tiktok', r.tiktok);
      if (r.meta && !cfg.meta) cfg.avisos.push('El ID del píxel de Meta no tiene 15 o 16 dígitos: se ignora.');
      if (r.tiktok && !cfg.tiktok) cfg.avisos.push('El ID del píxel de TikTok no tiene el formato esperado: se ignora.');
      if (!cfg.meta && !cfg.tiktok) cfg.modo = 'desactivado';
    }
    return cfg;
  }

  /** Solo letras, números, guion y guion bajo; máximo 64. */
  function sanitizarId(s) {
    return String(s == null ? '' : s).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
  }

  /**
   * event_id estable para deduplicar:
   *   compra_cod    = la llave de idempotencia del pedido (así coincide con la API de conversiones, si se conecta).
   *   inicio_cod    = ic_<llave>
   *   ver_producto  = vp_<id de la carga de página>
   */
  function construirEventId(tipo, base) {
    var b = sanitizarId(base);
    if (!b || !NOMBRES[tipo]) return '';
    if (tipo === 'compra_cod') return b;
    return ((tipo === 'inicio_cod' ? 'ic_' : 'vp_') + b).slice(0, 64);
  }

  var CLAVE_PII = /(mail|phone|tel|celular|nombre|apellido|name|direccion|address|ciudad|city|indicacion|zip|postal|departamento|cedula|document)/i;
  var VALOR_EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]{2,}/;
  var VALOR_CELULAR = /(^|\D)(\+?57)?\s?3\d{2}[\s-]?\d{3}[\s-]?\d{4}(\D|$)/;

  /** Quita de un objeto cualquier clave o valor que parezca un dato personal. */
  function sinPII(x) {
    if (Array.isArray(x)) return x.map(sinPII);
    if (x && typeof x === 'object') {
      var o = {};
      Object.keys(x).forEach(function (k) {
        if (!CLAVE_PII.test(k)) o[k] = sinPII(x[k]);
      });
      return o;
    }
    // Los IDs (event_id, pedido, producto) no llevan espacios, arroba ni +: solo se revisa texto libre.
    if (typeof x === 'string' && /[\s@+]/.test(x) && (VALOR_EMAIL.test(x) || VALOR_CELULAR.test(x))) return undefined;
    return x;
  }

  /**
   * datos = { valor (pesos), variantIds: [], productId, cantidad, transaccion, base }
   * Devuelve el evento neutral que luego se traduce a cada canal.
   */
  function construirEvento(tipo, datos, cfg) {
    if (!NOMBRES[tipo]) return null;
    var d = datos || {};
    var eventId = construirEventId(tipo, d.base);
    if (!eventId) return null;
    var porProducto = cfg && cfg.contenido === 'producto';
    var ids = (porProducto ? [d.productId] : d.variantIds || []).map(function (i) { return sanitizarId(i); }).filter(Boolean);
    var valor = Number(d.valor);
    var ev = {
      tipo: tipo,
      eventId: eventId,
      valor: isFinite(valor) && valor >= 0 ? Math.round(valor * 100) / 100 : 0,
      moneda: (cfg && cfg.moneda) || 'COP',
      ids: ids,
      cantidad: Math.max(1, Math.min(100, parseInt(d.cantidad, 10) || 1)),
    };
    if (tipo === 'compra_cod' && d.transaccion) ev.transaccion = sanitizarId(String(d.transaccion).replace(/#/g, ''));
    return ev;
  }

  function aGtm(ev) {
    var comercio = {
      currency: ev.moneda,
      value: ev.valor,
      items: ev.ids.map(function (id) { return { item_id: id, quantity: ev.cantidad }; }),
    };
    if (ev.transaccion) comercio.transaction_id = ev.transaccion;
    if (ev.tipo === 'compra_cod') comercio.payment_type = 'contraentrega';
    return { event: NOMBRES[ev.tipo].gtm, event_id: ev.eventId, ecommerce: comercio };
  }

  function aMeta(ev) {
    var p = { value: ev.valor, currency: ev.moneda, content_ids: ev.ids, content_type: 'product', num_items: ev.cantidad };
    return p;
  }

  function aTiktok(ev) {
    return {
      value: ev.valor,
      currency: ev.moneda,
      contents: ev.ids.map(function (id) { return { content_id: id, content_type: 'product', quantity: ev.cantidad }; }),
    };
  }

  function aApp(ev) {
    var p = { event_id: ev.eventId, value: ev.valor, currency: ev.moneda, content_ids: ev.ids, quantity: ev.cantidad };
    if (ev.transaccion) p.transaction_id = ev.transaccion;
    return p;
  }

  /**
   * Envía un evento por el canal del modo activo. Devuelve el evento enviado o null si no se envió
   * (modo desactivado, evento inválido o ya enviado antes con el mismo tipo y event_id).
   */
  function emitir(tipo, datos, cfg, w) {
    var c = cfg || estado.cfg;
    var win = w || root;
    if (!c || c.modo === 'desactivado') return null;
    var ev = construirEvento(tipo, datos, c);
    if (!ev) return null;
    var enviados = (win.__dpqEnviados = win.__dpqEnviados || {});
    var clave = tipo + '|' + ev.eventId;
    if (enviados[clave]) return null;
    enviados[clave] = true;
    var n = NOMBRES[tipo];
    try {
      if (c.modo === 'gtm') {
        win.dataLayer = win.dataLayer || [];
        win.dataLayer.push({ ecommerce: null });
        win.dataLayer.push(sinPII(aGtm(ev)));
      } else if (c.modo === 'directo') {
        if (c.meta && typeof win.fbq === 'function') win.fbq('track', n.meta, sinPII(aMeta(ev)), { eventID: ev.eventId });
        if (c.tiktok && win.ttq && typeof win.ttq.track === 'function') win.ttq.track(n.tiktok, sinPII(aTiktok(ev)), { event_id: ev.eventId });
      } else if (c.modo === 'app') {
        var pub = win.Shopify && win.Shopify.analytics && win.Shopify.analytics.publish;
        if (typeof pub === 'function') pub.call(win.Shopify.analytics, n.app, sinPII(aApp(ev)));
      }
    } catch (e) {
      /* Un fallo de analítica nunca debe romper la compra. */
    }
    return ev;
  }

  function cargarScript(d, src) {
    var s = d.createElement('script');
    s.async = true;
    s.src = src;
    var primero = d.getElementsByTagName('script')[0];
    if (primero && primero.parentNode) primero.parentNode.insertBefore(s, primero);
    else d.head.appendChild(s);
  }

  function cargarGtm(w, d, id) {
    w.dataLayer = w.dataLayer || [];
    w.dataLayer.push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' });
    cargarScript(d, 'https://www.googletagmanager.com/gtm.js?id=' + encodeURIComponent(id));
  }

  function cargarMeta(w, d, id) {
    if (w.fbq) return; // ya lo cargó otra cosa (otra app o GTM): no lo duplicamos
    var n = (w.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); });
    if (!w._fbq) w._fbq = n;
    n.push = n;
    n.loaded = true;
    n.version = '2.0';
    n.queue = [];
    cargarScript(d, 'https://connect.facebook.net/en_US/fbevents.js');
    w.fbq('init', id);
    w.fbq('track', 'PageView');
  }

  function cargarTiktok(w, d, id) {
    if (w.ttq && w.ttq._i) return;
    var t = 'ttq';
    var q = (w[t] = w[t] || []);
    w.TiktokAnalyticsObject = t;
    q.methods = ['page', 'track', 'identify', 'instances', 'debug', 'on', 'off', 'once', 'ready', 'alias', 'group', 'enableCookie', 'disableCookie'];
    q.setAndDefer = function (o, m) {
      o[m] = function () { o.push([m].concat(Array.prototype.slice.call(arguments, 0))); };
    };
    for (var i = 0; i < q.methods.length; i++) q.setAndDefer(q, q.methods[i]);
    q._i = q._i || {};
    q._i[id] = [];
    q._t = q._t || {};
    q._t[id] = +new Date();
    cargarScript(d, 'https://analytics.tiktok.com/i18n/pixel/events.js?sdkid=' + encodeURIComponent(id) + '&lib=' + t);
    q.page();
  }

  var estado = { cfg: null, idCarga: '' };

  function idCarga() {
    try {
      if (root.crypto && root.crypto.getRandomValues) {
        var a = new Uint8Array(12);
        root.crypto.getRandomValues(a);
        return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
      }
    } catch (e) { /* sigue abajo */ }
    return String(new Date().getTime()) + Math.random().toString(36).slice(2, 10);
  }

  function leerJson(d, id) {
    var el = d.getElementById(id);
    if (!el) return null;
    try { return JSON.parse(el.textContent); } catch (e) { return null; }
  }

  /** Lee la configuración que escribe el tema, carga lo que toque y avisa de lo ignorado. */
  function iniciar(w, d) {
    var win = w || root;
    var doc = d || (typeof document !== 'undefined' ? document : null);
    if (!doc || estado.iniciado) return estado.cfg;
    estado.iniciado = true;
    var cfg = normalizarConfig(leerJson(doc, 'dpq-config'));
    estado.cfg = cfg;
    estado.idCarga = idCarga();
    if (cfg.avisos.length && win.console && win.console.warn) {
      cfg.avisos.forEach(function (a) { win.console.warn('[analítica] ' + a); });
    }
    if (cfg.modo === 'gtm') cargarGtm(win, doc, cfg.gtm);
    if (cfg.modo === 'directo') {
      if (cfg.meta) cargarMeta(win, doc, cfg.meta);
      if (cfg.tiktok) cargarTiktok(win, doc, cfg.tiktok);
    }
    var prod = leerJson(doc, 'dpq-producto');
    if (prod && cfg.modo !== 'desactivado') {
      emitir('ver_producto', { base: estado.idCarga, valor: prod.valor, variantIds: [prod.variantId], productId: prod.productId, cantidad: 1 }, cfg, win);
    }
    return cfg;
  }

  var api = {
    validarId: validarId,
    normalizarConfig: normalizarConfig,
    sanitizarId: sanitizarId,
    construirEventId: construirEventId,
    construirEvento: construirEvento,
    sinPII: sinPII,
    emitir: emitir,
    iniciar: iniciar,
    config: function () { return estado.cfg; },
    nuevoIdCarga: idCarga,
  };
  root.DPQAnalitica = api;

  if (typeof document !== 'undefined' && root === (typeof window !== 'undefined' ? window : null)) iniciar(root, document);
})(typeof globalThis !== 'undefined' ? globalThis : this);
