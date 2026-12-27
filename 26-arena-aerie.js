/* 26-arena-aerie.js — "Stormspire Aerie": a mountaintop eyrie above the clouds at dawn (layered map).
   API (same semantics as G.Arenas.sanctum, self-contained — builds into its OWN scene: sky, fog, all lights):
     G.Arenas.aerie.build(scene, renderer, opts) · update(dt, t, state, camera, focus) · setQuality(q) · menuOrbit(t, camera) · stats()
     extra: surfaceY(x, z) → Y of the rendered walkable surface · verify() → largest difference between the rendered floor mesh
     (ray-cast straight down) and G.MAPS.aerie.height away from cliff edges.
   The terrain is generated from G.MAPS.aerie (dims give the centres/radii of the round features, every height is sampled
   from height()): floor 0 · a round spire (summit +280) with a double-helix roadway winding round it · two watch-towers
   (+280) · sky-bridges from map.decks. Devices: four wind lifts (map.pads) and four storm pylons (riser obstacles).
   Anything tall between the camera and the followed character (cliff walls, towers, bridges) is dithered away.
   Everything is procedural. Static geometry is merged by material; repeated things are instanced. */
(function () {
  'use strict';
  var G = window.G = window.G || {};
  G.Arenas = G.Arenas || {};
  var A = G.Arenas.aerie = {};
  var T3 = window.THREE, PI = Math.PI, TAU = PI * 2;
  var RX = 820, WALL = 850, PH = 42, PT = 18, FH = 860, GATE_HW = 64, GATE_H = 78, CLOUD_Y = -270;
  var MAP = null, D = null, ANISO = 8, NS = 56;

  // ------------------------------------------------------------------ small helpers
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
    if (repeat) { t.wrapS = t.wrapT = T3.RepeatWrapping; }
    t.anisotropy = ANISO; return t;
  }
  function c3(c, k) { k = k == null ? 1 : k; return [c.r * k, c.g * k, c.b * k]; }
  /* aFx: a = 1 → triplanar granite · a = 0.5 → flat colour, burnished metal (copper) · a = 0 → flat colour. rgb = additive glow */
  var FX_STONE = [0, 0, 0, 1], FX_FLAT = [0, 0, 0, 0], FX_METAL = [0, 0, 0, 0.5];
  function glowFx(hex, k) { var c = lin(hex); k = k == null ? 1 : k; return [c.r * k, c.g * k, c.b * k, 0]; }

  // ------------------------------------------------------------------ geometry batching
  var _v = null, _n = null, _nm = null, _e1 = null, _e2 = null, _q = null, _s = null, _p = null, _eu = null;
  function Batch() { this.p = []; this.n = []; this.u = []; this.c = []; this.f = []; }
  /* add(geo, matrix, color, o) — o: {fx:[r,g,b,a], uv:[u0,v0,u1,v1], ao:[y0,y1,dark], jit, R, inOnly + outDir:[x,z], sway:{len,phase,amp}} */
  Batch.prototype.add = function (geo, m, color, o) {
    o = o || {};
    var g = geo.index ? geo.toNonIndexed() : geo;
    var P = g.attributes.position, N = g.attributes.normal, UV = g.attributes.uv;
    var col = (color && color.isColor) ? color : lin(color == null ? 0xffffff : color);
    var fx = o.fx || FX_STONE, ao = o.ao, uvr = o.uv, sw = o.sway, od = o.inOnly ? o.outDir : null;
    var jit = o.jit ? 1 + (o.R() - 0.5) * 2 * o.jit : 1;
    if (m) _nm.getNormalMatrix(m);
    var tp = [], i, k;
    for (i = 0; i < P.count; i++) {
      _v.fromBufferAttribute(P, i); var lx = _v.x;
      if (m) _v.applyMatrix4(m);
      _n.fromBufferAttribute(N, i); if (m) _n.applyMatrix3(_nm).normalize();
      tp.push(_v.x, _v.y, _v.z, _n.x, _n.y, _n.z, lx, 0);
    }
    for (var t = 0; t < P.count; t += 3) {
      if (od) {
        var a = t * 8, b = a + 8, c = a + 16;
        _e1.set(tp[b] - tp[a], tp[b + 1] - tp[a + 1], tp[b + 2] - tp[a + 2]);
        _e2.set(tp[c] - tp[a], tp[c + 1] - tp[a + 1], tp[c + 2] - tp[a + 2]);
        _e1.cross(_e2).normalize();
        var outw = _e1.x * od[0] + _e1.z * od[1];
        if (_e1.y < -0.5 || (outw > 0.3 && _e1.y < 0.5)) continue;
      }
      for (k = 0; k < 3; k++) {
        i = t + k; var q = i * 8;
        this.p.push(tp[q], tp[q + 1], tp[q + 2]); this.n.push(tp[q + 3], tp[q + 4], tp[q + 5]);
        var uu = UV ? UV.getX(i) : 0, vv = UV ? UV.getY(i) : 0;
        if (uvr) { uu = uvr[0] + (uvr[2] - uvr[0]) * uu; vv = uvr[1] + (uvr[3] - uvr[1]) * vv; }
        this.u.push(uu, vv);
        var s = jit;
        if (ao) { var tt = clamp((tp[q + 1] - ao[0]) / (ao[1] - ao[0]), 0, 1); s *= ao[2] + (1 - ao[2]) * tt; }
        this.c.push(col.r * s, col.g * s, col.b * s);
        if (sw) this.f.push(clamp(tp[q + 6] / sw.len, 0, 1), sw.phase, sw.amp, 0);
        else this.f.push(fx[0], fx[1], fx[2], fx[3]);
      }
    }
    if (geo.index) g.dispose();
    return this;
  };
  /* quad(v[4], n, cols[4], fxs[4], uvs[4]) — winding is fixed automatically so the face points along n */
  var QUV = [[0, 0], [1, 0], [1, 1], [0, 1]], QIX = [0, 1, 2, 0, 2, 3], QFL = [1, 0, 3, 2];
  Batch.prototype.quad = function (v, n, cols, fxs, uvs) {
    var a = v[0], b = v[1], d = v[3];
    var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = d[0] - a[0], wy = d[1] - a[1], wz = d[2] - a[2];
    var flip = ((uy * wz - uz * wy) * n[0] + (uz * wx - ux * wz) * n[1] + (ux * wy - uy * wx) * n[2]) < 0;
    uvs = uvs || QUV;
    for (var i = 0; i < 6; i++) {
      var j = QIX[i]; if (flip) j = QFL[j];
      var p = v[j], cc = cols[j], ff = fxs ? fxs[j] : FX_STONE, uv = uvs[j];
      this.p.push(p[0], p[1], p[2]); this.n.push(n[0], n[1], n[2]); this.u.push(uv[0], uv[1]);
      this.c.push(cc[0], cc[1], cc[2]); this.f.push(ff[0], ff[1], ff[2], ff[3]);
    }
  };
  Batch.prototype.build = function () {
    var g = new T3.BufferGeometry();
    g.setAttribute('position', new T3.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new T3.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new T3.Float32BufferAttribute(this.u, 2));
    g.setAttribute('color', new T3.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aFx', new T3.Float32BufferAttribute(this.f, 4));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  };
  Batch.prototype.tris = function () { return this.p.length / 9; };

  var GC = {};
  function box(w, h, d) { var k = 'b' + w + '_' + h + '_' + d; return GC[k] || (GC[k] = new T3.BoxGeometry(w, h, d)); }
  function cyl(rt, rb, h, seg, open) { var k = 'c' + rt + '_' + rb + '_' + h + '_' + seg + '_' + (open ? 1 : 0); return GC[k] || (GC[k] = new T3.CylinderGeometry(rt, rb, h, seg, 1, !!open)); }
  function sph(r, ws, hs) { var k = 's' + r + '_' + ws + '_' + hs; return GC[k] || (GC[k] = new T3.SphereGeometry(r, ws, hs)); }
  function M(x, y, z, ry, rx, rz, sx, sy, sz) {
    _eu.set(rx || 0, ry || 0, rz || 0, 'YXZ'); _q.setFromEuler(_eu);
    _p.set(x || 0, y || 0, z || 0); _s.set(sx == null ? 1 : sx, sy == null ? (sx == null ? 1 : sx) : sy, sz == null ? (sx == null ? 1 : sx) : sz);
    return new T3.Matrix4().compose(_p, _q, _s);
  }
  function mul(a, b) { return new T3.Matrix4().multiplyMatrices(a, b); }

  // square-ring helpers: side 0 = +X wall, 1 = +Z, 2 = -X, 3 = -Z. e = half extent (Chebyshev distance), t = along the side.
  var SN = [[1, 0], [0, 1], [-1, 0], [0, -1]], ST = [[0, 1], [-1, 0], [0, -1], [1, 0]];
  function sp(s, e, t, y) { return [SN[s][0] * e + ST[s][0] * t, y, SN[s][1] * e + ST[s][1] * t]; }
  function frame(s, e, t, y) {      // local +X = tangent, +Y up, +Z = toward the arena centre
    var m = new T3.Matrix4(), n = SN[s], tg = ST[s], p = sp(s, e, t, y);
    m.set(tg[0], 0, -n[0], p[0], 0, 1, 0, p[1], tg[1], 0, -n[1], p[2], 0, 0, 0, 1); return m;
  }
  /* ring(B, e0,y0, e1,y1, c0, c1, o): a band joining profile points (e0,y0)→(e1,y1) on all four sides (mitred corners).
     up-going → faces the centre, outward-going → faces up, down-going → faces outward. o: {sides, t:[t0|null,t1|null], fx} */
  function ring(B, e0, y0, e1, y1, c0, c1, o) {
    o = o || {}; c1 = c1 || c0;
    var sides = o.sides || [0, 1, 2, 3], fx = o.fx || FX_STONE;
    var dO = e1 - e0, dy = y1 - y0, l = Math.hypot(dO, dy), nO = -dy / l, nY = dO / l;
    for (var i = 0; i < sides.length; i++) {
      var s = sides[i], ta = o.t && o.t[0] != null, tb = o.t && o.t[1] != null;
      var A0 = sp(s, e0, ta ? o.t[0] : -e0, y0), B0 = sp(s, e0, tb ? o.t[1] : e0, y0), B1 = sp(s, e1, tb ? o.t[1] : e1, y1), A1 = sp(s, e1, ta ? o.t[0] : -e1, y1);
      B.quad([A0, B0, B1, A1], [SN[s][0] * nO, nY, SN[s][1] * nO], [c0, c0, c1, c1], [fx, fx, fx, fx]);
    }
  }
  /* vertical faces round an axis-aligned block, as stacked bands [[y0, y1, colBottom, colTop, fx]] */
  function blockWalls(B, x0, x1, z0, z1, bands) {
    var F = [[x1, z0, x1, z1, 1, 0], [x0, z0, x0, z1, -1, 0], [x0, z1, x1, z1, 0, 1], [x0, z0, x1, z0, 0, -1]];
    for (var i = 0; i < 4; i++) for (var j = 0; j < bands.length; j++) {
      var f = F[i], b = bands[j], fx = b[4] || FX_STONE;
      B.quad([[f[0], b[0], f[1]], [f[2], b[0], f[3]], [f[2], b[1], f[3]], [f[0], b[1], f[1]]], [f[4], 0, f[5]], [b[2], b[2], b[3], b[3]], [fx, fx, fx, fx]);
    }
  }

  // ------------------------------------------------------------------ terrain definition (from the map's dims)
  function initTerrain() {
    MAP = (G.MAPS && G.MAPS.aerie) || null;
    var d = (MAP && MAP.dims) || {};
    D = { topR: d.topR || 140, topZ: d.topZ || 280, rampR: d.rampR || 235, towerY: d.towerY || 560, towerR: d.towerR || 100, bridgeW: d.bridgeW || 45 };
    RX = (MAP && MAP.arena && MAP.arena.rx) || 820;
  }
  function hAt(x, z) { return MAP && MAP.height ? MAP.height(x, z) : A.surfaceY(x, z); }
  A.surfaceY = function (x, z) {      // base ground of the rendered scene (decks are separate: see deckY)
    if (!D) initTerrain();
    var r = Math.sqrt(x * x + z * z), a, dz;
    if (r < D.topR) return D.topZ;
    if (r < D.rampR) { a = Math.atan2(z, x); if (a < 0) a += TAU; if (a >= PI) a -= PI; return D.topZ * a / PI; }
    dz = Math.abs(z) - D.towerY;
    if (x * x + dz * dz < D.towerR * D.towerR) return D.topZ;
    return 0;
  };

  // ------------------------------------------------------------------ procedural textures
  function noiseCanvas(size, seed, oct) {       // tileable value-noise, grey around 128
    var cv = canvas(size, size), c = cv.getContext('2d'), id = c.createImageData(size, size), d = id.data, R = rng(seed);
    var layers = [];
    for (var o = 0; o < oct; o++) { var n = 8 << o, g = new Float32Array(n * n); for (var i = 0; i < n * n; i++) g[i] = R(); layers.push({ n: n, g: g, a: Math.pow(0.55, o) }); }
    var tot = 0; layers.forEach(function (l) { tot += l.a; });
    for (var y = 0; y < size; y++) for (var x = 0; x < size; x++) {
      var v = 0;
      for (o = 0; o < layers.length; o++) {
        var L = layers[o], fx = x / size * L.n, fy = y / size * L.n, x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0;
        tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
        var x1 = (x0 + 1) % L.n, y1 = (y0 + 1) % L.n;
        v += L.a * ((L.g[y0 * L.n + x0] * (1 - tx) + L.g[y0 * L.n + x1] * tx) * (1 - ty) + (L.g[y1 * L.n + x0] * (1 - tx) + L.g[y1 * L.n + x1] * tx) * ty);
      }
      v = v / tot; v = 128 + (v - 0.5) * 300 + (R() - 0.5) * 34; v = clamp(v, 0, 255);
      var q = (y * size + x) * 4; d[q] = v; d[q + 1] = clamp(v + (R() - 0.5) * 20, 0, 255); d[q + 2] = v; d[q + 3] = 255;
    }
    c.putImageData(id, 0, 0); return cv;
  }
  function normalFromHeight(cv, strength, wrap) {      // Sobel normal map (tangent space, +Y = texture v up)
    var w = cv.width, h = cv.height, src = cv.getContext('2d').getImageData(0, 0, w, h).data, H = new Float32Array(w * h), i, x, y;
    for (i = 0; i < w * h; i++) H[i] = (src[i * 4] + src[i * 4 + 1] + src[i * 4 + 2]) / 765;
    var out = canvas(w, h), oc = out.getContext('2d'), id = oc.createImageData(w, h), d = id.data;
    for (y = 0; y < h; y++) {
      var y0 = y > 0 ? y - 1 : (wrap ? h - 1 : 0), y1 = y < h - 1 ? y + 1 : (wrap ? 0 : h - 1), r0 = y0 * w, r1 = y * w, r2 = y1 * w;
      for (x = 0; x < w; x++) {
        var xm = x > 0 ? x - 1 : (wrap ? w - 1 : 0), xp = x < w - 1 ? x + 1 : (wrap ? 0 : w - 1);
        var gx = (H[r0 + xp] + 2 * H[r1 + xp] + H[r2 + xp]) - (H[r0 + xm] + 2 * H[r1 + xm] + H[r2 + xm]);
        var gy = (H[r2 + xm] + 2 * H[r2 + x] + H[r2 + xp]) - (H[r0 + xm] + 2 * H[r0 + x] + H[r0 + xp]);
        var nx = -gx * strength, ny = gy * strength, il = 1 / Math.sqrt(nx * nx + ny * ny + 1), q = (r1 + x) * 4;
        d[q] = (nx * il * 0.5 + 0.5) * 255; d[q + 1] = (ny * il * 0.5 + 0.5) * 255; d[q + 2] = (il * 0.5 + 0.5) * 255; d[q + 3] = 255;
      }
    }
    oc.putImageData(id, 0, 0); return out;
  }
  function makeGraniteTex(q) {      // weathered granite ashlar courses, greyscale (tinted by vertex colours)
    var s = 512, K = q >= 1 ? 2 : 1, cv = canvas(s * K, s * K), c = cv.getContext('2d'), R = rng(771), i, j;
    c.scale(K, K);
    c.fillStyle = '#b0aeac'; c.fillRect(0, 0, s, s);
    var rows = 5, rh = s / rows;
    for (var r = 0; r < rows; r++) {
      var ws = [], sum = 0; while (sum < s) { var w = 110 + R() * 120; ws.push(w); sum += w; }
      var k = s / sum, x = R() * 140, y = r * rh;
      for (i = 0; i < ws.length; i++) {
        var w2 = ws[i] * k;
        for (var rep = 0; rep < 2; rep++) {
          var bx = (x % s) - rep * s; if (bx + w2 < 0) continue;
          var tone = 158 + ((i * 7 + r * 13) % 5) * 8 + R() * 20;
          c.fillStyle = 'rgb(' + (tone | 0) + ',' + ((tone - 1) | 0) + ',' + ((tone - 3) | 0) + ')'; c.fillRect(bx, y, w2, rh);
          var gr = c.createLinearGradient(0, y, 0, y + rh);
          gr.addColorStop(0, 'rgba(255,255,255,0.20)'); gr.addColorStop(0.12, 'rgba(255,255,255,0)'); gr.addColorStop(0.75, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.22)');
          c.fillStyle = gr; c.fillRect(bx, y, w2, rh);
          c.strokeStyle = 'rgba(40,40,46,0.85)'; c.lineWidth = 3; c.strokeRect(bx, y, w2, rh);
          c.strokeStyle = 'rgba(255,255,255,0.22)'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(bx + 3, y + rh - 3); c.lineTo(bx + 3, y + 3.5); c.lineTo(bx + w2 - 3, y + 3.5); c.stroke();
        }
        x += w2;
      }
    }
    for (i = 0; i < 14000; i++) { var d = 0.7 + R() * 1.8, t = R(); c.fillStyle = t < 0.5 ? 'rgba(30,30,38,' + (0.06 + R() * 0.16) + ')' : t < 0.85 ? 'rgba(255,255,255,' + (0.06 + R() * 0.14) + ')' : 'rgba(170,120,110,' + (0.1 + R() * 0.15) + ')'; c.fillRect(R() * s, R() * s, d, d); }
    for (i = 0; i < 26; i++) {      // rain streaks
      var sx = R() * s, sy = R() * s, g2 = c.createLinearGradient(0, sy, 0, sy + 70); g2.addColorStop(0, 'rgba(30,34,40,0.22)'); g2.addColorStop(1, 'rgba(30,34,40,0)');
      c.fillStyle = g2; c.fillRect(sx, sy, 3 + R() * 7, 70);
    }
    for (i = 0; i < 12; i++) {
      var cx = 40 + R() * (s - 80), cy = 40 + R() * (s - 80), an = R() * TAU; c.strokeStyle = 'rgba(30,30,36,0.5)'; c.lineWidth = 1.1; c.beginPath(); c.moveTo(cx, cy);
      for (j = 0; j < 8; j++) { an += (R() - 0.5) * 1.4; cx += Math.cos(an) * 8; cy += Math.sin(an) * 8; c.lineTo(cx, cy); } c.stroke();
    }
    c.globalAlpha = 0.30; c.globalCompositeOperation = 'overlay'; c.drawImage(noiseCanvas(256, 5, 4), 0, 0, s, s); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    return { map: mkTex(cv, true, true), nrm: mkTex(normalFromHeight(cv, 1.5, true), false, true) };
  }
  function star4(c, x, y, r, fill) { c.beginPath(); for (var i = 0; i < 8; i++) { var a = i * PI / 4 - PI / 2, rr = i % 2 ? r * 0.3 : r; c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } c.closePath(); c.fillStyle = fill; c.fill(); }
  function gust(c, x, y, r, col, lw) {      // the aerie's mark: three curling wind strokes
    c.strokeStyle = col; c.lineWidth = lw; c.lineCap = 'round';
    for (var i = 0; i < 3; i++) { var a = i * TAU / 3; c.beginPath(); c.arc(x + Math.cos(a) * r * 0.36, y + Math.sin(a) * r * 0.36, r * 0.58, a + 0.5, a + 2.7); c.stroke(); }
  }
  function makeFlagTex() {      // 3 swallow-tailed pennants stacked: azure, crimson, verdigris
    var cv = canvas(256, 192), c = cv.getContext('2d');
    var defs = [['#1f5fb0', '#5aa4ee', '#e9f3ff'], ['#a3261f', '#e2553e', '#ffe6c8'], ['#1f6f66', '#58b8a2', '#f4d9a8']];
    for (var i = 0; i < 3; i++) {
      var y0 = i * 64, d = defs[i], g = c.createLinearGradient(0, y0, 0, y0 + 64);
      g.addColorStop(0, d[1]); g.addColorStop(0.5, d[0]); g.addColorStop(1, d[1]); c.fillStyle = g; c.fillRect(0, y0, 256, 64);
      c.fillStyle = d[2]; c.fillRect(0, y0 + 5, 256, 5); c.fillRect(0, y0 + 54, 256, 5); c.fillRect(16, y0, 7, 64);
      if (i === 0) star4(c, 78, y0 + 32, 17, d[2]); else if (i === 1) { c.beginPath(); c.moveTo(60, y0 + 46); c.lineTo(78, y0 + 16); c.lineTo(96, y0 + 46); c.closePath(); c.fillStyle = d[2]; c.fill(); } else gust(c, 78, y0 + 32, 17, d[2], 4);
      for (var k = 0; k < 6; k++) { c.fillStyle = 'rgba(0,0,0,0.10)'; c.fillRect(30 + k * 40, y0, 9, 64); }
      c.globalCompositeOperation = 'destination-out'; c.beginPath(); c.moveTo(257, y0 + 8); c.lineTo(196, y0 + 32); c.lineTo(257, y0 + 56); c.closePath(); c.fill();
      c.fillRect(0, y0, 256, 2); c.fillRect(0, y0 + 62, 256, 2); c.globalCompositeOperation = 'source-over';
    }
    return mkTex(cv, true, false);
  }

  // ------------------------------------------------------------------ the painted top-down floor (colour + bump)
  /* One texture covers ±FH and is projected straight down onto every walkable surface. Each level has its own stone:
     ground = warm weathered granite flags · corner daises = blue slate tiles with copper edging · mesa = pale marble with the
     wind-rose · ramps = honey sandstone with copper chevrons pointing uphill (the only walkable ways up). */
  function paintFloor(q) {
    var W = q >= 2 ? 4096 : 2048, S1 = W / (FH * 2), W2 = q >= 1 ? 2048 : 1024, S2 = W2 / (FH * 2);
    var cv = canvas(W, W), c = cv.getContext('2d'), bv = canvas(W2, W2), b = bv.getContext('2d');
    var R = rng(5519), i, k, x, y;
    c.setTransform(S1, 0, 0, S1, W / 2, W / 2); b.setTransform(S2, 0, 0, S2, W2 / 2, W2 / 2);
    c.fillStyle = '#8f8a86'; c.fillRect(-FH, -FH, 2 * FH, 2 * FH); b.fillStyle = '#808080'; b.fillRect(-FH, -FH, 2 * FH, 2 * FH);
    function blob(ctx, bx, by, r, col, a) { var g = ctx.createRadialGradient(bx, by, 0, bx, by, r); g.addColorStop(0, 'rgba(' + col + ',' + a + ')'); g.addColorStop(1, 'rgba(' + col + ',0)'); ctx.fillStyle = g; ctx.fillRect(bx - r, by - r, r * 2, r * 2); }
    function both(fn) { fn(c, true); fn(b, false); }
    function softShadow(x0, z0, w, h, blur, a) {      // contact shading round the foot of a raised block
      c.save(); c.shadowColor = 'rgba(14,16,30,' + a + ')'; c.shadowBlur = blur * S1; c.shadowOffsetX = 5000 * S1; c.fillStyle = '#000';
      c.fillRect(x0 - 5000, z0, w, h); c.restore();
    }
    var COPPER = '#b9713c', VERD = '#4fae98', VERD_D = '#2f7f72', DARK = '#23262e';

    // ---- ground: big irregular granite flags
    var rowH = 56;
    for (y = -FH; y < FH; y += rowH) {
      x = -FH - R() * 90;
      while (x < FH) {
        var w = 66 + R() * 70, j = 2.2, p = new Path2D();
        p.moveTo(x + 1.4 + R() * j, y + 1.4 + R() * j); p.lineTo(x + w - 1.4 - R() * j, y + 1.4 + R() * j); p.lineTo(x + w - 1.4 - R() * j, y + rowH - 1.4 - R() * j); p.lineTo(x + 1.4 + R() * j, y + rowH - 1.4 - R() * j); p.closePath();
        var tone = 132 + R() * 30, warm = R() * 9;
        c.fillStyle = 'rgb(' + ((tone + 5 + warm) | 0) + ',' + ((tone + 1) | 0) + ',' + ((tone - 3 - warm * 0.4) | 0) + ')'; c.fill(p);
        c.strokeStyle = 'rgba(46,44,50,0.9)'; c.lineWidth = 1.8; c.stroke(p);
        c.strokeStyle = 'rgba(255,250,240,0.20)'; c.lineWidth = 0.9; c.beginPath(); c.moveTo(x + 3.2, y + rowH - 4); c.lineTo(x + 3.2, y + 3.4); c.lineTo(x + w - 4, y + 3.4); c.stroke();
        var gv = (140 + R() * 46) | 0; b.fillStyle = 'rgb(' + gv + ',' + gv + ',' + gv + ')'; b.fill(p); b.strokeStyle = '#2a2a2a'; b.lineWidth = 2.6; b.stroke(p);
        x += w;
      }
    }
    for (i = 0; i < 520; i++) blob(c, (R() * 2 - 1) * FH, (R() * 2 - 1) * FH, 30 + R() * 90, R() < 0.5 ? '210,200,190' : '70,72,86', 0.07 + R() * 0.10);
    for (i = 0; i < 260; i++) { var lx = (R() * 2 - 1) * RX, ly = (R() * 2 - 1) * RX; blob(c, lx, ly, 5 + R() * 16, R() < 0.6 ? '150,160,110' : '196,170,110', 0.20 + R() * 0.25); }   // lichen
    // perimeter band along the parapet + its contact shadow
    c.fillStyle = '#5a6270'; b.fillStyle = '#9a9a9a';
    [c, b].forEach(function (ctx) { var p2 = new Path2D(); p2.rect(-FH, -FH, 2 * FH, 2 * FH); p2.rect(-RX + 8, -RX + 8, 2 * RX - 16, 2 * RX - 16); ctx.fill(p2, 'evenodd'); });
    c.strokeStyle = VERD; c.lineWidth = 3; c.strokeRect(-RX + 8, -RX + 8, 2 * RX - 16, 2 * RX - 16);
    c.strokeStyle = DARK; c.lineWidth = 1.4; c.strokeRect(-RX + 11, -RX + 11, 2 * RX - 22, 2 * RX - 22); c.strokeRect(-RX + 5, -RX + 5, 2 * RX - 10, 2 * RX - 10);
    for (k = 0; k < 8; k++) { c.strokeStyle = 'rgba(16,18,32,0.07)'; c.lineWidth = 10 + k * 9; c.strokeRect(-WALL, -WALL, 2 * WALL, 2 * WALL); }

    // ---- pen line (x = ±penX) and team start circles
    var penX = (MAP && MAP.penX) || 640, spawnX = (MAP && MAP.spawnX) || 700;
    [[-1, '70,150,235'], [1, '236,70,56']].forEach(function (d) {
      var px = d[0] * penX; c.fillStyle = 'rgba(30,32,40,0.55)'; c.fillRect(px - 5, -RX, 10, 2 * RX); c.fillStyle = 'rgba(' + d[1] + ',0.85)'; c.fillRect(px - 2.2, -RX, 4.4, 2 * RX);
      b.fillStyle = '#585858'; b.fillRect(px - 5, -RX, 10, 2 * RX);
      var tx = d[0] * spawnX; blob(c, tx, 0, 150, d[1], 0.22);
      c.fillStyle = 'rgba(40,42,52,0.55)'; c.beginPath(); c.arc(tx, 0, 84, 0, TAU); c.fill();
      c.strokeStyle = 'rgba(' + d[1] + ',0.95)'; c.lineWidth = 6; c.beginPath(); c.arc(tx, 0, 80, 0, TAU); c.stroke();
      c.strokeStyle = 'rgba(' + d[1] + ',0.7)'; c.lineWidth = 2; c.beginPath(); c.arc(tx, 0, 56, 0, TAU); c.stroke();
      if (d[0] < 0) star4(c, tx, 0, 40, 'rgba(' + d[1] + ',0.8)'); else { c.beginPath(); c.moveTo(tx - 30, 24); c.lineTo(tx, -36); c.lineTo(tx + 30, 24); c.closePath(); c.fillStyle = 'rgba(' + d[1] + ',0.8)'; c.fill(); }
      b.strokeStyle = '#484848'; b.lineWidth = 3; b.beginPath(); b.arc(tx, 0, 84, 0, TAU); b.stroke();
    });

    // ---- contact shading at the foot of the spire and the towers
    function softDisc(x0, z0, r, blur, a) { c.save(); c.shadowColor = 'rgba(14,16,30,' + a + ')'; c.shadowBlur = blur * S1; c.shadowOffsetX = 5000 * S1; c.fillStyle = '#000'; c.beginPath(); c.arc(x0 - 5000, z0, r, 0, TAU); c.fill(); c.restore(); }
    softDisc(0, 0, D.rampR, 60, 0.8); softDisc(0, 0, D.rampR, 16, 0.75);
    [-1, 1].forEach(function (sg) { softDisc(0, sg * D.towerY, D.towerR, 50, 0.85); softDisc(0, sg * D.towerY, D.towerR, 14, 0.8); });
    // faint shadow line of the sky-bridges on the floor, so their span reads from below
    ((MAP && MAP.decks) || []).forEach(function (dk) { c.strokeStyle = 'rgba(30,34,52,0.20)'; c.lineWidth = dk.w * 2; c.beginPath(); c.moveTo(dk.x0, dk.y0); c.lineTo(dk.x1, dk.y1); c.stroke(); });

    // ---- storm pylon sockets
    ((MAP && MAP.obstacles) || []).forEach(function (ob) {
      var r = ob.r;
      c.fillStyle = '#4b5361'; c.beginPath(); c.arc(ob.x, ob.y, r + 26, 0, TAU); c.fill();
      c.strokeStyle = DARK; c.lineWidth = 1.6; c.beginPath(); c.arc(ob.x, ob.y, r + 26, 0, TAU); c.stroke();
      for (k = 0; k < 16; k++) { var a = k * TAU / 16; c.strokeStyle = k % 4 ? 'rgba(20,22,30,0.7)' : COPPER; c.lineWidth = k % 4 ? 1.4 : 3.2; c.beginPath(); c.moveTo(ob.x + Math.cos(a) * (r + 12), ob.y + Math.sin(a) * (r + 12)); c.lineTo(ob.x + Math.cos(a) * (r + 24), ob.y + Math.sin(a) * (r + 24)); c.stroke(); }
      c.strokeStyle = VERD; c.lineWidth = 5; c.beginPath(); c.arc(ob.x, ob.y, r + 7, 0, TAU); c.stroke();
      c.fillStyle = '#101218'; c.beginPath(); c.arc(ob.x, ob.y, r + 2.5, 0, TAU); c.fill();
      b.fillStyle = '#a0a0a0'; b.beginPath(); b.arc(ob.x, ob.y, r + 26, 0, TAU); b.fill(); b.strokeStyle = '#303030'; b.lineWidth = 3; b.stroke(); b.fillStyle = '#202020'; b.beginPath(); b.arc(ob.x, ob.y, r + 2.5, 0, TAU); b.fill();
    });

    // ---- wind lifts: a copper grate ring in a slate collar
    ((MAP && MAP.pads) || []).forEach(function (pd) {
      var r = pd.r;
      c.fillStyle = '#48505e'; c.beginPath(); c.arc(pd.x, pd.y, r + 30, 0, TAU); c.fill(); c.strokeStyle = DARK; c.lineWidth = 1.6; c.stroke();
      c.fillStyle = '#14171d'; c.beginPath(); c.arc(pd.x, pd.y, r - 3, 0, TAU); c.fill();
      c.strokeStyle = COPPER; c.lineWidth = 2.6;
      for (k = 0; k < 14; k++) { var a = k * TAU / 14; c.beginPath(); c.moveTo(pd.x + Math.cos(a) * 7, pd.y + Math.sin(a) * 7); c.quadraticCurveTo(pd.x + Math.cos(a + 0.5) * (r * 0.6), pd.y + Math.sin(a + 0.5) * (r * 0.6), pd.x + Math.cos(a + 0.75) * (r - 4), pd.y + Math.sin(a + 0.75) * (r - 4)); c.stroke(); }
      c.beginPath(); c.arc(pd.x, pd.y, 7, 0, TAU); c.fillStyle = COPPER; c.fill();
      // arrow tiles pointing at the mesa
      var dx = pd.tx - pd.x, dy = pd.ty - pd.y, l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      for (k = 0; k < 2; k++) { var ax = pd.x + dx * (r + 40 + k * 13), ay = pd.y + dy * (r + 40 + k * 13); c.strokeStyle = 'rgba(190,240,250,0.9)'; c.lineWidth = 3.4; c.lineJoin = 'miter'; c.beginPath(); c.moveTo(ax - dx * 5 - dy * 11, ay - dy * 5 + dx * 11); c.lineTo(ax + dx * 5, ay + dy * 5); c.lineTo(ax - dx * 5 + dy * 11, ay - dy * 5 - dx * 11); c.stroke(); }
      b.fillStyle = '#a4a4a4'; b.beginPath(); b.arc(pd.x, pd.y, r + 22, 0, TAU); b.fill(); b.fillStyle = '#303030'; b.beginPath(); b.arc(pd.x, pd.y, r - 3, 0, TAU); b.fill();
    });

    // ---- the helix roadway: honey sandstone treads, copper chevrons pointing uphill, copper kerb line on the open edge
    var R0 = D.topR, R1 = D.rampR, NT = 44, hh, tn, a0, a1, pp;
    for (hh = 0; hh < 2; hh++) {
      for (k = 0; k < NT; k++) {
        a0 = hh * PI + k * PI / NT; a1 = a0 + PI / NT; pp = new Path2D(); pp.arc(0, 0, R1, a0, a1); pp.arc(0, 0, R0, a1, a0, true); pp.closePath();
        tn = 186 + ((k * 5) % 3) * 9 + R() * 8;
        c.fillStyle = 'rgb(' + ((tn + 16) | 0) + ',' + ((tn - 22) | 0) + ',' + ((tn - 76) | 0) + ')'; c.fill(pp); c.strokeStyle = 'rgba(74,48,26,0.85)'; c.lineWidth = 1.6; c.stroke(pp);
        b.fillStyle = '#b0b0b0'; b.fill(pp); b.strokeStyle = '#3a3a3a'; b.lineWidth = 2.4; b.stroke(pp);
        if (k % 4 === 2) { var am = (a0 + a1) / 2, dl = 0.045, wv = R1 - R0; c.strokeStyle = '#8b4a22'; c.lineWidth = 5; c.lineJoin = 'miter'; c.beginPath();
          c.moveTo(Math.cos(am - dl) * (R0 + wv * 0.28), Math.sin(am - dl) * (R0 + wv * 0.28)); c.lineTo(Math.cos(am + dl) * (R0 + wv * 0.5), Math.sin(am + dl) * (R0 + wv * 0.5)); c.lineTo(Math.cos(am - dl) * (R0 + wv * 0.72), Math.sin(am - dl) * (R0 + wv * 0.72)); c.stroke(); }
      }
      // foot threshold (verdigris) and the brink at the head, where the roadway ends above its twin's foot
      a0 = hh * PI; c.strokeStyle = VERD; c.lineWidth = 6; c.beginPath(); c.moveTo(Math.cos(a0 + 0.016) * R0, Math.sin(a0 + 0.016) * R0); c.lineTo(Math.cos(a0 + 0.012) * R1, Math.sin(a0 + 0.012) * R1); c.stroke();
      a1 = a0 + PI; c.strokeStyle = '#fff6e2'; c.lineWidth = 3; c.beginPath(); c.moveTo(Math.cos(a1 - 0.008) * R0, Math.sin(a1 - 0.008) * R0); c.lineTo(Math.cos(a1 - 0.005) * R1, Math.sin(a1 - 0.005) * R1); c.stroke();
      c.strokeStyle = COPPER; c.lineWidth = 3; c.beginPath(); c.moveTo(Math.cos(a1 - 0.03) * R0, Math.sin(a1 - 0.03) * R0); c.lineTo(Math.cos(a1 - 0.02) * R1, Math.sin(a1 - 0.02) * R1); c.stroke();
    }
    for (k = 0; k < 6; k++) { c.strokeStyle = 'rgba(30,24,30,' + (0.22 - k * 0.035) + ')'; c.lineWidth = 4; c.beginPath(); c.arc(0, 0, R0 + 2 + k * 3.5, 0, TAU); c.stroke(); }      // shade against the spire wall
    c.strokeStyle = COPPER; c.lineWidth = 6; c.beginPath(); c.arc(0, 0, R1 - 3, 0, TAU); c.stroke();
    c.strokeStyle = '#ffe9c4'; c.lineWidth = 2; c.beginPath(); c.arc(0, 0, R1 - 1, 0, TAU); c.stroke();
    c.strokeStyle = DARK; c.lineWidth = 1.2; c.beginPath(); c.arc(0, 0, R1 - 6.6, 0, TAU); c.stroke();

    // ---- summit: pale marble, radial paving, the wind-rose
    c.fillStyle = '#d9d2c6'; c.beginPath(); c.arc(0, 0, R0, 0, TAU); c.fill(); b.fillStyle = '#909090'; b.beginPath(); b.arc(0, 0, R0, 0, TAU); b.fill();
    var RR = 80;
    for (k = 0; k < 3; k++) {
      var r0 = RR + k * (R0 - RR) / 3, r1 = r0 + (R0 - RR) / 3, nseg = 14 + k * 4;
      for (i = 0; i < nseg; i++) {
        a0 = i / nseg * TAU + k * 0.2; a1 = (i + 1) / nseg * TAU + k * 0.2; pp = new Path2D(); pp.arc(0, 0, r1, a0, a1); pp.arc(0, 0, r0, a1, a0, true); pp.closePath();
        tn = 196 + R() * 30; c.fillStyle = 'rgb(' + ((tn + 6) | 0) + ',' + ((tn + 1) | 0) + ',' + ((tn - 8) | 0) + ')'; c.fill(pp); c.strokeStyle = 'rgba(70,64,62,0.75)'; c.lineWidth = 1.3; c.stroke(pp);
        gv = (150 + R() * 40) | 0; b.fillStyle = 'rgb(' + gv + ',' + gv + ',' + gv + ')'; b.fill(pp); b.strokeStyle = '#303030'; b.lineWidth = 2.2; b.stroke(pp);
      }
    }
    c.fillStyle = '#39465a'; c.beginPath(); c.arc(0, 0, RR, 0, TAU); c.fill(); b.fillStyle = '#b4b4b4'; b.beginPath(); b.arc(0, 0, RR, 0, TAU); b.fill();
    c.strokeStyle = COPPER; c.lineWidth = 5; c.beginPath(); c.arc(0, 0, RR - 2, 0, TAU); c.stroke(); c.strokeStyle = VERD; c.lineWidth = 2.5; c.beginPath(); c.arc(0, 0, RR - 8, 0, TAU); c.stroke();
    for (i = 0; i < 32; i++) { var ta = i * TAU / 32; c.strokeStyle = '#d8c7a4'; c.lineWidth = i % 2 ? 1 : 2; c.beginPath(); c.moveTo(Math.cos(ta) * (RR - 16), Math.sin(ta) * (RR - 16)); c.lineTo(Math.cos(ta) * (RR - 10), Math.sin(ta) * (RR - 10)); c.stroke(); }
    [[16, 0.42, VERD_D, VERD], [8, 0.62, '#8b5327', COPPER], [4, 0.9, '#c9c1b2', '#f7f1e4']].forEach(function (d, li) {      // minor, diagonal, cardinal points
      for (i = 0; i < d[0]; i++) {
        var an = i * TAU / d[0] + (li === 0 ? TAU / 32 : li === 1 ? TAU / 8 : 0); if (li === 1 && i % 2) continue;
        var L = (RR - 12) * d[1], hw = (RR - 12) * (li === 2 ? 0.13 : 0.09), ca = Math.cos(an), sa = Math.sin(an);
        for (var hf = -1; hf <= 1; hf += 2) { c.beginPath(); c.moveTo(0, 0); c.lineTo(ca * L, sa * L); c.lineTo(ca * hw * 1.6 - sa * hw * hf, sa * hw * 1.6 + ca * hw * hf); c.closePath(); c.fillStyle = hf < 0 ? d[2] : d[3]; c.fill(); c.strokeStyle = 'rgba(20,22,30,0.7)'; c.lineWidth = 0.8; c.stroke(); }
      }
    });
    c.fillStyle = COPPER; c.beginPath(); c.arc(0, 0, 8, 0, TAU); c.fill();
    c.strokeStyle = VERD_D; c.lineWidth = 10; c.beginPath(); c.arc(0, 0, R0 - 5, 0, TAU); c.stroke();
    c.strokeStyle = VERD; c.lineWidth = 4; c.beginPath(); c.arc(0, 0, R0 - 7, 0, TAU); c.stroke();
    c.strokeStyle = '#fff6e2'; c.lineWidth = 2.4; c.beginPath(); c.arc(0, 0, R0 - 1.3, 0, TAU); c.stroke();
    b.strokeStyle = '#c0c0c0'; b.lineWidth = 10; b.beginPath(); b.arc(0, 0, R0 - 5, 0, TAU); b.stroke();

    // ---- tower tops: slate discs with a copper rim, a bridge threshold and the wind lifts' landing rings
    [-1, 1].forEach(function (sg) {
      var tz = sg * D.towerY, TRr = D.towerR;
      c.fillStyle = '#56637a'; c.beginPath(); c.arc(0, tz, TRr, 0, TAU); c.fill(); b.fillStyle = '#8a8a8a'; b.beginPath(); b.arc(0, tz, TRr, 0, TAU); b.fill();
      for (k = 0; k < 3; k++) { var q0 = 34 + k * 22, q1 = q0 + 22, ns = 8 + k * 4;
        for (i = 0; i < ns; i++) { a0 = i / ns * TAU + k * 0.3; a1 = (i + 1) / ns * TAU + k * 0.3; pp = new Path2D(); pp.arc(0, tz, q1, a0, a1); pp.arc(0, tz, q0, a1, a0, true); pp.closePath();
          tn = 80 + R() * 24; c.fillStyle = 'rgb(' + ((tn - 6) | 0) + ',' + ((tn + 8) | 0) + ',' + ((tn + 30) | 0) + ')'; c.fill(pp); c.strokeStyle = 'rgba(18,22,34,0.9)'; c.lineWidth = 1.5; c.stroke(pp); b.strokeStyle = '#2a2a2a'; b.lineWidth = 2.2; b.stroke(pp); } }
      c.fillStyle = '#3d485c'; c.beginPath(); c.arc(0, tz, 34, 0, TAU); c.fill(); c.strokeStyle = COPPER; c.lineWidth = 3; c.stroke(); gust(c, 0, tz, 24, VERD, 4);
      c.strokeStyle = COPPER; c.lineWidth = 8; c.beginPath(); c.arc(0, tz, TRr - 4, 0, TAU); c.stroke();
      c.strokeStyle = '#f0c08a'; c.lineWidth = 2.2; c.beginPath(); c.arc(0, tz, TRr - 1.2, 0, TAU); c.stroke();
      c.strokeStyle = DARK; c.lineWidth = 1.2; c.beginPath(); c.arc(0, tz, TRr - 8.5, 0, TAU); c.stroke();
      b.strokeStyle = '#c8c8c8'; b.lineWidth = 8; b.beginPath(); b.arc(0, tz, TRr - 4, 0, TAU); b.stroke();
    });
    ((MAP && MAP.pads) || []).forEach(function (pd) {      // landing rings + an arrow showing where you arrive from
      c.strokeStyle = 'rgba(150,235,250,0.85)'; c.lineWidth = 3; c.beginPath(); c.arc(pd.tx, pd.ty, 22, 0, TAU); c.stroke();
      c.setLineDash([6, 5]); c.lineWidth = 1.8; c.beginPath(); c.arc(pd.tx, pd.ty, 29, 0, TAU); c.stroke(); c.setLineDash([]);
      gust(c, pd.tx, pd.ty, 13, 'rgba(150,235,250,0.8)', 2.4);
    });
    ((MAP && MAP.decks) || []).forEach(function (dk) {     // thresholds where each bridge meets the summit and its tower
      var dx = dk.x1 - dk.x0, dy = dk.y1 - dk.y0, l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      [[dk.x0 - dx * 14, dk.y0 - dy * 14], [dk.x1 + dx * 14, dk.y1 + dy * 14]].forEach(function (e) {
        c.save(); c.translate(e[0], e[1]); c.rotate(Math.atan2(dy, dx)); c.fillStyle = COPPER; c.fillRect(-10, -dk.w, 20, dk.w * 2); c.fillStyle = '#ffe9c4'; c.fillRect(-10, -dk.w, 20, 2); c.fillRect(-10, dk.w - 2, 20, 2);
        c.fillStyle = VERD_D; for (k = -3; k <= 3; k++) c.fillRect(-6, k * 12 - 2, 12, 4); c.restore(); });
    });

    // ---- weathering: cracks, grit
    for (i = 0; i < 70; i++) {
      var px = (R() * 2 - 1) * (RX - 20), py = (R() * 2 - 1) * (RX - 20); if (hAt(px, py) !== 0) continue;
      var dir = R() * TAU, steps = 6 + (R() * 12) | 0, path = new Path2D(); path.moveTo(px, py);
      for (k = 0; k < steps; k++) { dir += (R() - 0.5) * 1.3; px += Math.cos(dir) * (6 + R() * 12); py += Math.sin(dir) * (6 + R() * 12); path.lineTo(px, py); }
      c.lineJoin = 'round'; c.strokeStyle = 'rgba(34,32,38,0.7)'; c.lineWidth = 0.9 + R() * 0.8; c.stroke(path); b.strokeStyle = '#1e1e1e'; b.lineWidth = 2.2; b.stroke(path);
    }
    for (i = 0; i < 2200; i++) { c.fillStyle = R() < 0.5 ? 'rgba(255,250,240,' + (0.10 + R() * 0.2) + ')' : 'rgba(30,30,40,' + (0.12 + R() * 0.2) + ')'; var ds = 0.6 + R() * 1.8; c.fillRect((R() * 2 - 1) * FH, (R() * 2 - 1) * FH, ds, ds); }
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 0.16; c.globalCompositeOperation = 'overlay'; var nz = noiseCanvas(256, 11, 4); c.fillStyle = c.createPattern(nz, 'repeat'); c.fillRect(0, 0, W, W); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    return { map: mkTex(cv, true, false), nrm: mkTex(normalFromHeight(bv, 2.2, false), false, false), detail: mkTex(nz, false, true), detN: mkTex(normalFromHeight(noiseCanvas(256, 23, 5), 1.4, true), false, true) };
  }

  // ------------------------------------------------------------------ materials / shader patches
  var U = { focus: { value: null }, time: { value: 0 }, cam: { value: null }, fade: { value: null }, noFade: { value: null }, tStone: { value: null }, tStoneN: { value: null }, tDetail: { value: null }, tNrm: { value: null }, tDetN: { value: null }, nrmK: { value: 1 }, px: { value: 800 }, padOn: { value: null }, sun: { value: null } };
  var FADE_GLSL = [
    'uniform vec2 uFade; uniform vec3 uCam;',
    'float aDither(){ return fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(0.06711056,0.00583715)))); }',
    'void camFade(vec3 wp){ if(uFade.y>0.0){ float dc=distance(uCam, wp); if(dc<uFade.y && dc<mix(uFade.x,uFade.y,aDither())) discard; } }'
  ].join('\n');
  var NOISE_GLSL = [
    'float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }',
    'float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x), mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),f.x), f.y); }',
    'float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<5;i++){ s+=a*noise(p); p=p*2.03+vec2(17.3,9.1); a*=0.5; } return s; }',
    // colour of the cloud sea at the horizon, by how far round toward the sunrise we look (shared by the sky and the cloud deck)
    'vec3 seaHaze(float gv){ return mix(vec3(0.66,0.68,0.84),vec3(1.0,0.82,0.70),gv); }'
  ].join('\n');
  /* anything tall standing between the camera and the followed character is dithered away inside a cone round the sight line */
  var CUT_GLSL = [
    'uniform vec4 uFocus;',
    'void focusCut(vec3 wp){ if(uFocus.w>0.5 && wp.y>uFocus.y-34.0){ vec3 cf=uFocus.xyz-uCam; float L=length(cf); vec3 dir=cf/L; vec3 w=wp-uCam; float al=dot(w,dir);',
    '  if(al>0.0 && al<L-24.0){ float d=length(w-dir*al); float rad=26.0+70.0*al/L; float e=d/rad; if(e<1.0 && aDither()>mix(0.14,1.0,smoothstep(0.55,1.0,e))) discard; } } }'
  ].join('\n');
  function patchStone(mat, fadeUniform, key, cut) {
    mat.onBeforeCompile = function (sh) {
      if (cut) sh.uniforms.uFocus = U.focus;
      sh.uniforms.tStone = U.tStone; sh.uniforms.tStoneN = U.tStoneN; sh.uniforms.uFade = fadeUniform; sh.uniforms.uCam = U.cam;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aFx;\nvarying vec3 vWP; varying vec3 vWN; varying vec4 vFx;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP=(modelMatrix*vec4(transformed,1.0)).xyz; vWN=normalize(mat3(modelMatrix)*objectNormal); vFx=aFx;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tStone; uniform sampler2D tStoneN;\nvarying vec3 vWP; varying vec3 vWN; varying vec4 vFx;\n' + FADE_GLSL + (cut ? '\n' + CUT_GLSL : ''))
        .replace('void main() {', 'void main() {\ncamFade(vWP);' + (cut ? ' focusCut(vWP);' : ''))
        .replace('#include <map_fragment>', [
          'vec3 bw=pow(abs(vWN),vec3(4.0)); bw/=(bw.x+bw.y+bw.z);',
          'const float SC=1.0/230.0;',
          'vec3 tri=texture2D(tStone,vWP.zy*SC).rgb*bw.x+texture2D(tStone,vWP.xz*SC).rgb*bw.y+texture2D(tStone,vWP.xy*SC).rgb*bw.z;',
          'float texAmt=step(0.9,vFx.a); float metalAmt=step(0.4,vFx.a)*(1.0-texAmt);',
          'diffuseColor.rgb*=mix(vec3(1.0),tri*1.55,texAmt);'
        ].join('\n'))
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(mix(0.62,0.36,metalAmt),clamp(0.50+tri.g*0.5,0.5,0.95),texAmt);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor=mix(0.0,0.45,metalAmt);')
        .replace('#include <normal_fragment_maps>', [
          '#include <normal_fragment_maps>',
          'if(texAmt>0.5){',
          '  vec2 nA=texture2D(tStoneN,vWP.zy*SC).xy*2.0-1.0; vec2 nB=texture2D(tStoneN,vWP.xz*SC).xy*2.0-1.0; vec2 nC=texture2D(tStoneN,vWP.xy*SC).xy*2.0-1.0;',
          '  vec3 wn=normalize(normalize(vWN)+(vec3(0.0,nA.y,nA.x)*bw.x+vec3(nB.x,0.0,nB.y)*bw.y+vec3(nC.x,nC.y,0.0)*bw.z)*0.8);',
          '  normal=normalize((viewMatrix*vec4(wn,0.0)).xyz);',
          '}'
        ].join('\n'))
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=vFx.rgb;');
    };
    mat.customProgramCacheKey = function () { return 'ae_stone_' + (key || '') + (cut ? '_cut' : ''); };
    return mat;
  }
  function patchCloth(mat) {      // pennants streaming in a steady wind (aFx: x = distance from the pole 0..1, y = phase, z = amplitude)
    mat.onBeforeCompile = function (sh) {
      sh.uniforms.uTime = U.time; sh.uniforms.uFade = U.fade; sh.uniforms.uCam = U.cam;
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPc;\n' + FADE_GLSL).replace('void main() {', 'void main() {\ncamFade(vWPc);');
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aFx; uniform float uTime; varying vec3 vWPc;')
        .replace('#include <begin_vertex>', [
          '#include <begin_vertex>',
          'float sw=(sin(uTime*7.5+aFx.y-aFx.x*8.0)+0.5*sin(uTime*12.7+aFx.y*1.7-aFx.x*15.0))*aFx.z*aFx.x;',
          'transformed+=objectNormal*sw; transformed.y+=(sin(uTime*5.1+aFx.y-aFx.x*5.0)*0.35-0.5*aFx.x)*aFx.z*aFx.x;',
          'vWPc=(modelMatrix*vec4(transformed,1.0)).xyz;'
        ].join('\n'));
    };
    mat.customProgramCacheKey = function () { return 'ae_cloth'; };
    return mat;
  }

  // ------------------------------------------------------------------ sky: dawn above the clouds
  var KEY_DIR = null;
  function buildSky(S) {
    var mat = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uSun: U.sun },
      vertexShader: 'varying vec3 vDir; void main(){ vDir=position; vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.0); gl_Position=p.xyww; }',
      fragmentShader: [
        'precision highp float;',
        'uniform float uTime; uniform vec3 uSun; varying vec3 vDir;',
        NOISE_GLSL,
        'void main(){',
        '  vec3 d=normalize(vDir); float h=d.y; float hh=max(h,0.0);',
        '  vec2 dxz=normalize(d.xz+vec2(1e-5)); vec2 sz=normalize(uSun.xz);',
        '  float gv=pow(clamp(dot(dxz,sz)*0.5+0.5,0.0,1.0),1.8);',
        '  vec3 zen=vec3(0.27,0.42,0.74);',
        '  vec3 mid=mix(vec3(0.58,0.62,0.86),vec3(0.94,0.70,0.72),gv);',
        '  vec3 hor=mix(vec3(0.80,0.74,0.86),vec3(1.0,0.86,0.66),gv);',
        '  vec3 col=mix(hor,mid,smoothstep(0.0,0.24,hh)); col=mix(col,zen,smoothstep(0.16,0.80,hh));',
        // the rising sun
        '  float sa=max(dot(d,normalize(uSun)),0.0);',
        '  col+=vec3(1.0,0.72,0.45)*pow(sa,10.0)*0.30+vec3(1.0,0.90,0.70)*pow(sa,90.0)*0.5+vec3(1.0,0.97,0.88)*smoothstep(0.9990,0.9996,sa);',
        // a few last stars toward the zenith on the night side
        '  vec3 sp=d*150.0; vec3 ip=floor(sp); float r=fract(sin(dot(ip,vec3(127.1,311.7,74.7)))*43758.5453);',
        '  col+=vec3(0.9,0.95,1.0)*step(0.985,r)*smoothstep(0.22,0.05,length(fract(sp)-0.5))*smoothstep(0.45,0.9,h)*(1.0-gv)*0.5;',
        // high wind-combed cirrus catching the first light
        '  vec2 cp=d.xz/(hh+0.14); vec2 cw=vec2(uTime*0.012,uTime*0.004);',
        '  float cl=fbm(vec2(cp.x*0.7+cp.y*0.5,cp.y*2.4-cp.x*0.9)+cw); float cl2=fbm(cp*4.0-cw*2.0);',
        '  float cm=smoothstep(0.48,0.78,cl*0.78+cl2*0.22)*smoothstep(0.03,0.16,h)*smoothstep(0.95,0.30,h);',
        '  vec3 cc=mix(vec3(0.90,0.80,0.92),vec3(1.0,0.80,0.62),gv)*(0.92+0.16*cl2);',
        '  col=mix(col,cc,cm*0.62);',
        // below the horizon: the cloud sea haze
        '  col=mix(col,seaHaze(gv),smoothstep(0.012,-0.03,h));',
        '  gl_FragColor=vec4(col,1.0);',
        '}'
      ].join('\n'),
      side: T3.BackSide, depthWrite: false, fog: false
    });
    var mesh = new T3.Mesh(new T3.SphereGeometry(6000, 32, 16), mat);
    mesh.frustumCulled = false; mesh.renderOrder = -10;
    S.scene.add(mesh); S.sky = mesh;

    // the cloud sea far below the parapet + a higher veil of drifting wisps outside the arena
    function deck(y, r0, r1, veil) {
      var g = new T3.RingGeometry(r0, r1, 48, 1); g.rotateX(-PI / 2);
      var m = new T3.ShaderMaterial({
        uniforms: { uTime: U.time, uSun: U.sun },
        vertexShader: 'varying vec3 vWP; void main(){ vec4 wp=modelMatrix*vec4(position,1.0); vWP=wp.xyz; gl_Position=projectionMatrix*viewMatrix*wp; }',
        fragmentShader: [
          'precision highp float; uniform float uTime; uniform vec3 uSun; varying vec3 vWP;', NOISE_GLSL,
          'void main(){',
          '  vec3 v=vWP-cameraPosition; float dist=length(v); vec2 dxz=normalize(v.xz+vec2(1e-5));',
          '  float gv=pow(clamp(dot(dxz,normalize(uSun.xz))*0.5+0.5,0.0,1.0),1.8);',
          '  vec2 p=vWP.xz*' + (veil ? '0.00085' : '0.00115') + '+vec2(uTime*' + (veil ? '0.020,0.007' : '0.008,0.003') + ');',
          '  float n=fbm(p); float n2=fbm(p*2.7+vec2(4.0,-uTime*0.01));',
          '  float puff=smoothstep(0.30,0.72,n*0.7+n2*0.3);',
          '  float lit=clamp((n-fbm(p+normalize(uSun.xz)*0.16))*3.2+0.5,0.0,1.0);',      // sun side of each billow
          '  vec3 shade=mix(vec3(0.40,0.45,0.70),vec3(0.66,0.50,0.66),gv);',
          '  vec3 top=mix(vec3(0.96,0.92,0.98),vec3(1.0,0.90,0.78),gv);',
          '  vec3 col=mix(shade,top,puff*(0.30+0.70*lit));',
          '  float f=1.0-exp(-dist*0.00024);',
          '  col=mix(col,seaHaze(gv),f*f);',
          veil ? '  float a=smoothstep(0.50,0.78,n*0.6+n2*0.4)*0.62*smoothstep(' + r0.toFixed(1) + ',' + (r0 + 500).toFixed(1) + ',length(vWP.xz))*(1.0-f*f); gl_FragColor=vec4(col+0.06,a);' : '  gl_FragColor=vec4(col,1.0);',
          '}'].join('\n'),
        fog: false, transparent: !!veil, depthWrite: !veil
      });
      var ms = new T3.Mesh(g, m); ms.position.y = y; ms.frustumCulled = false; ms.renderOrder = veil ? 2 : -5; S.scene.add(ms); return ms;
    }
    S.sea = deck(CLOUD_Y, 1, 13000, false);
    S.veil = deck(-150, 1250, 5200, true);
  }
  // distant peaks breaking through the cloud sea (one merged, flat-shaded mesh)
  function buildPeaks(S) {
    var R = rng(1907), pos = [], col = [], i, k, rock = lin(0x5f6488), rockD = lin(0x3f4466), snow = lin(0xf6e9e6), haze = lin(0xc9c4e4), tris = 0;
    function hsh(x, y, z) { var s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453; return s - Math.floor(s); }
    var defs = [[2900, 0.35, 620, 1150], [3500, 1.25, 800, 1500], [4300, 2.0, 1000, 1900], [3100, 2.9, 560, 980], [3900, 3.75, 900, 1700], [2700, 4.5, 500, 860], [4600, 5.2, 1100, 2100], [3300, 5.9, 640, 1250], [5200, 0.9, 1200, 2300], [5000, 3.3, 1100, 2000]];
    defs.forEach(function (d) {
      var g0 = new T3.ConeGeometry(d[2] * 1.5, d[3] * 1.15, 11, 6), g = g0.toNonIndexed(), P = g.attributes.position, cx = Math.cos(d[1]) * d[0] * 1.45, cz = Math.sin(d[1]) * d[0] * 1.45, y0 = CLOUD_Y - 260, lean = (R() - 0.5) * 0.3;
      for (i = 0; i < P.count; i++) {
        var HH = d[3] * 1.15, x = P.getX(i), y = P.getY(i) + HH / 2, z = P.getZ(i), f = y / HH, kx = Math.round(x), ky = Math.round(y), kz = Math.round(z);
        var j = (1 - f) * d[2] * 0.5; x += (hsh(kx, ky, kz) - 0.5) * j + lean * y; z += (hsh(kz, kx, ky) - 0.5) * j; y += (hsh(ky, kz, kx) - 0.5) * HH * 0.10 * (f < 0.98 && f > 0.02 ? 1 : 0);
        P.setXYZ(i, cx + x, y0 + y, cz + z);
      }
      for (i = 0; i < P.count; i += 3) {
        var ym = (P.getY(i) + P.getY(i + 1) + P.getY(i + 2)) / 3 - y0, ff = ym / (d[3] * 1.15), sn = sstep(0.44, 0.66, ff + (hsh(i, d[0], 1) - 0.5) * 0.25), hz = 1 - sstep(0.16, 0.34, ff);
        for (k = 0; k < 3; k++) { pos.push(P.getX(i + k), P.getY(i + k), P.getZ(i + k)); var sh2 = 0.85 + hsh(i, k, 2) * 0.1; var cr = (rockD.r + (rock.r - rockD.r) * ff + (snow.r - rock.r) * sn) * sh2, cgn = (rockD.g + (rock.g - rockD.g) * ff + (snow.g - rock.g) * sn) * sh2, cb = (rockD.b + (rock.b - rockD.b) * ff + (snow.b - rock.b) * sn) * sh2; col.push(cr + (haze.r - cr) * hz, cgn + (haze.g - cgn) * hz, cb + (haze.b - cb) * hz); }
        tris++;
      }
      g0.dispose(); g.dispose();
    });
    var bg = new T3.BufferGeometry(); bg.setAttribute('position', new T3.Float32BufferAttribute(pos, 3)); bg.setAttribute('color', new T3.Float32BufferAttribute(col, 3)); bg.computeVertexNormals();
    var mesh = new T3.Mesh(bg, new T3.MeshLambertMaterial({ vertexColors: true })); mesh.frustumCulled = false; S.scene.add(mesh); S.peaks = mesh; S.tris.peaks = tris;
  }

  // ------------------------------------------------------------------ colours
  var COL = {};
  function initColors() {
    COL.granite = lin(0xb4ada6); COL.graniteD = lin(0x8d8884); COL.slate = lin(0x566072); COL.slateD = lin(0x363d4c); COL.cliff = lin(0x4a5262); COL.cliffD = lin(0x2c313d);
    COL.copper = lin(0xb9713c); COL.copperL = lin(0xdc9a5c); COL.verd = lin(0x4fae98); COL.verdD = lin(0x2f7f72); COL.dark = lin(0x16181e); COL.rock = lin(0x4e5364); COL.rockD = lin(0x2e3242);
    COL.sand = lin(0xb98f5a); COL.sandC = lin(0x8a7460); COL.azure = lin(0x3f86d6); COL.crimson = lin(0xd04a36);
  }

  // ------------------------------------------------------------------ terrain: spire, helix roadway, towers, floor
  var STRATA = [0, 18, 64, 70, 132, 138, 200, 206, 254, 262, 272, 280];
  /* smooth-shaded quad: v[4] positions, n[4] normals (winding fixed from the first normal) */
  function sq4(B, v, n, cols, fx) {
    var a = v[0], b = v[1], d = v[3], e = v[2];
    var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = d[0] - a[0], wy = d[1] - a[1], wz = d[2] - a[2];
    var cx = uy * wz - uz * wy, cy = uz * wx - ux * wz, cz = ux * wy - uy * wx;
    if (cx * cx + cy * cy + cz * cz < 1e-6) { wx = e[0] - a[0]; wy = e[1] - a[1]; wz = e[2] - a[2]; cx = uy * wz - uz * wy; cy = uz * wx - ux * wz; cz = ux * wy - uy * wx; }
    var flip = (cx * n[0][0] + cy * n[0][1] + cz * n[0][2]) < 0; fx = fx || FX_STONE;
    for (var i = 0; i < 6; i++) { var j = QIX[i]; if (flip) j = QFL[j]; var p = v[j], nn = n[j], cc = cols[j];
      B.p.push(p[0], p[1], p[2]); B.n.push(nn[0], nn[1], nn[2]); B.u.push(QUV[j][0], QUV[j][1]); B.c.push(cc[0], cc[1], cc[2]); B.f.push(fx[0], fx[1], fx[2], fx[3]); }
  }
  function strataCol(col, colD, y, H, thin) { var k = (0.46 + 0.62 * Math.pow(clamp(y / H, 0, 1), 0.8)) * (thin ? 0.62 : 1), t = clamp(y / H, 0, 1); return [(colD.r + (col.r - colD.r) * t) * k, (colD.g + (col.g - colD.g) * t) * k, (colD.b + (col.b - colD.b) * t) * k]; }
  /* a vertical wall panel between two plan points, from (yb0, yt0) at the first to (yb1, yt1) at the second, cut into strata
     bands that darken with depth. n0/n1: outward normals at the two ends. trim: copper/verdigris band under the top edge. */
  function wallPanel(B, x0, z0, x1, z1, yb0, yt0, yb1, yt1, n0, n1, col, colD, trim) {
    var H = D.topZ, j, N0 = [n0[0], 0, n0[1]], N1 = [n1[0], 0, n1[1]];
    for (j = 0; j < STRATA.length - 1; j++) {
      var lo = STRATA[j], hi = STRATA[j + 1], l0 = clamp(lo, yb0, yt0), h0 = clamp(hi, yb0, yt0), l1 = clamp(lo, yb1, yt1), h1 = clamp(hi, yb1, yt1), thin = hi - lo < 9 && hi < 270;
      if (h0 - l0 < 1e-3 && h1 - l1 < 1e-3) continue;
      var cA = strataCol(col, colD, lo, H, thin), cB = strataCol(col, colD, hi, H, thin);
      if (h0 - l0 < 1e-3) sq4(B, [[x1, l1, z1], [x0, l0, z0], [x0, h0, z0], [x1, h1, z1]], [N1, N0, N0, N1], [cA, cA, cB, cB]);
      else sq4(B, [[x0, l0, z0], [x1, l1, z1], [x1, h1, z1], [x0, h0, z0]], [N0, N1, N1, N0], [cA, cA, cB, cB]);
    }
    if (trim) {
      var o = 0.5, a0 = Math.max(yb0, yt0 - 8), a1 = Math.max(yb1, yt1 - 8), m0 = Math.max(yb0, yt0 - 2.5), m1 = Math.max(yb1, yt1 - 2.5), cv = c3(trim[0]), cl = c3(trim[1], 1.2);
      if (yt0 - a0 > 0.2 || yt1 - a1 > 0.2) {
        var P = [[x0 + n0[0] * o, a0, z0 + n0[1] * o], [x1 + n1[0] * o, a1, z1 + n1[1] * o], [x1 + n1[0] * o, m1, z1 + n1[1] * o], [x0 + n0[0] * o, m0, z0 + n0[1] * o]];
        if (m0 - a0 < 1e-3) sq4(B, [P[1], P[0], P[3], P[2]], [N1, N0, N0, N1], [cv, cv, cv, cv], FX_METAL); else sq4(B, P, [N0, N1, N1, N0], [cv, cv, cv, cv], FX_METAL);
        var Q = [[P[3][0], m0, P[3][2]], [P[2][0], m1, P[2][2]], [P[2][0], yt1, P[2][2]], [P[3][0], yt0, P[3][2]]];
        if (yt0 - m0 < 1e-3) sq4(B, [Q[1], Q[0], Q[3], Q[2]], [N1, N0, N0, N1], [cl, cl, cl, cl], FX_METAL); else sq4(B, Q, [N0, N1, N1, N0], [cl, cl, cl, cl], FX_METAL);
      }
    }
  }
  function buildTerrain(S) {
    var F = new Batch(), B = S.bTer, W = [1, 1, 1], i, k, hx, H = D.topZ, R0 = D.topR, R1 = D.rampR, UP = [0, 1, 0], e = 0.02;
    function disc(cx, cz, r, n) { var y = hAt(cx, cz); for (i = 0; i < n; i++) { var a0 = i * TAU / n, a1 = (i + 1) * TAU / n; F.quad([[cx, y, cz], [cx + Math.cos(a0) * r, y, cz + Math.sin(a0) * r], [cx + Math.cos(a1) * r, y, cz + Math.sin(a1) * r], [cx + Math.cos(a1) * r, y, cz + Math.sin(a1) * r]], UP, [W, W, W, W]); } return y; }
    F.quad([[-WALL, 0, -WALL], [WALL, 0, -WALL], [WALL, 0, WALL], [-WALL, 0, WALL]], UP, [W, W, W, W]);      // ground
    disc(0, 0, R0, NS * 2);                                                                                 // summit
    // the double helix: two half-turn roadways; heights are sampled from height() just inside each end of every segment
    var RS = [R0, (R0 + R1) / 2, R1], da = PI / NS;
    function hA(a, r) { return hAt(Math.cos(a) * r, Math.sin(a) * r); }
    for (hx = 0; hx < 2; hx++) for (i = 0; i < NS; i++) {
      var a0 = hx * PI + i * da, a1 = a0 + da, rm = (R0 + R1) / 2, y0 = i === 0 ? hA(a0 + e, rm) - e * H / PI : hA(a0, rm), y1 = i === NS - 1 ? hA(a1 - e, rm) + e * H / PI : hA(a1, rm);
      var c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      for (k = 0; k < 2; k++) {
        var ra = RS[k], rb = RS[k + 1], g = H / (PI * (ra + rb) / 2), n0 = [g * s0, 1, -g * c0], n1 = [g * s1, 1, -g * c1];
        sq4(F, [[c0 * ra, y0, s0 * ra], [c0 * rb, y0, s0 * rb], [c1 * rb, y1, s1 * rb], [c1 * ra, y1, s1 * ra]], [n0, n0, n1, n1], [W, W, W, W]);
      }
      // the spire's core wall above the roadway, and the roadway's open outer cliff below it
      wallPanel(B, c0 * R0, s0 * R0, c1 * R0, s1 * R0, y0, H, y1, H, [c0, s0], [c1, s1], COL.cliff, COL.cliffD, [COL.verd, COL.copperL]);
      wallPanel(B, c0 * R1, s0 * R1, c1 * R1, s1 * R1, 0, y0, 0, y1, [c0, s0], [c1, s1], COL.sandC, COL.cliffD, [COL.copper, COL.copperL]);
    }
    // the two brinks: where the head of one roadway stands above the foot of its twin
    for (hx = 0; hx < 2; hx++) { var sg = hx ? -1 : 1, nz = [0, sg]; for (k = 0; k < 2; k++) wallPanel(B, sg * RS[k], 0, sg * RS[k + 1], 0, 0, H, 0, H, nz, nz, COL.cliff, COL.cliffD, [COL.verd, COL.copperL]); }
    // watch-towers: round granite drums, flared copper collar under the playable top
    var NTW = 40, TRr = D.towerR;
    [-1, 1].forEach(function (sgn) {
      var cz = sgn * D.towerY, top = disc(0, cz, TRr, NTW);
      for (i = 0; i < NTW; i++) { var b0 = i * TAU / NTW, b1 = (i + 1) * TAU / NTW, q0 = Math.cos(b0), t0 = Math.sin(b0), q1 = Math.cos(b1), t1 = Math.sin(b1);
        wallPanel(B, q0 * TRr, cz + t0 * TRr, q1 * TRr, cz + t1 * TRr, 0, top, 0, top, [q0, t0], [q1, t1], COL.granite, COL.slateD, null);
        var rf = TRr + 7, cc = c3(COL.copper), cl = c3(COL.copperL, 1.15), cv = c3(COL.verd);
        sq4(B, [[q0 * TRr, top - 30, cz + t0 * TRr], [q1 * TRr, top - 30, cz + t1 * TRr], [q1 * rf, top - 12, cz + t1 * rf], [q0 * rf, top - 12, cz + t0 * rf]], [[q0, -0.4, t0], [q1, -0.4, t1], [q1, -0.4, t1], [q0, -0.4, t0]], [cc, cc, cl, cl], FX_METAL);
        sq4(B, [[q0 * rf, top - 12, cz + t0 * rf], [q1 * rf, top - 12, cz + t1 * rf], [q1 * rf, top - 3, cz + t1 * rf], [q0 * rf, top - 3, cz + t0 * rf]], [[q0, 0, t0], [q1, 0, t1], [q1, 0, t1], [q0, 0, t0]], [cv, cv, cv, cv], FX_METAL);
        sq4(B, [[q0 * rf, top - 3, cz + t0 * rf], [q1 * rf, top - 3, cz + t1 * rf], [q1 * TRr, top - 0.05, cz + t1 * TRr], [q0 * TRr, top - 0.05, cz + t0 * TRr]], [[q0, 1, t0], [q1, 1, t1], [q1, 1, t1], [q0, 1, t0]], [cl, cl, cl, cl], FX_METAL);
      }
      for (i = 0; i < 6; i++) { var wa = i * TAU / 6 + 0.52; for (k = 0; k < 2; k++) B.add(box(9, 30, 3), M(Math.cos(wa) * (TRr - 0.6), 96 + k * 96, cz + Math.sin(wa) * (TRr - 0.6), PI / 2 - wa), COL.dark, { fx: FX_FLAT }); }      // arrow slits
    });
    // floor mesh
    var fg = F.build(), fp = fg.attributes.position, fu = fg.attributes.uv;
    for (i = 0; i < fp.count; i++) fu.setXY(i, fp.getX(i) / (FH * 2) + 0.5, 0.5 - fp.getZ(i) / (FH * 2));
    var ft = paintFloor(S.q); U.tDetail.value = ft.detail; U.tNrm.value = ft.nrm; U.tDetN.value = ft.detN;
    var fm = new T3.MeshStandardMaterial({ map: ft.map, roughness: 0.82, metalness: 0.02 });
    fm.onBeforeCompile = function (sh) {
      sh.uniforms.uFocus = U.focus; sh.uniforms.uCam = U.cam; sh.uniforms.tDetail = U.tDetail; sh.uniforms.uTime = U.time; sh.uniforms.tNrm = U.tNrm; sh.uniforms.tDetN = U.tDetN; sh.uniforms.uNrmK = U.nrmK;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vWPf; varying vec3 vNf; varying float vYf;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPf=(modelMatrix*vec4(transformed,1.0)).xz; vNf=normal; vYf=transformed.y;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tDetail; uniform sampler2D tNrm; uniform sampler2D tDetN; uniform float uNrmK; uniform float uTime; varying vec2 vWPf; varying vec3 vNf; varying float vYf;\nuniform vec3 uCam; uniform vec2 uFade;\nfloat aDither(){ return fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(0.06711056,0.00583715)))); }\n' + CUT_GLSL)
        .replace('void main() {', 'void main() {\nif(vYf>uFocus.y+60.0) focusCut(vec3(vWPf.x,vYf,vWPf.y));')
        .replace('#include <map_fragment>', [
          '#include <map_fragment>',
          'float d1=texture2D(tDetail,vWPf/61.0).g; float d2=texture2D(tDetail,vWPf/8.7).r; float d3=texture2D(tDetail,vWPf/263.0).r;',
          'diffuseColor.rgb*=(0.74+0.52*d1)*(0.84+0.32*d2)*(0.82+0.36*d3);',
          'float cs=texture2D(tDetail,vWPf/2300.0+vec2(uTime*0.006,uTime*0.0022)).r;',          // drifting cloud shadows
          'diffuseColor.rgb*=mix(0.80,1.05,smoothstep(0.36,0.62,cs));'
        ].join('\n'))
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=clamp(0.78+(d2-0.5)*0.30+(d1-0.5)*0.16,0.45,0.96);')
        .replace('#include <normal_fragment_maps>', [
          '#include <normal_fragment_maps>',
          'vec2 fuv=vec2(vWPf.x,-vWPf.y)/' + (FH * 2).toFixed(1) + '+0.5;',
          'vec2 tn=texture2D(tNrm,fuv).xy*2.0-1.0; vec2 dn=texture2D(tDetN,vWPf/41.0).xy*2.0-1.0; vec2 dn2=texture2D(tDetN,vWPf/9.3).xy*2.0-1.0;',
          'vec3 wn=normalize(normalize(vNf)+vec3((tn.x*1.2+dn.x*0.28+dn2.x*0.20)*uNrmK,0.0,(-tn.y*1.2+dn.y*0.28+dn2.y*0.20)*uNrmK));',
          'normal=normalize((viewMatrix*vec4(wn,0.0)).xyz);'
        ].join('\n'));
    };
    fm.customProgramCacheKey = function () { return 'ae_floor'; };
    var floor = new T3.Mesh(fg, fm); floor.receiveShadow = true; S.scene.add(floor); S.floor = floor; S.mat.floor = fm; S.tris.floor = F.tris();
  }

  // ------------------------------------------------------------------ sky-bridges (map.decks): slab + slender arch ribs, open sides
  function buildDecks(S) {
    var dks = (MAP && MAP.decks) || [], B = new Batch(), k, sgn;
    S.decks = [];
    dks.forEach(function (dk) {
      var dx = dk.x1 - dk.x0, dz = dk.y1 - dk.y0, L = Math.hypot(dx, dz) || 1, m = M((dk.x0 + dk.x1) / 2, 0, (dk.y0 + dk.y1) / 2, Math.atan2(dx, dz)), w = dk.w, z = dk.z, n = 14;
      B.add(box(w * 2, 9, L), mul(m, M(0, z - 4.5, 0)), COL.granite, { ao: [z - 9, z, 0.7] });                                   // the deck slab (top = the walkway)
      B.add(box(w * 2 - 22, 0.5, L - 4), mul(m, M(0, z + 0.2, 0)), COL.slate, {});                                              // slate runner
      for (k = 0; k < Math.floor(L / 54); k++) B.add(box(w * 2 - 22, 0.5, 3), mul(m, M(0, z + 0.4, -L / 2 + 27 + k * 54)), COL.copper, { fx: FX_METAL });
      for (sgn = -1; sgn <= 1; sgn += 2) {
        B.add(box(5, 3, L), mul(m, M(sgn * (w - 2.5), z + 1.4, 0)), COL.copperL, { fx: FX_METAL });                             // ankle-high copper kerb (open sides)
        B.add(box(3, 7, L), mul(m, M(sgn * (w + 0.6), z - 3.5, 0)), COL.verd, { fx: FX_METAL });
        for (k = 0; k < n; k++) {                                                                                               // a shallow arch rib well above the roadway
          var u0 = k / n, u1 = (k + 1) / n, ya = z - 36 + 22 * (1 - (2 * u0 - 1) * (2 * u0 - 1)), yb = z - 36 + 22 * (1 - (2 * u1 - 1) * (2 * u1 - 1)), za = (u0 - 0.5) * L, zb = (u1 - 0.5) * L, sl = Math.hypot(zb - za, yb - ya);
          B.add(box(5, 6, sl + 1), mul(m, M(sgn * (w - 9), (ya + yb) / 2, (za + zb) / 2, 0, -Math.atan2(yb - ya, zb - za))), COL.copper, { fx: FX_METAL });
          if (k > 0 && k % 2 === 0 && z - 9 - ya > 3) B.add(box(2.4, z - 9 - ya, 2.4), mul(m, M(sgn * (w - 9), (z - 9 + ya) / 2, za)), COL.verd, { fx: FX_METAL });
        }
      }
      for (k = 0; k < 3; k++) {      // storm lanterns hanging in the void under the span
        var zl = (k - 1) * L * 0.22, len = 26 + (k === 1 ? 18 : 0);
        B.add(box(1.2, len, 1.2), mul(m, M(0, z - 9 - len / 2, zl)), COL.copper, { fx: FX_METAL });
        B.add(cyl(5, 3.4, 9, 6), mul(m, M(0, z - 9 - len - 4.5, zl)), 0x000000, { fx: glowFx(0xffd9a0, 1.6) });
        B.add(cyl(0.3, 6.5, 5, 6), mul(m, M(0, z - 9 - len + 2, zl)), COL.verd, { fx: FX_METAL });
      }
      S.decks.push(dk);
    });
    if (!dks.length) return;
    S.mat.deck = patchStone(new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.04 }), U.noFade, 'deck', true);
    var mesh = new T3.Mesh(B.build(), S.mat.deck); mesh.castShadow = true; mesh.receiveShadow = true; S.scene.add(mesh); S.deckMesh = mesh; S.tris.decks = B.tris();
  }

  // ------------------------------------------------------------------ parapet, posts, pennants, corner turrets, the rock below
  function addFlag(Bc, x, y, z, w, h, kind, phase, amp) {      // pennant streaming toward +X from a pole at (x, z); top edge at y
    var g = new T3.PlaneGeometry(w, h, 8, 2); g.translate(w / 2, -h / 2, 0);
    Bc.add(g, M(x, y, z, -0.35), 0xffffff, { uv: [0, 1 - (kind + 1) / 3, 1, 1 - kind / 3], sway: { len: w, phase: phase, amp: amp } }); g.dispose();
  }
  function buildParapet(S) {
    var B = S.bCast, Bc = S.bCloth, s, i, R = rng(606), k;
    var wc = c3(COL.granite), wd = c3(COL.graniteD, 0.62), vd = c3(COL.verd), cp = c3(COL.copperL);
    function band(e0, y0, e1, y1, c0, c1, fx) {
      ring(B, e0, y0, e1, y1, c0, c1, { sides: [1, 3], fx: fx });
      ring(B, e0, y0, e1, y1, c0, c1, { sides: [0, 2], t: [null, -GATE_HW], fx: fx }); ring(B, e0, y0, e1, y1, c0, c1, { sides: [0, 2], t: [GATE_HW, null], fx: fx });
    }
    band(WALL, 0, WALL, PH - 7, wd, wc);                                           // inner face (darker at the foot)
    band(WALL - 1.5, PH - 7, WALL - 1.5, PH, vd, vd, FX_METAL);                    // verdigris coping
    band(WALL - 1.5, PH, WALL + PT, PH, cp, c3(COL.copper), FX_METAL);             // coping top
    ring(B, WALL + PT, PH, WALL + PT, -40, wc, c3(COL.rock, 0.8));                 // outer face
    ring(B, WALL + PT, -40, WALL + 95, CLOUD_Y + 70, c3(COL.rock, 0.9), c3(COL.rockD), { fx: FX_FLAT });     // the summit rock falling away into the cloud
    ring(B, WALL + 95, CLOUD_Y + 70, WALL + 230, CLOUD_Y - 200, c3(COL.rockD), c3(COL.rockD, 0.7), { fx: FX_FLAT });
    for (s = 0; s < 4; s++) {
      for (i = 0; i < 20; i++) {      // crags and buttresses breaking up the rock below the parapet
        var t = -860 + i * 90 + (R() - 0.5) * 70, dd = 6 + R() * 80, yy = -40 - dd * 2.3, hh = 110 + R() * 190, rr = 40 + R() * 60;
        B.add(cyl(0.25, 1, 1, 5), mul(frame(s, WALL + PT + dd, t, 0), M(0, Math.min(yy + hh * 0.7, -14 - R() * 50) - hh / 2, 0, R() * 6, (R() - 0.5) * 0.3, (R() - 0.5) * 0.3, rr, hh, rr)), COL.rock, { jit: 0.28, R: R, fx: FX_FLAT, ao: [CLOUD_Y, -40, 0.55] });
      }
      var io = { inOnly: true, outDir: SN[s] };
      for (i = -4; i <= 4; i++) {    // parapet posts with copper caps; every other one flies a pennant
        if (s % 2 === 0 && i === 0) continue;
        var tp = i * 205 - (i > 0 ? 0 : 0), fr = frame(s, WALL + PT / 2 - 1, tp, 0), p = sp(s, WALL + PT / 2 - 1, tp, 0);
        B.add(box(30, PH + 16, 28), mul(fr, M(0, (PH + 16) / 2, 0)), COL.granite, { ao: [0, 30, 0.6] });
        B.add(box(34, 4, 32), mul(fr, M(0, PH + 18, 0)), COL.verd, { fx: FX_METAL });
        B.add(cyl(0.1, 22, 18, 4), mul(fr, M(0, PH + 29, 0, PI / 4)), COL.copper, { fx: FX_METAL });
        if ((i + 4) % 2 === 1) {
          B.add(cyl(1.6, 2.2, 150, 5), M(p[0], PH + 110, p[2]), COL.copper, { fx: FX_METAL });
          B.add(sph(4, 6, 4), M(p[0], PH + 187, p[2]), COL.copperL, { fx: FX_METAL });
          addFlag(Bc, p[0], PH + 182, p[2], 96, 34, Math.abs(p[0]) < 500 ? 2 : p[0] < 0 ? 0 : 1, R() * 6, 5);
        }
      }
    }
    // corner turrets with copper spires and long pennants
    for (s = 0; s < 4; s++) {
      var sx = s & 1 ? 1 : -1, sz = s & 2 ? 1 : -1, cx = sx * (WALL + 14), cz = sz * (WALL + 14);
      B.add(cyl(46, 52, 150, 10), M(cx, 45, cz), COL.granite, { ao: [-30, 60, 0.6] });
      B.add(cyl(54, 46, 12, 10), M(cx, 126, cz), COL.graniteD);
      B.add(cyl(55, 55, 7, 10), M(cx, 135.5, cz), COL.verd, { fx: FX_METAL });
      for (k = 0; k < 10; k += 2) { var a = k * TAU / 10 + 0.3; B.add(box(18, 16, 9), M(cx + Math.sin(a) * 49, 147, cz + Math.cos(a) * 49, a), COL.granite); }
      B.add(cyl(0.1, 40, 96, 10), M(cx, 187, cz), COL.verd, { fx: FX_METAL, ao: [139, 235, 0.7] });
      B.add(cyl(1.8, 2.6, 110, 5), M(cx, 285, cz), COL.copper, { fx: FX_METAL });
      addFlag(Bc, cx, 338, cz, 150, 44, 2, s * 1.7, 7);
    }
  }
  // gate towers + sinking copper lattice (driven by state.gate) + the landing outside
  function buildGate(S, s) {
    var B = S.bCast, Bc = S.bCloth, team = s === 2 ? 0 : 1, fr = frame(s, WALL, 0, 0), k, tcol = team ? COL.crimson : COL.azure, thex = team ? 0xff5a4a : 0x4aa3ff;
    [-1, 1].forEach(function (sg) {
      var ft = mul(fr, M(sg * (GATE_HW + 26), 0, -8));
      B.add(box(52, 190, 50), mul(ft, M(0, 75, 0)), COL.granite, { ao: [-20, 50, 0.6] });
      B.add(box(58, 8, 56), mul(ft, M(0, 174, 0)), COL.verd, { fx: FX_METAL });
      B.add(cyl(0.1, 40, 60, 4), mul(ft, M(0, 208, 0, PI / 4)), COL.copper, { fx: FX_METAL });
      B.add(box(8, 96, 2), mul(ft, M(0, 100, 25.6)), tcol, { fx: glowFx(thex, 0.35) });
      B.add(cyl(1.6, 2.2, 80, 5), mul(ft, M(0, 276, 0)), COL.copper, { fx: FX_METAL });
      _v.set(0, 312, 0).applyMatrix4(ft); addFlag(Bc, _v.x, _v.y, _v.z, 110, 38, team, sg * 2 + s, 6);
      B.add(box(10, 30, 150), mul(ft, M(-sg * 21, 15, -100)), COL.granite);       // landing side walls
    });
    B.add(box(GATE_HW * 2 + 104, 30, 190), mul(fr, M(0, -15.2, -95)), COL.graniteD);      // landing slab outside the gate
    var Pb = new Batch(), ir = { fx: FX_METAL };
    for (k = -4; k <= 4; k++) Pb.add(box(4.5, GATE_H, 4.5), mul(fr, M(k * 14.2, GATE_H / 2, -6)), COL.copper, ir);
    for (k = 0; k < 4; k++) Pb.add(box(GATE_HW * 2, 4.5, 3.4), mul(fr, M(0, 12 + k * 20, -6)), COL.verd, ir);
    Pb.add(box(GATE_HW * 2, 6, 6), mul(fr, M(0, GATE_H, -6)), COL.copperL, ir);
    Pb.add(box(26, 26, 2), mul(fr, M(0, 46, -3.4, 0, 0, PI / 4)), tcol, { fx: glowFx(thex, 0.3) });
    var pm = new T3.Mesh(Pb.build(), S.mat.stone); pm.castShadow = true; S.scene.add(pm); S.gates.push(pm); S.tris.gates = (S.tris.gates || 0) + Pb.tris();
    // the pen line across the arena at x = ±penX: a shimmering wind curtain that drops when the gates open
    var penX = (MAP && MAP.penX) || 640, px = (s === 2 ? -1 : 1) * penX, cg = new T3.PlaneGeometry(RX * 2, 120, 1, 1); cg.rotateY(PI / 2); cg.translate(px, 60, 0);
    var cm = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uA: { value: 1 }, uCol: { value: lin(thex) } },
      vertexShader: 'varying vec2 vU; void main(){ vU=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: 'precision highp float; uniform float uTime; uniform float uA; uniform vec3 uCol; varying vec2 vU; void main(){ float s=0.5+0.5*sin(vU.x*420.0+sin(vU.y*9.0+uTime*3.0)*2.0); float a=(0.16+0.34*s*s)*pow(1.0-vU.y,1.2)+0.5*smoothstep(0.05,0.0,vU.y); gl_FragColor=vec4(uCol*1.3+0.25,a*uA); }',
      transparent: true, depthWrite: false, side: T3.DoubleSide, fog: false
    });
    var cmesh = new T3.Mesh(cg, cm); cmesh.renderOrder = 6; S.scene.add(cmesh); S.curtains.push(cmesh);
  }

  // ------------------------------------------------------------------ storm pylons (risers): one geometry, origin at the base
  function buildPylonGeo(r, h) {
    var B = new Batch(), k, rd = Math.min(r - 5, 39), H = h - 34;       // H: top of the stone drum
    B.add(cyl(rd + 2, rd + 3, 16, 14), M(0, 8, 0), COL.graniteD, { ao: [0, 16, 0.65] });
    B.add(cyl(rd, rd + 2, H - 16, 14), M(0, 16 + (H - 16) / 2, 0), COL.granite, { ao: [10, 110, 0.74] });
    for (k = 0; k < 3; k++) { var y = 46 + k * (H - 70) / 2; B.add(cyl(rd + 3.4, rd + 3.4, 7, 14), M(0, y, 0), k === 1 ? COL.copper : COL.verd, { fx: FX_METAL }); }
    for (k = 0; k < 6; k++) { var a = k * TAU / 6; B.add(box(5, H - 96, 2), M(Math.sin(a) * (rd + 1.6), 46 + (H - 70) / 2, Math.cos(a) * (rd + 1.6), a), COL.slate, {}); }       // carved flutes
    B.add(cyl(r - 1, rd + 1, 14, 14), M(0, H + 7, 0), COL.copper, { fx: FX_METAL });           // flared copper cap
    B.add(cyl(r - 1, r - 1, 12, 14), M(0, H + 20, 0), COL.verd, { fx: FX_METAL });
    B.add(cyl(r - 2, r - 1, 8, 14), M(0, H + 30, 0), COL.copperL, { fx: FX_METAL });
    for (k = 0; k < 8; k++) B.add(box(3, 0.5, r - 16), M(Math.sin(k * TAU / 8) * (r + 7) / 2, h + 0.15, Math.cos(k * TAU / 8) * (r + 7) / 2, k * TAU / 8), COL.verdD, { fx: FX_METAL });
    B.add(cyl(r - 5, r - 5, 0.5, 20, true), M(0, h + 0.1, 0), COL.verdD, { fx: FX_METAL });           // lid — its flat top (y = h) sits flush in the socket when sunk
    B.add(cyl(11, 11, 0.6, 10), M(0, h + 0.1, 0), COL.dark, { fx: FX_FLAT });
    return B;
  }
  function buildRodGeo() {      // telescoping lightning rod (origin at its foot), hidden inside the drum while the pylon is down
    var B = new Batch(), k;
    B.add(cyl(2.4, 4.2, 44, 6), M(0, 22, 0), COL.copper, { fx: FX_METAL });
    B.add(cyl(8, 8, 3, 8), M(0, 16, 0), COL.verd, { fx: FX_METAL });
    B.add(sph(6.5, 8, 6), M(0, 48, 0), COL.copperL, { fx: [0.10, 0.16, 0.22, 0.5] });
    for (k = 0; k < 3; k++) { var a = k * TAU / 3; B.add(cyl(0.3, 1.6, 22, 4), M(Math.sin(a) * 7, 40, Math.cos(a) * 7, a, 0.5), COL.copperL, { fx: FX_METAL }); }
    B.add(cyl(0.2, 1.8, 20, 4), M(0, 64, 0), COL.copperL, { fx: FX_METAL });
    return B;
  }
  function buildPylons(S) {
    var obs = (MAP && MAP.obstacles) || [], pb = null, rb = buildRodGeo(), rg = rb.build(), geos = {};
    var arcMat = new T3.ShaderMaterial({
      uniforms: { uTime: U.time },
      vertexShader: 'varying vec2 vU; varying float vS; void main(){ vU=uv; vec4 c=modelMatrix*instanceMatrix*vec4(0.0,0.0,0.0,1.0); vS=fract(sin(dot(c.xz,vec2(12.9898,78.233)))*43758.5453); gl_Position=projectionMatrix*viewMatrix*modelMatrix*instanceMatrix*vec4(position,1.0); }',
      fragmentShader: ['precision highp float; uniform float uTime; varying vec2 vU; varying float vS;', NOISE_GLSL,
        'void main(){ float a=0.0; float y=1.0-vU.y;',                         // y: 0 at the rod tip → 1 at the cap rim
        '  for(int i=0;i<3;i++){ float fi=float(i); float tk=floor(uTime*(9.0+fi*3.0)+vS*40.0+fi*7.0); float on=step(0.45,hash(vec2(tk,fi+vS*9.0)));',
        '    float ex=(hash(vec2(tk*1.3,fi+2.0))-0.5)*0.86; float px=0.5+ex*y+(noise(vec2(y*7.0+tk,fi*5.0))-0.5)*0.22*sin(y*3.1416);',
        '    float d=abs(vU.x-px); a+=on*(smoothstep(0.035,0.0,d)+0.35*smoothstep(0.12,0.0,d))*smoothstep(1.0,0.9,y); }',
        '  float core=exp(-length(vec2(vU.x-0.5,(vU.y-0.86)*0.8))*14.0)*(0.6+0.4*sin(uTime*31.0+vS*9.0));',
        '  vec3 col=vec3(0.55,0.80,1.0)*a+vec3(0.8,0.92,1.0)*core; float al=clamp(a+core,0.0,1.0); if(al<0.02) discard; gl_FragColor=vec4(col*1.4+al*0.3,al); }'].join('\n'),
      transparent: true, depthWrite: false, side: T3.DoubleSide, fog: false
    });
    var ag = new T3.PlaneGeometry(84, 62); ag.translate(0, 31, 0); var ag2 = ag.clone(); ag2.rotateY(PI / 2);
    var arcGeo = new T3.BufferGeometry(), ap = [], au = [];
    [ag, ag2].forEach(function (g) { var n = g.toNonIndexed(); for (var i = 0; i < n.attributes.position.count; i++) { ap.push(n.attributes.position.getX(i), n.attributes.position.getY(i), n.attributes.position.getZ(i)); au.push(n.attributes.uv.getX(i), n.attributes.uv.getY(i)); } n.dispose(); g.dispose(); });
    arcGeo.setAttribute('position', new T3.Float32BufferAttribute(ap, 3)); arcGeo.setAttribute('uv', new T3.Float32BufferAttribute(au, 2));
    var arcs = new T3.InstancedMesh(arcGeo, arcMat, Math.max(1, obs.length)); arcs.frustumCulled = false; arcs.renderOrder = 7; S.scene.add(arcs); S.arcs = arcs;
    var glowGeo = new T3.RingGeometry(0.2, 1.55, 40, 1); glowGeo.rotateX(-PI / 2);
    S.tris.pylons = 0;
    obs.forEach(function (ob, idx) {
      var base = ob.base != null ? ob.base : hAt(ob.x, ob.y), key = ob.r + '_' + ob.h;
      if (!geos[key]) { pb = buildPylonGeo(ob.r, ob.h); geos[key] = { g: pb.build(), n: pb.tris() }; }
      var m = patchStone(new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.04 }), U.noFade, 'pylon');
      var mesh = new T3.Mesh(geos[key].g, m); mesh.castShadow = true; mesh.receiveShadow = true; S.scene.add(mesh);
      var rod = new T3.Mesh(rg, S.mat.prop); rod.castShadow = true; S.scene.add(rod);
      var gm = new T3.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, blending: T3.AdditiveBlending, depthWrite: false, fog: false });
      var gl = new T3.Mesh(glowGeo, gm); gl.position.set(ob.x, base + 1.4, ob.y); gl.scale.setScalar(ob.r); gl.visible = false; gl.renderOrder = 4; S.scene.add(gl);
      S.pillars.push({ mesh: mesh, mat: m, rod: rod, glow: gl, ob: ob, op: 1, base: base, idx: idx, k: -1 });
      S.tris.pylons += geos[key].n + rb.tris();
    });
  }

  // ------------------------------------------------------------------ wind lifts (launch pads)
  function buildPads(S) {
    var pads = (MAP && MAP.pads) || [], B = S.bCast, k;
    S.pads = [];
    var dg = new T3.PlaneGeometry(2, 2); dg.rotateX(-PI / 2);
    var ug = new T3.CylinderGeometry(0.62, 0.9, 1, 28, 1, true); ug.translate(0, 0.5, 0);
    pads.forEach(function (pd, idx) {
      var base = G.devZ ? G.devZ(pd) : hAt(pd.x, pd.y), r = pd.r, top = pd.tz != null ? pd.tz : hAt(pd.tx, pd.ty);
      // ring of carved vanes round the rim (low, slanted like turbine blades) on a kerb
      for (k = 0; k < 10; k++) {
        var a = k * TAU / 10, vx = pd.x + Math.sin(a) * (r + 6), vz = pd.y + Math.cos(a) * (r + 6);
        B.add(box(3.2, 12, 20), M(vx, base + 6, vz, a + 1.0, 0.16), COL.verd, { fx: FX_METAL, ao: [base, base + 12, 0.6] });
        B.add(box(4.2, 2.2, 21), M(vx, base + 12.6, vz, a + 1.0, 0.16), COL.copperL, { fx: FX_METAL });
      }
      var u = { uTime: U.time, uReady: { value: 1 }, uProg: { value: 1 } };
      var dm = new T3.ShaderMaterial({
        uniforms: u,
        vertexShader: 'varying vec2 vU; void main(){ vU=position.xz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
        fragmentShader: ['precision highp float; uniform float uTime; uniform float uReady; uniform float uProg; varying vec2 vU;',
          'void main(){ float r=length(vU); float an=atan(vU.x,-vU.y)/6.2831853+0.5;',
          '  float ringM=smoothstep(0.085,0.06,abs(r-0.86));',
          // READY: bright spinning swirl + pulsing rim
          '  float sw=pow(0.5+0.5*sin(an*18.85+r*10.0-uTime*5.0),2.0)*smoothstep(0.50,0.22,r)*smoothstep(0.02,0.12,r);',
          '  float pulse=0.75+0.25*sin(uTime*4.0);',
          '  vec3 cR=vec3(0.55,0.95,1.0)*(ringM*pulse*1.1+sw*0.75)+vec3(1.0)*smoothstep(0.02,0.0,abs(r-0.86))*0.6; float aR=clamp(ringM*0.95+sw*0.6,0.0,1.0);',
          // RECHARGING: dark track with a pale arc filling clockwise over the cooldown
          '  float a4=fract(an*4.0); float seg=smoothstep(0.0,0.03,a4)*smoothstep(1.0,0.97,a4);',      // four segments fill together, so the progress reads from any side
          '  float fill=step(a4,uProg)*seg; float tick=smoothstep(0.035,0.0,abs(a4-uProg))*ringM*seg;',
          '  vec3 cC=mix(vec3(0.02,0.03,0.05),vec3(0.78,0.97,1.0),fill)*ringM+vec3(1.0,0.95,0.8)*tick; float aC=max(ringM*mix(0.85,0.95,fill),0.6*smoothstep(0.50,0.44,r));',
          '  vec3 col=mix(cC,cR,uReady); float al=mix(aC,aR,uReady); if(al<0.01) discard; gl_FragColor=vec4(col,al); }'].join('\n'),
        transparent: true, depthWrite: false, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
      });
      var disc = new T3.Mesh(dg, dm); disc.position.set(pd.x, base + 1.0, pd.y); disc.scale.set(r + 30, 1, r + 30); disc.renderOrder = 3; S.scene.add(disc);
      var um = new T3.ShaderMaterial({
        uniforms: u,
        vertexShader: 'varying vec2 vU; void main(){ vU=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
        fragmentShader: ['precision highp float; uniform float uTime; uniform float uReady; varying vec2 vU;',
          'void main(){ float s1=pow(0.5+0.5*sin(vU.x*18.85+vU.y*16.0-uTime*6.5),3.5); float s2=pow(0.5+0.5*sin(vU.x*31.4-vU.y*9.0+uTime*4.0+1.7),10.0)*0.5;',
          '  float env=smoothstep(0.0,0.05,vU.y)*pow(1.0-vU.y,0.75); float a=min(1.0,(s1+s2)*env*1.3+0.20*env)*uReady; if(a<0.01) discard;',
          '  gl_FragColor=vec4(mix(vec3(0.70,0.96,1.0),vec3(1.0),s1*0.7),a); }'].join('\n'),
        transparent: true, depthWrite: false, side: T3.DoubleSide, fog: false
      });
      var up = new T3.Mesh(ug, um); up.position.set(pd.x, base + 2, pd.y); up.scale.set(r, Math.max(150, top - base + 50), r); up.renderOrder = 5; S.scene.add(up);
      S.pads.push({ pd: pd, u: u, up: up, key: (G.devKey ? G.devKey(pd) : 'p' + pd.id), ready: 1 });
    });
    dg = null;
  }

  // ------------------------------------------------------------------ wind-blown motes + the lifts' rising spiral particles
  function buildMotes(S) {
    var N = 900, pos = [], seed = [], R = rng(8088), i, pads = (MAP && MAP.pads) || [], perPad = 80;
    for (i = 0; i < N; i++) { pos.push((R() * 2 - 1) * 1000, R() * 420, (R() * 2 - 1) * 1000); seed.push(R(), R(), R(), 0); }
    S.moteN = N;
    pads.slice(0, 4).forEach(function (pd, j) { var base = hAt(pd.x, pd.y); for (i = 0; i < perPad; i++) { pos.push(pd.x, base, pd.y); seed.push(R(), R(), R(), j + 1); } });
    var g = new T3.BufferGeometry(); g.setAttribute('position', new T3.Float32BufferAttribute(pos, 3)); g.setAttribute('aSeed', new T3.Float32BufferAttribute(seed, 4));
    var mat = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uPx: U.px, uPadOn: U.padOn },
      vertexShader: [
        'attribute vec4 aSeed; uniform float uTime; uniform float uPx; uniform vec4 uPadOn; varying float vA; varying float vK;',
        'void main(){',
        '  vec3 p=position; float k=step(0.5,aSeed.w); float size; ',
        '  if(k<0.5){',                                                              // motes streaming past on the wind
        '    p.x=mod(p.x+uTime*(50.0+aSeed.x*90.0)+1000.0,2000.0)-1000.0; p.y+=sin(uTime*(0.6+aSeed.y)+aSeed.z*6.2831)*14.0; p.z+=cos(uTime*(0.4+aSeed.x*0.5)+aSeed.y*6.2831)*22.0;',
        '    size=2.0+aSeed.y*3.0; vA=0.30*(0.6+0.4*sin(uTime*0.9+aSeed.z*30.0));',
        '  } else {',                                                                // spiral up the wind lift
        '    float f=fract(aSeed.y+uTime*(0.45+aSeed.x*0.25)); float an=aSeed.z*6.2831+uTime*3.2+f*7.0; float rr=30.0*(1.0-0.45*f);',
        '    p.x+=cos(an)*rr; p.z+=sin(an)*rr; p.y+=4.0+f*320.0; size=3.0+aSeed.x*3.5;',
        '    vA=smoothstep(0.0,0.1,f)*smoothstep(1.0,0.6,f)*0.95*(aSeed.w<1.5?uPadOn.x:aSeed.w<2.5?uPadOn.y:aSeed.w<3.5?uPadOn.z:uPadOn.w);',
        '  }',
        '  vec4 mv=modelViewMatrix*vec4(p,1.0);',
        '  gl_PointSize=clamp(size*uPx/max(-mv.z,1.0),1.0,40.0); vA*=smoothstep(20.0,90.0,-mv.z);',
        '  vK=k; gl_Position=projectionMatrix*mv;',
        '}'].join('\n'),
      fragmentShader: 'precision highp float; varying float vA; varying float vK; void main(){ vec2 q=gl_PointCoord-0.5; float d=length(q)*2.0; float a=smoothstep(1.0,0.25,d)*vA; if(a<0.01) discard; gl_FragColor=vec4(mix(vec3(1.0,0.96,0.92),vec3(0.80,0.97,1.0),vK),a); }',
      transparent: true, depthWrite: false, fog: false
    });
    var pts = new T3.Points(g, mat); pts.frustumCulled = false; pts.renderOrder = 8; S.scene.add(pts); S.motes = pts; S.moteAll = N + Math.min(4, pads.length) * perPad;
  }

  // ------------------------------------------------------------------ BUILD
  var S = null;
  A.build = function (scene, renderer, opts) {
    T3 = window.THREE; opts = opts || {};
    if (S && S.scene === scene) return;
    _v = new T3.Vector3(); _n = new T3.Vector3(); _nm = new T3.Matrix3(); _e1 = new T3.Vector3(); _e2 = new T3.Vector3();
    _q = new T3.Quaternion(); _s = new T3.Vector3(); _p = new T3.Vector3(); _eu = new T3.Euler();
    var _t0 = (window.performance || Date).now();
    initColors(); initTerrain();
    var q = opts.quality == null ? 2 : opts.quality;
    S = A._s = { scene: scene, renderer: renderer, q: q, gates: [], curtains: [], mat: {}, pillars: [], pads: [], tris: {}, bCast: new Batch(), bCloth: new Batch(), bTer: new Batch() };
    ANISO = Math.max(1, Math.min(8, (renderer && renderer.capabilities && renderer.capabilities.getMaxAnisotropy) ? renderer.capabilities.getMaxAnisotropy() : 4));
    KEY_DIR = new T3.Vector3(-0.60, 0.50, 0.62).normalize();                      // low dawn sun → long shadows
    U.sun.value = new T3.Vector3(KEY_DIR.x, 0.11, KEY_DIR.z).normalize();          // where the sun disc sits in the sky (just over the cloud sea)
    U.cam.value = new T3.Vector3(); U.fade.value = new T3.Vector2(0, 0); U.noFade.value = new T3.Vector2(0, 0); U.padOn.value = new T3.Vector4(1, 1, 1, 1); U.focus.value = new T3.Vector4(0, 0, 0, 0);
    var gr = makeGraniteTex(q); U.tStone.value = gr.map; U.tStoneN.value = gr.nrm;

    scene.background = lin(0xb9c0e4);
    scene.fog = new T3.FogExp2(0x000000, 0.00017); scene.fog.color.copy(lin(0xd8c2cc));
    buildSky(S); buildPeaks(S);

    // ---- lights: rose-gold dawn key (shadows) + cool sky / warm bounce hemisphere + faint cool fill from the far side
    var sun = new T3.DirectionalLight(0xffffff, 2.35); sun.color.copy(lin(0xffd2ae));
    sun.position.copy(KEY_DIR).multiplyScalar(1700); sun.target.position.set(0, 0, 0);
    scene.add(sun); scene.add(sun.target); S.sun = sun;
    (function fitShadow() {
      var cam = sun.shadow.camera, m = new T3.Matrix4().lookAt(sun.position, sun.target.position, new T3.Vector3(0, 1, 0)); m.setPosition(sun.position); m.invert();
      var mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9], v = new T3.Vector3(), j;
      [[WALL + 4, -4], [WALL + 4, PH + 6], [D.towerY + D.towerR + 10, D.topZ + 100], [480, 300]].forEach(function (b2) {
        for (j = 0; j < 4; j++) { v.set((j & 1 ? 1 : -1) * b2[0], b2[1], (j & 2 ? 1 : -1) * b2[0]).applyMatrix4(m); mn[0] = Math.min(mn[0], v.x); mn[1] = Math.min(mn[1], v.y); mx[0] = Math.max(mx[0], v.x); mx[1] = Math.max(mx[1], v.y); } });
      for (j = 0; j < 8; j++) { v.set((j & 1 ? 1 : -1) * (WALL + 80), (j & 2 ? 460 : -10), (j & 4 ? 1 : -1) * (WALL + 80)).applyMatrix4(m); mn[2] = Math.min(mn[2], v.z); mx[2] = Math.max(mx[2], v.z); }
      cam.left = mn[0]; cam.right = mx[0]; cam.bottom = mn[1]; cam.top = mx[1]; cam.near = Math.max(10, -mx[2] - 60); cam.far = -mn[2] + 60; cam.updateProjectionMatrix();
      sun.shadow.bias = -0.0004; sun.shadow.normalBias = 1.0; sun.shadow.radius = 2.2;
    })();
    var hemi = new T3.HemisphereLight(0xffffff, 0xffffff, 0.92); hemi.color.copy(lin(0xa9bdf0)); hemi.groundColor.copy(lin(0xd9aa9c)); scene.add(hemi); S.hemi = hemi;
    var amb = new T3.AmbientLight(0xffffff, 0.14); amb.color.copy(lin(0xffe0d0)); scene.add(amb);
    var fill = new T3.DirectionalLight(0xffffff, 0.38); fill.color.copy(lin(0x9fb6ff)); fill.position.set(0.6, 0.5, -0.62).multiplyScalar(1000); scene.add(fill);

    // ---- materials
    S.mat.stone = patchStone(new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.04 }), U.fade, 'env');
    S.mat.terrain = patchStone(new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.04 }), U.noFade, 'ter', true);
    S.mat.prop = patchStone(new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.04 }), U.noFade, 'prop');
    S.mat.cloth = patchCloth(new T3.MeshLambertMaterial({ vertexColors: true, map: makeFlagTex(), side: T3.DoubleSide, alphaTest: 0.5 }));

    // ---- structure
    buildTerrain(S); buildDecks(S); buildParapet(S); buildGate(S, 0); buildGate(S, 2); buildPads(S);
    var mTer = new T3.Mesh(S.bTer.build(), S.mat.terrain); mTer.castShadow = true; mTer.receiveShadow = true; scene.add(mTer); S.terrain = mTer;
    var mCast = new T3.Mesh(S.bCast.build(), S.mat.stone); mCast.castShadow = true; mCast.receiveShadow = true; scene.add(mCast);
    var mCloth = new T3.Mesh(S.bCloth.build(), S.mat.cloth); mCloth.frustumCulled = false; scene.add(mCloth);
    S.tris.terrain = S.bTer.tris(); S.tris.cast = S.bCast.tris(); S.tris.cloth = S.bCloth.tris();
    S.bCast = S.bCloth = S.bTer = null;
    buildPylons(S); buildMotes(S);
    for (var k in GC) { GC[k].dispose(); } GC = {};
    S.buildMs = Math.round((window.performance || Date).now() - _t0);
    S.maxDev = 0;
    A.setQuality(q);
    A.update(0, 0, null, null, null);
  };
  function nearEdge(x, z, m) {      // is (x, z) within m of a height discontinuity (cliff face)?
    var h = MAP.height(x, z), lim = 3 + m * 0.9, i, a;
    for (i = 0; i < 8; i++) { a = i * PI / 4; if (Math.abs(MAP.height(x + Math.cos(a) * m, z + Math.sin(a) * m) - h) > lim) return true; }
    return false;
  }
  /* verify(): ray-cast the rendered walkable meshes straight down on a 10-unit grid and compare — the floor mesh against
     G.MAPS.aerie.height (base ground), and the bridge mesh against each deck's height inside its footprint. Points within
     3 units of a cliff edge / deck edge are skipped. Returns { maxDev, at, samples, skipped, misses, maxDevFn, deck: {...} }. */
  A.verify = function (stepSize) {
    if (!S || !MAP || !MAP.height) return null;
    var st = stepSize || 10, rc = new T3.Raycaster(), o = new T3.Vector3(), dn = new T3.Vector3(0, -1, 0), max = 0, at = null, n = 0, sk = 0, maxFn = 0, miss = 0, x, z, hits, d;
    S.floor.updateMatrixWorld();
    for (x = -RX; x <= RX; x += st) for (z = -RX; z <= RX; z += st) {
      if (nearEdge(x, z, 3)) { sk++; continue; }
      var h = MAP.height(x, z); n++;
      maxFn = Math.max(maxFn, Math.abs(A.surfaceY(x, z) - h));
      o.set(x, 1000, z); rc.set(o, dn); hits = rc.intersectObject(S.floor, false);
      if (!hits.length) { miss++; continue; }
      d = Math.abs(hits[0].point.y - h); if (d > max) { max = d; at = [x, z, +hits[0].point.y.toFixed(2), +h.toFixed(2)]; }
    }
    var dk = { maxDev: 0, samples: 0, misses: 0 }, i, on = G.onDeck;
    if (S.deckMesh && on) for (i = 0; i < S.decks.length; i++) { var k = S.decks[i], x0 = Math.min(k.x0, k.x1) - k.w, x1 = Math.max(k.x0, k.x1) + k.w, z0 = Math.min(k.y0, k.y1) - k.w, z1 = Math.max(k.y0, k.y1) + k.w;
      for (x = x0; x <= x1; x += 5) for (z = z0; z <= z1; z += 5) {
        if (!on(k, x, z) || !on(k, x + 3, z) || !on(k, x - 3, z) || !on(k, x, z + 3) || !on(k, x, z - 3)) continue;
        dk.samples++; o.set(x, 1000, z); rc.set(o, dn); hits = rc.intersectObject(S.deckMesh, false);
        if (!hits.length) { dk.misses++; continue; }
        d = Math.abs(hits[0].point.y - k.z); if (d > dk.maxDev) dk.maxDev = +d.toFixed(3);
      } }
    S.maxDev = Math.max(max, dk.maxDev);
    return { maxDev: +max.toFixed(3), at: at, samples: n, skipped: sk, misses: miss, maxDevFn: +maxFn.toFixed(3), deck: dk };
  };

  // ------------------------------------------------------------------ QUALITY
  A.setQuality = function (q) {
    if (!S) return; q = q < 0 ? 0 : q > 3 ? 3 : (q | 0); S.q = q;
    var r = S.renderer, sun = S.sun, size = Math.min(q >= 2 ? 4096 : 2048, (r && r.capabilities && r.capabilities.maxTextureSize) || 2048), on = q > 0;
    if (sun.castShadow !== on || sun.shadow.mapSize.x !== size) {
      sun.castShadow = on; sun.shadow.mapSize.set(size, size);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
      if (r && r.shadowMap) { if (on) r.shadowMap.enabled = true; r.shadowMap.needsUpdate = true; }
    }
    sun.shadow.radius = q >= 3 ? 3 : 2.2;
    S.motes.geometry.setDrawRange(q >= 2 ? 0 : S.moteN - Math.floor(S.moteN * (q === 1 ? 0.5 : 0.2)), q >= 2 ? S.moteAll : S.moteAll - (S.moteN - Math.floor(S.moteN * (q === 1 ? 0.5 : 0.2))));
    S.veil.visible = q > 0; S.peaks.visible = true;
    U.nrmK.value = q > 0 ? 1 : 0.55;
  };

  // ------------------------------------------------------------------ UPDATE
  var _size = null, _m4 = null, _zero = null;
  A.update = function (dt, t, state, camera, focus) {
    if (!S) return;
    dt = dt > 0.1 ? 0.1 : (dt || 0); t = t || 0;
    U.time.value = t;
    var i, gate = state && typeof state.gate === 'number' ? clamp(state.gate, 0, 1) : 0, e = gate * gate * (3 - 2 * gate);
    for (i = 0; i < S.gates.length; i++) S.gates[i].position.y = -e * (GATE_H + 8) + (gate > 0 && gate < 1 ? Math.sin(t * 60) * 0.5 : 0);     // the lattice sinks into the sill
    for (i = 0; i < S.curtains.length; i++) { var cu = S.curtains[i]; cu.visible = e < 0.995; cu.material.uniforms.uA.value = 1 - e; }
    // wind lifts: ready, or recharging with a ring that refills over the cooldown
    var now = state && typeof state.time === 'number' ? state.time : null, dev = state && state.dev;
    for (i = 0; i < S.pads.length; i++) {
      var pp = S.pads[i], tr = dev && typeof dev === 'object' ? dev[pp.key] : null, ready = 1, prog = 1;
      if (typeof tr === 'number' && now != null && tr > now) { ready = 0; prog = clamp(1 - (tr - now) / (pp.pd.cd || 1), 0, 1); }
      pp.ready += (ready - pp.ready) * Math.min(1, dt * 8 + (dt ? 0 : 1));
      if (Math.abs(pp.ready - ready) < 0.01) pp.ready = ready;
      pp.u.uReady.value = pp.ready; pp.u.uProg.value = prog; pp.up.visible = pp.ready > 0.02;
      if (i < 4) U.padOn.value.setComponent(i, pp.ready);
    }
    // storm pylons: rise and sink with the fight clock; socket rim glows blue-white for the last second before a rise
    if (!_m4) { _m4 = new T3.Matrix4(); _zero = new T3.Matrix4().makeScale(0, 0, 0); }
    var mapT = typeof G.mapT === 'number' ? G.mapT : 0, arcDirty = false;
    for (i = 0; i < S.pillars.length; i++) {
      var p = S.pillars[i], ob = p.ob, k = 1, warn = 0, rs = ob.riser;
      if (rs && G.riserK) { k = G.riserK(ob); if (!(k >= 0 && k <= 1)) k = 1; }
      if (rs && rs.period > 0) {
        var ph = (mapT + rs.phase) % rs.period; if (ph < 0) ph += rs.period;
        if (ph >= rs.up) { var left = rs.period - ph; if (left < 1.0) warn = 1 - left; }
        else if (k < 1 && ph < 1) warn = 1 - k;
      }
      var moving = k > 0 && k < 1, lift = (k - 1) * ob.h + (rs ? 0.6 * (1 - k) : 0), shake = moving ? Math.sin(t * 73 + i) * 0.5 : 0;
      p.mesh.position.set(ob.x + shake, p.base + lift, ob.y);
      p.rod.position.set(ob.x + shake, p.base + lift + ob.h - 86 + 84 * sstep(0.7, 1, k), ob.y);
      p.kNow = k;
      if (p.k !== k) {
        p.k = k; arcDirty = true;
        if (k > 0.97) S.arcs.setMatrixAt(p.idx, _m4.makeTranslation(ob.x, p.base + ob.h + 2, ob.y)); else S.arcs.setMatrixAt(p.idx, _zero);
        p.mesh.castShadow = p.rod.castShadow = k > 0.02;
      }
      var gv = warn > 0 ? sstep(0, 0.25, warn) * (0.72 + 0.28 * Math.sin(t * 26 + i)) : 0;
      p.glow.visible = gv > 0.01; if (gv > 0.01) { p.glow.material.opacity = gv * 0.85; p.glow.material.color.setRGB(0.62 + 0.3 * warn, 0.84 + 0.14 * warn, 1); p.glow.scale.setScalar(ob.r * (1 + 0.05 * Math.sin(t * 19))); }
    }
    if (arcDirty) S.arcs.instanceMatrix.needsUpdate = true;
    var fo = U.focus.value;
    if (camera && focus && typeof focus.x === 'number' && typeof focus.y === 'number' && typeof focus.z === 'number' && focus.y > -5000) fo.set(focus.x, focus.y, focus.z, 1); else fo.w = 0;
    if (camera) {
      var cp = camera.position;
      S.sky.position.copy(cp); U.cam.value.copy(cp);
      if (!_size) _size = new T3.Vector2();
      S.renderer.getDrawingBufferSize(_size);
      U.px.value = _size.y / (2 * Math.tan((camera.fov || 55) * PI / 360));
      // camera outside the floor square → open up the parapet / towers near it
      var ox = Math.abs(cp.x) - RX, oz = Math.abs(cp.z) - RX, dOut = Math.max(ox, oz);
      var s = sstep(0, 28, dOut) * (1 - sstep(430, 500, cp.y));
      var dEdge = dOut > 0 ? Math.hypot(Math.max(ox, 0), Math.max(oz, 0)) : 0, r0 = Math.max(240, dEdge + 110);
      U.fade.value.set(r0 * s, (r0 + 80) * s);
      // pylon occlusion fade (only while a pylon is up)
      for (i = 0; i < S.pillars.length; i++) {
        p = S.pillars[i]; var want = 1;
        if (focus && p.kNow > 0.3) {
          var ax = cp.x, az = cp.z, bx = focus.x - ax, bz = focus.z - az, l2 = bx * bx + bz * bz;
          if (l2 > 1) {
            var u = ((p.ob.x - ax) * bx + (p.ob.y - az) * bz) / l2;
            if (u > 0.02 && u < 0.985) {
              var dx = ax + bx * u - p.ob.x, dz = az + bz * u - p.ob.y, d = Math.sqrt(dx * dx + dz * dz), hy = cp.y + (focus.y - cp.y) * u;
              if (d < 78 && hy < p.base + 300 && hy > p.base - 40) want = 0.25 + 0.75 * sstep(58, 78, d);
            }
          }
          var cd = Math.hypot(cp.x - p.ob.x, cp.z - p.ob.y); if (cd < 70 && cp.y < p.base + 270) want = Math.min(want, 0.25);
        }
        p.op += (want - p.op) * Math.min(1, dt * 9);
        if (Math.abs(p.op - want) < 0.004) p.op = want;
        var trn = p.op < 0.995;
        if (p.mat.transparent !== trn) { p.mat.transparent = trn; p.mat.needsUpdate = true; }
        p.mat.opacity = p.op; p.mesh.renderOrder = trn ? 3 : 0;
      }
    }
  };

  /* Menu: a slow cinematic orbit above the eyrie, looking at the mesa. */
  A.menuOrbit = function (t, camera) {
    var a = t * 0.06 + 2.2, ca = Math.cos(a), sa = Math.sin(a);
    camera.position.set(ca * 1180, 560 + 70 * Math.sin(t * 0.09), sa * 1180);
    camera.lookAt(ca * -40, 150, sa * -40);
  };
  A.stats = function () {
    if (!S) return null; var tot = 0, k; for (k in S.tris) tot += S.tris[k];
    return { tris: S.tris, total: Math.round(tot), maxDev: S.maxDev, buildMs: S.buildMs };
  };
})();
