/* 60-ai.js — G.AI: arena bot brains for every class (teammates and enemies).
   Reads G.state, writes unit.move / unit.target, and acts only through the G.Combat API.

   Structure
     - team focus  : one shared record per team (kill target + crowd-control target), re-evaluated ~3x/s
     - gates       : reaction-delay + mistake rolls for interrupts, defensives, peels, dispels, Unbound
     - positioning : melee "stick & orbit" chase; ranged/healer score candidate spots (range band, line of
                     sight, distance from melee, hiding from casters, traps) and walk to the best one
     - line of sight: one shared layer (canSee / track / cutCorner / engage / juke).  "In range but out of sight" is a
                     movement problem with its own state: ranged bots pick a firing position, and when the target
                     keeps circling a pillar they run it down on the inside lane; melee take the tangent the target
                     is heading for; the healer keeps its patient in view; nobody finishes a cast that will fizzle
     - steering    : tangent avoidance of pillars and enemy traps, arena-edge sliding, smoothed output
     - class brains: thinkVanguard / thinkArcanist / thinkShade / thinkWarden / thinkRanger / thinkBlight / thinkGrovekeeper */
(function () {
  'use strict';
  var G = window.G = window.G || {};
  var AI = G.AI = {};

  var UR = G.UNIT_R || 18;
  var MELEE_RANGE = G.MELEE || 100;
  var MELEE_CLS = { vanguard: true, shade: true };
  // how much an enemy cast is worth interrupting (probability scale)
  var CAST_VALUE = { mending_light: 0.92, stasis_prism: 0.96, terrify: 0.94, ember_lance: 0.78, lifeleech: 0.6, piercing_shot: 0.42,
    slumberspore: 0.93, strangleroot: 0.7, thornlash: 0.45 };

  /* ---------- scratch state (one unit is processed at a time, so module-level scratch is safe) ---------- */
  var E = [], A = [], TH = [], THW = [], THS = [], ER = [];
  var nE = 0, nA = 0, nTH = 0, nER = 0;
  var attackers = 0;          // visible enemies whose target is this unit
  var thr = null, thrD = 1e9; // nearest free enemy melee that threatens this unit
  var OX = 0, OY = 0;         // steering output
  var BX = 0, BY = 0;         // escape-direction output
  var PUR_AURA = null;        // findPurify output
  var S_ref = null, S_lo = 0, S_hi = 0, S_losW = 0, S_hideW = 0, S_healer = false, S_traps = true;
  var curZones = null, curState = null;
  var warned = false, curSloppy = false;
  var SEE_U = [], SEE_R = [], nSee = 0;                  // per-think line-of-sight cache
  var VEL = [], velStamp = -1;                           // measured unit velocities (the engine does not publish any)
  var S_px = 0, S_py = 0, S_lead = false, S_myHealer = null, S_noise = 0;
  var C_best = 0, C_x = 0, C_y = 0;                      // pickSpot candidate accumulator
  var curJuke = false;                                   // ducking behind a pillar this think: no planted casts
  var RANGED_CLS = { arcanist: true, ranger: true, blightcaller: true, lightwarden: true, grovekeeper: true };

  function newTeam() { return { K: null, cc: null, kSince: -99, evalT: -99, nE: 0 }; }
  var teams = [newTeam(), newTeam()];

  /* ---------- small helpers ---------- */
  function dist(a, b) { var dx = a.x - b.x, dy = a.y - b.y; return Math.sqrt(dx * dx + dy * dy); }
  function dist2(ax, ay, bx, by) { var dx = ax - bx, dy = ay - by; return Math.sqrt(dx * dx + dy * dy); }
  function hpP(u) { return u.maxHp > 0 ? u.hp / u.maxHp : 0; }

  function vis(viewer, u) {
    var c = G.Combat;
    if (c && c.visible) return !!c.visible(viewer, u);
    return !(u.stealth && u.team !== viewer.team);
  }
  function immuneNow(u) { var a = u.auras; for (var i = 0; i < a.length; i++) if (a[i].def && a[i].def.immune) return true; return false; }
  function valid(viewer, u) { return !!u && u.alive && u.hp > 0 && vis(viewer, u) && !(u.team !== viewer.team && immuneNow(u)); }

  // segment vs pillars, with the pillar radius padded (positive = stricter "clear" test)
  function losPad(x1, y1, x2, y2, pad) {
    var obs = G.OBSTACLES, i, o, dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy, t, px, py, r;
    if (!obs) return true;
    if (G.map && !G.map.flat && G.Combat && G.Combat.los && !G.Combat.los(x1, y1, x2, y2)) return false;   // raised ground blocks sight
    for (i = 0; i < obs.length; i++) {
      o = obs[i]; r = o.r + pad;
      t = l2 > 0 ? ((o.x - x1) * dx + (o.y - y1) * dy) / l2 : 0;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      px = x1 + dx * t - o.x; py = y1 + dy * t - o.y;
      if (px * px + py * py < r * r) return false;
    }
    return true;
  }
  function los(a, b) {
    var c = G.Combat;
    if (c && c.los) return !!c.los(a.x, a.y, b.x, b.y, a.z, b.z);
    return losPad(a.x, a.y, b.x, b.y, 0);
  }
  /* ---------- line-of-sight layer ---------- */
  // can `unit` see `t` right now (the engine's own test)?  Cached for the rest of this think.
  function canSee(unit, t) {
    var i, r;
    if (t === unit) return true;
    for (i = 0; i < nSee; i++) if (SEE_U[i] === t) return SEE_R[i];
    r = los(unit, t);
    if (nSee < 12) { SEE_U[nSee] = t; SEE_R[nSee] = r; nSee++; }
    return r;
  }
  // index of the pillar that blocks the segment (nearest to its start), or -1 (clear, or blocked by raised ground)
  function blockerOf(x1, y1, x2, y2) {
    var obs = G.OBSTACLES, i, o, dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy, t, px, py, r, best = -1, bt = 2;
    if (!obs) return -1;
    for (i = 0; i < obs.length; i++) {
      o = obs[i]; r = o.r - 6;
      t = l2 > 0 ? ((o.x - x1) * dx + (o.y - y1) * dy) / l2 : 0;
      if (t < 0) t = 0; else if (t > 1) t = 1;
      px = x1 + dx * t - o.x; py = y1 + dy * t - o.y;
      if (px * px + py * py < r * r && t < bt) { bt = t; best = i; }
    }
    return best;
  }
  // measured velocity of every unit, refreshed once per simulation step (shared by all brains)
  function velOf(u) { return VEL[u.id] || null; }
  function vx(u) { var v = VEL[u.id]; return v ? v.vx : 0; }
  function vy(u) { var v = VEL[u.id]; return v ? v.vy : 0; }
  function trackVel(state, dt) {
    var us = state.units, i, u, v, k, jx, jy;
    if (velStamp === state.t || !us) return;
    velStamp = state.t;
    k = 1 - Math.exp(-dt * 9);
    for (i = 0; i < us.length; i++) {
      u = us[i]; v = VEL[u.id];
      if (!v || v.u !== u) { VEL[u.id] = { u: u, x: u.x, y: u.y, vx: 0, vy: 0 }; continue; }
      jx = u.x - v.x; jy = u.y - v.y;
      if (jx * jx + jy * jy > 3600) { v.vx = 0; v.vy = 0; }          // blink / charge: not a velocity
      else { v.vx += (jx / dt - v.vx) * k; v.vy += (jy / dt - v.vy) * k; }
      v.x = u.x; v.y = u.y;
    }
  }
  // Sight state against the unit we need to see (kill target, or the healer's patient).
  //   b.see   : in sight this think            b.blind : out of sight AND we have noticed (reaction delay)
  //   b.blkT  : when sight was lost            b.blkO  : pillar in the way (-1 = terrain)
  //   b.lsX.. : where / how fast it was going when last seen
  function track(b, unit, ref) {
    var see;
    if (b.sRef !== ref) { b.sRef = ref; b.blkT = -1; b.dig = false; b.lostN = 0; b.seenT = b.now; b.blind = false; b.ccId = -1; }
    see = canSee(unit, ref);
    if (see) {
      b.lsX = ref.x; b.lsY = ref.y; b.lsVX = vx(ref); b.lsVY = vy(ref); b.lsT = b.now;
      if (b.blkT >= 0) { b.blkT = -1; b.seenT = b.now; }
      else if (b.now - b.seenT > 4) b.lostN = 0;
      b.blind = false;
    } else {
      if (b.blkT < 0) {
        b.blkT = b.now; b.lostN++;
        b.losAt = b.now + b.react * (0.3 + 0.9 * Math.random()) - b.tick * 0.5;   // Recruits take a moment to notice
      }
      b.blind = b.now >= b.losAt;
      b.blkO = blockerOf(unit.x, unit.y, ref.x, ref.y);
    }
    b.see = see;
    return see;
  }
  // is `ref` using pillar #oi as cover (standing close behind it)?
  function hugging(ref, oi) {
    var o = oi >= 0 && G.OBSTACLES ? G.OBSTACLES[oi] : null;
    return !!o && dist2(ref.x, ref.y, o.x, o.y) < o.r + 125;
  }
  function nearPillar(u) {
    var obs = G.OBSTACLES, i, best = -1, bd = 1e9, d;
    for (i = 0; obs && i < obs.length; i++) { d = dist2(u.x, u.y, obs[i].x, obs[i].y) - obs[i].r; if (d < bd) { bd = d; best = i; } }
    return bd < 125 ? best : -1;
  }
  // Which way round the blocking pillar?  Take the side the target is heading for (so a target that keeps
  // circling runs into us) and stay committed unless the other way becomes clearly shorter.
  function cutCorner(b, unit, ref) {
    var oi = b.blkO, o, lead, px, py, dl, sgn, stale;
    if (oi < 0 || !G.OBSTACLES) return;
    o = G.OBSTACLES[oi];
    if (!o) return;
    lead = 0.2 + 0.5 * (1 - Math.min(1, b.mistake * 2.5));
    stale = b.mistake >= 0.3 && b.now - b.lsT < 2;            // Recruits go by what they last saw
    px = ref.x + (stale ? b.lsVX : vx(ref)) * lead; py = ref.y + (stale ? b.lsVY : vy(ref)) * lead;
    dl = Math.atan2(py - o.y, px - o.x) - Math.atan2(unit.y - o.y, unit.x - o.x);
    while (dl > Math.PI) dl -= 6.2831853; while (dl < -Math.PI) dl += 6.2831853;
    sgn = dl >= 0 ? 1 : -1;
    if (b.ccId === oi && b.now < b.ccT && sgn !== b.ccSide && Math.abs(dl) > 1.9) sgn = b.ccSide;
    if (b.ccId !== oi || sgn !== b.ccSide) { b.ccId = oi; b.ccSide = sgn; }
    b.ccT = b.now + 1.1;
    b.avId = oi; b.avSide = -sgn; b.avT = b.now + 0.6;       // steer(): tangent side -s turns us the +s way round
  }
  // will `t` still be in sight when a cast of `ct` seconds lets go?  (it is in sight now)
  function steady(b, unit, t, ct) {
    var v = velOf(t), k;
    if (!v || b.mistake >= 0.3) return true;
    if (v.vx * v.vx + v.vy * v.vy < 1600) return true;
    k = ct * 0.75;
    return losPad(unit.x, unit.y, t.x + v.vx * k, t.y + v.vy * k, -4);
  }
  // Ranged positioning with the sight state folded in.  Normally: score spots and walk to the best (pickSpot).
  // When the target keeps slipping round a pillar a spot at range never holds, so run it down instead: on the
  // inside lane we turn faster than it does, and up close the pillar hides far less.
  function engage(b, unit, ref, lo, hi, losW, hideW) {
    var see = track(b, unit, ref), t, hug, tight;
    if (hideW > 0 || rooted(unit) || (thr && thr !== ref && thrD < 240) || hardCC(ref) || rooted(ref)) b.dig = false;   // (a pinned target: a spot will hold)
    else if (!see) {
      t = b.now - b.blkT;
      hug = hugging(ref, b.blkO);
      if (b.blind && ((hug && (b.lostN >= 2 || speedOf2(ref) > 40) && t > b.react * 0.5) || t > 1.5 + b.react * 1.5)) b.dig = true;
    } else if (b.dig && (nearPillar(ref) < 0 || (b.now - b.seenT > 2.2 && speedOf2(ref) < 40) || b.now - b.seenT > 6)) b.dig = false;   // it left cover / stopped dancing
    if (b.dig) {
      if (!see) cutCorner(b, unit, ref);
      tight = MELEE_CLS[ref.cls] ? 135 : 64;        // right on its heels: the closer we are, the further it must run to hide again
      setChase(b, ref, see ? tight : 40);
      b.urgent = false;
      return;
    }
    if (b.lostN >= 2 && thr !== ref && nearPillar(ref) >= 0) { lo = Math.min(lo, MELEE_CLS[ref.cls] ? 210 : 150); hi = Math.min(hi, 360); }   // stay close: less pillar to hide behind
    S_lead = b.mistake < 0.3;
    pickSpot(b, unit, ref, lo, hi, losW, hideW, false);
    S_lead = false;
  }
  function speedOf2(u) { var v = VEL[u.id]; return v ? Math.sqrt(v.vx * v.vx + v.vy * v.vy) : 0; }
  // Break an enemy caster's sight while it is casting at us (Gladiator / Champion bots only): crowd control
  // always, damage only when we are low.  Returns true while we are ducking; the spot is in b.jx / b.jy.
  function juke(b, unit) {
    var i, j, e, c, rem, obs = G.OBSTACLES, o, nx, ny, L, sx, sy, tp, x, y, dd, sp, cls, best = 1e9, bx = 0, by = 0, br = 0, bc = null, p;
    if (b.mistake >= 0.3 || !obs) return false;
    if (b.now < b.jukeT) return true;
    if (b.now < b.jukeCd || rooted(unit) || nER === 0) return false;
    p = hpP(unit);
    cls = G.CLASSES[unit.cls]; sp = (cls ? cls.speed : 222) * ((unit.ccs && typeof unit.ccs.slow === 'number') ? unit.ccs.slow : 1);
    for (i = 0; i < nER; i++) {
      e = ER[i]; c = e.cast;
      if (!c || c.target !== unit || !CAST_VALUE[c.ab] || c.ab === 'mending_light') continue;
      if (c.ab !== 'stasis_prism' && c.ab !== 'terrify' && c.ab !== 'slumberspore' && p > (unit.cls === 'lightwarden' ? 0.55 : 0.4)) continue;
      rem = c.dur - c.t;
      if (rem < 0.25) continue;
      for (j = 0; j < obs.length; j++) {
        o = obs[j];
        nx = o.x - e.x; ny = o.y - e.y; L = Math.sqrt(nx * nx + ny * ny) || 1; nx /= L; ny /= L;
        sx = o.x + nx * (o.r + UR + 12); sy = o.y + ny * (o.r + UR + 12);
        tp = (unit.x - sx) * nx + (unit.y - sy) * ny;
        if (tp < 0) tp = 0; else if (tp > 240) tp = 240;
        x = sx + nx * tp; y = sy + ny * tp;
        if (!G.inArena(x, y, 30)) continue;
        dd = dist2(unit.x, unit.y, x, y);
        if (dd / sp < rem - 0.15 && dd < best) { best = dd; bx = x; by = y; br = rem; bc = c; }
      }
    }
    if (!bc || !gate(b, 'juke', bc, 1 - b.mistake * 2, 3)) return false;
    b.jx = bx; b.jy = by; b.jukeT = b.now + br + 0.2; b.jukeCd = b.now + 5;
    return true;
  }

  function aura(u, id) {
    var a = u.auras, i;
    if (!a) return null;
    for (i = 0; i < a.length; i++) if (a[i].id === id) return a[i];
    return null;
  }
  // longest remaining damage-breakable CC (stasis prism / amber / blind / terrified) on u
  function breakableT(u) {
    var a = u.auras, i, d, t = 0;
    if (!a) return 0;
    for (i = 0; i < a.length; i++) {
      d = G.AURAS[a[i].id];
      if (d && d.breakOnDamage && d.cc && a[i].t > t) t = a[i].t;
    }
    return t;
  }
  // longest remaining stun / incap / fear on u
  function ccT(u) {
    var a = u.auras, i, c, t = 0;
    if (!a) return 0;
    for (i = 0; i < a.length; i++) {
      c = a[i].cc;
      if ((c === 'stun' || c === 'incap' || c === 'fear') && a[i].t > t) t = a[i].t;
    }
    return t;
  }
  function ccAura(u) {
    var a = u.auras, i, c, best = null;
    if (!a) return null;
    for (i = 0; i < a.length; i++) {
      c = a[i].cc;
      if ((c === 'stun' || c === 'incap' || c === 'fear') && (!best || a[i].t > best.t)) best = a[i];
    }
    return best;
  }
  function dotT(u) {   // longest remaining damage-over-time on u (DoT ticks do NOT break breakable CC; they do reveal stealth plans)
    var a = u.auras, i, d, t = 0;
    if (!a) return 0;
    for (i = 0; i < a.length; i++) {
      d = G.AURAS[a[i].id];
      if (d && d.dot && a[i].t > t) t = a[i].t;
    }
    return t;
  }
  function rootT(u) {
    var a = u.auras, i, t = 0;
    if (!a) return 0;
    for (i = 0; i < a.length; i++) if (a[i].cc === 'root' && a[i].t > t) t = a[i].t;
    return t;
  }
  // seconds until melee `m` (currently d away) can be in striking range of us
  function timeToReach(m, d) {
    var c = G.CLASSES[m.cls], sp = (c ? c.speed : 230) * ((m.ccs && typeof m.ccs.slow === 'number') ? m.ccs.slow : 1);
    var hold = Math.max(ccT(m), rootT(m));
    return hold + Math.max(0, d - MELEE_RANGE - 5) / (sp > 20 ? sp : 20);
  }
  // may we plant our feet for a cast of `ct` seconds?  If the melee on us cannot be kited there is no point running.
  function slowT(u) {
    var a = u.auras, i, d, t = 0;
    if (!a) return 0;
    for (i = 0; i < a.length; i++) { d = G.AURAS[a[i].id]; if (d && d.speed && d.speed < 1 && a[i].t > t) t = a[i].t; }
    return t;
  }
  // may we plant our feet for a cast of `ct` seconds?  Kite only when kiting actually buys the cast:
  // if the melee on us cannot be outrun (or its slow runs out first) we just stand and trade.
  function safeToCast(b, unit, ct) {
    var mc, my, his, gain, need, tr;
    if (b.now < b.stepT) return false;
    if (!thr || !kiteable(thr)) return true;
    if (timeToReach(thr, thrD) > ct + 0.1) return true;
    if (hardCC(thr) || rooted(thr)) return false;                 // it is pinned: walk out of reach first
    mc = G.CLASSES[unit.cls]; my = (mc ? mc.speed : 222) * ((unit.ccs && typeof unit.ccs.slow === 'number') ? unit.ccs.slow : 1);
    mc = G.CLASSES[thr.cls]; his = (mc ? mc.speed : 232) * thr.ccs.slow;
    gain = my - his;
    if (rooted(unit) || gain < 30) return true;
    need = MELEE_RANGE + 5 + his * (ct + 0.1);
    tr = (need - thrD) / gain;
    return slowT(thr) < tr + ct * 0.5;
  }
  function hardCC(u) { var c = u.ccs; return !!c && !!(c.stun || c.incap || c.fear); }
  function rooted(u) { return !!u.ccs && !!u.ccs.root; }
  function slowed(u) { var c = u.ccs; return !!c && typeof c.slow === 'number' && c.slow < 0.95; }
  function kiteable(u) { return hardCC(u) || rooted(u) || slowed(u); }
  function dmgMul(u) {
    var a = u.auras, i, d, m = 1;
    if (!a) return 1;
    for (i = 0; i < a.length; i++) { d = G.AURAS[a[i].id]; if (d && d.dmgTaken) m *= d.dmgTaken; }
    return m > 0.05 ? m : 0.05;
  }
  function dr(u, cat) {
    var c = G.Combat;
    if (c && c.drCount) return c.drCount(u, cat) || 0;
    return (u.dr && u.dr[cat] && u.dr[cat].t > 0) ? Math.min(3, u.dr[cat].n) : 0;
  }
  function ccImmune(u) { return !!aura(u, 'unbound'); }
  function cdOf(u, id) { return (u.cds && u.cds[id]) || 0; }
  function ready(u, id) {
    var ab = G.ABILITIES[id];
    return !!ab && cdOf(u, id) <= 0 && u.res >= ab.cost;
  }
  function speedOf(u) { var vx = u.vx || 0, vy = u.vy || 0; return Math.sqrt(vx * vx + vy * vy); }

  /* ---------- reaction gate: one roll + one delay per trigger instance ---------- */
  function mkGate() { return { inst: null, at: 0, ok: false, exp: 0 }; }
  function gate(b, key, inst, p, ttl) {
    var g = b.g[key];
    if (!g) g = b.g[key] = mkGate();
    if (g.inst !== inst || b.now > g.exp) {
      g.inst = inst;
      g.ok = Math.random() < p;
      g.at = b.now + b.react * (0.55 + 0.6 * Math.random());
      g.exp = b.now + (ttl || 4);
    }
    return g.ok && b.now >= g.at;
  }

  /* ---------- casting ---------- */
  function halt(b, unit) { b.sx = 0; b.sy = 0; unit.move.x = 0; unit.move.y = 0; }
  function cast(b, unit, id, target, point) {
    var c = G.Combat, ab = G.ABILITIES[id], r;
    if (!c || !ab) return false;
    if (cdOf(unit, id) > 0 || unit.res < ab.cost) return false;
    if (!ab.offGcd && unit.gcd > 0) return false;
    if (ab.cast > 0 && curJuke) return false;                                   // ducking a cast: do not plant
    r = c.canCast(unit, id, target, point);
    if (r) { b.lastFail = r; return false; }
    // never plant for a cast the target is about to walk out of
    if (ab.cast > 0 && target && target !== unit && !steady(b, unit, target, ab.cast)) { b.lastFail = 'los'; return false; }
    if (ab.cast > 0) halt(b, unit);
    r = c.cast(unit, id, target, point);
    if (r) { b.lastFail = r; return false; }
    if (ab.cast > 0) { b.holdT = b.now + 0.25; b.mode = 0; b.cBlk = -1; }
    else if (ab.offGcd) nSee = 0;                                               // we may have moved (charge / blink)
    return true;
  }

  /* ---------- per-think battlefield scan ---------- */
  function scan(unit, state) {
    var us = state.units, i, u, d, cc, w, s;
    nE = 0; nA = 0; nTH = 0; nER = 0; attackers = 0; thr = null; thrD = 1e9; nSee = 0;
    if (!us) return;
    for (i = 0; i < us.length; i++) {
      u = us[i];
      if (!u || !u.alive || u.hp <= 0) continue;
      if (u.team === unit.team) { A[nA++] = u; continue; }
      if (!vis(unit, u)) continue;
      E[nE++] = u;
      d = dist(unit, u);
      if (u.target === unit) attackers++;
      cc = hardCC(u);
      if (MELEE_CLS[u.cls]) {
        if (u.target === unit || d < 220) {
          if (cc || rooted(u) || slowed(u)) { w = 1; s = 360; }
          else if (d > 220) { w = 0.7; s = 320; }
          else { w = 0.25; s = 200; }
          TH[nTH] = u; THW[nTH] = w; THS[nTH] = s; nTH++;
          if (!cc && d < thrD) { thr = u; thrD = d; }
        }
      } else {
        TH[nTH] = u; THW[nTH] = 0.35; THS[nTH] = 240; nTH++;   // stay out of shackle / blind radius
        if (!cc) ER[nER++] = u;
      }
    }
  }
  function focused(b, unit) {
    return attackers > 0 ? b.pressure > unit.maxHp * 0.03 : b.pressure > unit.maxHp * 0.08;
  }
  function alliedHealer(unit) {
    var i;
    for (i = 0; i < nA; i++) if (A[i] !== unit && A[i].cls === 'lightwarden') return A[i];
    return null;
  }
  // any enemy sitting in a breakable CC inside radius r of (x,y)?  (don't AoE it)
  function breakableNear(x, y, r) {
    var i;
    for (i = 0; i < nE; i++) if (breakableT(E[i]) > 0.4 && dist2(x, y, E[i].x, E[i].y) < r) return true;
    return false;
  }
  function nearAlt(unit, exclude) {   // another hittable enemy inside melee range
    var i, e, d, best = null, bd = MELEE_RANGE - 4;
    for (i = 0; i < nE; i++) {
      e = E[i];
      if (e === exclude || breakableT(e) > 0) continue;
      d = dist(unit, e);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  /* ---------- team focus ---------- */
  function evalFocus(td, unit, now) {
    var i, j, e, s, cx = 0, cy = 0, best = null, bs = 1e12, cc = null, cs = 1e12, K = td.K, bt, ptgt = null;
    td.evalT = now; td.nE = nE;
    if (nE === 0) { td.K = null; td.cc = null; return; }
    for (i = 0; i < nA; i++) { cx += A[i].x; cy += A[i].y; if (A[i].isPlayer && A[i].target && A[i].target.team !== unit.team) ptgt = A[i].target; }
    if (nA > 0) { cx /= nA; cy /= nA; }
    if (K && (!valid(unit, K) || K.team === unit.team)) K = td.K = null;
    // commit to the current kill target for a while unless it got encased
    if (!(K && now - td.kSince < 2.5 && breakableT(K) <= 0.8)) {
      for (i = 0; i < nE; i++) {
        e = E[i];
        s = (e.hp + (e.absorb || 0)) / dmgMul(e) + dist2(cx, cy, e.x, e.y) * 2.5;
        for (j = 0; j < nA; j++) {     // hiding from our casters makes a worse kill target, but not a forgotten one
          if (!MELEE_CLS[A[j].cls] && A[j].cls !== 'lightwarden' && !losPad(A[j].x, A[j].y, e.x, e.y, 0)) s += 220;
        }
        if (e.cls === 'lightwarden') s *= 0.82;
        else if (e.cls === 'blightcaller') s *= 0.9;   // squishy caster whose damage keeps ticking while it lives
        if (hpP(e) < 0.35) s *= 0.7;
        bt = breakableT(e);
        if (bt > 0.8) s = s * 2.2 + 3000;
        if (e === K) s *= 0.78;
        if (e === ptgt) s *= 0.6;       // assist the human player's target
        if (s < bs) { bs = s; best = e; }
      }
      if (best !== K) { td.K = best; td.kSince = now; }
      K = td.K;
    }
    for (i = 0; i < nE; i++) {
      e = E[i];
      if (e === K) continue;
      s = (e.cls === 'lightwarden' ? 0 : (e.cls === 'grovekeeper' ? 8.5 : 10)) + dr(e, 'incap') * 4 + hpP(e);
      if (s < cs) { cs = s; cc = e; }
    }
    td.cc = cc;
  }
  // the kill target, or null while it sits in a breakable CC with more than `win` seconds left
  function attackTarget(unit, td, win) {
    var K = td.K;
    if (!valid(unit, K)) return null;
    if (breakableT(K) > win && !curSloppy) return null;   // hold fire
    return K;
  }

  /* ---------- interrupts ---------- */
  function tryInterrupt(b, unit, id, range) {
    var i, e, c, v, best = null, bv = 0, d, t, c2 = G.Combat, r;
    if (cdOf(unit, id) > 0 || nE === 0) return false;
    for (i = 0; i < nE; i++) {
      e = E[i]; c = e.cast;
      if (!c) continue;
      v = CAST_VALUE[c.ab];
      if (!v) continue;
      if (c.dur - c.t < 0.08) continue;
      d = dist(unit, e);
      if (d > range) continue;
      if (c.ab === 'mending_light') { t = c.target; if (t && t.alive && hpP(t) < 0.5) v = 1; else if (t && hpP(t) > 0.9) v = 0.6; }
      if (v > bv) { bv = v; best = e; }
    }
    if (!best) return false;
    if (!gate(b, 'int', best.cast, bv * (1 - b.mistake), 3)) return false;
    if (range > MELEE_RANGE + 10 && !canSee(unit, best)) return false;
    if (cast(b, unit, id, best)) return true;
    // our own cast is in the way of a high-value interrupt: drop it
    if (unit.cast && bv >= 0.9 && c2 && c2.stopCast) {
      r = c2.canCast(unit, id, best);
      if (r === 'casting') { c2.stopCast(unit); return cast(b, unit, id, best); }
    }
    return false;
  }

  /* ---------- Unbound (CC break) ---------- */
  function thinkUnbound(b, unit, td) {
    var ca = ccAura(unit), want = false, i, a, K = td.K, p = hpP(unit);
    if (!ca || ca.t < 1.2 || cdOf(unit, 'unbound') > 0) return;
    if (p < 0.5 && (attackers > 0 || b.pressure > unit.maxHp * 0.04)) want = true;
    if (!want && unit.cls === 'lightwarden') {
      for (i = 0; i < nA; i++) { a = A[i]; if (a !== unit && hpP(a) < 0.4) { want = true; break; } }
    }
    if (!want && unit.cls !== 'lightwarden' && valid(unit, K) && hpP(K) < 0.25 && ca.t > 1.8) want = true;
    if (!want && ca.t > 3 && p < 0.7 && attackers > 0 && b.pressure > unit.maxHp * 0.1) want = true;
    if (!want) return;
    if (gate(b, 'unb', ca, 1 - b.mistake, 6)) cast(b, unit, 'unbound', unit);
  }

  /* ---------- steering ---------- */
  function setChase(b, u, d) { b.mode = 1; b.mt = u; b.md = d; }
  function setSpot(b, x, y) { b.mode = 2; b.gx = x; b.gy = y; }

  function steer(b, unit, gx, gy, arrive) {
    var px = unit.x, py = unit.y, dx = gx - px, dy = gy - py, len = Math.sqrt(dx * dx + dy * dy);
    var ux, uy, obs = G.OBSTACLES, i, o, n, zs, bestT = 1e9, bx = 0, by = 0, bR = 0, bId = -1;
    var cx, cy, R, ax, ay, L2, t, perp2, L, a, cs, sn, s, kx, ky, nx, ny, dot, k, gd;
    if (len < arrive) { OX = 0; OY = 0; return; }
    if (G.map.cliffs && G.navStep) {                        // ledges and pits: head for the next point of a walkable route
      var wp = G.navStep(px, py, unit.gz, gx, gy, (b.mode === 1 && b.mt && b.mt.alive) ? b.mt.gz : null, curState ? G.navMask(curState.dev, curState.time) : null);
      if (wp && wp.via) { gx = wp.x; gy = wp.y; dx = gx - px; dy = gy - py; len = Math.sqrt(dx * dx + dy * dy) || 1; }
    }
    ux = dx / len; uy = dy / len;
    n = obs ? obs.length : 0;
    zs = (b.avoidTraps && curZones) ? curZones : null;
    k = n + (zs ? zs.length : 0);
    for (i = 0; i < k; i++) {
      if (i < n) { o = obs[i]; cx = o.x; cy = o.y; R = o.r + UR + 9; }
      else {
        o = zs[i - n];
        if (!o || o.team === unit.team) continue;
        cx = o.x; cy = o.y; R = (o.r || 60) + UR + 6;
      }
      ax = cx - px; ay = cy - py; L2 = ax * ax + ay * ay;
      gd = dist2(gx, gy, cx, cy);
      if (gd < R) R = Math.max(gd - 2, (o.r || 40) + UR + 1);   // goal hugs the obstacle: shrink the margin
      t = ax * ux + ay * uy;
      if (L2 > R * R) {
        if (t <= 0 || t >= len) continue;
        perp2 = L2 - t * t;
        if (perp2 >= R * R) continue;
      } else t = 0;
      if (t < bestT) { bestT = t; bx = ax; by = ay; bR = R; bId = i; }
    }
    if (bId >= 0) {
      L = Math.sqrt(bx * bx + by * by) || 1;
      kx = bx / L; ky = by / L;
      s = (kx * uy - ky * ux) >= 0 ? 1 : -1;
      if (b.avId === bId && b.now < b.avT) s = b.avSide;
      else { b.avId = bId; b.avSide = s; b.avT = b.now + 0.7; }
      if (L <= bR + 1) {            // touching / inside: slide along the tangent, slightly outward
        ux = -kx * 0.35 - s * ky; uy = -ky * 0.35 + s * kx;
      } else {
        a = Math.sqrt(L * L - bR * bR); cs = a / L; sn = bR / L;
        ux = kx * cs - s * ky * sn; uy = s * kx * sn + ky * cs;
      }
      len = Math.sqrt(ux * ux + uy * uy) || 1; ux /= len; uy /= len;
    }
    // stay inside the arena ellipse: slide along the wall
    if (!G.inArena(px + ux * 34, py + uy * 34, 24)) {
      if (G.ARENA.square) { nx = Math.abs(px) > G.ARENA.rx - 70 ? px : 0; ny = Math.abs(py) > G.ARENA.ry - 70 ? py : 0; if (!nx && !ny) { nx = px; ny = py; } }
      else { nx = px / (G.ARENA.rx * G.ARENA.rx); ny = py / (G.ARENA.ry * G.ARENA.ry); }
      L = Math.sqrt(nx * nx + ny * ny) || 1; nx /= L; ny /= L;
      dot = ux * nx + uy * ny;
      if (dot > 0) { ux -= nx * dot; uy -= ny * dot; }
      if (!G.inArena(px, py, 22)) { ux -= nx * 0.6; uy -= ny * 0.6; }
      len = Math.sqrt(ux * ux + uy * uy);
      if (len < 0.05) { ux = -nx; uy = -ny; } else { ux /= len; uy /= len; }
    }
    OX = ux; OY = uy;
  }

  /* ---------- spot scoring for ranged units / healers ---------- */
  function evalSpot(unit, x, y) {
    var s = 0, obs = G.OBSTACLES, i, o, d, a, zs = curZones, seen = false;
    if (!G.inArena(x, y, 36)) return -1e6;
    for (i = 0; obs && i < obs.length; i++) {
      o = obs[i];
      if (dist2(x, y, o.x, o.y) < o.r + UR + 10) return -1e6;
    }
    if (zs && S_traps) {
      for (i = 0; i < zs.length; i++) {
        o = zs[i];
        if (o && o.team !== unit.team && dist2(x, y, o.x, o.y) < (o.r || 60) + 34) s -= 400;
      }
    }
    if (!G.inArena(x, y, 100)) s -= 45;
    if (S_ref) {
      d = dist2(x, y, S_ref.x, S_ref.y);
      if (d > S_hi) s -= (d - S_hi) * 1.3; else if (d < S_lo) s -= (S_lo - d) * 0.5;
      if (!losPad(x, y, S_ref.x, S_ref.y, 8)) s -= S_losW;
      else { seen = true; if (S_lead && !losPad(x, y, S_px, S_py, 0)) s -= S_losW * 0.35; }   // it is about to step out of this line
    }
    for (i = 0; i < nA; i++) {
      a = A[i];
      if (a === unit) continue;
      d = dist2(x, y, a.x, a.y);
      if (d < 70) s -= 35;
      if (S_healer && a !== S_ref) {
        if (d > 580) s -= (d - 580) * 0.6;
        if (!losPad(x, y, a.x, a.y, 8)) s -= 110; else seen = true;
      }
    }
    if (S_healer && !seen) s -= 240;                    // a healer that sees nobody is useless
    if (S_myHealer) {                                   // stay where our own healer can reach us
      d = dist2(x, y, S_myHealer.x, S_myHealer.y);
      if (d > 600) s -= (d - 600) * 0.3;
      if (!losPad(x, y, S_myHealer.x, S_myHealer.y, 4)) s -= 45;
    }
    for (i = 0; i < nTH; i++) {
      d = dist2(x, y, TH[i].x, TH[i].y);
      if (d < THS[i]) s -= (THS[i] - d) * THW[i];
    }
    if (S_hideW > 0) {
      for (i = 0; i < nER; i++) {
        if (ER[i] !== S_ref && losPad(x, y, ER[i].x, ER[i].y, -8)) s -= S_hideW;
      }
    }
    return s - dist2(x, y, unit.x, unit.y) * 0.25;
  }

  // choose where to stand. ref = unit we need range + LoS to; [lo,hi] = distance band to it.
  function cand(unit, x, y, bonus) {
    var s = evalSpot(unit, x, y);
    if (s < -1e5) return;
    s += bonus + (Math.random() - 0.5) * S_noise;
    if (x !== unit.x || y !== unit.y) { if (!losPad(unit.x, unit.y, x, y, UR)) s -= 40; }   // the walk there bends round a pillar
    if (s > C_best) { C_best = s; C_x = x; C_y = y; }
  }
  function pickSpot(b, unit, ref, lo, hi, losW, hideW, healer) {
    var cur, best, bx = unit.x, by = unit.y, s, i, k, ang, r, x, y, d, dx, dy, mid, obs, o, e, L, moving, hid;
    var wander = -1;
    S_ref = ref; S_lo = lo; S_hi = hi; S_losW = losW; S_hideW = hideW; S_healer = healer; S_traps = b.avoidTraps;
    S_noise = 70 * b.mistake;                             // weaker bots judge spots less exactly
    S_myHealer = (!healer && ref && ref.team !== unit.team) ? alliedHealer(unit) : null;
    if (ref && S_lead) { S_px = ref.x + vx(ref) * 0.45; S_py = ref.y + vy(ref) * 0.45; if (speedOf2(ref) < 40) S_lead = false; }
    else S_lead = false;
    hid = !!ref && !canSee(unit, ref);
    cur = evalSpot(unit, unit.x, unit.y);
    best = cur + 22;
    moving = b.mode === 2 && dist2(unit.x, unit.y, b.gx, b.gy) > 14;
    if (moving) {
      s = evalSpot(unit, b.gx, b.gy) + 32;
      if (s > best) { best = s; bx = b.gx; by = b.gy; }
    }
    if (b.now > b.wanderT) {
      b.wanderT = b.now + 1.6 + Math.random() * 2.2;
      wander = (Math.random() * 8) | 0;
    }
    b.ringPh += 0.37;
    for (k = 0; k < 16; k++) {
      ang = b.ringPh + (k & 7) * 0.7853981634;
      r = k < 8 ? 110 : 250;
      x = unit.x + Math.cos(ang) * r; y = unit.y + Math.sin(ang) * r;
      s = evalSpot(unit, x, y);
      if (k === wander) s += 58;
      if (s > best) { best = s; bx = x; by = y; }
    }
    if (ref) {
      // direct approach point and two flanks on the range band
      dx = unit.x - ref.x; dy = unit.y - ref.y; d = Math.sqrt(dx * dx + dy * dy) || 1;
      mid = Math.max(lo, hi - 70);
      ang = Math.atan2(dy, dx);
      for (k = -1; k <= 1; k++) {
        x = ref.x + Math.cos(ang + k * 0.6) * mid; y = ref.y + Math.sin(ang + k * 0.6) * mid;
        s = evalSpot(unit, x, y);
        if (s > best) { best = s; bx = x; by = y; }
      }
      if (hid) {
        // out of sight: widen the search to a fan of firing positions round the target (two radii), nearest first
        C_best = best; C_x = bx; C_y = by;
        r = Math.max(170, Math.min(mid, d * 0.6));
        for (k = 1; k <= 4; k++) {
          L = k * 0.5 + (k > 2 ? 0.2 : 0);
          cand(unit, ref.x + Math.cos(ang + L) * mid, ref.y + Math.sin(ang + L) * mid, 0);
          cand(unit, ref.x + Math.cos(ang - L) * mid, ref.y + Math.sin(ang - L) * mid, 0);
          if (k <= 3) {
            cand(unit, ref.x + Math.cos(ang + L * 1.2) * r, ref.y + Math.sin(ang + L * 1.2) * r, 0);
            cand(unit, ref.x + Math.cos(ang - L * 1.2) * r, ref.y + Math.sin(ang - L * 1.2) * r, 0);
          }
        }
        best = C_best; bx = C_x; by = C_y;
      }
    }
    if (hideW > 0 && nER > 0) {
      obs = G.OBSTACLES;
      for (k = 0; k < (nER < 2 ? nER : 2); k++) {
        e = ER[k];
        for (i = 0; obs && i < obs.length; i++) {
          o = obs[i];
          dx = o.x - e.x; dy = o.y - e.y; L = Math.sqrt(dx * dx + dy * dy) || 1;
          x = o.x + dx / L * (o.r + UR + 26); y = o.y + dy / L * (o.r + UR + 26);
          s = evalSpot(unit, x, y);
          if (s > best) { best = s; bx = x; by = y; }
        }
      }
    }
    b.urgent = best - cur > 80;
    setSpot(b, bx, by);
  }

  // best direction for a blink of length `len` (phase step). Result in BX,BY; returns false if none.
  function escapeDir(unit, len, from, K) {
    var k, ang, x, y, s, best = -1e9, i, o, obs = G.OBSTACLES, ok, zs = curZones, base;
    base = from ? Math.atan2(unit.y - from.y, unit.x - from.x) : 0;
    for (k = 0; k < 12; k++) {
      ang = base + k * 0.5235987756;
      x = unit.x + Math.cos(ang) * len; y = unit.y + Math.sin(ang) * len;
      if (!G.inArena(x, y, 40)) continue;
      ok = true;
      for (i = 0; obs && i < obs.length; i++) { o = obs[i]; if (dist2(x, y, o.x, o.y) < o.r + UR + 14) { ok = false; break; } }
      if (!ok) continue;
      s = 0;
      for (i = 0; i < nTH; i++) s += Math.min(480, dist2(x, y, TH[i].x, TH[i].y)) * THW[i];
      if (K && losPad(x, y, K.x, K.y, 6)) s += 110;
      if (K && dist2(x, y, K.x, K.y) > 620) s -= 120;
      if (losPad(unit.x, unit.y, x, y, UR)) s += 70;
      if (zs) for (i = 0; i < zs.length; i++) { o = zs[i]; if (o && o.team !== unit.team && dist2(x, y, o.x, o.y) < (o.r || 60) + 40) s -= 400; }
      if (s > best) { best = s; BX = Math.cos(ang); BY = Math.sin(ang); }
    }
    return best > -1e8;
  }

  var PATROL = [[0.2, 0], [-0.55, -0.1], [-0.8, 0.5], [-0.15, 0.7], [0.5, 0.55], [0.55, -0.6], [-0.3, -0.7]];
  function rally(b, unit) {
    var sx = unit.team === 0 ? -1 : 1, w, x, y;
    if (b.noEnemyT < 3) { setSpot(b, sx * 150 + b.rx, b.ry); return; }
    // nobody to fight (everyone left is stealthed): sweep the arena looking for them
    w = PATROL[b.patI % PATROL.length];
    x = sx * w[0] * (G.ARENA.rx - 120) + b.rx * 0.5; y = w[1] * (G.ARENA.ry - 80) * b.orbDir + b.ry * 0.2;
    if (dist2(unit.x, unit.y, x, y) < 60) b.patI++;
    setSpot(b, x, y);
  }

  /* =====================================================================================
     VANGUARD
     ===================================================================================== */
  function thinkVanguard(b, unit, td, hes) {
    var K = td.K, tgt = attackTarget(unit, td, 0.45), hit = tgt, d, alt, sdr, cct, wound, low, n, i, e, p = hpP(unit);
    b.win = 0.45;
    var chaseU = valid(unit, K) ? K : null;

    if (p < 0.5 && focused(b, unit) && cdOf(unit, 'iron_resolve') <= 0 && gate(b, 'def', 1, 1 - b.mistake, 3)) cast(b, unit, 'iron_resolve', unit);
    tryInterrupt(b, unit, 'skullcrack', MELEE_RANGE);

    d = hit ? dist(unit, hit) : 1e9;
    if (!hit || d > 240 || (rooted(unit) && d > MELEE_RANGE)) {
      alt = nearAlt(unit, K);
      if (alt) { hit = alt; d = dist(unit, alt); }
    }
    unit.target = hit || null;
    if (!chaseU) { rally(b, unit); return; }

    if (hit) {
      // Bull Rush: engage / reconnect / stop a cast we cannot reach
      if (hit === tgt && d >= 135 && d <= 560 && cdOf(unit, 'bull_rush') <= 0) {
        sdr = dr(hit, 'stun'); cct = ccT(hit);
        if (!(cct > 1 && d < 260) && (d > 200 || (sdr < 2 && cct < 0.3)) && canSee(unit, hit)) {
          if (cast(b, unit, 'bull_rush', hit)) d = dist(unit, hit);
        }
      }
      if (unit.gcd <= 0 && !hes && d <= MELEE_RANGE + 25) {
        low = hpP(hit) < 0.3;
        wound = aura(hit, 'deep_wound');
        if (low && cast(b, unit, 'executioners_arc', hit)) { /* finisher */ }
        else if ((!wound || wound.t < 1.3) && cast(b, unit, 'rending_blow', hit)) { /* bleed up */ }
        else {
          n = 0;
          for (i = 0; i < nE; i++) { e = E[i]; if (dist(unit, e) < 116) n++; }
          if (ready(unit, 'crippling_sweep') && n > 0 && d < 116 && !breakableNear(unit.x, unit.y, 140) &&
              (n >= 2 || (!slowed(hit) && (!MELEE_CLS[hit.cls] || speedOf(hit) > 90 || unit.res >= 45))) &&
              cast(b, unit, 'crippling_sweep', unit)) { /* slow */ }
          else if (cast(b, unit, 'executioners_arc', hit)) { /* on cooldown */ }
          else if (unit.res >= 62) cast(b, unit, 'rending_blow', hit);
        }
      }
    }
    setChase(b, chaseU, hit === chaseU ? 66 : 86);
    if (!track(b, unit, chaseU) && b.blind) cutCorner(b, unit, chaseU);   // behind a pillar: take the side it is heading for
  }

  /* =====================================================================================
     SHADE
     ===================================================================================== */
  function thinkShade(b, unit, td, hes) {
    var K = td.K, tgt = attackTarget(unit, td, 0.45), d, p = hpP(unit), sdr, healer, hit, alt;
    b.win = 0.45;
    var chaseU = valid(unit, K) ? K : null;

    if (unit.stealth) {
      unit.target = null;               // never auto-attack out of stealth before the opener
      if (b.resetT > b.now && p < 0.6) {
        healer = alliedHealer(unit);
        pickSpot(b, unit, healer, 0, 260, healer ? 300 : 0, 0, false);
        return;
      }
      if (!chaseU) { rally(b, unit); return; }
      if (!tgt) { setChase(b, chaseU, 88); return; }
      d = dist(unit, tgt);
      if (d > 125 && d <= 505 && cdOf(unit, 'shadowstep') <= 0 && canSee(unit, tgt)) {
        if (cast(b, unit, 'shadowstep', tgt)) d = dist(unit, tgt);
      }
      if (d <= MELEE_RANGE - 4 && unit.gcd <= 0) {
        sdr = dr(tgt, 'stun');
        if (sdr < 2 && !hardCC(tgt) && !ccImmune(tgt) && cast(b, unit, 'nerve_strike', tgt)) unit.target = tgt;
        else if (cast(b, unit, 'viper_strike', tgt)) unit.target = tgt;
      }
      setChase(b, tgt, 60);
      if (!track(b, unit, tgt) && b.blind) cutCorner(b, unit, tgt);
      return;
    }

    // --- out of stealth ---
    if (p < 0.45 && focused(b, unit) && cdOf(unit, 'phantom_guard') <= 0 && gate(b, 'def', 1, 1 - b.mistake, 3)) cast(b, unit, 'phantom_guard', unit);
    tryInterrupt(b, unit, 'throat_jab', MELEE_RANGE);

    hit = tgt; d = hit ? dist(unit, hit) : 1e9;
    if (!hit || d > 240 || (rooted(unit) && d > MELEE_RANGE)) {
      alt = nearAlt(unit, K);
      if (alt) { hit = alt; d = dist(unit, alt); }
    }
    unit.target = hit || null;

    // Veil: drop focus when low and the guard is spent
    if (p < 0.3 && focused(b, unit) && !aura(unit, 'phantom_guard') && cdOf(unit, 'phantom_guard') > 0 &&
        cdOf(unit, 'veil') <= 0 && gate(b, 'veil', 1, 1 - b.mistake, 3)) {
      if (cast(b, unit, 'veil', unit)) {
        b.resetT = b.now + (alliedHealer(unit) ? 5 : 1.6);
        unit.target = null;
        return;
      }
    }
    if (!chaseU) { rally(b, unit); return; }

    if (hit) {
      sdr = dr(hit, 'stun');
      // Veil: re-open on the kill target when the stun is back
      if (hit === tgt && p > 0.3 && cdOf(unit, 'veil') <= 0 && cdOf(unit, 'nerve_strike') < 1 && sdr < 2 && unit.res >= 60 &&
          !hardCC(hit) && dotT(unit) <= 0 && d < 260 && gate(b, 'reopen', 1, 1 - b.mistake, 3)) {
        if (cast(b, unit, 'veil', unit)) { unit.target = null; b.resetT = 0; setChase(b, hit, 60); return; }
      }
      if (hit === tgt && d > 170 && d <= 505 && cdOf(unit, 'shadowstep') <= 0 && canSee(unit, hit)) {
        if (cast(b, unit, 'shadowstep', hit)) d = dist(unit, hit);
      }
      if (unit.gcd <= 0 && !hes && d <= MELEE_RANGE + 25) {
        if (sdr < 2 && !hardCC(hit) && !ccImmune(hit) && cast(b, unit, 'nerve_strike', hit)) { /* stun */ }
        else if (!(cdOf(unit, 'nerve_strike') < 1.2 && sdr < 2 && unit.res < 65)) cast(b, unit, 'viper_strike', hit);
      }
    }
    setChase(b, chaseU, hit === chaseU ? 62 : 86);
    if (!track(b, unit, chaseU) && b.blind) cutCorner(b, unit, chaseU);
  }

  /* =====================================================================================
     ARCANIST
     ===================================================================================== */
  function prismTarget(b, unit, td, solo) {
    var ct = solo ? td.K : td.cc, d;
    if (!valid(unit, ct) || ccImmune(ct)) return null;
    if (breakableT(ct) > 1.5 || ccT(ct) > 1.7) return null;      // already controlled: don't overlap
    if (dr(ct, 'incap') > (solo ? 0 : 1)) return null;
    d = dist(unit, ct);
    if (d > 590) return null;
    if (solo && (!MELEE_CLS[ct.cls] || (d < 180 && !rooted(ct)))) return null;   // 1v1: only to shake off a melee
    return ct;
  }
  function thinkArcanist(b, unit, td, hes) {
    var K = td.K, solo = td.nE <= 1, p = hpP(unit), d, ct, st, safe, hideW, ref, tgt;
    // our own prism on the only enemy is setup: re-open with a pre-cast once we have our distance
    b.win = (solo && valid(unit, K) && dist(unit, K) > 400) ? 99 : 1.85;
    tgt = attackTarget(unit, td, b.win);
    unit.target = tgt;
    tryInterrupt(b, unit, 'spell_rift', 640);

    // --- peel: root whoever is on top of us, then blink out ---
    if (thr && thrD < 150 && ready(unit, 'frost_shackle') && unit.gcd <= 0 && dr(thr, 'root') < 3 && !rooted(thr) && !ccImmune(thr) &&
        !breakableNear(unit.x, unit.y, 200) && gate(b, 'peel', 1, 1 - b.mistake, 2.5)) {
      cast(b, unit, 'frost_shackle', unit);
    }
    if (ready(unit, 'phase_step')) {
      st = false;
      if (thr && thrD < 135 && (rooted(thr) || cdOf(unit, 'frost_shackle') > 1.5 || p < 0.5)) st = true;
      else if (thr && thrD < 300 && (rooted(unit) || slowed(unit)) && (thrD > 150 || rooted(thr) || !ready(unit, 'frost_shackle'))) st = true;
      else if (p < 0.4 && focused(b, unit)) st = true;
      if (st && gate(b, 'blink', 1, 1 - b.mistake * 0.6, 2.5) && escapeDir(unit, 310, thr || (nER > 0 ? ER[0] : null), K)) {
        unit.move.x = BX; unit.move.y = BY;     // aim point AND movement direction both say where to blink
        if (cast(b, unit, 'phase_step', null, { x: unit.x + BX * 310, y: unit.y + BY * 310 })) { b.sx = BX; b.sy = BY; }
      }
    }

    hideW = (p < 0.35 && alliedHealer(unit)) ? 300 : 0;
    ref = valid(unit, K) ? K : null;
    if (!ref) { rally(b, unit); return; }
    engage(b, unit, ref, tgt ? 400 : 500, 590, 260, hideW);
    // a target dancing round a pillar: once we have run it down, shackle it so it cannot step out of the next cast
    if (b.dig && tgt === ref && dist(unit, ref) < 180 && unit.gcd <= 0 && ready(unit, 'frost_shackle') && dr(ref, 'root') < 2 && !rooted(ref) &&
        !hardCC(ref) && !ccImmune(ref) && !breakableNear(unit.x, unit.y, 200) && gate(b, 'pin', ref, 1 - b.mistake, 3)) {
      if (cast(b, unit, 'frost_shackle', unit)) return;
    }
    safe = safeToCast(b, unit, 1.6) && !(hideW > 0 && b.urgent);

    if (unit.gcd <= 0 && !hes) {
      // slow the melee chasing us, else the kill target
      if (thr && thrD < 330 && !slowed(thr) && breakableT(thr) <= 0 && ready(unit, 'glacial_spike') && canSee(unit, thr) && cast(b, unit, 'glacial_spike', thr)) return;
      ct = prismTarget(b, unit, td, solo);
      if (ct && safe && ready(unit, 'stasis_prism') && canSee(unit, ct) && gate(b, 'cc', ct, 1 - b.mistake, 5) && cast(b, unit, 'stasis_prism', ct)) return;
      if (tgt) {
        d = dist(unit, tgt);
        if (d <= 640 && canSee(unit, tgt)) {
          // (a shackled target cannot dodge: spend the root on Ember Lances, not on a slow it does not need)
          if (breakableT(tgt) <= 0 && !(safe && rootT(tgt) > 1.7 && ready(unit, 'ember_lance')) && cast(b, unit, 'glacial_spike', tgt)) return;
          if (safe && cast(b, unit, 'ember_lance', tgt)) return;
        }
      }
    }
  }

  /* =====================================================================================
     LIGHTWARDEN
     ===================================================================================== */
  function reach(unit, a) { return a === unit || (dist(unit, a) <= 630 && canSee(unit, a)); }
  function findPurify(unit, minPrio) {
    var i, j, a, au, x, d, pr, nd, best = null, bp = minPrio - 0.01;
    PUR_AURA = null;
    for (i = 0; i < nA; i++) {
      a = A[i]; au = a.auras;
      if (!au || !reach(unit, a)) continue;
      nd = 0;      // magic DoTs (withering curse / cinder brand) on this ally
      for (j = 0; j < au.length; j++) { d = G.AURAS[au[j].id]; if (d && d.magic && d.dot && d.kind === 'debuff' && au[j].t >= 2) nd++; }
      for (j = 0; j < au.length; j++) {
        x = au[j]; d = G.AURAS[x.id];
        if (!d || !d.magic || d.kind !== 'debuff' || x.t < 1) continue;
        if (d.cc === 'incap' || d.cc === 'fear') pr = 3;
        else if (d.cc === 'root') pr = (MELEE_CLS[a.cls] || a === unit) ? 2 : 1.5;
        else if (d.dot) pr = x.t < 2 ? 0 : ((nd >= 2 || hpP(a) < 0.5) ? 2 : 1.3);
        else if (d.speed && d.speed < 1) pr = MELEE_CLS[a.cls] ? 1 : 0;
        else pr = 0;
        if (pr > bp) { bp = pr; best = a; PUR_AURA = x; }
      }
    }
    return best;
  }
  function thinkWarden(b, unit, td, hes) {
    var K = td.K, mana = unit.res, p = hpP(unit), solo = nA <= 1, tgt, i, j, a, q, low = null, lowP = 2, lowAny = null, lowAnyP = 2;
    var wantBlind = false, other = null, otherP = 2, pa, ag = null, agS = 9, att, n, mine, e, d, thresh, bl = null, blP = 2, ref, done = false, good;

    b.win = (solo && p > 0.9) ? 99 : 0.3;
    tgt = attackTarget(unit, td, b.win);
    unit.target = tgt;

    for (i = 0; i < nA; i++) {
      a = A[i]; q = hpP(a);
      if (q < lowAnyP) { lowAnyP = q; lowAny = a; }
      if (a !== unit && q < otherP) { otherP = q; other = a; }
      if (!reach(unit, a)) continue;
      if (q < lowP) { lowP = q; low = a; }
      if (q < 0.9 && q < blP && !aura(a, 'renewing_bloom')) { blP = q; bl = a; }
      if (!aura(a, 'aegis_of_dawn')) {
        att = 0;
        for (j = 0; j < nE; j++) if (E[j].target === a && dist(E[j], a) < 660) att++;
        if (att > 0 || q < 0.8) {
          d = q - att * 0.15;
          if (d < agS) { agS = d; ag = a; }
        }
      }
    }
    thresh = mana >= 40 ? 0.72 : (mana >= 15 ? 0.5 : 0.3);
    if (solo) thresh = tgt ? 0.55 : 0.8;

    if (unit.gcd <= 0 && !unit.cast) {
      // 1. dispel crowd control
      pa = findPurify(unit, 2);
      if (pa && ready(unit, 'purify') && gate(b, 'pur', PUR_AURA, 1 - b.mistake, 4) && cast(b, unit, 'purify', pa)) done = true;
      // 2. shield whoever is being trained
      if (!done && ag && ready(unit, 'aegis_of_dawn') && (mana >= 25 || hpP(ag) < 0.5) && cast(b, unit, 'aegis_of_dawn', ag)) done = true;
      // 3. blind the melee sitting on us
      if (!done && ready(unit, 'blinding_radiance')) {
        n = 0; mine = 0; good = 0;
        for (i = 0; i < nE; i++) {
          e = E[i]; d = dist(unit, e);
          if (d > 185 || hardCC(e) || ccImmune(e) || dr(e, 'incap') >= 3) continue;
          n++;
          if (e.target === unit || (MELEE_CLS[e.cls] && d < 130)) {
            mine++;
            if (dr(e, 'incap') <= 1) good++;
          }
        }
        wantBlind = mine >= 1 && (p < 0.85 || mine >= 2);
        if (wantBlind && good >= 1 && gate(b, 'peel', 1, 1 - b.mistake, 2.5) && cast(b, unit, 'blinding_radiance', unit)) done = true;
      }
      if (!done && !hes) {
        if (low && lowP < 0.45 && cast(b, unit, 'mending_light', low)) done = true;
        else if (bl && (mana >= 20 || blP < 0.6) && cast(b, unit, 'renewing_bloom', bl)) done = true;
        else if (low && lowP < thresh && cast(b, unit, 'mending_light', low)) done = true;
        else {
          pa = (lowAnyP > 0.75 && mana > 50) ? findPurify(unit, 1) : null;
          if (pa && ready(unit, 'purify') && gate(b, 'pur', PUR_AURA, 1 - b.mistake, 4) && cast(b, unit, 'purify', pa)) done = true;
          else if (tgt && (solo || (lowAnyP > 0.8 && mana > 35)) && !(wantBlind && tgt.target === unit && dist(unit, tgt) < 185) && dist(unit, tgt) <= 640 && canSee(unit, tgt) && cast(b, unit, 'radiant_lash', tgt)) done = true;
        }
      }
    }

    // --- positioning ---
    if (solo) {
      ref = valid(unit, K) ? K : null;
      if (!ref) { rally(b, unit); return; }
      engage(b, unit, ref, tgt ? 360 : 460, 580, 240, 0);
    } else {
      ref = (lowAny && lowAny !== unit) ? lowAny : other;
      // the patient has been out of sight for a while and the spot search has not fixed it: walk round to them
      if (ref && !track(b, unit, ref) && b.blind && hpP(ref) < 0.8 && b.now - b.blkT > 0.9 + b.react && !(thr && thrD < 200)) {
        cutCorner(b, unit, ref);
        setChase(b, ref, 230);
        return;
      }
      pickSpot(b, unit, ref, 120, 470, 420, 75, true);
    }
  }

  /* =====================================================================================
     RANGER
     ===================================================================================== */
  function thinkRanger(b, unit, td, hes) {
    var K = td.K, solo = td.nE <= 1, p = hpP(unit), d, ax, ay, L, safe, ref, hideW, ct, px, py, sp, pt, did = false, tgt, i, hasMelee = false;
    b.win = (solo && valid(unit, K) && dist(unit, K) > 430) ? 99 : 1.75;
    for (i = 0; i < nA; i++) if (MELEE_CLS[A[i].cls]) hasMelee = true;
    tgt = attackTarget(unit, td, b.win);
    unit.target = tgt;

    if (p < 0.6 && focused(b, unit) && cdOf(unit, 'wild_aspect') <= 0 && gate(b, 'def', 1, 1 - b.mistake, 3)) cast(b, unit, 'wild_aspect', unit);

    // Vault away from a melee that reached us (or when pinned by a root / slow with one closing in)
    if (thr && cdOf(unit, 'vault') <= 0 && ((thrD < 118 && !kiteable(thr)) || (thrD < 260 && (rooted(unit) || slowed(unit))))) {
      ax = unit.x - thr.x; ay = unit.y - thr.y; L = Math.sqrt(ax * ax + ay * ay) || 1; ax /= L; ay /= L;
      if ((G.inArena(unit.x + ax * 230, unit.y + ay * 230, 20) || rooted(unit)) && gate(b, 'blink', 1, 1 - b.mistake * 0.6, 2.5)) {
        // contract: Vault leaps "backwards away from your target" — aim it by targeting the threat
        var keep = unit.target;
        unit.target = thr; unit.move.x = ax; unit.move.y = ay;
        if (cast(b, unit, 'vault', thr)) { b.sx = ax; b.sy = ay; if (breakableT(thr) > 0) unit.target = keep; }
        else unit.target = keep;
      }
    }

    hideW = (p < 0.35 && alliedHealer(unit)) ? 300 : 0;
    ref = valid(unit, K) ? K : null;
    if (!ref) { rally(b, unit); return; }
    engage(b, unit, ref, tgt ? 390 : 520, 600, 260, hideW);
    safe = safeToCast(b, unit, 1.5) && !(hideW > 0 && b.urgent);

    if (unit.gcd <= 0 && !unit.cast) {
      // Amber Trap: in the path of a melee coming for us, or under the enemy healer / off-target
      if (ready(unit, 'amber_trap')) {
        ct = null;
        if (thr && thrD < 380 && (thr !== K || solo) && dr(thr, 'incap') <= 1 && !ccImmune(thr) && breakableT(thr) <= 0) ct = thr;
        else if (!solo && valid(unit, td.cc) && td.cc !== K && dr(td.cc, 'incap') <= 1 && !hardCC(td.cc) && !ccImmune(td.cc) &&
                 (speedOf(td.cc) < 80 || td.cc.cast) && dist(unit, td.cc) < 515) ct = td.cc;
        if (ct && gate(b, 'cc', ct, 1 - b.mistake, 4)) {
          sp = (hardCC(ct) || rooted(ct)) ? 0 : 0.75;
          px = ct.x + (ct.vx || 0) * sp; py = ct.y + (ct.vy || 0) * sp;
          ax = px - unit.x; ay = py - unit.y; L = Math.sqrt(ax * ax + ay * ay);
          if (L > 505) { px = unit.x + ax / L * 505; py = unit.y + ay / L * 505; }
          pt = { x: px, y: py };                  // fresh object: the engine may keep the reference
          if (cast(b, unit, 'amber_trap', null, pt)) did = true;
        }
      }
      if (!did && !hes) {
        if (thr && thrD < 430 && !slowed(thr) && !hardCC(thr) && breakableT(thr) <= 0 && ready(unit, 'hobbling_shot') && canSee(unit, thr) && cast(b, unit, 'hobbling_shot', thr)) did = true;
        else if (tgt) {
          d = dist(unit, tgt);
          if (canSee(unit, tgt)) {
            if (breakableT(tgt) > 0) { if (safe && d <= 630) cast(b, unit, 'piercing_shot', tgt); }   // timed opener out of our own trap
            // Focus is the bottleneck and Piercing Shot is the best use of it; Volley when moving, flush or finishing
            else if (b.lostN >= 2 && d <= 640 && !slowed(tgt) && !hardCC(tgt) && cast(b, unit, 'hobbling_shot', tgt)) did = true;   // it keeps ducking out of sight: slow it first
            else if (safe && d <= 630 && unit.res < 80 && hpP(tgt) > 0.25 && cast(b, unit, 'piercing_shot', tgt)) did = true;
            else if (d <= 640 && cast(b, unit, 'quick_volley', tgt)) did = true;
            else if (d <= 640 && !slowed(tgt) && (MELEE_CLS[tgt.cls] || (speedOf(tgt) > 60 && hasMelee)) && cast(b, unit, 'hobbling_shot', tgt)) did = true;
            else if (safe && d <= 630 && cast(b, unit, 'piercing_shot', tgt)) did = true;
          }
        }
      }
    }
  }

  /* =====================================================================================
     BLIGHTCALLER
     ===================================================================================== */
  // remaining time of DoT `id` on e, counted as "up" for us.  Auras are unique per id, so a team-mate's
  // copy also counts as up (re-casting would only overwrite it); only our own feed Unravel (ownDots).
  function dotUp(e, id) { var a = aura(e, id); return a ? a.t : 0; }
  function ownDots(unit, e) {
    var a = e.auras, i, d, n = 0;
    if (!a) return 0;
    for (i = 0; i < a.length; i++) { d = G.AURAS[a[i].id]; if (d && d.dot && a[i].src === unit && a[i].t > 0.2) n++; }
    return n;
  }
  function needDot(unit, e, id) {
    var a = aura(e, id);
    if (!a) return true;
    return a.t <= (a.src === unit ? 1.5 : 0.6);
  }
  function blightWard(b, unit) {
    var p = hpP(unit);
    if (cdOf(unit, 'umbral_ward') > 0 || aura(unit, 'umbral_ward') || !ready(unit, 'umbral_ward')) return false;
    if (!(focused(b, unit) || (p < 0.7 && (attackers > 0 || b.pressure > unit.maxHp * 0.01)))) return false;
    if (!gate(b, 'def', 1, 1 - b.mistake, 3)) return false;
    return cast(b, unit, 'umbral_ward', unit);
  }
  // who to fear: a melee sitting on us, else the off-target / enemy healer.  Never something already controlled.
  function terrifyTarget(b, unit, td, solo) {
    var K = td.K, ct = null, d;
    if (thr && thrD < 230 && !ccImmune(thr) && dr(thr, 'incap') <= 1 && breakableT(thr) <= 0 && (thr !== K || solo || hpP(unit) < 0.6)) ct = thr;
    else if (!solo && valid(unit, td.cc) && td.cc !== K) ct = td.cc;
    else if (solo && valid(unit, K) && !MELEE_CLS[K.cls] && ownDots(unit, K) >= 2 && dotUp(K, 'cinder_brand') > 3.5) ct = K;   // let the rot tick for free
    if (!ct || ccImmune(ct) || hardCC(ct) || breakableT(ct) > 0.3) return null;
    if (dr(ct, 'incap') > 1) return null;
    d = dist(unit, ct);
    if (d > 590 || !canSee(unit, ct)) return null;
    return ct;
  }
  function thinkBlight(b, unit, td, hes) {
    var K = td.K, solo = td.nE <= 1, p = hpP(unit), d, ct, safe, hideW, ref, tgt, free, i, e, sp = null, spD = 1e9, n, inR;
    b.win = 1.45;                         // a Lifeleech begun now lands after the fear / prism has run out
    tgt = attackTarget(unit, td, b.win);
    unit.target = tgt;
    blightWard(b, unit);

    hideW = p < 0.35 ? (alliedHealer(unit) ? 300 : 150) : 0;
    ref = valid(unit, K) ? K : null;
    if (!ref) { rally(b, unit); return; }
    engage(b, unit, ref, tgt ? 430 : 500, 600, 260, hideW);
    safe = safeToCast(b, unit, 1.5) && !(hideW > 0 && b.urgent);

    if (unit.gcd > 0 || hes) return;
    d = dist(unit, ref);
    inR = d <= 640 && canSee(unit, ref);
    free = breakableT(ref) <= 0;          // direct damage allowed (it would break a fear / prism / trap / blind)
    n = ownDots(unit, ref);

    // finisher
    if (inR && free && hpP(ref) < 0.14 && cast(b, unit, 'unravel', ref)) return;
    // Terrify: peel the melee on us (cast it even under pressure: it is our only escape), else the off-target
    if (ready(unit, 'terrify')) {
      ct = terrifyTarget(b, unit, td, solo);
      if (ct && (ct === thr || safe) && gate(b, 'cc', ct, 1 - b.mistake, 5) && cast(b, unit, 'terrify', ct)) return;
    }
    if (inR) {
      // Withering Curse has no direct hit: it is safe to (re)apply on a feared / encased target
      if (needDot(unit, ref, 'withering_curse') && cast(b, unit, 'withering_curse', ref)) return;
      if (free) {
        if (needDot(unit, ref, 'cinder_brand') && cast(b, unit, 'cinder_brand', ref)) return;
        if (p < 0.4 && safe && cast(b, unit, 'lifeleech', ref)) return;
        if (n >= 2 && cast(b, unit, 'unravel', ref)) return;
      }
    }
    // spread the curse to whoever else is in reach (curses never break crowd control)
    if (unit.res >= 22) {
      for (i = 0; i < nE; i++) {
        e = E[i];
        if (e === ref || !needDot(unit, e, 'withering_curse')) continue;
        d = dist(unit, e);
        if (d < spD && d <= 640 && canSee(unit, e)) { spD = d; sp = e; }
      }
      if (sp && (p >= 0.5 || !safe || !inR || !tgt) && cast(b, unit, 'withering_curse', sp)) return;
    }
    // filler / self-heal: only when we may plant our feet, never into a breakable CC that outlasts the cast
    if (inR && tgt && safe && cast(b, unit, 'lifeleech', tgt)) return;
    if (sp) cast(b, unit, 'withering_curse', sp);
  }

  /* =====================================================================================
     GROVEKEEPER
     ===================================================================================== */
  // Verdant Mend: itself first, else the lowest team-mate in reach.  With a real healer on the team it only
  // tops up team-mates in trouble; without one it is the team's off-healer.
  function groveMend(b, unit, urgent) {
    var i, a, q, m, th, best = null, bq = 2, healer = alliedHealer(unit);
    if (!ready(unit, 'verdant_mend')) return false;
    for (i = 0; i < nA; i++) {
      a = A[i]; q = hpP(a);
      m = aura(a, 'verdant_mend');
      if (m && m.t > 1.2) continue;
      if (a === unit) th = urgent ? 0.55 : 0.84;
      else th = urgent ? (healer ? 0.3 : 0.45) : (healer ? 0.5 : 0.75);
      if (q >= th || !reach(unit, a)) continue;
      if (a === unit) q -= 0.1;
      if (q < bq) { bq = q; best = a; }
    }
    return !!best && cast(b, unit, 'verdant_mend', best);
  }
  function rootable(e, maxDr) { return !rooted(e) && !hardCC(e) && !ccImmune(e) && breakableT(e) <= 0 && dr(e, 'root') <= maxDr; }
  // who to put to sleep: the off-target / enemy healer (never the kill target, never something a team-mate is
  // hitting), or a melee sitting on us while the root is down.
  // (Damage over time does not wake it; any direct hit does.)
  function slumberTarget(b, unit, td, solo) {
    var K = td.K, ct = null, i, p = hpP(unit);
    if (!solo && valid(unit, td.cc) && td.cc !== K) ct = td.cc;
    if ((!ct || (thr && thrD < 200 && p < 0.6)) && thr && thrD < 240 && (thr !== K || solo) && (cdOf(unit, 'strangleroot') > 2 || dr(thr, 'root') >= 2)) ct = thr;
    if (!ct || ccImmune(ct) || hardCC(ct) || breakableT(ct) > 0.3 || dr(ct, 'incap') > 1) return null;
    for (i = 0; i < nA; i++) if (A[i] !== unit && A[i].target === ct && (A[i].cast || dist(A[i], ct) < (MELEE_CLS[A[i].cls] ? 170 : 660))) return null;
    if (dist(unit, ct) > 550 || !canSee(unit, ct)) return null;
    return ct;
  }
  function groveStride(b, unit) {
    var p = hpP(unit), go = false;
    if (cdOf(unit, 'wildstride') > 0 || aura(unit, 'wildstride')) return false;
    if (rooted(unit)) go = (thr && thrD < 420) || attackers > 0 || !b.see;
    else if (slowed(unit)) go = !!thr && thrD < 300;
    else if (thr && thrD < 125 && !kiteable(thr)) go = p < 0.85 || cdOf(unit, 'strangleroot') > 1.5;
    if (!go || !gate(b, 'blink', 1, 1 - b.mistake * 0.6, 2.5)) return false;
    return cast(b, unit, 'wildstride', unit);
  }
  function thinkGrovekeeper(b, unit, td, hes) {
    var K = td.K, solo = td.nE <= 1, p = hpP(unit), d, ct, safe, hideW, ref, tgt, free, i, j, e, a, sp = null, spD = 1e9, inR, sw;
    b.win = 1.25;                         // a Thornlash begun now lands after the sleep / fear / prism has run out
    tgt = attackTarget(unit, td, b.win);
    unit.target = tgt;
    groveStride(b, unit);

    hideW = p < 0.35 ? (alliedHealer(unit) ? 300 : 150) : 0;
    ref = valid(unit, K) ? K : null;
    if (!ref) { if (unit.gcd <= 0) groveMend(b, unit, false); rally(b, unit); return; }
    engage(b, unit, ref, tgt ? 420 : 500, 600, 260, hideW);
    safe = safeToCast(b, unit, 1.3) && !(hideW > 0 && b.urgent);

    if (unit.gcd > 0 || hes) return;
    d = dist(unit, ref);
    inR = d <= 640 && canSee(unit, ref);
    free = breakableT(ref) <= 0;          // direct damage allowed (every attack of ours has a direct hit)

    // someone is in real trouble
    if (groveMend(b, unit, true)) return;
    // Strangleroot: peel the melee on us (cast it even under pressure), then walk away from it
    if (ready(unit, 'strangleroot')) {
      ct = null;
      if (thr && thrD < 300 && rootable(thr, 1) && canSee(unit, thr)) ct = thr;
      else if (!solo) {
        for (i = 0; i < nE && !ct; i++) {         // a melee training a hurt team-mate
          e = E[i];
          if (!MELEE_CLS[e.cls] || e === K || !rootable(e, 0) || dist(unit, e) > 590 || !canSee(unit, e)) continue;
          a = e.target;
          if (a && a !== unit && a.team === unit.team && a.alive && !MELEE_CLS[a.cls] && hpP(a) < 0.7 && dist(e, a) < 260) ct = e;
        }
      }
      // hold a kill target that keeps slipping out of sight, or is running for cover while low
      if (!ct && tgt && inR && d < 590 && rootable(tgt, 0) && !MELEE_CLS[tgt.cls] && (b.lostN >= 2 || (hpP(tgt) < 0.35 && speedOf2(tgt) > 60))) ct = tgt;
      if (ct && (ct === thr || safe) && gate(b, ct === thr ? 'peel' : 'pin', ct, 1 - b.mistake, 3) && cast(b, unit, 'strangleroot', ct)) return;
    }
    // Slumberspore
    if (ready(unit, 'slumberspore')) {
      ct = slumberTarget(b, unit, td, solo);
      if (ct && (ct === thr || safe) && gate(b, 'cc', ct, 1 - b.mistake, 5) && cast(b, unit, 'slumberspore', ct)) return;
    }
    // Briar Swarm up on the kill target
    if (inR && tgt && free && needDot(unit, ref, 'briar_swarm') && cast(b, unit, 'briar_swarm', ref)) return;
    if (groveMend(b, unit, false)) return;
    // spread the briars (they have a direct hit: never onto something asleep / encased / feared)
    if (unit.res >= 30) {
      for (i = 0; i < nE; i++) {
        e = E[i];
        if (e === ref || breakableT(e) > 0 || !needDot(unit, e, 'briar_swarm')) continue;
        d = dist(unit, e);
        if (d < spD && d <= 640 && canSee(unit, e)) { spD = d; sp = e; }
      }
    }
    // filler: Thornlash whenever we may plant our feet; on the move, spread instead
    if (inR && tgt && safe && unit.res >= (sp && unit.res >= 60 ? 999 : 0) && cast(b, unit, 'thornlash', tgt)) return;
    if (sp && (unit.res >= 60 || !safe || !inR || !tgt) && cast(b, unit, 'briar_swarm', sp)) return;
    if (inR && tgt && safe) cast(b, unit, 'thornlash', tgt);
  }

  /* ---------- while a cast is in progress: should we drop it? ---------- */
  function thinkCasting(b, unit, td) {
    var c = unit.cast, t = c.target, rem = c.dur - c.t, stop = false, cb = G.Combat, ab = G.ABILITIES[c.ab], v, lost = false;
    if (c.ab === 'mending_light') {
      if (!t || !t.alive || hpP(t) > 0.965) stop = true;
    } else if (c.ab === 'ember_lance' || c.ab === 'piercing_shot' || c.ab === 'lifeleech' || c.ab === 'thornlash') {
      if (!t || !t.alive || !vis(unit, t)) stop = true;
      else if (breakableT(t) > rem + 0.35) stop = true;          // someone encased it mid-cast
    } else if (c.ab === 'stasis_prism' || c.ab === 'terrify' || c.ab === 'slumberspore') {
      if (!t || !t.alive || !vis(unit, t)) stop = true;
      else if (ccT(t) > rem + 1.2 || dr(t, 'incap') >= 3 || ccImmune(t)) stop = true;
    } else if (c.ab === 'strangleroot') {
      if (!t || !t.alive || !vis(unit, t)) stop = true;
      else if (breakableT(t) > rem + 0.35 || rootT(t) > rem + 1.2 || dr(t, 'root') >= 3 || ccImmune(t)) stop = true;
    }
    // the target slipped out of sight mid-cast: a cast that will fizzle is wasted time — drop it and move
    if (!stop && t && t !== unit && t.alive && ab && ab.range > MELEE_RANGE + 10) {
      if (los(unit, t)) b.cBlk = -1;
      else if (rem > 0.15) {
        if (b.cBlk < 0) b.cBlk = b.now - b.tick * 0.5;
        v = velOf(t);
        if (b.now - b.cBlk >= b.react * 0.4 &&
            !(v && v.vx * v.vx + v.vy * v.vy > 1600 && losPad(unit.x, unit.y, t.x + v.vx * rem, t.y + v.vy * rem, 4))) { stop = true; lost = true; }   // unless it is about to walk back out
      }
    }
    if (stop && cb && cb.stopCast) { cb.stopCast(unit); if (lost) b.nextThink = b.now + 0.02; return; }
    if (unit.cls === 'arcanist') tryInterrupt(b, unit, 'spell_rift', 640);
    else if (unit.cls === 'blightcaller') blightWard(b, unit);
  }

  /* =====================================================================================
     PUBLIC API
     ===================================================================================== */
  AI.create = function (unit, difficulty) {
    var d = (G.DIFFICULTY && G.DIFFICULTY[difficulty]) || { react: 0.45, mistake: 0.15 };
    var team = unit && unit.team === 1 ? 1 : 0;
    teams[team] = newTeam();                 // a new match: forget the old focus
    return {
      cls: unit ? unit.cls : 'vanguard', difficulty: difficulty,
      react: d.react, mistake: d.mistake,
      tick: Math.max(0.1, Math.min(0.45, d.react * 0.5)),
      now: 0, nextThink: 0.05 + Math.random() * 0.3,
      sx: 0, sy: 0, mode: 0, mt: null, md: 66, gx: 0, gy: 0,
      holdT: 0, stepT: 0, resetT: 0, urgent: false,
      orbDir: Math.random() < 0.5 ? 1 : -1, orbOn: false, orbT: 0.5 + Math.random(),
      avId: -1, avSide: 1, avT: 0,
      wanderT: 2 + Math.random() * 2, ringPh: Math.random() * 6.28,
      rx: (Math.random() - 0.5) * 120, ry: (Math.random() - 0.5) * 200,
      avoidTraps: Math.random() > d.mistake * 1.5,
      pressure: 0, lastHp: -1, wasCasting: false, wasCast2: false,
      stuckX: 0, stuckY: 0, stuckT: 0, lastFail: null, noEnemyT: 0, patI: 0, win: 0.45, prevGcd: 0,
      // line-of-sight state (see track / engage / juke)
      sRef: null, see: true, blind: false, blkT: -1, blkO: -1, losAt: 0, lostN: 0, seenT: 0, dig: false,
      lsX: 0, lsY: 0, lsVX: 0, lsVY: 0, lsT: -99, ccId: -1, ccSide: 1, ccT: 0, cBlk: -1, peekT: 0,
      jukeT: 0, jukeCd: 0, jx: 0, jy: 0,
      sloppy: d.mistake >= 0.3 && Math.random() < 0.5,   // some Recruit bots carelessly break their team's CC
      g: { int: mkGate(), def: mkGate(), unb: mkGate(), pur: mkGate(), cc: mkGate(), peel: mkGate(), blink: mkGate(), veil: mkGate(), reopen: mkGate(), juke: mkGate(), def2: mkGate(), pin: mkGate() }
    };
  };

  // the class defensive on F: each bot presses it when it is being focused and hurting
  function thinkDefensive(b, unit) {
    var p = hpP(unit), id = null, i, n = 0, cc = hardCC(unit);
    if (unit.cls === 'arcanist') {
      if (aura(unit, 'hoarfrost_shell')) return true;                       // frozen: nothing else to do
      if (p < 0.33 && attackers > 0 && !aura(unit, 'phase_ward')) id = 'hoarfrost_shell';   // usable even while stunned
    } else if (cc) return false;
    else if (unit.cls === 'vanguard') { if (p < 0.42 && attackers > 0) id = 'unbroken'; }
    else if (unit.cls === 'shade') { if (p < 0.6 && focused(b, unit) && !unit.stealth && !aura(unit, 'phantom_guard')) id = 'flicker'; }
    else if (unit.cls === 'lightwarden') { if (p < 0.65 && focused(b, unit)) id = 'unshaken'; }
    else if (unit.cls === 'ranger') {
      for (i = 0; i < unit.auras.length; i++) if (unit.auras[i].kind === 'debuff' && unit.auras[i].def.dot) n++;
      if (p < 0.5 || (n >= 2 && p < 0.8)) id = 'hunters_remedy';
    } else if (unit.cls === 'blightcaller') { if (p < 0.65 && attackers > 0) id = 'grave_pact'; }
    else if (unit.cls === 'grovekeeper') { if (p < 0.55 && (focused(b, unit) || (p < 0.35 && attackers > 0))) id = 'barkhide'; }
    if (!id || cdOf(unit, id) > 0) return false;
    if (!gate(b, 'def2', 1, 1 - b.mistake, 3)) return false;
    cast(b, unit, id, unit);
    return false;
  }

  function think(b, unit, state) {
    var td = teams[unit.team === 1 ? 1 : 0], hes;
    scan(unit, state);
    if (b.now - td.evalT > 0.3 || b.now < td.evalT || !valid(unit, td.K)) evalFocus(td, unit, b.now);
    td.nE = nE;
    if (nE === 0) b.noEnemyT += b.tick; else b.noEnemyT = 0;

    curJuke = false;
    if (thinkDefensive(b, unit)) return;
    if (hardCC(unit)) { thinkUnbound(b, unit, td); return; }
    if (unit.cast) { thinkCasting(b, unit, td); return; }
    if (b.now < b.holdT) return;

    hes = Math.random() < b.mistake * 0.5;   // hesitation: weaker bots waste global cooldowns
    curSloppy = b.sloppy;
    curJuke = !!RANGED_CLS[unit.cls] && juke(b, unit);
    switch (unit.cls) {
      case 'vanguard': thinkVanguard(b, unit, td, hes); break;
      case 'arcanist': thinkArcanist(b, unit, td, hes); break;
      case 'shade': thinkShade(b, unit, td, hes); break;
      case 'lightwarden': thinkWarden(b, unit, td, hes); break;
      case 'ranger': thinkRanger(b, unit, td, hes); break;
      case 'blightcaller': thinkBlight(b, unit, td, hes); break;
      case 'grovekeeper': thinkGrovekeeper(b, unit, td, hes); break;
      default: thinkVanguard(b, unit, td, hes);
    }
    if (curJuke) { curJuke = false; if (b.mode !== 0 || !unit.cast) setSpot(b, b.jx, b.jy); }   // duck behind the pillar; re-engage after
    if (b.sloppy) b.win = 99;
  }

  function moveFrame(b, unit, dt) {
    var dx = 0, dy = 0, t, tx, ty, d, ax, ay, ca, sa, k, len, md;
    if (b.mode === 1) {
      t = b.mt;
      if (t && t.alive) {
        md = b.md;
        tx = t.x + (t.vx || 0) * 0.12; ty = t.y + (t.vy || 0) * 0.12;
        ax = unit.x - tx; ay = unit.y - ty; d = Math.sqrt(ax * ax + ay * ay);
        if (d > md + 22) { steer(b, unit, tx, ty, 1); dx = OX; dy = OY; }
        else if (d > 1) {
          // inside striking distance: shuffle around the target now and then instead of freezing
          b.orbT -= dt;
          if (b.orbT <= 0) {
            b.orbOn = !b.orbOn;
            b.orbT = b.orbOn ? 0.35 + Math.random() * 0.5 : 0.9 + Math.random() * 1.6;
            if (b.orbOn && Math.random() < 0.4) b.orbDir = -b.orbDir;
          }
          if (b.orbOn || d < md - 34) {
            ca = Math.cos(0.55 * b.orbDir); sa = Math.sin(0.55 * b.orbDir);
            k = md / d;
            steer(b, unit, tx + (ax * ca - ay * sa) * k, ty + (ax * sa + ay * ca) * k, 9);
            dx = OX; dy = OY;
          }
        }
      }
    } else if (b.mode === 2) {
      steer(b, unit, b.gx, b.gy, 11); dx = OX; dy = OY;
    }
    // stuck? flip the side we pass obstacles on
    if (dx !== 0 || dy !== 0) {
      b.stuckT += dt;
      if (b.stuckT > 0.6) {
        if (dist2(unit.x, unit.y, b.stuckX, b.stuckY) < 8 && !rooted(unit)) { b.avSide = -b.avSide; b.avT = b.now + 1.2; b.orbDir = -b.orbDir; }
        b.stuckT = 0; b.stuckX = unit.x; b.stuckY = unit.y;
      }
    } else b.stuckT = 0;
    // smooth, then output a unit vector (or zero)
    k = 1 - Math.exp(-dt * 13);
    b.sx += (dx - b.sx) * k; b.sy += (dy - b.sy) * k;
    len = Math.sqrt(b.sx * b.sx + b.sy * b.sy);
    if ((dx === 0 && dy === 0) ? len < 0.55 : len < 0.2) {
      if (dx === 0 && dy === 0) { b.sx = 0; b.sy = 0; }
      unit.move.x = 0; unit.move.y = 0;
    } else { unit.move.x = b.sx / len; unit.move.y = b.sy / len; }
  }

  function run(b, unit, state, dt) {
    var hp, tg;
    if (!(dt > 0)) dt = 0.016; else if (dt > 0.1) dt = 0.1;
    b.now += dt;
    if (!unit.move) unit.move = { x: 0, y: 0 };
    if (!unit.alive) { unit.move.x = 0; unit.move.y = 0; return; }
    curZones = state.zones || null; curState = state;
    trackVel(state, dt);

    // recent damage intake ("am I being trained?")
    hp = unit.hp + (unit.absorb || 0);
    if (b.lastHp >= 0 && hp < b.lastHp) b.pressure += b.lastHp - hp;
    b.lastHp = hp;
    b.pressure *= Math.exp(-dt / 1.5);

    // a finished cast: sometimes take a short sidestep before planting again
    if (b.wasCasting && !unit.cast && Math.random() < 0.3) b.stepT = b.now + 0.3 + Math.random() * 0.3;
    b.wasCasting = !!unit.cast;

    // re-think promptly when a cast finishes or the global cooldown comes back
    if ((b.wasCast2 && !unit.cast) || (b.prevGcd > 0 && !(unit.gcd > 0))) {
      tg = b.now + b.react * 0.2;
      if (tg < b.nextThink) b.nextThink = tg;
    }
    b.wasCast2 = !!unit.cast; b.prevGcd = unit.gcd || 0;

    // sight just re-opened on something we were working round to: act on it without waiting for the next think
    if (b.blkT >= 0 && b.sRef && b.now >= b.peekT) {
      b.peekT = b.now + 0.1;
      if (b.sRef.alive && los(unit, b.sRef)) { tg = b.now + b.react * 0.25; if (tg < b.nextThink) b.nextThink = tg; }
    }

    if (b.now >= b.nextThink) {
      b.nextThink = b.now + b.tick * (0.8 + Math.random() * 0.4);
      think(b, unit, state);
    }

    // never leave the auto-attack pointed at something sitting in a breakable CC
    // (b.win may allow a timed pre-cast into the last moments of our own CC; auto-attacks get no such window)
    tg = unit.target;
    if (tg && (!tg.alive || (!b.sloppy && breakableT(tg) > (b.win < 0.5 ? b.win : 0.5)))) unit.target = null;

    if (hardCC(unit) || unit.cast || b.now < b.holdT) { halt(b, unit); return; }
    moveFrame(b, unit, dt);
  }

  AI.update = function (brain, unit, state, dt) {
    if (!brain || !unit || !state) return;
    try { run(brain, unit, state, dt); }
    catch (err) {
      if (unit.move) { unit.move.x = 0; unit.move.y = 0; }
      AI.lastError = err;
      if (!warned && typeof console !== 'undefined') { warned = true; console.warn('G.AI.update error', err); }
    }
  };
  AI._teams = function () { return teams; };   // debug / tests
})();
