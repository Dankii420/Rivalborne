/* 24-arena-wilds.js — "The Shattered Reach": the big open map for the Spoils of War mode.
   API (same shape as the other arena modules, self-contained: own sky, fog, lights):
     G.Arenas.wilds.build(scene, renderer, opts) · update(dt, t, state, camera, focus) · setQuality(q) · menuOrbit(t, camera) · stats()
     extra: verify() → {n, maxPos, maxR} deviation of every obstacle visual from its collider (for tests).
   Everything is generated from G.MAPS.wilds (flat square ±2000, circular colliders: tree / rock / pillar).
   Sim (x, y) → three.js (x, height, z = y). Also renders the mode's dynamic things: the Ashstorm wall (S.storm),
   loot orbs (S.loot) and treasure chests (S.chests). */
(function () {
  'use strict';
  var G = window.G = window.G || {};
  G.Arenas = G.Arenas || {};
  var A = G.Arenas.wilds = {};
  var T3 = window.THREE, PI = Math.PI, TAU = PI * 2;
  var HALF = 2000, MACRO = 5000, TILE = 300, STORM_H = 900;
  var W = null;                       // everything built
  var ANISO = 8;
  var FOG = 0xb09a8c, FOG_OUT = 0x8f7f78, ZENITH = 0x343c58, SUNC = 0xffd2a0;
  var SUN_DIR = null;
  var TIERS = { common: ['#b9c0c8', 0], rare: ['#4aa3ff', 1], epic: ['#b667ff', 2], legendary: ['#ffad33', 3] };
  var BEAM_H = [110, 180, 270, 420], BEAM_W = [9, 11, 14, 19], BEAM_I = [0.55, 0.85, 1.15, 1.7];

  // ------------------------------------------------------------------ helpers
  function rng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) | 0; var t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function sstep(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function lin(hex) { var c = new T3.Color(hex); c.convertSRGBToLinear(); return c; }
  function canvas(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function mkTex(cv, srgb, repeat) {
    var t = new T3.CanvasTexture(cv);
    if (srgb) t.encoding = T3.sRGBEncoding;
    if (repeat) t.wrapS = t.wrapT = T3.RepeatWrapping;
    t.anisotropy = ANISO; return t;
  }
  // tileable 2D value noise on a 64-cell lattice
  function lattice(seed) {
    var R = rng(seed), L = new Float32Array(4096), i;
    for (i = 0; i < 4096; i++) L[i] = R();
    return function (x, y) {
      var xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
      fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
      var x0 = xi & 63, x1 = (xi + 1) & 63, y0 = (yi & 63) << 6, y1 = ((yi + 1) & 63) << 6;
      var a = L[y0 + x0], b = L[y0 + x1], c = L[y1 + x0], d = L[y1 + x1];
      return a + (b - a) * fx + (c - a + (a - b + d - c) * fx) * fy;
    };
  }
  function fbm(n, x, y) { return n(x, y) * 0.5 + n(x * 2.03 + 7.1, y * 2.03 + 3.7) * 0.25 + n(x * 4.1 + 1.3, y * 4.1 + 9.2) * 0.15 + n(x * 8.3, y * 8.3) * 0.1; }
  function wob(x, y, z, s) { return Math.sin(x * 1.7 + s) * Math.sin(y * 2.1 + s * 1.3) * Math.sin(z * 1.9 + s * 0.7) + 0.5 * Math.sin(x * 4.3 + s * 2.1) * Math.sin(y * 3.7 + s) * Math.sin(z * 4.9 + s * 1.7); }
  function hash3(x, y, z) { var s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return s - Math.floor(s); }

  var _m = null, _q = null, _p = null, _s = null, _ax = null, _c = null, _m2 = null, _m3 = null, _v = null;
  function setM(mesh, i, x, y, z, ry, sx, sy, sz) {
    _q.setFromAxisAngle(_ax, ry); _p.set(x, y, z); _s.set(sx, sy, sz);
    _m.compose(_p, _q, _s); mesh.setMatrixAt(i, _m);
  }
  function mat4(x, y, z, ry, rx, rz, sx, sy, sz) {
    var e = new T3.Euler(rx || 0, ry || 0, rz || 0, 'YXZ'), m = new T3.Matrix4();
    m.compose(new T3.Vector3(x, y, z), new T3.Quaternion().setFromEuler(e), new T3.Vector3(sx == null ? 1 : sx, sy == null ? (sx == null ? 1 : sx) : sy, sz == null ? (sx == null ? 1 : sx) : sz));
    return m;
  }
  /* merge parts [{g, m, c, c2}] into one non-indexed geometry with vertex colours (c bottom → c2 top of the part) */
  function merged(parts) {
    var P = [], N = [], U = [], C = [];
    parts.forEach(function (pt) {
      var g = pt.g.index ? pt.g.toNonIndexed() : pt.g.clone();
      if (pt.m) g.applyMatrix4(pt.m);
      if (pt.flat || !g.attributes.normal) g.computeVertexNormals();
      var p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv, c0 = lin(pt.c), c1 = pt.c2 != null ? lin(pt.c2) : c0, i, k;
      g.computeBoundingBox(); var y0 = g.boundingBox.min.y, y1 = g.boundingBox.max.y;
      for (i = 0; i < p.count; i++) {
        P.push(p.getX(i), p.getY(i), p.getZ(i)); N.push(n.getX(i), n.getY(i), n.getZ(i));
        if (u) U.push(u.getX(i), u.getY(i)); else U.push(0, 0);
        k = (p.getY(i) - y0) / ((y1 - y0) || 1);
        C.push(c0.r + (c1.r - c0.r) * k, c0.g + (c1.g - c0.g) * k, c0.b + (c1.b - c0.b) * k);
      }
      g.dispose();
    });
    var o = new T3.BufferGeometry();
    o.setAttribute('position', new T3.Float32BufferAttribute(P, 3));
    o.setAttribute('normal', new T3.Float32BufferAttribute(N, 3));
    o.setAttribute('uv', new T3.Float32BufferAttribute(U, 2));
    o.setAttribute('color', new T3.Float32BufferAttribute(C, 3));
    return o;
  }
  function displace(geo, amp, seed, freq) {          // radial displacement, consistent for coincident vertices
    var p = geo.attributes.position, i, x, y, z, k;
    for (i = 0; i < p.count; i++) {
      x = p.getX(i); y = p.getY(i); z = p.getZ(i);
      k = 1 + amp * wob(x * freq, y * freq, z * freq, seed);
      p.setXYZ(i, x * k, y * k, z * k);
    }
    geo.computeVertexNormals(); return geo;
  }
  function inst(geo, mat, n, cast, recv) {
    var m = new T3.InstancedMesh(geo, mat, n);
    m.frustumCulled = false; m.castShadow = !!cast; m.receiveShadow = !!recv; m.userData.cast = !!cast;
    return m;
  }
  function tris(geo) { return (geo.index ? geo.index.count : geo.attributes.position.count) / 3; }

  // ------------------------------------------------------------------ paths (shared by the ground texture and the dressing)
  function makePaths() {
    var R = rng(4411), paths = [], i, j, a, pts, r, n = 6;
    for (i = 0; i < n; i++) {
      a = i / n * TAU + 0.35 + (R() - 0.5) * 0.3; pts = [];
      for (j = 0; j <= 12; j++) { r = 215 + j * 148; a += (R() - 0.5) * 0.16; pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
      paths.push({ pts: pts, w: 44 });
    }
    pts = [];
    for (j = 0; j <= 40; j++) { a = j / 40 * TAU; r = 1080 + Math.sin(a * 3 + 1) * 130 + Math.sin(a * 5 + 2.2) * 60; pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
    paths.push({ pts: pts, w: 36 });
    return paths;
  }
  function pathDist(paths, x, y) {
    var best = 1e9, i, j, p, a, b, dx, dy, t, ex, ey, d;
    for (i = 0; i < paths.length; i++) {
      p = paths[i].pts;
      for (j = 0; j < p.length - 1; j++) {
        a = p[j]; b = p[j + 1]; dx = b[0] - a[0]; dy = b[1] - a[1];
        t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy), 0, 1);
        ex = a[0] + dx * t - x; ey = a[1] + dy * t - y; d = ex * ex + ey * ey;
        if (d < best) best = d;
      }
    }
    return Math.sqrt(best);
  }

  // ------------------------------------------------------------------ textures
  function texGrass() {
    var S = 512, cv = canvas(S, S), c = cv.getContext('2d'), R = rng(71), i, x, y, a, l, k, cols = ['#5b7a34', '#4c6b2c', '#6c8a3c', '#587231', '#7b9144', '#44612a', '#8a9650'];
    c.fillStyle = '#527030'; c.fillRect(0, 0, S, S);
    var n = lattice(5), img = c.getImageData(0, 0, S, S), d = img.data, v;
    for (y = 0; y < S; y++) for (x = 0; x < S; x++) { v = 0.82 + (n(x / 16, y / 16) * 0.65 + n(x / 4, y / 4) * 0.35) * 0.36; i = (y * S + x) * 4; d[i] *= v; d[i + 1] *= v; d[i + 2] *= v; }
    c.putImageData(img, 0, 0);
    c.lineCap = 'round';
    for (i = 0; i < 9000; i++) {
      x = R() * S; y = R() * S; a = -PI / 2 + (R() - 0.5) * 1.5; l = 4 + R() * 9;
      c.strokeStyle = cols[(R() * cols.length) | 0]; c.globalAlpha = 0.35 + R() * 0.45; c.lineWidth = 1 + R() * 1.2;
      var nk = (x < 14 || x > S - 14 || y < 14 || y > S - 14) ? 4 : 1;
      for (k = 0; k < nk; k++) {            // wrap around the edges so it tiles
        var ox = (k & 1) ? (x < S / 2 ? S : -S) : 0, oy = (k & 2) ? (y < S / 2 ? S : -S) : 0;
        c.beginPath(); c.moveTo(x + ox, y + oy); c.lineTo(x + ox + Math.cos(a) * l, y + oy + Math.sin(a) * l); c.stroke();
      }
    }
    c.globalAlpha = 1;
    return mkTex(cv, true, true);
  }
  function texDirt() {
    var S = 512, cv = canvas(S, S), c = cv.getContext('2d'), R = rng(13), i, x, y, r, k;
    c.fillStyle = '#7a6044'; c.fillRect(0, 0, S, S);
    var n = lattice(9), img = c.getImageData(0, 0, S, S), d = img.data, v;
    for (y = 0; y < S; y++) for (x = 0; x < S; x++) { v = 0.7 + (n(x / 8, y / 8) * 0.6 + n(x / 2, y / 2) * 0.4) * 0.6; i = (y * S + x) * 4; d[i] *= v; d[i + 1] *= v; d[i + 2] *= v; }
    c.putImageData(img, 0, 0);
    for (i = 0; i < 2600; i++) {
      x = R() * S; y = R() * S; r = R() < 0.9 ? 0.6 + R() * 1.6 : 2.5 + R() * 4;
      var g = 90 + R() * 90; c.fillStyle = 'rgba(' + (g + 18 | 0) + ',' + (g + 6 | 0) + ',' + (g - 10 | 0) + ',' + (0.35 + R() * 0.5) + ')';
      var nk = (x < 8 || x > S - 8 || y < 8 || y > S - 8) ? 4 : 1;
      for (k = 0; k < nk; k++) {
        var ox = (k & 1) ? (x < S / 2 ? S : -S) : 0, oy = (k & 2) ? (y < S / 2 ? S : -S) : 0;
        c.beginPath(); c.ellipse(x + ox, y + oy, r, r * (0.6 + R() * 0.4), R() * PI, 0, TAU); c.fill();
        if (r > 2.5) { c.fillStyle = 'rgba(30,20,12,0.35)'; c.beginPath(); c.ellipse(x + ox + 1, y + oy + r * 0.7, r, r * 0.35, 0, 0, TAU); c.fill(); c.fillStyle = 'rgba(' + (g + 18 | 0) + ',' + (g + 6 | 0) + ',' + (g - 10 | 0) + ',0.8)'; }
      }
    }
    return mkTex(cv, true, true);
  }
  function texNoise(seed, lo, hi, sc) {
    var S = 256, cv = canvas(S, S), c = cv.getContext('2d'), n = lattice(seed), img = c.getImageData(0, 0, S, S), d = img.data, x, y, i, v;
    for (y = 0; y < S; y++) for (x = 0; x < S; x++) { v = (lo + (hi - lo) * fbm(n, x / sc, y / sc)) * 255; i = (y * S + x) * 4; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
    c.putImageData(img, 0, 0); return mkTex(cv, true, true);
  }
  function texBark() {
    var S = 128, cv = canvas(S, S), c = cv.getContext('2d'), R = rng(3), i;
    c.fillStyle = '#b8b0a6'; c.fillRect(0, 0, S, S);
    for (i = 0; i < 260; i++) { var x = R() * S, y = R() * S, l = 10 + R() * 40; c.strokeStyle = R() < 0.6 ? 'rgba(40,30,22,0.55)' : 'rgba(255,240,220,0.3)'; c.lineWidth = 1 + R() * 2; c.beginPath(); c.moveTo(x, y); c.lineTo(x + (R() - 0.5) * 5, y + l); c.stroke(); c.beginPath(); c.moveTo(x, y - S); c.lineTo(x, y + l - S); c.stroke(); }
    return mkTex(cv, true, true);
  }
  /* macro map over the central MACRO×MACRO units: R = dirt (paths + bare patches), G = brightness variation, B = gravel */
  function texMacro(paths, obstacles) {
    var S = 768, k = S / MACRO, cv = canvas(S, S), c = cv.getContext('2d'), i, j, p;
    function px(v) { return (v + MACRO / 2) * k; }
    c.fillStyle = '#000'; c.fillRect(0, 0, S, S);
    c.globalCompositeOperation = 'lighter'; c.lineCap = 'round'; c.lineJoin = 'round';
    try { c.filter = 'blur(2px)'; } catch (e) { }
    c.strokeStyle = '#ff0000';
    for (i = 0; i < paths.length; i++) {
      p = paths[i].pts; c.lineWidth = paths[i].w * 2 * k; c.beginPath();
      for (j = 0; j < p.length; j++) { if (j) c.lineTo(px(p[j][0]), px(p[j][1])); else c.moveTo(px(p[j][0]), px(p[j][1])); }
      c.stroke();
    }
    c.fillStyle = '#0000ff';
    for (i = 0; i < obstacles.length; i++) {
      var o = obstacles[i]; if (o.kind === 'tree') continue;
      c.beginPath(); c.arc(px(o.x), px(o.y), (o.kind === 'rock' ? o.r * 1.55 : o.r * 2.7) * k, 0, TAU); c.fill();
    }
    c.beginPath(); c.arc(px(0), px(0), 262 * k, 0, TAU); c.fill();
    c.fillStyle = '#500000';
    for (i = 0; i < obstacles.length; i++) { if (obstacles[i].kind !== 'tree') continue; c.beginPath(); c.arc(px(obstacles[i].x), px(obstacles[i].y), obstacles[i].r * 2.6 * k, 0, TAU); c.fill(); }
    try { c.filter = 'none'; } catch (e) { }
    c.globalCompositeOperation = 'source-over';
    var img = c.getImageData(0, 0, S, S), d = img.data, n = lattice(21), n2 = lattice(33), x, y, q, v, e, bare;
    for (y = 0; y < S; y++) for (x = 0; x < S; x++) {
      q = (y * S + x) * 4;
      var nb = n2(x / 14, y / 14);
      v = (n(x / 52, y / 52) * 0.6 + n(x / 23 + 9, y / 23 + 4) * 0.4) * 0.62 + nb * 0.38;
      bare = sstep(0.62, 0.76, n2(x / 39 + 11, y / 39 + 5) * 0.7 + nb * 0.3) * 0.75;
      e = sstep(0.42, 0.5, Math.max(Math.abs(x - S / 2), Math.abs(y - S / 2)) / S);      // fade to neutral at the texture edge
      d[q] = Math.max(d[q], bare * 255) * (1 - e);
      d[q + 1] = (v + (0.5 - v) * e) * 255;
      d[q + 2] = Math.min(255, d[q + 2] * (0.35 + nb * 1.3)) * (1 - e);
      d[q + 3] = 255;
    }
    c.putImageData(img, 0, 0);
    var t = new T3.CanvasTexture(cv); t.flipY = false; t.anisotropy = ANISO; return t;
  }
  function texEmblem() {
    var S = 512, cv = canvas(S, S), c = cv.getContext('2d'), R = rng(808), k, i, n, a0, a1, r0, r1, g, cx = S / 2, U = 1.04;   // px per unit (radius 230 → 239 px)
    c.translate(cx, cx);
    for (k = 0; k < 7; k++) {
      r0 = k * 33 * U + (k ? 0 : 0); r1 = (k + 1) * 33 * U; n = k === 0 ? 1 : 5 + k * 5;
      for (i = 0; i < n; i++) {
        if (k >= 5 && R() < (k - 4) * 0.3) { R(); continue; }
        a0 = i / n * TAU + k * 0.37; a1 = (i + 1) / n * TAU + k * 0.37 - 1.6 / (r1 || 1);
        g = 118 + R() * 46; c.fillStyle = 'rgb(' + (g + 10 | 0) + ',' + (g + 4 | 0) + ',' + (g - 6 | 0) + ')';
        c.beginPath(); c.arc(0, 0, r1 - 1.6, a0, a1); c.arc(0, 0, r0 + (k ? 1.2 : 0), a1, a0, true); c.closePath(); c.fill();
      }
    }
    // inlaid motif: a shattered eight-ray sun inside two rings
    c.globalCompositeOperation = 'source-atop';
    c.strokeStyle = 'rgba(46,36,52,0.85)'; c.lineWidth = 7;
    c.beginPath(); c.arc(0, 0, 100 * U, 0.2, TAU - 0.35); c.stroke();
    c.beginPath(); c.arc(0, 0, 182 * U, 1.1, TAU + 0.6); c.stroke();
    for (i = 0; i < 8; i++) {
      a0 = i / 8 * TAU + 0.2; c.lineWidth = i % 2 ? 5 : 9;
      c.beginPath(); c.moveTo(Math.cos(a0) * 38 * U, Math.sin(a0) * 38 * U); c.lineTo(Math.cos(a0 + 0.05) * (i % 2 ? 150 : 178) * U, Math.sin(a0 + 0.05) * (i % 2 ? 150 : 178) * U); c.stroke();
      c.beginPath(); c.arc(Math.cos(a0 + PI / 8) * 140 * U, Math.sin(a0 + PI / 8) * 140 * U, 9, 0, TAU); c.stroke();
    }
    c.strokeStyle = 'rgba(214,160,74,0.75)'; c.lineWidth = 2;
    c.beginPath(); c.arc(0, 0, 100 * U, 0.2, TAU - 0.35); c.stroke();
    c.beginPath(); c.arc(0, 0, 30 * U, 0, TAU); c.stroke();
    for (i = 0; i < 8; i += 2) { a0 = i / 8 * TAU + 0.2; c.beginPath(); c.moveTo(Math.cos(a0) * 38 * U, Math.sin(a0) * 38 * U); c.lineTo(Math.cos(a0 + 0.05) * 178 * U, Math.sin(a0 + 0.05) * 178 * U); c.stroke(); }
    c.strokeStyle = 'rgba(20,16,14,0.7)'; c.lineWidth = 1.6;
    for (i = 0; i < 9; i++) {              // cracks
      var x = (R() - 0.5) * 380, y = (R() - 0.5) * 380, a = R() * TAU; c.beginPath(); c.moveTo(x, y);
      for (k = 0; k < 7; k++) { a += (R() - 0.5) * 1.2; x += Math.cos(a) * 22; y += Math.sin(a) * 22; c.lineTo(x, y); } c.stroke();
    }
    c.fillStyle = 'rgba(70,96,44,0.5)';      // moss blotches
    for (i = 0; i < 60; i++) { c.beginPath(); c.arc((R() - 0.5) * 460, (R() - 0.5) * 460, 4 + R() * 14, 0, TAU); c.fill(); }
    return mkTex(cv, true, false);
  }

  // ------------------------------------------------------------------ materials
  function matStone(noiseTex) {
    var m = new T3.MeshStandardMaterial({ color: 0xffffff, map: noiseTex, vertexColors: true, roughness: 0.94, metalness: 0, flatShading: true });
    var moss = lin(0x5d7236);
    m.onBeforeCompile = function (sh) {
      sh.uniforms.uMoss = { value: moss };
      sh.fragmentShader = 'uniform vec3 uMoss;\n' + sh.fragmentShader.replace('#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>\n float mossK = smoothstep(0.62, 0.9, inverseTransformDirection(normal, viewMatrix).y);\n diffuseColor.rgb = mix(diffuseColor.rgb, uMoss * (0.55 + diffuseColor.g), mossK * 0.6);');
    };
    return m;
  }
  function matFoliage(noiseTex) {
    var m = new T3.MeshStandardMaterial({ color: 0xffffff, map: noiseTex, vertexColors: true, roughness: 0.9, metalness: 0, flatShading: true, side: T3.DoubleSide });
    m.onBeforeCompile = function (sh) {          // screen-door fade close to the camera so a canopy never hides the player
      sh.fragmentShader = sh.fragmentShader.replace('#include <clipping_planes_fragment>',
        '#include <clipping_planes_fragment>\n { float cd = length(vViewPosition); float th = fract(dot(floor(gl_FragCoord.xy), vec2(0.7548777, 0.5698403)));\n if (cd < 400.0 && smoothstep(190.0, 400.0, cd) * 1.02 < th) discard; }');
    };
    return m;
  }
  function matGround(grass, dirt, macro) {
    var m = new T3.MeshStandardMaterial({ color: 0xffffff, map: grass, roughness: 0.96, metalness: 0 });
    var U = { uDirt: { value: dirt }, uMacro: { value: macro }, uStorm: { value: new T3.Vector4(0, 0, 0, 0) } };
    m.userData.U = U;
    m.onBeforeCompile = function (sh) {
      sh.uniforms.uDirt = U.uDirt; sh.uniforms.uMacro = U.uMacro; sh.uniforms.uStorm = U.uStorm;
      sh.vertexShader = 'varying vec2 vWp;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vWp = (modelMatrix * vec4(position, 1.0)).xz;');
      sh.fragmentShader = 'varying vec2 vWp;\nuniform sampler2D uDirt; uniform sampler2D uMacro; uniform vec4 uStorm;\n' + sh.fragmentShader.replace('#include <map_fragment>', [
        'vec2 duv = vWp / ' + TILE.toFixed(1) + ';',
        'vec3 mac = texture2D(uMacro, clamp(vWp / ' + MACRO.toFixed(1) + ' + 0.5, 0.002, 0.998)).rgb;',
        'vec3 gA = texture2D(map, duv).rgb;',
        'vec3 gB = texture2D(map, duv * 0.231 + vec2(0.37, 0.11)).rgb;',
        'vec3 gr = gA * (0.55 + gB.g * 1.35);',
        'vec3 dr = texture2D(uDirt, duv * 0.83 + vec2(0.2, 0.6)).rgb;',
        'float dm = smoothstep(0.34, 0.6, mac.r + (gA.g - 0.12) * 1.6 - 0.1);',
        'vec3 col = mix(gr, dr, dm);',
        'float gm = smoothstep(0.38, 0.68, mac.b + (dr.r - 0.16) * 1.2);',
        'col = mix(col, vec3(dot(dr, vec3(0.34))) * vec3(1.18, 1.2, 1.3) + 0.012, gm * 0.85);',
        'float mv = mac.g;',
        'col *= mix(0.6, 1.42, mv);',
        'col = mix(col, col * vec3(1.22, 1.02, 0.6), smoothstep(0.52, 0.8, mv) * (1.0 - dm) * 0.75);',
        'col = mix(col, col * vec3(0.72, 0.95, 0.9), smoothstep(0.48, 0.2, mv) * 0.6);',
        'if (uStorm.w > 0.5) { float sd = length(vWp - uStorm.xy) - uStorm.z; float so = smoothstep(-6.0, 70.0, sd);',
        '  col = mix(col, dot(col, vec3(0.34)) * vec3(0.6, 0.42, 0.62), so * 0.8); }',
        'diffuseColor.rgb *= col;'
      ].join('\n'));
    };
    return m;
  }
  var GLOW_V = [
    'varying vec2 vUv; varying vec3 vCol;',
    'void main(){ vUv = uv; vCol = vec3(1.0);',
    '#ifdef USE_INSTANCING_COLOR',
    ' vCol = instanceColor;',
    '#endif',
    ' vec4 p = vec4(position, 1.0);',
    '#ifdef USE_INSTANCING',
    ' p = instanceMatrix * p;',
    '#endif',
    ' gl_Position = projectionMatrix * modelViewMatrix * p; }'].join('\n');
  function matGlow(mode) {          // 0 = radial disc, 1 = vertical beam
    return new T3.ShaderMaterial({
      vertexShader: GLOW_V,
      fragmentShader: [
        'varying vec2 vUv; varying vec3 vCol;',
        'void main(){',
        mode === 0 ? ' float d = clamp(1.0 - length(vUv - 0.5) * 2.0, 0.0, 1.0); float a = d * d * 0.9 + pow(d, 6.0) * 0.8;'
          : ' float e = 1.0 - abs(vUv.x * 2.0 - 1.0); float a = (pow(e, 2.5) + pow(e, 9.0) * 1.5) * (pow(1.0 - vUv.y, 1.6) + 0.1 * (1.0 - vUv.y)) * smoothstep(0.0, 0.02, vUv.y);',
        ' gl_FragColor = vec4(vCol * a, 1.0);',
        ' #include <tonemapping_fragment>',
        ' #include <encodings_fragment>',
        '}'].join('\n'),
      blending: T3.AdditiveBlending, transparent: true, depthWrite: false, side: T3.DoubleSide, fog: false
    });
  }
  function matGem() {
    return new T3.ShaderMaterial({
      vertexShader: [
        'varying vec3 vV; varying vec3 vCol;',
        'void main(){ vCol = vec3(1.0);',
        '#ifdef USE_INSTANCING_COLOR',
        ' vCol = instanceColor;',
        '#endif',
        ' vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0); vV = mv.xyz; gl_Position = projectionMatrix * mv; }'].join('\n'),
      fragmentShader: [
        'varying vec3 vV; varying vec3 vCol;',
        'void main(){ vec3 n = normalize(cross(dFdx(vV), dFdy(vV))); vec3 v = normalize(-vV);',
        ' float f = 0.5 + 0.5 * n.y; float s = pow(max(dot(n, normalize(v + vec3(0.3, 0.8, 0.4))), 0.0), 14.0); float rim = pow(1.0 - max(dot(n, v), 0.0), 2.0);',
        ' vec3 c = vCol * (0.42 + f * 0.62 + rim * 0.5) + vec3(1.0) * s * 0.9;',
        ' gl_FragColor = vec4(c, 1.0);',
        ' #include <tonemapping_fragment>',
        ' #include <encodings_fragment>',
        '}'].join('\n'),
      extensions: { derivatives: true }
    });
  }
  var NOISE3 = [
    'float h31(vec3 p){ p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }',
    'float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);',
    ' return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),',
    '            mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }',
    'float fb3(vec3 p){ return n3(p) * 0.55 + n3(p * 2.1 + 5.3) * 0.28 + n3(p * 4.3 + 1.7) * 0.17; }'].join('\n');
  function matStorm() {
    return new T3.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uGain: { value: 1 }, uA: { value: lin(0xff6a14) }, uB: { value: lin(0x8a35d8) }, uAsh: { value: lin(0x3a2440) } },
      vertexShader: 'varying vec2 vUv; varying vec3 vW; void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: [
        'varying vec2 vUv; varying vec3 vW; uniform float uTime; uniform float uGain; uniform vec3 uA; uniform vec3 uB; uniform vec3 uAsh;',
        NOISE3,
        'void main(){ float h = vUv.y;',
        ' float n1 = fb3(vW * vec3(0.0042, 0.0030, 0.0042) + vec3(uTime * 0.03, -uTime * 0.22, uTime * 0.02));',
        ' float n2 = fb3(vW * vec3(0.011, 0.006, 0.011) + vec3(-uTime * 0.05, -uTime * 0.55, 0.0));',
        ' float streak = smoothstep(0.5, 0.82, n1 * 0.6 + n2 * 0.55);',
        ' float sp = n3(vW * vec3(0.16, 0.05, 0.16) + vec3(0.0, -uTime * 3.0, 0.0)); float sparks = smoothstep(0.9, 0.97, sp) * (1.0 - h * 0.7);',
        ' float top = 1.0 - smoothstep(0.45, 1.0, h + (n1 - 0.5) * 0.3);',
        ' float body = clamp(0.5 + 0.45 * n1 + 0.3 * exp(-h * 5.0), 0.0, 0.94) * top;',
        ' float baseGlow = exp(-h * 9.0);',
        ' vec3 hot = mix(uB, uA, clamp(baseGlow * 1.3 + streak * 0.9 + (1.0 - h) * 0.45 + (n2 - 0.5) * 0.6, 0.0, 1.0));',
        ' vec3 em = hot * (0.07 + streak * 1.25 + baseGlow * 1.7 + n2 * 0.08) + vec3(1.0, 0.62, 0.25) * sparks * 2.6;',
        ' em *= uGain; body *= mix(0.8, 1.0, uGain);      // seen from inside the ring the wall is dimmer, so it frames the fight instead of glaring',
        ' vec3 col = mix(uAsh, uB * 0.22, n2 * 0.8) * body + em * top * 0.8;',
        ' gl_FragColor = vec4(col, body);',
        ' #include <tonemapping_fragment>',
        ' #include <encodings_fragment>',
        '}'].join('\n'),
      side: T3.DoubleSide, transparent: true, depthWrite: false, fog: false,
      blending: T3.CustomBlending, blendSrc: T3.OneFactor, blendDst: T3.OneMinusSrcAlphaFactor, blendEquation: T3.AddEquation
    });
  }
  function matStormRing() {
    return new T3.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uR: { value: 100 }, uW: { value: 90 } },
      vertexShader: 'attribute float side; uniform float uR; uniform float uW; varying float vS; varying float vA; void main(){ vS = side; vA = atan(position.z, position.x); float r = max(uR + (side - 0.5) * uW, 0.0); vec4 w = modelMatrix * vec4(position.x * r, 0.0, position.z * r, 1.0); gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: [
        'varying float vS; varying float vA; uniform float uTime;',
        'void main(){ float f = 1.0 - abs(vS * 2.0 - 1.0); float pulse = 0.85 + 0.15 * sin(uTime * 3.0 + vA * 24.0);',
        ' vec3 c = vec3(1.0, 0.36, 0.06) * pow(f, 1.6) * 1.5 + vec3(1.0, 0.8, 0.45) * pow(f, 7.0) * 3.2 + vec3(0.55, 0.18, 0.9) * pow(f, 0.8) * 0.35;',
        ' gl_FragColor = vec4(c * pulse, 1.0);',
        ' #include <tonemapping_fragment>',
        ' #include <encodings_fragment>',
        '}'].join('\n'),
      blending: T3.AdditiveBlending, transparent: true, depthWrite: false, side: T3.DoubleSide, fog: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
    });
  }
  function matSky() {
    return new T3.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uFog: { value: new T3.Color(FOG_OUT) }, uHor: { value: lin(FOG) }, uZen: { value: lin(ZENITH) }, uSun: { value: SUN_DIR.clone() }, uSunC: { value: lin(0xffb46a) }, uCd: { value: lin(0x2b2d40) }, uCl: { value: lin(0xe2a67c) } },
      vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: [
        'varying vec3 vD; uniform float uTime; uniform vec3 uHor, uZen, uSun, uSunC, uCd, uCl, uFog;',
        'float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }',
        'float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1,0)), f.x), mix(h21(i + vec2(0,1)), h21(i + vec2(1,1)), f.x), f.y); }',
        'float fb(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * n2(p); p = p * 2.03 + 11.7; a *= 0.5; } return s; }',
        'void main(){ vec3 d = normalize(vD); float h = max(d.y, 0.0);',
        ' vec3 col = mix(uHor, uZen, pow(smoothstep(0.0, 0.75, h), 0.6));',
        ' float sd = max(dot(d, uSun), 0.0);',
        ' col += uSunC * (pow(sd, 6.0) * 0.55 + pow(sd, 60.0) * 1.6);',
        ' vec2 cu = d.xz / (h + 0.16) * 0.9 + vec2(uTime * 0.012, uTime * 0.005);',
        ' float c = fb(cu); float c2 = fb(cu * 2.3 + vec2(-uTime * 0.02, 3.1));',
        ' float dens = smoothstep(0.42, 0.72, c * 0.75 + c2 * 0.3);',
        ' float lit = smoothstep(0.75, 0.4, c) * (0.25 + 0.9 * pow(sd, 2.0));',
        ' vec3 cc = mix(uCd, uCl, clamp(lit, 0.0, 1.0));',
        ' col = mix(col, cc, dens * smoothstep(0.015, 0.2, h) * 0.92);',
        ' gl_FragColor = vec4(col, 1.0);',
        ' #include <tonemapping_fragment>',
        ' #include <encodings_fragment>',
        ' gl_FragColor.rgb = mix(uFog, gl_FragColor.rgb, smoothstep(-0.01, 0.14, d.y));',
        '}'].join('\n'),
      side: T3.BackSide, depthWrite: false, depthTest: false, fog: false
    });
  }

  // ------------------------------------------------------------------ geometry
  function geoTrunk() {
    var pts = [[1.0, 0], [0.8, 0.035], [0.66, 0.1], [0.58, 0.3], [0.46, 0.6], [0.28, 0.85], [0.04, 0.985]].map(function (p) { return new T3.Vector2(p[0], p[1]); });
    var g = new T3.LatheGeometry(pts, 9), p = g.attributes.position, i, a, y, k;
    for (i = 0; i < p.count; i++) {          // root lobes at the base
      y = p.getY(i); a = Math.atan2(p.getZ(i), p.getX(i)); k = 1 - Math.max(0, 0.1 - y) / 0.1 * (0.14 + 0.14 * Math.sin(a * 4.0));
      p.setX(i, p.getX(i) * k); p.setZ(i, p.getZ(i) * k);
    }
    return merged([{ g: g, c: 0x5a4332, c2: 0x8a7256, flat: true }]);
  }
  function geoTier(seed) {
    var g = new T3.ConeGeometry(1, 1, 13, 3, true), p = g.attributes.position, i, x, y, z, a, k, r;
    g.translate(0, 0.5, 0);
    for (i = 0; i < p.count; i++) {
      x = p.getX(i); y = p.getY(i); z = p.getZ(i); r = Math.sqrt(x * x + z * z); if (r < 1e-4) continue;
      a = Math.atan2(z, x); k = 1 + 0.2 * Math.sin(a * 5 + seed + y * 7) + 0.1 * Math.sin(a * 9 + seed * 2.3);
      if (y > 0.2) k *= 1 + 0.25 * Math.sin(y * 9 + a * 3);
      p.setXYZ(i, x * k, y - (y < 0.01 ? 0.1 + 0.1 * Math.sin(a * 5 + seed) : 0) + 0.05 * Math.sin(a * 4 + y * 5), z * k);
    }
    return merged([{ g: g, c: 0x60783f, c2: 0xdfe6a8, flat: true }]);
  }
  function geoRock() { var g = new T3.IcosahedronGeometry(1, 2); if (g.index) g = g.toNonIndexed(); displace(g, 0.13, 1.7, 1.25); return merged([{ g: g, c: 0x6d6862, c2: 0xb4aea4 }]); }
  function geoPebble() { var g = new T3.IcosahedronGeometry(1, 0); if (g.index) g = g.toNonIndexed(); displace(g, 0.18, 4.1, 1.1); return merged([{ g: g, c: 0x7b756d, c2: 0xb8b2a6 }]); }
  function geoBlock() {
    var g = new T3.BoxGeometry(1, 1, 1, 2, 3, 2).toNonIndexed(), p = g.attributes.position, i, x, y, z;
    for (i = 0; i < p.count; i++) {
      x = p.getX(i); y = p.getY(i); z = p.getZ(i);
      p.setXYZ(i, x + (hash3(x, y, z) - 0.5) * 0.16, y + 0.5 + (y > 0.4 ? (hash3(z, x, y) - 0.7) * 0.3 : (hash3(z, x, y) - 0.5) * 0.08), z + (hash3(y, z, x) - 0.5) * 0.16);
    }
    return merged([{ g: g, c: 0x5c5650, c2: 0xa69e92, flat: true }]);
  }
  function geoPillar() {            // authored at r = 40, h = 250 (instance Y scale shortens the broken ones)
    var R = rng(55), parts = [], i, a, sh = new T3.CylinderGeometry(25, 28.5, 204, 14, 6).toNonIndexed(), p = sh.attributes.position, y;
    for (i = 0; i < p.count; i++) { y = p.getY(i); if (y > 101) p.setY(i, y - hash3(p.getX(i), 0, p.getZ(i)) * 46); }
    parts.push({ g: new T3.CylinderGeometry(40, 40, 16, 8), m: mat4(0, 8, 0, PI / 8), c: 0x7d766c, c2: 0xa39b8e });
    parts.push({ g: new T3.CylinderGeometry(33, 36, 12, 8), m: mat4(0, 22, 0, 0), c: 0x8a8378, c2: 0xaaa295 });
    parts.push({ g: new T3.CylinderGeometry(30.5, 31.5, 8, 14), m: mat4(0, 32, 0), c: 0x9a9386 });
    parts.push({ g: sh, m: mat4(0, 138, 0), c: 0x8d867a, c2: 0xc2baa9, flat: true });
    parts.push({ g: new T3.CylinderGeometry(28.6, 29, 5, 14), m: mat4(0, 104, 0), c: 0x756f65 });
    parts.push({ g: new T3.CylinderGeometry(27.4, 27.8, 5, 14), m: mat4(0, 170, 0), c: 0x756f65 });
    for (i = 0; i < 5; i++) {
      a = R() * TAU; var d = 34 + R() * 12, s = 7 + R() * 7;
      parts.push({ g: new T3.BoxGeometry(s * 1.5, s, s * 1.1), m: mat4(Math.cos(a) * d, s * 0.42 + 14 * (d < 38 ? 1 : 0), Math.sin(a) * d, R() * 3, (R() - 0.5) * 0.5, (R() - 0.5) * 0.5), c: 0x7a7368, c2: 0xa9a194 });
    }
    return merged(parts);
  }
  function geoTuft() {
    var P = [], N = [], C = [], U = [], R = rng(8), i, a, d, w, h, lx, c0 = lin(0x4f6c2e), c1 = lin(0xa9c064), n = 7;
    for (i = 0; i < n; i++) {
      a = i / n * TAU + R(); d = 1.5 + R() * 6; w = 0.9 + R() * 0.8; h = 6 + R() * 8; lx = (R() - 0.2) * 6;
      var bx = Math.cos(a) * d, bz = Math.sin(a) * d, tx = -Math.sin(a) * w, tz = Math.cos(a) * w;
      P.push(bx - tx, 0, bz - tz, bx + tx, 0, bz + tz, bx + Math.cos(a) * lx, h, bz + Math.sin(a) * lx);
      N.push(0, 1, 0, 0, 1, 0, 0, 1, 0); U.push(0, 0, 1, 0, 0.5, 1);
      C.push(c0.r, c0.g, c0.b, c0.r, c0.g, c0.b, c1.r, c1.g, c1.b);
    }
    var g = new T3.BufferGeometry();
    g.setAttribute('position', new T3.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new T3.Float32BufferAttribute(N, 3));
    g.setAttribute('uv', new T3.Float32BufferAttribute(U, 2)); g.setAttribute('color', new T3.Float32BufferAttribute(C, 3));
    return g;
  }
  function geoFlower() {
    var parts = [], i;
    parts.push({ g: new T3.PlaneGeometry(0.9, 9), m: mat4(0, 4.5, 0), c: 0x3c5a26 });
    for (i = 0; i < 5; i++) parts.push({ g: new T3.CircleGeometry(2.3, 3), m: mat4(Math.cos(i * TAU / 5) * 2.2, 9.4, Math.sin(i * TAU / 5) * 2.2, -i * TAU / 5, -PI / 2 + 0.35), c: 0xffffff });
    parts.push({ g: new T3.CircleGeometry(1.2, 4), m: mat4(0, 10.0, 0, 0, -PI / 2), c: 0x8a6a10 });
    var g = merged(parts), n = g.attributes.normal, k;
    for (k = 0; k < n.count; k++) n.setXYZ(k, 0, 1, 0);
    return g;
  }
  function geoBones() {
    var parts = [], i, bone = 0xd9d2bd, dark = 0x9c937c;
    parts.push({ g: new T3.CylinderGeometry(1.3, 1.3, 30, 5), m: mat4(0, 2.2, 0, 0, 0, PI / 2), c: bone });
    for (i = 0; i < 5; i++) parts.push({ g: new T3.TorusGeometry(7.5 - Math.abs(i - 2) * 0.9, 0.9, 4, 7, PI), m: mat4(-10 + i * 5, 1.2, 0, PI / 2, 0, (i - 2) * 0.08), c: dark, c2: bone });
    parts.push({ g: new T3.SphereGeometry(4.6, 7, 5), m: mat4(21, 4.2, 1, 0, 0, 0, 1.25, 1, 1), c: dark, c2: bone });
    parts.push({ g: new T3.BoxGeometry(4, 2.4, 3.6), m: mat4(26, 2.4, 1, 0, 0, 0.2), c: bone });
    parts.push({ g: new T3.CylinderGeometry(1.1, 1.4, 20, 5), m: mat4(-6, 1.4, 13, 0.5, 0, PI / 2), c: bone });
    parts.push({ g: new T3.CylinderGeometry(1.1, 1.4, 17, 5), m: mat4(8, 1.4, -14, -0.8, 0, PI / 2), c: bone });
    return merged(parts);
  }
  function geoFarTree() {
    return merged([
      { g: new T3.CylinderGeometry(0.03, 0.05, 0.5, 5, 1, true), m: mat4(0, 0.25, 0), c: 0x3d3026 },
      { g: new T3.ConeGeometry(0.26, 0.5, 7, 1, true), m: mat4(0, 0.55, 0), c: 0x2f4426, c2: 0x587340 },
      { g: new T3.ConeGeometry(0.2, 0.42, 7, 1, true), m: mat4(0, 0.76, 0), c: 0x35502a, c2: 0x668248 },
      { g: new T3.ConeGeometry(0.13, 0.32, 6, 1, true), m: mat4(0, 0.93, 0), c: 0x3c5a2e, c2: 0x7d9654 }
    ]);
  }
  /* chest: ~46 wide (x), 28 deep (z), 31 tall, front = +Z. Returns {body, lid}; the lid's origin is its hinge. */
  function geoChest(gilded) {
    var wood = gilded ? 0xb07a16 : 0x6b4526, wood2 = gilded ? 0xf2c14a : 0x9a6a3c, metal = gilded ? 0xfff0b0 : 0x3d3b3f, metal2 = gilded ? 0xfff6d0 : 0x77747a, lock = gilded ? 0xb9e6ff : 0xc9a03c;
    var body = [], lid = [], i, x;
    body.push({ g: new T3.BoxGeometry(44, 18, 26), m: mat4(0, 9, 0), c: wood, c2: wood2 });
    body.push({ g: new T3.BoxGeometry(46, 2.2, 28), m: mat4(0, 1.1, 0), c: metal, c2: metal2 });
    body.push({ g: new T3.BoxGeometry(46, 2, 28), m: mat4(0, 17.2, 0), c: metal, c2: metal2 });
    for (i = -1; i <= 1; i++) body.push({ g: new T3.BoxGeometry(3.4, 18.4, 27.4), m: mat4(i * 17, 9.2, 0), c: metal, c2: metal2 });
    body.push({ g: new T3.BoxGeometry(41, 1, 23), m: mat4(0, 17.6, 0), c: gilded ? 0xffd45a : 0x1c130c });        // inside (visible when open)
    function arch(r, len, col, col2, px) { var g = new T3.CylinderGeometry(r, r, len, 10, 1, false, 0, PI); return { g: g, m: mat4(px, 0, 13, PI, 0, PI / 2), c: col, c2: col2 }; }
    lid.push(arch(13, 44, wood, wood2, 0));
    for (i = -1; i <= 1; i++) lid.push(arch(13.8, 3.4, metal, metal2, i * 17));
    lid.push(arch(13.5, 1.4, metal, metal2, -22.3)); lid.push(arch(13.5, 1.4, metal, metal2, 22.3));
    lid.push({ g: new T3.BoxGeometry(46, 1.6, 28), m: mat4(0, 0.6, 13), c: metal, c2: metal2 });
    lid.push({ g: new T3.BoxGeometry(6.5, 8, 2.4), m: mat4(0, -1.5, 27.4), c: lock });
    lid.push({ g: new T3.BoxGeometry(2, 2.6, 2.8), m: mat4(0, -2.2, 27.6), c: 0x16110c });
    x = merged(lid);
    return { body: merged(body), lid: x };
  }

  // ------------------------------------------------------------------ build
  A.build = function (scene, renderer, opts) {
    var MAP = G.MAPS && G.MAPS.wilds;
    if (!T3 || !MAP || !scene) return;
    opts = opts || {};
    try { ANISO = Math.min(8, renderer.capabilities.getMaxAnisotropy()); } catch (e) { ANISO = 4; }
    _m = new T3.Matrix4(); _m2 = new T3.Matrix4(); _m3 = new T3.Matrix4(); _q = new T3.Quaternion(); _p = new T3.Vector3(); _s = new T3.Vector3(); _ax = new T3.Vector3(0, 1, 0); _c = new T3.Color(); _v = new T3.Vector3();
    SUN_DIR = new T3.Vector3(-0.56, 0.6, -0.46).normalize();
    W = { scene: scene, renderer: renderer, q: 2, obs: MAP.obstacles || [], counts: {}, tri: {} };
    var obs = W.obs, R = rng(20261), i, j, o, a, d, x, z, s, n, T0 = performance.now();
    W.prof = {}; function mark(k) { W.prof[k] = Math.round(performance.now() - T0); }
    var root = W.root = new T3.Group(); root.name = 'wilds'; scene.add(root);

    // ---- sky, fog, light
    scene.background = lin(FOG_OUT); scene.fog = new T3.Fog(new T3.Color(FOG_OUT), 1100, 4100);      // three applies fog after tone mapping + encoding, so this is the on-screen colour
    W.sky = new T3.Mesh(new T3.SphereGeometry(11000, 32, 16), matSky()); W.sky.renderOrder = -10; W.sky.frustumCulled = false; root.add(W.sky);
    W.hemi = new T3.HemisphereLight(lin(0xb4c0e0), lin(0x6f5c48), 0.95); root.add(W.hemi);
    var sun = W.sun = new T3.DirectionalLight(lin(SUNC), 2.5);
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 2.0;
    sun.shadow.camera.near = 200; sun.shadow.camera.far = 4200; W.shHalf = 0;
    root.add(sun); root.add(sun.target);
    W.sRight = new T3.Vector3().crossVectors(new T3.Vector3(0, 1, 0), SUN_DIR).normalize(); W.sUp = new T3.Vector3().crossVectors(SUN_DIR, W.sRight).normalize();
    W.fill = new T3.DirectionalLight(lin(0x8f9fd0), 0.35); W.fill.position.set(0.6, 0.5, 0.6); root.add(W.fill);

    // ---- textures + shared materials
    var paths = W.paths = makePaths();
    var tNoise = texNoise(17, 0.62, 1.0, 9), tGrass = texGrass(), tDirt = texDirt(), tMacro = texMacro(paths, obs);
    var mStone = W.mStone = matStone(tNoise), mFol = matFoliage(texNoise(29, 0.7, 1.0, 6));
    var mBark = new T3.MeshStandardMaterial({ map: texBark(), vertexColors: true, roughness: 0.95 });

    mark('tex');
    // ---- ground
    var gm = W.mGround = matGround(tGrass, tDirt, tMacro);
    var ground = new T3.Mesh(new T3.PlaneGeometry(13000, 13000, 1, 1).rotateX(-PI / 2), gm); ground.receiveShadow = true; root.add(ground);
    var em = new T3.Mesh(new T3.CircleGeometry(240, 48).rotateX(-PI / 2), new T3.MeshStandardMaterial({ map: texEmblem(), transparent: true, depthWrite: false, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    em.position.y = 0.4; em.receiveShadow = true; em.renderOrder = 1; root.add(em);

    mark('ground');
    // ---- obstacles
    var trees = [], rocks = [], pillars = [];
    for (i = 0; i < obs.length; i++) { o = obs[i]; (o.kind === 'tree' ? trees : o.kind === 'pillar' ? pillars : rocks).push(o); }
    W.trees = trees; W.rocks = rocks; W.pillars = pillars;
    var gTrunk = geoTrunk(), gTier = geoTier(1.3);
    var mTrunk = W.iTrunk = inst(gTrunk, mBark, Math.max(1, trees.length), true, true);
    var mTier = W.iTier = inst(gTier, mFol, Math.max(1, trees.length * 3), true, true);
    var FOLS = [0x4f7a3a, 0x5c8a3c, 0x44703a, 0x6f8f3a, 0xa8782c, 0x8f5a2a, 0x58804a];
    for (i = 0; i < trees.length; i++) {
      o = trees[i]; var v = o.v == null ? 0.5 : o.v, rot = o.rot || 0, h = o.h || 300;
      setM(mTrunk, i, o.x, 0, o.y, rot, o.r, h * 0.9, o.r);
      var y0 = Math.max(148, h * 0.44), rem = h - y0, cr = 80 + v * 26;
      var fc = lin(FOLS[(hash3(o.x, o.y, 1) * FOLS.length) | 0]); if (hash3(o.x, o.y, 1) > 0.57 && hash3(o.x, o.y, 2) < 0.55) fc = lin(FOLS[0]);
      for (j = 0; j < 3; j++) {
        var by = y0 + rem * [0, 0.3, 0.58][j], th = rem * [0.56, 0.5, 0.44][j], tr = cr * [1, 0.76, 0.5][j];
        setM(mTier, i * 3 + j, o.x, by, o.y, rot + j * 1.9, tr, th, tr);
        _c.copy(fc).multiplyScalar(0.82 + j * 0.14 + (hash3(o.x, j, o.y) - 0.5) * 0.12); mTier.setColorAt(i * 3 + j, _c);
      }
      _c.setRGB(0.85 + v * 0.3, 0.85 + v * 0.25, 0.85 + v * 0.2); mTrunk.setColorAt(i, _c);
    }
    mTrunk.count = trees.length; mTier.count = trees.length * 3; root.add(mTrunk, mTier);

    // rocks (3 lumps each) + the cliff boulders behind the rampart share one InstancedMesh
    var gRock = geoRock(), nCliff = 150, mRock = W.iRock = inst(gRock, mStone, Math.max(1, rocks.length * 3), true, true), mCliff = W.iCliff = inst(gRock, mStone, nCliff, false, true);
    n = 0;
    for (i = 0; i < rocks.length; i++) {
      o = rocks[i]; var rv = o.v == null ? 0.5 : o.v, rr = o.rot || 0, rh = o.h || o.r * 1.4;
      setM(mRock, n, o.x, rh * 0.12, o.y, rr, o.r * 0.95, rh * 0.86, o.r * (0.84 + rv * 0.11));
      _c.setRGB(0.82 + rv * 0.3, 0.8 + rv * 0.3, 0.8 + rv * 0.28); mRock.setColorAt(n, _c); n++;
      for (j = 0; j < 2; j++) {
        a = rr + 1.3 + j * 2.6 + rv; var sr = o.r * (0.4 + hash3(o.x, o.y, j) * 0.14), sd = o.r * 0.56;
        setM(mRock, n, o.x + Math.cos(a) * sd, sr * 0.25, o.y + Math.sin(a) * sd, a * 3, sr, sr * (0.9 + hash3(o.y, o.x, j) * 0.7), sr * 0.9);
        _c.setRGB(0.74 + rv * 0.3, 0.73 + rv * 0.3, 0.74 + rv * 0.26); mRock.setColorAt(n, _c); n++;
      }
    }
    W.rockN = n; mRock.count = n; n = 0;
    for (i = 0; i < nCliff; i++) {
      var side = i % 4, t = (Math.floor(i / 4) + R()) / (nCliff / 4) * 2 - 1; d = HALF + 230 + R() * 240; s = 110 + R() * 130;
      x = side === 0 ? t * (HALF + 300) : side === 1 ? d : side === 2 ? t * (HALF + 300) : -d; z = side === 0 ? -d : side === 1 ? t * (HALF + 300) : side === 2 ? d : t * (HALF + 300);
      setM(mCliff, n, x, s * 0.2, z, R() * TAU, s, s * (1.3 + R() * 1.6), s * (0.8 + R() * 0.4));
      _c.setRGB(0.6 + R() * 0.2, 0.58 + R() * 0.2, 0.6 + R() * 0.2); mCliff.setColorAt(n, _c); n++;
    }
    root.add(mRock, mCliff);

    var gPil = geoPillar(), mPil = W.iPil = inst(gPil, mStone, Math.max(1, pillars.length), true, true);
    for (i = 0; i < pillars.length; i++) {
      o = pillars[i]; var pv = o.v == null ? 0.5 : o.v;
      setM(mPil, i, o.x, 0, o.y, o.rot || 0, o.r / 40, (o.h || 250) / 250 * (0.6 + 0.4 * pv), o.r / 40);
      _c.setRGB(0.9 + pv * 0.2, 0.9 + pv * 0.18, 0.88 + pv * 0.16); mPil.setColorAt(i, _c);
    }
    mPil.count = pillars.length; root.add(mPil);

    // ---- rampart at ±2000 (broken wall of big blocks, two courses)
    var gBlock = geoBlock(), blocks = [], per = 44;
    for (var sd4 = 0; sd4 < 4; sd4++) for (i = 0; i < per; i++) {
      var u = (i + 0.5) / per * 2 - 1, bw = (HALF * 2 + 160) / per * (0.96 + R() * 0.14), bh = 95 + R() * 120 + 70 * Math.max(0, Math.sin(i * 0.9 + sd4 * 2)), bd = 78 + R() * 36, off = HALF + 8 + bd / 2 + R() * 14;
      if (R() < 0.1) bh *= 0.35;
      blocks.push([sd4, u * (HALF + 80), off, bw, bh, bd, 0, (R() - 0.5) * 0.07]);
      if (R() < 0.55) blocks.push([sd4, u * (HALF + 80) + (R() - 0.5) * 30, off + 6 + R() * 10, bw * (0.55 + R() * 0.3), 50 + R() * 70, bd * 0.8, bh * 0.93, (R() - 0.5) * 0.22]);
      if (R() < 0.3) blocks.push([sd4, u * (HALF + 80) + (R() - 0.5) * 60, off + bd * 0.9 + R() * 60, 50 + R() * 50, 30 + R() * 40, 50 + R() * 40, 0, R() * 3]);
    }
    var mBlock = W.iBlock = inst(gBlock, mStone, blocks.length, true, true);
    for (i = 0; i < blocks.length; i++) {
      var b = blocks[i]; x = b[0] === 0 ? b[1] : b[0] === 1 ? b[2] : b[0] === 2 ? -b[1] : -b[2]; z = b[0] === 0 ? -b[2] : b[0] === 1 ? b[1] : b[0] === 2 ? b[2] : -b[1];
      setM(mBlock, i, x, b[6] - 4, z, (b[0] % 2 ? PI / 2 : 0) + b[7], b[3], b[4], b[5]);
      s = 0.78 + R() * 0.34; _c.setRGB(s, s * 0.98, s * 0.95); mBlock.setColorAt(i, _c);
    }
    root.add(mBlock);

    mark('obst');
    // ---- far tree line + mountain silhouettes
    var nFar = W.farN = 620, gFar = geoFarTree(), mFar = W.iFar = inst(gFar, new T3.MeshLambertMaterial({ vertexColors: true, side: T3.DoubleSide }), nFar, false, false);
    for (i = 0; i < nFar; i++) {
      var sf = i % 4, tf = R() * 2 - 1; d = HALF + 330 + Math.pow(R(), 1.4) * 1700; s = 300 + R() * 260;
      x = sf === 0 ? tf * (d + 100) : sf === 1 ? d : sf === 2 ? tf * (d + 100) : -d; z = sf === 0 ? -d : sf === 1 ? tf * (d + 100) : sf === 2 ? d : tf * (d + 100);
      setM(mFar, i, x, -6, z, R() * TAU, s * (0.9 + R() * 0.5), s, s * (0.9 + R() * 0.5));
      s = 0.75 + R() * 0.4; _c.setRGB(s, s, s * 0.95); mFar.setColorAt(i, _c);
    }
    root.add(mFar);
    var mp = [], fogC = lin(FOG_OUT), pkA = lin(0x56506a), pkB = lin(0x655c70);      // pre-linearised: the material is not tone mapped
    for (i = 0; i < 34; i++) {
      a = i / 34 * TAU + R() * 0.12; d = 5200 + R() * 1700; var mh = 900 + R() * 1500, mw = 900 + R() * 900, cg = new T3.ConeGeometry(1, 1, 7, 3).toNonIndexed();
      displace(cg, 0.22, i * 3.1, 2.2);
      mp.push({ g: cg, m: mat4(Math.cos(a) * d, mh * 0.5 - 60, Math.sin(a) * d, R() * TAU, 0, 0, mw, mh, mw), c: fogC, c2: i % 3 ? pkA : pkB });
    }
    W.mount = new T3.Mesh(merged(mp), new T3.MeshBasicMaterial({ vertexColors: true, fog: false, toneMapped: false })); W.mount.frustumCulled = false; root.add(W.mount);

    mark('far');
    // ---- dressing (never taller than ~22 units, nothing solid)
    function clear(px, pz, pad) {
      if (px * px + pz * pz < 250 * 250) return false;
      for (var k = 0; k < obs.length; k++) { var ob = obs[k], dx = ob.x - px, dz = ob.y - pz, rr2 = ob.r + pad; if (dx * dx + dz * dz < rr2 * rr2) return false; }
      return true;
    }
    var nl = lattice(77);
    var mTuftMat = new T3.MeshLambertMaterial({ vertexColors: true, side: T3.DoubleSide });
    function upN(sh) { sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);'); }
    W.uTime = { value: 0 };
    mTuftMat.onBeforeCompile = function (sh) {
      sh.uniforms.uTime = W.uTime; upN(sh);
      sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef USE_INSTANCING\n float ph = instanceMatrix[3][0] * 0.021 + instanceMatrix[3][2] * 0.017; transformed.x += (sin(uTime * 1.9 + ph) + 0.5 * sin(uTime * 3.7 + ph * 1.7)) * position.y * 0.13;\n#endif');
    };
    var NT = W.tuftMax = 11000, mTuft = W.iTuft = inst(geoTuft(), mTuftMat, NT, false, true), tries = 0;
    n = 0;
    while (n < NT && tries++ < NT * 6) {
      x = (R() * 2 - 1) * (HALF + 150); z = (R() * 2 - 1) * (HALF + 150);
      var dens = fbm(nl, x / 260 + 20, z / 260 + 20);
      if (R() > sstep(0.3, 0.6, dens) + 0.12) continue;
      if (Math.abs(x) < HALF && Math.abs(z) < HALF && (!clear(x, z, 6) || pathDist(paths, x, z) < 40)) continue;
      s = 0.7 + R() * 0.6; setM(mTuft, n, x, 0, z, R() * TAU, s, s * (0.8 + R() * 0.45), s);
      var dry = R() < 0.25 ? 1 : 0; _c.setRGB(0.8 + R() * 0.35 + dry * 0.45, 0.85 + R() * 0.3 + dry * 0.1, 0.7 + R() * 0.3 - dry * 0.25); mTuft.setColorAt(n, _c); n++;
    }
    W.tuftN = n; mTuft.count = n; root.add(mTuft);

    var NS = 800, mPeb = W.iPeb = inst(geoPebble(), mStone, NS, false, true);
    for (i = 0; i < NS; i++) {
      do { x = (R() * 2 - 1) * (HALF + 100); z = (R() * 2 - 1) * (HALF + 100); } while (!clear(x, z, -10) && Math.abs(x) < HALF && Math.abs(z) < HALF && false);
      if (i < 260 && obs.length) { o = obs[(R() * obs.length) | 0]; a = R() * TAU; d = o.r + 8 + R() * 60; x = o.x + Math.cos(a) * d; z = o.y + Math.sin(a) * d; }
      s = 3.5 + R() * R() * 9; setM(mPeb, i, x, s * 0.2, z, R() * TAU, s * (1 + R() * 0.5), s * 0.62, s);
      s = 0.75 + R() * 0.35; _c.setRGB(s, s, s); mPeb.setColorAt(i, _c);
    }
    root.add(mPeb);

    var NF = W.flowMax = 1400, mFlowMat = new T3.MeshLambertMaterial({ vertexColors: true, side: T3.DoubleSide }), mFlow = W.iFlow = inst(geoFlower(), mFlowMat, NF, false, false);
    mFlowMat.onBeforeCompile = upN;
    var FC = [0xfff1c4, 0xffd24a, 0xc98bff, 0xff7a5c, 0x9fd0ff, 0xffffff]; n = 0; tries = 0;
    while (n < NF && tries++ < 4000) {
      var cx = (R() * 2 - 1) * (HALF - 40), cz = (R() * 2 - 1) * (HALF - 40), fcol = lin(FC[(R() * FC.length) | 0]), cn = 5 + (R() * 9 | 0);
      if (pathDist(paths, cx, cz) < 60) continue;
      for (j = 0; j < cn && n < NF; j++) {
        a = R() * TAU; d = R() * 46; x = cx + Math.cos(a) * d; z = cz + Math.sin(a) * d; if (!clear(x, z, 8)) continue;
        s = 0.8 + R() * 0.7; setM(mFlow, n, x, 0, z, R() * TAU, s, s, s); mFlow.setColorAt(n, fcol); n++;
      }
    }
    W.flowN = n; mFlow.count = n; root.add(mFlow);

    var NB = 46, mBone = W.iBone = inst(geoBones(), new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), NB, false, true); n = 0; tries = 0;
    while (n < NB && tries++ < 2000) { x = (R() * 2 - 1) * (HALF - 60); z = (R() * 2 - 1) * (HALF - 60); if (!clear(x, z, 40)) continue; s = 0.8 + R() * 0.5; setM(mBone, n, x, 0, z, R() * TAU, s, s, s); n++; }
    mBone.count = n; root.add(mBone);

    mark('dress');
    // ---- the Ashstorm wall
    var sg = new T3.CylinderGeometry(1, 1, 1, 128, 6, true); sg.translate(0, 0.5, 0);
    W.storm = new T3.Mesh(sg, matStorm()); W.storm.frustumCulled = false; W.storm.visible = false; W.storm.renderOrder = 6; root.add(W.storm);
    var rp = [], rs = [], ri = [], RS = 160;
    for (i = 0; i <= RS; i++) { a = i / RS * TAU; rp.push(Math.cos(a), 0, Math.sin(a), Math.cos(a), 0, Math.sin(a)); rs.push(0, 1); if (i < RS) ri.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2); }
    var rg = new T3.BufferGeometry(); rg.setAttribute('position', new T3.Float32BufferAttribute(rp, 3)); rg.setAttribute('side', new T3.Float32BufferAttribute(rs, 1)); rg.setIndex(ri);
    W.ring = new T3.Mesh(rg, matStormRing()); W.ring.frustumCulled = false; W.ring.visible = false; W.ring.position.y = 1.6; W.ring.renderOrder = 5; root.add(W.ring);

    // ---- loot orbs + chest glows (pooled, instanced)
    var NL = 64, NG = 80;
    W.iGem = inst(new T3.OctahedronGeometry(1, 0), matGem(), NL, false, false);
    W.iDisc = inst(new T3.PlaneGeometry(2, 2).rotateX(-PI / 2), matGlow(0), NG, false, false); W.iDisc.material.polygonOffset = true; W.iDisc.material.polygonOffsetFactor = -3; W.iDisc.material.polygonOffsetUnits = -3;
    var bg1 = new T3.PlaneGeometry(1, 1).translate(0, 0.5, 0), bg2 = bg1.clone().rotateY(PI / 2);
    W.iBeam = inst(merged([{ g: bg1, c: 0xffffff }, { g: bg2, c: 0xffffff }]), matGlow(1), NG, false, false);
    [W.iGem, W.iDisc, W.iBeam].forEach(function (m) { _c.setRGB(1, 1, 1); m.setColorAt(0, _c); m.count = 0; m.visible = false; m.renderOrder = 4; root.add(m); });
    W.tierCol = {}; for (var tk in TIERS) W.tierCol[tk] = lin(TIERS[tk][0]);

    // ---- chests (wooden / gilded × body / lid)
    var cw = geoChest(false), cgd = geoChest(true);
    var mWood = new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.05, side: T3.DoubleSide });
    var mGold = new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.1, emissive: lin(0x6a4200), emissiveIntensity: 0.55, side: T3.DoubleSide });
    W.chest = { wb: inst(cw.body, mWood, 40, true, true), wl: inst(cw.lid, mWood, 40, true, true), gb: inst(cgd.body, mGold, 40, true, true), gl: inst(cgd.lid, mGold, 40, true, true) };
    for (var ck in W.chest) { _c.setRGB(1, 1, 1); W.chest[ck].setColorAt(0, _c); W.chest[ck].count = 0; W.chest[ck].visible = false; root.add(W.chest[ck]); }

    W.casters = [mTrunk, mTier, mRock, mPil, mBlock, W.chest.wb, W.chest.wl, W.chest.gb, W.chest.gl];
    W.tri = { trunk: tris(gTrunk), tier: tris(gTier), rock: tris(gRock), pillar: tris(gPil), block: tris(gBlock) * blocks.length, tuft: 7, far: tris(gFar) };
    W.center = new T3.Vector3(); W.fwd = new T3.Vector3();
    A.setQuality(opts.quality == null ? 2 : opts.quality);
    updateShadow(null, null);
  };

  A.setQuality = function (q) {
    if (!W) return;
    q = q | 0; q = q < 0 ? 0 : q > 2 ? 2 : q; W.q = q;
    var sh = q > 0, size = q > 1 ? 2048 : 1024, i;
    W.sun.castShadow = sh;
    if (W.sun.shadow.mapSize.x !== size) { W.sun.shadow.mapSize.set(size, size); if (W.sun.shadow.map) { W.sun.shadow.map.dispose(); W.sun.shadow.map = null; } }
    for (i = 0; i < W.casters.length; i++) W.casters[i].castShadow = sh;
    W.iTuft.count = Math.min(W.tuftN, q === 2 ? W.tuftMax : q === 1 ? 6500 : 2500);
    W.iFlow.count = Math.min(W.flowN, q === 0 ? 500 : 1400);
    W.iFar.count = q === 0 ? 300 : W.farN;
    W.iPeb.count = q === 0 ? 400 : 800;
    W.iBone.visible = true;
    W.shHalf = 0;
  };

  // ------------------------------------------------------------------ per-frame
  function updateShadow(camera, focus) {
    var c = W.center, sun = W.sun, camY = camera ? camera.position.y : 300;
    if (focus && isFinite(focus.x) && isFinite(focus.z)) c.set(focus.x, 0, focus.z);
    else if (camera) {
      camera.getWorldDirection(W.fwd);
      var k = W.fwd.y < -0.05 ? Math.min(900, -camera.position.y / W.fwd.y) : 500;
      c.set(camera.position.x + W.fwd.x * k, 0, camera.position.z + W.fwd.z * k);
    } else c.set(0, 0, 0);
    var half = clamp(Math.ceil((520 + Math.max(0, camY - 320) * 0.75) / 130) * 130, 520, 1560);
    if (half !== W.shHalf) {
      W.shHalf = half; var sc = sun.shadow.camera; sc.left = -half; sc.right = half; sc.top = half; sc.bottom = -half; sc.updateProjectionMatrix();
      sun.shadow.normalBias = 2.0 * half / 520;
    }
    var texel = half * 2 / sun.shadow.mapSize.x;
    var a = Math.round(c.dot(W.sRight) / texel) * texel, b = Math.round(c.dot(W.sUp) / texel) * texel, d = c.dot(SUN_DIR);
    _v.set(0, 0, 0).addScaledVector(W.sRight, a).addScaledVector(W.sUp, b).addScaledVector(SUN_DIR, d);
    sun.target.position.copy(_v); sun.position.copy(_v).addScaledVector(SUN_DIR, 2200);
    sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
  }
  function hideDyn() {
    if (!W) return;
    W.storm.visible = W.ring.visible = false; W.mGround.userData.U.uStorm.value.w = 0;
    W.iGem.visible = W.iDisc.visible = W.iBeam.visible = false; W.iGem.count = W.iDisc.count = W.iBeam.count = 0;
    for (var k in W.chest) { W.chest[k].visible = false; W.chest[k].count = 0; }
  }
  function flush(m, n) { m.count = n; m.visible = n > 0; if (n > 0) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; } }

  A.update = function (dt, t, S, camera, focus) {
    if (!W) return;
    try {
      t = +t || 0;
      W.uTime.value = t; W.sky.material.uniforms.uTime.value = t;
      if (camera) W.sky.position.copy(camera.position);
      updateShadow(camera || null, focus || null);

      var spoils = !!(S && S.mode === 'spoils');
      // ---- storm
      var st = spoils && S.storm, us = W.mGround.userData.U.uStorm.value;
      if (st && isFinite(st.r) && isFinite(st.x) && isFinite(st.y)) {
        var r = Math.max(0.5, st.r);
        W.storm.visible = W.ring.visible = true;
        W.storm.position.set(st.x, 0, st.y); W.storm.scale.set(r, STORM_H, r);
        W.storm.material.uniforms.uTime.value = t;
        var cdx = camera ? camera.position.x - st.x : 0, cdz = camera ? camera.position.z - st.y : 0, inside = cdx * cdx + cdz * cdz < r * r;
        var ug = W.storm.material.uniforms.uGain; ug.value += ((inside ? 0.42 : 1) - ug.value) * Math.min(1, (dt || 0.016) * 3);
        W.ring.position.set(st.x, 1.6, st.y); W.ring.material.uniforms.uR.value = r; W.ring.material.uniforms.uTime.value = t;
        W.ring.material.uniforms.uW.value = Math.min(90, 30 + r * 0.5);
        us.set(st.x, st.y, r, 1);
      } else { W.storm.visible = W.ring.visible = false; us.w = 0; }

      // ---- loot orbs
      var nG = 0, nD = 0, nB = 0, i, L, col, ti, pop, bl, ph, k, gem = W.iGem, disc = W.iDisc, beam = W.iBeam;
      var loot = S && S.loot;
      if (loot && loot.length) {
        for (i = 0; i < loot.length && nG < 64; i++) {
          L = loot[i]; if (!L || !isFinite(L.x) || !isFinite(L.y)) continue;
          ti = TIERS[L.tier] ? TIERS[L.tier][1] : 0; col = W.tierCol[L.tier] || W.tierCol.common;
          pop = clamp((L.t || 0) / 0.4, 0, 1); k = pop - 1; pop = 1 + 2.7 * k * k * k + 1.7 * k * k;        // ease-out-back
          bl = (L.dur != null && L.dur - (L.t || 0) < 6) ? (Math.sin((L.t || 0) * 11) > 0 ? 1 : 0.22) : 1;
          ph = (L.id || i) * 1.713;
          setM(gem, nG, L.x, 34 + Math.sin(t * 2.2 + ph) * 4.5, L.y, t * 1.7 + ph, 8 * pop, 12.5 * pop, 8 * pop);
          _c.copy(col).multiplyScalar(bl * (0.9 + ti * 0.08)); gem.setColorAt(nG, _c); nG++;
          var dr = (30 + ti * 9) * pop * (1 + 0.06 * Math.sin(t * 3 + ph));
          setM(disc, nD, L.x, 1.3, L.y, 0, dr, 1, dr); _c.copy(col).multiplyScalar(bl * (0.75 + ti * 0.2)); disc.setColorAt(nD, _c); nD++;
          setM(beam, nB, L.x, 2, L.y, ph, BEAM_W[ti] * pop, BEAM_H[ti] * pop, BEAM_W[ti] * pop); _c.copy(col).multiplyScalar(bl * BEAM_I[ti]); beam.setColorAt(nB, _c); nB++;
        }
      }
      // ---- chests
      var ch = S && S.chests, cn = { wb: 0, wl: 0, gb: 0, gl: 0 }, C = W.chest;
      if (ch && ch.length) {
        for (i = 0; i < ch.length && i < 40; i++) {
          var c = ch[i]; if (!c || !isFinite(c.x) || !isFinite(c.y)) continue;
          var gold = c.kind === 'gilded', bm = gold ? C.gb : C.wb, lm = gold ? C.gl : C.wl, bi = gold ? cn.gb++ : cn.wb++, ry = -(c.rot || 0) + PI / 2, op = 0;
          if (gold) cn.gl++; else cn.wl++;
          if (c.open) { op = (c.openT != null && S.t != null) ? clamp((S.t - c.openT) / 0.4, 0, 1) : 1; op = 1 - (1 - op) * (1 - op); }
          setM(bm, bi, c.x, 0, c.y, ry, 1, 1, 1);
          _q.setFromAxisAngle(_ax, ry); _p.set(c.x, 0, c.y); _s.set(1, 1, 1); _m.compose(_p, _q, _s);
          _m2.makeTranslation(0, 18.4, -13); _m3.makeRotationX(-1.95 * op); _m.multiply(_m2).multiply(_m3); lm.setMatrixAt(bi, _m);
          var dim = 1 - op * 0.5; _c.setRGB(dim, dim, dim); bm.setColorAt(bi, _c); lm.setColorAt(bi, _c);
          if (gold && !c.open && nD < 80 && nB < 80) {
            ph = (c.id || i) * 2.1; col = W.tierCol.legendary;
            setM(disc, nD, c.x, 1.3, c.y, 0, 62 + 5 * Math.sin(t * 2.4 + ph), 1, 62 + 5 * Math.sin(t * 2.4 + ph)); _c.copy(col).multiplyScalar(0.85); disc.setColorAt(nD, _c); nD++;
            setM(beam, nB, c.x, 20, c.y, ph, 22, 190, 22); _c.copy(col).multiplyScalar(0.75); beam.setColorAt(nB, _c); nB++;
          } else if (!gold && !c.open && nD < 80) {
            setM(disc, nD, c.x, 1.3, c.y, 0, 44, 1, 44); _c.setRGB(0.5, 0.36, 0.16); disc.setColorAt(nD, _c); nD++;
          }
        }
      }
      flush(gem, nG); flush(disc, nD); flush(beam, nB);
      flush(C.wb, cn.wb); flush(C.wl, cn.wl); flush(C.gb, cn.gb); flush(C.gl, cn.gl);
    } catch (e) {
      if (!W.warned) { W.warned = true; if (window.console) console.warn('[arena-wilds] update failed', e); }
      try { hideDyn(); } catch (e2) { }
    }
  };

  A.menuOrbit = function (t, camera) {
    if (!camera) return;
    var a = t * 0.045 + 0.6, r = 1180 + Math.sin(t * 0.07) * 120;
    camera.position.set(Math.cos(a) * r, 470 + Math.sin(t * 0.05) * 60, Math.sin(a) * r); camera.lookAt(0, 70, 0);
  };

  A.stats = function () {
    if (!W) return { built: false };
    return { built: true, quality: W.q, obstacles: W.obs.length, trees: W.trees.length, rocks: W.rocks.length, pillars: W.pillars.length, tufts: W.iTuft.count, flowers: W.iFlow.count, prof: W.prof, farTrees: W.iFar.count, shadowHalf: W.shHalf, loot: W.iGem.count, chests: W.chest.wb.count + W.chest.gb.count, storm: W.storm.visible };
  };

  /* test hook: how far every obstacle's visual is from its collider (position, and footprint radius) */
  A.verify = function () {
    if (!W) return null;
    var m = new T3.Matrix4(), p = new T3.Vector3(), q = new T3.Quaternion(), s = new T3.Vector3(), maxPos = 0, maxR = 0, n = 0, i, o;
    function chk(mesh, idx, ob, rVis) { mesh.getMatrixAt(idx, m); m.decompose(p, q, s); maxPos = Math.max(maxPos, Math.abs(p.x - ob.x), Math.abs(p.z - ob.y)); maxR = Math.max(maxR, Math.abs(rVis(s) - ob.r)); n++; }
    for (i = 0; i < W.trees.length; i++) chk(W.iTrunk, i, W.trees[i], function (sc) { return sc.x; });
    for (i = 0; i < W.rocks.length; i++) chk(W.iRock, i * 3, W.rocks[i], function (sc) { return sc.x / 0.95; });
    for (i = 0; i < W.pillars.length; i++) chk(W.iPil, i, W.pillars[i], function (sc) { return sc.x * 40; });
    return { n: n, total: W.obs.length, maxPos: maxPos, maxR: maxR };
  };
})();
