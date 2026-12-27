/* 30-chars.js — procedural skeletal characters (Canvas 2D vector) for the five classes.
   API:  G.Chars.draw(ctx, u, t, opts)      G.Chars.drawPortrait(ctx, cls, x, y, size, t)
   Rig: hips, torso, head, two-bone IK arms + legs, weapon attachment, spring-driven cloth.
   Local space: origin at the feet, +x = facing direction, -y = up. No gradients / shadowBlur per frame;
   colours come from cached palettes (normal, 4 hit-flash levels, dead/desaturated). */
(function () {
  'use strict';
  var G = window.G = window.G || {};
  var PI = Math.PI, TAU = PI * 2, sin = Math.sin, cos = Math.cos, abs = Math.abs,
      min = Math.min, max = Math.max, sqrt = Math.sqrt;

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, k) { return a + (b - a) * k; }
  function sm(p) { p = p < 0 ? 0 : p > 1 ? 1 : p; return p * p * (3 - 2 * p); }
  function seg(p, a, b) { return clamp((p - a) / (b - a), 0, 1); }
  function mix3(i, w, k, a, b, r) { return lerp(lerp(lerp(i, w, a), k, b), i, r); }

  /* ------------------------------------------------------------------ rig configuration */
  var CFG = {
    vanguard:    { lu: 19, ll: 19, T: 28.5, nk: 3, hr: 9.5, sw: 9, au: 15, al: 14, lw: 9.5, aw: 8.5, stF: -8, stB: 9,
                   hf: [13, 19], hb: [10, 16], wa: -1.15, wb: 0, two: 1, grip2: -9, crouch: 0.5, lean: 0.05,
                   stride: 15, lift: 8, shadow: 27, pk: 46, px: 0.46, py: 0.47 },
    arcanist:    { lu: 18, ll: 18, T: 25, nk: 3, hr: 8, sw: 5, au: 12.5, al: 12, lw: 6, aw: 5.2, stF: -3, stB: 4,
                   hf: [17, 13], hb: [5, 16], wa: -1.42, wb: 0, two: 0, grip2: 9, crouch: 0, lean: 0,
                   stride: 10, lift: 5, shadow: 20, pk: 40, px: 0.46, py: 0.5 },
    shade:       { lu: 18, ll: 18, T: 22, nk: 2.5, hr: 7.6, sw: 6, au: 12.5, al: 12, lw: 6.6, aw: 5.6, stF: -9, stB: 10,
                   hf: [12, 11], hb: [13, 14], wa: -0.6, wb: 0.75, two: 0, grip2: 0, crouch: 6, lean: 0.3,
                   stride: 17, lift: 9, shadow: 21, pk: 36, px: 0.42, py: 0.47 },
    lightwarden: { lu: 18, ll: 18, T: 27, nk: 3, hr: 8.2, sw: 6.5, au: 13, al: 12.5, lw: 7, aw: 6, stF: -3, stB: 5,
                   hf: [7, 18], hb: [12, 9], wa: 0.78, wb: 0, two: 0, grip2: 0, crouch: 0, lean: 0,
                   stride: 10, lift: 5, shadow: 22, pk: 44, px: 0.47, py: 0.47 },
    ranger:      { lu: 19, ll: 19, T: 24, nk: 3, hr: 7.8, sw: 6, au: 13, al: 12.5, lw: 6.6, aw: 5.6, stF: -5, stB: 5,
                   hf: [3, 19], hb: [13, 13], wa: 0, wb: 0.16, two: 0, grip2: 0, crouch: 1, lean: 0.04,
                   stride: 16, lift: 8, shadow: 20, pk: 38, px: 0.45, py: 0.47 }
  };

  /* ------------------------------------------------------------------ palettes */
  var PAL = {
    vanguard: { ol: '#14151c', plate: '#8b96a8', dark: '#333846', gold: '#e2ac3e', cloth: '#b32a22', leather: '#523a2a',
                horn: '#e8dcc0', horn2: '#b7a88c', blade: '#d3dbe6', eye: '#ffb43c' },
    arcanist: { ol: '#0d1130', robe: '#2b4fae', under: '#6540b4', trim: '#d6dff0', skin: '#ecc8aa', hoodIn: '#141a40',
                wood: '#5e4230', gold: '#dcb85c', crystal: '#9ee9ff', eye: '#c8f2ff', shoe: '#2a2444' },
    shade:    { ol: '#0b0c10', leather: '#474b56', dark: '#2a2c35', strap: '#7d6543', buckle: '#c9c093', scarf: '#6a4bd6',
                blade: '#cfd8de', eye: '#8dff5a', skin: '#b99a80', cowl: '#383b46' },
    lightwarden: { ol: '#4a3820', cloth: '#f2ecde', under: '#c9bea6', gold: '#e6b944', stole: '#c8862a', skin: '#e8c09c',
                hair: '#f6f1e4', book: '#7c2f2c', page: '#fff6dc', halo: '#ffe07a', wood: '#7a5a34' },
    ranger:   { ol: '#131d10', cloak: '#2f6e3c', mail: '#8c9c7a', leather: '#74502f', pants: '#4b3b2b', skin: '#dfb48e',
                feather: '#d8a657', featherW: '#f1ead6', wood: '#8c5c31', string: '#efe8d2', hair: '#8a4320', steel: '#cdd5da' }
  };
  var palCache = {};
  function rgb(h) { var n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
  function fmt(c) { return 'rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')'; }
  function tone(c, k) { // k>0 lighten (warm), k<0 darken (cool)
    if (k > 0) return [c[0] + (255 - c[0]) * k, c[1] + (250 - c[1]) * k, c[2] + (235 - c[2]) * k];
    k = 1 + k; return [c[0] * k * 0.96, c[1] * k * 0.97, c[2] * k * 1.04 > 255 ? 255 : c[2] * k * 1.04];
  }
  function adj(c, mode) {
    if (mode === 0) return c;
    if (mode <= 4) { var f = mode / 4 * 0.82; return [c[0] + (255 - c[0]) * f, c[1] + (255 - c[1]) * f, c[2] + (255 - c[2]) * f]; }
    var l = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
    return [lerp(c[0], l, 0.62) * 0.7, lerp(c[1], l, 0.62) * 0.7, lerp(c[2], l, 0.62) * 0.72];
  }
  function getPal(cls, team, mode) {
    var key = cls + team + '_' + mode, o = palCache[key];
    if (o) return o;
    o = palCache[key] = {};
    var d = PAL[cls], k, b;
    for (k in d) { b = rgb(d[k]); o[k] = fmt(adj(b, mode)); o[k + 'L'] = fmt(adj(tone(b, 0.3), mode)); o[k + 'D'] = fmt(adj(tone(b, -0.3), mode)); o[k + 'S'] = fmt(adj(tone(b, -0.52), mode)); }
    var tc = (team === 0 || team === 1) && G.TEAM_COLORS ? G.TEAM_COLORS[team] : (G.CLASSES && G.CLASSES[cls] ? G.CLASSES[cls].accent : '#cccccc');
    b = rgb(tc); o.team = fmt(adj(b, mode)); o.teamL = fmt(adj(tone(b, 0.35), mode)); o.teamD = fmt(adj(tone(b, -0.35), mode));
    o.dead = mode === 5;
    return o;
  }

  /* ------------------------------------------------------------------ sprites (glow / shadow / portrait backdrop) */
  var glowCache = {}, glowN = 0, shadowSpr = null, backCache = {};
  function mkCanvas(w, h) { var cv = document.createElement('canvas'); cv.width = w; cv.height = h; return cv; }
  function glowSprite(col) {
    var g = glowCache[col];
    if (g) return g;
    if (glowN > 48) { glowCache = {}; glowN = 0; }
    var cv = mkCanvas(64, 64), x = cv.getContext('2d'), c3;
    x.fillStyle = col; x.fillRect(0, 0, 1, 1);
    c3 = x.getImageData(0, 0, 1, 1).data; x.clearRect(0, 0, 64, 64);
    var s = c3[0] + ',' + c3[1] + ',' + c3[2], gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(0.18, 'rgba(' + s + ',0.8)');
    gr.addColorStop(0.5, 'rgba(' + s + ',0.25)'); gr.addColorStop(1, 'rgba(' + s + ',0)');
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    glowCache[col] = cv; glowN++;
    return cv;
  }
  function getShadow() {
    if (shadowSpr) return shadowSpr;
    var cv = mkCanvas(96, 96), x = cv.getContext('2d'), gr = x.createRadialGradient(48, 48, 4, 48, 48, 48);
    gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.38)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 96, 96);
    return (shadowSpr = cv);
  }
  function getBackdrop(cls) {
    var b = backCache[cls];
    if (b) return b;
    var cv = mkCanvas(160, 160), x = cv.getContext('2d');
    var cc = rgb(G.CLASSES && G.CLASSES[cls] ? G.CLASSES[cls].color : '#888888');
    var gr = x.createRadialGradient(72, 62, 6, 80, 80, 118);
    gr.addColorStop(0, fmt([cc[0] * 0.62 + 20, cc[1] * 0.62 + 20, cc[2] * 0.62 + 24]));
    gr.addColorStop(0.55, fmt([cc[0] * 0.26 + 12, cc[1] * 0.26 + 12, cc[2] * 0.26 + 16]));
    gr.addColorStop(1, '#0a0b10');
    x.fillStyle = gr; x.fillRect(0, 0, 160, 160);
    // faint radial rays
    x.globalAlpha = 0.07; x.fillStyle = '#ffffff'; x.translate(76, 70);
    for (var i = 0; i < 12; i++) { x.rotate(TAU / 12); x.beginPath(); x.moveTo(0, 0); x.lineTo(-14, -170); x.lineTo(14, -170); x.fill(); }
    return (backCache[cls] = cv);
  }

  /* ------------------------------------------------------------------ drawing helpers (module-level state) */
  var WEAP = true, c = null, OL = 1.5, OC = '#000', LX = -1, HI = false, BA = 1, TT = 0;

  function fs(fill) { c.fillStyle = fill; c.fill(); c.strokeStyle = OC; c.lineWidth = OL; c.stroke(); }
  function fo(fill) { c.fillStyle = fill; c.fill(); }
  function ln(x1, y1, x2, y2, w, col) { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.strokeStyle = col; c.lineWidth = w; c.stroke(); }
  function circ(x, y, r, fill) { c.beginPath(); c.arc(x, y, r, 0, TAU); fs(fill); }
  function dot(x, y, r, fill) { c.beginPath(); c.arc(x, y, r, 0, TAU); c.fillStyle = fill; c.fill(); }
  function ell(x, y, rx, ry, rot, fill) { c.beginPath(); c.ellipse(x, y, rx, ry, rot, 0, TAU); fs(fill); }
  // two-segment limb: outline, base colour, optional highlight stripe on the lit side
  function limb(ax, ay, jx, jy, ex, ey, w, col, hi) {
    c.beginPath(); c.moveTo(ax, ay); c.lineTo(jx, jy); c.lineTo(ex, ey);
    c.lineWidth = w + OL * 2; c.strokeStyle = OC; c.stroke();
    c.lineWidth = w; c.strokeStyle = col; c.stroke();
    if (hi) {
      var ox = LX * w * 0.2, oy = -w * 0.14;
      c.beginPath(); c.moveTo(ax + ox, ay + oy); c.lineTo(jx + ox, jy + oy); c.lineTo(ex + ox, ey + oy);
      c.lineWidth = w * 0.36; c.strokeStyle = hi; c.stroke();
    }
  }
  // band along a segment between fractions f0..f1 (bracers, greaves, armbands)
  function band(x1, y1, x2, y2, f0, f1, w, col, hi) {
    var ax = x1 + (x2 - x1) * f0, ay = y1 + (y2 - y1) * f0, bx = x1 + (x2 - x1) * f1, by = y1 + (y2 - y1) * f1;
    c.lineCap = 'butt';
    c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by);
    c.lineWidth = w + OL * 2; c.strokeStyle = OC; c.stroke();
    c.beginPath(); c.moveTo(lerp(ax, bx, 0.04), lerp(ay, by, 0.04)); c.lineTo(lerp(ax, bx, 0.96), lerp(ay, by, 0.96));
    c.lineWidth = w; c.strokeStyle = col; c.stroke();
    if (hi) {
      var ox = LX * w * 0.22, oy = -w * 0.12;
      c.beginPath(); c.moveTo(lerp(ax, bx, 0.1) + ox, lerp(ay, by, 0.1) + oy); c.lineTo(lerp(ax, bx, 0.9) + ox, lerp(ay, by, 0.9) + oy);
      c.lineWidth = w * 0.3; c.strokeStyle = hi; c.stroke();
    }
    c.lineCap = 'round';
  }
  // tapered plate along a segment
  function plate(x1, y1, x2, y2, w1, w2, fill) {
    var dx = x2 - x1, dy = y2 - y1, d = sqrt(dx * dx + dy * dy) || 1, nx = -dy / d, ny = dx / d;
    c.beginPath();
    c.moveTo(x1 + nx * w1, y1 + ny * w1); c.lineTo(x2 + nx * w2, y2 + ny * w2);
    c.lineTo(x2 - nx * w2, y2 - ny * w2); c.lineTo(x1 - nx * w1, y1 - ny * w1); c.closePath(); fs(fill);
  }
  function boot(fx, fy, len, w, col, hi) {
    var fa = clamp(-fy * 0.07, 0, 0.8), hx = fx - 1.5, hy = fy - w * 0.5, tx = hx + cos(fa) * len, ty = hy + sin(fa) * len;
    c.beginPath(); c.moveTo(hx, hy); c.lineTo(tx, ty);
    c.lineWidth = w + OL * 2; c.strokeStyle = OC; c.stroke();
    c.lineWidth = w; c.strokeStyle = col; c.stroke();
    if (hi) { c.beginPath(); c.moveTo(hx + 1, hy - w * 0.18); c.lineTo(tx - 1, ty - w * 0.18); c.lineWidth = w * 0.3; c.strokeStyle = hi; c.stroke(); }
  }
  function glow(x, y, r, col, a) {
    if (a <= 0.01) return;
    var ga = c.globalAlpha;
    c.globalCompositeOperation = 'lighter'; c.globalAlpha = ga * min(1, a);
    c.drawImage(glowSprite(col), x - r, y - r, r * 2, r * 2);
    c.globalAlpha = ga; c.globalCompositeOperation = 'source-over';
  }
  // hanging cloth strip with a 4-link chain; ang 0 = straight down, + = streams backwards (-x)
  var CX = new Float32Array(6), CY = new Float32Array(6), NX = new Float32Array(6), NY = new Float32Array(6);
  function cloth(ax, ay, w0, w1, len, ang, curl, wav, wph, fill, tat, trim, fold) {
    var n = 4, L = len / n, x = ax, y = ay, a, i, dx = 0, dy = 1, w;
    for (i = 0; i <= n; i++) {
      CX[i] = x; CY[i] = y;
      a = ang + curl * i + wav * sin(wph - i * 1.25) * (i + 1) / n;
      dx = -sin(a); dy = cos(a);
      NX[i] = dy; NY[i] = -dx;
      x += dx * L; y += dy * L;
    }
    c.beginPath();
    for (i = 0; i <= n; i++) { w = (w0 + (w1 - w0) * i / n) * 0.5; x = CX[i] + NX[i] * w; y = CY[i] + NY[i] * w; if (i) c.lineTo(x, y); else c.moveTo(x, y); }
    w = w1 * 0.5;
    var ex = CX[n], ey = CY[n], nx = NX[n], ny = NY[n];
    if (tat) {
      c.lineTo(ex + nx * w * 0.55 - dx * tat * 0.3, ey + ny * w * 0.55 - dy * tat * 0.3);
      c.lineTo(ex + nx * w * 0.3 + dx * tat * 0.7, ey + ny * w * 0.3 + dy * tat * 0.7);
      c.lineTo(ex - dx * tat, ey - dy * tat);
      c.lineTo(ex - nx * w * 0.4 + dx * tat, ey - ny * w * 0.4 + dy * tat);
      c.lineTo(ex - nx * w * 0.7 - dx * tat * 0.5, ey - ny * w * 0.7 - dy * tat * 0.5);
    }
    for (i = n; i >= 0; i--) { w = (w0 + (w1 - w0) * i / n) * 0.5; c.lineTo(CX[i] - NX[i] * w, CY[i] - NY[i] * w); }
    c.closePath(); fs(fill);
    if (fold) {
      c.beginPath(); c.moveTo(CX[1] + NX[1] * w0 * 0.12, CY[1] + NY[1] * w0 * 0.12);
      c.quadraticCurveTo(CX[2] - NX[2] * w1 * 0.1, CY[2] - NY[2] * w1 * 0.1, CX[3] + NX[3] * w1 * 0.14, CY[3] + NY[3] * w1 * 0.14);
      c.lineTo(lerp(CX[3], CX[4], 0.6), lerp(CY[3], CY[4], 0.6));
      c.strokeStyle = fold; c.lineWidth = max(0.8, w1 * 0.045); c.stroke();
    }
    if (trim) {
      var k = tat ? 0.55 : 0.82, px = lerp(CX[n - 1], CX[n], k), py = lerp(CY[n - 1], CY[n], k), ww = lerp(w0, w1, (n - 1 + k) / n) * 0.5 - 0.6;
      c.beginPath(); c.moveTo(px + nx * ww, py + ny * ww); c.lineTo(px - nx * ww, py - ny * ww);
      c.strokeStyle = trim; c.lineWidth = 1.3; c.lineCap = 'butt'; c.stroke(); c.lineCap = 'round';
    }
  }
  var IKx = 0, IKy = 0, IEx = 0, IEy = 0;
  function ik(ax, ay, tx, ty, l1, l2, sgn) {
    var dx = tx - ax, dy = ty - ay, d = sqrt(dx * dx + dy * dy) || 0.001, m = l1 + l2 - 0.05, mn = abs(l1 - l2) + 0.05, k;
    if (d > m) { k = m / d; dx *= k; dy *= k; d = m; } else if (d < mn) { k = mn / d; dx *= k; dy *= k; d = mn; }
    var a = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = sqrt(max(0, l1 * l1 - a * a)), ux = dx / d, uy = dy / d;
    IKx = ax + ux * a - uy * h * sgn; IKy = ay + uy * a + ux * h * sgn; IEx = ax + dx; IEy = ay + dy;
  }

  /* ------------------------------------------------------------------ pose */
  var KEYS = ['hipX', 'hipY', 'lean', 'head', 'ffx', 'ffy', 'fbx', 'fby', 'hfx', 'hfy', 'hbx', 'hby', 'wa', 'wb', 'two', 'x1', 'x2', 'x3', 'fall'];
  function newPose() { var p = {}, i; for (i = 0; i < KEYS.length; i++) p[KEYS[i]] = 0; return p; }
  function copyPose(a, b) { for (var i = 0; i < KEYS.length; i++) b[KEYS[i]] = a[KEYS[i]]; }
  var TP = newPose();

  function localAim(u) {
    if (typeof u.aim !== 'number') return 0;
    var d = u.dir === -1 ? -1 : 1;
    return clamp(Math.atan2(sin(u.aim), cos(u.aim) * d), -0.6, 0.6);
  }

  // x1: ranger draw / shade off-hand smear / caster glow   x2: melee smear / arrow nocked / tome open   x3: cast intensity
  function targetPose(P, u, cls, cfg, st, t) {
    var seed = st.seed, anim = u.anim || 'idle', aT = u.animT || 0, br = sin(t * 2.1 + seed), la;
    if (u.alive === false) anim = 'dead';
    P.hipX = 0; P.hipY = cfg.crouch; P.lean = cfg.lean; P.head = 0;
    P.ffx = cfg.stF; P.ffy = 0; P.fbx = cfg.stB; P.fby = 0;
    P.hfx = cfg.hf[0]; P.hfy = cfg.hf[1]; P.hbx = cfg.hb[0]; P.hby = cfg.hb[1];
    P.wa = cfg.wa; P.wb = cfg.wb; P.two = cfg.two; P.x1 = 0; P.x2 = 0; P.x3 = 0; P.fall = 0;
    if (cls === 'ranger') P.x2 = 0;
    if (cls === 'lightwarden') P.x2 = 0.55;

    if (anim === 'run') {
      var sp = sqrt((u.vx || 0) * (u.vx || 0) + (u.vy || 0) * (u.vy || 0)), k = clamp(sp / 225, 0.35, 1.25);
      var ph = st.ph, cs = cos(ph), sn = sin(ph);
      P.ffx = cfg.stride * cs * k; P.ffy = -cfg.lift * max(0, -sn) * k - 0.01;
      P.fbx = -cfg.stride * cs * k; P.fby = -cfg.lift * max(0, sn) * k - 0.01;
      P.hipY = cfg.crouch + 1.2 + 2.2 * abs(cs) * k; P.hipX = 1.5 * k;
      P.lean = cfg.lean + 0.2 * k; P.head = -0.08 * k;
      if (cls === 'vanguard') {
        P.two = 0; P.hfx = 5 + cs * 2; P.hfy = 7 + abs(cs) * 2; P.wa = -2.25 + cs * 0.06; P.lean += 0.05;
        P.hbx = 6 + 9 * cs * k; P.hby = 17 - 3 * abs(cs);
      } else if (cls === 'arcanist') {
        P.lean = 0.16 * k; P.hfx = 12 + cs * 2; P.hfy = 9; P.wa = -1.18 + cs * 0.05;
        P.hbx = 2 + 8 * cs * k; P.hby = 15 - 2 * abs(cs);
      } else if (cls === 'shade') {
        P.lean = 0.52 * k + 0.1; P.hipY += 1; P.head = -0.25 * k;
        P.hfx = -10 - 3 * cs; P.hfy = 11 + sn * 1.5; P.wa = 2.75;
        P.hbx = -8 + 3 * cs; P.hby = 12 - sn * 1.5; P.wb = 2.85;
      } else if (cls === 'lightwarden') {
        P.lean = 0.14 * k; P.hfx = 4 - 5 * cs * k; P.hfy = 17 - 2 * abs(cs); P.wa = 0.55 - cs * 0.15;
        P.hbx = 8; P.hby = 11 + abs(cs); P.x2 = 0.15;
      } else {
        P.hfx = 2 - 9 * cs * k; P.hfy = 16 - 3 * abs(cs);
        P.hbx = 10 + 4 * cs * k; P.hby = 13; P.wb = 0.7 + cs * 0.08;
      }
    } else if (anim === 'attack') {
      var p = clamp(aT / (u.attackDur || 0.4), 0, 1), a, b, r;
      if (cls === 'vanguard') {
        a = sm(seg(p, 0, 0.3)); b = sm(seg(p, 0.3, 0.52)); r = sm(seg(p, 0.72, 1));
        P.hfx = mix3(P.hfx, -3, 18, a, b, r); P.hfy = mix3(P.hfy, -11, 11, a, b, r);
        P.wa = mix3(P.wa, -2.75, 0.7, a, b, r); P.lean = mix3(P.lean, -0.2, 0.4, a, b, r);
        P.hipX = mix3(0, -3, 8, a, b, r); P.hipY = mix3(P.hipY, 0, 4, a, b, r);
        P.fbx = mix3(P.fbx, P.fbx - 1, P.fbx + 9, a, b, r); P.ffx = mix3(P.ffx, P.ffx, P.ffx - 3, a, b, r);
        P.fby = -4 * sin(PI * seg(p, 0.2, 0.5)); P.head = mix3(0, -0.15, 0.12, a, b, r);
        P.x2 = (p > 0.3 && p < 0.62) ? sin(PI * seg(p, 0.3, 0.62)) : 0;
      } else if (cls === 'shade') {
        a = sm(seg(p, 0, 0.28)); b = sm(seg(p, 0.3, 0.58)); r = sm(seg(p, 0.7, 1));
        var lg = sin(PI * sm(seg(p, 0, 0.85)));
        P.hipX = 10 * lg; P.lean += 0.18 * lg; P.fbx += 9 * lg; P.hipY += 2 * lg; P.ffx -= 2 * lg;
        P.hfx = lerp(lerp(-1, 21, a), cfg.hf[0], r); P.hfy = lerp(lerp(0, 9, a), cfg.hf[1], r);
        P.wa = lerp(lerp(-2.5, 0.55, a), cfg.wa, r);
        P.hbx = lerp(lerp(lerp(cfg.hb[0], 1, a), 21, b), cfg.hb[0], r); P.hby = lerp(lerp(lerp(cfg.hb[1], 14, a), 2, b), cfg.hb[1], r);
        P.wb = lerp(lerp(lerp(cfg.wb, 2.2, a), -0.5, b), cfg.wb, r);
        P.x2 = (p < 0.3) ? sin(PI * seg(p, 0, 0.3)) : 0; P.x1 = (p > 0.3 && p < 0.6) ? sin(PI * seg(p, 0.3, 0.6)) : 0;
      } else if (cls === 'ranger') {
        la = localAim(u);
        a = sm(seg(p, 0, 0.2)) * (1 - sm(seg(p, 0.8, 1)));
        var dr = sm(seg(p, 0.08, 0.5)), rel = seg(p, 0.56, 0.6);
        P.hbx = lerp(P.hbx, 17, a); P.hby = lerp(P.hby, 1.5 + la * 6, a); P.wb = lerp(P.wb, la, a);
        P.x1 = dr * (1 - rel) + (rel >= 1 ? -0.1 * sin((p - 0.6) * 55) * (1 - p) * 2.5 : 0);
        P.x2 = p < 0.58 ? 1 : 0;
        P.lean = lerp(P.lean, -0.06, a); P.fbx += 3 * a; P.ffx -= 2 * a; P.head = la * 0.3 * a;
        if (rel >= 1) { P.hfx = lerp(-4, cfg.hf[0], sm(seg(p, 0.75, 1))); P.hfy = lerp(2, cfg.hf[1], sm(seg(p, 0.75, 1))); }
      } else if (cls === 'arcanist') {
        a = sin(PI * sm(seg(p, 0, 0.9)));
        P.hfx = lerp(P.hfx, 19, a); P.hfy = lerp(P.hfy, 5, a); P.wa = lerp(P.wa, -0.55, a);
        P.lean = 0.16 * a; P.hipX = 3 * a; P.fbx += 4 * a; P.hbx = lerp(P.hbx, -4, a); P.x1 = a;
      } else {
        a = sm(seg(p, 0, 0.3)); b = sm(seg(p, 0.3, 0.52)); r = sm(seg(p, 0.72, 1));
        P.hfx = mix3(P.hfx, 0, 18, a, b, r); P.hfy = mix3(P.hfy, -9, 7, a, b, r);
        P.wa = mix3(P.wa, -2.3, 0.25, a, b, r); P.lean = mix3(0, -0.12, 0.24, a, b, r);
        P.hipX = mix3(0, -2, 5, a, b, r); P.fbx = mix3(P.fbx, P.fbx, P.fbx + 5, a, b, r);
        P.hbx = mix3(P.hbx, 9, 4, a, b, r); P.x2 = 0.3;
        P.x1 = (p > 0.3 && p < 0.6) ? sin(PI * seg(p, 0.3, 0.6)) : 0;
      }
    } else if (anim === 'cast') {
      var sus = !!u.cast, cp = sus ? clamp(u.cast.t / (u.cast.dur || 1), 0, 1) : clamp(aT / 0.35, 0, 1);
      var puls = sin(t * 9 + seed), ki = sus ? 1 : sin(PI * sm(seg(cp, 0, 1)) * 0.5 + (cp > 0.6 ? (cp - 0.6) * 1.2 : 0));
      la = localAim(u);
      P.x3 = sus ? 0.55 + 0.45 * cp : ki;
      if (cls === 'arcanist') {
        if (sus) {
          P.two = 1; P.hfx = 11 + puls * 0.4; P.hfy = -1 - cp * 3; P.wa = -1.28 + puls * 0.015; P.lean = -0.1; P.head = -0.12;
          P.hipY = -0.5 + puls * 0.3; P.fbx += 3; P.ffx -= 2; P.x1 = 0.6 + 0.4 * cp + puls * 0.08;
        } else {
          P.hfx = lerp(P.hfx, 7, ki); P.hfy = lerp(P.hfy, 2, ki); P.wa = lerp(P.wa, -1.75, ki);
          P.hbx = lerp(P.hbx, 19, ki); P.hby = lerp(P.hby, 1 + la * 8, ki); P.lean = 0.12 * ki; P.fbx += 3 * ki; P.x1 = ki;
        }
      } else if (cls === 'lightwarden') {
        P.hbx = lerp(P.hbx, 13, ki); P.hby = lerp(P.hby, sus ? -5 - cp * 2 + puls * 0.3 : -1, ki);
        P.hfx = lerp(P.hfx, sus ? 1 : 15, ki); P.hfy = lerp(P.hfy, sus ? 18 : -6, ki); P.wa = lerp(P.wa, sus ? 1.25 : -1.2, ki);
        P.head = -0.2 * ki; P.lean = -0.07 * ki; P.x2 = lerp(0.55, 1, ki); P.x1 = ki;
      } else if (cls === 'ranger') {
        P.hbx = lerp(P.hbx, 17, ki); P.hby = lerp(P.hby, 1.5 + la * 6, ki); P.wb = lerp(P.wb, la, ki);
        P.x1 = sus ? (0.86 + 0.14 * cp + puls * 0.012) : ki * (cp < 0.75 ? 1 : 0); P.x2 = (sus || cp < 0.75) ? 1 : 0;
        P.lean = -0.06 * ki; P.fbx += 4 * ki; P.ffx -= 3 * ki; P.hipY += 1.5 * ki; P.head = la * 0.3;
      } else if (cls === 'vanguard') {
        P.hfx = lerp(P.hfx, 6, ki); P.hfy = lerp(P.hfy, -7, ki); P.wa = lerp(P.wa, -1.62 + puls * 0.02, ki);
        P.lean = lerp(P.lean, -0.14, ki); P.head = -0.22 * ki; P.fbx += 3 * ki; P.ffx -= 3 * ki; P.hipY += 1.5 * ki;
      } else {
        P.hipY += 3 * ki; P.lean += 0.1 * ki;
        P.hfx = lerp(P.hfx, 15, ki); P.hfy = lerp(P.hfy, 3, ki); P.wa = lerp(P.wa, -1.9, ki);
        P.hbx = lerp(P.hbx, 9, ki); P.hby = lerp(P.hby, 4, ki); P.wb = lerp(P.wb, -1.0, ki);
      }
    } else if (anim === 'hit') {
      var hk = 1 - sm(aT / 0.38);
      P.lean -= 0.32 * hk; P.hipX = -4.5 * hk; P.head = -0.32 * hk; P.hipY += 1.5 * hk;
      P.hfx -= 5 * hk; P.hfy -= 5 * hk; P.hbx -= 2 * hk; P.hby -= 6 * hk; P.ffx -= 3 * hk; P.wa -= 0.3 * hk;
    } else if (anim === 'stun') {
      var wob = sin(t * 4.2 + seed), wob2 = sin(t * 4.2 + seed + 1.3);
      P.lean = 0.24 + wob * 0.07; P.head = 0.42 + wob2 * 0.16; P.hipY += 3.5; P.hipX = wob * 2.2;
      P.ffx -= 2; P.fbx += 2; P.two = 0;
      P.hfx = 5 + wob2 * 1.5; P.hfy = cfg.au + cfg.al - 4; P.hbx = 7 + wob * 1.5; P.hby = cfg.au + cfg.al - 5;
      if (cls === 'vanguard') { P.wa = 0.95; P.hfx = 9; P.hfy = 22; }
      else if (cls === 'arcanist') { P.wa = -1.35 + wob * 0.05; P.hfx = 12; P.hfy = 12; }
      else if (cls === 'shade') { P.wa = 1.4; P.wb = 1.7; P.hfy -= 3; P.hby -= 3; }
      else if (cls === 'lightwarden') { P.wa = 1.2; P.x2 = 0.2; }
      else { P.wb = 1.25; }
    } else if (anim === 'dead') {
      var f = clamp(aT / 0.6, 0, 1), fe = f * f;                     // accelerate into the ground
      var bn = f >= 1 ? max(0, 1 - (aT - 0.6) / 0.22) : 0;
      P.fall = fe - 0.06 * sin(PI * (1 - bn)) * (bn > 0 ? 1 : 0);
      P.two = 0; P.lean = -0.1 * fe; P.head = -0.35 * fe; P.hipY += 2;
      P.hfx = lerp(P.hfx, -6, fe); P.hfy = lerp(P.hfy, 10, fe); P.hbx = lerp(P.hbx, 12, fe); P.hby = lerp(P.hby, -8, fe);
      P.ffx = lerp(P.ffx, -2, fe); P.fbx = lerp(P.fbx, 6, fe); P.fby = -7 * fe; P.x2 = 0;
    } else { // idle
      P.hipX = sin(t * 0.85 + seed) * 1.1; P.hipY += 0.5 + br * 0.55; P.hfy += br * 0.5; P.hby += br * 0.6;
      P.head = sin(t * 0.6 + seed * 2) * 0.05;
      if (cls === 'vanguard') { P.wa += sin(t * 1.3 + seed) * 0.035; P.lean += br * 0.012; }
      else if (cls === 'arcanist') { P.hby += sin(t * 1.7 + seed) * 1.2; P.hbx += cos(t * 1.7 + seed) * 0.8; P.x1 = 0.35 + 0.15 * sin(t * 2.6 + seed); }
      else if (cls === 'shade') {
        var fp = (t + seed * 0.7) % 3.4;
        if (fp < 0.55) { var fk = fp / 0.55; P.wa -= TAU * sm(fk); P.hfy -= sin(PI * fk) * 2.5; }
        P.hipY += sin(t * 1.4 + seed) * 0.6; P.wb += sin(t * 1.1 + seed) * 0.08;
      } else if (cls === 'lightwarden') { P.hby += sin(t * 1.2 + seed) * 0.7; P.wa += sin(t * 1.0 + seed) * 0.03; }
      else { P.wb += sin(t * 0.9 + seed) * 0.05; P.hfx += sin(t * 1.1 + seed) * 0.6; }
    }
  }

  /* ------------------------------------------------------------------ skeleton */
  var S = {};
  function skel(P, cfg, cls) {
    var H = (cfg.lu + cfg.ll) * 0.975, hx = P.hipX, hy = min(-9, -H - 3 + P.hipY), sl = sin(P.lean), cl = cos(P.lean), T = cfg.T;
    S.hx = hx; S.hy = hy; S.nx = hx + sl * T; S.ny = hy - cl * T;
    var lx = -cfg.sw, ly = -(T - 3.5);
    S.snx = hx + lx * cl - ly * sl; S.sny = hy + lx * sl + ly * cl;
    lx = cfg.sw * 0.8; ly = -(T - 4);
    S.sbx = hx + lx * cl - ly * sl; S.sby = hy + lx * sl + ly * cl;
    S.ha = P.lean * 0.55 + P.head;
    var hd = cfg.nk + cfg.hr * 0.85;
    S.hdx = S.nx + sin(S.ha) * hd; S.hdy = S.ny - cos(S.ha) * hd;
    // legs (knee bends forward)
    ik(hx - 2.6, hy, P.ffx, P.ffy - 3, cfg.lu, cfg.ll, -1); S.knx = IKx; S.kny = IKy; S.fnx = IEx; S.fny = IEy + 3;
    ik(hx + 2.6, hy, P.fbx, P.fby - 3, cfg.lu, cfg.ll, -1); S.kbx = IKx; S.kby = IKy; S.fbx = IEx; S.fby = IEy + 3;
    var tx, ty, gx, gy;
    if (cls === 'ranger') {
      // bow arm (far) first, then string hand follows the nock point when drawing
      ik(S.sbx, S.sby, S.sbx + P.hbx, S.sby + P.hby, cfg.au, cfg.al, 1); S.ebx = IKx; S.eby = IKy; S.hbx = IEx; S.hby = IEy;
      tx = S.snx + P.hfx; ty = S.sny + P.hfy;
      var dk = sm(min(1, max(0, P.x1) * 4 + P.x2 * 0.0));
      if (P.x2 > 0.5 || P.x1 > 0.02) {
        var nd = -5.5 - 18 * max(0, P.x1);
        gx = S.hbx + cos(P.wb) * nd; gy = S.hby + sin(P.wb) * nd;
        dk = max(dk, P.x2 > 0.5 ? 1 : 0);
        tx = lerp(tx, gx, dk); ty = lerp(ty, gy, dk);
      }
      ik(S.snx, S.sny, tx, ty, cfg.au, cfg.al, 1); S.enx = IKx; S.eny = IKy; S.hnx = IEx; S.hny = IEy;
    } else {
      ik(S.snx, S.sny, S.snx + P.hfx, S.sny + P.hfy, cfg.au, cfg.al, 1); S.enx = IKx; S.eny = IKy; S.hnx = IEx; S.hny = IEy;
      tx = S.sbx + P.hbx; ty = S.sby + P.hby;
      if (P.two > 0.01) {
        gx = S.hnx + cos(P.wa) * cfg.grip2; gy = S.hny + sin(P.wa) * cfg.grip2;
        tx = lerp(tx, gx, P.two); ty = lerp(ty, gy, P.two);
      }
      ik(S.sbx, S.sby, tx, ty, cfg.au, cfg.al, 1); S.ebx = IKx; S.eby = IKy; S.hbx = IEx; S.hby = IEy;
    }
  }

  /* ------------------------------------------------------------------ weapons (drawn in their own frame: origin = grip, +x = tip) */
  function wSword(x, y, a, PL) {
    c.save(); c.translate(x, y); c.rotate(a);
    // blade
    c.beginPath(); c.moveTo(7, -4.6); c.lineTo(12, -5.2); c.lineTo(60, -4.2); c.lineTo(73, 0); c.lineTo(60, 4.2); c.lineTo(12, 5.2); c.lineTo(7, 4.6); c.closePath(); fs(PL.blade);
    var up = (sin(a) * 1 + cos(a) * LX) < 0 ? 1 : -1; // which blade half faces the light (cheap two-tone bevel)
    c.beginPath(); c.moveTo(8, 0); c.lineTo(12, 4.4 * up); c.lineTo(60, 3.5 * up); c.lineTo(71, 0); c.closePath(); fo(PL.bladeD);
    c.beginPath(); c.moveTo(9, 0); c.lineTo(58, 0); c.strokeStyle = PL.dark; c.lineWidth = 1.5; c.stroke();     // fuller
    ln(13, -3.4 * up, 58, -2.6 * up, 0.9, PL.bladeL);
    if (HI) { // runes down the fuller
      c.strokeStyle = PL.gold; c.lineWidth = 0.7; c.beginPath();
      for (var i = 0; i < 4; i++) { var rx = 20 + i * 9; c.moveTo(rx, -1.6); c.lineTo(rx + 2, 0); c.lineTo(rx, 1.6); c.moveTo(rx + 3, -1.2); c.lineTo(rx + 3, 1.2); }
      c.stroke();
    }
    // ricasso collar, guard, grip, pommel
    plate(5, 0, 12, 0, 3.6, 3, PL.goldD);
    c.beginPath(); c.moveTo(3.5, -11); c.quadraticCurveTo(9, -9, 6.5, -3); c.lineTo(6.5, 3); c.quadraticCurveTo(9, 9, 3.5, 11); c.lineTo(1.5, 10); c.quadraticCurveTo(4, 5, 2.5, 0); c.quadraticCurveTo(4, -5, 1.5, -10); c.closePath(); fs(PL.gold);
    dot(4.6, 0, 1.6, PL.team);
    c.lineCap = 'butt'; ln(-13, 0, 2.5, 0, 3.6 + OL * 2, OC); ln(-13, 0, 2.5, 0, 3.6, PL.leather);
    if (HI) { c.strokeStyle = PL.leatherD; c.lineWidth = 0.7; c.beginPath(); for (var j = -11; j < 2; j += 2.6) { c.moveTo(j, -1.8); c.lineTo(j + 1.4, 1.8); } c.stroke(); }
    c.lineCap = 'round';
    c.beginPath(); c.moveTo(-13, -2.6); c.lineTo(-16.5, 0); c.lineTo(-13, 2.6); c.lineTo(-11.5, 0); c.closePath(); fs(PL.gold);
    c.restore();
  }
  function wStaff(x, y, a, PL, gk, gcol, t, seed) {
    c.save(); c.translate(x, y); c.rotate(a);
    c.lineCap = 'butt'; ln(-45, 0, 37, 0, 2.6 + OL * 2, OC); ln(-45, 0, 37, 0, 2.6, PL.wood); ln(-43, -0.6 * (LX * sin(a) > 0 ? -1 : 1), 36, -0.6 * (LX * sin(a) > 0 ? -1 : 1), 0.8, PL.woodL); c.lineCap = 'round';
    plate(-46, 0, -42, 0, 1.2, 2.2, PL.gold);
    band(-4, 0, 6, 0, 0, 1, 3.4, PL.trim, null);
    band(20, 0, 24, 0, 0, 1, 3.4, PL.gold, null);
    if (HI) { ln(-1, -1.7, -1, 1.7, 0.6, PL.robeD); ln(2, -1.7, 2, 1.7, 0.6, PL.robeD); }
    // crescent cradle
    c.beginPath(); c.moveTo(34, -2); c.quadraticCurveTo(38, -9, 48, -8); c.quadraticCurveTo(41, -5.5, 39.5, 0);
    c.quadraticCurveTo(41, 5.5, 48, 8); c.quadraticCurveTo(38, 9, 34, 2); c.closePath(); fs(PL.gold);
    ln(36, -3, 40, -6.8, 0.8, PL.goldL);
    // floating crystal
    var bob = PL.dead ? -2 : sin(t * 2.4 + seed) * 1.4, cx = 50.5 + bob, rot = PL.dead ? 0.5 : sin(t * 1.2 + seed) * 0.12;
    if (!PL.dead) glow(cx, 0, 11 + gk * 9, gcol, 0.45 + gk * 0.5);
    c.translate(cx, 0); c.rotate(rot);
    c.beginPath(); c.moveTo(-7, 0); c.lineTo(-1.5, -4.2); c.lineTo(8.5, 0); c.lineTo(-1.5, 4.2); c.closePath(); fs(PL.crystal);
    c.beginPath(); c.moveTo(-7, 0); c.lineTo(-1.5, -4.2); c.lineTo(8.5, 0); c.lineTo(-1.5, 0.6); c.closePath(); fo(PL.crystalL);
    ln(-1.5, -4.2, -1.5, 4.2, 0.6, PL.crystalD);
    if (gk > 0.5 && !PL.dead) glow(0, 0, 5 + gk * 4, '#ffffff', (gk - 0.5) * 1.2);
    c.restore();
  }
  function wDagger(x, y, a, PL, far) {
    c.save(); c.translate(x, y); c.rotate(a);
    c.beginPath(); c.moveTo(2.5, -2.2); c.quadraticCurveTo(13, -5.6, 21.5, -0.6); c.quadraticCurveTo(12.5, 1.2, 2.5, 2.2); c.closePath(); fs(far ? PL.bladeD : PL.blade);
    c.beginPath(); c.moveTo(4, -1.6); c.quadraticCurveTo(13, -4.2, 19.5, -0.9); c.strokeStyle = far ? PL.blade : PL.bladeL; c.lineWidth = 0.8; c.stroke();
    if (HI) { c.beginPath(); c.moveTo(5, 0.6); c.quadraticCurveTo(11, -0.6, 16, -0.6); c.strokeStyle = PL.eye; c.globalAlpha *= 0.55; c.lineWidth = 0.7; c.stroke(); c.globalAlpha = BA; }
    c.lineCap = 'butt'; ln(-5, 0, 2.5, 0, 2.6 + OL * 2, OC); ln(-5, 0, 2.5, 0, 2.6, PL.strap); c.lineCap = 'round';
    plate(1.6, 0, 3, 0, 3.6, 3.6, PL.buckle);
    dot(-5.4, 0, 1.7, PL.buckle);
    c.restore();
  }
  function wMace(x, y, a, PL, pa, lit) {
    var ax = x + cos(a) * 19, ay = y + sin(a) * 19, ex = ax + sin(pa) * 9.5, ey = ay + cos(pa) * 9.5;
    c.save(); c.translate(x, y); c.rotate(a);
    c.lineCap = 'butt'; ln(-11, 0, 23, 0, 2.8 + OL * 2, OC); ln(-11, 0, 23, 0, 2.8, PL.wood); c.lineCap = 'round';
    band(-4, 0, 3, 0, 0, 1, 3.6, PL.cloth, null);
    plate(-13, 0, -10, 0, 2.6, 2, PL.gold);
    band(17, 0, 21, 0, 0, 1, 4, PL.gold, null);
    // flanged head
    c.beginPath(); c.moveTo(22, -3); c.lineTo(25, -8.5); c.lineTo(29, -4.6); c.lineTo(33.5, -6.5); c.lineTo(32, -1.8); c.lineTo(37.5, 0);
    c.lineTo(32, 1.8); c.lineTo(33.5, 6.5); c.lineTo(29, 4.6); c.lineTo(25, 8.5); c.lineTo(22, 3); c.closePath(); fs(PL.gold);
    c.beginPath(); c.arc(28, 0, 4.3, 0, TAU); fs(PL.goldL);
    dot(28, 0, 2.3, lit ? PL.pageL : PL.goldD);
    ln(23.5, -2.5, 25.5, -6.6, 0.8, PL.goldL);
    if (lit) glow(28, 0, 6 + lit * 4, PL.halo, 0.2 + lit * 0.3);
    c.restore();
    // chain + swinging censer
    c.beginPath(); c.moveTo(ax, ay); c.lineTo(ex, ey); c.strokeStyle = OC; c.lineWidth = 1.4; c.stroke();
    c.setLineDash([1.1, 1.1]); c.strokeStyle = PL.goldL; c.lineWidth = 0.8; c.stroke(); c.setLineDash(NODASH);
    c.beginPath(); c.moveTo(ex - 2.6, ey); c.lineTo(ex, ey - 2.2); c.lineTo(ex + 2.6, ey); c.quadraticCurveTo(ex + 2.4, ey + 3.6, ex, ey + 4.2); c.quadraticCurveTo(ex - 2.4, ey + 3.6, ex - 2.6, ey); c.closePath(); fs(PL.gold);
    dot(ex, ey + 1.4, 1, lit ? PL.pageL : PL.goldD);
    if (lit) glow(ex, ey + 1, 5, PL.halo, 0.5);
  }
  var NODASH = [];
  function wTome(x, y, a, open, PL, t, flut) {
    c.save(); c.translate(x, y); c.rotate(a);
    var v = 0.12 + open * 0.5, w = 8.5, lx2 = -cos(v) * w, ly2 = -sin(v) * w, rx2 = cos(v) * w, ry2 = -sin(v) * w;
    // cover
    c.beginPath(); c.moveTo(lx2 - 0.8, ly2 + 1.8); c.lineTo(0, 2.6); c.lineTo(rx2 + 0.8, ry2 + 1.8); c.lineTo(rx2 + 0.8, ry2 - 0.4); c.lineTo(0, 0.6); c.lineTo(lx2 - 0.8, ly2 - 0.4); c.closePath(); fs(PL.book);
    // page blocks
    c.beginPath(); c.moveTo(0, 0.4); c.quadraticCurveTo(lx2 * 0.5, ly2 * 0.5 - 2.6, lx2, ly2 - 1); c.lineTo(lx2, ly2 + 0.6); c.closePath(); fs(PL.page);
    c.beginPath(); c.moveTo(0, 0.4); c.quadraticCurveTo(rx2 * 0.5, ry2 * 0.5 - 2.6, rx2, ry2 - 1); c.lineTo(rx2, ry2 + 0.6); c.closePath(); fs(PL.pageL);
    if (flut > 0.05) { // fluttering leaves
      for (var i = 0; i < 3; i++) {
        var fp = ((t * 2.6 + i * 0.37) % 1), fa2 = lerp(v, PI - v, fp), px = cos(fa2) * w * 0.95, py = -sin(fa2) * w * 0.95 - 0.5;
        c.beginPath(); c.moveTo(0, 0.2); c.quadraticCurveTo(px * 0.4 + 1.2, py * 0.6 - 1.5, px, py);
        c.strokeStyle = OC; c.lineWidth = 1.5; c.stroke(); c.strokeStyle = PL.pageL; c.lineWidth = 0.9; c.stroke();
      }
    }
    dot(rx2 * 0.9, ry2 + 1.2, 0.9, PL.gold); dot(lx2 * 0.9, ly2 + 1.2, 0.9, PL.gold);
    c.restore();
  }
  function wBow(x, y, a, dr, PL, back) {
    c.save(); c.translate(x, y); c.rotate(a);
    var d = max(0, dr), tx = -6 - d * 5.5, ty = 35 - d * 3.2, col = back ? PL.woodD : PL.wood;
    for (var pass = 0; pass < 2; pass++) {
      c.beginPath();
      c.moveTo(tx + 3.5, -ty - 2.2); c.quadraticCurveTo(tx - 1.5, -ty + 1, tx + 0.5, -ty + 6);
      c.bezierCurveTo(tx + 3, -18, 2.6, -13, 1.2, -4.5); c.lineTo(1.2, 4.5);
      c.bezierCurveTo(2.6, 13, tx + 3, 18, tx + 0.5, ty - 6); c.quadraticCurveTo(tx - 1.5, ty - 1, tx + 3.5, ty + 2.2);
      if (pass === 0) { c.strokeStyle = OC; c.lineWidth = 3 + OL * 2; } else { c.strokeStyle = col; c.lineWidth = 3; }
      c.stroke();
    }
    c.beginPath(); c.moveTo(tx + 1.2, -ty + 7); c.bezierCurveTo(tx + 3.6, -18, 3.2, -13, 1.8, -5); c.strokeStyle = PL.woodL; c.lineWidth = 0.8; c.stroke();
    band(1.2, -5, 1.2, 5, 0, 1, 4.2, PL.leather, null);
    band(lerp(1.2, tx, 0.45), -17, lerp(1.2, tx, 0.5), -19.5, 0, 1, 3.6, PL.team, null);
    band(lerp(1.2, tx, 0.45), 17, lerp(1.2, tx, 0.5), 19.5, 0, 1, 3.6, PL.team, null);
    c.restore();
  }
  function wString(x, y, a, dr, arrow, PL, gcol, gk) {
    c.save(); c.translate(x, y); c.rotate(a);
    var d = max(0, dr), tx = -6 - d * 5.5, ty = 35 - d * 3.2, nx = -5.5 - 18 * dr;
    c.beginPath(); c.moveTo(tx + 3.2, -ty - 1.5); c.lineTo(nx, 0); c.lineTo(tx + 3.2, ty + 1.5); c.strokeStyle = PL.string; c.lineWidth = 0.75; c.stroke();
    if (arrow) drawArrow(nx, 0, 36, PL, gcol, gk);
    c.restore();
  }
  function drawArrow(nx, y, len, PL, gcol, gk) {
    ln(nx, y, nx + len, y, 1.3 + OL, OC); ln(nx, y, nx + len, y, 1.1, PL.featherL);
    c.beginPath(); c.moveTo(nx + len + 5.5, y); c.lineTo(nx + len - 1, y - 2.5); c.lineTo(nx + len + 0.6, y); c.lineTo(nx + len - 1, y + 2.5); c.closePath(); fs(PL.steel);
    c.beginPath(); c.moveTo(nx + 1, y); c.lineTo(nx - 1.5, y - 2.8); c.lineTo(nx + 5, y - 2.8); c.lineTo(nx + 8, y); c.lineTo(nx + 5, y + 2.8); c.lineTo(nx - 1.5, y + 2.8); c.closePath(); fs(PL.team);
    ln(nx + 1, y, nx + 7.5, y, 0.6, PL.teamD);
    if (gk > 0.02) glow(nx + len + 3, y, 6 + gk * 9, gcol, 0.4 + gk * 0.6);
  }
  function smear(x, y, a, r0, r1, sweep, k) {
    if (k <= 0.03) return;
    var ga = c.globalAlpha;
    c.globalAlpha = ga * 0.3 * k; c.globalCompositeOperation = 'lighter';
    var rm = lerp(r0, r1, 0.45);
    c.fillStyle = '#fff3dc';
    c.beginPath(); c.arc(x, y, r1, a - sweep, a); c.arc(x, y, rm, a, a - sweep * 0.5, true); c.closePath(); c.fill();
    c.beginPath(); c.arc(x, y, r1, a - sweep * 0.5, a); c.arc(x, y, r0, a, a - sweep * 0.2, true); c.closePath(); c.fill();
    c.globalAlpha = ga; c.globalCompositeOperation = 'source-over';
  }

  /* ------------------------------------------------------------------ shared body bits */
  function robeSkirt(PL, st, P, inner, outer, trim, fold, split, rune) {
    var hx = S.hx, hy = S.hy, hem = -2.2, sway = -st.ca * 9;
    var l = min(S.fnx, S.fbx) - 7 + sway, r = max(S.fnx, S.fbx) + 8 + sway * 0.6;
    if (r - l < 23) { var m = (l + r) * 0.5; l = m - 11.5; r = m + 11.5; }
    var wv = st.wp, lift = max(-S.fny, -S.fby) * 0.25, i, x0, x1, n = 4;
    // inner layer
    c.beginPath(); c.moveTo(hx - 6.5, hy - 3);
    c.quadraticCurveTo(lerp(hx - 7, l, 0.55), hy * 0.5, l, hem - lift * 0.5);
    for (i = 0; i < n; i++) { x0 = lerp(l, r, i / n); x1 = lerp(l, r, (i + 1) / n); c.quadraticCurveTo((x0 + x1) * 0.5, hem + 2.2 + sin(wv + i * 1.7) * 1.2 - lift * 0.3, x1, hem - (i === n - 1 ? lift : 0) + sin(wv * 0.7 + i) * 0.5); }
    c.quadraticCurveTo(lerp(hx + 7, r, 0.6), hy * 0.5, hx + 6.5, hy - 3); c.closePath(); fs(inner);
    // outer robe: covers the back part, open at the front
    var sx = lerp(l, r, split), sxt = hx + 3.5;
    c.beginPath(); c.moveTo(hx - 6.5, hy - 3);
    c.quadraticCurveTo(lerp(hx - 7, l, 0.55), hy * 0.5, l, hem - lift * 0.5);
    for (i = 0; i < 3; i++) { x0 = lerp(l, sx, i / 3); x1 = lerp(l, sx, (i + 1) / 3); c.quadraticCurveTo((x0 + x1) * 0.5, hem + 2 + sin(wv + i * 1.7) * 1.2 - lift * 0.3, x1, hem - 0.6 + sin(wv * 0.7 + i) * 0.5); }
    c.quadraticCurveTo(lerp(sxt, sx, 0.75) + 1.5, hy * 0.45, sxt, hy - 3); c.closePath(); fs(outer);
    // folds
    c.beginPath(); c.moveTo(hx - 3, hy + 3); c.quadraticCurveTo(lerp(hx - 3, l, 0.4) + 1, hy * 0.5, lerp(l, sx, 0.3), hem - 3);
    c.moveTo(hx + 0.5, hy + 4); c.quadraticCurveTo(lerp(hx, sx, 0.4), hy * 0.5, lerp(l, sx, 0.66), hem - 3.5);
    c.strokeStyle = fold; c.lineWidth = 1; c.stroke();
    // trim: front opening edge + hem band
    c.beginPath(); c.moveTo(sxt - 0.6, hy - 2); c.quadraticCurveTo(lerp(sxt, sx, 0.75) + 0.6, hy * 0.45, sx - 0.9, hem - 1.2);
    c.strokeStyle = trim; c.lineWidth = 1.5; c.stroke();
    c.beginPath(); c.moveTo(l + 1.2, hem - 4.4 - lift * 0.5);
    c.quadraticCurveTo(lerp(l, sx, 0.5), hem - 1.6, sx - 1.4, hem - 4.2);
    c.strokeStyle = trim; c.lineWidth = 1.2; c.stroke();
    if (HI && rune) { // rune ticks above the hem band
      c.strokeStyle = rune; c.lineWidth = 0.6; c.beginPath();
      for (i = 1; i < 6; i++) { var rx = lerp(l, sx, i / 6.5), ry = hem - 6.6 - lift * 0.3 + sin(i / 6.5 * PI) * 1.9;
        c.moveTo(rx - 1, ry); c.lineTo(rx, ry - 2); c.lineTo(rx + 1, ry); if (i & 1) { c.moveTo(rx, ry - 2); c.lineTo(rx, ry + 1.2); } else { c.moveTo(rx - 1, ry - 1.2); c.lineTo(rx + 1, ry - 1.2); } }
      c.stroke();
    }
  }
  function hand(x, y, r, col) { circ(x, y, r, col); }
  // local head frame: origin at head centre
  function headFrame(cfg) { c.save(); c.translate(S.hdx, S.hdy); c.rotate(S.ha); }
  function torsoFrame(P) { c.save(); c.translate(S.hx, S.hy); c.rotate(P.lean); }
  function face(x, y, rx, ry, PL, eyeCol, serene) {
    // jaw / cheek
    c.beginPath(); c.moveTo(x - rx * 0.6, y - ry); c.quadraticCurveTo(x + rx * 0.9, y - ry * 1.05, x + rx, y - ry * 0.2);
    c.lineTo(x + rx * 1.22, y + ry * 0.18); c.lineTo(x + rx * 0.95, y + ry * 0.3);                       // nose
    c.quadraticCurveTo(x + rx * 0.95, y + ry * 0.85, x + rx * 0.35, y + ry);                                // chin
    c.quadraticCurveTo(x - rx * 0.7, y + ry * 0.9, x - rx, y); c.closePath(); fs(PL.skin);
    // cheek shade on the far-from-light side
    c.beginPath(); c.ellipse(x - LX * rx * 0.45 + rx * 0.05, y + ry * 0.25, rx * 0.42, ry * 0.62, 0, 0, TAU); fo(PL.skinD);
    if (serene) { c.beginPath(); c.arc(x + rx * 0.45, y - ry * 0.12, rx * 0.26, 0.15, PI - 0.15); c.strokeStyle = OC; c.lineWidth = 0.8; c.stroke(); }
    else if (eyeCol) { if (HI) { c.beginPath(); c.ellipse(x + rx * 0.5, y - ry * 0.1, rx * 0.25, ry * 0.17, 0, 0, TAU); fo('#f4efe6'); }
      c.beginPath(); c.ellipse(x + rx * 0.54, y - ry * 0.1, rx * 0.13, ry * 0.16, 0, 0, TAU); fo(eyeCol); }
    if (HI) {
      ln(x + rx * 0.2, y - ry * 0.42, x + rx * 0.8, y - ry * 0.36, 0.7, OC);                               // brow
      ln(x + rx * 0.5, y + ry * 0.58, x + rx * 0.88, y + ry * 0.56, 0.6, OC);                              // mouth
    }
  }

  /* ================================================================== VANGUARD */
  function drawVanguard(P, cfg, PL, st, t) {
    var hx = S.hx, hy = S.hy, dead = PL.dead, ca = st.ca;
    // cape (tattered, crimson)
    cloth(S.nx - 6, S.ny + 4, 22, 33, 53, 0.2 + ca, 0.05 - ca * 0.16, st.wav, st.wp, PL.clothD, 4.5, PL.goldD, PL.clothS);
    // far horn drawn with head later; far arm
    limb(S.sbx, S.sby, S.ebx, S.eby, S.hbx, S.hby, cfg.aw, PL.dark, null);
    band(S.ebx, S.eby, S.hbx, S.hby, 0.25, 0.95, cfg.aw + 1.6, PL.plateD, null);
    ell(S.sbx + 1.5, S.sby - 1.5, 8.5, 7, 0.2, PL.plateD);
    // far leg
    limb(hx + 2.6, hy, S.kbx, S.kby, S.fbx, S.fby - 3.5, cfg.lw, PL.dark, null);
    band(S.kbx, S.kby, S.fbx, S.fby - 3.5, 0.12, 0.98, cfg.lw + 1.6, PL.plateD, null);
    boot(S.fbx, S.fby, 10.5, 6.2, PL.plateD, null);
    circ(S.kbx + 1, S.kby, 4.6, PL.plateD);
    // near leg
    limb(hx - 2.6, hy, S.knx, S.kny, S.fnx, S.fny - 3.5, cfg.lw, PL.dark, null);
    band(hx - 2.6, hy, S.knx, S.kny, 0.2, 0.86, cfg.lw + 1.4, PL.plate, PL.plateL);
    band(S.knx, S.kny, S.fnx, S.fny - 3.5, 0.14, 0.98, cfg.lw + 2, PL.plate, PL.plateL);
    boot(S.fnx, S.fny, 11, 6.6, PL.plate, PL.plateL);
    c.beginPath(); c.moveTo(S.knx - 4.2, S.kny - 3); c.lineTo(S.knx + 3.5, S.kny - 5); c.lineTo(S.knx + 7, S.kny); c.lineTo(S.knx + 3.5, S.kny + 5); c.lineTo(S.knx - 4.2, S.kny + 3.4); c.closePath(); fs(PL.plateL);
    dot(S.knx + 2.2, S.kny, 1.5, PL.gold);
    if (HI) { ln(S.fnx - 1, S.fny - 6.5, S.fnx + 5, S.fny - 6.5, 0.8, PL.gold); }
    // tabard
    cloth(hx + 4.5, hy - 4, 13, 15, 29, ca * 0.7 - 0.06, ca * 0.1 + 0.01, st.wav * 0.8, st.wp + 1.3, PL.cloth, 3.6, PL.gold, PL.clothD);
    if (HI) { var ex = lerp(CX[1], CX[2], 0.6), ey = lerp(CY[1], CY[2], 0.6);
      c.beginPath(); c.moveTo(ex, ey - 4.2); c.lineTo(ex + 3.2, ey); c.lineTo(ex, ey + 4.2); c.lineTo(ex - 3.2, ey); c.closePath(); c.strokeStyle = PL.gold; c.lineWidth = 0.9; c.stroke(); dot(ex, ey, 1, PL.gold); }
    // torso
    torsoFrame(P);
    plate(0, 3, 0, -12, 9.5, 10.5, PL.dark);
    c.beginPath(); c.moveTo(-11.5, -5); c.lineTo(11, -5); c.lineTo(13.5, 3); c.lineTo(8, 9.5); c.lineTo(3, 5); c.lineTo(-7, 9.5); c.lineTo(-13, 3); c.closePath(); fs(PL.plateD); // faulds
    c.beginPath(); c.moveTo(-11.5, -5); c.lineTo(11, -5); c.lineTo(12.5, 0.5); c.lineTo(-12.3, 0.5); c.closePath(); fs(PL.plate);
    // breastplate
    c.beginPath(); c.moveTo(-11, -8); c.lineTo(-15, -25); c.quadraticCurveTo(-10, -31, -4, -31.5); c.lineTo(6, -31.5);
    c.quadraticCurveTo(14, -29, 15.5, -22); c.quadraticCurveTo(15.5, -13, 10.5, -8); c.closePath(); fs(PL.plate);
    c.beginPath(); c.moveTo(LX * 4, -30); c.quadraticCurveTo(LX * 13, -28, LX * 14, -21); c.quadraticCurveTo(LX * 13, -14, LX * 8, -10.5); c.quadraticCurveTo(LX * 9.5, -20, LX * 4, -30); c.closePath(); fo(PL.plateL);
    c.beginPath(); c.moveTo(-LX * 6, -30); c.quadraticCurveTo(-LX * 14, -27, -LX * 13.5, -18); c.lineTo(-LX * 10, -8.6); c.lineTo(-LX * 6.5, -8.6); c.quadraticCurveTo(-LX * 10, -18, -LX * 6, -30); c.closePath(); fo(PL.plateD);
    c.beginPath(); c.moveTo(3, -30); c.quadraticCurveTo(5.5, -19, 2.5, -8.5); c.strokeStyle = PL.gold; c.lineWidth = 1.2; c.stroke();        // centre ridge
    c.beginPath(); c.moveTo(-11, -8.6); c.lineTo(10.5, -8.6); c.strokeStyle = PL.gold; c.lineWidth = 1.3; c.stroke();
    // chest crest (crown) + team gem
    c.beginPath(); c.moveTo(4, -17); c.lineTo(8.5, -21); c.lineTo(13, -17); c.lineTo(8.5, -13); c.closePath(); fs(PL.gold);
    dot(8.5, -17, 2, PL.team); dot(8.5 + LX * 0.6, -17.7, 0.7, PL.teamL);
    // belt
    c.beginPath(); c.rect(-11.6, -8, 22.6, 4); fs(PL.leather);
    c.beginPath(); c.rect(1.5, -8.8, 5.6, 5.6); fs(PL.gold); dot(4.3, -6, 1.3, PL.dark);
    if (HI) { dot(-7, -6, 0.8, PL.gold); dot(-3, -6, 0.8, PL.gold); dot(-11, -22, 0.9, PL.plateL); dot(-9.5, -13, 0.9, PL.plateL);
      ln(-12, -2.5, 12, -2.5, 0.7, PL.plateD); }
    // gorget
    c.beginPath(); c.moveTo(-7, -29.5); c.lineTo(7.5, -29.5); c.lineTo(6, -34.5); c.lineTo(-5.5, -34.5); c.closePath(); fs(PL.plateD);
    c.restore();
    // head: horned great-helm
    headFrame(cfg);
    c.beginPath(); c.moveTo(3, -6.5); c.quadraticCurveTo(-6, -11, -3.5, -23.5); c.quadraticCurveTo(-1, -13, 7.5, -8.5); c.closePath(); fs(PL.horn2); // far horn
    c.beginPath(); c.moveTo(-8.5, 8.5); c.lineTo(-10, -2); c.quadraticCurveTo(-9.5, -11, 0, -12); c.quadraticCurveTo(7.5, -11.5, 9.5, -5);
    c.lineTo(11.5, 1.5); c.lineTo(8, 10.5); c.lineTo(1, 9.5); c.closePath(); fs(PL.plate);
    c.beginPath(); c.moveTo(-8, 7.5); c.lineTo(-9.3, -2); c.quadraticCurveTo(-9, -10, -1, -11.3); c.quadraticCurveTo(-5, -4, -4, 8); c.closePath(); fo(LX < 0 ? PL.plateL : PL.plateD);
    c.beginPath(); c.moveTo(1, -3.2); c.lineTo(10.6, -2.2); c.lineTo(11.2, 0.6); c.lineTo(1.5, 0.2); c.closePath(); fs(PL.ol);              // visor slit
    if (!dead) { dot(6.2, -1.3, 1.25, PL.eye); dot(9.3, -1, 1, PL.eye); glow(7.4, -1.2, 6.5, PL.eye, 0.75); }
    c.beginPath(); c.moveTo(-9.6, -4.2); c.quadraticCurveTo(0, -6.4, 10, -3.4); c.strokeStyle = PL.gold; c.lineWidth = 1.5; c.stroke();     // brow band
    c.beginPath(); c.moveTo(-6, -10.8); c.quadraticCurveTo(1, -14.5, 8.6, -7); c.strokeStyle = PL.gold; c.lineWidth = 1.7; c.stroke();     // crest ridge
    c.beginPath(); c.moveTo(5.2, 0.6); c.lineTo(11.4, 1.6); c.lineTo(8, 10.5); c.lineTo(4.4, 9.9); c.closePath(); fs(PL.plateD);            // face guard
    c.strokeStyle = PL.ol; c.lineWidth = 0.75; c.beginPath(); c.moveTo(6.4, 3); c.lineTo(6, 8); c.moveTo(8, 3.2); c.lineTo(7.4, 8.3); c.moveTo(9.6, 3.4); c.lineTo(8.8, 7.4); c.stroke();
    if (HI) { dot(-6.5, 5.5, 0.8, PL.gold); dot(-6.8, 1, 0.8, PL.gold); dot(-2.2, 7.6, 0.8, PL.gold); }
    c.beginPath(); c.moveTo(-5.5, -5.5); c.quadraticCurveTo(-17, -9, -13.5, -24.5); c.quadraticCurveTo(-10.5, -12.5, 0.5, -8.5); c.closePath(); fs(PL.horn); // near horn
    c.beginPath(); c.moveTo(-9.5, -9); c.quadraticCurveTo(-13.5, -13, -13.2, -22); c.strokeStyle = LX < 0 ? PL.hornL : PL.hornD; c.lineWidth = 1; c.stroke();
    if (HI) { c.strokeStyle = PL.hornD; c.lineWidth = 0.7; c.beginPath(); c.moveTo(-6.5, -6.5); c.lineTo(-3.5, -10); c.moveTo(-9.5, -8.6); c.lineTo(-6.5, -12); c.moveTo(-12, -11.5); c.lineTo(-9.3, -14); c.stroke(); }
    c.beginPath(); c.arc(-2.6, -6.8, 3.6, 0, TAU); fs(PL.gold);                                                                              // horn socket
    c.restore();
    // greatsword + near arm
    if (WEAP) {
      smear(S.hnx, S.hny, P.wa, 30, 76, 1.25, P.x2);
      wSword(S.hnx, S.hny, P.wa, PL);
    }
    limb(S.snx, S.sny, S.enx, S.eny, S.hnx, S.hny, cfg.aw, PL.dark, null);
    band(S.snx, S.sny, S.enx, S.eny, 0.45, 0.9, cfg.aw + 1, PL.plate, PL.plateL);
    band(S.enx, S.eny, S.hnx, S.hny, 0.18, 0.86, cfg.aw + 2.4, PL.plate, PL.plateL);
    circ(S.enx, S.eny, 4.4, PL.plateL);
    circ(S.hnx, S.hny, 4.7, PL.plateD);
    if (HI) { ln(S.hnx - 2, S.hny - 2.2, S.hnx + 2.4, S.hny - 1.4, 0.8, PL.plateL); }
    // team ribbon knotted under the pauldron
    cloth(S.snx - 3, S.sny + 6, 4.5, 6, 15, 0.25 + ca * 1.1, 0.06, st.wav * 1.4, st.wp + 2.2, PL.team, 2, null, PL.teamD);
    // layered pauldron
    var px = S.snx - 1, py = S.sny - 2, ux = (S.enx - S.snx) / cfg.au, uy = (S.eny - S.sny) / cfg.au;
    ell(px + ux * 8, py + uy * 8 + 1, 7, 5.4, 0.15, PL.plateD);
    ell(px + ux * 4.5, py + uy * 4.5, 9, 6.6, 0.1, PL.plate);
    c.beginPath(); c.moveTo(px - 12.5, py + 3); c.quadraticCurveTo(px - 13, py - 9, px - 1, py - 10.5); c.quadraticCurveTo(px + 11, py - 9.5, px + 11.5, py + 1.5);
    c.quadraticCurveTo(px + 1, py + 6.5, px - 12.5, py + 3); c.closePath(); fs(PL.plate);
    c.beginPath(); c.moveTo(px + LX * 10.5, py); c.quadraticCurveTo(px + LX * 10.5, py - 8.5, px + LX * 1, py - 9.5); c.quadraticCurveTo(px + LX * 6, py - 5, px + LX * 5, py + 2.6); c.closePath(); fo(PL.plateL);
    c.beginPath(); c.moveTo(px - 12, py + 2.4); c.quadraticCurveTo(px + 1, py + 6, px + 11, py + 1); c.strokeStyle = PL.gold; c.lineWidth = 1.6; c.stroke();
    c.beginPath(); c.moveTo(px - 4, py - 9.5); c.lineTo(px - 2.5, py - 15.5); c.lineTo(px + 1.5, py - 10); c.closePath(); fs(PL.gold);       // ridge spike
    if (HI) { dot(px - 7, py - 1, 0.9, PL.gold); dot(px + 5.5, py - 2, 0.9, PL.gold); }
  }

  /* ================================================================== ARCANIST */
  function drawArcanist(P, cfg, PL, st, t, gcol) {
    var hx = S.hx, hy = S.hy, dead = PL.dead, ca = st.ca, gk = dead ? 0 : P.x1, i;
    var hk = dead ? 0 : (0.55 + 0.25 * sin(t * 3.1 + st.seed) + P.x3 * 0.6);
    // mantle tail (violet) behind
    cloth(S.nx - 4.5, S.ny + 4, 12, 19, 37, 0.2 + ca, 0.05 - ca * 0.16, st.wav, st.wp, PL.underD, 0, PL.trim, PL.underS);
    // far arm + glowing far hand
    limb(S.sbx, S.sby, S.ebx, S.eby, S.hbx, S.hby, cfg.aw + 1.6, PL.robeD, null);
    band(S.ebx, S.eby, S.hbx, S.hby, 0.55, 0.92, cfg.aw + 3, PL.robeD, null);
    hand(S.hbx, S.hby, 2.7, PL.skinD);
    if (!dead) { glow(S.hbx + 1.5, S.hby, 6.5 + P.x3 * 9, gcol, hk * (P.two > 0.5 ? 0.4 : 0.8));
      if (P.x3 > 0.3 && P.two < 0.5) { for (i = 0; i < 3; i++) { var oa = t * 5 + i * 2.094; dot(S.hbx + 1.5 + cos(oa) * 5.5, S.hby + sin(oa) * 3.2, 0.9, PL.eye); } } }
    // shoes
    boot(S.fbx, S.fby, 8, 4.6, PL.shoe, null); boot(S.fnx, S.fny, 8.5, 4.8, PL.shoe, PL.shoeL);
    // robe skirt
    robeSkirt(PL, st, P, PL.under, PL.robe, PL.trim, PL.robeD, 0.64, PL.trim);
    // sash tail
    cloth(hx + 4, hy - 4, 4.4, 5.6, 19, ca * 0.8 - 0.1, ca * 0.1 + 0.03, st.wav * 1.2, st.wp + 0.8, PL.team, 2.2, PL.teamL, PL.teamD);
    // torso
    torsoFrame(P);
    c.beginPath(); c.moveTo(-6.6, 1); c.quadraticCurveTo(-8, -12, -6.6, -21); c.lineTo(-3, -25.5); c.lineTo(4, -25.5); c.quadraticCurveTo(8, -20, 7.6, -13); c.lineTo(6.4, 1); c.closePath(); fs(PL.robe);
    c.beginPath(); c.moveTo(1.6, -25); c.lineTo(5.2, -24); c.quadraticCurveTo(7.6, -14, 6, -4); c.lineTo(2.4, -4); c.quadraticCurveTo(4.2, -14, 1.6, -25); c.closePath(); fo(PL.under);   // inner front panel
    c.beginPath(); c.moveTo(1.6, -25); c.quadraticCurveTo(4.2, -14, 2.4, -4); c.strokeStyle = PL.trim; c.lineWidth = 1.1; c.stroke();
    c.beginPath(); c.moveTo(-LX * 2.6 - 2.2, -22); c.quadraticCurveTo(-LX * 3.4 - 2.6, -12, -LX * 2.6 - 2.2, -5); c.strokeStyle = PL.robeD; c.lineWidth = 2; c.stroke();
    if (HI) { dot(4.4, -19, 0.8, PL.trim); dot(4.8, -15, 0.8, PL.trim); dot(4.7, -11, 0.8, PL.trim); }
    // sash (team colour) + buckle
    c.beginPath(); c.moveTo(-7.2, -5.4); c.lineTo(7, -5.4); c.lineTo(6.8, -0.6); c.lineTo(-7, -0.6); c.closePath(); fs(PL.team);
    ln(-6.4, -4.2, 6.2, -4.2, 0.8, PL.teamL);
    c.beginPath(); c.moveTo(4.2, -6.4); c.lineTo(7, -3); c.lineTo(4.2, 0.4); c.lineTo(1.4, -3); c.closePath(); fs(PL.gold); dot(4.2, -3, 1.1, PL.crystal);
    // high collar behind the head
    c.beginPath(); c.moveTo(-6.4, -22); c.lineTo(-8.6, -33.5); c.quadraticCurveTo(-4, -29, -1, -25.5); c.closePath(); fs(PL.under);
    ln(-8.2, -32.6, -6.2, -22.6, 1, PL.trim);
    // shoulder capelet
    c.beginPath(); c.moveTo(-3.5, -27); c.quadraticCurveTo(-11.5, -25.5, -12.6, -16.5); c.lineTo(-7, -18.5); c.lineTo(-2, -15.5); c.lineTo(3, -18.5); c.lineTo(7.2, -15.8); c.quadraticCurveTo(10.5, -22, 4.5, -27); c.closePath(); fs(PL.under);
    c.beginPath(); c.moveTo(-12, -17.4); c.lineTo(-7, -19.6); c.lineTo(-2, -16.6); c.lineTo(3, -19.6); c.lineTo(7, -17); c.strokeStyle = PL.trim; c.lineWidth = 1.1; c.stroke();
    c.beginPath(); c.moveTo(-0.4, -26.6); c.lineTo(2, -23.6); c.lineTo(-0.4, -20.6); c.lineTo(-2.8, -23.6); c.closePath(); fs(PL.gold); dot(-0.4, -23.6, 1.1, PL.crystalL);  // clasp
    c.restore();
    // head + pointed hood
    headFrame(cfg);
    var tipx = -11.5 - ca * 5, tipy = -15.5 + abs(ca) * 2 + sin(st.wp * 0.8) * 0.6;
    c.beginPath(); c.moveTo(-4.5, 8.8); c.quadraticCurveTo(-10.5, 3, -9.2, -4.5); c.quadraticCurveTo(-9.5, -10, tipx, tipy);
    c.quadraticCurveTo(-3, -14.5, 3.5, -11); c.quadraticCurveTo(8.6, -8, 8.2, -3.4); c.quadraticCurveTo(6, 3, 4.6, 9); c.closePath(); fs(PL.robe);
    c.beginPath(); c.moveTo(-4, 8); c.quadraticCurveTo(-9.6, 3, -8.5, -4.5); c.quadraticCurveTo(-8.6, -9, tipx + 1.2, tipy + 1); c.quadraticCurveTo(-6.4, -9.5, -5.6, -3); c.quadraticCurveTo(-5.5, 3, -1.5, 8.5); c.closePath(); fo(LX < 0 ? PL.robeL : PL.robeD);
    c.beginPath(); c.ellipse(2.4, -0.2, 5.4, 7.6, 0.08, 0, TAU); fo(PL.hoodIn);
    face(2.6, 0.8, 4.6, 6.2, PL, PL.hoodIn, false);
    c.beginPath(); c.moveTo(-1.6, -5.2); c.quadraticCurveTo(3, -8.4, 7.7, -3.6); c.lineTo(7.2, -1.2); c.quadraticCurveTo(3, -3.6, -2.2, -0.4); c.closePath(); c.globalAlpha = BA * 0.4; fo(PL.hoodIn); c.globalAlpha = BA;   // hood shadow over brow
    if (!dead) { dot(5.1, 0.15, 0.45, PL.eye); glow(5.1, 0.15, 2.6, PL.crystal, 0.45); }
    c.beginPath(); c.moveTo(3.4, -11); c.quadraticCurveTo(8.7, -8, 8.2, -3.4); c.quadraticCurveTo(6.2, 3, 4.6, 9); c.strokeStyle = PL.trim; c.lineWidth = 1.3; c.stroke();  // silver hood trim
    if (HI) { c.strokeStyle = PL.trim; c.lineWidth = 0.6; c.beginPath(); c.moveTo(-5, -6); c.lineTo(-3.2, -8.5); c.lineTo(-1.4, -6); c.lineTo(-3.2, -3.5); c.closePath(); c.moveTo(-3.2, -8.5); c.lineTo(-3.2, -3.5); c.stroke(); }
    c.restore();
    // staff + near arm
    if (WEAP) wStaff(S.hnx, S.hny, P.wa, PL, gk, gcol, t, st.seed);
    limb(S.snx, S.sny, S.enx, S.eny, S.hnx, S.hny, cfg.aw + 1.8, PL.robe, PL.robeL);
    // bell sleeve cuff
    var fx = S.hnx - S.enx, fy = S.hny - S.eny, fl = sqrt(fx * fx + fy * fy) || 1, ux = fx / fl, uy = fy / fl, qx = S.enx + ux * fl * 0.42, qy = S.eny + uy * fl * 0.42, ex2 = S.enx + ux * fl * 0.9, ey2 = S.eny + uy * fl * 0.9;
    var drp = 6.5 + abs(ca) * 2;
    c.beginPath(); c.moveTo(qx - uy * 3.4, qy + ux * 3.4); c.lineTo(ex2 - uy * 3.8, ey2 + ux * 3.8); c.lineTo(ex2 + uy * 3.2 - ca * 3, ey2 - ux * 3.2 + drp); c.quadraticCurveTo(qx + uy * 3 - ca * 2, qy - ux * 3 + drp * 0.6, qx + uy * 3.4, qy - ux * 3.4); c.closePath(); fs(PL.robe);
    ln(ex2 - uy * 3.4, ey2 + ux * 3.4, ex2 + uy * 2.8 - ca * 3, ey2 - ux * 2.8 + drp - 0.6, 1.2, PL.trim);
    hand(S.hnx, S.hny, 2.9, PL.skin);
    if (!dead) glow(S.hnx, S.hny, 5 + P.x3 * 5, gcol, 0.3 + P.x3 * 0.45);
    // small shoulder point
    c.beginPath(); c.moveTo(S.snx - 5.5, S.sny + 2.5); c.quadraticCurveTo(S.snx - 6, S.sny - 4.5, S.snx + 1, S.sny - 5); c.quadraticCurveTo(S.snx + 5.5, S.sny - 3, S.snx + 5, S.sny + 3); c.quadraticCurveTo(S.snx, S.sny + 5.5, S.snx - 5.5, S.sny + 2.5); c.closePath(); fs(PL.under);
    c.beginPath(); c.moveTo(S.snx - 5, S.sny + 2); c.quadraticCurveTo(S.snx, S.sny + 4.6, S.snx + 4.6, S.sny + 2.4); c.strokeStyle = PL.trim; c.lineWidth = 1.1; c.stroke();
    // casting: motes spiralling up to the crystal
    if (P.x3 > 0.3 && !dead) {
      var tx = S.hnx + cos(P.wa) * 50, ty = S.hny + sin(P.wa) * 50;
      for (i = 0; i < 5; i++) { var mp = (t * 1.3 + i * 0.2) % 1, ma = t * 4 + i * 1.257, mr = (1 - mp) * 17;
        glow(tx + cos(ma) * mr, ty + sin(ma) * mr * 0.6 + (1 - mp) * 8, 3.2, gcol, mp * P.x3); }
    }
  }

  /* ================================================================== SHADE */
  function drawShade(P, cfg, PL, st, t) {
    var hx = S.hx, hy = S.hy, dead = PL.dead, ca = st.ca;
    // scarf tails streaming behind the neck
    cloth(S.nx - 3.5, S.ny - 0.5, 5, 6.5, 24, 0.75 + ca * 1.15, 0.1, st.wav * 1.8, st.wp, PL.scarfD, 2.4, null, null);
    cloth(S.nx - 3, S.ny + 0.5, 5.5, 7.5, 19, 1.0 + ca * 1.0, -0.06, st.wav * 1.8, st.wp + 1.7, PL.scarf, 2.6, null, PL.scarfD);
    // far arm + far dagger
    if (WEAP) { smear(S.hbx, S.hby, P.wb, 9, 27, 1.5, P.x1); wDagger(S.hbx, S.hby, P.wb, PL, true); }
    limb(S.sbx, S.sby, S.ebx, S.eby, S.hbx, S.hby, cfg.aw, PL.dark, null);
    band(S.ebx, S.eby, S.hbx, S.hby, 0.25, 0.85, cfg.aw + 1.2, PL.strapD, null);
    hand(S.hbx, S.hby, 2.8, PL.dark);
    // coat tails
    cloth(hx - 4.5, hy - 3, 8, 9, 17, 0.3 + ca * 0.9, 0.08, st.wav, st.wp + 0.6, PL.dark, 2.5, null, null);
    // far leg
    limb(hx + 2.6, hy, S.kbx, S.kby, S.fbx, S.fby - 3, cfg.lw, PL.leatherD, null);
    band(S.kbx, S.kby, S.fbx, S.fby - 3, 0.3, 1, cfg.lw + 0.8, PL.dark, null);
    boot(S.fbx, S.fby, 8.5, 4.8, PL.dark, null);
    // near leg
    limb(hx - 2.6, hy, S.knx, S.kny, S.fnx, S.fny - 3, cfg.lw, PL.leather, PL.leatherL);
    band(S.knx, S.kny, S.fnx, S.fny - 3, 0.28, 1, cfg.lw + 1.2, PL.dark, PL.leather);
    boot(S.fnx, S.fny, 9, 5, PL.dark, PL.leather);
    band(hx - 2.6, hy, S.knx, S.kny, 0.42, 0.56, cfg.lw + 0.8, PL.strap, null);                       // thigh strap
    if (HI) { band(S.knx, S.kny, S.fnx, S.fny - 3, 0.42, 0.5, cfg.lw + 1.6, PL.strap, null); band(S.knx, S.kny, S.fnx, S.fny - 3, 0.7, 0.78, cfg.lw + 1.6, PL.strap, null); }
    c.beginPath(); c.moveTo(S.knx - 3, S.kny - 3.4); c.lineTo(S.knx + 4.6, S.kny - 1.5); c.lineTo(S.knx + 3, S.kny + 4); c.lineTo(S.knx - 3, S.kny + 2.6); c.closePath(); fs(PL.leatherL);
    // front hip flap
    cloth(hx + 3.5, hy - 3, 7, 8, 13, ca * 0.8 - 0.05, 0.03, st.wav, st.wp + 2, PL.leather, 2, null, PL.dark);
    // torso
    torsoFrame(P);
    c.beginPath(); c.moveTo(-6.6, 1.5); c.quadraticCurveTo(-8.6, -10, -7.8, -18.5); c.lineTo(-3, -22.5); c.lineTo(4, -22.5); c.quadraticCurveTo(8.6, -17, 7.8, -10); c.lineTo(6.4, 1.5); c.closePath(); fs(PL.leather);
    c.beginPath(); c.moveTo(-LX * 2 - 0.5, -21.5); c.quadraticCurveTo(-LX * 8.5, -16, -LX * 7.2, -8); c.lineTo(-LX * 6, 0.5); c.lineTo(-LX * 2, 0.5); c.closePath(); fo(PL.leatherD);
    c.beginPath(); c.moveTo(0.5, -22); c.lineTo(2, -1); c.strokeStyle = PL.dark; c.lineWidth = 1; c.stroke();                                    // jerkin seam
    // crossed straps with buckles
    c.lineCap = 'butt';
    ln(-7.2, -17.5, 6.8, -6, 2.6 + OL, OC); ln(-7.2, -17.5, 6.8, -6, 2, PL.strap);
    ln(7.6, -16, -7, -6.5, 2.6 + OL, OC); ln(7.6, -16, -7, -6.5, 2, PL.strap);
    c.lineCap = 'round';
    c.beginPath(); c.rect(-1.4, -13.6, 3.6, 3.6); fs(PL.buckle);
    if (HI) { dot(-4.6, -15.4, 0.7, PL.buckle); dot(4.6, -8, 0.7, PL.buckle); dot(5, -14.3, 0.7, PL.buckle); dot(-4.4, -8.3, 0.7, PL.buckle);
      // throwing knives on the chest strap
      ln(3.2, -11.6, 5.6, -8.2, 0.9, PL.blade); ln(1.6, -10.2, 4, -6.8, 0.9, PL.blade); }
    // belt, pouch, team sash
    c.beginPath(); c.rect(-7.4, -5.6, 14.6, 3.6); fs(PL.dark);
    c.beginPath(); c.rect(-7.2, -2.6, 14.2, 2.6); fs(PL.team);
    c.beginPath(); c.rect(1.6, -6.2, 3.8, 4.4); fs(PL.buckle);
    c.beginPath(); c.moveTo(-6.8, -4.4); c.lineTo(-2, -4.4); c.lineTo(-2, 0.4); c.quadraticCurveTo(-4.4, 2, -6.8, 0.4); c.closePath(); fs(PL.strap); dot(-4.4, -1.6, 0.7, PL.buckle);
    c.restore();
    // head: deep cowl, mask, glowing eyes
    headFrame(cfg);
    c.beginPath(); c.moveTo(-6, 8.4); c.quadraticCurveTo(-10.6, 2, -8.2, -6); c.quadraticCurveTo(-4, -12.5, 5, -10.4); c.lineTo(11.8, -5.4);
    c.quadraticCurveTo(8.6, -2.6, 8.2, 2.5); c.lineTo(4.4, 9.4); c.closePath(); fs(PL.cowl);
    c.beginPath(); c.moveTo(-5.4, 7.6); c.quadraticCurveTo(-9.8, 2, -7.6, -5.6); c.quadraticCurveTo(-4, -11, 2, -10.6); c.quadraticCurveTo(-4.4, -5, -3.4, 2); c.quadraticCurveTo(-3, 5.4, -0.6, 8.6); c.closePath(); fo(LX < 0 ? PL.cowlL : PL.cowlD);
    c.beginPath(); c.moveTo(-0.4, -6.4); c.quadraticCurveTo(5, -8.2, 10.4, -4.8); c.quadraticCurveTo(7.6, -2.4, 7.6, 2.4); c.lineTo(4.2, 8.6); c.quadraticCurveTo(-1.6, 6, -0.4, -6.4); c.closePath(); fo(PL.ol);     // void
    c.beginPath(); c.moveTo(0.6, 0.6); c.quadraticCurveTo(4.6, -0.8, 8.2, 0.6); c.lineTo(7.4, 3.4); c.lineTo(4.4, 8.4); c.quadraticCurveTo(0.4, 6, 0.6, 0.6); c.closePath(); fo(PL.dark);                             // mask
    if (HI) { ln(2.2, 3, 6.6, 3.4, 0.6, PL.leather); ln(2.6, 5.2, 5.6, 5.6, 0.6, PL.leather); }
    c.beginPath(); c.moveTo(1, -3.4); c.quadraticCurveTo(4.6, -4.4, 8.6, -3); c.lineTo(8.2, 0.4); c.quadraticCurveTo(4.6, -1, 0.8, 0.4); c.closePath(); fo(dead ? PL.dark : PL.skinD);                                // eye band
    if (!dead) {
      c.beginPath(); c.moveTo(2.4, -2.2); c.lineTo(5, -1.9); c.lineTo(4.6, -0.7); c.lineTo(2.7, -1.1); c.closePath(); fo(PL.eye);
      c.beginPath(); c.moveTo(6, -1.9); c.lineTo(8, -2.1); c.lineTo(7.8, -0.9); c.lineTo(6.2, -0.7); c.closePath(); fo(PL.eye);
      glow(5.2, -1.5, 6.4, PL.eye, 0.8 + 0.15 * sin(t * 3 + st.seed));
    }
    c.beginPath(); c.moveTo(5, -10.4); c.lineTo(11.8, -5.4); c.quadraticCurveTo(8.6, -2.6, 8.2, 2.5); c.strokeStyle = PL.leatherL; c.lineWidth = 0.9; c.stroke();
    c.restore();
    // scarf wrap round the neck
    c.save(); c.translate(S.nx, S.ny); c.rotate(P.lean * 0.6);
    c.beginPath(); c.moveTo(-6.6, -3.4); c.quadraticCurveTo(0, -6.4, 6.6, -3); c.quadraticCurveTo(8, 0.6, 5.4, 3.2); c.quadraticCurveTo(0, 5.4, -6, 2.6); c.quadraticCurveTo(-8, -0.4, -6.6, -3.4); c.closePath(); fs(PL.scarf);
    c.beginPath(); c.moveTo(-5.4, -0.6); c.quadraticCurveTo(0, 2, 5.6, -0.4); c.strokeStyle = PL.scarfD; c.lineWidth = 1; c.stroke();
    c.beginPath(); c.moveTo(-5, -2.6); c.quadraticCurveTo(0, -4.6, 5, -2.4); c.strokeStyle = PL.scarfL; c.lineWidth = 0.8; c.stroke();
    c.restore();
    // near dagger + arm
    if (WEAP) { smear(S.hnx, S.hny, P.wa, 9, 28, 1.5, P.x2); wDagger(S.hnx, S.hny, P.wa, PL, false); }
    limb(S.snx, S.sny, S.enx, S.eny, S.hnx, S.hny, cfg.aw, PL.leather, PL.leatherL);
    band(S.snx, S.sny, S.enx, S.eny, 0.5, 0.74, cfg.aw + 0.8, PL.team, PL.teamL);                     // team armband
    band(S.enx, S.eny, S.hnx, S.hny, 0.2, 0.86, cfg.aw + 1.6, PL.strap, PL.strapL);                   // bracer
    if (HI) { var bx = lerp(S.enx, S.hnx, 0.4), by = lerp(S.eny, S.hny, 0.4), bx2 = lerp(S.enx, S.hnx, 0.66), by2 = lerp(S.eny, S.hny, 0.66); dot(bx, by, 0.8, PL.buckle); dot(bx2, by2, 0.8, PL.buckle); }
    hand(S.hnx, S.hny, 3, PL.dark);
    // layered shoulder guard
    var px = S.snx, py = S.sny;
    c.beginPath(); c.moveTo(px - 6.4, py + 4.4); c.quadraticCurveTo(px - 7, py - 3, px, py - 5); c.quadraticCurveTo(px + 6, py - 3.6, px + 6, py + 3.4); c.quadraticCurveTo(px, py + 7, px - 6.4, py + 4.4); c.closePath(); fs(PL.dark);
    c.beginPath(); c.moveTo(px - 5.6, py + 1); c.quadraticCurveTo(px - 6, py - 4.4, px, py - 6); c.quadraticCurveTo(px + 5.4, py - 4.6, px + 5.2, py + 0.4); c.quadraticCurveTo(px, py + 3.4, px - 5.6, py + 1); c.closePath(); fs(PL.leatherL);
    if (HI) { dot(px - 3, py - 0.6, 0.75, PL.buckle); dot(px + 2.6, py - 1, 0.75, PL.buckle); }
  }

  /* ================================================================== LIGHTWARDEN */
  function drawLightwarden(P, cfg, PL, st, t) {
    var hx = S.hx, hy = S.hy, dead = PL.dead, ca = st.ca, i, lit = dead ? 0 : 0.5 + P.x3 * 0.5;
    // sun-disc halo behind the head
    var hxo = S.hdx - 1.5, hyo = S.hdy - 2.5, rot = dead ? 0.3 : t * 0.4 + st.seed;
    if (!dead) glow(hxo, hyo, 25 + P.x3 * 9, PL.halo, 0.42 + P.x3 * 0.35);
    c.beginPath();
    for (i = 0; i < 12; i++) { var a0 = rot + i * TAU / 12, r1 = (i & 1) ? 19.5 : 23; c.moveTo(hxo + cos(a0 - 0.1) * 15.5, hyo + sin(a0 - 0.1) * 15.5); c.lineTo(hxo + cos(a0) * r1, hyo + sin(a0) * r1); c.lineTo(hxo + cos(a0 + 0.1) * 15.5, hyo + sin(a0 + 0.1) * 15.5); }
    fs(PL.gold);
    c.beginPath(); c.arc(hxo, hyo, 13.4, 0, TAU); c.strokeStyle = OC; c.lineWidth = 3 + OL * 2; c.stroke(); c.strokeStyle = PL.gold; c.lineWidth = 3; c.stroke();
    c.beginPath(); c.arc(hxo, hyo, 13.4, PI * 0.9, PI * 1.5); c.strokeStyle = PL.goldL; c.lineWidth = 1.1; c.stroke();
    c.globalAlpha = BA * (dead ? 0.15 : 0.28); dot(hxo, hyo, 12, PL.halo); c.globalAlpha = BA;
    // back mantle
    cloth(S.nx - 4.5, S.ny + 4, 15, 22, 40, 0.16 + ca, 0.04 - ca * 0.16, st.wav, st.wp, PL.under, 0, PL.gold, PL.underD);
    // far arm
    limb(S.sbx, S.sby, S.ebx, S.eby, S.hbx, S.hby, cfg.aw + 1.4, PL.under, null);
    band(S.ebx, S.eby, S.hbx, S.hby, 0.45, 0.92, cfg.aw + 3.6, PL.under, null);
    // shoes
    boot(S.fbx, S.fby, 8.5, 5, PL.woodD, null); boot(S.fnx, S.fny, 9, 5.2, PL.wood, PL.gold);
    // vestment skirt
    robeSkirt(PL, st, P, PL.under, PL.cloth, PL.gold, PL.under, 0.7, PL.goldD);
    // front scapular panel with sun emblem
    cloth(hx + 3, hy - 4, 10, 11.5, 31, ca * 0.6 - 0.08, ca * 0.08 + 0.015, st.wav * 0.7, st.wp + 1.1, PL.cloth, 0, PL.gold, null);
    var ex = lerp(CX[1], CX[2], 0.7), ey = lerp(CY[1], CY[2], 0.7);
    ln(lerp(CX[0], CX[1], 0.3) - 3.8, lerp(CY[0], CY[1], 0.3), CX[4] - NX[4] * 4.6, CY[4] - 2.4, 0.8, PL.gold);
    ln(lerp(CX[0], CX[1], 0.3) + 3.8, lerp(CY[0], CY[1], 0.3), CX[4] + NX[4] * 4.6, CY[4] - 2.4, 0.8, PL.gold);
    dot(ex, ey, 2.4, PL.gold);
    if (HI) { c.strokeStyle = PL.gold; c.lineWidth = 0.7; c.beginPath(); for (i = 0; i < 8; i++) { var sa = i * TAU / 8; c.moveTo(ex + cos(sa) * 3.2, ey + sin(sa) * 3.2); c.lineTo(ex + cos(sa) * 4.8, ey + sin(sa) * 4.8); } c.stroke(); dot(ex, ey, 1, PL.goldL); }
    // torso
    torsoFrame(P);
    c.beginPath(); c.moveTo(-7.6, 1); c.quadraticCurveTo(-9.4, -12, -8.4, -22.5); c.lineTo(-3.5, -27.5); c.lineTo(4.5, -27.5); c.quadraticCurveTo(9.6, -22, 9, -14); c.lineTo(7.4, 1); c.closePath(); fs(PL.cloth);
    c.beginPath(); c.moveTo(-LX * 3 - 0.5, -26.5); c.quadraticCurveTo(-LX * 9, -20, -LX * 8, -10); c.lineTo(-LX * 7, 0.2); c.lineTo(-LX * 3.4, 0.2); c.quadraticCurveTo(-LX * 5.2, -14, -LX * 3 - 0.5, -26.5); c.closePath(); fo(PL.clothD);
    // gilded breast-piece
    c.beginPath(); c.moveTo(-5.6, -24.5); c.lineTo(7, -24.5); c.quadraticCurveTo(9.4, -19, 6.4, -14.5); c.lineTo(1, -11.5); c.lineTo(-5, -14.5); c.quadraticCurveTo(-7.4, -19, -5.6, -24.5); c.closePath(); fs(PL.gold);
    c.beginPath(); c.moveTo(LX * 1 + 0.6, -23.6); c.quadraticCurveTo(LX * 7 + 0.6, -22, LX * 5.6 + 0.6, -15.4); c.lineTo(LX * 1.6 + 0.6, -13); c.closePath(); fo(PL.goldL);
    dot(0.9, -18.6, 2.2, PL.team); dot(0.9 + LX * 0.6, -19.2, 0.75, PL.teamL);
    // cincture (team colour) + buckle
    c.beginPath(); c.rect(-8, -6.4, 15.8, 4.4); fs(PL.team); ln(-7.2, -5.2, 7, -5.2, 0.8, PL.teamL);
    c.beginPath(); c.arc(3.6, -4.2, 3, 0, TAU); fs(PL.gold); dot(3.6, -4.2, 1.2, PL.goldD);
    c.restore();
    // stole: two long embroidered strips from the neck
    var sx = S.nx + cos(P.lean) * 5.2, sy = S.ny + 6;
    cloth(sx - 7, sy + 1, 4.6, 5, 37, ca * 0.75 + 0.02, ca * 0.08, st.wav * 0.9, st.wp + 2.6, PL.stoleD, 0, PL.team, null);
    cloth(sx, sy, 5, 5.6, 40, ca * 0.8 - 0.05, ca * 0.1, st.wav * 0.9, st.wp + 0.4, PL.stole, 0, PL.team, null);
    for (i = 1; i < 4; i++) { c.beginPath(); c.moveTo(CX[i], CY[i] - 1.5); c.lineTo(CX[i] + 1.5, CY[i]); c.lineTo(CX[i], CY[i] + 1.5); c.lineTo(CX[i] - 1.5, CY[i]); c.closePath(); fo(PL.page); }
    // fringe
    c.strokeStyle = PL.goldL; c.lineWidth = 0.8; c.beginPath(); for (i = -2; i <= 2; i++) { c.moveTo(CX[4] + NX[4] * i * 1.2 + (CX[4] - CX[3]) * 0.1, CY[4] + NY[4] * i * 1.2 + 1); c.lineTo(CX[4] + NX[4] * i * 1.3 + (CX[4] - CX[3]) * 0.3, CY[4] + NY[4] * i * 1.3 + 3.6); } c.stroke();
    // collar yoke
    c.save(); c.translate(S.nx, S.ny); c.rotate(P.lean);
    c.beginPath(); c.moveTo(-8.4, 4.4); c.quadraticCurveTo(-8, -2.4, -3, -3.6); c.lineTo(4.4, -3.6); c.quadraticCurveTo(9.4, -1.6, 9.4, 4.6); c.quadraticCurveTo(0.6, 8.6, -8.4, 4.4); c.closePath(); fs(PL.cloth);
    c.beginPath(); c.moveTo(-7.8, 3.6); c.quadraticCurveTo(0.6, 7.4, 8.8, 3.8); c.strokeStyle = PL.gold; c.lineWidth = 1.5; c.stroke();
    c.restore();
    // head: serene face, swept white hair, gold circlet
    headFrame(cfg);
    c.beginPath(); c.moveTo(-4.4, 9); c.quadraticCurveTo(-11.5, 6.5, -9.4, -3.4); c.quadraticCurveTo(-8.6, -11, 0.4, -10.6); c.quadraticCurveTo(7.4, -10.4, 8, -4); c.lineTo(3, -4); c.quadraticCurveTo(-2, 0, -1.6, 7.6); c.closePath(); fs(PL.hair);
    face(2.2, 1, 5, 6.6, PL, PL.ol, true);
    c.beginPath(); c.moveTo(-3, -4.4); c.quadraticCurveTo(-8.4, -7.4, -8.6, 0); c.quadraticCurveTo(-9.4, 5.4, -5, 8); c.quadraticCurveTo(-5.4, 1.6, -1.4, -2.4);
    c.quadraticCurveTo(3, -6.4, 7.8, -4.4); c.quadraticCurveTo(6.4, -10, 0.4, -10); c.quadraticCurveTo(-3.4, -10, -3, -4.4); c.closePath(); fs(PL.hair);
    c.beginPath(); c.moveTo(-6.8, -5.4); c.quadraticCurveTo(-8, -1, -7, 4.4); c.moveTo(-4.4, -8.4); c.quadraticCurveTo(-1, -9.6, 3, -8.6); c.strokeStyle = PL.hairD; c.lineWidth = 0.8; c.stroke();
    c.beginPath(); c.moveTo(-8.6, -4.6); c.quadraticCurveTo(0, -7.4, 8, -4.6); c.strokeStyle = OC; c.lineWidth = 2 + OL; c.stroke(); c.strokeStyle = PL.gold; c.lineWidth = 1.6; c.stroke();
    c.beginPath(); c.moveTo(5.4, -8.6); c.lineTo(7.4, -5.4); c.lineTo(5.4, -3.4); c.lineTo(3.6, -5.4); c.closePath(); fs(PL.goldL); dot(5.4, -5.6, 0.9, PL.team);
    c.restore();
    // open tome in the far hand (drawn over the torso)
    if (WEAP) {
      var open = P.x2, bx = S.hbx + 1, by = S.hby - 2.6;
      if (P.x3 > 0.05) {
        glow(bx, by - 5, 13 + P.x3 * 10, PL.halo, P.x3 * 0.75);
        c.globalAlpha = BA * 0.5 * P.x3; c.globalCompositeOperation = 'lighter'; c.fillStyle = PL.halo;
        c.beginPath(); c.moveTo(bx - 5, by - 2); c.lineTo(bx - 10, by - 36); c.lineTo(bx - 3, by - 40); c.lineTo(bx + 1, by - 2);
        c.moveTo(bx + 1, by - 2); c.lineTo(bx + 5, by - 44); c.lineTo(bx + 11, by - 34); c.lineTo(bx + 5.5, by - 2); c.fill();
        c.globalAlpha = BA; c.globalCompositeOperation = 'source-over';
        for (i = 0; i < 4; i++) { var mp = (t * 0.9 + i * 0.25) % 1; glow(bx + sin(t * 3 + i * 2.2) * 6, by - 4 - mp * 34, 2.8, PL.halo, (1 - mp) * P.x3); }
      }
      wTome(bx, by, -0.08 + P.lean * 0.5, open, PL, t, P.x3);
      hand(S.hbx + 0.5, S.hby + 0.6, 2.8, PL.skinD);
    } else hand(S.hbx, S.hby, 2.8, PL.skinD);
    // censer-mace + near arm
    if (WEAP) { smear(S.hnx, S.hny, P.wa, 20, 38, 1.0, P.x1 * (P.x3 > 0 ? 0 : 1)); wMace(S.hnx, S.hny, P.wa, PL, st.ca * 1.6 + sin(t * 2.3 + st.seed) * 0.16, lit); }
    limb(S.snx, S.sny, S.enx, S.eny, S.hnx, S.hny, cfg.aw + 1.4, PL.cloth, PL.clothL);
    var fx = S.hnx - S.enx, fy = S.hny - S.eny, fl = sqrt(fx * fx + fy * fy) || 1, ux = fx / fl, uy = fy / fl, qx = S.enx + ux * fl * 0.4, qy = S.eny + uy * fl * 0.4, ex2 = S.enx + ux * fl * 0.86, ey2 = S.eny + uy * fl * 0.86, drp = 5 + abs(ca) * 2;
    c.beginPath(); c.moveTo(qx - uy * 3.8, qy + ux * 3.8); c.lineTo(ex2 - uy * 4, ey2 + ux * 4); c.lineTo(ex2 + uy * 3.4 - ca * 3, ey2 - ux * 3.4 + drp); c.quadraticCurveTo(qx + uy * 3.2 - ca * 2, qy - ux * 3.2 + drp * 0.6, qx + uy * 3.8, qy - ux * 3.8); c.closePath(); fs(PL.cloth);
    ln(ex2 - uy * 3.6, ey2 + ux * 3.6, ex2 + uy * 3 - ca * 3, ey2 - ux * 3 + drp - 0.6, 1.4, PL.gold);
    band(S.enx, S.eny, S.hnx, S.hny, 0.78, 0.98, cfg.aw + 0.6, PL.gold, PL.goldL);
    hand(S.hnx, S.hny, 3, PL.skin);
    // gilded pauldron
    var px = S.snx - 0.5, py = S.sny - 1;
    c.beginPath(); c.moveTo(px - 8.4, py + 3.6); c.quadraticCurveTo(px - 9, py - 6, px, py - 7.4); c.quadraticCurveTo(px + 7.6, py - 6, px + 7.6, py + 2.6); c.quadraticCurveTo(px, py + 7, px - 8.4, py + 3.6); c.closePath(); fs(PL.cloth);
    c.beginPath(); c.moveTo(px - 7, py - 0.4); c.quadraticCurveTo(px - 7, py - 6.6, px, py - 8.4); c.quadraticCurveTo(px + 6.6, py - 6.6, px + 6.2, py - 0.6); c.quadraticCurveTo(px, py + 2.4, px - 7, py - 0.4); c.closePath(); fs(PL.gold);
    c.beginPath(); c.moveTo(px + LX * 5.4, py - 2); c.quadraticCurveTo(px + LX * 5, py - 6, px + LX * 0.6, py - 7.2); c.strokeStyle = PL.goldL; c.lineWidth = 1.2; c.stroke();
    c.beginPath(); c.moveTo(px - 8, py + 3.2); c.quadraticCurveTo(px, py + 6.2, px + 7.2, py + 2.4); c.strokeStyle = PL.gold; c.lineWidth = 1.2; c.stroke();
  }

  /* ================================================================== RANGER */
  function feather(x, y, a, len, w, col, tip) {
    c.save(); c.translate(x, y); c.rotate(a);
    c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(len * 0.4, -w, len, 0); c.quadraticCurveTo(len * 0.5, w * 0.8, 0, 0); c.closePath(); fs(col);
    c.beginPath(); c.moveTo(len * 0.62, -w * 0.5); c.quadraticCurveTo(len * 0.85, -w * 0.3, len, 0); c.quadraticCurveTo(len * 0.8, w * 0.3, len * 0.62, w * 0.42); c.closePath(); fo(tip);
    ln(1, 0, len - 1, 0, 0.6, OC);
    c.restore();
  }
  function drawRanger(P, cfg, PL, st, t, gcol) {
    var hx = S.hx, hy = S.hy, dead = PL.dead, ca = st.ca, i;
    // cloak
    cloth(S.nx - 4.5, S.ny + 3, 17, 28, 47, 0.2 + ca, 0.05 - ca * 0.16, st.wav, st.wp, PL.cloakD, 3, PL.cloak, PL.cloakS);
    // quiver
    c.save(); c.translate(S.nx - 6.5, S.ny + 9); c.rotate(-0.55 + P.lean * 0.7 - ca * 0.15);
    for (i = 0; i < 3; i++) { var ax = -1.8 + i * 1.8, ay = -15 - (i === 1 ? 3 : 0);
      ln(ax, -8, ax, ay, 0.9, PL.featherL);
      c.beginPath(); c.moveTo(ax, ay - 5); c.lineTo(ax - 2, ay - 3.4); c.lineTo(ax - 2, ay + 1.6); c.lineTo(ax, ay + 0.4); c.lineTo(ax + 2, ay + 1.6); c.lineTo(ax + 2, ay - 3.4); c.closePath(); fs(i === 1 ? PL.featherW : PL.team); }
    c.beginPath(); c.moveTo(-3.8, -9.6); c.lineTo(3.8, -9.6); c.lineTo(3, 12); c.quadraticCurveTo(0, 14, -3, 12); c.closePath(); fs(PL.leather);
    c.beginPath(); c.rect(-4.2, -10.4, 8.4, 2.8); fs(PL.leatherL);
    ln(-3.4, 2, 3.4, 2, 1, PL.leatherD);
    c.restore();
    // bow arm (far) + bow
    limb(S.sbx, S.sby, S.ebx, S.eby, S.hbx, S.hby, cfg.aw, PL.pants, null);
    band(S.ebx, S.eby, S.hbx, S.hby, 0.2, 0.86, cfg.aw + 1.4, PL.leatherD, null);
    var relaxed = P.x1 < 0.04 && P.x2 < 0.5;
    if (WEAP) { wBow(S.hbx, S.hby, P.wb, P.x1, PL, false); if (relaxed) wString(S.hbx, S.hby, P.wb, P.x1, false, PL, gcol, 0); }
    hand(S.hbx, S.hby, 2.9, PL.leatherD);
    // far leg
    limb(hx + 2.6, hy, S.kbx, S.kby, S.fbx, S.fby - 3, cfg.lw, PL.pantsD, null);
    band(S.kbx, S.kby, S.fbx, S.fby - 3, 0.2, 1, cfg.lw + 1, PL.leatherD, null);
    boot(S.fbx, S.fby, 8.6, 5, PL.leatherD, null);
    // near leg
    limb(hx - 2.6, hy, S.knx, S.kny, S.fnx, S.fny - 3, cfg.lw, PL.pants, PL.pantsL);
    band(S.knx, S.kny, S.fnx, S.fny - 3, 0.16, 1, cfg.lw + 1.4, PL.leather, PL.leatherL);
    boot(S.fnx, S.fny, 9.2, 5.2, PL.leather, PL.leatherL);
    c.beginPath(); c.moveTo(S.knx - 3.6, S.kny - 0.4); c.lineTo(S.knx + 1, S.kny - 5); c.lineTo(S.knx + 4.6, S.kny - 0.6); c.lineTo(S.knx + 3.6, S.kny + 3.6); c.lineTo(S.knx - 3.4, S.kny + 3.6); c.closePath(); fs(PL.leatherL);  // boot cuff
    if (HI) { c.strokeStyle = PL.leatherD; c.lineWidth = 0.7; c.beginPath(); for (i = 0; i < 3; i++) { var k0 = 0.4 + i * 0.18, lx = lerp(S.knx, S.fnx, k0), ly = lerp(S.kny, S.fny - 3, k0); c.moveTo(lx - 1, ly - 1.4); c.lineTo(lx + 3.4, ly + 0.4); } c.stroke(); }
    // mail skirt (scalloped)
    torsoFrame(P);
    c.beginPath(); c.moveTo(-7.4, -4); c.lineTo(7.4, -4); c.lineTo(9.4, 8.4); c.quadraticCurveTo(7, 11.4, 4.6, 8.8); c.quadraticCurveTo(2.2, 11.8, -0.2, 9); c.quadraticCurveTo(-2.6, 12, -5, 9); c.quadraticCurveTo(-7.4, 11.4, -9.6, 8); c.closePath(); fs(PL.mailD);
    c.strokeStyle = PL.mail; c.lineWidth = 0.8; c.beginPath();
    for (i = 0; i < 4; i++) { c.moveTo(-8 + i * 4.3, 3.4); c.quadraticCurveTo(-5.8 + i * 4.3, 6.6, -3.7 + i * 4.3, 3.4); }
    c.stroke();
    // torso: scale mail
    c.beginPath(); c.moveTo(-7, 1); c.quadraticCurveTo(-8.6, -10, -7.6, -20); c.lineTo(-3, -24.5); c.lineTo(4, -24.5); c.quadraticCurveTo(8.6, -19, 8, -11); c.lineTo(7, 1); c.closePath(); fs(PL.mail);
    c.beginPath(); c.moveTo(-LX * 2.6 - 0.4, -23.5); c.quadraticCurveTo(-LX * 8.4, -18, -LX * 7.4, -9); c.lineTo(-LX * 6.6, 0.2); c.lineTo(-LX * 3, 0.2); c.quadraticCurveTo(-LX * 4.6, -12, -LX * 2.6 - 0.4, -23.5); c.closePath(); fo(PL.mailD);
    c.strokeStyle = PL.mailD; c.lineWidth = HI ? 0.7 : 0.9; c.beginPath();
    if (HI) { for (var r = 0; r < 5; r++) for (i = 0; i < 4; i++) { var sx0 = -6.6 + i * 3.5 + (r & 1) * 1.75, sy0 = -19.5 + r * 3.7; if (sx0 > 5.6) continue; c.moveTo(sx0, sy0); c.quadraticCurveTo(sx0 + 1.75, sy0 + 3.2, sx0 + 3.5, sy0); } }
    else { c.moveTo(-6.6, -16); c.lineTo(7, -16); c.moveTo(-6.8, -11); c.lineTo(7, -11); }
    c.stroke();
    if (HI) { c.strokeStyle = PL.mailL; c.lineWidth = 0.6; c.beginPath(); for (i = 0; i < 3; i++) { var hx0 = LX * 3.6 - 1.4, hy0 = -18.6 + i * 3.7; c.moveTo(hx0, hy0); c.quadraticCurveTo(hx0 + 1.75, hy0 + 2.6, hx0 + 3.5, hy0); } c.stroke(); }
    // baldric + belt + pouch + team sash knot
    c.lineCap = 'butt'; ln(-7, -19, 7, -4.6, 2.8 + OL, OC); ln(-7, -19, 7, -4.6, 2.2, PL.leather); c.lineCap = 'round';
    c.beginPath(); c.rect(-0.6, -13.4, 3.2, 3.2); fs(PL.featherL);
    c.beginPath(); c.rect(-7.6, -5, 15, 3.6); fs(PL.leather);
    c.beginPath(); c.rect(1.8, -5.6, 3.8, 4.8); fs(PL.feather);
    c.beginPath(); c.moveTo(-6.6, -3.6); c.lineTo(-1.6, -3.6); c.lineTo(-1.6, 2); c.quadraticCurveTo(-4, 3.6, -6.6, 2); c.closePath(); fs(PL.leatherL); dot(-4.1, -0.4, 0.75, PL.leatherD);
    c.restore();
    cloth(hx + 5.2, hy - 3, 4, 5.2, 14, ca * 0.9 - 0.12, 0.04, st.wav * 1.3, st.wp + 0.9, PL.team, 2, null, PL.teamD);
    // cowl / mantle over the shoulders
    c.save(); c.translate(S.nx, S.ny); c.rotate(P.lean);
    c.beginPath(); c.moveTo(-10.4, 6.4); c.quadraticCurveTo(-10.4, -2.6, -3.4, -4.4); c.lineTo(4, -4.4); c.quadraticCurveTo(9.6, -1.6, 9.4, 5); c.lineTo(5.4, 8.4); c.lineTo(1.6, 5.6); c.lineTo(-3, 9); c.lineTo(-6.4, 5.6); c.closePath(); fs(PL.cloak);
    c.beginPath(); c.moveTo(-9.6, 5.4); c.lineTo(-6.4, 4.4); c.lineTo(-3, 7.6); c.lineTo(1.6, 4.4); c.lineTo(5.4, 7.2); c.lineTo(8.8, 4.4); c.strokeStyle = PL.cloakL; c.lineWidth = 0.9; c.stroke();
    c.beginPath(); c.arc(3, 0.8, 2.3, 0, TAU); fs(PL.feather); dot(3, 0.8, 1.1, PL.team);
    c.restore();
    // head + hood
    headFrame(cfg);
    var tipx = -10.5 - ca * 4;
    c.beginPath(); c.moveTo(-4.6, 8.8); c.quadraticCurveTo(-10.4, 3, -9, -4.4); c.quadraticCurveTo(-8.4, -9, tipx, -9.6 + abs(ca));
    c.quadraticCurveTo(-3, -13, 3.4, -11.2); c.quadraticCurveTo(9.4, -9, 9.4, -4.6); c.quadraticCurveTo(6.6, 2, 4.4, 8.8); c.closePath(); fs(PL.cloak);
    c.beginPath(); c.moveTo(-4, 8); c.quadraticCurveTo(-9.6, 3, -8.4, -4.4); c.quadraticCurveTo(-7.6, -9.4, -2, -11); c.quadraticCurveTo(-6, -5, -5.2, 0); c.quadraticCurveTo(-4.6, 4.6, -1.6, 8.4); c.closePath(); fo(LX < 0 ? PL.cloakL : PL.cloakD);
    c.beginPath(); c.ellipse(2.6, -0.2, 5.2, 7.4, 0.08, 0, TAU); fo(PL.ol);
    face(2.6, 0.8, 4.6, 6.2, PL, PL.ol, false);
    c.beginPath(); c.moveTo(-1.4, -5); c.quadraticCurveTo(1, -7.4, 6.4, -5.4); c.quadraticCurveTo(3.4, -3.6, 2.4, 0.4); c.quadraticCurveTo(0.4, -2, -1.4, -5); c.closePath(); fs(PL.hair);       // fringe
    c.beginPath(); c.moveTo(3.4, -11.2); c.quadraticCurveTo(9.5, -9, 9.4, -4.6); c.quadraticCurveTo(6.6, 2, 4.4, 8.8); c.strokeStyle = PL.cloakL; c.lineWidth = 1.1; c.stroke();
    if (HI) { c.beginPath(); c.moveTo(-6.4, -6); c.quadraticCurveTo(-7, 0, -4.6, 5.4); c.strokeStyle = PL.cloakD; c.lineWidth = 0.7; c.stroke(); }
    c.restore();
    // string, arrow
    if (WEAP && !relaxed) wString(S.hbx, S.hby, P.wb, P.x1, P.x2 > 0.5, PL, gcol, P.x3 > 0.05 ? P.x3 : 0);
    // draw arm (near)
    limb(S.snx, S.sny, S.enx, S.eny, S.hnx, S.hny, cfg.aw, PL.pants, PL.pantsL);
    band(S.snx, S.sny, S.enx, S.eny, 0.56, 0.78, cfg.aw + 0.8, PL.team, PL.teamL);
    band(S.enx, S.eny, S.hnx, S.hny, 0.16, 0.86, cfg.aw + 1.8, PL.leather, PL.leatherL);
    if (HI) { c.strokeStyle = PL.leatherD; c.lineWidth = 0.7; c.beginPath(); for (i = 0; i < 3; i++) { var k1 = 0.3 + i * 0.2, bx = lerp(S.enx, S.hnx, k1), by = lerp(S.eny, S.hny, k1), nx2 = -(S.hny - S.eny) / cfg.al * 3, ny2 = (S.hnx - S.enx) / cfg.al * 3; c.moveTo(bx - nx2, by - ny2); c.lineTo(bx + nx2, by + ny2); } c.stroke(); }
    hand(S.hnx, S.hny, 2.9, PL.skin);
    // feathered shoulder
    var px = S.snx - 0.5, py = S.sny - 0.5, fl2 = ca * 0.5 + sin(st.wp * 0.9) * 0.05;
    feather(px - 1, py - 1, 2.75 + fl2, 15, 4, PL.feather, PL.leatherD);
    feather(px - 1, py, 2.25 + fl2 * 1.3, 14.5, 4, PL.featherW, PL.feather);
    feather(px, py + 1, 1.8 + fl2 * 1.5, 13, 3.8, PL.feather, PL.leatherD);
    feather(px + 1, py + 1, 1.35 + fl2 * 1.2, 10.5, 3.4, PL.featherW, PL.feather);
    c.beginPath(); c.moveTo(px - 6, py + 1.6); c.quadraticCurveTo(px - 6.4, py - 5.6, px + 0.4, py - 6.6); c.quadraticCurveTo(px + 6.4, py - 5, px + 6, py + 1.4); c.quadraticCurveTo(px, py + 4.4, px - 6, py + 1.6); c.closePath(); fs(PL.leather);
    c.beginPath(); c.moveTo(px + LX * 4.6, py - 1.4); c.quadraticCurveTo(px + LX * 4.4, py - 4.6, px + LX * 0.4, py - 5.6); c.strokeStyle = PL.leatherL; c.lineWidth = 1.1; c.stroke();
    if (HI) { dot(px - 3, py - 0.4, 0.8, PL.feather); dot(px + 3, py - 0.6, 0.8, PL.feather); }
  }

  /* ------------------------------------------------------------------ dropped weapons (dead) */
  function droppedWeapons(cls, P, PL, st, t, k) {
    var gx, gy, a;
    if (cls === 'vanguard') { gx = lerp(S.hnx, 16, k); gy = lerp(S.hny, 5, k); a = lerp(P.wa, 0.06, k); wSword(gx, gy, a, PL); }
    else if (cls === 'arcanist') { gx = lerp(S.hnx, 46, k); gy = lerp(S.hny, 6, k); a = lerp(P.wa, -0.07, k); wStaff(gx, gy, a, PL, 0, '#fff', t, st.seed); }
    else if (cls === 'shade') { wDagger(lerp(S.hnx, 16, k), lerp(S.hny, 6, k), lerp(P.wa, 0.3, k), PL, false); wDagger(lerp(S.hbx, 30, k), lerp(S.hby, -3, k), lerp(P.wb, 2.6, k), PL, true); }
    else if (cls === 'lightwarden') { wMace(lerp(S.hnx, 18, k), lerp(S.hny, 5, k), lerp(P.wa, 0.05, k), PL, 1.2 * k, 0); wTome(lerp(S.hbx, 32, k), lerp(S.hby, -5, k), lerp(0, 0.25, k), 0.8, PL, t, 0); }
    else { gx = lerp(S.hbx, 30, k); gy = lerp(S.hby, 3, k); a = lerp(P.wb, 1.48, k); wBow(gx, gy, a, 0, PL, false); wString(gx, gy, a, 0, false, PL, '#fff', 0); c.save(); c.translate(12, 8); c.rotate(-0.15); drawArrow(0, 0, 30, PL, '#fff', 0); c.restore(); }
  }

  /* ------------------------------------------------------------------ per-unit animation state */
  var states = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  function getState(u) {
    var st = states ? states.get(u) : u.__cs;
    if (!st) {
      st = { anim: '', animT: 0, from: newPose(), cur: newPose(), bt: -1e9, bl: 0.14, ph: 0, ca: 0, cv: 0, wp: 0, wav: 0.07, lastT: -1,
             seed: ((typeof u.id === 'number' ? u.id : (u.cls ? u.cls.length : 0)) * 1.618) % 6.283, init: false, lastHipX: 0 };
      if (states) states.set(u, st); else u.__cs = st;
    }
    return st;
  }
  var DRAWERS = { vanguard: drawVanguard, arcanist: drawArcanist, shade: drawShade, lightwarden: drawLightwarden, ranger: drawRanger };

  // draws at the current origin (feet), already scaled; ctx state prepared by caller
  function render(ctx, u, cls, t, s, alphaBase, noShadow) {
    var cfg = CFG[cls], st = getState(u), P = st.cur, dir = u.dir === -1 ? -1 : 1, i, k;
    var anim = u.alive === false ? 'dead' : (u.anim || 'idle'), aT = u.animT || 0;
    var dt = st.lastT < 0 ? 0 : clamp(t - st.lastT, 0, 0.05);
    st.lastT = t;
    // run phase + cloth spring
    var vx = u.vx || 0, vy = u.vy || 0, sp = sqrt(vx * vx + vy * vy), sf = min(1, sp / 230);
    if (anim === 'run') st.ph += dt * max(sp, 80) * TAU / (cfg.stride * 7.2);
    targetPose(TP, u, cls, cfg, st, t);
    if (!st.init) { copyPose(TP, P); copyPose(TP, st.from); st.init = true; st.anim = anim; st.animT = aT; st.lastHipX = TP.hipX; }
    if (anim !== st.anim || aT < st.animT - 0.04) {
      copyPose(P, st.from); st.bt = t; st.anim = anim;
      st.bl = anim === 'attack' ? 0.07 : anim === 'hit' ? 0.05 : anim === 'dead' ? 0.1 : 0.15;
    }
    st.animT = aT;
    k = (t - st.bt) / st.bl;
    if (k >= 1 || k < 0) copyPose(TP, P);
    else { k = sm(k); var F = st.from; for (i = 0; i < KEYS.length; i++) { var key = KEYS[i]; P[key] = F[key] + (TP[key] - F[key]) * k; } P.x2 = TP.x2 > 0.5 && F.x2 > 0.5 ? TP.x2 : P.x2; }
    var bodyV = dt > 0 ? (P.hipX - st.lastHipX) / dt : 0; st.lastHipX = P.hipX;
    var targ = clamp((vx * dir) * 0.0031 + bodyV * 0.006 + P.lean * 0.25 - P.fall * 0.5, -1.15, 1.15) + (anim === 'run' ? 0.06 * sin(st.ph * 2) : 0);
    if (dt > 0) { st.cv += ((targ - st.ca) * 70 - st.cv * 9) * dt; st.ca += st.cv * dt; st.ca = clamp(st.ca, -1.3, 1.3); st.wp += dt * (2.2 + 7 * sf); }
    else if (st.wp === 0) { st.ca = targ; st.wp = st.seed; }
    st.wav = 0.06 + 0.13 * sf + min(0.1, abs(st.cv) * 0.03);

    skel(P, cfg, cls);
    // palette
    var fl = u.flash > 0 ? min(4, Math.round(u.flash * 4)) : 0, dead = anim === 'dead';
    var deadK = dead ? sm(aT / 0.5) : 0;
    var PL = getPal(cls, u.team, dead && deadK > 0.5 ? 5 : fl);
    c = ctx; LX = -dir; HI = s >= 1.8; OC = PL.ol; OL = 1.5 / sqrt(max(0.6, s)); BA = alphaBase; TT = t;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    // ground shadow
    if (!noShadow) {
      var sw = cfg.shadow * (1 + P.fall * 0.9), shx = P.hipX * 0.6 - P.fall * 26;
      ctx.globalAlpha = alphaBase * 0.8;
      ctx.drawImage(getShadow(), shx - sw, -sw * 0.3 + 1, sw * 2, sw * 0.6);
      ctx.globalAlpha = alphaBase;
    }
    var gcol = (u.cast && G.ABILITIES && G.ABILITIES[u.cast.ab] && G.ABILITIES[u.cast.ab].color) || (cls === 'arcanist' ? PAL.arcanist.crystal : cls === 'ranger' ? '#ffe9b0' : '#ffffff');
    WEAP = !(P.fall > 0.001);
    if (!WEAP) {
      droppedWeapons(cls, P, PL, st, t, sm(P.fall));
      ctx.save();
      ctx.translate(-P.fall * 5, -P.fall * (cfg.sw + 2.5));
      ctx.rotate(-P.fall * 1.5);
      DRAWERS[cls](P, cfg, PL, st, t, gcol);
      ctx.restore();
    } else DRAWERS[cls](P, cfg, PL, st, t, gcol);
  }

  /* ------------------------------------------------------------------ public API */
  var off = null, offCtx = null;
  function draw(ctx, u, t, opts) {
    if (!u) return;
    var cls = CFG[u.cls] ? u.cls : (u.cls === 'blightcaller' || u.cls === 'grovekeeper' ? 'arcanist' : 'vanguard'), s = u.scale > 0 ? u.scale : 1, dir = u.dir === -1 ? -1 : 1;   // blightcaller has no 2D body rig: robed-caster stand-in
    var alpha = opts && typeof opts.alpha === 'number' ? clamp(opts.alpha, 0, 1) : 1;
    if (alpha <= 0.003) return;
    t = t || 0;
    ctx.save();
    if (alpha < 0.995 && ctx.getTransform) {
      // composite through an offscreen sprite so overlapping parts do not show through each other
      var m = ctx.getTransform(), ps = sqrt(m.a * m.a + m.b * m.b) || 1;
      var bw = 230 * s, bh = 190 * s, q = min(1, 900 / (bw * ps)), pw = Math.ceil(bw * ps * q), phh = Math.ceil(bh * ps * q);
      if (!off) { off = mkCanvas(pw, phh); offCtx = off.getContext('2d'); }
      if (off.width < pw || off.height < phh) { off.width = max(off.width, pw); off.height = max(off.height, phh); }
      offCtx.setTransform(1, 0, 0, 1, 0, 0); offCtx.globalAlpha = 1; offCtx.globalCompositeOperation = 'source-over';
      offCtx.clearRect(0, 0, pw, phh);
      var sc = ps * q * s;
      offCtx.setTransform(sc * dir, 0, 0, sc, pw * 0.5, phh * (140 / 190));
      offCtx.save(); render(offCtx, u, cls, t, s, 1, false); offCtx.restore();
      ctx.globalAlpha *= alpha;
      ctx.drawImage(off, 0, 0, pw, phh, u.x - bw * 0.5, u.y - bh * (140 / 190), bw, bh);
    } else {
      var ga = ctx.globalAlpha * alpha;
      ctx.globalAlpha = ga;
      ctx.translate(u.x, u.y); ctx.scale(dir * s, s);
      render(ctx, u, cls, t, s, ga, false);
    }
    ctx.restore();
  }

  var PU = {};
  function rrect(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r); ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  }
  // dedicated bust for the Blightcaller (3D-only class): drawn in a 100×100 box
  function bustBlightcaller(ctx, t) {
    var c = ctx, i, sx, fl = 0.5 + 0.5 * sin(t * 5.3), bob = sin(t * 1.7) * 0.6, OLC = '#07050c';
    function poly(pts, fill, lw) {
      c.beginPath(); c.moveTo(pts[0], pts[1]); for (var j = 2; j < pts.length; j += 2) c.lineTo(pts[j], pts[j + 1]); c.closePath();
      c.fillStyle = fill; c.fill(); if (lw !== 0) { c.lineWidth = lw || 1.6; c.strokeStyle = OLC; c.stroke(); }
    }
    c.lineJoin = 'round'; c.lineCap = 'round';
    // soul-flame staff behind the shoulder
    c.save(); c.translate(84, 30);
    var gr = c.createRadialGradient(0, 0, 1, 0, 0, 20 + fl * 3);
    gr.addColorStop(0, 'rgba(170,255,90,0.75)'); gr.addColorStop(0.4, 'rgba(120,230,60,0.28)'); gr.addColorStop(1, 'rgba(120,230,60,0)');
    c.fillStyle = gr; c.fillRect(-26, -26, 52, 52);
    c.strokeStyle = '#2a1c18'; c.lineWidth = 3.6; c.beginPath(); c.moveTo(0, 11); c.quadraticCurveTo(-4, 40, 3, 75); c.stroke();
    c.beginPath(); c.moveTo(0, -13 - fl * 3); c.quadraticCurveTo(7, -3, 4.5, 4); c.quadraticCurveTo(0, 9, -4.5, 4); c.quadraticCurveTo(-7, -3, 0, -13 - fl * 3); c.fillStyle = '#7fe33a'; c.fill();
    c.beginPath(); c.moveTo(0, -6 - fl * 2); c.quadraticCurveTo(3.4, 0, 2, 3.5); c.quadraticCurveTo(0, 6, -2, 3.5); c.quadraticCurveTo(-3.4, 0, 0, -6 - fl * 2); c.fillStyle = '#e4ffc0'; c.fill();
    c.strokeStyle = '#565866'; c.lineWidth = 1.5;
    for (i = -1; i <= 1; i++) { c.beginPath(); c.moveTo(i * 2, 10); c.quadraticCurveTo(i * 12, 0, 0, -17); c.stroke(); }
    c.beginPath(); c.ellipse(0, 0, 8.2, 2.2, 0, 0, TAU); c.stroke();
    c.strokeStyle = '#cfc5a6'; c.lineWidth = 2.2; c.beginPath(); c.moveTo(-3, 11); c.quadraticCurveTo(-15, 8, -12, -6); c.stroke();
    c.restore();
    c.translate(0, bob);
    // spiked collar
    poly([14, 78, 13, 34, 20, 44, 24, 24, 30, 40, 36, 20, 41, 38, 59, 38, 64, 20, 70, 40, 76, 24, 80, 44, 87, 34, 86, 78], '#241341');
    c.strokeStyle = '#8fd645'; c.lineWidth = 1.3; c.beginPath(); c.moveTo(17, 46); c.lineTo(17, 76); c.moveTo(83, 46); c.lineTo(83, 76); c.stroke();
    // shoulders / mantle
    poly([2, 104, 6, 84, 20, 74, 38, 70, 62, 70, 80, 74, 94, 84, 98, 104], '#1b1626');
    poly([10, 88, 22, 76, 38, 71, 50, 80, 62, 71, 78, 76, 90, 88, 84, 96, 78, 90, 72, 97, 64, 90, 57, 96, 50, 90, 43, 96, 36, 90, 28, 97, 22, 90, 16, 96], '#4a2a7c');
    c.strokeStyle = '#9be24a'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(14, 86); c.lineTo(24, 78.5); c.lineTo(38, 74); c.lineTo(50, 83); c.lineTo(62, 74); c.lineTo(76, 78.5); c.lineTo(86, 86); c.stroke();
    poly([50, 83.5, 54, 89, 50, 95, 46, 89], '#9be24a', 1.2);
    for (sx = -1; sx <= 1; sx += 2) poly([50 + sx * 40, 84, 50 + sx * 47, 66, 50 + sx * 34, 79], '#d8ceb0', 1.3);
    // cowl
    poly([27, 74, 24, 50, 29, 30, 40, 19, 50, 16, 60, 19, 71, 30, 76, 50, 73, 74, 62, 80, 38, 80], '#15111d');
    poly([33, 72, 31, 50, 35, 34, 43, 26, 50, 24, 57, 26, 65, 34, 69, 50, 67, 72, 58, 77, 42, 77], '#050308', 0);
    c.strokeStyle = '#5f9a2c'; c.lineWidth = 1.4; c.beginPath(); c.moveTo(33, 72); c.lineTo(31, 50); c.lineTo(35, 34); c.lineTo(43, 26); c.lineTo(50, 24); c.lineTo(57, 26); c.lineTo(65, 34); c.lineTo(69, 50); c.lineTo(67, 72); c.stroke();
    // gaunt jaw under the mask
    poly([40, 58, 60, 58, 58, 70, 53, 76, 47, 76, 42, 70], '#a8a396', 1.3);
    c.strokeStyle = '#3a2c30'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(45.5, 69.5); c.lineTo(54.5, 69.5); c.stroke();
    // horns
    for (sx = -1; sx <= 1; sx += 2) {
      c.beginPath(); c.moveTo(50 + sx * 12, 36); c.quadraticCurveTo(50 + sx * 30, 36, 50 + sx * 33, 6);
      c.quadraticCurveTo(50 + sx * 24, 24, 50 + sx * 13, 28); c.closePath();
      c.fillStyle = '#d8ceb0'; c.fill(); c.lineWidth = 1.6; c.strokeStyle = OLC; c.stroke();
      c.strokeStyle = '#8f8263'; c.lineWidth = 1; c.beginPath(); c.moveTo(50 + sx * 20, 33); c.lineTo(50 + sx * 21, 28); c.moveTo(50 + sx * 26, 28); c.lineTo(50 + sx * 26.5, 22); c.stroke();
    }
    // bone half-mask
    poly([36, 36, 42, 30, 50, 28, 58, 30, 64, 36, 65, 50, 61, 60, 56, 62, 54, 67, 52, 62, 50, 66, 48, 62, 46, 67, 44, 62, 39, 60, 35, 50], '#ddd3b6');
    poly([58, 30, 64, 36, 65, 50, 61, 60, 58, 61, 60, 46], '#b3a887', 0);
    poly([50, 47, 52.4, 57, 47.6, 57], '#3a3028', 0);
    for (sx = -1; sx <= 1; sx += 2) {
      poly([50 + sx * 4, 44, 50 + sx * 13, 40, 50 + sx * 13.5, 48, 50 + sx * 6, 51], '#07050a', 0);
      c.save(); c.translate(50 + sx * 9, 45.6);
      gr = c.createRadialGradient(0, 0, 0.3, 0, 0, 7 + fl);
      gr.addColorStop(0, 'rgba(190,255,110,0.95)'); gr.addColorStop(0.35, 'rgba(130,240,60,0.5)'); gr.addColorStop(1, 'rgba(130,240,60,0)');
      c.fillStyle = gr; c.fillRect(-9, -9, 18, 18);
      c.fillStyle = '#eaffc8'; c.beginPath(); c.ellipse(0, 0, 2.6, 1.5, -sx * 0.25, 0, TAU); c.fill();
      c.restore();
      c.strokeStyle = OLC; c.lineWidth = 1.5; c.beginPath(); c.moveTo(50 + sx * 3, 41.5); c.lineTo(50 + sx * 14, 37); c.stroke();
    }
    c.strokeStyle = '#8f8263'; c.lineWidth = 1; c.beginPath(); c.moveTo(50, 29); c.lineTo(50, 40); c.stroke();
  }
  /* Grovekeeper bust (100×100 space): antlered bark-and-moss hood, open face with leaf-paint, leaf mantle, staff lantern behind the shoulder */
  function bustGrovekeeper(ctx, t) {
    var c = ctx, i, sx, fl = 0.5 + 0.5 * sin(t * 2.1), bob = sin(t * 1.5) * 0.5, OLC = '#120c06';
    function poly(pts, fill, lw) {
      c.beginPath(); c.moveTo(pts[0], pts[1]); for (var j = 2; j < pts.length; j += 2) c.lineTo(pts[j], pts[j + 1]); c.closePath();
      c.fillStyle = fill; c.fill(); if (lw !== 0) { c.lineWidth = lw || 1.6; c.strokeStyle = OLC; c.stroke(); }
    }
    function leaf(x, y, len, w, ang, fill, rib) {
      c.save(); c.translate(x, y); c.rotate(ang);
      c.beginPath(); c.moveTo(0, 0); c.bezierCurveTo(len * 0.25, -w, len * 0.75, -w * 0.8, len, 0); c.bezierCurveTo(len * 0.75, w * 0.8, len * 0.25, w, 0, 0); c.closePath();
      c.fillStyle = fill; c.fill(); c.lineWidth = 1.3; c.strokeStyle = OLC; c.stroke();
      c.beginPath(); c.moveTo(len * 0.12, 0); c.lineTo(len * 0.86, 0); c.lineWidth = 0.8; c.strokeStyle = rib || 'rgba(20,50,16,0.6)'; c.stroke();
      c.restore();
    }
    function bone(pts, w) {
      c.beginPath(); c.moveTo(pts[0], pts[1]); for (var j = 2; j < pts.length; j += 4) c.quadraticCurveTo(pts[j], pts[j + 1], pts[j + 2], pts[j + 3]);
      c.lineWidth = w + 2.2; c.strokeStyle = OLC; c.stroke(); c.lineWidth = w; c.strokeStyle = '#e2d6b6'; c.stroke();
      c.lineWidth = Math.max(0.6, w * 0.3); c.strokeStyle = 'rgba(255,252,236,0.75)'; c.stroke();
    }
    c.lineJoin = 'round'; c.lineCap = 'round';
    // staff with a crooked top and the hanging amber lantern
    c.save(); c.translate(86, 30);
    var gr = c.createRadialGradient(-7, 4, 1, -7, 4, 19 + fl * 3);
    gr.addColorStop(0, 'rgba(255,214,120,0.8)'); gr.addColorStop(0.4, 'rgba(255,170,60,0.3)'); gr.addColorStop(1, 'rgba(255,170,60,0)');
    c.fillStyle = gr; c.fillRect(-32, -22, 50, 52);
    c.beginPath(); c.moveTo(4, 76); c.quadraticCurveTo(-1, 40, 3, 8); c.quadraticCurveTo(4, -12, -4, -13); c.quadraticCurveTo(-8, -12, -7, -6);
    c.strokeStyle = OLC; c.lineWidth = 5.4; c.stroke(); c.strokeStyle = '#6a4e36'; c.lineWidth = 3.4; c.stroke();
    c.strokeStyle = '#8e6c48'; c.lineWidth = 1; c.beginPath(); c.moveTo(2.4, 70); c.quadraticCurveTo(-1.6, 40, 2, 10); c.stroke();
    c.strokeStyle = OLC; c.lineWidth = 1; c.beginPath(); c.moveTo(-7, -6); c.lineTo(-7, -2); c.stroke();
    c.beginPath(); c.moveTo(-7, -2.5); c.bezierCurveTo(-13, 0, -13, 9, -7, 11.5); c.bezierCurveTo(-1, 9, -1, 0, -7, -2.5); c.closePath();
    c.fillStyle = '#ffb23e'; c.fill(); c.lineWidth = 1.3; c.strokeStyle = OLC; c.stroke();
    c.beginPath(); c.ellipse(-7, 4.6, 2.4, 3.4 + fl * 0.5, 0, 0, TAU); c.fillStyle = '#fff2c4'; c.fill();
    c.beginPath(); c.moveTo(-10.4, -1.2); c.lineTo(-3.6, -1.2); c.lineWidth = 2; c.strokeStyle = '#33241a'; c.stroke();
    leaf(1, -9, 8, 2.6, -1.1, '#7cc552'); leaf(3, -4, 7, 2.4, -0.4, '#5fae4a'); leaf(-2, -13, 6.5, 2.2, -2.0, '#d9b25f', 'rgba(110,60,16,0.6)');
    c.restore();
    c.translate(0, bob);
    // antlers
    for (sx = -1; sx <= 1; sx += 2) {
      c.save(); c.translate(50, 0); c.scale(sx, 1);
      bone([13, 27, 22, 22, 25, 12, 26, 5, 22, 0], 3.2);
      bone([20, 21, 30, 19, 33, 10], 2.3); bone([25, 12, 31, 8, 30, 1], 1.9); bone([15, 25, 14, 17, 18, 12], 2.0);
      c.restore();
    }
    // shoulders: hide, bark pauldrons, leaf mantle
    poly([0, 104, 4, 86, 18, 76, 38, 72, 62, 72, 82, 76, 96, 86, 100, 104], '#5c452c');
    for (sx = -1; sx <= 1; sx += 2) {
      c.beginPath(); c.ellipse(50 + sx * 36, 84, 15, 10, sx * 0.3, PI, TAU); c.lineTo(50 + sx * 36 + 15, 96); c.lineTo(50 + sx * 36 - 15, 96); c.closePath();
      c.fillStyle = '#6a4e36'; c.fill(); c.lineWidth = 1.6; c.strokeStyle = OLC; c.stroke();
      c.strokeStyle = '#8e6c48'; c.lineWidth = 1.2; for (i = -1; i <= 1; i++) { c.beginPath(); c.moveTo(50 + sx * 36 + i * 6, 76.5 + abs(i) * 2); c.lineTo(50 + sx * 36 + i * 7, 94); c.stroke(); }
      c.beginPath(); c.arc(50 + sx * 41, 76.5, 2.6, PI, TAU); c.closePath(); c.fillStyle = '#d9552f'; c.fill(); c.lineWidth = 1; c.strokeStyle = OLC; c.stroke();
    }
    var LCOL = ['#2f6b2c', '#5fae4a', '#3f8a38', '#7cc552', '#d9b25f', '#5fae4a', '#2f6b2c', '#7cc552', '#3f8a38'];
    for (i = 0; i < 9; i++) leaf(50 + (i - 4) * 8.6, 76 + abs(i - 4) * 0.9, 20 - abs(i - 4) * 0.8, 6.2, PI / 2 + (i - 4) * -0.2, LCOL[i], LCOL[i] === '#d9b25f' ? 'rgba(110,60,16,0.6)' : null);
    for (i = 0; i < 7; i++) leaf(50 + (i - 3) * 7, 73 + abs(i - 3) * 0.6, 12, 4.6, PI / 2 + (i - 3) * -0.24, ['#7cc552', '#5fae4a', '#9ad15a', '#5fae4a', '#9ad15a', '#d9b25f', '#7cc552'][i]);
    // hood: bark shell, dark lining, moss rim and cap
    poly([26, 76, 22, 52, 27, 31, 38, 20, 50, 17, 62, 20, 73, 31, 78, 52, 74, 76, 62, 81, 38, 81], '#5b4330');
    c.strokeStyle = '#33241a'; c.lineWidth = 1.2;
    for (i = -1; i <= 1; i += 2) { c.beginPath(); c.moveTo(50 + i * 21, 34); c.quadraticCurveTo(50 + i * 25.5, 52, 50 + i * 23, 72); c.stroke(); c.beginPath(); c.moveTo(50 + i * 12, 20.5); c.quadraticCurveTo(50 + i * 17, 24, 50 + i * 19, 30); c.stroke(); }
    c.beginPath(); c.moveTo(29, 31); c.quadraticCurveTo(37, 15, 50, 15.5); c.quadraticCurveTo(63, 15, 71, 31); c.quadraticCurveTo(60, 23, 50, 23.5); c.quadraticCurveTo(40, 23, 29, 31); c.closePath();
    c.fillStyle = '#5f8a3a'; c.fill(); c.lineWidth = 1.4; c.strokeStyle = OLC; c.stroke();
    poly([33, 73, 31, 51, 35, 35, 43, 27, 50, 25, 57, 27, 65, 35, 69, 51, 67, 73, 58, 78, 42, 78], '#150e08', 0);
    c.strokeStyle = '#6f9c42'; c.lineWidth = 2.6; c.beginPath(); c.moveTo(33, 73); c.lineTo(31, 51); c.lineTo(35, 35); c.lineTo(43, 27); c.lineTo(50, 25); c.lineTo(57, 27); c.lineTo(65, 35); c.lineTo(69, 51); c.lineTo(67, 73); c.stroke();
    c.fillStyle = '#93c552'; for (i = 0; i < 6; i++) { c.beginPath(); c.arc(36 + i * 5.6, 26.6 - sin(i / 5 * PI) * 5.2, 1.5, 0, TAU); c.fill(); }
    // face
    poly([38, 44, 39, 60, 43, 70, 50, 75, 57, 70, 61, 60, 62, 44, 57, 35, 43, 35], '#d9a274', 1.4);
    c.fillStyle = 'rgba(120,70,40,0.35)'; c.beginPath(); c.moveTo(57, 36); c.lineTo(62, 44); c.lineTo(61, 60); c.lineTo(57, 70); c.lineTo(50, 75); c.lineTo(53, 66); c.lineTo(56, 52); c.closePath(); c.fill();
    c.fillStyle = 'rgba(20,12,6,0.4)'; c.beginPath(); c.moveTo(38, 44); c.lineTo(43, 35); c.lineTo(57, 35); c.lineTo(62, 44); c.lineTo(50, 40.5); c.closePath(); c.fill();
    for (sx = -1; sx <= 1; sx += 2) {
      c.beginPath(); c.ellipse(50 + sx * 5.6, 49.5, 2.9, 1.9, 0, 0, TAU); c.fillStyle = '#f3efe6'; c.fill(); c.lineWidth = 0.9; c.strokeStyle = OLC; c.stroke();
      c.beginPath(); c.arc(50 + sx * 5.4, 49.6, 1.6, 0, TAU); c.fillStyle = '#58b648'; c.fill(); c.beginPath(); c.arc(50 + sx * 5.4, 49.6, 0.7, 0, TAU); c.fillStyle = '#0c0c14'; c.fill();
      c.strokeStyle = '#4a321e'; c.lineWidth = 1.7; c.beginPath(); c.moveTo(50 + sx * 2.4, 46.2); c.quadraticCurveTo(50 + sx * 6, 44.2, 50 + sx * 9.4, 46); c.stroke();
      c.strokeStyle = '#5fae4a'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(50 + sx * 4.2, 55.6); c.lineTo(50 + sx * 9.4, 54.2); c.stroke();
      c.strokeStyle = '#9ad15a'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(50 + sx * 5.2, 58.4); c.lineTo(50 + sx * 9, 57.4); c.stroke();
    }
    c.strokeStyle = 'rgba(110,62,36,0.9)'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(50.4, 50); c.lineTo(51.6, 58.4); c.lineTo(48.8, 59.2); c.stroke();
    c.strokeStyle = '#8a4a3a'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(46, 64.6); c.quadraticCurveTo(50, 66.2, 54, 64.6); c.stroke();
    // antler roots over the hood, charm
    for (sx = -1; sx <= 1; sx += 2) { c.beginPath(); c.ellipse(50 + sx * 14, 26.6, 3.4, 2.4, sx * 0.6, 0, TAU); c.fillStyle = '#5f8a3a'; c.fill(); c.lineWidth = 1.1; c.strokeStyle = OLC; c.stroke(); }
    c.strokeStyle = '#b9a070'; c.lineWidth = 0.8; c.beginPath(); c.moveTo(82.4, 11); c.lineTo(82.4, 19); c.stroke();
    c.beginPath(); c.moveTo(82.4, 18); c.lineTo(84.4, 21.5); c.lineTo(82.4, 25); c.lineTo(80.4, 21.5); c.closePath(); c.fillStyle = '#ffb23e'; c.fill(); c.lineWidth = 0.9; c.strokeStyle = OLC; c.stroke();
  }
  var BUSTS = { blightcaller: bustBlightcaller, grovekeeper: bustGrovekeeper };   // classes painted as a dedicated bust (no 2D body rig)
  function drawPortrait(ctx, cls, x, y, size, t) {
    if (BUSTS[cls]) {
      t = t || 0;
      ctx.save();
      rrect(ctx, x, y, size, size, size * 0.12); ctx.clip();
      ctx.drawImage(getBackdrop(cls), x, y, size, size);
      ctx.translate(x, y); ctx.scale(size / 100, size / 100);
      BUSTS[cls](ctx, t);
      ctx.restore();
      portraitFrame(ctx, cls, x, y, size);
      return;
    }
    cls = CFG[cls] ? cls : 'vanguard'; t = t || 0;
    var cfg = CFG[cls], u = PU[cls] || (PU[cls] = { cls: cls, team: -1, x: 0, y: 0, dir: 1, anim: 'idle', animT: 0, vx: 0, vy: 0, flash: 0, alive: true, id: 3 });
    var k = size / cfg.pk, r = size * 0.12;
    var headY = -((cfg.lu + cfg.ll) * 0.975 + 3 - cfg.crouch + cfg.T * cos(cfg.lean) + cfg.nk + cfg.hr * 0.85), headX = sin(cfg.lean) * (cfg.T + cfg.hr);
    ctx.save();
    rrect(ctx, x, y, size, size, r); ctx.clip();
    ctx.drawImage(getBackdrop(cls), x, y, size, size);
    var ga = ctx.globalAlpha;
    ctx.translate(x + size * cfg.px - headX * k, y + size * cfg.py - headY * k); ctx.scale(k, k);
    render(ctx, u, cls, t, k, ga, true);
    ctx.restore();
    portraitFrame(ctx, cls, x, y, size);
  }
  function portraitFrame(ctx, cls, x, y, size) {
    var r = size * 0.12;
    ctx.save();
    var cc = G.CLASSES && G.CLASSES[cls] ? G.CLASSES[cls].color : '#888';
    var lw = max(1, size * 0.03);
    rrect(ctx, x + lw * 0.5, y + lw * 0.5, size - lw, size - lw, r); ctx.lineWidth = lw; ctx.strokeStyle = '#0a0b10'; ctx.stroke();
    rrect(ctx, x + lw, y + lw, size - lw * 2, size - lw * 2, r * 0.85); ctx.lineWidth = max(1, lw * 0.5); ctx.strokeStyle = cc; ctx.globalAlpha *= 0.85; ctx.stroke();
    ctx.restore();
  }

  G.Chars = { draw: draw, drawPortrait: drawPortrait };
})();
