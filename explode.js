/* Jack Verbel — interactive exploded view.

   A purpose-built WebGL2 renderer for the watch assembly. Scroll drives a
   camera path that pulls it apart and pushes in on each part. Scroll-driven
   only -- see "no drag" below.

   Why not three.js: this build environment has no network access to any CDN or
   package registry, so three.js could not be fetched, vendored or tested, and
   shipping a library that was never once executed is not an option. Everything
   here runs against raw WebGL2 and is exercised locally before it ships.

   The pipeline, and why each stage is there:

     SHADOW      2048² depth map from the key light, 3×3 PCF. Cached, because
                 it depends on the explode amount and never on the camera.
     SCENE       drawn into a multisampled float target, cleared TRANSPARENT,
                 so highlights can go above 1.0 and survive to the bloom stage
                 and so coverage survives to the composite.
     BLOOM       bright-pass then separable blur at quarter res. This is what
                 makes a specular read as a light source rather than a white
                 pixel.
     COMPOSITE   ACES tonemap, then the model is laid over a flat white
                 backdrop. White has to go on at this end: run through the ACES
                 curve it would need a linear value near 8.0 to come out white,
                 and that detonates the bloom threshold across the screen.

   The environment the metal reflects is a white room to match, since a black
   watch mirroring a dark studio looked pasted onto the page.

   Explode grouping matters as much as any of it: the strap, keeper, buckle and
   spring bars move as ONE body, because giving each its own offset tore the
   strap into fragments that floated apart.

   Scroll contract: a tall container with a sticky canvas. Page scroll is read,
   never intercepted. Progress is damped toward the scroll position rather than
   snapped to it, which is what makes the motion feel continuous.

   Two modes share this one renderer:

     #exploded          the watch page's scroll-driven tour (above)
     [data-xv="spin"]   the home page's "Spin it" block. Nothing -- no WebGL
                        context, no 5 MB fetch -- happens until the visitor
                        presses the button. Then: drag to turn it, a slow
                        turntable when left alone, and a take-it-apart toggle
                        that reuses the explode grouping. It sits in a normal
                        box in the page, not a full-screen sticky stage, and
                        only claims sideways drags (touch-action: pan-y), so
                        a vertical swipe over it still scrolls the page.

   Requires an UNCOMPRESSED .glb (no Draco, no meshopt). */
