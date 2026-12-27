/* 25-arena-foundry.js — "Cinderdeep Foundry": an abandoned smelting hall open to a cold night sky (layered map).
   API (same semantics as G.Arenas.sanctum; self-contained — builds into its OWN scene: sky, fog, all lights):
     G.Arenas.foundry.build(scene, renderer, opts) · update(dt, t, state, camera, focus) · setQuality(q) · menuOrbit(t, camera) · stats()
     extra: surfaceY(x, z) → Y of the rendered walkable surface · verify() → largest difference from G.MAPS.foundry.height.
   The terrain is generated from G.MAPS.foundry.height(): the function is scanned for its cliff lines and slope breaks, the
   ground is meshed between them (ramps are true slopes) and a sheer wall is raised wherever two neighbouring patches differ.
   Bridges come from G.MAPS.foundry.decks (a slab with its top at deck.z and exactly the deck footprint, thin structure below);
   a deck fades when the followed character is underneath it. Only the paint and the wall dressing use dims.
   Steam vents (map pads) read state.dev: a tall steam column when READY, wisps + a filling pressure ring while RECHARGING.
   Everything is procedural. Static geometry is merged by material; repeated things are instanced. */
(function () {
  'use strict';
  var G = window.G = window.G || {};
  G.Arenas = G.Arenas || {};
  var A = G.Arenas.foundry = {};
  var T3 = window.THREE, PI = Math.PI, TAU = PI * 2;
  var RX = 820, WALL = 850, WALL_H = 130, FH = 860, GATE_HW = 64, GATE_H = 104, PEN_H = 44;
  var TIER = { e0: 880, y0: 130, n: 5, depth: 48, rise: 28 }, BACK_E = TIER.e0 + TIER.n * TIER.depth, BACK_Y0 = TIER.y0 + TIER.n * TIER.rise, BACK_Y1 = BACK_Y0 + 70;
  var MAP = null, D = null, CELLS = [], GXL = [], GZL = [], MINH = 0, ANISO = 8;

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
  var FX_IRON = [0, 0, 0, 1], FX_FLAT = [0, 0, 0, 0], WHITE_UV = [0.84, 0.09, 0.91, 0.16];
  function flat(o) { return Object.assign({}, o || {}, { fx: FX_FLAT }); }
  function glow(hex, k) { var c = lin(hex); k = k == null ? 1 : k; return { fx: [c.r * k, c.g * k, c.b * k, 0.35], uv: WHITE_UV }; }
  var EMBER = 0xff6a1c, TEAL = 0x66e8d8, HOT = [0.20, 0.05, 0.007, 1], WARM = [0.045, 0.011, 0.002, 1];

  // ------------------------------------------------------------------ geometry batching
  var _v = null, _n = null, _nm = null, _e1 = null, _e2 = null, _q = null, _s = null, _p = null, _eu = null;
  function Batch() { this.p = []; this.n = []; this.u = []; this.c = []; this.f = []; }
  /* add(geo, matrix, color, o) — o: {fx:[r,g,b,texAmt], uv:[u0,v0,u1,v1], ao:[y0,y1,dark], inOnly + outDir:[x,z]} */
  Batch.prototype.add = function (geo, m, color, o) {
    o = o || {};
    var g = geo.index ? geo.toNonIndexed() : geo;
    var P = g.attributes.position, N = g.attributes.normal, U2 = g.attributes.uv;
    var col = (color && color.isColor) ? color : lin(color == null ? 0xffffff : color);
    var fx = o.fx || FX_IRON, ao = o.ao, uvr = o.uv, od = o.inOnly ? o.outDir : null;
    if (m) _nm.getNormalMatrix(m);
    var tp = [], i, k;
    for (i = 0; i < P.count; i++) {
      _v.fromBufferAttribute(P, i); if (m) _v.applyMatrix4(m);
      _n.fromBufferAttribute(N, i); if (m) _n.applyMatrix3(_nm).normalize();
      tp.push(_v.x, _v.y, _v.z, _n.x, _n.y, _n.z);
    }
    for (var t = 0; t < P.count; t += 3) {
      if (od) {
        var a = t * 6, b = a + 6, c = a + 12;
        _e1.set(tp[b] - tp[a], tp[b + 1] - tp[a + 1], tp[b + 2] - tp[a + 2]);
        _e2.set(tp[c] - tp[a], tp[c + 1] - tp[a + 1], tp[c + 2] - tp[a + 2]);
        _e1.cross(_e2).normalize();
        var outw = _e1.x * od[0] + _e1.z * od[1];
        if (_e1.y < -0.5 || (outw > 0.3 && _e1.y < 0.5)) continue;
      }
      for (k = 0; k < 3; k++) {
        i = t + k; var q = i * 6;
        this.p.push(tp[q], tp[q + 1], tp[q + 2]); this.n.push(tp[q + 3], tp[q + 4], tp[q + 5]);
        var uu = U2 ? U2.getX(i) : 0, vv = U2 ? U2.getY(i) : 0;
        if (uvr) { uu = uvr[0] + (uvr[2] - uvr[0]) * uu; vv = uvr[1] + (uvr[3] - uvr[1]) * vv; }
        this.u.push(uu, vv);
        var s = 1;
        if (ao) { var tt = clamp((tp[q + 1] - ao[0]) / (ao[1] - ao[0]), 0, 1); s *= ao[2] + (1 - ao[2]) * tt; }
        this.c.push(col.r * s, col.g * s, col.b * s);
        this.f.push(fx[0], fx[1], fx[2], fx[3]);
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
      var p = v[j], cc = cols[j], ff = fxs ? fxs[j] : FX_IRON, uv = uvs[j];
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

  // square-ring helpers: side 0 = +X wall, 1 = +Z, 2 = -X, 3 = -Z. e = half extent, t = along the side.
  var SN = [[1, 0], [0, 1], [-1, 0], [0, -1]], ST = [[0, 1], [-1, 0], [0, -1], [1, 0]];
  function sp(s, e, t, y) { return [SN[s][0] * e + ST[s][0] * t, y, SN[s][1] * e + ST[s][1] * t]; }
  /* wframe: local +X = tangent, +Y up, +Z = the given horizontal normal (nx, nz) */
  function wframe(px, py, pz, nx, nz) { var m = new T3.Matrix4(); m.set(nz, 0, nx, px, 0, 1, 0, py, -nx, 0, nz, pz, 0, 0, 0, 1); return m; }
  function frame(s, e, t, y) { var p = sp(s, e, t, y); return wframe(p[0], p[1], p[2], -SN[s][0], -SN[s][1]); }   // +Z toward the arena centre
  function c3(c, k) { k = k == null ? 1 : k; return [c.r * k, c.g * k, c.b * k]; }
  /* ring: a band joining profile points (e0,y0)→(e1,y1) on all four sides. Up-going faces the centre, outward-going faces up. */
  function ring(B, e0, y0, e1, y1, c0, c1, o) {
    o = o || {}; c1 = c1 || c0;
    var sides = o.sides || [0, 1, 2, 3], fx0 = o.fx0 || o.fx || FX_IRON, fx1 = o.fx1 || o.fx || FX_IRON;
    var dO = e1 - e0, dy = y1 - y0, l = Math.hypot(dO, dy), nO = -dy / l, nY = dO / l, uv = o.uv ? [o.uv, o.uv, o.uv, o.uv] : null;
    for (var i = 0; i < sides.length; i++) {
      var s = sides[i], ta = o.t && o.t[0] != null, tb = o.t && o.t[1] != null;
      var A0 = sp(s, e0, ta ? o.t[0] : -e0, y0), B0 = sp(s, e0, tb ? o.t[1] : e0, y0), B1 = sp(s, e1, tb ? o.t[1] : e1, y1), A1 = sp(s, e1, ta ? o.t[0] : -e1, y1);
      B.quad([A0, B0, B1, A1], [SN[s][0] * nO, nY, SN[s][1] * nO], [c0, c0, c1, c1], [fx0, fx0, fx1, fx1], uv);
    }
  }
  var GLOW_UV = [0.875, 0.125];

  // ------------------------------------------------------------------ terrain definition (from the map's dims)
  function initTerrain() {
    MAP = (G.MAPS && G.MAPS.foundry) || null;
    D = Object.assign({ gorgeX: 180, gorgeY: 700, floorZ: -300, ledgeX: 100, ledgeY0: 250, ledgeZ: -150, rampX1: 260, rampY1: 560, lowY0: 60 }, (MAP && MAP.dims) || {});
    RX = (MAP && MAP.arena && MAP.arena.rx) || 820;
    var HF = MAP ? MAP.height : function () { return 0; }, STEP = G.STEP || 20;
    /* scan height() along one axis on rows 10 apart: every cliff (a jump of more than a step) and every slope break becomes a grid line */
    function lines(axis) {
      var set = {}, out = [-WALL, WALL], r, c, k;
      function h(u, v) { return axis ? HF(v, u) : HF(u, v); }
      function add(u) { u = Math.round(u * 100) / 100; if (!set[u]) { set[u] = 1; out.push(u); } }
      for (r = -RX + 5; r < RX; r += 10) {
        var prev2 = null, prev = null;
        for (c = -RX + 5; c < RX; c += 10) {
          var cur = h(c, r), lo, hi, mid;
          if (prev != null && Math.abs(cur - prev) > STEP) {                 // a cliff between c-10 and c
            lo = c - 10; hi = c; var hl = prev, hh = cur;
            for (k = 0; k < 24; k++) { mid = (lo + hi) / 2; var hm = h(mid, r); if (Math.abs(hm - hl) > Math.abs(hm - hh)) hi = mid; else { lo = mid; hl = hm; } }
            add((lo + hi) / 2); prev2 = null; prev = cur; continue;
          } else if (prev2 != null && Math.abs(prev2 - 2 * prev + cur) > 0.01) {   // a slope break between c-20 and c
            var sA = h(c - 20 + 0.02, r) - h(c - 20, r), sB = h(c, r) - h(c - 0.02, r);
            lo = c - 20; hi = c;
            for (k = 0; k < 24; k++) { mid = (lo + hi) / 2; var sm = h(mid + 0.01, r) - h(mid - 0.01, r); if (Math.abs(sm - sA) < Math.abs(sm - sB)) lo = mid; else hi = mid; }
            add((lo + hi) / 2); prev2 = null; prev = cur; continue;
          }
          prev2 = prev; prev = cur;
        }
      }
      out.sort(function (a, b) { return a - b; });
      return out;
    }
    GXL = lines(0); GZL = lines(1); CELLS = []; MINH = 0;
    var e = 0.01, i, j;
    for (i = 0; i < GXL.length - 1; i++) for (j = 0; j < GZL.length - 1; j++) {
      var x0 = GXL[i], x1 = GXL[i + 1], z0 = GZL[j], z1 = GZL[j + 1];
      var cl = { x0: x0, x1: x1, z0: z0, z1: z1, h00: HF(x0 + e, z0 + e), h10: HF(x1 - e, z0 + e), h11: HF(x1 - e, z1 - e), h01: HF(x0 + e, z1 - e) };
      // snap the 0.01 inset away so flat patches are exactly flat and ramps meet their landings exactly
      ['h00', 'h10', 'h11', 'h01'].forEach(function (k2) { cl[k2] = Math.round(cl[k2] * 20) / 20; MINH = Math.min(MINH, cl[k2]); });
      CELLS.push(cl);
    }
  }
  function cellAt(i, j) { return CELLS[i * (GZL.length - 1) + j]; }
  /* Y of the rendered ground under (x, z) — bilinear over the rendered patch. Exactly on a shared edge the lower patch wins. */
  A.surfaceY = function (x, z) {
    var y = 1e9, i, c, h, u, v;
    for (i = 0; i < CELLS.length; i++) {
      c = CELLS[i]; if (x < c.x0 || x > c.x1 || z < c.z0 || z > c.z1) continue;
      u = (x - c.x0) / (c.x1 - c.x0); v = (z - c.z0) / (c.z1 - c.z0);
      h = (c.h00 * (1 - u) + c.h10 * u) * (1 - v) + (c.h01 * (1 - u) + c.h11 * u) * v; if (h < y) y = h;
    }
    return y > 1e8 ? 0 : y;
  };
  /* Y of the rendered top of deck number i under (x, z), or null when (x, z) is outside the rendered slab */
  A.deckY = function (i, x, z) {
    var d = S && S.decks[i]; if (!d) return null;
    var lx = (x - d.cx) * d.ux + (z - d.cz) * d.uz, lz = -(x - d.cx) * d.uz + (z - d.cz) * d.ux;
    return Math.abs(lx) <= d.L / 2 && Math.abs(lz) <= d.w ? d.top : null;
  };
  /* verify(): ground on a 10-unit grid (points within 3 units of a cliff edge are skipped), every deck on a 5-unit grid over
     its footprint ±12 (height and footprint must both match G.onDeck), and every pillar against its collider. */
  A.verify = function () {
    var m = (G.MAPS && G.MAPS.foundry), max = 0, n = 0, at = null, x, z, dk = 0, dn = 0, foot = 0;
    if (!m) return null;
    if (!CELLS.length) initTerrain();
    for (x = -RX; x <= RX; x += 10) for (z = -RX; z <= RX; z += 10) {
      var h = m.height(x, z);
      if (Math.abs(m.height(x + 3, z) - h) > 4 || Math.abs(m.height(x - 3, z) - h) > 4 || Math.abs(m.height(x, z + 3) - h) > 4 || Math.abs(m.height(x, z - 3) - h) > 4) continue;
      var d = Math.abs(A.surfaceY(x, z) - h); n++; if (d > max) { max = d; at = [x, z]; }
    }
    if (S) (m.decks || []).forEach(function (dc, i) {
      var xa = Math.min(dc.x0, dc.x1) - dc.w - 12, xb = Math.max(dc.x0, dc.x1) + dc.w + 12, za = Math.min(dc.y0, dc.y1) - dc.w - 12, zb = Math.max(dc.y0, dc.y1) + dc.w + 12;
      for (x = xa + 1.3; x < xb; x += 5) for (z = za + 1.7; z < zb; z += 5) {
        var on = G.onDeck(dc, x, z), ry = A.deckY(i, x, z);
        if (on !== (ry != null)) foot++; else if (on) { dn++; dk = Math.max(dk, Math.abs(ry - dc.z)); }
      }
    });
    return { n: n, maxDev: max, at: at, deckSamples: dn, deckDev: dk, deckFootprintMismatch: foot, pillarOver: S ? S.pillarOver : null, ok: max <= 4 && dk <= 4 && foot === 0 && (!S || S.pillarOver <= 0.01) };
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
  function normalFromHeight(cv, strength, wrap) {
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
  function rivet(c, x, y, r) {
    c.fillStyle = 'rgba(0,0,0,0.55)'; c.beginPath(); c.arc(x + r * 0.35, y + r * 0.45, r * 1.15, 0, TAU); c.fill();
    c.fillStyle = 'rgba(205,210,216,0.95)'; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
    c.fillStyle = 'rgba(255,255,255,0.7)'; c.beginPath(); c.arc(x - r * 0.3, y - r * 0.3, r * 0.4, 0, TAU); c.fill();
  }
  function makeIronTex(q) {        // riveted, soot-streaked iron plate, greyscale (tinted by vertex colours), tileable
    var s = 512, K = q >= 1 ? 2 : 1, cv = canvas(s * K, s * K), c = cv.getContext('2d'), R = rng(2025), i, r, x;
    c.scale(K, K); c.fillStyle = '#8e9094'; c.fillRect(0, 0, s, s);
    var rows = 4, rh = s / rows;
    for (r = 0; r < rows; r++) {
      var y = r * rh, x0 = (r % 2) * 96, ws = [176, 160, 176];
      for (var pass = 0, px = x0 - s; pass < 6; pass++) {
        var w = ws[pass % 3], tone = 128 + ((pass * 5 + r * 3) % 4) * 12 + R() * 14;
        c.fillStyle = 'rgb(' + (tone | 0) + ',' + (tone | 0) + ',' + ((tone + 3) | 0) + ')'; c.fillRect(px, y, w, rh);
        var gr = c.createLinearGradient(0, y, 0, y + rh); gr.addColorStop(0, 'rgba(255,255,255,0.16)'); gr.addColorStop(0.2, 'rgba(255,255,255,0)'); gr.addColorStop(0.75, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.30)');
        c.fillStyle = gr; c.fillRect(px, y, w, rh);
        c.strokeStyle = 'rgba(10,11,14,0.95)'; c.lineWidth = 3.4; c.strokeRect(px, y, w, rh);
        c.strokeStyle = 'rgba(255,255,255,0.22)'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(px + 3, y + rh - 3); c.lineTo(px + 3, y + 3.4); c.lineTo(px + w - 3, y + 3.4); c.stroke();
        for (x = 16; x < w; x += 32) { rivet(c, px + x, y + 11, 3.3); rivet(c, px + x, y + rh - 11, 3.3); }
        for (var yy = 32; yy < rh - 12; yy += 32) { rivet(c, px + 11, y + yy, 3.3); rivet(c, px + w - 11, y + yy, 3.3); }
        px += w;
      }
    }
    for (i = 0; i < 70; i++) {     // soot / rain streaks running down
      var sx = R() * s, sy = R() * s, sl = 40 + R() * 150, g2 = c.createLinearGradient(0, sy, 0, sy + sl), dk = R() < 0.72;
      g2.addColorStop(0, dk ? 'rgba(8,8,10,0.34)' : 'rgba(190,120,70,0.20)'); g2.addColorStop(1, 'rgba(8,8,10,0)');
      c.fillStyle = g2; var sw = 3 + R() * 10; c.fillRect(sx, sy, sw, sl); c.fillRect(sx - s, sy, sw, sl); c.fillRect(sx, sy - s, sw, sl);
    }
    for (i = 0; i < 5000; i++) { c.fillStyle = R() < 0.6 ? 'rgba(8,8,12,' + (0.05 + R() * 0.14) + ')' : 'rgba(255,255,255,' + (0.03 + R() * 0.07) + ')'; var d = 0.8 + R() * 2.2; c.fillRect(R() * s, R() * s, d, d); }
    for (i = 0; i < 60; i++) { c.strokeStyle = 'rgba(235,240,245,' + (0.08 + R() * 0.14) + ')'; c.lineWidth = 0.7; var qx = R() * s, qy = R() * s, qa = R() * TAU, ql = 10 + R() * 40; c.beginPath(); c.moveTo(qx, qy); c.lineTo(qx + Math.cos(qa) * ql, qy + Math.sin(qa) * ql); c.stroke(); }
    c.globalAlpha = 0.30; c.globalCompositeOperation = 'overlay'; c.drawImage(noiseCanvas(256, 5, 4), 0, 0, s, s); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    return { map: mkTex(cv, true, true), nrm: mkTex(normalFromHeight(cv, 1.5, true), false, true) };
  }
  function makeMaskTex() {         // tiny emissive mask atlas: only the solid white cell is used (glow panels)
    var cv = canvas(64, 64), c = cv.getContext('2d'); c.fillStyle = '#000'; c.fillRect(0, 0, 64, 64); c.fillStyle = '#fff'; c.fillRect(48, 48, 16, 16);
    return mkTex(cv, false, true);
  }
  function drawStar4(c, x, y, r, fill) { c.beginPath(); for (var i = 0; i < 8; i++) { var a = i * PI / 4 - PI / 2, rr = i % 2 ? r * 0.28 : r; c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } c.closePath(); c.fillStyle = fill; c.fill(); }
  function drawFlameSigil(c, x, y, r, fill) {
    c.beginPath(); c.moveTo(x, y - r); c.bezierCurveTo(x + r * 0.9, y - r * 0.2, x + r * 0.75, y + r * 0.9, x, y + r);
    c.bezierCurveTo(x - r * 0.75, y + r * 0.9, x - r * 0.9, y - r * 0.1, x - r * 0.25, y - r * 0.35); c.bezierCurveTo(x - r * 0.1, y - r * 0.1, x + r * 0.1, y - r * 0.5, x, y - r); c.closePath(); c.fillStyle = fill; c.fill();
  }

  // ------------------------------------------------------------------ the painted top-down floor (colour + bump + emissive masks)
  /* One texture covers ±FH and is projected straight down onto every walkable surface (iron floor, bridge, ramps, trench).
     Emissive mask channels: R = warm glow, G = cooling slag (cracks are drawn by the shader), B = azure glow. */
  function paintFloor(q) {
    var W = q >= 2 ? 4096 : 2048, S1 = W / (FH * 2), W2 = q >= 1 ? 2048 : 1024, S2 = W2 / (FH * 2);
    var cv = canvas(W, W), c = cv.getContext('2d'), bv = canvas(W2, W2), b = bv.getContext('2d'), ev = canvas(W2, W2), e = ev.getContext('2d');
    var R = rng(7741), i, k, x, y, sx, sy;
    c.setTransform(S1, 0, 0, S1, W / 2, W / 2); b.setTransform(S2, 0, 0, S2, W2 / 2, W2 / 2); e.setTransform(S2, 0, 0, S2, W2 / 2, W2 / 2);
    c.fillStyle = '#39414a'; c.fillRect(-FH, -FH, 2 * FH, 2 * FH); b.fillStyle = '#808080'; b.fillRect(-FH, -FH, 2 * FH, 2 * FH); e.fillStyle = '#000'; e.fillRect(-FH, -FH, 2 * FH, 2 * FH);
    function blob(ctx, bx, by, r, col, a) { var g = ctx.createRadialGradient(bx, by, 0, bx, by, r); g.addColorStop(0, 'rgba(' + col + ',' + a + ')'); g.addColorStop(1, 'rgba(' + col + ',0)'); ctx.fillStyle = g; ctx.fillRect(bx - r, by - r, r * 2, r * 2); }
    function riv(px, py, r) {
      c.fillStyle = 'rgba(0,0,0,0.5)'; c.beginPath(); c.arc(px + 0.6, py + 0.7, r * 1.25, 0, TAU); c.fill();
      c.fillStyle = 'rgba(132,142,152,0.95)'; c.beginPath(); c.arc(px, py, r, 0, TAU); c.fill();
      b.fillStyle = '#e8e8e8'; b.beginPath(); b.arc(px, py, r * 1.1, 0, TAU); b.fill();
    }
    function hazard(x0, y0, w, h, a) {      // worn yellow / black warning band
      c.save(); c.beginPath(); c.rect(x0, y0, w, h); c.clip();
      c.fillStyle = '#c79a1c'; c.fillRect(x0, y0, w, h); c.fillStyle = '#15161a';
      for (var d = -h - w; d < w + h; d += 22) { c.beginPath(); c.moveTo(x0 + d, y0); c.lineTo(x0 + d + 11, y0); c.lineTo(x0 + d + 11 + h, y0 + h); c.lineTo(x0 + d + h, y0 + h); c.closePath(); c.fill(); }
      c.fillStyle = 'rgba(30,32,36,' + (a == null ? 0.25 : a) + ')'; c.fillRect(x0, y0, w, h);
      c.restore(); c.strokeStyle = 'rgba(6,7,9,0.9)'; c.lineWidth = 1.2; c.strokeRect(x0, y0, w, h);
      b.fillStyle = '#909090'; b.fillRect(x0, y0, w, h);
    }
    function brass(x0, y0, w, h) {
      var hz = w > h, g = hz ? c.createLinearGradient(0, y0, 0, y0 + h) : c.createLinearGradient(x0, 0, x0 + w, 0);
      g.addColorStop(0, '#7c5a22'); g.addColorStop(0.3, '#e0b458'); g.addColorStop(0.6, '#b98a36'); g.addColorStop(1, '#6a4c1c');
      c.fillStyle = g; c.fillRect(x0, y0, w, h); c.strokeStyle = 'rgba(6,5,4,0.9)'; c.lineWidth = 1; c.strokeRect(x0, y0, w, h);
      b.fillStyle = '#d0d0d0'; b.fillRect(x0, y0, w, h);
      c.fillStyle = 'rgba(50,34,10,0.8)'; for (var d = 10; d < (hz ? w : h); d += 20) { c.beginPath(); c.arc(hz ? x0 + d : x0 + w / 2, hz ? y0 + h / 2 : y0 + d, 1.3, 0, TAU); c.fill(); }
    }
    function rect2(x0, y0, x1, y1) { return [Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)]; }

    // ---- main floor: big riveted iron plates, staggered
    var PW = 82, PH = 82;
    for (y = -FH; y < FH; y += PH) {
      var off = (Math.round((y + FH) / PH) % 2) * PW / 2;
      for (x = -FH - off; x < FH; x += PW) {
        var tone = 50 + R() * 20, blu = 7 + R() * 6;
        c.fillStyle = 'rgb(' + (tone | 0) + ',' + ((tone + 5) | 0) + ',' + ((tone + blu + 4) | 0) + ')'; c.fillRect(x + 0.8, y + 0.8, PW - 1.6, PH - 1.6);
        var g = c.createLinearGradient(x, y, x + PW, y + PH); g.addColorStop(0, 'rgba(210,230,255,0.10)'); g.addColorStop(0.5, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.16)'); c.fillStyle = g; c.fillRect(x + 0.8, y + 0.8, PW - 1.6, PH - 1.6);
        c.strokeStyle = 'rgba(7,8,11,0.95)'; c.lineWidth = 1.7; c.strokeRect(x + 0.8, y + 0.8, PW - 1.6, PH - 1.6);
        c.strokeStyle = 'rgba(200,220,240,0.14)'; c.lineWidth = 0.7; c.beginPath(); c.moveTo(x + 2.4, y + PH - 3); c.lineTo(x + 2.4, y + 2.4); c.lineTo(x + PW - 3, y + 2.4); c.stroke();
        var gv = (132 + R() * 40) | 0; b.fillStyle = 'rgb(' + gv + ',' + gv + ',' + gv + ')'; b.fillRect(x + 1, y + 1, PW - 2, PH - 2); b.strokeStyle = '#2c2c2c'; b.lineWidth = 2.2; b.strokeRect(x + 0.8, y + 0.8, PW - 1.6, PH - 1.6);
        for (k = 0; k < 4; k++) { riv(x + 7 + k * 22.7, y + 6.5, 1.5); riv(x + 7 + k * 22.7, y + PH - 6.5, 1.5); }
        riv(x + 6.5, y + 29, 1.5); riv(x + 6.5, y + 53, 1.5); riv(x + PW - 6.5, y + 29, 1.5); riv(x + PW - 6.5, y + 53, 1.5);
        if (R() < 0.22) {      // checker-plate patch
          c.strokeStyle = 'rgba(190,205,220,0.20)'; c.lineWidth = 0.9;
          for (var ty = 16; ty < PH - 12; ty += 7) for (var tx = 16; tx < PW - 12; tx += 7) { var dg = ((tx + ty) / 7) & 1 ? 1 : -1; c.beginPath(); c.moveTo(x + tx - 2, y + ty - 2 * dg); c.lineTo(x + tx + 2, y + ty + 2 * dg); c.stroke(); }
        }
      }
    }
    for (i = 0; i < 520; i++) blob(c, (R() * 2 - 1) * FH, (R() * 2 - 1) * FH, 30 + R() * 100, R() < 0.62 ? '8,9,12' : '120,140,160', 0.07 + R() * 0.13);       // soot + worn patches
    var GX = D.gorgeX, GY = D.gorgeY, LX = D.ledgeX, LY = D.ledgeY0, RX1 = D.rampX1, RY1 = D.rampY1, LOW = D.lowY0;
    for (i = 0; i < 260; i++) { var sxx = (R() < 0.5 ? -1 : 1) * (RX1 + 8 + R() * R() * 190), syy = (R() * 2 - 1) * (GY + 60); blob(c, sxx, syy, 24 + R() * 60, '6,5,6', 0.16 + R() * 0.2); }   // soot thick near the gorge
    for (i = 0; i < 90; i++) { c.strokeStyle = 'rgba(210,225,240,' + (0.06 + R() * 0.10) + ')'; c.lineWidth = 0.6 + R() * 0.6; var qx = (R() * 2 - 1) * RX, qy = (R() * 2 - 1) * RX, qa = R() * TAU, ql = 20 + R() * 70; c.beginPath(); c.moveTo(qx, qy); c.lineTo(qx + Math.cos(qa) * ql, qy + Math.sin(qa) * ql); c.stroke(); }
    // warm spill on the plateaus from the gorge far below
    c.globalCompositeOperation = 'lighter';
    for (k = 0; k < 2; k++) { sx = k ? 1 : -1; var wg = c.createLinearGradient(sx * GX, 0, sx * (GX + 210), 0); wg.addColorStop(0, 'rgba(255,96,24,0.16)'); wg.addColorStop(1, 'rgba(255,96,24,0)'); c.fillStyle = wg; var rr0 = rect2(sx * GX, -GY - 30, sx * (GX + 210), GY + 30); c.fillRect(rr0[0], rr0[1], rr0[2], rr0[3]); }
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = 'rgba(10,11,14,0.45)'; c.beginPath(); c.rect(-FH, -FH, 2 * FH, 2 * FH); c.rect(-RX + 14, -RX + 14, 2 * RX - 28, 2 * RX - 28); c.fill('evenodd');
    c.strokeStyle = '#a07a30'; c.lineWidth = 3; c.strokeRect(-RX + 14, -RX + 14, 2 * RX - 28, 2 * RX - 28); c.strokeStyle = 'rgba(5,5,6,0.9)'; c.lineWidth = 1; c.strokeRect(-RX + 16, -RX + 16, 2 * RX - 32, 2 * RX - 32);

    function each4(fn) { for (var q4 = 0; q4 < 4; q4++) fn(q4 & 1 ? 1 : -1, q4 & 2 ? 1 : -1); }
    function hz(x0, z0, x1, z1, a) { var r = rect2(x0, z0, x1, z1); hazard(r[0], r[1], r[2], r[3], a); }
    function br(x0, z0, x1, z1) { var r = rect2(x0, z0, x1, z1); brass(r[0], r[1], r[2], r[3]); }
    function aoX(xe, dir, za, zb, em) { for (var q = 0; q < 7; q++) { var r = rect2(xe, za, xe + dir * (3 + q * 3.6), zb); c.fillStyle = 'rgba(0,0,0,0.12)'; c.fillRect(r[0], r[1], r[2], r[3]); if (em) { e.fillStyle = 'rgba(0,0,0,0.13)'; e.fillRect(r[0], r[1], r[2], r[3]); } } }
    function aoZ(ze, dir, xa, xb, em) { for (var q = 0; q < 7; q++) { var r = rect2(xa, ze, xb, ze + dir * (3 + q * 3.6)); c.fillStyle = 'rgba(0,0,0,0.12)'; c.fillRect(r[0], r[1], r[2], r[3]); if (em) { e.fillStyle = 'rgba(0,0,0,0.13)'; e.fillRect(r[0], r[1], r[2], r[3]); } } }
    /* a grated ramp running along z between za and zb; up = +1 when uphill is toward +z. Yellow chevrons point uphill. */
    function rampPaint(xa, xb, za, zb, up) {
      var r = rect2(xa, za, xb, zb), xc = (xa + xb) / 2, hw = Math.abs(xb - xa) / 2, z, q;
      c.fillStyle = '#23272d'; c.fillRect(r[0], r[1], r[2], r[3]); b.fillStyle = '#707070'; b.fillRect(r[0], r[1], r[2], r[3]);
      c.strokeStyle = 'rgba(4,5,7,0.9)'; c.lineWidth = 2.2; b.strokeStyle = '#1c1c1c'; b.lineWidth = 2.6;
      for (z = r[1] + 3; z < r[1] + r[3]; z += 6.5) { c.beginPath(); c.moveTo(r[0] + 7, z); c.lineTo(r[0] + r[2] - 7, z); c.stroke(); b.beginPath(); b.moveTo(r[0] + 7, z); b.lineTo(r[0] + r[2] - 7, z); b.stroke(); }
      c.strokeStyle = 'rgba(150,165,180,0.38)'; c.lineWidth = 1.1; for (z = r[1] + 6.2; z < r[1] + r[3]; z += 6.5) { c.beginPath(); c.moveTo(r[0] + 7, z); c.lineTo(r[0] + r[2] - 7, z); c.stroke(); }
      c.strokeStyle = '#3d444c'; c.lineWidth = 4; b.strokeStyle = '#c0c0c0'; b.lineWidth = 4;
      for (q = 0; q < 3; q++) { var bx = r[0] + 7 + q * (r[2] - 14) / 2; c.beginPath(); c.moveTo(bx, r[1]); c.lineTo(bx, r[1] + r[3]); c.stroke(); b.beginPath(); b.moveTo(bx, r[1]); b.lineTo(bx, r[1] + r[3]); b.stroke(); }
      c.lineJoin = 'miter'; c.lineCap = 'butt';
      for (z = r[1] + 28; z < r[1] + r[3] - 16; z += 42) {
        c.strokeStyle = 'rgba(5,5,6,0.85)'; c.lineWidth = 14; c.beginPath(); c.moveTo(xc - hw + 15, z - up * 11); c.lineTo(xc, z + up * 11); c.lineTo(xc + hw - 15, z - up * 11); c.stroke();
        c.strokeStyle = '#e8b81e'; c.lineWidth = 9.5; c.stroke();
        b.strokeStyle = '#b0b0b0'; b.lineWidth = 9; b.beginPath(); b.moveTo(xc - hw + 15, z - up * 11); b.lineTo(xc, z + up * 11); b.lineTo(xc + hw - 15, z - up * 11); b.stroke();
      }
      brass(r[0], r[1], 5, r[3]); brass(r[0] + r[2] - 5, r[1], 5, r[3]);
      for (q = 0; q < 30; q++) blob(c, r[0] + R() * r[2], r[1] + R() * r[3], 10 + R() * 24, '5,5,6', 0.10 + R() * 0.14);
    }
    /* the half-way ledges and landings: warm rust-brown checker plate, clearly a different level from the blue iron above */
    function ledgePaint(x0, z0, x1, z1) {
      var r = rect2(x0, z0, x1, z1), px, pz, PS = 40;
      c.fillStyle = '#4a3a30'; c.fillRect(r[0], r[1], r[2], r[3]); b.fillStyle = '#858585'; b.fillRect(r[0], r[1], r[2], r[3]);
      c.save(); c.beginPath(); c.rect(r[0], r[1], r[2], r[3]); c.clip(); b.save(); b.beginPath(); b.rect(r[0], r[1], r[2], r[3]); b.clip();
      for (pz = r[1]; pz < r[1] + r[3]; pz += PS) for (px = r[0]; px < r[0] + r[2]; px += PS) {
        var tn = 78 + R() * 26; c.fillStyle = 'rgb(' + (tn | 0) + ',' + ((tn * 0.80) | 0) + ',' + ((tn * 0.68) | 0) + ')'; c.fillRect(px + 0.8, pz + 0.8, PS - 1.6, PS - 1.6);
        c.strokeStyle = 'rgba(8,6,5,0.95)'; c.lineWidth = 1.5; c.strokeRect(px + 0.8, pz + 0.8, PS - 1.6, PS - 1.6); b.strokeStyle = '#2c2c2c'; b.lineWidth = 2; b.strokeRect(px + 0.8, pz + 0.8, PS - 1.6, PS - 1.6);
        c.strokeStyle = 'rgba(240,215,190,0.16)'; c.lineWidth = 0.9;
        for (var ty = 8; ty < PS - 4; ty += 7) for (var tx = 8; tx < PS - 4; tx += 7) { var dg = ((tx + ty) / 7) & 1 ? 1 : -1; c.beginPath(); c.moveTo(px + tx - 2, pz + ty - 2 * dg); c.lineTo(px + tx + 2, pz + ty + 2 * dg); c.stroke(); }
        riv(px + 5, pz + 5, 1.4); riv(px + PS - 5, pz + PS - 5, 1.4);
      }
      for (var q = 0; q < (r[2] * r[3]) / 900; q++) blob(c, r[0] + R() * r[2], r[1] + R() * r[3], 12 + R() * 30, R() < 0.6 ? '8,6,5' : '150,90,50', 0.10 + R() * 0.14);
      c.restore(); b.restore();
    }
    function slagPaint(x0, z0, x1, z1) {
      var tr = rect2(x0, z0, x1, z1);
      c.fillStyle = '#54463f'; c.fillRect(tr[0], tr[1], tr[2], tr[3]); b.fillStyle = '#787878'; b.fillRect(tr[0], tr[1], tr[2], tr[3]);
      e.fillStyle = 'rgb(0,255,0)'; e.fillRect(tr[0], tr[1], tr[2], tr[3]);
      c.save(); c.beginPath(); c.rect(tr[0], tr[1], tr[2], tr[3]); c.clip();
      var nb = tr[2] * tr[3] / 900;
      for (i = 0; i < nb; i++) blob(c, tr[0] + R() * tr[2], tr[1] + R() * tr[3], 14 + R() * 44, R() < 0.5 ? '120,100,90' : '14,10,9', 0.14 + R() * 0.2);
      for (i = 0; i < nb * 3; i++) { c.fillStyle = R() < 0.5 ? 'rgba(120,104,96,' + (0.12 + R() * 0.2) + ')' : 'rgba(0,0,0,' + (0.2 + R() * 0.3) + ')'; var ds = 0.8 + R() * 2.4; c.fillRect(tr[0] + R() * tr[2], tr[1] + R() * tr[3], ds, ds); }
      c.restore();
      b.save(); b.beginPath(); b.rect(tr[0], tr[1], tr[2], tr[3]); b.clip();
      for (i = 0; i < nb; i++) blob(b, tr[0] + R() * tr[2], tr[1] + R() * tr[3], 8 + R() * 22, R() < 0.5 ? '210,210,210' : '40,40,40', 0.35);
      b.restore();
    }
    // ---- lip trim on the plateaus: brass strip on the edge + hazard band inboard
    each4(function (sx, sy) {
      hz(sx * (GX + 7), 0, sx * (GX + 17), sy * (LY - 18)); br(sx * GX, 0, sx * (GX + 7), sy * (LY - 18));
      hz(sx * (RX1 + 7), sy * (LY - 18), sx * (RX1 + 17), sy * (GY + 17)); br(sx * RX1, sy * (LY - 18), sx * (RX1 + 7), sy * (GY + 7));
      hz(0, sy * (GY + 7), sx * (RX1 + 7), sy * (GY + 17)); br(0, sy * GY, sx * (RX1 + 7), sy * (GY + 7));
      hz(sx * GX, sy * (LY - 18), sx * (RX1 + 7), sy * LY, 0.08);                 // threshold at the top of each upper ramp
    });
    // ---- ledges, landings, the four upper and four lower ramps
    each4(function (sx, sy) {
      ledgePaint(sx * LX, sy * LY, sx * GX, sy * GY); ledgePaint(sx * GX, sy * RY1, sx * RX1, sy * GY);
      rampPaint(sx * GX, sx * RX1, sy * LY, sy * RY1, -sy);                       // plateau → ledge (uphill is toward the middle)
      rampPaint(sx * LX, sx * GX, sy * LOW, sy * LY, sy);                         // ledge → gorge floor (uphill is away from the middle)
      hz(sx * LX, sy * LY, sx * GX, sy * (LY + 9), 0.12); hz(sx * GX, sy * RY1, sx * RX1, sy * (RY1 + 9), 0.12);
      br(sx * LX, sy * (LY + 9), sx * (LX + 6), sy * GY);                         // ledge lip above the slag channel
      aoX(sx * RX1, -sx, sy * RY1, sy * GY); aoX(sx * GX, -sx, sy * LY, sy * RY1); aoX(sx * GX, sx, sy * LY, sy * RY1); aoZ(sy * GY, -sy, sx * LX, sx * RX1);
    });
    // ---- gorge floor: cooling slag crust (the glowing cracks are procedural, masked by G)
    slagPaint(-LX, -GY, LX, GY); slagPaint(-GX, -LOW, -LX, LOW); slagPaint(LX, -LOW, GX, LOW);
    each4(function (sx, sy) {
      aoX(sx * LX, -sx, sy * LOW, sy * GY, true); aoX(sx * GX, -sx, 0, sy * LOW, true); aoZ(sy * GY, -sy, 0, sx * LX, true);
      hz(sx * LX, sy * (LOW - 8), sx * GX, sy * LOW, 0.05); var th = rect2(sx * LX, sy * (LOW - 8), sx * GX, sy * LOW); e.fillStyle = '#000'; e.fillRect(th[0], th[1], th[2], th[3]);
    });
    // ---- bridge approaches on the plateaus (the decks themselves are separate meshes)
    ((MAP && MAP.decks) || []).forEach(function (dk) {
      if (Math.abs(dk.z) > 1 || dk.y0 !== dk.y1) return;
      [[dk.x0, -1], [dk.x1, 1]].forEach(function (en) { var sgn = en[0] < (dk.x0 + dk.x1) / 2 ? -1 : 1, ap = rect2(en[0], dk.y0 - dk.w, en[0] + sgn * 46, dk.y0 + dk.w);
        c.fillStyle = '#566069'; c.fillRect(ap[0], ap[1], ap[2], ap[3]); c.strokeStyle = 'rgba(6,7,9,0.95)'; c.lineWidth = 1.8; c.strokeRect(ap[0], ap[1], ap[2], ap[3]); b.fillStyle = '#a0a0a0'; b.fillRect(ap[0], ap[1], ap[2], ap[3]);
        for (var q = 0; q < 6; q++) { riv(ap[0] + 6, ap[1] + 8 + q * (ap[3] - 16) / 5, 1.8); riv(ap[0] + ap[2] - 6, ap[1] + 8 + q * (ap[3] - 16) / 5, 1.8); }
        brass(ap[0], ap[1], ap[2], 6); brass(ap[0], ap[1] + ap[3] - 6, ap[2], 6);
        hz(en[0] + sgn * 46, dk.y0 - dk.w, en[0] + sgn * 55, dk.y0 + dk.w, 0.25); });
    });

    // ---- steam vents (pads): round grated vent + a chalk landing ring where it throws you (when that is on the ground)
    ((MAP && MAP.pads) || []).forEach(function (pd) {
      var big = pd.tx === pd.x && pd.ty === pd.y, o = big ? 22 : 12;
      c.fillStyle = '#0b0908'; c.beginPath(); c.arc(pd.x, pd.y, pd.r + o, 0, TAU); c.fill(); e.fillStyle = '#000'; e.beginPath(); e.arc(pd.x, pd.y, pd.r + o + 1, 0, TAU); e.fill();
      c.fillStyle = '#2a2623'; c.beginPath(); c.arc(pd.x, pd.y, pd.r - 4, 0, TAU); c.fill();
      var gg = c.createRadialGradient(pd.x, pd.y, 0, pd.x, pd.y, pd.r - 4); gg.addColorStop(0, 'rgba(255,150,70,0.55)'); gg.addColorStop(1, 'rgba(255,90,20,0.05)'); c.fillStyle = gg; c.beginPath(); c.arc(pd.x, pd.y, pd.r - 4, 0, TAU); c.fill();
      var eg = e.createRadialGradient(pd.x, pd.y, 0, pd.x, pd.y, pd.r - 4); eg.addColorStop(0, 'rgb(120,0,0)'); eg.addColorStop(1, 'rgb(10,0,0)'); e.fillStyle = eg; e.beginPath(); e.arc(pd.x, pd.y, pd.r - 4, 0, TAU); e.fill();
      c.strokeStyle = '#101114'; c.lineWidth = 3.2; e.strokeStyle = '#000'; e.lineWidth = 3.2; b.strokeStyle = '#d8d8d8'; b.lineWidth = 3;
      [c, e, b].forEach(function (ctx) {
        ctx.save(); ctx.beginPath(); ctx.arc(pd.x, pd.y, pd.r - 4, 0, TAU); ctx.clip();
        for (var gx = -pd.r; gx <= pd.r; gx += 8) { ctx.beginPath(); ctx.moveTo(pd.x + gx, pd.y - pd.r); ctx.lineTo(pd.x + gx, pd.y + pd.r); ctx.stroke(); }
        ctx.beginPath(); ctx.moveTo(pd.x - pd.r, pd.y); ctx.lineTo(pd.x + pd.r, pd.y); ctx.stroke();
        ctx.restore();
      });
      if (big || !MAP || Math.abs(MAP.height(pd.tx, pd.ty) - (pd.tz == null ? MAP.height(pd.tx, pd.ty) : pd.tz)) > 1) return;
      var a0 = Math.atan2(pd.y - pd.ty, pd.x - pd.tx), Rc = rng(pd.id * 77 + 5);
      c.lineCap = 'round';
      for (var j = 0; j < 3; j++) { c.strokeStyle = 'rgba(236,240,232,' + (0.30 + j * 0.08) + ')'; c.lineWidth = 3.6 - j * 0.9;
        for (var sg = 0; sg < 10; sg++) { var s0 = a0 + sg / 10 * TAU + 0.07 + Rc() * 0.05; c.beginPath(); c.arc(pd.tx + (Rc() - 0.5) * 1.6, pd.ty + (Rc() - 0.5) * 1.6, 31 + (Rc() - 0.5) * 1.5, s0, s0 + TAU / 10 - 0.18); c.stroke(); } }
      // chalk arrow: it points the way you arrive (from the vent, into the ring)
      c.strokeStyle = 'rgba(236,240,232,0.46)'; c.lineWidth = 2.8; var ca = Math.cos(a0), sa = Math.sin(a0);
      c.beginPath(); c.moveTo(pd.tx + ca * 20, pd.ty + sa * 20); c.lineTo(pd.tx - ca * 14, pd.ty - sa * 14); c.stroke();
      c.beginPath(); c.moveTo(pd.tx - ca * 14 + Math.cos(a0 + 0.6) * 13, pd.ty - sa * 14 + Math.sin(a0 + 0.6) * 13); c.lineTo(pd.tx - ca * 14, pd.ty - sa * 14); c.lineTo(pd.tx - ca * 14 + Math.cos(a0 - 0.6) * 13, pd.ty - sa * 14 + Math.sin(a0 - 0.6) * 13); c.stroke();
      c.lineCap = 'butt';
    });

    // ---- pillar footings: contact shadow + brass collar ring
    ((MAP && MAP.obstacles) || []).forEach(function (ob) {
      var g = c.createRadialGradient(ob.x, ob.y, ob.r * 0.8, ob.x, ob.y, ob.r + 46); g.addColorStop(0, 'rgba(0,0,0,0.78)'); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.beginPath(); c.arc(ob.x, ob.y, ob.r + 46, 0, TAU); c.fill();
      if (ob.base == null) { c.strokeStyle = '#b08834'; c.lineWidth = 3; c.beginPath(); c.arc(ob.x, ob.y, ob.r + 9, 0, TAU); c.stroke(); c.strokeStyle = 'rgba(5,5,6,0.85)'; c.lineWidth = 1; c.beginPath(); c.arc(ob.x, ob.y, ob.r + 11, 0, TAU); c.stroke();
        for (var j = 0; j < 12; j++) riv(ob.x + Math.cos(j / 12 * TAU) * (ob.r + 18), ob.y + Math.sin(j / 12 * TAU) * (ob.r + 18), 1.8); }
      else { e.fillStyle = 'rgba(0,0,0,0.75)'; e.beginPath(); e.arc(ob.x, ob.y, ob.r + 14, 0, TAU); e.fill(); }
    });

    // ---- team start circles
    var spawnX = (MAP && MAP.spawnX) || 700;
    [[-spawnX, '74,150,230', 0], [spawnX, '240,56,48', 1]].forEach(function (d) {
      var tx = d[0], col = d[1]; function em(v) { return d[2] ? 'rgb(' + Math.round(v * 0.32) + ',0,0)' : 'rgb(0,0,' + v + ')'; }
      c.globalCompositeOperation = 'lighter'; blob(c, tx, 0, 170, col, 0.16); c.globalCompositeOperation = 'source-over';
      c.fillStyle = 'rgba(12,14,18,0.6)'; c.beginPath(); c.arc(tx, 0, 86, 0, TAU); c.fill();
      c.strokeStyle = 'rgba(' + col + ',0.9)'; c.lineWidth = 6; c.beginPath(); c.arc(tx, 0, 82, 0, TAU); c.stroke(); e.strokeStyle = em(230); e.lineWidth = 5; e.beginPath(); e.arc(tx, 0, 82, 0, TAU); e.stroke();
      c.strokeStyle = 'rgba(6,7,9,0.85)'; c.lineWidth = 1.5; c.beginPath(); c.arc(tx, 0, 86, 0, TAU); c.stroke(); c.beginPath(); c.arc(tx, 0, 78, 0, TAU); c.stroke();
      c.strokeStyle = 'rgba(' + col + ',0.6)'; c.lineWidth = 2; c.beginPath(); c.arc(tx, 0, 58, 0, TAU); c.stroke(); e.strokeStyle = em(110); e.lineWidth = 2; e.beginPath(); e.arc(tx, 0, 58, 0, TAU); e.stroke();
      for (var j = 0; j < 16; j++) { var aa = j / 16 * TAU; c.fillStyle = 'rgba(' + col + ',0.85)'; c.save(); c.translate(tx + Math.cos(aa) * 68, Math.sin(aa) * 68); c.rotate(aa); c.fillRect(-5, -2, 10, 4); c.restore(); }
      if (d[2] === 0) { drawStar4(c, tx, 0, 40, 'rgba(' + col + ',0.7)'); drawStar4(e, tx, 0, 40, em(110)); } else { drawFlameSigil(c, tx, 0, 34, 'rgba(' + col + ',0.7)'); drawFlameSigil(e, tx, 0, 34, em(110)); }
    });

    // ---- contact shading at the foot of the arena wall, grime, fine grain
    for (k = 0; k < 9; k++) { c.strokeStyle = 'rgba(0,0,0,0.05)'; c.lineWidth = 10 + k * 8; c.strokeRect(-FH + 8, -FH + 8, 2 * FH - 16, 2 * FH - 16); }
    for (i = 0; i < 2200; i++) { var ax = (R() * 2 - 1) * FH, ay = (R() * 2 - 1) * FH; c.fillStyle = R() < 0.5 ? 'rgba(200,215,230,' + (0.06 + R() * 0.14) + ')' : 'rgba(4,4,6,' + (0.15 + R() * 0.25) + ')'; var ds2 = 0.6 + R() * 1.6; c.fillRect(ax, ay, ds2, ds2); }
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 0.18; c.globalCompositeOperation = 'overlay'; var nz = noiseCanvas(256, 11, 4); c.fillStyle = c.createPattern(nz, 'repeat'); c.fillRect(0, 0, W, W); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    return { map: mkTex(cv, true, false), nrm: mkTex(normalFromHeight(bv, 2.2, false), false, false), em: mkTex(ev, false, false), detail: mkTex(nz, false, true), detN: mkTex(normalFromHeight(noiseCanvas(512, 23, 5), 1.5, true), false, true) };
  }

  // ------------------------------------------------------------------ materials / shader patches
  var U = { time: { value: 0 }, cam: { value: null }, fade: { value: null }, noFade: { value: null }, tIron: { value: null }, tMask: { value: null }, tDetail: { value: null }, tEm: { value: null }, tIronN: { value: null }, tNrm: { value: null }, tDetN: { value: null }, nrmK: { value: 1 }, excite: { value: 0.4 }, px: { value: 800 }, ready: { value: [1] }, prog: { value: [1] } };
  var FADE_GLSL = [
    'uniform vec2 uFade; uniform vec3 uCam;',
    'float aDither(){ return fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(0.06711056,0.00583715)))); }',
    'void camFade(vec3 wp){ if(uFade.y>0.0){ float dc=distance(uCam, wp); if(dc<uFade.y && dc<mix(uFade.x,uFade.y,aDither())) discard; } }'
  ].join('\n');
  var NOISE_GLSL = [
    'float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }',
    'float hash3(vec3 p){ return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453); }',
    'float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x), mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),f.x), f.y); }',
    'float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<4;i++){ s+=a*noise(p); p=p*2.03+vec2(17.3,9.1); a*=0.5; } return s; }'
  ].join('\n');
  var SLAG_GLSL = [      // crust plates: x = distance to the nearest crack, y = plate id
    'vec2 lh2(vec2 p){ return fract(sin(vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3))))*43758.5453); }',
    'vec2 plates(vec2 p){ vec2 n=floor(p), f=fract(p); vec2 mg=vec2(0.0), mr=vec2(0.0); float md=8.0; float id=0.0;',
    '  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 g=vec2(float(i),float(j)); vec2 o=lh2(n+g); vec2 r=g+o-f; float d=dot(r,r); if(d<md){ md=d; mr=r; mg=g; id=o.x; } }',
    '  md=8.0;',
    '  for(int j=-2;j<=2;j++) for(int i=-2;i<=2;i++){ vec2 g=mg+vec2(float(i),float(j)); vec2 o=lh2(n+g); vec2 r=g+o-f; vec2 dr=r-mr; if(dot(dr,dr)>0.0001) md=min(md,dot(0.5*(mr+r),normalize(dr))); }',
    '  return vec2(md,id); }'
  ].join('\n');
  /* aFx: a = 1 → triplanar iron plate, rgb = baked additive glow · a = 0.35 → flat colour, rgb = emissive · a = 0 → flat (brass, paint) */
  function patchIron(mat, fadeUniform, key) {
    mat.onBeforeCompile = function (sh) {
      sh.uniforms.tIron = U.tIron; sh.uniforms.tIronN = U.tIronN; sh.uniforms.tMask = U.tMask; sh.uniforms.uTime = U.time; sh.uniforms.uFade = fadeUniform; sh.uniforms.uCam = U.cam;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aFx;\nvarying vec3 vWP; varying vec3 vWN; varying vec4 vFx; varying vec2 vUv2;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP=(modelMatrix*vec4(transformed,1.0)).xyz; vWN=normalize(mat3(modelMatrix)*objectNormal); vFx=aFx; vUv2=uv;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tIron; uniform sampler2D tIronN; uniform sampler2D tMask; uniform float uTime;\nvarying vec3 vWP; varying vec3 vWN; varying vec4 vFx; varying vec2 vUv2;\n' + FADE_GLSL)
        .replace('void main() {', 'void main() {\ncamFade(vWP);')
        .replace('#include <map_fragment>', [
          'vec3 bw=pow(abs(vWN),vec3(4.0)); bw/=(bw.x+bw.y+bw.z);',
          'const float SC=1.0/230.0;',
          'vec3 tri=texture2D(tIron,vWP.zy*SC).rgb*bw.x+texture2D(tIron,vWP.xz*SC).rgb*bw.y+texture2D(tIron,vWP.xy*SC).rgb*bw.z;',
          'float texAmt=step(0.9,vFx.a);',
          'diffuseColor.rgb*=mix(vec3(1.0),tri*1.9,texAmt);'
        ].join('\n'))
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(0.40,clamp(0.30+tri.g*0.62,0.30,0.9),texAmt);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor=mix(0.30,0.16,texAmt);')
        .replace('#include <normal_fragment_maps>', [
          '#include <normal_fragment_maps>',
          'if(texAmt>0.5){',
          '  vec2 nA=texture2D(tIronN,vWP.zy*SC).xy*2.0-1.0; vec2 nB=texture2D(tIronN,vWP.xz*SC).xy*2.0-1.0; vec2 nC=texture2D(tIronN,vWP.xy*SC).xy*2.0-1.0;',
          '  vec3 wn=normalize(normalize(vWN)+(vec3(0.0,nA.y,nA.x)*bw.x+vec3(nB.x,0.0,nB.y)*bw.y+vec3(nC.x,nC.y,0.0)*bw.z)*0.9);',
          '  normal=normalize((viewMatrix*vec4(wn,0.0)).xyz);',
          '}'
        ].join('\n'))
        .replace('#include <emissivemap_fragment>', 'float gp=0.74+0.26*sin(uTime*1.3+vWP.x*0.013+vWP.z*0.011+vWP.y*0.02);\ntotalEmissiveRadiance+=vFx.rgb*mix(texture2D(tMask,vUv2).r*gp,0.85+0.15*gp,texAmt);');
    };
    mat.customProgramCacheKey = function () { return 'cf_iron_' + (key || ''); };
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
    mat.customProgramCacheKey = function () { return 'cf_crowd'; };
    return mat;
  }

  // ------------------------------------------------------------------ sky: cold clear night, stars, pale moon, snow peaks, thin cloud
  var MOON_DIR = null, KEY_DIR = null;
  function buildSky(S) {
    var mat = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uMoon: { value: MOON_DIR } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir=position; vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.0); gl_Position=p.xyww; }',
      fragmentShader: [
        'precision highp float;',
        'uniform float uTime; uniform vec3 uMoon; varying vec3 vDir;',
        NOISE_GLSL,
        'void main(){',
        '  vec3 d=normalize(vDir); float h=d.y; float hh=max(h,0.0);',
        '  vec2 dxz=normalize(d.xz+vec2(1e-5)); vec3 md=normalize(uMoon);',
        '  float gm=pow(clamp(dot(d,md)*0.5+0.5,0.0,1.0),3.0);',
        '  vec3 zen=vec3(0.006,0.012,0.032); vec3 mid=vec3(0.016,0.050,0.085); vec3 hor=mix(vec3(0.050,0.130,0.165),vec3(0.10,0.22,0.27),gm);',
        '  vec3 col=mix(hor,mid,smoothstep(0.0,0.30,hh)); col=mix(col,zen,smoothstep(0.22,0.85,hh));',
        '  vec3 sp=d*190.0; vec3 ip=floor(sp); vec3 fp=fract(sp)-0.5; float r=hash3(ip);',
        '  vec3 so=(vec3(hash3(ip+1.7),hash3(ip+2.9),hash3(ip+4.3))-0.5)*0.6;',
        '  float st=step(0.86,r)*smoothstep(0.20,0.02,length(fp-so));',
        '  st*=0.55+0.45*sin(uTime*(1.2+r*37.0)+r*91.0); st*=0.5+2.4*fract(r*13.7);',
        '  col+=mix(vec3(0.75,0.88,1.0),vec3(1.0,0.95,0.86),fract(r*5.3))*st*smoothstep(0.03,0.26,h);',
        '  float mb=fbm(d.xy*3.0+d.z*2.0)*exp(-pow((d.x*0.5-d.y*0.55+d.z*0.66)*3.0,2.0)); col+=vec3(0.05,0.10,0.15)*mb*smoothstep(0.1,0.4,h);',
        // pale moon with a soft halo
        '  vec3 rx=normalize(cross(vec3(0.0,1.0,0.0),md)); vec3 ry=cross(md,rx);',
        '  vec2 q=vec2(dot(d,rx),dot(d,ry))/0.075; float r2=dot(q,q); float front=step(0.0,dot(d,md));',
        '  col+=vec3(0.55,0.78,0.95)*exp(-sqrt(r2)*0.55)*0.42*front;',
        '  if(r2<1.0 && front>0.5){',
        '    float m=fbm(q*2.2+3.0); float mare=smoothstep(0.45,0.65,fbm(q*1.3+20.0))*0.22;',
        '    vec3 mc=vec3(0.92,0.97,1.0)*(0.86+0.26*m-mare)*mix(0.72,1.0,sqrt(1.0-r2))*1.25;',
        '    col=mix(col,mc,smoothstep(1.0,0.94,r2));',
        '  }',
        // thin high cloud, moonlit
        '  vec2 cp=d.xz/(hh+0.18); float cl=fbm(cp*1.1+vec2(uTime*0.005,uTime*0.002)); float cl2=fbm(cp*3.3-vec2(uTime*0.008,0.0));',
        '  float cm=smoothstep(0.50,0.80,cl*0.75+cl2*0.25)*smoothstep(0.02,0.10,h)*smoothstep(0.85,0.25,h);',
        '  vec3 cc=mix(vec3(0.030,0.060,0.085),vec3(0.36,0.52,0.62),gm*0.9+0.08); col=mix(col,cc,cm*0.6);',
        // far snow range
        '  float rg=1.0-abs(2.0*noise(dxz*5.0+3.0)-1.0); float rg2=1.0-abs(2.0*noise(dxz*13.0+7.0)-1.0);',
        '  float m2h=0.03+0.15*pow(rg,1.5)*(0.45+0.55*noise(dxz*2.0+9.0))+0.04*rg2;',
        '  float snow=smoothstep(0.05,0.11,h+0.03*noise(dxz*40.0));',
        '  vec3 farC=mix(vec3(0.012,0.030,0.045),vec3(0.16,0.25,0.31)*(0.55+0.6*gm),snow);',
        '  col=mix(col,farC,smoothstep(m2h+0.0015,m2h-0.0015,h));',
        // near dark ridge with a few foundry stacks glowing far away
        '  float m1h=0.012+0.055*fbm(dxz*4.3+11.0)+0.02*(1.0-abs(2.0*noise(dxz*21.0)-1.0));',
        '  vec3 nearC=vec3(0.006,0.014,0.022);',
        '  col=mix(col,nearC,smoothstep(m1h+0.0012,m1h-0.0012,h));',
        '  col+=vec3(0.50,0.16,0.04)*exp(-abs(h-0.01)*70.0)*smoothstep(0.62,0.80,noise(dxz*9.0+2.0))*0.5;',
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
    var gm = new T3.Mesh(gg, new T3.MeshBasicMaterial({ color: lin(0x0a1116), fog: true })); gm.position.y = -420; S.scene.add(gm);       // well below the gorge floor
  }

  // ------------------------------------------------------------------ colours + prop builders
  var COL = {};
  function initColors() {
    COL.wall = lin(0x59616a); COL.wallDark = lin(0x3b424a); COL.black = lin(0x2c2f34); COL.iron = lin(0x24272c); COL.ironL = lin(0x4d555e);
    COL.brass = lin(0xc79a44); COL.brassD = lin(0x8a6628); COL.stand = lin(0x464d55); COL.standDark = lin(0x2b3036); COL.pillar = lin(0x555c65);
    COL.haz = lin(0xd8aa1e); COL.dark = lin(0x08090b); COL.azure = lin(0x3f86d6); COL.crimson = lin(0xd04a36);
  }
  function addLamp(B, S, m, o, hex, size) {      // caged wall lantern; local +Z points out of the wall
    var fo = flat(o);
    B.add(box(3, 3, 16), mul(m, M(0, 0, 8)), COL.iron, fo); B.add(box(2.4, 12, 2.4), mul(m, M(0, -6, 15)), COL.iron, fo);
    B.add(cyl(5.5, 2.5, 4, 6), mul(m, M(0, -11, 15)), COL.brass, fo);
    B.add(cyl(4.2, 4.2, 9, 6), mul(m, M(0, -17.5, 15)), 0x000000, Object.assign({}, o || {}, glow(hex || TEAL, 2.0)));
    B.add(cyl(2.5, 5.5, 3, 6), mul(m, M(0, -23.5, 15)), COL.brass, fo);
    _v.set(0, -17.5, 15).applyMatrix4(m); S.lamps.push([_v.x, _v.y, _v.z, size || 30, hex || TEAL]);
  }
  function addChainV(B, m, len, o) {             // hanging chain with a hook weight; hangs down from the local origin
    var n = Math.max(3, Math.round(len / 7)), fo = Object.assign({ fx: FX_FLAT }, o || {});
    for (var i = 0; i < n; i++) B.add(box(i % 2 ? 1.1 : 3.4, 7.6, i % 2 ? 3.4 : 1.1), mul(m, M(0, -3.5 - i * 7, 0)), COL.iron, fo);
    B.add(cyl(3, 1.2, 8, 5), mul(m, M(0, -n * 7 - 5, 0)), COL.brassD, fo);
  }
  function pipeH(B, m, y, z, len, r, col, o) {   // a pipe running along local X, with flanges
    B.add(cyl(r, r, 1, 6), mul(m, M(0, y, z, 0, 0, PI / 2, 1, len, 1)), col, flat(o));
    for (var x = -len / 2 + 20; x < len / 2; x += 96) B.add(cyl(r + 1.6, r + 1.6, 3.5, 6), mul(m, M(x, y, z, 0, 0, PI / 2)), COL.brassD, flat(o));
  }

  // ------------------------------------------------------------------ terrain: ground patches, sheer walls, dressing, vents
  function buildTerrain(S) {
    var F = new Batch(), B = S.bTer, Bd = S.bDet, W = [1, 1, 1], i, j, k, FZ = MINH, nzc = GZL.length - 1;
    CELLS.forEach(function (cl) {
      var nx = -((cl.h10 - cl.h00) + (cl.h11 - cl.h01)) / 2 / (cl.x1 - cl.x0), nz = -((cl.h01 - cl.h00) + (cl.h11 - cl.h10)) / 2 / (cl.z1 - cl.z0), il = 1 / Math.hypot(nx, 1, nz);
      F.quad([[cl.x0, cl.h00, cl.z0], [cl.x1, cl.h10, cl.z0], [cl.x1, cl.h11, cl.z1], [cl.x0, cl.h01, cl.z1]], [nx * il, il, nz * il], [W, W, W, W]);
    });
    var bra = c3(COL.brass), braD = c3(COL.brassD), FF = [FX_FLAT, FX_FLAT, FX_FLAT, FX_FLAT];
    function vc(y, band) { var d = clamp(y / FZ, 0, 1), s = (1 - 0.56 * d) * (band % 2 ? 0.86 : 1.06); return [COL.black.r * s, COL.black.g * s, COL.black.b * s]; }   // darker with depth, alternating strata
    function vf(y) { var d = clamp(y / FZ, 0, 1), g = d * d * d; return [0.15 * g, 0.036 * g, 0.005 * g, 1]; }                                           // slag glow creeping up from the bottom
    /* a sheer wall on the line a→b: top edge tA..tB, bottom edge bA..bB (walls beside ramps taper), facing (nx,nz) */
    function wall(ax, az, bx, bz, tA, tB, bA, bB, nx, nz) {
      var t;
      if ((tA - bA) < (tB - bB)) { t = ax; ax = bx; bx = t; t = az; az = bz; bz = t; t = tA; tA = tB; tB = t; t = bA; bA = bB; bB = t; }
      var n = [nx, 0, nz], hm = tA - bA, nb = Math.max(1, Math.ceil(hm / 75)), o = 0.35, q;
      for (q = 0; q < nb; q++) {
        var f0 = q / nb, f1 = (q + 1) / nb, a0 = tA + (bA - tA) * f0, a1 = tA + (bA - tA) * f1, b0 = tB + (bB - tB) * f0, b1 = tB + (bB - tB) * f1;
        B.quad([[ax, a0, az], [bx, b0, bz], [bx, b1, bz], [ax, a1, az]], n, [vc(a0, q), vc(b0, q), vc(b1, q), vc(a1, q)], [vf(a0), vf(b0), vf(b1), vf(a1)]);
        if (q) B.quad([[ax + nx * 0.2, a0 + 1.6, az + nz * 0.2], [bx + nx * 0.2, b0 + 1.6, bz + nz * 0.2], [bx + nx * 0.2, b0 - 1.6, bz + nz * 0.2], [ax + nx * 0.2, a0 - 1.6, az + nz * 0.2]], n, [[0.004, 0.004, 0.005], [0.004, 0.004, 0.005], [0.004, 0.004, 0.005], [0.004, 0.004, 0.005]], FF);   // seam between strata
      }
      var tb = 7, hB = tB - bB, f = hB >= tb ? 1 : clamp((hm - tb) / ((hm - hB) || 1), 0, 1), cx = ax + (bx - ax) * f, cz = az + (bz - az) * f, cT = tA + (tB - tA) * f;
      if (f > 0.02) B.quad([[ax + nx * o, tA, az + nz * o], [cx + nx * o, cT, cz + nz * o], [cx + nx * o, cT - tb, cz + nz * o], [ax + nx * o, tA - tb, az + nz * o]], n, [bra, bra, braD, braD], FF);   // brass lip
    }
    function edge(ax, az, bx, bz, a0, a1, b0, b1, nx, nz) {           // patch A lies on the negative side of (nx,nz), patch B on the positive side
      if (Math.max(Math.abs(a0 - b0), Math.abs(a1 - b1)) < 0.5) return;
      if (a0 + a1 > b0 + b1) wall(ax, az, bx, bz, a0, a1, b0, b1, nx, nz); else wall(ax, az, bx, bz, b0, b1, a0, a1, -nx, -nz);
    }
    for (i = 1; i < GXL.length - 1; i++) for (j = 0; j < nzc; j++) { var Lc = cellAt(i - 1, j), Rc = cellAt(i, j); edge(GXL[i], GZL[j], GXL[i], GZL[j + 1], Lc.h10, Lc.h11, Rc.h00, Rc.h01, 1, 0); }
    for (j = 1; j < nzc; j++) for (i = 0; i < GXL.length - 1; i++) { var Ac = cellAt(i, j - 1), Bc = cellAt(i, j); edge(GXL[i], GZL[j], GXL[i + 1], GZL[j], Ac.h01, Ac.h11, Bc.h00, Bc.h10, 0, 1); }

    // ---- dressing of the canyon (placed from dims): pipe runs, ribs, lanterns, chains, outflow mouths, pipes across the void
    var GX = D.gorgeX, GY = D.gorgeY, LX = D.ledgeX, LY = D.ledgeY0, LZ = D.ledgeZ, RX1 = D.rampX1, RY1 = D.rampY1, LOW = D.lowY0, sx, sy, wf;
    for (k = 0; k < 4; k++) {
      sx = k & 1 ? 1 : -1; sy = k & 2 ? 1 : -1;
      wf = wframe(sx * GX, 0, sy * (LOW + LY) / 2, -sx, 0);                                   // upper wall beside the lower ramp
      pipeH(Bd, wf, -26, 6.5, LY - LOW - 14, 4, COL.brassD); pipeH(Bd, wf, -40, 5.5, LY - LOW - 14, 2.8, COL.iron);
      addLamp(Bd, S, mul(wf, M(-sy * 40, -52, 0)), null, TEAL, 34); addLamp(Bd, S, mul(wf, M(sy * 50, LZ - 30, 0)), null, EMBER, 40);
      addChainV(Bd, mul(wf, M(sy * 10, -44, 9)), 60 + k * 14); addChainV(Bd, mul(wf, M(-sy * 70, -44, 9)), 96 - k * 12);
      wf = wframe(sx * RX1, 0, sy * (RY1 + GY) / 2, -sx, 0);                                  // wall above each landing
      pipeH(Bd, wf, -28, 6.5, GY - RY1 - 12, 4, COL.brassD); addLamp(Bd, S, mul(wf, M(0, -50, 0)), null, TEAL, 36); addChainV(Bd, mul(wf, M(sy * 40, -32, 9)), 50);
      wf = wframe(sx * LX, 0, sy * (LY + GY) / 2, -sx, 0);                                    // the face under each ledge
      pipeH(Bd, wf, LZ - 26, 6.5, GY - LY - 16, 4.5, COL.brassD); pipeH(Bd, wf, LZ - 96, 6, GY - LY - 16, 5.5, COL.iron);
      for (i = -1; i <= 1; i++) { Bd.add(box(10, -FZ + LZ - 8, 4), mul(wf, M(i * 150, (FZ + LZ) / 2 - 4, 2)), COL.black, { ao: [FZ, FZ + 70, 0.6], fx: WARM }); if (i) addLamp(Bd, S, mul(wf, M(i * 75, LZ - 44, 0)), null, EMBER, 40); }
      wf = wframe(sx * GX, 0, sy * LOW * 0.62, -sx, 0);                                       // the sheer drop beside the great bridge
      Bd.add(box(10, -FZ - 8, 5), mul(wf, M(0, FZ / 2 - 4, 2.5)), COL.black, { ao: [FZ, FZ + 90, 0.5], fx: WARM });
      addLamp(Bd, S, mul(wf, M(0, FZ + 86, 3)), null, EMBER, 44); addLamp(Bd, S, mul(wf, M(0, LZ - 10, 3)), null, EMBER, 34);
    }
    for (k = 0; k < 2; k++) {
      sy = k ? 1 : -1;
      var ef = wframe(0, 0, sy * GY, 0, -sy);                                                  // gorge end wall: slag outflow mouth, ribs, pipes
      Bd.add(cyl(46, 46, 9, 16), mul(ef, M(0, FZ + 78, 4.5, 0, PI / 2)), COL.brassD, flat());
      Bd.add(cyl(39, 39, 1, 16), mul(ef, M(0, FZ + 78, 9.2, 0, PI / 2)), 0x000000, glow(EMBER, 1.1));
      for (i = -2; i <= 2; i++) Bd.add(box(5, 76, 2), mul(ef, M(i * 15, FZ + 78, 10.4)), COL.iron, flat());
      Bd.add(box(56, 7, 14), mul(ef, M(0, FZ + 26, 7)), COL.black, { fx: HOT });
      for (i = -1; i <= 1; i += 2) Bd.add(box(11, -FZ - 8, 5), mul(ef, M(i * 72, FZ / 2 - 4, 2.5)), COL.black, { ao: [FZ, FZ + 90, 0.5], fx: WARM });
      pipeH(Bd, ef, -30, 6, 2 * RX1 - 14, 4, COL.brassD); pipeH(Bd, ef, LZ - 28, 6, 2 * LX - 10, 5, COL.iron);
      addLamp(Bd, S, mul(ef, M(-40, -60, 0)), null, TEAL, 36); addLamp(Bd, S, mul(ef, M(40, LZ - 50, 0)), null, EMBER, 40);
      // pipes crossing the void, with chains hanging from them
      [[sy * (LOW + 78), -58, GX, 6], [sy * (LY + 96), -36, RX1, 5]].forEach(function (pv, n) {
        var pm = wframe(0, 0, pv[0], 0, 1);
        pipeH(Bd, pm, pv[1], 0, 2 * pv[2] - 2, pv[3], n ? COL.iron : COL.brassD);
        for (i = -1; i <= 1; i++) addChainV(Bd, mul(pm, M(i * 62 + n * 20, pv[1] - pv[3], 0)), 46 + ((i + 1 + n + k) % 3) * 34);
      });
    }
    // ---- steam vents: brass collar + raised grate bars on whatever level the vent sits (the grate itself is painted)
    ((MAP && MAP.pads) || []).forEach(function (pd) {
      var y0 = MAP.height(pd.x, pd.y), big = pd.tx === pd.x && pd.ty === pd.y, n;
      var lg = new T3.LatheGeometry([[pd.r + 2, 0], [pd.r + 1, 3.2], [pd.r - 3, 3.2], [pd.r - 4.5, 0.4]].map(function (q2) { return new T3.Vector2(q2[0], q2[1]); }), 28);
      B.add(lg, M(pd.x, y0, pd.y), COL.brass, { fx: FX_FLAT }); lg.dispose();
      for (n = 0; n < 6; n++) B.add(cyl(2.2, 2.6, 2.2, 5), M(pd.x + Math.cos(n / 6 * TAU + 0.5) * (pd.r - 1), y0 + 4, pd.y + Math.sin(n / 6 * TAU + 0.5) * (pd.r - 1)), COL.brassD, { fx: FX_FLAT });
      for (n = -1; n <= 1; n++) B.add(box(3, 1.6, Math.round(Math.sqrt(Math.pow(pd.r - 4, 2) - Math.pow(n * 16, 2)) * 2)), M(pd.x + n * 16, y0 + 1.1, pd.y), COL.iron, { fx: FX_FLAT });
      if (big) {                               // the showpiece under the great bridge: a second, heavier pressure collar with bolts and four feed pipes
        var lg2 = new T3.LatheGeometry([[pd.r + 24, 0], [pd.r + 22, 4.5], [pd.r + 15, 4.5], [pd.r + 13.5, 0.4]].map(function (q2) { return new T3.Vector2(q2[0], q2[1]); }), 32);
        B.add(lg2, M(pd.x, y0, pd.y), COL.brassD, { fx: FX_FLAT }); lg2.dispose();
        for (n = 0; n < 12; n++) B.add(cyl(2.6, 3, 2.6, 5), M(pd.x + Math.cos(n / 12 * TAU) * (pd.r + 18.5), y0 + 5.6, pd.y + Math.sin(n / 12 * TAU) * (pd.r + 18.5)), COL.brass, { fx: FX_FLAT });
        for (n = 0; n < 4; n++) { var pa = n * PI / 2 + PI / 4; B.add(cyl(4, 4, 30, 6), M(pd.x + Math.cos(pa) * (pd.r + 38), y0 + 3.4, pd.y + Math.sin(pa) * (pd.r + 38), -pa, 0, PI / 2), COL.brassD, { fx: FX_FLAT }); }
      }
    });
    // ---- floor mesh
    var fg = F.build(), fp = fg.attributes.position, fu = fg.attributes.uv;
    for (i = 0; i < fp.count; i++) fu.setXY(i, fp.getX(i) / (FH * 2) + 0.5, 0.5 - fp.getZ(i) / (FH * 2));
    var ft = paintFloor(S.q); U.tDetail.value = ft.detail; U.tEm.value = ft.em; U.tNrm.value = ft.nrm; U.tDetN.value = ft.detN;
    var fm = new T3.MeshStandardMaterial({ map: ft.map, roughness: 0.7, metalness: 0.12 });
    fm.onBeforeCompile = function (sh) {
      sh.uniforms.tDetail = U.tDetail; sh.uniforms.tEm = U.tEm; sh.uniforms.uTime = U.time; sh.uniforms.tNrm = U.tNrm; sh.uniforms.tDetN = U.tDetN; sh.uniforms.uNrmK = U.nrmK;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWPf; varying vec3 vWNf;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPf=(modelMatrix*vec4(transformed,1.0)).xyz; vWNf=normalize(mat3(modelMatrix)*objectNormal);');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tDetail; uniform sampler2D tEm; uniform sampler2D tNrm; uniform sampler2D tDetN; uniform float uNrmK; uniform float uTime; varying vec3 vWPf; varying vec3 vWNf;\n' + NOISE_GLSL + '\n' + SLAG_GLSL)
        .replace('#include <map_fragment>', [
          '#include <map_fragment>',
          'vec2 wxz=vWPf.xz; vec2 fuv=vec2(wxz.x,-wxz.y)/' + (FH * 2).toFixed(1) + '+0.5;',
          'vec3 em=texture2D(tEm,fuv).rgb; float slag=smoothstep(0.02,0.5,em.g);',
          'float d1=texture2D(tDetail,wxz/61.0).g; float d2=texture2D(tDetail,wxz/8.7).r; float d3=texture2D(tDetail,wxz/263.0).r;',
          'diffuseColor.rgb*=(0.68+0.64*d1)*(0.80+0.40*d2)*(0.80+0.40*d3);',
          'vec2 pl=vec2(1.0,0.0); if(slag>0.01){ pl=plates(wxz/46.0+0.35*vec2(noise(wxz/21.0),noise(wxz/21.0+7.3))); diffuseColor.rgb*=mix(1.0,(0.55+0.9*pl.y)*(0.55+0.45*smoothstep(0.0,0.16,pl.x)),slag); }'
        ].join('\n'))
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=clamp(mix(0.60,0.92,slag)+(d2-0.5)*0.34+(d1-0.5)*0.2,0.34,0.97);')
        .replace('#include <normal_fragment_maps>', [
          '#include <normal_fragment_maps>',
          'vec2 tn=texture2D(tNrm,fuv).xy*2.0-1.0; vec2 dn=texture2D(tDetN,wxz/41.0).xy*2.0-1.0; vec2 dn2=texture2D(tDetN,wxz/9.3).xy*2.0-1.0;',
          'vec3 wn=normalize(normalize(vWNf)+vec3((tn.x*1.2+dn.x*0.26+dn2.x*0.2)*uNrmK,0.0,(-tn.y*1.2+dn.y*0.26+dn2.y*0.2)*uNrmK));',
          'normal=normalize((viewMatrix*vec4(wn,0.0)).xyz);'
        ].join('\n'))
        .replace('#include <emissivemap_fragment>', [
          'float pu=0.82+0.18*sin(uTime*1.3+wxz.x*0.011+wxz.y*0.013);',
          'float cr=smoothstep(0.30,0.52,em.r), cb=smoothstep(0.26,0.48,em.b);',
          'totalEmissiveRadiance+=vec3(1.0,0.30,0.05)*(cr*1.4+em.r*(1.0-cr)*1.2)*pu+vec3(0.12,0.45,1.0)*(cb*1.35+em.b*(1.0-cb)*1.2)*pu;',
          'if(slag>0.01){',       // dull orange cracks in the cooling crust, slowly pulsing plate by plate
          '  float pp=0.55+0.45*sin(uTime*0.8+pl.y*31.0);',
          '  float crack=1.0-smoothstep(0.0,0.046+0.03*pp,pl.x);',
          '  float heat=0.35+0.9*fbm(wxz/90.0+3.0);',
          '  totalEmissiveRadiance+=em.g*heat*(vec3(1.0,0.20,0.022)*crack*(0.50+0.50*pp)*0.70+vec3(0.9,0.17,0.02)*exp(-pl.x*6.0)*0.30*(0.5+0.5*pp));',
          '}'
        ].join('\n'));
    };
    fm.customProgramCacheKey = function () { return 'cf_floor'; };
    var floor = new T3.Mesh(fg, fm); floor.receiveShadow = true; S.scene.add(floor); S.floor = floor; S.mat.floor = fm; S.tris.floor = F.tris();
  }

  // ------------------------------------------------------------------ bridges (G.MAPS.foundry.decks): slab top at deck.z, exact footprint
  function buildDecks(S) {
    var decks = (MAP && MAP.decks) || [], pads = (MAP && MAP.pads) || [];
    S.tris.decks = 0;
    decks.forEach(function (d) {
      var B = new Batch(), dx = d.x1 - d.x0, dz = d.y1 - d.y0, L = Math.hypot(dx, dz), w = d.w, yaw = -Math.atan2(dz, dx), cx = (d.x0 + d.x1) / 2, cz = (d.y0 + d.y1) / 2;
      var fm = M(cx, d.z, cz, yaw), heavy = w >= 50, x, k, sg, fo = { fx: FX_FLAT };       // local +X runs along the deck, +Z across it, y = 0 is the walking surface
      if (heavy) {
        // the great span: riveted slab, tread plate, low brass-capped kerbs, deep girders and two slender arches springing from the walls
        B.add(box(L, 8, 2 * w), mul(fm, M(0, -4, 0)), COL.ironL);
        for (x = -L / 2; x < L / 2 - 1; x += L / 8) B.add(box(L / 8 - 2, 0.5, 2 * w - 22), mul(fm, M(x + L / 16, 0.05, 0)), ((x / (L / 8)) | 0) % 2 ? 0x75808c : 0x66717c);   // tread plates
        for (sg = -1; sg <= 1; sg += 2) {
          B.add(box(L, 4.5, 5), mul(fm, M(0, 2.25, sg * (w - 2.5))), COL.wallDark); B.add(box(L, 1.8, 6.6), mul(fm, M(0, 5.4, sg * (w - 2.6))), COL.brass, fo);
          for (x = -L / 2 + 6; x <= L / 2 - 5; x += (L - 12) / 6) B.add(box(8, 7.5, 7.6), mul(fm, M(x, 3.75, sg * (w - 3))), COL.brassD, fo);
          B.add(box(L, 26, 5), mul(fm, M(0, -21, sg * (w - 4))), COL.wallDark); B.add(box(L, 3, 6.4), mul(fm, M(0, -35, sg * (w - 4))), COL.brassD, fo);
          var NA = 14, Dp = 132, top = -38, pts = [];
          for (k = 0; k <= NA; k++) { var u = k / NA * 2 - 1; pts.push([u * (L / 2 - 2), top - (Dp - 38) * u * u]); }
          for (k = 0; k < NA; k++) {
            var p0 = pts[k], p1 = pts[k + 1], sl = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
            B.add(box(sl + 2, 8, 5.5), mul(fm, M((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, sg * (w - 4), 0, 0, Math.atan2(p1[1] - p0[1], p1[0] - p0[0]))), COL.black);
            if (k > 0 && k < NA && p0[1] < top - 6) { B.add(box(3.4, top - p0[1], 3.4), mul(fm, M(p0[0], (top + p0[1]) / 2, sg * (w - 4))), COL.wallDark); B.add(box(9, 9, 6.6), mul(fm, M(p0[0], p0[1], sg * (w - 4))), COL.brassD, fo); }
          }
          B.add(box(14, 30, 12), mul(fm, M(-L / 2 + 5, -Dp + 6, sg * (w - 4))), COL.brassD, fo); B.add(box(14, 30, 12), mul(fm, M(L / 2 - 5, -Dp + 6, sg * (w - 4))), COL.brassD, fo);   // springing shoes on the gorge walls
        }
        for (x = -L / 2 + 22; x < L / 2; x += 45) B.add(box(4, 12, 2 * w - 12), mul(fm, M(x, -14, 0)), COL.wallDark);
        [[-120, 20, 70], [-64, -24, 112], [70, 26, 92], [128, -18, 56]].forEach(function (ch) { addChainV(B, mul(fm, M(ch[0], -8, ch[1])), ch[2]); });
      } else {
        // a catwalk: dark open grating between two brass stringers, hung on four chains from the plateau lips
        B.add(box(L, 3, 2 * w - 5), mul(fm, M(0, -1.6, 0)), COL.iron);
        for (x = -L / 2 + 5; x < L / 2; x += 12.5) B.add(box(3, 0.9, 2 * w - 7), mul(fm, M(x, 0.0, 0)), COL.ironL, fo);
        B.add(box(L, 0.9, 3), mul(fm, M(0, 0.02, 0)), COL.ironL, fo);
        for (sg = -1; sg <= 1; sg += 2) {
          B.add(box(L, 7, 3), mul(fm, M(0, -2.6, sg * (w - 1.5))), COL.brass, fo);
          [-1, 1].forEach(function (en) {
            var xa = en * (L / 2 - 34), xb = en * (L / 2 + 78), ya = 1, yb = -d.z - 5, n = 16, len = Math.hypot(xb - xa, yb - ya) / n, an = Math.atan2(yb - ya, xb - xa);
            for (k = 0; k < n; k++) { var t = (k + 0.5) / n; B.add(box(len + 1.2, k % 2 ? 1.2 : 3.4, k % 2 ? 3.4 : 1.2), mul(fm, M(xa + (xb - xa) * t, ya + (yb - ya) * t, sg * (w - 1.5), 0, 0, an)), COL.iron, fo); }
            B.add(box(7, 6, 7), mul(fm, M(xa, 0.5, sg * (w - 1.5))), COL.brassD, fo); B.add(box(9, 9, 9), mul(fm, M(xb, yb, sg * (w - 1.5))), COL.brassD, fo);
          });
        }
      }
      // a grated hatch where a vent throws you up through this deck: brass ring, cross bars, glowing rim
      pads.forEach(function (pd) {
        if (pd.tz == null || Math.abs(pd.tz - d.z) > 1 || !G.onDeck(d, pd.tx, pd.ty)) return;
        var hm = M(pd.tx, d.z, pd.ty), r = Math.min(pd.r + 4, w - 12);
        B.add(cyl(r, r, 0.7, 24), mul(hm, M(0, 0.45, 0)), 0x0a0b0d, fo);
        var lg = new T3.LatheGeometry([[r + 5, 0.3], [r + 4, 2.4], [r, 2.4], [r - 1, 0.5]].map(function (q2) { return new T3.Vector2(q2[0], q2[1]); }), 28);
        B.add(lg, hm, COL.brass, fo); lg.dispose();
        for (k = -2; k <= 2; k++) { var hl = Math.sqrt(r * r - k * k * 196) * 2 - 1; B.add(box(2.6, 1.2, hl), mul(hm, M(k * 14, 1.3, 0)), COL.ironL, fo); B.add(box(hl, 1.2, 2.6), mul(hm, M(0, 1.3, k * 14)), COL.ironL, fo); }
        S.hatches.push({ pad: pd, y: d.z + 2.6, r: r + 5 });
      });
      var m = patchIron(new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.16 }), U.noFade, 'pillar');
      var mesh = new T3.Mesh(B.build(), m); mesh.castShadow = true; mesh.receiveShadow = true; S.scene.add(mesh);
      S.decks.push({ mesh: mesh, mat: m, d: d, op: 1, top: d.z, L: L, w: w, cx: cx, cz: cz, ux: dx / L, uz: dz / L });
      S.tris.decks += B.tris();
    });
  }

  // ------------------------------------------------------------------ steam columns + pressure gauges (one mesh each for all vents)
  function buildDevices(S) {
    var pads = (MAP && MAP.pads) || [], pos = [], ctr = [], siz = [], idx = [], gp = [], gl = [], gi = [], k;
    S.pads = pads.slice(0, 16); S.padK = S.pads.map(function () { return 1; });
    U.ready.value = S.pads.map(function () { return 1; }); U.prog.value = S.pads.map(function () { return 1; });
    if (!S.pads.length) return;
    function gauge(n, x, y, z, r0, r1) {
      var seg = 48, g0 = gp.length / 3;
      for (k = 0; k <= seg; k++) { var a = k / seg * TAU, ca = Math.cos(a), sa = Math.sin(a); gp.push(x + ca * r0, y, z + sa * r0, x + ca * r1, y, z + sa * r1); gl.push(k / seg, 0, n, k / seg, 1, n); }
      for (k = 0; k < seg; k++) { var q0 = g0 + k * 2; gi.push(q0, q0 + 2, q0 + 1, q0 + 1, q0 + 2, q0 + 3); }
    }
    S.pads.forEach(function (pd, n) {
      var y0 = MAP.height(pd.x, pd.y), tz = pd.tz == null ? MAP.height(pd.tx, pd.ty) : pd.tz, big = pd.tx === pd.x && pd.ty === pd.y, b0 = pos.length / 3;
      var H = Math.max(120, tz - y0) + (big ? 110 : 80), Wd = big ? 46 : 30;        // the column climbs past the level it throws you to
      [[-1, 0], [1, 0], [1, 1], [-1, 1]].forEach(function (q) { pos.push(q[0], q[1], 0); ctr.push(pd.x, y0 + 2, pd.y, n); siz.push(H, Wd); });
      idx.push(b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3);
      gauge(n, pd.x, y0 + 0.7, pd.y, pd.r + 4, pd.r + (big ? 13 : 12));
    });
    S.hatches.forEach(function (hc) {            // on the deck hatch: the same gauge again, and the steam bursting up through the grate
      var n = S.pads.indexOf(hc.pad), b0 = pos.length / 3; if (n < 0) return;
      gauge(n, hc.pad.tx, hc.y, hc.pad.ty, hc.r, hc.r + 8);
      [[-1, 0], [1, 0], [1, 1], [-1, 1]].forEach(function (q) { pos.push(q[0], q[1], 0); ctr.push(hc.pad.tx, hc.y, hc.pad.ty, n); siz.push(190, 34); });
      idx.push(b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3);
    });
    var NP = S.pads.length;
    var sg = new T3.BufferGeometry(); sg.setAttribute('position', new T3.Float32BufferAttribute(pos, 3)); sg.setAttribute('aC', new T3.Float32BufferAttribute(ctr, 4)); sg.setAttribute('aS', new T3.Float32BufferAttribute(siz, 2)); sg.setIndex(idx);
    var sm = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uReady: U.ready },
      vertexShader: [
        'attribute vec4 aC; attribute vec2 aS; uniform float uReady[' + NP + ']; varying vec2 vQ; varying float vK; varying float vSeed; varying float vNear;',
        'void main(){',
        '  float k=uReady[int(aC.w+0.5)];',
        '  vec3 right=normalize(vec3(viewMatrix[0][0],0.0,viewMatrix[2][0]));',
        '  float H=mix(80.0,aS.x,k); float Wd=aS.y*mix(0.7,1.25,k)*(1.0+position.y*mix(0.8,1.3,k));',
        '  vec3 wp=aC.xyz+right*position.x*Wd+vec3(0.0,1.0,0.0)*position.y*H;',
        '  vQ=vec2(position.x,position.y); vK=k; vSeed=aC.w; vNear=mix(0.38,1.0,smoothstep(150.0,520.0,distance(cameraPosition,aC.xyz+vec3(0.0,H*0.4,0.0))));',
        '  gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.0);',
        '}'].join('\n'),
      fragmentShader: [
        'precision highp float; uniform float uTime; varying vec2 vQ; varying float vK; varying float vSeed; varying float vNear;', NOISE_GLSL,
        'void main(){',
        '  float x=vQ.x, y=vQ.y, t=uTime;',
        '  float n1=noise(vec2(x*2.1+vSeed*5.0,y*7.0-t*mix(0.8,3.4,vK)));',
        '  float n2=noise(vec2(x*5.2-vSeed*3.0,y*17.0-t*mix(1.4,6.0,vK)));',
        '  float sway=(n1-0.5)*0.30*y;',
        '  float core=smoothstep(0.84,0.06,abs(x+sway))*smoothstep(1.0,0.86,abs(x));',
        '  float dens=core*(0.62+0.66*n1)*(0.66+0.60*n2);',
        '  dens*=smoothstep(0.0,0.02,y)*smoothstep(1.0,0.55,y);',
        '  float jet=smoothstep(0.35,0.0,abs(x))*smoothstep(0.42,0.0,y)*vK;',       // the hard white jet at the nozzle
        '  float a=clamp(dens*mix(0.55,1.15,vK)+jet*0.6,0.0,0.86)*vNear;',
        '  vec3 col=mix(vec3(0.78,0.88,0.92),vec3(1.0),clamp(dens*1.3+jet,0.0,1.0));',
        '  col=mix(col,vec3(1.0,0.70,0.42),smoothstep(0.16,0.0,y)*0.55);',          // lit from below by the slag
        '  gl_FragColor=vec4(col,a);',
        '}'].join('\n'),
      transparent: true, depthWrite: false, fog: false
    });
    var steam = new T3.Mesh(sg, sm); steam.frustumCulled = false; steam.renderOrder = 7; S.scene.add(steam); S.steam = steam;
    var gg = new T3.BufferGeometry(); gg.setAttribute('position', new T3.Float32BufferAttribute(gp, 3)); gg.setAttribute('aG', new T3.Float32BufferAttribute(gl, 3)); gg.setIndex(gi);
    var gm = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uProg: U.prog },
      vertexShader: 'attribute vec3 aG; uniform float uProg[' + NP + ']; varying vec2 vG; varying float vP; void main(){ vG=aG.xy; vP=uProg[int(aG.z+0.5)]; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: [
        'precision highp float; uniform float uTime; varying vec2 vG; varying float vP;',
        'void main(){',
        '  float p=vP; float ready=step(0.9995,p);',
        '  float seg=smoothstep(0.10,0.16,fract(vG.x*24.0))*smoothstep(1.0,0.94,fract(vG.x*24.0));',
        '  float rim=smoothstep(0.0,0.12,vG.y)*smoothstep(1.0,0.88,vG.y);',
        '  float filled=step(vG.x,p);',
        '  vec3 dark=vec3(0.012,0.010,0.008);',
        '  vec3 fill=vec3(1.0,0.62,0.12)*(0.90+0.10*sin(uTime*7.0-vG.x*40.0))+vec3(0.6)*smoothstep(0.05,0.0,p-vG.x);',
        '  vec3 rdy=vec3(0.82,1.0,0.94)*(0.80+0.20*sin(uTime*4.0+vG.x*25.13));',
        '  vec3 col=mix(mix(dark,fill,filled),rdy,ready)*seg*rim+vec3(0.016,0.013,0.010);',
        '  gl_FragColor=vec4(col,1.0);',
        '}'].join('\n'),
      fog: false
    });
    var gauge3 = new T3.Mesh(gg, gm); gauge3.frustumCulled = false; S.scene.add(gauge3); S.gauge = gauge3;
    S.tris.devices = idx.length / 3 + gi.length / 3;
  }

  // ------------------------------------------------------------------ arena wall: iron plate, I-beam ribs, pipes, lanterns
  function buildWalls(S) {
    var B = S.bCast, s, i;
    var wc = c3(COL.wall), wd = c3(COL.wallDark);
    function wallBand(y0, y1, c0, c1) {
      [1, 3].forEach(function (sd) { ring(B, WALL, y0, WALL, y1, c0, c1, { sides: [sd] }); });
      if (y0 >= GATE_H) ring(B, WALL, y0, WALL, y1, c0, c1, { sides: [0, 2] });
      else { ring(B, WALL, y0, WALL, y1, c0, c1, { sides: [0, 2], t: [null, -GATE_HW] }); ring(B, WALL, y0, WALL, y1, c0, c1, { sides: [0, 2], t: [GATE_HW, null] }); }
    }
    wallBand(-2, 20, c3(COL.wallDark, 0.45), wd);            // contact shading at the foot
    wallBand(20, GATE_H, wd, wc);
    wallBand(GATE_H, WALL_H - 12, wc, wc);
    ring(B, WALL - 5, WALL_H - 12, WALL - 5, WALL_H, c3(COL.brassD), c3(COL.brass), { fx: FX_FLAT });        // brass cornice
    ring(B, WALL, WALL_H - 12, WALL - 5, WALL_H - 12, c3(COL.brassD), c3(COL.brassD), { fx: FX_FLAT });
    ring(B, WALL - 5, WALL_H, TIER.e0, WALL_H, c3(COL.stand, 0.9), c3(COL.stand, 0.8));                       // wall-top walkway
    [[1, 3, null, null], [0, 2, null, -GATE_HW - 36], [0, 2, GATE_HW + 36, null]].forEach(function (d) {      // brass string course + skirting
      var o2 = { sides: [d[0], d[1]], t: [d[2], d[3]], fx: FX_FLAT };
      ring(B, WALL - 2.5, 60, WALL - 2.5, 65, c3(COL.brassD), c3(COL.brass), o2); ring(B, WALL - 2.5, 65, WALL, 65, c3(COL.brass), c3(COL.brassD), o2);
      ring(B, WALL - 4, 0, WALL - 4, 9, c3(COL.iron), c3(COL.iron, 1.3), o2); ring(B, WALL - 4, 9, WALL, 9, c3(COL.iron, 1.4), c3(COL.iron), o2);
    });
    var Bs = S.bStand;
    for (s = 0; s < 4; s++) {
      var io = { inOnly: true, outDir: SN[s] }, gateSide = s % 2 === 0;
      for (i = 0; i < 8; i++) {                       // I-beam ribs
        var t = -717.5 + i * 205, fr = frame(s, WALL, t, 0);
        B.add(box(8, WALL_H + 20, 14), mul(fr, M(0, (WALL_H + 20) / 2, 7)), COL.wallDark, Object.assign({ ao: [0, 40, 0.5] }, io));
        B.add(box(30, WALL_H + 20, 3.5), mul(fr, M(0, (WALL_H + 20) / 2, 14)), COL.ironL, Object.assign({ ao: [0, 40, 0.5] }, io));
        B.add(box(36, 6, 18), mul(fr, M(0, WALL_H + 21, 9)), COL.brass, flat(io));
        B.add(box(34, 10, 18), mul(fr, M(0, 5, 9)), COL.iron, io);
        addLamp(B, S, mul(fr, M(0, 108, 15.5)), io, TEAL, 44);
      }
      for (i = 0; i < 7; i++) {                       // bays between the ribs
        var tc = -615 + i * 205, fb = frame(s, WALL, tc, 0);
        if (gateSide && i === 3) continue;
        pipeH(Bs, fb, 84, 5.5, 172, 5, COL.brassD, io); pipeH(Bs, fb, 97, 4.5, 172, 3.2, COL.iron, io);
        if (i % 2 === 0) {                            // a cold furnace door with a few embers still glowing behind the grille
          B.add(box(74, 50, 5), mul(fb, M(0, 36, 2.5)), COL.iron, io); B.add(box(82, 5, 7), mul(fb, M(0, 62, 3.5)), COL.brassD, flat(io));
          for (var gbar = 0; gbar < 3; gbar++) B.add(box(54, 3.2, 1), mul(fb, M(0, 24 + gbar * 10, 5.2)), 0x000000, Object.assign({}, io, glow(EMBER, 0.75 - gbar * 0.18)));
          for (gbar = -2; gbar <= 2; gbar++) B.add(box(2.6, 34, 1.6), mul(fb, M(gbar * 12, 34, 5.6)), COL.iron, flat(io));
        } else {                                      // a pressure tank
          Bs.add(cyl(20, 20, 56, 10), mul(fb, M(0, 40, 14)), COL.wallDark, io); Bs.add(sph(20, 10, 5), mul(fb, M(0, 68, 14)), COL.wallDark, io);
          Bs.add(cyl(21, 21, 4, 10), mul(fb, M(0, 30, 14)), COL.brassD, flat(io)); Bs.add(cyl(21, 21, 4, 10), mul(fb, M(0, 62, 14)), COL.brassD, flat(io));
          Bs.add(cyl(3, 3, 22, 6), mul(fb, M(0, 92, 12)), COL.brassD, flat(io)); Bs.add(cyl(26, 28, 12, 10), mul(fb, M(0, 6, 14)), COL.iron, io);
        }
      }
      for (i = -8; i <= 8; i++) Bs.add(box(3, 22, 3), mul(frame(s, WALL - 2, i * 102.5, WALL_H + 11), M(0, 0, 0)), COL.iron, flat(io));      // wall-top railing posts
    }
    ring(Bs, WALL - 2, WALL_H + 20, WALL - 2, WALL_H + 23, c3(COL.brassD), c3(COL.brass), { fx: FX_FLAT });
    ring(Bs, WALL - 2, WALL_H + 10, WALL - 2, WALL_H + 12, c3(COL.iron), c3(COL.iron), { fx: FX_FLAT });
  }

  // ------------------------------------------------------------------ gatehouses + portcullis + the pen barrier at penX
  function buildGate(S, s) {
    var B = S.bCast, io = { inOnly: true, outDir: SN[s] }, team = s === 2 ? 0 : 1, fr = frame(s, WALL, 0, 0), k, j;
    var thex = team ? 0xff5a4a : 0x4aa3ff;
    [-1, 1].forEach(function (sg) {
      var ft = mul(fr, M(sg * 100, 0, 0));
      B.add(box(60, 214, 46), mul(ft, M(0, 107, -6)), COL.wallDark, Object.assign({ ao: [0, 60, 0.5] }, io));
      B.add(box(68, 10, 54), mul(ft, M(0, 219, -6)), COL.brass, flat(io));
      B.add(box(64, 12, 50), mul(ft, M(0, 6, -6)), COL.iron, io);
      for (k = 0; k < 3; k++) B.add(box(62, 4, 48), mul(ft, M(0, 60 + k * 52, -6)), COL.brassD, flat(io));
      B.add(box(8, 150, 2), mul(ft, M(0, 122, 17.6)), 0x000000, Object.assign({}, io, glow(thex, 1.1)));
      B.add(cyl(14, 20, 40, 8), mul(ft, M(0, 244, -6)), COL.wallDark, io); B.add(cyl(16, 16, 4, 8), mul(ft, M(0, 266, -6)), COL.brass, flat(io));
      addLamp(B, S, mul(ft, M(0, 200, 17)), io, thex, 46);
    });
    B.add(box(150, 54, 30), mul(fr, M(0, GATE_H + 29, 4)), COL.wall, io);
    B.add(box(142, 60, 34), mul(fr, M(0, 188, -10)), COL.wallDark, io);
    B.add(box(158, 8, 36), mul(fr, M(0, GATE_H + 60, 4)), COL.brass, flat(io)); B.add(box(150, 7, 40), mul(fr, M(0, 221, -9)), COL.brassD, flat(io));
    B.add(cyl(22, 22, 3, 16), mul(fr, M(0, GATE_H + 29, 19.4, 0, PI / 2)), COL.brassD, flat(io));                 // team roundel
    B.add(cyl(17, 17, 1, 16), mul(fr, M(0, GATE_H + 29, 21.2, 0, PI / 2)), 0x000000, Object.assign({}, io, glow(thex, 1.6)));
    [-1, 1].forEach(function (sg) {
      B.add(box(10, GATE_H, 8), mul(fr, M(sg * (GATE_HW + 3), GATE_H / 2, 3)), COL.ironL, io);
      B.add(box(3, GATE_H - 16, 1), mul(fr, M(sg * (GATE_HW + 3), GATE_H / 2, 7.4)), 0x000000, Object.assign({}, io, glow(thex, 1.3)));
    });
    // portcullis (lifts into the wall as state.gate goes 0 → 1)
    var Pb = new Batch(), ir = { fx: FX_FLAT };
    for (k = -4; k <= 4; k++) Pb.add(box(5, GATE_H, 5), mul(fr, M(k * 14.2, GATE_H / 2, -4)), COL.iron, ir);
    for (k = 0; k < 5; k++) Pb.add(box(GATE_HW * 2, 5, 3.5), mul(fr, M(0, 12 + k * 21, -4)), COL.iron, ir);
    for (k = -4; k <= 4; k++) for (j = 0; j < 5; j++) Pb.add(box(7, 7, 1.5), mul(fr, M(k * 14.2, 12 + j * 21, -1.4)), COL.brass, ir);
    var pm = new T3.Mesh(Pb.build(), S.mat.iron); pm.castShadow = true; S.scene.add(pm); S.gates.push(pm); S.tris.gates = (S.tris.gates || 0) + Pb.tris();
    var tg = new T3.BoxGeometry(GATE_HW * 2, GATE_H + 4, 210); tg.applyMatrix4(mul(fr, M(0, GATE_H / 2 - 1, -106)));
    var tm = new T3.MeshBasicMaterial({ color: lin(0x06090c), side: T3.BackSide, fog: false });
    tm.onBeforeCompile = function (sh) { sh.uniforms.uFade = U.fade; sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec2 uFade;').replace('void main() {', 'void main() {\nif(uFade.y>0.0) discard;'); };
    tm.customProgramCacheKey = function () { return 'cf_tunnel'; };
    S.scene.add(new T3.Mesh(tg, tm));
    // the starting-pen barrier at x = ±penX: a chain-post line that sinks into the floor when the gates open
    var penX = (MAP && MAP.penX) || 640, px = (team ? 1 : -1) * penX, Qb = new Batch();
    for (k = -10; k <= 10; k++) {
      Qb.add(box(7, PEN_H, 7), M(px, PEN_H / 2, k * 82), COL.ironL, { ao: [0, 16, 0.6] });
      Qb.add(box(9.5, 3, 9.5), M(px, PEN_H + 1.5, k * 82), COL.brass, ir);
      Qb.add(box(8, 4, 8), M(px, PEN_H - 10, k * 82), 0x000000, glow(thex, 1.6));
    }
    Qb.add(box(1.6, 2.2, 1640), M(px, PEN_H - 10, 0), 0x000000, glow(thex, 1.5));
    Qb.add(box(1.6, 2.2, 1640), M(px, PEN_H - 26, 0), 0x000000, glow(thex, 0.9));
    var qm = new T3.Mesh(Qb.build(), S.mat.terrain); S.scene.add(qm); S.pens.push(qm); S.tris.pens = (S.tris.pens || 0) + Qb.tris();
  }

  // ------------------------------------------------------------------ spectator gantries, back wall, corner smokestacks
  function buildStands(S) {
    var B = S.bStand, k, s, i;
    for (k = 0; k < TIER.n; k++) {
      var e = TIER.e0 + k * TIER.depth, y = TIER.y0 + k * TIER.rise, sh = 1 - k * 0.04;
      ring(B, e, y, e, y + TIER.rise - 6, c3(COL.standDark, sh * 0.5), c3(COL.standDark, sh * 0.9));                      // open trusswork (dark)
      ring(B, e - 0.6, y + TIER.rise - 6, e - 0.6, y + TIER.rise, c3(COL.brassD, sh), c3(COL.brass, sh), { fx: FX_FLAT });  // brass-edged deck fascia
      ring(B, e - 0.6, y + TIER.rise, e + TIER.depth, y + TIER.rise, c3(COL.stand, sh), c3(COL.stand, sh * 0.72));        // gantry deck
    }
    ring(B, BACK_E, BACK_Y0, BACK_E, BACK_Y1, c3(COL.wallDark, 0.7), c3(COL.wall, 0.8));
    ring(B, BACK_E - 3, BACK_Y1 - 8, BACK_E - 3, BACK_Y1, c3(COL.brassD), c3(COL.brass), { fx: FX_FLAT });
    for (s = 0; s < 4; s++) {
      var io = { inOnly: true, outDir: SN[s] };
      for (i = -3; i <= 3; i++) {
        var fb = frame(s, BACK_E, i * 300, 0);
        B.add(box(16, BACK_Y1 - BACK_Y0 + 90, 16), mul(fb, M(0, (BACK_Y0 + BACK_Y1) / 2 + 45, 8)), COL.wallDark, io);       // lamp masts on the back wall
        B.add(box(5, 5, 60), mul(fb, M(0, BACK_Y1 + 84, 36)), COL.iron, flat(io));
        addLamp(B, S, mul(fb, M(0, BACK_Y1 + 82, 50)), io, TEAL, 80);
        for (k = 0; k < TIER.n; k++) {                // truss posts + diagonal braces under each deck
          var fp = frame(s, TIER.e0 + k * TIER.depth, i * 300 + 150 * (k % 2), TIER.y0 + k * TIER.rise);
          B.add(box(6, TIER.rise - 6, 3), mul(fp, M(0, (TIER.rise - 6) / 2, 1.5)), COL.ironL, io);
          B.add(box(4, 40, 2), mul(fp, M(18, (TIER.rise - 6) / 2, 1.2, 0, 0, 0.9)), COL.ironL, io); B.add(box(4, 40, 2), mul(fp, M(-18, (TIER.rise - 6) / 2, 1.2, 0, 0, -0.9)), COL.ironL, io);
        }
      }
    }
    var Bo = S.bCast;
    for (s = 0; s < 4; s++) {
      var sx = s & 1 ? 1 : -1, sz = s & 2 ? 1 : -1, cx = sx * 955, cz = sz * 955, od = { inOnly: true, outDir: [sx * 0.7071, sz * 0.7071] };
      Bo.add(box(150, 190, 150), M(cx, WALL_H + 95, cz), COL.wallDark, od);
      Bo.add(box(164, 12, 164), M(cx, WALL_H + 196, cz), COL.brass, flat(od));
      var oy = WALL_H + 202, oh = 470;
      Bo.add(cyl(34, 58, oh, 12), M(cx, oy + oh / 2, cz), COL.wall, { ao: [oy, oy + oh, 0.7] });
      for (k = 0; k < 4; k++) { var hy = oy + 60 + k * 110, rr = 58 - (hy - oy) / oh * 24; Bo.add(cyl(rr + 2.2, rr + 2.8, 9, 12), M(cx, hy, cz), COL.brass, flat()); }
      Bo.add(cyl(40, 34, 16, 12), M(cx, oy + oh + 8, cz), COL.brassD, flat());
      Bo.add(cyl(33, 33, 1, 12), M(cx, oy + oh + 16.5, cz), 0x000000, glow(EMBER, 1.2));
      S.lamps.push([cx, oy + oh + 30, cz, 120, EMBER]);
      addLamp(Bo, S, M(cx - sx * 76, WALL_H + 150, cz, -sx * PI / 2), null, TEAL, 70); addLamp(Bo, S, M(cx, WALL_H + 150, cz - sz * 76, sz > 0 ? PI : 0), null, TEAL, 70);
    }
  }

  // ------------------------------------------------------------------ pillars (two geometries, origin at the base)
  function pillarGeo(ob) {       // nothing below 120 above the main floor reaches beyond the collider radius
    var B = new Batch(), r = ob.r, h = ob.h, deep = ob.base != null && ob.base < -1, k, i, a, seg = 16, top = 120 - (deep ? ob.base : 0), glowTop = 0;
    function rad(y) { return r - 2.4 * y / h - 1.2; }                    // shaft radius (tapers slightly)
    B.add(cyl(rad(h) , rad(0), h, seg), M(0, h / 2, 0), deep ? COL.black : COL.pillar, { ao: [0, 70, 0.55], fx: deep ? [0.02, 0.005, 0.001, 1] : FX_IRON });
    B.add(cyl(r, r, 12, seg), M(0, 6, 0), COL.iron, { ao: [0, 12, 0.6], fx: deep ? HOT : FX_IRON });                       // foot collar: exactly the collider
    B.add(cyl(r - 0.3, r - 0.3, 3, seg), M(0, 13.5, 0), COL.brass, flat());
    var bands = deep ? [60, 118, 150, 196, 244] : [52, 104, 156];
    bands.forEach(function (y) { var rr = Math.min(r, rad(y) + 1.1); B.add(cyl(rr, rr, 6, seg), M(0, y, 0), COL.brass, flat()); });
    for (i = 0; i < 8; i++) {                                              // riveted vertical straps
      a = i * PI / 4 + PI / 8; var ym = deep ? 107 : 78, rs = Math.min(rad(ym + 30) + 0.2, Math.sqrt(r * r - 9) - 1.2);
      B.add(box(6, deep ? 82 : 46, 1.2), M(Math.sin(a) * rs, ym + (deep ? 0 : 0), Math.cos(a) * rs, a), COL.iron, flat());
    }
    if (deep) {                                                            // crucible tower: ember slots that glow above the banks
      for (i = 0; i < 8; i++) { a = i * PI / 4; var rg = rad(173) + 0.5; B.add(box(9, 30, 0.8), M(Math.sin(a) * rg, 173, Math.cos(a) * rg, a), 0x000000, glow(EMBER, 1.5)); }
      for (i = 0; i < 8; i++) { a = i * PI / 4; var rg2 = rad(222) + 0.5; B.add(box(9, 16, 0.8), M(Math.sin(a) * rg2, 222, Math.cos(a) * rg2, a), 0x000000, glow(EMBER, 1.0)); }
      glowTop = 1;
    } else {
      for (i = 0; i < 4; i++) { a = i * PI / 2 + PI / 4; var rl = rad(130) + 0.4; B.add(box(10, 20, 0.8), M(Math.sin(a) * rl, 131, Math.cos(a) * rl, a), 0x000000, glow(TEAL, 1.5)); }   // teal sight-glasses (above 120)
    }
    // crown (all above the 120 line): flared cap, brass rim, a hooded lamp
    B.add(cyl(r + 8, rad(h), 16, seg), M(0, h - 8, 0), COL.ironL);
    B.add(cyl(r + 10, r + 10, 5, seg), M(0, h + 2.5, 0), COL.brass, flat());
    B.add(cyl(r - 8, r + 4, 12, seg), M(0, h + 11, 0), COL.iron);
    B.add(cyl(r - 12, r - 12, 1, seg), M(0, h + 17.2, 0), 0x000000, glow(glowTop ? EMBER : TEAL, 1.7));
    // collider check: largest reach beyond r of any vertex lower than the 120 line
    var over = -1e9, p = B.p;
    for (k = 0; k < p.length; k += 3) if (p[k + 1] < top) over = Math.max(over, Math.hypot(p[k], p[k + 2]) - r);
    return { B: B, over: over };
  }

  // ------------------------------------------------------------------ instanced crowd on the gantries
  function buildCrowd(S) {
    var R = rng(4711), i, k, s, shapes = [];
    function shape(kind) {
      var B = new Batch(), body = { fx: [0, 0, 0, 0] }, head = { fx: [1, 0, 0, 0] }, arm = { fx: [0, 1, 0, 0] }, wd = kind === 3;
      if (kind === 2) { B.add(cyl(5, 11.5, 40, 6, true), M(0, 20, 0), 0xffffff, body); B.add(sph(6.0, 5, 3), M(0, 44, 0.8), 0xffffff, head); B.add(cyl(0.5, 8, 11, 5, true), M(0, 47.5, -1.2, 0, -0.25), 0xb8b8b8, body); }
      else {
        B.add(cyl(wd ? 9.6 : 7.6, wd ? 8.4 : 9.6, 31, 6, true), M(0, 15.5, 0), 0xffffff, body); B.add(cyl(3.2, wd ? 11.2 : 8.6, 6.5, 6, true), M(0, 34.2, 0), 0xffffff, body); B.add(sph(6.2, 5, 3), M(0, 44.5, 0), 0xffffff, head);
        if (kind === 1) { B.add(cyl(1.5, 2.5, 18, 3, true), M(-10.5, 42, 0, 0, 0, 0.5), 0xffffff, arm); B.add(cyl(1.5, 2.5, 18, 3, true), M(10.5, 42, 0, 0, 0, -0.5), 0xffffff, arm); }
        if (wd) { B.add(cyl(1.5, 5, 5, 4, true), M(-10.5, 36.5, 0, 0, 0, 0.4), 0x8c8c8c, body); B.add(cyl(1.5, 5, 5, 4, true), M(10.5, 36.5, 0, 0, 0, -0.4), 0x8c8c8c, body); B.add(cyl(5.2, 6.6, 4.5, 5, true), M(0, 50.5, 0), 0x9a9a9a, body); }
      }
      return B.build();
    }
    for (k = 0; k < 4; k++) shapes.push(shape(k));
    var seats = [];
    function pushRow(e, y, spacing, stand) {
      for (s = 0; s < 4; s++) for (var t = -e + R() * spacing; t < e; t += spacing) {
        var p = sp(s, e + (R() - 0.5) * 4, t + (R() - 0.5) * 5, y), ax = Math.abs(p[0]), az = Math.abs(p[2]);
        if (Math.abs(ax - 955) < 96 && Math.abs(az - 955) < 96) continue;            // smokestack plinths
        if (stand && s % 2 === 0 && Math.abs(t) < 150) continue;                     // gatehouse
        if (R() < 0.07) continue;
        seats.push([p[0], p[1], p[2], s, stand ? 1 : 0]);
      }
    }
    for (k = 0; k < TIER.n; k++) for (var r2 = 0; r2 < 2; r2++) pushRow(TIER.e0 + k * TIER.depth + 12 + r2 * 22, TIER.y0 + (k + 1) * TIER.rise, 37, false);
    pushRow(WALL + 16, WALL_H, 70, true);
    for (i = seats.length - 1; i > 0; i--) { var j2 = (R() * (i + 1)) | 0, tmp = seats[i]; seats[i] = seats[j2]; seats[j2] = tmp; }
    var pal = [0x6e7f8a, 0x8a8f96, 0x55626e, 0xa7b0b4, 0x4a5560, 0x7a5a3a, 0x54586a, 0x9a7a3a, 0xb8c0c2, 0x5a6a6e, 0x4f4a44, 0x848f86];
    var az2 = [0x2f6fc0, 0x4a90e0, 0x1f4f96, 0x6fb0f0, 0x3a5f9a], cr = [0xc23a2a, 0xe0523c, 0x8e1f1a, 0xf07a5a, 0xa4382c];
    var counts = [0, 0, 0, 0], kinds = [], kd;
    for (i = 0; i < seats.length; i++) { var r = R(); kd = r < 0.42 ? 0 : r < 0.58 ? 1 : r < 0.85 ? 2 : 3; kinds.push(kd); counts[kd]++; }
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
      if (R() < 0.5) hex = (isAz ? az2 : cr)[(R() * 5) | 0]; else hex = pal[(R() * pal.length) | 0];
      col.set(hex).convertSRGBToLinear(); var gry = (col.r + col.g + col.b) / 3; col.lerp(_gc.setScalar(gry), 0.42).multiplyScalar(0.30 + R() * 0.22);
      meshes[kd].setColorAt(idx[kd], col); idx[kd]++;
    }
    S.crowdTotal = seats.length; S.tris.crowd = tris;
  }

  // ------------------------------------------------------------------ lantern glows + falling snow / rising slag sparks
  function buildLamps(S) {
    var g = new T3.PlaneGeometry(2, 2);
    var mat = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uFade: U.fade },
      vertexShader: [
        'uniform vec2 uFade; varying vec2 vQ; varying float vSeed; varying float vF; varying vec3 vC;',
        'void main(){',
        '  vec3 c=(modelMatrix*instanceMatrix*vec4(0.0,0.0,0.0,1.0)).xyz; float s=length(instanceMatrix[0].xyz);',
        '  vec3 right=vec3(viewMatrix[0][0],viewMatrix[1][0],viewMatrix[2][0]); vec3 up=vec3(viewMatrix[0][1],viewMatrix[1][1],viewMatrix[2][1]);',
        '  vec3 wp=c+(right*position.x+up*position.y)*s;',
        '  vQ=position.xy; vSeed=fract(sin(dot(c.xz,vec2(12.9898,78.233)))*43758.5453); vC=vec3(1.0);',
        '  #ifdef USE_INSTANCING_COLOR',
        '  vC=instanceColor;',
        '  #endif',
        '  vF=1.0; if(uFade.y>0.0){ vF=smoothstep(uFade.x,uFade.y,distance(cameraPosition,c)); }',
        '  gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.0);',
        '}'].join('\n'),
      fragmentShader: [
        'precision highp float; uniform float uTime; varying vec2 vQ; varying float vSeed; varying float vF; varying vec3 vC;',
        'void main(){',
        '  float d=length(vQ); float fl=0.90+0.07*sin(uTime*(5.0+vSeed*4.0)+vSeed*40.0)+0.03*sin(uTime*17.0+vSeed*9.0);',
        '  float a=(exp(-d*d*7.0)*0.85+exp(-d*2.6)*0.22)*smoothstep(1.0,0.6,d)*fl;',
        '  gl_FragColor=vec4((vC+vec3(0.5)*exp(-d*d*40.0))*a*vF,1.0);',
        '}'].join('\n'),
      blending: T3.AdditiveBlending, depthWrite: false, transparent: true, fog: false
    });
    var im = new T3.InstancedMesh(g, mat, S.lamps.length), d = new T3.Object3D(), cc = new T3.Color();
    for (var i = 0; i < S.lamps.length; i++) { var f = S.lamps[i]; d.position.set(f[0], f[1], f[2]); d.scale.setScalar(f[3]); d.updateMatrix(); im.setMatrixAt(i, d.matrix); cc.set(f[4]).convertSRGBToLinear().multiplyScalar(0.8); im.setColorAt(i, cc); }
    im.frustumCulled = false; im.renderOrder = 5; S.scene.add(im); S.lampMesh = im;
  }
  function buildMotes(S) {
    var N = 1700, pos = [], seed = [], R = rng(8088), i;
    for (i = 0; i < N; i++) {
      var spark = i % 3 === 0, x, z;
      if (spark) { x = (R() * 2 - 1) * (D.ledgeX - 6); z = (R() * 2 - 1) * (D.gorgeY - 8); }
      else { x = (R() * 2 - 1) * (RX + 90); z = (R() * 2 - 1) * (RX + 90); }
      pos.push(x, R() * 660, z); seed.push(R(), R(), R(), spark ? 1 : 0);
    }
    var g = new T3.BufferGeometry(); g.setAttribute('position', new T3.Float32BufferAttribute(pos, 3)); g.setAttribute('aSeed', new T3.Float32BufferAttribute(seed, 4));
    var mat = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uPx: U.px },
      vertexShader: [
        'attribute vec4 aSeed; uniform float uTime; uniform float uPx; varying float vA; varying float vK;',
        'void main(){',
        '  vec3 p=position; float k=step(0.5,aSeed.w);',
        '  p.y=mod(p.y+uTime*mix(-13.0-aSeed.x*9.0,20.0+aSeed.x*40.0,k),660.0)-300.0;',      // snow falls, sparks rise out of the gorge and past the bridge
        '  p.x+=sin(uTime*(0.3+aSeed.y)+aSeed.z*6.2831)*mix(22.0,9.0,k)+k*sin(p.y*0.03+aSeed.x*9.0)*8.0;',
        '  p.z+=cos(uTime*(0.25+aSeed.x*0.5)+aSeed.y*6.2831)*mix(22.0,9.0,k);',
        '  vec4 mv=modelViewMatrix*vec4(p,1.0);',
        '  float size=mix(2.2+aSeed.x*2.6,1.8+aSeed.y*3.0,k);',
        '  gl_PointSize=clamp(size*uPx/max(-mv.z,1.0),1.0,40.0);',
        '  float near=smoothstep(20.0,90.0,-mv.z);',
        '  vA=mix(0.34*smoothstep(-6.0,24.0,p.y),(0.6+0.4*sin(uTime*(3.0+aSeed.z*6.0)+aSeed.x*30.0))*smoothstep(240.0,-80.0,p.y)*smoothstep(-300.0,-280.0,p.y),k)*near;',
        '  vK=k; gl_Position=projectionMatrix*mv;',
        '}'].join('\n'),
      fragmentShader: [
        'precision highp float; varying float vA; varying float vK;',
        'void main(){ vec2 q=gl_PointCoord-0.5; float d=length(q)*2.0; float a=mix(smoothstep(1.0,0.3,d),smoothstep(0.55,0.10,d)+0.28*smoothstep(1.0,0.2,d),vK);',
        '  vec3 c=mix(vec3(0.72,0.86,0.95),mix(vec3(1.0,0.30,0.05),vec3(1.0,0.82,0.45),smoothstep(0.6,0.0,d)),vK);',
        '  gl_FragColor=vec4(c*a*vA,1.0); }'].join('\n'),
      blending: T3.AdditiveBlending, depthWrite: false, transparent: true, fog: false
    });
    var pts = new T3.Points(g, mat); pts.frustumCulled = false; pts.renderOrder = 6; S.scene.add(pts); S.motes = pts; S.moteN = N;
  }

  // ------------------------------------------------------------------ BUILD
  var S = null;
  A.build = function (scene, renderer, opts) {
    T3 = window.THREE; opts = opts || {};
    if (S && S.scene === scene) return;
    _v = new T3.Vector3(); _n = new T3.Vector3(); _nm = new T3.Matrix3(); _e1 = new T3.Vector3(); _e2 = new T3.Vector3();
    _q = new T3.Quaternion(); _s = new T3.Vector3(); _p = new T3.Vector3(); _eu = new T3.Euler();
    initColors(); initTerrain();
    var q = opts.quality == null ? 2 : opts.quality, i, PZ = MINH;
    S = A._s = { scene: scene, renderer: renderer, q: q, lamps: [], gates: [], pens: [], mat: {}, pillars: [], lights: [], tris: {}, pads: [], padK: [], decks: [], hatches: [], pillarOver: 0, bCast: new Batch(), bStand: new Batch(), bTer: new Batch(), bDet: new Batch() };
    ANISO = Math.max(1, Math.min(8, (renderer && renderer.capabilities && renderer.capabilities.getMaxAnisotropy) ? renderer.capabilities.getMaxAnisotropy() : 4));
    MOON_DIR = new T3.Vector3(-0.30, 0.50, 0.81).normalize(); KEY_DIR = new T3.Vector3(-0.24, 0.74, 0.63).normalize();
    U.cam.value = new T3.Vector3(); U.fade.value = new T3.Vector2(0, 0); U.noFade.value = new T3.Vector2(0, 0);
    var _t0 = (window.performance || Date).now();
    var iron = makeIronTex(q); U.tIron.value = iron.map; U.tIronN.value = iron.nrm; U.tMask.value = makeMaskTex();

    scene.background = lin(0x04080e);
    scene.fog = new T3.FogExp2(0x000000, 0.00024); scene.fog.color.copy(lin(0x12303a));
    buildSky(S);

    // ---- lights: cold moon key (shadows, shining along the trench) + teal sky / orange ground hemisphere + slag under-light
    var sun = new T3.DirectionalLight(0xffffff, 1.7); sun.color.copy(lin(0xbfe0f4));
    sun.position.copy(KEY_DIR).multiplyScalar(1700); sun.target.position.set(0, 0, 0);
    scene.add(sun); scene.add(sun.target); S.sun = sun;
    (function fitShadow() {
      var cam = sun.shadow.camera, m = new T3.Matrix4().lookAt(sun.position, sun.target.position, new T3.Vector3(0, 1, 0)); m.setPosition(sun.position); m.invert();
      var mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9], v = new T3.Vector3(), j;
      [[RX + 8, PZ - 6], [RX + 8, 70], [500, 330]].forEach(function (b2) {
        for (j = 0; j < 4; j++) { v.set((j & 1 ? 1 : -1) * b2[0], b2[1], (j & 2 ? 1 : -1) * b2[0]).applyMatrix4(m); mn[0] = Math.min(mn[0], v.x); mn[1] = Math.min(mn[1], v.y); mx[0] = Math.max(mx[0], v.x); mx[1] = Math.max(mx[1], v.y); } });
      for (j = 0; j < 8; j++) { v.set((j & 1 ? 1 : -1) * (WALL + 40), (j & 2 ? 420 : PZ - 10), (j & 4 ? 1 : -1) * (WALL + 40)).applyMatrix4(m); mn[2] = Math.min(mn[2], v.z); mx[2] = Math.max(mx[2], v.z); }
      cam.left = mn[0]; cam.right = mx[0]; cam.bottom = mn[1]; cam.top = mx[1]; cam.near = Math.max(10, -mx[2] - 60); cam.far = -mn[2] + 60; cam.updateProjectionMatrix();
      sun.shadow.bias = -0.00035; sun.shadow.normalBias = 0.9; sun.shadow.radius = 2.0;
    })();
    var hemi = new T3.HemisphereLight(0xffffff, 0xffffff, 0.78); hemi.color.copy(lin(0x7fb4c2)); hemi.groundColor.copy(lin(0xb86a3a)); scene.add(hemi); S.hemi = hemi;
    var amb = new T3.AmbientLight(0xffffff, 0.14); amb.color.copy(lin(0x9fd0d8)); scene.add(amb);
    var rim = new T3.DirectionalLight(0xffffff, 0.36); rim.color.copy(lin(0x58c8c0)); rim.position.set(0.55, 0.40, -0.73).multiplyScalar(1000); scene.add(rim);     // teal back rim, no shadow
    [-1, 0, 1].forEach(function (sg) { var pl = new T3.PointLight(0xffffff, 0.42, 640, 1.2); pl.color.copy(lin(0xff7a2c)); pl.position.set(0, PZ + 70, sg * 440); scene.add(pl); S.lights.push(pl); });

    // ---- materials
    S.mat.iron = patchIron(new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.16 }), U.fade, 'env');
    S.mat.terrain = patchIron(new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.16 }), U.noFade, 'ter');

    // ---- structure
    buildTerrain(S); buildDecks(S); buildDevices(S); buildWalls(S); buildGate(S, 0); buildGate(S, 2); buildStands(S);
    var mTer = new T3.Mesh(S.bTer.build(), S.mat.terrain); mTer.castShadow = true; mTer.receiveShadow = true; scene.add(mTer); S.terrain = mTer;
    var mDet = new T3.Mesh(S.bDet.build(), S.mat.terrain); mDet.receiveShadow = true; scene.add(mDet); S.detail = mDet;
    var mCast = new T3.Mesh(S.bCast.build(), S.mat.iron); mCast.castShadow = true; mCast.receiveShadow = true; scene.add(mCast);
    var mStand = new T3.Mesh(S.bStand.build(), S.mat.iron); scene.add(mStand);
    S.tris.terrain = S.bTer.tris(); S.tris.detail = S.bDet.tris(); S.tris.cast = S.bCast.tris(); S.tris.stand = S.bStand.tris();
    S.bCast = S.bStand = S.bTer = S.bDet = null;

    // ---- pillars (per-pillar material so each fades independently); bases come from the map
    var obs = (MAP && MAP.obstacles) || [], geos = {}; S.tris.pillars = 0;
    obs.forEach(function (ob) {
      var base = ob.base != null ? ob.base : MAP.height(ob.x, ob.y), key = ob.r + '_' + ob.h + '_' + (ob.base != null ? ob.base : 'f');
      if (!geos[key]) { var pg = pillarGeo(ob); geos[key] = { g: pg.B.build(), n: pg.B.tris() }; S.pillarOver = Math.max(S.pillarOver, pg.over); }
      var m = patchIron(new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.16 }), U.noFade, 'pillar');
      var mesh = new T3.Mesh(geos[key].g, m); mesh.position.set(ob.x, base, ob.y); mesh.castShadow = true; mesh.receiveShadow = true;
      scene.add(mesh); S.pillars.push({ mesh: mesh, mat: m, ob: ob, op: 1, base: base, h: ob.h });
      S.lamps.push([ob.x, base + ob.h + 24, ob.y, base < -1 ? 90 : 64, base < -1 ? EMBER : TEAL]);
      S.tris.pillars += geos[key].n;
    });

    buildCrowd(S); buildLamps(S); buildMotes(S);
    S.buildMs = Math.round((window.performance || Date).now() - _t0);
    for (var k in GC) { GC[k].dispose(); } GC = {};
    var vr = A.verify(); S.maxDev = vr ? vr.maxDev : 0;
    if (vr && !vr.ok && window.console) console.warn('[foundry] rendered surface / pillars deviate from G.MAPS.foundry: ' + JSON.stringify(vr));
    A.setQuality(q);
  };

  // ------------------------------------------------------------------ QUALITY (0..3)
  A.setQuality = function (q) {
    if (!S) return; q = q < 0 ? 0 : q > 3 ? 3 : (q | 0); S.q = q;
    var r = S.renderer, sun = S.sun, size = Math.min(q >= 3 ? 4096 : q >= 2 ? 3072 : 2048, (r && r.capabilities && r.capabilities.maxTextureSize) || 2048), on = q > 0;
    if (sun.castShadow !== on || sun.shadow.mapSize.x !== size) {
      sun.castShadow = on; sun.shadow.mapSize.set(size, size);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
      if (r && r.shadowMap) { if (on) r.shadowMap.enabled = true; r.shadowMap.needsUpdate = true; }
    }
    var frac = q >= 2 ? 1 : q === 1 ? 0.6 : 0.22;
    S.crowd.forEach(function (im) { im.count = Math.max(1, Math.floor(im.userData.full * frac)); });
    S.motes.geometry.setDrawRange(0, Math.floor(S.moteN * (q >= 2 ? 1 : q === 1 ? 0.55 : 0.25)));
    U.nrmK.value = q > 0 ? 1 : 0.55;
  };

  // ------------------------------------------------------------------ UPDATE
  var _size = null;
  A.update = function (dt, t, state, camera, focus) {
    if (!S) return;
    dt = dt > 0.1 ? 0.1 : (dt > 0 ? dt : 0); t = +t || 0;
    U.time.value = t;
    var i, phase = state && state.phase, gate = state && typeof state.gate === 'number' ? clamp(state.gate, 0, 1) : 0, e = gate * gate * (3 - 2 * gate);
    for (i = 0; i < S.gates.length; i++) S.gates[i].position.y = e * (GATE_H + 2) + (gate > 0 && gate < 1 ? Math.sin(t * 60) * 0.5 : 0);
    for (i = 0; i < S.pens.length; i++) { S.pens[i].position.y = -e * (PEN_H + 6); S.pens[i].visible = gate < 0.999; }
    var target = phase === 'fight' ? 0.85 : phase === 'over' ? 1.0 : phase === 'prep' ? 0.6 : 0.4;
    U.excite.value += (target - U.excite.value) * Math.min(1, dt * 1.5);
    for (i = 0; i < S.lights.length; i++) S.lights[i].intensity = 0.42 * (0.90 + 0.07 * Math.sin(t * 1.3 + i * 2.1) + 0.03 * Math.sin(t * 4.7 + i * 5.3));
    // steam vents: READY = full column, RECHARGING = wisps + the pressure ring filling over the pad's cooldown
    var dev = state && state.dev && typeof state.dev === 'object' ? state.dev : null, now = state && typeof state.time === 'number' ? state.time : (G.mapT || 0);
    for (i = 0; i < S.pads.length; i++) {
      var pd = S.pads[i], ra = dev ? dev[G.devKey ? G.devKey(pd) : 'p' + pd.id] : null, pr = 1;
      if (typeof ra === 'number' && ra > now) pr = clamp(1 - (ra - now) / (pd.cd || 10), 0, 0.999);
      var want = pr >= 1 ? 1 : 0; S.padK[i] += (want - S.padK[i]) * Math.min(1, dt * (want ? 5 : 9));
      U.ready.value[i] = S.padK[i]; U.prog.value[i] = pr;
    }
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
        var p = S.pillars[i], wantO = 1;
        if (focus) {
          var ax = cp.x, az = cp.z, bx = focus.x - ax, bz = focus.z - az, l2 = bx * bx + bz * bz;
          if (l2 > 1) {
            var u = ((p.ob.x - ax) * bx + (p.ob.y - az) * bz) / l2;
            if (u > 0.02 && u < 0.985) {
              var dx = ax + bx * u - p.ob.x, dz = az + bz * u - p.ob.y, d = Math.sqrt(dx * dx + dz * dz), hy = cp.y + (focus.y - cp.y) * u;
              if (d < p.ob.r + 32 && hy < p.base + p.h + 60 && hy > p.base - 40) wantO = 0.25 + 0.75 * sstep(p.ob.r + 12, p.ob.r + 32, d);
            }
          }
          var cd = Math.hypot(cp.x - p.ob.x, cp.z - p.ob.y); if (cd < p.ob.r + 24 && cp.y < p.base + p.h + 40) wantO = Math.min(wantO, 0.25);
        }
        p.op += (wantO - p.op) * Math.min(1, dt * 9);
        if (Math.abs(p.op - wantO) < 0.004) p.op = wantO;
        var tr = p.op < 0.995;
        if (p.mat.transparent !== tr) { p.mat.transparent = tr; p.mat.needsUpdate = true; }
        p.mat.opacity = p.op; p.mat.depthWrite = !tr; p.mesh.renderOrder = tr ? 3 : 0;
      }
      // a bridge fades when the followed character is under it, or when it comes between the camera and the character
      for (i = 0; i < S.decks.length; i++) {
        var dk = S.decks[i], wantD = 1;
        if (focus && typeof focus.y === 'number') {
          var fy = focus.y - 52;                        // feet
          if (fy < dk.top - 24) {
            if (deckHit(dk, focus.x, focus.z, 26)) wantD = 0.22;
            else if (cp.y > dk.top) { var uu = (cp.y - dk.top) / (cp.y - focus.y); if (uu > 0 && uu < 1 && deckHit(dk, cp.x + (focus.x - cp.x) * uu, cp.z + (focus.z - cp.z) * uu, 14)) wantD = 0.22; }
          }
        }
        dk.op += (wantD - dk.op) * Math.min(1, dt * 9);
        if (Math.abs(dk.op - wantD) < 0.004) dk.op = wantD;
        var trD = dk.op < 0.995;
        if (dk.mat.transparent !== trD) { dk.mat.transparent = trD; dk.mat.needsUpdate = true; }
        dk.mat.opacity = dk.op; dk.mat.depthWrite = !trD; dk.mesh.renderOrder = trD ? 3 : 0;
      }
    }
  };

  function deckHit(dk, x, z, m) { var lx = (x - dk.cx) * dk.ux + (z - dk.cz) * dk.uz, lz = -(x - dk.cx) * dk.uz + (z - dk.cz) * dk.ux; return Math.abs(lx) <= dk.L / 2 + m && Math.abs(lz) <= dk.w + m; }
  /* Menu: a slow orbit that looks down into the gorge as it comes round. */
  A.menuOrbit = function (t, camera) {
    var a = t * 0.055 + 1.9, ca = Math.cos(a), sa = Math.sin(a);
    camera.position.set(ca * 880, 470 + 50 * Math.sin(t * 0.08), sa * 880);
    camera.lookAt(ca * -30, -90, sa * -30);
  };
  A.stats = function () {
    if (!S) return null; var tot = 0, k; for (k in S.tris) tot += S.tris[k];
    return { tris: S.tris, total: Math.round(tot), crowd: S.crowdTotal, lamps: S.lamps.length, maxDev: S.maxDev, pillarOver: S.pillarOver, buildMs: S.buildMs, grid: [GXL.length, GZL.length] };
  };
})();
