/* 00-core.js — namespace, constants, math helpers. Loaded first. */
(function () {
  'use strict';
  var G = window.G = window.G || {};
  G.TAU = Math.PI * 2;
  // World: origin at arena centre. +x right, +y down (toward the viewer).
  G.ARENA = { rx: 820, ry: 820, square: true };   // walkable floor: a square with these half-extents
  G.VIEW = { w: 1920, h: 1080, cx: 0, cy: -80 };  // design view: x[-960,960] y[-620,460]
  // Pillars (line-of-sight blockers + collision). r = footprint radius, h = drawn height.
  G.OBSTACLES = [
    { id: 0, x: -340, y: -340, r: 46, h: 230 },
    { id: 1, x: 340, y: -340, r: 46, h: 230 },
    { id: 2, x: -340, y: 340, r: 46, h: 230 },
    { id: 3, x: 340, y: 340, r: 46, h: 230 }
  ];
  /* ---- Maps. A match picks one at random. Each map: floor size, pillars, a ground-height function, spawn/pen lines. ---- */
  function lerp01(a, b, t) { return a + (b - a) * (t < 0 ? 0 : t > 1 ? 1 : t); }
  G.MAPS = {
    crown: {
      id: 'crown', name: 'Kingsfall Colosseum', arena: { rx: 820, ry: 820, square: true },
      obstacles: G.OBSTACLES, spawnX: 655, penX: 590, flat: true,
      height: function () { return 0; }
    },
    // Three levels: ground (0), a wide middle terrace (+75) and a top platform (+150), joined by stairs on all four sides.
    sanctum: {
      id: 'sanctum', name: 'Emberfall Sanctum', arena: { rx: 820, ry: 820, square: true },
      obstacles: [
        { id: 0, x: -385, y: -385, r: 46, h: 230 }, { id: 1, x: 385, y: -385, r: 46, h: 230 },
        { id: 2, x: -385, y: 385, r: 46, h: 230 }, { id: 3, x: 385, y: 385, r: 46, h: 230 }
      ],
      spawnX: 705, penX: 645, flat: false,
      levels: { top: 150, mid: 75, topR: 170, topStairR: 290, midR: 470, midStairR: 590 },
      height: function (x, y) {
        var d = Math.max(Math.abs(x), Math.abs(y));       // square terraces
        if (d <= 170) return 150;
        if (d < 290) return lerp01(150, 75, (d - 170) / 120);
        if (d <= 470) return 75;
        if (d < 590) return lerp01(75, 0, (d - 470) / 120);
        return 0;
      }
    }
  };
  // The Shattered Reach: the big open map for the Spoils of War mode (never picked for arena matches).
  // Rocks, ruined pillars and trees are placed by a fixed seed so the collision, the bots and the scenery all agree.
  // The map is split into six kinds of region (biomeAt) with their own mix of props; a few huge landmarks, stone circles and
  // road-side waystones are placed first. Only + - * / sqrt and integer hashing are used, so every engine builds the same map.
  // `low: true` props (stumps, fallen columns) stop movement but not line of sight.
  (function () {
    var HALF = 8000, seed = 90210, obs = [], i, tries = 0, PI = Math.PI, TAU = PI * 2;
    function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
    function psin(a) {                                   // polynomial sine: identical in every JS engine
      a -= Math.floor(a / TAU) * TAU; var s = 1; if (a > PI) { a -= PI; s = -1; } if (a > PI / 2) a = PI - a;
      var q = a * a; return s * a * (1 - q / 6 * (1 - q / 20 * (1 - q / 42 * (1 - q / 72 * (1 - q / 110)))));
    }
    function pcos(a) { return psin(a + PI / 2); }
    function h2(ix, iy) { var n = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263)) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; }
    function vn(x, y) {
      var xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
      var a = h2(xi, yi), b = h2(xi + 1, yi), c = h2(xi, yi + 1), d = h2(xi + 1, yi + 1);
      return a + (b - a) * fx + (c - a + (a - b + d - c) * fx) * fy;
    }
    var BIOMES = ['pine', 'burn', 'ruins', 'crystal', 'marsh', 'meadow'];
    // region centres: x, y, biome, landmark standing at the heart of the region
    var SITES = [[0, 0, 2, null], [-2800, -2500, 5, 'obelisk'], [2800, -2700, 0, 'colossus'], [2700, 2800, 1, 'elder'], [-2700, 2700, 4, 'elder'],
      [-5800, -5600, 0, 'obelisk'], [300, -6000, 3, 'spire'], [5900, -5500, 1, 'colossus'], [6200, 200, 2, 'colossus'], [5700, 5800, 4, 'obelisk'],
      [-200, 6100, 5, 'elder'], [-5900, 5600, 0, 'elder'], [-6200, -100, 3, 'spire']];
    function biomeIx(x, y) {
      var wx = x + (vn(x / 1300 + 3.7, y / 1300 + 1.9) - 0.5) * 1700 + (vn(x / 390 + 9.1, y / 390 + 4.3) - 0.5) * 420;
      var wy = y + (vn(x / 1300 + 21.3, y / 1300 + 14.6) - 0.5) * 1700 + (vn(x / 390 + 31.7, y / 390 + 17.2) - 0.5) * 420, best = 1e18, bi = 0, k, dx, dy, d;
      for (k = 0; k < SITES.length; k++) { dx = SITES[k][0] - wx; dy = SITES[k][1] - wy; d = dx * dx + dy * dy; if (d < best) { best = d; bi = k; } }
      return SITES[bi][2];
    }
    // kind: [r, r spread, h, h spread, low]   (rock / boulder heights follow their radius)
    var KINDS = { tree: [20, 8, 260, 120], oak: [24, 8, 250, 70], dead: [16, 6, 250, 90], stump: [22, 8, 30, 14, 1], rock: [46, 48, 0, 0], boulder: [50, 40, 0, 0],
      crystal: [30, 26, 130, 110], pillar: [40, 0, 250, 0], statue: [44, 0, 230, 0], column: [46, 0, 50, 0, 1], wall: [58, 0, 150, 40], shroom: [22, 8, 200, 70],
      hay: [44, 6, 80, 10], crates: [40, 0, 72, 0], waystone: [22, 0, 200, 0], colossus: [100, 0, 250, 0], elder: [58, 0, 620, 0], obelisk: [54, 0, 520, 0], spire: [92, 0, 430, 0] };
    // per biome: how thickly it is covered, then kind / share pairs
    var MIX = [[1, 'tree', 0.62, 'boulder', 0.19, 'stump', 0.08, 'rock', 0.06, 'shroom', 0.05],
      [0.7, 'dead', 0.5, 'stump', 0.2, 'rock', 0.2, 'pillar', 0.04, 'crates', 0.06],
      [0.78, 'pillar', 0.28, 'wall', 0.18, 'column', 0.16, 'statue', 0.1, 'rock', 0.12, 'tree', 0.08, 'oak', 0.08],
      [0.62, 'crystal', 0.52, 'rock', 0.36, 'dead', 0.08, 'pillar', 0.04],
      [0.72, 'dead', 0.28, 'shroom', 0.3, 'boulder', 0.18, 'tree', 0.12, 'stump', 0.12],
      [0.42, 'oak', 0.5, 'hay', 0.12, 'rock', 0.14, 'boulder', 0.08, 'stump', 0.06, 'tree', 0.1]];
    function put(kind, x, y, lim) {
      var K = KINDS[kind], r = K[0] + rnd() * K[1], u = rnd(), h = kind === 'rock' ? Math.max(62, r * (1.1 + u * 0.9)) : kind === 'boulder' ? Math.max(62, r * (0.75 + u * 0.45)) : K[2] + u * K[3], rot = rnd() * 6.283, v = rnd(), j, dx, dy, m;
      x = Math.round(x); y = Math.round(y); r = Math.round(r); lim = HALF - (lim || 140);
      if (x < -lim || x > lim || y < -lim || y > lim || x * x + y * y <= 240 * 240 + r * r + 480 * r) return false;      // inside the wall, clear of the centre
      for (j = 0; j < obs.length; j++) { dx = obs[j].x - x; dy = obs[j].y - y; m = obs[j].r + r + 110; if (dx * dx + dy * dy < m * m) return false; }
      var o = { id: obs.length, x: x, y: y, r: r, h: Math.round(h), kind: kind, rot: rot, v: v };
      if (K[4]) o.low = true;
      obs.push(o); return true;
    }
    var k, a, j, n, s, rr;
    for (k = 1; k < SITES.length; k++) put(SITES[k][3], SITES[k][0], SITES[k][1]);                                          // landmarks
    for (k = 0; k < 8; k++) { a = 0.35 + PI / 8 + k * PI / 4; put('pillar', pcos(a) * 372, psin(a) * 372); }                 // the shrine's ring of pillars, between the roads
    for (k = 0; k < 12; k++) { a = k * TAU / 12 + 0.2; if (k !== 6) put('pillar', SITES[8][0] + pcos(a) * 430, SITES[8][1] + psin(a) * 430); }   // a stone circle round the eastern colossus
    for (k = 0; k < 9; k++) { a = k * TAU / 9; put('crystal', SITES[6][0] + pcos(a) * 330, SITES[6][1] + psin(a) * 330); put('crystal', SITES[12][0] + pcos(a + 0.3) * 330, SITES[12][1] + psin(a + 0.3) * 330); }
    for (j = 0; j < 3; j++) {                                                                                               // waystones, crates and haystacks beside the three ring roads
      rr = [0.3, 0.6, 0.85][j] * HALF; n = Math.round(TAU * rr / 620);
      for (k = 0; k < n; k++) {
        a = (k + 0.5) / n * TAU; s = k % 2 ? 1 : -1;
        var kd = k % 3 === 0 ? 'waystone' : rnd() < 0.5 ? null : biomeIx(pcos(a) * rr, psin(a) * rr) === 5 ? 'hay' : 'crates';
        if (!kd) continue;
        var d = rr * (1 + 0.065 * psin(a * 3 + 1 + rr) + 0.03 * psin(a * 5 + 2.2)) + s * (72 + KINDS[kd][0]);
        put(kd, pcos(a) * d, psin(a) * d, 200);
      }
    }
    while (obs.length < 1600 && tries++ < 150000) {
      var x = (rnd() * 2 - 1) * (HALF - 140), y = (rnd() * 2 - 1) * (HALF - 140), M = MIX[biomeIx(x, y)], q = rnd(), kind = M[M.length - 2];
      if (rnd() > M[0]) continue;
      for (i = 1; i < M.length; i += 2) { q -= M[i + 1]; if (q < 0) { kind = M[i]; break; } }
      put(kind, x, y);
    }
    G.MAPS.wilds = { id: 'wilds', name: 'The Shattered Reach', arena: { rx: HALF, ry: HALF, square: true }, obstacles: obs, spawnX: 6400, penX: 0, flat: true, big: true, height: function () { return 0; },
      biomes: BIOMES, biomeNames: ['Pinewood', 'Ashen Burn', 'Standing Stones', 'Crystal Barrens', 'Mire', 'Golden Meadow'], biomeColors: ['#3f6a34', '#5a4a44', '#8c8674', '#9fb6c8', '#3d5248', '#b7a653'],
      sites: SITES, biomeIndex: biomeIx, biomeAt: function (x, y) { return BIOMES[biomeIx(x, y)]; } };
  })();
  G.MAP_ORDER = ['crown', 'sanctum'];
  G.map = G.MAPS.crown;
  G.groundH = function (x, y) { return G.map.height(x, y); };   // ground height (three.js Y) at sim (x, y) on the current map
  G.setMap = function (id) {
    var m = G.MAPS[id] || G.MAPS.crown;
    G.map = m; G.ARENA = m.arena; G.OBSTACLES = m.obstacles;
    if (m.obstacles.length > 40 && !m.grid) buildGrid(m);
    return m;
  };
  /* Big maps hold hundreds of rocks and trees, so collision and line-of-sight look obstacles up in a grid of cells
     instead of scanning the whole list. Small arena maps (four pillars) keep using the plain list. */
  var CELL = 400, NONE = [];
  function buildGrid(m) {
    var n = Math.ceil(m.arena.rx * 2 / CELL) + 2, g = { n: n, off: m.arena.rx + CELL, cells: [] }, i, o, cx, cy, x0, x1, y0, y1, pad = 120;
    for (i = 0; i < n * n; i++) g.cells.push([]);
    for (i = 0; i < m.obstacles.length; i++) {      // an obstacle is listed in every cell its padded footprint touches
      o = m.obstacles[i];
      x0 = Math.floor((o.x - o.r - pad + g.off) / CELL); x1 = Math.floor((o.x + o.r + pad + g.off) / CELL);
      y0 = Math.floor((o.y - o.r - pad + g.off) / CELL); y1 = Math.floor((o.y + o.r + pad + g.off) / CELL);
      for (cy = y0; cy <= y1; cy++) for (cx = x0; cx <= x1; cx++) if (cx >= 0 && cy >= 0 && cx < n && cy < n) g.cells[cy * n + cx].push(o);
    }
    m.grid = g;
  }
  // obstacles that could touch a unit standing at (x, y)
  G.obsAt = function (x, y) {
    var g = G.map.grid; if (!g) return G.OBSTACLES;
    var cx = Math.floor((x + g.off) / CELL), cy = Math.floor((y + g.off) / CELL);
    return cx >= 0 && cy >= 0 && cx < g.n && cy < g.n ? g.cells[cy * g.n + cx] : NONE;
  };
  // obstacles that could block the segment (x1,y1)-(x2,y2). Returns a shared scratch list: use it before calling again.
  var segOut = [], segMark = 1;
  G.obsSeg = function (x1, y1, x2, y2) {
    var g = G.map.grid; if (!g) return G.OBSTACLES;
    var ax = Math.floor((Math.min(x1, x2) + g.off) / CELL), bx = Math.floor((Math.max(x1, x2) + g.off) / CELL);
    var ay = Math.floor((Math.min(y1, y2) + g.off) / CELL), by = Math.floor((Math.max(y1, y2) + g.off) / CELL), cx, cy, c, i, o;
    if (ax < 0) ax = 0; if (ay < 0) ay = 0; if (bx >= g.n) bx = g.n - 1; if (by >= g.n) by = g.n - 1;
    if ((bx - ax + 1) * (by - ay + 1) > 64) return G.OBSTACLES;        // a very long line: the plain list is simpler
    segOut.length = 0; segMark++;
    for (cy = ay; cy <= by; cy++) for (cx = ax; cx <= bx; cx++) { c = g.cells[cy * g.n + cx]; for (i = 0; i < c.length; i++) { o = c[i]; if (o._m !== segMark) { o._m = segMark; segOut.push(o); } } }
    return segOut;
  };
  G.GLIDE = { height: 3000, rate: 170, prep: 14 };   // Spoils of War drop-in: start height, base descent, seconds before fighting starts
  /* The Spoils of War drop-in glide, shared by the rules engine and the online client's prediction so both agree:
     a fast dive from altitude that flares out near the ground, and steering with momentum (no instant direction changes). */
  G.glideRate = function (u) { var k = (u.jz || 0) / 1000; return (u.glide || 0) * (0.5 + 1.25 * (k < 0 ? 0 : k > 1 ? 1 : k)); };   // descent in units/s
  G.glideMove = function (u, mx, my, sp, dt) {
    var a = dt * 2.4; if (a > 1) a = 1;
    u.gvx = (u.gvx || 0) + (mx * sp - (u.gvx || 0)) * a; u.gvy = (u.gvy || 0) + (my * sp - (u.gvy || 0)) * a;
    u.x += u.gvx * dt; u.y += u.gvy * dt;
  };
  G.UNIT_R = 18;        // unit collision radius
  G.UNIT_H = 84;        // approx drawn height of a character at scale 1 (feet at y, head at y-84)
  G.MELEE = 100;        // melee range (centre to centre)
  G.KEYS = ['1', '2', '3', '4', 'Q', 'E', 'F', 'R']; // slots 0-6 = class abilities (F = defensive), slot 7 = Unbound
  G.TEAM_COLORS = ['#4aa3ff', '#ff5a4a', '#ff9a3c', '#c56bff', '#ffd23c', '#ff5fa8', '#e2573a', '#b8e04a', '#ff7b5a', '#d98cff', '#f0b84a', '#ff4a78'];   // 0 = player team (azure), 1 = enemy (crimson); 2+ = rival teams in Spoils of War
  G.TEAM_COLORS[20] = '#9c8f7a';                 // wild creatures
  G.TEAM_NAMES = ['Azure Pact', 'Crimson Host'];

  G.clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  G.lerp = function (a, b, t) { return a + (b - a) * t; };
  G.rand = function (a, b) { return a + Math.random() * (b - a); };
  G.randi = function (a, b) { return Math.floor(a + Math.random() * (b - a + 1)); };
  G.pick = function (arr) { return arr[Math.floor(Math.random() * arr.length)]; };
  G.dist = function (a, b) { var dx = a.x - b.x, dy = a.y - b.y; return Math.sqrt(dx * dx + dy * dy); };
  G.dist2 = function (ax, ay, bx, by) { var dx = ax - bx, dy = ay - by; return Math.sqrt(dx * dx + dy * dy); };
  G.ease = {
    outCubic: function (t) { return 1 - Math.pow(1 - t, 3); },
    inCubic: function (t) { return t * t * t; },
    inOut: function (t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; },
    outBack: function (t) { var c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); }
  };
  G.inArena = function (x, y, margin) {
    var rx = G.ARENA.rx - (margin || 0), ry = G.ARENA.ry - (margin || 0);
    if (G.ARENA.square) return x >= -rx && x <= rx && y >= -ry && y <= ry;
    return (x * x) / (rx * rx) + (y * y) / (ry * ry) <= 1;
  };
  // keep a point inside the floor (mutates and returns it)
  G.clampArena = function (p, margin) {
    var rx = G.ARENA.rx - (margin || 0), ry = G.ARENA.ry - (margin || 0);
    if (G.ARENA.square) { p.x = p.x < -rx ? -rx : p.x > rx ? rx : p.x; p.y = p.y < -ry ? -ry : p.y > ry ? ry : p.y; return p; }
    var q = (p.x * p.x) / (rx * rx) + (p.y * p.y) / (ry * ry);
    if (q > 1) { q = Math.sqrt(q); p.x /= q; p.y /= q; }
    return p;
  };
})();
