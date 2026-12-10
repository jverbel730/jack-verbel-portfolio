/* Jack Verbel — colourway switcher.

   The four Illustrator boards share one layout, so stacking them and
   cross-fading leaves the watch exactly where it is and changes only the
   colour. That's the comparison a CMF review actually makes.

   Markup: a [data-colourways] block holding one figure.cw-board per board,
   each with data-key (the letter) and data-sw="main,accent" (the swatch).
   data-final marks the one that shipped; it is shown first.

   Without this script the boards simply sit side by side in a grid, so
   nothing is hidden from anyone. */
(function () {
  'use strict';

  var root = document.querySelector('[data-colourways]');
  if (!root) return;
  var boards = [].slice.call(root.querySelectorAll('.cw-board'));
  if (boards.length < 2) return;

  var stage = root.querySelector('.cw-stage');

  var foot = document.createElement('div');
  foot.className = 'cw-foot';
  var group = document.createElement('div');
  group.className = 'cw-swatches';
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-label', 'Colourway');
  var cap = document.createElement('p');
  cap.className = 'cap cw-cap';
  cap.setAttribute('aria-live', 'polite');
  foot.appendChild(group);
  foot.appendChild(cap);
  stage.parentNode.insertBefore(foot, stage.nextSibling);

  var buttons = boards.map(function (b, i) {
    var cols = (b.getAttribute('data-sw') || '#ccc,#999').split(',');
    var figcap = b.querySelector('figcaption');
    var label = figcap ? figcap.textContent.replace(/\s+/g, ' ').trim() : 'Colourway ' + (i + 1);

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cw-sw';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-label', label);
    btn.setAttribute('data-label', label);

    var dot = document.createElement('span');
    dot.className = 'cw-dot';
    dot.setAttribute('aria-hidden', 'true');
    dot.style.setProperty('--c1', cols[0].trim());
    dot.style.setProperty('--c2', (cols[1] || cols[0]).trim());

    var key = document.createElement('span');
    key.className = 'cw-key';
    key.setAttribute('aria-hidden', 'true');
    key.textContent = b.getAttribute('data-key') || String(i + 1);

    btn.appendChild(dot);
    btn.appendChild(key);
    btn.addEventListener('click', function () { select(i); });
    group.appendChild(btn);
    return btn;
  });

  var current = -1;
  function select(i, focus) {
    if (i === current) return;
    current = i;
    boards.forEach(function (b, j) {
      b.classList.toggle('is-on', j === i);
      b.setAttribute('aria-hidden', j === i ? 'false' : 'true');
    });
    buttons.forEach(function (btn, j) {
      btn.setAttribute('aria-checked', j === i ? 'true' : 'false');
      btn.tabIndex = j === i ? 0 : -1;
    });
    cap.textContent = buttons[i].getAttribute('data-label');
    if (focus) buttons[i].focus();
  }

  // standard radio-group keys: arrows move the choice and the focus together
  group.addEventListener('keydown', function (e) {
    var d = (e.key === 'ArrowRight' || e.key === 'ArrowDown') ? 1
          : (e.key === 'ArrowLeft' || e.key === 'ArrowUp') ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    select((current + d + boards.length) % boards.length, true);
  });

  var start = 0;
  boards.forEach(function (b, i) { if (b.hasAttribute('data-final')) start = i; });
  root.classList.add('is-live');
  select(start);

  // The hidden boards are lazy images that may never get laid out on screen,
  // so fetch them once the block is close, and a swap is instant.
  function warm() {
    boards.forEach(function (b) {
      var im = b.querySelector('img');
      if (im) im.loading = 'eager';
    });
  }
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      if (entries[0].isIntersecting) { warm(); io.disconnect(); }
    }, { rootMargin: '600px 0px' });
    io.observe(root);
  } else {
    warm();
  }
})();
