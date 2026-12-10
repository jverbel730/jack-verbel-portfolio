/* Jack Verbel — CAD cursor.

   On a laptop or desktop the pointer becomes a SolidWorks-style crosshair:
   two hairlines across the whole window, a small pick box, and a live X / Y
   readout in millimetres measured from the top-left corner of the page.

   It gets out of the way whenever the pointer is over something you can
   click -- links, buttons, images that open, the 3D watch -- and the normal
   cursor comes back. Touch screens never see any of it. */
(function () {
  'use strict';

  if (!window.matchMedia || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;

  var MM = 25.4 / 96;                     // CSS pixels are defined at 96 per inch
  var ACTIVE = 'a, button, input, textarea, select, summary, label, [role="button"], ' +
               '[tabindex], .zoomable, .xv-spin, dialog, [data-cad-off], img.bp-traced';

  var root = document.createElement('div');
  root.className = 'cad is-out';
  root.setAttribute('aria-hidden', 'true');
  root.innerHTML =
    '<div class="cad-lines"><i class="cad-h"></i><i class="cad-v"></i><i class="cad-box"></i></div>' +
    '<div class="cad-xy"></div>';
  document.body.appendChild(root);
  document.documentElement.classList.add('cad-on');

  var h = root.querySelector('.cad-h'), v = root.querySelector('.cad-v');
  var box = root.querySelector('.cad-box'), xy = root.querySelector('.cad-xy');
  var x = -100, y = -100, raf = 0, off = false;

  function fmt(n) {
    var s = n.toFixed(1), i = s.indexOf('.');
    return s.slice(0, i).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + s.slice(i);
  }

  function draw() {
    raf = 0;
    h.style.transform = 'translate3d(0,' + y + 'px,0)';
    v.style.transform = 'translate3d(' + x + 'px,0,0)';
    box.style.transform = 'translate3d(' + (x - 6) + 'px,' + (y - 6) + 'px,0)';
    var bp = window.JVBlueprint && window.JVBlueprint.on() ? window.JVBlueprint.zoneAt(x, y) : '';
    xy.textContent = (bp ? 'ZONE ' + bp + '   ' : '') +
      'X ' + fmt((x + window.scrollX) * MM) + '   Y ' + fmt((y + window.scrollY) * MM) + ' mm';
    // keep the readout on screen: flip it to the other side near the edges
    var w = xy.offsetWidth, ht = xy.offsetHeight;
    var lx = x + 16 + w > window.innerWidth - 8 ? x - 16 - w : x + 16;
    var ly = y + 18 + ht > window.innerHeight - 8 ? y - 18 - ht : y + 18;
    xy.style.transform = 'translate3d(' + lx + 'px,' + ly + 'px,0)';
  }
  function schedule() { if (!raf) raf = requestAnimationFrame(draw); }

  document.addEventListener('mousemove', function (e) {
    x = e.clientX; y = e.clientY;
    var t = e.target;
    var nowOff = !!(t && t.closest && t.closest(ACTIVE));
    if (nowOff !== off) { off = nowOff; root.classList.toggle('is-off', off); }
    root.classList.remove('is-out');
    schedule();
  }, { passive: true });

  document.addEventListener('mouseout', function (e) {
    if (!e.relatedTarget) root.classList.add('is-out');
  });
  window.addEventListener('blur', function () { root.classList.add('is-out'); });
  // the readout is in page coordinates, so scrolling changes it too
  window.addEventListener('scroll', schedule, { passive: true });
})();
