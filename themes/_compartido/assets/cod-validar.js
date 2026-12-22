/* Validación del formulario de contraentrega en el navegador (IA Master Tech · IMT-CTO-0007).
 *
 * Es un espejo de packages/cod/src/validar.ts: sirve para avisar al cliente antes de enviar. La validación que
 * cuenta es la del servidor (función cod-pedido); si cambia una, hay que cambiar la otra. Una prueba
 * (scripts/test/cod-validar.test.ts) compara las dos con los mismos casos.
 * Expone window.DPQCodValidar; sin dependencias.
 */
(function (root) {
  'use strict';

  var MAX_LINEAS = 10;
  var MAX_CANTIDAD = 10;

  function limpio(v, max) {
    return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max || 120) : '';
  }

  /** Celular colombiano: 10 dígitos que empiezan por 3. Acepta +57, espacios y guiones. */
  function normalizarCelular(v) {
    var d = String(v == null ? '' : v).replace(/[^\d]/g, '');
    if (d.length === 12 && d.indexOf('57') === 0) d = d.slice(2);
    return /^3\d{9}$/.test(d) ? d : null;
  }

  /**
   * entrada: los mismos campos que recibe cod-pedido.
   * opciones.departamentos: lista o conjunto de códigos válidos (en el tema salen de las opciones del select).
   * Devuelve { ok: true, datos } o { ok: false, errores: { campo: mensaje } }.
   */
  function validarFormulario(entrada, opciones) {
    var e = entrada || {};
    var codigos = (opciones && opciones.departamentos) || [];
    var existe = function (c) {
      return typeof codigos.has === 'function' ? codigos.has(c) : codigos.indexOf(c) >= 0;
    };
    var errores = {};

    if (limpio(e.sitio_web)) return { ok: false, errores: { _: 'rechazado' } };

    var llave = limpio(e.llave, 64);
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(llave)) errores.llave = 'Falta la llave del formulario';

    var marca = limpio(e.marca, 20);
    if (marca !== 'dituti' && marca !== 'partyqueen') errores.marca = 'Marca desconocida';

    var nombre = limpio(e.nombre, 60);
    var apellido = limpio(e.apellido, 60);
    if (nombre.length < 2) errores.nombre = 'Escribe tu nombre';
    if (apellido.length < 2) errores.apellido = 'Escribe tu apellido';

    var telefono = normalizarCelular(limpio(e.telefono, 20));
    if (!telefono) errores.telefono = 'Escribe un celular de 10 dígitos que empiece por 3';

    var email = limpio(e.email, 120).toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) errores.email = 'Revisa el correo';

    var departamento = limpio(e.departamento, 4).toUpperCase();
    if (!existe(departamento)) errores.departamento = 'Elige el departamento';

    var ciudad = limpio(e.ciudad, 60);
    if (ciudad.length < 3) errores.ciudad = 'Escribe la ciudad o municipio';

    var direccion = limpio(e.direccion, 150);
    if (direccion.length < 6 || !/\d/.test(direccion)) errores.direccion = 'Escribe la dirección completa, con número';

    var indicaciones = limpio(e.indicaciones, 150);

    var crudas = Array.isArray(e.lineas) ? e.lineas.slice(0, MAX_LINEAS + 1) : [];
    var lineas = [];
    for (var i = 0; i < crudas.length; i++) {
      var l = crudas[i] || {};
      var id = limpio(l.variantId, 80);
      var variantId = /^\d+$/.test(id) ? 'gid://shopify/ProductVariant/' + id : id;
      var cantidad = Number(l.cantidad);
      if (!/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(variantId) || !Number.isInteger(cantidad) || cantidad < 1 || cantidad > MAX_CANTIDAD) {
        errores.lineas = 'Producto o cantidad inválidos';
        break;
      }
      lineas.push({ variantId: variantId, cantidad: cantidad });
    }
    if (!lineas.length) errores.lineas = 'Elige al menos un producto';
    if (crudas.length > MAX_LINEAS) errores.lineas = 'Máximo ' + MAX_LINEAS + ' productos por pedido';

    if (Object.keys(errores).length) return { ok: false, errores: errores };
    return {
      ok: true,
      datos: {
        llave: llave, marca: marca, nombre: nombre, apellido: apellido, telefono: telefono, email: email || undefined,
        departamento: departamento, ciudad: ciudad, direccion: direccion, indicaciones: indicaciones || undefined, lineas: lineas,
      },
    };
  }

  root.DPQCodValidar = { validarFormulario: validarFormulario, normalizarCelular: normalizarCelular, MAX_LINEAS: MAX_LINEAS, MAX_CANTIDAD: MAX_CANTIDAD };
})(typeof globalThis !== 'undefined' ? globalThis : this);