(function () {
  'use strict';

  function boot(host) {
    if (!host) return;
    var SPIN = host.getAttribute('data-xv') === 'spin';
    var ui = SPIN ? (host.closest('.spin') || host.parentElement) : null;

    var SRC = host.dataset.model;
    var canvas = host.querySelector('canvas');
    var label = host.querySelector('.xv-label');
    var nameEl = host.querySelector('.xv-name');
    var noteEl = host.querySelector('.xv-note');
    var bar = host.querySelector('.xv-bar span');
    var track = host.closest('.xv-track') || host.parentElement;

    function giveUp(why) {
      if (SPIN) {
        if (ui) ui.classList.remove('is-loading');
        if (ui) ui.classList.add('is-failed');
        var go = ui && ui.querySelector('.spin-go');
        if (go) { go.disabled = true; go.textContent = '3D view unavailable on this device'; }
      } else {
        host.classList.add('xv-fallback');
      }
      if (why && window.console) console.warn('[exploded view]', why);
    }

    var gl = canvas.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: true });
    if (!gl) { giveUp('no WebGL2'); return; }

    var reduce = window.matchMedia &&
                 window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Data-saver skips the automatic load. The spin block is exempt: there the
    // visitor pressed a button that says how big it is, so they've chosen.
    var conn = navigator.connection || navigator.webkitConnection;
    if (!SPIN && conn && (conn.saveData || /^(slow-)?2g$/.test(conn.effectiveType || ''))) {
      host.classList.add('xv-fallback');
      return;
    }

    var HDR = !!gl.getExtension('EXT_color_buffer_float');
    var CFMT = HDR ? gl.RGBA16F : gl.RGBA8;
    var CTYPE = HDR ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    var MAXSAMP = Math.min(gl.getParameter(gl.MAX_SAMPLES) || 1, 4);

    /* ------------------------------------------------------------ math */
    function mul(a, b) {
      var o = new Float32Array(16);
      for (var c = 0; c < 4; c++)
        for (var r = 0; r < 4; r++) {
          var s = 0;
          for (var k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
          o[c * 4 + r] = s;
        }
      return o;
    }
    function perspective(fovy, aspect, near, far) {
      var f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
      return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0,
        0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
    }
    function ortho(r, t, n, f) {
      return new Float32Array([1 / r, 0, 0, 0, 0, 1 / t, 0, 0,
        0, 0, -2 / (f - n), 0, 0, 0, -(f + n) / (f - n), 1]);
    }
    function lookAt(eye, at, up) {
      var z = norm(sub(eye, at)), x = norm(cross(up, z)), y = cross(z, x);
      return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0,
        x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
    }
    function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
    function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
    function cross(a, b) {
      return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0]];
    }
    function norm(v) { var l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
    function smooth(t) { return t * t * (3 - 2 * t); }
    function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
    function clamp01(t) { return t < 0 ? 0 : t > 1 ? 1 : t; }
    function lerp(a, b, t) { return a + (b - a) * t; }

    /* ------------------------------------------------------------ shaders */
    var FSQ = `#version 300 es
    out vec2 vUV;
    void main(){
      vec2 p = vec2((gl_VertexID<<1)&2, gl_VertexID&2);
      vUV = p; gl_Position = vec4(p*2.0-1.0, 0.0, 1.0);
    }`;


    var VS = `#version 300 es
    in vec3 aPos; in vec3 aNrm; in vec2 aUV;
    uniform mat4 uProj, uView, uModel, uLightVP; uniform mat3 uNrm;
    out vec3 vN; out vec3 vP; out vec2 vT; out vec4 vLP;
    void main(){
      vec4 wp = uModel * vec4(aPos,1.0);
      vP = wp.xyz; vN = normalize(uNrm * aNrm); vT = aUV;
      vLP = uLightVP * wp;
      gl_Position = uProj * uView * wp;
    }`;

    var FS = `#version 300 es
    precision highp float;
    precision highp sampler2DShadow;
    in vec3 vN; in vec3 vP; in vec2 vT; in vec4 vLP;
    uniform vec3 uEye, uColor, uLightDir;
    uniform float uMetal, uRough, uAlpha, uFade, uHasTex, uShadowOn, uTexel;
    uniform float uLine, uId; uniform mat3 uVR;
    uniform sampler2D uTex;
    uniform sampler2DShadow uShadow;
    out vec4 frag;

    vec3 env(vec3 d, float rough){
      /* A white room, not a dark studio. The page around this section is white,
         so a black watch mirroring a dark box read as a cut-out from someone
         else's photograph. It is still a ROOM though -- floor, horizon, overhead
         softbox -- because a mirror of flat white is flat white, and it is the
         horizon edge running across a polished surface that makes metal look
         like metal. */
      float y = d.y;
      vec3 ground = mix(vec3(0.34,0.34,0.36), vec3(0.76,0.76,0.79),
                        smoothstep(-1.0, -0.04, y));
      vec3 sky = mix(vec3(0.86,0.87,0.90), vec3(1.00,1.01,1.04),
                     smoothstep(0.0, 0.85, y));
      float box = smoothstep(0.55, 0.97, y) * (1.0 - 0.42 * abs(d.z));
      sky += vec3(3.0,3.0,3.1) * box;
      sky += vec3(1.30,1.32,1.40) *
             smoothstep(0.88, 1.0, dot(normalize(vec3(-0.78,0.34,-0.52)), d));
      sky += vec3(0.75,0.75,0.80) *
             smoothstep(0.91, 1.0, dot(normalize(vec3(0.72,0.18,0.66)), d));
      vec3 col = mix(ground, sky, smoothstep(-0.03, 0.02, y));
      col += vec3(0.10,0.10,0.12) * smoothstep(0.25, 1.0, d.z*0.5+0.5)
             * (0.30 + 1.0 * smoothstep(-0.65, 0.75, y));
      return mix(col, vec3(0.78,0.79,0.82), rough*rough*0.8);
    }

    float ggx(vec3 N, vec3 V, vec3 L, float r){
      vec3 H = normalize(V+L);
      float a = max(r*r, 0.0015);
      float nh = max(dot(N,H),0.0), nv = max(dot(N,V),1e-4), nl = max(dot(N,L),0.0);
      float d = (nh*nh)*(a*a-1.0)+1.0;
      float D = (a*a)/(3.14159*d*d);
      float k = (r+1.0)*(r+1.0)/8.0;
      float G = (nl/(nl*(1.0-k)+k))*(nv/(nv*(1.0-k)+k));
      return D*G/(4.0*nv*nl+1e-4);
    }
    vec3 fres(vec3 F0, float c){ return F0 + (1.0-F0)*pow(1.0-c,5.0); }

    float shadow(){
      if(uShadowOn < 0.5) return 1.0;
      vec3 p = vLP.xyz / vLP.w * 0.5 + 0.5;
      if(p.z > 1.0 || p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) return 1.0;
      float s = 0.0;
      for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++)
        s += texture(uShadow, vec3(p.xy + vec2(float(x),float(y))*uTexel, p.z-0.0022));
      return s/9.0;
    }

    void main(){
      vec3 N = normalize(vN), V = normalize(uEye - vP);
      if(!gl_FrontFacing) N = -N;
      // Blueprint mode: no shading at all. Each surface reports which way it
      // faces and which part it belongs to; the line pass finds the edges.
      if(uLine > 0.5){
        vec3 vn = normalize(uVR * N);
        frag = vec4(vn.xy * 0.5 + 0.5, uId, uAlpha * mix(0.08, 1.0, uFade));
        return;
      }
      vec3 base = uColor;
      if(uHasTex > 0.5) base *= texture(uTex, vT).rgb;

      float rough = clamp(uRough, 0.03, 1.0);
      vec3 albedo = base * (1.0 - uMetal);
      vec3 F0 = mix(vec3(0.04), base, uMetal);
      vec3 R = reflect(-V, N);
      float nv = max(dot(N,V), 1e-4);

      vec3 L = normalize(uLightDir);
      float sh = shadow();
      vec3 c = (albedo/3.14159 + vec3(ggx(N,V,L,rough))*F0) * max(dot(N,L),0.0) * 4.2 * sh;

      vec3 L2 = normalize(vec3(-0.72, 0.26, 0.55));
      vec3 L3 = normalize(vec3(0.18, -0.58, -0.78));
      c += (albedo/3.14159 + vec3(ggx(N,V,L2,rough))*F0) * max(dot(N,L2),0.0) * 1.15;
      c += (albedo/3.14159 + vec3(ggx(N,V,L3,rough))*F0) * max(dot(N,L3),0.0) * 0.42;

      float ao = mix(0.42, 1.0, sh);
      c += albedo * env(N,1.0) * 0.42 * ao;
      c += env(R,rough) * fres(F0,nv) * mix(1.0,0.22,rough) * ao;

      // output stays linear HDR: tonemapping happens in the composite pass so
      // the bloom stage has real above-1.0 values to work with
      /* Receding parts go PALE as well as faint. Transparency alone is not
         enough: eight unfocused parts at low alpha still stack into a solid grey
         mass on a white backdrop, and that mass buried the one part the camera
         had just pushed in on. So a fading part is also lifted toward white,
         which keeps the pile-up light no matter how many layers deep it gets.
         The lift happens before tonemapping but stays under the bloom threshold
         once multiplied down by alpha, so ghosts do not glow. */
      vec3 outc = mix(vec3(1.5), c, uFade);
      frag = vec4(outc, uAlpha * mix(0.08, 1.0, uFade));
    }`;

    var DVS = `#version 300 es
    in vec3 aPos; uniform mat4 uLightVP, uModel;
    void main(){ gl_Position = uLightVP * uModel * vec4(aPos,1.0); }`;
    var DFS = `#version 300 es
    precision highp float; void main(){}`;

    var BRIGHT_FS = `#version 300 es
    precision highp float; in vec2 vUV; out vec4 frag;
    uniform sampler2D uSrc;
    void main(){
      vec3 c = texture(uSrc, vUV).rgb;
      float l = dot(c, vec3(0.2126,0.7152,0.0722));
      frag = vec4(c * smoothstep(0.75, 2.2, l), 1.0);
    }`;

    var BLUR_FS = `#version 300 es
    precision highp float; in vec2 vUV; out vec4 frag;
    uniform sampler2D uSrc; uniform vec2 uDir;
    void main(){
      // 9-tap gaussian, linear-sampled
      vec3 c = texture(uSrc, vUV).rgb * 0.2270270270;
      c += texture(uSrc, vUV + uDir*1.3846153846).rgb * 0.3162162162;
      c += texture(uSrc, vUV - uDir*1.3846153846).rgb * 0.3162162162;
      c += texture(uSrc, vUV + uDir*3.2307692308).rgb * 0.0702702703;
      c += texture(uSrc, vUV - uDir*3.2307692308).rgb * 0.0702702703;
      frag = vec4(c, 1.0);
    }`;

    var COMP_FS = `#version 300 es
    precision highp float; in vec2 vUV; out vec4 frag;
    uniform sampler2D uScene, uBloom; uniform float uTime;
    vec3 aces(vec3 x){
      return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14), 0.0, 1.0);
    }
    void main(){
      vec4 s = texture(uScene, vUV);
      float a = clamp(s.a, 0.0, 1.0);
      // Un-premultiply before tonemapping. The scene buffer holds colour already
      // multiplied down by coverage, and running a curve over that would darken
      // every edge pixel and every ghosted part instead of making it transparent.
      vec3 src = a > 0.0015 ? s.rgb / a : vec3(0.0);
      vec3 c = aces((src + texture(uBloom, vUV).rgb * 0.55) * 0.58);
      c = pow(c, vec3(1.0/2.2));
      // The backdrop: flat white, to match the page this section sits in. No
      // vignette and no grain -- both existed to hold up a dark gradient, and on
      // white they would only show up as dirt in the corners.
      frag = vec4(mix(vec3(1.0), c, a), 1.0);
    }`;

    /* Blueprint mode's composite. A pixel is on a line where the model meets
       the paper (coverage changes), where one part meets another (the part id
       changes), or where a surface folds (the facing direction jumps). Faces
       are filled with flat paper so the grid stops at the outline, the way a
       hidden-line drawing hides what is behind a solid. */
    var LINE_FS = `#version 300 es
    precision highp float; in vec2 vUV; out vec4 frag;
    uniform sampler2D uScene; uniform vec2 uPx; uniform vec3 uPaper, uInk;
    const vec2 O[8] = vec2[8](vec2(1,0), vec2(-1,0), vec2(0,1), vec2(0,-1),
                              vec2(1,1), vec2(-1,-1), vec2(1,-1), vec2(-1,1));
    vec3 un(vec4 s){ return s.a > 0.02 ? s.rgb / s.a : vec3(0.5, 0.5, -1.0); }
    void main(){
      vec4 c = texture(uScene, vUV);
      vec3 cu = un(c);
      float e = 0.0;
      for(int k = 0; k < 8; k++){
        vec4 n = texture(uScene, vUV + O[k] * uPx);
        vec3 nu = un(n);
        float both = step(0.3, min(c.a, n.a));
        float sil = smoothstep(0.16, 0.5, abs(c.a - n.a));
        float part = both * step(0.01, abs(cu.b - nu.b));
        float crease = both * smoothstep(0.12, 0.26, length(cu.rg - nu.rg));
        e = max(e, max(sil, max(part, crease)));
      }
      float face = smoothstep(0.02, 0.35, c.a);
      float a = max(face, e);
      frag = vec4(mix(uPaper, uInk, e) * a, a);
    }`;

    function compile(t, src) {
      var s = gl.createShader(t);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
        throw new Error(gl.getShaderInfoLog(s));
      return s;
    }
    function link(vs, fs) {
      var p = gl.createProgram();
      gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
      gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
      gl.bindAttribLocation(p, 0, 'aPos');
      gl.bindAttribLocation(p, 1, 'aNrm');
      gl.bindAttribLocation(p, 2, 'aUV');
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS))
        throw new Error(gl.getProgramInfoLog(p));
      return p;
    }
    function uni(p, names) {
      var o = {};
      names.forEach(function (n) { o[n] = gl.getUniformLocation(p, n); });
      return o;
    }

    var prog = link(VS, FS), dprog = link(DVS, DFS);
    var brProg = link(FSQ, BRIGHT_FS);
    var blProg = link(FSQ, BLUR_FS), cmProg = link(FSQ, COMP_FS);
    var lnProg = link(FSQ, LINE_FS);

    var U = uni(prog, ['uProj', 'uView', 'uModel', 'uNrm', 'uEye', 'uColor',
      'uMetal', 'uRough', 'uAlpha', 'uFade', 'uHasTex', 'uTex', 'uShadow',
      'uLightVP', 'uLightDir', 'uShadowOn', 'uTexel', 'uLine', 'uId', 'uVR']);
    var LN = uni(lnProg, ['uScene', 'uPx', 'uPaper', 'uInk']);
    // must match --page and --ink under html.bp in styles.css
    var BP_PAPER = [18 / 255, 64 / 255, 126 / 255], BP_INK = [243 / 255, 246 / 255, 252 / 255];
    function lineMode() { return document.documentElement.classList.contains('bp'); }
    var D = uni(dprog, ['uLightVP', 'uModel']);
    var BR = uni(brProg, ['uSrc']);
    var BL = uni(blProg, ['uSrc', 'uDir']);
    var CM = uni(cmProg, ['uScene', 'uBloom', 'uTime']);

    var emptyVAO = gl.createVertexArray();

    /* --------------------------------------------------- render targets */
    var SHADOW = window.innerWidth < 700 ? 1024 : 2048;
    var shadowTex, shadowFB, shadowOK = false;
    (function () {
      shadowTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, shadowTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SHADOW, SHADOW, 0,
        gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
      shadowFB = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFB);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
      shadowOK = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    })();

    var msFB = null, msC = null, msD = null;
    var sceneFB = null, sceneTex = null;
    var bloomFB = [null, null], bloomTex = [null, null];
    var fbW = 0, fbH = 0, bW = 0, bH = 0;

    function tex2d(w, h, fmt, type) {
      var t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, fmt, w, h, 0, gl.RGBA, type, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    }

    function makeTargets(w, h) {
      if (w === fbW && h === fbH) return;
      fbW = w; fbH = h;
      bW = Math.max(2, w >> 2); bH = Math.max(2, h >> 2);

      [msFB, sceneFB, bloomFB[0], bloomFB[1]].forEach(function (f) {
        if (f) gl.deleteFramebuffer(f);
      });
      [sceneTex, bloomTex[0], bloomTex[1]].forEach(function (t) {
        if (t) gl.deleteTexture(t);
      });
      if (msC) gl.deleteRenderbuffer(msC);
      if (msD) gl.deleteRenderbuffer(msD);

      // multisampled offscreen: rendering to a texture loses the context's own
      // MSAA, and on a model made of thin rings the aliasing is unmissable
      msFB = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, msFB);
      msC = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, msC);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, MAXSAMP, CFMT, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msC);
      msD = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, msD);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, MAXSAMP, gl.DEPTH_COMPONENT24, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, msD);

      sceneTex = tex2d(w, h, CFMT, CTYPE);
      sceneFB = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFB);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sceneTex, 0);

      for (var i = 0; i < 2; i++) {
        bloomTex[i] = tex2d(bW, bH, CFMT, CTYPE);
        bloomFB[i] = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, bloomFB[i]);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, bloomTex[i], 0);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    var LIGHT = norm([0.38, 0.80, 0.56]);

    /* ------------------------------------------------------------ glb */
    var COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array,
      5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
    var NUM = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

    function parseGLB(buf) {
      var dv = new DataView(buf);
      if (dv.getUint32(0, true) !== 0x46546C67) throw new Error('not a glb');
      var off = 12, json = null, bin = null;
      while (off < dv.byteLength) {
        var len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
        var body = buf.slice(off + 8, off + 8 + len);
        if (type === 0x4E4F534A) json = JSON.parse(new TextDecoder().decode(body));
        else if (type === 0x004E4942) bin = body;
        off += 8 + len + ((4 - len % 4) % 4);
      }
      if (!json) throw new Error('no json chunk');
      if (json.extensionsRequired && json.extensionsRequired.length)
        throw new Error('needs ' + json.extensionsRequired.join(', '));
      return { json: json, bin: bin };
    }
    function readAccessor(g, i) {
      var a = g.json.accessors[i], v = g.json.bufferViews[a.bufferView];
      var TA = COMP[a.componentType], n = NUM[a.type];
      var base = (v.byteOffset || 0) + (a.byteOffset || 0), stride = v.byteStride;
      if (!stride || stride === n * TA.BYTES_PER_ELEMENT)
        return new TA(g.bin, base, a.count * n);
      var out = new TA(a.count * n);
      for (var k = 0; k < a.count; k++) out.set(new TA(g.bin, base + k * stride, n), k * n);
      return out;
    }
    function nodeMatrix(nd) {
      if (nd.matrix) return new Float32Array(nd.matrix);
      var t = nd.translation || [0, 0, 0], r = nd.rotation || [0, 0, 0, 1], s = nd.scale || [1, 1, 1];
      var x = r[0], y = r[1], z = r[2], w = r[3];
      var x2 = x + x, y2 = y + y, z2 = z + z;
      var xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2;
      var wx = w * x2, wy = w * y2, wz = w * z2;
      return new Float32Array([
        (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
        (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
        (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
        t[0], t[1], t[2], 1]);
    }
    function bindAttr(loc, arr, n) {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, arr, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      if (arr instanceof Int8Array) gl.vertexAttribPointer(loc, n, gl.BYTE, true, 0, 0);
      else if (arr instanceof Int16Array) gl.vertexAttribPointer(loc, n, gl.SHORT, false, 0, 0);
      else if (arr instanceof Uint16Array) gl.vertexAttribPointer(loc, n, gl.UNSIGNED_SHORT, false, 0, 0);
      else gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 0, 0);
    }
    function boxOf(pos, m) {
      var lo = [1e30, 1e30, 1e30], hi = [-1e30, -1e30, -1e30];
      for (var i = 0; i < pos.length; i += 3) {
        var x = pos[i], y = pos[i + 1], z = pos[i + 2];
        var a = m[0] * x + m[4] * y + m[8] * z + m[12];
        var b = m[1] * x + m[5] * y + m[9] * z + m[13];
        var c = m[2] * x + m[6] * y + m[10] * z + m[14];
        if (a < lo[0]) lo[0] = a; if (a > hi[0]) hi[0] = a;
        if (b < lo[1]) lo[1] = b; if (b > hi[1]) hi[1] = b;
        if (c < lo[2]) lo[2] = c; if (c > hi[2]) hi[2] = c;
      }
      return { lo: lo, hi: hi };
    }

    var parts = [], bounds = null, ready = false, failed = false, texes = [];

    function build(g) {
      var scene = g.json.scenes[g.json.scene || 0], seen = [];
      function prim(p) {
        if (p.attributes.POSITION === undefined) return null;
        var pos = readAccessor(g, p.attributes.POSITION);
        var nrm = p.attributes.NORMAL !== undefined ? readAccessor(g, p.attributes.NORMAL) : null;
        var uv = p.attributes.TEXCOORD_0 !== undefined ? readAccessor(g, p.attributes.TEXCOORD_0) : null;
        var idx = p.indices !== undefined ? readAccessor(g, p.indices) : null;
        var vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        bindAttr(0, pos, 3);
        if (nrm) bindAttr(1, nrm, 3);
        if (uv) bindAttr(2, uv, 2); else { gl.disableVertexAttribArray(2); gl.vertexAttrib2f(2, 0, 0); }
        var count, itype;
        if (idx) {
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
          gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
          count = idx.length;
          itype = idx instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;
        } else count = pos.length / 3;
        gl.bindVertexArray(null);
        var mat = p.material !== undefined ? g.json.materials[p.material] : {};
        var pbr = mat.pbrMetallicRoughness || {};
        var col = pbr.baseColorFactor || [0.8, 0.8, 0.8, 1];
        return { vao: vao, count: count, indexed: !!idx, itype: itype,
          color: [col[0], col[1], col[2]],
          metal: pbr.metallicFactor !== undefined ? pbr.metallicFactor : 1,
          rough: pbr.roughnessFactor !== undefined ? pbr.roughnessFactor : 1,
          alpha: col[3] !== undefined ? col[3] : 1,
          tex: pbr.baseColorTexture ? pbr.baseColorTexture.index : -1, pos: pos };
      }
      function walk(ni, parent) {
        var nd = g.json.nodes[ni], m = mul(parent, nodeMatrix(nd));
        if (nd.mesh !== undefined) {
          var mesh = g.json.meshes[nd.mesh], prims = [];
          mesh.primitives.forEach(function (p) { var q = prim(p); if (q) prims.push(q); });
          if (prims.length) {
            var lo = [1e30, 1e30, 1e30], hi = [-1e30, -1e30, -1e30];
            prims.forEach(function (q) {
              var b = boxOf(q.pos, m);
              for (var k = 0; k < 3; k++) {
                lo[k] = Math.min(lo[k], b.lo[k]); hi[k] = Math.max(hi[k], b.hi[k]);
              }
              q.pos = null;
            });
            seen.push({ name: nd.name || mesh.name || ('part ' + seen.length),
              model: m, prims: prims,
              box: { lo: lo, hi: hi,
                c: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2],
                r: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 } });
          }
        }
        (nd.children || []).forEach(function (c) { walk(c, m); });
      }
      var I = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      scene.nodes.forEach(function (n) { walk(n, I); });
      return seen;
    }

    function loadTextures(g) {
      if (!g.json.textures) return Promise.resolve();
      return Promise.all(g.json.textures.map(function (t, i) {
        var im = g.json.images[t.source];
        if (!im || im.bufferView === undefined) return null;
        var v = g.json.bufferViews[im.bufferView];
        var blob = new Blob([new Uint8Array(g.bin, v.byteOffset || 0, v.byteLength)],
          { type: im.mimeType || 'image/jpeg' });
        return createImageBitmap(blob).then(function (bmp) {
          var t2 = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, t2);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
          texes[i] = t2;
          if (bmp.close) bmp.close();
        }).catch(function () {});
      }).filter(Boolean));
    }

    /* ------------------------------------------------- explode grouping */
    /* The strap is six separate nodes -- band, upper band, keeper, buckle, the
       red accent and the spring bars. Giving each its own offset tore it into
       pieces that floated off on their own, which is exactly the "randomly
       floating" bits. They move as one body instead. */
    var STRAP = ['strap', 'strap upper', 'strap accent', 'strap keeper',
      'buckle', 'spring bars'];
    var groupId = [], groupOffset = [], nGroups = 0;

    function buildSpread() {
      var isStrap = parts.map(function (p) {
        return STRAP.indexOf(p.name.toLowerCase()) >= 0;
      });
      var head = [];
      parts.forEach(function (p, i) { if (!isStrap[i]) head.push(i); });
      head.sort(function (a, b) { return parts[a].box.c[2] - parts[b].box.c[2]; });

      groupId = new Array(parts.length);
      head.forEach(function (pi, k) { groupId[pi] = k; });
      var strapGroup = head.length;
      parts.forEach(function (p, i) { if (isStrap[i]) groupId[i] = strapGroup; });
      nGroups = head.length + 1;

      var radii = head.map(function (i) { return parts[i].box.r; })
        .sort(function (a, b) { return a - b; });
      var spacing = (radii[Math.floor(radii.length / 2)] || bounds.r * 0.3) * 0.52;

      groupOffset = [];
      for (var gI = 0; gI < nGroups; gI++)
        groupOffset[gI] = (gI - (nGroups - 1) / 2) * spacing;
      // the strap is the biggest body: push it clear of the head stack
      groupOffset[strapGroup] = -(nGroups / 2 + 0.8) * spacing;
      spread = spacing * nGroups;
    }
    var spread = 1;
    function offsetFor(i) { return groupOffset[groupId[i]]; }

    /* ------------------------------------------------------------ timeline */
    var progress = 0, target = 0, explode = 0, focus = -1, hold = 0;
    // tourPos[partIndex] = where that part falls in the tour, 1-based. The
    // caption counts stops, not mesh indices: parts[] is in whatever order the
    // file lists its nodes, so the crown was announcing itself as "part 1 of 17"
    // while sitting ninth in the sequence the viewer actually walks.
    var camYaw = 0, camPitch = 0, camZoom = 1, STOPS = [], tourPos = {}, tourLen = 0;

    /* yaw, pitch, framing margin. The margins vary on purpose: some beats sit
       right on top of a part, others hang back and let it sit in the frame. */
    var ANGLES = [
      [-0.55, 0.26, 1.30], [0.78, 0.10, 1.05], [-1.30, 0.55, 1.45],
      [1.10, -0.32, 1.12], [-0.28, 0.74, 1.25], [1.55, 0.26, 1.08],
      [-1.75, 0.06, 1.38], [0.30, -0.55, 1.15], [-0.98, 0.48, 1.28],
      [1.28, 0.64, 1.20], [-0.16, 0.16, 1.02], [0.86, -0.16, 1.34]
    ];

    function buildTimeline() {
      var wanted = (host.dataset.tour || '').split(',')
        .map(function (s) { return s.trim().toLowerCase(); }).filter(Boolean);
      var order = [];
      wanted.forEach(function (w) {
        parts.forEach(function (p, i) {
          if (p.name.toLowerCase() === w && order.indexOf(i) < 0) order.push(i);
        });
      });
      if (!order.length) {
        order = parts.map(function (p, i) { return i; })
          .filter(function (i) { return parts[i].box.r > bounds.r * 0.09; })
          .sort(function (a, b) { return parts[b].box.c[2] - parts[a].box.c[2]; });
      }
      STOPS = [
        { explode: 0, focus: -1, yaw: -0.55, pitch: 0.20, zoom: 1.18 },
        { explode: 0, focus: -1, yaw: 0.85, pitch: -0.05, zoom: 0.95 },
        { explode: 0, focus: -1, yaw: -0.25, pitch: 0.78, zoom: 1.08 },
        { explode: 1, focus: -1, yaw: -1.20, pitch: 0.34, zoom: 1.05 }
      ];
      tourPos = {}; tourLen = order.length;
      order.forEach(function (pi, k) {
        var a = ANGLES[k % ANGLES.length];
        tourPos[pi] = k + 1;
        STOPS.push({ explode: 1, focus: pi, yaw: a[0], pitch: a[1], zoom: a[2] });
      });
      STOPS.push({ explode: 1, focus: -1, yaw: 1.05, pitch: 0.30, zoom: 1.02 });
      STOPS.push({ explode: 0, focus: -1, yaw: -0.42, pitch: 0.18, zoom: 0.98 });
    }

    var DWELL = 0.46;
    function sample(t) {
      var n = STOPS.length - 1;
      var u = clamp01(t) * n, i = Math.min(Math.floor(u), n - 1), f = u - i;
      var a = STOPS[i], b = STOPS[i + 1];
      var k = f <= DWELL ? 0 : ease((f - DWELL) / (1 - DWELL));
      explode = lerp(a.explode, b.explode, k);
      camYaw = lerp(a.yaw, b.yaw, k);
      camPitch = lerp(a.pitch, b.pitch, k);
      camZoom = lerp(a.zoom, b.zoom, k);
      focus = k < 0.5 ? a.focus : b.focus;
      hold = k < 0.5 ? 1 - k * 2 : (k - 0.5) * 2;
    }

    /* ---------------------------------------------------------- no drag
       The viewer is driven by scroll position alone. Orbit-on-drag used to live
       here and was removed deliberately: the stage is a full-screen sticky
       element, so on a touch screen the finger that would scroll the page past
       it was instead being captured as an orbit. That left people stranded on
       this section with no way out, which is a far worse trade than the bit of
       interactivity it bought. The element is now transparent to input entirely
       (pointer-events:none in the stylesheet), so a swipe over it scrolls the
       page like any other part of the document.

       The spin block is the one place drag comes back, and the reasons above
       don't apply to it: it is an ordinary box partway down the page, never
       sticky, and it only takes horizontal drags. Vertical movement on a touch
       screen belongs to the browser (touch-action: pan-y), so the page always
       scrolls past it. Pitch follows the mouse only. */
    var yawS = -0.55, pitchS = 0.16, spinVel = 0, autoK = 0, explodeTo = 0;
    var dragging = false, lastInput = 0, spinT = 0, visible = true;
    var SPIN_ZOOM = 1.06, AUTO_SPEED = 0.32;

    function spinState() {
      var now = performance.now();
      var dt = spinT ? Math.min(0.05, (now - spinT) / 1000) : 0;
      spinT = now;
      if (!dragging) {
        var idle = now - lastInput > 2600;
        // ease into the turntable rather than snapping to speed
        autoK += ((idle && !reduce ? 1 : 0) - autoK) * Math.min(1, dt * 1.4);
        spinVel *= Math.pow(0.04, dt);              // flick inertia
        if (Math.abs(spinVel) < 0.002) spinVel = 0;
        yawS += (spinVel + autoK * AUTO_SPEED) * dt;
        if (idle) pitchS += (0.16 - pitchS) * Math.min(1, dt * 0.9);
      }
      explode += (explodeTo - explode) * Math.min(1, dt * 3.4);
      if (Math.abs(explodeTo - explode) < 0.0005) explode = explodeTo;
      camYaw = yawS; camPitch = pitchS; camZoom = lerp(SPIN_ZOOM, 0.8, explode);
      focus = -1; hold = 0;
      var moving = dragging || spinVel !== 0 || autoK > 0.001 || explode !== explodeTo;
      if (moving && visible && !document.hidden) kick();
    }

    /* ------------------------------------------------------------ render */
    var FOV = 0.62;
    var raf = 0, size = [0, 0], lightVP = null, shadowAt = -1, t0 = performance.now();

    function resize() {
      var r = canvas.getBoundingClientRect();
      var dpr = Math.min(window.devicePixelRatio || 1, 1.75);
      var w = Math.max(2, Math.round(r.width * dpr)), h = Math.max(2, Math.round(r.height * dpr));
      if (w === size[0] && h === size[1]) return;
      canvas.width = w; canvas.height = h; size = [w, h];
      makeTargets(w, h);
    }
    function normalMat(m) {
      var a = m[0], b = m[1], c = m[2], d = m[4], e = m[5], f = m[6],
        g2 = m[8], h = m[9], i = m[10];
      var A = e * i - f * h, B = f * g2 - d * i, C = d * h - e * g2;
      var det = a * A + b * B + c * C;
      if (Math.abs(det) < 1e-20) return new Float32Array([a, b, c, d, e, f, g2, h, i]);
      var id = 1 / det;
      return new Float32Array([A * id, B * id, C * id,
        (c * h - b * i) * id, (a * i - c * g2) * id, (b * g2 - a * h) * id,
        (b * f - c * e) * id, (c * d - a * f) * id, (a * e - b * d) * id]);
    }
    function modelOf(i) {
      var m = parts[i].model.slice();
      m[14] += offsetFor(i) * explode;
      return m;
    }
    function fsq() { gl.bindVertexArray(emptyVAO); gl.drawArrays(gl.TRIANGLES, 0, 3); }

    function drawParts(progLocs, depthOnly) {
      // The focused part is drawn LAST, not first. Ghosts do not write depth, so
      // any ghost nearer the camera than the part being presented used to blend
      // straight over it -- invisible when both were dark, but on white it laid a
      // pale film across the hero. Drawing it last, onto a cleared depth buffer,
      // means the part the camera just pushed in on is never veiled by context it
      // happens to sit behind.
      var order = parts.map(function (p, i) { return i; }).sort(function (a, b) {
        if (!depthOnly && focus >= 0) { if (a === focus) return 1; if (b === focus) return -1; }
        var aa = Math.min.apply(null, parts[a].prims.map(function (q) { return q.alpha; }));
        var bb = Math.min.apply(null, parts[b].prims.map(function (q) { return q.alpha; }));
        return (aa < 1) - (bb < 1);
      });
      // One ghosting control, not two. It used to be split between an alpha
      // multiplier and a colour wash toward the dark backdrop; with a white
      // backdrop composited at the end, fading IS going transparent, so the
      // whole effect lives on uFade and uAlpha means material opacity again.
      var ghostFade = focus >= 0 ? lerp(1, 0.12, smooth(clamp01(hold * 1.5))) : 1;
      order.forEach(function (i) {
        var isGhost = !depthOnly && focus >= 0 && i !== focus;
        var m = modelOf(i);
        if (depthOnly) {
          gl.uniformMatrix4fv(D.uModel, false, m);
        } else {
          // wipe the ghosts' depth right before the hero goes down, so it sorts
          // only against itself
          if (focus >= 0 && i === focus) gl.clear(gl.DEPTH_BUFFER_BIT);
          gl.depthMask(!isGhost);
          gl.uniformMatrix4fv(U.uModel, false, m);
          gl.uniformMatrix3fv(U.uNrm, false, normalMat(m));
          gl.uniform1f(U.uFade, isGhost ? ghostFade : 1);
        }
        parts[i].prims.forEach(function (q, qi) {
          if (depthOnly && q.alpha < 0.95) return;
          if (!depthOnly) {
            gl.uniform1f(U.uId, ((i * 3 + qi) % 40 + 1) / 48);
            gl.uniform3fv(U.uColor, q.color);
            gl.uniform1f(U.uMetal, q.metal);
            gl.uniform1f(U.uRough, q.rough);
            gl.uniform1f(U.uAlpha, q.alpha);
            var t = q.tex >= 0 ? texes[q.tex] : null;
            gl.uniform1f(U.uHasTex, t ? 1 : 0);
            if (t) { gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(U.uTex, 0); }
          }
          gl.bindVertexArray(q.vao);
          if (q.indexed) gl.drawElements(gl.TRIANGLES, q.count, q.itype, 0);
          else gl.drawArrays(gl.TRIANGLES, 0, q.count);
        });
      });
      gl.bindVertexArray(null);
      if (!depthOnly) gl.depthMask(true);
    }

    function frame() {
      raf = 0;
      resize();
      if (!ready) return;

      if (SPIN) {
        spinState();
      } else {
        /* Damped, not snapped. The camera chases the scroll position instead of
           being pinned to it, which is the whole difference between "jumps on
           every wheel notch" and a continuous move. */
        var d = target - progress;
        if (Math.abs(d) > 0.00008) {
          progress += d * 0.085;
          kick();
        } else progress = target;

        sample(progress);
      }

      /* Framing, done properly. The previous version multiplied the bounding
         radius by hand-tuned constants and cropped the watch off both edges.
         This solves for the distance at which a sphere of a given radius fills
         the frame, then backs off by a margin -- so camZoom is now a readable
         "how much air around the subject" number rather than a magic constant.
         Fitting is done on the narrower of the two FOVs, or a wide viewport
         crops a tall subject like the strap. */
      var reach = bounds.r + spread * explode * 0.5;
      var aspect = size[0] / size[1];
      var vfov = FOV, hfov = 2 * Math.atan(Math.tan(FOV / 2) * aspect);
      var tightest = Math.tan(Math.min(vfov, hfov) / 2);

      function fit(radius, margin) { return radius / tightest * margin; }

      var wide = fit(reach, camZoom);
      var tgt = bounds.c.slice(), dist = wide;
      if (focus >= 0) {
        var p = parts[focus];
        var c = p.box.c.slice();
        c[2] += offsetFor(focus) * explode;
        var pull = smooth(clamp01(hold * 1.5));
        tgt = [lerp(bounds.c[0], c[0], pull), lerp(bounds.c[1], c[1], pull),
          lerp(bounds.c[2], c[2], pull)];
        // floor the radius: a spring bar is a millimetre across and framing it
        // exactly would put the camera inside the rest of the assembly
        var pr = Math.max(p.box.r, bounds.r * 0.16);
        dist = lerp(wide, fit(pr, camZoom), pull);
        dist = Math.max(dist, bounds.r * 0.20);
      }
      var yaw = camYaw;
      var pitch = Math.max(-1.2, Math.min(1.2, camPitch));
      var eye = [tgt[0] + dist * Math.cos(pitch) * Math.sin(yaw),
        tgt[1] + dist * Math.sin(pitch), tgt[2] + dist * Math.cos(pitch) * Math.cos(yaw)];

      // ---- shadow (cached against explode) ----
      if (shadowOK && (lightVP === null || Math.abs(explode - shadowAt) > 0.004)) {
        shadowAt = explode;
        var ext = reach * 0.9;
        var le = [bounds.c[0] + LIGHT[0] * reach * 2, bounds.c[1] + LIGHT[1] * reach * 2,
          bounds.c[2] + LIGHT[2] * reach * 2];
        lightVP = mul(ortho(ext, ext, 0.01, reach * 4.5), lookAt(le, bounds.c, [0, 1, 0]));
        gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFB);
        gl.viewport(0, 0, SHADOW, SHADOW);
        gl.clear(gl.DEPTH_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
        gl.useProgram(dprog);
        gl.uniformMatrix4fv(D.uLightVP, false, lightVP);
        gl.enable(gl.CULL_FACE); gl.cullFace(gl.FRONT);
        drawParts(D, true);
        gl.disable(gl.CULL_FACE);
      }

      // ---- scene into the multisampled float target ----
      gl.bindFramebuffer(gl.FRAMEBUFFER, msFB);
      gl.viewport(0, 0, size[0], size[1]);

      // Nothing is painted behind the model any more. The buffer is cleared to
      // fully transparent and the white backdrop goes on underneath in the
      // composite pass, AFTER tonemapping -- which is the only way white comes
      // out actually white. Run through the ACES curve it would need a linear
      // value near 8.0 to reach 1.0, and anything that bright detonates the
      // bloom threshold and haloes the whole screen.
      gl.clearColor(0, 0, 0, 0);
      gl.enable(gl.DEPTH_TEST);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.BLEND);
      // Colour blends normally; alpha accumulates as coverage, so a pixel two
      // translucent parts deep still reports how much of it is watch.
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA,
                           gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(prog);
      gl.uniformMatrix4fv(U.uProj, false,
        perspective(FOV, size[0] / size[1], bounds.r * 0.02, bounds.r * 120));
      var VIEW = lookAt(eye, tgt, [0, 1, 0]);
      var LINE = lineMode();
      gl.uniformMatrix4fv(U.uView, false, VIEW);
      gl.uniform1f(U.uLine, LINE ? 1 : 0);
      gl.uniformMatrix3fv(U.uVR, false, new Float32Array([VIEW[0], VIEW[1], VIEW[2],
        VIEW[4], VIEW[5], VIEW[6], VIEW[8], VIEW[9], VIEW[10]]));
      gl.uniform3fv(U.uEye, eye);
      gl.uniform3fv(U.uLightDir, LIGHT);
      gl.uniform1f(U.uShadowOn, shadowOK ? 1 : 0);
      gl.uniform1f(U.uTexel, 1 / SHADOW);
      if (shadowOK) {
        gl.uniformMatrix4fv(U.uLightVP, false, lightVP);
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, shadowTex);
        gl.uniform1i(U.uShadow, 1);
      }
      drawParts(U, false);

      // resolve MSAA into a sampleable texture
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, msFB);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, sceneFB);
      gl.blitFramebuffer(0, 0, size[0], size[1], 0, 0, size[0], size[1],
        gl.COLOR_BUFFER_BIT, gl.LINEAR);

      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
      if (LINE) {
        // ---- blueprint: edges only, no bloom ----
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, size[0], size[1]);
        gl.useProgram(lnProg);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sceneTex);
        gl.uniform1i(LN.uScene, 0);
        var lw = Math.max(1, Math.round((window.devicePixelRatio || 1) * 0.6));
        gl.uniform2f(LN.uPx, lw / size[0], lw / size[1]);
        gl.uniform3fv(LN.uPaper, BP_PAPER);
        gl.uniform3fv(LN.uInk, BP_INK);
        fsq();
      } else {
      // ---- bloom ----
      gl.viewport(0, 0, bW, bH);
      gl.bindFramebuffer(gl.FRAMEBUFFER, bloomFB[0]);
      gl.useProgram(brProg);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sceneTex);
      gl.uniform1i(BR.uSrc, 0); fsq();

      gl.useProgram(blProg);
      for (var pass = 0; pass < 2; pass++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, bloomFB[1]);
        gl.bindTexture(gl.TEXTURE_2D, bloomTex[0]);
        gl.uniform1i(BL.uSrc, 0); gl.uniform2f(BL.uDir, 1 / bW, 0); fsq();
        gl.bindFramebuffer(gl.FRAMEBUFFER, bloomFB[0]);
        gl.bindTexture(gl.TEXTURE_2D, bloomTex[1]);
        gl.uniform1i(BL.uSrc, 0); gl.uniform2f(BL.uDir, 0, 1 / bH); fsq();
      }

      // ---- composite ----
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, size[0], size[1]);
      gl.useProgram(cmProg);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sceneTex);
      gl.uniform1i(CM.uScene, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, bloomTex[0]);
      gl.uniform1i(CM.uBloom, 1);
      gl.uniform1f(CM.uTime, (performance.now() - t0) * 0.001);
      fsq();
      }

      if (label) {
        var on = focus >= 0 && hold > 0.15;
        label.classList.toggle('is-on', on);
        if (on && nameEl) {
          nameEl.textContent = parts[focus].name;
          if (noteEl) {
            noteEl.textContent = 'Part ' + (tourPos[focus] || (focus + 1))
              + ' of ' + (tourLen || parts.length);
          }
        }
      }
      if (bar) bar.style.transform = 'scaleX(' + progress.toFixed(4) + ')';
    }

    function kick() { if (!raf) raf = requestAnimationFrame(frame); }
    // blueprint mode switched: redraw in the other style straight away
    document.addEventListener('bp:change', function () { kick(); });

    function onScroll() {
      var r = track.getBoundingClientRect();
      var travel = r.height - window.innerHeight;
      target = travel > 0 ? clamp01(-r.top / travel) : 0;
      kick();
    }

    /* ------------------------------------------------------------ load */
    // The spin block reports download progress on its button, so the fetch is
    // read as a stream there. A compressed response can report fewer bytes
    // than it delivers, hence the cap below 100% until it is truly done.
    function fetchModel() {
      return fetch(SRC).then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        var total = +(r.headers.get('content-length') || 0);
        if (!SPIN || !r.body || !r.body.getReader || !total) return r.arrayBuffer();
        var reader = r.body.getReader(), got = 0, chunks = [];
        return (function pump() {
          return reader.read().then(function (res) {
            if (res.done) {
              var out = new Uint8Array(got), o = 0;
              chunks.forEach(function (c) { out.set(c, o); o += c.length; });
              return out.buffer;
            }
            chunks.push(res.value);
            got += res.value.length;
            spinProgress(Math.min(0.99, got / total));
            return pump();
          });
        })();
      });
    }

    function spinProgress(f) {
      var go = ui && ui.querySelector('.spin-go');
      if (go) go.textContent = 'Loading ' + Math.round(f * 100) + '%';
    }

    function load() {
      host.classList.add('is-loading');
      fetchModel().then(function (buf) {
        var g = parseGLB(buf);
        parts = build(g);
        if (!parts.length) throw new Error('no meshes in model');
        return loadTextures(g);
      }).then(function () {
        var lo = [1e30, 1e30, 1e30], hi = [-1e30, -1e30, -1e30];
        parts.forEach(function (p) {
          for (var i = 0; i < 3; i++) {
            lo[i] = Math.min(lo[i], p.box.lo[i]); hi[i] = Math.max(hi[i], p.box.hi[i]);
          }
        });
        bounds = { c: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2],
          r: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 || 1 };
        buildSpread();
        buildTimeline();
        ready = true;
        host.classList.remove('is-loading');
        host.classList.add('is-ready');
        host.dataset.parts = parts.length;
        host.dataset.stops = STOPS.length;
        window.addEventListener('resize', function () { size = [0, 0]; kick(); }, { passive: true });
        if (SPIN) {
          startSpin();
        } else {
          window.addEventListener('scroll', onScroll, { passive: true });
          onScroll();
          progress = target;
        }
        kick();
      }).catch(function (e) {
        failed = true;
        giveUp(e.message);
      });
    }

    /* ------------------------------------------------------------ spin input */
    function startSpin() {
      if (ui) { ui.classList.remove('is-loading'); ui.classList.add('is-live'); }
      host.setAttribute('tabindex', '0');
      lastInput = performance.now() - 2000;     // turntable starts almost at once

      var px = 0, py = 0, pt = 0;
      host.addEventListener('pointerdown', function (e) {
        if (e.button > 0) return;
        dragging = true; spinVel = 0;
        px = e.clientX; py = e.clientY; pt = lastInput = performance.now();
        autoK = 0;
        try { host.setPointerCapture(e.pointerId); } catch (_) {}
        host.classList.add('is-dragging');
        kick();
      });
      host.addEventListener('pointermove', function (e) {
        if (!dragging) return;
        var now = performance.now();
        var r = host.getBoundingClientRect();
        var k = 4.4 / Math.max(320, r.width);           // a full-width drag ≈ 250°
        var dx = e.clientX - px, dy = e.clientY - py;
        px = e.clientX; py = e.clientY;
        yawS -= dx * k;
        if (e.pointerType === 'mouse') {
          pitchS = Math.max(-0.35, Math.min(1.0, pitchS + dy * k));
        }
        var v = -dx * k / Math.max(0.008, (now - pt) / 1000);
        spinVel = spinVel * 0.6 + v * 0.4;               // smoothed for the flick
        pt = lastInput = now;
        kick();
      });
      function release(e) {
        if (!dragging) return;
        dragging = false;
        lastInput = performance.now();
        // a drag that ended still is a placement, not a flick
        if (lastInput - pt > 90) spinVel = 0;
        spinVel = Math.max(-9, Math.min(9, spinVel));
        try { host.releasePointerCapture(e.pointerId); } catch (_) {}
        host.classList.remove('is-dragging');
        kick();
      }
      host.addEventListener('pointerup', release);
      host.addEventListener('pointercancel', release);

      host.addEventListener('keydown', function (e) {
        var step = e.key === 'ArrowLeft' ? 0.26 : e.key === 'ArrowRight' ? -0.26 : 0;
        var tilt = e.key === 'ArrowUp' ? -0.12 : e.key === 'ArrowDown' ? 0.12 : 0;
        if (!step && !tilt) return;
        e.preventDefault();
        yawS += step; pitchS = Math.max(-0.35, Math.min(1.0, pitchS + tilt));
        lastInput = performance.now(); autoK = 0;
        kick();
      });

      var apart = ui && ui.querySelector('.spin-explode');
      if (apart) {
        apart.hidden = false;
        apart.addEventListener('click', function () {
          explodeTo = explodeTo ? 0 : 1;
          apart.textContent = explodeTo ? 'Put it back together' : 'Take it apart';
          apart.setAttribute('aria-pressed', explodeTo ? 'true' : 'false');
          kick();
        });
      }

      // only spend frames while it can be seen
      if ('IntersectionObserver' in window) {
        new IntersectionObserver(function (entries) {
          visible = entries[0].isIntersecting;
          if (visible) { spinT = 0; kick(); }
        }).observe(host);
      }
      document.addEventListener('visibilitychange', function () {
        if (!document.hidden) { spinT = 0; kick(); }
      });
    }

    if (SPIN) {
      load();
    } else {
      var io = new IntersectionObserver(function (entries) {
        if (!entries[0].isIntersecting || ready || failed) return;
        io.disconnect();
        load();
      }, { rootMargin: '800px 0px' });
      io.observe(host);
    }
  }

  boot(document.getElementById('exploded'));

  // Spin blocks wait for their button: no context, no download, until asked.
  [].forEach.call(document.querySelectorAll('[data-xv="spin"]'), function (host) {
    var wrap = host.closest('.spin') || host.parentElement;
    var go = wrap.querySelector('.spin-go');
    if (!go) return;
    if (!window.WebGL2RenderingContext) { wrap.classList.add('is-failed'); return; }
    go.addEventListener('click', function () {
      if (wrap.classList.contains('is-loading') || wrap.classList.contains('is-live')) return;
      go.disabled = true;
      go.textContent = 'Loading…';
      wrap.classList.add('is-loading');
      boot(host);
    });
  });
})();
