/* 45-icons.js — procedurally painted ability icons, class crests and misc icons.
   G.Icons.draw(ctx, id, x, y, size) · G.Icons.canvas(id, size) · G.Icons.url(id, size)
   Every icon is painted once into an offscreen canvas in a 100x100 design space and cached. */
(function () {
  'use strict';
  var G = window.G = window.G || {};
  var TAU = Math.PI * 2, PI = Math.PI;
  var INK = 'rgba(14,9,6,0.92)';

  /* ------------------------------------------------------------------ colour helpers */
  function rgb(hex) {
    if (typeof hex !== 'string' || hex.charAt(0) !== '#') return [128, 128, 128];
    var h = hex.slice(1);
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var n = parseInt(h, 16);
    if (isNaN(n)) return [128, 128, 128];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function mix(a, b, t) {
    var A = rgb(a), B = rgb(b);
    var r = Math.round(A[0] + (B[0] - A[0]) * t), g = Math.round(A[1] + (B[1] - A[1]) * t), bl = Math.round(A[2] + (B[2] - A[2]) * t);
    return '#' + ((1 << 24) | (r << 16) | (g << 8) | bl).toString(16).slice(1);
  }
  function rgba(hex, a) { var c = rgb(hex); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; }
  function lg(c, x0, y0, x1, y1, stops) {
    var g = c.createLinearGradient(x0, y0, x1, y1);
    for (var i = 0; i < stops.length; i += 2) g.addColorStop(stops[i], stops[i + 1]);
    return g;
  }
  function rg(c, x, y, r0, r1, stops) {
    var g = c.createRadialGradient(x, y, r0, x, y, r1);
    for (var i = 0; i < stops.length; i += 2) g.addColorStop(stops[i], stops[i + 1]);
    return g;
  }
  var STEEL = [0, '#f7fafd', 0.45, '#c2ccd9', 0.55, '#8792a5', 1, '#4b5567'];
  var GOLD = [0, '#fff0b8', 0.45, '#e6b450', 1, '#8a5a1c'];
  var BONE = [0, '#fbf4e2', 0.6, '#d9cbaa', 1, '#8f8062'];
  function steel(c, x0, y0, x1, y1) { return lg(c, x0, y0, x1, y1, STEEL); }
  function gold(c, x0, y0, x1, y1) { return lg(c, x0, y0, x1, y1, GOLD); }

  /* ------------------------------------------------------------------ path / paint helpers */
  function poly(c, a) {
    c.beginPath(); c.moveTo(a[0], a[1]);
    for (var i = 2; i < a.length; i += 2) c.lineTo(a[i], a[i + 1]);
    c.closePath();
  }
  function line(c, a) {
    c.beginPath(); c.moveTo(a[0], a[1]);
    for (var i = 2; i < a.length; i += 2) c.lineTo(a[i], a[i + 1]);
  }
  function rr(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y); c.closePath();
  }
  /* outline the current path in dark ink, then fill it */
  function ink(c, fill, lw, col) {
    c.lineJoin = 'round'; c.lineCap = 'round';
    c.lineWidth = lw === undefined ? 3.4 : lw; c.strokeStyle = col || INK;
    if (c.lineWidth > 0) c.stroke();
    if (fill) { c.fillStyle = fill; c.fill(); }
  }
  /* stroke the current (open) path as an inked line: dark underlay + colour + optional highlight */
  function inkLine(c, col, w, o) {
    o = o || {};
    c.lineJoin = 'round'; c.lineCap = o.cap || 'round';
    c.lineWidth = w + (o.ink === undefined ? 3 : o.ink); c.strokeStyle = INK; c.stroke();
    c.lineWidth = w; c.strokeStyle = col; c.stroke();
    if (o.hi) { c.lineWidth = Math.max(0.7, w * 0.3); c.strokeStyle = o.hi; c.stroke(); }
  }
  function glow(c, x, y, r, col, a) {
    c.save(); c.globalCompositeOperation = 'lighter';
    c.fillStyle = rg(c, x, y, 0, r, [0, rgba(col, a === undefined ? 0.6 : a), 1, rgba(col, 0)]);
    c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); c.restore();
  }
  function local(c, x, y, ang, fn) { c.save(); c.translate(x, y); c.rotate(ang); fn(); c.restore(); }
  function burstPath(c, x, y, ro, ri, n, rot) {
    c.beginPath();
    for (var i = 0; i < n * 2; i++) {
      var a = (rot || 0) + i * PI / n, r = (i % 2) ? ri : ro;
      if (i === 0) c.moveTo(x + Math.cos(a) * r, y + Math.sin(a) * r); else c.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    c.closePath();
  }
  /* four-point twinkle */
  function sparkle(c, x, y, r, col, rot) {
    c.save(); c.translate(x, y); c.rotate(rot || 0);
    glow(c, 0, 0, r * 1.5, col || '#ffffff', 0.55);
    c.beginPath(); c.moveTo(0, -r);
    c.quadraticCurveTo(r * 0.12, -r * 0.12, r, 0); c.quadraticCurveTo(r * 0.12, r * 0.12, 0, r);
    c.quadraticCurveTo(-r * 0.12, r * 0.12, -r, 0); c.quadraticCurveTo(-r * 0.12, -r * 0.12, 0, -r);
    c.fillStyle = '#ffffff'; c.fill(); c.restore();
  }
  /* radiating wedge rays (soft, additive) */
  function rays(c, x, y, r0, r1, n, col, a, rot, wid) {
    c.save(); c.globalCompositeOperation = 'lighter';
    c.fillStyle = rg(c, x, y, r0, r1, [0, rgba(col, a), 1, rgba(col, 0)]);
    var w = (wid || 0.5) * PI / n;
    for (var i = 0; i < n; i++) {
      var an = (rot || 0) + i * TAU / n, rr1 = (i % 2) ? r1 * 0.72 : r1;
      c.beginPath();
      c.moveTo(x + Math.cos(an - w) * r0, y + Math.sin(an - w) * r0);
      c.lineTo(x + Math.cos(an) * rr1, y + Math.sin(an) * rr1);
      c.lineTo(x + Math.cos(an + w) * r0, y + Math.sin(an + w) * r0);
      c.closePath(); c.fill();
    }
    c.restore();
  }
  /* solid spiky rays with ink (for suns) */
  function spikes(c, x, y, r0, r1, n, rot, short) {
    c.beginPath();
    var w = PI / n * 0.62;
    for (var i = 0; i < n; i++) {
      var an = (rot || 0) + i * TAU / n, R = (i % 2) ? r1 * (short || 0.7) : r1;
      c.moveTo(x + Math.cos(an - w) * r0, y + Math.sin(an - w) * r0);
      c.lineTo(x + Math.cos(an) * R, y + Math.sin(an) * R);
      c.lineTo(x + Math.cos(an + w) * r0, y + Math.sin(an + w) * r0);
      c.closePath();
    }
  }
  function dropPath(c, x, y, r) {   // teardrop, point up, round bottom centred at (x,y)
    c.beginPath(); c.moveTo(x, y - r * 2.3);
    c.bezierCurveTo(x + r * 0.35, y - r * 1.2, x + r, y - r * 0.6, x + r, y);
    c.arc(x, y, r, 0, PI);
    c.bezierCurveTo(x - r, y - r * 0.6, x - r * 0.35, y - r * 1.2, x, y - r * 2.3);
    c.closePath();
  }
  function drop(c, x, y, r, col) {
    dropPath(c, x, y, r); ink(c, lg(c, x - r, y - r, x + r, y + r, [0, mix(col, '#ffffff', 0.55), 0.5, col, 1, mix(col, '#000000', 0.45)]), Math.min(2.6, r * 0.9));
    c.beginPath(); c.arc(x - r * 0.35, y - r * 0.2, r * 0.25, 0, TAU); c.fillStyle = 'rgba(255,255,255,0.8)'; c.fill();
  }
  function cubic(p, n) {   // p = [x0,y0,x1,y1,x2,y2,x3,y3] → sampled points
    var out = [];
    for (var i = 0; i <= n; i++) {
      var t = i / n, u = 1 - t;
      out.push(u * u * u * p[0] + 3 * u * u * t * p[2] + 3 * u * t * t * p[4] + t * t * t * p[6],
               u * u * u * p[1] + 3 * u * u * t * p[3] + 3 * u * t * t * p[5] + t * t * t * p[7]);
    }
    return out;
  }
  /* tapered stroke through sampled points */
  function taper(c, pts, w0, w1, col) {
    var n = pts.length / 2;
    c.lineCap = 'round'; c.strokeStyle = col;
    for (var i = 0; i < n - 1; i++) {
      c.lineWidth = w0 + (w1 - w0) * (i / (n - 2 || 1));
      c.beginPath(); c.moveTo(pts[i * 2], pts[i * 2 + 1]); c.lineTo(pts[i * 2 + 2], pts[i * 2 + 3]); c.stroke();
    }
  }
  /* tapered swoosh: arc around (x,y) radius r from a0 sweeping `sw` rad; thick at the head (end) */
  function swoosh(c, x, y, r, a0, sw, thick) {
    var n = 40, i, t, a, ri;
    c.beginPath();
    for (i = 0; i <= n; i++) { t = i / n; a = a0 + sw * t; c.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
    for (i = n; i >= 0; i--) { t = i / n; a = a0 + sw * t; ri = r - thick * Math.pow(t, 1.3); c.lineTo(x + Math.cos(a) * ri, y + Math.sin(a) * ri); }
    c.closePath();
  }
  /* offscreen layer sharing the icon's transform (for erase / alpha tricks) */
  function layer(c, fn, alpha) {
    var cv = document.createElement('canvas'); cv.width = c.canvas.width; cv.height = c.canvas.height;
    var l = cv.getContext('2d'); var s = c.canvas.width / 100; l.scale(s, s);
    fn(l);
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = alpha === undefined ? 1 : alpha; c.drawImage(cv, 0, 0); c.restore();
  }

  /* ------------------------------------------------------------------ reusable props (drawn along +x in local space) */
  function sword(c, L, w, o) {
    o = o || {};
    var g = o.grip === undefined ? L * 0.2 : o.grip, gw = o.guard || w * 2.7, tl = o.tip || w * 1.5;
    poly(c, [g + 1, -w / 2, L - tl, -w / 2 * 0.82, L, 0, L - tl, w / 2 * 0.82, g + 1, w / 2]);
    ink(c, lg(c, 0, -w / 2, 0, w / 2, o.blade || [0, '#f8fbff', 0.47, '#c5cfdb', 0.53, '#7d889b', 1, '#4a5466']));
    c.beginPath(); c.moveTo(g + 3, 0); c.lineTo(L - tl, 0); c.strokeStyle = 'rgba(30,38,52,0.55)'; c.lineWidth = 0.9; c.stroke();
    c.beginPath(); c.moveTo(g + 4, -w * 0.3); c.lineTo(L - tl - 2, -w * 0.26); c.strokeStyle = 'rgba(255,255,255,0.85)'; c.lineWidth = 0.9; c.stroke();
    rr(c, 1, -w * 0.3, g, w * 0.6, 1.2); ink(c, lg(c, 0, -w * 0.3, 0, w * 0.3, [0, o.gripHi || '#8a5a34', 1, o.gripLo || '#3c2412']), 2.6);
    c.strokeStyle = 'rgba(0,0,0,0.45)'; c.lineWidth = 0.8;
    for (var i = 1; i < 4; i++) { c.beginPath(); c.moveTo(1 + g * i / 4, -w * 0.3); c.lineTo(1 + g * i / 4 + 1.5, w * 0.3); c.stroke(); }
    if (o.guardFn) o.guardFn(g, gw);
    else { rr(c, g - 1.6, -gw / 2, 4.6, gw, 1.6); ink(c, lg(c, 0, -gw / 2, 0, gw / 2, o.metal || GOLD), 2.6); }
    c.beginPath(); c.arc(0, 0, w * 0.46, 0, TAU); ink(c, rg(c, -w * 0.15, -w * 0.15, 0, w * 0.5, o.metal || GOLD), 2.6);
  }
  function arrow(c, L, o) {
    o = o || {};
    var w = o.w || 2.6, hl = o.head || 13, hw = o.hw || 10, fw = o.fw || 5.2, fl = o.fl || 15;
    c.lineCap = 'butt';
    c.beginPath(); c.moveTo(2, 0); c.lineTo(L - hl + 3, 0);
    c.lineWidth = w + 2.6; c.strokeStyle = INK; c.stroke();
    c.lineWidth = w; c.strokeStyle = lg(c, 0, -w / 2, 0, w / 2, [0, o.woodHi || '#e9c58c', 1, o.wood || '#8a5a2c']); c.stroke();
    if (!o.noFletch) {
      poly(c, [3, 0, -3, -fw, fl - 6, -fw, fl, 0, fl - 6, fw, -3, fw]);
      ink(c, lg(c, 0, -fw, 0, fw, [0, o.fletchHi || '#f3f0e6', 0.5, o.fletch || '#c8442b', 1, mix(o.fletch || '#c8442b', '#000000', 0.45)]), 2.4);
      c.strokeStyle = 'rgba(0,0,0,0.4)'; c.lineWidth = 0.7;
      for (var i = 0; i < 3; i++) { c.beginPath(); c.moveTo(1 + i * 4, -fw); c.lineTo(5 + i * 4, 0); c.lineTo(1 + i * 4, fw); c.stroke(); }
    }
    if (!o.noHead) {
      poly(c, [L, 0, L - hl, -hw / 2, L - hl + 3.5, 0, L - hl, hw / 2]);
      ink(c, lg(c, 0, -hw / 2, 0, hw / 2, o.headCol || STEEL), 2.6);
    }
  }
  function skull(c, x, y, s) {
    c.beginPath(); c.arc(x, y, s, PI * 0.8, PI * 0.2);
    c.lineTo(x + s * 0.56, y + s * 1.28); c.lineTo(x - s * 0.56, y + s * 1.28); c.closePath();
    ink(c, lg(c, x - s, y - s, x + s, y + s * 1.2, BONE));
    c.fillStyle = '#1a100a';
    c.beginPath(); c.ellipse(x - s * 0.42, y + s * 0.12, s * 0.27, s * 0.31, -0.2, 0, TAU); c.fill();
    c.beginPath(); c.ellipse(x + s * 0.42, y + s * 0.12, s * 0.27, s * 0.31, 0.2, 0, TAU); c.fill();
    poly(c, [x, y + s * 0.42, x + s * 0.14, y + s * 0.72, x - s * 0.14, y + s * 0.72]); c.fill();
    c.strokeStyle = '#1a100a'; c.lineWidth = Math.max(0.8, s * 0.09);
    for (var i = -1; i <= 1; i++) { c.beginPath(); c.moveTo(x + i * s * 0.26, y + s * 0.92); c.lineTo(x + i * s * 0.26, y + s * 1.28); c.stroke(); }
    c.beginPath(); c.arc(x - s * 0.35, y - s * 0.45, s * 0.3, PI, PI * 1.6); c.strokeStyle = 'rgba(255,255,255,0.7)'; c.lineWidth = s * 0.1; c.stroke();
  }
  function person(c, x, y, h) {   // standing robed silhouette, feet at (x,y)
    var r = h * 0.14;
    c.beginPath(); c.arc(x, y - h + r, r, 0, TAU);
    c.moveTo(x - h * 0.21, y - h * 0.66); c.quadraticCurveTo(x, y - h * 0.8, x + h * 0.21, y - h * 0.66);
    c.lineTo(x + h * 0.15, y - h * 0.3); c.lineTo(x + h * 0.25, y); c.lineTo(x - h * 0.25, y); c.lineTo(x - h * 0.15, y - h * 0.3);
    c.closePath();
  }
  function bust(c, x, y, s) {     // hooded head-and-shoulders silhouette
    c.beginPath(); c.moveTo(x + s * 0.06, y - s * 1.05);
    c.bezierCurveTo(x + s * 0.46, y - s * 0.95, x + s * 0.5, y - s * 0.45, x + s * 0.36, y - s * 0.2);
    c.bezierCurveTo(x + s * 0.8, y - s * 0.1, x + s * 0.95, y + s * 0.3, x + s * 0.98, y + s * 0.85);
    c.lineTo(x - s * 0.98, y + s * 0.85);
    c.bezierCurveTo(x - s * 0.95, y + s * 0.3, x - s * 0.8, y - s * 0.1, x - s * 0.36, y - s * 0.2);
    c.bezierCurveTo(x - s * 0.5, y - s * 0.45, x - s * 0.44, y - s * 0.92, x + s * 0.06, y - s * 1.05);
    c.closePath();
  }
  function chainLink(c, x, y, ang, len, wid, edge) {
    local(c, x, y, ang, function () {
      if (edge) { rr(c, -len / 2, -wid * 0.2, len, wid * 0.4, wid * 0.2); ink(c, steel(c, 0, -wid * 0.2, 0, wid * 0.2), 2.6); return; }
      rr(c, -len / 2, -wid / 2, len, wid, wid / 2);
      c.lineWidth = 7.4; c.strokeStyle = INK; c.stroke();
      c.lineWidth = 4.4; c.strokeStyle = steel(c, 0, -wid / 2, 0, wid / 2); c.stroke();
      rr(c, -len / 2 + 0.2, -wid / 2 - 0.9, len - 0.4, wid, wid / 2);
      c.lineWidth = 1; c.strokeStyle = 'rgba(255,255,255,0.75)'; c.stroke();
    });
  }
  function flame(c, x, y, len, w, ang, c0, c1) {   // teardrop flame tongue, base at (x,y) pointing along ang
    local(c, x, y, ang, function () {
      c.beginPath(); c.moveTo(len, 0);
      c.bezierCurveTo(len * 0.55, -w * 0.25, len * 0.5, -w, 0, -w * 0.55);
      c.bezierCurveTo(-w * 0.7, 0, -w * 0.3, w * 0.7, len * 0.15, w * 0.6);
      c.bezierCurveTo(len * 0.5, w * 0.7, len * 0.6, w * 0.15, len, 0);
      c.fillStyle = lg(c, 0, 0, len, 0, [0, c0, 1, c1]); c.fill();
    });
  }
  function heater(c, x, y, w, h) {   // heraldic heater-shield path, top-centre at (x,y)
    c.beginPath(); c.moveTo(x - w / 2, y + h * 0.04);
    c.quadraticCurveTo(x, y - h * 0.05, x + w / 2, y + h * 0.04);
    c.lineTo(x + w / 2, y + h * 0.45);
    c.bezierCurveTo(x + w / 2, y + h * 0.72, x + w * 0.22, y + h * 0.9, x, y + h);
    c.bezierCurveTo(x - w * 0.22, y + h * 0.9, x - w / 2, y + h * 0.72, x - w / 2, y + h * 0.45);
    c.closePath();
  }

  /* ------------------------------------------------------------------ background + frame */
  function paintBg(c, tint, seed) {
    c.fillStyle = rg(c, 50, 46, 4, 74, [0, mix(tint, '#000000', 0.34), 0.5, mix(tint, '#000000', 0.66), 1, mix(tint, '#000000', 0.9)]);
    c.fillRect(0, 0, 100, 100);
    // faint woven rays + grain for a painted feel
    c.save(); c.globalCompositeOperation = 'lighter';
    c.fillStyle = rgba(tint, 0.05);
    for (var i = 0; i < 14; i++) {
      var a = i * TAU / 14 + seed * 0.37;
      c.beginPath(); c.moveTo(50, 48); c.lineTo(50 + Math.cos(a) * 90, 48 + Math.sin(a) * 90);
      c.lineTo(50 + Math.cos(a + 0.2) * 90, 48 + Math.sin(a + 0.2) * 90); c.closePath(); c.fill();
    }
    var s = seed * 9301 + 49297;
    for (i = 0; i < 46; i++) {
      s = (s * 9301 + 49297) % 233280; var px = s / 233280 * 100;
      s = (s * 9301 + 49297) % 233280; var py = s / 233280 * 100;
      s = (s * 9301 + 49297) % 233280; var pr = 0.4 + s / 233280 * 1.1;
      c.fillStyle = rgba(tint, 0.07); c.beginPath(); c.arc(px, py, pr, 0, TAU); c.fill();
    }
    c.restore();
  }
  function paintFrame(c, tint) {
    // vignette
    c.fillStyle = rg(c, 50, 48, 34, 76, [0, 'rgba(0,0,0,0)', 1, 'rgba(0,0,0,0.62)']);
    c.fillRect(0, 0, 100, 100);
    // top gloss
    c.fillStyle = lg(c, 0, 0, 0, 46, [0, 'rgba(255,255,255,0.13)', 1, 'rgba(255,255,255,0)']);
    c.beginPath(); c.moveTo(0, 0); c.lineTo(100, 0); c.lineTo(100, 30); c.quadraticCurveTo(50, 46, 0, 30); c.closePath(); c.fill();
    // metallic rim in the school tint, inner bevel, dark border
    c.lineJoin = 'round';
    rr(c, 2.6, 2.6, 94.8, 94.8, 7.4); c.lineWidth = 2.6;
    c.strokeStyle = lg(c, 0, 0, 100, 100, [0, mix(tint, '#ffffff', 0.35), 0.45, mix(tint, '#000000', 0.35), 1, mix(tint, '#000000', 0.72)]); c.stroke();
    rr(c, 4.6, 4.6, 90.8, 90.8, 6); c.lineWidth = 1.1;
    c.strokeStyle = lg(c, 0, 0, 100, 100, [0, 'rgba(255,255,255,0.42)', 0.5, 'rgba(255,255,255,0.02)', 0.5, 'rgba(0,0,0,0.1)', 1, 'rgba(0,0,0,0.6)']); c.stroke();
    rr(c, 0.7, 0.7, 98.6, 98.6, 8.6); c.lineWidth = 1.6; c.strokeStyle = '#090604'; c.stroke();
  }

  /* ------------------------------------------------------------------ glyphs (100x100 design space, light from top-left) */
  var GLYPH = {};
  var TINT = {};   // optional per-icon accent blended into the school tint so same-school icons stay distinguishable

  /* ===== Vanguard ===== */
  TINT.rending_blow = '#b3261a';
  GLYPH.rending_blow = function (c) {
    glow(c, 46, 52, 46, '#ff2a14', 0.4);
    // blood-red slash crescent
    swoosh(c, 28, 100, 72, -PI * 0.64, PI * 0.56, 19);
    ink(c, lg(c, 6, 30, 96, 80, [0, '#7a0a08', 0.35, '#d81a12', 0.8, '#ff5a34', 1, '#ffd0b8']), 3);
    swoosh(c, 28, 100, 70.4, -PI * 0.5, PI * 0.42, 4.5); c.fillStyle = 'rgba(255,236,220,0.9)'; c.fill();
    // greatsword
    local(c, 83, 13, Math.atan2(72, -64), function () {
      sword(c, 95, 12, { grip: 17, guard: 30 });
      // blood on the blade tip
      c.beginPath(); c.moveTo(60, -5); c.lineTo(78, -4.6); c.lineTo(94, 0); c.lineTo(78, 4.6); c.lineTo(66, 5); c.quadraticCurveTo(70, 0, 60, -5); c.closePath();
      c.fillStyle = 'rgba(190,14,10,0.82)'; c.fill();
    });
    drop(c, 14, 92, 3.4, '#e01a12'); drop(c, 30, 90, 2.4, '#e01a12'); drop(c, 9, 76, 2, '#e01a12');
  };

  TINT.bull_rush = '#d8742c';
  GLYPH.bull_rush = function (c) {
    glow(c, 60, 52, 44, '#ffb04a', 0.3);
    // speed lines
    c.save(); c.lineCap = 'round';
    var ys = [26, 40, 54, 68, 82], xs = [10, 3, 8, 2, 12], xe = [34, 30, 28, 32, 40];
    for (var i = 0; i < 5; i++) {
      c.strokeStyle = lg(c, xs[i], 0, xe[i], 0, [0, 'rgba(255,240,210,0)', 1, 'rgba(255,240,210,0.95)']);
      c.lineWidth = i % 2 ? 2.2 : 3.2; c.beginPath(); c.moveTo(xs[i], ys[i]); c.lineTo(xe[i], ys[i]); c.stroke();
    }
    c.restore();
    // far horn
    c.beginPath(); c.moveTo(62, 32); c.quadraticCurveTo(74, 18, 96, 24); c.quadraticCurveTo(82, 27, 74, 38); c.closePath();
    ink(c, lg(c, 62, 34, 96, 22, [0, '#6f5d40', 1, '#cbb98e']), 3);
    // helm
    c.beginPath(); c.moveTo(34, 82); c.lineTo(30, 52); c.bezierCurveTo(30, 28, 56, 22, 70, 32);
    c.lineTo(82, 46); c.lineTo(86, 70); c.lineTo(70, 76); c.lineTo(64, 88); c.closePath();
    ink(c, lg(c, 32, 26, 80, 88, [0, '#eef2f7', 0.4, '#a7b1c0', 1, '#3f4858']));
    // crest ridge + trim
    c.beginPath(); c.moveTo(31, 50); c.bezierCurveTo(32, 30, 56, 24, 70, 33); c.strokeStyle = '#e9b44c'; c.lineWidth = 2.6; c.stroke();
    // eye slit
    poly(c, [56, 47, 82, 49, 83, 55, 58, 54]); c.fillStyle = '#120a06'; c.fill();
    glow(c, 72, 51.5, 7, '#ff5a1e', 0.9);
    c.beginPath(); c.arc(72, 51.5, 1.7, 0, TAU); c.fillStyle = '#ffd9a0'; c.fill();
    // breath slits
    c.strokeStyle = '#1a1210'; c.lineWidth = 1.5; c.lineCap = 'round';
    for (i = 0; i < 3; i++) { c.beginPath(); c.moveTo(70 + i * 4.4, 61); c.lineTo(69 + i * 4.4, 70); c.stroke(); }
    c.beginPath(); c.moveTo(54, 46); c.lineTo(52, 84); c.strokeStyle = 'rgba(20,24,34,0.55)'; c.lineWidth = 1.4; c.stroke();
    // near horn
    c.beginPath(); c.moveTo(39, 42); c.bezierCurveTo(30, 18, 54, 3, 90, 7); c.bezierCurveTo(68, 13, 56, 22, 53, 42); c.closePath();
    ink(c, lg(c, 40, 42, 86, 4, [0, '#a08a62', 0.45, '#efe2c2', 1, '#fffaf0']));
    c.strokeStyle = 'rgba(90,70,40,0.6)'; c.lineWidth = 1.1;
    c.beginPath(); c.moveTo(39, 30); c.lineTo(53, 33); c.moveTo(43, 20); c.lineTo(57, 25); c.moveTo(54, 11); c.lineTo(64, 18); c.stroke();
    poly(c, [36, 38, 56, 38, 57, 46, 37, 46]); ink(c, gold(c, 36, 38, 57, 46), 2.6);
  };

  TINT.crippling_sweep = '#8c93a8';
  GLYPH.crippling_sweep = function (c) {
    glow(c, 50, 50, 44, '#cfe2ff', 0.28);
    var head = PI * 1.62;
    swoosh(c, 50, 50, 40, head - PI * 1.7, PI * 1.7, 17);
    ink(c, rg(c, 50, 50, 20, 42, [0, '#5d6c88', 0.55, '#c9d6ea', 1, '#ffffff']), 3);
    swoosh(c, 50, 50, 38.6, head - PI * 1.3, PI * 1.3, 5); c.fillStyle = 'rgba(255,255,255,0.9)'; c.fill();
    // inner red speed trail
    swoosh(c, 50, 50, 22, head - PI * 1.1, PI * 1.1, 5); c.fillStyle = 'rgba(214,52,34,0.85)'; c.fill();
    // spinning blade, tip leading the arc
    local(c, 50, 50, head, function () {
      c.translate(-17, 0); sword(c, 59, 11, { grip: 11, guard: 25 });
    });
    sparkle(c, 50 + Math.cos(head) * 41, 50 + Math.sin(head) * 41, 7, '#ffffff');
  };

  TINT.executioners_arc = '#7a1412';
  GLYPH.executioners_arc = function (c) {
    glow(c, 40, 40, 44, '#ff2010', 0.34);
    // blood-red sweep trail behind the axe head
    swoosh(c, 62, 70, 62, PI * 1.02, PI * 0.44, 15);
    c.fillStyle = lg(c, 0, 60, 60, 8, [0, 'rgba(255,60,30,0)', 1, 'rgba(255,70,36,0.85)']); c.fill();
    local(c, 20, 90, Math.atan2(-72, 56), function () {
      var L = 90;
      rr(c, 0, -2.6, L, 5.2, 2); ink(c, lg(c, 0, -2.6, 0, 2.6, [0, '#9a6a3c', 1, '#3e2614']), 2.8);
      c.strokeStyle = 'rgba(0,0,0,0.4)'; c.lineWidth = 0.9;
      for (var i = 0; i < 4; i++) { c.beginPath(); c.moveTo(6 + i * 5, -2.6); c.lineTo(8 + i * 5, 2.6); c.stroke(); }
      // crescent axe head
      c.beginPath(); c.moveTo(L - 28, -2);
      c.quadraticCurveTo(L - 30, -15, L - 47, -27);
      c.quadraticCurveTo(L - 16, -44, L + 7, -22);
      c.quadraticCurveTo(L - 8, -14, L - 8, -2); c.closePath();
      ink(c, lg(c, L - 20, -2, L - 22, -40, [0, '#4a5364', 0.45, '#9aa5b6', 0.8, '#eef3f9', 1, '#ffffff']));
      c.beginPath(); c.moveTo(L - 42, -27.5); c.quadraticCurveTo(L - 16, -39, L + 2.5, -22);
      c.strokeStyle = 'rgba(214,30,20,0.9)'; c.lineWidth = 2.6; c.stroke();
      c.beginPath(); c.moveTo(L - 28, -8); c.quadraticCurveTo(L - 18, -16, L - 9, -8); c.strokeStyle = 'rgba(20,26,38,0.5)'; c.lineWidth = 1.2; c.stroke();
      rr(c, L - 30, -4.2, 24, 8.4, 2); ink(c, gold(c, 0, -4, 0, 4), 2.4);
      poly(c, [L, -3, L + 8, 0, L, 3]); ink(c, steel(c, 0, -3, 0, 3), 2.4);
    });
    skull(c, 67, 62, 15.5);
  };

  TINT.skullcrack = '#d9a23a';
  GLYPH.skullcrack = function (c) {
    glow(c, 36, 64, 44, '#ffd24a', 0.5);
    // cracks radiating from the impact
    c.lineJoin = 'miter'; c.lineCap = 'round';
    var cr = [[36, 64, 24, 70, 20, 62, 6, 70], [36, 64, 34, 80, 42, 84, 38, 96], [36, 64, 22, 52, 24, 44, 10, 36], [36, 64, 52, 76, 62, 72, 72, 86], [36, 64, 30, 46, 38, 38, 32, 26]];
    for (var i = 0; i < cr.length; i++) { line(c, cr[i]); c.strokeStyle = '#0c0705'; c.lineWidth = 3.4; c.stroke(); c.strokeStyle = '#ffe9a0'; c.lineWidth = 1; c.stroke(); }
    burstPath(c, 36, 64, 27, 11, 9, 0.3); ink(c, rg(c, 36, 64, 2, 27, [0, '#ffffff', 0.35, '#fff0a0', 0.75, '#ffab2e', 1, '#e0601a']), 3);
    burstPath(c, 36, 64, 15, 6, 9, 0.65); c.fillStyle = '#ffffff'; c.fill();
    // the sword, pommel-first
    local(c, 38, 62, Math.atan2(-56, 54), function () {
      sword(c, 96, 12, { grip: 26, guard: 34 });
      c.beginPath(); c.arc(0, 0, 8, 0, TAU); ink(c, rg(c, -2.5, -2.5, 0, 9, GOLD), 3);
      c.beginPath(); c.arc(0, 0, 3.4, 0, TAU); c.fillStyle = '#b3261a'; c.fill();
      c.beginPath(); c.arc(-1, -1, 1.2, 0, TAU); c.fillStyle = 'rgba(255,255,255,0.8)'; c.fill();
    });
    sparkle(c, 15, 84, 4, '#fff2b0'); sparkle(c, 58, 90, 3.2, '#fff2b0');
  };

  TINT.iron_resolve = '#5f7fa8';
  GLYPH.iron_resolve = function (c) {
    glow(c, 50, 48, 46, '#9fc4ff', 0.3);
    heater(c, 50, 12, 62, 80); ink(c, lg(c, 20, 12, 80, 92, [0, '#59657a', 0.5, '#343d4e', 1, '#1b212c']), 3.6);
    heater(c, 50, 17.5, 51, 68); ink(c, lg(c, 24, 16, 78, 86, [0, '#f4f8fc', 0.35, '#b5c0cf', 0.7, '#7b879a', 1, '#4a5466']), 1.4, 'rgba(10,14,22,0.7)');
    // right half shading for a centre ridge
    c.save(); heater(c, 50, 17.5, 51, 68); c.clip();
    c.fillStyle = 'rgba(16,22,36,0.3)'; c.fillRect(50, 10, 40, 90);
    // gold band + chevron
    c.fillStyle = gold(c, 20, 30, 80, 44); poly(c, [20, 36, 50, 50, 80, 36, 80, 46, 50, 60, 20, 46]); ink(c, gold(c, 20, 34, 80, 60), 2);
    c.restore();
    c.beginPath(); c.moveTo(50, 18); c.lineTo(50, 84); c.strokeStyle = 'rgba(255,255,255,0.55)'; c.lineWidth = 1; c.stroke();
    // boss
    c.beginPath(); c.arc(50, 49, 8.5, 0, TAU); ink(c, rg(c, 47, 46, 1, 10, [0, '#ffffff', 0.5, '#aeb9c9', 1, '#4a5466']), 2.6);
    // rivets
    var rv = [[30, 25], [70, 25], [29, 52], [71, 52], [39, 70], [61, 70]];
    for (var i = 0; i < rv.length; i++) {
      c.beginPath(); c.arc(rv[i][0], rv[i][1], 2.1, 0, TAU); c.fillStyle = '#2b3342'; c.fill();
      c.beginPath(); c.arc(rv[i][0] - 0.5, rv[i][1] - 0.5, 1.1, 0, TAU); c.fillStyle = '#e8eef6'; c.fill();
    }
    sparkle(c, 31, 22, 8, '#ffffff');
  };

  /* ===== Arcanist ===== */
  GLYPH.ember_lance = function (c) {
    glow(c, 64, 36, 46, '#ff5a14', 0.5);
    local(c, 10, 92, Math.atan2(-76, 78), function () {
      var L = 108;
      // shaft
      rr(c, 0, -2, 60, 4, 1.5); ink(c, lg(c, 0, -2, 0, 2, [0, '#6a4a3a', 1, '#24140e']), 2.6);
      // flame comet
      c.save(); c.translate(-10, 0);
      c.beginPath(); c.moveTo(L + 2, 0);
      c.bezierCurveTo(L - 14, -8, L - 26, -20, L - 46, -14);
      c.bezierCurveTo(L - 40, -10, L - 52, -8, L - 70, -13);
      c.bezierCurveTo(L - 58, -4, L - 66, -1, L - 84, 0);
      c.bezierCurveTo(L - 66, 2, L - 60, 6, L - 74, 14);
      c.bezierCurveTo(L - 54, 9, L - 44, 12, L - 50, 18);
      c.bezierCurveTo(L - 28, 20, L - 14, 8, L + 2, 0); c.closePath();
      ink(c, lg(c, L - 84, 0, L, 0, [0, '#a81a08', 0.45, '#ff5a14', 0.8, '#ffb02e', 1, '#ffe27a']), 3);
      c.beginPath(); c.moveTo(L - 2, 0);
      c.bezierCurveTo(L - 16, -6, L - 26, -11, L - 40, -8);
      c.bezierCurveTo(L - 36, -4, L - 46, -2, L - 60, 0);
      c.bezierCurveTo(L - 46, 2, L - 40, 6, L - 44, 10);
      c.bezierCurveTo(L - 28, 12, L - 14, 6, L - 2, 0); c.closePath();
      c.fillStyle = lg(c, L - 60, 0, L, 0, [0, '#ff9a22', 0.6, '#ffe27a', 1, '#fffbe0']); c.fill();
      c.restore();
      // white-hot spearhead
      poly(c, [L + 2, 0, L - 20, -7.6, L - 40, 0, L - 20, 7.6]);
      ink(c, lg(c, 0, -7.6, 0, 7.6, [0, '#ffffff', 0.5, '#fff6c8', 0.5, '#ffe08a', 1, '#ffb84a']), 2.6, 'rgba(120,30,4,0.95)');
      c.beginPath(); c.moveTo(L - 36, 0); c.lineTo(L - 2, 0); c.strokeStyle = 'rgba(200,90,20,0.7)'; c.lineWidth = 0.9; c.stroke();
    });
    glow(c, 80, 20, 16, '#fff2c0', 0.8);
    var em = [[20, 44, 2], [34, 26, 1.5], [70, 74, 1.8], [84, 58, 1.3], [48, 84, 1.4], [12, 62, 1.2]];
    for (var i = 0; i < em.length; i++) { glow(c, em[i][0], em[i][1], em[i][2] * 3, '#ff8a2e', 0.8); c.beginPath(); c.arc(em[i][0], em[i][1], em[i][2], 0, TAU); c.fillStyle = '#ffe9a8'; c.fill(); }
  };

  GLYPH.glacial_spike = function (c) {
    glow(c, 50, 50, 46, '#7fd4ff', 0.4);
    function shard(len, w, lite, dark) {
      poly(c, [0, -len * 0.5, w, -len * 0.2, w * 0.7, len * 0.3, 0, len * 0.5, -w * 0.7, len * 0.3, -w, -len * 0.22]);
      ink(c, dark);
      poly(c, [0, -len * 0.5, -w, -len * 0.22, -w * 0.7, len * 0.3, 0, len * 0.5, -w * 0.1, len * 0.1, -w * 0.15, -len * 0.2]);
      c.fillStyle = lite; c.fill();
      poly(c, [0, -len * 0.5, -w * 0.15, -len * 0.2, -w * 0.1, len * 0.1, 0, len * 0.5, w * 0.3, len * 0.05, w * 0.3, -len * 0.2]);
      c.fillStyle = 'rgba(255,255,255,0.55)'; c.fill();
    }
    local(c, 27, 64, -0.55, function () { shard(40, 7.5, '#d5f4ff', '#3f9fd8'); });
    local(c, 74, 60, 0.75, function () { shard(36, 7, '#d5f4ff', '#3586c2'); });
    local(c, 50, 49, 0.2, function () {
      shard(90, 15, lg(c, -15, -40, 0, 40, [0, '#ffffff', 1, '#a8e6ff']), lg(c, 0, -40, 15, 40, [0, '#5cc0f2', 1, '#1f6aa8']));
      c.beginPath(); c.moveTo(-6, -20); c.lineTo(-4.5, 14); c.strokeStyle = 'rgba(255,255,255,0.95)'; c.lineWidth = 1.6; c.stroke();
    });
    sparkle(c, 38, 18, 8, '#bfeaff'); sparkle(c, 80, 30, 5, '#bfeaff'); sparkle(c, 18, 40, 4, '#bfeaff'); sparkle(c, 66, 86, 4.5, '#bfeaff');
  };

  TINT.frost_shackle = '#3f6fd0';
  GLYPH.frost_shackle = function (c) {
    glow(c, 50, 54, 46, '#5fb8ff', 0.4);
    // chain to the top-right corner
    chainLink(c, 88, 13, -PI / 4, 17, 10, false);
    chainLink(c, 78, 23, -PI / 4, 15, 9, true);
    // ice spikes growing from the cuff
    var sp = [[-2.6, 20, 7], [-2.0, 14, 6], [2.9, 16, 6], [2.25, 22, 7.5], [1.57, 17, 7], [0.9, 21, 7.5], [0.25, 15, 6], [-1.2, 12, 5]];
    for (var i = 0; i < sp.length; i++) {
      (function (a, len, w) {
        local(c, 50 + Math.cos(a) * 22, 56 + Math.sin(a) * 22, a, function () {
          poly(c, [0, -w, len, 0, 0, w]); ink(c, lg(c, 0, -w, 0, w, [0, '#ffffff', 0.5, '#b8ecff', 0.5, '#58b8ec', 1, '#2676b4']), 3);
        });
      })(sp[i][0], sp[i][1], sp[i][2]);
    }
    // cuff ring
    c.beginPath(); c.arc(50, 56, 24, 0, TAU); c.lineWidth = 15; c.strokeStyle = INK; c.stroke();
    c.lineWidth = 11.4; c.strokeStyle = lg(c, 26, 30, 74, 82, [0, '#f2fbff', 0.4, '#8fd0f4', 0.75, '#3f86c4', 1, '#1f4f86']); c.stroke();
    c.beginPath(); c.arc(50, 56, 27.6, PI * 1.05, PI * 1.6); c.lineWidth = 1.5; c.strokeStyle = 'rgba(255,255,255,0.95)'; c.stroke();
    c.beginPath(); c.arc(50, 56, 20, PI * 0.1, PI * 0.6); c.lineWidth = 1.2; c.strokeStyle = 'rgba(210,244,255,0.6)'; c.stroke();
    // hasp + keyhole
    rr(c, 60, 28, 13, 13, 2.5); ink(c, lg(c, 60, 28, 73, 41, [0, '#e9f3fb', 1, '#5d7896']), 2.6);
    c.beginPath(); c.arc(66.5, 33.4, 2, 0, TAU); c.fillStyle = '#0c1420'; c.fill(); poly(c, [65.6, 34, 67.4, 34, 68, 38.6, 65, 38.6]); c.fill();
    // dark hollow with frost glints
    c.beginPath(); c.arc(50, 56, 17.5, 0, TAU); c.fillStyle = 'rgba(6,16,36,0.6)'; c.fill();
    sparkle(c, 50, 56, 7.5, '#bfeaff'); sparkle(c, 20, 26, 5, '#bfeaff'); sparkle(c, 84, 84, 4, '#bfeaff');
  };

  GLYPH.stasis_prism = function (c) {
    glow(c, 50, 50, 48, '#c07bff', 0.45);
    var P = [50, 7, 75, 25, 75, 73, 50, 93, 25, 73, 25, 25];
    poly(c, P); ink(c, lg(c, 25, 10, 75, 92, [0, '#7a3fd0', 0.5, '#4a1f96', 1, '#2a0f5e']), 3.6);
    // imprisoned figure
    person(c, 50, 80, 50); c.fillStyle = '#12061f'; c.fill();
    glow(c, 50, 52, 16, '#ff9af2', 0.35);
    // facets
    poly(c, [25, 25, 50, 37, 50, 93, 25, 73]); c.fillStyle = 'rgba(214,170,255,0.3)'; c.fill();
    poly(c, [75, 25, 50, 37, 50, 93, 75, 73]); c.fillStyle = 'rgba(40,10,90,0.3)'; c.fill();
    poly(c, [50, 7, 25, 25, 50, 37]); c.fillStyle = 'rgba(244,226,255,0.72)'; c.fill();
    poly(c, [50, 7, 75, 25, 50, 37]); c.fillStyle = 'rgba(190,140,255,0.55)'; c.fill();
    c.strokeStyle = 'rgba(240,220,255,0.85)'; c.lineWidth = 1.1; c.lineJoin = 'round';
    line(c, [25, 25, 50, 37, 75, 25]); c.stroke(); line(c, [50, 37, 50, 93]); c.strokeStyle = 'rgba(240,220,255,0.4)'; c.stroke();
    poly(c, [29, 30, 35, 33, 35, 62, 29, 66]); c.fillStyle = 'rgba(255,255,255,0.5)'; c.fill();
    sparkle(c, 31, 19, 8, '#e9d0ff'); sparkle(c, 80, 60, 4.5, '#e9d0ff'); sparkle(c, 16, 62, 3.6, '#e9d0ff');
  };

  TINT.spell_rift = '#8a2fd8';
  GLYPH.spell_rift = function (c) {
    glow(c, 50, 50, 46, '#b04aff', 0.4);
    var J = [61, 2, 47, 24, 58, 40, 41, 58, 53, 74, 39, 98];
    function rune(l) {
      l.lineJoin = 'round'; l.lineCap = 'round';
      function strokes(w, col) {
        l.lineWidth = w; l.strokeStyle = col;
        l.beginPath(); l.arc(50, 50, 33, 0, TAU); l.stroke();
        l.beginPath(); l.arc(50, 50, 25, 0, TAU); l.lineWidth = w * 0.45; l.stroke(); l.lineWidth = w;
        line(l, [50, 28, 69, 61, 31, 61]); l.closePath(); l.stroke();
        l.lineWidth = w * 0.7;
        l.beginPath(); l.arc(50, 51, 7, 0, TAU); l.stroke();
        line(l, [50, 28, 50, 44]); l.stroke(); line(l, [31, 61, 44, 54.5]); l.stroke(); line(l, [69, 61, 56, 54.5]); l.stroke();
      }
      strokes(8, INK); strokes(4.6, '#d9a8ff'); strokes(1.5, '#ffffff');
      for (var i = 0; i < 8; i++) {
        var a = i * TAU / 8 + 0.39;
        l.beginPath(); l.arc(50 + Math.cos(a) * 29, 50 + Math.sin(a) * 29, 1.5, 0, TAU); l.fillStyle = '#ffffff'; l.fill();
      }
    }
    function half(side) {
      layer(c, function (l) {
        l.beginPath(); l.moveTo(J[0], J[1]);
        for (var i = 2; i < J.length; i += 2) l.lineTo(J[i], J[i + 1]);
        if (side < 0) { l.lineTo(-20, 120); l.lineTo(-20, -20); } else { l.lineTo(120, 120); l.lineTo(120, -20); }
        l.closePath(); l.clip();
        l.translate(side * 5.5, side * -3.5); rune(l);
      });
    }
    half(-1); half(1);
    // the tear itself
    glow(c, 50, 50, 26, '#ff7af0', 0.6);
    c.beginPath(); c.moveTo(63, 0); c.lineTo(50, 23); c.lineTo(62, 40); c.lineTo(45, 58); c.lineTo(57, 75); c.lineTo(42, 100);
    c.lineTo(37, 100); c.lineTo(48, 75); c.lineTo(37, 57); c.lineTo(53, 40); c.lineTo(43, 24); c.lineTo(57, 0); c.closePath();
    ink(c, lg(c, 40, 0, 60, 100, [0, '#ff9af2', 0.5, '#ffffff', 1, '#ff9af2']), 2.6, 'rgba(60,6,90,0.95)');
    sparkle(c, 57, 40, 6, '#ffd0ff'); sparkle(c, 41, 58, 5, '#ffd0ff');
    var sh = [[24, 14, 0.6], [80, 86, 0.3], [84, 18, 1.1], [16, 84, 0.2]];
    for (var i = 0; i < sh.length; i++) local(c, sh[i][0], sh[i][1], sh[i][2], function () { poly(c, [-3, 0, 0, -2, 3.4, 0, 0, 2]); c.fillStyle = '#f0d4ff'; c.fill(); });
  };

  TINT.phase_step = '#5a7bff';
  GLYPH.phase_step = function (c) {
    glow(c, 68, 50, 40, '#9ab4ff', 0.45);
    // streaks
    c.save(); c.lineCap = 'round';
    var ys = [28, 44, 60, 76], x0 = [6, 2, 8, 4];
    for (var i = 0; i < 4; i++) {
      c.strokeStyle = lg(c, x0[i], 0, 62, 0, [0, 'rgba(200,170,255,0)', 1, 'rgba(226,206,255,0.85)']);
      c.lineWidth = i % 2 ? 1.6 : 2.4; c.beginPath(); c.moveTo(x0[i], ys[i]); c.lineTo(60, ys[i]); c.stroke();
    }
    c.restore();
    // fading after-images
    layer(c, function (l) { person(l, 22, 86, 58); l.fillStyle = '#b48aff'; l.fill(); }, 0.28);
    layer(c, function (l) { person(l, 41, 86, 62); l.fillStyle = '#c9a4ff'; l.fill(); }, 0.55);
    // dissolving motes on the left
    var m = [[10, 30, 1.6], [16, 52, 2], [8, 70, 1.4], [28, 22, 1.5], [30, 66, 1.2], [14, 84, 1.6], [34, 40, 1.3]];
    for (i = 0; i < m.length; i++) { glow(c, m[i][0], m[i][1], m[i][2] * 3, '#d0a8ff', 0.8); c.beginPath(); c.arc(m[i][0], m[i][1], m[i][2], 0, TAU); c.fillStyle = '#ffffff'; c.fill(); }
    // arrived figure
    glow(c, 67, 52, 30, '#e0c8ff', 0.6);
    person(c, 67, 88, 70); ink(c, lg(c, 50, 20, 84, 88, [0, '#ffffff', 0.5, '#e2ccff', 1, '#9a6af0']), 3.4, 'rgba(30,10,70,0.95)');
    // arrow chevrons
    poly(c, [84, 40, 96, 52, 84, 64, 84, 57, 89, 52, 84, 47]); ink(c, '#ffffff', 2.4, 'rgba(30,10,70,0.95)');
    sparkle(c, 84, 22, 6, '#e9d0ff'); sparkle(c, 52, 14, 4, '#e9d0ff');
  };

  /* ===== Shade ===== */
  TINT.viper_strike = '#4f9a2c';
  GLYPH.viper_strike = function (c) {
    glow(c, 38, 62, 44, '#6cff3a', 0.34);
    local(c, 82, 14, Math.atan2(66, -60), function () {
      sword(c, 88, 12.5, {
        grip: 18, tip: 26, gripHi: '#4b4b55', gripLo: '#17171c', metal: [0, '#f1f4e0', 0.5, '#b9c24a', 1, '#55601a'],
        blade: [0, '#f4fff0', 0.46, '#b9e6a8', 0.54, '#4f9a44', 1, '#1f5a22'],
        guardFn: function (g) {
          // twin ivory fangs curving toward the blade
          for (var s = -1; s <= 1; s += 2) {
            c.beginPath(); c.moveTo(g - 2, s * 3); c.quadraticCurveTo(g - 2, s * 17, g + 20, s * 15);
            c.quadraticCurveTo(g + 7, s * 12, g + 4, s * 3); c.closePath();
            ink(c, lg(c, g, 0, g + 18, s * 16, [0, '#bdb08a', 1, '#fffbe8']), 2.6);
          }
        }
      });
      // venom coating
      c.beginPath(); c.moveTo(52, -6); c.quadraticCurveTo(66, -3, 86, 0); c.quadraticCurveTo(66, 3, 46, 6); c.quadraticCurveTo(56, 1, 52, -6); c.closePath();
      c.fillStyle = 'rgba(96,255,40,0.75)'; c.fill();
    });
    drop(c, 20, 91, 4.6, '#62f02a'); drop(c, 37, 86, 3.2, '#62f02a'); drop(c, 12, 72, 2.4, '#62f02a'); drop(c, 52, 76, 2.2, '#62f02a');
    glow(c, 22, 84, 14, '#8aff50', 0.5);
  };

  TINT.nerve_strike = '#3a8f9a';
  GLYPH.nerve_strike = function (c) {
    glow(c, 62, 36, 40, '#ffe84a', 0.5);
    // nerve branches
    var br = [[62, 36, 74, 26, 72, 16, 86, 8], [62, 36, 78, 40, 82, 50, 95, 50], [62, 36, 66, 52, 76, 60, 74, 76], [62, 36, 50, 26, 52, 14, 40, 6],
              [62, 36, 46, 40, 40, 32, 26, 36], [74, 26, 86, 28, 92, 24], [66, 52, 58, 62, 60, 72], [50, 26, 38, 22]];
    c.lineJoin = 'round'; c.lineCap = 'round';
    var i;
    for (i = 0; i < br.length; i++) { line(c, br[i]); c.strokeStyle = INK; c.lineWidth = 5; c.stroke(); }
    for (i = 0; i < br.length; i++) { line(c, br[i]); c.strokeStyle = '#ffd23a'; c.lineWidth = 2.6; c.stroke(); c.strokeStyle = '#fffbd6'; c.lineWidth = 1; c.stroke(); }
    var nd = [[86, 8], [95, 50], [74, 76], [40, 6], [26, 36], [92, 24], [60, 72]];
    for (i = 0; i < nd.length; i++) { c.beginPath(); c.arc(nd[i][0], nd[i][1], 2.2, 0, TAU); ink(c, '#fff3a0', 2); }
    // spear-hand jab from the lower-left
    local(c, 6, 96, Math.atan2(-56, 52), function () {
      var hi = '#6b6d5a', lo = '#26281f';
      // two extended fingers
      poly(c, [38, -9.5, 64, -8, 72, -4.6, 64, -1.6, 38, -1]); ink(c, lg(c, 0, -9.5, 0, -1, [0, '#a3a58c', 1, '#45473a']), 3);
      poly(c, [38, 0, 60, 0.6, 68, 3.6, 60, 6.8, 38, 8]); ink(c, lg(c, 0, 0, 0, 8, [0, '#77796a', 1, lo]), 3);
      // palm + bracer
      rr(c, 14, -11, 30, 22, 6); ink(c, lg(c, 0, -11, 0, 11, [0, hi, 1, lo]));
      rr(c, 26, 3, 16, 9, 4.4); ink(c, lg(c, 0, 3, 0, 12, [0, '#5c5e4e', 1, '#1c1e16']), 2.4);
      rr(c, -6, -12.5, 22, 25, 3); ink(c, lg(c, 0, -12, 0, 12, [0, '#b9c24a', 0.5, '#6e7526', 1, '#2f3310']));
      c.strokeStyle = 'rgba(0,0,0,0.5)'; c.lineWidth = 1.2;
      c.beginPath(); c.moveTo(2, -12); c.lineTo(2, 12); c.moveTo(9, -12); c.lineTo(9, 12); c.stroke();
    });
    // strike point
    burstPath(c, 62, 36, 13, 5, 8, 0.2); ink(c, rg(c, 62, 36, 1, 13, [0, '#ffffff', 0.5, '#fff3a0', 1, '#ffb82e']), 2.6);
    c.beginPath(); c.arc(62, 36, 3.2, 0, TAU); c.fillStyle = '#ffffff'; c.fill();
  };

  TINT.shadowstep = '#5a3fd0';
  GLYPH.shadowstep = function (c) {
    glow(c, 66, 56, 40, '#8d6bff', 0.42);
    // the victim, lit, facing away
    person(c, 34, 90, 56); ink(c, lg(c, 20, 36, 48, 90, [0, '#efe4cf', 0.6, '#a89878', 1, '#5c5040']));
    // shadow wisps
    c.save(); c.lineCap = 'round';
    var w = [[56, 92, 48, 80, 60, 70], [84, 92, 92, 78, 82, 68], [70, 94, 74, 84, 66, 78]];
    for (var i = 0; i < w.length; i++) { c.beginPath(); c.moveTo(w[i][0], w[i][1]); c.quadraticCurveTo(w[i][2], w[i][3], w[i][4], w[i][5]); c.strokeStyle = 'rgba(141,107,255,0.55)'; c.lineWidth = 3; c.stroke(); }
    c.restore();
    // the shade materialising behind
    bust(c, 69, 62, 30); ink(c, lg(c, 44, 30, 96, 92, [0, '#4a3596', 0.45, '#1d1244', 1, '#07040f']), 3.4, 'rgba(190,160,255,0.95)');
    bust(c, 69, 62, 30); c.lineWidth = 1.2; c.strokeStyle = INK; c.stroke();
    c.beginPath(); c.ellipse(70, 47, 9.5, 11, 0, 0, TAU); c.fillStyle = '#05030b'; c.fill();
    glow(c, 65.6, 46, 6, '#7dff4a', 0.9); glow(c, 74.6, 46, 6, '#7dff4a', 0.9);
    poly(c, [62.6, 45, 68, 46.4, 63.4, 48]); c.fillStyle = '#d8ffb0'; c.fill();
    poly(c, [77.6, 45, 72.2, 46.4, 76.8, 48]); c.fill();
    // step arc with arrow
    c.beginPath(); c.moveTo(13, 44); c.quadraticCurveTo(30, 4, 66, 14);
    c.setLineDash([7, 5]); inkLine(c, '#e6d8ff', 3.4, { cap: 'butt' }); c.setLineDash([]);
    poly(c, [62, 3, 82, 20, 59, 25, 65, 15]); ink(c, '#ffffff', 2.8);
    var d = [[8, 58, 1.8], [14, 66, 1.3], [5, 72, 1.1]];
    for (i = 0; i < d.length; i++) { c.beginPath(); c.arc(d[i][0], d[i][1], d[i][2], 0, TAU); c.fillStyle = 'rgba(214,196,255,0.9)'; c.fill(); }
  };

  TINT.throat_jab = '#a8422c';
  GLYPH.throat_jab = function (c) {
    glow(c, 60, 40, 40, '#ff6a4a', 0.3);
    // speech bubble (the spell being spoken)
    c.beginPath(); c.moveTo(52, 10); c.lineTo(84, 10); c.quadraticCurveTo(93, 10, 93, 19); c.lineTo(93, 37); c.quadraticCurveTo(93, 46, 84, 46);
    c.lineTo(66, 46); c.lineTo(56, 57); c.lineTo(58, 46); c.lineTo(52, 46); c.quadraticCurveTo(43, 46, 43, 37); c.lineTo(43, 19); c.quadraticCurveTo(43, 10, 52, 10); c.closePath();
    ink(c, lg(c, 43, 10, 93, 50, [0, '#ffffff', 1, '#b9c0cc']));
    // arcane scribbles inside
    c.strokeStyle = '#6a55b8'; c.lineWidth = 2.6; c.lineCap = 'round';
    line(c, [51, 21, 85, 21]); c.stroke(); line(c, [51, 28.5, 78, 28.5]); c.stroke(); line(c, [51, 36, 84, 36]); c.stroke();
    // silence bar
    c.beginPath(); c.moveTo(40, 6); c.lineTo(96, 50); inkLine(c, '#e0241a', 6.4, { hi: 'rgba(255,170,150,0.8)' });
    // gloved fist jabbing up-right
    local(c, 34, 66, Math.atan2(-34, 40), function () {
      rr(c, -52, -10, 34, 20, 3); ink(c, lg(c, 0, -10, 0, 10, [0, '#5a5c4c', 1, '#1e2018']));                 // forearm
      rr(c, -30, -12.5, 13, 25, 2.5); ink(c, lg(c, 0, -12, 0, 12, [0, '#b9c24a', 0.5, '#6e7526', 1, '#2f3310']), 2.8); // bracer
      rr(c, -17, -13, 30, 26, 7); ink(c, lg(c, 0, -13, 0, 13, [0, '#8c8e78', 0.5, '#55574a', 1, '#24261c']));          // fist
      c.strokeStyle = 'rgba(10,10,6,0.75)'; c.lineWidth = 1.5;
      for (var i = -1; i <= 1; i++) { c.beginPath(); c.moveTo(1, i * 6.4); c.lineTo(13, i * 6.4); c.stroke(); }
      rr(c, -8, 5, 17, 9, 4.4); ink(c, lg(c, 0, 5, 0, 14, [0, '#6f7160', 1, '#22241a']), 2.4);                       // thumb
      c.beginPath(); c.moveTo(-10, -9.6); c.lineTo(8, -9.6); c.strokeStyle = 'rgba(255,255,240,0.5)'; c.lineWidth = 1.2; c.stroke();
    });
    // impact ticks
    c.strokeStyle = '#fff0c8'; c.lineWidth = 2.4; c.lineCap = 'round';
    line(c, [50, 62, 58, 66]); c.stroke(); line(c, [44, 44, 40, 36]); c.stroke(); line(c, [56, 50, 62, 62]); c.globalAlpha = 0; c.stroke(); c.globalAlpha = 1;
  };

  TINT.veil = '#3a2f7a';
  GLYPH.veil = function (c) {
    glow(c, 50, 44, 44, '#6a4bd6', 0.4);
    layer(c, function (l) {
      // cowl
      l.beginPath(); l.moveTo(54, 6);
      l.bezierCurveTo(78, 12, 90, 40, 86, 96); l.lineTo(14, 96);
      l.bezierCurveTo(10, 40, 26, 14, 54, 6); l.closePath();
      ink(l, lg(l, 14, 8, 86, 90, [0, '#5c4aa8', 0.4, '#2d2260', 1, '#110c2a']), 3.6);
      // hood rim highlight
      l.beginPath(); l.moveTo(52, 10); l.bezierCurveTo(32, 18, 20, 40, 19, 70); l.strokeStyle = 'rgba(190,170,255,0.6)'; l.lineWidth = 1.6; l.stroke();
      // face opening
      l.beginPath(); l.moveTo(52, 22); l.bezierCurveTo(70, 26, 76, 46, 70, 72); l.quadraticCurveTo(50, 84, 30, 72);
      l.bezierCurveTo(24, 46, 34, 26, 52, 22); l.closePath(); ink(l, rg(l, 50, 50, 4, 34, [0, '#0b0718', 1, '#020106']), 2.2);
      // mask line
      l.beginPath(); l.moveTo(31, 60); l.quadraticCurveTo(50, 52, 69, 60); l.strokeStyle = 'rgba(120,100,200,0.5)'; l.lineWidth = 1.4; l.stroke();
      // dissolve the lower part into nothing
      l.globalCompositeOperation = 'destination-out';
      l.fillStyle = lg(l, 0, 56, 0, 96, [0, 'rgba(0,0,0,0)', 1, 'rgba(0,0,0,1)']); l.fillRect(0, 50, 100, 50);
      l.globalCompositeOperation = 'source-over';
    });
    // eyes
    glow(c, 41, 46, 11, '#7dff4a', 0.95); glow(c, 61, 46, 11, '#7dff4a', 0.95);
    poly(c, [33, 43.6, 47, 47, 36, 50.4]); ink(c, '#eaffc8', 1.6, 'rgba(20,60,10,0.9)');
    poly(c, [69, 43.6, 55, 47, 66, 50.4]); ink(c, '#eaffc8', 1.6, 'rgba(20,60,10,0.9)');
    // smoke curls
    c.save(); c.lineCap = 'round';
    var puffs = [[18, 86, 13], [38, 92, 12], [62, 90, 13], [84, 86, 12], [50, 80, 9], [28, 76, 7], [74, 76, 8]];
    for (var i = 0; i < puffs.length; i++) {
      c.fillStyle = rg(c, puffs[i][0], puffs[i][1], 0, puffs[i][2], [0, 'rgba(176,160,236,0.62)', 1, 'rgba(120,100,200,0)']);
      c.beginPath(); c.arc(puffs[i][0], puffs[i][1], puffs[i][2], 0, TAU); c.fill();
    }
    c.strokeStyle = 'rgba(214,204,255,0.75)'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(12, 84); c.bezierCurveTo(22, 72, 34, 92, 26, 94); c.bezierCurveTo(20, 95, 20, 86, 26, 87); c.stroke();
    c.beginPath(); c.moveTo(90, 82); c.bezierCurveTo(78, 70, 64, 90, 73, 93); c.bezierCurveTo(80, 95, 80, 85, 74, 86); c.stroke();
    c.beginPath(); c.moveTo(44, 78); c.bezierCurveTo(52, 70, 62, 82, 54, 86); c.stroke();
    c.restore();
  };

  TINT.phantom_guard = '#b04ad8';
  GLYPH.phantom_guard = function (c) {
    glow(c, 50, 52, 46, '#d07bff', 0.4);
    // ghost echoes
    layer(c, function (l) { bust(l, 27, 52, 30); l.fillStyle = '#e2c0ff'; l.fill(); l.lineWidth = 1.6; l.strokeStyle = '#ffffff'; l.stroke(); }, 0.3);
    layer(c, function (l) { bust(l, 73, 52, 30); l.fillStyle = '#e2c0ff'; l.fill(); l.lineWidth = 1.6; l.strokeStyle = '#ffffff'; l.stroke(); }, 0.3);
    // core figure: half solid, half spectral
    bust(c, 50, 56, 36); ink(c, lg(c, 20, 0, 80, 0, [0, '#150a2c', 0.48, '#2c1658', 0.52, '#c79aff', 1, '#f2e2ff']), 3.6);
    c.save(); bust(c, 50, 56, 36); c.clip();
    c.beginPath(); c.moveTo(50, 10); c.lineTo(50, 96); c.strokeStyle = 'rgba(255,255,255,0.9)'; c.lineWidth = 1.4; c.stroke();
    // spectral wisps on the ghost half
    c.strokeStyle = 'rgba(255,255,255,0.55)'; c.lineWidth = 1.6; c.lineCap = 'round';
    for (var i = 0; i < 4; i++) { c.beginPath(); c.moveTo(56 + i * 7, 96); c.quadraticCurveTo(52 + i * 8, 76, 60 + i * 7, 58 - i * 2); c.stroke(); }
    c.restore();
    c.beginPath(); c.ellipse(51, 38, 11, 13, 0, 0, TAU); c.fillStyle = 'rgba(8,4,18,0.88)'; c.fill();
    glow(c, 46, 38, 6, '#ffffff', 0.9); glow(c, 56, 38, 6, '#ffffff', 0.9);
    c.fillStyle = '#ffffff'; c.beginPath(); c.ellipse(46, 38, 2.6, 1.5, 0.2, 0, TAU); c.fill(); c.beginPath(); c.ellipse(56, 38, 2.6, 1.5, -0.2, 0, TAU); c.fill();
    // ward arcs
    c.lineCap = 'round';
    c.beginPath(); c.arc(50, 54, 43, PI * 1.12, PI * 1.42); c.strokeStyle = 'rgba(240,214,255,0.95)'; c.lineWidth = 2.4; c.stroke();
    c.beginPath(); c.arc(50, 54, 43, PI * 1.58, PI * 1.88); c.stroke();
    sparkle(c, 88, 24, 5, '#f0d4ff'); sparkle(c, 12, 26, 4, '#f0d4ff');
  };

  /* ===== Lightwarden ===== */
  TINT.mending_light = '#ffd24a';
  GLYPH.mending_light = function (c) {
    glow(c, 50, 44, 48, '#ffe27a', 0.55);
    rays(c, 50, 46, 10, 62, 16, '#fff0b0', 0.5, 0.2);
    // open hand, palm toward the viewer
    var skinHi = '#fffdf0', skin = '#ffe4a0', skinLo = '#d9963a', ol = 'rgba(92,48,8,0.95)';
    function fing(x, y, w, h, a) { local(c, x, y, a, function () { rr(c, -w / 2, -h, w, h + 4, w / 2); ink(c, lg(c, -w / 2, -h, w / 2, 0, [0, skinHi, 0.6, skin, 1, skinLo]), 3, ol); }); }
    fing(34.5, 56, 8, 22, -0.26); fing(44.5, 53, 8.4, 29, -0.08); fing(54.8, 53, 8.4, 30, 0.07); fing(64.6, 56, 8, 24, 0.24);
    local(c, 66, 78, 0.62, function () { rr(c, -4.6, -25, 9.2, 30, 4.6); ink(c, lg(c, -4, -22, 4, 0, [0, skinHi, 0.6, skin, 1, skinLo]), 3, ol); });
    c.beginPath(); c.moveTo(30, 58); c.quadraticCurveTo(50, 48, 70, 58); c.lineTo(71, 78); c.quadraticCurveTo(64, 93, 50, 93); c.quadraticCurveTo(34, 93, 30, 78); c.closePath();
    ink(c, lg(c, 30, 52, 70, 94, [0, skinHi, 0.45, skin, 1, skinLo]), 3, ol);
    // radiant sun in the palm
    glow(c, 50, 72, 26, '#ffffff', 0.9);
    spikes(c, 50, 72, 6, 17, 12, 0.26, 0.66); ink(c, '#ffffff', 1.8, 'rgba(214,140,30,0.95)');
    c.beginPath(); c.arc(50, 72, 7.4, 0, TAU); ink(c, rg(c, 50, 72, 0, 7.4, [0, '#ffffff', 1, '#ffe27a']), 1.4, 'rgba(214,140,30,0.95)');
    sparkle(c, 18, 26, 6, '#fff6c8'); sparkle(c, 84, 34, 5, '#fff6c8'); sparkle(c, 14, 70, 3.6, '#fff6c8');
  };

  TINT.renewing_bloom = '#3fae5a';
  GLYPH.renewing_bloom = function (c) {
    glow(c, 50, 48, 46, '#9dff7a', 0.42);
    // leaves
    function leaf(x, y, a, len, w) {
      local(c, x, y, a, function () {
        c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(len * 0.5, -w, len, 0); c.quadraticCurveTo(len * 0.5, w, 0, 0); c.closePath();
        ink(c, lg(c, 0, -w, 0, w, [0, '#b6f08a', 0.5, '#4fae3c', 1, '#1f6a22']), 3);
        c.beginPath(); c.moveTo(2, 0); c.lineTo(len - 3, 0); c.strokeStyle = 'rgba(16,70,20,0.7)'; c.lineWidth = 1; c.stroke();
      });
    }
    leaf(50, 60, 2.45, 44, 12); leaf(50, 60, 0.7, 44, 12); leaf(50, 62, 1.57, 36, 9);
    function petals(n, len, w, rot, c0, c1) {
      for (var i = 0; i < n; i++) {
        local(c, 50, 46, rot + i * TAU / n, function () {
          c.beginPath(); c.moveTo(3, 0); c.bezierCurveTo(len * 0.3, -w, len * 0.9, -w * 0.9, len, 0);
          c.bezierCurveTo(len * 0.9, w * 0.9, len * 0.3, w, 3, 0); c.closePath();
          ink(c, lg(c, 3, 0, len, 0, [0, c0, 1, c1]), 2.8, 'rgba(96,20,60,0.9)');
          c.beginPath(); c.moveTo(6, 0); c.lineTo(len * 0.7, 0); c.strokeStyle = 'rgba(255,255,255,0.6)'; c.lineWidth = 1; c.stroke();
        });
      }
    }
    petals(6, 36, 12.5, -PI / 2, '#fff2f8', '#ff7ab8');
    petals(6, 23, 9, -PI / 2 + PI / 6, '#ffffff', '#ffb4d8');
    glow(c, 50, 46, 20, '#fff6a0', 0.85);
    c.beginPath(); c.arc(50, 46, 7.6, 0, TAU); ink(c, rg(c, 48, 44, 0, 8, [0, '#ffffff', 0.5, '#ffe27a', 1, '#e8a02a']), 2.4, 'rgba(120,60,10,0.9)');
    sparkle(c, 16, 18, 5.4, '#eaffd0'); sparkle(c, 86, 22, 4.4, '#eaffd0'); sparkle(c, 88, 78, 3.6, '#eaffd0');
  };

  TINT.aegis_of_dawn = '#f0a03c';
  GLYPH.aegis_of_dawn = function (c) {
    glow(c, 50, 70, 50, '#ffcf5a', 0.55);
    // rising sun + rays inside the dome
    c.save(); c.beginPath(); c.rect(0, 0, 100, 74); c.clip();
    rays(c, 50, 74, 12, 66, 18, '#fff0b0', 0.75, 0.09, 0.42);
    spikes(c, 50, 74, 15, 33, 14, -PI / 2, 0.72); ink(c, lg(c, 50, 40, 50, 74, [0, '#ffe27a', 1, '#ff8a1e']), 2.4, 'rgba(150,70,10,0.95)');
    c.beginPath(); c.arc(50, 74, 19, 0, TAU); ink(c, rg(c, 50, 68, 2, 20, [0, '#ffffff', 0.45, '#ffe680', 1, '#ff9a22']), 2.6, 'rgba(150,70,10,0.95)');
    c.restore();
    // golden dome
    c.beginPath(); c.arc(50, 74, 41, PI, 0); c.closePath();
    c.fillStyle = rg(c, 50, 74, 18, 41, [0, 'rgba(255,226,122,0)', 0.75, 'rgba(255,214,96,0.3)', 1, 'rgba(255,236,160,0.7)']); c.fill();
    c.beginPath(); c.arc(50, 74, 41, PI, 0); c.lineWidth = 7; c.strokeStyle = INK; c.stroke();
    c.lineWidth = 4.2; c.strokeStyle = lg(c, 10, 34, 90, 74, [0, '#fffbe0', 0.5, '#ffd24a', 1, '#c8801a']); c.stroke();
    // lattice
    c.strokeStyle = 'rgba(255,246,200,0.6)'; c.lineWidth = 1.1;
    c.beginPath(); c.ellipse(50, 74, 20, 41, 0, PI, 0); c.stroke();
    c.beginPath(); c.ellipse(50, 74, 41, 22, 0, PI, 0); c.stroke();
    c.beginPath(); c.arc(50, 74, 36, PI * 1.12, PI * 1.38); c.strokeStyle = 'rgba(255,255,255,0.95)'; c.lineWidth = 2; c.lineCap = 'round'; c.stroke();
    // horizon
    rr(c, 5, 72, 90, 8, 2.5); ink(c, lg(c, 0, 72, 0, 80, [0, '#ffe9a0', 0.4, '#d9942c', 1, '#6e3d10']), 2.8);
    c.fillStyle = 'rgba(20,10,2,0.6)'; c.fillRect(4, 82, 92, 16);
    c.strokeStyle = 'rgba(255,214,120,0.5)'; c.lineWidth = 1.2; line(c, [22, 86, 78, 86]); c.stroke(); line(c, [34, 91, 66, 91]); c.stroke();
    sparkle(c, 21, 40, 6, '#fff6c8');
  };

  TINT.radiant_lash = '#ff9a3c';
  GLYPH.radiant_lash = function (c) {
    glow(c, 54, 44, 46, '#ffd24a', 0.42);
    var p1 = cubic([24, 76, 62, 96, 96, 62, 62, 48], 16), p2 = cubic([62, 48, 28, 34, 22, 6, 58, 12], 16).slice(2), p3 = cubic([58, 12, 76, 15, 84, 24, 86, 34], 8).slice(2);
    var pts = p1.concat(p2, p3);
    c.save(); c.shadowColor = '#ffb02e'; c.shadowBlur = 14 * (c.canvas.width / 100); taper(c, pts, 8, 2.4, 'rgba(255,190,70,0.9)'); c.restore();
    taper(c, pts, 10.5, 4.6, 'rgba(110,50,4,0.95)');
    taper(c, pts, 7, 2.2, '#ffc23c');
    taper(c, pts, 3.4, 1, '#fffbe6');
    // crack of light at the tip
    glow(c, 86, 36, 18, '#ffffff', 0.9);
    burstPath(c, 86, 36, 12, 4.4, 7, 0.4); ink(c, rg(c, 86, 36, 0, 12, [0, '#ffffff', 0.6, '#fff0a0', 1, '#ffb02e']), 2.2, 'rgba(110,50,4,0.95)');
    // handle
    local(c, 8, 92, Math.atan2(-16, 17), function () {
      rr(c, 0, -4.4, 25, 8.8, 3); ink(c, lg(c, 0, -4.4, 0, 4.4, [0, '#fff6dc', 0.5, '#e6b450', 1, '#8a5a1c']));
      c.strokeStyle = 'rgba(80,40,6,0.75)'; c.lineWidth = 1.2;
      for (var i = 1; i < 5; i++) { c.beginPath(); c.moveTo(i * 4.6, -4.4); c.lineTo(i * 4.6 + 2, 4.4); c.stroke(); }
      c.beginPath(); c.arc(0, 0, 5.4, 0, TAU); ink(c, rg(c, -1.5, -1.5, 0, 6, [0, '#ffffff', 0.5, '#ffe27a', 1, '#c8801a']), 2.6);
      rr(c, 22, -5.6, 5, 11.2, 2); ink(c, '#fff0b8', 2.4);
    });
    sparkle(c, 30, 36, 5, '#fff6c8'); sparkle(c, 76, 76, 4, '#fff6c8'); sparkle(c, 18, 58, 3.4, '#fff6c8');
  };

  TINT.purify = '#3fc8d8';
  GLYPH.purify = function (c) {
    glow(c, 50, 54, 46, '#9ff4ff', 0.45);
    // back half of the cleansing ring
    c.save(); c.translate(50, 60); c.rotate(-0.28);
    c.beginPath(); c.ellipse(0, 0, 40, 13, 0, PI, TAU); inkLine(c, '#ffe27a', 3, { hi: '#fffbe0' });
    c.restore();
    // water drop
    dropPath(c, 50, 60, 22); ink(c, lg(c, 28, 20, 72, 84, [0, '#ffffff', 0.35, '#a8f0ff', 0.7, '#3fb4e8', 1, '#1a5aa8']), 3.6, 'rgba(6,36,70,0.95)');
    c.beginPath(); c.arc(50, 60, 17, PI * 0.15, PI * 0.75); c.strokeStyle = 'rgba(220,250,255,0.7)'; c.lineWidth = 2; c.lineCap = 'round'; c.stroke();
    c.beginPath(); c.ellipse(41, 52, 4.4, 8, 0.5, 0, TAU); c.fillStyle = 'rgba(255,255,255,0.9)'; c.fill();
    c.beginPath(); c.arc(46, 36, 2, 0, TAU); c.fill();
    // front half of the ring
    c.save(); c.translate(50, 60); c.rotate(-0.28);
    c.beginPath(); c.ellipse(0, 0, 40, 13, 0, 0.02, PI - 0.02); inkLine(c, '#ffe27a', 3.4, { hi: '#fffbe0' });
    c.restore();
    sparkle(c, 13, 70, 8, '#fff6c8'); sparkle(c, 87, 48, 8, '#fff6c8'); sparkle(c, 76, 18, 6, '#e0fbff'); sparkle(c, 22, 24, 5, '#e0fbff'); sparkle(c, 70, 90, 4, '#e0fbff');
  };

  TINT.blinding_radiance = '#fff2b0';
  GLYPH.blinding_radiance = function (c) {
    glow(c, 50, 50, 50, '#fff6c8', 0.7);
    spikes(c, 50, 50, 14, 50, 16, PI / 16, 0.7); ink(c, rg(c, 50, 50, 10, 50, [0, '#ffffff', 0.5, '#ffe27a', 1, '#ff9a22']), 2.6, 'rgba(130,64,6,0.95)');
    // eye
    c.beginPath(); c.moveTo(9, 50); c.bezierCurveTo(26, 24, 74, 24, 91, 50); c.bezierCurveTo(74, 76, 26, 76, 9, 50); c.closePath();
    ink(c, rg(c, 50, 50, 6, 40, [0, '#ffffff', 0.6, '#fffbe6', 1, '#ffd98a']), 3.6, 'rgba(110,50,4,0.95)');
    c.beginPath(); c.arc(50, 50, 16, 0, TAU); ink(c, rg(c, 50, 50, 2, 16, [0, '#fff6c0', 0.55, '#ffb02e', 1, '#d9601a']), 2.4, 'rgba(110,50,4,0.95)');
    c.save(); c.beginPath(); c.arc(50, 50, 15, 0, TAU); c.clip();
    c.strokeStyle = 'rgba(255,250,220,0.8)'; c.lineWidth = 1;
    for (var i = 0; i < 16; i++) { var a = i * TAU / 16; c.beginPath(); c.moveTo(50 + Math.cos(a) * 6, 50 + Math.sin(a) * 6); c.lineTo(50 + Math.cos(a) * 15, 50 + Math.sin(a) * 15); c.stroke(); }
    c.restore();
    glow(c, 50, 50, 14, '#ffffff', 1);
    c.beginPath(); c.arc(50, 50, 5.6, 0, TAU); c.fillStyle = '#ffffff'; c.fill();
    c.beginPath(); c.moveTo(13, 50); c.bezierCurveTo(28, 29, 72, 29, 87, 50); c.strokeStyle = 'rgba(255,255,255,0.95)'; c.lineWidth = 1.6; c.stroke();
    sparkle(c, 50, 50, 15, '#ffffff', PI / 4);
  };

  /* ===== Ranger ===== */
  TINT.piercing_shot = '#b8552c';
  GLYPH.piercing_shot = function (c) {
    glow(c, 56, 44, 42, '#ffb46a', 0.32);
    var ang = Math.atan2(-70, 82), L = 106;
    function shaft(o) { local(c, 5, 91, ang, function () { arrow(c, L, o); }); }
    // head half (behind the target)
    shaft({ w: 4.4, head: 21, hw: 17, noFletch: true });
    // straw target, turned slightly
    local(c, 45, 56, -0.3, function () {
      var rings = [[26, '#f3ead6'], [20.5, '#c8301e'], [14.5, '#f3ead6'], [8.5, '#c8301e'], [3.4, '#ffd24a']];
      c.beginPath(); c.ellipse(3, 2.5, 20, 26, 0, 0, TAU); ink(c, '#6a4a22', 3.4);
      for (var i = 0; i < rings.length; i++) {
        c.beginPath(); c.ellipse(0, 0, rings[i][0] * 0.77, rings[i][0], 0, 0, TAU);
        if (i === 0) ink(c, rings[i][1], 3.2); else { c.fillStyle = rings[i][1]; c.fill(); }
      }
      c.beginPath(); c.ellipse(0, 0, 20, 26, 0, 0, TAU);
      c.fillStyle = lg(c, -20, -26, 20, 26, [0, 'rgba(255,255,255,0.3)', 0.5, 'rgba(255,255,255,0)', 1, 'rgba(0,0,0,0.38)']); c.fill();
    });
    // tail half (in front), clipped to the lower-left of the bullseye
    c.save(); poly(c, [-20, 47, 45, 56, 51, 120, -20, 120]); c.clip();
    shaft({ w: 4.4, noHead: true, fw: 7.6, fl: 20, fletch: '#3f8a3a' });
    c.restore();
    // splinter burst at the entry point
    burstPath(c, 45, 57, 10, 4, 7, 0.2); ink(c, '#fff2c8', 2, 'rgba(80,30,6,0.95)');
    c.beginPath(); c.arc(45, 57, 2.6, 0, TAU); c.fillStyle = '#1a0f08'; c.fill();
    c.strokeStyle = '#ffe9b8'; c.lineWidth = 1.8; c.lineCap = 'round';
    line(c, [84, 40, 92, 45]); c.stroke(); line(c, [66, 20, 62, 11]); c.stroke(); line(c, [74, 46, 80, 54]); c.stroke();
  };

  TINT.quick_volley = '#7a9a4a';
  GLYPH.quick_volley = function (c) {
    glow(c, 60, 40, 44, '#e6ffb0', 0.28);
    var A = [[-0.98, 4, 78, 84], [-0.72, 6, 90, 96], [-0.42, 14, 96, 84]];
    c.save(); c.lineCap = 'round';
    for (var i = 0; i < 3; i++) {
      local(c, A[i][1], A[i][2], A[i][0], function () {
        c.strokeStyle = lg(c, 0, 0, 60, 0, [0, 'rgba(255,255,255,0)', 1, 'rgba(255,255,255,0.5)']); c.lineWidth = 1.6;
        c.beginPath(); c.moveTo(4, -7); c.lineTo(58, -7); c.moveTo(0, 7); c.lineTo(50, 7); c.stroke();
      });
    }
    c.restore();
    var order = [0, 2, 1];
    for (i = 0; i < 3; i++) {
      (function (k) {
        local(c, A[k][1], A[k][2], A[k][0], function () {
          arrow(c, A[k][3], { w: 3.2, head: 16, hw: 12.5, fw: 6, fl: 16, fletch: k === 1 ? '#c8442b' : '#3f8a3a' });
        });
      })(order[i]);
    }
    sparkle(c, 53, 12, 5, '#ffffff'); sparkle(c, 80, 22, 6, '#ffffff'); sparkle(c, 93, 50, 5, '#ffffff');
  };

  TINT.hobbling_shot = '#8a6a3a';
  GLYPH.hobbling_shot = function (c) {
    glow(c, 52, 50, 44, '#ffcf8a', 0.26);
    // boot (side view, toe right)
    c.beginPath(); c.moveTo(36, 10); c.lineTo(64, 12); c.lineTo(62, 52);
    c.bezierCurveTo(70, 58, 90, 60, 92, 74); c.lineTo(92, 82); c.lineTo(30, 82); c.lineTo(30, 66);
    c.bezierCurveTo(36, 56, 34, 30, 36, 10); c.closePath();
    ink(c, lg(c, 30, 10, 88, 84, [0, '#c99a62', 0.5, '#8a5a30', 1, '#40260f']), 3.6);
    // sole + heel
    c.beginPath(); c.moveTo(28, 80); c.lineTo(94, 80); c.lineTo(94, 87); c.lineTo(58, 87); c.lineTo(54, 84); c.lineTo(46, 84); c.lineTo(46, 91); c.lineTo(28, 91); c.closePath();
    ink(c, lg(c, 0, 80, 0, 91, [0, '#4a3420', 1, '#170e06']), 3);
    // cuff
    c.beginPath(); c.moveTo(32, 8); c.lineTo(68, 10); c.lineTo(67, 24); c.lineTo(33, 22); c.closePath(); ink(c, lg(c, 32, 8, 68, 24, [0, '#e9c58c', 1, '#96683a']), 3);
    // straps
    c.strokeStyle = 'rgba(40,22,8,0.75)'; c.lineWidth = 3;
    c.beginPath(); c.moveTo(35, 54); c.quadraticCurveTo(50, 60, 63, 55); c.stroke();
    c.beginPath(); c.arc(54, 57.6, 2.6, 0, TAU); c.fillStyle = '#e9b44c'; c.fill();
    c.beginPath(); c.moveTo(40, 26); c.quadraticCurveTo(38, 44, 38, 54); c.strokeStyle = 'rgba(255,236,200,0.45)'; c.lineWidth = 2; c.stroke();
    c.beginPath(); c.moveTo(70, 61); c.quadraticCurveTo(84, 64, 88, 73); c.strokeStyle = 'rgba(255,236,200,0.4)'; c.lineWidth = 1.6; c.stroke();
    // the arrow, struck through the calf
    local(c, 2, 20, Math.atan2(22, 94), function () {
      arrow(c, 49, { w: 3.6, noHead: true, fw: 6.6, fl: 17, fletch: '#3f8a3a' });
    });
    local(c, 61, 33.8, Math.atan2(22, 94), function () {
      arrow(c, 36, { w: 3.6, noFletch: true, head: 17, hw: 14 });
    });
    // wound flash
    glow(c, 46, 31, 16, '#ff2a14', 0.8);
    burstPath(c, 45.5, 30.4, 10.5, 4.4, 7, 0.1); ink(c, rg(c, 45.5, 30.4, 0, 10, [0, '#ffe0c0', 0.5, '#ff4a2a', 1, '#b3140c']), 2.2);
    drop(c, 44, 48, 2.6, '#e01a12');
  };

  TINT.amber_trap = '#e8962a';
  GLYPH.amber_trap = function (c) {
    glow(c, 50, 46, 46, '#ffb02e', 0.45);
    // base plate + chain stub
    c.beginPath(); c.ellipse(50, 82, 30, 9, 0, 0, TAU); ink(c, lg(c, 20, 74, 80, 92, [0, '#8792a5', 0.5, '#4b5567', 1, '#1e242e']));
    c.beginPath(); c.ellipse(50, 81, 18, 4.6, 0, 0, TAU); c.fillStyle = 'rgba(10,12,18,0.7)'; c.fill();
    // jaws: an open iron maw
    function jaw(s) {
      c.save(); c.translate(50, 0); c.scale(s, 1);
      c.beginPath(); c.moveTo(-4, 84); c.bezierCurveTo(-40, 80, -48, 44, -36, 12);
      c.lineTo(-27, 14); c.bezierCurveTo(-36, 42, -30, 66, -4, 73); c.closePath();
      ink(c, lg(c, -46, 12, -4, 84, [0, '#f4f8fc', 0.4, '#9aa5b6', 1, '#3a4352']));
      // teeth pointing inward
      var T = [[-29.5, 20, 0.18], [-30, 34, 0.02], [-28, 48, -0.2], [-22.5, 60, -0.55], [-13, 68.6, -0.95]];
      for (var i = 0; i < T.length; i++) {
        (function (t) {
          local(c, t[0], t[1], t[2], function () { poly(c, [-2, -5.6, 13, 0, -2, 5.6]); ink(c, lg(c, 0, -5.6, 0, 5.6, [0, '#ffffff', 0.5, '#cfd8e4', 1, '#6a7588']), 2.6); });
        })(T[i]);
      }
      c.beginPath(); c.moveTo(-38, 18); c.bezierCurveTo(-46, 44, -38, 70, -12, 80); c.strokeStyle = 'rgba(255,255,255,0.5)'; c.lineWidth = 1.1; c.stroke();
      c.restore();
    }
    jaw(1); jaw(-1);
    c.beginPath(); c.arc(50, 80, 6, 0, TAU); ink(c, rg(c, 48, 78, 0, 7, [0, '#f4f8fc', 0.5, '#8792a5', 1, '#2b3342']), 2.8);
    // amber gem
    glow(c, 50, 38, 28, '#ffb02e', 0.85);
    var Gm = [50, 14, 64, 26, 64, 46, 50, 60, 36, 46, 36, 26];
    poly(c, Gm); ink(c, lg(c, 36, 14, 64, 60, [0, '#fff0a8', 0.4, '#ffb02e', 0.8, '#d9641a', 1, '#8a3206']), 3.2, 'rgba(70,24,2,0.95)');
    poly(c, [50, 14, 36, 26, 50, 32]); c.fillStyle = 'rgba(255,250,214,0.85)'; c.fill();
    poly(c, [50, 14, 64, 26, 50, 32]); c.fillStyle = 'rgba(255,214,120,0.6)'; c.fill();
    poly(c, [36, 26, 50, 32, 50, 60, 36, 46]); c.fillStyle = 'rgba(255,226,140,0.28)'; c.fill();
    c.strokeStyle = 'rgba(255,246,200,0.8)'; c.lineWidth = 1; line(c, [36, 26, 50, 32, 64, 26]); c.stroke(); line(c, [50, 32, 50, 60]); c.stroke();
    sparkle(c, 42, 23, 6, '#fff6c8');
  };

  TINT.vault = '#5a8ab0';
  GLYPH.vault = function (c) {
    glow(c, 44, 36, 42, '#bfe0ff', 0.3);
    // leap arc: launched from the lower right, flying back to the upper left
    var pts = cubic([95, 92, 94, 56, 76, 40, 50, 44], 22);
    taper(c, pts, 4, 15, 'rgba(14,9,6,0.9)');
    taper(c, pts, 1, 11.5, 'rgba(206,232,255,0.92)');
    taper(c, pts, 0.4, 5, '#ffffff');
    // ground + dust kick
    c.strokeStyle = 'rgba(255,236,200,0.6)'; c.lineWidth = 2; c.lineCap = 'round'; line(c, [60, 94, 97, 94]); c.stroke();
    var d = [[82, 89, 4.4], [74, 91, 3], [88, 84, 2.6]];
    for (var i = 0; i < d.length; i++) { c.beginPath(); c.arc(d[i][0], d[i][1], d[i][2], 0, TAU); c.fillStyle = 'rgba(233,214,180,0.75)'; c.fill(); }
    // airborne ranger: facing right (toward the foe), knees tucked, bow still drawn
    var body = '#f1ead2', cloak = '#4f9a3c';
    c.lineJoin = 'round';
    function limb(a, w, col) { line(c, a); inkLine(c, col || body, w, { ink: 3.6 }); }
    // cloak streaming behind
    c.beginPath(); c.moveTo(30, 26); c.quadraticCurveTo(14, 30, 6, 48); c.quadraticCurveTo(16, 44, 20, 52); c.quadraticCurveTo(24, 42, 36, 42); c.closePath();
    ink(c, lg(c, 6, 26, 36, 52, [0, '#2a6a26', 1, '#8fd46a']), 3);
    limb([36, 50, 52, 58, 46, 74], 6.6, '#cfc6a6');   // rear leg
    limb([36, 50, 56, 48, 62, 62], 6.6);              // front leg, knee up
    limb([35, 28, 36, 50], 10.5, '#5fae4a');          // torso (tunic)
    limb([36, 31, 26, 38, 40, 33], 5);                // draw arm, elbow back
    limb([37, 31, 58, 30], 5);                        // bow arm
    c.beginPath(); c.arc(37, 18, 7.4, 0, TAU); ink(c, body);
    c.beginPath(); c.moveTo(28, 21); c.quadraticCurveTo(28, 7, 42, 10); c.quadraticCurveTo(35, 13, 34, 24); c.closePath(); ink(c, cloak, 2.4);
    // bow + nocked arrow
    c.beginPath(); c.arc(46, 30, 18, -PI * 0.36, PI * 0.36); inkLine(c, '#d8a657', 3.2, { ink: 2.8 });
    var bx = 46 + Math.cos(PI * 0.36) * 18, by = Math.sin(PI * 0.36) * 18;
    line(c, [bx, 30 - by, 40, 33, bx, 30 + by]); c.strokeStyle = 'rgba(255,255,255,0.85)'; c.lineWidth = 1; c.stroke();
    local(c, 40, 32.4, -0.04, function () { arrow(c, 40, { w: 1.8, head: 9, hw: 7, noFletch: true }); });
  };

  TINT.wild_aspect = '#2f9a6a';
  GLYPH.wild_aspect = function (c) {
    glow(c, 50, 50, 48, '#7dffb0', 0.45);
    var Lh = [50, 22, 39, 27, 23, 5, 16, 36, 6, 52, 20, 57, 15, 70, 31, 71, 40, 88, 50, 95];
    var pts = Lh.slice();
    for (var i = Lh.length - 4; i >= 2; i -= 2) pts.push(100 - Lh[i], Lh[i + 1]);
    poly(c, pts); ink(c, lg(c, 20, 6, 80, 94, [0, '#eafff0', 0.3, '#8ff0b4', 0.7, '#2fae6a', 1, '#0f5a3a']), 3.8, 'rgba(4,34,20,0.95)');
    // darker cheek fur
    function side(s) {
      c.save(); c.translate(50, 0); c.scale(s, 1);
      poly(c, [-27, 5, -34, 36, -44, 52, -30, 57, -35, 70, -19, 71, -17, 52, -22, 34]); c.fillStyle = 'rgba(8,70,44,0.5)'; c.fill();
      poly(c, [-25, 13, -29, 32, -17, 28]); c.fillStyle = 'rgba(6,40,26,0.85)'; c.fill();              // inner ear
      // eye
      glow(c, -17, 47, 10, '#fff6a0', 0.9);
      poly(c, [-27, 42, -8, 49.5, -11, 53, -23, 50]); ink(c, '#fffbd0', 2.4, 'rgba(4,34,20,0.95)');
      c.beginPath(); c.ellipse(-16, 48.4, 1.6, 3, 0.35, 0, TAU); c.fillStyle = '#0a2a18'; c.fill();
      // brow
      line(c, [-30, 38, -7, 45]); c.strokeStyle = 'rgba(4,34,20,0.9)'; c.lineWidth = 3; c.lineCap = 'round'; c.stroke();
      c.restore();
    }
    side(1); side(-1);
    // muzzle
    poly(c, [43, 50, 57, 50, 61, 78, 50, 90, 39, 78]); c.fillStyle = 'rgba(244,255,246,0.8)'; c.fill();
    line(c, [50, 26, 50, 48]); c.strokeStyle = 'rgba(255,255,255,0.6)'; c.lineWidth = 1.4; c.stroke();
    poly(c, [43, 74, 57, 74, 53.6, 83, 46.4, 83]); ink(c, '#0a2418', 1.6);
    c.beginPath(); c.ellipse(48, 76.4, 2, 1, 0, 0, TAU); c.fillStyle = 'rgba(255,255,255,0.7)'; c.fill();
    line(c, [50, 83, 50, 89]); c.strokeStyle = '#0a2418'; c.lineWidth = 1.4; c.stroke();
    // spirit wisps
    c.save(); c.globalCompositeOperation = 'lighter'; c.strokeStyle = 'rgba(160,255,200,0.6)'; c.lineWidth = 2; c.lineCap = 'round';
    c.beginPath(); c.moveTo(8, 90); c.quadraticCurveTo(2, 74, 10, 64); c.stroke();
    c.beginPath(); c.moveTo(92, 90); c.quadraticCurveTo(98, 74, 90, 64); c.stroke();
    c.restore();
    sparkle(c, 10, 18, 4.4, '#d0ffe0'); sparkle(c, 90, 18, 4.4, '#d0ffe0');
  };

  /* ===== Blightcaller ===== */
  var FEL = '#9be24a';
  TINT.withering_curse = '#6a2fb0';
  GLYPH.withering_curse = function (c) {
    glow(c, 50, 42, 46, '#9a5aff', 0.42);
    // dark tendrils coiling up from below
    var td = [[8, 100, 0, 74, 26, 70, 12, 46], [92, 100, 100, 76, 76, 66, 90, 44], [26, 100, 30, 88, 6, 80, 6, 62], [74, 100, 70, 88, 96, 82, 95, 64]];
    for (var i = 0; i < td.length; i++) {
      var tp = cubic(td[i], 16);
      taper(c, tp, 8, 2.6, '#0b0514'); taper(c, tp, 4.2, 0.8, '#4a2590'); taper(c, tp, 1.4, 0.4, '#b08cff');
    }
    // gaunt wrist + palm
    poly(c, [41, 100, 43, 84, 34, 72, 39, 56, 62, 55, 67, 68, 58, 84, 60, 100]);
    ink(c, lg(c, 34, 54, 66, 100, [0, '#cdb6f4', 0.45, '#7d55c4', 1, '#24103e']), 3.4);
    // bony fingers: [base, knuckle, tip, claw]
    var fg = [[36, 70, 23, 63, 18, 49, 23, 38], [41, 58, 31, 39, 33, 25, 41, 13], [49, 56, 47, 33, 51, 18, 59, 7], [57, 57, 63, 37, 68, 25, 77, 16], [63, 64, 75, 51, 81, 41, 90, 35]];
    for (i = 0; i < fg.length; i++) {
      var f = fg[i];
      line(c, [f[0], f[1], f[2], f[3], f[4], f[5]]);
      inkLine(c, lg(c, f[0], f[1], f[4], f[5], [0, '#8a62cc', 0.5, '#d9c6fa', 1, '#a585e0']), 5.4, { ink: 3.2 });
      // claw
      var cl = cubic([f[4], f[5], f[4] + (f[6] - f[4]) * 0.2, f[5] + (f[7] - f[5]) * 0.6, f[6], f[7], f[6], f[7]], 8);
      taper(c, cl, 5.6, 0.8, '#0b0514'); taper(c, cl, 2.2, 0.3, '#5a3a96');
      // knuckles
      c.beginPath(); c.arc(f[2], f[3], 3.3, 0, TAU); ink(c, '#b79ae8', 2.2);
      c.beginPath(); c.arc(f[4], f[5], 2.6, 0, TAU); ink(c, '#9a7ad6', 2);
    }
    // tendon lines
    c.strokeStyle = 'rgba(30,10,60,0.6)'; c.lineWidth = 1.2; c.lineCap = 'round';
    line(c, [43, 60, 46, 80]); c.stroke(); line(c, [50, 59, 50, 82]); c.stroke(); line(c, [57, 60, 54, 80]); c.stroke();
    // curse mark burning in the palm
    glow(c, 50, 70, 15, '#e0b0ff', 0.95);
    c.beginPath(); c.arc(50, 70, 5.4, PI * 0.2, PI * 1.9); c.strokeStyle = '#f6e8ff'; c.lineWidth = 2.2; c.stroke();
    c.beginPath(); c.arc(50, 70, 1.6, 0, TAU); c.fillStyle = '#ffffff'; c.fill();
  };

  TINT.cinder_brand = '#4f9a1a';
  GLYPH.cinder_brand = function (c) {
    glow(c, 50, 52, 48, FEL, 0.4);
    // slab of dark stone
    poly(c, [14, 32, 38, 15, 72, 18, 90, 38, 85, 76, 62, 91, 28, 88, 10, 64]);
    ink(c, lg(c, 12, 16, 88, 90, [0, '#6a6470', 0.45, '#35303c', 1, '#131016']), 3.6);
    poly(c, [14, 32, 38, 15, 72, 18, 64, 26, 40, 24, 22, 37]); c.fillStyle = 'rgba(255,255,255,0.16)'; c.fill();
    poly(c, [85, 76, 62, 91, 28, 88, 34, 81, 60, 83, 78, 71]); c.fillStyle = 'rgba(0,0,0,0.35)'; c.fill();
    // the brand: twice-broken ring around a tall lozenge with a hooked tail
    function sig() {
      c.beginPath(); c.arc(50, 55, 22, -PI * 0.36, PI * 0.34);
      c.moveTo(50 + Math.cos(PI * 0.66) * 22, 55 + Math.sin(PI * 0.66) * 22); c.arc(50, 55, 22, PI * 0.66, PI * 1.36);
      c.moveTo(50, 30); c.lineTo(61, 53); c.lineTo(50, 72); c.lineTo(39, 53); c.closePath();
      c.moveTo(50, 72); c.lineTo(50, 84); c.lineTo(58, 89);
      c.moveTo(50, 30); c.lineTo(50, 24);
    }
    c.lineCap = 'round'; c.lineJoin = 'round';
    sig(); c.lineWidth = 10.5; c.strokeStyle = '#0a0d06'; c.stroke();
    c.save(); c.shadowColor = '#8dff2a'; c.shadowBlur = 9 * (c.canvas.width / 100);
    sig(); c.lineWidth = 6.2; c.strokeStyle = '#5fc41a'; c.stroke(); c.restore();
    sig(); c.lineWidth = 3.2; c.strokeStyle = '#d4ff8a'; c.stroke();
    sig(); c.lineWidth = 1.1; c.strokeStyle = '#ffffff'; c.stroke();
    glow(c, 50, 53, 8, '#d4ff8a', 0.95); c.beginPath(); c.arc(50, 53, 2.6, 0, TAU); c.fillStyle = '#ffffff'; c.fill();
    // glowing cracks
    c.strokeStyle = '#a8f04a'; c.lineWidth = 1.3;
    line(c, [71, 55, 79, 52, 84, 58]); c.stroke(); line(c, [29, 55, 21, 59, 16, 54]); c.stroke();
    // green fire licking off the brand
    c.save(); c.globalCompositeOperation = 'lighter';
    flame(c, 50, 28, 25, 9, -PI / 2, 'rgba(230,255,170,0.95)', 'rgba(110,220,30,0)');
    flame(c, 38, 39, 20, 7, -PI * 0.68, 'rgba(200,255,120,0.9)', 'rgba(110,220,30,0)');
    flame(c, 62, 39, 20, 7, -PI * 0.32, 'rgba(200,255,120,0.9)', 'rgba(110,220,30,0)');
    c.restore();
    var em = [[24, 20, 1.8], [78, 14, 1.5], [66, 8, 1.1], [33, 9, 1.2], [88, 26, 1.2]];
    for (var i = 0; i < em.length; i++) { glow(c, em[i][0], em[i][1], em[i][2] * 3, FEL, 0.9); c.beginPath(); c.arc(em[i][0], em[i][1], em[i][2], 0, TAU); c.fillStyle = '#efffc8'; c.fill(); }
  };

  TINT.lifeleech = '#3a2a8a';
  GLYPH.lifeleech = function (c) {
    glow(c, 64, 36, 44, '#7a4aff', 0.42);
    glow(c, 20, 80, 26, FEL, 0.6);
    // life drawn out of the mote in three ribbons, swallowed by the orb
    var st = [[20, 80, 22, 50, 44, 66, 56, 40], [20, 80, 40, 76, 44, 52, 62, 46], [20, 80, 46, 92, 66, 72, 68, 50]];
    var i, sp = [];
    for (i = 0; i < 3; i++) { sp[i] = cubic(st[i], 18); taper(c, sp[i], 4.6, 10.5, '#0b0f06'); }
    for (i = 0; i < 3; i++) { taper(c, sp[i], 2, 7.4, i === 1 ? '#8fe838' : '#5fbe1e'); }
    for (i = 0; i < 3; i++) { taper(c, sp[i], 0.8, 2.6, '#eaffc0'); }
    // devouring orb
    c.beginPath(); c.arc(66, 34, 25, 0, TAU);
    ink(c, rg(c, 57, 24, 2, 30, [0, '#8a6ae0', 0.3, '#3a2180', 0.75, '#12082c', 1, '#05020c']), 3.6);
    c.save(); c.beginPath(); c.arc(66, 34, 25, 0, TAU); c.clip();
    glow(c, 56, 50, 17, FEL, 0.75);
    c.lineCap = 'round'; c.strokeStyle = 'rgba(155,226,74,0.75)'; c.lineWidth = 2.4;
    c.beginPath(); c.arc(66, 34, 15, PI * 0.45, PI * 1.25); c.stroke();
    c.strokeStyle = 'rgba(190,160,255,0.6)'; c.lineWidth = 1.8;
    c.beginPath(); c.arc(66, 34, 8.5, PI * 1.0, PI * 1.9); c.stroke();
    c.beginPath(); c.arc(66, 34, 4, 0, TAU); c.fillStyle = '#020005'; c.fill();
    c.restore();
    c.beginPath(); c.arc(66, 34, 20.5, PI * 1.08, PI * 1.5); c.strokeStyle = 'rgba(226,210,255,0.85)'; c.lineWidth = 2.2; c.lineCap = 'round'; c.stroke();
    // the life mote
    c.beginPath(); c.arc(20, 80, 8.4, 0, TAU); ink(c, rg(c, 18, 77, 0.5, 9, [0, '#ffffff', 0.5, '#d6ff9a', 1, '#5fbe1e']), 2.8, 'rgba(14,40,6,0.95)');
    sparkle(c, 20, 80, 11, '#d6ff9a');
    sparkle(c, 9, 60, 3.4, '#d6ff9a'); sparkle(c, 42, 92, 3, '#d6ff9a');
  };

  TINT.unravel = '#7a3fd0';
  GLYPH.unravel = function (c) {
    glow(c, 40, 50, 46, '#a070ff', 0.42);
    // loose threads streaming off to the right, violet and fel green
    var i, y0, x0, y1, k, pts;
    for (i = 0; i < 7; i++) {
      y0 = 23 + i * 9; x0 = 60 - Math.abs(y0 - 50) * 0.8; y1 = 7 + i * 14.4; k = (i % 2) ? 11 : -11;
      pts = cubic([x0, y0, x0 + 16, y0 + k, 78, y1 - k, 97, y1 + k * 0.4], 18);
      taper(c, pts, 8, 4, '#0b0514');
      taper(c, pts, 5, 1.8, (i % 2) ? '#86dc2c' : '#a57bff');
      taper(c, pts, 1.5, 0.5, (i % 2) ? '#ecffc8' : '#f0e4ff');
    }
    // the rune, whole on the left, fraying away on the right
    layer(c, function (l) {
      function rune() {
        poly(l, [34, 14, 64, 50, 34, 86, 6, 50]);
        l.moveTo(34, 36); l.lineTo(45, 50); l.lineTo(34, 64); l.lineTo(23, 50); l.closePath();
      }
      l.lineJoin = 'round'; l.lineCap = 'round';
      rune(); l.lineWidth = 12.5; l.strokeStyle = '#0b0514'; l.stroke();
      rune(); l.lineWidth = 7.6; l.strokeStyle = lg(l, 6, 14, 60, 86, [0, '#f2e6ff', 0.4, '#b48cff', 1, '#5a2fb0']); l.stroke();
      rune(); l.lineWidth = 1.8; l.strokeStyle = 'rgba(255,255,255,0.85)'; l.stroke();
      l.globalCompositeOperation = 'destination-out';
      l.fillStyle = lg(l, 40, 0, 64, 0, [0, 'rgba(0,0,0,0)', 1, 'rgba(0,0,0,1)']); l.fillRect(40, 0, 60, 100);
      l.globalCompositeOperation = 'source-over';
    });
    // torn fragments
    var fr = [[60, 34, 0.7, 3.4], [66, 62, -0.5, 3], [72, 46, 0.2, 2.6]];
    for (i = 0; i < fr.length; i++) (function (s) { local(c, s[0], s[1], s[2], function () { poly(c, [-s[3], -1.4, s[3], -0.6, s[3] * 0.5, 1.6, -s[3] * 0.7, 1.2]); ink(c, '#e6d4ff', 2); }); })(fr[i]);
    sparkle(c, 93, 22, 4, '#d6ff9a'); sparkle(c, 92, 78, 3.4, '#e0ccff');
  };

  TINT.terrify = '#35164f';
  GLYPH.terrify = function (c) {
    glow(c, 50, 46, 46, '#8d6bff', 0.36);
    // spectral streamers trailing upward behind the mask
    var wp = [[26, 30, 8, 26, 16, 10, 4, 4], [74, 30, 92, 26, 84, 10, 96, 4], [20, 54, 2, 52, 10, 36, 2, 28], [80, 54, 98, 52, 90, 36, 98, 28]];
    for (var i = 0; i < wp.length; i++) taper(c, cubic(wp[i], 14), 7, 0.8, 'rgba(190,170,250,0.5)');
    layer(c, function (l) {
      // gaunt mask
      l.beginPath(); l.moveTo(50, 7);
      l.bezierCurveTo(80, 7, 88, 40, 76, 62); l.bezierCurveTo(70, 80, 60, 97, 50, 97);
      l.bezierCurveTo(40, 97, 30, 80, 24, 62); l.bezierCurveTo(12, 40, 20, 7, 50, 7); l.closePath();
      ink(l, lg(l, 18, 8, 82, 92, [0, '#fbf6ff', 0.45, '#c2b0ea', 1, '#4e3c86']), 3.6);
      // brow shadow + cheek hollows
      l.fillStyle = 'rgba(60,36,110,0.4)';
      l.beginPath(); l.ellipse(29, 64, 5, 12, 0.35, 0, TAU); l.fill(); l.beginPath(); l.ellipse(71, 64, 5, 12, -0.35, 0, TAU); l.fill();
      l.beginPath(); l.moveTo(34, 12); l.bezierCurveTo(24, 20, 20, 32, 22, 44); l.strokeStyle = 'rgba(255,255,255,0.8)'; l.lineWidth = 1.8; l.lineCap = 'round'; l.stroke();
      // lower edge frays into mist
      l.globalCompositeOperation = 'destination-out';
      l.fillStyle = lg(l, 0, 86, 0, 100, [0, 'rgba(0,0,0,0)', 1, 'rgba(0,0,0,0.9)']); l.fillRect(0, 86, 100, 14);
      l.globalCompositeOperation = 'source-over';
    });
    // hollow, anguished eyes lit fel green
    function eye(s) {
      c.save(); c.translate(50, 0); c.scale(s, 1);
      c.beginPath(); c.moveTo(-5, 42); c.bezierCurveTo(-10, 26, -24, 24, -29, 36); c.bezierCurveTo(-30, 48, -22, 54, -14, 52); c.bezierCurveTo(-9, 50, -5, 47, -5, 42); c.closePath();
      ink(c, '#05020c', 2.6);
      c.save(); c.clip();
      glow(c, -17, 44, 13, '#8dff2a', 1);
      c.beginPath(); c.ellipse(-17, 45, 4.2, 5, 0, 0, TAU); c.fillStyle = '#eaffc0'; c.fill();
      c.restore(); c.restore();
    }
    eye(1); eye(-1);
    glow(c, 33, 44, 15, FEL, 0.4); glow(c, 67, 44, 15, FEL, 0.4);
    // nose slits
    c.fillStyle = '#12082a'; poly(c, [48.6, 52, 46, 60, 49, 60]); c.fill(); poly(c, [51.4, 52, 54, 60, 51, 60]); c.fill();
    // the scream
    c.beginPath(); c.moveTo(50, 63); c.bezierCurveTo(62, 63, 63, 76, 60, 84); c.bezierCurveTo(57, 93, 43, 93, 40, 84); c.bezierCurveTo(37, 76, 38, 63, 50, 63); c.closePath();
    ink(c, rg(c, 50, 82, 1, 20, [0, '#2c5a12', 0.5, '#0a0614', 1, '#020005']), 2.8);
    c.strokeStyle = 'rgba(250,244,255,0.7)'; c.lineWidth = 1.2; c.lineCap = 'round';
    line(c, [41, 20, 46, 26]); c.stroke(); line(c, [59, 20, 54, 26]); c.stroke(); line(c, [50, 16, 50, 24]); c.stroke();
  };

  TINT.umbral_ward = '#4a2a9a';
  GLYPH.umbral_ward = function (c) {
    glow(c, 50, 50, 50, '#7a4aff', 0.5);
    // living-shadow bubble
    c.beginPath(); c.arc(50, 51, 39, 0, TAU);
    ink(c, rg(c, 38, 36, 3, 50, [0, '#8f6ee6', 0.4, '#3d2186', 0.8, '#160a38', 1, '#07030f']), 3.6);
    c.save(); c.beginPath(); c.arc(50, 51, 39, 0, TAU); c.clip();
    // shadow currents sliding over the surface
    c.lineCap = 'round'; c.strokeStyle = 'rgba(10,4,26,0.55)'; c.lineWidth = 5;
    c.beginPath(); c.arc(30, 70, 40, -PI * 0.55, -PI * 0.05); c.stroke();
    c.beginPath(); c.arc(74, 26, 40, PI * 0.45, PI * 0.95); c.stroke();
    // warded figure inside
    c.lineJoin = 'round';
    line(c, [42, 54, 30, 44, 27, 30]); c.strokeStyle = 'rgba(180,150,255,0.75)'; c.lineWidth = 7.4; c.stroke(); c.strokeStyle = '#07030f'; c.lineWidth = 5; c.stroke();
    line(c, [58, 54, 70, 44, 73, 30]); c.strokeStyle = 'rgba(180,150,255,0.75)'; c.lineWidth = 7.4; c.stroke(); c.strokeStyle = '#07030f'; c.lineWidth = 5; c.stroke();
    person(c, 50, 84, 50); c.strokeStyle = 'rgba(180,150,255,0.75)'; c.lineWidth = 2.4; c.stroke(); c.fillStyle = '#07030f'; c.fill();
    c.fillStyle = lg(c, 0, 12, 0, 50, [0, 'rgba(255,255,255,0.2)', 1, 'rgba(255,255,255,0)']); c.fillRect(0, 12, 100, 38);
    c.restore();
    // violet inner rim + fel-green glints
    c.lineCap = 'round';
    c.beginPath(); c.arc(50, 51, 35, 0, TAU); c.strokeStyle = 'rgba(170,140,255,0.5)'; c.lineWidth = 1.4; c.stroke();
    var gl = [[PI * 1.08, PI * 1.42], [PI * 0.06, PI * 0.36], [PI * 0.62, PI * 0.78], [PI * 1.62, PI * 1.76]];
    for (var i = 0; i < gl.length; i++) {
      c.beginPath(); c.arc(50, 51, 38.4, gl[i][0], gl[i][1]);
      c.save(); c.shadowColor = '#8dff2a'; c.shadowBlur = 6 * (c.canvas.width / 100); c.strokeStyle = FEL; c.lineWidth = 3.4; c.stroke(); c.restore();
      c.strokeStyle = '#f0ffd0'; c.lineWidth = 1.1; c.stroke();
    }
    c.beginPath(); c.ellipse(33, 30, 9, 4.4, -0.75, 0, TAU); c.fillStyle = 'rgba(255,255,255,0.4)'; c.fill();
    sparkle(c, 16, 34, 5, '#d6ff9a'); sparkle(c, 85, 67, 4.4, '#d6ff9a');
  };

  /* ===== Everyone ===== */
  TINT.unbound = '#e9b44c';
  GLYPH.unbound = function (c) {
    glow(c, 50, 50, 48, '#fff0b0', 0.6);
    rays(c, 50, 50, 6, 60, 14, '#fff6c8', 0.6, 0.3);
    var a = PI / 4;
    chainLink(c, 9, 9, a, 24, 14, false);
    chainLink(c, 22, 22, a, 20, 13, true);
    chainLink(c, 91, 91, a, 24, 14, false);
    chainLink(c, 78, 78, a, 20, 13, true);
    // the snapped link: two bent halves flung apart
    function halfLink(x, y, rot) {
      local(c, x, y, rot, function () {
        c.beginPath(); c.moveTo(12, -8); c.lineTo(-2, -8); c.arc(-2, 0, 8, -PI / 2, PI / 2, true); c.lineTo(9, 8);
        c.lineCap = 'butt'; c.lineJoin = 'round';
        c.lineWidth = 8.4; c.strokeStyle = INK; c.stroke();
        c.lineWidth = 5.2; c.strokeStyle = lg(c, 0, -8, 0, 8, STEEL); c.stroke();
        c.beginPath(); c.moveTo(10, -9.2); c.lineTo(-2, -9.2); c.arc(-2, 0, 9.2, -PI / 2, -PI, true);
        c.lineWidth = 1.1; c.strokeStyle = 'rgba(255,255,255,0.85)'; c.stroke();
      });
    }
    halfLink(33, 35, a + 0.28); halfLink(67, 65, a + PI + 0.28);
    // burst of freedom
    glow(c, 50, 50, 24, '#ffffff', 0.95);
    burstPath(c, 50, 50, 20, 7, 10, 0.16); ink(c, rg(c, 50, 50, 1, 20, [0, '#ffffff', 0.45, '#fff3b0', 1, '#ffb02e']), 2.6, 'rgba(110,50,4,0.95)');
    burstPath(c, 50, 50, 10, 4, 10, 0.47); c.fillStyle = '#ffffff'; c.fill();
    // flying shards
    var sh = [[70, 26, 0.5, 5], [28, 72, 0.4, 5], [80, 44, 1.2, 3.6], [22, 54, 1.9, 3.6], [58, 82, 2.4, 3], [42, 16, 0.9, 3]];
    for (var i = 0; i < sh.length; i++) (function (s) { local(c, s[0], s[1], s[2], function () { poly(c, [-s[3], -1.6, s[3], -0.6, s[3] * 0.6, 1.8, -s[3] * 0.8, 1.4]); ink(c, '#e8eef6', 2); }); })(sh[i]);
  };

  /* ------------------------------------------------------------------ Grovekeeper */
  var SAP = '#8fe06a', BARK = [0, '#a8845a', 0.5, '#6a4e36', 1, '#2e2016'];
  function gkLeaf(c, x, y, len, w, ang, c0, c1, lw) {   // pointed leaf from its stem end along `ang`, with a midrib
    local(c, x, y, ang, function () {
      c.beginPath(); c.moveTo(0, 0); c.bezierCurveTo(len * 0.25, -w, len * 0.75, -w * 0.8, len, 0); c.bezierCurveTo(len * 0.75, w * 0.8, len * 0.25, w, 0, 0); c.closePath();
      ink(c, lg(c, 0, -w, len, w, [0, c0, 1, c1]), lw === undefined ? 2.6 : lw);
      line(c, [len * 0.1, 0, len * 0.88, 0]); c.strokeStyle = 'rgba(255,255,255,0.5)'; c.lineWidth = 0.9; c.stroke();
    });
  }
  function gkThorn(c, x, y, len, w, ang, tip) {         // hooked thorn, base at (x,y)
    local(c, x, y, ang, function () {
      c.beginPath(); c.moveTo(-len * 0.18, -w); c.quadraticCurveTo(len * 0.5, -w * 0.7, len, 0); c.quadraticCurveTo(len * 0.45, w * 0.2, -len * 0.18, w); c.quadraticCurveTo(len * 0.05, 0, -len * 0.18, -w); c.closePath();
      ink(c, lg(c, 0, 0, len, 0, [0, '#7a5a34', 0.55, '#ead9a8', 1, tip || '#fffbe6']), 2.6);
    });
  }
  TINT.thornlash = '#3f8f2c';
  GLYPH.thornlash = function (c) {
    glow(c, 56, 44, 44, SAP, 0.34);
    // the lash: a vine whipping up from the lower left
    var v = cubic([4, 92, 30, 96, 66, 84, 80, 40], 22);
    taper(c, v, 11, 4.4, INK); taper(c, v, 7.4, 2.2, '#3f8a30'); taper(c, cubic([5, 90.5, 30, 93.5, 64, 82, 78.6, 41], 22), 2, 0.6, '#a6e070');
    gkLeaf(c, 26, 92, 13, 4.6, -2.2, '#9ad15a', '#2f6b2c', 2.2); gkLeaf(c, 52, 87, 12, 4.2, 0.9, '#7cc552', '#2f6b2c', 2.2);
    // speed streaks
    c.lineCap = 'round'; c.strokeStyle = 'rgba(220,255,190,0.6)';
    var sk = [[30, 58, 46, 44, 2], [22, 40, 40, 25, 1.6], [50, 70, 62, 59, 1.6], [16, 22, 27, 13, 1.2]];
    for (var i = 0; i < sk.length; i++) { c.lineWidth = sk[i][4]; line(c, [sk[i][0], sk[i][1], sk[i][2], sk[i][3]]); c.stroke(); }
    // three thorns loosed along the arc
    gkThorn(c, 34, 40, 30, 6.2, -0.72); gkThorn(c, 54, 52, 30, 6.2, -0.5); gkThorn(c, 60, 28, 32, 6.6, -0.95);
    sparkle(c, 88, 12, 6, '#f4ffd8');
  };
  TINT.briar_swarm = '#7a2f2a';
  GLYPH.briar_swarm = function (c) {
    glow(c, 50, 50, 44, '#c8463a', 0.3);
    // coiled bramble (two and a quarter turns), thorns pointing out along it
    var pts = [], th = [], i, a, r, n = 60;
    for (i = 0; i <= n; i++) { a = -0.6 + i / n * TAU * 2.25; r = 39 - 27 * i / n; pts.push(50 + Math.cos(a) * r, 51 + Math.sin(a) * r * 0.94); if (i % 5 === 2 && i < n - 4) th.push([a, r]); }
    taper(c, pts, 10.5, 6, INK); taper(c, pts, 7, 3.2, '#4c6a2a');
    c.save(); c.translate(-1, -1.2); taper(c, pts, 1.8, 0.8, '#a2c458'); c.restore();
    for (i = 0; i < th.length; i++) {
      a = th[i][0]; r = th[i][1] + 2.5;
      gkThorn(c, 50 + Math.cos(a) * r, 51 + Math.sin(a) * r * 0.94, 13.5 - i * 0.45, 3.6, a + (i % 2 ? 0.5 : -0.4), '#e0362a');
    }
    // buds of blood at the heart of the coil
    drop(c, 50, 53, 5.2, '#e0362a'); sparkle(c, 47.6, 50, 3.4, '#ffd8d0');
    gkLeaf(c, 84, 78, 12, 4.4, 0.7, '#7cc552', '#2f5a24', 2.2); gkLeaf(c, 15, 22, 11, 4, -2.4, '#7cc552', '#2f5a24', 2.2);
  };
  TINT.strangleroot = '#6a4a26';
  GLYPH.strangleroot = function (c) {
    glow(c, 50, 58, 44, '#b98a4a', 0.3);
    function root(p, w0, w1) { var q = cubic(p, 18); taper(c, q, w0 + 3.4, w1 + 2.6, INK); taper(c, q, w0, w1, '#7a5a34'); c.save(); c.translate(-0.9, -0.9); taper(c, q, w0 * 0.28, 0.5, '#c9a36a'); c.restore(); }
    // roots behind the leg
    root([82, 98, 92, 74, 72, 62, 60, 56], 8, 5); root([10, 98, 0, 70, 26, 66, 38, 52], 8, 5);
    // armoured boot and shin, caught mid-stride
    c.beginPath(); c.moveTo(38, 2); c.lineTo(62, 2); c.lineTo(60, 44); c.bezierCurveTo(62, 56, 76, 60, 86, 64); c.bezierCurveTo(92, 67, 92, 76, 86, 78); c.lineTo(38, 78); c.bezierCurveTo(33, 78, 32, 72, 34, 66); c.bezierCurveTo(38, 52, 38, 30, 38, 2); c.closePath();
    ink(c, steel(c, 30, 4, 90, 80), 3.6);
    rr(c, 33, 76, 57, 6.4, 2.4); ink(c, lg(c, 0, 76, 0, 83, [0, '#5a4630', 1, '#22180e']), 2.6);
    c.strokeStyle = 'rgba(20,24,34,0.6)'; c.lineWidth = 1.4; line(c, [38.6, 20, 61, 20]); c.stroke(); line(c, [38.4, 42, 60.4, 42]); c.stroke(); line(c, [60, 58, 52, 74]); c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.75)'; c.lineWidth = 1.8; line(c, [42, 6, 42, 40]); c.stroke();
    // roots across the front, gripping
    root([20, 100, 14, 78, 40, 74, 64, 60], 9, 4.6); root([64, 60, 74, 50, 56, 40, 36, 38], 4.6, 3.2); root([36, 38, 28, 30, 46, 24, 64, 26], 3.2, 2);
    root([70, 100, 76, 86, 58, 84, 40, 68], 8, 4); root([40, 68, 30, 58, 34, 52, 44, 50], 4, 2.2);
    root([46, 100, 44, 92, 52, 90, 56, 86], 5, 2.4);
    gkThorn(c, 30, 76, 9, 3, -2.5); gkThorn(c, 62, 84, 9, 3, 0.5); gkThorn(c, 66, 52, 8, 2.6, -0.3);
    gkLeaf(c, 64, 26, 11, 4, -0.5, '#9ad15a', '#2f6b2c', 2.2);
    // broken earth
    c.fillStyle = 'rgba(20,12,6,0.55)'; poly(c, [0, 100, 0, 92, 12, 95, 26, 90, 40, 96, 58, 92, 74, 96, 90, 91, 100, 94, 100, 100]); c.fill();
  };
  TINT.verdant_mend = '#58c46a';
  GLYPH.verdant_mend = function (c) {
    glow(c, 50, 42, 46, '#d8ff9a', 0.5);
    rays(c, 50, 40, 16, 46, 12, '#f4ffd0', 0.3, 0.26, 0.09);
    // open hand, palm up: fingers fanned to the right, thumb lifted on the left
    var SKN = lg(c, 10, 50, 90, 96, [0, '#f6d3ae', 0.5, '#d9a274', 1, '#8a5636']), fg = [[60, 70, 86, 50, 9], [66, 76, 94, 63, 9.4], [66, 83, 93, 79, 9], [60, 89, 82, 92, 8], [30, 72, 13, 55, 9.6]], i;
    for (i = 0; i < fg.length; i++) { line(c, [fg[i][0], fg[i][1], fg[i][2], fg[i][3]]); inkLine(c, i === 4 ? '#e6b88e' : '#d9a274', fg[i][4], { ink: 3.4 }); line(c, [fg[i][0], fg[i][1] - 1.6, fg[i][2] - 1, fg[i][3] - 1.6]); c.strokeStyle = 'rgba(255,236,214,0.55)'; c.lineWidth = 1.6; c.stroke(); }
    c.beginPath(); c.moveTo(22, 70); c.bezierCurveTo(24, 62, 36, 60, 48, 62); c.bezierCurveTo(60, 62, 70, 66, 70, 78); c.bezierCurveTo(70, 92, 56, 97, 44, 96); c.bezierCurveTo(30, 95, 20, 84, 22, 70); c.closePath();
    ink(c, SKN, 3.4);
    c.beginPath(); c.moveTo(27, 76); c.bezierCurveTo(30, 86, 40, 91, 52, 90); c.strokeStyle = 'rgba(110,62,36,0.6)'; c.lineWidth = 1.5; c.lineCap = 'round'; c.stroke();
    // little mound of soil and the sprout
    c.beginPath(); c.ellipse(46, 75, 12, 5, 0, PI, TAU); c.closePath(); ink(c, '#4a321e', 2.2);
    var st = cubic([46, 74, 44, 58, 52, 44, 50, 30], 12); taper(c, st, 6.4, 4.4, INK); taper(c, st, 3.4, 2, '#6fbf44');
    gkLeaf(c, 50, 36, 27, 10.5, -0.5, '#d6ff9a', '#3f9a34', 3); gkLeaf(c, 50, 40, 24, 9.5, PI + 0.42, '#b6f07a', '#2f7a2c', 3);
    gkLeaf(c, 50, 31, 15, 5.4, -PI / 2 - 0.1, '#eaffc0', '#5fae4a', 2.4);
    glow(c, 50, 30, 16, '#f4ffd0', 0.6);
    sparkle(c, 22, 30, 6, '#ffffff'); sparkle(c, 82, 26, 5, '#f4ffd8'); sparkle(c, 70, 44, 3.4, '#ffffff', 0.4);
  };
  TINT.slumberspore = '#7b6fc4';
  GLYPH.slumberspore = function (c) {
    glow(c, 40, 60, 46, '#b9a8ff', 0.32);
    // crescent moon
    layer(c, function (l) {
      l.beginPath(); l.arc(74, 24, 17, 0, TAU); ink(l, lg(l, 58, 8, 90, 40, [0, '#fffbe0', 1, '#e0c06a']), 3.2);
      l.globalCompositeOperation = 'destination-out'; l.beginPath(); l.arc(82.5, 18.5, 15.5, 0, TAU); l.fill(); l.globalCompositeOperation = 'source-over';
    });
    c.beginPath(); c.arc(82.5, 18.5, 15.5, 1.26, 3.3); c.strokeStyle = INK; c.lineWidth = 1.8; c.stroke();
    glow(c, 68, 26, 20, '#fff2b0', 0.3);
    // puffball: stubby stem, round warted cap split open at the crown
    c.beginPath(); c.moveTo(22, 98); c.bezierCurveTo(26, 86, 26, 80, 24, 74); c.lineTo(48, 74); c.bezierCurveTo(46, 80, 46, 86, 50, 98); c.closePath();
    ink(c, lg(c, 22, 74, 50, 98, [0, '#f2e8d8', 1, '#9a8a7a']), 3.2);
    c.beginPath(); c.moveTo(6, 66); c.bezierCurveTo(4, 44, 22, 32, 30, 34); c.lineTo(33, 41); c.lineTo(37, 33); c.lineTo(41, 41); c.lineTo(45, 34);
    c.bezierCurveTo(60, 36, 70, 50, 66, 68); c.bezierCurveTo(58, 82, 14, 82, 6, 66); c.closePath();
    ink(c, rg(c, 28, 48, 3, 40, [0, '#f6ecff', 0.55, '#c2b0ea', 1, '#6a58a8']), 3.6);
    c.fillStyle = 'rgba(255,255,255,0.55)'; var w = [[18, 52, 3.4], [28, 62, 2.6], [50, 58, 3], [14, 66, 2.2], [42, 70, 2.4], [56, 46, 2.2]];
    for (var i = 0; i < w.length; i++) { c.beginPath(); c.arc(w[i][0], w[i][1], w[i][2], 0, TAU); c.fill(); }
    c.beginPath(); c.moveTo(30, 35); c.lineTo(33, 42); c.lineTo(37, 34); c.lineTo(41, 42); c.lineTo(45, 35); c.lineTo(42, 46); c.lineTo(33, 46); c.closePath(); c.fillStyle = '#2a1c4a'; c.fill();
    // spores drifting up toward the moon
    var sp = [[38, 26, 4.2], [46, 14, 3.2], [28, 16, 2.6], [56, 30, 2.8], [52, 4, 2.2], [66, 48, 3.4], [80, 56, 2.6], [76, 70, 3.6], [90, 80, 2.4], [62, 84, 2.2], [20, 6, 1.8]];
    taper(c, cubic([37, 38, 30, 22, 50, 18, 48, 2], 14), 5, 0.6, 'rgba(214,200,255,0.4)'); taper(c, cubic([42, 40, 64, 40, 70, 60, 90, 66], 14), 5, 0.6, 'rgba(214,200,255,0.4)');
    for (i = 0; i < sp.length; i++) { glow(c, sp[i][0], sp[i][1], sp[i][2] * 3, '#d8ccff', 0.7); c.beginPath(); c.arc(sp[i][0], sp[i][1], sp[i][2], 0, TAU); ink(c, rg(c, sp[i][0] - 1, sp[i][1] - 1, 0.2, sp[i][2], [0, '#ffffff', 1, '#b6a2f2']), 1.6); }
  };
  TINT.wildstride = '#c9a03c';
  GLYPH.wildstride = function (c) {
    glow(c, 54, 46, 46, '#ffe08a', 0.36);
    // speed lines + kicked-up leaves trailing behind
    c.lineCap = 'round';
    var sl = [[2, 34, 26, 34, 2.6], [0, 46, 20, 46, 3.4], [4, 58, 16, 58, 2.4], [8, 24, 22, 24, 1.6], [2, 70, 12, 70, 1.6]];
    for (var i = 0; i < sl.length; i++) { line(c, [sl[i][0], sl[i][1], sl[i][2], sl[i][3]]); c.strokeStyle = 'rgba(255,244,200,0.7)'; c.lineWidth = sl[i][4]; c.stroke(); }
    gkLeaf(c, 8, 84, 10, 3.6, -0.5, '#b6f07a', '#3f8a30', 2); gkLeaf(c, 20, 14, 9, 3.2, 0.3, '#ffe08a', '#b5742c', 2);
    var F = lg(c, 10, 20, 90, 80, [0, '#fff6d4', 0.5, '#f0c860', 1, '#a86a1e']);
    // far-side legs
    poly(c, [56, 50, 68, 62, 64, 74, 68, 75, 74, 62, 64, 46]); ink(c, '#9a6a22', 2.8);
    poly(c, [34, 52, 26, 66, 16, 76, 20, 79, 31, 69, 41, 55]); ink(c, '#9a6a22', 2.8);
    // antlers
    function beam(p, w) { c.beginPath(); c.moveTo(p[0], p[1]); for (var j = 2; j < p.length; j += 4) c.quadraticCurveTo(p[j], p[j + 1], p[j + 2], p[j + 3]); inkLine(c, '#fbf4e2', w, { ink: 2.6 }); }
    beam([72, 22, 66, 14, 56, 9, 48, 9], 2.8); beam([66, 15, 64, 8, 66, 3], 2.2); beam([58, 10, 55, 5, 56, 1], 2); beam([73, 21, 76, 13, 73, 6], 2.4); beam([75, 14, 80, 10, 82, 5], 1.9);
    // the stag, stretched out in full leap
    c.beginPath(); c.moveTo(90, 31); c.lineTo(80, 24); c.lineTo(76, 17); c.lineTo(73, 24);
    c.bezierCurveTo(69, 32, 63, 37, 55, 38); c.bezierCurveTo(45, 37, 35, 36, 27, 40); c.lineTo(20, 35); c.lineTo(22, 44);
    c.bezierCurveTo(20, 50, 13, 55, 4, 58); c.lineTo(3, 63); c.lineTo(11, 62); c.bezierCurveTo(20, 60, 27, 57, 33, 54);
    c.bezierCurveTo(42, 57, 52, 56, 60, 53); c.lineTo(76, 62); c.lineTo(91, 60); c.lineTo(92, 55); c.lineTo(79, 55); c.lineTo(70, 46);
    c.bezierCurveTo(74, 43, 76, 40, 78, 36); c.lineTo(87, 37); c.closePath();
    ink(c, F, 3.6);
    c.beginPath(); c.moveTo(30, 42); c.bezierCurveTo(40, 40, 52, 41, 60, 42); c.strokeStyle = 'rgba(255,255,255,0.7)'; c.lineWidth = 1.6; c.stroke();
    c.fillStyle = INK; c.beginPath(); c.arc(81.4, 28.6, 1.3, 0, TAU); c.fill();
    poly(c, [20, 35, 22, 44, 26, 41]); c.fillStyle = '#fffbe6'; c.fill();
    sparkle(c, 92, 12, 5, '#fffbe0');
  };
  TINT.barkhide = '#7a5a34';
  GLYPH.barkhide = function (c) {
    glow(c, 50, 50, 46, '#c9a36a', 0.3);
    // shield of living bark
    heater(c, 50, 8, 70, 86); ink(c, lg(c, 15, 8, 85, 94, BARK), 3.8);
    c.save(); heater(c, 50, 8, 70, 86); c.clip();
    // furrowed plates
    var fx = [24, 34, 45, 57, 67, 77], i;
    for (i = 0; i < fx.length; i++) {
      c.beginPath(); c.moveTo(fx[i], 6); c.bezierCurveTo(fx[i] + 5, 28, fx[i] - 5, 50, fx[i] + (i % 2 ? 3 : -2), 96);
      c.strokeStyle = 'rgba(26,16,8,0.85)'; c.lineWidth = 3; c.stroke();
      c.save(); c.translate(1.8, 0); c.strokeStyle = 'rgba(214,176,124,0.55)'; c.lineWidth = 1.1; c.stroke(); c.restore();
    }
    c.strokeStyle = 'rgba(26,16,8,0.7)'; c.lineWidth = 1.6; c.lineCap = 'round';
    var ck = [[28, 24, 33, 30], [38, 62, 44, 66], [60, 20, 66, 26], [70, 54, 75, 50], [48, 80, 54, 84], [27, 46, 31, 52]];
    for (i = 0; i < ck.length; i++) { line(c, ck[i]); c.stroke(); }
    // knot
    for (i = 0; i < 3; i++) { c.beginPath(); c.ellipse(51, 44, 12 - i * 4, 15 - i * 5, 0.15, 0, TAU); c.strokeStyle = i === 2 ? 'rgba(18,10,4,0.95)' : 'rgba(26,16,8,0.8)'; c.lineWidth = i === 2 ? 4 : 2.2; c.stroke(); }
    c.fillStyle = 'rgba(255,255,255,0.14)'; c.fillRect(0, 0, 40, 100);
    // moss creeping up from the point
    c.fillStyle = '#5f8a3a'; var ms = [[50, 90, 9], [40, 82, 6], [60, 83, 6.5], [50, 80, 5]];
    for (i = 0; i < ms.length; i++) { c.beginPath(); c.arc(ms[i][0], ms[i][1], ms[i][2], 0, TAU); c.fill(); }
    c.fillStyle = '#9ad15a'; for (i = 0; i < ms.length; i++) { c.beginPath(); c.arc(ms[i][0] - 1.6, ms[i][1] - 1.8, ms[i][2] * 0.42, 0, TAU); c.fill(); }
    c.restore();
    heater(c, 50, 8, 70, 86); c.strokeStyle = 'rgba(255,236,200,0.35)'; c.lineWidth = 1.2; c.stroke();
    // a shoot breaking out at the shoulder
    var st = cubic([74, 20, 80, 16, 82, 10, 80, 4], 8); taper(c, st, 5.4, 3.6, INK); taper(c, st, 2.8, 1.6, '#6fbf44');
    gkLeaf(c, 80, 9, 15, 5.6, -0.25, '#d6ff9a', '#3f9a34', 2.6); gkLeaf(c, 79, 12, 13, 5, PI + 0.5, '#b6f07a', '#2f7a2c', 2.6);
    sparkle(c, 22, 18, 5, '#fff2d0');
  };

  /* ------------------------------------------------------------------ class crests */
  function crestBase(c, col, acc) {
    glow(c, 50, 48, 48, col, 0.34);
    // banner tails behind the shield
    poly(c, [12, 26, 30, 22, 30, 62, 21, 54, 12, 62]); ink(c, lg(c, 12, 22, 30, 62, [0, mix(col, '#ffffff', 0.15), 1, mix(col, '#000000', 0.55)]), 3);
    poly(c, [88, 26, 70, 22, 70, 62, 79, 54, 88, 62]); ink(c, lg(c, 70, 22, 88, 62, [0, mix(col, '#000000', 0.1), 1, mix(col, '#000000', 0.65)]), 3);
    heater(c, 50, 9, 66, 84); ink(c, lg(c, 17, 9, 83, 93, [0, mix(acc, '#ffffff', 0.55), 0.5, acc, 1, mix(acc, '#000000', 0.6)]), 3.6);
    heater(c, 50, 14.6, 55, 72.5); ink(c, lg(c, 22, 14, 78, 88, [0, mix(col, '#ffffff', 0.28), 0.45, col, 1, mix(col, '#000000', 0.62)]), 1.4, 'rgba(10,6,4,0.8)');
    c.save(); heater(c, 50, 14.6, 55, 72.5); c.clip();
    c.fillStyle = 'rgba(0,0,0,0.2)'; c.fillRect(50, 0, 50, 100);
    c.fillStyle = lg(c, 0, 14, 0, 44, [0, 'rgba(255,255,255,0.22)', 1, 'rgba(255,255,255,0)']); c.fillRect(0, 14, 100, 30);
    c.restore();
  }
  /* ---- defensive seventh abilities: built from an existing emblem, re-hued, with a small mark on top ---- */
  function derived(id, base, tint, mark) {
    TINT[id] = tint;
    GLYPH[id] = function (c, col, acc) {
      GLYPH[base](c, col, acc);
      c.save(); c.globalCompositeOperation = 'hue'; c.fillStyle = tint; c.fillRect(-10, -10, 120, 120); c.restore();
      if (mark) { c.save(); mark(c); c.restore(); }
    };
  }
  function crossMark(col) { return function (c) {
    c.lineCap = 'round'; c.strokeStyle = 'rgba(0,0,0,0.75)'; c.lineWidth = 11;
    c.beginPath(); c.moveTo(76, 62); c.lineTo(76, 90); c.moveTo(62, 76); c.lineTo(90, 76); c.stroke();
    c.strokeStyle = col; c.lineWidth = 6.5; c.stroke();
  }; }
  function ringMark(col) { return function (c) {
    c.strokeStyle = 'rgba(0,0,0,0.6)'; c.lineWidth = 7; c.beginPath(); c.arc(50, 50, 42, 0, Math.PI * 2); c.stroke();
    c.strokeStyle = col; c.lineWidth = 3.5; c.stroke();
  }; }
  derived('unbroken', 'iron_resolve', '#d8402c', crossMark('#ffd27a'));
  derived('hoarfrost_shell', 'stasis_prism', '#7fd4ff', ringMark('#e8f8ff'));
  derived('flicker', 'phantom_guard', '#35c9b0', null);
  derived('unshaken', 'aegis_of_dawn', '#ffb347', ringMark('#fff3cf'));
  derived('hunters_remedy', 'renewing_bloom', '#c9a227', crossMark('#eaffc2'));
  derived('grave_pact', 'umbral_ward', '#63c132', ringMark('#d6ff9a'));
  // creature abilities (only ever seen as effects on you or on a creature's cast bar)
  derived('brute_smash', 'skullcrack', '#8a5a2b', null); derived('raider_howl', 'wild_aspect', '#b0502a', null);
  derived('mire_pounce', 'viper_strike', '#4f7a4a', null); derived('venom_spit', 'cinder_brand', '#6fa832', null);
  derived('barbed_arrow', 'hobbling_shot', '#7a5a3a', null); derived('snare_net', 'frost_shackle', '#8a7a55', null);
  derived('earthshaker', 'crippling_sweep', '#9a4a22', ringMark('#ffb07a')); derived('gore_charge', 'bull_rush', '#7a2e1e', null);
  derived('warlord_fury', 'iron_resolve', '#b03020', ringMark('#ffb07a')); derived('wither_bolt', 'lifeleech', '#7fd0c0', null);
  derived('soul_rot', 'withering_curse', '#5fb0a0', null); derived('hollow_gaze', 'terrify', '#9fe0d0', ringMark('#e0fff8'));
  derived('bone_ward', 'umbral_ward', '#cfc8b0', null);

  GLYPH['cls:vanguard'] = function (c, col, acc) {
    crestBase(c, col, acc);
    // horns
    function horn(s) {
      c.save(); c.translate(50, 0); c.scale(s, 1);
      c.beginPath(); c.moveTo(-6, 52); c.bezierCurveTo(-30, 54, -42, 34, -33, 6); c.bezierCurveTo(-30, 26, -22, 36, -5, 39); c.closePath();
      ink(c, lg(c, -40, 8, -6, 52, [0, '#fffaf0', 0.5, '#e6d4a8', 1, '#8f7a52']), 3.2);
      c.strokeStyle = 'rgba(90,70,40,0.55)'; c.lineWidth = 1.1; line(c, [-31, 30, -22, 36]); c.stroke(); line(c, [-25, 42, -16, 40]); c.stroke();
      c.restore();
    }
    horn(1); horn(-1);
    local(c, 50, 8, PI / 2, function () { sword(c, 80, 12, { grip: 15, guard: 30 }); });
  };
  GLYPH['cls:arcanist'] = function (c, col, acc) {
    crestBase(c, col, acc);
    // staff
    rr(c, 47.6, 34, 4.8, 58, 2); ink(c, lg(c, 47.6, 0, 52.4, 0, [0, '#f1f4f8', 0.5, '#aab4c4', 1, '#4b5567']), 3);
    c.beginPath(); c.moveTo(38, 50); c.quadraticCurveTo(36, 36, 50, 40); c.quadraticCurveTo(64, 36, 62, 50); c.quadraticCurveTo(56, 44, 50, 46); c.quadraticCurveTo(44, 44, 38, 50); c.closePath();
    ink(c, lg(c, 38, 36, 62, 50, [0, '#ffffff', 1, '#8e9ab0']), 2.8);
    // star
    glow(c, 50, 30, 30, acc, 0.9);
    spikes(c, 50, 30, 7, 25, 8, -PI / 2, 0.52); ink(c, rg(c, 50, 30, 2, 24, [0, '#ffffff', 0.5, mix(acc, '#ffffff', 0.5), 1, acc]), 3, 'rgba(40,10,80,0.95)');
    c.beginPath(); c.arc(50, 30, 6, 0, TAU); c.fillStyle = '#ffffff'; c.fill();
    sparkle(c, 30, 62, 4.4, '#e0d0ff'); sparkle(c, 70, 66, 3.6, '#e0d0ff');
  };
  GLYPH['cls:shade'] = function (c, col, acc) {
    crestBase(c, mix(col, '#20241a', 0.72), col);
    glow(c, 50, 50, 30, acc, 0.5);
    var o = { grip: 15, guard: 20, tip: 22, gripHi: '#5a4a8a', gripLo: '#1c1434', metal: [0, '#f1f4e0', 0.5, '#b9c24a', 1, '#55601a'] };
    local(c, 24, 20, Math.atan2(62, 50), function () { sword(c, 80, 11, o); });
    local(c, 76, 20, Math.atan2(62, -50), function () { sword(c, 80, 11, o); });
    // eyes in the dark
    glow(c, 44, 30, 5, '#7dff4a', 0.9); glow(c, 56, 30, 5, '#7dff4a', 0.9);
    poly(c, [40, 28.6, 47.6, 30.6, 41.6, 32.4]); c.fillStyle = '#e6ffc0'; c.fill();
    poly(c, [60, 28.6, 52.4, 30.6, 58.4, 32.4]); c.fill();
  };
  GLYPH['cls:lightwarden'] = function (c, col, acc) {
    crestBase(c, '#fbf3dc', '#e6b450');
    glow(c, 50, 48, 34, '#ffd24a', 0.75);
    spikes(c, 50, 48, 12, 31, 16, -PI / 2, 0.68); ink(c, rg(c, 50, 48, 8, 31, [0, '#fff6c0', 0.5, '#ffc23c', 1, '#d9801a']), 3, 'rgba(120,60,6,0.95)');
    c.beginPath(); c.arc(50, 48, 14, 0, TAU); ink(c, rg(c, 46, 44, 1, 15, [0, '#ffffff', 0.5, '#fff0a0', 1, '#f0a82e']), 2.8, 'rgba(120,60,6,0.95)');
    c.beginPath(); c.arc(50, 48, 8.6, 0, TAU); c.strokeStyle = 'rgba(160,90,10,0.7)'; c.lineWidth = 1.2; c.stroke();
    c.beginPath(); c.arc(50, 48, 10.6, PI * 1.1, PI * 1.5); c.strokeStyle = '#ffffff'; c.lineWidth = 1.6; c.lineCap = 'round'; c.stroke();
  };
  GLYPH['cls:ranger'] = function (c, col, acc) {
    crestBase(c, col, acc);
    // recurve bow
    c.beginPath(); c.moveTo(22, 34); c.bezierCurveTo(26, 22, 40, 22, 50, 30); c.bezierCurveTo(60, 22, 74, 22, 78, 34);
    c.lineJoin = 'round';
    c.lineWidth = 8; c.strokeStyle = INK; c.lineCap = 'round'; c.stroke();
    c.lineWidth = 4.8; c.strokeStyle = lg(c, 0, 22, 0, 36, [0, '#f6dca6', 1, '#96622a']); c.stroke();
    rr(c, 44.6, 24.4, 10.8, 9.6, 2.5); ink(c, lg(c, 0, 24, 0, 34, [0, '#7a4a26', 1, '#2e1a0c']), 2.6);
    // drawn string
    line(c, [22, 34, 50, 72, 78, 34]); c.strokeStyle = 'rgba(10,6,4,0.85)'; c.lineWidth = 2.4; c.stroke(); c.strokeStyle = '#fbf6e6'; c.lineWidth = 1; c.stroke();
    // arrow pointing up
    local(c, 50, 80, -PI / 2, function () { arrow(c, 70, { w: 3.2, head: 17, hw: 14, fw: 6.4, fl: 17, fletch: '#f3f0e6', fletchHi: '#ffffff' }); });
  };

  GLYPH['cls:blightcaller'] = function (c, col, acc) {
    crestBase(c, mix(col, '#140a24', 0.42), acc);
    // caged soul-flame
    glow(c, 50, 70, 20, acc, 0.95);
    dropPath(c, 50, 75, 6.4); ink(c, lg(c, 50, 60, 50, 82, [0, '#ffffff', 0.45, mix(acc, '#ffffff', 0.35), 1, mix(acc, '#000000', 0.35)]), 2.4, 'rgba(14,40,6,0.95)');
    c.lineCap = 'butt';
    for (var i = -1; i <= 1; i++) {
      line(c, [50 + i * 8.6, 59, 50 + i * 8.6, 83]); c.strokeStyle = INK; c.lineWidth = 3.4; c.stroke();
      c.strokeStyle = '#b9b2c8'; c.lineWidth = 1.3; c.stroke();
    }
    rr(c, 38.6, 56, 22.8, 4, 1.6); ink(c, steel(c, 0, 56, 0, 60), 2.4);
    rr(c, 40.6, 82, 18.8, 3.6, 1.6); ink(c, steel(c, 0, 82, 0, 85.6), 2.4);
    // horned bone mask
    function horn(s) {
      c.save(); c.translate(50, 0); c.scale(s, 1);
      c.beginPath(); c.moveTo(-8, 34); c.bezierCurveTo(-24, 36, -31, 24, -22, 11); c.bezierCurveTo(-22, 21, -17, 25, -8, 25); c.closePath();
      ink(c, lg(c, -30, 12, -8, 36, [0, '#8f84a0', 0.5, '#4a405c', 1, '#1a1226']), 3);
      c.restore();
    }
    horn(1); horn(-1);
    skull(c, 50, 34, 12.6);
    glow(c, 44.7, 35.5, 6, '#8dff2a', 1); glow(c, 55.3, 35.5, 6, '#8dff2a', 1);
    c.fillStyle = '#eaffc0'; c.beginPath(); c.arc(44.7, 35.6, 1.5, 0, TAU); c.fill(); c.beginPath(); c.arc(55.3, 35.6, 1.5, 0, TAU); c.fill();
  };

  GLYPH['cls:grovekeeper'] = function (c, col, acc) {
    crestBase(c, mix(col, '#12240c', 0.3), acc);
    // antlers rising from the foot of the shield, framing the leaf
    function antler(s) {
      c.save(); c.translate(50, 0); c.scale(s, 1);
      function beam(p, w) { c.beginPath(); c.moveTo(p[0], p[1]); for (var j = 2; j < p.length; j += 4) c.quadraticCurveTo(p[j], p[j + 1], p[j + 2], p[j + 3]); inkLine(c, lg(c, 0, 20, 0, 78, [0, '#fffbe8', 1, '#b9a67a']), w, { ink: 2.8 }); }
      beam([-3, 78, -16, 72, -19, 54, -21, 38, -15, 24], 4.2);
      beam([-18, 58, -25, 54, -26, 44], 2.8); beam([-20, 42, -26, 36, -24, 27], 2.6); beam([-17, 66, -10, 62, -9, 55], 2.6);
      c.restore();
    }
    antler(1); antler(-1);
    // oak leaf
    glow(c, 50, 46, 20, acc, 0.5);
    var R = [50, 22, 54, 27, 53, 32, 59, 33, 57, 39, 63, 42, 58, 47, 62, 53, 56, 55, 57, 61, 51.5, 62, 51.5, 71], i;
    c.beginPath(); c.moveTo(50, 22);
    for (i = 2; i < R.length - 2; i += 2) c.quadraticCurveTo(R[i], R[i + 1], (R[i] + R[i + 2]) / 2, (R[i + 1] + R[i + 3]) / 2);
    c.lineTo(51.5, 71); c.lineTo(48.5, 71);
    for (i = R.length - 4; i >= 2; i -= 2) c.quadraticCurveTo(100 - R[i], R[i + 1], 100 - (R[i] + R[i - 2]) / 2, (R[i + 1] + R[i - 1]) / 2);
    c.closePath();
    ink(c, lg(c, 38, 22, 62, 70, [0, mix(acc, '#ffffff', 0.6), 0.5, acc, 1, mix(acc, '#3a1c06', 0.55)]), 3.2);
    c.strokeStyle = mix(acc, '#3a1c06', 0.7); c.lineWidth = 1.3; c.lineCap = 'round';
    line(c, [50, 27, 50, 68]); c.stroke();
    for (i = 0; i < 3; i++) { line(c, [50, 38 + i * 9, 57 - i, 33 + i * 9]); c.stroke(); line(c, [50, 38 + i * 9, 43 + i, 33 + i * 9]); c.stroke(); }
    // seed of light at the root
    glow(c, 50, 79, 9, '#d8ff9a', 0.9); c.beginPath(); c.arc(50, 79, 2.6, 0, TAU); ink(c, '#f4ffd8', 1.8);
  };

  /* ------------------------------------------------------------------ misc */
  TINT.dampening = '#7a4ab8';
  GLYPH.dampening = function (c) {
    glow(c, 50, 50, 46, '#9a5aff', 0.34);
    // hourglass frame
    rr(c, 22, 10, 56, 9, 3); ink(c, gold(c, 0, 10, 0, 19));
    rr(c, 22, 81, 56, 9, 3); ink(c, gold(c, 0, 81, 0, 90));
    c.strokeStyle = INK; c.lineWidth = 5.4; c.lineCap = 'butt'; line(c, [27, 19, 27, 81]); c.stroke(); line(c, [73, 19, 73, 81]); c.stroke();
    c.strokeStyle = '#c8922e'; c.lineWidth = 2.6; line(c, [27, 19, 27, 81]); c.stroke(); line(c, [73, 19, 73, 81]); c.stroke();
    // glass
    c.beginPath(); c.moveTo(32, 19); c.lineTo(68, 19); c.bezierCurveTo(68, 38, 54, 44, 54, 50); c.bezierCurveTo(54, 56, 68, 62, 68, 81);
    c.lineTo(32, 81); c.bezierCurveTo(32, 62, 46, 56, 46, 50); c.bezierCurveTo(46, 44, 32, 38, 32, 19); c.closePath();
    ink(c, 'rgba(180,214,255,0.2)', 3);
    c.save(); c.clip();
    // remaining healing light (top, nearly drained) and spent ash (bottom)
    c.fillStyle = lg(c, 0, 32, 0, 50, [0, '#b6ff8a', 1, '#3fae3c']); c.beginPath(); c.moveTo(30, 34); c.quadraticCurveTo(50, 30, 70, 34); c.lineTo(56, 50); c.lineTo(44, 50); c.closePath(); c.fill();
    c.fillStyle = lg(c, 0, 62, 0, 81, [0, '#8a6ad0', 1, '#3a2470']); c.beginPath(); c.moveTo(30, 82); c.quadraticCurveTo(50, 50, 70, 82); c.closePath(); c.fill();
    c.fillStyle = '#9dff7a'; c.fillRect(49, 48, 2, 22);
    c.restore();
    c.beginPath(); c.moveTo(36, 23); c.bezierCurveTo(37, 34, 43, 40, 47, 45); c.strokeStyle = 'rgba(255,255,255,0.75)'; c.lineWidth = 1.6; c.lineCap = 'round'; c.stroke();
    // downward chevrons: healing falling away
    poly(c, [80, 40, 87, 47, 94, 40, 94, 47, 87, 54, 80, 47]); ink(c, '#ff5a4a', 2.4);
    poly(c, [80, 54, 87, 61, 94, 54, 94, 61, 87, 68, 80, 61]); ink(c, '#b3261a', 2.4);
    poly(c, [6, 40, 13, 47, 20, 40, 20, 47, 13, 54, 6, 47]); ink(c, '#ff5a4a', 2.4);
    poly(c, [6, 54, 13, 61, 20, 54, 20, 61, 13, 68, 6, 61]); ink(c, '#b3261a', 2.4);
  };

  TINT.rating = '#d8a03a';
  GLYPH.rating = function (c) {
    glow(c, 50, 50, 46, '#ffd24a', 0.4);
    // laurel wreath
    function branch(s) {
      c.save(); c.translate(50, 0); c.scale(s, 1);
      c.beginPath(); c.arc(0, 50, 34, PI * 0.56, PI * 1.36); c.strokeStyle = INK; c.lineWidth = 4; c.stroke(); c.strokeStyle = '#b8862a'; c.lineWidth = 1.6; c.stroke();
      for (var i = 0; i < 7; i++) {
        var a = PI * (0.6 + i * 0.118);
        (function (a, i) {
          local(c, Math.cos(a) * 34, 50 + Math.sin(a) * 34, a + PI / 2 + 0.75, function () {
            c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(7, -6, 15, 0); c.quadraticCurveTo(7, 5, 0, 0); c.closePath();
            ink(c, lg(c, 0, -5, 0, 5, [0, '#fff3c0', 0.5, '#e6b450', 1, '#8a5a1c']), 2.4);
          });
          local(c, Math.cos(a) * 34, 50 + Math.sin(a) * 34, a + PI / 2 - 0.55, function () {
            c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(6, -4, 11, 0); c.quadraticCurveTo(6, 4, 0, 0); c.closePath();
            ink(c, lg(c, 0, -4, 0, 4, [0, '#ffe9a6', 1, '#a06c1e']), 2.2);
          });
        })(a, i);
      }
      c.restore();
    }
    branch(1); branch(-1);
    // crown
    c.beginPath(); c.moveTo(30, 66); c.lineTo(26, 36); c.lineTo(39, 49); c.lineTo(50, 26); c.lineTo(61, 49); c.lineTo(74, 36); c.lineTo(70, 66); c.closePath();
    ink(c, lg(c, 26, 26, 74, 68, [0, '#fff6c8', 0.45, '#f0b83c', 1, '#96601a']), 3.4);
    rr(c, 28, 62, 44, 9, 2.5); ink(c, lg(c, 0, 62, 0, 71, [0, '#ffe9a6', 1, '#8a5a1c']), 3);
    var gm = [[50, 26, '#ff5a4a'], [26, 36, '#4aa3ff'], [74, 36, '#4aa3ff']];
    for (var i = 0; i < gm.length; i++) { c.beginPath(); c.arc(gm[i][0], gm[i][1], 3.6, 0, TAU); ink(c, gm[i][2], 2.4); c.beginPath(); c.arc(gm[i][0] - 1, gm[i][1] - 1, 1.1, 0, TAU); c.fillStyle = '#ffffff'; c.fill(); }
    poly(c, [50, 63.4, 53.4, 66.6, 50, 69.8, 46.6, 66.6]); c.fillStyle = '#c8301e'; c.fill();
    c.beginPath(); c.moveTo(31, 60); c.lineTo(29, 42); c.strokeStyle = 'rgba(255,255,255,0.7)'; c.lineWidth = 1.2; c.stroke();
    sparkle(c, 50, 14, 6, '#fff6c8');
  };

  /* generic fallback: a faceted rune-stone tinted by whatever colour we could resolve */
  function generic(c, tint) {
    glow(c, 50, 50, 44, tint, 0.4);
    poly(c, [50, 14, 80, 38, 68, 82, 32, 82, 20, 38]);
    ink(c, lg(c, 20, 14, 80, 84, [0, mix(tint, '#ffffff', 0.6), 0.5, tint, 1, mix(tint, '#000000', 0.65)]), 3.6);
    poly(c, [50, 14, 20, 38, 50, 46]); c.fillStyle = 'rgba(255,255,255,0.4)'; c.fill();
    poly(c, [50, 46, 80, 38, 68, 82]); c.fillStyle = 'rgba(0,0,0,0.25)'; c.fill();
    c.strokeStyle = 'rgba(255,255,255,0.6)'; c.lineWidth = 1; c.lineJoin = 'round';
    line(c, [20, 38, 50, 46, 80, 38]); c.stroke(); line(c, [32, 82, 50, 46, 68, 82]); c.stroke();
    burstPath(c, 50, 50, 12, 5, 4, 0); ink(c, '#ffffff', 2.2);
    sparkle(c, 30, 26, 6, '#ffffff');
  }

  /* ------------------------------------------------------------------ resolve + render + cache */
  function resolve(id) {
    id = String(id);
    var A = G.ABILITIES || {}, S = G.SCHOOLS || {}, C = G.CLASSES || {}, AU = G.AURAS || {};
    var r = { glyph: null, tint: '#8a8f9a', a: null, b: null };
    if (!GLYPH[id] && AU[id] && AU[id].icon && GLYPH[AU[id].icon]) id = AU[id].icon;   // aura id → its ability icon
    if (id.slice(0, 4) === 'cls:') {
      var cl = C[id.slice(4)];
      if (cl) { r.tint = mix(cl.color, '#3a3340', 0.35); r.a = cl.color; r.b = cl.accent; }
      r.glyph = GLYPH[id] || null;
      return r;
    }
    var ab = A[id];
    var school = ab ? (ab.color || S[ab.school]) : S[id];
    if (school) r.tint = school;
    if (GLYPH[id]) {
      r.glyph = GLYPH[id];
      if (TINT[id]) r.tint = school ? mix(school, TINT[id], 0.6) : TINT[id];
    }
    return r;
  }
  function hash(str) { var h = 7; for (var i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) % 9973; return h; }

  function render(id, px) {
    var cv = document.createElement('canvas'); cv.width = cv.height = px;
    var c = cv.getContext('2d');
    var r;
    try { r = resolve(id); } catch (e) { r = { glyph: null, tint: '#8a8f9a' }; }
    c.save(); c.scale(px / 100, px / 100);
    rr(c, 0, 0, 100, 100, 9); c.clip();
    paintBg(c, r.tint, hash(String(id)));
    c.save();
    try { if (r.glyph) r.glyph(c, r.a, r.b); else generic(c, r.tint); }
    catch (e) { c.restore(); c.save(); try { generic(c, r.tint); } catch (e2) { /* keep the plain tile */ } }
    c.restore();
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; c.shadowBlur = 0; c.setLineDash([]);
    paintFrame(c, r.tint);
    c.restore();
    return cv;
  }

  var cache = {}, urls = {};
  function pxFor(size) {
    var dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
    var k = Math.max(2, Math.min(3, Math.ceil(dpr)));
    return Math.max(16, Math.min(512, Math.round(size * k)));
  }
  function canvas(id, size) {
    size = +size > 0 ? +size : 44;
    var px = pxFor(size), key = id + '@' + px;
    var cv = cache[key];
    if (!cv) cv = cache[key] = render(id, px);
    return cv;
  }
  var BUCKETS = [24, 32, 44, 64, 96, 128, 192, 256];
  function draw(ctx, id, x, y, size) {
    if (!ctx || !(size > 0)) return;
    // quantise so continuously varying sizes (e.g. world-space icons) cannot grow the cache without bound
    var b = BUCKETS[BUCKETS.length - 1];
    for (var i = 0; i < BUCKETS.length; i++) if (BUCKETS[i] >= size) { b = BUCKETS[i]; break; }
    var cv = canvas(id, b);
    var sm = ctx.imageSmoothingEnabled, q = ctx.imageSmoothingQuality;
    ctx.imageSmoothingEnabled = true; if (q !== undefined) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(cv, x, y, size, size);
    ctx.imageSmoothingEnabled = sm; if (q !== undefined) ctx.imageSmoothingQuality = q;
  }
  function url(id, size) {
    size = +size > 0 ? +size : 44;
    var key = id + '@' + pxFor(size);
    if (!urls[key]) { try { urls[key] = canvas(id, size).toDataURL('image/png'); } catch (e) { urls[key] = ''; } }
    return urls[key];
  }

  G.Icons = {
    draw: draw, canvas: canvas, url: url,
    /* extras (optional): list of every hand-painted id; warm the cache for a size during loading */
    ids: function () { return Object.keys(GLYPH); },
    preload: function (size, ids) { (ids || Object.keys(GLYPH)).forEach(function (id) { canvas(id, size || 44); }); }
  };
})();
