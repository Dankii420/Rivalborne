/* 85-spoils.js — "Spoils of War": a separate game mode.
   Up to 12 fighters drop into The Shattered Reach in teams. Nobody starts with a class kit: you hunt wild creatures,
   they drop abilities of four rarities taken from every class, and the last team standing wins while the Ashstorm closes in.
   Rules are DOM-free (run headless); the menu page at the bottom only runs in a browser. */
(function () {
  'use strict';
  var G = window.G, A = G.ABILITIES, C = G.Combat, E = G.Engine;
  var SP = G.Spoils = {};

  /* ------------------------------------------------------------------ the tier list (every class ability, ranked) */
  SP.TIERS = [
    { id: 'common', name: 'Common', color: '#b9c0c8' },
    { id: 'rare', name: 'Rare', color: '#4aa3ff' },
    { id: 'epic', name: 'Epic', color: '#b667ff' },
    { id: 'legendary', name: 'Legendary', color: '#ffad33' }
  ];
  SP.LIST = {
    legendary: ['hoarfrost_shell', 'executioners_arc', 'ember_lance', 'piercing_shot', 'mending_light', 'bull_rush', 'terrify'],
    epic: ['stasis_prism', 'nerve_strike', 'phase_step', 'shadowstep', 'veil', 'lifeleech', 'aegis_of_dawn', 'radiant_lash', 'blinding_radiance', 'iron_resolve', 'grave_pact', 'amber_trap'],
    rare: ['rending_blow', 'viper_strike', 'quick_volley', 'frost_shackle', 'spell_rift', 'phantom_guard', 'flicker', 'wild_aspect', 'umbral_ward', 'renewing_bloom', 'unshaken', 'unbroken', 'cinder_brand', 'withering_curse'],
    common: ['crippling_sweep', 'skullcrack', 'glacial_spike', 'throat_jab', 'purify', 'hobbling_shot', 'vault', 'hunters_remedy', 'unravel']
  };
  // chance (in %) that a drop is of each tier: [common, rare, epic, legendary]
  SP.DROP = {
    creature: { chance: 0.9, count: 1, odds: [55, 30, 12, 3] },       // ordinary creatures: 90% to drop one ability
    elite: { chance: 1, count: 2, odds: [10, 40, 35, 15] },           // elites always drop two
    fighter: { chance: 1, count: 1, odds: [0, 0, 0, 0] }              // a fallen rival drops the best ability they carried
  };
  var TIER_OF = {}, TIER_IDX = { common: 0, rare: 1, epic: 2, legendary: 3 };
  SP.TIERS.forEach(function (t) { SP.LIST[t.id].forEach(function (id) { TIER_OF[id] = t.id; }); });
  SP.tierOf = function (id) { return TIER_OF[id] || null; };
  SP.tierInfo = function (id) { var t = TIER_OF[id]; return t ? SP.TIERS[TIER_IDX[t]] : null; };
  SP.SLOTS = 7; SP.CAMPS = 18; SP.CHESTS = 26;
  SP.TEAM_SIZES = [{ size: 1, name: 'Solo', sub: '12 fighters, every one for themselves' }, { size: 2, name: 'Duos', sub: '6 teams of two' }, { size: 3, name: 'Trios', sub: '4 teams of three' }, { size: 4, name: 'Squads', sub: '3 teams of four' }];
  SP.NAME = 'Spoils of War';
  SP.MAX_RANK = 3; SP.RANK_BONUS = 0.15;          // a second and third copy of an ability rank it up: +15% damage/healing each
  SP.MAX_LEVEL = 10; SP.LEVEL_HP = 0.06; SP.LEVEL_DMG = 0.05;   // each fighter level: +6% health, +5% damage
  SP.XP = { creature: 45, elite: 160, chest: 50, fighter: 150 };
  SP.XP_SHARE = [1, 0.7, 0.55, 0.45];              // each of 1/2/3/4 team-mates in range gets this share of a reward
  SP.xpFor = function (level) { return 50 + 30 * level; };       // xp needed to go from `level` to the next
  SP.CHEST = { wooden: { count: 1, odds: [35, 40, 20, 5] }, gilded: { count: 2, odds: [0, 35, 45, 20] } };
  // the Ashstorm: full map for `wait` seconds, closes to radius r1 over `dur`, then collapses to nothing (which ends any match by ~6 minutes)
  SP.STORM = { r0: 3000, r1: 320, wait: 75, dur: 210, collapse: 5 };
  SP.CALM = 75;                                   // bots leave rivals alone this long unless provoked or bumped into
  var MOB_TEAM = 20;

  function rollTier(odds) {
    var r = Math.random() * 100, i;
    for (i = 0; i < 4; i++) { if (r < odds[i]) return SP.TIERS[i].id; r -= odds[i]; }
    return 'common';
  }

  /* ------------------------------------------------------------------ creatures */
  var MOBS = {
    raider: { name: 'Ashfang Raider', cls: 'vanguard', hp: 3600, speed: 185, scale: 0.86, auto: { kind: 'melee', range: 100, swing: 1.9, dmg: [150, 190], school: 'physical', gain: 0 } },
    stalker: { name: 'Mire Stalker', cls: 'shade', hp: 3000, speed: 210, scale: 0.84, auto: { kind: 'melee', range: 100, swing: 1.3, dmg: [115, 145], school: 'physical', gain: 0 } },
    poacher: { name: 'Thornback Poacher', cls: 'ranger', hp: 2800, speed: 180, scale: 0.86, auto: { kind: 'ranged', range: 520, swing: 2.1, dmg: [165, 205], school: 'physical', gain: 0, proj: 'arrow', projSpeed: 1400 } },
    warlord: { name: 'Gravemaw Warlord', cls: 'vanguard', hp: 12000, speed: 200, scale: 1.34, elite: true, kit: ['crippling_sweep', 'bull_rush'], auto: { kind: 'melee', range: 112, swing: 1.8, dmg: [320, 390], school: 'physical', gain: 0 } },
    seer: { name: 'Hollow Seer', cls: 'blightcaller', hp: 10000, speed: 175, scale: 1.3, elite: true, kit: ['withering_curse', 'lifeleech'], auto: { kind: 'ranged', range: 560, swing: 2.0, dmg: [230, 280], school: 'shadow', gain: 0, proj: 'shadowbolt', projSpeed: 1100 } }
  };
  // everyone needs a basic attack here, so casters get a wand-style ranged one
  var WAND = {
    arcanist: { kind: 'ranged', range: 560, swing: 1.8, dmg: [250, 300], school: 'frost', gain: 0, proj: 'icespike', projSpeed: 1300 },
    lightwarden: { kind: 'ranged', range: 560, swing: 1.8, dmg: [250, 300], school: 'holy', gain: 0, proj: 'holybolt', projSpeed: 1300 },
    blightcaller: { kind: 'ranged', range: 560, swing: 1.8, dmg: [250, 300], school: 'shadow', gain: 0, proj: 'shadowbolt', projSpeed: 1100 }
  };

  function freeSpot(x, y, pad) {
    var obs = G.OBSTACLES, i, guard = 0, moved = true;
    while (moved && guard++ < 8) {
      moved = false;
      for (i = 0; i < obs.length; i++) {
        var dx = x - obs[i].x, dy = y - obs[i].y, rr = obs[i].r + pad, d2 = dx * dx + dy * dy;
        if (d2 < rr * rr) { var d = Math.sqrt(d2) || 1; x = obs[i].x + dx / d * rr; y = obs[i].y + dy / d * rr; moved = true; }
      }
    }
    var p = { x: x, y: y }; G.clampArena(p, 40); return p;
  }

  /* ------------------------------------------------------------------ match setup */
  SP.newMatch = function (cfg, mkUnit) {
    var size = G.clamp(cfg.teamSize || 1, 1, 4), nTeams = Math.max(2, Math.floor(12 / size)), i, j, used = {};
    G.setMap('wilds');
    var S = {
      map: 'wilds', mode: 'spoils', phase: 'prep', sim: 'prep', demo: false, phaseT: 7, time: 0, t: 0,
      gate: 1, dampening: 0, bracket: size, units: [], player: null, projectiles: [], zones: [], winner: null, done: false,
      cfg: cfg, diff: G.DIFFICULTY[cfg.difficulty] || G.DIFFICULTY.normal, resultShown: false,
      loot: [], lootId: 1, chests: [], teamSize: size, nTeams: nTeams, teamsLeft: nTeams, placement: 0, feed: [],
      storm: { x: 0, y: 0, r: SP.STORM.r0, r0: SP.STORM.r0, r1: SP.STORM.r1, wait: SP.STORM.wait, dur: SP.STORM.dur, tick: 0 }
    };
    function nm(cls) { var pool = G.NAMES[cls].filter(function (x) { return !used[x]; }); var v = G.pick(pool.length ? pool : G.NAMES[cls]); used[v] = 1; return v; }
    // online rooms: cfg.slots = [{team, cls, name, pid}] lists the human fighters (several per team allowed); every other place is a bot
    var seats = null;
    if (cfg.slots) {
      seats = []; S.net = true;
      for (i = 0; i < nTeams; i++) seats.push([]);
      cfg.slots.forEach(function (sl) { var q = seats[sl.team]; if (q && q.length < size) { q.push(sl); used[sl.name] = 1; } });
    }
    var a0 = Math.random() * G.TAU;
    for (i = 0; i < nTeams; i++) {
      var ang = a0 + i * G.TAU / nTeams, bx = Math.cos(ang) * 1500, by = Math.sin(ang) * 1500;
      for (j = 0; j < size; j++) {
        var seat = seats ? seats[i][j] : null, me = !seats && !cfg.noPlayer && i === 0 && j === 0;
        var cls = me ? (G.CLASSES[cfg.cls] ? cfg.cls : 'vanguard') : seat && G.CLASSES[seat.cls] ? seat.cls : G.pick(G.CLASS_ORDER);
        var u = mkUnit(cls, i, 0, 1, me, me ? 'You' : seat ? seat.name : nm(cls));
        if (seat) { u.human = true; u.pid = seat.pid || null; }
        var sp = freeSpot(bx - Math.sin(ang) * (j - (size - 1) / 2) * 90, by + Math.cos(ang) * (j - (size - 1) / 2) * 90, 60);
        u.x = sp.x; u.y = sp.y; u.aim = ang + Math.PI; u.dir = Math.cos(u.aim) >= 0 ? 1 : -1;
        u.hp = u.maxHp = 15000; u.speed = 232;
        u.loadout = []; for (var k = 0; k < SP.SLOTS; k++) u.loadout.push('empty_slot');
        u.free = true; u.auto = G.CLASSES[cls].auto || WAND[cls];
        u.jz = 1300 + j * 40; u.glide = 190;
        u.sp = { think: Math.random() * 0.4 }; u.spi = S.units.length;
        u.level = 1; u.xp = 0; u.lvlMul = 1; u.ranks = {}; u.baseHp = u.maxHp;
        if (me) S.player = u;
        S.units.push(u);
      }
    }
    S.nF = S.units.length;             // fighters come first in S.units; creatures follow
    // creature camps: twos and threes scattered over the map, elites nearer the middle
    var camps = [], tries = 0;
    while (camps.length < SP.CAMPS && tries++ < 900) {
      var cx = (Math.random() * 2 - 1) * 1700, cy = (Math.random() * 2 - 1) * 1700, ok = Math.sqrt(cx * cx + cy * cy) > 520;
      for (i = 0; ok && i < camps.length; i++) if (G.dist2(cx, cy, camps[i].x, camps[i].y) < 430) ok = false;
      for (i = 0; ok && i < S.units.length; i++) if (G.dist2(cx, cy, S.units[i].x, S.units[i].y) < 420) ok = false;
      if (ok) camps.push({ x: cx, y: cy });
    }
    function mob(kind, x, y) {
      var d = MOBS[kind], sp = freeSpot(x, y, 50), u = mkUnit(d.cls, MOB_TEAM, 0, 1, false, d.name);
      u.x = sp.x; u.y = sp.y; u.isMob = true; u.elite = !!d.elite; u.kind = kind; u.scale = d.scale;
      u.hp = u.maxHp = d.hp; u.speed = d.speed; u.auto = d.auto; u.free = true; u.loadout = (d.kit || []).slice();
      u.home = { x: sp.x, y: sp.y }; u.aim = Math.random() * G.TAU; u.sp = { think: Math.random() * 0.5 }; u.spi = S.units.length;
      S.units.push(u);
    }
    var kinds = ['raider', 'stalker', 'poacher'];
    camps.forEach(function (c, n) { mob(G.pick(kinds), c.x - 45, c.y); mob(G.pick(kinds), c.x + 45, c.y + 30); if (n % 2) mob(G.pick(kinds), c.x, c.y - 60); });
    for (i = 0; i < 4; i++) { var ea = a0 + 0.6 + i * G.TAU / 4; mob(i % 2 ? 'seer' : 'warlord', Math.cos(ea) * 420, Math.sin(ea) * 420); }
    // treasure chests: walk into one to open it. Gilded ones sit near the middle.
    tries = 0;
    while (S.chests.length < SP.CHESTS && tries++ < 900) {
      var gilded = S.chests.length < 5, rr = gilded ? 300 + Math.random() * 450 : 700 + Math.random() * 1150, ca = Math.random() * G.TAU;
      var cp = freeSpot(Math.cos(ca) * rr, Math.sin(ca) * rr, 70), far = true;
      for (i = 0; far && i < S.chests.length; i++) if (G.dist2(cp.x, cp.y, S.chests[i].x, S.chests[i].y) < 330) far = false;
      if (far) S.chests.push({ id: S.chests.length + 1, x: cp.x, y: cp.y, kind: gilded ? 'gilded' : 'wooden', open: false, rot: Math.random() * G.TAU });
    }
    S.units.forEach(function (u) { u.gz = 0; u.z = u.jz || 0; });
    return S;
  };

  /* ------------------------------------------------------------------ loot */
  // messages and sounds meant for one fighter: the local player offline; online the server sets SP.feedFor / SP.sfxFor to route them to that player's client
  function lead(u) { return !!(u && (u.isPlayer || u.human)); }
  function feed(S, text, kind, u) { if (SP.feedFor) SP.feedFor(u || S.player, text, kind || 'good'); else if (E.announce) E.announce(text, kind || 'good'); }
  function psfx(name, u, vol) { if (SP.sfxFor) SP.sfxFor(u, name, vol); else E.sfx(name, u, vol); }
  function dropLoot(S, x, y, id) {
    var a = Math.random() * G.TAU, r = 26 + Math.random() * 40, p = freeSpot(x + Math.cos(a) * r, y + Math.sin(a) * r, 26);
    S.loot.push({ id: S.lootId++, ab: id, tier: TIER_OF[id], x: p.x, y: p.y, t: 0, dur: 75 });
  }
  // experience: the killer's team-mates nearby share it (see XP_SHARE)
  SP.addXp = function (S, src, amt) {
    if (!src || src.isMob) return;
    var n = 0;
    S.units.forEach(function (o) { if (o.alive && !o.isMob && o.team === src.team && (o === src || G.dist(o, src) <= 700)) n++; });
    amt = Math.round(amt * (SP.XP_SHARE[n - 1] || 0.45));
    S.units.forEach(function (o) {
      if (!o.alive || o.isMob || o.team !== src.team || (o !== src && G.dist(o, src) > 700) || o.level >= SP.MAX_LEVEL) return;
      o.xp += amt;
      while (o.level < SP.MAX_LEVEL && o.xp >= SP.xpFor(o.level)) {
        o.xp -= SP.xpFor(o.level); o.level++;
        var add = o.baseHp * SP.LEVEL_HP; o.maxHp += add; o.hp = Math.min(o.maxHp, o.hp + add + o.maxHp * 0.15);
        o.lvlMul = 1 + SP.LEVEL_DMG * (o.level - 1);
        if (lead(o)) { feed(S, 'Level ' + o.level + ' \u2014 more health and damage', 'good', o); psfx('heal', o, 0.8); }
      }
      if (o.level >= SP.MAX_LEVEL) o.xp = 0;
    });
  };
  SP.onKill = function (u, src) {
    var S = G.state, i;
    if (!S || !S.mode || u.noDrop) return;
    SP.addXp(S, src, u.isMob ? (u.elite ? SP.XP.elite : SP.XP.creature) : SP.XP.fighter);
    if (u.isMob) {
      var d = SP.DROP[u.elite ? 'elite' : 'creature'];
      if (Math.random() < d.chance) for (i = 0; i < d.count; i++) dropLoot(S, u.x, u.y, G.pick(SP.LIST[rollTier(d.odds)]));
      if (src && src.alive && !src.isMob) E.heal(src, src, src.maxHp * (u.elite ? 0.2 : 0.08), 'unbroken');
      return;
    }
    S.lastDown = u.team;
    // a fallen fighter drops the best thing they carried
    var best = null, bi = -1;
    for (i = 0; i < u.loadout.length; i++) { var t = TIER_IDX[TIER_OF[u.loadout[i]]]; if (t != null && t > bi) { bi = t; best = u.loadout[i]; } }
    if (best) dropLoot(S, u.x, u.y, best);
    var nF = S.nF || S.units.length;
    for (i = 0; i < nF; i++) {
      var pl = S.units[i];
      if (!lead(pl)) continue;
      if (u === pl) feed(S, 'You have fallen', 'bad', pl);
      else if (u.team === pl.team) feed(S, u.name + ' has fallen', 'bad', pl);
      else if (src && src.team === pl.team) feed(S, u.name + ' eliminated', 'good', pl);
    }
  };
  // returns the slot index the ability went into, or -1 if the unit has no use for it
  SP.give = function (u, id) {
    var L = u.loadout, i, mine = TIER_IDX[TIER_OF[id]];
    if (!L || mine == null) return -1;
    i = L.indexOf(id);
    if (i >= 0) {                      // a copy of something you already hold ranks it up
      if (!u.ranks || (u.ranks[id] || 1) >= SP.MAX_RANK) return -1;
      u.ranks[id] = (u.ranks[id] || 1) + 1; u.loadVer = (u.loadVer || 0) + 1;
      return { slot: i, replaced: null, rank: u.ranks[id] };
    }
    i = L.indexOf('empty_slot');
    if (i < 0) {                       // full: swap out the lowest tier, if the new one is better
      var worst = -1, wt = 9;
      for (var k = 0; k < L.length; k++) { var t = TIER_IDX[TIER_OF[L[k]]]; if (t < wt) { wt = t; worst = k; } }
      if (worst < 0 || wt >= mine) return -1;
      i = worst;
    }
    var old = L[i]; L[i] = id; u.loadVer = (u.loadVer || 0) + 1;
    u.cds[id] = 0; if (u.ranks) { u.ranks[id] = 1; if (old !== 'empty_slot') delete u.ranks[old]; }
    return { slot: i, replaced: old !== 'empty_slot' ? old : null, rank: 1 };
  };
  function wants(u, id) {
    var L = u.loadout, mine = TIER_IDX[TIER_OF[id]];
    if (!L) return false;
    if (L.indexOf(id) >= 0) return !!u.ranks && (u.ranks[id] || 1) < SP.MAX_RANK;
    if (L.indexOf('empty_slot') >= 0) return true;
    for (var k = 0; k < L.length; k++) if (TIER_IDX[TIER_OF[L[k]]] < mine) return true;
    return false;
  }

  /* ------------------------------------------------------------------ per-frame rules: storm, pickups, win check */
  SP.update = function (S, dt) {
    var us = S.units, i, j, u, st = S.storm;
    if (S.sim === 'prep') { for (i = 0; i < us.length; i++) if (us[i].glide) us[i].lastHurt = S.t; return; }
    if (S.sim !== 'fight') return;
    // the Ashstorm closes in
    var k = G.clamp((S.time - st.wait) / st.dur, 0, 1);
    st.r = st.r0 + (st.r1 - st.r0) * k;
    if (S.time > st.wait + st.dur) st.r = Math.max(0, st.r1 - (S.time - st.wait - st.dur) * SP.STORM.collapse);
    st.tick += dt;
    if (st.tick >= 1) {
      st.tick -= 1;
      var burn = 0.04 + 0.06 * k;
      for (i = 0; i < us.length; i++) {
        u = us[i];
        if (!u.alive || (st.r > 0 && G.dist2(u.x, u.y, st.x, st.y) <= st.r)) continue;
        if (u.isMob) { u.noDrop = true; E.kill(u, null); continue; }
        u.hp -= u.maxHp * burn; u.lastHurt = S.t; u.flash = 1;
        E.emit('text', { x: u.x, y: u.y - 96, str: String(Math.round(u.maxHp * burn)), kind: 'dmg', mine: lead(u), u: u, src: null, dot: true });
        if (u.hp <= 0) E.kill(u, null);
      }
    }
    // loot: walk over an orb to take it
    for (i = S.loot.length - 1; i >= 0; i--) {
      var L = S.loot[i]; L.t += dt;
      if (L.t > L.dur) { S.loot.splice(i, 1); continue; }
      if (L.t < 0.5) continue;
      for (j = 0; j < us.length; j++) {
        u = us[j];
        if (!u.alive || u.isMob || u.jz > 30 || G.dist2(u.x, u.y, L.x, L.y) > 44) continue;
        var got = SP.give(u, L.ab);
        if (got === -1) continue;
        S.loot.splice(i, 1);
        if (lead(u)) {
          var ti = SP.tierInfo(L.ab);
          feed(S, got.rank > 1 ? A[L.ab].name + ' is now rank ' + got.rank : ti.name + ': ' + A[L.ab].name + ' \u2014 key ' + G.KEYS[got.slot] + (got.replaced ? ' (replaced ' + A[got.replaced].name + ')' : ''), 'good', u);
          psfx('shield', u, 0.8);
        }
        break;
      }
    }
    // chests: the first fighter to walk into one opens it
    for (i = 0; i < S.chests.length; i++) {
      var ch = S.chests[i]; if (ch.open) continue;
      for (j = 0; j < us.length; j++) {
        u = us[j];
        if (!u.alive || u.isMob || u.jz > 30 || G.dist2(u.x, u.y, ch.x, ch.y) > 52) continue;
        ch.open = true; ch.openT = S.t;
        var cd = SP.CHEST[ch.kind];
        for (var q = 0; q < cd.count; q++) dropLoot(S, ch.x, ch.y, G.pick(SP.LIST[rollTier(cd.odds)]));
        SP.addXp(S, u, SP.XP.chest * (ch.kind === 'gilded' ? 2 : 1));
        if (lead(u)) psfx('trap', u, 0.8);
        break;
      }
    }
    // who is left
    var alive = {}, n = 0, last = -1, mine = false, pl = S.player;
    for (i = 0; i < us.length; i++) { u = us[i]; if (u.alive && !u.isMob && !alive[u.team]) { alive[u.team] = 1; n++; last = u.team; if (pl && u.team === pl.team) mine = true; } }
    S.teamsLeft = n;
    if (S.done) return;
    // every team's placement, fixed the moment its last fighter falls (online, each human gets their own team's)
    var tp = S.teamPlace || (S.teamPlace = {});
    for (i = 0; i < S.nTeams; i++) if (!alive[i] && tp[i] == null) tp[i] = n + 1;
    if (n === 0) {                       // the storm took the last fighters in the same instant: the one who fell last wins
      S.done = true; S.winner = S.lastDown != null ? S.lastDown : -1; S.placement = pl && S.winner === pl.team ? 1 : 2;
    }
    else if (pl && !mine && !S.done) { S.done = true; S.placement = n + 1; S.winner = -1; }
    else if (n <= 1 && !S.done) { S.done = true; S.winner = last; S.placement = pl && last === pl.team ? 1 : 2; }
    if (S.done && S.winner >= 0) { if (n === 0) for (i = 0; i < S.nTeams; i++) if (tp[i] === 1) tp[i] = 2; tp[S.winner] = 1; }
  };

  // pov (optional): the fighter whose result this is (online: one per human). Without it, the local player's.
  SP.result = function (S, pov) {
    var pl = pov || S.player, place = pov ? ((S.teamPlace && S.teamPlace[pov.team]) || S.teamsLeft + 1) : S.placement, win = place === 1, units = [];
    S.units.forEach(function (u) {
      if (u.isMob) return;
      units.push({ id: u.id, name: u.name, cls: u.cls, team: pl && u.team === pl.team ? 0 : 1, isPlayer: pov ? u === pov : u.isPlayer, dmg: Math.round(u.stats.dmg), heal: Math.round(u.stats.heal), cc: u.stats.cc, kills: u.stats.kills, alive: u.alive });
    });
    var rivals = units.filter(function (u) { return u.team === 1; }).sort(function (a, b) { return (b.kills - a.kills) || (b.dmg - a.dmg); }).slice(0, 5);
    return {
      win: win, mode: 'spoils', bracket: 1, duration: S.time, noRating: true, placement: place, teams: S.nTeams,
      title: win ? 'VICTORY' : 'ELIMINATED',
      sub: SP.NAME + '  \u00B7  ' + SP.TEAM_SIZES[S.teamSize - 1].name + '  \u00B7  Placed #' + place + ' of ' + S.nTeams + '  \u00B7  ',
      teamNames: [S.teamSize > 1 ? 'Your team' : 'You', 'Top rivals'], teamTags: [win ? 'Last standing' : 'Placed #' + place, ''],
      units: units.filter(function (u) { return u.team === 0; }).concat(rivals)
    };
  };

  /* ------------------------------------------------------------------ AI: one brain for rival fighters, bot team-mates and creatures */
  function hpP(u) { return u.hp / u.maxHp; }
  function hasAura(u, id) { for (var i = 0; i < u.auras.length; i++) if (u.auras[i].id === id) return u.auras[i]; return null; }
  function guarded(u) { for (var i = 0; i < u.auras.length; i++) { var d = u.auras[i].def; if (u.auras[i].kind === 'buff' && (d.dmgTaken < 1 || d.absorb || d.dodge || d.immune)) return true; } return false; }
  function immune(u) { for (var i = 0; i < u.auras.length; i++) if (u.auras[i].def.immune) return true; return false; }
  function breakable(u) { for (var i = 0; i < u.auras.length; i++) if (u.auras[i].def.breakOnDamage) return true; return false; }
  function badMagic(u) { for (var i = 0; i < u.auras.length; i++) { var a = u.auras[i], d = a.def; if (a.kind === 'debuff' && d.magic && (d.cc || d.speed < 1 || d.dot)) return true; } return false; }
  function casts(u) { var L = u.loadout; if (!L) return false; for (var i = 0; i < L.length; i++) if (A[L[i]] && A[L[i]].cast > 0) return true; return false; }
  function owned(u) { var n = 0, L = u.loadout; if (L) for (var i = 0; i < L.length; i++) if (L[i] !== 'empty_slot') n++; return n; }
  function power(u) { return u.hp * (1 + 0.1 * owned(u)) * (u.lvlMul || 1); }
  // what an ability is for, worked out once from its effect list
  var KIND = {};
  function kindOf(id) {
    var k = KIND[id]; if (k) return k;
    var ab = A[id], lists = [ab.fx], i, j, f, au;
    k = KIND[id] = { tg: ab.target, cast: ab.cast || 0, range: ab.range || 0, min: ab.minRange || 0 };
    for (i = 0; i < ab.fx.length; i++) if (ab.fx[i].t === 'aoe' || ab.fx[i].t === 'trap') { k[ab.fx[i].t] = ab.fx[i].r; lists.push(ab.fx[i].fx); }
    for (j = 0; j < lists.length; j++) for (i = 0; i < lists[j].length; i++) {
      f = lists[j][i];
      if (f.t === 'dmg') { k.dmg = true; if (f.perDot) k.perDot = true; }
      else if (f.t === 'heal') k.heal = true;
      else if (f.t === 'interrupt') k.kick = true;
      else if (f.t === 'charge' || f.t === 'behind' || f.t === 'blink' || f.t === 'leap' || f.t === 'dispel') k[f.t] = true;
      else if (f.t === 'aura' && (au = G.AURAS[f.id])) {
        if (au.kind === 'buff') {
          k.buff = f.id;
          if (au.immune) k.immune = true; if (au.stealth) k.stealth = true; if (au.absorb) k.absorb = true; if (au.dmgTaken < 1) k.dr = true;
          if (au.dodge) k.dodge = true; if (au.hot) k.hot = true; if (au.speed > 1) k.haste = true; if (au.dotLeech) k.dr = true;
        } else {
          if (au.cc && au.cc !== 'silence') { k.cc = au.cc; k.brk = !!au.breakOnDamage; }
          if (au.dot) k.dot = f.id;
        }
      }
    }
    k.tool = !!(k.heal || k.hot || k.stealth || k.blink || k.leap || k.immune || k.haste || k.cc);
    return k;
  }
  function press(u, id, tgt, pt) {
    if (A[id].cast > 0) { u.move.x = u.move.y = 0; }
    if (C.cast(u, id, tgt, pt) !== null) return false;
    if (A[id].cast > 0) u.sp.dest = null;
    return true;
  }
  function awayPt(u, from, dist, S) {
    var dx = u.x - from.x, dy = u.y - from.y, l = Math.sqrt(dx * dx + dy * dy) || 1, st = S.storm;
    var p = { x: u.x + dx / l * dist, y: u.y + dy / l * dist }, pr = G.dist2(p.x, p.y, st.x, st.y), lim = Math.max(40, st.r - 220);
    if (pr > lim) { p.x = st.x + (p.x - st.x) / pr * lim; p.y = st.y + (p.y - st.y) / pr * lim; }
    return G.clampArena(p, 70);
  }

  function moveTo(u, x, y, stop, S) {
    var b = u.sp, dx = x - u.x, dy = y - u.y, d = Math.sqrt(dx * dx + dy * dy), t = S.t;
    if (!(d > (stop || 12))) { u.move.x = u.move.y = 0; b.ml = 0; return true; }
    dx /= d; dy /= d;
    // steer round rocks and trees: push sideways from anything directly ahead
    var obs = G.OBSTACLES, i, ax = 0, ay = 0;
    for (i = 0; i < obs.length; i++) {
      var ox = obs[i].x - u.x, oy = obs[i].y - u.y;
      if (ox > 260 || ox < -260 || oy > 260 || oy < -260) continue;
      var f = ox * dx + oy * dy;
      if (f < 0 || f > 150 + obs[i].r || f > d + obs[i].r) continue;
      var side = ox * -dy + oy * dx, lim = obs[i].r + 34;
      if (Math.abs(side) < lim) { var w = (lim - Math.abs(side)) / lim, sg = side >= 0 ? -1 : 1; ax += -dy * sg * w * 1.6; ay += dx * sg * w * 1.6; }
    }
    // no progress for half a second while trying to walk: side-step for a moment (alternating sides)
    if (!b.ml || t - b.ml > 0.2) { b.mt = t; b.mx = u.x; b.my = u.y; }
    else if (t - b.mt >= 0.5) {
      var want = (u.speed || 230) * (u.ccs.slow || 1) * (t - b.mt);
      if (G.dist2(u.x, u.y, b.mx, b.my) < want * 0.3 && !u.ccs.root && !C.isCC(u) && !u.dash) { b.sd = t - (b.st || -9) < 2.5 ? -(b.sd || 1) : (Math.random() < 0.5 ? 1 : -1); b.st = t + 0.55; }
      b.mt = t; b.mx = u.x; b.my = u.y;
    }
    b.ml = t;
    if (t < b.st) { u.move.x = -dy * b.sd + dx * 0.25; u.move.y = dx * b.sd + dy * 0.25; return false; }
    u.move.x = dx + ax; u.move.y = dy + ay;
    return false;
  }

  // press the one thing in the loadout that makes most sense right now; returns true if something was used
  function useKit(u, tg, S) {
    var b = u.sp, L = u.loadout, i, id, ab, k, p = hpP(u), hurt = S.t - u.lastHurt < 2.5, d = tg ? G.dist(u, tg) : 1e9;
    var mis = u.isMob ? 0 : (S.diff.mistake || 0), st = S.storm;
    if (!L) return false;
    if (C.isCC(u)) {                   // stunned or feared: only the emergency buttons work
      if (u.isMob || !hurt || p > 0.45 || hasAura(u, 'hoarfrost_shell') || Math.random() < mis * 2 || b.out) return false;
      for (i = 0; i < L.length; i++) if (A[L[i]] && A[L[i]].usableWhileCC && !(u.cds[L[i]] > 0)) return C.cast(u, L[i], u) === null;
      if (!(u.cds.unbound > 0)) return C.cast(u, 'unbound', u) === null;
      return false;
    }
    if (mis && Math.random() < (mis > 0.2 ? mis * 1.9 : mis)) return false;   // weaker bots simply miss chances (recruits miss most of them)
    if (tg && !u.isMob && !tg.isMob && S.t < (b.aimT || 0)) tg = null;   // ...and take a moment to react to a new rival
    var melee = u.auto && u.auto.kind === 'melee', tgImm = tg && immune(tg), tgBrk = tg && breakable(tg);
    var tcast = tg && tg.cast && tg.cast.dur - tg.cast.t > 0.2 && Math.random() < Math.max(0.15, 1 - mis * 2.4);
    var flee = !!b.flee, ally = b.ally || null, bs = 0, bid = null, btg = null, bpt = null;
    var waste = mis > 0.2 && Math.random() < 0.04;                      // recruits burn cooldowns for nothing now and then
    for (i = 0; i < L.length; i++) {
      id = L[i]; ab = A[id];
      if (!ab || ab.empty || u.cds[id] > 0 || (!ab.offGcd && (u.gcd > 0 || u.cast)) || (ab.cast > 0 && b.burn)) continue;
      if (ab.school !== 'physical' && u.ccs.silence) continue;
      k = kindOf(id);
      var sc = 0, tgt = null, pt = null;
      if (k.tg === 'ally' || (k.tg === 'self' && !k.aoe)) {
        var who = u, wp = p;
        if (k.tg === 'ally' && ally && ally.alive && hpP(ally) < p - 0.08 && G.dist(u, ally) <= k.range && C.los(u.x, u.y, ally.x, ally.y)) { who = ally; wp = hpP(ally); }
        var whurt = S.t - who.lastHurt < 2.5;
        if (k.immune) { if (p < 0.28 && hurt && !b.out) sc = 100; }
        else if (k.stealth) { if (!u.isMob && !u.stealth && (flee || (p < 0.25 && hurt))) sc = 88; }
        else if (k.dispel) {
          if (badMagic(u)) { who = u; sc = 84; }
          else if (ally && ally.alive && badMagic(ally) && G.dist(u, ally) <= k.range) { who = ally; sc = 84; }
          else if (wp < 0.3) sc = 40;
        }
        else if (k.heal && k.cast > 0) { if (wp < 0.6 && S.t > (b.healT || 0)) sc = 92 - wp * 20; }
        else if (k.heal || k.hot) { if (wp < 0.62 && !(k.buff && hasAura(who, k.buff))) sc = 88 - wp * 20; }
        else if (k.absorb) { if (whurt && wp < 0.9 && !hasAura(who, k.buff)) sc = 78; }
        else if (k.dodge) { if (hurt && p < 0.8 && b.threat && b.threat.auto && b.threat.auto.school === 'physical' && !guarded(u)) sc = 76; }
        else if (k.dr) { if (hurt && p < (b.threat && !b.threat.isMob ? 0.72 : 0.5) && !guarded(u)) sc = 77; else if (k.haste && flee) sc = 80; }
        if (!sc && waste && !k.immune && !k.stealth) sc = 30;
        tgt = who;
      } else if (k.tg === 'self') {                                   // bursts around the caster
        var n = 0, nf = 0, us = S.units, o, j;
        for (j = 0; j < us.length; j++) {
          o = us[j];
          if (!o.alive || o.team === u.team || o.jz > 60 || G.dist(u, o) > k.aoe + 10 || immune(o)) continue;
          if (b.calm && !o.isMob && o !== tg && o !== b.threat) { n = 0; break; }      // do not start a fight by accident
          if (k.cc && (C.isCC(o) || (k.cc === 'root' && o.ccs.root))) continue;
          n++; if (!o.isMob || o.elite) nf++;
        }
        if (!n) continue;
        if (k.cc && k.brk) { if (nf && (flee || p < 0.5 || nf >= 2)) sc = 72; }
        else if (k.cc) { if ((nf || n >= 2) && (!melee || flee || p < 0.5)) sc = 72; else if (nf && k.dmg && melee) sc = 56; }
        else sc = 52 + n * 4;
        tgt = u;
      } else if (k.tg === 'enemy') {
        var e = tg;
        if (k.cc && k.brk && b.other && b.other.alive && !C.isCC(b.other) && !immune(b.other) && G.dist(u, b.other) <= k.range && C.visible(u, b.other)) { e = b.other; sc = 74; }   // lock down the second rival
        else {
          if (!tg || tgImm || d > k.range + 4 || (k.min && d < k.min)) continue;
          if (k.kick) { if (tcast) sc = 95; else if (k.dmg && !casts(tg) && !tgBrk) sc = 50; }
          else if (k.behind) { if (melee && d > 190 && !flee) sc = 66; }
          else if (k.charge) { if (u.ccs.root || flee) sc = 0; else if (melee) sc = 67; else if (tcast) sc = 90; }
          else if (k.cc) {
            if (C.isCC(tg) || (tg.isMob && !tg.elite)) sc = 0;
            else if (k.brk) { if (flee || p < 0.45) sc = 73; }
            else sc = tcast ? 92 : (tgBrk ? 0 : 62);
          }
          else if (tgBrk) sc = 0;                                       // do not break a prison someone bothered to cast
          else if (k.dot && !k.dmg) { var a = hasAura(tg, k.dot); if (!(a && a.src === u && a.t > 2.5)) sc = 54; }
          else if (k.dmg || k.dot) {
            if (flee && k.cast > 0) sc = 0;
            else { sc = 52 + (k.cast > 0 ? 3 : 0); if (k.perDot) { var nd = 0; for (var q = 0; q < tg.auras.length; q++) if (tg.auras[q].def.dot && tg.auras[q].src === u) nd++; sc += nd ? 8 : -3; } }
          }
        }
        tgt = e;
      } else if (k.tg === 'ground') {
        if (!tg || tg.isMob && !tg.elite || C.isCC(tg) || tgImm) continue;
        var tm = tg.auto && tg.auto.kind === 'melee';
        if (flee || (tm && d < 320)) { pt = { x: u.x + (tg.x - u.x) * 0.25, y: u.y + (tg.y - u.y) * 0.25 }; sc = 71; }
        else if (d <= k.range && d > 180 && !melee) { pt = tm ? { x: (u.x + tg.x) / 2, y: (u.y + tg.y) / 2 } : { x: tg.x, y: tg.y }; sc = 58; }
      } else if (k.tg === 'dir') {
        if (b.out && sd0(u, st) > st.r + 60) { pt = { x: st.x, y: st.y }; sc = 82; }
        else if (flee && b.threat && G.dist(u, b.threat) < 380) { pt = awayPt(u, b.threat, 340, S); sc = 83; }
        else if (tg && !melee && d < 170 && tg.auto && tg.auto.kind === 'melee' && hurt && (u.ccs.root || p < 0.7)) { pt = awayPt(u, tg, 340, S); sc = 70; }
        else if (k.blink && melee && tg && !tg.isMob && d > 260 && d < 520 && !flee) { pt = { x: tg.x, y: tg.y }; sc = 55; }
      }
      if (sc > bs) { bs = sc; bid = id; btg = tgt; bpt = pt; }
    }
    if (!bid || !press(u, bid, btg, bpt)) return false;
    if (kindOf(bid).heal && A[bid].cast > 0) b.healT = S.t + A[bid].cast + 2.5;
    return true;
  }
  function sd0(u, st) { return G.dist2(u.x, u.y, st.x, st.y); }

  var MATES = [], FOES = [];
  SP.think = function (u, S, dt) {
    var b = u.sp || (u.sp = { think: 0 }), us = S.units, i, j, o, d;
    if (u.cast) { u.move.x = u.move.y = 0; return; }
    b.think -= dt;
    if (b.think > 0) { if (b.dest) moveTo(u, b.dest.x, b.dest.y, b.stop, S); return; }
    var st = S.storm, sd = sd0(u, st);

    /* ---- creatures: guard a spot, chase what comes close, give up past the leash and walk home mending ---- */
    if (u.isMob) {
      b.think = 0.3;
      var tg = u.target && u.target.alive && !u.target.isMob ? u.target : null, hd = G.dist2(u.x, u.y, u.home.x, u.home.y);
      if (tg && (hd > 700 || G.dist(u, tg) > 820 || !C.visible(u, tg) || sd > st.r - 40)) { tg = null; b.reset = true; }
      if (!tg && !b.reset) {
        var best = null, bd = u.elite ? 380 : 320, nF0 = S.nF || us.length;
        for (i = 0; i < nF0; i++) { o = us[i]; if (!o.alive || o.isMob || o.jz > 60 || !C.visible(u, o)) continue; d = G.dist(u, o); if (d < bd) { bd = d; best = o; } }
        if (!best && u.lastHitBy && u.lastHitBy.alive && !u.lastHitBy.isMob && S.t - u.lastHurt < 3 && C.visible(u, u.lastHitBy) && G.dist(u, u.lastHitBy) < 800) best = u.lastHitBy;
        tg = best;
      }
      u.target = tg;
      if (!tg) {
        b.dest = u.home; b.stop = 20;
        if (b.reset && u.hp < u.maxHp) u.hp = Math.min(u.maxHp, u.hp + u.maxHp * 0.1);
        if (moveTo(u, u.home.x, u.home.y, 20, S)) { b.reset = false; if (u.hp < u.maxHp && S.t - u.lastHurt > 3) u.hp = Math.min(u.maxHp, u.hp + u.maxHp * 0.1); }
        return;
      }
      useKit(u, tg, S);
      if (u.cast) return;
      b.dest = tg; b.stop = u.auto.kind === 'melee' ? 70 : (C.los(u.x, u.y, tg.x, tg.y) ? 430 : 70);
      moveTo(u, tg.x, tg.y, b.stop, S);
      return;
    }

    /* ---- fighters ---- */
    var diff = S.diff, react = diff.react || 0.45, mis = diff.mistake || 0;
    b.think = 0.12 + react * 0.45 + Math.random() * 0.06;
    var p = hpP(u), melee = u.auto && u.auto.kind === 'melee', nF = S.nF || us.length, pl = S.player, hurt = S.t - u.lastHurt < 3;
    if (b.kv !== (u.loadVer || 0)) { b.kv = u.loadVer || 0; b.own = owned(u); b.tools = false; for (i = 0; i < u.loadout.length; i++) if (u.loadout[i] !== 'empty_slot' && kindOf(u.loadout[i]).tool) b.tools = true; }
    var own = b.own, late = S.time > st.wait + st.dur * 0.6 || (S.teamsLeft <= Math.min(3, S.nTeams - 2) && S.time > 150), fin = (S.teamsLeft <= 2 && S.time > (S.nTeams <= 4 ? 245 : 190)) || S.time > st.wait + st.dur * 0.9, early = S.time < SP.CALM || own < 2;

    // who is around: team-mates and visible rival fighters
    var nm = 0, nf = 0, anchor = null, ally = null, ap = 0.999, nA = 0, nE = 0;
    for (i = 0; i < nF; i++) {
      o = us[i];
      if (!o.alive || o === u || o.isMob) continue;
      if (o.team === u.team) {
        MATES[nm++] = o; d = G.dist(u, o);
        if (d < 450) nA++;
        if (d < 640 && hpP(o) < ap) { ap = hpP(o); ally = o; }
        if (lead(o)) { if (!lead(anchor) || d < G.dist(u, anchor)) anchor = o; } else if (!anchor && o.spi < u.spi) anchor = o;
      } else if (o.jz <= 60 && C.visible(u, o)) { FOES[nf++] = o; if (G.dist(u, o) < 450) nE++; }
    }
    b.ally = ally;
    if (anchor && sd0(anchor, st) > st.r - 120) anchor = null;         // never follow a leader into the storm
    var ad = anchor ? G.dist(u, anchor) : 0, human = lead(anchor);
    var hitMe = u.lastHitBy && u.lastHitBy.alive && !u.lastHitBy.isMob && S.t - u.lastHurt < 5 ? u.lastHitBy : null;
    var threat = hurt && u.lastHitBy && u.lastHitBy.alive ? u.lastHitBy : null;

    // pick the rival worth fighting (stick to the current one, help team-mates, do not dog-pile)
    var rival = null, rs = 1e9, rd = 1e9, assist = false, rpen = false, other = null, od = 520, crowdMax = Math.max(1, S.teamSize) + (mis < 0.1 ? 1 : 0);
    for (i = 0; i < nf; i++) {
      o = FOES[i]; d = G.dist(u, o);
      var sc = d + hpP(o) * 250, as = false, crowd = 0;
      for (j = 0; j < nm; j++) {
        var m = MATES[j];
        if (lead(m) ? (m.target === o && S.t - m.lastDealt < 5) || (m.lastHitBy === o && S.t - m.lastHurt < 4) : (m.sp && m.sp.tg === o && m.sp.mode === 2 && S.time > st.wait + st.dur * 0.6) || (m.lastHitBy === o && S.t - m.lastHurt < 4)) as = true;
      }
      if (o === b.tg) sc -= 220;
      if (as) sc -= 320;
      if (o === hitMe) sc -= 200;
      var pen = false;
      if (!fin && o !== hitMe && !as) {
        for (j = 0; j < nF; j++) { var w = us[j]; if (w.alive && w !== u && !w.isMob && w.target === o && w.team !== u.team && w.team !== o.team) crowd++; }
        if (crowd >= crowdMax) pen = true;
      }
      if (sd0(o, st) > st.r - 30 && !fin) pen = true;
      if (pen) sc += 900;
      if (sc < rs) { rs = sc; rival = o; rd = d; assist = as; rpen = pen; }
    }
    for (i = 0; i < nf; i++) { o = FOES[i]; if (o !== rival && (d = G.dist(u, o)) < od) { od = d; other = o; } }
    b.other = other;
    var engage = false;
    b.calm = false;
    if (rival) {
      if (fin) engage = true;
      else if (rival === hitMe || assist) engage = rd < (early ? 380 : late ? 800 : 520) && !(rpen && rd > 300) && !(early && !assist && rival.target !== u);
      else if (rpen) engage = false;                                    // already has company, or is outside the ring
      else if (early) engage = false;
      else if (late) engage = rd < 700;
      else engage = rd < Math.min(S.teamSize > 1 ? 220 : 340, 90 + (S.time - SP.CALM) * 1.6) && p > 0.55 && nA + 1 >= nE && (power(u) >= power(rival) * 1.1 || hpP(rival) < 0.35);
      if (human && ad > 900 && !fin && rival !== hitMe) engage = false;
    }

    b.calm = !engage && !late;
    // 1. the storm: get back inside the ring before anything else (still swinging at whoever is in reach)
    var margin = Math.min(180, st.r * 0.45);
    b.out = sd > st.r - margin; b.burn = sd > st.r;
    if (b.out) {
      b.flee = false; b.mode = 1;
      var inr = Math.max(0, st.r - margin - 160), kx = sd > 1 ? (u.x - st.x) / sd : 0, ky = sd > 1 ? (u.y - st.y) / sd : 0;
      b.fp = { x: st.x + kx * inr, y: st.y + ky * inr }; b.dest = b.fp; b.stop = 30;
      u.target = rival && rd < 700 ? rival : null; b.threat = threat;
      if (u.target) useKit(u, u.target, S); else useKit(u, null, S);
      if (!u.cast || sd > st.r) moveTo(u, b.fp.x, b.fp.y, 30, S);
      return;
    }

    // 2. losing badly: back off if there is a way out (a heal, a blink, stealth, friends...), otherwise stand and fight
    if (b.flee && (S.t > b.fleeT || !b.threat || !b.threat.alive || p > 0.65 || G.dist(u, b.threat) > 760 || fin)) { b.flee = false; b.fleeCd = S.t + 9; }
    if (!b.flee && threat && !fin && S.t > (b.fleeCd || 0)) {
      var fleeAt = 0.36 - mis * 0.45;
      if (threat.isMob) { if (p < 0.35) { b.flee = true; b.fleeT = S.t + 4.5; } }
      else if ((p < fleeAt && hpP(threat) > p + 0.12 && (b.tools || nA > 0 || (anchor && ad > 250))) || (nE > nA + 1 && p < 0.6 && mis < 0.3)) { b.flee = true; b.fleeT = S.t + 6; }
      if (b.flee) b.threat = threat;
    }
    if (!b.flee) b.threat = threat;
    if (b.flee) {
      b.mode = 3; b.tg = null;
      var tp = anchor && ad > 260 && G.dist(anchor, b.threat) > 200 ? anchor : awayPt(u, b.threat, 320, S);
      if (tp !== anchor && G.dist2(tp.x, tp.y, u.x, u.y) < 110) { b.flee = false; b.fleeCd = S.t + 9; }      // cornered
      else {
        u.target = u.stealth ? null : b.threat;
        useKit(u, b.threat, S);
        if (u.cast) return;
        b.fp = tp === anchor ? { x: anchor.x, y: anchor.y } : tp; b.dest = b.fp; b.stop = 40; moveTo(u, b.fp.x, b.fp.y, 40, S);
        return;
      }
    }
    // hidden and hurt: stay hidden and mend
    var hide = u.stealth && p < 0.7 && !fin;

    // 3. loot lying nearby (not when a team-mate who wants it is closer; not in the thick of a fight)
    var busy = engage && rd < 330, lo = null, ld = busy ? 130 : 540, ls;
    for (i = 0; i < S.loot.length; i++) {
      var L = S.loot[i]; d = G.dist2(u.x, u.y, L.x, L.y); ls = d - (b.lo === L.id ? 140 : 0);
      if (ls >= ld || !wants(u, L.ab) || sd0(L, st) > st.r - 20) continue;
      if (human && G.dist(anchor, L) > 700) continue;
      for (j = 0; j < nm; j++) { var md = G.dist2(MATES[j].x, MATES[j].y, L.x, L.y); if (md < d && md < 420 && L.t < 14 && wants(MATES[j], L.ab)) break; }
      if (j < nm) continue;
      ld = ls; lo = L;
    }
    if (lo) {
      b.lo = lo.id; b.mode = 4; b.dest = lo; b.stop = 6; moveTo(u, lo.x, lo.y, 6, S);
      u.target = hide ? null : (engage ? rival : (threat && C.visible(u, threat) ? threat : null));
      useKit(u, u.target, S);
      return;
    }
    b.lo = 0;

    // 4. a rival worth fighting
    var tg2 = null;
    if (engage && !hide) { tg2 = rival; b.mode = 2; }
    // 5. keep the team together
    else if (anchor && ad > (human ? 520 : 600) && !(threat && threat.isMob && G.dist(u, threat) < 200 && p > 0.5)) {
      b.mode = 5; b.tg = null; u.target = threat && C.visible(u, threat) ? threat : null; useKit(u, u.target, S);
      if (u.cast) return;
      b.dest = anchor; b.stop = 200; moveTo(u, anchor.x, anchor.y, 200, S);
      return;
    }
    else {
      // 6. farm: creatures (weak and near first; elites once there is a kit), chests, otherwise roam the safe zone
      if (b.rest ? p > 0.72 : (p < 0.42 && !hurt)) b.rest = !b.rest;
      var foe = null, fs = 1e9, pt = human && anchor.target && anchor.target.alive && anchor.target.isMob && S.t - anchor.lastDealt < 5 ? anchor.target : null;
      if (!hide && !(b.rest && !hurt)) for (i = nF; i < us.length; i++) {
        o = us[i];
        if (!o.alive || !o.isMob) continue;
        var mx = o.x - u.x, my = o.y - u.y;
        if (mx > 1500 || mx < -1500 || my > 1500 || my < -1500) continue;
        d = Math.sqrt(mx * mx + my * my);
        var mine = o.target === u || (o === u.lastHitBy && hurt);
        if (sd0(o, st) > st.r - 80) continue;
        if (!mine && o !== pt && (p < 0.5 || (o.elite && !(own >= 3 && p > 0.7 && (u.level >= 3 || nA > 0))))) continue;
        if (anchor && !mine && G.dist(anchor, o) > (human ? 560 : 700)) continue;
        var ms = d + hpP(o) * 200 - (o === b.tg ? 260 : 0) - (mine ? 320 : 0) - (o === pt ? 600 : 0) + (o.sp && o.sp.reset ? 500 : 0);
        if (ms < fs && !mine && !late) for (j = 0; j < nf; j++) if (G.dist(FOES[j], o) < 420 && G.dist(FOES[j], o) < d) { ms += 1200; break; }   // someone else's hunt: keep out of it for now
        if (ms < fs) { fs = ms; foe = o; }
      }
      var ch = null, cd = foe ? Math.max(200, Math.min(700, fs)) : 2400;
      if (!(foe && (foe.target === u || G.dist(u, foe) < 260))) for (i = 0; i < S.chests.length; i++) {
        var c = S.chests[i]; if (c.open) continue;
        d = G.dist2(u.x, u.y, c.x, c.y) - (b.ch === c.id ? 200 : 0);
        if (d >= cd || sd0(c, st) > st.r - 90 || (anchor && G.dist(anchor, c) > (human ? 520 : 700))) continue;
        if (!late) { for (j = 0; j < nf; j++) if (G.dist(FOES[j], c) < 380 && G.dist(FOES[j], c) < d) break; if (j < nf) continue; }
        cd = d; ch = c;
      }
      if (ch) {
        b.ch = ch.id; b.mode = 4; b.tg = null; b.dest = ch; b.stop = 8; moveTo(u, ch.x, ch.y, 8, S);
        u.target = threat && !hide && C.visible(u, threat) ? threat : null; useKit(u, u.target, S);
        return;
      }
      b.ch = 0;
      if (foe) { tg2 = foe; b.mode = 6; }
    }
    if (!tg2) {                         // nothing to do: stay by the leader, or drift through the safe zone (toward the middle late on)
      b.tg = null; u.target = threat && !hide && C.visible(u, threat) ? threat : null; b.mode = 0;
      useKit(u, u.target, S);
      if (u.cast) return;
      if (anchor) { b.dest = anchor; b.stop = human ? 170 : 240; moveTo(u, anchor.x, anchor.y, b.stop, S); return; }
      if (b.rest && !late) { b.dest = null; u.move.x = u.move.y = 0; return; }
      if (!b.wander || G.dist2(u.x, u.y, b.wander.x, b.wander.y) < 90 || sd0(b.wander, st) > st.r - 220) {
        var wa = Math.random() * G.TAU, wr = Math.random() * Math.max(60, st.r - 320) * (late ? 0.5 : 0.85);
        b.wander = G.clampArena({ x: st.x + Math.cos(wa) * wr, y: st.y + Math.sin(wa) * wr }, 90);
      }
      b.dest = b.wander; b.stop = 40; moveTo(u, b.wander.x, b.wander.y, 40, S);
      return;
    }
    if (tg2 !== b.tg) { b.tg = tg2; if (!tg2.isMob) b.aimT = S.t + react * 0.9; }
    u.target = tg2; d = G.dist(u, tg2);
    var used = useKit(u, tg2, S);
    if (u.cast) return;
    if (u.stealth && !used && d <= u.auto.range) for (i = 0; i < u.auras.length; i++) if (u.auras[i].def.stealth) u.auras[i].t = 0;   // step out of the shadows to swing
    if (melee) { b.dest = tg2; b.stop = 66; }
    else if (!C.los(u.x, u.y, tg2.x, tg2.y)) { b.dest = tg2; b.stop = 80; }
    else if (d < 200 && mis < 0.3 && !u.ccs.root && tg2.auto && tg2.auto.kind === 'melee' && (tg2.isMob || tg2.ccs.root || tg2.ccs.slow < 1 || C.isCC(tg2))) { b.fp = awayPt(u, tg2, 240, S); b.dest = b.fp; b.stop = 20; }   // kite what cannot catch up
    else { b.dest = tg2; b.stop = Math.min(u.auto.range - 70, 430); }
    moveTo(u, b.dest.x, b.dest.y, b.stop, S);
  };

  /* ------------------------------------------------------------------ menu page (browser only) */
  SP.buildPage = function (root, api) {
    if (typeof document === 'undefined' || !root) return;
    function el(tag, css, parent, text) { var e = document.createElement(tag); if (css) e.style.cssText = css; if (text != null) e.textContent = text; if (parent) parent.appendChild(e); return e; }
    var size = 1;
    try { size = G.clamp(+window.localStorage.getItem('rb_spoils_size') || 1, 1, 4); } catch (e) { /* ignore */ }
    root.textContent = '';
    var wrap = el('div', 'max-width:1180px;margin:0 auto;padding:1.4em 1.2em 3em;display:grid;grid-template-columns:repeat(auto-fit,minmax(330px,1fr));gap:1.2em;align-items:start', root);
    function card(title, tag) {
      var c = el('div', 'background:rgba(14,12,18,.82);border:1px solid rgba(201,162,74,.45);border-radius:.35em;padding:1.2em 1.3em;box-shadow:0 .4em 1.6em rgba(0,0,0,.5)', wrap);
      el('div', 'font-size:.78em;letter-spacing:.22em;color:#c9a24a;text-transform:uppercase;margin-bottom:.3em', c, tag);
      el('div', 'font-family:Georgia,serif;font-size:1.7em;color:#fff1c2;letter-spacing:.05em;margin-bottom:.4em', c, title);
      return c;
    }
    /* arenas */
    var a = card('Arena', 'Game mode');
    el('p', 'color:#d8cfb8;line-height:1.5;margin:0 0 1em', a, 'The classic. Pick a class with a full kit and fight 1v1, 2v2 or 3v3 in Kingsfall Colosseum or Emberfall Sanctum. Rated against bots, or play friends online.');
    var ab = el('button', '', a, 'Go to arenas'); ab.className = 'ac-btn ac-prim'; ab.type = 'button';
    ab.addEventListener('click', function () { api.showPage('play'); });

    /* spoils of war */
    var s = card(SP.NAME, 'Game mode \u00B7 new');
    el('p', 'color:#d8cfb8;line-height:1.5;margin:0 0 .8em', s, 'Twelve fighters drop from the sky into The Shattered Reach. You land with nothing but a basic attack. Hunt the creatures that roam the map: they drop abilities from every class, in four rarities. Build your own kit, outlast the closing Ashstorm, and be the last team standing.');
    var ul = el('ul', 'color:#bfb69f;line-height:1.55;margin:0 0 1em;padding-left:1.2em;font-size:.95em', s);
    ['Steer with WASD while you fall, then walk over a glowing orb to take the ability.',
      'Seven slots (1 2 3 4 Q E F). When full, a better rarity replaces your weakest.',
      'Abilities cost nothing here; only cooldowns limit you.',
      'Open chests for more abilities. A second and third copy of an ability rank it up (+15% each).',
      'Creatures, chests and rivals give experience: each level (up to 10) adds 6% health and 5% damage.',
      'Defeating a creature heals you. A fallen rival drops their best ability.',
      'Out of combat for 6 seconds, you mend 3% health a second.',
      'Outside the storm ring you burn. It starts closing after ' + SP.STORM.wait + ' seconds and leaves nowhere to hide after about ' + Math.round((SP.STORM.wait + SP.STORM.dur + SP.STORM.r1 / SP.STORM.collapse) / 60) + ' minutes.'].forEach(function (t) { el('li', '', ul, t); });
    el('div', 'font-size:.78em;letter-spacing:.18em;color:#c9a24a;text-transform:uppercase;margin:.2em 0 .5em', s, 'Team size');
    var row = el('div', 'display:grid;grid-template-columns:repeat(4,1fr);gap:.5em;margin-bottom:.5em', s), btns = [], note = el('div', 'color:#9d957f;font-size:.9em;min-height:1.3em;margin-bottom:1em', s);
    function paint() {
      btns.forEach(function (b, i) { var on = i + 1 === size; b.style.borderColor = on ? '#ffd98a' : 'rgba(201,162,74,.35)'; b.style.background = on ? 'rgba(201,162,74,.22)' : 'rgba(0,0,0,.3)'; b.style.color = on ? '#fff1c2' : '#cfc6ad'; });
      note.textContent = SP.TEAM_SIZES[size - 1].sub + '. Here your team-mates and every rival are bots; to play with friends, make a room on the Online page and pick ' + SP.NAME + ' there.';
    }
    SP.TEAM_SIZES.forEach(function (t, i) {
      var b = el('button', 'padding:.7em .3em;border:1px solid;border-radius:.25em;font:inherit;font-weight:700;letter-spacing:.08em;cursor:pointer', row, t.name); b.type = 'button';
      b.addEventListener('click', function () { size = i + 1; try { window.localStorage.setItem('rb_spoils_size', '' + size); } catch (e) { /* ignore */ } paint(); if (G.Audio) { try { G.Audio.play('click'); } catch (e2) { /* ignore */ } } });
      btns.push(b);
    });
    paint();
    var go = el('button', 'width:100%;padding:1em;font-size:1.1em', s, 'DROP IN'); go.className = 'ac-btn ac-prim'; go.type = 'button';
    if (G.Net && G.Net.openLobby) {
      var fr = el('button', 'width:100%;padding:.8em;margin-top:.5em', s, 'PLAY WITH FRIENDS ONLINE'); fr.className = 'ac-btn'; fr.type = 'button';
      fr.addEventListener('click', function () { fr.blur(); try { G.Net.openLobby({ mode: 'spoils', teamSize: size }); } catch (e) { api.showPage('online'); } });
      SP._friendsBtn = fr;
    }
    go.addEventListener('click', function () { go.blur(); G.startMatch({ mode: 'spoils', teamSize: size, cls: api.getCls(), difficulty: api.getDifficulty() }); });
    el('div', 'color:#9d957f;font-size:.88em;margin-top:.6em;text-align:center', s, 'Your look comes from the class picked on the Classes page; bot skill from the difficulty on the Play page.');

    /* tier list */
    var t = card('Ability tiers and drop rates', 'What the creatures carry');
    t.style.gridColumn = '1 / -1';
    var tb = el('div', 'display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:.9em', t);
    SP.TIERS.slice().reverse().forEach(function (ti) {
      var ix = TIER_IDX[ti.id], c = el('div', 'border:1px solid ' + ti.color + '66;border-top:3px solid ' + ti.color + ';border-radius:.25em;padding:.7em .8em;background:rgba(0,0,0,.28)', tb);
      el('div', 'font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:' + ti.color, c, ti.name);
      el('div', 'color:#9d957f;font-size:.86em;margin:.15em 0 .55em', c, 'Creatures ' + SP.DROP.creature.odds[ix] + '%  \u00B7  Elites ' + SP.DROP.elite.odds[ix] + '%');
      SP.LIST[ti.id].forEach(function (id) {
        var r = el('div', 'display:flex;align-items:center;gap:.5em;padding:.14em 0;color:#e2d9c3;font-size:.95em', c), ic = el('i', 'width:1.5em;height:1.5em;flex:none;border-radius:.15em;background:#111 center/cover no-repeat;box-shadow:0 0 0 1px #000', r);
        try { if (G.Icons && G.Icons.url) ic.style.backgroundImage = 'url(' + G.Icons.url(id, 48) + ')'; } catch (e) { /* ignore */ }
        el('span', '', r, A[id].name);
        el('small', 'margin-left:auto;color:#8d8672', r, (G.CLASSES[A[id].cls] || {}).name || '');
        r.title = A[id].desc;
      });
    });
    el('div', 'color:#9d957f;font-size:.9em;margin-top:.9em;line-height:1.5', t, 'An ordinary creature has a ' + Math.round(SP.DROP.creature.chance * 100) + '% chance to drop one ability. Elites (the Gravemaw Warlord and the Hollow Seer, near the middle of the map) always drop two. Unbound (R) is always on your bar.');
  };
})();
