/* Jack Verbel — the watch tells the time.

   The footer's "Middletown, New Jersey" gets a tiny HUGO dial -- black case,
   colour-blocked red bezel, radar arcs -- running on New Jersey time, so a
   reviewer in another time zone can see what time it is here at a glance.

   The second hand ticks once a second, like the quartz movement it's drawn
   from, and only while the footer is on screen. In browsers that redraw tab
   icons (Chrome, Edge, Firefox) the tab icon becomes the same dial and moves
   on the minute. Safari keeps the JV monogram. */
(function () {
  'use strict';

  var TZ = 'America/New_York';
  var RED = '#e5192b', CASE = '#121212', FACE = '#1c1c1d', HAND = '#ececea';

  var parts;
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: TZ, hour: 'numeric', minute: 'numeric', second: 'numeric', hour12: false
    });
  } catch (e) { return; }
  var label = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });

  function now() {
    var o = {};
    parts.formatToParts(new Date()).forEach(function (p) { o[p.type] = +p.value; });
    return { h: (o.hour || 0) % 24, m: o.minute || 0, s: o.second || 0 };
  }
  function angles(t) {
    return {
      h: ((t.h % 12) + t.m / 60) * 30,
      m: (t.m + t.s / 60) * 6,
      s: t.s * 6
    };
  }

  /* ---- the dial, as SVG ---- */
  var NS = 'http://www.w3.org/2000/svg';
  function el(name, attrs, parent) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function arc(r, from, to) {           // degrees, clockwise from 12
    var a = (from - 90) * Math.PI / 180, b = (to - 90) * Math.PI / 180;
    return 'M' + (20 + r * Math.cos(a)).toFixed(2) + ' ' + (20 + r * Math.sin(a)).toFixed(2) +
      ' A' + r + ' ' + r + ' 0 ' + ((to - from) % 360 > 180 ? 1 : 0) + ' 1 ' +
      (20 + r * Math.cos(b)).toFixed(2) + ' ' + (20 + r * Math.sin(b)).toFixed(2);
  }

  function buildDial() {
    var svg = el('svg', { viewBox: '0 0 40 40', class: 'dial', 'aria-hidden': 'true', focusable: 'false' });
    el('circle', { cx: 20, cy: 20, r: 19.6, fill: CASE }, svg);
    // the colour-blocked bezel: red from four o'clock round to eleven
    el('path', { d: arc(17.9, 120, 330), stroke: RED, 'stroke-width': 2.6, fill: 'none' }, svg);
    el('circle', { cx: 20, cy: 20, r: 16.2, fill: FACE }, svg);
    for (var i = 0; i < 12; i++) {
      el('line', { x1: 20, y1: 4.9, x2: 20, y2: i % 3 ? 6.6 : 7.6, stroke: RED,
        'stroke-width': i % 3 ? 0.8 : 1.3, 'stroke-linecap': 'round',
        transform: 'rotate(' + i * 30 + ' 20 20)' }, svg);
    }
    // radar arcs, each broken where the HUGO dial breaks them
    el('path', { d: arc(11.2, 20, 300), stroke: RED, 'stroke-width': 0.9, fill: 'none', opacity: 0.85 }, svg);
    el('path', { d: arc(7.8, 200, 470), stroke: RED, 'stroke-width': 0.9, fill: 'none', opacity: 0.85 }, svg);
    el('path', { d: arc(4.4, 80, 330), stroke: RED, 'stroke-width': 0.9, fill: 'none', opacity: 0.85 }, svg);
    var h = el('line', { x1: 20, y1: 21.5, x2: 20, y2: 11.4, stroke: HAND, 'stroke-width': 1.9, 'stroke-linecap': 'round' }, svg);
    var m = el('line', { x1: 20, y1: 22, x2: 20, y2: 6.6, stroke: HAND, 'stroke-width': 1.3, 'stroke-linecap': 'round' }, svg);
    var s = el('line', { x1: 20, y1: 23.5, x2: 20, y2: 5.4, stroke: RED, 'stroke-width': 0.6, 'stroke-linecap': 'round' }, svg);
    el('circle', { cx: 20, cy: 20, r: 1.3, fill: RED }, svg);
    return { svg: svg, h: h, m: m, s: s };
  }

  /* ---- footer ---- */
  var spots = [].map.call(document.querySelectorAll('[data-clock]'), function (spot) {
    var place = spot.textContent.trim();
    var d = buildDial();
    var time = document.createElement('time');
    time.className = 'foot-time';
    spot.textContent = '';
    spot.classList.add('foot-clock');
    spot.title = 'Local time in ' + place + ', on the HUGO dial from Movado 2025';
    spot.appendChild(d.svg);
    spot.appendChild(time);
    spot.appendChild(document.createTextNode(' in ' + place));
    return { d: d, time: time, on: false };
  });

  function paint() {
    var a = angles(now()), txt = label.format(new Date());
    spots.forEach(function (sp) {
      sp.d.h.setAttribute('transform', 'rotate(' + a.h.toFixed(2) + ' 20 20)');
      sp.d.m.setAttribute('transform', 'rotate(' + a.m.toFixed(2) + ' 20 20)');
      sp.d.s.setAttribute('transform', 'rotate(' + a.s + ' 20 20)');
      if (sp.time.textContent !== txt) sp.time.textContent = txt;
    });
  }

  // one timer, aligned to the top of each second, alive only while a dial is visible
  var timer = 0;
  function anyOn() { return spots.some(function (sp) { return sp.on; }); }
  function tick() {
    timer = 0;
    paint();
    if (anyOn() && !document.hidden) timer = setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
  }
  function wake() { if (!timer) tick(); }

  if (spots.length) {
    paint();
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          spots.forEach(function (sp) { if (sp.d.svg.parentNode === e.target) sp.on = e.isIntersecting; });
        });
        wake();
      });
      spots.forEach(function (sp) { io.observe(sp.d.svg.parentNode); });
    } else {
      spots.forEach(function (sp) { sp.on = true; });
      wake();
    }
    document.addEventListener('visibilitychange', wake);
  }

  /* ---- tab icon ---- */
  var ua = navigator.userAgent;
  var safari = /safari/i.test(ua) && !/chrome|chromium|crios|fxios|edg|android/i.test(ua);
  var icon = document.querySelector('link[rel="icon"]');
  if (safari || !icon) return;
  var cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  var g = cv.getContext && cv.getContext('2d');
  if (!g) return;

  function hand(deg, len, tail, w, col) {
    g.save();
    g.translate(32, 32);
    g.rotate(deg * Math.PI / 180);
    g.strokeStyle = col; g.lineWidth = w; g.lineCap = 'round';
    g.beginPath(); g.moveTo(0, tail); g.lineTo(0, -len); g.stroke();
    g.restore();
  }
  function drawIcon() {
    var a = angles(now());
    g.clearRect(0, 0, 64, 64);
    g.fillStyle = CASE; g.beginPath(); g.arc(32, 32, 32, 0, Math.PI * 2); g.fill();
    g.strokeStyle = RED; g.lineWidth = 6;
    g.beginPath(); g.arc(32, 32, 27.5, (120 - 90) * Math.PI / 180, (330 - 90) * Math.PI / 180); g.stroke();
    g.fillStyle = FACE; g.beginPath(); g.arc(32, 32, 24, 0, Math.PI * 2); g.fill();
    hand(a.h, 13, 3, 5.5, HAND);
    hand(a.m, 20, 3, 3.6, HAND);
    g.fillStyle = RED; g.beginPath(); g.arc(32, 32, 3, 0, Math.PI * 2); g.fill();
    icon.href = cv.toDataURL('image/png');
  }
  // the tab icon moves on the minute; nobody can read seconds at 16 pixels
  (function minute() {
    drawIcon();
    setTimeout(minute, 60000 - (Date.now() % 60000) + 20);
  })();
})();
