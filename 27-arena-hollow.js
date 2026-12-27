/* 27-arena-hollow.js — "Mirewatch Hollow": a moonlit sinkhole water-garden in an overgrown ruin (layered arena map).
   API (same semantics as G.Arenas.sanctum; self-contained — builds into its OWN scene: sky, fog, all lights):
     G.Arenas.hollow.build(scene, renderer, opts) · update(dt, t, state, camera, focus) · setQuality(q) · menuOrbit(t, camera) · stats()
     extra: surfaceY(x, z) → Y of the rendered base ground · deckY(x, z) → top of the rendered bridge deck there (or null)
            verify() → largest |rendered − rules| for the ground (G.MAPS.hollow.height) and for the decks, 10-unit grid.
   Terrain: rim (0) · ring A (-100) · ring B (-200) · flooded basin (-300) · rock island back at 0 in the middle.
   It is generated as a fan of rays from the arena centre; every ray carries the same 13-point profile, so flat tops,
   ramps and sheer cliff faces fall exactly on the discontinuities of the height function. Bridges come from MAP.decks.
   Everything is procedural. Static geometry is merged by material; repeated things are instanced. */
(function () {
  'use strict';
  var G = window.G = window.G || {};
  G.Arenas = G.Arenas || {};
  var A = G.Arenas.hollow = {};
  var T3 = window.THREE, PI = Math.PI, TAU = PI * 2;
  var RX = 820, WALL = 850, FH = 860, WT = 104, WATER = 5;
  var MAP = null, D = null, ANISO = 8, RAYS = [];
  var DEF = { islandR: 100, basinR: 270, basinZ: -300, bR: 440, bZ: -200, aR: 600, aZ: -100 };
  var RP = { bX1: 400, bW: 50, dR1: 560, dW: 50, rW: 60, rY1: 740 };      // ramp cuts (basin E/W · diagonal A→B · rim N/S), as in G.MAPS.hollow.height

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
  var FX_STONE = [0, 0, 0, 1], FX_FLAT = [0, 0, 0, 0];
  function flat(o) { return Object.assign({}, o || {}, { fx: FX_FLAT }); }
  function runeCell(i) {            // uv rect of rune-atlas cell i (4x4). cell 15 = solid white.
    if (i === 15) return [0.84, 0.09, 0.91, 0.16];
    var cx = i % 4, cy = (i / 4) | 0; return [cx / 4, 1 - (cy + 1) / 4, (cx + 1) / 4, 1 - cy / 4];
  }
  function glow(hex, k, cell) { var c = lin(hex); k = k == null ? 1 : k; return { fx: [c.r * k, c.g * k, c.b * k, 0.35], uv: runeCell(cell == null ? 15 : cell) }; }
  var TEAL = 0x35e0c8, VIOLET = 0x9a6cff, MOONG = 0xbfe8ff, AMBER = 0xffd070;

  // ------------------------------------------------------------------ geometry batching
  var _v = null, _n = null, _nm = null, _e1 = null, _e2 = null, _q = null, _s = null, _p = null, _eu = null;
  function Batch() { this.p = []; this.n = []; this.u = []; this.c = []; this.f = []; }
  /* add(geo, matrix, color, o) — o: {fx:[r,g,b,texAmt], uv:[u0,v0,u1,v1], ao:[y0,y1,dark], jit, R, inOnly + outDir:[x,z], sway:{len,phase,amp}} */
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
  /* tri(a, b, c, mode, ca, cb, cc): one triangle with its own flat normal. mode 0 → faces up, 1 → faces the arena centre
     (the low side of every cliff in this map), 2 → faces away from the centre. Zero-area triangles are dropped. */
  Batch.prototype.tri = function (a, b, c, mode, ca, cb, cc, fx) {
    var ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
    var nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, l = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (l < 1e-3) return;
    nx /= l; ny /= l; nz /= l;
    var rad = nx * (a[0] + b[0] + c[0]) + nz * (a[2] + b[2] + c[2]);
    var fl = mode === 0 ? ny < 0 : mode === 1 ? rad > 0 : rad < 0, t;
    if (fl) { t = b; b = c; c = t; t = cb; cb = cc; cc = t; nx = -nx; ny = -ny; nz = -nz; }
    fx = fx || FX_STONE;
    this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); this.n.push(nx, ny, nz, nx, ny, nz, nx, ny, nz); this.u.push(0, 0, 0, 0, 0, 0);
    this.c.push(ca[0], ca[1], ca[2], cb[0], cb[1], cb[2], cc[0], cc[1], cc[2]); this.f.push(fx[0], fx[1], fx[2], fx[3], fx[0], fx[1], fx[2], fx[3], fx[0], fx[1], fx[2], fx[3]);
  };
  Batch.prototype.q4 = function (a, b, c, d, mode, ca, cb, cc, cd, fx) { this.tri(a, b, c, mode, ca, cb, cc, fx); this.tri(a, c, d, mode, ca, cc, cd, fx); };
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

  // square-ring helpers: side 0 = +X wall, 1 = +Z, 2 = -X, 3 = -Z. e = half extent, t = along the side.
  var SN = [[1, 0], [0, 1], [-1, 0], [0, -1]], ST = [[0, 1], [-1, 0], [0, -1], [1, 0]];
  function sp(s, e, t, y) { return [SN[s][0] * e + ST[s][0] * t, y, SN[s][1] * e + ST[s][1] * t]; }
  function frame(s, e, t, y) {      // local +X = tangent, +Y up, +Z = toward the arena centre
    var m = new T3.Matrix4(), n = SN[s], tg = ST[s], p = sp(s, e, t, y);
    m.set(tg[0], 0, -n[0], p[0], 0, 1, 0, p[1], tg[1], 0, -n[1], p[2], 0, 0, 0, 1); return m;
  }
  function c3(c, k) { k = k == null ? 1 : k; return [c.r * k, c.g * k, c.b * k]; }
  function ring(B, e0, y0, e1, y1, c0, c1, o) {      // band joining profile points (e0,y0)→(e1,y1) on the four sides; faces "left" of the profile direction
    o = o || {}; c1 = c1 || c0;
    var sides = o.sides || [0, 1, 2, 3], fx0 = o.fx0 || o.fx || FX_STONE, fx1 = o.fx1 || o.fx || FX_STONE;
    var dO = e1 - e0, dy = y1 - y0, l = Math.hypot(dO, dy), nO = -dy / l, nY = dO / l, uv = o.uv ? [o.uv, o.uv, o.uv, o.uv] : null;
    for (var i = 0; i < sides.length; i++) {
      var s = sides[i], ta = o.t && o.t[0] != null, tb = o.t && o.t[1] != null;
      var A0 = sp(s, e0, ta ? o.t[0] : -e0, y0), B0 = sp(s, e0, tb ? o.t[1] : e0, y0), B1 = sp(s, e1, tb ? o.t[1] : e1, y1), A1 = sp(s, e1, ta ? o.t[0] : -e1, y1);
      B.quad([A0, B0, B1, A1], [SN[s][0] * nO, nY, SN[s][1] * nO], [c0, c0, c1, c1], [fx0, fx0, fx1, fx1], uv);
    }
  }

  // ------------------------------------------------------------------ terrain definition: one 13-point profile per ray
  /* prof(th) → [[r, y] × 13]:
       0–1 island top · 1–2 island cliff (faces outward) · 2–3 basin bed · 3–4 basin ramp (E/W cuts) · 4–5 ring-B wall
       5–6 ring B · 6–7 diagonal ramp · 7–8 ring-A wall · 8–9 ring A · 9–10 rim ramp (N/S cuts) · 10–11 rim wall · 11–12 rim */
  function prof(th) {
    var c = Math.abs(Math.cos(th)), s = Math.abs(Math.sin(th)), BR = D.basinR, BZ = D.basinZ, bR = D.bR, bZ = D.bZ, aR = D.aR, aZ = D.aZ;
    var rsB = Math.min(s > 1e-9 ? RP.bW / s : 1e9, RP.bX1 / Math.max(c, 1e-9)), slB = rsB > BR, rtB = slB ? rsB : BR, raB = slB ? Math.min(BR / c, rtB) : BR;
    var yB = slB ? BZ + (bZ - BZ) * clamp((rtB * c - BR) / (RP.bX1 - BR), 0, 1) : BZ;
    var dd = Math.abs(c - s), rrA = clamp(dd > 1e-9 ? RP.dW / dd : 1e9, bR, RP.dR1), yA = bZ + (aZ - bZ) * (rrA - bR) / (RP.dR1 - bR);
    var rsR = Math.min(c > 1e-9 ? RP.rW / c : 1e9, RP.rY1 / Math.max(s, 1e-9)), slR = rsR > aR, rtR = slR ? rsR : aR, raR = slR ? Math.min(aR / s, rtR) : aR;
    var yR = slR ? aZ * (1 - clamp((rtR * s - aR) / (RP.rY1 - aR), 0, 1)) : aZ;
    return [[0, 0], [D.islandR, 0], [D.islandR, BZ], [raB, BZ], [rtB, yB], [rtB, bZ], [bR, bZ], [rrA, yA], [rrA, aZ], [raR, aZ], [rtR, yR], [rtR, 0], [WALL / Math.max(c, s), 0]];
  }
  var TOPS = [0, 2, 3, 5, 6, 8, 9, 11];
  function initTerrain() {
    MAP = (G.MAPS && G.MAPS.hollow) || null;
    D = Object.assign({}, DEF, (MAP && MAP.dims) || {}); D.rimZ = 0;
    RX = (MAP && MAP.arena && MAP.arena.rx) || 820; WALL = RX + 30; FH = RX + 40; WT = 104;
    var a = [], i, k, q;
    for (i = 0; i < 180; i++) a.push(i * TAU / 180);
    var bs = [Math.atan(RP.bW / RP.bX1), Math.asin(RP.bW / D.basinR), Math.atan(RP.bW / D.basinR)];
    for (i = 1; i < 24; i++) bs.push(i * 0.5 * PI / 180);                                       // dense fan through the east / west cuts
    for (k = 0; k < 2; k++) for (i = 0; i < bs.length; i++) a.push(k * PI + bs[i], k * PI - bs[i]);
    var rs = [Math.atan(RP.rW / RP.rY1), Math.asin(RP.rW / D.aR), Math.atan(RP.rW / D.aR)];
    for (i = 1; i < 14; i++) rs.push(i * 0.5 * PI / 180);                                       // ... and the north / south cuts
    for (k = 0; k < 2; k++) for (i = 0; i < rs.length; i++) a.push(PI / 2 + k * PI + rs[i], PI / 2 + k * PI - rs[i]);
    var nb = [Math.asin(RP.dW / D.bR / Math.SQRT2), Math.asin(RP.dW / RP.dR1 / Math.SQRT2), 0, 0.012, 0.024, 0.036, 0.048, 0.07];
    for (k = 0; k < 4; k++) for (i = 0; i < nb.length; i++) a.push(PI / 4 + k * PI / 2 + nb[i], PI / 4 + k * PI / 2 - nb[i]);
    for (i = 0; i < a.length; i++) a[i] = ((a[i] % TAU) + TAU) % TAU;
    a.sort(function (x, y) { return x - y; });
    RAYS = [];
    for (i = 0; i < a.length; i++) if (!RAYS.length || a[i] - RAYS[RAYS.length - 1].th > 1e-6) { q = prof(a[i]); RAYS.push({ th: a[i], c: Math.cos(a[i]), s: Math.sin(a[i]), p: q }); }
    DECKS = ((MAP && MAP.decks) || []).map(function (d) { return { d: d, x0: d.x0, z0: d.y0, x1: d.x1, z1: d.y1, w: d.w, top: d.z }; });
  }
  var DECKS = [];
  A.surfaceY = function (x, z) {
    if (!D) initTerrain();
    var r = Math.sqrt(x * x + z * z), p = prof(Math.atan2(z, x)), i, k, a, b;
    for (i = TOPS.length - 1; i >= 0; i--) {
      k = TOPS[i]; a = p[k]; b = p[k + 1];
      if (r >= a[0] && b[0] > a[0]) return a[1] + (b[1] - a[1]) * clamp((r - a[0]) / (b[0] - a[0]), 0, 1);
    }
    return p[0][1];
  };
  /* Top of the rendered bridge slab over (x, z), from the same footprint the deck mesh is built with (null = no deck). */
  A.deckY = function (x, z) {
    if (!D) initTerrain();
    for (var i = 0; i < DECKS.length; i++) {
      var k = DECKS[i], dx = k.x1 - k.x0, dz = k.z1 - k.z0, l = Math.sqrt(dx * dx + dz * dz), u = ((x - k.x0) * dx + (z - k.z0) * dz) / l, v = ((x - k.x0) * dz - (z - k.z0) * dx) / l;
      if (u >= 0 && u <= l && Math.abs(v) <= k.w) return k.top;
    }
    return null;
  };
  /* Largest difference between the rendered walkable surfaces and the rules, 10-unit grid: base ground against height()
     (skipping samples within `margin` of a cliff edge, where either side is a correct answer) and decks against deck.z. */
  A.verify = function (margin) {
    if (!D) initTerrain();
    var m = MAP || (G.MAPS && G.MAPS.hollow); if (!m) return null;
    margin = margin == null ? 6 : margin;
    var mx = 0, at = null, n = 0, skipped = 0, x, z, k, h, e, edge, dmx = 0, dn = 0, dmiss = 0, dextra = 0, i, on, dy;
    for (x = -RX + 5; x < RX; x += 10) for (z = -RX + 5; z < RX; z += 10) {
      on = null; if (m.decks && G.onDeck) for (i = 0; i < m.decks.length; i++) if (G.onDeck(m.decks[i], x, z)) on = m.decks[i];
      dy = A.deckY(x, z);
      if (on) { dn++; if (dy == null) dmiss++; else dmx = Math.max(dmx, Math.abs(dy - on.z)); } else if (dy != null) dextra++;
      h = m.height(x, z); edge = false;
      for (k = 0; k < 8 && !edge; k++) { var an = k * PI / 4; if (Math.abs(m.height(x + Math.cos(an) * margin, z + Math.sin(an) * margin) - h) > 4.5) edge = true; }
      if (edge) { skipped++; continue; }
      e = Math.abs(A.surfaceY(x, z) - h); n++;
      if (e > mx) { mx = e; at = [x, z]; }
    }
    return { maxDiff: +mx.toFixed(3), at: at, samples: n, skippedNearCliffs: skipped, deckMaxDiff: +dmx.toFixed(3), deckSamples: dn, deckMissing: dmiss, deckExtra: dextra };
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
  function makeStoneTex() {        // weathered pale ashlar with moss in the courses (triplanar on walls / cliffs, tinted by vertex colours)
    var s = 512, cv = canvas(s, s), c = cv.getContext('2d'), R = rng(2711), i, j;
    c.fillStyle = '#9a9c94'; c.fillRect(0, 0, s, s);
    var rows = 6, rh = s / rows;
    for (var r = 0; r < rows; r++) {
      var ws = [], sum = 0; while (sum < s) { var w = 70 + R() * 120; ws.push(w); sum += w; }
      var k = s / sum, x = R() * 140, y = r * rh;
      for (i = 0; i < ws.length; i++) {
        var w2 = ws[i] * k;
        for (var rep = 0; rep < 2; rep++) {
          var bx = (x % s) - rep * s; if (bx + w2 < 0) continue;
          var tone = 150 + ((i * 7 + r * 13) % 5) * 10 + R() * 24;
          c.fillStyle = 'rgb(' + (tone | 0) + ',' + ((tone + 3) | 0) + ',' + ((tone - 4) | 0) + ')'; c.fillRect(bx, y, w2, rh);
          var gr = c.createLinearGradient(0, y, 0, y + rh);
          gr.addColorStop(0, 'rgba(255,255,245,0.22)'); gr.addColorStop(0.16, 'rgba(255,255,245,0)'); gr.addColorStop(0.6, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(10,30,14,0.34)');
          c.fillStyle = gr; c.fillRect(bx, y, w2, rh);
          for (j = 0; j < 4; j++) { c.fillStyle = R() < 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)'; c.beginPath(); var fx0 = bx + R() * w2, fy0 = y + R() * rh; c.moveTo(fx0, fy0); c.lineTo(fx0 + 20 + R() * 40, fy0 + (R() - 0.5) * 30); c.lineTo(fx0 + R() * 30, fy0 + 14 + R() * 24); c.closePath(); c.fill(); }
          c.strokeStyle = 'rgba(20,30,24,0.95)'; c.lineWidth = 4; c.strokeRect(bx, y, w2, rh);
          c.strokeStyle = 'rgba(255,255,245,0.18)'; c.lineWidth = 1.3; c.beginPath(); c.moveTo(bx + 3.5, y + rh - 3); c.lineTo(bx + 3.5, y + 4); c.lineTo(bx + w2 - 3, y + 4); c.stroke();
        }
        x += w2;
      }
      for (i = 0; i < 26; i++) {      // moss creeping along the bed joint, wrapped
        var mx = R() * s, mr = 8 + R() * 22, my = y + rh - 2 + (R() - 0.5) * 8;
        for (j = -1; j <= 1; j++) for (var jy = -1; jy <= 1; jy++) { var g2 = c.createRadialGradient(mx + j * s, my + jy * s, 0, mx + j * s, my + jy * s, mr); g2.addColorStop(0, 'rgba(60,104,50,0.62)'); g2.addColorStop(1, 'rgba(60,104,50,0)'); c.fillStyle = g2; c.fillRect(mx + j * s - mr, my + jy * s - mr, mr * 2, mr * 2); }
      }
    }
    for (i = 0; i < 7000; i++) { c.fillStyle = R() < 0.5 ? 'rgba(20,28,22,' + (0.05 + R() * 0.12) + ')' : 'rgba(250,255,240,' + (0.04 + R() * 0.08) + ')'; var d = 0.8 + R() * 2.4; c.fillRect(R() * s, R() * s, d, d); }
    for (i = 0; i < 14; i++) {
      var cx = 40 + R() * (s - 80), cy = 40 + R() * (s - 80), an = R() * TAU; c.strokeStyle = 'rgba(16,22,18,0.55)'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(cx, cy);
      for (j = 0; j < 8; j++) { an += (R() - 0.5) * 1.4; cx += Math.cos(an) * 8; cy += Math.sin(an) * 8; c.lineTo(cx, cy); } c.stroke();
    }
    c.globalAlpha = 0.3; c.globalCompositeOperation = 'overlay'; c.drawImage(noiseCanvas(256, 5, 4), 0, 0, s, s); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    return { map: mkTex(cv, true, true), nrm: mkTex(normalFromHeight(cv, 1.5, true), false, true) };
  }
  function glyph(c, x, y, r, R, lw) {       // an original rune: a crescent-and-reed sign built from a few strokes
    var pts = [[0, -1], [0.75, -0.45], [0.75, 0.55], [0, 1], [-0.75, 0.55], [-0.75, -0.45], [0, 0], [0.4, 0.1], [-0.4, 0.1], [0, -0.5], [0, 0.5]];
    c.lineWidth = lw; c.lineCap = 'round'; c.lineJoin = 'round'; c.beginPath();
    var n = 2 + ((R() * 3) | 0), cur = pts[(R() * 6) | 0];
    c.moveTo(x + cur[0] * r, y + cur[1] * r);
    for (var i = 0; i < n; i++) { var nx = pts[(R() * pts.length) | 0]; if (R() < 0.3) c.moveTo(x + nx[0] * r, y + nx[1] * r); else c.lineTo(x + nx[0] * r, y + nx[1] * r); }
    c.moveTo(x, y + r); c.lineTo(x, y - r * (R() < 0.5 ? 1 : 0.3));
    var a0 = R() * TAU; c.moveTo(x + Math.cos(a0) * r * 0.62, y + Math.sin(a0) * r * 0.62); c.arc(x, y, r * 0.62, a0, a0 + 1.6 + R() * 2.2);
    if (R() < 0.6) { c.moveTo(x + r * 0.72, y - r * 0.7); c.arc(x + r * 0.6, y - r * 0.7, r * 0.12, 0, TAU); }
    c.stroke();
  }
  function makeRuneTex() {
    var s = 256, cv = canvas(s * 2, s * 2), c = cv.getContext('2d');
    c.scale(2, 2);
    c.fillStyle = '#000'; c.fillRect(0, 0, s, s);
    for (var i = 0; i < 15; i++) {
      var x = (i % 4) * 64 + 32, y = ((i / 4) | 0) * 64 + 32, R2 = rng(1900 + i * 53);
      c.strokeStyle = 'rgba(255,255,255,0.10)'; glyph(c, x, y, 19, R2, 9); R2 = rng(1900 + i * 53);
      c.strokeStyle = 'rgba(255,255,255,0.45)'; glyph(c, x, y, 19, R2, 5.2); R2 = rng(1900 + i * 53);
      c.strokeStyle = '#fff'; glyph(c, x, y, 19, R2, 3.4);
    }
    c.fillStyle = '#fff'; c.fillRect(196, 196, 56, 56);
    return mkTex(cv, false, true);
  }
  /* One tiling texture, three greyscale patterns: R = terrace flagstones (dark = joints, grass grows there),
     G = big dressed slabs (rim walk + ramps), B = pebbly silt (basin bed). */
  function makeTileTex() {
    var s = 512, R = rng(5150), i, j, k, chans = [];
    function wrapDo(fn) { for (var ox = -1; ox <= 1; ox++) for (var oy = -1; oy <= 1; oy++) fn(ox * s, oy * s); }
    // R: irregular flagstones
    var cv = canvas(s, s), c = cv.getContext('2d');
    c.fillStyle = '#2a2a2a'; c.fillRect(0, 0, s, s);
    var rows = 7, rh = s / rows;
    for (j = 0; j < rows; j++) {
      var ws = [], sum = 0; while (sum < s) { var w = 46 + R() * 70; ws.push(w); sum += w; }
      var sc = s / sum, x = R() * 90;
      for (i = 0; i < ws.length; i++) {
        var w2 = ws[i] * sc, tone = (150 + R() * 80) | 0;
        for (k = 0; k < 2; k++) {
          var bx = (x % s) - k * s; if (bx + w2 < 0) continue;
          var jx = 3.2, p = new Path2D();
          p.moveTo(bx + 3 + R() * jx, j * rh + 3 + R() * jx); p.lineTo(bx + w2 - 3 - R() * jx, j * rh + 3 + R() * jx); p.lineTo(bx + w2 - 3 - R() * jx, j * rh + rh - 3 - R() * jx); p.lineTo(bx + 3 + R() * jx, j * rh + rh - 3 - R() * jx); p.closePath();
          c.fillStyle = 'rgb(' + tone + ',' + tone + ',' + tone + ')'; c.fill(p);
          c.strokeStyle = 'rgba(255,255,255,0.25)'; c.lineWidth = 1.5; c.stroke(p);
        }
        x += w2;
      }
    }
    for (i = 0; i < 2600; i++) { c.fillStyle = R() < 0.5 ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.08)'; var d = 1 + R() * 3; c.fillRect(R() * s, R() * s, d, d); }
    c.globalAlpha = 0.35; c.globalCompositeOperation = 'overlay'; c.drawImage(noiseCanvas(256, 77, 4), 0, 0, s, s); c.globalAlpha = 1;
    chans.push(c.getImageData(0, 0, s, s).data);
    // G: dressed slabs, 2 x 2 per tile, with a chiselled margin
    cv = canvas(s, s); c = cv.getContext('2d');
    c.fillStyle = '#303030'; c.fillRect(0, 0, s, s);
    for (j = 0; j < 2; j++) for (i = 0; i < 2; i++) {
      tone = (176 + R() * 44) | 0; c.fillStyle = 'rgb(' + tone + ',' + tone + ',' + tone + ')'; c.fillRect(i * 256 + 4, j * 256 + 4, 248, 248);
      c.strokeStyle = 'rgba(0,0,0,0.22)'; c.lineWidth = 3; c.strokeRect(i * 256 + 20, j * 256 + 20, 216, 216);
      c.strokeStyle = 'rgba(255,255,255,0.28)'; c.lineWidth = 2; c.strokeRect(i * 256 + 6, j * 256 + 6, 244, 244);
    }
    for (i = 0; i < 3200; i++) { c.fillStyle = R() < 0.5 ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.08)'; d = 1 + R() * 2.6; c.fillRect(R() * s, R() * s, d, d); }
    c.globalAlpha = 0.3; c.globalCompositeOperation = 'overlay'; c.drawImage(noiseCanvas(256, 78, 4), 0, 0, s, s); c.globalAlpha = 1;
    chans.push(c.getImageData(0, 0, s, s).data);
    // B: pebbles in silt
    cv = canvas(s, s); c = cv.getContext('2d');
    c.fillStyle = '#6a6a6a'; c.fillRect(0, 0, s, s);
    for (i = 0; i < 520; i++) {
      var px = R() * s, py = R() * s, pr = 5 + R() * 15, rot = R() * 3, tn = (120 + R() * 120) | 0, ex = 0.55 + R() * 0.4;
      wrapDo(function (ox, oy) { c.fillStyle = 'rgba(0,0,0,0.35)'; c.beginPath(); c.ellipse(px + ox + 1.5, py + oy + 2, pr + 1.5, pr * ex + 1.5, rot, 0, TAU); c.fill(); c.fillStyle = 'rgb(' + tn + ',' + tn + ',' + tn + ')'; c.beginPath(); c.ellipse(px + ox, py + oy, pr, pr * ex, rot, 0, TAU); c.fill(); });
    }
    c.globalAlpha = 0.3; c.globalCompositeOperation = 'overlay'; c.drawImage(noiseCanvas(256, 79, 4), 0, 0, s, s); c.globalAlpha = 1;
    chans.push(c.getImageData(0, 0, s, s).data);
    var out = canvas(s, s), oc = out.getContext('2d'), id = oc.createImageData(s, s), o = id.data;
    for (i = 0; i < s * s; i++) { o[i * 4] = chans[0][i * 4]; o[i * 4 + 1] = chans[1][i * 4]; o[i * 4 + 2] = chans[2][i * 4]; o[i * 4 + 3] = 255; }
    oc.putImageData(id, 0, 0);
    return mkTex(out, false, true);
  }
  function makeLeafTex() {         // hanging willow / ivy strand, alpha-cut. u: 0..0.5 willow, 0.5..1 ivy
    var cv = canvas(128, 512), c = cv.getContext('2d'), R = rng(606), i;
    c.clearRect(0, 0, 128, 512);
    c.strokeStyle = '#33401f'; c.lineWidth = 2; c.beginPath(); c.moveTo(32, 0); for (i = 0; i <= 16; i++) c.lineTo(32 + Math.sin(i * 0.9) * 4, i * 32); c.stroke();
    for (i = 0; i < 64; i++) { var y = 4 + i * 7.9, sd = i % 2 ? 1 : -1, x = 32 + Math.sin(y / 32 * 0.9) * 4, l = 18 + R() * 9, g = (96 + R() * 70) | 0;
      c.fillStyle = 'rgb(' + ((g * 0.62) | 0) + ',' + g + ',' + ((g * 0.42) | 0) + ')'; c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + sd * l * 0.6, y + 2, x + sd * l * 0.75, y + 17); c.quadraticCurveTo(x + sd * l * 0.2, y + 12, x, y); c.fill(); }
    c.strokeStyle = '#2a3a1c'; c.lineWidth = 2.5; c.beginPath(); c.moveTo(96, 0); for (i = 0; i <= 16; i++) c.lineTo(96 + Math.sin(i * 1.3 + 1) * 9, i * 32); c.stroke();
    for (i = 0; i < 40; i++) { y = 8 + i * 12.6; sd = i % 2 ? 1 : -1; x = 96 + Math.sin(y / 32 * 1.3 + 1) * 9 + sd * (7 + R() * 5); g = (80 + R() * 70) | 0; var rr = 7 + R() * 5;
      c.fillStyle = 'rgb(' + ((g * 0.5) | 0) + ',' + g + ',' + ((g * 0.45) | 0) + ')'; c.beginPath(); c.moveTo(x, y - rr); c.lineTo(x + rr, y - rr * 0.2); c.lineTo(x + rr * 0.6, y + rr); c.lineTo(x, y + rr * 0.5); c.lineTo(x - rr * 0.6, y + rr); c.lineTo(x - rr, y - rr * 0.2); c.closePath(); c.fill(); }
    return mkTex(cv, true, false);
  }

  // ------------------------------------------------------------------ the painted top-down macro map (tints, moss, contact shading, markings)
  /* Covers ±FH, projected straight down onto every walkable surface and multiplied (×2, mid-grey = neutral) over the
     tiling stone pattern: pale kerbs on every ledge, dark contact shading at the foot of every wall, warm tread-lined
     ramps, marshy reed-bed patches, gate thresholds in each pair's colour, the shrine ring on the island. */
  function paintMacro(q) {
    var W = q >= 2 ? 4096 : 2048, S = W / (FH * 2), cv = canvas(W, W), c = cv.getContext('2d'), R = rng(9917), Rg = rng(424), i, k, a, r;
    c.setTransform(S, 0, 0, S, W / 2, W / 2);
    c.fillStyle = '#808080'; c.fillRect(-FH, -FH, 2 * FH, 2 * FH);
    function blob(bx, by, br, col, al) { var g = c.createRadialGradient(bx, by, 0, bx, by, br); g.addColorStop(0, 'rgba(' + col + ',' + al + ')'); g.addColorStop(1, 'rgba(' + col + ',0)'); c.fillStyle = g; c.fillRect(bx - br, by - br, br * 2, br * 2); }
    function circ(rr, lw, style) { c.strokeStyle = style; c.lineWidth = lw; c.beginPath(); c.arc(0, 0, rr, 0, TAU); c.stroke(); }
    var IR = D.islandR, BR = D.basinR, bR = D.bR, aR = D.aR;
    for (i = 0; i < 520; i++) blob((R() * 2 - 1) * FH, (R() * 2 - 1) * FH, 40 + R() * 120, R() < 0.5 ? '170,172,160' : '70,78,84', 0.10 + R() * 0.16);
    for (i = 0; i < 1000; i++) {      // moss gathers at the foot of each wall and along each lip
      var zone = R(), edge = [aR, bR, BR][(R() * 3) | 0]; a = R() * TAU;
      if (zone < 0.4) r = edge - 4 - R() * R() * 90; else if (zone < 0.62) r = edge + 6 + R() * R() * 70; else if (zone < 0.8) r = IR + Math.sqrt(R()) * (BR - IR); else r = aR + R() * 300;
      blob(Math.cos(a) * r, Math.sin(a) * r, 12 + R() * 40, '74,126,62', 0.16 + R() * 0.26);
    }
    // contact shading at the foot of every wall
    [aR, bR, BR].forEach(function (e) { for (k = 0; k < 9; k++) circ(e - 3 - k * 5.5, 6, 'rgba(4,12,16,' + (0.24 - k * 0.025).toFixed(3) + ')'); });
    for (k = 0; k < 9; k++) circ(IR + 3 + k * 5.5, 6, 'rgba(4,12,16,' + (0.26 - k * 0.027).toFixed(3) + ')');
    for (k = 0; k < 8; k++) { c.strokeStyle = 'rgba(6,14,18,' + (0.16 - k * 0.018).toFixed(3) + ')'; c.lineWidth = 7; var e2 = WALL - 3 - k * 6; c.strokeRect(-e2, -e2, 2 * e2, 2 * e2); }
    // pale carved kerbs on the upper side of every drop
    [[aR, 16, 96], [bR, 13, 72], [BR, 12, 48]].forEach(function (d) {
      circ(d[0] + d[1] / 2, d[1], '#e3e7da'); circ(d[0] + d[1] + 0.5, 1.8, 'rgba(18,28,30,0.9)'); circ(d[0] + 1, 2, 'rgba(255,255,248,0.95)');
      for (i = 0; i < d[2]; i++) { a = (i + 0.5) / d[2] * TAU; c.save(); c.translate(Math.cos(a) * (d[0] + d[1] * 0.52), Math.sin(a) * (d[0] + d[1] * 0.52)); c.rotate(a + PI / 2); c.strokeStyle = 'rgba(40,96,96,0.8)'; glyph(c, 0, 0, d[1] * 0.28, Rg, 1.2); c.restore(); }
    });
    // island top: shrine paving — kerb, a rune ring, a moon disc in the middle
    c.fillStyle = 'rgba(150,160,170,0.55)'; c.beginPath(); c.arc(0, 0, IR, 0, TAU); c.fill();
    circ(IR - 5, 10, '#e3e7da'); circ(IR - 10.5, 1.6, 'rgba(18,28,30,0.9)'); circ(IR - 0.8, 1.8, 'rgba(255,255,248,0.95)');
    circ(30, 2.4, 'rgba(120,225,210,0.9)'); circ(22, 1.2, 'rgba(170,140,255,0.8)');
    for (i = 0; i < 10; i++) { a = i / 10 * TAU; c.save(); c.translate(Math.cos(a) * 26, Math.sin(a) * 26); c.rotate(a + PI / 2); c.strokeStyle = 'rgba(150,235,225,0.9)'; glyph(c, 0, 0, 3.2, Rg, 1); c.restore(); }
    blob(0, 0, 20, '225,240,255', 0.8);
    // reed beds: dark marshy ground with a ragged dotted fringe
    ((MAP && MAP.brush) || []).forEach(function (b) {
      var g = c.createRadialGradient(b.x, b.y, b.r * 0.55, b.x, b.y, b.r + 10); g.addColorStop(0, 'rgba(22,44,26,0.93)'); g.addColorStop(0.82, 'rgba(26,52,30,0.86)'); g.addColorStop(1, 'rgba(30,60,34,0)');
      c.fillStyle = g; c.beginPath(); c.arc(b.x, b.y, b.r + 10, 0, TAU); c.fill();
      for (i = 0; i < 110; i++) { a = R() * TAU; r = b.r - 6 + R() * 16; c.fillStyle = 'rgba(18,40,22,' + (0.5 + R() * 0.4) + ')'; c.beginPath(); c.arc(b.x + Math.cos(a) * r, b.y + Math.sin(a) * r, 2 + R() * 5, 0, TAU); c.fill(); }
      for (i = 0; i < 160; i++) { a = R() * TAU; r = Math.sqrt(R()) * b.r; c.fillStyle = R() < 0.5 ? 'rgba(70,110,60,0.5)' : 'rgba(8,20,12,0.5)'; c.beginPath(); c.arc(b.x + Math.cos(a) * r, b.y + Math.sin(a) * r, 1.5 + R() * 3.5, 0, TAU); c.fill(); }
      c.strokeStyle = 'rgba(150,205,150,0.6)'; c.lineWidth = 1.6; c.setLineDash([7, 6]); c.beginPath(); c.arc(b.x, b.y, b.r, 0, TAU); c.stroke(); c.setLineDash([]);
    });
    // ramps: warm worn stone with tread lines, uphill chevrons, pale kerbs on the upper level along the cut
    function rampPaint(u0, u1, hw, kerb) {      // local frame: +x = outward along the ramp (uphill)
      if (kerb) { c.fillStyle = '#dfe3d4'; c.fillRect(u0 + 14, -hw - 9, u1 - u0 - 6, 9); c.fillRect(u0 + 14, hw, u1 - u0 - 6, 9); c.fillRect(u1, -hw - 9, 8, 2 * hw + 18);
        c.strokeStyle = 'rgba(18,28,28,0.85)'; c.lineWidth = 1.5; c.strokeRect(u0 + 14, -hw - 9, u1 - u0 - 6, 2 * hw + 18); }
      c.fillStyle = 'rgb(176,150,104)'; c.fillRect(u0 - 3, -hw, u1 - u0 + 6, 2 * hw);
      for (var u = u0 + 9; u < u1; u += 14) { c.strokeStyle = 'rgba(40,30,18,0.55)'; c.lineWidth = 1.8; c.beginPath(); c.moveTo(u, -hw); c.lineTo(u, hw); c.stroke(); c.strokeStyle = 'rgba(255,240,210,0.5)'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(u + 2, -hw); c.lineTo(u + 2, hw); c.stroke(); }
      for (u = u0 + 22; u < u1 - 10; u += 42) { c.strokeStyle = 'rgba(60,200,180,0.8)'; c.lineWidth = 2.6; c.beginPath(); c.moveTo(u - 7, -12); c.lineTo(u + 5, 0); c.lineTo(u - 7, 12); c.stroke(); }
      c.fillStyle = 'rgba(30,22,12,0.35)'; c.fillRect(u0 - 3, -hw, u1 - u0 + 6, 5); c.fillRect(u0 - 3, hw - 5, u1 - u0 + 6, 5);
      c.fillStyle = '#e8ead9'; c.fillRect(u1 - 1, -hw, 6, 2 * hw); c.fillRect(u0 - 7, -hw, 6, 2 * hw);
    }
    for (k = 0; k < 2; k++) { c.save(); c.rotate(k * PI); rampPaint(BR - 8, RP.bX1, RP.bW, true); c.restore(); }
    for (k = 0; k < 2; k++) { c.save(); c.rotate(PI / 2 + k * PI); rampPaint(aR - 6, RP.rY1, RP.rW, true); c.restore(); }
    for (k = 0; k < 4; k++) { c.save(); c.rotate(PI / 4 + k * PI / 2); rampPaint(bR - 2, RP.dR1 + 2, RP.dW / Math.SQRT2 + 1, true); c.restore(); }
    // pillar feet
    ((MAP && MAP.obstacles) || []).forEach(function (ob) {
      var g = c.createRadialGradient(ob.x, ob.y, ob.r * 0.8, ob.x, ob.y, ob.r + 46); g.addColorStop(0, 'rgba(4,10,12,0.75)'); g.addColorStop(1, 'rgba(4,10,12,0)'); c.fillStyle = g; c.beginPath(); c.arc(ob.x, ob.y, ob.r + 46, 0, TAU); c.fill();
      c.strokeStyle = 'rgba(220,228,212,0.8)'; c.lineWidth = 3; c.beginPath(); c.arc(ob.x, ob.y, ob.r + 9, 0, TAU); c.stroke();
      for (i = 0; i < 26; i++) { a = R() * TAU; blob(ob.x + Math.cos(a) * (ob.r + 6 + R() * 22), ob.y + Math.sin(a) * (ob.r + 6 + R() * 22), 8 + R() * 14, '70,124,60', 0.5); }
    });
    // rune-gate thresholds + arrival marks, in the pair's colour
    ((MAP && MAP.gates) || []).forEach(function (g2) {
      var pc = Math.min(g2.id, g2.to) === 0 ? '90,235,215' : '185,140,255';
      c.fillStyle = 'rgba(14,22,32,0.85)'; c.beginPath(); c.arc(g2.x, g2.y, g2.r + 9, 0, TAU); c.fill();
      c.strokeStyle = 'rgba(' + pc + ',0.95)'; c.lineWidth = 2.6; c.beginPath(); c.arc(g2.x, g2.y, g2.r + 9, 0, TAU); c.stroke();
      for (i = 0; i < 8; i++) { a = i / 8 * TAU; c.strokeStyle = 'rgba(' + pc + ',0.9)'; glyph(c, g2.x + Math.cos(a) * (g2.r - 9), g2.y + Math.sin(a) * (g2.r - 9), 4.4, Rg, 1.3); }
      var ax = g2.x + (g2.ox || 0), ay = g2.y + (g2.oy || 0);
      c.strokeStyle = 'rgba(' + pc + ',0.8)'; c.lineWidth = 2; c.setLineDash([5, 4]); c.beginPath(); c.arc(ax, ay, 15, 0, TAU); c.stroke(); c.setLineDash([]);
    });
    // bridge landings on the rim and on the island
    ((MAP && MAP.decks) || []).forEach(function (d) {
      [[d.x0, d.y0], [d.x1, d.y1]].forEach(function (e) { if (Math.hypot(e[0], e[1]) < IR + 5) return; var sg = e[0] < 0 ? -1 : 1;
        c.fillStyle = '#e3e7da'; c.fillRect(e[0] - (sg < 0 ? 26 : 0), e[1] - d.w - 8, 26, 2 * d.w + 16); c.strokeStyle = 'rgba(18,28,30,0.9)'; c.lineWidth = 1.6; c.strokeRect(e[0] - (sg < 0 ? 26 : 0), e[1] - d.w - 8, 26, 2 * d.w + 16);
        c.strokeStyle = 'rgba(60,200,180,0.85)'; c.lineWidth = 2.6; c.beginPath(); c.moveTo(e[0] + sg * 20, e[1] - 14); c.lineTo(e[0] + sg * 8, e[1]); c.lineTo(e[0] + sg * 20, e[1] + 14); c.stroke(); });
    });
    // team start circles + pen lines
    var spawnX = (MAP && MAP.spawnX) || 705, penX = (MAP && MAP.penX) || 650;
    [[-1, '74,150,235'], [1, '240,74,60']].forEach(function (d) {
      var tx = d[0] * spawnX;
      blob(tx, 0, 150, d[1], 0.30);
      c.strokeStyle = 'rgba(' + d[1] + ',0.95)'; c.lineWidth = 5; c.beginPath(); c.arc(tx, 0, 46, 0, TAU); c.stroke();
      c.strokeStyle = 'rgba(' + d[1] + ',0.6)'; c.lineWidth = 2; c.beginPath(); c.arc(tx, 0, 34, 0, TAU); c.stroke();
      c.strokeStyle = 'rgba(8,12,16,0.8)'; c.lineWidth = 1.4; c.beginPath(); c.arc(tx, 0, 50, 0, TAU); c.stroke();
      c.strokeStyle = 'rgba(' + d[1] + ',0.9)'; glyph(c, tx, 0, 16, rng(d[0] + 40), 3);
      c.fillStyle = 'rgba(' + d[1] + ',0.55)'; c.fillRect(d[0] * penX - 2.5, -RX, 5, 2 * RX);
      c.fillStyle = 'rgba(8,12,16,0.5)'; c.fillRect(d[0] * penX - 4.5, -RX, 1.5, 2 * RX); c.fillRect(d[0] * penX + 3, -RX, 1.5, 2 * RX);
    });
    for (i = 0; i < 2600; i++) { c.fillStyle = R() < 0.5 ? 'rgba(210,216,200,' + (0.10 + R() * 0.2) + ')' : 'rgba(10,16,14,' + (0.12 + R() * 0.22) + ')'; var ds = 0.8 + R() * 2; c.fillRect((R() * 2 - 1) * FH, (R() * 2 - 1) * FH, ds, ds); }
    return mkTex(cv, false, false);
  }

  // ------------------------------------------------------------------ materials / shader patches
  var U = { hole: { value: null }, time: { value: 0 }, cam: { value: null }, fade: { value: null }, noFade: { value: null }, reedFade: { value: null }, focus: { value: null }, tStone: { value: null }, tRune: { value: null }, tStoneN: { value: null }, tTile: { value: null }, tMacro: { value: null }, nrmK: { value: 1 }, px: { value: 800 }, moon: { value: null }, pen: { value: 1 } };
  var FADE_GLSL = [
    'uniform vec2 uFade; uniform vec3 uCam;',
    'float aDither(){ return fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(0.06711056,0.00583715)))); }',
    'void camFade(vec3 wp){ if(uFade.y>0.0){ float dc=distance(uCam, wp); if(dc<uFade.y && dc<mix(uFade.x,uFade.y,aDither())) discard; } }',
    // a dithered porthole along the line camera → followed character, through anything standing higher than their feet
    // (bridges, the island, ledges above them); ground at the character's own level is never cut
    'uniform vec4 uHole;',
    'void holeCut(vec3 wp){ if(uHole.w>0.5 && wp.y>uHole.y-30.0){ vec3 ab=uHole.xyz-uCam; float l=length(ab); vec3 d=ab/max(l,1.0); float t=dot(wp-uCam,d); if(t>0.0 && t<l-70.0){ float ds=length(wp-uCam-d*t); if(ds<50.0*mix(0.5,1.0,aDither())) discard; } } }'
  ].join('\n');
  var NOISE_GLSL = [
    'float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }',
    'float hash3(vec3 p){ return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453); }',
    'float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x), mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),f.x), f.y); }',
    'float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<4;i++){ s+=a*noise(p); p=p*2.03+vec2(17.3,9.1); a*=0.5; } return s; }'
  ].join('\n');
  /* aFx: a = 1 → triplanar ashlar, rgb = baked additive glow · a = 0.35 → flat colour, rgb = emissive masked by the rune atlas (uv)
          a = 0 → flat colour, no texture */
  function patchStone(mat, fadeUniform, key, hole) {      // hole: cut the porthole (terrain, bridges)
    mat.onBeforeCompile = function (sh) {
      sh.uniforms.tStone = U.tStone; sh.uniforms.tStoneN = U.tStoneN; sh.uniforms.tRune = U.tRune; sh.uniforms.uTime = U.time; sh.uniforms.uFade = fadeUniform; sh.uniforms.uCam = U.cam; sh.uniforms.uHole = U.hole;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aFx;\nvarying vec3 vWP; varying vec3 vWN; varying vec4 vFx; varying vec2 vUv2;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP=(modelMatrix*vec4(transformed,1.0)).xyz; vWN=normalize(mat3(modelMatrix)*objectNormal); vFx=aFx; vUv2=uv;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tStone; uniform sampler2D tStoneN; uniform sampler2D tRune; uniform float uTime;\nvarying vec3 vWP; varying vec3 vWN; varying vec4 vFx; varying vec2 vUv2;\n' + FADE_GLSL)
        .replace('void main() {', 'void main() {\ncamFade(vWP);' + (hole ? '\nholeCut(vWP);' : ''))
        .replace('#include <map_fragment>', [
          'vec3 bw=pow(abs(vWN),vec3(4.0)); bw/=(bw.x+bw.y+bw.z);',
          'const float SC=1.0/190.0;',
          'vec3 tri=texture2D(tStone,vWP.zy*SC).rgb*bw.x+texture2D(tStone,vWP.xz*SC).rgb*bw.y+texture2D(tStone,vWP.xy*SC).rgb*bw.z;',
          'float texAmt=step(0.9,vFx.a);',
          'diffuseColor.rgb*=mix(vec3(1.0),tri*2.1,texAmt);'
        ].join('\n'))
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(0.5,clamp(0.50+tri.g*0.5,0.45,0.95),texAmt);')
        .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor=mix(0.12,0.02,texAmt);')
        .replace('#include <normal_fragment_maps>', [
          '#include <normal_fragment_maps>',
          'if(texAmt>0.5){',
          '  vec2 nA=texture2D(tStoneN,vWP.zy*SC).xy*2.0-1.0; vec2 nB=texture2D(tStoneN,vWP.xz*SC).xy*2.0-1.0; vec2 nC=texture2D(tStoneN,vWP.xy*SC).xy*2.0-1.0;',
          '  vec3 wn=normalize(normalize(vWN)+(vec3(0.0,nA.y,nA.x)*bw.x+vec3(nB.x,0.0,nB.y)*bw.y+vec3(nC.x,nC.y,0.0)*bw.z)*0.8);',
          '  normal=normalize((viewMatrix*vec4(wn,0.0)).xyz);',
          '}'
        ].join('\n'))
        .replace('#include <emissivemap_fragment>', 'float gp=0.72+0.28*sin(uTime*1.4+vWP.x*0.013+vWP.z*0.011+vWP.y*0.02);\ntotalEmissiveRadiance+=vFx.rgb*mix(texture2D(tRune,vUv2).r*gp,0.85+0.15*gp,texAmt);');
    };
    mat.customProgramCacheKey = function () { return 'mh_stone_' + (key || ''); };
    return mat;
  }
  function patchCloth(mat) {
    mat.onBeforeCompile = function (sh) {
      sh.uniforms.uTime = U.time; sh.uniforms.uFade = U.fade; sh.uniforms.uCam = U.cam; sh.uniforms.uHole = U.hole;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aFx; uniform float uTime; varying vec3 vWP;')
        .replace('#include <begin_vertex>', [
          '#include <begin_vertex>',
          'float sw=(sin(uTime*0.9+aFx.y+aFx.x*2.6)+0.45*sin(uTime*1.7+aFx.y*1.7+aFx.x*5.0))*aFx.z*aFx.x*aFx.x;',
          'transformed+=objectNormal*sw; transformed.x+=sw*0.4;',
          'vWP=(modelMatrix*vec4(transformed,1.0)).xyz;'
        ].join('\n'));
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWP;\n' + FADE_GLSL)
        .replace('void main() {', 'void main() {\ncamFade(vWP); if(vWP.y<10.0 && max(abs(vWP.x),abs(vWP.z))<' + (RX - 10).toFixed(1) + ') holeCut(vWP);');
    };
    mat.customProgramCacheKey = function () { return 'mh_cloth'; };
    return mat;
  }
  function patchFloor(mat) {
    mat.onBeforeCompile = function (sh) {
      sh.uniforms.tTile = U.tTile; sh.uniforms.tMacro = U.tMacro; sh.uniforms.uNrmK = U.nrmK; sh.uniforms.uFade = U.noFade; sh.uniforms.uCam = U.cam; sh.uniforms.uHole = U.hole;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP; varying vec3 vWN;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP=(modelMatrix*vec4(transformed,1.0)).xyz; vWN=normalize(mat3(modelMatrix)*objectNormal);');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tTile; uniform sampler2D tMacro; uniform float uNrmK; varying vec3 vWP; varying vec3 vWN;\nfloat tileH(vec2 p, vec3 m){ return dot(texture2D(tTile,p).rgb,m); }\n' + FADE_GLSL)
        .replace('void main() {', 'void main() {\nholeCut(vWP);')
        .replace('#include <map_fragment>', [
          'float slope=1.0-smoothstep(0.96,0.995,vWN.y); float fl=1.0-slope;',
          'float rimM=step(-3.0,vWP.y)*fl, basM=step(vWP.y,' + (D.basinZ + 3).toFixed(1) + ')*fl;',
          'float bM=step(vWP.y,' + (D.bZ + 3).toFixed(1) + ')*fl*(1.0-basM), aM=fl*(1.0-rimM)*(1.0-basM)*(1.0-bM);',
          'vec3 lm=vec3(aM+bM,rimM+slope,basM);',
          'vec2 tp=vWP.xz*(aM/150.0+bM/104.0+(rimM+slope)/96.0+basM/150.0);',
          'float th=tileH(tp,lm);',
          'vec3 tint=aM*vec3(0.36,0.38,0.28)+bM*vec3(0.22,0.34,0.28)+rimM*vec3(0.22,0.31,0.43)+basM*vec3(0.15,0.23,0.19)+slope*vec3(0.80,0.62,0.38);',
          'vec3 fc=tint*(0.42+0.78*th);',
          'float joint=(1.0-smoothstep(0.17,0.27,th))*(aM+bM);',
          'fc=mix(fc,vec3(0.035,0.10,0.03)*(0.6+0.8*texture2D(tTile,vWP.xz/37.0).b),joint*0.92);',
          'fc*=mix(1.0,0.74,clamp(-vWP.y/300.0,0.0,1.0));',                       // the hollow darkens with depth
          'vec2 fuv=vec2(vWP.x,-vWP.z)/' + (FH * 2).toFixed(1) + '+0.5;',
          'vec3 mac=texture2D(tMacro,fuv).rgb*2.0;',
          'float fine=texture2D(tTile,vWP.xz/23.0).g;',
          'diffuseColor.rgb=fc*mac*(0.82+0.36*fine);'
        ].join('\n'))
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=clamp(mix(0.86,0.42,basM)+(fine-0.5)*0.2,0.3,0.97);')
        .replace('#include <normal_fragment_maps>', [
          '#include <normal_fragment_maps>',
          'float ee=0.0045; float hx=tileH(tp+vec2(ee,0.0),lm)-th, hz=tileH(tp+vec2(0.0,ee),lm)-th;',
          'vec3 wn=normalize(normalize(vWN)+vec3(-hx,0.0,-hz)*2.6*uNrmK);',
          'normal=normalize((viewMatrix*vec4(wn,0.0)).xyz);'
        ].join('\n'));
    };
    mat.customProgramCacheKey = function () { return 'mh_floor2'; };
    return mat;
  }

  // ------------------------------------------------------------------ sky: moonlit teal night, stars, thin cloud, misty tree line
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
        '  vec3 d=normalize(vDir); float h=d.y; float hh=max(h,0.0); vec3 md=normalize(uMoon);',
        '  float gm=pow(clamp(dot(d,md)*0.5+0.5,0.0,1.0),3.0);',
        '  vec3 zen=vec3(0.012,0.028,0.065), mid=vec3(0.030,0.085,0.135), hor=vec3(0.10,0.24,0.27);',
        '  vec3 col=mix(hor,mid,smoothstep(0.0,0.30,hh)); col=mix(col,zen,smoothstep(0.22,0.85,hh));',
        '  col+=vec3(0.10,0.20,0.26)*gm*smoothstep(0.9,0.0,hh);',
        '  vec3 sp=d*150.0; vec3 ip=floor(sp); vec3 fp=fract(sp)-0.5; float r=hash3(ip);',
        '  vec3 so=(vec3(hash3(ip+1.7),hash3(ip+2.9),hash3(ip+4.3))-0.5)*0.6;',
        '  float st=step(0.86,r)*smoothstep(0.20,0.02,length(fp-so));',
        '  st*=0.55+0.45*sin(uTime*(1.0+r*29.0)+r*91.0); st*=0.5+2.4*fract(r*13.7);',
        '  col+=mix(vec3(0.75,0.95,1.0),vec3(1.0,0.95,0.85),fract(r*5.3))*st*smoothstep(0.03,0.28,h);',
        '  vec3 rx=normalize(cross(vec3(0.0,1.0,0.0),md)); vec3 ry=cross(md,rx);',
        '  vec2 q=vec2(dot(d,rx),dot(d,ry))/0.115; float r2=dot(q,q); float front=step(0.0,dot(d,md));',
        '  col+=vec3(0.55,0.80,0.95)*exp(-sqrt(r2)*0.85)*0.55*front;',
        '  if(r2<1.0 && front>0.5){',
        '    float m=fbm(q*2.4+3.0); float mare=smoothstep(0.45,0.65,fbm(q*1.3+20.0))*0.22;',
        '    vec3 mc=mix(vec3(0.80,0.92,1.0),vec3(1.0,1.0,0.95),m)*(0.95+0.3*m-mare)*1.5; mc*=mix(0.78,1.0,sqrt(1.0-r2));',
        '    col=mix(col,mc,smoothstep(1.0,0.95,r2));',
        '  }',
        '  vec2 cp=d.xz/(hh+0.18); float cl=fbm(cp*1.1+vec2(uTime*0.004,uTime*0.002)); float cl2=fbm(cp*2.9-vec2(uTime*0.007,0.0));',
        '  float cm=smoothstep(0.46,0.74,cl*0.7+cl2*0.3)*smoothstep(0.02,0.10,h)*smoothstep(0.85,0.25,h);',
        '  vec3 cc=mix(vec3(0.035,0.075,0.11),vec3(0.42,0.62,0.72),gm*0.9+0.08);',
        '  col=mix(col,cc,cm*0.7);',
        '  vec2 dxz=normalize(d.xz+vec2(1e-5)); float az=atan(dxz.y,dxz.x);',
        '  float t1=0.035+0.060*noise(vec2(az*9.0,1.0))+0.030*noise(vec2(az*31.0,4.0))+0.012*noise(vec2(az*90.0,7.0));',
        '  float t2=0.020+0.040*noise(vec2(az*14.0,11.0))+0.022*noise(vec2(az*47.0,2.0));',
        '  col=mix(col,vec3(0.035,0.085,0.095),smoothstep(t1+0.004,t1-0.004,h));',
        '  col=mix(col,vec3(0.014,0.040,0.045),smoothstep(t2+0.003,t2-0.003,h));',
        '  col=mix(col,vec3(0.10,0.21,0.23),smoothstep(0.07,-0.01,h)*0.65);',
        '  gl_FragColor=vec4(col,1.0);',
        '}'
      ].join('\n'),
      side: T3.BackSide, depthWrite: false, fog: false
    });
    var mesh = new T3.Mesh(new T3.SphereGeometry(6000, 32, 16), mat);
    mesh.frustumCulled = false; mesh.renderOrder = -10;
    S.scene.add(mesh); S.sky = mesh;
  }

  // ------------------------------------------------------------------ colours
  var COL = {};
  function initColors() {
    COL.wall = lin(0x77827a); COL.wallDark = lin(0x4a554f); COL.trim = lin(0xc4ccbc); COL.moss = lin(0x3f6a3a);
    COL.rimFace = lin(0x66736f); COL.aFace = lin(0x55655c); COL.basFace = lin(0x36484a); COL.rock = lin(0x6f7c70); COL.wood = lin(0x8a8f7c); COL.pillar = lin(0x8d968a); COL.pillarL = lin(0xb9c1b0);
    COL.dark = lin(0x0c1214); COL.bark = lin(0x2c2a22); COL.leaf = lin(0x4a7a3c); COL.bronze = lin(0x6f7a5a);
    COL.azure = lin(0x4a9cf0); COL.crimson = lin(0xf05a48);
  }

  // ------------------------------------------------------------------ terrain: island · basin · ring B · ring A · rim
  function P3(ry, r, y) { return [ry.c * r, y, ry.s * r]; }
  function buildTerrain(S) {
    var F = new Batch(), B = S.bTer, W = [1, 1, 1], n = RAYS.length, i, k, DEPTH = -D.basinZ;
    var trim = c3(COL.trim);
    /* a sheer face between profile points ka and ka+1 of rays a and b: courses about 34 tall in alternating shades (strata
       you can count from above), darker and wetter with depth, a dark foot and a pale trim course under the lip. */
    function cliff(a, b, ka, mode, col, wet) {
      var lo = mode === 2 ? 1 : 0, a0 = a.p[ka + lo], a1 = a.p[ka + 1 - lo], b0 = b.p[ka + lo], b1 = b.p[ka + 1 - lo], ha = a1[1] - a0[1], hb = b1[1] - b0[1];
      if (ha < 0.01 && hb < 0.01) return;
      var nb = Math.max(1, Math.round(Math.max(ha, hb) / 34)), j;
      function sh(y, yFoot, band, top) {
        var dk = 1 - 0.5 * clamp(-y / DEPTH, 0, 1), ft = 0.55 + 0.45 * clamp((y - yFoot) / 26, 0, 1), st = band % 2 ? 0.80 : 1.0;
        var c = top ? trim : col, m = dk * ft * (top ? 1 : st); return [c[0] * m, c[1] * m, c[2] * m];
      }
      for (j = 0; j < nb; j++) {
        var f0 = j / nb, f1 = (j + 1) / nb, top = j === nb - 1 && Math.max(ha, hb) > 20;
        var ya0 = a0[1] + ha * f0, ya1 = a0[1] + ha * f1, yb0 = b0[1] + hb * f0, yb1 = b0[1] + hb * f1;
        if (top) { ya1 = a1[1]; yb1 = b1[1]; ya0 = a1[1] - Math.min(10, ha * 0.4); yb0 = b1[1] - Math.min(10, hb * 0.4); }
        else if (j === nb - 2 && Math.max(ha, hb) > 20) { ya1 = a1[1] - Math.min(10, ha * 0.4); yb1 = b1[1] - Math.min(10, hb * 0.4); }
        B.q4(P3(a, a0[0], ya0), P3(b, b0[0], yb0), P3(b, b0[0], yb1), P3(a, a0[0], ya1), mode,
          sh(ya0, a0[1], j, top), sh(yb0, b0[1], j, top), sh(yb1, b0[1], j, top), sh(ya1, a0[1], j, top), wet ? [0.0, 0.010 * wet, 0.014 * wet, 1] : FX_STONE);
      }
    }
    function lip(a, b, r, y, dir) {       // a small overhanging pale course on the edge of a drop (dir −1: drop is toward the centre)
      var ro = r + dir * 3.5, tl = c3(COL.trim, 1.1), td = c3(COL.trim, 0.5), md = dir < 0 ? 1 : 2;
      B.q4(P3(a, ro, y - 10), P3(b, ro, y - 10), P3(b, ro, y), P3(a, ro, y), md, tl, tl, tl, tl);
      B.q4(P3(a, ro, y), P3(b, ro, y), P3(b, r - dir * 0.5, y), P3(a, r - dir * 0.5, y), 0, tl, tl, tl, tl);
      B.q4(P3(a, r, y - 13), P3(b, r, y - 13), P3(b, ro, y - 10), P3(a, ro, y - 10), md, td, td, td, td);
    }
    var cR = c3(COL.rimFace), cA = c3(COL.aFace), cB = c3(COL.basFace), cI = c3(COL.rock);
    for (i = 0; i < n; i++) {
      var a = RAYS[i], b = RAYS[(i + 1) % n];
      for (k = 0; k < TOPS.length; k++) { var j = TOPS[k]; F.q4(P3(a, a.p[j][0], a.p[j][1]), P3(b, b.p[j][0], b.p[j][1]), P3(b, b.p[j + 1][0], b.p[j + 1][1]), P3(a, a.p[j + 1][0], a.p[j + 1][1]), 0, W, W, W, W); }
      F.q4(P3(a, 0, D.basinZ), P3(b, 0, D.basinZ), P3(b, D.islandR, D.basinZ), P3(a, D.islandR, D.basinZ), 0, W, W, W, W);      // bed under the island (seen through the porthole)
      var jt = 0.86 + 0.28 * Math.abs(Math.sin(a.th * 7.3) * Math.cos(a.th * 3.1)), cI2 = [cI[0] * jt, cI[1] * jt * 1.04, cI[2] * jt];
      cliff(a, b, 1, 2, cI2, 0.6); cliff(a, b, 4, 1, cB, 1); cliff(a, b, 7, 1, cA, 0.4); cliff(a, b, 10, 1, cR, 0);
      lip(a, b, D.islandR, 0, 1);
      if (a.p[4][0] <= D.basinR + 1e-6 && b.p[4][0] <= D.basinR + 1e-6) lip(a, b, D.basinR, D.bZ, -1);
      if (a.p[7][0] <= D.bR + 1e-6 && b.p[7][0] <= D.bR + 1e-6) lip(a, b, D.bR, D.aZ, -1);
      if (a.p[10][0] <= D.aR + 1e-6 && b.p[10][0] <= D.aR + 1e-6) lip(a, b, D.aR, 0, -1);
    }
    // island shrine: a ring of knee-high carved stones and a low moon-lantern (nothing tall — the top is a fighting platform)
    for (i = 0; i < 8; i++) { var an = i / 8 * TAU + PI / 8; B.add(box(9, 7, 5), M(Math.cos(an) * 30, 3.5, Math.sin(an) * 30, -an + PI / 2), COL.pillarL, { ao: [0, 7, 0.6] }); B.add(plane(6, 5), M(Math.cos(an) * 32.7, 3.6, Math.sin(an) * 32.7, -an + PI / 2), 0x000000, glow(i % 2 ? TEAL : VIOLET, 1.4, i)); }
    B.add(cyl(5, 7, 6, 8), M(0, 3, 0), COL.pillarL); B.add(sph(4.5, 8, 6), M(0, 9.5, 0), 0x000000, glow(MOONG, 2.2));
    var fm = patchFloor(new T3.MeshStandardMaterial({ roughness: 0.85, metalness: 0.02 }));
    var floor = new T3.Mesh(F.build(), fm); floor.receiveShadow = true; S.scene.add(floor); S.floor = floor; S.mat.floor = fm; S.tris.floor = F.tris();
  }

  // ------------------------------------------------------------------ bridges (MAP.decks): stone-flag deck on two slender arch ribs
  function buildDecks(S) {
    var Bc = S.bCloth, R = rng(4242);
    S.deckMeshes = [];
    DECKS.forEach(function (k) {
      var B = new Batch(), dx = k.x1 - k.x0, dz = k.z1 - k.z0, len = Math.hypot(dx, dz), m0 = M((k.x0 + k.x1) / 2, k.top, (k.z0 + k.z1) / 2, -Math.atan2(dz, dx)), w = k.w, i, sg;
      var np = Math.round(len / 21), pl = len / np;
      B.add(box(len, 5, 2 * w - 4), mul(m0, M(0, -4.5, 0)), COL.wallDark, { fx: FX_STONE });
      for (i = 0; i < np; i++) B.add(box(pl - 1.1, 2, 2 * w), mul(m0, M(-len / 2 + (i + 0.5) * pl, -1, 0)), COL.wood, { jit: 0.16, R: R });      // flagstone planks, top exactly at deck.z
      for (sg = -1; sg <= 1; sg += 2) {
        B.add(box(len, 3, 3.5), mul(m0, M(0, 1.5, sg * (w - 1.75))), COL.trim, {});                                                              // low kerb (you can step or jump off anywhere)
        var NS = 16, sag = 78, prev = null;
        for (i = 0; i <= NS; i++) {                                                                                                               // arch rib under each edge, springing from the cliffs
          var t = i / NS, x = -len / 2 + t * len, y = -12 - sag * (2 * t - 1) * (2 * t - 1);
          if (prev) { var sl = Math.hypot(x - prev[0], y - prev[1]); B.add(box(sl + 1.5, 8, 6), mul(m0, M((x + prev[0]) / 2, (y + prev[1]) / 2, sg * (w - 9), 0, 0, Math.atan2(y - prev[1], x - prev[0]))), COL.pillar, { ao: [k.top - 95, k.top - 20, 0.55] }); }
          if (i > 0 && i < NS && -7 - y > 6) B.add(box(3.4, -7 - y, 3.4), mul(m0, M(x, (y - 7) / 2, sg * (w - 9))), COL.pillarL, {});                 // slender spandrel struts
          prev = [x, y];
        }
        var npst = Math.round(len / 62);
        for (i = 0; i <= npst; i++) {                                                                                                             // rope rail on thin posts
          var px = -len / 2 + 4 + i * (len - 8) / npst; B.add(box(2.6, 17, 2.6), mul(m0, M(px, 8.5, sg * (w - 1.75))), COL.bark, { fx: FX_FLAT });
          B.add(sph(2.6, 6, 4), mul(m0, M(px, 18.5, sg * (w - 1.75))), 0x000000, glow(i % 2 ? TEAL : AMBER, 1.6));
          if (i < npst) for (var h = 0; h < 4; h++) { var u0 = h / 4, u1 = (h + 1) / 4, sp2 = (len - 8) / npst, ya = 15 - 5 * (1 - (2 * u0 - 1) * (2 * u0 - 1)), yb = 15 - 5 * (1 - (2 * u1 - 1) * (2 * u1 - 1));
            B.add(box(sp2 / 4 + 0.6, 1.1, 1.1), mul(m0, M(px + (u0 + u1) / 2 * sp2, (ya + yb) / 2, sg * (w - 1.75), 0, 0, Math.atan2(yb - ya, sp2 / 4))), COL.bark, { fx: FX_FLAT }); }
        }
        for (i = 0; i < 9; i++) {                                                                                                                 // roots and vines trailing into the void
          var vx = -len / 2 + 20 + R() * (len - 40), vl = 40 + R() * 90, vg = new T3.PlaneGeometry(22, vl, 1, 4); vg.translate(0, -vl / 2, 0);
          Bc.add(vg, mul(m0, M(vx, -6, sg * (w - 2), sg > 0 ? 0 : PI)), new T3.Color(0.28 + R() * 0.2, 0.44 + R() * 0.2, 0.32), { uv: [i % 2 ? 0.5 : 0, 0, i % 2 ? 1 : 0.5, vl / 130], sway: { len: vl, phase: R() * 6, amp: 4 } }); vg.dispose();
        }
      }
      for (i = 1; i <= 15; i += 2) { var tt = i / 16, xx = -len / 2 + tt * len, yy = -12 - 78 * (2 * tt - 1) * (2 * tt - 1); B.add(box(4, 4, 2 * w - 18), mul(m0, M(xx, yy, 0)), COL.pillar, {}); }      // cross ties
      [0.25, 0.5, 0.75].forEach(function (t2) { var hx = -len / 2 + t2 * len, hy = -12 - 78 * (2 * t2 - 1) * (2 * t2 - 1);                        // lanterns hanging in the void
        B.add(box(0.9, 30, 0.9), mul(m0, M(hx, hy - 17, 0)), COL.bark, { fx: FX_FLAT }); B.add(sph(5, 8, 6), mul(m0, M(hx, hy - 35, 0)), 0x000000, glow(AMBER, 2.3)); });
      var mat = patchStone(new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.02 }), U.noFade, 'deck', 2);
      var mesh = new T3.Mesh(B.build(), mat); mesh.castShadow = true; mesh.receiveShadow = true; S.scene.add(mesh); S.deckMeshes.push(mesh);
      S.tris.decks = (S.tris.decks || 0) + B.tris();
    });
  }

  // ------------------------------------------------------------------ water, lily pads, waterfalls, mist
  function buildWater(S) {
    var BR = D.basinR, IR = D.islandR, y = D.basinZ + WATER, g = new T3.CircleGeometry(BR - 0.3, 72); g.rotateX(-PI / 2); g.translate(0, y, 0);
    var Bw = new Batch(), Wc = [1, 1, 1], xe = BR + (RP.bX1 - BR) * WATER / (D.bZ - D.basinZ), k;
    Bw.add(g, null, 0xffffff, {}); g.dispose();
    for (k = -1; k <= 1; k += 2) Bw.quad([[k * (BR - 12), y, -RP.bW + 0.3], [k * xe, y, -RP.bW + 0.3], [k * xe, y, RP.bW - 0.3], [k * (BR - 12), y, RP.bW - 0.3]], [0, 1, 0], [Wc, Wc, Wc, Wc]);
    var mat = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uCam: U.cam, uMoon: U.moon, uR: { value: BR }, uI: { value: IR } },
      vertexShader: 'varying vec3 vWP; void main(){ vWP=(modelMatrix*vec4(position,1.0)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vWP,1.0); }',
      fragmentShader: ['precision highp float; uniform float uTime; uniform vec3 uCam; uniform vec3 uMoon; uniform float uR; uniform float uI; varying vec3 vWP;', NOISE_GLSL,
        'void main(){',
        '  vec2 p=vWP.xz; float t=uTime;',
        '  float n1=fbm(p*0.035+vec2(t*0.07,t*0.05)), n2=fbm(p*0.09-vec2(t*0.11,-t*0.06));',
        '  float e=0.6; float n1x=fbm((p+vec2(e,0.0))*0.035+vec2(t*0.07,t*0.05)), n1z=fbm((p+vec2(0.0,e))*0.035+vec2(t*0.07,t*0.05));',
        '  float rr=length(p); float rip=sin(rr*0.22-t*1.6)*0.5+0.5;',
        '  vec3 n=normalize(vec3((n1-n1x)*5.0+(n2-0.5)*0.10,1.0,(n1-n1z)*5.0+(n2-0.5)*0.10));',
        '  vec3 v=normalize(uCam-vWP); float fr=pow(1.0-max(dot(n,v),0.0),3.0);',
        '  vec3 rf=reflect(-v,n); float sky=smoothstep(-0.1,0.9,rf.y);',
        '  vec3 refl=mix(vec3(0.16,0.34,0.38),vec3(0.03,0.08,0.15),sky);',
        '  float mg=pow(max(dot(rf,normalize(uMoon)),0.0),90.0)*2.2+pow(max(dot(rf,normalize(uMoon)),0.0),9.0)*0.22;',
        '  vec3 deep=vec3(0.012,0.055,0.060);',
        '  vec3 col=mix(deep,refl,0.25+0.75*fr)+vec3(0.75,0.92,1.0)*mg;',
        '  float shore=max(smoothstep(uR-16.0,uR-1.0,rr),smoothstep(uI+16.0,uI+1.0,rr))*(0.45+0.55*rip);',
        '  col+=vec3(0.16,0.30,0.30)*shore*0.6+vec3(0.05,0.12,0.12)*smoothstep(0.55,0.75,n2);',
        '  float a=0.50+0.35*fr+0.18*shore;',
        '  gl_FragColor=vec4(col,a);',
        '}'].join('\n'),
      transparent: true, depthWrite: false, fog: false
    });
    var w = new T3.Mesh(Bw.build(), mat); w.renderOrder = 1; S.scene.add(w); S.water = w; S.tris.water = Bw.tris();
    // lily pads (instanced notched discs) + a few pale blossoms
    var R = rng(3131), pg = new T3.CircleGeometry(1, 9, 0.35, TAU - 0.7); pg.rotateX(-PI / 2);
    var N = 130, pads = new T3.InstancedMesh(pg, new T3.MeshLambertMaterial({ color: 0xffffff }), N), d = new T3.Object3D(), col = new T3.Color(), i, flo = [];
    var brush = (MAP && MAP.brush) || [], gts = (MAP && MAP.gates) || [];
    for (i = 0; i < N; i++) {
      var a, r, x, z, ok, tries = 0;
      do { a = R() * TAU; r = IR + 8 + Math.sqrt(R()) * (BR - IR - 20); if (i % 3 === 0) r = BR - 12 - R() * 40; x = Math.cos(a) * r; z = Math.sin(a) * r; ok = true;
        brush.forEach(function (b) { if (Math.hypot(x - b.x, z - b.y) < b.r - 4) ok = false; }); gts.forEach(function (b) { if (Math.hypot(x - b.x, z - b.y) < b.r + 16) ok = false; }); } while (!ok && ++tries < 20);
      var sc = 4.5 + R() * 6.5; d.position.set(x, y + 0.5 + R() * 0.3, z); d.rotation.set(0, R() * TAU, 0); d.scale.set(sc, 1, sc * (0.85 + R() * 0.3)); d.updateMatrix(); pads.setMatrixAt(i, d.matrix);
      col.setRGB(0.045 + R() * 0.03, 0.15 + R() * 0.10, 0.06 + R() * 0.03); pads.setColorAt(i, col);
      if (i % 5 === 0) flo.push([x, y + 1.4, z, sc * 0.32]);
    }
    S.scene.add(pads); S.tris.lily = N * 9;
    var fg = new T3.ConeGeometry(1, 1.1, 6, 1, true); fg.rotateX(PI); fg.translate(0, 0.55, 0);
    var fl = new T3.InstancedMesh(fg, new T3.MeshBasicMaterial({ color: lin(0xe6f2ff), side: T3.DoubleSide }), flo.length);
    flo.forEach(function (f, j) { d.position.set(f[0], f[1], f[2]); d.rotation.set(0, j, 0); d.scale.setScalar(f[3]); d.updateMatrix(); fl.setMatrixAt(j, d.matrix); });
    S.scene.add(fl); S.tris.lily += flo.length * 6;
    // waterfalls spilling ring to ring (and off the island), one mesh
    var Bt = new Batch(), Rt = rng(99), c0 = [1, 1, 1], DG = PI / 180;
    function fall(rad, deg, yT, yB, wid) {
      var an = deg * DG, hw = wid / 2 / rad, ph = Math.floor(Rt() * 10), p0 = [Math.cos(an - hw) * rad, 0, Math.sin(an - hw) * rad], p1 = [Math.cos(an + hw) * rad, 0, Math.sin(an + hw) * rad], v = (yT - yB) / 100;
      Bt.quad([[p0[0], yB, p0[2]], [p1[0], yB, p1[2]], [p1[0], yT, p1[2]], [p0[0], yT, p0[2]]], [-Math.cos(an), 0, -Math.sin(an)], [c0, c0, c0, c0], [[v, 0, 0, 0], [v, 0, 0, 0], [v, 0, 0, 0], [v, 0, 0, 0]], [[0, ph], [1, ph], [1, ph + 1], [0, ph + 1]]);
    }
    [28, 152, 208, 332, 62, 118, 242, 298].forEach(function (dg) { fall(D.aR - 5.5, dg, -2, D.aZ, 20 + Rt() * 16); });
    [20, 70, 110, 160, 200, 250, 290, 340].forEach(function (dg) { fall(D.bR - 5.5, dg, D.aZ - 2, D.bZ, 18 + Rt() * 16); });
    [35, 63, 117, 145, 215, 243, 297, 325].forEach(function (dg) { fall(BR - 5, dg, D.bZ - 2, y, 16 + Rt() * 14); });
    [45, 135, 225, 315].forEach(function (dg) { fall(IR + 5.5, dg, -2, y, 14 + Rt() * 8); });
    var tm = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uCam: U.cam, uHole: U.hole, uFade: U.noFade },
      vertexShader: 'attribute vec4 aFx; varying vec2 vU; varying float vL; varying vec3 vWP; void main(){ vU=uv; vL=aFx.x; vWP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
      fragmentShader: ['precision highp float; uniform float uTime; varying vec2 vU; varying float vL; varying vec3 vWP;', NOISE_GLSL, FADE_GLSL,
        'void main(){ holeCut(vWP); float v=fract(vU.y); float seed=floor(vU.y+0.001); float vy=v*vL;',
        '  float n=noise(vec2(vU.x*6.0+seed,vy*4.0+uTime*2.6+seed)); float n2=noise(vec2(vU.x*17.0,vy*11.0+uTime*4.6));',
        '  float w=smoothstep(0.5,0.10,abs(vU.x-0.5+(n-0.5)*0.22));',
        '  float foam=smoothstep(0.10,0.0,v)*0.8;',
        '  float a=w*(0.30+0.70*smoothstep(0.30,0.8,n*0.6+n2*0.5)+foam)*smoothstep(1.0,0.96,v);',
        '  gl_FragColor=vec4(vec3(0.50,0.82,0.90)*a*0.62,1.0); }'].join('\n'),
      blending: T3.AdditiveBlending, transparent: true, depthWrite: false, fog: false, side: T3.DoubleSide
    });
    var tr = new T3.Mesh(Bt.build(), tm); tr.renderOrder = 2; S.scene.add(tr); S.tris.water += Bt.tris();
    // mist pooling in the basin and thin over ring B, plus the marsh beyond the wall
    var Bm = new Batch();
    [[y + 12, 0.7, BR - 2], [y + 30, 0.55, BR - 2], [D.bZ + 16, 0.32, D.bR - 3]].forEach(function (L2) { var mg = new T3.CircleGeometry(L2[2], 48); mg.rotateX(-PI / 2); mg.translate(0, L2[0], 0); Bm.add(mg, null, 0xffffff, { fx: [L2[1], 0, L2[2], 0] }); mg.dispose(); });
    ring(Bm, WALL + 4, 26, 1700, 26, Wc, Wc, { fx: [1.0, 1, 0, 0] });
    var mm = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uCam: U.cam },
      vertexShader: 'attribute vec4 aFx; varying vec3 vWP; varying vec3 vK; void main(){ vK=aFx.xyz; vWP=(modelMatrix*vec4(position,1.0)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vWP,1.0); }',
      fragmentShader: ['precision highp float; uniform float uTime; uniform vec3 uCam; varying vec3 vWP; varying vec3 vK;', NOISE_GLSL,
        'void main(){ vec2 p=vWP.xz*0.0065+vWP.y*0.03; float n=fbm(p+vec2(uTime*0.022,uTime*0.013)); float n2=fbm(p*2.3-vec2(uTime*0.03,0.0));',
        '  float d=length(vWP.xz); float edge=mix(smoothstep(vK.z,vK.z-45.0,d)*smoothstep(95.0,125.0,d),smoothstep(840.0,930.0,max(abs(vWP.x),abs(vWP.z)))*smoothstep(1700.0,1250.0,max(abs(vWP.x),abs(vWP.z))),vK.y);',
        '  float a=smoothstep(0.30,0.72,n*0.65+n2*0.35)*edge*vK.x*0.30*smoothstep(40.0,200.0,distance(uCam,vWP));',
        '  gl_FragColor=vec4(vec3(0.50,0.72,0.74),a); }'].join('\n'),
      transparent: true, depthWrite: false, fog: false, side: T3.DoubleSide
    });
    var mist = new T3.Mesh(Bm.build(), mm); mist.renderOrder = 3; mist.frustumCulled = false; S.scene.add(mist); S.tris.water += Bm.tris();
  }

  // ------------------------------------------------------------------ reed beds (instanced cattail clumps)
  function buildReeds(S) {
    var B = new Batch(), R = rng(7717), i, k, brush = (MAP && MAP.brush) || [];
    var cb = [0.035, 0.10, 0.045], cm = [0.11, 0.25, 0.09], ct = [0.30, 0.44, 0.16], hd = lin(0x5a3a1c);
    for (k = 0; k < 5; k++) {      // blades: tapered, leaning outward
      var a = k / 5 * TAU + R() * 0.6, ca = Math.cos(a), sa = Math.sin(a), H = 56 + R() * 24, lean = 5 + R() * 11, w0 = 2.2, w1 = 1.6;
      var tx = -sa, tz = ca, b0 = [ca * 1.5, 0, sa * 1.5], b1 = [ca * (1.5 + lean * 0.3), H * 0.5, sa * (1.5 + lean * 0.3)], b2 = [ca * (1.5 + lean), H, sa * (1.5 + lean)];
      B.quad([[b0[0] - tx * w0, 0, b0[2] - tz * w0], [b0[0] + tx * w0, 0, b0[2] + tz * w0], [b1[0] + tx * w1, b1[1], b1[2] + tz * w1], [b1[0] - tx * w1, b1[1], b1[2] - tz * w1]], [ca, 0.3, sa], [cb, cb, cm, cm], [[0, 0, 0, 0], [0, 0, 0, 0], [0.5, 0, 0, 0], [0.5, 0, 0, 0]]);
      B.tri([b1[0] - tx * w1, b1[1], b1[2] - tz * w1], [b1[0] + tx * w1, b1[1], b1[2] + tz * w1], b2, 2, cm, cm, ct, FX_FLAT);
    }
    var SH = 60 + R() * 6;         // one cattail stalk with a brown head
    B.add(cyl(0.45, 0.6, SH, 3, true), M(1.5, SH / 2, 0.5), new T3.Color(cm[0], cm[1], cm[2]), {});
    B.add(cyl(1.25, 1.25, 10, 4, true), M(1.5, SH + 3, 0.5), hd, {}); B.add(cyl(0.1, 1.25, 5, 4, true), M(1.5, SH + 10.5, 0.5), hd, {});
    for (i = 0; i < B.f.length / 4; i++) { B.f[i * 4] = clamp(B.p[i * 3 + 1] / 76, 0, 1); B.f[i * 4 + 1] = B.f[i * 4 + 2] = B.f[i * 4 + 3] = 0; }
    var geo = B.build(), triPer = B.tris();
    var pts = [];
    brush.forEach(function (b, bi) {
      var n = Math.round(PI * b.r * b.r / 78);
      for (i = 0; i < n; i++) { var an = R() * TAU, rr = Math.sqrt(R()) * (b.r - 3); pts.push([b.x + Math.cos(an) * rr, b.y + Math.sin(an) * rr, 1 - sstep(b.r - 22, b.r, rr) * 0.3]); }
    });
    for (i = pts.length - 1; i > 0; i--) { var j = (R() * (i + 1)) | 0, t = pts[i]; pts[i] = pts[j]; pts[j] = t; }      // shuffled → lower quality = thinner but even
    var mat = new T3.MeshLambertMaterial({ vertexColors: true, side: T3.DoubleSide });
    mat.onBeforeCompile = function (sh) {
      sh.uniforms.uTime = U.time; sh.uniforms.uFocus = U.focus; sh.uniforms.uFade = U.reedFade; sh.uniforms.uCam = U.cam; sh.uniforms.uHole = U.hole;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aFx; uniform float uTime; uniform vec3 uFocus; uniform vec3 uCam; varying vec3 vWP;')
        .replace('#include <begin_vertex>', [
          '#include <begin_vertex>',
          'vec3 ip=(modelMatrix*instanceMatrix*vec4(0.0,0.0,0.0,1.0)).xyz; float hf=aFx.x;',
          'float ph=fract(sin(dot(ip.xz,vec2(12.9898,78.233)))*43758.5453)*6.2831;',
          // part the reeds round the followed character and along the camera's line to it, so the player never loses them
          'vec2 ab=uCam.xz-uFocus.xz; float al=max(length(ab),1.0); float u=clamp(dot(ip.xz-uFocus.xz,ab)/(al*al),0.0,min(1.0,240.0/al));',
          'float ds=distance(ip.xz,uFocus.xz+ab*u); float part=(1.0-smoothstep(24.0,64.0,ds))*step(abs(ip.y-uFocus.y+56.0),70.0);',
          'transformed*=1.0-0.72*part;',
          'transformed.x+=sin(uTime*1.25+ph+ip.x*0.021)*3.4*hf*hf; transformed.z+=cos(uTime*1.05+ph*1.7+ip.z*0.017)*2.6*hf*hf;',
          'vWP=(modelMatrix*instanceMatrix*vec4(transformed,1.0)).xyz;'
        ].join('\n'));
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWP;\n' + FADE_GLSL)
        .replace('void main() {', 'void main() {\ncamFade(vWP);');
    };
    mat.customProgramCacheKey = function () { return 'mh_reed'; };
    var im = new T3.InstancedMesh(geo, mat, Math.max(1, pts.length)), d = new T3.Object3D(), col = new T3.Color();
    for (i = 0; i < pts.length; i++) {
      var p = pts[i], s = (0.85 + R() * 0.4) * p[2];
      d.position.set(p[0], MAP ? MAP.height(p[0], p[1]) : 0, p[1]); d.rotation.set(0, R() * TAU, 0); d.scale.set(0.9 + R() * 0.35, s, 0.9 + R() * 0.35); d.updateMatrix(); im.setMatrixAt(i, d.matrix);
      var v = 0.75 + R() * 0.55; col.setRGB(v * (0.9 + R() * 0.3), v, v * (0.8 + R() * 0.3)); im.setColorAt(i, col);
    }
    im.frustumCulled = false; S.scene.add(im); S.reeds = im; S.reedN = pts.length; S.reedTri = triPer;
  }

  // ------------------------------------------------------------------ pillars (one geometry, origin at the base; collider radius = ob.r)
  function buildPillarGeo(r, h) {
    var B = new Batch(), k, i, a, rs = r - 7, top = h - 30;
    B.add(cyl(r - 1.5, r - 0.2, 12, 12), M(0, 6, 0), COL.pillar, { ao: [0, 12, 0.55] });
    B.add(cyl(rs + 2, r - 3, 7, 12), M(0, 15.5, 0), COL.pillarL);
    B.add(cyl(rs - 3, rs, top - 19, 12), M(0, 19 + (top - 19) / 2, 0), COL.pillar, { ao: [19, 110, 0.62] });
    for (k = 0; k < 3; k++) { var y = 58 + k * 50, rr = rs - (y / top) * 3;
      B.add(cyl(rr + 1.8, rr + 2.4, 6, 12), M(0, y, 0), COL.pillarL);
      for (i = 0; i < 6; i++) { a = i * PI / 3 + k * 0.5; B.add(plane(13, 15), M(Math.sin(a) * (rr + 0.9), y + 22, Math.cos(a) * (rr + 0.9), a), 0x000000, glow(i % 2 ? TEAL : VIOLET, 1.25, (i * 3 + k * 5) % 15)); }
    }
    for (i = 0; i < 9; i++) { a = i * 0.7 + 0.3; var mh = 30 + (i * 37 % 60), my = 19 + (i * 53 % 70);       // moss sleeves creeping up the shaft
      B.add(box(7 + (i % 3) * 3, mh, 1.2), M(Math.sin(a) * (rs - 0.1), my + mh / 2, Math.cos(a) * (rs - 0.1), a), COL.moss, { ao: [my, my + mh, 0.45] }); }
    B.add(cyl(rs + 6, rs - 3, 12, 12), M(0, top + 6, 0), COL.pillarL);
    B.add(box(r * 1.7, 8, r * 1.7), M(0, top + 16, 0), COL.pillar);
    B.add(cyl(rs - 6, rs - 2, 7, 8), M(0, top + 23.5, 0), COL.pillarL);
    B.add(sph(11, 10, 7), M(0, top + 36, 0), 0x000000, glow(AMBER, 2.4));                                     // firefly lantern
    for (i = 0; i < 4; i++) { a = i * PI / 2 + PI / 4; B.add(box(1.6, 24, 1.6), M(Math.sin(a) * 11, top + 36, Math.cos(a) * 11), COL.bronze, { fx: FX_FLAT }); }
    B.add(cyl(0.1, 14, 8, 4), M(0, top + 52, 0, PI / 4), COL.bronze, { fx: FX_FLAT });
    return B;
  }

  // ------------------------------------------------------------------ rune gates (static stone ring + one animated FX mesh per gate)
  /* Two linked pairs. Each pair has its own glyph colour (pair of gate 0 = teal, the other = violet), used by the ring
     glyphs, the membrane, the ground ring and the painted threshold, so players learn which gate leads where. */
  function buildGates(S) {
    var B = S.bTer, gates = (MAP && MAP.gates) || [], i;
    S.runeGates = [];
    gates.forEach(function (g) {
      var by = g.z != null ? g.z : MAP.height(g.x, g.y), sc = g.r / 34, RG = 50 * sc, cy = by + RG - 1, m0 = M(g.x, 0, g.y), wet = by < D.basinZ + 1;
      var pair = Math.min(g.id, g.to != null ? g.to : g.id) === 0 ? 0 : 1, hex = pair ? VIOLET : TEAL;
      for (i = 0; i < 14; i++) {      // voussoir ring standing across the path (you walk through it toward / away from the arena centre)
        var a = i / 14 * TAU + PI / 14, px = Math.cos(a) * RG, py = cy + Math.sin(a) * RG;
        B.add(box(23.5, 11, i % 2 ? 13 : 15), mul(m0, M(px, py, 0, 0, 0, a + PI / 2, sc)), i % 2 ? COL.pillar : COL.pillarL, { ao: [by, by + 30, 0.6] });
      }
      [-1, 1].forEach(function (sd) { B.add(box(20 * sc, 18 * sc, 22 * sc), mul(m0, M(sd * (RG + 4 * sc), by + 9 * sc, 0)), COL.pillarL, { ao: [by, by + 16, 0.6] });
        B.add(box(21 * sc, 2, 23 * sc), mul(m0, M(sd * (RG + 4 * sc), by + 14 * sc, 0)), 0x000000, glow(hex, 1.5)); });
      B.add(box(10 * sc, 9 * sc, 17 * sc), mul(m0, M(0, cy + RG + 8 * sc, 0)), COL.trim);                          // keystone
      B.add(cyl(0.1, 5 * sc, 11 * sc, 4), mul(m0, M(0, cy + RG + 18 * sc, 0)), 0x000000, glow(hex, 2.0));          // pair-coloured crystal on top
      // FX: part 0 membrane · 1 glyphs (aFx.y = order 0..1) · 2 ground progress ring
      var F = new Batch(), N = 12;
      var cg = new T3.CircleGeometry(RG - 5 * sc, 36); F.add(cg, mul(m0, M(0, cy, 0)), 0xffffff, { fx: [0, 0, 0, 0] }); cg.dispose();
      for (i = 0; i < N; i++) { var ga = PI / 2 - (i + 0.5) / N * TAU, gx = Math.cos(ga) * RG, gy = cy + Math.sin(ga) * RG;
        [1, -1].forEach(function (sd) { F.add(plane(12.5 * sc, 12.5 * sc), mul(m0, M(gx, gy, sd * 8.2 * sc, sd > 0 ? 0 : PI, 0, (sd > 0 ? 1 : -1) * (ga - PI / 2))), 0xffffff, { fx: [1, (i + 0.5) / N, 0, 0], uv: runeCell((i * 4 + pair * 7) % 15) }); }); }
      var rg = new T3.RingGeometry(g.r + 1, g.r + 8, 56); rg.rotateX(-PI / 2); F.add(rg, mul(m0, M(0, by + (wet ? WATER + 0.8 : 0.9), 0)), 0xffffff, { fx: [2, 0, 0, 0] }); rg.dispose();
      var un = { uTime: U.time, uReady: { value: 1 }, uProg: { value: 1 }, tRune: U.tRune, uC1: { value: pair ? new T3.Vector3(0.62, 0.28, 1.0) : new T3.Vector3(0.08, 0.95, 0.78) }, uC2: { value: pair ? new T3.Vector3(1.0, 0.42, 0.85) : new T3.Vector3(0.30, 0.70, 1.0) } };
      var mat = new T3.ShaderMaterial({
        uniforms: un,
        vertexShader: 'attribute vec4 aFx; varying vec2 vU; varying vec2 vK; void main(){ vU=uv; vK=aFx.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
        fragmentShader: ['precision highp float; uniform float uTime; uniform float uReady; uniform float uProg; uniform sampler2D tRune; uniform vec3 uC1; uniform vec3 uC2; varying vec2 vU; varying vec2 vK;', NOISE_GLSL,
          'void main(){ vec3 col=vec3(0.0); float t=uTime;',
          '  if(vK.x<0.5){ vec2 q=vU*2.0-1.0; float r=length(q); float a=atan(q.y,q.x);',
          '    float sw=fbm(vec2(a*1.9+r*5.0-t*1.3,r*4.0-t*0.7))+0.5*sin(a*3.0+r*9.0-t*2.4);',
          '    float arms=smoothstep(0.35,0.95,sw); float core=exp(-r*r*5.0);',
          '    vec3 c=mix(uC1,uC2,smoothstep(0.2,0.9,r+0.25*sin(t*0.9+a)))*(0.30+0.9*arms)+mix(vec3(1.0),uC1,0.35)*core*0.7;',
          '    float edge=smoothstep(1.0,0.82,r);',
          '    col=c*edge*uReady*0.95+uC1*edge*(1.0-uReady)*0.035*(0.6+0.4*arms);',
          '  } else if(vK.x<1.5){ float m=texture2D(tRune,vU).r;',
          '    float lit=mix(step(vK.y,uProg)*0.95+0.04, 0.85+0.25*sin(t*2.2+vK.y*18.0), uReady);',
          '    float newest=(1.0-uReady)*smoothstep(0.09,0.0,abs(uProg-vK.y))*0.9;',
          '    col=mix(uC1,uC2,0.3+0.3*sin(vK.y*6.2831+t*0.5*uReady))*m*(lit*1.6+newest);',
          '  } else { vec2 q=vU*2.0-1.0; float a=fract(atan(q.x,q.y)/6.2831853+1.0);',
          '    float lit=mix(step(a,uProg)*0.9+0.07, 0.75+0.25*sin(t*3.0-a*25.0), uReady);',
          '    float head=(1.0-uReady)*smoothstep(0.03,0.0,abs(a-uProg))*1.2;',
          '    col=mix(uC1,uC2,0.3*a)*lit*1.2+vec3(1.0)*head; }',
          '  gl_FragColor=vec4(col,1.0); }'].join('\n'),
        blending: T3.AdditiveBlending, transparent: true, depthWrite: false, side: T3.DoubleSide, fog: false
      });
      var mesh = new T3.Mesh(F.build(), mat); mesh.renderOrder = 4; S.scene.add(mesh);
      S.runeGates.push({ g: g, un: un, ready: 1 }); S.tris.gateFx = (S.tris.gateFx || 0) + F.tris();
    });
  }

  // ------------------------------------------------------------------ starting pens: ward curtain along x = ±penX, lowered by state.gate
  function buildPens(S) {
    var penX = (MAP && MAP.penX) || 650, B = S.bTer, F = new Batch(), y0 = D.rimZ, sg, z;
    [[-1, COL.azure, 0x4a9cf0], [1, COL.crimson, 0xf05a48]].forEach(function (d) {
      sg = d[0]; var cc = c3(d[1]);
      for (z = -RX + 20; z <= RX - 20; z += 78) {      // low ward stones (knee-high, purely markers)
        var big = Math.abs(Math.abs(z) - 78) < 1;
        B.add(box(9, big ? 20 : 12, 9), M(sg * penX, y0 + (big ? 10 : 6), z, PI / 4), COL.pillar, { ao: [y0, y0 + 12, 0.6] });
        B.add(cyl(0.1, 4.6, 7, 4), M(sg * penX, y0 + (big ? 23.5 : 15.5), z), 0x000000, glow(d[2], 1.6));
      }
      [[-RX, -78, 46, 0.55], [-78, 78, 78, 1], [78, RX, 46, 0.55]].forEach(function (sgm) {
        F.quad([[sg * penX, y0 + 0.5, sgm[0]], [sg * penX, y0 + 0.5, sgm[1]], [sg * penX, y0 + sgm[2], sgm[1]], [sg * penX, y0 + sgm[2], sgm[0]]], [-sg, 0, 0], [cc, cc, cc, cc],
          [[sgm[3], 0, 0, 0], [sgm[3], 0, 0, 0], [sgm[3], 1, 0, 0], [sgm[3], 1, 0, 0]], [[sgm[0] / 60, 0], [sgm[1] / 60, 0], [sgm[1] / 60, 1], [sgm[0] / 60, 1]]);
      });
    });
    var mat = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uPen: U.pen },
      vertexShader: 'attribute vec4 aFx; attribute vec3 color; uniform float uPen; varying vec2 vU; varying vec3 vC; varying float vK; void main(){ vU=uv; vC=color; vK=aFx.x; vec3 p=position; p.y=' + y0.toFixed(1) + '+(p.y-' + y0.toFixed(1) + ')*uPen; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0); }',
      fragmentShader: ['precision highp float; uniform float uTime; uniform float uPen; varying vec2 vU; varying vec3 vC; varying float vK;', NOISE_GLSL,
        'void main(){ float n=noise(vec2(vU.x*6.0,vU.y*3.0-uTime*0.8)); float bars=smoothstep(0.80,0.98,sin(vU.x*6.2831*2.0)*0.5+0.5);',
        '  float a=(0.20+0.55*pow(1.0-vU.y,2.0)+0.35*bars*(1.0-vU.y)+0.25*n*(1.0-vU.y))*smoothstep(1.0,0.75,vU.y)*vK*uPen;',
        '  gl_FragColor=vec4(vC*a*1.25,1.0); }'].join('\n'),
      blending: T3.AdditiveBlending, transparent: true, depthWrite: false, side: T3.DoubleSide, fog: false
    });
    var mesh = new T3.Mesh(F.build(), mat); mesh.renderOrder = 4; mesh.frustumCulled = false; S.scene.add(mesh); S.pen = mesh; S.tris.pen = F.tris();
  }

  // ------------------------------------------------------------------ the ruined arena wall
  function buildWalls(S) {
    var B = S.bCast, Bc = S.bCloth, s, i, R = rng(606), y0 = D.rimZ;
    var wc = c3(COL.wall), wd = c3(COL.wallDark);
    ring(B, WALL, y0 - 1, WALL, y0 + 26, c3(COL.wallDark, 0.5), wd);
    ring(B, WALL, y0 + 26, WALL, WT - 12, wd, wc);
    ring(B, WALL - 4, WT - 12, WALL - 4, WT, c3(COL.trim, 0.8), c3(COL.trim, 0.95)); ring(B, WALL - 4, WT - 12.01, WALL, WT - 12, c3(COL.trim, 0.5), c3(COL.trim, 0.5));
    ring(B, WALL - 4, WT, WALL + 46, WT, c3(COL.wall, 0.85), c3(COL.moss, 0.7));
    ring(B, WALL - 2.5, y0 + 44, WALL - 2.5, y0 + 50, c3(COL.trim, 0.7), c3(COL.trim, 0.9)); ring(B, WALL - 2.5, y0 + 50, WALL, y0 + 50, c3(COL.trim, 1.0), c3(COL.trim, 0.8));
    for (s = 0; s < 4; s++) {
      var io = { inOnly: true, outDir: SN[s] };
      for (i = -16; i <= 16; i++) {      // broken parapet: random heights, gaps
        var hh = R() < 0.24 ? 0 : 8 + R() * 34; if (hh < 1) continue;
        B.add(box(49, hh, 14), mul(frame(s, WALL + 3, i * 51 + (R() - 0.5) * 4, WT + hh / 2), M(0, 0, 0, 0, 0, (R() - 0.5) * 0.05)), COL.wall, Object.assign({ jit: 0.12, R: R }, io));
      }
      for (i = 0; i < 8; i++) {          // piers with a glowing glyph and a hanging lantern
        var t = -717.5 + i * 205, fr = frame(s, WALL, t, 0), ph = WT - y0 + 14 + (i * 37 % 3) * 16;
        B.add(box(36, ph, 16), mul(fr, M(0, y0 + ph / 2, 8)), COL.wallDark, Object.assign({ ao: [y0, y0 + 50, 0.5] }, io));
        B.add(box(42, 7, 20), mul(fr, M(0, y0 + ph + 3.5, 9)), COL.trim, io);
        B.add(plane(20, 20), mul(fr, M(0, y0 + 62, 16.4)), 0x000000, Object.assign({}, io, glow((s * 8 + i) % 2 ? TEAL : VIOLET, 1.3, (s * 8 + i) % 15)));
        if (i % 2 === 0) { B.add(box(3, 3, 16), mul(fr, M(0, y0 + 96, 22)), COL.bronze, flat(io)); B.add(box(1.2, 12, 1.2), mul(fr, M(0, y0 + 89, 28)), COL.bronze, flat(io)); B.add(sph(5.5, 8, 6), mul(fr, M(0, y0 + 80, 28)), 0x000000, glow(AMBER, 2.2)); }
      }
      for (i = 0; i < 7; i++) {          // bays: arched niches, ivy curtains
        var tc = -615 + i * 205, fb = frame(s, WALL, tc, 0);
        if (i % 2) { B.add(box(70, 62, 3), mul(fb, M(0, y0 + 39, 0.4)), COL.dark, Object.assign({ fx: FX_FLAT }, io)); B.add(cyl(35, 35, 3, 12), mul(fb, M(0, y0 + 70, 0.4, 0, PI / 2)), COL.dark, Object.assign({ fx: FX_FLAT }, io));
          for (var k = -4; k <= 4; k++) { var va = k * 0.36; B.add(box(15, 9, 5), mul(fb, M(Math.sin(va) * 40, y0 + 70 + Math.cos(va) * 40, 2.5, 0, 0, -va)), k === 0 ? COL.trim : COL.wall, io); }
          B.add(box(9, 66, 5), mul(fb, M(-40, y0 + 36, 2.5)), COL.wall, io); B.add(box(9, 66, 5), mul(fb, M(40, y0 + 36, 2.5)), COL.wall, io);
          B.add(plane(22, 22), mul(fb, M(0, y0 + 52, 2.2)), 0x000000, Object.assign({}, io, glow(TEAL, 0.8, (s * 5 + i * 3) % 15))); }
        for (var v = 0; v < (i % 2 ? 3 : 7); v++) { var vx = (R() - 0.5) * 150, vl = 50 + R() * 70, vg = new T3.PlaneGeometry(26, vl, 1, 4); vg.translate(0, -vl / 2, 0);
          Bc.add(vg, mul(fb, M(vx, WT - 2 - R() * 10, 2 + R() * 3)), new T3.Color(0.28 + R() * 0.2, 0.42 + R() * 0.2, 0.32), { uv: [0.5, 0, 1, vl / 130], sway: { len: vl, phase: R() * 6, amp: 2.5 } }); vg.dispose(); }
      }
    }
  }

  // ------------------------------------------------------------------ beyond the wall: broken arches, willows, marsh ground
  function buildOutside(S) {
    var B = S.bStand, Bc = S.bCloth, R = rng(88), s, i, k, y0 = D.rimZ;
    var Gb = new Batch(), gc = [0.012, 0.035, 0.03], gc2 = [0.006, 0.02, 0.018];
    ring(Gb, WALL, y0 + 4, 1400, y0 + 4, gc, gc); ring(Gb, 1400, y0 + 4, 7000, y0 + 4, gc, gc2);
    S.scene.add(new T3.Mesh(Gb.build(), new T3.MeshBasicMaterial({ vertexColors: true, fog: true })));
    function arch(m, w, h, broken) {
      var io = {}, n = 9, rr = w / 2;
      B.add(box(34, h, 34), mul(m, M(-rr, h / 2, 0)), COL.wall, { ao: [0, h, 0.5], jit: 0.1, R: R });
      var h2 = broken ? h * (0.45 + R() * 0.35) : h; B.add(box(34, h2, 34), mul(m, M(rr, h2 / 2, 0)), COL.wall, { ao: [0, h, 0.5], jit: 0.1, R: R });
      B.add(box(42, 9, 42), mul(m, M(-rr, h + 4.5, 0)), COL.trim, io); if (!broken) B.add(box(42, 9, 42), mul(m, M(rr, h + 4.5, 0)), COL.trim, io);
      for (k = 0; k <= n; k++) { if (broken && k > n * 0.5 + R() * 2) break; var a = PI - k / n * PI;
        B.add(box(rr * PI / n + 4, 26, 30), mul(m, M(Math.cos(a) * (rr + 4), h + 9 + Math.sin(a) * (rr + 4), 0, 0, 0, a - PI / 2)), k === (n >> 1) ? COL.trim : COL.wall, { jit: 0.12, R: R }); }
    }
    function willow(x, z, sc) {
      var m = M(x, y0, z, R() * TAU, 0, 0, sc), lean = (R() - 0.5) * 0.25, ch = 250;
      B.add(cyl(11, 20, 130, 7), mul(m, M(0, 65, 0, 0, lean, 0)), COL.bark, { fx: FX_FLAT, ao: [y0, y0 + 200, 0.5] });
      B.add(cyl(7, 11, 120, 6), mul(m, M(lean * -60, 180, 8, 0, lean * 2 + 0.1, 0.08)), COL.bark, { fx: FX_FLAT });
      for (k = 0; k < 5; k++) { var ba = k / 5 * TAU + R(); B.add(cyl(2.5, 6, 120, 4), mul(m, M(Math.sin(ba) * 42, 235, Math.cos(ba) * 42, ba, 1.05, 0)), COL.bark, { fx: FX_FLAT }); }
      B.add(sph(80, 9, 6), mul(m, M(0, ch + 10, 0, 0, 0, 0, 1, 0.5, 1)), lin(0x1d3a26), { fx: FX_FLAT, jit: 0.15, R: R });
      var ns = S.q <= 0 ? 22 : 42;
      for (k = 0; k < ns; k++) { var sa = R() * TAU, sr = k < ns * 0.55 ? 84 + R() * 22 : 25 + R() * 60, sl = 130 + R() * 110, g = new T3.PlaneGeometry(30, sl, 1, 5); g.translate(0, -sl / 2, 0);
        Bc.add(g, mul(m, M(Math.sin(sa) * sr, ch + 40 - sr * sr * 0.003, Math.cos(sa) * sr, sa + (R() - 0.5) * 0.6, 0, 0)), new T3.Color(0.30 + R() * 0.2, 0.50 + R() * 0.25, 0.36 + R() * 0.15), { uv: [0, 0, 0.5, sl / 150], sway: { len: sl, phase: R() * 6 + x * 0.01, amp: 7 } }); g.dispose(); }
    }
    for (s = 0; s < 4; s++) {
      for (i = -2; i <= 2; i++) {
        var e = 960 + R() * 120, t = i * 400 + (R() - 0.5) * 90;
        arch(frame(s, e, t, y0), 150 + R() * 60, 150 + R() * 90, R() < 0.55);
        if (i < 2) { var p = sp(s, 930 + R() * 170, i * 400 + 200 + (R() - 0.5) * 80, 0); willow(p[0], p[2], 1 + R() * 0.45); }
      }
      var cx = (s & 1 ? 1 : -1) * (960 + R() * 60), cz = (s & 2 ? 1 : -1) * (960 + R() * 60); willow(cx, cz, 1.5);
      for (i = 0; i < 5; i++) { var q = sp(s, 1250 + R() * 500, (R() * 2 - 1) * 1500, 0); arch(mul(M(q[0], y0, q[2], R() * 3), M(0, 0, 0, 0, 0, 0, 1.6)), 170, 200 + R() * 120, R() < 0.6); }
    }
  }

  // ------------------------------------------------------------------ fireflies
  function buildFireflies(S) {
    var N = 900, pos = [], seed = [], R = rng(8088), i, x, z, y, brush = (MAP && MAP.brush) || [];
    for (i = 0; i < N; i++) {
      var rr = R();
      if (rr < 0.36 && brush.length) { var b = brush[(R() * brush.length) | 0], a = R() * TAU, d = Math.sqrt(R()) * (b.r + 30); x = b.x + Math.cos(a) * d; z = b.y + Math.sin(a) * d; y = (MAP ? MAP.height(x, z) : 0) + 22 + R() * 90; }
      else if (rr < 0.60) { a = R() * TAU; d = D.islandR + 10 + Math.sqrt(R()) * (D.aR - D.islandR - 20); x = Math.cos(a) * d; z = Math.sin(a) * d; y = (MAP ? MAP.height(x, z) : 0) + 14 + R() * 200; }
      else if (rr < 0.84) { x = (R() * 2 - 1) * RX; z = (R() * 2 - 1) * RX; y = (MAP ? MAP.height(x, z) : 0) + 16 + R() * 150; }
      else { var p = sp((R() * 4) | 0, WALL + 30 + R() * 420, (R() * 2 - 1) * 1200, 0); x = p[0]; z = p[2]; y = 20 + R() * 260; }
      pos.push(x, y, z); seed.push(R(), R(), R(), R());
    }
    var g = new T3.BufferGeometry(); g.setAttribute('position', new T3.Float32BufferAttribute(pos, 3)); g.setAttribute('aSeed', new T3.Float32BufferAttribute(seed, 4));
    var mat = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uPx: U.px },
      vertexShader: [
        'attribute vec4 aSeed; uniform float uTime; uniform float uPx; varying float vA;',
        'void main(){',
        '  vec3 p=position; float t=uTime*(0.25+aSeed.x*0.35);',
        '  p.x+=sin(t+aSeed.y*6.2831)*26.0+sin(t*2.3+aSeed.z*9.0)*7.0; p.z+=cos(t*0.8+aSeed.z*6.2831)*26.0+cos(t*2.7+aSeed.x*9.0)*7.0; p.y+=sin(t*1.7+aSeed.w*6.2831)*10.0;',
        '  vec4 mv=modelViewMatrix*vec4(p,1.0);',
        '  gl_PointSize=clamp((3.4+aSeed.y*3.2)*uPx/max(-mv.z,1.0),1.5,40.0);',
        '  float blink=smoothstep(0.15,0.75,sin(uTime*(0.7+aSeed.z*1.3)+aSeed.w*40.0)*0.5+0.5);',
        '  vA=(0.25+0.75*blink)*smoothstep(25.0,110.0,-mv.z); gl_Position=projectionMatrix*mv;',
        '}'].join('\n'),
      fragmentShader: 'precision highp float; varying float vA; void main(){ vec2 q=gl_PointCoord-0.5; float d=length(q)*2.0; float a=smoothstep(0.42,0.05,d)+0.30*smoothstep(1.0,0.1,d); gl_FragColor=vec4(mix(vec3(0.95,0.75,0.20),vec3(1.0,1.0,0.65),smoothstep(0.5,0.0,d))*a*vA,1.0); }',
      blending: T3.AdditiveBlending, depthWrite: false, transparent: true, fog: false
    });
    var pts = new T3.Points(g, mat); pts.frustumCulled = false; pts.renderOrder = 6; S.scene.add(pts); S.flies = pts; S.flyN = N;
  }

  // ------------------------------------------------------------------ BUILD
  var S = null;
  A.build = function (scene, renderer, opts) {
    T3 = window.THREE; opts = opts || {};
    if (S && S.scene === scene) return;
    var _t0 = (window.performance || Date).now();
    _v = new T3.Vector3(); _n = new T3.Vector3(); _nm = new T3.Matrix3(); _e1 = new T3.Vector3(); _e2 = new T3.Vector3();
    _q = new T3.Quaternion(); _s = new T3.Vector3(); _p = new T3.Vector3(); _eu = new T3.Euler();
    initColors(); initTerrain();
    var q = opts.quality == null ? 2 : opts.quality, i;
    S = A._s = { scene: scene, renderer: renderer, q: q, mat: {}, pillars: [], lights: [], tris: {}, runeGates: [], deckMeshes: [], bCast: new Batch(), bStand: new Batch(), bCloth: new Batch(), bTer: new Batch() };
    ANISO = Math.max(1, Math.min(8, (renderer && renderer.capabilities && renderer.capabilities.getMaxAnisotropy) ? renderer.capabilities.getMaxAnisotropy() : 4));
    MOON_DIR = new T3.Vector3(-0.58, 0.40, -0.71).normalize(); KEY_DIR = new T3.Vector3(-0.44, 0.76, -0.48).normalize();
    U.cam.value = new T3.Vector3(); U.fade.value = new T3.Vector2(0, 0); U.noFade.value = new T3.Vector2(0, 0); U.reedFade.value = new T3.Vector2(110, 180);
    U.focus.value = new T3.Vector3(0, -9999, 0); U.moon.value = MOON_DIR; U.hole.value = new T3.Vector4(0, 0, 0, 0);
    var st = makeStoneTex(); U.tStone.value = st.map; U.tStoneN.value = st.nrm; U.tRune.value = makeRuneTex(); U.tTile.value = makeTileTex(); U.tMacro.value = paintMacro(q);

    scene.background = lin(0x06121c);
    scene.fog = new T3.FogExp2(0x000000, 0.00030); scene.fog.color.copy(lin(0x2a5a60));
    buildSky(S);

    // ---- lights: cool moon key (shadows) + teal hemisphere + teal fill from the far side + warm lantern points
    var sun = new T3.DirectionalLight(0xffffff, 1.0); sun.color.copy(lin(0xbcd2ff));
    sun.position.copy(KEY_DIR).multiplyScalar(1700); sun.target.position.set(0, 0, 0);
    scene.add(sun); scene.add(sun.target); S.sun = sun;
    (function fitShadow() {
      var cam = sun.shadow.camera, m = new T3.Matrix4().lookAt(sun.position, sun.target.position, new T3.Vector3(0, 1, 0)); m.setPosition(sun.position); m.invert();
      var mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9], v = new T3.Vector3(), j;
      [[WALL, 0], [WALL, 90], [D.aR, D.aZ], [D.basinR, D.basinZ]].forEach(function (b2) {
        for (j = 0; j < 4; j++) { v.set((j & 1 ? 1 : -1) * b2[0], b2[1], (j & 2 ? 1 : -1) * b2[0]).applyMatrix4(m); mn[0] = Math.min(mn[0], v.x); mn[1] = Math.min(mn[1], v.y); mx[0] = Math.max(mx[0], v.x); mx[1] = Math.max(mx[1], v.y); } });
      for (j = 0; j < 8; j++) { v.set((j & 1 ? 1 : -1) * (WALL + 60), (j & 2 ? 300 : D.basinZ - 10), (j & 4 ? 1 : -1) * (WALL + 60)).applyMatrix4(m); mn[2] = Math.min(mn[2], v.z); mx[2] = Math.max(mx[2], v.z); }
      cam.left = mn[0]; cam.right = mx[0]; cam.bottom = mn[1]; cam.top = mx[1]; cam.near = Math.max(10, -mx[2] - 60); cam.far = -mn[2] + 60; cam.updateProjectionMatrix();
      sun.shadow.bias = -0.00035; sun.shadow.normalBias = 0.9; sun.shadow.radius = 2.2;
    })();
    var hemi = new T3.HemisphereLight(0xffffff, 0xffffff, 0.5); hemi.color.copy(lin(0x6fa2c4)); hemi.groundColor.copy(lin(0x3c7060)); scene.add(hemi); S.hemi = hemi;
    var amb = new T3.AmbientLight(0xffffff, 0.12); amb.color.copy(lin(0x9fd8d0)); scene.add(amb);
    var fill = new T3.DirectionalLight(0xffffff, 0.34); fill.color.copy(lin(0x38d8c0)); fill.position.set(0.55, 0.38, 0.74).multiplyScalar(1000); scene.add(fill);

    // ---- materials
    S.mat.stone = patchStone(new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.02 }), U.fade, 'env');
    S.mat.terrain = patchStone(new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.02 }), U.noFade, 'ter', 1);
    S.mat.cloth = patchCloth(new T3.MeshLambertMaterial({ vertexColors: true, map: makeLeafTex(), side: T3.DoubleSide, alphaTest: 0.45 }));

    // ---- structure
    buildTerrain(S); buildGates(S); buildPens(S); buildWalls(S); buildOutside(S); buildDecks(S);
    var mTer = new T3.Mesh(S.bTer.build(), S.mat.terrain); mTer.castShadow = true; mTer.receiveShadow = true; scene.add(mTer); S.terrain = mTer;
    var mCast = new T3.Mesh(S.bCast.build(), S.mat.stone); mCast.castShadow = true; mCast.receiveShadow = true; scene.add(mCast);
    var mStand = new T3.Mesh(S.bStand.build(), S.mat.stone); scene.add(mStand);
    var mCloth = new T3.Mesh(S.bCloth.build(), S.mat.cloth); mCloth.frustumCulled = false; scene.add(mCloth);
    S.tris.terrain = S.bTer.tris(); S.tris.cast = S.bCast.tris(); S.tris.outside = S.bStand.tris(); S.tris.leaves = S.bCloth.tris();
    S.bCast = S.bStand = S.bCloth = S.bTer = null;
    buildWater(S); buildReeds(S);

    // ---- pillars (per-pillar material so each fades independently when it hides the player)
    var obs = (MAP && MAP.obstacles) || [], pgs = {};
    obs.forEach(function (ob) {
      var base = ob.base != null ? ob.base : MAP.height(ob.x, ob.y), key = ob.r + '_' + ob.h;
      if (!pgs[key]) { var pb = buildPillarGeo(ob.r, ob.h || 230); pgs[key] = { g: pb.build(), t: pb.tris() }; }
      var m = patchStone(new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.02 }), U.noFade, 'pillar');
      var mesh = new T3.Mesh(pgs[key].g, m); mesh.position.set(ob.x, base, ob.y); mesh.castShadow = true; mesh.receiveShadow = true;
      scene.add(mesh); S.pillars.push({ mesh: mesh, mat: m, ob: ob, op: 1, base: base });
      S.tris.pillars = (S.tris.pillars || 0) + pgs[key].t;
      if (S.lights.length < 4) { var pl = new T3.PointLight(0xffffff, 1.3, 560, 1.5); pl.color.copy(lin(0xffd28a)); pl.position.set(ob.x * 0.94, base + (ob.h || 230) + 26, ob.y * 0.94); scene.add(pl); S.lights.push(pl); }
    });
    var bl = new T3.PointLight(0xffffff, 1.5, 640, 1.2); bl.color.copy(lin(0x58e0d0)); bl.position.set(0, D.basinZ + 150, 0); scene.add(bl); S.basinLight = bl;      // teal glow down in the hollow (the moon barely reaches it)
    buildFireflies(S);
    for (var k in GC) { GC[k].dispose(); } GC = {};
    var vr = A.verify(); S.maxDev = vr ? vr.maxDiff : 0;
    if (S.maxDev > 4 && window.console) console.warn('[hollow] rendered surface deviates from G.MAPS.hollow.height by ' + S.maxDev);
    A.setQuality(q);
    S.buildMs = Math.round((window.performance || Date).now() - _t0);
  };

  // ------------------------------------------------------------------ QUALITY
  A.setQuality = function (q) {
    if (!S) return; q = q < 0 ? 0 : q > 3 ? 3 : (q | 0); S.q = q;
    var r = S.renderer, sun = S.sun, size = Math.min(q >= 3 ? 4096 : q >= 2 ? 4096 : 2048, (r && r.capabilities && r.capabilities.maxTextureSize) || 2048), on = q > 0;
    if (sun.castShadow !== on || sun.shadow.mapSize.x !== size) {
      sun.castShadow = on; sun.shadow.mapSize.set(size, size);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
      if (r && r.shadowMap) { if (on) r.shadowMap.enabled = true; r.shadowMap.needsUpdate = true; }
    }
    sun.shadow.radius = q >= 3 ? 3 : 2.2;
    S.reeds.count = Math.max(1, Math.floor(S.reedN * (q >= 2 ? 1 : q === 1 ? 0.7 : 0.34)));
    S.tris.reeds = S.reeds.count * S.reedTri;
    S.flies.geometry.setDrawRange(0, Math.floor(S.flyN * (q >= 2 ? 1 : q === 1 ? 0.6 : 0.3)));
    U.nrmK.value = q > 0 ? 1 : 0.5;
  };

  // ------------------------------------------------------------------ UPDATE
  var _size = null;
  A.update = function (dt, t, state, camera, focus) {
    if (!S) return;
    dt = dt > 0.1 ? 0.1 : (dt > 0 ? dt : 0);
    U.time.value = t || 0;
    var i, st = state && typeof state === 'object' ? state : null;
    var gate = st && st.gate != null && isFinite(st.gate) ? clamp(+st.gate, 0, 1) : 0;
    U.pen.value = 1 - gate * gate * (3 - 2 * gate); S.pen.visible = U.pen.value > 0.004;
    // rune gates: ready when state.dev[key] is missing or already past
    var now = st && isFinite(st.time) ? +st.time : null, dev = st && st.dev && typeof st.dev === 'object' ? st.dev : null;
    for (i = 0; i < S.runeGates.length; i++) {
      var rg = S.runeGates[i], g = rg.g, at = dev && G.devKey ? dev[G.devKey(g)] : null, left = (at != null && now != null && isFinite(at)) ? at - now : 0;
      var ready = left > 0 ? 0 : 1;
      rg.ready += (ready - rg.ready) * Math.min(1, dt * 6 + (dt === 0 ? 1 : 0));
      if (Math.abs(rg.ready - ready) < 0.004) rg.ready = ready;
      rg.un.uReady.value = rg.ready; rg.un.uProg.value = left > 0 ? clamp(1 - left / (g.cd || 12), 0, 1) : 1;
    }
    for (i = 0; i < S.lights.length; i++) S.lights[i].intensity = 1.3 * (0.9 + 0.08 * Math.sin(t * 1.9 + i * 2.1) + 0.04 * Math.sin(t * 4.7 + i * 5.3));
    if (focus && isFinite(focus.x) && isFinite(focus.z)) { U.focus.value.set(focus.x, isFinite(focus.y) ? focus.y : 0, focus.z); U.hole.value.set(focus.x, isFinite(focus.y) ? focus.y : 0, focus.z, camera ? 1 : 0); }
    else { U.focus.value.set(0, -9999, 0); U.hole.value.w = 0; }
    if (camera) {
      var cp = camera.position;
      S.sky.position.copy(cp); U.cam.value.copy(cp);
      if (!_size) _size = new T3.Vector2();
      S.renderer.getDrawingBufferSize(_size);
      U.px.value = _size.y / (2 * Math.tan((camera.fov || 55) * PI / 360));
      // camera outside the floor square → open up the wall and everything beyond it near the camera
      var ox = Math.abs(cp.x) - RX, oz = Math.abs(cp.z) - RX, dOut = Math.max(ox, oz);
      var s = sstep(0, 28, dOut) * (1 - sstep(520, 600, cp.y));
      var dEdge = dOut > 0 ? Math.hypot(Math.max(ox, 0), Math.max(oz, 0)) : 0, r0 = Math.max(300, dEdge + 130);
      U.fade.value.set(r0 * s, (r0 + 80) * s);
      for (i = 0; i < S.pillars.length; i++) {      // pillar occlusion fade
        var p = S.pillars[i], want = 1;
        if (focus) {
          var ax = cp.x, az = cp.z, bx = focus.x - ax, bz = focus.z - az, l2 = bx * bx + bz * bz;
          if (l2 > 1) {
            var u = ((p.ob.x - ax) * bx + (p.ob.y - az) * bz) / l2;
            if (u > 0.02 && u < 0.985) {
              var dx = ax + bx * u - p.ob.x, dz = az + bz * u - p.ob.y, d = Math.sqrt(dx * dx + dz * dz), hy = cp.y + (focus.y - cp.y) * u;
              if (d < 74 && hy < p.base + 300 && hy > p.base - 40) want = 0.25 + 0.75 * sstep(54, 74, d);
            }
          }
          var cd = Math.hypot(cp.x - p.ob.x, cp.z - p.ob.y); if (cd < 66 && cp.y < p.base + 290) want = Math.min(want, 0.25);
        }
        p.op += (want - p.op) * Math.min(1, dt * 9);
        if (Math.abs(p.op - want) < 0.004) p.op = want;
        var tr = p.op < 0.995;
        if (p.mat.transparent !== tr) { p.mat.transparent = tr; p.mat.needsUpdate = true; }
        p.mat.opacity = p.op; p.mesh.renderOrder = tr ? 3 : 0;
      }
    }
  };

  /* Menu: a slow orbit looking down into the basin. */
  A.menuOrbit = function (t, camera) {
    var a = t * 0.05 + 0.9, ca = Math.cos(a), sa = Math.sin(a);
    camera.position.set(ca * 980, 520 + 40 * Math.sin(t * 0.08), sa * 980);
    camera.lookAt(ca * -40, -150, sa * -40);
  };
  A.stats = function () {
    if (!S) return null; var tot = 0, k; for (k in S.tris) tot += S.tris[k];
    return { tris: S.tris, total: Math.round(tot), reeds: S.reeds.count, maxDev: S.maxDev, buildMs: S.buildMs };
  };
})();
