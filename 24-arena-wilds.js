/* 24-arena-wilds.js — "The Shattered Reach": the big open map for the Spoils of War mode.
   API (same shape as the other arena modules, self-contained: own sky, fog, lights):
     G.Arenas.wilds.build(scene, renderer, opts) · update(dt, t, state, camera, focus) · setQuality(q) · menuOrbit(t, camera) · stats()
     extra: verify() → {n, maxPos, maxR} deviation of every obstacle visual from its collider (for tests).
   Everything is generated from G.MAPS.wilds (flat square ±G.MAPS.wilds.arena.rx, circular colliders). Kinds: tree / rock / pillar (instanced per chunk)
   and the props oak / dead / stump / boulder / crystal / statue / column / wall / shroom / hay / crates / waystone + landmarks colossus / elder /
   obelisk / spire (one merged mesh per chunk). Six biomes (G.MAPS.wilds.biomeIndex) tint the ground and choose the dressing; S.camps get campfires.
   Sim (x, y) → three.js (x, height, z = y). Also renders the mode's dynamic things: the Ashstorm wall (S.storm),
   loot orbs (S.loot) and treasure chests (S.chests). */
(function () {
  'use strict';
  var G = window.G = window.G || {};
  G.Arenas = G.Arenas || {};
  var A = G.Arenas.wilds = {};
  var T3 = window.THREE, PI = Math.PI, TAU = PI * 2;
  var HALF = 4000, MACRO = 10000, TILE = 300, STORM_H = 900, DRESS_L = 2800;      // HALF / MACRO are re-derived from the map in build()
  var NLOOT = 96, NCHEST = 96, NGLOW = 192, NCAMP = 128, NKIT = 48;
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
  function setM(mesh, i, x, y, z, ry, sx, sy, sz) {          // mesh == null: just leave the matrix in _m
    _q.setFromAxisAngle(_ax, ry); _p.set(x, y, z); _s.set(sx, sy, sz);
    _m.compose(_p, _q, _s); if (mesh) mesh.setMatrixAt(i, _m);
  }
  /* static baking: append a template geometry (non-indexed, with colour + uv) transformed by m and tinted by col */
  function newBake() { return { P: [], C: [], U: [] }; }
  function bake(B, geo, m, col, fl, ea, sel) {          // fl: override the uv flags · ea: extra glow · sel: tint only the foliage-flagged part, grey `sel` elsewhere
    var p = geo.attributes.position.array, c = geo.attributes.color.array, u = geo.attributes.uv.array, e = m.elements, n = p.length / 3, i, x, y, z, P = B.P, C = B.C, U = B.U, cr = col.r, cg = col.g, cb = col.b, t;
    ea = ea || 0;
    for (i = 0; i < n; i++) {
      x = p[i * 3]; y = p[i * 3 + 1]; z = p[i * 3 + 2];
      P.push(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]);
      t = sel && u[i * 2 + 1] < 1.5;
      C.push(c[i * 3] * (t ? sel : cr), c[i * 3 + 1] * (t ? sel : cg), c[i * 3 + 2] * (t ? sel : cb));
      if (fl) U.push(fl[0], fl[1]); else U.push(u[i * 2] + ea, u[i * 2 + 1]);
    }
  }
  function bakedGeo(B) {
    var g = new T3.BufferGeometry();
    g.setAttribute('position', new T3.Float32BufferAttribute(B.P, 3)); g.setAttribute('color', new T3.Float32BufferAttribute(B.C, 3)); g.setAttribute('uv', new T3.Float32BufferAttribute(B.U, 2));
    g.computeVertexNormals(); g.computeBoundingSphere(); return g;
  }
  var curChunk = null;
  function maxRad(geo) { var p = geo.attributes.position.array, i, m = 0; for (i = 0; i < p.length; i += 3) m = Math.max(m, p[i] * p[i] + p[i + 2] * p[i + 2]); return Math.sqrt(m); }
  /* how far (horizontally, from ox/oz) a template under matrix m reaches below 120 units height */
  function extBelow(geo, m, ox, oz) {
    var p = geo.attributes.position.array, e = m.elements, i, x, y, z, wx, wz, best = 0, d;
    for (i = 0; i < p.length; i += 3) {
      x = p[i]; y = p[i + 1]; z = p[i + 2];
      if (e[1] * x + e[5] * y + e[9] * z + e[13] >= 120) continue;
      wx = e[0] * x + e[4] * y + e[8] * z + e[12] - ox; wz = e[2] * x + e[6] * y + e[10] * z + e[14] - oz; d = wx * wx + wz * wz; if (d > best) best = d;
    }
    return Math.sqrt(best);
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
      var p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv, gc = g.attributes.color, keep = pt.c == null && !!gc, c0 = keep ? null : lin(pt.c), c1 = keep ? null : pt.c2 != null ? lin(pt.c2) : c0, i, k, mr = 1e-6;
      g.computeBoundingBox(); var y0 = g.boundingBox.min.y, y1 = g.boundingBox.max.y;
      if (pt.radial) for (i = 0; i < p.count; i++) mr = Math.max(mr, Math.sqrt(p.getX(i) * p.getX(i) + p.getZ(i) * p.getZ(i)));
      for (i = 0; i < p.count; i++) {
        P.push(p.getX(i), p.getY(i), p.getZ(i)); N.push(n.getX(i), n.getY(i), n.getZ(i));
        if (pt.fl) U.push(pt.fl[0], pt.fl[1]); else if (u) U.push(u.getX(i), u.getY(i)); else U.push(0, 0);
        if (keep) { C.push(gc.getX(i), gc.getY(i), gc.getZ(i)); continue; }          // an already coloured sub-assembly
        k = pt.radial ? Math.sqrt(p.getX(i) * p.getX(i) + p.getZ(i) * p.getZ(i)) / mr : (p.getY(i) - y0) / ((y1 - y0) || 1);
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

  // ------------------------------------------------------------------ props (every obstacle kind other than pine / rock / pillar)
  /* Prop templates are authored in real units at a reference height H and merged into one static mesh per map chunk (near: detailed, far: a few
     triangles). uv carries two flags per vertex instead of texture coordinates: x = glow strength, y = 0 plain · 1 stone (moss on top) · 2 foliage
     (screen-door fade near the camera; also the part that takes the per-instance tint). */
  var F0 = [0, 0], FM = [0, 1], FF = [0, 2], Z3 = [0, 0, 0];
  function pt(g, c, c2, p, r, s, fl) {
    p = p || Z3; r = r || Z3; var sx = s == null ? 1 : s.length ? s[0] : s;
    return { g: g, c: c, c2: c2, m: mat4(p[0], p[1], p[2], r[0], r[1], r[2], sx, s && s.length ? s[1] : sx, s && s.length ? s[2] : sx), fl: fl || F0, flat: true };
  }
  function ico(det, seed, amp) { var g = new T3.IcosahedronGeometry(1, det); if (g.index) g = g.toNonIndexed(); return displace(g, amp == null ? 0.13 : amp, seed, 1.25); }
  function cyl(rt, rb, h, seg, open) { return new T3.CylinderGeometry(rt, rb, h, seg, 1, !!open); }
  function box(w, h, d) { return new T3.BoxGeometry(w, h, d); }
  function branch(a, d, y, len, r0, r1, tilt, c, c2) { return pt(cyl(r1, r0, len, 4, true), c, c2, [Math.cos(a) * d, y, Math.sin(a) * d], [-a, 0, -tilt]); }
  function radBelow(geo, yc) { var p = geo.attributes.position.array, i, m = 0; for (i = 0; i < p.length; i += 3) if (p[i + 1] < yc) m = Math.max(m, p[i] * p[i] + p[i + 2] * p[i + 2]); return Math.sqrt(m); }
  /* n = near geometry, f = far; H = authored height, hMin = the shortest this kind gets. R / Rf: the widest reach of anything that can end up below
     120 units, so scaling by o.r / R puts the visual exactly on its collider circle. */
  function tpl(n, f, H, hMin) { var yc = 120 * H / hMin + 0.5; f = f || n; return { n: n, f: f, H: H, R: radBelow(n, yc), Rf: radBelow(f, yc) }; }
  function geoProps() {
    var T = {}, i, a, parts, lo, bark = 0x4d3a2a, bark2 = 0x7a6248, st = 0x77716a, st2 = 0xa8a092, dw = 0x6b6258, dw2 = 0xa39a8c;
    // broadleaf oak
    parts = [pt(cyl(11, 20, 150, 7, true), bark, bark2, [0, 75, 0]), pt(cyl(20, 27, 14, 7, true), bark, bark, [0, 7, 0]),
      branch(0.6, 16, 170, 80, 8, 5, 0.6, bark, bark2), branch(3.6, 16, 174, 80, 8, 5, 0.7, bark, bark2),
      pt(ico(1, 2.1), 0x3f6a2c, 0xa6c860, [0, 228, 0], null, [92, 60, 92], FF), pt(ico(1, 5.2), 0x3a6229, 0x93b955, [52, 206, 18], [1, 0, 0], [60, 42, 60], FF),
      pt(ico(1, 8.4), 0x3a6229, 0x93b955, [-46, 210, -32], [2, 0, 0], [58, 42, 58], FF), pt(ico(1, 3.9), 0x355c27, 0x8ab04e, [-8, 202, 54], [3, 0, 0], [52, 38, 52], FF)];
    lo = [pt(cyl(11, 20, 160, 5, true), bark, bark2, [0, 80, 0]), pt(ico(0, 2.1), 0x3f6a2c, 0xa6c860, [0, 228, 0], null, [100, 62, 100], FF), pt(ico(0, 5.2), 0x3a6229, 0x93b955, [40, 206, 26], [1, 0, 0], [62, 44, 62], FF)];
    T.oak = tpl(merged(parts), merged(lo), 280, 250);
    // dead / charred tree
    parts = [pt(cyl(6, 15, 170, 6, true), dw, dw2, [0, 85, 0], [0, 0, 0.04]), pt(cyl(15, 19, 10, 6, true), dw, dw, [0, 5, 0]), pt(cyl(1.5, 6, 90, 5, true), dw2, dw2, [-5, 212, 0], [0, 0, 0.1])];
    for (i = 0; i < 4; i++) parts.push(branch(i * 1.7 + 0.4, 24 + i * 3, 172 + i * 16, 76 - i * 6, 4.5, 1.2, 0.85 + i * 0.1, dw, dw2));
    lo = [pt(cyl(3, 15, 215, 5, true), dw, dw2, [0, 107, 0]), branch(0.4, 24, 172, 76, 4.5, 1.2, 0.85, dw, dw2), branch(2.6, 28, 200, 66, 4.5, 1.2, 1.0, dw, dw2)];
    T.dead = tpl(merged(parts), merged(lo), 260, 250);
    // stump (low)
    T.stump = tpl(merged([pt(cyl(19, 22, 36, 9), bark, bark2, [0, 18, 0]), pt(cyl(22, 26, 8, 9, true), bark, bark, [0, 4, 0]), pt(cyl(16.5, 16.5, 1, 9), 0xc9a877, 0xc9a877, [0, 36.2, 0])]),
      merged([pt(cyl(19, 25, 36, 6), bark, 0xb09468, [0, 18, 0])]), 36, 30);
    // mossy boulder cluster (unit sized)
    var ms = 0x5c6650, ms2 = 0xa3ac90, BL = [[7.3, 0, 0.3, 0, 0.62, 0.5, 0.6], [2.9, 0.5, 0.16, 0.2, 0.4, 0.33, 0.42], [4.4, -0.52, 0.12, -0.25, 0.36, 0.26, 0.4], [6.1, -0.05, 0.1, 0.6, 0.32, 0.22, 0.3]];
    parts = []; lo = [];
    BL.forEach(function (b, k) { parts.push(pt(ico(k < 2 ? 1 : 0, b[0], k < 2 ? 0.13 : 0.08), ms, ms2, [b[1], b[2], b[3]], [k, 0, 0], [b[4], b[5], b[6]], FM)); lo.push(pt(ico(0, b[0], 0.08), ms, ms2, [b[1], b[2], b[3]], [k, 0, 0], [b[4], b[5], b[6]], FM)); });
    T.boulder = tpl(merged(parts), merged(lo), 0.9, 62);
    // crystal cluster (glows); the spire landmark is the same cluster, much larger
    var FE = [0.55, 0], cr = 0x6fb8d8, cr2 = 0xd8f6ff, SH = [[0, 0, 178, 13, 0.04], [0.5, 15, 120, 9, 0.2], [1.9, 14, 140, 10, 0.16], [3.3, 16, 96, 8, 0.24], [4.5, 13, 124, 9, 0.18], [5.6, 20, 64, 7, 0.3], [2.6, 22, 52, 6, 0.34]];
    parts = [pt(ico(0, 3.3, 0.08), 0x4f4c5a, 0x7b7888, [0, 5, 0], null, [34, 12, 34], FM)]; lo = [];
    SH.forEach(function (s, k) {
      var m = mat4(Math.cos(s[0]) * s[1], 0, Math.sin(s[0]) * s[1], -s[0], 0, -s[4]), L = s[2], w = s[3];
      parts.push({ g: cyl(w * 0.6, w, L * 0.78, 5, true).translate(0, L * 0.39, 0), c: cr, c2: cr2, m: m, fl: FE, flat: true }, { g: new T3.ConeGeometry(w * 0.6, L * 0.22, 5, 1, true).translate(0, L * 0.89, 0), c: cr2, c2: 0xffffff, m: m, fl: FE, flat: true });
      if (k < 5) lo.push({ g: new T3.ConeGeometry(w * 1.05, L, 4, 1, true).translate(0, L / 2, 0), c: cr, c2: cr2, m: m, fl: FE, flat: true });
    });
    T.crystal = T.spire = tpl(merged(parts), merged(lo), 180, 130);
    // ruined statue on a plinth
    parts = [pt(box(58, 44, 58), st, st2, [0, 22, 0], null, null, FM), pt(box(64, 8, 64), st2, st2, [0, 48, 0], null, null, FM), pt(cyl(13, 21, 84, 7), st, st2, [0, 94, 0], null, null, FM), pt(box(36, 38, 20), st2, st2, [0, 152, 0], null, null, FM),
      pt(new T3.SphereGeometry(11.5, 6, 5), st2, 0xc2baa9, [0, 184, 1], null, [1, 1.1, 1], FM), pt(cyl(5, 6, 46, 5), st, st2, [22, 142, 4], [0, 0.3, 0.25], null, FM), pt(cyl(6, 6, 16, 5), st, st2, [-22, 160, 0], [0, 0, -0.5], null, FM), pt(cyl(2.2, 2.2, 150, 4), st, st, [29, 127, 14], null, null, FM)];
    lo = [pt(box(60, 50, 60), st, st2, [0, 25, 0], null, null, FM), pt(cyl(10, 20, 150, 4, true), st, st2, [0, 125, 0], null, null, FM)];
    T.statue = tpl(merged(parts), merged(lo), 230, 230);
    // fallen column (low)
    T.column = tpl(merged([pt(cyl(22, 22, 72, 10), 0x8d867a, 0xc2baa9, [-6, 22, 0], [0, 0, PI / 2], null, FM), pt(box(9, 48, 48), st, st2, [34, 24, 0], [0, 0, 0.06], null, FM), pt(cyl(23.5, 23.5, 5, 10, true), 0x756f65, 0x756f65, [-22, 22, 0], [0, 0, PI / 2], null, FM)]),
      merged([pt(cyl(22, 22, 80, 6), 0x8d867a, 0xc2baa9, [-2, 22, 0], [0, 0, PI / 2], null, FM)]), 50, 50);
    // wall stub
    parts = [pt(box(40, 150, 28), st, st2, [-30, 75, 0], [0.03, 0, 0], null, FM), pt(box(36, 100, 26), st, st2, [8, 50, 0], [-0.02, 0, 0], null, FM), pt(box(30, 50, 28), st, st2, [40, 25, 0], null, null, FM),
      pt(box(34, 72, 46), 0x6a655e, st2, [-33, 36, 0], null, null, FM), pt(box(46, 8, 32), st2, st2, [-30, 146, 0], [0.05, 0, 0.04], null, FM)];
    lo = [pt(box(104, 118, 28), st, st2, [4, 59, 0], null, null, FM), pt(box(34, 72, 46), 0x6a655e, st2, [-33, 36, 0], null, null, FM)];
    T.wall = tpl(merged(parts), merged(lo), 150, 150);
    // giant mushroom (the cap overhangs above head height)
    parts = [pt(cyl(9, 16, 152, 7, true), 0xcfc6ae, 0xf2ead8, [0, 76, 0]), pt(cyl(16, 22, 14, 7, true), 0xb8ae96, 0xcfc6ae, [0, 7, 0]),
      pt(new T3.SphereGeometry(78, 9, 3, 0, TAU, 0, PI / 2), 0x9a928a, 0xffffff, [0, 152, 0], null, [1, 0.6, 1], FF), pt(new T3.CircleGeometry(78, 9), 0x6a625a, 0x6a625a, [0, 152, 0], [0, PI / 2, 0], null, FF)];
    [[30, 0.4], [46, 2.0], [18, 3.4], [54, 4.4], [38, 5.5]].forEach(function (s) { parts.push(pt(box(11, 3, 11), 0xfff4e0, 0xfff4e0, [Math.cos(s[1]) * s[0], 153 + 0.6 * Math.sqrt(78 * 78 - s[0] * s[0]), Math.sin(s[1]) * s[0]], [s[1], 0, 0])); });
    lo = [pt(cyl(9, 16, 152, 4, true), 0xcfc6ae, 0xf2ead8, [0, 76, 0]), pt(new T3.ConeGeometry(78, 48, 7, 1, true), 0x9a928a, 0xffffff, [0, 176, 0], null, null, FF)];
    T.shroom = tpl(merged(parts), merged(lo), 220, 200);
    // haystack
    T.hay = tpl(merged([pt(new T3.SphereGeometry(42, 8, 4, 0, TAU, 0, PI / 2), 0x9a7a2a, 0xe6c868, [0, 4, 0], null, [1, 1.62, 1]), pt(cyl(42, 44, 6, 8, true), 0x8a6c26, 0x9a7a2a, [0, 3, 0]), pt(cyl(2, 2, 16, 4), bark, bark, [0, 72, 0])]),
      merged([pt(new T3.SphereGeometry(43, 6, 2, 0, TAU, 0, PI / 2), 0x9a7a2a, 0xe6c868, [0, 0, 0], null, [1, 1.7, 1])]), 80, 80);
    // supply crates and a barrel
    var wd = 0x7a5a34, wd2 = 0xb08a54;
    parts = [pt(box(30, 30, 30), wd, wd2, [-14, 15, -8], [0.2, 0, 0]), pt(box(28, 28, 28), 0x6e5030, 0xa07c4a, [17, 14, 10], [-0.3, 0, 0]), pt(box(24, 24, 24), wd, 0xc09a60, [-3, 42, 0], [0.55, 0, 0]),
      pt(box(31, 3, 7), 0x3a2c1e, 0x3a2c1e, [-14, 30.6, -8], [0.2, 0, 0]), pt(box(25, 3, 6), 0x3a2c1e, 0x3a2c1e, [-3, 54.6, 0], [0.55, 0, 0]), pt(box(29, 3, 7), 0x3a2c1e, 0x3a2c1e, [17, 28.6, 10], [-0.3, 0, 0])];
    lo = parts.slice(0, 3);
    parts.push(pt(cyl(11, 11, 28, 8), 0x5c4630, 0x8a6a44, [8, 14, -25]), pt(cyl(11.7, 11.7, 3, 8, true), 0x2c2a2c, 0x2c2a2c, [8, 21, -25]), pt(cyl(11.7, 11.7, 3, 8, true), 0x2c2a2c, 0x2c2a2c, [8, 7, -25]));
    T.crates = tpl(merged(parts), merged(lo), 72, 72);
    // waystone: a road marker with a banner and a lantern
    T.waystone = tpl(merged([pt(cyl(15, 21, 24, 6), st, st2, [0, 12, 0], null, null, FM), pt(box(11, 172, 11), 0x4a3a2c, 0x6a5642, [0, 108, 0]), pt(box(5, 5, 56), 0x4a3a2c, 0x4a3a2c, [0, 186, 14]),
      pt(new T3.PlaneGeometry(30, 54), 0x7c1f1c, 0xc8372c, [0, 157, 23], [PI / 2, 0, 0], null, [0.12, 0]), pt(box(9, 9, 9), 0xffd98a, 0xfff0c0, [0, 199, 0], [0.78, 0, 0], null, [1.3, 0])]), null, 200, 200);
    // landmark: the colossus, a giant broken statue head
    function head(det) {
      var hp = [pt(ico(det, 9.1, 0.05), st, 0xb5ad9c, null, null, [74, 100, 84], FM), pt(box(70, 40, 50), st, st2, [0, -72, 28], null, null, FM), pt(box(16, 46, 22), st2, 0xb5ad9c, [0, -8, 84], [0, -0.15, 0], null, FM), pt(box(86, 14, 20), st2, st2, [0, 26, 78], null, null, FM),
        pt(box(22, 10, 8), 0x25222b, 0x25222b, [25, 9, 81]), pt(box(22, 10, 8), 0x25222b, 0x25222b, [-25, 9, 81]), pt(box(40, 5, 8), 0x25222b, 0x25222b, [0, -48, 80]), pt(cyl(78, 82, 20, 10, true), 0x8f7a44, 0xc9b06a, [0, 66, 0], null, null, [0.1, 0])], k, ca;
      for (k = 0; k < 5; k++) { ca = PI / 2 + (k - 2) * 0.5; hp.push(pt(box(14, k === 1 ? 16 : 40, 8), 0x8f7a44, 0xc9b06a, [Math.cos(ca) * 80, k === 1 ? 82 : 94, Math.sin(ca) * 80], [-ca + PI / 2, 0, 0], null, [0.1, 0])); }
      return merged([{ g: merged(hp), m: mat4(0, 84, 0, 0.5, 0.2, 0.36) }, pt(ico(0, 1.2, 0.1), st, st2, [-52, 10, 66], [1, 0, 0], [26, 16, 22], FM), pt(ico(0, 2.2, 0.1), st, st2, [60, 8, 58], [2, 0, 0], [20, 12, 18], FM)]);
    }
    T.colossus = tpl(head(2), head(1), 250, 250);
    // landmark: the elder, a giant dead tree
    parts = [pt(new T3.CylinderGeometry(22, 44, 330, 9, 3, true), dw, dw2, [0, 165, 0]), pt(cyl(6, 22, 210, 6, true), dw2, dw2, [5, 432, 0], [0, 0, 0.05])]; lo = [pt(cyl(10, 44, 430, 5, true), dw, dw2, [0, 215, 0])];
    for (i = 0; i < 6; i++) { a = i * 1.05 + 0.3; parts.push(pt(cyl(4, 15, 74, 5, true), dw, dw, [Math.cos(a) * 38, 16, Math.sin(a) * 38], [-a, 0, -1.95])); }
    for (i = 0; i < 5; i++) { a = i * 1.26 + 0.2; parts.push(branch(a, 62 + i * 4, 380 + i * 22, 240, 15, 4, 0.75 + (i % 2) * 0.2, dw, dw2), branch(a + 0.4, 150, 500 + i * 14, 130, 6, 1.5, 1.1, dw2, dw2)); lo.push(branch(a, 62 + i * 4, 380 + i * 22, 240, 15, 4, 0.75 + (i % 2) * 0.2, dw, dw2)); }
    T.elder = tpl(merged(parts), merged(lo), 620, 620);
    // landmark: a dark obelisk with glowing bands and tip
    var ob = 0x4a4652, ob2 = 0x8a8696;
    T.obelisk = tpl(merged([pt(box(74, 22, 74), ob, ob2, [0, 11, 0], null, null, FM), pt(box(58, 20, 58), ob, ob2, [0, 32, 0], null, null, FM), pt(cyl(17, 27, 420, 4), ob, ob2, [0, 252, 0], [PI / 4, 0, 0]),
      pt(new T3.ConeGeometry(17, 58, 4), 0xffc860, 0xfff0c0, [0, 491, 0], [PI / 4, 0, 0], null, [1.5, 0]), pt(box(40, 9, 40), 0xffb04a, 0xffb04a, [0, 150, 0], null, null, [1.0, 0]), pt(box(33.5, 7, 33.5), 0xffb04a, 0xffb04a, [0, 300, 0], null, null, [1.0, 0])]), null, 520, 520);
    return T;
  }
  function matProp(noiseTex) {
    var m = new T3.MeshStandardMaterial({ color: 0xffffff, map: noiseTex, vertexColors: true, roughness: 0.92, metalness: 0, flatShading: true, side: T3.DoubleSide });
    var moss = lin(0x5d7236);
    m.onBeforeCompile = function (sh) {
      sh.uniforms.uMoss = { value: moss };
      sh.vertexShader = 'varying vec3 vWp3;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vWp3 = (modelMatrix * vec4(position, 1.0)).xyz;');
      sh.fragmentShader = 'uniform vec3 uMoss; varying vec3 vWp3;\n' + sh.fragmentShader
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n if (vUv.y > 1.5) { float cd = length(vViewPosition); float th = fract(dot(floor(gl_FragCoord.xy), vec2(0.7548777, 0.5698403)));\n if (cd < 400.0 && smoothstep(190.0, 400.0, cd) * 1.02 < th) discard; }')
        .replace('#include <map_fragment>', 'diffuseColor.rgb *= texture2D(map, vWp3.xz * 0.006 + vWp3.y * 0.0047).rgb;')
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n if (vUv.y > 0.5 && vUv.y < 1.5) { float mossK = smoothstep(0.62, 0.9, inverseTransformDirection(normal, viewMatrix).y);\n diffuseColor.rgb = mix(diffuseColor.rgb, uMoss * (0.55 + diffuseColor.g), mossK * 0.6); }')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += diffuseColor.rgb * vUv.x * 1.7;');
    };
    return m;
  }
  /* biome maps over ±HALF (256²): a softly blurred ground tint (rgb × 2, a = marsh pools) and the raw biome index */
  var BTINT = [[0.62, 0.92, 0.5, 0], [0.6, 0.5, 0.47, 0], [0.95, 0.95, 0.82, 0], [1.0, 1.1, 1.28, 0], [0.5, 0.68, 0.54, 1], [1.3, 1.12, 0.56, 0]];
  function biomeMaps(MAP) {
    var S = 256, id = new Uint8Array(S * S), f = MAP.biomeIndex, a = new Float32Array(S * S * 4), b = new Float32Array(S * S * 4), out = new Uint8Array(S * S * 4), idt = new Uint8Array(S * S * 4), x, y, i, k, t, pass, s;
    for (y = 0; y < S; y++) for (x = 0; x < S; x++) {
      i = y * S + x; id[i] = typeof f === 'function' ? clamp(f((x + 0.5) / S * 2 * HALF - HALF, (y + 0.5) / S * 2 * HALF - HALF) | 0, 0, 5) : 5; t = typeof f === 'function' ? BTINT[id[i]] : [1, 1, 1, 0];
      for (k = 0; k < 4; k++) a[i * 4 + k] = t[k]; idt[i * 4] = id[i] * 40; idt[i * 4 + 3] = 255;
    }
    for (pass = 0; pass < 2; pass++) {            // separable 5-tap box blur so regions blend over ~150 units
      for (y = 0; y < S; y++) for (x = 0; x < S; x++) for (k = 0; k < 4; k++) { s = 0; for (t = -2; t <= 2; t++) s += a[(y * S + clamp(x + t, 0, S - 1)) * 4 + k]; b[(y * S + x) * 4 + k] = s / 5; }
      for (y = 0; y < S; y++) for (x = 0; x < S; x++) for (k = 0; k < 4; k++) { s = 0; for (t = -2; t <= 2; t++) s += b[(clamp(y + t, 0, S - 1) * S + x) * 4 + k]; a[(y * S + x) * 4 + k] = s / 5; }
    }
    for (i = 0; i < S * S; i++) { out[i * 4] = clamp(a[i * 4] * 127.5, 0, 255); out[i * 4 + 1] = clamp(a[i * 4 + 1] * 127.5, 0, 255); out[i * 4 + 2] = clamp(a[i * 4 + 2] * 127.5, 0, 255); out[i * 4 + 3] = clamp(a[i * 4 + 3] * 255, 0, 255); }
    var tt = new T3.DataTexture(out, S, S, T3.RGBAFormat); tt.minFilter = tt.magFilter = T3.LinearFilter; tt.needsUpdate = true;
    var ti = new T3.DataTexture(idt, S, S, T3.RGBAFormat); ti.minFilter = ti.magFilter = T3.NearestFilter; ti.needsUpdate = true;
    return { S: S, id: id, tint: tt, idTex: ti, at: function (wx, wz) { return id[clamp(Math.floor((wz + HALF) / (2 * HALF) * S), 0, S - 1) * S + clamp(Math.floor((wx + HALF) / (2 * HALF) * S), 0, S - 1)]; } };
  }
  // ---- small dressing geometry (flat or under ~12 units tall)
  function geoBlades(n, h0, h1, w, spread, lean, ca, cb, tipC, seed) {
    var P = [], N = [], C = [], U = [], R = rng(seed), i, a, d, h, lx, c0 = lin(ca), c1 = lin(cb), c2 = tipC != null ? lin(tipC) : null, ct;
    for (i = 0; i < n; i++) {
      a = i / n * TAU + R(); d = 1 + R() * spread; h = h0 + R() * (h1 - h0); lx = (R() - 0.2) * lean; ct = c2 && i % 3 === 0 ? c2 : c1;
      var bx = Math.cos(a) * d, bz = Math.sin(a) * d, tx = -Math.sin(a) * w, tz = Math.cos(a) * w;
      P.push(bx - tx, 0, bz - tz, bx + tx, 0, bz + tz, bx + Math.cos(a) * lx, h, bz + Math.sin(a) * lx); N.push(0, 1, 0, 0, 1, 0, 0, 1, 0); U.push(0, 0, 1, 0, 0.5, 1);
      C.push(c0.r, c0.g, c0.b, c0.r, c0.g, c0.b, ct.r, ct.g, ct.b);
    }
    var g = new T3.BufferGeometry();
    g.setAttribute('position', new T3.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new T3.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new T3.Float32BufferAttribute(U, 2)); g.setAttribute('color', new T3.Float32BufferAttribute(C, 3));
    return g;
  }
  function flatFan(n, r0, r1, y, cIn, cOut, seed) {            // an irregular flat blotch
    var g = new T3.CircleGeometry(1, n).toNonIndexed(), p = g.attributes.position, i, x, z, k;
    for (i = 0; i < p.count; i++) { x = p.getX(i); z = p.getY(i); k = (x * x + z * z) > 0.5 ? r0 + (r1 - r0) * hash3(Math.round(x * 50), Math.round(z * 50), seed) : 0; p.setXYZ(i, x * k, 0, z * k); }
    return { g: g, c: cIn, c2: cOut, m: mat4(0, y, 0), radial: true };
  }
  function geoFern() {
    var P = [], C = [], R = rng(19), i, a, d, w, c0 = lin(0x2f5a2a), c1 = lin(0x7aa650), n = 7;
    for (i = 0; i < n; i++) {
      a = i / n * TAU + R() * 0.5; d = 10 + R() * 5; w = 2.6 + R();
      var cx = Math.cos(a), cz = Math.sin(a), mx = cx * d * 0.55, mz = cz * d * 0.55, my = 7 + R() * 3.5, tx = -cz * w, tz = cx * w;
      P.push(0, 0, 0, mx - tx, my, mz - tz, mx + tx, my, mz + tz, mx - tx, my, mz - tz, cx * d, my * 0.55, cz * d, mx + tx, my, mz + tz);
      C.push(c0.r, c0.g, c0.b, c1.r, c1.g, c1.b, c1.r, c1.g, c1.b, c1.r, c1.g, c1.b, c0.r * 1.4, c0.g * 1.4, c0.b * 1.4, c1.r, c1.g, c1.b);
    }
    var g = new T3.BufferGeometry(), N = [], U = []; for (i = 0; i < P.length / 3; i++) { N.push(0, 1, 0); U.push(0, 0); }
    g.setAttribute('position', new T3.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new T3.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new T3.Float32BufferAttribute(U, 2)); g.setAttribute('color', new T3.Float32BufferAttribute(C, 3));
    return g;
  }
  function upN(g) { var n = g.attributes.normal, k; for (k = 0; k < n.count; k++) n.setXYZ(k, 0, 1, 0); return g; }
  function geoShroomS() {
    var parts = []; [[0, 0, 1], [6, 3, 0.7], [-4, 6, 0.55]].forEach(function (s) { parts.push(pt(cyl(0.9, 1.3, 5, 5, true), 0xd8cfb8, 0xf2ead8, [s[0], 2.5 * s[2], s[1]], null, s[2]), pt(new T3.ConeGeometry(4, 3, 6), 0xc8c0b8, 0xffffff, [s[0], 6.3 * s[2], s[1]], null, s[2])); });
    return upN(merged(parts));
  }
  function geoScorch() {
    var parts = [flatFan(12, 26, 44, 0.7, 0x0c0a09, 0x2a211b, 3), pt(box(28, 4, 5), 0x14100e, 0x241c18, [6, 2.2, -8], [0.5, 0, 0]), pt(box(20, 3.4, 4.4), 0x14100e, 0x241c18, [-12, 1.9, 9], [-0.9, 0, 0])], R = rng(5), i;
    for (i = 0; i < 7; i++) parts.push(pt(new T3.CircleGeometry(1.6 + R() * 1.6, 3), i % 2 ? 0xff6a1a : 0xffb040, null, [(R() - 0.5) * 44, 1.2, (R() - 0.5) * 44], [R() * 6, -PI / 2, 0]));
    return merged(parts);
  }
  function geoLitter() {
    var parts = [], R = rng(31), i, a, d, s;
    for (i = 0; i < 6; i++) { a = i * 1.05 + R() * 0.4; d = i ? 16 + R() * 20 : 0; s = 0.75 + R() * 0.3; parts.push(pt(box(15 + R() * 13, 1.5, 13 + R() * 11), i % 2 ? 0x8a8478 : 0x9c9588, i % 2 ? 0x9a9488 : 0xaaa396, [Math.cos(a) * d, 0.75, Math.sin(a) * d], [R() * 3, 0, 0], s)); }
    parts.push(pt(box(2.4, 0.9, 30), 0xb9c0c8, 0xdfe4ea, [40, 0.9, 6], [0.7, 0, 0]), pt(box(10, 1.2, 2.2), 0x6a5030, 0x6a5030, [47.5, 1, 15], [0.7, 0, 0]), pt(cyl(9.5, 9.5, 1.4, 8), 0x7a2a22, 0xa8483a, [-36, 2.4, -22], [0, 0.22, 0]), pt(cyl(3, 3, 2.6, 6), 0xb9c0c8, 0xb9c0c8, [-36, 3.2, -22], [0, 0.22, 0]));
    return merged(parts);
  }
  function geoShards() {
    var parts = []; [[0, 0, 11, 2.6, 0.1, 0], [5, 2, 7.5, 2, 0.5, 1], [-4, 4, 8.5, 2.2, 0.4, 2.6], [1, -5, 6, 1.8, 0.6, 4.4]].forEach(function (s) { parts.push({ g: new T3.ConeGeometry(s[3], s[2], 4, 1, true).translate(0, s[2] / 2, 0), c: 0x4f9fc0, c2: 0xe8fbff, m: mat4(s[0], 0, s[1], -s[5], 0, -s[4]), flat: true }); });
    return merged(parts);
  }
  function geoLeaves() {
    var parts = [], R = rng(47), i, cols = [0xc98a2c, 0xb5562a, 0xd9b03c, 0x8a6a2a, 0xa8782c];
    for (i = 0; i < 12; i++) parts.push(pt(new T3.CircleGeometry(2.2 + R() * 1.6, 4), cols[i % 5], null, [(R() - 0.5) * 60, 0.5 + i * 0.02, (R() - 0.5) * 60], [R() * 6, -PI / 2, 0], [1, 1.7, 1]));
    return upN(merged(parts));
  }
  /* a creature camp, all under 12 units tall: trodden earth, a fire ring with logs, two bedrolls, bones and three totem stakes */
  function geoCamp() {
    var parts = [flatFan(14, 70, 92, 0.35, 0x5c4a38, 0x6f5c44, 7), flatFan(10, 15, 19, 0.7, 0x14100e, 0x2a211b, 9)], i, a;
    for (i = 0; i < 9; i++) { a = i / 9 * TAU; parts.push(pt(ico(0, i * 1.3, 0.1), 0x625e59, 0xa6a097, [Math.cos(a) * 21, 2.5, Math.sin(a) * 21], [i, 0, 0], [6.5, 4.6, 5.5])); }
    for (i = 0; i < 3; i++) parts.push(pt(cyl(2.2, 2.2, 24, 5), 0x2a1d14, 0x4a3524, [0, 3 + i * 1.6, 0], [i * 2.1, 0, PI / 2 - 0.12]));
    [[52, 0.5, 0x7a3a2a], [56, 2.9, 0x34506a]].forEach(function (b) {
      var x = Math.cos(b[1]) * b[0], z = Math.sin(b[1]) * b[0];
      parts.push(pt(box(46, 2.6, 20), b[2], b[2], [x, 1.3, z], [-b[1] + PI / 2, 0, 0]), pt(cyl(4.4, 4.4, 20, 6), 0xb8a888, 0xd8c8a8, [x + Math.sin(b[1]) * 26, 4.4, z - Math.cos(b[1]) * 26], [-b[1] + PI / 2, 0, PI / 2]));
    });
    parts.push({ g: geoBones(), m: mat4(-46, 0, -44, 0.8, 0, 0, 0.9) });
    for (i = 0; i < 3; i++) { a = 1.6 + i * 2.1; parts.push(pt(cyl(1.4, 2, 9, 4), 0x4a3a2c, 0x6a5642, [Math.cos(a) * 74, 4.5, Math.sin(a) * 74]), pt(box(5.5, 4.2, 5), 0xd9d2bd, 0xf0ead8, [Math.cos(a) * 74, 9.6, Math.sin(a) * 74], [a, 0, 0]), pt(box(9, 1, 1), 0x9c2a22, 0x9c2a22, [Math.cos(a) * 74, 6.5, Math.sin(a) * 74], [a, 0, 0])); }
    return merged(parts);
  }
  function matFlame() {
    return new T3.ShaderMaterial({
      vertexShader: GLOW_V,
      fragmentShader: [
        'varying vec2 vUv; varying vec3 vCol;',
        'void main(){ float x = abs(vUv.x * 2.0 - 1.0), y = vUv.y; float w = (1.0 - y) * 0.85 + 0.06;',
        ' float a = smoothstep(w, w * 0.15, x) * smoothstep(0.0, 0.1, y) * (1.0 - y * y);',
        ' vec3 c = mix(vec3(1.0, 0.32, 0.05), vec3(1.0, 0.86, 0.45), smoothstep(0.5, 0.0, x + y * 0.8)) * vCol;',
        ' gl_FragColor = vec4(c * a * 1.5, 1.0);',
        ' #include <tonemapping_fragment>',
        ' #include <encodings_fragment>',
        '}'].join('\n'),
      blending: T3.AdditiveBlending, transparent: true, depthWrite: false, side: T3.DoubleSide, fog: false
    });
  }

  // ------------------------------------------------------------------ paths (shared by the ground texture and the dressing)
  function ringR(base, a) { return base * (1 + 0.065 * Math.sin(a * 3 + 1 + base) + 0.03 * Math.sin(a * 5 + 2.2)); }
  function makePaths() {            // 8 spokes from the shrine to the wall + two ring roads
    var R = rng(4411), paths = [], i, j, a, pts, r, n = 8, steps = Math.max(12, Math.round(HALF / 150)), rings = [0.3 * HALF, 0.6 * HALF, 0.85 * HALF];
    for (i = 0; i < n; i++) {
      a = i / n * TAU + 0.35 + (R() - 0.5) * 0.2; pts = [];
      for (j = 0; j <= steps; j++) { r = 215 + j * (HALF * 0.97 - 215) / steps; a += (R() - 0.5) * 0.085; pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
      paths.push({ pts: pts, w: i % 2 ? 38 : 46 });
    }
    for (i = 0; i < rings.length; i++) {
      pts = [];
      for (j = 0; j <= 128; j++) { a = j / 128 * TAU; r = ringR(rings[i], a); pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
      paths.push({ pts: pts, w: i ? 40 : 36 });
    }
    paths.ruins = [];
    for (j = 0; j < rings.length; j++) for (i = 0; i < 4; i++) { a = 0.35 + PI / 8 + i * PI / 2 + j * PI / 4; r = ringR(rings[j], a); paths.ruins.push([Math.cos(a) * r, Math.sin(a) * r, 150 + ((i + j) % 2) * 20 + j * 25, i * 1.3 + j]); }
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
  var SOFT = { tree: 1, oak: 1, dead: 1, stump: 1, shroom: 1, elder: 1, hay: 1, crates: 1, waystone: 1 };          // kinds that stand on trodden earth (the rest on gravel)
  function texMacro(paths, obstacles, BM) {
    var S = HALF > 4500 ? 1536 : 1024, k = S / MACRO, f = 0.1536 / k, cv = canvas(S, S), c = cv.getContext('2d'), i, j, p;
    function px(v) { return (v + MACRO / 2) * k; }
    c.fillStyle = '#000'; c.fillRect(0, 0, S, S);
    c.globalCompositeOperation = 'lighter'; c.lineCap = 'round'; c.lineJoin = 'round';
    var cvOut = cv, cOut = c; cv = canvas(S, S); c = cv.getContext('2d'); c.fillStyle = '#000'; c.fillRect(0, 0, S, S);      // draw sharp, blur once (a filter per draw call is very slow)
    c.globalCompositeOperation = 'lighter'; c.lineCap = 'round'; c.lineJoin = 'round';
    c.strokeStyle = '#ff0000';
    for (i = 0; i < paths.length; i++) {
      p = paths[i].pts; c.lineWidth = paths[i].w * 2 * k; c.beginPath();
      for (j = 0; j < p.length; j++) { if (j) c.lineTo(px(p[j][0]), px(p[j][1])); else c.moveTo(px(p[j][0]), px(p[j][1])); }
      c.stroke();
    }
    c.fillStyle = '#0000ff';
    for (i = 0; i < obstacles.length; i++) {
      var o = obstacles[i]; if (SOFT[o.kind]) continue;
      c.beginPath(); c.arc(px(o.x), px(o.y), (o.kind === 'pillar' || o.kind === 'statue' ? o.r * 2.7 : o.r * 1.55) * k, 0, TAU); c.fill();
    }
    c.beginPath(); c.arc(px(0), px(0), 262 * k, 0, TAU); c.fill();
    for (i = 0; paths.ruins && i < paths.ruins.length; i++) { c.beginPath(); c.arc(px(paths.ruins[i][0]), px(paths.ruins[i][1]), paths.ruins[i][2] * 1.12 * k, 0, TAU); c.fill(); }
    c.fillStyle = '#500000';
    for (i = 0; i < obstacles.length; i++) { if (!SOFT[obstacles[i].kind]) continue; c.beginPath(); c.arc(px(obstacles[i].x), px(obstacles[i].y), obstacles[i].r * (obstacles[i].r > 34 ? 1.6 : 2.6) * k, 0, TAU); c.fill(); }
    try { cOut.filter = 'blur(2px)'; } catch (e) { }
    cOut.drawImage(cv, 0, 0);
    try { cOut.filter = 'none'; } catch (e) { }
    cv = cvOut; c = cOut; c.globalCompositeOperation = 'source-over';
    var img = c.getImageData(0, 0, S, S), d = img.data, n = lattice(21), n2 = lattice(33), x, y, q, v, e, bare, X, Y, bi, gB, BS = BM ? BM.S : 0;
    for (y = 0; y < S; y++) for (x = 0; x < S; x++) {
      q = (y * S + x) * 4;
      X = x * f; Y = y * f;                 // noise in the same world scale whatever the map size
      var nb = n2(X / 14, Y / 14), big = n(X / 170 + 3.3, Y / 170 + 7.7);
      v = (n(X / 52, Y / 52) * 0.6 + n(X / 23 + 9, Y / 23 + 4) * 0.4) * 0.5 + nb * 0.3 + big * 0.2;
      v = clamp(0.5 + (v - 0.5) * 1.12, 0, 1);
      bare = sstep(0.62, 0.76, n2(X / 39 + 11, Y / 39 + 5) * 0.7 + nb * 0.3 + (big - 0.5) * 0.18) * 0.75;
      e = sstep(0.42, 0.5, Math.max(Math.abs(x - S / 2), Math.abs(y - S / 2)) / S);      // fade to neutral at the texture edge
      bi = BM ? BM.id[clamp(Math.floor((y / k - MACRO / 2 + HALF) / (2 * HALF) * BS), 0, BS - 1) * BS + clamp(Math.floor((x / k - MACRO / 2 + HALF) / (2 * HALF) * BS), 0, BS - 1)] : -1;
      if (bi === 1) bare = Math.min(1, bare + 0.08 + nb * 0.4); else if (bi === 4) bare *= 0.4;          // the burn is half bare earth, the marsh has hardly any
      gB = bi === 3 ? sstep(0.35, 0.7, nb) * 175 : bi === 2 ? sstep(0.5, 0.85, nb) * 120 : 0;            // gravel flats in the crystal barrens, flagstone patches in the ruins
      d[q] = Math.max(d[q], bare * 255) * (1 - e);
      d[q + 1] = (v + (0.5 - v) * e) * 255;
      d[q + 2] = Math.max(Math.min(255, d[q + 2] * (0.35 + nb * 1.3)), gB) * (1 - e);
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
  function matGround(grass, dirt, macro, biome) {
    var m = new T3.MeshStandardMaterial({ color: 0xffffff, map: grass, roughness: 0.96, metalness: 0 });
    var U = { uDirt: { value: dirt }, uMacro: { value: macro }, uBiome: { value: biome }, uStorm: { value: new T3.Vector4(0, 0, 0, 0) } };
    m.userData.U = U;
    m.onBeforeCompile = function (sh) {
      sh.uniforms.uDirt = U.uDirt; sh.uniforms.uMacro = U.uMacro; sh.uniforms.uStorm = U.uStorm; sh.uniforms.uBiome = U.uBiome;
      sh.vertexShader = 'varying vec2 vWp;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vWp = (modelMatrix * vec4(position, 1.0)).xz;');
      sh.fragmentShader = 'varying vec2 vWp;\nuniform sampler2D uDirt; uniform sampler2D uMacro; uniform sampler2D uBiome; uniform vec4 uStorm;\n' + sh.fragmentShader.replace('#include <map_fragment>', [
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
        'vec4 bt = texture2D(uBiome, clamp(vWp / ' + (HALF * 2).toFixed(1) + ' + 0.5, 0.002, 0.998));          // region tint; a = marsh',
        'col = mix(col, vec3(dot(col, vec3(0.3, 0.5, 0.2))) * 1.08, 0.42 * (1.0 - dm * 0.5)) * mix(vec3(1.0), bt.rgb * 2.0, 1.0 - dm * 0.55);',
        'float pool = bt.a * smoothstep(0.44, 0.31, mv + (gA.g - 0.3) * 0.12) * (1.0 - dm) * (1.0 - gm);',
        'col = mix(col, vec3(0.022, 0.04, 0.05), pool * 0.9);',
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
  function matRune() {            // flat additive ground rune (radiant chests) / landing flash ring; instance colour = tint × strength
    return new T3.ShaderMaterial({
      vertexShader: GLOW_V,
      fragmentShader: [
        'varying vec2 vUv; varying vec3 vCol;',
        'void main(){ vec2 p = vUv * 2.0 - 1.0; float r = length(p), a = atan(p.y, p.x);',
        ' float ring = smoothstep(0.035, 0.0, abs(r - 0.92)) + smoothstep(0.02, 0.0, abs(r - 0.66)) * 0.8 + smoothstep(0.015, 0.0, abs(r - 0.3)) * 0.6;',
        ' float tk = smoothstep(0.42, 0.5, abs(fract(a * 12.0 / 6.2832) - 0.5)) * step(0.66, r) * step(r, 0.92);',
        ' float star = smoothstep(0.03, 0.0, abs(r * cos(mod(a, 2.0944) - 1.0472) - 0.33)) * step(r, 0.66);',
        ' float star2 = smoothstep(0.03, 0.0, abs(r * cos(mod(a + 1.0472, 2.0944) - 1.0472) - 0.33)) * step(r, 0.66);',
        ' float g = ring + tk * 0.7 + (star + star2) * 0.75 + 0.1 * smoothstep(0.95, 0.2, r);',
        ' gl_FragColor = vec4(vCol * g * step(r, 0.97), 1.0);',
        ' #include <tonemapping_fragment>',
        ' #include <encodings_fragment>',
        '}'].join('\n'),
      blending: T3.AdditiveBlending, transparent: true, depthWrite: false, side: T3.DoubleSide, fog: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4
    });
  }
  var CHK = {          // chest kinds: mesh key, scale, glow tier, disc radius / strength, beam width / height / strength
    wooden: { k: 'w', s: 1, tier: null, disc: 0, dI: 0, bw: 0, bh: 0, bI: 0 },
    iron: { k: 'i', s: 1, tier: 'rare', disc: 40, dI: 0.4, bw: 7, bh: 120, bI: 0.5 },
    gilded: { k: 'g', s: 1, tier: 'legendary', disc: 62, dI: 0.85, bw: 22, bh: 200, bI: 0.75 },
    radiant: { k: 'r', s: 1.25, tier: 'legendary', disc: 104, dI: 0.95, bw: 34, bh: 520, bI: 1.15, rune: 1 }
  };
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
        ' float cdist = distance(vW, cameraPosition); float fd = (1.0 - 0.72 * smoothstep(1600.0, 7500.0, cdist)) * (1.0 - smoothstep(11000.0, 13500.0, cdist));      // far side of the huge ring sinks into the haze',
        ' col *= fd; body *= fd;',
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
      vertexShader: 'attribute float side; uniform float uR; uniform float uW; varying float vS; varying float vA; varying float vF; void main(){ vS = side; vA = atan(position.z, position.x); float r = max(uR + (side - 0.5) * uW, 0.0); vec4 w = modelMatrix * vec4(position.x * r, 0.0, position.z * r, 1.0); vF = 1.0 - smoothstep(10500.0, 13500.0, distance(w.xyz, cameraPosition)); gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: [
        'varying float vS; varying float vA; varying float vF; uniform float uTime;',
        'void main(){ float f = 1.0 - abs(vS * 2.0 - 1.0); float pulse = 0.85 + 0.15 * sin(uTime * 3.0 + vA * 24.0);',
        ' vec3 c = vec3(1.0, 0.36, 0.06) * pow(f, 1.6) * 1.5 + vec3(1.0, 0.8, 0.45) * pow(f, 7.0) * 3.2 + vec3(0.55, 0.18, 0.9) * pow(f, 0.8) * 0.35;',
        ' gl_FragColor = vec4(c * pulse * vF, 1.0);',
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
    var g = new T3.ConeGeometry(1, 1, 13, 2, true), p = g.attributes.position, i, x, y, z, a, k, r;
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
  function geoRockFull(det, detL) {          // main boulder (unit radius, on the collider) + two side lumps, one geometry
    function lump(dt, seed) { var g = new T3.IcosahedronGeometry(1, dt); if (g.index) g = g.toNonIndexed(); return displace(g, 0.13, seed, 1.25); }
    return merged([{ g: lump(det, 1.7), c: 0x6d6862, c2: 0xb4aea4 },
      { g: lump(detL, 3.1), m: mat4(Math.cos(1.5) * 0.58, -0.08, Math.sin(1.5) * 0.58, 0.9, 0, 0, 0.46, 0.5, 0.42), c: 0x625e59, c2: 0xa6a097 },
      { g: lump(detL, 5.3), m: mat4(Math.cos(4.2) * 0.58, -0.12, Math.sin(4.2) * 0.58, 2.2, 0, 0, 0.42, 0.44, 0.4), c: 0x625e59, c2: 0xa6a097 }]);
  }
  function geoPillarLo() {
    return merged([{ g: new T3.CylinderGeometry(40, 40, 16, 8), m: mat4(0, 8, 0, PI / 8), c: 0x7d766c, c2: 0xa39b8e },
      { g: new T3.CylinderGeometry(31, 36, 16, 8, 1, true), m: mat4(0, 24, 0), c: 0x8a8378, c2: 0xaaa295 },
      { g: new T3.CylinderGeometry(25, 28.5, 204, 7, 1), m: mat4(0, 134, 0), c: 0x8d867a, c2: 0xc2baa9 }]);
  }
  function geoRockLo() { var g = new T3.IcosahedronGeometry(1, 0); if (g.index) g = g.toNonIndexed(); displace(g, 0.13, 1.7, 1.25); return merged([{ g: g, c: 0x6d6862, c2: 0xb4aea4 }]); }
  function geoPebble() { var g = new T3.IcosahedronGeometry(1, 0); if (g.index) g = g.toNonIndexed(); displace(g, 0.18, 4.1, 1.1); return merged([{ g: g, c: 0x7b756d, c2: 0xb8b2a6 }]); }
  function geoBlock() {
    var g = new T3.BoxGeometry(1, 1, 1, 1, 2, 1).toNonIndexed(), p = g.attributes.position, i, x, y, z;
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
      { g: new T3.ConeGeometry(0.27, 0.62, 6, 1, true), m: mat4(0, 0.42, 0), c: 0x2f4426, c2: 0x587340 },
      { g: new T3.ConeGeometry(0.17, 0.46, 5, 1, true), m: mat4(0, 0.78, 0), c: 0x35502a, c2: 0x7d9654 }
    ]);
  }
  /* chest: ~46 wide (x), 28 deep (z), 31 tall, front = +Z. Returns {body, lid}; the lid's origin is its hinge. */
  var CHEST_PAL = {          // wood, wood top, band, band top, lock, inside
    wooden: [0x6b4526, 0x9a6a3c, 0x3d3b3f, 0x77747a, 0xc9a03c, 0x1c130c],
    iron: [0x2b2f38, 0x4d5564, 0x15171c, 0x8d98ad, 0x7fc4ff, 0x0c1420],
    gilded: [0xb07a16, 0xf2c14a, 0xfff0b0, 0xfff6d0, 0xb9e6ff, 0xffd45a],
    radiant: [0xd9cba6, 0xfffbe8, 0xffcf5a, 0xfff3c0, 0xb667ff, 0xe9c8ff]
  };
  function geoChest(kind) {
    var pal = CHEST_PAL[kind] || CHEST_PAL.wooden, wood = pal[0], wood2 = pal[1], metal = pal[2], metal2 = pal[3], lock = pal[4];
    var body = [], lid = [], i, x;
    body.push({ g: new T3.BoxGeometry(44, 18, 26), m: mat4(0, 9, 0), c: wood, c2: wood2 });
    body.push({ g: new T3.BoxGeometry(46, 2.2, 28), m: mat4(0, 1.1, 0), c: metal, c2: metal2 });
    body.push({ g: new T3.BoxGeometry(46, 2, 28), m: mat4(0, 17.2, 0), c: metal, c2: metal2 });
    for (i = -1; i <= 1; i++) body.push({ g: new T3.BoxGeometry(3.4, 18.4, 27.4), m: mat4(i * 17, 9.2, 0), c: metal, c2: metal2 });
    body.push({ g: new T3.BoxGeometry(41, 1, 23), m: mat4(0, 17.6, 0), c: pal[5] });        // inside (visible when open)
    function arch(r, len, col, col2, px, open) { var g = new T3.CylinderGeometry(r, r, len, 7, 1, !!open, 0, PI); return { g: g, m: mat4(px, 0, 13, PI, 0, PI / 2), c: col, c2: col2 }; }
    lid.push(arch(13, 44, wood, wood2, 0));
    for (i = -1; i <= 1; i++) lid.push(arch(13.8, 3.4, metal, metal2, i * 17, true));
    lid.push(arch(13.5, 1.4, metal, metal2, -22.3)); lid.push(arch(13.5, 1.4, metal, metal2, 22.3));
    lid.push({ g: new T3.BoxGeometry(46, 1.6, 28), m: mat4(0, 0.6, 13), c: metal, c2: metal2 });
    lid.push({ g: new T3.BoxGeometry(6.5, 8, 2.4), m: mat4(0, -1.5, 27.4), c: lock });
    lid.push({ g: new T3.BoxGeometry(2, 2.6, 2.8), m: mat4(0, -2.2, 27.6), c: 0x16110c });
    if (kind === 'radiant') { lid.push({ g: new T3.OctahedronGeometry(5.2, 0), m: mat4(0, 16.5, 13, 0.4, 0, 0, 1, 1.5, 1), c: 0xb667ff, c2: 0xffd98a, flat: true }); lid.push({ g: new T3.BoxGeometry(8, 9.5, 2.8), m: mat4(0, -1.5, 27.6), c: 0xb667ff, c2: 0xe2b8ff }); }
    x = merged(lid);
    return { body: merged(body), lid: x };
  }

  /* dressing material patch: instances live in one DRESS_L × DRESS_L tile that the vertex shader wraps around uCtr (the focus),
     so one draw call covers "everything near the player" on any map size. The macro map hides instances on roads / stone. */
  function wrapMat(m, U, kr, kb, sway, upn, bio) {          // bio: { w: share of instances shown in each biome, tint: follow the region's ground tint }
    var prev = m.onBeforeCompile, L = DRESS_L.toFixed(1);
    m.onBeforeCompile = function (sh, r) {
      if (prev) prev(sh, r);
      sh.uniforms.uCtr = U.uCtr; sh.uniforms.uFade = U.uFade; sh.uniforms.uMacroV = U.uMacro; sh.uniforms.uTime = U.uTime; sh.uniforms.uBioId = U.uBioId; sh.uniforms.uBioT = U.uBioT;
      if (upn) sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);');
      var pv = T3.ShaderChunk.project_vertex.replace('instanceMatrix * mvPosition', '(instanceMatrix * mvPosition + vec4(wOff, 0.0))');
      var wv = T3.ShaderChunk.worldpos_vertex.replace('instanceMatrix * worldPosition', '(instanceMatrix * worldPosition + vec4(wOff, 0.0))');
      sh.vertexShader = 'uniform float uTime; uniform float uFade; uniform vec2 uCtr; uniform sampler2D uMacroV; uniform sampler2D uBioId; uniform sampler2D uBioT; vec3 wOff;\n' + sh.vertexShader.replace('#include <begin_vertex>', [
        '#include <begin_vertex>',
        'wOff = vec3(0.0);',
        '#ifdef USE_INSTANCING',
        ' { vec2 ip = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);',
        '   vec2 wp = uCtr + mod(ip - uCtr + ' + L + ' * 0.5, ' + L + ') - ' + L + ' * 0.5;',
        '   wOff = vec3(wp.x - ip.x, 0.0, wp.y - ip.y);',
        '   float kk = uFade * (1.0 - smoothstep(' + L + ' * 0.3, ' + L + ' * 0.46, length(wp - uCtr)));',
        '   vec3 mac = texture2D(uMacroV, clamp(wp / ' + MACRO.toFixed(1) + ' + 0.5, 0.002, 0.998)).rgb;',
        '   kk *= (1.0 - smoothstep(' + (kr - 0.08).toFixed(3) + ', ' + (kr + 0.04).toFixed(3) + ', mac.r)) * (1.0 - smoothstep(' + (kb - 0.1).toFixed(3) + ', ' + (kb + 0.05).toFixed(3) + ', mac.b));',
        '   kk *= step(max(abs(wp.x), abs(wp.y)), ' + (HALF + 120).toFixed(1) + ');',
        bio && bio.w ? '   { vec2 buv = clamp(wp / ' + (HALF * 2).toFixed(1) + ' + 0.5, 0.002, 0.998); float bid = floor(texture2D(uBioId, buv).r * 6.375 + 0.5);\n' +
          '     float bwt = bid < 0.5 ? ' + bio.w[0].toFixed(3) + ' : bid < 1.5 ? ' + bio.w[1].toFixed(3) + ' : bid < 2.5 ? ' + bio.w[2].toFixed(3) + ' : bid < 3.5 ? ' + bio.w[3].toFixed(3) + ' : bid < 4.5 ? ' + bio.w[4].toFixed(3) + ' : ' + bio.w[5].toFixed(3) + ';\n' +
          '     kk *= step(fract(sin(dot(ip, vec2(12.9898, 78.233))) * 43758.5453) + 0.0005, bwt);' + (bio.tint ? ' vColor.rgb *= mix(vec3(1.0), texture2D(uBioT, buv).rgb * 2.0, 0.85);' : '') + ' }' : '',
        '   transformed *= kk;',
        sway ? '   float ph = wp.x * 0.021 + wp.y * 0.017; transformed.x += (sin(uTime * 1.9 + ph) + 0.5 * sin(uTime * 3.7 + ph * 1.7)) * position.y * 0.13 * kk;' : '',
        ' }',
        '#endif'].join('\n')).replace('#include <project_vertex>', pv).replace('#include <worldpos_vertex>', wv);
    };
    var key = 'wildsWrap|' + kr + '|' + kb + '|' + (sway ? 1 : 0) + '|' + (upn ? 1 : 0) + '|' + HALF + '|' + (bio ? bio.w.join(',') + (bio.tint ? 't' : '') : '');
    m.customProgramCacheKey = function () { return key; };
    return m;
  }
  /* a geometry that shares another one's buffers but has its own (world-space) bounding sphere, so three can frustum-cull a chunk */
  function shareGeo(geo, cx, cy, cz, rad) {
    var g = new T3.BufferGeometry(), k;
    for (k in geo.attributes) g.setAttribute(k, geo.attributes[k]);
    if (geo.index) g.setIndex(geo.index);
    g.boundingSphere = new T3.Sphere(new T3.Vector3(cx, cy, cz), rad);
    return g;
  }

  // ------------------------------------------------------------------ build
  A.build = function (scene, renderer, opts) {
    var MAP = G.MAPS && G.MAPS.wilds;
    if (!T3 || !MAP || !scene) return;
    opts = opts || {};
    HALF = (MAP.arena && +MAP.arena.rx > 0) ? +MAP.arena.rx : 4000; MACRO = HALF * 2.5;
    try { ANISO = Math.min(8, renderer.capabilities.getMaxAnisotropy()); } catch (e) { ANISO = 4; }
    _m = new T3.Matrix4(); _m2 = new T3.Matrix4(); _m3 = new T3.Matrix4(); _q = new T3.Quaternion(); _p = new T3.Vector3(); _s = new T3.Vector3(); _ax = new T3.Vector3(0, 1, 0); _c = new T3.Color(); _v = new T3.Vector3();
    SUN_DIR = new T3.Vector3(-0.56, 0.6, -0.46).normalize();
    W = { scene: scene, renderer: renderer, q: 2, obs: MAP.obstacles || [], counts: {}, tri: {}, casters: [], refs: [], half: HALF };
    var obs = W.obs, R = rng(20261), i, j, o, a, d, x, z, s, n, ci, T0 = performance.now();
    W.prof = {}; function mark(k) { W.prof[k] = Math.round(performance.now() - T0); }
    var root = W.root = new T3.Group(); root.name = 'wilds'; scene.add(root);
    var CH = W.CH = clamp(Math.round(HALF * 2 / 2300), 3, 12), cell = HALF * 2 / CH;
    function bucket(list) {
      var B = [], k; for (k = 0; k < CH * CH; k++) B.push([]);
      list.forEach(function (ob) { B[clamp(Math.floor((ob.y + HALF) / cell), 0, CH - 1) * CH + clamp(Math.floor((ob.x + HALF) / cell), 0, CH - 1)].push(ob); });
      return B;
    }
    function chunkInst(geo, mat, cnt, c, cast, pad) {
      var g = shareGeo(geo, -HALF + (c % CH + 0.5) * cell, 150, -HALF + (Math.floor(c / CH) + 0.5) * cell, cell * 0.7072 + pad);
      var m = inst(g, mat, cnt, cast, true); m.frustumCulled = true; root.add(m); if (cast) W.casters.push(m); if (curChunk) curChunk.near.push(m); return m;
    }

    // ---- sky, fog, light
    scene.background = lin(FOG_OUT); W.fogFar = 1300 + Math.min(HALF * 1.35, 5400); W.fog = scene.fog = new T3.Fog(new T3.Color(FOG_OUT), 1300, W.fogFar);      // three applies fog after tone mapping + encoding, so this is the on-screen colour
    W.sky = new T3.Mesh(new T3.SphereGeometry(11000, 32, 16), matSky()); W.sky.renderOrder = -10; W.sky.frustumCulled = false; root.add(W.sky);
    W.hemi = new T3.HemisphereLight(lin(0xb4c0e0), lin(0x6f5c48), 0.95); root.add(W.hemi);
    var sun = W.sun = new T3.DirectionalLight(lin(SUNC), 2.5);
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 2.0;
    sun.shadow.camera.near = 100; sun.shadow.camera.far = 4200; W.shHalf = 0;
    root.add(sun); root.add(sun.target);
    W.sRight = new T3.Vector3().crossVectors(new T3.Vector3(0, 1, 0), SUN_DIR).normalize(); W.sUp = new T3.Vector3().crossVectors(SUN_DIR, W.sRight).normalize();
    W.fill = new T3.DirectionalLight(lin(0x8f9fd0), 0.35); W.fill.position.set(0.6, 0.5, 0.6); root.add(W.fill);

    // ---- textures + shared materials
    var paths = W.paths = makePaths();
    var BM = W.BM = biomeMaps(MAP), tNoise = texNoise(17, 0.62, 1.0, 9), tGrass = texGrass(), tDirt = texDirt(), tMacro = texMacro(paths, obs, BM);
    var mStone = W.mStone = matStone(tNoise), mFol = matFoliage(texNoise(29, 0.7, 1.0, 6)), mProp = W.mProp = matProp(tNoise);
    var mBark = new T3.MeshStandardMaterial({ map: texBark(), vertexColors: true, roughness: 0.95 });

    mark('tex');
    // ---- ground (far bigger than the camera's far plane can reach from anywhere on the map) + flat ruin floors
    var gm = W.mGround = matGround(tGrass, tDirt, tMacro, BM.tint), GS = HALF * 2 + 32000;
    var ground = new T3.Mesh(new T3.PlaneGeometry(GS, GS, 1, 1).rotateX(-PI / 2), gm); ground.receiveShadow = true; ground.frustumCulled = false; root.add(ground);
    var emGeo = new T3.CircleGeometry(240, 48).rotateX(-PI / 2), emMat = new T3.MeshStandardMaterial({ map: texEmblem(), transparent: true, depthWrite: false, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    var em = W.iEm = inst(emGeo, emMat, 1 + paths.ruins.length, false, true); em.renderOrder = 1;          // shrine + ruin floors: flat decals, one draw call
    setM(em, 0, 0, 0.4, 0, 0, 1, 1, 1);
    for (i = 0; i < paths.ruins.length; i++) setM(em, i + 1, paths.ruins[i][0], 0.4, paths.ruins[i][1], paths.ruins[i][3], paths.ruins[i][2] / 240, 1, paths.ruins[i][2] / 240);
    root.add(em);

    mark('ground');
    // ---- obstacles. Per map chunk (CH × CH): detailed InstancedMeshes (trunk / foliage / rock / pillar) shown only near the camera,
    //      plus ONE static low-poly mesh of the whole chunk for everywhere else (one draw call, also from the drop).
    //      Every other kind (props, landmarks) is merged per chunk: one detailed mesh near, and into the same far mesh.
    var trees = [], rocks = [], pillars = [], props = [], TP = W.TP = geoProps();
    for (i = 0; i < obs.length; i++) { o = obs[i]; (o.kind === 'tree' ? trees : o.kind === 'pillar' ? pillars : TP[o.kind] ? props : rocks).push(o); }
    W.trees = trees; W.rocks = rocks; W.pillars = pillars; W.props = props; W.px = [{}, {}]; W.pxPos = 0; W.pxR = 0; W.pxN = {}; W.propTris = 0;
    function xChk(far, ob, geo, rad) {          // bookkeeping for verify(): reach below 120 units beyond the collider, placement, footprint
      var ev = extBelow(geo, _m, ob.x, ob.y) - ob.r, X = W.px[far]; if (X[ob.kind] == null || ev > X[ob.kind]) X[ob.kind] = ev;
      W.pxPos = Math.max(W.pxPos, Math.abs(_m.elements[12] - ob.x), Math.abs(_m.elements[14] - ob.y)); W.pxR = Math.max(W.pxR, Math.abs(Math.sqrt(_m.elements[0] * _m.elements[0] + _m.elements[2] * _m.elements[2]) * rad - ob.r));
      if (!far) W.pxN[ob.kind] = (W.pxN[ob.kind] || 0) + 1;
    }
    var gTrunk = geoTrunk(), gTier = geoTier(1.3), gRock = geoRockFull(2, 1), gPil = geoPillar(), TB = bucket(trees), RB = bucket(rocks), PB = bucket(pillars), XB = bucket(props), list;
    var fTrunk = merged([{ g: new T3.CylinderGeometry(0.3, 0.8, 1, 5, 1, true).translate(0, 0.5, 0), c: 0x5a4332, c2: 0x8a7256 }]);
    var fTier = merged([{ g: new T3.ConeGeometry(1, 1, 8, 1, true).translate(0, 0.5, 0), c: 0x60783f, c2: 0xdfe6a8 }]);
    var fRock = geoRockFull(1, 0), fPil = geoPillarLo(), cB = new T3.Color(), rkN = W.rockR = maxRad(gRock), rkF = maxRad(fRock), LE = W.lodExt = [-1e9, -1e9, -1e9];
    function lodChk(kd, geo, ob) { LE[kd] = Math.max(LE[kd], extBelow(geo, _m, ob.x, ob.y) - ob.r); }
    var FOLS = [0x4f7a3a, 0x5c8a3c, 0x44703a, 0x6f8f3a, 0xa8782c, 0x8f5a2a, 0x58804a];
    W.chunks = []; W.cell = cell; W.farTris = 0;
    for (ci = 0; ci < CH * CH; ci++) {
      var chk = { x: -HALF + (ci % CH + 0.5) * cell, z: -HALF + (Math.floor(ci / CH) + 0.5) * cell, near: [], far: null, on: true }, B = newBake();
      curChunk = chk;
      list = TB[ci];
      if (list.length) {
        var mTrunk = chunkInst(gTrunk, mBark, list.length, ci, true, 160), mTier = chunkInst(gTier, mFol, list.length * 3, ci, true, 160);
        for (i = 0; i < list.length; i++) {
          o = list[i]; var v = o.v == null ? 0.5 : o.v, rot = o.rot || 0, h = o.h || 300;
          setM(mTrunk, i, o.x, 0, o.y, rot, o.r, h * 0.9, o.r); W.refs.push([mTrunk, i, o, 0, mTier]);
          var y0 = Math.max(148, h * 0.44), rem = h - y0, cr = 80 + v * 26;
          var fc = lin(FOLS[(hash3(o.x, o.y, 1) * FOLS.length) | 0]); if (hash3(o.x, o.y, 1) > 0.57 && hash3(o.x, o.y, 2) < 0.55) fc = lin(FOLS[0]);
          for (j = 0; j < 3; j++) {
            var by = y0 + rem * [0, 0.3, 0.58][j], th = rem * [0.56, 0.5, 0.44][j], tr = cr * [1, 0.76, 0.5][j];
            setM(mTier, i * 3 + j, o.x, by, o.y, rot + j * 1.9, tr, th, tr);
            _c.copy(fc).multiplyScalar(0.82 + j * 0.14 + (hash3(o.x, j, o.y) - 0.5) * 0.12); mTier.setColorAt(i * 3 + j, _c);
            bake(B, fTier, _m, _c, F0); lodChk(0, fTier, o);
          }
          _c.setRGB(0.85 + v * 0.3, 0.85 + v * 0.25, 0.85 + v * 0.2); mTrunk.setColorAt(i, _c);
          setM(null, 0, o.x, 0, o.y, rot, o.r, y0 + rem * 0.3, o.r); cB.copy(_c).multiplyScalar(0.8); bake(B, fTrunk, _m, cB, F0); lodChk(0, fTrunk, o);
        }
      }
      list = RB[ci];
      if (list.length) {
        var mRock = chunkInst(gRock, mStone, list.length, ci, true, 120);
        for (i = 0; i < list.length; i++) {
          o = list[i]; var rv = o.v == null ? 0.5 : o.v, rh = o.h || o.r * 1.4;
          // scaled so the widest point of boulder + lumps sits exactly on the collider circle (nothing solid pokes outside it)
          setM(mRock, i, o.x, rh * 0.12, o.y, o.rot || 0, o.r / rkN, rh * 0.86, o.r / rkN * (0.9 + rv * 0.1)); W.refs.push([mRock, i, o, 1]);
          _c.setRGB(0.82 + rv * 0.3, 0.8 + rv * 0.3, 0.8 + rv * 0.28);
          var rb = BM.at(o.x, o.y); if (rb === 1) _c.multiplyScalar(0.58); else if (rb === 3) { _c.g *= 1.06; _c.b *= 1.24; } else if (rb === 4) { _c.r *= 0.76; _c.b *= 0.8; } else if (rb === 5) { _c.r *= 1.1; _c.b *= 0.88; }
          mRock.setColorAt(i, _c);
          setM(null, 0, o.x, rh * 0.12, o.y, o.rot || 0, o.r / rkF, rh * 0.86, o.r / rkF * (0.9 + rv * 0.1)); bake(B, fRock, _m, _c, FM); lodChk(1, fRock, o);
        }
      }
      list = PB[ci];
      if (list.length) {
        var mPil = chunkInst(gPil, mStone, list.length, ci, true, 120);
        for (i = 0; i < list.length; i++) {
          o = list[i]; var pv = o.v == null ? 0.5 : o.v;
          setM(mPil, i, o.x, 0, o.y, o.rot || 0, o.r / 40, (o.h || 250) / 250 * (0.6 + 0.4 * pv), o.r / 40); W.refs.push([mPil, i, o, 2]);
          _c.setRGB(0.9 + pv * 0.2, 0.9 + pv * 0.18, 0.88 + pv * 0.16); mPil.setColorAt(i, _c); bake(B, fPil, _m, _c, FM); lodChk(2, fPil, o);
        }
      }
      list = XB[ci];
      if (list.length) {
        var D = newBake();
        for (i = 0; i < list.length; i++) {
          o = list[i]; var tp = TP[o.kind], kd = o.kind, bi = BM.at(o.x, o.y), xv = o.v == null ? 0.5 : o.v, gs = 0.86 + xv * 0.26, ea = 0, hh = hash3(o.x, o.y, 5), sel = 0, ph = Math.max(o.h || tp.H, 1) / tp.H;
          _c.setRGB(gs, gs, gs);
          if (kd === 'dead' || kd === 'elder' || kd === 'stump') { if (bi === 1) _c.setRGB(0.3 * gs, 0.27 * gs, 0.27 * gs); else if (bi === 4) _c.setRGB(0.72 * gs, 0.8 * gs, 0.68 * gs); }
          else if (kd === 'crystal' || kd === 'spire') { if ((o.x < -3000) !== (hh < 0.2)) _c.setRGB(0.95, 0.62, 1.25); else if (hh > 0.86) _c.setRGB(1.2, 0.72, 0.9); else _c.setRGB(0.62, 1.0, 1.15); if (kd === 'spire') ea = 0.3; }
          else if (kd === 'shroom') { sel = gs; if (bi === 4) { ea = 0.4; if (hh < 0.6) _c.setRGB(0.3, 0.9, 0.82); else _c.setRGB(0.62, 0.4, 0.95); } else if (hh < 0.55) _c.setRGB(0.95, 0.3, 0.22); else _c.setRGB(0.88, 0.62, 0.36); }
          else if (kd === 'oak') { sel = gs; if (bi === 5 && hh < 0.4) _c.setRGB(1.5, 1.0, 0.42); else if (hh > 0.85) _c.setRGB(1.6, 0.74, 0.38); else _c.setRGB(0.85 + hh * 0.3, 1.0, 0.8 + hh * 0.3); }
          setM(null, 0, o.x, 0, o.y, o.rot || 0, o.r / tp.R, ph, o.r / tp.R); bake(D, tp.n, _m, _c, null, ea, sel); xChk(0, o, tp.n, tp.R);
          setM(null, 0, o.x, 0, o.y, o.rot || 0, o.r / tp.Rf, ph, o.r / tp.Rf); bake(B, tp.f, _m, _c, null, ea, sel); xChk(1, o, tp.f, tp.Rf);
        }
        var dm = new T3.Mesh(bakedGeo(D), mProp); dm.castShadow = dm.receiveShadow = true; dm.userData.cast = true; root.add(dm); W.casters.push(dm); chk.near.push(dm); W.propTris += D.P.length / 9;
      }
      if (B.P.length) { chk.far = new T3.Mesh(bakedGeo(B), mProp); chk.far.castShadow = chk.far.receiveShadow = true; chk.far.userData.cast = true; chk.far.visible = false; root.add(chk.far); W.casters.push(chk.far); W.farTris += B.P.length / 9; }
      W.chunks.push(chk);
    }
    curChunk = null;

    // ---- border: rampart blocks just outside ±HALF, cliff boulders behind, a far tree line — baked into ONE static mesh per side
    var gBlock = geoBlock(), gCliff = geoRockLo(), gFar = geoFarTree(), SB = [newBake(), newBake(), newBake(), newBake()], KS = HALF / 4000;
    var per = Math.round(48 * KS), nBlock = 0, nCliff = Math.round(64 * KS) * 4, nFar = W.farN = Math.round(130 * KS) * 4, sd4, side;
    function sidePos(sd, along, out) { x = sd === 0 ? along : sd === 1 ? out : sd === 2 ? -along : -out; z = sd === 0 ? -out : sd === 1 ? along : sd === 2 ? out : -along; }
    for (sd4 = 0; sd4 < 4; sd4++) for (i = 0; i < per; i++) {
      var u = (i + 0.5) / per * 2 - 1, bw = (HALF * 2 + 160) / per * (0.96 + R() * 0.14), bh = 120 + R() * 150 + 90 * Math.max(0, Math.sin(i * 0.9 + sd4 * 2)), bd = 90 + R() * 44, off = HALF + 22 + bd / 2 + R() * 14, bl = [[u * (HALF + 80), off, bw, bh, bd, 0, (R() - 0.5) * 0.07]];
      if (R() < 0.1) bl[0][3] *= 0.35;
      if (R() < 0.5) bl.push([u * (HALF + 80) + (R() - 0.5) * 30, off + 6 + R() * 10, bw * (0.55 + R() * 0.3), 50 + R() * 70, bd * 0.8, bl[0][3] * 0.93, (R() - 0.5) * 0.22]);
      if (R() < 0.25) bl.push([u * (HALF + 80) + (R() - 0.5) * 60, off + bd * 0.9 + R() * 60, 60 + R() * 60, 34 + R() * 44, 56 + R() * 44, 0, R() * 3]);
      for (j = 0; j < bl.length; j++) {
        var b = bl[j]; sidePos(sd4, b[0], b[1]);
        setM(null, 0, x, b[5] - 4, z, (sd4 % 2 ? PI / 2 : 0) + b[6], b[2], b[3], b[4]); s = 0.78 + R() * 0.34; _c.setRGB(s, s * 0.98, s * 0.95); bake(SB[sd4], gBlock, _m, _c); nBlock++;
      }
    }
    for (i = 0; i < nCliff; i++) {
      side = i % 4; var t = (Math.floor(i / 4) + R()) / (nCliff / 4) * 2 - 1; d = HALF + 430 + R() * 300; s = 135 + R() * 150;          // far enough out that no boulder leans in over the rampart line
      sidePos(side, t * (HALF + 300), d);
      setM(null, 0, x, s * 0.2, z, R() * TAU, s, s * (1.3 + R() * 1.6), s * (0.8 + R() * 0.4)); _c.setRGB(0.6 + R() * 0.2, 0.58 + R() * 0.2, 0.6 + R() * 0.2); bake(SB[side], gCliff, _m, _c);
    }
    for (i = 0; i < nFar; i++) {
      side = i % 4; var tf = R() * 2 - 1; d = HALF + 340 + Math.pow(R(), 1.4) * 1700; s = 320 + R() * 280;
      sidePos(side, tf * (d + 100), d);
      setM(null, 0, x, -6, z, R() * TAU, s * (0.9 + R() * 0.5), s, s * (0.9 + R() * 0.5)); s = 0.75 + R() * 0.4; _c.setRGB(s, s, s * 0.95); bake(SB[side], gFar, _m, _c);
    }
    W.sides = SB.map(function (sb) { var m = new T3.Mesh(bakedGeo(sb), mStone); m.receiveShadow = true; root.add(m); W.farTris += sb.P.length / 9; return m; });

    mark('obst');
    // ---- mountain silhouettes (a backdrop that follows the camera, like the sky)
    var mp = [], fogC = lin(FOG_OUT), pkA = lin(0x56506a), pkB = lin(0x655c70);      // pre-linearised: the material is not tone mapped
    for (i = 0; i < 40; i++) {
      a = i / 40 * TAU + R() * 0.12; d = 8300 + R() * 2200; var mh = 1100 + R() * 1900, mw = 1500 + R() * 1400, cg = new T3.ConeGeometry(1, 1, 7, 3).toNonIndexed();
      displace(cg, 0.22, i * 3.1, 2.2);
      mp.push({ d: d, g: cg, m: mat4(Math.cos(a) * d, mh * 0.5 - 60, Math.sin(a) * d, R() * TAU, 0, 0, mw, mh, mw), c: fogC, c2: i % 3 ? pkA : pkB });
    }
    mp.sort(function (p1, p2) { return p2.d - p1.d; });          // drawn back to front without depth
    W.mount = new T3.Mesh(merged(mp), new T3.MeshBasicMaterial({ vertexColors: true, fog: false, toneMapped: false, depthTest: false, depthWrite: false }));
    W.mount.frustumCulled = false; W.mount.renderOrder = -9; root.add(W.mount);

    mark('far');
    // ---- dressing (never taller than ~22 units, nothing solid): one wrapped tile per type, drawn around the focus only
    var nl = lattice(77), L = DRESS_L;
    W.uTime = { value: 0 }; W.uCtr = { value: new T3.Vector2(0, 0) };
    W.uFade = { value: 1 }; var DU = { uTime: W.uTime, uCtr: W.uCtr, uFade: W.uFade, uMacro: { value: tMacro }, uBioId: { value: BM.idTex }, uBioT: { value: BM.tint } };
    var mTuftMat = wrapMat(new T3.MeshLambertMaterial({ vertexColors: true, side: T3.DoubleSide }), DU, 0.42, 0.5, true, true, { w: [0.8, 0.14, 0.7, 0.22, 0.9, 1], tint: true });
    var NT = W.tuftMax = 6000, mTuft = W.iTuft = inst(geoTuft(), mTuftMat, NT, false, true), tries = 0;
    n = 0;
    while (n < NT && tries++ < NT * 6) {
      x = R() * L; z = R() * L;
      var dens = fbm(nl, x / L * 8 + 20, z / L * 8 + 20);
      if (R() > sstep(0.3, 0.6, dens) + 0.12) continue;
      s = 0.7 + R() * 0.6; setM(mTuft, n, x, 0, z, R() * TAU, s, s * (0.8 + R() * 0.45), s);
      var dry = R() < 0.25 ? 1 : 0; _c.setRGB(0.8 + R() * 0.35 + dry * 0.45, 0.85 + R() * 0.3 + dry * 0.1, 0.7 + R() * 0.3 - dry * 0.25); mTuft.setColorAt(n, _c); n++;
    }
    W.tuftN = n; mTuft.count = n; root.add(mTuft);

    var NS = W.pebN = 600, mPeb = W.iPeb = inst(geoPebble(), wrapMat(matStone(tNoise), DU, 2, 2, false, false, { w: [0.5, 0.9, 1, 1, 0.3, 0.4] }), NS, false, true);
    for (i = 0; i < NS; i++) {
      x = R() * L; z = R() * L;
      s = 3.5 + R() * R() * 9; setM(mPeb, i, x, s * 0.2, z, R() * TAU, s * (1 + R() * 0.5), s * 0.62, s);
      s = 0.75 + R() * 0.35; _c.setRGB(s, s, s); mPeb.setColorAt(i, _c);
    }
    root.add(mPeb);

    var NF = W.flowMax = 900, mFlowMat = wrapMat(new T3.MeshLambertMaterial({ vertexColors: true, side: T3.DoubleSide }), DU, 0.3, 0.4, false, true, { w: [0.2, 0, 0.3, 0, 0.08, 1] }), mFlow = W.iFlow = inst(geoFlower(), mFlowMat, NF, false, false);
    var FC = [0xfff1c4, 0xffd24a, 0xc98bff, 0xff7a5c, 0x9fd0ff, 0xffffff]; n = 0; tries = 0;
    while (n < NF && tries++ < 4000) {
      var cx = R() * L, cz = R() * L, fcol = lin(FC[(R() * FC.length) | 0]), cn = 5 + (R() * 9 | 0);
      for (j = 0; j < cn && n < NF; j++) {
        a = R() * TAU; d = R() * 46; x = cx + Math.cos(a) * d; z = cz + Math.sin(a) * d;
        s = 0.8 + R() * 0.7; setM(mFlow, n, x, 0, z, R() * TAU, s, s, s); mFlow.setColorAt(n, fcol); n++;
      }
    }
    W.flowN = n; mFlow.count = n; root.add(mFlow);

    var NB = 26, mBone = W.iBone = inst(geoBones(), wrapMat(new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), DU, 0.2, 0.25, false, false, { w: [0.4, 1, 1, 0.8, 0.8, 0.25] }), NB, false, true);
    for (n = 0; n < NB; n++) { x = R() * L; z = R() * L; s = 0.8 + R() * 0.5; setM(mBone, n, x, 0, z, R() * TAU, s, s, s); _c.setRGB(1, 1, 1); mBone.setColorAt(n, _c); }
    mBone.count = NB; root.add(mBone);

    // ---- dressing that belongs to one or two biomes (drawn only while such a region is near the focus)
    W.dress2 = [];
    function dress(geo, mat, max, w, kr, kb, sway, upn, place) {
      mat.polygonOffset = true; mat.polygonOffsetFactor = -1; mat.polygonOffsetUnits = -1;
      var mm = inst(geo, wrapMat(mat, DU, kr, kb, sway, upn, { w: w }), max, false, false), k2;
      for (k2 = 0; k2 < max; k2++) { _c.setRGB(1, 1, 1); place(k2); mm.setMatrixAt(k2, _m); mm.setColorAt(k2, _c); }
      mm.userData.max = max; mm.userData.w = w; root.add(mm); W.dress2.push(mm); return mm;
    }
    function LM() { return new T3.MeshLambertMaterial({ vertexColors: true, side: T3.DoubleSide }); }
    function BMt() { return new T3.MeshBasicMaterial({ vertexColors: true, side: T3.DoubleSide }); }
    var ccx = 0, ccz = 0;
    dress(geoFern(), LM(), 700, [1, 0, 0.1, 0, 0.5, 0.15], 0.3, 0.4, true, true, function () { s = 0.7 + R() * 0.4; setM(null, 0, R() * L, 0, R() * L, R() * TAU, s, s * (0.8 + R() * 0.25), s); s = 0.8 + R() * 0.4; _c.setRGB(s, s, s * 0.9); });
    dress(geoShroomS(), LM(), 320, [0.7, 0, 0.15, 0, 1, 0.1], 0.3, 0.4, false, true, function () { s = 0.8 + R() * 0.8; setM(null, 0, R() * L, 0, R() * L, R() * TAU, s, s, s); var q = R(); if (q < 0.4) _c.setRGB(0.9, 0.28, 0.2); else if (q < 0.7) _c.setRGB(0.85, 0.62, 0.38); else _c.setRGB(0.5, 0.85, 0.8); });
    dress(geoBlades(9, 8, 12.5, 0.7, 7, 4, 0x3f5a30, 0x93a558, 0x4a3020, 23), LM(), 1100, [0, 0, 0, 0, 1, 0], 0.3, 0.4, true, true, function (k2) { if (k2 % 7 === 0) { ccx = R() * L; ccz = R() * L; } s = 0.78 + R() * 0.2; setM(null, 0, ccx + (R() - 0.5) * 70, 0, ccz + (R() - 0.5) * 70, R() * TAU, s, s, s); s = 0.8 + R() * 0.4; _c.setRGB(s, s, s); });
    dress(geoScorch(), BMt(), 200, [0, 1, 0.05, 0, 0, 0], 0.5, 2, false, false, function () { s = 0.6 + R() * 0.9; setM(null, 0, R() * L, 0, R() * L, R() * TAU, s, 1, s); });
    dress(geoLitter(), new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: T3.DoubleSide }), 240, [0.03, 0.2, 1, 0.1, 0.03, 0.05], 0.3, 2, false, false, function () { s = 0.8 + R() * 0.5; setM(null, 0, R() * L, 0, R() * L, R() * TAU, s, 1, s); s = 0.85 + R() * 0.25; _c.setRGB(s, s, s); });
    dress(geoShards(), BMt(), 420, [0, 0, 0, 1, 0, 0], 0.5, 2, false, false, function () { s = 0.6 + R() * 0.5; setM(null, 0, R() * L, 0, R() * L, R() * TAU, s, s, s); if (R() < 0.3) _c.setRGB(0.95, 0.62, 1.2); else _c.setRGB(0.7, 1.0, 1.1); });
    dress(geoLeaves(), LM(), 320, [0.25, 0, 0.1, 0, 0.1, 0.9], 0.3, 0.4, false, true, function () { s = 0.8 + R() * 0.6; setM(null, 0, R() * L, 0, R() * L, R() * TAU, s, 1, s); s = 0.8 + R() * 0.4; _c.setRGB(s, s, s); });
    W.pres = [0, 0, 0, 0, 0, 0];

    mark('dress');
    // ---- the Ashstorm wall
    var sg = new T3.CylinderGeometry(1, 1, 1, 192, 6, true); sg.translate(0, 0.5, 0);
    W.storm = new T3.Mesh(sg, matStorm()); W.storm.frustumCulled = false; W.storm.visible = false; W.storm.renderOrder = 6; root.add(W.storm);
    var rp = [], rs = [], ri = [], RS = 256;
    for (i = 0; i <= RS; i++) { a = i / RS * TAU; rp.push(Math.cos(a), 0, Math.sin(a), Math.cos(a), 0, Math.sin(a)); rs.push(0, 1); if (i < RS) ri.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2); }
    var rg = new T3.BufferGeometry(); rg.setAttribute('position', new T3.Float32BufferAttribute(rp, 3)); rg.setAttribute('side', new T3.Float32BufferAttribute(rs, 1)); rg.setIndex(ri);
    W.ring = new T3.Mesh(rg, matStormRing()); W.ring.frustumCulled = false; W.ring.visible = false; W.ring.position.y = 1.6; W.ring.renderOrder = 5; root.add(W.ring);

    // ---- loot orbs + chest glows (pooled, instanced)
    W.iGem = inst(new T3.OctahedronGeometry(1, 0), matGem(), NLOOT, false, false);
    W.iDisc = inst(new T3.PlaneGeometry(2, 2).rotateX(-PI / 2), matGlow(0), NGLOW, false, false); W.iDisc.material.polygonOffset = true; W.iDisc.material.polygonOffsetFactor = -3; W.iDisc.material.polygonOffsetUnits = -3;
    var bg1 = new T3.PlaneGeometry(1, 1).translate(0, 0.5, 0), bg2 = bg1.clone().rotateY(PI / 2);
    W.iBeam = inst(merged([{ g: bg1, c: 0xffffff }, { g: bg2, c: 0xffffff }]), matGlow(1), NGLOW, false, false);
    [W.iGem, W.iDisc, W.iBeam].forEach(function (m) { _c.setRGB(1, 1, 1); m.setColorAt(0, _c); m.count = 0; m.visible = false; m.renderOrder = 4; root.add(m); });
    W.tierCol = {}; for (var tk in TIERS) W.tierCol[tk] = lin(TIERS[tk][0]);

    // ---- chests (wooden / gilded × body / lid)
    var CM = {
      w: new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.05, side: T3.DoubleSide }),
      i: new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.2, emissive: lin(0x12305a), emissiveIntensity: 0.35, side: T3.DoubleSide }),
      g: new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.1, emissive: lin(0x6a4200), emissiveIntensity: 0.55, side: T3.DoubleSide }),
      r: new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.05, emissive: lin(0x7a6248), emissiveIntensity: 0.75, side: T3.DoubleSide })
    };
    W.chest = {};
    ['wooden', 'iron', 'gilded', 'radiant'].forEach(function (kd) {
      var cgk = geoChest(kd), key = CHK[kd].k;
      W.chest[key + 'b'] = inst(cgk.body, CM[key], NCHEST, true, true); W.chest[key + 'l'] = inst(cgk.lid, CM[key], NCHEST, false, true);
    });
    for (var ck in W.chest) { _c.setRGB(1, 1, 1); W.chest[ck].setColorAt(0, _c); W.chest[ck].count = 0; W.chest[ck].visible = false; root.add(W.chest[ck]); if (W.chest[ck].userData.cast) W.casters.push(W.chest[ck]); }
    W.iRune = inst(new T3.PlaneGeometry(2, 2).rotateX(-PI / 2), matRune(), NCHEST, false, false); _c.setRGB(1, 1, 1); W.iRune.setColorAt(0, _c); W.iRune.count = 0; W.iRune.visible = false; W.iRune.renderOrder = 4; root.add(W.iRune);
    W.cRad = lin(0xffe2a8); W.cStreak = lin(0xfff2d8);

    // ---- creature camps (S.camps): a flat kit near the camera, a flickering flame and a ground glow as far as the fog
    W.iCamp = inst(geoCamp(), new T3.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true, side: T3.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), NKIT, false, true);
    W.iFlame = inst(merged([{ g: bg1, c: 0xffffff }, { g: bg2, c: 0xffffff }]), matFlame(), NCAMP, false, false);
    W.iCampGlow = inst(new T3.PlaneGeometry(2, 2).rotateX(-PI / 2), matGlow(0), NCAMP, false, false); W.iCampGlow.material.polygonOffset = true; W.iCampGlow.material.polygonOffsetFactor = -2; W.iCampGlow.material.polygonOffsetUnits = -2;
    [W.iCamp, W.iFlame, W.iCampGlow].forEach(function (m) { if (m !== W.iCamp) { _c.setRGB(1, 1, 1); m.setColorAt(0, _c); m.renderOrder = 4; } m.count = 0; m.visible = false; root.add(m); });

    W.counts = { blocks: nBlock, cliffs: nCliff, chunks: CH * CH, farTris: W.farTris, propTris: W.propTris };
    W.center = new T3.Vector3(); W.fwd = new T3.Vector3();
    A.setQuality(opts.quality == null ? 2 : opts.quality);
    updateShadow(null, null);
    mark('total');
  };

  A.setQuality = function (q) {
    if (!W) return;
    q = q | 0; q = q < 0 ? 0 : q > 2 ? 2 : q; W.q = q;
    var sh = q > 0, size = q > 1 ? 2048 : 1024, i;
    W.sun.castShadow = sh;
    if (W.sun.shadow.mapSize.x !== size) { W.sun.shadow.mapSize.set(size, size); if (W.sun.shadow.map) { W.sun.shadow.map.dispose(); W.sun.shadow.map = null; } }
    for (i = 0; i < W.casters.length; i++) W.casters[i].castShadow = sh;
    W.iTuft.count = Math.min(W.tuftN, q === 2 ? 5200 : q === 1 ? 3400 : 1600);
    W.iFlow.count = Math.min(W.flowN, q === 2 ? W.flowMax : q === 1 ? 600 : 300);
    W.iPeb.count = q === 2 ? W.pebN : q === 1 ? 400 : 220;
    W.nearR = q === 2 ? 1050 : q === 1 ? 800 : 500;          // detailed obstacle meshes only within this distance of the camera
    W.iBone.visible = true;
    for (i = 0; i < W.dress2.length; i++) W.dress2[i].count = Math.round(W.dress2[i].userData.max * (q === 2 ? 1 : q === 1 ? 0.65 : 0.35));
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
    var half = clamp(Math.ceil((520 + Math.max(0, camY - 320) * 0.9) / 130) * 130, 520, 2990);          // grows with altitude so the drop sees shadows across the view
    if (half !== W.shHalf) {
      W.shHalf = half; W.sunD = 1400 + half * 0.95; var sc = sun.shadow.camera; sc.far = W.sunD + half * 0.85 + 900; sc.left = -half; sc.right = half; sc.top = half; sc.bottom = -half; sc.updateProjectionMatrix();
      sun.shadow.normalBias = 2.0 * half / 520;
    }
    var texel = half * 2 / sun.shadow.mapSize.x;
    var a = Math.round(c.dot(W.sRight) / texel) * texel, b = Math.round(c.dot(W.sUp) / texel) * texel, d = c.dot(SUN_DIR);
    _v.set(0, 0, 0).addScaledVector(W.sRight, a).addScaledVector(W.sUp, b).addScaledVector(SUN_DIR, d);
    sun.target.position.copy(_v); sun.position.copy(_v).addScaledVector(SUN_DIR, W.sunD);
    sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
  }
  function hideDyn() {
    if (!W) return;
    W.storm.visible = W.ring.visible = false; W.mGround.userData.U.uStorm.value.w = 0;
    W.iGem.visible = W.iDisc.visible = W.iBeam.visible = W.iRune.visible = false; W.iGem.count = W.iDisc.count = W.iBeam.count = W.iRune.count = 0;
    for (var k in W.chest) { W.chest[k].visible = false; W.chest[k].count = 0; }
    W.iCamp.visible = W.iFlame.visible = W.iCampGlow.visible = false; W.iCamp.count = W.iFlame.count = W.iCampGlow.count = 0;
  }
  function flush(m, n) { m.count = n; m.visible = n > 0; if (n > 0) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; } }

  A.update = function (dt, t, S, camera, focus) {
    if (!W) return;
    try {
      t = +t || 0;
      W.uTime.value = t; W.sky.material.uniforms.uTime.value = t;
      if (camera) { W.sky.position.copy(camera.position); W.mount.position.set(camera.position.x, Math.max(0, camera.position.y - 150) * 0.7, camera.position.z); }
      updateShadow(camera || null, focus || null);
      W.uCtr.value.set(W.center.x, W.center.z);            // the dressing tile wraps around the shadow centre (= focus)
      var camY = camera ? camera.position.y : 300, cpx = camera ? camera.position.x : W.center.x, cpz = camera ? camera.position.z : W.center.z, hk = Math.max(0, camY - 420);
      W.fog.near = 1300 + hk * 1.3; W.fog.far = W.fogFar + hk * 2.4;          // from the air the haze lifts so the whole map reads
      var fade = 1 - sstep(650, 1150, camY); W.uFade.value = fade; W.iTuft.visible = W.iFlow.visible = W.iPeb.visible = W.iBone.visible = fade > 0.001;
      var PR = W.pres, D2 = W.dress2, di, dj, dw;
      if (fade > 0.001) {                                   // which biomes are within the dressing tile
        for (di = 0; di < 6; di++) PR[di] = 0;
        for (di = -1; di <= 1; di++) for (dj = -1; dj <= 1; dj++) PR[W.BM.at(W.center.x + di * 1050, W.center.z + dj * 1050)] = 1;
      }
      for (di = 0; di < D2.length; di++) { dw = D2[di].userData.w; D2[di].visible = fade > 0.001 && (PR[0] * dw[0] + PR[1] * dw[1] + PR[2] * dw[2] + PR[3] * dw[3] + PR[4] * dw[4] + PR[5] * dw[5]) > 0.09; }
      var CL = W.chunks, hc = W.cell * 0.5, ci, chk, ddx, ddz, dd, nr, k2, cullD = W.fog.far + 150, airK = 1 + clamp((camY - 500) / 900, 0, 2.6);
      for (ci = 0; ci < CL.length; ci++) {                  // LOD per chunk: detailed instances near, one baked mesh far, nothing past the fog
        chk = CL[ci]; ddx = Math.max(0, Math.abs(cpx - chk.x) - hc); ddz = Math.max(0, Math.abs(cpz - chk.z) - hc); dd = Math.sqrt(ddx * ddx + ddz * ddz + (camY > 500 ? camY * camY : 0));
        nr = dd < (chk.on === true ? W.nearR + 160 : W.nearR);
        if (nr !== chk.on) { chk.on = nr; for (k2 = 0; k2 < chk.near.length; k2++) chk.near[k2].visible = nr; }
        if (chk.far) chk.far.visible = !nr && dd < cullD;
      }
      var cull2 = cullD * cullD;

      var spoils = !!(S && S.mode === 'spoils');
      // ---- storm
      var st = spoils && S.storm, us = W.mGround.userData.U.uStorm.value;
      if (st && isFinite(st.r) && isFinite(st.x) && isFinite(st.y)) {
        var r = Math.max(0.5, st.r);
        W.storm.visible = W.ring.visible = true;
        W.storm.position.set(st.x, 0, st.y); W.storm.scale.set(r, STORM_H + Math.min(r, 8000) * 0.1, r);
        W.storm.material.uniforms.uTime.value = t;
        var cdx = camera ? camera.position.x - st.x : 0, cdz = camera ? camera.position.z - st.y : 0, inside = cdx * cdx + cdz * cdz < r * r;
        var ug = W.storm.material.uniforms.uGain; ug.value += ((inside ? 0.42 : 1) - ug.value) * Math.min(1, (dt || 0.016) * 3);
        W.ring.position.set(st.x, 1.6, st.y); W.ring.material.uniforms.uR.value = r; W.ring.material.uniforms.uTime.value = t;
        W.ring.material.uniforms.uW.value = Math.min(90, 30 + r * 0.5) * (1 + (camera ? clamp((camera.position.y - 450) / 500, 0, 2.5) : 0));      // wider from the air so the drop can read it
        us.set(st.x, st.y, r, 1);
      } else { W.storm.visible = W.ring.visible = false; us.w = 0; }

      // ---- loot orbs
      var nG = 0, nD = 0, nB = 0, i, L, col, ti, pop, bl, ph, k, gem = W.iGem, disc = W.iDisc, beam = W.iBeam;
      var loot = S && S.loot;
      if (loot && loot.length) {
        for (i = 0; i < loot.length && nG < NLOOT && nD < NGLOW && nB < NGLOW; i++) {
          L = loot[i]; if (!L || !isFinite(L.x) || !isFinite(L.y)) continue;
          if ((L.x - cpx) * (L.x - cpx) + (L.y - cpz) * (L.y - cpz) > cull2) continue;
          ti = TIERS[L.tier] ? TIERS[L.tier][1] : 0; col = W.tierCol[L.tier] || W.tierCol.common;
          pop = clamp((L.t || 0) / 0.4, 0, 1); k = pop - 1; pop = 1 + 2.7 * k * k * k + 1.7 * k * k;        // ease-out-back
          bl = (L.dur != null && L.dur - (L.t || 0) < 6) ? (Math.sin((L.t || 0) * 11) > 0 ? 1 : 0.22) : 1;
          ph = (L.id || i) * 1.713;
          setM(gem, nG, L.x, 34 + Math.sin(t * 2.2 + ph) * 4.5, L.y, t * 1.7 + ph, 8 * pop, 12.5 * pop, 8 * pop);
          _c.copy(col).multiplyScalar(bl * (0.9 + ti * 0.08)); gem.setColorAt(nG, _c); nG++;
          var dr = (30 + ti * 9) * pop * (1 + 0.06 * Math.sin(t * 3 + ph)) * airK;
          setM(disc, nD, L.x, 1.3, L.y, 0, dr, 1, dr); _c.copy(col).multiplyScalar(bl * (0.75 + ti * 0.2)); disc.setColorAt(nD, _c); nD++;
          setM(beam, nB, L.x, 2, L.y, ph, BEAM_W[ti] * pop * airK, BEAM_H[ti] * pop, BEAM_W[ti] * pop * airK); _c.copy(col).multiplyScalar(bl * BEAM_I[ti]); beam.setColorAt(nB, _c); nB++;
        }
      }
      // ---- chests (4 kinds; arrival animation while S.t - bornT < 1.2)
      var ch = S && S.chests, cn = {}, C = W.chest, rune = W.iRune, nR = 0, ck;
      for (ck in C) cn[ck] = 0;
      if (ch && ch.length) {
        var now = +S.t, FALL = 0.55;
        for (i = 0; i < ch.length; i++) {
          var c = ch[i]; if (!c || !isFinite(c.x) || !isFinite(c.y)) continue;
          var K = (typeof c.kind === 'string' && CHK.hasOwnProperty(c.kind)) ? CHK[c.kind] : CHK.wooden, bm = C[K.k + 'b'], lm = C[K.k + 'l'], bi = cn[K.k + 'b'];
          if (bi >= NCHEST || (c.x - cpx) * (c.x - cpx) + (c.y - cpz) * (c.y - cpz) > cull2) continue;
          cn[K.k + 'b']++; cn[K.k + 'l']++;
          var ry = -(+c.rot || 0) + PI / 2, op = 0, cy = 0, sx = K.s, sy = K.s, glow = 1, age = (c.bornT > 0 && isFinite(now)) ? now - c.bornT : 9, u;
          col = K.tier ? W.tierCol[K.tier] : null; ph = (+c.id || i) * 2.1;
          if (age >= 0 && age < 1.2) {
            if (age < FALL) {                    // falling with a light streak
              u = age / FALL; cy = 300 * (1 - u * u); glow = 0;
              if (nB < NGLOW) { setM(beam, nB, c.x, cy + 10, c.y, ph, 9 + K.bw * 0.3, 90 + 230 * u * (1 - u * 0.6), 9 + K.bw * 0.3); _c.copy(col || W.cStreak).lerp(W.cStreak, 0.5).multiplyScalar(0.9); beam.setColorAt(nB, _c); nB++; }
            } else {                             // squash, flash ring, settle
              u = (age - FALL) / (1.2 - FALL); k = Math.sin(Math.min(1, u * 2.4) * PI) * (1 - u) * 0.34; sy = K.s * (1 - k); sx = K.s * (1 + k * 0.6); glow = u;
              if (nR < NCHEST) { dr = (34 + 150 * (1 - (1 - u) * (1 - u))) * K.s; setM(rune, nR, c.x, 1.5, c.y, ph, dr, 1, dr); _c.copy(col || W.cStreak).lerp(W.cStreak, 0.4).multiplyScalar(1.5 * (1 - u) * (1 - u)); rune.setColorAt(nR, _c); nR++; }
              if (nD < NGLOW) { dr = 70 * K.s; setM(disc, nD, c.x, 1.4, c.y, 0, dr, 1, dr); _c.copy(col || W.cStreak).lerp(W.cStreak, 0.5).multiplyScalar(1.3 * (1 - u) * (1 - u)); disc.setColorAt(nD, _c); nD++; }
            }
          }
          if (c.open) { op = (c.openT != null && isFinite(now)) ? clamp((now - c.openT) / 0.4, 0, 1) : 1; op = 1 - (1 - op) * (1 - op); }
          _q.setFromAxisAngle(_ax, ry); _p.set(c.x, cy, c.y); _s.set(sx, sy, sx); _m.compose(_p, _q, _s); bm.setMatrixAt(bi, _m);
          _m2.makeTranslation(0, 18.4, -13); _m3.makeRotationX(-1.95 * op); _m.multiply(_m2).multiply(_m3); lm.setMatrixAt(bi, _m);
          var dim = 1 - op * 0.5; _c.setRGB(dim, dim, dim); bm.setColorAt(bi, _c); lm.setColorAt(bi, _c);
          if (col && !c.open && glow > 0) {
            var pu = K.rune ? 0.82 + 0.18 * Math.sin(t * 3.1 + ph) : 1, wob2 = 5 * Math.sin(t * 2.4 + ph);
            if (nD < NGLOW) { dr = (K.disc + (K.rune || K.k === 'g' ? wob2 : 0)) * airK; setM(disc, nD, c.x, 1.3, c.y, 0, dr, 1, dr); _c.copy(col).multiplyScalar(K.dI * glow * pu); disc.setColorAt(nD, _c); nD++; }
            if (nB < NGLOW) { setM(beam, nB, c.x, 20 * K.s, c.y, ph, K.bw * airK, K.bh * (0.4 + 0.6 * glow), K.bw * airK); if (K.rune) _c.copy(col).lerp(W.cRad, 0.45); else _c.copy(col); _c.multiplyScalar(K.bI * glow * pu); beam.setColorAt(nB, _c); nB++; }
            if (K.rune) {
              if (nR < NCHEST) { setM(rune, nR, c.x, 1.5, c.y, t * 0.35 + ph, 132 * Math.min(airK, 2.2), 1, 132 * Math.min(airK, 2.2)); _c.copy(col).lerp(W.tierCol.epic, 0.35 + 0.25 * Math.sin(t * 1.3 + ph)).multiplyScalar(0.8 * glow * pu); rune.setColorAt(nR, _c); nR++; }
              if (nD < NGLOW) { setM(disc, nD, c.x, 1.35, c.y, 0, 62, 1, 62); _c.copy(W.tierCol.epic).multiplyScalar(0.7 * glow * pu); disc.setColorAt(nD, _c); nD++; }
            }
          }
        }
      }
      // ---- creature camps
      var camps = spoils && S.camps, nK = 0, nFl = 0, nCg = 0, kit = W.iCamp, flm = W.iFlame, cgl = W.iCampGlow;
      if (camps && camps.length) {
        var kitR2 = camY < 1500 ? 2600 * 2600 : 0;
        for (i = 0; i < camps.length && nFl < NCAMP && nCg < NCAMP; i++) {
          var cp = camps[i]; if (!cp || !isFinite(cp.x) || !isFinite(cp.y)) continue;
          var cd2 = (cp.x - cpx) * (cp.x - cpx) + (cp.y - cpz) * (cp.y - cpz); if (cd2 > cull2) continue;
          ph = i * 2.399; var big = cp.elite ? 1.5 : 1, live = 1, mb = cp.mobs, mi;
          if (mb && mb.length) { live = 0; for (mi = 0; mi < mb.length; mi++) if (mb[mi] && mb[mi].alive !== false && !(mb[mi].hp <= 0)) { live = 1; break; } }      // a cleared camp burns down to embers
          var fk = 0.82 + 0.13 * Math.sin(t * 9.1 + ph) + 0.07 * Math.sin(t * 23.3 + ph * 1.7), fa = Math.min(airK, 2.4);
          if (cd2 < kitR2 && nK < NKIT) { setM(kit, nK, cp.x, 0, cp.y, ph, big, 1, big); nK++; }
          if (live) { setM(flm, nFl, cp.x, 3, cp.y, ph + t * 0.5, 19 * big * fa * (1.12 - fk * 0.2), 44 * big * fa * fk, 19 * big * fa); _c.setRGB(1, 1, 1); flm.setColorAt(nFl, _c); nFl++; }
          dr = (live ? 100 : 42) * big * (0.9 + fk * 0.15) * airK; setM(cgl, nCg, cp.x, 1.2, cp.y, 0, dr, 1, dr); _c.setRGB(1.0, 0.42, 0.1).multiplyScalar(live ? 0.6 * fk : 0.2); cgl.setColorAt(nCg, _c); nCg++;
        }
      }
      flush(kit, nK); flush(flm, nFl); flush(cgl, nCg);
      flush(gem, nG); flush(disc, nD); flush(beam, nB); flush(rune, nR);
      for (ck in C) flush(C[ck], cn[ck]);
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
    return { built: true, quality: W.q, obstacles: W.obs.length, trees: W.trees.length, rocks: W.rocks.length, pillars: W.pillars.length, props: W.pxN, camps: W.iCampGlow.count, campKits: W.iCamp.count, tufts: W.iTuft.count, flowers: W.iFlow.count, prof: W.prof, farTrees: W.farN, nearChunks: W.chunks.filter(function (c) { return c.on; }).length, half: W.half, counts: W.counts, shadowHalf: W.shHalf, loot: W.iGem.count, chests: W.chest.wb.count + W.chest.ib.count + W.chest.gb.count + W.chest.rb.count, storm: W.storm.visible };
  };

  /* test hook: how far every obstacle's visual is from its collider (position, and footprint radius) */
  A.verify = function () {
    if (!W) return null;
    var m = new T3.Matrix4(), p = new T3.Vector3(), q = new T3.Quaternion(), s = new T3.Vector3(), maxPos = 0, maxR = 0, n = 0, i, o;
    var RV = [function (sc) { return sc.x; }, function (sc) { return sc.x * W.rockR; }, function (sc) { return sc.x * 40; }], ext = [-1e9, -1e9, -1e9], j, rf;
    for (i = 0; i < W.refs.length; i++) {
      rf = W.refs[i]; o = rf[2]; if (rf[1] >= rf[0].count) continue;
      rf[0].getMatrixAt(rf[1], m); m.decompose(p, q, s); maxPos = Math.max(maxPos, Math.abs(p.x - o.x), Math.abs(p.z - o.y)); maxR = Math.max(maxR, Math.abs(RV[rf[3]](s) - o.r)); n++;
      ext[rf[3]] = Math.max(ext[rf[3]], extBelow(rf[0].geometry, m, o.x, o.y) - o.r);
      if (rf[4]) for (j = 0; j < 3; j++) { rf[4].getMatrixAt(rf[1] * 3 + j, m); ext[0] = Math.max(ext[0], extBelow(rf[4].geometry, m, o.x, o.y) - o.r); }
    }
    function r2(v) { return Math.round(v * 100) / 100; }
    var over = { tree: r2(ext[0]), rock: r2(ext[1]), pillar: r2(ext[2]), lodTree: r2(W.lodExt[0]), lodRock: r2(W.lodExt[1]), lodPillar: r2(W.lodExt[2]) };          // max (reach below 120 height − r)
    var kd; for (kd in W.pxN) { n += W.pxN[kd]; over[kd] = r2(W.px[0][kd]); over['lod' + kd.charAt(0).toUpperCase() + kd.slice(1)] = r2(W.px[1][kd]); }          // merged props: measured while they were baked
    maxPos = Math.max(maxPos, W.pxPos); maxR = Math.max(maxR, W.pxR);
    var worst = -1e9; for (kd in over) worst = Math.max(worst, over[kd]);
    return { n: n, total: W.obs.length, maxPos: maxPos, maxR: r2(maxR), worstOver: worst, over: over };
  };
})();
