/* 22-arena-sanctum.js — "Emberfall Sanctum": a multi-level volcanic temple arena (second map).
   API (same semantics as G.Arena3D, but self-contained — builds into its OWN scene: sky, fog, all lights):
     G.Arenas.sanctum.build(scene, renderer, opts) · update(dt, t, state, camera, focus) · setQuality(q) · menuOrbit(t, camera) · stats()
     extra: surfaceY(x, z) → Y of the rendered walkable surface (visual stair steps) for verification.
   The terrain is generated from G.MAPS.sanctum.levels (and checked against G.MAPS.sanctum.height at build time):
   ground 0 · stairs · middle terrace · stairs · top platform, as a square stepped ziggurat. Stairs are STEP_RUN-wide visual
   steps whose treads straddle the linear slope (max deviation = half a riser ≈ 3.75 units).
   Everything is procedural. Static geometry is merged by material; repeated things are instanced. */
(function () {
  'use strict';
  var G = window.G = window.G || {};
  G.Arenas = G.Arenas || {};
  var A = G.Arenas.sanctum = {};
  var T3 = window.THREE, PI = Math.PI, TAU = PI * 2;
  var RX = 820, WALL = 850, WALL_H = 130, FH = 860, GUT_Y = -7, STEP_RUN = 12, GATE_HW = 64, GATE_H = 104;
  var TIER = { e0: 880, y0: 130, n: 7, depth: 44, rise: 26 }, BACK_E = TIER.e0 + TIER.n * TIER.depth, BACK_Y0 = TIER.y0 + TIER.n * TIER.rise, BACK_Y1 = BACK_Y0 + 78;
  var MAP = null, LV = null, STAIRS = [], ANISO = 8, BV = 1.3;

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
  function flat(o) { return Object.assign({}, o || {}, { fx: FX_FLAT }); }
  function cheb(x, y) { return Math.max(Math.abs(x), Math.abs(y)); }

  var FX_STONE = [0, 0, 0, 1], FX_FLAT = [0, 0, 0, 0];
  function runeCell(i) {            // uv rect of rune-atlas cell i (4x4). cell 15 = solid white.
    if (i === 15) return [0.84, 0.09, 0.91, 0.16];
    var cx = i % 4, cy = (i / 4) | 0; return [cx / 4, 1 - (cy + 1) / 4, (cx + 1) / 4, 1 - cy / 4];
  }
  function glow(hex, k, cell) { var c = lin(hex); k = k == null ? 1 : k; return { fx: [c.r * k, c.g * k, c.b * k, 0.35], uv: runeCell(cell == null ? 15 : cell) }; }
  var EMBER = 0xff6418, EMBER_HOT = 0xffa23a;

  // ------------------------------------------------------------------ geometry batching
  var _v = null, _n = null, _nm = null, _e1 = null, _e2 = null, _q = null, _s = null, _p = null, _eu = null;
  function Batch() { this.p = []; this.n = []; this.u = []; this.c = []; this.f = []; }
  /* add(geo, matrix, color, o) — o: {fx:[r,g,b,texAmt], uv:[u0,v0,u1,v1], ao:[y0,y1,dark], jit, R, inOnly + outDir:[x,z]
        (drop faces pointing along outDir / downward), sway:{len,phase,amp}} */
  Batch.prototype.add = function (geo, m, color, o) {
    o = o || {};
    var g = geo.index ? geo.toNonIndexed() : geo;
    var P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv;
    var col = (color && color.isColor) ? color : lin(color == null ? 0xffffff : color);
    var fx = o.fx || FX_STONE, ao = o.ao, uvr = o.uv, sw = o.sway, od = o.inOnly ? o.outDir : null;
    var jit = o.jit ? 1 + (o.R() - 0.5) * 2 * o.jit : 1;
    if (m) _nm.getNormalMatrix(m);
    var tp = [], i, k;
    for (i = 0; i < P.count; i++) {
      _v.fromBufferAttribute(P, i); var ly = _v.y, lx = _v.x;
      if (m) _v.applyMatrix4(m);
      _n.fromBufferAttribute(N, i); if (m) _n.applyMatrix3(_nm).normalize();
      tp.push(_v.x, _v.y, _v.z, _n.x, _n.y, _n.z, lx, ly);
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
        var uu = U ? U.getX(i) : 0, vv = U ? U.getY(i) : 0;
        if (uvr) { uu = uvr[0] + (uvr[2] - uvr[0]) * uu; vv = uvr[1] + (uvr[3] - uvr[1]) * vv; }
        this.u.push(uu, vv);
        var s = jit;
        if (ao) { var tt = clamp((tp[q + 1] - ao[0]) / (ao[1] - ao[0]), 0, 1); s *= ao[2] + (1 - ao[2]) * tt; }
        this.c.push(col.r * s, col.g * s, col.b * s);
        if (sw) this.f.push(clamp(-tp[q + 7] / sw.len, 0, 1), sw.phase, sw.amp, 0);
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
  function plane(w, h, sx, sy) { var k = 'p' + w + '_' + h + '_' + (sx || 1) + '_' + (sy || 1); return GC[k] || (GC[k] = new T3.PlaneGeometry(w, h, sx || 1, sy || 1)); }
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
  function c3(c, k) { k = k == null ? 1 : k; return [c.r * k, c.g * k, c.b * k]; }
  /* ring(B, e0,y0, e1,y1, c0, c1, o): a band joining profile points (e0,y0)→(e1,y1) on all four sides (mitred corners).
     The face points "left" of the profile direction: up-going → faces the centre, outward-going → faces up, down-going → faces
     outward. o: {sides:[..], t:[t0|null, t1|null] (clip along the side), fx0, fx1, uv:[u,v]} */
  function ring(B, e0, y0, e1, y1, c0, c1, o) {
    o = o || {}; c1 = c1 || c0;
    var sides = o.sides || [0, 1, 2, 3], fx0 = o.fx0 || o.fx || FX_STONE, fx1 = o.fx1 || o.fx || FX_STONE;
    var dO = e1 - e0, dy = y1 - y0, l = Math.hypot(dO, dy), nO = -dy / l, nY = dO / l, uv = o.uv ? [o.uv, o.uv, o.uv, o.uv] : null;
    for (var i = 0; i < sides.length; i++) {
      var s = sides[i], ta = o.t && o.t[0] != null, tb = o.t && o.t[1] != null;
      var A0 = sp(s, e0, ta ? o.t[0] : -e0, y0), B0 = sp(s, e0, tb ? o.t[1] : e0, y0), B1 = sp(s, e1, tb ? o.t[1] : e1, y1), A1 = sp(s, e1, ta ? o.t[0] : -e1, y1);
      B.quad([A0, B0, B1, A1], [SN[s][0] * nO, nY, SN[s][1] * nO], [c0, c0, c1, c1], [fx0, fx0, fx1, fx1], uv);
    }
  }

  // ------------------------------------------------------------------ terrain definition (from the map's level constants)
  function initTerrain() {
    MAP = (G.MAPS && G.MAPS.sanctum) || null;
    LV = (MAP && MAP.levels) || { top: 150, mid: 75, topR: 170, topStairR: 290, midR: 470, midStairR: 590 };
    RX = (MAP && MAP.arena && MAP.arena.rx) || 820;
    function stair(d0, y0, d1, y1) { var n = Math.max(1, Math.round((d1 - d0) / STEP_RUN)); return { d0: d0, y0: y0, d1: d1, y1: y1, n: n, run: (d1 - d0) / n, rise: (y0 - y1) / n }; }
    STAIRS = [stair(LV.midR, LV.mid, LV.midStairR, 0), stair(LV.topR, LV.top, LV.topStairR, LV.mid)];
  }
  function treadY(st, k) { return st.y0 - (k + 0.5) * st.rise; }
  A.surfaceY = function (x, z) {
    var d = cheb(x, z);
    if (d <= LV.topR) return LV.top;
    for (var i = 0; i < STAIRS.length; i++) { var st = STAIRS[i]; if (d > st.d0 && d < st.d1) return treadY(st, Math.min(st.n - 1, Math.floor((d - st.d0) / st.run))); }
    if (d <= LV.midR) return LV.mid;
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
  /* Sobel normal map from the red channel of a height canvas (tangent space, +Y = texture v up). */
  function normalFromHeight(cv, strength, wrap, outSize) {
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
  function makeBasaltTex(q) {      // big rough-hewn basalt blocks, greyscale (tinted by vertex colours)
    var s = 512, K = q >= 1 ? 2 : 1, cv = canvas(s * K, s * K), c = cv.getContext('2d'), R = rng(313), i, j;
    c.scale(K, K);
    c.fillStyle = '#a8a6aa'; c.fillRect(0, 0, s, s);
    var rows = 6, rh = s / rows;
    for (var r = 0; r < rows; r++) {
      var ws = [], sum = 0; while (sum < s) { var w = 90 + R() * 110; ws.push(w); sum += w; }
      var k = s / sum, x = R() * 140, y = r * rh;
      for (i = 0; i < ws.length; i++) {
        var w2 = ws[i] * k;
        for (var rep = 0; rep < 2; rep++) {
          var bx = (x % s) - rep * s; if (bx + w2 < 0) continue;
          var tone = 150 + ((i * 7 + r * 13) % 5) * 11 + R() * 26;
          c.fillStyle = 'rgb(' + (tone | 0) + ',' + ((tone - 2) | 0) + ',' + ((tone + 4) | 0) + ')'; c.fillRect(bx, y, w2, rh);
          var gr = c.createLinearGradient(0, y, 0, y + rh);
          gr.addColorStop(0, 'rgba(255,250,255,0.24)'); gr.addColorStop(0.14, 'rgba(255,250,255,0)'); gr.addColorStop(0.7, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.30)');
          c.fillStyle = gr; c.fillRect(bx, y, w2, rh);
          // chisel facets
          for (j = 0; j < 5; j++) { c.fillStyle = R() < 0.5 ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.09)'; c.beginPath(); var fx0 = bx + R() * w2, fy0 = y + R() * rh; c.moveTo(fx0, fy0); c.lineTo(fx0 + 20 + R() * 40, fy0 + (R() - 0.5) * 30); c.lineTo(fx0 + R() * 30, fy0 + 14 + R() * 24); c.closePath(); c.fill(); }
          c.strokeStyle = 'rgba(18,14,20,0.95)'; c.lineWidth = 4; c.strokeRect(bx, y, w2, rh);
          c.strokeStyle = 'rgba(255,245,255,0.20)'; c.lineWidth = 1.3; c.beginPath(); c.moveTo(bx + 3.5, y + rh - 3); c.lineTo(bx + 3.5, y + 4); c.lineTo(bx + w2 - 3, y + 4); c.stroke();
        }
        x += w2;
      }
    }
    for (i = 0; i < 9000; i++) { c.fillStyle = R() < 0.55 ? 'rgba(14,10,16,' + (0.05 + R() * 0.12) + ')' : 'rgba(255,250,255,' + (0.04 + R() * 0.08) + ')'; var d = 0.8 + R() * 2.4; c.fillRect(R() * s, R() * s, d, d); }
    for (i = 0; i < 90; i++) { c.fillStyle = 'rgba(16,12,18,' + (0.2 + R() * 0.25) + ')'; c.beginPath(); c.ellipse(R() * s, R() * s, 1.5 + R() * 4, 1 + R() * 2.5, R() * 3, 0, TAU); c.fill(); }   // vesicles
    for (i = 0; i < 18; i++) {
      var cx = 40 + R() * (s - 80), cy = 40 + R() * (s - 80), an = R() * TAU; c.strokeStyle = 'rgba(14,10,14,0.6)'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(cx, cy);
      for (j = 0; j < 8; j++) { an += (R() - 0.5) * 1.4; cx += Math.cos(an) * 8; cy += Math.sin(an) * 8; c.lineTo(cx, cy); } c.stroke();
    }
    c.globalAlpha = 0.34; c.globalCompositeOperation = 'overlay'; c.drawImage(noiseCanvas(256, 5, 4), 0, 0, s, s); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    return { map: mkTex(cv, true, true), nrm: mkTex(normalFromHeight(cv, 1.6, true), false, true) };
  }
  function glyph(c, x, y, r, R, lw) {       // an original angular rune made of a few strokes
    var pts = [[0, -1], [0.7, -0.6], [0.7, 0.6], [0, 1], [-0.7, 0.6], [-0.7, -0.6], [0, 0], [0.35, 0], [-0.35, 0], [0, -0.5], [0, 0.5]];
    c.lineWidth = lw; c.lineCap = 'round'; c.lineJoin = 'round'; c.beginPath();
    var n = 3 + ((R() * 3) | 0), cur = pts[(R() * 6) | 0];
    c.moveTo(x + cur[0] * r, y + cur[1] * r);
    for (var i = 0; i < n; i++) { var nx = pts[(R() * pts.length) | 0]; if (R() < 0.3) c.moveTo(x + nx[0] * r, y + nx[1] * r); else c.lineTo(x + nx[0] * r, y + nx[1] * r); }
    c.moveTo(x, y - r); c.lineTo(x, y + r * (R() < 0.5 ? 1 : 0.2));
    if (R() < 0.5) { c.moveTo(x + r * 0.7, y - r * 0.2); c.arc(x + r * 0.5, y - r * 0.2, r * 0.2, 0, TAU); }
    c.stroke();
  }
  function makeRuneTex() {
    var s = 256, cv = canvas(s * 2, s * 2), c = cv.getContext('2d');
    c.scale(2, 2);
    c.fillStyle = '#000'; c.fillRect(0, 0, s, s);
    for (var i = 0; i < 15; i++) {
      var x = (i % 4) * 64 + 32, y = ((i / 4) | 0) * 64 + 32, R2 = rng(700 + i * 37);
      c.strokeStyle = 'rgba(255,255,255,0.10)'; glyph(c, x, y, 19, R2, 9); R2 = rng(700 + i * 37);
      c.strokeStyle = 'rgba(255,255,255,0.45)'; glyph(c, x, y, 19, R2, 5.2); R2 = rng(700 + i * 37);
      c.strokeStyle = '#fff'; glyph(c, x, y, 19, R2, 3.4);
    }
    c.fillStyle = '#fff'; c.fillRect(196, 196, 56, 56);
    return mkTex(cv, false, true);
  }
  function drawStar4(c, x, y, r, fill) { c.beginPath(); for (var i = 0; i < 8; i++) { var a = i * PI / 4 - PI / 2, rr = i % 2 ? r * 0.28 : r; c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } c.closePath(); c.fillStyle = fill; c.fill(); }
  function drawFlameSigil(c, x, y, r, fill) {
    c.beginPath(); c.moveTo(x, y - r); c.bezierCurveTo(x + r * 0.9, y - r * 0.2, x + r * 0.75, y + r * 0.9, x, y + r);
    c.bezierCurveTo(x - r * 0.75, y + r * 0.9, x - r * 0.9, y - r * 0.1, x - r * 0.25, y - r * 0.35); c.bezierCurveTo(x - r * 0.1, y - r * 0.1, x + r * 0.1, y - r * 0.5, x, y - r); c.closePath(); c.fillStyle = fill; c.fill();
  }
  function drawEye(c, x, y, r, fill) {       // the sanctum's sigil: a slit ember eye inside a triangle
    c.strokeStyle = fill; c.lineWidth = r * 0.13; c.lineJoin = 'round';
    c.beginPath(); c.moveTo(x, y - r * 1.15); c.lineTo(x + r, y + r * 0.7); c.lineTo(x - r, y + r * 0.7); c.closePath(); c.stroke();
    c.beginPath(); c.moveTo(x - r * 0.62, y + r * 0.1); c.quadraticCurveTo(x, y - r * 0.5, x + r * 0.62, y + r * 0.1); c.quadraticCurveTo(x, y + r * 0.7, x - r * 0.62, y + r * 0.1); c.stroke();
    c.fillStyle = fill; c.beginPath(); c.ellipse(x, y + r * 0.1, r * 0.1, r * 0.27, 0, 0, TAU); c.fill();
  }
  function makeBannerTex() {      // 3 banners side by side: azure, crimson, sanctum (black + ember)
    var cv = canvas(512, 256), c = cv.getContext('2d'), k;
    var defs = [['#1d4f96', '#3f86d6', '#0f2c5c', '#c9d6e8'], ['#8e1f1a', '#d04a36', '#551010', '#e8c9a0'], ['#1a151d', '#3a2a36', '#0c090d', '#ff8a2a']];
    for (var i = 0; i < 3; i++) {
      var x0 = i * 160, d = defs[i];
      var g = c.createLinearGradient(x0, 0, x0 + 160, 0);
      g.addColorStop(0, d[2]); g.addColorStop(0.25, d[0]); g.addColorStop(0.5, d[1]); g.addColorStop(0.78, d[0]); g.addColorStop(1, d[2]);
      c.fillStyle = g; c.fillRect(x0, 0, 160, 256);
      var g2 = c.createLinearGradient(0, 0, 0, 256); g2.addColorStop(0, 'rgba(0,0,0,0.35)'); g2.addColorStop(0.12, 'rgba(0,0,0,0)'); g2.addColorStop(1, 'rgba(0,0,0,0.25)'); c.fillStyle = g2; c.fillRect(x0, 0, 160, 256);
      c.strokeStyle = i === 2 ? '#b0541c' : '#9c9aa6'; c.lineWidth = 7; c.strokeRect(x0 + 9, 8, 142, 262);
      c.strokeStyle = 'rgba(255,235,210,0.6)'; c.lineWidth = 1.5; c.strokeRect(x0 + 16, 15, 128, 262);
      // jagged ember hem pattern
      c.fillStyle = i === 2 ? '#b0541c' : 'rgba(0,0,0,0.35)'; c.beginPath(); c.moveTo(x0 + 16, 44); for (k = 0; k <= 8; k++) c.lineTo(x0 + 16 + k * 16, k % 2 ? 30 : 44); c.lineTo(x0 + 144, 22); c.lineTo(x0 + 16, 22); c.closePath(); c.fill();
      c.save(); c.shadowColor = 'rgba(0,0,0,0.5)'; c.shadowBlur = 6;
      c.strokeStyle = d[3]; c.lineWidth = 3.5; c.beginPath(); c.arc(x0 + 80, 112, 44, 0, TAU); c.stroke();
      if (i === 0) { drawStar4(c, x0 + 80, 112, 36, '#eaf3ff'); c.strokeStyle = '#eaf3ff'; c.lineWidth = 5; c.beginPath(); c.moveTo(x0 + 48, 176); c.lineTo(x0 + 80, 194); c.lineTo(x0 + 112, 176); c.stroke(); }
      else if (i === 1) { drawFlameSigil(c, x0 + 80, 112, 32, '#ffe2b0'); c.fillStyle = '#ffe2b0'; c.beginPath(); c.moveTo(x0 + 80, 204); c.lineTo(x0 + 62, 174); c.lineTo(x0 + 98, 174); c.closePath(); c.fill(); }
      else { drawEye(c, x0 + 80, 114, 28, '#ff9a3a'); drawStar4(c, x0 + 80, 184, 12, '#ff9a3a'); }
      c.restore();
      for (k = 0; k < 5; k++) { c.fillStyle = 'rgba(0,0,0,0.10)'; c.fillRect(x0 + 18 + k * 30, 0, 7, 256); c.fillStyle = 'rgba(255,255,255,0.06)'; c.fillRect(x0 + 30 + k * 30, 0, 6, 256); }
      c.globalCompositeOperation = 'destination-out'; c.beginPath(); c.moveTo(x0 + 24, 257); c.lineTo(x0 + 80, 206); c.lineTo(x0 + 136, 257); c.closePath(); c.fill();
      c.fillRect(x0, 0, 3, 256); c.fillRect(x0 + 157, 0, 3, 256);
      c.globalCompositeOperation = 'source-over';
    }
    return mkTex(cv, true, false);
  }

  // ------------------------------------------------------------------ the painted top-down floor (colour + bump + emissive masks)
  /* One texture covers ±FH and is projected straight down onto every horizontal walkable surface (ground, stair treads,
     terrace, top). Emissive mask channels: R = ember glow (runes, cracks, heat pools), G = flowing lava, B = azure glow. */
  function paintFloor(q) {
    var W = q >= 2 ? 4096 : 2048, S = W / (FH * 2), W2 = q >= 1 ? 2048 : 1024, S2 = W2 / (FH * 2), W3 = W, S3 = W3 / (FH * 2);
    var cv = canvas(W, W), c = cv.getContext('2d'), bv = canvas(W2, W2), b = bv.getContext('2d'), ev = canvas(W3, W3), e = ev.getContext('2d');
    var R = rng(9917), Rg = rng(424), i, k, s, x, y, st;
    c.setTransform(S, 0, 0, S, W / 2, W / 2); b.setTransform(S2, 0, 0, S2, W2 / 2, W2 / 2); e.setTransform(S3, 0, 0, S3, W3 / 2, W3 / 2);
    c.fillStyle = '#2f2c31'; c.fillRect(-FH, -FH, 2 * FH, 2 * FH); b.fillStyle = '#808080'; b.fillRect(-FH, -FH, 2 * FH, 2 * FH); e.fillStyle = '#000'; e.fillRect(-FH, -FH, 2 * FH, 2 * FH);
    e.globalCompositeOperation = 'lighter'; e.lineCap = 'round';
    function blob(ctx, bx, by, r, col, a) { var g = ctx.createRadialGradient(bx, by, 0, bx, by, r); g.addColorStop(0, 'rgba(' + col + ',' + a + ')'); g.addColorStop(1, 'rgba(' + col + ',0)'); ctx.fillStyle = g; ctx.fillRect(bx - r, by - r, r * 2, r * 2); }
    function sq(ctx, d, lw, style) { ctx.strokeStyle = style; ctx.lineWidth = lw; ctx.strokeRect(-d, -d, 2 * d, 2 * d); }
    function band(ctx, d0, d1, style) { var p = new Path2D(); p.rect(-d1, -d1, 2 * d1, 2 * d1); p.rect(-d0, -d0, 2 * d0, 2 * d0); ctx.fillStyle = style; ctx.fill(p, 'evenodd'); }
    function seg(ctx, s2, e0, t0, e1, t1) { var a = sp(s2, e0, t0, 0), bb = sp(s2, e1, t1, 0); ctx.beginPath(); ctx.moveTo(a[0], a[2]); ctx.lineTo(bb[0], bb[2]); ctx.stroke(); }
    function ember(lw, draw) {      // an ember inlay: dark groove + orange line in the colour map, R in the emissive map
      c.strokeStyle = '#0e0a0c'; c.lineWidth = lw + 3.5; draw(c); c.strokeStyle = '#ff7a26'; c.lineWidth = lw; draw(c);
      e.strokeStyle = 'rgb(255,0,0)'; e.lineWidth = lw + 0.6; draw(e); b.strokeStyle = '#303030'; b.lineWidth = lw + 3; draw(b);
    }
    var midG = LV.midStairR, gEdge = RX;

    // ---- ground: irregular basalt flagstones
    var rowH = 44;
    for (y = -FH; y < FH; y += rowH) {
      x = -FH - R() * 70;
      while (x < FH) {
        var w = 50 + R() * 52, cx = x + w / 2, cy = y + rowH / 2;
        if (cheb(cx, cy) > midG - 30) {
          var j = 2.4, p = new Path2D();
          p.moveTo(x + 1.3 + R() * j, y + 1.3 + R() * j); p.lineTo(x + w - 1.3 - R() * j, y + 1.3 + R() * j); p.lineTo(x + w - 1.3 - R() * j, y + rowH - 1.3 - R() * j); p.lineTo(x + 1.3 + R() * j, y + rowH - 1.3 - R() * j); p.closePath();
          var tone = 52 + R() * 28, vio = R() * 8;
          c.fillStyle = 'rgb(' + ((tone + 3) | 0) + ',' + ((tone - 1) | 0) + ',' + ((tone + 1 + vio * 0.5) | 0) + ')'; c.fill(p);
          c.strokeStyle = 'rgba(12,9,13,0.9)'; c.lineWidth = 1.7; c.stroke(p);
          c.strokeStyle = 'rgba(225,215,240,0.13)'; c.lineWidth = 0.8; c.beginPath(); c.moveTo(x + 3, y + rowH - 4); c.lineTo(x + 3, y + 3.2); c.lineTo(x + w - 4, y + 3.2); c.stroke();
          var gv = (140 + R() * 50) | 0; b.fillStyle = 'rgb(' + gv + ',' + gv + ',' + gv + ')'; b.fill(p); b.strokeStyle = '#262626'; b.lineWidth = 2.4; b.stroke(p);
        }
        x += w;
      }
    }
    for (i = 0; i < 700; i++) blob(c, (R() * 2 - 1) * FH, (R() * 2 - 1) * FH, 30 + R() * 90, R() < 0.5 ? '96,88,104' : '26,22,30', 0.08 + R() * 0.12);
    // carved border band along the moat + rune studs
    band(c, gEdge - 22, gEdge, '#2a262f'); band(b, gEdge - 22, gEdge, '#9a9a9a');
    sq(c, gEdge - 22, 2.2, '#0f0c10'); sq(c, gEdge - 11, 1.2, 'rgba(160,120,80,0.5)'); sq(b, gEdge - 22, 3, '#303030');
    for (s = 0; s < 4; s++) for (i = -9; i <= 9; i++) { var bp = sp(s, gEdge - 11, i * 82, 0); c.strokeStyle = 'rgba(190,140,90,0.75)'; glyph(c, bp[0], bp[2], 6, Rg, 1.5); }
    // ---- lava channel round the ziggurat's foot (flush, painted) with slab bridges, plus diagonal feeders to the moat
    var ch0 = midG + 5, ch1 = midG + 18, chm = (ch0 + ch1) / 2;
    c.globalCompositeOperation = 'lighter';
    [[70, 0.07], [44, 0.09], [26, 0.11]].forEach(function (d) { sq(c, chm, d[0], 'rgba(255,84,16,' + d[1] + ')'); sq(c, gEdge + 14, d[0] * 1.4, 'rgba(255,84,16,' + d[1] + ')'); });
    c.strokeStyle = 'rgba(255,84,16,0.10)'; c.lineWidth = 44; for (s = 0; s < 4; s++) seg(c, s, ch1, ch1, FH, FH);
    c.globalCompositeOperation = 'source-over';
    [[60, 12], [34, 20], [20, 30]].forEach(function (d) { sq(e, chm, d[0], 'rgb(' + d[1] + ',0,0)'); sq(e, gEdge + 14, d[0] * 1.3, 'rgb(' + d[1] + ',0,0)'); });
    band(c, ch0 - 4, ch1 + 4, '#1d191e'); band(c, ch0, ch1, '#140707'); band(b, ch0 - 4, ch1 + 4, '#a8a8a8'); band(b, ch0, ch1, '#3a3a3a');
    band(e, ch0 + 0.5, ch1 - 0.5, 'rgb(0,255,0)');
    c.strokeStyle = '#1d191e'; c.lineWidth = 19; for (s = 0; s < 4; s++) seg(c, s, ch1, ch1, FH, FH);
    c.strokeStyle = '#140707'; c.lineWidth = 12; b.strokeStyle = '#3a3a3a'; b.lineWidth = 12; e.strokeStyle = 'rgb(0,255,0)'; e.lineWidth = 11; e.lineCap = 'butt';
    for (s = 0; s < 4; s++) { seg(c, s, ch1 - 2, ch1 - 2, FH, FH); seg(b, s, ch1 - 2, ch1 - 2, FH, FH); seg(e, s, ch1 - 2, ch1 - 2, FH, FH); }
    e.lineCap = 'round';
    e.globalCompositeOperation = 'source-over';
    for (s = 0; s < 4; s++) [[0, 50], [-190, 15], [190, 15], [-380, 15], [380, 15], [-520, 15], [520, 15]].forEach(function (d) {      // slab bridges
      var a0 = sp(s, ch0 - 5, d[0] - d[1], 0), a1 = sp(s, ch1 + 5, d[0] + d[1], 0), rx0 = Math.min(a0[0], a1[0]), rz0 = Math.min(a0[2], a1[2]), rw = Math.abs(a1[0] - a0[0]), rh2 = Math.abs(a1[2] - a0[2]);
      var tn = 70 + R() * 16; c.fillStyle = 'rgb(' + (tn | 0) + ',' + ((tn - 4) | 0) + ',' + ((tn + 6) | 0) + ')'; c.fillRect(rx0, rz0, rw, rh2); c.strokeStyle = '#0c090d'; c.lineWidth = 1.8; c.strokeRect(rx0, rz0, rw, rh2);
      c.strokeStyle = 'rgba(255,130,50,0.5)'; c.lineWidth = 1; c.strokeRect(rx0 + 3, rz0 + 3, rw - 6, rh2 - 6);
      e.fillStyle = '#100000'; e.fillRect(rx0, rz0, rw, rh2); b.fillStyle = '#b8b8b8'; b.fillRect(rx0, rz0, rw, rh2); b.strokeStyle = '#303030'; b.lineWidth = 2; b.strokeRect(rx0, rz0, rw, rh2);
    });
    e.globalCompositeOperation = 'lighter';

    // ---- stairs: treads (painted per visual step), joints, centre runner with ember borders
    STAIRS.forEach(function (stp, si) {
      for (k = 0; k < stp.n; k++) {
        var d0 = stp.d0 + k * stp.run, d1 = d0 + stp.run, tn = 58 + ((k * 5) % 3) * 6 + R() * 6;
        band(c, d0, d1, 'rgb(' + ((tn + 2) | 0) + ',' + ((tn - 2) | 0) + ',' + ((tn + 3) | 0) + ')'); band(b, d0, d1, '#909090');
        sq(c, d0 + 1.4, 2.8, 'rgba(0,0,0,0.5)'); sq(c, d1 - 1.1, 1.3, 'rgba(225,212,240,0.30)'); sq(c, d1 - 3.4, 1.0, 'rgba(0,0,0,0.16)');
        sq(b, d0 + 1, 2.4, '#3c3c3c'); sq(b, d1 - 1.2, 2, '#c8c8c8');
        c.strokeStyle = 'rgba(10,8,12,0.75)'; c.lineWidth = 1.2;
        for (s = 0; s < 4; s++) for (var tt = -d0 + ((k % 2) * 26 + 13); tt < d0; tt += 52) seg(c, s, d0, tt, d1, tt);
      }
      c.strokeStyle = 'rgba(8,6,10,0.8)'; c.lineWidth = 3; for (s = 0; s < 4; s++) seg(c, s, stp.d0, stp.d0, stp.d1, stp.d1);
      for (s = 0; s < 4; s++) {
        var a0 = sp(s, stp.d0, -36, 0), a1 = sp(s, stp.d1, 36, 0);
        c.fillStyle = 'rgba(14,10,16,0.42)'; c.fillRect(Math.min(a0[0], a1[0]), Math.min(a0[2], a1[2]), Math.abs(a1[0] - a0[0]), Math.abs(a1[2] - a0[2]));
        (function (s3) { ember(1.8, function (ctx) { seg(ctx, s3, stp.d0 - 2, -36, stp.d1 + 2, -36); seg(ctx, s3, stp.d0 - 2, 36, stp.d1 + 2, 36); }); })(s);
        for (k = 1; k < stp.n; k += 3) { var gp = sp(s, stp.d0 + (k + 0.5) * stp.run, 0, 0); c.save(); c.translate(gp[0], gp[2]); c.rotate(s * PI / 2 + PI / 2); c.strokeStyle = 'rgba(255,140,60,0.8)'; glyph(c, 0, 0, 4.4, Rg, 1.2); e.save(); e.translate(gp[0], gp[2]); e.rotate(s * PI / 2 + PI / 2); e.strokeStyle = 'rgb(170,0,0)'; glyph(e, 0, 0, 4.4, rng(si * 100 + s * 10 + k), 1.4); e.restore(); c.restore(); }
      }
    });

    // ---- middle terrace: polished obsidian pavers, ember inlay ring, rune studs
    band(c, LV.topStairR, LV.midR, '#2d2932'); band(b, LV.topStairR, LV.midR, '#8c8c8c');
    for (x = -480; x < 480; x += 60) for (y = -480; y < 480; y += 60) {
      var dc = cheb(x + 30, y + 30); if (dc < LV.topStairR || dc > LV.midR) continue;
      var t2 = 42 + R() * 22 + (((x / 60 + y / 60) & 1) ? 7 : 0);
      c.fillStyle = 'rgb(' + ((t2 + 2) | 0) + ',' + ((t2 - 2) | 0) + ',' + ((t2 + 4) | 0) + ')'; c.fillRect(x + 1.2, y + 1.2, 57.6, 57.6);
      var sg = c.createLinearGradient(x, y, x + 60, y + 60); sg.addColorStop(0, 'rgba(255,245,255,0.10)'); sg.addColorStop(0.45, 'rgba(255,245,255,0)'); sg.addColorStop(1, 'rgba(0,0,0,0.14)'); c.fillStyle = sg; c.fillRect(x + 1.2, y + 1.2, 57.6, 57.6);
      c.strokeStyle = 'rgba(8,6,10,0.9)'; c.lineWidth = 1.6; c.strokeRect(x + 1.2, y + 1.2, 57.6, 57.6);
      if (R() < 0.16) { c.fillStyle = 'rgba(150,100,60,0.28)'; c.fillRect(x + 22, y + 22, 16, 16); c.strokeStyle = 'rgba(8,6,10,0.8)'; c.strokeRect(x + 22, y + 22, 16, 16); }
      gv = (150 + R() * 40) | 0; b.fillStyle = 'rgb(' + gv + ',' + gv + ',' + gv + ')'; b.fillRect(x + 1.5, y + 1.5, 57, 57); b.strokeStyle = '#2a2a2a'; b.lineWidth = 2.2; b.strokeRect(x + 1.2, y + 1.2, 57.6, 57.6);
    }
    band(c, LV.midR - 9, LV.midR, '#221e26'); band(c, LV.topStairR, LV.topStairR + 9, '#221e26');
    sq(c, LV.midR - 9, 1.6, 'rgba(170,120,70,0.7)'); sq(c, LV.topStairR + 9, 1.6, 'rgba(170,120,70,0.7)'); sq(c, LV.midR - 0.8, 1.6, 'rgba(230,215,245,0.28)');
    var inl = (LV.topStairR + LV.midR) / 2;
    c.globalCompositeOperation = 'lighter'; sq(c, inl, 30, 'rgba(255,90,20,0.07)'); c.globalCompositeOperation = 'source-over'; sq(e, inl, 26, 'rgb(14,0,0)');
    ember(2.6, function (ctx) { ctx.strokeRect(-inl, -inl, 2 * inl, 2 * inl); });
    for (s = 0; s < 4; s++) {
      (function (s3) { ember(1.8, function (ctx) { seg(ctx, s3, LV.topStairR, -36, LV.midR, -36); seg(ctx, s3, LV.topStairR, 36, LV.midR, 36); }); })(s);
      for (i = -3; i <= 3; i++) { if (!i) continue; var mp = sp(s, inl, i * 88, 0);
        c.fillStyle = '#1b171e'; c.beginPath(); c.arc(mp[0], mp[2], 15, 0, TAU); c.fill(); c.strokeStyle = 'rgba(170,120,70,0.9)'; c.lineWidth = 1.8; c.stroke();
        c.strokeStyle = '#ff8a3a'; var rs = (Rg() * 1e6) | 0; glyph(c, mp[0], mp[2], 8, rng(rs), 1.7); e.strokeStyle = 'rgb(230,0,0)'; glyph(e, mp[0], mp[2], 8, rng(rs), 2); }
    }
    ((MAP && MAP.obstacles) || []).forEach(function (ob) {
      c.fillStyle = '#1b171e'; c.beginPath(); c.arc(ob.x, ob.y, 76, 0, TAU); c.fill();
      var g = c.createRadialGradient(ob.x, ob.y, 40, ob.x, ob.y, 120); g.addColorStop(0, 'rgba(4,2,4,0.7)'); g.addColorStop(1, 'rgba(4,2,4,0)'); c.fillStyle = g; c.beginPath(); c.arc(ob.x, ob.y, 120, 0, TAU); c.fill();
      (function () { ember(2.2, function (ctx) { ctx.beginPath(); ctx.arc(ob.x, ob.y, 72, 0, TAU); ctx.stroke(); }); })();
      for (k = 0; k < 8; k++) { var ga = k / 8 * TAU + 0.39, rs2 = (Rg() * 1e6) | 0; c.strokeStyle = '#ff8a3a'; glyph(c, ob.x + Math.cos(ga) * 60, ob.y + Math.sin(ga) * 60, 5.5, rng(rs2), 1.4); e.strokeStyle = 'rgb(200,0,0)'; glyph(e, ob.x + Math.cos(ga) * 60, ob.y + Math.sin(ga) * 60, 5.5, rng(rs2), 1.6); }
      c.globalCompositeOperation = 'lighter'; blob(c, ob.x, ob.y, 190, '255,110,40', 0.13); c.globalCompositeOperation = 'source-over';
    });

    // ---- top platform: the great rune seal
    var TR = LV.topR;
    c.fillStyle = '#29252e'; c.fillRect(-TR, -TR, 2 * TR, 2 * TR); b.fillStyle = '#909090'; b.fillRect(-TR, -TR, 2 * TR, 2 * TR);
    for (x = -TR; x < TR; x += 42.5) for (y = -TR; y < TR; y += 42.5) { t2 = 44 + R() * 20; c.fillStyle = 'rgb(' + ((t2 + 3) | 0) + ',' + ((t2 - 2) | 0) + ',' + ((t2 + 4) | 0) + ')'; c.fillRect(x + 1, y + 1, 40.5, 40.5); c.strokeStyle = 'rgba(8,6,10,0.9)'; c.lineWidth = 1.4; c.strokeRect(x + 1, y + 1, 40.5, 40.5); b.strokeStyle = '#2a2a2a'; b.lineWidth = 2; b.strokeRect(x + 1, y + 1, 40.5, 40.5); }
    sq(c, TR - 7, 1.6, 'rgba(170,120,70,0.75)'); sq(c, TR - 0.8, 1.6, 'rgba(230,215,245,0.28)');
    var SR = TR * 0.82;
    c.fillStyle = '#16121a'; c.beginPath(); c.arc(0, 0, SR, 0, TAU); c.fill(); b.fillStyle = '#b0b0b0'; b.beginPath(); b.arc(0, 0, SR, 0, TAU); b.fill();
    c.globalCompositeOperation = 'lighter'; blob(c, 0, 0, SR * 1.5, '255,96,24', 0.20); c.globalCompositeOperation = 'source-over'; blob(e, 0, 0, SR * 1.3, '36,0,0', 1);
    function circ(r) { return function (ctx) { ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke(); }; }
    ember(4, circ(SR - 3)); ember(1.6, circ(SR * 0.84)); ember(2.6, circ(SR * 0.6)); ember(1.4, circ(SR * 0.52)); ember(2.4, circ(SR * 0.25));
    ember(2, function (ctx) {       // 8-point star: two squares
      for (var q2 = 0; q2 < 2; q2++) { ctx.beginPath(); for (var m2 = 0; m2 <= 4; m2++) { var aa = m2 * PI / 2 + q2 * PI / 4, rr = SR * 0.6; ctx[m2 ? 'lineTo' : 'moveTo'](Math.cos(aa) * rr, Math.sin(aa) * rr); } ctx.stroke(); }
      for (q2 = 0; q2 < 8; q2++) { var a2 = q2 * PI / 4 + PI / 8; ctx.beginPath(); ctx.moveTo(Math.cos(a2) * SR * 0.25, Math.sin(a2) * SR * 0.25); ctx.lineTo(Math.cos(a2) * SR * 0.52, Math.sin(a2) * SR * 0.52); ctx.stroke(); }
    });
    for (i = 0; i < 20; i++) { var an = i / 20 * TAU, gx = Math.cos(an) * SR * 0.72, gy = Math.sin(an) * SR * 0.72, rs3 = (Rg() * 1e6) | 0;
      [c, e].forEach(function (ctx) { ctx.save(); ctx.translate(gx, gy); ctx.rotate(an + PI / 2); ctx.strokeStyle = ctx === c ? '#ff8f3c' : 'rgb(255,0,0)'; glyph(ctx, 0, 0, SR * 0.075, rng(rs3), ctx === c ? 1.9 : 2.3); ctx.restore(); }); }
    drawFlameSigil(c, 0, 0, SR * 0.17, '#ff8f3c'); drawFlameSigil(e, 0, 0, SR * 0.17, 'rgb(255,60,0)');
    for (s = 0; s < 4; s++) { var cxx = (s & 1 ? 1 : -1) * (TR - 22), czz = (s & 2 ? 1 : -1) * (TR - 22); c.fillStyle = '#1a161d'; c.beginPath(); c.arc(cxx, czz, 20, 0, TAU); c.fill(); c.strokeStyle = 'rgba(170,120,70,0.9)'; c.lineWidth = 1.6; c.stroke(); c.globalCompositeOperation = 'lighter'; blob(c, cxx, czz, 80, '255,120,40', 0.22); c.globalCompositeOperation = 'source-over'; }

    // ---- team start circles
    var spawnX = (MAP && MAP.spawnX) || 705;
    [[-spawnX, '74,150,230', 0], [spawnX, '240,56,48', 1]].forEach(function (d) {
      var tx = d[0], col = d[1]; function em(v) { return d[2] ? 'rgb(' + Math.round(v * 0.3) + ',0,0)' : 'rgb(0,0,' + v + ')'; }      // crimson stays crimson: little ember emissive
      c.globalCompositeOperation = 'lighter'; blob(c, tx, 0, 170, col, 0.20); c.globalCompositeOperation = 'source-over'; blob(e, tx, 0, 120, d[2] ? '30,0,0' : '0,0,40', 1);
      c.fillStyle = 'rgba(18,15,22,0.62)'; c.beginPath(); c.arc(tx, 0, 86, 0, TAU); c.fill();
      c.strokeStyle = 'rgba(' + col + ',0.9)'; c.lineWidth = 6; c.beginPath(); c.arc(tx, 0, 82, 0, TAU); c.stroke(); e.strokeStyle = em(230); e.lineWidth = 5; e.beginPath(); e.arc(tx, 0, 82, 0, TAU); e.stroke();
      c.strokeStyle = 'rgba(8,6,10,0.85)'; c.lineWidth = 1.5; c.beginPath(); c.arc(tx, 0, 86, 0, TAU); c.stroke(); c.beginPath(); c.arc(tx, 0, 78, 0, TAU); c.stroke();
      c.strokeStyle = 'rgba(' + col + ',0.65)'; c.lineWidth = 2; c.beginPath(); c.arc(tx, 0, 56, 0, TAU); c.stroke(); e.strokeStyle = em(120); e.lineWidth = 2; e.beginPath(); e.arc(tx, 0, 56, 0, TAU); e.stroke();
      for (var q2 = 0; q2 < 12; q2++) { var aa = q2 / 12 * TAU, rs4 = (Rg() * 1e6) | 0; [c, e].forEach(function (ctx) { ctx.save(); ctx.translate(tx + Math.cos(aa) * 67, Math.sin(aa) * 67); ctx.rotate(aa + PI / 2); ctx.strokeStyle = ctx === c ? 'rgba(' + col + ',0.9)' : em(170); glyph(ctx, 0, 0, 6.5, rng(rs4), 1.6); ctx.restore(); }); }
      if (d[2] === 0) { drawStar4(c, tx, 0, 40, 'rgba(' + col + ',0.7)'); drawStar4(e, tx, 0, 40, em(110)); } else { drawFlameSigil(c, tx, 0, 34, 'rgba(' + col + ',0.7)'); drawFlameSigil(e, tx, 0, 34, em(110)); }
      b.strokeStyle = '#484848'; b.lineWidth = 3; b.beginPath(); b.arc(tx, 0, 86, 0, TAU); b.stroke(); b.beginPath(); b.arc(tx, 0, 78, 0, TAU); b.stroke();
    });

    // ---- cracks (a third of them glow), scorch marks, ash drifts
    for (i = 0; i < 150; i++) {
      var px = (R() * 2 - 1) * (RX - 20), py = (R() * 2 - 1) * (RX - 20), dd = cheb(px, py), hot = R() < 0.34;
      var onStair = (dd > LV.topR - 10 && dd < LV.topStairR + 10) || (dd > LV.midR - 10 && dd < midG + 30); if (onStair || dd < LV.topR) continue;
      var dir = R() * TAU, steps = 7 + (R() * 14) | 0, path = new Path2D(); path.moveTo(px, py);
      for (k = 0; k < steps; k++) { dir += (R() - 0.5) * 1.3; px += Math.cos(dir) * (6 + R() * 12); py += Math.sin(dir) * (6 + R() * 12); path.lineTo(px, py); if (R() < 0.16) { var bd = dir + (R() < 0.5 ? 1 : -1) * (0.6 + R() * 0.6); path.lineTo(px + Math.cos(bd) * 16, py + Math.sin(bd) * 16); path.moveTo(px, py); } }
      c.lineJoin = 'round';
      if (hot) { c.globalCompositeOperation = 'lighter'; c.strokeStyle = 'rgba(255,90,20,0.10)'; c.lineWidth = 16; c.stroke(path); c.globalCompositeOperation = 'source-over'; }
      c.strokeStyle = 'rgba(6,4,6,0.8)'; c.lineWidth = (hot ? 2.6 : 0.9) + R() * 0.9; c.stroke(path);
      if (hot) { c.strokeStyle = '#ff7a26'; c.lineWidth = 1.0; c.stroke(path); e.strokeStyle = 'rgb(255,0,0)'; e.lineWidth = 1.5; e.stroke(path); e.strokeStyle = 'rgb(22,0,0)'; e.lineWidth = 12; e.stroke(path); }
      b.strokeStyle = '#1a1a1a'; b.lineWidth = 2.4; b.stroke(path);
    }
    c.globalCompositeOperation = 'multiply';
    for (i = 0; i < 40; i++) { px = (R() * 2 - 1) * RX; py = (R() * 2 - 1) * RX; blob(c, px, py, 30 + R() * 60, '40,34,40', 0.5); }
    c.globalCompositeOperation = 'source-over';
    for (i = 0; i < 520; i++) {     // ash drifts: heaped toward the walls, the ziggurat foot and stair corners
      var zone = R(), ax, ay;
      if (zone < 0.5) { var sA = (R() * 4) | 0, pA = sp(sA, RX - 8 - R() * R() * 150, (R() * 2 - 1) * RX, 0); ax = pA[0]; ay = pA[2]; }
      else if (zone < 0.75) { sA = (R() * 4) | 0; pA = sp(sA, ch1 + 6 + R() * 60, (R() * 2 - 1) * (ch1 + 40), 0); ax = pA[0]; ay = pA[2]; }
      else { ax = (R() * 2 - 1) * RX; ay = (R() * 2 - 1) * RX; if (cheb(ax, ay) < LV.midR) { if (R() < 0.6) continue; } }
      blob(c, ax, ay, 16 + R() * 54, R() < 0.7 ? '150,146,156' : '178,172,176', 0.10 + R() * 0.2);
    }
    for (i = 0; i < 2600; i++) { ax = (R() * 2 - 1) * FH; ay = (R() * 2 - 1) * FH; c.fillStyle = R() < 0.5 ? 'rgba(190,186,196,' + (0.10 + R() * 0.2) + ')' : 'rgba(8,6,10,' + (0.15 + R() * 0.25) + ')'; var ds = 0.6 + R() * 1.8; c.fillRect(ax, ay, ds, ds); }
    // AO: at the foot of each stair flight and against the moat edge
    [[LV.topStairR, 1], [midG, 1]].forEach(function (d) { for (k = 0; k < 7; k++) sq(c, d[0] + 2 + k * 2.2, 4.4, 'rgba(4,2,5,' + (0.16 - k * 0.02) + ')'); });
    for (k = 0; k < 10; k++) sq(c, FH - 6, 12 + k * 7, 'rgba(6,3,6,0.03)');
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 0.20; c.globalCompositeOperation = 'overlay'; var nz = noiseCanvas(256, 11, 4); c.fillStyle = c.createPattern(nz, 'repeat'); c.fillRect(0, 0, W, W); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    var mt = mkTex(cv, true, false), bt = mkTex(bv, false, false), et = mkTex(ev, false, false);
    bt.dispose();
    return { map: mt, nrm: mkTex(normalFromHeight(bv, 2.4, false), false, false), em: et, detail: mkTex(nz, false, true), detN: mkTex(normalFromHeight(noiseCanvas(512, 23, 5), 1.5, true), false, true) };
  }

  // ------------------------------------------------------------------ materials / shader patches
  var U = { time: { value: 0 }, cam: { value: null }, fade: { value: null }, noFade: { value: null }, tStone: { value: null }, tRune: { value: null }, tDetail: { value: null }, tEm: { value: null }, tStoneN: { value: null }, tNrm: { value: null }, tDetN: { value: null }, nrmK: { value: 1 }, excite: { value: 0.4 }, px: { value: 800 } };
  var FADE_GLSL = [
    'uniform vec2 uFade; uniform vec3 uCam;',
    'float aDither(){ return fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(0.06711056,0.00583715)))); }',
    'void camFade(vec3 wp){ if(uFade.y>0.0){ float dc=distance(uCam, wp); if(dc<uFade.y && dc<mix(uFade.x,uFade.y,aDither())) discard; } }'
  ].join('\n');
  var NOISE_GLSL = [
    'float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }',
    'float hash3(vec3 p){ return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453); }',
    'float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x), mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),f.x), f.y); }',
    'float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<5;i++){ s+=a*noise(p); p=p*2.03+vec2(17.3,9.1); a*=0.5; } return s; }'
  ].join('\n');
  var LAVA_GLSL = [
    'vec2 lh2(vec2 p){ return fract(sin(vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3))))*43758.5453); }',
    'vec2 plates(vec2 p){ vec2 n=floor(p), f=fract(p); vec2 mg=vec2(0.0), mr=vec2(0.0); float md=8.0; float id=0.0;',
    '  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 g=vec2(float(i),float(j)); vec2 o=lh2(n+g); vec2 r=g+o-f; float d=dot(r,r); if(d<md){ md=d; mr=r; mg=g; id=o.x; } }',
    '  md=8.0;',
    '  for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++){ vec2 g=mg+vec2(float(i),float(j)); vec2 o=lh2(n+g); vec2 r=g+o-f; vec2 dr=r-mr; if(dot(dr,dr)>0.0001) md=min(md,dot(0.5*(mr+r),normalize(dr))); }',
    '  return vec2(md,id); }',
    /* drifting crust plates with bright cracks between them */
    'vec3 lavaCol(vec2 p, float t){',
    '  vec2 w=p+0.42*vec2(noise(p*0.8+vec2(t*0.06,0.0)),noise(p*0.8+vec2(7.3,-t*0.05)));',
    '  vec2 pl=plates(w);',
    '  float pulse=0.5+0.5*sin(t*0.8+pl.y*23.0);',
    '  float crack=1.0-smoothstep(0.0,0.075+0.07*pulse,pl.x);',
    '  float heat=fbm(w*2.6-vec2(t*0.10,0.0));',
    '  vec3 crust=mix(vec3(0.050,0.014,0.010),vec3(0.50,0.06,0.008),smoothstep(0.42,0.80,heat)*(0.35+0.65*pl.y));',
    '  crust*=0.75+0.5*smoothstep(0.0,0.5,pl.x);',
    '  vec3 hot=mix(vec3(1.35,0.26,0.02),vec3(2.0,0.90,0.16),smoothstep(0.45,1.0,crack));',
    '  return mix(crust,hot,crack)+vec3(0.55,0.10,0.010)*exp(-pl.x*9.0); }'
  ].join('\n');
  /* aFx: a = 1 → triplanar basalt, rgb = baked additive glow · a = 0.35 → flat colour, rgb = emissive masked by the rune atlas (uv)
          a = 0 → flat colour, no texture */
  function patchStone(mat, fadeUniform, key) {
    mat.onBeforeCompile = function (sh) {
      sh.uniforms.tStone = U.tStone; sh.uniforms.tStoneN = U.tStoneN; sh.uniforms.tRune = U.tRune; sh.uniforms.uTime = U.time; sh.uniforms.uFade = fadeUniform; sh.uniforms.uCam = U.cam;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aFx;\nvarying vec3 vWP; varying vec3 vWN; varying vec4 vFx; varying vec2 vUv2;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP=(modelMatrix*vec4(transformed,1.0)).xyz; vWN=normalize(mat3(modelMatrix)*objectNormal); vFx=aFx; vUv2=uv;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tStone; uniform sampler2D tStoneN; uniform sampler2D tRune; uniform float uTime;\nvarying vec3 vWP; varying vec3 vWN; varying vec4 vFx; varying vec2 vUv2;\n' + FADE_GLSL)
        .replace('void main() {', 'void main() {\ncamFade(vWP);')
        .replace('#include <map_fragment>', [
          'vec3 bw=pow(abs(vWN),vec3(4.0)); bw/=(bw.x+bw.y+bw.z);',
          'const float SC=1.0/210.0;',
          'vec3 tri=texture2D(tStone,vWP.zy*SC).rgb*bw.x+texture2D(tStone,vWP.xz*SC).rgb*bw.y+texture2D(tStone,vWP.xy*SC).rgb*bw.z;',
          'float texAmt=step(0.9,vFx.a);',
          'diffuseColor.rgb*=mix(vec3(1.0),tri*1.9,texAmt);'
        ].join('\n'))
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(0.46,clamp(0.36+tri.g*0.62,0.36,0.92),texAmt);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor=mix(0.22,0.04,texAmt);')
        .replace('#include <normal_fragment_maps>', [
          '#include <normal_fragment_maps>',
          'if(texAmt>0.5){',
          '  vec2 nA=texture2D(tStoneN,vWP.zy*SC).xy*2.0-1.0; vec2 nB=texture2D(tStoneN,vWP.xz*SC).xy*2.0-1.0; vec2 nC=texture2D(tStoneN,vWP.xy*SC).xy*2.0-1.0;',
          '  vec3 wn=normalize(normalize(vWN)+(vec3(0.0,nA.y,nA.x)*bw.x+vec3(nB.x,0.0,nB.y)*bw.y+vec3(nC.x,nC.y,0.0)*bw.z)*0.9);',
          '  normal=normalize((viewMatrix*vec4(wn,0.0)).xyz);',
          '}'
        ].join('\n'))
        .replace('#include <emissivemap_fragment>', 'float gp=0.70+0.30*sin(uTime*1.7+vWP.x*0.013+vWP.z*0.011+vWP.y*0.02);\ntotalEmissiveRadiance+=vFx.rgb*mix(texture2D(tRune,vUv2).r*gp,0.85+0.15*gp,texAmt);');
    };
    mat.customProgramCacheKey = function () { return 'es_stone2_' + (key || ''); };
    return mat;
  }
  function patchCloth(mat) {
    mat.onBeforeCompile = function (sh) {
      sh.uniforms.uTime = U.time; sh.uniforms.uFade = U.fade; sh.uniforms.uCam = U.cam;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aFx; uniform float uTime; varying vec3 vWP;')
        .replace('#include <begin_vertex>', [
          '#include <begin_vertex>',
          'float sw=(sin(uTime*1.9+aFx.y+aFx.x*3.6)+0.45*sin(uTime*3.3+aFx.y*1.7+aFx.x*7.0))*aFx.z*aFx.x;',
          'transformed+=objectNormal*sw; transformed.y+=abs(sw)*0.12*aFx.x;',
          'vWP=(modelMatrix*vec4(transformed,1.0)).xyz;'
        ].join('\n'));
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWP;\n' + FADE_GLSL)
        .replace('void main() {', 'void main() {\ncamFade(vWP);');
    };
    mat.customProgramCacheKey = function () { return 'es_cloth'; };
    return mat;
  }
  function patchCrowd(mat) {
    mat.onBeforeCompile = function (sh) {
      sh.uniforms.uTime = U.time; sh.uniforms.uFade = U.fade; sh.uniforms.uCam = U.cam; sh.uniforms.uExcite = U.excite;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aFx; uniform float uTime; uniform float uExcite; uniform vec2 uFade; uniform vec3 uCam;')
        .replace('#include <color_vertex>', [
          '#include <color_vertex>',
          'vec3 iPos=(modelMatrix*instanceMatrix*vec4(0.0,0.0,0.0,1.0)).xyz;',
          'float ph=fract(sin(dot(iPos.xz,vec2(12.9898,78.233)))*43758.5453);',
          'float ph2=fract(ph*7.31);',
          'vec3 skin=mix(vec3(0.60,0.36,0.22),vec3(0.30,0.17,0.10),step(0.7,ph2)); skin=mix(skin,vec3(0.72,0.50,0.36),step(ph2,0.3));',
          'vColor.xyz=mix(vColor.xyz,skin*0.40,aFx.x); vColor.xyz*=0.45+0.55*clamp(position.y/40.0,0.0,1.0);'
        ].join('\n'))
        .replace('#include <begin_vertex>', [
          '#include <begin_vertex>',
          'float hot=step(0.55,ph2);',
          'float bob=pow(abs(sin(uTime*(2.2+ph*2.6)+ph*6.2831)),2.0)*(1.2+uExcite*hot*7.0);',
          'float wv=smoothstep(0.80,1.0,sin((iPos.x+iPos.z)*0.004-uTime*0.9+ph*0.6))*8.0*uExcite;',
          'float hf=clamp(position.y/50.0,0.0,1.0);',
          'transformed.y+=(bob+wv)*(0.35+0.65*hf);',
          'transformed.x+=sin(uTime*(1.3+ph)+ph*40.0)*1.6*hf;',
          'transformed.y+=aFx.y*(2.0+3.0*sin(uTime*(5.0+ph*3.0)+ph*20.0))*uExcite;',
          'transformed.x+=aFx.y*sign(position.x)*sin(uTime*(4.0+ph*3.0)+ph*9.0)*2.5;',
          'if(uFade.y>0.0){ float dc=distance(uCam,iPos+vec3(0.0,30.0,0.0)); if(dc<mix(uFade.x,uFade.y,ph)) transformed*=0.0; }'
        ].join('\n'));
    };
    mat.customProgramCacheKey = function () { return 'es_crowd'; };
    return mat;
  }

  // ------------------------------------------------------------------ sky: night, stars, blood moon, volcano, peaks, ember-lit cloud
  var VOL_DIR = null, MOON_DIR = null, KEY_DIR = null;
  function buildSky(S) {
    var mat = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uVol: { value: VOL_DIR }, uMoon: { value: MOON_DIR } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir=position; vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.0); gl_Position=p.xyww; }',
      fragmentShader: [
        'precision highp float;',
        'uniform float uTime; uniform vec3 uVol; uniform vec3 uMoon; varying vec3 vDir;',
        NOISE_GLSL,
        'void main(){',
        '  vec3 d=normalize(vDir); float h=d.y; float hh=max(h,0.0);',
        '  vec2 dxz=normalize(d.xz+vec2(1e-5)); vec2 vz=normalize(uVol.xz);',
        '  float gv=pow(clamp(dot(dxz,vz)*0.5+0.5,0.0,1.0),2.2);',
        '  float dv=atan(dxz.x*vz.y-dxz.y*vz.x, dot(dxz,vz));',          // signed azimuth from the volcano
        '  vec3 zen=vec3(0.020,0.012,0.045);',
        '  vec3 mid=mix(vec3(0.085,0.030,0.105),vec3(0.20,0.045,0.085),gv);',
        '  vec3 hor=mix(vec3(0.30,0.085,0.15),vec3(1.05,0.34,0.09),gv);',
        '  vec3 col=mix(hor,mid,smoothstep(0.0,0.36,hh)); col=mix(col,zen,smoothstep(0.26,0.85,hh));',
        // stars
        '  vec3 sp=d*170.0; vec3 ip=floor(sp); vec3 fp=fract(sp)-0.5; float r=hash3(ip);',
        '  vec3 so=(vec3(hash3(ip+1.7),hash3(ip+2.9),hash3(ip+4.3))-0.5)*0.6;',
        '  float st=step(0.88,r)*smoothstep(0.20,0.02,length(fp-so));',
        '  st*=0.55+0.45*sin(uTime*(1.2+r*37.0)+r*91.0); st*=0.5+2.2*fract(r*13.7);',
        '  col+=mix(vec3(1.0,0.80,0.70),vec3(0.85,0.85,1.0),fract(r*5.3))*st*smoothstep(0.04,0.30,h)*(1.0-0.7*gv*(1.0-smoothstep(0.1,0.5,h)));',
        // faint milky band
        '  float mb=fbm(d.xy*3.0+d.z*2.0)*exp(-pow((d.x*0.6+d.y*0.5-d.z*0.62)*3.2,2.0)); col+=vec3(0.16,0.07,0.16)*mb*smoothstep(0.1,0.4,h);',
        // the huge low moon
        '  vec3 md=normalize(uMoon); vec3 rx=normalize(cross(vec3(0.0,1.0,0.0),md)); vec3 ry=cross(md,rx);',
        '  vec2 q=vec2(dot(d,rx),dot(d,ry))/0.19; float r2=dot(q,q); float front=step(0.0,dot(d,md));',
        '  col+=vec3(1.0,0.42,0.22)*exp(-sqrt(r2)*1.05)*0.50*front;',
        '  if(r2<1.0 && front>0.5){',
        '    vec3 n=vec3(q,sqrt(1.0-r2)); float lit=clamp(dot(n,normalize(vec3(0.55,0.35,0.75)))*0.85+0.40,0.0,1.0);',
        '    float m=fbm(q*2.4+3.0); float cr=smoothstep(0.50,0.62,noise(q*5.0+9.0))*0.22; float mare=smoothstep(0.45,0.65,fbm(q*1.3+20.0))*0.25;',
        '    vec3 mc=mix(vec3(1.0,0.60,0.40),vec3(1.0,0.86,0.72),m)*(0.80+0.34*m-cr-mare)*lit*1.15; mc*=mix(0.70,1.0,sqrt(1.0-r2));',
        '    col=mix(col,mc,smoothstep(1.0,0.965,r2));',
        '  }',
        // ember-lit cloud bands
        '  vec2 cp=d.xz/(hh+0.16); vec2 cw=vec2(uTime*0.006,uTime*0.003);',
        '  float cl=fbm(cp*1.25+cw); float cl2=fbm(cp*3.1-vec2(uTime*0.010,0.0)); float cden=cl*0.72+cl2*0.28;',
        '  float cm=smoothstep(0.40,0.70,cden)*smoothstep(0.012,0.07,h)*smoothstep(0.80,0.22,h);',
        '  float cden2=fbm((cp+vz*0.24)*1.25+cw)*0.72+cl2*0.28;',                 // density toward the volcano → fake self-shadowing
        '  float under=clamp((cden-cden2)*3.4+0.5,0.0,1.0);',
        '  float flash=pow(max(0.0,sin(uTime*0.71)*sin(uTime*0.37+1.3)),18.0);',   // rare, subtle eruption flashes
        '  vec3 cc=mix(vec3(0.060,0.028,0.066),vec3(1.05,0.30,0.08)*(1.0+0.45*flash),(0.18+0.82*gv)*smoothstep(0.60,0.04,h)*(0.30+0.95*under));',
        '  cc+=vec3(0.30,0.27,0.46)*0.11*(1.0-under)*smoothstep(0.08,0.45,h);',   // cool moonlit tops
        '  cc+=vec3(0.9,0.36,0.14)*smoothstep(0.55,0.9,cl2)*0.14;',
        '  col=mix(col,cc,cm*0.86);',
        // volcano smoke plume
        '  float crH=0.33; float py=h-crH; float pxx=dv-py*0.55-0.05*sin(py*9.0+uTime*0.05);',
        '  float pw=0.045+py*0.62; float pd=smoothstep(pw,pw*0.15,abs(pxx))*fbm(vec2(pxx*9.0,h*9.0-uTime*0.035))*1.5;',
        '  pd*=smoothstep(-0.012,0.03,py)*smoothstep(0.62,0.25,py)*1.35;',
        '  vec3 pc=mix(vec3(1.25,0.42,0.10),vec3(0.11,0.065,0.10),smoothstep(0.0,0.20,py+0.05*fbm(vec2(pxx*14.0,h*14.0-uTime*0.05))));',
        '  col=mix(col,pc,clamp(pd,0.0,1.0)*0.92);',
        '  col+=vec3(1.3,0.44,0.10)*exp(-length(vec2(dv*1.4,py*2.2))*13.0)*(0.82+0.14*sin(uTime*1.7)+0.9*flash);',
        // far jagged range
        '  float rg=1.0-abs(2.0*noise(dxz*5.0+3.0)-1.0); float rg2=1.0-abs(2.0*noise(dxz*13.0+7.0)-1.0);',
        '  float m2h=0.035+0.20*pow(rg,1.5)*(0.45+0.55*noise(dxz*2.0+9.0))+0.045*rg2;',
        '  vec3 farC=mix(vec3(0.070,0.032,0.080),hor*0.42,0.30+0.25*gv);',
        '  col=mix(col,farC*(0.8+0.5*smoothstep(m2h-0.04,m2h,h)),smoothstep(m2h+0.0015,m2h-0.0015,h));',
        // the volcano itself
        '  float jag=0.010*noise(vec2(dv*70.0,3.0))+0.005*noise(vec2(dv*190.0,1.0));',
        '  float cone=0.44-abs(dv)*0.50-0.10*abs(dv)*abs(dv)+jag*1.4; float vh=min(cone,crH+jag*0.6-0.012*smoothstep(0.10,0.0,abs(dv)));',
        '  float inV=smoothstep(vh+0.0012,vh-0.0012,h);',
        '  vec3 vc=mix(vec3(0.030,0.016,0.034),vec3(0.085,0.035,0.050),smoothstep(0.0,0.2,h)*noise(vec2(dv*40.0,h*60.0)));',
        '  float fl=h+0.05*noise(vec2(dv*30.0,2.0));',
        '  float stre=smoothstep(0.82,0.97,1.0-abs(2.0*noise(vec2(dv*34.0+fl*3.0,fl*2.0))-1.0))*smoothstep(0.05,crH,h)*smoothstep(0.42,0.0,abs(dv));',
        '  stre*=0.55+0.45*noise(vec2(dv*90.0,h*60.0-uTime*0.25));',
        '  vc+=vec3(1.6,0.46,0.07)*stre+vec3(0.9,0.22,0.04)*exp(-(crH-h)*26.0)*smoothstep(0.16,0.0,abs(dv))*0.8;',
        '  col=mix(col,vc,inV);',
        // near ridge
        '  float m1h=0.02+0.10*fbm(dxz*4.3+11.0)+0.035*(1.0-abs(2.0*noise(dxz*21.0)-1.0));',
        '  vec3 nearC=mix(vec3(0.026,0.014,0.030),hor*0.16,0.30);',
        '  col=mix(col,nearC,smoothstep(m1h+0.0015,m1h-0.0015,h));',
        '  col=mix(col,nearC*0.7,smoothstep(0.0,-0.02,h));',
        '  gl_FragColor=vec4(col,1.0);',
        '}'
      ].join('\n'),
      side: T3.BackSide, depthWrite: false, fog: false
    });
    var mesh = new T3.Mesh(new T3.SphereGeometry(6000, 32, 16), mat);
    mesh.frustumCulled = false; mesh.renderOrder = -10;
    S.scene.add(mesh); S.sky = mesh;
    var gg = new T3.RingGeometry(1, 7000, 40, 1); gg.rotateX(-PI / 2);
    var gm = new T3.Mesh(gg, new T3.MeshBasicMaterial({ color: lin(0x1a1317), fog: true })); gm.position.y = -14; S.scene.add(gm);
  }

  // ------------------------------------------------------------------ colours + prop builders
  var COL = {};
  function initColors() {
    COL.wall = lin(0x5d585f); COL.wallDark = lin(0x444047); COL.trim = lin(0x7e7577); COL.stand = lin(0x4f4a51); COL.standDark = lin(0x3a363c);
    COL.obs = lin(0x322f37); COL.obsL = lin(0x4b4750); COL.iron = lin(0x242228); COL.bronze = lin(0x8a6234); COL.gold = lin(0xc89a40); COL.dark = lin(0x09070a);
    COL.zig = lin(0x615c64); COL.zigD = lin(0x38343c); COL.pillar = lin(0x555057);
    COL.azure = lin(0x3f86d6); COL.crimson = lin(0xd04a36); COL.heat = lin(0xff5a14);
  }
  function bowlGeo() {
    if (GC.bowl) return GC.bowl;
    var pts = [[2, 0], [8, 0.8], [13, 4], [16, 9], [17.6, 10.2], [17.6, 11.6], [15.4, 11.2], [13, 8.5]].map(function (p) { return new T3.Vector2(p[0], p[1]); });
    return (GC.bowl = new T3.LatheGeometry(pts, 10));
  }
  function addBrazier(B, S, m, sc, o) {      // tripod brazier: foot plate, splayed legs, lathed bowl with rim, glowing coals; registers a flame
    var s = sc || 1, k, a, fo = flat(o), go = Object.assign({}, o || {}, glow(EMBER_HOT, 1.9));
    B.add(cyl(11 * s, 13 * s, 3 * s, 8), mul(m, M(0, 1.5 * s, 0)), COL.obs, o);
    for (k = 0; k < 3; k++) { a = k * TAU / 3 + 0.5; B.add(box(2.8 * s, 24 * s, 2.8 * s), mul(m, M(Math.sin(a) * 6.6 * s, 14 * s, Math.cos(a) * 6.6 * s, a, -0.30)), COL.iron, fo); }
    B.add(cyl(5.4 * s, 5.4 * s, 2.2 * s, 6), mul(m, M(0, 16 * s, 0)), COL.bronze, fo);
    B.add(bowlGeo(), mul(m, M(0, 23 * s, 0, 0, 0, 0, s)), COL.bronze, fo);
    B.add(cyl(13.4 * s, 13.4 * s, 1, 8), mul(m, M(0, 31.4 * s, 0)), 0x000000, go);
    for (k = 0; k < 5; k++) { a = k * 1.9; B.add(sph(3.6 * s, 4, 2), mul(m, M(Math.sin(a) * 7 * s, 32.6 * s, Math.cos(a) * 7 * s, a)), 0x000000, go); }
    _v.set(0, 35 * s, 0).applyMatrix4(m); S.flames.push([_v.x, _v.y, _v.z, 17 * s]);
  }
  function addCenser(B, S, m, o) {           // bracket arm + chain + hanging censer; local +Z points out of the wall
    var fo = flat(o), k;
    B.add(box(3.4, 3.4, 20), mul(m, M(0, 0, 9)), COL.iron, fo); B.add(box(3, 12, 3), mul(m, M(0, -6, 3, 0, 0.6)), COL.iron, fo);
    for (k = 0; k < 4; k++) B.add(box(k % 2 ? 0.9 : 2.2, 5.6, k % 2 ? 2.2 : 0.9), mul(m, M(0, -4.5 - k * 5, 17)), COL.iron, fo);
    B.add(cyl(1.2, 6.5, 5, 6), mul(m, M(0, -25, 17)), COL.bronze, fo);
    B.add(cyl(6.6, 6.6, 3.2, 6), mul(m, M(0, -29, 17)), 0x000000, Object.assign({}, o || {}, glow(EMBER_HOT, 1.7)));
    B.add(cyl(6.5, 2.2, 6, 6), mul(m, M(0, -33.5, 17)), COL.bronze, fo);
    B.add(cyl(0.1, 2, 4, 4), mul(m, M(0, -38, 17, 0, PI)), COL.bronze, fo);
    _v.set(0, -27, 17).applyMatrix4(m); S.flames.push([_v.x, _v.y, _v.z, 7]);
  }
  function addGuardian(B, x, y, z, yaw) {    // small crouching horned warden on a plinth (terrace corner ornament)
    var m = M(x, y, z, yaw), sg;
    B.add(box(27, 8, 27), mul(m, M(0, 4, 0)), COL.obs, { ao: [y, y + 8, 0.6] });
    B.add(box(23, 3, 23), mul(m, M(0, 9.5, 0)), COL.obsL);
    B.add(box(27.6, 1.6, 27.6), mul(m, M(0, 5, 0)), 0x000000, glow(EMBER, 1.0));
    B.add(cyl(7.5, 10.5, 13, 6), mul(m, M(0, 17.5, -3)), COL.zig);
    B.add(cyl(5.5, 8.5, 17, 6), mul(m, M(0, 30, 0, 0, 0.30)), COL.zig);
    B.add(box(9.5, 8.5, 10), mul(m, M(0, 42, 5.5, 0, 0.12)), COL.obsL);
    B.add(box(5.4, 4.4, 6), mul(m, M(0, 39.6, 11.5, 0, 0.12)), COL.obsL);
    for (sg = -1; sg <= 1; sg += 2) {
      B.add(cyl(0.1, 2, 11, 4), mul(m, M(sg * 4.4, 50.5, 3, 0, -0.35, -sg * 0.45)), COL.bronze, flat());
      B.add(box(3.8, 17, 4.2), mul(m, M(sg * 6.2, 19.5, 8.5, 0, -0.10)), COL.zig);
      B.add(box(5, 3, 7), mul(m, M(sg * 6.2, 12.4, 10.5)), COL.obsL);
      B.add(box(2.2, 24, 13), mul(m, M(sg * 10, 33, -6, 0, -0.35, sg * 0.22)), COL.zigD);
      B.add(box(2.2, 1.3, 0.8), mul(m, M(sg * 2.5, 43.4, 10.9, 0, 0.12)), 0x000000, glow(EMBER_HOT, 2.2));
    }
    B.add(plane(7, 7), mul(m, M(0, 6, 13.9)), 0x000000, glow(EMBER, 1.6, 6));
  }
  function addTorch(B, S, m, o) {            // wall torch; local +Z points out of the wall
    B.add(box(4, 4, 12), mul(m, M(0, 0, 6)), COL.iron, o);
    B.add(cyl(5.5, 3, 12, 6), mul(m, M(0, 5, 12)), COL.bronze, o);
    B.add(cyl(4.6, 4.6, 1, 6), mul(m, M(0, 11.2, 12)), 0x000000, Object.assign({}, o || {}, glow(EMBER_HOT, 1.8)));
    _v.set(0, 13, 12).applyMatrix4(m); S.flames.push([_v.x, _v.y, _v.z, 12]);
  }
  function addChain(B, m, x0, x1, y, sag, o) {
    var n = 9;
    for (var i = 0; i < n; i++) {
      var u0 = i / n, u1 = (i + 1) / n, xa = x0 + (x1 - x0) * u0, xb = x0 + (x1 - x0) * u1, ya = y - sag * (1 - (2 * u0 - 1) * (2 * u0 - 1)), yb = y - sag * (1 - (2 * u1 - 1) * (2 * u1 - 1));
      var len = Math.hypot(xb - xa, yb - ya);
      B.add(box(len + 1, i % 2 ? 2.4 : 4.2, i % 2 ? 4.2 : 2.4), mul(m, M((xa + xb) / 2, (ya + yb) / 2, 3, 0, 0, Math.atan2(yb - ya, xb - xa))), COL.iron, Object.assign({ fx: FX_FLAT }, o || {}));
    }
    B.add(cyl(3.5, 3.5, 3, 6), mul(m, M(x0, y, 2, 0, PI / 2)), COL.bronze, o); B.add(cyl(3.5, 3.5, 3, 6), mul(m, M(x1, y, 2, 0, PI / 2)), COL.bronze, o);
  }
  function addBanner(Bc, m, w, h, kind, phase, amp) {      // hanging cloth; top edge at local y=0, facing +Z
    var g = new T3.PlaneGeometry(w, h, 3, 6); g.translate(0, -h / 2, 0);
    Bc.add(g, m, 0xffffff, { uv: [kind * 160 / 512, 0, (kind * 160 + 160) / 512, 1], sway: { len: h, phase: phase, amp: amp } }); g.dispose();
  }
  function runePanel(B, m, size, cell, k, o) { B.add(plane(size, size), m, 0x000000, Object.assign({}, o || {}, glow(EMBER, k == null ? 1.5 : k, cell))); }

  // ------------------------------------------------------------------ terrain: the stepped ziggurat + ground + moat
  function buildTerrain(S) {
    var F = new Batch(), B = S.bTer, W = [1, 1, 1], i, k, s;
    // horizontal walkable surfaces (painted top-down texture)
    ring(F, LV.midStairR, 0, RX, 0, W);                                             // ground ring
    ring(F, RX, 0, WALL, 0, W, W, { sides: [0, 2], t: [-GATE_HW - 6, GATE_HW + 6] });   // gate bridges over the moat
    ring(F, LV.topStairR, LV.mid, LV.midR - BV, LV.mid, W);                         // middle terrace
    var tq = LV.topR - BV; F.quad([[-tq, LV.top, -tq], [tq, LV.top, -tq], [tq, LV.top, tq], [-tq, LV.top, tq]], [0, 1, 0], [W, W, W, W]);
    STAIRS.forEach(function (st) {
      for (k = 0; k < st.n; k++) { var y = treadY(st, k), d = st.d0 + k * st.run; ring(F, d, y, d + st.run - BV, y, W); }
      // risers (stone batch, face outward). Every third riser carries a thin ember seam; the centre runner risers glow.
      for (k = 0; k <= st.n; k++) {
        var e = st.d0 + k * st.run, yT = k === 0 ? st.y0 : treadY(st, k - 1), yB = k === st.n ? st.y1 : treadY(st, k);
        var jt = 0.92 + ((k * 7) % 5) * 0.035;
        ring(B, e - BV, yT, e, yT - BV, c3(COL.zig, jt * 1.45), c3(COL.zig, jt * 1.2));          // bevelled nose
        ring(B, e, yT - BV, e, yB, c3(COL.zig, jt), c3(COL.zig, jt * 0.58));
        var gl = glow(EMBER, k % 3 === 1 ? 1.25 : 0.55), uvc = [0.875, 0.125];
        ring(B, e + 0.25, yT - (yT - yB) * 0.28, e + 0.25, yB + (yT - yB) * 0.2, [0, 0, 0], [0, 0, 0], { fx: gl.fx, uv: uvc, t: [-34, 34] });
        if (k % 3 === 1) ring(B, e + 0.2, yB + (yT - yB) * 0.62, e + 0.2, yB + (yT - yB) * 0.42, [0, 0, 0], [0, 0, 0], { fx: glow(EMBER, 0.5).fx, uv: uvc });
      }
    });
    // moat: inner face (seen only from outside) — the outer face is the wall base
    ring(B, RX, 0, RX, GUT_Y - 2, c3(COL.zigD), c3(COL.zigD, 0.5), { fx0: [0.35, 0.09, 0.01, 1], fx1: [0.9, 0.25, 0.03, 1] });
    ring(B, WALL, GUT_Y - 2, WALL + 70, GUT_Y - 2, c3(COL.zigD, 0.5), c3(COL.zigD, 0.32), { fx0: [0.16, 0.035, 0.004, 1], fx1: [0, 0, 0, 1] });      // dark basalt apron under the stands
    ring(B, WALL + 70, GUT_Y - 2, 1320, GUT_Y - 2, c3(COL.zigD, 0.32), c3(COL.zigD, 0.2));
    for (s = 0; s < 4; s += 2) for (i = -1; i <= 1; i += 2) {     // bridge side faces
      var a = sp(s, RX, i * (GATE_HW + 6), 0), b2 = sp(s, WALL, i * (GATE_HW + 6), 0), tg = ST[s];
      B.quad([a, b2, [b2[0], GUT_Y - 2, b2[2]], [a[0], GUT_Y - 2, a[2]]], [tg[0] * i, 0, tg[1] * i], [c3(COL.zigD), c3(COL.zigD), c3(COL.zigD, 0.5), c3(COL.zigD, 0.5)], [[0.3, 0.08, 0.01, 1], [0.3, 0.08, 0.01, 1], [0.9, 0.25, 0.03, 1], [0.9, 0.25, 0.03, 1]]);
    }
    // low balustrade posts on the terrace lip (sparse, knee-high) + braziers on the top platform corners
    function post(x, y, z, hgt) {
      B.add(box(15, 2.5, 15), M(x, y + 1.25, z), COL.obsL);
      B.add(box(11, hgt, 11), M(x, y + hgt / 2, z), COL.obs, { ao: [y, y + hgt, 0.6] });
      B.add(box(14, 3, 14), M(x, y + hgt + 1.5, z), COL.obsL);
      B.add(cyl(0.1, 6.5, 8, 4), M(x, y + hgt + 7, z, PI / 4), 0x000000, glow(EMBER_HOT, 1.5));
      B.add(box(11.6, 2, 11.6), M(x, y + hgt * 0.55, z), 0x000000, glow(EMBER, 1.1));
    }
    var pm = LV.midR - 9, pt = LV.topR - 8;
    for (s = 0; s < 4; s++) {
      [-1, 1].forEach(function (sg) { var p; p = sp(s, pm, sg * pm, LV.mid); if (sg > 0) { var gq = LV.midR - 16; p = sp(s, gq, gq, LV.mid); addGuardian(B, p[0], LV.mid, p[2], Math.atan2(p[0], p[2])); }
        p = sp(s, pm, sg * 56, LV.mid); post(p[0], LV.mid, p[2], 15); p = sp(s, pm, sg * 250, LV.mid); post(p[0], LV.mid, p[2], 15);
        p = sp(s, pt, sg * 56, LV.top); post(p[0], LV.top, p[2], 13); });
      var cxp = (s & 1 ? 1 : -1) * (LV.topR - 22), czp = (s & 2 ? 1 : -1) * (LV.topR - 22);
      addBrazier(B, S, M(cxp, LV.top, czp), 1.15);
    }
    // rune-seal dais: low bronze rims round the painted seal + glowing studs (≤ 1.6 high, purely visual)
    var SRd = LV.topR * 0.82;
    [[SRd, 3.4, 1.6, COL.bronze], [SRd * 0.6, 2.2, 1.0, COL.obsL]].forEach(function (d) {
      var lg = new T3.LatheGeometry([[d[0] + d[1] + 1, 0], [d[0] + d[1], d[2]], [d[0] - d[1], d[2]], [d[0] - d[1] - 1, 0]].map(function (q2) { return new T3.Vector2(q2[0], q2[1]); }), 56);
      B.add(lg, M(0, LV.top, 0), d[3], { fx: FX_FLAT }); lg.dispose();
    });
    for (i = 0; i < 8; i++) { var da = i * PI / 4 + PI / 8, dx = Math.cos(da) * (SRd + 12), dz = Math.sin(da) * (SRd + 12);
      if (cheb(dx, dz) > LV.topR - 10) { dx *= 0.93; dz *= 0.93; }
      B.add(cyl(3.6, 5, 2.2, 6), M(dx, LV.top + 1.1, dz), COL.bronze, { fx: FX_FLAT }); B.add(cyl(2.6, 2.6, 0.6, 6), M(dx, LV.top + 2.3, dz), 0x000000, glow(EMBER_HOT, 1.8)); }
    // floor mesh
    var fg = F.build(), fp = fg.attributes.position, fu = fg.attributes.uv;
    for (i = 0; i < fp.count; i++) fu.setXY(i, fp.getX(i) / (FH * 2) + 0.5, 0.5 - fp.getZ(i) / (FH * 2));
    var ft = paintFloor(S.q); U.tDetail.value = ft.detail; U.tEm.value = ft.em;
    U.tNrm.value = ft.nrm; U.tDetN.value = ft.detN;
    var fm = new T3.MeshStandardMaterial({ map: ft.map, roughness: 0.80, metalness: 0.04 });
    fm.color.setScalar(1.0);
    fm.onBeforeCompile = function (sh) {
      sh.uniforms.tDetail = U.tDetail; sh.uniforms.tEm = U.tEm; sh.uniforms.uTime = U.time; sh.uniforms.tNrm = U.tNrm; sh.uniforms.tDetN = U.tDetN; sh.uniforms.uNrmK = U.nrmK;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vWPf;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPf=(modelMatrix*vec4(transformed,1.0)).xz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tDetail; uniform sampler2D tEm; uniform sampler2D tNrm; uniform sampler2D tDetN; uniform float uNrmK; uniform float uTime; varying vec2 vWPf;\n' + NOISE_GLSL + '\n' + LAVA_GLSL)
        .replace('#include <map_fragment>', '#include <map_fragment>\nfloat d1=texture2D(tDetail,vWPf/61.0).g; float d2=texture2D(tDetail,vWPf/8.7).r; float d3=texture2D(tDetail,vWPf/263.0).r;\ndiffuseColor.rgb*=(0.66+0.68*d1)*(0.80+0.40*d2)*(0.78+0.44*d3);')
        .replace('#include <roughnessmap_fragment>', [
          '#include <roughnessmap_fragment>',
          'float dC=max(abs(vWPf.x),abs(vWPf.y));',
          'float gloss=(1.0-step(170.0,dC))+step(290.0,dC)*(1.0-step(470.0,dC));',          // polished obsidian on the terrace + top
          'roughnessFactor=clamp(mix(0.74,0.50,gloss)+(d2-0.5)*0.30+(d1-0.5)*0.16,0.36,0.95);'
        ].join('\n'))
        .replace('#include <normal_fragment_maps>', [
          '#include <normal_fragment_maps>',
          'vec2 fuv=vec2(vWPf.x,-vWPf.y)/' + (FH * 2).toFixed(1) + '+0.5;',
          'vec2 tn=texture2D(tNrm,fuv).xy*2.0-1.0; vec2 dn=texture2D(tDetN,vWPf/41.0).xy*2.0-1.0; vec2 dn2=texture2D(tDetN,vWPf/9.3).xy*2.0-1.0;',
          'vec3 wn=normalize(vec3((tn.x*1.25+dn.x*0.30+dn2.x*0.22)*uNrmK,1.0,(-tn.y*1.25+dn.y*0.30+dn2.y*0.22)*uNrmK));',
          'normal=normalize((viewMatrix*vec4(wn,0.0)).xyz);'
        ].join('\n'))
        .replace('#include <emissivemap_fragment>', [
          'vec3 em=texture2D(tEm,fuv).rgb;',
          'vec3 lava=vec3(0.0); if(em.g>0.02) lava=lavaCol(vWPf/8.5+vec2(uTime*0.035,uTime*0.022),uTime)*0.92;',
          'float pu=0.82+0.18*sin(uTime*1.3+vWPf.x*0.011+vWPf.y*0.013);',
          'float cr=smoothstep(0.30,0.52,em.r), cb=smoothstep(0.26,0.48,em.b);',            // crisp inlay core + soft halo
          'totalEmissiveRadiance+=vec3(1.0,0.27,0.04)*(cr*1.55+em.r*(1.0-cr)*1.3)*pu+smoothstep(0.35,0.6,em.g)*lava+vec3(0.12,0.45,1.0)*(cb*1.35+em.b*(1.0-cb)*1.2)*pu;'
        ].join('\n'));
    };
    fm.customProgramCacheKey = function () { return 'es_floor2'; };
    var floor = new T3.Mesh(fg, fm); floor.receiveShadow = true; S.scene.add(floor); S.floor = floor; S.mat.floor = fm; S.tris.floor = F.tris();

    // flowing lava in the moat (below floor level, between the floor edge and the wall)
    var L = new Batch();
    for (s = 0; s < 4; s++) L.quad([sp(s, RX - 1, -RX, GUT_Y), sp(s, RX - 1, RX, GUT_Y), sp(s, WALL + 1, WALL, GUT_Y), sp(s, WALL + 1, -WALL, GUT_Y)], [0, 1, 0], [W, W, W, W], null,
      [[-8.2 + s * 3.7, 0], [8.2 + s * 3.7, 0], [8.5 + s * 3.7, 1], [-8.5 + s * 3.7, 1]]);
    var lm = new T3.ShaderMaterial({
      uniforms: { uTime: U.time },
      vertexShader: 'varying vec2 vU; void main(){ vU=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: ['precision highp float; uniform float uTime; varying vec2 vU;', NOISE_GLSL, LAVA_GLSL,
        'void main(){ vec2 p=vec2(vU.x*5.2-uTime*0.05,vU.y*1.55);',
        '  vec3 col=lavaCol(p,uTime);',
        '  col*=0.86+0.14*sin(uTime*1.1+vU.x*5.0);',
        '  col*=0.50+0.50*smoothstep(0.0,0.22,vU.y)*smoothstep(1.0,0.72,vU.y);',
        '  gl_FragColor=vec4(col,1.0); }'].join('\n'),
      fog: false
    });
    var lava = new T3.Mesh(L.build(), lm); S.scene.add(lava); S.lava = lava;
    // additive heat-glow curtain rising from the moat
    var Gb = new Batch(), hc = [0.34, 0.085, 0.012], z0 = [0, 0, 0];
    for (s = 0; s < 4; s++) (s % 2 ? [[-WALL, WALL]] : [[-WALL, -GATE_HW - 6], [GATE_HW + 6, WALL]]).forEach(function (tt) { Gb.quad([sp(s, WALL - 14, tt[0], GUT_Y), sp(s, WALL - 14, tt[1], GUT_Y), sp(s, WALL - 14, tt[1], 74), sp(s, WALL - 14, tt[0], 74)], [-SN[s][0], 0, -SN[s][1]], [hc, hc, z0, z0]); });
    var gmesh = new T3.Mesh(Gb.build(), new T3.MeshBasicMaterial({ vertexColors: true, blending: T3.AdditiveBlending, transparent: true, depthWrite: false, fog: false }));
    gmesh.renderOrder = 4; S.scene.add(gmesh); S.glowCurtain = gmesh;
  }

  // ------------------------------------------------------------------ walls, buttresses, torches, chains, banners
  function buildWalls(S) {
    var B = S.bCast, Bc = S.bCloth, s, i, R = rng(606);
    var wc = c3(COL.wall), wd = c3(COL.wallDark), HOT = [0.62, 0.15, 0.018, 1], WARM = [0.10, 0.025, 0.003, 1];
    function wallBand(y0, y1, c0, c1, f0, f1) {
      [1, 3].forEach(function (sd) { ring(B, WALL, y0, WALL, y1, c0, c1, { sides: [sd], fx0: f0, fx1: f1 }); });
      if (y0 >= GATE_H) ring(B, WALL, y0, WALL, y1, c0, c1, { sides: [0, 2], fx0: f0, fx1: f1 });
      else { ring(B, WALL, y0, WALL, y1, c0, c1, { sides: [0, 2], t: [null, -GATE_HW], fx0: f0, fx1: f1 }); ring(B, WALL, y0, WALL, y1, c0, c1, { sides: [0, 2], t: [GATE_HW, null], fx0: f0, fx1: f1 }); }
    }
    wallBand(GUT_Y - 2, 22, c3(COL.wallDark, 0.8), wd, HOT, WARM);
    wallBand(22, GATE_H, wd, wc, WARM, FX_STONE);
    wallBand(GATE_H, WALL_H - 14, wc, wc);
    ring(B, WALL - 6, WALL_H - 14, WALL - 6, WALL_H, c3(COL.trim), c3(COL.trim, 1.1));            // cornice face
    ring(B, WALL - 6, WALL_H, TIER.e0, WALL_H, c3(COL.stand, 0.9), c3(COL.stand, 0.8));            // wall-top walkway
    // ember inlay line along the wall
    var gl = glow(EMBER, 1.3), uvc = [0.875, 0.125], z = [0, 0, 0];
    [[1, 3, null, null], [0, 2, null, -GATE_HW - 30], [0, 2, GATE_HW + 30, null]].forEach(function (d) { ring(B, WALL - 0.4, 47, WALL - 0.4, 50, z, z, { sides: [d[0], d[1]], t: [d[2], d[3]], fx: gl.fx, uv: uvc }); });
    // string course moulding + carved frieze band under the cornice
    [[1, 3, null, null], [0, 2, null, -GATE_HW - 36], [0, 2, GATE_HW + 36, null]].forEach(function (d) {
      var o2 = { sides: [d[0], d[1]], t: [d[2], d[3]] };
      ring(B, WALL - 3.5, 58, WALL - 3.5, 64, c3(COL.trim, 0.8), c3(COL.trim, 1.05), o2); ring(B, WALL - 3.5, 64, WALL, 64, c3(COL.trim, 1.15), c3(COL.trim, 0.9), o2);
      ring(B, WALL - 1.6, 103, WALL - 1.6, 116, c3(COL.wallDark, 0.62), c3(COL.wallDark, 0.8), o2); ring(B, WALL - 1.6, 116, WALL, 116, c3(COL.trim), c3(COL.trim), o2);
    });
    var Bs = S.bStand, j, zero = lin(0x000000);
    for (s = 0; s < 4; s++) {
      for (var tf = -799; tf <= 800; tf += 34) { if (s % 2 === 0 && Math.abs(tf) < 112) continue;        // smouldering rune frieze
        Bs.add(plane(10, 10), mul(frame(s, WALL, tf, 109.5), M(0, 0, 1.95)), zero, glow(EMBER, 0.42, ((tf + 799) / 34 * 7 + s * 3) % 15 | 0)); }
      for (i = 0; i < 8; i++) {                                                                      // obsidian shards + rubble rising from the moat against the wall
        var ts = -735 + i * 210 + (R() - 0.5) * 80; if (s % 2 === 0 && Math.abs(ts) < 125) continue;
        for (j = 0; j < 3; j++) { var hh = 24 + R() * 44, rr = 5 + R() * 6;
          Bs.add(cyl(0.1, 1, 1, 5), mul(frame(s, WALL - 6 - R() * 8, ts + (j - 1) * 13 + R() * 6, GUT_Y - 4), M(0, hh / 2, 0, R() * 6, (R() - 0.5) * 0.5, (R() - 0.5) * 0.5, rr, hh, rr)), COL.obs, { fx: [0.22, 0.05, 0.006, 1] }); }
        for (j = 0; j < 2; j++) Bs.add(box(1, 1, 1), mul(frame(s, WALL - 6 - R() * 6, ts + (R() - 0.5) * 60, GUT_Y + 1), M(0, 0, 0, R() * 6, R() * 3, R() * 3, 9 + R() * 9, 7 + R() * 6, 8 + R() * 8)), COL.zigD, { fx: [0.30, 0.07, 0.008, 1] });
      }
    }
    for (s = 0; s < 4; s++) {
      var io = { inOnly: true, outDir: SN[s] }, gateSide = s % 2 === 0;
      for (i = 0; i < 8; i++) {                       // buttresses
        var t = -717.5 + i * 205, fr = frame(s, WALL, t, 0);
        B.add(box(38, 150, 18), mul(fr, M(0, 64, 9)), COL.wallDark, Object.assign({ ao: [GUT_Y, 40, 0.55] }, io));
        B.add(box(30, 26, 24), mul(fr, M(0, GUT_Y + 12, 12)), COL.wallDark, Object.assign({ fx: [0.5, 0.13, 0.015, 1] }, io));
        B.add(box(44, 9, 22), mul(fr, M(0, 143.5, 10)), COL.trim, io);
        B.add(cyl(0.1, 17, 20, 4), mul(fr, M(0, 158, 9, PI / 4)), COL.obs, io);
        runePanel(B, mul(fr, M(0, 72, 18.4)), 22, (s * 8 + i) % 15, 1.6, io);
        B.add(box(26, 2.5, 1), mul(fr, M(0, 92, 18.3)), 0x000000, Object.assign({}, io, glow(EMBER, 1.2))); B.add(box(26, 2.5, 1), mul(fr, M(0, 52, 18.3)), 0x000000, Object.assign({}, io, glow(EMBER, 1.2)));
        if (i % 2 === 0) addTorch(B, S, mul(fr, M(0, 108, 18)), io); else addCenser(B, S, mul(fr, M(0, 122, 14)), io);
      }
      for (i = 0; i < 7; i++) {                       // bays between the buttresses
        var tc = -615 + i * 205, fb = frame(s, WALL, tc, 0), px = sp(s, WALL, tc, 0)[0];
        if (gateSide && i === 3) continue;
        if (i % 2 === 0) { addBanner(Bc, mul(fb, M(0, 122, 2.2)), 50, 86, Math.abs(px) < 60 ? 2 : px < 0 ? 0 : 1, R() * 6, 1.6);
          B.add(box(60, 4, 4), mul(fb, M(0, 123, 3)), COL.bronze, io); }
        else { addChain(B, fb, -76, 76, 112, 34, io); runePanel(B, mul(fb, M(0, 82, 0.6)), 40, (s * 5 + i * 3) % 15, 1.25, io);
          B.add(box(52, 52, 2), mul(fb, M(0, 82, -0.6)), COL.obs, io); }
        B.add(box(56, 10, 6), mul(fb, M(0, 17, 3)), COL.wallDark, Object.assign({ fx: [0.3, 0.08, 0.01, 1] }, io));        // lava spout lip
        S.bFall.add(plane(11, 31), mul(fb, M(0, 4.5, 10.8)), 0xffffff, { fx: [R() * 9, 0, 0, 0] });                        // animated lava fall from the spout
        B.add(box(18, 12, 9), mul(fb, M(0, 19, 6)), COL.obs, io);
      }
      for (i = -16; i <= 16; i++) { if (i % 4 === 0 && i % 8 !== 0) continue; B.add(box(32, 15, 9), mul(frame(s, WALL - 1.5, i * 51, WALL_H + 7.5), M(0, 0, 0)), COL.wall, Object.assign({ jit: 0.1, R: R }, io)); }   // merlons
    }
  }

  // ------------------------------------------------------------------ gatehouses + portcullis
  function buildGate(S, s) {
    var B = S.bCast, Bc = S.bCloth, io = { inOnly: true, outDir: SN[s] }, team = s === 2 ? 0 : 1, fr = frame(s, WALL, 0, 0), k;
    var tcol = team ? COL.crimson : COL.azure, thex = team ? 0xff5a4a : 0x4aa3ff;
    [-1, 1].forEach(function (sg) {
      var ft = mul(fr, M(sg * 100, 0, 0));
      B.add(box(60, 224, 46), mul(ft, M(0, 103, -6)), COL.wallDark, Object.assign({ ao: [GUT_Y, 60, 0.55] }, io));
      B.add(box(52, 30, 40), mul(ft, M(0, GUT_Y + 12, 0)), COL.wallDark, Object.assign({ fx: [0.5, 0.13, 0.015, 1] }, io));
      B.add(box(68, 12, 54), mul(ft, M(0, 220, -6)), COL.trim, io);
      for (k = -1; k <= 1; k++) B.add(box(16, 14, 10), mul(ft, M(k * 24, 233, 14)), COL.wall, io);
      B.add(box(8, 150, 2), mul(ft, M(-24, 120, 17.5)), 0x000000, Object.assign({}, io, glow(thex, 1.0))); B.add(box(8, 150, 2), mul(ft, M(24, 120, 17.5)), 0x000000, Object.assign({}, io, glow(thex, 1.0)));
      addBanner(Bc, mul(ft, M(0, 196, 19.5)), 36, 104, team, sg * 2, 1.5);
      addBrazier(B, S, mul(ft, M(0, 226, -6)), 1.5, null);
    });
    B.add(box(150, 54, 30), mul(fr, M(0, GATE_H + 29, 4)), COL.wall, io);                     // lintel block
    B.add(box(142, 64, 34), mul(fr, M(0, 190, -10)), COL.wallDark, io);                       // keep between the towers (hides the raised portcullis)
    B.add(box(150, 8, 40), mul(fr, M(0, 224, -9)), COL.trim, io);
    for (k = -2; k <= 2; k++) B.add(box(18, 14, 10), mul(fr, M(k * 30, 235, 5)), COL.wall, io);
    addBanner(Bc, mul(fr, M(0, 218, 8.2)), 44, 50, 2, 1.3, 1.0);
    [-1, 1].forEach(function (sg) { runePanel(B, mul(fr, M(sg * 46, 190, 7.6)), 26, team ? 5 : 9, 1.5, io); });
    B.add(box(158, 8, 36), mul(fr, M(0, GATE_H + 60, 4)), COL.trim, io);
    B.add(box(46, 46, 2), mul(fr, M(0, GATE_H + 29, 19.6)), COL.obs, io);
    B.add(plane(40, 40), mul(fr, M(0, GATE_H + 29, 21)), 0x000000, Object.assign({}, io, glow(thex, 1.8, team ? 3 : 7)));
    [-1, 1].forEach(function (sg) { B.add(box(26, 26, 12), mul(fr, M(sg * (GATE_HW + 1), GATE_H, 2, 0, 0, PI / 4)), COL.trim, io);          // corbels suggesting an arch
      B.add(box(10, GATE_H, 8), mul(fr, M(sg * (GATE_HW + 3), GATE_H / 2, 3)), COL.trim, io);
      B.add(box(3, GATE_H - 16, 1), mul(fr, M(sg * (GATE_HW + 3), GATE_H / 2, 7.4)), 0x000000, Object.assign({}, io, glow(thex, 1.3))); });
    for (k = -3; k <= 3; k++) { var va = k * 0.33; B.add(box(19, 11, 4), mul(fr, M(Math.sin(va) * 46, GATE_H + 4 + Math.cos(va) * 46 - 22, 20.4, 0, 0, -va)), k === 0 ? COL.bronze : COL.trim, k === 0 ? flat(io) : io); }   // relief arch of voussoirs
    B.add(box(34, 7, 34), mul(fr, M(0, 231, -9)), COL.obsL, io);
    B.add(cyl(0.1, 10, 28, 4), mul(fr, M(0, 262, -9, PI / 4)), 0x000000, glow(thex, 1.5)); B.add(cyl(10, 0.1, 13, 4), mul(fr, M(0, 241.5, -9, PI / 4)), 0x000000, glow(thex, 1.5));      // team crystal
    // portcullis (moves up into the wall)
    var Pb = new Batch(), ir = { fx: FX_FLAT };
    for (k = -4; k <= 4; k++) { Pb.add(box(5, GATE_H, 5), mul(fr, M(k * 14.2, GATE_H / 2, -4)), COL.iron, ir); Pb.add(cyl(0.1, 4, 9, 4), mul(fr, M(k * 14.2, 0.5, -4, 0, PI)), COL.iron, ir); }
    for (k = 0; k < 5; k++) Pb.add(box(GATE_HW * 2, 5, 3.5), mul(fr, M(0, 12 + k * 21, -4)), COL.iron, ir);
    for (k = -4; k <= 4; k++) for (var j = 0; j < 5; j++) Pb.add(box(7, 7, 1.5), mul(fr, M(k * 14.2, 12 + j * 21, -1.4)), COL.bronze, ir);
    var pm = new T3.Mesh(Pb.build(), S.mat.stone); pm.userData.y0 = 0; pm.castShadow = true; S.scene.add(pm); S.gates.push(pm); S.tris.gates = (S.tris.gates || 0) + Pb.tris();
    // tunnel (dark box seen through the opening)
    var tg = new T3.BoxGeometry(GATE_HW * 2, GATE_H + 4, 210); tg.applyMatrix4(mul(fr, M(0, GATE_H / 2 - 1, -106)));
    var tm = new T3.MeshBasicMaterial({ color: lin(0x0c0709), side: T3.BackSide, fog: false });
    tm.onBeforeCompile = function (sh) { sh.uniforms.uFade = U.fade; sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec2 uFade;').replace('void main() {', 'void main() {\nif(uFade.y>0.0) discard;'); };
    tm.customProgramCacheKey = function () { return 'es_tunnel'; };
    S.scene.add(new T3.Mesh(tg, tm));
  }

  // ------------------------------------------------------------------ stands, back wall, corner obelisks
  function buildStands(S) {
    var B = S.bStand, Bc = S.bCloth, k, s, i, R = rng(88);
    for (k = 0; k < TIER.n; k++) {
      var e = TIER.e0 + k * TIER.depth, y = TIER.y0 + k * TIER.rise, sh = 1 - k * 0.03;
      ring(B, e, y, e, y + TIER.rise, c3(COL.standDark, sh * 0.85), c3(COL.stand, sh));
      ring(B, e, y + TIER.rise, e + TIER.depth, y + TIER.rise, c3(COL.stand, sh * 0.95), c3(COL.stand, sh * 0.7));
      if (k % 2 === 0) ring(B, e - 0.4, y + TIER.rise - 5, e - 0.4, y + TIER.rise - 2.5, [0, 0, 0], [0, 0, 0], { fx: glow(EMBER, 0.55).fx, uv: [0.875, 0.125] });
    }
    ring(B, BACK_E, BACK_Y0, BACK_E, BACK_Y1, c3(COL.wallDark, 0.8), c3(COL.wall, 0.9));
    ring(B, BACK_E - 0.5, BACK_Y1 - 24, BACK_E - 0.5, BACK_Y1 - 20, [0, 0, 0], [0, 0, 0], { fx: glow(EMBER, 1.0).fx, uv: [0.875, 0.125] });
    for (s = 0; s < 4; s++) {
      var io = { inOnly: true, outDir: SN[s] };
      for (i = -3; i <= 3; i++) {
        var fb = frame(s, BACK_E, i * 300, 0), px = sp(s, BACK_E, i * 300, 0)[0];
        B.add(box(40, BACK_Y1 - BACK_Y0 + 30, 22), mul(fb, M(0, (BACK_Y0 + BACK_Y1) / 2 + 15, 8)), COL.wallDark, io);
        B.add(cyl(0.1, 22, 34, 4), mul(fb, M(0, BACK_Y1 + 47, 8, PI / 4)), COL.obs, io);
        runePanel(B, mul(fb, M(0, BACK_Y0 + 62, 19.4)), 30, (s * 7 + i + 11) % 15, 1.5, io);
        if (i < 3) { var fm2 = frame(s, BACK_E, i * 300 + 150, 0), pxx = sp(s, BACK_E, i * 300 + 150, 0)[0];
          addBanner(Bc, mul(fm2, M(0, BACK_Y1 - 8, 2.5)), 74, 96, (i + 4) % 2 ? 2 : pxx < 0 ? 0 : 1, R() * 6, 2.2);
          B.add(box(88, 5, 5), mul(fm2, M(0, BACK_Y1 - 6, 3)), COL.bronze, io); }
        if (i % 2) addBrazier(B, S, mul(fb, M(0, BACK_Y1 + 30, 34)), 2.0, null), B.add(box(34, 6, 34), mul(fb, M(0, BACK_Y1 + 27, 34)), COL.wallDark, io), B.add(box(12, 12, 30), mul(fb, M(0, BACK_Y1 + 18, 22)), COL.wallDark, io);
      }
      // stair aisles (darker strips with ember edge) down the stands
      for (i = -2; i <= 2; i++) { if (i === 0 && s % 2 === 0) continue;
        for (k = 0; k < TIER.n; k++) for (var h2 = 0; h2 < 2; h2++) B.add(box(26, TIER.rise / 2, TIER.depth / 2), mul(frame(s, TIER.e0 + k * TIER.depth + (h2 ? 0 : TIER.depth / 2), i * 330 + 165 * (s % 2 ? 0 : 1) * 0, TIER.y0 + k * TIER.rise + (h2 ? TIER.rise * 0.25 : TIER.rise * 0.75)), M(0, 0, h2 ? -TIER.depth * 0.25 : TIER.depth * 0.25 - TIER.depth / 2)), COL.standDark, io); }
    }
    // corner plinths + colossal obelisks
    var Bo = S.bCast;
    for (s = 0; s < 4; s++) {
      var sx = s & 1 ? 1 : -1, sz = s & 2 ? 1 : -1, cx = sx * 950, cz = sz * 950, od = { inOnly: true, outDir: [sx * 0.7071, sz * 0.7071] };
      Bo.add(box(150, 160, 150), M(cx, WALL_H + 80, cz), COL.wallDark, od);
      Bo.add(box(166, 14, 166), M(cx, WALL_H + 167, cz), COL.trim, od);
      Bo.add(box(100, 30, 100), M(cx, WALL_H + 189, cz), COL.wall, od);
      runePanel(Bo, M(cx - sx * 75.6, WALL_H + 90, cz, -sx * PI / 2), 70, (s * 3 + 1) % 15, 1.5); runePanel(Bo, M(cx, WALL_H + 90, cz - sz * 75.6, sz > 0 ? PI : 0), 70, (s * 3 + 2) % 15, 1.5);
      var oy = WALL_H + 204, oh = 360;
      Bo.add(cyl(21, 42, oh, 4), M(cx, oy + oh / 2, cz, PI / 4), COL.obsL, { ao: [oy, oy + oh, 0.75] });
      Bo.add(cyl(0.1, 21, 46, 4), M(cx, oy + oh + 23, cz, PI / 4), 0x000000, glow(EMBER_HOT, 1.6));
      for (k = 0; k < 4; k++) { var hy = oy + 50 + k * 78, rr = 42 - (hy - oy) / oh * 21;
        Bo.add(cyl(rr + 1.2, rr + 2.0, 5, 4), M(cx, hy, cz, PI / 4), 0x000000, glow(EMBER, 1.3));
        runePanel(Bo, M(cx - sx * (rr * 0.7071 + 0.8) - sx * 0.6, hy + 38, cz, -sx * PI / 2, 0, 0), 30, (s + k * 4) % 15, 1.7); runePanel(Bo, M(cx, hy + 38, cz - sz * (rr * 0.7071 + 1.4), sz > 0 ? PI : 0), 30, (s + k * 4 + 2) % 15, 1.7); }
      S.flames.push([cx, oy + oh + 50, cz, 44]);
    }
  }

  // ------------------------------------------------------------------ pillars (one geometry, origin at the base)
  function buildPillarGeo() {
    var B = new Batch(), k, i;
    B.add(cyl(42, 46, 14, 8), M(0, 7, 0, PI / 8), COL.pillar, { ao: [0, 14, 0.6] });
    B.add(cyl(36, 42, 10, 8), M(0, 19, 0, PI / 8), COL.obsL);
    B.add(cyl(29, 33, 172, 8), M(0, 110, 0, PI / 8), COL.pillar, { ao: [24, 120, 0.72] });
    for (k = 0; k < 3; k++) { var y = 62 + k * 52;
      B.add(cyl(33.5 - k * 1.1, 34.2 - k * 1.1, 7, 8), M(0, y, 0, PI / 8), COL.bronze);
      for (i = 0; i < 8; i++) { var a = i * PI / 4, rr = 30.4 - (y + 24 - 24) / 172 * 4 + 1.6; B.add(plane(15, 17), M(Math.sin(a) * rr, y + 24, Math.cos(a) * rr, a), 0x000000, glow(EMBER, 1.5, (i * 3 + k * 5) % 15)); }
    }
    for (i = 0; i < 8; i += 2) { a = i * PI / 4; B.add(box(2.4, 30, 1.2), M(Math.sin(a) * 31.6, 40, Math.cos(a) * 31.6, a), 0x000000, glow(EMBER_HOT, 1.4)); }
    B.add(cyl(40, 30, 14, 8), M(0, 203, 0, PI / 8), COL.obsL);
    B.add(box(72, 9, 72), M(0, 214.5, 0), COL.pillar); B.add(box(74, 2, 74), M(0, 211, 0), 0x000000, glow(EMBER, 1.2));
    B.add(cyl(36, 22, 13, 8), M(0, 225.5, 0), COL.bronze);
    B.add(cyl(33, 33, 1, 8), M(0, 231, 0), 0x000000, glow(EMBER_HOT, 2.0));
    return B;
  }

  // ------------------------------------------------------------------ instanced crowd
  function buildCrowd(S) {
    var R = rng(4711), i, k, s, shapes = [];
    function shape(kind) {
      var B = new Batch(), body = { fx: [0, 0, 0, 0] }, head = { fx: [1, 0, 0, 0] }, arm = { fx: [0, 1, 0, 0] }, wd = kind === 3;
      if (kind === 2) { B.add(cyl(5, 11.5, 40, 6, true), M(0, 20, 0), 0xffffff, body); B.add(sph(6.0, 5, 3), M(0, 44, 0.8), 0xffffff, head); B.add(cyl(0.5, 8, 11, 5, true), M(0, 47.5, -1.2, 0, -0.25), 0xb8b8b8, body); }
      else {
        B.add(cyl(wd ? 9.6 : 7.6, wd ? 8.4 : 9.6, 31, 6, true), M(0, 15.5, 0), 0xffffff, body); B.add(cyl(3.2, wd ? 11.2 : 8.6, 6.5, 6, true), M(0, 34.2, 0), 0xffffff, body); B.add(sph(6.2, 5, 3), M(0, 44.5, 0), 0xffffff, head);
        if (kind === 1) { B.add(cyl(1.5, 2.5, 18, 3, true), M(-10.5, 42, 0, 0, 0, 0.5), 0xffffff, arm); B.add(cyl(1.5, 2.5, 18, 3, true), M(10.5, 42, 0, 0, 0, -0.5), 0xffffff, arm); }
        if (wd) { B.add(cyl(1.5, 5, 5, 4, true), M(-10.5, 36.5, 0, 0, 0, 0.4), 0x8c8c8c, body); B.add(cyl(1.5, 5, 5, 4, true), M(10.5, 36.5, 0, 0, 0, -0.4), 0x8c8c8c, body); B.add(cyl(0.3, 5.6, 7.5, 4, true), M(0, 51.5, 0, PI / 4), 0x9a9a9a, body); }
      }
      return B.build();
    }
    for (k = 0; k < 4; k++) shapes.push(shape(k));
    var seats = [];
    function pushRow(e, y, spacing, stand) {
      for (s = 0; s < 4; s++) for (var t = -e + R() * spacing; t < e; t += spacing) {
        var p = sp(s, e + (R() - 0.5) * 4, t + (R() - 0.5) * 5, y), ax = Math.abs(p[0]), az = Math.abs(p[2]);
        if (Math.abs(ax - 950) < 96 && Math.abs(az - 950) < 96) continue;            // corner plinths
        if (stand && s % 2 === 0 && Math.abs(t) < 150) continue;                     // gatehouse
        if (R() < 0.05) continue;
        seats.push([p[0], p[1], p[2], s, stand ? 1 : 0]);
      }
    }
    for (k = 0; k < TIER.n; k++) for (var r2 = 0; r2 < 2; r2++) pushRow(TIER.e0 + k * TIER.depth + 11 + r2 * 21, TIER.y0 + (k + 1) * TIER.rise - 5 + r2 * 3, 33, false);
    pushRow(WALL + 15, WALL_H, 62, true);
    for (i = seats.length - 1; i > 0; i--) { var j2 = (R() * (i + 1)) | 0, tmp = seats[i]; seats[i] = seats[j2]; seats[j2] = tmp; }
    var pal = [0x8a6f4e, 0xa58a62, 0x6e5a48, 0xb9a887, 0x5a5560, 0x7a4a3a, 0x54586a, 0x9a7a3a, 0xc2b8a2, 0x6a4a5e, 0x4f4a44, 0x8f8f86];
    var az2 = [0x2f6fc0, 0x4a90e0, 0x1f4f96, 0x6fb0f0, 0x3a5f9a], cr = [0xc23a2a, 0xe0523c, 0x8e1f1a, 0xf07a5a, 0xa4382c];
    var counts = [0, 0, 0, 0], kinds = [];
    for (i = 0; i < seats.length; i++) { var r = R(), kd = r < 0.42 ? 0 : r < 0.58 ? 1 : r < 0.85 ? 2 : 3; kinds.push(kd); counts[kd]++; }
    var mat = patchCrowd(new T3.MeshLambertMaterial({ color: 0xffffff }));
    S.mat.crowd = mat; S.crowd = [];
    var dummy = new T3.Object3D(), col = new T3.Color(), _gc = new T3.Color(), idx = [0, 0, 0, 0], meshes = [], tris = 0;
    for (k = 0; k < 4; k++) { var im = new T3.InstancedMesh(shapes[k], mat, counts[k]); im.frustumCulled = false; im.userData.full = counts[k]; im.userData.tri = shapes[k].attributes.position.count / 3; tris += im.userData.tri * counts[k]; meshes.push(im); S.crowd.push(im); S.scene.add(im); }
    for (i = 0; i < seats.length; i++) {
      var st = seats[i], n = SN[st[3]];
      dummy.position.set(st[0], st[1], st[2]); dummy.rotation.set(0, Math.atan2(-n[0], -n[1]) + (R() - 0.5) * 0.7, 0);
      var sc = 1.05 + R() * 0.25; dummy.scale.set(sc * (0.9 + R() * 0.25), sc * (st[4] ? 1.15 : 1), sc); dummy.updateMatrix();
      kd = kinds[i]; meshes[kd].setMatrixAt(idx[kd], dummy.matrix);
      var side = st[0] / (RX + 120), hex, isAz = R() < clamp(0.5 - side * 1.6, 0.04, 0.96);
      if (R() < 0.55) hex = (isAz ? az2 : cr)[(R() * 5) | 0]; else hex = pal[(R() * pal.length) | 0];
      col.set(hex).convertSRGBToLinear(); var gry = (col.r + col.g + col.b) / 3; col.lerp(_gc.setScalar(gry), 0.42).multiplyScalar(0.25 + R() * 0.20);
      meshes[kd].setColorAt(idx[kd], col); idx[kd]++;
    }
    S.crowdTotal = seats.length; S.tris.crowd = tris;
  }

  // ------------------------------------------------------------------ flames + drifting ash / embers
  function buildFlames(S) {
    var g = new T3.PlaneGeometry(3.4, 3.6); g.translate(0, 0.95, 0);
    var mat = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uFade: U.fade },
      vertexShader: [
        'uniform vec2 uFade; varying vec2 vQ; varying float vSeed; varying float vF;',
        'void main(){',
        '  vec3 c=(modelMatrix*instanceMatrix*vec4(0.0,0.0,0.0,1.0)).xyz; float s=length(instanceMatrix[0].xyz);',
        '  vec3 right=normalize(vec3(viewMatrix[0][0],0.0,viewMatrix[2][0]));',
        '  vec3 wp=c+right*position.x*s+vec3(0.0,1.0,0.0)*position.y*s;',
        '  vQ=position.xy; vSeed=fract(sin(dot(c.xz,vec2(12.9898,78.233)))*43758.5453);',
        '  vF=1.0; if(uFade.y>0.0){ vF=smoothstep(uFade.x,uFade.y,distance(cameraPosition,c)); }',
        '  gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.0);',
        '}'].join('\n'),
      fragmentShader: [
        'precision highp float; uniform float uTime; varying vec2 vQ; varying float vSeed; varying float vF;',
        NOISE_GLSL,
        'void main(){',
        '  float t=uTime*1.5+vSeed*17.0; float x=vQ.x, y=vQ.y;',
        '  float n1=noise(vec2(x*2.3+vSeed*7.0,y*1.5-t*2.0)); float n2=noise(vec2(x*4.6-3.0,y*3.0-t*3.3)); float n3=noise(vec2(x*9.0,y*6.0-t*5.0));',
        '  float yy=clamp(y,0.0,2.4);',
        '  float wob=(n1-0.5)*0.62*yy;',
        '  float w=0.56*(1.0-smoothstep(0.0,2.15,y))+0.03;',
        '  float body=smoothstep(w,w*0.2,abs(x+wob))*smoothstep(-0.16,0.08,y)*smoothstep(2.25,0.75,y+(n2-0.5)*1.1);',
        '  float core=body*(0.50+0.62*n2+0.22*n3);',
        '  vec3 col=mix(vec3(1.0,0.16,0.02),vec3(1.0,0.56,0.12),smoothstep(0.15,0.62,core));',
        '  col=mix(col,vec3(1.0,0.93,0.66),smoothstep(0.62,1.05,core)*(1.0-0.35*yy));',
        '  vec2 hq=vec2(x,(y-0.6)*0.8); float halo=exp(-dot(hq,hq)*1.35)*0.26*(0.86+0.14*sin(t*6.0));',
        '  vec3 o=col*core*1.3+vec3(1.0,0.42,0.12)*halo;',
        '  gl_FragColor=vec4(o*vF,1.0);',
        '}'].join('\n'),
      blending: T3.AdditiveBlending, depthWrite: false, transparent: true, fog: false
    });
    var im = new T3.InstancedMesh(g, mat, S.flames.length), d = new T3.Object3D();
    for (var i = 0; i < S.flames.length; i++) { var f = S.flames[i]; d.position.set(f[0], f[1], f[2]); d.scale.setScalar(f[3]); d.updateMatrix(); im.setMatrixAt(i, d.matrix); }
    im.frustumCulled = false; im.renderOrder = 5; S.scene.add(im); S.flameMesh = im;
  }
  function buildEmbers(S) {
    var N = 1900, pos = [], seed = [], R = rng(8088), i, p;
    for (i = 0; i < N; i++) {
      var ember = i % 5 < 3, x, z, rr = R();
      if (ember && rr < 0.42) { p = sp((R() * 4) | 0, RX + 4 + R() * 26, (R() * 2 - 1) * WALL, 0); x = p[0]; z = p[2]; }                    // from the moat
      else if (ember && rr < 0.78) { p = sp((R() * 4) | 0, LV.midStairR + 6 + R() * 12, (R() * 2 - 1) * (LV.midStairR + 14), 0); x = p[0]; z = p[2]; }   // from the foot channel
      else if (ember && rr < 0.88) { x = (R() - 0.5) * 240; z = (R() - 0.5) * 240; }
      else { x = (R() * 2 - 1) * (RX + 80); z = (R() * 2 - 1) * (RX + 80); }
      pos.push(x, R() * 460, z); seed.push(R(), R(), R(), ember ? 1 : 0);
    }
    var g = new T3.BufferGeometry(); g.setAttribute('position', new T3.Float32BufferAttribute(pos, 3)); g.setAttribute('aSeed', new T3.Float32BufferAttribute(seed, 4));
    var mat = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uPx: U.px },
      vertexShader: [
        'attribute vec4 aSeed; uniform float uTime; uniform float uPx; varying float vA; varying float vK;',
        'void main(){',
        '  vec3 p=position; float k=step(0.5,aSeed.w);',
        '  p.y=mod(p.y+uTime*mix(-5.0,16.0+aSeed.x*34.0,k),460.0);',          // ash sinks, embers rise
        '  p.x+=sin(uTime*(0.3+aSeed.y)+aSeed.z*6.2831)*mix(34.0,15.0,k)+k*sin(p.y*0.03+aSeed.x*9.0)*10.0+uTime*0.0;',
        '  p.z+=cos(uTime*(0.25+aSeed.x*0.5)+aSeed.y*6.2831)*mix(34.0,15.0,k);',
        '  vec4 mv=modelViewMatrix*vec4(p,1.0);',
        '  float size=mix(3.2+aSeed.x*4.4,1.6+aSeed.y*2.8,k);',
        '  gl_PointSize=clamp(size*uPx/max(-mv.z,1.0),1.0,48.0);',
        '  float near=smoothstep(20.0,90.0,-mv.z);',
        '  vA=mix(0.075*(0.6+0.4*sin(uTime*0.7+aSeed.z*30.0)),(0.6+0.4*sin(uTime*(3.0+aSeed.z*6.0)+aSeed.x*30.0))*smoothstep(460.0,200.0,p.y)*smoothstep(0.0,20.0,p.y),k)*near;',
        '  vK=k; gl_Position=projectionMatrix*mv;',
        '}'].join('\n'),
      fragmentShader: [
        'precision highp float; varying float vA; varying float vK;',
        'void main(){ vec2 q=gl_PointCoord-0.5; float d=length(q)*2.0; float a=mix(smoothstep(1.0,0.45,d)*0.8,smoothstep(0.55,0.10,d)+0.28*smoothstep(1.0,0.2,d),vK);',
        '  vec3 c=mix(vec3(0.80,0.74,0.80),mix(vec3(1.0,0.30,0.05),vec3(1.0,0.82,0.45),smoothstep(0.6,0.0,d)),vK);',
        '  gl_FragColor=vec4(c*a*vA,1.0); }'].join('\n'),
      blending: T3.AdditiveBlending, depthWrite: false, transparent: true, fog: false
    });
    var pts = new T3.Points(g, mat); pts.frustumCulled = false; pts.renderOrder = 6; S.scene.add(pts); S.embers = pts; S.emberN = N;
  }

  // ------------------------------------------------------------------ BUILD
  var S = null;
  A.build = function (scene, renderer, opts) {
    T3 = window.THREE; opts = opts || {};
    if (S && S.scene === scene) return;
    _v = new T3.Vector3(); _n = new T3.Vector3(); _nm = new T3.Matrix3(); _e1 = new T3.Vector3(); _e2 = new T3.Vector3();
    _q = new T3.Quaternion(); _s = new T3.Vector3(); _p = new T3.Vector3(); _eu = new T3.Euler();
    initColors(); initTerrain();
    var q = opts.quality == null ? 2 : opts.quality, i;
    S = A._s = { scene: scene, renderer: renderer, q: q, flames: [], gates: [], mat: {}, pillars: [], lights: [], tris: {}, bCast: new Batch(), bStand: new Batch(), bCloth: new Batch(), bTer: new Batch(), bFall: new Batch() };
    ANISO = Math.max(1, Math.min(8, (renderer && renderer.capabilities && renderer.capabilities.getMaxAnisotropy) ? renderer.capabilities.getMaxAnisotropy() : 4));
    VOL_DIR = new T3.Vector3(0.50, 0.2, -0.87).normalize(); MOON_DIR = new T3.Vector3(-0.80, 0.43, 0.56).normalize();
    KEY_DIR = new T3.Vector3(-0.46, 0.74, 0.50).normalize();
    U.cam.value = new T3.Vector3(); U.fade.value = new T3.Vector2(0, 0); U.noFade.value = new T3.Vector2(0, 0);
    var bas = makeBasaltTex(q); U.tStone.value = bas.map; U.tStoneN.value = bas.nrm; U.tRune.value = makeRuneTex();

    scene.background = lin(0x0c0612);
    scene.fog = new T3.FogExp2(0x000000, 0.00026); scene.fog.color.copy(lin(0x4a1c26));
    buildSky(S);
    var _t0 = (window.performance || Date).now();

    // ---- lights: cool moon key (shadows) + violet/ember hemisphere + warm volcano rim + ambient
    var sun = new T3.DirectionalLight(0xffffff, 1.55); sun.color.copy(lin(0xd6dcff));
    sun.position.copy(KEY_DIR).multiplyScalar(1700); sun.target.position.set(0, 0, 0);
    scene.add(sun); scene.add(sun.target); S.sun = sun;
    (function fitShadow() {
      var cam = sun.shadow.camera, m = new T3.Matrix4().lookAt(sun.position, sun.target.position, new T3.Vector3(0, 1, 0)); m.setPosition(sun.position); m.invert();
      var mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9], v = new T3.Vector3(), j;
      // lateral fit = the receivers only (floor square, terraces, pillar tops); depth range = everything that can cast
      [[RX + 8, -8], [RX + 8, 60], [LV.midR + 8, LV.mid + 100], [410, LV.mid + 250], [LV.topR + 8, LV.top + 110]].forEach(function (b2) {
        for (j = 0; j < 4; j++) { v.set((j & 1 ? 1 : -1) * b2[0], b2[1], (j & 2 ? 1 : -1) * b2[0]).applyMatrix4(m); mn[0] = Math.min(mn[0], v.x); mn[1] = Math.min(mn[1], v.y); mx[0] = Math.max(mx[0], v.x); mx[1] = Math.max(mx[1], v.y); } });
      for (j = 0; j < 8; j++) { v.set((j & 1 ? 1 : -1) * (WALL + 40), (j & 2 ? 420 : -10), (j & 4 ? 1 : -1) * (WALL + 40)).applyMatrix4(m); mn[2] = Math.min(mn[2], v.z); mx[2] = Math.max(mx[2], v.z); }
      cam.left = mn[0]; cam.right = mx[0]; cam.bottom = mn[1]; cam.top = mx[1]; cam.near = Math.max(10, -mx[2] - 60); cam.far = -mn[2] + 60; cam.updateProjectionMatrix();
      sun.shadow.bias = -0.00035; sun.shadow.normalBias = 0.9; sun.shadow.radius = 2.0;
    })();
    var hemi = new T3.HemisphereLight(0xffffff, 0xffffff, 0.78); hemi.color.copy(lin(0x9093b8)); hemi.groundColor.copy(lin(0xb8603c)); scene.add(hemi); S.hemi = hemi;
    var amb = new T3.AmbientLight(0xffffff, 0.16); amb.color.copy(lin(0xffb090)); scene.add(amb);
    var rim = new T3.DirectionalLight(0xffffff, 0.55); rim.color.copy(lin(0xff8a4a)); rim.position.set(0.5, 0.42, -0.76).multiplyScalar(1000); scene.add(rim);     // volcano-side warm rim, no shadow

    // ---- materials
    S.mat.stone = patchStone(new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.04 }), U.fade, 'env');
    S.mat.terrain = patchStone(new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.04 }), U.noFade, 'ter');
    S.mat.cloth = patchCloth(new T3.MeshLambertMaterial({ vertexColors: true, map: makeBannerTex(), side: T3.FrontSide, alphaTest: 0.5 }));

    // ---- structure
    buildTerrain(S); buildWalls(S); buildGate(S, 0); buildGate(S, 2); buildStands(S);
    var mTer = new T3.Mesh(S.bTer.build(), S.mat.terrain); mTer.castShadow = true; mTer.receiveShadow = true; scene.add(mTer); S.terrain = mTer;
    var mCast = new T3.Mesh(S.bCast.build(), S.mat.stone); mCast.castShadow = true; mCast.receiveShadow = true; scene.add(mCast);
    var mStand = new T3.Mesh(S.bStand.build(), S.mat.stone); scene.add(mStand);
    var mCloth = new T3.Mesh(S.bCloth.build(), S.mat.cloth); mCloth.frustumCulled = false; scene.add(mCloth);
    S.tris.terrain = S.bTer.tris(); S.tris.cast = S.bCast.tris(); S.tris.stand = S.bStand.tris(); S.tris.cloth = S.bCloth.tris();
    // animated lava falls (wall spouts → moat)
    var fallMat = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uFade: U.fade, uCam: U.cam },
      vertexShader: 'attribute vec4 aFx; varying vec2 vU; varying vec3 vWP; varying float vS; void main(){ vU=uv; vS=aFx.x; vWP=(modelMatrix*vec4(position,1.0)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vWP,1.0); }',
      fragmentShader: ['precision highp float; uniform float uTime; varying vec2 vU; varying vec3 vWP; varying float vS;', NOISE_GLSL, FADE_GLSL,
        'void main(){ camFade(vWP);',
        '  float t=uTime; float n=noise(vec2(vU.x*4.0+vS,vU.y*2.6+t*2.3+vS)); float n2=noise(vec2(vU.x*11.0+vS,vU.y*6.0+t*3.9));',
        '  float w=0.30+0.20*smoothstep(1.0,0.0,vU.y)+0.10*n; float edge=smoothstep(w,w-0.14,abs(vU.x-0.5+(n2-0.5)*0.10));',
        '  if(edge<0.12) discard;',
        '  vec3 col=mix(vec3(1.05,0.16,0.012),vec3(1.9,0.80,0.14),smoothstep(0.25,0.85,n*0.6+n2*0.5)*edge);',
        '  col=mix(col,vec3(0.30,0.03,0.004),smoothstep(0.62,0.80,n2)*0.7);',            // cooling crust flecks carried down
        '  gl_FragColor=vec4(col*(0.6+0.4*edge),1.0); }'].join('\n'),
      fog: false
    });
    var mFall = new T3.Mesh(S.bFall.build(), fallMat); scene.add(mFall); S.tris.falls = S.bFall.tris();
    S.bCast = S.bStand = S.bCloth = S.bTer = S.bFall = null;

    // ---- pillars (one geometry, per-pillar material so each fades independently) — they stand on the terrain
    var pb = buildPillarGeo(), pg = pb.build(), obs = (MAP && MAP.obstacles) || [];
    obs.forEach(function (ob) {
      var base = MAP.height(ob.x, ob.y);
      var m = patchStone(new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.04 }), U.noFade, 'pillar');
      var mesh = new T3.Mesh(pg, m); mesh.position.set(ob.x, base, ob.y); mesh.castShadow = true; mesh.receiveShadow = true;
      scene.add(mesh); S.pillars.push({ mesh: mesh, mat: m, ob: ob, op: 1, base: base });
      S.flames.push([ob.x, base + 240, ob.y, 46]);
      if (S.lights.length < 4) { var pl = new T3.PointLight(0xffffff, 1.5, 760, 1.4); pl.color.copy(lin(0xff8a3c)); pl.position.set(ob.x * 0.93, base + 282, ob.y * 0.93); scene.add(pl); S.lights.push(pl); }
    });
    S.tris.pillars = pb.tris() * obs.length;

    buildCrowd(S); buildFlames(S); buildEmbers(S);
    S.buildMs = Math.round((window.performance || Date).now() - _t0);
    for (var k in GC) { GC[k].dispose(); } GC = {};
    // sanity check of the rendered surface against the gameplay height function
    var dev = 0; if (MAP) for (i = 0; i <= 2000; i++) { var xx = -RX + i * (2 * RX / 2000), zz = (i * 37 % 200) - 100; dev = Math.max(dev, Math.abs(A.surfaceY(xx, zz) - MAP.height(xx, zz)), Math.abs(A.surfaceY(zz, xx) - MAP.height(zz, xx))); }
    S.maxDev = dev; if (dev > 6 && window.console) console.warn('[sanctum] rendered surface deviates from G.MAPS.sanctum.height by ' + dev.toFixed(2));
    A.setQuality(q);
  };

  // ------------------------------------------------------------------ QUALITY
  A.setQuality = function (q) {
    if (!S) return; q = q < 0 ? 0 : q > 2 ? 2 : (q | 0); S.q = q;
    var r = S.renderer, sun = S.sun, size = Math.min(q >= 2 ? 4096 : 2048, (r && r.capabilities && r.capabilities.maxTextureSize) || 2048), on = q > 0;
    if (sun.castShadow !== on || sun.shadow.mapSize.x !== size) {
      sun.castShadow = on; sun.shadow.mapSize.set(size, size);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
      if (r && r.shadowMap) { if (on) r.shadowMap.enabled = true; r.shadowMap.needsUpdate = true; }
    }
    var frac = q >= 2 ? 1 : q === 1 ? 0.62 : 0.27;
    S.crowd.forEach(function (im) { im.count = Math.max(1, Math.floor(im.userData.full * frac)); });
    S.embers.geometry.setDrawRange(0, Math.floor(S.emberN * (q >= 2 ? 1 : q === 1 ? 0.55 : 0.25)));
    U.nrmK.value = q > 0 ? 1 : 0.55;
  };

  // ------------------------------------------------------------------ UPDATE
  var _size = null;
  A.update = function (dt, t, state, camera, focus) {
    if (!S) return;
    dt = dt > 0.1 ? 0.1 : (dt || 0);
    U.time.value = t;
    var i, phase = state && state.phase, gate = state && state.gate != null ? clamp(state.gate, 0, 1) : 0;
    for (i = 0; i < S.gates.length; i++) { var gm = S.gates[i], e = gate * gate * (3 - 2 * gate); gm.position.y = gm.userData.y0 + e * (GATE_H + 2) + (gate > 0 && gate < 1 ? Math.sin(t * 60) * 0.5 : 0); }
    var target = phase === 'fight' ? 0.85 : phase === 'over' ? 1.0 : phase === 'prep' ? 0.6 : 0.4;
    U.excite.value += (target - U.excite.value) * Math.min(1, dt * 1.5);
    for (i = 0; i < S.lights.length; i++) S.lights[i].intensity = 1.5 * (0.88 + 0.09 * Math.sin(t * 9.1 + i * 2.1) + 0.06 * Math.sin(t * 23.7 + i * 5.3));
    if (camera) {
      var cp = camera.position;
      S.sky.position.copy(cp); U.cam.value.copy(cp);
      if (!_size) _size = new T3.Vector2();
      S.renderer.getDrawingBufferSize(_size);
      U.px.value = _size.y / (2 * Math.tan((camera.fov || 55) * PI / 360));
      // camera outside the floor square → open up the wall / stands / crowd / props near it
      var ox = Math.abs(cp.x) - RX, oz = Math.abs(cp.z) - RX, dOut = Math.max(ox, oz);
      var s = sstep(0, 28, dOut) * (1 - sstep(430, 500, cp.y));
      var dEdge = dOut > 0 ? Math.hypot(Math.max(ox, 0), Math.max(oz, 0)) : 0, r0 = Math.max(300, dEdge + 130);
      U.fade.value.set(r0 * s, (r0 + 80) * s);
      // pillar occlusion fade
      for (i = 0; i < S.pillars.length; i++) {
        var p = S.pillars[i], want = 1;
        if (focus) {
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
        var tr = p.op < 0.995;
        if (p.mat.transparent !== tr) { p.mat.transparent = tr; p.mat.needsUpdate = true; }
        p.mat.opacity = p.op; p.mesh.renderOrder = tr ? 3 : 0;
      }
    }
  };

  /* Menu: a slow cinematic orbit (radius ≈ 900, height 480–560) looking at the ziggurat. */
  A.menuOrbit = function (t, camera) {
    var a = t * 0.06 + 2.2, ca = Math.cos(a), sa = Math.sin(a);
    camera.position.set(ca * 900, 520 + 40 * Math.sin(t * 0.09), sa * 900);
    camera.lookAt(ca * -40, 70, sa * -40);
  };
  A.stats = function () {
    if (!S) return null; var tot = 0, k; for (k in S.tris) tot += S.tris[k];
    return { tris: S.tris, total: Math.round(tot), crowd: S.crowdTotal, flames: S.flames.length, maxDev: S.maxDev };
  };
})();
