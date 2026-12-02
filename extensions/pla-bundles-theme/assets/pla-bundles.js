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
        try {
          if (window.posthog && typeof window.posthog.capture === 'function') window.posthog.capture('pla_bundle_added', {
            bundle_id: root.getAttribute('data-plab-bundle'), bundle_type: root.classList.contains('plab-mix') ? 'mix' : 'fixed',
            units: items.reduce(function (s, i) { return s + i.quantity; }, 0), lines: items.length
          });
        } catch (e) {}
        if (after === 'stay') {
          var first = res && res.items && res.items[0];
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

  var esc = function (t) { var d = document.createElement('div'); d.textContent = t == null ? '' : String(t); return d.innerHTML; };
  function card(p, root) {
    var t = function (k) { return esc(root.getAttribute('data-t-' + k)); };
    var v = p.variants.filter(function (x) { return x.available; })[0] || p.variants[0];
    var img = p.featured_image ? '<img class="plab-card__img" loading="lazy" alt="' + esc(p.title) + '" src="' + esc(p.featured_image) + (p.featured_image.indexOf('?') < 0 ? '?' : '&') + 'width=400">' : '';
    var pick = p.variants.length > 1
      ? '<select class="plab-card__variant" data-plab-variant aria-label="' + t('option') + ' ' + esc(p.title) + '">' + p.variants.map(function (x) {
          return '<option value="' + x.id + '" data-price="' + x.price + '"' + (x.available ? '' : ' disabled') + (x.id === v.id ? ' selected' : '') + '>' + esc(x.title) + ' · ' + fmt(x.price) + '</option>';
        }).join('') + '</select>'
      : '<span class="plab-card__price">' + (v.compare_at_price > v.price ? '<s>' + fmt(v.compare_at_price) + '</s> ' : '') + fmt(v.price) + '</span>' +
        '<input type="hidden" data-plab-variant value="' + v.id + '" data-price="' + v.price + '">';
    var qty = p.available
      ? '<div class="plab-card__qty"><button type="button" class="plab-card__step" data-plab-dec aria-label="' + t('dec') + ' ' + esc(p.title) + '" disabled>−</button><span class="plab-card__n" data-plab-n>0</span><button type="button" class="plab-card__step" data-plab-inc aria-label="' + t('inc') + ' ' + esc(p.title) + '">+</button></div>'
      : '<span class="plab__out">' + t('sold') + '</span>';
    var li = document.createElement('li');
    li.className = 'plab-card' + (p.available ? '' : ' is-out');
    li.setAttribute('data-plab-card', '');
    li.innerHTML = img + '<a class="plab-card__name" href="' + esc(p.url || ('/products/' + p.handle)) + '">' + esc(p.title) + '</a>' + pick + qty;
    return li;
  }
  function hydrate(root) {
    var lazy = Array.prototype.slice.call(root.querySelectorAll('[data-plab-lazy]'));
    var base = (window.Shopify && Shopify.routes && Shopify.routes.root) || '/';
    return Promise.all(lazy.map(function (el) {
      return fetch(base + 'products/' + encodeURIComponent(el.getAttribute('data-plab-lazy')) + '.js')
        .then(function (r) { if (!r.ok) throw r; return r.json(); })
        .then(function (p) { el.replaceWith(card(p, root)); })
        .catch(function () { el.remove(); });
    }));
  }

  function init() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-plab-mix]:not([data-plab-ready])'), function (r) {
      r.setAttribute('data-plab-ready', '');
      hydrate(r).then(function () { if (r.querySelector('[data-plab-card]')) initMix(r); else r.remove(); });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  document.addEventListener('shopify:section:load', init); // theme editor
})();
