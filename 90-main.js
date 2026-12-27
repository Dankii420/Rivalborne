/* 90-main.js — boot, 3D renderer + third-person camera, input, match flow glue. Loaded last. */
(function () {
  'use strict';
  var G = window.G, C = G.Combat, E = G.Engine;
  var canvas, overlay, octx, uiRoot, renderer, scene, camera;
  var keys = {}, lastCfg = null, last = 0, ema = 16, slowT = 0, graceT = 5;
  var quality = 1, pixelScale = 1, maxPx = 2.1e6, gfx = 1, gfxBtn = null, gfxT = 0, cssW = 1, cssH = 1, dpr = 1;
  var GFX = [{ name: 'Minimum', q: 0, px: 0.45e6, sc: 0.5 }, { name: 'Low', q: 0, px: 1.0e6, sc: 0.75 }, { name: 'Medium', q: 1, px: 2.1e6, sc: 1 }, { name: 'High', q: 2, px: 3.4e6, sc: 1 }, { name: 'Ultra', q: 2, px: 8.4e6, sc: 1 }];
  gfx = 2;
  try { var sg = parseInt(localStorage.getItem('aca_gfx2'), 10); if (sg >= 0 && sg <= 4) gfx = sg; } catch (e) { }
  quality = GFX[gfx].q; maxPx = GFX[gfx].px; pixelScale = GFX[gfx].sc;
  var warned = {}, gfxNote = null, lowFpsT = 0, sens = 1, airborne = false, musicT = 0;
  try { var ss = parseFloat(localStorage.getItem('aca_sens')); if (ss >= 0.3 && ss <= 3) sens = ss; } catch (e) { }
  var models = new Map();           // Unit → Chars3D model (or fallback mesh)
  var PROFILE_KEY = 'ashen-crown-arena-profile-v1';

  // camera rig (angles in sim space: forward = (cos yaw, sin yaw))
  var cam = { yawT: 0, pitchT: 0.36, distT: 330, boom: 330, yaw: 0, pitch: 0.36, dist: 330, x: 0, y: 300, z: 600, tx: 0, ty: 60, tz: 0, orbit: 0, snap: true };
  var mouse = { cx: 0, cy: 0, down: false, button: 0, sx: 0, sy: 0, moved: 0, inside: false };
  var v3 = null, v3b = null, ray = null, ndc = null, groundPlane = null;

  function safe(name, fn) {
    try { return fn(); } catch (e) { if (!warned[name]) { warned[name] = 1; console.error('[' + name + ']', e); } }
  }

  /* ---------- profile ---------- */
  // Ratings and records are kept separately for each AI difficulty (and bracket).
  var DIFFS = ['easy', 'normal', 'hard'];
  var store = { v: 2, rating: {}, wins: {}, losses: {} };
  DIFFS.forEach(function (d) { store.rating[d] = { 1: 1500, 2: 1500, 3: 1500 }; store.wins[d] = { 1: 0, 2: 0, 3: 0 }; store.losses[d] = { 1: 0, 2: 0, 3: 0 }; });
  try {
    var saved = JSON.parse(localStorage.getItem(PROFILE_KEY) || 'null');
    if (saved && saved.v === 2) {
      DIFFS.forEach(function (d) { [1, 2, 3].forEach(function (b) {
        if (saved.rating && saved.rating[d] && typeof saved.rating[d][b] === 'number') store.rating[d][b] = saved.rating[d][b];
        if (saved.wins && saved.wins[d]) store.wins[d][b] = saved.wins[d][b] | 0;
        if (saved.losses && saved.losses[d]) store.losses[d][b] = saved.losses[d][b] | 0;
      }); });
    } else if (saved && saved.rating) {      // older save: one shared rating, carry it over as the Gladiator rating
      [1, 2, 3].forEach(function (b) { if (typeof saved.rating[b] === 'number') store.rating.normal[b] = saved.rating[b]; });
    }
  } catch (e) { }
  function saveProfile() { try { localStorage.setItem(PROFILE_KEY, JSON.stringify(store)); } catch (e) { } }
  function curDiff() { var d = G.UI && G.UI.getSel ? G.UI.getSel().difficulty : 'normal'; return store.rating[d] ? d : 'normal'; }
  // G.profile shows the numbers for the difficulty currently selected in the menu
  G.profile = {
    get rating() { return store.rating[curDiff()]; },
    get wins() { return store.wins[curDiff()]; },
    get losses() { return store.losses[curDiff()]; },
    all: store
  };

  /* ---------- maps: each map has its own scene (environment + lights); units and effects move between them ---------- */
  var scenes = {}, arenaMod = null, vfxObjs = [], curMapId = null;
  function arenaFor(id) { return id === 'crown' ? G.Arena3D : (G.Arenas && G.Arenas[id]) || null; }
  function useMap(id) {
    if (!arenaFor(id) && id !== 'crown') id = 'crown';
    if (G.map.id !== id) G.setMap(id);
    if (curMapId === id) return;
    var sc = scenes[id];
    if (!sc) {
      sc = scenes[id] = new THREE.Scene();
      var mod = arenaFor(id);
      if (mod) safe('arena.build.' + id, function () { mod.build(sc, renderer, { quality: quality }); });
      else { var keep = scene; scene = sc; fallbackArena(); scene = keep; }
    }
    clearModels();
    scene = sc; curMapId = id; arenaMod = arenaFor(id);
    for (var i = 0; i < vfxObjs.length; i++) sc.add(vfxObjs[i]);     // effects group + its lights follow the active map
    G.R3.scene = sc;
    graceT = 4;
  }

  /* ---------- unit models ---------- */
  function fallbackModel(u) {
    var g = new THREE.Group();
    var m = new THREE.Mesh(new THREE.CylinderGeometry(16, 18, 64, 10), new THREE.MeshStandardMaterial({ color: G.CLASSES[u.cls].color }));
    m.position.y = 32; m.castShadow = true; g.add(m);
    var h = new THREE.Mesh(new THREE.SphereGeometry(13, 12, 10), new THREE.MeshStandardMaterial({ color: G.TEAM_COLORS[u.team] }));
    h.position.y = 74; g.add(h);
    g.userData.fallback = true;
    return g;
  }
  function clearModels() {
    models.forEach(function (m) {
      if (m.parent) m.parent.remove(m);
      if (!m.userData.fallback && G.Chars3D) safe('chars.dispose', function () { G.Chars3D.dispose(m); });
    });
    models.clear();
  }
  function buildModels(S) {
    useMap(S.map || G.map.id);
    clearModels();
    if (S.mode) {                            // big-map modes build each model the first time it comes near the camera...
      // ...so warm up every look that will appear (class × own team / everyone else) during the drop, one a frame,
      // instead of paying for the first of each kind in the middle of a fight
      var seen = {}; warmQ = []; warmLive = [];
      S.units.forEach(function (u) { var k = (u.look || u.cls) + ':' + (u.team ? 1 : 0); if (!seen[k]) { seen[k] = 1; warmQ.push(u); } });
      return;
    }
    S.units.forEach(makeModel);
  }
  var warmQ = [], warmLive = [];
  function warmStep() {
    var i, m;
    for (i = warmLive.length - 1; i >= 0; i--) {          // shown for two frames (enough to upload geometry and compile shaders), then freed
      if (--warmLive[i].n > 0) continue;
      m = warmLive[i].m; if (m.parent) m.parent.remove(m);
      if (!m.userData.fallback && G.Chars3D) safe('chars.dispose', function () { G.Chars3D.dispose(m); });
      warmLive.splice(i, 1);
    }
    if (!warmQ.length) return;
    var u = warmQ.shift();
    m = G.Chars3D ? safe('chars.create', function () { return G.Chars3D.create(u.look || u.cls, u.team); }) : null;
    if (!m) return;
    m.traverse(function (o) { o.frustumCulled = false; o.castShadow = false; });
    m.position.set(focus.x, -2500, focus.z); m.scale.setScalar(0.01);
    scene.add(m); warmLive.push({ m: m, n: 2 });
  }
  // characters far from the camera's subject stop casting shadows (their shadow is a few pixels; the draw calls are not)
  function shadowLod(m, on) {
    if (m.userData.shOn === on) return;
    m.userData.shOn = on;
    m.traverse(function (o) { if (!o.isMesh) return; if (o.userData.cs0 === undefined) o.userData.cs0 = o.castShadow; o.castShadow = on && o.userData.cs0; });
  }
  function makeModel(u) {
    var m = null;
    if (G.Chars3D) m = safe('chars.create', function () { return G.Chars3D.create(u.look || u.cls, u.team); });   // creatures have their own looks
    if (!m) m = fallbackModel(u);
    scene.add(m); models.set(u, m);
    return m;
  }
  G.unitModel = function (u) { return models.get(u) || null; };
  G._buildModels = function (S) { buildModels(S); keys = {}; };
  G._camReset = function (yaw) { cam.yaw = cam.yawT = yaw || 0; cam.pitch = cam.pitchT = 0.36; cam.dist = cam.distT = cam.boom = 330; cam.snap = true; };
  var charOpts = { alpha: 1, preview: false }, frameNo = 0;
  function syncModels(S, dt, t) {
    var us = S.units, p = S.player, lazyBuilt = false; frameNo++;
    if (S.mode && (warmQ.length || warmLive.length)) { warmStep(); lazyBuilt = warmQ.length > 0; }   // one heavy job a frame
    for (var i = 0; i < us.length; i++) {
      var u = us[i], m = models.get(u);
      u.hidden = !!(p && !C.visible(p, u));
      if (S.mode) {                          // cull by distance from the camera's subject; build lazily (at most one new model a frame)
        var cdx = u.x - focus.x, cdy = u.y - focus.z, cd2 = cdx * cdx + cdy * cdy, far = cd2 > (m ? 1350 * 1350 : 1250 * 1250);
        if (u.isMob && !u.alive && u.deadT > 7) {          // creature corpses sink out of the way and free their model
          u.hidden = true;
          if (m) { if (m.parent) m.parent.remove(m); if (!m.userData.fallback && G.Chars3D) safe('chars.dispose', function () { G.Chars3D.dispose(m); }); models.delete(u); m = null; }
          continue;
        }
        if (far) u.hidden = true;
        else if (!m && !u.hidden && !lazyBuilt) { m = makeModel(u); lazyBuilt = true; }
      }
      if (!m) continue;
      m.visible = !u.hidden;
      if (u.hidden) continue;
      if (m.userData.fallback) {
        m.position.set(u.x, u.z || 0, u.y);
        m.rotation.z = u.alive ? 0 : Math.PI / 2; m.position.y += u.alive ? 0 : 14;
      } else {
        charOpts.alpha = u.stealth ? 0.38 : 1;
        // big-map modes: animate distant characters every other frame (halves their cost; not noticeable at that range)
        var adt = dt;
        if (S.mode) { shadowLod(m, cd2 < 650 * 650 && !u.stealth); if (cd2 > 650 * 650) { if ((frameNo + i) & 1) continue; adt = dt * 2; } }
        safe('chars.update', function () { G.Chars3D.update(m, u, adt, t, charOpts); });
        if (u.scale && u.scale !== 1) m.scale.setScalar(u.scale);
      }
    }
  }

  /* ---------- match flow ---------- */
  G.startMatch = function (cfg) {
    cfg = cfg || {};
    lastCfg = { bracket: cfg.bracket || 1, cls: G.CLASSES[cfg.cls] ? cfg.cls : 'vanguard', difficulty: cfg.difficulty || 'normal', allies: cfg.allies || null, enemies: cfg.enemies || null, map: cfg.map || null };
    if (cfg.mode === 'spoils' && G.Spoils) { lastCfg.mode = 'spoils'; lastCfg.teamSize = cfg.teamSize || 1; lastCfg.noPlayer = !!cfg.noPlayer; }
    safe('vfx.reset', function () { G.Vfx && G.Vfx.reset(); });
    var S = E.newMatch(lastCfg, false);
    buildModels(S);
    keys = {};
    cam.yaw = cam.yawT = 0; cam.pitch = cam.pitchT = 0.36; cam.dist = cam.distT = cam.boom = 330; cam.snap = true;
    if (S.mode && S.player) { cam.yaw = cam.yawT = Math.atan2(-S.player.y, -S.player.x); cam.pitch = cam.pitchT = 0.62; focus.x = S.player.x; focus.z = S.player.y; }   // dropping in: face the middle of the map, looking down
    safe('ui.showHud', function () { G.UI && G.UI.showHud(S); });
    safe('audio', function () { if (G.Audio) { G.Audio.init(); G.Audio.setAmbience('arena'); G.Audio.play('start'); } });
  };
  G.rematch = function () { G.startMatch(lastCfg || { bracket: 1, cls: 'vanguard', difficulty: 'normal' }); };
  G.toMenu = function () {
    startDemo();
    safe('ui.showMenu', function () { G.UI && G.UI.showMenu(); });
    safe('audio', function () { G.Audio && G.Audio.setAmbience('menu'); });
  };
  function startDemo() {
    safe('vfx.reset', function () { G.Vfx && G.Vfx.reset(); });
    var S = E.newMatch({ bracket: G.pick([2, 3, 3]), difficulty: 'normal' }, true);
    buildModels(S);
  }

  var DIFF_IDX = { easy: 0, normal: 1, hard: 2 };
  function finishMatch(S) {
    S.resultShown = true;
    if (S.mode) {
      var mr = E.result(), me = S.player;
      if (G.Ranks && G.Ranks.reportSpoils && !(G.Net && G.Net.active)) safe('ranks', function () { G.Ranks.reportSpoils(S.teamSize, mr.placement, mr.teams, me ? (me.stats.pk || 0) : 0); });
      safe('ui.showResult', function () { G.UI && G.UI.showResult(mr); });
      return;
    }
    var r = E.result(), b = S.bracket, d = DIFF_IDX[S.cfg.difficulty] == null ? 1 : DIFF_IDX[S.cfg.difficulty];
    var dk = store.rating[S.cfg.difficulty] ? S.cfg.difficulty : 'normal';
    var before = store.rating[dk][b] || 1500, delta;
    if (r.win) delta = [12, 18, 25][d] + Math.max(0, Math.round((1500 - before) / 40));
    else delta = -[14, 11, 8][d];
    var after = Math.max(0, before + delta);
    store.rating[dk][b] = after;
    if (r.win) store.wins[dk][b]++; else store.losses[dk][b]++;
    saveProfile();
    if (G.Ranks && G.Ranks.reportSolo) safe('ranks', function () { G.Ranks.reportSolo(dk, b, r.win); });
    r.ratingBefore = before; r.ratingAfter = after;
    safe('ui.showResult', function () { G.UI && G.UI.showResult(r); });
  }

  /* ---------- input ---------- */
  var ERR = {
    cd: 'Not ready yet', gcd: 'Not ready yet', notarget: 'No target', range: 'Out of range', tooclose: 'Too close',
    los: 'Target not in line of sight', cc: "Can't do that right now", silenced: 'Silenced', casting: 'Already casting',
    phase: 'The gates are still closed', moving: "Can't cast while moving", stealthAtk: 'Hidden \u2014 use an ability to strike from stealth'
  };
  function playerErr(reason, p) {
    var msg = reason === 'res' ? 'Not enough ' + G.CLASSES[p.cls].resource.name : ERR[reason];
    if (!msg) return;
    safe('ui.error', function () { G.UI && G.UI.error(msg); });
    safe('audio', function () { G.Audio && G.Audio.play('error', { vol: 0.5 }); });
  }
  // nearest enemy, preferring ones roughly in front of the camera and in line of sight
  function nearestEnemy(p) {
    var es = C.enemies(p), best = null, bd = 1e9, fx = Math.cos(cam.yaw), fy = Math.sin(cam.yaw);
    for (var i = 0; i < es.length; i++) {
      var e = es[i], dx = e.x - p.x, dy = e.y - p.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
      var facing = (dx * fx + dy * fy) / d;
      var score = d + (C.los(p.x, p.y, e.x, e.y) ? 0 : 400) + (1 - facing) * 160;
      if (score < bd) { bd = score; best = e; }
    }
    return best;
  }
  function moveHeld() { return keys.KeyW || keys.KeyA || keys.KeyS || keys.KeyD || keys.ArrowUp || keys.ArrowDown; }

  G.Input = {
    mouse: { x: 0, y: 0 },
    setTarget: function (u) {
      var S = G.state, p = S && S.player;
      if (!p || !u || !u.alive) return;
      if (u.team === p.team) p.friend = u;
      else if (C.visible(p, u)) p.target = u;
    },
    // auto-attack on/off for the local player (also told to the server in online matches). on === undefined toggles.
    attack: function (on) {
      var S = G.state, p = S && S.player;
      if (!p || !p.alive || S.phase === 'menu') return;
      if (on === undefined) on = !p.autoOn;
      if (on) {
        if (!(p.target && p.target.alive)) p.target = nearestEnemy(p);
        if (!p.target) { playerErr('notarget', p); return; }
        if (p.stealth) { playerErr('stealthAtk', p); return; }
        C.startAttack(p);
      } else C.stopAttack(p);
      if (G.Net && G.Net.active) G.Net.send({ t: 'atk', on: on ? 1 : 0, tg: on && p.target ? p.target.id : 0 });
    },
    // Spoils of War: move a looted ability to another key by swapping two of the seven loadout slots
    swapSlots: function (a, b) {
      var S = G.state, p = S && S.player;
      if (!p || !p.loadout || !G.Spoils || !G.Spoils.swap || a === b || a < 0 || b < 0 || a > 6 || b > 6) return false;
      if (p.queued) p.queued = null;
      if (!G.Spoils.swap(p, a, b)) return false;
      if (G.Net && G.Net.active) G.Net.send({ t: 'swap', a: a, b: b });
      return true;
    },
    // Spoils of War: throw away the ability in a loadout slot
    dropSlot: function (i) {
      var S = G.state, p = S && S.player;
      if (!p || !p.loadout || !G.Spoils || !G.Spoils.drop || i < 0 || i > 6) return false;
      if (p.queued) p.queued = null;
      var online = G.Net && G.Net.active, id;
      if (online) {                       // the server owns loot: empty the slot here for instant feedback, the orb comes from the server
        id = p.loadout[i]; if (!id || id === 'empty_slot' || !p.alive) return false;
        p.loadout[i] = 'empty_slot'; if (p.ranks) delete p.ranks[id]; p.loadVer = (p.loadVer || 0) + 1;
        G.Net.send({ t: 'drop', i: i });
      } else { id = G.Spoils.drop(p, i); if (!id) return false; }
      safe('ui.announce', function () { G.UI && G.UI.announce && G.UI.announce('Dropped ' + G.ABILITIES[id].name, 'bad'); });
      return true;
    },
    useSlot: function (i, fromQueue) {
      var S = G.state, p = S && S.player;
      if (!p || !p.alive || S.phase === 'menu') return;
      var id = (G.loadoutOf ? G.loadoutOf(p) : G.abilitiesFor(p.cls))[i], ab = G.ABILITIES[id];
      if (!ab || ab.empty) return;
      if (ab.target === 'enemy' && !(p.target && p.target.alive)) p.target = nearestEnemy(p);
      if (ab.cast > 0 && moveHeld() && !p.ccs.root) { if (!fromQueue) playerErr('moving', p); return; }
      var point = null, fx = Math.cos(cam.yaw), fy = Math.sin(cam.yaw);
      if (ab.target === 'ground') {
        point = G.Input.mouse;
        if (!mouse.inside || G.dist(point, p) < 30) { // no useful cursor position: throw it at the target / ahead
          point = p.target && p.target.alive ? { x: p.target.x, y: p.target.y } : { x: p.x + fx * 260, y: p.y + fy * 260 };
        }
      } else if (ab.target === 'dir') {
        var moving = p.move.x || p.move.y;
        if (id === 'vault') { if (!(p.target && p.target.alive)) point = { x: p.x - fx * 400, y: p.y - fy * 400 }; }
        else if (!moving) point = { x: p.x + fx * 400, y: p.y + fy * 400 };
        else point = { x: p.x + p.move.x * 400, y: p.y + p.move.y * 400 };
      }
      var r = (G.Net && G.Net.active) ? G.Net.cast(p, id, point) : C.cast(p, id, null, point);
      if (r === null) { p.queued = null; p.pressed = { slot: i, t: S.t }; return; }
      var soon = (r === 'gcd' && p.gcd <= 0.45) || (r === 'casting' && p.cast && p.cast.dur - p.cast.t <= 0.45);
      if (soon) { p.queued = { slot: i, t: 0.5 }; return; }
      if (!fromQueue) playerErr(r, p);
    }
  };

  /* ---------- key bindings (rebindable in Settings; saved in this browser) ----------
     Actions: slot0..slot6 = the seven ability keys, slot7 = Unbound, attack, jump, target (cycle enemies), ally1..ally3.
     Movement (WASD / arrows), Esc and the mouse are fixed. */
  var BIND_KEY = 'rivalborne-binds-v1';
  var BIND_DEFS = [
    { id: 'slot0', name: 'Ability 1', group: 'Abilities', def: 'Digit1' }, { id: 'slot1', name: 'Ability 2', group: 'Abilities', def: 'Digit2' },
    { id: 'slot2', name: 'Ability 3', group: 'Abilities', def: 'Digit3' }, { id: 'slot3', name: 'Ability 4', group: 'Abilities', def: 'Digit4' },
    { id: 'slot4', name: 'Ability 5', group: 'Abilities', def: 'KeyQ' }, { id: 'slot5', name: 'Ability 6', group: 'Abilities', def: 'KeyE' },
    { id: 'slot6', name: 'Ability 7 (defensive)', group: 'Abilities', def: 'KeyF' }, { id: 'slot7', name: 'Unbound (break free)', group: 'Abilities', def: 'KeyR' },
    { id: 'attack', name: 'Auto-attack on / off', group: 'Combat', def: 'KeyT' }, { id: 'target', name: 'Next enemy target', group: 'Combat', def: 'Tab' },
    { id: 'jump', name: 'Jump', group: 'Combat', def: 'Space' },
    { id: 'ally1', name: 'Target yourself', group: 'Team', def: 'F1' }, { id: 'ally2', name: 'Target ally 2', group: 'Team', def: 'F2' }, { id: 'ally3', name: 'Target ally 3', group: 'Team', def: 'F3' }
  ];
  var FIXED_CODES = { KeyW: 1, KeyA: 1, KeyS: 1, KeyD: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, Escape: 1, Enter: 1, MetaLeft: 1, MetaRight: 1, ContextMenu: 1 };
  var binds = {}, codeToAct = {}, bindSubs = [];
  function codeLabel(code) {
    if (!code) return '\u2014';
    if (code.indexOf('Key') === 0) return code.slice(3);
    if (code.indexOf('Digit') === 0) return code.slice(5);
    if (code.indexOf('Numpad') === 0) return 'Num' + code.slice(6);
    var M = { Space: 'Space', Tab: 'Tab', ShiftLeft: 'Shift', ShiftRight: 'RShift', ControlLeft: 'Ctrl', ControlRight: 'RCtrl', AltLeft: 'Alt', AltRight: 'RAlt', Backquote: '`', Minus: '-', Equal: '=',
      BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', CapsLock: 'Caps', Backspace: 'Bksp', Mouse3: 'Mouse 4', Mouse4: 'Mouse 5', Mouse1: 'Middle' };
    return M[code] || code;
  }
  function rebuildBinds() {
    codeToAct = {};
    BIND_DEFS.forEach(function (d) { if (binds[d.id]) codeToAct[binds[d.id]] = d.id; });
    for (var i = 0; i < 8; i++) G.KEYS[i] = codeLabel(binds['slot' + i]);        // the labels drawn on the action bar
    bindSubs.forEach(function (f) { try { f(); } catch (e) { } });
  }
  function saveBinds() { try { window.localStorage.setItem(BIND_KEY, JSON.stringify(binds)); } catch (e) { } }
  (function loadBinds() {
    var saved = null; try { saved = JSON.parse(window.localStorage.getItem(BIND_KEY) || 'null'); } catch (e) { }
    BIND_DEFS.forEach(function (d) { binds[d.id] = saved && typeof saved[d.id] === 'string' && !FIXED_CODES[saved[d.id]] ? saved[d.id] : (saved && saved[d.id] === '' ? '' : d.def); });
    rebuildBinds();
  })();
  G.Binds = {
    list: BIND_DEFS,
    get: function (id) { return binds[id] || ''; },
    label: function (id) { return codeLabel(binds[id]); },
    codeLabel: codeLabel,
    canUse: function (code) { return !!code && !FIXED_CODES[code]; },
    // bind `code` to an action. A key can only do one thing: whatever had it before is left unbound, and its id is returned.
    set: function (id, code) {
      if (!code || FIXED_CODES[code]) return false;
      var taken = null;
      BIND_DEFS.forEach(function (d) { if (d.id !== id && binds[d.id] === code) { binds[d.id] = ''; taken = d.id; } });
      binds[id] = code; saveBinds(); rebuildBinds();
      return taken || true;
    },
    clear: function (id) { binds[id] = ''; saveBinds(); rebuildBinds(); },
    reset: function () { BIND_DEFS.forEach(function (d) { binds[d.id] = d.def; }); saveBinds(); rebuildBinds(); },
    onChange: function (f) { bindSubs.push(f); }
  };
  function doAction(act, S, p) {
    if (act.indexOf('slot') === 0) { G.Input.useSlot(+act.charAt(4)); return; }
    if (act === 'attack') { G.Input.attack(); return; }
    if (act === 'jump') { if (C.jump(p)) { if (G.Net && G.Net.active) G.Net.send({ t: 'jump' }); safe('audio', function () { G.Audio && G.Audio.play('jump', { vol: 0.5 }); }); airborne = true; } return; }
    if (act === 'target') {
      // Target the enemy nearest the mouse cursor. If that one is already the target, take the next nearest instead,
      // so repeated presses flip between the two enemies closest to the cursor. (Click empty ground to clear.)
      var es = C.enemies(p), cx = mouse.inside ? mouse.cx : cssW / 2, cy = mouse.inside ? mouse.cy : cssH * 0.42, list = [], i2, e2, a2, dd;
      for (i2 = 0; i2 < es.length; i2++) {
        e2 = es[i2]; if (e2.hidden || G.dist(p, e2) > 1500) continue;
        a2 = project(e2.x, 46 * (e2.scale || 1) + (e2.z || 0), e2.y);
        if (!a2.vis || a2.x < -40 || a2.y < -40 || a2.x > cssW + 40 || a2.y > cssH + 40) continue;
        dd = (a2.x - cx) * (a2.x - cx) + (a2.y - cy) * (a2.y - cy);
        list.push({ u: e2, d: dd });
      }
      if (!list.length) {                 // nobody on screen: fall back to whoever is nearest in the world
        for (i2 = 0; i2 < es.length; i2++) if (!es[i2].hidden && G.dist(p, es[i2]) <= 1500) list.push({ u: es[i2], d: G.dist(p, es[i2]) });
      }
      if (!list.length) return;
      list.sort(function (a, b) { return a.d - b.d; });
      var was = p.target;
      p.target = (list[0].u === p.target && list.length > 1) ? list[1].u : list[0].u;
      if (p.target !== was && G.Net && G.Net.active && p.autoOn) G.Net.send({ t: 'atk', on: 1, tg: p.target.id });   // keep attacking the new target online
      return;
    }
    if (act.indexOf('ally') === 0) {
      var team = S.units.filter(function (u) { return u.team === p.team; }), u = team[+act.charAt(4) - 1];
      if (u && u.alive) p.friend = u;
    }
  }
  function onKeyDown(e) {
    var S = G.state;
    if (!S || S.phase === 'menu') return;
    var code = e.code, p = S.player;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var act = codeToAct[code];
    if (act || code === 'Tab' || code === 'Space' || code.indexOf('Arrow') === 0 || /^F[1-4]$/.test(code)) e.preventDefault();
    keys[code] = true;
    if (e.repeat || !p) return;
    if (act) { doAction(act, S, p); return; }
    if (code === 'Escape') {
      if (p.cast) { C.stopCast(p); if (G.Net && G.Net.active) G.Net.send({ t: 'stop' }); } else { p.target = null; p.friend = null; G.Input.attack(false); }
    }
  }
  function onKeyUp(e) { keys[e.code] = false; }

  // project a three.js world point to CSS pixels
  var proj = { x: 0, y: 0, s: 1, vis: false };
  function project(x, up, z) {
    v3.set(x, up, z);
    var d = v3.distanceTo(camera.position);
    v3.project(camera);
    proj.x = (v3.x * 0.5 + 0.5) * cssW; proj.y = (-v3.y * 0.5 + 0.5) * cssH;
    proj.vis = v3.z > -1 && v3.z < 1;
    proj.s = 320 / Math.max(40, d);
    return proj;
  }
  function pickUnit(S, mx, my) {
    var best = null, bd = 1e9, p = S.player, near = 1e9, nearU = null;
    for (var i = 0; i < S.units.length; i++) {
      var u = S.units[i];
      if (!u.alive || u.hidden || (p && !C.visible(p, u)) || u === p) continue;
      var a = project(u.x, 46 + (u.z || 0), u.y);
      if (!a.vis) continue;
      var sc = u.scale > 1 ? u.scale : 1, hw = Math.max(18, 34 * a.s * sc), hh = Math.max(28, 62 * a.s * sc);        // big creatures have a bigger click box
      var dx = Math.abs(mx - a.x), dy = Math.abs(my - a.y);
      if (dx < hw && dy < hh) { var d = dx / hw + dy / hh; if (d < bd) { bd = d; best = u; } }
      else if (!best && dx < hw * 1.7 && dy < hh * 1.35) { var d2 = 10 + dx / hw + dy / hh; if (d2 < near) { near = d2; nearU = u; } }   // a near miss still counts if nothing was hit
    }
    return best || nearU;
  }
  function updateMouseWorld() {
    groundPlane.constant = -((G.state && G.state.player && G.state.player.z) || 0);   // aim on the plane the player stands on
    ndc.set((mouse.cx / cssW) * 2 - 1, -(mouse.cy / cssH) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    var hit = ray.ray.intersectPlane(groundPlane, v3b);
    if (hit && v3b.distanceTo(camera.position) < 3000) { G.Input.mouse.x = v3b.x; G.Input.mouse.y = v3b.z; }
    else { G.Input.mouse.x = camera.position.x + Math.cos(cam.yaw) * 700; G.Input.mouse.y = camera.position.z + Math.sin(cam.yaw) * 700; }
  }
  function onPointerDown(e) {
    safe('audio.init', function () { G.Audio && G.Audio.init(); });
    var S = G.state;
    if (!S || S.phase === 'menu') return;
    mouse.down = true; mouse.button = e.button; mouse.sx = e.clientX; mouse.sy = e.clientY; mouse.moved = 0; mouse.lockTried = false;
    mouse.cx = e.clientX; mouse.cy = e.clientY;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { }
    try { window.focus(); } catch (err) { }
  }
  function onPointerMove(e) {
    var locked = document.pointerLockElement === canvas, dx, dy;
    if (locked) { dx = e.movementX || 0; dy = e.movementY || 0; }   // cursor is pinned: use raw deltas
    else { dx = e.clientX - mouse.cx; dy = e.clientY - mouse.cy; mouse.cx = e.clientX; mouse.cy = e.clientY; }
    mouse.inside = true;
    if (mouse.down) {
      mouse.moved += Math.abs(dx) + Math.abs(dy);
      if (mouse.moved > 5) {
        // once a drag starts, pin the cursor so it can never leave the window while turning
        if (!locked && !mouse.lockTried && canvas.requestPointerLock) {
          mouse.lockTried = true;
          try { var pr = canvas.requestPointerLock(); if (pr && pr.catch) pr.catch(function () { }); } catch (err) { }
        }
        cam.yawT += dx * 0.0048 * sens;
        cam.pitchT = G.clamp(cam.pitchT + dy * 0.0034 * sens, 0.06, 1.25);
      }
    }
  }
  function onPointerUp(e) {
    if (!mouse.down) return;
    mouse.down = false;
    if (document.pointerLockElement === canvas) { try { document.exitPointerLock(); } catch (err) { } }
    try { canvas.releasePointerCapture(e.pointerId); } catch (err) { }
    var S = G.state;
    // a click is a press that barely moved (right-clicks get more slack: the right button also turns the camera, and hands wobble)
    if (mouse.moved <= (mouse.button === 2 ? 14 : 5) && S && S.player && S.phase !== 'menu' && (mouse.button === 0 || mouse.button === 2)) {
      var u = pickUnit(S, mouse.cx, mouse.cy), p = S.player;
      if (u) {
        G.Input.setTarget(u);
        if (mouse.button === 2 && u.team !== p.team && p.target === u) G.Input.attack(true);     // right-click an enemy: target it and start auto-attacking
      } else if (mouse.button === 2) { if (p.target && p.target.alive) G.Input.attack(true); }      // right-click anywhere else: attack the target you already have
      else if (mouse.button === 0) { p.target = null; G.Input.attack(false); }   // left-click empty ground: clear your target
    }
  }
  function onWheel(e) {
    var S = G.state;
    if (!S || S.phase === 'menu') return;
    cam.distT = G.clamp(cam.distT * (e.deltaY > 0 ? 1.12 : 0.89), 150, 560);
    e.preventDefault();
  }

  function applyInput(S, dt) {
    var p = S.player;
    if (!p) return;
    if (keys.ArrowLeft) cam.yawT -= 2.3 * dt;
    if (keys.ArrowRight) cam.yawT += 2.3 * dt;
    var ks = 1;   // mouse turning is applied 1:1, no smoothing
    cam.yaw += (cam.yawT - cam.yaw) * ks;
    cam.pitch += (cam.pitchT - cam.pitch) * ks;
    cam.dist += (cam.distT - cam.dist) * (cam.snap ? 1 : 1 - Math.exp(-dt * 10));
    var f = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
    var r = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
    if (S.sim === 'over') { f = r = 0; }
    var fx = Math.cos(cam.yaw), fy = Math.sin(cam.yaw);
    var mx = fx * f - fy * r, my = fy * f + fx * r;
    var l = Math.sqrt(mx * mx + my * my) || 1;
    p.move.x = mx / l; p.move.y = my / l;
    p.faceYaw = cam.yaw;
    if (p.queued) {
      p.queued.t -= dt;
      if (p.queued.t <= 0) p.queued = null;
      else if (p.gcd <= 0 && !p.cast) { var q = p.queued; p.queued = null; G.Input.useSlot(q.slot, true); }
    }
    updateMouseWorld();
    var hov = mouse.down && mouse.moved > 5 ? null : pickUnit(S, mouse.cx, mouse.cy);
    for (var i = 0; i < S.units.length; i++) {
      var u = S.units[i];
      u.hover = u === hov;
      u.selected = u === p.target && u.alive;
    }
    canvas.style.cursor = hov ? 'pointer' : (mouse.down && mouse.moved > 5 ? 'grabbing' : 'default');
  }

  /* ---------- camera ---------- */
  var focus = { x: 0, y: 0, z: 0 };
  // Spoils of War: once you are down, the camera follows a living team-mate
  function spectated(S, p) {
    if (!S.mode || !p || p.alive || p.deadT < 1.6) { S.spec = null; return p; }
    var sp = S.spec, us = S.units, best = null, bd = 1e12;
    if (sp && sp.alive) return sp;
    for (var i = 0; i < us.length; i++) { var u = us[i]; if (!u.alive || u.isMob || u.team !== p.team) continue; var d = G.dist(u, p); if (d < bd) { bd = d; best = u; } }
    if (best && best !== sp) { S.spec = best; cam.snap = true; safe('ui.announce', function () { G.UI && G.UI.announce && G.UI.announce('Spectating ' + best.name, 'good'); }); }
    return best || p;
  }
  function updateCamera(S, dt) {
    var p = spectated(S, S.player), wantX, wantY, wantZ, lookX, lookY, lookZ;
    if (p && S.phase !== 'menu') {
      var fx = Math.cos(cam.yaw), fz = Math.sin(cam.yaw), rx = -fz, rz = fx;
      var cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch);
      lookX = p.x + rx * 14 + fx * 30; lookY = 92 + (p.z || 0); lookZ = p.y + rz * 14 + fz * 30;
      var d = cam.dist;
      if (p.glide) d += 340 * Math.min(1, (p.jz || 0) / 900);     // dropping in: the camera hangs further back at altitude and closes in for the landing
      // the camera may sit up to ~270 units outside the floor (the wall and stands are see-through from behind);
      // beyond that, shorten the boom
      for (var k = 0; k < 16; k++) {
        wantX = lookX - fx * cp * d; wantZ = lookZ - fz * cp * d;
        if (G.inArena(wantX, wantZ, -270) || d < 120) break;
        d *= 0.93;
      }
      // deep gorges and sinkholes: when a cliff behind the character would force the camera far up, pull it in closer instead
      if (G.map.cliffs) {
        for (k = 0; k < 10 && d > 130; k++) {
          var cl = 0, cy0 = lookY + sp * d;
          for (var cq = 1; cq <= 6; cq++) {
            var ct = cq / 7, cxx = lookX - fx * cp * d * (1 - ct), czz = lookZ - fz * cp * d * (1 - ct);
            var cn = G.groundH(cxx, czz) + 26 - (cy0 + (lookY - cy0) * ct);
            if (cn > 0) cl = Math.max(cl, cn / (1 - ct));
          }
          cl = Math.max(cl, G.groundH(lookX - fx * cp * d, lookZ - fz * cp * d) + 30 - cy0);
          if (cl <= 120) break;
          d *= 0.86;
        }
      }
      // ease boom-length changes (wall limits) so the camera never pops
      cam.boom = cam.snap ? d : cam.boom + (d - cam.boom) * (1 - Math.exp(-dt * 9));
      d = cam.boom;
      wantX = lookX - fx * cp * d; wantZ = lookZ - fz * cp * d;
      wantY = lookY + sp * d;
      // never let raised ground (stairs, terraces) come between the camera and the character: lift the camera over it
      if (!G.map.flat) {
        for (var it = 0; it < 3; it++) {
          var lift = 0;
          for (var q = 1; q <= 6; q++) {
            var tq = q / 7, sx = wantX + (lookX - wantX) * tq, sz = wantZ + (lookZ - wantZ) * tq;
            var need = G.groundH(sx, sz) + 26 - (wantY + (lookY - wantY) * tq);
            if (need > 0) lift = Math.max(lift, need / (1 - tq));
          }
          if (lift <= 0) break;
          wantY += Math.min(lift, 260);
        }
        wantY = Math.max(wantY, G.groundH(wantX, wantZ) + 30);
      }
      focus.x = p.x; focus.y = 52 + (p.z || 0); focus.z = p.y;
    } else {
      cam.orbit += dt * 0.055;
      var a = cam.orbit;
      wantX = Math.cos(a) * 1010; wantZ = Math.sin(a) * 640; wantY = 400 + Math.sin(a * 0.7) * 50;
      lookX = Math.cos(a + 2.6) * 120; lookY = 30; lookZ = Math.sin(a + 2.6) * 60;
      focus.x = 0; focus.y = -9999; focus.z = 0;
    }
    var kf = cam.snap || (p && S.phase !== 'menu') ? 1 : Math.min(1, dt * 14);
    cam.x += (wantX - cam.x) * kf; cam.y += (wantY - cam.y) * kf; cam.z += (wantZ - cam.z) * kf;
    cam.tx += (lookX - cam.tx) * kf; cam.ty += (lookY - cam.ty) * kf; cam.tz += (lookZ - cam.tz) * kf;
    cam.snap = false;
    var sh = (G.Vfx && G.Vfx.shake) ? safe('vfx.shake', function () { return G.Vfx.shake(); }) : null;
    camera.position.set(cam.x + (sh ? sh.x || 0 : 0), Math.max((G.map.cliffs ? G.groundH(cam.x, cam.z) : 0) + 14, cam.y + (sh ? sh.y || 0 : 0)), cam.z + (sh ? sh.z || 0 : 0));
    camera.lookAt(cam.tx, cam.ty, cam.tz);
    if (!(p && S.phase !== 'menu') && arenaMod && arenaMod.menuOrbit) {
      safe('arena.orbit', function () { arenaMod.menuOrbit(performance.now() / 1000, camera); });
      cam.x = camera.position.x; cam.y = camera.position.y; cam.z = camera.position.z; cam.snap = true;
    }
    camera.updateMatrixWorld();
  }

  /* ---------- overlay (nameplates + combat text) ---------- */
  var plateQ = [], plateUnits = [null], plateView = { scale: 1, x0: 0, y0: 0, x1: 0, y1: 0, w: 0, h: 0 }, plateState = null, plateFor = null;
  function drawOverlay(S, t) {
    octx.setTransform(1, 0, 0, 1, 0, 0);
    octx.clearRect(0, 0, overlay.width, overlay.height);
    if (S.phase === 'menu') return;
    if (G.UI && G.UI.drawWorld) {
      if (plateFor !== S) { plateState = Object.create(S); plateState.units = plateUnits; plateFor = S; }
      // project every plate first, then lift any that would sit on top of a nearer one so names and bars never overlap
      var nP = 0, i, j, q, me = S.player, tg = me && me.target;
      for (i = 0; i < S.units.length; i++) {
        var u = S.units[i];
        if (!u.alive || u.hidden) continue;
        var a = project(u.x, 104 + (u.z || 0) + (u.cls === 'vanguard' ? 8 : 0), u.y);
        if (!a.vis) continue;
        q = plateQ[nP] || (plateQ[nP] = {}); nP++;
        q.u = u; q.s = G.clamp(a.s, 0.42, 1.15) * dpr; q.x = a.x * dpr; q.y = a.y * dpr;
        q.pri = (u === me ? 4 : u === tg ? 3 : 0) + a.s;
      }
      plateQ.length = nP;
      plateQ.sort(function (p1, p2) { return p2.pri - p1.pri; });
      for (i = 0; i < nP; i++) {
        q = plateQ[i]; q.hw = 62 * q.s; q.hh = (q.u.cast && !q.u.isPlayer ? 48 : 30) * q.s;
        for (var tries = 0; tries < 5; tries++) {
          var hit = null;
          for (j = 0; j < i; j++) { var o = plateQ[j]; if (Math.abs(o.x - q.x) < o.hw + q.hw && q.y > o.y - o.hh && q.y - q.hh < o.y + 4 * o.s) { hit = o; break; } }
          if (!hit) break;
          q.y = hit.y - hit.hh - 3 * q.s;
        }
      }
      for (i = nP - 1; i >= 0; i--) {
        q = plateQ[i]; var s = q.s, pu = q.u;
        // UI.drawWorld draws the plate just above world point (u.x, u.y - 96): map that point onto the projected head
        octx.setTransform(s, 0, 0, s, q.x - pu.x * s, q.y - (pu.y - 96) * s);
        plateUnits[0] = pu;
        safe('ui.world', function () { G.UI.drawWorld(octx, plateState, t, plateView); });
      }
    }
    if (G.Vfx && G.Vfx.drawOverlay) {
      octx.setTransform(dpr, 0, 0, dpr, 0, 0);
      safe('vfx.overlay', function () { G.Vfx.drawOverlay(octx, project, S, t); });
    }
  }

  /* ---------- class-select preview: render the 3D model into the menu's 2D preview canvas ---------- */
  var pv = null;
  function initPreview() {
    if (!G.Chars3D || !G.Chars) return;
    var orig2d = G.Chars.draw;
    G.Chars.draw = function (ctx, u, t, opts) {
      if (!(u && u.scale >= 2)) return orig2d ? orig2d.apply(G.Chars, arguments) : undefined;
      if (!pv) {
        var c = document.createElement('canvas'); c.width = 600; c.height = 800;
        pv = { canvas: c, r: G.makeRenderer(c, { alpha: true, shadows: false }), scene: new THREE.Scene(), cam: new THREE.PerspectiveCamera(30, 0.75, 10, 2000), models: {}, cur: null, last: 0 };
        pv.r.setClearColor(0x000000, 0); pv.r.setSize(600, 800, false);
        pv.scene.add(new THREE.HemisphereLight(0xcfd8ff, 0x4a3a2c, 0.95));
        var key = new THREE.DirectionalLight(0xfff0d8, 1.5); key.position.set(120, 220, 260); pv.scene.add(key);
        var rim = new THREE.DirectionalLight(0x7aa8ff, 0.9); rim.position.set(-200, 160, -220); pv.scene.add(rim);
        pv.cam.position.set(0, 96, 372); pv.cam.lookAt(0, 84, 0);
      }
      var m = pv.models[u.cls];
      if (!m) { m = pv.models[u.cls] = G.Chars3D.create(u.cls, 0); pv.scene.add(m); }
      if (pv.cur !== m) { if (pv.cur) pv.cur.visible = false; m.visible = true; pv.cur = m; }
      var dt = Math.min(0.05, Math.max(0.001, t - pv.last)); pv.last = t;
      m.position.set(0, 0, 0);
      m.rotation.y = 0.55 + Math.sin(t * 0.5) * 0.5;
      pv.u = pv.u || {};
      for (var k in u) pv.u[k] = u[k];
      pv.u.x = 0; pv.u.y = 0; pv.u.z = 0; pv.u.alive = true; pv.u.aim = Math.PI / 2; pv.u.faceYaw = undefined;
      if (u.vx) { pv.u.vx = 0; pv.u.vy = Math.abs(u.vx); }   // run "forward" (+Z in model space)
      G.Chars3D.update(m, pv.u, dt, t, { alpha: 1, preview: true });
      pv.r.render(pv.scene, pv.cam);
      // image spans 0..160 world units vertically (feet ≈ 86% down); place its feet on (u.x, u.y)
      var H = 199 * u.scale, W = H * 0.75;      // the image spans ~199 world units; feet sit 92% of the way down
      ctx.drawImage(pv.canvas, u.x - W / 2, u.y - H * 0.92, W, H);
    };
  }

  /* ---------- sizing / quality ---------- */
  function resize() {
    cssW = Math.max(320, window.innerWidth); cssH = Math.max(240, window.innerHeight);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    var pr = dpr * pixelScale;
    if (cssW * cssH * pr * pr > maxPx) pr = Math.sqrt(maxPx / (cssW * cssH));
    renderer.setPixelRatio(pr);
    renderer.setSize(cssW, cssH, false);
    camera.aspect = cssW / cssH; camera.updateProjectionMatrix();
    overlay.width = Math.round(cssW * dpr); overlay.height = Math.round(cssH * dpr);
    graceT = 3;
  }
  function setGfx(level, save) {
    gfx = G.clamp(level, 0, GFX.length - 1);
    quality = GFX[gfx].q; maxPx = GFX[gfx].px; pixelScale = GFX[gfx].sc;
    Object.keys(scenes).forEach(function (id) { var mod = arenaFor(id); if (mod) safe('arena.quality', function () { mod.setQuality(quality); }); });
    if (save) { try { localStorage.setItem('aca_gfx2', String(gfx)); } catch (e) { } }
    resize();
  }
  function lowerQuality() { if (gfx > 0) setGfx(gfx - 1, false); }
  // Settings API for the menu's Settings page
  G.Settings = {
    gfxNames: GFX.map(function (g) { return g.name; }),
    getGfx: function () { return gfx; },
    setGfx: function (i) { setGfx(i, true); slowT = 0; graceT = 6; },
    getSens: function () { return sens; },
    setSens: function (v) { sens = G.clamp(+v || 1, 0.3, 3); try { localStorage.setItem('aca_sens', String(sens)); } catch (e) { } },
    gpu: function () { return G.gpu || 'unknown'; },
    software: function () { return !!G.softwareGL; }
  };
  function buildGfxButton() {
    gfxBtn = document.createElement('button');
    gfxBtn.type = 'button';
    gfxBtn.style.cssText = 'position:fixed;left:8px;top:8px;z-index:65;pointer-events:auto;cursor:pointer;font:600 11px system-ui,sans-serif;color:#d8cdb4;background:rgba(18,15,22,.82);border:1px solid #6d5a2c;border-radius:4px;padding:5px 9px;opacity:.85';
    gfxBtn.title = 'Click to change graphics quality';
    gfxBtn.style.display = 'none';
    gfxBtn.addEventListener('click', function () { setGfx((gfx + 1) % GFX.length, true); slowT = 0; graceT = 6; gfxBtn.blur(); });
    document.body.appendChild(gfxBtn);
    // which graphics chip is the browser really using? Software rendering is the usual cause of single-digit fps.
    try {
      var gl = renderer.getContext(), ext = gl.getExtension('WEBGL_debug_renderer_info');
      G.gpu = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
    } catch (e) { G.gpu = 'unknown'; }
    gfxBtn.title = 'Click to change graphics quality. Renderer: ' + G.gpu;
    G.softwareGL = /swiftshader|llvmpipe|software|basic render|softpipe/i.test(G.gpu);
    var note = document.createElement('div');
    note.style.cssText = 'position:fixed;left:8px;top:40px;z-index:65;max-width:340px;font:12px system-ui,sans-serif;color:#d8cdb4;background:rgba(18,15,22,.9);border:1px solid #6d5a2c;border-radius:4px;padding:7px 9px;line-height:1.35;pointer-events:none;display:none';
    document.body.appendChild(note);
    gfxNote = note;
  }

  /* ---------- main loop ---------- */
  function frame(now) { requestAnimationFrame(frame); if (!G._paused) step(now); }
  G._step = step;   // exposed for automated tests
  G._cam = cam;
  function step(now) {
    var t = now / 1000, raw = (now - last) / 1000;
    last = now;
    if (raw > 0.5) raw = 0.016;           // tab was hidden
    var dt = Math.min(0.05, Math.max(0.001, raw));
    var S = G.state;
    if (!S) return;
    applyInput(S, dt);
    if (G.Net && G.Net.active) G.Net.update(dt, t); else E.update(dt);
    if (G.state !== S) return;
    syncModels(S, dt, t);
    updateCamera(S, dt);
    if (arenaMod) safe('arena.update', function () { arenaMod.update(dt, t, S, camera, S.player && S.phase !== 'menu' ? focus : null); });
    if (G.Vfx && G.Vfx.update) safe('vfx.update', function () { G.Vfx.update(dt, t, S); });
    renderer.render(scene, camera);
    drawOverlay(S, t);
    if (S.phase !== 'menu' && G.UI) safe('ui.update', function () { G.UI.update(S, dt, t); });
    // landing thud + music intensity that follows the fight (calm in the countdown, rising as health bars drop)
    var pl = S.player;
    if (airborne && pl && !(pl.jz > 0)) { airborne = false; safe('audio', function () { G.Audio && G.Audio.play('land', { vol: 0.5 }); }); }
    musicT -= raw;
    if (musicT <= 0 && G.Audio && G.Audio.setIntensity) {
      musicT = 0.5;
      var inten = 0.3;
      if (S.phase === 'prep') inten = 0.2;
      else if (S.phase === 'fight') {
        var lowest = 1;
        for (var ui = 0; ui < S.units.length; ui++) { var uu = S.units[ui]; if (uu.alive) lowest = Math.min(lowest, uu.hp / uu.maxHp); }
        inten = G.clamp(0.45 + 0.6 * (1 - lowest), 0, 1);
      } else if (S.phase === 'over') inten = 0.15;
      safe('audio.intensity', function () { G.Audio.setIntensity(inten); });
    }
    if (S.demo && S.sim === 'over' && S.phaseT > 5) startDemo();
    if (!S.demo && S.sim === 'over' && !S.resultShown && S.phaseT > 2.8) finishMatch(S);

    // adaptive quality: if we cannot hold ~45 fps, step down resolution, then shadows/detail
    ema += (raw * 1000 - ema) * 0.05;
    if (graceT > 0) graceT -= raw;
    else if (ema > 21) { slowT += raw; if (slowT > 1.5) { slowT = 0; lowerQuality(); } }
    else slowT = 0;
    G.fps = 1000 / ema;
    gfxT -= raw;
    if (gfxBtn && S.phase === 'menu' && gfxBtn.style.display !== 'none') { gfxBtn.style.display = 'none'; if (gfxNote) gfxNote.style.display = 'none'; }
    if (gfxBtn && gfxT <= 0) {
      gfxT = 0.5; gfxBtn.textContent = 'Graphics: ' + GFX[gfx].name + ' · ' + Math.round(G.fps) + ' fps';
      gfxBtn.style.display = S.phase === 'menu' ? 'none' : '';     // on the menu, graphics live in Settings
      lowFpsT = G.fps < 20 ? lowFpsT + 0.5 : 0;
      if (gfxNote) {
        var show = S.phase !== 'menu' && (G.softwareGL || lowFpsT > 6);
        gfxNote.style.display = show ? '' : 'none';
        if (show) {
          gfxNote.style.borderColor = '#ff5a4a';
          gfxNote.textContent = (G.softwareGL
            ? 'Your browser is drawing this game WITHOUT your graphics card (software rendering), which is why it is slow. Turn on "Use graphics acceleration when available" in your browser settings (Chrome/Edge: Settings > System), then restart the browser.'
            : 'Very low frame rate. Check that graphics/hardware acceleration is on in your browser settings and close other heavy tabs.')
            + ' Renderer: ' + G.gpu;
        }
      }
    }
  }

  function fallbackArena() {
    scene.background = new THREE.Color(0x1a1622);
    scene.add(new THREE.HemisphereLight(0xbfc8ff, 0x5a4630, 0.9));
    var sun = new THREE.DirectionalLight(0xffe2b8, 1.4); sun.position.set(-500, 800, 300); scene.add(sun);
    var floor = new THREE.Mesh(new THREE.CircleGeometry(1, 64), new THREE.MeshStandardMaterial({ color: 0x6b5d4a, roughness: 1 }));
    floor.rotation.x = -Math.PI / 2; floor.scale.set(G.ARENA.rx, G.ARENA.ry, 1); scene.add(floor);
    G.OBSTACLES.forEach(function (o) {
      var m = new THREE.Mesh(new THREE.CylinderGeometry(o.r, o.r, o.h, 16), new THREE.MeshStandardMaterial({ color: 0x4a443c }));
      m.position.set(o.x, o.h / 2, o.y); scene.add(m);
    });
  }

  function boot() {
    canvas = document.getElementById('game');
    overlay = document.getElementById('overlay');
    uiRoot = document.getElementById('ui');
    octx = overlay.getContext('2d');
    if (!window.THREE) { uiRoot.innerHTML = '<div style="padding:40px;font:18px system-ui;color:#e8e0d0">This game needs WebGL (three.js failed to load).</div>'; return; }
    v3 = new THREE.Vector3(); v3b = new THREE.Vector3(); ray = new THREE.Raycaster(); ndc = new THREE.Vector2();
    groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    try { renderer = G.makeRenderer(canvas, {}); }
    catch (e) { uiRoot.innerHTML = '<div style="padding:40px;font:18px system-ui;color:#e8e0d0">This game needs WebGL, which is not available in this browser.</div>'; return; }
    camera = G.makeCamera(1.6);
    G.R3 = { renderer: renderer, scene: null, camera: camera };
    G.MAP_ORDER = G.MAP_ORDER.filter(function (id) { return id === 'crown' || arenaFor(id); });   // only maps whose art is loaded
    useMap('crown');
    resize();
    if (G.Vfx && G.Vfx.init) {
      var before = scene.children.slice();
      safe('vfx.init', function () { G.Vfx.init(scene, camera, renderer); });
      vfxObjs = scene.children.filter(function (o) { return before.indexOf(o) < 0; });
    }
    safe('preview', initPreview);
    buildGfxButton();
    window.addEventListener('resize', resize);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', function () { keys = {}; mouse.down = false; if (document.pointerLockElement === canvas) { try { document.exitPointerLock(); } catch (err) { } } });
    document.addEventListener('visibilitychange', function () { keys = {}; mouse.down = false; });
    canvas.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    document.addEventListener('mouseleave', function () { mouse.inside = false; });
    safe('ui.init', function () { G.UI && G.UI.init(uiRoot); });
    G.toMenu();
    last = performance.now();
    requestAnimationFrame(frame);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
