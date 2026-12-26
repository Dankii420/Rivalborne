/* 32-chars3d.js — procedural 3D characters (rig, clothing, weapons) + blended procedural animation.  API: G.Chars3D
   Style: stylised low-poly, vertex-coloured, one custom-lit MeshStandardMaterial per model (per-vertex metal/glow masks,
   fake sky reflection + rim light so plate reads without an env map). Geometry is merged per bone and shared by every
   instance of the same class/team; materials are per model (hit flash / stealth alpha are per-unit). */
(function () {
  'use strict';
  var G = window.G = window.G || {};
  var THREE = window.THREE;
  var PI = Math.PI, TAU = PI * 2, HP = PI / 2;
  var sin = Math.sin, cos = Math.cos, abs = Math.abs, min = Math.min, max = Math.max, sqrt = Math.sqrt;
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function sat(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function smooth(v) { v = sat(v); return v * v * (3 - 2 * v); }
  function seg(p, a, b) { return smooth((p - a) / (b - a)); }
  function eOut(v) { v = sat(v); v = 1 - v; return 1 - v * v * v; }
  function eIn(v) { v = sat(v); return v * v; }
  function lerp(a, b, t) { return a + (b - a) * t; }

  /* ───────────────────────────── geometry kit (build time only) ───────────────────────────── */
  var _M = new THREE.Matrix4(), _M2 = new THREE.Matrix4(), _Q = new THREE.Quaternion(), _E = new THREE.Euler(),
    _V = new THREE.Vector3(), _S = new THREE.Vector3(), _Vn = new THREE.Vector3(), _N3 = new THREE.Matrix3(),
    _c1 = new THREE.Color(), _c2 = new THREE.Color();
  var ZERO = [0, 0, 0], NOOPT = {};
  function lin(hex, out) { return out.setHex(hex).convertSRGBToLinear(); }
  function mat4(p, r, s) {
    var m = new THREE.Matrix4(); r = r || ZERO; s = s === undefined ? 1 : s;
    _E.set(r[0], r[1], r[2]); _Q.setFromEuler(_E);
    if (typeof s === 'number') _S.set(s, s, s); else _S.set(s[0], s[1], s[2]);
    _V.set(p[0], p[1], p[2]); return m.compose(_V, _Q, _S);
  }
  function Bone(name, parent, x, y, z, mat) {
    this.name = name; this.parent = parent; this.pos = [x, y, z]; this.rot = [0, 0, 0];
    this.P = []; this.N = []; this.C = []; this.M = []; this.mat = mat || 0;   // 0 main · 1 cloth (double sided) · 2 fx (tintable glow)
    this.shadow = true; this.geo = null; this.tris = 0;
  }
  // append a transformed, coloured copy of `geo` to bone `b`.  o: {p,r,s,par, c2 (colour at local bottom), m (metal 0..1), g (glow 0..n), flat}
  function put(b, geo, col, o) {
    o = o || NOOPT;
    var g = geo.index ? geo.toNonIndexed() : geo;
    if (o.flat || geo.userData.flat || !g.attributes.normal) g.computeVertexNormals();
    var pa = g.attributes.position, na = g.attributes.normal, n = pa.count, i;
    var p = o.p || ZERO, r = o.r || ZERO, s = o.s;
    _E.set(r[0], r[1], r[2]); _Q.setFromEuler(_E);
    if (s === undefined) _S.set(1, 1, 1); else if (typeof s === 'number') _S.set(s, s, s); else _S.set(s[0], s[1], s[2]);
    _V.set(p[0], p[1], p[2]); _M.compose(_V, _Q, _S);
    if (o.par) _M.premultiply(o.par);
    _N3.getNormalMatrix(_M);
    var grad = o.c2 !== undefined, y0 = 0, y1 = 1;
    if (grad) { g.computeBoundingBox(); y0 = g.boundingBox.min.y; y1 = g.boundingBox.max.y; if (y1 - y0 < 1e-5) y1 = y0 + 1; lin(o.c2, _c2); }
    lin(col, _c1);
    var m = o.m || 0, gl = o.g || 0, k;
    for (i = 0; i < n; i++) {
      _V.fromBufferAttribute(pa, i); k = grad ? (_V.y - y0) / (y1 - y0) : 1;
      _V.applyMatrix4(_M); b.P.push(_V.x, _V.y, _V.z);
      _Vn.fromBufferAttribute(na, i).applyMatrix3(_N3).normalize(); b.N.push(_Vn.x, _Vn.y, _Vn.z);
      if (grad) b.C.push(_c2.r + (_c1.r - _c2.r) * k, _c2.g + (_c1.g - _c2.g) * k, _c2.b + (_c1.b - _c2.b) * k);
      else b.C.push(_c1.r, _c1.g, _c1.b);
      b.M.push(m, gl);
    }
    if (g !== geo) g.dispose(); geo.dispose();
  }
  function box(w, h, d) { return new THREE.BoxGeometry(w, h, d); }
  function cyl(rt, rb, h, n) { return new THREE.CylinderGeometry(rt, rb, h, n || 8, 1, false); }
  // open tube hanging from y=0 down to -h (cloth rings); optional arc
  function cylO(rt, rb, h, n, t0, tl) { var g = new THREE.CylinderGeometry(rt, rb, h, n || 12, 1, true, t0 || 0, tl === undefined ? TAU : tl); g.translate(0, -h / 2, 0); return g; }
  function sph(r, w, h, p0, pl, t0, tl) { return new THREE.SphereGeometry(r, w || 8, h || 6, p0 || 0, pl === undefined ? TAU : pl, t0 || 0, tl === undefined ? PI : tl); }
  function dome(r, w, h) { return new THREE.SphereGeometry(r, w || 10, h || 4, 0, TAU, 0, HP); }
  function cone(r, h, n) { return new THREE.ConeGeometry(r, h, n || 6); }
  function tor(R, r, n, m, arc) { return new THREE.TorusGeometry(R, r, n || 5, m || 12, arc === undefined ? TAU : arc); }
  function ring(R, r, m, n) { var g = new THREE.TorusGeometry(R, r, n || 5, m || 12); g.rotateX(HP); return g; }
  function arcRing(R, r, m, a0, arc) { var g = new THREE.TorusGeometry(R, r, 5, m || 10, arc); g.rotateZ(a0); g.rotateX(HP); return g; }
  function octa(r) { var g = new THREE.OctahedronGeometry(r, 0); g.userData.flat = true; return g; }
  // box whose top face is scaled (tx,tz) — plates, wedges
  function taper(w, h, d, tx, tz) {
    var g = new THREE.BoxGeometry(w, h, d), a = g.attributes.position, i;
    for (i = 0; i < a.count; i++) if (a.getY(i) > 0) { a.setX(i, a.getX(i) * tx); a.setZ(i, a.getZ(i) * (tz === undefined ? tx : tz)); }
    g.userData.flat = true; return g;
  }
  // extruded 2D outline (flat [x,y,...]) centred in z
  function ext(pts, depth, bevel) {
    var sh = new THREE.Shape(), i; sh.moveTo(pts[0], pts[1]);
    for (i = 2; i < pts.length; i += 2) sh.lineTo(pts[i], pts[i + 1]);
    sh.closePath();
    var g = new THREE.ExtrudeGeometry(sh, { depth: depth, steps: 1, curveSegments: 3, bevelEnabled: !!bevel, bevelThickness: bevel || 0, bevelSize: bevel || 0, bevelSegments: 1 });
    g.translate(0, 0, -depth / 2); g.userData.flat = true; return g;
  }
  // tapered tube along a spline (horns, bow limbs, hood tips, plumes)
  function horn(pts, r0, r1, ts, rs) {
    var v = [], i, j; for (i = 0; i < pts.length; i++) v.push(new THREE.Vector3(pts[i][0], pts[i][1], pts[i][2]));
    var curve = new THREE.CatmullRomCurve3(v); ts = ts || 8; rs = rs || 6;
    var g = new THREE.TubeGeometry(curve, ts, 1, rs, false), a = g.attributes.position, c = new THREE.Vector3(), q = new THREE.Vector3(), k, rr;
    for (i = 0; i <= ts; i++) {
      k = i / ts; curve.getPointAt(k, c); rr = r0 + (r1 - r0) * k;
      for (j = 0; j <= rs; j++) { q.fromBufferAttribute(a, i * (rs + 1) + j).sub(c).multiplyScalar(rr).add(c); a.setXYZ(i * (rs + 1) + j, q.x, q.y, q.z); }
    }
    g.computeVertexNormals(); return g;
  }
  // cloth panel hanging from y=0 to -h, width wT→wB, bowed in z (edges at +curve), optional tattered hem
  function panel(wT, wB, h, nx, ny, curve, tat) {
    var pos = [], idx = [], ix, iy, v, w, uu, y, a, b2, c, d;
    nx = nx || 2; ny = ny || 1; curve = curve || 0;
    for (iy = 0; iy <= ny; iy++) {
      v = iy / ny; w = wT + (wB - wT) * v;
      for (ix = 0; ix <= nx; ix++) {
        uu = ix / nx - 0.5; y = -v * h;
        if (tat && iy === ny) y -= tat * ((ix % 2) ? 1 : ((ix * 3) % 4) * 0.18);
        pos.push(uu * w, y, curve * 4 * uu * uu);
      }
    }
    for (iy = 0; iy < ny; iy++) for (ix = 0; ix < nx; ix++) { a = iy * (nx + 1) + ix; b2 = a + 1; c = a + nx + 1; d = c + 1; idx.push(a, c, b2, b2, c, d); }
    var g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
  }

  /* ───────────────────────────── class definition helpers ───────────────────────────── */
  function newDef(dims) {
    var D = { bones: [], by: {}, dims: dims, chains: [], drops: [], sprites: [], ik: null, tris: 0 };
    dims.hipH = dims.ul + dims.ll + dims.fh + 1;
    return D;
  }
  function bone(D, name, parent, x, y, z, mat) { var b = new Bone(name, parent, x, y, z, mat); D.bones.push(b); D.by[name] = b; return b; }
  function skeleton(D) {
    var d = D.dims, i, S, sx;
    bone(D, 'hips', null, 0, d.hipH, 0); bone(D, 'spine', 'hips', 0, 3, 0); bone(D, 'chest', 'spine', 0, d.spine, 0);
    bone(D, 'head', 'chest', 0, d.chest + d.neck, 0);
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      bone(D, 'arm' + S, 'chest', sx * d.shW, d.chest - 2.5, 0); bone(D, 'fore' + S, 'arm' + S, 0, -d.ua, 0); bone(D, 'hand' + S, 'fore' + S, 0, -d.fa, 0);
      bone(D, 'leg' + S, 'hips', sx * d.legX, -1, 0); bone(D, 'shin' + S, 'leg' + S, 0, -d.ul, 0); bone(D, 'foot' + S, 'shin' + S, 0, -d.ll, 0);
    }
    return D.by;
  }
  // chain of cloth bones: each hangs from the previous one's end
  function chain(D, base, parent, x, y, z, lens, kind, o) {
    var names = [], i, b;
    for (i = 0; i < lens.length; i++) {
      b = bone(D, base + i, i ? base + (i - 1) : parent, i ? 0 : x, i ? -lens[i - 1] + 0.8 : y, i ? 0 : z, 1);
      names.push(base + i);
    }
    o = o || {};
    D.chains.push({ names: names, kind: kind, rest: o.rest || 0, amp: o.amp === undefined ? 1 : o.amp, stream: o.stream === undefined ? 1 : o.stream, ph: D.chains.length * 1.7 });
    return names.map(function (n) { return D.by[n]; });
  }
  function finalize(D) {
    var i, b, g;
    for (i = 0; i < D.bones.length; i++) {
      b = D.bones[i];
      if (!b.P.length) continue;
      g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.P, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(b.N, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(b.C, 3));
      g.setAttribute('aMat', new THREE.Float32BufferAttribute(b.M, 2));
      g.computeBoundingSphere();
      if (/^(hand|foot|sash|st[LR]|tab|scg|pad)/.test(b.name)) b.shadow = false;   // shadow pass: main body masses only
      b.geo = g; b.tris = b.P.length / 9; D.tris += b.tris;
      b.P = b.N = b.C = b.M = null;
    }
    return D;
  }

  /* ───────────────────────────── materials ───────────────────────────── */
  function onCompile(sh) {
    var u = this.userData.u;
    sh.uniforms.uFlash = u.uFlash; sh.uniforms.uTint = u.uTint; sh.uniforms.uGlow = u.uGlow;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aMat;\nvarying vec2 vMat;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMat = aMat;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vMat;\nuniform float uFlash;\nuniform vec4 uTint;\nuniform float uGlow;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), uFlash * 0.5);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= vMat.x * 0.5;\nroughnessFactor = mix(roughnessFactor, 0.34, vMat.x);')
      .replace('#include <emissivemap_fragment>', [
        '#include <emissivemap_fragment>',
        '{',
        '  vec3 cVd = normalize(vViewPosition);',
        '  float cNv = clamp(dot(normal, cVd), 0.0, 1.0);',
        '  vec3 cUp = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);',
        '  float cSk = smoothstep(-0.35, 0.75, dot(reflect(-cVd, normal), cUp));',
        '  float cHem = 0.5 + 0.5 * dot(normal, cUp);',
        '  vec3 cBase = vColor.rgb;',
        '  totalEmissiveRadiance += cBase * vMat.x * (0.06 + 0.5 * cSk * cSk)',
        '    + cBase * pow(1.0 - cNv, 3.0) * (0.10 + 0.22 * cHem)',
        '    + mix(cBase, uTint.rgb, uTint.a) * vMat.y * uGlow + vec3(uFlash * 0.32);',
        '}'
      ].join('\n'));
  }
  function makeMat(uFlash, side) {
    var m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 1.0, side: side });
    m.userData.u = { uFlash: uFlash, uTint: { value: new THREE.Vector4(1, 1, 1, 0) }, uGlow: { value: 1 } };
    m.onBeforeCompile = onCompile;
    return m;
  }
  var glowTex = null;
  function getGlowTex() {
    if (glowTex) return glowTex;
    var c = document.createElement('canvas'); c.width = c.height = 64;
    var x = c.getContext('2d'), gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.6, 'rgba(255,255,255,0.12)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    glowTex = new THREE.CanvasTexture(c); glowTex.encoding = THREE.sRGBEncoding; return glowTex;
  }

  /* ───────────────────────────── shared part builders ───────────────────────────── */
  function teamHex(team) { return new THREE.Color((G.TEAM_COLORS && G.TEAM_COLORS[team]) || '#ffffff').getHex(); }
  // two meridian trims along the lune-shaped face opening of a hood sphere
  function hoodTrim(b, R, y, z, psi, col, tube) {
    for (var s = -1; s <= 1; s += 2) put(b, tor(R * 1.035, (tube || 0.5) * 0.7, 4, 12, PI), col, { p: [0, y, z], r: [0, s * psi - HP, -HP], s: [1.08, 1, 1] });
  }
  function hood(b, R, y, z, open, col, col2, inner, sy, sz) {
    put(b, sph(R, 14, 9, HP + open, TAU - open * 2), col, { p: [0, y, z], s: [1, sy || 1.08, sz || 1.08], c2: col2 });
    put(b, sph(R - 1.1, 10, 7), inner, { p: [0, y, z - 1.0], s: [1.0, sy || 1.08, 0.9] });
  }
  function face(b, skin, skinD) {
    put(b, cyl(2.2, 2.6, 3.4, 7), skinD, { p: [0, 1, 0] });
    put(b, sph(4.6, 12, 9), skin, { p: [0, 6.6, 0.9], s: [0.88, 1.08, 0.94], c2: skinD });
    put(b, taper(1.0, 1.9, 1.3, 0.5, 0.4), skin, { p: [0, 6.0, 5.1] });
  }
  function boot(D, S, col, colD, sole) {
    var f = D.by['foot' + S];
    put(f, box(4.5, 3.4, 7.2), col, { p: [0, -2.1, 1.0] });
    put(f, sph(2.3, 8, 5), col, { p: [0, -2.5, 5.0], s: [1, 0.72, 1.35] });
    put(f, box(4.8, 0.9, 9.6), sole, { p: [0, -3.75, 2.2] });
    put(f, cyl(2.9, 2.7, 2.2, 8), colD, { p: [0, 0.4, 0] });
  }

  /* ═════════════════════════════ VANGUARD ═════════════════════════════ */
  function buildVanguard(team) {
    var TC = teamHex(team);
    var ST = 0x97a2b3, SD = 0x596272, SL = 0xc9d2de, GD = 0xe9b44c, GDD = 0xa87a2a, CR = 0xb5281e, CRD = 0x6e130e, LE = 0x4a3426,
      HN = 0xeadfc4, HND = 0x8f7c58, FUR = 0x5a4532, FURD = 0x2c2017, GLW = 0xffc94d, BLK = 0x0b0b0e, MAIL = 0x3d434e;
    var D = newDef({ ul: 21, ll: 19.5, fh: 5, spine: 9, chest: 19, neck: 1.5, shW: 14.5, legX: 6.5, ua: 15, fa: 14 });
    var B = skeleton(D), d = D.dims, i, sx, S, b, k;
    D.sty = { stride: 0.72, knee: 1.15, lean: 0.2, bounce: 1.7, arm: 0.5, back: 11, run: 1, head: 1.08 };
    // hips
    b = B.hips;
    put(b, cyl(10.6, 9, 8, 10), SD, { s: [1, 1, 0.76], m: 0.8 });
    put(b, cyl(11.4, 11.4, 3.2, 12), LE, { p: [0, 5, 0], s: [1, 1, 0.78] });
    put(b, box(5.6, 4.8, 1.4), GD, { p: [0, 5, 8.7], m: 1 });
    put(b, sph(1.6, 6, 4), TC, { p: [0, 5, 9.6], g: 0.8 });
    put(b, taper(14, 10, 2, 1.15, 1), SD, { p: [0, -3.5, -7.4], r: [0.12, 0, 0], m: 0.8 });
    put(b, box(14.5, 1.4, 2.3), GD, { p: [0, -8.2, -8.0], m: 1 });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, taper(2.6, 5.5, 10, 1, 1.1), SD, { p: [sx * 10.9, 1.4, 0], r: [0, 0, sx * 0.1], m: 0.9 });
      put(b, taper(2.4, 12, 8.6, 1, 1.25), ST, { p: [sx * 11.4, -4, 0], r: [0, 0, sx * 0.22], m: 1 });
      put(b, box(2.9, 1.5, 9.0), GD, { p: [sx * 12.6, -9.6, 0], r: [0, 0, sx * 0.22], m: 1 });
      put(b, cyl(1.1, 1.1, 0.8, 6), GD, { p: [sx * 12.2, -2.5, 0], r: [0, 0, HP], m: 1 });
    }
    // spine (articulated lames)
    b = B.spine;
    put(b, cyl(9.7, 10.3, 5, 10), SD, { p: [0, 2.2, 0], s: [1, 1, 0.78], m: 0.9 });
    put(b, cyl(10.6, 9.9, 4.8, 10), ST, { p: [0, 6.6, 0], s: [1, 1, 0.8], m: 1 });
    put(b, ring(10.5, 0.5, 12, 4), GD, { p: [0, 4.4, 0], s: [1, 1, 0.8], m: 1 });
    // chest
    b = B.chest;
    put(b, sph(1, 14, 9), ST, { p: [0, 9.3, 0.4], s: [14.6, 11.4, 10.6], m: 1, c2: SD });
    put(b, cyl(13.0, 12.5, 2.2, 14), GD, { p: [0, 3.4, 0.4], s: [1, 1, 0.76], m: 1 });
    put(b, ext([0, -5.5, 4.2, 0, 0, 5.5, -4.2, 0], 1.0, 0.4), GD, { p: [0, 10.5, 10.9], m: 1 });
    put(b, octa(2.0), TC, { p: [0, 10.5, 11.6], s: [1, 1.3, 0.6], g: 0.7 });
    put(b, taper(1.6, 9, 1.4, 0.6, 1), SL, { p: [0, 5.2, 9.9], r: [0.32, 0, 0], m: 1 });
    put(b, cyl(6.6, 8.8, 4.2, 10), SD, { p: [0, 18.6, 0], m: 0.9 });
    put(b, ring(6.9, 0.8, 12), GD, { p: [0, 20.4, 0], m: 1 });
    for (i = 0; i < 7; i++) {   // fur mantle across the shoulders (back-heavy)
      k = (i - 3) / 3;
      put(b, sph(4.6, 6, 4), FUR, { p: [k * 11.5, 17.4 - abs(k) * 1.8, -7.2 + abs(k) * 3.4], s: [1.05, 0.82, 1], c2: FURD, flat: true });
      if (i % 2) put(b, sph(3.4, 5, 4), FUR, { p: [k * 10.5, 15.2 - abs(k), -8.6 + abs(k) * 2.5], c2: FURD, flat: true });
    }
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, sph(3.6, 6, 4), FUR, { p: [sx * 8.5, 17.6, 5.2], s: [1.2, 0.7, 1], c2: FURD, flat: true });
      put(b, cyl(2.3, 2.3, 1.1, 8), GD, { p: [sx * 7.4, 15.4, 8.4], r: [HP - 0.35, 0, 0], m: 1 });
    }
    put(b, box(13.5, 1.1, 0.9), GD, { p: [0, 15.3, 9.3], m: 1 });
    // layered pauldrons (their own bones: follow the arm partially)
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      b = bone(D, 'pad' + S, 'chest', sx * d.shW, d.chest - 1.5, 0);
      put(b, dome(8.6, 10, 4), ST, { p: [sx * 1.5, 1.4, 0], r: [0, 0, -sx * 0.32], s: [1.1, 0.86, 1.18], m: 1, c2: SD });
      put(b, dome(8.95, 10, 4), GD, { p: [sx * 1.5 - sx * 0.31 * 0.9, 1.4 - 0.95 * 0.9, 0], r: [0, 0, -sx * 0.32], s: [1.1, 0.86, 1.18], m: 1 });
      put(b, dome(7.6, 10, 4), SD, { p: [sx * 5.4, -1.6, 0], r: [0, 0, -sx * 0.78], s: [1.05, 0.8, 1.12], m: 1 });
      put(b, dome(7.9, 10, 4), GD, { p: [sx * 5.4 - sx * 0.7 * 0.85, -1.6 - 0.71 * 0.85, 0], r: [0, 0, -sx * 0.78], s: [1.05, 0.8, 1.12], m: 1 });
      put(b, dome(6.5, 10, 4), ST, { p: [sx * 7.4, -5.2, 0], r: [0, 0, -sx * 1.1], s: [1, 0.8, 1.06], m: 1 });
      put(b, dome(6.78, 10, 4), GD, { p: [sx * 7.4 - sx * 0.89 * 0.8, -5.2 - 0.45 * 0.8, 0], r: [0, 0, -sx * 1.1], s: [1, 0.8, 1.06], m: 1 });
      put(b, cyl(9.0, 9.0, 0.5, 10), MAIL, { p: [sx * 1.5 - sx * 0.31 * 0.7, 1.4 - 0.95 * 0.7, 0], r: [0, 0, -sx * 0.32], s: [1.08, 1, 1.16] });
      put(b, cyl(7.9, 7.9, 0.5, 10), MAIL, { p: [sx * 5.4 - sx * 0.7 * 0.7, -1.6 - 0.71 * 0.7, 0], r: [0, 0, -sx * 0.78], s: [1.03, 1, 1.1] });
      put(b, cyl(6.8, 6.8, 0.5, 10), MAIL, { p: [sx * 7.4 - sx * 0.89 * 0.65, -5.2 - 0.45 * 0.65, 0], r: [0, 0, -sx * 1.1], s: [0.98, 1, 1.04] });
      put(b, cone(2.1, 8.5, 6), HN, { p: [sx * 4.6, 10.2, 0], r: [0, 0, -sx * 0.42], c2: HND });
      put(b, cyl(2.5, 2.9, 1.6, 6), GD, { p: [sx * 2.9, 6.5, 0], r: [0, 0, -sx * 0.42], m: 1 });
      put(b, cyl(2.7, 2.7, 1.0, 8), TC, { p: [sx * 9.6, 0.6, 0], r: [0, 0, HP - sx * 0.78], g: 0.45 });
      put(b, ring(2.9, 0.5, 8, 4), GD, { p: [sx * 9.6, 0.6, 0], r: [0, 0, HP - sx * 0.78], m: 1 });
    }
    // helm
    b = B.head;
    put(b, cyl(4.2, 4.8, 3.2, 8), MAIL, { p: [0, 0.2, 0] });
    put(b, cyl(6.7, 7.1, 10.6, 12), ST, { p: [0, 7, 0], m: 1, c2: SD });
    put(b, dome(6.7, 12, 4), ST, { p: [0, 12.3, 0], s: [1, 0.72, 1], m: 1 });
    put(b, cyl(7.3, 6.4, 3.2, 12), SD, { p: [0, 2.6, 0], m: 0.9 });
    put(b, ring(7.0, 0.75, 14), GD, { p: [0, 10.6, 0], m: 1 });
    put(b, tor(6.5, 0.85, 4, 10, PI), GD, { p: [0, 12.2, 0], r: [0, HP, 0], s: [1.04, 0.8, 1], m: 1 });
    put(b, box(9.4, 2.4, 1.6), BLK, { p: [0, 8.2, 6.3] });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, box(2.9, 1.15, 0.5), GLW, { p: [sx * 2.2, 8.25, 7.0], r: [0, sx * 0.3, -sx * 0.16], g: 1.6 });
      for (i = 0; i < 3; i++) { k = 2.0 + i * 1.25; put(b, box(0.5, 2.8, 0.5), BLK, { p: [sx * k, 4.6, sqrt(48.5 - k * k) + 0.05], r: [0, sx * k * 0.15, 0] }); }
      put(b, horn([[sx * 6, 10.2, 0], [sx * 10.2, 11.2, 0.6], [sx * 13.2, 15, 1.8], [sx * 12.6, 21.5, 3.6]], 2.7, 0.25, 9, 7), HN, { c2: HND });
      put(b, sph(3.1, 7, 5), GD, { p: [sx * 6.3, 10.2, 0], m: 1 });
      put(b, cyl(0.7, 0.7, 0.6, 6), GD, { p: [sx * 5.6, 6.6, 4.1], r: [HP, 0, -sx * 0.9], m: 1 });
    }
    put(b, taper(1.3, 9, 1.5, 0.7, 1), GD, { p: [0, 6.3, 6.9], m: 1 });
    put(b, horn([[0, 14.6, -1], [0, 15, -5.5], [0, 10.5, -10], [0, 3.5, -11.5]], 2.5, 0.7, 7, 6), CR, { c2: CRD, flat: true });
    put(b, taper(9, 4.6, 2, 1.25, 1), SD, { p: [0, 1.6, -6.6], r: [-0.3, 0, 0], m: 0.9 });
    // arms
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      b = B['arm' + S];
      put(b, cyl(4.3, 3.9, d.ua, 8), MAIL, { p: [0, -d.ua / 2, 0] });
      put(b, cyl(5.0, 4.5, 7.5, 8), ST, { p: [0, -8.6, 0], m: 1, c2: SD });
      put(b, ring(4.85, 0.5, 10, 4), GD, { p: [0, -5.2, 0], m: 1 });
      b = B['fore' + S];
      put(b, sph(4.5, 8, 6), ST, { m: 1 });
      put(b, cyl(1.9, 1.9, 1.2, 6), GD, { p: [sx * 4.2, 0, 0], r: [0, 0, HP], m: 1 });
      put(b, cone(1.7, 4.4, 5), SL, { p: [0, 0.4, -5.2], r: [-HP - 0.3, 0, 0], m: 1 });
      put(b, cyl(4.7, 3.9, d.fa - 1.5, 8), ST, { p: [0, -d.fa / 2 - 0.5, 0], m: 1, c2: SD });
      put(b, cyl(5.4, 4.7, 3.2, 8), SD, { p: [0, -3, 0], m: 1 });
      put(b, ring(4.25, 0.55, 10, 4), GD, { p: [0, -d.fa + 2.6, 0], m: 1 });
      put(b, taper(1.3, 7.5, 3.2, 1, 0.5), GD, { p: [sx * 4.5, -7, 0], m: 1 });
      b = B['hand' + S];
      put(b, cyl(4.5, 4.0, 2.4, 8), SD, { p: [0, -0.3, 0], m: 1 });
      put(b, box(5.2, 5.4, 5.6), SD, { p: [0, -3.6, 0.2], m: 0.9 });
      put(b, box(5.7, 2.2, 6.1), ST, { p: [0, -4.4, 0.2], m: 1 });
      put(b, box(1.8, 3.2, 2.2), SD, { p: [-sx * 2.4, -2.6, 3.2], m: 0.9 });
      b = B['leg' + S];
      put(b, cyl(6.1, 5.0, d.ul, 8), MAIL, { p: [0, -d.ul / 2, 0] });
      put(b, cyl(6.8, 5.6, d.ul - 6, 8), ST, { p: [0, -d.ul / 2 - 1.5, 0.7], m: 1, c2: SD });
      put(b, ring(6.3, 0.55, 10, 4), GD, { p: [0, -6.2, 0.7], m: 1 });
      b = B['shin' + S];
      put(b, sph(5.5, 8, 6), ST, { p: [0, 0, 0.6], m: 1 });
      put(b, taper(1.5, 6, 3.6, 0.6, 0.5), GD, { p: [0, 0.8, 5.4], m: 1 });
      put(b, cyl(5.7, 4.3, d.ll - 2, 8), ST, { p: [0, -d.ll / 2 - 0.5, 0], m: 1, c2: SD });
      put(b, ring(5.55, 0.6, 10, 4), GD, { p: [0, -4, 0], m: 1 });
      put(b, box(1.3, d.ll - 7, 1.3), GD, { p: [0, -d.ll / 2 - 1, 4.75], r: [0.075, 0, 0], m: 1 });
      b = B['foot' + S];
      put(b, cyl(4.6, 5.0, 2.4, 8), SD, { p: [0, 0.2, 0], m: 0.9 });
      put(b, box(7.2, 4.6, 8), SD, { p: [0, -2.3, -0.4], m: 0.9 });
      put(b, taper(6.8, 3.4, 7, 0.9, 1), ST, { p: [0, -3.0, 6.2], m: 1 });
      put(b, sph(3.4, 8, 5), ST, { p: [0, -3.3, 9.4], s: [1, 0.6, 1.1], m: 1 });
      put(b, box(7.5, 1.1, 15.6), BLK, { p: [0, -4.6, 2.8] });
      put(b, box(7.3, 0.8, 1.4), GD, { p: [0, -1.4, 6.4], m: 1 });
    }
    // cape (4 swinging segments)
    var cw = [25, 28.5, 31.5, 34, 35.5], cc = [CR, 0xa5241b, 0x931e17, 0x7f1912, CRD];
    var cp = chain(D, 'cape', 'chest', 0, 17.2, -11.0, [17, 17, 17, 16], 'back', { rest: 0.10, stream: 0.8 });
    for (i = 0; i < 4; i++) put(cp[i], panel(cw[i], cw[i + 1], 17.4, 8, 2, 5.5 + i * 0.6, i === 3 ? 6.5 : 0), cc[i], { c2: cc[i + 1] });
    put(cp[0], box(21, 1.6, 0.9), GD, { p: [0, -1.2, -0.3], m: 1 });
    put(cp[1], ext([0, -7.5, 6, 0, 0, 7.5, -6, 0], 0.5, 0), GD, { p: [0, -7.5, -0.45], m: 1 });
    put(cp[1], ext([0, -5.6, 4.4, 0, 0, 5.6, -4.4, 0], 0.5, 0), TC, { p: [0, -7.5, -0.75], g: 0.4 });
    // tabard
    var tb = chain(D, 'tab', 'hips', 0, 3.8, 8.7, [12, 12.5], 'front', { amp: 0.7 });
    put(tb[0], panel(10.5, 11, 12.4, 2, 1, -0.8), CR, { c2: 0x9a2019 });
    put(tb[0], ext([0, -3.4, 2.6, 0, 0, 3.4, -2.6, 0], 0.4, 0), GD, { p: [0, -6.5, 0.35], m: 1 });
    put(tb[1], panel(11, 9.5, 12.5, 4, 1, -0.8, 3.2), 0x9a2019, { c2: CRD });
    put(tb[1], box(10.2, 1.3, 0.5), GD, { p: [0, -9.6, 0.25], m: 1 });
    // greatsword
    b = bone(D, 'weapon', 'handR', 0, -3.4, 0.4); b.rot = [HP, 0, 0];
    put(b, cyl(1.3, 1.3, 17, 6), LE, { p: [0, -6, 0] });
    for (i = 0; i < 5; i++) put(b, ring(1.45, 0.38, 6, 4), 0x2a1c14, { p: [0, -12.5 + i * 3.1, 0] });
    put(b, sph(2.4, 7, 5), GD, { p: [0, -15.6, 0], m: 1 });
    put(b, cone(1.3, 3, 5), GD, { p: [0, -18.6, 0], r: [PI, 0, 0], m: 1 });
    put(b, box(20, 2.5, 3.1), GD, { p: [0, 3.7, 0], m: 1 });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, cone(1.9, 4.6, 5), GD, { p: [sx * 11.8, 4.4, 0], r: [0, 0, -sx * 1.15], m: 1 });
      put(b, sph(1.4, 6, 4), 0xff5a3a, { p: [0, 3.7, sx * 1.9], g: 1.0 });
    }
    put(b, sph(2.6, 8, 5), ST, { p: [0, 3.7, 0], s: [1, 1, 0.75], m: 1 });
    put(b, ext([-4.2, 0, 4.2, 0, 4.9, 6, 3.7, 10.5, 3.5, 52, 0, 64, -3.5, 52, -3.7, 10.5, -4.9, 6], 1.1, 0.55), SL, { p: [0, 4.9, 0], m: 1 });
    put(b, box(1.7, 40, 2.4), SD, { p: [0, 31, 0], m: 0.9 });
    for (i = 0; i < 3; i++) put(b, box(1.15, 1.15, 2.7), GLW, { p: [0, 19 + i * 9, 0], r: [0, 0, PI / 4], g: 1.1 });
    bone(D, 'grip2', 'weapon', 0, -9.5, 0);
    D.ik = { side: 'L', target: 'grip2' };
    D.drops.push({ bone: 'weapon', hand: 'handR', x: -30, z: 4, yaw: 0.45, y: 1.6 });
    D.sprites.push({ bone: 'head', p: [0, 8.3, 7.4], s: 11, col: GLW, op: 0.45 });
    return finalize(D);
  }

  /* ═════════════════════════════ ARCANIST ═════════════════════════════ */
  function buildArcanist(team) {
    var TC = teamHex(team);
    var RB = 0x3350b8, RD = 0x1c2670, VI = 0x7446cf, VID = 0x45278c, SI = 0xd5dcee, SK = 0xe8b890, SKD = 0xc48a66, LE = 0x5a3d2a, LED = 0x38241a,
      CY = 0x9be7ff, GD = 0xe9b44c, WD = 0x4a2f22, INK = 0x10122c, TAN = 0xcdb48a;
    var D = newDef({ ul: 19, ll: 17, fh: 4, spine: 8, chest: 15, neck: 2, shW: 8.2, legX: 3.6, ua: 13, fa: 12 });
    var B = skeleton(D), d = D.dims, i, sx, S, b, k, a;
    D.sty = { stride: 0.5, knee: 0.9, lean: 0.16, bounce: 0.9, arm: 0.3, back: 8, run: 1, robe: 1, head: 1.12 };
    b = B.hips;
    put(b, cyl(7.3, 7.7, 6.5, 10), RD, { s: [1, 1, 0.82] });
    put(b, cyl(8.0, 8.0, 2.5, 12), LE, { p: [0, 3.5, 0], s: [1, 1, 0.82] });
    put(b, box(3.2, 3.3, 1.1), SI, { p: [0, 3.5, 6.6], m: 1 });
    put(b, octa(1.2), CY, { p: [0, 3.5, 7.3], s: [1, 1, 0.5], g: 1 });
    put(b, box(3.6, 4.2, 2.8), LE, { p: [5.9, 1.2, 4.4], r: [0, 0.65, 0], c2: LED });
    put(b, box(3.8, 1.2, 3.0), LED, { p: [5.9, 3.0, 4.4], r: [0, 0.65, 0] });
    put(b, box(3.2, 3.6, 2.6), LE, { p: [-7.2, 1.0, 2.2], r: [0, -1.1, 0], c2: LED });
    put(b, cyl(1.05, 1.3, 3.4, 6), 0xc07bff, { p: [-4.4, 0.6, 6.2], g: 0.9 });
    put(b, cyl(0.7, 0.7, 1.2, 5), TAN, { p: [-4.4, 2.8, 6.2] });
    put(b, cyl(1.7, 1.7, 10, 7), TAN, { p: [0, 2.0, -7.4], r: [0, 0, HP + 0.15] });
    for (sx = -1; sx <= 1; sx += 2) put(b, cyl(2.0, 2.0, 1.4, 7), SI, { p: [sx * 5.2, 2.0 + sx * 0.78, -7.4], r: [0, 0, HP + 0.15], m: 1 });
    // skirt: 3 swaying rings + inner violet front stripe + rune hem
    var sk = chain(D, 'sk', 'hips', 0, 1.2, 0, [13, 13, 12.5], 'skirt');
    var sr = [7.7, 11.0, 14.2, 17.2], sc = [RB, 0x2c45a6, 0x263b94, RD];
    for (i = 0; i < 3; i++) {
      put(sk[i], cylO(sr[i], sr[i + 1], 13.2, 14), sc[i], { c2: sc[i + 1], s: [1, 1, 0.9] });
      put(sk[i], cylO(sr[i] + 0.2, sr[i + 1] + 0.2, 13.2, 3, -0.3, 0.6), VI, { c2: VID, s: [1, 1, 0.9] });
      for (sx = -1; sx <= 1; sx += 2) put(sk[i], cylO(sr[i] + 0.3, sr[i + 1] + 0.3, 13.2, 1, sx * 0.34 - 0.04, 0.08), SI, { s: [1, 1, 0.9], m: 0.6 });
    }
    put(sk[2], cylO(17.0, 17.5, 2.0, 14), SI, { p: [0, -11.3, 0], s: [1, 1, 0.9], m: 0.7 });
    put(sk[2], cylO(16.3, 16.75, 1.6, 14), VI, { p: [0, -8.6, 0], s: [1.006, 1, 0.906] });
    for (i = 0; i < 9; i++) { a = (i + 0.5) / 9 * TAU; put(sk[2], box(1.5, 1.5, 0.5), CY, { p: [sin(a) * 16.4, -5.6, cos(a) * 16.4 * 0.9], r: [0, a, PI / 4], g: 0.9 }); }
    // over-robe tails at the back (layered) with a sigil
    var tl = chain(D, 'tail', 'hips', 0, 3.2, 0, [15, 13.5], 'skirt', { amp: 1.3 });
    put(tl[0], cylO(8.7, 13.0, 15.2, 10, PI * 0.56, PI * 0.88), VI, { c2: VID, s: [1, 1, 0.92] });
    put(tl[1], cylO(13.0, 16.4, 13.5, 10, PI * 0.58, PI * 0.84), VID, { c2: 0x351d70, s: [1, 1, 0.92] });
    put(tl[1], cylO(16.2, 16.7, 1.6, 10, PI * 0.58, PI * 0.84), SI, { p: [0, -11.9, 0], s: [1, 1, 0.92], m: 0.7 });
    put(tl[0], tor(3.6, 0.5, 4, 12), SI, { p: [0, -8.5, -10.6], r: [0.3, 0, 0], m: 0.7 });
    put(tl[0], octa(2.0), TC, { p: [0, -8.5, -10.8], r: [0.3, 0, 0], s: [1, 1.35, 0.35], g: 0.6 });
    // team sash
    var sa = chain(D, 'sash', 'hips', 2.8, 2.6, 7.3, [11, 10.5], 'front', { amp: 1.0 });
    put(sa[0], panel(4.4, 4.8, 11.4, 2, 1, -0.4), TC, { g: 0.22 });
    put(sa[1], panel(4.8, 4.2, 10.5, 2, 1, -0.4, 1.8), TC, { g: 0.22 });
    put(sa[1], box(4.8, 1.0, 0.4), GD, { p: [0, -8.6, 0.2], m: 1 });
    b = B.spine; put(b, cyl(6.7, 7.2, 9.4, 10), RB, { p: [0, 4, 0], s: [1, 1, 0.82], c2: RD });
    b = B.chest;
    put(b, cyl(8.3, 6.8, 13.4, 10), RB, { p: [0, 6.6, 0], s: [1, 1, 0.8], c2: 0x2a419f });
    for (sx = -1; sx <= 1; sx += 2) put(b, box(1.1, 12, 0.7), SI, { p: [sx * 2.5, 5.4, 6.0], r: [0.1, 0, sx * 0.36], m: 0.7 });
    put(b, cyl(4.6, 12.0, 6.6, 14), VI, { p: [0, 12.6, 0], s: [1, 1, 0.86], c2: VID });
    put(b, ring(12.0, 0.6, 16, 4), SI, { p: [0, 9.5, 0], s: [1, 1, 0.86], m: 0.8 });
    put(b, cyl(4.3, 8.6, 3.4, 14), RD, { p: [0, 14.8, 0], s: [1, 1, 0.86] });
    put(b, ring(8.6, 0.4, 16, 4), SI, { p: [0, 13.2, 0], s: [1, 1, 0.86], m: 0.8 });
    put(b, cyl(2.3, 2.3, 0.9, 8), SI, { p: [0, 11.8, 8.9], r: [HP - 0.5, 0, 0], m: 1 });
    put(b, octa(1.6), CY, { p: [0, 11.8, 9.5], s: [1, 1, 0.5], g: 1.1 });
    for (i = 0; i < 12; i++) { a = (i + 0.5) / 12 * TAU; put(b, cone(1.9, 3.8, 4), VI, { r: [PI, 0, 0], s: [1, 1, 0.3], par: mat4([sin(a) * 11.6, 7.6, cos(a) * 11.6 * 0.86], [0, a, 0]), c2: VID }); }
    put(b, box(6.5, 2.4, 0.6), TC, { p: [0, 11.6, -9.3], r: [-0.5, 0, 0], g: 0.4 });
    // high collar (double sided)
    b = bone(D, 'collar', 'chest', 0, 14.5, 0, 1); b.shadow = false;
    put(b, new THREE.CylinderGeometry(7.4, 5.0, 8.5, 10, 1, true, PI * 0.36, PI * 1.28), VI, { p: [0, 4.2, -0.4], c2: VID });
    put(b, new THREE.CylinderGeometry(7.6, 7.5, 1.0, 10, 1, true, PI * 0.36, PI * 1.28), SI, { p: [0, 8.4, -0.4], m: 0.8 });
    // head + pointed hood
    b = B.head;
    face(b, SK, SKD);
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, sph(0.7, 6, 4), CY, { p: [sx * 1.62, 7.2, 4.85], s: [1.25, 0.8, 0.6], g: 1.4 });
      put(b, box(1.8, 0.38, 0.4), 0xc9cfe6, { p: [sx * 1.65, 8.3, 4.75], r: [0, sx * 0.25, -sx * 0.22] });
    }
    put(b, sph(4.4, 8, 5), 0xdfe3f5, { p: [0, 10.5, 1.2], s: [0.95, 0.4, 0.92] });
    put(b, box(1.5, 0.3, 0.4), 0xb4705c, { p: [0, 4.4, 4.9] });
    hood(b, 6.5, 7.3, -0.3, 0.78, RB, RD, INK);
    hoodTrim(b, 6.6, 7.3, -0.3, 0.78, SI, 0.5);
    put(b, horn([[0, 12.2, -1.5], [0, 16, -4.6], [0, 16.2, -9], [0, 12.8, -12.5]], 3.9, 0.45, 8, 8), RB, { c2: 0x2a419f });
    put(b, sph(1.3, 6, 4), TC, { p: [0, 12.2, -13], g: 0.5 });
    put(b, box(1.9, 1.9, 0.6), SI, { p: [0, 13.4, 3.7], r: [-0.55, 0, PI / 4], m: 1 });
    put(b, box(1.0, 1.0, 0.8), CY, { p: [0, 13.4, 3.8], r: [-0.55, 0, PI / 4], g: 1.2 });
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      b = B['arm' + S];
      put(b, sph(3.5, 8, 6), VI, { p: [0, -0.4, 0], c2: VID });
      put(b, cyl(3.0, 2.8, d.ua, 8), RB, { p: [0, -d.ua / 2, 0], c2: RD });
      b = B['fore' + S];
      put(b, cyl(2.9, 4.7, d.fa, 10), RB, { p: [0, -d.fa / 2, 0], c2: VID });
      put(b, cyl(4.8, 4.9, 1.3, 10), SI, { p: [0, -d.fa + 0.4, 0], m: 0.8 });
      put(b, cyl(4.2, 4.2, 0.3, 10), RD, { p: [0, -d.fa - 0.32, 0] });
      put(b, ring(3.7, 0.4, 10, 4), SI, { p: [0, -4.6, 0], m: 0.8 });
      put(b, cyl(1.9, 1.9, 3, 6), SK, { p: [0, -d.fa - 0.4, 0] });
      b = B['hand' + S]; b.mat = 2; b.shadow = false;
      put(b, sph(2.5, 8, 6), 0xa9dcff, { p: [0, -2.6, 0], s: [0.85, 1.2, 0.72], g: 0.45 });
      put(b, box(1.2, 2.4, 1.4), 0xa9dcff, { p: [-sx * 1.6, -2.0, 1.6], g: 0.45 });
      b = B['leg' + S]; put(b, cyl(3.3, 2.9, d.ul, 6), 0x1b1d3a, { p: [0, -d.ul / 2, 0] });
      b = B['shin' + S];
      put(b, cyl(2.9, 2.4, d.ll, 6), 0x1b1d3a, { p: [0, -d.ll / 2, 0] });
      put(b, cyl(3.3, 2.8, 9, 7), LE, { p: [0, -d.ll + 4.5, 0], c2: LED });
      put(b, ring(3.3, 0.4, 8, 4), SI, { p: [0, -d.ll + 8.6, 0], m: 0.8 });
      b = B['foot' + S];
      put(b, box(4.3, 3.2, 6.4), LE, { p: [0, -2.1, 0.6], c2: LED });
      put(b, cone(2.1, 6.2, 6), LE, { p: [0, -2.7, 6.2], r: [HP - 0.25, 0, 0], s: [1, 1, 0.75] });
      put(b, box(4.5, 0.8, 8), LED, { p: [0, -3.7, 1.4] });
    }
    // staff + floating crystal
    b = bone(D, 'weapon', 'handR', 0, -2.7, 0.4); b.rot = [HP, 0, 0];
    put(b, cyl(0.95, 1.15, 76, 6), WD, { p: [0, 9, 0], c2: 0x2e1c14 });
    put(b, cyl(1.4, 1.4, 7.5, 6), LE, { p: [0, 0, 0] });
    for (i = 0; i < 4; i++) put(b, ring(1.3, 0.45, 6, 4), SI, { p: [0, -22 + i * 20.5, 0], m: 1 });
    put(b, cone(1.5, 4.5, 6), SI, { p: [0, -31, 0], r: [PI, 0, 0], m: 1 });
    put(b, sph(2.1, 7, 5), GD, { p: [0, 47, 0], m: 1 });
    put(b, tor(6.0, 1.05, 5, 14, PI * 1.3), GD, { p: [0, 54.5, 0], r: [0, 0, -HP - PI * 0.65], m: 1, c2: 0xb8862e });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, cone(1.05, 4.2, 5), SI, { p: [sx * 5.3, 59.8, 0], r: [0, 0, sx * 0.55], m: 1 });
      put(b, ext([0, 0, 4.2, 2.6, 2.2, -1.6], 0.6, 0.15), SI, { p: [sx * 1.2, 45.5, 0], r: [0, sx > 0 ? 0 : PI, 0], m: 1 });
    }
    b = bone(D, 'crystal', 'weapon', 0, 55.5, 0, 2); b.shadow = false;
    put(b, octa(3.5), CY, { s: [0.78, 1.55, 0.78], g: 1.15 });
    put(b, octa(1.0), 0xe8fbff, { p: [5.4, 1.2, 0], s: [0.8, 1.5, 0.8], g: 1.3 });
    put(b, octa(0.8), 0xe8fbff, { p: [-4.6, -2.2, 2.4], s: [0.8, 1.5, 0.8], g: 1.3 });
    put(b, octa(0.7), 0xe8fbff, { p: [-1.5, 3.4, -5.0], s: [0.8, 1.5, 0.8], g: 1.3 });
    D.drops.push({ bone: 'weapon', hand: 'handR', x: -22, z: -6, yaw: -0.5, y: 1.4 });
    D.sprites.push({ bone: 'crystal', p: [0, 0, 0], s: 24, col: 0x7fd4ff, op: 0.5, fx: 1 });
    D.fxBase = 0x9be7ff;
    return finalize(D);
  }

  /* ═════════════════════════════ SHADE ═════════════════════════════ */
  function buildShade(team) {
    var TC = teamHex(team);
    var CH = 0x3a3d4a, DK = 0x22232c, LE = 0x4d4454, LED = 0x2d2832, PU = 0x7350e0, PUD = 0x432c96, STR = 0x7a6248, BK = 0xcdc38c, STL = 0xd3dbe5,
      GR = 0xa6ff4d, VOID = 0x08080b;
    var D = newDef({ ul: 18.5, ll: 16.5, fh: 3.5, spine: 8, chest: 14, neck: 1.5, shW: 8.8, legX: 3.8, ua: 13, fa: 12 });
    var B = skeleton(D), d = D.dims, i, sx, S, b, k;
    D.sty = { stride: 0.92, knee: 1.35, lean: 0.42, bounce: 1.0, arm: 0.2, back: 7, run: 1, head: 1.1 };
    b = B.hips;
    put(b, cyl(7.1, 6.6, 6.6, 8), DK, { s: [1, 1, 0.8] });
    put(b, cyl(7.6, 7.6, 2.3, 10), STR, { p: [0, 3.1, 0], s: [1, 1, 0.82] });
    put(b, box(2.8, 2.9, 1.0), BK, { p: [0, 3.1, 6.3], m: 1 });
    put(b, cyl(8.0, 8.0, 1.7, 10), LE, { p: [0, 1.0, 0], r: [0, 0, 0.2], s: [1, 1, 0.82] });
    put(b, box(3.2, 3.6, 2.5), STR, { p: [5.9, 0.4, 3.6], r: [0, 0.7, 0], c2: 0x4d3c2a });
    put(b, box(3.0, 3.2, 2.4), STR, { p: [-6.6, -0.4, 1.0], r: [0, -1.3, 0], c2: 0x4d3c2a });
    for (sx = -1; sx <= 1; sx += 2) {   // crossed back sheaths
      put(b, box(1.7, 10, 1.2), LED, { p: [sx * 2.2, 0.8, -6.5], r: [0, 0, sx * 0.62] });
      put(b, box(1.0, 3.4, 1.0), STR, { p: [sx * 5.9, 5.9, -6.5], r: [0, 0, sx * 0.62] });
      put(b, box(2.6, 0.7, 1.4), BK, { p: [sx * 4.8, 4.4, -6.5], r: [0, 0, sx * 0.62], m: 1 });
    }
    // team half-cloak at the back hip
    var sa = chain(D, 'sash', 'hips', -3.0, 2.4, -6.4, [11, 10], 'back', { rest: 0.12, amp: 1.2 });
    put(sa[0], panel(7, 8.5, 11.4, 3, 1, 1.5), TC, { g: 0.2 });
    put(sa[1], panel(8.5, 7, 10, 4, 1, 1.5, 3.5), TC, { g: 0.2 });
    b = B.spine;
    put(b, cyl(6.3, 6.7, 9.4, 8), CH, { p: [0, 4, 0], s: [1, 1, 0.8], c2: DK });
    for (i = 0; i < 3; i++) put(b, ring(6.55, 0.32, 10, 4), DK, { p: [0, 1.6 + i * 2.3, 0], s: [1, 1, 0.8] });
    b = B.chest;
    put(b, cyl(8.1, 6.3, 13.4, 8), CH, { p: [0, 6.6, 0], s: [1, 1, 0.78], c2: DK });
    put(b, taper(9.5, 8.5, 1.2, 1.15, 1), LE, { p: [0, 7.4, 5.5], r: [0.12, 0, 0], c2: LED });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, ring(7.9, 0.8, 14, 4), STR, { p: [0, 6.6, 0], r: [0, 0, sx * 0.72], s: [1, 1, 0.8] });
      put(b, box(1.5, 1.5, 0.6), BK, { p: [sx * 2.9, 9.2, 6.2], r: [0, 0, PI / 4], m: 1 });
    }
    put(b, box(2.6, 2.6, 0.9), BK, { p: [0, 6.6, 6.5], m: 1 });
    put(b, box(2.6, 2.6, 0.9), BK, { p: [0, 6.6, -6.5], m: 1 });
    for (i = 0; i < 3; i++) put(b, box(0.7, 3.4, 0.5), STL, { p: [-2.4 - i * 1.5, 9.0 + i * 1.4, 6.3 - i * 0.25], r: [0, 0, 0.72], m: 1 });
    put(b, dome(4.8, 8, 4), LE, { p: [d.shW + 0.6, 12.0, 0], r: [0, 0, -0.4], s: [1.12, 0.8, 1.15], c2: LED });
    put(b, ring(4.8, 0.45, 10, 4), STR, { p: [d.shW + 0.6, 12.0, 0], r: [0, 0, -0.4], s: [1.12, 1, 1.15] });
    put(b, cone(1.0, 2.6, 4), BK, { p: [d.shW + 2.2, 15.6, 0], r: [0, 0, -0.4], m: 1 });
    put(b, tor(4.9, 2.3, 6, 12), PU, { p: [0, 14.8, 0.2], r: [HP + 0.12, 0, 0], s: [1.12, 1.2, 1], c2: PUD });
    put(b, sph(2.3, 6, 5), PU, { p: [2.6, 14.4, -5.4], c2: PUD });
    // head: void cowl, mask, eyes
    b = B.head;
    put(b, cyl(2.6, 3.0, 3.2, 7), DK, { p: [0, 0.8, 0] });
    put(b, sph(4.6, 10, 7), PUD, { p: [0, 5.2, 0.9], s: [0.92, 0.8, 0.98], c2: 0x2b1c66 });
    put(b, taper(1.2, 2.6, 1.4, 0.4, 0.4), PUD, { p: [0, 5.6, 5.0] });
    put(b, sph(4.5, 10, 7), VOID, { p: [0, 7.3, 0.6], s: [0.92, 0.95, 0.95] });
    for (sx = -1; sx <= 1; sx += 2) put(b, sph(0.85, 7, 5), GR, { p: [sx * 1.8, 7.5, 4.6], r: [0, 0, sx * 0.3], s: [1.45, 0.55, 0.6], g: 1.8 });
    hood(b, 6.3, 7.2, -0.3, 0.72, CH, DK, VOID, 1.06, 1.12);
    put(b, sph(5.2, 10, 5, 0, TAU, 0, 1.0), CH, { p: [0, 8.4, 1.4], r: [0.5, 0, 0], s: [1.08, 1, 1.25], c2: DK });
    put(b, sph(4.6, 8, 6), CH, { p: [0, 3.4, -3.4], s: [1.15, 1, 0.95], c2: DK });
    // scarf tails (stream behind)
    var s1 = chain(D, 'scf', 'chest', 2.6, 14.2, -6.6, [9, 9, 9], 'stream', { rest: 0.35 });
    put(s1[0], panel(3.6, 4.2, 9.4, 2, 1, 0.4), PU, { c2: 0x6344cf });
    put(s1[1], panel(4.2, 4.4, 9.4, 2, 1, 0.4), 0x6344cf, { c2: 0x5438b6 });
    put(s1[2], panel(4.4, 3.2, 9, 2, 1, 0.4, 2.6), 0x5438b6, { c2: PUD });
    var s2 = chain(D, 'scg', 'chest', 0.6, 13.8, -6.9, [8, 8], 'stream', { rest: 0.5, amp: 1.3 });
    put(s2[0], panel(3.0, 3.4, 8.4, 2, 1, 0.3), 0x5c40c4, { c2: PUD });
    put(s2[1], panel(3.4, 2.2, 8, 2, 1, 0.3, 2.2), PUD, { c2: 0x33207a });
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      b = B['arm' + S];
      put(b, sph(3.3, 7, 5), CH, { p: [0, -0.3, 0] });
      put(b, cyl(3.1, 2.7, d.ua, 8), CH, { p: [0, -d.ua / 2, 0], c2: DK });
      if (sx > 0) { put(b, cyl(3.35, 3.2, 2.8, 8), TC, { p: [0, -6.2, 0], g: 0.35 }); put(b, box(1.2, 5, 0.5), TC, { p: [2.6, -9.8, -2.0], r: [0.1, 0, -0.1], g: 0.35 }); }
      else put(b, ring(3.1, 0.45, 8, 4), STR, { p: [0, -5.5, 0] });
      b = B['fore' + S];
      put(b, sph(2.9, 7, 5), LE, {});
      put(b, cyl(2.8, 2.3, d.fa, 8), DK, { p: [0, -d.fa / 2, 0] });
      put(b, cyl(3.3, 2.9, 7.4, 8), LE, { p: [0, -6.4, 0], c2: LED });
      put(b, ring(3.25, 0.4, 8, 4), STR, { p: [0, -4.2, 0] }); put(b, ring(3.05, 0.4, 8, 4), STR, { p: [0, -8.6, 0] });
      put(b, box(1.0, 1.0, 0.6), BK, { p: [sx * 3.2, -4.2, 0], r: [0, HP, 0], m: 1 });
      put(b, taper(0.8, 7, 2.6, 1, 0.3), STL, { p: [sx * 3.3, -6.6, -0.4], m: 1 });
      b = B['hand' + S];
      put(b, cyl(2.5, 2.3, 1.6, 7), PUD, { p: [0, -0.3, 0] });
      put(b, box(3.7, 4.4, 3.3), DK, { p: [0, -2.7, 0.1] });
      put(b, box(1.3, 2.4, 1.6), DK, { p: [-sx * 1.9, -2.0, 1.9] });
      b = B['leg' + S];
      put(b, cyl(4.0, 3.2, d.ul, 8), CH, { p: [0, -d.ul / 2, 0], c2: DK });
      put(b, ring(3.8, 0.5, 8, 4), STR, { p: [0, -6.5, 0] });
      if (sx < 0) { put(b, box(1.7, 7.5, 1.3), LED, { p: [-3.9, -10, 0.3] }); put(b, box(0.9, 2.8, 0.9), BK, { p: [-3.9, -4.9, 0.3], m: 1 }); put(b, ring(3.6, 0.45, 8, 4), STR, { p: [0, -11, 0] }); }
      b = B['shin' + S];
      put(b, sph(3.5, 8, 5), LE, { p: [0, 0, 0.9], s: [1, 1.1, 1.05], c2: LED });
      put(b, cyl(3.1, 2.4, d.ll, 8), DK, { p: [0, -d.ll / 2, 0] });
      for (k = 0; k < 3; k++) put(b, ring(2.95 - k * 0.2, 0.38, 8, 4), STR, { p: [0, -6.5 - k * 3.4, 0], r: [0, 0, (k % 2 ? 0.25 : -0.25)] });
      put(b, cyl(3.3, 3.0, 3, 8), LE, { p: [0, -d.ll + 2.2, 0] });
      b = B['foot' + S];
      put(b, box(4.4, 3.1, 7), DK, { p: [0, -1.8, 1.0] });
      put(b, sph(2.2, 7, 5), DK, { p: [0, -2.1, 5.0], s: [1, 0.7, 1.3] });
      put(b, box(4.6, 0.7, 9.2), VOID, { p: [0, -3.2, 2.0] });
      put(b, ring(2.6, 0.4, 8, 4), STR, { p: [0, -1.6, 2.2], r: [HP, 0, 0] });
    }
    // twin curved daggers (right: forward grip · left: reverse grip)
    function dagger(name, hand, flip) {
      var w = bone(D, name, hand, 0, -2.8, 0.3); w.rot = flip ? [-HP, PI, 0] : [HP, 0, 0];
      put(w, cyl(0.85, 0.85, 5.4, 6), LED, { p: [0, -0.4, 0] });
      put(w, ring(0.95, 0.3, 6, 4), STR, { p: [0, -1.6, 0] }); put(w, ring(0.95, 0.3, 6, 4), STR, { p: [0, 0.6, 0] });
      put(w, octa(1.2), BK, { p: [0, -3.6, 0], m: 1 });
      put(w, box(1.5, 1.0, 4.4), BK, { p: [0, 2.6, 0], m: 1 });
      put(w, sph(0.75, 6, 4), GR, { p: [0.8, 2.6, 0], g: 1.4 }); put(w, sph(0.75, 6, 4), GR, { p: [-0.8, 2.6, 0], g: 1.4 });
      put(w, ext([-1.5, 0, 1.9, 0, 2.9, 5, 4.4, 11, 6.6, 17, 7.6, 21, 4.2, 16.5, 1.2, 11, -0.9, 5.5], 0.7, 0.3), STL, { p: [0, 3.0, 0], r: [0, HP, 0], s: 0.86, m: 1 });
      put(w, ext([1.3, 1, 2.3, 5, 3.8, 11, 5.6, 16.4, 3.4, 11.4, 1.3, 5.6], 1.5, 0), GR, { p: [0, 3.0, 0], r: [0, HP, 0], s: 0.86, g: 0.55 });
      return w;
    }
    dagger('weapon', 'handR', false); dagger('weapon2', 'handL', true);
    D.drops.push({ bone: 'weapon', hand: 'handR', x: -17, z: 10, yaw: 0.9, y: 0.8 });
    D.drops.push({ bone: 'weapon2', hand: 'handL', x: 19, z: -2, yaw: -1.9, y: 0.8 });
    D.sprites.push({ bone: 'head', p: [0, 7.5, 5.4], s: 13, col: 0x9dff4a, op: 0.42 });
    return finalize(D);
  }

  /* ═════════════════════════════ LIGHTWARDEN ═════════════════════════════ */
  function buildLightwarden(team) {
    var TC = teamHex(team);
    var WH = 0xf4eedf, CR = 0xd9cdb0, CRD = 0xb3a584, GD = 0xeab64e, GDD = 0xb07f2a, SK = 0xe3b08c, SKD = 0xbf8763, RED = 0xd0483a, GL = 0xffe9a0,
      INK = 0x7d6f58, BRN = 0x5a3a2a, BOOK = 0x8a2f2a;
    var D = newDef({ ul: 19, ll: 17, fh: 4, spine: 8, chest: 15.5, neck: 2, shW: 9.6, legX: 3.8, ua: 13, fa: 12 });
    var B = skeleton(D), d = D.dims, i, sx, S, b, a, k;
    D.sty = { stride: 0.5, knee: 0.9, lean: 0.14, bounce: 0.9, arm: 0.25, back: 8, run: 1, robe: 1, head: 1.1 };
    b = B.hips;
    put(b, cyl(7.7, 8.0, 6.5, 10), WH, { s: [1, 1, 0.82], c2: CR });
    put(b, cyl(8.3, 8.3, 2.7, 12), GD, { p: [0, 3.3, 0], s: [1, 1, 0.82], m: 1 });
    put(b, cyl(2.6, 2.6, 1.0, 10), GD, { p: [0, 3.3, 7.0], r: [HP, 0, 0], m: 1 });
    put(b, sph(1.3, 6, 4), RED, { p: [0, 3.3, 7.6], g: 0.5 });
    for (i = 0; i < 8; i++) { a = i / 8 * TAU; put(b, cone(0.6, 1.6, 4), GD, { p: [cos(a) * 3.3, 3.3 + sin(a) * 3.3, 7.0], r: [0, 0, a - HP], s: [1, 1, 0.5], m: 1 }); }
    for (i = 0; i < 7; i++) { k = i / 6; put(b, sph(0.75, 5, 4), GDD, { p: [6.9 + sin(k * PI) * 0.6, 1.8 - sin(k * PI) * 5.5, 4.9 - k * 5.5], m: 0.8 }); }
    put(b, octa(1.2), GD, { p: [7.5, -4.6, 2.2], s: [0.7, 1.4, 0.7], m: 1 });
    var sk = chain(D, 'sk', 'hips', 0, 1.2, 0, [13, 13, 12.5], 'skirt');
    var sr = [8.0, 11.2, 14.2, 17.0], sc = [WH, 0xece5d3, 0xe2d9c2, CR];
    for (i = 0; i < 3; i++) {
      put(sk[i], cylO(sr[i], sr[i + 1], 13.2, 14), sc[i], { c2: sc[i + 1], s: [1, 1, 0.9] });
      put(sk[i], cylO(sr[i] + 0.2, sr[i + 1] + 0.2, 13.2, 2, -0.16, 0.32), GD, { c2: GDD, s: [1, 1, 0.9], m: 0.5 });
    }
    put(sk[2], cylO(16.8, 17.3, 2.3, 14), GD, { p: [0, -11.0, 0], s: [1, 1, 0.9], m: 0.7 });
    put(sk[2], cylO(16.3, 16.5, 0.7, 14), RED, { p: [0, -9.4, 0], s: [1.005, 1, 0.905] });
    b = B.spine; put(b, cyl(7.0, 7.4, 9.4, 10), WH, { p: [0, 4, 0], s: [1, 1, 0.82], c2: CR });
    b = B.chest;
    put(b, cyl(8.9, 7.0, 14, 10), WH, { p: [0, 7, 0], s: [1, 1, 0.8], c2: CR });
    put(b, cyl(5.0, 12.8, 6.6, 14), WH, { p: [0, 13.2, 0], s: [1, 1, 0.86], c2: CR });
    put(b, ring(12.8, 0.75, 16, 4), GD, { p: [0, 10.0, 0], s: [1, 1, 0.86], m: 1 });
    put(b, cyl(4.3, 5.4, 3.2, 10), GD, { p: [0, 17.0, 0], m: 1 });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, dome(4.6, 8, 4), GD, { p: [sx * (d.shW + 0.8), 13.6, 0], r: [0, 0, -sx * 0.35], s: [1.12, 0.72, 1.15], m: 1, c2: GDD });
      put(b, cone(1.0, 2.6, 5), GD, { p: [sx * (d.shW + 2.1), 17.0, 0], r: [0, 0, -sx * 0.35], m: 1 });
      put(b, box(3.6, 8.6, 0.8), GD, { p: [sx * 3.9, 12.9, 7.2], r: [0.36, 0, -sx * 0.12], c2: GDD, m: 0.4 });
      put(b, box(3.6, 9, 0.8), GD, { p: [sx * 3.9, 13.6, -6.4], r: [-0.4, 0, sx * 0.12], c2: GDD, m: 0.4 });
    }
    put(b, cyl(2.3, 2.3, 0.8, 10), GD, { p: [0, 9.4, 7.5], r: [HP - 0.15, 0, 0], m: 1 });
    put(b, sph(1.1, 6, 4), RED, { p: [0, 9.4, 8.1], g: 0.5 });
    // stole: two long gold bands down the front, team-coloured ends
    for (i = 0; i < 2; i++) {
      sx = i ? -1 : 1;
      var st = chain(D, 'st' + (i ? 'R' : 'L'), 'chest', sx * 3.9, 9.4, 8.1, [13, 13.5], 'front', { amp: 0.8 });
      put(st[0], panel(3.6, 3.7, 13.4, 1, 1), GD, { c2: GDD, m: 0.35 });
      put(st[0], ext([0, -1.5, 1.2, 0, 0, 1.5, -1.2, 0], 0.3, 0), WH, { p: [0, -7, 0.25] });
      put(st[1], panel(3.7, 4.0, 13.5, 1, 1), GDD, { c2: GD, m: 0.35 });
      put(st[1], box(4.1, 4.6, 0.45), TC, { p: [0, -9.6, 0.1], g: 0.35 });
      put(st[1], ext([0, -1.3, 1.0, 0, 0, 1.3, -1.0, 0], 0.3, 0), GD, { p: [0, -9.6, 0.5], m: 1 });
      put(st[1], panel(4.2, 4.2, 2.2, 4, 1, 0, 1.4), GD, { p: [0, -12.6, 0.05], m: 0.4 });
    }
    // scapular down the back with a sun emblem
    var sp = chain(D, 'scp', 'chest', 0, 12.6, -7.6, [16, 15.5], 'back', { rest: 0.06, amp: 0.8, stream: 0.5 });
    put(sp[0], panel(10.5, 12, 16.4, 4, 1, 1.6), WH, { c2: 0xece5d3 });
    put(sp[1], panel(12, 13, 15.5, 4, 1, 1.6, 3.0), 0xece5d3, { c2: CR });
    for (sx = -1; sx <= 1; sx += 2) { put(sp[0], box(1.0, 16.4, 0.4), GD, { p: [sx * 5.3, -8.2, 0.9], r: [0, 0, sx * 0.045], m: 0.6 }); put(sp[1], box(1.0, 15, 0.4), GD, { p: [sx * 6.0, -7.4, 0.9], r: [0, 0, sx * 0.03], m: 0.6 }); }
    put(sp[1], cyl(3.0, 3.0, 0.5, 10), GD, { p: [0, -6.5, -0.4], r: [HP, 0, 0], m: 1 });
    put(sp[1], tor(4.4, 0.6, 4, 14), TC, { p: [0, -6.5, -0.45], g: 0.45 });
    for (i = 0; i < 8; i++) { a = i / 8 * TAU; put(sp[1], cone(0.8, 2.6, 4), GD, { p: [cos(a) * 6.4, -6.5 + sin(a) * 6.4, -0.4], r: [0, 0, a - HP], s: [1, 1, 0.4], m: 1 }); }
    // head
    b = B.head;
    face(b, SK, SKD);
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, box(1.6, 0.34, 0.4), BRN, { p: [sx * 1.65, 7.0, 4.95], r: [0, sx * 0.25, -sx * 0.16] });
      put(b, box(1.7, 0.3, 0.4), 0x8a6a4a, { p: [sx * 1.7, 8.0, 4.8], r: [0, sx * 0.25, sx * 0.1] });
    }
    put(b, box(1.5, 0.3, 0.4), 0xb4705c, { p: [0, 4.4, 4.9] });
    hood(b, 6.2, 7.3, -0.4, 0.86, WH, CR, INK, 1.08, 1.05);
    hoodTrim(b, 6.3, 7.3, -0.4, 0.86, GD, 0.5);
    put(b, ring(5.5, 0.6, 14, 4), GD, { p: [0, 10.4, 0.2], r: [0.22, 0, 0], m: 1 });
    put(b, octa(1.2), RED, { p: [0, 9.2, 5.75], s: [0.9, 1.2, 0.6], g: 0.6 });
    put(b, new THREE.CylinderGeometry(5.9, 8.2, 12, 9, 1, true, PI * 0.5, PI), WH, { p: [0, 1.2, -0.8], c2: CR });
    put(b, new THREE.CylinderGeometry(8.2, 8.4, 1.2, 9, 1, true, PI * 0.5, PI), GD, { p: [0, -4.6, -0.8], m: 0.7 });
    // halo: floating sun-disc
    b = bone(D, 'halo', 'head', 0, 8.6, -7.8, 2); b.shadow = false;
    put(b, tor(10.4, 0.95, 5, 28), GD, { g: 0.6, m: 0.6 });
    put(b, tor(7.4, 0.5, 4, 22), GL, { g: 0.9 });
    for (i = 0; i < 12; i++) {
      a = i / 12 * TAU; k = (i % 2) ? 4.6 : 8.2;
      put(b, cone(1.55, k, 4), GD, { p: [cos(a) * (11.6 + k / 2), sin(a) * (11.6 + k / 2), 0], r: [0, 0, a - HP], s: [1, 1, 0.4], g: 0.6, m: 0.5 });
      if (i % 3 === 0) put(b, octa(1.0), RED, { p: [cos(a) * 8.9, sin(a) * 8.9, 0], g: 0.7 });
    }
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      b = B['arm' + S];
      put(b, cyl(3.2, 3.0, d.ua, 8), WH, { p: [0, -d.ua / 2, 0], c2: CR });
      put(b, ring(3.2, 0.45, 8, 4), GD, { p: [0, -8, 0], m: 1 });
      b = B['fore' + S];
      put(b, cyl(3.1, 4.8, d.fa, 10), WH, { p: [0, -d.fa / 2, 0], c2: CR });
      put(b, cyl(4.9, 5.0, 1.5, 10), GD, { p: [0, -d.fa + 0.5, 0], m: 1 });
      put(b, cyl(4.3, 4.3, 0.3, 10), CRD, { p: [0, -d.fa - 0.3, 0] });
      put(b, cyl(1.9, 1.9, 3, 6), SK, { p: [0, -d.fa - 0.4, 0] });
      b = B['hand' + S];
      put(b, sph(2.3, 8, 6), SK, { p: [0, -2.3, 0], s: [0.85, 1.15, 0.72], c2: SKD });
      put(b, box(1.2, 2.2, 1.4), SK, { p: [-sx * 1.5, -1.8, 1.6] });
      b = B['leg' + S]; put(b, cyl(3.3, 2.9, d.ul, 6), CRD, { p: [0, -d.ul / 2, 0] });
      b = B['shin' + S];
      put(b, cyl(2.9, 2.4, d.ll, 6), CRD, { p: [0, -d.ll / 2, 0] });
      put(b, cyl(3.3, 2.8, 8, 7), WH, { p: [0, -d.ll + 4, 0], c2: CR });
      put(b, ring(3.3, 0.45, 8, 4), GD, { p: [0, -d.ll + 7.8, 0], m: 1 });
      boot(D, S, WH, GD, GDD);
    }
    // censer-mace
    b = bone(D, 'weapon', 'handR', 0, -2.7, 0.4); b.rot = [HP, 0, 0];
    put(b, cyl(1.0, 1.05, 36, 6), WH, { p: [0, 9.5, 0], c2: CR });
    for (i = 0; i < 5; i++) put(b, ring(1.15, 0.42, 6, 4), GD, { p: [0, -6 + i * 7.4, 0], m: 1 });
    put(b, sph(1.8, 7, 5), GD, { p: [0, -9.2, 0], m: 1 });
    put(b, cone(1.0, 2.6, 5), RED, { p: [0, -11.6, 0], r: [PI, 0, 0] });
    put(b, cyl(2.4, 1.5, 2.6, 8), GD, { p: [0, 27.4, 0], m: 1 });
    put(b, sph(3.3, 8, 6), GL, { p: [0, 33, 0], g: 1.0 });
    for (i = 0; i < 6; i++) put(b, ext([1.2, -5.2, 5.0, -2.6, 6.0, 1.8, 3.6, 5.6, 1.2, 6.6], 0.9, 0.25), GD, { p: [0, 33, 0], par: mat4([0, 0, 0], [0, i / 6 * TAU, 0]), m: 1 });
    put(b, cyl(1.6, 2.2, 1.6, 8), GD, { p: [0, 39.4, 0], m: 1 });
    put(b, cone(1.3, 5.4, 6), GD, { p: [0, 42.8, 0], m: 1 });
    put(b, tor(2.5, 0.45, 4, 10), GD, { p: [0, 43.2, 0], m: 1 });
    for (i = 0; i < 4; i++) put(b, sph(0.5, 4, 3), GDD, { p: [2.3 + i * 0.35, 26.4 - i * 1.5, 0], m: 0.8 });
    put(b, sph(2.0, 7, 5), GDD, { p: [3.5, 19.2, 0], s: [1, 1.15, 1], m: 1 });
    put(b, ring(2.05, 0.35, 8, 4), GD, { p: [3.5, 19.6, 0], m: 1 });
    put(b, sph(1.3, 6, 4), GL, { p: [3.5, 18.6, 0], s: [1.25, 0.7, 1.25], g: 1.2 });
    put(b, cone(0.8, 2, 5), GD, { p: [3.5, 16.4, 0], r: [PI, 0, 0], m: 1 });
    // open tome
    b = bone(D, 'tome', 'handL', 0, -3.6, 3.4, 2); b.rot = [HP + 0.5, 0, 0]; b.shadow = false;
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, box(7.4, 0.7, 10.4), BOOK, { p: [sx * 3.7, 0.75, 0], r: [0, 0, sx * 0.22], c2: 0x5e1c1a });
      put(b, box(6.6, 1.3, 9.4), 0xfff7e2, { p: [sx * 3.55, 1.65, 0], r: [0, 0, sx * 0.22], g: 0.12 });
      for (i = 0; i < 4; i++) put(b, box(4.6 - (i % 2), 0.12, 0.5), GL, { p: [sx * 3.5, 2.42 + 0.77 * 0.22 * 3.5 * 0 + 0.0, -2.9 + i * 1.9], r: [0, 0, sx * 0.22], g: 0.55 });
      for (i = -1; i <= 1; i += 2) put(b, box(1.5, 0.9, 1.5), GD, { p: [sx * 6.7, 1.5, i * 4.6], r: [0, 0, sx * 0.22], m: 1 });
    }
    put(b, box(1.4, 1.0, 10.6), GDD, { p: [0, 0.3, 0], m: 0.8 });
    put(b, box(0.9, 0.25, 5), RED, { p: [0.6, 1.3, -7.2], r: [0.25, 0, 0] });
    D.drops.push({ bone: 'weapon', hand: 'handR', x: -20, z: 2, yaw: 0.6, y: 1.6 });
    D.drops.push({ bone: 'tome', hand: 'handL', x: 19, z: -8, yaw: -0.4, y: 0.4, flat: 1 });
    D.sprites.push({ bone: 'halo', p: [0, 0, -1], s: 46, col: 0xffe2a0, op: 0.30, fx: 1 });
    D.sprites.push({ bone: 'tome', p: [0, 4, 0], s: 26, col: 0xffe9a0, op: 0, fx: 2 });
    D.fxBase = 0xffe9a0;
    return finalize(D);
  }

  /* ═════════════════════════════ RANGER ═════════════════════════════ */
  function buildRanger(team) {
    var TC = teamHex(team);
    var GN = 0x347a41, GND = 0x1c4426, GNL = 0x67b25e, ML = 0x9fb3a8, MLD = 0x566860, LT = 0x8a5c36, LTD = 0x4d321e, SK = 0xdfa67e, SKD = 0xb97d58,
      HR = 0x9a3f1c, FW = 0xf0eadb, WD = 0x9a642f, WDD = 0x5a3719, TAN = 0xdcae5c, TRS = 0x5e4a33, STL = 0xd3dbe5, INK = 0x14301c;
    var D = newDef({ ul: 19, ll: 17, fh: 4, spine: 8, chest: 14.5, neck: 1.8, shW: 8.8, legX: 3.8, ua: 13, fa: 12.5 });
    var B = skeleton(D), d = D.dims, i, sx, S, b, a, k, R, par;
    D.sty = { stride: 0.88, knee: 1.25, lean: 0.3, bounce: 1.2, arm: 0.6, back: 9, run: 1, head: 1.12 };
    function scales(bn, y, rad, zs, n, off, col) {
      for (var q = 0; q < n; q++) { var an = (q + off) / n * TAU; put(bn, cone(1.75, 3.6, 4), col, { r: [PI, 0, 0], s: [1, 1, 0.3], par: mat4([sin(an) * rad, y, cos(an) * rad * zs], [0, an, 0]), m: 0.9, flat: true }); }
    }
    b = B.hips;
    put(b, cyl(7.2, 6.8, 6.4, 8), LTD, { s: [1, 1, 0.8] });
    put(b, cyl(7.7, 10.4, 9.5, 10), MLD, { p: [0, -2.6, 0], s: [1, 1, 0.84], c2: 0x3d4c46, m: 0.5 });
    scales(b, -1.0, 8.7, 0.84, 11, 0, ML); scales(b, -3.8, 9.6, 0.84, 12, 0.5, 0x8aa094); scales(b, -6.4, 10.4, 0.84, 13, 0, ML);
    put(b, cyl(7.9, 7.9, 2.5, 10), LT, { p: [0, 3.3, 0], s: [1, 1, 0.82] });
    put(b, box(3.0, 3.2, 1.0), TAN, { p: [0, 3.3, 6.5], m: 1 });
    put(b, box(3.8, 4.2, 2.8), LT, { p: [-6.2, 0.4, 3.2], r: [0, -0.85, 0], c2: LTD });
    put(b, box(4.0, 1.3, 3.0), LTD, { p: [-6.2, 2.4, 3.2], r: [0, -0.85, 0] });
    put(b, box(1.8, 9, 1.3), LTD, { p: [5.4, -1.2, -5.8], r: [0, 0, -0.5] });
    put(b, cyl(0.7, 0.7, 3.6, 5), WD, { p: [3.0, 3.6, -5.8], r: [0, 0, -0.5] });
    put(b, box(2.6, 0.7, 1.5), TAN, { p: [3.9, 2.2, -5.8], r: [0, 0, -0.5], m: 1 });
    var sa = chain(D, 'sash', 'hips', 4.4, 2.2, 6.9, [10, 9.5], 'front', { amp: 1.0 });
    put(sa[0], panel(4.2, 4.6, 10.4, 2, 1, -0.4), TC, { g: 0.22 });
    put(sa[1], panel(4.6, 3.6, 9.5, 2, 1, -0.4, 2.2), TC, { g: 0.22 });
    b = B.spine;
    put(b, cyl(6.4, 6.9, 9.4, 8), MLD, { p: [0, 4, 0], s: [1, 1, 0.8], m: 0.5 });
    scales(b, 6.6, 6.9, 0.8, 10, 0.5, ML); scales(b, 3.8, 7.0, 0.8, 10, 0, 0x8aa094);
    b = B.chest;
    put(b, cyl(8.2, 6.4, 13.4, 8), MLD, { p: [0, 6.6, 0], s: [1, 1, 0.78], m: 0.5 });
    scales(b, 2.0, 7.0, 0.78, 10, 0, ML); scales(b, 4.8, 7.4, 0.78, 11, 0.5, 0x8aa094); scales(b, 7.6, 7.8, 0.78, 11, 0, ML);
    put(b, ring(8.1, 0.85, 14, 4), LT, { p: [0, 6.8, 0], r: [0, 0, 0.68], s: [1, 1, 0.8] });
    put(b, box(2.4, 2.8, 0.9), TAN, { p: [1.2, 5.6, 6.6], r: [0, 0, 0.68], m: 1 });
    put(b, cyl(4.7, 11.0, 5.8, 12), GN, { p: [0, 12.4, 0], s: [1, 1, 0.9], c2: GND });
    put(b, ring(11.0, 0.55, 14, 4), GNL, { p: [0, 9.6, 0], s: [1, 1, 0.9] });
    for (i = 0; i < 10; i++) { a = (i + 0.5) / 10 * TAU; put(b, cone(2.4, 4.6, 4), GN, { r: [PI, 0, 0], s: [1, 1, 0.3], par: mat4([sin(a) * 10.6, 7.4, cos(a) * 10.6 * 0.9], [0, a, 0]), c2: GND }); }
    put(b, cyl(2.2, 2.2, 0.9, 8), TAN, { p: [0, 11.6, 8.8], r: [HP - 0.5, 0, 0], m: 1 });
    put(b, sph(1.3, 6, 4), TC, { p: [0, 11.7, 9.5], g: 0.8 });
    // feathered left shoulder
    put(b, dome(4.7, 8, 4), LT, { p: [d.shW + 0.9, 12.6, 0], r: [0, 0, -0.38], s: [1.15, 0.78, 1.2], c2: LTD });
    put(b, ring(4.7, 0.45, 10, 4), TAN, { p: [d.shW + 0.9, 12.6, 0], r: [0, 0, -0.38], s: [1.15, 1, 1.2], m: 1 });
    for (i = 0; i < 6; i++) {
      k = i - 2.5; par = mat4([d.shW + 2.2, 14.4, k * 1.7], [k * 0.2, 0, -1.25 - abs(k) * 0.12 - (i % 2) * 0.35]);
      put(b, ext([0, 0, 1.5, 2.6, 1.7, 8.2, 0, 12.5, -1.7, 8.2, -1.5, 2.6], 0.3, 0), FW, { par: par, c2: 0xcfc6ae });
      put(b, ext([1.7, 8.0, 0, 12.6, -1.7, 8.0, 0, 6.6], 0.45, 0), TC, { par: par, g: 0.3 });
      put(b, box(0.3, 11, 0.5), 0x8b7d62, { p: [0, 5.5, 0], par: par });
    }
    // quiver + fletched arrows (on the back, over the right shoulder)
    par = mat4([-1.2, 6.4, -9.4], [0.16, 0, 0.52]);
    put(b, cyl(3.2, 2.6, 23, 8), LT, { par: par, c2: LTD });
    put(b, ring(3.25, 0.55, 10, 4), TAN, { p: [0, 11.3, 0], par: par, m: 1 });
    put(b, ring(2.95, 0.45, 10, 4), LTD, { p: [0, 2, 0], par: par }); put(b, ring(2.75, 0.45, 10, 4), TAN, { p: [0, -8, 0], par: par, m: 1 });
    put(b, sph(2.6, 7, 4), LTD, { p: [0, -11.5, 0], par: par, s: [1, 0.6, 1] });
    for (i = 0; i < 6; i++) {
      a = i / 6 * TAU; k = i === 5 ? 0 : 1.55; var ax = cos(a) * k, az = sin(a) * k, hh = 16 + (i * 7 % 4) * 1.1;
      put(b, cyl(0.3, 0.3, 9, 4), WD, { p: [ax, hh - 4, az], par: par });
      put(b, box(2.6, 4.6, 0.22), TC, { p: [ax, hh - 1.5, az], r: [0, a, 0], par: par, g: 0.4 });
      put(b, box(0.22, 4.6, 2.6), TC, { p: [ax, hh - 1.5, az], r: [0, a, 0], par: par, g: 0.4 });
      put(b, cyl(0.42, 0.42, 0.8, 4), FW, { p: [ax, hh + 0.9, az], par: par });
    }
    // head + hood
    b = B.head;
    face(b, SK, SKD);
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, sph(0.58, 6, 4), 0x2a1a10, { p: [sx * 1.65, 7.1, 4.75], s: [1.2, 0.9, 0.6] });
      put(b, sph(0.24, 4, 3), 0xffffff, { p: [sx * 1.5, 7.3, 5.1] });
      put(b, box(1.8, 0.4, 0.4), HR, { p: [sx * 1.7, 8.15, 4.8], r: [0, sx * 0.25, -sx * 0.14] });
      put(b, cyl(1.5, 0.7, 6.5, 5), HR, { p: [sx * 3.5, 4.8, 2.7], r: [0.2, 0, sx * 0.16], c2: 0x6e2a12 });
      put(b, box(1.8, 0.35, 0.3), TC, { p: [sx * 2.5, 5.6, 4.35], r: [0, sx * 0.5, sx * 0.3], g: 0.4 });
    }
    put(b, box(1.6, 0.3, 0.4), 0xa8604c, { p: [0, 4.4, 4.9] });
    put(b, sph(4.6, 8, 5), HR, { p: [0, 10.1, 1.2], s: [0.97, 0.5, 0.93], c2: 0x6e2a12 });
    hood(b, 6.3, 7.3, -0.4, 0.88, GN, GND, INK, 1.08, 1.08);
    hoodTrim(b, 6.4, 7.3, -0.4, 0.88, GNL, 0.45);
    put(b, horn([[0, 12.2, -2.2], [0, 13.6, -6], [0, 11.6, -9.4], [0, 8.2, -10.6]], 3.6, 0.5, 6, 7), GN, { c2: GND });
    put(b, sph(4.4, 8, 6), GN, { p: [0, 2.6, -3.6], s: [1.2, 1, 0.9], c2: GND });
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      b = B['arm' + S];
      put(b, sph(3.3, 7, 5), GN, { p: [0, -0.3, 0] });
      put(b, cyl(3.1, 2.7, d.ua, 8), GN, { p: [0, -d.ua / 2, 0], c2: GND });
      if (sx < 0) { put(b, cyl(3.3, 3.15, 2.2, 8), TC, { p: [0, -5.5, 0], g: 0.35 }); }
      b = B['fore' + S];
      put(b, sph(2.9, 7, 5), GND, {});
      put(b, cyl(2.7, 2.3, d.fa, 8), GND, { p: [0, -d.fa / 2, 0] });
      put(b, cyl(3.4, 2.9, 8.4, 8), LT, { p: [0, -7, 0], c2: LTD });
      for (k = 0; k < 3; k++) put(b, ring(3.25 - k * 0.15, 0.36, 8, 4), LTD, { p: [0, -4.6 - k * 2.4, 0], r: [0, 0, 0.2] });
      put(b, ring(3.45, 0.42, 8, 4), TAN, { p: [0, -3.1, 0], m: 1 });
      b = B['hand' + S];
      put(b, cyl(2.5, 2.3, 1.6, 7), LTD, { p: [0, -0.3, 0] });
      put(b, box(3.6, 4.4, 3.2), sx < 0 ? LT : LTD, { p: [0, -2.7, 0.1] });
      put(b, box(1.3, 2.4, 1.6), SK, { p: [-sx * 1.9, -2.0, 1.9] });
      b = B['leg' + S];
      put(b, cyl(4.0, 3.2, d.ul, 8), TRS, { p: [0, -d.ul / 2, 0], c2: 0x47372a });
      b = B['shin' + S];
      put(b, sph(3.4, 7, 5), LT, { p: [0, 0, 0.8], c2: LTD });
      put(b, cyl(3.1, 2.5, d.ll, 8), TRS, { p: [0, -d.ll / 2, 0] });
      put(b, cyl(3.7, 3.0, 11.5, 8), LT, { p: [0, -d.ll + 5.6, 0], c2: LTD });
      put(b, cyl(4.3, 3.9, 2.8, 8), LTD, { p: [0, -5.0, 0] });
      for (k = 0; k < 3; k++) put(b, box(2.6, 0.5, 0.5), TAN, { p: [0, -8.4 - k * 2.3, 3.3 - k * 0.18], m: 0.5 });
      boot(D, S, LT, LTD, 0x2a1b10);
    }
    // cloak
    var cw = [18, 20, 21.5, 21.5, 18], cc = [GN, 0x2e6e3a, 0x286233, 0x225529, GND];
    var cp = chain(D, 'cape', 'chest', 0, 12.4, -7.9, [13.5, 13.5, 13.5, 13], 'back', { rest: 0.12, stream: 0.85 });
    for (i = 0; i < 4; i++) put(cp[i], panel(cw[i], cw[i + 1], 13.9, 6, 2, 4.2, i === 3 ? 5.5 : 0), cc[i], { c2: cc[i + 1] });
    put(cp[2], box(16, 0.9, 0.4), GNL, { p: [0, -11.5, -0.3] });
    put(cp[3], ext([0, -3.6, 2.2, 0, 0, 3.6, -2.2, 0], 0.4, 0), GNL, { p: [0, -4.4, -0.3] });
    // recurve longbow (left hand) + live string + nocked arrow
    b = bone(D, 'bow', 'handL', 0, -2.7, 0.3); b.rot = [HP, 0, 0];
    put(b, cyl(1.4, 1.4, 8.4, 6), LT, { c2: LTD });
    put(b, box(1.4, 2.0, 2.4), WDD, { p: [0, 0, 1.0] });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, horn([[0, sx * 3.6, 0.4], [0, sx * 14, 2.8], [0, sx * 25, 0.6], [0, sx * 33, -5.4], [0, sx * 37, -6.2], [0, sx * 39, -4.4]], 1.5, 0.55, 12, 6), WD, { c2: sx > 0 ? WDD : undefined, s: [1.25, 1, 1] });
      put(b, ring(1.5, 0.42, 6, 4), TAN, { p: [0, sx * 5.4, 0.9], r: [0.2 * sx, 0, 0], m: 1 });
      put(b, ring(1.25, 0.4, 6, 4), TAN, { p: [0, sx * 24.5, 0.8], r: [-0.25 * sx, 0, 0], m: 1 });
      put(b, sph(0.95, 5, 4), TAN, { p: [0, sx * 37.2, -6.1], m: 1 });
    }
    put(b, box(0.4, 7, 1.6), TC, { p: [0.9, 20, 0.6], r: [0.5, 0, 0.1], g: 0.4 });
    put(b, box(0.4, 5, 1.4), TC, { p: [-0.9, 21, 0.2], r: [0.9, 0, -0.1], g: 0.4 });
    b = bone(D, 'strT', 'bow', 0, 37, -6.1); b.shadow = false; put(b, cyl(0.28, 0.28, 1, 4), 0xf7f1dd, { p: [0, -0.5, 0], g: 0.25 });
    b = bone(D, 'strB', 'bow', 0, -37, -6.1); b.shadow = false; put(b, cyl(0.28, 0.28, 1, 4), 0xf7f1dd, { p: [0, 0.5, 0], g: 0.25 });
    b = bone(D, 'arrow', 'bow', 0.9, 0.4, -6.1, 2); b.shadow = false;
    put(b, cyl(0.32, 0.32, 31, 5), WD, { p: [0, 0, 15.5], r: [HP, 0, 0] });
    put(b, cone(1.0, 3.6, 4), STL, { p: [0, 0, 32.6], r: [HP, 0, 0], m: 1, g: 0.25 });
    put(b, box(2.4, 0.2, 4.6), TC, { p: [0, 0, 3.4], g: 0.4 }); put(b, box(0.2, 2.4, 4.6), TC, { p: [0, 0, 3.4], g: 0.4 });
    bone(D, 'nock', 'bow', 0, 0, -6.1);
    D.ik = { side: 'R', target: 'nock' };
    D.bow = { tipY: 37, z: -6.1, pull: 20 };
    D.drops.push({ bone: 'bow', hand: 'handL', x: 22, z: 4, yaw: 1.2, y: 1.2, flat: 1 });
    D.fxBase = 0xd9c7a3;
    return finalize(D);
  }

  /* ═════════════════════════════ BLIGHTCALLER ═════════════════════════════ */
  function buildBlightcaller(team) {
    var TC = teamHex(team);
    var BK = 0x2a2238, BKD = 0x0d0a14, PU = 0x55308c, PUD = 0x2c1754, GN = 0x9be24a, GND = 0x5f9a2c, BN = 0xddd3b6, BND = 0x8f8263,
      IR = 0x6a6c7a, IRD = 0x34353f, SK = 0xb9b4a6, SKD = 0x7d7770, WD = 0x45302a, WDD = 0x1e1512, LE = 0x3a2830, LED = 0x1c1418, PG = 0xcfc39a, FL = 0x63c61e;
    var D = newDef({ ul: 20, ll: 18, fh: 4, spine: 8, chest: 15, neck: 2, shW: 8.4, legX: 3.4, ua: 13.5, fa: 12.5 });
    var B = skeleton(D), d = D.dims, i, sx, S, b, k, a, h, gm;
    D.sty = { stride: 0.5, knee: 0.9, lean: 0.2, bounce: 0.8, arm: 0.3, back: 8, run: 1, robe: 1, head: 1.1 };
    b = B.hips;
    put(b, cyl(7.0, 7.4, 6.5, 10), BKD, { s: [1, 1, 0.82] });
    put(b, cyl(7.8, 7.8, 2.2, 12), LE, { p: [0, 3.5, 0], s: [1, 1, 0.82] });
    put(b, ring(7.9, 0.45, 12, 4), IR, { p: [0, 2.2, 0], s: [1, 1, 0.82], m: 0.9 });
    // skull buckle
    put(b, sph(2.1, 7, 5), BN, { p: [0, 3.4, 6.5], s: [1, 1.1, 0.7], c2: BND });
    put(b, box(1.7, 1.2, 1.0), BN, { p: [0, 1.7, 6.6] });
    for (sx = -1; sx <= 1; sx += 2) put(b, sph(0.55, 5, 4), GN, { p: [sx * 0.8, 3.6, 7.75], s: [1, 1, 0.5], g: 1.4 });
    // chained grimoire on the left hip
    gm = mat4([10.3, -4.6, -0.6], [0.1, 0.2, 0.2]);
    put(b, box(2.8, 8.6, 6.6), PUD, { par: gm, c2: 0x1c0e36 });
    put(b, box(2.1, 7.8, 6.0), PG, { p: [0, 0, 0.5], par: gm });
    put(b, box(3.0, 8.8, 0.9), PU, { p: [0, 0, -3.2], par: gm });
    put(b, box(3.2, 0.7, 7.0), IR, { p: [0, 1.6, 0], par: gm, m: 1 });
    put(b, box(3.2, 0.7, 7.0), IR, { p: [0, -2.2, 0], par: gm, m: 1 });
    put(b, octa(1.5), GN, { p: [1.5, -0.3, -0.2], s: [0.35, 1.3, 1], par: gm, g: 1.2 });
    put(b, octa(1.5), GN, { p: [-1.5, -0.3, -0.2], s: [0.35, 1.3, 1], par: gm, g: 0.8 });
    for (i = 0; i < 4; i++) put(b, box(3.3, 1.5, 1.5), IR, { p: [0, (i & 1 ? 1 : -1) * 3.7, (i & 2 ? 1 : -1) * 2.7], par: gm, m: 1 });
    for (i = 0; i < 4; i++) put(b, tor(1.15, 0.36, 4, 7), IR, { p: [8.3 + i * 0.55, 1.9 - i * 1.5, -0.5], r: [0, i % 2 ? HP : 0.3, 0.3], m: 1 });
    put(b, tor(8.6, 0.4, 4, 10, PI * 0.42), IRD, { p: [1.5, 1.6, -0.6], r: [HP + 0.42, 0, 0.15], s: [1, 0.86, 1], m: 0.9 });   // chain slung low across the back
    // back of the belt: bone charms, a vial and the team gem
    put(b, cyl(2.3, 2.3, 0.8, 8), IR, { p: [0, 3.5, -6.6], r: [HP, 0, 0], m: 1 });
    put(b, octa(1.7), TC, { p: [0, 3.5, -7.1], s: [1, 1.2, 0.45], g: 0.7 });
    for (i = 0; i < 4; i++) { k = i < 2 ? -1 : 1; a = (i % 2 ? 5.9 : 3.6) * k; put(b, cone(0.75, 4.4 - (i % 2), 5), BN, { p: [a, 0.0, -6.9 + abs(a) * 0.2], r: [PI + 0.12, 0, 0], c2: BND }); }
    put(b, cyl(1.0, 1.25, 3.4, 6), GN, { p: [-7.4, 0.4, -2.8], g: 0.9 });
    put(b, cyl(0.6, 0.6, 1.1, 5), LED, { p: [-7.4, 2.6, -2.8] });
    // robe skirt: 3 swaying rings, violet inner front, green embroidery, ragged hem
    var sk = chain(D, 'sk', 'hips', 0, 1.2, 0, [13, 13, 12.5], 'skirt');
    var sr = [7.4, 10.0, 12.6, 14.8], sc = [BK, 0x2b1e42, 0x201535, BKD];
    for (i = 0; i < 3; i++) {
      put(sk[i], cylO(sr[i], sr[i + 1], 13.2, 14), sc[i], { c2: sc[i + 1], s: [1, 1, 0.9] });
      put(sk[i], cylO(sr[i] + 0.2, sr[i + 1] + 0.2, 13.2, 3, -0.26, 0.52), PU, { c2: PUD, s: [1, 1, 0.9] });
      for (sx = -1; sx <= 1; sx += 2) put(sk[i], cylO(sr[i] + 0.3, sr[i + 1] + 0.3, 13.2, 1, sx * 0.3 - 0.035, 0.07), GN, { s: [1, 1, 0.9], g: 0.45 });
    }
    put(sk[1], cylO(12.45, 12.75, 1.1, 14), GND, { p: [0, -11.2, 0], s: [1, 1, 0.9], g: 0.35 });
    for (i = 0; i < 10; i++) { a = (i + 0.5) / 10 * TAU; put(sk[2], box(1.5, 1.5, 0.4), GN, { p: [sin(a) * 13.9, -6.8, cos(a) * 13.9 * 0.9], r: [0, a, PI / 4], g: 0.7 }); }
    for (i = 0; i < 14; i++) {
      a = (i + 0.5) / 14 * TAU; h = 3.2 + ((i * 7) % 5) * 0.8;
      put(sk[2], cone(2.9, h, 4), i % 3 ? BKD : PUD, { r: [PI, PI / 4, 0], s: [1, 1, 0.22], par: mat4([sin(a) * 14.7, -12.3 - h / 2, cos(a) * 14.7 * 0.9], [0, a, 0]) });
    }
    // ragged cloak tails down the back (split, tattered ends)
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      var ct = chain(D, 'ct' + S, 'chest', sx * 4.9, 12.6, -8.6, [22, 20], 'back', { rest: 0.22, amp: 1.3, stream: 0.42 });
      put(ct[0], panel(8.6, 9.6, 22.4, 3, 2, 1.3), PU, { r: [0, sx * 0.24, 0], c2: PUD });
      put(ct[0], box(0.7, 21, 0.3), GN, { p: [-sx * 3.6, -11, -0.35], r: [0, sx * 0.24, sx * 0.02], g: 0.4 });
      put(ct[1], panel(9.6, 8.2, 20, 4, 2, 1.1, 5.5), PUD, { r: [0, sx * 0.24, 0], c2: 0x180c30 });
      put(ct[1], box(0.7, 15, 0.3), GN, { p: [-sx * 3.9, -7.5, -0.3], r: [0, sx * 0.24, -sx * 0.03], g: 0.4 });
      put(ct[1], octa(1.6), GN, { p: [sx * 0.6, -10, -0.5], s: [1, 1.5, 0.25], g: 0.6 });
    }
    // team tabard strip at the front
    var sa = chain(D, 'sash', 'hips', -2.6, 2.4, 7.0, [11, 10.5], 'front', { amp: 1.0 });
    put(sa[0], panel(4.2, 4.6, 11.4, 2, 1, -0.4), TC, { g: 0.22 });
    put(sa[0], octa(1.2), BN, { p: [0, -6, 0.25], s: [1, 1.5, 0.3] });
    put(sa[1], panel(4.6, 3.6, 10.5, 4, 1, -0.4, 3.2), TC, { g: 0.22 });
    b = B.spine;
    put(b, cyl(6.2, 6.9, 9.4, 10), BK, { p: [0, 4, 0], s: [1, 1, 0.82], c2: BKD });
    for (i = 0; i < 2; i++) put(b, arcRing(6.6 - i * 0.15, 0.55, 8, HP - 1.0, 2.0), BN, { p: [0, 3.2 + i * 3.4, 0.2], s: [1, 1, 0.84] });
    b = B.chest;
    put(b, cyl(7.8, 6.3, 13.4, 10), BK, { p: [0, 6.6, 0], s: [1, 1, 0.8], c2: 0x1b1528 });
    put(b, arcRing(7.0, 0.55, 8, HP - 1.0, 2.0), BN, { p: [0, 2.4, 0.2], s: [1, 1, 0.82] });
    put(b, box(1.1, 9.5, 0.9), BN, { p: [0, 4.6, 5.9], r: [0.1, 0, 0], c2: BND });
    put(b, sph(6.6, 9, 6), PUD, { p: [0, 9.2, -3.6], s: [1.12, 1, 0.92], c2: BKD });   // hunched back
    put(b, cyl(4.4, 11.4, 6.4, 14), PU, { p: [0, 12.5, 0], s: [1, 1, 0.88], c2: PUD });   // ragged mantle
    put(b, ring(11.3, 0.5, 16, 4), GN, { p: [0, 9.7, 0], s: [1, 1, 0.88], g: 0.4 });
    for (i = 0; i < 11; i++) { a = (i + 0.5) / 11 * TAU; h = 3.4 + ((i * 5) % 4) * 0.9; put(b, cone(2.2, h, 4), i % 2 ? PUD : 0x1b1030, { r: [PI, PI / 4, 0], s: [1, 1, 0.3], par: mat4([sin(a) * 11.0, 9.4 - h / 2, cos(a) * 11.0 * 0.88], [0, a, 0]) }); }
    put(b, cyl(2.2, 2.2, 0.8, 8), IR, { p: [0, 11.6, 9.3], r: [HP - 0.55, 0, 0], m: 1 });
    put(b, octa(1.5), GN, { p: [0, 11.7, 9.9], s: [1, 1.2, 0.5], g: 1.2 });
    put(b, cyl(3.0, 3.0, 0.9, 6), IR, { p: [0, 12.2, -9.9], r: [HP + 0.5, 0, 0], m: 1 });   // cloak clasp (team colour) between the tails
    put(b, octa(2.3), TC, { p: [0, 12.2, -10.5], r: [0.5, 0, 0], s: [1, 1.25, 0.4], g: 0.7 });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, cone(1.5, 7.5, 5), BN, { p: [sx * 10.2, 16.0, -0.8], r: [-0.15, 0, -sx * 0.7], c2: BND });
      put(b, cone(1.1, 5.0, 5), BN, { p: [sx * 8.6, 15.4, -4.2], r: [-0.6, 0, -sx * 0.5], c2: BND });
      put(b, cone(1.0, 4.2, 5), BN, { p: [sx * 10.6, 13.4, 2.6], r: [0.4, 0, -sx * 1.0], c2: BND });
    }
    // tall spiked collar (double sided)
    b = bone(D, 'collar', 'chest', 0, 14.2, 0, 1); b.shadow = false;
    put(b, new THREE.CylinderGeometry(9.6, 5.0, 11.5, 10, 1, true, PI * 0.34, PI * 1.32), PUD, { p: [0, 5.6, -0.6], c2: BKD });
    put(b, new THREE.CylinderGeometry(9.8, 9.6, 0.9, 10, 1, true, PI * 0.34, PI * 1.32), GN, { p: [0, 11.3, -0.6], g: 0.45 });
    for (i = 0; i < 7; i++) {
      a = PI * (0.38 + 1.24 * i / 6); h = i % 2 ? 5.0 : 8.0;
      put(b, cone(1.9, h, 4), i % 2 ? PUD : 0x1b1030, { r: [0.42, PI / 4, 0], s: [1, 1, 0.3], par: mat4([sin(a) * 9.7, 11.3 + h * 0.45, cos(a) * 9.7 - 0.6], [0, a, 0]) });
    }
    // head: cowl, horned bone half-mask, glowing eyes
    b = B.head;
    face(b, SK, SKD);
    put(b, box(2.6, 0.35, 0.4), 0x2a1f24, { p: [0, 3.5, 4.55] });
    hood(b, 6.5, 7.3, -0.3, 0.8, BK, BKD, 0x07050b);
    hoodTrim(b, 6.6, 7.3, -0.3, 0.8, GND, 0.5);
    put(b, tor(6.62, 0.38, 4, 10, PI * 0.62), GN, { p: [0, 7.3, -0.3], r: [0, HP, 0], s: [1.08, 1.08, 1], g: 0.4 });   // embroidered spine of the cowl
    put(b, sph(4.95, 10, 5, HP - 1.02, 2.04, PI * 0.2, PI * 0.38), BN, { p: [0, 6.6, 0.9], s: [0.9, 1.08, 0.98], c2: BND });
    put(b, taper(1.2, 3.4, 1.0, 0.45, 0.6), BN, { p: [0, 7.0, 5.55], r: [-0.1, 0, 0] });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, sph(1.15, 6, 4), 0x050408, { p: [sx * 1.75, 7.35, 5.05], s: [1.15, 0.8, 0.5] });
      put(b, sph(0.66, 6, 4), 0x6cf01e, { p: [sx * 1.72, 7.3, 5.4], s: [1.3, 0.75, 0.6], g: 1.5 });
      put(b, box(2.5, 0.6, 0.7), BN, { p: [sx * 1.9, 8.55, 5.1], r: [0, sx * 0.3, -sx * 0.32] });
      put(b, cone(0.42, 1.7, 4), BN, { p: [sx * 0.85, 4.7, 5.05], r: [PI, 0, 0] });
      put(b, cone(0.42, 1.4, 4), BN, { p: [sx * 2.3, 4.9, 4.55], r: [PI, 0, 0] });
      put(b, horn([[sx * 4.0, 10.4, 2.8], [sx * 7.8, 11.8, 2.0], [sx * 10.6, 16.0, 0.6], [sx * 9.4, 21.5, -1.4]], 2.0, 0.2, 8, 6), BN, { c2: BND });
      put(b, sph(2.3, 6, 4), BND, { p: [sx * 4.4, 10.5, 2.6] });
      put(b, cone(0.9, 3.4, 5), BN, { p: [sx * 2.4, 12.6, 4.0], r: [0.5, 0, -sx * 0.3], c2: BND });
    }
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      b = B['arm' + S];
      put(b, sph(3.2, 8, 6), PU, { p: [0, -0.4, 0], c2: PUD });
      put(b, cyl(2.7, 2.4, d.ua, 8), BK, { p: [0, -d.ua / 2, 0], c2: BKD });
      b = B['fore' + S];
      put(b, cyl(2.6, 4.6, d.fa, 10), BK, { p: [0, -d.fa / 2, 0], c2: PUD });
      put(b, cyl(4.7, 4.8, 0.9, 10), GN, { p: [0, -d.fa + 2.2, 0], g: 0.4 });
      for (k = 0; k < 6; k++) { a = (k + 0.5) / 6 * TAU; put(b, cone(2.3, 3.2 + (k % 3), 4), PUD, { r: [PI, PI / 4, 0], s: [1, 1, 0.3], par: mat4([sin(a) * 4.5, -d.fa - 1.0 - (k % 3) * 0.5, cos(a) * 4.5], [0, a, 0]) }); }
      put(b, cyl(4.1, 4.1, 0.3, 10), BKD, { p: [0, -d.fa - 0.3, 0] });
      put(b, cyl(1.7, 1.7, 3, 6), SK, { p: [0, -d.fa - 0.4, 0] });
      b = B['hand' + S]; b.mat = 2; b.shadow = false;
      put(b, sph(2.3, 8, 6), 0x9d86c8, { p: [0, -2.4, 0], s: [0.85, 1.15, 0.7], g: 0.4 });
      put(b, cone(0.6, 3.0, 4), GN, { p: [-sx * 1.7, -2.6, 1.7], r: [PI - 0.5, 0, sx * 0.3], g: 0.8 });
      for (k = -1; k <= 1; k++) put(b, cone(0.55, 3.6, 4), GN, { p: [k * 1.25, -5.6, 0.6], r: [PI - 0.45, 0, k * 0.16], g: 0.8 });
      b = B['leg' + S]; put(b, cyl(3.0, 2.6, d.ul, 6), 0x15121c, { p: [0, -d.ul / 2, 0] });
      b = B['shin' + S];
      put(b, cyl(2.6, 2.2, d.ll, 6), 0x15121c, { p: [0, -d.ll / 2, 0] });
      put(b, cyl(3.1, 2.7, 9, 7), LE, { p: [0, -d.ll + 4.5, 0], c2: LED });
      put(b, ring(3.1, 0.4, 8, 4), BN, { p: [0, -d.ll + 8.6, 0] });
      b = B['foot' + S];
      put(b, box(4.2, 3.2, 6.4), LE, { p: [0, -2.1, 0.6], c2: LED });
      put(b, cone(2.0, 5.6, 6), LE, { p: [0, -2.7, 5.8], r: [HP - 0.2, 0, 0], s: [1, 1, 0.75] });
      put(b, box(4.4, 0.8, 8), LED, { p: [0, -3.7, 1.4] });
    }
    // gnarled staff with a caged soul-flame
    b = bone(D, 'weapon', 'handR', 0, -2.7, 0.4); b.rot = [HP, 0, 0];
    put(b, horn([[0.7, -31, 0.3], [-1.0, -15, 0.8], [0.3, 0, 0], [1.9, 14, -1.0], [-1.7, 27, 0.9], [0.9, 39, -0.5], [0, 47.5, 0]], 1.35, 0.95, 14, 6), WD, { c2: WDD });
    put(b, cyl(1.6, 1.6, 7, 6), LE, { p: [0.3, 0, 0] });
    put(b, sph(1.9, 6, 4), WD, { p: [1.9, 14, -1.0], s: [1, 0.8, 1] });
    put(b, sph(1.8, 6, 4), WD, { p: [-1.7, 27, 0.9], s: [1, 0.8, 1] });
    put(b, horn([[-1.2, 29, 0.8], [-4.8, 32.5, 1.6], [-6.2, 37.5, 0.6], [-5.0, 41, -0.4]], 0.9, 0.12, 5, 5), WD, { c2: WDD });
    put(b, cone(1.4, 4.2, 6), IR, { p: [0.75, -32.5, 0.3], r: [PI, 0, 0], m: 1 });
    put(b, box(0.35, 9.5, 2.8), TC, { p: [1.6, 41.6, 0.6], r: [0, 0.5, -0.16], g: 0.3 });   // team rag knotted under the cage
    put(b, box(0.35, 6.5, 2.2), TC, { p: [1.3, 42.6, -1.0], r: [0, -0.7, 0.2], g: 0.3 });
    put(b, ring(1.5, 0.6, 6, 4), TC, { p: [0.3, 46.2, 0], g: 0.3 });
    put(b, cyl(3.0, 1.5, 2.4, 6), IR, { p: [0, 48.2, 0], m: 1, c2: IRD });
    for (i = 0; i < 5; i++) put(b, horn([[2.4, 48.6, 0], [5.4, 52, 0], [5.6, 57.5, 0], [2.6, 62.5, 0], [0.2, 65, 0]], 0.6, 0.38, 7, 4), IR, { par: mat4([0, 0, 0], [0, i / 5 * TAU, 0]), m: 1 });
    put(b, ring(5.75, 0.42, 10, 4), IR, { p: [0, 54.8, 0], m: 1 });
    put(b, cone(1.0, 6, 5), IR, { p: [0, 67.4, 0], m: 1 });
    put(b, horn([[-1.6, 48, 0], [-7.0, 49, 0.4], [-9.6, 55, 0.2], [-7.4, 61.5, -0.4]], 1.25, 0.15, 7, 5), BN, { c2: BND });   // one bone talon: crooked silhouette
    put(b, horn([[1.6, 48, 0], [5.6, 46.6, -0.3], [8.2, 49.5, -0.2]], 0.9, 0.15, 4, 5), BN, { c2: BND });
    for (i = 0; i < 3; i++) put(b, tor(0.85, 0.28, 4, 6), IR, { p: [5.0, 44.6 - i * 1.3, -0.3], r: [0, i % 2 ? HP : 0, 0], m: 1 });
    put(b, cone(0.8, 3.6, 5), BN, { p: [5.0, 39.6, -0.3], r: [PI, 0, 0], c2: BND });
    b = bone(D, 'flame', 'weapon', 0, 54.6, 0, 2); b.shadow = false;
    put(b, sph(2.7, 8, 6), FL, { p: [0, -0.9, 0], s: [1, 1.15, 1], g: 0.95 });
    put(b, cone(2.45, 6.4, 7), 0x4fae18, { p: [0.3, 3.4, 0], r: [0, 0, 0.08], g: 0.9 });
    put(b, octa(1.9), 0xd9ff9a, { p: [0, 0.2, 2.0], s: [0.6, 1.5, 0.3], g: 1.3 });
    put(b, octa(1.9), 0xd9ff9a, { p: [0, 0.2, -2.0], s: [0.6, 1.5, 0.3], g: 1.3 });
    put(b, octa(0.8), 0xc6ff7a, { p: [2.9, 2.2, 0.8], s: [0.7, 1.6, 0.7], g: 1.4 });
    put(b, octa(0.7), 0xc6ff7a, { p: [-2.4, 3.6, -1.4], s: [0.7, 1.6, 0.7], g: 1.4 });
    put(b, octa(0.6), 0xc6ff7a, { p: [-0.6, 6.6, 2.0], s: [0.7, 1.6, 0.7], g: 1.4 });
    D.drops.push({ bone: 'weapon', hand: 'handR', x: -22, z: -6, yaw: -0.5, y: 1.6 });
    D.sprites.push({ bone: 'flame', p: [0, 0.6, 0], s: 27, col: 0x62e02a, op: 0.42, fx: 1 });
    D.sprites.push({ bone: 'handL', p: [0, -3.4, 0.6], s: 13, col: 0xa27dff, op: 0.34, fx: 1 });
    D.fxBase = 0x9be24a;
    return finalize(D);
  }

  var BUILD = { vanguard: buildVanguard, arcanist: buildArcanist, shade: buildShade, lightwarden: buildLightwarden, ranger: buildRanger, blightcaller: buildBlightcaller };
  var DEFS = {};
  function getDef(cls, team) {
    if (!BUILD[cls]) cls = 'vanguard';
    var key = cls + (team ? 1 : 0);
    if (!DEFS[key]) { DEFS[key] = BUILD[cls](team ? 1 : 0); DEFS[key].cls = cls; }
    return DEFS[key];
  }

  /* ───────────────────────────── pose channels ───────────────────────────── */
  var ROOTP = 0, ROOT = 3, HIPS = 6, SPINE = 9, CHEST = 12, HEAD = 15, ARML = 18, FOREL = 21, HANDL = 24, ARMR = 27, FORER = 30, HANDR = 33,
    LEGL = 36, SHINL = 39, FOOTL = 42, LEGR = 45, SHINR = 48, FOOTR = 51, WPN = 54, OFF = 57, EX = 60 /* draw, glow, ik */, EX2 = 63 /* billow */, NCH = 66;
  var JOINTS = [['root', ROOT], ['hips', HIPS], ['spine', SPINE], ['chest', CHEST], ['head', HEAD], ['armL', ARML], ['foreL', FOREL], ['handL', HANDL],
    ['armR', ARMR], ['foreR', FORER], ['handR', HANDR], ['legL', LEGL], ['shinL', SHINL], ['footL', FOOTL], ['legR', LEGR], ['shinR', SHINR], ['footR', FOOTR],
    ['weapon', WPN], ['#off', OFF]];
  var OFFBONE = { shade: 'weapon2', lightwarden: 'tome', ranger: 'bow' };
  var P = new Float32Array(NCH), R = new Float32Array(NCH), KA = new Float32Array(NCH), KB = new Float32Array(NCH);
  var cd = null, cs = null;   // dims / style of the model being updated
  function mix(A, B, w) { for (var i = 0; i < NCH; i++) A[i] += (B[i] - A[i]) * w; }
  function lerpP(O, A, B, w) { for (var i = 0; i < NCH; i++) O[i] = A[i] + (B[i] - A[i]) * w; }
  function crouch(A, a, w) {
    if (w !== undefined) a *= w;
    A[LEGL] -= a; A[SHINL] += 2 * a; A[FOOTL] -= a; A[LEGR] -= a; A[SHINR] += 2 * a; A[FOOTR] -= a;
    A[ROOTP + 1] -= (cd.ul + cd.ll) * (1 - cos(a));
  }

  /* ───────────────────────────── idle ───────────────────────────── */
  function poseIdle(cls, A, t, ud) {
    A.fill(0);
    var sd = ud.seed, br = sin(t * 1.7 + sd), sw = sin(t * 0.8 + sd * 2), sw2 = sin(t * 0.53 + sd * 3);
    A[ROOTP + 1] = br * 0.3; A[CHEST] = 0.022 * br; A[SPINE] = 0.012 * br; A[HEAD] = -0.02 * br;
    A[ROOTP] = sw * 0.9; A[HIPS + 2] = 0.03 * sw; A[SPINE + 2] = -0.03 * sw; A[HEAD + 1] = 0.13 * sw2;
    A[ARML + 2] = 0.14; A[ARMR + 2] = -0.14; A[FOREL] = -0.25; A[FORER] = -0.25;
    A[LEGL + 2] = 0.05; A[LEGR + 2] = -0.05; A[LEGL + 1] = 0.12; A[LEGR + 1] = -0.12; A[FOOTL + 2] = -0.05; A[FOOTR + 2] = 0.05;
    switch (cls) {
      case 'vanguard':
        A[LEGL + 2] = 0.17; A[LEGR + 2] = -0.17; A[FOOTL + 2] = -0.15; A[FOOTR + 2] = 0.15; A[LEGL + 1] = 0.2; A[LEGR + 1] = -0.32;
        A[LEGL] -= 0.14; A[LEGR] += 0.12; crouch(A, 0.16);
        A[HIPS + 1] = -0.2; A[CHEST + 1] = 0.05; A[HEAD + 1] += 0.15; A[SPINE] += 0.05; A[CHEST] += 0.03 * br;
        A[ARMR] = -0.42 + 0.025 * br; A[ARMR + 2] = -0.2; A[FORER] = -1.2;
        A[WPN] = 0.3 + 0.03 * br; A[WPN + 2] = -0.24;
        A[ARML] = -0.6; A[ARML + 2] = -0.4; A[FOREL] = -1.3; A[EX + 2] = 1;
        break;
      case 'arcanist':
        A[ROOTP + 1] += sin(t * 1.1 + sd) * 0.5;
        A[ARMR] = -0.36; A[ARMR + 2] = -0.22; A[FORER] = -1.14 + 0.02 * br; A[WPN] = 0.05; A[WPN + 2] = 0.1;
        A[ARML] = -0.3 + 0.04 * sw; A[ARML + 2] = 0.24; A[FOREL] = -0.85 + 0.06 * br; A[HANDL] = -0.3; A[HANDL + 2] = 0.2;
        A[HEAD] += 0.04; A[EX2] = 0.25;
        break;
      case 'blightcaller':   // hunched over a planted crooked staff, off-hand curled like a claw
        A[SPINE] += 0.24; A[CHEST] += 0.2; A[HEAD] -= 0.3; A[HEAD + 2] = 0.07; crouch(A, 0.13);
        A[HIPS + 1] = 0.12; A[LEGR] -= 0.08; A[LEGL] += 0.06;
        A[ARMR] = -0.72; A[ARMR + 2] = -0.26; A[FORER] = -1.05 + 0.02 * br; A[WPN] = -0.22; A[WPN + 2] = 0.12;
        A[ARML] = -0.5 + 0.05 * sw; A[ARML + 2] = 0.2; A[FOREL] = -1.25 + 0.08 * sin(t * 2.3 + sd); A[HANDL] = -0.55 + 0.2 * sin(t * 3.1 + sd); A[HANDL + 2] = 0.25;
        A[EX2] = 0.3; A[EX + 1] = 0.08 + 0.08 * sin(t * 2.9 + sd);
        break;
      case 'shade':
        crouch(A, 0.42); A[SPINE] += 0.3; A[CHEST] += 0.14; A[HEAD] -= 0.4;
        A[LEGL] -= 0.26; A[LEGR] += 0.3; A[LEGL + 1] = 0.25; A[LEGR + 1] = -0.4; A[LEGL + 2] = 0.14; A[LEGR + 2] = -0.14; A[FOOTR] += 0.25;
        A[HIPS + 1] = -0.3; A[CHEST + 1] = 0.12; A[HEAD + 1] += 0.18;
        A[ARMR] = -0.55 + 0.03 * br; A[ARMR + 2] = -0.45; A[FORER] = -1.25; A[HANDR] = 0.25; A[WPN + 2] = -0.3;
        A[ARML] = 0.3; A[ARML + 2] = 0.42; A[FOREL] = -1.45 - 0.03 * br; A[HANDL + 1] = 0.5;
        A[ROOTP + 1] += sin(t * 2.3 + sd) * 0.35;
        break;
      case 'lightwarden':
        A[ARMR] = -0.32; A[ARMR + 2] = -0.24; A[FORER] = -1.18 + 0.02 * br; A[WPN + 2] = 0.12; A[WPN] = 0.04;
        A[ARML] = -0.38; A[ARML + 2] = 0.06; A[FOREL] = -1.12 - 0.02 * br; A[HANDL + 1] = -0.25;
        A[HEAD] += 0.06; A[HEAD + 1] *= 0.6; A[EX2] = 0.15;
        break;
      case 'ranger':
        A[HIPS + 1] = -0.22; A[HEAD + 1] += 0.2; A[LEGL] -= 0.1; A[LEGR] += 0.08; A[LEGR + 1] = -0.3; A[HIPS + 2] += 0.04;
        A[ARML] = -0.18; A[ARML + 2] = 0.2; A[FOREL] = -0.62 + 0.03 * br; A[HANDL + 1] = 0.35;
        A[ARMR] = 0.06; A[ARMR + 2] = -0.18; A[FORER] = -0.4;
        break;
    }
  }

  /* ───────────────────────────── run (ph = stride phase, mf/ms = forward/side fraction in the hips frame) ───────────────────────────── */
  function poseRun(cls, A, ph, mf, ms, amp, tw) {
    A.fill(0);
    var s = sin(ph), c = cos(ph), c2 = cos(2 * ph), dir = mf < -0.25 ? -1 : 1, St = cs.stride * amp * (mf < 0 ? 0.75 : 1), K = cs.knee * amp;
    A[LEGL] = -St * s * mf - 0.1; A[LEGR] = St * s * mf - 0.1;
    A[SHINL] = K * (0.2 + 0.8 * max(0, c * dir)); A[SHINR] = K * (0.2 + 0.8 * max(0, -c * dir));
    A[FOOTL] = 0.3 * s * mf - 0.1; A[FOOTR] = -0.3 * s * mf - 0.1;
    A[LEGL + 2] = 0.55 * St * ms * s + 0.04; A[LEGR + 2] = -0.55 * St * ms * s - 0.04;
    A[ROOTP + 1] = cs.bounce * amp * (c2 * 0.5 - 0.5);
    A[ROOT] = cs.lean * (mf > 0 ? mf : mf * 0.3) * amp; A[ROOT + 2] = -0.12 * ms;
    A[HIPS + 1] = -0.1 * s * mf + tw; A[SPINE + 1] = 0.07 * s * mf - tw * 0.5; A[CHEST + 1] = 0.13 * s * mf - tw * 0.5; A[HEAD + 1] = -0.1 * s * mf;
    A[HEAD] = -cs.lean * 0.6 * max(0, mf); A[HIPS + 2] = 0.04 * s;
    var aa = cs.arm * amp;
    A[ARML] = aa * s * mf; A[ARML + 2] = 0.16; A[FOREL] = -0.95 - 0.25 * s * mf;
    A[ARMR] = -aa * s * mf; A[ARMR + 2] = -0.16; A[FORER] = -0.95 + 0.25 * s * mf;
    crouch(A, 0.1);
    switch (cls) {
      case 'vanguard':
        A[ARMR] = -0.3 + 0.08 * c2; A[ARMR + 2] = -0.28; A[FORER] = -1.3; A[WPN] = -0.42 + 0.07 * s; A[WPN + 2] = -0.1;
        A[ARML] = -0.6; A[ARML + 2] = -0.4; A[FOREL] = -1.3; A[EX + 2] = 1; A[CHEST + 1] *= 0.6;
        break;
      case 'arcanist':
        A[ARMR] = -0.42; A[ARMR + 2] = -0.22; A[FORER] = -1.08 + 0.06 * c2; A[WPN] = 0.22; A[WPN + 2] = 0.08;
        A[ARML] = 0.3 * s * mf - 0.05; A[ARML + 2] = 0.3; A[FOREL] = -0.8; A[EX2] = 0.5;
        break;
      case 'blightcaller':   // hunched scuttle, staff carried upright, claw trailing
        A[SPINE] += 0.2; A[CHEST] += 0.14; A[HEAD] -= 0.24;
        A[ARMR] = -0.7; A[ARMR + 2] = -0.24; A[FORER] = -1.0 + 0.06 * c2; A[WPN] = -0.18; A[WPN + 2] = 0.1;
        A[ARML] = 0.35 + 0.22 * s * mf; A[ARML + 2] = 0.34; A[FOREL] = -0.75; A[HANDL] = -0.5; A[EX2] = 0.6;
        break;
      case 'shade':
        A[ARML] = 0.95 + 0.07 * s; A[ARML + 2] = 0.42; A[FOREL] = -0.35; A[HANDL] = -0.9; A[ARMR] = -0.25 - 0.1 * s; A[ARMR + 2] = 0.1; A[FORER] = -1.75; A[HANDR] = 0.5; A[WPN + 2] = -0.5;
        A[HEAD] = -0.45; A[SPINE] += 0.12; crouch(A, 0.12);
        break;
      case 'lightwarden':
        A[ARMR] = -0.36; A[ARMR + 2] = -0.24; A[FORER] = -1.12 + 0.05 * c2; A[WPN + 2] = 0.1; A[WPN] = 0.12;
        A[ARML] = -0.22; A[ARML + 2] = -0.08; A[FOREL] = -1.6; A[HANDL + 1] = -0.4; A[EX2] = 0.4;
        break;
      case 'ranger':
        A[ARML] = -0.15 + 0.2 * s * mf; A[ARML + 2] = 0.22; A[FOREL] = -0.9; A[HANDL + 1] = 0.5;
        break;
    }
  }

  /* ───────────────────────────── actions ───────────────────────────── */
  function rangerAim(A, legW, draw) {
    var yaw = -1.2;
    A[ROOT + 1] += yaw * legW; A[SPINE + 1] = yaw * (1 - legW) * 0.5; A[CHEST + 1] = yaw * (1 - legW) * 0.5; A[HEAD + 1] = -yaw * 0.9; A[HEAD] = 0; A[HEAD + 2] = 0.06;
    A[SPINE] = 0; A[CHEST] = 0; A[ROOT] *= 0.3; A[HIPS + 1] = 0;
    A[ARML] = 0; A[ARML + 1] = -(HP + yaw); A[ARML + 2] = HP - 0.04; A[FOREL] = -0.05; A[HANDL] = 0; A[HANDL + 1] = HP; A[HANDL + 2] = 0; A[OFF] = 0; A[OFF + 1] = 0; A[OFF + 2] = 0;
    A[ARMR] = -1.45; A[ARMR + 1] = 0; A[ARMR + 2] = -1.05; A[FORER] = -2.2; A[HANDR] = 0;
    A[LEGL + 2] += 0.16 * legW; A[LEGR + 2] -= 0.16 * legW; A[LEGL] *= 1 - legW * 0.7; A[LEGR] *= 1 - legW * 0.7;
    A[EX] = draw; A[EX + 2] = 1;
  }
  function rangerShot(A, p, legW, ud) {
    var up = seg(p, 0, 0.2), dr = p < 0.6 ? eOut((p - 0.16) / 0.42) : 0, rel = seg(p, 0.6, 0.72), down = 1 - seg(p, 0.76, 1);
    KA.set(A); rangerAim(KA, legW, dr);
    if (p >= 0.6) {
      KA[EX + 2] = 0; KA[ARMR] = -1.45; KA[ARMR + 2] = lerp(-1.05, -1.3, rel); KA[FORER] = lerp(-2.2, -1.5, rel);
      KA[EX] = -0.07 * sin((p - 0.6) * 70) * Math.exp(-(p - 0.6) * 14);
    }
    mix(A, KA, up * down);
    ud.arrowOn = p > 0.06 && p < 0.6;
  }
  function casterThrust(cls, K, legW) {     // staff / mace thrust toward the target
    K[ARMR] = -1.5; K[ARMR + 2] = -0.1; K[FORER] = -0.22; K[HANDR] = cls === 'arcanist' ? 0.95 : 0.75; K[WPN] = 0; K[WPN + 2] = 0;
    K[CHEST + 1] = 0.36; K[SPINE + 1] = 0.12; K[SPINE] = 0.14; K[HEAD + 1] = -0.4; K[ROOTP + 2] += 3 * legW;
    if (cls === 'arcanist') { K[ARML] = 0.5; K[ARML + 2] = 0.5; K[FOREL] = -0.5; }
    K[EX + 1] = 1; K[EX2] = 0.8;
  }
  function actAttack(cls, A, p, legW, ud) {
    var w, rec, r, l, lw, i, b0, b1, b2, b3, b4, b5, cy;
    switch (cls) {
      case 'vanguard':
        KA.set(A); KB.set(A);
        KA[ROOT] -= 0.1; KA[SPINE] = -0.16; KA[SPINE + 1] = -0.25; KA[CHEST + 1] = -0.5; KA[HEAD + 1] = 0.55; KA[HEAD] = 0.05;
        KA[ARMR] = -2.5; KA[ARMR + 2] = -0.4; KA[FORER] = -1.25; KA[HANDR] = -0.15; KA[WPN] = 0; KA[WPN + 2] = 0;
        KA[ROOTP + 2] -= 3 * legW; KA[ROOTP + 1] += 1.2; KA[EX + 2] = 1;
        KB[ROOT] += 0.16; KB[SPINE] = 0.34; KB[SPINE + 1] = 0.25; KB[CHEST + 1] = 0.5; KB[HEAD + 1] = -0.5; KB[HEAD] = -0.4;
        KB[ARMR] = -0.7; KB[ARMR + 2] = 0.35; KB[FORER] = -0.2; KB[HANDR] = 1.15; KB[WPN] = 0.1; KB[WPN + 2] = 0;
        KB[ROOTP + 2] += 5 * legW; crouch(KB, 0.26, legW); KB[LEGL] -= 0.35 * legW; KB[LEGR] += 0.3 * legW; KB[EX + 2] = 1;
        if (p < 0.32) mix(A, KA, eOut(p / 0.32));
        else if (p < 0.58) lerpP(A, KA, KB, Math.pow((p - 0.32) / 0.26, 1.5));
        else mix(A, KB, 1 - smooth((p - 0.64) / 0.36));
        break;
      case 'shade':
        rec = 1 - seg(p, 0.78, 1); w = seg(p, 0, 0.1) * rec; r = seg(p, 0.1, 0.38); l = seg(p, 0.42, 0.7); lw = seg(p, 0.14, 0.42) * rec;
        b0 = A[ARML]; b1 = A[ARML + 1]; b2 = A[ARML + 2]; b3 = A[FOREL]; b4 = A[HANDL]; b5 = A[HANDL + 1];
        KA.set(A);
        KA[ARMR] = lerp(-1.25, -1.35, r); KA[ARMR + 2] = lerp(-1.1, 0.7, r); KA[FORER] = lerp(-1.0, -0.3, r); KA[HANDR] = 0.2 + 0.4 * r; KA[WPN + 2] = 0;
        cy = lerp(lerp(-0.5, 0.6, r), -0.6, l);
        KA[CHEST + 1] = cy; KA[SPINE + 1] = cy * 0.4; KA[HEAD + 1] = -cy * 0.8; KA[SPINE] += 0.1; KA[HIPS + 1] = 0;
        KA[ROOTP + 2] += 11 * legW; crouch(KA, 0.14, legW); KA[LEGL] -= 0.3 * legW; KA[LEGR] += 0.3 * legW;
        mix(A, KA, w);
        A[ARML] = lerp(b0, -1.3, lw); A[ARML + 1] = b1 * (1 - lw); A[ARML + 2] = lerp(b2, lerp(1.0, -0.75, l), lw); A[FOREL] = lerp(b3, lerp(-1.3, -0.45, l), lw);
        A[HANDL] = lerp(b4, 0, lw); A[HANDL + 1] = lerp(b5, 0, lw);
        break;
      case 'ranger':
        rangerShot(A, p, legW, ud); break;
      case 'blightcaller':   // lunging jab with the caged flame
        KA.set(A); casterThrust('arcanist', KA, legW);
        KA[SPINE] = 0.3; KA[CHEST] = 0.08; KA[HEAD] = -0.26; KA[HANDR] = 0.8; KA[ARML] = 0.6; KA[ARML + 2] = 0.55; KA[FOREL] = -0.9; KA[HANDL] = -0.6; crouch(KA, 0.12, legW);
        w = p < 0.3 ? eOut(p / 0.3) : 1 - smooth((p - 0.38) / 0.62);
        mix(A, KA, w); break;
      default:   // arcanist / lightwarden: weapon thrust
        KA.set(A); casterThrust(cls, KA, legW);
        w = p < 0.3 ? eOut(p / 0.3) : 1 - smooth((p - 0.38) / 0.62);
        mix(A, KA, w);
    }
  }
  function actCastHold(cls, A, k, ct, legW, t, ud) {   // k = cast progress 0..1, ct = seconds into the cast
    var up = smooth(ct / 0.28), tr = sin(t * 27) * 0.012;
    switch (cls) {
      case 'arcanist':
        KA.set(A);
        KA[ARMR] = -2.3; KA[ARMR + 2] = -0.32; KA[FORER] = -0.45; KA[HANDR] = 1.12; KA[WPN] = 0; KA[WPN + 2] = 0.05;
        KA[ARML] = -1.35 + tr; KA[ARML + 2] = 0.22 + tr; KA[FOREL] = -0.5; KA[HANDL] = -0.6; KA[HANDL + 2] = 0;
        KA[SPINE] = -0.12; KA[HEAD] = -0.12; KA[ROOT] *= 0.4; KA[ROOTP + 1] += 1.5 + sin(t * 5) * 0.4; KA[CHEST + 1] = -0.1;
        KA[EX + 1] = 0.35 + 0.65 * k; KA[EX2] = 1;
        if (k > 0.86) { KB.set(KA); casterThrust(cls, KB, legW); mix(KA, KB, smooth((k - 0.86) / 0.14) * 0.85); }
        mix(A, KA, up); break;
      case 'blightcaller':   // staff thrust high with the soul-flame flaring; off-hand claws forward at the victim
        KA.set(A);
        KA[ARMR] = -2.55; KA[ARMR + 2] = -0.42; KA[FORER] = -0.35 + tr; KA[HANDR] = 0.9; KA[WPN] = 0; KA[WPN + 2] = 0.12;
        KA[ARML] = -1.25 + 0.06 * sin(t * 7); KA[ARML + 2] = -0.12 + tr; KA[FOREL] = -0.45 + 0.1 * sin(t * 9.5); KA[HANDL] = -0.75 + 0.25 * sin(t * 13); KA[HANDL + 1] = 0.3; KA[HANDL + 2] = 0;
        KA[SPINE] = 0.2; KA[CHEST] = 0.1; KA[CHEST + 1] = -0.22; KA[HEAD] = -0.22; KA[HEAD + 1] = 0.18; KA[ROOT] *= 0.4; crouch(KA, 0.16, legW);
        KA[EX + 1] = 0.4 + 0.6 * k + 0.08 * sin(t * 19); KA[EX2] = 1;
        if (k > 0.88) { KB.set(KA); casterThrust('arcanist', KB, legW); KB[SPINE] = 0.3; mix(KA, KB, smooth((k - 0.88) / 0.12) * 0.8); }
        mix(A, KA, up); break;
      case 'lightwarden':
        KA.set(A);
        KA[ARML] = -0.95; KA[ARML + 2] = -0.12; KA[FOREL] = -1.0; KA[HANDL] = 0.35; KA[HANDL + 1] = -0.15;
        KA[ARMR] = -2.55; KA[ARMR + 2] = -0.5; KA[FORER] = -0.25 + tr; KA[HANDR] = 1.2; KA[WPN] = 0; KA[WPN + 2] = 0;
        KA[HEAD] = lerp(0.24, -0.22, seg(k, 0.55, 0.9)); KA[HEAD + 1] = 0.1; KA[SPINE] = -0.06; KA[ROOT] *= 0.4; KA[ROOTP + 1] += 1.2 * k + sin(t * 4) * 0.3;
        KA[EX + 1] = 0.3 + 0.7 * k; KA[EX2] = 0.9;
        mix(A, KA, up); break;
      case 'ranger':
        KA.set(A); rangerAim(KA, legW, eOut(ct / 0.45));
        KA[ARML + 2] += tr; KA[EX] += tr * 1.5; KA[EX + 1] = k; crouch(KA, 0.08, legW);
        mix(A, KA, up); ud.arrowOn = true; break;
      case 'shade':   // channelled focus: blades crossed
        KA.set(A); KA[ARMR] = -1.3; KA[ARMR + 2] = 0.5; KA[FORER] = -1.3; KA[ARML] = -1.3; KA[ARML + 2] = -0.5; KA[FOREL] = -1.3; KA[HEAD] += 0.2;
        mix(A, KA, up); break;
      default:        // vanguard: sword raised, gathering strength
        KA.set(A); KA[ARMR] = -2.2 + tr; KA[ARMR + 2] = -0.3; KA[FORER] = -0.7; KA[HANDR] = 0.3; KA[WPN] = 0; KA[SPINE] = -0.1; KA[EX + 2] = 1;
        mix(A, KA, up);
    }
  }
  function actCastInstant(cls, A, p, legW, ud) {   // p = 0..1 over ≈0.35 s
    var w = p < 0.35 ? eOut(p / 0.35) : 1 - smooth((p - 0.45) / 0.55);
    switch (cls) {
      case 'vanguard':    // war cry: blade thrust skyward
        KA.set(A); KA[ARMR] = -2.75; KA[ARMR + 2] = -0.3; KA[FORER] = -0.25; KA[HANDR] = 0.55; KA[WPN] = 0; KA[WPN + 2] = 0;
        KA[SPINE] = -0.18; KA[HEAD] = -0.3; KA[ROOT] -= 0.06; KA[ARML] = -0.3; KA[ARML + 2] = 0.7; KA[FOREL] = -1.2; KA[EX + 2] = 0; crouch(KA, 0.12, legW);
        mix(A, KA, w); break;
      case 'shade':       // quick cross-blade flourish
        KA.set(A); KA[ARMR] = -1.35; KA[ARMR + 2] = 0.55; KA[FORER] = -1.35; KA[HANDR] = 0.3; KA[ARML] = -1.35; KA[ARML + 1] = 0; KA[ARML + 2] = -0.55; KA[FOREL] = -1.35;
        KA[SPINE] += 0.12; KA[HEAD] += 0.25; crouch(KA, 0.2, legW);
        mix(A, KA, w); break;
      case 'ranger':
        rangerShot(A, p, legW, ud); break;
      case 'lightwarden': // blessing: mace swept up, tome offered
        KA.set(A); KA[ARMR] = -1.95; KA[ARMR + 2] = -0.25; KA[FORER] = -0.4; KA[HANDR] = 0.75; KA[WPN] = 0; KA[WPN + 2] = 0;
        KA[ARML] = -0.8; KA[FOREL] = -1.05; KA[HANDL] = 0.3; KA[SPINE] = -0.06; KA[HEAD] = -0.12; KA[CHEST + 1] = 0.15; KA[EX + 1] = 1; KA[EX2] = 0.8;
        mix(A, KA, w); break;
      case 'blightcaller': // hex: off-hand rakes forward like a claw, staff snapped upright
        KA.set(A); KA[ARML] = -1.55; KA[ARML + 2] = -0.2; KA[FOREL] = -0.35; KA[HANDL] = -0.9; KA[HANDL + 1] = 0.3; KA[HANDL + 2] = 0;
        KA[ARMR] = -1.0; KA[ARMR + 2] = -0.4; KA[FORER] = -1.2; KA[HANDR] = 0.5; KA[WPN] = 0;
        KA[CHEST + 1] = -0.4; KA[SPINE + 1] = -0.12; KA[HEAD + 1] = 0.42; KA[SPINE] = 0.26; KA[HEAD] = -0.2;
        KA[ROOTP + 2] += 2.5 * legW; crouch(KA, 0.14, legW); KA[EX + 1] = 1; KA[EX2] = 0.8;
        mix(A, KA, w); break;
      default:            // arcanist: sharp off-hand flick + staff snap
        KA.set(A); KA[ARML] = -1.5; KA[ARML + 2] = -0.05; KA[FOREL] = -0.15; KA[HANDL] = -0.7;
        KA[ARMR] = -0.7; KA[ARMR + 2] = -0.35; KA[FORER] = -1.25; KA[HANDR] = 0.35; KA[CHEST + 1] = -0.32; KA[SPINE + 1] = -0.1; KA[HEAD + 1] = 0.35; KA[SPINE] = 0.1;
        KA[ROOTP + 2] += 2 * legW; KA[EX + 1] = 1; KA[EX2] = 0.8;
        mix(A, KA, w);
    }
  }
  function actHit(cls, A, at, legW) {
    var p = sat(at / 0.38), e = p < 0.3 ? smooth(p / 0.3) : 1 - smooth((p - 0.3) / 0.7);
    A[ROOT] -= 0.15 * e; A[SPINE] -= 0.2 * e; A[HEAD] += 0.28 * e; A[ROOTP + 2] -= 4.5 * e * legW; A[CHEST + 1] += 0.28 * e; A[HEAD + 2] += 0.12 * e;
    A[ARML + 2] += 0.35 * e; A[ARMR + 2] -= 0.3 * e; A[ARML] += 0.2 * e; crouch(A, 0.16 * e, legW);
  }
  function actStun(cls, A, t, ud) {
    var sd = ud.seed;
    KA.fill(0); crouch(KA, 0.3);
    KA[SPINE] = 0.36; KA[CHEST] = 0.2; KA[HEAD] = 0.5; KA[HEAD + 2] = 0.3 * sin(t * 2.6 + sd); KA[HEAD + 1] = 0.22 * sin(t * 1.7 + sd);
    KA[ROOT + 2] = 0.075 * sin(t * 2.1 + sd); KA[ROOT] = 0.055 * cos(t * 2.1 + sd); KA[ROOTP] = 2.2 * sin(t * 2.1 + sd);
    KA[LEGL + 2] = 0.12; KA[LEGR + 2] = -0.12; KA[LEGL + 1] = 0.15; KA[LEGR + 1] = -0.15;
    KA[ARML] = 0.06; KA[ARML + 2] = 0.14 + 0.04 * sin(t * 2.1 + sd); KA[FOREL] = -0.28; KA[ARMR] = 0.1; KA[ARMR + 2] = -0.16 + 0.04 * sin(t * 2.1 + sd); KA[FORER] = -0.32;
    KA[HANDR] = 1.0; KA[WPN + 2] = 0.2;
    if (cls === 'ranger') { KA[FOREL] = -0.2; KA[HANDL + 1] = 0.4; }
    if (cls === 'lightwarden') { KA[FOREL] = -0.7; }
    if (cls === 'shade') { KA[HANDL] = -0.6; }
    if (cls === 'blightcaller') { KA[SPINE] = 0.48; KA[HANDL] = -0.5; KA[FOREL] = -0.5; }
    A.set(KA);
  }
  function actDead(cls, A, at, ud) {
    var a = eOut(at / 0.28), fall = eIn((at - 0.12) / 0.46), q = at - 0.58, settle = q > 0 ? sin(min(1, q / 0.22) * PI) * Math.exp(-q * 5) : 0, side = ud.seed > 3.1 ? 1 : -1;
    KA.fill(0);
    crouch(KA, 0.75 * a * (1 - fall) + 0.1 * fall);
    KA[ROOT] = -HP * fall + 0.2 * a * (1 - fall) + 0.06 * settle; KA[ROOT + 2] = side * 0.05 * fall;
    KA[ROOTP + 1] += cs.back * fall + 1.5 * settle; KA[ROOTP + 2] = -5 * fall;
    KA[SPINE] = 0.25 * a * (1 - fall) - 0.04 * fall; KA[HEAD] = 0.4 * a * (1 - fall) - 0.2 * fall; KA[HEAD + 1] = side * 0.6 * fall; KA[HEAD + 2] = side * 0.15 * fall;
    KA[ARML] = -0.2 * fall; KA[ARML + 2] = 0.25 + (side > 0 ? 0.6 : 1.05) * fall; KA[FOREL] = -0.5;
    KA[ARMR] = -0.1 * fall; KA[ARMR + 2] = -0.25 - (side > 0 ? 1.05 : 0.6) * fall; KA[FORER] = -0.4;
    KA[LEGL] -= 0.38 * fall; KA[SHINL] += 0.75 * fall; KA[FOOTL] -= 0.3 * fall; KA[LEGL + 2] = 0.2 * fall;
    KA[LEGR + 2] = -0.26 * fall; KA[LEGR + 1] = -0.45 * fall; KA[FOOTR] -= 0.55 * fall;
    A.set(KA);
  }

  /* ───────────────────────────── cloth secondary motion ───────────────────────────── */
  function updateCloth(ud, A, dt, t, fN, sN, yawRate, runW, dead, ph) {
    var chains = ud.def.chains, st = ud.cloth, ci, c, o, n, i, node, tx, tz, a, b, z, zb, fl, w, x, k, steps, h, j;
    var pitchH = A[ROOT] + A[HIPS], pitchC = pitchH + A[SPINE] + A[CHEST], billow = A[EX2];
    yawRate = clamp(yawRate, -8, 8);
    for (ci = 0; ci < chains.length; ci++) {
      c = chains[ci]; o = ci * 6; n = c.names.length;
      var pitch = (c.kind === 'skirt' || ud.chainHip[ci]) ? pitchH : pitchC;
      tz = -sN * 0.45 - yawRate * 0.045;
      if (dead) { tx = c.kind === 'skirt' ? 0 : (c.kind === 'front' ? -0.02 : 0.05); tz = 0; }
      else if (c.kind === 'back') { tx = max(c.rest - pitch * 0.9 + 0.95 * c.stream * fN + billow * 0.1, 0.04 - max(0, pitch) * 0.9); }
      else if (c.kind === 'front') { tx = min(-pitch * 0.9 - runW * (0.2 + 0.16 * abs(sin(ph))) + min(0, fN) * 0.5, 0.03); tz *= 0.5; }
      else if (c.kind === 'skirt') { tx = clamp(-pitch * 0.6 + fN * 0.13, -0.3, 0.3); tz = clamp(-sN * 0.12 - yawRate * 0.012, -0.2, 0.2); }
      else { tx = max(c.rest - pitch * 0.5 + 1.1 * c.stream * max(0, fN) + abs(sN) * 0.4 + billow * 0.15, 0.06); tz = -sN * 0.8 - yawRate * 0.07; }
      steps = dt > 0.02 ? 2 : 1; h = dt / steps;
      for (j = 0; j < steps; j++) {
        st[o + 1] += ((tx - st[o]) * 75 - st[o + 1] * 9.5) * h; st[o] += st[o + 1] * h;
        st[o + 4] += ((tz - st[o + 3]) * 60 - st[o + 4] * 8) * h; st[o + 3] += st[o + 4] * h;
      }
      k = min(1, dt * 7); st[o + 2] += (st[o] - st[o + 2]) * k; st[o + 5] += (st[o + 3] - st[o + 5]) * k;
      a = st[o]; b = st[o + 2]; z = st[o + 3]; zb = st[o + 5];
      fl = dead ? 0 : c.amp * (0.03 + 0.1 * runW * min(1, abs(fN) + abs(sN)) + 0.07 * billow);
      w = 2.1 + 5.2 * runW + 2.5 * billow;
      for (i = 0; i < n; i++) {
        node = ud.chainNodes[ci][i]; k = n > 1 ? i / (n - 1) : 0;
        if (c.kind === 'skirt') {
          x = a * (i === 0 ? 1 : 0.4) + fl * 0.6 * sin(t * w - i * 1.2 + c.ph) + runW * 0.04 * sin(2 * ph - i);
          node.rotation.set(x, 0, z * (i === 0 ? 1 : 0.4) + fl * 0.5 * sin(t * w * 0.8 - i * 1.1 + c.ph * 2));
        } else {
          x = (i === 0 ? a : (b - a) * 0.55 + (c.kind === 'front' ? a * 0.1 : c.kind === 'stream' ? a * 0.05 : -max(0, a - c.rest) * 0.24)) + fl * (0.5 + k) * sin(t * w - i * 1.1 + c.ph);
          node.rotation.set(x, 0, (i === 0 ? z : (zb - z) * 0.5 + z * 0.15) + fl * 0.6 * sin(t * w * 0.83 - i * 0.9 + c.ph * 2));
        }
      }
    }
  }

  /* ───────────────────────────── two-bone IK (off-hand on the hilt / draw hand on the string) ───────────────────────────── */
  var _t = new THREE.Vector3(), _s = new THREE.Vector3(), _d = new THREE.Vector3(), _pole = new THREE.Vector3(), _ax = new THREE.Vector3(),
    _ud = new THREE.Vector3(), _el = new THREE.Vector3(), _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion(),
    _DOWN = new THREE.Vector3(0, -1, 0), _p1 = new THREE.Vector3(), _p2 = new THREE.Vector3(), _s1 = new THREE.Vector3(), _mA = new THREE.Matrix4(), _mB = new THREE.Matrix4();
  function solveIK(ud, w) {
    var ik = ud.def.ik, arm = ud.n['arm' + ik.side], fore = ud.n['fore' + ik.side], chest = ud.n.chest, d = ud.def.dims;
    var a = d.ua, b = d.fa + 2.8, L, cosA, A;
    _t.setFromMatrixPosition(ud.n[ik.target].matrixWorld); chest.worldToLocal(_t);
    _s.copy(arm.position); _d.subVectors(_t, _s); L = _d.length(); if (L < 1e-3) return;
    _d.multiplyScalar(1 / L); L = clamp(L, abs(a - b) + 0.6, a + b - 0.08);
    cosA = clamp((a * a + L * L - b * b) / (2 * a * L), -1, 1); A = Math.acos(cosA);
    if (ik.side === 'L') _pole.set(0.55, -0.75, -0.35); else _pole.set(-0.35, 0.9, 0.05);
    _ax.crossVectors(_d, _pole); if (_ax.lengthSq() < 1e-6) _ax.set(1, 0, 0); _ax.normalize();
    _ud.copy(_d).applyAxisAngle(_ax, A);
    _q1.setFromUnitVectors(_DOWN, _ud);
    _el.copy(_ud).multiplyScalar(a).add(_s);
    _t.copy(_d).multiplyScalar(L).add(_s).sub(_el).normalize();
    _q2.copy(_q1).invert(); _t.applyQuaternion(_q2);
    _q3.setFromUnitVectors(_DOWN, _t);
    arm.quaternion.slerp(_q1, w); fore.quaternion.slerp(_q3, w);
  }
  function applyDrops(ud, model, k) {
    var dr = ud.def.drops, i, cfg, node, hand, bn;
    for (i = 0; i < dr.length; i++) {
      cfg = dr[i]; node = ud.n[cfg.bone]; hand = ud.n[cfg.hand]; bn = ud.def.by[cfg.bone];
      node.position.set(bn.pos[0], bn.pos[1], bn.pos[2]); node.scale.set(1, 1, 1);
      if (k <= 0) continue;
      node.updateMatrix(); _mA.multiplyMatrices(hand.matrixWorld, node.matrix); _mA.decompose(_p1, _q1, _s1);
      _p2.set(cfg.x, cfg.y, cfg.z).applyMatrix4(model.matrixWorld);
      _mB.copy(model.matrixWorld).decompose(_t, _q2, _s); _q2.multiply(cfg.q);
      _p1.lerp(_p2, k); _p1.y += sin(k * PI) * 5; _q1.slerp(_q2, k);
      _mA.compose(_p1, _q1, _s1); _mB.copy(hand.matrixWorld).invert(); _mA.premultiply(_mB);
      _mA.decompose(node.position, node.quaternion, node.scale);
    }
  }

  /* ───────────────────────────── public API ───────────────────────────── */
  var COLS = {}, _tc = new THREE.Color();
  function colOf(str) { var c = COLS[str]; if (!c) { c = COLS[str] = new THREE.Color(str || '#ffffff'); c.convertSRGBToLinear(); } return c; }
  var SOCK = {
    vanguard: [0, 42, 0], arcanist: [0, 55.5, 0], shade: [0, 16, 0], lightwarden: [0, 33, 0], ranger: [0.9, 0.4, 26], blightcaller: [0, 54.6, 0]
  };
  var seedN = 0;

  function create(cls, team) {
    var def = getDef(cls, team), model = new THREE.Group(), root = new THREE.Group(), i, j, b, o, s, sm;
    cls = def.cls; model.name = 'char:' + cls; model.add(root);
    var uFlash = { value: 0 };
    var mats = [makeMat(uFlash, THREE.FrontSide), makeMat(uFlash, THREE.DoubleSide), makeMat(uFlash, THREE.FrontSide)];
    var n = { root: root }, meshes = [];
    for (i = 0; i < def.bones.length; i++) {
      b = def.bones[i];
      if (b.geo) { o = new THREE.Mesh(b.geo, mats[b.mat]); o.castShadow = b.shadow; o.receiveShadow = true; meshes.push(o); }
      else o = new THREE.Object3D();
      o.name = b.name; if (b.name === 'head' && def.sty.head) o.scale.setScalar(def.sty.head);
      o.position.set(b.pos[0], b.pos[1], b.pos[2]); o.rotation.set(b.rot[0], b.rot[1], b.rot[2]);
      (b.parent ? n[b.parent] : root).add(o); n[b.name] = o;
    }
    var sprites = [];
    for (i = 0; i < def.sprites.length; i++) {
      s = def.sprites[i];
      sm = new THREE.SpriteMaterial({ map: getGlowTex(), color: s.col, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: s.op, fog: false });
      o = new THREE.Sprite(sm); o.position.set(s.p[0], s.p[1], s.p[2]); o.scale.set(s.s, s.s, 1); o.renderOrder = 2; n[s.bone].add(o);
      sprites.push(o);
    }
    var jn = [], jb = [], nm;
    for (i = 0; i < JOINTS.length; i++) {
      nm = JOINTS[i][0] === '#off' ? OFFBONE[cls] : JOINTS[i][0];
      jn.push(nm && n[nm] ? n[nm] : null); jb.push(nm && def.by[nm] ? def.by[nm].rot : ZERO);
    }
    var chainNodes = [], chainHip = [];
    for (i = 0; i < def.chains.length; i++) {
      chainNodes.push(def.chains[i].names.map(function (k) { return n[k]; }));
      chainHip.push(def.by[def.chains[i].names[0]].parent === 'hips');
    }
    for (i = 0; i < def.drops.length; i++) if (!def.drops[i].q) {
      b = def.drops[i]; _E.set(b.flat === 2 ? 0 : (b.flat ? 0 : HP), b.yaw, b.flat === 1 ? HP : 0, 'YXZ'); b.q = new THREE.Quaternion().setFromEuler(_E); _E.order = 'XYZ';
    }
    // sockets (world positions readable by VFX / UI)
    var sk = {}, so;
    function sock(name, parent, x, y, z) { so = new THREE.Object3D(); so.name = 'socket:' + name; so.position.set(x, y, z); parent.add(so); sk[name] = so; }
    sock('head', n.head, 0, 7, 0); sock('chest', n.chest, 0, def.dims.chest * 0.5, 0); sock('handR', n.handR, 0, -2.8, 0); sock('handL', n.handL, 0, -2.8, 0);
    sock('weapon', n.weapon || n.bow, SOCK[cls][0], SOCK[cls][1], SOCK[cls][2]);
    model.userData.sockets = sk;
    model.userData.c3d = {
      def: def, cls: cls, team: team ? 1 : 0, n: n, jn: jn, jb: jb, mats: mats, meshes: meshes, sprites: sprites, uFlash: uFlash,
      chainNodes: chainNodes, chainHip: chainHip, cloth: new Float32Array(def.chains.length * 6),
      from: new Float32Array(NCH), last: new Float32Array(NCH), bt: 1, bd: 0.12, act: 'none', actT: 0, lastAnimT: 0,
      yaw: 0, init: false, runW: 0, amp: 1, phase: 0, mf: 1, ms: 0, tw: 0, seed: (seedN++ * 2.399) % TAU, spin: 0, glow: 0, deadK: 0,
      fxCol: new THREE.Color(def.fxBase || 0xffffff).convertSRGBToLinear(), alpha: 1, transp: false, arrowOn: false, tint: new THREE.Color(def.fxBase || 0xffffff).convertSRGBToLinear(), dropped: false
    };
    model.userData.cls = cls; model.userData.height = def.dims.hipH + 3 + def.dims.spine + def.dims.chest + def.dims.neck + 14;
    return model;
  }

  function update(model, u, dt, t, opts) {
    var ud = model && model.userData.c3d; if (!ud || !u) return;
    var def = ud.def, cls = ud.cls, n = ud.n, i, w, k, node, jb;
    cd = def.dims; cs = def.sty;
    dt = clamp(dt || 0, 0, 0.1); t = t || 0;
    var alpha = opts && opts.alpha !== undefined ? opts.alpha : 1, preview = !!(opts && opts.preview);
    var vx = u.vx || 0, vy = u.vy || 0, speed = sqrt(vx * vx + vy * vy);
    var dead = u.anim === 'dead' || u.alive === false, anim = dead ? 'dead' : (u.anim || 'idle');
    var animT = typeof u.animT === 'number' ? u.animT : ud.actT, casting = !!u.cast;
    var hasAim = typeof u.aim === 'number';

    // ── action state
    var act = 'none';
    if (dead) act = 'dead';
    else if (anim === 'stun') act = 'stun';
    else if (anim === 'hit') act = animT < 0.4 ? 'hit' : 'none';
    else if (anim === 'attack') act = animT <= (u.attackDur || 0.4) ? 'attack' : 'none';
    else if (casting) act = 'cast';
    else if (anim === 'cast') act = animT < 0.36 ? 'casti' : 'none';
    if (act !== ud.act || ((act === 'attack' || act === 'casti' || act === 'hit') && animT < ud.lastAnimT - 0.03)) {
      ud.from.set(ud.last); ud.bt = 0; ud.actT = 0;
      ud.bd = !ud.init ? 0 : (act === 'attack' || act === 'casti') ? 0.07 : act === 'hit' ? 0.06 : act === 'dead' ? 0.1 : 0.14;
      ud.act = act;
    }
    ud.lastAnimT = animT; ud.actT += dt;
    var acting = act === 'attack' || act === 'cast' || act === 'casti';

    // ── facing (sim angle; model.rotation.y = π/2 − yaw)
    var yawT = ud.yaw;
    if (!dead && act !== 'stun') {
      if (acting && hasAim) yawT = u.aim;
      else if (typeof u.faceYaw === 'number') yawT = u.faceYaw;
      else if (speed > 30) yawT = Math.atan2(vy, vx);
      else if (hasAim && u.target && u.target.alive !== false) yawT = u.aim;
      else if (!ud.init) yawT = hasAim ? u.aim : (u.dir === -1 ? PI : 0);
    } else if (!ud.init) yawT = hasAim ? u.aim : 0;
    if (!ud.init) ud.yaw = yawT;
    var dy = yawT - ud.yaw; dy -= Math.round(dy / TAU) * TAU;
    var step = dy * (1 - Math.exp(-dt * 16)), lim = 12 * dt; step = clamp(step, -lim, lim);
    if (abs(dy) < 1e-4) step = dy;
    // the player's own character follows the camera 1:1 (no turn smoothing) unless it is mid attack/cast toward a target
    if (u.isPlayer && typeof u.faceYaw === 'number' && yawT === u.faceYaw) step = dy;
    ud.yaw += step;
    var yawRate = dt > 0 ? clamp(step / dt, -12, 12) : 0;
    if (!preview) { model.position.set(u.x || 0, u.z || 0, u.y || 0); model.rotation.y = HP - ud.yaw; }

    // ── locomotion
    var cy = cos(ud.yaw), sy = sin(ud.yaw), f = vx * cy + vy * sy, s = vx * sy - vy * cy;
    var moving = speed > 30 && !dead && act !== 'stun';
    ud.runW = clamp(ud.runW + (moving ? dt : -dt) / 0.14, 0, 1);
    if (!ud.init) ud.runW = moving ? 1 : 0;
    if (moving) ud.amp += (clamp(speed / 215, 0.45, 1.12) - ud.amp) * (ud.init ? min(1, dt * 8) : 1);
    var runW = smooth(ud.runW), legW = 1 - runW, amp = ud.amp;
    if (moving) {
      var rel = Math.atan2(s, f), back = abs(rel) > HP * 1.02, tw = clamp(back ? rel - (rel > 0 ? PI : -PI) : rel, -0.8, 0.8) * 0.7;
      k = ud.init ? min(1, dt * 11) : 1;
      ud.tw += (tw - ud.tw) * k; ud.mf += (cos(rel - ud.tw) - ud.mf) * k; ud.ms += (sin(rel - ud.tw) - ud.ms) * k;
      ud.phase += dt * speed / (4 * (cd.ul + cd.ll) * sin(cs.stride * amp) * 0.92) * TAU;
      if (ud.phase > TAU * 64) ud.phase -= TAU * 64;
    }
    ud.arrowOn = false;

    // ── pose
    poseIdle(cls, P, t, ud);
    if (runW > 0) { poseRun(cls, R, ud.phase, ud.mf, ud.ms, amp, ud.tw); mix(P, R, runW); }
    switch (act) {
      case 'attack': actAttack(cls, P, sat(animT / (u.attackDur || 0.4)), legW, ud); break;
      case 'cast': actCastHold(cls, P, u.cast.dur > 0 ? sat(u.cast.t / u.cast.dur) : 1, u.cast.t || 0, legW, t, ud); break;
      case 'casti': actCastInstant(cls, P, sat(animT / 0.35), legW, ud); break;
      case 'hit': actHit(cls, P, animT, legW); break;
      case 'stun': actStun(cls, P, t, ud); break;
      case 'dead': actDead(cls, P, animT, ud); break;
    }
    if (ud.bt < ud.bd) {
      ud.bt += dt; w = smooth(ud.bt / ud.bd);
      if (w < 1) { var fr = ud.from; for (i = 0; i < NCH; i++) P[i] = fr[i] + (P[i] - fr[i]) * w; }
    }
    ud.last.set(P);

    // ── apply to the rig
    n.root.position.set(P[ROOTP], P[ROOTP + 1], P[ROOTP + 2]);
    for (i = 0; i < JOINTS.length; i++) {
      node = ud.jn[i]; if (!node) continue; jb = ud.jb[i]; k = JOINTS[i][1];
      node.rotation.set(jb[0] + P[k], jb[1] + P[k + 1], jb[2] + P[k + 2]);
    }
    if (n.padL) {
      n.padL.rotation.set(clamp(P[ARML] * 0.3, -0.75, 0.3), 0, clamp(P[ARML + 2] * 0.4, -0.2, 0.5));
      n.padR.rotation.set(clamp(P[ARMR] * 0.3, -0.75, 0.3), 0, clamp(P[ARMR + 2] * 0.4, -0.5, 0.2));
    }
    var glow = P[EX + 1], draw = P[EX], ikW = sat(P[EX + 2]);
    var deadK = ud.deadK = clamp(ud.deadK + (dead ? dt : -dt) / 0.5, 0, 1);

    // bow string / nock / arrow
    if (def.bow) {
      var D = draw * def.bow.pull, ang = Math.atan2(D, def.bow.tipY), len = sqrt(D * D + def.bow.tipY * def.bow.tipY);
      n.strT.rotation.x = ang; n.strT.scale.y = len; n.strB.rotation.x = -ang; n.strB.scale.y = len;
      n.nock.position.z = def.bow.z - D; n.arrow.position.z = def.bow.z - D;
      n.arrow.visible = ud.arrowOn;
    }
    // class fx: crystal, halo, tint, sprites
    if (casting && G.ABILITIES && G.ABILITIES[u.cast.ab]) _tc.copy(colOf(G.ABILITIES[u.cast.ab].color)); else _tc.copy(ud.fxCol);
    ud.tint.lerp(_tc, min(1, dt * 10));
    var fxu = ud.mats[2].userData.u, life = 1 - deadK;
    fxu.uTint.value.set(ud.tint.r, ud.tint.g, ud.tint.b, casting ? sat(glow * 1.1) : 0);
    fxu.uGlow.value = (1 + glow * 1.3) * (0.15 + 0.85 * life);
    ud.mats[0].userData.u.uGlow.value = ud.mats[1].userData.u.uGlow.value = 0.2 + 0.8 * life;
    if (n.crystal) {
      ud.spin += dt * (0.9 + glow * 5);
      n.crystal.rotation.y = ud.spin; n.crystal.position.y = 55.5 + sin(t * 2.2 + ud.seed) * 1.1 * life + glow * 1.5; k = 1 + glow * 0.28; n.crystal.scale.set(k, k, k);
    }
    if (n.flame) {   // caged soul-flame: flickers, bobs, flares with casts, gutters out on death
      ud.spin += dt * (1.6 + glow * 6);
      k = (1 + 0.1 * sin(t * 13 + ud.seed) + 0.07 * sin(t * 23.7 + ud.seed * 2)) * (1 + glow * 0.45) * (0.3 + 0.7 * life);
      n.flame.rotation.y = ud.spin; n.flame.position.y = def.by.flame.pos[1] + sin(t * 3.1 + ud.seed) * 0.8 * life + glow * 1.2;
      n.flame.scale.set(k, k * (1 + 0.14 * sin(t * 17.3 + ud.seed) + glow * 0.35), k);
    }
    if (n.halo) {
      ud.spin += dt * (0.35 + glow * 2.2) * life;
      n.halo.rotation.z = ud.spin; n.halo.position.y = 8.6 + sin(t * 1.3 + ud.seed) * 0.5 * life; k = 1 + glow * 0.12; n.halo.scale.set(k, k, 1);
    }
    for (i = 0; i < ud.sprites.length; i++) {
      var sp = ud.sprites[i], sc = def.sprites[i], op;
      if (sc.fx === 2) { op = glow * 0.5; k = sc.s * (0.6 + glow * 0.7); }
      else if (sc.fx) { op = sc.op * (1 + glow * 0.45); k = sc.s * (1 + glow * 0.7); sp.material.color.setHex(sc.col).lerp(_tc.copy(ud.tint).convertLinearToSRGB(), casting ? sat(glow) * 0.8 : 0); }
      else { op = sc.op * (0.85 + 0.15 * sin(t * 7 + ud.seed)); k = sc.s; }
      op *= life * alpha; sp.material.opacity = op; sp.visible = op > 0.01; sp.scale.set(k, k, 1);
    }

    // cloth
    updateCloth(ud, P, dt, t, clamp(f / 230, -1.2, 1.4) * (moving ? 1 : 0.3), clamp(s / 230, -1.2, 1.2) * (moving ? 1 : 0.3), yawRate, runW, dead, ud.phase);

    // IK + dropped weapons need world matrices
    var needIK = def.ik && ikW > 0.01 && !dead, drop = dead ? seg(animT, 0.08, 0.5) : 0;
    if (needIK || drop > 0 || ud.dropped) {
      if (drop > 0 || ud.dropped) applyDrops(ud, model, 0);
      model.updateMatrixWorld(true);
      if (needIK) solveIK(ud, ikW);
      if (drop > 0) applyDrops(ud, model, drop);
      ud.dropped = drop > 0;
    }

    // hit flash + stealth alpha
    ud.uFlash.value = sat(u.flash || 0);
    if (alpha !== ud.alpha) {
      var tr = alpha < 0.999;
      for (i = 0; i < 3; i++) {
        ud.mats[i].opacity = alpha;
        if (tr !== ud.transp) { ud.mats[i].transparent = tr; ud.mats[i].needsUpdate = true; }   // depthWrite stays on: ghostly shell, no x-ray of inner layers
      }
      if (tr !== ud.transp) for (i = 0; i < ud.meshes.length; i++) ud.meshes[i].castShadow = !tr && def.by[ud.meshes[i].name].shadow;
      ud.transp = tr; ud.alpha = alpha;
    }
    ud.init = true;
  }

  function dispose(model) {
    var ud = model && model.userData.c3d, i; if (!ud) return;
    if (model.parent) model.parent.remove(model);
    for (i = 0; i < ud.mats.length; i++) ud.mats[i].dispose();
    for (i = 0; i < ud.sprites.length; i++) ud.sprites[i].material.dispose();
    model.userData.c3d = null;   // geometries are shared per class/team and stay cached
  }
  function stats(model) {
    var m = 0, tr = 0;
    model.traverse(function (o) { if (o.isMesh) { m++; tr += o.geometry.attributes.position.count / 3; } else if (o.isSprite) { m++; tr += 2; } });
    return { meshes: m, triangles: tr };
  }

  G.Chars3D = { create: create, update: update, dispose: dispose, stats: stats };
})();
