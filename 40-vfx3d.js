/* 40-vfx3d.js — G.Vfx : 3D spell effects, particles, projectiles, aura visuals, ground rings, combat text.
   three.js r148, classic script. See CONTRACT3D.md.
   Rendering budget: 2 THREE.Points (additive + normal) and a handful of InstancedMesh batches (one draw call per
   effect *shape*, however many instances) + one dynamic ribbon mesh  →  ≈ 14 draw calls at peak.
   Coordinates: sim (x, y) → three (x, height, z = y). Everything below that says (x, h, z) is three-space. */
(function () {
  'use strict';
  var G = window.G = window.G || {};
  var THREE = window.THREE;
  var V = G.Vfx = {};
  var TAU = Math.PI * 2, PI = Math.PI;
  var rnd = Math.random, sin = Math.sin, cos = Math.cos, sqrt = Math.sqrt, min = Math.min, max = Math.max, abs = Math.abs;

  var scene = null, camera = null, renderer = null, root = null, ready = false;
  var now = 0, frame = 0;
  var U_TIME = { value: 0 };
  var playerX = 0, playerZ = 0, havePlayer = false, playerTeam = 0;
  // multi-level maps: ground height (three.js Y) at sim (x, y). 0 everywhere when the core has no height field.
  function gh(x, y) { return G.groundH ? G.groundH(x, y) : 0; }
  // GB = ground height of the event being emitted. It is non-zero ONLY inside V.emit(): there every effect height is
  // written relative to it (spawn/glow/beam/… add it), and uy(u) returns the unit's height above it. At update time GB is 0
  // and all heights are absolute.
  var GB = 0;
  function at(x, z) { GB = gh(x, z); }

  /* ------------------------------------------------------------------ colours */
  var colCache = {};
  function col(h) {
    if (h && typeof h === 'object') return h;
    var c = colCache[h];
    if (c) return c;
    var s = typeof h === 'string' ? h.replace('#', '') : 'ffffff';
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    var n = parseInt(s, 16); if (!(n >= 0)) n = 0xffffff;
    c = colCache[h] = { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
    return c;
  }
  function rgb(r, g, b) { return { r: r, g: g, b: b }; }
  var WHITE = rgb(1, 1, 1), STEEL = rgb(0.74, 0.8, 0.9), BLOODC = rgb(1, 0.1, 0.08), FIRE = rgb(1, 0.48, 0.14),
    FROST = rgb(0.5, 0.83, 1), ICEW = rgb(0.8, 0.94, 1), ARCANE = rgb(0.72, 0.42, 1), HOLY = rgb(1, 0.86, 0.42),
    SHADOW = rgb(0.5, 0.36, 1), NATURE = rgb(0.45, 0.9, 0.36), VENOM = rgb(0.5, 1, 0.2), YELLOW = rgb(1, 0.9, 0.25),
    AMBER = rgb(1, 0.66, 0.12), TAN = rgb(0.85, 0.78, 0.64), GOLD = rgb(1, 0.8, 0.3), DARK = rgb(0.02, 0.015, 0.01),
    DUSTC = rgb(0.5, 0.41, 0.3), SOUL = rgb(0.75, 0.9, 1), LILAC = rgb(0.8, 0.6, 1), LIME = rgb(0.6, 1, 0.45),
    VIOLET = rgb(0.553, 0.42, 1), FEL = rgb(0.608, 0.886, 0.29), UMBRA = rgb(0.07, 0.03, 0.16), FELHOT = rgb(0.85, 1, 0.6);
  var SCHOOL_FALLBACK = { fel: '#9be24a', shadow: '#8d6bff' };
  function teamCol(team) { return col((G.TEAM_COLORS && G.TEAM_COLORS[team]) || (team ? '#ff5a4a' : '#4aa3ff')); }
  function abCol(ab) {
    var a = G.ABILITIES && G.ABILITIES[ab];
    if (a) return col(a.color || (G.SCHOOLS && G.SCHOOLS[a.school]) || SCHOOL_FALLBACK[a.school] || '#ffffff');
    return TAN;
  }
  function abSchool(ab) { var a = G.ABILITIES && G.ABILITIES[ab]; return (a && a.school) || 'physical'; }
  function hash(x) { var s = sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function outCubic(k) { k = 1 - k; return 1 - k * k * k; }
  function outBack(k) { var c = 1.70158; k -= 1; return 1 + (c + 1) * k * k * k + c * k * k; }
  function smooth(a, b, x) { x = clamp01((x - a) / (b - a)); return x * x * (3 - 2 * x); }

  /* ------------------------------------------------------------------ procedural textures */
  function mkCanvas(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function tex(c, mip) {
    var t = new THREE.CanvasTexture(c);
    t.flipY = false; t.generateMipmaps = !!mip;
    t.minFilter = mip ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  }
  function radial(ctx, r, stops) {
    var g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
    for (var i = 0; i < stops.length; i += 2) g.addColorStop(stops[i], 'rgba(255,255,255,' + stops[i + 1] + ')');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
  }
  function glowStroke(ctx, lw, a, path) {     // soft underlay + crisp line
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,' + (a * 0.12) + ')'; ctx.lineWidth = lw * 4.2; ctx.beginPath(); path(ctx); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,' + (a * 0.3) + ')'; ctx.lineWidth = lw * 2.2; ctx.beginPath(); path(ctx); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,' + a + ')'; ctx.lineWidth = lw; ctx.beginPath(); path(ctx); ctx.stroke();
  }
  function runeGlyph(ctx, k, s) {             // angular invented glyphs, drawn into a path (unit ≈ s)
    switch (k % 6) {
      case 0: ctx.moveTo(0, -s); ctx.lineTo(0, s); ctx.moveTo(0, -s * 0.5); ctx.lineTo(s * 0.6, 0); ctx.lineTo(0, s * 0.5); break;
      case 1: ctx.moveTo(-s * 0.5, -s); ctx.lineTo(s * 0.5, 0); ctx.lineTo(-s * 0.5, s); ctx.moveTo(s * 0.5, -s); ctx.lineTo(s * 0.5, -s * 0.4); break;
      case 2: ctx.moveTo(0, -s); ctx.lineTo(s * 0.6, -s * 0.3); ctx.lineTo(-s * 0.6, s * 0.3); ctx.lineTo(0, s); break;
      case 3: ctx.moveTo(-s * 0.5, s); ctx.lineTo(0, -s); ctx.lineTo(s * 0.5, s); ctx.moveTo(-s * 0.25, s * 0.15); ctx.lineTo(s * 0.25, s * 0.15); break;
      case 4: ctx.moveTo(0, -s); ctx.lineTo(0, s); ctx.moveTo(-s * 0.55, -s * 0.45); ctx.lineTo(0, 0); ctx.lineTo(s * 0.55, -s * 0.45); break;
      default: ctx.moveTo(-s * 0.5, -s); ctx.lineTo(s * 0.5, -s); ctx.lineTo(-s * 0.5, s); ctx.lineTo(s * 0.5, s); break;
    }
  }

  var SPR = { glow: 0, flare: 1, smoke: 2, shard: 3, ring: 4, petal: 5, streak: 6, rune: 7, link: 8, star: 9, flame: 10, drop: 11, plus: 12, rune2: 13, flake: 14, chip: 15,
    spark: 16, ember: 17, smoke2: 18, splinter: 19, leaf: 20, rune3: 21, rock: 22, wisp: 23 };
  function buildSpriteAtlas() {
    // 4 x 8 cells of 256 px; every sprite is authored in a ±64 unit box (K scales it up), so strokes are 2x sharper than the
    // unit sizes suggest. Cells are clipped 2 px inside their border so mip levels never bleed into a neighbour.
    var S = 256, K = S / 128, c = mkCanvas(S * 4, S * 8), ctx = c.getContext('2d'), i, a, g;
    function cell(n, fn) {
      ctx.save(); ctx.beginPath(); ctx.rect((n % 4) * S + 2, Math.floor(n / 4) * S + 2, S - 4, S - 4); ctx.clip();
      ctx.translate((n % 4) * S + S / 2, Math.floor(n / 4) * S + S / 2); ctx.scale(K, K); fn(); ctx.restore();
    }
    function mask(r0, r1) {                         // radial alpha mask over the whole cell (soft outer edge)
      ctx.globalCompositeOperation = 'destination-in';
      var m = ctx.createRadialGradient(0, 0, r0, 0, 0, r1); m.addColorStop(0, 'rgba(0,0,0,1)'); m.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = m; ctx.fillRect(-64, -64, 128, 128); ctx.globalCompositeOperation = 'source-over';
    }
    function spike(ang, L, w, a0) {
      ctx.save(); ctx.rotate(ang);
      var q = ctx.createLinearGradient(0, 0, L, 0); q.addColorStop(0, 'rgba(255,255,255,' + a0 + ')'); q.addColorStop(0.3, 'rgba(255,255,255,' + a0 * 0.5 + ')'); q.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = q; ctx.beginPath(); ctx.moveTo(0, -w); ctx.quadraticCurveTo(L * 0.25, -w * 0.3, L, 0); ctx.quadraticCurveTo(L * 0.25, w * 0.3, 0, w); ctx.fill(); ctx.restore();
    }
    function smokeCell(seed, n, wisps) {
      for (i = 0; i < n; i++) {
        var an = hash(i * 1.7 + seed) * TAU, rr = i < 3 ? 0 : 8 + hash(i + seed) * 30, pr = 8 + hash(i + 9 + seed) * 17;
        ctx.save(); ctx.translate(cos(an) * rr, sin(an) * rr);
        var sh = 178 + Math.round(hash(i + 3 + seed) * 77 - (sin(an) * rr) * 1.5); sh = max(95, min(255, sh));
        g = ctx.createRadialGradient(-pr * 0.2, -pr * 0.25, 0, 0, 0, pr);
        g.addColorStop(0, 'rgba(' + sh + ',' + sh + ',' + sh + ',0.36)'); g.addColorStop(0.55, 'rgba(' + sh + ',' + sh + ',' + sh + ',0.17)'); g.addColorStop(1, 'rgba(' + sh + ',' + sh + ',' + sh + ',0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, pr, 0, TAU); ctx.fill(); ctx.restore();
      }
      ctx.globalCompositeOperation = 'destination-out';      // carve pockets so the puff has internal structure
      for (i = 0; i < wisps; i++) {
        var a1 = hash(i * 3.3 + seed + 20) * TAU, r1 = 12 + hash(i + seed + 31) * 32, p1 = 5 + hash(i + seed + 40) * 9;
        ctx.save(); ctx.translate(cos(a1) * r1, sin(a1) * r1); ctx.rotate(a1); ctx.scale(1.8, 0.7);
        g = ctx.createRadialGradient(0, 0, 0, 0, 0, p1 * 1.3); g.addColorStop(0, 'rgba(0,0,0,0.3)'); g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, p1 * 1.3, 0, TAU); ctx.fill(); ctx.restore();
      }
      ctx.globalCompositeOperation = 'source-over'; ctx.lineCap = 'round';
      for (i = 0; i < 9; i++) {                               // curling highlights
        var a2 = hash(i * 5.1 + seed + 50) * TAU, r2 = 9 + hash(i + seed + 60) * 22;
        ctx.strokeStyle = 'rgba(235,235,235,' + (0.025 + hash(i + seed + 70) * 0.035) + ')'; ctx.lineWidth = 5 + hash(i + seed + 80) * 7;
        ctx.beginPath(); ctx.arc(cos(a2) * r2 * 0.6, sin(a2) * r2 * 0.6, r2 * 0.75, a2, a2 + 1.1 + hash(i + seed + 90) * 1.5); ctx.stroke();
      }
      mask(40, 62);
    }
    function poly(pts, fill) { ctx.fillStyle = fill; ctx.beginPath(); for (var q = 0; q < pts.length; q += 2) ctx.lineTo(pts[q], pts[q + 1]); ctx.closePath(); ctx.fill(); }
    function gline(x0, y0, x1, y1, lw, al) { ctx.strokeStyle = 'rgba(255,255,255,' + al + ')'; ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); }

    // 0 glow: tight hot core, long soft skirt
    cell(0, function () { radial(ctx, 62, [0, 1, 0.07, 0.92, 0.16, 0.56, 0.3, 0.25, 0.5, 0.09, 0.75, 0.022, 1, 0]); });
    // 1 flare: 4 long + 4 short needle rays, pinpoint core
    cell(1, function () {
      radial(ctx, 58, [0, 0.5, 0.2, 0.16, 0.55, 0.035, 1, 0]);
      for (i = 0; i < 4; i++) { spike(i * PI / 2, 61, 3.6, 1); spike(i * PI / 2 + PI / 4, 30, 2.4, 0.75); }
      for (i = 0; i < 8; i++) spike(i * PI / 4 + PI / 8, 16, 1.5, 0.5);
      radial(ctx, 13, [0, 1, 0.45, 0.85, 1, 0]);
    });
    cell(2, function () { smokeCell(0, 44, 11); });
    // 3 shard: faceted crystal sliver
    cell(3, function () {
      poly([-6, -52, 26, -8, 10, 50, -24, 14], 'rgba(205,205,205,0.9)');
      poly([-6, -52, 26, -8, 2, -2], 'rgba(255,255,255,1)');
      poly([-6, -52, 2, -2, -24, 14], 'rgba(170,170,170,0.92)');
      poly([2, -2, 26, -8, 10, 50], 'rgba(225,225,225,0.95)');
      poly([2, -2, 10, 50, -24, 14], 'rgba(135,135,135,0.88)');
      gline(-6, -52, 2, -2, 1.6, 0.95); gline(2, -2, 10, 50, 1.4, 0.8); gline(2, -2, 26, -8, 1.2, 0.7); gline(2, -2, -24, 14, 1.2, 0.6);
      ctx.strokeStyle = 'rgba(255,255,255,0.95)'; ctx.lineWidth = 1.6; ctx.lineJoin = 'miter'; ctx.beginPath(); ctx.moveTo(-6, -52); ctx.lineTo(26, -8); ctx.lineTo(10, 50); ctx.lineTo(-24, 14); ctx.closePath(); ctx.stroke();
      poly([-2, -40, 6, -22, 0, -14], 'rgba(255,255,255,0.9)');
    });
    cell(4, function () {
      glowStroke(ctx, 3.4, 1, function (x) { x.arc(0, 0, 44, 0, TAU); }); radial(ctx, 42, [0, 0.0, 0.7, 0.04, 1, 0.2]);
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 2.2; ctx.lineCap = 'round'; ctx.beginPath(); ctx.arc(0, 0, 36, -2.5, -1.7); ctx.stroke();
    });
    // 5 petal with midrib + veins
    cell(5, function () {
      g = ctx.createLinearGradient(-40, -10, 44, 10); g.addColorStop(0, 'rgba(165,165,165,1)'); g.addColorStop(0.6, 'rgba(235,235,235,1)'); g.addColorStop(1, 'rgba(255,255,255,1)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(-48, 0); ctx.bezierCurveTo(-26, -30, 22, -32, 50, 0); ctx.bezierCurveTo(22, 30, -26, 28, -48, 0); ctx.fill();
      g = ctx.createLinearGradient(0, 0, 0, 26); g.addColorStop(0, 'rgba(0,0,0,0.0)'); g.addColorStop(1, 'rgba(0,0,0,0.28)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(-48, 0); ctx.lineTo(50, 0); ctx.bezierCurveTo(22, 30, -26, 28, -48, 0); ctx.fill();
      ctx.strokeStyle = 'rgba(110,110,110,0.85)'; ctx.lineWidth = 1.5; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(-44, 0); ctx.lineTo(46, 0);
      for (i = 0; i < 5; i++) { var vx = -28 + i * 14; ctx.moveTo(vx, 0); ctx.lineTo(vx + 11, -13 + abs(i - 2) * 3); ctx.moveTo(vx, 0); ctx.lineTo(vx + 11, 12 - abs(i - 2) * 3); }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(-40, -5); ctx.bezierCurveTo(-22, -26, 18, -28, 44, -3); ctx.stroke();
    });
    cell(6, function () {
      ctx.save(); ctx.scale(1, 0.06); radial(ctx, 62, [0, 1, 0.3, 0.8, 1, 0]); ctx.restore();
      ctx.save(); ctx.scale(1, 0.2); radial(ctx, 52, [0, 0.34, 1, 0]); ctx.restore();
      ctx.save(); ctx.translate(18, 0); ctx.scale(1, 0.5); radial(ctx, 9, [0, 1, 1, 0]); ctx.restore();
    });
    cell(7, function () { glowStroke(ctx, 4.2, 1, function (x) { runeGlyph(x, 0, 38); x.moveTo(-26, -38); x.lineTo(-26, 38); x.moveTo(-34, -38); x.lineTo(-18, -38); x.moveTo(-34, 38); x.lineTo(-18, 38); }); radial(ctx, 5, [0, 1, 1, 0]); });
    cell(8, function () {
      glowStroke(ctx, 9, 1, function (x) { x.ellipse(0, 0, 26, 40, 0, 0, TAU); });
      ctx.strokeStyle = 'rgba(120,120,120,0.9)'; ctx.lineWidth = 2.6; ctx.beginPath(); ctx.ellipse(0, 0, 23, 37, 0, 0.4, 2.4); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,1)'; ctx.lineWidth = 2; ctx.lineCap = 'round'; ctx.beginPath(); ctx.ellipse(0, 0, 28.5, 42.5, 0, 3.5, 5.1); ctx.stroke();
    });
    cell(9, function () {
      radial(ctx, 56, [0, 0.5, 0.5, 0.12, 1, 0]);
      for (var half = 0; half < 2; half++) {
        ctx.fillStyle = half ? 'rgba(205,205,205,1)' : '#fff';
        for (i = 0; i < 5; i++) { a = -PI / 2 + i * TAU / 5; var a3 = a + (half ? 1 : -1) * PI / 5; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(cos(a) * 47, sin(a) * 47); ctx.lineTo(cos(a3) * 19, sin(a3) * 19); ctx.closePath(); ctx.fill(); }
      }
      radial(ctx, 10, [0, 1, 1, 0]);
    });
    // 10 flame: outer tongue + side lick + hot inner tongue
    cell(10, function () {
      g = ctx.createLinearGradient(0, 50, 0, -58); g.addColorStop(0, 'rgba(255,255,255,0.85)'); g.addColorStop(0.45, 'rgba(255,255,255,0.6)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(2, -58); ctx.bezierCurveTo(6, -24, 34, 0, 26, 30); ctx.bezierCurveTo(20, 52, -20, 52, -26, 30); ctx.bezierCurveTo(-34, 6, -10, -12, 2, -58); ctx.fill();
      ctx.beginPath(); ctx.moveTo(-20, -30); ctx.bezierCurveTo(-14, -8, -30, 6, -24, 28); ctx.bezierCurveTo(-8, 20, -10, -6, -20, -30); ctx.fill();
      g = ctx.createLinearGradient(0, 46, 0, -26); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.6, 'rgba(255,255,255,0.8)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(4, -26); ctx.bezierCurveTo(6, -6, 18, 10, 14, 30); ctx.bezierCurveTo(10, 44, -10, 44, -14, 30); ctx.bezierCurveTo(-18, 12, -2, 0, 4, -26); ctx.fill();
      ctx.translate(0, 26); radial(ctx, 26, [0, 0.9, 1, 0]);
    });
    // 11 droplet: shaded body, rim light, specular
    cell(11, function () {
      ctx.beginPath(); ctx.moveTo(0, -50); ctx.bezierCurveTo(6, -14, 28, 4, 24, 24); ctx.bezierCurveTo(20, 46, -20, 46, -24, 24); ctx.bezierCurveTo(-28, 4, -6, -14, 0, -50);
      g = ctx.createRadialGradient(-6, 14, 2, 0, 20, 32); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.7, 'rgba(215,215,215,1)'); g.addColorStop(1, 'rgba(140,140,140,1)');
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 1.6; ctx.lineCap = 'round'; ctx.beginPath(); ctx.arc(0, 22, 20, 0.3, 1.5); ctx.stroke();
      ctx.save(); ctx.translate(-9, 12); ctx.rotate(-0.5); ctx.scale(1, 1.7); radial(ctx, 5, [0, 1, 0.6, 0.9, 1, 0]); ctx.restore();
    });
    cell(12, function () { radial(ctx, 54, [0, 0.4, 1, 0]); glowStroke(ctx, 9, 1, function (x) { x.moveTo(0, -36); x.lineTo(0, 36); x.moveTo(-36, 0); x.lineTo(36, 0); }); gline(0, -34, 0, 34, 2.4, 1); gline(-34, 0, 34, 0, 2.4, 1); });
    cell(13, function () {
      glowStroke(ctx, 4.2, 1, function (x) { x.arc(0, 0, 44, 0.25, PI - 0.3); x.moveTo(40, -16); x.arc(0, 0, 44, -0.4, -PI + 0.55, true); });
      glowStroke(ctx, 4.2, 1, function (x) { runeGlyph(x, 3, 26); });
      ctx.globalCompositeOperation = 'destination-out'; ctx.strokeStyle = '#000'; ctx.lineWidth = 5; ctx.lineJoin = 'miter'; ctx.beginPath(); ctx.moveTo(-50, 30); ctx.lineTo(-12, 4); ctx.lineTo(6, 12); ctx.lineTo(52, -34); ctx.stroke();
      ctx.globalCompositeOperation = 'source-over';
    });
    // 14 snowflake: 6 arms, two tiers of barbs, hex heart
    cell(14, function () {
      glowStroke(ctx, 2.8, 1, function (x) {
        for (i = 0; i < 6; i++) {
          a = i * PI / 3; var cx = cos(a), sy = sin(a);
          x.moveTo(0, 0); x.lineTo(cx * 52, sy * 52);
          for (var tier = 0; tier < 3; tier++) { var rb = 18 + tier * 12, lb = 15 - tier * 4;
            x.moveTo(cx * rb, sy * rb); x.lineTo(cx * rb + cos(a + 1.05) * lb, sy * rb + sin(a + 1.05) * lb);
            x.moveTo(cx * rb, sy * rb); x.lineTo(cx * rb + cos(a - 1.05) * lb, sy * rb + sin(a - 1.05) * lb); }
          x.moveTo(cx * 10, sy * 10); x.lineTo(cos(a + PI / 3) * 10, sin(a + PI / 3) * 10);
        }
      });
      radial(ctx, 5, [0, 1, 1, 0]);
    });
    cell(15, function () {
      g = ctx.createLinearGradient(0, -22, 0, 22); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.5, 'rgba(225,225,225,1)'); g.addColorStop(0.52, 'rgba(180,180,180,1)'); g.addColorStop(1, 'rgba(150,150,150,1)');
      ctx.fillStyle = g; ctx.fillRect(-34, -20, 68, 40);
      ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.fillRect(-34, -20, 68, 2.5);
    });
    // 16 spark: pinpoint core with a long streak + short cross streak
    cell(16, function () {
      radial(ctx, 30, [0, 0.42, 0.4, 0.12, 1, 0]);
      spike(0, 60, 3.2, 1); spike(PI, 60, 3.2, 1); spike(PI / 2, 26, 2.2, 0.85); spike(-PI / 2, 26, 2.2, 0.85);
      radial(ctx, 11, [0, 1, 0.5, 0.9, 1, 0]);
    });
    // 17 ember: irregular glowing cinder
    cell(17, function () {
      radial(ctx, 58, [0, 0.4, 0.35, 0.16, 1, 0]);
      ctx.beginPath(); for (i = 0; i < 9; i++) { a = i * TAU / 9; var re = 17 + hash(i * 4.1) * 13; ctx.lineTo(cos(a) * re, sin(a) * re * 0.85); } ctx.closePath();
      g = ctx.createRadialGradient(-3, -3, 0, 0, 0, 30); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.55, 'rgba(255,255,255,0.92)'); g.addColorStop(1, 'rgba(255,255,255,0.45)');
      ctx.fillStyle = g; ctx.fill();
      ctx.globalCompositeOperation = 'destination-out'; ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-14, 6); ctx.lineTo(-2, 0); ctx.lineTo(4, 9); ctx.moveTo(2, -16); ctx.lineTo(8, -4); ctx.stroke(); ctx.globalCompositeOperation = 'source-over';
    });
    cell(18, function () { ctx.rotate(2.1); ctx.scale(1.08, 0.86); smokeCell(137, 38, 15); });
    // 19 splinter: long thin faceted needle
    cell(19, function () {
      poly([-4, -58, 9, -6, 3, 56, -9, 4], 'rgba(200,200,200,0.92)');
      poly([-4, -58, 9, -6, 0, 0], 'rgba(255,255,255,1)'); poly([0, 0, 9, -6, 3, 56], 'rgba(230,230,230,0.95)'); poly([0, 0, 3, 56, -9, 4], 'rgba(140,140,140,0.9)');
      gline(-4, -58, 0, 0, 1.3, 0.95); gline(0, 0, 3, 56, 1.1, 0.75);
    });
    // 20 leaf: serrated blade, stem, veins
    cell(20, function () {
      ctx.beginPath(); ctx.moveTo(-50, 2);
      for (i = 0; i <= 8; i++) { var lx = -44 + i * 11.5, lw_ = sin((i + 0.6) / 9.2 * PI) * 25; ctx.lineTo(lx, -lw_); ctx.lineTo(lx + 6, -lw_ + 5); }
      ctx.lineTo(54, 0);
      for (i = 8; i >= 0; i--) { var lx2 = -44 + i * 11.5, lw2 = sin((i + 0.6) / 9.2 * PI) * 23; ctx.lineTo(lx2 + 6, lw2 - 5); ctx.lineTo(lx2, lw2); }
      ctx.closePath();
      g = ctx.createLinearGradient(0, -26, 0, 26); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.5, 'rgba(225,225,225,1)'); g.addColorStop(0.51, 'rgba(180,180,180,1)'); g.addColorStop(1, 'rgba(150,150,150,1)');
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = 'rgba(95,95,95,0.9)'; ctx.lineWidth = 1.5; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(-58, 3); ctx.lineTo(50, 0);
      for (i = 0; i < 6; i++) { var sx = -34 + i * 13; ctx.moveTo(sx, 0.5); ctx.lineTo(sx + 12, -15 + abs(i - 2.5) * 3); ctx.moveTo(sx, 0.5); ctx.lineTo(sx + 12, 14 - abs(i - 2.5) * 3); }
      ctx.stroke();
    });
    // 21 rune3: ringed sigil
    cell(21, function () {
      glowStroke(ctx, 3.2, 1, function (x) { x.arc(0, 0, 46, 0, TAU); });
      glowStroke(ctx, 3.6, 1, function (x) { runeGlyph(x, 4, 28); x.moveTo(-22, 22); x.lineTo(22, 22); });
      for (i = 0; i < 4; i++) { a = i * PI / 2 + PI / 4; ctx.save(); ctx.translate(cos(a) * 46, sin(a) * 46); radial(ctx, 5.5, [0, 1, 0.6, 0.9, 1, 0]); ctx.restore(); }
    });
    // 22 rock chunk: faceted, lit from the top-left
    cell(22, function () {
      poly([-30, -22, 6, -38, 36, -10, 28, 26, -8, 38, -36, 12], 'rgba(170,170,170,1)');
      poly([-30, -22, 6, -38, 2, -6], 'rgba(255,255,255,1)'); poly([6, -38, 36, -10, 2, -6], 'rgba(225,225,225,1)');
      poly([2, -6, 36, -10, 28, 26], 'rgba(165,165,165,1)'); poly([2, -6, 28, 26, -8, 38], 'rgba(120,120,120,1)'); poly([2, -6, -8, 38, -36, 12], 'rgba(145,145,145,1)');
      poly([-30, -22, 2, -6, -36, 12], 'rgba(200,200,200,1)');
      gline(-30, -22, 6, -38, 1.3, 0.9); gline(6, -38, 36, -10, 1.1, 0.6); gline(2, -6, -30, -22, 1, 0.5);
    });
    // 23 wisp: curling tendril
    cell(23, function () {
      ctx.lineCap = 'round';
      for (var pass = 0; pass < 3; pass++) {
        ctx.strokeStyle = 'rgba(255,255,255,' + [0.1, 0.28, 0.95][pass] + ')';
        for (i = 0; i < 40; i++) {
          var k0 = i / 40, k1 = (i + 1) / 40, t0 = k0 * 5.2, t1 = k1 * 5.2, q0 = 6 + k0 * 46, q1 = 6 + k1 * 46;
          ctx.lineWidth = ([20, 10, 3.4][pass]) * sin(k0 * PI) + 0.6;
          ctx.beginPath(); ctx.moveTo(cos(t0) * q0, sin(t0) * q0); ctx.lineTo(cos(t1) * q1, sin(t1) * q1); ctx.stroke();
        }
      }
      mask(44, 63);
    });
    return tex(c, true);
  }

  var DEC = { soft: 0, select: 1, base: 2, arcane: 3, scorch: 4, frost: 5, trap: 6, thin: 7, crack: 8, holy: 9, nature: 10, disc: 11, chain: 12, hover: 13, splat: 14, cast: 15 };
  function buildDecalAtlas() {
    // 512 px cells authored in a ±128 unit box (2x supersampled relative to the unit sizes): crisp rings/runes up close
    var S = 512, c = mkCanvas(S * 4, S * 4), ctx = c.getContext('2d'), i, a, j;
    function cell(n, fn) {
      ctx.save(); ctx.beginPath(); ctx.rect((n % 4) * S + 4, Math.floor(n / 4) * S + 4, S - 8, S - 8); ctx.clip();
      ctx.translate((n % 4) * S + S / 2, Math.floor(n / 4) * S + S / 2); ctx.scale(S / 256, S / 256); fn(); ctx.restore();
    }
    function fine(lw, al, path) { ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(255,255,255,' + al + ')'; ctx.lineWidth = lw; ctx.beginPath(); path(ctx); ctx.stroke(); }
    function runeBand(n, r, sz, lw, al, k0) { for (var q = 0; q < n; q++) { ctx.save(); ctx.rotate(q * TAU / n); ctx.translate(0, -r); fine(lw, al, function (x) { runeGlyph(x, q * 5 + k0 + (q >> 1), sz); }); ctx.restore(); } }
    function ticks(n, r0, r1, lw, al, every, r2) { fine(lw, al, function (x) { for (var q = 0; q < n; q++) { var an = q * TAU / n, rr = (every && q % every === 0) ? r2 : r0; x.moveTo(cos(an) * rr, sin(an) * rr); x.lineTo(cos(an) * r1, sin(an) * r1); } }); }
    function diamond(r, sz) { for (var q = 0; q < 4; q++) { ctx.save(); ctx.rotate(q * PI / 2); ctx.translate(0, -r); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(0, -sz); ctx.lineTo(sz * 0.6, 0); ctx.lineTo(0, sz); ctx.lineTo(-sz * 0.6, 0); ctx.closePath(); ctx.fill(); ctx.restore(); } }
    function ringGrad(r0, rp, r1, a) {
      var g = ctx.createRadialGradient(0, 0, r0, 0, 0, r1), p = (rp - r0) / (r1 - r0);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(p * 0.6, 'rgba(255,255,255,' + a * 0.18 + ')'); g.addColorStop(p, 'rgba(255,255,255,' + a + ')');
      g.addColorStop(p + (1 - p) * 0.45, 'rgba(255,255,255,' + a * 0.3 + ')'); g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r1, 0, TAU); ctx.fill();
    }
    cell(0, function () { ringGrad(40, 106, 124, 1); });
    cell(1, function () {                              // selection ring: bracketed quarters + inward arrowheads
      ringGrad(70, 100, 124, 0.35);
      radial(ctx, 96, [0, 0, 0.6, 0.05, 1, 0.22]);
      for (i = 0; i < 4; i++) {
        ctx.save(); ctx.rotate(i * PI / 2);
        glowStroke(ctx, 6.5, 1, function (x) { x.arc(0, 0, 101, 0.27, PI / 2 - 0.27); });
        glowStroke(ctx, 1.6, 0.95, function (x) { x.arc(0, 0, 115, 0.1, PI / 2 - 0.1); });
        fine(1.2, 0.85, function (x) { x.arc(0, 0, 92, 0.3, PI / 2 - 0.3); });
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(70, 0); ctx.lineTo(109, -14); ctx.lineTo(99, 0); ctx.lineTo(109, 14); ctx.closePath(); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.beginPath(); ctx.moveTo(112, -9); ctx.lineTo(122, 0); ctx.lineTo(112, 9); ctx.lineTo(116, 0); ctx.closePath(); ctx.fill();
        ctx.restore();
      }
      ticks(72, 118.5, 122, 1.1, 0.8, 6, 116);
      runeBand(16, 83, 4.6, 1.25, 0.75, 1);
      fine(1, 0.5, function (x) { x.arc(0, 0, 75, 0, TAU); });
    });
    cell(2, function () {
      radial(ctx, 104, [0, 0, 0.55, 0.04, 1, 0.3]);
      glowStroke(ctx, 4.6, 1, function (x) { x.arc(0, 0, 104, 0, TAU); });
      fine(1.3, 0.8, function (x) { x.arc(0, 0, 95, 0, TAU); });
      fine(1, 0.45, function (x) { x.arc(0, 0, 73, 0, TAU); });
      runeBand(12, 84, 5.2, 1.3, 0.62, 2);
      ticks(48, 107.5, 112, 1.1, 0.6, 4, 107.5);
      diamond(104, 9);
    });
    cell(3, function () {                              // arcane rune circle
      radial(ctx, 110, [0, 0.16, 1, 0.02]);
      glowStroke(ctx, 4, 1, function (x) { x.arc(0, 0, 116, 0, TAU); });
      glowStroke(ctx, 2.5, 0.9, function (x) { x.arc(0, 0, 88, 0, TAU); });
      for (i = 0; i < 12; i++) { ctx.save(); ctx.rotate(i * TAU / 12); ctx.translate(0, -102); glowStroke(ctx, 2.6, 1, function (x) { runeGlyph(x, i, 8.5); }); ctx.restore(); }
      glowStroke(ctx, 2.6, 0.9, function (x) {
        for (j = 0; j < 2; j++) { for (i = 0; i <= 3; i++) { a = j * PI / 3 + i * TAU / 3 - PI / 2; if (i === 0) x.moveTo(cos(a) * 88, sin(a) * 88); else x.lineTo(cos(a) * 88, sin(a) * 88); } }
      });
      glowStroke(ctx, 2.5, 1, function (x) { x.arc(0, 0, 44, 0, TAU); });
      for (i = 0; i < 6; i++) { a = i * PI / 3 - PI / 2; ctx.save(); ctx.translate(cos(a) * 88, sin(a) * 88); radial(ctx, 9, [0, 1, 0.6, 0.8, 1, 0]); ctx.restore(); }
      ticks(96, 118.5, 122, 1, 0.7, 8, 117); fine(1, 0.7, function (x) { x.arc(0, 0, 110, 0, TAU); x.moveTo(50, 0); x.arc(0, 0, 50, 0, TAU); }); runeBand(6, 28, 5, 1.3, 0.8, 3); fine(1.1, 0.7, function (x) { for (i = 0; i <= 6; i++) { a = i * PI / 3; if (i === 0) x.moveTo(cos(a) * 44, sin(a) * 44); else x.lineTo(cos(a) * 44, sin(a) * 44); } });
    });
    cell(4, function () {                              // scorch (tinted dark at runtime)
      radial(ctx, 104, [0, 0.82, 0.4, 0.6, 0.75, 0.2, 1, 0]);
      for (i = 0; i < 26; i++) { a = hash(i * 3.1) * TAU; var rr = 30 + hash(i) * 62; ctx.save(); ctx.translate(cos(a) * rr, sin(a) * rr); radial(ctx, 10 + hash(i + 5) * 24, [0, 0.5, 1, 0]); ctx.restore(); }
      ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineCap = 'round';
      for (i = 0; i < 22; i++) { a = hash(i * 7.7) * TAU; ctx.lineWidth = 2 + hash(i + 1) * 5; ctx.beginPath(); ctx.moveTo(cos(a) * 40, sin(a) * 40); ctx.lineTo(cos(a) * (84 + hash(i + 2) * 34), sin(a) * (84 + hash(i + 2) * 34)); ctx.stroke(); }
      for (i = 0; i < 16; i++) {                     // hairline fractures
        a = hash(i * 4.7 + 3) * TAU; var sr = 14 + hash(i + 11) * 30, sx = cos(a) * sr, sy = sin(a) * sr;
        ctx.strokeStyle = 'rgba(255,255,255,' + (0.5 + hash(i + 13) * 0.4) + ')'; ctx.lineWidth = 0.9 + hash(i + 17) * 0.9; ctx.beginPath(); ctx.moveTo(sx, sy);
        for (j = 0; j < 5; j++) { sr += 9 + hash(i * 7 + j) * 12; a += (hash(i * 3 + j * 5) - 0.5) * 0.8; sx = cos(a) * sr; sy = sin(a) * sr; ctx.lineTo(sx, sy); }
        ctx.stroke();
      }
      for (i = 0; i < 70; i++) { a = hash(i * 1.9 + 7) * TAU; var pr2 = 24 + hash(i + 21) * 92; ctx.save(); ctx.translate(cos(a) * pr2, sin(a) * pr2); radial(ctx, 1.2 + hash(i + 23) * 3.2, [0, 0.75, 1, 0]); ctx.restore(); }
    });
    cell(5, function () {                              // frost burst
      radial(ctx, 112, [0, 0.5, 0.5, 0.26, 1, 0]);
      for (i = 0; i < 22; i++) {
        a = i * TAU / 22 + hash(i) * 0.2; var L = 70 + hash(i + 4) * 50, w = 0.06 + hash(i + 8) * 0.06;
        var g = ctx.createLinearGradient(0, 0, cos(a) * L, sin(a) * L); g.addColorStop(0, 'rgba(255,255,255,0.85)'); g.addColorStop(1, 'rgba(255,255,255,0.1)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(cos(a - w) * 18, sin(a - w) * 18); ctx.lineTo(cos(a) * L, sin(a) * L); ctx.lineTo(cos(a + w) * 18, sin(a + w) * 18); ctx.fill();
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1.6;
      for (i = 0; i < 14; i++) { a = hash(i * 5.3) * TAU; var r1 = 30 + hash(i) * 50; ctx.beginPath(); ctx.moveTo(cos(a) * r1, sin(a) * r1); ctx.lineTo(cos(a + 0.25) * (r1 + 22), sin(a + 0.25) * (r1 + 22)); ctx.lineTo(cos(a + 0.1) * (r1 + 40), sin(a + 0.1) * (r1 + 40)); ctx.stroke(); }
      for (i = 0; i < 6; i++) {                      // fern-frost arms with barbs
        ctx.save(); ctx.rotate(i * PI / 3 + 0.26);
        fine(1.5, 0.9, function (x) { x.moveTo(14, 0); x.lineTo(104, 0); for (j = 0; j < 8; j++) { var fx0 = 24 + j * 10, fl = 15 - j * 1.3; x.moveTo(fx0, 0); x.lineTo(fx0 + fl * 0.6, -fl); x.moveTo(fx0, 0); x.lineTo(fx0 + fl * 0.6, fl); } });
        fine(0.9, 0.6, function (x) { for (j = 0; j < 4; j++) { var fx1 = 34 + j * 20; x.moveTo(fx1 + 5.4, -9); x.lineTo(fx1 + 12, -9); x.moveTo(fx1 + 5.4, 9); x.lineTo(fx1 + 12, 9); } });
        ctx.restore();
      }
      fine(1.2, 0.8, function (x) { for (i = 0; i <= 6; i++) { a = i * PI / 3 + 0.26; if (i === 0) x.moveTo(cos(a) * 22, sin(a) * 22); else x.lineTo(cos(a) * 22, sin(a) * 22); } });
      for (i = 0; i < 40; i++) { a = hash(i * 2.9 + 5) * TAU; var fr2 = 30 + hash(i + 41) * 84; ctx.save(); ctx.translate(cos(a) * fr2, sin(a) * fr2); radial(ctx, 1 + hash(i + 43) * 2.4, [0, 0.9, 1, 0]); ctx.restore(); }
    });
    cell(6, function () {                              // trap rune plate
      radial(ctx, 100, [0, 0.3, 0.7, 0.08, 1, 0]);
      glowStroke(ctx, 5, 1, function (x) { x.arc(0, 0, 104, 0, TAU); });
      glowStroke(ctx, 3, 1, function (x) { x.arc(0, 0, 62, 0, TAU); });
      ctx.fillStyle = '#fff';
      for (i = 0; i < 16; i++) { ctx.save(); ctx.rotate(i * TAU / 16); ctx.beginPath(); ctx.moveTo(-9, -100); ctx.lineTo(0, -76); ctx.lineTo(9, -100); ctx.fill(); ctx.restore(); }
      glowStroke(ctx, 2.5, 0.9, function (x) { for (i = 0; i < 6; i++) { a = i * PI / 3; x.moveTo(cos(a) * 30, sin(a) * 30); x.lineTo(cos(a) * 60, sin(a) * 60); } });
      glowStroke(ctx, 4, 1, function (x) { x.moveTo(-16, -22); x.lineTo(16, -22); x.lineTo(-16, 22); x.lineTo(16, 22); x.closePath(); });
    });
    cell(7, function () { glowStroke(ctx, 3.2, 1, function (x) { x.arc(0, 0, 116, 0, TAU); }); });
    cell(8, function () {                              // ground crack
      radial(ctx, 34, [0, 0.9, 1, 0]);
      ctx.strokeStyle = '#fff'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (i = 0; i < 9; i++) {
        a = i * TAU / 9 + hash(i) * 0.4; var x = 0, y = 0, L = 0;
        ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(0, 0);
        for (j = 0; j < 6; j++) { L += 14 + hash(i * 9 + j) * 10; var aa = a + (hash(i * 5 + j * 3) - 0.5) * 0.7; x = cos(aa) * L; y = sin(aa) * L; ctx.lineTo(x, y); if (j === 2) { ctx.stroke(); ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x, y); } }
        ctx.stroke();
        ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cos(a) * 40, sin(a) * 40); ctx.lineTo(cos(a + 0.5) * 66, sin(a + 0.5) * 66); ctx.stroke();
        ctx.lineWidth = 1; ctx.beginPath(); var ca = a - 0.35, cr = 26; ctx.moveTo(cos(ca) * cr, sin(ca) * cr);
        for (j = 0; j < 5; j++) { cr += 10 + hash(i * 11 + j) * 9; ca += (hash(i * 13 + j * 7) - 0.5) * 0.6; ctx.lineTo(cos(ca) * cr, sin(ca) * cr); }
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1;
      for (i = 0; i < 3; i++) { ctx.beginPath(); var rr0 = 30 + i * 22; for (j = 0; j <= 18; j++) { a = j * TAU / 18; var rj = rr0 + (hash(i * 31 + j) - 0.5) * 12; if (j === 18) rj = rr0 + (hash(i * 31) - 0.5) * 12; if (hash(i * 17 + j * 3) < 0.4) ctx.moveTo(cos(a) * rj, sin(a) * rj); else ctx.lineTo(cos(a) * rj, sin(a) * rj); } ctx.stroke(); }
    });
    cell(9, function () {                              // holy sun sigil
      radial(ctx, 112, [0, 0.4, 0.4, 0.14, 1, 0]);
      glowStroke(ctx, 4, 1, function (x) { x.arc(0, 0, 114, 0, TAU); });
      glowStroke(ctx, 2.4, 0.9, function (x) { x.arc(0, 0, 100, 0, TAU); });
      glowStroke(ctx, 4, 1, function (x) { x.arc(0, 0, 40, 0, TAU); });
      ctx.fillStyle = '#fff';
      for (i = 0; i < 16; i++) { ctx.save(); ctx.rotate(i * TAU / 16); var L = i % 2 ? 72 : 94; ctx.beginPath(); ctx.moveTo(-6.5, -48); ctx.lineTo(0, -L); ctx.lineTo(6.5, -48); ctx.fill(); ctx.restore(); }
      ticks(64, 103, 111, 1, 0.75, 4, 101); fine(1, 0.7, function (x) { x.arc(0, 0, 46, 0, TAU); x.moveTo(33, 0); x.arc(0, 0, 33, 0, TAU); }); ticks(8, 12, 30, 1.6, 0.85, 0, 0); diamond(107, 6);
    });
    cell(10, function () {                             // nature whorl
      radial(ctx, 110, [0, 0.26, 1, 0]);
      glowStroke(ctx, 3, 1, function (x) { x.arc(0, 0, 112, 0, TAU); });
      for (i = 0; i < 8; i++) {
        ctx.save(); ctx.rotate(i * TAU / 8); ctx.translate(0, -82); ctx.rotate(0.6);
        ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.beginPath(); ctx.moveTo(-26, 0); ctx.quadraticCurveTo(0, -17, 28, 0); ctx.quadraticCurveTo(0, 17, -26, 0); ctx.fill(); ctx.restore();
      }
      glowStroke(ctx, 3, 0.9, function (x) { for (j = 0; j < 3; j++) { for (i = 0; i <= 24; i++) { a = j * TAU / 3 + i * 0.16; var r = 6 + i * 2.4; if (i === 0) x.moveTo(cos(a) * r, sin(a) * r); else x.lineTo(cos(a) * r, sin(a) * r); } } });
    });
    cell(11, function () { radial(ctx, 122, [0, 1, 0.25, 0.62, 0.55, 0.2, 1, 0]); });
    cell(12, function () {                             // chain circle
      for (i = 0; i < 14; i++) {
        ctx.save(); ctx.rotate(i * TAU / 14); ctx.translate(0, -94);
        if (i % 2) glowStroke(ctx, 6, 1, function (x) { x.ellipse(0, 0, 21, 10, 0, 0, TAU); });
        else glowStroke(ctx, 7, 1, function (x) { x.moveTo(-17, 0); x.lineTo(17, 0); });
        ctx.restore();
      }
    });
    cell(13, function () { ctx.setLineDash([24, 18.5]); glowStroke(ctx, 3.4, 1, function (x) { x.arc(0, 0, 108, 0, TAU); }); ctx.setLineDash([]); fine(1.1, 0.7, function (x) { x.arc(0, 0, 99, 0, TAU); }); ticks(32, 113, 117, 1.1, 0.6, 0, 0); });
    cell(14, function () {                             // splat
      ctx.fillStyle = '#fff';
      for (i = 0; i < 9; i++) { a = hash(i * 2.3) * TAU; var rr = hash(i + 4) * 30; ctx.beginPath(); ctx.arc(cos(a) * rr, sin(a) * rr, 20 + hash(i) * 22, 0, TAU); ctx.fill(); }
      for (i = 0; i < 26; i++) { a = hash(i * 9.1) * TAU; var r2 = 50 + hash(i + 2) * 62; ctx.beginPath(); ctx.ellipse(cos(a) * r2, sin(a) * r2, 3 + hash(i) * 9, 2 + hash(i + 7) * 5, a, 0, TAU); ctx.fill(); }
    });
    cell(15, function () {                             // casting circle
      radial(ctx, 112, [0, 0.12, 1, 0.02]);
      glowStroke(ctx, 3, 1, function (x) { x.arc(0, 0, 116, 0, TAU); });
      glowStroke(ctx, 1.8, 0.9, function (x) { x.arc(0, 0, 98, 0, TAU); });
      glowStroke(ctx, 2, 0.9, function (x) { for (i = 0; i < 36; i++) { a = i * TAU / 36; var r0 = i % 3 ? 104 : 99; x.moveTo(cos(a) * r0, sin(a) * r0); x.lineTo(cos(a) * 114, sin(a) * 114); } });
      glowStroke(ctx, 2.2, 0.8, function (x) { for (i = 0; i <= 3; i++) { a = i * TAU / 3 - PI / 2; if (i === 0) x.moveTo(cos(a) * 98, sin(a) * 98); else x.lineTo(cos(a) * 98, sin(a) * 98); } });
      glowStroke(ctx, 2, 0.8, function (x) { x.arc(0, 0, 48, 0, TAU); });
      runeBand(9, 73, 5, 1.2, 0.7, 4); fine(0.9, 0.6, function (x) { x.arc(0, 0, 60, 0, TAU); x.moveTo(86, 0); x.arc(0, 0, 86, 0, TAU); });
    });
    var t = tex(c, true);
    return t;
  }
  function buildNoise() {
    var N = 128, c = mkCanvas(N, N), ctx = c.getContext('2d'), img = ctx.createImageData(N, N), d = img.data;
    function grid(n, seed) { var g = new Float32Array(n * n); for (var i = 0; i < n * n; i++) g[i] = hash(i * 1.37 + seed); return g; }
    function samp(g, n, u, v) {
      var x = u * n, y = v * n, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
      var x1 = (x0 + 1) % n, y1 = (y0 + 1) % n; x0 %= n; y0 %= n;
      return (g[y0 * n + x0] * (1 - fx) + g[y0 * n + x1] * fx) * (1 - fy) + (g[y1 * n + x0] * (1 - fx) + g[y1 * n + x1] * fx) * fy;
    }
    var a = grid(8, 1), b = grid(16, 2), e = grid(32, 3), s1 = grid(4, 4), s2 = grid(32, 5);
    for (var y = 0; y < N; y++) for (var x = 0; x < N; x++) {
      var u = x / N, v = y / N, i = (y * N + x) * 4;
      d[i] = 255 * (samp(a, 8, u, v) * 0.5 + samp(b, 16, u, v) * 0.3 + samp(e, 32, u, v) * 0.2);
      // G: streaks stretched along v
      var st = samp(s2, 32, u, v * 0.06) * 0.65 + samp(s1, 4, u, v) * 0.35;
      d[i + 1] = 255 * clamp01(st * (0.55 + 0.45 * samp(b, 16, u, v * 0.25)));
      d[i + 2] = 255 * samp(e, 32, u, v); d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    var t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true;
    return t;
  }

  /* ------------------------------------------------------------------ particle systems */
  var P_VERT = [
    'attribute vec4 aColor; attribute vec3 aParam;',
    'uniform float uScale; uniform float uMaxPS;',
    'varying vec4 vColor; varying vec2 vRot; varying vec2 vCell;',
    'void main(){',
    '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
    '  gl_Position = projectionMatrix * mv;',
    '  float d = max(1.0, -mv.z);',
    '  float ps = aParam.x * uScale / d;',
    '  float tiny = min(1.0, ps / 2.0);',                 // below 2 px: hold the size and fade instead (no sub-pixel twinkle)
    '  vColor = aColor; vColor.a *= smoothstep(14.0, 60.0, d) * min(1.0, (uMaxPS * uMaxPS) / max(ps * ps, 1.0)) * tiny * tiny;',
    '  gl_PointSize = clamp(ps, 2.0, uMaxPS);',
    '  vRot = vec2(cos(aParam.y), sin(aParam.y));',
    '  vCell = vec2(mod(aParam.z, 4.0), floor(aParam.z / 4.0));',
    '}'].join('\n');
  // "soft additive": glow is added, but it also dims what is behind it in proportion to its own brightness, so stacked glows
  // converge on their own hue instead of clipping to flat white on bright floors. (rgb premultiplied, al = coverage)
  var SOFT = 'vec4 softAdd(vec3 c, float al){ c = max(c, vec3(0.0)); float m = max(c.r, max(c.g, c.b)); c /= max(1.0, m); return vec4(c, max(al, min(m, 1.0) * 0.55)); }';
  function pFrag(additive) {
    return [
      'uniform sampler2D uAtlas;', SOFT,
      'varying vec4 vColor; varying vec2 vRot; varying vec2 vCell;',
      'void main(){',
      '  vec2 p = gl_PointCoord - 0.5;',
      '  p = vec2(p.x * vRot.x - p.y * vRot.y, p.x * vRot.y + p.y * vRot.x) * 1.12;',
      '  if (abs(p.x) > 0.49 || abs(p.y) > 0.49) discard;',
      '  vec4 tx = texture2D(uAtlas, (vCell + p + 0.5) * vec2(0.25, 0.125));',
      additive ? '  gl_FragColor = softAdd(vColor.rgb * tx.rgb * (tx.a * vColor.a), 0.0);'
        : '  float a = tx.a * vColor.a; if (a < 0.004) discard; gl_FragColor = vec4(vColor.rgb * tx.rgb, a);',
      '}'].join('\n');
  }
  var NF = 26;   // floats per simulated particle
  // layout: 0 x,1 y,2 z,3 vx,4 vy,5 vz,6 life,7 max,8 s0,9 s1,10 r0,11 g0,12 b0,13 r1,14 g1,15 b1,16 alpha,17 grav,18 drag,
  //         19 rot,20 rotv,21 sprite,22 fade,23 ax,24 az,25 omega
  function PSys(cap, imm, additive, uniforms) {
    this.cap = cap; this.imm = imm; this.n = 0; this.base = 0; this.ni = 0; this.cursor = 0;
    this.d = new Float32Array(cap * NF);
    var tot = cap + imm;
    this.pos = new Float32Array(tot * 3); this.colr = new Float32Array(tot * 4); this.par = new Float32Array(tot * 3);
    var g = this.geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3); this.aCol = new THREE.BufferAttribute(this.colr, 4); this.aPar = new THREE.BufferAttribute(this.par, 3);
    this.aPos.setUsage(THREE.DynamicDrawUsage); this.aCol.setUsage(THREE.DynamicDrawUsage); this.aPar.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos); g.setAttribute('aColor', this.aCol); g.setAttribute('aParam', this.aPar);
    g.setDrawRange(0, 0);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    var m = this.mat = new THREE.ShaderMaterial({
      uniforms: uniforms, vertexShader: P_VERT, fragmentShader: pFrag(additive), transparent: true, depthWrite: false, depthTest: true,
      blending: additive ? THREE.CustomBlending : THREE.NormalBlending
    });
    if (additive) { m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; m.blendSrcAlpha = THREE.OneFactor; m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor; }
    this.mesh = new THREE.Points(g, m);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = additive ? 59 : 57;
  }
  PSys.prototype.alloc = function () {
    var i;
    if (this.n < this.cap) i = this.n++;
    else { i = this.cursor; this.cursor = (this.cursor + 1) % this.cap; }
    return i * NF;
  };
  PSys.prototype.update = function (dt) {
    var d = this.d, n = this.n, pos = this.pos, cl = this.colr, par = this.par, i = 0, o, k, a, f, j, w = 0;
    while (i < n) {
      o = i * NF;
      d[o + 6] -= dt;
      if (d[o + 6] <= 0) {
        n--;
        if (i !== n) { var s = n * NF; for (j = 0; j < NF; j++) d[o + j] = d[s + j]; }
        continue;
      }
      var dr = 1 - d[o + 18] * dt; if (dr < 0) dr = 0;
      d[o + 3] *= dr; d[o + 4] = d[o + 4] * dr - d[o + 17] * dt; d[o + 5] *= dr;
      d[o] += d[o + 3] * dt; d[o + 1] += d[o + 4] * dt; d[o + 2] += d[o + 5] * dt;
      if (d[o + 25] !== 0) {                         // swirl around a vertical axis
        var an = d[o + 25] * dt, cs = cos(an), sn = sin(an), rx = d[o] - d[o + 23], rz = d[o + 2] - d[o + 24];
        d[o] = d[o + 23] + rx * cs - rz * sn; d[o + 2] = d[o + 24] + rx * sn + rz * cs;
      }
      if (d[o + 1] < 1.2 && d[o + 17] > 0) { d[o + 1] = 1.2; d[o + 4] *= -0.28; d[o + 3] *= 0.55; d[o + 5] *= 0.55; d[o + 20] *= 0.4; }
      d[o + 19] += d[o + 20] * dt;
      k = 1 - d[o + 6] / d[o + 7];
      f = d[o + 22];
      if (f === 0) a = 1 - k; else if (f === 1) a = sin(k * PI); else if (f === 2) a = 1 - k * k; else a = min(1, k * 8) * (1 - k);
      w = i * 3;
      pos[w] = d[o]; pos[w + 1] = d[o + 1]; pos[w + 2] = d[o + 2];
      par[w] = d[o + 8] + (d[o + 9] - d[o + 8]) * (1 - (1 - k) * (1 - k)); par[w + 1] = d[o + 19]; par[w + 2] = d[o + 21];
      w = i * 4;
      cl[w] = d[o + 10] + (d[o + 13] - d[o + 10]) * k; cl[w + 1] = d[o + 11] + (d[o + 14] - d[o + 11]) * k; cl[w + 2] = d[o + 12] + (d[o + 15] - d[o + 12]) * k;
      cl[w + 3] = d[o + 16] * a;
      i++;
    }
    this.n = n; this.base = n; this.ni = 0;
  };
  // immediate-mode sprite for this frame only (pinned visuals: stun stars, glows, orbiting leaves …)
  PSys.prototype.spr = function (x, y, z, size, r, g, b, a, rot, sprite) {
    if (this.ni >= this.imm) return;
    var i = this.base + this.ni++, w = i * 3;
    this.pos[w] = x; this.pos[w + 1] = y; this.pos[w + 2] = z;
    this.par[w] = size; this.par[w + 1] = rot; this.par[w + 2] = sprite;
    w = i * 4; this.colr[w] = r; this.colr[w + 1] = g; this.colr[w + 2] = b; this.colr[w + 3] = a;
  };
  PSys.prototype.flush = function () {
    var c = this.base + this.ni;
    this.geo.setDrawRange(0, c);
    this.mesh.visible = c > 0;
    this.aPos.updateRange.count = c * 3; this.aCol.updateRange.count = c * 4; this.aPar.updateRange.count = c * 3;
    this.aPos.needsUpdate = true; this.aCol.needsUpdate = true; this.aPar.needsUpdate = true;
  };
  var PA = null, PN = null;   // additive, normal

  /* particle presets (static objects → spawning allocates nothing) */
  function PP(o) {
    var d = { add: 1, spr: 0, dir: 0, sp0: 40, sp1: 120, rad: 0, l0: 0.4, l1: 0.8, z0: 8, z1: 14, zf: 0.3, g: 0, dr: 0, a: 1, fade: 0, rv: 0, rot: -1,
      c0: null, c1: null, wh: 0, sw: 0, up: 0, spread: 0.4, yk: 1, rin: 0, spr2: -1, swAlt: 0 };
    for (var k in o) d[k] = o[k];
    return d;
  }
  var P = {
    spark: PP({ spr: 16, rv: 5, sp0: 120, sp1: 420, l0: 0.25, l1: 0.6, z0: 9, z1: 20, zf: 0.2, g: 520, dr: 1.4, wh: 0.6, fade: 2 }),
    sparkUp: PP({ spr: 16, rv: 5, dir: 1, sp0: 140, sp1: 420, l0: 0.3, l1: 0.75, z0: 9, z1: 20, zf: 0.2, g: 600, dr: 1.0, wh: 0.6, fade: 2 }),
    sparkRing: PP({ spr: 16, rv: 5, dir: 2, sp0: 200, sp1: 420, l0: 0.2, l1: 0.45, z0: 10, z1: 20, zf: 0.2, dr: 3, wh: 0.5, fade: 2 }),
    sparkCone: PP({ spr: 16, rv: 5, dir: 3, sp0: 160, sp1: 480, l0: 0.2, l1: 0.5, z0: 9, z1: 20, zf: 0.2, g: 420, dr: 1.6, wh: 0.6, fade: 2, spread: 0.55 }),
    twinkle: PP({ spr: 1, sp0: 10, sp1: 60, rad: 14, l0: 0.4, l1: 0.9, z0: 10, z1: 22, zf: 0.6, fade: 1, rv: 2, wh: 0.5, dr: 1 }),
    twinkleUp: PP({ spr: 1, dir: 5, sp0: 30, sp1: 90, rad: 20, l0: 0.5, l1: 1.1, z0: 9, z1: 20, zf: 0.5, fade: 1, rv: 2, wh: 0.4 }),
    puff: PP({ sp0: 10, sp1: 50, rad: 6, l0: 0.25, l1: 0.5, z0: 40, z1: 70, zf: 1.8, a: 0.55, dr: 2, wh: 0.25 }),
    flashDot: PP({ spr: 1, sp0: 0, sp1: 0, l0: 0.16, l1: 0.22, z0: 90, z1: 110, zf: 1.5, a: 1, wh: 0.7, rv: 0.6 }),
    fire: PP({ dir: 1, sp0: 30, sp1: 150, rad: 12, l0: 0.3, l1: 0.7, z0: 26, z1: 52, zf: 0.35, g: -160, dr: 2.2, a: 0.9, c0: [1, 0.86, 0.45], c1: [1, 0.16, 0.02], fade: 2 }),
    fireBall: PP({ sp0: 60, sp1: 280, rad: 8, l0: 0.3, l1: 0.65, z0: 40, z1: 80, zf: 0.5, g: -90, dr: 3.4, a: 0.95, c0: [1, 0.9, 0.5], c1: [0.9, 0.12, 0.02], fade: 2 }),
    ember: PP({ spr: 17, spr2: 0, rv: 4, dir: 1, sp0: 40, sp1: 220, rad: 10, l0: 0.6, l1: 1.5, z0: 4, z1: 9, zf: 0.3, g: 90, dr: 1.1, c0: [1, 0.8, 0.35], c1: [1, 0.22, 0.04], fade: 2 }),
    emberTrail: PP({ spr: 17, spr2: 0, rv: 4, sp0: 8, sp1: 50, rad: 4, l0: 0.25, l1: 0.6, z0: 4, z1: 9, zf: 0.3, g: 60, dr: 1, c0: [1, 0.8, 0.35], c1: [1, 0.2, 0.03], fade: 2 }),
    fireTrail: PP({ sp0: 4, sp1: 26, rad: 3, l0: 0.18, l1: 0.34, z0: 20, z1: 30, zf: 0.25, g: -50, a: 0.8, c0: [1, 0.8, 0.4], c1: [1, 0.15, 0.02], fade: 2 }),
    smoke: PP({ add: 0, spr: 2, spr2: 18, dir: 1, sp0: 16, sp1: 70, rad: 14, l0: 0.9, l1: 1.7, z0: 34, z1: 58, zf: 2.3, g: -34, dr: 1.4, a: 0.5, fade: 3, rv: 0.7, c0: [0.2, 0.18, 0.17], c1: [0.09, 0.08, 0.08] }),
    smokeTrail: PP({ add: 0, spr: 2, spr2: 18, sp0: 2, sp1: 18, rad: 3, l0: 0.4, l1: 0.8, z0: 14, z1: 22, zf: 2.4, g: -24, a: 0.3, fade: 3, rv: 0.8, c0: [0.2, 0.17, 0.15], c1: [0.1, 0.09, 0.09] }),
    dust: PP({ add: 0, spr: 2, spr2: 18, dir: 1, sp0: 20, sp1: 90, rad: 14, l0: 0.6, l1: 1.2, z0: 26, z1: 46, zf: 2.3, g: -8, dr: 2.2, a: 0.42, fade: 3, rv: 0.8, c0: [0.5, 0.41, 0.3], c1: [0.4, 0.33, 0.25], yk: 0.35 }),
    dustRing: PP({ add: 0, spr: 2, spr2: 18, dir: 2, sp0: 150, sp1: 300, rad: 10, l0: 0.5, l1: 0.95, z0: 26, z1: 44, zf: 2.4, dr: 3.6, a: 0.4, fade: 3, rv: 0.8, c0: [0.5, 0.41, 0.3], c1: [0.4, 0.33, 0.25], up: 12 }),
    dustFall: PP({ add: 0, spr: 2, spr2: 18, dir: 5, sp0: -40, sp1: -160, rad: 60, l0: 0.9, l1: 1.7, z0: 22, z1: 44, zf: 2, g: 60, dr: 1.4, a: 0.36, fade: 3, rv: 0.6, c0: [0.5, 0.42, 0.32], c1: [0.4, 0.34, 0.27] }),
    debris: PP({ add: 0, spr: 22, spr2: 3, dir: 1, sp0: 120, sp1: 330, rad: 6, l0: 0.5, l1: 1, z0: 4, z1: 9, zf: 0.8, g: 700, dr: 0.6, a: 1, fade: 2, rv: 12, c0: [0.3, 0.25, 0.19], c1: [0.24, 0.2, 0.15] }),
    blood: PP({ add: 0, spr: 11, dir: 3, sp0: 90, sp1: 300, rad: 4, l0: 0.35, l1: 0.75, z0: 5, z1: 11, zf: 0.7, g: 760, dr: 0.8, a: 0.95, fade: 2, rot: 0, c0: [0.62, 0.03, 0.03], c1: [0.32, 0.01, 0.01], spread: 0.7 }),
    bloodDrip: PP({ add: 0, spr: 11, dir: 5, sp0: -10, sp1: -40, rad: 21, rin: 0.8, l0: 0.5, l1: 0.8, z0: 8, z1: 12, zf: 0.8, g: 420, a: 0.95, fade: 2, rot: 0, c0: [0.66, 0.03, 0.03], c1: [0.36, 0.01, 0.01] }),
    shard: PP({ spr: 3, spr2: 19, dir: 1, sp0: 120, sp1: 380, rad: 8, l0: 0.5, l1: 1.0, z0: 7, z1: 16, zf: 0.6, g: 680, dr: 0.7, a: 0.95, fade: 2, rv: 11, wh: 0.35 }),
    shardOut: PP({ spr: 3, spr2: 19, sp0: 110, sp1: 330, rad: 10, l0: 0.4, l1: 0.85, z0: 7, z1: 16, zf: 0.5, g: 520, dr: 1.0, a: 0.95, fade: 2, rv: 11, wh: 0.35 }),
    rune: PP({ spr: 7, spr2: 21, sp0: 50, sp1: 170, rad: 6, l0: 0.5, l1: 0.95, z0: 12, z1: 20, zf: 0.7, g: 260, dr: 1.4, fade: 2, rv: 6, wh: 0.4 }),
    rune2: PP({ spr: 13, sp0: 30, sp1: 110, rad: 6, l0: 0.6, l1: 1.0, z0: 14, z1: 22, zf: 0.7, g: 200, dr: 1.4, fade: 2, rv: 4, wh: 0.4 }),
    mist: PP({ add: 0, spr: 2, spr2: 18, sp0: 8, sp1: 40, rad: 26, l0: 0.7, l1: 1.4, z0: 30, z1: 50, zf: 2, g: -6, dr: 1.2, a: 0.5, fade: 3, rv: 0.5, c0: [0.72, 0.86, 0.95], c1: [0.55, 0.72, 0.86], yk: 0.4 }),
    mistRing: PP({ add: 0, spr: 2, spr2: 18, dir: 2, sp0: 240, sp1: 420, rad: 20, l0: 0.5, l1: 0.9, z0: 30, z1: 48, zf: 2.2, dr: 3.2, a: 0.5, fade: 3, rv: 0.6, c0: [0.74, 0.88, 0.97], c1: [0.55, 0.72, 0.86] }),
    flake: PP({ spr: 14, sp0: 10, sp1: 50, rad: 22, l0: 0.7, l1: 1.4, z0: 7, z1: 13, zf: 0.8, g: 26, dr: 0.8, fade: 1, rv: 2, wh: 0.5 }),
    wisp: PP({ dir: 5, sp0: 50, sp1: 120, rad: 28, rin: 0.7, l0: 0.7, l1: 1.3, z0: 12, z1: 22, zf: 0.3, fade: 1, sw: 5, wh: 0.25, yk: 1 }),
    petal: PP({ add: 0, spr: 5, spr2: 20, dir: 5, sp0: 50, sp1: 100, rad: 30, l0: 1.0, l1: 1.6, z0: 9, z1: 14, zf: 0.8, fade: 3, sw: 4.5, rv: 5, a: 1, c0: [0.36, 0.72, 0.26], c1: [0.62, 0.86, 0.3] }),
    petalGlow: PP({ spr: 5, dir: 5, sp0: 50, sp1: 100, rad: 30, l0: 1.0, l1: 1.6, z0: 10, z1: 15, zf: 0.8, fade: 3, sw: 4.5, rv: 5, a: 0.55 }),
    leafFall: PP({ add: 0, spr: 20, spr2: 5, sp0: 20, sp1: 80, rad: 20, l0: 1.0, l1: 1.7, z0: 8, z1: 12, zf: 0.9, g: 60, dr: 1.5, fade: 3, rv: 4, c0: [0.36, 0.7, 0.26], c1: [0.5, 0.6, 0.2] }),
    link: PP({ spr: 8, dir: 1, sp0: 130, sp1: 330, rad: 12, l0: 0.7, l1: 1.2, z0: 12, z1: 18, zf: 0.8, g: 620, dr: 0.6, fade: 2, rv: 10, wh: 0.25 }),
    inward: PP({ dir: 4, sp0: 150, sp1: 260, rad: 60, l0: 0.24, l1: 0.38, z0: 5, z1: 11, zf: 0.4, fade: 3, wh: 0.4 }),
    inwardBig: PP({ dir: 4, sp0: 230, sp1: 330, rad: 110, l0: 0.3, l1: 0.45, z0: 8, z1: 16, zf: 0.4, fade: 3, wh: 0.3 }),
    smokeIn: PP({ add: 0, spr: 2, spr2: 18, dir: 4, sp0: 150, sp1: 240, rad: 86, l0: 0.34, l1: 0.5, z0: 44, z1: 64, zf: 0.5, a: 0.55, fade: 3, rv: 1.5, c0: [0.13, 0.1, 0.2], c1: [0.05, 0.04, 0.08], sw: 3 }),
    shadowPuff: PP({ add: 0, spr: 2, spr2: 18, sp0: 30, sp1: 120, rad: 14, l0: 0.6, l1: 1.2, z0: 40, z1: 62, zf: 2.0, g: -20, dr: 2.6, a: 0.62, fade: 3, rv: 1, c0: [0.13, 0.1, 0.2], c1: [0.05, 0.04, 0.08] }),
    venom: PP({ spr: 11, dir: 3, sp0: 80, sp1: 260, rad: 4, l0: 0.4, l1: 0.8, z0: 5, z1: 10, zf: 0.6, g: 620, dr: 0.8, fade: 2, rot: 0, wh: 0.15, spread: 0.7 }),
    bubble: PP({ spr: 4, dir: 5, sp0: 20, sp1: 50, rad: 24, rin: 0.75, l0: 0.7, l1: 1.2, z0: 9, z1: 15, zf: 1.5, fade: 1, rot: 0 }),
    flame: PP({ spr: 10, dir: 5, sp0: 20, sp1: 60, rad: 21, rin: 0.75, l0: 0.35, l1: 0.6, z0: 16, z1: 26, zf: 0.4, fade: 2, rot: 0, wh: 0.35 }),
    plus: PP({ spr: 12, dir: 5, sp0: 30, sp1: 70, rad: 22, l0: 0.7, l1: 1.2, z0: 8, z1: 14, zf: 0.6, fade: 1, rot: 0, wh: 0.2 }),
    mote: PP({ dir: 5, sp0: 40, sp1: 130, rad: 24, l0: 0.5, l1: 1.1, z0: 4, z1: 9, zf: 0.3, fade: 1, wh: 0.4 }),
    star: PP({ spr: 9, sp0: 60, sp1: 180, rad: 4, l0: 0.4, l1: 0.7, z0: 9, z1: 15, zf: 0.5, g: 240, dr: 1.5, fade: 2, rv: 7, wh: 0.2 }),
    firework: PP({ spr2: 16, rv: 4, sp0: 300, sp1: 560, l0: 1.0, l1: 1.8, z0: 15, z1: 28, zf: 0.3, g: 80, dr: 2.0, fade: 2, wh: 0.35 }),
    fireworkTw: PP({ spr: 1, sp0: 60, sp1: 520, l0: 0.9, l1: 1.7, z0: 26, z1: 48, zf: 0.4, g: 60, dr: 1.9, fade: 1, rv: 3, wh: 0.5 }),
    confetti: PP({ add: 0, spr: 15, sp0: 30, sp1: 200, rad: 30, l0: 2.2, l1: 3.6, z0: 9, z1: 15, zf: 1, g: 70, dr: 1.6, fade: 3, rv: 9, a: 1 }),
    soul: PP({ dir: 5, sp0: 60, sp1: 130, rad: 12, l0: 0.9, l1: 1.6, z0: 8, z1: 16, zf: 0.2, fade: 1, sw: 4, wh: 0.5 }),
    shadowTrail: PP({ add: 0, spr: 2, spr2: 18, sp0: 2, sp1: 20, rad: 4, l0: 0.4, l1: 0.8, z0: 20, z1: 30, zf: 2.2, g: -14, a: 0.6, fade: 3, rv: 0.9, c0: [0.16, 0.09, 0.34], c1: [0.04, 0.02, 0.09] }),
    curseSmoke: PP({ add: 0, spr: 2, spr2: 18, dir: 5, sp0: 6, sp1: 18, rad: 24, rin: 0.7, l0: 0.9, l1: 1.5, z0: 16, z1: 26, zf: 1.7, a: 0.55, fade: 3, rv: 0.8, sw: 1.6, c0: [0.2, 0.11, 0.42], c1: [0.05, 0.02, 0.12] }),
    felFlame: PP({ spr: 10, dir: 5, sp0: 34, sp1: 86, rad: 19, rin: 0.7, l0: 0.4, l1: 0.75, z0: 13, z1: 22, zf: 0.3, fade: 2, rot: 0, c0: [0.8, 1, 0.45], c1: [0.1, 0.55, 0.05] }),
    felEmber: PP({ spr: 17, spr2: 0, rv: 4, dir: 1, sp0: 40, sp1: 200, rad: 8, l0: 0.5, l1: 1.2, z0: 4, z1: 9, zf: 0.3, g: 90, dr: 1.1, c0: [0.85, 1, 0.5], c1: [0.15, 0.6, 0.05], fade: 2 }),
    hasteDot: PP({ dir: 5, sp0: 0, sp1: 4, rad: 20, rin: 0.8, l0: 0.3, l1: 0.5, z0: 12, z1: 17, zf: 0.2, fade: 0, wh: 0.2 }),
    cinder: PP({ spr: 17, spr2: 0, dir: 5, sp0: 16, sp1: 70, rad: 34, l0: 0.9, l1: 1.9, z0: 3.5, z1: 7, zf: 0.3, g: -26, dr: 0.6, fade: 3, rv: 3, sw: 1.2, swAlt: 1, c0: [1, 0.78, 0.36], c1: [1, 0.2, 0.03] }),
    arcMote: PP({ spr: 21, spr2: 7, dir: 5, sp0: 14, sp1: 46, rad: 30, l0: 0.7, l1: 1.3, z0: 8, z1: 13, zf: 0.7, fade: 1, rv: 1.6, wh: 0.35 }),
    holyMote: PP({ spr: 16, spr2: 0, dir: 5, sp0: 26, sp1: 80, rad: 28, l0: 0.7, l1: 1.4, z0: 7, z1: 14, zf: 0.3, fade: 1, rv: 2, wh: 0.5 }),
    tendril: PP({ add: 0, spr: 23, dir: 4, sp0: 90, sp1: 150, rad: 58, l0: 0.45, l1: 0.7, z0: 26, z1: 40, zf: 0.4, a: 0.6, fade: 3, rv: 3, sw: 2.4, c0: [0.2, 0.12, 0.4], c1: [0.05, 0.02, 0.1], yk: 0.5 }),
    frostDust: PP({ spr: 16, spr2: 14, sp0: 10, sp1: 60, rad: 26, l0: 0.7, l1: 1.5, z0: 5, z1: 10, zf: 0.5, g: 30, dr: 1.2, fade: 1, rv: 2.5, wh: 0.6, yk: 0.6 }),
    grit: PP({ add: 0, spr: 22, dir: 1, sp0: 70, sp1: 210, rad: 8, l0: 0.45, l1: 0.9, z0: 2.5, z1: 5.5, zf: 0.8, g: 720, dr: 0.7, fade: 2, rv: 13, c0: [0.36, 0.3, 0.23], c1: [0.24, 0.2, 0.15] }),
    splinter: PP({ add: 0, spr: 19, spr2: 3, dir: 3, sp0: 80, sp1: 240, rad: 3, l0: 0.3, l1: 0.6, z0: 3, z1: 6, zf: 0.8, g: 560, dr: 1, fade: 2, rv: 14, c0: [0.62, 0.5, 0.33], c1: [0.4, 0.3, 0.2], spread: 0.9 })
  };
  var _dx = 0, _dy = 0, _dz = 0;
  function rdir(mode) {
    var u = rnd() * 2 - 1, th = rnd() * TAU, s;
    if (mode === 1) u = abs(u) * 0.85 + 0.15;
    else if (mode === 2) u = (rnd() - 0.5) * 0.12;
    s = sqrt(max(0, 1 - u * u)); _dx = s * cos(th); _dy = u; _dz = s * sin(th);
  }
  function spawn(p, n, x, y, z, c, sc, dx, dy, dz) {
    y += GB;
    if (!ready || !p) return;
    var S = p.add ? PA : PN, d = S.d, o, k, sp, l, s, r, g, b, w, c0 = p.c0, c1 = p.c1;
    sc = sc || 1; c = c || WHITE;
    for (k = 0; k < n; k++) {
      o = S.alloc();
      var px = x, py = y, pz = z;
      sp = (p.sp0 + rnd() * (p.sp1 - p.sp0)) * sc;
      switch (p.dir) {
        case 3:
          rdir(0); _dx = (dx || 0) + _dx * p.spread; _dy = (dy || 0) + _dy * p.spread; _dz = (dz || 0) + _dz * p.spread;
          l = sqrt(_dx * _dx + _dy * _dy + _dz * _dz) || 1; _dx /= l; _dy /= l; _dz /= l; break;
        case 4:
          rdir(0); l = p.rad * sc * (0.7 + rnd() * 0.5); px = x + _dx * l; py = y + _dy * l * p.yk; pz = z + _dz * l;
          sp = l / (p.l0 + rnd() * (p.l1 - p.l0)); d[o + 7] = l / sp; _dx = -_dx; _dy = -_dy * p.yk; _dz = -_dz; break;
        case 5:
          th5 = rnd() * TAU; l = sqrt(p.rin * p.rin + rnd() * (1 - p.rin * p.rin)) * p.rad * sc; px = x + cos(th5) * l; pz = z + sin(th5) * l;
          _dx = (rnd() - 0.5) * 0.25; _dy = 1; _dz = (rnd() - 0.5) * 0.25; break;
        default: rdir(p.dir);
      }
      if (p.dir < 4 && p.rad > 0) {
        if (p.dir === 2) { px += _dx * p.rad * sc; pz += _dz * p.rad * sc; }
        else { l = p.rad * sc * rnd(); var a2 = rnd() * TAU; px += cos(a2) * l; pz += sin(a2) * l; py += (rnd() - 0.5) * l * 2 * p.yk; }
      }
      if (py < 1) py = 1;
      d[o] = px; d[o + 1] = py; d[o + 2] = pz;
      d[o + 3] = _dx * sp; d[o + 4] = _dy * sp * (p.dir === 5 ? 1 : p.yk) + p.up; d[o + 5] = _dz * sp;
      if (p.dir !== 4) d[o + 7] = p.l0 + rnd() * (p.l1 - p.l0);
      d[o + 6] = d[o + 7];
      s = (p.z0 + rnd() * (p.z1 - p.z0)) * (p.dir === 4 ? 1 : (0.6 + 0.4 * sc));
      d[o + 8] = s; d[o + 9] = s * p.zf;
      if (c0) { r = c0[0]; g = c0[1]; b = c0[2]; } else { r = c.r; g = c.g; b = c.b; }
      w = p.wh * (0.4 + rnd() * 0.6);
      d[o + 10] = r + (1 - r) * w; d[o + 11] = g + (1 - g) * w; d[o + 12] = b + (1 - b) * w;
      if (c1) { d[o + 13] = c1[0]; d[o + 14] = c1[1]; d[o + 15] = c1[2]; } else { d[o + 13] = r; d[o + 14] = g; d[o + 15] = b; }
      d[o + 16] = p.a; d[o + 17] = p.g; d[o + 18] = p.dr;
      d[o + 19] = p.rot < 0 ? rnd() * TAU : p.rot; d[o + 20] = p.rv ? (rnd() * 2 - 1) * p.rv : 0;
      d[o + 21] = (p.spr2 >= 0 && rnd() < 0.5) ? p.spr2 : p.spr; d[o + 22] = p.fade;
      d[o + 23] = x; d[o + 24] = z; d[o + 25] = p.sw ? p.sw * (0.6 + rnd() * 0.8) * (p.swAlt && rnd() < 0.5 ? -1 : 1) : 0;
    }
  }
  var th5 = 0;

  /* ------------------------------------------------------------------ instanced batches */
  var _e, _q, _q2, _v, _v2, _v3, _s, _m, _ax, AXY, AXZ;
  function Batch(geo, mat, cap, order) {
    this.cap = cap; this.n = 0;
    var g = new THREE.BufferGeometry(), k;
    for (k in geo.attributes) g.setAttribute(k, geo.attributes[k]);
    if (geo.index) g.setIndex(geo.index);
    this.colr = new Float32Array(cap * 4); this.par = new Float32Array(cap * 4);
    this.aCol = new THREE.InstancedBufferAttribute(this.colr, 4); this.aPar = new THREE.InstancedBufferAttribute(this.par, 4);
    this.aCol.setUsage(THREE.DynamicDrawUsage); this.aPar.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iColor', this.aCol); g.setAttribute('iParam', this.aPar);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    var m = this.mesh = new THREE.InstancedMesh(g, mat, cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false; m.renderOrder = order; m.count = 0; m.visible = false;
    m.castShadow = false; m.receiveShadow = false; m.matrixAutoUpdate = false;
    this.mat4 = m.instanceMatrix.array;
  }
  Batch.prototype.put = function (x, y, z, sx, sy, sz, r, g, b, a, p0, p1, p2, p3) {   // uses _q
    if (this.n >= this.cap) return;
    var i = this.n++;
    _v.set(x, y, z); _s.set(sx, sy, sz); _m.compose(_v, _q, _s); _m.toArray(this.mat4, i * 16);
    i *= 4;
    this.colr[i] = r; this.colr[i + 1] = g; this.colr[i + 2] = b; this.colr[i + 3] = a;
    this.par[i] = p0; this.par[i + 1] = p1; this.par[i + 2] = p2; this.par[i + 3] = p3;
  };
  Batch.prototype.add = function (x, y, z, rx, ry, rz, sx, sy, sz, r, g, b, a, p0, p1, p2, p3) {
    _e.set(rx, ry, rz); _q.setFromEuler(_e);
    this.put(x, y, z, sx, sy, sz, r, g, b, a, p0, p1, p2, p3);
  };
  Batch.prototype.flush = function () {
    var m = this.mesh; m.count = this.n; m.visible = this.n > 0;
    if (this.n > 0) {
      m.instanceMatrix.updateRange.count = this.n * 16; m.instanceMatrix.needsUpdate = true;
      this.aCol.updateRange.count = this.n * 4; this.aCol.needsUpdate = true;
      this.aPar.updateRange.count = this.n * 4; this.aPar.needsUpdate = true;
    }
    this.n = 0;
  };
  var B = {};          // gLow, gHigh, sphere, crystal, blob, slash, beam, arrow, plate, trap
  var batchList = [];

  /* shaders ---------------------------------------------------------------- */
  var GROUND_V = 'attribute vec4 iColor; attribute vec4 iParam; varying vec4 vColor; varying vec4 vParam; varying vec2 vUv;\n' +
    'void main(){ vColor=iColor; vParam=iParam; vUv=uv; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position,1.0); }';
  var GROUND_F = SOFT + '\nuniform sampler2D uAtlas; varying vec4 vColor; varying vec4 vParam; varying vec2 vUv;\n' +
    'void main(){ vec2 cell = vec2(mod(vParam.x,4.0), floor(vParam.x/4.0));\n' +
    '  vec4 tx = texture2D(uAtlas, (cell + clamp(vUv, 0.012, 0.988)) * 0.25);\n' +
    '  float a = tx.a * vColor.a; if (a < 0.003) discard;\n' +
    '  gl_FragColor = softAdd(vColor.rgb * tx.rgb * a, a * (1.0 - vParam.y)); }';
  var FX_V = [
    'attribute vec4 iColor; attribute vec4 iParam;',
    '#ifdef BARY', 'attribute vec3 aBary; varying vec3 vB;', '#endif',
    'varying vec4 vColor; varying vec4 vParam; varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vObj;',
    'void main(){',
    '  vColor = iColor; vParam = iParam; vUv = uv; vObj = position;',
    '#ifdef BARY', '  vB = aBary;', '#endif',
    '  mat3 im = mat3(instanceMatrix);',
    '  vec3 sc = vec3(dot(im[0],im[0]), dot(im[1],im[1]), dot(im[2],im[2]));',
    '  vec4 mv = viewMatrix * (instanceMatrix * vec4(position, 1.0));',
    '  vN = mat3(viewMatrix) * (im * (normal / sc));',
    '  vV = -mv.xyz;',
    '  gl_Position = projectionMatrix * mv;',
    '}'].join('\n');
  var FX_HEAD = SOFT + '\nuniform float uTime; uniform sampler2D uNoise;\nvarying vec4 vColor; varying vec4 vParam; varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vObj;\n';
  // sphere: iParam = (fresnel power, type 0 bubble | 1 hex ward | 2 solid flash, cover, seed)
  var SPHERE_F = FX_HEAD + [
    'float hexd(vec2 p){ const vec2 s = vec2(1.0, 1.7320508); vec2 a = mod(p, s) - s*0.5; vec2 b = mod(p - s*0.5, s) - s*0.5;',
    '  vec2 g = dot(a,a) < dot(b,b) ? a : b; g = abs(g); return 0.5 - max(dot(g, s*0.5), g.x); }',
    'void main(){',
    '  vec3 n = normalize(vN); vec3 v = normalize(vV);',
    '  float ndv = abs(dot(n, v)); float fr = pow(1.0 - ndv, vParam.x);',
    '  float a; vec3 c = vColor.rgb;',
    '  if (vParam.y > 1.5) { a = pow(ndv, 3.0) * 0.5; c = mix(c, vec3(1.0), a * 0.6); }',
    '  else {',
    '    float ang = atan(vObj.z, vObj.x);',
    '    float sh = 0.5 + 0.5 * sin(vObj.y * 7.0 - uTime * 2.6 + ang * 2.0 + vParam.w);',
    '    float nz = texture2D(uNoise, vec2(ang * 0.3183 + uTime * 0.04, vObj.y * 0.7 - uTime * 0.11 + vParam.w)).r;',
    '    float fil = smoothstep(0.9, 1.0, sin(vObj.y * 15.0 - uTime * 1.7 + nz * 5.0 + ang * 1.0)) * (1.0 - fr);',
    '    a = 0.035 + fr * 0.95 + nz * nz * 0.16 * (1.0 - fr) + sh * 0.03 + fil * 0.13 + smoothstep(0.72, 0.9, fr) * 0.25;',
    '    c *= 0.75 + fr * 0.9 + nz * 0.3;',
    '    if (vParam.y > 0.5) {',
    '      float h = hexd(vec2(ang * 2.8648 + uTime * 0.25, vObj.y * 5.2));',
    '      float ln = smoothstep(0.075, 0.0, h);',
    '      float pulse = 0.5 + 0.5 * sin(uTime * 3.0 + vObj.y * 4.0);',
    '      a += ln * (0.3 + 0.45 * pulse) + (1.0 - ln) * 0.03; c += ln * 0.35;',
    '    }',
    '    c += vec3(1.0) * pow(fr, 3.0) * 0.5;',
    '  }',
    '  a = clamp(a, 0.0, 1.0) * vColor.a;',
    '  gl_FragColor = softAdd(c * a, a * vParam.z);',
    '}'].join('\n');
  // crystal / blob: iParam = (edge brightness, seed, cover, inner glow)
  var CRYSTAL_F = FX_HEAD + [
    'varying vec3 vB;',
    'void main(){',
    '  vec3 n = normalize(vN); vec3 v = normalize(vV);',
    '  if (!gl_FrontFacing) n = -n;',
    '  float ndv = abs(dot(n, v)); float fr = pow(1.0 - ndv, 2.0);',
    '  float e = min(min(vB.x, vB.y), vB.z);',
    '  float edge = 1.0 - smoothstep(0.0, fwidth(e) * 1.25 + 0.008, e);',
    '  vec3 L = normalize(vec3(0.3, 0.75, 0.6));',
    '  float d = max(dot(n, L), 0.0);',
    '  float sp = pow(max(dot(reflect(-v, n), L), 0.0), 18.0);',
    '  float band = 0.5 + 0.5 * sin(vObj.y * 9.0 + uTime * 1.7 + vParam.y * 6.0 + vObj.x * 2.0);',
    '  float back = gl_FrontFacing ? 1.0 : 0.45;',
    '  float core = pow(ndv, 2.5) * (0.6 + 0.4 * sin(uTime * 2.3 + vParam.y * 9.0)) * vParam.w;',
    '  float a = (0.36 + fr * 0.4 + d * 0.16 + band * 0.1 * vParam.w + core * 0.14) * back + edge * vParam.x * 0.75 + sp * 0.8;',
    '  vec3 c = vColor.rgb * (0.55 + d * 0.5 + fr * 0.6 + band * 0.3 * vParam.w) + vec3(1.0) * (edge * vParam.x * 0.4 + sp * 0.85 + fr * 0.15) + (vColor.rgb + 0.25) * core * 0.4;',
    '  a = clamp(a, 0.0, 1.0) * vColor.a;',
    '  gl_FragColor = softAdd(c * a, a * vParam.z);',
    '}'].join('\n');
  // beam: iParam = (scroll speed, seed, style 0 column | 1 band | 2 ghost, cover)
  var BEAM_F = FX_HEAD + [
    'void main(){',
    '  vec3 n = normalize(vN); vec3 v = normalize(vV);',
    '  float ndv = abs(dot(n, v));',
    '  vec2 nz = texture2D(uNoise, vec2(vUv.x * 2.0 + vParam.y, vUv.y * 0.9 - uTime * vParam.x + vParam.y * 3.0)).rg;',
    '  float a; vec3 c = vColor.rgb;',
    '  if (vParam.z < 0.5) { a = pow(ndv, 1.4) * smoothstep(0.0, 0.06, vUv.y) * pow(1.0 - vUv.y, 1.6) * (0.3 + 1.3 * nz.g * nz.g + 0.4 * nz.r); c = mix(c, vec3(1.0), 0.35 * pow(ndv, 3.0) * (1.0 - vUv.y)); }',
    '  else if (vParam.z < 1.5) { a = pow(ndv, 0.6) * pow(sin(vUv.y * 3.14159), 1.5) * (0.6 + 0.8 * nz.g); c = mix(c, vec3(1.0), 0.4 * pow(sin(vUv.y * 3.14159), 6.0)); }',
    '  else { a = pow(ndv, 1.2) * smoothstep(0.0, 0.2, vUv.y) * smoothstep(1.0, 0.7, vUv.y) * (0.45 + 0.9 * nz.r); }',
    '  a = clamp(a, 0.0, 1.0) * vColor.a;',
    '  gl_FragColor = softAdd(c * a, a * vParam.w);',
    '}'].join('\n');
  // slash: iParam = (progress 0..1, arc fraction (neg = reversed), seed, style 0 crescent | 1 spinning ring | 2 static ring)
  var SLASH_F = FX_HEAD + [
    'void main(){',
    '  float arc = abs(vParam.y); float u = vUv.x / arc; if (u > 1.0) discard;',
    '  if (vParam.y < 0.0) u = 1.0 - u;',
    '  float k = vParam.x; float a; float hot;',
    '  float nz = texture2D(uNoise, vec2(vUv.y * 1.7 + vParam.z, u * arc * 1.3 + vParam.z)).g;',
    '  if (vParam.w < 0.5) {',
    '    float w = pow(sin(u * 3.14159), 0.65);',
    '    float inner = 1.0 - w * 0.92;',
    '    float m = smoothstep(inner, inner + 0.3, vUv.y) * (1.0 - smoothstep(0.93, 1.0, vUv.y));',
    '    float head = k * 2.1; float bh = head - u;',
    '    float vis = step(0.0, bh) * exp(-bh * 1.6) + exp(-abs(bh) * 16.0) * 0.9;',
    '    float edge = smoothstep(0.872, 0.895, vUv.y) * (1.0 - smoothstep(0.915, 0.94, vUv.y));',
    '    hot = (pow(vUv.y, 5.0) + edge * 1.4) * m;',
    '    a = m * (0.2 + 0.5 * nz * nz * 1.6 + hot * 1.6) * vis * (1.0 - smoothstep(0.5, 1.0, k));',
    '  } else if (vParam.w < 1.5) {',
    '    float u2 = fract(u * 2.0 - k * 2.6);',
    '    float w = pow(u2, 1.3) * smoothstep(1.0, 0.86, u2);',
    '    float inner = 1.0 - 0.6 * w;',
    '    float m = smoothstep(inner, inner + 0.12 + 0.2 * w, vUv.y) * (1.0 - smoothstep(0.93, 1.0, vUv.y));',
    '    hot = (pow(vUv.y, 5.0) + smoothstep(0.872, 0.895, vUv.y) * (1.0 - smoothstep(0.915, 0.94, vUv.y)) * 1.2) * m * pow(u2, 2.0);',
    '    a = m * (pow(u2, 1.4) * (0.5 + 0.1 * nz) + hot * 1.2) * (1.0 - smoothstep(0.5, 1.0, k)) * smoothstep(0.0, 0.08, k);',
    '  } else {',
    '    float m = smoothstep(0.0, 0.6, vUv.y) * (1.0 - smoothstep(0.86, 1.0, vUv.y));',
    '    hot = pow(vUv.y, 6.0) * m;',
    '    a = m * (0.25 + 0.5 * nz + hot * 1.4) * (1.0 - k) * (1.0 - k);',
    '  }',
    '  vec3 c = mix(vColor.rgb, vec3(1.0), clamp(hot * 1.3, 0.0, 0.9));',
    '  a = clamp(a, 0.0, 1.5) * vColor.a;',
    '  gl_FragColor = softAdd(c * a, 0.0);',
    '}'].join('\n');
  // solid: lit opaque instanced props (arrows, steel plates, trap). iParam = (glow, metal, 0, 0)
  var SOLID_V = [
    'attribute vec4 iColor; attribute vec4 iParam;',
    'varying vec3 vCol; varying vec3 vNw; varying vec3 vVw; varying vec4 vParam;',
    'void main(){',
    '  mat3 im = mat3(instanceMatrix);',
    '  vec3 sc = vec3(dot(im[0],im[0]), dot(im[1],im[1]), dot(im[2],im[2]));',
    '  vec4 wp = instanceMatrix * vec4(position, 1.0);',
    '  vNw = im * (normal / sc); vVw = cameraPosition - wp.xyz; vCol = color * iColor.rgb; vParam = iParam;',
    '  gl_Position = projectionMatrix * viewMatrix * wp;',
    '}'].join('\n');
  var SOLID_F = [
    'varying vec3 vCol; varying vec3 vNw; varying vec3 vVw; varying vec4 vParam;',
    'void main(){',
    '  vec3 n = normalize(vNw); vec3 v = normalize(vVw); vec3 L = normalize(vec3(0.35, 0.85, 0.4));',
    '  float d = max(dot(n, L), 0.0);',
    '  float sp = pow(max(dot(normalize(L + v), n), 0.0), 28.0);',
    '  float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);',
    '  float lum = dot(vCol, vec3(0.33));',
    '  vec3 c = vCol * (0.34 + 0.72 * d) + vec3(sp) * (0.25 + vParam.y * 0.6) + rim * (0.15 + 0.35 * vParam.y) * (vCol + 0.15) + vCol * vParam.x * smoothstep(0.3, 0.6, lum) * 2.0;',
    '  gl_FragColor = vec4(c, 1.0);',
    '}'].join('\n');
  // ribbon (camera-facing dynamic strip). aUv = (along, across, cover)
  var RIB_V = 'attribute vec4 aColor; attribute vec3 aUv; varying vec4 vColor; varying vec3 vUv3;\nvoid main(){ vColor = aColor; vUv3 = aUv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
  var RIB_F = SOFT + '\nuniform float uTime; uniform sampler2D uNoise; varying vec4 vColor; varying vec3 vUv3;\n' +
    'void main(){ float e = clamp(1.0 - abs(vUv3.y * 2.0 - 1.0), 0.0, 1.0); float nz = texture2D(uNoise, vec2(vUv3.x * 1.5 - uTime * 1.2, vUv3.y * 0.5)).g;\n' +
    '  float core = pow(e, 3.0); float a = (pow(e, 1.3) * (0.45 + 0.7 * nz) + core * 0.9) * vColor.a;\n' +
    '  vec3 c = mix(vColor.rgb, vec3(1.0), core * 0.6 * (1.0 - vUv3.z));\n' +
    '  gl_FragColor = softAdd(c * a, min(a, 1.0) * vUv3.z); }';

  function fxMat(vs, fs, uniforms, opts) {
    var m = new THREE.ShaderMaterial({ uniforms: uniforms, vertexShader: vs, fragmentShader: fs, transparent: true, depthWrite: false, depthTest: true,
      side: THREE.DoubleSide, blending: THREE.CustomBlending });
    m.blendEquation = THREE.AddEquation; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
    m.blendSrcAlpha = THREE.OneFactor; m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
    m.extensions = { derivatives: true };
    if (opts) for (var k in opts) m[k] = opts[k];
    return m;
  }

  /* geometry builders ------------------------------------------------------ */
  function facetGeo(faces, cy) {       // faces: arrays of [x,y,z] polygons → flat-shaded, barycentric edge attribute on true edges only
    var pos = [], nor = [], bar = [], uv = [], a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
    faces.forEach(function (f) {
      a.fromArray(f[0]); b.fromArray(f[1]); c.fromArray(f[2]);
      n.copy(b).sub(a).cross(c.clone().sub(a)).normalize();
      var mx = 0, my = 0, mz = 0, q;
      for (q = 0; q < f.length; q++) { mx += f[q][0]; my += f[q][1]; mz += f[q][2]; }
      if (n.x * mx / f.length + n.y * (my / f.length - (cy || 0)) + n.z * mz / f.length < 0) { f = f.slice().reverse(); n.negate(); }
      for (var i = 1; i < f.length - 1; i++) {
        var first = i === 1, last = i === f.length - 2, vs = [f[0], f[i], f[i + 1]];
        // bary coordinate k is 0 on the edge opposite vertex k; disable fan-internal edges by pinning that coordinate to 1
        var bc = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
        if (!last) { bc[0][1] = 1; bc[1][1] = 1; bc[2][1] = 1; }     // edge (v[i+1], v0) opposite v[i] is internal
        if (!first) { bc[0][2] = 1; bc[1][2] = 1; bc[2][2] = 1; }    // edge (v0, v[i]) opposite v[i+1] is internal
        for (var k = 0; k < 3; k++) { pos.push(vs[k][0], vs[k][1], vs[k][2]); nor.push(n.x, n.y, n.z); bar.push(bc[k][0], bc[k][1], bc[k][2]); uv.push(0, vs[k][1]); }
      }
    });
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('aBary', new THREE.Float32BufferAttribute(bar, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    return g;
  }
  function crystalGeo() {          // unit hex crystal: y 0..1, radius ≈ 1
    var f = [], i, N = 6, lo = [], hi = [];
    for (i = 0; i < N; i++) { var a = i * TAU / N; lo.push([cos(a) * 0.74, 0.16, sin(a) * 0.74]); hi.push([cos(a) * 1.0, 0.7, sin(a) * 1.0]); }
    for (i = 0; i < N; i++) {
      var j = (i + 1) % N;
      f.push([[0, 0, 0], lo[i], lo[j]]);
      f.push([lo[i], hi[i], hi[j], lo[j]]);
      f.push([hi[i], [0, 1, 0], hi[j]]);
    }
    return facetGeo(f, 0.5);
  }
  function blobGeo() {             // chunky faceted lump, radius ≈ 1
    var ico = new THREE.IcosahedronGeometry(1, 1), p = ico.attributes.position.array, f = [], i;
    function jit(x, y, z) { var s = 1 + 0.17 * sin(x * 12.9 + y * 78.2 + z * 37.7) + 0.07 * sin(x * 31.1 - z * 17.3 + y * 5.0); return [x * s, y * s * 1.02, z * s]; }
    for (i = 0; i < p.length; i += 9) f.push([jit(p[i], p[i + 1], p[i + 2]), jit(p[i + 3], p[i + 4], p[i + 5]), jit(p[i + 6], p[i + 7], p[i + 8])]);
    ico.dispose();
    return facetGeo(f);
  }
  function slashGeo() {            // annulus in XZ, uv.x around, uv.y inner→outer
    var N = 72, pos = [], uv = [], nor = [], idx = [], i;
    for (i = 0; i <= N; i++) {
      var a = i / N * TAU;
      pos.push(cos(a) * 0.5, 0, sin(a) * 0.5, cos(a), 0, sin(a)); uv.push(i / N, 0, i / N, 1); nor.push(0, 1, 0, 0, 1, 0);
      if (i < N) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
    return g;
  }
  function mergeGeo(parts) {       // [{g, c:[r,g,b], m:Matrix4}] → non-indexed geometry with vertex colours
    var pos = [], nor = [], colr = [], uv = [], v = new THREE.Vector3(), nm = new THREE.Matrix3();
    parts.forEach(function (pt) {
      var g = pt.g.index ? pt.g.toNonIndexed() : pt.g, p = g.attributes.position, n = g.attributes.normal, i;
      if (pt.m) nm.getNormalMatrix(pt.m);
      for (i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i); if (pt.m) v.applyMatrix4(pt.m); pos.push(v.x, v.y, v.z);
        v.fromBufferAttribute(n, i); if (pt.m) v.applyMatrix3(nm).normalize(); nor.push(v.x, v.y, v.z);
        colr.push(pt.c[0], pt.c[1], pt.c[2]); uv.push(0, 0);
      }
      if (g !== pt.g) g.dispose(); pt.g.dispose();
    });
    var o = new THREE.BufferGeometry();
    o.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); o.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    o.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3)); o.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    return o;
  }
  function M(px, py, pz, rx, ry, rz, sx, sy, sz) {
    return new THREE.Matrix4().compose(new THREE.Vector3(px, py, pz), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx || 0, ry || 0, rz || 0)),
      new THREE.Vector3(sx === undefined ? 1 : sx, sy === undefined ? 1 : sy, sz === undefined ? 1 : sz));
  }
  function arrowGeo() {            // along +Z, tip at z = +24, tail at z = -24
    var wood = [0.5, 0.36, 0.22], steel = [0.82, 0.86, 0.92], fl = [0.86, 0.84, 0.78], band = [0.7, 0.18, 0.12], parts = [];
    parts.push({ g: new THREE.CylinderGeometry(0.75, 0.75, 40, 6), c: wood, m: M(0, 0, -2, PI / 2) });
    parts.push({ g: new THREE.ConeGeometry(2.5, 9, 4), c: steel, m: M(0, 0, 20, PI / 2) });
    parts.push({ g: new THREE.CylinderGeometry(1.0, 1.0, 2.2, 6), c: band, m: M(0, 0, 14.6, PI / 2) });
    for (var i = 0; i < 3; i++) parts.push({ g: new THREE.BoxGeometry(0.3, 4.6, 10), c: i === 0 ? band : fl, m: M(0, 0, -17, 0, 0, i * TAU / 3).multiply(M(0, 2.4, 0)) });
    return mergeGeo(parts);
  }
  function plateGeo() {            // heater-shield plate, ≈1 wide × 1.3 tall, facing +Z
    var sh = new THREE.Shape();
    sh.moveTo(-0.5, 0.62); sh.lineTo(0.5, 0.62); sh.lineTo(0.5, 0.05); sh.quadraticCurveTo(0.46, -0.44, 0, -0.7); sh.quadraticCurveTo(-0.46, -0.44, -0.5, 0.05); sh.lineTo(-0.5, 0.62);
    var ex = new THREE.ExtrudeGeometry(sh, { depth: 0.07, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.035, bevelSegments: 1, curveSegments: 5 });
    var steel = [0.6, 0.65, 0.73], gold = [0.9, 0.7, 0.3];
    return mergeGeo([
      { g: ex, c: steel, m: M(0, 0, -0.05) },
      { g: new THREE.SphereGeometry(0.15, 8, 6), c: gold, m: M(0, 0.05, 0.1, 0, 0, 0, 1, 1, 0.55) },
      { g: new THREE.BoxGeometry(0.07, 1.16, 0.05), c: gold, m: M(0, 0, 0.075) },
      { g: new THREE.BoxGeometry(0.86, 0.07, 0.05), c: gold, m: M(0, 0.36, 0.075) }
    ]);
  }
  function trapGeo() {             // jaw trap: disc + teeth + amber core. radius ≈ 1, lying in XZ
    var iron = [0.26, 0.25, 0.27], brass = [0.62, 0.47, 0.22], amber = [1, 0.66, 0.15], parts = [], i;
    parts.push({ g: new THREE.CylinderGeometry(1, 1.08, 0.2, 14), c: iron, m: M(0, 0.1, 0) });
    parts.push({ g: new THREE.TorusGeometry(0.98, 0.09, 5, 16), c: brass, m: M(0, 0.2, 0, PI / 2) });
    for (i = 0; i < 10; i++) { var a = i * TAU / 10; parts.push({ g: new THREE.ConeGeometry(0.14, 0.5, 4), c: [0.5, 0.5, 0.54], m: M(cos(a) * 0.86, 0.42, sin(a) * 0.86, sin(a) * -0.35, 0, cos(a) * 0.35) }); }
    parts.push({ g: new THREE.SphereGeometry(0.36, 8, 6), c: amber, m: M(0, 0.3, 0, 0, 0, 0, 1, 0.7, 1) });
    return mergeGeo(parts);
  }

  /* ribbons ---------------------------------------------------------------- */
  var RIB_SEG = 640, rib = null, RB_MAX = 72;
  var rbx = new Float32Array(RB_MAX), rby = new Float32Array(RB_MAX), rbz = new Float32Array(RB_MAX), rbw = new Float32Array(RB_MAX),
    rbr = new Float32Array(RB_MAX), rbg = new Float32Array(RB_MAX), rbb = new Float32Array(RB_MAX), rba = new Float32Array(RB_MAX),
    rsx = new Float32Array(RB_MAX), rsy = new Float32Array(RB_MAX), rsz = new Float32Array(RB_MAX), rbn = 0, rbCover = 0;
  function ribInit(uniforms) {
    var g = new THREE.BufferGeometry(), nv = RIB_SEG * 4, idx = new Uint16Array(RIB_SEG * 6), i;
    rib = { n: 0, pos: new Float32Array(nv * 3), colr: new Float32Array(nv * 4), uv: new Float32Array(nv * 3) };
    for (i = 0; i < RIB_SEG; i++) { idx[i * 6] = i * 4; idx[i * 6 + 1] = i * 4 + 1; idx[i * 6 + 2] = i * 4 + 2; idx[i * 6 + 3] = i * 4 + 2; idx[i * 6 + 4] = i * 4 + 1; idx[i * 6 + 5] = i * 4 + 3; }
    rib.aPos = new THREE.BufferAttribute(rib.pos, 3); rib.aCol = new THREE.BufferAttribute(rib.colr, 4); rib.aUv = new THREE.BufferAttribute(rib.uv, 3);
    rib.aPos.setUsage(THREE.DynamicDrawUsage); rib.aCol.setUsage(THREE.DynamicDrawUsage); rib.aUv.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', rib.aPos); g.setAttribute('aColor', rib.aCol); g.setAttribute('aUv', rib.aUv); g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6); g.setDrawRange(0, 0);
    rib.geo = g;
    rib.mesh = new THREE.Mesh(g, fxMat(RIB_V, RIB_F, uniforms));
    rib.mesh.frustumCulled = false; rib.mesh.renderOrder = 56; rib.mesh.matrixAutoUpdate = false;
  }
  function rbBegin(cover) { rbn = 0; rbCover = cover || 0; }
  function rbPt(x, y, z, w, r, g, b, a) {
    if (rbn >= RB_MAX) return;
    rbx[rbn] = x; rby[rbn] = y; rbz[rbn] = z; rbw[rbn] = w; rbr[rbn] = r; rbg[rbn] = g; rbb[rbn] = b; rba[rbn] = a; rbn++;
  }
  function rbEnd() {
    var n = rbn, i, cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    if (n < 2) return;
    for (i = 0; i < n; i++) {
      var i0 = i > 0 ? i - 1 : 0, i1 = i < n - 1 ? i + 1 : n - 1;
      var tx = rbx[i1] - rbx[i0], ty = rby[i1] - rby[i0], tz = rbz[i1] - rbz[i0];
      var vx = cx - rbx[i], vy = cy - rby[i], vz = cz - rbz[i];
      var sx = ty * vz - tz * vy, sy = tz * vx - tx * vz, sz = tx * vy - ty * vx, l = sqrt(sx * sx + sy * sy + sz * sz) || 1, w = rbw[i] * 0.5 / l;
      rsx[i] = sx * w; rsy[i] = sy * w; rsz[i] = sz * w;
    }
    var pos = rib.pos, cl = rib.colr, uv = rib.uv;
    for (i = 0; i < n - 1; i++) {
      if (rib.n >= RIB_SEG) return;
      var o = rib.n * 12, c = rib.n * 16, k, j;
      for (k = 0; k < 2; k++) {
        j = i + k;
        pos[o] = rbx[j] - rsx[j]; pos[o + 1] = rby[j] - rsy[j]; pos[o + 2] = rbz[j] - rsz[j];
        pos[o + 3] = rbx[j] + rsx[j]; pos[o + 4] = rby[j] + rsy[j]; pos[o + 5] = rbz[j] + rsz[j];
        uv[o] = j / (n - 1); uv[o + 1] = 0; uv[o + 2] = rbCover; uv[o + 3] = j / (n - 1); uv[o + 4] = 1; uv[o + 5] = rbCover;
        cl[c] = rbr[j]; cl[c + 1] = rbg[j]; cl[c + 2] = rbb[j]; cl[c + 3] = rba[j];
        cl[c + 4] = rbr[j]; cl[c + 5] = rbg[j]; cl[c + 6] = rbb[j]; cl[c + 7] = rba[j];
        o += 6; c += 8;
      }
      rib.n++;
    }
  }
  function ribFlush() {
    var n = rib.n;
    rib.geo.setDrawRange(0, n * 6); rib.mesh.visible = n > 0;
    if (n > 0) {
      rib.aPos.updateRange.count = n * 12; rib.aCol.updateRange.count = n * 16; rib.aUv.updateRange.count = n * 12;
      rib.aPos.needsUpdate = true; rib.aCol.needsUpdate = true; rib.aUv.needsUpdate = true;
    }
    rib.n = 0;
  }

  /* lights + shake --------------------------------------------------------- */
  var lights = [], LT = [];
  function flash(x, y, z, c, inten, dur) {
    if (!ready) return;
    var best = 0, i;
    for (i = 1; i < LT.length; i++) if (LT[i].cur < LT[best].cur) best = i;
    var L = LT[best];
    if (L.cur > inten * 1.2) return;
    L.t = 0; L.dur = dur || 0.3; L.i0 = inten; L.cur = inten; L.hold = 0;
    y += GB; lights[best].position.set(x, max(20 + GB, y), z); lights[best].color.setRGB(c.r, c.g, c.b);
  }
  var trauma = 0, shakeOut = { x: 0, y: 0, z: 0 };
  function addShake(amt, x, z) {
    var f = 1;
    if (havePlayer && x !== undefined) { var dx = x - playerX, dz = z - playerZ; f = 1 - sqrt(dx * dx + dz * dz) / 1100; if (f < 0.25) f = 0.25; }
    trauma = min(1, max(trauma, amt * f) + amt * f * 0.25);
  }

  /* ------------------------------------------------------------------ transient effects (pooled) */
  var FXN = 320, fxPool = [], fxActive = [];
  function Fx() { this.fn = null; this.t = 0; this.dur = 1; this.delay = 0; this.u = null; this.p = null;
    this.x = 0; this.y = 0; this.z = 0; this.x1 = 0; this.y1 = 0; this.z1 = 0; this.r = 1; this.g = 1; this.b = 1; this.al = 1;
    this.a = 0; this.b2 = 0; this.c = 0; this.d = 0; this.e = 0; this.f = 0; this.h = 0; this.seed = 0; this.acc = 0; this.started = false; this.bx = 0; this.bz = 0; this.gf = 0; }
  function fx(fn, dur, delay) {
    var e = fxPool.length ? fxPool.pop() : null;
    if (!e) { if (fxActive.length >= FXN) { e = fxActive.shift(); } else e = new Fx(); }
    e.fn = fn; e.t = 0; e.dur = dur; e.delay = delay || 0; e.u = null; e.p = null; e.al = 1; e.seed = rnd() * 100; e.acc = 0; e.started = false;
    e.a = e.b2 = e.c = e.d = e.e = e.f = e.h = 0; e.y = 0; e.y1 = 0; e.bx = 0; e.bz = 0; e.gf = 0;
    fxActive.push(e);
    return e;
  }
  function setC(e, c) { e.r = c.r; e.g = c.g; e.b = c.b; return e; }

  // ground decal: a=cell, b2=r0, c=r1, d=additive(0/1 → cover 1-d), e=rot speed, f=mode(0 pulse,1 hold), h=low layer
  function F_RING(e, k) {
    var s = e.b2 + (e.c - e.b2) * outCubic(k), a;
    if (e.f === 1) a = min(1, k * 12) * (1 - smooth(0.6, 1, k)); else if (e.f === 2) a = sin(min(1, k * 1.0) * PI); else a = min(1, k * 10) * (1 - k) * (1 - k * 0.5);
    gnd(e.h, e.a, e.x, e.z, s, e.seed + e.e * e.t, e.r, e.g, e.b, a * e.al * (e.d > 0.5 ? 0.72 : 1), e.d);
  }
  function ring(x, z, cell, r0, r1, c, al, dur, delay, add, rotSpd, mode, low) {
    var e = fx(F_RING, dur, delay); e.x = x; e.z = z; e.a = cell; e.b2 = r0; e.c = r1; setC(e, c); e.al = al; e.d = add === undefined ? 1 : add; e.e = rotSpd || 0; e.f = mode || 0; e.h = low ? 1 : 0;
    return e;
  }
  // slash: a=yaw(facing angle sim), b2=tilt(roll about forward), c=radius, d=arc(±), e=style, f=thickness(y scale), h=pitch
  function F_SLASH(e, k) {
    var arc = abs(e.d), mid = arc * PI, x = e.x, y = e.y, z = e.z, rad = e.c;
    if (e.u) { x = e.u.x; z = e.u.y; y = (e.u.z || 0) + e.y; }
    if (e.e === 2) rad = e.c + (e.f - e.c) * outCubic(k);
    _q.setFromAxisAngle(AXY, mid - e.a);
    if (e.b2 !== 0) { _ax.set(cos(mid), 0, sin(mid)); _q2.setFromAxisAngle(_ax, e.b2); _q.multiply(_q2); }
    if (e.h !== 0) { _ax.set(-sin(mid), 0, cos(mid)); _q2.setFromAxisAngle(_ax, e.h); _q.multiply(_q2); }
    B.slash.put(x, y, z, rad, rad, rad, e.r, e.g, e.b, e.al, k, e.d, e.seed, e.e);
  }
  function slash(x, y, z, yaw, tilt, rad, arc, c, al, dur, delay, style) {
    var e = fx(F_SLASH, dur, delay); e.x = x; e.y = y + GB; e.z = z; e.a = yaw; e.b2 = tilt; e.c = rad; e.d = arc; setC(e, c); e.al = al; e.e = style || 0;
    return e;
  }
  // beam: a=r0, b2=r1, c=height, d=style, e=scroll, f=cover, h=rise (band travels up by h)
  function F_BEAM(e, k) {
    var x = e.x, y = e.y, z = e.z, r = e.a + (e.b2 - e.a) * outCubic(k), a;
    if (e.u) { x = e.u.x; z = e.u.y; y += (e.u.z || 0); }
    a = min(1, k * 7) * (1 - k) * (e.d === 1 ? 1 : (1 + (1 - k)));
    if (e.h) y += e.h * k;
    B.beam.add(x, y, z, 0, e.seed, 0, r, e.c * (e.d === 0 ? (0.5 + 0.5 * outCubic(min(1, k * 3))) : 1), r, e.r, e.g, e.b, a * e.al, e.e, e.seed, e.d, e.f);
  }
  function beam(x, y, z, r0, r1, h, c, al, dur, delay, style, u) {
    var e = fx(F_BEAM, dur, delay); e.x = x; e.y = y; e.z = z; e.a = r0; e.b2 = r1; e.c = h; setC(e, c); e.al = al; e.d = style || 0; e.e = 1.4; e.f = 0; e.u = u || null;
    if (u) { e.x = 0; e.z = 0; } else e.y += GB;
    return e;
  }
  // sphere pop: a=r0, b2=r1, c=type, d=fresnel pow, e=cover, f=mode (0 flash out, 1 form: outBack in & hold then fade)
  function F_SPHERE(e, k) {
    var x = e.x, y = e.y, z = e.z, r, a;
    if (e.u) { x += e.u.x; z += e.u.y; y += (e.u.z || 0); }
    if (e.f === 1) { r = e.a + (e.b2 - e.a) * outBack(min(1, k * 1.6)); a = min(1, k * 5) * (1 - smooth(0.55, 1, k)); }
    else if (e.f === 2) { r = e.a + (e.b2 - e.a) * outCubic(min(1, k * 1.5)); a = min(1, k * 3) * (1 - smooth(0.7, 1, k)); }
    else if (e.f === 3) { r = e.a + (e.b2 - e.a) * k * k; a = min(1, k * 4); }
    else { r = e.a + (e.b2 - e.a) * outCubic(k); a = (1 - k) * (1 - k); }
    B.sphere.add(x, y, z, 0, e.seed + e.t, 0, r, r, r, e.r, e.g, e.b, a * e.al, e.d, e.c, e.e, e.seed);
  }
  function sphere(x, y, z, r0, r1, c, al, dur, delay, type, u, mode) {
    var e = fx(F_SPHERE, dur, delay); e.x = x; e.y = y; e.z = z; e.a = r0; e.b2 = r1; setC(e, c); e.al = al; e.c = type === undefined ? 2 : type; e.d = 2.2; e.e = 0; e.f = mode || 0; e.u = u || null;
    if (u) { e.x = 0; e.z = 0; } else e.y += GB;
    return e;
  }
  // crystal spike erupting from the ground: a=radius, b2=height, c=lean x, d=lean z, e=cover, f=batch (0 crystal, 1 blob)
  function F_SPIKE(e, k) {
    var g = k < 0.18 ? outBack(k / 0.18) : 1, a = 1 - smooth(0.72, 1, k), sh = 1 - smooth(0.8, 1, k) * 0.5;
    (e.f ? B.blob : B.crystal).add(e.x, e.y, e.z, e.c, e.seed, e.d, e.a * (0.6 + 0.4 * g) * sh, e.b2 * g * sh, e.a * (0.6 + 0.4 * g) * sh, e.r, e.g, e.b, a * e.al, 0.7, e.seed, e.e, 1);
    if (!e.started && k > 0.75) { e.started = true; spawn(P.shard, 5, e.x, e.y + e.b2 * 0.5, e.z, e, 0.6); }
  }
  function spike(x, y, z, rad, h, c, dur, delay, cover, lean) {
    var e = fx(F_SPIKE, dur, delay); e.x = x; e.y = y + gh(x, z); e.z = z; e.a = rad; e.b2 = h; setC(e, c); e.e = cover === undefined ? 0.5 : cover;
    var l = lean === undefined ? 0.35 : lean; e.c = (rnd() - 0.5) * 2 * l; e.d = (rnd() - 0.5) * 2 * l;
    return e;
  }
  // static streak / bolt ribbon: a=width, b2=jag, c=cover, d=segments, e=arc height, f=flicker hz
  function F_STREAK(e, k) {
    var n = e.d | 0, i, s, fl = e.f ? Math.floor(e.t * e.f) : 0, a = (1 - k) * (1 - k * 0.5) * e.al, dx = e.x1 - e.x, dy = e.y1 - e.y, dz = e.z1 - e.z;
    var l = sqrt(dx * dx + dz * dz) || 1, px = -dz / l, pz = dx / l;
    rbBegin(e.c);
    for (i = 0; i <= n; i++) {
      s = i / n;
      var j = e.b2 ? (hash(e.seed + i * 3.7 + fl * 13.1) - 0.5) * 2 * e.b2 * (i === 0 || i === n ? 0.2 : 1) : 0, j2 = e.b2 ? (hash(e.seed * 1.7 + i * 5.1 + fl * 7.3) - 0.5) * 2 * e.b2 : 0;
      var vertical = abs(dy) > l;
      var bw = 4 * s * (1 - s) * min(1, k * 5);
      var X = e.x + dx * s + (vertical ? j : px * j) + e.bx * bw, Z = e.z + dz * s + (vertical ? j2 : pz * j) + e.bz * bw;
      rbPt(X, (e.gf ? gh(e.x + dx * s, e.z + dz * s) : 0) + e.y + dy * s + (vertical ? 0 : j2 * 0.5) + e.e * 4 * s * (1 - s), Z,
        e.a * (e.h ? (0.35 + 0.65 * sin(s * PI)) : 1) * (0.6 + 0.4 * (1 - k)), e.r, e.g, e.b, a * (e.h ? sin(min(1, (s + 0.05)) * PI * 0.999) * 0.9 + 0.1 : 1));
    }
    rbEnd();
  }
  function streak(x0, y0, z0, x1, y1, z1, w, c, al, dur, delay, jag, cover, segs) {
    var e = fx(F_STREAK, dur, delay); e.x = x0; e.y = y0 + GB; e.z = z0; e.x1 = x1; e.y1 = y1 + GB; e.z1 = z1; e.a = w; setC(e, c); e.al = al; e.b2 = jag || 0; e.c = cover || 0; e.d = segs || (jag ? 12 : 8); e.f = jag ? 28 : 0;
    return e;
  }
  function setBow(e, bx, bz) { e.bx = bx; e.bz = bz; }
  // streak that hugs the terrain: y0/y1 are heights above the ground, which is sampled along the segment every frame (follows stairs)
  function gstreak(x0, y0, z0, x1, y1, z1, w, c, al, dur, delay, jag, cover, segs) {
    var e = streak(x0, y0, z0, x1, y1, z1, w, c, al, dur, delay, jag, cover, segs); e.y = y0; e.y1 = y1; e.gf = 1; if (e.d < 12) e.d = 12;
    return e;
  }
  // make an emitter travel to (x1, z1), staying `y` above the ground along the way
  function trav(e, x1, y, z1) { e.c = 1; e.x1 = x1; e.z1 = z1; e.y = e.y1 = y; e.gf = 1; return e; }
  // delayed burst
  function F_BURST(e) { if (!e.started) { e.started = true; spawn(e.p, e.a, e.x, e.y, e.z, e, e.b2, e.x1, e.y1, e.z1); } }
  function burst(p, n, x, y, z, c, sc, delay, dx, dy, dz) {
    if (!delay) { spawn(p, n, x, y, z, c, sc, dx, dy, dz); return; }
    var e = fx(F_BURST, 0.01, delay); e.p = p; e.a = n; e.x = x; e.y = y + GB; e.z = z; setC(e, c || WHITE); e.b2 = sc || 1; e.x1 = dx || 0; e.y1 = dy || 0; e.z1 = dz || 0;
  }
  // emitter: a=rate, b2=scale, c=1 → travels x→x1 over life, d=1 → follow unit
  function F_EMIT(e, k, dt) {
    var x = e.x, y = e.y, z = e.z;
    if (e.c) { x += (e.x1 - e.x) * k; y += (e.y1 - e.y) * k; z += (e.z1 - e.z) * k; }
    if (e.u) { x += e.u.x; z += e.u.y; y += (e.u.z || 0); }
    if (e.gf) y += gh(x, z);
    e.acc += e.a * dt;
    var n = e.acc | 0; if (n > 0) { e.acc -= n; spawn(e.p, n, x, y, z, e, e.b2); }
  }
  function emitter(p, rate, x, y, z, c, dur, delay, sc, u) {
    var e = fx(F_EMIT, dur, delay); e.p = p; e.a = rate; e.x = x; e.y = y; e.z = z; setC(e, c || WHITE); e.b2 = sc || 1; e.u = u || null;
    if (u) { e.x = 0; e.z = 0; } else e.y += GB;
    return e;
  }
  // big glow sprite pop (immediate sprite animated): a=size0, b2=size1, c=sprite, d=rise
  function F_GLOW(e, k) {
    var x = e.x, y = e.y, z = e.z; if (e.u) { x += e.u.x; z += e.u.y; y += (e.u.z || 0); }
    PA.spr(x, y + e.d * k, z, e.a + (e.b2 - e.a) * outCubic(k), e.r, e.g, e.b, (1 - k) * (1 - k) * e.al * 0.8, e.seed + e.t * e.e, e.c);
  }
  function glow(x, y, z, s0, s1, c, al, dur, delay, sprite, u) {
    var e = fx(F_GLOW, dur, delay); e.x = x; e.y = y; e.z = z; e.a = s0; e.b2 = s1; setC(e, c); e.al = al; e.c = sprite || 0; e.e = sprite === 1 ? 0.8 : 0; e.u = u || null;
    if (u) { e.x = 0; e.z = 0; } else e.y += GB;
    return e;
  }
  // soul wisp rising
  function F_SOUL(e, k, dt) {
    var y = e.y + 190 * k * k + 20 * k, wob = sin(e.t * 5 + e.seed) * 10 * (1 - k), x = e.x + wob, z = e.z + cos(e.t * 4 + e.seed) * 8 * (1 - k), a = sin(min(1, k * 1.15) * PI);
    PA.spr(x, y, z, 46, e.r, e.g, e.b, a * 0.8, 0, 0);
    PA.spr(x, y, z, 30, 1, 1, 1, a, e.t * 2, 1);
    e.acc += dt * 46; var n = e.acc | 0; if (n) { e.acc -= n; spawn(P.soul, n, x, y - 4, z, e, 0.5); }
  }
  // firework shell: rises then bursts
  function F_FIREWORK(e, k) {
    if (k < 0.45) { var kk = k / 0.45, y = e.y * (0.25 + 0.75 * outCubic(kk)); PA.spr(e.x, y, e.z, 34, 1, 0.9, 0.7, 1, 0, 0); if (frame % 2 === 0) spawn(P.emberTrail, 1, e.x, y, e.z, e, 1); }
    else if (!e.started) {
      e.started = true;
      spawn(P.firework, 90, e.x, e.y, e.z, e, 1.1); spawn(P.fireworkTw, 30, e.x, e.y, e.z, WHITE, 1); spawn(P.firework, 36, e.x, e.y, e.z, GOLD, 0.55);
      spawn(P.confetti, 26, e.x, e.y, e.z, e, 1.2);
      glow(e.x, e.y, e.z, 100, 520, e, 1, 0.6, 0, 0); glow(e.x, e.y, e.z, 120, 380, WHITE, 1, 0.35, 0, 1);
      flash(e.x, e.y * 0.6, e.z, e, 2.4, 0.5);
    }
  }
  // prism / amber forming around a unit: a=1 amber
  function F_ENCASE(e, k) {
    var u = e.u; if (!u) return;
    var x = u.x, z = u.y, y = (u.z || 0);
    var g = 1 - outCubic(k);
    if (e.a) B.blob.add(x, y + 46, z, 0, e.seed + k * 2, 0, 34 + g * 40, 56 + g * 50, 34 + g * 40, e.r, e.g, e.b, (1 - k) * 0.9, 1.2, e.seed, 0, 1);
    else B.crystal.add(x, y - 10 - g * 20, z, 0, e.seed + k * 3, 0, 36 + g * 46, 130 + g * 90, 36 + g * 46, e.r, e.g, e.b, (1 - k) * 0.9, 1.4, e.seed, 0, 1);
  }

  // spectral dread face (camera-facing, built from atlas sprites): s = size, al = alpha, jit = jitter amount
  function dreadFace(x, y, z, s, al, t, jit, vio) {
    var vx = x - camera.position.x, vz = z - camera.position.z, l = sqrt(vx * vx + vz * vz) || 1, rx = -vz / l, rz = vx / l;
    if (jit) { var q = Math.floor(t * 17); x += (hash(q) - 0.5) * jit; y += (hash(q + 5.3) - 0.5) * jit; z += (hash(q + 9.1) - 0.5) * jit; }
    var fx_ = -vx / l * s * 0.06, fz_ = -vz / l * s * 0.06, e = s * 0.2, gp = 0.75 + 0.25 * sin(t * 29);
    if (s > 30) {
      PN.spr(x, y + s * 0.08, z, s * 1.3, 0.1, 0.05, 0.24, 0.95 * al, t * 0.6, SPR.smoke);
      PN.spr(x, y - s * 0.3, z, s * 0.95, 0.07, 0.03, 0.17, 0.95 * al, -t * 0.5, SPR.smoke);
      PA.spr(x, y, z, s * 1.7, 0.4, 0.26, 0.9, 0.3 * al, 0, SPR.glow);
    } else PN.spr(x, y, z, s * 1.5, 0.08, 0.04, 0.2, 0.9 * al, 0, SPR.glow);
    x += fx_; z += fz_;
    var er = vio ? 0.75 : 0.6, eg = vio ? 0.55 : 1, eb = vio ? 1 : 0.3, ey = y + s * 0.14;
    PA.spr(x - rx * e, ey, z - rz * e, s * 0.36, er, eg, eb, al * gp, EYE_ROT, SPR.flame);
    PA.spr(x + rx * e, ey, z + rz * e, s * 0.36, er, eg, eb, al * gp, -EYE_ROT, SPR.flame);
    PA.spr(x - rx * e, ey, z - rz * e, s * 0.34, er, eg, eb, al * 0.6, 0, SPR.glow);
    PA.spr(x + rx * e, ey, z + rz * e, s * 0.34, er, eg, eb, al * 0.6, 0, SPR.glow);
    PA.spr(x - rx * e, ey, z - rz * e, s * 0.13, 1, 1, 0.9, al, 0, SPR.glow);
    PA.spr(x + rx * e, ey, z + rz * e, s * 0.13, 1, 1, 0.9, al, 0, SPR.glow);
    if (s > 30) PN.spr(x, y - s * 0.3, z, s * 0.3, 0.01, 0, 0.03, al, 0, SPR.glow);
    PA.spr(x, y - s * 0.3, z, s * (0.4 + (s > 30 ? 0.06 * sin(t * 23) : 0.12)), 0.62, 0.45, 1, al, 0, SPR.link);
  }
  var EYE_ROT = 2.0;
  // terrify: looming face over a unit. a=size
  function F_FACE(e, k) {
    var u = e.u, x = e.x, y = e.y, z = e.z; if (u) { x = u.x; z = u.y; y = (u.z || 0) + e.y; }
    var g = outBack(min(1, k * 3.2)), al = min(1, k * 9) * (1 - smooth(0.55, 1, k));
    dreadFace(x, y + 14 * k, z, e.a * (0.55 + 0.45 * g) * (1 + 0.25 * k), al, e.t + e.seed, 5);
  }
  // lifeleech: a wisp streaming from (x,y,z) to unit u's chest, with a ribbon tail. a=arc height
  function F_LEECH(e, k) {
    var u = e.u; if (!u) return;
    var tx = u.x, ty = (u.z || 0) + 50, tz = u.y, j, kk, s, b, hx = 0, hy = 0, hz = 0, al = min(1, k * 8) * e.al;
    rbBegin(0);
    for (j = 0; j < 7; j++) {
      kk = k * 1.25 - j * 0.045; kk = kk < 0 ? 0 : kk > 1 ? 1 : kk; s = kk * kk * (3 - 2 * kk); b = 4 * s * (1 - s);
      var px = e.x + (tx - e.x) * s + e.bx * b, py = e.y + (ty - e.y) * s + e.a * b + sin(e.seed + s * 9) * 5 * b, pz = e.z + (tz - e.z) * s + e.bz * b, m = j / 6;
      if (j === 0) { hx = px; hy = py; hz = pz; }
      rbPt(px, py, pz, 11 * (1 - m * 0.7), 0.61 + (0.5 - 0.61) * m, 0.89 + (0.3 - 0.89) * m, 0.29 + (1 - 0.29) * m, al * (1 - m) * 0.9);
    }
    rbEnd();
    if (k < 0.8) { PA.spr(hx, hy, hz, 22, 0.61, 0.89, 0.29, al, 0, SPR.glow); PA.spr(hx, hy, hz, 9, 1, 1, 0.9, al, 0, SPR.glow); }
    else if (!e.started) { e.started = true; spawn(P.twinkle, 2, tx, ty, tz, FEL, 0.9); glow(tx, ty, tz, 26, 80, FEL, 0.55, 0.25); }
  }
  // delayed shake + light: a=shake, b2=light intensity
  function F_KICK(e) { if (!e.started) { e.started = true; if (e.a) addShake(e.a, e.x, e.z); if (e.b2) flash(e.x, e.y, e.z, e, e.b2, 0.3); } }
  function kick(x, y, z, c, sh, li, delay) { var e = fx(F_KICK, 0.05, delay); e.x = x; e.y = y + GB; e.z = z; setC(e, c); e.a = sh; e.b2 = li; return e; }

  // ground orientation at (x, z): sets _q = (slope tilt · yaw `rot`) and returns the height a flat thing of half-size ~d should
  // sit at. On level ground this is exactly (yaw, ground height); on stairs the quad is tilted to the slope and lifted ~3.
  function gq(x, z, d, rot) {
    var h = gh(x, z);
    _q.setFromAxisAngle(AXY, rot);
    if (!G.groundH) return h;
    var a = gh(x + d, z), b = gh(x - d, z), c = gh(x, z + d), e = gh(x, z - d);
    if (a === h && b === h && c === h && e === h) return h;
    _v2.set((b - a) / (2 * d), 1, (e - c) / (2 * d)).normalize(); _q2.setFromUnitVectors(AXY, _v2); _q.premultiply(_q2);
    return max(h, (a + b + c + e) * 0.25) + 3;
  }
  function gnd(low, cell, x, z, rad, rot, r, g, b, a, add) {
    if (a <= 0.003) return;
    var y = gq(x, z, rad < 14 ? 14 : rad > 60 ? 60 : rad * 0.8, rot);
    (low ? B.gLow : B.gHigh).put(x, y + (low ? 0.35 : 0.65), z, rad, 1, rad, r, g, b, a, cell, add, 0, 0);
  }

  /* ------------------------------------------------------------------ helpers for unit geometry */
  function ux(u) { return u.x || 0; }
  function uz(u) { return u.y || 0; }
  function uy(u) { return (u.z || 0) - GB; }           // unit feet height (absolute at update time, relative to GB inside emit)
  var hp = { x: 0, y: 0, z: 0 }, hp2 = { x: 0, y: 0, z: 0, ok: false };
  function hands(u) {             // fills hp (right hand / cast focus) and hp2 (left hand, ok flag)
    hp2.ok = false;
    var m = G.unitModel ? G.unitModel(u) : null, s = m && m.userData && m.userData.sockets;
    if (s && s.handR && s.handR.getWorldPosition) {
      s.handR.getWorldPosition(_v3); hp.x = _v3.x; hp.y = _v3.y - GB; hp.z = _v3.z;
      if (s.handL && s.handL.getWorldPosition) { s.handL.getWorldPosition(_v3); hp2.x = _v3.x; hp2.y = _v3.y - GB; hp2.z = _v3.z; hp2.ok = true; }
      return;
    }
    var a = u.aim || 0;
    hp.x = ux(u) + cos(a) * 22; hp.y = uy(u) + 52; hp.z = uz(u) + sin(a) * 22;
  }
  function angTo(u, t) { return (t && t !== u) ? Math.atan2(t.y - u.y, t.x - u.x) : (u.aim || 0); }
  function involvesPlayer(a, b) { return (a && a.isPlayer) || (b && b.isPlayer); }

  /* ------------------------------------------------------------------ event handlers */
  function impactSparks(x, y, z, c, n, sc) { spawn(P.spark, n, x, y, z, c, sc || 1); glow(x, y, z, 30, 90 * (sc || 1), c, 0.9, 0.22); }
  function runeShatter(t, c) {     // interrupt: broken rune + shards over the head
    var x = ux(t), y = uy(t) + 104, z = uz(t);
    glow(x, y, z, 30, 150, WHITE, 1, 0.22, 0, 1);
    glow(x, y, z, 40, 90, c, 1, 0.5, 0, 13);
    spawn(P.rune, 7, x, y, z, c, 1); spawn(P.rune2, 4, x, y, z, WHITE, 1); spawn(P.shardOut, 14, x, y, z, c, 0.9); spawn(P.spark, 10, x, y, z, WHITE, 0.8);
    var e = slash(x, y, z, 0, 0, 8, 1, c, 1.2, 0.35, 0, 2); e.f = 52;
    flash(x, y, z, c, 1.6, 0.25);
  }
  // school-specific lingering layer (cinders / frost dust / rune motes / light motes / tendrils / leaves / grit); a little
  // different on every cast. Heights are relative to GB like every other emit-time helper.
  function linger(school, x, y, z, sc, c) {
    var n = ((3 + rnd() * 3) * sc) | 0, dl = 0.04 + rnd() * 0.08, sg = rnd() < 0.5 ? -1 : 1;
    switch (school) {
      case 'fire': burst(P.cinder, n + 3, x, max(8, y - 24), z, FIRE, sc, dl); burst(P.smoke, 2, x, y, z, WHITE, 0.7 * sc, dl + 0.12); break;
      case 'frost': burst(P.frostDust, n + 3, x, y, z, ICEW, sc, dl); ring(x, z, DEC.frost, 16 * sc, 36 * sc, FROST, 0.5, 1.5 + rnd() * 0.8, dl, 1, 0, 1, true); break;
      case 'arcane': burst(P.arcMote, n, x, max(8, y - 20), z, c || ARCANE, sc, dl); ring(x, z, DEC.cast, 22 * sc, 42 * sc, c || ARCANE, 0.5, 0.8 + rnd() * 0.4, dl, 1, sg * 1.3, 0, true); break;
      case 'holy': burst(P.holyMote, n + 2, x, max(8, y - 26), z, HOLY, sc, dl); ring(x, z, DEC.holy, 16 * sc, 36 * sc, HOLY, 0.4, 0.8 + rnd() * 0.4, dl, 1, sg * 0.7, 0, true); break;
      case 'shadow': burst(P.tendril, n, x, y, z, WHITE, sc, dl); burst(P.curseSmoke, 3, x, max(8, y - 24), z, WHITE, sc, dl + 0.1); break;
      case 'fel': burst(P.felEmber, n + 2, x, y, z, FEL, 0.7 * sc, dl); burst(P.tendril, 2, x, y, z, WHITE, sc, dl); break;
      case 'nature': burst(P.leafFall, n, x, y + 10, z, NATURE, sc, dl); burst(P.holyMote, 3, x, max(8, y - 26), z, LIME, sc, dl); break;
      default: burst(P.grit, n + 2, x, max(6, y - 30), z, WHITE, sc, 0); burst(P.dust, 2, x, 8, z, DUSTC, 0.6 * sc, dl);
    }
  }
  function genericImpact(d, c) {
    var t = d.target, x = d.x, z = d.y, y = (t ? uy(t) : 0) + 50;
    impactSparks(x, y, z, c, 14, 1); ring(x, z, DEC.soft, 10, 60, c, 0.8, 0.4);
  }

  // a crescent in front of the attacker. pitch lifts the arc's apex (so it faces an over-the-shoulder camera), roll leans it.
  function cut(u, a, roll, pitch, rad, arc, c, al, dur, delay, fwd, h) {
    var e = slash(ux(u) + cos(a) * fwd, uy(u) + h, uz(u) + sin(a) * fwd, a, roll, rad, arc, c, al, dur, delay, 0); e.h = pitch; return e;
  }
  var MELEE = {
    auto: function (u, t, a, d) {
      var sh = u.cls === 'shade', side = (frame & 1) ? 1 : -1;
      if (sh) cut(u, a, side * 0.9, 0.9, 40, side * 0.3, rgb(0.8, 0.95, 0.85), 0.8, 0.2, 0, 40, 46);
      else cut(u, a, side * 0.6, 0.95, 54, side * 0.34, TAN, 0.8, 0.26, 0, 36, 44);
      if (t) { var tx = ux(t), tz = uz(t); spawn(P.sparkCone, 6, tx, uy(t) + 50, tz, TAN, 0.7, -cos(a), 0.3, -sin(a)); spawn(P.dust, 2, tx, 6 + gh(tx, tz) - GB, tz, DUSTC, 0.6); glow(tx, uy(t) + 50, tz, 16, 60, WHITE, 0.7, 0.14); }
    },
    rending_blow: function (u, t, a) {
      cut(u, a, 0.4, 1.2, 70, 0.44, rgb(1, 0.1, 0.06), 1.25, 0.36, 0, 34, 40);
      cut(u, a, 0.4, 1.2, 60, 0.4, rgb(1, 0.55, 0.4), 0.7, 0.3, 0.03, 34, 40);
      cut(u, a, 0.46, 1.1, 78, 0.46, rgb(0.6, 0.02, 0.02), 0.8, 0.42, 0.02, 30, 40);
      addShake(0.22, ux(u), uz(u));
    },
    executioners_arc: function (u, t, a) {
      cut(u, a, -0.95, 0.85, 104, -0.52, rgb(1, 0.5, 0.16), 1.5, 0.5, 0, 26, 48);
      cut(u, a, -0.95, 0.85, 92, -0.48, rgb(1, 0.92, 0.75), 1.2, 0.42, 0.02, 26, 48);
      cut(u, a, -1.0, 0.8, 116, -0.54, rgb(0.9, 0.1, 0.05), 0.9, 0.56, 0.02, 22, 48);
      spawn(P.dust, 6, ux(u) + cos(a) * 30, 6, uz(u) + sin(a) * 30, DUSTC, 1);
    },
    crippling_sweep: function () { /* visual comes from the aoe event */ },
    skullcrack: function (u, t, a) {
      cut(u, a, 0.25, 1.25, 36, 0.3, rgb(0.95, 0.95, 1), 1, 0.22, 0, 44, 58);
    },
    viper_strike: function (u, t, a) {
      cut(u, a, 0.8, 1.0, 54, 0.36, VENOM, 1.25, 0.28, 0, 38, 44);
      cut(u, a, -0.8, 1.0, 54, -0.36, VENOM, 1.25, 0.28, 0.09, 38, 44);
      cut(u, a, 0.8, 1.0, 46, 0.3, rgb(0.85, 1, 0.7), 0.7, 0.22, 0.01, 38, 44);
      cut(u, a, -0.8, 1.0, 46, -0.3, rgb(0.85, 1, 0.7), 0.7, 0.22, 0.1, 38, 44);
    },
    nerve_strike: function (u, t, a) {
      if (!t) return;
      streak(ux(u) + cos(a) * 20, uy(u) + 54, uz(u) + sin(a) * 20, ux(t), uy(t) + 62, uz(t), 7, YELLOW, 1.2, 0.2, 0, 0, 0, 4);
    },
    throat_jab: function (u, t, a) {
      if (!t) return;
      streak(ux(u) + cos(a) * 20, uy(u) + 56, uz(u) + sin(a) * 20, ux(t), uy(t) + 68, uz(t), 6, WHITE, 1, 0.16, 0, 0, 0, 4);
    }
  };

  var IMPACT = {
    auto: function (d, x, y, z) {                       // ranged auto (arrow)
      arrowHit(d, x, y, z, 1);
    },
    rending_blow: function (d, x, y, z, a) {
      spawn(P.blood, 22, x, y + 4, z, BLOODC, 1, cos(a) * 0.7, 0.55, sin(a) * 0.7);
      spawn(P.blood, 8, x, y, z, BLOODC, 0.6, -cos(a), 0.6, -sin(a));
      spawn(P.spark, 8, x, y, z, rgb(1, 0.3, 0.2), 0.8);
      glow(x, y, z, 24, 80, rgb(1, 0.12, 0.08), 0.9, 0.2);
      var e = ring(x + cos(a) * 26, z + sin(a) * 26, DEC.splat, 16, 30, rgb(0.34, 0.01, 0.01), 0.85, 5, 0.12, 0, 0, 1, true);
    },
    bull_rush: function (d, x, y, z, a) {
      ring(x, z, DEC.soft, 16, 150, rgb(1, 0.85, 0.6), 1, 0.5); ring(x, z, DEC.thin, 10, 190, WHITE, 0.6, 0.42);
      ring(x, z, DEC.crack, 60, 66, DARK, 0.7, 4.5, 0, 0, 0, 1, true);
      spawn(P.dustRing, 22, x, 8, z, DUSTC, 1); spawn(P.debris, 14, x, 6, z, DUSTC, 1); spawn(P.star, 6, x, y + 40, z, YELLOW, 1);
      spawn(P.sparkRing, 16, x, y, z, rgb(1, 0.85, 0.6), 1);
      sphere(x, y, z, 14, 80, rgb(1, 0.85, 0.6), 0.9, 0.24);
      flash(x, y, z, rgb(1, 0.8, 0.55), 2.2, 0.3); addShake(0.55, x, z);
    },
    executioners_arc: function (d, x, y, z, a) {
      sphere(x, y, z, 18, 100, rgb(1, 0.7, 0.4), 0.3, 0.22);
      glow(x, y, z, 80, 240, WHITE, 1, 0.2, 0, 1);
      spawn(P.sparkCone, 36, x, y, z, rgb(1, 0.6, 0.25), 1.3, cos(a), 0.4, sin(a)); spawn(P.spark, 20, x, y, z, WHITE, 1.1);
      spawn(P.blood, 14, x, y, z, BLOODC, 1.1, cos(a), 0.5, sin(a)); spawn(P.debris, 10, x, 6, z, DUSTC, 1); spawn(P.dustRing, 14, x, 8, z, DUSTC, 0.9);
      ring(x, z, DEC.soft, 16, 170, rgb(1, 0.6, 0.3), 1, 0.5); ring(x, z, DEC.crack, 78, 84, DARK, 0.8, 6, 0, 0, 0, 1, true);
      ring(x, z, DEC.crack, 70, 80, rgb(1, 0.4, 0.1), 0.9, 0.9, 0, 1, 0, 0, true);
      var e = slash(x, y, z, 0, 0, 10, 1, rgb(1, 0.75, 0.5), 1.2, 0.34, 0, 2); e.f = 120; e.h = 0.25;
      flash(x, y + 10, z, rgb(1, 0.65, 0.35), 3.4, 0.4); addShake(0.9, x, z);
    },
    skullcrack: function (d, x, y, z) {
      var hy = y + 28;
      glow(x, hy, z, 50, 190, WHITE, 1, 0.2, 0, 1); spawn(P.sparkRing, 18, x, hy, z, WHITE, 0.9); spawn(P.star, 5, x, hy + 8, z, YELLOW, 1);
      var e = slash(x, hy, z, 0, 0, 6, 1, WHITE, 1.3, 0.28, 0, 2); e.f = 60;
      addShake(0.3, x, z);
    },
    viper_strike: function (d, x, y, z, a) {
      spawn(P.venom, 20, x, y, z, VENOM, 1, cos(a) * 0.5, 0.7, sin(a) * 0.5); spawn(P.spark, 10, x, y, z, VENOM, 0.8);
      spawn(P.bubble, 6, x, y - 10, z, VENOM, 1); glow(x, y, z, 30, 100, VENOM, 0.9, 0.24);
      ring(x, z, DEC.splat, 14, 26, rgb(0.12, 0.3, 0.04), 0.7, 3.5, 0.1, 0, 0, 1, true);
      addShake(0.14, x, z);
    },
    nerve_strike: function (d, x, y, z, a) {
      var hy = y + 12;
      glow(x, hy, z, 30, 130, YELLOW, 1, 0.18, 0, 1); glow(x, hy, z, 16, 36, WHITE, 1, 0.3, 0, 0);
      spawn(P.sparkRing, 20, x, hy, z, YELLOW, 1.1); spawn(P.star, 5, x, hy + 30, z, YELLOW, 1);
      var e = slash(x, hy, z, a, 0, 4, 1, YELLOW, 1.4, 0.26, 0, 2); e.f = 54; e.h = PI / 2;
      e = slash(x, hy, z, a, 0, 4, 1, WHITE, 1, 0.2, 0.04, 2); e.f = 30; e.h = PI / 2;
      flash(x, hy, z, YELLOW, 1.4, 0.2); addShake(0.2, x, z);
    },
    throat_jab: function (d, x, y, z) {
      var hy = y + 18;
      glow(x, hy, z, 40, 150, WHITE, 1, 0.16, 0, 1); spawn(P.sparkRing, 12, x, hy, z, WHITE, 0.8); spawn(P.spark, 6, x, hy, z, rgb(0.8, 0.7, 1), 0.7);
      addShake(0.16, x, z);
    },
    ember_lance: function (d, x, y, z, a) {
      sphere(x, y, z, 20, 105, rgb(1, 0.55, 0.15), 1, 0.3); sphere(x, y, z, 10, 60, rgb(1, 0.95, 0.7), 1, 0.2);
      spawn(P.fireBall, 46, x, y, z, FIRE, 1.15); spawn(P.fire, 22, x, y - 14, z, FIRE, 1.1); spawn(P.ember, 44, x, y, z, FIRE, 1.3);
      spawn(P.sparkCone, 22, x, y, z, rgb(1, 0.7, 0.3), 1.2, cos(a), 0.4, sin(a));
      burst(P.smoke, 12, x, y + 12, z, WHITE, 1, 0.1);
      glow(x, y, z, 90, 280, rgb(1, 0.6, 0.25), 1, 0.25, 0, 1);
      ring(x, z, DEC.soft, 16, 150, rgb(1, 0.5, 0.15), 1, 0.45); ring(x, z, DEC.scorch, 62, 70, DARK, 0.82, 7, 0, 0, 0, 1, true);
      ring(x, z, DEC.scorch, 46, 54, rgb(1, 0.35, 0.05), 0.9, 1.3, 0, 1, 0, 0, true);
      emitter(P.fire, 26, x, 6, z, FIRE, 0.7, 0.1, 0.6);
      flash(x, y + 10, z, rgb(1, 0.55, 0.2), 3.6, 0.45); addShake(0.42, x, z);
    },
    glacial_spike: function (d, x, y, z, a) {
      spawn(P.shard, 26, x, y, z, ICEW, 1); spawn(P.shardOut, 12, x, y, z, FROST, 1.1); spawn(P.mist, 9, x, y - 10, z, WHITE, 1.1); spawn(P.flake, 12, x, y, z, ICEW, 1.4);
      sphere(x, y, z, 12, 70, FROST, 0.8, 0.26); glow(x, y, z, 50, 180, ICEW, 1, 0.2, 0, 1);
      ring(x, z, DEC.frost, 20, 74, ICEW, 0.9, 2.6, 0, 1, 0, 1, true); ring(x, z, DEC.soft, 10, 90, FROST, 0.8, 0.4);
      for (var i = 0; i < 4; i++) { var an = a + (i - 1.5) * 0.9 + rnd() * 0.4, r = 20 + rnd() * 16; spike(x + cos(an) * r, 0, z + sin(an) * r, 5 + rnd() * 3, 26 + rnd() * 22, ICEW, 0.9 + rnd() * 0.5, i * 0.03, 0.45, 0.5); }
      flash(x, y, z, FROST, 2, 0.3); addShake(0.2, x, z);
    },
    stasis_prism: function (d, x, y, z) {
      spawn(P.inwardBig, 40, x, y, z, ARCANE, 1); ring(x, z, DEC.arcane, 80, 44, ARCANE, 1, 0.6, 0, 1, 3);
      flash(x, y, z, ARCANE, 2, 0.35);
    },
    spell_rift: function (d, x, y, z, a) {
      var px = -sin(a), pz = cos(a), i, e;
      x -= cos(a) * 12; z -= sin(a) * 12;
      for (i = -1; i <= 1; i += 2) {                    // the two jagged lips of a tear, pulled apart in the middle
        e = streak(x, y - 50, z, x, y + 70, z, 10, rgb(0.85, 0.6, 1), 1.4, 0.55, 0, 4, 0, 14); e.h = 1; e.b2 = 4; e.e = 0; e.x1 = x; e.z1 = z; e.x += px * 0.01; setBow(e, px * 15 * i, pz * 15 * i);
        e = streak(x, y - 38, z, x, y + 58, z, 5, rgb(0.6, 0.35, 1), 1.1, 0.45, 0.04, 6, 0, 12); e.h = 1; setBow(e, px * 26 * i, pz * 26 * i);
      }
      e = streak(x, y - 50, z, x, y + 70, z, 30, rgb(0.05, 0.0, 0.14), 1, 0.55, 0, 0, 1, 10); e.h = 1;
      e = streak(x, y - 44, z, x, y + 64, z, 12, rgb(0.9, 0.8, 1), 1, 0.2, 0, 0, 0, 10); e.h = 1;
      spawn(P.inwardBig, 34, x, y + 10, z, ARCANE, 0.8); glow(x, y + 10, z, 60, 210, ARCANE, 1, 0.3, 0, 1);
      spawn(P.rune, 6, x, y + 10, z, ARCANE, 0.9); spawn(P.twinkle, 10, x, y + 10, z, rgb(0.85, 0.7, 1), 2.5);
      ring(x, z, DEC.arcane, 70, 30, ARCANE, 0.9, 0.5, 0, 1, -4);
      flash(x, y, z, ARCANE, 2, 0.3); addShake(0.18, x, z);
    },
    mending_light: function (d, x, y, z) { healColumn(d.target, x, z, 1); },
    renewing_bloom: function (d, x, y, z) {
      var t = d.target, e;
      e = emitter(P.petal, 46, x, 4, z, NATURE, 0.7, 0, 1, null); e = emitter(P.petalGlow, 24, x, 4, z, NATURE, 0.7, 0, 1, null);
      spawn(P.wisp, 14, x, 6, z, NATURE, 1); spawn(P.twinkleUp, 10, x, 20, z, rgb(0.8, 1, 0.6), 1);
      ring(x, z, DEC.nature, 20, 62, NATURE, 1, 1.0, 0, 1, 1.6, 2); ring(x, z, DEC.soft, 10, 80, NATURE, 0.7, 0.5);
      beam(x, 0, z, 30, 34, 110, NATURE, 0.5, 0.8, 0, 0, t);
      flash(x, y, z, NATURE, 1.2, 0.4);
    },
    aegis_of_dawn: function () { /* auraOn(aegis) */ },
    radiant_lash: function (d, x, y, z, a) {
      var e = streak(x + (rnd() - 0.5) * 50, 330, z + (rnd() - 0.5) * 50, x, y, z, 16, rgb(1, 0.92, 0.6), 1.5, 0.3, 0, 16, 0, 14);
      e = streak(x + (rnd() - 0.5) * 80, 330, z + (rnd() - 0.5) * 80, x, y, z, 7, WHITE, 1.2, 0.22, 0.03, 22, 0, 12);
      glow(x, y, z, 70, 250, rgb(1, 0.95, 0.75), 1, 0.25, 0, 1); sphere(x, y, z, 12, 64, HOLY, 0.9, 0.22);
      spawn(P.sparkCone, 16, x, y, z, HOLY, 1, cos(a), 0.5, sin(a)); spawn(P.flame, 12, x, y - 6, z, HOLY, 1.2); spawn(P.twinkle, 8, x, y, z, HOLY, 1.5);
      ring(x, z, DEC.holy, 24, 70, HOLY, 0.9, 0.5, 0, 1, 2); ring(x, z, DEC.scorch, 30, 34, rgb(1, 0.75, 0.3), 0.6, 0.8, 0, 1, 0, 0, true);
      flash(x, y + 20, z, HOLY, 2.8, 0.3); addShake(0.2, x, z);
    },
    purify: function (d, x, y, z) {
      var t = d.target, e;
      e = beam(x, 2, z, 27, 30, 16, WHITE, 1.3, 0.6, 0, 1, t); e.h = 92;
      e = beam(x, 2, z, 27, 30, 12, rgb(0.8, 0.95, 1), 1.1, 0.6, 0.14, 1, t); e.h = 92;
      e = beam(x, 2, z, 27, 30, 9, WHITE, 0.9, 0.6, 0.28, 1, t); e.h = 92;
      ring(x, z, DEC.thin, 20, 70, WHITE, 0.9, 0.5); ring(x, z, DEC.holy, 34, 46, rgb(0.85, 0.95, 1), 0.7, 0.8, 0, 1, -2, 2);
      emitter(P.twinkleUp, 40, x, 20, z, WHITE, 0.5, 0, 1, null); spawn(P.mote, 16, x, 10, z, rgb(0.8, 0.95, 1), 1);
      flash(x, y, z, WHITE, 1.3, 0.35);
    },
    hobbling_shot: function (d, x, y, z, a) {
      arrowHit(d, x, 22, z, 1);
      ring(x, z, DEC.chain, 64, 30, rgb(1, 0.85, 0.6), 1.2, 0.6, 0, 1, 3); ring(x, z, DEC.soft, 10, 70, TAN, 0.7, 0.35); spawn(P.dust, 6, x, 8, z, DUSTC, 0.8); spawn(P.link, 5, x, 20, z, TAN, 0.6); spawn(P.blood, 5, x, 22, z, BLOODC, 0.6, 0, 0.6, 0);
    },
    piercing_shot: function (d, x, y, z, a) {
      arrowHit(d, x, y, z, 1.9);
      var e = slash(x, y, z, a, 0, 6, 1, rgb(1, 0.95, 0.85), 1.2, 0.3, 0, 2); e.f = 80; e.h = PI / 2;
      e = slash(x - cos(a) * 20, y, z - sin(a) * 20, a, 0, 4, 1, TAN, 0.8, 0.26, 0.04, 2); e.f = 48; e.h = PI / 2;
      streak(x - cos(a) * 150, y, z - sin(a) * 150, x + cos(a) * 60, y, z + sin(a) * 60, 9, WHITE, 0.9, 0.22, 0, 0, 0, 6);
      spawn(P.blood, 10, x, y, z, BLOODC, 1, cos(a), 0.3, sin(a)); spawn(P.dustRing, 10, x, 8, z, DUSTC, 0.8);
      ring(x, z, DEC.soft, 12, 110, TAN, 0.8, 0.4);
      flash(x, y, z, rgb(1, 0.9, 0.75), 1.6, 0.25); addShake(0.34, x, z);
    },
    /* ----- Blightcaller ----- */
    withering_curse: function (d, x, y, z, a) {
      var i, e, t = d.target, bx = t ? ux(t) : x, bz = t ? uz(t) : z;
      ring(bx, bz, DEC.arcane, 84, 40, VIOLET, 1.1, 0.7, 0, 1, -3, 1); ring(bx, bz, DEC.disc, 30, 62, UMBRA, 0.7, 1.2, 0, 0, 0, 2, true);
      var fx_ = x - cos(a) * 9, fz_ = z - sin(a) * 9;
      glow(fx_, y + 6, fz_, 170, 70, rgb(0.7, 0.55, 1), 1.5, 0.6, 0, SPR.rune); glow(fx_, y + 6, fz_, 150, 90, VIOLET, 0.8, 0.6, 0, SPR.ring); glow(fx_, y + 6, fz_, 60, 170, rgb(0.8, 0.7, 1), 0.9, 0.2, 0, 1);
      for (i = 0; i < 6; i++) {                           // dark tendrils sinking into the body from above/around
        var an = a + PI + (i - 2.5) * 0.75 + (rnd() - 0.5) * 0.3, r = 46 + rnd() * 22, h = y + 30 + rnd() * 60;
        e = streak(bx + cos(an) * r, h, bz + sin(an) * r, x, y - 6 + rnd() * 16, z, 11, UMBRA, 1, 0.75, i * 0.03, 6, 1, 10); e.h = 1; e.e = 8; e.f = 9;
        e = streak(bx + cos(an) * r, h, bz + sin(an) * r, x, y - 6 + rnd() * 16, z, 2.5, VIOLET, 0.45, 0.5, i * 0.03, 6, 0, 10); e.h = 1; e.e = 8; e.f = 9;
      }
      spawn(P.smokeIn, 16, x, y, z, WHITE, 0.8); spawn(P.inward, 14, x, y, z, VIOLET, 1.1); spawn(P.rune, 4, x, y + 20, z, VIOLET, 0.5);
      flash(x, y, z, VIOLET, 1.3, 0.3);
    },
    cinder_brand: function (d, x, y, z, a) {
      var t = d.target, bx = t ? ux(t) : x, bz = t ? uz(t) : z, dl = 0.1, e;
      var mx = x - cos(a) * 9, mz = z - sin(a) * 9;
      glow(mx, y + 4, mz, 260, 70, FEL, 1.5, 0.2, 0, SPR.rune);                                  // the brand slams in …
      e = glow(mx, y + 4, mz, 74, 60, FELHOT, 1.8, 0.8, dl, SPR.rune);                            // … and sears
      glow(mx, y + 4, mz, 96, 80, FEL, 1, 0.8, dl, SPR.ring);
      glow(x, y, z, 50, 190, FELHOT, 0.8, 0.2, dl, 1); sphere(x, y, z, 10, 52, FEL, 0.6, 0.2, dl);
      burst(P.sparkCone, 22, x, y, z, FEL, 1.2, dl, -cos(a), 0.5, -sin(a)); burst(P.sparkUp, 18, x, y - 10, z, FELHOT, 0.9, dl); burst(P.felEmber, 20, x, y, z, FEL, 1, dl);
      burst(P.felFlame, 14, bx, y - 34, bz, FEL, 1.2, dl); burst(P.smoke, 5, x, y + 16, z, WHITE, 0.7, dl + 0.1);
      ring(bx, bz, DEC.soft, 12, 96, FEL, 0.9, 0.4, dl); ring(bx, bz, DEC.scorch, 40, 46, rgb(0.5, 0.9, 0.1), 0.8, 1.2, dl, 1, 0, 0, true);
      kick(x, y + 10, z, FEL, 0.14, 2.2, dl);
    },
    lifeleech: function (d, x, y, z, a) {
      var s = d.src, i, e;
      sphere(x, y, z, 16, 88, VIOLET, 0.9, 0.28); sphere(x, y, z, 8, 50, UMBRA, 0.9, 0.3).e = 1;
      spawn(P.shadowPuff, 10, x, y, z, WHITE, 0.8); spawn(P.sparkCone, 16, x, y, z, VIOLET, 1.1, -cos(a), 0.4, -sin(a)); spawn(P.spark, 10, x, y, z, LILAC, 0.9); spawn(P.felEmber, 8, x, y, z, FEL, 0.7);
      glow(x, y, z, 70, 250, VIOLET, 1, 0.26, 0, 1); glow(x, y, z, 40, 120, FEL, 0.7, 0.2);
      ring(x, z, DEC.soft, 14, 120, VIOLET, 0.9, 0.45); ring(x, z, DEC.disc, 30, 60, UMBRA, 0.6, 1.4, 0, 0, 0, 2, true);
      flash(x, y + 10, z, VIOLET, 2.4, 0.35); addShake(0.22, x, z);
      if (s && s !== d.target && s.x !== undefined) {     // the leech: wisps stream back to the caster
        var px = -sin(a), pz = cos(a);
        for (i = 0; i < 7; i++) {
          e = fx(F_LEECH, 0.5 + rnd() * 0.2, 0.06 + i * 0.05); e.u = s; e.x = x + (rnd() - 0.5) * 24; e.y = GB + y + (rnd() - 0.5) * 44; e.z = z + (rnd() - 0.5) * 24;
          var bw = (i % 2 ? 1 : -1) * (14 + rnd() * 34); setBow(e, px * bw, pz * bw); e.a = 6 + rnd() * 34; e.al = 1;
        }
        e = glow(0, 50, 0, 40, 130, FEL, 0.6, 0.5, 0.5, 0, s); ring(ux(s), uz(s), DEC.soft, 60, 20, FEL, 0.6, 0.45, 0.45);
      }
    },
    unravel: function (d, x, y, z, a) {
      var i, e, dl = 0.15, t = d.target, bx = t ? ux(t) : x, bz = t ? uz(t) : z;
      spawn(P.inwardBig, 34, x, y, z, VIOLET, 1); spawn(P.inward, 18, x, y, z, FEL, 1.2); spawn(P.smokeIn, 10, x, y, z, WHITE, 0.8);
      e = sphere(x, y, z, 92, 8, VIOLET, 0.9, 0.15, 0, 0); e.d = 2; e.f = 3; e = sphere(x, y, z, 74, 6, UMBRA, 0.9, 0.15, 0, 0); e.d = 0.8; e.e = 0.9; e.f = 3; ring(bx, bz, DEC.arcane, 90, 24, VIOLET, 1, 0.2, 0, 1, 6, 1);
      for (i = 0; i < 12; i++) {                          // threads tearing outward
        var an = i * TAU / 12 + rnd() * 0.5, el = (rnd() - 0.35) * 1.3, L = 62 + rnd() * 62, ce = cos(el), c = i % 3 === 0 ? FEL : (i % 3 === 1 ? VIOLET : LILAC);
        e = streak(x, y, z, x + cos(an) * ce * L, max(4, y + sin(el) * L), z + sin(an) * ce * L, i % 3 === 0 ? 4 : 6, c, 1.3, 0.34 + rnd() * 0.2, dl + rnd() * 0.04, 7, 0, 9); e.h = 1; e.e = (rnd() - 0.5) * 10;
      }
      sphere(x, y, z, 8, 58, VIOLET, 0.5, 0.22, dl); sphere(x, y, z, 6, 40, FEL, 0.5, 0.2, dl + 0.03);
      e = slash(x, y, z, a, 0, 8, 1, VIOLET, 1, 0.3, dl, 2); e.f = 74; e.h = PI / 2;
      glow(x, y, z, 60, 200, rgb(0.7, 0.55, 1), 0.55, 0.2, dl, 1); glow(x, y, z, 50, 150, FEL, 0.6, 0.3, dl);
      burst(P.sparkRing, 22, x, y, z, VIOLET, 1.1, dl); burst(P.spark, 16, x, y, z, FEL, 1, dl); burst(P.shardOut, 10, x, y, z, LILAC, 0.8, dl); burst(P.shadowPuff, 6, x, y, z, WHITE, 0.8, dl + 0.05);
      ring(bx, bz, DEC.soft, 14, 130, VIOLET, 1, 0.45, dl); ring(bx, bz, DEC.crack, 40, 58, rgb(0.5, 0.3, 0.9), 0.7, 1.4, dl, 1, 0, 1, true);
      kick(x, y, z, VIOLET, 0.3, 2.6, dl);
    },
    terrify: function (d, x, y, z, a) {
      var t = d.target, bx = t ? ux(t) : x, bz = t ? uz(t) : z;
      spawn(P.smokeIn, 22, bx, y + 20, bz, WHITE, 1.1); spawn(P.inwardBig, 16, bx, y + 30, bz, VIOLET, 0.9);
      glow(bx, y + 40, bz, 90, 260, VIOLET, 0.8, 0.3); ring(bx, bz, DEC.soft, 120, 16, VIOLET, 0.9, 0.4); ring(bx, bz, DEC.disc, 40, 76, UMBRA, 0.8, 1.2, 0, 0, 0, 2, true);
      flash(bx, y + 40, bz, VIOLET, 1.6, 0.35); addShake(0.14, bx, bz);
    },
    umbral_ward: function () { /* auraOn(umbral_ward) */ },
    quick_volley: function (d, x, y, z, a) {
      for (var i = 0; i < 3; i++) {
        var oy = (i - 1) * 13, del = i * 0.07;
        burst(P.sparkCone, 7, x, y + oy, z, TAN, 0.8, del, -cos(a), 0.3, -sin(a)); burst(P.splinter, 5, x, y + oy, z, WHITE, 1, del, -cos(a), 0.4, -sin(a));
        glow(x, y + oy, z, 20, 70, rgb(1, 0.92, 0.8), 0.9, 0.16, del);
      }
      addShake(0.16, x, z);
    }
  };
  function arrowHit(d, x, y, z, sc) {
    var s = d.src, a = s ? Math.atan2(z - uz(s), x - ux(s)) : 0;
    spawn(P.sparkCone, Math.round(8 * sc), x, y, z, TAN, 0.8 * sc, -cos(a), 0.35, -sin(a));
    spawn(P.splinter, Math.round(6 * sc), x, y, z, WHITE, sc, -cos(a), 0.4, -sin(a));
    spawn(P.dust, 2, x, y - 10, z, DUSTC, 0.5 * sc);
    glow(x, y, z, 20, 70 * sc, rgb(1, 0.92, 0.8), 0.9, 0.18);
  }
  function healColumn(t, x, z, big) {
    var c = HOLY;
    beam(x, 0, z, 22, 30, 210, c, 1.25, 1.0, 0, 0, t); beam(x, 0, z, 12, 15, 260, rgb(1, 0.97, 0.8), 1.1, 0.8, 0.05, 0, t);
    ring(x, z, DEC.holy, 24, 62, c, 1, 1.0, 0, 1, 1.2, 2); ring(x, z, DEC.soft, 10, 96, c, 0.8, 0.5);
    emitter(P.twinkleUp, 46, x, 10, z, c, 0.7, 0, 1.1, null); emitter(P.mote, 50, x, 6, z, rgb(1, 0.95, 0.7), 0.7, 0, 1, null); spawn(P.plus, 5, x, 40, z, rgb(1, 0.95, 0.7), 1);
    glow(x, 60 + (t ? uy(t) : 0), z, 60, 190, c, 0.9, 0.5);
    flash(x, 70, z, c, 2.2, 0.6);
  }

  var AOE = {
    crippling_sweep: function (d, x, z, r, u) {
      var y = (u ? uy(u) : 0) + 40, e;
      e = slash(x, y, z, 0, 0, r * 1.04, 1, STEEL, 1.2, 0.46, 0, 1); e.u = u; e.y = 40;
      e = slash(x, y + 3, z, 0.25, 0, r * 0.86, 1, WHITE, 0.6, 0.4, 0.02, 1); e.u = u; e.y = 43;
      e = slash(x, y - 14, z, 0.5, 0, r * 1.1, 1, rgb(0.9, 0.3, 0.2), 0.5, 0.5, 0.04, 1); e.u = u; e.y = 26;
      ring(x, z, DEC.soft, 30, r * 1.15, STEEL, 0.7, 0.45); ring(x, z, DEC.thin, r * 0.5, r * 1.08, WHITE, 0.6, 0.4, 0.05);
      spawn(P.dustRing, 20, x, 8, z, DUSTC, 0.8);
      for (var i = 0; i < 10; i++) { var a = i * TAU / 10 + rnd(); burst(P.spark, 3, x + cos(a) * r * 0.95, y, z + sin(a) * r * 0.95, STEEL, 0.7, i * 0.022); }
      addShake(0.3, x, z);
    },
    frost_shackle: function (d, x, z, r) {
      ring(x, z, DEC.soft, 20, r * 1.12, ICEW, 1.2, 0.5); ring(x, z, DEC.thin, 10, r * 1.05, WHITE, 1, 0.4); ring(x, z, DEC.soft, 10, r * 0.8, FROST, 0.8, 0.6, 0.08);
      ring(x, z, DEC.frost, r * 0.5, r * 1.12, ICEW, 0.5, 3.4, 0, 1, 0, 1, true); ring(x, z, DEC.disc, r * 0.4, r * 1.0, rgb(0.6, 0.85, 1), 0.3, 3.0, 0, 1, 0, 1, true);
      var n = 14, i, e;
      for (i = 0; i < n; i++) {
        var a = i * TAU / n + rnd() * 0.25, rr = r * (0.9 + rnd() * 0.14), cx = x + cos(a) * rr, cz = z + sin(a) * rr, del = 0.1 + rnd() * 0.1;
        e = spike(cx, 0, cz, 7 + rnd() * 6, 34 + rnd() * 44, rgb(0.42, 0.74, 1), 1.5 + rnd() * 0.5, del, 0.65, 0.3); e.c += sin(a) * 0.3; e.d -= cos(a) * 0.3;
        if (i % 2) spike(cx + (rnd() - 0.5) * 22, 0, cz + (rnd() - 0.5) * 22, 4 + rnd() * 3, 16 + rnd() * 16, FROST, 1.3 + rnd() * 0.5, del + 0.05, 0.4, 0.6);
        at(cx, cz); burst(P.shard, 3, cx, 14, cz, ICEW, 0.6, del);
      }
      at(x, z);
      spawn(P.mistRing, 26, x, 14, z, WHITE, 1); spawn(P.flake, 26, x, 40, z, ICEW, 4);
      e = slash(x, 26, z, 0, 0, 20, 1, ICEW, 1, 0.45, 0, 2); e.f = r * 1.05;
      sphere(x, 40, z, 20, r * 0.7, FROST, 0.5, 0.35);
      flash(x, 60, z, FROST, 3, 0.45); addShake(0.3, x, z);
    },
    blinding_radiance: function (d, x, z, r, u) {
      var y = (u ? uy(u) : 0) + 56, e;
      ring(x, z, DEC.disc, 30, r * 1.25, rgb(1, 0.97, 0.8), 0.4, 0.45); ring(x, z, DEC.soft, 20, r * 1.12, WHITE, 0.9, 0.55); ring(x, z, DEC.thin, 10, r * 1.2, HOLY, 1, 0.45);
      ring(x, z, DEC.holy, 40, r * 0.9, HOLY, 0.9, 0.9, 0, 1, 1.5);
      e = slash(x, y, z, 0, 0, 10, 1, rgb(1, 0.97, 0.8), 1.0, 0.5, 0, 2); e.f = r * 1.1;
      e = slash(x, y + 12, z, 1, 0, 10, 1, HOLY, 1, 0.42, 0.04, 2); e.f = r * 0.8;
      sphere(x, y, z, 30, r * 0.7, rgb(1, 0.97, 0.82), 0.6, 0.36); sphere(x, y, z, 10, 60, WHITE, 0.8, 0.22);
      glow(x, y, z, 150, 480, rgb(1, 0.96, 0.8), 1, 0.4, 0, 1); glow(x, y, z, 80, 220, WHITE, 0.8, 0.22, 0, 0);
      spawn(P.sparkRing, 46, x, y, z, HOLY, 1.5); spawn(P.twinkle, 26, x, y, z, WHITE, 6);
      flash(x, y + 30, z, rgb(1, 0.95, 0.8), 5, 0.55); addShake(0.3, x, z);
    }
  };

  var BLINK = {
    bull_rush: function (d, x0, z0, x1, z1) {
      trav(emitter(P.dust, 150, x0, 8, z0, DUSTC, 0.3, 0, 0.9), x1, 8, z1);
      trav(emitter(P.debris, 50, x0, 6, z0, DUSTC, 0.3, 0, 0.6), x1, 6, z1);
      gstreak(x0, 44, z0, x1, 44, z1, 30, rgb(1, 0.8, 0.55), 0.5, 0.45, 0, 0, 0, 8); gstreak(x0, 20, z0, x1, 20, z1, 16, rgb(0.9, 0.3, 0.2), 0.45, 0.4, 0, 0, 0, 8);
      at(x0, z0); spawn(P.dustRing, 12, x0, 8, z0, DUSTC, 0.8); ring(x0, z0, DEC.soft, 10, 70, TAN, 0.6, 0.35);
    },
    phase_step: function (d, x0, z0, x1, z1) {
      var e = gstreak(x0, 50, z0, x1, 50, z1, 34, ARCANE, 1.1, 0.5, 0, 0, 0, 10);
      gstreak(x0, 62, z0, x1, 62, z1, 10, rgb(0.9, 0.8, 1), 1, 0.4, 0, 4, 0, 14); gstreak(x0, 30, z0, x1, 30, z1, 12, rgb(0.5, 0.6, 1), 0.8, 0.45, 0, 5, 0, 14);
      var n = 9, i; for (i = 1; i < n; i++) { at(x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n); burst(P.twinkle, 3, x0 + (x1 - x0) * i / n, 46, z0 + (z1 - z0) * i / n, ARCANE, 1.5, i * 0.012); }
      at(x0, z0); blinkEnd(x0, z0, ARCANE, 0.8); beam(x0, 0, z0, 20, 6, 150, ARCANE, 0.9, 0.4);
      at(x1, z1); blinkEnd(x1, z1, ARCANE, 1.1); beam(x1, 0, z1, 8, 24, 170, rgb(0.8, 0.6, 1), 1.1, 0.5);
      flash(x1, 60, z1, ARCANE, 2.2, 0.35);
    },
    shadowstep: function (d, x0, z0, x1, z1) {
      at(x0, z0); spawn(P.shadowPuff, 16, x0, 40, z0, WHITE, 1); spawn(P.wisp, 10, x0, 10, z0, SHADOW, 0.8);
      at(x1, z1); spawn(P.shadowPuff, 18, x1, 40, z1, WHITE, 1.05); spawn(P.inward, 22, x1, 46, z1, SHADOW, 1.2);
      gstreak(x0, 46, z0, x1, 46, z1, 26, rgb(0.05, 0.02, 0.12), 0.85, 0.45, 0, 3, 1, 12); gstreak(x0, 46, z0, x1, 46, z1, 7, SHADOW, 0.9, 0.35, 0, 5, 0, 12);
      ring(x0, z0, DEC.disc, 26, 52, rgb(0.03, 0.02, 0.07), 0.75, 1.1, 0, 0, 0, 1, true); ring(x1, z1, DEC.disc, 30, 56, rgb(0.03, 0.02, 0.07), 0.75, 1.1, 0, 0, 0, 1, true);
      ring(x1, z1, DEC.thin, 60, 18, SHADOW, 0.9, 0.35);
      glow(x1, 46, z1, 80, 30, SHADOW, 0.8, 0.3);
    },
    vault: function (d, x0, z0, x1, z1) {
      at(x0, z0);
      spawn(P.dustRing, 16, x0, 8, z0, DUSTC, 0.9); spawn(P.dust, 8, x0, 8, z0, DUSTC, 1); spawn(P.debris, 10, x0, 6, z0, DUSTC, 0.8);
      spawn(P.leafFall, 8, x0, 30, z0, WHITE, 1);
      ring(x0, z0, DEC.soft, 10, 76, TAN, 0.7, 0.35);
      var e = gstreak(x0, 30, z0, x1, 30, z1, 20, rgb(0.6, 0.9, 0.5), 0.55, 0.5, 0, 0, 0, 12); e.e = 46;
      e = gstreak(x0, 50, z0, x1, 50, z1, 8, WHITE, 0.5, 0.42, 0, 0, 0, 12); e.e = 46;
      at(x1, z1);
      burst(P.dustRing, 12, x1, 8, z1, DUSTC, 0.7, 0.33); burst(P.dust, 5, x1, 8, z1, DUSTC, 0.8, 0.33);
      ring(x1, z1, DEC.soft, 10, 60, TAN, 0.55, 0.3, 0.33);
    }
  };
  function blinkEnd(x, z, c, sc) {
    spawn(P.twinkle, 16, x, 48, z, c, 3 * sc); spawn(P.spark, 14, x, 48, z, c, 0.8 * sc); spawn(P.rune, 4, x, 50, z, c, 0.8);
    ring(x, z, DEC.arcane, 20, 56 * sc, c, 1, 0.6, 0, 1, 3, 2); glow(x, 50, z, 60, 190 * sc, c, 0.9, 0.3, 0, 1);
  }

  var AURA_ON = {
    iron_resolve: function (u, x, y, z) {
      ring(x, z, DEC.soft, 10, 100, STEEL, 0.9, 0.45); ring(x, z, DEC.thin, 90, 30, WHITE, 0.8, 0.3);
      spawn(P.sparkRing, 20, x, y + 46, z, STEEL, 0.9); sphere(x, 46, z, 74, 42, STEEL, 0.35, 0.35, 0, 0, u);
      glow(x, y + 50, z, 60, 160, STEEL, 0.8, 0.25, 0, 1); flash(x, y + 50, z, STEEL, 1.5, 0.3); addShake(0.12, x, z);
    },
    stasis_prism: function (u, x, y, z) {
      var e = fx(F_ENCASE, 0.45); e.u = u; setC(e, rgb(0.8, 0.55, 1)); e.a = 0;
      spawn(P.shardOut, 10, x, y + 60, z, ARCANE, 0.7); spawn(P.twinkle, 14, x, y + 50, z, ARCANE, 3);
      glow(x, y + 56, z, 80, 230, rgb(0.8, 0.6, 1), 1, 0.3, 0, 1); ring(x, z, DEC.thin, 20, 80, ARCANE, 1, 0.4);
    },
    phase_ward: function (u, x, y, z) { sphere(x, 46, z, 20, 62, ARCANE, 0.5, 0.4, 0, 1, u).d = 2; },
    frost_shackle: function (u, x, y, z) { spawn(P.shard, 8, x, y + 20, z, ICEW, 0.7); spawn(P.mist, 5, x, y + 14, z, WHITE, 1); },
    chilled: function (u, x, y, z) { spawn(P.flake, 8, x, y + 40, z, ICEW, 1.2); },
    venom: null,
    veil: function (u, x, y, z) {
      spawn(P.smokeIn, 30, x, y + 46, z, WHITE, 1); spawn(P.inwardBig, 26, x, y + 46, z, SHADOW, 0.9);
      ring(x, z, DEC.soft, 110, 14, SHADOW, 0.9, 0.4); ring(x, z, DEC.disc, 70, 26, rgb(0.03, 0.02, 0.07), 0.8, 0.8, 0, 0, 0, 1, true);
      burst(P.shadowPuff, 8, x, y + 40, z, WHITE, 0.7, 0.3); glow(x, y + 46, z, 130, 20, SHADOW, 0.7, 0.36);
    },
    shadow_haste: function (u, x, y, z) { ring(x, z, DEC.thin, 14, 60, SHADOW, 0.7, 0.3); },
    phantom_guard: function (u, x, y, z) {
      spawn(P.shadowPuff, 10, x, y + 40, z, WHITE, 0.9); spawn(P.wisp, 18, x, y + 6, z, SHADOW, 1);
      ring(x, z, DEC.soft, 12, 96, SHADOW, 0.9, 0.45); ring(x, z, DEC.arcane, 30, 54, SHADOW, 0.7, 0.7, 0, 1, -3, 2);
      var e = beam(x, 0, z, 34, 22, 110, SHADOW, 0.8, 0.5, 0, 2, u); e.f = 0.5;
      glow(x, y + 50, z, 70, 180, SHADOW, 0.7, 0.3);
    },
    renewing_bloom: null,
    aegis_of_dawn: function (u, x, y, z) {
      sphere(x, 46, z, 8, 56, rgb(1, 0.9, 0.55), 0.8, 0.55, 0, 0, u, 1).d = 2;
      var e = beam(x, 0, z, 44, 50, 20, HOLY, 1.2, 0.5, 0, 1, u); e.h = 96;
      ring(x, z, DEC.holy, 20, 64, HOLY, 1, 0.8, 0, 1, 2, 2); ring(x, z, DEC.soft, 12, 100, HOLY, 0.9, 0.45);
      spawn(P.sparkRing, 22, x, y + 46, z, HOLY, 0.9); spawn(P.twinkleUp, 14, x, y + 10, z, HOLY, 1.3);
      glow(x, y + 50, z, 70, 220, HOLY, 0.9, 0.35, 0, 1); flash(x, y + 60, z, HOLY, 2, 0.4);
    },
    sear: function (u, x, y, z) { spawn(P.flame, 8, x, y + 50, z, HOLY, 1.3); },
    blinded: function (u, x, y, z) { glow(x, y + 80, z, 40, 150, WHITE, 1, 0.3, 0, 1); spawn(P.twinkle, 8, x, y + 80, z, HOLY, 1.5); },
    amber_trap: function (u, x, y, z) {
      var e = fx(F_ENCASE, 0.4); e.u = u; setC(e, AMBER); e.a = 1;
      spawn(P.sparkUp, 12, x, y + 20, z, AMBER, 0.8);
    },
    wild_aspect: function (u, x, y, z) {
      var e;
      spawn(P.wisp, 40, x, y + 4, z, NATURE, 1.3); spawn(P.leafFall, 16, x, y + 50, z, WHITE, 1.5); spawn(P.petalGlow, 14, x, y + 4, z, NATURE, 1);
      ring(x, z, DEC.nature, 20, 78, NATURE, 1, 0.9, 0, 1, 2.4, 2); ring(x, z, DEC.soft, 12, 120, NATURE, 0.9, 0.5);
      e = beam(x, 0, z, 30, 40, 170, NATURE, 0.9, 0.7, 0, 0, u); e.e = 2.2;
      for (var i = 0; i < 3; i++) { e = slash(x, 20 + i * 26, z, i * 2.1, 0.12 * (i - 1), 40 - i * 4, 1, rgb(0.6, 1, 0.45), 1, 0.6, i * 0.07, 1); e.u = u; e.x = 0; e.z = 0; e.y = 20 + i * 26; }
      glow(x, y + 50, z, 60, 200, NATURE, 0.8, 0.35, 0, 1); flash(x, y + 50, z, NATURE, 1.8, 0.4);
    },
    withering_curse: function (u, x, y, z) { spawn(P.curseSmoke, 6, x, y + 10, z, WHITE, 1); },
    cinder_brand: function (u, x, y, z) { spawn(P.felFlame, 8, x, y + 8, z, FEL, 1.1); },
    terrified: function (u, x, y, z) {
      var e = fx(F_FACE, 0.8); e.u = u; e.x = x; e.z = z; e.y = 112; e.a = 72;
      spawn(P.shadowPuff, 8, x, y + 60, z, WHITE, 0.8); ring(x, z, DEC.thin, 20, 90, VIOLET, 0.8, 0.4);
    },
    umbral_ward: function (u, x, y, z) {
      var e = sphere(x, 46, z, 104, 54, UMBRA, 0.9, 0.5, 0, 0, u, 0); e.d = 0.7; e.e = 0.9; e.f = 2;
      e = sphere(x, 46, z, 100, 56, VIOLET, 0.8, 0.45, 0, 0, u, 0); e.d = 2.6; e.f = 2;
      spawn(P.smokeIn, 26, x, y + 46, z, WHITE, 1.1); spawn(P.inwardBig, 22, x, y + 46, z, VIOLET, 0.9); spawn(P.inward, 12, x, y + 46, z, FEL, 1.2);
      burst(P.sparkRing, 16, x, y + 46, z, FEL, 0.7, 0.3); glow(x, y + 48, z, 60, 190, VIOLET, 0.7, 0.35, 0.28);
      ring(x, z, DEC.soft, 120, 30, VIOLET, 0.9, 0.4); ring(x, z, DEC.arcane, 70, 44, VIOLET, 0.8, 0.7, 0, 1, 2, 2);
      flash(x, y + 50, z, VIOLET, 1.4, 0.4);
    },
    unbound: function (u, x, y, z) {
      spawn(P.link, 22, x, y + 44, z, GOLD, 1); spawn(P.shardOut, 16, x, y + 44, z, GOLD, 1); spawn(P.sparkRing, 26, x, y + 44, z, rgb(1, 0.92, 0.6), 1.2);
      sphere(x, 46, z, 20, 96, rgb(1, 0.88, 0.5), 0.35, 0.3, 0, 2, u); sphere(x, 46, z, 30, 76, GOLD, 0.7, 0.5, 0, 0, u);
      var e = slash(x, y + 46, z, 0, 0, 12, 1, rgb(1, 0.9, 0.55), 1.4, 0.42, 0, 2); e.f = 120;
      ring(x, z, DEC.chain, 30, 110, GOLD, 1, 0.55, 0, 1, 5); ring(x, z, DEC.soft, 12, 130, GOLD, 1, 0.45);
      glow(x, y + 48, z, 90, 300, rgb(1, 0.95, 0.7), 1, 0.3, 0, 1); flash(x, y + 50, z, GOLD, 3, 0.4); addShake(0.25, x, z);
    }
  };
  // auraOff by vis key: shatter when broken, soft fade otherwise
  var AURA_OFF = {
    prism: function (u, x, y, z, broke) {
      spawn(P.shardOut, broke ? 34 : 12, x, y + 52, z, rgb(0.8, 0.55, 1), 1.2); spawn(P.twinkle, 12, x, y + 50, z, ARCANE, 3);
      if (broke) { glow(x, y + 52, z, 80, 240, ARCANE, 1, 0.25, 0, 1); ring(x, z, DEC.soft, 16, 100, ARCANE, 0.9, 0.4); sphere(x, y + 50, z, 30, 80, ARCANE, 0.7, 0.25, 0, 0); flash(x, y + 50, z, ARCANE, 1.8, 0.25); }
    },
    amber: function (u, x, y, z, broke) {
      spawn(P.shardOut, broke ? 30 : 12, x, y + 46, z, AMBER, 1.2); spawn(P.sparkUp, 12, x, y + 30, z, AMBER, 0.8);
      if (broke) { glow(x, y + 46, z, 70, 210, AMBER, 1, 0.25, 0, 1); ring(x, z, DEC.soft, 16, 96, AMBER, 0.9, 0.4); flash(x, y + 46, z, AMBER, 1.6, 0.25); }
    },
    iceblock: function (u, x, y, z, broke) { spawn(P.shardOut, 30, x, y + 52, z, ICEW, 1.2); spawn(P.mist, 6, x, y + 30, z, WHITE, 0.9); ring(x, z, DEC.soft, 16, 100, FROST, 0.9, 0.4); flash(x, y + 50, z, FROST, 1.4, 0.25); },
    iceroot: function (u, x, y, z, broke) { spawn(P.shard, 18, x, y + 22, z, ICEW, 0.9); spawn(P.mist, 4, x, y + 14, z, WHITE, 0.9); ring(x, z, DEC.soft, 14, 66, FROST, 0.7, 0.35); },
    aegis: function (u, x, y, z, broke) {
      if (broke) { spawn(P.shardOut, 26, x, y + 46, z, HOLY, 1.3); glow(x, y + 46, z, 80, 220, HOLY, 0.9, 0.25, 0, 1); }
      sphere(x, 46, z, 50, 78, HOLY, broke ? 0.9 : 0.5, 0.3, 0, 0, u);
    },
    arcaneward: function (u, x, y, z, broke) {
      if (broke) spawn(P.shardOut, 20, x, y + 46, z, ARCANE, 1.2);
      sphere(x, 46, z, 48, 74, ARCANE, broke ? 0.9 : 0.5, 0.3, 0, 1, u);
    },
    stealth: function (u, x, y, z) { spawn(P.shadowPuff, 8, x, y + 40, z, WHITE, 0.8); ring(x, z, DEC.thin, 14, 70, SHADOW, 0.6, 0.3); },
    umbral: function (u, x, y, z, broke) {
      if (broke) { spawn(P.shardOut, 18, x, y + 46, z, VIOLET, 1.2); spawn(P.spark, 10, x, y + 46, z, FEL, 0.9); }
      spawn(P.shadowPuff, broke ? 10 : 5, x, y + 46, z, WHITE, 0.9); sphere(x, 46, z, 50, 78, VIOLET, broke ? 0.9 : 0.5, 0.3, 0, 0, u);
    },
    terror: function (u, x, y, z) { spawn(P.shadowPuff, 5, x, y + 70, z, WHITE, 0.6); },
    curse: function (u, x, y, z) { spawn(P.curseSmoke, 5, x, y + 20, z, WHITE, 1); },
    iron: function (u, x, y, z) { spawn(P.spark, 10, x, y + 46, z, STEEL, 0.7); },
    stun: function (u, x, y, z) { spawn(P.star, 4, x, y + 100, z, YELLOW, 0.8); }
  };

  var EV = {
    castStart: function (d) {
      var u = d.u; if (!u) return;
      var c = abCol(d.ab), x = ux(u), z = uz(u);
      ring(x, z, DEC.thin, 60, 30, c, 0.8, 0.4); hands(u); spawn(P.twinkle, 5, hp.x, hp.y, hp.z, c, 1);
    },
    castEnd: function (d) {
      var u = d.u; if (!u) return;
      if (d.ok === false) { hands(u); spawn(P.smokeTrail, 6, hp.x, hp.y, hp.z, WHITE, 1); spawn(P.spark, 6, hp.x, hp.y, hp.z, abCol(d.ab), 0.5); }
    },
    launch: function (d) {
      var u = d.u; if (!u) return;
      var c = abCol(d.ab), a = u.aim || 0, k = d.kind;
      if (d.ab === 'auto' && !k) return;
      hands(u);
      var x = hp.x, y = hp.y, z = hp.z, fx_ = cos(a), fz = sin(a);
      if (k === 'firebolt') {
        spawn(P.fireBall, 12, x, y, z, FIRE, 0.7); spawn(P.sparkCone, 14, x, y, z, FIRE, 1, fx_, 0.1, fz); glow(x, y, z, 50, 170, rgb(1, 0.6, 0.25), 1, 0.22, 0, 1);
        ring(ux(u), uz(u), DEC.soft, 16, 80, FIRE, 0.7, 0.35); flash(x, y, z, FIRE, 1.8, 0.25);
      } else if (k === 'icespike') {
        spawn(P.mist, 5, x, y, z, WHITE, 0.8); spawn(P.shardOut, 8, x, y, z, ICEW, 0.6); spawn(P.flake, 6, x, y, z, ICEW, 1); glow(x, y, z, 40, 140, ICEW, 1, 0.2, 0, 1);
        ring(ux(u), uz(u), DEC.frost, 20, 50, FROST, 0.6, 0.6, 0, 1, 0, 0, true);
      } else if (k === 'holybolt') {
        spawn(P.sparkCone, 12, x, y, z, HOLY, 0.9, fx_, 0.2, fz); spawn(P.twinkle, 5, x, y, z, HOLY, 1); glow(x, y, z, 50, 170, HOLY, 1, 0.2, 0, 1); flash(x, y, z, HOLY, 1.2, 0.2);
      } else if (k === 'shadowbolt') {
        spawn(P.shadowPuff, 5, x, y, z, WHITE, 0.5); spawn(P.sparkCone, 12, x, y, z, VIOLET, 0.9, fx_, 0.1, fz); spawn(P.felEmber, 5, x, y, z, FEL, 0.5);
        glow(x, y, z, 50, 170, VIOLET, 1, 0.22, 0, 1); ring(ux(u), uz(u), DEC.soft, 16, 80, VIOLET, 0.7, 0.35); flash(x, y, z, VIOLET, 1.4, 0.25);
      } else if (k === 'arrow' || k === 'heavyarrow' || k === 'volley') {
        var big = k === 'heavyarrow';
        spawn(P.sparkCone, big ? 10 : 4, x, y, z, TAN, big ? 0.9 : 0.6, fx_, 0.1, fz); glow(x, y, z, 14, big ? 90 : 50, rgb(1, 0.95, 0.85), 0.8, 0.14, 0, 1);
        if (big) { var e = slash(x + fx_ * 10, y, z + fz * 10, a, 0, 4, 1, rgb(1, 0.95, 0.85), 1, 0.25, 0, 2); e.f = 44; e.h = PI / 2; spawn(P.dustRing, 8, ux(u), 8, uz(u), DUSTC, 0.6); addShake(0.12, x, z); }
      } else {
        spawn(P.sparkCone, 8, x, y, z, c, 0.8, fx_, 0.1, fz); glow(x, y, z, 30, 110, c, 0.9, 0.2, 0, 1);
      }
    },
    impact: function (d) {
      var t = d.target, x = d.x, z = d.y;
      if (x === undefined && t) { x = ux(t); z = uz(t); }
      if (x === undefined) return;
      var y = (t ? uy(t) : 0) + 50, s = d.src, a = s ? Math.atan2(z - uz(s), x - ux(s)) : 0;
      if (s && t && s !== t && s.team !== t.team) { x -= cos(a) * 15; z -= sin(a) * 15; }   // hit the surface facing the attacker (a burst at the body's centre would be hidden inside it)
      var fn = IMPACT[d.ab];
      if (fn) { fn(d, x, y, z, a); if (d.ab !== 'auto' && fn.length) linger(abSchool(d.ab), x, y, z, 1, abCol(d.ab)); return; }
      if (d.ab === 'auto' || d.kind === 'arrow' || d.kind === 'heavyarrow' || d.kind === 'volley') { arrowHit(d, x, y, z, 1); return; }
      if (d.ab in IMPACT) return;
      genericImpact(d, abCol(d.ab)); linger(abSchool(d.ab), x, y, z, 1, abCol(d.ab));
    },
    melee: function (d) {
      var u = d.u; if (!u) return;
      var a = angTo(u, d.target), fn = MELEE[d.ab];
      if (fn) fn(u, d.target, a, d);
      else cut(u, a, 0.6, 0.95, 56, 0.36, abCol(d.ab), 1, 0.28, 0, 36, 44);
      if (d.ab !== 'auto' && involvesPlayer(u, d.target)) addShake(0.08);
    },
    aoe: function (d) {
      var x = d.x, z = d.y, u = d.u; if (x === undefined && u) { x = ux(u); z = uz(u); }
      if (x === undefined) return;
      var r = d.r || 120, fn = AOE[d.ab];
      linger(abSchool(d.ab), x, 30, z, 1.5, abCol(d.ab));
      if (fn) { fn(d, x, z, r, u); return; }
      var c = abCol(d.ab);
      ring(x, z, DEC.soft, 16, r * 1.1, c, 1, 0.5); ring(x, z, DEC.thin, 10, r, WHITE, 0.7, 0.4); spawn(P.sparkRing, 24, x, 40, z, c, 1.2); flash(x, 50, z, c, 2, 0.3);
    },
    blink: function (d) {
      var u = d.u, x0 = d.x0, z0 = d.y0, x1 = d.x1, z1 = d.y1;
      if (x1 === undefined && u) { x1 = ux(u); z1 = uz(u); }
      if (x0 === undefined) { x0 = x1; z0 = z1; }
      if (x1 === undefined) return;
      var fn = BLINK[d.ab];
      if (fn) { fn(d, x0, z0, x1, z1); return; }
      var c = abCol(d.ab);
      gstreak(x0, 46, z0, x1, 46, z1, 20, c, 0.9, 0.4, 0, 0, 0, 8); at(x0, z0); spawn(P.puff, 4, x0, 46, z0, c, 1); at(x1, z1); spawn(P.puff, 4, x1, 46, z1, c, 1); spawn(P.spark, 10, x1, 46, z1, c, 0.8);
    },
    heal: function (d) {
      var t = d.target; if (!t) return;
      var x = ux(t), z = uz(t), y = uy(t), ab = d.ab;
      if (ab === 'mending_light') { spawn(P.plus, 4, x, y + 44, z, rgb(1, 0.95, 0.7), 1); return; }
      if (ab === 'renewing_bloom') { spawn(P.petal, 5, x, y + 6, z, NATURE, 0.8); spawn(P.twinkleUp, 3, x, y + 30, z, rgb(0.7, 1, 0.5), 0.8); spawn(P.plus, 2, x, y + 44, z, rgb(0.6, 1, 0.5), 0.8); return; }
      if (ab === 'purify') { spawn(P.plus, 3, x, y + 44, z, WHITE, 0.9); return; }
      var c = ab ? abCol(ab) : NATURE;
      spawn(P.plus, 4, x, y + 40, z, c, 1); spawn(P.twinkleUp, 6, x, y + 20, z, c, 1); ring(x, z, DEC.soft, 10, 60, c, 0.6, 0.4);
    },
    auraOn: function (d) {
      var u = d.u, a = d.aura; if (!u || !a) return;
      var x = ux(u), y = uy(u), z = uz(u), fn = AURA_ON[a.id];
      if (fn) { fn(u, x, y, z, a); return; }
      if (a.id in AURA_ON) return;
      var vis = a.vis || (G.AURAS && G.AURAS[a.id] && G.AURAS[a.id].vis);
      if (vis === 'stun') { spawn(P.star, 6, x, y + 96, z, YELLOW, 1); glow(x, y + 96, z, 30, 110, YELLOW, 0.8, 0.2, 0, 1); return; }
      if (vis === 'slow') { ring(x, z, DEC.chain, 46, 26, TAN, 0.9, 0.45, 0, 1, 3); return; }
      if (vis === 'silence' || vis === 'bleed') return;
      var c = a.kind === 'buff' ? HOLY : ARCANE;
      ring(x, z, DEC.soft, 12, 70, c, 0.7, 0.4); spawn(P.twinkleUp, 6, x, y + 20, z, c, 1);
    },
    auraOff: function (d) {
      var u = d.u, a = d.aura; if (!u || !a) return;
      var vis = a.vis || (G.AURAS && G.AURAS[a.id] && G.AURAS[a.id].vis), fn = AURA_OFF[vis];
      if (fn && u.alive !== false) fn(u, ux(u), uy(u), uz(u), !!d.broke);
    },
    trapArmed: function (d) {
      var zn = d.zone; if (!zn) return;
      var enemy = havePlayer && zn.team !== undefined && zn.team !== playerTeam, k = enemy ? 0.4 : 1;
      ring(zn.x, zn.y, DEC.thin, 10, (zn.r || 62) * 1.25, AMBER, 0.9 * k, 0.4); ring(zn.x, zn.y, DEC.trap, (zn.r || 62) * 0.5, zn.r || 62, AMBER, 0.8 * k, 0.4);
      spawn(P.sparkUp, enemy ? 4 : 10, zn.x, 6, zn.y, AMBER, 0.6);
    },
    trapTrigger: function (d) {
      var zn = d.zone, t = d.target; if (!zn && !t) return;
      var x = zn ? zn.x : ux(t), z = zn ? zn.y : uz(t), r = (zn && zn.r) || 62, i;
      if (t) { x = (x + ux(t)) * 0.5; z = (z + uz(t)) * 0.5; }
      at(x, z);
      spawn(P.sparkUp, 44, x, 8, z, AMBER, 1.4); spawn(P.fire, 14, x, 10, z, AMBER, 0.9); spawn(P.shard, 16, x, 12, z, AMBER, 1); spawn(P.debris, 10, x, 6, z, DUSTC, 0.9); spawn(P.dustRing, 12, x, 8, z, DUSTC, 0.8);
      beam(x, 0, z, 30, 50, 190, AMBER, 1.2, 0.5).e = 3; sphere(x, 30, z, 20, 90, AMBER, 0.9, 0.3);
      ring(x, z, DEC.soft, 14, r * 2.2, AMBER, 1.1, 0.5); ring(x, z, DEC.trap, r * 0.8, r * 1.3, AMBER, 1, 0.6, 0, 1, 4); ring(x, z, DEC.splat, r * 0.7, r * 0.95, rgb(0.7, 0.4, 0.05), 0.6, 5, 0, 0.35, 0, 1, true);
      for (i = 0; i < 7; i++) { var a = i * TAU / 7 + rnd() * 0.4; var e = spike(x + cos(a) * (28 + rnd() * 12), 0, z + sin(a) * (28 + rnd() * 12), 6 + rnd() * 4, 24 + rnd() * 26, AMBER, 0.9 + rnd() * 0.4, rnd() * 0.08, 0.55, 0.3); e.f = 0; e.c += sin(a) * 0.4; e.d -= cos(a) * 0.4; }
      glow(x, 40, z, 80, 260, AMBER, 1, 0.3, 0, 1); flash(x, 50, z, AMBER, 3, 0.4); addShake(0.35, x, z);
    },
    interrupt: function (d) {
      var t = d.target; if (!t) return;
      var s = d.u, c = s && s.cast ? abCol(s.cast.ab) : rgb(0.82, 0.7, 1);
      if (t.cast && t.cast.ab) c = abCol(t.cast.ab);
      runeShatter(t, c); addShake(0.22, ux(t), uz(t));
    },
    death: function (d) {
      var u = d.u; if (!u) return;
      var x = ux(u), z = uz(u), y = uy(u), tc = teamCol(u.team);
      var e = fx(F_SOUL, 2.0, 0.15); e.x = x; e.y = GB + y + 40; e.z = z; setC(e, rgb(0.6 + tc.r * 0.4, 0.75 + tc.g * 0.25, 0.85 + tc.b * 0.15));
      beam(x, 0, z, 18, 26, 230, SOUL, 0.7, 1.6, 0.1); beam(x, 0, z, 8, 10, 300, WHITE, 0.6, 1.2, 0.2);
      spawn(P.dustRing, 18, x, 8, z, DUSTC, 0.9); spawn(P.dust, 8, x, 10, z, DUSTC, 1.2); burst(P.dust, 8, x, 10, z, DUSTC, 1.4, 0.35);
      ring(x, z, DEC.disc, 30, 70, DARK, 0.6, 6, 0, 0, 0, 1, true); ring(x, z, DEC.soft, 14, 120, tc, 0.8, 0.6); ring(x, z, DEC.thin, 10, 150, WHITE, 0.5, 0.5);
      spawn(P.soul, 16, x, y + 30, z, SOUL, 1);
      flash(x, 60, z, SOUL, 1.4, 0.5); addShake(0.3, x, z);
    },
    gateOpen: function () {
      for (var s = -1; s <= 1; s += 2) {
        var gx = s * ((G.ARENA && G.ARENA.rx) || 780), e;
        e = emitter(P.dustFall, 70, gx - s * 14, 170, 0, DUSTC, 1.5, 0, 1); e = emitter(P.dustFall, 30, gx - s * 30, 120, 0, DUSTC, 1.2, 0.2, 0.8);
        e = emitter(P.dust, 40, gx - s * 40, 8, 0, DUSTC, 1.2, 0.1, 1.5); emitter(P.debris, 14, gx - s * 20, 150, 0, DUSTC, 0.9, 0, 0.6);
        burst(P.dustRing, 20, gx - s * 50, 8, 0, DUSTC, 1.2, 0.5);
        ring(gx - s * 60, 0, DEC.soft, 20, 150, TAN, 0.5, 0.9, 0.3);
      }
      addShake(0.3);
    },
    victory: function (d) {
      var tc = teamCol(d.team), i, rx = ((G.ARENA && G.ARENA.rx) || 780) * 0.7, rz = ((G.ARENA && G.ARENA.ry) || 400) * 0.7;
      for (i = 0; i < 12; i++) {
        var e = fx(F_FIREWORK, 1.2, i * 0.34 + rnd() * 0.2); e.x = (rnd() * 2 - 1) * rx; e.z = (rnd() * 2 - 1) * rz; e.y = 250 + rnd() * 150;
        setC(e, i % 3 === 0 ? GOLD : (i % 3 === 1 ? tc : rgb(tc.r * 0.6 + 0.4, tc.g * 0.6 + 0.4, tc.b * 0.6 + 0.4)));
      }
      for (i = 0; i < 6; i++) burst(P.confetti, 30, (rnd() * 2 - 1) * rx, 330 + rnd() * 80, (rnd() * 2 - 1) * rz, i % 2 ? tc : GOLD, 3, i * 0.5);
      if (havePlayer) { ring(playerX, playerZ, DEC.holy, 20, 120, tc, 0.8, 1.2, 0, 1, 1.5, 2); }
    },
    text: function (d) { addText(d); }
  };

  /* ------------------------------------------------------------------ per-unit state + aura visuals */
  var VIS = ['bleed', 'stun', 'slow', 'iron', 'silence', 'chill', 'iceroot', 'prism', 'arcaneward', 'poison', 'stealth', 'haste', 'phantom', 'bloom', 'aegis', 'sear', 'blind', 'amber', 'wild', 'unbound', 'curse', 'brand', 'terror', 'umbral', 'iceblock', 'secondwind', 'steadfast', 'gravepact'];
  var VIS_IDX = {}; VIS.forEach(function (k, i) { VIS_IDX[k] = i; });
  var NV = VIS.length, flags = new Uint8Array(NV);
  var ustates = (typeof WeakMap !== 'undefined') ? new WeakMap() : null;
  function ustate(u) {
    var s = ustates.get(u);
    if (!s) { s = { lv: new Float32Array(NV), acc: new Float32Array(NV), seed: rnd() * 100, castAcc: 0, castLv: 0, txtT: -9, txtN: 0, selLv: 0, baseLv: 0, cr: 1, cg: 1, cb: 1, sch: 'physical' }; ustates.set(u, s); }
    return s;
  }
  function rate(st, i, r, dt) { st.acc[i] += r * dt; var n = st.acc[i] | 0; st.acc[i] -= n; return n; }

  var AURA = [
    /* bleed */ function (u, st, lv, dt, t, x, y, z, i) {
      var n = rate(st, i, 14, dt); if (n) spawn(P.bloodDrip, n, x, y + 30 + rnd() * 30, z, BLOODC, 1);
      var p = 0.5 + 0.5 * sin(t * 6 + st.seed);
      PA.spr(x, y + 50, z, 70 + 14 * p, 1, 0.05, 0.03, (0.3 + 0.2 * p) * lv, 0, 0);
      gnd(1, DEC.splat, x, z, 30, st.seed, 0.45, 0.01, 0.01, 0.75 * lv, 0);
      gnd(0, DEC.thin, x, z, 29 + 3 * p, 0, 1, 0.1, 0.06, 0.55 * lv * (1 - p * 0.5), 1);
    },
    /* stun */ function (u, st, lv, dt, t, x, y, z) {
      var hy = y + 100, k, a;
      for (k = 0; k < 4; k++) {
        a = t * 4.2 + k * TAU / 4;
        PA.spr(x + cos(a) * 19, hy + sin(a * 2 + k) * 2.5, z + sin(a) * 19, 19 * lv, 1, 0.92, 0.3, 1, -a * 1.5, SPR.star);
        PA.spr(x + cos(a - 0.3) * 17, hy, z + sin(a - 0.3) * 17, 9 * lv, 1, 0.8, 0.2, 0.5, 0, SPR.star);
        PA.spr(x + cos(a - 0.6) * 17, hy, z + sin(a - 0.6) * 17, 6 * lv, 1, 0.7, 0.15, 0.3, 0, SPR.glow);
      }
      _q.setFromAxisAngle(AXY, t * 2); B.slash.put(x, hy, z, 19, 19, 19, 1, 0.85, 0.3, 0.45 * lv, 0.35, 1, st.seed, 2);
      PA.spr(x, hy, z, 46, 1, 0.9, 0.4, 0.25 * lv, 0, 0);
    },
    /* slow */ function (u, st, lv, dt, t, x, y, z) {
      gnd(0, DEC.chain, x, z, 34, -t * 0.7 + st.seed, 1, 0.9, 0.7, 1.1 * lv, 1);
      for (var k = 0; k < 4; k++) { var a = t * 1.3 + k * TAU / 4; PA.spr(x + cos(a) * 23, y + 10 + sin(t * 3 + k) * 3, z + sin(a) * 23, 18 * lv, 1, 0.9, 0.7, 1, a + t, SPR.link); }
      PA.spr(x, y + 12, z, 70, 0.9, 0.75, 0.5, 0.16 * lv, 0, SPR.glow);
    },
    /* iron */ function (u, st, lv, dt, t, x, y, z) {
      for (var k = 0; k < 4; k++) {
        var a = t * 1.5 + k * TAU / 4, r = 31 + (1 - lv) * 50, px = x + cos(a) * r, pz = z + sin(a) * r, py = y + 50 + sin(t * 2.2 + k * 1.7) * 6;
        B.plate.add(px, py, pz, 0.1, PI / 2 - a, 0, 21 * lv, 21 * lv, 21 * lv, 1, 1, 1, 1, 0.08 + 0.12 * max(0, sin(t * 3 + k * 2)), 1, 0, 0);
        if (hash(Math.floor(t * 6) + k * 7.3) > 0.86) PA.spr(px, py + 6, pz, 26, 0.9, 0.95, 1, 0.9 * lv, t * 3, SPR.flare);
      }
      B.sphere.add(x, y + 46, z, 0, t * 0.6, 0, 40, 50, 40, 0.7, 0.78, 0.9, 0.16 * lv, 4, 0, 0, st.seed);
      gnd(0, DEC.thin, x, z, 34, 0, 0.74, 0.8, 0.9, 0.5 * lv, 1);
    },
    /* silence */ function (u, st, lv, dt, t, x, y, z, i) {
      var hy = y + 106 + sin(t * 2.4) * 2.5;
      PA.spr(x, hy, z, 30 * lv, 0.85, 0.6, 1, 1, sin(t * 1.5) * 0.15, SPR.rune2);
      PA.spr(x, hy, z, 50, 0.7, 0.3, 1, 0.35 * lv, 0, SPR.glow);
      if (rate(st, i, 3, dt)) spawn(P.rune, 1, x, hy - 4, z, LILAC, 0.35);
    },
    /* chill */ function (u, st, lv, dt, t, x, y, z, i) {
      var n = rate(st, i, 9, dt), k, a; if (n) { spawn(P.mist, n, x, y + 12, z, WHITE, 0.8); spawn(P.flake, n, x, y + 30 + rnd() * 40, z, ICEW, 1.3); }
      for (k = 0; k < 3; k++) { a = t * 1.1 + k * TAU / 3 + st.seed; PA.spr(x + cos(a) * 24, y + 22 + k * 20 + sin(t * 2 + k) * 4, z + sin(a) * 24, 13 * lv, 0.8, 0.95, 1, 0.9, t + k, SPR.flake); }
      PA.spr(x, y + 40, z, 100, 0.4, 0.75, 1, 0.24 * lv, 0, 0);
      gnd(1, DEC.frost, x, z, 36, st.seed, 0.75, 0.92, 1, 0.6 * lv, 1);
      gnd(0, DEC.thin, x, z, 30, 0, 0.5, 0.85, 1, 0.5 * lv, 1);
    },
    /* iceroot */ function (u, st, lv, dt, t, x, y, z, i) {
      B.blob.add(x, y + 17, z, 0, st.seed, 0, 25 * lv, 23 * lv, 25 * lv, 0.55, 0.82, 1, 0.95 * lv, 0.45, st.seed, 0.6, 1);
      for (var k = 0; k < 6; k++) {
        var a = st.seed + k * TAU / 6, h = (22 + 20 * hash(st.seed + k)) * lv, r = 17 + 7 * hash(st.seed + k * 3);
        B.crystal.add(x + cos(a) * r, y - 1, z + sin(a) * r, sin(a) * 0.42, a * 3, -cos(a) * 0.42, 6.5, h, 6.5, 0.75, 0.92, 1, 0.95 * lv, 1.2, st.seed + k, 0.5, 1);
      }
      gnd(1, DEC.frost, x, z, 46, st.seed, 0.8, 0.94, 1, 0.75 * lv, 1);
      if (rate(st, i, 4, dt)) spawn(P.twinkle, 1, x, y + 22, z, ICEW, 1.6);
    },
    /* prism */ function (u, st, lv, dt, t, x, y, z, i) {
      var g = lv, bob = sin(t * 1.4 + st.seed) * 2, pul = 0.5 + 0.5 * sin(t * 2.6);
      B.crystal.add(x, y - 12 + bob, z, 0, t * 0.35 + st.seed, 0, 37 * g, 136 * g, 37 * g, 0.72, 0.42, 1, 0.95 * lv, 1.5, st.seed, 0.6, 1);
      B.crystal.add(x, y - 2 + bob, z, 0, -t * 0.5, 0, 25 * g, 116 * g, 25 * g, 0.95, 0.75, 1, (0.3 + 0.12 * pul) * lv, 0.8, st.seed + 3, 0, 1);
      for (var k = 0; k < 3; k++) { var a = st.seed + k * TAU / 3 + 0.5; B.crystal.add(x + cos(a) * 34, y - 2, z + sin(a) * 34, sin(a) * 0.5, a, -cos(a) * 0.5, 7 * g, 30 * g, 7 * g, 0.75, 0.5, 1, 0.9 * lv, 1.3, k, 0.5, 1); }
      gnd(0, DEC.arcane, x, z, 52, t * 0.5, 0.75, 0.45, 1, (0.75 + 0.2 * pul) * lv, 1);
      gnd(1, DEC.disc, x, z, 60, 0, 0.06, 0.02, 0.14, 0.5 * lv, 0);
      PA.spr(x, y + 128 + bob, z, 34 + 10 * pul, 0.9, 0.75, 1, 0.9 * lv, t, SPR.flare);
      PA.spr(x, y + 56, z, 130, 0.6, 0.3, 1, 0.2 * lv, 0, SPR.glow);
      if (rate(st, i, 7, dt)) spawn(P.twinkle, 1, x + (rnd() - 0.5) * 50, y + 10 + rnd() * 110, z + (rnd() - 0.5) * 50, LILAC, 0.6);
    },
    /* arcaneward */ function (u, st, lv, dt, t, x, y, z) {
      B.sphere.add(x, y + 46, z, 0, t * 0.5, 0, 46 * lv, 54 * lv, 46 * lv, 0.72, 0.45, 1, 0.6 * lv, 2.4, 1, 0.1, st.seed);
      gnd(0, DEC.thin, x, z, 40, 0, 0.72, 0.42, 1, 0.5 * lv, 1);
    },
    /* poison */ function (u, st, lv, dt, t, x, y, z, i) {
      var n = rate(st, i, 13, dt), p = 0.5 + 0.5 * sin(t * 5 + st.seed);
      if (n) { spawn(P.bubble, n, x, y + 20 + rnd() * 34, z, VENOM, 1); if (rnd() < 0.4) spawn(P.venom, 1, x + (rnd() - 0.5) * 30, y + 44, z + (rnd() - 0.5) * 30, VENOM, 0.25, 0, -0.5, 0); }
      PA.spr(x, y + 46, z, 84 + 12 * p, 0.35, 1, 0.1, (0.26 + 0.12 * p) * lv, 0, SPR.glow);
      gnd(1, DEC.splat, x, z, 32, st.seed + 2, 0.16, 0.4, 0.04, 0.7 * lv, 0.2);
      gnd(0, DEC.thin, x, z, 30 + 2 * p, 0, 0.5, 1, 0.2, 0.5 * lv, 1);
    },
    /* stealth */ function (u, st, lv, dt, t, x, y, z, i) {
      var n = rate(st, i, 10, dt); if (n) spawn(P.shadowPuff, n, x + (rnd() - 0.5) * 44, y + 8 + rnd() * 40, z + (rnd() - 0.5) * 44, WHITE, 0.4);
      gnd(0, DEC.disc, x, z, 34, 0, 0.3, 0.2, 0.6, 0.2 * lv, 1);
      gnd(0, DEC.hover, x, z, 28, -t * 0.6, 0.55, 0.4, 1, 0.4 * lv, 1);
    },
    /* haste */ function (u, st, lv, dt, t, x, y, z, i) {
      var sp = abs(u.vx || 0) + abs(u.vy || 0), k, a;
      if (sp > 30) { spawn(P.hasteDot, 1, x, y + 16, z, SHADOW, 1); spawn(P.hasteDot, 1, x, y + 42, z, SHADOW, 1); spawn(P.hasteDot, 1, x, y + 66, z, LILAC, 1); }
      for (k = 0; k < 3; k++) { a = -t * 9 + k * TAU / 3; PA.spr(x + cos(a) * 24, y + 8 + k * 5, z + sin(a) * 24, 16 * lv, 0.6, 0.45, 1, 0.9, 0, SPR.glow); PA.spr(x + cos(a + 0.4) * 24, y + 8 + k * 5, z + sin(a + 0.4) * 24, 10 * lv, 0.6, 0.45, 1, 0.5, 0, SPR.glow); }
      gnd(0, DEC.thin, x, z, 27 + 5 * sin(t * 9), 0, 0.55, 0.4, 1, 0.7 * lv, 1);
    },
    /* phantom */ function (u, st, lv, dt, t, x, y, z, i) {
      for (var k = 0; k < 3; k++) {
        var a = t * 2.2 + k * TAU / 3, r = 15 + 5 * sin(t * 3 + k);
        B.beam.add(x + cos(a) * r, y + 2, z + sin(a) * r, 0, a, 0, 14, 88, 14, 0.1, 0.06, 0.22, 0.55 * lv, 0.5, st.seed + k, 2, 0.8);
        B.beam.add(x + cos(a) * r, y + 2, z + sin(a) * r, 0, a, 0, 16, 92, 16, 0.5, 0.36, 1, 0.16 * lv, 0.8, st.seed + k + 5, 2, 0);
        PA.spr(x + cos(a) * r, y + 76, z + sin(a) * r, 7, 0.75, 0.6, 1, 0.9 * lv, 0, SPR.glow);
      }
      if (rate(st, i, 8, dt)) spawn(P.wisp, 1, x, y + 4, z, SHADOW, 0.9);
      gnd(1, DEC.disc, x, z, 44, 0, 0.04, 0.02, 0.1, 0.5 * lv, 0);
    },
    /* bloom */ function (u, st, lv, dt, t, x, y, z, i) {
      for (var k = 0; k < 4; k++) {
        var a = t * 2.4 + k * TAU / 4, hh = y + 16 + ((t * 22 + k * 22) % 74);
        PN.spr(x + cos(a) * 27, hh, z + sin(a) * 27, 17 * lv, 0.4, 0.78, 0.28, 1, a * 1.6, SPR.petal);
        PA.spr(x + cos(a) * 27, hh, z + sin(a) * 27, 24, 0.4, 1, 0.3, 0.35 * lv, 0, SPR.glow);
      }
      gnd(0, DEC.nature, x, z, 36, t * 0.6, 0.45, 0.9, 0.36, 0.55 * lv, 1);
      if (rate(st, i, 5, dt)) spawn(P.twinkleUp, 1, x, y + 10, z, LIME, 0.8);
    },
    /* aegis */ function (u, st, lv, dt, t, x, y, z) {
      B.sphere.add(x, y + 46, z, 0, t * 0.3, 0, 47 * lv, 55 * lv, 47 * lv, 1, 0.8, 0.36, 0.62 * lv, 2.6, 0, 0.06, st.seed);
      gnd(0, DEC.holy, x, z, 40, -t * 0.4, 1, 0.84, 0.4, 0.4 * lv, 1);
    },
    /* sear */ function (u, st, lv, dt, t, x, y, z, i) {
      var n = rate(st, i, 22, dt), k, a; if (n) spawn(P.flame, n, x, y + 24 + rnd() * 46, z, HOLY, 1);
      for (k = 0; k < 3; k++) { a = st.seed + k * 2.2 + sin(t * 0.7) * 0.3; var fl = 0.75 + 0.25 * sin(t * 23 + k * 2); PA.spr(x + cos(a) * 19, y + 62 - k * 16, z + sin(a) * 19, 24 * fl * lv, 1, 0.85, 0.4, 0.95, 0, SPR.flame); }
      PA.spr(x, y + 54, z, 80, 1, 0.8, 0.3, 0.26 * lv, 0, SPR.glow);
      gnd(0, DEC.thin, x, z, 30, 0, 1, 0.84, 0.4, 0.5 * lv, 1);
    },
    /* blind */ function (u, st, lv, dt, t, x, y, z) {
      var hy = y + 80;
      for (var k = 0; k < 5; k++) { var a = -t * 6 + k * TAU / 5; PA.spr(x + cos(a) * 15, hy + sin(a * 1.5 + k) * 6, z + sin(a) * 15, 15 * lv, 1, 0.95, 0.7, 1, a, SPR.flare); }
      PA.spr(x, hy, z, 44 + 6 * sin(t * 11), 1, 0.97, 0.85, 0.6 * lv, 0, SPR.glow);
      _q.setFromAxisAngle(AXY, -t * 5); _ax.set(1, 0, 0); _q2.setFromAxisAngle(_ax, 0.3); _q.multiply(_q2);
      B.slash.put(x, hy, z, 18, 18, 18, 1, 0.95, 0.7, 0.6 * lv, 0.3, 1, st.seed, 2);
    },
    /* amber */ function (u, st, lv, dt, t, x, y, z, i) {
      B.blob.add(x, y + 45, z, 0, st.seed, 0, 31 * lv, 53 * lv, 31 * lv, 1, 0.56, 0.07, 0.97 * lv, 0.3, st.seed, 0.86, 1);
      B.blob.add(x + 8, y + 14, z + 6, 0.2, st.seed + 2, 0, 30 * lv, 17 * lv, 28 * lv, 0.95, 0.5, 0.05, 0.96 * lv, 0.3, st.seed + 1, 0.86, 0);
      PA.spr(x, y + 50, z, 90 + 8 * sin(t * 2), 1, 0.6, 0.1, 0.22 * lv, 0, SPR.glow);
      gnd(1, DEC.splat, x, z, 46, st.seed, 0.8, 0.45, 0.04, 0.7 * lv, 0.3);
      gnd(0, DEC.trap, x, z, 50, t * 0.3, 1, 0.66, 0.12, 0.4 * lv, 1);
      if (rate(st, i, 3, dt)) spawn(P.twinkle, 1, x + (rnd() - 0.5) * 40, y + 20 + rnd() * 70, z + (rnd() - 0.5) * 40, AMBER, 0.6);
    },
    /* wild */ function (u, st, lv, dt, t, x, y, z, i) {
      var n = rate(st, i, 26, dt); if (n) spawn(P.wisp, n, x, y + 4, z, NATURE, 1);
      for (var k = 0; k < 2; k++) { var a = t * 3 + k * PI, hh = y + 20 + 34 * (1 + sin(t * 1.7 + k * 2)); PA.spr(x + cos(a) * 28, hh, z + sin(a) * 28, 36 * lv, 0.5, 1, 0.4, 0.9, 0, SPR.glow); PA.spr(x + cos(a) * 28, hh, z + sin(a) * 28, 14 * lv, 1, 1, 0.9, 0.9, 0, SPR.glow); PA.spr(x + cos(a - 0.3) * 28, hh - 3, z + sin(a - 0.3) * 28, 24 * lv, 0.4, 0.9, 0.3, 0.55, 0, SPR.glow); PA.spr(x + cos(a - 0.6) * 28, hh - 6, z + sin(a - 0.6) * 28, 15 * lv, 0.4, 0.9, 0.3, 0.35, 0, SPR.glow); }
      gnd(0, DEC.nature, x, z, 40, t * 1.4, 0.45, 0.95, 0.36, 0.6 * lv, 1);
      PA.spr(x, y + 46, z, 100, 0.3, 0.9, 0.25, 0.14 * lv, 0, SPR.glow);
    },
    /* unbound */ function (u, st, lv, dt, t, x, y, z, i) {
      var p = 0.5 + 0.5 * sin(t * 12);
      B.sphere.add(x, y + 46, z, 0, t, 0, (44 + 4 * p) * lv, (52 + 4 * p) * lv, (44 + 4 * p) * lv, 1, 0.85, 0.4, 0.5 * lv, 3, 0, 0, st.seed);
      gnd(0, DEC.holy, x, z, 44 + 6 * p, t * 2, 1, 0.82, 0.35, 0.8 * lv, 1);
      if (rate(st, i, 26, dt)) spawn(P.mote, 1, x, y + 10, z, GOLD, 1);
      PA.spr(x, y + 50, z, 110, 1, 0.8, 0.3, 0.3 * lv, 0, SPR.glow);
    },
    /* curse */ function (u, st, lv, dt, t, x, y, z, i) {
      var k, a, r, hh;
      for (k = 0; k < 3; k++) {                           // slow dark smoke wisps winding round the body
        a = t * 0.9 + k * TAU / 3 + st.seed; r = 23 + 3 * sin(t * 1.3 + k * 2); hh = y + 18 + k * 24 + sin(t * 1.1 + k * 1.9) * 7;
        PN.spr(x + cos(a) * r, hh, z + sin(a) * r, 34 * lv, 0.17, 0.09, 0.38, 0.9 * lv, a, SPR.smoke);
        PN.spr(x + cos(a - 0.45) * r, hh - 3, z + sin(a - 0.45) * r, 24 * lv, 0.1, 0.05, 0.24, 0.8 * lv, -a, SPR.smoke);
        PA.spr(x + cos(a) * r, hh, z + sin(a) * r, 22, 0.5, 0.34, 1, 0.3 * lv, 0, SPR.glow);
      }
      for (k = 0; k < 2; k++) {                           // rune motes, counter-orbiting
        a = -t * 1.5 + k * PI + st.seed; hh = y + 34 + k * 30 + sin(t * 1.7 + k) * 5;
        PA.spr(x + cos(a) * 29, hh, z + sin(a) * 29, 15 * lv, 0.66, 0.5, 1, 0.95 * lv, sin(t + k) * 0.3, k ? SPR.rune : SPR.rune2);
      }
      a = -t * 1.5 + PI / 2 + st.seed;                    // … and one tiny skull
      dreadFace(x + cos(a) * 30, y + 58 + sin(t * 1.9) * 4, z + sin(a) * 30, 17 * lv, lv, t, 0, 1);
      if (rate(st, i, 5, dt)) spawn(P.curseSmoke, 1, x, y + 6 + rnd() * 30, z, WHITE, 1);
      gnd(1, DEC.disc, x, z, 40, 0, 0.05, 0.02, 0.12, 0.45 * lv, 0);
      gnd(0, DEC.thin, x, z, 30 + 1.5 * sin(t * 2.2), 0, 0.553, 0.42, 1, 0.55 * lv, 1);
    },
    /* brand */ function (u, st, lv, dt, t, x, y, z, i) {
      var n = rate(st, i, 26, dt), k, a, fl;
      if (n) { spawn(P.felFlame, n, x, y + 4 + rnd() * 46, z, FEL, 1); if (rnd() < 0.35) spawn(P.felEmber, 1, x, y + 30, z, FEL, 0.4); }
      for (k = 0; k < 4; k++) {                           // tongues of green fire licking up from the feet
        a = st.seed + k * TAU / 4 + sin(t * 0.9 + k) * 0.35; fl = 0.7 + 0.3 * sin(t * 19 + k * 2.3);
        PA.spr(x + cos(a) * 20, y + 15 + k * 13 + fl * 5, z + sin(a) * 20, 30 * fl * lv, 0.45, 1, 0.16, 0.95, sin(t * 7 + k) * 0.12, SPR.flame);
        PA.spr(x + cos(a) * 20, y + 11 + k * 13, z + sin(a) * 20, 13 * lv, 0.9, 1, 0.65, 0.9, 0, SPR.glow);
      }
      PA.spr(x, y + 34, z, 84, 0.4, 1, 0.12, 0.24 * lv, 0, SPR.glow);
      gnd(1, DEC.scorch, x, z, 34, st.seed, 0.45, 0.9, 0.1, 0.5 * lv * (0.8 + 0.2 * sin(t * 9)), 1);
      gnd(0, DEC.thin, x, z, 30, 0, 0.608, 0.886, 0.29, 0.5 * lv, 1);
    },
    /* terror */ function (u, st, lv, dt, t, x, y, z, i) {
      var q = Math.floor(t * 13), k, a, r;
      for (k = 0; k < 4; k++) {                           // jittery dark wisps snapping around the body
        a = hash(q + k * 7.7 + st.seed) * TAU; r = 20 + hash(q * 1.3 + k) * 12;
        PN.spr(x + cos(a) * r, y + 14 + hash(q + k * 3.1) * 64, z + sin(a) * r, (16 + 12 * hash(q + k)) * lv, 0.09, 0.04, 0.2, 0.9 * lv, a, SPR.smoke);
        if (k < 2) PA.spr(x + cos(a) * r, y + 14 + hash(q + k * 3.1) * 64, z + sin(a) * r, 22, 0.5, 0.3, 1, 0.5 * lv, a, SPR.streak);
      }
      dreadFace(x, y + 112, z, 27 * lv, lv, t, 3);        // dread glyph over the head
      if (rate(st, i, 7, dt)) spawn(P.shadowPuff, 1, x + (rnd() - 0.5) * 30, y + 20 + rnd() * 50, z + (rnd() - 0.5) * 30, WHITE, 0.3);
      gnd(0, DEC.thin, x + (hash(q) - 0.5) * 3, z + (hash(q + 2) - 0.5) * 3, 30, 0, 0.5, 0.3, 1, 0.5 * lv, 1);
    },
    /* umbral */ function (u, st, lv, dt, t, x, y, z) {
      var p = 0.5 + 0.5 * sin(t * 2.3 + st.seed), k, a, el;
      B.sphere.add(x, y + 46, z, 0, -t * 0.25, 0, 45 * lv, 53 * lv, 45 * lv, 0.11, 0.05, 0.26, 0.85 * lv, 0.75, 0, 0.92, st.seed);     // dark smoky body
      B.sphere.add(x, y + 46, z, 0, t * 0.4, 0, 46 * lv, 54 * lv, 46 * lv, 0.5, 0.34, 1, (0.5 + 0.1 * p) * lv, 3, 0, 0, st.seed + 4);  // violet rim
      B.sphere.add(x, y + 46, z, 0, t * 0.7, 0, 47 * lv, 55 * lv, 47 * lv, 0.45, 0.95, 0.2, 0.4 * lv, 7, 0, 0, st.seed + 9);          // thin fel edge
      for (k = 0; k < 3; k++) {                           // green glints sliding over the shell
        a = t * 1.7 + k * TAU / 3 + st.seed; el = sin(t * 1.1 + k * 2.1) * 0.9;
        var tw = 0.5 + 0.5 * sin(t * 6 + k * 2.4);
        PA.spr(x + cos(a) * cos(el) * 46, y + 46 + sin(el) * 54, z + sin(a) * cos(el) * 46, (12 + 12 * tw) * lv, 0.7, 1, 0.4, 0.95 * lv, t * 2 + k, SPR.flare);
      }
      gnd(1, DEC.disc, x, z, 46, 0, 0.05, 0.02, 0.12, 0.5 * lv, 0);
      gnd(0, DEC.thin, x, z, 40, 0, 0.553, 0.42, 1, 0.5 * lv, 1);
    },
    /* iceblock (Hoarfrost Shell): a solid block of pale ice around the caster */ function (u, st, lv, dt, t, x, y, z, i) {
      var g = lv, pul = 0.5 + 0.5 * sin(t * 2.2 + st.seed);
      B.crystal.add(x, y - 14, z, 0, st.seed, 0, 44 * g, 132 * g, 44 * g, 0.55, 0.85, 1, 0.95 * lv, 1.5, st.seed, 0.6, 1);
      B.crystal.add(x, y - 4, z, 0, st.seed + 0.8, 0, 30 * g, 112 * g, 30 * g, 0.9, 0.97, 1, (0.3 + 0.1 * pul) * lv, 0.8, st.seed + 3, 0, 1);
      for (var k = 0; k < 4; k++) { var a = st.seed + k * TAU / 4 + 0.4; B.crystal.add(x + cos(a) * 38, y - 4, z + sin(a) * 38, sin(a) * 0.6, a, -cos(a) * 0.6, 9 * g, 40 * g, 9 * g, 0.7, 0.92, 1, 0.9 * lv, 1.3, k, 0.5, 1); }
      gnd(0, DEC.soft, x, z, 64, 0, 0.5, 0.83, 1, (0.55 + 0.2 * pul) * lv, 1);
      PA.spr(x, y + 56, z, 140, 0.45, 0.8, 1, 0.22 * lv, 0, SPR.glow);
      if (rate(st, i, 6, dt)) spawn(P.twinkle, 1, x + (rnd() - 0.5) * 60, y + 10 + rnd() * 110, z + (rnd() - 0.5) * 60, ICEW, 0.7);
    },
    /* secondwind (Unbroken): a low red-gold surge */ function (u, st, lv, dt, t, x, y, z, i) {
      var p = 0.5 + 0.5 * sin(t * 4 + st.seed);
      B.sphere.add(x, y + 46, z, 0, t * 0.6, 0, 42 * lv, 52 * lv, 42 * lv, 1, 0.42, 0.2, (0.22 + 0.1 * p) * lv, 3, 0, 0, st.seed);
      gnd(0, DEC.thin, x, z, 40 + 4 * p, 0, 1, 0.62, 0.25, 0.6 * lv, 1);
      if (rate(st, i, 9, dt)) spawn(P.sparkUp, 1, x + (rnd() - 0.5) * 40, y + 8, z + (rnd() - 0.5) * 40, GOLD, 0.8);
    },
    /* steadfast (Unshaken): a calm golden column */ function (u, st, lv, dt, t, x, y, z, i) {
      var p = 0.5 + 0.5 * sin(t * 2 + st.seed);
      B.sphere.add(x, y + 46, z, 0, t * 0.3, 0, 44 * lv, 58 * lv, 44 * lv, 1, 0.9, 0.55, (0.3 + 0.1 * p) * lv, 2.6, 0, 0, st.seed);
      gnd(0, DEC.holy || DEC.thin, x, z, 50, t * 0.3, 1, 0.86, 0.42, 0.7 * lv, 1);
      PA.spr(x, y + 118, z, 30 + 8 * p, 1, 0.92, 0.6, 0.8 * lv, 0, SPR.flare);
    },
    /* gravepact (Grave Pact): fel-green threads drawn inward */ function (u, st, lv, dt, t, x, y, z, i) {
      var p = 0.5 + 0.5 * sin(t * 3 + st.seed);
      B.sphere.add(x, y + 46, z, 0, -t * 0.5, 0, 43 * lv, 53 * lv, 43 * lv, 0.5, 0.95, 0.25, (0.28 + 0.1 * p) * lv, 5, 0, 0, st.seed);
      gnd(0, DEC.thin, x, z, 42, 0, 0.608, 0.886, 0.29, 0.6 * lv, 1);
      for (var k = 0; k < 3; k++) { var a = -t * 2.2 + k * TAU / 3 + st.seed, r = 50 - 22 * ((t * 0.9 + k * 0.33) % 1); PA.spr(x + cos(a) * r, y + 30 + k * 22, z + sin(a) * r, 14 * lv, 0.7, 1, 0.4, 0.85 * lv, t + k, SPR.flare); }
    }
  ];

  function syncUnit(u, dt, t) {
    var st = ustate(u), x = ux(u), y = uy(u), z = uz(u), i, a, lv, tc = teamCol(u.team), alive = u.alive !== false;
    // --- ground rings
    var bl = alive ? 1 : 0; st.baseLv += (bl - st.baseLv) * min(1, dt * 8);
    if (st.baseLv > 0.02) {
      var sa = (u.stealth ? 0.3 : 1) * st.baseLv;
      gnd(0, DEC.base, x, z, 25, t * (u.team ? -0.22 : 0.22), tc.r, tc.g, tc.b, (u.isPlayer ? 0.75 : 0.6) * sa, 1);
      if (u.hover && !u.selected) gnd(0, DEC.hover, x, z, 34, t * 0.9, tc.r * 0.6 + 0.4, tc.g * 0.6 + 0.4, tc.b * 0.6 + 0.4, 0.85 * sa, 1);
    }
    var sl = (u.selected && alive) ? 1 : 0; st.selLv += (sl - st.selLv) * min(1, dt * 12);
    if (st.selLv > 0.02) {
      var pul = 1 + 0.04 * sin(t * 5), sr = (34 + (1 - st.selLv) * 26) * pul;
      gnd(0, DEC.disc, x, z, 46, 0, tc.r, tc.g, tc.b, 0.22 * st.selLv, 1);
      gnd(0, DEC.select, x, z, sr, t * 1.3, tc.r * 0.75 + 0.25, tc.g * 0.75 + 0.25, tc.b * 0.75 + 0.25, 0.95 * st.selLv, 1);
    }
    if (!alive) { for (i = 0; i < NV; i++) st.lv[i] = 0; st.castLv = 0; return; }
    // --- auras
    for (i = 0; i < NV; i++) flags[i] = 0;
    var au = u.auras;
    if (au) for (i = 0; i < au.length; i++) { a = au[i]; if (a) { var ix = VIS_IDX[a.vis]; if (ix !== undefined) flags[ix] = 1; } }
    if (u.stealth) flags[10] = 1;
    for (i = 0; i < NV; i++) {
      lv = st.lv[i];
      if (flags[i]) lv += (1 - lv) * min(1, dt * 9); else if (lv > 0) { lv -= dt * 5; if (lv < 0) lv = 0; }
      st.lv[i] = lv;
      if (lv > 0.01) AURA[i](u, st, lv, dt, t, x, y, z, i);
    }
    // --- cast charge
    var cs = u.cast;
    if (cs && cs.ab) { var c = abCol(cs.ab); st.cr = c.r; st.cg = c.g; st.cb = c.b; st.sch = abSchool(cs.ab); st.castLv += (1 - st.castLv) * min(1, dt * 8); st.castK = cs.dur > 0 ? clamp01(cs.t / cs.dur) : 1; }
    else if (st.castLv > 0) { st.castLv -= dt * 6; if (st.castLv < 0) st.castLv = 0; }
    if (st.castLv > 0.01) {
      var k = st.castK || 0, L = st.castLv, r = st.cr, g = st.cg, b = st.cb, sz = (34 + 40 * k) * L, fl = 0.85 + 0.15 * sin(t * 31 + st.seed);
      hands(u);
      PA.spr(hp.x, hp.y, hp.z, sz * 1.9 * fl, r, g, b, 0.6 * L, 0, SPR.glow);
      PA.spr(hp.x, hp.y, hp.z, sz * 0.8, 1, 1, 1, 0.9 * L, 0, SPR.glow);
      PA.spr(hp.x, hp.y, hp.z, sz * 1.5 * fl, r * 0.5 + 0.5, g * 0.5 + 0.5, b * 0.5 + 0.5, 0.95 * L, t * 2.4, SPR.flare);
      if (hp2.ok) { PA.spr(hp2.x, hp2.y, hp2.z, sz * 1.3 * fl, r, g, b, 0.5 * L, 0, SPR.glow); PA.spr(hp2.x, hp2.y, hp2.z, sz * 0.5, 1, 1, 1, 0.8 * L, 0, SPR.glow); }
      gnd(0, DEC.cast, x, z, 44 + 6 * k, t * (0.8 + 1.6 * k), r, g, b, (0.45 + 0.5 * k) * L, 1);
      gnd(0, DEC.disc, x, z, 56, 0, r, g, b, 0.16 * L, 1);
      B.beam.add(x, y, z, 0, st.seed, 0, 31, 60 + 50 * k, 31, r, g, b, (0.22 + 0.2 * k) * L, 1.1, st.seed, 0, 0);
      if (cs) {
        st.castAcc += dt * (26 + 30 * k); var n = st.castAcc | 0;
        if (n) {
          st.castAcc -= n; _c.r = r; _c.g = g; _c.b = b;
          spawn(P.inward, n, hp.x, hp.y, hp.z, _c, 1);
          if ((frame & 3) === 0) {
            var sch = st.sch;
            if (sch === 'fire') { spawn(P.ember, 1, x, y + 6, z, FIRE, 0.6); spawn(P.flame, 1, hp.x, hp.y, hp.z, FIRE, 0.9); }
            else if (sch === 'frost') spawn(P.flake, 1, hp.x, hp.y, hp.z, ICEW, 1.2);
            else if (sch === 'arcane') spawn(P.rune, 1, hp.x, hp.y + 10, hp.z, _c, 0.25);
            else if (sch === 'holy') spawn(P.mote, 2, x, y + 4, z, _c, 1);
            else if (sch === 'nature') spawn(P.petalGlow, 1, x, y + 4, z, _c, 0.8);
            else if (sch === 'shadow') { spawn(P.wisp, 1, x, y + 4, z, _c, 0.8); if ((frame & 7) === 0) spawn(P.shadowTrail, 1, hp.x, hp.y, hp.z, WHITE, 0.8); }
            else if (sch === 'fel') { spawn(P.felFlame, 1, hp.x, hp.y - 6, hp.z, _c, 0.5); spawn(P.felEmber, 1, x, y + 6, z, _c, 0.5); }
            else spawn(P.twinkle, 1, hp.x, hp.y, hp.z, _c, 0.6);
          }
        }
      }
    }
  }
  var _c = { r: 1, g: 1, b: 1 };

  /* ------------------------------------------------------------------ projectiles */
  var HN = 14, pvMap = null, pvList = [], pvPool = [], ZAX;
  function PV() { this.p = null; this.kind = ''; this.seen = 0; this.hist = new Float32Array(HN * 3); this.hn = 0; this.fade = 1; this.dying = false;
    this.seed = 0; this.acc = 0; this.dx = 1; this.dy = 0; this.dz = 0; this.x = 0; this.y = 0; this.z = 0; this.r = 1; this.g = 1; this.b = 1; this.age = 0; this.light = -1; }
  var TRAIL = {            // width, r,g,b, alpha, cover
    firebolt: [22, 1, 0.42, 0.08, 1.0], icespike: [20, 0.4, 0.78, 1, 0.85], holybolt: [26, 1, 0.84, 0.4, 1.1], arrow: [8, 1, 0.96, 0.88, 0.7],
    heavyarrow: [12, 1, 0.94, 0.8, 0.75], shadowbolt: [24, 0.5, 0.32, 1, 0.9], volley: [8, 1, 0.96, 0.88, 0.6], trap: [6, 1, 0.66, 0.12, 0.4]
  };
  function projHead(v, dt, t) {
    var x = v.x, y = v.y, z = v.z, dx = v.dx, dy = v.dy, dz = v.dz, k = v.kind, n, s = v.seed;
    _v2.set(dx, dy, dz); _q.setFromUnitVectors(ZAX, _v2);
    var grow = min(1, v.age * 12);
    if (k === 'firebolt') {
      _q2.setFromAxisAngle(ZAX, t * 9 + s); _q.multiply(_q2);
      _ax.set(1, 0, 0); _q2.setFromAxisAngle(_ax, PI / 2); _q.multiply(_q2);        // crystal's Y axis → flight direction
      B.crystal.put(x - dx * 34, y - dy * 34, z - dz * 34, 6.5 * grow, 52, 6.5 * grow, 1, 0.55, 0.12, 1, 0.5, s, 0, 1);
      B.crystal.put(x - dx * 26, y - dy * 26, z - dz * 26, 3.4 * grow, 40, 3.4 * grow, 1, 0.95, 0.7, 1, 0.3, s + 1, 0, 0);
      PA.spr(x, y, z, 84 + 10 * sin(t * 40 + s), 1, 0.42, 0.08, 0.85, 0, SPR.glow);
      PA.spr(x + dx * 6, y, z + dz * 6, 34, 1, 0.95, 0.75, 1, 0, SPR.glow);
      PA.spr(x + dx * 4, y, z + dz * 4, 64, 1, 0.75, 0.4, 0.9, t * 6, SPR.flare);
      v.acc += dt * 150; n = v.acc | 0; if (n) { v.acc -= n; spawn(P.fireTrail, n, x - dx * 10, y, z - dz * 10, FIRE, 1); spawn(P.emberTrail, (n + 1) >> 1, x - dx * 16, y, z - dz * 16, FIRE, 1); if ((frame & 1) === 0) spawn(P.smokeTrail, 1, x - dx * 30, y + 4, z - dz * 30, WHITE, 1); }
      if (LT.length) {                                   // borrow an idle pooled light so the bolt lights the sand
        var li = v.light;
        if (li < 0) { for (var q = 0; q < LT.length; q++) if (LT[q].cur < 0.05 && !LT[q].hold) { li = v.light = q; break; } }
        if (li >= 0 && (LT[li].hold > 0 || LT[li].cur < 0.05)) { LT[li].hold = 2; LT[li].holdI = 1.3; LT[li].cur = 1.3; LT[li].t = LT[li].dur; lights[li].position.set(x, y + 14, z); lights[li].color.setRGB(1, 0.5, 0.18); }
      }
    } else if (k === 'icespike') {
      _q2.setFromAxisAngle(ZAX, t * 5 + s); _q.multiply(_q2);
      _ax.set(1, 0, 0); _q2.setFromAxisAngle(_ax, PI / 2); _q.multiply(_q2);
      B.crystal.put(x - dx * 46, y - dy * 46, z - dz * 46, 9 * grow, 66, 9 * grow, 0.55, 0.85, 1, 1, 1.2, s, 0.6, 1);
      B.crystal.put(x - dx * 40, y - dy * 40, z - dz * 40, 4.5 * grow, 54, 4.5 * grow, 0.9, 0.97, 1, 0.8, 0.6, s + 2, 0, 1);
      PA.spr(x, y, z, 60, 0.45, 0.8, 1, 0.6, 0, SPR.glow); PA.spr(x + dx * 10, y, z + dz * 10, 30, 0.9, 0.97, 1, 0.9, t * 3, SPR.flare);
      v.acc += dt * 60; n = v.acc | 0; if (n) { v.acc -= n; spawn(P.mist, (n + 1) >> 1, x - dx * 20, y, z - dz * 20, WHITE, 0.45); spawn(P.flake, n, x - dx * 14, y, z - dz * 14, ICEW, 0.5); }
    } else if (k === 'holybolt') {
      PA.spr(x, y, z, 90 + 12 * sin(t * 30 + s), 1, 0.82, 0.36, 0.8, 0, SPR.glow);
      PA.spr(x, y, z, 40, 1, 1, 0.9, 1, 0, SPR.glow); PA.spr(x, y, z, 96, 1, 0.92, 0.6, 1, t * 4 + s, SPR.flare);
      _ax.set(1, 0, 0); _q2.setFromAxisAngle(_ax, PI / 2); _q.multiply(_q2);
      B.crystal.put(x - dx * 40, y - dy * 40, z - dz * 40, 4 * grow, 56, 4 * grow, 1, 0.9, 0.55, 1, 0.2, s, 0, 0);
      v.acc += dt * 90; n = v.acc | 0; if (n) { v.acc -= n; spawn(P.twinkle, n, x - dx * 12, y, z - dz * 12, HOLY, 0.5); }
    } else if (k === 'shadowbolt') {
      var pu = 0.5 + 0.5 * sin(t * 26 + s);
      PN.spr(x - dx * 6, y, z - dz * 6, 62, 0.07, 0.03, 0.17, 0.95, t * 2 + s, SPR.smoke);                 // dark smoky shroud
      PN.spr(x, y, z, 40 * grow, 0.05, 0.02, 0.13, 1, 0, SPR.glow);                                       // dark orb body
      _q.setFromAxisAngle(AXY, t * 5 + s);
      B.sphere.put(x, y, z, 14 * grow, 14 * grow, 14 * grow, 0.553, 0.42, 1, 1, 1.6, 0, 0.5, s);          // violet rim
      PA.spr(x, y, z, 96 + 10 * pu, 0.42, 0.25, 1, 0.5, 0, SPR.glow);                                     // violet halo
      PA.spr(x + dx * 2, y, z + dz * 2, 17 + 4 * pu, 0.61, 0.95, 0.29, 1, 0, SPR.glow);                    // fel core
      PA.spr(x + dx * 2, y, z + dz * 2, 7, 0.95, 1, 0.85, 1, 0, SPR.glow);
      PA.spr(x, y, z, 46, 0.6, 0.95, 0.35, 0.6, -t * 5 + s, SPR.flare);
      for (n = 0; n < 2; n++) { var oa = t * 11 + s + n * PI; PA.spr(x - dx * 10 + (-dz) * cos(oa) * 15, y + sin(oa) * 15, z - dz * 10 + dx * cos(oa) * 15, 12, 0.61, 0.89, 0.29, 0.8, 0, SPR.glow); }
      v.acc += dt * 110; n = v.acc | 0; if (n) { v.acc -= n; spawn(P.shadowTrail, n, x - dx * 14, y, z - dz * 14, WHITE, 1); if ((frame & 1) === 0) spawn(P.hasteDot, 1, x - dx * 20, y - 4, z - dz * 20, VIOLET, 0.25); if ((frame & 3) === 0) spawn(P.felEmber, 1, x - dx * 10, y, z - dz * 10, FEL, 0.25); }
    } else if (k === 'heavyarrow') {
      B.arrow.put(x - dx * 20, y - dy * 20, z - dz * 20, 1.75, 1.75, 1.75, 1, 1, 1, 1, 0.25, 0.8, 0, 0);
      PA.spr(x + dx * 16, y, z + dz * 16, 40, 1, 0.92, 0.75, 0.8, t * 5, SPR.flare); PA.spr(x, y, z, 56, 1, 0.85, 0.6, 0.35, 0, SPR.glow);
      _ax.set(1, 0, 0); _q2.setFromAxisAngle(_ax, -PI / 2); _q.multiply(_q2);
      B.slash.put(x - dx * 30, y - dy * 30, z - dz * 30, 12, 12, 12, 1, 0.95, 0.85, 0.6, 0.25, 1, s, 2);
      B.slash.put(x - dx * 70, y - dy * 70, z - dz * 70, 18, 18, 18, 1, 0.95, 0.85, 0.35, 0.4, 1, s + 1, 2);
    } else if (k === 'volley') {
      var px = -dz, pz = dx;
      B.arrow.put(x - dx * 14, y, z - dz * 14, 1.1, 1.1, 1.1, 1, 1, 1, 1, 0.1, 0.5, 0, 0);
      B.arrow.put(x - dx * 44 + px * 9, y + 7, z - dz * 44 + pz * 9, 1.1, 1.1, 1.1, 1, 1, 1, 1, 0.1, 0.5, 0, 0);
      B.arrow.put(x - dx * 74 - px * 9, y - 6, z - dz * 74 - pz * 9, 1.1, 1.1, 1.1, 1, 1, 1, 1, 0.1, 0.5, 0, 0);
      PA.spr(x + dx * 8, y, z + dz * 8, 30, 1, 0.95, 0.85, 0.8, 0, SPR.flare);
      streakNow(x - dx * 44 + px * 9, y + 7, z - dz * 44 + pz * 9, dx, dz, 110, 7, 0.55);
      streakNow(x - dx * 74 - px * 9, y - 6, z - dz * 74 - pz * 9, dx, dz, 110, 7, 0.55);
    } else if (k === 'trap') {
      _q.setFromAxisAngle(AXY, t * 9); _ax.set(1, 0, 0.3).normalize(); _q2.setFromAxisAngle(_ax, t * 13); _q.multiply(_q2);
      B.trap.put(x, y, z, 13, 13, 13, 1, 1, 1, 1, 0.5, 0.5, 0, 0);
      PA.spr(x, y, z, 40, 1, 0.66, 0.12, 0.5, 0, SPR.glow);
    } else {
      B.arrow.put(x - dx * 14, y - dy * 14, z - dz * 14, 1.15, 1.15, 1.15, 1, 1, 1, 1, 0.1, 0.5, 0, 0);
      if (k !== 'arrow') { PA.spr(x, y, z, 50, v.r, v.g, v.b, 0.7, 0, SPR.glow); }
      else { PA.spr(x + dx * 8, y, z + dz * 8, 30, 1, 0.95, 0.85, 0.8, t * 4, SPR.flare); PA.spr(x, y, z, 30, 1, 0.9, 0.7, 0.3, 0, SPR.glow); }
    }
  }
  function streakNow(x, y, z, dx, dz, len, w, a) {
    rbBegin(0); rbPt(x, y, z, w, 1, 0.96, 0.88, a); rbPt(x - dx * len * 0.5, y, z - dz * len * 0.5, w, 1, 0.96, 0.88, a * 0.5); rbPt(x - dx * len, y, z - dz * len, w * 0.5, 1, 0.96, 0.88, 0); rbEnd();
  }
  function projTrail(v) {
    var T = TRAIL[v.kind] || TRAIL.arrow, n = v.hn, i, h = v.hist, tr = T[1], tg = T[2], tb = T[3];
    if (!TRAIL[v.kind]) { tr = v.r; tg = v.g; tb = v.b; }
    if (n < 2) return;
    rbBegin(0);
    for (i = 0; i < n; i++) { var k = i / (HN - 1); rbPt(h[i * 3], h[i * 3 + 1], h[i * 3 + 2], T[0] * (1 - k * 0.7), tr, tg, tb, T[4] * (1 - k) * (1 - k) * v.fade * min(1, i === 0 ? 0.6 : 1)); }
    rbEnd();
  }
  function syncProjectiles(ps, dt, t) {
    var i, p, v, l;
    if (ps) for (i = 0; i < ps.length; i++) {
      p = ps[i]; if (!p || typeof p !== 'object') continue;
      v = pvMap.get(p);
      var x = p.x || 0, z = p.y || 0, y = p.z === undefined ? gh(x, z) + 45 : p.z;   // p.z = absolute height
      if (!v) {
        v = pvPool.length ? pvPool.pop() : new PV();
        v.p = p; v.kind = p.kind || 'arrow'; v.hn = 0; v.fade = 1; v.dying = false; v.seed = rnd() * 100; v.acc = 0; v.age = 0; v.light = -1;
        var c = p.color ? col(p.color) : abCol(p.ab); v.r = c.r; v.g = c.g; v.b = c.b;
        v.x = x; v.y = y; v.z = z; v.dx = 1; v.dy = 0; v.dz = 0;
        var s = p.src; if (s && s.x !== undefined) { var bx = x - s.x, bz = z - s.y; l = sqrt(bx * bx + bz * bz); if (l > 1) { v.dx = bx / l; v.dz = bz / l; } }
        pvMap.set(p, v); pvList.push(v);
      }
      v.seen = frame; v.age += dt;
      var dx = 0, dy = 0, dz = 0;
      if (p.tx !== undefined && p.ty !== undefined) { dx = p.tx - x; dz = p.ty - z; }
      l = sqrt(dx * dx + dz * dz);
      if (l < 4) { dx = x - v.x; dy = y - v.y; dz = z - v.z; l = sqrt(dx * dx + dy * dy + dz * dz); }
      if (l > 0.5) { v.dx = dx / l; v.dy = dy / l; v.dz = dz / l; }
      v.x = x; v.y = y; v.z = z;
      v.hist.copyWithin(3, 0, (HN - 1) * 3); v.hist[0] = x; v.hist[1] = y; v.hist[2] = z; if (v.hn < HN) v.hn++;
      projHead(v, dt, t); projTrail(v);
    }
    for (i = pvList.length - 1; i >= 0; i--) {
      v = pvList[i];
      if (v.seen === frame) continue;
      if (!v.dying) { v.dying = true; if (v.light >= 0) { LT[v.light].hold = 0; v.light = -1; } }
      v.fade -= dt * 5;
      if (v.fade <= 0) { if (v.p) pvMap.delete(v.p); v.p = null; pvList[i] = pvList[pvList.length - 1]; pvList.pop(); pvPool.push(v); continue; }
      projTrail(v);
    }
  }

  /* ------------------------------------------------------------------ zones */
  function syncZones(zs, dt, t) {
    if (!zs) return;
    for (var i = 0; i < zs.length; i++) {
      var zn = zs[i]; if (!zn) continue;
      var x = zn.x || 0, z = zn.y || 0, r = zn.r || 62, age = zn.t || 0, arm = zn.arm || 0, armed = zn.armed !== undefined ? zn.armed : age >= arm;
      var enemy = havePlayer && zn.team !== undefined && zn.team !== playerTeam, vis = enemy ? 0.38 : 1;
      var end = zn.dur ? clamp01((zn.dur - age) / 0.8) : 1, seed = (x * 0.013 + z * 0.021), gz = gh(x, z);
      if (zn.kind !== 'trap') { gnd(0, DEC.soft, x, z, r, 0, 1, 1, 1, 0.5 * end, 1); continue; }
      if (!armed) {
        var tossDur = min(0.5, max(0.15, arm * 0.62)), k = clamp01(age / tossDur);
        if (k < 1 && zn.x0 !== undefined) {
          var px = zn.x0 + (x - zn.x0) * k, pz = zn.y0 + (z - zn.y0) * k, py = (gh(zn.x0, zn.y0) + 48) * (1 - k) + gz * k + 3 + 80 * 4 * k * (1 - k) * 0.5;
          _q.setFromAxisAngle(AXY, t * 8); _ax.set(1, 0, 0.3).normalize(); _q2.setFromAxisAngle(_ax, age * 22); _q.multiply(_q2);
          B.trap.put(px, py, pz, 13, 13, 13, 1, 1, 1, 1, 0.25, 0.5, 0, 0);
          PA.spr(px, py, pz, 30, 1, 0.66, 0.12, 0.4 * vis, 0, SPR.glow);
          streakNow(px, py, pz, (x - zn.x0) / (sqrt((x - zn.x0) * (x - zn.x0) + (z - zn.y0) * (z - zn.y0)) || 1), (z - zn.y0) / (sqrt((x - zn.x0) * (x - zn.x0) + (z - zn.y0) * (z - zn.y0)) || 1), 40, 5, 0.25 * vis);
          gnd(0, DEC.thin, x, z, r * (1.4 - 0.4 * k), 0, 1, 0.66, 0.12, 0.25 * k * vis, 1);
        } else {
          var kk = arm > tossDur ? clamp01((age - tossDur) / (arm - tossDur)) : 1;
          B.trap.put(x, gq(x, z, 14, seed) + 1.2, z, 13, 13, 13, 1, 1, 1, 1, 0.1 + 0.3 * kk, 0.5, 0, 0);
          gnd(0, DEC.trap, x, z, r * (0.6 + 0.4 * kk), seed, 0.6, 0.42, 0.14, (0.22 + 0.25 * kk) * vis, 1);
          gnd(0, DEC.thin, x, z, r * (1.5 - 0.5 * kk), 0, 1, 0.66, 0.12, 0.5 * kk * vis, 1);
        }
      } else {
        var pul = 0.5 + 0.5 * sin(t * 2.6 + seed * 9);
        B.trap.put(x, gq(x, z, 14, seed) + 1.2, z, 13, 13, 13, 1, 1, 1, 1, enemy ? 0.25 : (0.6 + 0.5 * pul), 0.5, 0, 0);
        gnd(1, DEC.disc, x, z, r * 0.9, 0, 0.05, 0.03, 0.01, 0.45 * end * vis, 0);
        gnd(0, DEC.trap, x, z, r, seed + t * 0.25, 1, 0.66, 0.14, (0.72 + 0.22 * pul) * end * vis, 1);
        gnd(0, DEC.soft, x, z, r * (0.75 + 0.3 * ((t * 0.5 + seed) % 1)), 0, 1, 0.6, 0.1, 0.45 * (1 - ((t * 0.5 + seed) % 1)) * end * vis, 1);
        if (!enemy) {
          PA.spr(x, gz + 9, z, 30 + 8 * pul, 1, 0.7, 0.16, (0.55 + 0.3 * pul) * end, 0, SPR.glow);
          if (hash(Math.floor(t * 4) + seed * 31) > 0.72 && (frame % 15) === 0) spawn(P.twinkleUp, 1, x, gz + 6, z, AMBER, 0.9);
        }
      }
    }
  }

  /* ------------------------------------------------------------------ floating combat text (2D overlay) */
  var TXN = 72, texts = [], tcur = 0;
  var TKIND = {
    dmg: { c: '#ffffff', c2: '#b9b2a6', px: 28, dur: 1.15 }, crit: { c: '#ffa22e', c2: '#d9560c', px: 40, dur: 1.5 }, heal: { c: '#5cf27a', c2: '#1f9a48', px: 28, dur: 1.25 }, absorb: { c: '#b4dcff', c2: '#6f9fd0', px: 22, dur: 1.1 },
    cc: { c: '#ffe14a', c2: '#d99a14', px: 24, dur: 1.4 }, immune: { c: '#b9b9b9', c2: '#7c7c7c', px: 22, dur: 1.2 }, res: { c: '#6fc3ff', c2: '#2f7fc4', px: 20, dur: 1.1 }, info: { c: '#f1e6c8', c2: '#b3a47c', px: 22, dur: 1.3 }
  };
  var STAG_X = [0, -1, 1, -0.5, 0.6, -1.3, 1.3];
  function addText(d) {
    if (!d || d.str === undefined || d.str === null) return;
    var o = texts[tcur]; tcur = (tcur + 1) % TXN;
    var K = TKIND[d.kind] || TKIND.info, u = d.u || null, st = null;
    o.on = true; o.t = 0; o.kind = d.kind in TKIND ? d.kind : 'info'; o.K = K;
    o.str = String(d.str); if (o.kind === 'cc') o.str = o.str.toUpperCase(); if (o.kind === 'crit' && o.str.indexOf('!') < 0) o.str += '!';
    o.mine = !!d.mine; o.dot = !!d.dot; o.u = u;
    o.x = u ? ux(u) : (d.x || 0); o.z = u ? uz(u) : (d.y || 0) + (d.u ? 0 : 0); o.up = (u ? (u.z || 0) : gh(d.x || 0, d.y || 0)) + 104;
    o.dur = K.dur * (o.dot ? 0.8 : 1);
    o.px = K.px * (o.mine ? 1.28 : 1) * (o.dot ? 0.7 : 1);
    o.ox = 0; o.oy = 0;
    if (u && ustates) {
      st = ustate(u);
      if (now - st.txtT < 0.5) st.txtN++; else st.txtN = 0;
      st.txtT = now;
      var kd = o.kind, lane = kd === 'heal' ? -52 : kd === 'absorb' ? 54 : kd === 'res' ? -48 : 0;
      o.ox = lane + STAG_X[st.txtN % STAG_X.length] * (lane ? 16 : 42) + (o.dot ? 40 : 0);
      o.oy = (st.txtN % 5) * 27 + (kd === 'crit' ? 8 : 0) + (kd === 'cc' || kd === 'immune' || kd === 'info' ? 40 : 0) - (kd === 'res' || kd === 'absorb' ? 14 : 0);
    } else o.ox = (rnd() - 0.5) * 30;
    o.drift = (o.kind === 'crit' ? 0 : (rnd() - 0.5) * 16) + (o.dot ? 14 : 0);
  }
  var fontCache = {};
  function font(px, serif) {      // half-pixel size steps (cached strings) so the pop animation scales smoothly
    var h2 = Math.round(px * 2), k = h2 + (serif ? 100000 : 0), f = fontCache[k];
    if (!f) f = fontCache[k] = serif ? ('bold ' + (h2 / 2) + "px Georgia, 'Palatino Linotype', 'Times New Roman', serif") : ('800 ' + (h2 / 2) + "px 'Segoe UI', system-ui, Roboto, 'Helvetica Neue', sans-serif");
    return f;
  }

  /* ================================================================== public API */
  V.init = function (sc, cam, rend) {
    if (!THREE) return;
    if (!sc || !cam || !rend) { if (!ready) return; sc = sc || scene; cam = cam || camera; rend = rend || renderer; }
    scene = sc; camera = cam; renderer = rend;
    if (ready) { if (root.parent !== scene) scene.add(root); for (var q = 0; q < lights.length; q++) if (lights[q].parent !== scene) scene.add(lights[q]); V.reset(); return; }
    _e = new THREE.Euler(0, 0, 0, 'YXZ'); _q = new THREE.Quaternion(); _q2 = new THREE.Quaternion(); _v = new THREE.Vector3(); _v2 = new THREE.Vector3(); _v3 = new THREE.Vector3();
    _s = new THREE.Vector3(); _m = new THREE.Matrix4(); _ax = new THREE.Vector3(); AXY = new THREE.Vector3(0, 1, 0); AXZ = new THREE.Vector3(0, 0, 1); ZAX = AXZ;
    root = new THREE.Group(); root.name = 'vfx'; root.matrixAutoUpdate = false;
    var sprTex = buildSpriteAtlas(), decTex = buildDecalAtlas(), noise = buildNoise();
    try { decTex.anisotropy = min(8, renderer.capabilities.getMaxAnisotropy()); } catch (e) { /* ignore */ }
    var maxPS = 256;
    try { var gl = renderer.getContext(), rg = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE); if (rg && rg[1]) maxPS = min(1024, rg[1]); } catch (e2) { /* ignore */ }
    var pU = { uAtlas: { value: sprTex }, uScale: { value: 1000 }, uMaxPS: { value: maxPS } };
    V._pU = pU;
    PN = new PSys(1000, 120, false, pU); PA = new PSys(2860, 520, true, pU);
    root.add(PN.mesh); root.add(PA.mesh);
    var fU = { uTime: U_TIME, uNoise: { value: noise } }, gU = { uAtlas: { value: decTex } };
    var gGeo = new THREE.BufferGeometry();
    gGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -1, 1, 0, -1, -1, 0, 1, 1, 0, 1], 3));
    gGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2)); gGeo.setIndex([0, 2, 1, 1, 2, 3]);
    var gMat = fxMat(GROUND_V, GROUND_F, gU, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    B.gLow = new Batch(gGeo, gMat, 96, 40); B.gHigh = new Batch(gGeo, gMat, 160, 41);
    var solidMat = new THREE.ShaderMaterial({ vertexShader: SOLID_V, fragmentShader: SOLID_F, vertexColors: true });
    B.arrow = new Batch(arrowGeo(), solidMat, 48, 0); B.plate = new Batch(plateGeo(), solidMat, 32, 0); B.trap = new Batch(trapGeo(), solidMat, 16, 0);
    var cMat = fxMat(FX_V, CRYSTAL_F, fU, { defines: { BARY: 1 } });
    B.blob = new Batch(blobGeo(), cMat, 24, 50); B.crystal = new Batch(crystalGeo(), cMat, 140, 51);
    B.beam = new Batch(new THREE.CylinderGeometry(1, 1, 1, 28, 1, true).translate(0, 0.5, 0), fxMat(FX_V, BEAM_F, fU), 56, 52);
    B.sphere = new Batch(new THREE.SphereGeometry(1, 32, 20), fxMat(FX_V, SPHERE_F, fU), 40, 53);
    B.slash = new Batch(slashGeo(), fxMat(FX_V, SLASH_F, fU), 56, 55);
    ribInit(fU); root.add(rib.mesh);
    batchList = [B.gLow, B.gHigh, B.arrow, B.plate, B.trap, B.blob, B.crystal, B.beam, B.sphere, B.slash];
    for (var i = 0; i < batchList.length; i++) root.add(batchList[i].mesh);
    for (i = 0; i < 2; i++) {
      var L = new THREE.PointLight(0xffffff, 0, 520, 1.6); L.castShadow = false; L.position.set(0, 60, 0);
      lights.push(L); LT.push({ t: 0, dur: 0.3, i0: 0, cur: 0, hold: 0, holdI: 0 }); scene.add(L);
    }
    for (i = 0; i < TXN; i++) texts.push({ on: false, t: 0, dur: 1, str: '', kind: 'dmg', K: TKIND.dmg, mine: false, dot: false, u: null, x: 0, z: 0, up: 0, px: 20, ox: 0, oy: 0, drift: 0 });
    for (i = 0; i < 96; i++) fxPool.push(new Fx());
    ustates = new WeakMap(); pvMap = new WeakMap();
    scene.add(root);
    ready = true;
  };

  V.reset = function () {
    trauma = 0; shakeOut.x = shakeOut.y = shakeOut.z = 0;
    for (var i = 0; i < texts.length; i++) texts[i].on = false;
    if (!ready) return;
    PA.n = PA.base = PA.ni = 0; PN.n = PN.base = PN.ni = 0; PA.flush(); PN.flush();
    while (fxActive.length) fxPool.push(fxActive.pop());
    for (i = 0; i < pvList.length; i++) { pvList[i].p = null; pvPool.push(pvList[i]); }
    pvList.length = 0; pvMap = new WeakMap(); ustates = new WeakMap();
    for (i = 0; i < LT.length; i++) { LT[i].cur = 0; LT[i].hold = 0; LT[i].holdI = 0; lights[i].intensity = 0; }
    for (i = 0; i < batchList.length; i++) { batchList[i].n = 0; batchList[i].flush(); }
    rib.n = 0; ribFlush();
  };

  V.emit = function (name, d) {
    if (name === 'text') { addText(d); return; }
    if (!ready) return;
    var fn = EV[name];
    if (!fn) return;
    d = d || {};
    GB = evBase(name, d);
    try { fn(d); } finally { GB = 0; }
  };
  // ground height the effects of an event are based on (see GB)
  function evBase(name, d) {
    if (name === 'victory' || name === 'gateOpen') return 0;
    if (name === 'blink') { if (typeof d.x1 === 'number' && typeof d.y1 === 'number') return gh(d.x1, d.y1); }
    else if (typeof d.x === 'number' && typeof d.y === 'number') return gh(d.x, d.y);
    if (d.zone) return gh(d.zone.x || 0, d.zone.y || 0);
    var u = (name === 'interrupt' || name === 'heal') ? d.target : (d.u || d.target);
    return (u && typeof u.x === 'number') ? gh(u.x, u.y || 0) : 0;
  }

  V.shake = function () { return shakeOut; };

  var _sz = null;
  V.update = function (dt, t, state) {
    if (typeof t === 'object' && t && state === undefined) { state = t; t = now + dt; }   // tolerate update(dt, state)
    if (!(dt >= 0)) dt = 0; if (dt > 0.1) dt = 0.1;
    if (typeof t !== 'number') t = now + dt;
    now = t; frame++;
    var i, e, k;
    // texts
    for (i = 0; i < texts.length; i++) { e = texts[i]; if (e.on) { e.t += dt; if (e.t >= e.dur) e.on = false; } }
    // shake
    trauma -= dt * 1.7; if (trauma < 0) trauma = 0;
    var amp = 8 * trauma * trauma;
    shakeOut.x = amp * (sin(t * 53.1) + sin(t * 31.7 + 1.3)) * 0.5; shakeOut.y = amp * (sin(t * 47.3 + 2.1) + sin(t * 27.9 + 0.4)) * 0.5; shakeOut.z = amp * (sin(t * 41.9 + 4.2) + sin(t * 35.3 + 3.1)) * 0.35;
    if (!ready) return;
    state = state || G.state || {};
    U_TIME.value = t % 1000;
    if (!_sz) _sz = new THREE.Vector4();
    renderer.getCurrentViewport(_sz);                  // device pixels; honours sub-viewports
    V._pU.uScale.value = camera.projectionMatrix.elements[5] * (_sz.w || 1080) * 0.5;
    var pl = state.player;
    havePlayer = !!pl; if (pl) { playerX = pl.x || 0; playerZ = pl.y || 0; playerTeam = pl.team || 0; }

    PN.update(dt); PA.update(dt);
    // lights
    for (i = 0; i < LT.length; i++) {
      var L = LT[i];
      if (L.hold > 0) { L.hold--; if (L.hold === 0) { L.t = 0; L.dur = 0.15; L.i0 = L.holdI; L.holdI = 0; } }
      else if (L.cur > 0) { L.t += dt; k = L.t / L.dur; L.cur = k >= 1 ? 0 : L.i0 * (1 - k) * (1 - k); }
      lights[i].intensity = L.cur;
    }
    // transient effects
    for (i = fxActive.length - 1; i >= 0; i--) {
      e = fxActive[i];
      if (e.delay > 0) { e.delay -= dt; if (e.delay > 0) continue; }
      e.t += dt; k = e.t / e.dur;
      if (k >= 1) { if ((e.fn === F_BURST || e.fn === F_KICK) && !e.started) e.fn(e, 1, dt); e.u = null; e.p = null; fxActive[i] = fxActive[fxActive.length - 1]; fxActive.pop(); fxPool.push(e); continue; }
      if (e.u && e.u.hidden) continue;
      e.fn(e, k, dt);
    }
    // units
    var us = state.units;
    if (us) for (i = 0; i < us.length; i++) { var u = us[i]; if (!u || u.hidden) continue; syncUnit(u, dt, t); }
    syncProjectiles(state.projectiles, dt, t);
    syncZones(state.zones, dt, t);

    for (i = 0; i < batchList.length; i++) batchList[i].flush();
    ribFlush(); PN.flush(); PA.flush();
  };

  V.drawOverlay = function (ctx, project, state, t) {
    if (!ctx || !project) return;
    var i, o, any = false;
    for (i = 0; i < texts.length; i++) if (texts[i].on) { any = true; break; }
    if (!any) return;
    var cv = ctx.canvas, vh = V.textScale || ((cv && (cv.clientHeight || cv.height)) || 900) / 900;
    vh = vh < 0.7 ? 0.7 : vh > 2.2 ? 2.2 : vh;
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; ctx.miterLimit = 2;
    var dpr = window.devicePixelRatio || 1, hasLS = 'letterSpacing' in ctx; if (!(dpr >= 1)) dpr = 1; if (dpr > 3) dpr = 3;
    for (var pass = 0; pass < 2; pass++) {              // dots first, so real hits sit on top
      for (i = 0; i < texts.length; i++) {
        o = texts[i]; if (!o.on || (o.dot ? 0 : 1) !== pass) continue;
        var k = o.t / o.dur, u = o.u, x = o.x, z = o.z, up = o.up;
        if (u && u.alive !== false && !u.hidden) { x = o.x += (ux(u) - o.x) * 0.2; z = o.z += (uz(u) - o.z) * 0.2; up = o.up += ((u.z || 0) + 104 - o.up) * 0.2; }
        var rise = 62 * (1 - (1 - k) * (1 - k)) + 14 * k;
        var p = project(x, up + rise * 0.55, z);
        if (!p || p.vis === false) continue;
        var s = p.s === undefined ? 1 : p.s; s = s < 0.6 ? 0.6 : s > 1.6 ? 1.6 : s;
        var pop, pt = o.t / 0.16, crit = o.kind === 'crit';
        if (pt < 1) { pop = crit ? (2.1 - 1.1 * outBack(pt)) : (0.55 + 0.45 * outBack(pt) + 0.16 * sin(pt * PI)); } else pop = 1 + (crit ? 0.05 * sin((o.t - 0.16) * 14) * max(0, 1 - (o.t - 0.16) * 3) : 0);
        var a = min(1, o.t * 14) * (1 - smooth(0.62, 1, k)); if (o.dot) a *= 0.72;
        if (a <= 0.01) continue;
        var so = (0.5 + 0.5 * s) * vh, px = o.px * (0.45 + 0.55 * s) * pop * vh, X = p.x + (o.ox + o.drift * k) * so, Y = p.y - (o.oy + rise * 0.45) * so;
        var serif = o.kind !== 'cc' && o.kind !== 'immune' && o.kind !== 'info' && o.kind !== 'absorb', bev = max(1, Math.round(px * 0.05 * dpr)) / dpr;
        X = Math.round(X * dpr) / dpr; Y = Math.round(Y * dpr) / dpr;          // whole device pixels: no shimmer while floating
        ctx.globalAlpha = a;
        ctx.font = font(px, serif);
        if (hasLS) ctx.letterSpacing = serif ? '0px' : (o.kind === 'cc' ? '1px' : '0.5px');
        ctx.lineWidth = max(3, px * 0.2); ctx.strokeStyle = 'rgba(0,0,0,0.42)'; ctx.strokeText(o.str, X, Y + bev * 2);      // soft drop shadow
        ctx.lineWidth = max(2.5, px * 0.16); ctx.strokeStyle = crit ? '#3d0c00' : 'rgba(14,10,8,0.96)'; ctx.strokeText(o.str, X, Y + bev * 0.5);   // outline
        ctx.fillStyle = o.K.c2; ctx.fillText(o.str, X, Y + bev);            // lower bevel
        ctx.fillStyle = o.K.c; ctx.fillText(o.str, X, Y);
        if (crit && pt < 1.6) { ctx.globalAlpha = a * max(0, 1 - pt / 1.6) * 0.8; ctx.fillStyle = '#fff6d8'; ctx.fillText(o.str, X, Y); }
      }
    }
    ctx.restore();
  };

  // debug / test helpers (not part of the contract)
  V.info = function () {
    if (!ready) return {};
    var calls = 0, i, o = {};
    for (i = 0; i < batchList.length; i++) if (batchList[i].mesh.visible) calls++;
    if (rib.mesh.visible) calls++; if (PA.mesh.visible) calls++; if (PN.mesh.visible) calls++;
    o.drawCalls = calls; o.particlesAdd = PA.base + PA.ni; o.particlesNormal = PN.base + PN.ni; o.effects = fxActive.length; o.projectiles = pvList.length;
    o.instances = {}; for (var k in B) o.instances[k] = B[k].mesh.count;
    o.ribbonSegs = rib.geo.drawRange.count / 6;
    return o;
  };
  V._root = function () { return root; };
})();
