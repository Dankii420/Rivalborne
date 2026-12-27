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

  /* ───────────────────────────── HD part kit (vanguard / shade / ranger) ───────────────────────────── */
  // surface of revolution from a profile [r,y, r,y, …] given bottom → top; sm > 0 = spline-smoothed with that many steps
  function pkLathe(pts, n, sm) {
    var v = [], i; for (i = 0; i < pts.length; i += 2) v.push(new THREE.Vector2(pts[i], pts[i + 1]));
    if (sm) v = new THREE.SplineCurve(v).getPoints(sm);
    for (i = 0; i < v.length; i++) if (v[i].x < 0.01) v[i].x = 0.01;
    return new THREE.LatheGeometry(v, n || 12);
  }
  // shaped limb segment hanging from y=0 to -h; rs = radii top → bottom (muscle / plate profile)
  function pkLimb(h, rs, n, sm) {
    var pts = [], i, m = rs.length - 1;
    for (i = m; i >= 0; i--) pts.push(rs[i], -h * i / m);
    return pkLathe(pts, n || 12, sm === undefined ? 8 : sm);
  }
  // ring of studs around the y axis.  o: {a0, arc, m, g, par}
  function pkRivets(b, n, R, y, zs, r, col, o) {
    o = o || NOOPT; var a0 = o.a0 || 0, arc = o.arc === undefined ? TAU : o.arc, i, an;
    for (i = 0; i < n; i++) { an = a0 + arc * (arc === TAU ? i / n : (n > 1 ? i / (n - 1) : 0)); put(b, octa(r), col, { p: [sin(an) * R, y, cos(an) * R * zs], m: o.m, g: o.g, par: o.par }); }
  }
  // closed fist around a grip that runs along local z through (0, gy, gz): cuff, back of hand, four curled fingers, knuckles, thumb
  function pkGrip(b, sx, col, colD, o) {
    o = o || NOOPT; var s = o.s || 1, m = o.m || 0, gy = o.gy === undefined ? -2.8 : o.gy, gz = o.gz === undefined ? 0.3 : o.gz, cr = o.cr || 2.4 * s, th = o.th || col, i, z;
    put(b, pkLathe([0.01, -1.1 * s, cr * 0.86, -1.1 * s, cr, 0.1, cr * 0.94, 1.0 * s, 0.01, 1.0 * s], 10), colD, { m: m });
    put(b, sph(1, 8, 6), col, { p: [sx * 1.25 * s, gy * 0.62, gz], s: [1.3 * s, 2.3 * s, 2.5 * s], m: m });
    for (i = 0; i < 4; i++) {
      z = gz + (i - 1.5) * 1.22 * s;
      put(b, tor(1.42 * s, 0.6 * s, 4, 8), col, { p: [0, gy, z], m: m });
      put(b, octa(0.7 * s), o.k || colD, { p: [sx * 1.95 * s, gy + 0.55 * s, z], m: m });
    }
    put(b, cyl(0.62 * s, 0.5 * s, 2.9 * s, 6), th, { p: [-sx * 0.9 * s, gy + 1.75 * s, gz + 0.9 * s], r: [HP - 0.35, 0, 0], m: m });
    put(b, sph(0.55 * s, 5, 4), th, { p: [-sx * 0.9 * s, gy + 1.25 * s, gz + 2.3 * s], m: m });
  }
  // soft boot foot on a foot bone: heel, instep, toe cap, shaped sole.  gy = ground height (negative), w = half width
  function pkBoot(f, col, colD, sole, gy, w) {
    w = w || 2.3;
    put(f, sph(w * 1.08, 10, 7), col, { p: [0, gy + w * 1.08 + 0.55, -0.9], s: [1, 1, 1.12], c2: colD });
    put(f, horn([[0, gy + w + 0.9, -0.2], [0, gy + w * 0.92 + 0.6, 3.0], [0, gy + w * 0.7 + 0.6, 6.0]], w * 1.0, w * 0.8, 6, 10), col, {});
    put(f, sph(w * 0.84, 10, 6), col, { p: [0, gy + w * 0.62 + 0.6, 6.3], s: [1.02, 0.74, 1.3], c2: colD });
    put(f, ext([-w * 0.92, -3.2, w * 0.92, -3.2, w * 1.1, 0.5, w * 1.08, 5.6, w * 0.62, 8.6, -w * 0.62, 8.6, -w * 1.08, 5.6, -w * 1.1, 0.5], 0.75, 0.2), sole, { p: [0, gy + 0.5, 0], r: [HP, 0, 0] });
    put(f, pkLathe([w * 1.1, -0.9, w * 1.24, 0.2, w * 1.18, 1.2], 10), colD, {});
  }

  /* ═════════════════════════════ VANGUARD ═════════════════════════════ */
  function buildVanguard(team) {
    var TC = teamHex(team);
    var ST = 0x97a2b3, SD = 0x596272, SL = 0xc9d2de, GD = 0xe9b44c, GDD = 0xa87a2a, CR = 0xb5281e, CRD = 0x6e130e, LE = 0x4a3426, LED = 0x2a1c14,
      HN = 0xeadfc4, HND = 0x8f7c58, FUR = 0x5a4532, FURD = 0x2c2017, FURL = 0x75593d, GLW = 0xffc94d, BLK = 0x0b0b0e, MAIL = 0x3d434e, MAILD = 0x2a2f38;
    var D = newDef({ ul: 21, ll: 19.5, fh: 5, spine: 9, chest: 19, neck: 1.5, shW: 14.5, legX: 6.5, ua: 15, fa: 14 });
    var B = skeleton(D), d = D.dims, i, j, sx, S, b, k, a, par, w0, w1, c;
    D.sty = { stride: 0.72, knee: 1.15, lean: 0.2, bounce: 1.7, arm: 0.5, back: 11, run: 1, head: 1.08 };
    // hips: fauld, mail skirt, studded belt, tassets
    b = B.hips;
    put(b, pkLathe([0.01, -5, 8.4, -4.4, 9.6, -2, 10.6, 1.5, 10.5, 4], 16), SD, { s: [1, 1, 0.76], m: 0.8 });
    put(b, cylO(10.7, 11.7, 6, 14), MAIL, { p: [0, 0.5, 0], s: [1, 1, 0.71], c2: MAILD });
    for (i = 0; i < 12; i++) { a = (i + 0.5) / 12 * TAU; put(b, cone(3.0, 2.8, 4), MAILD, { r: [PI, 0, 0], s: [1, 1, 0.3], par: mat4([sin(a) * 11.6, -6.5, cos(a) * 11.6 * 0.71], [0, a, 0]), flat: true }); }
    put(b, cyl(11.4, 11.4, 3.2, 16), LE, { p: [0, 5, 0], s: [1, 1, 0.78] });
    put(b, ring(11.5, 0.42, 16, 3), GDD, { p: [0, 6.5, 0], s: [1, 1, 0.78], m: 1 });
    put(b, ring(11.5, 0.42, 16, 3), GDD, { p: [0, 3.5, 0], s: [1, 1, 0.78], m: 1 });
    pkRivets(b, 14, 11.6, 5, 0.78, 0.55, GD, { m: 1, a0: TAU / 28 });
    put(b, box(6.4, 5.4, 1.2), GDD, { p: [0, 5, 8.5], m: 1 });
    put(b, box(5.0, 4.0, 1.4), GD, { p: [0, 5, 8.9], m: 1 });
    put(b, octa(1.7), TC, { p: [0, 5, 9.7], s: [1, 1.2, 0.6], g: 0.8 });
    put(b, box(4.6, 5.4, 3.2), LE, { p: [-9.0, 2.2, 5.0], r: [0, -0.7, 0], c2: LED });
    put(b, box(4.9, 2.0, 3.5), LED, { p: [-9.0, 4.2, 5.0], r: [0, -0.7, 0] });
    put(b, octa(0.6), GD, { p: [-10.2, 3.5, 6.5], m: 1 });
    put(b, taper(14, 10, 2, 1.15, 1), SD, { p: [0, -3.5, -7.4], r: [0.12, 0, 0], m: 0.8 });
    put(b, taper(11, 5, 2.2, 1.12, 1), ST, { p: [0, -0.4, -7.9], r: [0.12, 0, 0], m: 1 });
    put(b, box(14.5, 1.4, 2.3), GD, { p: [0, -8.2, -8.0], m: 1 });
    for (i = -2; i <= 2; i++) put(b, octa(0.6), GD, { p: [i * 2.9, -5.8, -8.5], m: 1 });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, taper(2.6, 5.5, 10, 1, 1.1), SD, { p: [sx * 10.9, 1.4, 0], r: [0, 0, sx * 0.1], m: 0.9 });
      put(b, taper(2.4, 12, 8.6, 1, 1.25), ST, { p: [sx * 11.4, -4, 0], r: [0, 0, sx * 0.22], m: 1, c2: SD });
      put(b, taper(1.0, 9.5, 1.5, 1, 1), SL, { p: [sx * 12.5, -4.4, 0], r: [0, 0, sx * 0.22], m: 1 });
      put(b, box(2.9, 1.5, 9.0), GD, { p: [sx * 12.6, -9.6, 0], r: [0, 0, sx * 0.22], m: 1 });
      put(b, box(2.8, 0.8, 11.0), GDD, { p: [sx * 11.1, 1.2, 0], r: [0, 0, sx * 0.22], m: 1 });
      for (j = -1; j <= 1; j += 2) { put(b, octa(0.62), GD, { p: [sx * 12.3, -1.2, j * 3.6], m: 1 }); put(b, octa(0.55), GD, { p: [sx * 13.6, -7.6, j * 3.0], m: 1 }); }
      // front tasset over the thigh
      put(b, taper(6.6, 8.6, 1.5, 1.12, 1), ST, { p: [sx * 8.6, -3.2, 6.6], r: [-0.08, sx * 0.62, 0], m: 1, c2: SD });
      put(b, box(6.2, 1.1, 1.8), GD, { p: [sx * 8.6, -7.3, 6.7], r: [-0.08, sx * 0.62, 0], m: 1 });
      put(b, octa(0.6), GD, { p: [sx * 8.9, -0.6, 7.6], m: 1 });
    }
    // spine: articulated lames, plackart keel, back lames
    b = B.spine;
    put(b, cyl(9.7, 10.3, 5, 16), SD, { p: [0, 2.2, 0], s: [1, 1, 0.78], m: 0.9 });
    put(b, cyl(10.6, 9.9, 4.8, 16), ST, { p: [0, 6.6, 0], s: [1, 1, 0.8], m: 1, c2: SD });
    put(b, ring(10.5, 0.5, 16, 4), GD, { p: [0, 4.4, 0], s: [1, 1, 0.8], m: 1 });
    put(b, ring(10.2, 0.4, 16, 4), SL, { p: [0, 0.3, 0], s: [1, 1, 0.78], m: 1 });
    pkRivets(b, 7, 10.65, 6.9, 0.8, 0.5, GD, { m: 1, a0: -1.05, arc: 2.1 });
    put(b, taper(1.4, 8.6, 1.2, 0.8, 1), SL, { p: [0, 4.6, 8.3], m: 1 });
    for (i = 0; i < 3; i++) put(b, taper(5.4, 2.6, 1.3, 0.8, 1), i % 2 ? SD : ST, { p: [0, 1.5 + i * 2.7, -8.1], m: 1 });
    // chest: breastplate, pec roundels, gorget, fur mantle
    b = B.chest;
    put(b, sph(1, 18, 10), ST, { p: [0, 9.3, 0.4], s: [14.6, 11.4, 10.6], m: 1, c2: SD });
    put(b, cyl(13.0, 12.5, 2.2, 18), GD, { p: [0, 3.4, 0.4], s: [1, 1, 0.76], m: 1 });
    pkRivets(b, 10, 13.1, 3.4, 0.76, 0.5, GDD, { m: 1, par: mat4([0, 0, 0.4]) });
    put(b, ext([0, -5.5, 4.2, 0, 0, 5.5, -4.2, 0], 1.0, 0.4), GD, { p: [0, 10.5, 10.9], m: 1 });
    put(b, octa(2.0), TC, { p: [0, 10.5, 11.6], s: [1, 1.3, 0.6], g: 0.7 });
    put(b, taper(1.6, 9, 1.4, 0.6, 1), SL, { p: [0, 5.2, 9.9], r: [0.32, 0, 0], m: 1 });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, ext([0, -2.4, 1.7, 0, 0, 2.4, -1.7, 0], 0.5, 0.2), GD, { p: [sx * 7.0, 9.4, 9.45], r: [0.05, sx * 0.5, 0], m: 1 });
      put(b, box(0.8, 5.6, 0.5), GDD, { p: [sx * 10.4, 8.4, 7.3], r: [0.05, sx * 0.85, sx * 0.25], m: 1 });
      // shoulder-blade plates (peek out beside the cape)
      put(b, sph(1, 8, 5), SD, { p: [sx * 7.4, 9.5, -6.2], s: [5.6, 6.4, 3.6], m: 1 });
    }
    put(b, cyl(7.8, 10.6, 2.6, 14), ST, { p: [0, 16.4, 0], s: [1, 1, 0.9], m: 1 });
    put(b, cyl(6.6, 8.8, 4.2, 14), SD, { p: [0, 18.6, 0], m: 0.9 });
    put(b, ring(6.9, 0.8, 14), GD, { p: [0, 20.4, 0], m: 1 });
    for (i = 0; i < 11; i++) {   // fur mantle across the shoulders (back-heavy)
      k = (i - 5) / 5;
      put(b, sph(4.3, 6, 4), i % 2 ? FUR : FURL, { p: [k * 12.2, 17.5 - abs(k) * 2.0, -7.2 + abs(k) * 3.6], s: [1.0, 0.82, 1], c2: FURD, flat: true });
      if (i % 2 === 0) put(b, cone(2.1, 5.6, 4), FURD, { p: [k * 11.6, 13.4 - abs(k) * 1.2, -10.0 + abs(k) * 3.0], r: [PI + 0.4, 0, k * 0.5], c2: FUR, flat: true });
      if (i % 2) put(b, sph(3.4, 6, 4), FUR, { p: [k * 10.5, 15.0 - abs(k), -9.0 + abs(k) * 2.5], c2: FURD, flat: true });
      else put(b, cone(1.5, 4.4, 4), FURL, { p: [k * 9.5, 20.2 - abs(k) * 1.5, -6.6 + abs(k) * 2], r: [-0.9, 0, -k * 0.5], c2: FUR, flat: true });
    }
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, sph(3.6, 6, 4), FUR, { p: [sx * 8.5, 17.6, 5.2], s: [1.2, 0.7, 1], c2: FURD, flat: true });
      put(b, cone(1.5, 4.2, 4), FURD, { p: [sx * 9.2, 15.4, 6.6], r: [PI - 0.3, 0, sx * 0.3], c2: FUR, flat: true });
      put(b, cyl(2.3, 2.3, 1.1, 10), GD, { p: [sx * 7.4, 15.4, 8.4], r: [HP - 0.35, 0, 0], m: 1 });
    }
    put(b, box(13.5, 1.1, 0.9), GD, { p: [0, 15.3, 9.3], m: 1 });
    // layered pauldrons (their own bones: follow the arm partially)
    var PL = [[1.5, 1.4, 0.32, 8.6, 1.1, 0.86, 1.18, ST, 0.31, 0.95, 0.9], [5.4, -1.6, 0.78, 7.6, 1.05, 0.8, 1.12, SD, 0.7, 0.71, 0.85], [7.4, -5.2, 1.1, 6.5, 1, 0.8, 1.06, ST, 0.89, 0.45, 0.8]];
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      b = bone(D, 'pad' + S, 'chest', sx * d.shW, d.chest - 1.5, 0);
      for (j = 0; j < 3; j++) {
        k = PL[j];
        put(b, dome(k[3], 12, 4), k[7], { p: [sx * k[0], k[1], 0], r: [0, 0, -sx * k[2]], s: [k[4], k[5], k[6]], m: 1, c2: j ? undefined : SD });
        put(b, dome(k[3] * 1.04, 12, 3), GD, { p: [sx * k[0] - sx * k[8] * k[10], k[1] - k[9] * k[10], 0], r: [0, 0, -sx * k[2]], s: [k[4], k[5], k[6]], m: 1 });
        if (!j) put(b, cyl(k[3] * 1.045, k[3] * 1.045, 0.5, 12), MAIL, { p: [sx * k[0] - sx * k[8] * 0.7, k[1] - k[9] * 0.7, 0], r: [0, 0, -sx * k[2]], s: [k[4] * 0.98, 1, k[6] * 0.98] });
        par = mat4([sx * k[0], k[1], 0], [0, 0, -sx * k[2]], [k[4], k[5], k[6]]);
        for (a = 0; a < 5; a++) { c = sx * (0.45 + a * 0.56); put(b, octa(0.48), GDD, { p: [sin(c) * k[3] * 0.95, k[3] * 0.36, cos(c) * k[3] * 0.95], par: par, m: 1 }); }
      }
      put(b, tor(8.3, 0.5, 3, 10, PI), SL, { p: [sx * 1.5, 1.4, 0], r: [0, HP, -sx * 0.32], s: [1.0, 0.9, 1.1], m: 1 });   // medial ridge over the top lame
      put(b, horn([[sx * 2.9, 6.2, 0], [sx * 4.0, 9.0, 0], [sx * 5.8, 12.2, 0.4], [sx * 6.6, 14.6, 1.0]], 2.3, 0.2, 5, 7), HN, { c2: HND });
      put(b, cyl(2.5, 2.9, 1.6, 8), GD, { p: [sx * 2.9, 6.5, 0], r: [0, 0, -sx * 0.42], m: 1 });
      put(b, cyl(2.7, 2.7, 1.0, 10), TC, { p: [sx * 9.6, 0.6, 0], r: [0, 0, HP - sx * 0.78], g: 0.45 });
      put(b, ring(2.9, 0.5, 10, 4), GD, { p: [sx * 9.6, 0.6, 0], r: [0, 0, HP - sx * 0.78], m: 1 });
    }
    // great helm: lathed skull, bulged visor, breaths, horns, crest
    b = B.head;
    put(b, cyl(4.2, 4.8, 3.2, 10), MAIL, { p: [0, 0.2, 0] });
    put(b, pkLathe([6.9, 1.7, 7.15, 4.5, 7.1, 8, 6.85, 11, 6.2, 13.6, 4.8, 15.6, 2.6, 16.8, 0.01, 17.2], 16, 10), ST, { m: 1, c2: SD });
    put(b, cyl(7.5, 6.5, 3.0, 16), SD, { p: [0, 2.4, 0], m: 0.9 });
    put(b, ring(7.5, 0.45, 14, 3), GD, { p: [0, 1.1, 0], m: 1 });
    put(b, ring(7.05, 0.75, 16, 4), GD, { p: [0, 10.6, 0], m: 1 });
    pkRivets(b, 10, 7.2, 11.6, 1, 0.5, GD, { m: 1, a0: TAU / 24 });
    put(b, tor(6.5, 0.85, 4, 12, PI), GD, { p: [0, 12.2, 0], r: [0, HP, 0], s: [1.04, 0.8, 1], m: 1 });
    put(b, box(9.6, 2.3, 1.6), BLK, { p: [0, 8.3, 6.35] });
    put(b, sph(1, 12, 6), SL, { p: [0, 4.3, 3.4], s: [5.9, 3.6, 5.5], m: 1, c2: SD });                      // bevor / lower visor bulge
    put(b, tor(5.55, 0.5, 3, 8, PI), GD, { p: [0, 4.3, 3.4], r: [0, -HP, -HP], s: [0.66, 1, 1], m: 1 });    // keel
    put(b, box(10.2, 0.9, 1.5), SD, { p: [0, 9.75, 6.5], m: 1 });
    put(b, box(10.0, 0.8, 1.4), SD, { p: [0, 6.95, 6.75], m: 1 });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, box(2.9, 1.15, 0.5), GLW, { p: [sx * 2.2, 8.3, 7.0], r: [0, sx * 0.3, -sx * 0.16], g: 1.6 });
      for (i = 0; i < 3; i++) { k = 1.7 + i * 1.15; put(b, box(0.5, 2.5, 0.6), BLK, { p: [sx * k, 4.1, 3.4 + 5.5 * sqrt(1 - k * k / 34.8 - 0.004) + 0.02], r: [0, sx * k * 0.17, 0] }); }
      put(b, horn([[sx * 6, 10.2, 0], [sx * 10.2, 11.2, 0.6], [sx * 13.2, 15, 1.8], [sx * 12.6, 21.5, 3.6]], 2.7, 0.25, 10, 7), HN, { c2: HND });
      put(b, sph(3.1, 8, 5), GD, { p: [sx * 6.3, 10.2, 0], m: 1 });
      put(b, cyl(0.8, 0.8, 0.7, 6), GD, { p: [sx * 6.0, 6.4, 4.0], r: [HP, 0, -sx * 0.9], m: 1 });
      put(b, taper(1.0, 7.4, 4.6, 1, 0.7), SD, { p: [sx * 6.9, 5.4, 1.2], m: 1 });                            // cheek plate
    }
    put(b, taper(1.3, 4.6, 1.6, 0.7, 1), GD, { p: [0, 9.4, 6.95], m: 1 });
    for (i = -1; i <= 1; i++) put(b, horn([[i * 0.5, 14.6, -1], [i * 1.3, 15.6 - abs(i) * 0.8, -5.5], [i * 2.0, 10.8, -10 + abs(i)], [i * 2.4, 3.2 + abs(i) * 2, -11.8 + abs(i)]], 2.3 - abs(i) * 0.5, 0.6, 6, 5), i ? 0x9c2219 : CR, { c2: CRD, flat: true });
    put(b, cyl(1.6, 2.2, 2.2, 8), GD, { p: [0, 16.0, -0.8], r: [-0.3, 0, 0], m: 1 });
    put(b, taper(9, 4.6, 2, 1.25, 1), SD, { p: [0, 1.6, -6.6], r: [-0.3, 0, 0], m: 0.9 });
    put(b, box(10.6, 1.0, 2.3), GD, { p: [0, -0.4, -7.2], r: [-0.3, 0, 0], m: 1 });
    // limbs
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      b = B['arm' + S];
      put(b, pkLimb(d.ua, [4.3, 4.5, 4.1, 3.9], 10, 0), MAIL, { c2: MAILD });
      put(b, pkLimb(7.8, [4.7, 5.15, 5.0, 4.6], 12, 5), ST, { p: [0, -4.7, 0], m: 1, c2: SD });
      put(b, ring(4.9, 0.5, 12, 3), GD, { p: [0, -5.0, 0], m: 1 });
      put(b, taper(1.1, 6.6, 1.2, 1, 1), SL, { p: [sx * 4.75, -8.6, 0], m: 1 });
      b = B['fore' + S];
      put(b, sph(4.6, 10, 6), ST, { m: 1 });
      put(b, cyl(2.6, 2.6, 0.9, 10), SD, { p: [sx * 4.3, 0, 0], r: [0, 0, HP], m: 1 });
      put(b, cyl(1.7, 1.7, 1.5, 8), GD, { p: [sx * 4.5, 0, 0], r: [0, 0, HP], m: 1 });
      put(b, cone(1.7, 4.4, 6), SL, { p: [0, 0.4, -5.2], r: [-HP - 0.3, 0, 0], m: 1 });
      put(b, pkLimb(d.fa - 1.5, [4.5, 4.95, 4.6, 4.0, 3.9], 12, 6), ST, { p: [0, -1.2, 0], m: 1, c2: SD });
      put(b, cyl(5.4, 4.7, 3.2, 12), SD, { p: [0, -3, 0], m: 1 });
      put(b, ring(5.35, 0.4, 12, 3), GDD, { p: [0, -1.5, 0], m: 1 });
      put(b, ring(4.25, 0.55, 12, 3), GD, { p: [0, -d.fa + 2.6, 0], m: 1 });
      put(b, taper(1.3, 7.5, 3.2, 1, 0.5), GD, { p: [sx * 4.55, -7.4, 0], m: 1 });
      pkRivets(b, 4, 4.75, -6.0, 1, 0.5, GD, { m: 1, a0: sx > 0 ? PI + 0.5 : -0.5 + PI, arc: 1.0 });
      b = B['hand' + S];
      put(b, pkLathe([4.0, -1.5, 4.7, 0.2, 5.0, 1.6], 12), SD, { m: 1 });
      put(b, ring(4.95, 0.4, 12, 3), GD, { p: [0, 1.5, 0], m: 1 });
      pkGrip(b, sx, ST, SD, { s: 1.45, m: 1, gy: -3.4, gz: 0.4, cr: 3.9, k: GD });
      b = B['leg' + S];
      put(b, pkLimb(d.ul, [6.0, 6.2, 5.5, 5.0], 10, 0), MAIL, { c2: MAILD });
      put(b, pkLimb(d.ul - 6, [6.5, 6.95, 6.5, 5.9, 5.6], 12, 6), ST, { p: [0, -4.5, 0.7], m: 1, c2: SD });
      put(b, ring(6.45, 0.55, 12, 3), GD, { p: [0, -5.6, 0.7], m: 1 });
      put(b, taper(1.2, d.ul - 9, 1.3, 0.8, 1), SL, { p: [0, -d.ul / 2 - 1.4, 7.2], r: [-0.04, 0, 0], m: 1 });
      put(b, ring(5.75, 0.45, 12, 3), LE, { p: [0, -15.2, 0.6] });
      put(b, box(1.6, 1.5, 0.8), GD, { p: [sx * 5.5, -15.2, 2.4], r: [0, sx * 1.1, 0], m: 1 });
      b = B['shin' + S];
      put(b, sph(5.6, 10, 6), ST, { p: [0, 0, 0.6], m: 1, c2: SD });
      put(b, cyl(3.4, 3.4, 0.9, 10), SD, { p: [sx * 5.3, 0, 0.3], r: [0, 0, HP], s: [1, 1, 1], m: 1 });
      put(b, octa(1.2), GD, { p: [sx * 5.9, 0, 0.3], s: [0.6, 1, 1], m: 1 });
      put(b, taper(1.5, 6, 3.6, 0.6, 0.5), GD, { p: [0, 0.8, 5.5], m: 1 });
      put(b, pkLimb(d.ll - 2, [5.3, 5.9, 5.5, 4.7, 4.4], 12, 6), ST, { p: [0, -1.4, 0], s: [1, 1, 1.06], m: 1, c2: SD });
      put(b, ring(5.75, 0.6, 12, 3), GD, { p: [0, -4.2, 0], s: [1, 1, 1.06], m: 1 });
      put(b, box(1.3, d.ll - 7, 1.3), GD, { p: [0, -d.ll / 2 - 1.4, 4.85], r: [0.085, 0, 0], m: 1 });
      for (j = 0; j < 3; j++) put(b, octa(0.5), GD, { p: [sx * (5.5 - j * 0.42), -6.5 - j * 3.4, 0.2], m: 1 });
      // sabaton: heel, overlapping lames, pointed toe
      b = B['foot' + S];
      put(b, cyl(4.6, 5.0, 2.4, 12), SD, { p: [0, 0.2, 0], m: 0.9 });
      put(b, sph(3.9, 10, 6), SD, { p: [0, -2.2, -0.9], s: [0.95, 0.74, 1.12], m: 0.9 });
      for (j = 0; j < 3; j++) put(b, sph(1, 10, 5), j % 2 ? SD : ST, { p: [0, -2.55 - j * 0.28, 2.2 + j * 3.0], s: [3.8 - j * 0.36, 2.5 - j * 0.38, 2.9], m: 1 });
      put(b, cone(2.75, 5.0, 10), ST, { p: [0, -3.6, 12.2], r: [HP, 0, 0], s: [1, 1, 0.55], m: 1 });
      put(b, box(7.0, 0.9, 12.6), BLK, { p: [0, -4.7, 2.6] });
      put(b, box(5.6, 1.3, 3.4), BLK, { p: [0, -4.5, -2.6] });
      put(b, tor(3.75, 0.42, 3, 8, PI), GD, { p: [0, -2.75, 4.3], s: [1, 0.66, 1], m: 1 });
      put(b, cone(0.9, 3.2, 5), GD, { p: [0, -2.2, -5.6], r: [-HP - 0.2, 0, 0], m: 1 });
    }
    // cape (4 swinging segments) with gold border, hem band and crest
    var cw = [25, 28.5, 31.5, 34, 35.5], cc = [CR, 0xa5241b, 0x931e17, 0x7f1912, CRD];
    var cp = chain(D, 'cape', 'chest', 0, 17.2, -11.0, [17, 17, 17, 16], 'back', { rest: 0.10, stream: 0.8 });
    for (i = 0; i < 4; i++) {
      c = 5.5 + i * 0.6; w0 = cw[i]; w1 = cw[i + 1];
      put(cp[i], panel(w0, w1, 17.4, 10, 2, c, i === 3 ? 6.5 : 0), cc[i], { c2: cc[i + 1] });
      k = 4 * c * (0.25 - (0.5 - 1.7 / w0) * (0.5 - 1.7 / w0));   // z rise of the panel across its outer 1.7 units
      for (sx = -1; sx <= 1; sx += 2) put(cp[i], panel(1.5, 1.5, i === 3 ? 16.2 : 17.4, 1, 1, 0), i < 2 ? GD : GDD, { p: [sx * (w0 / 2 - 0.95), 0, c - k * 0.55 - 0.8], r: [0, -sx * Math.atan(k / 1.7), sx * Math.atan((w1 - w0) / 2 / 17.4)], m: 0.8 });
    }
    put(cp[0], box(21, 1.6, 0.9), GD, { p: [0, -1.2, -0.3], m: 1 });
    put(cp[1], ext([0, -7.5, 6, 0, 0, 7.5, -6, 0], 0.5, 0), GD, { p: [0, -7.5, -0.45], m: 1 });
    put(cp[1], ext([0, -5.6, 4.4, 0, 0, 5.6, -4.4, 0], 0.5, 0), TC, { p: [0, -7.5, -0.75], g: 0.4 });
    for (sx = -1; sx <= 1; sx += 2) put(cp[1], ext([0, -2.6, 1.9, 0, 0, 2.6, -1.9, 0], 0.4, 0), GDD, { p: [sx * 8.6, -7.5, 0.55], m: 0.8 });
    put(cp[3], panel(33.2, 34.2, 1.5, 10, 1, 7.3), GDD, { p: [0, -9.6, -0.3], m: 0.8 });
    put(cp[3], panel(33.4, 34.0, 0.6, 10, 1, 7.3), GD, { p: [0, -12.0, -0.3], m: 0.8 });
    // tabard
    var tb = chain(D, 'tab', 'hips', 0, 3.8, 8.7, [12, 12.5], 'front', { amp: 0.7 });
    put(tb[0], panel(10.5, 11, 12.4, 3, 1, -0.8), CR, { c2: 0x9a2019 });
    put(tb[0], ext([0, -3.4, 2.6, 0, 0, 3.4, -2.6, 0], 0.4, 0), GD, { p: [0, -6.5, 0.35], m: 1 });
    put(tb[1], panel(11, 9.5, 12.5, 4, 1, -0.8, 3.2), 0x9a2019, { c2: CRD });
    put(tb[1], box(10.2, 1.3, 0.5), GD, { p: [0, -9.6, 0.25], m: 1 });
    for (sx = -1; sx <= 1; sx += 2) { put(tb[0], box(0.8, 12.2, 0.4), GDD, { p: [sx * 4.75, -6.2, 0.1], m: 0.8 }); put(tb[1], box(0.8, 9.2, 0.4), GDD, { p: [sx * 4.75, -4.6, 0.1], r: [0, 0, -sx * 0.05], m: 0.8 }); }
    // greatsword
    b = bone(D, 'weapon', 'handR', 0, -3.4, 0.4); b.rot = [HP, 0, 0];
    put(b, cyl(1.3, 1.3, 17, 8), LE, { p: [0, -6, 0] });
    for (i = 0; i < 7; i++) put(b, ring(1.42, 0.36, 6, 3), LED, { p: [0, -13.0 + i * 2.2, 0], r: [0, 0, 0.3] });
    put(b, cyl(1.7, 1.7, 0.9, 8), GD, { p: [0, -14.3, 0], m: 1 });
    put(b, sph(2.4, 8, 5), GD, { p: [0, -16.2, 0], s: [1, 1, 0.8], m: 1 });
    put(b, octa(1.0), TC, { p: [0, -16.2, 1.7], s: [1, 1, 0.5], g: 0.6 }); put(b, octa(1.0), TC, { p: [0, -16.2, -1.7], s: [1, 1, 0.5], g: 0.6 });
    put(b, cone(1.3, 3, 6), GD, { p: [0, -19.2, 0], r: [PI, 0, 0], m: 1 });
    put(b, cyl(1.8, 1.5, 1.4, 8), GD, { p: [0, 2.0, 0], m: 1 });
    put(b, ext([-10.5, -1.2, 10.5, -1.2, 12.4, 0.6, 10.2, 1.5, 3.2, 1.3, 2.4, 3.0, -2.4, 3.0, -3.2, 1.3, -10.2, 1.5, -12.4, 0.6], 2.6, 0.35), GD, { p: [0, 3.7, 0], m: 1 });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, cone(1.9, 4.6, 6), GD, { p: [sx * 12.6, 4.6, 0], r: [0, 0, -sx * 1.15], m: 1 });
      put(b, sph(1.4, 7, 5), 0xff5a3a, { p: [0, 3.9, sx * 1.9], g: 1.0 });
      put(b, box(4.6, 0.5, 3.4), GDD, { p: [sx * 6.6, 3.9, 0], m: 1 });
    }
    put(b, sph(2.6, 8, 5), ST, { p: [0, 3.9, 0], s: [1, 1, 0.75], m: 1 });
    put(b, ext([-4.2, 0, 4.2, 0, 4.9, 6, 3.7, 10.5, 3.5, 52, 0, 64, -3.5, 52, -3.7, 10.5, -4.9, 6], 1.1, 0.55), SL, { p: [0, 4.9, 0], m: 1 });
    put(b, ext([-2.6, 0, 2.6, 0, 3.2, 5.5, 2.3, 9.5, -2.3, 9.5, -3.2, 5.5], 2.3, 0.2), SD, { p: [0, 5.2, 0], m: 1 });   // ricasso
    put(b, box(1.7, 40, 2.4), SD, { p: [0, 33, 0], m: 0.9 });
    put(b, taper(1.7, 5, 2.4, 0.1, 1), SD, { p: [0, 55.5, 0], m: 0.9 });
    for (i = 0; i < 4; i++) put(b, box(1.15, 1.15, 2.7), GLW, { p: [0, 19 + i * 8, 0], r: [0, 0, PI / 4], g: 1.1 });
    bone(D, 'grip2', 'weapon', 0, -9.5, 0);
    D.ik = { side: 'L', target: 'grip2' };
    D.drops.push({ bone: 'weapon', hand: 'handR', x: -30, z: 4, yaw: 0.45, y: 1.6 });
    D.sprites.push({ bone: 'head', p: [0, 8.3, 7.4], s: 11, col: GLW, op: 0.45 });
    return finalize(D);
  }

  /* ── caster kit (arcanist / lightwarden / blightcaller) ── */
  // surface of revolution from a flat [r,y,...] profile (either direction); welded seam, smooth normals; repeat a point for a hard crease
  function lathe(pr, n, t0, tl, inv) {
    n = n || 12;
    var np = pr.length / 2, full = tl === undefined || tl >= TAU - 1e-4, cols = full ? n : n + 1, pos = [], idx = [], i, j, th, a, b2, c, e,
      up = pr[pr.length - 1] > pr[1];
    if (inv) up = !up;
    for (i = 0; i < cols; i++) { th = (t0 || 0) + (full ? TAU : tl) * i / n; for (j = 0; j < np; j++) pos.push(pr[j * 2] * sin(th), pr[j * 2 + 1], pr[j * 2] * cos(th)); }
    for (i = 0; i < n; i++) for (j = 0; j < np - 1; j++) {
      a = i * np + j; b2 = ((i + 1) % cols) * np + j; c = a + 1; e = b2 + 1;
      if (up) idx.push(a, b2, c, c, b2, e); else idx.push(a, c, b2, c, e, b2);
    }
    var g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
  }
  // pleated cloth ring hanging from y=0 to -h: radius rT→rB, fold depth o.a0→o.a1 (fraction of the radius), o.F folds, o.off radial offset
  // (trim layers follow the same folds), o.v0..o.v1 sub-band, o.t0/o.tl arc (0 = front, +z), o.hem = wavy bottom edge
  function foldF(th, F, ph) { return 0.6 * cos(F * th + ph) + 0.28 * cos(2 * F * th + 1.3 + ph * 2) + 0.22 * cos(3 * th + 0.7); }
  function robeR(th, v, rT, rB, o) { return (rT + (rB - rT) * v) * (1 + ((o.a0 || 0) + ((o.a1 || 0) - (o.a0 || 0)) * v) * foldF(th, o.F || 7, o.ph || 0)) + (o.off || 0); }
  function robe(rT, rB, h, o) {
    var n = o.n || 40, ny = o.ny || 2, t0 = o.t0 || 0, tl = o.tl === undefined ? TAU : o.tl, full = tl >= TAU - 1e-4, cols = full ? n : n + 1,
      v0 = o.v0 || 0, v1 = o.v1 === undefined ? 1 : o.v1, pos = [], idx = [], i, j, th, v, r, a, b2, c, e;
    for (i = 0; i < cols; i++) {
      th = t0 + tl * i / n;
      for (j = 0; j <= ny; j++) {
        v = v0 + (v1 - v0) * j / ny; r = robeR(th, v, rT, rB, o);
        pos.push(r * sin(th), -v * h - (o.hem && j === ny ? o.hem * (0.5 + 0.5 * foldF(th, o.F || 7, (o.ph || 0) + 1.1)) : 0), r * cos(th));
      }
    }
    for (i = 0; i < n; i++) for (j = 0; j < ny; j++) { a = i * (ny + 1) + j; b2 = ((i + 1) % cols) * (ny + 1) + j; c = a + 1; e = b2 + 1; idx.push(a, c, b2, c, e, b2); }
    var g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
  }
  // faceted bipyramid crystal (n sides, girdle radius r, tip heights up/down, girdle band height gh)
  function gem(r, up, dn, n, gh) {
    var pr = gh ? [0, -dn - gh / 2, r, -gh / 2, r, gh / 2, 0, up + gh / 2] : [0, -dn, r, 0, 0, up], g = lathe(pr, n || 6).toNonIndexed();
    g.deleteAttribute('normal'); g.userData.flat = true; return g;
  }
  // sculpted head: skull with jaw taper, brow ridge, eye sockets, cheekbones, chin. ≈ 4 wide / 5 tall half extents, centred on the origin, facing +z
  function skullGeo(o) {
    o = o || NOOPT;
    var g = new THREE.SphereGeometry(1, 22, 16); g.rotateY(-HP);
    var a = g.attributes.position, i, x, y, z, k, w, dd, ax, gaunt = o.gaunt || 0;
    function gs(dx, dy, s) { return Math.exp(-(dx * dx + dy * dy) / (s * s)); }
    for (i = 0; i < a.count; i++) {
      x = a.getX(i); y = a.getY(i); z = a.getZ(i); ax = abs(x); w = sat(z * 2.2); dd = 0;
      dd -= 0.085 * gs(ax - 0.36, y - 0.1, 0.17) * w;                       // eye sockets
      dd += 0.055 * Math.exp(-(y - 0.3) * (y - 0.3) / 0.012) * sat(1.3 - ax * 1.5) * w;   // brow ridge
      dd += 0.05 * gs(ax - 0.56, y + 0.12, 0.2) * w;                        // cheekbones
      dd -= (0.03 + gaunt * 0.07) * gs(ax - 0.5, y + 0.48, 0.2) * w;        // hollow of the cheek
      dd += 0.045 * gs(ax, y + 0.42, 0.26) * w;                             // muzzle
      dd += 0.1 * gs(ax, y + 0.86, 0.26) * w;                               // chin
      k = sat(-y - 0.05); x *= 1 - (0.34 + gaunt * 0.08) * k * k;           // jaw taper
      if (y < 0 && z < 0) z *= 1 - 0.25 * k;                                 // nape tucks in
      x *= 1 + dd; y *= 1 + dd; z *= 1 + dd;
      a.setXYZ(i, x * 3.95, y * 5.0, z * 4.35);
    }
    g.computeVertexNormals(); return g;
  }
  // full face on the head bone: neck, sculpted skull, nose, lips, modelled eyes with lids and brows.
  // o: {skin, skinD, eye (iris colour), eyeG (iris glow), white, brow, lip, lid, gaunt, noEyes, noBrow}
  function faceHi(b, o) {
    var sk = o.skin, skD = o.skinD, sx;
    put(b, cyl(2.25, 2.75, 4.2, 10), skD, { p: [0, 0.9, -0.2] });
    put(b, skullGeo(o), sk, { p: [0, 6.6, 0.9], c2: skD });
    put(b, taper(1.15, 2.5, 1.3, 0.55, 0.45), sk, { p: [0, 6.25, 5.2], r: [-0.12, 0, 0] });      // nose bridge
    put(b, sph(0.66, 6, 4), sk, { p: [0, 5.15, 5.75], s: [1, 0.85, 1] });                        // tip
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, sph(0.44, 5, 3), skD, { p: [sx * 0.55, 4.98, 5.32] });                              // nostril wings
      if (o.noEyes) continue;
      put(b, sph(0.8, 7, 4), o.white === undefined ? 0xf3efe6 : o.white, { p: [sx * 1.62, 7.12, 4.52], s: [1.22, 0.8, 0.6] });
      put(b, sph(0.46, 6, 4), o.eye, { p: [sx * 1.6, 7.1, 4.86], s: [1, 1, 0.5], g: o.eyeG || 0 });
      put(b, sph(0.2, 4, 3), o.pupil === undefined ? 0x0c0c14 : o.pupil, { p: [sx * 1.59, 7.1, 5.06], s: [1, 1, 0.4], g: o.eyeG ? o.eyeG * 1.2 : 0 });
      put(b, sph(0.92, 7, 3, 0, TAU, 0, HP * 0.8), o.lid === undefined ? skD : o.lid, { p: [sx * 1.62, 7.16, 4.5], s: [1.26, 0.9, 0.7], r: [o.lidA === undefined ? 0.05 : o.lidA, 0, 0] });   // upper lid
      if (!o.noBrow) put(b, taper(2.1, 0.5, 0.6, 0.8, 0.7), o.brow, { p: [sx * 1.7, 8.28, 4.92], r: [0.1, sx * 0.28, -sx * (o.browA === undefined ? 0.16 : o.browA)] });
    }
    if (!o.noLip) {
      put(b, sph(1.0, 6, 3), o.lip, { p: [0, 4.02, 5.02], s: [1.05, 0.26, 0.5] });
      put(b, sph(1.0, 6, 3), o.lip, { p: [0, 3.62, 4.92], s: [0.82, 0.3, 0.5] });
      put(b, box(1.7, 0.14, 0.3), 0x4a2a26, { p: [0, 3.83, 5.3] });
    }
  }
  // hood whose face opening is a clean circle (sphere pole turned to +z): shell, dark lining and a rolled rim.
  // o: {R, y, z, open, tilt, s:[x,y,z], col, col2, inner, rim, rimR, rimM, rimG}
  function hoodHi(b, o) {
    var R = o.R, g = sph(R, 28, 14, 0, TAU, o.open, PI - o.open), q = { p: [0, o.y, o.z], r: [o.tilt || 0, 0, 0], s: o.s || 1, c2: o.col2 };
    g.rotateX(HP); put(b, g, o.col, q);
    g = sph(R - 0.45, 12, 5, 0, TAU, o.open + 0.04, PI - o.open - 0.04); g.rotateX(HP);   // lining (faces inward)
    var ia = g.index.array, i, t; for (i = 0; i < ia.length; i += 3) { t = ia[i]; ia[i] = ia[i + 1]; ia[i + 1] = t; }
    g.computeVertexNormals();
    put(b, g, o.inner, { p: [0, o.y, o.z], r: [o.tilt || 0, 0, 0], s: o.s || 1 });
    g = tor(R * sin(o.open) + 0.1, o.rimR || 0.55, 6, 28); g.translate(0, 0, R * cos(o.open));
    put(b, g, o.rim, { p: [0, o.y, o.z], r: [o.tilt || 0, 0, 0], s: o.s || 1, m: o.rimM || 0, g: o.rimG || 0 });
  }
  // modelled hand on a hand bone (wrist at the origin, fingers toward -y). m = medial side (+1 right hand, -1 left).
  // grip: fingers wrapped round a shaft running along z through (0,-2.7,0.4); otherwise relaxed and open. Returns fingertip positions.
  function hand(b, m, col, colD, grip, g) {
    var i, z, tips = [], q;
    function P(geo, c, o) { o.g = g || 0; put(b, geo, c, o); }
    P(cyl(1.7, 1.95, 1.8, 8), colD, { p: [0, -0.4, 0], s: [0.82, 1, 1.05] });
    if (grip) {
      P(sph(2.2, 8, 6), col, { p: [-m * 1.55, -2.7, 0.35], s: [0.55, 1.0, 1.2], c2: colD });
      for (i = 0; i < 4; i++) {
        z = -1.45 + i * 1.2;
        P(box(1.9, 1.05, 1.06), col, { p: [-m * 1.0, -4.05, z], r: [0, 0, -m * 0.72] });
        P(box(1.9, 1.0, 1.02), col, { p: [m * 0.45, -4.5, z], r: [0, 0, m * 0.16] });
        P(box(1.6, 0.95, 0.98), colD, { p: [m * 1.62, -3.55, z], r: [0, 0, m * 1.25] });
                tips.push([m * 1.8, -2.8, z]);
      }
      P(box(2.3, 1.05, 1.15), col, { p: [-m * 0.35, -1.3, 2.2], r: [0, m * 0.25, m * 0.12] });
      P(box(1.5, 0.95, 1.05), colD, { p: [m * 1.2, -1.35, 2.75], r: [0, m * 0.5, -m * 0.3] });
    } else {
      P(sph(2.15, 8, 6), col, { p: [0, -2.6, 0], s: [0.5, 1.1, 1.12], c2: colD });
      for (i = 0; i < 4; i++) {
        z = -1.5 + i * 1.08; q = i === 0 || i === 3 ? 0.88 : 1;
        P(box(0.95, 2.1 * q, 0.96), col, { p: [m * 0.3, -5.2, z], r: [0, 0, m * 0.22] });
        P(box(0.85, 1.8 * q, 0.88), colD, { p: [m * 1.05, -6.75 * (0.94 + 0.06 * q), z], r: [0, 0, m * 0.62] });
                tips.push([m * 1.65, -7.45 * (0.94 + 0.06 * q), z]);
      }
      P(box(1.0, 2.2, 1.05), col, { p: [m * 0.5, -2.6, 2.2], r: [0.55, 0, m * 0.25] });
      P(box(0.85, 1.6, 0.9), colD, { p: [m * 0.85, -4.0, 3.2], r: [0.3, 0, m * 0.3] });
      tips.push([m * 1.0, -4.8, 3.5]);
    }
    return tips;
  }
  // little stroke glyphs for rune bands (local XY plane, facing +z of `par`)
  var RUNES = [[[0, 0, 2.4, HP], [0.5, 0.5, 1.3, 0.7], [0.5, -0.4, 1.3, -0.7]], [[-0.55, 0, 2.4, HP], [0.55, 0, 2.4, HP], [0, 0, 1.5, 0.6]], [[0, 0, 2.4, HP], [0, 0.55, 1.6, 0], [0, -0.5, 1.0, 0]],
    [[0, 0, 2.3, 0.85], [0, 0, 2.3, -0.85]], [[-0.4, 0, 2.4, HP], [0.25, 0.55, 1.3, -0.8], [0.25, -0.55, 1.3, 0.8]], [[0, 0.5, 1.5, 0.8], [0, 0.5, 1.5, -0.8], [0, -0.5, 1.3, HP]]];
  function rune(b, i, col, par, sc, o) {
    var Rn = RUNES[i % RUNES.length], j, s; sc = sc || 1; o = o || NOOPT;
    for (j = 0; j < Rn.length; j++) { s = Rn[j]; put(b, box(s[2] * sc, 0.36 * sc, o.th || 0.3), col, { p: [s[0] * sc, s[1] * sc, 0], r: [o.tilt || 0, 0, s[3]], par: par, g: o.g || 0, m: o.m || 0 }); }
  }
  // hard-bound book lying in the local XZ plane... closed: spine along z at -x, w×t×l
  function bookClosed(b, par, w, t, l, cov, covD, page, metal, gemc, gg) {
    put(b, box(w, t, l), cov, { par: par, c2: covD });
    put(b, box(w - 0.5, t - 0.7, l + 0.02), page, { p: [0.35, 0, 0], par: par });
    put(b, box(w - 0.5, t - 0.7, l - 0.6), page, { p: [0.36, 0, 0], s: [1, 1, 1.06], par: par });
    put(b, cyl(t / 2 + 0.05, t / 2 + 0.05, l + 0.1, 6), cov, { p: [-w / 2, 0, 0], r: [HP, 0, 0], s: [0.5, 1, 1], par: par });
    for (var i = 0; i < 4; i++) put(b, box(1.5, t + 0.25, 1.5), metal, { p: [(i & 1 ? 1 : -1) * (w / 2 - 0.65), 0, (i & 2 ? 1 : -1) * (l / 2 - 0.65)], par: par, m: 1 });
    for (i = -1; i <= 1; i += 2) put(b, box(w + 0.2, t + 0.3, 0.55), metal, { p: [0, 0, i * l * 0.2], par: par, m: 1 });
    put(b, box(1.3, t * 0.7, 1.6), metal, { p: [w / 2 + 0.25, 0, 0], par: par, m: 1 });
    for (i = -1; i <= 1; i += 2) {
      put(b, cyl(1.3, 1.3, 0.3, 8), metal, { p: [0.2, i * (t / 2 + 0.12), 0], par: par, m: 1 });
      put(b, gem(0.85, 0.5, 0.01, 6), gemc, { p: [0.2, i * (t / 2 + 0.25), 0], r: [i > 0 ? 0 : PI, 0, 0], par: par, g: gg || 0 });
    }
  }
  // soft boot on a foot bone (ankle at the origin, ground at y = -4). o: {col, colD, sole, curl (0..1 curled toe), len}
  function shoe(f, o) {
    var c = o.curl || 0, L = o.len || 1;
    put(f, lathe([2.55, -1.6, 2.75, 0.2, 3.05, 1.5, 3.35, 2.0, 3.0, 2.1], 10), o.col, { c2: o.colD });
    put(f, sph(2.6, 8, 5), o.col, { p: [0, -2.25, 1.2], s: [0.88, 0.7, 1.7], c2: o.colD });
    put(f, sph(2.3, 7, 4), o.col, { p: [0, -2.0, -1.0], s: [0.9, 0.85, 0.9], c2: o.colD });
    put(f, horn([[0, -2.55, 3.4], [0, -2.8, 5.6 * L], [0, -2.75 + c * 0.9, 7.6 * L], [0, -2.3 + c * 2.6, (8.9 - c * 0.5) * L]], 2.05, 0.32, 5, 7), o.col, { c2: o.colD });
    put(f, box(4.3, 0.75, 7.4), o.sole, { p: [0, -3.72, 1.7] });
    put(f, box(3.7, 1.3, 2.5), o.sole, { p: [0, -3.45, -1.6] });
  }
  /* ── end caster kit ── */

  /* ═════════════════════════════ ARCANIST ═════════════════════════════ */
  function buildArcanist(team) {
    var TC = teamHex(team);
    var RB = 0x3350b8, RM = 0x2a419f, RD = 0x1c2670, VI = 0x7446cf, VID = 0x45278c, VIK = 0x351d70, SI = 0xd5dcee, SID = 0x8d95b4, SK = 0xe8b890, SKD = 0xc48a66, LE = 0x5a3d2a, LED = 0x38241a,
      CY = 0x9be7ff, GD = 0xe9b44c, GDD = 0xb8862e, WD = 0x4a2f22, WDD = 0x2e1c14, INK = 0x10122c, TAN = 0xcdb48a, HAIR = 0xe6e9f6, HAIRD = 0xb4bbd4, GLV = 0xa9dcff, GLVD = 0x7fb4ea, TR = 0x1b1d3a;
    var D = newDef({ ul: 19, ll: 17, fh: 4, spine: 8, chest: 15, neck: 2, shW: 8.2, legX: 3.6, ua: 13, fa: 12 });
    var B = skeleton(D), d = D.dims, i, j, sx, S, b, k, a, pm, r, m;
    D.sty = { stride: 0.5, knee: 0.9, lean: 0.16, bounce: 0.9, arm: 0.3, back: 8, run: 1, robe: 1, head: 1.12 };
    /* hips: pelvis, tooled belt with gem buckle, pouches, vials, scroll case and a strapped spellbook at the back */
    b = B.hips;
    put(b, lathe([5.4, -4.6, 7.1, -2.4, 7.7, 0.4, 7.45, 3.2, 6.9, 5.4], 16), RD, { s: [1, 1, 0.82] });
    put(b, lathe([7.7, 1.9, 8.15, 2.2, 8.15, 4.8, 7.7, 5.1], 20), LE, { s: [1, 1, 0.82], c2: LED });
    for (k = -1; k <= 1; k += 2) put(b, ring(8.2, 0.2, 18, 3), TAN, { p: [0, 3.5 + k * 0.95, 0], s: [1, 1, 0.82] });
    for (i = 0; i < 12; i++) { a = (i + 0.5) / 12 * TAU; if (abs(a - PI) < 2.3 && abs(a - PI) > 0.5) put(b, gem(0.55, 0.4, 0.01, 4), SI, { p: [sin(a) * 8.2, 3.5, cos(a) * 8.2 * 0.82], r: [HP, 0, -a], m: 1 }); }
    put(b, box(4.6, 4.2, 0.8), SID, { p: [0, 3.5, 6.75], m: 1 });
    put(b, box(3.8, 3.4, 0.9), SI, { p: [0, 3.5, 6.95], m: 1 });
    put(b, box(2.5, 2.5, 0.9), SID, { p: [0, 3.5, 7.1], r: [0, 0, PI / 4], m: 1 });
    put(b, gem(1.25, 0.75, 0.01, 4), CY, { p: [0, 3.5, 7.5], r: [HP, 0, 0], g: 1.1 });
    for (i = 0; i < 4; i++) put(b, sph(0.36, 5, 3), SI, { p: [(i & 1 ? 1 : -1) * 1.75, 3.5 + (i & 2 ? 1 : -1) * 1.55, 7.35], m: 1 });
    // pouches (rounded body, flap, strap, stud)
    for (i = 0; i < 2; i++) {
      pm = i ? mat4([-7.3, 0.6, 2.4], [0, -1.12, 0]) : mat4([5.9, 0.8, 4.5], [0, 0.66, 0]);
      put(b, sph(2.3, 7, 4), LE, { p: [0, 0, 0], s: [0.86, 1.0, 0.62], par: pm, c2: LED });
      put(b, box(3.9, 2.6, 2.3), LE, { p: [0, 0.9, 0], par: pm });
      put(b, taper(4.2, 2.5, 2.7, 0.92, 0.9), LED, { p: [0, 1.3, 0.1], r: [PI, 0, 0], par: pm });
      put(b, box(1.0, 5.4, 0.3), TAN, { p: [0, 1.0, 1.5], par: pm });
      put(b, sph(0.48, 5, 4), SI, { p: [0, 0.2, 1.72], par: pm, m: 1 });
      put(b, box(1.2, 1.2, 2.0), LED, { p: [0, 3.0, -0.4], par: pm });
    }
    // potion vials in belt loops
    for (i = 0; i < 2; i++) {
      pm = mat4([i ? -2.9 : -4.6, 0.5, i ? 6.9 : 6.0], [0.06, 0, i ? 0.05 : -0.08]);
      put(b, lathe([0.3, -1.9, 1.05, -1.6, 1.25, -0.2, 1.05, 1.0, 0.5, 1.5, 0.5, 2.1], 6), i ? 0x7ff0c8 : 0xc07bff, { par: pm, g: 0.9 });
      put(b, ring(0.6, 0.2, 6, 3), SI, { p: [0, 2.1, 0], par: pm, m: 1 });
      put(b, cyl(0.42, 0.5, 0.8, 6), TAN, { p: [0, 2.6, 0], par: pm });
      put(b, ring(1.25, 0.22, 6, 3), LED, { p: [0, 0.3, 0], par: pm });
    }
    // scroll case slung across the small of the back
    pm = mat4([0.6, 1.6, -7.5], [0, 0, HP + 0.16]);
    put(b, cyl(1.75, 1.75, 10.5, 10), TAN, { par: pm, c2: 0xb39a70 });
    for (k = -1; k <= 1; k += 2) {
      put(b, lathe([1.95, -0.9, 2.1, -0.6, 2.1, 0.6, 1.7, 1.0, 0, 1.4], 8), SI, { p: [0, k * 5.6, 0], r: [k > 0 ? 0 : PI, 0, 0], par: pm, m: 1 });
      put(b, ring(1.85, 0.3, 8, 3), LED, { p: [0, k * 2.6, 0], par: pm });
      put(b, box(1.2, 3.4, 0.5), LED, { p: [0.4, k * 2.6, 0.9], r: [0, 0, HP], par: pm });
    }
    put(b, cyl(0.16, 0.16, 3.0, 4), GD, { p: [-6.2, -0.2, -7.5], m: 1 });
    put(b, gem(0.7, 1.0, 1.4, 5), TC, { p: [-6.2, -2.4, -7.5], g: 0.7 });
    // small spellbook hanging on the right hip (seen from behind)
    pm = mat4([-8.9, -3.4, -2.2], [0.06, 0.25, HP - 0.12]);
    bookClosed(b, pm, 5.4, 2.2, 6.6, VID, VIK, 0xe9dfc4, SI, CY, 0.9);
    put(b, box(0.9, 6.2, 0.4), LED, { p: [-8.4, 0.4, -2.0], r: [0, 0.25, 0.08] });
    /* robe skirt: pleated outer robe split at the front over a violet under-robe; silver edging, rune hem */
    var sk = chain(D, 'sk', 'hips', 0, 1.2, 0, [13, 13, 12.5], 'skirt');
    var sr = [7.7, 11.0, 14.2, 17.2], sc = [RB, 0x2c45a6, 0x263b94, RD], fa = [0, 0.035, 0.075, 0.12], SL = 0.36, ro;
    for (i = 0; i < 3; i++) {
      ro = { a0: fa[i], a1: fa[i + 1], F: 7, n: 38, ny: 2, t0: SL, tl: TAU - SL * 2 };
      put(sk[i], robe(sr[i], sr[i + 1], 13.2, ro), sc[i], { c2: sc[i + 1], s: [1, 1, 0.9] });
      put(sk[i], robe(sr[i], sr[i + 1], 13.2, { a0: fa[i] * 0.6, a1: fa[i + 1] * 0.6, F: 9, n: 10, ny: 2, t0: -SL - 0.12, tl: SL * 2 + 0.24, off: -0.45 }), VI, { c2: VID, s: [1, 1, 0.9] });
      for (sx = -1; sx <= 1; sx += 2) {
        put(sk[i], robe(sr[i], sr[i + 1], 13.2, { a0: fa[i], a1: fa[i + 1], F: 7, n: 2, ny: 2, t0: sx > 0 ? SL - 0.01 : TAU - SL - 0.09, tl: 0.1, off: 0.16 }), SI, { s: [1, 1, 0.9], m: 0.6 });
        put(sk[i], robe(sr[i], sr[i + 1], 13.2, { a0: fa[i], a1: fa[i + 1], F: 7, n: 1, ny: 2, t0: sx > 0 ? SL + 0.15 : TAU - SL - 0.19, tl: 0.04, off: 0.14 }), VI, { s: [1, 1, 0.9] });
      }
      put(sk[i], robe(sr[i], sr[i + 1], 13.2, { F: 9, n: 1, ny: 1, t0: -0.035, tl: 0.07, off: -0.3 }), GD, { s: [1, 1, 0.9], m: 0.7 });   // gold seam of the under-robe
    }
    ro = { a0: fa[2], a1: fa[3], F: 7, n: 38, ny: 1, t0: SL, tl: TAU - SL * 2 };
    ro.off = 0.18; ro.v0 = 0.86; ro.v1 = 1.0; put(sk[2], robe(sr[2], sr[3], 13.2, ro), SI, { s: [1, 1, 0.9], m: 0.7 });
    ro.off = 0.16; ro.v0 = 0.74; ro.v1 = 0.82; put(sk[2], robe(sr[2], sr[3], 13.2, ro), VI, { s: [1, 1, 0.9] });
    ro.off = 0.16; ro.v0 = 0.3; ro.v1 = 0.33; put(sk[2], robe(sr[2], sr[3], 13.2, ro), SID, { s: [1, 1, 0.9], m: 0.5 });
    ro.off = -0.25; ro.v0 = 0.9; ro.v1 = 1.0; ro.tl = TAU; ro.t0 = 0; put(sk[2], robe(sr[2] - 0.6, sr[3] - 0.9, 13.6, ro), VIK, { s: [1, 1, 0.9] });   // lining shows at the hem
    ro = { a0: fa[2], a1: fa[3], F: 7 };
    for (i = 0; i < 12; i++) {
      a = SL + 0.2 + (TAU - SL * 2 - 0.4) * i / 11; r = robeR(a, 0.55, sr[2], sr[3], ro) + 0.22; pm = mat4([sin(a) * r, -7.1, cos(a) * r * 0.9], [0, a, 0]);
      if (i % 2) rune(sk[2], i, CY, pm, 1.0, { g: 0.95, tilt: -0.22 });
      else { put(sk[2], gem(1.15, 0.5, 0.01, 4), CY, { r: [HP - 0.22, 0, 0], par: pm, g: 0.95 }); put(sk[2], tor(1.7, 0.2, 4, 4), SI, { r: [-0.22, 0, PI / 4], par: pm, m: 0.7 }); }
    }
    put(sk[0], robe(sr[0], sr[1], 13.2, { a0: 0, a1: fa[1], F: 7, n: 38, ny: 1, t0: SL, tl: TAU - SL * 2, off: 0.15, v0: 0.5, v1: 0.56 }), VI, { s: [1, 1, 0.9] });
    /* over-robe tails at the back (layered) with a team sigil and star embroidery */
    var tl = chain(D, 'tail', 'hips', 0, 3.2, 0, [15, 13.5], 'skirt', { amp: 1.3 });
    var t0a = PI * 0.56, tla = PI * 0.88;
    ro = { a0: 0.01, a1: 0.035, F: 7, n: 18, ny: 2, t0: t0a, tl: tla };
    put(tl[0], robe(8.7, 13.0, 15.2, ro), VI, { c2: VID, s: [1, 1, 0.92] });
    ro = { a0: 0.035, a1: 0.07, F: 7, n: 18, ny: 2, t0: PI * 0.58, tl: PI * 0.84, hem: 1.6 };
    put(tl[1], robe(13.0, 16.4, 13.5, ro), VID, { c2: VIK, s: [1, 1, 0.92] });
    ro = { a0: 0.035, a1: 0.07, F: 7, n: 18, ny: 1, t0: PI * 0.58, tl: PI * 0.84, hem: 1.6, off: 0.16, v0: 0.86, v1: 1 };
    put(tl[1], robe(13.0, 16.4, 13.5, ro), SI, { s: [1, 1, 0.92], m: 0.7 });
    for (sx = -1; sx <= 1; sx += 2) {
      put(tl[0], robe(8.7, 13.0, 15.2, { a0: 0.01, a1: 0.035, F: 7, n: 1, ny: 2, t0: sx > 0 ? t0a : t0a + tla - 0.07, tl: 0.07, off: 0.16 }), SI, { s: [1, 1, 0.92], m: 0.7 });
      put(tl[1], robe(13.0, 16.4, 13.5, { a0: 0.035, a1: 0.07, F: 7, n: 1, ny: 2, t0: sx > 0 ? PI * 0.58 : PI * 1.42 - 0.06, tl: 0.06, off: 0.16 }), SI, { s: [1, 1, 0.92], m: 0.7 });
    }
    pm = mat4([0, -8.4, -10.75], [0.29, PI, 0]);
    put(tl[0], tor(3.9, 0.42, 4, 16), SI, { par: pm, m: 0.8 });
    put(tl[0], tor(2.7, 0.22, 3, 12), SID, { par: pm, m: 0.8 });
    put(tl[0], gem(1.9, 2.6, 2.6, 4), TC, { s: [1, 1, 0.35], par: pm, g: 0.65 });
    for (i = 0; i < 8; i++) { a = i / 8 * TAU; put(tl[0], cone(0.5, i % 2 ? 1.4 : 2.4, 4), SI, { p: [cos(a) * (4.6 + (i % 2 ? 0.5 : 1.0)), sin(a) * (4.6 + (i % 2 ? 0.5 : 1.0)), 0], r: [0, 0, a - HP], s: [1, 1, 0.4], par: pm, m: 0.8 }); }
    for (i = 0; i < 5; i++) { a = PI + (i - 2) * 0.42; r = 15.4; put(tl[1], gem(0.7, 0.9, 0.9, 4), i % 2 ? CY : SI, { p: [sin(a) * r, -6.0 - (i % 2) * 1.6, cos(a) * r * 0.92], r: [0, a, 0], s: [1, 1, 0.3], g: i % 2 ? 0.9 : 0, m: i % 2 ? 0 : 0.8 }); }
    /* team sash: knotted at the belt, gold band and fringe */
    var sa = chain(D, 'sash', 'hips', 2.8, 2.6, 7.3, [11, 10.5], 'front', { amp: 1.0 });
    put(sa[0], sph(1.7, 7, 5), TC, { p: [0, 0.2, 0.2], s: [1.25, 0.9, 0.7], g: 0.22 });
    put(sa[0], panel(4.4, 4.8, 11.4, 3, 2, -0.5), TC, { g: 0.22 });
    put(sa[0], box(0.45, 10.6, 0.25), GD, { p: [-1.75, -5.6, 0.12], m: 0.8 });
    put(sa[0], box(0.45, 10.6, 0.25), GD, { p: [1.75, -5.6, 0.12], m: 0.8 });
    put(sa[1], panel(4.8, 4.4, 9.4, 3, 2, -0.5), TC, { g: 0.22 });
    put(sa[1], box(5.0, 1.1, 0.5), GD, { p: [0, -7.6, 0.15], m: 1 });
    put(sa[1], gem(0.8, 1.0, 1.0, 4), SI, { p: [0, -4.4, 0.25], s: [1, 1, 0.3], m: 1 });
    for (i = 0; i < 5; i++) put(sa[1], cone(0.5, 2.6, 4), GD, { p: [-1.8 + i * 0.9, -10.2, 0.1], r: [PI, 0, 0], m: 0.6 });
    put(sa[1], panel(4.4, 4.4, 0.9, 1, 1), TC, { p: [0, -8.6, 0], g: 0.22 });
    /* torso: waist, ribcage, chest; clasped placket; satchel strap; layered mantle with rune studs */
    b = B.spine;
    put(b, lathe([7.35, -1.2, 6.9, 1.6, 6.65, 4.6, 6.9, 8.8], 16), RB, { s: [1, 1, 0.82], c2: RD });
    put(b, box(2.6, 9.4, 0.5), RM, { p: [0, 3.8, 5.45] });
    b = B.chest;
    put(b, lathe([6.85, -0.6, 7.5, 3.0, 8.25, 7.0, 8.45, 10.0, 7.8, 12.4, 6.0, 14.2, 3.5, 15.4, 2.7, 17.0], 16), RB, { s: [1, 1, 0.8], c2: RM });
    put(b, box(2.7, 11.5, 0.6), RM, { p: [0, 5.2, 6.25], r: [0.1, 0, 0] });
    for (i = 0; i < 3; i++) {
      put(b, box(4.6 - i * 0.5, 0.55, 0.5), SI, { p: [0, 2.2 + i * 2.7, 6.35 + i * 0.27], r: [0.1, 0, 0], m: 0.8 });
      for (sx = -1; sx <= 1; sx += 2) put(b, gem(0.5, 0.4, 0.01, 4), SID, { r: [HP, 0, 0], p: [sx * (2.3 - i * 0.25), 2.2 + i * 2.7, 6.5 + i * 0.27], m: 1 });
    }
    for (sx = -1; sx <= 1; sx += 2) put(b, box(0.7, 11.5, 0.5), SI, { p: [sx * 3.9, 5.2, 5.75], r: [0.1, 0, sx * 0.2], m: 0.7 });
    // mantle (capelet): two tiers, rolled silver edges, scalloped points with beads
    put(b, lathe([11.3, 8.9, 12.1, 9.2, 12.0, 9.8, 9.8, 12.2, 7.0, 14.2, 4.6, 15.9], 18), VI, { s: [1, 1, 0.86], c2: VID });
    put(b, ring(12.1, 0.55, 18, 4), SI, { p: [0, 9.5, 0], s: [1, 1, 0.86], m: 0.8 });
    put(b, lathe([8.4, 12.8, 8.9, 13.2, 6.6, 15.4, 4.4, 16.9], 16), RD, { s: [1, 1, 0.86], c2: RM });
    put(b, ring(8.85, 0.36, 16, 3), SI, { p: [0, 13.2, 0], s: [1, 1, 0.86], m: 0.8 });
    for (i = 0; i < 12; i++) {
      a = (i + 0.5) / 12 * TAU; pm = mat4([sin(a) * 11.7, 8.4, cos(a) * 11.7 * 0.86], [0, a, 0]);
      put(b, cone(2.1, 4.0, 4), VI, { r: [PI, 0, 0], s: [1, 1, 0.3], par: pm, c2: VID });
      put(b, gem(0.5, 0.5, 0.5, 4), SI, { p: [0, -2.4, 0.1], par: pm, m: 1 });
      pm = mat4([sin(a) * 10.75, 11.1, cos(a) * 10.75 * 0.86], [0, a, 0]);
      if (i % 2 === 0 && (abs(sin(a)) > 0.3 || cos(a) < 0)) rune(b, i, CY, pm, 0.72, { g: 0.85, tilt: -0.82 });
    }
    // brooch at the throat
    pm = mat4([0, 11.5, 9.0], [-0.55, 0, 0]);
    put(b, cyl(2.5, 2.5, 0.7, 10), SI, { r: [HP, 0, 0], par: pm, m: 1 });
    put(b, tor(2.5, 0.35, 4, 12), SID, { par: pm, p: [0, 0, 0.3], m: 1 });
    put(b, gem(1.6, 0.9, 0.01, 6), 0x4fbdf5, { r: [HP, 0, 0], p: [0, 0, 0.45], par: pm, g: 0.55 });
    for (sx = -1; sx <= 1; sx += 2) put(b, cone(0.55, 2.2, 4), SI, { p: [sx * 3.3, 0, 0.1], r: [0, 0, -sx * HP], s: [1, 1, 0.5], par: pm, m: 1 });
    // satchel strap across the chest and back with a buckle
    put(b, tor(8.9, 0.5, 4, 18), LE, { p: [0, 7.4, 0], r: [HP + 0.02, 0.62, 0], s: [1.0, 0.84, 1.7] });
    put(b, box(2.2, 2.6, 0.8), SI, { p: [3.0, 5.2, 6.4], r: [0.1, 0, -0.62], m: 1 });
    // back of the mantle: arcane sigil with the team panel
    pm = mat4([0, 11.7, -9.25], [0.52, PI, 0]);
    put(b, box(7.0, 2.6, 0.5), TC, { par: pm, g: 0.4 });
    put(b, box(7.6, 0.4, 0.6), SI, { p: [0, 1.5, 0], par: pm, m: 0.8 });
    put(b, box(7.6, 0.4, 0.6), SI, { p: [0, -1.5, 0], par: pm, m: 0.8 });
    put(b, gem(0.9, 1.1, 1.1, 4), SI, { p: [0, 0, 0.3], s: [1, 1, 0.35], par: pm, m: 1 });
    for (sx = -1; sx <= 1; sx += 2) put(b, gem(0.5, 0.6, 0.6, 4), SI, { p: [sx * 2.3, 0, 0.3], s: [1, 1, 0.35], par: pm, m: 1 });
    // back seam and lower-back lacing
    put(b, box(0.6, 8.6, 0.4), SID, { p: [0, 3.6, -6.55], r: [-0.06, 0, 0], m: 0.5 });
    for (i = 0; i < 3; i++) for (sx = -1; sx <= 1; sx += 2) put(b, box(2.6, 0.34, 0.4), SI, { p: [0, 1.4 + i * 2.2, -6.5 - i * 0.1], r: [0, 0, sx * 0.55], m: 0.6 });
    /* high collar (double sided): silver rim, lining, clasp */
    b = bone(D, 'collar', 'chest', 0, 14.5, 0, 1); b.shadow = false;
    put(b, lathe([5.0, 0, 5.6, 2.6, 6.6, 5.6, 7.5, 8.4], 16, PI * 0.36, PI * 1.28), VI, { p: [0, 0, -0.4], c2: VID });
    put(b, lathe([7.45, 7.6, 7.75, 8.0, 7.75, 8.7, 7.45, 8.9], 16, PI * 0.36, PI * 1.28), SI, { p: [0, 0, -0.4], m: 0.8 });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, box(0.6, 8.8, 0.5), SI, { p: [sx * 5.75, 4.4, 2.3], r: [-0.3, sx * 0.9, sx * 0.27], m: 0.8 });
      put(b, gem(0.7, 0.9, 0.9, 4), CY, { p: [sx * 6.95, 5.6, -1.7], r: [0, sx * 1.5, 0], s: [1, 1, 0.35], g: 0.9 });
    }
    put(b, gem(0.9, 1.2, 1.2, 4), TC, { p: [0, 5.2, -6.75], s: [1, 1, 0.35], g: 0.6 });
    /* head: sculpted face, beard, glowing eyes; pointed hood with rolled silver rim and drooping tail */
    b = B.head;
    faceHi(b, { skin: SK, skinD: SKD, eye: CY, eyeG: 1.5, white: 0xdff6ff, pupil: 0xf2fdff, brow: HAIR, lip: 0xb4705c, browA: 0.2 });
    put(b, sph(4.3, 8, 4, 0, TAU, 0, HP), HAIR, { p: [0, 8.9, 1.5], s: [0.93, 0.72, 0.9], c2: HAIRD });   // hair under the hood
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, horn([[0, 0, 0], [sx * 1.3, -0.25, -0.15], [sx * 2.5, -1.5, -0.8]], 0.62, 0.12, 5, 5), HAIR, { p: [sx * 0.25, 4.62, 5.3], c2: HAIRD });   // moustache
      put(b, sph(1.3, 6, 5), HAIR, { p: [sx * 3.0, 4.3, 2.9], s: [0.6, 1.5, 0.9], c2: HAIRD });                                                     // sideburns
    }
    put(b, horn([[0, 0, 0], [0, -2.0, 0.7], [0, -4.6, 1.0], [0, -7.4, 0.5]], 2.5, 0.25, 7, 8), HAIR, { p: [0, 3.9, 3.9], s: [1.12, 1, 0.66], c2: HAIRD });   // beard
    put(b, ring(1.25, 0.34, 8, 4), SI, { p: [0, -1.2, 4.5], s: [1.1, 1, 0.75], m: 1 });                                                                // beard ring
    hoodHi(b, { R: 6.5, y: 7.0, z: -0.6, open: 0.8, tilt: 0.16, s: [0.98, 1.2, 1.3], col: RB, col2: RD, inner: INK, rim: SI, rimR: 0.32, rimM: 0.7 });
    put(b, horn([[0, 10.2, -2.6], [0, 15.6, -5.4], [0, 16.6, -9.6], [0, 13.6, -12.8], [0, 11.2, -13.4]], 5.2, 0.5, 9, 9), RB, { c2: RM });
    for (i = 0; i < 3; i++) put(b, tor(2.2 - i * 0.62, 0.28, 4, 10), SI, { p: [0, 16.5 - i * i * 0.75, -8.6 - i * 2.0], r: [0.25 + i * 0.5, 0, 0], m: 0.8 });
    put(b, sph(1.4, 8, 6), TC, { p: [0, 10.6, -13.7], g: 0.55 });
    put(b, ring(0.95, 0.32, 8, 4), SI, { p: [0, 11.5, -13.5], r: [0.3, 0, 0], m: 1 });
    pm = mat4([0, 13.7, 5.0], [-0.72, 0, 0]);                                           // star badge on the brow of the hood
    put(b, gem(1.5, 0.5, 0.01, 4), SI, { r: [HP, 0, 0], par: pm, m: 1 });
    put(b, gem(0.8, 0.6, 0.01, 4), CY, { r: [HP, 0, 0], p: [0, 0, 0.25], par: pm, g: 1.2 });
    for (i = 0; i < 4; i++) put(b, cone(0.4, 1.7, 4), SI, { p: [cos(i * HP) * 2.0, sin(i * HP) * 2.0, 0], r: [0, 0, i * HP - HP], s: [1, 1, 0.5], par: pm, m: 1 });
    put(b, lathe([4.6, -0.2, 6.4, 0.3, 5.4, 2.0], 12), RB, { p: [0, -0.9, -0.9], s: [1, 1, 0.95], c2: RD });      // cowl gathered round the neck
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1; m = -sx;
      b = B['arm' + S];
      put(b, sph(3.7, 8, 6), VI, { p: [0, -0.3, 0], s: [1, 0.95, 1], c2: VID });
      put(b, lathe([3.5, 0.2, 3.55, -3.0, 3.15, -7.6, 3.0, -d.ua + 1.4, 3.3, -d.ua - 0.5], 10), RB, { c2: RD });
      put(b, ring(3.45, 0.35, 10, 4), SI, { p: [0, -3.4, 0], m: 0.8 });
      put(b, sph(3.25, 8, 5), RM, { p: [0, -d.ua, -0.3], s: [1, 0.8, 1] });               // elbow
      b = B['fore' + S];
      put(b, lathe([2.95, 0.4, 3.1, -2.8, 3.75, -7.2, 4.85, -d.fa + 0.3, 5.15, -d.fa - 0.9], 12), RB, { c2: VID });
      put(b, lathe([5.2, -d.fa - 0.9, 5.25, -d.fa + 0.6, 4.75, -d.fa + 1.1], 12), SI, { m: 0.8 });
      put(b, lathe([5.05, -d.fa - 0.85, 3.4, -d.fa + 0.4, 2.0, -d.fa + 2.4], 12, 0, TAU, true), VIK, {});   // lining inside the bell cuff
      put(b, ring(3.75, 0.36, 10, 3), SI, { p: [0, -7.0, 0], m: 0.8 });
      put(b, ring(3.2, 0.3, 8, 3), VI, { p: [0, -3.2, 0] });
      for (k = 0; k < 4; k++) { a = (k + 0.5) / 4 * TAU; rune(b, k + i, CY, mat4([sin(a) * 4.45, -d.fa + 2.9, cos(a) * 4.45], [0, a, 0]), 0.6, { g: 0.85, tilt: -0.1 }); }
      put(b, cyl(1.95, 1.85, 3.2, 8), GLVD, { p: [0, -d.fa - 0.3, 0] });                   // glove wrist
      b = B['hand' + S]; b.mat = 2; b.shadow = false;
      hand(b, m, GLV, GLVD, i === 1, 0.45);
      put(b, ring(1.95, 0.32, 8, 4), 0xe8fbff, { p: [0, -0.6, 0], s: [0.82, 1, 1.05], g: 0.9 });
      put(b, gem(0.7, 0.4, 0.01, 4), 0xe8fbff, { p: [-m * 1.35, -2.7, 0.3], r: [0, 0, m * HP], g: 1.2 });
      b = B['leg' + S]; put(b, cyl(3.4, 2.9, d.ul, 8), TR, { p: [0, -d.ul / 2, 0] });
      b = B['shin' + S];
      put(b, sph(3.0, 8, 5), TR, { p: [0, 0, 0.3] });
      put(b, cyl(2.9, 2.4, d.ll, 8), TR, { p: [0, -d.ll / 2, 0] });
      put(b, lathe([2.75, -d.ll + 0.2, 3.0, -d.ll + 4.0, 3.35, -d.ll + 8.6, 3.75, -d.ll + 9.6, 3.6, -d.ll + 10.6], 10), LE, { c2: LED });   // boot shaft with a folded cuff
      put(b, ring(3.4, 0.36, 10, 4), SI, { p: [0, -d.ll + 8.4, 0], m: 0.8 });
      put(b, box(1.5, 1.5, 0.7), SI, { p: [sx * 2.7, -d.ll + 8.4, 2.0], r: [0, sx * 0.9, 0], m: 1 });
      put(b, ring(3.15, 0.3, 10, 4), LED, { p: [0, -d.ll + 3.6, 0] });
      shoe(B['foot' + S], { col: LE, colD: LED, sole: 0x24160f, curl: 0.75 });
      put(B['foot' + S], gem(0.6, 0.5, 0.01, 4), SI, { p: [0, -0.9, 3.5], r: [HP - 0.7, 0, 0], m: 1 });
    }
    /* staff: carved shaft with a silver spiral inlay, wrapped grip, crescent head with prongs and charms; floating crystal */
    b = bone(D, 'weapon', 'handR', 0, -2.7, 0.4); b.rot = [HP, 0, 0];
    put(b, lathe([0.5, -29.2, 1.2, -28, 1.18, -8, 1.0, 0, 0.98, 20, 1.08, 38, 1.3, 44, 1.1, 46.6], 8), WD, { c2: WDD });
    var hp = []; for (i = 0; i <= 22; i++) { a = i / 22 * TAU * 2.5; hp.push([cos(a) * 1.08, 7 + i * 1.5, sin(a) * 1.08]); }
    put(b, horn(hp, 0.26, 0.26, 26, 3), SI, { m: 1 });
    put(b, cyl(1.36, 1.36, 8.4, 8), LE, { p: [0, 0, 0], c2: LED });
    for (i = 0; i < 6; i++) put(b, ring(1.42, 0.24, 6, 3), LED, { p: [0, -3.5 + i * 1.4, 0], r: [0, 0, 0.18] });
    for (k = -1; k <= 1; k += 2) put(b, ring(1.5, 0.38, 6, 4), SI, { p: [0, k * 4.6, 0], m: 1 });
    put(b, lathe([1.3, -27.2, 1.5, -27.6, 1.5, -29.4, 0.9, -30.6, 0.3, -33.6, 0, -34], 8), SI, { m: 1 });
    put(b, ring(1.4, 0.36, 8, 4), SI, { p: [0, -19, 0], m: 1 });
    put(b, lathe([1.2, 43.2, 1.7, 43.8, 1.7, 44.6, 1.2, 45.4, 2.2, 46.4, 2.4, 47.4, 1.6, 48.6, 1.0, 49.2], 10), GD, { m: 1, c2: GDD });
    put(b, tor(6.0, 1.0, 6, 20, PI * 1.36), GD, { p: [0, 54.7, 0], r: [0, 0, -HP - PI * 0.68], s: [1, 1, 0.8], m: 1, c2: GDD });
    put(b, tor(6.0, 0.36, 3, 16, PI * 1.2), SI, { p: [0, 54.7, 0], r: [0, 0, -HP - PI * 0.6], s: [1, 1, 2.1], m: 1 });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, cone(0.95, 4.6, 6), SI, { p: [sx * 5.05, 60.4, 0], r: [0, 0, sx * 0.62], m: 1 });
      put(b, sph(1.0, 6, 4), GD, { p: [sx * 5.55, 58.3, 0], m: 1 });
      put(b, ext([0, 0, 4.4, 2.8, 3.4, 0.4, 1.6, -1.7], 0.6, 0.15), SI, { p: [sx * 1.3, 46.0, 0], r: [0, sx > 0 ? 0 : PI, 0], m: 1 });
      put(b, cyl(0.13, 0.13, 3.6, 4), SI, { p: [sx * 6.2, 50.4, 0], m: 1 });                // hanging charm
      put(b, gem(0.7, 0.9, 1.5, 5), sx > 0 ? TC : CY, { p: [sx * 6.2, 47.8, 0], g: 0.8 });
      put(b, sph(0.4, 5, 3), SI, { p: [sx * 6.2, 52.2, 0], m: 1 });
    }
    put(b, gem(0.8, 1.0, 1.0, 4), CY, { p: [0, 47.0, 2.2], s: [1, 1, 0.4], g: 1.0 });
    put(b, gem(0.8, 1.0, 1.0, 4), CY, { p: [0, 47.0, -2.2], s: [1, 1, 0.4], g: 1.0 });
    b = bone(D, 'crystal', 'weapon', 0, 55.5, 0, 2); b.shadow = false;
    put(b, gem(2.75, 4.2, 4.6, 6, 1.4), CY, { g: 1.1 });
    put(b, gem(0.9, 1.5, 1.7, 5), 0xe8fbff, { p: [5.4, 1.2, 0], g: 1.3 });
    put(b, gem(0.75, 1.2, 1.4, 5), 0xe8fbff, { p: [-4.6, -2.2, 2.4], r: [0.2, 0, 0.3], g: 1.3 });
    put(b, gem(0.65, 1.1, 1.2, 5), 0xe8fbff, { p: [-1.5, 3.4, -5.0], r: [-0.3, 0, -0.2], g: 1.3 });
    put(b, gem(0.5, 0.9, 1.0, 5), 0xe8fbff, { p: [2.2, -4.4, -3.6], r: [0.3, 0, 0.2], g: 1.3 });
    D.drops.push({ bone: 'weapon', hand: 'handR', x: -22, z: -6, yaw: -0.5, y: 1.4 });
    D.sprites.push({ bone: 'crystal', p: [0, 0, 0], s: 24, col: 0x7fd4ff, op: 0.5, fx: 1 });
    D.fxBase = 0x9be7ff;
    return finalize(D);
  }

  /* ═════════════════════════════ SHADE ═════════════════════════════ */
  function buildShade(team) {
    var TC = teamHex(team);
    var CH = 0x3a3d4a, CHL = 0x4b4f60, DK = 0x22232c, LE = 0x4d4454, LED = 0x2d2832, PU = 0x7350e0, PUD = 0x432c96, PUV = 0x2b1c66, STR = 0x7a6248, STRD = 0x4d3c2a,
      BK = 0xcdc38c, STL = 0xd3dbe5, GR = 0xa6ff4d, VOID = 0x08080b;
    var D = newDef({ ul: 18.5, ll: 16.5, fh: 3.5, spine: 8, chest: 14, neck: 1.5, shW: 8.8, legX: 3.8, ua: 13, fa: 12 });
    var B = skeleton(D), d = D.dims, i, j, sx, S, b, k, a, par;
    D.sty = { stride: 0.92, knee: 1.35, lean: 0.42, bounce: 1.0, arm: 0.2, back: 7, run: 1, head: 1.1 };
    // hips: shaped pelvis, double belt, pouches, smoke bombs, crossed back sheaths
    b = B.hips;
    put(b, pkLathe([0.01, -5.2, 5.2, -4.4, 6.9, -2.2, 7.3, 0.6, 6.7, 3.4], 14), DK, { s: [1, 1, 0.8] });
    put(b, cyl(7.6, 7.6, 2.3, 14), STR, { p: [0, 3.1, 0], s: [1, 1, 0.82], c2: STRD });
    pkRivets(b, 12, 7.75, 3.1, 0.82, 0.36, BK, { m: 1, a0: 0.26 });
    put(b, box(3.6, 3.4, 0.9), LED, { p: [0, 3.1, 6.1] });
    put(b, tor(1.25, 0.36, 4, 8), BK, { p: [0, 3.1, 6.6], s: [1.1, 1, 1], m: 1 });
    put(b, box(0.5, 2.3, 0.5), BK, { p: [0, 3.1, 6.75], m: 1 });
    put(b, cyl(8.0, 8.0, 1.7, 14), LE, { p: [0, 1.0, 0], r: [0, 0, 0.2], s: [1, 1, 0.82] });
    for (sx = -1; sx <= 1; sx += 2) {   // belt pouches with flaps
      par = mat4([sx > 0 ? 5.9 : -6.6, sx > 0 ? 0.2 : -0.6, sx > 0 ? 3.7 : 1.2], [0, sx > 0 ? 0.7 : -1.3, 0]);
      put(b, box(3.3, 3.8, 2.5), STR, { par: par, c2: STRD });
      put(b, box(3.6, 1.7, 2.8), STRD, { p: [0, 1.3, 0], par: par });
      put(b, octa(0.42), BK, { p: [0, 0.6, 1.5], par: par, m: 1 });
    }
    for (i = 0; i < 3; i++) {   // smoke bombs on the back of the belt
      put(b, sph(1.5, 7, 5), VOID, { p: [-5.2 + i * 2.6, 0.6, -6.0 + abs(i - 1) * 0.5] });
      put(b, cyl(0.5, 0.5, 0.9, 5), BK, { p: [-5.2 + i * 2.6, 2.2, -6.0 + abs(i - 1) * 0.5], m: 1 });
      put(b, ring(1.52, 0.2, 7, 3), GR, { p: [-5.2 + i * 2.6, 0.6, -6.0 + abs(i - 1) * 0.5], g: 0.9 });
    }
    for (sx = -1; sx <= 1; sx += 2) {   // crossed back sheaths with spare blades
      par = mat4([sx * 2.6, 3.0, -7.2], [0.1, 0, sx * 0.62]);
      put(b, taper(2.3, 12.5, 1.3, 1.25, 1), LED, { par: par });
      put(b, box(2.9, 1.0, 1.6), BK, { p: [0, 6.0, 0], par: par, m: 1 });
      put(b, box(2.6, 0.8, 1.5), STR, { p: [0, 1.0, 0], par: par });
      put(b, cone(1.15, 2.4, 4), BK, { p: [0, -7.3, 0], r: [PI, 0, 0], par: par, m: 1 });
      put(b, cyl(0.7, 0.7, 4.2, 6), LE, { p: [0, 9.2, 0], par: par });
      put(b, box(3.2, 0.7, 1.1), BK, { p: [0, 6.9, 0], par: par, m: 1 });
      put(b, octa(0.95), BK, { p: [0, 11.7, 0], par: par, m: 1 });
    }
    // team half-cloak at the back hip
    var sa = chain(D, 'sash', 'hips', -3.0, 2.4, -6.4, [11, 10], 'back', { rest: 0.12, amp: 1.2 });
    put(sa[0], panel(7, 8.5, 11.4, 4, 1, 1.5), TC, { g: 0.2 });
    put(sa[1], panel(8.5, 7, 10, 4, 1, 1.5, 3.5), TC, { g: 0.2 });
    put(sa[0], panel(7.3, 8.3, 1.0, 4, 1, 1.5), VOID, { p: [0, -8.4, -0.2] });
    put(sa[1], panel(8.2, 7.4, 0.8, 4, 1, 1.5), VOID, { p: [0, -5.6, -0.2] });
    // waist: wrapped midriff
    b = B.spine;
    put(b, pkLathe([6.6, -0.6, 6.2, 2.5, 6.1, 5.5, 6.7, 9.2], 14, 6), CH, { s: [1, 1, 0.8], c2: DK });
    for (i = 0; i < 4; i++) put(b, ring(6.35 - (i === 1 || i === 2 ? 0.15 : 0), 0.34, 14, 3), i % 2 ? LED : DK, { p: [0, 0.9 + i * 2.0, 0], r: [0, 0, i % 2 ? 0.07 : -0.07], s: [1, 1, 0.8] });
    for (i = 0; i < 2; i++) put(b, taper(6.4, 3.4, 1.0, 0.86, 1), LE, { p: [0, 2.0 + i * 3.0, 4.7 - i * 0.1], c2: LED });
    for (i = 0; i < 3; i++) put(b, taper(3.0, 2.3, 1.0, 0.8, 1), i % 2 ? LE : LED, { p: [0, 1.4 + i * 2.5, -4.9] });
    // chest: tapered torso, stitched leather cuirass, bandoliers, shoulder guards, scarf
    b = B.chest;
    put(b, pkLathe([6.5, 0, 7.7, 3.5, 8.5, 8, 8.1, 11, 6.2, 13.3, 3.6, 14.7, 2.8, 15.8], 14, 12), CH, { s: [1, 1, 0.76], c2: DK });
    put(b, sph(1, 12, 7), LE, { p: [0, 8.0, 3.2], s: [7.3, 5.4, 3.7], c2: LED });
    put(b, sph(1, 10, 6), LE, { p: [0, 7.8, -3.0], s: [7.4, 5.8, 3.6], c2: LED });
    put(b, box(0.5, 9.4, 0.5), STRD, { p: [0, 8.0, 6.75] });
    for (i = 0; i < 5; i++) { put(b, box(1.5, 0.3, 0.4), STR, { p: [0, 4.4 + i * 1.8, 6.85 - abs(i - 2) * 0.12], r: [0, 0, i % 2 ? 0.5 : -0.5] }); }
    for (i = 0; i < 4; i++) put(b, taper(2.8, 2.2, 1.0, 0.78, 1), i % 2 ? LED : LE, { p: [0, 3.4 + i * 2.5, -6.4 - (i === 1 || i === 2 ? 0.35 : 0)] });
    for (i = 0; i < 4; i++) put(b, octa(0.34), BK, { p: [0, 4.0 + i * 2.5, -7.05 - (i === 1 || i === 2 ? 0.35 : 0)], m: 1 });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, ring(7.95, 0.8, 16, 4), STR, { p: [0, 6.6, 0], r: [0, 0, sx * 0.72], s: [1, 1, 0.82], c2: STRD });
      put(b, box(1.5, 1.5, 0.6), BK, { p: [sx * 2.9, 9.2, 6.55], r: [0, 0, PI / 4], m: 1 });
      put(b, octa(0.4), BK, { p: [sx * 5.4, 11.4, 5.0], m: 1 }); put(b, octa(0.4), BK, { p: [sx * 5.2, 4.3, -5.6], m: 1 });
    }
    put(b, box(2.8, 2.8, 0.9), BK, { p: [0, 6.6, 6.7], m: 1 }); put(b, octa(0.9), GR, { p: [0, 6.6, 7.2], s: [1, 1, 0.5], g: 1.2 });
    put(b, box(2.8, 2.8, 0.9), BK, { p: [0, 6.6, -6.9], m: 1 }); put(b, octa(0.9), TC, { p: [0, 6.6, -7.4], s: [1, 1, 0.5], g: 0.8 });
    for (i = 0; i < 3; i++) {   // throwing knives on the bandolier
      par = mat4([-2.4 - i * 1.5, 9.0 + i * 1.4, 6.55 - i * 0.3], [0, 0, 0.72]);
      put(b, taper(0.9, 2.6, 0.4, 0.2, 1), STL, { p: [0, -1.9, 0], r: [0, 0, PI], par: par, m: 1 });
      put(b, box(0.5, 1.5, 0.45), LED, { p: [0, 0.2, 0], par: par });
      put(b, tor(0.42, 0.16, 3, 6), BK, { p: [0, 1.35, 0], par: par, m: 1 });
    }
    // left shoulder: layered guard with spike · right: light cap
    put(b, dome(5.0, 10, 4), LE, { p: [d.shW + 0.4, 12.3, 0], r: [0, 0, -0.36], s: [1.12, 0.8, 1.18], c2: LED });
    put(b, ring(5.0, 0.42, 12, 3), STR, { p: [d.shW + 0.4, 12.3, 0], r: [0, 0, -0.36], s: [1.12, 1, 1.18] });
    put(b, dome(4.5, 10, 3), LED, { p: [d.shW + 2.6, 10.4, 0], r: [0, 0, -0.85], s: [1.1, 0.8, 1.14] });
    put(b, ring(4.5, 0.38, 12, 3), STR, { p: [d.shW + 2.6, 10.4, 0], r: [0, 0, -0.85], s: [1.1, 1, 1.14] });
    put(b, cone(1.0, 3.0, 5), BK, { p: [d.shW + 2.0, 16.1, 0], r: [0, 0, -0.36], m: 1 });
    pkRivets(b, 5, 4.5, 1.3, 1, 0.36, BK, { m: 1, a0: 0.5, arc: 2.2, par: mat4([d.shW + 0.4, 12.3, 0], [0, 0, -0.36], [1.12, 0.8, 1.18]) });
    put(b, dome(4.1, 10, 3), CHL, { p: [-d.shW - 0.3, 12.2, 0], r: [0, 0, 0.4], s: [1.08, 0.7, 1.12], c2: CH });
    put(b, ring(4.1, 0.36, 12, 3), LED, { p: [-d.shW - 0.3, 12.2, 0], r: [0, 0, 0.4], s: [1.08, 1, 1.12] });
    put(b, tor(4.9, 2.3, 7, 16), PU, { p: [0, 14.8, 0.2], r: [HP + 0.12, 0, 0], s: [1.12, 1.2, 1], c2: PUD });
    put(b, tor(5.3, 1.5, 5, 14), 0x6344cf, { p: [0.6, 13.6, 0.6], r: [HP + 0.22, 0.1, 0], s: [1.14, 1.2, 1], c2: PUD });
    put(b, sph(2.5, 8, 6), PU, { p: [2.6, 14.4, -5.6], c2: PUD });
    put(b, tor(1.5, 0.5, 4, 8), PUD, { p: [2.6, 14.4, -6.3], r: [0.4, 0.3, 0] });
    // head: void cowl, sculpted half-mask, slit eyes, peaked hood with tail
    b = B.head;
    put(b, cyl(2.6, 3.0, 3.2, 8), DK, { p: [0, 0.8, 0] });
    put(b, sph(4.5, 12, 8), VOID, { p: [0, 7.3, 0.6], s: [0.92, 0.95, 0.95] });
    put(b, sph(4.6, 12, 8), PUD, { p: [0, 5.2, 0.9], s: [0.92, 0.8, 0.98], c2: PUV });
    put(b, taper(1.3, 3.2, 1.5, 0.35, 0.4), PUD, { p: [0, 5.5, 5.05], c2: PUV });
    put(b, tor(4.3, 0.34, 3, 10, 1.9), PU, { p: [0, 6.9, 0.9], r: [HP, 0, 0.62], s: [0.98, 1.06, 1] });        // mask upper edge
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, sph(0.85, 8, 5), GR, { p: [sx * 1.85, 7.6, 4.55], r: [0, 0, sx * 0.3], s: [1.5, 0.5, 0.6], g: 1.9 });
      put(b, box(2.6, 0.55, 0.7), DK, { p: [sx * 1.9, 8.45, 4.6], r: [0, sx * 0.3, -sx * 0.32] });                   // brow shadow
      for (i = 0; i < 3; i++) put(b, box(1.5, 0.26, 0.4), VOID, { p: [sx * 2.5, 5.6 - i * 0.75, 4.42 - i * 0.16], r: [0, sx * 0.55, sx * 0.2] });   // vents
      put(b, octa(0.32), BK, { p: [sx * 3.75, 6.2, 2.9], m: 1 });
    }
    put(b, sph(6.3, 18, 10, HP + 0.72, TAU - 1.44), CH, { p: [0, 7.2, -0.3], s: [1, 1.06, 1.12], c2: DK });
    put(b, sph(5.2, 10, 7), VOID, { p: [0, 7.2, -1.3], s: [1.0, 1.06, 0.9] });
    put(b, sph(5.2, 12, 5, 0, TAU, 0, 1.0), CH, { p: [0, 8.4, 1.4], r: [0.5, 0, 0], s: [1.08, 1, 1.25], c2: DK });
    put(b, horn([[0, 11.6, -3.2], [0, 10.9, -7.0], [0, 7.8, -9.2], [0, 4.4, -9.6]], 3.3, 0.4, 7, 7), CH, { c2: DK });
    put(b, sph(4.6, 10, 6), CH, { p: [0, 3.4, -3.4], s: [1.15, 1, 0.95], c2: DK });
    // scarf tails (stream behind)
    var s1 = chain(D, 'scf', 'chest', 2.6, 14.2, -6.6, [9, 9, 9], 'stream', { rest: 0.35 });
    put(s1[0], panel(3.6, 4.2, 9.4, 2, 1, 0.4), PU, { c2: 0x6344cf });
    put(s1[1], panel(4.2, 4.4, 9.4, 2, 1, 0.4), 0x6344cf, { c2: 0x5438b6 });
    put(s1[2], panel(4.4, 3.2, 9, 3, 1, 0.4, 2.6), 0x5438b6, { c2: PUD });
    put(s1[2], panel(4.1, 3.6, 0.7, 2, 1, 0.4), PUV, { p: [0, -5.6, -0.15] });
    var s2 = chain(D, 'scg', 'chest', 0.6, 13.8, -6.9, [8, 8], 'stream', { rest: 0.5, amp: 1.3 });
    put(s2[0], panel(3.0, 3.4, 8.4, 2, 1, 0.3), 0x5c40c4, { c2: PUD });
    put(s2[1], panel(3.4, 2.2, 8, 3, 1, 0.3, 2.2), PUD, { c2: 0x33207a });
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      b = B['arm' + S];
      put(b, sph(3.5, 10, 7), CH, { p: [0, -0.4, 0], s: [1, 1.1, 1.05] });
      put(b, pkLimb(d.ua, [3.2, 3.5, 3.15, 2.8, 2.7], 10, 6), CH, { c2: DK });
      if (sx > 0) { put(b, cyl(3.5, 3.35, 2.8, 10), TC, { p: [0, -6.2, 0], g: 0.35 }); put(b, box(1.2, 5, 0.5), TC, { p: [2.6, -9.8, -2.0], r: [0.1, 0, -0.1], g: 0.35 }); put(b, ring(3.5, 0.26, 10, 3), VOID, { p: [0, -4.9, 0] }); put(b, ring(3.4, 0.26, 10, 3), VOID, { p: [0, -7.5, 0] }); }
      else { put(b, ring(3.3, 0.45, 10, 3), STR, { p: [0, -5.5, 0] }); put(b, ring(3.15, 0.4, 10, 3), STR, { p: [0, -7.6, 0], r: [0, 0, 0.3] }); put(b, box(1.1, 1.3, 0.6), BK, { p: [0, -5.5, 3.3], m: 1 }); }
      b = B['fore' + S];
      put(b, sph(3.0, 9, 6), LE, { c2: LED });
      put(b, cone(1.1, 2.6, 5), LED, { p: [0, 0.2, -3.0], r: [-HP - 0.3, 0, 0] });
      put(b, pkLimb(d.fa, [2.8, 3.0, 2.6, 2.25], 10, 5), DK, {});
      put(b, pkLimb(7.6, [3.2, 3.4, 3.15, 2.9], 10, 4), LE, { p: [0, -2.6, 0], c2: LED });
      put(b, ring(3.38, 0.4, 10, 3), STR, { p: [0, -4.2, 0] }); put(b, ring(3.08, 0.4, 10, 3), STR, { p: [0, -8.6, 0] });
      put(b, box(1.0, 1.0, 0.6), BK, { p: [sx * 3.3, -4.2, 0], r: [0, HP, 0], m: 1 }); put(b, box(1.0, 1.0, 0.6), BK, { p: [sx * 3.05, -8.6, 0], r: [0, HP, 0], m: 1 });
      put(b, taper(0.7, 7.4, 2.8, 1, 0.25), STL, { p: [sx * 3.45, -6.6, -0.5], m: 1 }); put(b, taper(0.9, 3.0, 1.6, 1, 0.6), BK, { p: [sx * 3.4, -3.6, -0.3], m: 1 });   // bracer fin blade
      for (j = 0; j < 4; j++) put(b, box(0.26, 0.9, 0.4), STR, { p: [-sx * 1.0, -4.0 - j * 1.5, 3.05 - j * 0.08], r: [0, 0, j % 2 ? 0.6 : -0.6] });
      b = B['hand' + S];
      pkGrip(b, sx, DK, PUD, { k: LE });
      put(b, ring(2.3, 0.3, 8, 3), PU, { p: [0, 0.3, 0] });
      b = B['leg' + S];
      put(b, pkLimb(d.ul, [4.1, 4.5, 4.1, 3.5, 3.25], 10, 6), CH, { c2: DK });
      put(b, ring(4.25, 0.5, 10, 3), STR, { p: [0, -6.5, 0] });
      put(b, box(1.2, 1.4, 0.6), BK, { p: [0, -6.5, 4.3], m: 1 });
      if (sx < 0) {   // thigh kunai holster
        put(b, taper(2.0, 8.0, 1.4, 1.2, 1), LED, { p: [-4.2, -10.2, 0.3] });
        put(b, ring(3.95, 0.45, 10, 3), STR, { p: [0, -11.2, 0] });
        for (j = -1; j <= 1; j += 2) { put(b, cyl(0.4, 0.4, 2.6, 5), LE, { p: [-4.6, -5.0, 0.3 + j * 0.8] }); put(b, tor(0.55, 0.18, 3, 6), BK, { p: [-4.6, -3.4, 0.3 + j * 0.8], r: [0, HP, 0], m: 1 }); }
      } else put(b, taper(3.0, 5.6, 0.9, 0.8, 1), LE, { p: [3.6, -9.6, 0.4], r: [0, HP, 0], c2: LED });
      b = B['shin' + S];
      put(b, sph(3.6, 10, 6), LE, { p: [0, 0, 0.9], s: [1, 1.12, 1.05], c2: LED });
      put(b, taper(2.4, 3.0, 1.2, 0.6, 1), LED, { p: [0, 0.3, 4.1] }); put(b, octa(0.4), BK, { p: [0, 0.2, 4.85], m: 1 });
      put(b, pkLimb(d.ll, [3.25, 3.6, 3.2, 2.6, 2.4], 10, 6), DK, {});
      for (k = 0; k < 4; k++) put(b, ring(3.2 - k * 0.2, 0.36, 10, 3), k % 2 ? STRD : STR, { p: [0, -5.6 - k * 2.6, 0], r: [0, 0, (k % 2 ? 0.25 : -0.25)] });
      put(b, pkLimb(3.4, [3.2, 3.35, 3.0], 10, 3), LE, { p: [0, -d.ll + 3.8, 0], c2: LED });
      // tabi boot
      b = B['foot' + S];
      pkBoot(b, DK, VOID, VOID, -3.55, 2.15);
      put(b, box(0.28, 1.5, 2.6), VOID, { p: [sx * 0.5, -2.0, 7.4] });
      put(b, ring(2.55, 0.36, 8, 3), STR, { p: [0, -1.7, 2.4], r: [HP, 0, 0], s: [1, 1, 0.9] });
      put(b, ring(2.7, 0.34, 8, 3), STR, { p: [0, -0.2, 0] });
    }
    // twin curved daggers (right: forward grip · left: reverse grip)
    function dagger(name, hand, flip) {
      var w = bone(D, name, hand, 0, -2.8, 0.3), q; w.rot = flip ? [-HP, PI, 0] : [HP, 0, 0];
      put(w, cyl(0.85, 0.8, 5.4, 7), LED, { p: [0, -0.4, 0] });
      for (q = 0; q < 4; q++) put(w, ring(0.92, 0.26, 6, 3), q % 2 ? STRD : STR, { p: [0, -2.2 + q * 1.15, 0], r: [0, 0, 0.3] });
      put(w, tor(1.15, 0.36, 4, 8), BK, { p: [0, -4.3, 0], r: [0, HP, 0], m: 1 });
      put(w, cyl(1.0, 1.0, 0.6, 6), BK, { p: [0, -3.0, 0], m: 1 });
      put(w, ext([-2.6, 0.9, -2.0, -0.5, 2.2, -0.5, 3.4, 1.3, 2.3, 0.6, -1.8, 0.6], 1.6, 0.2), BK, { p: [0, 2.5, 0], r: [0, HP, 0], m: 1 });
      put(w, sph(0.75, 6, 4), GR, { p: [0.85, 2.7, 0], g: 1.4 }); put(w, sph(0.75, 6, 4), GR, { p: [-0.85, 2.7, 0], g: 1.4 });
      put(w, ext([-1.5, 0, 1.9, 0, 2.9, 5, 4.4, 11, 6.6, 17, 7.6, 21, 4.2, 16.5, 1.2, 11, -0.9, 5.5], 0.7, 0.3), STL, { p: [0, 3.0, 0], r: [0, HP, 0], s: 0.86, m: 1 });
      put(w, ext([1.3, 1, 2.3, 5, 3.8, 11, 5.6, 16.4, 3.4, 11.4, 1.3, 5.6], 1.5, 0), GR, { p: [0, 3.0, 0], r: [0, HP, 0], s: 0.86, g: 0.55 });
      for (q = 0; q < 3; q++) put(w, cone(0.5, 1.3, 3), STL, { p: [0, 6.4 + q * 1.7, 1.15 + q * 0.2 - (q + 6.4 / 1.7) * 0.0], r: [-HP - 0.5, 0, 0], m: 1 });   // back-edge serrations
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
    var WH = 0xf4eedf, WH2 = 0xece5d3, CR = 0xd9cdb0, CRD = 0xb3a584, GD = 0xeab64e, GDD = 0xb07f2a, SK = 0xe3b08c, SKD = 0xbf8763, RED = 0xd0483a, GL = 0xffe9a0,
      INK = 0x7d6f58, BRN = 0x5a3a2a, BOOK = 0x8a2f2a, BOOKD = 0x5e1c1a, PAGE = 0xfff7e2;
    var D = newDef({ ul: 19, ll: 17, fh: 4, spine: 8, chest: 15.5, neck: 2, shW: 9.6, legX: 3.8, ua: 13, fa: 12 });
    var B = skeleton(D), d = D.dims, i, j, sx, S, b, a, k, pm, r, m, ro;
    D.sty = { stride: 0.5, knee: 0.9, lean: 0.14, bounce: 0.9, arm: 0.25, back: 8, run: 1, robe: 1, head: 1.1 };
    /* hips: plated gold girdle with a sun buckle, prayer beads, flask, rear pouch */
    b = B.hips;
    put(b, lathe([5.6, -4.6, 7.4, -2.4, 8.0, 0.4, 7.8, 3.2, 7.2, 5.4], 16), WH, { s: [1, 1, 0.82], c2: CR });
    put(b, lathe([8.0, 1.8, 8.45, 2.1, 8.45, 4.6, 8.0, 4.9], 20), GD, { s: [1, 1, 0.82], m: 1, c2: GDD });
    for (k = -1; k <= 1; k += 2) put(b, ring(8.5, 0.24, 18, 3), GDD, { p: [0, 3.35 + k * 1.2, 0], s: [1, 1, 0.82], m: 1 });
    for (i = 0; i < 12; i++) { a = (i + 0.5) / 12 * TAU; if (abs(sin(a)) > 0.3 || cos(a) < 0) put(b, gem(0.75, 0.45, 0.01, 4), i % 2 ? RED : GL, { p: [sin(a) * 8.5, 3.35, cos(a) * 8.5 * 0.82], r: [HP, 0, -a], g: i % 2 ? 0.4 : 0.5 }); }
    pm = mat4([0, 3.3, 7.0], [0, 0, 0]);
    put(b, cyl(2.9, 2.9, 0.9, 12), GD, { r: [HP, 0, 0], par: pm, m: 1, c2: GDD });
    put(b, tor(2.9, 0.36, 4, 14), GDD, { p: [0, 0, 0.4], par: pm, m: 1 });
    put(b, gem(1.5, 0.8, 0.01, 6), RED, { r: [HP, 0, 0], p: [0, 0, 0.5], par: pm, g: 0.55 });
    for (i = 0; i < 8; i++) { a = i / 8 * TAU; put(b, cone(0.62, i % 2 ? 1.5 : 2.4, 4), GD, { p: [cos(a) * (3.4 + (i % 2 ? 0.2 : 0.6)), sin(a) * (3.4 + (i % 2 ? 0.2 : 0.6)), 0], r: [0, 0, a - HP], s: [1, 1, 0.5], par: pm, m: 1 }); }
    for (i = 0; i < 9; i++) { k = i / 8; put(b, gem(0.72, 0.72, 0.72, 4), i % 4 === 0 ? RED : GDD, { p: [6.9 + sin(k * PI) * 0.7, 1.8 - sin(k * PI) * 6.4, 5.0 - k * 6.4], m: i % 4 === 0 ? 0 : 0.8, g: i % 4 === 0 ? 0.3 : 0 }); }
    put(b, cyl(0.14, 0.14, 2.6, 4), GDD, { p: [7.6, -5.6, 1.9], m: 1 });
    put(b, tor(1.25, 0.3, 4, 10), GD, { p: [7.6, -8.0, 1.9], r: [0, HP * 0.6, 0], m: 1 });                 // sun pendant
    put(b, gem(0.7, 0.4, 0.4, 6), GL, { p: [7.6, -8.0, 1.9], r: [HP, 0, HP * 0.6], g: 0.9 });
    // holy-water flask on the right hip
    pm = mat4([-7.6, -0.6, 3.4], [0.05, -0.9, 0.06]);
    put(b, lathe([0.5, -2.4, 1.5, -2.0, 1.75, -0.4, 1.3, 1.0, 0.6, 1.6, 0.6, 2.3], 8), 0xbfe8ff, { par: pm, g: 0.5 });
    put(b, ring(0.72, 0.24, 6, 3), GD, { p: [0, 2.3, 0], par: pm, m: 1 });
    put(b, cyl(0.45, 0.55, 0.8, 6), BRN, { p: [0, 2.9, 0], par: pm });
    put(b, lathe([1.8, -0.9, 1.85, -0.2], 8), GD, { par: pm, m: 1 });
    put(b, box(0.9, 3.4, 0.4), BRN, { p: [0, 2.6, -1.1], par: pm });
    // rear: satchel with a gold sun clasp and the team gem on the girdle
    pm = mat4([0, -0.6, -7.3], [0, PI, 0]);
    put(b, box(7.4, 5.2, 2.6), CR, { par: pm, c2: CRD });
    put(b, taper(7.8, 3.0, 3.0, 0.94, 0.9), WH2, { p: [0, 1.6, 0.1], r: [PI, 0, 0], par: pm });
    put(b, box(7.9, 0.5, 0.4), GD, { p: [0, 0.3, 1.55], par: pm, m: 0.8 });
    put(b, cyl(1.2, 1.2, 0.5, 8), GD, { p: [0, 0.2, 1.6], r: [HP, 0, 0], par: pm, m: 1 });
    put(b, gem(0.7, 0.4, 0.01, 6), TC, { p: [0, 0.2, 1.85], r: [HP, 0, 0], par: pm, g: 0.7 });
    for (sx = -1; sx <= 1; sx += 2) put(b, box(1.0, 4.6, 0.5), BRN, { p: [sx * 2.6, 2.4, -0.6], par: pm });
    /* robe skirt: pleated alb with an orphrey (gold front band), embroidered hem, cream under-robe showing below */
    var sk = chain(D, 'sk', 'hips', 0, 1.2, 0, [13, 13, 12.5], 'skirt');
    var sr = [8.0, 11.2, 14.2, 17.0], sc = [WH, WH2, 0xe2d9c2, CR], fa = [0, 0.035, 0.075, 0.115];
    for (i = 0; i < 3; i++) {
      ro = { a0: fa[i], a1: fa[i + 1], F: 8, n: 36, ny: 2 };
      put(sk[i], robe(sr[i], sr[i + 1], 13.2, ro), sc[i], { c2: sc[i + 1], s: [1, 1, 0.9] });
      put(sk[i], robe(sr[i], sr[i + 1], 13.2, { a0: fa[i], a1: fa[i + 1], F: 8, n: 4, ny: 2, t0: -0.2, tl: 0.4, off: 0.18 }), GD, { c2: GDD, s: [1, 1, 0.9], m: 0.5 });
      for (sx = -1; sx <= 1; sx += 2) put(sk[i], robe(sr[i], sr[i + 1], 13.2, { a0: fa[i], a1: fa[i + 1], F: 8, n: 1, ny: 2, t0: sx * 0.235 - 0.022, tl: 0.044, off: 0.24 }), RED, { s: [1, 1, 0.9] });
      a = 0; r = robeR(a, 0.5, sr[i], sr[i + 1], ro) + 0.36;
      put(sk[i], gem(1.25, 1.6, 1.6, 4), i === 1 ? RED : WH, { p: [0, -6.6, r * 0.9], r: [-0.23, 0, 0], s: [1, 1, 0.25], g: i === 1 ? 0.4 : 0 });
    }
    ro = { a0: fa[2], a1: fa[3], F: 8, n: 36, ny: 1 };
    ro.off = 0.2; ro.v0 = 0.8; ro.v1 = 1.0; put(sk[2], robe(sr[2], sr[3], 13.2, ro), GD, { s: [1, 1, 0.9], m: 0.7, c2: GDD });
    ro.off = 0.18; ro.v0 = 0.7; ro.v1 = 0.75; put(sk[2], robe(sr[2], sr[3], 13.2, ro), RED, { s: [1, 1, 0.9] });
    ro.off = 0.18; ro.v0 = 0.3; ro.v1 = 0.33; put(sk[2], robe(sr[2], sr[3], 13.2, ro), GD, { s: [1, 1, 0.9], m: 0.6 });
    ro = { a0: fa[2] * 0.8, a1: fa[3] * 0.8, F: 8, n: 32, ny: 1, v0: 0.82, v1: 1.12 };
    put(sk[2], robe(sr[2] - 0.8, sr[3] - 1.0, 13.2, ro), CRD, { s: [1, 1, 0.9], c2: 0x978868 });                  // under-robe
    ro = { a0: fa[2], a1: fa[3], F: 8 };
    for (i = 0; i < 12; i++) {
      a = (i + 0.5) / 12 * TAU; if (abs(a - PI) > PI - 0.4) continue;
      r = robeR(a, 0.52, sr[2], sr[3], ro) + 0.25; pm = mat4([sin(a) * r, -6.8, cos(a) * r * 0.9], [0, a, 0]);
      put(sk[2], gem(i % 2 ? 0.8 : 1.15, 1.2, 1.2, 4), GD, { r: [-0.22, 0, 0], s: [1, 1, 0.25], par: pm, m: 0.8 });
      if (i % 2 === 0) for (k = -1; k <= 1; k += 2) put(sk[2], gem(0.42, 0.5, 0.5, 4), RED, { p: [k * 1.9, 0, 0.05], r: [-0.22, 0, 0], s: [1, 1, 0.3], par: pm });
    }
    /* torso: fitted alb, gold gorget, tiered pauldrons, sun medallion */
    b = B.spine;
    put(b, lathe([7.65, -1.2, 7.15, 1.6, 6.9, 4.6, 7.1, 8.8], 16), WH, { s: [1, 1, 0.82], c2: CR });
    b = B.chest;
    put(b, lathe([7.05, -0.6, 7.8, 3.0, 8.7, 7.0, 9.0, 10.2, 8.4, 12.8, 6.4, 14.6, 3.6, 15.8, 2.8, 17.6], 16), WH, { s: [1, 1, 0.8], c2: CR });
    put(b, lathe([12.2, 9.6, 12.9, 9.9, 12.8, 10.5, 10.4, 12.9, 7.4, 14.9, 5.0, 16.5], 18), WH, { s: [1, 1, 0.86], c2: CR });   // shoulder cape
    put(b, ring(12.9, 0.62, 18, 4), GD, { p: [0, 10.2, 0], s: [1, 1, 0.86], m: 1 });
    for (i = 0; i < 12; i++) { a = (i + 0.5) / 12 * TAU; if (abs(sin(a)) < 0.25 && cos(a) > 0) continue; put(b, gem(0.6, 0.8, 0.8, 4), i % 2 ? RED : GD, { par: mat4([sin(a) * 11.5, 11.8, cos(a) * 11.5 * 0.86], [0, a, 0]), r: [-0.8, 0, 0], s: [1, 1, 0.3], m: i % 2 ? 0 : 0.9 }); }
    put(b, lathe([5.6, 15.2, 5.7, 16.2, 4.9, 17.6, 4.3, 18.6, 4.6, 19.0], 14), GD, { m: 1, c2: GDD });                        // gorget
    put(b, ring(5.75, 0.3, 14, 3), GDD, { p: [0, 15.6, 0], m: 1 });
    for (sx = -1; sx <= 1; sx += 2) {
      pm = mat4([sx * (d.shW + 0.9), 13.4, 0], [0, 0, -sx * 0.38]);
      put(b, dome(5.0, 10, 4), GD, { s: [1.12, 0.74, 1.18], par: pm, m: 1, c2: GDD });
      put(b, ring(5.0, 0.42, 10, 3), GDD, { s: [1.12, 1, 1.18], par: pm, m: 1 });
      put(b, dome(3.7, 8, 3), GD, { p: [-sx * 0.6, 1.5, 0], s: [1.1, 0.8, 1.15], par: pm, m: 1, c2: GDD });
      put(b, ring(3.7, 0.3, 8, 3), GDD, { p: [-sx * 0.6, 1.5, 0], s: [1.1, 1, 1.15], par: pm, m: 1 });
      put(b, lathe([0.9, 3.9, 1.1, 4.4, 0.5, 5.2, 0, 7.4], 6), GD, { p: [-sx * 0.6, 0, 0], par: pm, m: 1 });
      put(b, gem(0.9, 0.5, 0.01, 6), RED, { p: [sx * 4.6, 1.6, 0], r: [0, 0, -sx * 1.15], par: pm, g: 0.45 });
      for (k = -1; k <= 1; k += 2) put(b, cone(0.7, 2.6, 4), GD, { p: [sx * 4.0, -0.9, k * 3.6], r: [PI, 0, 0], s: [1, 1, 0.5], par: pm, m: 1 });
      put(b, box(3.6, 8.8, 0.8), GD, { p: [sx * 3.9, 12.9, 7.2], r: [0.36, 0, -sx * 0.12], c2: GDD, m: 0.4 });      // stole over the shoulders
      put(b, box(3.6, 9.2, 0.8), GD, { p: [sx * 3.9, 13.6, -6.5], r: [-0.4, 0, sx * 0.12], c2: GDD, m: 0.4 });
      for (k = -1; k <= 1; k += 2) put(b, box(0.4, 8.8, 0.3), RED, { p: [sx * 3.9 + k * 1.45, 12.9, 7.62], r: [0.36, 0, -sx * 0.12] });
      for (k = -1; k <= 1; k += 2) put(b, box(0.4, 9.2, 0.3), RED, { p: [sx * 3.9 + k * 1.45, 13.6, -6.95], r: [-0.4, 0, sx * 0.12] });
    }
    pm = mat4([0, 9.3, 7.5], [-0.15, 0, 0]);
    put(b, cyl(2.5, 2.5, 0.8, 12), GD, { r: [HP, 0, 0], par: pm, m: 1 });
    put(b, gem(1.25, 0.7, 0.01, 6), RED, { r: [HP, 0, 0], p: [0, 0, 0.45], par: pm, g: 0.55 });
    for (i = 0; i < 8; i++) { a = i / 8 * TAU; put(b, cone(0.55, 1.9, 4), GD, { p: [cos(a) * 3.2, sin(a) * 3.2, 0], r: [0, 0, a - HP], s: [1, 1, 0.5], par: pm, m: 1 }); }
    put(b, tor(6.4, 0.3, 3, 12, PI * 0.5), GDD, { p: [0, 15.6, 5.2], r: [0.35, 0, PI * 1.25], s: [0.75, 1, 1], m: 1 });         // medallion chain
    put(b, box(1.6, 8.0, 0.4), CR, { p: [0, 3.6, -6.9], r: [-0.05, 0, 0] });
    for (i = 0; i < 3; i++) put(b, gem(0.6, 0.6, 0.6, 4), GD, { p: [0, 1.4 + i * 2.4, -7.1], s: [1, 1, 0.3], m: 1 });
    /* stole: two long gold bands down the front, embroidered, team-coloured ends, fringe */
    for (i = 0; i < 2; i++) {
      sx = i ? -1 : 1;
      var st = chain(D, 'st' + (i ? 'R' : 'L'), 'chest', sx * 3.9, 9.4, 8.1, [13, 13.5], 'front', { amp: 0.8 });
      put(st[0], panel(3.6, 3.7, 13.4, 2, 2, -0.3), GD, { c2: GDD, m: 0.35 });
      for (k = -1; k <= 1; k += 2) put(st[0], box(0.4, 13.2, 0.3), RED, { p: [k * 1.45, -6.7, 0.1] });
      put(st[0], gem(1.1, 1.5, 1.5, 4), WH, { p: [0, -4.2, 0.2], s: [1, 1, 0.2] });
      put(st[0], gem(0.7, 0.9, 0.9, 4), RED, { p: [0, -9.6, 0.2], s: [1, 1, 0.25], g: 0.3 });
      put(st[1], panel(3.7, 4.0, 13.5, 2, 2, -0.3), GDD, { c2: GD, m: 0.35 });
      for (k = -1; k <= 1; k += 2) put(st[1], box(0.4, 8.0, 0.3), RED, { p: [k * 1.5, -3.6, 0.1] });
      put(st[1], gem(0.9, 1.2, 1.2, 4), WH, { p: [0, -3.4, 0.2], s: [1, 1, 0.2] });
      put(st[1], box(4.2, 4.8, 0.45), TC, { p: [0, -9.7, 0.1], g: 0.35 });
      put(st[1], box(4.4, 0.5, 0.55), GD, { p: [0, -7.2, 0.1], m: 1 });
      put(st[1], box(4.4, 0.5, 0.55), GD, { p: [0, -12.2, 0.1], m: 1 });
      put(st[1], gem(1.05, 1.4, 1.4, 4), GD, { p: [0, -9.7, 0.4], s: [1, 1, 0.3], m: 1 });
      for (k = 0; k < 5; k++) put(st[1], cone(0.45, 2.6, 4), GD, { p: [-1.8 + k * 0.9, -13.8, 0.05], r: [PI, 0, 0], m: 0.5 });
    }
    /* scapular down the back: gold borders, sun emblem in the team colour, tasselled hem */
    var sp = chain(D, 'scp', 'chest', 0, 12.6, -7.6, [16, 15.5], 'back', { rest: 0.06, amp: 0.8, stream: 0.5 });
    put(sp[0], panel(10.5, 12, 16.4, 4, 2, 1.6), WH, { c2: WH2 });
    put(sp[1], panel(12, 13, 15.5, 4, 2, 1.6), WH2, { c2: CR });
    put(sp[1], box(12.6, 1.2, 0.4), GD, { p: [0, -14.6, 0.75], m: 0.7 });
    put(sp[1], box(11.6, 0.4, 0.4), RED, { p: [0, -13.2, 0.7] });
    for (i = 0; i < 5; i++) put(sp[1], gem(0.55, 0.5, 2.6, 4), GD, { p: [-5.6 + i * 2.8, -15.7, 0.8 - abs(i - 2) * 0.15], m: 0.8 });
    for (sx = -1; sx <= 1; sx += 2) {
      put(sp[0], box(1.0, 16.4, 0.4), GD, { p: [sx * 5.3, -8.2, 0.9], r: [0, 0, sx * 0.045], m: 0.6 });
      put(sp[1], box(1.0, 15, 0.4), GD, { p: [sx * 6.0, -7.4, 0.9], r: [0, 0, sx * 0.03], m: 0.6 });
      put(sp[0], box(0.3, 15.6, 0.35), RED, { p: [sx * 4.3, -8.2, 0.55], r: [0, 0, sx * 0.045] });
    }
    pm = mat4([0, -9.8, -0.3], [0, PI, 0]);
    put(sp[0], gem(1.3, 1.9, 1.9, 4), GD, { s: [1, 1, 0.25], par: pm, m: 1 });
    for (i = 0; i < 4; i++) put(sp[0], gem(0.5, 0.7, 0.7, 4), RED, { p: [cos(i * HP) * 2.6, sin(i * HP) * 2.6, 0], s: [1, 1, 0.3], par: pm });
    put(sp[0], box(7.6, 0.4, 0.3), GD, { p: [0, -3.4, 0.2], m: 0.6 });
    pm = mat4([0, -6.3, -0.45], [0, PI, 0]);
    put(sp[1], cyl(3.1, 3.1, 0.5, 10), GD, { r: [HP, 0, 0], par: pm, m: 1 });
    put(sp[1], gem(1.6, 0.6, 0.01, 8), GL, { r: [HP, 0, 0], p: [0, 0, 0.3], par: pm, g: 0.7 });
    put(sp[1], tor(4.5, 0.62, 4, 14), TC, { par: pm, g: 0.45 });
    for (i = 0; i < 12; i++) { a = i / 12 * TAU; k = i % 2 ? 1.8 : 3.2; put(sp[1], cone(0.8, k, 4), GD, { p: [cos(a) * (5.3 + k / 2), sin(a) * (5.3 + k / 2), 0], r: [0, 0, a - HP], s: [1, 1, 0.4], par: pm, m: 1 }); }
    /* head: serene face, hood with gold rim, jewelled circlet, veil */
    b = B.head;
    faceHi(b, { skin: SK, skinD: SKD, eye: 0x7a5230, white: 0xf6f1e8, brow: 0x8a6a4a, lip: 0xb4705c, browA: -0.06, lidA: 0.3 });
    put(b, sph(4.3, 8, 4, 0, TAU, 0, HP), 0xc9a36a, { p: [0, 8.9, 1.4], s: [0.94, 0.72, 0.92], c2: 0x9a7444 });
    hoodHi(b, { R: 6.2, y: 7.1, z: -0.6, open: 0.83, tilt: 0.12, s: [1.0, 1.14, 1.24], col: WH, col2: CR, inner: INK, rim: GD, rimR: 0.3, rimM: 0.9 });
    pm = mat4([0, 9.2, 6.9], [-0.25, 0, 0]);
    put(b, gem(1.7, 0.5, 0.01, 4), GD, { r: [HP, 0, 0], s: [0.85, 1.25, 1], par: pm, m: 1 });
    put(b, gem(1.0, 0.6, 0.01, 6), RED, { r: [HP, 0, 0], p: [0, 0, 0.3], s: [0.85, 1.2, 1], par: pm, g: 0.6 });
    put(b, cone(0.5, 2.6, 4), GD, { p: [0, 2.6, 0], s: [1, 1, 0.5], par: pm, m: 1 });
    for (sx = -1; sx <= 1; sx += 2) { put(b, gem(0.55, 0.4, 0.01, 4), RED, { p: [sx * 5.0, 10.1, 3.6], r: [HP, 0, -sx * 0.95], g: 0.4 }); put(b, cone(0.4, 1.8, 4), GD, { p: [sx * 1.9, 9.5, 6.6], r: [-0.25, 0, -sx * 0.9], s: [1, 1, 0.5], m: 1 }); }
    put(b, lathe([6.0, 7.2, 6.4, 3.0, 7.4, -1.4, 8.3, -4.8], 12, PI * 0.5, PI), WH, { p: [0, 0, -0.9], c2: CR });   // veil
    put(b, lathe([8.3, -4.2, 8.5, -4.8, 8.4, -5.4], 12, PI * 0.5, PI), GD, { p: [0, 0, -0.9], m: 0.7 });
    put(b, lathe([4.6, -0.4, 6.4, 0.2, 5.4, 1.9], 12), WH, { p: [0, -0.9, -0.8], c2: CR });
    /* halo: floating sun-disc with faceted rays, beaded inner ring and gems */
    b = bone(D, 'halo', 'head', 0, 8.6, -7.8, 2); b.shadow = false;
    put(b, tor(10.4, 0.95, 4, 28), GD, { g: 0.6, m: 0.6 });
    put(b, tor(11.5, 0.3, 3, 24), GL, { g: 0.9 });
    put(b, tor(7.4, 0.45, 3, 20), GL, { g: 0.9 });
    for (i = 0; i < 12; i++) { a = (i + 0.5) / 12 * TAU; put(b, gem(0.5, 0.5, 0.5, 4), GD, { p: [cos(a) * 8.9, sin(a) * 8.9, 0], g: 0.6, m: 0.5 }); }
    for (i = 0; i < 12; i++) {
      a = i / 12 * TAU; k = (i % 2) ? 4.6 : 8.4;
      put(b, gem(1.5, k, 0.9, 4), GD, { p: [cos(a) * 12.4, sin(a) * 12.4, 0], r: [0, 0, a - HP], s: [1, 1, 0.42], g: 0.6, m: 0.5 });
      if (i % 3 === 0) put(b, gem(1.0, 1.0, 1.0, 4), RED, { p: [cos(a) * 10.4, sin(a) * 10.4, 0], r: [0, 0, a], s: [1, 1, 1.1], g: 0.7 });
    }
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1; m = -sx;
      b = B['arm' + S];
      put(b, sph(3.5, 8, 6), WH, { p: [0, -0.3, 0], c2: CR });
      put(b, lathe([3.4, 0.2, 3.55, -3.0, 3.25, -7.6, 3.1, -d.ua + 1.4, 3.4, -d.ua - 0.5], 10), WH, { c2: CR });
      put(b, lathe([3.5, -6.6, 3.6, -7.0, 3.6, -8.6, 3.45, -9.0], 10), GD, { m: 1 });
      put(b, gem(0.7, 0.4, 0.01, 4), RED, { p: [sx * 3.55, -7.8, 0], r: [0, 0, -sx * HP], g: 0.4 });
      put(b, sph(3.3, 8, 5), WH2, { p: [0, -d.ua, -0.3], s: [1, 0.8, 1] });
      b = B['fore' + S];
      put(b, lathe([3.05, 0.4, 3.2, -2.8, 3.85, -7.2, 4.95, -d.fa + 0.3, 5.25, -d.fa - 0.9], 12), WH, { c2: CR });
      put(b, lathe([5.3, -d.fa - 0.9, 5.35, -d.fa + 0.9, 4.8, -d.fa + 1.4], 12), GD, { m: 1 });
      put(b, lathe([5.15, -d.fa - 0.85, 3.4, -d.fa + 0.4, 2.0, -d.fa + 2.4], 12, 0, TAU, true), CRD, {});
      put(b, ring(4.35, 0.26, 10, 3), RED, { p: [0, -d.fa + 2.4, 0] });
      for (k = 0; k < 5; k++) { a = (k + 0.5) / 5 * TAU; put(b, gem(0.55, 0.7, 0.7, 4), GD, { par: mat4([sin(a) * 4.2, -d.fa + 3.9, cos(a) * 4.2], [0, a, 0]), s: [1, 1, 0.3], m: 0.9 }); }
      put(b, cyl(1.95, 1.85, 3.2, 8), SK, { p: [0, -d.fa - 0.3, 0], c2: SKD });
      put(b, ring(2.05, 0.4, 8, 4), GD, { p: [0, -d.fa - 0.9, 0], m: 1 });                 // bangle
      b = B['hand' + S];
      hand(b, m, SK, SKD, i === 1, 0);
      put(b, ring(0.62, 0.22, 6, 3), GD, { p: [i ? m * 0.45 : m * 0.3, i ? -4.5 : -5.0, i ? -0.25 : -0.42], r: [0, 0, i ? 0 : m * 0.22], m: 1 });
      b = B['leg' + S]; put(b, cyl(3.4, 2.9, d.ul, 8), CRD, { p: [0, -d.ul / 2, 0] });
      b = B['shin' + S];
      put(b, sph(3.0, 8, 5), CRD, { p: [0, 0, 0.3] });
      put(b, cyl(2.9, 2.4, d.ll, 8), CRD, { p: [0, -d.ll / 2, 0] });
      put(b, lathe([2.75, -d.ll + 0.2, 3.0, -d.ll + 4.0, 3.3, -d.ll + 8.0, 3.6, -d.ll + 8.6], 10), WH, { c2: CR });
      put(b, ring(3.4, 0.45, 10, 4), GD, { p: [0, -d.ll + 7.8, 0], m: 1 });
      put(b, taper(2.6, 6.4, 1.0, 0.7, 1), GD, { p: [0, -d.ll + 4.2, 2.7], r: [-0.06, 0, 0], m: 1, c2: GDD });    // greave plate
      put(b, gem(0.6, 0.4, 0.01, 4), RED, { p: [0, -d.ll + 5.6, 3.25], r: [HP, 0, 0], g: 0.4 });
      b = B['foot' + S];
      shoe(b, { col: WH, colD: CR, sole: GDD, curl: 0.08, len: 0.94 });
      put(b, sph(2.2, 6, 3, 0, TAU, 0, HP), GD, { p: [0, -2.75, 5.6], s: [0.92, 0.72, 1.25], m: 1, c2: GDD });       // gold toe cap
      put(b, ring(3.1, 0.36, 8, 3), GD, { p: [0, 1.6, 0], m: 1 });
      put(b, box(4.9, 0.8, 1.2), GD, { p: [0, -1.5, 1.9], r: [0.5, 0, 0], m: 0.9 });
    }
    /* censer-mace: wrapped grip, flanged cage round a glowing core, crown finial, chained thurible */
    b = bone(D, 'weapon', 'handR', 0, -2.7, 0.4); b.rot = [HP, 0, 0];
    put(b, lathe([1.05, -8.4, 1.0, 0, 1.0, 20, 1.1, 26.4], 8), WH, { c2: CR });
    put(b, cyl(1.32, 1.32, 8.6, 8), BRN, { p: [0, 0, 0] });
    for (i = 0; i < 5; i++) put(b, ring(1.38, 0.24, 6, 3), GDD, { p: [0, -3.5 + i * 1.4, 0], r: [0, 0, 0.18], m: 0.8 });
    for (k = -1; k <= 1; k += 2) put(b, ring(1.45, 0.4, 8, 4), GD, { p: [0, k * 4.7, 0], m: 1 });
    for (i = 0; i < 3; i++) put(b, ring(1.2, 0.36, 8, 3), GD, { p: [0, 9.5 + i * 6.2, 0], m: 1 });
    put(b, lathe([0, -12.6, 0.9, -11.6, 1.9, -10.2, 1.9, -9.2, 1.2, -8.2], 8), GD, { m: 1, c2: GDD });
    put(b, gem(0.9, 0.5, 2.4, 5), RED, { p: [0, -12.2, 0], g: 0.4 });
    put(b, lathe([1.2, 25.6, 2.6, 26.6, 2.6, 27.4, 1.6, 28.4, 1.5, 29.0], 10), GD, { m: 1, c2: GDD });
    put(b, sph(3.2, 8, 6), GL, { p: [0, 33, 0], g: 1.0 });
    for (i = 0; i < 6; i++) {
      pm = mat4([0, 33, 0], [0, i / 6 * TAU, 0]);
      put(b, ext([1.2, -5.2, 4.4, -3.4, 5.4, -2.2, 6.2, 1.8, 5.0, 2.6, 3.6, 5.6, 1.2, 6.6], 0.9, 0), GD, { par: pm, m: 1 });
      put(b, cone(0.6, 1.8, 4), GD, { p: [6.9, 1.9, 0], r: [0, 0, -HP], par: pm, m: 1 });
    }
    put(b, ring(3.9, 0.4, 12, 4), GDD, { p: [0, 33, 0], m: 1 });
    put(b, lathe([1.4, 38.8, 2.3, 39.4, 2.3, 40.0, 1.5, 40.6, 1.2, 41.6, 1.9, 42.2, 0.9, 43.4, 0, 46.6], 8), GD, { m: 1 });
    for (i = 0; i < 4; i++) put(b, cone(0.45, 1.8, 4), GD, { p: [cos(i * HP) * 2.2, 42.9, sin(i * HP) * 2.2], r: [sin(i * HP) * 0.5, 0, -cos(i * HP) * 0.5], m: 1 });
    put(b, gem(0.8, 0.9, 0.9, 6), RED, { p: [0, 47.2, 0], g: 0.6 });
    for (i = 0; i < 5; i++) put(b, tor(0.62, 0.2, 3, 6), GDD, { p: [2.5 + i * 0.3, 26.2 - i * 1.15, 0], r: [0, i % 2 ? HP : 0, 0], m: 0.9 });
    pm = mat4([3.9, 19.0, 0], [0, 0, 0]);
    put(b, lathe([0, -2.9, 1.0, -2.5, 2.1, -1.0, 2.2, 0.2, 1.7, 1.0], 8), GDD, { par: pm, m: 1 });
    put(b, lathe([1.7, 1.0, 1.9, 1.3, 1.3, 2.2, 0.5, 2.6, 0.3, 3.2], 8), GD, { par: pm, m: 1 });
    put(b, ring(2.25, 0.3, 8, 3), GD, { p: [0, 0.2, 0], par: pm, m: 1 });
    for (i = 0; i < 4; i++) put(b, gem(0.5, 0.6, 0.6, 4), GL, { p: [cos(i * HP + 0.8) * 2.0, -0.6, sin(i * HP + 0.8) * 2.0], par: pm, g: 1.3 });
    put(b, gem(0.6, 0.4, 1.6, 5), GD, { p: [0, -3.2, 0], par: pm, m: 1 });
    /* open tome: bound boards, fanned page blocks, glowing script, ribbon, clasp and corner caps */
    b = bone(D, 'tome', 'handL', 0, -3.6, 3.4, 2); b.rot = [HP + 0.5, 0, 0]; b.shadow = false;
    for (sx = -1; sx <= 1; sx += 2) {
      pm = mat4([0, 0, 0], [0, 0, sx * 0.22]);
      put(b, box(7.6, 0.75, 10.8), BOOK, { p: [sx * 3.8, 0.75, 0], par: pm, c2: BOOKD });
      put(b, box(6.8, 0.5, 9.8), 0xe7dcc0, { p: [sx * 3.55, 1.35, 0], par: pm });
      put(b, box(6.6, 0.5, 9.6), PAGE, { p: [sx * 3.5, 1.8, 0], par: pm, g: 0.1 });
      put(b, panel(6.4, 6.4, 9.4, 3, 1, -0.22), PAGE, { p: [sx * 3.4, 2.32, -4.7], r: [-HP, 0, 0], par: pm, g: 0.14 });
      for (i = 0; i < 5; i++) put(b, box(4.6 - (i % 2) * 1.2, 0.1, 0.42), GL, { p: [sx * 3.4 - (i % 2) * 0.6, 2.42, -3.4 + i * 1.6], par: pm, g: 0.6 });
      put(b, gem(0.8, 0.9, 0.9, 4), sx > 0 ? RED : GD, { p: [sx * 3.4, 2.44, 3.5], r: [HP, 0, 0], s: [1, 0.15, 1], par: pm, g: 0.5 });
      for (i = -1; i <= 1; i += 2) put(b, taper(1.9, 1.1, 1.9, 0.8, 0.8), GD, { p: [sx * 6.75, 0.8, i * 4.6], par: pm, m: 1 });
      put(b, cyl(1.5, 1.5, 0.3, 8), GD, { p: [sx * 3.8, 0.3, 0], par: pm, m: 1 });
      put(b, gem(0.9, 0.4, 0.01, 6), sx > 0 ? TC : RED, { p: [sx * 3.8, 0.15, 0], r: [PI, 0, 0], par: pm, g: 0.6 });
    }
    put(b, cyl(0.95, 0.95, 11.0, 6), BOOKD, { p: [0, 0.35, 0], r: [HP, 0, 0] });
    for (i = -1; i <= 1; i++) put(b, ring(1.0, 0.24, 6, 3), GD, { p: [0, 0.35, i * 3.4], r: [HP, 0, 0], m: 1 });
    put(b, box(0.9, 0.2, 6), RED, { p: [0.5, 1.6, -7.4], r: [0.3, 0, 0] });
    put(b, cone(0.6, 1.4, 4), RED, { p: [0.5, 0.6, -10.4], r: [PI + 0.3, 0, 0], s: [1, 1, 0.3] });
    put(b, box(2.2, 0.5, 1.3), GD, { p: [8.6, 1.9, 0], r: [0, 0, 0.22], m: 1 });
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
      HR = 0x9a3f1c, HRD = 0x6e2a12, FW = 0xf0eadb, WD = 0x9a642f, WDD = 0x5a3719, TAN = 0xdcae5c, TRS = 0x5e4a33, TRSD = 0x47372a, STL = 0xd3dbe5, INK = 0x14301c, FUR = 0xb9a583, FURD = 0x7d6a4c;
    var D = newDef({ ul: 19, ll: 17, fh: 4, spine: 8, chest: 14.5, neck: 1.8, shW: 8.8, legX: 3.8, ua: 13, fa: 12.5 });
    var B = skeleton(D), d = D.dims, i, j, sx, S, b, a, k, R, par, c, w0, w1;
    D.sty = { stride: 0.88, knee: 1.25, lean: 0.3, bounce: 1.2, arm: 0.6, back: 9, run: 1, head: 1.12 };
    function scales(bn, y, rad, zs, n, off, col) {
      for (var q = 0; q < n; q++) { var an = (q + off) / n * TAU; put(bn, cone(1.75, 3.6, 4), col, { r: [PI, 0, 0], s: [1, 1, 0.3], par: mat4([sin(an) * rad, y, cos(an) * rad * zs], [0, an, 0]), m: 0.9, flat: true }); }
    }
    // hips: scale skirt, tooled belt, pouches, hunting knife
    b = B.hips;
    put(b, pkLathe([0.01, -5.0, 5.4, -4.2, 6.9, -2, 7.3, 0.6, 6.9, 3.2], 12), LTD, { s: [1, 1, 0.8] });
    put(b, cyl(7.7, 10.4, 9.5, 14), MLD, { p: [0, -2.6, 0], s: [1, 1, 0.84], c2: 0x3d4c46, m: 0.5 });
    scales(b, -1.0, 8.7, 0.84, 11, 0, ML); scales(b, -3.8, 9.6, 0.84, 12, 0.5, 0x8aa094); scales(b, -6.4, 10.4, 0.84, 13, 0, ML);
    put(b, cyl(7.9, 7.9, 2.5, 14), LT, { p: [0, 3.3, 0], s: [1, 1, 0.82], c2: LTD });
    put(b, ring(7.95, 0.3, 14, 3), LTD, { p: [0, 4.5, 0], s: [1, 1, 0.82] }); put(b, ring(7.95, 0.3, 14, 3), LTD, { p: [0, 2.1, 0], s: [1, 1, 0.82] });
    pkRivets(b, 10, 8.05, 3.3, 0.82, 0.36, TAN, { m: 1, a0: 0.5, arc: TAU - 1.0 });
    put(b, tor(1.5, 0.4, 4, 8), TAN, { p: [0, 3.3, 6.7], s: [1.15, 1, 1], m: 1 });
    put(b, box(0.5, 2.6, 0.5), TAN, { p: [0.3, 3.3, 6.9], m: 1 });
    put(b, box(2.2, 1.9, 0.7), LTD, { p: [-2.6, 3.3, 6.45] });
    par = mat4([-6.2, 0.4, 3.2], [0, -0.85, 0]);
    put(b, box(3.9, 4.4, 2.8), LT, { par: par, c2: LTD });
    put(b, box(4.2, 1.9, 3.1), LTD, { p: [0, 1.6, 0], par: par });
    put(b, octa(0.45), TAN, { p: [0, 0.9, 1.65], par: par, m: 1 });
    put(b, box(0.4, 1.2, 0.3), TAN, { p: [0, 0.2, 1.5], par: par });
    par = mat4([6.6, 0.2, -1.0], [0, 1.45, 0]);                                    // herb / potion satchel on the left hip
    put(b, box(3.4, 3.8, 2.4), GND, { par: par }); put(b, box(3.7, 1.5, 2.7), GN, { p: [0, 1.4, 0], par: par });
    put(b, cyl(0.7, 0.7, 2.6, 6), 0x7fd0c0, { p: [0.2, 3.2, 0], par: par, g: 0.5 }); put(b, cyl(0.5, 0.5, 0.7, 5), WD, { p: [0.2, 4.7, 0], par: par });
    par = mat4([4.6, 0.4, -6.2], [0.05, 0, -0.5]);                                 // hunting knife across the small of the back
    put(b, taper(2.0, 9.4, 1.4, 1.2, 1), LTD, { p: [0.4, -1.4, 0], par: par });
    put(b, box(2.5, 0.8, 1.6), TAN, { p: [0.4, 2.8, 0], par: par, m: 1 });
    put(b, box(2.3, 0.6, 1.6), LT, { p: [0.4, -2.0, 0], par: par });
    put(b, cyl(0.75, 0.7, 3.8, 6), WD, { p: [0.4, 5.3, 0], par: par, c2: WDD });
    put(b, box(2.8, 0.6, 1.1), STL, { p: [0.4, 3.4, 0], par: par, m: 1 });
    put(b, sph(0.95, 6, 4), TAN, { p: [0.4, 7.4, 0], par: par, m: 1 });
    var sa = chain(D, 'sash', 'hips', 4.4, 2.2, 6.9, [10, 9.5], 'front', { amp: 1.0 });
    put(sa[0], panel(4.2, 4.6, 10.4, 2, 1, -0.4), TC, { g: 0.22 });
    put(sa[1], panel(4.6, 3.6, 9.5, 3, 1, -0.4, 2.2), TC, { g: 0.22 });
    put(sa[1], panel(4.4, 4.0, 0.8, 2, 1, -0.4), FW, { p: [0, -5.6, 0.15] });
    b = B.spine;
    put(b, cyl(6.4, 6.9, 9.4, 14), MLD, { p: [0, 4, 0], s: [1, 1, 0.8], m: 0.5 });
    scales(b, 6.6, 6.9, 0.8, 10, 0.5, ML); scales(b, 3.8, 7.0, 0.8, 10, 0, 0x8aa094);
    // chest: scale hauberk, quiver harness, leaf mantle
    b = B.chest;
    put(b, pkLathe([6.4, 0, 7.5, 3.5, 8.3, 8, 7.9, 11, 6.0, 13.4, 3.4, 15, 2.6, 16.2], 14, 10), MLD, { s: [1, 1, 0.78], m: 0.5 });
    scales(b, 2.0, 7.0, 0.78, 10, 0, ML); scales(b, 4.8, 7.4, 0.78, 11, 0.5, 0x8aa094); scales(b, 7.6, 7.9, 0.78, 11, 0, ML);
    put(b, ring(8.15, 0.85, 16, 4), LT, { p: [0, 6.8, 0], r: [0, 0, 0.68], s: [1, 1, 0.8], c2: LTD });
    put(b, tor(1.3, 0.36, 4, 8), TAN, { p: [1.2, 5.6, 6.85], r: [0, 0, 0.68], m: 1 });
    put(b, box(2.6, 3.0, 0.7), LTD, { p: [1.2, 5.6, 6.5], r: [0, 0, 0.68] });
    for (i = 0; i < 3; i++) put(b, octa(0.34), TAN, { p: [3.4 + i * 1.5, 7.6 + i * 1.5, 6.1 - i * 0.55], m: 1 });
    put(b, pkLathe([11.2, 9.3, 10.7, 10.6, 9.0, 12.4, 6.6, 14.2, 4.9, 15.4, 4.5, 16.4], 16, 8), GN, { s: [1, 1, 0.9], c2: GND });
    put(b, ring(11.1, 0.55, 16, 3), GNL, { p: [0, 9.5, 0], s: [1, 1, 0.9] });
    put(b, ring(4.7, 0.6, 12, 3), GNL, { p: [0, 16.3, 0], s: [1, 1, 0.9] });
    for (i = 0; i < 12; i++) {   // leaf-cut mantle hem with veins
      a = (i + 0.5) / 12 * TAU; par = mat4([sin(a) * 10.8, 7.2, cos(a) * 10.8 * 0.9], [0, a, 0]);
      put(b, ext([0, -3.4, 2.2, -0.6, 2.4, 2.2, -2.4, 2.2, -2.2, -0.6], 0.5, 0), i % 2 ? GN : 0x2e6e3a, { par: par, c2: GND });
      put(b, box(0.3, 4.4, 0.3), GNL, { p: [0, -0.4, 0.3], par: par });
    }
    put(b, cyl(2.3, 2.3, 0.9, 10), TAN, { p: [0, 11.6, 8.9], r: [HP - 0.5, 0, 0], m: 1 });
    put(b, octa(1.4), TC, { p: [0, 11.8, 9.6], r: [-0.5, 0, 0], s: [1, 1, 0.5], g: 0.8 });
    for (sx = -1; sx <= 1; sx += 2) put(b, box(2.4, 0.7, 0.5), TAN, { p: [sx * 3.2, 11.5, 8.5], r: [-0.5, 0, sx * 0.25], m: 1 });
    // feathered left shoulder
    put(b, dome(4.8, 10, 4), LT, { p: [d.shW + 0.9, 12.6, 0], r: [0, 0, -0.38], s: [1.15, 0.78, 1.2], c2: LTD });
    put(b, ring(4.8, 0.45, 12, 3), TAN, { p: [d.shW + 0.9, 12.6, 0], r: [0, 0, -0.38], s: [1.15, 1, 1.2], m: 1 });
    pkRivets(b, 5, 4.3, 1.5, 1, 0.36, TAN, { m: 1, a0: 0.4, arc: 2.3, par: mat4([d.shW + 0.9, 12.6, 0], [0, 0, -0.38], [1.15, 0.78, 1.2]) });
    for (i = 0; i < 6; i++) {
      k = i - 2.5; par = mat4([d.shW + 2.2, 14.4, k * 1.7], [k * 0.2, 0, -1.25 - abs(k) * 0.12 - (i % 2) * 0.35]);
      put(b, ext([0, 0, 1.5, 2.6, 1.7, 8.2, 0, 12.5, -1.7, 8.2, -1.5, 2.6], 0.3, 0), FW, { par: par, c2: 0xcfc6ae });
      put(b, ext([1.7, 8.0, 0, 12.6, -1.7, 8.0, 0, 6.6], 0.45, 0), TC, { par: par, g: 0.3 });
      put(b, box(0.3, 11, 0.5), 0x8b7d62, { p: [0, 5.5, 0], par: par });
      if (i % 2) { par = mat4([d.shW + 1.6, 13.4, k * 1.9], [k * 0.26, 0, -1.9 - abs(k) * 0.1]); put(b, ext([0, 0, 1.2, 2.0, 1.3, 5.6, 0, 8.4, -1.3, 5.6, -1.2, 2.0], 0.3, 0), 0xcfc6ae, { par: par, c2: 0x9c8f72 }); }
    }
    // quiver + fletched arrows (on the back, over the right shoulder)
    par = mat4([-1.2, 6.4, -9.4], [0.16, 0, 0.52]);
    put(b, pkLathe([0.01, -12.6, 2.3, -12.2, 2.7, -10, 2.9, 0, 3.3, 11.5], 12), LT, { par: par, c2: LTD });
    put(b, ring(3.35, 0.6, 12, 4), TAN, { p: [0, 11.3, 0], par: par, m: 1 });
    put(b, ring(3.05, 0.45, 12, 3), LTD, { p: [0, 2, 0], par: par }); put(b, ring(2.85, 0.45, 12, 3), TAN, { p: [0, -8, 0], par: par, m: 1 });
    put(b, cylO(3.5, 3.3, 2.2, 12), FUR, { p: [0, 10.6, 0], par: par, c2: FURD });
    put(b, ext([0, -2.6, 1.7, 0, 0, 2.6, -1.7, 0], 0.4, 0.1), GNL, { p: [0, -3, -3.0], par: par });
    for (i = 0; i < 6; i++) put(b, box(0.9, 0.24, 0.3), TAN, { p: [(i % 2 ? 0.45 : -0.45), 4.0 + i * 0.95, -3.12], r: [0, 0, i % 2 ? 0.6 : -0.6], par: par });
    for (i = 0; i < 6; i++) {
      a = i / 6 * TAU; k = i === 5 ? 0 : 1.55; var ax = cos(a) * k, az = sin(a) * k, hh = 16 + (i * 7 % 4) * 1.1;
      put(b, cyl(0.3, 0.3, 9, 4), WD, { p: [ax, hh - 4, az], par: par });
      for (j = 0; j < 3; j++) put(b, ext([0, -2.4, 1.35, -1.8, 1.35, 1.6, 0, 2.4], 0.16, 0), j ? TC : FW, { p: [ax, hh - 1.5, az], r: [0, a + j * TAU / 3, 0], par: par, g: j ? 0.4 : 0.1 });
      put(b, cyl(0.42, 0.42, 0.8, 4), FW, { p: [ax, hh + 1.2, az], par: par });
    }
    // head: sculpted face, fringe, hood with tip
    b = B.head;
    put(b, pkLathe([2.6, -0.9, 2.2, 1.4, 2.5, 3.4], 10), SKD, {});
    put(b, sph(4.6, 14, 10), SK, { p: [0, 6.6, 0.9], s: [0.88, 1.08, 0.94], c2: SKD });
    put(b, sph(3.1, 10, 7), SK, { p: [0, 4.5, 2.0], s: [0.98, 0.82, 0.98], c2: SKD });                        // jaw + chin
    put(b, taper(1.0, 2.3, 1.5, 0.45, 0.4), SK, { p: [0, 6.2, 5.2] });
    put(b, sph(0.62, 6, 4), 0xd49a74, { p: [0, 5.35, 5.55], s: [1.15, 0.8, 0.9] });
    put(b, sph(0.9, 6, 4), 0xa8604c, { p: [0, 4.3, 4.88], s: [1.15, 0.3, 0.45] });
    put(b, sph(0.7, 6, 4), 0xbf7a62, { p: [0, 3.95, 4.8], s: [0.9, 0.3, 0.45] });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, sph(0.64, 8, 5), 0xf4f0e6, { p: [sx * 1.7, 7.05, 4.66], s: [1.3, 0.85, 0.5] });
      put(b, sph(0.4, 6, 4), 0x3f8a4a, { p: [sx * 1.66, 7.05, 4.9], s: [1, 1, 0.45] });
      put(b, sph(0.2, 5, 3), 0x0c0c0c, { p: [sx * 1.64, 7.05, 5.05], s: [1, 1, 0.4] });
      put(b, octa(0.1), 0xffffff, { p: [sx * 1.5, 7.22, 5.14] });
      put(b, box(1.75, 0.26, 0.4), 0x3a2414, { p: [sx * 1.72, 7.56, 4.78], r: [0, sx * 0.22, -sx * 0.1] });      // lash line
      put(b, box(1.9, 0.42, 0.42), HR, { p: [sx * 1.75, 8.25, 4.82], r: [0, sx * 0.25, -sx * 0.18] });
      put(b, sph(1.0, 6, 4), SK, { p: [sx * 2.5, 5.6, 3.9], s: [1, 0.9, 0.6] });                               // cheekbone
      put(b, box(1.8, 0.35, 0.3), TC, { p: [sx * 2.55, 5.65, 4.4], r: [0, sx * 0.55, sx * 0.3], g: 0.4 });
      put(b, box(1.2, 0.3, 0.3), TC, { p: [sx * 2.75, 5.0, 4.15], r: [0, sx * 0.6, sx * 0.3], g: 0.4 });
      put(b, horn([[sx * 3.3, 9.2, 3.2], [sx * 3.9, 6.4, 3.3], [sx * 3.6, 3.2, 3.6], [sx * 3.0, 0.6, 4.3]], 1.35, 0.45, 6, 6), HR, { c2: HRD });   // side lock
      put(b, ring(0.75, 0.26, 6, 3), TC, { p: [sx * 3.45, 2.4, 3.8], g: 0.4 });
    }
    put(b, sph(4.6, 10, 6), HR, { p: [0, 10.1, 1.2], s: [0.97, 0.5, 0.93], c2: HRD });
    for (i = -2; i <= 2; i++) put(b, horn([[i * 1.2, 10.9, 3.0], [i * 1.35 + 0.3, 9.9, 4.75], [i * 1.5 + 0.7, 8.75, 5.1]], 1.05, 0.3, 4, 5), i % 2 ? HR : 0xa9471f, { c2: HRD });
    put(b, sph(6.3, 18, 10, HP + 0.88, TAU - 1.76), GN, { p: [0, 7.3, -0.4], s: [1, 1.08, 1.08], c2: GND });
    put(b, sph(5.2, 10, 7), INK, { p: [0, 7.3, -1.4], s: [1.0, 1.08, 0.9] });
    hoodTrim(b, 6.4, 7.3, -0.4, 0.88, GNL, 0.45);
    put(b, horn([[0, 12.2, -2.2], [0, 13.6, -6], [0, 11.6, -9.4], [0, 8.2, -10.6]], 3.6, 0.5, 7, 8), GN, { c2: GND });
    put(b, ring(1.15, 0.36, 6, 3), TAN, { p: [0, 9.4, -10.1], r: [0.5, 0, 0], m: 1 });
    put(b, sph(4.4, 10, 6), GN, { p: [0, 2.6, -3.6], s: [1.2, 1, 0.9], c2: GND });
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      b = B['arm' + S];
      put(b, sph(3.45, 9, 6), GN, { p: [0, -0.4, 0], s: [1, 1.08, 1.04] });
      put(b, pkLimb(d.ua, [3.2, 3.45, 3.1, 2.85, 2.8], 10, 6), GN, { c2: GND });
      put(b, ring(2.95, 0.3, 10, 3), GND, { p: [0, -10.4, 0], r: [0, 0, 0.12] }); put(b, ring(3.0, 0.3, 10, 3), GND, { p: [0, -11.7, 0], r: [0, 0, -0.1] });
      if (sx < 0) { put(b, cyl(3.5, 3.35, 2.2, 10), TC, { p: [0, -5.5, 0], g: 0.35 }); put(b, ring(3.5, 0.24, 10, 3), FW, { p: [0, -4.5, 0] }); put(b, ring(3.4, 0.24, 10, 3), FW, { p: [0, -6.5, 0] }); }
      b = B['fore' + S];
      put(b, sph(3.0, 9, 6), GND, {});
      put(b, taper(2.6, 3.4, 1.0, 0.7, 1), LT, { p: [0, 0, -2.8], c2: LTD });
      put(b, pkLimb(d.fa, [2.75, 2.95, 2.6, 2.3], 10, 5), GND, {});
      put(b, pkLimb(8.4, [3.25, 3.5, 3.2, 2.95], 10, 4), LT, { p: [0, -2.8, 0], c2: LTD });
      put(b, ring(3.42, 0.4, 10, 3), TAN, { p: [0, -3.0, 0], m: 1 });
      put(b, ring(3.0, 0.36, 10, 3), LTD, { p: [0, -11.0, 0] });
      for (k = 0; k < 4; k++) { put(b, box(1.9, 0.26, 0.3), TAN, { p: [0, -4.6 - k * 1.6, (sx > 0 ? 1 : -1) * 0 + 3.3 - k * 0.1], r: [0, 0, 0.55] }); put(b, box(1.9, 0.26, 0.3), TAN, { p: [0, -4.6 - k * 1.6, 3.3 - k * 0.1], r: [0, 0, -0.55] }); }
      if (sx > 0) put(b, taper(2.8, 6.4, 0.7, 0.8, 1), LTD, { p: [-3.25, -6.8, 0], r: [0, HP, 0] });   // string guard on the bow arm
      b = B['hand' + S];
      pkGrip(b, sx, sx < 0 ? LT : LTD, LTD, { gy: -2.7, th: SK, k: sx < 0 ? TAN : LT });
      b = B['leg' + S];
      put(b, pkLimb(d.ul, [4.1, 4.45, 4.0, 3.5, 3.3], 10, 6), TRS, { c2: TRSD });
      put(b, box(0.3, d.ul - 4, 0.4), TRSD, { p: [sx * 4.2, -d.ul / 2, 0], r: [0, 0, -sx * 0.045] });
      if (sx > 0) { put(b, ring(4.2, 0.42, 10, 3), LT, { p: [0, -7.5, 0] }); put(b, box(3.0, 3.4, 1.6), LT, { p: [4.4, -9.8, 0.4], c2: LTD }); put(b, box(3.3, 1.3, 1.9), LTD, { p: [4.4, -8.6, 0.4] }); put(b, octa(0.36), TAN, { p: [5.45, -9.3, 0.4], m: 1 }); }
      b = B['shin' + S];
      put(b, sph(3.5, 9, 6), LT, { p: [0, 0, 0.8], s: [1, 1.1, 1.05], c2: LTD });
      put(b, taper(2.3, 2.8, 1.1, 0.6, 1), LTD, { p: [0, 0.3, 4.0] });
      put(b, pkLimb(d.ll, [3.2, 3.5, 3.1, 2.7, 2.6], 10, 5), TRS, { c2: TRSD });
      put(b, pkLathe([3.05, -d.ll - 0.2, 3.1, -d.ll + 3, 3.55, -d.ll + 7.4, 3.9, -d.ll + 11.6], 10, 6), LT, { c2: LTD });
      put(b, pkLathe([4.0, -7.6, 4.55, -7.0, 4.6, -5.2, 4.15, -4.4], 10), LTD, {});
      put(b, cylO(4.75, 4.6, 1.5, 10), FUR, { p: [0, -4.0, 0], c2: FURD });
      for (k = 0; k < 4; k++) { put(b, box(2.5, 0.3, 0.4), TAN, { p: [0, -8.6 - k * 2.0, 3.72 - k * 0.2], r: [0, 0, 0.4], m: 0.3 }); put(b, box(2.5, 0.3, 0.4), TAN, { p: [0, -8.6 - k * 2.0, 3.72 - k * 0.2], r: [0, 0, -0.4], m: 0.3 }); }
      b = B['foot' + S];
      pkBoot(b, LT, LTD, 0x2a1b10, -4.1, 2.3);
      put(b, ring(2.75, 0.36, 8, 3), LTD, { p: [0, -1.8, 2.6], r: [HP, 0, 0], s: [1, 1, 0.9] });
      put(b, box(1.2, 1.0, 0.5), TAN, { p: [sx * 2.2, -1.6, 2.6], r: [0, HP, 0], m: 1 });
    }
    // cloak with leaf-green border, hem band and crest
    var cw = [18, 20, 21.5, 21.5, 18], cc = [GN, 0x2e6e3a, 0x286233, 0x225529, GND];
    var cp = chain(D, 'cape', 'chest', 0, 12.4, -7.9, [13.5, 13.5, 13.5, 13], 'back', { rest: 0.12, stream: 0.85 });
    for (i = 0; i < 4; i++) {
      c = 4.2; w0 = cw[i]; w1 = cw[i + 1];
      put(cp[i], panel(w0, w1, 13.9, 8, 2, c, i === 3 ? 5.5 : 0), cc[i], { c2: cc[i + 1] });
      k = 4 * c * (0.25 - (0.5 - 1.4 / w0) * (0.5 - 1.4 / w0));
      for (sx = -1; sx <= 1; sx += 2) put(cp[i], panel(1.1, 1.1, i === 3 ? 12.6 : 13.9, 1, 1, 0), GNL, { p: [sx * (w0 / 2 - 0.8), 0, c - k * 0.55 - 0.7], r: [0, -sx * Math.atan(k / 1.4), sx * Math.atan((w1 - w0) / 2 / 13.9)] });
    }
    put(cp[2], panel(20.6, 20.8, 0.9, 8, 1, 4.2), GNL, { p: [0, -11.5, -0.3] });
    put(cp[3], ext([0, -3.6, 2.2, 0, 0, 3.6, -2.2, 0], 0.4, 0), GNL, { p: [0, -4.4, -0.3] });
    put(cp[1], ext([0, -5.2, 3.0, -1.2, 3.2, 2.4, 0, 5.6, -3.2, 2.4, -3.0, -1.2], 0.4, 0), GNL, { p: [0, -6.5, -0.35] });   // leaf crest
    put(cp[1], box(0.5, 9.6, 0.3), GND, { p: [0, -6.6, -0.6] });
    for (sx = -1; sx <= 1; sx += 2) put(cp[1], box(0.4, 3.4, 0.3), GND, { p: [sx * 1.3, -5.6, -0.6], r: [0, 0, -sx * 0.8] });
    // recurve longbow (left hand) + live string + nocked arrow
    b = bone(D, 'bow', 'handL', 0, -2.7, 0.3); b.rot = [HP, 0, 0];
    put(b, cyl(1.4, 1.4, 8.4, 8), LT, { c2: LTD });
    for (i = 0; i < 5; i++) put(b, ring(1.46, 0.26, 7, 3), i % 2 ? LTD : TAN, { p: [0, -3.2 + i * 1.6, 0], r: [0, 0, 0.25] });
    put(b, box(1.5, 2.2, 2.6), WDD, { p: [0, 0, 1.1] });
    put(b, box(1.9, 0.5, 1.4), TAN, { p: [0.5, 1.3, -1.2], m: 1 });                                         // arrow shelf
    put(b, octa(0.7), TC, { p: [0, 0, 2.5], s: [1, 1.4, 0.5], g: 0.7 });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, horn([[0, sx * 3.6, 0.4], [0, sx * 14, 2.8], [0, sx * 25, 0.6], [0, sx * 33, -5.4], [0, sx * 37, -6.2], [0, sx * 39, -4.4]], 1.5, 0.55, 14, 7), WD, { c2: sx > 0 ? WDD : undefined, s: [1.25, 1, 1] });
      put(b, ring(1.5, 0.42, 7, 3), TAN, { p: [0, sx * 5.4, 0.9], r: [0.2 * sx, 0, 0], m: 1 });
      for (j = 0; j < 3; j++) put(b, ring(1.34 - j * 0.07, 0.3, 7, 3), j === 1 ? TAN : LTD, { p: [0, sx * (13.2 + j * 1.3), 2.7 - j * 0.06], r: [0.02 * sx, 0, 0], m: j === 1 ? 1 : 0 });
      put(b, ring(1.25, 0.4, 7, 3), TAN, { p: [0, sx * 24.5, 0.8], r: [-0.25 * sx, 0, 0], m: 1 });
      put(b, ring(0.95, 0.3, 6, 3), LTD, { p: [0, sx * 31.5, -4.0], r: [-0.6 * sx, 0, 0] });
      put(b, sph(0.95, 6, 4), TAN, { p: [0, sx * 37.2, -6.1], m: 1 });
      put(b, cone(0.6, 2.4, 5), FW, { p: [0, sx * 40.0, -3.5], r: [sx > 0 ? 0.75 : PI - 0.75, 0, 0] });         // horn tip nock
    }
    put(b, box(0.4, 7, 1.6), TC, { p: [0.9, 20, 0.6], r: [0.5, 0, 0.1], g: 0.4 });
    put(b, box(0.4, 5, 1.4), TC, { p: [-0.9, 21, 0.2], r: [0.9, 0, -0.1], g: 0.4 });
    put(b, ext([0, 0, 1.0, 1.6, 1.0, 4.6, 0, 6.6, -1.0, 4.6, -1.0, 1.6], 0.2, 0), FW, { p: [0.9, 17.0, -1.2], r: [2.2, 0.3, 0.1] });
    b = bone(D, 'strT', 'bow', 0, 37, -6.1); b.shadow = false; put(b, cyl(0.28, 0.28, 1, 4), 0xf7f1dd, { p: [0, -0.5, 0], g: 0.25 });
    b = bone(D, 'strB', 'bow', 0, -37, -6.1); b.shadow = false; put(b, cyl(0.28, 0.28, 1, 4), 0xf7f1dd, { p: [0, 0.5, 0], g: 0.25 });
    b = bone(D, 'arrow', 'bow', 0.9, 0.4, -6.1, 2); b.shadow = false;
    put(b, cyl(0.32, 0.32, 31, 6), WD, { p: [0, 0, 15.5], r: [HP, 0, 0] });
    put(b, ext([0, 4.4, 1.25, 0.6, 0.5, 0, -0.5, 0, -1.25, 0.6], 0.3, 0.08), STL, { p: [0, 0, 30.6], r: [HP, 0, 0], m: 1, g: 0.25 });
    put(b, ext([0, 4.4, 1.25, 0.6, 0.5, 0, -0.5, 0, -1.25, 0.6], 0.3, 0.08), STL, { p: [0, 0, 30.6], r: [HP, HP, 0], m: 1, g: 0.25 });
    put(b, cyl(0.45, 0.45, 1.4, 5), TAN, { p: [0, 0, 30.2], r: [HP, 0, 0], m: 1 });
    for (j = 0; j < 3; j++) put(b, ext([0, -2.6, 1.3, -2.0, 1.3, 1.6, 0, 2.6], 0.14, 0), j ? TC : FW, { p: [0, 0, 3.6], r: [HP, j * TAU / 3 + 0.5, 0], g: 0.4 });
    put(b, cyl(0.42, 0.42, 0.9, 5), FW, { p: [0, 0, 0.5], r: [HP, 0, 0] });
    put(b, cyl(0.4, 0.4, 0.5, 5), TC, { p: [0, 0, 6.6], r: [HP, 0, 0], g: 0.4 });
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
    var BK = 0x2a2238, BKD = 0x0d0a14, PU = 0x55308c, PUD = 0x2c1754, PUK = 0x180c30, GN = 0x9be24a, GND = 0x5f9a2c, BN = 0xddd3b6, BND = 0x8f8263,
      IR = 0x6a6c7a, IRD = 0x34353f, SK = 0xb9b4a6, SKD = 0x7d7770, WD = 0x45302a, WDD = 0x1e1512, LE = 0x3a2830, LED = 0x1c1418, PG = 0xcfc39a, FL = 0x63c61e, GH = 0x9d86c8, GHD = 0x6f58a6;
    var D = newDef({ ul: 20, ll: 18, fh: 4, spine: 8, chest: 15, neck: 2, shW: 8.4, legX: 3.4, ua: 13.5, fa: 12.5 });
    var B = skeleton(D), d = D.dims, i, j, sx, S, b, k, a, h, gm, pm, r, m, ro, tips;
    D.sty = { stride: 0.5, knee: 0.9, lean: 0.2, bounce: 0.8, arm: 0.3, back: 8, run: 1, robe: 1, head: 1.1 };
    /* hips: studded belt, skull buckle, chained grimoire, bone charms, vials */
    b = B.hips;
    put(b, lathe([5.2, -4.6, 6.8, -2.4, 7.4, 0.4, 7.2, 3.2, 6.6, 5.4], 16), BKD, { s: [1, 1, 0.82] });
    put(b, lathe([7.4, 2.2, 7.85, 2.5, 7.85, 4.5, 7.4, 4.8], 18), LE, { s: [1, 1, 0.82], c2: LED });
    put(b, ring(7.95, 0.42, 16, 4), IR, { p: [0, 2.2, 0], s: [1, 1, 0.82], m: 0.9 });
    for (i = 0; i < 12; i++) { a = (i + 0.5) / 12 * TAU; if (abs(sin(a)) > 0.35 || cos(a) < 0) put(b, cone(0.5, 1.1, 4), IR, { p: [sin(a) * 8.1, 3.6, cos(a) * 8.1 * 0.82], r: [HP, 0, -a], m: 1 }); }
    // skull buckle: cranium, cheekbones, jaw, sockets, teeth
    put(b, sph(2.3, 8, 6), BN, { p: [0, 3.8, 6.4], s: [1, 1.05, 0.72], c2: BND });
    put(b, taper(2.4, 1.6, 1.2, 1.25, 1), BN, { p: [0, 1.9, 6.6], c2: BND });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, sph(0.7, 6, 4), 0x08060c, { p: [sx * 0.85, 3.7, 7.75], s: [1.05, 1, 0.45] });
      put(b, sph(0.4, 5, 3), GN, { p: [sx * 0.85, 3.65, 7.95], s: [1, 1, 0.5], g: 1.4 });
      put(b, sph(0.8, 5, 3), BN, { p: [sx * 1.75, 2.9, 6.9], s: [0.7, 0.6, 0.6] });
    }
    put(b, cone(0.4, 0.9, 3), 0x08060c, { p: [0, 2.75, 7.75], s: [1, 1, 0.4] });
    for (i = 0; i < 4; i++) put(b, box(0.42, 0.7, 0.3), BN, { p: [-0.75 + i * 0.5, 1.55, 7.25] });
    // chained grimoire on the left hip
    bookClosed(b, mat4([10.3, -4.6, -0.6], [HP + 0.1, 0.0, HP + 0.2]), 6.8, 2.9, 8.8, PUD, 0x1c0e36, PG, IR, GN, 1.1);
    for (i = 0; i < 5; i++) put(b, tor(1.1, 0.34, 4, 7), IR, { p: [8.1 + i * 0.5, 2.2 - i * 1.25, -0.5], r: [0, i % 2 ? HP : 0.3, 0.3], m: 1 });
    put(b, tor(8.6, 0.4, 4, 12, PI * 0.42), IRD, { p: [1.5, 1.6, -0.6], r: [HP + 0.42, 0, 0.15], s: [1, 0.86, 1], m: 0.9 });
    // back of the belt: team gem in an iron setting, bone charms, vial, small skull
    pm = mat4([0, 3.5, -6.55], [0, PI, 0]);
    put(b, cyl(2.5, 2.5, 0.8, 8), IR, { r: [HP, 0, 0], par: pm, m: 1 });
    put(b, gem(1.7, 0.7, 0.01, 6), TC, { r: [HP, 0, 0], p: [0, 0, 0.4], par: pm, g: 0.7 });
    for (i = 0; i < 4; i++) put(b, cone(0.5, 1.5, 4), IR, { p: [cos(i * HP + HP / 2) * 2.7, sin(i * HP + HP / 2) * 2.7, 0], r: [0, 0, i * HP - HP / 2], s: [1, 1, 0.5], par: pm, m: 1 });
    for (i = 0; i < 6; i++) {
      k = i < 3 ? -1 : 1; a = (3.4 + (i % 3) * 1.7) * k; h = 4.6 - ((i * 2) % 3) * 0.9;
      put(b, cyl(0.1, 0.1, 1.2, 3), LED, { p: [a, 1.7, -6.9 + abs(a) * 0.2] });
      put(b, horn([[0, 0, 0], [0.2 * k, -h * 0.5, -0.2], [0, -h, 0.3]], 0.55, 0.12, 4, 5), BN, { p: [a, 1.2, -6.9 + abs(a) * 0.2], c2: BND });
    }
    for (i = 0; i < 2; i++) {
      pm = mat4([-7.3 - i * 0.3, 0.2, -2.9 + i * 2.6], [0, 0, 0.06]);
      put(b, lathe([0.3, -2.0, 1.0, -1.7, 1.25, -0.2, 1.0, 1.0, 0.5, 1.5, 0.5, 2.1], 6), i ? 0xb36bff : GN, { par: pm, g: 0.9 });
      put(b, cyl(0.42, 0.5, 0.8, 5), LED, { p: [0, 2.5, 0], par: pm });
      put(b, ring(1.25, 0.22, 6, 3), LE, { p: [0, 0.3, 0], par: pm });
    }
    /* robe skirt: pleated, violet inner front, green embroidery, rune hem, ragged edge */
    var sk = chain(D, 'sk', 'hips', 0, 1.2, 0, [13, 13, 12.5], 'skirt');
    var sr = [7.4, 10.0, 12.6, 14.8], sc = [BK, 0x2b1e42, 0x201535, BKD], fa = [0, 0.04, 0.085, 0.13], SL = 0.28;
    for (i = 0; i < 3; i++) {
      ro = { a0: fa[i], a1: fa[i + 1], F: 6, n: 36, ny: 2, t0: SL, tl: TAU - SL * 2, ph: 0.6 };
      put(sk[i], robe(sr[i], sr[i + 1], 13.2, ro), sc[i], { c2: sc[i + 1], s: [1, 1, 0.9] });
      put(sk[i], robe(sr[i], sr[i + 1], 13.2, { a0: fa[i] * 0.5, a1: fa[i + 1] * 0.5, F: 9, n: 8, ny: 2, t0: -SL - 0.1, tl: SL * 2 + 0.2, off: -0.4 }), PU, { c2: PUD, s: [1, 1, 0.9] });
      for (sx = -1; sx <= 1; sx += 2) put(sk[i], robe(sr[i], sr[i + 1], 13.2, { a0: fa[i], a1: fa[i + 1], F: 6, ph: 0.6, n: 2, ny: 2, t0: sx > 0 ? SL - 0.01 : TAU - SL - 0.07, tl: 0.08, off: 0.16 }), GN, { s: [1, 1, 0.9], g: 0.45 });
    }
    ro = { a0: fa[1], a1: fa[2], F: 6, ph: 0.6, n: 36, ny: 1, t0: SL, tl: TAU - SL * 2, off: 0.16, v0: 0.84, v1: 0.9 };
    put(sk[1], robe(sr[1], sr[2], 13.2, ro), GND, { s: [1, 1, 0.9], g: 0.35 });
    ro = { a0: fa[2], a1: fa[3], F: 6, ph: 0.6, n: 36, ny: 1, t0: SL, tl: TAU - SL * 2, off: 0.16, v0: 0.76, v1: 0.8 };
    put(sk[2], robe(sr[2], sr[3], 13.2, ro), PU, { s: [1, 1, 0.9] });
    ro = { a0: fa[2], a1: fa[3], F: 6, ph: 0.6 };
    for (i = 0; i < 11; i++) {
      a = SL + 0.25 + (TAU - SL * 2 - 0.5) * i / 10; r = robeR(a, 0.5, sr[2], sr[3], ro) + 0.22; pm = mat4([sin(a) * r, -6.6, cos(a) * r * 0.9], [0, a, 0]);
      if (i % 2) rune(sk[2], i + 2, GN, pm, 0.95, { g: 0.8, tilt: -0.17 });
      else put(sk[2], gem(1.0, 1.5, 1.5, 4), GN, { r: [-0.17, 0, 0], s: [1, 1, 0.25], par: pm, g: 0.7 });
    }
    for (i = 0; i < 18; i++) {
      a = (i + 0.5) / 18 * TAU; h = 3.4 + ((i * 7) % 5) * 0.9; r = robeR(a, 1, sr[2], sr[3], ro) - 0.1;
      put(sk[2], cone(2.6, h, 4), i % 3 ? BKD : PUD, { r: [PI, PI / 4, 0], s: [1, 1, 0.22], par: mat4([sin(a) * r, -12.5 - h / 2, cos(a) * r * 0.9], [0, a, 0]) });
    }
    /* ragged cloak tails down the back (split, tattered ends, stitched seams, bone toggles) */
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      var ct = chain(D, 'ct' + S, 'chest', sx * 4.9, 12.6, -8.6, [22, 20], 'back', { rest: 0.22, amp: 1.3, stream: 0.42 });
      put(ct[0], panel(8.6, 9.6, 22.4, 4, 3, 1.3), PU, { r: [0, sx * 0.24, 0], c2: PUD });
      put(ct[0], box(0.7, 21, 0.3), GN, { p: [-sx * 3.6, -11, -0.35], r: [0, sx * 0.24, sx * 0.02], g: 0.4 });
      put(ct[0], box(0.5, 21, 0.3), PUK, { p: [sx * 3.4, -11, -1.0], r: [0, sx * 0.24, -sx * 0.02] });
      for (k = 0; k < 4; k++) put(ct[0], box(1.6, 0.3, 0.3), BN, { p: [-sx * 3.6, -4 - k * 4.4, -0.42], r: [0, sx * 0.24, 0.5] });
      rune(ct[0], i * 2 + 1, GN, mat4([sx * 0.4, -8.5, -0.6], [0, PI + sx * 0.24, 0]), 1.25, { g: 0.7 });
      put(ct[1], panel(9.6, 8.2, 20, 5, 3, 1.1, 5.5), PUD, { r: [0, sx * 0.24, 0], c2: PUK });
      put(ct[1], box(0.7, 15, 0.3), GN, { p: [-sx * 3.9, -7.5, -0.3], r: [0, sx * 0.24, -sx * 0.03], g: 0.4 });
      put(ct[1], gem(1.5, 2.3, 2.3, 4), GN, { p: [sx * 0.6, -10, -0.5], s: [1, 1, 0.22], g: 0.6 });
      put(ct[1], tor(3.0, 0.24, 3, 10), GND, { p: [sx * 0.6, -10, -0.5], g: 0.4 });
      put(ct[1], box(3.0, 2.4, 0.3), 0x3a2466, { p: [sx * 1.6, -3.6, -0.45], r: [0, sx * 0.24, 0.2] });   // patch
    }
    /* team tabard strip at the front */
    var sa = chain(D, 'sash', 'hips', -2.6, 2.4, 7.0, [11, 10.5], 'front', { amp: 1.0 });
    put(sa[0], panel(4.2, 4.6, 11.4, 3, 2, -0.4), TC, { g: 0.22 });
    put(sa[0], sph(1.25, 6, 4), BN, { p: [0, -5.6, 0.4], s: [1, 1.15, 0.55], c2: BND });
    for (sx = -1; sx <= 1; sx += 2) put(sa[0], sph(0.36, 4, 3), 0x08060c, { p: [sx * 0.5, -5.5, 1.0], s: [1, 1, 0.4] });
    put(sa[0], box(1.0, 0.7, 0.5), BN, { p: [0, -6.9, 0.45] });
    for (k = -1; k <= 1; k += 2) put(sa[0], box(0.35, 10.6, 0.25), BKD, { p: [k * 1.8, -5.6, 0.1] });
    put(sa[1], panel(4.6, 3.6, 10.5, 4, 2, -0.4, 3.2), TC, { g: 0.22 });
    rune(sa[1], 3, BKD, mat4([0, -4.2, 0.2], [0, 0, 0]), 1.0, {});
    /* torso: gaunt waist with rib bones, hunched back, ragged mantle, bone spurs */
    b = B.spine;
    put(b, lathe([6.9, -1.2, 6.35, 1.6, 6.1, 4.6, 6.4, 8.8], 14), BK, { s: [1, 1, 0.82], c2: BKD });
    for (i = 0; i < 2; i++) put(b, arcRing(6.55 - i * 0.2, 0.55, 10, HP - 1.05, 2.1), BN, { p: [0, 3.0 + i * 3.2, 0.25], s: [1, 1, 0.84], c2: BND });
    b = B.chest;
    put(b, lathe([6.35, -0.6, 7.0, 3.0, 7.75, 7.0, 7.95, 10.0, 7.4, 12.4, 5.8, 14.2, 3.4, 15.4, 2.6, 17.0], 14), BK, { s: [1, 1, 0.8], c2: 0x1b1528 });
    for (i = 0; i < 2; i++) put(b, arcRing(7.15 + i * 0.5, 0.58, 10, HP - 1.05 + i * 0.1, 2.1 - i * 0.2), BN, { p: [0, 1.6 + i * 3.2, 0.25], s: [1, 1, 0.82], c2: BND });
    put(b, taper(1.3, 10.5, 1.0, 1.5, 1), BN, { p: [0, 4.4, 6.1], r: [0.1, 0, 0], c2: BND });          // sternum
    for (i = 0; i < 4; i++) put(b, sph(0.75, 5, 3), BND, { p: [0, 0.6 + i * 2.5, 6.45 + i * 0.25], s: [1.3, 0.6, 0.6] });
    put(b, sph(6.8, 10, 6), PUD, { p: [0, 9.2, -3.6], s: [1.12, 1, 0.92], c2: BKD });                      // hunched back
    for (i = 0; i < 4; i++) put(b, cone(0.8, 2.6 + (i % 2), 4), BN, { p: [0, 3.2 + i * 3.1, -8.3 - sin(i / 3 * PI) * 1.6], r: [-HP - 0.2 + i * 0.25, 0, 0], c2: BND });   // spine spurs through the cloth
    put(b, lathe([10.8, 9.0, 11.5, 9.3, 11.4, 9.9, 9.2, 12.2, 6.6, 14.1, 4.4, 15.7], 18), PU, { s: [1, 1, 0.88], c2: PUD });   // mantle
    put(b, ring(11.45, 0.48, 18, 4), GN, { p: [0, 9.7, 0], s: [1, 1, 0.88], g: 0.4 });
    for (i = 0; i < 13; i++) { a = (i + 0.5) / 13 * TAU; h = 3.4 + ((i * 5) % 4) * 1.0; put(b, cone(2.2, h, 4), i % 2 ? PUD : 0x1b1030, { r: [PI, PI / 4, 0], s: [1, 1, 0.3], par: mat4([sin(a) * 11.1, 9.4 - h / 2, cos(a) * 11.1 * 0.88], [0, a, 0]) }); }
    for (i = 0; i < 8; i++) { a = (i + 0.5) / 8 * TAU; if (abs(sin(a)) > 0.3) rune(b, i, GN, mat4([sin(a) * 10.2, 11.1, cos(a) * 10.2 * 0.88], [0, a, 0]), 0.7, { g: 0.7, tilt: -0.8 }); }
    pm = mat4([0, 11.6, 9.35], [-0.55, 0, 0]);
    put(b, cyl(2.4, 2.4, 0.8, 8), IR, { r: [HP, 0, 0], par: pm, m: 1 });
    put(b, gem(1.5, 0.9, 0.01, 6), GN, { r: [HP, 0, 0], p: [0, 0, 0.4], par: pm, g: 1.1 });
    for (sx = -1; sx <= 1; sx += 2) put(b, horn([[sx * 2.2, 0, 0], [sx * 4.0, -0.6, 0.2], [sx * 5.2, -2.2, 0]], 0.55, 0.12, 4, 5), BN, { par: pm, c2: BND });
    pm = mat4([0, 12.2, -9.95], [0.5, PI, 0]);                                                            // cloak clasp (team colour) between the tails
    put(b, cyl(3.2, 3.2, 0.9, 6), IR, { r: [HP, 0, 0], par: pm, m: 1 });
    put(b, gem(2.3, 0.9, 0.01, 6), TC, { r: [HP, 0, 0], p: [0, 0, 0.45], par: pm, g: 0.7 });
    for (i = 0; i < 6; i++) put(b, cone(0.6, 1.9, 4), IR, { p: [cos(i * PI / 3) * 3.6, sin(i * PI / 3) * 3.6, 0], r: [0, 0, i * PI / 3 - HP], s: [1, 1, 0.5], par: pm, m: 1 });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, horn([[sx * 8.6, 13.2, -0.8], [sx * 10.6, 15.6, -0.9], [sx * 11.6, 19.8, -1.6]], 1.7, 0.15, 5, 6), BN, { c2: BND });
      put(b, horn([[sx * 7.6, 13.4, -3.6], [sx * 8.9, 15.6, -4.8], [sx * 9.4, 18.2, -6.4]], 1.25, 0.12, 4, 5), BN, { c2: BND });
      put(b, horn([[sx * 9.6, 12.6, 2.2], [sx * 11.6, 13.6, 3.0], [sx * 13.0, 15.6, 3.4]], 1.1, 0.12, 4, 5), BN, { c2: BND });
      put(b, ring(1.75, 0.4, 6, 3), IR, { p: [sx * 8.9, 13.7, -0.8], r: [0, 0, -sx * 0.7], m: 1 });
    }
    /* tall spiked collar (double sided) */
    b = bone(D, 'collar', 'chest', 0, 14.2, 0, 1); b.shadow = false;
    put(b, lathe([5.0, 0, 6.2, 3.6, 8.0, 8.0, 9.6, 11.4], 14, PI * 0.34, PI * 1.32), PUD, { p: [0, 0, -0.6], c2: BKD });
    put(b, lathe([9.55, 10.8, 9.85, 11.1, 9.85, 11.7, 9.55, 11.9], 14, PI * 0.34, PI * 1.32), GN, { p: [0, 0, -0.6], g: 0.45 });
    for (i = 0; i < 7; i++) {
      a = PI * (0.38 + 1.24 * i / 6); h = i % 2 ? 5.0 : 8.0;
      put(b, cone(1.9, h, 4), i % 2 ? PUD : 0x1b1030, { r: [0.42, PI / 4, 0], s: [1, 1, 0.3], par: mat4([sin(a) * 9.7, 11.3 + h * 0.45, cos(a) * 9.7 - 0.6], [0, a, 0]) });
      if (i % 2 === 0) put(b, gem(0.6, 0.9, 0.9, 4), GN, { p: [0, 0, 0.35], s: [1, 1, 0.3], par: mat4([sin(a) * 8.6, 8.0, cos(a) * 8.6 - 0.6], [0, a, 0]), g: 0.7 });
    }
    /* head: gaunt face under a cowl, horned bone half-mask with brow ridges, nasal cavity and teeth, glowing eyes */
    b = B.head;
    faceHi(b, { skin: SK, skinD: SKD, gaunt: 1, noEyes: 1, noLip: 1 });
    put(b, box(2.3, 0.3, 0.4), 0x1c1418, { p: [0, 3.75, 5.0] });
    for (k = -1; k <= 1; k++) put(b, box(0.2, 0.9, 0.4), 0x1c1418, { p: [k * 0.7, 3.75, 5.05] });   // stitched mouth
    hoodHi(b, { R: 6.5, y: 7.1, z: -0.6, open: 0.84, tilt: 0.12, s: [1.0, 1.14, 1.24], col: BK, col2: BKD, inner: 0x07050b, rim: GND, rimR: 0.22 });
    put(b, tor(6.62, 0.38, 4, 12, PI * 0.62), GN, { p: [0, 7.3, -0.6], r: [0, HP, 0], s: [1.16, 1.16, 1], g: 0.4 });   // embroidered spine of the cowl
    put(b, lathe([4.6, -0.2, 6.4, 0.3, 5.4, 2.0], 12), BK, { p: [0, -0.9, -0.9], c2: BKD });
    put(b, sph(4.95, 12, 6, HP - 1.05, 2.1, PI * 0.17, PI * 0.42), BN, { p: [0, 6.6, 0.95], s: [0.9, 1.08, 0.98], c2: BND });      // mask plate
    put(b, taper(1.3, 3.2, 1.0, 0.5, 0.6), BN, { p: [0, 7.1, 5.6], r: [-0.1, 0, 0], c2: BND });
    put(b, cone(0.62, 1.5, 3), 0x08060c, { p: [0, 5.55, 5.72], s: [1, 1, 0.4] });                                                 // nasal cavity
    put(b, box(0.16, 3.0, 0.2), BND, { p: [0.9, 10.2, 4.7], r: [-0.42, 0, 0.5] });                                                // crack
    put(b, box(0.16, 1.6, 0.2), BND, { p: [0.2, 10.9, 4.2], r: [-0.5, 0, -0.7] });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, sph(1.2, 7, 4), 0x050408, { p: [sx * 1.75, 7.3, 5.0], s: [1.18, 0.86, 0.5] });
      put(b, sph(0.62, 6, 4), 0x6cf01e, { p: [sx * 1.72, 7.25, 5.38], s: [1.3, 0.8, 0.6], g: 1.6 });
      put(b, sph(0.26, 4, 3), 0xe6ffb0, { p: [sx * 1.7, 7.25, 5.66], s: [1, 1, 0.5], g: 2.0 });
      put(b, taper(2.7, 0.75, 0.9, 0.85, 0.8), BN, { p: [sx * 1.95, 8.6, 5.15], r: [0.15, sx * 0.3, -sx * 0.34], c2: BND });       // brow ridge
      put(b, sph(1.2, 6, 4), BN, { p: [sx * 3.0, 5.9, 4.1], s: [0.8, 0.6, 0.7], c2: BND });                                        // cheekbone
      for (k = 0; k < 3; k++) put(b, cone(0.36, 1.3 + (k === 1 ? 0.4 : 0), 4), BN, { p: [sx * (0.55 + k * 0.85), 4.78 + k * 0.14, 5.35 - k * 0.42], r: [PI, 0, 0], c2: BND });   // teeth
      put(b, horn([[sx * 3.6, 10.2, 2.9], [sx * 7.6, 11.6, 2.1], [sx * 10.6, 15.8, 0.6], [sx * 9.6, 21.8, -1.4]], 2.1, 0.2, 10, 7), BN, { c2: BND });
      for (k = 0; k < 4; k++) put(b, tor(1.95 - k * 0.3, 0.26, 3, 8), BND, { p: [sx * (5.0 + k * 1.45), 10.75 + k * k * 0.42, 2.6 - k * 0.3], r: [0, sx * HP, sx * (0.25 + k * 0.22)] });   // growth ridges
      put(b, sph(2.4, 7, 4), BND, { p: [sx * 4.2, 10.4, 2.7] });
      put(b, cone(0.9, 3.6, 5), BN, { p: [sx * 2.4, 12.7, 4.2], r: [0.5, 0, -sx * 0.3], c2: BND });
      put(b, horn([[sx * 3.4, 4.6, 3.6], [sx * 4.6, 3.4, 4.4], [sx * 4.2, 1.8, 5.4]], 0.7, 0.1, 4, 5), BN, { c2: BND });           // jaw tusk
    }
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1; m = -sx;
      b = B['arm' + S];
      put(b, sph(3.4, 8, 6), PU, { p: [0, -0.3, 0], c2: PUD });
      put(b, lathe([3.1, 0.2, 3.15, -3.0, 2.75, -7.8, 2.6, -d.ua + 1.4, 2.9, -d.ua - 0.5], 10), BK, { c2: BKD });
      put(b, sph(2.9, 7, 4), 0x201a2c, { p: [0, -d.ua, -0.3], s: [1, 0.8, 1] });
      for (k = 0; k < 3; k++) put(b, tor(2.95 - k * 0.12, 0.26, 3, 8), k === 1 ? BN : LE, { p: [0, -4.6 - k * 1.5, 0], r: [HP + 0.2, 0, 0] });   // wrappings
      b = B['fore' + S];
      put(b, lathe([2.65, 0.4, 2.85, -2.8, 3.55, -7.4, 4.7, -d.fa + 0.3, 4.9, -d.fa - 0.6], 12), BK, { c2: PUD });
      put(b, lathe([4.55, -d.fa + 1.7, 4.8, -d.fa + 2.0, 4.6, -d.fa + 2.9, 4.3, -d.fa + 3.1], 12), GN, { g: 0.4 });
      put(b, lathe([4.8, -d.fa - 0.55, 3.2, -d.fa + 0.6, 1.9, -d.fa + 2.4], 12, 0, TAU, true), PUK, {});
      for (k = 0; k < 8; k++) { a = (k + 0.5) / 8 * TAU; put(b, cone(2.0, 3.0 + (k % 3) * 1.1, 4), k % 2 ? PUD : BKD, { r: [PI, PI / 4, 0], s: [1, 1, 0.3], par: mat4([sin(a) * 4.6, -d.fa - 1.2 - (k % 3) * 0.55, cos(a) * 4.6], [0, a, 0]) }); }
      for (k = 0; k < 3; k++) { a = k * 2.1 + i; rune(b, k + i * 3, GN, mat4([sin(a) * 3.5, -6.2, cos(a) * 3.5], [0, a, 0]), 0.6, { g: 0.7, tilt: -0.12 }); }
      put(b, cyl(1.75, 1.65, 3.2, 7), GHD, { p: [0, -d.fa - 0.3, 0] });
      b = B['hand' + S]; b.mat = 2; b.shadow = false;
      tips = hand(b, m, GH, GHD, i === 1, 0.4);
      for (k = 0; k < tips.length; k++) put(b, cone(0.42, i ? 1.7 : 2.6, 4), GN, { p: [tips[k][0], tips[k][1] + (i ? 0.7 : -1.0), tips[k][2]], r: i ? [0, 0, -m * 0.3] : [PI, 0, m * 0.75], g: 0.85 });
      put(b, ring(1.9, 0.3, 7, 3), BN, { p: [0, -0.6, 0], s: [0.82, 1, 1.05] });
      b = B['leg' + S]; put(b, cyl(3.0, 2.6, d.ul, 7), 0x15121c, { p: [0, -d.ul / 2, 0] });
      b = B['shin' + S];
      put(b, sph(2.7, 7, 4), 0x15121c, { p: [0, 0, 0.3] });
      put(b, cyl(2.6, 2.2, d.ll, 7), 0x15121c, { p: [0, -d.ll / 2, 0] });
      put(b, lathe([2.6, -d.ll + 0.2, 2.85, -d.ll + 4.0, 3.15, -d.ll + 8.8, 3.5, -d.ll + 9.6], 9), LE, { c2: LED });
      put(b, ring(3.2, 0.4, 9, 3), BN, { p: [0, -d.ll + 8.6, 0] });
      for (k = 0; k < 3; k++) put(b, box(3.4, 0.5, 0.4), LED, { p: [0, -d.ll + 2.2 + k * 2.2, 2.75 + k * 0.1], r: [0, 0, k % 2 ? 0.25 : -0.25] });
      put(b, cone(0.7, 2.4, 4), BN, { p: [0, -d.ll + 9.6, 3.2], r: [0.5, 0, 0], c2: BND });
      shoe(B['foot' + S], { col: LE, colD: LED, sole: 0x0c090a, curl: 0.3 });
      put(B['foot' + S], cone(0.6, 1.8, 4), BN, { p: [0, -1.6, 5.4], r: [0.9, 0, 0], c2: BND });
    }
    /* gnarled staff with a caged soul-flame, bone talons, hanging skull and team rag */
    b = bone(D, 'weapon', 'handR', 0, -2.7, 0.4); b.rot = [HP, 0, 0];
    put(b, horn([[0.7, -31, 0.3], [-1.0, -15, 0.8], [0.3, 0, 0], [1.9, 14, -1.0], [-1.7, 27, 0.9], [0.9, 39, -0.5], [0, 47.5, 0]], 1.4, 0.95, 20, 7), WD, { c2: WDD });
    put(b, cyl(1.6, 1.6, 7.6, 7), LE, { p: [0.3, 0, 0] });
    for (i = 0; i < 5; i++) put(b, ring(1.66, 0.24, 6, 3), LED, { p: [0.3, -2.8 + i * 1.4, 0], r: [0, 0, 0.2] });
    put(b, sph(1.95, 6, 4), WD, { p: [1.9, 14, -1.0], s: [1, 0.8, 1] });
    put(b, sph(1.85, 6, 4), WD, { p: [-1.7, 27, 0.9], s: [1, 0.8, 1] });
    put(b, horn([[-1.2, 29, 0.8], [-4.8, 32.5, 1.6], [-6.2, 37.5, 0.6], [-5.0, 41, -0.4]], 0.9, 0.12, 6, 5), WD, { c2: WDD });
    put(b, horn([[1.6, 15, -1.0], [3.6, 17.5, -1.8], [3.9, 20.5, -1.2]], 0.6, 0.1, 4, 4), WD, { c2: WDD });
    for (i = 0; i < 4; i++) rune(b, i + 1, GN, mat4([i % 2 ? -0.4 : 0.6, -22 + i * 10.5 + (i > 1 ? 6 : 0), 1.35 + (i === 0 ? 0.2 : 0)], [0, 0, 0]), 0.6, { g: 0.9 });
    put(b, cone(1.4, 4.4, 6), IR, { p: [0.75, -32.6, 0.3], r: [PI, 0, 0], m: 1 });
    put(b, ring(1.5, 0.36, 6, 3), IR, { p: [0.72, -29.6, 0.3], m: 1 });
    put(b, panel(2.8, 2.2, 9.5, 2, 2, 0.4, 1.6), TC, { p: [1.6, 46.2, 0.7], r: [0.1, 0.5 + HP, 0.16], g: 0.3 });      // team rag knotted under the cage
    put(b, panel(2.2, 1.6, 6.5, 2, 2, 0.3, 1.2), TC, { p: [1.3, 45.8, -1.0], r: [-0.1, -0.7 + HP, -0.2], g: 0.3 });
    put(b, ring(1.5, 0.6, 6, 4), TC, { p: [0.3, 46.2, 0], g: 0.3 });
    put(b, lathe([1.3, 46.9, 1.7, 47.3, 3.1, 49.0, 3.2, 49.5, 2.4, 49.7], 8), IR, { m: 1, c2: IRD });
    for (i = 0; i < 6; i++) put(b, horn([[2.4, 48.6, 0], [5.4, 52, 0], [5.6, 57.5, 0], [2.6, 62.5, 0], [0.2, 65, 0]], 0.6, 0.38, 8, 4), IR, { par: mat4([0, 0, 0], [0, i / 6 * TAU, 0]), m: 1 });
    put(b, ring(5.75, 0.42, 12, 4), IR, { p: [0, 54.8, 0], m: 1 });
    put(b, ring(4.4, 0.34, 12, 3), IRD, { p: [0, 60.2, 0], m: 1 });
    for (i = 0; i < 6; i++) { a = (i + 0.5) / 6 * TAU; put(b, cone(0.5, 1.6, 4), IR, { p: [cos(a) * 6.3, 54.8, sin(a) * 6.3], r: [0, -a, -HP], m: 1 }); }
    put(b, lathe([0.9, 64.4, 1.3, 65.2, 0.7, 66.0, 0.9, 66.6, 0, 71.0], 6), IR, { m: 1 });
    put(b, horn([[-1.6, 48, 0], [-7.0, 49, 0.4], [-9.6, 55, 0.2], [-7.4, 61.5, -0.4]], 1.3, 0.15, 8, 6), BN, { c2: BND });   // bone talon: crooked silhouette
    put(b, horn([[1.6, 48, 0], [5.6, 46.6, -0.3], [8.2, 49.5, -0.2]], 0.95, 0.15, 5, 5), BN, { c2: BND });
    for (i = 0; i < 4; i++) put(b, tor(0.8, 0.26, 3, 6), IR, { p: [5.0, 45.0 - i * 1.25, -0.3], r: [0, i % 2 ? HP : 0, 0], m: 1 });
    pm = mat4([5.0, 38.6, -0.3], [0.1, -0.5, 0.1]);                                                        // little hanging skull
    put(b, sph(1.5, 7, 5), BN, { par: pm, s: [0.95, 1.05, 1.05], c2: BND });
    put(b, box(1.3, 0.9, 1.2), BN, { p: [0, -1.4, 0.45], par: pm, c2: BND });
    for (sx = -1; sx <= 1; sx += 2) { put(b, sph(0.42, 5, 3), 0x08060c, { p: [sx * 0.55, 0, 1.4], s: [1, 1, 0.4], par: pm }); put(b, sph(0.2, 4, 3), GN, { p: [sx * 0.55, 0, 1.55], par: pm, g: 1.4 }); }
    b = bone(D, 'flame', 'weapon', 0, 54.6, 0, 2); b.shadow = false;
    put(b, sph(2.7, 10, 7), FL, { p: [0, -0.9, 0], s: [1, 1.15, 1], g: 0.95 });
    put(b, horn([[0, 0.4, 0], [0.5, 3.0, 0.2], [-0.3, 5.4, -0.2], [0.4, 7.6, 0.1]], 2.4, 0.15, 6, 8), 0x4fae18, { g: 0.9 });
    put(b, gem(1.15, 2.8, 2.8, 4), 0xd9ff9a, { p: [0, 0.2, 2.0], s: [1, 1, 0.5], g: 1.3 });
    put(b, gem(1.15, 2.8, 2.8, 4), 0xd9ff9a, { p: [0, 0.2, -2.0], s: [1, 1, 0.5], g: 1.3 });
    put(b, octa(0.8), 0xc6ff7a, { p: [2.9, 2.2, 0.8], s: [0.7, 1.6, 0.7], g: 1.4 });
    put(b, octa(0.7), 0xc6ff7a, { p: [-2.4, 3.6, -1.4], s: [0.7, 1.6, 0.7], g: 1.4 });
    put(b, octa(0.6), 0xc6ff7a, { p: [-0.6, 6.6, 2.0], s: [0.7, 1.6, 0.7], g: 1.4 });
    put(b, octa(0.5), 0xc6ff7a, { p: [1.6, -2.6, -1.8], s: [0.7, 1.6, 0.7], g: 1.4 });
    D.drops.push({ bone: 'weapon', hand: 'handR', x: -22, z: -6, yaw: -0.5, y: 1.6 });
    D.sprites.push({ bone: 'flame', p: [0, 0.6, 0], s: 27, col: 0x62e02a, op: 0.42, fx: 1 });
    D.sprites.push({ bone: 'handL', p: [0, -3.4, 0.6], s: 13, col: 0xa27dff, op: 0.34, fx: 1 });
    D.fxBase = 0x9be24a;
    return finalize(D);
  }


  /* ═════════════════════════════ CREATURES (Spoils of War) ═════════════════════════════
     Five monster looks.  Each one keeps the bone names / hierarchy / sockets of a player class (its animation family, see ANIM_AS)
     so the whole pose pipeline drives it unchanged; only proportions (dims), rest hunch (bone.rot) and the geometry differ. */
  // cone from a base point: tilted back by `el` from vertical, then yawed about y (el < 0 leans forward, el > π/2 points down-back)
  function crSpike(b, x, y, z, yaw, el, len, r, col, o) {
    o = o || NOOPT;
    put(b, cone(r, len, o.n || 4), col, { p: [0, cos(el) * len / 2, -sin(el) * len / 2], r: [-el, 0, 0], par: o.par ? mat4([x, y, z], [0, yaw, 0]).premultiply(o.par) : mat4([x, y, z], [0, yaw, 0]), c2: o.c2, m: o.m, g: o.g, flat: true });
  }
  function crSkull(b, par, s, col, colD, eye, g) {
    put(b, sph(3, 7, 5), col, { s: [s * 0.95, s * 1.05, s * 1.1], par: par, c2: colD });
    put(b, box(3.3 * s, 2.2 * s, 2.8 * s), col, { p: [0, -2.7 * s, 1.0 * s], par: par, c2: colD });
    for (var sx = -1; sx <= 1; sx += 2) put(b, sph(0.95 * s, 5, 3), eye === undefined ? 0x0b0908 : eye, { p: [sx * 1.25 * s, 0.1 * s, 2.75 * s], s: [1, 1, 0.5], par: par, g: g || 0 });
  }
  // bare clawed foot: heel, long instep, splayed toes.  gy = ground height (negative), w = half width, len = toe reach
  function crFoot(f, col, colD, claw, gy, w, len, toes) {
    var i, a;
    put(f, sph(w, 8, 6), col, { p: [0, gy + w * 0.95, -0.6], s: [1, 0.95, 1.1], c2: colD });
    put(f, sph(1, 8, 5), col, { p: [0, gy + w * 0.6, len * 0.42], s: [w * 1.12, w * 0.62, len * 0.6], c2: colD });
    for (i = 0; i < toes; i++) {
      a = (i - (toes - 1) / 2) * (0.9 / toes + 0.16);
      put(f, sph(1, 6, 4), col, { p: [sin(a) * len * 0.85, gy + w * 0.42, len * 0.3 + cos(a) * len * 0.62], r: [0, a, 0], s: [w * 0.4, w * 0.4, w * 0.8] });
      put(f, cone(w * 0.26, w * 1.25, 4), claw, { p: [sin(a) * len * 1.12, gy + w * 0.36, len * 0.3 + cos(a) * len * 0.9], r: [HP + 0.3, 0, -a], flat: true });
    }
  }
  function crTuft(b, x, y, z, yaw, el, len, r, col, colD) { crSpike(b, x, y, z, yaw, el, len, r, col, { c2: colD }); }

  /* ── Ashfang Raider: squat tusked brute ── */
  function buildRaider() {
    var SK = 0x8d8a72, SKD = 0x55523f, SKL = 0xa7a388, BEL = 0xa59e82, IR = 0x6b5a4e, IRD = 0x362d29, RU = 0x8a4a28, HI = 0x6d4b2d, HID = 0x3a2616, BN = 0xddd2b0, BND = 0x978a66,
      EYE = 0xffb52e, BLK = 0x0d0b0a, WD = 0x5a3d24, WDD = 0x2e1e12, ROPE = 0x9a8457, WAR = 0x7a2a1c;
    var D = newDef({ ul: 15, ll: 13.5, fh: 4.5, spine: 9, chest: 19, neck: 0, shW: 17, legX: 7.5, ua: 16.5, fa: 16 });
    var B = skeleton(D), d = D.dims, i, j, sx, S, b, k, a;
    D.sty = { stride: 0.72, knee: 1.15, lean: 0.2, bounce: 1.7, arm: 0.5, back: 11, run: 1, head: 1 };
    B.spine.rot = [0.2, 0, 0]; B.head.rot = [-0.16, 0, 0];
    b = B.hips;
    put(b, pkLathe([0.01, -5, 9, -4.2, 11.2, -1, 12, 3, 11.4, 5.5], 12), SKD, { s: [1, 1, 0.84] });
    put(b, cyl(12.4, 12.9, 5, 12), HI, { p: [0, 2.2, 0], s: [1, 1, 0.86], c2: HID });
    put(b, ring(12.5, 1.0, 12, 4), ROPE, { p: [0, 4.6, 0], s: [1, 1, 0.86] });
    crSkull(b, mat4([-7.5, 1.4, 9.6], [0.15, -0.5, 0.1]), 0.95, BN, BND);
    put(b, box(1.2, 4, 1.2), ROPE, { p: [-7.5, 4.6, 9.4] });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, taper(10, 10.5, 1.4, 1.25, 1), HID, { p: [sx * 12.2, -4.2, 0], r: [0, HP, sx * 0.12], c2: HI });
      crTuft(b, sx * 12.6, -9, 3, 0, PI, 3.6, 1.6, HI, HID); crTuft(b, sx * 12.6, -9, -3, 0, PI, 4.4, 1.6, HI, HID);
    }
    for (i = 0; i < 4; i++) put(b, cone(0.9, 3.6, 4), BN, { p: [4 + i * 2.4, 0.6, 10.2 - i * 0.7], r: [PI, 0, 0], c2: BND, flat: true });   // tooth string
    var tb = chain(D, 'tab', 'hips', 0, 2.6, 10.4, [11, 10], 'front', { amp: 0.7 });
    put(tb[0], panel(11.5, 10.5, 11.4, 3, 1, -0.9), HI, { c2: HID });
    put(tb[1], panel(10.5, 7, 10, 4, 1, -0.9, 3.6), HID, { c2: 0x24170d });
    put(tb[0], ext([0, -3, 2.6, 0, 0, 3, -2.6, 0], 0.4, 0), WAR, { p: [0, -6, 0.3] });
    var fl = chain(D, 'flap', 'hips', 0, 2.6, -10.2, [11, 9], 'back', { rest: 0.08, stream: 0.5 });
    put(fl[0], panel(13, 12, 11.4, 3, 1, 1.2), HID, { c2: HI });
    put(fl[1], panel(12, 8, 9, 4, 1, 1.2, 3.6), HI, { c2: HID });
    // belly + barrel chest + humped back
    b = B.spine;
    put(b, sph(1, 12, 8), BEL, { p: [0, 4.2, 2.2], s: [12.6, 8.6, 11.2], c2: SKD });
    put(b, sph(1, 10, 6), SK, { p: [0, 4.5, -2.5], s: [12.2, 8, 9], c2: SKD });
    put(b, ring(12.2, 0.9, 12, 4), HID, { p: [0, 7.6, 0.6], s: [1, 1, 0.9] });
    put(b, sph(1.3, 6, 4), SKD, { p: [0, 2.6, 13.1], s: [1, 1, 0.5] });
    b = B.chest;
    put(b, sph(1, 14, 9), SK, { p: [0, 9.5, 0.3], s: [16.6, 12.6, 12.2], c2: SKD });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, sph(1, 8, 6), SKL, { p: [sx * 6.6, 9.5, 8.6], s: [6.6, 5.2, 4.4], c2: SK });                     // pecs
      put(b, sph(1, 8, 6), SK, { p: [sx * 9.5, 17.2, -1.5], s: [7.5, 5.2, 7], c2: SKD });                     // traps
      put(b, sph(0.9, 5, 3), SKD, { p: [sx * 6.8, 7.2, 12.3], s: [1, 1, 0.5] });
    }
    put(b, sph(1, 12, 7), SKD, { p: [0, 13.5, -7.5], s: [13.5, 9.5, 8], c2: 0x45422f });                      // hump
    for (i = 0; i < 6; i++) crSpike(b, 0, 21.5 - i * 3.6, -13.6 - sin(i / 5 * PI) * 2.2 + i * 0.5, 0, 1.0 + i * 0.16, 4.6 - abs(i - 2) * 0.5, 1.5, BN, { c2: BND });   // bony spine ridge
    for (sx = -1; sx <= 1; sx += 2) for (i = 0; i < 3; i++) put(b, sph(1, 5, 3), 0x48452f, { p: [sx * (5 + i * 2.6), 16 - i * 4, -12.8 + i * 1.2], s: [2.2, 1.6, 0.9] });   // warts / mottles
    put(b, ring(15.2, 1.2, 14, 4), HI, { p: [0, 9.6, 0.2], r: [0, 0, 0.66], s: [1, 1, 0.8], c2: HID });       // harness strap
    put(b, cyl(2.6, 2.6, 1.2, 8), IR, { p: [-3.4, 12.2, 11.4], r: [HP - 0.2, 0, 0], m: 0.8 });
    crSpike(b, -3.4, 12.2, 12, 0, -HP, 3.2, 1.1, IRD, { m: 0.8 });
    put(b, ext([-3, 0, 3, 0, 4.4, 5, 0, 7.5, -4.4, 5], 0.4, 0), WAR, { p: [5.5, 6.5, 11.9], r: [-0.1, 0.35, 0.2] });   // war-paint handprint
    // head: small, bald, sunk between the shoulders; jutting jaw with tusks
    b = B.head;
    put(b, cyl(5.6, 7.2, 3.6, 10), SKD, { p: [0, 0.6, 0.6] });
    put(b, sph(5.4, 12, 9), SK, { p: [0, 6.2, 0.8], s: [1.02, 0.95, 1.06], c2: SKD });
    put(b, sph(1, 10, 6), SKL, { p: [0, 2.6, 4.2], s: [5.9, 3.4, 5.6], c2: SK });                             // jaw
    put(b, box(7.6, 1.5, 2.2), SKD, { p: [0, 7.9, 5.4], r: [0.25, 0, 0] });                                    // brow
    put(b, sph(1, 6, 4), SKD, { p: [0, 5.6, 6.2], s: [1.9, 1.5, 1.5] });                                       // snub nose
    put(b, box(5.6, 0.8, 1), BLK, { p: [0, 3.7, 9.2] });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, sph(0.85, 6, 4), EYE, { p: [sx * 2.5, 6.9, 5.75], g: 1.6 });
      put(b, horn([[sx * 3.5, 2.6, 8.4], [sx * 4.9, 4.6, 9.8], [sx * 5.2, 7.6, 10.4], [sx * 4.6, 10.2, 9.8]], 1.35, 0.15, 7, 6), BN, { c2: BND });   // tusks
      put(b, cone(0.6, 1.6, 4), BN, { p: [sx * 1.4, 4.4, 9.3], flat: true });
      put(b, ext([0, -2, 3, -1.6, 8.5, 3.2, 3, 2.6, 0, 2.2], 0.7, 0.15), SK, { p: [sx * 4.6, 6.4, -0.6], r: [0, sx > 0 ? 0.5 : PI - 0.5, sx > 0 ? 0.2 : -0.2] });   // pointed ears
      put(b, tor(1.1, 0.3, 4, 8), IR, { p: [sx * 8.2, 5.2, -2.6], m: 1 });
    }
    for (i = 0; i < 3; i++) put(b, sph(1, 6, 3), SKD, { p: [0, 10.4 - i * 2.2, -3.2 - i * 0.9], s: [3.6 - i * 0.3, 1.0, 1.6] });   // neck folds
    // scrap-iron shoulder plate (left); bare right shoulder
    b = bone(D, 'padL', 'chest', d.shW, d.chest - 1.5, 0);
    put(b, dome(9.4, 10, 4), IR, { p: [1.5, 0.6, 0], r: [0, 0, -0.35], s: [1.1, 0.8, 1.15], m: 0.7, c2: RU });
    put(b, dome(7.4, 10, 3), IRD, { p: [6.4, -2.6, 0], r: [0, 0, -0.85], s: [1.05, 0.8, 1.1], m: 0.7 });
    put(b, taper(7, 6, 0.8, 0.8, 1), RU, { p: [2, 6.2, 4], r: [-0.5, 0.2, -0.3], m: 0.5 });                    // riveted patch
    pkRivets(b, 6, 8.8, 1.4, 1.15, 0.7, IRD, { m: 1, a0: 0.2, arc: 2.6 });
    crSpike(b, 2.5, 6.5, 0, 0, 0, 7, 1.9, IRD, { m: 0.8 }); crSpike(b, 7.5, 3.2, 2, -HP, 0.9, 5.5, 1.6, IRD, { m: 0.8 });
    put(b, ring(9.6, 0.7, 10, 4), HID, { p: [-3, -4, 0], r: [0, 0, 0.9], s: [0.6, 1, 1] });
    bone(D, 'padR', 'chest', -d.shW, d.chest - 1.5, 0);
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      b = B['arm' + S];
      put(b, sph(6.9, 10, 7), SK, { p: [0, -0.5, 0], c2: SKD });
      put(b, pkLimb(d.ua, [5.8, 6.6, 5.6, 4.9], 10, 6), SK, { c2: SKD });
      if (sx < 0) { put(b, ring(6.3, 0.8, 10, 4), HID, { p: [0, -6, 0] }); for (j = 0; j < 3; j++) put(b, cone(0.8, 2.6, 4), BN, { p: [-6.6, -7.6, -2 + j * 2], r: [PI, 0, 0], flat: true }); }
      b = B['fore' + S];
      put(b, sph(5.2, 8, 6), SKD, {});
      put(b, pkLimb(d.fa, [5.2, 7.6, 7.2, 5.6], 12, 8), SKL, { c2: SK });                                     // huge forearms
      put(b, pkLimb(6.5, [6.4, 6.6, 6.0], 10, 3), sx > 0 ? HI : IR, { p: [0, -8.6, 0], c2: sx > 0 ? HID : IRD, m: sx > 0 ? 0 : 0.7 });
      for (j = 0; j < 2; j++) put(b, ring(6.5 - j * 0.4, 0.5, 10, 3), sx > 0 ? ROPE : RU, { p: [0, -9.6 - j * 3.6, 0], m: sx > 0 ? 0 : 0.6 });
      if (sx < 0) for (j = 0; j < 3; j++) crSpike(b, -6.2, -9.5 - j * 2.2, 0, HP, HP, 3, 1.0, IRD, { m: 0.8 });
      b = B['hand' + S];
      pkGrip(b, sx, SK, SKD, { s: 1.6, gy: -3.6, gz: 0.4, cr: 4.4, k: SKL });
      b = B['leg' + S];
      put(b, pkLimb(d.ul, [7.4, 7.8, 6.4, 5.4], 10, 6), SK, { c2: SKD });
      b = B['shin' + S];
      put(b, sph(5.6, 8, 6), SKD, { p: [0, 0, 0.8] });
      put(b, pkLimb(d.ll, [5.4, 6.2, 5.0, 4.4], 10, 6), SK, { c2: SKD });
      put(b, pkLimb(5, [5.2, 5.6, 5.2], 10, 3), HI, { p: [0, -d.ll + 5.5, 0], c2: HID });
      put(b, ring(5.5, 0.5, 10, 3), ROPE, { p: [0, -d.ll + 3.4, 0] });
      crFoot(B['foot' + S], SK, SKD, BND, -5.0, 3.7, 8.5, 3);
    }
    // crude cleaver: notched rusted slab on a bound haft
    b = bone(D, 'weapon', 'handR', 0, -3.6, 0.4); b.rot = [HP, 0, 0];
    put(b, cyl(1.5, 1.8, 28, 7), WD, { p: [0, -3, 0], c2: WDD });
    for (i = 0; i < 6; i++) put(b, ring(1.75, 0.4, 6, 3), i % 2 ? HID : ROPE, { p: [0, -11 + i * 2.6, 0], r: [0, 0, 0.3] });
    put(b, sph(2.6, 6, 4), BN, { p: [0, -18, 0], c2: BND });
    put(b, ext([-2.2, 0, 8, -1, 12.5, 4, 12, 15, 13.5, 17, 12, 20, 11.5, 30, 6, 36.5, -1, 38, -3.2, 31, -2.2, 22, -3.4, 18, -2.2, 14], 1.5, 0.4), IR, { p: [0, 9, 0], m: 0.75, c2: IRD });
    put(b, ext([9.6, 3, 12.5, 4, 12, 15, 13.5, 17, 12, 20, 11.5, 30, 6, 36.5, 8.6, 29, 9.4, 18], 1.9, 0), 0xa9a096, { p: [0, 9, 0], m: 1 });   // ground edge
    put(b, ext([-2, 3, 4, 2, 5, 9, 1, 12, -2.4, 8], 2.0, 0), RU, { p: [0, 12, 0], m: 0.4 });                   // rust bloom
    put(b, cyl(1.2, 1.2, 2.2, 6), BLK, { p: [3.5, 38.5, 0], r: [HP, 0, 0] });
    for (i = 0; i < 3; i++) put(b, ring(2.3, 0.6, 6, 3), ROPE, { p: [0, 9.6 + i * 1.6, 0] });
    bone(D, 'grip2', 'weapon', 0, -9.5, 0);
    D.ik = { side: 'L', target: 'grip2' };
    D.drops.push({ bone: 'weapon', hand: 'handR', x: -26, z: 4, yaw: 0.45, y: 1.4 });
    D.sprites.push({ bone: 'head', p: [0, 6.9, 7.2], s: 8, col: EYE, op: 0.4 });
    D.sock = [0, 30, 0]; D.fxBase = 0xd9a05a;
    return finalize(D);
  }

  /* ── Mire Stalker: lean swamp reptile-kin with a tail and a finned crest ── */
  function buildStalker() {
    var SK = 0x5f6e54, SKD = 0x333d2e, SKL = 0x7c8862, BEL = 0xb3ac80, BELD = 0x7c7652, FIN = 0x8a4a32, FIND = 0x4a2a22, BN = 0xd9d0b0, BND = 0x8c8060, EYE = 0xffd23a, BLK = 0x0b0d0a,
      MUD = 0x4a3f2c, MUDD = 0x2a2318, MOT = 0x2d3829;
    var D = newDef({ ul: 19, ll: 17.5, fh: 6.5, spine: 9, chest: 13, neck: 2.5, shW: 7.8, legX: 4.4, ua: 15, fa: 14.5 });
    var B = skeleton(D), d = D.dims, i, j, sx, S, b, k, a, r0, r1;
    D.sty = { stride: 0.92, knee: 1.35, lean: 0.42, bounce: 1.0, arm: 0.2, back: 7, run: 1, head: 1 };
    B.spine.rot = [0.34, 0, 0]; B.head.rot = [-0.36, 0, 0];
    function fin(bn, y, z, w, h, o) { put(bn, ext([-w, 0, w, 0, w * 0.9, h * 0.55, w * 0.2, h, -w * 0.6, h * 0.5], 0.5, 0.1), FIN, { p: [0, y, z], r: [o || 0, HP, 0], c2: FIND }); }
    b = B.hips;
    put(b, pkLathe([0.01, -5.4, 5, -4.4, 6.9, -2, 7.3, 1, 6.4, 4], 12), SK, { s: [1, 1, 0.95], c2: SKD });
    put(b, sph(1, 8, 5), BEL, { p: [0, -0.5, 4.6], s: [5, 4.4, 2.6], c2: BELD });
    put(b, ring(7.4, 0.7, 12, 4), MUD, { p: [0, 2.4, 0], s: [1, 1, 0.95] });
    for (i = 0; i < 5; i++) put(b, cone(0.7, 3.4 + (i % 2), 4), BN, { p: [-5 + i * 2.5, 0.4, 6.6 - abs(i - 2) * 0.5], r: [PI, 0, 0], c2: BND, flat: true });
    put(b, taper(6, 7.5, 0.8, 1.3, 1), MUDD, { p: [0, -3, 6.6], r: [-0.1, 0, 0], c2: MUD });
    // tail (cloth chain swaying behind): thick root → whip tip, dorsal fins on top
    var tr = [4.9, 4.0, 3.0, 2.1, 1.2, 0.25], tlen = [11, 10.5, 10, 9, 8];
    var tl = chain(D, 'tail', 'hips', 0, -0.5, -4.6, tlen, 'back', { rest: 1.0, stream: 0.35, amp: 0.8 });
    for (i = 0; i < 5; i++) {
      put(tl[i], pkLimb(tlen[i], [tr[i], (tr[i] + tr[i + 1]) / 2, tr[i + 1]], 9, 0), SK, { c2: SKD, s: [0.9, 1, 1.1] });
      put(tl[i], sph(tr[i] * 0.98, 8, 5), SK, { s: [0.9, 1, 1.1] });
      put(tl[i], sph(1, 6, 4), BEL, { p: [0, -tlen[i] / 2, tr[i] * 0.55], s: [tr[i] * 0.6, tlen[i] * 0.5, tr[i] * 0.6], c2: BELD });
      if (i < 4) put(tl[i], ext([0, 0, 0, -tlen[i], 3.6 - i * 0.5, -tlen[i] * 0.45], 0.4, 0.1), FIN, { p: [0, 0, -tr[i] * 0.95], r: [0, HP, 0], c2: FIND });
      put(tl[i], sph(1, 5, 3), MOT, { p: [(i % 2 ? 1 : -1) * tr[i] * 0.7, -tlen[i] * 0.4, -tr[i] * 0.5], s: [tr[i] * 0.45, tlen[i] * 0.22, tr[i] * 0.45] });
    }
    put(tl[4], ext([0, 0, 3.2, -4, 0, -11, -3.2, -4], 0.4, 0.1), FIN, { p: [0, -3, 0], r: [0, HP, 0], c2: FIND });   // tail fluke
    b = B.spine;
    put(b, pkLathe([6.4, -0.6, 5.6, 3, 5.6, 6, 6.6, 9.4], 12, 6), SK, { s: [1, 1, 0.95], c2: SKD });
    put(b, sph(1, 8, 6), BEL, { p: [0, 4.4, 3.4], s: [4.4, 5.6, 2.8], c2: BELD });
    for (i = 0; i < 3; i++) put(b, box(6.4, 0.4, 0.6), BELD, { p: [0, 1.6 + i * 2.6, 5.9] });
    fin(b, 1.5, -5.4, 2.6, 5.5, 0);
    b = B.chest;
    put(b, pkLathe([6.4, 0, 8, 3.5, 8.6, 8, 7.6, 11, 5, 13.4, 3.4, 15, 3.0, 16.5], 12, 10), SK, { s: [1, 1, 1.02], c2: SKD });
    put(b, sph(1, 10, 6), BEL, { p: [0, 6.6, 5.2], s: [5.8, 6, 3.6], c2: BELD });                              // keel chest
    for (i = 0; i < 3; i++) put(b, box(8.4 - i, 0.4, 0.6), BELD, { p: [0, 3.2 + i * 2.6, 8.5 - i * 0.2] });
    for (i = 0; i < 3; i++) fin(b, 1.5 + i * 5, -8.6 + i * 0.6 + (i === 2 ? 2.2 : 0), 2.8, 8.5 - i * 1.2, -i * 0.12);   // dorsal sail
    for (sx = -1; sx <= 1; sx += 2) {
      for (i = 0; i < 4; i++) put(b, sph(1, 5, 3), MOT, { p: [sx * (3 + (i % 2) * 3), 3 + i * 3.1, -7.6 + (i % 2) * 1.4], s: [1.9, 1.5, 0.8] });
      put(b, sph(3.9, 8, 6), SK, { p: [sx * d.shW, d.chest - 2.6, 0], c2: SKD });
      put(b, ext([0, 0, 5, 1, 7.5, 5, 2, 3.4], 0.4, 0.1), FIN, { p: [sx * 3, 13.8, -1], r: [0, sx > 0 ? 0.5 : PI - 0.5, 0], c2: FIND });   // gill frills
    }
    // head: long snout, finned crest, lamp eyes
    b = B.head;
    put(b, cyl(2.7, 3.2, 4.6, 8), SK, { p: [0, 0.4, 0.2], c2: SKD });
    put(b, sph(1, 10, 7), SK, { p: [0, 5.2, 0.5], s: [4.1, 3.8, 5.2], c2: SKD });
    put(b, horn([[0, 5.2, 2.5], [0, 4.7, 8], [0, 4.0, 13], [0, 3.7, 15.5]], 3.7, 1.7, 7, 8), SK, { s: [1.05, 0.72, 1], p: [0, 1.8, 0], c2: SKL });   // upper jaw
    put(b, horn([[0, 2.2, 2], [0, 1.9, 8], [0, 2.0, 14]], 3.0, 1.2, 6, 8), BEL, { s: [1, 0.5, 1], p: [0, 1.3, 0], c2: BELD });                          // lower jaw
    put(b, box(3.4, 0.5, 9), BLK, { p: [0, 3.1, 8.8] });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, sph(1.25, 7, 5), EYE, { p: [sx * 3.2, 6.6, 3.9], g: 1.7 });
      put(b, box(0.5, 2.0, 0.6), BLK, { p: [sx * 3.95, 6.6, 4.3], r: [0, sx * 0.5, 0] });
      put(b, box(1.0, 1.1, 4.4), SKD, { p: [sx * 3.2, 8.0, 3.6], r: [0.15, sx * 0.25, sx * 0.3] });           // brow ridge
      for (i = 0; i < 4; i++) put(b, cone(0.42, 1.7, 4), BN, { p: [sx * (2.7 - i * 0.42), 3.3, 6 + i * 2.3], r: [PI, 0, 0], flat: true });
      put(b, sph(0.5, 4, 3), BLK, { p: [sx * 0.9, 5.9, 15.2] });
      put(b, ext([0, -1, 5, -3.5, 8.5, 1, 6, 5, 0, 3], 0.4, 0.1), FIN, { p: [sx * 3.3, 4, -1.2], r: [0, sx > 0 ? 0.75 : PI - 0.75, 0], c2: FIND });    // cheek frills
    }
    put(b, ext([-5, 0, 6, 0, 12, 4.5, 8.5, 6, 9.5, 10, 4.5, 9, 3, 13, -1, 8.5, -3.5, 4], 0.5, 0.1), FIN, { p: [0, 8.2, 0.4], r: [0, HP, 0], c2: FIND });   // head crest
    for (i = 0; i < 3; i++) put(b, sph(1, 5, 3), MOT, { p: [(i - 1) * 2.4, 8.2 - abs(i - 1) * 0.6, -2.5], s: [1.2, 0.8, 1.6] });
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      b = B['arm' + S];
      put(b, pkLimb(d.ua, [3.3, 3.7, 2.9, 2.4], 9, 6), SK, { c2: SKD });
      put(b, sph(1, 5, 3), MOT, { p: [sx * 2.4, -5, -1], s: [1.2, 2.6, 1.6] });
      b = B['fore' + S];
      put(b, sph(2.7, 7, 5), SKD, {});
      put(b, ext([0, 0, 0, -9, 5, -3], 0.4, 0.1), FIN, { p: [0, -1, -2], r: [0, HP, 0], c2: FIND });           // elbow fin
      put(b, pkLimb(d.fa, [2.7, 3.2, 2.5, 2.0], 9, 6), SKL, { c2: SK });
      for (j = 0; j < 3; j++) put(b, ring(2.6 - j * 0.15, 0.4, 8, 3), j % 2 ? MUDD : MUD, { p: [0, -8.5 - j * 1.6, 0], r: [0, 0, j % 2 ? 0.2 : -0.2] });
      b = B['hand' + S];
      pkGrip(b, sx, SKD, MOT, { s: 1.05, k: BN });
      b = B['leg' + S];
      put(b, pkLimb(d.ul, [5.4, 5.9, 4.6, 3.2], 10, 6), SK, { s: [0.9, 1, 1.25], c2: SKD });                   // haunch
      put(b, sph(1, 5, 3), MOT, { p: [sx * 3.6, -5, -1.5], s: [1.4, 3.2, 2.4] }); put(b, sph(1, 5, 3), MOT, { p: [sx * 3.2, -11, 1], s: [1.2, 2.2, 1.8] });
      b = B['shin' + S];
      put(b, sph(3.3, 7, 5), SKD, { p: [0, 0, 1.0] });
      put(b, horn([[0, 0.5, 0], [0, -6, -3.6], [0, -12, -3.0], [0, -d.ll, 0]], 3.1, 1.9, 8, 8), SKL, { c2: SK });   // back-bowed shank (reads digitigrade)
      crSpike(b, 0, -6.5, -5.2, 0, 2.0, 4.6, 1.2, BN, { c2: BND });                                            // hock spur
      for (j = 0; j < 2; j++) put(b, ring(2.3, 0.4, 8, 3), MUD, { p: [0, -d.ll + 2 + j * 1.6, 0] });
      b = B['foot' + S];
      crFoot(b, SK, SKD, BN, -7.0, 2.5, 10, 3);
      crSpike(b, 0, -4.6, -2, 0, 2.2, 4.5, 1.0, BN, { c2: BND });
      put(b, ext([-4, 0, 4, 0, 5.4, 6, -5.4, 6], 0.3, 0), FIND, { p: [0, -6.2, 3.5], r: [HP, 0, 0] });         // toe webbing
    }
    // bone hook-claws (right: forward grip · left: reverse grip, like the Shade's daggers)
    function claw(name, hand, flip) {
      var w = bone(D, name, hand, 0, -2.8, 0.3), q; w.rot = flip ? [-HP, PI, 0] : [HP, 0, 0];
      put(w, cyl(0.95, 0.9, 5.6, 6), MUDD, { p: [0, -0.4, 0] });
      for (q = 0; q < 3; q++) put(w, ring(1.0, 0.3, 6, 3), MUD, { p: [0, -2 + q * 1.5, 0], r: [0, 0, 0.3] });
      put(w, sph(1.5, 6, 4), BN, { p: [0, -3.8, 0], c2: BND });
      put(w, ext([-1.6, 0, 2.2, 0, 3.4, 5, 5.2, 10.5, 8.2, 16, 9.6, 18.5, 5.4, 15.5, 4.4, 12.6, 2.6, 11.6, 1.4, 8, -0.2, 7, -1.0, 3.5], 1.0, 0.35), BN, { p: [0, 2.6, 0], r: [0, HP, 0], c2: BND });
      put(w, ext([2.4, 4, 4.4, 10, 7.2, 15.4, 4.6, 11.4, 2.6, 6.6], 1.9, 0), 0x7fae3a, { p: [0, 2.6, 0], r: [0, HP, 0], g: 0.35 });   // venom groove
      for (q = 0; q < 3; q++) put(w, cone(0.5, 3.6, 4), BN, { p: [0, 1.6, (q - 1) * 1.3], r: [0.5 * (q - 1), 0, HP * 0.75], flat: true });   // knuckle talons
      return w;
    }
    claw('weapon', 'handR', false); claw('weapon2', 'handL', true);
    D.drops.push({ bone: 'weapon', hand: 'handR', x: -17, z: 10, yaw: 0.9, y: 0.8 });
    D.drops.push({ bone: 'weapon2', hand: 'handL', x: 19, z: -2, yaw: -1.9, y: 0.8 });
    D.sprites.push({ bone: 'head', p: [0, 6.6, 5.6], s: 11, col: EYE, op: 0.3 });
    D.sock = [0, 13, 0]; D.fxBase = 0xa6d24a;
    return finalize(D);
  }

  /* ── Thornback Poacher: wiry big-eared goblin with a quilled hump and a crude short bow ── */
  function buildPoacher() {
    var SK = 0xa79a5c, SKD = 0x6b6238, SKL = 0xc4b874, LE = 0x7a4f2c, LED = 0x40260f, P1 = 0x94703f, P2 = 0x57422d, P3 = 0xa58a5e, QL = 0x2e231a, QLT = 0xe0d2a8, BN = 0xd9d0b0, BND = 0x8c8060,
      WD = 0x6a4a2a, WDD = 0x35230f, EYE = 0xff7a2a, BLK = 0x0c0a08, FUR = 0x4a392a, FURD = 0x241a12, ROPE = 0x9a8457, ST = 0xe6dcc0;
    var D = newDef({ ul: 14, ll: 13, fh: 3.5, spine: 7, chest: 12.5, neck: 0.5, shW: 8.4, legX: 4.2, ua: 13, fa: 12.5 });
    var B = skeleton(D), d = D.dims, i, j, sx, S, b, k, a, el, yw, PT = [P1, P2, P3, LE];
    D.sty = { stride: 0.88, knee: 1.25, lean: 0.3, bounce: 1.2, arm: 0.6, back: 8, run: 1, head: 1.3 };
    B.spine.rot = [0.24, 0, 0]; B.head.rot = [-0.2, 0, 0];
    function patch(bn, x, y, z, w, h, ry, col, rz) {
      put(bn, box(w, h, 0.7), col, { p: [x, y, z], r: [0, ry, rz || 0] });
      put(bn, box(w + 0.5, 0.25, 0.9), ST, { p: [x, y + h / 2, z], r: [0, ry, rz || 0] });
    }
    b = B.hips;
    put(b, pkLathe([0.01, -4.6, 5, -3.8, 6.6, -1.6, 7, 1, 6.6, 3.4], 10), P2, { s: [1, 1, 0.85], c2: LED });
    put(b, cyl(7.2, 7.3, 2.2, 10), LE, { p: [0, 2.6, 0], s: [1, 1, 0.86], c2: LED });
    put(b, box(3, 3, 1), BN, { p: [0, 2.6, 6.2], c2: BND });
    patch(b, 4.4, -1, 5.0, 3.6, 3, 0.6, P3); patch(b, -4.6, -0.4, -4.6, 4, 3.4, PI + 0.6, P1);
    put(b, box(3.4, 4.4, 2.6), P1, { p: [-6.8, 0, 2], r: [0, -1.2, 0], c2: P2 }); put(b, box(3.8, 1.6, 3), LED, { p: [-6.8, 1.8, 2], r: [0, -1.2, 0] });   // pouch
    for (i = 0; i < 4; i++) crSpike(b, 6.6 + (i % 2) * 0.8, -1 + i * 0.3, -3 + i * 1.2, 0, 0.5 + i * 0.06, 13 + (i % 2) * 2, 0.45, QLT, { c2: QL });   // spare quill arrows at the hip
    put(b, cyl(2.2, 1.8, 8, 7), LE, { p: [7, -1.5, -1.5], r: [-0.5, 0, 0], c2: LED });
    crSkull(b, mat4([5.6, -2.6, 4.6], [0.2, 0.7, 0]), 0.55, BN, BND);                                          // little trophy skull
    var sa = chain(D, 'sash', 'hips', 0, 1.6, 6.3, [8.5, 7.5], 'front', { amp: 1.0 });
    put(sa[0], panel(8, 7.5, 8.9, 3, 1, -0.6), P1, { c2: P2 }); put(sa[1], panel(7.5, 5, 7.5, 4, 1, -0.6, 2.6), P2, { c2: LED });
    put(sa[0], box(3.4, 3, 0.4), P3, { p: [1.2, -4.6, 0.25], r: [0, 0, 0.2] });
    var bf = chain(D, 'cape', 'hips', 0, 1.6, -6.2, [8.5, 7], 'back', { rest: 0.1, stream: 0.6 });
    put(bf[0], panel(9, 9, 8.9, 3, 1, 0.9), FUR, { c2: FURD }); put(bf[1], panel(9, 6, 7, 4, 1, 0.9, 2.8), FURD, { c2: 0x150f0a });
    b = B.spine;
    put(b, pkLathe([6.4, -0.6, 5.9, 2.5, 6.0, 5, 6.8, 8.2], 10, 5), SK, { s: [1, 1, 0.86], c2: SKD });
    put(b, sph(1, 8, 5), SKL, { p: [0, 3, 3.6], s: [4.8, 3.6, 2.6], c2: SK });                                 // pot belly
    put(b, ring(6.3, 0.6, 10, 3), ROPE, { p: [0, 5.2, 0], r: [0, 0, 0.12], s: [1, 1, 0.86] });
    b = B.chest;
    put(b, pkLathe([6.6, 0, 7.8, 3, 8.5, 7, 7.9, 10, 5.4, 12.4, 3.2, 13.8], 12, 10), LE, { s: [1, 1, 0.86], c2: LED });
    patch(b, -3.6, 7.6, 6.9, 5, 4.4, -0.3, P3, 0.1); patch(b, 3.4, 4.2, 6.9, 4.6, 3.6, 0.3, P1, -0.15); patch(b, 3.8, 9.6, 6.3, 3.6, 3, 0.35, P2, 0.2);
    patch(b, 7.4, 6, 0.5, 5, 4, HP, P1, 0.1); patch(b, -7.5, 5, -0.5, 5.4, 4.6, -HP, P3, 0);
    for (i = 0; i < 4; i++) put(b, box(1.6, 0.3, 0.4), ST, { p: [0, 3 + i * 2.2, 7.5 - (i > 2 ? 0.8 : 0)], r: [0, 0, i % 2 ? 0.6 : -0.6] });
    put(b, ring(8.4, 0.7, 12, 3), LED, { p: [0, 6.6, 0], r: [0, 0, -0.7], s: [1, 1, 0.86] });                  // bandolier
    for (i = 0; i < 3; i++) put(b, cone(0.7, 2.8, 4), BN, { p: [-3.6 + i * 2.6, 9.2 - i * 2.1, 7.6], r: [PI, 0, 0], c2: BND, flat: true });
    put(b, sph(1, 10, 7), FUR, { p: [0, 9.5, -5.4], s: [8.2, 8.2, 6.2], c2: FURD });                            // quilled hump
    for (i = 0; i < 44; i++) {
      j = i % 7; k = (i - j) / 7; yw = (j - 3) / 3 * 1.15 + (k % 2 ? 0.18 : 0); el = 0.15 + k * 0.33 + (j % 2) * 0.1;
      a = 9.5 + ((i * 7) % 5) * 1.5 + (k < 3 ? 3.5 : 0);
      crSpike(b, -sin(el) * sin(yw) * 6.2, 9.5 + cos(el) * 7.4, -5.4 - sin(el) * cos(yw) * 5.4, yw, el + 0.25, a, 0.62, QLT, { c2: QL });
    }
    for (sx = -1; sx <= 1; sx += 2) { put(b, sph(3.9, 8, 6), SK, { p: [sx * d.shW, d.chest - 2.6, 0], c2: SKD }); put(b, dome(4.4, 8, 3), sx > 0 ? P1 : P3, { p: [sx * (d.shW + 0.3), d.chest - 2.2, 0], r: [0, 0, -sx * 0.4], s: [1.1, 0.8, 1.15] }); }
    // head: big, wide, bat ears, hooked nose, stitched leather cap
    b = B.head;
    put(b, cyl(2.3, 2.8, 2.6, 7), SKD, { p: [0, 0.4, 0] });
    put(b, sph(5.0, 12, 9), SK, { p: [0, 5.4, 0.8], s: [1.12, 0.92, 1.02], c2: SKD });
    put(b, sph(5.15, 10, 4, 0, TAU, 0, 1.25), LE, { p: [0, 5.6, 0.4], r: [-0.3, 0, 0], s: [1.13, 0.95, 1.04], c2: LED });   // cap
    put(b, box(0.5, 0.5, 9), ST, { p: [0, 10.4, -0.6], r: [0.1, 0, 0] });
    patch(b, -3.4, 8.8, 2.6, 3.4, 2.6, -0.4, P3, 0.3);
    put(b, horn([[0, 5.6, 4.6], [0, 5.0, 8.4], [0, 2.6, 10.6]], 1.6, 0.45, 6, 6), SKD, { c2: SK });            // hooked nose
    put(b, box(6.4, 0.9, 1.2), BLK, { p: [0, 2.3, 4.7] });                                                     // wide mouth
    put(b, sph(1, 8, 5), SK, { p: [0, 1.4, 3.4], s: [3.6, 1.6, 2.6], c2: SKD });
    for (i = 0; i < 5; i++) put(b, cone(0.45, 1.4 + (i % 2) * 0.6, 4), ST, { p: [-2.4 + i * 1.2, 2.2 + (i % 2 ? 0.5 : -0.1), 5.25], r: [i % 2 ? 0 : PI, 0, 0], flat: true });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, sph(1.45, 7, 5), EYE, { p: [sx * 2.6, 6.2, 4.75], s: [1, 1, 0.6], g: 1.6 });
      put(b, sph(0.55, 5, 3), BLK, { p: [sx * 2.5, 6.2, 5.65], s: [0.6, 1.3, 0.5] });
      put(b, box(3.0, 0.8, 1.2), LED, { p: [sx * 2.7, 7.8, 4.7], r: [0, 0, -sx * 0.4] });
      put(b, ext([0, -2.4, 3.5, -2.8, 14.5, 4.2, 11, 4.6, 6, 3.4, 0, 2.6], 0.6, 0.15), SK, { p: [sx * 4.6, 5.4, -0.2], r: [0, sx > 0 ? 0.5 : PI - 0.5, sx > 0 ? 0.3 : -0.3], c2: SKD });   // huge ears
      put(b, ext([1, -1.4, 3.5, -1.8, 11.6, 3.6, 6, 2.2, 1, 1.6], 0.2, 0), 0xb0705a, { p: [sx * 4.7, 5.4, 0.25], r: [0, sx > 0 ? 0.5 : PI - 0.5, sx > 0 ? 0.3 : -0.3] });
      put(b, tor(0.9, 0.26, 4, 7), BN, { p: [sx * 11, 6.2, -3.6], r: [0, HP, 0] });
    }
    for (i = 0; i < 7; i++) crSpike(b, (i % 3 - 1) * 2.2, 9.2 - (i > 3 ? 2.4 : 0), -2.4 - (i > 3 ? 2 : 0), (i % 3 - 1) * 0.5, 0.75 + (i > 3 ? 0.5 : 0), 7 + (i % 2) * 2.5, 0.5, QLT, { c2: QL });   // quill mohawk
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      b = B['arm' + S];
      put(b, pkLimb(d.ua, [3.0, 3.3, 2.6, 2.2], 8, 5), SK, { c2: SKD });
      put(b, ring(3.1, 0.4, 8, 3), ROPE, { p: [0, -5, 0] });
      b = B['fore' + S];
      put(b, sph(2.5, 6, 4), SKD, {});
      put(b, pkLimb(d.fa, [2.5, 2.9, 2.3, 1.9], 8, 5), SKL, { c2: SK });
      put(b, pkLimb(6, [3.0, 3.2, 2.8], 8, 3), sx > 0 ? P2 : P1, { p: [0, -3.5, 0], c2: LED });
      for (j = 0; j < 3; j++) put(b, box(0.3, 1.0, 0.4), ST, { p: [-sx * 1.2, -4.6 - j * 1.6, 2.9], r: [0, 0, j % 2 ? 0.6 : -0.6] });
      b = B['hand' + S];
      pkGrip(b, sx, SK, SKD, { s: 1.0, k: SKL });
      b = B['leg' + S];
      put(b, pkLimb(d.ul, [4.3, 4.6, 3.8, 3.2], 8, 5), sx > 0 ? P2 : LE, { c2: LED });
      patch(b, sx * 1.5, -6, 4.2, 3.6, 3.4, sx * 0.3, sx > 0 ? P3 : P1, 0.15);
      b = B['shin' + S];
      put(b, sph(3.3, 6, 4), P1, { p: [0, 0, 0.8] });
      put(b, pkLimb(d.ll, [2.9, 3.2, 2.5, 2.1], 8, 5), SK, { c2: SKD });
      put(b, pkLimb(5, [2.8, 3.0, 2.6], 8, 3), FUR, { p: [0, -d.ll + 5.6, 0], c2: FURD });
      put(b, ring(2.8, 0.36, 8, 3), ROPE, { p: [0, -d.ll + 3.2, 0], r: [0, 0, 0.2] });
      crFoot(B['foot' + S], SK, SKD, BND, -4.0, 2.5, 7.5, 3);
    }
    // crude short bow: crooked branch limbs, sinew wrap, bone tips; the arrow is one of its own quills
    b = bone(D, 'bow', 'handL', 0, -2.7, 0.3); b.rot = [HP, 0, 0];
    put(b, cyl(1.4, 1.4, 6.6, 7), LE, { c2: LED });
    for (i = 0; i < 4; i++) put(b, ring(1.46, 0.3, 6, 3), i % 2 ? LED : ROPE, { p: [0, -2.4 + i * 1.6, 0], r: [0, 0, 0.25] });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, horn([[0, sx * 2.8, 0.3], [sx * 0.6, sx * 9, 2.6], [-sx * 0.5, sx * 16, 1.0], [0, sx * 22, -3.4], [0, sx * 24, -5.2]], 1.45, 0.6, 10, 6), WD, { c2: sx > 0 ? WDD : undefined, s: [1.2, 1, 1] });
      put(b, sph(1.3, 5, 4), WDD, { p: [sx * 0.6, sx * 9, 2.7] });                                             // knot
      put(b, ring(1.2, 0.4, 6, 3), ROPE, { p: [0, sx * 15, 1.3] });
      put(b, cone(0.8, 3.4, 5), BN, { p: [0, sx * 25.6, -4.6], r: [sx > 0 ? 0.6 : PI - 0.6, 0, 0], c2: BND });
    }
    put(b, cone(0.5, 3.4, 4), BN, { p: [0.4, 12, 1.2], r: [PI, 0, 0.3], flat: true }); put(b, box(0.3, 4.6, 1.3), 0x7a2a1c, { p: [-0.6, 12.6, 1.0], r: [0.6, 0, -0.2] });
    b = bone(D, 'strT', 'bow', 0, 24, -5.2); b.shadow = false; put(b, cyl(0.26, 0.26, 1, 4), 0xe6dcc0, { p: [0, -0.5, 0], g: 0.2 });
    b = bone(D, 'strB', 'bow', 0, -24, -5.2); b.shadow = false; put(b, cyl(0.26, 0.26, 1, 4), 0xe6dcc0, { p: [0, 0.5, 0], g: 0.2 });
    b = bone(D, 'arrow', 'bow', 0.9, 0.4, -5.2, 2); b.shadow = false;
    put(b, cone(0.5, 25, 5), QL, { p: [0, 0, 12.5], r: [-HP, 0, 0], c2: QLT }); put(b, cone(0.55, 6, 5), QLT, { p: [0, 0, 23], r: [HP, 0, 0], g: 0.25 });
    for (j = 0; j < 2; j++) put(b, ext([0, -2.2, 1.1, -1.6, 1.1, 1.4, 0, 2.2], 0.14, 0), 0x7a2a1c, { p: [0, 0, 3.2], r: [HP, j * HP + 0.4, 0], g: 0.2 });
    bone(D, 'nock', 'bow', 0, 0, -5.2);
    D.ik = { side: 'R', target: 'nock' };
    D.bow = { tipY: 24, z: -5.2, pull: 15 };
    D.drops.push({ bone: 'bow', hand: 'handL', x: 18, z: 4, yaw: 1.2, y: 1.2, flat: 1 });
    D.sprites.push({ bone: 'head', p: [0, 6.2, 6.4], s: 9, col: EYE, op: 0.3 });
    D.sock = [0.9, 0.4, 20]; D.fxBase = 0xd9c7a3;
    return finalize(D);
  }

  /* ── Gravemaw Warlord (elite): towering horned beast-lord in rusted plate over fur ── */
  function buildWarlord() {
    var IR = 0x5c524c, IRD = 0x2c2624, IRL = 0x8a8078, RU = 0x74432a, RUD = 0x3e2416, FUR = 0x3d2b1d, FURD = 0x1a110b, FURL = 0x5e452b, HIDE = 0x5c4638, BN = 0xddd3b0, BND = 0x8e8262,
      HN = 0x2a2420, HNL = 0xb9aa88, EM = 0xff6a1e, EMH = 0xffb347, BLK = 0x0a0908, LE = 0x3c2a1c, LED = 0x1e140c, WD = 0x3a281a, RED = 0x5e1a12;
    var D = newDef({ ul: 20, ll: 18.5, fh: 6, spine: 10, chest: 22, neck: 1, shW: 18.5, legX: 8, ua: 17, fa: 16 });
    var B = skeleton(D), d = D.dims, i, j, sx, S, b, k, a, par;
    D.sty = { stride: 0.72, knee: 1.15, lean: 0.2, bounce: 1.9, arm: 0.5, back: 12, run: 1, head: 1.12 };
    B.spine.rot = [0.12, 0, 0]; B.head.rot = [-0.04, 0, 0];
    function tufts(bn, n, R, y, zs, len, o) { for (var q = 0; q < n; q++) { var an = (q + 0.5) / n * TAU; crTuft(bn, sin(an) * R, y, cos(an) * R * zs, an + PI, PI - 0.25, len + (q % 3), 2.6, q % 2 ? FUR : FURL, FURD); } }
    b = B.hips;
    put(b, pkLathe([0.01, -5.5, 9.5, -4.6, 11.4, -1.5, 12.2, 3, 11.8, 5.5], 12), FUR, { s: [1, 1, 0.82], c2: FURD });
    tufts(b, 14, 12.4, 0, 0.82, 7);
    put(b, cyl(12.8, 12.8, 3.6, 14), LE, { p: [0, 4.6, 0], s: [1, 1, 0.84], c2: LED });
    pkRivets(b, 12, 13, 4.6, 0.84, 0.9, IRD, { m: 1 });
    crSkull(b, mat4([0, 3.6, 11.4], [0.1, 0, 0]), 1.25, BN, BND, EM, 1.2);                                      // skull buckle
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, taper(3, 13, 10, 1, 1.25), RU, { p: [sx * 12.6, -3.6, 0], r: [0, 0, sx * 0.2], m: 0.6, c2: RUD }); // rust tassets
      put(b, taper(3.2, 2, 10.6, 1, 1), IRD, { p: [sx * 13.6, -9.6, 0], r: [0, 0, sx * 0.2], m: 0.8 });
      for (j = -1; j <= 1; j++) crSpike(b, sx * 14.2, -4 + j * 3.6, j * 3, -sx * HP, HP, 3.6, 1.2, IRD, { m: 0.9 });
      crSkull(b, mat4([sx * 9.5, -2.5, 8.6 - (sx > 0 ? 0 : 1)], [0.2, sx * 0.6, sx * 0.15]), 0.95, BN, BND);   // hip trophies
      put(b, box(0.7, 5, 0.7), LED, { p: [sx * 9.3, 2.2, 8.9] });
    }
    crSkull(b, mat4([5, -7.5, 9.6], [0.3, 0.3, -0.2]), 0.8, BND, 0x6a6048);
    var tb = chain(D, 'tab', 'hips', 0, 3.4, 10.6, [13, 13], 'front', { amp: 0.7 });
    put(tb[0], panel(10, 10.5, 13.4, 3, 1, -0.8), HIDE, { c2: LE }); put(tb[1], panel(10.5, 7.5, 13, 4, 1, -0.8, 4.4), LE, { c2: LED });
    put(tb[0], ext([0, -4, 3, -1, 2, 3.4, -2, 3.4, -3, -1], 0.5, 0), RED, { p: [0, -7, 0.3] });
    for (sx = -1; sx <= 1; sx += 2) put(tb[1], cone(0.9, 3.6, 4), BN, { p: [sx * 3, -8.6, 0.4], r: [PI, 0, 0], flat: true });
    b = B.spine;
    put(b, cyl(10.6, 11.4, 6, 14), FUR, { p: [0, 3, 0], s: [1, 1, 0.82], c2: FURD });
    put(b, cyl(11.6, 10.8, 5, 14), RU, { p: [0, 7.6, 0.4], s: [1, 1, 0.84], m: 0.6, c2: RUD });
    put(b, ring(11.5, 0.6, 14, 4), IRD, { p: [0, 5.2, 0.4], s: [1, 1, 0.84], m: 0.9 });
    tufts(b, 10, 11.2, 2.5, 0.82, 5);
    for (i = 0; i < 3; i++) put(b, taper(6, 3, 1.4, 0.8, 1), i % 2 ? IRD : IR, { p: [0, 1.6 + i * 3, -9.2], m: 0.8 });
    // chest: fur bulk, rusted breastplate, crossed spiked harness with skull trophies, mane
    b = B.chest;
    put(b, sph(1, 16, 10), FUR, { p: [0, 10.5, -0.4], s: [17.4, 13, 13], c2: FURD });
    put(b, sph(1, 14, 8, 0, PI), RU, { p: [0, 10.2, 1.4], s: [14.6, 11.4, 13.8], m: 0.65, c2: RUD });     // breastplate (front half)
    put(b, taper(1.8, 13, 1.6, 0.5, 1), IRD, { p: [0, 9.6, 13.6], r: [0.1, 0, 0], m: 0.9 });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, ring(16.2, 1.3, 16, 4), LE, { p: [0, 10.5, 0.4], r: [0, 0, sx * 0.72], s: [1, 1, 0.84], c2: LED });
      for (i = 0; i < 4; i++) { a = -0.5 + i * 0.34; crSpike(b, sx * (4 + i * 3.2) * (1), 18.6 - i * 3.6 + 0.6, 12.6 - i * 0.5, 0, -HP + 0.2, 3.6, 1.2, IRD, { m: 0.9 }); }
      put(b, ext([0, 0, 3.4, 2, 2.6, 7, 0, 5], 0.5, 0), RUD, { p: [sx * 6, 3.4, 13.1], r: [0, sx > 0 ? 0 : PI, 0], m: 0.5 });   // plate gashes / rust
      crSkull(b, mat4([sx * 9.6, 10.6, 11.2], [0.1, sx * 0.55, sx * 0.2]), 0.85, BN, BND);
      for (i = 0; i < 5; i++) {   // mane over the shoulders and down the back
        k = sx * (2.6 + i * 3.4);
        put(b, sph(4.8, 6, 4), i % 2 ? FUR : FURL, { p: [k, 21 - i * 1.0, -6.4 + i * 1.2], s: [1, 0.85, 1], c2: FURD, flat: true });
        crTuft(b, k, 18 - i * 0.8, -11 + i * 1.3, sx * i * 0.2, 2.3, 8, 2.8, FURL, FURD);
        crTuft(b, k * 0.9, 11 - i * 0.5, -12.6 + i * 1.2, sx * i * 0.2, 2.6, 7, 2.6, FUR, FURD);
        crTuft(b, k, 23.4 - i * 1.2, -4 + i, sx * i * 0.25, 0.9, 6, 2.2, FURL, FUR);
      }
    }
    crSkull(b, mat4([0, 15.6, 13.4], [0.05, 0, 0]), 1.15, BN, BND, EM, 1.0);
    put(b, cyl(8, 11.5, 3.4, 12), IRD, { p: [0, 20.6, 0.6], m: 0.8 });                                          // gorget
    for (i = 0; i < 5; i++) crSpike(b, 0, 20 - i * 4, -13 - sin(i / 4 * PI) * 1.5, 0, 1.1 + i * 0.12, 7.5 - i * 0.6, 1.7, BN, { c2: BND });   // bone spines through the mane
    // spiked rusted pauldrons
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      b = bone(D, 'pad' + S, 'chest', sx * d.shW, d.chest - 1.5, 0);
      put(b, dome(10.6, 12, 4), RU, { p: [sx * 1.5, 1, 0], r: [0, 0, -sx * 0.32], s: [1.12, 0.86, 1.2], m: 0.65, c2: RUD });
      put(b, dome(8.6, 12, 3), IR, { p: [sx * 7, -2.6, 0], r: [0, 0, -sx * 0.85], s: [1.05, 0.8, 1.12], m: 0.8, c2: IRD });
      put(b, tor(10.4, 0.8, 4, 10, PI), IRD, { p: [sx * 1.5, 1, 0], r: [0, HP, -sx * 0.32], s: [1.0, 0.9, 1.14], m: 0.9 });
      crSpike(b, sx * 1.5, 8.6, 0, 0, 0, 11, 2.6, IRD, { m: 0.9, n: 5, c2: IR }); crSpike(b, sx * 7, 6.4, 0, -sx * HP, 0.7, 9, 2.2, IRD, { m: 0.9, n: 5 });
      crSpike(b, sx * 3, 6.4, 6, 0, -0.5, 6.5, 1.8, IRD, { m: 0.9 }); crSpike(b, sx * 3, 6.4, -6, 0, 0.5, 6.5, 1.8, IRD, { m: 0.9 });
      pkRivets(b, 5, 9.6, 2, 1.15, 0.8, IRL, { m: 1, a0: sx > 0 ? 0.3 : PI + 0.3, arc: 2.5 });
      tufts(b, 5, 8.6, -3, 1, 5);
    }
    // head: horned beast skull-face
    b = B.head;
    put(b, cyl(6, 8, 4, 10), FURD, { p: [0, 0.6, -0.4] });
    put(b, sph(6.2, 12, 9), FUR, { p: [0, 7.4, -0.4], s: [1.05, 1, 1.1], c2: FURD });
    put(b, sph(1, 12, 8), BN, { p: [0, 8.4, 2.6], s: [5.6, 4.9, 5.2], c2: BND });                               // bone face-plate
    put(b, horn([[0, 7.8, 3], [0, 6.2, 9], [0, 4.6, 13], [0, 4.2, 14.6]], 4.5, 2.5, 7, 8), BN, { s: [1, 0.82, 1], p: [0, 1.2, 0], c2: BND });   // long bone muzzle
    put(b, horn([[0, 3.2, 1], [0, 1.6, 7.5], [0, 1.4, 12.4]], 3.6, 1.9, 6, 8), FURD, { s: [1, 0.62, 1], p: [0, 0.8, 0] });                       // lower jaw
    put(b, box(8.6, 1.8, 2.4), BND, { p: [0, 10.2, 6.6], r: [0.3, 0, 0] });                                     // heavy brow
    for (sx = -1; sx <= 1; sx += 2) put(b, sph(0.8, 5, 3), BLK, { p: [sx * 1.1, 5.6, 14.2], s: [1, 0.8, 0.8] });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, sph(1.8, 6, 4), BLK, { p: [sx * 2.9, 8.6, 6.9], s: [1.1, 0.9, 0.6] });
      put(b, sph(1.05, 6, 4), EM, { p: [sx * 2.9, 8.6, 7.45], g: 2.2 });
      put(b, horn([[sx * 4.6, 11, -0.5], [sx * 12.5, 12.5, -1.5], [sx * 18.5, 17, 1.5], [sx * 19, 24.5, 7], [sx * 15.5, 29.5, 11]], 3.7, 0.3, 12, 8), HN, { c2: HNL });   // great horns
      for (j = 0; j < 3; j++) put(b, ring(3.4 - j * 0.45, 0.5, 8, 3), IRD, { p: [sx * (7 + j * 3.2), 11.6 + j * 0.5, -0.8 - j * 0.3], r: [0, 0, HP - sx * 0.2], m: 0.9 });
      put(b, horn([[sx * 4.6, 4, 3], [sx * 7.5, 2.6, 6], [sx * 8, 3.6, 10]], 1.6, 0.2, 6, 6), BN, { c2: BND });                                                           // cheek tusks
      for (j = 0; j < 3; j++) put(b, cone(0.6, 2.2, 4), BN, { p: [sx * (1.5 + j * 0.7), 3.4 + j * 0.5, 12.6 - j * 2.4], r: [PI, 0, 0], flat: true });                      // fangs
      put(b, ext([0, -1.6, 2, -2, 7, 1.6, 2, 2], 0.6, 0.1), FUR, { p: [sx * 5.6, 8, -2.6], r: [0, sx > 0 ? 0.7 : PI - 0.7, sx > 0 ? -0.2 : 0.2], c2: FURD });
      for (j = 0; j < 4; j++) crTuft(b, sx * (2 + j * 1.4), 10 - j * 2.6, -5.4, sx * 0.3, 2.2, 7, 2.4, j % 2 ? FUR : FURL, FURD);
    }
    for (j = 0; j < 4; j++) crTuft(b, 0, 13 - j * 1.6, -2 - j * 1.6, 0, 0.7 + j * 0.3, 6, 2.4, FURL, FURD);
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      b = B['arm' + S];
      put(b, pkLimb(d.ua, [6.4, 7.2, 6.2, 5.4], 10, 6), FUR, { c2: FURD });
      tufts(b, 6, 6.4, -8, 1, 4);
      put(b, ring(6.6, 0.9, 10, 4), IRD, { p: [0, -6, 0], m: 0.9 });
      b = B['fore' + S];
      put(b, sph(5.6, 8, 6), IR, { m: 0.8, c2: IRD });
      crSpike(b, 0, 0.5, -4.6, 0, HP + 0.3, 6.5, 2, IRD, { m: 0.9 });
      put(b, pkLimb(d.fa, [5.6, 6.8, 6.2, 5.0], 12, 6), RU, { m: 0.6, c2: RUD });
      put(b, ring(6.7, 0.6, 12, 3), IRD, { p: [0, -3.4, 0], m: 0.9 }); put(b, ring(5.4, 0.6, 12, 3), IRD, { p: [0, -d.fa + 2.4, 0], m: 0.9 });
      for (j = 0; j < 3; j++) crSpike(b, sx * 6, -4.5 - j * 3.2, 0, -sx * HP, HP, 4.4, 1.3, IRD, { m: 0.9 });
      b = B['hand' + S];
      pkGrip(b, sx, IR, IRD, { s: 1.6, m: 0.9, gy: -3.6, gz: 0.4, cr: 4.4, k: RU });
      b = B['leg' + S];
      put(b, pkLimb(d.ul, [7.6, 8.2, 6.8, 5.6], 10, 6), FUR, { c2: FURD });
      tufts(b, 6, 7.2, -9, 1, 5);
      put(b, taper(7.6, 11, 2, 1.2, 1), RU, { p: [0, -7, 6.6], r: [-0.08, 0, 0], m: 0.6, c2: RUD });
      crSpike(b, 0, -5, 7.8, 0, -HP, 3.4, 1.2, IRD, { m: 0.9 });
      b = B['shin' + S];
      put(b, sph(6, 8, 6), IR, { p: [0, 0, 1], m: 0.8, c2: IRD });
      crSpike(b, 0, 1, 6, 0, -1.0, 5.5, 1.8, IRD, { m: 0.9 });
      put(b, pkLimb(d.ll - 3, [5.6, 6.4, 5.4, 4.6], 12, 5), RU, { p: [0, -1, 0], m: 0.6, c2: RUD });
      put(b, ring(6.3, 0.6, 12, 3), IRD, { p: [0, -4, 0], m: 0.9 });
      tufts(b, 7, 4.8, -d.ll + 4.5, 1, 5);
      // cloven hoof
      b = B['foot' + S];
      put(b, cyl(4.4, 5.2, 3, 8), FUR, { p: [0, -0.4, 0], c2: FURD });
      for (j = -1; j <= 1; j += 2) { put(b, sph(1, 8, 5), 0x16110e, { p: [j * 2.0, -4.6, 2.6], s: [2.3, 2.6, 4.8] }); put(b, cone(2.2, 3.6, 5), 0x16110e, { p: [j * 2.0, -5.4, 7.4], r: [HP, 0, 0], s: [1, 1, 0.8] }); }
      put(b, sph(1, 6, 4), 0x16110e, { p: [0, -4.4, -2.4], s: [3.2, 2.4, 2.6] });
    }
    // ragged pelt cape
    var cw = [30, 34, 36, 30], cp = chain(D, 'cape', 'chest', 0, 17.6, -12.6, [17, 17, 15], 'back', { rest: 0.1, stream: 0.7 });
    for (i = 0; i < 3; i++) {
      put(cp[i], panel(cw[i], cw[i + 1], i === 2 ? 15 : 17.4, 8, 2, 5 + i * 0.6, i === 2 ? 8 : 0), i % 2 ? FURD : FUR, { c2: i === 2 ? 0x0e0906 : (i % 2 ? FUR : FURD) });
      for (j = 0; j < 5; j++) crTuft(cp[i], (j - 2) * cw[i] * 0.2, -4 - (j % 2) * 5, 2.5 - abs(j - 2) * 0.2, 0, PI - 0.5, 7, 2.6, FURL, FURD);
    }
    put(cp[1], ext([0, -7, 6, -1, 4, 6, 0, 3, -4, 6, -6, -1], 0.3, 0), RED, { p: [0, -8, -0.4] });               // blood-daubed claw mark
    // jagged double-bit greataxe
    b = bone(D, 'weapon', 'handR', 0, -3.6, 0.4); b.rot = [HP, 0, 0];
    put(b, cyl(1.7, 1.9, 74, 8), WD, { p: [0, 15, 0], c2: 0x1e140c });
    for (i = 0; i < 8; i++) put(b, ring(1.95, 0.42, 6, 3), i % 2 ? LED : LE, { p: [0, -14 + i * 2.5, 0], r: [0, 0, 0.3] });
    put(b, cone(2.2, 6, 6), IRD, { p: [0, -25, 0], r: [PI, 0, 0], m: 0.9 });
    put(b, cyl(2.6, 2.6, 16, 8), IRD, { p: [0, 42, 0], m: 0.9 });
    var AX = [2, -9, 10, -13, 17, -18, 23, -11, 20, -7, 24.5, -2, 21, 1, 24, 6, 19, 9, 22, 15, 14, 14, 9, 10, 2, 8];
    put(b, ext(AX, 1.6, 0.5), IR, { p: [0, 42, 0], m: 0.85, c2: IRD });
    put(b, ext(AX, 1.4, 0.4), IR, { p: [0, 42, 0], r: [0, PI, 0], s: [0.78, 0.9, 1], m: 0.85, c2: IRD });
    put(b, ext([17, -18, 23, -11, 20, -7, 24.5, -2, 21, 1, 24, 6, 19, 9, 22, 15, 18.6, 8, 20.6, 0, 18.4, -9], 2.0, 0), IRL, { p: [0, 42, 0], m: 1 });   // bright chipped edge
    put(b, ext([4, -6, 12, -8, 14, 0, 10, 6, 4, 4], 2.0, 0), RU, { p: [0, 42, 0], m: 0.4 });
    put(b, ext([4, -6, 12, -8, 14, 0, 10, 6, 4, 4], 1.8, 0), RU, { p: [0, 42, 0], r: [0, PI, 0], s: [0.78, 0.9, 1], m: 0.4 });
    for (i = 0; i < 3; i++) put(b, box(1.3, 1.3, 2.4), EM, { p: [5 + i * 3.6, 42 + (i % 2 ? 2 : -2), 0], r: [0, 0, PI / 4], g: 1.3 });   // ember runes
    put(b, cone(2.6, 12, 6), IRD, { p: [0, 57, 0], m: 0.9 });
    crSkull(b, mat4([0, 30.5, 2.6], [0, 0, 0]), 0.9, BN, BND);
    for (i = 0; i < 3; i++) put(b, ring(2.3, 0.6, 6, 3), LE, { p: [0, 32 + i * 1.5, 0] });
    bone(D, 'grip2', 'weapon', 0, -9.5, 0);
    D.ik = { side: 'L', target: 'grip2' };
    D.drops.push({ bone: 'weapon', hand: 'handR', x: -34, z: 4, yaw: 0.45, y: 1.8 });
    D.sprites.push({ bone: 'head', p: [0, 8.7, 8], s: 15, col: EM, op: 0.55 });
    D.sprites.push({ bone: 'chest', p: [0, 9, 0], s: 150, col: 0xff4a12, op: 0.11 });                           // elite aura
    D.sock = [0, 44, 0]; D.fxBase = 0xff7a2a;
    return finalize(D);
  }

  /* ── Hollow Seer (elite): gaunt antlered wraith-shaman ── */
  function buildSeer() {
    var BN = 0xd8d0b4, BND = 0x8e8465, BNK = 0x5a5340, MO = 0x4d5a36, MOD = 0x262f1c, MOL = 0x748248, BK = 0x4a392a, BKD = 0x21180f, RB = 0x37322a, RBD = 0x15120e, VOID = 0x060706,
      GH = 0xc4f2e4, GHD = 0x6fb8a8, ROPE = 0x8a7a55, RST = 0x8a3b22, SKN = 0x6f6c5a, SKND = 0x3c3a30, FE = 0x2a2622;
    var D = newDef({ ul: 22, ll: 20, fh: 4, spine: 9, chest: 15, neck: 3, shW: 8.6, legX: 3.2, ua: 16, fa: 15 });
    var B = skeleton(D), d = D.dims, i, j, sx, S, b, k, a, ro, pm;
    D.sty = { stride: 0.5, knee: 0.9, lean: 0.2, bounce: 0.8, arm: 0.3, back: 8, run: 1, robe: 1, head: 1.1 };
    B.spine.rot = [0.14, 0, 0]; B.head.rot = [0.06, 0, 0];
    function charm(bn, x, y, z, len, kind) {   // hanging cord with a bone / feather / tooth
      put(bn, cyl(0.16, 0.16, len, 3), ROPE, { p: [x, y - len / 2, z] });
      if (kind === 0) put(bn, cyl(0.5, 0.5, 3.2, 5), BN, { p: [x, y - len - 1, z], r: [0, 0, 0.5], c2: BND });
      else if (kind === 1) put(bn, ext([0, 0, 1.1, -1.6, 0.6, -5.4, 0, -6.4, -0.6, -5.4, -1.1, -1.6], 0.15, 0), FE, { p: [x, y - len, z], r: [0, 0.6, 0] });
      else put(bn, cone(0.7, 2.6, 4), BN, { p: [x, y - len - 1, z], r: [PI, 0, 0], flat: true });
    }
    b = B.hips;
    put(b, pkLathe([0.01, -4, 5.4, -3.4, 7.2, -1, 7.5, 2, 6.6, 4], 12), RB, { s: [1, 1, 0.86], c2: RBD });
    put(b, ring(7.7, 0.7, 12, 4), ROPE, { p: [0, 2.6, 0], r: [0, 0, 0.08], s: [1, 1, 0.88] });
    for (i = 0; i < 9; i++) { a = (i / 9) * TAU + 0.35; charm(b, sin(a) * 8, 2.4, cos(a) * 7, 3 + (i % 3) * 2, i % 3); }
    crSkull(b, mat4([-6.6, -1.2, 5.2], [0.2, -0.8, 0]), 0.6, BN, BND);
    // ragged robe skirt: bark outer, moss streaks, split at the front, torn hem
    var sk = chain(D, 'sk', 'hips', 0, 1.2, 0, [14.5, 14.5, 14], 'skirt');
    var sr = [7.4, 9.6, 11.8, 13.6], sc = [RB, 0x2e2a23, 0x24201a, RBD], fa = [0, 0.05, 0.1, 0.16], SL = 0.42;
    for (i = 0; i < 3; i++) {
      ro = { a0: fa[i], a1: fa[i + 1], F: 5, n: 30, ny: 2, t0: SL, tl: TAU - SL * 2, ph: 0.9, hem: i === 2 ? 6.5 : 0 };
      put(sk[i], robe(sr[i], sr[i + 1], 14.7, ro), sc[i], { c2: sc[i + 1], s: [1, 1, 0.9] });
      put(sk[i], robe(sr[i], sr[i + 1], 14.7, { a0: fa[i], a1: fa[i + 1], F: 5, ph: 0.9, n: 5, ny: 2, t0: 1.9, tl: 0.7, off: 0.2, hem: i === 2 ? 5 : 0 }), MO, { c2: MOD, s: [1, 1, 0.9] });
      put(sk[i], robe(sr[i], sr[i + 1], 14.7, { a0: fa[i], a1: fa[i + 1], F: 5, ph: 0.9, n: 4, ny: 2, t0: 3.9, tl: 0.5, off: 0.2, hem: i === 2 ? 7 : 0 }), BK, { c2: BKD, s: [1, 1, 0.9] });
      put(sk[i], robe(sr[i] - 0.8, sr[i + 1] - 1.2, 14.7, { a0: 0.02, a1: 0.04, F: 9, n: 8, ny: 1, t0: -SL - 0.1, tl: SL * 2 + 0.2 }), VOID, { s: [1, 1, 0.9] });   // black hollow behind the split
    }
    for (i = 0; i < 6; i++) { a = 0.9 + i * 0.85; charm(sk[1], sin(a) * 11.2, -1 - (i % 2) * 4, cos(a) * 10.2, 4 + (i % 3), i % 3); }
    // spine: bare vertebrae in a hollow, rag wraps
    b = B.spine;
    put(b, cyl(3.4, 4.6, 9.4, 8), VOID, { p: [0, 4.4, -0.4] });
    for (i = 0; i < 4; i++) { put(b, cyl(1.7, 1.7, 1.6, 6), BN, { p: [0, 1 + i * 2.5, -2.6], c2: BND }); crSpike(b, 0, 1 + i * 2.5, -3.6, 0, HP, 2.6, 0.7, BND); }
    put(b, robe(5.4, 7.2, 8.6, { a0: 0.03, a1: 0.1, F: 5, n: 14, ny: 1, t0: 0.9, tl: TAU - 1.8, hem: 2.4 }), BK, { p: [0, 9.4, 0], s: [1, 1, 0.82], c2: BKD });
    put(b, ring(5.6, 0.5, 10, 3), ROPE, { p: [0, 6.8, 0], r: [0.1, 0, 0.1], s: [1, 1, 0.84] });
    // chest: exposed ribcage round a dark hollow with a faint ghost-light inside; moss mantle over the shoulders
    b = B.chest;
    put(b, sph(1, 10, 7), VOID, { p: [0, 6.6, 0], s: [6.2, 7.4, 4.6] });
    put(b, sph(1.9, 7, 5), GH, { p: [0, 7, 1.0], g: 1.3 });
    put(b, cyl(1.5, 1.5, 15, 6), BN, { p: [0, 7, -4.6], c2: BND });
    put(b, taper(2.0, 9, 1.1, 1.5, 1), BN, { p: [0, 8.4, 5.6], r: [0.12, 0, 0], c2: BND });                     // sternum
    for (i = 0; i < 5; i++) for (sx = -1; sx <= 1; sx += 2) {
      k = 7.4 - abs(i - 1.6) * 0.75;
      put(b, arcRing(k, 0.62, 9, sx > 0 ? -HP : HP + 0.22, PI - 0.22), BN, { p: [0, 2.6 + i * 2.5, 0], r: [sx * 0.0, 0, sx * 0.12], s: [1, 1, 0.76], c2: BND });
    }
    put(b, robe(9.6, 12.6, 9, { a0: 0.04, a1: 0.14, F: 6, n: 26, ny: 2, t0: 0.8, tl: TAU - 1.6, hem: 5.5 }), MO, { p: [0, 15.6, -0.6], s: [1.12, 1, 0.9], c2: MOD });   // mantle
    put(b, robe(6.2, 9.8, 3.2, { a0: 0.02, a1: 0.06, F: 6, n: 20, ny: 1 }), MOL, { p: [0, 17.4, -0.4], s: [1.1, 1, 0.9], c2: MO });
    for (i = 0; i < 9; i++) { a = 1.0 + i * 0.54; crTuft(b, sin(a) * 12.6, 9.6 - (i % 3), cos(a) * 10 - 0.6, 0, PI, 4 + (i % 3) * 2.2, 0.9, MOL, MOD); }   // hanging lichen
    for (sx = -1; sx <= 1; sx += 2) { charm(b, sx * 6.4, 13.6, 6.4, 5, sx > 0 ? 0 : 2); put(b, sph(1, 6, 4), MOL, { p: [sx * 8.6, 16, -1.5], s: [3.6, 1.8, 4], c2: MO, flat: true }); }
    put(b, tor(4.6, 0.3, 3, 10, PI), ROPE, { p: [0, 14.8, 6.2], r: [0.5, 0, PI] });
    for (i = 0; i < 3; i++) put(b, cone(0.7, 2.6, 4), BN, { p: [(i - 1) * 2.6, 10.6 + abs(i - 1) * 1.3, 8.0], r: [PI - 0.3, 0, 0], flat: true });
    // back cloak strips
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      var ct = chain(D, 'ct' + S, 'chest', sx * 4.6, 10.6, -7.6, [20, 19], 'back', { rest: 0.2, amp: 1.3, stream: 0.42 });
      put(ct[0], panel(8.6, 9.6, 20.4, 3, 2, 1.2), sx > 0 ? BK : RB, { c2: sx > 0 ? BKD : RBD });
      put(ct[1], panel(9.6, 6, 19, 5, 2, 1.2, 7), sx > 0 ? BKD : RBD, { c2: VOID });
      put(ct[0], panel(3, 3.6, 14, 1, 1, 0.3, 0), MO, { p: [sx * 1.6, -3, -0.4], c2: MOD });
    }
    // deer-skull mask, hood rags behind, great antlers
    b = B.head;
    put(b, cyl(1.3, 1.6, 5.6, 6), BN, { p: [0, -0.6, -0.6], c2: BND });
    put(b, sph(5.6, 12, 7, HP + 1.0, TAU - 2.0), RB, { p: [0, 6.4, -1.0], s: [1, 1.1, 1.12], c2: RBD });        // ragged cowl
    put(b, sph(4.6, 8, 6), VOID, { p: [0, 6.4, -1.4], s: [1, 1.1, 0.95] });
    put(b, robe(5.6, 7.6, 7, { a0: 0.03, a1: 0.12, F: 5, n: 14, ny: 1, t0: 1.3, tl: TAU - 2.6, hem: 4 }), RB, { p: [0, 4.2, -1.0], c2: RBD });
    put(b, sph(1, 10, 7), BN, { p: [0, 7.2, 1.6], s: [3.9, 3.9, 4.6], c2: BND });                               // cranium
    put(b, horn([[0, 6.6, 3.6], [0, 4.4, 9], [0, 2.2, 13.6], [0, 1.4, 15.6]], 3.3, 1.35, 8, 8), BN, { s: [1, 1, 1], c2: BND });   // long snout
    put(b, box(1.0, 0.6, 4.6), VOID, { p: [0, 3.0, 13.4], r: [0.42, 0, 0] });                                   // nasal cavity
    put(b, horn([[0, 2.2, 2.6], [0, 0.4, 8], [0, -0.9, 12.4]], 1.9, 0.9, 5, 6), BND, { s: [1, 0.6, 1], p: [0, 0.6, 0], c2: BNK });   // jaw
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, sph(1.9, 8, 6), VOID, { p: [sx * 2.65, 7.4, 4.6], s: [0.8, 1.05, 1] });                            // hollow sockets
      put(b, sph(0.55, 5, 4), GH, { p: [sx * 2.7, 7.4, 5.2], g: 2.4 });
      put(b, box(0.5, 0.4, 7), BNK, { p: [sx * 1.9, 3.2, 10.5], r: [0.42, sx * 0.12, 0] });
      for (j = 0; j < 4; j++) put(b, cone(0.4, 1.3, 4), BN, { p: [sx * (2.0 - j * 0.3), 1.5 - j * 0.5, 9 + j * 1.5], r: [PI, 0, 0], flat: true });
      put(b, horn([[sx * 2.4, 10, 0], [sx * 6.6, 15.5, -2.6], [sx * 11.6, 22, -2.6], [sx * 14, 29.5, 0], [sx * 13.5, 35, 2.6]], 1.6, 0.4, 12, 6), BN, { c2: BNK });   // main beam
      put(b, horn([[sx * 3.4, 11.4, -0.4], [sx * 5.2, 13, 4], [sx * 5.4, 16.6, 7.6]], 1.0, 0.25, 6, 5), BN, { c2: BND });                                              // brow tine
      put(b, horn([[sx * 6.2, 15, -2.4], [sx * 7.6, 20, 1], [sx * 7.2, 25, 3.6]], 1.0, 0.25, 6, 5), BN, { c2: BND });
      put(b, horn([[sx * 10.6, 20.6, -2.6], [sx * 13.6, 24.5, -6.4], [sx * 14.4, 30, -8]], 1.0, 0.25, 6, 5), BN, { c2: BND });
      put(b, horn([[sx * 12.6, 24.4, -2], [sx * 17.4, 27, -0.6], [sx * 21, 31.6, 0.6]], 1.0, 0.25, 6, 5), BN, { c2: BND });
      put(b, horn([[sx * 14, 29.5, 0], [sx * 16.6, 33, 3], [sx * 16.6, 37.5, 5]], 0.8, 0.2, 5, 5), BN, { c2: BND });
      put(b, sph(1, 6, 4), MOL, { p: [sx * 9, 19, -2.6], s: [2.2, 1.6, 2], c2: MO, flat: true });               // moss on the beam
      charm(b, sx * 12.2, 22.4, -2.6, 6, sx > 0 ? 1 : 0); charm(b, sx * 18.6, 28.6, 0, 5, 2); charm(b, sx * 7, 22, 2.2, 4, sx > 0 ? 2 : 1);
    }
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      b = B['arm' + S];
      put(b, sph(2.6, 6, 4), BN, { c2: BND });
      put(b, pkLimb(d.ua, [1.9, 2.1, 1.6, 1.5], 7, 4), SKN, { c2: SKND });
      put(b, robe(3.2, 5.4, 11, { a0: 0.04, a1: 0.14, F: 4, n: 12, ny: 1, hem: 5 }), sx > 0 ? BK : RB, { p: [0, 0.6, 0], c2: sx > 0 ? BKD : RBD });   // torn sleeve
      b = B['fore' + S];
      put(b, sph(1.9, 6, 4), BN, { c2: BND });
      put(b, pkLimb(d.fa, [1.6, 1.8, 1.4, 1.2], 7, 4), SKN, { c2: SKND });
      for (j = 0; j < 4; j++) put(b, ring(1.7 - j * 0.1, 0.36, 6, 3), j % 2 ? ROPE : BK, { p: [0, -6 - j * 1.9, 0], r: [0, 0, j % 2 ? 0.3 : -0.3] });
      charm(b, sx * 1.6, -11, 0, 4, i);
      b = B['hand' + S];
      if (sx < 0) pkGrip(b, sx, BN, BND, { s: 0.95, k: BNK });
      else {   // open claw: long bone fingers
        put(b, sph(1.7, 6, 4), BN, { p: [0, -1.6, 0], s: [1.2, 1.2, 0.7], c2: BND });
        for (j = 0; j < 4; j++) { put(b, cone(0.5, 5.6, 4), BN, { p: [(j - 1.5) * 1.15, -5.4, 0.9], r: [PI - 0.3, 0, (j - 1.5) * 0.14], c2: BND, flat: true }); }
        put(b, cone(0.5, 4, 4), BN, { p: [-2.2, -2.6, 1.2], r: [PI - 0.6, 0, -0.9], flat: true });
      }
      b = B['leg' + S];
      put(b, pkLimb(d.ul, [2.6, 2.6, 2.0, 1.8], 6, 3), SKND, {});
      b = B['shin' + S];
      put(b, sph(2.1, 5, 4), BND, {});
      put(b, pkLimb(d.ll, [1.8, 2.0, 1.5, 1.3], 6, 3), SKN, { c2: SKND });
      for (j = 0; j < 3; j++) put(b, ring(1.6, 0.36, 6, 3), BK, { p: [0, -11 - j * 2.2, 0], r: [0, 0, 0.3] });
      crFoot(B['foot' + S], SKN, SKND, BN, -4.5, 1.9, 7.5, 3);
    }
    // bone staff: a long spine topped by a rib-cage lantern holding a pale flame
    b = bone(D, 'weapon', 'handR', 0, -2.7, 0.4); b.rot = [HP, 0, 0];
    put(b, horn([[0.6, -36, 0.2], [-0.6, -18, 0.6], [0.2, 0, 0], [1.0, 16, -0.6], [-0.8, 32, 0.6], [0, 46, 0]], 1.25, 1.0, 16, 6), BN, { c2: BNK });
    for (i = 0; i < 11; i++) put(b, sph(1.7, 6, 3), i % 2 ? BN : BND, { p: [0.2 * sin(i * 1.3), -30 + i * 7.2, 0.2 * cos(i * 1.7)], s: [1, 0.5, 1] });
    put(b, cyl(1.5, 1.5, 7, 6), BK, { p: [0.2, 0, 0], c2: BKD });
    for (i = 0; i < 4; i++) put(b, ring(1.6, 0.26, 6, 3), ROPE, { p: [0.2, -2.4 + i * 1.6, 0], r: [0, 0, 0.2] });
    for (i = 0; i < 6; i++) {
      a = i / 6 * TAU; k = sin(a); j = cos(a);
      put(b, horn([[k * 1.2, 45.5, j * 1.2], [k * 5.4, 49, j * 5.4], [k * 5.8, 56, j * 5.8], [k * 2.4, 62.5, j * 2.4]], 0.7, 0.3, 7, 4), BN, { c2: BND });
    }
    put(b, ring(1.9, 0.6, 8, 3), BND, { p: [0, 46, 0] });
    pm = mat4([0, 65.4, 0.6], [0.15, 0, 0]);
    crSkull(b, pm, 0.75, BN, BND, GH, 1.6);
    for (sx = -1; sx <= 1; sx += 2) put(b, horn([[sx * 1.6, 66.6, 0], [sx * 4.6, 70, -1], [sx * 6.6, 75, 0.6]], 0.6, 0.15, 5, 4), BN, { c2: BND });
    charm(b, 1.6, 44, 1.6, 7, 1); charm(b, -1.8, 44, -0.6, 5, 0); charm(b, 0.2, 43, -1.9, 9, 2);
    b = bone(D, 'flame', 'weapon', 0, 54, 0, 2); b.shadow = false;
    put(b, sph(2.7, 10, 7), GH, { p: [0, -0.9, 0], s: [1, 1.15, 1], g: 1.0 });
    put(b, horn([[0, 0.4, 0], [0.5, 3.0, 0.2], [-0.3, 5.4, -0.2], [0.4, 7.6, 0.1]], 2.3, 0.15, 6, 8), GHD, { g: 0.9 });
    put(b, octa(0.8), 0xf2fff8, { p: [2.6, 2.2, 0.8], s: [0.7, 1.6, 0.7], g: 1.4 }); put(b, octa(0.7), 0xf2fff8, { p: [-2.2, 3.6, -1.4], s: [0.7, 1.6, 0.7], g: 1.4 });
    put(b, octa(0.5), 0xf2fff8, { p: [1.4, -2.6, -1.6], s: [0.7, 1.6, 0.7], g: 1.4 });
    D.drops.push({ bone: 'weapon', hand: 'handR', x: -22, z: -6, yaw: -0.5, y: 1.6 });
    D.sprites.push({ bone: 'flame', p: [0, 0.6, 0], s: 30, col: 0xaef0dc, op: 0.5, fx: 1 });
    D.sprites.push({ bone: 'handL', p: [0, -4, 0.6], s: 12, col: 0xaef0dc, op: 0.28, fx: 1 });
    D.sprites.push({ bone: 'chest', p: [0, 7, 2], s: 140, col: 0x7fd8c0, op: 0.1 });                            // ghostly elite aura
    D.sprites.push({ bone: 'head', p: [0, 7.4, 6.2], s: 12, col: 0xc4f2e4, op: 0.5 });
    D.sock = [0, 54, 0]; D.fxBase = 0xbfeee0;
    return finalize(D);
  }

  /* ═════════════════════════════ GROVEKEEPER ═════════════════════════════
     Seventh player class.  Rig = the Hexwright's caster rig (see ANIM_AS / TEAMED): same bones, chains and sockets, its own geometry,
     posture and ability moves (poseIdle / poseRun 'grovekeeper', mvGrove, gkCastHold). */
  function buildGrovekeeper(team) {
    var TC = teamHex(team);
    var BK = 0x6a4e36, BKD = 0x33241a, BKL = 0x8e6c48, MO = 0x5f8a3a, MOD = 0x2f4a20, MOL = 0x93c552, LF = 0x5fae4a, LFD = 0x2c6a2e, LFL = 0x9ad15a, AU = 0xd9b25f, AUD = 0xb5742c, RU = 0xb4532a,
      HD = 0xa07e54, HDD = 0x5c452c, HDK = 0x3c2c1c, SK = 0xd9a274, SKD = 0xa9714d, AN = 0xe6dabc, AND = 0x9a8862, AM = 0xffb23e, AML = 0xffe7a0, VN = 0x4c8a32, VND = 0x2a5a22, RP = 0xb9a070, RPD = 0x7a6646, MSH = 0xd9552f;
    var D = newDef({ ul: 19.5, ll: 17.5, fh: 4, spine: 8, chest: 15, neck: 2, shW: 8.9, legX: 3.8, ua: 13.2, fa: 12.5 });
    var B = skeleton(D), d = D.dims, i, j, sx, S, b, k, a, h, pm, m, c;
    D.sty = { stride: 0.74, knee: 1.1, lean: 0.24, bounce: 1.1, arm: 0.42, back: 8, run: 1, head: 1.1 };
    var LC = [LF, LFL, MO, LF, AU, LFD];
    // leaf hanging from the origin toward -y, flat in XY (faces ±z)
    function leaf(bn, len, w, col, colD, o) {
      o = o || {};
      var hw = w * 0.5, V = [0, 0, 0, -hw, -len * 0.3, 0, hw, -len * 0.3, 0, -hw * 0.88, -len * 0.6, 0, hw * 0.88, -len * 0.6, 0, 0, -len, 0, 0, -len * 0.3, w * 0.16, 0, -len * 0.62, w * 0.13],
        F = [0, 1, 6, 0, 6, 2, 1, 3, 7, 1, 7, 6, 2, 6, 7, 2, 7, 4, 3, 5, 7, 4, 7, 5], pos = [], q, e;
      if (bn.mat !== 1) F = F.concat([0, 2, 1, 1, 2, 4, 1, 4, 3, 3, 4, 5]);          // cloth bones are double sided already
      for (q = 0; q < F.length; q++) { e = F[q] * 3; pos.push(V[e], V[e + 1], V[e + 2]); }
      var lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); lg.computeVertexNormals();
      put(bn, lg, col, { p: o.p, r: o.r, par: o.par, c2: colD, g: o.g });
    }
    // ring of overlapping leaves round the y axis, tips swung outward by `tilt`
    function leafRing(bn, n, R, zs, y, len, w, tilt, off, cols, o) {
      o = o || {};
      for (var q = 0; q < n; q++) {
        var an = (o.a0 || 0) + (o.arc === undefined ? TAU : o.arc) * (q + (off || 0)) / n, cc = cols[(q + (o.ci || 0)) % cols.length];
        leaf(bn, len * (1 + 0.14 * sin(q * 2.3 + (off || 0) * 5)), w, cc, cc === AU ? AUD : cc === LFL ? LF : cc === MO ? MOD : LFD,
          { r: [-tilt - 0.08 * cos(q * 1.9), 0, 0.1 * sin(q * 3.1)], par: mat4([sin(an) * R, y + (o.dy || 0) * cos(an), cos(an) * R * zs + (o.z || 0)], [0, an, 0]) });
      }
    }
    function mush(bn, par, s) {
      put(bn, cyl(0.45 * s, 0.6 * s, 1.6 * s, 5), AN, { p: [0, 0.8 * s, 0], par: par });
      put(bn, dome(1.35 * s, 7, 3), MSH, { p: [0, 1.4 * s, 0], s: [1, 0.75, 1], par: par, c2: 0x8f2f1c });
      put(bn, octa(0.25 * s), AN, { p: [0.5 * s, 2.05 * s, 0.4 * s], par: par }); put(bn, octa(0.22 * s), AN, { p: [-0.6 * s, 1.95 * s, -0.2 * s], par: par });
    }
    function gourd(bn, par, s, col, colD) {
      put(bn, lathe([0.01, -2.4, 1.5, -1.9, 1.9, -0.7, 1.45, 0.5, 0.85, 1.1, 1.05, 1.9, 0.6, 2.6, 0.01, 2.7], 8), col, { par: par, s: s, c2: colD });
      put(bn, cyl(0.3, 0.38, 0.9, 5), HDK, { p: [0, 3.0 * s, 0], par: par });
    }
    /* hips: hide wrap, braided belt, wooden spiral buckle, pouches, seed gourds, herb bundle + team stone at the back */
    b = B.hips;
    put(b, pkLathe([0.01, -4.8, 5.2, -4.0, 6.9, -2, 7.3, 0.6, 6.9, 3.4, 6.5, 5.2], 14), HDD, { s: [1, 1, 0.82] });
    put(b, lathe([7.3, 2.0, 7.8, 2.3, 7.8, 4.5, 7.3, 4.8], 16), HDK, { s: [1, 1, 0.82] });
    for (i = 0; i < 2; i++) put(b, ring(7.9, 0.5, 14, 3), i ? RP : RPD, { p: [0, 2.8 + i * 1.2, 0], r: [0, 0, i ? 0.03 : -0.03], s: [1, 1, 0.82] });
    pm = mat4([0, 3.4, 6.55], [0, 0, 0]);
    put(b, cyl(2.5, 2.5, 0.9, 10), BK, { r: [HP, 0, 0], par: pm, c2: BKD });
    put(b, tor(1.5, 0.34, 4, 10, PI * 1.5), BKL, { p: [0, 0, 0.5], par: pm }); put(b, tor(0.7, 0.3, 4, 8, PI * 1.4), BKL, { p: [0.2, -0.1, 0.55], r: [0, 0, 2.4], par: pm });
    put(b, sph(0.5, 6, 4), AM, { p: [0.15, 0, 0.75], par: pm, g: 1.2 });
    pm = mat4([6.4, 0.2, 3.0], [0, 0.9, 0]);                                     // pouch (left hip)
    put(b, sph(2.4, 8, 6), HD, { par: pm, s: [1, 1.1, 0.75], c2: HDD }); put(b, sph(2.5, 8, 4, 0, TAU, 0, HP), HDD, { par: pm, s: [1.02, 0.7, 0.8], p: [0, 0.8, 0] });
    put(b, octa(0.42), AN, { p: [0, 0.4, 1.9], par: pm });
    gourd(b, mat4([-7.4, -0.8, 2.2], [0.1, 0, 0.18]), 1.0, AU, AUD); gourd(b, mat4([-7.9, -1.6, -1.4], [-0.1, 0, 0.3]), 0.8, 0x9fae52, 0x5c6a2c);
    for (i = 0; i < 2; i++) put(b, cyl(0.13, 0.13, 2.6, 3), RP, { p: [-7.3 - i * 0.4, 2.4, 2.2 - i * 3.6] });
    pm = mat4([0, 3.4, -6.5], [0, PI, 0]);                                       // back of the belt: team stone in a bark setting, herb bundle, hanging charms
    put(b, cyl(2.5, 2.5, 0.8, 8), BK, { r: [HP, 0, 0], par: pm, c2: BKD });
    put(b, gem(1.7, 0.7, 0.01, 6), TC, { r: [HP, 0, 0], p: [0, 0, 0.4], par: pm, g: 0.7 });
    pm = mat4([4.6, 0.6, -6.2], [0, 0, 1.2]);
    for (i = 0; i < 4; i++) put(b, cyl(0.28, 0.2, 6.4, 4), i % 2 ? MO : LFD, { p: [(i - 1.5) * 0.5, 0, (i % 2) * 0.4], r: [0, 0, (i - 1.5) * 0.06], par: pm });
    put(b, ring(1.1, 0.3, 6, 3), RP, { par: pm }); for (i = 0; i < 3; i++) leaf(b, 2.6, 1.5, LC[i], LFD, { p: [(i - 1) * 0.8, 3.4, 0.3], r: [PI + (i - 1) * 0.3, 0, (i - 1) * 0.4], par: pm });
    for (i = 0; i < 3; i++) { a = -3.2 - i * 1.6; put(b, cyl(0.1, 0.1, 2.2 + i, 3), RP, { p: [a, 1.4 - i * 0.5, -6.6 + i * 0.5] }); put(b, i === 1 ? octa(0.6) : cone(0.5, 1.6, 4), i === 1 ? AM : AN, { p: [a, -0.2 - i, -6.6 + i * 0.5], r: [PI, 0, 0], g: i === 1 ? 0.9 : 0 }); }
    /* hide kilt with a leaf-tasset over-layer */
    var sk = chain(D, 'sk', 'hips', 0, 1.6, 0, [13], 'skirt'), SL = 0.36;
    put(sk[0], robe(7.5, 10.6, 12.6, { a0: 0.02, a1: 0.08, F: 6, n: 30, ny: 2, t0: SL, tl: TAU - SL * 2, ph: 0.8, hem: 2.6 }), HD, { c2: HDD, s: [1, 1, 0.86] });
    put(sk[0], robe(7.0, 9.8, 11.5, { a0: 0.02, a1: 0.04, F: 8, n: 8, ny: 1, t0: -SL - 0.1, tl: SL * 2 + 0.2 }), HDK, { s: [1, 1, 0.86] });
    leafRing(sk[0], 11, 8.3, 0.86, -0.6, 8.2, 4.6, 0.2, 0.5, LC, { a0: SL, arc: TAU - SL * 2 });
    leafRing(sk[0], 10, 9.3, 0.86, -5.4, 7.4, 4.4, 0.24, 0, [LFD, MO, LF, AUD], { a0: SL + 0.2, arc: TAU - SL * 2 - 0.2 });
    /* leaf cloak down the back: three swaying rows that turn from green to autumn gold at the tail, team band knotted across the top */
    var ct = chain(D, 'ct', 'chest', 0, 12.2, -8.3, [14.5, 13.5, 12.5], 'back', { rest: 0.2, amp: 1.25, stream: 0.42 });
    var CW = [13.5, 14.5, 12.5, 6], CC = [[LFD, LF, MO], [LF, MO, AU], [AU, AUD, RU]];
    for (i = 0; i < 3; i++) {
      h = [14.5, 13.5, 12.5][i];
      put(ct[i], panel(CW[i], CW[i + 1], h + 0.9, 4, 2, 1.3, i === 2 ? 3.2 : 0), i === 2 ? 0x4a3a1c : MOD, { c2: i === 2 ? 0x2c2010 : 0x1c2e14 });
      for (j = 0; j < 2; j++) {
        m = j ? 3 : 4;
        for (k = 0; k < m; k++) {
          a = (k - (m - 1) / 2) / m; c = CC[i][(k + j) % 3];
          leaf(ct[i], h * 0.74, CW[i] / m * 1.5, c, c === AU ? AUD : c === AUD || c === RU ? 0x6a2c16 : c === MO ? MOD : 0x1f4c22,
            { p: [a * CW[i] * 0.98, -0.4 - j * h * 0.48, -0.5 - j * 0.25 + 5.2 * a * a], r: [0.05, a * 0.5, a * 0.2 + 0.07 * sin(k * 2 + i)] });
        }
      }
    }
    leaf(ct[2], 9, 4.4, RU, 0x6a2c16, { p: [0, -8, -0.6] });
    put(ct[0], box(11.5, 2.4, 1.0), TC, { p: [0, -0.4, -0.7], g: 0.25 });
    put(ct[0], sph(1.5, 6, 4), TC, { p: [0, -0.5, -1.4], s: [1.1, 1, 0.7], g: 0.25 });
    for (sx = -1; sx <= 1; sx += 2) put(ct[0], panel(2.6, 2.0, 11, 2, 2, 0.3, 1.6), TC, { p: [sx * 1.2, -1.2, -1.3], r: [0.04, 0, sx * 0.16], g: 0.25 });
    /* team loincloth at the front */
    var sa = chain(D, 'sash', 'hips', 0, 2.4, 6.9, [10, 9.5], 'front', { amp: 1.0 });
    put(sa[0], panel(5.0, 5.4, 10.4, 3, 2, -0.4), TC, { g: 0.22 });
    for (k = -1; k <= 1; k += 2) put(sa[0], box(0.4, 9.8, 0.25), HDK, { p: [k * 2.2, -5.1, 0.12] });
    leaf(sa[0], 5.2, 3.4, AU, AUD, { p: [0, -2.2, 0.3] }); put(sa[0], box(0.26, 5.4, 0.3), AUD, { p: [0, -4.6, 0.4] });
    put(sa[1], panel(5.4, 4.2, 9.5, 4, 2, -0.4, 2.8), TC, { g: 0.22 });
    put(sa[1], tor(1.3, 0.26, 4, 9, PI * 1.5), HDK, { p: [0, -4.4, 0.25] });
    /* torso: hide tunic, woven living-wood cuirass (front plates, ribbed back plate with a carved spiral), vine baldric */
    b = B.spine;
    put(b, lathe([6.9, -1.2, 6.4, 1.6, 6.3, 4.6, 6.7, 8.8], 14), HD, { s: [1, 1, 0.82], c2: HDD });
    for (i = 0; i < 3; i++) put(b, arcRing(6.6 + (i === 2 ? 0.25 : 0), 0.55, 10, HP - 1.25, 2.5), i % 2 ? BKL : BK, { p: [0, 0.6 + i * 2.7, 0.2], s: [1, 1, 0.84], c2: BKD });
    put(b, lathe([6.75, 0.2, 6.6, 3.2, 6.9, 7.6], 8, PI - 0.8, 1.6), BK, { s: [1, 1, 0.86], c2: BKD });
    b = B.chest;
    put(b, lathe([6.6, -0.6, 7.1, 3.0, 7.8, 7.0, 7.95, 10.0, 7.3, 12.4, 5.6, 14.2, 3.3, 15.4, 2.6, 17.0], 14), HD, { s: [1, 1, 0.8], c2: HDD });
    put(b, lathe([7.2, 0.6, 7.75, 3.4, 8.4, 7.0, 8.5, 9.8, 7.8, 12.0], 10, -1.15, 2.3), BK, { s: [1, 1, 0.82], c2: BKD });                      // breast plate
    for (i = 0; i < 4; i++) for (sx = -1; sx <= 1; sx += 2)
      put(b, horn([[sx * 0.5, 1.6 + i * 2.7, 6.95 + i * 0.16], [sx * 3.6, 2.3 + i * 2.7, 6.3 + i * 0.2], [sx * 6.3, 3.6 + i * 2.6, 4.3 + i * 0.1]], 0.72, 0.42, 3, 4), i % 2 ? BK : BKL, { c2: BKD });   // woven ribs
    put(b, horn([[0, 0.4, 6.75], [0.3, 5, 7.4], [-0.2, 9.5, 7.3], [0, 12.4, 6.2]], 0.95, 0.6, 7, 6), BKL, { c2: BK });                           // heartwood stem
    pm = mat4([0, 8.6, 7.75], [-0.08, 0, 0]);
    put(b, tor(1.7, 0.4, 4, 10), BKL, { par: pm }); put(b, sph(1.15, 8, 6), AM, { par: pm, s: [1, 1, 0.6], g: 1.2 });                             // amber sap heart
    for (sx = -1; sx <= 1; sx += 2) leaf(b, 3.4, 2.2, LFL, LF, { p: [sx * 1.4, 9.6, 0.3], r: [0, 0, sx * 2.2], par: pm });
    put(b, lathe([7.25, 0.4, 7.85, 3.4, 8.45, 7.0, 8.5, 10.0, 7.7, 12.2], 10, PI - 1.2, 2.4), BK, { s: [1, 1, 0.84], c2: BKD });                  // back plate
    put(b, horn([[0, 0.2, -6.3], [0, 5, -7.5], [0, 10, -7.55], [0, 13, -6.4]], 1.05, 0.7, 6, 6), BKL, { c2: BK });                               // spine root
    for (i = 0; i < 3; i++) for (sx = -1; sx <= 1; sx += 2)
      put(b, horn([[sx * 0.6, 2.2 + i * 3.1, -7.2], [sx * 3.6, 3.2 + i * 3.1, -6.7], [sx * 6.3, 4.8 + i * 2.9, -4.4]], 0.7, 0.36, 3, 4), i % 2 ? BKL : BK, { c2: BKD });
    put(b, sph(1, 7, 4), MOL, { p: [-4.6, 9.6, -6.7], s: [2.6, 1.5, 1.2], c2: MO, flat: true }); put(b, sph(1, 6, 4), MO, { p: [3.9, 3.4, -6.9], s: [2.0, 1.3, 1.0], c2: MOD, flat: true });
    mush(b, mat4([4.9, 8.6, -6.9], [-1.0, 0.3, 0]), 0.95); mush(b, mat4([3.4, 10.0, -7.3], [-0.8, -0.2, 0]), 0.65);
    put(b, tor(9.4, 0.5, 4, 16, PI * 1.02), VN, { p: [0.3, 6.8, 0], r: [HP + 0.1, 0.62, 0.2], s: [1, 0.84, 1], c2: VND });                        // vine baldric (front)
    put(b, tor(9.4, 0.5, 4, 16, PI * 1.02), VN, { p: [0.3, 6.8, 0], r: [HP + 0.1, 0.62 + PI, 0.2], s: [1, 0.84, 1], c2: VND });
    /* mantle of layered leaves over a moss collar */
    put(b, lathe([10.6, 9.4, 11.1, 9.9, 9.2, 12.3, 6.6, 14.2, 4.4, 15.8], 18), MOD, { s: [1.06, 1, 0.9], c2: 0x1c2e14 });
    leafRing(b, 15, 6.3, 0.9, 15.2, 9.6, 5.0, 0.98, 0, [LFD, LF, MO, LFD, LF], { z: -0.2 });
    leafRing(b, 13, 5.0, 0.9, 16.3, 7.4, 4.4, 0.92, 0.5, [LF, LFL, MO, AU, LF, LFL], { z: -0.2 });
    leafRing(b, 9, 4.3, 0.9, 16.9, 4.8, 3.4, 0.72, 0.2, [MOL, LFL, AU], { z: -0.3 });
    put(b, ring(4.5, 0.75, 12, 5), MO, { p: [0, 16.2, -0.3], s: [1, 1, 0.9], c2: MOD });
    pm = mat4([0, 13.0, 8.0], [-0.5, 0, 0]);                                                                                                      // mantle clasp: antler toggle
    put(b, horn([[-2.6, 0, 0], [0, 0.5, 0.3], [2.6, 0, 0]], 0.5, 0.5, 4, 5), AN, { par: pm, c2: AND }); put(b, ring(0.8, 0.26, 6, 3), RP, { par: pm, r: [HP, 0, 0] });
    /* shoulder pieces on their own bones: bark plates with a leaf fan and a sprouting twig */
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1;
      b = bone(D, 'pad' + S, 'chest', sx * d.shW, d.chest - 1.5, 0);
      put(b, sph(5.0, 10, 5, 0, TAU, 0, HP * 1.05), BK, { p: [sx * 1.0, 0.6, 0], s: [1.08, 0.72, 1.12], r: [0, 0, -sx * 0.42], c2: BKD });
      for (k = 0; k < 3; k++) put(b, tor(5.15 - k * 0.1, 0.42, 3, 8, PI), k % 2 ? BK : BKL, { p: [sx * 1.0, 0.6, (k - 1) * 2.7], r: [0, 0, -sx * 0.42], s: [1.08, 0.74, 1] });
      for (k = 0; k < 5; k++) { a = (k - 2) * 0.62; c = [LF, LFL, AU, LF, MO][(k + i) % 5]; leaf(b, 6.6 - abs(k - 2) * 0.6, 3.6, c, c === AU ? AUD : LFD, { par: mat4([sx * 5.4, -0.6, 0], [0, sx * HP + a, 0]), r: [-0.5, 0, 0], p: [0, 0, 0.6] }); }
      put(b, sph(1, 6, 4), MOL, { p: [sx * 0.4, 3.6, -1.6], s: [2.6, 1.2, 2.2], c2: MO, flat: true });
      if (i) { put(b, horn([[-1.6, 3.6, 0.6], [-2.6, 6.4, 1.0], [-2.2, 8.8, 0.2]], 0.5, 0.16, 4, 5), BKL, { c2: BK }); leaf(b, 3.0, 1.9, LFL, LF, { p: [-2.2, 8.8, 0.2], r: [PI + 0.3, 0, 0.5] }); leaf(b, 2.6, 1.7, LFL, LF, { p: [-2.5, 6.6, 1.0], r: [PI - 0.6, 0, -1.0] }); }
      else { mush(b, mat4([1.6, 3.6, 1.4], [0.2, 0, -0.3]), 1.05); mush(b, mat4([3.2, 2.9, -0.6], [-0.1, 0, -0.6]), 0.7); }
    }
    /* head: open face (leaf-paint under the eyes), bark-and-moss hood, branching antlers with a hanging charm */
    b = B.head;
    faceHi(b, { skin: SK, skinD: SKD, eye: 0x6fd65a, eyeG: 0.45, brow: 0x4a321e, lip: 0xb06e58, browA: 0.1 });
    for (sx = -1; sx <= 1; sx += 2) { put(b, box(1.5, 0.34, 0.3), LF, { p: [sx * 2.35, 5.75, 4.55], r: [0.1, sx * 0.5, sx * 0.25], g: 0.25 }); put(b, box(1.1, 0.3, 0.3), LFL, { p: [sx * 2.5, 5.2, 4.3], r: [0.1, sx * 0.55, sx * 0.25], g: 0.25 }); }
    hoodHi(b, { R: 6.5, y: 7.1, z: -0.7, open: 0.9, tilt: 0.14, s: [1.0, 1.12, 1.2], col: BK, col2: BKD, inner: 0x140e09, rim: MO, rimR: 0.62 });
    for (k = -2; k <= 2; k++) put(b, tor(6.62, 0.42, 3, 8, PI * 0.72), k % 2 ? BKL : BK, { p: [0, 7.1, -0.7], r: [0.2, HP + k * 0.44, 0], s: [1.19, 1.13, 1], c2: BKD });   // bark ridges over the crown
    put(b, sph(6.7, 10, 4, 0, TAU, 0, 0.72), MO, { p: [0, 7.6, -1.3], s: [1.02, 1.12, 1.16], r: [-0.3, 0, 0], c2: MOD });                                               // moss cap
    for (i = 0; i < 7; i++) { a = (i - 3) * 0.36; crTuft(b, sin(a) * 4.9, 12.6 - abs(a) * 1.6, 3.9 + cos(a) * 1.2, a, -0.9, 2.2 + (i % 2), 0.7, MOL, MO); }             // tufts along the brow
    put(b, lathe([4.6, -0.3, 6.5, 0.2, 5.4, 2.0], 12), BK, { p: [0, -0.9, -0.9], c2: BKD });
    for (sx = -1; sx <= 1; sx += 2) {
      put(b, sph(1.5, 7, 4), AND, { p: [sx * 4.4, 11.6, 0.2], s: [1, 0.8, 1] });
      put(b, horn([[sx * 4.2, 11.2, 0.3], [sx * 7.2, 13.8, -0.6], [sx * 9.6, 17.8, -1.2], [sx * 9.4, 22.6, 0.2], [sx * 7.8, 26.0, 1.4]], 1.2, 0.22, 7, 5), AN, { c2: AND });    // main beam
      put(b, horn([[sx * 5.4, 12.2, 0.2], [sx * 6.6, 13.6, 3.4], [sx * 6.3, 16.6, 5.4]], 0.8, 0.16, 4, 4), AN, { c2: AND });                                               // brow tine
      put(b, horn([[sx * 8.4, 15.4, -0.9], [sx * 11.8, 17.0, -0.8], [sx * 13.6, 20.8, -0.2]], 0.8, 0.16, 4, 4), AN, { c2: AND });                                         // outer tine
      put(b, horn([[sx * 9.6, 18.2, -1.2], [sx * 10.6, 20.4, -4.0], [sx * 10.0, 23.6, -5.6]], 0.72, 0.14, 4, 4), AN, { c2: AND });                                        // back tine
      put(b, ring(1.35, 0.42, 7, 4), MO, { p: [sx * 5.0, 11.9, 0.1], r: [0, 0, -sx * 0.8] });
      leaf(b, 2.8, 1.8, LFL, LF, { p: [sx * 7.4, 14.0, -0.5], r: [0.4, sx * 0.5, sx * 0.9] }); leaf(b, 2.4, 1.6, AU, AUD, { p: [sx * 9.6, 18.0, -1.0], r: [-0.3, 0, -sx * 0.7] });
    }
    put(b, cyl(0.1, 0.1, 4.2, 3), RP, { p: [12.4, 15.6, -0.6] }); put(b, octa(0.7), AM, { p: [12.4, 13.0, -0.6], s: [0.8, 1.3, 0.8], g: 1.1 }); leaf(b, 2.6, 1.6, AU, AUD, { p: [12.4, 12.4, -0.6], r: [0, 0.6, 0.2] });
    for (i = 0; i < 2; i++) {
      S = i ? 'R' : 'L'; sx = i ? -1 : 1; m = -sx;
      b = B['arm' + S];
      put(b, sph(3.3, 8, 6), HD, { p: [0, -0.3, 0], c2: HDD });
      put(b, pkLimb(7.2, [3.3, 3.4, 3.2, 3.3], 10, 4), HD, { c2: HDD });                                              // short hide sleeve
      for (k = 0; k < 6; k++) { a = k / 6 * TAU; put(b, cone(1.5, 2.4, 4), HDD, { r: [PI, PI / 4, 0], s: [1, 1, 0.3], par: mat4([sin(a) * 3.2, -8.0, cos(a) * 3.2], [0, a, 0]) }); }
      put(b, pkLimb(d.ua - 5, [2.7, 2.75, 2.45, 2.3], 9, 4), SK, { p: [0, -5, 0], c2: SKD });
      put(b, ring(2.75, 0.4, 8, 4), VN, { p: [0, -10.2, 0], r: [0.25, 0, 0.2] });
      b = B['fore' + S];
      put(b, sph(2.4, 7, 5), SK, { c2: SKD });
      put(b, pkLimb(d.fa, [2.3, 2.6, 2.2, 1.85, 1.75], 9, 5), SK, { c2: SKD });
      h = []; for (k = 0; k <= 12; k++) { a = k / 12 * TAU * 2.2 + i * 2; c = 2.7 - 0.85 * k / 12; h.push([sin(a) * c, -0.8 - k * (d.fa - 4.2) / 12, cos(a) * c]); }
      put(b, horn(h, 0.5, 0.34, 16, 4), VN, { c2: VND });                                                             // vine spiralling down the bare forearm
      for (k = 0; k < 4; k++) { c = h[1 + k * 3]; leaf(b, 2.3, 1.5, k % 2 ? LFL : LF, LFD, { p: [c[0] * 1.12, c[1], c[2] * 1.12], r: [-0.9, Math.atan2(c[0], c[2]), 0.3] }); }
      put(b, pkLathe([2.05, -d.fa - 0.2, 2.6, -d.fa + 0.4, 2.75, -d.fa + 2.6, 2.4, -d.fa + 3.4], 9), BK, { c2: BKD });  // living-wood bracer
      for (k = 0; k < 2; k++) put(b, ring(2.8, 0.36, 8, 3), BKL, { p: [0, -d.fa + 0.9 + k * 1.6, 0] });
      b = B['hand' + S];
      hand(b, m, SK, SKD, i === 1, 0);
      put(b, ring(1.9, 0.32, 7, 3), VN, { p: [0, -0.6, 0], s: [0.82, 1, 1.05] });
      b = B['leg' + S];
      put(b, pkLimb(d.ul, [4.0, 4.3, 3.9, 3.4, 3.2], 10, 6), HDD, { c2: HDK });
      put(b, ring(3.8, 0.4, 9, 3), VN, { p: [0, -13.4, 0], r: [0.2, 0, 0.3] });
      b = B['shin' + S];
      put(b, sph(3.5, 9, 6), BK, { p: [0, 0, 0.9], s: [1, 1.1, 1.05], c2: BKD });                                     // knot-wood knee
      put(b, tor(1.5, 0.4, 4, 8), BKL, { p: [0, 0.1, 4.3] });
      put(b, pkLimb(d.ll, [3.1, 3.4, 3.0, 2.6, 2.5], 10, 5), HDD, { c2: HDK });
      put(b, lathe([3.0, -d.ll + 0.6, 3.5, -d.ll + 4.4, 3.85, -d.ll + 9.4, 3.7, -d.ll + 13.2, 3.3, -d.ll + 14.6], 9, -1.25, 2.5), BK, { c2: BKD });   // bark greave
      for (k = 0; k < 3; k++) put(b, horn([[-2.9, -d.ll + 3.2 + k * 3.6, 2.1], [0, -d.ll + 4.4 + k * 3.6, 3.95], [2.9, -d.ll + 3.2 + k * 3.6, 2.1]], 0.5, 0.5, 3, 4), k % 2 ? BK : BKL, {});
      for (k = 0; k < 3; k++) put(b, ring(3.2 - k * 0.12, 0.34, 9, 3), RP, { p: [0, -d.ll + 2.4 + k * 4.6, -0.2], r: [0.2, 0, k % 2 ? 0.25 : -0.25] });
      put(b, sph(1, 6, 4), MOL, { p: [sx * 1.6, -d.ll + 12.6, 3.0], s: [1.8, 1.1, 1.1], c2: MO, flat: true });
      b = B['foot' + S];
      pkBoot(b, HD, HDD, 0x2a1b10, -4.1, 2.3);
      for (k = 0; k < 2; k++) put(b, ring(2.7, 0.34, 8, 3), RP, { p: [0, -1.9 + k * 0.2, 1.6 + k * 2.2], r: [HP, 0, 0], s: [1, 1, 0.9] });
      leaf(b, 3.0, 2.2, LF, LFD, { p: [sx * 2.5, 1.2, 0], r: [0.3, sx * HP, 0] });
    }
    /* gnarled staff: long enough to plant, crooked top, sprouting crown, team wrap, hanging amber lantern */
    b = bone(D, 'weapon', 'handR', 0, -2.7, 0.4); b.rot = [HP, 0, 0];
    put(b, horn([[0.6, -44, 0.3], [-0.9, -30, 0.7], [0.5, -14, -0.4], [0.3, 0, 0], [1.6, 14, -0.9], [-1.4, 27, 0.8], [0.6, 38, -0.4], [0.2, 46, 0], [-1.6, 52.5, 0.3], [-6.2, 56.6, 0], [-10.6, 55.0, -0.2], [-11.8, 51.8, 0]], 1.45, 0.8, 26, 6), BK, { c2: BKD });
    put(b, cyl(1.6, 1.6, 7.6, 7), HD, { p: [0.3, 0, 0], c2: HDD });
    for (i = 0; i < 5; i++) put(b, ring(1.68, 0.24, 6, 3), HDK, { p: [0.3, -2.8 + i * 1.4, 0], r: [0, 0, 0.2] });
    put(b, sph(2.0, 6, 4), BK, { p: [1.6, 14, -0.9], s: [1, 0.8, 1] }); put(b, sph(1.9, 6, 4), BK, { p: [-1.4, 27, 0.8], s: [1, 0.8, 1] }); put(b, sph(1.7, 6, 4), BKD, { p: [-0.9, -30, 0.7], s: [1, 0.8, 1] });
    put(b, cone(1.3, 3.6, 6), BKD, { p: [0.62, -45.4, 0.3], r: [PI, 0, 0] });
    h = []; for (k = 0; k <= 14; k++) { a = k / 14 * TAU * 2.5; h.push([0.6 + sin(a) * 1.75, 16 + k * 1.75, -0.2 + cos(a) * 1.75]); }
    put(b, horn(h, 0.42, 0.3, 20, 4), VN, { c2: VND });                                                               // climbing vine
    for (k = 0; k < 5; k++) { c = h[1 + k * 3]; leaf(b, 2.6, 1.7, k % 2 ? LFL : LF, LFD, { p: [c[0], c[1], c[2]], r: [-1.0, k * 1.9, 0.2] }); }
    put(b, sph(1, 6, 4), MOL, { p: [1.9, 13.6, 0.4], s: [1.6, 1.0, 1.5], c2: MO, flat: true }); mush(b, mat4([-2.4, 27.4, 1.6], [0.5, 0, 0.9]), 0.8);
    put(b, cyl(1.5, 1.6, 3.2, 7), TC, { p: [0.3, 43.2, 0], g: 0.3 });                                                // team wrap + streamers under the crown
    put(b, panel(2.6, 2.0, 10, 2, 2, 0.4, 1.6), TC, { p: [1.6, 42.6, 0.8], r: [0.1, 0.5 + HP, 0.14], g: 0.3 });
    put(b, panel(2.0, 1.5, 7, 2, 2, 0.3, 1.2), TC, { p: [1.3, 42.4, -1.0], r: [-0.1, -0.7 + HP, -0.2], g: 0.3 });
    var TW = [[[0.2, 46, 0], [2.6, 50.5, 1.2], [3.6, 56, 2.2]], [[-0.4, 48.5, 0.2], [0.6, 54, -2.6], [2.2, 59.5, -3.6]], [[-3.4, 55.4, 0.2], [-3.2, 60.5, 1.6], [-1.6, 64.5, 2.2]], [[-6.2, 56.6, 0], [-7.6, 61, -1.4], [-7.2, 65, -2.0]], [[-1.6, 52.5, 0.3], [-4.6, 53.5, 3.0], [-6.2, 56.5, 4.6]]];
    for (i = 0; i < TW.length; i++) {
      put(b, horn(TW[i], 0.6, 0.16, 4, 4), BKL, { c2: BK }); c = TW[i][2]; a = TW[i][1];
      for (k = 0; k < 3; k++) leaf(b, 4.0 - k * 0.5, 2.6, [LFL, LF, AU, LFL, LF][(i + k) % 5], (i + k) % 5 === 2 ? AUD : LFD, { p: [c[0], c[1], c[2]], r: [PI + 0.55 * cos(k * 2.1 + i), k * 2.1 + i, 0.6 * sin(k * 2.1 + i)] });
      leaf(b, 3.0, 2.0, LF, LFD, { p: [a[0], a[1], a[2]], r: [PI - 0.9, i * 1.7, 0.5] });
      put(b, sph(0.5, 5, 4), i % 2 ? AML : 0xf4f0d0, { p: [c[0], c[1] + 0.5, c[2]], g: i % 2 ? 0.9 : 0.3 });       // buds
    }
    b = bone(D, 'lantern', 'weapon', -11.8, 51.6, 0, 2); b.shadow = false;
    for (i = 0; i < 3; i++) put(b, tor(0.62, 0.2, 4, 7), BKD, { p: [0, -0.6 - i * 1.0, 0], r: [0, i % 2 ? HP : 0, 0] });
    put(b, lathe([0.3, -3.1, 2.5, -4.6, 2.9, -5.0, 2.7, -5.3, 0.01, -5.3], 8), BK, { c2: BKD });                     // bark cap
    leaf(b, 2.6, 1.8, LF, LFD, { p: [0.6, -3.4, 0.4], r: [-1.2, 0.4, 0] });
    put(b, lathe([0.01, -11.6, 1.5, -11.2, 2.45, -9.4, 2.6, -7.6, 2.1, -5.9, 1.2, -5.2], 10), AM, { g: 1.25, c2: 0xff8a1e });   // amber globe
    put(b, sph(1.35, 8, 6), AML, { p: [0, -8.3, 0], g: 2.0 });
    for (i = 0; i < 4; i++) put(b, horn([[2.6, -5.2, 0], [3.0, -8, 0], [2.3, -10.6, 0], [0.5, -12.0, 0]], 0.3, 0.24, 6, 4), BKD, { par: mat4([0, 0, 0], [0, i * HP + 0.4, 0]) });
    put(b, cone(0.6, 1.8, 5), BKD, { p: [0, -12.7, 0], r: [PI, 0, 0] });
    /* drifting leaves and pollen motes (two slow counter-turning rings round the body) */
    for (i = 0; i < 2; i++) {
      b = bone(D, 'drift' + i, null, 0, 0, 0, 1); b.shadow = false;
      for (k = 0; k < 4; k++) {
        a = k * 1.57 + i * 0.8 + 0.4 * sin(k * 3 + i); h = 15 + ((k * 7 + i * 3) % 5) * 2.4;
        leaf(b, 2.6, 1.7, [LFL, AU, LF, AUD][(k + i) % 4], LFD, { par: mat4([sin(a) * h, 16 + ((k * 5 + i * 7) % 6) * 11, cos(a) * h], [k * 1.3, a, 0.9 + k]), p: [0, 1.3, 0] });
        a += 0.8; h += 2.5;
        put(b, octa(0.42), AML, { p: [sin(a) * h, 26 + ((k * 3 + i * 5) % 5) * 12, cos(a) * h], g: 1.6 });
      }
    }
    D.drops.push({ bone: 'weapon', hand: 'handR', x: -22, z: -6, yaw: -0.5, y: 1.6 });
    D.sprites.push({ bone: 'lantern', p: [0, -8.3, 0], s: 25, col: 0xffa83a, op: 0.46, fx: 1 });
    D.sprites.push({ bone: 'handL', p: [0, -3.6, 0.6], s: 11, col: 0x8fe06a, op: 0.2, fx: 1 });
    D.sock = [-3.4, 58, 0.6]; D.fxBase = 0x8fe06a;
    return finalize(D);
  }

  var BUILD = { vanguard: buildVanguard, arcanist: buildArcanist, shade: buildShade, lightwarden: buildLightwarden, ranger: buildRanger, blightcaller: buildBlightcaller,
    mob_raider: buildRaider, mob_stalker: buildStalker, mob_poacher: buildPoacher, elite_warlord: buildWarlord, elite_seer: buildSeer, grovekeeper: buildGrovekeeper };
  // creature looks → the player class whose rig and pose code animates them (geometry / def caching stays keyed on the look id)
  var ANIM_AS = { mob_raider: 'vanguard', mob_stalker: 'shade', mob_poacher: 'ranger', elite_warlord: 'vanguard', elite_seer: 'blightcaller', grovekeeper: 'blightcaller' };
  var TEAMED = { grovekeeper: 1 };          // looks that are real player classes: they keep per-team colour variants
  var POSE_AS = { grovekeeper: 'grovekeeper' };   // looks with their own idle / run carriage inside poseIdle / poseRun
  var LOOKS = ['mob_raider', 'mob_stalker', 'mob_poacher', 'elite_warlord', 'elite_seer'];
  var DEFS = {};
  function getDef(cls, team) {
    if (!BUILD[cls]) cls = 'vanguard';
    if (ANIM_AS[cls] && !TEAMED[cls]) team = 0;   // creatures carry no team colours: one def per look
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
      case 'grovekeeper':   // upright and unhurried: weight on the planted staff, free hand loose, head turning slowly to listen
        A[HIPS + 1] = 0.1; A[LEGR] -= 0.05; A[LEGL] += 0.04; A[CHEST] += -0.03; A[HEAD + 2] = 0.04 * sw;
        A[ARMR] = -0.3; A[ARMR + 2] = -0.2; A[FORER] = -0.98 + 0.02 * br; A[WPN] = -0.3 - 0.02 * br + 0.015 * sw; A[WPN + 2] = 0.06 + 0.02 * sw2;
        A[ARML] = -0.12 + 0.04 * sw; A[ARML + 2] = 0.2; A[FOREL] = -0.55 + 0.05 * br; A[HANDL] = -0.25 + 0.12 * sin(t * 1.3 + sd); A[HANDL + 2] = 0.15;
        A[EX2] = 0.25; A[EX + 1] = 0.06 + 0.05 * sin(t * 1.9 + sd);
        break;
      case 'ranger':
        A[HIPS + 1] = -0.22; A[HEAD + 1] += 0.2; A[LEGL] -= 0.1; A[LEGR] += 0.08; A[LEGR + 1] = -0.3; A[HIPS + 2] += 0.04;
        A[ARML] = -0.18; A[ARML + 2] = 0.2; A[FOREL] = -0.62 + 0.03 * br; A[HANDL + 1] = 0.35;
        A[ARMR] = 0.06; A[ARMR + 2] = -0.18; A[FORER] = -0.4;
        break;
    }
    var r = 1 - ud.ready, q, i;
    if (r > 0.001) {            // no target: stand taller, guard lowered, weight settled, looking about
      q = 1 - 0.55 * r;
      for (i = LEGL; i < WPN; i++) A[i] *= q;
      A[ROOTP + 1] = br * 0.3 + (A[ROOTP + 1] - br * 0.3) * q * q; A[ROOTP] += 0.5 * r * sw;
      q = 1 - 0.5 * r; A[SPINE] *= q; A[CHEST] *= q; A[HEAD] *= q; A[HIPS + 1] *= q; A[CHEST + 1] *= q;
      A[HEAD + 1] += 0.2 * r * sw2; A[HEAD] += 0.03 * r * sin(t * 0.37 + sd);
      switch (cls) {
        case 'vanguard': A[ARMR] = lerp(A[ARMR], -0.2, r); A[FORER] = lerp(A[FORER], -0.8, r); A[WPN] += 0.5 * r; break;
        case 'shade':
          A[ARMR] = lerp(A[ARMR], -0.12, r); A[ARMR + 2] = lerp(A[ARMR + 2], -0.22, r); A[FORER] = lerp(A[FORER], -0.55, r);
          A[ARML] = lerp(A[ARML], 0.05, r); A[ARML + 2] = lerp(A[ARML + 2], 0.22, r); A[FOREL] = lerp(A[FOREL], -0.55, r); A[HANDL + 1] *= 1 - r; break;
        case 'ranger': A[FOREL] = lerp(A[FOREL], -0.3, r); A[ARMR] = lerp(A[ARMR], 0, r); break;
        case 'lightwarden': A[ARMR] = lerp(A[ARMR], -0.22, r); A[FOREL] = lerp(A[FOREL], -0.95, r); break;
        default: A[ARML] = lerp(A[ARML], 0.02, r * 0.85); A[FOREL] = lerp(A[FOREL], -0.35, r * 0.85); A[HANDL] *= 1 - 0.6 * r;   // casters: off-hand drops to the side
      }
    }
  }

  /* ───────────────────────────── run (ph = stride phase, mf/ms = forward/side fraction in the hips frame) ───────────────────────────── */
  function poseRun(cls, A, ph, mf, ms, amp, tw) {
    A.fill(0);
    var s = sin(ph), c = cos(ph), c2 = cos(2 * ph - 0.5), dir = mf < -0.25 ? -1 : 1, bk = max(0, -mf), St = cs.stride * amp * (mf < 0 ? 0.72 : 1), K = cs.knee * amp;
    var swL = max(0, c * dir), swR = max(0, -c * dir);                                                   // swing (foot in the air)
    var ldL = 2 * max(0, s * dir) * max(0, -c * dir), ldR = 2 * max(0, -s * dir) * max(0, c * dir);       // knee gives just after each contact
    var sm = s * mf, ftL, ftR;
    A[LEGL] = -St * sm - 0.1; A[LEGR] = St * sm - 0.1;
    A[SHINL] = K * (0.14 + 0.86 * swL * (1.4 - 0.4 * swL)) + 0.2 * ldL * amp; A[SHINR] = K * (0.14 + 0.86 * swR * (1.4 - 0.4 * swR)) + 0.2 * ldR * amp;
    // feet in world terms: heel strike at contact, flat through stance, heel peels up at push-off, toes trail through the swing
    ftL = -0.24 * max(0, sm) + 0.5 * max(0, -sm); ftR = -0.24 * max(0, -sm) + 0.5 * max(0, sm);
    A[FOOTL] = clamp(ftL - (A[LEGL] + A[SHINL]), -0.8, 0.9); A[FOOTR] = clamp(ftR - (A[LEGR] + A[SHINR]), -0.8, 0.9);
    A[LEGL + 2] = 0.55 * St * ms * s + 0.04; A[LEGR + 2] = -0.55 * St * ms * s - 0.04;
    A[ROOTP + 1] = cs.bounce * amp * (c2 * 0.5 - 0.5); A[ROOTP] = -0.8 * amp * c * dir * (1 - abs(ms));  // weight rides over the stance foot
    A[ROOT] = cs.lean * (mf > 0 ? mf : mf * 0.35) * amp; A[ROOT + 2] = -0.12 * ms;
    A[HIPS + 1] = -0.13 * sm + tw; A[HIPS + 2] = -0.05 * c * dir; A[SPINE + 2] = 0.045 * c * dir;        // pelvis drops on the swing side, spine levels the shoulders
    A[SPINE + 1] = 0.08 * sm - tw * 0.5; A[CHEST + 1] = 0.17 * sm - tw * 0.5; A[HEAD + 1] = -0.12 * sm;   // shoulders counter-rotate against the hips
    A[HEAD] = -cs.lean * 0.6 * max(0, mf) + 0.02 * c2; A[SPINE] = -0.07 * bk;
    var aa = cs.arm * amp, sl = sin(ph - 0.5) * mf;                                                       // forearms lag the upper arms
    A[ARML] = aa * sm; A[ARML + 2] = 0.16 + 0.1 * abs(ms) + 0.12 * bk; A[FOREL] = -0.95 - 0.3 * sl;
    A[ARMR] = -aa * sm; A[ARMR + 2] = -0.16 - 0.1 * abs(ms) - 0.12 * bk; A[FORER] = -0.95 + 0.3 * sl;
    crouch(A, 0.1 + 0.05 * bk);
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
      case 'grovekeeper':    // staff carried upright and pumped with the stride, free arm swinging wide
        A[ARMR] = -0.62 - 0.08 * sm; A[ARMR + 2] = -0.24; A[FORER] = -1.12 + 0.07 * c2; A[WPN] = 0.16 + 0.05 * s; A[WPN + 2] = 0.08;
        A[ARML] = 1.25 * aa * sm - 0.05; A[ARML + 2] = 0.24; A[FOREL] = -0.85 - 0.3 * sl; A[EX2] = 0.5;
        break;
    }
  }

  /* ───────────────────────────── actions ───────────────────────────── */
  // Overlapping action: channel groups reach each key slightly apart (hips/legs lead → spine → chest/head → arms → hands/weapon drag behind).
  var LAGG = new Uint8Array(NCH), WA = new Float32Array(5), WB = new Float32Array(5), LAGS = [-0.022, -0.006, 0.01, 0.026, 0.044], MVYAW = 0;
  (function () {
    var i;
    for (i = SPINE; i < CHEST; i++) LAGG[i] = 1;
    for (i = CHEST; i < ARML; i++) LAGG[i] = 2;
    for (i = ARML; i < LEGL; i++) LAGG[i] = 3;
    for (i = 0; i < 3; i++) { LAGG[HANDL + i] = 4; LAGG[HANDR + i] = 4; LAGG[WPN + i] = 4; LAGG[OFF + i] = 4; }
  })();
  function applyG(A) { var i, g; for (i = 0; i < NCH; i++) { g = LAGG[i]; A[i] += WA[g] * (KA[i] - A[i]) + WB[g] * (KB[i] - A[i]); } }
  // anticipation (→KA by tA, eased out) → strike (→KB by tB, accelerating into the hit) → follow-through overshoot → hold to tH → eased settle by tE
  function strike(A, s, tA, tB, tH, tE, ov) {
    var g, x, k;
    for (g = 0; g < 5; g++) {
      x = s - LAGS[g]; WA[g] = 0; WB[g] = 0;
      if (x <= 0 || x >= tE) continue;
      if (x < tA) WA[g] = eOut(x / tA);
      else if (x < tB) { k = (x - tA) / (tB - tA); k = k * k * (1.6 - 0.6 * k); WA[g] = 1 - k; WB[g] = k; }
      else if (x < tH) { k = (x - tB) / (tH - tB); WB[g] = 1 + ov * sin(PI * sqrt(k)); }
      else WB[g] = 1 - smooth((x - tH) / (tE - tH));
    }
    applyG(A);
  }
  // single-pose gesture (pose in KA): ease in by tI, hold to tH, settle by tE
  function gest(A, s, tI, tH, tE) {
    var g, x;
    for (g = 0; g < 5; g++) {
      x = s - LAGS[g]; WB[g] = 0;
      WA[g] = (x <= 0 || x >= tE) ? 0 : x < tI ? eOut(x / tI) : x < tH ? 1 : 1 - smooth((x - tH) / (tE - tH));
    }
    applyG(A);
  }
  // carry the body over planted feet: the root travels (dx, dz) and both legs counter-rotate so the soles stay where they were
  function shift(K, dz, dx, w) {
    var L = cd.ul + cd.ll, a = dz * w / L, b = dx * w / L;
    K[ROOTP + 2] += dz * w; K[ROOTP] += dx * w;
    K[LEGL] += a; K[LEGR] += a; K[FOOTL] -= a; K[FOOTR] -= a;
    K[LEGL + 2] -= b; K[LEGR + 2] -= b; K[FOOTL + 2] += b; K[FOOTR + 2] += b;
  }
  function aR(K, p, z, f, h) { K[ARMR] = p; K[ARMR + 1] = 0; K[ARMR + 2] = z; K[FORER] = f; K[HANDR] = h; K[WPN] = 0; K[WPN + 1] = 0; K[WPN + 2] = 0; }
  function aL(K, p, z, f, h) { K[ARML] = p; K[ARML + 1] = 0; K[ARML + 2] = z; K[FOREL] = f; K[HANDL] = h; K[HANDL + 1] = 0; K[HANDL + 2] = 0; }
  function torso(K, sp, yaw, hd) { K[SPINE] = sp; K[SPINE + 1] = yaw * 0.35; K[CHEST + 1] = yaw * 0.65; K[HEAD + 1] = -yaw * 0.85; K[HEAD] = hd; }

  function rangerAim(A, legW, draw) {
    var yaw = -1.2;
    A[ROOT + 1] += yaw * legW; A[SPINE + 1] = yaw * (1 - legW) * 0.5; A[CHEST + 1] = yaw * (1 - legW) * 0.5; A[HEAD + 1] = -yaw * 0.9; A[HEAD] = 0; A[HEAD + 2] = 0.06;
    A[SPINE] = 0; A[CHEST] = 0; A[ROOT] *= 0.3; A[HIPS + 1] = 0;
    A[ARML] = 0; A[ARML + 1] = -(HP + yaw); A[ARML + 2] = HP - 0.04; A[FOREL] = -0.05; A[HANDL] = 0; A[HANDL + 1] = HP; A[HANDL + 2] = 0; A[OFF] = 0; A[OFF + 1] = 0; A[OFF + 2] = 0;
    A[ARMR] = -1.45; A[ARMR + 1] = 0; A[ARMR + 2] = -1.05; A[FORER] = -2.2; A[HANDR] = 0;
    A[LEGL + 2] += 0.16 * legW; A[LEGR + 2] -= 0.16 * legW; A[LEGL] *= 1 - legW * 0.7; A[LEGR] *= 1 - legW * 0.7;
    A[EX] = draw; A[EX + 2] = 1;
  }
  // string hand after the release: x = seconds since the arrow left, kick = how far the hand flies back
  function rangerLoose(K, x, kick) {
    var rel = seg(x, 0, 0.06);
    K[EX + 2] = 0; K[ARMR] = -1.45; K[ARMR + 2] = lerp(-1.05, -1.3 - kick, rel); K[FORER] = lerp(-2.2, -1.5 + kick, rel);
    K[EX] = -0.07 * sin(x * 60) * Math.exp(-x * 12);
  }
  function casterThrust(cls, K, legW) {     // staff / mace thrust toward the target
    K[ARMR] = -1.5; K[ARMR + 2] = -0.1; K[FORER] = -0.22; K[HANDR] = cls === 'arcanist' ? 0.95 : 0.75; K[WPN] = 0; K[WPN + 2] = 0;
    K[CHEST + 1] = 0.36; K[SPINE + 1] = 0.12; K[SPINE] = 0.14; K[HEAD + 1] = -0.4; K[ROOTP + 2] += 3 * legW;
    if (cls === 'arcanist') { K[ARML] = 0.5; K[ARML + 2] = 0.5; K[FOREL] = -0.5; }
    K[EX + 1] = 1; K[EX2] = 0.8;
  }

  /* Every move function poses A for `s` seconds into the move and returns the move's full length (anticipation → settle).
     kind = 'attack' | 'casti'; ab = u.animAb (unknown ids fall back to the class's generic motion). */
  function mvVanguard(A, kind, ab, s, legW, ud) {
    KA.set(A); KB.set(A); KA[EX + 2] = 1; KB[EX + 2] = 1;
    switch (ab) {
      case 'rending_blow':      // overhead chop: blade straight up and over, dropped through the target
        aR(KA, -2.95, -0.12, -1.15, -0.55); torso(KA, -0.3, -0.12, -0.2); KA[ROOT] -= 0.07; KA[ROOTP + 1] += 2.2; shift(KA, -3, 0, legW);
        aR(KB, -0.85, 0.12, -0.12, 1.3); torso(KB, 0.5, 0.1, -0.42); KB[CHEST] += 0.16; KB[ROOT] += 0.12; crouch(KB, 0.32, legW); shift(KB, 7, 0, legW); KB[LEGL] -= 0.22 * legW; KB[LEGR] += 0.2 * legW;
        strike(A, s, 0.12, 0.22, 0.38, 0.66, 0.14); return 0.7;
      case 'crippling_sweep':   // coil, then a full 360° pirouette with the blade held flat and wide
        aR(KA, -1.3, -1.2, -1.1, 0.3); torso(KA, 0.12, -0.75, 0.05); crouch(KA, 0.2, legW);
        aR(KB, -1.5, -0.8, -0.12, 1.0); torso(KB, 0.16, 0.25, -0.1); crouch(KB, 0.3, legW); KB[LEGL + 2] += 0.1 * legW; KB[LEGR + 2] -= 0.1 * legW;
        strike(A, s, 0.09, 0.17, 0.48, 0.72, 0.06);
        MVYAW = TAU * smooth((s - 0.1) / 0.38); return 0.74;
      case 'executioners_arc':  // huge coil over the back shoulder, weight on the rear foot → diagonal cleave driven through to the far hip
        aR(KA, -2.55, -0.75, -1.5, -0.35); torso(KA, -0.22, -0.95, 0.05); KA[ROOT] -= 0.14; KA[ROOTP + 1] += 1.5; crouch(KA, 0.1, legW); shift(KA, -6, 2, legW);
        aR(KB, -0.5, 0.7, -0.08, 1.35); torso(KB, 0.5, 0.9, -0.45); KB[ROOT] += 0.2; crouch(KB, 0.4, legW); shift(KB, 10, -2, legW); KB[LEGL] -= 0.3 * legW; KB[LEGR] += 0.3 * legW;
        strike(A, s, 0.17, 0.29, 0.52, 0.86, 0.18); return 0.9;
      case 'skullcrack':        // hilt drawn to the hip, pommel punched forward
        aR(KA, 0.1, -0.3, -1.9, -0.3); torso(KA, 0.05, -0.4, 0);
        aR(KB, -1.35, 0.1, -1.0, -1.0); torso(KB, 0.2, 0.55, -0.2); crouch(KB, 0.14, legW); shift(KB, 6, 0, legW);
        strike(A, s, 0.07, 0.14, 0.26, 0.5, 0.2); return 0.54;
      case 'bull_rush':         // shoulder down, blade trailing (held while the charge lasts — see update())
        KA[EX + 2] = 0; aR(KA, 0.55, -0.35, -0.5, 0.5); aL(KA, -0.7, -0.5, -2.0, 0); torso(KA, 0.3, -0.6, -0.35); KA[ROOT] += 0.3; KA[HEAD + 1] = 0.45;
        gest(A, s, 0.12, 0.3, 0.6); return 0.62;
      case 'iron_resolve':      // brace: blade upright before the face, knees sunk, stance widened
        aR(KA, -1.25, 0.25, -1.45, -0.1); torso(KA, 0.16, 0.1, 0.12); crouch(KA, 0.3, legW); KA[LEGL + 2] += 0.1 * legW; KA[LEGR + 2] -= 0.1 * legW;
        gest(A, s, 0.12, 0.5, 0.8); return 0.82;
    }
    if (kind === 'casti') {     // war cry: blade thrust skyward
      KA[ARMR] = -2.75; KA[ARMR + 2] = -0.3; KA[FORER] = -0.25; KA[HANDR] = 0.55; KA[WPN] = 0; KA[WPN + 2] = 0;
      KA[SPINE] = -0.18; KA[HEAD] = -0.3; KA[ROOT] -= 0.06; KA[ARML] = -0.3; KA[ARML + 2] = 0.7; KA[FOREL] = -1.2; KA[EX + 2] = 0; crouch(KA, 0.12, legW);
      gest(A, s, 0.12, 0.2, 0.5); return 0.52;
    }
    // auto / unknown: diagonal chop
    KA[ROOT] -= 0.1; KA[SPINE] = -0.16; KA[SPINE + 1] = -0.25; KA[CHEST + 1] = -0.5; KA[HEAD + 1] = 0.55; KA[HEAD] = 0.05;
    KA[ARMR] = -2.5; KA[ARMR + 2] = -0.4; KA[FORER] = -1.25; KA[HANDR] = -0.15; KA[WPN] = 0; KA[WPN + 2] = 0;
    shift(KA, -3, 0, legW); KA[ROOTP + 1] += 1.2;
    KB[ROOT] += 0.16; KB[SPINE] = 0.34; KB[SPINE + 1] = 0.25; KB[CHEST + 1] = 0.5; KB[HEAD + 1] = -0.5; KB[HEAD] = -0.4;
    KB[ARMR] = -0.7; KB[ARMR + 2] = 0.35; KB[FORER] = -0.2; KB[HANDR] = 1.15; KB[WPN] = 0.1; KB[WPN + 2] = 0;
    crouch(KB, 0.26, legW); shift(KB, 5, 0, legW); KB[LEGL] -= 0.3 * legW; KB[LEGR] += 0.26 * legW;
    strike(A, s, 0.11, 0.2, 0.34, 0.6, 0.1); return 0.64;
  }

  function mvShade(A, kind, ab, s, legW, ud) {
    var p, rec, w, r, l, lw, cy, b0, b1, b2, b3, b4, b5;
    KA.set(A); KB.set(A);
    switch (ab) {
      case 'viper_strike':      // blades crossed → ripped outward in an X, then scissored back in low
        aR(KA, -1.45, 0.85, -1.25, 0.2); aL(KA, -1.45, -0.85, -1.25, 0); torso(KA, 0.36, 0, -0.3); crouch(KA, 0.15, legW);
        aR(KB, -0.95, -1.15, -0.12, 0.5); aL(KB, -0.95, 1.15, -0.12, 0); torso(KB, 0.08, 0, -0.2); shift(KB, 10, 0, legW); KB[LEGL] -= 0.25 * legW; KB[LEGR] += 0.25 * legW;
        strike(A, s, 0.08, 0.17, 0.27, 0.5, 0.12);
        if (s > 0.22) {
          KA.set(A); aR(KA, -0.8, 0.75, -0.7, 0.6); aL(KA, -0.8, -0.75, -0.7, 0); torso(KA, 0.5, 0, -0.35); crouch(KA, 0.22, legW); shift(KA, 6, 0, legW);
          gest(A, s - 0.25, 0.11, 0.2, 0.44);
        }
        return 0.72;
      case 'nerve_strike':      // coiled at the hip → full-extension lunge stab, off arm thrown back for balance
        aR(KA, 0.3, -0.25, -1.8, 0.4); aL(KA, -1.1, -0.3, -0.9, 0); torso(KA, 0.3, -0.6, -0.3); crouch(KA, 0.18, legW); shift(KA, -3, 0, legW);
        aR(KB, -1.5, 0.12, -0.05, 0.95); aL(KB, 0.9, 0.5, -0.4, 0); torso(KB, 0.42, 0.75, -0.4); crouch(KB, 0.12, legW); shift(KB, 13, 0, legW);
        KB[LEGL] -= 0.42 * legW; KB[LEGR] += 0.4 * legW; KB[SHINL] += 0.3 * legW;
        strike(A, s, 0.1, 0.18, 0.36, 0.62, 0.1); return 0.66;
      case 'throat_jab':        // short off-hand hilt/elbow jab driven up under the chin
        aL(KA, 0.2, 0.3, -2.0, 0); torso(KA, 0.3, 0.35, -0.35);
        aL(KB, -1.75, -0.35, -1.55, 0); torso(KB, 0.22, -0.6, -0.35); shift(KB, 7, 0, legW);
        strike(A, s, 0.06, 0.13, 0.24, 0.46, 0.2); return 0.5;
      case 'shadowstep': case 'veil':   // drop low, cloak arm swept across the face
        aL(KA, -1.55, -0.95, -1.7, 0); aR(KA, 0.45, -0.5, -0.6, 0.3); torso(KA, 0.55, -0.3, -0.1); crouch(KA, 0.5, legW);
        gest(A, s, 0.12, 0.3, 0.6); return 0.62;
      case 'phantom_guard':     // crossed-daggers guard, held
        aR(KA, -1.4, 0.6, -1.4, 0.3); aL(KA, -1.4, -0.6, -1.4, 0); torso(KA, 0.12, 0, -0.1); crouch(KA, 0.1, legW);
        gest(A, s, 0.1, 0.45, 0.76); return 0.78;
    }
    if (kind === 'casti') {     // quick cross-blade flourish
      KA[ARMR] = -1.35; KA[ARMR + 2] = 0.55; KA[FORER] = -1.35; KA[HANDR] = 0.3; KA[ARML] = -1.35; KA[ARML + 1] = 0; KA[ARML + 2] = -0.55; KA[FOREL] = -1.35;
      KA[SPINE] += 0.12; KA[HEAD] += 0.25; crouch(KA, 0.2, legW);
      gest(A, s, 0.1, 0.18, 0.46); return 0.48;
    }
    // auto / unknown: right slash, left slash
    p = sat(s / 0.52);
    rec = 1 - seg(p, 0.74, 1); w = seg(p, 0, 0.1) * rec; r = seg(p, 0.08, 0.34); l = seg(p, 0.38, 0.66); lw = seg(p, 0.12, 0.4) * rec;
    b0 = A[ARML]; b1 = A[ARML + 1]; b2 = A[ARML + 2]; b3 = A[FOREL]; b4 = A[HANDL]; b5 = A[HANDL + 1];
    KA[ARMR] = lerp(-1.25, -1.35, r); KA[ARMR + 2] = lerp(-1.1, 0.7, r); KA[FORER] = lerp(-1.0, -0.3, r); KA[HANDR] = 0.2 + 0.4 * r; KA[WPN + 2] = 0;
    cy = lerp(lerp(-0.5, 0.6, r), -0.6, l);
    KA[CHEST + 1] = cy; KA[SPINE + 1] = cy * 0.4; KA[HEAD + 1] = -cy * 0.8; KA[SPINE] += 0.1; KA[HIPS + 1] = 0;
    crouch(KA, 0.14, legW); shift(KA, 9, 0, legW); KA[LEGL] -= 0.22 * legW; KA[LEGR] += 0.22 * legW;
    mix(A, KA, w);
    A[ARML] = lerp(b0, -1.3, lw); A[ARML + 1] = b1 * (1 - lw); A[ARML + 2] = lerp(b2, lerp(1.0, -0.75, l), lw); A[FOREL] = lerp(b3, lerp(-1.3, -0.45, l), lw);
    A[HANDL] = lerp(b4, 0, lw); A[HANDL + 1] = lerp(b5, 0, lw);
    return 0.54;
  }

  function mvRanger(A, kind, ab, s, legW, ud) {
    var up, n, x, dr;
    KA.set(A); KB.set(A);
    switch (ab) {
      case 'quick_volley':      // three snap draws inside 0.45 s
        up = seg(s, 0, 0.07) * (1 - seg(s, 0.52, 0.76));
        n = min(2, Math.floor(s / 0.15)); x = s - n * 0.15;
        rangerAim(KA, legW, x < 0.1 ? eOut(x / 0.1) * 0.78 : 0);
        if (x >= 0.1) rangerLoose(KA, x - 0.1, 0.05); else if (n > 0) KA[EX + 2] = seg(x, 0, 0.04);
        KA[CHEST + 1] += 0.05 * sin(s * 42) * (s < 0.5 ? 1 : 0);
        mix(A, KA, up); ud.arrowOn = x > 0.02 && x < 0.1; return 0.78;
      case 'hobbling_shot':     // sink onto the back knee and aim low at the legs
        up = seg(s, 0, 0.08) * (1 - seg(s, 0.36, 0.64));
        rangerAim(KA, legW, s < 0.17 ? eOut((s - 0.03) / 0.13) : 0);
        KA[ARML + 2] -= 0.34; KA[SPINE + 2] = 0.2; KA[HEAD + 2] = -0.1; KA[HEAD] = 0.16; crouch(KA, 0.36, legW);
        if (s >= 0.17) rangerLoose(KA, s - 0.17, 0.1);
        mix(A, KA, up); ud.arrowOn = s > 0.03 && s < 0.17; return 0.66;
      case 'piercing_shot':     // (after the long draw of the cast) heavy release: string hand flies back, bow kicks, torso unwinds
        up = 1 - seg(s, 0.34, 0.72);
        rangerAim(KA, legW, 0); rangerLoose(KA, s, 0.32);
        x = eOut(s / 0.1) * (1 - seg(s, 0.14, 0.4));
        KA[ROOT] -= 0.1 * x; KA[CHEST + 1] -= 0.16 * x; KA[ARML] -= 0.14 * x; KA[OFF] = 0.3 * x; shift(KA, -3 * x, 0, legW);
        mix(A, KA, up); return 0.74;
      case 'amber_trap':        // underhand toss
        aR(KA, 0.75, -0.2, -0.35, 0); torso(KA, 0.3, -0.35, -0.25); crouch(KA, 0.26, legW);
        aR(KB, -1.75, -0.1, -0.15, 0.3); torso(KB, -0.05, 0.4, -0.1); shift(KB, 4, 0, legW);
        strike(A, s, 0.1, 0.2, 0.32, 0.56, 0.15); return 0.6;
      case 'vault':             // push-off (the airborne tuck + backflip take over in update())
        aR(KA, -0.4, -0.5, -0.9, 0); torso(KA, 0.25, 0, -0.2); crouch(KA, 0.4, legW);
        gest(A, s, 0.07, 0.1, 0.28); return 0.3;
      case 'wild_aspect':       // gather in, then roar: chest out, arms thrown wide and low
        aR(KA, -0.9, 0.4, -1.7, 0); aL(KA, -0.9, -0.4, -1.7, 0); torso(KA, 0.36, 0, 0.3); crouch(KA, 0.26, legW);
        aR(KB, 0.25, -1.05, -0.55, 0); aL(KB, 0.25, 1.05, -0.55, 0); torso(KB, -0.3, 0, -0.45); crouch(KB, 0.2, legW); KB[LEGL + 2] += 0.12 * legW; KB[LEGR + 2] -= 0.12 * legW;
        strike(A, s, 0.12, 0.24, 0.56, 0.86, 0.1); return 0.9;
    }
    // auto / unknown: snap draw and loose
    up = seg(s, 0, 0.07) * (1 - seg(s, 0.34, 0.6));
    rangerAim(KA, legW, s < 0.16 ? eOut((s - 0.03) / 0.12) : 0);
    if (s >= 0.16) rangerLoose(KA, s - 0.16, 0.08);
    mix(A, KA, up); ud.arrowOn = s > 0.03 && s < 0.16; return 0.62;
  }

  function emberWind(K, legW) {   // staff drawn back in both hands — the end of the Ember Lance cast and the start of its thrust
    aR(K, -0.6, -0.3, -1.9, 0.5); aL(K, -0.9, -0.4, -1.5, -0.3); torso(K, -0.08, -0.5, 0); shift(K, -4, 0, legW); K[EX + 1] = 1; K[EX2] = 1;
  }
  function prismShape(K, t, k) {  // both hands turning an invisible prism at chest height
    var o = 0.12 * sin(t * 6.5), o2 = 0.12 * cos(t * 6.5);
    aR(K, -1.2 + o2, 0.34 - 0.1 * k + o, -1.0, 0.75); aL(K, -1.2 - o2, -0.34 + 0.1 * k + o, -1.0, -0.5 + o);
    torso(K, 0.1, 0, 0.12); K[EX + 1] = 0.35 + 0.65 * k; K[EX2] = 0.9;
  }
  function mvArcanist(A, kind, ab, s, legW, ud) {
    KA.set(A); KB.set(A);
    switch (ab) {
      case 'ember_lance':       // two-handed staff thrust out of the gathered wind-up
        emberWind(KA, legW);
        casterThrust('arcanist', KB, 0); aL(KB, -1.4, -0.5, -0.45, -0.4); KB[SPINE] = 0.24; crouch(KB, 0.16, legW); shift(KB, 7, 0, legW); KB[LEGL] -= 0.2 * legW; KB[LEGR] += 0.2 * legW;
        strike(A, s, 0.03, 0.11, 0.32, 0.62, 0.12); return 0.66;
      case 'frost_shackle':     // staff lifted, then slammed butt-first into the ground
        aR(KA, -1.25, -0.2, -1.3, 1.0); aL(KA, -1.6, 0.5, -0.6, -0.3); torso(KA, -0.2, -0.15, -0.15); KA[ROOTP + 1] += 2;
        aR(KB, -0.42, -0.15, -1.08, 0); aL(KB, -0.3, 0.9, -0.4, -0.5); torso(KB, 0.42, 0.1, -0.3); crouch(KB, 0.42, legW); KB[EX + 1] = 1; KB[EX2] = 1;
        strike(A, s, 0.11, 0.2, 0.42, 0.7, 0.1); return 0.74;
      case 'stasis_prism':      // the shaped prism is pushed out toward the target
        prismShape(KA, 0, 1);
        aR(KB, -1.45, -0.35, -0.2, 0.6); aL(KB, -1.5, 0.35, -0.15, -0.5); torso(KB, 0.14, 0, -0.1); shift(KB, 4, 0, legW); KB[EX + 1] = 1; KB[EX2] = 1;
        strike(A, s, 0.03, 0.12, 0.32, 0.6, 0.1); return 0.64;
      case 'spell_rift':        // off-hand wound across the body, then a flat slicing cut
        aL(KA, -1.55, -1.0, -1.2, -0.3); torso(KA, 0.05, -0.45, 0);
        aL(KB, -1.45, 0.95, -0.05, -0.2); torso(KB, 0.08, 0.4, 0); KB[EX + 1] = 1; KB[EX2] = 0.8; shift(KB, 2, 0, legW);
        strike(A, s, 0.07, 0.14, 0.26, 0.5, 0.18); return 0.54;
      case 'phase_step':        // lean through the rift, staff and off arm swept back
        KA[ROOT] += 0.42; torso(KA, 0.2, -0.35, -0.4); aR(KA, 0.3, -0.4, -0.8, 0.9); aL(KA, 0.7, 0.5, -0.3, 0); crouch(KA, 0.25, legW); KA[EX2] = 1; KA[EX + 1] = 1;
        gest(A, s, 0.09, 0.2, 0.5); return 0.52;
    }
    if (kind === 'casti') {     // Rime Shard / unknown: sharp off-hand flick + staff snap
      aL(KA, -0.7, 0.35, -2.0, -0.2); torso(KA, 0.02, 0.3, 0);
      KB[ARML] = -1.5; KB[ARML + 2] = -0.05; KB[FOREL] = -0.15; KB[HANDL] = -0.7;
      KB[ARMR] = -0.7; KB[ARMR + 2] = -0.35; KB[FORER] = -1.25; KB[HANDR] = 0.35; KB[CHEST + 1] = -0.32; KB[SPINE + 1] = -0.1; KB[HEAD + 1] = 0.35; KB[SPINE] = 0.1;
      shift(KB, 2, 0, legW); KB[EX + 1] = 1; KB[EX2] = 0.8;
      strike(A, s, 0.06, 0.13, 0.26, 0.5, 0.16); return 0.54;
    }
    aR(KA, -0.7, -0.3, -1.7, 0.6); torso(KA, 0, -0.3, 0);
    casterThrust('arcanist', KB, legW);
    strike(A, s, 0.07, 0.15, 0.3, 0.58, 0.1); return 0.62;
  }

  function mendPose(K, t, k) {    // tome hand lifted open to the sky, censer lowered, face raised
    aL(K, -2.45 + 0.03 * sin(t * 3), 0.28, -0.4, 0.5); aR(K, -0.5, -0.3, -0.9, 0.1); torso(K, -0.1, 0.12, -0.28 + 0.1 * k);
    K[ROOTP + 1] += 1.2 * k + sin(t * 4) * 0.3; K[EX + 1] = 0.3 + 0.7 * k; K[EX2] = 0.9;
  }
  function mvLightwarden(A, kind, ab, s, legW, ud) {
    KA.set(A); KB.set(A);
    switch (ab) {
      case 'mending_light':     // the raised hand is lowered toward the ally, giving the light away
        mendPose(KA, 0, 1);
        aL(KB, -1.5, 0.1, -0.3, 0.3); aR(KB, -0.5, -0.3, -0.9, 0.1); torso(KB, 0.12, -0.2, -0.05); KB[EX + 1] = 1; KB[EX2] = 0.8;
        strike(A, s, 0.03, 0.17, 0.38, 0.68, 0.06); return 0.72;
      case 'renewing_bloom':    // wide sowing sweep of the censer arm
        aR(KA, -1.35, 0.85, -0.9, 0.6); torso(KA, 0.06, 0.35, 0);
        aR(KB, -1.25, -1.25, -0.1, 0.6); torso(KB, -0.08, -0.4, -0.15); KB[EX + 1] = 1; KB[EX2] = 0.9;
        strike(A, s, 0.1, 0.26, 0.4, 0.68, 0.1); return 0.72;
      case 'aegis_of_dawn':     // hands gathered at the chest, then pressed forward into a ward
        aR(KA, -0.9, 0.3, -1.9, 0.4); aL(KA, -0.9, -0.3, -1.9, 0.3); torso(KA, 0.05, 0, 0.1);
        aR(KB, -1.5, -0.25, -0.3, 0.3); aL(KB, -1.5, 0.25, -0.3, 0.3); torso(KB, 0.1, 0, -0.05); crouch(KB, 0.12, legW); shift(KB, 3, 0, legW); KB[EX + 1] = 1; KB[EX2] = 0.8;
        strike(A, s, 0.1, 0.2, 0.46, 0.76, 0.08); return 0.8;
      case 'radiant_lash':      // censer whipped from behind the shoulder — whip-crack follow-through
        aR(KA, -2.5, -0.55, -1.4, 0.4); torso(KA, -0.15, -0.55, 0.05); shift(KA, -3, 0, legW);
        aR(KB, -1.25, 0.35, -0.05, 1.1); torso(KB, 0.3, 0.6, -0.25); crouch(KB, 0.15, legW); shift(KB, 6, 0, legW); KB[EX + 1] = 1; KB[EX2] = 0.8;
        strike(A, s, 0.1, 0.18, 0.32, 0.6, 0.22); return 0.64;
      case 'purify':            // hand raised, then drawn down through the afflicted like pouring water
        aR(KA, -2.7, -0.3, -0.25, 1.2); torso(KA, -0.12, 0, -0.2); KA[ROOTP + 1] += 1.5; KA[EX + 1] = 1;
        aR(KB, -0.55, -0.25, -0.45, 0.7); torso(KB, 0.25, 0, 0.1); crouch(KB, 0.1, legW); KB[EX2] = 0.7;
        strike(A, s, 0.12, 0.3, 0.42, 0.7, 0.06); return 0.74;
      case 'blinding_radiance': // curl in, then arms flung wide, chest to the sky
        aR(KA, -1.2, 0.7, -1.6, 0.6); aL(KA, -1.2, -0.7, -1.6, 0); torso(KA, 0.3, 0, 0.2); crouch(KA, 0.15, legW);
        aR(KB, -1.3, -1.4, -0.1, 0.6); aL(KB, -1.3, 1.4, -0.1, 0); torso(KB, -0.28, 0, -0.4); KB[ROOTP + 1] += 1.5; KB[EX + 1] = 1; KB[EX2] = 1;
        strike(A, s, 0.11, 0.2, 0.5, 0.8, 0.12); return 0.84;
    }
    if (kind === 'casti') {     // blessing: mace swept up, tome offered
      KA[ARMR] = -1.95; KA[ARMR + 2] = -0.25; KA[FORER] = -0.4; KA[HANDR] = 0.75; KA[WPN] = 0; KA[WPN + 2] = 0;
      KA[ARML] = -0.8; KA[FOREL] = -1.05; KA[HANDL] = 0.3; KA[SPINE] = -0.06; KA[HEAD] = -0.12; KA[CHEST + 1] = 0.15; KA[EX + 1] = 1; KA[EX2] = 0.8;
      gest(A, s, 0.12, 0.2, 0.5); return 0.52;
    }
    aR(KA, -0.7, -0.3, -1.7, 0.5); torso(KA, 0, -0.3, 0);
    casterThrust('lightwarden', KB, legW);
    strike(A, s, 0.07, 0.15, 0.3, 0.58, 0.1); return 0.62;
  }

  function leechPose(K, t, k) {   // claw stretched at the victim, drawing something back hand over hand
    var pull = 0.5 - 0.5 * cos(t * 5.2);
    aL(K, lerp(-1.5, -1.05, pull), -0.1, lerp(-0.25, -1.3, pull), -0.8 + 0.3 * sin(t * 11)); aR(K, -1.0, -0.4, -1.15, 0.6);
    torso(K, lerp(0.3, 0.1, pull), -0.3, -0.3); K[CHEST] = 0.1; K[EX + 1] = 0.4 + 0.6 * k; K[EX2] = 1;
  }
  function loomPose(K, t, k, legW) {   // rising to full height, both arms spread high over the victim
    var g = smooth(k * 1.4);
    aL(K, -2.3, 0.75, -0.75 + 0.06 * sin(t * 8), -0.9 + 0.2 * sin(t * 12)); aR(K, -2.45, -0.6, -0.4, 0.95);
    torso(K, lerp(0.2, -0.05, g), 0, lerp(-0.2, 0.1, g)); K[CHEST] = 0.06; K[ROOTP + 1] += 2.6 * g; K[LEGL] *= 1 - 0.6 * g; K[LEGR] *= 1 - 0.6 * g; K[SHINL] *= 1 - 0.6 * g; K[SHINR] *= 1 - 0.6 * g; K[FOOTL] *= 1 - 0.6 * g; K[FOOTR] *= 1 - 0.6 * g;
    K[EX + 1] = 0.4 + 0.6 * k; K[EX2] = 1;
  }
  function hexPose(K, legW) {
    K[ARML] = -1.55; K[ARML + 2] = -0.2; K[FOREL] = -0.35; K[HANDL] = -0.9; K[HANDL + 1] = 0.3; K[HANDL + 2] = 0;
    K[ARMR] = -1.0; K[ARMR + 2] = -0.4; K[FORER] = -1.2; K[HANDR] = 0.5; K[WPN] = 0;
    K[CHEST + 1] = -0.4; K[SPINE + 1] = -0.12; K[HEAD + 1] = 0.42; K[SPINE] = 0.26; K[HEAD] = -0.2;
    crouch(K, 0.14, legW); shift(K, 2.5, 0, legW); K[EX + 1] = 1; K[EX2] = 0.8;
  }
  function mvBlightcaller(A, kind, ab, s, legW, ud) {
    KA.set(A); KB.set(A);
    switch (ab) {
      case 'withering_curse':   // claw cocked by the ear, then raked forward in a pointing hex
        aL(KA, -0.9, 0.5, -2.1, -0.6); torso(KA, 0.2, 0.3, -0.2);
        hexPose(KB, legW);
        strike(A, s, 0.08, 0.16, 0.32, 0.58, 0.15); return 0.62;
      case 'cinder_brand':      // staff cocked back, the caged flame driven forward like a branding iron
        aR(KA, -0.5, -0.35, -1.9, 0.6); torso(KA, 0.2, -0.5, -0.2); shift(KA, -3, 0, legW);
        casterThrust('arcanist', KB, 0); KB[SPINE] = 0.3; KB[CHEST] = 0.08; KB[HEAD] = -0.26; KB[HANDR] = 0.8; KB[ARML] = 0.6; KB[ARML + 2] = 0.55; KB[FOREL] = -0.9; KB[HANDL] = -0.6;
        crouch(KB, 0.14, legW); shift(KB, 7, 0, legW); KB[LEGL] -= 0.2 * legW; KB[LEGR] += 0.2 * legW;
        strike(A, s, 0.09, 0.17, 0.34, 0.6, 0.12); return 0.64;
      case 'lifeleech':         // the bolt leaves the reaching claw, then the hand is hauled back to the chest, body rocking onto the rear foot
        leechPose(KA, 0, 1);
        aL(KB, -0.75, 0.15, -2.2, -0.8); aR(KB, -1.3, -0.45, -1.0, 0.7); torso(KB, -0.02, 0.3, -0.38); KB[CHEST] = 0; shift(KB, -4, 0, legW); KB[EX + 1] = 1; KB[EX2] = 1;
        strike(A, s, 0.05, 0.22, 0.42, 0.72, 0.1); return 0.76;
      case 'unravel':           // both claws hooked together, then ripped apart
        aL(KA, -1.4, -0.5, -1.1, -0.6); aR(KA, -1.4, 0.5, -1.1, 0.6); torso(KA, 0.34, 0, -0.25); crouch(KA, 0.14, legW);
        aL(KB, -1.15, 1.2, -0.3, -0.9); aR(KB, -1.15, -1.2, -0.3, 0.4); torso(KB, -0.02, 0, -0.38); KB[CHEST] = 0; KB[EX + 1] = 1; KB[EX2] = 1;
        strike(A, s, 0.1, 0.18, 0.36, 0.62, 0.2); return 0.66;
      case 'terrify':           // from the looming raise, both arms crash down at the victim
        loomPose(KA, 0, 1, legW);
        aL(KB, -1.5, -0.1, -0.3, -0.9); aR(KB, -1.9, -0.5, -0.6, 0.9); torso(KB, 0.5, 0, -0.45); crouch(KB, 0.2, legW); shift(KB, 6, 0, legW); KB[EX + 1] = 1; KB[EX2] = 1;
        strike(A, s, 0.03, 0.13, 0.36, 0.66, 0.12); return 0.7;
      case 'umbral_ward':       // arms wrapped across the body, robes gathered like a closing cloak
        aL(KA, -0.95, -0.95, -1.6, 0); aR(KA, -0.9, 0.75, -1.5, 0.8); torso(KA, 0.42, -0.25, 0); crouch(KA, 0.15, legW); KA[EX2] = 1; KA[EX + 1] = 0.7;
        gest(A, s, 0.14, 0.45, 0.78); return 0.8;
    }
    if (kind === 'casti') { hexPose(KA, legW); gest(A, s, 0.11, 0.18, 0.5); return 0.52; }
    aR(KA, -0.5, -0.35, -1.8, 0.6); torso(KA, 0.2, -0.4, -0.2);
    casterThrust('arcanist', KB, legW);
    KB[SPINE] = 0.3; KB[CHEST] = 0.08; KB[HEAD] = -0.26; KB[HANDR] = 0.8; KB[ARML] = 0.6; KB[ARML + 2] = 0.55; KB[FOREL] = -0.9; KB[HANDL] = -0.6; crouch(KB, 0.12, legW);
    strike(A, s, 0.07, 0.15, 0.3, 0.58, 0.1); return 0.62;
  }
  var MOVES = { vanguard: mvVanguard, shade: mvShade, ranger: mvRanger, arcanist: mvArcanist, lightwarden: mvLightwarden, blightcaller: mvBlightcaller };

  /* ───────────────────────────── creature motions (Spoils of War) ─────────────────────────────
     Looks listed in ANIM_AS are posed by their family's idle / run / stun code, then get their own posture, walk, auto-attack,
     ability moves, cast wind-ups and death here.  Unknown abilities fall through to the family's move table. */
  var CR_DEATH = { mob_raider: 'arcanist', mob_stalker: 'shade', mob_poacher: 'vanguard', elite_warlord: 'vanguard', elite_seer: 'blightcaller', grovekeeper: 'grovekeeper' };
  var CR_DEATH_RATE = { mob_raider: 0.9, mob_stalker: 1, mob_poacher: 1.2, elite_warlord: 0.62, elite_seer: 0.75, grovekeeper: 0.92 };
  var CR_HOLD = { gore_charge: 0.2, mire_pounce: 0.2 };   // dash moves: hold the travel pose while the charge lasts
  // idle character + slow walk (creatures stroll at 70–90 u/s: wk = walk weight, fades out as they break into a run)
  function crPosture(look, A, t, ud, runW, amp, speed) {
    var sd = ud.seed, st = 1 - runW, wk = runW * sat((165 - speed) / 60), br = sin(t * 1.7 + sd), sl = sin(t * 0.6 + sd * 2), ph = ud.phase, s1 = sin(ph), c2 = cos(2 * ph);
    switch (look) {
      case 'mob_raider':      // slouched, knuckles low; shifts its weight and peers about · walk: rolling waddle
        A[SPINE] += 0.08 * st + 0.04 * br * st; A[HEAD + 1] += 0.3 * sin(t * 0.43 + sd) * st; A[HEAD] += 0.07 * sl * st; A[ROOT + 2] += 0.045 * sl * st; A[ROOTP] += 1.4 * sl * st;
        A[ARML + 2] += 0.14 * st; A[CHEST] += 0.03 * br; A[FORER] -= 0.45 * st; A[ARMR] -= 0.15 * st;
        if (wk > 0) { A[ROOT + 2] += 0.1 * s1 * wk; A[ROOTP + 1] -= 1.3 * (0.5 + 0.5 * c2) * wk; A[ROOT] -= 0.07 * wk; A[CHEST + 1] += 0.16 * s1 * wk; A[HEAD + 1] -= 0.14 * s1 * wk; A[SPINE] += 0.06 * wk; }
        break;
      case 'mob_stalker':     // low prowl: knees bent, claws held forward, head weaving and tasting the air · walk: hip-swinging stalk
        crouch(A, 0.16 * st + 0.1 * wk); A[HEAD + 1] += 0.42 * sin(t * 0.9 + sd) * st; A[HEAD + 2] += 0.14 * sin(t * 1.9 + sd) * st; A[HEAD] -= 0.06 + 0.05 * sin(t * 3.1 + sd) * st;
        A[ARML] -= 0.42 * st + 0.3 * wk; A[ARMR] -= 0.42 * st + 0.3 * wk; A[FOREL] -= 0.55 * st; A[FORER] -= 0.55 * st; A[ARML + 2] += 0.12; A[ARMR + 2] -= 0.12; A[SPINE] += 0.05 * br * st;
        if (wk > 0) { A[HIPS + 1] += 0.16 * s1 * wk; A[SPINE + 1] -= 0.1 * s1 * wk; A[HEAD + 1] += 0.22 * sin(ph * 0.5) * wk; A[ROOT] -= 0.16 * wk; A[ROOTP + 1] -= 1.0 * wk; }
        break;
      case 'mob_poacher':     // twitchy: darting glances, bouncing knees, ear-scratching shrug · walk: tip-toe sneak
        A[HEAD + 1] += 0.4 * clamp(sin(t * 1.1 + sd) * 4, -1, 1) * st; A[HEAD + 2] += 0.1 * clamp(sin(t * 1.7 + sd * 2) * 3, -1, 1) * st; A[ROOTP + 1] += 0.6 * sin(t * 3.6 + sd) * st;
        crouch(A, 0.1 * st + 0.2 * wk); A[SPINE] += 0.05 * st; A[ARMR + 2] -= 0.1 * st; A[FORER] -= 0.3 * st + 0.1 * sin(t * 2.3 + sd) * st;
        if (wk > 0) { A[SPINE] += 0.16 * wk; A[HEAD] -= 0.2 * wk; A[HEAD + 1] += 0.3 * sin(ph * 0.5) * wk; A[FOOTL] += 0.25 * wk; A[FOOTR] += 0.25 * wk; A[ROOTP + 1] += 0.8 * c2 * wk; A[ROOT] -= 0.1 * wk; }
        break;
      case 'elite_warlord':   // heaving breath, shoulders rolling, head lowered like a bull · walk: earth-shaking stomp
        A[CHEST] += 0.05 * br; A[SPINE] += 0.03 * br; A[ROOTP + 1] += 0.7 * br * st; A[HEAD] += 0.14 * st - 0.05 * br; A[HEAD + 1] += 0.16 * sin(t * 0.33 + sd) * st;
        A[CHEST + 2] += 0.03 * sl * st; A[LEGL + 2] += 0.06 * st; A[LEGR + 2] -= 0.06 * st;
        if (wk > 0) { A[ROOTP + 1] -= 2.0 * (0.5 + 0.5 * c2) * wk; A[ROOT + 2] += 0.07 * s1 * wk; A[CHEST + 1] += 0.2 * s1 * wk; A[HEAD + 1] -= 0.18 * s1 * wk; A[ROOT] -= 0.05 * wk; A[HEAD] += 0.12 * wk; }
        break;
      case 'grovekeeper':     // Wildstride: long, bounding stag strides (ud.wsK follows the aura; the stride phase is slowed to match in update)
        wk = (ud.wsK || 0) * runW;
        if (wk > 0) {
          A[ROOTP + 1] += 4.2 * wk * (0.5 - 0.5 * c2); A[ROOT] += 0.1 * wk; A[HEAD] -= 0.1 * wk; A[SPINE] -= 0.05 * wk;
          A[LEGL] += (A[LEGL] + 0.1) * 0.32 * wk; A[LEGR] += (A[LEGR] + 0.1) * 0.32 * wk; A[SHINL] *= 1 + 0.22 * wk; A[SHINR] *= 1 + 0.22 * wk;
          A[ARML] *= 1 + 0.5 * wk; A[ARMR] -= 0.14 * s1 * wk; A[WPN] += 0.14 * wk; A[EX2] = max(A[EX2], wk); A[EX + 1] = max(A[EX + 1], 0.45 * wk);
        }
        break;
      case 'elite_seer':      // sways as if hung from a thread; head lolls to one side, claw hand twitching · walk: drifting glide
        A[ROOTP + 1] += 0.9 * sin(t * 1.05 + sd); A[SPINE + 2] += 0.06 * sin(t * 0.7 + sd) * st; A[ROOT + 2] += 0.03 * sin(t * 0.7 + sd + 1) * st;
        A[HEAD + 2] += 0.26 * sin(t * 0.45 + sd) * st + 0.1; A[HEAD + 1] += 0.1 * sin(t * 0.31 + sd * 2); A[HEAD] += 0.08;
        A[ARML] -= 0.3; A[FOREL] -= 0.6 + 0.08 * sin(t * 2.3 + sd); A[HANDL] += 0.25 * sin(t * 6.1 + sd) * (0.5 + 0.5 * sin(t * 0.9));
        if (wk > 0) { A[LEGL] *= 1 - 0.4 * wk; A[LEGR] *= 1 - 0.4 * wk; A[ROOT] += 0.06 * wk; A[ARMR] *= 1 - 0.6 * wk; A[HEAD + 2] += 0.18 * sin(ph * 0.5) * wk; A[ROOTP + 1] += 0.8 * wk; }
        break;
    }
  }
  function crSmashUp(K, legW, hi) {   // weapon hauled straight overhead in both hands
    aR(K, -3.0, -0.1, hi ? -0.45 : -0.9, hi ? -0.9 : -0.6); torso(K, hi ? -0.4 : -0.3, 0, -0.28); K[ROOT] -= 0.1; K[ROOTP + 1] += hi ? 3.2 : 2.2; shift(K, -4, 0, legW); K[EX + 2] = 1;
    K[LEGL + 2] += 0.12 * legW; K[LEGR + 2] -= 0.12 * legW;
  }
  function crSpitRear(K, legW) { torso(K, -0.34, 0, -0.5); K[ROOT] -= 0.1; aR(K, 0.55, -0.55, -0.7, 0); aL(K, 0.55, 0.55, -0.7, 0); shift(K, -4, 0, legW); }
  function crNetUp(K, t) {
    K[EX + 2] = 0; K[EX] = 0; aR(K, -2.7 + 0.38 * cos(t * 15), -0.35 + 0.5 * sin(t * 15), -0.75, 0.3 * sin(t * 15));
    torso(K, -0.1, -0.35, -0.1); K[CHEST + 1] += 0.12 * sin(t * 15); aL(K, 0.2, 0.4, -0.5, 0);
  }
  function crWitherHold(K, t, k, legW) {   // staff upright before the mask in both hands, head bowed over the growing flame
    aR(K, -1.3, 0.32, -1.35, 0.2); aL(K, -1.3, -0.55, -1.45, -0.2); torso(K, 0.24, 0, 0.26); crouch(K, 0.1, legW);
    K[ARMR + 2] += 0.02 * sin(t * 31) * k; K[HEAD + 2] = 0.08 * sin(t * 2.1); K[EX + 1] = 0.3 + 0.7 * k; K[EX2] = 0.8;
  }
  function crGazeHold(K, t, k, legW) {     // rises, cranes the long neck forward, head tilting side to side, arms hanging open
    torso(K, 0.3 + 0.2 * k, 0, -0.42 - 0.2 * k); K[HEAD + 2] = 0.5 * sin(t * 1.7) * (0.4 + 0.6 * k); K[HEAD + 1] = 0;
    aL(K, 0.15, 0.55 + 0.3 * k, -0.25, -0.5); aR(K, -0.85, -0.5, -0.9, 0.3); K[ROOTP + 1] += 2.5 * k; shift(K, 5 * k, 0, legW); K[EX + 1] = 0.2 + 0.8 * k; K[EX2] = k;
  }
  /* ───────────────────────────── Grovekeeper motions ─────────────────────────────
     The Grovekeeper rides the creature hooks (posture / moves / cast holds / death) on the Hexwright's rig; everything it does not know falls
     through to that family's generic caster motion. */
  function gkLashBack(K, t, k, legW) {     // staff hauled back over the shoulder like a whip while the free hand gathers thorns out in front
    var tr = sin(t * 29) * 0.014 * k;
    torso(K, -0.06, -0.5 - 0.2 * k, -0.04); K[HEAD + 2] = -0.05;
    aR(K, -0.8 - 0.3 * k + tr, -0.8, -1.95 - 0.15 * k, 0.25); K[WPN] = 0.35;
    aL(K, -1.42, 0.12 + tr, -0.32 + 0.06 * sin(t * 8), -0.55 + 0.25 * sin(t * 11)); K[HANDL + 2] = 0.3;
    shift(K, -2.5 - 2.5 * k, 0, legW); K[LEGL + 2] += 0.08 * legW; K[LEGR + 2] -= 0.08 * legW; K[EX + 1] = 0.3 + 0.7 * k; K[EX2] = 0.8;
  }
  function gkRootPlant(K, t, k, legW) {    // down on the knees, staff driven upright into the earth with both hands, weight bearing on it
    var tr = sin(t * 31) * 0.016 * k;
    crouch(K, 0.86, legW); shift(K, 3.5, 0, legW); torso(K, 0.4 + 0.08 * k, 0, 0.12 + 0.12 * k); K[CHEST] = 0.06;
    aR(K, -1.2 + tr, 0.3, -0.72, 0); K[WPN] = 0.12 + tr; K[WPN + 2] = -0.1;
    aL(K, -1.5, -0.52, -0.95 + tr, -0.2);
    K[ROOTP + 1] -= 1.2 * k; K[EX + 1] = 0.3 + 0.7 * k; K[EX2] = 0.4;
  }
  function gkBreath(K, t, k, legW) {       // long breath in: chest filling, shoulders back, the open palm lifted before the lips
    var g = smooth(k * 1.12);
    torso(K, -0.03 - 0.2 * g, 0, -0.05 - 0.17 * g); K[CHEST] = -0.1 * g; K[ROOTP + 1] += 2.0 * g; K[HEAD + 2] = 0;
    aL(K, -1.2 - 0.12 * g, -0.42, -1.72, -0.45); K[HANDL + 1] = -0.5;
    aR(K, -0.4, -0.4 - 0.2 * g, -1.0, 0); K[WPN] = -0.25; K[WPN + 2] = 0.1 + 0.08 * g;
    shift(K, -2 * g, 0, legW); K[EX + 1] = 0.2 + 0.6 * k; K[EX2] = 0.5;
  }
  function gkCastHold(K, ab, k, ct, legW, t) {   // returns the blend-in time of the hold, 0 = not one of ours
    switch (ab) {
      case 'thornlash': gkLashBack(K, t, k, legW); K[ROOT] *= 0.4; return 0.3;
      case 'strangleroot': gkRootPlant(K, t, k, legW); K[ROOT] *= 0.4; return 0.42;
      case 'slumberspore': gkBreath(K, t, k, legW); K[ROOT] *= 0.4; return 0.35;
    }
    return 0;
  }
  function mvGrove(A, kind, ab, s, legW, ud) {   // KA / KB already hold A; returns 0 for abilities it does not know
    var x;
    switch (ab) {
      case 'thornlash':        // the cocked staff is whipped across the body, weight thrown onto the front foot
        gkLashBack(KA, 0, 1, legW);
        aR(KB, -1.2, 0.6, -0.12, 1.05); torso(KB, 0.4, 0.8, -0.3); aL(KB, 0.55, 0.5, -0.7, 0); crouch(KB, 0.17, legW); shift(KB, 7, 0, legW);
        KB[LEGL] -= 0.2 * legW; KB[LEGR] += 0.2 * legW; KB[EX + 1] = 1; KB[EX2] = 1;
        strike(A, s, 0.03, 0.12, 0.34, 0.62, 0.2); return 0.66;
      case 'briar_swarm':      // free hand dipped low behind the hip, then an underhand scatter as if sowing seed
        aL(KA, 0.62, 0.3, -0.75, 0.3); torso(KA, 0.3, 0.38, 0.1); crouch(KA, 0.24, legW); shift(KA, -1.5, 0, legW);
        aL(KB, -1.3, -0.12, -0.18, -0.95); KB[HANDL + 1] = 0.5; torso(KB, 0.12, -0.42, -0.12); crouch(KB, 0.08, legW); shift(KB, 3.5, 0, legW); KB[EX + 1] = 0.9; KB[EX2] = 0.7;
        strike(A, s, 0.1, 0.19, 0.34, 0.58, 0.2); return 0.62;
      case 'strangleroot':     // from the kneel the staff is wrenched out of the ground, the free hand clawing the roots up after it
        gkRootPlant(KA, 0, 1, legW);
        torso(KB, -0.24, 0, -0.3); KB[CHEST] = -0.06; KB[ROOTP + 1] += 2.8; aR(KB, -2.45, -0.3, -0.55, 0.55); aL(KB, -2.15, 0.5, -0.9, -0.7); shift(KB, -2.5, 0, legW);
        KB[EX + 1] = 1; KB[EX2] = 1;
        strike(A, s, 0.04, 0.17, 0.42, 0.72, 0.14); return 0.76;
      case 'verdant_mend':     // palm cupped at the heart, then lifted and opened toward the one being mended
        aL(KA, -0.85, -0.42, -1.95, 0.35); torso(KA, 0.14, 0.12, 0.2); KA[EX + 1] = 0.5;
        aL(KB, -1.72, 0.22, -0.5, -0.95); KB[HANDL + 1] = -0.4; torso(KB, -0.08, -0.22, -0.2); KB[ROOTP + 1] += 1.2; aR(KB, -0.35, -0.42, -1.0, 0); KB[WPN] = -0.25; KB[WPN + 2] = 0.25;
        KB[EX + 1] = 1; KB[EX2] = 0.8;
        strike(A, s, 0.13, 0.26, 0.54, 0.84, 0.05); return 0.88;
      case 'slumberspore':     // the held breath is blown out long and low across the flattened palm
        gkBreath(KA, 0, 1, legW);
        torso(KB, 0.42, 0, -0.34); KB[CHEST] = 0.1; aL(KB, -1.42, -0.28, -0.8, -1.25); KB[HANDL + 1] = -0.5; aR(KB, -0.5, -0.5, -1.0, 0); KB[WPN] = -0.5; KB[WPN + 2] = 0.12;
        crouch(KB, 0.1, legW); shift(KB, 5, 0, legW); KB[EX + 1] = 0.9; KB[EX2] = 0.8;
        strike(A, s, 0.03, 0.16, 0.5, 0.8, 0.06); return 0.84;
      case 'wildstride':       // gathers like a stag about to bolt, then springs: chest out, arms thrown back, one knee driving up
        crouch(KA, 0.42, legW); torso(KA, 0.5, 0, -0.4); aL(KA, -0.7, 0.3, -1.3, 0); aR(KA, -0.85, -0.3, -1.25, 0.2); KA[ROOTP + 1] -= 1.5 * (1 - legW);
        torso(KB, 0.16, 0, -0.26); KB[ROOT] += 0.3; KB[ROOTP + 1] += 5.5; aL(KB, 0.95, 0.42, -0.4, 0); aR(KB, -0.25, -0.5, -1.4, 0); KB[WPN] = 0.2;
        KB[LEGL] -= 0.95 * legW; KB[SHINL] += 1.35 * legW; KB[LEGR] += 0.4 * legW; KB[FOOTR] += 0.5 * legW; KB[EX + 1] = 0.8; KB[EX2] = 1;
        strike(A, s, 0.1, 0.2, 0.3, 0.54, 0.22); return 0.58;
      case 'barkhide':         // arms locked across the chest as the bark closes over, then set down into a wide, rooted stance
        aL(KA, -0.95, -0.95, -1.65, 0); aR(KA, -0.92, 0.78, -1.55, 0.7); KA[WPN] = 0.5; torso(KA, 0.3, 0, 0.28); crouch(KA, 0.14, legW); KA[EX + 1] = 0.6;
        aL(KB, 0.12, 0.5, -0.62, 0.2); aR(KB, -0.34, -0.4, -1.0, 0); KB[WPN] = -0.26; KB[WPN + 2] = 0.18; torso(KB, -0.1, 0, -0.04); KB[CHEST] = -0.08;
        crouch(KB, 0.2, legW); KB[LEGL + 2] += 0.2 * legW; KB[LEGR + 2] -= 0.2 * legW; KB[FOOTL + 2] -= 0.2 * legW; KB[FOOTR + 2] += 0.2 * legW; KB[EX + 1] = 1; KB[EX2] = 0.3;
        strike(A, s, 0.15, 0.4, 0.72, 1.0, 0.05);
        x = s - 0.4; if (x > 0) A[ROOTP + 1] -= 0.9 * sin(x * 30) * Math.exp(-x * 10);   // settles with a thud
        return 1.04;
    }
    if (kind === 'attack' && (!ab || ab === 'auto')) {   // plain staff flick (Spoils of War basic attack)
      aR(KA, -0.7, -0.5, -1.7, 0.3); torso(KA, 0.06, -0.4, -0.05);
      aR(KB, -1.35, 0.3, -0.2, 0.9); torso(KB, 0.26, 0.5, -0.22); shift(KB, 4, 0, legW); KB[EX + 1] = 0.8; KB[EX2] = 0.6;
      strike(A, s, 0.08, 0.16, 0.3, 0.56, 0.14); return 0.6;
    }
    return 0;
  }
  function mvCreature(look, fam, A, kind, ab, s, legW, ud) {
    var x;
    KA.set(A); KB.set(A);
    if (look === 'grovekeeper') { x = mvGrove(A, kind, ab, s, legW, ud); if (x) return x; }
    switch (ab) {
      case 'brute_smash':     // (after the overhead wind-up of the cast) the cleaver is dropped through the target with the whole body
        crSmashUp(KA, legW, 0);
        aR(KB, -0.6, 0.1, -0.1, 1.45); torso(KB, 0.7, 0.1, -0.4); KB[ROOT] += 0.14; crouch(KB, 0.45, legW); shift(KB, 8, 0, legW); KB[LEGL] -= 0.25 * legW; KB[LEGR] += 0.22 * legW; KB[EX + 2] = 1;
        strike(A, s, 0.03, 0.13, 0.44, 0.8, 0.16); return 0.84;
      case 'raider_howl':     // arms flung wide, chest out, head thrown back and shaking
        aR(KA, -0.45, -1.15, -0.8, 0); aL(KA, -0.45, 1.15, -0.8, 0); torso(KA, -0.36, 0, -0.62); KA[HEAD + 2] = 0.07 * sin(s * 44); KA[CHEST + 2] = 0.03 * sin(s * 44);
        KA[EX + 2] = 0; crouch(KA, 0.22, legW); KA[LEGL + 2] += 0.14 * legW; KA[LEGR + 2] -= 0.14 * legW;
        gest(A, s, 0.14, 0.62, 0.9); return 0.92;
      case 'mire_pounce':     // stretched flat in the air, both claws reaching → raked down and apart on landing
        torso(KA, 0.45, 0, -0.62); KA[ROOT] += 0.55; aR(KA, -2.5, -0.25, -0.25, 0); aL(KA, -2.5, 0.25, -0.25, 0); KA[ROOTP + 1] += 7;
        KA[LEGL] += 0.6; KA[LEGR] += 0.85; KA[SHINL] += 0.7; KA[SHINR] += 0.3; KA[FOOTL] += 0.5; KA[FOOTR] += 0.5;
        aR(KB, -0.6, 0.7, -0.35, 0.7); aL(KB, -0.6, -0.7, -0.35, 0); torso(KB, 0.62, 0, -0.3); crouch(KB, 0.42, legW); shift(KB, 6, 0, legW);
        strike(A, s, 0.16, 0.36, 0.5, 0.8, 0.16); return 0.84;
      case 'venom_spit':      // (after rearing back) the whole neck whips forward
        crSpitRear(KA, legW);
        torso(KB, 0.6, 0, -0.52); KB[ROOT] += 0.12; aR(KB, 0.9, -0.5, -0.3, 0); aL(KB, 0.9, 0.5, -0.3, 0); shift(KB, 7, 0, legW); crouch(KB, 0.2, legW);
        strike(A, s, 0.03, 0.11, 0.3, 0.6, 0.22); return 0.64;
      case 'barbed_arrow':    // (after the crouched aim) heavy loose, the little body kicked back by its own bow
        x = eOut(s / 0.1) * (1 - seg(s, 0.14, 0.42));
        rangerAim(KA, legW, 0); rangerLoose(KA, s, 0.34); crouch(KA, 0.3 * (1 - x * 0.5), legW); KA[SPINE + 2] = 0.16;
        KA[ROOT] -= 0.16 * x; KA[CHEST + 1] -= 0.18 * x; KA[OFF] = 0.35 * x; shift(KA, -5 * x, 0, legW); KA[ROOTP + 1] += 2.5 * sin(PI * sat(s / 0.26));
        mix(A, KA, 1 - seg(s, 0.36, 0.74)); return 0.76;
      case 'snare_net':       // (after whirling it overhead) overarm cast, body thrown after it
        crNetUp(KA, 0);
        aR(KB, -1.15, 0.35, -0.12, 0.4); torso(KB, 0.42, 0.6, -0.3); aL(KB, 0.5, 0.5, -0.4, 0); KB[EX + 2] = 0; KB[EX] = 0; crouch(KB, 0.2, legW); shift(KB, 6, 0, legW); KB[LEGR] += 0.3 * legW;
        strike(A, s, 0.03, 0.12, 0.3, 0.6, 0.16); return 0.64;
      case 'earthshaker':     // (after the long raise) the axe is buried in the ground in a deep kneeling slam
        crSmashUp(KA, legW, 1);
        aR(KB, -0.42, 0.05, -0.05, 1.62); torso(KB, 0.86, 0, -0.32); KB[ROOT] += 0.2; crouch(KB, 0.72, legW); shift(KB, 7, 0, legW); KB[LEGL] -= 0.3 * legW; KB[LEGR] += 0.3 * legW; KB[EX + 2] = 1;
        strike(A, s, 0.02, 0.12, 0.56, 1.0, 0.1);
        x = s - 0.12; if (x > 0) A[ROOTP + 1] -= 1.6 * sin(x * 38) * Math.exp(-x * 9);   // impact judder
        return 1.05;
      case 'gore_charge':     // head down, horns forward, axe trailing → horns ripped upward on impact
        KA[EX + 2] = 0; torso(KA, 0.72, 0, 0.3); KA[ROOT] += 0.36; aR(KA, 0.65, -0.4, -0.55, 0.45); aL(KA, 0.5, 0.45, -0.9, 0);
        KB[EX + 2] = 0; torso(KB, -0.05, 0, -0.7); KB[ROOT] -= 0.08; aR(KB, 0.3, -0.5, -0.5, 0.3); aL(KB, -0.2, 0.6, -0.9, 0); KB[ROOTP + 1] += 2;
        strike(A, s, 0.14, 0.34, 0.5, 0.82, 0.22); return 0.86;
      case 'warlord_fury':    // axe shaken at the sky in one fist, the other beating the breastplate, roaring
        aR(KA, -2.8 + 0.08 * sin(s * 30), -0.5, -0.2, 0.5); aL(KA, -0.95, -0.5, -2.0 + 0.45 * max(0, sin(s * 21)), 0); torso(KA, -0.3, 0, -0.55); KA[HEAD + 2] = 0.06 * sin(s * 40);
        KA[EX + 2] = 0; crouch(KA, 0.18, legW); KA[LEGL + 2] += 0.16 * legW; KA[LEGR + 2] -= 0.16 * legW;
        gest(A, s, 0.16, 0.78, 1.06); return 1.08;
      case 'wither_bolt':     // (after gathering the flame) staff lunged forward two-handed
        crWitherHold(KA, 0, 1, legW);
        casterThrust('arcanist', KB, 0); KB[SPINE] = 0.36; KB[HEAD] = -0.3; KB[HANDR] = 0.85; aL(KB, -1.2, -0.3, -0.5, -0.4); crouch(KB, 0.16, legW); shift(KB, 8, 0, legW); KB[LEGL] -= 0.22 * legW; KB[LEGR] += 0.22 * legW;
        strike(A, s, 0.03, 0.13, 0.34, 0.64, 0.14); return 0.68;
      case 'soul_rot':        // claw dipped low, then drawn slowly upward palm-up as if lifting rot out of the ground
        aL(KA, 0.35, 0.4, -0.5, -0.3); torso(KA, 0.42, 0.25, -0.2); crouch(KA, 0.22, legW);
        aL(KB, -1.75, -0.15, -0.5, -1.0); torso(KB, -0.1, -0.2, -0.3); KB[HEAD + 2] = 0.3; KB[ROOTP + 1] += 1.5; KB[EX + 1] = 1; KB[EX2] = 1;
        strike(A, s, 0.12, 0.3, 0.5, 0.8, 0.08); return 0.84;
      case 'hollow_gaze':     // (after the stare) the mask snaps forward, arms thrown open
        crGazeHold(KA, 0, 1, legW); KA[HEAD + 2] = 0;
        torso(KB, 0.62, 0, -0.75); aL(KB, -1.0, 1.3, -0.4, -0.9); aR(KB, -1.0, -1.3, -0.4, 0.4); shift(KB, 9, 0, legW); KB[ROOTP + 1] += 2; KB[EX + 1] = 1; KB[EX2] = 1;
        strike(A, s, 0.02, 0.1, 0.42, 0.76, 0.22); return 0.8;
      case 'bone_ward':       // staff planted upright, the free claw sweeping a circle round the body
        aR(KA, -1.35, 0.35, -1.2, 0.25); aL(KA, -1.6 + 0.6 * sin(s * 9), 0.9 * cos(s * 9), -0.3, -0.5); torso(KA, 0.1, 0.25 * sin(s * 9), 0.05); crouch(KA, 0.2, legW);
        KA[EX + 1] = 0.8; KA[EX2] = 1;
        gest(A, s, 0.12, 0.62, 0.9); return 0.92;
    }
    if (kind !== 'attack' || (ab && ab !== 'auto' && G.ABILITIES && G.ABILITIES[ab] && !G.ABILITIES[ab].mob)) return (MOVES[fam] || mvVanguard)(A, kind, ab, s, legW, ud);
    switch (look) {             // auto-attacks
      case 'mob_raider':        // flat backhand swat with the cleaver, body spun through it
        aR(KA, -1.35, -1.3, -1.05, 0.2); torso(KA, 0.12, -0.85, 0.05); KA[EX + 2] = 1; shift(KA, -2, 2, legW);
        aR(KB, -1.3, 0.95, -0.15, 0.95); torso(KB, 0.32, 0.85, -0.2); KB[EX + 2] = 0.3; crouch(KB, 0.26, legW); shift(KB, 6, -2, legW); KB[LEGL] -= 0.2 * legW; KB[LEGR] += 0.2 * legW;
        strike(A, s, 0.13, 0.24, 0.4, 0.68, 0.14); return 0.72;
      case 'mob_stalker':       // two quick raking swipes: right claw, then left
        aR(KA, -2.4, -0.55, -0.9, 0); torso(KA, 0.1, -0.5, -0.1);
        aR(KB, -0.55, 0.65, -0.3, 0.6); torso(KB, 0.45, 0.55, -0.3); shift(KB, 5, 0, legW);
        strike(A, s, 0.07, 0.14, 0.22, 0.34, 0.1);
        KA.set(A); KB.set(A);
        aL(KA, -2.4, 0.55, -0.9, 0); torso(KA, 0.2, 0.5, -0.15);
        aL(KB, -0.55, -0.65, -0.3, -0.6); torso(KB, 0.5, -0.55, -0.3); crouch(KB, 0.2, legW); shift(KB, 7, 0, legW);
        strike(A, s - 0.2, 0.08, 0.15, 0.26, 0.5, 0.12); return 0.72;
      case 'elite_warlord':     // ponderous two-handed cleave from the far shoulder, a step driven through it
        aR(KA, -2.6, 0.75, -1.4, -0.3); torso(KA, -0.2, 0.8, 0.05); KA[EX + 2] = 1; KA[ROOT] -= 0.12; KA[ROOTP + 1] += 1.6; shift(KA, -5, -2, legW);
        aR(KB, -0.75, -0.75, -0.1, 1.3); torso(KB, 0.5, -0.8, -0.4); KB[EX + 2] = 1; KB[ROOT] += 0.18; crouch(KB, 0.4, legW); shift(KB, 9, 2, legW); KB[LEGL] += 0.28 * legW; KB[LEGR] -= 0.3 * legW;
        strike(A, s, 0.15, 0.27, 0.48, 0.82, 0.16); return 0.86;
      case 'elite_seer':        // long claw raked down across the victim
        aL(KA, -2.3, 0.6, -1.0, -0.5); torso(KA, -0.05, 0.4, -0.1); KA[ROOTP + 1] += 1.5;
        aL(KB, -0.55, -0.55, -0.3, -0.9); torso(KB, 0.42, -0.45, -0.3); shift(KB, 6, 0, legW); crouch(KB, 0.14, legW); KB[EX + 1] = 0.6;
        strike(A, s, 0.1, 0.19, 0.34, 0.62, 0.14); return 0.66;
    }
    x = (MOVES[fam] || mvVanguard)(A, kind, ab, s, legW, ud);          // poacher: the ranger's snap shot with a startled hop
    A[ROOTP + 1] += 2.2 * sin(PI * sat(s / 0.3)); return x;
  }
  // telegraphed wind-ups; returns false for anything it does not know (→ family cast pose)
  function crCastHold(look, A, ab, k, ct, legW, t, ud) {
    var up = smooth(ct / 0.3), tr = sin(t * 27) * 0.012;
    KA.set(A);
    if (look === 'grovekeeper') { up = gkCastHold(KA, ab, k, ct, legW, t); if (!up) return false; mix(A, KA, smooth(ct / up)); return true; }
    switch (ab) {
      case 'brute_smash': up = smooth(ct / 0.5); crSmashUp(KA, legW, 0); KA[ARMR] += tr * 2 * k; KA[ROOTP + 1] += 0.8 * k; KA[SPINE] -= 0.08 * k; break;
      case 'earthshaker': up = smooth(ct / 0.75); crSmashUp(KA, legW, 1); KA[ARMR + 2] += tr * 5 * k; KA[CHEST + 2] = tr * 2 * k; KA[ROOTP + 1] += 1.6 * k; KA[ROOT] -= 0.08 * k; KA[HEAD] -= 0.1 * k; break;
      case 'venom_spit': up = smooth(ct / 0.4); crSpitRear(KA, legW); KA[HEAD] += 0.1 * sin(t * 21) * k; KA[SPINE] -= 0.08 * k; KA[CHEST] += 0.05 * sin(t * 21) * k; break;
      case 'barbed_arrow': rangerAim(KA, legW, 0.25 * eOut(ct / 0.3) + 0.75 * smooth(k * 1.08)); crouch(KA, 0.3, legW); KA[SPINE + 2] = 0.16; KA[HEAD + 2] -= 0.1;
        KA[ARML + 2] += tr * (0.4 + k); KA[EX] += tr * 1.5 * k; KA[EX + 1] = k; ud.arrowOn = true; break;
      case 'snare_net': crNetUp(KA, t); crouch(KA, 0.14, legW); break;
      case 'wither_bolt': crWitherHold(KA, t, k, legW); KA[ROOT] *= 0.4; break;
      case 'hollow_gaze': up = smooth(ct / 0.5); crGazeHold(KA, t, k, legW); KA[ROOT] *= 0.4; break;
      default: return false;
    }
    mix(A, KA, up); return true;
  }

  function actCastHold(cls, A, ab, k, ct, legW, t, ud) {   // k = cast progress 0..1, ct = seconds into the cast; the last ~15 % winds up for the release move
    var up = smooth(ct / 0.3), tr = sin(t * 27) * 0.012, wd = smooth((k - 0.84) / 0.16);
    KA.set(A);
    switch (cls) {
      case 'arcanist':
        if (ab === 'stasis_prism') { prismShape(KA, t, k); KA[ROOT] *= 0.4; KA[ROOTP + 1] += 1 + sin(t * 5) * 0.4; break; }
        KA[ARMR] = -2.3; KA[ARMR + 2] = -0.32; KA[FORER] = -0.45; KA[HANDR] = 1.12; KA[WPN] = 0; KA[WPN + 2] = 0.05;
        KA[ARML] = -1.35 + tr; KA[ARML + 2] = 0.22 + tr; KA[FOREL] = -0.5; KA[HANDL] = -0.6; KA[HANDL + 2] = 0;
        KA[SPINE] = -0.12; KA[HEAD] = -0.12; KA[ROOT] *= 0.4; KA[ROOTP + 1] += 1.5 + sin(t * 5) * 0.4; KA[CHEST + 1] = -0.1;
        KA[EX + 1] = 0.35 + 0.65 * k; KA[EX2] = 1;
        if (wd > 0) { KB.set(KA); emberWind(KB, legW); mix(KA, KB, wd); }
        break;
      case 'blightcaller':
        if (ab === 'lifeleech') { leechPose(KA, t, k); KA[ROOT] *= 0.4; crouch(KA, 0.12, legW); break; }
        if (ab === 'terrify') { loomPose(KA, t, k, legW); KA[ROOT] *= 0.4; break; }
        // staff thrust high with the soul-flame flaring; off-hand claws forward at the victim
        KA[ARMR] = -2.55; KA[ARMR + 2] = -0.42; KA[FORER] = -0.35 + tr; KA[HANDR] = 0.9; KA[WPN] = 0; KA[WPN + 2] = 0.12;
        KA[ARML] = -1.25 + 0.06 * sin(t * 7); KA[ARML + 2] = -0.12 + tr; KA[FOREL] = -0.45 + 0.1 * sin(t * 9.5); KA[HANDL] = -0.75 + 0.25 * sin(t * 13); KA[HANDL + 1] = 0.3; KA[HANDL + 2] = 0;
        KA[SPINE] = 0.2; KA[CHEST] = 0.1; KA[CHEST + 1] = -0.22; KA[HEAD] = -0.22; KA[HEAD + 1] = 0.18; KA[ROOT] *= 0.4; crouch(KA, 0.16, legW);
        KA[EX + 1] = 0.4 + 0.6 * k + 0.08 * sin(t * 19); KA[EX2] = 1;
        break;
      case 'lightwarden':
        if (ab === 'mending_light') { mendPose(KA, t, k); KA[ROOT] *= 0.4; break; }
        KA[ARML] = -0.95; KA[ARML + 2] = -0.12; KA[FOREL] = -1.0; KA[HANDL] = 0.35; KA[HANDL + 1] = -0.15;
        KA[ARMR] = -2.55; KA[ARMR + 2] = -0.5; KA[FORER] = -0.25 + tr; KA[HANDR] = 1.2; KA[WPN] = 0; KA[WPN + 2] = 0;
        KA[HEAD] = lerp(0.24, -0.22, seg(k, 0.55, 0.9)); KA[HEAD + 1] = 0.1; KA[SPINE] = -0.06; KA[ROOT] *= 0.4; KA[ROOTP + 1] += 1.2 * k + sin(t * 4) * 0.3;
        KA[EX + 1] = 0.3 + 0.7 * k; KA[EX2] = 0.9;
        break;
      case 'ranger':            // long, heavy draw that keeps building through the whole cast; weight settles onto the back foot
        rangerAim(KA, legW, 0.3 * eOut(ct / 0.3) + 0.7 * smooth(k * 1.08));
        KA[ARML + 2] += tr * (0.4 + k); KA[EX] += tr * 1.5 * k; KA[EX + 1] = k; crouch(KA, 0.06 + 0.06 * k, legW); KA[ROOT] -= 0.06 * k;
        ud.arrowOn = true; break;
      case 'shade':             // channelled focus: blades crossed
        KA[ARMR] = -1.3; KA[ARMR + 2] = 0.5; KA[FORER] = -1.3; KA[ARML] = -1.3; KA[ARML + 2] = -0.5; KA[FOREL] = -1.3; KA[HEAD] += 0.2;
        break;
      default:                  // vanguard: sword raised, gathering strength
        KA[ARMR] = -2.2 + tr; KA[ARMR + 2] = -0.3; KA[FORER] = -0.7; KA[HANDR] = 0.3; KA[WPN] = 0; KA[SPINE] = -0.1; KA[EX + 2] = 1;
    }
    mix(A, KA, up);
  }

  /* ───────────────────────────── states & overlays ───────────────────────────── */
  function actStun(cls, A, t, ud, frozen) {
    var sd = ud.seed, q = frozen ? 0.15 : 1, w = t * 2.1 + sd, buckle = 0.5 + 0.5 * sin(t * 1.3 + sd * 2);
    KA.fill(0); crouch(KA, 0.26 + 0.1 * buckle * q);
    KA[SPINE] = 0.36; KA[CHEST] = 0.2 + 0.05 * q * sin(w * 2); KA[HEAD] = 0.5; KA[HEAD + 2] = 0.34 * q * sin(w + 0.9); KA[HEAD + 1] = 0.24 * q * sin(t * 1.7 + sd);
    KA[ROOT + 2] = 0.085 * q * sin(w); KA[ROOT] = 0.065 * q * cos(w); shift(KA, -2.2 * q * cos(w), 2.6 * q * sin(w), 1);
    KA[SPINE + 2] = -0.07 * q * sin(w - 0.5); KA[SPINE + 1] = 0.08 * q * sin(w * 0.5);
    KA[LEGL + 2] += 0.12; KA[LEGR + 2] -= 0.12; KA[LEGL + 1] = 0.15; KA[LEGR + 1] = -0.15; KA[SHINL] += 0.1 * q * max(0, sin(w)); KA[SHINR] += 0.1 * q * max(0, -sin(w));
    KA[ARML] = 0.06 + 0.07 * q * sin(w - 1.2); KA[ARML + 2] = 0.14 + 0.07 * q * sin(w - 0.8); KA[FOREL] = -0.28; KA[ARMR] = 0.1 + 0.07 * q * sin(w - 1.5); KA[ARMR + 2] = -0.16 + 0.07 * q * sin(w - 0.8); KA[FORER] = -0.32;
    KA[HANDR] = 1.0; KA[WPN + 2] = 0.2;
    if (cls === 'ranger') { KA[FOREL] = -0.2; KA[HANDL + 1] = 0.4; }
    if (cls === 'lightwarden') { KA[FOREL] = -0.7; }
    if (cls === 'shade') { KA[HANDL] = -0.6; }
    if (cls === 'blightcaller') { KA[SPINE] = 0.48; KA[HANDL] = -0.5; KA[FOREL] = -0.5; }
    A.set(KA);
  }
  var DEATH = { vanguard: 1, blightcaller: 1 };   // 1 = knees buckle and the body pitches forward; the others crumple onto their backs
  function actDead(cls, A, at, ud) {
    at *= cls === 'vanguard' ? 0.85 : cls === 'shade' ? 1.15 : 1;   // plate falls slower, the Shade drops like a cut string
    var a = eOut(at / 0.3), fall = eIn((at - 0.14) / 0.46), q = at - 0.6, settle = q > 0 ? sin(min(1, q / 0.22) * PI) * Math.exp(-q * 5) : 0, side = ud.seed > 3.1 ? 1 : -1, up = 1 - fall;
    KA.fill(0);
    if (DEATH[cls] === 1) {
      crouch(KA, 0.95 * a * up + 0.12 * fall);
      KA[ROOT] = HP * fall + 0.12 * a * up - 0.05 * settle; KA[ROOT + 2] = side * 0.06 * fall;
      KA[ROOTP + 1] += cs.back * 0.9 * fall + 1.2 * settle; KA[ROOTP + 2] = -10 * fall;
      KA[SPINE] = 0.45 * a * up + 0.03 * fall; KA[CHEST] = 0.2 * a * up; KA[HEAD] = 0.5 * a * up - 0.3 * fall; KA[HEAD + 1] = side * 0.9 * fall;
      KA[ARML] = 0.3 * a * up - 2.5 * fall; KA[ARML + 2] = 0.2 + 0.45 * fall; KA[FOREL] = -0.4 - 0.5 * fall;
      KA[ARMR] = 0.3 * a * up - 0.5 * fall; KA[ARMR + 2] = -0.2 - 0.75 * fall; KA[FORER] = -0.5 - 0.6 * fall;
      KA[LEGL + 2] = 0.16 * fall; KA[LEGR + 2] = -0.22 * fall; KA[LEGR + 1] = -0.3 * fall; KA[SHINR] += 0.5 * fall; KA[FOOTL] += 0.9 * fall; KA[FOOTR] += 0.9 * fall;
      if (cls === 'blightcaller') { KA[SPINE] += 0.3 * fall; KA[ROOTP + 1] += 2 * fall; KA[ARML] = 0.3 * a * up - 1.2 * fall; KA[FOREL] = -0.4 - 1.5 * fall; KA[SHINL] += 0.6 * fall; }   // curls into a heap
    } else {
      crouch(KA, 0.75 * a * up + 0.1 * fall);
      KA[ROOT] = -HP * fall + 0.2 * a * up + 0.06 * settle; KA[ROOT + 2] = side * 0.05 * fall;
      KA[ROOTP + 1] += cs.back * fall + 1.5 * settle; KA[ROOTP + 2] = -5 * fall;
      KA[SPINE] = 0.25 * a * up - 0.04 * fall; KA[HEAD] = 0.4 * a * up - 0.2 * fall; KA[HEAD + 1] = side * 0.6 * fall; KA[HEAD + 2] = side * 0.15 * fall;
      KA[ARML] = -0.2 * fall; KA[ARML + 2] = 0.25 + (side > 0 ? 0.6 : 1.05) * fall; KA[FOREL] = -0.5;
      KA[ARMR] = -0.1 * fall; KA[ARMR + 2] = -0.25 - (side > 0 ? 1.05 : 0.6) * fall; KA[FORER] = -0.4;
      KA[LEGL] -= 0.38 * fall; KA[SHINL] += 0.75 * fall; KA[FOOTL] -= 0.3 * fall; KA[LEGL + 2] = 0.2 * fall;
      KA[LEGR + 2] = -0.26 * fall; KA[LEGR + 1] = -0.45 * fall; KA[FOOTR] -= 0.55 * fall;
      if (cls === 'shade') { KA[SPINE + 1] = side * 0.45 * fall; KA[CHEST + 1] = side * 0.3 * fall; KA[ARML] = -2.2 * fall; KA[LEGR] -= 0.3 * fall; KA[SHINR] += 0.5 * fall; }          // twisting, one arm flung overhead
      else if (cls === 'lightwarden') { KA[ARML + 2] = 0.25 + 0.2 * fall; KA[FOREL] = -0.5 - 1.2 * fall; KA[ARMR + 2] = -0.25 - 0.3 * fall; KA[FORER] = -0.4 - 1.0 * fall; KA[SHINL] -= 0.4 * fall; }   // sinks back, hands folding over the chest
      else if (cls === 'ranger') { KA[SHINL] += 0.4 * fall; KA[LEGL] -= 0.25 * fall; KA[ARMR] = -2.0 * fall; KA[HEAD + 1] = side * 0.9 * fall; }
      else if (cls === 'grovekeeper') { KA[ARML + 2] = 0.25 + 0.1 * fall; KA[FOREL] = -0.5 - 1.45 * fall; KA[ARMR + 2] = -0.25 - 1.15 * fall; KA[FORER] = -0.3;   // laid out like a felled tree: staff arm flung wide, free hand settling on the heart, one knee raised
        KA[LEGR] -= 0.55 * fall; KA[SHINR] += 1.05 * fall; KA[HEAD + 1] = side * 0.45 * fall; KA[SPINE] = 0.4 * a * up - 0.04 * fall; }
      else if (cls === 'arcanist') { KA[ARML + 2] = 0.25 + 1.2 * fall; KA[ARMR + 2] = -0.25 - 1.2 * fall; KA[FOREL] = -0.2; KA[FORER] = -0.2; }   // spread-eagled
    }
    A.set(KA);
  }
  // airborne: knees tucked on the way up, legs reaching for the ground on the way down, arms out for balance
  function poseAir(A, w, rise, armW, tuck) {
    var fl = 1 - rise, lw = w, k;
    k = lerp(-0.3, -1.05, rise) - 0.5 * tuck; A[LEGL] += (k - A[LEGL]) * lw; k = lerp(0.12, -0.55, rise) - 0.9 * tuck; A[LEGR] += (k - A[LEGR]) * lw;
    k = lerp(0.3, 1.55, rise) + 0.5 * tuck; A[SHINL] += (k - A[SHINL]) * lw; k = lerp(0.45, 1.15, rise) + 0.9 * tuck; A[SHINR] += (k - A[SHINR]) * lw;
    A[FOOTL] += (0.5 - A[FOOTL]) * lw; A[FOOTR] += (0.45 - A[FOOTR]) * lw;
    A[LEGL + 2] += (0.08 - A[LEGL + 2]) * lw; A[LEGR + 2] += (-0.08 - A[LEGR + 2]) * lw;
    A[ROOTP + 1] *= 1 - lw; A[ROOT] += (0.1 * rise - 0.06 * fl - A[ROOT]) * lw;
    A[SPINE] += (0.12 * rise - 0.08 * fl + 0.4 * tuck) * lw; A[HEAD] += (-0.1 * rise + 0.12 * fl) * lw;
    lw = w * armW;
    A[ARML] += (lerp(-0.9, -0.3, rise) - A[ARML]) * lw * 0.6; A[ARMR] += (lerp(-0.9, -0.3, rise) - A[ARMR]) * lw * 0.6;
    A[ARML + 2] += (lerp(1.0, 0.5, rise) - A[ARML + 2]) * lw * 0.7; A[ARMR + 2] += (lerp(-1.0, -0.5, rise) - A[ARMR + 2]) * lw * 0.7;
    A[EX + 2] *= 1 - lw;
  }
  // Spoils of War drop-in: a spread-eagle dive — arms swept wide and a little back, legs trailing, back arched, head up
  var GLIDE_T = [[ARML, 0.38], [ARML + 2, 1.18], [ARMR, 0.38], [ARMR + 2, -1.18], [FOREL, -0.28], [FORER, -0.28], [LEGL, 0.3], [LEGR, 0.22], [LEGL + 2, 0.14], [LEGR + 2, -0.14],
    [SHINL, 0.32], [SHINR, 0.48], [FOOTL, 0.55], [FOOTR, 0.55], [SPINE, -0.2], [CHEST, -0.14], [HEAD, -0.5]];
  function poseGlide(A, w, t, bank) {
    var fl = Math.sin(t * 9.5) * 0.045, fl2 = Math.sin(t * 7.3 + 1.7) * 0.04, i, c, v;
    for (i = 0; i < GLIDE_T.length; i++) { c = GLIDE_T[i][0]; v = GLIDE_T[i][1]; A[c] += (v - A[c]) * w; }
    A[ARML + 2] += (fl - bank * 0.3) * w; A[ARMR + 2] += (fl2 - bank * 0.3) * w;      // wind buffeting; the inside arm dips into a turn
    A[LEGL] += fl2 * w; A[LEGR] -= fl * w; A[SPINE + 2] += -0.18 * bank * w; A[HEAD + 2] += 0.22 * bank * w;
    A[ROOTP + 1] *= 1 - w;
  }
  // dodge roll: tight tuck (the tumble itself is a whole-body rotation applied in update())
  function poseRoll(A, w) {
    KA.fill(0); crouch(KA, 1.05); KA[SPINE] = 0.6; KA[CHEST] = 0.45; KA[HEAD] = 0.5; KA[ROOTP + 1] += 6;
    KA[ARML] = -0.9; KA[ARML + 2] = -0.25; KA[FOREL] = -1.7; KA[ARMR] = -0.9; KA[ARMR + 2] = 0.25; KA[FORER] = -1.7; KA[HANDR] = 0.5;
    mix(A, KA, w);
  }
  // terrified flight: arms thrown up and flailing, head whipping round to look behind
  function poseFear(A, w, t, sd) {
    var a = t * 15 + sd;
    A[ARML] += (-2.35 + 0.45 * sin(a) - A[ARML]) * w; A[ARML + 2] += (0.55 + 0.3 * sin(a * 0.77) - A[ARML + 2]) * w; A[FOREL] += (-0.9 + 0.5 * sin(a * 1.21) - A[FOREL]) * w;
    A[ARMR] += (-2.35 + 0.45 * sin(a + 2.1) - A[ARMR]) * w; A[ARMR + 2] += (-0.55 + 0.3 * sin(a * 0.83 + 1) - A[ARMR + 2]) * w; A[FORER] += (-0.9 + 0.5 * sin(a * 1.13 + 2) - A[FORER]) * w;
    A[HEAD + 1] += (0.75 * sin(t * 3.3 + sd) - A[HEAD + 1]) * w; A[HEAD] -= 0.15 * w; A[SPINE] -= 0.14 * w; A[CHEST + 2] += 0.08 * sin(a * 0.5) * w;
    A[EX + 2] *= 1 - w;
  }
  // rooted: feet pinned, body heaving against the hold in bursts
  function poseRoot(A, w, t, sd, legW) {
    var b = t * 4.2 + sd, heave = max(0, sin(b)), hv = heave * heave;
    crouch(A, (0.14 + 0.16 * hv) * w, legW); shift(A, 3.5 * hv * w, 2 * sin(b * 0.5) * w, legW);
    A[SPINE] += (0.18 + 0.2 * hv) * w; A[CHEST + 1] += 0.3 * sin(b * 0.5) * w; A[SPINE + 2] += 0.08 * sin(b * 0.5 + 1) * w; A[HEAD] += (0.25 - 0.3 * hv) * w;
    A[ARML] += 0.3 * hv * w; A[ARMR] += 0.3 * hv * w; A[ARML + 2] += 0.2 * hv * w; A[ARMR + 2] -= 0.2 * hv * w;
  }
  function poseVictory(cls, A, w, t, sd) {
    var p = 0.5 + 0.5 * sin(t * 5.5 + sd), L = cls === 'ranger';
    if (L) { A[ARML] += (-2.7 + 0.2 * p - A[ARML]) * w; A[ARML + 1] *= 1 - w; A[ARML + 2] += (0.3 - A[ARML + 2]) * w; A[FOREL] += (-0.3 - A[FOREL]) * w; A[HANDL + 1] *= 1 - w; }
    else { A[ARMR] += (-2.7 + 0.2 * p - A[ARMR]) * w; A[ARMR + 2] += (-0.3 - A[ARMR + 2]) * w; A[FORER] += (-0.3 - 0.15 * p - A[FORER]) * w; A[HANDR] += (0.6 - A[HANDR]) * w; A[WPN] *= 1 - w; A[WPN + 2] *= 1 - w; A[EX + 2] *= 1 - w;
      A[ARML] += (-0.5 - A[ARML]) * w * 0.7; A[FOREL] += (-1.7 - A[FOREL]) * w * 0.7; }
    A[SPINE] -= 0.14 * w; A[HEAD] -= 0.22 * w; A[ROOTP + 1] += 1.4 * p * w; A[EX + 1] = max(A[EX + 1], 0.6 * w * p);
  }

  // Foot planting (sagittal two-bone solve per leg): standing feet stay on the ground exactly where they were planted while the body lunges,
  // sinks or sways over them; when the pose wants a foot more than a few units away from its plant, that foot takes a quick lifted step.
  function plantFeet(ud, A, w, dt) {
    var pin = ud.pin, H = cd.hipH - 1, th = A[ROOT], hpz = A[ROOTP + 2] + H * sin(th), hpy = A[ROOTP + 1] + H * cos(th), ul = cd.ul, ll = cd.ll, base = th + A[HIPS];
    var s, o, LG, SH, FT, p1, p2, za, d, dz, dy, al, ga, lift, k, fw, on = w >= 0.98 && ud.pinOn;
    for (s = 0; s < 2; s++) {
      o = s * 3; LG = s ? LEGR : LEGL; SH = s ? SHINR : SHINL; FT = s ? FOOTR : FOOTL;
      p1 = base + A[LG]; p2 = p1 + A[SH]; za = hpz - ul * sin(p1) - ll * sin(p2); fw = p2 + A[FT];
      if (!on) { pin[o] = za; pin[o + 1] = 1; if (w <= 0) continue; }
      else if (pin[o + 1] < 1) { pin[o + 1] = min(1, pin[o + 1] + dt / 0.13); pin[o] = lerp(pin[o + 2], za, smooth(pin[o + 1])); }
      else if (abs(za - pin[o]) > 6.5 && pin[(1 - s) * 3 + 1] >= 1) { pin[o + 1] = 0; pin[o + 2] = pin[o]; }
      lift = pin[o + 1] < 1 ? sin(PI * pin[o + 1]) : 0;
      dz = pin[o] - hpz; dy = hpy - cd.fh - lift * 3.2; d = clamp(sqrt(dz * dz + dy * dy), abs(ul - ll) + 1, ul + ll - 0.06);
      al = Math.acos(clamp((ul * ul + d * d - ll * ll) / (2 * ul * d), -1, 1)); ga = Math.acos(clamp((ul * ul + ll * ll - d * d) / (2 * ul * ll), -1, 1));
      k = Math.atan2(-dz, dy) - al;          // thigh pitch in model space (knee forward)
      A[LG] += (k - base - A[LG]) * w; A[SH] += (PI - ga - A[SH]) * w;
      A[FT] += (clamp(fw, -0.15, 0.45) * 0.5 + 0.2 * lift - (k + PI - ga) - A[FT]) * w;
    }
    ud.pinOn = w >= 0.98;
  }
  function setAct(ud, act, ab) {
    var mid = (ud.act === 'attack' || ud.act === 'casti') && ud.actT < ud.mvDur * 0.7;   // interrupting a move in full swing: longer cross-fade
    ud.bd = !ud.init ? 0 : (act === 'attack' || act === 'casti') ? (mid ? 0.13 : 0.085) : act === 'dead' ? 0.1 : 0.16;
    ud.from.set(ud.last); ud.bt = 0; ud.actT = 0; ud.act = act; ud.ab = ab; ud.mvDur = 0.6;
    if (act === 'attack' || act === 'casti') ud.sinceAb = 0;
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
    var look = def.cls; cls = ANIM_AS[look] || look; model.name = 'char:' + look; model.add(root);   // cls = animation family from here on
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
    so = def.sock || SOCK[cls]; sock('weapon', n.weapon || n.bow, so[0], so[1], so[2]);
    model.userData.sockets = sk;
    model.userData.c3d = {
      def: def, cls: cls, look: look, cr: look !== cls, pcl: POSE_AS[look] || cls, wsK: 0, team: team ? 1 : 0, n: n, jn: jn, jb: jb, mats: mats, meshes: meshes, sprites: sprites, uFlash: uFlash,
      chainNodes: chainNodes, chainHip: chainHip, cloth: new Float32Array(def.chains.length * 6),
      from: new Float32Array(NCH), last: new Float32Array(NCH), bt: 1, bd: 0.12, act: 'none', actT: 0, lastAnimT: 0,
      raw: 'none', ab: null, mvDur: 0.6, hitOn: false, svx: 0, svy: 0, pjz: 0, vzE: 0, air: 0, wasAir: false, land: 0, rise: 0.5, fax: 1, faz: 0, flipH: 1, flipOn: false, flipF: 0, flipA: 0,
      twA: 0, twP: 0, pin: new Float32Array(6), pinOn: false, rollW: 0, sinceAb: 9, fear: 0, rootK: 0, vic: 0, ready: 1, php: 0, fx: 0, fvx: 0, fz: 0, fvz: 0, hdx: 0, hdz: 1, stag: 0, stagA: 1,
      yaw: 0, init: false, runW: 0, amp: 1, phase: 0, mf: 1, ms: 0, tw: 0, seed: (seedN++ * 2.399) % TAU, spin: 0, glow: 0, deadK: 0,
      fxCol: new THREE.Color(def.fxBase || 0xffffff).convertSRGBToLinear(), alpha: 1, transp: false, arrowOn: false, tint: new THREE.Color(def.fxBase || 0xffffff).convertSRGBToLinear(), dropped: false
    };
    model.userData.cls = look; model.userData.family = cls; model.userData.height = def.dims.hipH + 3 + def.dims.spine + def.dims.chest + def.dims.neck + 14;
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

    // ── action state: engine state → rig action. Attack / instant-cast moves play out their own follow-through and settle
    //    after the (short) engine lock ends, unless something else interrupts them.
    var ab = casting ? u.cast.ab : (u.animAb || null), raw = 'none', isHit = false;
    if (dead) raw = 'dead';
    else if (anim === 'stun') raw = 'stun';
    else if (anim === 'hit') isHit = animT < 0.4;
    else if (anim === 'attack') raw = animT <= (u.attackDur || 0.4) ? 'attack' : 'none';
    else if (casting) raw = 'cast';
    else if (anim === 'cast') raw = animT < 0.36 ? 'casti' : 'none';
    var hitTrig = isHit && (!ud.hitOn || animT < ud.lastAnimT - 0.03); ud.hitOn = isHit;
    var isMove = raw === 'attack' || raw === 'casti', dashing = !!(u.dash || u.dashing);
    var trig = raw !== ud.raw || (isMove && (animT < ud.lastAnimT - 0.03 || ab !== ud.ab));
    if (trig) {
      ud.raw = raw;
      if (raw !== 'none' || !((ud.act === 'attack' || ud.act === 'casti') && ud.actT < ud.mvDur)) setAct(ud, raw, ab);
    } else if (raw === 'none' && ud.act !== 'none' && ud.actT >= ud.mvDur) setAct(ud, 'none', ab);
    var act = ud.act;
    ud.lastAnimT = animT; ud.actT += dt;
    if (dashing && act === 'attack' && ud.ab === 'bull_rush' && ud.actT > 0.25) ud.actT = 0.25;
    else if (ud.cr && dashing && act === 'attack' && CR_HOLD[ud.ab] && ud.actT > CR_HOLD[ud.ab]) ud.actT = CR_HOLD[ud.ab];     // hold the shoulder-charge for as long as the rush lasts
    var acting = raw === 'attack' || raw === 'cast' || raw === 'casti';

    // ── facing (sim angle; model.rotation.y = π/2 − yaw)
    var yawT = ud.yaw;
    if (ud.flipOn) yawT = ud.yaw;
    else if (!dead && act !== 'stun') {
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
      if (ud.wsK > 0) ud.phase -= dt * speed / (4 * (cd.ul + cd.ll) * sin(cs.stride * amp) * 0.92) * TAU * 0.24 * ud.wsK;   // Wildstride: longer strides, not faster ones
      if (ud.phase > TAU * 64) ud.phase -= TAU * 64;
    }
    ud.arrowOn = false;
    // velocity changes → lean into acceleration / braking / turns (ud.sv* is a lagged copy of the velocity)
    k = ud.init ? 1 - Math.exp(-dt * 6.5) : 1; ud.svx += (vx - ud.svx) * k; ud.svy += (vy - ud.svy) * k;
    var dvx = clamp((vx - ud.svx) / 230, -1.3, 1.3), dvy = clamp((vy - ud.svy) / 230, -1.3, 1.3), leanF = dvx * cy + dvy * sy, leanS = dvx * sy - dvy * cy;
    // airborne / landing / dodge roll / vault flip
    var jz = u.jz || 0, vz = u.vz || (dt > 0 ? (jz - ud.pjz) / dt : ud.vzE); ud.pjz = jz; ud.vzE = vz;
    var inAir = jz > 2 && !dead;
    ud.air = clamp(ud.air + (inAir ? dt : -dt) / 0.09, 0, 1);
    if (ud.wasAir && jz <= 0.5 && !dead) ud.land = 1;
    ud.wasAir = jz > 0.5; ud.land = max(0, ud.land - dt / 0.3);
    ud.rise += (sat(0.5 + vz / 360) - ud.rise) * min(1, dt * 14);
    var rolling = u.rollT > 0 && u.rollDur > 0 && !dead, flipA = 0, rp;
    if (rolling) {
      rp = 1 - u.rollT / u.rollDur; w = (u.rollYaw || 0) - ud.yaw;
      ud.fax = cos(w); ud.faz = sin(w); flipA = TAU * (rp * (1.3 - 0.3 * rp)); ud.flipH = 0.5; ud.flipOn = false; ud.flipF = 0;
    } else if (cls === 'ranger' && ud.ab === 'vault' && jz > 0.5 && !dead && ud.sinceAb < 1.6) {
      w = Math.asin(sat(jz / 46)) / PI; w = vz >= 0 && ud.flipF < 0.5 ? w : 1 - w; if (w > ud.flipF) ud.flipF = w;
      ud.fax = 1; ud.faz = 0; flipA = -TAU * smooth(ud.flipF * 1.04); ud.flipH = 1; ud.flipOn = true;
    } else { ud.flipOn = false; ud.flipF = 0; }
    ud.rollW = clamp(ud.rollW + (rolling ? dt : -dt) / 0.08, 0, 1);
    ud.sinceAb += dt;
    // crowd-control / mood weights
    var ccs = u.ccs, S = G.state;
    ud.fear = clamp(ud.fear + ((ccs && ccs.fear && !dead) ? dt : -dt) / 0.2, 0, 1);
    ud.rootK = clamp(ud.rootK + ((ccs && ccs.root && !dead && act !== 'stun') ? dt : -dt) / 0.25, 0, 1);
    if (ud.look === 'grovekeeper') { w = 0; if (u.auras && !dead) for (i = 0; i < u.auras.length; i++) if (u.auras[i].id === 'wildstride') w = 1; ud.wsK = clamp(ud.wsK + (w ? dt : -dt) / 0.22, 0, 1); }
    ud.vic = clamp(ud.vic + ((S && S.sim === 'over' && S.winner === u.team && !dead && !preview) ? dt : -dt) / 0.4, 0, 1);
    w = (preview || acting || act !== 'none' || (u.target && u.target.alive !== false) || (opts && opts.ready)) ? 1 : 0;
    ud.ready = ud.init ? clamp(ud.ready + (w ? dt * 5 : -dt * 1.4), 0, 1) : w;
    // damage → flinch impulse (a damped spring layered over everything) + stagger for big hits
    var hp = u.hp, big = 0, hb, ha;
    if (typeof hp === 'number') { if (ud.php > hp && u.maxHp > 0) { big = (ud.php - hp) / u.maxHp; if (big < 0.025) big = 0; } ud.php = hp; }
    else if (hitTrig) big = 0.05;
    if (hitTrig && big === 0 && ud.stag <= 0) big = 0.04;
    if (big > 0 && !dead && ud.init) {
      var held = u.ccs && (u.ccs.stun || u.ccs.incap);      // held in place: a small shudder only, never the off-balance stagger
      k = clamp(big * 42, 1.6, 5) * (held ? 0.3 : 1); hb = u.lastHitBy; w = 0; ha = 1;
      if (hb && hb !== u && typeof hb.x === 'number') { ha = Math.atan2(hb.y - (u.y || 0), hb.x - (u.x || 0)) - ud.yaw; w = sin(-ha); ha = cos(ha); }
      ud.fvx -= k * ha; ud.fvz += k * w; ud.hdx = w; ud.hdz = ha;
      if (ud.stag <= 0.5 && !held) { ud.stag = 1; ud.stagA = clamp(big / 0.09, 0.4, 1.35); }
    }
    for (i = dt > 0.02 ? 2 : 1, k = dt / i; i > 0; i--) {
      ud.fvx += (-ud.fx * 130 - ud.fvx * 13) * k; ud.fx += ud.fvx * k;
      ud.fvz += (-ud.fz * 130 - ud.fvz * 13) * k; ud.fz += ud.fvz * k;
    }
    ud.stag = max(0, ud.stag - dt / (0.34 + 0.2 * ud.stagA));

    // ── pose
    poseIdle(ud.pcl, P, t, ud);
    if (runW > 0) { poseRun(ud.pcl, R, ud.phase, ud.mf, ud.ms, amp, ud.tw); mix(P, R, runW); }
    if (ud.cr) crPosture(ud.look, P, t, ud, runW, amp, speed);
    if (ud.fear > 0) poseFear(P, smooth(ud.fear), t, ud.seed);
    if (ud.vic > 0 && act === 'none') poseVictory(cls, P, smooth(ud.vic) * legW, t, ud.seed);
    MVYAW = 0;
    switch (act) {
      case 'attack': case 'casti': ud.mvDur = ud.cr ? mvCreature(ud.look, cls, P, act, ud.ab, ud.actT, legW, ud) : (MOVES[cls] || mvVanguard)(P, act, ud.ab, ud.actT, legW, ud); break;
      case 'cast': if (ud.cr && crCastHold(ud.look, P, u.cast ? u.cast.ab : ud.ab, u.cast && u.cast.dur > 0 ? sat(u.cast.t / u.cast.dur) : 1, u.cast ? u.cast.t || 0 : 1, legW, t, ud)) break;
        actCastHold(cls, P, u.cast ? u.cast.ab : ud.ab, u.cast && u.cast.dur > 0 ? sat(u.cast.t / u.cast.dur) : 1, u.cast ? u.cast.t || 0 : 1, legW, t, ud); break;
      case 'stun': actStun(cls, P, t, ud, !!(ccs && ccs.incap && !ccs.stun)); break;
      case 'dead': if (ud.cr) actDead(CR_DEATH[ud.look] || cls, P, animT * (CR_DEATH_RATE[ud.look] || 1), ud); else actDead(cls, P, animT, ud); break;
    }
    if (ud.rootK > 0 && act !== 'dead' && act !== 'stun') poseRoot(P, smooth(ud.rootK) * (act === 'none' ? 1 : 0.35), t, ud.seed, legW);
    if (ud.air > 0 && act !== 'dead') poseAir(P, smooth(ud.air), ud.rise, act === 'none' ? 1 : 0.25, ud.flipOn ? sin(sat(ud.flipF) * PI) : 0);
    // drop-in glide: dive head-first, bank into turns, then flare upright over the last couple of hundred units before touchdown
    ud.glW = clamp((ud.glW || 0) + ((u.glide > 0 && jz > 0.5 && !dead) ? dt / 0.45 : -dt / 0.32), 0, 1);
    var glP = 0, glB = 0;
    if (ud.glW > 0) {
      var glFl = smooth(sat((jz - 30) / 300)), glG = smooth(ud.glW) * (0.12 + 0.88 * glFl), glS = (vx * cy + vy * sy) / 600, glL = (vx * sy - vy * cy) / 600;
      ud.glB = (ud.glB || 0) + (clamp(glL, -1, 1) - (ud.glB || 0)) * min(1, dt * 3.5);
      ud.glS = (ud.glS || 0) + (clamp(glS, -0.6, 1) - (ud.glS || 0)) * min(1, dt * 3);
      poseGlide(P, glG, t, ud.glB);
      glP = (0.92 + 0.3 * ud.glS) * glG; glB = 0.62 * ud.glB * glG;
    } else { ud.glB = 0; ud.glS = 0; }
    if (ud.rollW > 0) poseRoll(P, smooth(ud.rollW));
    if (ud.bt < ud.bd) {
      ud.bt += dt; w = smooth(ud.bt / ud.bd);
      if (w < 1) { var fr = ud.from; for (i = 0; i < NCH; i++) P[i] = fr[i] + (P[i] - fr[i]) * w; }
    }
    ud.last.set(P);
    // additive layers (kept out of the cross-fade snapshot so they never double up)
    var live = act === 'dead' ? 0 : 1, fxp = ud.fx, fzp = ud.fz;
    if (live) {
      w = act === 'stun' ? 0.3 : 1;
      P[ROOT] += 0.15 * leanF * w * (1 - ud.glW) + glP; P[ROOT + 2] -= 0.13 * leanS * w * (1 - ud.glW) + glB; P[SPINE] += 0.05 * leanF * w; P[HEAD] -= 0.08 * leanF * w;
      if (ud.land > 0) { k = sin(PI * Math.pow(1 - ud.land, 0.55)); crouch(P, 0.42 * k, 1); P[SPINE] += 0.2 * k; P[HEAD] -= 0.12 * k; P[ARML + 2] += 0.2 * k; P[ARMR + 2] -= 0.2 * k; }
      if (ud.stag > 0) {      // stagger: knocked off balance away from the blow, arms thrown out, then recovered
        k = 1 - ud.stag; k = (k < 0.25 ? eOut(k / 0.25) : 1 - smooth((k - 0.25) / 0.75)) * ud.stagA;
        crouch(P, 0.16 * k, legW); shift(P, -5 * k * ud.hdz, -4 * k * ud.hdx, legW);
        P[ARML + 2] += 0.32 * k; P[ARMR + 2] -= 0.28 * k; P[ARML] += 0.2 * k * ud.hdz; P[ARMR] += 0.12 * k * ud.hdz; P[CHEST + 1] += 0.22 * k * (ud.hdx || 0.6); P[EX + 2] *= 1 - 0.5 * sat(k);
      }
    }
    P[ROOT] += 0.22 * fxp; P[SPINE] += 0.5 * fxp; P[CHEST] += 0.3 * fxp; P[HEAD] += -0.45 * fxp - 0.035 * ud.fvx;      // the head whips late
    P[ROOT + 2] += 0.2 * fzp; P[SPINE + 2] += 0.45 * fzp; P[HEAD + 2] += -0.3 * fzp - 0.03 * ud.fvz;

    plantFeet(ud, P, legW * (1 - smooth(ud.air)) * (1 - ud.rollW) * live * (ud.flipA !== 0 ? 0 : 1), dt);

    // ── apply to the rig
    n.root.position.set(P[ROOTP], P[ROOTP + 1], P[ROOTP + 2]);
    for (i = 0; i < JOINTS.length; i++) {
      node = ud.jn[i]; if (!node) continue; jb = ud.jb[i]; k = JOINTS[i][1];
      node.rotation.set(jb[0] + P[k], jb[1] + P[k + 1], jb[2] + P[k + 2]);
    }
    // whole-body spins that pass through 360° live outside the pose channels: the sweep pirouette (yaw) and the roll / backflip (tumble about the body's centre)
    if (act === 'attack' && MVYAW !== 0) ud.twA = MVYAW;
    else if (ud.twA !== 0) { ud.twA -= Math.round(ud.twA / TAU) * TAU; ud.twA *= Math.exp(-dt * 16); if (abs(ud.twA) < 0.002) ud.twA = 0; }
    if (ud.twA !== 0) n.root.rotation.y += ud.twA;
    if (flipA !== 0) ud.flipA = flipA;
    else if (ud.flipA !== 0) { ud.flipA -= Math.round(ud.flipA / TAU) * TAU; ud.flipA *= Math.exp(-dt * 16); if (abs(ud.flipA) < 0.002) ud.flipA = 0; }
    if (ud.flipA !== 0) {
      k = cd.hipH * 0.95;      // pivot = the pelvis (root-local), so a tucked body tumbles in place
      _ax.set(ud.fax, 0, ud.faz); _q1.setFromAxisAngle(_ax, ud.flipA); n.root.quaternion.premultiply(_q1);
      _t.set(0, k, 0).applyQuaternion(_q1); n.root.position.x -= _t.x; n.root.position.y += k - _t.y; n.root.position.z -= _t.z;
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
    if (n.lantern) {   // Grovekeeper: the staff lantern always hangs with gravity (lagging a little), leaves and pollen drift round the body
      n.weapon.getWorldQuaternion(_q1); _t.set(0, -1, 0).applyQuaternion(_q1.invert()); _q2.setFromUnitVectors(_DOWN, _t);
      if (deadK > 0) _q2.slerp(_q3.set(0, 0, 0, 1), deadK);
      if (!ud.init) n.lantern.quaternion.copy(_q2); else n.lantern.quaternion.slerp(_q2, 1 - Math.exp(-dt * 11));
      for (i = 0; i < 2; i++) {
        node = n['drift' + i]; k = max(0.001, life * (1 - 0.5 * ud.rollW));
        node.rotation.set(0.05 * sin(t * 0.5 + i * 2 + ud.seed), (i ? -0.34 : 0.46) * t + ud.seed + i * 2.2 + glow * 0.8 * (i ? -1 : 1), 0.06 * cos(t * 0.43 + i + ud.seed));
        node.position.y = sin(t * 0.7 + i * 2.4 + ud.seed) * 2.6 - P[ROOTP + 1] * 0.7; node.scale.set(k, k, k);
      }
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
    k = dt > 0 ? clamp((ud.twA - ud.twP) / dt, -14, 14) : 0; if (abs(ud.twA - ud.twP) > 3) k = 0; ud.twP = ud.twA;
    updateCloth(ud, P, dt, t, clamp(f / 230, -1.2, 1.4) * (moving ? 1 : 0.3), clamp(s / 230, -1.2, 1.2) * (moving ? 1 : 0.3), yawRate - k, runW, dead, ud.phase);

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

  G.Chars3D = { create: create, update: update, dispose: dispose, stats: stats, looks: LOOKS, family: function (id) { return ANIM_AS[id] || (BUILD[id] ? id : 'vanguard'); } };
})();
