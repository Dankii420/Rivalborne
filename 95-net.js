/* 95-net.js — online multiplayer client: lobby UI + snapshot mirroring + local movement prediction.
   Only does anything when the page is served by the game server (server.js), which exposes a WebSocket at /ws. */
(function () {
  'use strict';
  var G = window.G, C = G.Combat, E = G.Engine;
  var N = G.Net = { active: false, inRoom: false, available: false, wantOnline: false };
  var ANIMS = ['idle', 'run', 'cast', 'attack', 'hit', 'stun', 'dead'];
  var ws = null, room = null, myPid = 0, myId = 0, myTeam = 0, swap = false;
  var S = null, units = {}, projs = {}, zones = {}, me = null;
  var ackTp = 0, sendT = 0, driftT = 0, lastCfg = { cls: 'vanguard', bracket: 2, difficulty: 'normal' };
  var els = {}, pendingJoin = null, myName = 'Player';
  try { myName = localStorage.getItem('aca_name') || 'Player'; } catch (e) { }

  function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
  N.send = send;
  function T(team) { return swap ? 1 - team : team; }   // your own team is always shown as team 0 (azure)

  /* ================= connection ================= */
  function connect() {
    if (!/^https?:$/.test(location.protocol)) return;
    var url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
    try { ws = new WebSocket(url); } catch (e) { ws = null; return; }
    ws.onopen = function () {
      N.available = true; showOnlineButton(true);
      var h = (location.hash || '').replace('#', '').toUpperCase();
      if (/^[A-Z]{4}$/.test(h)) { pendingJoin = h; openLobby(lastCfg); }
    };
    ws.onmessage = function (ev) {
      var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.t === 's') { if (N.active) onSnap(m); }
      else if (m.t === 'room') onRoom(m);
      else if (m.t === 'start') beginMatch(m);
      else if (m.t === 'end') onEnd(m.result);
      else if (m.t === 'err') lobbyMsg(m.msg, true);
    };
    ws.onclose = function () {
      var was = N.available;
      ws = null; N.available = false; N.inRoom = false; room = null;
      if (N.active) { N.active = false; if (N._toMenu) N._toMenu(); }
      if (was) { lobbyMsg('Connection to the server was lost. Reconnecting…', true); renderLobby(); }
      setTimeout(connect, 2500);
    };
    ws.onerror = function () { };
  }

  /* ================= lobby UI ================= */
  var CSS = [
    '.net-btn{position:fixed;left:50%;bottom:1.2vh;transform:translateX(-50%);z-index:60;pointer-events:auto;cursor:pointer;font:700 clamp(11px,1.5vh,15px) Georgia,serif;letter-spacing:.22em;color:#ffe9a6;background:linear-gradient(180deg,#2a2233,#15111c);border:1px solid #c9a24a;border-radius:4px;padding:.7em 1.6em;box-shadow:0 0 18px rgba(74,163,255,.35)}',
    '.net-btn:hover{filter:brightness(1.25)}',
    '.net-lobby{position:fixed;inset:0;z-index:70;display:none;align-items:center;justify-content:center;background:rgba(8,6,12,.82);pointer-events:auto;font:15px system-ui,Segoe UI,Roboto,sans-serif;color:#e8e0d0}',
    '.net-lobby.on{display:flex}',
    '.net-card{width:min(760px,94vw);max-height:92vh;overflow:auto;background:linear-gradient(180deg,#1d1924,#121017);border:1px solid #c9a24a;border-radius:6px;padding:22px 26px;box-shadow:0 20px 80px #000}',
    '.net-card h2{margin:0 0 4px;font:700 26px Georgia,serif;letter-spacing:.18em;color:#e6c574;text-align:center}',
    '.net-sub{text-align:center;color:#a89c86;margin-bottom:16px;font-size:13px}',
    '.net-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:10px 0}',
    '.net-card input{background:#0d0b10;border:1px solid #5b4a25;color:#f2e8d2;border-radius:4px;padding:9px 11px;font:15px system-ui,sans-serif;min-width:0}',
    '.net-card button{cursor:pointer;background:#261f2e;border:1px solid #6d5a2c;color:#f2e8d2;border-radius:4px;padding:9px 14px;font:600 14px system-ui,sans-serif}',
    '.net-card button:hover{filter:brightness(1.25)}',
    '.net-card button.on{border-color:#ffe08a;background:#4a3a16;color:#fff3c4}',
    '.net-card button.gold{background:linear-gradient(180deg,#ffe9a6,#b0842f);color:#1b1206;border-color:#f1d58a;font:700 16px Georgia,serif;letter-spacing:.15em;padding:12px 26px}',
    '.net-card button:disabled{opacity:.45;cursor:default;filter:none}',
    '.net-code{font:700 34px Georgia,serif;letter-spacing:.3em;color:#fff3c4}',
    '.net-teams{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin:12px 0}',
    '.net-team{border:1px solid #3a3144;border-radius:5px;padding:10px 12px;min-height:118px}',
    '.net-team h3{margin:0 0 8px;font:700 14px Georgia,serif;letter-spacing:.14em}',
    '.net-p{display:flex;justify-content:space-between;gap:8px;padding:5px 0;border-top:1px solid #2a2431;font-size:14px}',
    '.net-p span:last-child{color:#a89c86}',
    '.net-ai{color:#756b5c;font-style:italic;padding:5px 0;border-top:1px solid #2a2431;font-size:13px}',
    '.net-msg{min-height:20px;margin-top:8px;color:#9fd29f;font-size:13px;text-align:center}',
    '.net-msg.bad{color:#ff8a7a}',
    '.net-lab{color:#a89c86;font-size:12px;letter-spacing:.12em;text-transform:uppercase;min-width:84px}'
  ].join('\n');

  function h(tag, cls, parent, text) {
    var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; if (parent) parent.appendChild(e); return e;
  }
  function buildUI() {
    var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    els.btn = h('button', 'net-btn', document.body, 'PLAY ONLINE WITH FRIENDS');
    els.btn.type = 'button'; els.btn.style.display = 'none';
    els.btn.addEventListener('click', function () {
      // route through the menu's own start button so we pick up the chosen class/bracket
      N.wantOnline = true;
      var go = document.querySelector('.ac-go');
      if (go) go.click(); else { N.wantOnline = false; openLobby(lastCfg); }
    });
    els.lobby = h('div', 'net-lobby', document.body);
    els.card = h('div', 'net-card', els.lobby);
  }
  function showOnlineButton(on) { if (els.btn) els.btn.dataset.ok = on ? '1' : ''; }
  function lobbyMsg(text, bad) { N._msg = { text: text || '', bad: !!bad }; if (els.msg) { els.msg.textContent = N._msg.text; els.msg.className = 'net-msg' + (bad ? ' bad' : ''); } }

  function openLobby(cfg) {
    if (cfg) lastCfg = { cls: cfg.cls || lastCfg.cls, bracket: cfg.bracket || lastCfg.bracket, difficulty: cfg.difficulty || lastCfg.difficulty };
    N.lobbyOpen = true; N._msg = null;
    if (room) send({ t: 'set', cls: lastCfg.cls });
    renderLobby();
  }
  N.openLobby = openLobby;
  function closeLobby() { N.lobbyOpen = false; renderLobby(); }

  function renderLobby() {
    if (!els.lobby) return;
    els.lobby.className = 'net-lobby' + (N.lobbyOpen && !N.active ? ' on' : '');
    if (!N.lobbyOpen) return;
    var c = els.card; c.textContent = '';
    h('h2', null, c, 'ONLINE ARENA');
    if (!ws || ws.readyState !== 1) {
      h('div', 'net-sub', c, 'Connecting to the game server…');
      els.msg = h('div', 'net-msg', c);
      var bx = h('div', 'net-row', c); bx.style.justifyContent = 'center';
      h('button', null, bx, 'Back').addEventListener('click', closeLobby);
      if (N._msg) lobbyMsg(N._msg.text, N._msg.bad);
      return;
    }
    if (!room) {
      h('div', 'net-sub', c, 'Create a room and send your friends the code, or join theirs. Empty slots are filled by AI gladiators.');
      var r0 = h('div', 'net-row', c); h('span', 'net-lab', r0, 'Your name');
      var name = h('input', null, r0); name.id = 'net-name'; name.maxLength = 14; name.value = myName; name.style.flex = '1';
      name.addEventListener('input', function () { myName = name.value; try { localStorage.setItem('aca_name', myName); } catch (e) { } });
      var r1 = h('div', 'net-row', c); h('span', 'net-lab', r1, 'New room');
      h('button', 'gold', r1, 'CREATE ROOM').addEventListener('click', function () {
        send({ t: 'create', name: myName, cls: lastCfg.cls, bracket: lastCfg.bracket, difficulty: lastCfg.difficulty });
      });
      var r2 = h('div', 'net-row', c); h('span', 'net-lab', r2, 'Join room');
      var code = h('input', null, r2); code.id = 'net-code'; code.maxLength = 4; code.placeholder = 'CODE'; code.style.width = '110px'; code.style.textTransform = 'uppercase';
      if (pendingJoin) code.value = pendingJoin;
      var jb = h('button', null, r2, 'Join');
      function doJoin() { send({ t: 'join', code: code.value, name: myName, cls: lastCfg.cls }); }
      jb.addEventListener('click', doJoin);
      code.addEventListener('keydown', function (e) { if (e.key === 'Enter') doJoin(); e.stopPropagation(); });
      name.addEventListener('keydown', function (e) { e.stopPropagation(); });
      var r3 = h('div', 'net-row', c); r3.style.justifyContent = 'center';
      h('button', null, r3, 'Back to menu').addEventListener('click', closeLobby);
    } else {
      var host = room.host === myPid, mine = null;
      room.players.forEach(function (p) { if (p.pid === myPid) mine = p; });
      var top = h('div', 'net-row', c); top.style.justifyContent = 'space-between';
      var lc = h('div', null, top); h('div', 'net-lab', lc, 'Room code'); h('div', 'net-code', lc, room.code);
      var link = location.origin + location.pathname + '#' + room.code;
      var cp = h('button', null, top, 'Copy invite link');
      cp.addEventListener('click', function () {
        try { navigator.clipboard.writeText(link).then(function () { lobbyMsg('Invite link copied: ' + link); }, function () { lobbyMsg(link); }); } catch (e) { lobbyMsg(link); }
      });
      var rb = h('div', 'net-row', c); h('span', 'net-lab', rb, 'Bracket');
      [1, 2, 3].forEach(function (b) {
        var x = h('button', room.bracket === b ? 'on' : '', rb, b + 'v' + b); x.disabled = !host;
        x.addEventListener('click', function () { send({ t: 'set', bracket: b }); });
      });
      h('span', 'net-lab', rb, 'AI skill').style.marginLeft = '14px';
      [['easy', 'Recruit'], ['normal', 'Gladiator'], ['hard', 'Champion']].forEach(function (d) {
        var x = h('button', room.difficulty === d[0] ? 'on' : '', rb, d[1]); x.disabled = !host;
        x.addEventListener('click', function () { send({ t: 'set', difficulty: d[0] }); });
      });
      var rc = h('div', 'net-row', c); h('span', 'net-lab', rc, 'Your class');
      G.CLASS_ORDER.forEach(function (k) {
        var x = h('button', mine && mine.cls === k ? 'on' : '', rc, G.CLASSES[k].name);
        x.addEventListener('click', function () { lastCfg.cls = k; send({ t: 'set', cls: k }); });
      });
      var teams = h('div', 'net-teams', c);
      [0, 1].forEach(function (tm) {
        var box = h('div', 'net-team', teams);
        var hd = h('h3', null, box, G.TEAM_NAMES[tm].toUpperCase()); hd.style.color = G.TEAM_COLORS[tm];
        var n = 0;
        room.players.forEach(function (p) {
          if (p.team !== tm) return; n++;
          var row = h('div', 'net-p', box);
          h('span', null, row, p.name + (p.pid === myPid ? ' (you)' : '') + (p.pid === room.host ? ' ★' : ''));
          h('span', null, row, G.CLASSES[p.cls] ? G.CLASSES[p.cls].name : p.cls);
        });
        for (var i = n; i < room.bracket; i++) h('div', 'net-ai', box, 'AI gladiator');
        if (mine && mine.team !== tm) {
          var sw = h('button', null, box, 'Switch to this team'); sw.style.marginTop = '8px';
          sw.addEventListener('click', function () { send({ t: 'set', team: tm }); });
        }
      });
      h('div', 'net-sub', c, 'Put friends on the same team to fight the AI together, or on opposite teams to fight each other.');
      var bot = h('div', 'net-row', c); bot.style.justifyContent = 'center';
      if (room.playing) h('div', 'net-sub', bot, 'A match is in progress in this room. You will be in the next one.');
      else if (host) h('button', 'gold', bot, 'START MATCH').addEventListener('click', function () { send({ t: 'start' }); });
      else h('div', 'net-sub', bot, 'Waiting for the host (★) to start the match…');
      h('button', null, bot, 'Leave room').addEventListener('click', function () { send({ t: 'leave' }); room = null; N.inRoom = false; pendingJoin = null; try { history.replaceState(null, '', location.pathname); } catch (e) { } renderLobby(); });
    }
    els.msg = h('div', 'net-msg', c);
    if (N._msg) lobbyMsg(N._msg.text, N._msg.bad);
  }

  function onRoom(m) {
    room = m; myPid = m.you; N.inRoom = true; pendingJoin = null;
    try { history.replaceState(null, '', location.pathname + '#' + m.code); } catch (e) { }
    if (!N.active) { N.lobbyOpen = true; renderLobby(); }
  }

  /* ================= match mirroring ================= */
  function mkUnit(d) {
    return {
      id: d.id, team: T(d.team), sTeam: d.team, cls: d.cls, name: d.name, isPlayer: d.id === myId, human: d.human,
      x: d.x, y: d.y, sx: d.x, sy: d.y, sz: 0, vx: 0, vy: 0, dir: d.team ? -1 : 1, aim: d.team ? Math.PI : 0,
      alive: true, hp: d.maxHp, maxHp: d.maxHp, res: 0, maxRes: d.maxRes, absorb: 0,
      anim: 'idle', animT: 0, attackDur: 0.4, cast: null, gcd: 0, gcdMax: 1, cds: {}, auras: [],
      ccs: { stun: false, incap: false, fear: false, root: false, silence: false, slow: 1 },
      stealth: false, target: null, friend: null, flash: 0, selected: false, hover: false,
      stats: { dmg: 0, heal: 0, cc: 0, kills: 0 },
      dr: { stun: { n: 0, t: 0 }, incap: { n: 0, t: 0 }, root: { n: 0, t: 0 } },
      move: { x: 0, y: 0 }, deadT: 0, scale: 1, z: G.groundH(d.x, d.y), jz: 0, vz: 0, tp: 0, dashing: false, queued: null, stam: 100, stamT: 0, rollT: 0, rollDur: 0.42, rollYaw: 0
    };
  }

  function beginMatch(m) {
    if (!m.you) { lobbyMsg('A match started without you. You will be in the next one.'); return; }
    myId = m.you; units = {}; projs = {}; zones = {};
    G.setMap(m.map);
    var mineD = null; m.units.forEach(function (d) { if (d.id === myId) mineD = d; });
    myTeam = mineD.team; swap = myTeam === 1;
    S = {
      map: G.map.id, phase: 'prep', sim: 'prep', demo: false, net: true, phaseT: 7, time: 0, t: 0, gate: 0, dampening: 0, bracket: m.bracket,
      units: [], player: null, projectiles: [], zones: [], winner: null,
      cfg: { bracket: m.bracket, cls: mineD.cls, difficulty: 'normal' }, diff: { dmgMul: 1 }, resultShown: true
    };
    // own team first so party frames / F1-F3 line up
    m.units.slice().sort(function (a, b) { return T(a.team) - T(b.team) || (b.id === myId) - (a.id === myId); }).forEach(function (d) {
      var u = mkUnit(d); units[u.id] = u; S.units.push(u);
    });
    me = S.player = units[myId];
    ackTp = 0; sendT = 0; driftT = 0;
    E.use(S);
    if (G.Vfx && G.Vfx.reset) { try { G.Vfx.reset(); } catch (e) { } }
    if (G._buildModels) G._buildModels(S);
    if (G._camReset) G._camReset(Math.atan2(-me.y, -me.x));
    N.active = true; N.lobbyOpen = false; renderLobby();
    try { if (G.UI) G.UI.showHud(S); } catch (e) { console.error(e); }
    try { if (G.Audio) { G.Audio.init(); G.Audio.setAmbience('arena'); G.Audio.play('start'); } } catch (e) { }
  }

  function hyd(d) {   // rebuild event payload references
    var o = {};
    for (var k in d) {
      var v = d[k];
      if (v && typeof v === 'object') {
        if (v.$u != null) o[k] = units[v.$u] || null;
        else if (v.$a != null) {
          var def = G.AURAS[v.$a] || {}, found = null, uu = d.u && units[d.u.$u];
          if (uu) for (var i = 0; i < uu.auras.length; i++) if (uu.auras[i].id === v.$a) found = uu.auras[i];
          o[k] = found || { id: v.$a, name: def.name, kind: def.kind, cc: def.cc || null, t: v.t, dur: v.dur, vis: def.vis, icon: def.icon, absorb: 0, def: def, src: null };
        } else if (v.$z !== undefined) o[k] = zones[v.$z] || { kind: 'trap', ab: v.ab, x: v.x, y: v.y, r: v.r, team: T(v.team), t: 1, arm: 0.8, dur: 18, armed: true, src: null };
      } else o[k] = v;
    }
    return o;
  }

  function onEvent(ev) {
    try {
      if (ev[0] === 'v') {
        var name = ev[1], d = hyd(ev[2]);
        if (name === 'text') {
          d.mine = d.u === me || d.src === me;
          if (d.u && (d.kind === 'dmg' || d.kind === 'crit') && !d.dot) d.u.flash = 1;
        } else if (name === 'victory') d.team = T(d.team);
        else if (name === 'death' && d.u) {
          if (G.UI && G.UI.announce) G.UI.announce(d.u.name + ' has fallen', d.u.team === 1 ? 'good' : 'bad');
          if (G.Audio) G.Audio.play(d.u.team === 1 ? 'cheer' : 'gasp', { vol: 0.8 });
        }
        if (G.Vfx && G.Vfx.emit) G.Vfx.emit(name, d);
      } else if (ev[0] === 's') { if (G.Audio) G.Audio.play(ev[1], { pan: ev[2], vol: ev[3] }); }
      else if (ev[0] === 'a') { if (G.Audio) G.Audio.ability(ev[1], ev[2], { pan: ev[3], cls: ev[4] || undefined, vol: ev[5] }); }
    } catch (e) { if (!onEvent.w) { onEvent.w = 1; console.error('net event', e); } }
  }

  function onSnap(m) {
    if (!S) return;
    var i, a, u, k;
    var wasSim = S.sim;
    S.sim = S.phase = m.ph; S.phaseT = m.pt; S.time = m.tm; S.gate = m.g; S.dampening = m.d;
    S.winner = m.w == null ? null : T(m.w);
    for (i = 0; i < m.u.length; i++) {
      a = m.u[i]; u = units[a[0]]; if (!u) continue;
      u.sx = a[1]; u.sy = a[2]; u.sz = a[3];
      if (u !== me) { u.vx = a[4]; u.vy = a[5]; }
      u.aim = a[6]; u.dir = a[7]; u.hp = a[8]; u.res = a[9];
      var alive = !!(a[11] & 1);
      if (u.alive && !alive) { u.deadT = 0; u.selected = false; }
      u.alive = alive; u.stealth = !!(a[11] & 2); u.dashing = !!(a[11] & 4);
      var an = ANIMS[a[12]] || 'idle';
      if (u === me && alive && (an === 'idle' || an === 'run')) { /* decided locally from real movement */ }
      else { if (an !== u.anim || Math.abs(u.animT - a[13]) > 0.25) u.animT = a[13]; u.anim = an; }
      u.attackDur = a[14];
      if (u !== me) u.target = units[a[15]] || null;
      u.gcd = a[16]; u.tp = a[17];
      if (a[18]) {
        if (u.cast && u.cast.ab === a[18][0]) { u.cast.t = a[18][1]; u.cast.dur = a[18][2]; u.cast.target = units[a[18][3]] || null; }
        else u.cast = { ab: a[18][0], t: a[18][1], dur: a[18][2], target: units[a[18][3]] || null };
      } else u.cast = null;
      // auras (keep object identity where possible)
      var old = u.auras, nw = [];
      for (k = 0; k < a[19].length; k++) {
        var r = a[19][k], ex = null;
        for (var j = 0; j < old.length; j++) if (old[j].id === r[0]) { ex = old[j]; break; }
        var def = G.AURAS[r[0]]; if (!def) continue;
        if (!ex) ex = { id: r[0], name: def.name, kind: def.kind, cc: def.cc || null, vis: def.vis, icon: def.icon, def: def, tickT: 0 };
        ex.t = r[1]; ex.dur = r[2]; ex.src = units[r[3]] || null; ex.absorb = r[4];
        nw.push(ex);
      }
      u.auras = nw;
      u.cds = a[20];
      u.dr.stun.n = a[21][0]; u.dr.incap.n = a[21][1]; u.dr.root.n = a[21][2];
      if (u !== me) { if (a[22] > 0 && !(u.rollT > 0)) { u.rollT = a[22]; u.rollDur = C.DODGE_DUR; } u.rollYaw = a[23]; } if (a[24] != null) u.stam = a[24];
      E.recomputeCC(u);
      u.absorb = a[10];
    }
    // projectiles
    var seen = {}, list = [];
    for (i = 0; i < m.p.length; i++) {
      a = m.p[i]; var p = projs[a[0]];
      if (!p) {
        var ab = G.ABILITIES[a[2]];
        p = projs[a[0]] = { ab: a[2], kind: a[1], x: a[3], y: a[4], z: ((units[a[6]] && units[a[6]].z) || 0) + 48, px: a[3], py: a[4], tx: a[3], ty: a[4], target: units[a[5]] || null, src: units[a[6]] || null, team: 0, t: 0, color: ab ? ab.color : G.SCHOOLS.physical, speed: a[7] };
      } else { p.x += (a[3] - p.x) * 0.5; p.y += (a[4] - p.y) * 0.5; }
      seen[a[0]] = 1; list.push(p);
    }
    for (k in projs) if (!seen[k]) delete projs[k];
    S.projectiles = list;
    // zones
    seen = {}; list = [];
    for (i = 0; i < m.z.length; i++) {
      a = m.z[i]; var z = zones[a[0]];
      if (!z) z = zones[a[0]] = { kind: 'trap', zid: a[0], x: a[1], y: a[2], r: a[3], src: null };
      z.t = a[4]; z.arm = a[5]; z.dur = a[6]; z.team = T(a[7]); z.armed = !!a[8]; z.ab = a[9]; z.x0 = a[10]; z.y0 = a[11];
      seen[a[0]] = 1; list.push(z);
    }
    for (k in zones) if (!seen[k]) delete zones[k];
    S.zones = list;
    for (i = 0; i < m.e.length; i++) onEvent(m.e[i]);
    if (wasSim !== 'over' && S.sim === 'over') {
      try { if (G.Audio) { G.Audio.play(S.winner === 0 ? 'victory' : 'defeat'); if (S.winner === 0) G.Audio.play('cheer'); } } catch (e) { }
    }
  }

  function collide(u) {
    var obs = G.OBSTACLES, i;
    for (i = 0; i < obs.length; i++) {
      var dx = u.x - obs[i].x, dy = u.y - obs[i].y, rr = obs[i].r + G.UNIT_R, d2 = dx * dx + dy * dy;
      if (d2 < rr * rr) { var dl = Math.sqrt(d2) || 1; u.x = obs[i].x + dx / dl * rr; u.y = obs[i].y + dy / dl * rr; }
    }
    G.clampArena(u, G.UNIT_R + 4);
    if (S.sim === 'prep') { if (u.sTeam === 0) u.x = Math.min(u.x, -G.map.penX); else u.x = Math.max(u.x, G.map.penX); }
  }

  // called every frame by main instead of the local engine
  N.update = function (dt, t) {
    if (!S) return;
    var i, k, u, us = S.units;
    S.t += dt;
    if (S.sim === 'prep') S.phaseT = Math.max(0, S.phaseT - dt); else if (S.sim === 'fight') S.time += dt; else S.phaseT += dt;
    if (S.sim !== 'prep' && S.gate < 1) S.gate = Math.min(1, S.gate + dt / 1.1);
    for (i = 0; i < us.length; i++) {
      u = us[i];
      if (u.flash > 0) u.flash = Math.max(0, u.flash - dt * 5);
      if (!u.alive) { u.deadT += dt; u.animT += dt; u.anim = 'dead'; u.x = u.sx; u.y = u.sy; u.z = G.groundH(u.x, u.y); continue; }
      if (u.gcd > 0) u.gcd = Math.max(0, u.gcd - dt);
      if (u.rollT > 0) u.rollT = Math.max(0, u.rollT - dt);
      for (k in u.cds) if (u.cds[k] > 0) u.cds[k] = Math.max(0, u.cds[k] - dt);
      for (k = 0; k < u.auras.length; k++) u.auras[k].t = Math.max(0, u.auras[k].t - dt);
      if (u.cast) u.cast.t = Math.min(u.cast.dur, u.cast.t + dt);
      u.animT += dt;
      if (u !== me) {
        var f = 1 - Math.exp(-dt * 16);
        var tx = u.sx + u.vx * 0.04, ty = u.sy + u.vy * 0.04;
        if (Math.abs(tx - u.x) + Math.abs(ty - u.y) > 260) { u.x = u.sx; u.y = u.sy; }
        else { u.x += (tx - u.x) * f; u.y += (ty - u.y) * f; }
        u.z = u.sz;
      }
    }
    if (me) {
      var cc = me.ccs, ox = me.x, oy = me.y;
      var forced = !me.alive || me.dashing || cc.stun || cc.incap || cc.fear || me.tp !== ackTp;
      if (forced) {
        if (me.tp !== ackTp || me.dashing) { me.x = me.sx; me.y = me.sy; }
        else { var g = 1 - Math.exp(-dt * 14); me.x += (me.sx - me.x) * g; me.y += (me.sy - me.y) * g; }
        ackTp = me.tp; driftT = 0; me.roll = null;
        if (me.dashing) { me.jz = Math.max(0, me.sz - G.groundH(me.x, me.y)); }
      } else {
        var mx = me.move.x, my = me.move.y;
        if (cc.root) mx = my = 0;
        if (me.roll) {   // locally predicted dodge roll: fast burst along the roll direction
          var rl = me.roll; rl.t += dt;
          var rf = Math.min(1, rl.t / C.DODGE_DUR), re = 1 - (1 - rf) * (1 - rf), step = (re - rl.e) * C.DODGE_DIST; rl.e = re;
          me.x += rl.dx * step; me.y += rl.dy * step;
          if (rf >= 1) me.roll = null;
        } else if (mx || my) { var sp = G.CLASSES[me.cls].speed * cc.slow; me.x += mx * sp * dt; me.y += my * sp * dt; }
        collide(me);
        var ddx = me.x - me.sx, ddy = me.y - me.sy;
        if (ddx * ddx + ddy * ddy > 200 * 200) { driftT += dt; if (driftT > 0.7) { me.x = me.sx; me.y = me.sy; driftT = 0; } } else driftT = 0;
      }
      if (!me.dashing && (me.jz > 0 || me.vz > 0)) { me.jz += me.vz * dt; me.vz -= 980 * dt; if (me.jz <= 0) { me.jz = 0; me.vz = 0; } }
      me.z = G.groundH(me.x, me.y) + me.jz;
      if (dt > 0) { var nvx = (me.x - ox) / dt, nvy = (me.y - oy) / dt; me.vx += (nvx - me.vx) * Math.min(1, dt * 14); me.vy += (nvy - me.vy) * Math.min(1, dt * 14); }
      if (me.alive && (me.anim === 'idle' || me.anim === 'run')) {
        var want = Math.sqrt(me.vx * me.vx + me.vy * me.vy) > 30 ? 'run' : 'idle';
        if (want !== me.anim) { me.anim = want; me.animT = 0; }
      }
      if (me.target && (!me.target.alive || !C.visible(me, me.target))) me.target = null;
      if (me.friend && !me.friend.alive) me.friend = null;
      sendT -= dt;
      if (sendT <= 0) {
        sendT = 0.05;
        send({ t: 'in', mx: +me.move.x.toFixed(2), my: +me.move.y.toFixed(2), yaw: +(me.faceYaw || 0).toFixed(2), x: +me.x.toFixed(1), y: +me.y.toFixed(1), ack: ackTp, tg: me.target ? me.target.id : 0 });
      }
    }
    // projectiles home on their target between snapshots
    var ps = S.projectiles;
    for (i = 0; i < ps.length; i++) {
      var p = ps[i], tg = p.target; p.t += dt;
      if (!tg) continue;
      var dx = tg.x - p.x, dy = tg.y - p.y, d = Math.sqrt(dx * dx + dy * dy), step = p.speed * dt;
      p.px = p.x; p.py = p.y;
      if (d > step) { p.x += dx / d * step; p.y += dy / d * step; p.z += ((tg.z || 0) + 48 - p.z) * Math.min(1, step / d); } else { p.x = tg.x; p.y = tg.y; }
    }
    for (i = 0; i < S.zones.length; i++) S.zones[i].t += dt;
  };

  // dodge roll in an online match: start it instantly on this client, tell the server (which spends stamina and grants the dodge window)
  N.dodge = function (dx, dy) {
    if (!me || !C.canDodge(me) || me.roll) return;
    var l = Math.sqrt(dx * dx + dy * dy) || 1; dx /= l; dy /= l;
    me.stam -= C.DODGE_COST;
    me.rollDur = C.DODGE_DUR; me.rollT = me.rollDur; me.rollYaw = Math.atan2(dy, dx);
    me.roll = { dx: dx, dy: dy, t: 0, e: 0 };
    send({ t: 'dodge', dx: +dx.toFixed(2), dy: +dy.toFixed(2) });
  };

  // ability press in an online match: validate locally for instant feedback, then ask the server
  N.cast = function (p, id, point) {
    var r = C.canCast(p, id, null, point);
    if (r) return r;
    var ab = G.ABILITIES[id], tg = C.resolve(p, id, null);
    send({ t: 'cast', ab: id, tg: tg && tg !== p ? tg.id : (ab.target === 'ally' ? p.id : 0), pt: point ? [+point.x.toFixed(1), +point.y.toFixed(1)] : null });
    if (!ab.offGcd) { p.gcd = p.gcdMax = 1; } else p.cds[id] = Math.max(p.cds[id] || 0, 0.4);
    return null;
  };

  function onEnd(result) {
    if (!N.active || !S) return;
    var b = S.bracket, rating = (G.profile && G.profile.rating[b]) || 1500;
    var r = {
      win: result.winner === myTeam, bracket: b, duration: result.duration, ratingBefore: rating, ratingAfter: rating,
      units: result.units.map(function (x) { return { name: x.name, cls: x.cls, team: T(x.team), isPlayer: x.id === myId, dmg: x.dmg, heal: x.heal, cc: x.cc, kills: x.kills, alive: x.alive }; })
    };
    try { if (G.UI) G.UI.showResult(r); } catch (e) { console.error(e); }
  }

  /* ================= glue ================= */
  function install() {
    buildUI();
    var start0 = G.startMatch, rematch0 = G.rematch, menu0 = G.toMenu;
    N._toMenu = menu0;
    G.startMatch = function (cfg) {
      if (N.wantOnline) { N.wantOnline = false; openLobby(cfg); return; }
      return start0(cfg);
    };
    G.rematch = function () {
      if (N.active || N.inRoom) { N.active = false; S = null; menu0(); N.lobbyOpen = true; renderLobby(); return; }
      return rematch0();
    };
    G.toMenu = function () {
      if (N.active || N.inRoom) { N.active = false; S = null; send({ t: 'leave' }); room = null; N.inRoom = false; N.lobbyOpen = false; renderLobby(); try { history.replaceState(null, '', location.pathname); } catch (e) { } }
      return menu0();
    };
    setInterval(function () {   // the online button only shows on the main menu, when the server is reachable
      var st = G.state;
      els.btn.style.display = (els.btn.dataset.ok && st && st.phase === 'menu' && !N.lobbyOpen) ? '' : 'none';
    }, 300);
    connect();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(install, 0); }); else setTimeout(install, 0);
})();
