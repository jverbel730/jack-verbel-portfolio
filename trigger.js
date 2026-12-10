/* Jack Verbel — pull the trigger.

   Hold the button and the wrench runs: the air motor spools up, the hammer
   starts slamming the anvil, ramping to about twenty-four blows a second, and
   the tool shakes in place. Let go and it winds down. Android phones buzz
   along with it; iPhones don't let websites use the vibration motor.

   The sound is built in the browser from noise and oscillators, so there's no
   audio file to download, and nothing plays until the button is pressed. It
   stops by itself after a few seconds in case a release is ever missed. */
(function () {
  'use strict';

  var root = document.querySelector('[data-trigger]');
  if (!root) return;
  var btn = root.querySelector('.trig-btn');
  var tool = root.querySelector('.trig-img');
  if (!btn || !tool) return;

  var reduce = window.matchMedia &&
               window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var AC = window.AudioContext || window.webkitAudioContext;
  var ctx = null, noise = null, run = null, MAX_HOLD = 6000;

  function noiseBuffer() {
    var len = ctx.sampleRate * 2, b = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = b.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  function start() {
    if (run) return;
    run = { hits: 0 };
    root.classList.add('is-firing');
    btn.setAttribute('aria-pressed', 'true');
    if (!reduce) tool.classList.add('is-shaking');
    if (navigator.vibrate) {
      var pat = [];
      for (var i = 0; i < 60; i++) pat.push(16, 26);
      try { navigator.vibrate(pat); } catch (e) {}
    }
    run.cap = setTimeout(stop, MAX_HOLD);

    if (!AC) return;
    if (!ctx) { ctx = new AC(); noise = noiseBuffer(); }
    if (ctx.state === 'suspended') ctx.resume();
    var t = ctx.currentTime;

    var master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, t);
    master.gain.exponentialRampToValueAtTime(0.9, t + 0.06);
    var comp = ctx.createDynamicsCompressor();
    master.connect(comp); comp.connect(ctx.destination);

    // air: a hiss that opens up as the valve does
    var air = ctx.createBufferSource();
    air.buffer = noise; air.loop = true;
    var airF = ctx.createBiquadFilter(); airF.type = 'bandpass'; airF.frequency.value = 2600; airF.Q.value = 0.6;
    var airG = ctx.createGain();
    airG.gain.setValueAtTime(0.0001, t); airG.gain.exponentialRampToValueAtTime(0.10, t + 0.25);
    air.connect(airF); airF.connect(airG); airG.connect(master);
    air.start(t);

    // motor: a buzzing whine that spools up
    var mot = ctx.createOscillator(); mot.type = 'sawtooth';
    mot.frequency.setValueAtTime(55, t);
    mot.frequency.exponentialRampToValueAtTime(205, t + 0.45);
    var mot2 = ctx.createOscillator(); mot2.type = 'square';
    mot2.frequency.setValueAtTime(111, t);
    mot2.frequency.exponentialRampToValueAtTime(412, t + 0.45);
    var motF = ctx.createBiquadFilter(); motF.type = 'lowpass'; motF.frequency.value = 1100;
    var motG = ctx.createGain(); motG.gain.value = 0.05;
    var mot2G = ctx.createGain(); mot2G.gain.value = 0.018;
    mot.connect(motF); mot2.connect(mot2G); mot2G.connect(motF);
    motF.connect(motG); motG.connect(master);
    mot.start(t); mot2.start(t);

    // hammer: short metallic cracks on top of a low knock, scheduled a little
    // ahead so they land evenly even when the page is busy
    var hitF = ctx.createBiquadFilter(); hitF.type = 'bandpass'; hitF.frequency.value = 1900; hitF.Q.value = 1.4;
    hitF.connect(master);
    var next = t + 0.12, born = t;
    function hit(at) {
      var amp = 0.75 + Math.random() * 0.35;
      var n = ctx.createBufferSource(); n.buffer = noise;
      var ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0001, at);
      ng.gain.exponentialRampToValueAtTime(0.9 * amp, at + 0.002);
      ng.gain.exponentialRampToValueAtTime(0.0001, at + 0.032);
      n.connect(ng); ng.connect(hitF);
      n.start(at, Math.random() * 1.5, 0.05);
      var k = ctx.createOscillator(); k.type = 'sine';
      k.frequency.setValueAtTime(150, at); k.frequency.exponentialRampToValueAtTime(70, at + 0.04);
      var kg = ctx.createGain();
      kg.gain.setValueAtTime(0.0001, at);
      kg.gain.exponentialRampToValueAtTime(0.55 * amp, at + 0.003);
      kg.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
      k.connect(kg); kg.connect(master);
      k.start(at); k.stop(at + 0.06);
    }
    function pump() {
      var horizon = ctx.currentTime + 0.12;
      while (next < horizon) {
        hit(next);
        run.hits++;
        var age = next - born;
        var rate = 9 + Math.min(1, age / 0.5) * 15;         // 9 → 24 blows a second
        next += (1 / rate) * (0.92 + Math.random() * 0.16);
      }
    }
    pump();
    run.sched = setInterval(pump, 30);
    run.nodes = { master: master, air: air, mot: mot, mot2: mot2 };
  }

  function stop() {
    if (!run) return;
    var r = run; run = null;
    clearTimeout(r.cap);
    clearInterval(r.sched);
    root.classList.remove('is-firing');
    btn.setAttribute('aria-pressed', 'false');
    tool.classList.remove('is-shaking');
    if (navigator.vibrate) { try { navigator.vibrate(0); } catch (e) {} }
    if (!r.nodes) return;
    var t = ctx.currentTime, n = r.nodes;
    // let go: the motor winds down and the hiss bleeds off
    n.mot.frequency.cancelScheduledValues(t);
    n.mot.frequency.setValueAtTime(n.mot.frequency.value, t);
    n.mot.frequency.exponentialRampToValueAtTime(40, t + 0.35);
    n.mot2.frequency.cancelScheduledValues(t);
    n.mot2.frequency.setValueAtTime(n.mot2.frequency.value, t);
    n.mot2.frequency.exponentialRampToValueAtTime(80, t + 0.35);
    n.master.gain.cancelScheduledValues(t);
    n.master.gain.setValueAtTime(Math.max(0.0001, n.master.gain.value), t);
    n.master.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
    [n.air, n.mot, n.mot2].forEach(function (s) { s.stop(t + 0.45); });
    setTimeout(function () { try { n.master.disconnect(); } catch (e) {} }, 600);
  }

  btn.addEventListener('pointerdown', function (e) {
    if (e.button > 0) return;
    e.preventDefault();                 // no text selection or long-press menu
    try { btn.setPointerCapture(e.pointerId); } catch (_) {}
    start();
  });
  btn.addEventListener('pointerup', stop);
  btn.addEventListener('pointercancel', stop);
  btn.addEventListener('lostpointercapture', stop);
  btn.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  btn.addEventListener('keydown', function (e) {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); start(); }
  });
  btn.addEventListener('keyup', function (e) {
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); stop(); }
  });
  btn.addEventListener('blur', stop);
  document.addEventListener('visibilitychange', function () { if (document.hidden) stop(); });
})();
