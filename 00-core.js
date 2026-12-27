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

/* ---------------------------------------------------------------------------------------------------------------
   Layered arena maps: tall cliffs, deep gorges and real bridges, plus map devices players can use to outplay each other.
     cliffs  — a rise taller than G.STEP cannot be walked up; you can always walk (or be driven) off an edge and fall.
               A jump (apex about 59) plus the step allowance clears ledges up to roughly 75.
     decks   — bridges: a flat walkway at height z above other ground. You are ON a deck if you reach it at its own height
               (from a cliff top, or by landing on it); otherwise you pass UNDER it. G.surfH(x, y, z) is the surface under a
               body whose feet are at height z; G.groundH / map.height is always the lowest (base) ground.
     pads    — launchers: step on one that is ready and it throws you to its landing point (then recharges).
     gates   — a linked pair of rune gates: step into one and you come out of the other (both then recharge).
     risers  — pillars that rise and sink on a timer; solid (movement and sight) only while up.
     brush   — tall reeds: nobody can be targeted from more than G.BRUSH_SEE away across the edge of a patch.
   Everything is a pure function of the map data and the fight clock, so the server, the bots and every client agree.
   --------------------------------------------------------------------------------------------------------------- */
(function () {
  'use strict';
  var G = window.G;
  function L(a, b, t) { return a + (b - a) * (t < 0 ? 0 : t > 1 ? 1 : t); }
  G.STEP = 20; G.BRUSH_SEE = 150; G.mapT = 0;          // G.mapT: the fight clock (S.time), set by whoever runs the match

  // Cinderdeep Foundry: two plateaus split by a gorge 300 deep. One great bridge crosses at the top; half-way down each wall
  // runs a ledge, joined across the gorge by two catwalks; switchback ramps lead plateau -> ledge -> gorge floor; steam vents
  // throw you up a level (the one under the great bridge throws you onto it).
  G.MAPS.foundry = {
    id: 'foundry', name: 'Cinderdeep Foundry', arena: { rx: 820, ry: 820, square: true }, flat: false, cliffs: true,
    spawnX: 700, penX: 640,
    blurb: 'A gorge 300 deep under one great bridge. Jump off to escape, hide on the ledges, ride a steam vent back up.',
    dims: { gorgeX: 180, gorgeY: 700, floorZ: -300, ledgeX: 100, ledgeY0: 250, ledgeZ: -150, rampX1: 260, rampY1: 560, lowY0: 60 },
    obstacles: [
      { id: 0, x: -440, y: -250, r: 46, h: 230 }, { id: 1, x: 440, y: -250, r: 46, h: 230 },
      { id: 2, x: -440, y: 250, r: 46, h: 230 }, { id: 3, x: 440, y: 250, r: 46, h: 230 }
    ],
    decks: [
      { id: 0, x0: -180, y0: 0, x1: 180, y1: 0, w: 55, z: 0, name: 'great bridge' },
      { id: 1, x0: -100, y0: -480, x1: 100, y1: -480, w: 40, z: -150, name: 'north catwalk' },
      { id: 2, x0: -100, y0: 480, x1: 100, y1: 480, w: 40, z: -150, name: 'south catwalk' }
    ],
    pads: [
      { id: 0, x: 0, y: 0, r: 38, tx: 0, ty: 0, tz: 0, cd: 12, arc: 110, dur: 1.15 },                    // under the great bridge: straight up onto it
      { id: 1, x: -55, y: -190, r: 34, tx: -140, ty: -330, tz: -150, cd: 10, arc: 110 }, { id: 2, x: 55, y: -190, r: 34, tx: 140, ty: -330, tz: -150, cd: 10, arc: 110 },
      { id: 3, x: -55, y: 190, r: 34, tx: -140, ty: 330, tz: -150, cd: 10, arc: 110 }, { id: 4, x: 55, y: 190, r: 34, tx: 140, ty: 330, tz: -150, cd: 10, arc: 110 },
      { id: 5, x: -140, y: -655, r: 34, tx: -330, ty: -655, tz: 0, cd: 10, arc: 110 }, { id: 6, x: 140, y: -655, r: 34, tx: 330, ty: -655, tz: 0, cd: 10, arc: 110 },
      { id: 7, x: -140, y: 655, r: 34, tx: -330, ty: 655, tz: 0, cd: 10, arc: 110 }, { id: 8, x: 140, y: 655, r: 34, tx: 330, ty: 655, tz: 0, cd: 10, arc: 110 }
    ],
    height: function (x, y) {
      var ax = x < 0 ? -x : x, ay = y < 0 ? -y : y;
      if (ay > 700) return 0;                                                       // the gorge is closed at both ends
      if (ax < 100) return -300;                                                    // gorge floor
      if (ax < 180) {                                                               // along each wall:
        if (ay >= 250) return -150;                                                 //   the half-way ledge
        if (ay > 60) return L(-300, -150, (ay - 60) / 190);                         //   and the ramp from it down to the floor
        return -300;
      }
      if (ax < 260 && ay >= 250) return ay <= 560 ? L(0, -150, (ay - 250) / 310) : -150;   // ramp cut into the plateau, down to the ledge
      return 0;
    }
  };

  // Stormspire Aerie: a spire 280 tall with two ramps winding half a turn each around it (a double helix), sky-bridges from
  // the summit to a north and a south tower, wind lifts up the towers, and four storm pylons that rise and sink.
  G.MAPS.aerie = {
    id: 'aerie', name: 'Stormspire Aerie', arena: { rx: 820, ry: 820, square: true }, flat: false, cliffs: true,
    spawnX: 700, penX: 640,
    blurb: 'Wind your way up the spire, cross the sky-bridges to the towers, and leap off when the fight turns.',
    dims: { topR: 140, topZ: 280, rampR: 235, towerY: 560, towerR: 100, bridgeW: 45 },
    obstacles: [
      { id: 0, x: -430, y: -230, r: 44, h: 230, riser: { period: 16, up: 8, phase: 0 } }, { id: 1, x: 430, y: 230, r: 44, h: 230, riser: { period: 16, up: 8, phase: 0 } },
      { id: 2, x: 430, y: -230, r: 44, h: 230, riser: { period: 16, up: 8, phase: 8 } }, { id: 3, x: -430, y: 230, r: 44, h: 230, riser: { period: 16, up: 8, phase: 8 } }
    ],
    decks: [
      { id: 0, x0: 0, y0: -120, x1: 0, y1: -476, w: 45, z: 280, name: 'north sky-bridge' },
      { id: 1, x0: 0, y0: 120, x1: 0, y1: 476, w: 45, z: 280, name: 'south sky-bridge' }
    ],
    pads: [
      { id: 0, x: -165, y: -560, r: 36, tx: -45, ty: -560, tz: 280, cd: 10, arc: 90, dur: 1.1 }, { id: 1, x: 165, y: -560, r: 36, tx: 45, ty: -560, tz: 280, cd: 10, arc: 90, dur: 1.1 },
      { id: 2, x: -165, y: 560, r: 36, tx: -45, ty: 560, tz: 280, cd: 10, arc: 90, dur: 1.1 }, { id: 3, x: 165, y: 560, r: 36, tx: 45, ty: 560, tz: 280, cd: 10, arc: 90, dur: 1.1 }
    ],
    height: function (x, y) {
      var r = Math.sqrt(x * x + y * y), a, dy;
      if (r < 140) return 280;                                                      // the summit
      if (r < 235) {                                                                // two ramps, half a turn each: one starts on the
        a = Math.atan2(y, x); if (a < 0) a += Math.PI * 2;                          // east side and climbs round by the south to the
        if (a >= Math.PI) a -= Math.PI;                                             // west; its twin starts west and climbs to the east
        return 280 * a / Math.PI;
      }
      dy = (y < 0 ? -y : y) - 560;
      if (x * x + dy * dy < 100 * 100) return 280;                                  // north and south towers
      return 0;
    }
  };

  // Mirewatch Hollow: a round sinkhole stepping down three rings to a flooded basin 300 below, with a rock island standing in
  // the middle at rim height. Two long bridges run from the rim to the island; rune gates link the basin and the island top.
  G.MAPS.hollow = {
    id: 'hollow', name: 'Mirewatch Hollow', arena: { rx: 820, ry: 820, square: true }, flat: false, cliffs: true,
    spawnX: 705, penX: 650,
    blurb: 'Cross the long bridges to the island, or sink ring by ring into the hollow. Reeds hide you; rune gates lift you out.',
    dims: { islandR: 100, basinR: 270, basinZ: -300, bR: 440, bZ: -200, aR: 600, aZ: -100 },
    obstacles: [
      { id: 0, x: -500, y: -160, r: 42, h: 230 }, { id: 1, x: 500, y: -160, r: 42, h: 230 },
      { id: 2, x: -500, y: 160, r: 42, h: 230 }, { id: 3, x: 500, y: 160, r: 42, h: 230 }
    ],
    decks: [
      { id: 0, x0: -604, y0: 0, x1: -80, y1: 0, w: 45, z: 0, name: 'west bridge' },
      { id: 1, x0: 80, y0: 0, x1: 604, y1: 0, w: 45, z: 0, name: 'east bridge' }
    ],
    gates: [
      { id: 0, x: 0, y: -190, z: -300, r: 32, to: 1, cd: 12, ox: 0, oy: -62 }, { id: 1, x: 0, y: -58, z: 0, r: 28, to: 0, cd: 12, ox: 0, oy: 48 },
      { id: 2, x: 0, y: 190, z: -300, r: 32, to: 3, cd: 12, ox: 0, oy: 62 }, { id: 3, x: 0, y: 58, z: 0, r: 28, to: 2, cd: 12, ox: 0, oy: -48 }
    ],
    brush: [{ id: 0, x: -185, y: 0, r: 70 }, { id: 1, x: 185, y: 0, r: 70 }, { id: 2, x: 0, y: -355, r: 75 }, { id: 3, x: 0, y: 355, r: 75 }],
    height: function (x, y) {
      var ax = x < 0 ? -x : x, ay = y < 0 ? -y : y, r = Math.sqrt(x * x + y * y), d;
      if (r < 100) return 0;                                                        // the island
      if (r < 270) return -300;                                                     // the basin
      if (r < 440) {                                                                // ring B (-200) ...
        if (ay < 50 && ax < 400) return L(-300, -200, (ax - 270) / 130);            //   with ramps down to the basin, east and west
        return -200;
      }
      if (r < 600) {                                                                // ring A (-100) ...
        d = ax - ay; if (d < 0) d = -d;
        if (d < 50 && r < 560) return L(-200, -100, (r - 440) / 120);               //   with four diagonal ramps down to ring B
        return -100;
      }
      if (ax < 60 && ay < 740) return L(-100, 0, (ay - 600) / 140);                 // north and south ramps cut into the rim
      return 0;
    }
  };
  G.MAP_ORDER = ['crown', 'sanctum', 'foundry', 'aerie', 'hollow'];

  /* ---- decks ---- */
  function onDeck(d, x, y) {
    var dx = d.x1 - d.x0, dy = d.y1 - d.y0, l2 = dx * dx + dy * dy, t = ((x - d.x0) * dx + (y - d.y0) * dy) / l2, px, py;
    if (t < 0 || t > 1) return false;
    px = x - d.x0 - dx * t; py = y - d.y0 - dy * t;
    return px * px + py * py <= d.w * d.w;
  }
  G.onDeck = onDeck;
  // The surface under a body whose feet are at height z: the highest deck or ground that is not more than a step above it.
  // With z omitted: the base ground.
  G.surfH = function (x, y, z) {
    var m = G.map, h = m.height(x, y), dk = m.decks, i;
    if (!dk || z == null) return h;
    for (i = 0; i < dk.length; i++) if (dk[i].z > h && z >= dk[i].z - G.STEP && onDeck(dk[i], x, y)) h = dk[i].z;
    return h;
  };
  G.topH = function (x, y) { return G.surfH(x, y, 1e9); };                           // the uppermost surface at (x, y)

  /* ---- risers ---- */
  // how far up a riser is at fight time t: 0 (flush with the floor) .. 1 (fully raised); it moves over 0.7 s
  G.riserK = function (o, t) {
    var rs = o.riser; if (!rs) return 1;
    var p = ((t == null ? G.mapT : t) + rs.phase) % rs.period; if (p < 0) p += rs.period;
    if (p < rs.up) return p < 0.7 ? p / 0.7 : 1;
    p -= rs.up; return p < 0.7 ? 1 - p / 0.7 : 0;
  };
  G.solid = function (o) { return !o.riser || G.riserK(o) > 0.5; };       // does this obstacle block movement and sight right now?

  /* ---- brush ---- */
  G.brushAt = function (x, y) {
    var b = G.map.brush, i, dx, dy; if (!b) return -1;
    for (i = 0; i < b.length; i++) { dx = x - b[i].x; dy = y - b[i].y; if (dx * dx + dy * dy < b[i].r * b[i].r) return i; }
    return -1;
  };
  // reeds: a line between a point inside a patch and a point outside it (or in another patch) is only open at close range.
  // Reeds grow on the base ground, so somebody up on a bridge above a patch is not hidden (z1, z2: feet heights, optional).
  G.brushBlocks = function (x1, y1, x2, y2, z1, z2) {
    if (!G.map.brush) return false;
    var a = G.brushAt(x1, y1), b = G.brushAt(x2, y2), dx, dy;
    if (a >= 0 && z1 != null && z1 > G.map.height(x1, y1) + 60) a = -1;
    if (b >= 0 && z2 != null && z2 > G.map.height(x2, y2) + 60) b = -1;
    if (a === b) return false;
    dx = x2 - x1; dy = y2 - y1; return dx * dx + dy * dy > G.BRUSH_SEE * G.BRUSH_SEE;
  };

  /* ---- cliffs ---- */
  // Walk in a straight line from (x1,y1) at feet height z1 to (x2,y2). Returns the height you end up at, or null if a rise
  // taller than `up` (default one step) stops you on the way. Drops are always allowed. Solid obstacles are not considered.
  G.walk = function (x1, y1, z1, x2, y2, up) {
    var m = G.map, dx = x2 - x1, dy = y2 - y1, len = Math.sqrt(dx * dx + dy * dy), n = Math.ceil(len / 10), i, z, h;
    if (up == null) up = G.STEP;
    z = G.surfH(x1, y1, z1 == null ? m.height(x1, y1) : z1);
    for (i = 1; i <= n; i++) { h = G.surfH(x1 + dx * i / n, y1 + dy * i / n, z); if (h - z > up) return null; z = h; }
    return z;
  };
  G.pathClear = function (x1, y1, x2, y2, up, z1) { return !G.map.cliffs || G.walk(x1, y1, z1, x2, y2, up) !== null; };
  // After a unit has moved this tick (from ox,oy with its feet at height z0 = old surface + jump offset): stop it at any rise
  // it cannot step onto (sliding along the wall where possible), start a fall when it walks off an edge, and set u.gz.
  G.cliffMove = function (u, ox, oy) {
    var m = G.map; if (!m.cliffs) return;
    var z0 = (u.gz || 0) + (u.jz || 0), h = G.surfH(u.x, u.y, z0);
    if (h - z0 > G.STEP) {
      if (G.surfH(u.x, oy, z0) - z0 <= G.STEP) u.y = oy;
      else if (G.surfH(ox, u.y, z0) - z0 <= G.STEP) u.x = ox;
      else { u.x = ox; u.y = oy; }
      h = G.surfH(u.x, u.y, z0);
      // still inside rising ground (shoved or teleported into a cliff face): h is that ground, and the unit is lifted onto it
    }
    if (u.jz > 0 || z0 - h > G.STEP) { u.jz = z0 - h; if (u.jz < 0) u.jz = 0; }     // keep the absolute height continuous: falling off an edge, or passing over one mid-jump
    u.gz = h;
  };

  /* ---- pads and gates ---- */
  G.devZ = function (d) { return d.z != null ? d.z : G.map.height(d.x, d.y); };     // the level a device sits on
  G.deviceAt = function (x, y, z) {                      // the pad or gate under a body at (x, y) with feet at z, or null
    var m = G.map, i, d, dx, dy, a = m.pads, pass;
    for (pass = 0; pass < 2; pass++) {
      if (a) for (i = 0; i < a.length; i++) { d = a[i]; dx = x - d.x; dy = y - d.y; if (dx * dx + dy * dy < d.r * d.r && (z == null || Math.abs(z - G.devZ(d)) < 40)) return d; }
      a = m.gates;
    }
    return null;
  };
  G.devKey = function (d) { return (d.to != null ? 'g' : 'p') + d.id; };   // key into S.dev (ready-again times, fight clock)

  /* ---- bot navigation on cliff maps: a coarse grid with up to two surfaces per cell (ground, and a bridge above it),
          one flow field per goal ---- */
  var NC = 40, navOf = {};
  function buildNav(m) {
    var half = m.arena.rx, n = Math.ceil(half * 2 / NC), N = n * n, nav = { n: n, N: N, half: half, h: new Float32Array(N * 2), ok: new Uint8Array(N * 2), fields: {}, count: 0 }, i, j, k, x, y, o, dx, dy, q, t;
    for (j = 0; j < n; j++) for (i = 0; i < n; i++) {
      x = -half + (i + 0.5) * NC; y = -half + (j + 0.5) * NC; k = j * n + i;
      nav.h[k] = m.height(x, y); nav.ok[k] = 1;
      t = G.surfH(x, y, 1e9); if (t > nav.h[k] + 1) { nav.h[N + k] = t; nav.ok[N + k] = 1; }
      for (q = 0; q < m.obstacles.length; q++) { o = m.obstacles[q]; if (o.riser) continue; dx = x - o.x; dy = y - o.y; if (dx * dx + dy * dy < (o.r + G.UNIT_R) * (o.r + G.UNIT_R)) nav.ok[k] = 0; }
    }
    return nav;
  }
  function cellOf(nav, x, y) {
    var i = Math.floor((x + nav.half) / NC), j = Math.floor((y + nav.half) / NC);
    if (i < 0) i = 0; else if (i >= nav.n) i = nav.n - 1; if (j < 0) j = 0; else if (j >= nav.n) j = nav.n - 1;
    return j * nav.n + i;
  }
  // the node (cell + surface) nearest to height z at (x, y)
  function nodeOf(nav, x, y, z) {
    var c = cellOf(nav, x, y);
    if (nav.ok[nav.N + c] && z != null && Math.abs(z - nav.h[nav.N + c]) < Math.abs(z - nav.h[c])) return nav.N + c;
    return c;
  }
  // the node a walker at (x, y, z) is effectively on: the nearest cell centre (its own cell or a neighbour) that it can
  // walk straight to and that is at the height it arrives at
  function startNode(nav, x, y, z) {
    var c0 = cellOf(nav, x, y), n = nav.n, N = nav.N, x0 = c0 % n, y0 = Math.floor(c0 / n), ex, ey, ly, k, cxp, cyp, d, bd = 1e9, best = -1, r;
    for (ey = -1; ey <= 1; ey++) for (ex = -1; ex <= 1; ex++) {
      if (x0 + ex < 0 || y0 + ey < 0 || x0 + ex >= n || y0 + ey >= n) continue;
      for (ly = 0; ly < 2; ly++) {
        k = ly * N + (y0 + ey) * n + x0 + ex; if (!nav.ok[k] || Math.abs(nav.h[k] - z) > 60) continue;
        cxp = nx_(nav, k); cyp = ny_(nav, k); d = (cxp - x) * (cxp - x) + (cyp - y) * (cyp - y); if (d >= bd) continue;
        r = G.walk(x, y, z, cxp, cyp); if (r === null || Math.abs(r - nav.h[k]) > 2) continue;
        bd = d; best = k;
      }
    }
    return best >= 0 ? best : nodeOf(nav, x, y, z);
  }
  function nx_(nav, k) { return -nav.half + ((k % nav.N) % nav.n + 0.5) * NC; }
  function ny_(nav, k) { return -nav.half + (Math.floor((k % nav.N) / nav.n) + 0.5) * NC; }
  function canStep(nav, a, b) {                          // can a walker go from node a to node b (neighbouring cells)?
    var z = G.walk(nx_(nav, a), ny_(nav, a), nav.h[a], nx_(nav, b), ny_(nav, b));
    return z !== null && Math.abs(z - nav.h[b]) < 2;
  }
  // distance-to-goal for every node (walking backwards from the goal over the reversed moves)
  function field(nav, m, goal, mask) {
    var key = goal + ':' + mask, f = nav.fields[key]; if (f) return f;
    if (nav.count > 500) { nav.fields = {}; nav.count = 0; }
    var n = nav.n, N = nav.N, dist = new Float32Array(N * 2), done = new Uint8Array(N * 2), heap = [], i, k, c, cc, d, ex, ey, kk, w, x0, y0, x1, y1, a, dv, into = {}, ly, bi;
    for (i = 0; i < N * 2; i++) dist[i] = 1e9;
    // devices: stepping on the device's node carries you to its landing node
    a = m.pads; if (a) for (i = 0; i < a.length; i++) if (mask & (1 << i)) { k = nodeOf(nav, a[i].tx, a[i].ty, a[i].tz != null ? a[i].tz : m.height(a[i].tx, a[i].ty)); (into[k] = into[k] || []).push(nodeOf(nav, a[i].x, a[i].y, G.devZ(a[i]))); }
    a = m.gates; if (a) for (i = 0; i < a.length; i++) if (mask & (1 << (16 + i))) { dv = a[a[i].to]; k = nodeOf(nav, dv.x + dv.ox, dv.y + dv.oy, G.devZ(dv)); (into[k] = into[k] || []).push(nodeOf(nav, a[i].x, a[i].y, G.devZ(a[i]))); }
    dist[goal] = 0; heap.push(goal);
    while (heap.length) {
      bi = 0; for (i = 1; i < heap.length; i++) if (dist[heap[i]] < dist[heap[bi]]) bi = i;       // small graphs: a linear scan is fast enough
      c = heap[bi]; heap[bi] = heap[heap.length - 1]; heap.pop();
      if (done[c]) continue; done[c] = 1; d = dist[c];
      cc = c % N; x0 = cc % n; y0 = Math.floor(cc / n);
      for (ey = -1; ey <= 1; ey++) for (ex = -1; ex <= 1; ex++) {
        if (!ex && !ey) continue; x1 = x0 + ex; y1 = y0 + ey; if (x1 < 0 || y1 < 0 || x1 >= n || y1 >= n) continue;
        for (ly = 0; ly < 2; ly++) {
          kk = ly * N + y1 * n + x1; if (done[kk] || !nav.ok[kk]) continue;
          if (ex && ey && !ly && (!nav.ok[y0 * n + x1] || !nav.ok[y1 * n + x0])) continue;
          if (!canStep(nav, kk, c)) continue;
          w = d + (ex && ey ? 1.414 : 1) * NC + (nav.h[kk] - nav.h[c] > G.STEP ? 30 : 0);          // a drop costs a little extra
          if (w < dist[kk]) { dist[kk] = w; heap.push(kk); }
        }
      }
      if (into[c]) for (i = 0; i < into[c].length; i++) { kk = into[c][i]; w = d + 90; if (!done[kk] && w < dist[kk]) { dist[kk] = w; heap.push(kk); } }
    }
    nav.fields[key] = dist; nav.count++;
    return dist;
  }
  // Which devices are ready (bit i = pad i, bit 16+i = gate i). dev: S.dev (ready-again times), t: fight clock.
  G.navMask = function (dev, t) {
    var m = G.map, mask = 0, i;
    if (m.pads) for (i = 0; i < m.pads.length; i++) if (!dev || !(dev['p' + m.pads[i].id] > t + 1.5)) mask |= 1 << i;
    if (m.gates) for (i = 0; i < m.gates.length; i++) if (!dev || !(dev['g' + m.gates[i].id] > t + 1.5)) mask |= 1 << (16 + i);
    return mask;
  };
  // Where should a walker at (x, y), feet at z, head right now to reach (gx, gy) at height gz (omit gz: the surface nearest
  // its own height)? Returns the goal itself when the straight line is walkable, otherwise a point a few cells along the
  // shortest route (which may be a launcher or a gate). null = no route.
  var navOut = { x: 0, y: 0, via: false };
  G.navStep = function (x, y, z, gx, gy, gz, mask) {
    var m = G.map; if (!m.cliffs) return null;
    if (z == null) z = m.height(x, y);
    var nav = navOf[m.id] || (navOf[m.id] = buildNav(m)), n = nav.n, N = nav.N, goal = nodeOf(nav, gx, gy, gz == null ? z : gz), zEnd = G.walk(x, y, z, gx, gy);
    if (zEnd !== null && Math.abs(zEnd - (gz == null ? nav.h[goal] : gz)) < 30) { navOut.x = gx; navOut.y = gy; navOut.via = false; return navOut; }
    if (!nav.ok[goal]) return null;
    if (mask == null) mask = 0xffffff;
    var c = startNode(nav, x, y, z), c0 = c, f = field(nav, m, goal, mask), step, best, bd, i, ex, ey, ly, cc, x0, y0, kk, bx = x, by = y, px, py, dvs = [], dv, a;
    if (f[c] >= 1e9) {                                   // standing somewhere with no route (hugging a pillar): try the neighbours
      bd = 1e9; best = -1; cc = c % N; x0 = cc % n; y0 = Math.floor(cc / n);
      for (ey = -1; ey <= 1; ey++) for (ex = -1; ex <= 1; ex++) for (ly = 0; ly < 2; ly++) {
        if (x0 + ex < 0 || y0 + ey < 0 || x0 + ex >= n || y0 + ey >= n) continue;
        kk = ly * N + (y0 + ey) * n + x0 + ex; if (f[kk] < bd && Math.abs(nav.h[kk] - z) < 30) { bd = f[kk]; best = kk; }
      }
      if (best < 0) return null; navOut.x = nx_(nav, best); navOut.y = ny_(nav, best); navOut.via = true; return navOut;
    }
    a = m.pads; if (a) for (i = 0; i < a.length; i++) if (mask & (1 << i)) dvs.push(a[i], nodeOf(nav, a[i].x, a[i].y, G.devZ(a[i])), nodeOf(nav, a[i].tx, a[i].ty, a[i].tz != null ? a[i].tz : m.height(a[i].tx, a[i].ty)));
    a = m.gates; if (a) for (i = 0; i < a.length; i++) if (mask & (1 << (16 + i))) { dv = a[a[i].to]; dvs.push(a[i], nodeOf(nav, a[i].x, a[i].y, G.devZ(a[i])), nodeOf(nav, dv.x + dv.ox, dv.y + dv.oy, G.devZ(dv))); }
    for (step = 0; step < 5; step++) {
      // is a ready device the best move from this node? then walk onto it
      for (i = 0; i < dvs.length; i += 3) if (dvs[i + 1] === c && f[dvs[i + 2]] + 90 <= f[c] + 0.01) {
        if (step === 0 || G.walk(x, y, z, dvs[i].x, dvs[i].y) !== null) { navOut.x = dvs[i].x; navOut.y = dvs[i].y; navOut.via = true; return navOut; }
        step = 9; break;
      }
      if (step > 5) break;
      bd = f[c]; best = -1; cc = c % N; x0 = cc % n; y0 = Math.floor(cc / n);
      for (ey = -1; ey <= 1; ey++) for (ex = -1; ex <= 1; ex++) {
        if (!ex && !ey) continue; if (x0 + ex < 0 || y0 + ey < 0 || x0 + ex >= n || y0 + ey >= n) continue;
        for (ly = 0; ly < 2; ly++) {
          kk = ly * N + (y0 + ey) * n + x0 + ex; if (!nav.ok[kk] || f[kk] >= bd) continue;
          if (ex && ey && !ly && (!nav.ok[y0 * n + x0 + ex] || !nav.ok[(y0 + ey) * n + x0])) continue;
          if (!canStep(nav, c, kk)) continue;
          bd = f[kk]; best = kk;
        }
      }
      if (best < 0) break;
      px = nx_(nav, best); py = ny_(nav, best);
      a = G.walk(x, y, z, px, py); if (a === null || Math.abs(a - nav.h[best]) > 2) break;                    // only look as far ahead as we can walk straight to
      bx = px; by = py; c = best;
      if (c === goal) break;
    }
    if (bx === x && by === y) { bx = nx_(nav, c0); by = ny_(nav, c0); if ((bx - x) * (bx - x) + (by - y) * (by - y) < 16) return null; }   // first get onto the route
    navOut.x = bx; navOut.y = by; navOut.via = true; return navOut;
  };
  G.navDist = function (x, y, z, gx, gy, gz) {            // walking distance (not straight-line) on cliff maps; Infinity if unreachable
    var m = G.map; if (!m.cliffs) return Math.sqrt((gx - x) * (gx - x) + (gy - y) * (gy - y));
    var nav = navOf[m.id] || (navOf[m.id] = buildNav(m)), f = field(nav, m, nodeOf(nav, gx, gy, gz == null ? m.height(gx, gy) : gz), 0xffffff)[nodeOf(nav, x, y, z == null ? m.height(x, y) : z)];
    return f >= 1e9 ? Infinity : f;
  };
})();
