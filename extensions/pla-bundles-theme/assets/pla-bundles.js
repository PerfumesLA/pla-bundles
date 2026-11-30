/* PLA Bundles storefront blocks: add a fixed set, or pick a Mix & Match, then add it to the cart in one call.
   The bundle price itself is applied by the app's discount at checkout; this file only builds the cart. */
(function () {
  if (window.__plab) return;
  window.__plab = true;
  var cur = (window.Shopify && Shopify.currency && Shopify.currency.active) || 'USD';
  var fmt = function (c) { return new Intl.NumberFormat(document.documentElement.lang || 'en', { style: 'currency', currency: cur }).format(c / 100); };

  function addToCart(items, root, after) {
    var msg = root.querySelector('[data-plab-msg]');
    msg.textContent = '';
    return fetch((window.Shopify && Shopify.routes && Shopify.routes.root || '/') + 'cart/add.js', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ items: items })
    }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw j; return j; }); })
      .then(function (res) {
        document.dispatchEvent(new CustomEvent('pla-bundles:added', { detail: res }));
        if (after === 'stay') {
          var first = res && res.items && res.items[0];
          // PLA's theme drawer; other themes listen to pla-bundles:added or use "Go to the cart page".
          if (first && window.roar && typeof window.roar.updateCart === 'function') window.roar.updateCart(first, true);
          document.dispatchEvent(new CustomEvent('pla-hd:added', { detail: res }));
          msg.textContent = '✓';
        } else {
          window.location.href = (window.Shopify && Shopify.routes && Shopify.routes.root || '/') + 'cart';
        }
        return true;
      })
      .catch(function (err) { msg.textContent = (err && err.description) || 'Could not add to cart. Please try again.'; return false; });
  }

  function busy(btn, on) { if (on) btn.setAttribute('aria-busy', 'true'); else btn.removeAttribute('aria-busy'); }

  document.addEventListener('click', function (e) {
    var more = e.target.closest('[data-plab-more]');
    if (more) { more.previousElementSibling.classList.remove('is-collapsed'); more.remove(); return; }
    var btn = e.target.closest('[data-plab-add]');
    if (!btn || btn.disabled || btn.getAttribute('aria-busy')) return;
    busy(btn, true);
    addToCart(JSON.parse(btn.getAttribute('data-items')), btn.closest('.plab'), btn.getAttribute('data-after')).then(function () { busy(btn, false); });
  });

  // Mix & Match: saving with the checkout rule (most expensive units grouped first; a group saves only if it costs more than the price).
  // offer: 'price' (price = set price), 'percent' (price = basis points, 2000 = 20%) or 'amount' (price = cents off, at most the group).
  function saving(units, n, price, offer) {
    units = units.slice().sort(function (a, b) { return b - a; });
    var s = 0;
    for (var i = 0; i + n <= units.length; i += n) {
      var g = 0;
      for (var k = i; k < i + n; k++) g += units[k];
      var off = offer === 'percent' ? Math.floor(g * price / 10000) : offer === 'amount' ? Math.min(price, g) : g - price;
      if (off <= 0) break;
      s += off;
    }
    return s;
  }

  function initMix(root) {
    var n = +root.getAttribute('data-n'), price = +root.getAttribute('data-price'), offer = root.getAttribute('data-offer') || 'price';
    var count = root.querySelector('[data-plab-count]'), save = root.querySelector('[data-plab-saving]');
    var add = root.querySelector('[data-plab-add-mix]'), slots = root.querySelectorAll('.plab-mix__slot');
    var cards = Array.prototype.slice.call(root.querySelectorAll('[data-plab-card]'));
    var picks = new Map(); // card -> qty

    function variant(card) {
      var el = card.querySelector('[data-plab-variant]');
      var opt = el.tagName === 'SELECT' ? el.options[el.selectedIndex] : el;
      return { id: +el.value, price: +opt.getAttribute('data-price') };
    }
    function update() {
      var units = [], total = 0;
      cards.forEach(function (c) {
        var q = picks.get(c) || 0, v = variant(c);
        total += q;
        for (var i = 0; i < q; i++) units.push(v.price);
        var nEl = c.querySelector('[data-plab-n]'), dec = c.querySelector('[data-plab-dec]');
        if (nEl) nEl.textContent = q;
        if (dec) dec.disabled = q === 0;
        c.classList.toggle('is-picked', q > 0);
      });
      var rest = total % n, done = Math.floor(total / n);
      var filled = rest || (total ? n : 0);
      for (var i = 0; i < slots.length; i++) slots[i].classList.toggle('is-filled', i < filled);
      count.textContent = rest ? root.getAttribute('data-t-pick').replace('{n}', n - rest) : total ? (done === 1 ? root.getAttribute('data-t-ready-one') : root.getAttribute('data-t-ready')).replace('{done}', done) : root.getAttribute('data-t-pick').replace('{n}', n);
      var s = saving(units, n, price, offer);
      save.textContent = s > 0 ? root.getAttribute('data-t-save').replace('{amount}', fmt(s)) : '';
      add.disabled = !total || rest !== 0;
    }
    root.addEventListener('click', function (e) {
      var card = e.target.closest('[data-plab-card]');
      if (!card) return;
      if (e.target.closest('[data-plab-inc]')) picks.set(card, (picks.get(card) || 0) + 1);
      else if (e.target.closest('[data-plab-dec]')) picks.set(card, Math.max(0, (picks.get(card) || 0) - 1));
      else return;
      update();
    });
    root.addEventListener('change', function (e) { if (e.target.closest('[data-plab-variant]')) update(); });
    // Keep the tray (progress + button) on screen while shoppers browse the grid.
    var tray = root.querySelector('[data-plab-tray]'), grid = root.querySelector('.plab-mix__grid');
    if (tray && grid && 'IntersectionObserver' in window) {
      var spot = document.createElement('div'), gridIn = false, spotIn = true;
      tray.parentNode.insertBefore(spot, tray);
      var float = function () {
        var on = gridIn && !spotIn;
        if (on === tray.classList.contains('is-floating')) return;
        spot.style.height = on ? tray.offsetHeight + 'px' : '';
        tray.classList.toggle('is-floating', on);
      };
      new IntersectionObserver(function (e) { gridIn = e[0].isIntersecting; float(); }).observe(grid);
      new IntersectionObserver(function (e) { spotIn = e[0].isIntersecting || e[0].boundingClientRect.top < 0; float(); }).observe(spot);
    }
    add.addEventListener('click', function () {
      if (add.disabled || add.getAttribute('aria-busy')) return;
      var byId = {};
      cards.forEach(function (c) { var q = picks.get(c) || 0; if (q) { var id = variant(c).id; byId[id] = (byId[id] || 0) + q; } });
      var items = Object.keys(byId).map(function (id) { return { id: +id, quantity: byId[id] }; });
      busy(add, true);
      addToCart(items, root, root.getAttribute('data-after')).then(function (ok) {
        busy(add, false);
        if (ok) { picks.clear(); update(); }
      });
    });
    update();
  }

  function init() { Array.prototype.forEach.call(document.querySelectorAll('[data-plab-mix]:not([data-plab-ready])'), function (r) { r.setAttribute('data-plab-ready', ''); initMix(r); }); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  document.addEventListener('shopify:section:load', init); // theme editor
})();
