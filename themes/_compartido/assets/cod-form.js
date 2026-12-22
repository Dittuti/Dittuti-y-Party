/* Formulario contraentrega · IA Master Tech (IMT-CTO-0007). Sin dependencias.
 *
 * Contrato con el servidor (supabase/functions/cod-pedido y packages/cod/src/validar.ts), que no se cambia aquí:
 *   POST JSON { llave, marca, nombre, apellido, telefono, email?, departamento, ciudad, direccion, indicaciones?,
 *               lineas: [{ variantId, cantidad }], atribucion, sitio_web }
 *   200 { ok: true, pedido, repetido? } · 400 { errores: { campo | _ } } · 409 { errores: { lineas } } (agotado)
 *   429 / 502 { errores: { _ } } · 403 origen no permitido · 413 cuerpo muy grande
 * Los precios, el stock y el envío los pone el servidor; lo que se muestra aquí es solo referencia.
 *
 * Comportamiento:
 *   - Una llave de idempotencia por intento: doble clic, reintento por red o por tiempo agotado reusan la misma
 *     llave (el servidor no duplica el pedido). Se renueva al terminar bien o si el pedido cambia (variante o cantidad).
 *   - Estados: abierto, enviando, error de campo, error general, éxito. Un solo envío a la vez.
 *   - Accesibilidad: labels, aria-invalid + aria-describedby por campo, error general con role="alert",
 *     estado con aria-live, foco al primer campo con error, trampa de foco, Escape, devolver el foco al botón.
 *   - Sin JS: el botón queda oculto y se muestra la alternativa de <noscript>.
 *   - Modo carrito: lee /cart.js al abrir y, si el pedido sale bien, vacía el carrito.
 */
