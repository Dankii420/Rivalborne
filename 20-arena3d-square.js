/* 20-arena3d-square.js — SQUARE variant (floor half extents from G.ARENA.rx / .ry, default 820 x 820; pillars from G.OBSTACLES).
   "Rivalborne" 3D environment: sky, lights, floor, wall, gates, stands, crowd, pillars, props.
   API: G.Arena3D.build(scene, renderer, opts) · G.Arena3D.update(dt, t, state, camera, focus) · G.Arena3D.setQuality(q)
   Extra (optional): G.Arena3D.menuOrbit(t, camera) — a cinematic orbit path that stays inside the bowl.
   Everything is procedural. Static geometry is merged by material; repeated things are instanced. */
(function () {
  'use strict';
  var G = window.G = window.G || {};
  var A = G.Arena3D = {};
  var RX = 820, RZ = 820, TAU = Math.PI * 2, PI = Math.PI, Q4 = Math.PI / 4;   // RX/RZ = floor half extents (re-read from G.ARENA in build)
  var T3 = window.THREE, MAXA = 8;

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
    t.anisotropy = MAXA; t.minFilter = T3.LinearMipmapLinearFilter; t.magFilter = T3.LinearFilter; t.generateMipmaps = true; return t;
  }
  /* Sobel pass: height canvas (red channel) -> tangent-space normal map canvas. k = slope gain. */
  function normalFromHeight(cv, k, wrap) {
    var w = cv.width, h = cv.height, src = cv.getContext('2d').getImageData(0, 0, w, h).data, out = canvas(w, h), oc = out.getContext('2d');
    var id = oc.createImageData(w, h), d = id.data, H = new Float32Array(w * h), i, x, y;
    for (i = 0; i < w * h; i++) H[i] = src[i * 4];
    for (y = 0; y < h; y++) {
      var ym = y > 0 ? y - 1 : (wrap ? h - 1 : 0), yp = y < h - 1 ? y + 1 : (wrap ? 0 : h - 1), r0 = ym * w, r1 = y * w, r2 = yp * w;
      for (x = 0; x < w; x++) {
        var xm = x > 0 ? x - 1 : (wrap ? w - 1 : 0), xp = x < w - 1 ? x + 1 : (wrap ? 0 : w - 1);
        var dx = (H[r0 + xp] + 2 * H[r1 + xp] + H[r2 + xp]) - (H[r0 + xm] + 2 * H[r1 + xm] + H[r2 + xm]);
        var dy = (H[r2 + xm] + 2 * H[r2 + x] + H[r2 + xp]) - (H[r0 + xm] + 2 * H[r0 + x] + H[r0 + xp]);
        var nx = -dx * k, ny = dy * k, il = 127.5 / Math.sqrt(nx * nx + ny * ny + 1), q = (r1 + x) * 4;
        d[q] = 127.5 + nx * il; d[q + 1] = 127.5 + ny * il; d[q + 2] = 127.5 + il; d[q + 3] = 255;
      }
    }
    oc.putImageData(id, 0, 0); return out;
  }

  var FX_STONE = [0, 0, 0, 1], FX_FLAT = [0, 0, 0, 0];
  function glow(hex, k, cell) { var c = lin(hex); k = k == null ? 1 : k; return { fx: [c.r * k, c.g * k, c.b * k, 0.35], uv: runeCell(cell == null ? 15 : cell) }; }
  function runeCell(i) {            // uv rect of rune-atlas cell i (4x4). cell 15 = solid white.
    if (i === 15) return [0.84, 0.09, 0.91, 0.16];
    var cx = i % 4, cy = (i / 4) | 0; return [cx / 4, 1 - (cy + 1) / 4, (cx + 1) / 4, 1 - cy / 4];
  }

  // ------------------------------------------------------------------ geometry batching (merge helper)
  var _v = null, _n = null, _nm = null, _e1 = null, _e2 = null;
  function Batch() { this.p = []; this.n = []; this.u = []; this.c = []; this.f = []; }
  /* add(geo, matrix, color, o) — o: {fx:[r,g,b,texAmt], uv:[u0,v0,u1,v1], ao:[y0,y1,dark], jit:0..1, R:rng,
        inOnly:true (drop faces pointing away from the arena centre / downward), sway:{axis,len,phase,amp}} */
  Batch.prototype.add = function (geo, m, color, o) {
    o = o || {};
    var inOnly = o.inOnly || this.inOnly;
    var g = geo.index ? (geo.userData._ni || (geo.userData._ni = geo.toNonIndexed())) : geo;      // cached: toNonIndexed is the slow part of batching
    var P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv;
    var col = (color && color.isColor) ? color : lin(color == null ? 0xffffff : color);
    var fx = o.fx || FX_STONE, ao = o.ao, uvr = o.uv, sw = o.sway;
    var jit = o.jit ? 1 + (o.R() - 0.5) * 2 * o.jit : 1;
    if (m) _nm.getNormalMatrix(m);
    var tp = [], tn = [], i, k;
    for (i = 0; i < P.count; i++) {
      _v.fromBufferAttribute(P, i); var ly = _v.y, lx = _v.x;
      if (m) _v.applyMatrix4(m);
      _n.fromBufferAttribute(N, i); if (m) _n.applyMatrix3(_nm).normalize();
      tp.push(_v.x, _v.y, _v.z, _n.x, _n.y, _n.z, lx, ly);
    }
    for (var t = 0; t < P.count; t += 3) {
      if (inOnly) {
        var a = t * 8, b = a + 8, c = a + 16;
        _e1.set(tp[b] - tp[a], tp[b + 1] - tp[a + 1], tp[b + 2] - tp[a + 2]);
        _e2.set(tp[c] - tp[a], tp[c + 1] - tp[a + 1], tp[c + 2] - tp[a + 2]);
        _e1.cross(_e2).normalize();
        var cxp = (tp[a] + tp[b] + tp[c]) / 3, czp = (tp[a + 2] + tp[b + 2] + tp[c + 2]) / 3;
        var od = o.outDir, outw = od ? _e1.x * od[0] + _e1.z * od[1] : (Math.abs(cxp) - RX > Math.abs(czp) - RZ) ? _e1.x * (cxp < 0 ? -1 : 1) : _e1.z * (czp < 0 ? -1 : 1);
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
        if (sw) {
          var w = sw.axis === 'x' ? (tp[q + 6] / sw.len) : (-tp[q + 7] / sw.len);
          this.f.push(clamp(w, 0, 1), sw.phase, sw.amp, 0);
        } else this.f.push(fx[0], fx[1], fx[2], fx[3]);
      }
    }
    return this;
  };
  Batch.prototype.quad = function (a, b, c, d, n, col, uv, fx) {   // a,b,c,d: [x,y,z] CCW ; n: [x,y,z] or per-vertex array of 4
    var vs = [a, b, c, a, c, d], ix = [0, 1, 2, 0, 2, 3], uvs = uv || [[0, 0], [1, 0], [1, 1], [0, 1]];
    fx = fx || FX_STONE;
    for (var i = 0; i < 6; i++) {
      var v = vs[i], nn = n.length === 4 ? n[ix[i]] : n, cc = col.length === 4 ? col[ix[i]] : col;
      this.p.push(v[0], v[1], v[2]); this.n.push(nn[0], nn[1], nn[2]); this.u.push(uvs[ix[i]][0], uvs[ix[i]][1]);
      this.c.push(cc[0], cc[1], cc[2]); this.f.push(fx[0], fx[1], fx[2], fx[3]);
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
  var _q = null, _s = null, _p = null, _eu = null;
  function M(x, y, z, ry, rx, rz, sx, sy, sz) {
    _eu.set(rx || 0, ry || 0, rz || 0, 'YXZ'); _q.setFromEuler(_eu);
    _p.set(x || 0, y || 0, z || 0); _s.set(sx == null ? 1 : sx, sy == null ? (sx == null ? 1 : sx) : sy, sz == null ? (sx == null ? 1 : sx) : sz);
    return new T3.Matrix4().compose(_p, _q, _s);
  }
  function mul(a, b) { return new T3.Matrix4().multiplyMatrices(a, b); }

  // square-perimeter helpers ------------------------------------------
  /* The perimeter parameter `a` behaves like an angle: a=0 centre of the +X wall, PI/2 centre of the +Z wall, PI centre of
     the -X wall, -PI/2 centre of the -Z wall; corners at PI/4 + k*PI/2. Within a side the position is linear in a, and an
     offset ring (RX+off, RZ+off) is mitred at the corners. */
  function sideOf(a) { a = ((a + Q4) % TAU + TAU) % TAU; var s = Math.floor(a / (PI / 2)); if (s > 3) s = 3; return [s, (a - s * PI / 2) / Q4 - 1]; }
  function P(a, off, y) {
    var st = sideOf(a), s = st[0], t = st[1], ex = RX + off, ez = RZ + off;
    return s === 0 ? [ex, y, ez * t] : s === 1 ? [-ex * t, y, ez] : s === 2 ? [-ex, y, -ez * t] : [ex * t, y, -ez];
  }
  function outN(a) { var s = sideOf(a)[0]; return s === 0 ? [1, 0] : s === 1 ? [0, 1] : s === 2 ? [-1, 0] : [0, -1]; }
  function gateZ(a, off) { var s = sideOf(a); return s[0] % 2 === 0 ? Math.abs(s[1]) * (RZ + (off || 0)) : 1e9; }      // |z| when on a gate (±X) side
  function cornerD(a, off) { var s = sideOf(a); return (1 - Math.abs(s[1])) * ((s[0] % 2 === 0 ? RZ : RX) + (off || 0)); }   // distance along the wall to the nearest corner
  function frame(a, off, y) {      // local +X = tangent, +Y up, +Z = toward the arena centre; origin on the ring
    var n = outN(a, off), zx = -n[0], zz = -n[1], p = P(a, off, y);
    var m = new T3.Matrix4();
    m.set(zz, 0, zx, p[0], 0, 1, 0, p[1], -zx, 0, zz, p[2], 0, 0, 0, 1);
    return m;
  }
  function ringParams(off, n, phase) {   // n params equally spaced by length along the rectangle (RX+off, RZ+off), starting at a=0
    var lx = 2 * (RX + off), lz = 2 * (RZ + off), L = 2 * (lx + lz), sl = [lz, lx, lz, lx], out = [], i;
    for (i = 0; i < n; i++) {
      var d = (((i + (phase || 0)) / n) % 1) * L; if (d < 0) d += L;
      d = (d + lz / 2) % L; var s = 0; while (s < 3 && d >= sl[s]) { d -= sl[s]; s++; }
      var a = -Q4 + (s + d / sl[s]) * (PI / 2); out.push(((a % TAU) + TAU) % TAU);
    }
    out.len = L; return out;
  }
  function sweepParams(a0, a1) {          // segment boundaries: always break at the corners, ≤ 1/14 of a side per segment
    var br = [a0], k, out = [a0];
    for (k = Math.ceil((a0 - Q4) / (PI / 2) + 1e-6); Q4 + k * PI / 2 < a1 - 1e-6; k++) br.push(Q4 + k * PI / 2);
    br.push(a1);
    for (k = 0; k < br.length - 1; k++) { var n = Math.max(1, Math.ceil((br[k + 1] - br[k]) / (PI / 28) - 1e-6)); for (var j = 1; j <= n; j++) out.push(br[k] + (br[k + 1] - br[k]) * j / n); }
    return out;
  }
  /* sweep a 2D profile [[off, y, shade?], ...] around the ellipse between params a0..a1. Faces point "left" of the
     profile direction: going up → faces the centre, going outward → faces up. Only the listed faces exist (single-sided). */
  function sweep(B, prof, a0, a1, segs, col, o) {
    o = o || {}; var fx = o.fx || FX_STONE;
    var c = (col && col.isColor) ? col : lin(col), SP = sweepParams(a0, a1); segs = SP.length - 1;
    for (var j = 0; j < prof.length - 1; j++) {
      var p0 = prof[j], p1 = prof[j + 1]; if (p1[3] === 'skip') continue;
      var dOff = p1[0] - p0[0], dy = p1[1] - p0[1], l = Math.hypot(dOff, dy); if (l < 1e-4) continue;
      var nO = -dy / l, nY = dOff / l, s0 = p0[2] == null ? 1 : p0[2], s1 = p1[2] == null ? 1 : p1[2];
      var c0 = [c.r * s0, c.g * s0, c.b * s0], c1 = [c.r * s1, c.g * s1, c.b * s1];
      for (var i = 0; i < segs; i++) {
        var a = SP[i], b = SP[i + 1];
        var A0 = P(a, p0[0], p0[1]), B0 = P(b, p0[0], p0[1]), B1 = P(b, p1[0], p1[1]), A1 = P(a, p1[0], p1[1]);
        var na = outN((a + b) / 2), nb = na;
        var Na = [na[0] * nO, nY, na[1] * nO], Nb = [nb[0] * nO, nY, nb[1] * nO];
        var u0 = i / segs * (o.uRep || 1), u1 = (i + 1) / segs * (o.uRep || 1);
        // CCW seen from the normal side: (A0, B0, B1, A1) when sweeping with decreasing... pick by test
        var ex = B0[0] - A0[0], ez = B0[2] - A0[2], fxx = A1[0] - A0[0], fy = A1[1] - A0[1], fz = A1[2] - A0[2];
        var gx = -ez * fy, gy = ez * fxx - ex * fz, gz = ex * fy;   // (B0-A0) x (A1-A0) with B0-A0 having y=0
        var dot = gx * Na[0] + gy * Na[1] + gz * Na[2];
        if (dot >= 0) B.quad(A0, B0, B1, A1, [Na, Nb, Nb, Na], [c0, c0, c1, c1], [[u0, 0], [u1, 0], [u1, 1], [u0, 1]], fx);
        else B.quad(B0, A0, A1, B1, [Nb, Na, Na, Nb], [c0, c0, c1, c1], [[u1, 0], [u0, 0], [u0, 1], [u1, 1]], fx);
      }
    }
  }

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

  function makeStoneTex() {
    var s = 512, K = 2, cv = canvas(s * K, s * K), c = cv.getContext('2d'), hv = canvas(s * K, s * K), h = hv.getContext('2d'), R = rng(77);
    c.scale(K, K); h.scale(K, K);
    c.fillStyle = '#b8b2a8'; c.fillRect(0, 0, s, s); h.fillStyle = '#909090'; h.fillRect(0, 0, s, s);
    var rows = 8, rh = s / rows;
    for (var r = 0; r < rows; r++) {
      var ws = [], sum = 0; while (sum < s) { var w = 78 + R() * 78; ws.push(w); sum += w; }
      var k = s / sum, x = R() * 120, y = r * rh;
      for (var i = 0; i < ws.length; i++) {
        var w2 = ws[i] * k;
        for (var rep = 0; rep < 2; rep++) {
          var bx = (x % s) - rep * s; if (bx + w2 < 0) continue;
          var tone = 168 + ((i * 7 + r * 13) % 5) * 9 + R() * 22, warm = (R() - 0.5) * 10;
          c.fillStyle = 'rgb(' + ((tone + warm) | 0) + ',' + ((tone) | 0) + ',' + ((tone - warm - 5) | 0) + ')';
          c.fillRect(bx, y, w2, rh);
          var gr = c.createLinearGradient(0, y, 0, y + rh);
          gr.addColorStop(0, 'rgba(255,250,240,0.20)'); gr.addColorStop(0.18, 'rgba(255,250,240,0)'); gr.addColorStop(0.75, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.22)');
          c.fillStyle = gr; c.fillRect(bx, y, w2, rh);
          c.strokeStyle = 'rgba(52,45,40,0.9)'; c.lineWidth = 3.2; c.strokeRect(bx, y, w2, rh);
          var hg = (150 + ((i * 5 + r * 3) % 4) * 14 + R() * 18) | 0; h.fillStyle = 'rgb(' + hg + ',' + hg + ',' + hg + ')'; h.fillRect(bx, y, w2, rh);
          h.strokeStyle = 'rgba(70,70,70,0.45)'; h.lineWidth = 8; h.strokeRect(bx, y, w2, rh); h.strokeStyle = '#262626'; h.lineWidth = 3.4; h.strokeRect(bx, y, w2, rh);
          c.strokeStyle = 'rgba(255,250,235,0.22)'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(bx + 3, y + rh - 3); c.lineTo(bx + 3, y + 3.5); c.lineTo(bx + w2 - 3, y + 3.5); c.stroke();
        }
        x += w2;
      }
    }
    for (i = 0; i < 9000; i++) { c.fillStyle = R() < 0.5 ? 'rgba(30,25,20,' + (0.04 + R() * 0.10) + ')' : 'rgba(255,250,240,' + (0.04 + R() * 0.08) + ')'; var d = 0.8 + R() * 2.4; c.fillRect(R() * s, R() * s, d, d); }
    for (i = 0; i < 70; i++) { c.fillStyle = 'rgba(35,28,22,' + (0.18 + R() * 0.2) + ')'; var ex = R() * s, ey = R() * s, ea = 1.5 + R() * 4, eb = 1 + R() * 2.5, er = R() * 3; c.beginPath(); c.ellipse(ex, ey, ea, eb, er, 0, TAU); c.fill(); h.fillStyle = 'rgba(40,40,40,0.75)'; h.beginPath(); h.ellipse(ex, ey, ea, eb, er, 0, TAU); h.fill(); }
    for (i = 0; i < 260; i++) { h.fillStyle = R() < 0.6 ? 'rgba(50,50,50,0.5)' : 'rgba(225,225,225,0.4)'; h.beginPath(); h.arc(R() * s, R() * s, 0.6 + R() * 1.6, 0, TAU); h.fill(); }
    for (i = 0; i < 14; i++) {   // cracks
      var cx = 40 + R() * (s - 80), cy = 40 + R() * (s - 80), an = R() * TAU; c.strokeStyle = 'rgba(40,32,26,0.55)'; c.lineWidth = 1.1; c.beginPath(); c.moveTo(cx, cy); h.beginPath(); h.moveTo(cx, cy);
      for (var j = 0; j < 7; j++) { an += (R() - 0.5) * 1.4; cx += Math.cos(an) * 7; cy += Math.sin(an) * 7; c.lineTo(cx, cy); h.lineTo(cx, cy); } c.stroke(); h.strokeStyle = '#1c1c1c'; h.lineWidth = 1.5; h.stroke();
    }
    for (i = 0; i < 26; i++) {   // rain streaks / weathering
      var sx = R() * s, sy = R() * s, sl = 50 + R() * 110, g2 = c.createLinearGradient(0, sy, 0, sy + sl);
      g2.addColorStop(0, 'rgba(30,24,20,0.16)'); g2.addColorStop(1, 'rgba(30,24,20,0)'); c.fillStyle = g2; c.fillRect(sx, sy, 3 + R() * 9, sl);
    }
    var nz = noiseCanvas(256, 5, 4);
    c.globalAlpha = 0.30; c.globalCompositeOperation = 'overlay'; c.drawImage(nz, 0, 0, s, s);
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 0.22; c.fillStyle = c.createPattern(nz, 'repeat'); c.fillRect(0, 0, s * K, s * K); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    h.globalCompositeOperation = 'overlay'; h.globalAlpha = 0.5; h.drawImage(nz, 0, 0, s, s);
    h.setTransform(1, 0, 0, 1, 0, 0); h.globalAlpha = 0.42; h.fillStyle = h.createPattern(nz, 'repeat'); h.fillRect(0, 0, s * K, s * K);
    return { map: mkTex(cv, true, true), nrm: mkTex(normalFromHeight(hv, 0.0042, true), false, true) };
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
    var s = 256, cv = canvas(s, s), c = cv.getContext('2d'), R = rng(4242);
    c.fillStyle = '#000'; c.fillRect(0, 0, s, s);
    for (var i = 0; i < 15; i++) {
      var x = (i % 4) * 64 + 32, y = ((i / 4) | 0) * 64 + 32, R2 = rng(100 + i * 31);
      c.strokeStyle = 'rgba(255,255,255,0.22)'; glyph(c, x, y, 19, R2, 11); R2 = rng(100 + i * 31);
      c.strokeStyle = 'rgba(255,255,255,0.5)'; glyph(c, x, y, 19, R2, 6.5); R2 = rng(100 + i * 31);
      c.strokeStyle = '#fff'; glyph(c, x, y, 19, R2, 3.2);
    }
    c.fillStyle = '#fff'; c.fillRect(196, 196, 56, 56);
    var t = mkTex(cv, false, true); return t;
  }

  function drawCrown(c, x, y, w, fill, stroke) {
    var h = w * 0.62; c.save(); c.translate(x, y);
    c.beginPath(); c.moveTo(-w / 2, h * 0.5); c.lineTo(-w / 2, -h * 0.15); c.lineTo(-w * 0.3, h * 0.12); c.lineTo(-w * 0.2, -h * 0.4); c.lineTo(-w * 0.08, h * 0.1);
    c.lineTo(0, -h * 0.62); c.lineTo(w * 0.08, h * 0.1); c.lineTo(w * 0.2, -h * 0.4); c.lineTo(w * 0.3, h * 0.12); c.lineTo(w / 2, -h * 0.15); c.lineTo(w / 2, h * 0.5); c.closePath();
    c.fillStyle = fill; c.fill(); if (stroke) { c.strokeStyle = stroke; c.lineWidth = Math.max(1, w * 0.035); c.stroke(); }
    c.fillStyle = stroke || fill; c.fillRect(-w / 2, h * 0.28, w, h * 0.07);
    [[-w / 2, -h * 0.15], [-w * 0.2, -h * 0.4], [0, -h * 0.62], [w * 0.2, -h * 0.4], [w / 2, -h * 0.15]].forEach(function (p) { c.beginPath(); c.arc(p[0], p[1] - w * 0.03, w * 0.045, 0, TAU); c.fillStyle = fill; c.fill(); });
    c.restore();
  }
  function drawStar4(c, x, y, r, fill) { c.beginPath(); for (var i = 0; i < 8; i++) { var a = i * PI / 4 - PI / 2, rr = i % 2 ? r * 0.28 : r; c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } c.closePath(); c.fillStyle = fill; c.fill(); }
  function drawFlameSigil(c, x, y, r, fill) {
    c.beginPath(); c.moveTo(x, y - r); c.bezierCurveTo(x + r * 0.9, y - r * 0.2, x + r * 0.75, y + r * 0.9, x, y + r);
    c.bezierCurveTo(x - r * 0.75, y + r * 0.9, x - r * 0.9, y - r * 0.1, x - r * 0.25, y - r * 0.35); c.bezierCurveTo(x - r * 0.1, y - r * 0.1, x + r * 0.1, y - r * 0.5, x, y - r); c.closePath(); c.fillStyle = fill; c.fill();
  }
  function makeBannerTex() {
    var cv = canvas(1024, 512), c = cv.getContext('2d'); c.scale(2, 2);
    var defs = [['#1d4f96', '#3f86d6', '#0f2c5c'], ['#8e1f1a', '#d04a36', '#551010'], ['#4a235f', '#7a3f96', '#2a1238']];
    for (var i = 0; i < 3; i++) {
      var x0 = i * 160, d = defs[i];
      var g = c.createLinearGradient(x0, 0, x0 + 160, 0);
      g.addColorStop(0, d[2]); g.addColorStop(0.25, d[0]); g.addColorStop(0.5, d[1]); g.addColorStop(0.78, d[0]); g.addColorStop(1, d[2]);
      c.fillStyle = g; c.fillRect(x0, 0, 160, 256);
      var g2 = c.createLinearGradient(0, 0, 0, 256); g2.addColorStop(0, 'rgba(0,0,0,0.35)'); g2.addColorStop(0.12, 'rgba(0,0,0,0)'); g2.addColorStop(1, 'rgba(0,0,0,0.25)'); c.fillStyle = g2; c.fillRect(x0, 0, 160, 256);
      c.strokeStyle = '#c9a44e'; c.lineWidth = 7; c.strokeRect(x0 + 9, 8, 142, 262);
      c.strokeStyle = 'rgba(255,235,170,0.7)'; c.lineWidth = 1.5; c.strokeRect(x0 + 16, 15, 128, 262);
      c.fillStyle = '#c9a44e'; c.fillRect(x0 + 9, 28, 142, 4);
      // emblem
      c.save(); c.shadowColor = 'rgba(0,0,0,0.5)'; c.shadowBlur = 6;
      c.strokeStyle = '#e2c377'; c.lineWidth = 3.5; c.beginPath(); c.arc(x0 + 80, 104, 44, 0, TAU); c.stroke();
      if (i === 0) { drawStar4(c, x0 + 80, 104, 36, '#eaf3ff'); c.strokeStyle = '#eaf3ff'; c.lineWidth = 5; c.beginPath(); c.moveTo(x0 + 48, 168); c.lineTo(x0 + 80, 186); c.lineTo(x0 + 112, 168); c.stroke(); c.beginPath(); c.moveTo(x0 + 56, 184); c.lineTo(x0 + 80, 198); c.lineTo(x0 + 104, 184); c.stroke(); }
      else if (i === 1) { drawFlameSigil(c, x0 + 80, 104, 32, '#ffe2b0'); c.fillStyle = '#ffe2b0'; c.beginPath(); c.moveTo(x0 + 80, 200); c.lineTo(x0 + 62, 168); c.lineTo(x0 + 98, 168); c.closePath(); c.fill(); }
      else { for (var k = 0; k < 16; k++) { var a = k * TAU / 16; c.strokeStyle = '#e2c377'; c.lineWidth = 3; c.beginPath(); c.moveTo(x0 + 80 + Math.cos(a) * 30, 104 + Math.sin(a) * 30); c.lineTo(x0 + 80 + Math.cos(a) * (k % 2 ? 38 : 42), 104 + Math.sin(a) * (k % 2 ? 38 : 42)); c.stroke(); } drawCrown(c, x0 + 80, 106, 44, '#f0d488', '#8a6a2a'); drawStar4(c, x0 + 80, 178, 16, '#f0d488'); }
      c.restore();
      // vertical fold shading
      for (k = 0; k < 5; k++) { c.fillStyle = 'rgba(0,0,0,0.10)'; c.fillRect(x0 + 18 + k * 30, 0, 7, 256); c.fillStyle = 'rgba(255,255,255,0.06)'; c.fillRect(x0 + 30 + k * 30, 0, 6, 256); }
      // swallowtail
      c.globalCompositeOperation = 'destination-out'; c.beginPath(); c.moveTo(x0 + 24, 257); c.lineTo(x0 + 80, 206); c.lineTo(x0 + 136, 257); c.closePath(); c.fill();
      c.fillRect(x0, 0, 3, 256); c.fillRect(x0 + 157, 0, 3, 256);
      c.globalCompositeOperation = 'source-over';
      // gold hem + tassel fringe along the swallowtail
      c.strokeStyle = '#d9b45c'; c.lineWidth = 3; c.lineJoin = 'miter'; c.beginPath(); c.moveTo(x0 + 22, 256); c.lineTo(x0 + 80, 203.5); c.lineTo(x0 + 138, 256); c.stroke();
      c.lineWidth = 1.6; c.lineCap = 'round';
      for (k = 0; k < 19; k++) { var fxp = x0 + 26 + k * 6, fyp = 204 + Math.abs(fxp - (x0 + 80)) * (52.5 / 58); c.strokeStyle = k % 2 ? '#f0d488' : '#b88f3a'; c.beginPath(); c.moveTo(fxp, fyp); c.lineTo(fxp, Math.min(255, fyp + 9)); c.stroke(); }
      // woven diaper pattern (subtle) + top rod sleeve
      c.globalAlpha = 0.07; c.strokeStyle = '#fff'; c.lineWidth = 0.8; c.beginPath(); for (k = -8; k < 16; k++) { c.moveTo(x0 + 18 + k * 12, 34); c.lineTo(x0 + 18 + k * 12 + 110, 200); c.moveTo(x0 + 142 - k * 12, 34); c.lineTo(x0 + 142 - k * 12 - 110, 200); } c.save(); c.beginPath(); c.rect(x0 + 18, 34, 124, 30); c.rect(x0 + 18, 150, 124, 44); c.clip(); c.beginPath(); for (k = -8; k < 16; k++) { c.moveTo(x0 + 18 + k * 12, 34); c.lineTo(x0 + 18 + k * 12 + 110, 200); c.moveTo(x0 + 142 - k * 12, 34); c.lineTo(x0 + 142 - k * 12 - 110, 200); } c.stroke(); c.restore(); c.globalAlpha = 1;
      c.fillStyle = 'rgba(0,0,0,0.35)'; c.fillRect(x0 + 3, 0, 154, 7); c.fillStyle = '#c9a44e'; c.fillRect(x0 + 3, 6, 154, 2);
    }
    c.fillStyle = '#fff'; c.fillRect(480, 0, 32, 256);
    var t = mkTex(cv, true, false); return t;
  }

  // floor ------------------------------------------------------------
  var FLOOR_HX = 840, FLOOR_HZ = 420;
  function paintFloor(q, torchPts) {
    var W = q >= 2 ? 4096 : 2048, H = Math.round(W * FLOOR_HZ / FLOOR_HX), S = W / (FLOOR_HX * 2);
    var cv = canvas(W, H), c = cv.getContext('2d'), bw = q >= 2 ? 2048 : 1024, bS = bw / (FLOOR_HX * 2);
    var bh = Math.round(bw * FLOOR_HZ / FLOOR_HX), bv = canvas(bw, bh), b = bv.getContext('2d'), R = rng(2024), i, k;
    c.setTransform(S, 0, 0, S, W / 2, H / 2); b.setTransform(bS, 0, 0, bS, bw / 2, bh / 2);
    var mw = 1024, mh = Math.round(mw * FLOOR_HZ / FLOOR_HX), mv = canvas(mw, mh), mr = mv.getContext('2d'), BR = 'rgb(0,104,150)';   // G = roughness, B = metalness
    mr.setTransform(mw / (FLOOR_HX * 2), 0, 0, mw / (FLOOR_HX * 2), mw / 2, mh / 2); mr.fillStyle = 'rgb(0,240,0)'; mr.fillRect(-FLOOR_HX, -FLOOR_HZ, FLOOR_HX * 2, FLOOR_HZ * 2);
    function isBrass(col) { return col === '#8d7448' || col === '#7b6540' || col === '#8a7046'; }
    function relief(g, w) { g.strokeStyle = 'rgba(215,215,215,0.85)'; g.lineWidth = w + 1.5; g.stroke(); g.strokeStyle = '#f4f4f4'; g.lineWidth = Math.max(0.8, w - 1.2); g.stroke(); }
    c.fillStyle = '#7c6a51'; c.fillRect(-FLOOR_HX, -FLOOR_HZ, FLOOR_HX * 2, FLOOR_HZ * 2);
    b.fillStyle = '#868686'; b.fillRect(-FLOOR_HX, -FLOOR_HZ, FLOOR_HX * 2, FLOOR_HZ * 2);
    function blob(x, y, r, col, a) { var g = c.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, 'rgba(' + col + ',' + a + ')'); g.addColorStop(1, 'rgba(' + col + ',0)'); c.fillStyle = g; c.fillRect(x - r, y - r, r * 2, r * 2); }
    for (i = 0; i < 1100; i++) blob((R() * 2 - 1) * FLOOR_HX, (R() * 2 - 1) * FLOOR_HZ, 30 + R() * 90, R() < 0.5 ? '150,128,96' : '84,70,54', 0.10 + R() * 0.12);
    function ev(x, y) { return Math.max(Math.abs(x) / RX, Math.abs(y) / RZ); }
    // --- irregular flagstones, fading into sand toward the wall
    var rowH = 42, y;
    for (y = -FLOOR_HZ; y < FLOOR_HZ; y += rowH) {
      var x = -FLOOR_HX - R() * 60;
      while (x < FLOOR_HX) {
        var w = 44 + R() * 44, cx = x + w / 2, cy = y + rowH / 2, e = ev(cx, cy), rr = Math.hypot(cx, cy);
        var cover = sstep(1.0, 0.52, e + (R() - 0.5) * 0.36);
        if (rr > 322 && e < 1.03 && cover > 0.08) {
          var j = 2.2, p = new Path2D();
          p.moveTo(x + 1.3 + R() * j, y + 1.3 + R() * j); p.lineTo(x + w - 1.3 - R() * j, y + 1.3 + R() * j); p.lineTo(x + w - 1.3 - R() * j, y + rowH - 1.3 - R() * j); p.lineTo(x + 1.3 + R() * j, y + rowH - 1.3 - R() * j); p.closePath();
          var tone = 58 + R() * 26, warm = 4 + R() * 10;
          c.globalAlpha = cover; c.fillStyle = 'rgb(' + ((tone + warm + 8) | 0) + ',' + ((tone + warm * 0.5 + 3) | 0) + ',' + (tone | 0) + ')'; c.fill(p);
          c.strokeStyle = 'rgba(28,22,17,0.85)'; c.lineWidth = 1.5; c.stroke(p);
          c.strokeStyle = 'rgba(235,220,190,0.16)'; c.lineWidth = 0.8; c.beginPath(); c.moveTo(x + 3, y + rowH - 4); c.lineTo(x + 3, y + 3.2); c.lineTo(x + w - 4, y + 3.2); c.stroke();
          c.globalAlpha = 1;
          b.globalAlpha = cover; b.fillStyle = 'rgb(' + ((150 + R() * 50) | 0) + ',0,0)'.replace(',0,0', ',' + 160 + ',' + 160); var gv = (150 + R() * 45) | 0; b.fillStyle = 'rgb(' + gv + ',' + gv + ',' + gv + ')'; b.fill(p);
          b.strokeStyle = '#2c2c2c'; b.lineWidth = 2.2; b.stroke(p); b.globalAlpha = 1;
        }
        x += w;
      }
    }
    // --- radial paving rings round the emblem
    var rings = [150, 186, 228, 274, 324];
    c.fillStyle = '#4b443c'; c.beginPath(); c.arc(0, 0, 326, 0, TAU); c.fill();
    b.fillStyle = '#9a9a9a'; b.beginPath(); b.arc(0, 0, 326, 0, TAU); b.fill();
    for (k = 0; k < rings.length - 1; k++) {
      var r0 = rings[k], r1 = rings[k + 1], n = Math.round(TAU * (r0 + r1) / 2 / (48 + k * 4)), off = R() * TAU;
      for (i = 0; i < n; i++) {
        var a0 = off + i / n * TAU, a1 = off + (i + 1) / n * TAU, pp = new Path2D();
        pp.arc(0, 0, r1 - 1, a0 + 1 / r1, a1 - 1 / r1); pp.arc(0, 0, r0 + 1, a1 - 1 / r0, a0 + 1 / r0, true); pp.closePath();
        var tn = (k % 2 ? 62 : 72) + R() * 22, wm = 4 + R() * 9;
        c.fillStyle = 'rgb(' + ((tn + wm + 7) | 0) + ',' + ((tn + wm * 0.5 + 2) | 0) + ',' + (tn | 0) + ')'; c.fill(pp);
        c.strokeStyle = 'rgba(24,19,15,0.9)'; c.lineWidth = 1.5; c.stroke(pp);
        gv = (160 + R() * 40) | 0; b.fillStyle = 'rgb(' + gv + ',' + gv + ',' + gv + ')'; b.fill(pp); b.strokeStyle = '#2c2c2c'; b.lineWidth = 2.2; b.stroke(pp);
      }
    }
    function ringStroke(r, w, col) { c.strokeStyle = col; c.lineWidth = w; c.beginPath(); c.arc(0, 0, r, 0, TAU); c.stroke();
      if (isBrass(col)) { mr.strokeStyle = BR; mr.lineWidth = w; mr.beginPath(); mr.arc(0, 0, r, 0, TAU); mr.stroke(); b.beginPath(); b.arc(0, 0, r, 0, TAU); relief(b, w);
        c.strokeStyle = 'rgba(255,236,180,0.35)'; c.lineWidth = Math.max(0.6, w * 0.22); c.beginPath(); c.arc(0, 0, r - w * 0.22, 0, TAU); c.stroke(); c.strokeStyle = 'rgba(30,20,8,0.4)'; c.beginPath(); c.arc(0, 0, r + w * 0.3, 0, TAU); c.stroke(); } }
    ringStroke(324, 7, '#2a2622'); ringStroke(324, 3.4, '#8d7448'); ringStroke(228, 4.5, '#2a2622'); ringStroke(228, 2, '#8d7448');
    // radial brass strips to the wall + medallions
    for (i = 0; i < 16; i++) {
      var an = i / 16 * TAU + TAU / 32, ca = Math.cos(an), sa = Math.sin(an), te = 0.86 * Math.min(RX / Math.abs(ca), RZ / Math.abs(sa));
      var lg = c.createLinearGradient(ca * 330, sa * 330, ca * te, sa * te); lg.addColorStop(0, 'rgba(30,25,20,0.8)'); lg.addColorStop(1, 'rgba(30,25,20,0.0)');
      c.strokeStyle = lg; c.lineWidth = 5; c.beginPath(); c.moveTo(ca * 328, sa * 328); c.lineTo(ca * te, sa * te); c.stroke();
      lg = c.createLinearGradient(ca * 330, sa * 330, ca * te, sa * te); lg.addColorStop(0, 'rgba(141,116,72,0.85)'); lg.addColorStop(1, 'rgba(141,116,72,0.0)');
      c.strokeStyle = lg; c.lineWidth = 2; c.stroke();
      var te2 = 330 + (te - 330) * 0.7; mr.strokeStyle = BR; mr.lineWidth = 2; mr.beginPath(); mr.moveTo(ca * 328, sa * 328); mr.lineTo(ca * te2, sa * te2); mr.stroke(); b.beginPath(); b.moveTo(ca * 328, sa * 328); b.lineTo(ca * te2, sa * te2); relief(b, 2);
    }
    var Rg = rng(99);
    // --- square border inlay: paved band + brass strips following the walls, corner medallions, inner brass square
    (function () {
      var e0 = 0.862, e1 = 0.9, x0 = RX * e0, x1 = RX * e1, z0 = RZ * e0, z1 = RZ * e1, n, j, band = new Path2D();
      band.rect(-x1, -z1, 2 * x1, 2 * z1); band.rect(-x0, -z0, 2 * x0, 2 * z0);
      c.fillStyle = '#4d463d'; c.fill(band, 'evenodd'); b.fillStyle = '#a4a4a4'; b.fill(band, 'evenodd');
      c.strokeStyle = 'rgba(24,19,15,0.85)'; c.lineWidth = 1.4; b.strokeStyle = '#2c2c2c'; b.lineWidth = 2.2;
      n = Math.round(2 * x1 / 46); c.beginPath(); b.beginPath();
      for (j = 0; j <= n; j++) { var jx = -x1 + 2 * x1 * j / n; [c, b].forEach(function (g) { g.moveTo(jx, -z1); g.lineTo(jx, -z0); g.moveTo(jx, z0); g.lineTo(jx, z1); }); }
      n = Math.round(2 * z1 / 46);
      for (j = 0; j <= n; j++) { var jz = -z1 + 2 * z1 * j / n; [c, b].forEach(function (g) { g.moveTo(-x1, jz); g.lineTo(-x0, jz); g.moveTo(x0, jz); g.lineTo(x1, jz); }); }
      c.stroke(); b.stroke();
      [[e1, 6, '#2a2622'], [e1, 2.8, '#8d7448'], [e0, 6, '#2a2622'], [e0, 2.8, '#8d7448'], [0.63, 4.5, '#2a2622'], [0.63, 2, '#8d7448']].forEach(function (d) { c.strokeStyle = d[2]; c.lineWidth = d[1]; c.strokeRect(-RX * d[0], -RZ * d[0], RX * 2 * d[0], RZ * 2 * d[0]);
        if (isBrass(d[2])) { mr.strokeStyle = BR; mr.lineWidth = d[1]; mr.strokeRect(-RX * d[0], -RZ * d[0], RX * 2 * d[0], RZ * 2 * d[0]); c.strokeStyle = 'rgba(255,236,180,0.35)'; c.lineWidth = 0.7; c.strokeRect(-RX * d[0] + 0.6, -RZ * d[0] + 0.6, RX * 2 * d[0] - 1.2, RZ * 2 * d[0] - 1.2); } });
      [e1, e0, 0.63].forEach(function (e) { b.beginPath(); b.rect(-RX * e, -RZ * e, RX * 2 * e, RZ * 2 * e); relief(b, 2.6); });
      b.strokeStyle = '#3a3a3a'; b.lineWidth = 3; b.strokeRect(-x1, -z1, 2 * x1, 2 * z1); b.strokeRect(-x0, -z0, 2 * x0, 2 * z0);
      var em = (e0 + e1) / 2, Rc = rng(321);
      for (j = 0; j < 4; j++) {
        var mx2 = (j & 1 ? 1 : -1) * RX * em, mz2 = (j & 2 ? 1 : -1) * RZ * em;
        c.fillStyle = '#2d2a2c'; c.beginPath(); c.arc(mx2, mz2, 40, 0, TAU); c.fill(); c.strokeStyle = '#8d7448'; c.lineWidth = 3; c.stroke();
        c.strokeStyle = '#1d1a18'; c.lineWidth = 1.2; c.beginPath(); c.arc(mx2, mz2, 44, 0, TAU); c.stroke(); c.strokeStyle = 'rgba(141,116,72,0.8)'; c.beginPath(); c.arc(mx2, mz2, 30, 0, TAU); c.stroke();
        drawStar4(c, mx2, mz2, 26, mx2 < 0 ? 'rgba(74,150,230,0.55)' : 'rgba(226,92,72,0.55)');
        c.strokeStyle = 'rgba(200,180,130,0.9)'; glyph(c, mx2, mz2, 9, Rc, 2);
        b.fillStyle = '#b4b4b4'; b.beginPath(); b.arc(mx2, mz2, 44, 0, TAU); b.fill(); b.strokeStyle = '#3a3a3a'; b.stroke();
      }
      // small rune studs where the inner brass square crosses the axes and diagonals
      for (j = 0; j < 8; j++) { var sa2 = j * Q4, sm = 0.63 * Math.min(RX / Math.abs(Math.cos(sa2) || 1e-9), RZ / Math.abs(Math.sin(sa2) || 1e-9)); if (j % 4 === 0 && Math.abs(Math.cos(sa2)) > 0.5) continue;
        var qx = Math.cos(sa2) * sm, qz = Math.sin(sa2) * sm; c.fillStyle = '#2d2a2c'; c.beginPath(); c.arc(qx, qz, 15, 0, TAU); c.fill(); c.strokeStyle = '#8d7448'; c.lineWidth = 2; c.stroke(); c.strokeStyle = 'rgba(190,170,120,0.85)'; glyph(c, qx, qz, 8, Rc, 1.7); }
    })();
    for (i = 0; i < 8; i++) {
      an = i / 8 * TAU; var mx = Math.cos(an) * 251, my = Math.sin(an) * 251;
      c.fillStyle = '#2d2a2c'; c.beginPath(); c.arc(mx, my, 17, 0, TAU); c.fill(); c.strokeStyle = '#8d7448'; c.lineWidth = 2; c.stroke();
      c.strokeStyle = 'rgba(190,170,120,0.85)'; glyph(c, mx, my, 9, Rg, 1.8);
    }
    // --- central emblem: crown + sunburst + rune rings
    c.fillStyle = '#34323a'; c.beginPath(); c.arc(0, 0, 150, 0, TAU); c.fill();
    b.fillStyle = '#b4b4b4'; b.beginPath(); b.arc(0, 0, 150, 0, TAU); b.fill();
    mr.fillStyle = 'rgb(0,150,36)'; mr.beginPath(); mr.arc(0, 0, 150, 0, TAU); mr.fill();
    ringStroke(141, 16, '#7b6540'); ringStroke(149.5, 2, '#1d1a18'); ringStroke(132.5, 1.6, '#1d1a18'); ringStroke(141, 1, 'rgba(240,220,160,0.35)');
    for (i = 0; i < 48; i++) { an = i / 48 * TAU; c.fillStyle = '#2a2622'; c.beginPath(); c.arc(Math.cos(an) * 141, Math.sin(an) * 141, 1.8, 0, TAU); c.fill(); }
    ringStroke(119, 22, '#26242b'); ringStroke(107.5, 1.2, '#8d7448'); ringStroke(130.5, 1.2, '#8d7448');
    for (i = 0; i < 24; i++) { an = i / 24 * TAU; c.save(); c.translate(Math.cos(an) * 119, Math.sin(an) * 119); c.rotate(an + PI / 2); c.strokeStyle = 'rgba(176,160,122,0.9)'; glyph(c, 0, 0, 7.5, Rg, 1.5); c.restore(); }
    for (i = 0; i < 32; i++) {
      an = i / 32 * TAU; var long = i % 2 === 0, rr0 = 54, rr1 = long ? 104 : 84, hw = long ? 0.075 : 0.05;
      c.beginPath(); c.moveTo(Math.cos(an - hw) * rr0, Math.sin(an - hw) * rr0); c.lineTo(Math.cos(an) * rr1, Math.sin(an) * rr1); c.lineTo(Math.cos(an + hw) * rr0, Math.sin(an + hw) * rr0); c.closePath();
      c.fillStyle = long ? '#8a7046' : '#9a9282'; c.fill(); c.strokeStyle = '#1d1a18'; c.lineWidth = 0.9; c.stroke();
      if (long) { c.beginPath(); c.moveTo(Math.cos(an - hw) * rr0, Math.sin(an - hw) * rr0); c.lineTo(Math.cos(an) * rr1, Math.sin(an) * rr1); c.lineTo(Math.cos(an) * rr0, Math.sin(an) * rr0); c.closePath(); c.fillStyle = 'rgba(0,0,0,0.22)'; c.fill(); }
    }
    c.fillStyle = '#25232a'; c.beginPath(); c.arc(0, 0, 52, 0, TAU); c.fill(); ringStroke(52, 4, '#8a7046'); ringStroke(46, 1, 'rgba(240,220,160,0.4)');
    drawCrown(c, 0, 2, 58, '#b09458', '#4e3d1e');
    drawCrown(b, 0, 2, 58, '#e6e6e6', '#707070'); drawCrown(mr, 0, 2, 58, BR, BR);
    b.strokeStyle = '#e0e0e0'; b.lineWidth = 3; b.beginPath(); b.arc(0, 0, 52, 0, TAU); b.stroke(); b.strokeStyle = '#6a6a6a'; b.lineWidth = 1.5; b.beginPath(); b.arc(0, 0, 107.5, 0, TAU); b.stroke(); b.beginPath(); b.arc(0, 0, 130.5, 0, TAU); b.stroke();
    c.fillStyle = '#b09458'; drawStar4(c, 0, -31, 7, '#cdb47a');
    // --- team start circles
    [[-(RX - 170), '74,150,230', 0], [RX - 170, '226,92,72', 1]].forEach(function (d) {
      var tx = d[0], col = d[1];
      blob(tx, 0, 150, col, 0.20);
      c.fillStyle = 'rgba(40,36,36,0.55)'; c.beginPath(); c.arc(tx, 0, 86, 0, TAU); c.fill();
      c.strokeStyle = 'rgba(' + col + ',0.75)'; c.lineWidth = 6; c.beginPath(); c.arc(tx, 0, 82, 0, TAU); c.stroke();
      c.strokeStyle = 'rgba(20,16,14,0.8)'; c.lineWidth = 1.5; c.beginPath(); c.arc(tx, 0, 86, 0, TAU); c.stroke(); c.beginPath(); c.arc(tx, 0, 78, 0, TAU); c.stroke();
      c.strokeStyle = 'rgba(' + col + ',0.55)'; c.lineWidth = 2; c.beginPath(); c.arc(tx, 0, 56, 0, TAU); c.stroke();
      for (var q2 = 0; q2 < 12; q2++) { var aa = q2 / 12 * TAU; c.save(); c.translate(tx + Math.cos(aa) * 67, Math.sin(aa) * 67); c.rotate(aa + PI / 2); c.strokeStyle = 'rgba(' + col + ',0.8)'; glyph(c, 0, 0, 6.5, Rg, 1.6); c.restore(); }
      if (d[2] === 0) drawStar4(c, tx, 0, 40, 'rgba(' + col + ',0.6)'); else drawFlameSigil(c, tx, 0, 34, 'rgba(' + col + ',0.6)');
      b.strokeStyle = '#484848'; b.lineWidth = 3; b.beginPath(); b.arc(tx, 0, 86, 0, TAU); b.stroke(); b.beginPath(); b.arc(tx, 0, 78, 0, TAU); b.stroke();
    });
    // --- drain grates
    [[-RX * 0.74, -RZ * 0.74], [RX * 0.74, -RZ * 0.74], [-RX * 0.74, RZ * 0.74], [RX * 0.74, RZ * 0.74], [0, -RZ * 0.76], [0, RZ * 0.76], [-RX * 0.5, 0], [RX * 0.5, 0]].forEach(function (g) {
      c.fillStyle = '#5a5248'; c.fillRect(g[0] - 27, g[1] - 27, 54, 54); c.strokeStyle = '#1b1714'; c.lineWidth = 1.5; c.strokeRect(g[0] - 27, g[1] - 27, 54, 54);
      c.fillStyle = '#0d0b0a'; c.fillRect(g[0] - 21, g[1] - 21, 42, 42);
      for (var q3 = 0; q3 < 6; q3++) { c.fillStyle = '#3d3a38'; c.fillRect(g[0] - 21 + q3 * 7.6 + 0.6, g[1] - 21, 3.4, 42); c.fillStyle = 'rgba(255,240,220,0.18)'; c.fillRect(g[0] - 21 + q3 * 7.6 + 0.6, g[1] - 21, 0.9, 42); }
      c.fillStyle = '#3d3a38'; c.fillRect(g[0] - 21, g[1] - 2, 42, 4);
      b.fillStyle = '#b8b8b8'; b.fillRect(g[0] - 27, g[1] - 27, 54, 54); b.fillStyle = '#101010'; b.fillRect(g[0] - 21, g[1] - 21, 42, 42);
      for (q3 = 0; q3 < 6; q3++) { b.fillStyle = '#a0a0a0'; b.fillRect(g[0] - 21 + q3 * 7.6 + 0.6, g[1] - 21, 3.4, 42); }
      blob(g[0], g[1] + 34, 46, '30,34,30', 0.35);
    });
    // --- cracks
    for (i = 0; i < 110; i++) {
      var px, py; do { px = (R() * 2 - 1) * RX; py = (R() * 2 - 1) * RZ; } while (ev(px, py) > 0.93);
      var dir = R() * TAU, steps = 7 + (R() * 14) | 0, path = new Path2D(); path.moveTo(px, py);
      for (k = 0; k < steps; k++) { dir += (R() - 0.5) * 1.3; px += Math.cos(dir) * (6 + R() * 12); py += Math.sin(dir) * (6 + R() * 12); path.lineTo(px, py); if (R() < 0.16) { var bd = dir + (R() < 0.5 ? 1 : -1) * (0.6 + R() * 0.6); path.lineTo(px + Math.cos(bd) * 16, py + Math.sin(bd) * 16); path.moveTo(px, py); } }
      c.save(); c.translate(0.7, 0.7); c.strokeStyle = 'rgba(240,225,195,0.13)'; c.lineWidth = 1; c.stroke(path); c.restore();
      c.strokeStyle = 'rgba(20,15,11,0.7)'; c.lineWidth = 0.9 + R() * 0.9; c.lineJoin = 'round'; c.stroke(path);
      b.strokeStyle = '#1a1a1a'; b.lineWidth = 2.4; b.stroke(path);
    }
    // --- scuffs / drag marks
    for (i = 0; i < 1600; i++) {
      do { px = (R() * 2 - 1) * RX; py = (R() * 2 - 1) * RZ; } while (ev(px, py) > 0.97);
      var sl = 8 + R() * 36, sd = R() * TAU; c.strokeStyle = R() < 0.6 ? 'rgba(214,198,166,' + (0.05 + R() * 0.09) + ')' : 'rgba(30,24,18,' + (0.06 + R() * 0.1) + ')';
      c.lineWidth = 0.8 + R() * 2.6; c.lineCap = 'round'; c.beginPath(); c.moveTo(px, py); c.quadraticCurveTo(px + Math.cos(sd) * sl * 0.5 + (R() - 0.5) * 8, py + Math.sin(sd) * sl * 0.5 + (R() - 0.5) * 8, px + Math.cos(sd) * sl, py + Math.sin(sd) * sl); c.stroke();
    }
    // --- old blood stains
    c.globalCompositeOperation = 'multiply';
    for (i = 0; i < 34; i++) {
      do { px = (R() * 2 - 1) * RX * 0.86; py = (R() * 2 - 1) * RZ * 0.86; } while (ev(px, py) > 0.84 || Math.hypot(px, py) < 60);
      var br = 9 + R() * 20, al = 0.35 + R() * 0.3;
      for (k = 0; k < 9; k++) { c.fillStyle = 'rgba(112,44,34,' + al + ')'; c.beginPath(); c.ellipse(px + (R() - 0.5) * br * 1.3, py + (R() - 0.5) * br * 1.3, br * (0.3 + R() * 0.6), br * (0.25 + R() * 0.5), R() * 3, 0, TAU); c.fill(); }
      var sdir = R() * TAU;
      for (k = 0; k < 16; k++) { var dd = br * (1.1 + R() * 2.6), da = sdir + (R() - 0.5) * 1.6; c.fillStyle = 'rgba(112,44,34,' + (al * 0.9) + ')'; c.beginPath(); c.arc(px + Math.cos(da) * dd, py + Math.sin(da) * dd, 0.7 + R() * 2.6, 0, TAU); c.fill(); }
      c.strokeStyle = 'rgba(120,52,40,' + (al * 0.7) + ')'; c.lineWidth = 3 + R() * 5; c.lineCap = 'round'; c.beginPath(); c.moveTo(px, py); c.lineTo(px + Math.cos(sdir) * br * 2.4, py + Math.sin(sdir) * br * 2.4); c.stroke();
    }
    c.globalCompositeOperation = 'source-over';
    // --- sand drifts against the wall, wall AO, pillar AO
    var ringP = ringParams(-30, 260);
    for (i = 0; i < ringP.length; i++) { var o2 = -10 - R() * 70, pa = ringP[i]; var dp = P(pa, o2, 0); blob(dp[0], dp[2], 34 + R() * 60, R() < 0.7 ? '152,130,98' : '170,148,112', 0.30 + R() * 0.25); }
    // sand ripples + mounds in the height field near the walls
    for (i = 0; i < ringP.length * 3; i++) {
      var rpa = ringP[i % ringP.length], rn = outN(rpa), rp = P(rpa, -6 - R() * R() * 120, 0), rl = 30 + R() * 60, tx2 = -rn[1], tz2 = rn[0], bend = (R() - 0.5) * 16;
      b.strokeStyle = i % 2 ? 'rgba(225,225,225,0.30)' : 'rgba(60,60,60,0.26)'; b.lineWidth = 3 + R() * 5; b.lineCap = 'round';
      b.beginPath(); b.moveTo(rp[0] - tx2 * rl, rp[2] - tz2 * rl); b.quadraticCurveTo(rp[0] - rn[0] * bend, rp[2] - rn[1] * bend, rp[0] + tx2 * rl, rp[2] + tz2 * rl); b.stroke();
    }
    for (k = 0; k < 16; k++) { c.strokeStyle = 'rgba(16,11,8,0.045)'; c.lineWidth = 10 + k * 7; c.strokeRect(-RX - 4, -RZ - 4, 2 * RX + 8, 2 * RZ + 8); }
    (G.OBSTACLES || []).forEach(function (ob) {
      var g = c.createRadialGradient(ob.x, ob.y, 44, ob.x, ob.y, 118); g.addColorStop(0, 'rgba(12,8,6,0.62)'); g.addColorStop(1, 'rgba(12,8,6,0)'); c.fillStyle = g; c.beginPath(); c.arc(ob.x, ob.y, 120, 0, TAU); c.fill();
      c.strokeStyle = 'rgba(141,116,72,0.5)'; c.lineWidth = 2; c.beginPath(); c.arc(ob.x, ob.y, 74, 0, TAU); c.stroke();
      c.strokeStyle = 'rgba(20,16,12,0.6)'; c.lineWidth = 1.2; c.beginPath(); c.arc(ob.x, ob.y, 77, 0, TAU); c.stroke();
    });
    // --- warm light pools under the wall torches (baked)
    c.globalCompositeOperation = 'lighter';
    (torchPts || []).forEach(function (t) { blob(t[0], t[1], 105, '255,150,70', 0.13); });
    c.globalCompositeOperation = 'source-over';
    // --- grain
    var nz = noiseCanvas(256, 11, 5);
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'overlay'; c.globalAlpha = 0.34; c.fillStyle = c.createPattern(nz, 'repeat'); c.scale(W / 2048 * 1.7, W / 2048 * 1.7); c.fillRect(0, 0, W, H); c.restore();
    b.save(); b.setTransform(1, 0, 0, 1, 0, 0); b.globalCompositeOperation = 'overlay'; b.globalAlpha = 0.5; b.fillStyle = b.createPattern(nz, 'repeat'); b.fillRect(0, 0, bw, bh); b.restore();
    return { map: mkTex(cv, true, false), nrm: mkTex(normalFromHeight(bv, 0.0036, false), false, false), mr: mkTex(mv, false, false), detail: mkTex(noiseCanvas(256, 31, 5), false, true) };
  }

  // ------------------------------------------------------------------ shader patches
  var U = {
    time: { value: 0 }, tStone: { value: null }, tStoneN: { value: null }, nrm: { value: 1 }, tRune: { value: null }, tDetail: { value: null },
    cam: { value: null }, fade: { value: null }, noFade: { value: null }, excite: { value: 0.5 }, px: { value: 800 }, pulse: { value: 1 }
  };
  var FADE_GLSL = [
    'uniform vec2 uFade; uniform vec3 uCam;',
    'float aDither(){ return fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(0.06711056,0.00583715)))); }',
    'void camFade(vec3 wp){ if(uFade.y>0.0){ float dc=distance(uCam, wp); if(dc<uFade.y && dc<mix(uFade.x,uFade.y,aDither())) discard; } }'
  ].join('\n');

  function patchStone(mat, fadeUniform, key) {
    mat.onBeforeCompile = function (sh) {
      sh.uniforms.tStone = U.tStone; sh.uniforms.tStoneN = U.tStoneN; sh.uniforms.uNrm = U.nrm; sh.uniforms.tRune = U.tRune; sh.uniforms.uTime = U.time; sh.uniforms.uFade = fadeUniform; sh.uniforms.uCam = U.cam; sh.uniforms.uPulse = U.pulse;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 aFx;\nvarying vec3 vWP; varying vec3 vWN; varying vec4 vFx; varying vec2 vUv2;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP=(modelMatrix*vec4(transformed,1.0)).xyz; vWN=normalize(mat3(modelMatrix)*objectNormal); vFx=aFx; vUv2=uv;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D tStone; uniform sampler2D tStoneN; uniform float uNrm; uniform sampler2D tRune; uniform float uTime; uniform float uPulse;\nvarying vec3 vWP; varying vec3 vWN; varying vec4 vFx; varying vec2 vUv2;\n' + FADE_GLSL)
        .replace('void main() {', 'void main() {\ncamFade(vWP);')
        .replace('#include <map_fragment>', [
          'vec3 bw=pow(abs(vWN),vec3(4.0)); bw/=(bw.x+bw.y+bw.z);',
          'const float SC=1.0/236.0;',
          'vec3 tri=texture2D(tStone,vWP.zy*SC).rgb*bw.x+texture2D(tStone,vWP.xz*SC).rgb*bw.y+texture2D(tStone,vWP.xy*SC).rgb*bw.z;',
          'float texAmt=step(0.9,vFx.a);',
          'diffuseColor.rgb*=mix(vec3(1.0),tri*1.75,texAmt);'
        ].join('\n'))
        .replace('#include <normal_fragment_maps>', [
          '#include <normal_fragment_maps>',
          'if(texAmt>0.5 && uNrm>0.0){',
          '  vec2 na=texture2D(tStoneN,vWP.zy*SC).xy*2.0-1.0, nb=texture2D(tStoneN,vWP.xz*SC).xy*2.0-1.0, nc=texture2D(tStoneN,vWP.xy*SC).xy*2.0-1.0;',
          '  vec3 wpn=vec3(0.0,na.y,na.x)*bw.x+vec3(nb.x,0.0,nb.y)*bw.y+vec3(nc.x,nc.y,0.0)*bw.z;',
          '  normal=normalize(normal+(viewMatrix*vec4(wpn,0.0)).xyz*uNrm);',
          '}'
        ].join('\n'))
        .replace('#include <emissivemap_fragment>', 'float gp=0.72+0.28*sin(uTime*1.7+vWP.x*0.013+vWP.z*0.011);\ntotalEmissiveRadiance+=vFx.rgb*(1.0-texAmt)*texture2D(tRune,vUv2).r*gp*uPulse;');
    };
    mat.customProgramCacheKey = function () { return 'ac_stone_' + (key || ''); };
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
    mat.customProgramCacheKey = function () { return 'ac_cloth'; };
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
          'vColor.xyz=mix(vColor.xyz,skin*0.62,aFx.x); vColor.xyz=mix(vColor.xyz,mix(vec3(0.035,0.025,0.02),vec3(0.30,0.20,0.10),fract(ph*3.7))*(0.6+0.8*step(0.85,fract(ph*11.3))),aFx.z); vColor.xyz*=0.45+0.55*clamp(position.y/40.0,0.0,1.0);'
        ].join('\n'))
        .replace('#include <begin_vertex>', [
          '#include <begin_vertex>',
          'float hot=step(0.55,ph2);',
          'float bob=pow(abs(sin(uTime*(2.2+ph*2.6)+ph*6.2831)),2.0)*(1.2+uExcite*hot*7.0);',
          'float wv=smoothstep(0.80,1.0,sin(atan(iPos.z,iPos.x)*2.0-uTime*0.9+ph*0.6))*8.0*uExcite;',
          'float hf=clamp(position.y/50.0,0.0,1.0);',
          'transformed.y+=(bob+wv)*(0.35+0.65*hf);',
          'transformed.x+=sin(uTime*(1.3+ph)+ph*40.0)*1.6*hf;',
          'transformed.y+=aFx.y*(2.0+3.0*sin(uTime*(5.0+ph*3.0)+ph*20.0))*uExcite;',
          'transformed.x+=aFx.y*sign(position.x)*sin(uTime*(4.0+ph*3.0)+ph*9.0)*2.5;',
          'if(uFade.y>0.0){ float dc=distance(uCam,iPos+vec3(0.0,30.0,0.0)); if(dc<mix(uFade.x,uFade.y,ph)) transformed*=0.0; }'
        ].join('\n'));
    };
    mat.customProgramCacheKey = function () { return 'ac_crowd'; };
    return mat;
  }

  var NOISE_GLSL = [
    'float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }',
    'float hash3(vec3 p){ return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453); }',
    'float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x), mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),f.x), f.y); }',
    'float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<5;i++){ s+=a*noise(p); p=p*2.03+vec2(17.3,9.1); a*=0.5; } return s; }'
  ].join('\n');

  // ------------------------------------------------------------------ sky
  var SUN_DIR = null, MOON1 = null, MOON2 = null, KEY_DIR = null;
  function buildSky(S) {
    var mat = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uSun: { value: SUN_DIR }, uMoon1: { value: MOON1 }, uMoon2: { value: MOON2 } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir=position; vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.0); gl_Position=p.xyww; }',
      fragmentShader: [
        'precision highp float;',
        'uniform float uTime; uniform vec3 uSun; uniform vec3 uMoon1; uniform vec3 uMoon2; varying vec3 vDir;',
        NOISE_GLSL,
        'vec3 stars(vec3 d,float sc,float thr,float amp){ vec3 sp=d*sc; vec3 ip=floor(sp); vec3 fp=fract(sp)-0.5; float r=hash3(ip);',
        '  vec3 so=(vec3(hash3(ip+1.7),hash3(ip+2.9),hash3(ip+4.3))-0.5)*0.6; float dd=length(fp-so);',
        '  float st=step(thr,r)*(smoothstep(0.17,0.0,dd)*0.55+smoothstep(0.07,0.0,dd)*1.5);',
        '  st*=0.62+0.38*sin(uTime*(1.2+r*37.0)+r*91.0); st*=0.25+2.4*pow(fract(r*13.7),2.0);',
        '  float k=fract(r*5.3); vec3 c=k<0.5?mix(vec3(0.60,0.74,1.0),vec3(1.0),k*2.0):mix(vec3(1.0),vec3(1.0,0.70,0.42),k*2.0-1.0);',
        '  return c*st*amp; }',
        'float crater(vec2 q,float seed){ vec2 g=floor(q), f=fract(q); float o=0.0;',
        '  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 c=vec2(float(i),float(j)); float h1=hash(g+c+seed); vec2 p=c+vec2(h1,fract(h1*17.3))*0.8+0.1-f;',
        '    float r=0.14+0.26*fract(h1*7.7); float dd=length(p)/r; o+=step(0.42,h1)*(smoothstep(0.72,1.0,dd)*smoothstep(1.28,1.0,dd)*0.34*(0.6+0.8*clamp(-p.x/r,-0.5,1.0))-smoothstep(1.0,0.45,dd)*0.20); }',
        '  return o; }',
        'vec4 moon(vec3 d, vec3 md, float rad, vec3 tint, vec3 ld, float seed){',
        '  vec3 rx=normalize(cross(vec3(0.0,1.0,0.0),md)); vec3 ry=cross(md,rx);',
        '  vec2 q=vec2(dot(d,rx),dot(d,ry))/rad; float r2=dot(q,q); float front=step(0.0,dot(d,md));',
        '  float halo=exp(-sqrt(r2)*0.85)*0.55*front;',
        '  if(r2<1.0 && front>0.5){',
        '    vec3 n=vec3(q,sqrt(1.0-r2)); float lit=clamp(dot(n,normalize(ld))*0.9+0.42,0.0,1.0);',
        '    float m=fbm(q*2.6+seed); float cr=smoothstep(0.52,0.62,noise(q*5.5+seed*3.0))*0.25;',
        '    float cr2=crater(q*3.1,seed)+0.55*crater(q*6.7+3.0,seed+5.0)+0.3*crater(q*13.0+9.0,seed+2.0);',
        '    vec3 c=tint*(0.70+0.34*m-cr+cr2*0.75+0.10*(fbm(q*11.0+seed)-0.5))*lit; c*=mix(0.66,1.0,sqrt(1.0-r2));',
        '    float edge=smoothstep(1.0,0.96,r2);',
        '    return vec4(c,edge);',
        '  }',
        '  return vec4(tint*halo,0.0);',
        '}',
        'void main(){',
        '  vec3 d=normalize(vDir); float h=d.y; float hh=max(h,0.0);',
        '  vec2 dxz=normalize(d.xz+vec2(1e-5));',
        '  float g=pow(clamp(dot(dxz,normalize(uSun.xz))*0.5+0.5,0.0,1.0),1.7);',
        '  vec3 zen=vec3(0.030,0.040,0.135);',
        '  vec3 mid=mix(vec3(0.150,0.105,0.330),vec3(0.400,0.150,0.360),g);',
        '  vec3 hor=mix(vec3(0.520,0.280,0.470),vec3(1.00,0.50,0.17),g);',
        '  vec3 col=mix(hor,mid,smoothstep(0.0,0.21,hh)); col=mix(col,zen,smoothstep(0.13,0.62,hh));',
        '  float sd=max(dot(d,normalize(uSun)),0.0);',
        '  col+=vec3(1.0,0.50,0.20)*pow(sd,5.0)*0.40+vec3(1.0,0.82,0.5)*pow(sd,48.0)*0.55;',
        // god rays fanning up from the sun
        '  vec3 sn=normalize(uSun); vec3 srx=normalize(cross(vec3(0.0,1.0,0.0),sn)); vec3 sry=cross(sn,srx);',
        '  vec2 sq=vec2(dot(d,srx),dot(d,sry)); float sa=atan(sq.y,sq.x);',
        '  float ray=pow(noise(vec2(sa*9.0,uTime*0.04))*0.6+noise(vec2(sa*23.0+4.0,uTime*0.07))*0.4,3.0);',
        '  col+=vec3(1.0,0.62,0.30)*ray*exp(-length(sq)*2.6)*1.5*step(0.0,dot(d,sn))*smoothstep(-0.01,0.05,h);',
        // stars
        '  float hz=smoothstep(0.03,0.30,h)*(1.0-0.75*g*(1.0-smoothstep(0.1,0.5,h)));',
        '  col+=(stars(d,170.0,0.90,1.0)+stars(d,340.0,0.84,0.42)+stars(d,84.0,0.972,2.4))*hz;',
        '  float mb=exp(-pow(dot(d,normalize(vec3(0.52,0.45,0.72)))*3.4,2.0)); col+=mix(vec3(0.16,0.14,0.36),vec3(0.36,0.20,0.34),fbm(d.xz*3.0))*mb*(0.25+0.75*fbm(d.xz*6.0+d.y*4.0))*0.30*hz;',
        // aurora on the dark side of the sky
        '  float ax=atan(-dxz.x*sign(uSun.z)*0.0+d.x,-d.z*sign(uSun.z));',
        '  float am=smoothstep(2.0,0.5,abs(ax))*smoothstep(0.07,0.2,h)*smoothstep(0.75,0.3,h);',
        '  float cur=fbm(vec2(ax*3.0+uTime*0.02,uTime*0.015));',
        '  float streak=noise(vec2(ax*46.0+cur*9.0,uTime*0.12))*0.7+0.3;',
        '  float band=exp(-pow((h-(0.24+0.16*(cur-0.5)))*9.0,2.0))+0.6*exp(-pow((h-(0.42+0.2*(cur-0.5)))*7.0,2.0));',
        '  col+=mix(vec3(0.10,0.85,0.62),vec3(0.50,0.28,0.95),smoothstep(0.18,0.5,h))*am*band*streak*0.34;',
        // moons
        '  vec4 m1=moon(d,normalize(uMoon1),0.073,vec3(1.0,0.93,0.80),vec3(-0.45,0.25,0.85),1.0);',
        '  col=mix(col+m1.rgb*(1.0-m1.a)*0.55,m1.rgb,m1.a);',
        '  vec4 m2=moon(d,normalize(uMoon2),0.026,vec3(0.62,0.86,0.95),vec3(0.8,0.3,0.5),7.0);',
        '  col=mix(col+m2.rgb*(1.0-m2.a)*0.4,m2.rgb,m2.a);',
        // cloud bands
        '  vec2 cp2=d.xz/(hh+0.42); float ci=fbm(cp2*vec2(0.9,2.7)+vec2(uTime*0.0045,uTime*0.002)+7.0);',
        '  float cim=smoothstep(0.50,0.82,ci)*smoothstep(0.05,0.22,h)*0.40;',
        '  col=mix(col,mix(vec3(0.30,0.20,0.42),vec3(1.0,0.56,0.36),g*smoothstep(0.55,0.05,h)),cim);',
        '  vec2 cp=d.xz/(hh+0.16); float cl=fbm(cp*vec2(1.3,1.3)+vec2(uTime*0.008,uTime*0.003)); float cl2=fbm(cp*3.1-vec2(uTime*0.012,0.0));',
        '  float cm=smoothstep(0.46,0.74,cl*0.75+cl2*0.25)*smoothstep(0.012,0.07,h)*smoothstep(0.60,0.16,h);',
        '  vec3 cc=mix(vec3(0.16,0.10,0.24),vec3(1.0,0.46,0.22),g*smoothstep(0.34,0.02,h)); cc=mix(cc,vec3(0.36,0.20,0.36),0.25*(1.0-g));',
        '  cc+=vec3(0.9,0.5,0.3)*smoothstep(0.55,0.9,cl2)*0.18*g;',
        '  cc+=vec3(1.0,0.58,0.30)*g*smoothstep(0.0,0.3,cm)*smoothstep(0.7,0.3,cm)*0.45;',
        '  cc*=0.82+0.36*smoothstep(0.3,0.8,cl2);',
        '  col=mix(col,cc,cm*0.84);',
        '  col=mix(col,hor*1.04,exp(-hh*30.0)*0.50);',
        // mountains (two layers of silhouettes)
        '  float m2h=0.022+0.085*fbm(dxz*2.3+3.0)+0.035*pow(noise(dxz*8.0+1.0),3.0);',
        '  float m1h=0.004+0.058*fbm(dxz*4.3+11.0);',
        '  vec3 farC=mix(vec3(0.20,0.13,0.29),hor*0.62,0.42+0.2*g);',
        '  farC=mix(farC,farC*1.25,smoothstep(m2h-0.03,m2h,h));',
        '  col=mix(col,farC,smoothstep(m2h+0.0015,m2h-0.0015,h));',
        '  vec3 nearC=mix(vec3(0.085,0.060,0.125),hor*0.30,0.30+0.15*g);',
        '  col=mix(col,nearC,smoothstep(m1h+0.0015,m1h-0.0015,h));',
        // distant city skyline with lit windows
        '  float ang=atan(d.z,d.x)*64.0; float bi=floor(ang), bf=fract(ang); float hb=hash(vec2(bi,3.0));',
        '  float rf=1.0-abs(bf-0.5)*2.0; float bh=step(0.22,hb)*(0.007+0.017*hb*hb+0.006*rf)+step(0.80,hb)*0.030*rf*rf+0.004;',
        '  float inb=step(h,bh)*step(0.05,bf)*step(bf,0.95);',
        '  vec3 cityC=mix(vec3(0.075,0.052,0.115),hor*0.26,0.25+0.2*g);',
        '  vec2 wg=vec2(bf*5.0,h*380.0); float wl=step(0.80,hash(floor(wg)+bi*7.0))*step(0.28,fract(wg.x))*step(fract(wg.x),0.72)*step(0.25,fract(wg.y))*step(fract(wg.y),0.75)*step(0.006,h);',
        '  col=mix(col,cityC+mix(vec3(1.0,0.62,0.26),vec3(1.0,0.84,0.55),hash(floor(wg)+3.0))*wl*0.85,inb);',
        '  col=mix(col,nearC*0.8,smoothstep(0.0,-0.02,h));',
        '  gl_FragColor=vec4(col,1.0);',
        '}'
      ].join('\n'),
      side: T3.BackSide, depthWrite: false, fog: false
    });
    var mesh = new T3.Mesh(new T3.SphereGeometry(6000, 32, 16), mat);
    mesh.frustumCulled = false; mesh.renderOrder = -10; mesh.matrixAutoUpdate = true;
    S.scene.add(mesh); S.sky = mesh;
  }

  // ------------------------------------------------------------------ distant spires + far ground
  function buildFar(S) {
    var B = new Batch(), R = rng(555), i, k;
    var hazeA = lin(0x3a2748), hazeB = lin(0x4a2f4e), win = lin(0xffc070);
    for (i = 0; i < 18; i++) {
      var a = i / 18 * TAU + R() * 0.25, dist = 3200 + R() * 1700, x = Math.cos(a) * dist, z = Math.sin(a) * dist;
      var toSun = clamp((-(Math.sin(a))) * 0.5 + 0.5, 0, 1);
      var col = hazeA.clone().lerp(hazeB, R()).lerp(lin(0x8a4a3a), toSun * 0.35 * (dist / 4200));
      var n = 1 + (R() * 3 | 0);
      for (k = 0; k < n; k++) {
        var h = 330 + R() * 700, r = 40 + R() * 55, ox = x + (R() - 0.5) * 420, oz = z + (R() - 0.5) * 420;
        B.add(cyl(r * 0.72, r, h, 7), M(ox, h / 2 - 20, oz, R() * 3), col, { fx: FX_FLAT });
        B.add(cyl(r * 0.95, r * 0.8, h * 0.05, 7), M(ox, h, oz), col, { fx: FX_FLAT });
        B.add(cyl(0.1, r * 0.9, h * (0.25 + R() * 0.3), 7), M(ox, h * 1.02 + h * 0.2, oz), col.clone().multiplyScalar(0.8), { fx: FX_FLAT });
        for (var w = 0; w < 5; w++) { var wa = Math.atan2(-oz, -ox) + (R() - 0.5) * 1.6, wy = h * (0.3 + R() * 0.62); B.add(box(8, 20, 8), M(ox + Math.cos(wa) * r * 0.82, wy, oz + Math.sin(wa) * r * 0.82, -wa), win, { fx: FX_FLAT }); }
      }
      if (R() < 0.6) { var bw = 500 + R() * 700; B.add(box(bw, 150 + R() * 160, 120), M(x, 60, z, -a + PI / 2), col.clone().multiplyScalar(0.9), { fx: FX_FLAT }); }
    }
    var mesh = new T3.Mesh(B.build(), new T3.MeshBasicMaterial({ vertexColors: true, fog: false }));
    mesh.frustumCulled = false; S.scene.add(mesh); S.statics.push(mesh);
    // dark terrain outside the colosseum (only visible from outside / above)
    var gg = new T3.RingGeometry(1, 7000, 48, 1); gg.rotateX(-PI / 2);
    var gm = new T3.Mesh(gg, new T3.MeshBasicMaterial({ color: lin(0x1c1420), fog: true }));
    gm.position.y = -6; S.scene.add(gm);
  }

  // ------------------------------------------------------------------ prop builders (all write into a Batch)
  var COL = {};
  function initColors() {
    COL.wall = lin(0x8f8170); COL.wallDark = lin(0x6f6457); COL.trim = lin(0xab9c82); COL.stand = lin(0x7d7367); COL.standDark = lin(0x5c544b);
    COL.iron = lin(0x2a292d); COL.ironL = lin(0x4a474a); COL.bronze = lin(0x8a6a3a); COL.gold = lin(0xd2a84c); COL.wood = lin(0x5a3d28); COL.woodD = lin(0x3a2618);
    COL.azure = lin(0x3f86d6); COL.crimson = lin(0xd04a36); COL.statue = lin(0xa9a294); COL.verdigris = lin(0x5f8f80); COL.purple = lin(0x5a2d78); COL.dark = lin(0x0e0c0c);
    COL.pillar = lin(0x978b79);
  }
  function teamCol(x) { return x < 0 ? COL.azure : COL.crimson; }
  function teamHex(x) { return x < 0 ? 0x4aa3ff : 0xff5a4a; }

  function addBrazier(B, S, m, scale, stone) {      // local origin at the base; returns nothing, registers a flame
    var s = scale || 1;
    if (stone !== false) { B.add(box(26, 22, 26), mul(m, M(0, 11 * s, 0, 0, 0, 0, s)), COL.trim, { ao: [0, 1e9, 1] }); B.add(box(30, 5, 30), mul(m, M(0, 24 * s, 0, 0, 0, 0, s)), COL.trim); }
    var y0 = stone !== false ? 26 * s : 0;
    B.add(cyl(4, 6, 14, 6), mul(m, M(0, y0 + 7 * s, 0, 0, 0, 0, s)), COL.iron, { fx: FX_FLAT });
    B.add(cyl(17, 7, 12, 10, true), mul(m, M(0, y0 + 20 * s, 0, 0, 0, 0, s)), COL.ironL, { fx: FX_FLAT });
    B.add(cyl(18.5, 17, 3, 10, true), mul(m, M(0, y0 + 27 * s, 0, 0, 0, 0, s)), COL.bronze, { fx: FX_FLAT });
    B.add(cyl(7.6, 7.6, 1.6, 10, true), mul(m, M(0, y0 + 14.2 * s, 0, 0, 0, 0, s)), COL.bronze, { fx: FX_FLAT });
    for (var lg = 0; lg < 3; lg++) { var lm = mul(m, M(0, y0, 0, lg * TAU / 3 + 0.5, 0, 0, s)); B.add(box(2, 19, 2.4), mul(lm, M(9.5, 9, 0, 0, 0, 0.62)), COL.iron, { fx: FX_FLAT }); B.add(box(5, 1.6, 3.4), mul(lm, M(15.6, 0.8, 0)), COL.iron, { fx: FX_FLAT }); B.add(sph(1.7, 5, 3), mul(lm, M(17.6, 25.5, 0)), COL.gold, { fx: FX_FLAT }); }
    var gl = glow(0xff7a22, 2.2);
    B.add(cyl(16, 16, 1, 10), mul(m, M(0, y0 + 25.5 * s, 0, 0, 0, 0, s)), 0x1a0a04, gl);
    _v.set(0, y0 + 25 * s, 0).applyMatrix4(m); S.flames.push([_v.x, _v.y, _v.z, 30 * s]);
  }
  function addTorch(B, S, m) {                      // wall torch; local +Z points out of the wall
    B.add(box(3, 3, 12), mul(m, M(0, 0, 6)), COL.iron, { fx: FX_FLAT });
    B.add(box(3, 12, 3), mul(m, M(0, 5, 11)), COL.iron, { fx: FX_FLAT });
    B.add(cyl(5.5, 3, 9, 6), mul(m, M(0, 14, 11)), COL.ironL, { fx: FX_FLAT });
    B.add(cyl(5, 5, 1, 6), mul(m, M(0, 18.6, 11)), 0x1a0a04, glow(0xff7a22, 2.2));
    B.add(box(16, 20, 1.5), mul(m, M(0, 8, 0.8)), COL.bronze, { fx: FX_FLAT });
    B.add(box(11, 15, 1), mul(m, M(0, 8, 1.7)), COL.iron, { fx: FX_FLAT }); B.add(cyl(0.2, 3.2, 2.6, 4, true), mul(m, M(0, 13, 2.6, 0, PI / 2)), COL.gold, { fx: FX_FLAT });
    B.add(box(2.2, 2.2, 14), mul(m, M(0, -3.5, 5.6, 0, 0.62)), COL.iron, { fx: FX_FLAT });
    B.add(cyl(6.3, 6.0, 1.6, 6, true), mul(m, M(0, 17.4, 11)), COL.bronze, { fx: FX_FLAT }); B.add(cyl(3.6, 3.3, 1.4, 6, true), mul(m, M(0, 10.6, 11)), COL.bronze, { fx: FX_FLAT });
    _v.set(0, 18, 11).applyMatrix4(m); S.flames.push([_v.x, _v.y, _v.z, 15]);
  }
  function addShield(B, m, col, r, R) {             // round shield hanging on a wall with crossed swords behind
    r = r || 14;
    for (var k = -1; k <= 1; k += 2) {
      var sm = mul(m, M(0, 0, 1.6, 0, 0, k * 0.72));
      B.add(box(2.6, r * 3.3, 1.2), mul(sm, M(0, r * 0.2, 0)), 0x9ea2a8, { fx: FX_FLAT });
      B.add(box(r * 0.8, 2.2, 2.2), mul(sm, M(0, -r * 1.05, 0)), COL.bronze, { fx: FX_FLAT });
      B.add(box(2.2, r * 0.5, 2.2), mul(sm, M(0, -r * 1.35, 0)), COL.woodD, { fx: FX_FLAT });
    }
    B.add(cyl(r, r, 2.4, 12), mul(m, M(0, 0, 3.2, 0, PI / 2)), col, { fx: FX_FLAT });
    B.add(cyl(r * 1.08, r * 1.08, 1.6, 12), mul(m, M(0, 0, 2.6, 0, PI / 2)), COL.bronze, { fx: FX_FLAT });
    B.add(cyl(r * 0.2, r * 0.42, 3.4, 8), mul(m, M(0, 0, 5.6, 0, PI / 2)), COL.gold, { fx: FX_FLAT });
    B.add(box(r * 1.7, 2, 0.8), mul(m, M(0, 0, 4.6)), COL.gold, { fx: FX_FLAT });
    B.add(box(2, r * 1.7, 0.8), mul(m, M(0, 0, 4.6)), COL.gold, { fx: FX_FLAT });
  }
  function addRack(B, m) {                           // weapon rack: bar + spear, axe, sword, mace
    B.add(box(54, 3, 3), mul(m, M(0, 20, 2)), COL.wood, { fx: FX_FLAT }); B.add(box(54, 3, 3), mul(m, M(0, -14, 2)), COL.wood, { fx: FX_FLAT });
    B.add(cyl(1, 1, 62, 5), mul(m, M(-20, 6, 4)), COL.wood, { fx: FX_FLAT }); B.add(cyl(0.2, 2.6, 10, 4), mul(m, M(-20, 41, 4)), 0xa6aab0, { fx: FX_FLAT });
    B.add(cyl(1.1, 1.1, 46, 5), mul(m, M(-7, 0, 4)), COL.woodD, { fx: FX_FLAT }); B.add(box(13, 11, 1.4), mul(m, M(-3, 18, 4)), 0x8f9399, { fx: FX_FLAT });
    B.add(box(3.2, 40, 1.2), mul(m, M(7, 4, 4)), 0xa6aab0, { fx: FX_FLAT }); B.add(box(11, 2.2, 2.2), mul(m, M(7, -17, 4)), COL.bronze, { fx: FX_FLAT }); B.add(box(2, 8, 2), mul(m, M(7, -22, 4)), COL.woodD, { fx: FX_FLAT });
    B.add(cyl(1.1, 1.1, 40, 5), mul(m, M(20, -2, 4)), COL.wood, { fx: FX_FLAT }); B.add(sph(5, 6, 4), mul(m, M(20, 20, 4)), COL.ironL, { fx: FX_FLAT });
  }
  function addChain(B, m, x0, x1, y, sag) {          // swag of chain between two rings (local XY plane on the wall)
    var n = 9, px = x0, py = y;
    for (var i = 1; i <= n; i++) {
      var t = i / n, x = x0 + (x1 - x0) * t, yy = y - sag * 4 * t * (1 - t), dx = x - px, dy = yy - py, l = Math.hypot(dx, dy);
      B.add(box(l + 0.6, 2.1, 2.1), mul(m, M((x + px) / 2, (yy + py) / 2, 2.5, 0, 0, Math.atan2(dy, dx))), i % 2 ? COL.iron : COL.ironL, { fx: FX_FLAT });
      px = x; py = yy;
    }
    B.add(cyl(3, 3, 2, 6), mul(m, M(x0, y, 1.5, 0, PI / 2)), COL.ironL, { fx: FX_FLAT }); B.add(cyl(3, 3, 2, 6), mul(m, M(x1, y, 1.5, 0, PI / 2)), COL.ironL, { fx: FX_FLAT });
  }
  function addBarrel(B, m, s) {
    var o = { fx: FX_FLAT }, mm = mul(m, M(0, 0, 0, 0, 0, 0, s));
    B.add(cyl(7, 5.8, 9, 10, true), mul(mm, M(0, 4.5, 0)), COL.wood, o); B.add(cyl(5.8, 7, 9, 10, true), mul(mm, M(0, 13.5, 0)), COL.wood, o);
    B.add(cyl(5.3, 5.3, 0.6, 10), mul(mm, M(0, 17.3, 0)), COL.woodD, o);
    B.add(cyl(6.3, 6.1, 1.5, 10, true), mul(mm, M(0, 2.4, 0)), COL.ironL, o); B.add(cyl(7.3, 7.3, 1.5, 10, true), mul(mm, M(0, 9, 0)), COL.ironL, o); B.add(cyl(6.1, 6.3, 1.5, 10, true), mul(mm, M(0, 15.6, 0)), COL.ironL, o);
  }
  function addCrate(B, m, s, R) {
    var o = { fx: FX_FLAT }, cm = mul(m, M(0, 0, 0, (R() - 0.5) * 0.4, 0, 0, s)), i;
    B.add(box(12, 12, 12), mul(cm, M(0, 6, 0)), COL.wood, o);
    for (i = -1; i <= 1; i += 2) { B.add(box(13, 1.8, 1.2), mul(cm, M(0, 6 + i * 5.2, 6.1)), COL.woodD, o); B.add(box(1.8, 13, 1.2), mul(cm, M(i * 5.2, 6, 6.1)), COL.woodD, o); B.add(box(1.8, 1.2, 13), mul(cm, M(i * 5.2, 12.1, 0)), COL.woodD, o); B.add(box(1.2, 13, 1.8), mul(cm, M(i * 6.1, 6, 5.2)), COL.woodD, o); }
    B.add(box(1.5, 14.5, 0.9), mul(cm, M(0, 6, 6.2, 0, 0, 0.78)), COL.woodD, o); B.add(box(13, 1.5, 0.9), mul(cm, M(0, 12.2, 0, 0, 0, 0)), COL.woodD, o);
  }
  var _amph = null;
  function addAmphora(B, m, s, col) {
    if (!_amph) _amph = new T3.LatheGeometry([[0.1, 0], [2.3, 0.4], [3.2, 3], [5.6, 9], [6, 13], [4.7, 17.5], [2.2, 20], [2, 23], [3.3, 24.5], [2.7, 25.2]].map(function (p) { return new T3.Vector2(p[0], p[1]); }), 8);
    var mm = mul(m, M(0, 0, 0, 0, 0, 0, s)), o = { fx: FX_FLAT };
    B.add(_amph, mm, col, o); B.add(cyl(4.9, 5.9, 1.2, 8, true), mul(mm, M(0, 14.6, 0)), COL.woodD, o);
    for (var i = -1; i <= 1; i += 2) B.add(box(1.2, 6.5, 1.2), mul(mm, M(i * 4.3, 20.4, 0, 0, 0, i * 0.55)), col, o);
  }
  function addProps(B, m, R, wx) {                     // decorative clutter hugging the wall base: nothing reaches further than 16 units from the wall
    var k = (R() * 5) | 0, x = (R() - 0.5) * 26, terra = lin(0x9a5a3a), ochre = lin(0xa98450), o = { fx: FX_FLAT };
    if (k === 0) { addBarrel(B, mul(m, M(x, 0, 9.2)), 1); addBarrel(B, mul(m, M(x + 14.5, 0, 9.6, 1)), 0.84); if (R() < 0.6) addAmphora(B, mul(m, M(x - 12, 0, 10.5)), 0.8, terra); }
    else if (k === 1) { addCrate(B, mul(m, M(x, 0, 8.4)), 1, R); addCrate(B, mul(m, M(x + 2, 12, 7.6)), 0.7, R); addBarrel(B, mul(m, M(x - 15, 0, 9.4)), 0.9); }
    else if (k === 2) { addAmphora(B, mul(m, M(x, 0, 10)), 1, terra); addAmphora(B, mul(m, M(x + 11, 0, 10.8, 2)), 0.78, ochre); addAmphora(B, mul(m, M(x - 10, 0, 10.6, 4)), 0.66, terra); }
    else if (k === 3) {                               // discarded shields + a broken spear leaning on the plinth
      var sm = mul(m, M(x, 9.6, 12.2, 0, PI / 2 - 0.42));
      B.add(cyl(9.2, 9.2, 1.3, 12), sm, teamCol(wx), o); B.add(cyl(9.9, 9.9, 0.9, 12, true), sm, COL.bronze, o); B.add(sph(2.6, 6, 4), mul(sm, M(0, 1.2, 0)), COL.gold, o);
      sm = mul(m, M(x + 17, 7.4, 11.6, 0.3, PI / 2 - 0.5));
      B.add(box(13, 1.2, 16), sm, COL.woodD, o); B.add(box(14, 1.5, 2), mul(sm, M(0, 0.3, 0)), COL.ironL, o); B.add(sph(2, 5, 3), mul(sm, M(0, 1, 0)), COL.ironL, o);
      B.add(cyl(0.9, 0.9, 44, 5), mul(m, M(x - 14, 20, 7.5, 0, -0.22, 0.12)), COL.wood, o); B.add(cyl(0.15, 2.2, 8, 4), mul(m, M(x - 16.5, 42.8, 2.9, 0, -0.22, 0.12)), 0xa6aab0, o);
    } else { addCrate(B, mul(m, M(x - 8, 0, 8.4)), 0.95, R); addAmphora(B, mul(m, M(x + 8, 0, 10.2)), 0.85, ochre); B.add(box(16, 3.2, 11), mul(m, M(x + 24, 1.6, 9.5, 0.2)), lin(0x8a7a5e), o); B.add(box(15, 2.8, 10), mul(m, M(x + 24.5, 4.6, 9.3, -0.1)), lin(0x7c6e58), o); }
  }
  var _archPlate = null, _archUnit = null;
  function archPlateGeo() {                           // flat arch (w 1, h 1) in the XY plane, facing +Z
    if (_archPlate) return _archPlate;
    var sh = new T3.Shape(); sh.moveTo(-0.5, 0); sh.lineTo(0.5, 0); sh.lineTo(0.5, 0.62); sh.absarc(0, 0.62, 0.5, 0, PI, false); sh.lineTo(-0.5, 0);
    _archPlate = new T3.ShapeGeometry(sh, 6); return _archPlate;
  }
  function addAlcove(B, m, w, h) {                    // dark barred arch recess on a wall (fake depth)
    B.add(archPlateGeo(), mul(m, M(0, 0, 0.9, 0, 0, 0, w + 7, h + 5, 1)), COL.trim);
    B.add(archPlateGeo(), mul(m, M(0, 0, 1.5, 0, 0, 0, w, h, 1)), 0x0b0908, { fx: FX_FLAT });
    for (var i = -2; i <= 2; i++) B.add(box(1.8, h * (0.93 - Math.abs(i) * 0.06), 1.8), mul(m, M(i * w / 6, h * (0.93 - Math.abs(i) * 0.06) / 2, 2.6)), COL.ironL, { fx: FX_FLAT });
    B.add(box(w, 2, 1.8), mul(m, M(0, h * 0.34, 2.8)), COL.ironL, { fx: FX_FLAT }); B.add(box(w * 0.98, 2, 1.8), mul(m, M(0, h * 0.64, 2.8)), COL.ironL, { fx: FX_FLAT });
  }
  function addStatue(B, m, variant, sc) {             // champion statue on a plinth, facing local +Z
    var c = COL.statue, s = sc || 1, o = { ao: [0, 1e9, 1] };
    function a(g, lm, col, oo) { B.add(g, mul(m, mul(M(0, 0, 0, 0, 0, 0, s), lm)), col || c, oo || o); }
    a(box(44, 26, 44), M(0, 13, 0), COL.trim); a(box(50, 5, 50), M(0, 2.5, 0), COL.wall); a(box(48, 4, 48), M(0, 28, 0), COL.trim);
    a(box(30, 10, 1), M(0, 14, 22.6), 0x1a1208, glow(0xffc060, 0.9, 3 + variant));
    a(box(40, 3, 40), M(0, 31.5, 0), COL.wall); a(box(36, 14, 0.8), M(0, 14, 22.2), COL.wallDark);
    for (var lg = -1; lg <= 1; lg += 2) {
      a(cyl(5.3, 4.3, 21, 6), M(lg * 8, 43.5, lg < 0 ? 0 : 2)); a(cyl(6.6, 5.5, 16, 6), M(lg * 8, 61, lg < 0 ? 0 : 1.5)); a(sph(4.8, 6, 4), M(lg * 8, 53, lg < 0 ? 3 : 5));
      a(box(11, 5, 15), M(lg * 8, 33.5, lg < 0 ? 2 : 4)); a(cyl(5.9, 5.6, 3, 6, true), M(lg * 8, 47, lg < 0 ? 0 : 2));
      a(sph(9.6, 7, 4), M(lg * 20, 105, 0, 0, 0, 0, 1, 0.8, 1)); a(cyl(11.5, 10, 4, 7, true), M(lg * 21, 100, 0, 0, 0, lg * -0.35, 1, 1, 0.9));
    }
    a(cyl(12, 17.5, 17, 8, true), M(0, 70, 0, 0, 0, 0, 1, 1, 0.74));
    for (lg = 0; lg < 6; lg++) a(box(4.4, 15, 1.6), M(Math.sin((lg - 2.5) * 0.42) * 15.6, 69, Math.cos((lg - 2.5) * 0.42) * 11.4 , (lg - 2.5) * 0.42, 0.2), lin(0x9a9285));
    a(cyl(13.6, 12.2, 4.5, 8), M(0, 80, 0, 0, 0, 0, 1, 1, 0.74)); a(box(7, 6, 2.4), M(0, 80, 10.2), COL.trim);
    a(cyl(17.2, 12.6, 26, 8), M(0, 95, 0, 0, 0, 0, 1, 1, 0.70));
    a(box(3.4, 20, 3), M(0, 95, 11.2, 0, -0.1)); a(box(20, 3, 3), M(0, 101, 11.0, 0, -0.1));
    a(cyl(4.2, 5.4, 7, 6), M(0, 110.5, 0));
    a(sph(8, 8, 6), M(0, 119, 0)); a(cyl(8.7, 9.0, 7.5, 8, true), M(0, 121.5, 0)); a(sph(8.6, 8, 3), M(0, 124, 0, 0, 0, 0, 1, 0.62, 1));
    a(box(2.6, 13, 19), M(0, 129, -1.5)); a(box(11, 2.4, 1.2), M(0, 119.5, 8.2), lin(0x38342f)); a(box(2.2, 8, 1.4), M(0, 116.5, 8.3));
    a(box(34, 62, 2.6), M(0, 75, -11, 0, 0.11), lin(0x8f887c)); a(box(26, 52, 2.2), M(-6, 66, -13.5, 0.25, 0.16), lin(0x857e73)); a(box(26, 52, 2.2), M(6, 66, -13.5, -0.25, 0.16), lin(0x99917f));
    if (variant === 0) {   // greatsword, point down, both hands
      a(cyl(3.9, 3.3, 28, 6), M(-17, 90, 6, 0, -0.5, -0.35)); a(cyl(3.9, 3.3, 28, 6), M(17, 90, 6, 0, -0.5, 0.35)); a(sph(4.4, 6, 4), M(-6, 99, 14)); a(sph(4.4, 6, 4), M(6, 99, 14));
      a(box(5, 70, 2), M(0, 62, 15), COL.verdigris, { fx: FX_FLAT }); a(box(26, 3.5, 4), M(0, 98, 15), COL.bronze, { fx: FX_FLAT }); a(box(3.5, 13, 3.5), M(0, 105, 15), COL.bronze, { fx: FX_FLAT });
    } else {               // spear + tower shield
      a(cyl(3.9, 3.3, 30, 6), M(-21, 88, 2)); a(cyl(3.9, 3.3, 30, 6), M(21, 96, 6, 0, -1.1, 0)); a(sph(4.4, 6, 4), M(22.5, 90, 18));
      a(cyl(1.5, 1.5, 150, 5), M(23, 95, 18), COL.bronze, { fx: FX_FLAT }); a(cyl(0.2, 4, 16, 4), M(23, 176, 18), COL.verdigris, { fx: FX_FLAT });
      a(box(26, 46, 3), M(-23, 74, 9, 0.25), COL.verdigris, { fx: FX_FLAT }); a(sph(5, 6, 4), M(-23.5, 76, 11.5), COL.bronze, { fx: FX_FLAT });
    }
  }
  function addBanner(Bc, m, w, h, kind, phase, amp) { // hanging cloth banner; top edge at local y=0, facing +Z
    var g = new T3.PlaneGeometry(w, h, 2, 7); g.translate(0, -h / 2, 0);
    var u0 = kind * 160 / 512;
    Bc.add(g, m, 0xffffff, { uv: [u0 + 0.004, 0, u0 + 160 / 512 - 0.004, 1], sway: { axis: 'y', len: h, phase: phase, amp: amp } });
    g.dispose();
  }
  function addPennant(Bc, m, len, hgt, col, phase) {  // triangular pennant from a pole; extends along local +X
    var g = new T3.PlaneGeometry(len, hgt, 6, 1); g.translate(len / 2, 0, 0);
    var p = g.attributes.position; for (var i = 0; i < p.count; i++) { var t = p.getX(i) / len; p.setY(i, p.getY(i) * (1 - t * 0.92)); }
    Bc.add(g, m, col, { uv: [0.95, 0.2, 0.99, 0.8], sway: { axis: 'x', len: len, phase: phase, amp: hgt * 0.35 } });
    g.dispose();
  }

  // ------------------------------------------------------------------ wall, gates, stands
  var GATE_A = 0.0996;         // wall opens for the gatehouse between ±GATE_A around a=0 and a=PI
  var TIER = { n: 4, depth: 50, rise: 32, off0: 40, y0: 124 };
  var TOWER_OFF = 44, SEAT_SP = 25.5;
  var PROM_Y = 244, PROM_OFF = 240, COLN_OFF = 272, FACADE_OFF = 336, TOP_Y = 396;

  function buildStructure(S) {
    var B = S.bCast, Bs = S.bStand, Bc = S.bCloth, Bd = S.bDeco, R = rng(31337), R3 = rng(9091), i, k;
    // ---- arena wall (inner face + top only — single sided)
    var wallProf = [[-9, 0, 0.5], [-9, 9, 0.66], [-2, 17, 0.8], [0, 17, 0.72], [0, 84, 1.0], [-5, 89, 1.06], [-5, 99, 1.1], [-1, 103, 0.92], [-4, 105, 1.05], [-4, 114, 1.12], [10, 114, 1.05]];
    [[GATE_A, PI - GATE_A], [PI + GATE_A, TAU - GATE_A]].forEach(function (r) { sweep(B, wallProf, r[0], r[1], 72, COL.wall); });
    // walkway + stepped tiers (risers face the arena, treads face up)
    var prof = [[10, 114, 0.9], [10, 106, 0.7], [40, 106, 0.86]];
    for (k = 0; k < TIER.n; k++) {
      var o0 = TIER.off0 + k * TIER.depth, y0 = TIER.y0 + k * TIER.rise;
      prof.push([o0, y0 - 3, 0.62], [o0 - 2, y0 - 3, 1.05], [o0 - 2, y0, 1.1], [o0 + 16.6, y0, 0.84], [o0 + 16.6, y0 + 7, 0.9], [o0 + 33.3, y0 + 7, 0.8], [o0 + 33.3, y0 + 14, 0.88], [o0 + 50, y0 + 14, 0.74]);
    }
    prof.push([PROM_OFF, PROM_Y - 3, 0.6], [PROM_OFF - 3, PROM_Y - 3, 1.08], [PROM_OFF - 3, PROM_Y, 1.12], [FACADE_OFF, PROM_Y, 0.8]);
    sweep(Bs, prof, 0, TAU, 128, COL.stand);
    // the top-of-wall parapet's back face needs to read from the stands side? no — stay single sided.
    // ---- merlons along the parapet
    var mer = ringParams(3, 252);
    for (i = 0; i < mer.length; i++) { var am = mer[i]; if (gateZ(am, 3) < 114 || cornerD(am, 3) < 16) continue; if (i % 2) B.add(box(13, 7, 13), mul(frame(am, 3, 114), M(0, 3.5, 0)), COL.trim, { jit: 0.08, R: R }); }
    // ---- dentil course under the wall cornice
    var den = ringParams(0, 468);
    for (i = 0; i < den.length; i++) { if (gateZ(den[i]) < 112 || cornerD(den[i]) < 8) continue; Bd.add(box(6, 5, 5), mul(frame(den[i], 0, 81), M(0, 0, 2.2)), COL.trim, { inOnly: true }); }
    // ---- bays: buttresses + decoration
    var NB = 72, bays = ringParams(0, NB, 0.5), edges = ringParams(0, NB, 0);
    S.torchPts = [];
    for (i = 0; i < NB; i++) {
      var ae = edges[i], ab = bays[i];
      if (gateZ(ae) > 140 && cornerD(ae) > 40) {
        var fm = frame(ae, 0, 0);
        B.add(box(20, 100, 9), mul(fm, M(0, 50, 3.5)), COL.wallDark, { ao: [0, 60, 0.6], inOnly: true });
        B.add(box(24, 12, 12), mul(fm, M(0, 6, 4)), COL.wall, { inOnly: true });
        B.add(box(24, 6, 12), mul(fm, M(0, 100, 4)), COL.trim, { inOnly: true });
        B.add(box(16, 18, 5), mul(fm, M(0, 84, 9.5, 0, 0.35)), COL.trim, { inOnly: true });
        B.add(box(11, 13, 1), mul(fm, M(0, 60, 8.2)), 0x14100a, glow(P(ae, 0, 0)[0] < 0 ? 0x4aa3ff : 0xff5a4a, 0.9, i % 15));
        Bd.add(box(3, 78, 2.6), mul(fm, M(-8.5, 55, 8.6)), COL.wall, { inOnly: true }); Bd.add(box(3, 78, 2.6), mul(fm, M(8.5, 55, 8.6)), COL.wall, { inOnly: true });
        Bd.add(box(15, 2.4, 2.2), mul(fm, M(0, 69.5, 8.6)), COL.trim, { inOnly: true }); Bd.add(box(15, 2.4, 2.2), mul(fm, M(0, 50.5, 8.6)), COL.trim, { inOnly: true });
        Bd.add(box(26, 5, 15), mul(fm, M(0, 14.5, 5)), COL.trim, { inOnly: true }); Bd.add(cyl(0.2, 6.5, 3, 4, true), mul(fm, M(0, 34, 8.4, PI / 4, PI / 2)), COL.trim);
        if (i % 5 === 2) addBrazier(B, S, mul(frame(ae, 3, 114), M(0, 0, 0)), 0.95);
      }
      if (gateZ(ab) < 150) continue;
      var bm = frame(ab, 0, 0), wx = P(ab, 0, 0)[0], kind = i % 4;
      B.inOnly = true;
      if (kind === 0) {
        B.add(cyl(1.6, 1.6, 34, 5), mul(bm, M(0, 96, 5, 0, 0, PI / 2)), COL.bronze, { fx: FX_FLAT });
        addBanner(S.bClothW, mul(bm, M(0, 95, 4.2)), 30, 68, wx < 0 ? 0 : 1, i * 1.7, 2.6);
      } else if (kind === 1 || kind === 3) {
        addTorch(B, S, mul(bm, M(0, 58, 0)));
        var tp = P(ab, -42, 0); S.torchPts.push([tp[0], tp[2]]);
        if (kind === 1) { addChain(B, bm, -34, -9, 70, 14); addChain(B, bm, 9, 34, 70, 14); }
        else { addAlcove(B, mul(bm, M(-25, 20, 0)), 16, 30); addAlcove(B, mul(bm, M(25, 20, 0)), 16, 30); }
      } else {
        if ((i >> 2) % 2) { addShield(B, mul(bm, M(0, 56, 0)), teamCol(wx), 15, R); }
        else addRack(B, mul(bm, M(0, 48, 0)));
      }
      B.inOnly = false;
      // carved nailhead studs on the cornice band, clutter + sand at the wall base (decorative, non-shadowing)
      for (k = -1; k <= 1; k++) { if (k === 0 && kind === 0) continue; Bd.add(cyl(0.2, 4.6, 2.4, 4, true), mul(bm, M(k * 23, 94, 5.6, PI / 4, PI / 2)), COL.trim); }
      Bd.add(box(62, 1.6, 1.6), mul(bm, M(0, 87.4, 4.2)), COL.wallDark, { inOnly: true });
      if (cornerD(ab) > 60 && (kind === 1 || kind === 2 || R3() < 0.45)) addProps(Bd, bm, R3, wx);
      if (R3() < 0.7) Bd.add(sph(1, 8, 4), mul(bm, M((R3() - 0.5) * 50, -0.8, 4, 0, 0, 0, 24 + R3() * 18, 3.6 + R3() * 3.2, 11 + R3() * 3)), lin(0x6f5d46), { fx: FX_FLAT, jit: 0.1, R: R3 });
    }
    // ---- stand details: vomitoria (dark arches) in the risers, aisle stairs
    var vom = ringParams(TIER.off0 + 2 * TIER.depth - 2, 36, 0.5);
    for (i = 0; i < vom.length; i++) {
      if (gateZ(vom[i], 138) < 170 || cornerD(vom[i], 138) < 70) continue;
      var vy = TIER.y0 + TIER.rise + 14;
      var vm = frame(vom[i], TIER.off0 + 2 * TIER.depth - 2, vy);
      Bs.add(archPlateGeo(), mul(vm, M(0, 0, 0.6, 0, 0, 0, 22, 15, 1)), COL.trim); Bs.add(archPlateGeo(), mul(vm, M(0, 0, 1.1, 0, 0, 0, 17, 13, 1)), 0x0b0908, { fx: FX_FLAT });
    }
    S.aisles = ringParams(140, 28, 0.5);
    for (i = 0; i < S.aisles.length; i++) {
      for (k = 0; k < TIER.n; k++) for (var st = 0; st < 3; st++) {
        var so = TIER.off0 + k * TIER.depth + st * 16.67 + 12.5, sy = TIER.y0 + k * TIER.rise + st * 7;
        Bs.add(box(15, 3.5, 8.3), mul(frame(S.aisles[i], so, sy), M(0, 1.75, 0)), COL.trim, { inOnly: true });
      }
    }
    // ---- promenade: colonnade, arches, entablature
    var NC = 112, cols = ringParams(COLN_OFF, NC, 0), cg = cyl(7.4, 8.6, 96, 8, true);
    var sh = new T3.Shape(); sh.moveTo(0, 0); sh.lineTo(0.1, 0);
    for (k = 0; k <= 10; k++) { var t = k / 10 * PI; sh.lineTo(0.5 - Math.cos(t) * 0.4, Math.sin(t) * 24); }
    sh.lineTo(1, 0); sh.lineTo(1, 28); sh.lineTo(0, 28); sh.lineTo(0, 0);
    var archG = new T3.ExtrudeGeometry(sh, { depth: 12, bevelEnabled: false, curveSegments: 4 });
    for (i = 0; i < NC; i++) {
      var ca = cols[i], cm = frame(ca, COLN_OFF, PROM_Y);
      Bs.add(box(22, 8, 22), mul(cm, M(0, 4, 0)), COL.trim); Bs.add(cg, mul(cm, M(0, 56, 0)), COL.trim, { ao: [PROM_Y, PROM_Y + 60, 0.72] });
      Bs.add(cyl(11, 7.6, 8, 8, true), mul(cm, M(0, 100, 0)), COL.trim); Bs.add(box(24, 5, 24), mul(cm, M(0, 106.5, 0)), COL.trim);
      var p0 = P(ca, COLN_OFF, PROM_Y + 109), p1 = P(cols[(i + 1) % NC], COLN_OFF, PROM_Y + 109);
      var dx = p1[0] - p0[0], dz = p1[2] - p0[2], L = Math.hypot(dx, dz), am2 = new T3.Matrix4();
      // X = chord, Y up, Z = X x Y (points outward or inward — arch is symmetric)
      am2.set(dx, 0, -dz / L, p0[0] + dz / L * 6, 0, 1, 0, p0[1], dz, 0, dx / L, p0[2] - dx / L * 6, 0, 0, 0, 1);
      Bs.add(archG, am2, COL.stand, { ao: [PROM_Y + 109, PROM_Y + 137, 0.7] });
      Bs.add(cyl(10.2, 10.2, 3.2, 8, true), mul(cm, M(0, 9.6, 0)), COL.trim); Bs.add(cyl(8.9, 8.9, 2, 8, true), mul(cm, M(0, 95, 0)), COL.trim);
      // hanging banner in every second arch
      var mid = (ca + (cols[(i + 1) % NC] + (i === NC - 1 ? TAU : 0))) / 2;
      Bs.add(box(7.5, 14, 15), mul(frame(mid, COLN_OFF, PROM_Y + 109), M(0, 27, 0)), COL.trim, { inOnly: true });
      if (i % 2 === 0) {
        var bx = P(mid, COLN_OFF, 0), royal = bx[2] < -(RZ + 150) && Math.abs(bx[0]) < 300;
        addBanner(Bc, mul(frame(mid, COLN_OFF - 2, PROM_Y + 104), M(0, 0, 0)), 34, 74, royal ? 2 : (bx[0] < 0 ? 0 : 1), i * 2.3, 3.2);
      }
      if (i % 3 === 0) {
        var pm = frame(ca, COLN_OFF, TOP_Y);
        Bs.add(cyl(1.3, 1.6, 58, 5), mul(pm, M(0, 29, 0)), COL.bronze, { fx: FX_FLAT }); Bs.add(sph(3, 6, 4), mul(pm, M(0, 59, 0)), COL.gold, { fx: FX_FLAT });
        addPennant(Bc, mul(pm, M(0, 50, 0, 0.5)), 44, 14, (P(ca, 0, 0)[0] < 0 ? lin(0x4a90e0) : lin(0xe0523c)), i * 1.3);
      }
    }
    var ent = [[COLN_OFF - 9, PROM_Y + 137, 0.62], [COLN_OFF - 9, PROM_Y + 139, 0.9], [COLN_OFF - 11, PROM_Y + 141, 1.0], [COLN_OFF - 11, PROM_Y + 148, 1.08], [COLN_OFF - 14, PROM_Y + 150, 1.1], [COLN_OFF - 14, PROM_Y + 154, 1.12], [COLN_OFF + 14, PROM_Y + 154, 0.9]];
    sweep(Bs, ent, 0, TAU, 144, COL.trim);
    sweep(Bs, [[COLN_OFF + 9, PROM_Y + 137, 0.6], [COLN_OFF - 9, PROM_Y + 137, 0.6]], 0, TAU, 144, COL.standDark);   // soffit (faces down — far beyond the camera band)
    // ---- outer façade (faces outward only; lies beyond the gameplay camera band)
    var fac = [[FACADE_OFF + 16, 0, 0.5], [FACADE_OFF + 12, 30, 0.6], [FACADE_OFF + 6, 30, 0.7], [FACADE_OFF + 6, 128, 0.8], [FACADE_OFF + 10, 132, 0.95], [FACADE_OFF + 6, 136, 0.8], [FACADE_OFF + 6, PROM_Y - 4, 0.9], [FACADE_OFF + 10, PROM_Y, 1.0], [FACADE_OFF + 10, PROM_Y + 14, 1.0], [FACADE_OFF, PROM_Y + 14, 1.0], [FACADE_OFF, PROM_Y, 0.8]];
    var facR = fac.slice().reverse(); sweep(Bs, facR, 0, TAU, 144, COL.wall);
    var fa = ringParams(FACADE_OFF + 6, 104, 0.5);
    for (i = 0; i < fa.length; i++) for (k = 0; k < 2; k++) {
      var fmx = frame(fa[i], FACADE_OFF + 6.6, 36 + k * 104); var flip = mul(fmx, M(0, 0, 0, PI));
      Bs.add(archPlateGeo(), mul(flip, M(0, 0, 0.4, 0, 0, 0, 46, 64, 1)), COL.trim); Bs.add(archPlateGeo(), mul(flip, M(0, 0, 1, 0, 0, 0, 38, 58, 1)), 0x0d0a0a, { fx: FX_FLAT });
    }
    // ---- promenade statues + braziers (front edge)
    var NP = 48, pp = ringParams(PROM_OFF + 14, NP, 0.5);
    for (i = 0; i < NP; i++) {
      var pa = pp[i], px = P(pa, PROM_OFF + 14, PROM_Y);
      if (Math.abs(px[0]) < 170 && px[2] < 0) continue;
      var pfm = frame(pa, PROM_OFF + 14, PROM_Y);
      if (i % 2 === 0) addStatue(Bs, pfm, (i >> 1) % 2, 1.0); else addBrazier(Bs, S, pfm, 1.25);
    }
  }

  function buildGatehouse(S, side) {                 // side 0: -X (azure), 1: +X (crimson)
    var B = S.bCast, a = side ? 0 : PI, fm = frame(a, 0, 0), tc = side ? COL.crimson : COL.azure, th = side ? 0xff5a4a : 0x4aa3ff, R = rng(700 + side), i;
    var o = { inOnly: true };
    var sh = new T3.Shape(); sh.moveTo(-112, 0); sh.lineTo(112, 0); sh.lineTo(112, 236); sh.lineTo(-112, 236); sh.lineTo(-112, 0);
    var hole = new T3.Path(); hole.moveTo(-52, 0); hole.lineTo(-52, 66); hole.absarc(0, 66, 52, PI, 0, true); hole.lineTo(52, 0); hole.lineTo(-52, 0); sh.holes.push(hole);
    var eg = new T3.ExtrudeGeometry(sh, { depth: 100, bevelEnabled: false, curveSegments: 12 });
    B.add(eg, mul(fm, M(0, 0, -88)), COL.wall, { inOnly: true, ao: [0, 90, 0.62] }); eg.dispose();
    // voussoirs with team runes round the arch + keystone
    for (i = 0; i <= 10; i++) {
      var t = PI - i / 10 * PI, vx = Math.cos(t) * 61, vy = 66 + Math.sin(t) * 61;
      B.add(box(17, 17, 5), mul(fm, M(vx, vy, 13, 0, 0, t - PI / 2)), COL.trim, o);
      B.add(box(11, 11, 1), mul(fm, M(vx, vy, 16, 0, 0, t - PI / 2)), 0x14100a, glow(th, 1.5, (i * 3 + side * 5) % 15));
    }
    B.add(box(24, 30, 9), mul(fm, M(0, 132, 14)), COL.trim, o); B.add(box(12, 14, 1), mul(fm, M(0, 134, 19)), 0x14100a, glow(th, 1.8, 7));
    for (i = -1; i <= 1; i += 2) { B.add(box(20, 66, 8), mul(fm, M(i * 63, 33, 13)), COL.trim, { inOnly: true, ao: [0, 40, 0.6] }); B.add(box(26, 8, 10), mul(fm, M(i * 63, 68, 14)), COL.trim, o); addTorch(B, S, mul(fm, M(i * 63, 84, 12))); }
    B.add(box(226, 8, 6), mul(fm, M(0, 152, 13)), COL.trim, o); B.add(box(226, 5, 5), mul(fm, M(0, 214, 13)), COL.trim, o);
    for (i = -5; i <= 5; i++) B.add(box(15, 16, 12), mul(fm, M(i * 20, 244, 5)), COL.trim, { jit: 0.06, R: R });
    B.add(box(224, 2, 100), mul(fm, M(0, 235.2, -38)), COL.wallDark, o);
    // team crest
    var cm = mul(fm, M(0, 184, 12.5));
    B.add(cyl(27, 27, 3, 16), mul(cm, M(0, 0, 1.5, 0, PI / 2)), COL.bronze, { fx: FX_FLAT }); B.add(cyl(23, 23, 3, 16), mul(cm, M(0, 0, 2.6, 0, PI / 2)), tc, { fx: FX_FLAT });
    B.add(box(34, 5, 2), mul(cm, M(0, 0, 4.6, 0, 0, PI / 4)), COL.gold, { fx: FX_FLAT }); B.add(box(34, 5, 2), mul(cm, M(0, 0, 4.6, 0, 0, -PI / 4)), COL.gold, { fx: FX_FLAT }); B.add(sph(6, 8, 5), mul(cm, M(0, 0, 5)), COL.gold, { fx: FX_FLAT });
    for (i = -1; i <= 1; i += 2) { addAlcove(B, mul(fm, M(i * 62, 166, 12)), 10, 30); addBanner(S.bClothW, mul(fm, M(i * 84, 146, 14.5)), 28, 84, side, i + side * 3, 2.4); B.add(cyl(1.5, 1.5, 32, 5), mul(fm, M(i * 84, 147, 15, 0, 0, PI / 2)), COL.bronze, { fx: FX_FLAT }); }
    // portcullis winch: cog wheels, brackets and chains on the gatehouse face
    var Bd = S.bDeco, irf = { fx: FX_FLAT }, kk;
    for (i = -1; i <= 1; i += 2) {
      var wm = mul(fm, M(i * 40, 199, 16));
      Bd.add(cyl(9, 9, 3, 12), mul(wm, M(0, 0, 1.5, 0, PI / 2)), COL.ironL, irf); Bd.add(cyl(6.4, 6.4, 3.6, 12, true), mul(wm, M(0, 0, 1.6, 0, PI / 2)), COL.iron, irf);
      for (kk = 0; kk < 8; kk++) { var ka2 = kk / 8 * TAU + 0.2; Bd.add(box(3.4, 3, 3), mul(wm, M(Math.cos(ka2) * 10, Math.sin(ka2) * 10, 1.5, 0, 0, ka2)), COL.iron, irf); }
      Bd.add(cyl(2.7, 2.7, 6, 8), mul(wm, M(0, 0, 3, 0, PI / 2)), COL.bronze, irf);
      Bd.add(box(5, 22, 2), mul(wm, M(0, 0, 4.6, 0, 0, 0.5)), COL.iron, irf); Bd.add(box(5, 22, 2), mul(wm, M(0, 0, 4.6, 0, 0, -0.5)), COL.iron, irf);
      Bd.add(box(26, 4, 4), mul(wm, M(i * 4, -12.5, 0.5)), COL.iron, irf);
      for (kk = 0; kk < 13; kk++) Bd.add(box(kk % 2 ? 2.8 : 1.4, 6, kk % 2 ? 1.4 : 2.8), mul(wm, M(-i * 9.2, -3 - kk * 5.6, 1.6)), kk % 2 ? COL.ironL : COL.iron, irf);
      Bd.add(cyl(3.2, 4.4, 9, 6), mul(wm, M(i * 12, -18, 1)), COL.iron, irf);       // counterweight
      for (kk = 0; kk < 3; kk++) Bd.add(box(1.4, 5.6, 1.4), mul(wm, M(i * 12, -3.5 - kk * 5.2, 1.6)), COL.ironL, irf);
    }
    for (i = -1; i <= 1; i += 2) for (kk = 0; kk < 5; kk++) Bd.add(cyl(0.2, 3.2, 2.4, 4, true), mul(fm, M(i * 63, 8 + kk * 12.5, 17.2, PI / 4, PI / 2)), COL.bronze, irf);
    // flanking towers
    for (i = -1; i <= 1; i += 2) {
      var tm = mul(fm, M(i * 116, 0, -14));
      B.add(cyl(30, 33, 262, 14, true), mul(tm, M(0, 131, 0)), COL.wall, { inOnly: true, ao: [0, 100, 0.6] });
      B.add(cyl(36, 31, 12, 14, true), mul(tm, M(0, 256, 0)), COL.trim, o); B.add(cyl(36, 36, 8, 14, true), mul(tm, M(0, 266, 0)), COL.trim, o);
      B.add(cyl(33, 33, 6, 14, true), mul(tm, M(0, 120, 0)), COL.trim, o); B.add(cyl(35, 34, 14, 14, true), mul(tm, M(0, 7, 0)), COL.wallDark, o);
      var gl = glow(th, 1.5); gl.uv = [0, 0.75 - side * 0.25, 2, 1 - side * 0.25];
      B.add(cyl(31.4, 31.6, 14, 14, true), mul(tm, M(0, 190, 0)), 0x14100a, gl);
      B.add(cyl(32.6, 32.6, 3, 14, true), mul(tm, M(0, 199, 0)), COL.bronze, { fx: FX_FLAT }); B.add(cyl(32.6, 32.6, 3, 14, true), mul(tm, M(0, 181, 0)), COL.bronze, { fx: FX_FLAT });
      for (var k = 0; k < 8; k++) { var ka = k / 8 * TAU; B.add(box(13, 13, 8), mul(tm, M(Math.cos(ka) * 32, 276, Math.sin(ka) * 32, -ka + PI / 2)), COL.trim); }
      B.add(cyl(36, 36, 1, 14), mul(tm, M(0, 263, 0)), COL.wallDark, o);
      addAlcove(B, mul(tm, M(0, 60, 31.5)), 7, 26); addAlcove(B, mul(tm, M(0, 214, 30.5)), 7, 24);
      addBrazier(S.bStand, S, mul(tm, M(0, 262, 0)), 1.5, false);
    }
    // portcullis (separate mesh so it can slide)
    var Bp = new Batch(), ir = { fx: FX_FLAT };
    for (i = -4; i <= 4; i++) { Bp.add(box(5, 122, 5), M(i * 12, 61, 0, PI / 4), i % 2 ? COL.iron : COL.ironL, ir); Bp.add(cyl(3.6, 0.2, 10, 4), M(i * 12, -4, 0), COL.ironL, ir); }
    Bp.add(box(110, 9, 6.5), M(0, 123, 0), COL.iron, ir); Bp.add(box(110, 2, 7.5), M(0, 119, 0), COL.bronze, ir);
    for (i = -1; i <= 1; i += 2) { Bp.add(box(4, 120, 6), M(i * 53, 62, 0), COL.iron, ir); Bp.add(cyl(4.6, 4.6, 2.4, 8), M(i * 30, 123, 3.6, 0, PI / 2), COL.bronze, ir); Bp.add(box(1.6, 30, 1.6), M(i * 30, 142, 3.4), COL.ironL, ir); }
    for (i = 0; i < 6; i++) { Bp.add(box(108, 5, 3.5), M(0, 8 + i * 22, 0), COL.iron, ir); for (var q = -4; q <= 4; q++) Bp.add(sph(3.4, 5, 3), M(q * 12, 8 + i * 22, 2.6), COL.bronze, ir); }
    var pm = new T3.Mesh(Bp.build(), S.mat.stone); pm.castShadow = true;
    _v.set(0, 0, -12).applyMatrix4(fm); pm.position.copy(_v); pm.rotation.y = side ? -PI / 2 : PI / 2;
    pm.userData.y0 = 6; S.scene.add(pm); S.gates.push(pm);
    // tunnel: inward-facing dark box with a faint torch glow at the far end
    var tb = new T3.BoxGeometry(104, 124, 200), tc2 = [], tp = tb.attributes.position;
    for (i = 0; i < tp.count; i++) { var f = clamp((-tp.getZ(i) + 100) / 200, 0, 1), up = (tp.getY(i) + 62) / 124; var ff = f * f; tc2.push(0.010 + ff * 0.085 * (1 - up * 0.7), 0.008 + ff * 0.030 * (1 - up * 0.7), 0.009 + ff * 0.008); }
    tb.setAttribute('color', new T3.Float32BufferAttribute(tc2, 3));
    tb.applyMatrix4(mul(fm, M(0, 62, -188)));
    S.tunnelGeos.push(tb);
  }

  function buildRoyalBox(S) {
    var B = S.bStand, Bc = S.bCloth, fm = frame(-PI / 2, 0, 0), i, o = { inOnly: true };
    function a(g, m, c, oo) { B.add(g, mul(fm, m), c, oo); }
    a(box(250, 12, 118), M(0, 124, -45), COL.trim, { ao: [118, 130, 0.75] });
    for (i = -2; i <= 2; i++) a(box(14, 30, 22), M(i * 56, 104, 6, 0, -0.5), COL.wallDark, o);
    a(box(254, 5, 6), M(0, 132.5, 12), COL.gold, { fx: FX_FLAT });
    // balustrade
    for (i = -8; i <= 8; i++) a(cyl(2.4, 3.2, 14, 6), M(i * 15, 137, 9), COL.trim);
    a(box(254, 4, 8), M(0, 146, 9), COL.trim);
    for (i = -1; i <= 1; i += 2) { for (var k = 0; k < 6; k++) a(cyl(2.4, 3.2, 14, 6), M(i * 121, 137, -6 - k * 15), COL.trim); a(box(8, 4, 100), M(i * 121, 146, -42), COL.trim); }
    // back wall + golden sun
    a(box(250, 124, 8), M(0, 192, -100), COL.wall, { ao: [130, 190, 0.7] });
    a(cyl(30, 30, 3, 20), M(0, 208, -94.5, 0, PI / 2), COL.gold, { fx: FX_FLAT }); a(cyl(22, 22, 3, 20), M(0, 208, -93.5, 0, PI / 2), COL.purple, { fx: FX_FLAT });
    for (i = 0; i < 16; i++) { var ra = i / 16 * TAU; a(box(4, i % 2 ? 14 : 22, 2), M(Math.cos(ra) * (i % 2 ? 37 : 41), 208 + Math.sin(ra) * (i % 2 ? 37 : 41), -94.5, 0, 0, ra - PI / 2), COL.gold, { fx: FX_FLAT }); }
    a(box(26, 18, 1), M(0, 208, -91.6), 0x1a1208, glow(0xffd070, 1.6, 9));
    for (i = -1; i <= 1; i += 2) { a(box(26, 60, 1), M(i * 78, 196, -95.4), 0x14100a, glow(0xffc060, 0.8, 5 + i)); a(box(34, 68, 2), M(i * 78, 196, -96), COL.purple, { fx: FX_FLAT }); }
    // dais, pilasters, post bases + capitals, swags, lanterns
    a(box(100, 4, 46), M(0, 132, -62), COL.trim); a(box(100, 2, 9), M(0, 131, -35), COL.trim); a(box(100, 1.2, 1.5), M(0, 134.2, -39.5), COL.gold, { fx: FX_FLAT });
    for (i = -2; i <= 2; i++) { if (i === 0) continue; a(box(11, 122, 5), M(i * 49 + (i < 0 ? -12 : 12), 192, -95), COL.trim); a(box(15, 6, 7), M(i * 49 + (i < 0 ? -12 : 12), 250, -94.5), COL.gold, { fx: FX_FLAT }); a(box(15, 6, 7), M(i * 49 + (i < 0 ? -12 : 12), 134, -94.5), COL.trim); }
    [[-116, 6], [116, 6], [-116, -92], [116, -92]].forEach(function (p) { a(box(11, 7, 11), M(p[0], 133.5, p[1]), COL.gold, { fx: FX_FLAT }); a(cyl(4.6, 4.6, 2, 6, true), M(p[0], 138, p[1]), COL.gold, { fx: FX_FLAT }); a(cyl(7, 3.4, 7, 6), M(p[0], 236, p[1]), COL.gold, { fx: FX_FLAT }); a(cyl(4.4, 4.4, 1.6, 6, true), M(p[0], 190, p[1]), COL.gold, { fx: FX_FLAT }); });
    for (i = -3; i < 3; i++) for (var sg = 0; sg < 6; sg++) { var st0 = sg / 6, st1 = (sg + 1) / 6, sx0 = i * 44 + 22 + (st0 - 0.5) * 44, sx1 = i * 44 + 22 + (st1 - 0.5) * 44, sy0 = 228 - 28 * st0 * (1 - st0), sy1 = 228 - 28 * st1 * (1 - st1);
      a(box(Math.hypot(sx1 - sx0, sy1 - sy0) + 0.6, 6, 1.2), M((sx0 + sx1) / 2, (sy0 + sy1) / 2 - 2, 18, 0, 0, Math.atan2(sy1 - sy0, sx1 - sx0)), lin(0x6a3488), { fx: FX_FLAT }); a(box(Math.hypot(sx1 - sx0, sy1 - sy0) + 0.6, 1.4, 1.6), M((sx0 + sx1) / 2, (sy0 + sy1) / 2 - 5.2, 18, 0, 0, Math.atan2(sy1 - sy0, sx1 - sx0)), COL.gold, { fx: FX_FLAT }); }
    for (i = -3; i <= 3; i++) { a(sph(2.6, 6, 4), M(i * 44, 226, 18.6), COL.gold, { fx: FX_FLAT }); a(cyl(0.3, 1.8, 9, 4, true), M(i * 44, 219, 18.6), COL.gold, { fx: FX_FLAT }); }
    for (i = -1; i <= 1; i += 2) { a(box(1, 20, 1), M(i * 62, 230, -6), COL.iron, { fx: FX_FLAT }); a(cyl(4.4, 3.4, 9, 6), M(i * 62, 216, -6), 0x2a1606, glow(0xffb050, 2.0)); a(cyl(0.4, 5.6, 4, 6, true), M(i * 62, 222.4, -6), COL.gold, { fx: FX_FLAT }); a(cyl(3.6, 0.4, 3, 6, true), M(i * 62, 210.2, -6), COL.gold, { fx: FX_FLAT }); }
    // carpet
    a(box(70, 1, 100), M(0, 130.6, -44), lin(0x7a1c22), { fx: FX_FLAT }); a(box(62, 1.2, 100), M(0, 130.7, -44), lin(0x9a2a2c), { fx: FX_FLAT });
    // canopy: posts + tented roof + valance
    var posts = [[-116, 6], [116, 6], [-116, -92], [116, -92]];
    posts.forEach(function (p) { a(cyl(3, 3.6, 112, 6), M(p[0], 186, p[1]), COL.gold, { fx: FX_FLAT }); a(sph(5, 6, 4), M(p[0], 244, p[1]), COL.gold, { fx: FX_FLAT }); });
    var cone = new T3.ConeGeometry(1, 1, 4, 1, true); cone.rotateY(PI / 4);
    a(cone, M(0, 264, -43, 0, 0, 0, 132 * 1.414, 46, 62 * 1.414), COL.purple, { fx: FX_FLAT, ao: [240, 290, 0.6] });
    a(cone, M(0, 268, -43, 0, 0, 0, 60 * 1.414, 50, 28 * 1.414), lin(0x7a3f96), { fx: FX_FLAT });
    a(sph(6, 6, 4), M(0, 296, -43), COL.gold, { fx: FX_FLAT }); a(cyl(0.3, 2.5, 20, 4), M(0, 308, -43), COL.gold, { fx: FX_FLAT });
    for (i = -8; i <= 8; i++) { a(box(15, 12, 1.5), M(i * 15.5, 235 - (i & 1) * 2, 19), (i & 1) ? COL.gold : COL.purple, { fx: FX_FLAT }); }
    a(box(264, 3, 3), M(0, 241.5, 19), COL.gold, { fx: FX_FLAT });
    for (i = -1; i <= 1; i += 2) for (k = 0; k < 8; k++) a(box(1.5, 12, 15), M(i * 132, 235 - (k & 1) * 2, 11 - k * 15.5), (k & 1) ? COL.gold : COL.purple, { fx: FX_FLAT });
    // thrones + occupants
    for (i = -1; i <= 1; i += 2) {
      var tx = i * 26;
      a(box(30, 8, 26), M(tx, 148, -62), COL.gold, { fx: FX_FLAT }); a(box(34, 18, 28), M(tx, 139, -62), COL.woodD, { fx: FX_FLAT });
      a(box(30, 66, 6), M(tx, 181, -76), COL.gold, { fx: FX_FLAT }); a(box(24, 56, 2), M(tx, 181, -72.6), lin(0x8a1c24), { fx: FX_FLAT });
      a(box(5, 14, 24), M(tx - 15, 157, -62), COL.gold, { fx: FX_FLAT }); a(box(5, 14, 24), M(tx + 15, 157, -62), COL.gold, { fx: FX_FLAT });
      a(sph(4, 6, 4), M(tx - 13, 216, -76), COL.gold, { fx: FX_FLAT }); a(sph(4, 6, 4), M(tx + 13, 216, -76), COL.gold, { fx: FX_FLAT });
      var robe = i < 0 ? lin(0x6a1f86) : lin(0x1f5a86);
      a(cyl(8, 13, 30, 8), M(tx, 166, -62), robe, { fx: FX_FLAT }); a(box(24, 8, 22), M(tx, 154, -54), robe, { fx: FX_FLAT });
      a(sph(7, 7, 5), M(tx, 188, -61), lin(0xb98a66), { fx: FX_FLAT }); a(cyl(7.4, 6.4, 6, 8, true), M(tx, 195, -61), COL.gold, { fx: FX_FLAT });
      a(sph(10, 6, 4), M(tx - 11, 178, -62, 0, 0, 0, 0.7), robe, { fx: FX_FLAT }); a(sph(10, 6, 4), M(tx + 11, 178, -62, 0, 0, 0, 0.7), robe, { fx: FX_FLAT });
    }
    // guards
    for (i = -1; i <= 1; i += 2) {
      var gx = i * 96;
      a(cyl(8, 10, 46, 8), M(gx, 154, -8), COL.ironL, { fx: FX_FLAT }); a(sph(7.5, 7, 5), M(gx, 184, -8), lin(0x8f9399), { fx: FX_FLAT }); a(cyl(0.2, 4, 12, 4), M(gx, 196, -8), lin(0x8a1c24), { fx: FX_FLAT });
      a(cyl(1.3, 1.3, 96, 5), M(gx + i * 12, 178, -6), COL.wood, { fx: FX_FLAT }); a(cyl(0.2, 3.4, 13, 4), M(gx + i * 12, 232, -6), lin(0xb0b4ba), { fx: FX_FLAT });
      a(box(16, 24, 3), M(gx - i * 4, 158, 1), COL.purple, { fx: FX_FLAT });
      addBrazier(B, S, mul(fm, M(i * 110, 130, -30)), 0.9, false);
    }
    // royal banners down the wall face
    addBanner(S.bClothW, mul(fm, M(0, 116, 16.5)), 56, 92, 2, 0.4, 2.8);
    addBanner(S.bClothW, mul(fm, M(-84, 116, 16.5)), 34, 70, 2, 1.9, 2.4); addBanner(S.bClothW, mul(fm, M(84, 116, 16.5)), 34, 70, 2, 3.1, 2.4);
    a(box(258, 4, 4), M(0, 118, 16), COL.gold, { fx: FX_FLAT });
    // colossal statues flanking the box, standing on the wall walkway
    addStatue(B, mul(fm, M(-158, 106, -24)), 0, 1.25); addStatue(B, mul(fm, M(158, 106, -24)), 1, 1.25);
  }

  // ------------------------------------------------------------------ corner towers (stand just behind the wall corners)
  function buildCorners(S) {
    var B = S.bCast, i, k, R = rng(1213);
    for (i = 0; i < 4; i++) {
      var sx = (i === 0 || i === 3) ? 1 : -1, sz = i < 2 ? 1 : -1;
      var tm = M(sx * (RX + TOWER_OFF), 0, sz * (RZ + TOWER_OFF), Math.atan2(-sx, -sz));     // local +Z points at the arena centre
      var th = sx < 0 ? 0x4aa3ff : 0xff5a4a, tc = sx < 0 ? COL.azure : COL.crimson, o = { inOnly: true, outDir: [sx * 0.7071, sz * 0.7071] };
      function oo(extra) { extra.inOnly = true; extra.outDir = o.outDir; return extra; }
      B.add(cyl(58, 62, 280, 18, true), mul(tm, M(0, 140, 0)), COL.wall, oo({ ao: [100, 190, 0.66] }));
      B.add(cyl(65, 65, 8, 18, true), mul(tm, M(0, 121, 0)), COL.trim, o); B.add(cyl(62, 62, 5, 18, true), mul(tm, M(0, 206, 0)), COL.trim, o);
      var gl = glow(th, 1.6); gl.uv = [0, sx < 0 ? 0.75 : 0.5, 4, sx < 0 ? 1 : 0.75]; gl.inOnly = true; gl.outDir = o.outDir;
      B.add(cyl(59.6, 59.9, 16, 18, true), mul(tm, M(0, 232, 0)), 0x14100a, gl);
      B.add(cyl(61, 61, 3, 18, true), mul(tm, M(0, 242, 0)), COL.bronze, oo({ fx: FX_FLAT })); B.add(cyl(61, 61, 3, 18, true), mul(tm, M(0, 222, 0)), COL.bronze, oo({ fx: FX_FLAT }));
      B.add(cyl(70, 58, 16, 18, true), mul(tm, M(0, 270, 0)), COL.trim, o); B.add(cyl(70, 70, 12, 18, true), mul(tm, M(0, 284, 0)), COL.trim, o);
      B.add(cyl(70, 70, 1, 18), mul(tm, M(0, 289.5, 0)), COL.wallDark);
      for (k = 0; k < 12; k++) { var ka = k / 12 * TAU; B.add(box(17, 15, 10), mul(tm, M(Math.cos(ka) * 65, 297, Math.sin(ka) * 65, -ka + PI / 2)), COL.trim, { jit: 0.06, R: R }); }
      // arrow slits + crest + long banner on the face that looks down the diagonal
      for (k = -1; k <= 1; k += 2) { B.add(box(5, 26, 1), mul(tm, M(Math.sin(k * 0.62) * 61, 170, Math.cos(k * 0.62) * 61, k * 0.62)), 0x0b0908, { fx: FX_FLAT }); B.add(box(9, 30, 1), mul(tm, M(Math.sin(k * 0.62) * 60.6, 170, Math.cos(k * 0.62) * 60.6, k * 0.62)), COL.trim); addTorch(B, S, mul(tm, M(Math.sin(k * 0.62) * 61, 132, Math.cos(k * 0.62) * 61, k * 0.62))); }
      B.add(cyl(1.8, 1.8, 46, 5), mul(tm, M(0, 213, 63.5, 0, 0, PI / 2)), COL.bronze, { fx: FX_FLAT });
      addBanner(S.bClothW, mul(tm, M(0, 212, 62.6)), 40, 90, sx < 0 ? 0 : 1, i * 2.1, 2.6);
      addBrazier(S.bStand, S, mul(tm, M(0, 290, 0)), 1.8, false);
    }
  }

  // ------------------------------------------------------------------ pillars
  function buildPillarGeo(S) {
    var B = new Batch(), R = rng(909), i, c = COL.pillar;
    B.add(box(106, 14, 106), M(0, 7, 0), c, { ao: [0, 14, 0.55] }); B.add(box(94, 13, 94), M(0, 20.5, 0), c, { ao: [8, 27, 0.7] });
    for (i = 0; i < 4; i++) { var a = i * PI / 2; B.add(cyl(11, 11, 1.6, 10), M(Math.sin(a) * 47.6, 20.5, Math.cos(a) * 47.6, a, PI / 2), COL.bronze, { fx: FX_FLAT }); B.add(box(11, 11, 0.6), M(Math.sin(a) * 48.8, 20.5, Math.cos(a) * 48.8, a), 0x14100a, glow(0x7fe6d2, 1.1, i + 2)); }
    B.add(cyl(44, 47, 8, 20), M(0, 31, 0), lin(0xa89a82)); B.add(cyl(40, 44, 6, 20), M(0, 38, 0), c);
    // fluted shaft (flat-shaded zig-zag)
    var sg = new T3.CylinderGeometry(36.5, 40, 156, 32, 3, true), p = sg.attributes.position;
    for (i = 0; i < p.count; i++) { var x = p.getX(i), z = p.getZ(i), ang = Math.atan2(z, x), idx = Math.round(ang / TAU * 32); if (((idx % 2) + 2) % 2 === 1) { p.setX(i, x * 0.885); p.setZ(i, z * 0.885); } }
    var sgf = sg.toNonIndexed(); sgf.computeVertexNormals(); sg.dispose();
    B.add(sgf, M(0, 119, 0), c, { ao: [40, 110, 0.72] });
    // rune bands
    [[98, 0x7fe6d2, 0.5], [170, 0x7fe6d2, 0.25]].forEach(function (b) {
      var gl = glow(b[1], 1.45); gl.uv = [0, b[2], 2, b[2] + 0.25];
      B.add(cyl(42.4, 42.8, 17, 24, true), M(0, b[0], 0), 0x17130f, gl);
      B.add(cyl(44.5, 44.5, 3.4, 24), M(0, b[0] + 10, 0), COL.bronze, { fx: FX_FLAT }); B.add(cyl(44.5, 44.5, 3.4, 24), M(0, b[0] - 10, 0), COL.bronze, { fx: FX_FLAT });
    });
    // capital + abacus
    B.add(cyl(40, 37, 5, 20), M(0, 198, 0), lin(0xa89a82)); B.add(cyl(52, 39, 16, 20), M(0, 208, 0), c, { ao: [196, 216, 0.75] });
    for (i = 0; i < 8; i++) { a = i / 8 * TAU; B.add(sph(7, 6, 4), M(Math.cos(a) * 46, 211, Math.sin(a) * 46), lin(0xa89a82)); }
    B.add(box(108, 12, 108), M(0, 222, 0), lin(0xa89a82), { ao: [212, 228, 0.8] }); B.add(box(98, 4, 98), M(0, 230, 0), c);
    // brazier bowl
    B.add(cyl(30, 15, 16, 14, true), M(0, 240, 0), COL.ironL, { fx: FX_FLAT }); B.add(cyl(32.5, 30, 4, 14, true), M(0, 249, 0), COL.bronze, { fx: FX_FLAT });
    B.add(cyl(29, 29, 1, 14), M(0, 246, 0), 0x1a0a04, glow(0xff7a22, 2.4));
    // rubble at the base
    for (i = 0; i < 7; i++) { a = R() * TAU; var rr = 56 + R() * 8, s = 3 + R() * 5; B.add(sph(1, 5, 3), M(Math.cos(a) * rr, s * 0.5, Math.sin(a) * rr, R() * 3, R(), 0, s * 1.3, s * 0.8, s), c, { jit: 0.2, R: R }); }
    return B.build();
  }

  // ------------------------------------------------------------------ crowd
  function buildCrowd(S) {
    var R = rng(4711), i, k, shapes = [];
    function shape(kind) {
      var B = new Batch(), body = { fx: [0, 0, 0, 0] }, head = { fx: [1, 0, 0, 0] }, arm = { fx: [0, 1, 0, 0] }, hair = { fx: [0, 0, 1, 0] }, W = 0xffffff;
      if (kind === 2) {       // hooded cloak
        B.add(cyl(6.2, 11.5, 33, 6, true), M(0, 16.5, 0, Q4), W, body); B.add(cyl(3.2, 7.6, 7, 6, true), M(0, 36.5, 0, Q4), W, body);
        B.add(sph(5.8, 7, 4), M(0, 43.5, 1.4), W, head); B.add(cyl(0.5, 7.8, 11, 6, true), M(0, 47.5, -1.4, Q4, -0.28), W, body);
      } else {
        B.add(cyl(7.2, 9.6, 22, 6, true), M(0, 11, 0, Q4), W, body);                                   // robe / legs
        B.add(cyl(10.6, 7.2, 13, 6, true), M(0, 28.5, 0, Q4, 0, 0, 1, 1, 0.66), W, body);                // chest widening to the shoulders
        B.add(cyl(2.8, 10.6, 4.5, 6, true), M(0, 37.2, 0, Q4, 0, 0, 1, 1, 0.66), W, body);               // shoulder slope
        B.add(sph(6, 7, 4), M(0, 45.5, 0), W, head);
        if (kind === 0) B.add(cyl(2.2, 6.2, 4.2, 6, true), M(0, 50.7, -1.5, Q4, -0.42), W, hair);           // hair
        else if (kind === 3) { B.add(cyl(5.2, 10.5, 2.2, 8, true), M(0, 49.2, 0), W, hair); B.add(cyl(3.6, 5.2, 4.5, 6, true), M(0, 52.4, 0, Q4), W, hair); }   // wide hat
        if (kind === 1) { B.add(cyl(1.5, 2.5, 18, 3, true), M(-12, 44, 0, 0, 0, 0.45), W, arm); B.add(cyl(1.5, 2.5, 18, 3, true), M(12, 44, 0, 0, 0, -0.45), W, arm); B.add(cyl(2.2, 6.2, 4.2, 6, true), M(0, 50.7, -1.5, Q4, -0.42), W, hair); }
        if (kind !== 1) { B.add(cyl(2.4, 1.9, 17, 4, true), M(-11, 27, 1.5, 0, -0.12, -0.1), W, body); B.add(cyl(2.4, 1.9, 17, 4, true), M(11, 27, 1.5, 0, -0.12, 0.1), W, body); B.add(sph(2.1, 4, 2), M(-11.8, 17.5, 2.6), W, head); B.add(sph(2.1, 4, 2), M(11.8, 17.5, 2.6), W, head); }
      }
      return B.build();
    }
    for (k = 0; k < 4; k++) shapes.push(shape(k));
    // seats
    var seats = [], aisles = S.aisles || [];
    function pushRow(off, y, spacing, stand) {
      var L = ringParams(off, 8).len, n = Math.floor(L / spacing), ps = ringParams(off, n, R()), aisleP = aisles.map(function (aa) { return P(aa, off, y); });
      for (var j = 0; j < n; j++) {
        var a = ps[j] + (R() - 0.5) * 0.004, p = P(a, off, y);
        if (Math.abs(p[2]) < 150 && off < 106 + 40 && Math.abs(p[0]) > 600) continue;          // gatehouses
        if (p[2] < 0 && Math.abs(p[0]) < 140 && off < 128) continue;                              // royal box
        if (p[2] < 0 && Math.abs(p[0]) < 190 && Math.abs(p[0]) > 128 && off < 60) continue;     // colossi
        var tcx = Math.abs(p[0]) - (RX + TOWER_OFF), tcz = Math.abs(p[2]) - (RZ + TOWER_OFF); if (tcx * tcx + tcz * tcz < 80 * 80) continue;   // corner towers
        var skip = false; if (!stand) for (var q = 0; q < aisleP.length; q++) { if (Math.abs(p[0] - aisleP[q][0]) + Math.abs(p[2] - aisleP[q][2]) < 11) { skip = true; break; } }
        if (skip || R() < 0.035) continue;
        seats.push([a, off + (R() - 0.5) * 3, y, stand ? 1 : 0]);
      }
    }
    for (k = 0; k < TIER.n; k++) for (var st = 0; st < 3; st++) pushRow(TIER.off0 + k * TIER.depth + st * 16.67 + 8.5, TIER.y0 + k * TIER.rise + st * 7 - 6, SEAT_SP, false);
    pushRow(24, 106, 34, true);                         // guards / onlookers on the wall walkway
    for (i = seats.length - 1; i > 0; i--) { var j2 = (R() * (i + 1)) | 0, tmp = seats[i]; seats[i] = seats[j2]; seats[j2] = tmp; }
    var pal = [0x8a6f4e, 0xa58a62, 0x6e5a48, 0xb9a887, 0x5f6b4a, 0x7a4a3a, 0x54586a, 0x9a7a3a, 0xc2b8a2, 0x6a4a5e, 0x4f4a44, 0x8f8f86];
    var az = [0x2f6fc0, 0x4a90e0, 0x1f4f96, 0x6fb0f0, 0x3a5f9a], cr = [0xc23a2a, 0xe0523c, 0x8e1f1a, 0xf07a5a, 0xa4382c];
    var counts = [0, 0, 0, 0], kinds = [];
    for (i = 0; i < seats.length; i++) { var r = R(), kd = r < 0.40 ? 0 : r < 0.60 ? 1 : r < 0.80 ? 2 : 3; kinds.push(kd); counts[kd]++; }
    var mat = patchCrowd(new T3.MeshLambertMaterial({ color: 0xffffff }));
    S.mat.crowd = mat; S.crowd = [];
    var dummy = new T3.Object3D(), col = new T3.Color(), _gc = new T3.Color(), idx = [0, 0, 0, 0], meshes = [];
    for (k = 0; k < 4; k++) { var im = new T3.InstancedMesh(shapes[k], mat, counts[k]); im.frustumCulled = false; im.userData.full = counts[k]; meshes.push(im); S.crowd.push(im); S.scene.add(im); }
    for (i = 0; i < seats.length; i++) {
      var s = seats[i], p = P(s[0], s[1], s[2]), n = outN(s[0], s[1]);
      dummy.position.set(p[0], p[1], p[2]); dummy.rotation.set(0, Math.atan2(-n[0], -n[1]) + (R() - 0.5) * 0.7, 0);
      var sc = 0.92 + R() * 0.22; dummy.scale.set(sc * (0.9 + R() * 0.25), sc * (s[3] ? 1.2 : 1), sc); dummy.updateMatrix();
      kd = kinds[i]; meshes[kd].setMatrixAt(idx[kd], dummy.matrix);
      var side = p[0] / (RX + 120), tp = 0.52, rr2 = R(), hex;
      var isAz = R() < clamp(0.5 - side * 1.6, 0.04, 0.96);
      if (rr2 < tp) hex = (isAz ? az : cr)[(R() * 5) | 0]; else hex = pal[(R() * pal.length) | 0];
      col.set(hex).convertSRGBToLinear(); var gry=(col.r+col.g+col.b)/3; col.lerp(_gc.setScalar(gry),0.28).multiplyScalar(0.50 + R() * 0.30);
      meshes[kd].setColorAt(idx[kd], col); idx[kd]++;
    }
    S.crowdTotal = seats.length;
  }

  // ------------------------------------------------------------------ flames + embers
  function buildFlames(S) {
    var g = new T3.PlaneGeometry(3.4, 3.6); g.translate(0, 0.95, 0);     // x ∈ [-1.7,1.7], y ∈ [-0.85,2.75] in flame units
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
        '  vec3 col=mix(vec3(1.0,0.22,0.03),vec3(1.0,0.62,0.14),smoothstep(0.15,0.62,core));',
        '  col=mix(col,vec3(1.0,0.93,0.66),smoothstep(0.62,1.05,core)*(1.0-0.35*yy));',
        '  vec2 hq=vec2(x,(y-0.6)*0.8); float halo=exp(-dot(hq,hq)*1.35)*0.26*(0.86+0.14*sin(t*6.0));',
        '  vec3 o=col*core*1.3+vec3(1.0,0.48,0.16)*halo;',
        '  gl_FragColor=vec4(o*vF,1.0);',
        '}'].join('\n'),
      blending: T3.AdditiveBlending, depthWrite: false, transparent: true, fog: false
    });
    var im = new T3.InstancedMesh(g, mat, S.flames.length), d = new T3.Object3D();
    for (var i = 0; i < S.flames.length; i++) { var f = S.flames[i]; d.position.set(f[0], f[1], f[2]); d.scale.setScalar(f[3]); d.updateMatrix(); im.setMatrixAt(i, d.matrix); }
    im.frustumCulled = false; im.renderOrder = 5; S.scene.add(im); S.flameMesh = im;
  }
  function buildEmbers(S) {
    var N = 1500, pos = [], seed = [], R = rng(8088), i, obs = G.OBSTACLES || [];
    for (i = 0; i < N; i++) {
      var ember = i % 5 < 2, x, z;
      if (ember && R() < 0.55 && obs.length) { var ob = obs[(R() * obs.length) | 0]; x = ob.x + (R() - 0.5) * 80; z = ob.y + (R() - 0.5) * 80; }
      else if (ember && R() < 0.5) { var ep = P(R() * TAU, 10, 0); x = ep[0]; z = ep[2]; }
      else { x = (R() * 2 - 1) * (RX + 60); z = (R() * 2 - 1) * (RZ + 60); }
      pos.push(x, R() * 430, z); seed.push(R(), R(), R(), ember ? 1 : 0);
    }
    var g = new T3.BufferGeometry(); g.setAttribute('position', new T3.Float32BufferAttribute(pos, 3)); g.setAttribute('aSeed', new T3.Float32BufferAttribute(seed, 4));
    var mat = new T3.ShaderMaterial({
      uniforms: { uTime: U.time, uPx: U.px },
      vertexShader: [
        'attribute vec4 aSeed; uniform float uTime; uniform float uPx; varying float vA; varying float vK;',
        'void main(){',
        '  vec3 p=position; float k=step(0.5,aSeed.w);',
        '  p.y=mod(p.y+uTime*mix(3.0,18.0+aSeed.x*34.0,k),430.0);',
        '  p.x+=sin(uTime*(0.3+aSeed.y)+aSeed.z*6.2831)*mix(30.0,13.0,k)+k*sin(p.y*0.03+aSeed.x*9.0)*9.0;',
        '  p.z+=cos(uTime*(0.25+aSeed.x*0.5)+aSeed.y*6.2831)*mix(30.0,13.0,k);',
        '  vec4 mv=modelViewMatrix*vec4(p,1.0);',
        '  float size=mix(3.0+aSeed.x*4.0,1.5+aSeed.y*2.6,k);',
        '  gl_PointSize=clamp(size*uPx/max(-mv.z,1.0),1.0,48.0);',
        '  float near=smoothstep(20.0,90.0,-mv.z);',
        '  vA=mix(0.085*(0.6+0.4*sin(uTime*0.7+aSeed.z*30.0)),(0.6+0.4*sin(uTime*(3.0+aSeed.z*6.0)+aSeed.x*30.0))*smoothstep(430.0,250.0,p.y)*smoothstep(0.0,24.0,p.y),k)*near;',
        '  vK=k; gl_Position=projectionMatrix*mv;',
        '}'].join('\n'),
      fragmentShader: [
        'precision highp float; varying float vA; varying float vK;',
        'void main(){ vec2 q=gl_PointCoord-0.5; float d=length(q)*2.0; float a=mix(smoothstep(1.0,0.0,d),smoothstep(1.0,0.15,d),vK);',
        '  vec3 c=mix(vec3(1.0,0.86,0.66),mix(vec3(1.0,0.36,0.08),vec3(1.0,0.85,0.5),smoothstep(0.6,0.0,d)),vK);',
        '  gl_FragColor=vec4(c*a*vA,1.0); }'].join('\n'),
      blending: T3.AdditiveBlending, depthWrite: false, transparent: true, fog: false
    });
    var pts = new T3.Points(g, mat); pts.frustumCulled = false; pts.renderOrder = 6; S.scene.add(pts); S.embers = pts; S.emberN = N;
  }

  function buildRays(S) {       // faint dusk light shafts slanting in through the north colonnade (one additive mesh)
    var pos = [], uv = [], R = rng(606), i;
    function quad(a, b, c, d) { [a, b, c, a, c, d].forEach(function (v) { pos.push(v[0], v[1], v[2]); }); uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1); }
    for (i = 0; i < 9; i++) {
      var x0 = (i - 4) * (RX / 4.6) + (R() - 0.5) * 60, w = 40 + R() * 46, z0 = -(RZ + COLN_OFF - 10), y0 = PROM_Y + 122, len = 1000 + R() * 380, z1 = z0 + len * 0.97, y1 = 170 + R() * 50, dx = (R() - 0.5) * 70 + x0 * 0.14;
      quad([x0 - w, y0, z0], [x0 + w, y0, z0], [x0 + dx + w * 1.7, y1, z1], [x0 + dx - w * 1.7, y1, z1]);
      quad([x0, y0 - w, z0], [x0, y0 + w, z0], [x0 + dx, y1 + w * 1.5, z1], [x0 + dx, y1 - w * 0.5, z1]);
    }
    var g = new T3.BufferGeometry(); g.setAttribute('position', new T3.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T3.Float32BufferAttribute(uv, 2));
    var mat = new T3.ShaderMaterial({
      uniforms: { uTime: U.time },
      vertexShader: 'varying vec2 vU; varying vec3 vW; void main(){ vU=uv; vec4 w=modelMatrix*vec4(position,1.0); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; }',
      fragmentShader: ['precision highp float; uniform float uTime; varying vec2 vU; varying vec3 vW;', NOISE_GLSL,
        'void main(){ float a=pow(sin(vU.x*3.14159),1.6)*smoothstep(0.0,0.06,vU.y)*pow(1.0-vU.y,1.25);',
        '  a*=0.55+0.45*noise(vec2(vU.x*5.0+vW.x*0.01,uTime*0.06+vU.y*1.5)); a*=smoothstep(70.0,420.0,distance(cameraPosition,vW));',
        '  gl_FragColor=vec4(vec3(1.0,0.60,0.34)*a*0.12,1.0); }'].join('\n'),
      blending: T3.AdditiveBlending, depthWrite: false, transparent: true, side: T3.DoubleSide, fog: false
    });
    var m = new T3.Mesh(g, mat); m.frustumCulled = false; m.renderOrder = 4; S.scene.add(m); S.rays = m;
  }

  // ------------------------------------------------------------------ BUILD
  var S = null;
  A.build = function (scene, renderer, opts) {
    T3 = window.THREE; opts = opts || {};
    if (S && S.scene === scene) return;
    _v = new T3.Vector3(); _n = new T3.Vector3(); _nm = new T3.Matrix3(); _e1 = new T3.Vector3(); _e2 = new T3.Vector3();
    _q = new T3.Quaternion(); _s = new T3.Vector3(); _p = new T3.Vector3(); _eu = new T3.Euler();
    initColors();
    if (G.ARENA) { RX = G.ARENA.rx || 820; RZ = G.ARENA.ry || G.ARENA.rx || 820; }
    FLOOR_HX = RX + 20; FLOOR_HZ = RZ + 20; GATE_A = 104 / RZ * Q4;
    var q = opts.quality == null ? 2 : opts.quality;
    S = A._s = { scene: scene, renderer: renderer, q: q, flames: [], gates: [], statics: [], tunnelGeos: [], mat: {}, pillars: [], lights: [], bCast: new Batch(), bStand: new Batch(), bCloth: new Batch(), bClothW: new Batch(), bDeco: new Batch() };
    MAXA = Math.max(1, Math.min(8, (renderer && renderer.capabilities && renderer.capabilities.getMaxAnisotropy) ? renderer.capabilities.getMaxAnisotropy() : 1));
    SUN_DIR = new T3.Vector3(0.10, 0.012, -1).normalize(); MOON1 = new T3.Vector3(0.93, 0.155, -0.33).normalize(); MOON2 = new T3.Vector3(-0.72, 0.30, 0.55).normalize();
    KEY_DIR = new T3.Vector3(0.34, 0.70, -0.63).normalize();
    U.cam.value = new T3.Vector3(); U.fade.value = new T3.Vector2(0, 0); U.noFade.value = new T3.Vector2(0, 0);
    var stx = makeStoneTex(); U.tStone.value = stx.map; U.tStoneN.value = stx.nrm; U.tRune.value = makeRuneTex();

    scene.background = lin(0x1a1226);
    scene.fog = new T3.FogExp2(lin(0x6a3d52).getHex ? 0 : 0, 0.00030); scene.fog.color.copy(lin(0x6e4258));
    buildSky(S); buildFar(S);

    // ---- lights
    var sun = new T3.DirectionalLight(0xffffff, 1.35); sun.color.copy(lin(0xffd2a0));
    sun.position.copy(KEY_DIR).multiplyScalar(1500); sun.target.position.set(0, 0, 0);
    scene.add(sun); scene.add(sun.target); S.sun = sun;
    (function fitShadow() {
      var cam = sun.shadow.camera, m = new T3.Matrix4().lookAt(sun.position, sun.target.position, new T3.Vector3(0, 1, 0)); m.setPosition(sun.position); m.invert();
      var mn = [1e9, 1e9, 1e9], mx = [-1e9, -1e9, -1e9], v = new T3.Vector3();
      for (var i = 0; i < 8; i++) { v.set((i & 1 ? 1 : -1) * (RX + 30), (i & 2 ? 300 : 0), (i & 4 ? 1 : -1) * (RZ + 30)).applyMatrix4(m); mn[0] = Math.min(mn[0], v.x); mn[1] = Math.min(mn[1], v.y); mn[2] = Math.min(mn[2], v.z); mx[0] = Math.max(mx[0], v.x); mx[1] = Math.max(mx[1], v.y); mx[2] = Math.max(mx[2], v.z); }
      cam.left = mn[0]; cam.right = mx[0]; cam.bottom = mn[1]; cam.top = mx[1]; cam.near = Math.max(10, -mx[2] - 60); cam.far = -mn[2] + 60; cam.updateProjectionMatrix();
      sun.shadow.bias = -0.00035; sun.shadow.normalBias = 1.1; sun.shadow.radius = 1.6;
    })();
    var hemi = new T3.HemisphereLight(0xffffff, 0xffffff, 0.62); hemi.color.copy(lin(0xa9aee6)); hemi.groundColor.copy(lin(0x80664f)); scene.add(hemi); S.hemi = hemi;
    var amb = new T3.AmbientLight(0xffffff, 0.10); amb.color.copy(lin(0xffc9a0)); scene.add(amb);
    var back = new T3.DirectionalLight(0xffffff, 0.30); back.color.copy(lin(0x7f9cff)); back.position.set(-0.5, 0.55, 0.75).multiplyScalar(1000); scene.add(back);   // cool moon rim/fill, no shadow
    var rim = new T3.DirectionalLight(0xffffff, 0.24); rim.color.copy(lin(0xff8f6a)); rim.position.set(0.12, 0.30, -1).multiplyScalar(1000); scene.add(rim);     // warm sunset rim from the horizon

    // ---- materials
    S.mat.stone = patchStone(new T3.MeshLambertMaterial({ vertexColors: true }), U.fade, 'env');
    var btex = makeBannerTex();
    S.mat.cloth = patchCloth(new T3.MeshLambertMaterial({ vertexColors: true, map: btex, side: T3.DoubleSide, alphaTest: 0.5 }));
    S.mat.clothW = patchCloth(new T3.MeshLambertMaterial({ vertexColors: true, map: btex, side: T3.FrontSide, alphaTest: 0.5 }));

    // ---- structure
    buildStructure(S); buildGatehouse(S, 0); buildGatehouse(S, 1); buildRoyalBox(S); buildCorners(S);
    var mCast = new T3.Mesh(S.bCast.build(), S.mat.stone); mCast.castShadow = true; mCast.receiveShadow = true; scene.add(mCast); S.statics.push(mCast);
    var mStand = new T3.Mesh(S.bStand.build(), S.mat.stone); scene.add(mStand); S.statics.push(mStand);
    var mDeco = new T3.Mesh(S.bDeco.build(), S.mat.stone); mDeco.receiveShadow = true; scene.add(mDeco); S.statics.push(mDeco); S.deco = mDeco;
    var mCloth = new T3.Mesh(S.bCloth.build(), S.mat.cloth); mCloth.frustumCulled = false; scene.add(mCloth); S.statics.push(mCloth);
    var mClothW = new T3.Mesh(S.bClothW.build(), S.mat.clothW); mClothW.frustumCulled = false; scene.add(mClothW); S.statics.push(mClothW);
    S.tris = { cast: S.bCast.tris(), stand: S.bStand.tris(), cloth: S.bCloth.tris(), deco: S.bDeco.tris() };
    S.bCast = S.bStand = S.bCloth = S.bDeco = null;
    // tunnels
    var tg = new Batch(); // merge the two tunnel boxes manually (they carry only position+color)
    var tpos = [], tcol = [];
    S.tunnelGeos.forEach(function (g) { var n = g.toNonIndexed(); tpos = tpos.concat(Array.from(n.attributes.position.array)); tcol = tcol.concat(Array.from(n.attributes.color.array)); n.dispose(); g.dispose(); });
    var tgeo = new T3.BufferGeometry(); tgeo.setAttribute('position', new T3.Float32BufferAttribute(tpos, 3)); tgeo.setAttribute('color', new T3.Float32BufferAttribute(tcol, 3));
    var tmat = new T3.MeshBasicMaterial({ vertexColors: true, side: T3.BackSide, fog: false });
    tmat.onBeforeCompile = function (sh) {
      sh.uniforms.uFade = U.fade; sh.uniforms.uCam = U.cam;
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWP=(modelMatrix*vec4(transformed,1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;\n' + FADE_GLSL).replace('void main() {', 'void main() {\nif(uFade.y>0.0) discard;');
    };
    tmat.customProgramCacheKey = function () { return 'ac_tunnel'; };
    S.tunnel = new T3.Mesh(tgeo, tmat); scene.add(S.tunnel);

    // ---- floor
    var ft = paintFloor(q, S.torchPts); U.tDetail.value = ft.detail;
    var fg = new T3.PlaneGeometry(2 * (RX + 12), 2 * (RZ + 12), 1, 1), fp = fg.attributes.position, fu = fg.attributes.uv;
    fg.rotateX(-PI / 2);
    for (var i = 0; i < fp.count; i++) { var x = fp.getX(i), z = fp.getZ(i); fp.setXYZ(i, x, 0, z); fu.setXY(i, x / (FLOOR_HX * 2) + 0.5, 0.5 - z / (FLOOR_HZ * 2)); }
    fg.computeBoundingSphere();
    var fm = new T3.MeshStandardMaterial({ map: ft.map, normalMap: ft.nrm, normalScale: new T3.Vector2(1, 1), roughnessMap: ft.mr, metalnessMap: ft.mr, roughness: 1.0, metalness: 1.0 });
    fm.color.setScalar(0.80);
    function floorPatch(mat, key, skirt) {
      mat.onBeforeCompile = function (sh) {
        sh.uniforms.tDetail = U.tDetail;
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vWPf;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPf=(modelMatrix*vec4(transformed,1.0)).xz;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tDetail; varying vec2 vWPf;')
          .replace('#include <map_fragment>', '#include <map_fragment>\nfloat d1=texture2D(tDetail,vWPf/61.0).g; float d2=texture2D(tDetail,vWPf/8.7).r; float d3=texture2D(tDetail,vWPf/263.0).r;\ndiffuseColor.rgb*=(0.66+0.68*d1)*(0.80+0.40*d2)*(0.78+0.44*d3);' +
            (skirt ? '\nvec2 eq=abs(vWPf)/vec2(' + RX.toFixed(1) + ',' + RZ.toFixed(1) + '); float ee=max(eq.x,eq.y); diffuseColor.rgb*=mix(0.62,0.30,smoothstep(1.0,1.3,ee));' : ''));
      };
      mat.customProgramCacheKey = function () { return key; };
    }
    floorPatch(fm, 'ac_floor', false);
    var floor = new T3.Mesh(fg, fm); floor.receiveShadow = true; scene.add(floor); S.floor = floor; S.mat.floor = fm;
    // sand skirt under the wall and stands (seen only by a camera that is outside the floor ellipse)
    var sk = new Batch(); sweep(sk, [[8, -0.6, 1], [FACADE_OFF + 30, -0.6, 1]], 0, TAU, 96, lin(0x7c6a51));
    var skm = new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }); floorPatch(skm, 'ac_skirt', true);
    var skirt = new T3.Mesh(sk.build(), skm); scene.add(skirt); S.skirt = skirt;

    // ---- pillars (one geometry, per-pillar material so each fades independently)
    var pg = buildPillarGeo(S);
    (G.OBSTACLES || []).forEach(function (ob) {
      var m = patchStone(new T3.MeshLambertMaterial({ vertexColors: true }), U.noFade, 'pillar');
      var mesh = new T3.Mesh(pg, m); mesh.position.set(ob.x, 0, ob.y); mesh.rotation.y = 0; mesh.castShadow = true; mesh.receiveShadow = true;
      scene.add(mesh); S.pillars.push({ mesh: mesh, mat: m, ob: ob, op: 1 });
      S.flames.push([ob.x, 246, ob.y, 44]);
      var pl = new T3.PointLight(0xffffff, 1.25, 620, 1.5); pl.color.copy(lin(0xff9c4e)); pl.position.set(ob.x, 285, ob.y); scene.add(pl); S.lights.push(pl);
    });
    S.pillarTris = pg.attributes.position.count / 3;

    buildCrowd(S); buildFlames(S); buildEmbers(S); buildRays(S);
    if (_amph) { _amph.dispose(); _amph = null; }
    for (var k in GC) { GC[k].dispose(); } GC = {};
    A.setQuality(q);
  };

  // ------------------------------------------------------------------ QUALITY
  A.setQuality = function (q) {
    if (!S) return; q = q < 0 ? 0 : q > 2 ? 2 : (q | 0); S.q = q;
    var r = S.renderer, sun = S.sun, size = q >= 2 ? 2048 : 1024, on = q > 0;
    if (sun.castShadow !== on || sun.shadow.mapSize.x !== size) {
      sun.castShadow = on; sun.shadow.mapSize.set(size, size);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
      if (r && r.shadowMap) { if (on) r.shadowMap.enabled = true; r.shadowMap.needsUpdate = true; }
    }
    var frac = q >= 2 ? 1 : q === 1 ? 0.42 : 0.2;
    S.crowd.forEach(function (im) { im.count = Math.max(1, Math.floor(im.userData.full * frac)); });
    S.embers.geometry.setDrawRange(0, Math.floor(S.emberN * (q >= 2 ? 1 : q === 1 ? 0.55 : 0.25)));
    U.nrm.value = q > 0 ? 1 : 0; S.mat.floor.normalScale.setScalar(q > 0 ? 1 : 0.6); if (S.rays) S.rays.visible = q > 0; if (S.deco) S.deco.visible = q > 0;
  };

  // ------------------------------------------------------------------ UPDATE
  var _size = null;
  A.update = function (dt, t, state, camera, focus) {
    if (!S) return;
    dt = dt > 0.1 ? 0.1 : (dt || 0);
    U.time.value = t;
    var i, phase = state && state.phase, gate = state && state.gate != null ? clamp(state.gate, 0, 1) : 0;
    // gates
    for (i = 0; i < S.gates.length; i++) { var gm = S.gates[i], e = gate * gate * (3 - 2 * gate); gm.position.y = gm.userData.y0 + e * 104 + (gate > 0 && gate < 1 ? Math.sin(t * 60) * 0.5 : 0); }
    // crowd excitement
    var target = phase === 'fight' ? 0.85 : phase === 'over' ? 1.0 : phase === 'prep' ? 0.6 : 0.4;
    U.excite.value += (target - U.excite.value) * Math.min(1, dt * 1.5);
    // brazier point lights flicker
    for (i = 0; i < S.lights.length; i++) S.lights[i].intensity = 1.25 * (0.88 + 0.09 * Math.sin(t * 9.1 + i * 2.1) + 0.06 * Math.sin(t * 23.7 + i * 5.3));
    if (camera) {
      var cp = camera.position;
      S.sky.position.copy(cp); U.cam.value.copy(cp);
      if (!_size) _size = new T3.Vector2();
      S.renderer.getDrawingBufferSize(_size);
      U.px.value = _size.y / (2 * Math.tan((camera.fov || 55) * PI / 360));
      // camera outside the floor ellipse → open up the wall/stands/crowd near it
      var ox = Math.abs(cp.x) - RX, oz = Math.abs(cp.z) - RZ, dOut = Math.max(ox, oz);      // > 0 ⇒ outside the floor rectangle
      var s = sstep(0, 28, dOut) * Math.max(1 - sstep(300, 370, cp.y), sstep(0, 50, dOut - (COLN_OFF - 26)));
      var dEdge = dOut > 0 ? Math.hypot(Math.max(ox, 0), Math.max(oz, 0)) : 0, r0 = Math.max(260, dEdge + 70);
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
              if (d < 78 && hy < 300) want = 0.25 + 0.75 * sstep(58, 78, d);
            }
          }
          // also fade when the camera itself is inside / right next to the pillar
          var cd = Math.hypot(cp.x - p.ob.x, cp.z - p.ob.y); if (cd < 70 && cp.y < 270) want = Math.min(want, 0.25);
        }
        p.op += (want - p.op) * Math.min(1, dt * 9);
        if (Math.abs(p.op - want) < 0.004) p.op = want;
        var tr = p.op < 0.995;
        if (p.mat.transparent !== tr) { p.mat.transparent = tr; p.mat.needsUpdate = true; }
        p.mat.opacity = p.op; p.mesh.renderOrder = tr ? 3 : 0;
      }
    }
  };

  /* Optional helper for the menu: a slow cinematic orbit that stays inside the bowl (above the upper tiers). */
  A.menuOrbit = function (t, camera) {
    var a = t * 0.07 + 1.9, ca = Math.cos(a), sa = Math.sin(a), c2 = Math.cos(2 * a), r = Math.min(RX, RZ) * 1.14;
    camera.position.set(ca * r, 450 + 45 * c2 * c2 + 15 * Math.sin(t * 0.11), sa * r);     // above the lower tiers on the axes, over the floor at the corners
    camera.lookAt(ca * -90, 45, sa * -90);
  };
  A.stats = function () { return S ? { tris: S.tris, pillarTris: S.pillarTris, crowd: S.crowdTotal, flames: S.flames.length } : null; };
})();
