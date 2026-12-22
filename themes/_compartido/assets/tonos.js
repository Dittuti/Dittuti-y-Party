/* Muestras de color para los tonos (IA Master Tech · IMT-CTO-0007).
 *
 * El catálogo no trae el color de cada tono, y inventarlo no es opción: el cliente lo escribe una sola vez en
 * Configuración del tema → Tonos ("NOMBRE=#RRGGBB", una por línea). Este script agrega un punto de color junto a
 * cada opción de la ficha cuyo nombre esté en esa lista. Si no hay lista, o la opción no está, queda el texto solo.
 * Mejora progresiva: sin JavaScript el selector de Dawn funciona igual, con el nombre de cada tono.
 */
(function (root) {
  'use strict';

  function normalizar(s) {
    return String(s == null ? '' : s)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  /** "NOMBRE=#RRGGBB" por línea → { nombreNormalizado: '#rrggbb' }. Lo que no tenga formato válido se ignora. */
  function parsear(texto) {
    var mapa = {};
    String(texto == null ? '' : texto).split(/\r?\n/).forEach(function (linea) {
      var i = linea.lastIndexOf('=');
      if (i < 1) return;
      var nombre = normalizar(linea.slice(0, i));
      var hex = linea.slice(i + 1).trim();
      if (nombre && /^#[0-9a-fA-F]{6}$/.test(hex)) mapa[nombre] = hex.toLowerCase();
    });
    return mapa;
  }

  /** Busca el color de un valor de opción; acepta el nombre completo o sin el código numérico del inicio ("02 Soft Beige" → "Soft Beige"). */
  function buscar(mapa, valor) {
    var n = normalizar(valor);
    if (mapa[n]) return mapa[n];
    var sinCodigo = n.replace(/^(tono\s*)?[0-9]+[a-z]?\s*[-–.:]?\s*/, '');
    return sinCodigo && mapa[sinCodigo] ? mapa[sinCodigo] : null;
  }

  function aplicar(mapa, doc) {
    var etiquetas = doc.querySelectorAll('product-info fieldset input[type="radio"] + label, product-info variant-selects input[type="radio"] + label');
    Array.prototype.forEach.call(etiquetas, function (label) {
      if (label.querySelector('.dpq-tono')) return;
      var hex = buscar(mapa, label.getAttribute('data-valor') || label.textContent);
      if (!hex) return;
      var punto = doc.createElement('span');
      punto.className = 'dpq-tono';
      punto.setAttribute('aria-hidden', 'true');
      punto.style.backgroundColor = hex;
      label.insertBefore(punto, label.firstChild);
      label.classList.add('dpq-tono-etiqueta');
    });
  }

  root.DPQTonos = { parsear: parsear, buscar: buscar, normalizar: normalizar, aplicar: aplicar };

  if (typeof document === 'undefined' || root !== (typeof window !== 'undefined' ? window : null)) return;
  var cfgEl = document.getElementById('dpq-config');
  var texto = '';
  try { texto = cfgEl ? JSON.parse(cfgEl.textContent).tonos || '' : ''; } catch (e) { texto = ''; }
  var mapa = parsear(texto);
  if (!Object.keys(mapa).length) return;

  var pendiente = false;
  function programar() {
    if (pendiente) return;
    pendiente = true;
    (window.requestAnimationFrame || setTimeout)(function () { pendiente = false; aplicar(mapa, document); });
  }
  document.addEventListener('DOMContentLoaded', programar);
  programar();
  // Dawn vuelve a pintar el selector al cambiar de variante.
  new MutationObserver(programar).observe(document.documentElement, { childList: true, subtree: true });
})(typeof globalThis !== 'undefined' ? globalThis : this);
