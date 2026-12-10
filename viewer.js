/* Jack Verbel — full-screen image viewer.

   Tap or click any image in a case study to see it full screen, then step
   through the rest of that project without going back to the page.

     · phone: swipe left/right to move, swipe down to close, pinch to zoom
     · laptop: arrow keys or the on-screen arrows, Esc to close, click the
       image to zoom in and move the pointer to look around it

   Nothing runs until someone opens an image: no scroll handler, no loop.
   Images inside links (project tiles, the pager) are left alone, and so is
   the exploded view. Add data-no-zoom to any image to opt it out. */
(function () {
  'use strict';

  var main = document.querySelector('main');
  if (!main || typeof HTMLDialogElement !== 'function') return;

  var items = [].filter.call(main.querySelectorAll('img'), function (im) {
    return !im.closest('a, .xv-track, [data-no-zoom]');
  });
  if (!items.length) return;

  var reduce = window.matchMedia &&
               window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var finePointer = window.matchMedia &&
                    window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  function captionFor(im) {
    var fig = im.closest('figure');
    var cap = fig && fig.querySelector('figcaption');
    var text = cap ? cap.textContent : (im.getAttribute('alt') || '');
    return text.replace(/\s+/g, ' ').trim();
  }

  /* ---- markup ---- */
  var dlg = document.createElement('dialog');
  dlg.className = 'lb';
  dlg.setAttribute('aria-label', 'Image viewer');
  dlg.innerHTML =
    '<div class="lb-top">' +
      '<span class="lb-count num" aria-live="polite"></span>' +
      '<button class="lb-btn lb-close" type="button">Close <span aria-hidden="true">&times;</span></button>' +
    '</div>' +
    '<div class="lb-stage"><img class="lb-img" alt="" draggable="false"></div>' +
    '<div class="lb-foot">' +
      '<p class="lb-cap"></p>' +
      '<div class="lb-nav">' +
        '<button class="lb-btn lb-prev" type="button" aria-label="Previous image">&larr;</button>' +
        '<button class="lb-btn lb-next" type="button" aria-label="Next image">&rarr;</button>' +
      '</div>' +
    '</div>';
  document.body.appendChild(dlg);

  var stage = dlg.querySelector('.lb-stage');
  var img   = dlg.querySelector('.lb-img');
  var count = dlg.querySelector('.lb-count');
  var cap   = dlg.querySelector('.lb-cap');
  var prev  = dlg.querySelector('.lb-prev');
  var next  = dlg.querySelector('.lb-next');

  var index = 0, opener = null, zoomed = false;

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  // in blueprint mode the page shows a traced line drawing; the viewer
  // always opens the real file, which blueprint.js keeps in data-real
  function realSrc(im) { return im.dataset.real || im.currentSrc || im.src; }

  function preload(i) {
    if (i < 0 || i >= items.length) return;
    var p = new Image();
    p.src = realSrc(items[i]);
  }

  function show(i) {
    index = Math.max(0, Math.min(items.length - 1, i));
    var src = items[index];
    unzoom();
    img.style.transform = '';
    img.classList.remove('is-in');
    img.src = realSrc(src);
    img.alt = src.getAttribute('alt') || '';
    count.textContent = pad(index + 1) + ' / ' + pad(items.length);
    cap.textContent = captionFor(src);
    prev.disabled = index === 0;
    next.disabled = index === items.length - 1;
    // the fade-in waits for the pixels, so a slow image never flashes the old one
    if (img.complete) requestAnimationFrame(function () { img.classList.add('is-in'); });
    preload(index + 1);
    preload(index - 1);
  }
  img.addEventListener('load', function () { img.classList.add('is-in'); });

  function open(i) {
    opener = items[i];
    document.documentElement.classList.add('lb-open');
    dlg.showModal();
    show(i);
  }

  function close() { if (dlg.open) dlg.close(); }

  dlg.addEventListener('close', function () {
    document.documentElement.classList.remove('lb-open');
    unzoom();
    if (opener) opener.focus({ preventScroll: true });
  });

  function step(d) {
    var j = index + d;
    if (j < 0 || j >= items.length) return;
    show(j);
  }

  prev.addEventListener('click', function () { step(-1); });
  next.addEventListener('click', function () { step(1); });
  dlg.querySelector('.lb-close').addEventListener('click', close);

  dlg.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowRight') { step(1); e.preventDefault(); }
    else if (e.key === 'ArrowLeft') { step(-1); e.preventDefault(); }
    else if (e.key === 'Home') { show(0); e.preventDefault(); }
    else if (e.key === 'End') { show(items.length - 1); e.preventDefault(); }
  });

  // a click on the empty white around the image closes, like stepping back
  stage.addEventListener('click', function (e) {
    if (e.target === stage && !zoomed) close();
  });

  /* ---- click to zoom (mouse and trackpad only) ---- */
  function aim(e) {
    var r = img.getBoundingClientRect();
    var x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    var y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
    img.style.transformOrigin = (x * 100) + '% ' + (y * 100) + '%';
  }
  function unzoom() {
    zoomed = false;
    dlg.classList.remove('is-zoomed');
    img.style.transform = '';
  }
  if (finePointer) {
    img.addEventListener('click', function (e) {
      if (zoomed) { unzoom(); return; }
      var r = img.getBoundingClientRect();
      var z = Math.min(3, Math.max(2, (img.naturalWidth || r.width) / r.width));
      aim(e);
      img.style.transform = 'scale(' + z + ')';
      zoomed = true;
      dlg.classList.add('is-zoomed');
    });
    img.addEventListener('mousemove', function (e) { if (zoomed) aim(e); });
  }

  /* ---- touch: swipe to move, swipe down to close, pinch left to the browser ---- */
  var t0 = null;
  function pinched() {
    return window.visualViewport && window.visualViewport.scale > 1.01;
  }
  stage.addEventListener('touchstart', function (e) {
    t0 = (e.touches.length === 1 && !pinched())
      ? { x: e.touches[0].clientX, y: e.touches[0].clientY, axis: null }
      : null;
  }, { passive: true });

  stage.addEventListener('touchmove', function (e) {
    if (!t0 || e.touches.length !== 1) { t0 = null; img.style.transform = ''; return; }
    var dx = e.touches[0].clientX - t0.x;
    var dy = e.touches[0].clientY - t0.y;
    if (!t0.axis && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) {
      t0.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    }
    if (!t0.axis) return;
    e.preventDefault();
    t0.dx = dx; t0.dy = dy;
    if (reduce) return;
    if (t0.axis === 'x') {
      // resist at the ends so it's clear there's nothing further that way
      var edge = (dx > 0 && index === 0) || (dx < 0 && index === items.length - 1);
      img.style.transform = 'translateX(' + (edge ? dx * 0.25 : dx) + 'px)';
    } else if (dy > 0) {
      img.style.transform = 'translateY(' + dy + 'px) scale(' + Math.max(0.85, 1 - dy / 1200) + ')';
      img.style.opacity = String(Math.max(0.35, 1 - dy / 400));
    }
  }, { passive: false });

  stage.addEventListener('touchend', function () {
    if (!t0) return;
    var g = t0; t0 = null;
    img.style.opacity = '';
    if (g.axis === 'x' && Math.abs(g.dx) > 50) {
      var j = index + (g.dx < 0 ? 1 : -1);
      if (j >= 0 && j < items.length) { show(j); return; }
    } else if (g.axis === 'y' && g.dy > 90) {
      img.style.transform = '';
      close();
      return;
    }
    img.style.transform = '';
  });
  stage.addEventListener('touchcancel', function () {
    t0 = null; img.style.transform = ''; img.style.opacity = '';
  });

  /* ---- make every image an opener ---- */
  items.forEach(function (im, i) {
    im.classList.add('zoomable');
    im.setAttribute('tabindex', '0');
    im.setAttribute('role', 'button');
    im.setAttribute('aria-label', 'View full screen: ' + (im.getAttribute('alt') || 'image'));
    im.addEventListener('click', function () { open(i); });
    im.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(i); }
    });
  });
})();
