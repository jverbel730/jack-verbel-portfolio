/* Jack Verbel — Blueprint mode.

   One switch in the nav redraws the whole site as an engineering drawing set:

     · the page turns to blueprint paper, spreading out from the switch
     · a sheet border with zone references plots itself in round the window
     · every image is traced into a line drawing, live, in the browser --
       hover one (or press and hold on a phone) to see the real render under it
     · figures get numbered balloons whose leaders land on the traced outline,
       and their captions get the matching number
     · each page ends in a title block: sheet number, scale, projection symbol,
       and the site's real revision history from GitHub
     · the 3D watches switch to a line-drawing renderer (explode.js listens
       for the bp:change event below)

   It is off by default and remembered per browser. ?blueprint=1 on any URL
   turns it on (and =0 off), so a drawing-mode link can be shared.

   Nothing here runs until the switch is on. The tracing happens in a Web
   Worker, one image at a time, nearest-to-the-screen first, and the result
   replaces the image's src -- so layout, object-fit, lazy loading and every
   other script that reads the image keep working unchanged. The real file is
   kept in data-real; the image viewer opens that. */
(function () {
  'use strict';

  var html = document.documentElement;
  var KEY = 'jv-bp';
  var REPO = 'jverbel730/jack-verbel-portfolio';   // for the revision block
  var mm = window.matchMedia ? function (q) { return window.matchMedia(q).matches; } : function () { return false; };
  var reduce = mm('(prefers-reduced-motion: reduce)');
  var fine = mm('(hover: hover) and (pointer: fine)');
  var narrow = function () { return window.innerWidth < 620; };

  function isOn() { return html.classList.contains('bp'); }
  function store(v) { try { localStorage.setItem(KEY, v ? '1' : '0'); } catch (e) {} }

  /* ------------------------------------------------------------------ sheets */
  var SHEETS = {
    '/':        { no: 1, title: 'Selected Work' },
    '/watch':   { no: 2, title: 'Movado 2025 — HUGO Watch' },
    '/wrench':  { no: 3, title: 'Impact Wrench' },
    '/about':   { no: 4, title: 'About' },
    '/contact': { no: 5, title: 'Contact' }
  };
  var SHEET_COUNT = 5;
  var path = location.pathname.replace(/\.html$/, '').replace(/\/index$/, '/').replace(/(.)\/$/, '$1') || '/';
  var sheet = SHEETS[path] || { no: 0, title: document.title.split(/\s+[—-]\s+/)[0] };

  /* ------------------------------------------------------------------ switch */
  var btn = document.querySelector('.bp-toggle');
  if (btn) {
    btn.addEventListener('click', function (e) {
      var on = !isOn();
      var r = btn.getBoundingClientRect();
      flip(on, r.left + r.width / 2, r.top + r.height / 2);
    });
  }

  // Spread the new state out from the switch, where the browser can.
  function flip(on, x, y) {
    if (reduce || !document.startViewTransition) { set(on, true); return; }
    html.classList.add('bp-vt');
    var t = document.startViewTransition(function () { set(on, true); });
    t.finished.then(function () { html.classList.remove('bp-vt'); }, function () { html.classList.remove('bp-vt'); });
    t.ready.then(function () {
      var R = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
      html.animate(
        { clipPath: ['circle(0px at ' + x + 'px ' + y + 'px)', 'circle(' + R + 'px at ' + x + 'px ' + y + 'px)'] },
        { duration: 760, easing: 'cubic-bezier(.25,.6,.3,1)', pseudoElement: '::view-transition-new(root)' }
      );
    }).catch(function () {});
  }

  var animTimer = 0;
  function set(on, animate) {
    html.classList.toggle('bp', on);
    store(on);
    if (btn) btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    if (animate && !reduce) {
      html.classList.add('bp-anim');
      clearTimeout(animTimer);
      animTimer = setTimeout(function () { html.classList.remove('bp-anim'); }, 1600);
    }
    if (on) start(animate); else stop();
    document.dispatchEvent(new CustomEvent('bp:change', { detail: { on: on } }));
    if (on && animate) toast();
  }

  /* ------------------------------------------------------------------ border */
  var NS = 'http://www.w3.org/2000/svg';
  var frame = null, geo = null;
  function sv(name, attrs, parent) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function P(d, cls, parent) { return sv('path', { d: d, class: cls, pathLength: 1 }, parent); }

  function buildFrame() {
    var W = html.clientWidth, H = window.innerHeight;
    var o = narrow() ? 5 : 9, i = narrow() ? 17 : 26;
    // even counts, so the centring marks fall on a zone line, not through a label
    var nx = Math.max(4, Math.min(8, 2 * Math.round((W - 2 * i) / 380)));
    var ny = Math.max(4, Math.min(6, 2 * Math.round((H - 2 * i) / 340)));
    geo = { W: W, H: H, i: i, nx: nx, ny: ny };

    if (frame) frame.remove();
    frame = sv('svg', { class: 'bp-frame', width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, 'aria-hidden': 'true' });
    // the band between the sheet edge and the border is blank paper, like the
    // margin of a real sheet, so content scrolling under it is hidden
    sv('path', { class: 'bp-mat', 'fill-rule': 'evenodd',
      d: 'M0 0H' + W + 'V' + H + 'H0Z M' + i + ' ' + i + 'V' + (H - i) + 'H' + (W - i) + 'V' + i + 'Z' }, frame);
    P('M' + o + ' ' + o + 'H' + (W - o) + 'V' + (H - o) + 'H' + o + 'Z', 'bp-ln', frame);
    P('M' + i + ' ' + i + 'H' + (W - i) + 'V' + (H - i) + 'H' + i + 'Z', 'bp-ln bp-ln-heavy', frame);

    var k, x, y, letters = 'ABCDEF';
    for (k = 0; k <= nx; k++) {
      x = i + k * (W - 2 * i) / nx;
      if (k > 0 && k < nx) {
        P('M' + x + ' ' + o + 'V' + i, 'bp-ln', frame);
        P('M' + x + ' ' + (H - i) + 'V' + (H - o), 'bp-ln', frame);
      }
      if (k < nx) {
        var cx = i + (k + 0.5) * (W - 2 * i) / nx;
        sv('text', { x: cx, y: (o + i) / 2, class: 'bp-zone' }, frame).textContent = String(k + 1);
        sv('text', { x: cx, y: H - (o + i) / 2, class: 'bp-zone' }, frame).textContent = String(k + 1);
      }
    }
    for (k = 0; k <= ny; k++) {
      y = i + k * (H - 2 * i) / ny;
      if (k > 0 && k < ny) {
        P('M' + o + ' ' + y + 'H' + i, 'bp-ln', frame);
        P('M' + (W - i) + ' ' + y + 'H' + (W - o), 'bp-ln', frame);
      }
      if (k < ny) {
        var cy = i + (k + 0.5) * (H - 2 * i) / ny;
        sv('text', { x: (o + i) / 2, y: cy, class: 'bp-zone' }, frame).textContent = letters[k];
        sv('text', { x: W - (o + i) / 2, y: cy, class: 'bp-zone' }, frame).textContent = letters[k];
      }
    }
    // centring marks, running from the sheet edge into the drawing area
    var c = 12;
    P('M' + W / 2 + ' ' + o + 'V' + (i + c), 'bp-ln bp-ln-heavy', frame);
    P('M' + W / 2 + ' ' + (H - o) + 'V' + (H - i - c), 'bp-ln bp-ln-heavy', frame);
    P('M' + o + ' ' + H / 2 + 'H' + (i + c), 'bp-ln bp-ln-heavy', frame);
    P('M' + (W - o) + ' ' + H / 2 + 'H' + (W - i - c), 'bp-ln bp-ln-heavy', frame);
    document.body.appendChild(frame);
  }

  // which drawing zone a point in the window falls in, e.g. "C4" (cad.js uses it)
  function zoneAt(x, y) {
    if (!geo) return '';
    var col = Math.floor((x - geo.i) / ((geo.W - 2 * geo.i) / geo.nx));
    var row = Math.floor((y - geo.i) / ((geo.H - 2 * geo.i) / geo.ny));
    if (col < 0 || row < 0 || col >= geo.nx || row >= geo.ny) return '';
    return 'ABCDEF'[row] + (col + 1);
  }

  /* ------------------------------------------------------------------ title block */
  var block = null;
  function fmtDate(d) {
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase().replace(/\./g, '');
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function cell(k, v, cls) {
    return '<div class="bp-c' + (cls ? ' ' + cls : '') + '"><span class="bp-k">' + k + '</span><span class="bp-v">' + v + '</span></div>';
  }
  // third angle: the narrow end of the cone points toward the end view
  var PROJ = '<svg class="bp-proj" viewBox="0 0 64 30" aria-hidden="true">' +
    '<path d="M3 4 L29 9 L29 21 L3 26 Z" />' +
    '<path class="bp-cl" d="M1 15 H31 M38 15 H62 M50 2 V28" />' +
    '<circle cx="50" cy="15" r="11" /><circle cx="50" cy="15" r="5.5" /></svg>';

  function buildBlock() {
    if (block) return;
    var foot = document.querySelector('.foot');
    var sec = document.createElement('section');
    sec.className = 'bp-sheet';
    sec.setAttribute('aria-label', 'Drawing title block');
    var dwg = 'JV-' + ('0' + sheet.no).slice(-2) + '-' + new Date().getFullYear();
    var noteVerb = fine ? 'Hover over' : 'Press and hold';
    sec.innerHTML =
      '<div class="wrap"><div class="bp-sheet-in">' +
        '<div class="bp-side">' +
          '<div class="bp-notes"><span class="bp-k">Notes</span><ol>' +
            '<li>' + noteVerb + ' any drawing to see the render underneath.</li>' +
            '<li>Line work traced live from the original images.</li>' +
            '<li>Do not scale drawing. Dimensions in CSS pixels.</li>' +
          '</ol></div>' +
          '<div class="bp-revs"><span class="bp-k">Revisions</span>' +
            '<div class="bp-rev-rows"><div class="bp-rev bp-rev-h"><span>Rev</span><span>Description</span><span>Date</span></div>' +
            '<div class="bp-rev bp-rev-wait"><span>&mdash;</span><span>Reading history&hellip;</span><span></span></div></div>' +
          '</div>' +
        '</div>' +
        '<div class="bp-tb">' +
          '<div class="bp-r bp-r-head">' +
            '<div class="bp-c bp-who"><span class="bp-name">Jack Verbel</span><span class="bp-k">Industrial design portfolio</span></div>' +
            '<div class="bp-c bp-projc">' + PROJ + '<span class="bp-k">Third angle projection</span></div>' +
          '</div>' +
          '<div class="bp-r bp-r-1">' + cell('Title', esc(sheet.title)) + '</div>' +
          '<div class="bp-r bp-r-4">' +
            cell('Drawn', 'J. Verbel') + cell('Checked', '&mdash;') +
            cell('Date', '<span data-bp="date">' + fmtDate(new Date(document.lastModified || Date.now())) + '</span>') +
            cell('Scale', 'NTS') +
          '</div>' +
          '<div class="bp-r bp-r-4">' +
            cell('Dwg no.', dwg) + cell('Rev', '<span data-bp="rev">&mdash;</span>') + cell('Size', 'Web') +
            cell('Sheet', (sheet.no ? sheet.no + ' of ' + SHEET_COUNT : '&mdash;')) +
          '</div>' +
          '<div class="bp-r bp-r-1 bp-school">' + cell('', 'Montclair State University &middot; BFA Industrial Design, 2027') + '</div>' +
        '</div>' +
      '</div></div>';
    if (foot) foot.parentNode.insertBefore(sec, foot); else document.body.appendChild(sec);
    block = sec;
    revisions();
  }

  // the site's real history: the last three commits on GitHub
  function revisions() {
    function paint(list) {
      if (!block || !list || !list.length) return;
      var rows = block.querySelector('.bp-rev-rows');
      rows.innerHTML = '<div class="bp-rev bp-rev-h"><span>Rev</span><span>Description</span><span>Date</span></div>' +
        list.map(function (c) {
          return '<div class="bp-rev"><span>' + esc(c.sha) + '</span><span>' + esc(c.msg) + '</span><span>' + esc(fmtDate(new Date(c.date))) + '</span></div>';
        }).join('');
      block.querySelector('[data-bp="rev"]').textContent = list[0].sha;
      block.querySelector('[data-bp="date"]').textContent = fmtDate(new Date(list[0].date));
    }
    function fail() {
      var w = block && block.querySelector('.bp-rev-wait');
      if (w) w.children[1].textContent = 'History unavailable offline';
    }
    try {
      var hit = sessionStorage.getItem('jv-bp-rev');
      if (hit) { paint(JSON.parse(hit)); return; }
    } catch (e) {}
    if (!window.fetch) return fail();
    fetch('https://api.github.com/repos/' + REPO + '/commits?per_page=3', { headers: { Accept: 'application/vnd.github+json' } })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (data) {
        var list = data.map(function (c) {
          var msg = c.commit.message.split('\n')[0];
          return { sha: c.sha.slice(0, 7), msg: msg.length > 64 ? msg.slice(0, 62) + '…' : msg, date: c.commit.committer.date };
        });
        try { sessionStorage.setItem('jv-bp-rev', JSON.stringify(list)); } catch (e) {}
        paint(list);
      })
      .catch(fail);
  }

  /* ------------------------------------------------------------------ tracing */
  // Runs in a worker. A difference-of-Gaussians line filter: it keeps the dark
  // side of every edge, so a product's outline, a pencil stroke and a seam all
  // come out as a single line rather than Canny's double rails, and flat dark
  // areas (a black dial) stay open instead of filling in.
  function TRACER() {
    function blur(src, w, h, s) {
      var r = Math.max(1, Math.ceil(s * 3)), n = r * 2 + 1, k = new Float32Array(n), sum = 0, i, x, y, a, q;
      for (i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * s * s)); sum += k[i + r]; }
      for (i = 0; i < n; i++) k[i] /= sum;
      var tmp = new Float32Array(w * h), out = new Float32Array(w * h);
      for (y = 0; y < h; y++) {
        var row = y * w;
        for (x = 0; x < w; x++) {
          a = 0;
          for (i = -r; i <= r; i++) { q = x + i; q = q < 0 ? 0 : q >= w ? w - 1 : q; a += src[row + q] * k[i + r]; }
          tmp[row + x] = a;
        }
      }
      for (y = 0; y < h; y++) {
        for (x = 0; x < w; x++) {
          a = 0;
          for (i = -r; i <= r; i++) { q = y + i; q = q < 0 ? 0 : q >= h ? h - 1 : q; a += tmp[q * w + x] * k[i + r]; }
          out[y * w + x] = a;
        }
      }
      return out;
    }
    // the value below which fraction f of the pixels fall
    function pctl(L, n, f) {
      var hs = new Uint32Array(256), i, c = 0;
      for (i = 0; i < n; i++) hs[Math.max(0, Math.min(255, (L[i] * 255) | 0))]++;
      for (i = 0; i < 256; i++) { c += hs[i]; if (c >= n * f) return i / 255; }
      return 1;
    }
    // line art: nearly all paper, and nothing dark survives a few pixels of
    // erosion (every mark is a thin stroke, not a filled shape). Renders,
    // photos and ghosted CAD all fail one test or the other.
    function isLineArt(L, w, h, paper) {
      var n = w * h, i, pap = 0, dk = 0, surv = 0, x, y;
      for (i = 0; i < n; i++) { if (L[i] > paper - 0.08) pap++; if (L[i] < paper - 0.3) dk++; }
      if (pap < n * 0.9 || dk < n * 0.002) return false;
      var R = Math.max(1, Math.round(3 * Math.max(w, h) / 1200)), W1 = w + 1;
      var I = new Uint32Array(W1 * (h + 1)), rs;
      for (y = 0; y < h; y++) {
        rs = 0;
        for (x = 0; x < w; x++) {
          rs += L[y * w + x] < paper - 0.3 ? 1 : 0;
          I[(y + 1) * W1 + x + 1] = I[y * W1 + x + 1] + rs;
        }
      }
      var full = (2 * R + 1) * (2 * R + 1);
      for (y = R; y < h - R; y++) for (x = R; x < w - R; x++) {
        if (L[y * w + x] >= paper - 0.3) continue;
        if (I[(y + R + 1) * W1 + x + R + 1] - I[(y - R) * W1 + x + R + 1] -
            I[(y + R + 1) * W1 + x - R] + I[(y - R) * W1 + x - R] === full) surv++;
      }
      return surv < dk * 0.15;
    }
    // drop every connected mark (8-neighbour) that never reaches `strong`
    // or covers fewer than `minArea` pixels
    function keepConnected(A, w, h, strong, minArea) {
      var n = w * h, seen = new Uint8Array(n), stack = new Int32Array(n), comp = new Int32Array(n);
      for (var s = 0; s < n; s++) {
        if (seen[s] || A[s] <= 0) continue;
        var sp = 0, cn = 0, hit = false;
        stack[sp++] = s; seen[s] = 1;
        while (sp) {
          var p = stack[--sp], px = p % w, py = (p - px) / w;
          comp[cn++] = p;
          if (A[p] >= strong) hit = true;
          for (var dy = -1; dy <= 1; dy++) {
            var qy = py + dy;
            if (qy < 0 || qy >= h) continue;
            for (var dx = -1; dx <= 1; dx++) {
              var qx = px + dx;
              if (qx < 0 || qx >= w) continue;
              var q = qy * w + qx;
              if (!seen[q] && A[q] > 0) { seen[q] = 1; stack[sp++] = q; }
            }
          }
        }
        if (!hit || cn < minArea) for (var k = 0; k < cn; k++) A[comp[k]] = 0;
      }
    }
    self.onmessage = function (e) {
      var m = e.data, w = m.w, h = m.h, n = w * h, px = new Uint8ClampedArray(m.buf), i, j;
      var L = new Float32Array(n);
      // brightness, with colour folded in: a red logo on a dark grey housing is
      // nearly the same brightness, but very different in colour, and a drawing
      // should still show where one ends and the other begins
      for (i = 0, j = 0; i < n; i++, j += 4) {
        var al = px[j + 3] / 255, r = px[j], g = px[j + 1], b = px[j + 2];
        var lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        var chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
        L[i] = (lum * 0.7 + (1 - chroma) * 0.3) * al + (1 - al);
      }
      var A, paper = pctl(L, n, 0.9), sketch = isLineArt(L, w, h, paper);
      // smallest mark worth keeping: about 4 square CSS pixels of line, so a
      // stray speck goes but the dot of an i or a small numeral stays
      var minArea = Math.max(4, Math.round(4 * m.px * m.px));
      if (sketch) {
        // a pencil sketch is already a line drawing, so keep Jack's own
        // strokes: how dark the pencil is becomes how solid the ink is.
        // Outlines come out bold and construction lines lighter, as drawn.
        A = new Float32Array(n);
        var pd = Math.max(paper, 0.2);
        for (i = 0; i < n; i++) {
          var dk = (paper - L[i]) / pd, a = (dk - 0.07) / 0.36;
          A[i] = a <= 0 ? 0 : a >= 1 ? 1 : Math.pow(a, 0.7);
        }
        keepConnected(A, w, h, 0.5, minArea);
      } else {
        var g1 = blur(L, w, h, m.sigma), g2 = blur(L, w, h, m.sigma * 1.6);
        var D = new Float32Array(n), hist = new Uint32Array(256), pos = 0;
        for (i = 0; i < n; i++) {
          var d = g2[i] - g1[i];
          D[i] = d;
          if (d > 0.004) { hist[Math.min(255, (d * 1024) | 0)]++; pos++; }
        }
        // thresholds follow the image's own contrast, so a soft render and a
        // hard-edged one both come out with a comparable weight of line
        var want = pos * 0.04, acc = 0, p96 = 0.06;
        for (i = 255; i >= 0; i--) { acc += hist[i]; if (acc >= want) { p96 = i / 1024; break; } }
        var t1 = Math.min(0.09, Math.max(0.016, p96 * 0.48)), t0 = t1 * 0.32;
        A = new Float32Array(n);
        for (i = 0; i < n; i++) {
          var v = D[i];
          A[i] = v <= t0 ? 0 : v >= t1 ? 1 : (v - t0) / (t1 - t0);
        }
        // hysteresis: a faint stretch of edge stays only where it runs on from
        // a strong one, so outlines stay unbroken while texture, JPEG noise and
        // stray specks drop out instead of reading as grain
        keepConnected(A, w, h, 0.999, minArea);
        // what is left is real line work: draw it solid rather than half-tone
        for (i = 0; i < n; i++) if (A[i] > 0) { var u = (A[i] - 0.3) / 0.5; u = u <= 0 ? 0 : u >= 1 ? 1 : u; A[i] = u * u * (3 - 2 * u); }
      }
      // a touch more weight on high-density screens, where a single trace
      // pixel is only half a CSS pixel wide
      if (!sketch && m.px >= 1.5) {
        var Bw = new Float32Array(n), x2, y2;
        for (y2 = 1; y2 < h - 1; y2++) for (x2 = 1; x2 < w - 1; x2++) {
          i = y2 * w + x2;
          Bw[i] = Math.max(A[i], 0.85 * Math.max(A[i - 1], A[i + 1], A[i - w], A[i + w]));
        }
        A = Bw;
      }
      if (m.thick && !sketch) {
        var B = new Float32Array(n), x, y;
        for (y = 1; y < h - 1; y++) for (x = 1; x < w - 1; x++) {
          i = y * w + x;
          var nb = Math.max(A[i - 1], A[i + 1], A[i - w], A[i + w]);
          B[i] = Math.max(A[i], nb * 0.6);
        }
        A = B;
      }
      var xx, yy;
      // where the line work is; the balloon sits off its upper-left corner and
      // its leader lands on the first solid stroke a little way in -- on the
      // part itself, without crossing the drawing to get there
      // (2nd to 98th percentile, so a stray mark near an edge doesn't count)
      var hx = new Uint32Array(w), hy = new Uint32Array(h), tot = 0;
      for (yy = 0; yy < h; yy++) for (xx = 0; xx < w; xx++) {
        if (A[yy * w + xx] > 0.6) { hx[xx]++; hy[yy]++; tot++; }
      }
      function q(hst, f) { var c = 0, k2; for (k2 = 0; k2 < hst.length; k2++) { c += hst[k2]; if (c >= tot * f) return k2; } return hst.length - 1; }
      var x0 = 0, y0 = 0, x1 = w - 1, y1 = h - 1;
      if (tot > 20) { x0 = q(hx, 0.02); x1 = q(hx, 0.98); y0 = q(hy, 0.02); y1 = q(hy, 0.98); }
      var bx = Math.max(w * 0.04, Math.min(w * 0.96, x0 - w * 0.05));
      var by = Math.max(h * 0.04, Math.min(h * 0.96, y0 - h * 0.05));
      var cxm = (x0 + x1) / 2, cym = (y0 + y1) / 2;
      var pxp = bx + (cxm - bx) * 0.35, pyp = by + (cym - by) * 0.35, best = 1e18, tx = pxp, ty = pyp;
      for (yy = y0; yy <= y1; yy += 2) for (xx = x0; xx <= x1; xx += 2) {
        if (A[yy * w + xx] > 0.7) {
          var dd = (xx - pxp) * (xx - pxp) + (yy - pyp) * (yy - pyp);
          if (dd < best) { best = dd; tx = xx; ty = yy; }
        }
      }
      var out = new Uint8ClampedArray(n * 4), c = m.ink;
      for (i = 0, j = 0; i < n; i++, j += 4) {
        out[j] = c[0]; out[j + 1] = c[1]; out[j + 2] = c[2]; out[j + 3] = (A[i] * 255) | 0;
      }
      self.postMessage({ id: m.id, w: w, h: h, buf: out.buffer,
        meta: { x0: x0 / w, y0: y0 / h, x1: x1 / w, y1: y1 / h, tx: tx / w, ty: ty / h, bx: bx / w, by: by / h } }, [out.buffer]);
    };
  }

  var worker = null, workerOK = true;
  function getWorker() {
    if (worker || !workerOK) return worker;
    try {
      var url = URL.createObjectURL(new Blob(['(' + TRACER.toString() + ')()'], { type: 'text/javascript' }));
      worker = new Worker(url);
      worker.onmessage = onTraced;
      worker.onerror = function () { workerOK = false; worker = null; html.classList.add('bp-notrace'); };
    } catch (e) { workerOK = false; html.classList.add('bp-notrace'); }
    return worker;
  }

  var recs = [], byImg = new WeakMap(), cache = {}, pending = {}, busy = null, seq = 0;
  var io = null;
  var work = document.createElement('canvas');
  var wctx = work.getContext('2d', { willReadFrequently: true });

  // where the picture actually is inside the <img> box: padding and
  // object-fit: contain both leave empty space around it
  function drawn(img) {
    var r = img.getBoundingClientRect(), cs = getComputedStyle(img);
    var pl = parseFloat(cs.paddingLeft) || 0, pr = parseFloat(cs.paddingRight) || 0;
    var pt = parseFloat(cs.paddingTop) || 0, pb = parseFloat(cs.paddingBottom) || 0;
    var bl = parseFloat(cs.borderLeftWidth) || 0, bt = parseFloat(cs.borderTopWidth) || 0;
    var cw = r.width - pl - pr - bl * 2, ch = r.height - pt - pb - bt * 2;
    var nw = img.naturalWidth || 1, nh = img.naturalHeight || 1, w = cw, h = ch;
    var fit = cs.objectFit;
    if (fit === 'contain' || fit === 'scale-down') {
      var s = Math.min(cw / nw, ch / nh); w = nw * s; h = nh * s;
    } else if (fit === 'cover') {
      var s2 = Math.max(cw / nw, ch / nh); w = nw * s2; h = nh * s2;
    }
    return { x: r.left + bl + pl + (cw - w) / 2, y: r.top + bt + pt + (ch - h) / 2, w: w, h: h };
  }

  function collect() {
    var figNo = 0;
    [].forEach.call(document.querySelectorAll('main img'), function (img) {
      if (byImg.has(img)) return;
      if (img.closest('[data-bp-keep], .cw-board, .lb')) {
        img.classList.add('bp-keep');
        return;
      }
      var fig = img.closest('figure');
      var cap = fig && fig.querySelector('figcaption');
      var rec = { img: img, real: img.getAttribute('src'), fig: cap ? fig : null, no: 0, meta: null, key: '', w: 0 };
      img.dataset.real = rec.real;
      if (cap && fig.querySelectorAll('img').length === 1) {
        rec.no = ++figNo;
        var ref = document.createElement('span');
        ref.className = 'bp-ref';
        ref.setAttribute('aria-hidden', 'true');
        ref.textContent = rec.no;
        cap.insertBefore(ref, cap.firstChild);
      } else {
        rec.fig = null;
      }
      recs.push(rec);
      byImg.set(img, rec);
    });
  }

  function want(rec) {
    if (!isOn() || busy === rec || rec.queued) return;
    rec.queued = true;
    pump();
  }

  // the size to trace at: about one trace pixel per screen pixel, capped
  function sizeFor(img) {
    var d = drawn(img);
    var k = Math.min(window.devicePixelRatio || 1, 2);
    var cap = narrow() ? 1200 : 1700;
    var pw = Math.round(d.w * k), ph = Math.round(d.h * k);
    var sc = Math.min(1, cap / Math.max(pw, ph, 1));
    return { d: d, k: k, sc: sc,
      pw: Math.max(16, Math.round(pw * sc)), ph: Math.max(16, Math.round(ph * sc)) };
  }

  // nearest to the screen goes next
  function pump() {
    if (busy || !isOn()) return;
    var best = null, bd = 1e18, vh = window.innerHeight;
    recs.forEach(function (r) {
      if (!r.queued) return;
      var b = r.img.getBoundingClientRect();
      var d = b.bottom < 0 ? -b.bottom : b.top > vh ? b.top - vh : 0;
      if (d < bd) { bd = d; best = r; }
    });
    if (!best) return;
    best.queued = false;
    trace(best);
  }

  function trace(rec) {
    var img = rec.img;
    // a lazy image that hasn't arrived has no size yet: come back when it does
    if (!img.complete || !img.naturalWidth) {
      if (!rec.waiting) {
        rec.waiting = true;
        img.addEventListener('load', function () { rec.waiting = false; want(rec); }, { once: true });
      }
      setTimeout(pump, 0);
      return;
    }
    var z = sizeFor(img), d = z.d, k = z.k, sc = z.sc, pw = z.pw, ph = z.ph;
    if (d.w < 8 || d.h < 8) { setTimeout(pump, 0); return; }     // hidden right now
    var key = rec.real + '|' + pw;
    rec.w = pw;
    if (cache[key]) { apply(rec, cache[key]); setTimeout(pump, 0); return; }
    var w = getWorker();
    if (!w) return;
    busy = rec;
    var src = new Image();
    src.decoding = 'async';
    src.onload = function () {
      try {
        work.width = pw; work.height = ph;
        wctx.clearRect(0, 0, pw, ph);
        wctx.drawImage(src, 0, 0, pw, ph);
        var data = wctx.getImageData(0, 0, pw, ph);
        var id = ++seq;
        pending[id] = { rec: rec, key: key };
        // line weight: a firm 1.5 CSS pixels or so, whatever the screen
        // density -- the blur grows with the trace resolution. The wider blur
        // also smooths away surface texture before it can turn into grain.
        w.postMessage({ id: id, w: pw, h: ph, buf: data.data.buffer, sigma: Math.max(0.9, 0.65 * k * sc),
          px: k * sc, thick: false, ink: [243, 246, 252] }, [data.data.buffer]);
      } catch (e) { busy = null; setTimeout(pump, 0); }
    };
    src.onerror = function () { busy = null; setTimeout(pump, 0); };
    src.src = rec.real;
  }

  function onTraced(e) {
    var m = e.data, job = pending[m.id];
    delete pending[m.id];
    var finish = function () { busy = null; setTimeout(pump, 0); };
    if (!job) return finish();
    var c = document.createElement('canvas');
    c.width = m.w; c.height = m.h;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(m.buf), m.w, m.h), 0, 0);
    c.toBlob(function (blob) {
      if (blob) {
        var entry = { url: URL.createObjectURL(blob), meta: m.meta };
        cache[job.key] = entry;
        apply(job.rec, entry);
      }
      finish();
    }, 'image/png');
  }

  function inView(el) {
    var b = el.getBoundingClientRect();
    return b.bottom > 0 && b.top < window.innerHeight;
  }

  function apply(rec, entry) {
    if (!isOn()) return;
    var img = rec.img;
    rec.meta = entry.meta;
    rec.key = entry.url;
    var first = !img.classList.contains('bp-traced');
    img.src = entry.url;
    img.classList.add('bp-traced');
    if (first && !reduce && inView(img)) {
      img.classList.remove('bp-plot');
      void img.offsetWidth;
      img.classList.add('bp-plot');
    }
    balloon(rec, first);
  }

  /* ------------------------------------------------------------------ balloons */
  function balloon(rec, animate) {
    if (!rec.fig || !rec.meta) return;
    var fig = rec.fig, m = rec.meta;
    var el = rec.bal;
    if (!el) {
      el = rec.bal = document.createElement('div');
      el.className = 'bp-bal';
      el.setAttribute('aria-hidden', 'true');
      fig.appendChild(el);
    }
    var fr = fig.getBoundingClientRect(), d = drawn(rec.img);
    if (d.w < 8) return;
    var R = narrow() ? 9 : 11;
    el.style.left = (d.x - fr.left) + 'px';
    el.style.top = (d.y - fr.top) + 'px';
    el.style.width = d.w + 'px';
    el.style.height = d.h + 'px';
    var tx = m.tx * d.w, ty = m.ty * d.h;
    // up and to the left of the line work (the tracer chose the spot), kept on the picture
    var bx = Math.max(R + 4, Math.min(d.w - R - 4, m.bx * d.w));
    var by = Math.max(R + 4, Math.min(d.h - R - 4, m.by * d.h));
    var dx = tx - bx, dy = ty - by, len = Math.hypot(dx, dy);
    if (len < R * 3) {              // too close to read as a leader: back off
      bx = Math.max(R + 4, tx - R * 4); by = Math.max(R + 4, ty - R * 3.4);
      dx = tx - bx; dy = ty - by; len = Math.hypot(dx, dy) || 1;
    }
    var sx = bx + dx / len * R, sy = by + dy / len * R;
    el.innerHTML = '<svg width="' + d.w + '" height="' + d.h + '">' +
      '<path class="bp-lead" pathLength="1" d="M' + sx.toFixed(1) + ' ' + sy.toFixed(1) + 'L' + tx.toFixed(1) + ' ' + ty.toFixed(1) + '"/>' +
      '<circle class="bp-dot" cx="' + tx.toFixed(1) + '" cy="' + ty.toFixed(1) + '" r="2.4"/>' +
      '<circle class="bp-b" cx="' + bx.toFixed(1) + '" cy="' + by.toFixed(1) + '" r="' + R + '"/>' +
      '<text x="' + bx.toFixed(1) + '" y="' + (by + 0.5).toFixed(1) + '">' + rec.no + '</text></svg>';
    el.classList.add('is-set');
    if (animate && !reduce) { el.classList.remove('bp-in'); void el.offsetWidth; el.classList.add('bp-in'); }
  }

  /* ------------------------------------------------------------------ peeking */
  // laptop: a loupe that shows the real render, aligned exactly under the drawing
  var loupe = null, peekImg = null;
  if (fine) {
    loupe = document.createElement('div');
    loupe.className = 'bp-loupe';
    loupe.setAttribute('aria-hidden', 'true');
    document.addEventListener('pointermove', function (e) {
      if (!isOn() || e.pointerType !== 'mouse') return;
      var img = e.target && e.target.closest && e.target.closest('img.bp-traced');
      if (!img) { if (peekImg) hideLoupe(); return; }
      var d = drawn(img);
      if (e.clientX < d.x || e.clientX > d.x + d.w || e.clientY < d.y || e.clientY > d.y + d.h) { hideLoupe(); return; }
      if (!loupe.parentNode) document.body.appendChild(loupe);
      var R = 84;
      if (peekImg !== img) {
        peekImg = img;
        loupe.style.backgroundImage = 'url("' + img.dataset.real + '")';
      }
      loupe.style.backgroundSize = d.w + 'px ' + d.h + 'px';
      loupe.style.backgroundPosition = (d.x - e.clientX + R) + 'px ' + (d.y - e.clientY + R) + 'px';
      loupe.style.transform = 'translate3d(' + (e.clientX - R) + 'px,' + (e.clientY - R) + 'px,0)';
      loupe.classList.add('is-on');
    }, { passive: true });
    document.addEventListener('scroll', function () { if (peekImg) hideLoupe(); }, { passive: true });
  }
  function hideLoupe() { peekImg = null; if (loupe) loupe.classList.remove('is-on'); }

  // phone: press and hold a drawing to swap the real render in until you let go
  var holdT = 0, held = null, hx = 0, hy = 0, swallowUntil = 0;
  document.addEventListener('touchstart', function (e) {
    if (!isOn() || e.touches.length !== 1) return;
    var img = e.target && e.target.closest && e.target.closest('img.bp-traced');
    if (!img) return;
    hx = e.touches[0].clientX; hy = e.touches[0].clientY;
    clearTimeout(holdT);
    holdT = setTimeout(function () {
      held = img;
      img.src = img.dataset.real;
      img.classList.add('bp-peek');
      if (navigator.vibrate) { try { navigator.vibrate(8); } catch (x) {} }
    }, 320);
  }, { passive: true });
  document.addEventListener('touchmove', function (e) {
    if (Math.hypot(e.touches[0].clientX - hx, e.touches[0].clientY - hy) > 10) clearTimeout(holdT);
  }, { passive: true });
  function release() {
    clearTimeout(holdT);
    if (!held) return;
    var img = held, rec = byImg.get(img);
    held = null;
    img.classList.remove('bp-peek');
    if (rec && rec.key && isOn()) img.src = rec.key;
    swallowUntil = Date.now() + 450;
  }
  document.addEventListener('touchend', release);
  document.addEventListener('touchcancel', release);
  // a hold that ends is not also a tap: don't open the viewer or follow a link
  document.addEventListener('click', function (e) {
    if (Date.now() < swallowUntil) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  document.addEventListener('contextmenu', function (e) {
    if (isOn() && e.target && e.target.closest && e.target.closest('img.bp-traced')) e.preventDefault();
  });

  /* ------------------------------------------------------------------ toast */
  var toastEl = null;
  function toast() {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'bp-toast';
      toastEl.setAttribute('role', 'status');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = (fine ? 'Hover over' : 'Press and hold') + ' a drawing to see the render';
    toastEl.classList.remove('is-on'); void toastEl.offsetWidth; toastEl.classList.add('is-on');
    clearTimeout(toastEl._t);
    toastEl._t = setTimeout(function () { toastEl.classList.remove('is-on'); }, 3600);
  }

  /* ------------------------------------------------------------------ on / off */
  function start() {
    buildFrame();
    buildBlock();
    collect();
    if (!getWorker()) return;
    if (!io && 'IntersectionObserver' in window) {
      io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (!en.isIntersecting) return;
          var rec = byImg.get(en.target);
          if (rec) want(rec);
        });
      }, { rootMargin: '700px 0px' });
    }
    recs.forEach(function (rec) {
      var c = rec.key && cache[rec.real + '|' + rec.w];
      if (c) apply(rec, c);
      if (io) { io.unobserve(rec.img); io.observe(rec.img); } else want(rec);
    });
  }

  function stop() {
    if (frame) { frame.remove(); frame = null; }
    hideLoupe();
    recs.forEach(function (rec) {
      rec.queued = false;
      if (rec.img.getAttribute('src') !== rec.real) rec.img.src = rec.real;
      rec.img.classList.remove('bp-traced', 'bp-plot', 'bp-peek');
      if (rec.bal) rec.bal.classList.remove('is-set');
    });
    if (io) recs.forEach(function (rec) { io.unobserve(rec.img); });
  }

  // after a resize: new border, balloons moved, and anything now drawn much
  // bigger or smaller than it was traced gets traced again at the new size
  function relayout() {
    if (!isOn()) return;
    buildFrame();
    recs.forEach(function (rec) {
      if (!rec.img.classList.contains('bp-traced')) return;
      var now = sizeFor(rec.img).pw;
      if (rec.w && Math.abs(now - rec.w) / rec.w > 0.3) { rec.queued = false; want(rec); }
      else balloon(rec, false);
    });
  }
  window.addEventListener('resize', function () {
    if (!isOn()) return;
    clearTimeout(relayout._t);
    relayout._t = setTimeout(relayout, 150);
  });

  window.JVBlueprint = { on: isOn, zoneAt: zoneAt };

  // the head script already put the class on before first paint; finish the job
  if (isOn()) {
    if (btn) btn.setAttribute('aria-pressed', 'true');
    var go = function () { start(false); document.dispatchEvent(new CustomEvent('bp:change', { detail: { on: true } })); };
    go();
  }
  html.classList.add('bp-ready');
})();
