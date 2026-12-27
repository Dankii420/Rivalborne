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
    legendary: ['hoarfrost_shell', 'executioners_arc', 'ember_lance', 'piercing_shot', 'mending_light', 'terrify'],
    epic: ['stasis_prism', 'nerve_strike', 'phase_step', 'shadowstep', 'veil', 'aegis_of_dawn', 'blinding_radiance', 'iron_resolve', 'grave_pact', 'amber_trap', 'bull_rush', 'strangleroot', 'slumberspore'],
    rare: ['frost_shackle', 'spell_rift', 'phantom_guard', 'flicker', 'wild_aspect', 'umbral_ward', 'renewing_bloom', 'unshaken', 'unbroken', 'purify', 'vault', 'hunters_remedy', 'unravel', 'lifeleech', 'verdant_mend', 'wildstride', 'barkhide'],
    common: ['rending_blow', 'viper_strike', 'quick_volley', 'glacial_spike', 'crippling_sweep', 'hobbling_shot', 'cinder_brand', 'withering_curse', 'radiant_lash', 'skullcrack', 'throat_jab', 'thornlash', 'briar_swarm']   // the damage dealers: what you find first
  };
  // which ability a drop of a given tier is: damage abilities are DMG_WEIGHT times as likely as the rest, and until STARTER_TIME seconds
  // every drop from an ordinary creature or a wooden chest has a STARTER_DMG chance to be forced to a damage ability
  SP.DMG_WEIGHT = 3; SP.STARTER_TIME = 120; SP.STARTER_DMG = 0.85;
  var HALF = G.MAPS.wilds.arena.rx;               // half the side of the map: every position below is derived from it
  var EDGE = HALF - 350;                          // creatures, camps, waypoints and chests stay at least this far inside the rampart
  // chance (in %) that a drop is of each tier: [common, rare, epic, legendary]
  SP.DROP = {
    creature: { chance: 0.32, count: 1, odds: [62, 30, 7, 1] },       // ordinary creatures: 32% to drop one ability, mostly common or rare
    elite: { chance: 1, count: 2, odds: [5, 35, 40, 20] },           // elites always drop two
    fighter: { chance: 1, count: 1, odds: [0, 0, 0, 0] }              // a fallen rival drops the best ability they carried
  };
  var TIER_OF = {}, TIER_IDX = { common: 0, rare: 1, epic: 2, legendary: 3 };
  SP.TIERS.forEach(function (t) { SP.LIST[t.id].forEach(function (id) { TIER_OF[id] = t.id; }); });
  SP.tierOf = function (id) { return TIER_OF[id] || null; };
  SP.tierInfo = function (id) { var t = TIER_OF[id]; return t ? SP.TIERS[TIER_IDX[t]] : null; };
  SP.SLOTS = 7; SP.CAMPS = 120; SP.CHESTS = 96; SP.ELITES = 16;     // CHESTS = the most chests a match can ever hold (the renderer pools this many)
  SP.TEAM_SIZES = [{ size: 1, name: 'Solo', sub: '12 fighters, every one for themselves' }, { size: 2, name: 'Duos', sub: '6 teams of two' }, { size: 3, name: 'Trios', sub: '4 teams of three' }, { size: 4, name: 'Squads', sub: '3 teams of four' }];
  SP.NAME = 'Spoils of War';
  SP.MAX_RANK = 3; SP.RANK_BONUS = 0.15;          // a second and third copy of an ability rank it up: +15% damage/healing each
  SP.MAX_LEVEL = 10; SP.LEVEL_HP = 0.06; SP.LEVEL_DMG = 0.05;   // each fighter level: +6% health, +5% damage
  SP.XP = { creature: 45, elite: 160, chest: 50, fighter: 150 };
  SP.XP_SHARE = [1, 0.7, 0.55, 0.45];              // each of 1/2/3/4 team-mates in range gets this share of a reward
  SP.xpFor = function (level) { return 70 + 45 * level; };       // xp needed to go from `level` to the next
  // chests, from plain to precious. odds = [common, rare, epic, legendary] in %, count = abilities inside
  SP.CHEST_KINDS = ['wooden', 'iron', 'gilded', 'radiant'];
  SP.CHEST = {
    wooden: { name: 'Wooden', count: 1, odds: [75, 25, 0, 0], xp: 1 },
    iron: { name: 'Iron', count: 1, odds: [20, 55, 20, 5], xp: 1.5 },
    gilded: { name: 'Gilded', count: 2, odds: [0, 40, 45, 15], xp: 2 },
    radiant: { name: 'Radiant', count: 2, odds: [0, 10, 50, 40], xp: 3 }
  };
  // a match starts with only CHEST_START wooden chests, far apart. Better ones arrive in waves inside the storm ring:
  // `count` chests of `kind` every `every` seconds, first at `from` seconds, `waves` times (24 + 35 + 20 + 12 = 91 chests at most)
  SP.CHEST_START = 24; SP.CHEST_ARRIVE = 1.5;     // seconds a wave chest takes to arrive: it cannot be opened before that
  SP.CHEST_WAVES = [
    { kind: 'iron', from: 110, every: 60, count: 5, waves: 7, reach: 1 },
    { kind: 'gilded', from: 270, every: 65, count: 4, waves: 5, reach: 0.8 },
    { kind: 'radiant', from: 440, every: 65, count: 3, waves: 4, reach: 0.55 }      // reach: how far out from the middle of the ring they may land
  ];
  // creatures grow with the match so they stay worth fighting: +10% health, damage and experience per minute, up to +60%
  SP.MOB_DMG = 0.5;                                // creature damage (attacks and abilities) is multiplied by this, then by mobScale
  SP.mobScale = function (time) { return 1 + Math.min(0.6, Math.max(0, time) / 600); };
  SP.AGGRO = { creature: 230, elite: 300, assist: 220, notice: 0.5 };   // creatures only attack what comes this close in plain sight (or hurts them or a camp-mate)
  // the Ashstorm: full map (corners included) for `wait` seconds of fighting, closes to radius r1 over `dur` (eased: fast across the
  // outskirts, slow near the end), then collapses to nothing at `collapse` units a second (which ends any match by ~14 minutes)
  SP.STORM = { r0: Math.ceil(HALF * Math.SQRT2 / 100) * 100, r1: 320, wait: 150, dur: 630, collapse: 6, ease: 0.6 };
  SP.SLEEP = 1700;                                // creatures farther than this from every fighter stand idle (no thinking, no movement)
  SP.CALM = 110;                                  // bots leave rivals alone this long unless provoked or bumped into
  SP.LOOKS = { raider: 'mob_raider', stalker: 'mob_stalker', poacher: 'mob_poacher', warlord: 'elite_warlord', seer: 'elite_seer' };   // creature kind -> 3D model id (cls stays the rules class)
  var MOB_TEAM = 20, ELITE_RINGS = [0.08, 0.3, 0.5, 0.7];   // elites stand four to a ring, at these fractions of HALF from the middle

  function sd0(u, st) { return G.dist2(u.x, u.y, st.x, st.y); }
  function rollTier(odds) {
    var r = Math.random() * 100, i;
    for (i = 0; i < 4; i++) { if (r < odds[i]) return SP.TIERS[i].id; r -= odds[i]; }
    return 'common';
  }

  /* ------------------------------------------------------------------ creatures */
  // creatures fight with their own abilities (cls 'mob' in the data file): these never drop and no fighter can hold them
  var MOBS = {
    raider: { name: 'Ashfang Raider', cls: 'vanguard', hp: 6000, speed: 185, scale: 0.86, kit: ['brute_smash', 'raider_howl'], auto: { kind: 'melee', range: 100, swing: 1.9, dmg: [130, 162], school: 'physical', gain: 0 } },
    stalker: { name: 'Mire Stalker', cls: 'shade', hp: 5000, speed: 210, scale: 0.84, kit: ['mire_pounce', 'venom_spit'], auto: { kind: 'melee', range: 100, swing: 1.3, dmg: [92, 118], school: 'physical', gain: 0 } },
    poacher: { name: 'Thornback Poacher', cls: 'ranger', hp: 4600, speed: 180, scale: 0.86, kit: ['barbed_arrow', 'snare_net'], auto: { kind: 'ranged', range: 520, swing: 2.1, dmg: [135, 168], school: 'physical', gain: 0, proj: 'arrow', projSpeed: 1400 } },
    warlord: { name: 'Gravemaw Warlord', cls: 'vanguard', hp: 12000, speed: 200, scale: 1.34, elite: true, kit: ['earthshaker', 'gore_charge', 'warlord_fury'], auto: { kind: 'melee', range: 112, swing: 1.8, dmg: [320, 390], school: 'physical', gain: 0 } },
    seer: { name: 'Hollow Seer', cls: 'blightcaller', hp: 10000, speed: 175, scale: 1.3, elite: true, kit: ['wither_bolt', 'soul_rot', 'hollow_gaze', 'bone_ward'], auto: { kind: 'ranged', range: 560, swing: 2.0, dmg: [230, 280], school: 'shadow', gain: 0, proj: 'shadowbolt', projSpeed: 1100 } }
  };
  // everyone needs a basic attack here, so casters get a wand-style ranged one
  var WAND = {
    arcanist: { kind: 'ranged', range: 560, swing: 1.8, dmg: [250, 300], school: 'frost', gain: 0, proj: 'icespike', projSpeed: 1300 },
    lightwarden: { kind: 'ranged', range: 560, swing: 1.8, dmg: [250, 300], school: 'holy', gain: 0, proj: 'holybolt', projSpeed: 1300 },
    blightcaller: { kind: 'ranged', range: 560, swing: 1.8, dmg: [250, 300], school: 'shadow', gain: 0, proj: 'shadowbolt', projSpeed: 1100 },
    grovekeeper: { kind: 'ranged', range: 560, swing: 1.8, dmg: [250, 300], school: 'nature', gain: 0, proj: 'volley', projSpeed: 1300 }
  };

  // every unit gets the same fields in the same order, so the engine's hot loops see one object layout (several times faster with ~130 units)
  var FIELDS = ['autoKeepT', 'stealthHit', 'gvx', 'gvy', 'isMob', 'elite', 'kind', 'home', 'pid', 'speed', 'loadout', 'free', 'auto', 'glide', 'sp', 'spi', 'level', 'xp', 'lvlMul', 'ranks', 'baseHp', 'fullT',
    'loadVer', 'noDrop', 'ooc', 'autoKeepT', 'stealthGrace', 'faceYaw', 'testImmortal', 'asleep', 'camp', 'look', 'ms'];
  function shape(u) { for (var i = 0; i < FIELDS.length; i++) if (!(FIELDS[i] in u)) u[FIELDS[i]] = undefined; return u; }

  // a spot clear of rocks and trees, never closer than `edge` to the rampart (default 200; creatures pass 350)
  function freeSpot(x, y, pad, edge) {
    var obs = G.OBSTACLES, i, guard = 0, moved = true, lim = HALF - (edge || 200);
    x = x < -lim ? -lim : x > lim ? lim : x; y = y < -lim ? -lim : y > lim ? lim : y;
    while (moved && guard++ < 10) {
      moved = false;
      for (i = 0; i < obs.length; i++) {
        var dx = x - obs[i].x, dy = y - obs[i].y, rr = obs[i].r + pad, d2 = dx * dx + dy * dy;
        if (d2 < rr * rr) { var d = Math.sqrt(d2) || 1; x = obs[i].x + dx / d * rr; y = obs[i].y + dy / d * rr; moved = true; }
      }
      if (x < -lim || x > lim || y < -lim || y > lim) {      // pushed toward the wall: come back in, and a step toward the middle so the next pass goes the other way round
        x = x < -lim ? -lim : x > lim ? lim : x; y = y < -lim ? -lim : y > lim ? lim : y;
        var dl = Math.sqrt(x * x + y * y) || 1; x -= x / dl * (pad + 30); y -= y / dl * (pad + 30); moved = true;
      }
    }
    return { x: x, y: y };
  }
  // true for abilities that deal damage, directly or over time
  SP.isDamage = function (id) { var k = A[id] ? kindOf(id) : null; return !!(k && (k.dmg || k.dot)); };
  var POOL = null;
  SP.rollAbility = function (tier, S, starter) {
    var t, i;
    if (!POOL) { POOL = {}; for (t in SP.LIST) { POOL[t] = { all: SP.LIST[t], dmg: SP.LIST[t].filter(SP.isDamage) }; } }
    var P = POOL[tier] || POOL.common;
    if (starter && S && S.time < SP.STARTER_TIME && Math.random() < SP.STARTER_DMG) return G.pick(P.dmg.length ? P.dmg : POOL.common.dmg);
    var w = 0, r;
    for (i = 0; i < P.all.length; i++) w += P.dmg.indexOf(P.all[i]) >= 0 ? SP.DMG_WEIGHT : 1;
    r = Math.random() * w;
    for (i = 0; i < P.all.length; i++) { r -= P.dmg.indexOf(P.all[i]) >= 0 ? SP.DMG_WEIGHT : 1; if (r < 0) return P.all[i]; }
    return P.all[P.all.length - 1];
  };

  /* ------------------------------------------------------------------ match setup */
  SP.newMatch = function (cfg, mkUnit) {
    var size = G.clamp(cfg.teamSize || 1, 1, 4), nTeams = Math.max(2, Math.floor(12 / size)), i, j, used = {};
    G.setMap('wilds');
    var S = {
      map: 'wilds', mode: 'spoils', phase: 'prep', sim: 'prep', demo: false, phaseT: G.GLIDE.prep, time: 0, t: 0,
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
      var ang = a0 + i * G.TAU / nTeams, bx = Math.cos(ang) * HALF * 0.8, by = Math.sin(ang) * HALF * 0.8;
      for (j = 0; j < size; j++) {
        var seat = seats ? seats[i][j] : null, me = !seats && !cfg.noPlayer && i === 0 && j === 0;
        var cls = me ? (G.CLASSES[cfg.cls] ? cfg.cls : 'vanguard') : seat && G.CLASSES[seat.cls] ? seat.cls : G.pick(G.CLASS_ORDER);
        var u = shape(mkUnit(cls, i, 0, 1, me, me ? 'You' : seat ? seat.name : nm(cls)));
        if (seat) { u.human = true; u.pid = seat.pid || null; }
        var sp = freeSpot(bx - Math.sin(ang) * (j - (size - 1) / 2) * 90, by + Math.cos(ang) * (j - (size - 1) / 2) * 90, 60);
        u.x = sp.x; u.y = sp.y; u.aim = ang + Math.PI; u.dir = Math.cos(u.aim) >= 0 ? 1 : -1;
        u.hp = u.maxHp = 15000; u.speed = 232;
        u.loadout = []; for (var k = 0; k < SP.SLOTS; k++) u.loadout.push('empty_slot');
        u.free = true; u.auto = G.CLASSES[cls].auto || WAND[cls];
        u.jz = G.GLIDE.height + j * 40; u.glide = G.GLIDE.rate;
        u.sp = { think: Math.random() * 0.4 }; u.spi = S.units.length;
        u.level = 1; u.xp = 0; u.lvlMul = 1; u.ranks = {}; u.baseHp = u.maxHp;
        if (me) S.player = u;
        S.units.push(u);
      }
    }
    S.nF = S.units.length;             // fighters come first in S.units; creatures follow
    // creature camps: twos and threes scattered over the map, elites nearer the middle. Every fourth camp roams between a few waypoints.
    var camps = [], tries = 0;
    while (camps.length < SP.CAMPS && tries++ < 8000) {
      var cx = (Math.random() * 2 - 1) * (EDGE - 150), cy = (Math.random() * 2 - 1) * (EDGE - 150), ok = Math.sqrt(cx * cx + cy * cy) > 520;
      for (i = 0; ok && i < camps.length; i++) if (G.dist2(cx, cy, camps[i].x, camps[i].y) < 430) ok = false;
      for (i = 0; ok && i < S.units.length; i++) if (G.dist2(cx, cy, S.units[i].x, S.units[i].y) < 600) ok = false;
      if (ok) camps.push({ x: cx, y: cy, mobs: [], pts: null, wi: 0, moveT: 20 + Math.random() * 30 });
    }
    S.camps = camps;
    function mob(kind, x, y, camp) {
      var d = MOBS[kind], sp = freeSpot(x, y, 50, 350), u = shape(mkUnit(d.cls, MOB_TEAM, 0, 1, false, d.name));
      u.x = sp.x; u.y = sp.y; u.isMob = true; u.elite = !!d.elite; u.kind = kind; u.look = SP.LOOKS[kind]; u.scale = d.scale;
      u.hp = u.maxHp = u.baseHp = d.hp; u.speed = d.speed; u.auto = d.auto; u.free = true; u.loadout = (d.kit || []).slice(); u.lvlMul = SP.MOB_DMG; u.ms = 1;
      u.home = { x: sp.x, y: sp.y }; u.aim = Math.random() * G.TAU; u.dir = Math.cos(u.aim) >= 0 ? 1 : -1; u.sp = { think: Math.random() * 0.5, pause: Math.random() * 5 }; u.spi = S.units.length;
      u.camp = camp; camp.mobs.push(u);
      S.units.push(u);
    }
    var kinds = ['raider', 'stalker', 'poacher'];
    camps.forEach(function (c, n) {
      mob(G.pick(kinds), c.x - 45, c.y, c); mob(G.pick(kinds), c.x + 45, c.y + 30, c); if (n % 2) mob(G.pick(kinds), c.x, c.y - 60, c);
      if (n % 4 === 3) {
        c.pts = [{ x: c.x, y: c.y }];
        for (var w = 0; w < 2; w++) { var wa0 = Math.random() * G.TAU, wr0 = 320 + Math.random() * 200; c.pts.push(freeSpot(c.x + Math.cos(wa0) * wr0, c.y + Math.sin(wa0) * wr0, 80, 500)); }
      }
    });
    for (i = 0; i < SP.ELITES; i++) {
      var ring = Math.floor(i / 4), ea = a0 + 0.6 + i * G.TAU / 4 + ring * 0.78, er = HALF * ELITE_RINGS[ring % ELITE_RINGS.length], ec = { x: Math.cos(ea) * er, y: Math.sin(ea) * er, mobs: [], pts: null, wi: 0, moveT: 0, elite: true };
      mob(i % 2 ? 'seer' : 'warlord', ec.x, ec.y, ec);
    }
    // treasure: only a few wooden chests to begin with, far apart and away from where anyone starts. Better chests arrive later (CHEST_WAVES).
    tries = 0;
    while (S.chests.length < SP.CHEST_START && tries++ < 3000) {
      var cp = freeSpot((Math.random() * 2 - 1) * EDGE, (Math.random() * 2 - 1) * EDGE, 70, 350), far = Math.sqrt(cp.x * cp.x + cp.y * cp.y) > 700;
      for (i = 0; far && i < S.chests.length; i++) if (G.dist2(cp.x, cp.y, S.chests[i].x, S.chests[i].y) < 1000) far = false;
      for (i = 0; far && i < S.nF; i++) if (G.dist2(cp.x, cp.y, S.units[i].x, S.units[i].y) < 700) far = false;
      if (far) S.chests.push({ id: S.chests.length + 1, x: cp.x, y: cp.y, kind: 'wooden', open: false, openT: 0, rot: Math.random() * G.TAU, bornT: 0 });
    }
    S.chestWave = SP.CHEST_WAVES.map(function () { return 0; });
    // where each bot team comes down: beside the nearest creature camp no other team is heading for (outside its aggro range)
    var taken = [];
    for (i = 0; i < nTeams; i++) {
      var tb = null, ts = 1e9, f0 = null;
      for (j = 0; j < S.nF; j++) if (S.units[j].team === i) { f0 = S.units[j]; break; }
      if (!f0) continue;
      camps.forEach(function (c) {
        var dd = G.dist2(c.x, c.y, f0.x, f0.y), q;
        if (dd > HALF * 0.45 || dd < 380) return;
        for (q = 0; q < taken.length; q++) if (G.dist2(c.x, c.y, taken[q].x, taken[q].y) < 900) return;
        dd += Math.sqrt(c.x * c.x + c.y * c.y) * 0.15 + (c.pts ? 300 : 0);
        if (dd < ts) { ts = dd; tb = c; }
      });
      if (!tb) continue;
      taken.push(tb);
      var k2 = 0, ta = Math.atan2(f0.y - tb.y, f0.x - tb.x);
      for (j = 0; j < S.nF; j++) if (S.units[j].team === i) { var la = ta + (k2 - (size - 1) / 2) * 0.22; S.units[j].sp.land = freeSpot(tb.x + Math.cos(la) * 400, tb.y + Math.sin(la) * 400, 40, 250); k2++; }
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
    var a = Math.random() * G.TAU, r = 26 + Math.random() * 40, p = freeSpot(x + Math.cos(a) * r, y + Math.sin(a) * r, 26, 60);
    S.loot.push({ id: S.lootId++, ab: id, tier: TIER_OF[id], x: p.x, y: p.y, t: 0, dur: 75 });
  }
  // a line and a sound for every human in the match (one local player offline, each player's own client online)
  function tellAll(S, text, sound) {
    var nF = S.nF || S.units.length, i, told = false;
    for (i = 0; i < nF; i++) { var pl = S.units[i]; if (!lead(pl)) continue; told = true; feed(S, text, 'good', pl); if (sound && pl.alive) psfx(sound, pl, 0.6); }
    if (!told && !SP.feedFor && S.player) feed(S, text, 'good', S.player);
  }
  function spawnChest(S, wv) {
    var st = S.storm, lim = Math.min(st.r - 220, EDGE) * (wv.reach || 1), nF = S.nF || S.units.length, t, i;
    if (lim < 120 || S.chests.length >= SP.CHESTS) return null;
    for (t = 0; t < 24; t++) {
      var a = Math.random() * G.TAU, r = lim * Math.sqrt(Math.random()), p = freeSpot(st.x + Math.cos(a) * r, st.y + Math.sin(a) * r, 70, 350), ok = sd0(p, st) < st.r - 150;
      for (i = 0; ok && i < nF; i++) if (S.units[i].alive && G.dist2(p.x, p.y, S.units[i].x, S.units[i].y) < 300) ok = false;
      for (i = 0; ok && i < S.chests.length; i++) if (!S.chests[i].open && G.dist2(p.x, p.y, S.chests[i].x, S.chests[i].y) < Math.min(420, lim * 0.3)) ok = false;
      if (!ok) continue;
      var c = { id: S.chests.length + 1, x: p.x, y: p.y, kind: wv.kind, open: false, openT: 0, rot: Math.random() * G.TAU, bornT: S.t };
      S.chests.push(c); return c;
    }
    return null;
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
    SP.addXp(S, src, u.isMob ? (u.elite ? SP.XP.elite : SP.XP.creature) * (u.ms || 1) : SP.XP.fighter);
    if (u.isMob) {
      var d = SP.DROP[u.elite ? 'elite' : 'creature'];
      if (Math.random() < d.chance) for (i = 0; i < d.count; i++) dropLoot(S, u.x, u.y, SP.rollAbility(rollTier(d.odds), S, !u.elite));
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
    if (!L || mine == null || u.isMob || (A[id] && A[id].mob)) return -1;   // creature abilities are never given
    i = L.indexOf(id);
    if (i >= 0) {                      // a copy of something you already hold ranks it up
      if (!u.ranks || (u.ranks[id] || 1) >= SP.MAX_RANK) return -1;
      u.ranks[id] = (u.ranks[id] || 1) + 1; u.loadVer = (u.loadVer || 0) + 1;
      return { slot: i, replaced: null, rank: u.ranks[id] };
    }
    i = L.indexOf('empty_slot');
    if (i < 0) {                       // full: people keep what they hold (drop one to make room); bots, who cannot drop, trade up their lowest tier
      if (lead(u)) return -2;
      var worst = -1, wt = 9;
      for (var k = 0; k < L.length; k++) { var t = TIER_IDX[TIER_OF[L[k]]]; if (t < wt) { wt = t; worst = k; } }
      if (worst < 0 || wt >= mine) return -1;
      i = worst;
    }
    var old = L[i]; L[i] = id; u.loadVer = (u.loadVer || 0) + 1;
    u.cds[id] = 0; if (u.ranks) { u.ranks[id] = 1; if (old !== 'empty_slot') delete u.ranks[old]; }
    return { slot: i, replaced: old !== 'empty_slot' ? old : null, rank: 1 };
  };
  // move an ability to another key: swaps two hotbar slots (0..6; either may be empty)
  // throw away an ability you do not want: it leaves the bar and lies on the ground where you stand, for anyone to take
  // (you yourself will not pick it straight back up for a few seconds, so you can walk off it)
  SP.drop = function (u, i) {
    var L = u && u.loadout, S = G.state;
    if (!L || !S || !S.mode || u.isMob || !u.alive || i !== (i | 0) || i < 0 || i >= SP.SLOTS || i >= L.length || L[i] === 'empty_slot' || S.sim !== 'fight') return false;
    var id = L[i];
    if (u.cast && u.cast.ab === id) return false;                 // not in the middle of casting it
    L[i] = 'empty_slot'; if (u.ranks) delete u.ranks[id]; u.loadVer = (u.loadVer || 0) + 1;
    if (TIER_OF[id]) {
      var p = freeSpot(u.x + Math.cos(u.aim || 0) * 34, u.y + Math.sin(u.aim || 0) * 34, 26, 60);
      S.loot.push({ id: S.lootId++, ab: id, tier: TIER_OF[id], x: p.x, y: p.y, t: 0, dur: 75, by: u.id, byT: S.t + 8 });
    }
    return id;
  };
  SP.swap = function (u, i, j) {
    var L = u && u.loadout;
    if (!L || u.isMob || !u.alive || i !== (i | 0) || j !== (j | 0) || i === j || i < 0 || j < 0 || i >= SP.SLOTS || j >= SP.SLOTS || i >= L.length || j >= L.length) return false;
    var t = L[i]; L[i] = L[j]; L[j] = t; u.loadVer = (u.loadVer || 0) + 1;
    return true;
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
    if (S.sim === 'prep') {
      // the drop: bots steer toward the landing spot picked for their team (or stay in formation with a human team-mate)
      var nF0 = S.nF || us.length;
      for (i = 0; i < nF0; i++) {
        u = us[i]; if (!u.glide) continue;
        u.lastHurt = S.t;
        if (lead(u) || !u.alive || !u.sp || !u.sp.land) continue;
        var tx = u.sp.land.x, ty = u.sp.land.y, hl = null;
        for (j = 0; j < nF0; j++) if (us[j].team === u.team && us[j].alive && lead(us[j]) && (!hl || us[j].spi < hl.spi)) hl = us[j];
        if (hl) { var sl = (u.spi % 4) - 1.5; tx = hl.x + Math.cos(u.spi * 2.4) * 95 + sl * 20; ty = hl.y + Math.sin(u.spi * 2.4) * 95; }
        // steer with momentum, like a player: ease up to glide speed, ease off on the approach
        var gx = tx - u.x, gy = ty - u.y, gd = Math.sqrt(gx * gx + gy * gy) || 1, gs = (u.speed || 232) * 2.6 * Math.min(1, gd / 420), ga = Math.min(1, dt * 2.4), gb = u.sp;
        gb.gx = (gb.gx || 0) + (gx / gd * gs - (gb.gx || 0)) * ga; gb.gy = (gb.gy || 0) + (gy / gd * gs - (gb.gy || 0)) * ga;
        u.x += gb.gx * dt; u.y += gb.gy * dt; u.vx = gb.gx; u.vy = gb.gy;
        if (gd > 40) { u.aim = Math.atan2(gy, gx); u.dir = gx >= 0 ? 1 : -1; }
        G.clampArena(u, 200);
      }
      return;
    }
    if (S.sim !== 'fight') return;
    // the Ashstorm closes in
    var k = G.clamp((S.time - st.wait) / st.dur, 0, 1);
    st.r = st.r0 + (st.r1 - st.r0) * Math.pow(k, SP.STORM.ease || 1);   // eased: sweeps the empty outskirts quickly, then tightens slowly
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
    // better chests arrive in waves (CHEST_WAVES), inside the ring and away from fighters
    var nFu = S.nF || us.length, cw = S.chestWave || (S.chestWave = SP.CHEST_WAVES.map(function () { return 0; }));
    for (i = 0; i < SP.CHEST_WAVES.length; i++) {
      var wv = SP.CHEST_WAVES[i];
      if (cw[i] >= wv.waves || S.time < wv.from + cw[i] * wv.every) continue;
      cw[i]++;
      var made = 0;
      for (j = 0; j < wv.count; j++) if (spawnChest(S, wv)) made++;
      if (made) tellAll(S, SP.CHEST[wv.kind].name + ' chests have appeared', 'trap');
    }
    // loot: walk over an orb to take it
    for (i = S.loot.length - 1; i >= 0; i--) {
      var L = S.loot[i]; L.t += dt;
      if (L.t > L.dur) { S.loot.splice(i, 1); continue; }
      if (L.t < 0.5) continue;
      for (j = 0; j < nFu; j++) {
        u = us[j];
        if (!u.alive || u.isMob || u.jz > 30 || G.dist2(u.x, u.y, L.x, L.y) > 44) continue;
        if (L.by === u.id && L.byT > S.t) continue;               // you just dropped this one
        var got = SP.give(u, L.ab);
        if (got === -2) {                                          // a full bar: say so (not more than every 4 s) and leave the orb
          if (!(u.fullT > S.t)) { u.fullT = S.t + 4; feed(S, 'Bar full \u2014 drop an ability to pick up ' + A[L.ab].name, 'bad', u); }
          continue;
        }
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
      var ch = S.chests[i]; if (ch.open || (ch.bornT > 0 && S.t - ch.bornT < SP.CHEST_ARRIVE)) continue;   // still arriving
      for (j = 0; j < nFu; j++) {
        u = us[j];
        if (!u.alive || u.isMob || u.jz > 30 || G.dist2(u.x, u.y, ch.x, ch.y) > 52) continue;
        ch.open = true; ch.openT = S.t;
        var cd = SP.CHEST[ch.kind];
        for (var q = 0; q < cd.count; q++) dropLoot(S, ch.x, ch.y, SP.rollAbility(rollTier(cd.odds), S, ch.kind === 'wooden'));
        SP.addXp(S, u, SP.XP.chest * (cd.xp || 1));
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

  // obstacles bucketed on a coarse grid: steering only looks at the rocks and trees within reach instead of all ~380
  var GRID = null, GCELL = 320, GREACH = 260;
  function nearObs(x, y) {
    var obs = G.OBSTACLES, g = GRID, i, a, b2;
    if (!g || g.obs !== obs || g.n !== obs.length) {
      var half = Math.max(G.ARENA.rx, G.ARENA.ry) + GCELL, n = Math.ceil(half * 2 / GCELL);
      g = GRID = { obs: obs, n: obs.length, half: half, w: n, cells: [] };
      for (i = 0; i < n * n; i++) g.cells.push([]);
      for (i = 0; i < obs.length; i++) {
        var x0 = G.clamp(Math.floor((obs[i].x - GREACH + half) / GCELL), 0, n - 1), x1 = G.clamp(Math.floor((obs[i].x + GREACH + half) / GCELL), 0, n - 1);
        var y0 = G.clamp(Math.floor((obs[i].y - GREACH + half) / GCELL), 0, n - 1), y1 = G.clamp(Math.floor((obs[i].y + GREACH + half) / GCELL), 0, n - 1);
        for (a = x0; a <= x1; a++) for (b2 = y0; b2 <= y1; b2++) g.cells[b2 * g.w + a].push(obs[i]);
      }
    }
    var cx = Math.floor((x + g.half) / GCELL), cy = Math.floor((y + g.half) / GCELL);
    cx = cx < 0 ? 0 : cx >= g.w ? g.w - 1 : cx; cy = cy < 0 ? 0 : cy >= g.w ? g.w - 1 : cy;
    return g.cells[cy * g.w + cx];
  }

  function moveTo(u, x, y, stop, S) {
    var b = u.sp, dx = x - u.x, dy = y - u.y, d = Math.sqrt(dx * dx + dy * dy), t = S.t;
    if (!(d > (stop || 12))) { u.move.x = u.move.y = 0; b.ml = 0; return true; }
    dx /= d; dy /= d;
    // steer round rocks and trees: push sideways from anything directly ahead
    var obs = nearObs(u.x, u.y), i, ax = 0, ay = 0;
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

  // the target is behind cover: the nearest spot around us from which it can be seen and reached with `range` (null: just walk at it)
  function sightSpot(u, tg, range, S) {
    var b = u.sp, base = Math.atan2(u.y - tg.y, u.x - tg.x), best = null, bs = 1e9, i, r, st = S.storm, lim = HALF - (u.isMob ? 350 : 60);
    if (b.ss && S.t < b.ssT && b.ssFor === tg && C.los(b.ss.x, b.ss.y, tg.x, tg.y)) return b.ss;
    for (r = 150; r <= 450; r += 150) for (i = 0; i < 10; i++) {
      var a = base + (i % 2 ? 1 : -1) * (0.5 + Math.floor(i / 2) * 0.45), x = u.x + Math.cos(a + Math.PI / 2 * (i % 2 ? 1 : -1)) * r, y = u.y + Math.sin(a + Math.PI / 2 * (i % 2 ? 1 : -1)) * r;
      if (x > lim || x < -lim || y > lim || y < -lim) continue;
      var dt2 = G.dist2(x, y, tg.x, tg.y); if (dt2 > range || dt2 < 90) continue;
      if (!u.isMob && G.dist2(x, y, st.x, st.y) > st.r - 120) continue;
      if (!C.los(x, y, tg.x, tg.y) || !C.los(u.x, u.y, x, y)) continue;
      var sc = r + dt2 * 0.15; if (sc < bs) { bs = sc; best = { x: x, y: y }; }
    }
    b.ss = best; b.ssT = S.t + 1.2; b.ssFor = tg;
    return best;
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
    var flee = !!b.flee, ally = b.ally || null, bs = 0, bid = null, btg = null, bpt = null, tgSee = -1;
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
        if (!sc && u.isMob && k.buff && !k.absorb && !k.dr && tg && d < 420 && !hasAura(u, k.buff)) sc = 70;   // creature war-cries: once the fight is on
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
          if (tgSee < 0) tgSee = C.los(u.x, u.y, tg.x, tg.y) ? 1 : 0;
          if (!tgSee) continue;                                         // never start something at a target behind cover
          if (u.isMob && k.cc === 'root' && tg.ccs.root) continue;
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

  var MATES = [], FOES = [];
  SP.think = function (u, S, dt) {
    var b = u.sp || (u.sp = { think: 0 }), us = S.units, i, j, o, d;
    if (u.isMob) { var ml = HALF - (b.ct || b.search || b.ntg || b.reset || u.dash ? 40 : 320); if (u.x > ml) u.x = ml; else if (u.x < -ml) u.x = -ml; if (u.y > ml) u.y = ml; else if (u.y < -ml) u.y = -ml; }   // creatures never leave the playable square
    if (u.cast) { u.move.x = u.move.y = 0; return; }
    b.think -= dt;
    if (b.think > 0) { if (b.dest) moveTo(u, b.dest.x, b.dest.y, b.stop, S); return; }
    var st = S.storm, sd = sd0(u, st);

    /* ---- creatures: stroll around their camp, notice what comes close, chase it, give up past the leash and walk home mending ---- */
    if (u.isMob) {
      var D = MOBS[u.kind], camp = u.camp, AG = SP.AGGRO, nF1 = S.nF || us.length;
      b.think = 0.27 + Math.random() * 0.06;
      var hd = G.dist2(u.x, u.y, u.home.x, u.home.y), tg = null;
      // aggro is for life: b.ct is the fighter this creature is after, and it never gives up while both live
      if (b.ct && !b.ct.alive) {        // its quarry fell: the nearest other fighter in plain sight, or home
        b.ct = null; b.search = null;
        var nb = null, nd = u.elite ? AG.elite : AG.creature;
        for (i = 0; i < nF1; i++) { o = us[i]; if (!o.alive || o.isMob || o.jz > 60 || !C.visible(u, o)) continue; d = G.dist(u, o); if (d < nd && C.los(u.x, u.y, o.x, o.y)) { nd = d; nb = o; } }
        if (nb) b.ct = nb; else b.reset = true;
      }
      if (b.ct) {
        if (C.visible(u, b.ct)) { tg = b.ct; b.lx = tg.x; b.ly = tg.y; }
        else { b.search = { x: b.lx, y: b.ly, t: S.t + 4, who: b.ct }; b.ct = null; }       // vanished (stealth): search where it was last seen
      }
      if (b.search) {
        var sw = b.search.who;
        if (sw.alive && C.visible(u, sw) && G.dist(u, sw) < 600) { tg = b.ct = sw; b.search = null; }
        else if (!sw.alive || S.t > b.search.t) { b.search = null; b.reset = true; }
        else { u.asleep = false; u.target = null; u.speed = D.speed; b.dest = b.search; b.stop = 30; moveTo(u, b.search.x, b.search.y, 30, S); return; }
      }
      if (b.reset && S.t - u.lastHurt < 1 && u.lastHitBy && u.lastHitBy.alive && !u.lastHitBy.isMob && C.visible(u, u.lastHitBy)) b.reset = false;   // struck on the way home: turn on them
      // nobody within SLEEP of this creature: it stands still and does nothing until someone comes near (too far away for anyone to see)
      var awake = !!tg || !!b.ct || b.reset || !!b.ntg || S.t - u.lastHurt < 4;
      for (i = 0; !awake && i < nF1; i++) { o = us[i]; if (o.alive && !o.isMob) { var sx = o.x - u.x, sy = o.y - u.y; if (sx < SP.SLEEP && sx > -SP.SLEEP && sy < SP.SLEEP && sy > -SP.SLEEP) awake = true; } }
      if (!awake && sd <= st.r) {
        u.asleep = true; u.target = null; b.ntg = null; b.dest = null; u.move.x = u.move.y = 0;
        if (u.hp < u.maxHp) u.hp = u.maxHp;
        b.think = 0.7 + Math.random() * 0.5;
        return;
      }
      u.asleep = false;
      if (b.reset) {                    // nobody left to fight: walk home mending
        u.target = null; b.ntg = null; u.speed = D.speed; b.dest = u.home; b.stop = 20;
        if (u.hp < u.maxHp) u.hp = Math.min(u.maxHp, u.hp + u.maxHp * 0.1);
        if (moveTo(u, u.home.x, u.home.y, 20, S)) { b.reset = false; b.ip = null; b.pause = S.t + 1 + Math.random() * 2; }
        return;
      }
      if (!tg) {
        if (b.ntg) {                    // the "notice" beat: turn to face the intruder for a moment, then charge
          o = b.ntg;
          if (!o.alive || G.dist(u, o) > 560 || !C.visible(u, o)) b.ntg = null;
          else if (S.t >= b.nT || S.t - u.lastHurt < 1) { tg = o; b.ntg = null; }
          else { u.aim = Math.atan2(o.y - u.y, o.x - u.x); u.dir = o.x >= u.x ? 1 : -1; u.move.x = u.move.y = 0; b.dest = null; b.think = 0.1; return; }
        }
        if (!tg) {
          var cand = null, bd = u.elite ? AG.elite : AG.creature, quick = false;
          if (u.lastHitBy && u.lastHitBy.alive && !u.lastHitBy.isMob && S.t - u.lastHurt < 3 && C.visible(u, u.lastHitBy) && G.dist(u, u.lastHitBy) < 800) tg = u.lastHitBy;   // hurt: no hesitation
          else {
            for (i = 0; i < nF1; i++) { o = us[i]; if (!o.alive || o.isMob || o.jz > 60 || !C.visible(u, o)) continue; d = G.dist(u, o); if (d < bd && C.los(u.x, u.y, o.x, o.y)) { bd = d; cand = o; } }
            if (!cand && camp) for (i = 0; i < camp.mobs.length; i++) {   // a camp-mate close by is in a fight: join in (only this camp, never a chain)
              o = camp.mobs[i];
              if (o !== u && o.alive && o.sp && o.sp.ct && o.sp.ct.alive && G.dist(u, o) < AG.assist && C.visible(u, o.sp.ct)) { cand = o.sp.ct; quick = true; break; }
            }
            if (cand) { b.ntg = cand; b.nT = S.t + (quick ? AG.notice * 0.5 : AG.notice); u.speed = D.speed; b.ip = null; b.dest = null; u.move.x = u.move.y = 0; u.aim = Math.atan2(cand.y - u.y, cand.x - u.x); u.dir = cand.x >= u.x ? 1 : -1; b.think = 0.1; return; }
          }
        }
      }
      u.target = tg; b.ct = tg || null;
      if (!tg) {
        // ---- idle: grow with the match, mend, and potter about the camp
        var ms = SP.mobScale(S.time);
        if (ms - (u.ms || 1) > 0.03 && S.t - u.lastHurt > 6) { u.ms = ms; u.lvlMul = ms * SP.MOB_DMG; u.maxHp = u.baseHp * ms; u.hp = u.maxHp; }
        if (u.hp < u.maxHp && S.t - u.lastHurt > 4) u.hp = Math.min(u.maxHp, u.hp + u.maxHp * 0.1);
        if (camp && camp.pts && S.t > camp.moveT) {                       // roaming camps drift on to their next waypoint together
          var busy0 = false; for (i = 0; i < camp.mobs.length; i++) { o = camp.mobs[i]; if (o.alive && (o.target || (o.sp && (o.sp.reset || o.sp.ntg || o.sp.ct || o.sp.search)))) busy0 = true; }
          camp.moveT = S.t + 26 + Math.random() * 20;
          if (!busy0) {
            var np = camp.pts[(camp.wi + 1) % camp.pts.length];
            if (sd0(np, st) < st.r - 200) {
              camp.wi = (camp.wi + 1) % camp.pts.length;
              for (i = 0; i < camp.mobs.length; i++) { o = camp.mobs[i]; o.home.x += np.x - camp.x; o.home.y += np.y - camp.y; if (o.sp) { o.sp.ip = null; o.sp.pause = S.t + Math.random() * 1.5; } }
              camp.x = np.x; camp.y = np.y; hd = G.dist2(u.x, u.y, u.home.x, u.home.y);
            }
          }
        }
        if (S.t < (b.pause || 0)) { u.move.x = u.move.y = 0; b.dest = null; return; }
        var IR = u.elite ? 240 : 100;                             // how far from its post a creature strolls (a camp's posts sit within 60 of its middle)
        if (!b.ip || S.t > b.ipT) {
          var ix, iy, mate = camp && camp.mobs.length > 1 && Math.random() < 0.15 ? camp.mobs[Math.floor(Math.random() * camp.mobs.length)] : null;
          if (hd > IR + 60) { ix = u.home.x; iy = u.home.y; }
          else if (mate && mate !== u && mate.alive && G.dist(mate, u) < 400) { ix = mate.x + (Math.random() < 0.5 ? -48 : 48); iy = mate.y + 30; }
          else { var ia = Math.random() * G.TAU, ir = Math.sqrt(Math.random()) * IR; ix = u.home.x + Math.cos(ia) * ir; iy = u.home.y + Math.sin(ia) * ir; }
          var io = G.dist2(ix, iy, u.home.x, u.home.y); if (io > IR && hd <= IR + 60) { ix = u.home.x + (ix - u.home.x) / io * IR; iy = u.home.y + (iy - u.home.y) / io * IR; }
          b.ip = freeSpot(ix, iy, 44, 350); b.ipT = S.t + 10;
        }
        u.speed = hd > IR + 200 ? D.speed * 0.6 : (u.elite ? 70 : 82);     // a slow walk
        b.dest = b.ip; b.stop = 14;
        if (moveTo(u, b.ip.x, b.ip.y, 14, S)) {
          b.ip = null; b.dest = null; b.pause = S.t + 1.5 + Math.random() * 4.5;
          if (Math.random() < 0.6) { u.aim = Math.random() * G.TAU; u.dir = Math.cos(u.aim) >= 0 ? 1 : -1; }
        }
        return;
      }
      u.speed = D.speed; b.ip = null;
      useKit(u, tg, S);
      if (u.cast) return;
      if (u.auto.kind === 'melee' || C.los(u.x, u.y, tg.x, tg.y)) { b.dest = tg; b.stop = u.auto.kind === 'melee' ? 70 : 430; }
      else { var sp1 = G.dist(u, tg) < u.auto.range + 200 ? sightSpot(u, tg, u.auto.range - 40, S) : null; if (sp1) { b.dest = sp1; b.stop = 16; } else { b.dest = tg; b.stop = 70; } }   // ranged and blind: step round the cover
      moveTo(u, b.dest.x, b.dest.y, b.stop, S);
      return;
    }

    /* ---- fighters ---- */
    var diff = S.diff, react = diff.react || 0.45, mis = diff.mistake || 0;
    b.think = 0.12 + react * 0.45 + Math.random() * 0.06;
    var p = hpP(u), melee = u.auto && u.auto.kind === 'melee', nF = S.nF || us.length, pl = S.player, hurt = S.t - u.lastHurt < 3;
    if (b.kv !== (u.loadVer || 0)) { b.kv = u.loadVer || 0; b.own = owned(u); b.tools = false; for (i = 0; i < u.loadout.length; i++) if (u.loadout[i] !== 'empty_slot' && kindOf(u.loadout[i]).tool) b.tools = true; }
    var own = b.own, late = S.time > st.wait + st.dur * 0.65 || (S.teamsLeft <= Math.min(3, S.nTeams - 2) && S.time > (S.nTeams <= 4 ? 580 : 500)), fin = (S.teamsLeft <= 2 && S.time > (S.nTeams <= 4 ? 670 : 600)) || S.time > st.wait + st.dur * 0.9, early = S.time < SP.CALM || own < 2;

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
      if (threat.isMob) { if (p < 0.3 && b.tools) { b.flee = true; b.fleeT = S.t + 4.5; } }   // creatures never give up the chase: only back off with a heal/escape to use, otherwise fight on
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
      // 6. farm: creatures (weak and near first; elites once there is a kit), chests, otherwise travel to the next camp or chest
      if (b.rest ? p > 0.9 : (p < 0.65 && !hurt)) b.rest = !b.rest;      // catch your breath between camps: creatures never let go once pulled
      var foe = null, fs = 1e9, pt = human && anchor.target && anchor.target.alive && anchor.target.isMob && S.t - anchor.lastDealt < 5 ? anchor.target : null;
      if (!hide && !(b.rest && !hurt)) for (i = nF; i < us.length; i++) {
        o = us[i];
        if (!o.alive || !o.isMob) continue;
        var mx = o.x - u.x, my = o.y - u.y;
        if (mx > 1700 || mx < -1700 || my > 1700 || my < -1700) continue;
        d = Math.sqrt(mx * mx + my * my);
        var mine = o.target === u || (o === u.lastHitBy && hurt);
        if (sd0(o, st) > st.r - 80) continue;
        if (!mine && o !== pt && (p < (nA > 0 ? 0.55 : 0.7) || (o.elite && !(own >= 3 && p > 0.7 && (u.level >= 3 || nA > 0))))) continue;
        if (anchor && !mine && G.dist(anchor, o) > (human ? 560 : 700)) continue;
        var ms = d + hpP(o) * 200 - (o === b.tg ? 260 : 0) - (mine ? 320 : 0) - (o === pt ? 600 : 0) + (o.sp && o.sp.reset ? 500 : 0);
        if (!mine && o.camp && o.camp.mobs.length > 2 && u.level < 3 && nA === 0 && own < 2) ms += 500;      // a camp of three is too much for a newcomer alone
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
      if (b.ls && S.t < b.ls.t && !b.calm && G.dist2(u.x, u.y, b.ls.x, b.ls.y) > 60) { b.dest = b.ls; b.stop = 40; moveTo(u, b.ls.x, b.ls.y, 40, S); return; }   // the rival vanished: check where it was last seen
      if (anchor) { b.dest = anchor; b.stop = human ? 170 : 240; moveTo(u, anchor.x, anchor.y, b.stop, S); return; }
      if (b.rest && !late) { b.dest = null; u.move.x = u.move.y = 0; return; }
      // travel with a purpose: the nearest unopened chest or creature camp inside the ring (leaning inward); late on, the middle
      if (!b.wander || S.t > (b.wT || 0) || G.dist2(u.x, u.y, b.wander.x, b.wander.y) < 90 || sd0(b.wander, st) > st.r - 220) {
        var wb = null, ws = 1e9, wd, wc;
        if (!late && !b.rest) {
          for (i = 0; i < S.chests.length; i++) {
            wc = S.chests[i]; if (wc.open) continue;
            wd = sd0(wc, st); if (wd > st.r - 260) continue;
            wd = G.dist2(u.x, u.y, wc.x, wc.y) + wd * 0.3 - (b.wander === wc ? 300 : 0);
            if (wd < ws) { ws = wd; wb = wc; }
          }
          for (i = nF; i < us.length; i++) {
            o = us[i]; if (!o.alive || !o.isMob || (o.elite && own < 3)) continue;
            wd = sd0(o.home, st); if (wd > st.r - 260) continue;
            wd = G.dist2(u.x, u.y, o.home.x, o.home.y) + wd * 0.3 + 150 - (b.wander === o.home ? 300 : 0);
            if (wd < ws) { ws = wd; wb = o.home; }
          }
        }
        if (wb) b.wander = wb;
        else {
          var wa = Math.random() * G.TAU, wr = Math.random() * Math.max(60, Math.min(st.r - 320, late ? 700 : 1500)) * (late ? 0.5 : 0.85);
          b.wander = G.clampArena({ x: st.x + Math.cos(wa) * wr, y: st.y + Math.sin(wa) * wr }, 90);
        }
        b.wT = S.t + 3;
      }
      b.dest = b.wander; b.stop = 40; moveTo(u, b.wander.x, b.wander.y, 40, S);
      return;
    }
    if (tg2 !== b.tg) { b.tg = tg2; if (!tg2.isMob) b.aimT = S.t + react * 0.9; }
    if (!tg2.isMob) b.ls = { x: tg2.x, y: tg2.y, t: S.t + 4 };       // where the rival was last seen
    u.target = tg2; d = G.dist(u, tg2);
    var used = useKit(u, tg2, S);
    if (u.cast) return;
    if (u.stealth && !used && d <= u.auto.range) for (i = 0; i < u.auras.length; i++) if (u.auras[i].def.stealth) u.auras[i].t = 0;   // step out of the shadows to swing
    if (melee) { b.dest = tg2; b.stop = 66; }
    else if (!C.los(u.x, u.y, tg2.x, tg2.y)) { var sp2 = d < u.auto.range + 200 ? sightSpot(u, tg2, Math.min(u.auto.range - 40, 480), S) : null; if (sp2) { b.dest = sp2; b.stop = 16; } else { b.dest = tg2; b.stop = 80; } }   // flank to regain sight
    else if (d < 200 && mis < 0.3 && !u.ccs.root && tg2.auto && tg2.auto.kind === 'melee' && (tg2.ccs.root || tg2.ccs.slow < 1 || C.isCC(tg2))) { b.fp = awayPt(u, tg2, 240, S); b.dest = b.fp; b.stop = 20; }   // kite what cannot catch up
    else { b.dest = tg2; b.stop = Math.min(u.auto.range - 70, 430); }
    moveTo(u, b.dest.x, b.dest.y, b.stop, S);
  };

  /* ------------------------------------------------------------------ menu page (browser only)
     The PLAY page of the menu (50-ui.js) lays the mode out itself and asks for the pieces:
       SP.buildTeam(el, api)   team-size control (Solo/Duos/Trios/Squads) + one line about it; returns { getSize }
       SP.buildHow(el)         the short "how it works" list
       SP.buildSetup(el, api)  team + how + DROP IN / PLAY WITH FRIENDS buttons (self-contained)
       SP.buildGuide(el)       the loot guide: full rules, ability tiers with drop rates, chests
       SP.buildPage(root, api, { part: 'team' | 'how' | 'setup' | 'guide' })   same thing by name; no part = setup + guide
     api = { showPage(name), getCls(), getDifficulty(), onChange(size) }, every member optional. All numbers come from the tables above. */
  var PG = { size: 0, paints: [] };
  function pgEl(tag, css, parent, text, cls) { var e = document.createElement(tag); if (css) e.style.cssText = css; if (cls) e.className = cls; if (text != null) e.textContent = text; if (parent) parent.appendChild(e); return e; }
  function pgT(sec) { return Math.floor(sec / 60) + ':' + (sec % 60 < 10 ? '0' : '') + (sec % 60); }
  function pgPct(f) { return Math.round(f * 100) + '%'; }
  function pgWaves() { return SP.CHEST_WAVES.map(function (w) { return SP.CHEST[w.kind].name + ' from ' + pgT(w.from); }).join(', '); }
  SP.teamSize = function () {
    if (!PG.size) {
      PG.size = 1;
      try { PG.size = G.clamp(Math.round(+window.localStorage.getItem('rb_spoils_size')) || 1, 1, SP.TEAM_SIZES.length); } catch (e) { PG.size = 1; }
    }
    return PG.size;
  };
  SP.setTeamSize = function (n) {
    n = G.clamp(Math.round(+n) || 1, 1, SP.TEAM_SIZES.length);
    PG.size = n;
    try { window.localStorage.setItem('rb_spoils_size', '' + n); } catch (e) { /* ignore */ }
    PG.paints = PG.paints.filter(function (p) { return p.el.isConnected !== false; });
    PG.paints.forEach(function (p) { try { p.fn(); } catch (e2) { /* ignore */ } });
    return n;
  };
  SP.start = function (api) {                     // solo drop-in with the menu's class and bot difficulty
    api = api || {};
    var cfg = { mode: 'spoils', teamSize: SP.teamSize() };
    try { if (api.getCls) cfg.cls = api.getCls(); } catch (e) { /* ignore */ }
    try { if (api.getDifficulty) cfg.difficulty = api.getDifficulty(); } catch (e2) { /* ignore */ }
    return G.startMatch(cfg);
  };
  SP.buildTeam = function (root, api) {
    if (typeof document === 'undefined' || !root) return null;
    api = api || {};
    var row = pgEl('div', 'display:grid;grid-template-columns:repeat(' + SP.TEAM_SIZES.length + ',1fr);gap:.4em', root, null, 'ac-seg'), btns = [];
    var note = pgEl('div', 'min-height:1.3em', root, null, 'ac-note');
    function paint() {
      var size = SP.teamSize();
      btns.forEach(function (b, i) { b.classList.toggle('ac-on', i + 1 === size); b.setAttribute('aria-pressed', i + 1 === size ? 'true' : 'false'); });
      note.textContent = SP.TEAM_SIZES[size - 1].sub + '. Team-mates and rivals are bots here; bring real ones with \u201CPlay with friends online\u201D.';
    }
    SP.TEAM_SIZES.forEach(function (t, i) {
      var b = pgEl('button', '', row, t.name, 'ac-opt'); b.type = 'button';
      b.addEventListener('click', function () {
        SP.setTeamSize(i + 1);
        if (G.Audio) { try { G.Audio.play('click'); } catch (e2) { /* ignore */ } }
        try { if (api.onChange) api.onChange(i + 1); } catch (e3) { /* ignore */ }
      });
      btns.push(b);
    });
    PG.paints.push({ el: row, fn: paint });
    paint();
    return { getSize: SP.teamSize };
  };
  SP.howLines = function () {                     // the short version (the loot guide has the rest)
    return [
      'Glide in for about ' + Math.round(G.GLIDE.prep - 2) + ' seconds and steer with WASD to pick where you land. Nobody can be hit in the air.',
      'You land with only a basic attack. Creatures and chests give abilities from every class in ' + SP.TIERS.length + ' rarities: walk over a glowing orb to take it.',
      SP.SLOTS + ' slots to fill. Extra copies rank an ability up to rank ' + SP.MAX_RANK + ' (+' + pgPct(SP.RANK_BONUS) + ' each). Nothing costs a resource, only cooldowns.',
      'A full bar keeps what it has: drag an ability off the bar to drop it and make room for a new one.',
      'Creatures, chests and rivals give experience: each level (up to ' + SP.MAX_LEVEL + ') adds ' + pgPct(SP.LEVEL_HP) + ' health and ' + pgPct(SP.LEVEL_DMG) + ' damage.',
      'Better chests arrive as the match goes on: ' + pgWaves() + '.',
      'The Ashstorm starts closing after ' + SP.STORM.wait + ' seconds and burns everything outside its ring. Last team standing wins.'
    ];
  };
  SP.buildHow = function (root) {
    if (typeof document === 'undefined' || !root) return;
    var ul = pgEl('ul', 'margin:0;padding-left:1.25em;line-height:1.45;color:#cfc6b0;font-size:max(10.5px,.9em);display:flex;flex-direction:column;gap:.3em', root);
    SP.howLines().forEach(function (t) { pgEl('li', '', ul, t); });
  };
  SP.buildSetup = function (root, api) {
    if (typeof document === 'undefined' || !root) return null;
    api = api || {};
    pgEl('div', 'font-size:.78em;letter-spacing:.18em;color:#c9a24a;text-transform:uppercase;margin:.2em 0 .5em', root, 'Team size');
    var tm = pgEl('div', 'display:flex;flex-direction:column;gap:.5em;margin-bottom:1em', root);
    SP.buildTeam(tm, api);
    pgEl('div', 'font-size:.78em;letter-spacing:.18em;color:#c9a24a;text-transform:uppercase;margin:.2em 0 .5em', root, 'How it works');
    SP.buildHow(pgEl('div', 'margin-bottom:1em', root));
    var go = pgEl('button', 'width:100%;padding:1em;font-size:1.1em', root, 'DROP IN', 'ac-btn ac-prim'); go.type = 'button';
    go.addEventListener('click', function () { go.blur(); SP.start(api); });
    if (G.Net && G.Net.openLobby) {
      var fr = pgEl('button', 'width:100%;padding:.8em;margin-top:.5em', root, 'PLAY WITH FRIENDS ONLINE', 'ac-btn'); fr.type = 'button';
      fr.addEventListener('click', function () { fr.blur(); try { G.Net.openLobby({ mode: 'spoils', teamSize: SP.teamSize() }); } catch (e) { if (api.showPage) api.showPage('online'); } });
      SP._friendsBtn = fr;
    }
    return { getSize: SP.teamSize, start: function () { return SP.start(api); } };
  };
  SP.buildGuide = function (root) {
    if (typeof document === 'undefined' || !root) return;
    var el = pgEl;
    var wrap = el('div', 'display:grid;grid-template-columns:minmax(0,1fr);gap:1.1em;align-items:start', root);
    function card(title, tag) {
      var c = el('div', 'background:rgba(14,12,18,.82);border:1px solid rgba(201,162,74,.45);border-radius:.35em;padding:1.1em 1.3em;box-shadow:0 .4em 1.6em rgba(0,0,0,.5)', wrap);
      el('div', 'font-size:max(10px,.78em);letter-spacing:.22em;color:#c9a24a;text-transform:uppercase;margin-bottom:.3em', c, tag);
      el('div', 'font-family:Georgia,serif;font-size:1.5em;color:#fff1c2;letter-spacing:.05em;margin-bottom:.5em', c, title);
      return c;
    }
    /* tier list */
    var t = card('Ability tiers and drop rates', 'What the creatures carry');
    var tb = el('div', 'display:grid;grid-template-columns:repeat(auto-fit,minmax(17em,1fr));gap:.9em', t);
    SP.TIERS.slice().reverse().forEach(function (ti) {
      var ix = TIER_IDX[ti.id], c = el('div', 'border:1px solid ' + ti.color + '66;border-top:3px solid ' + ti.color + ';border-radius:.25em;padding:.7em .8em;background:rgba(0,0,0,.28)', tb);
      el('div', 'font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:' + ti.color, c, ti.name);
      el('div', 'color:#9d957f;font-size:max(10px,.86em);margin:.15em 0 .55em', c, 'Creatures ' + SP.DROP.creature.odds[ix] + '%  \u00B7  Elites ' + SP.DROP.elite.odds[ix] + '%');
      SP.LIST[ti.id].forEach(function (id) {
        var r = el('div', 'display:flex;align-items:center;gap:.5em;padding:.14em 0;color:#e2d9c3;font-size:max(10.5px,.95em)', c), ic = el('i', 'width:1.5em;height:1.5em;flex:none;border-radius:.15em;background:#111 center/cover no-repeat;box-shadow:0 0 0 1px #000', r);
        try { if (G.Icons && G.Icons.url) ic.style.backgroundImage = 'url(' + G.Icons.url(id, 48) + ')'; } catch (e) { /* ignore */ }
        el('span', '', r, A[id].name);
        el('small', 'margin-left:auto;color:#8d8672', r, (G.CLASSES[A[id].cls] || {}).name || '');
        r.title = A[id].desc;
      });
    });
    el('div', 'color:#9d957f;font-size:max(10px,.9em);margin-top:.9em;line-height:1.5', t, 'An ordinary creature has a ' + pgPct(SP.DROP.creature.chance) + ' chance to drop one ability. The ' + SP.ELITES + ' elites (Gravemaw Warlords and Hollow Seers: half of them close to the middle of the map, half farther out) always drop ' + SP.DROP.elite.count + '. A fallen rival drops the best ability they carried. Unbound (R) is always on your bar.');
    /* chests */
    var cc = card('Chests', 'Wooden first, better ones later');
    var cb = el('div', 'display:grid;grid-template-columns:repeat(auto-fit,minmax(17em,1fr));gap:.9em', cc), CCOL = { wooden: '#b07a3c', iron: '#9fb0c0', gilded: '#ffd24a', radiant: '#b8f2ff' };
    SP.CHEST_KINDS.forEach(function (kind) {
      var cd = SP.CHEST[kind], wv = null, col = CCOL[kind] || '#c9a24a';
      SP.CHEST_WAVES.forEach(function (w) { if (w.kind === kind) wv = w; });
      var c = el('div', 'border:1px solid ' + col + '66;border-top:3px solid ' + col + ';border-radius:.25em;padding:.7em .8em;background:rgba(0,0,0,.28)', cb);
      el('div', 'font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:' + col, c, cd.name);
      el('div', 'color:#e2d9c3;font-size:max(10.5px,.95em);margin:.2em 0', c, cd.count + (cd.count > 1 ? ' abilities' : ' ability') + ' inside');
      el('div', 'color:#bfb69f;font-size:max(10px,.9em);line-height:1.5', c, SP.TIERS.map(function (ti, ix) { return cd.odds[ix] ? ti.name + ' ' + cd.odds[ix] + '%' : ''; }).filter(function (x) { return x; }).join('  \u00B7  '));
      el('div', 'color:#9d957f;font-size:max(10px,.86em);margin-top:.35em;line-height:1.45', c, wv ? 'From ' + pgT(wv.from) + ': ' + wv.count + ' more every ' + wv.every + ' seconds (' + wv.waves + ' waves), inside the storm ring.' : SP.CHEST_START + ' on the map when you land, far apart. No more of them appear.');
    });
    /* the fine print */
    var d = card('Good to know', 'The fine print');
    var ul = el('ul', 'color:#bfb69f;line-height:1.55;margin:0;padding-left:1.2em;font-size:max(10.5px,.95em);columns:2 24em;column-gap:2.4em', d);
    ['Damage abilities are the most common find: ' + SP.DMG_WEIGHT + ' times as likely as the others in their rarity, and for the first ' + pgT(SP.STARTER_TIME) + ' minutes ' + pgPct(SP.STARTER_DMG) + ' of what ordinary creatures and wooden chests give is forced to be one.',
      'Creatures wander their camps and leave you alone until you come close.',
      'Defeating a creature heals you. A fallen rival drops their best ability.',
      'Creatures grow about 10% tougher each minute (up to +60%) and give more experience for it.',
      'Out of combat for 6 seconds, you mend 3% health a second.',
      'Only ' + SP.CHEST_START + ' wooden chests exist at the start, far apart. Later chests always appear inside the ring.',
      'The storm leaves nowhere to hide after about ' + Math.round((SP.STORM.wait + SP.STORM.dur + SP.STORM.r1 / SP.STORM.collapse) / 60) + ' minutes.'].forEach(function (x) { el('li', 'break-inside:avoid;margin-bottom:.25em', ul, x); });
  };
  SP.buildPage = function (root, api, opts) {
    if (typeof document === 'undefined' || !root) return null;
    var part = opts && opts.part;
    if (part === 'team') return SP.buildTeam(root, api);
    if (part === 'how') return SP.buildHow(root);
    if (part === 'setup') return SP.buildSetup(root, api);
    if (part === 'guide') return SP.buildGuide(root);
    root.textContent = '';                                    // the whole thing on one page (older callers)
    var wrap = pgEl('div', 'max-width:1180px;margin:0 auto;padding:1.4em 1.2em 3em;display:flex;flex-direction:column;gap:1.2em', root);
    var s = pgEl('div', 'background:rgba(14,12,18,.82);border:1px solid rgba(201,162,74,.45);border-radius:.35em;padding:1.2em 1.3em', wrap);
    pgEl('div', 'font-family:Georgia,serif;font-size:1.7em;color:#fff1c2;letter-spacing:.05em;margin-bottom:.4em', s, SP.NAME);
    var h = SP.buildSetup(s, api);
    SP.buildGuide(wrap);
    return h;
  };
})();
