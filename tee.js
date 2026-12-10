/* Jack Verbel — Project Glide tee-off.

   The Project Glide card isn't a link yet, so pressing it hits a drive
   instead: the ball leaves the clubface, a broadcast-style shot tracer follows
   it up and away, it lands, takes two hops, and the carry comes up with a
   reminder that the case study is on its way.

   Everything is drawn in a fixed layer that ignores the pointer and is removed
   when the shot is over. With reduced motion on, it skips straight to the
   result. */
(function () {
  'use strict';

  var tile = document.querySelector('[data-tee]');
  if (!tile) return;
  var img = tile.querySelector('.tile-media img');
  var reduce = window.matchMedia &&
               window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var hover = window.matchMedia && window.matchMedia('(hover: hover)').matches;

  // where the ball sits on the tee in card_driver.jpg, as a fraction of the image
  var FACE_X = 0.965, FACE_Y = 0.745;

  var tags = tile.querySelector('.tile-tags');
  if (tags) {
    var hint = document.createElement('span');
    hint.className = 'tag tag-tee';
    hint.textContent = (hover ? 'Click' : 'Tap') + ' to tee off';
    tags.appendChild(hint);
  }
  tile.setAttribute('role', 'button');
  tile.setAttribute('tabindex', '0');
  tile.setAttribute('aria-label', 'Project Glide, a golf driver. Case study coming soon. Press to tee off.');

  var busy = false;
  tile.addEventListener('click', swing);
  tile.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); swing(); }
  });

  function teePoint() {
    var r = img.getBoundingClientRect(), cs = getComputedStyle(img);
    var pl = parseFloat(cs.paddingLeft) || 0, pr = parseFloat(cs.paddingRight) || 0;
    var pt = parseFloat(cs.paddingTop) || 0, pb = parseFloat(cs.paddingBottom) || 0;
    var cw = r.width - pl - pr, ch = r.height - pt - pb;
    var ar = (img.naturalWidth && img.naturalHeight) ? img.naturalWidth / img.naturalHeight : 1;
    var w = Math.min(cw, ch * ar), hgt = w / ar;
    return {
      x: r.left + pl + (cw - w) / 2 + w * FACE_X,
      y: r.top + pt + (ch - hgt) / 2 + hgt * FACE_Y,
      size: w
    };
  }

  function el(tag, cls, parent) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (parent) parent.appendChild(e);
    return e;
  }
  var NS = 'http://www.w3.org/2000/svg';

  function swing() {
    if (busy) return;
    busy = true;

    var carry = 268 + Math.floor(Math.random() * 45);
    var layer = el('div', 'tee', document.body);
    layer.setAttribute('aria-hidden', 'true');
    var card = el('div', 'tee-card', layer);
    el('span', 'tee-carry', card).textContent = 'Carry ' + carry + ' yds';
    el('span', 'tee-note', card).textContent = 'Project Glide — coming soon';

    // a polite announcement for screen readers, since the layer itself is hidden
    var say = el('p', 'tee-sr', document.body);
    say.setAttribute('role', 'status');
    say.textContent = 'Carry ' + carry + ' yards. Project Glide, coming soon.';

    var W = window.innerWidth, H = window.innerHeight;
    var s = teePoint();

    if (reduce) {
      place(card, s.x - 40, s.y - 120, W, H);
      card.classList.add('is-on');
      return finish(layer, say, 2600);
    }

    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', W); svg.setAttribute('height', H);
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    layer.insertBefore(svg, card);
    // a white halo under the tracer keeps it readable where it crosses text
    var halo = document.createElementNS(NS, 'path');
    halo.setAttribute('class', 'tee-halo');
    svg.appendChild(halo);
    var trace = document.createElementNS(NS, 'path');
    trace.setAttribute('class', 'tee-trace');
    svg.appendChild(trace);
    var shadow = document.createElementNS(NS, 'ellipse');
    shadow.setAttribute('class', 'tee-shadow');
    svg.appendChild(shadow);
    var ball = document.createElementNS(NS, 'circle');
    ball.setAttribute('class', 'tee-ball');
    svg.appendChild(ball);

    // A drive seen from behind the golfer: the ball climbs, hangs, and drops
    // while getting smaller, landing up the screen toward the middle.
    var end = { x: W * (0.5 + (Math.random() - 0.5) * 0.2), y: H * (0.3 + Math.random() * 0.07) };
    if (Math.abs(end.x - s.x) < W * 0.12) end.x += (end.x < W / 2 ? 1 : -1) * W * 0.18;
    var nav = document.querySelector('.nav');
    var ceiling = (nav ? nav.getBoundingClientRect().bottom : 0) + 28;
    end.y = Math.max(end.y, ceiling + H * 0.16);
    var apex = Math.max(ceiling, Math.min(s.y, end.y) - H * 0.24);
    var c = { x: s.x + (end.x - s.x) * 0.28, y: 2 * apex - (s.y + end.y) / 2 };
    var r0 = Math.max(6, Math.min(9, s.size / 40));
    var FLIGHT = 2300, HOPS = 650;
    var pts = [];
    var t0 = performance.now();

    function at(t) {
      var u = 1 - t;
      return { x: u * u * s.x + 2 * u * t * c.x + t * t * end.x,
               y: u * u * s.y + 2 * u * t * c.y + t * t * end.y };
    }

    function frame(now) {
      var k = Math.min(1, (now - t0) / FLIGHT);
      // fast off the face, slow at the top and on the way down
      var t = 1 - Math.pow(1 - k, 1.7);
      var p = at(t), r = r0 * (1 - 0.5 * t);
      pts.push(p.x.toFixed(1) + ' ' + p.y.toFixed(1));
      var d = 'M' + pts.join(' L');
      trace.setAttribute('d', d); halo.setAttribute('d', d);
      ball.setAttribute('cx', p.x); ball.setAttribute('cy', p.y); ball.setAttribute('r', r);
      if (k < 1) return requestAnimationFrame(frame);
      land(end, r);
    }

    function land(p, r) {
      var tl = performance.now();
      shadow.setAttribute('cx', p.x); shadow.setAttribute('cy', p.y + r * 0.9);
      shadow.setAttribute('rx', r * 1.3); shadow.setAttribute('ry', r * 0.35);
      (function hop(now) {
        var k = Math.min(1, (now - tl) / HOPS);
        // two hops, the second a third the height, rolling a little forward
        var lift = k < 0.6 ? Math.sin(k / 0.6 * Math.PI) * 14 : Math.sin((k - 0.6) / 0.4 * Math.PI) * 5;
        var roll = (p.x > s.x ? 1 : -1) * 18 * (1 - Math.pow(1 - k, 2));
        ball.setAttribute('cx', p.x + roll); ball.setAttribute('cy', p.y - lift);
        shadow.setAttribute('cx', p.x + roll);
        if (k < 1) return requestAnimationFrame(hop);
        place(card, p.x + roll, p.y - 64, W, H);
        card.classList.add('is-on');
        finish(layer, say, 2800);
      })(tl);
    }

    requestAnimationFrame(frame);
  }

  function place(card, x, y, W, H) {
    var w = card.offsetWidth || 220, h = card.offsetHeight || 60;
    card.style.left = Math.max(12, Math.min(W - w - 12, x - w / 2)) + 'px';
    card.style.top = Math.max(12, Math.min(H - h - 12, y - h)) + 'px';
  }

  function finish(layer, say, wait) {
    setTimeout(function () {
      layer.classList.add('is-gone');
      setTimeout(function () {
        layer.remove(); say.remove(); busy = false;
      }, 600);
    }, wait);
  }
})();
