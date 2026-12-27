/* 80-engine.js — combat rules, match flow, simulation. DOM-free (also runs headless in Node for balance sims). */
(function () {
  'use strict';
  var G = window.G, A = G.ABILITIES, AU = G.AURAS;
  var C = G.Combat = {}, E = G.Engine = {};
  var S = null, nextId = 1;
  var DR_MULT = [1, 0.5, 0.25];
  var DAMP_DELAY = { 1: 15, 2: 20, 3: 30 };
  var CC_TEXT = { stun: 'Stunned', incap: 'Incapacitated', fear: 'Blinded', root: 'Rooted', silence: 'Silenced' };

  /* ---------- outbound hooks (all optional so the sim can run headless) ---------- */
  /* Spoils of War: you only hear and read what happens right beside you (or involves you). 1 = full, 0 = nothing. */
  G.HEAR = { full: 420, max: 760, text: 560 };
  function ear() { return (S && S.mode && S.player) ? ((S.spec && S.spec.alive) ? S.spec : S.player) : null; }
  function hearGain(u) {
    var L = ear(); if (!L || !u || u === L) return 1;
    var d = Math.sqrt((u.x - L.x) * (u.x - L.x) + (u.y - L.y) * (u.y - L.y));
    return d <= G.HEAR.full ? 1 : d >= G.HEAR.max ? 0 : 1 - (d - G.HEAR.full) / (G.HEAR.max - G.HEAR.full);
  }
  function earPan(u) {
    var L = ear(); if (!L) return u ? G.clamp(u.x / 900, -1, 1) : 0;
    if (!u || u === L) return 0;
    var yaw = (G._cam && isFinite(G._cam.yaw)) ? G._cam.yaw : 0, dx = u.x - L.x, dy = u.y - L.y;
    return G.clamp((dy * Math.cos(yaw) - dx * Math.sin(yaw)) / 500, -1, 1);
  }
  function emit(n, d) {
    if (n === 'text' && d && d.u) {
      var L = ear();
      if (L && d.kind === 'cc' && d.u === L && d.u.isPlayer) return;          // the break-free panel already says it
      if (L && !d.mine && d.u !== L && d.src !== L) { var tx = d.u.x - L.x, ty = d.u.y - L.y; if (tx * tx + ty * ty > G.HEAR.text * G.HEAR.text) return; }
    }
    if (G.Vfx && G.Vfx.emit) { try { G.Vfx.emit(n, d); } catch (e) { if (!emit.warned) { emit.warned = 1; console.error('vfx', n, e); } } }
  }
  function sfx(name, u, vol) {
    if (!S || S.demo || !G.Audio || !G.Audio.play) return;
    var g = hearGain(u); if (g <= 0) return;
    try { G.Audio.play(name, { pan: earPan(u), vol: (vol == null ? 1 : vol) * g, at: u || null }); } catch (e) { }
  }
  function sfxAb(abId, phase, u) {
    if (!S || S.demo || !G.Audio || !G.Audio.ability) return;
    var g = hearGain(u); if (g <= 0) return;
    try {
      var o = { pan: earPan(u), at: u || null };
      if (abId.indexOf('auto_') === 0) { o.cls = abId.slice(5); o.vol = 0.6; abId = 'auto'; }
      if (g < 1) o.vol = (o.vol == null ? 1 : o.vol) * g;
      G.Audio.ability(abId, phase, o);
    } catch (e) { }
  }
  function announce(text, kind) { if (S && !S.demo && G.UI && G.UI.announce) G.UI.announce(text, kind); }
  function text(u, str, kind, mine, src) { emit('text', { x: u.x, y: u.y - 96, str: str, kind: kind, mine: !!mine, u: u, src: src || null }); }

  /* ---------- queries ---------- */
  C.los = function (x1, y1, x2, y2, fz1, fz2) {            // fz1, fz2: feet heights of the two ends (optional; default: on the ground)
    var obs = G.obsSeg(x1, y1, x2, y2), dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
    for (var i = 0; i < obs.length; i++) {
      var o = obs[i]; if (o.low || (o.riser && !G.solid(o))) continue;   // low props stop your feet, not your eyes; a sunken pylon blocks nothing
      var t = len2 > 0 ? ((o.x - x1) * dx + (o.y - y1) * dy) / len2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      var px = x1 + dx * t - o.x, py = y1 + dy * t - o.y, r = o.r - 6;
      if (px * px + py * py < r * r) return false;
    }
    if (!G.map.flat) {   // raised ground between the two points blocks the line (eye height ≈ 58 above the feet)
      var z1 = (fz1 == null ? G.groundH(x1, y1) : fz1) + 58, z2 = (fz2 == null ? G.groundH(x2, y2) : fz2) + 58;
      var ns = G.map.cliffs ? Math.max(10, Math.min(48, Math.ceil(Math.sqrt(len2) / 22))) : 10;      // ledges are sharp: sample finely
      for (i = 1; i < ns; i++) { var f = i / ns; if (G.groundH(x1 + dx * f, y1 + dy * f) > z1 + (z2 - z1) * f + 3) return false; }
      if (G.map.brush && G.brushBlocks(x1, y1, x2, y2, fz1, fz2)) return false;      // reeds hide you from range
    }
    return true;
  };
  C.reach = function (a, b) { return !G.map.cliffs || Math.abs((a.gz || 0) + (a.jz || 0) - (b.gz || 0) - (b.jz || 0)) < 72; };   // melee cannot hit up or down a tall ledge
  var REVEAL = 110;   // a stealthed enemy this close is spotted
  C.visible = function (viewer, u) {
    if (!u.stealth || !viewer || viewer.team === u.team) return true;
    if (S && u.stealthGrace > S.t) return false;      // just vanished: cannot be spotted up close for a moment
    var dx = viewer.x - u.x, dy = viewer.y - u.y;
    return dx * dx + dy * dy < REVEAL * REVEAL;
  };
  C.enemies = function (u) {
    var out = [], us = S.units;
    for (var i = 0; i < us.length; i++) if (us[i].alive && us[i].team !== u.team && C.visible(u, us[i])) out.push(us[i]);
    return out;
  };
  C.allies = function (u) {
    var out = [], us = S.units;
    for (var i = 0; i < us.length; i++) if (us[i].alive && us[i].team === u.team) out.push(us[i]);
    return out;
  };
  C.cdLeft = function (u, abId) { return u.cds[abId] || 0; };
  C.drCount = function (u, cat) { var d = u.dr[cat]; return d ? d.n : 0; };
  C.hasAura = function (u, id) {
    for (var i = 0; i < u.auras.length; i++) if (u.auras[i].id === id) return u.auras[i];
    return null;
  };
  C.isCC = function (u) { return u.ccs.stun || u.ccs.incap || u.ccs.fear; };
  C.dist = G.dist;

  function hasFx(ab, t) { for (var i = 0; i < ab.fx.length; i++) if (ab.fx[i].t === t) return true; return false; }
  function hasBreakable(u) {
    for (var i = 0; i < u.auras.length; i++) if (u.auras[i].def.breakOnDamage) return true;
    return false;
  }
  function hoverAlly(u) {
    var us = S.units;
    for (var i = 0; i < us.length; i++) if (us[i].hover && us[i].alive && us[i].team === u.team) return us[i];
    return null;
  }
  function resolveTarget(u, ab, target) {
    var t;
    if (ab.target === 'enemy') {
      t = target || u.target;
      if (!t || !t.alive || t.team === u.team || !C.visible(u, t)) return null;
      return t;
    }
    if (ab.target === 'ally') {
      t = target;
      if (!t || !t.alive || t.team !== u.team) t = null;
      if (!t && u.isPlayer) t = hoverAlly(u) || (u.friend && u.friend.alive ? u.friend : null);
      return t || u;
    }
    return u;
  }

  C.canCast = function (u, abId, target, point) {
    var ab = A[abId];
    if (!ab || !S) return 'cd';
    if (!u.alive) return 'dead';
    if (S.sim !== 'fight') return 'phase';
    if (ab.cancel) { var ca = cancelAura(u, ab); if (ca) return ca.dur - ca.t > 0.5 ? null : 'cd'; }
    if (ab.empty) return 'cd';
    if (u.loadout) { if (ab.cls !== 'all' && u.loadout.indexOf(abId) < 0) return 'cd'; }
    else if (ab.cls !== 'all' && ab.cls !== u.cls) return 'cd';
    var cc = u.ccs;
    if (u.dash) return 'cc';
    if ((cc.stun || cc.incap || cc.fear) && !ab.usableWhileCC) return 'cc';
    if (cc.silence && ab.school !== 'physical') return 'silenced';
    if ((u.cds[abId] || 0) > 0) return 'cd';
    if (!ab.offGcd && u.gcd > 0) return 'gcd';
    if (u.cast && !ab.offGcd) return 'casting';
    if (!u.free && u.res < ab.cost) return 'res';
    if (ab.target === 'enemy' || ab.target === 'ally') {
      var t = resolveTarget(u, ab, target);
      if (!t) return 'notarget';
      if (t !== u) {
        var d = G.dist(u, t);
        if (d > ab.range + 4) return 'range';
        if (ab.minRange && d < ab.minRange) return 'tooclose';
        if (ab.range > G.MELEE + 5 ? !C.los(u.x, u.y, t.x, t.y, u.z, t.z) : !C.reach(u, t)) return 'los';
        if (G.map.cliffs && hasFx(ab, 'charge')) { var cz = G.walk(u.x, u.y, u.gz, t.x, t.y); if (cz === null || Math.abs(cz - t.gz) > 30) return 'los'; }        // cannot charge up a ledge
      }
    } else if (ab.target === 'ground') {
      if (!point) return 'notarget';
      if (!C.los(u.x, u.y, point.x, point.y)) return 'los';
    }
    if (cc.root && hasFx(ab, 'charge')) return 'cc';
    return null;
  };

  C.cast = function (u, abId, target, point) {
    var ab = A[abId];
    if (!ab) return 'cd';
    if (ab.target === 'ground' && point) {
      var dx = point.x - u.x, dy = point.y - u.y, d = Math.sqrt(dx * dx + dy * dy);
      if (d > ab.range) { point = { x: u.x + dx / d * ab.range, y: u.y + dy / d * ab.range }; }
      else point = { x: point.x, y: point.y };
      var guard = 0;
      G.clampArena(point, 30);
    }
    var r = C.canCast(u, abId, target, point);
    if (r) return r;
    if (ab.cancel && cancelAura(u, ab)) { removeAuras(u, function (a) { return a.id === ab.cancel; }, false, true); return null; }
    var t = resolveTarget(u, ab, target);
    if (ab.cast > 0) {
      u.cast = { ab: abId, t: 0, dur: ab.cast, target: t, point: point || null };
      if (!ab.offGcd) { u.gcd = u.gcdMax = 1; }
      if (t && t !== u) face(u, t);
      emit('castStart', { u: u, ab: abId });
      sfxAb(abId, 'cast', u);
      return null;
    }
    fire(u, ab, t, point);
    return null;
  };

  C.stopCast = function (u) { stopCast(u, false); };
  function cancelAura(u, ab) { for (var i = 0; i < u.auras.length; i++) if (u.auras[i].id === ab.cancel) return u.auras[i]; return null; }
  function auraFlag(u, key) { for (var i = 0; i < u.auras.length; i++) if (u.auras[i].def[key]) return u.auras[i].def[key]; return 0; }
  // Dodge roll: costs stamina, quick tumble in a direction; direct hits that land mid-roll are dodged.
  C.OOC_TIME = 6;
  C.DODGE_COST = 35;
  C.canDodge = function (u) {
    return !!(S && u && u.alive && S.sim !== 'over' && !u.dash && !(u.jz > 0) && !u.ccs.stun && !u.ccs.incap && !u.ccs.fear && !u.ccs.root && u.stam >= C.DODGE_COST);
  };
  C.DODGE_DIST = 300; C.DODGE_DUR = 0.4;
  C.dodge = function (u, dx, dy, opts) {
    if (!C.canDodge(u)) return false;
    var l = Math.sqrt(dx * dx + dy * dy);
    if (!(l > 0.01)) { dx = -Math.cos(u.aim); dy = -Math.sin(u.aim); l = 1; }
    dx /= l; dy /= l;
    var p = findSpot(u, dx, dy, C.DODGE_DIST), d = G.dist2(u.x, u.y, p.x, p.y);
    if (S.sim === 'prep') { if (u.team === 0) p.x = Math.min(p.x, -G.map.penX); else p.x = Math.max(p.x, G.map.penX); d = G.dist2(u.x, u.y, p.x, p.y); }
    u.stam -= C.DODGE_COST; u.stamT = 0.9;
    u.rollDur = C.DODGE_DUR; u.rollT = u.rollDur; u.rollYaw = Math.atan2(dy, dx);
    emit('blink', { u: u, ab: 'vault', x0: u.x, y0: u.y, x1: p.x, y1: p.y });
    sfx('blink', u, 0.35);
    if (opts && opts.noMove) { stopCast(u); return true; }   // online: the player's own client moves them
    startDash(u, p.x, p.y, Math.max(120, d / u.rollDur), 'roll', null);
    return true;
  };
  // Auto-attack for player-controlled units is a stance you switch on. It starts when you: right-click an enemy, press the
  // attack key, use any hostile ability on your target, or are struck by your target. It stays on through a target's death
  // for a few seconds, so picking the next target keeps you swinging. Stealth always switches it off.
  function engage(u) {
    if (!u.alive || !u.target || u.stealth) return false;
    if (!u.autoOn) { u.autoOn = true; if (u.swingT > 0.25) u.swingT = 0.25; }     // the first swing comes promptly
    return true;
  }
  C.startAttack = function (u) { return !!u && engage(u); };
  C.stopAttack = function (u) { if (u) { u.autoOn = false; u.autoKeepT = 0; } };
  C.jump = function (u) {
    if (!u || !u.alive || u.dash || u.jz > 0 || u.ccs.stun || u.ccs.incap || u.ccs.root) return false;
    u.vz = 340; u.jz = 0.01;
    return true;
  };
  function stopCast(u, interrupted) {
    if (!u.cast) return;
    var id = u.cast.ab;
    u.cast = null;
    emit('castEnd', { u: u, ab: id, ok: false, interrupted: !!interrupted });
  }

  function face(u, t) {
    var dx = t.x - u.x;
    if (Math.abs(dx) > 4) u.dir = dx > 0 ? 1 : -1;
    u.aim = Math.atan2(t.y - u.y, t.x - u.x);
  }
  function lockAnim(u, anim, dur) {
    u.lockAnim = anim; u.animLock = dur; u.anim = anim; u.animT = 0;
    if (anim === 'attack') u.attackDur = dur;
  }

  /* ---------- firing & effects ---------- */
  function fire(u, ab, t, point) {
    if (!u.free) u.res = Math.max(0, u.res - ab.cost);
    // loot mode: nothing costs a resource, so nothing may be spammed back to back — instants get at least 3 s and cast-time spells at least 4 s of cooldown
    var cdv = ab.cd; if (u.free && !u.isMob) { var minCd = ab.cast > 0 ? 4 : 3; if (cdv < minCd) cdv = minCd; }
    if (cdv > 0) u.cds[ab.id] = cdv;
    if (!ab.offGcd && !(ab.cast > 0)) { u.gcd = u.gcdMax = 1; }
    var ctx = { stealth: u.stealth };
    if (u.stealth && !ab.keepStealth) breakStealth(u);
    lockAnim(u, ab.anim === 'attack' || ab.cast > 0 ? 'attack' : 'cast', ab.anim === 'attack' ? 0.42 : 0.34);
    u.animAb = ab.id;      // which ability the current attack/cast animation belongs to (for ability-specific animation)
    if (t && t !== u) face(u, t);
    u.lastAct = ab.id;
    var harmless = false;                                               // crowd control that damage would break does not start a fight
    if (ab.target === 'enemy' && !hasFx(ab, 'dmg')) { for (var hi = 0; hi < ab.fx.length; hi++) { var ha = ab.fx[hi].t === 'aura' && AU[ab.fx[hi].id]; if (ha && ha.breakOnDamage) harmless = true; } }
    if (ab.target === 'enemy' && !harmless && !ab.keepStealth) engage(u);          // any hostile ability on your target starts auto-attack
    else if (ab.target === 'self' && hasFx(ab, 'aoe') && u.target && G.dist(u, u.target) <= G.MELEE + 60) engage(u);   // so does a swing around you with your target in reach
    if (ab.proj) {
      spawnProj(u, ab, t, ctx);
      emit('launch', { u: u, ab: ab.id, kind: ab.proj });
      sfxAb(ab.id, 'launch', u);
      return;
    }
    var isCharge = hasFx(ab, 'charge');
    if (ab.target === 'enemy' && ab.range <= G.MELEE + 5) emit('melee', { u: u, target: t, ab: ab.id });
    sfxAb(ab.id, 'launch', u);
    if (!isCharge && (ab.target === 'enemy' || ab.target === 'ally') && t) {
      emit('impact', { ab: ab.id, kind: null, x: t.x, y: t.y, target: t, src: u });
      if (ab.range > G.MELEE + 5) sfxAb(ab.id, 'impact', t);
    }
    applyFx(u, ab, ab.fx, 0, t, point, ctx);
  }

  /* map devices: a launcher throws you to its landing point; a rune gate sends you to its twin. Both then recharge. */
  function useDevice(u) {
    var d = G.deviceAt(u.x, u.y, u.gz), key, x0 = u.x, y0 = u.y; if (!d) return;
    key = G.devKey(d); if (S.dev[key] > S.time) return;
    if (u.cast) stopCast(u, false);
    if (d.to != null) {                                    // rune gate
      var o = G.map.gates[d.to];
      S.dev[key] = S.dev[G.devKey(o)] = S.time + d.cd; S.devN++;
      u.x = o.x + o.ox; u.y = o.y + o.oy; u.jz = 0; u.vz = 0; u.gz = G.surfH(u.x, u.y, G.devZ(o)); u.z = u.gz; u.tp++; u.devT = S.t + 1;
      emit('blink', { u: u, ab: 'rune_gate', x0: x0, y0: y0, x1: u.x, y1: u.y }); emit('device', { id: key, u: u, x: x0, y: y0 }); sfx('gate', u, 0.6);
    } else {                                               // launcher
      S.dev[key] = S.time + d.cd; S.devN++;
      var z1 = d.tz != null ? d.tz : G.groundH(d.tx, d.ty), dl = G.dist2(d.x, d.y, d.tx, d.ty);
      u.dash = { x0: u.x, y0: u.y, x1: d.tx, y1: d.ty, t: 0, dur: d.dur || Math.max(0.7, dl / 300), kind: 'launch', onEnd: null, z0: u.gz, z1: z1, az: u.gz, arc: d.arc || 110 };
      u.devT = S.t + 1;
      emit('device', { id: key, u: u, x: d.x, y: d.y }); sfx('jump', u, 0.9);
    }
  }

  function inPillar(x, y, pad) {
    var obs = G.obsAt(x, y);
    for (var i = 0; i < obs.length; i++) {
      var dx = x - obs[i].x, dy = y - obs[i].y, r = obs[i].r + pad;
      if (dx * dx + dy * dy < r * r && G.solid(obs[i])) return true;
    }
    return false;
  }
  function findSpot(u, dx, dy, dist) {
    var l = Math.sqrt(dx * dx + dy * dy) || 1; dx /= l; dy /= l;
    for (var d = dist; d > 0; d -= 16) {
      var x = u.x + dx * d, y = u.y + dy * d;
      if (G.inArena(x, y, G.UNIT_R + 6) && !inPillar(x, y, G.UNIT_R + 4) && (!G.map.cliffs || G.groundH(x, y) <= u.z + 75)) return { x: x, y: y };   // never into a cliff face (a blink can gain about a jump's height)
    }
    return { x: u.x, y: u.y };
  }
  function startDash(u, x, y, speed, kind, onEnd) {
    var d = G.dist2(u.x, u.y, x, y);
    u.dash = { x0: u.x, y0: u.y, x1: x, y1: y, t: 0, dur: Math.max(0.08, d / speed), kind: kind, onEnd: onEnd || null };
    u.tp++;
    stopCast(u);
  }

  function applyFx(u, ab, list, i0, t, point, ctx) {
    for (var i = i0; i < list.length; i++) {
      var f = list[i], amt, x0 = u.x, y0 = u.y, p, dx, dy, l;
      switch (f.t) {
        case 'dmg':
          if (t && t.alive) {
            amt = G.rand(f.amt[0], f.amt[1]);
            if (f.execute && t.hp / t.maxHp < f.execute.below) amt *= f.execute.mul;
            if (ctx && ctx.stealth && ab.id === 'viper_strike') amt *= 1.5;
            if (f.perDot) { for (var di = 0; di < t.auras.length; di++) if (t.auras[di].def.dot && t.auras[di].src === u) amt += f.perDot; }
            var dealt = damage(u, t, amt, ab.school, ab.id, null);
            if (f.leech && dealt > 0 && u.alive) heal(u, u, dealt * f.leech, ab.id);
          }
          break;
        case 'heal':
          var ht = f.on === 'self' ? u : t;
          if (ht && ht.alive) heal(u, ht, f.pct ? ht.maxHp * f.pct : G.rand(f.amt[0], f.amt[1]), ab.id);
          break;
        case 'cleanse':
          removeAuras(u, function (a) { return a.kind === 'debuff' && (f.all || (f.dots && a.def.dot)); }, true);
          break;
        case 'aura':
          applyAura(u, f.on === 'self' ? u : t, f.id);
          break;
        case 'interrupt':
          if (t && t.alive) interrupt(u, t, f.lock);
          break;
        case 'res':
          u.res = Math.min(u.maxRes, u.res + f.amt);
          break;
        case 'charge':
          if (!t) break;
          dx = u.x - t.x; dy = u.y - t.y; l = Math.sqrt(dx * dx + dy * dy) || 1;
          p = { x: t.x + dx / l * 54, y: t.y + dy / l * 54 };
          emit('blink', { u: u, ab: ab.id, x0: x0, y0: y0, x1: p.x, y1: p.y });
          (function (rest) {
            startDash(u, p.x, p.y, 1900, 'charge', function () {
              if (t.alive) { emit('impact', { ab: ab.id, kind: null, x: t.x, y: t.y, target: t, src: u }); sfxAb(ab.id, 'impact', t); }
              applyFx(u, ab, list, rest, t, point, ctx);
            });
          })(i + 1);
          return;
        case 'blink':
          if (point) { dx = point.x - u.x; dy = point.y - u.y; }
          else if (u.move.x || u.move.y) { dx = u.move.x; dy = u.move.y; }
          else if (u.isPlayer && G.Input && G.Input.mouse) { dx = G.Input.mouse.x - u.x; dy = G.Input.mouse.y - u.y; }
          else if (u.target) { dx = u.x - u.target.x; dy = u.y - u.target.y; }
          else { dx = u.dir; dy = 0; }
          p = findSpot(u, dx, dy, f.dist);
          u.x = p.x; u.y = p.y; u.tp++;
          if (G.map.cliffs) { var bz = u.z; u.gz = G.surfH(p.x, p.y, bz + 75); u.jz = Math.max(0, bz - u.gz); u.z = u.gz + u.jz; }   // land on whatever is there: a ledge within reach, or fall
          emit('blink', { u: u, ab: ab.id, x0: x0, y0: y0, x1: p.x, y1: p.y });
          sfx('blink', u);
          break;
        case 'behind':
          if (!t) break;
          dx = t.x - u.x; dy = t.y - u.y; l = Math.sqrt(dx * dx + dy * dy) || 1;
          p = { x: t.x + dx / l * 50, y: t.y + dy / l * 50 };
          if (!G.inArena(p.x, p.y, G.UNIT_R + 4) || inPillar(p.x, p.y, G.UNIT_R)) p = { x: t.x - dx / l * 50, y: t.y - dy / l * 50 };
          if (G.map.cliffs && G.groundH(p.x, p.y) > t.gz + G.STEP) p = { x: t.x, y: t.y };      // the spot behind them is inside a cliff
          u.x = p.x; u.y = p.y; u.tp++; face(u, t);
          if (G.map.cliffs) { u.gz = G.surfH(p.x, p.y, t.gz + G.STEP); u.jz = 0; u.vz = 0; u.z = u.gz; }
          emit('blink', { u: u, ab: ab.id, x0: x0, y0: y0, x1: p.x, y1: p.y });
          sfx('blink', u);
          break;
        case 'leap':
          var tg = u.target && u.target.alive ? u.target : null;
          if (point) { dx = point.x - u.x; dy = point.y - u.y; }
          else if (tg) { dx = u.x - tg.x; dy = u.y - tg.y; }
          else { dx = -u.dir; dy = 0; }
          p = findSpot(u, dx, dy, f.dist);
          emit('blink', { u: u, ab: ab.id, x0: x0, y0: y0, x1: p.x, y1: p.y });
          startDash(u, p.x, p.y, Math.max(600, G.dist2(u.x, u.y, p.x, p.y) / 0.34), 'leap', null);
          break;
        case 'aoe':
          emit('aoe', { u: u, ab: ab.id, x: u.x, y: u.y, r: f.r });
          var us = S.units;
          for (var k = 0; k < us.length; k++) {
            var e = us[k];
            if (e.alive && e.team !== u.team && G.dist(u, e) <= f.r + G.UNIT_R && aoeOk(u, e)) applyFx(u, ab, f.fx, 0, e, null, ctx);
          }
          break;
        case 'trap':
          if (point) {
            S.zones.push({ kind: 'trap', ab: ab.id, x: point.x, y: point.y, r: f.r, t: 0, arm: f.arm, dur: f.dur, team: u.team, src: u, armed: false, fx: f.fx, x0: u.x, y0: u.y });
            sfx('trap', u);
          }
          break;
        case 'dispel':
          if (t) removeAuras(t, function (a) { return a.def.magic && a.kind === 'debuff'; }, true);
          break;
        case 'breakcc':
          removeAuras(u, function (a) { return a.kind === 'debuff' && (a.cc || (a.def.speed && a.def.speed < 1)); }, true);
          break;
        case 'breakroots':
          removeAuras(u, function (a) { return a.kind === 'debuff' && (a.cc === 'root' || (a.def.speed && a.def.speed < 1)); }, true);
          break;
      }
    }
  }

  // Spoils of War: an area ability only catches fighters you are actually fighting (your target, someone targeting you,
  // or anyone who traded blows with your team in the last 8 s), so farming creatures next to a stranger does not start a war.
  function aoeOk(u, e) {
    if (!S.mode || e.isMob || u.isMob) return true;
    if (u.target === e || e.target === u) return true;
    if (e.lastHitBy && e.lastHitBy.team === u.team && S.t - e.lastHurt < 8) return true;
    if (u.lastHitBy && u.lastHitBy.team === e.team && S.t - u.lastHurt < 8) return true;
    return false;
  }
  function spawnProj(u, ab, t, ctx, auto) {
    S.projectiles.push({
      ab: auto ? 'auto' : ab.id, kind: auto ? auto.proj : ab.proj,
      x: u.x + u.dir * 20, y: u.y, z: (u.z || 0) + 48, px: u.x, py: u.y, tx: t.x, ty: t.y,
      target: t, src: u, team: u.team, t: 0,
      color: auto ? G.SCHOOLS.physical : ab.color, speed: auto ? auto.projSpeed : ab.projSpeed,
      abObj: auto ? null : ab, auto: auto || null, ctx: ctx
    });
  }

  /* ---------- damage / healing / auras ---------- */
  function damage(src, tgt, amt, school, abId, opts) {
    if (!tgt.alive) return;
    var dot = opts && opts.dot, i, a;
    if (!dot && tgt.rollT > 0) { text(tgt, 'Dodge', 'immune', src.isPlayer || tgt.isPlayer, src); return 0; }
    if (auraFlag(tgt, 'immune')) { if (!dot) text(tgt, 'Immune', 'immune', src.isPlayer || tgt.isPlayer, src); return 0; }
    if (!dot && auraFlag(tgt, 'dodge') === school) { text(tgt, 'Dodge', 'immune', src.isPlayer || tgt.isPlayer, src); return 0; }
    for (i = 0; i < src.auras.length; i++) if (src.auras[i].def.dmgDone) amt *= src.auras[i].def.dmgDone;
    for (i = 0; i < tgt.auras.length; i++) if (tgt.auras[i].def.dmgTaken) amt *= tgt.auras[i].def.dmgTaken;
    amt *= G.DMG_MUL;   // global damage tuning (see 10-data.js)
    if (src.lvlMul) amt *= src.lvlMul;                                         // Spoils of War: fighter level
    if (src.ranks && src.ranks[abId] > 1) amt *= 1 + 0.15 * (src.ranks[abId] - 1);   // Spoils of War: ability rank
    if (S.bracket === 1 && G.DUEL) { var dt2 = (G.map.cliffs && G.DUEL_HIGH) || G.DUEL, dm = dt2[src.cls] && dt2[src.cls][tgt.cls]; if (dm) amt *= dm; }   // 1v1 only: per-matchup duel tuning
    if (src.team === 1 && !S.demo && !S.mode) amt *= S.diff.dmgMul;
    var crit = !dot && Math.random() < G.CRIT.chance;
    if (crit) amt *= G.CRIT.mul;
    amt = Math.round(amt);
    var absorbed = 0;
    for (i = tgt.auras.length - 1; i >= 0 && absorbed < amt; i--) {
      a = tgt.auras[i];
      if (a.absorb > 0) {
        var take = Math.min(a.absorb, amt - absorbed);
        a.absorb -= take; absorbed += take;
        if (a.absorb <= 0) { tgt.auras.splice(i, 1); emit('auraOff', { u: tgt, aura: a, broke: true }); }
      }
    }
    var dealt = amt - absorbed;
    tgt.hp -= dealt;
    if (dot && dealt > 0 && src.alive && src !== tgt) { var dl = auraFlag(src, 'dotLeech'); if (dl) heal(src, src, dealt * dl, abId); }
    src.stats.dmg += amt;
    src.lastDealt = S.t;
    tgt.lastHitBy = src;
    tgt.lastHurt = S.t;
    var mine = src.isPlayer || tgt.isPlayer;
    if (!dot) {
      // struck by an enemy: a player-controlled unit answers back (targets the attacker if it had no target, and starts swinging)
      if ((tgt.isPlayer || tgt.human) && tgt.alive && src.alive && src.team !== tgt.team && src !== tgt) {
        if (!tgt.target && tgt.isPlayer && C.visible(tgt, src)) tgt.target = src;
        if (tgt.target === src) { tgt.stealthHit = true; }
      }
      removeAuras(tgt, function (x) { return x.def.breakOnDamage || (x.def.breakChance > 0 && Math.random() < x.def.breakChance); }, false, true);
      tgt.flash = 1;
      // a stunned or imprisoned unit stays in its stun pose when struck (switching to the hit reaction made it look like the hit broke the stun)
      if (dealt > tgt.maxHp * 0.04 && tgt.animLock <= 0 && !tgt.cast && !C.isCC(tgt)) lockAnim(tgt, 'hit', 0.18);
      sfx(crit ? 'crit' : 'hit', tgt, mine ? 0.9 : 0.5);
    }
    if (tgt.stealth) breakStealth(tgt);
    if (tgt.stealthHit) { tgt.stealthHit = false; if (tgt.hp > 0) engage(tgt); }
    var rc = G.CLASSES[tgt.cls].resource;
    if (rc.onHitTaken && !dot) tgt.res = Math.min(tgt.maxRes, tgt.res + rc.onHitTaken);
    if (dealt > 0) emit('text', { x: tgt.x, y: tgt.y - 96, str: String(dealt), kind: crit ? 'crit' : 'dmg', mine: mine, u: tgt, src: src, dot: !!dot });
    else if (absorbed > 0) emit('text', { x: tgt.x, y: tgt.y - 96, str: 'Absorb', kind: 'absorb', mine: mine, u: tgt, src: src });
    if (tgt.hp <= 0) kill(tgt, src);
    return dealt;
  }

  function heal(src, tgt, amt, abId) {
    if (!tgt.alive) return;
    for (var i = 0; i < tgt.auras.length; i++) if (tgt.auras[i].def.healTaken) amt *= tgt.auras[i].def.healTaken;
    if (src.ranks && src.ranks[abId] > 1) amt *= 1 + 0.15 * (src.ranks[abId] - 1);
    amt *= (1 - S.dampening);
    var actual = Math.round(Math.min(amt, tgt.maxHp - tgt.hp));
    if (actual <= 0) return;
    tgt.hp += actual;
    src.stats.heal += actual;
    emit('heal', { target: tgt, amount: actual, ab: abId });
    emit('text', { x: tgt.x, y: tgt.y - 96, str: '+' + actual, kind: 'heal', mine: src.isPlayer || tgt.isPlayer, u: tgt, src: src });
  }

  function kill(u, src) {
    u.alive = false; u.hp = 0; u.cast = null; u.dash = null; u.jz = 0; u.vz = 0;
    for (var i = 0; i < u.auras.length; i++) emit('auraOff', { u: u, aura: u.auras[i], broke: false });
    u.auras.length = 0; u.stealth = false; u.absorb = 0; u.deadT = 0; u.vx = u.vy = 0;
    u.anim = 'dead'; u.animT = 0; u.selected = false;
    if (src && src !== u) { src.stats.kills++; if (!u.isMob) src.stats.pk = (src.stats.pk || 0) + 1; }
    emit('death', { u: u });
    sfx('death', u);
    if (S && S.mode && G.Spoils) { try { G.Spoils.onKill(u, src); } catch (e) { console.error('spoils kill', e); } }
    else if (S && !S.demo) {
      sfx(u.team === 1 ? 'cheer' : 'gasp', null, 0.8);
      announce(u.name + ' has fallen', u.team === 1 ? 'good' : 'bad');
    }
  }

  function breakStealth(u) {
    u.stealth = false;
    removeAuras(u, function (a) { return a.def.stealth; }, false);
  }

  function removeAuras(u, pred, showText, broke) {
    var n = 0;
    for (var i = u.auras.length - 1; i >= 0; i--) {
      var a = u.auras[i];
      if (pred(a)) { u.auras.splice(i, 1); n++; emit('auraOff', { u: u, aura: a, broke: !!broke || !!showText }); }
    }
    if (n) recomputeCC(u);
    return n;
  }

  function applyAura(src, tgt, id, durOverride) {
    var def = AU[id];
    if (!def || !tgt || !tgt.alive) return false;
    var selfCC = def.cc && def.kind === 'buff';      // a freeze you put on yourself (Hoarfrost Shell)
    if (def.kind === 'debuff' && auraFlag(tgt, 'immune')) { text(tgt, 'Immune', 'immune', src.isPlayer || tgt.isPlayer, src); return false; }
    var hardCC = def.cc && def.cc !== 'silence' && !selfCC;
    if ((hardCC || (def.speed && def.speed < 1 && def.kind === 'debuff')) && C.hasAura(tgt, 'unbound')) {
      if (hardCC) text(tgt, 'Immune', 'immune', src.isPlayer || tgt.isPlayer, src);
      return false;
    }
    var dur = durOverride || def.dur;
    if (def.dr) {
      var d = tgt.dr[def.dr];
      if (d.n >= 3) { text(tgt, 'Immune', 'immune', src.isPlayer || tgt.isPlayer, src); return false; }
      dur *= DR_MULT[d.n]; d.n++; d.t = 16 + dur;
    }
    for (var i = tgt.auras.length - 1; i >= 0; i--) if (tgt.auras[i].id === id) tgt.auras.splice(i, 1);
    var tick = def.dot ? def.dot.every : def.hot ? def.hot.every : 0;
    var a = {
      id: id, name: def.name, kind: def.kind, cc: def.cc || null, t: dur, dur: dur, src: src, vis: def.vis, icon: def.icon,
      absorb: def.absorb ? Math.round(def.absorb * (1 - S.dampening)) : 0, tickT: tick, def: def
    };
    tgt.auras.push(a);
    emit('auraOn', { u: tgt, aura: a });
    if ((hardCC || selfCC) && def.cc !== 'root') stopCast(tgt, selfCC ? false : true);
    if (def.cc && !selfCC) {
      if (hardCC) { src.stats.cc++; sfx('stun', tgt, 0.8); }
      if (id !== 'interrupted') text(tgt, def.cc === 'fear' ? def.name : (CC_TEXT[def.cc] || def.name), 'cc', src.isPlayer || tgt.isPlayer, src);
    }
    if (def.stealth) {
      tgt.stealth = true; sfx('stealth', tgt);
      tgt.stealthGrace = S.t + 1.5;
      tgt.autoOn = false; tgt.autoKeepT = 0;   // entering stealth stops auto-attack; your target stays locked
      var us = S.units;
      for (var k = 0; k < us.length; k++) {
        if (us[k].team !== tgt.team && us[k].target === tgt) { us[k].target = null; if (us[k].cast && us[k].cast.target === tgt) stopCast(us[k]); }
      }
      tgt.selected = false;
    }
    if (def.absorb) sfx('shield', tgt, 0.7);
    recomputeCC(tgt);
    return true;
  }
  E.applyAura = applyAura;
  E.recomputeCC = recomputeCC;
  E.use = function (state) { S = G.state = state; };      // netcode: point the rules at a mirrored state
  C.resolve = function (u, abId, target) { var ab = A[abId]; return ab ? resolveTarget(u, ab, target) : null; };
  E.makeAI = function (u, difficulty) { u.human = false; if (G.AI && G.AI.create) { try { u.brain = G.AI.create(u, difficulty || 'normal'); } catch (e) { } } };

  function interrupt(src, tgt, lock) {
    if (!tgt.cast) return;
    if (auraFlag(tgt, 'noInterrupt')) { text(tgt, 'Immune', 'immune', src.isPlayer || tgt.isPlayer, src); return; }
    stopCast(tgt, true);
    applyAura(src, tgt, 'interrupted', lock);
    src.stats.cc++;
    emit('interrupt', { u: src, target: tgt });
    sfx('interrupt', tgt);
    text(tgt, 'Interrupted', 'cc', src.isPlayer || tgt.isPlayer, src);
  }

  function recomputeCC(u) {
    var c = u.ccs; c.stun = c.incap = c.fear = c.root = c.silence = false; c.slow = 1;
    var slow = 1, haste = 1, absorb = 0;
    for (var i = 0; i < u.auras.length; i++) {
      var a = u.auras[i];
      if (a.cc) c[a.cc] = true;
      var sp = a.def.speed;
      if (sp) { if (sp < 1) slow = Math.min(slow, sp); else haste = Math.max(haste, sp); }
      absorb += a.absorb || 0;
    }
    c.slow = slow * haste;
    u.absorb = absorb;
  }

  /* ---------- match setup ---------- */
  function mkUnit(cls, team, idx, n, isPlayer, name) {
    var c = G.CLASSES[cls], ys = n === 1 ? [10] : n === 2 ? [10, 82] : [10, -62, 82];
    var x = (team ? 1 : -1) * (G.map.spawnX + (n === 3 && idx === 0 ? 35 : 0));
    return {
      id: nextId++, team: team, cls: cls, name: name, isPlayer: !!isPlayer,
      x: x, y: ys[idx], vx: 0, vy: 0, dir: team ? -1 : 1, aim: team ? Math.PI : 0,
      alive: true, hp: c.hp, maxHp: c.hp, res: c.resource.start, maxRes: c.resource.max, absorb: 0,
      anim: 'idle', animT: Math.random() * 3, attackDur: 0.4, cast: null, gcd: 0, gcdMax: 1, cds: {}, auras: [],
      ccs: { stun: false, incap: false, fear: false, root: false, silence: false, slow: 1 },
      stealth: false, target: null, friend: null, flash: 0, selected: false, hover: false,
      stats: { dmg: 0, heal: 0, cc: 0, kills: 0 },
      dr: { stun: { n: 0, t: 0 }, incap: { n: 0, t: 0 }, root: { n: 0, t: 0 } },
      move: { x: 0, y: 0 }, deadT: 0, scale: 1,
      swingT: 0.6, animLock: 0, lockAnim: null, dash: null, z: 0, jz: 0, gz: 0, vz: 0, tp: 0, human: false, stam: 100, stamT: 0, rollT: 0, rollDur: 0.42, rollYaw: 0, fearT: 0, fearA: 0,
      autoOn: false, animAb: null, brain: null, lastHitBy: null, lastHurt: -99, lastDealt: -99, oocT: 0, lastAct: null, queued: null
    };
  }

  var mkUnit0 = mkUnit;
  mkUnit = function () { var u = mkUnit0.apply(null, arguments); u.gz = G.groundH(u.x, u.y); u.z = u.gz; return u; };
  var DPS = ['vanguard', 'arcanist', 'shade', 'ranger', 'blightcaller', 'grovekeeper'];
  function compose(n, lead, picks) {
    // lead = fixed first class (player) or null. picks = optional explicit classes for the other slots.
    var out = lead ? [lead] : [], i;
    if (picks) for (i = 0; i < picks.length && out.length < n; i++) if (picks[i] && G.CLASSES[picks[i]]) out.push(picks[i]);
    while (out.length < n) {
      var hasHealer = out.indexOf('lightwarden') >= 0;
      if (n > 1 && !hasHealer && out.length === n - 1 && (n === 3 || Math.random() < 0.6)) { out.push('lightwarden'); continue; }
      var pool = DPS.filter(function (c) { return out.indexOf(c) < 0; });
      out.push(G.pick(pool.length ? pool : DPS));
    }
    return out;
  }
  function composeEnemy(n, allies, picks) {
    if (picks && picks.length) return compose(n, null, picks);
    var healer = allies.indexOf('lightwarden') >= 0, out = [];
    if (n === 1) return [G.pick(allies[0] === 'lightwarden' ? G.CLASS_ORDER : DPS)];
    while (out.length < n - (healer ? 1 : 0)) {
      var pool = DPS.filter(function (c) { return out.indexOf(c) < 0; });
      out.push(G.pick(pool));
    }
    if (healer) out.push('lightwarden');
    return out;
  }

  E.newMatch = function (cfg, demo) {
    if (cfg && cfg.mode === 'spoils' && G.Spoils) { nextId = 1; S = G.state = G.Spoils.newMatch(cfg, mkUnit); S.units.forEach(recomputeCC); return S; }
    var n = cfg.bracket || 1, used = {}, i;
    G.setMap(G.MAPS[cfg.map] ? cfg.map : G.pick(G.MAP_ORDER)); G.mapT = 0;
    function nm(cls) {
      var pool = G.NAMES[cls].filter(function (x) { return !used[x]; });
      var v = G.pick(pool.length ? pool : G.NAMES[cls]); used[v] = 1; return v;
    }
    var t0 = compose(n, demo ? null : cfg.cls, cfg.allies);
    var t1 = composeEnemy(n, t0, cfg.enemies);
    S = G.state = {
      map: G.map.id, phase: demo ? 'menu' : 'prep', sim: 'prep', demo: !!demo, phaseT: demo ? 1.5 : 6, time: 0, t: 0,
      gate: 0, dampening: 0, dev: {}, devN: 0, bracket: n, units: [], player: null, projectiles: [], zones: [], winner: null,
      cfg: cfg, diff: G.DIFFICULTY[cfg.difficulty] || G.DIFFICULTY.normal, resultShown: false
    };
    for (i = 0; i < n; i++) {
      var p = !demo && i === 0;
      var u = mkUnit(t0[i], 0, i, n, p, p ? 'You' : nm(t0[i]));
      if (p) S.player = u;
      S.units.push(u);
    }
    for (i = 0; i < n; i++) S.units.push(mkUnit(t1[i], 1, i, n, false, nm(t1[i])));
    S.units.forEach(function (u) {
      if (!u.isPlayer && G.AI && G.AI.create) {
        try { u.brain = G.AI.create(u, demo ? 'normal' : (u.team === 1 ? cfg.difficulty : 'normal')); } catch (e) { console.error('ai create', e); }
      }
      if (u.cls === 'shade') applyAura(u, u, 'veil', 600);
      recomputeCC(u);
    });
    if (S.player) S.player.friend = null;
    return S;
  };

  // Online rooms: slots = [{team, cls, name, human, pid}] (already padded with AI to bracket size per team)
  E.newMatchCustom = function (cfg) {
    var n = cfg.bracket || 1, cnt = [0, 0];
    G.setMap(G.MAPS[cfg.map] ? cfg.map : G.pick(G.MAP_ORDER)); G.mapT = 0;
    S = G.state = {
      map: G.map.id, phase: 'prep', sim: 'prep', demo: false, net: true, phaseT: 7, time: 0, t: 0,
      gate: 0, dampening: 0, dev: {}, devN: 0, bracket: n, units: [], player: null, projectiles: [], zones: [], winner: null,
      cfg: cfg, diff: { label: 'Online', react: 0.45, mistake: 0.15, dmgMul: 1 }, resultShown: false
    };
    cfg.slots.forEach(function (sl) {
      var u = mkUnit(sl.cls, sl.team, cnt[sl.team]++, n, false, sl.name);
      u.human = !!sl.human; u.pid = sl.pid || null;
      S.units.push(u);
    });
    S.units.forEach(function (u) {
      if (!u.human && G.AI && G.AI.create) { try { u.brain = G.AI.create(u, cfg.difficulty || 'normal'); } catch (e) { console.error('ai create', e); } }
      if (u.cls === 'shade') applyAura(u, u, 'veil', 600);
      recomputeCC(u);
    });
    return S;
  };

  /* ---------- per-frame simulation ---------- */
  function fallbackAI(u) {
    // only used if the AI module failed to load
    var es = C.enemies(u), best = null, bd = 1e9, i;
    for (i = 0; i < es.length; i++) { var d = G.dist(u, es[i]); if (d < bd) { bd = d; best = es[i]; } }
    u.target = best; u.move.x = u.move.y = 0;
    if (!best) return;
    var want = G.CLASSES[u.cls].auto && G.CLASSES[u.cls].auto.kind === 'melee' ? 70 : 480;
    if (!u.cast && bd > want) { u.move.x = (best.x - u.x) / bd; u.move.y = (best.y - u.y) / bd; }
    var ids = G.CLASSES[u.cls].abilities;
    var id = ids[Math.floor(Math.random() * ids.length)], ab = A[id];
    if (ab.target === 'ground') C.cast(u, id, null, { x: best.x, y: best.y }); else C.cast(u, id);
  }

  function updateUnit(u, dt) {
    var i, a, cls = G.CLASSES[u.cls];
    if (!u.alive) { u.deadT += dt; u.animT += dt; u.anim = 'dead'; u.flash = 0; return; }
    // timers
    if (u.gcd > 0) u.gcd = Math.max(0, u.gcd - dt);
    for (var k in u.cds) if (u.cds[k] > 0) u.cds[k] = Math.max(0, u.cds[k] - dt);
    if (u.flash > 0) u.flash = Math.max(0, u.flash - dt * 5);
    if (u.rollT > 0) u.rollT = Math.max(0, u.rollT - dt);
    if (u.stamT > 0) u.stamT -= dt; else if (u.stam < 100) u.stam = Math.min(100, u.stam + 24 * dt);
    for (k in u.dr) { var d = u.dr[k]; if (d.n > 0) { d.t -= dt; if (d.t <= 0) d.n = 0; } }
    // auras
    for (i = u.auras.length - 1; i >= 0; i--) {
      a = u.auras[i]; if (!a) continue;
      a.t -= dt;
      if (a.tickT > 0 && S.sim === 'fight') {
        a.tickT -= dt;
        if (a.tickT <= 0) {
          if (a.def.dot) { a.tickT += a.def.dot.every; damage(a.src, u, a.def.dot.amount, a.def.dot.school, a.icon, { dot: true }); }
          else if (a.def.hot) { a.tickT += a.def.hot.every; heal(a.src, u, a.def.hot.amount, a.icon); }
          if (!u.alive) return;
          if (u.auras[i] !== a) continue;
        }
      }
      if (a.t <= 0) {
        u.auras.splice(i, 1);
        emit('auraOff', { u: u, aura: a, broke: false });
        if (a.def.stealth) u.stealth = false;
      }
    }
    recomputeCC(u);
    var cc = u.ccs;
    if (S.sim === 'fight') u.res = G.clamp(u.res + cls.resource.regen * dt, 0, u.maxRes);
    // out of combat = no damage taken for 6 seconds
    u.ooc = S.sim === 'fight' && S.t - u.lastHurt >= C.OOC_TIME;
    if (u.ooc && S.mode) {
      if (u.hp < u.maxHp && !u.isMob) { u.oocT += dt; if (u.oocT >= 1) { u.oocT -= 1; heal(u, u, u.maxHp * 0.03, 'unbroken'); } } else u.oocT = 0;
    } else if (u.ooc) {
      if (u.cls === 'vanguard' && u.hp < u.maxHp) {           // Vanguard: second wind, 5% health per second
        u.oocT += dt;
        if (u.oocT >= 1) { u.oocT -= 1; heal(u, u, u.maxHp * 0.05, 'iron_resolve'); }
      } else u.oocT = 0;
      // Shade: slips back into stealth (also needs 6 s without dealing damage, or it would re-vanish between every strike)
      if (u.cls === 'shade' && !u.stealth && !u.cast && !u.dash && S.t - u.lastDealt >= C.OOC_TIME && !(cc.stun || cc.incap || cc.fear)) applyAura(u, u, 'veil', 600);
    } else u.oocT = 0;
    // target validity
    if (u.target && (!u.target.alive || !C.visible(u, u.target))) { u.target = null; }
    if (!u.target) { if (u.autoOn) { u.autoOn = false; u.autoKeepT = S.t + 6; } }
    else if (!u.autoOn && u.autoKeepT > S.t && (u.isPlayer || u.human) && u.target.team !== u.team) { if (engage(u)) u.autoKeepT = 0; }   // picked a new target soon after the last one fell: keep attacking
    if (u.friend && !u.friend.alive) u.friend = null;

    // movement
    var mx = 0, my = 0, ox = u.x, oy = u.y;
    if (u.dash) {
      var ds = u.dash; ds.t += dt;
      var f = Math.min(1, ds.t / ds.dur);
      var fe = ds.kind === 'roll' ? 1 - (1 - f) * (1 - f) : f;   // rolls burst out fast, then settle
      u.x = ds.x0 + (ds.x1 - ds.x0) * fe; u.y = ds.y0 + (ds.y1 - ds.y0) * fe;
      u.jz = ds.kind === 'leap' ? Math.sin(f * Math.PI) * 46 : 0;
      if (ds.kind === 'launch') { ds.az = ds.z0 + (ds.z1 - ds.z0) * (f * f * (3 - 2 * f)) + Math.sin(f * Math.PI) * ds.arc; if (f >= 1) { u.gz = ds.z1; } }
      if (Math.abs(ds.x1 - ds.x0) > 6 && ds.kind === 'charge') u.dir = ds.x1 > ds.x0 ? 1 : -1;
      if (f >= 1) { u.dash = null; u.jz = 0; u.vz = 0; u.tp++; if (ds.onEnd) ds.onEnd(); }
    } else {
      if (cc.stun || cc.incap) { /* frozen */ }
      else if (cc.fear) {
        u.fearT -= dt;
        if (u.fearT <= 0) { u.fearA = Math.random() * G.TAU; u.fearT = 0.55 + Math.random() * 0.4; }
        mx = Math.cos(u.fearA) * 0.6; my = Math.sin(u.fearA) * 0.6;
      } else {
        mx = u.move.x; my = u.move.y;
        var ml = Math.sqrt(mx * mx + my * my);
        if (ml > 1) { mx /= ml; my /= ml; }
      }
      if (cc.root) { mx = my = 0; }
      if ((mx || my) && u.cast && !cc.fear) stopCast(u, false);
      if (u.glide) G.glideMove(u, mx, my, (u.speed || cls.speed) * 2.6, dt);        // gliding: steer with momentum
      else if (mx || my) {
        var sp = (u.speed || cls.speed) * cc.slow;
        u.x += mx * sp * dt; u.y += my * sp * dt;
      }
    }
    // jumping (cosmetic hop, like any MMO): simple ballistic arc while not dashing
    if (u.glide) {                       // loot mode drop-in: a steady, steerable descent
      u.jz -= G.glideRate(u) * dt; u.vz = 0;
      if (u.jz <= 0) { u.jz = 0; u.glide = 0; u.gvx = u.gvy = 0; emit('blink', { u: u, ab: 'vault', x0: u.x, y0: u.y, x1: u.x, y1: u.y }); sfx('land', u, 0.7); }
    } else if (!u.dash && (u.jz > 0 || u.vz > 0)) {
      u.jz += u.vz * dt; u.vz -= 980 * dt;
      if (u.jz <= 0) { u.jz = 0; u.vz = 0; }
    }
    // collisions
    var obs = G.obsAt(u.x, u.y), ur = G.UNIT_R * (u.scale > 1 ? u.scale : 1);      // big creatures need more room
    for (i = 0; i < obs.length; i++) {
      var dx = u.x - obs[i].x, dy = u.y - obs[i].y, rr = obs[i].r + ur, d2 = dx * dx + dy * dy;
      if (d2 < rr * rr && G.solid(obs[i])) {
        var dl = Math.sqrt(d2) || 1;
        u.x = obs[i].x + dx / dl * rr; u.y = obs[i].y + dy / dl * rr;
        if (u.dash && u.dash.kind === 'charge') { /* slide round */ }
      }
    }
    G.clampArena(u, G.UNIT_R + 4);
    if (S.sim === 'prep' && !S.mode) { // stay in the starting pen until the gates open
      if (u.team === 0) u.x = Math.min(u.x, -G.map.penX); else u.x = Math.max(u.x, G.map.penX);
    }
    // layered maps: ledges stop you, edges drop you, and launchers / rune gates carry you
    if (G.map.cliffs) {
      if (u.dash && u.dash.kind === 'launch') { u.gz = G.surfH(u.x, u.y, u.dash.az); u.jz = Math.max(0, u.dash.az - u.gz); }   // thrown by a launcher: follow its arc
      else G.cliffMove(u, ox, oy);                           // sets u.gz (the surface under the feet: ground or a bridge)
      if (S.sim === 'fight' && !u.dash && !(u.jz > 0) && !cc.stun && !cc.incap && !cc.root && !(u.devT > S.t)) useDevice(u);
    } else u.gz = G.groundH(u.x, u.y);
    // multi-level maps: u.z is the absolute height of the feet (surface + jump/leap offset)
    u.z = u.gz + u.jz; u.sepX = u.x; u.sepY = u.y;
    if (dt > 0) {
      var nvx = (u.x - ox) / dt, nvy = (u.y - oy) / dt;
      u.vx += (nvx - u.vx) * Math.min(1, dt * 14); u.vy += (nvy - u.vy) * Math.min(1, dt * 14);
    }

    // casting
    if (u.cast) {
      var cs = u.cast, ab = A[cs.ab], t = cs.target;
      cs.t += dt;
      if (t && t !== u) {
        face(u, t);
        if (!t.alive || !C.visible(u, t)) { stopCast(u, false); }
      }
      if (u.cast && cs.t >= cs.dur) {
        u.cast = null;
        var ok = true;
        if (t && t !== u) {
          if (G.dist(u, t) > ab.range * 1.25 || !C.los(u.x, u.y, t.x, t.y)) ok = false;
        }
        if (!u.free && u.res < ab.cost) ok = false;
        emit('castEnd', { u: u, ab: cs.ab, ok: ok });
        if (ok) fire(u, ab, t, cs.point);
        else if (u.isPlayer && G.UI && G.UI.error) G.UI.error('Target not in line of sight');
      }
    }

    // auto-attack
    if (u.swingT > 0) u.swingT -= dt;
    var au = u.auto || cls.auto, tg = u.target;
    // players only auto-attack once they have engaged (used an attack, or right-clicked the enemy); merely having a target does nothing
    if (au && ((!u.isPlayer && !u.human) || u.autoOn) && S.sim === 'fight' && u.swingT <= 0 && tg && tg.alive && tg.team !== u.team && !u.stealth && !u.cast && !u.dash &&
      !(cc.stun || cc.incap || cc.fear) && !hasBreakable(tg)) {
      var dd = G.dist(u, tg);
      if (dd <= au.range + 6 && (au.kind === 'melee' ? C.reach(u, tg) : C.los(u.x, u.y, tg.x, tg.y, u.z, tg.z))) {
        u.swingT = au.swing;
        face(u, tg);
        if (u.animLock <= 0) { lockAnim(u, 'attack', 0.36); u.animAb = 'auto'; }
        if (au.kind === 'melee') {
          emit('melee', { u: u, target: tg, ab: 'auto' });
          sfxAb('auto_' + u.cls, 'launch', u);
          u.res = Math.min(u.maxRes, u.res + (au.gain || 0));
          damage(u, tg, G.rand(au.dmg[0], au.dmg[1]), au.school, 'auto', null);
        } else {
          spawnProj(u, null, tg, null, au);
          emit('launch', { u: u, ab: 'auto', kind: au.proj });
          sfxAb('auto_' + u.cls, 'launch', u);
        }
      }
    }

    // facing + animation state
    var spd = Math.sqrt(u.vx * u.vx + u.vy * u.vy);
    if (!u.cast && u.animLock <= 0 && spd > 30 && Math.abs(u.vx) > 12) u.dir = u.vx > 0 ? 1 : -1;
    else if (tg && tg.alive && spd < 30 && !C.isCC(u)) face(u, tg);
    if (spd > 30 && !(tg && tg.alive)) u.aim = Math.atan2(u.vy, u.vx);
    if (u.animLock > 0) u.animLock -= dt;
    var want;
    if (cc.stun || cc.incap) want = 'stun';
    else if (u.cast) want = 'cast';
    else if (u.animLock > 0) want = u.lockAnim;
    else if (spd > 30 || u.dash) want = 'run';
    else want = 'idle';
    if (want !== u.anim) { u.anim = want; u.animT = 0; } else u.animT += dt;
    if (u.cast) u.animT = u.cast.t;
  }

  function updateProjectiles(dt) {
    var ps = S.projectiles;
    for (var i = ps.length - 1; i >= 0; i--) {
      var p = ps[i], t = p.target;
      p.t += dt;
      if (!t || !t.alive || p.t > 6) { ps.splice(i, 1); continue; }
      p.tx = t.x; p.ty = t.y;
      var dx = p.tx - p.x, dy = p.ty - p.y, d = Math.sqrt(dx * dx + dy * dy), step = p.speed * dt;
      p.px = p.x; p.py = p.y;
      if (d <= step + 14) {
        p.x = p.tx; p.y = p.ty;
        ps.splice(i, 1);
        emit('impact', { ab: p.ab, kind: p.kind, x: t.x, y: t.y, target: t, src: p.src });
        if (p.auto) {
          sfxAb('auto_' + p.src.cls, 'impact', t);
          damage(p.src, t, G.rand(p.auto.dmg[0], p.auto.dmg[1]), p.auto.school, 'auto', null);
        } else {
          sfxAb(p.ab, 'impact', t);
          applyFx(p.src, p.abObj, p.abObj.fx, 0, t, null, p.ctx);
        }
      } else { p.x += dx / d * step; p.y += dy / d * step; p.z += ((t.z || 0) + 48 - p.z) * Math.min(1, step / d); }
    }
  }

  function updateZones(dt) {
    var zs = S.zones, us = S.units;
    for (var i = zs.length - 1; i >= 0; i--) {
      var z = zs[i];
      z.t += dt;
      if (!z.armed && z.t >= z.arm) { z.armed = true; emit('trapArmed', { zone: z }); }
      if (z.t > z.dur) { zs.splice(i, 1); continue; }
      if (!z.armed) continue;
      for (var k = 0; k < us.length; k++) {
        var u = us[k];
        if (u.alive && u.team !== z.team && !u.dash && G.dist2(u.x, u.y, z.x, z.y) < z.r) {
          zs.splice(i, 1);
          emit('trapTrigger', { zone: z, target: u });
          sfx('trap', u);
          applyFx(z.src, A[z.ab], z.fx, 0, u, null, null);
          break;
        }
      }
    }
  }

  function separate() {
    var us = S.units;
    for (var i = 0; i < us.length; i++) for (var j = i + 1; j < us.length; j++) {
      var a = us[i], b = us[j];
      if (!a.alive || !b.alive || a.dash || b.dash || (a.asleep && b.asleep)) continue;
      if (G.map.cliffs && Math.abs(a.z - b.z) > 40) continue;          // on different levels
      var dx = b.x - a.x; if (dx > 30 || dx < -30) continue;
      var dy = b.y - a.y, d2 = dx * dx + dy * dy, min = 30;
      if (d2 < min * min) {
        var d = Math.sqrt(d2) || 0.01, push = (min - d) * 0.5;
        if (d < 0.02) { dx = 1; dy = 0; d = 1; }
        var fa = (a.ccs.stun || a.ccs.incap || a.ccs.root) ? 0 : 1, fb = (b.ccs.stun || b.ccs.incap || b.ccs.root) ? 0 : 1;
        if (!fa && !fb) continue;
        var ta = fa / (fa + fb), tb = fb / (fa + fb);
        a.x -= dx / d * push * 2 * ta; a.y -= dy / d * push * 2 * ta;
        b.x += dx / d * push * 2 * tb; b.y += dy / d * push * 2 * tb;
      }
    }
  }

  E.update = function (dt) {
    if (!S) return;
    var us = S.units, i, u;
    S.t += dt;
    if (S.sim === 'prep') {
      S.phaseT -= dt;
      if (S.phaseT <= 0) {
        S.sim = 'fight'; S.phaseT = 0;
        if (!S.mode) { emit('gateOpen', {}); sfx('gate', null); }
        sfx('fight', null);
      }
    } else if (S.gate < 1) S.gate = Math.min(1, S.gate + dt / 1.1);

    if (S.sim === 'fight') {
      S.time += dt; G.mapT = S.time;
      var dd = S.mode ? 1e9 : (DAMP_DELAY[S.bracket] || 40);
      S.dampening = S.time > dd ? Math.min(1, (S.time - dd) / 75) : 0;
      if (S.time > dd + 150) { // sudden death: the arena itself turns on everyone
        S.sd = (S.sd || 0) + dt;
        if (S.sd > 1) { S.sd = 0; for (i = 0; i < us.length; i++) if (us[i].alive) { us[i].hp -= us[i].maxHp * 0.05; if (us[i].hp <= 0) kill(us[i], null); } }
      }
      for (i = 0; i < us.length; i++) {
        u = us[i];
        if (u.alive && !u.isPlayer && !u.human) {
          if (S.mode) { try { G.Spoils.think(u, S, dt); } catch (e) { if (!E.aiWarn) { E.aiWarn = 1; console.error('spoils ai', e); } } }
          else if (u.brain && G.AI && G.AI.update) {
            try { G.AI.update(u.brain, u, S, dt); }
            catch (e) { if (!E.aiWarn) { E.aiWarn = 1; console.error('ai update', e); } fallbackAI(u); }
          } else if (Math.random() < 0.2) fallbackAI(u);
        }
      }
    } else {
      for (i = 0; i < us.length; i++) if (!us[i].isPlayer && !us[i].human) { us[i].move.x = us[i].move.y = 0; }
    }
    for (i = 0; i < us.length; i++) updateUnit(us[i], dt);
    separate();
    // units shoving each other apart must never end up inside a rock, tree or pillar: settle everyone against the scenery again
    for (i = 0; i < us.length; i++) {
      u = us[i]; if (!u.alive || u.asleep) continue;
      if (G.map.cliffs && G.surfH(u.x, u.y, u.gz + u.jz) - (u.gz + u.jz) > G.STEP) { u.x = u.sepX; u.y = u.sepY; }      // never shoved up a ledge
      var ob2 = G.obsAt(u.x, u.y), ur2 = G.UNIT_R * (u.scale > 1 ? u.scale : 1), oi, moved = false;
      for (oi = 0; oi < ob2.length; oi++) {
        var ox = u.x - ob2[oi].x, oy = u.y - ob2[oi].y, orr = ob2[oi].r + ur2, od2 = ox * ox + oy * oy;
        if (od2 < orr * orr && G.solid(ob2[oi])) { var ol = Math.sqrt(od2) || 1; u.x = ob2[oi].x + ox / ol * orr; u.y = ob2[oi].y + oy / ol * orr; moved = true; }
      }
      if (moved) G.clampArena(u, G.UNIT_R + 4);
    }
    if (S.sim === 'fight') { updateProjectiles(dt); updateZones(dt); }

    if (S.mode && G.Spoils) { try { G.Spoils.update(S, dt); } catch (e) { if (!E.spWarn) { E.spWarn = 1; console.error('spoils update', e); } } }
    if (S.mode) {
      if (S.sim === 'over') S.phaseT += dt;
      else if (S.sim === 'fight' && S.done) {
        S.sim = 'over'; S.phaseT = 0; S.projectiles.length = 0;
        for (i = 0; i < us.length; i++) { us[i].cast = null; us[i].target = null; us[i].selected = false; us[i].move.x = us[i].move.y = 0; }
        if (S.winner === 0) emit('victory', { team: 0 });
        sfx(S.winner === 0 ? 'victory' : 'defeat', null);
      }
    } else if (S.sim === 'fight') {
      var a0 = 0, a1 = 0;
      for (i = 0; i < us.length; i++) if (us[i].alive) { if (us[i].team === 0) a0++; else a1++; }
      if (a0 === 0 || a1 === 0) {
        S.sim = 'over'; S.phaseT = 0; S.winner = a0 > 0 ? 0 : 1;
        S.projectiles.length = 0;
        for (i = 0; i < us.length; i++) { us[i].cast = null; us[i].target = null; us[i].selected = false; }
        emit('victory', { team: S.winner });
        if (!S.demo) { sfx(S.winner === 0 ? 'victory' : 'defeat', null); if (S.winner === 0) sfx('cheer', null); }
      }
    } else if (S.sim === 'over') S.phaseT += dt;
    S.phase = S.demo ? 'menu' : S.sim;
  };

  E.kill = function (u, src) { if (u && u.alive) kill(u, src || null); };
  E.heal = heal; E.announce = announce; E.emit = emit; E.sfx = sfx;
  E.result = function () {
    if (S.mode && G.Spoils) return G.Spoils.result(S);
    return {
      win: S.winner === 0, bracket: S.bracket, duration: S.time,
      units: S.units.map(function (u) {
        return { id: u.id, name: u.name, cls: u.cls, team: u.team, isPlayer: u.isPlayer, dmg: Math.round(u.stats.dmg), heal: Math.round(u.stats.heal), cc: u.stats.cc, kills: u.stats.kills, alive: u.alive };
      })
    };
  };
  E.state = function () { return S; };
})();
