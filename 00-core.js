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
  (function () {
    var seed = 90210, obs = [], i, tries = 0;
    function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
    while (obs.length < 1500 && tries++ < 120000) {
      var x = (rnd() * 2 - 1) * 7860, y = (rnd() * 2 - 1) * 7860, k = rnd(), kind = k < 0.5 ? 'tree' : k < 0.86 ? 'rock' : 'pillar';
      var r = kind === 'tree' ? 20 + rnd() * 8 : kind === 'rock' ? 46 + rnd() * 48 : 40, ok = Math.sqrt(x * x + y * y) > 240;
      for (i = 0; ok && i < obs.length; i++) { var dx = obs[i].x - x, dy = obs[i].y - y, m = obs[i].r + r + 110; if (dx * dx + dy * dy < m * m) ok = false; }
      if (ok) obs.push({ id: obs.length, x: Math.round(x), y: Math.round(y), r: Math.round(r), h: kind === 'tree' ? 260 + rnd() * 120 : kind === 'rock' ? r * (1.1 + rnd() * 0.9) : 250, kind: kind, rot: rnd() * 6.283, v: rnd() });
    }
    G.MAPS.wilds = { id: 'wilds', name: 'The Shattered Reach', arena: { rx: 8000, ry: 8000, square: true }, obstacles: obs, spawnX: 6400, penX: 0, flat: true, big: true, height: function () { return 0; } };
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