(function () {
  'use strict';

  var ATRIB = /^(utm_(source|medium|campaign|content|term)|fbclid|ttclid|gclid)$/;
  var MAX_LINEAS = 10;
  var MAX_CANTIDAD = 10;
  var TIEMPO_ESPERA_MS = 20000;
  var CAMPOS = ['nombre', 'apellido', 'telefono', 'email', 'departamento', 'ciudad', 'direccion', 'indicaciones'];

  // Guarda utm_*, fbclid, ttclid y gclid de la URL de entrada para la atribución (nunca datos personales).
  try {
    var q = new URLSearchParams(location.search);
    var prev = JSON.parse(sessionStorage.getItem('cod_atribucion') || '{}');
    q.forEach(function (v, k) { if (ATRIB.test(k)) prev[k] = String(v).slice(0, 200); });
    sessionStorage.setItem('cod_atribucion', JSON.stringify(prev));
  } catch (e) { /* sin sessionStorage: se manda sin atribución */ }

  function llaveNueva() {
    var s = '';
    try {
      if (window.crypto && crypto.randomUUID) s = crypto.randomUUID();
      else if (window.crypto && crypto.getRandomValues) {
        var a = new Uint8Array(16);
        crypto.getRandomValues(a);
        s = Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
      }
    } catch (e) { s = ''; }
    if (!s) s = String(Date.now()) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    s = s.replace(/[^A-Za-z0-9_-]/g, '');
    return s.length >= 16 ? s.slice(0, 64) : (s + '0000000000000000').slice(0, 16);
  }

  var moneda = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
  var pesos = function (n) { return moneda.format(n); };

  function el(raiz, sel) { return raiz.querySelector(sel); }
  function todos(raiz, sel) { return Array.prototype.slice.call(raiz.querySelectorAll(sel)); }

  var FOCABLES = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]):not([tabindex="-1"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  function iniciar(raiz) {
    if (raiz.dataset.codListo) return;
    var endpoint = raiz.dataset.endpoint;
    var dialogo = el(raiz, '[data-cod-dialogo]');
    var form = el(raiz, '[data-cod-form]');
    if (!endpoint || !dialogo || !form) return; // sin endpoint o sin marcado: el botón sigue oculto
    raiz.dataset.codListo = '1';

    var modo = raiz.dataset.modo === 'carrito' ? 'carrito' : 'producto';
    var botonAbrir = el(raiz, '[data-cod-abrir]');
    var textoAbrir = el(raiz, '[data-cod-abrir-texto]');
    var confianza = el(raiz, '[data-cod-confianza]');
    var panelExito = el(raiz, '[data-cod-exito]');
    var errorGeneral = el(raiz, '[data-cod-error]');
    var estado = el(raiz, '[data-cod-estado]');
    var botonEnviar = el(raiz, '[data-cod-enviar]');
    var textoEnviar = el(raiz, '[data-cod-enviar-texto]');
    var totalEl = el(raiz, '[data-cod-total]');
    var selVariante = el(raiz, '[data-cod-variante]');
    var inputCant = form.elements.cantidad || null;
    var listaLineas = el(raiz, '[data-cod-lineas]');
    var textoConfirmar = raiz.dataset.textoConfirmar || 'Confirmar pedido';
    var textoBoton = raiz.dataset.textoBoton || 'Pedir y pagar al recibir';

    var variantes = [];
    var scriptVar = el(raiz, '[data-cod-variantes]');
    if (scriptVar) { try { variantes = JSON.parse(scriptVar.textContent); } catch (e) { variantes = []; } }
    var codigosDep = {};
    todos(form, 'select[name="departamento"] option').forEach(function (o) { if (o.value) codigosDep[o.value] = true; });

    var enviando = false;
    var exito = false;
    var llave = llaveNueva();
    var firmaIntento = '';
    var lineasCarrito = [];
    var cartError = '';
    var abridor = null;
    var varianteId = '';

    /* ------------------------------ variante, cantidad y total ------------------------------ */

    function porId(id) {
      for (var i = 0; i < variantes.length; i++) if (String(variantes[i].id) === String(id)) return variantes[i];
      return null;
    }

    function cantidad() {
      if (!inputCant) return 1;
      var n = parseInt(inputCant.value, 10);
      return isFinite(n) ? Math.max(1, Math.min(MAX_CANTIDAD, n)) : 1;
    }

    function lineas() {
      if (modo === 'carrito') return lineasCarrito.slice();
      return varianteId ? [{ variantId: String(varianteId), cantidad: cantidad() }] : [];
    }

    function totalPesos() {
      if (modo === 'carrito') return lineasCarrito.reduce(function (s, l) { return s + (l.precio || 0) * l.cantidad; }, 0) / 100;
      var v = porId(varianteId);
      return v ? (v.precio / 100) * cantidad() : 0;
    }

    function pintarTotal() {
      totalEl.textContent = totalPesos() > 0 ? pesos(totalPesos()) : '—';
    }

    function llenarSelectVariantes() {
      if (!selVariante || selVariante.tagName !== 'SELECT') return;
      selVariante.innerHTML = '';
      variantes.forEach(function (v) {
        var o = document.createElement('option');
        o.value = String(v.id);
        o.textContent = v.titulo + (v.disponible ? '' : ' · agotado');
        o.disabled = !v.disponible;
        selVariante.appendChild(o);
      });
    }

    function varianteDePagina() {
      var inp = document.querySelector('form[action*="/cart/add"] input[name="id"], form[id^="product-form-"] input[name="id"]');
      return inp && inp.value ? String(inp.value) : '';
    }

    function cantidadDePagina() {
      var inp = document.querySelector('form[action*="/cart/add"] input[name="quantity"], form[id^="product-form-"] input[name="quantity"], product-info input[name="quantity"]');
      var n = inp ? parseInt(inp.value, 10) : 1;
      return isFinite(n) ? Math.max(1, Math.min(MAX_CANTIDAD, n)) : 1;
    }

    /** Pone el botón principal en su estado según la variante actual (disponible o agotada). */
    function pintarBoton() {
      if (modo === 'carrito') {
        botonAbrir.disabled = false;
        return;
      }
      var v = porId(varianteId);
      var agotado = !v || !v.disponible;
      botonAbrir.disabled = agotado;
      botonAbrir.setAttribute('aria-disabled', agotado ? 'true' : 'false');
      textoAbrir.textContent = agotado ? (v ? 'Agotado' : 'No disponible') : textoBoton;
    }

    function fijarVariante(id) {
      if (modo !== 'producto') return;
      var v = porId(id) || porId(varianteId);
      if (v && String(v.id) !== String(varianteId)) varianteId = String(v.id);
      if (selVariante && selVariante.tagName === 'SELECT' && varianteId) selVariante.value = varianteId;
      else if (selVariante && selVariante.type === 'hidden' && varianteId) selVariante.value = varianteId;
      pintarBoton();
      pintarTotal();
    }

    if (modo === 'producto') {
      llenarSelectVariantes();
      var inicial = selVariante && selVariante.value ? selVariante.value : (variantes[0] && String(variantes[0].id)) || '';
      varianteId = varianteDePagina() || inicial;
      fijarVariante(varianteId);

      // Dawn avisa los cambios de variante por pubsub y dispara "change" en input[name=id]; escuchamos las dos.
      if (typeof window.subscribe === 'function' && window.PUB_SUB_EVENTS && window.PUB_SUB_EVENTS.variantChange) {
        window.subscribe(window.PUB_SUB_EVENTS.variantChange, function (ev) {
          var v = ev && ev.data && ev.data.variant;
          if (v && v.id) fijarVariante(String(v.id));
          else { varianteId = ''; pintarBoton(); }
        });
      }
      document.addEventListener('change', function (ev) {
        var t = ev.target;
        if (t && t.name === 'id' && t.form && /\/cart\/add/.test(t.form.getAttribute('action') || '')) fijarVariante(String(t.value));
      });
    } else {
      pintarBoton();
    }

    if (selVariante && selVariante.tagName === 'SELECT') {
      selVariante.addEventListener('change', function () { varianteId = selVariante.value; pintarBoton(); pintarTotal(); });
    }
    if (inputCant) {
      inputCant.addEventListener('input', pintarTotal);
      inputCant.addEventListener('change', function () { inputCant.value = String(cantidad()); pintarTotal(); });
      var menos = el(raiz, '[data-cod-menos]');
      var mas = el(raiz, '[data-cod-mas]');
      if (menos) menos.addEventListener('click', function () { inputCant.value = String(Math.max(1, cantidad() - 1)); pintarTotal(); });
      if (mas) mas.addEventListener('click', function () { inputCant.value = String(Math.min(MAX_CANTIDAD, cantidad() + 1)); pintarTotal(); });
    }

    /* ------------------------------ errores y estado ------------------------------ */

    function campoDe(nombre) { return el(form, '[data-campo="' + nombre + '"]'); }

    function limpiarErrores() {
      errorGeneral.hidden = true;
      errorGeneral.textContent = '';
      todos(form, '[data-campo]').forEach(function (c) {
        var e = el(c, '[data-error]');
        var inp = el(c, 'input, select');
        if (e) { e.hidden = true; e.textContent = ''; }
        if (inp) inp.removeAttribute('aria-invalid');
      });
    }

    function errorCampo(nombre, mensaje) {
      var c = campoDe(nombre);
      if (!c) return false;
      var e = el(c, '[data-error]');
      var inp = el(c, 'input, select');
      if (e) { e.textContent = mensaje; e.hidden = false; }
      if (inp) inp.setAttribute('aria-invalid', 'true');
      return true;
    }

    function mostrarErrores(errores) {
      limpiarErrores();
      var primero = null;
      var generales = [];
      Object.keys(errores).forEach(function (k) {
        var msg = errores[k];
        var mapa = k === 'lineas' ? 'cantidad' : k;
        if (errorCampo(mapa, msg)) {
          var c = campoDe(mapa);
          var inp = c && el(c, 'input, select');
          if (inp && !primero && CAMPOS.concat(['cantidad']).indexOf(mapa) >= 0) primero = inp;
          if (k === 'lineas') generales.push(msg);
        } else generales.push(msg);
      });
      if (generales.length) {
        errorGeneral.textContent = generales.join(' ');
        errorGeneral.hidden = false;
      }
      var ordenados = CAMPOS.map(function (n) { var c = campoDe(n); return c && el(c, 'input, select'); }).filter(Boolean);
      var invalido = ordenados.filter(function (i) { return i.getAttribute('aria-invalid') === 'true'; })[0] || primero;
      if (invalido) invalido.focus();
      else if (!errorGeneral.hidden) errorGeneral.focus();
    }

    function ponerEnviando(si) {
      enviando = si;
      botonEnviar.disabled = si;
      botonEnviar.setAttribute('aria-busy', si ? 'true' : 'false');
      textoEnviar.textContent = si ? 'Enviando…' : textoConfirmar;
      form.classList.toggle('cod__form--enviando', si);
      estado.textContent = si ? 'Enviando tu pedido…' : '';
    }

    /* ------------------------------ abrir, cerrar, foco ------------------------------ */

    var soportaModal = typeof dialogo.showModal === 'function';

    function bloquearPagina(si) { document.documentElement.classList.toggle('cod-bloqueado', si); }

    function cerrar() {
      if (enviando) return; // no se cierra mientras se envía: se perdería la respuesta
      if (soportaModal && dialogo.open) dialogo.close();
      else dialogo.removeAttribute('open');
      bloquearPagina(false);
      if (exito) reiniciarTrasExito();
      if (abridor && document.contains(abridor)) abridor.focus();
    }

    function reiniciarTrasExito() {
      form.reset(); // borra los datos personales del navegador
      form.hidden = false;
      panelExito.hidden = true;
      exito = false;
      limpiarErrores();
      if (inputCant) inputCant.value = '1';
      if (modo === 'producto') fijarVariante(varianteDePagina() || varianteId); // reset() deja el select en su primera opción
      if (modo === 'carrito') window.location.reload();
    }

    function enfocarPrimero() {
      var t = el(raiz, '.cod__titulo');
      if (t) t.focus();
    }

    function atraparFoco(ev) {
      if (ev.key !== 'Tab') return;
      var f = todos(dialogo, FOCABLES).filter(function (n) { return n.offsetParent !== null || n === document.activeElement; });
      if (!f.length) return;
      var primero = f[0];
      var ultimo = f[f.length - 1];
      var activo = document.activeElement;
      if (ev.shiftKey && (activo === primero || !dialogo.contains(activo))) { ev.preventDefault(); ultimo.focus(); }
      else if (!ev.shiftKey && (activo === ultimo || !dialogo.contains(activo))) { ev.preventDefault(); primero.focus(); }
    }

    dialogo.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') { ev.preventDefault(); cerrar(); return; }
      atraparFoco(ev);
    });
    dialogo.addEventListener('cancel', function (ev) { ev.preventDefault(); cerrar(); });
    dialogo.addEventListener('click', function (ev) { if (ev.target === dialogo) cerrar(); });
    todos(raiz, '[data-cod-cerrar]').forEach(function (b) { b.addEventListener('click', cerrar); });

    function cargarCarrito() {
      return fetch('/cart.js', { headers: { Accept: 'application/json' } })
        .then(function (r) { return r.json(); })
        .then(function (c) {
          lineasCarrito = (c.items || []).map(function (i) {
            return { variantId: String(i.variant_id), cantidad: i.quantity, precio: i.final_price, titulo: i.product_title + (i.variant_title ? ' · ' + i.variant_title : '') };
          });
          cartError = '';
          if (!lineasCarrito.length) cartError = 'Tu carrito está vacío. Agrega productos para pedir.';
          else if (lineasCarrito.length > MAX_LINEAS) cartError = 'Tu pedido tiene más de ' + MAX_LINEAS + ' productos distintos. Haz dos pedidos o quita algunos.';
          else if (lineasCarrito.some(function (l) { return l.cantidad > MAX_CANTIDAD; })) cartError = 'Máximo ' + MAX_CANTIDAD + ' unidades de cada producto por pedido. Ajusta las cantidades del carrito.';
        })
        .catch(function () { lineasCarrito = []; cartError = 'No pudimos leer tu carrito. Recarga la página e intenta de nuevo.'; })
        .then(function () {
          listaLineas.innerHTML = '';
          lineasCarrito.forEach(function (l) {
            var li = document.createElement('li');
            li.textContent = l.cantidad + ' × ' + l.titulo;
            listaLineas.appendChild(li);
          });
          pintarTotal();
        });
    }

    function abrir() {
      if (enviando) return;
      abridor = botonAbrir;
      limpiarErrores();
      panelExito.hidden = true;
      form.hidden = false;
      exito = false;
      if (modo === 'producto') {
        var dePagina = varianteDePagina();
        if (dePagina) fijarVariante(dePagina);
        if (inputCant) inputCant.value = String(cantidadDePagina());
        pintarTotal();
      }
      var listo = modo === 'carrito' ? cargarCarrito() : Promise.resolve();
      listo.then(function () {
        bloquearPagina(true);
        if (soportaModal) dialogo.showModal();
        else dialogo.setAttribute('open', '');
        if (cartError) {
          errorGeneral.textContent = cartError;
          errorGeneral.hidden = false;
          botonEnviar.disabled = true;
        } else {
          botonEnviar.disabled = false;
        }
        enfocarPrimero();
        if (window.DPQAnalitica) {
          var ls = lineas();
          window.DPQAnalitica.emitir('inicio_cod', { base: llave, valor: totalPesos(), variantIds: ls.map(function (l) { return l.variantId; }), productId: raiz.dataset.productoId, cantidad: ls.reduce(function (s, l) { return s + l.cantidad; }, 0) });
        }
      });
    }

    botonAbrir.addEventListener('click', abrir);

    /* ------------------------------ envío ------------------------------ */

    function cuerpoDe(datos) {
      var atribucion = {};
      try { atribucion = JSON.parse(sessionStorage.getItem('cod_atribucion') || '{}'); } catch (e) { atribucion = {}; }
      return {
        llave: llave,
        marca: raiz.dataset.marca,
        nombre: datos.nombre.value, apellido: datos.apellido.value, telefono: datos.telefono.value, email: datos.email.value,
        departamento: datos.departamento.value, ciudad: datos.ciudad.value, direccion: datos.direccion.value, indicaciones: datos.indicaciones.value,
        lineas: lineas().map(function (l) { return { variantId: l.variantId, cantidad: l.cantidad }; }),
        atribucion: atribucion,
        sitio_web: datos.sitio_web.value,
      };
    }

    function porErrorRed(msg) {
      errorGeneral.textContent = msg;
      errorGeneral.hidden = false;
      errorGeneral.focus();
    }

    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (enviando) return; // doble clic o Enter repetido
      limpiarErrores();
      if (cartError) { errorGeneral.textContent = cartError; errorGeneral.hidden = false; errorGeneral.focus(); return; }
      var cuerpo = cuerpoDe(form.elements);

      // Si el pedido cambió desde el último intento, es otro pedido: llave nueva.
      var firma = JSON.stringify(cuerpo.lineas);
      if (firmaIntento && firma !== firmaIntento) llave = llaveNueva();
      firmaIntento = firma;
      cuerpo.llave = llave;

      var v = window.DPQCodValidar && window.DPQCodValidar.validarFormulario(cuerpo, { departamentos: codigosDep });
      if (v && !v.ok) { mostrarErrores(v.errores); return; }

      ponerEnviando(true);
      var control = typeof AbortController === 'function' ? new AbortController() : null;
      var plazo = setTimeout(function () { if (control) control.abort(); }, TIEMPO_ESPERA_MS);

      fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo), signal: control ? control.signal : undefined })
        .then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (j) { return { res: res, j: j }; });
        })
        .then(function (r) {
          var res = r.res;
          var j = r.j || {};
          if (res.ok && j.ok) {
            var ls = cuerpo.lineas;
            var valor = totalPesos();
            if (window.DPQAnalitica) {
              window.DPQAnalitica.emitir('compra_cod', { base: llave, valor: valor, variantIds: ls.map(function (l) { return l.variantId; }), productId: raiz.dataset.productoId, cantidad: ls.reduce(function (s, l) { return s + l.cantidad; }, 0), transaccion: j.pedido });
            }
            el(raiz, '[data-cod-numero]').textContent = j.pedido || '';
            form.hidden = true;
            panelExito.hidden = false;
            exito = true;
            llave = llaveNueva();
            firmaIntento = '';
            estado.textContent = 'Pedido recibido. Número ' + (j.pedido || '');
            if (modo === 'carrito') { try { fetch('/cart/clear.js', { method: 'POST' }); } catch (e) { /* el carrito se puede vaciar a mano */ } }
            var t = el(panelExito, '[data-cod-exito-titulo]');
            if (t) t.focus();
            return;
          }
          var errores = j && j.errores && typeof j.errores === 'object' ? j.errores : {};
          if (res.status === 409) errores = { lineas: errores.lineas || 'Uno de los productos se agotó. Revisa tu pedido.' };
          else if (res.status === 429) errores = { _: errores._ || 'Hay muchos intentos seguidos. Espera un minuto y vuelve a intentar.' };
          else if (res.status === 403) errores = { _: 'No pudimos validar tu pedido desde esta página. Escríbenos por WhatsApp.' };
          else if (res.status === 413) errores = { _: 'El pedido es demasiado grande. Intenta con menos productos.' };
          else if (res.status >= 500 || !Object.keys(errores).length) errores = { _: errores._ || 'No pudimos registrar el pedido. Intenta de nuevo en un momento; no se cobra nada.' };
          mostrarErrores(errores);
        })
        .catch(function (e) {
          var abortado = e && e.name === 'AbortError';
          porErrorRed(abortado
            ? 'El envío tardó demasiado. Puedes intentar de nuevo: tu pedido no se duplica.'
            : 'Sin conexión. Revisa tu internet e intenta de nuevo; tu pedido no se duplica.');
        })
        .then(function () {
          clearTimeout(plazo);
          ponerEnviando(false);
        });
    });

    // Todo listo: se muestra el botón (hasta aquí estaba oculto para quien no tiene JavaScript).
    botonAbrir.hidden = false;
    if (confianza) confianza.hidden = false;
  }

  function arrancar() { todos(document, '[data-cod]').forEach(iniciar); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar);
  else arrancar();
  // El editor de temas vuelve a pintar las secciones: se inicia también ahí.
  document.addEventListener('shopify:section:load', arrancar);
})();
