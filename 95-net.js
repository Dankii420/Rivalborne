/* 95-net.js — online multiplayer client: lobby UI (mounted into the menu's ONLINE page via G.Net.mount) + snapshot mirroring + local movement prediction.
   Only does anything when the page is served by the game server (server.js), which exposes a WebSocket at /ws. */
(function () {
  'use strict';
  var G = window.G, C = G.Combat, E = G.Engine;
  var N = G.Net = { active: false, inRoom: false, available: false, onChange: null };
  var ANIMS = ['idle', 'run', 'cast', 'attack', 'hit', 'stun', 'dead'];
  var ws = null, room = null, myPid = 0, myId = 0, myTeam = 0;
  var S = null, units = {}, projs = {}, zones = {}, me = null, loot = {};
  var CHEST_KINDS = ['wooden', 'iron', 'gilded', 'radiant'];   // same order as G.Spoils.CHEST_KINDS (the server sends the index)
  var FAR = 1e5;   // Spoils of War: units the server is not sending us (too far away) are parked out of sight here
  var ackTp = 0, sendT = 0, driftT = 0, lastCfg = { cls: 'vanguard', bracket: 2, difficulty: 'normal' };
  var els = {}, pendingJoin = null, myName = 'Player';
  try { myName = localStorage.getItem('aca_name') || 'Player'; } catch (e) { }

  function send(o) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(o)); }
  N.send = send;
  function T(team) { return team === myTeam ? 0 : team === 0 ? myTeam : team; }   // your own team is always shown as team 0 (azure): it swaps places with server team 0 (works for any number of teams; creatures stay 20)

  /* ================= connection ================= */
  function connect() {
    if (ws || !/^https?:$/.test(location.protocol)) return;
    var url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
    try { ws = new WebSocket(url); } catch (e) { ws = null; return; }
    ws.onopen = function () {
      N.available = true; N._msg = null;
      var h = (location.hash || '').replace('#', '').toUpperCase();
      if (/^[A-Z]{4}$/.test(h)) {   // opened from an invite link
        pendingJoin = h; uiPage('online');
        N._msg = { text: 'You were invited to room ' + h + '. Check your name, then press Join.', bad: false };
      }
      renderLobby(); changed();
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
      if (N.active) { N.active = false; S = null; uiPage('online'); if (N._toMenu) N._toMenu(); }
      if (was) N._msg = { text: 'Connection to the server was lost. Reconnecting\u2026', bad: true };
      renderLobby(); changed();
      setTimeout(connect, 2500);
    };
    ws.onerror = function () { };
  }

  /* ================= lobby UI (rendered inside the menu's ONLINE page) ================= */
  var CSS = [
    '.ac-nl{display:flex;flex-direction:column;gap:1em;font-size:1em;color:#e9e2d0}',
    '.ac-nl-lead{font-family:Georgia,"Times New Roman",serif;font-style:italic;font-size:max(11.5px,1.08em);color:#d9cfb6;line-height:1.45;text-align:center;max-width:46em;margin:0 auto}',
    '.ac-nl-big{font-family:Georgia,"Times New Roman",serif;font-size:1.9em;letter-spacing:.16em;color:#e6c574;text-align:center;text-transform:uppercase}',
    '.ac-nl-card{padding:1.2em 1.4em;display:flex;flex-direction:column;gap:.9em}',
    '.ac-nl-two{display:grid;grid-template-columns:1fr 1fr;gap:1em}',
    '.ac-nl-row{display:flex;gap:.7em;align-items:center;flex-wrap:wrap}',
    '.ac-nl-lab{flex:none;min-width:7.2em;color:#b9b09b;font-size:max(10px,.8em);letter-spacing:.12em;text-transform:uppercase}',
    '.ac-nl input{pointer-events:auto;-webkit-user-select:text;user-select:text;min-width:0;background:#0d0b10;border:1px solid rgba(201,162,74,.45);color:#f2e8d2;border-radius:.2em;padding:.6em .8em;font:inherit;font-size:max(12px,1.05em);outline:none;transition:border-color .15s,box-shadow .15s}',
    '.ac-nl input:focus{border-color:#e6c574;box-shadow:0 0 0 1px #e6c574,0 0 .8em rgba(230,197,116,.3)}',
    '.ac-nl-codein{width:7em;text-transform:uppercase;letter-spacing:.3em;text-align:center;font-family:Georgia,"Times New Roman",serif!important}',
    '.ac-nl .ac-btn{font-size:max(11px,.95em)}',
    '.ac-nl .ac-btn:disabled,.ac-nl .ac-opt:disabled{opacity:.4;cursor:default;filter:none;transform:none}',
    '.ac-nl .ac-opt.ac-on:disabled{opacity:.9}',
    '.ac-root .ac-nl .ac-btn.ac-nl-gold{font-family:Georgia,"Times New Roman",serif;font-size:max(12.5px,1.2em);letter-spacing:.2em;padding:.75em 2.2em;text-transform:uppercase}',
    '.ac-nl-head{display:flex;align-items:center;justify-content:space-between;gap:1.5em;flex-wrap:wrap}',
    '.ac-nl-code{font-family:Georgia,"Times New Roman",serif;font-weight:700;font-size:3.2em;line-height:1;letter-spacing:.3em;color:#fff3c4;text-shadow:0 0 .5em rgba(230,197,116,.45);-webkit-user-select:text;user-select:text}',
    '.ac-nl-seg{display:flex;gap:.4em}',
    '.ac-nl-seg .ac-opt{font-family:Georgia,"Times New Roman",serif;letter-spacing:.1em;text-transform:uppercase;padding:0 1.1em;height:2.5em}',
    '.ac-nl-seg .ac-opt.ac-on{background:linear-gradient(180deg,rgba(201,162,74,.38),rgba(201,162,74,.1));color:#fff3cf}',
    '.ac-nl-clsname{font-family:Georgia,"Times New Roman",serif;font-size:1.15em;letter-spacing:.06em;margin-left:.4em}',
    '.ac-nl-link{pointer-events:auto;cursor:pointer;background:none;border:none;padding:.2em 0;color:#e6c574;text-decoration:underline;text-underline-offset:.2em;font-size:max(10.5px,.88em)}',
    '.ac-nl-link:hover,.ac-nl-link:focus-visible{color:#fff3c4}',
    '.ac-nl-teams{display:grid;grid-template-columns:1fr 1fr;gap:1em}',
    '.ac-nl-team{border:1px solid rgba(255,255,255,.1);border-top:.22em solid var(--tc);border-radius:.2em;padding:.8em 1em 1em;background:rgba(0,0,0,.25);display:flex;flex-direction:column;gap:.35em;min-height:11.5em}',
    '.ac-nl-team h3{margin:0 0 .3em;font:700 1.05em Georgia,"Times New Roman",serif;letter-spacing:.18em;color:var(--tc)}',
    '.ac-nl-p{display:flex;align-items:center;gap:.7em;padding:.35em .5em;border-radius:.2em;background:rgba(255,255,255,.045)}',
    '.ac-nl-p.ac-me{background:linear-gradient(90deg,rgba(201,162,74,.26),rgba(201,162,74,.06));box-shadow:inset .2em 0 0 #e6c574}',
    '.ac-nl-p i{flex:none;width:2.2em;height:2.2em;background:center/cover no-repeat;border-radius:.2em;box-shadow:0 0 0 1px rgba(201,162,74,.5)}',
    '.ac-nl-p b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.ac-nl-p em{font-style:normal;font-size:max(9px,.68em);font-weight:700;letter-spacing:.12em;color:#e6c574;border:1px solid rgba(230,197,116,.7);padding:.05em .45em;border-radius:.25em}',
    '.ac-nl-p span{margin-left:auto;font-size:max(10px,.82em);letter-spacing:.06em;white-space:nowrap}',
    '.ac-nl-ai{padding:.6em .5em;border-radius:.2em;border:1px dashed rgba(255,255,255,.12);color:#857c6c;font-style:italic;font-size:max(10px,.86em)}',
    '.ac-nl-team .ac-btn{margin-top:auto;align-self:flex-start}',
    '.ac-nl-teams.ac-nl-sp{grid-template-columns:repeat(auto-fill,minmax(13.5em,1fr));gap:.7em}',
    '.ac-nl-sp .ac-nl-team{min-height:0;padding:.6em .7em .7em}',
    '.ac-nl-sp .ac-nl-team h3{font-size:.9em;margin-bottom:.15em}',
    '.ac-nl-sp .ac-nl-p{gap:.5em;padding:.25em .4em}',
    '.ac-nl-sp .ac-nl-p i{width:1.7em;height:1.7em}',
    '.ac-nl-sp .ac-nl-p span{display:none}',
    '.ac-nl-sp .ac-nl-ai{padding:.35em .4em}',
    '.ac-nl-sp .ac-nl-team .ac-btn{margin-top:.3em;padding:.35em .9em;font-size:max(10px,.8em)}',
    '.ac-nl-foot{display:flex;align-items:center;justify-content:center;gap:1.2em;flex-wrap:wrap}',
    '.ac-nl-wait{font-family:Georgia,"Times New Roman",serif;font-style:italic;color:#d9cfb6;font-size:max(11.5px,1.05em)}',
    '.ac-nl-hint{color:#9d9685;font-size:max(10px,.82em);font-style:italic;text-align:center}',
    '.ac-nl-msg{min-height:1.5em;color:#9fd29f;font-size:max(10.5px,.9em);text-align:center;-webkit-user-select:text;user-select:text;word-break:break-all}',
    '.ac-nl-msg.ac-bad{color:#ff8a7a}'
  ].join('\n');

  function h(tag, cls, parent, text) {
    var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; if (parent) parent.appendChild(e);
    if (tag === 'button') e.type = 'button';
    return e;
  }
  function uiSel() { try { return (G.UI && G.UI.getSel && G.UI.getSel()) || lastCfg; } catch (e) { return lastCfg; } }
  function curCls() { var c = uiSel().cls; return G.CLASSES[c] ? c : lastCfg.cls; }
  function uiPage(name) { try { if (G.UI && G.UI.showPage) G.UI.showPage(name); } catch (e) { } }
  function changed() { try { if (N.onChange) N.onChange(); } catch (e) { } }
  function crest(e, cls) { try { if (G.Icons && G.Icons.url) e.style.backgroundImage = 'url(' + G.Icons.url('cls:' + cls, 64) + ')'; } catch (er) { } }
  function buildUI() {
    var st = document.createElement('style'); st.id = 'ac-net-style'; st.textContent = CSS; document.head.appendChild(st);
    var host = null;
    try { host = G.UI && G.UI.onlineEl && G.UI.onlineEl(); } catch (e) { }
    if (host) N.mount(host);
  }
  function lobbyMsg(text, bad) { N._msg = { text: text || '', bad: !!bad }; if (els.msg) { els.msg.textContent = N._msg.text; els.msg.className = 'ac-nl-msg' + (bad ? ' ac-bad' : ''); } }

  // Render the lobby into `el` (the ONLINE page of the menu) and keep it up to date on every state change.
  N.mount = function (el) { els.host = el || null; renderLobby(); };
  N.render = function () { renderLobby(); };
  N.retry = function () { if (!ws) connect(); };
  // The class picked anywhere in the menu is the class you bring to the room.
  N.setClass = function (cls) {
    if (!G.CLASSES[cls]) return;
    lastCfg.cls = cls;
    if (room) send({ t: 'set', cls: cls });
    renderLobby();
  };
  function openLobby(cfg) {   // kept for older callers / tests: go to the ONLINE page
    if (cfg) {
      lastCfg = { cls: cfg.cls || lastCfg.cls, bracket: cfg.bracket || lastCfg.bracket, difficulty: cfg.difficulty || lastCfg.difficulty };
      try { if (cfg.cls && G.UI && G.UI.setClass) G.UI.setClass(cfg.cls); } catch (e) { }
      N._cfg = cfg;
    }
    N._msg = null;
    if (room) send({ t: 'set', cls: curCls() });
    if (room && cfg && cfg.mode === 'spoils' && room.host === myPid && !room.playing) { send({ t: 'set', game: 'spoils', teamSize: cfg.teamSize || room.teamSize || 2 }); N._cfg = null; }
    uiPage('online'); renderLobby();
  }
  N.openLobby = openLobby;
  function leaveRoom() {
    send({ t: 'leave' }); room = null; N.inRoom = false; pendingJoin = null;
    try { history.replaceState(null, '', location.pathname); } catch (e) { }
    renderLobby(); changed();
  }

  function renderLobby() {
    var c = els.host;
    if (!c) return;
    // keep whatever is being typed (and the caret) across re-renders
    var keep = {}, foc = document.activeElement && c.contains(document.activeElement) ? document.activeElement.id : '';
    ['ac-net-name', 'ac-net-code'].forEach(function (id) { var e = document.getElementById(id); if (e) keep[id] = e.value; });
    c.textContent = '';
    var w = h('div', 'ac-nl', c);
    if (!ws || ws.readyState !== 1) {
      var hosted = /^https?:$/.test(location.protocol);
      var card0 = h('div', 'ac-panel ac-nl-card', w);
      card0.style.alignItems = 'center'; card0.style.padding = '2.4em 2em';
      h('div', 'ac-nl-big', card0, hosted ? 'Reaching the game server\u2026' : 'Online play is not available here');
      h('div', 'ac-nl-lead', card0, hosted
        ? 'The arena server is not answering yet. This page keeps trying on its own every few seconds \u2014 you do not need to reload.'
        : 'Playing with friends needs the hosted version of the game. You opened it as a file on this computer, so there is no server to connect you. Open the game from its web address (or start the game server) and this page turns into the room lobby.');
      var r = h('div', 'ac-nl-foot', card0);
      h('button', 'ac-btn', r, 'Retry now').addEventListener('click', function () { N.retry(); lobbyMsg(hosted ? 'Trying again\u2026' : 'Still no server here. Solo play works everywhere.', !hosted); });
      h('button', 'ac-btn ac-prim', r, 'Play solo instead').addEventListener('click', function () { uiPage('play'); });
      els.msg = h('div', 'ac-nl-msg', card0);
      if (N._msg) lobbyMsg(N._msg.text, N._msg.bad);
      return;
    }
    if (!room) {
      h('div', 'ac-nl-lead', w, 'Create a room and send your friends the code, or join theirs. Empty slots are filled by AI gladiators.');
      var cn = h('div', 'ac-panel ac-nl-card', w);
      var r0 = h('div', 'ac-nl-row', cn);
      var ln = h('label', 'ac-nl-lab', r0, 'Your name'); ln.htmlFor = 'ac-net-name';
      var name = h('input', null, r0); name.id = 'ac-net-name'; name.type = 'text'; name.maxLength = 14; name.autocomplete = 'off'; name.spellcheck = false;
      name.value = keep['ac-net-name'] != null ? keep['ac-net-name'] : myName; name.style.flex = '1';
      name.addEventListener('input', function () { myName = name.value; try { localStorage.setItem('aca_name', myName); } catch (e) { } });
      name.addEventListener('keydown', function (e) { e.stopPropagation(); });
      name.addEventListener('keyup', function (e) { e.stopPropagation(); });
      var rcl = h('div', 'ac-nl-row', cn); h('span', 'ac-nl-lab', rcl, 'Your class');
      var kc = G.CLASSES[curCls()];
      var ci = h('i', 'ac-opt ac-crest ac-on', rcl); crest(ci, curCls()); ci.style.display = 'inline-block';
      var cnm = h('span', 'ac-nl-clsname', rcl, kc.name); cnm.style.color = kc.color;
      h('button', 'ac-nl-link', rcl, 'Change class').addEventListener('click', function () { uiPage('classes'); });
      var two = h('div', 'ac-nl-two', w);
      var c1 = h('div', 'ac-panel ac-nl-card', two); h('div', 'ac-h', c1, 'Host a room');
      h('div', 'ac-nl-hint', c1, 'You get a four-letter code and an invite link to share.').style.textAlign = 'left';
      h('button', 'ac-btn ac-prim ac-nl-gold', c1, 'Create Room').addEventListener('click', function () {
        var s = N._cfg || uiSel(); N._cfg = null;
        send({ t: 'create', uid: (G.Ranks && G.Ranks.uid) || '', name: myName, cls: curCls(), bracket: s.bracket || lastCfg.bracket, difficulty: s.difficulty || lastCfg.difficulty,
          game: s.mode === 'spoils' ? 'spoils' : 'arena', teamSize: s.teamSize || 2 });
      });
      var c2 = h('div', 'ac-panel ac-nl-card', two); h('div', 'ac-h', c2, 'Join a room');
      h('div', 'ac-nl-hint', c2, 'Type the code your friend sent you.').style.textAlign = 'left';
      var r2 = h('div', 'ac-nl-row', c2);
      var code = h('input', 'ac-nl-codein', r2); code.id = 'ac-net-code'; code.type = 'text'; code.maxLength = 4; code.placeholder = 'CODE'; code.autocomplete = 'off'; code.spellcheck = false;
      code.setAttribute('aria-label', 'Room code');
      if (keep['ac-net-code'] != null) code.value = keep['ac-net-code']; else if (pendingJoin) code.value = pendingJoin;
      var jb = h('button', 'ac-btn ac-prim ac-nl-gold', r2, 'Join');
      var doJoin = function () {
        var v = (code.value || '').trim().toUpperCase();
        if (!/^[A-Z]{4}$/.test(v)) { lobbyMsg('A room code is four letters, for example ABCD.', true); return; }
        send({ t: 'join', code: v, uid: (G.Ranks && G.Ranks.uid) || '', name: myName, cls: curCls() });
      };
      jb.addEventListener('click', doJoin);
      code.addEventListener('keydown', function (e) { if (e.key === 'Enter') doJoin(); e.stopPropagation(); });
      code.addEventListener('keyup', function (e) { e.stopPropagation(); });
    } else {
      var host = room.host === myPid, mine = null;
      room.players.forEach(function (p) { if (p.pid === myPid) mine = p; });
      var card = h('div', 'ac-panel ac-nl-card', w);
      var top = h('div', 'ac-nl-head', card);
      var lc = h('div', null, top); h('div', 'ac-nl-lab', lc, 'Room code'); h('div', 'ac-nl-code', lc, room.code);
      var link = location.origin + location.pathname + '#' + room.code;
      var tr = h('div', 'ac-nl-row', top);
      h('button', 'ac-btn', tr, 'Copy invite link').addEventListener('click', function () {
        try { navigator.clipboard.writeText(link).then(function () { lobbyMsg('Invite link copied: ' + link); }, function () { lobbyMsg(link); }); } catch (e) { lobbyMsg(link); }
      });
      h('button', 'ac-btn', tr, 'Leave room').addEventListener('click', leaveRoom);
      var spoils = room.game === 'spoils', SPN = (G.Spoils && G.Spoils.NAME) || 'Spoils of War';
      if (room.spoils) {   // the host picks the game: the arena, or Spoils of War (up to 12 players, teams of 1-4)
        var rg = h('div', 'ac-nl-row', card); h('span', 'ac-nl-lab', rg, 'Game');
        var gg = h('div', 'ac-nl-seg', rg);
        [['arena', 'Arena'], ['spoils', SPN]].forEach(function (g) {
          var x = h('button', 'ac-opt ac-nl-game' + ((room.game || 'arena') === g[0] ? ' ac-on' : ''), gg, g[1]); x.disabled = !host; x.dataset.game = g[0];
          x.addEventListener('click', function () { send({ t: 'set', game: g[0] }); });
        });
        h('span', 'ac-nl-hint', rg, spoils ? 'Drop in, hunt creatures for abilities, be the last team standing. Up to 12 players.' : 'Two teams, full class kits.');
      }
      var rb = h('div', 'ac-nl-row', card); h('span', 'ac-nl-lab', rb, spoils ? 'Team size' : 'Bracket');
      var sg = h('div', 'ac-nl-seg', rb);
      if (spoils) [[1, 'Solo'], [2, 'Duos'], [3, 'Trios'], [4, 'Squads']].forEach(function (b) {
        var x = h('button', 'ac-opt ac-nl-size' + (room.teamSize === b[0] ? ' ac-on' : ''), sg, b[1]); x.disabled = !host; x.dataset.size = b[0];
        x.addEventListener('click', function () { send({ t: 'set', teamSize: b[0] }); });
      });
      else [1, 2, 3].forEach(function (b) {
        var x = h('button', 'ac-opt' + (room.bracket === b ? ' ac-on' : ''), sg, b + 'v' + b); x.disabled = !host;
        x.addEventListener('click', function () { send({ t: 'set', bracket: b }); });
      });
      h('span', 'ac-nl-lab', rb, 'AI skill').style.marginLeft = '1.4em';
      var sd = h('div', 'ac-nl-seg', rb);
      [['easy', 'Recruit'], ['normal', 'Gladiator'], ['hard', 'Champion']].forEach(function (d) {
        var x = h('button', 'ac-opt' + (room.difficulty === d[0] ? ' ac-on' : ''), sd, d[1]); x.disabled = !host;
        x.addEventListener('click', function () { send({ t: 'set', difficulty: d[0] }); });
      });
      if (!host) h('span', 'ac-nl-hint', rb, 'Set by the host');
      var rc = h('div', 'ac-nl-row', card); h('span', 'ac-nl-lab', rc, 'Your class');
      var myCls = (mine && mine.cls) || curCls();
      G.CLASS_ORDER.forEach(function (k) {
        var x = h('button', 'ac-opt ac-crest' + (myCls === k ? ' ac-on' : ''), rc); x.title = G.CLASSES[k].name + ' \u2014 ' + G.CLASSES[k].role;
        x.setAttribute('aria-label', G.CLASSES[k].name); x.dataset.cls = k; crest(x, k);
        x.addEventListener('click', function () {
          lastCfg.cls = k;
          if (G.UI && G.UI.setClass) G.UI.setClass(k); else N.setClass(k);   // G.UI.setClass calls back into N.setClass
        });
      });
      var mk = G.CLASSES[myCls] || { name: myCls, color: '#ccc' };
      h('span', 'ac-nl-clsname', rc, mk.name).style.color = mk.color;
      h('button', 'ac-nl-link', rc, 'View abilities').addEventListener('click', function () { uiPage('classes'); });
      h('button', 'ac-nl-link', rc, 'Settings').addEventListener('click', function () { uiPage('settings'); });
      var teams = h('div', 'ac-nl-teams' + (spoils ? ' ac-nl-sp' : ''), card), tlist = [], tsize = spoils ? room.teamSize : room.bracket;
      for (var ti = 0; ti < (spoils ? room.nTeams : 2); ti++) tlist.push(ti);
      tlist.forEach(function (tm) {
        var box = h('div', 'ac-nl-team', teams); box.style.setProperty('--tc', G.TEAM_COLORS[tm % 12] || '#ccc');
        h('h3', null, box, spoils ? (tsize === 1 ? 'FIGHTER ' : 'TEAM ') + (tm + 1) : G.TEAM_NAMES[tm].toUpperCase());
        var n = 0;
        room.players.forEach(function (p) {
          if (p.team !== tm) return; n++;
          var k = G.CLASSES[p.cls] || { name: p.cls, color: '#ccc' };
          var row = h('div', 'ac-nl-p' + (p.pid === myPid ? ' ac-me' : ''), box);
          crest(h('i', null, row), p.cls);
          h('b', null, row, p.name);
          if (p.pid === myPid) h('em', null, row, 'YOU');
          if (p.pid === room.host) h('em', null, row, spoils ? '\u2605' : '\u2605 HOST').title = 'Room host';
          h('span', null, row, k.name).style.color = k.color;
        });
        for (var i = n; i < tsize; i++) h('div', 'ac-nl-ai', box, spoils ? 'Bot' : 'AI gladiator');
        if (spoils) {
          if (mine && mine.team !== tm && n < tsize && tsize > 1) { var jb2 = h('button', 'ac-btn ac-nl-join', box, 'Join team'); jb2.dataset.team = tm; jb2.addEventListener('click', function () { send({ t: 'set', team: tm }); }); }
        } else if (mine && mine.team !== tm) {
          h('button', 'ac-btn', box, 'Switch to this team').addEventListener('click', function () { send({ t: 'set', team: tm }); });
        }
      });
      h('div', 'ac-nl-hint', card, spoils ? (tsize === 1 ? 'Everyone fights alone. Every empty place is filled by a bot.' : 'Friends on the same team drop in together and their bots follow them; every empty place is filled by a bot.')
        : 'Put friends on the same team to fight the AI together, or on opposite teams to fight each other.');
      var bot = h('div', 'ac-nl-foot', card);
      if (room.playing) h('div', 'ac-nl-wait', bot, 'A match is in progress in this room. You will be in the next one.');
      else if (host) h('button', 'ac-btn ac-prim ac-nl-gold ac-nl-start', bot, 'Start Match').addEventListener('click', function () { send({ t: 'start' }); });
      else h('div', 'ac-nl-wait', bot, 'Waiting for the host (\u2605) to start the match\u2026');
    }
    els.msg = h('div', 'ac-nl-msg', w);
    if (N._msg) lobbyMsg(N._msg.text, N._msg.bad);
    if (foc) { var fe = document.getElementById(foc); if (fe) { try { fe.focus(); } catch (e) { } } }
  }

  function onRoom(m) {
    var entered = !N.inRoom;
    room = m; myPid = m.you; N.inRoom = true; pendingJoin = null;
    try { history.replaceState(null, '', location.pathname + '#' + m.code); } catch (e) { }
    if (entered) {
      N._msg = null;
      if (!N.active) uiPage('online');
      // bring the class picked in the menu into the room if the server has a different one
      var mine = null; m.players.forEach(function (p) { if (p.pid === myPid) mine = p; });
      if (mine && mine.cls !== curCls()) send({ t: 'set', cls: curCls() });
    }
    renderLobby(); changed();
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
    if (m.mode === 'spoils') return beginSpoils(m);
    myId = m.you; units = {}; projs = {}; zones = {};
    G.setMap(m.map);
    var mineD = null; m.units.forEach(function (d) { if (d.id === myId) mineD = d; });
    myTeam = mineD.team;
    S = {
      map: G.map.id, phase: 'prep', sim: 'prep', demo: false, net: true, phaseT: 7, time: 0, t: 0, gate: 0, dampening: 0, bracket: m.bracket,
      units: [], player: null, projectiles: [], zones: [], winner: null, dev: {}, devN: 0,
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
    N.active = true; N._msg = null; renderLobby(); changed();
    try { if (G.UI) G.UI.showHud(S); } catch (e) { console.error(e); }
    try { if (G.Audio) { G.Audio.init(); G.Audio.setAmbience('arena'); G.Audio.play('start'); } } catch (e) { }
  }

  /* Spoils of War online: the start message lists every unit once ([id, team, cls, name, maxHp, human, x, y, mob/elite bits, scale, kind, speed, height, aim]);
     after that the server sends only the units near our fighter, and only what changed (see onSnapSpoils). */
  function beginSpoils(m) {
    myId = m.you; units = {}; projs = {}; zones = {}; loot = {};
    G.setMap('wilds');
    var mineA = null, st = m.storm || {}, i;
    for (i = 0; i < m.units.length; i++) if (m.units[i][0] === myId) mineA = m.units[i];
    myTeam = mineA[1];
    S = {
      map: 'wilds', mode: 'spoils', phase: 'prep', sim: 'prep', demo: false, net: true, phaseT: G.GLIDE.prep, time: 0, t: 0, gate: 1, dampening: 0, bracket: m.teamSize,
      units: [], player: null, projectiles: [], zones: [], winner: null, done: false,
      cfg: { mode: 'spoils', teamSize: m.teamSize, cls: mineA[2], difficulty: 'normal' }, diff: { dmgMul: 1 }, resultShown: true,
      loot: [], lootId: 1, feed: [], teamSize: m.teamSize, nTeams: m.nTeams, teamsLeft: m.nTeams, placement: 0,
      chests: (m.chests || []).map(function (c) { return { id: c[0], x: c[1], y: c[2], kind: CHEST_KINDS[c[3]] || 'wooden', open: false, openT: 0, rot: c[4], bornT: 0 }; }),
      storm: { x: st.x || 0, y: st.y || 0, r: st.r, r0: st.r0, r1: st.r1, wait: st.wait, dur: st.dur, tick: 0 }
    };
    m.units.slice().sort(function (a, b) { return T(a[1]) - T(b[1]) || (b[0] === myId) - (a[0] === myId); }).forEach(function (a) {
      var k = G.CLASSES[a[2]] || G.CLASSES.vanguard;
      var u = mkUnit({ id: a[0], team: a[1], cls: a[2], name: a[3], maxHp: a[4], maxRes: k.resource.max, human: !!a[5], x: a[6], y: a[7] });
      u.isMob = !!(a[8] & 1); u.elite = !!(a[8] & 2); u.scale = a[9] || 1; if (a[10]) { u.kind = a[10]; if (G.Spoils && G.Spoils.LOOKS && G.Spoils.LOOKS[a[10]]) u.look = G.Spoils.LOOKS[a[10]]; }   // creatures have their own models
      u.speed = a[11] || k.speed; u.free = true; u.res = k.resource.start; u.level = u.isMob ? 0 : 1;
      u.sz = u.jz = a[12] || 0; u.glide = u.jz > 0 ? G.GLIDE.rate : 0; u.z = u.jz; u.aim = a[13] || 0; u.dir = Math.cos(u.aim) >= 0 ? 1 : -1;
      if (!u.isMob) { u.loadout = ['empty_slot', 'empty_slot', 'empty_slot', 'empty_slot', 'empty_slot', 'empty_slot', 'empty_slot']; u.loadVer = 0; u.ranks = {}; u.xp = 0; u.lvlMul = 1; u.auto = k.auto || null; }
      if (u.id !== myId) { u.far = true; u.x = u.y = FAR; }      // until the first snapshot says it is near us
      units[u.id] = u; S.units.push(u);
    });
    me = S.player = units[myId];
    ackTp = 0; sendT = 0; driftT = 0;
    E.use(S);
    if (G.Vfx && G.Vfx.reset) { try { G.Vfx.reset(); } catch (e) { } }
    if (G._buildModels) G._buildModels(S);
    if (G._camReset) G._camReset(Math.atan2(-me.y, -me.x));
    try { if (G._cam) { G._cam.pitch = G._cam.pitchT = 0.62; } } catch (e) { }      // dropping in: look down at the map
    N.active = true; N._msg = null; renderLobby(); changed();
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
          if (S.mode && d.kind === 'cc' && d.u === me) return;      // the break-free panel already says it
          if (d.u && (d.kind === 'dmg' || d.kind === 'crit') && !d.dot) d.u.flash = 1;
        } else if (name === 'victory') d.team = T(d.team);
        else if (name === 'death' && d.u && !S.mode) {
          if (G.UI && G.UI.announce) G.UI.announce(d.u.name + ' has fallen', d.u.team === 1 ? 'good' : 'bad');
          if (G.Audio) G.Audio.play(d.u.team === 1 ? 'cheer' : 'gasp', { vol: 0.8 });
        }
        if (S.mode && d.u && d.u.far) return;                    // about someone we cannot see
        if (G.Vfx && G.Vfx.emit) G.Vfx.emit(name, d);
      } else if (ev[0] === 'f') { if (G.UI && G.UI.announce) G.UI.announce(ev[1], ev[2]); }      // Spoils of War: a line meant for this player only (pick-ups, levels, kills)
      else if (ev[0] === 's') { if (G.Audio) G.Audio.play(ev[1], { pan: ev[2], vol: ev[3] }); }
      else if (ev[0] === 'a') { if (G.Audio) G.Audio.ability(ev[1], ev[2], { pan: ev[3], cls: ev[4] || undefined, vol: ev[5] }); }
    } catch (e) { if (!onEvent.w) { onEvent.w = 1; console.error('net event', e); } }
  }

  function setCast(u, c) {
    if (c) {
      if (u.cast && u.cast.ab === c[0]) { u.cast.t = c[1]; u.cast.dur = c[2]; u.cast.target = units[c[3]] || null; }
      else u.cast = { ab: c[0], t: c[1], dur: c[2], target: units[c[3]] || null };
    } else u.cast = null;
  }
  function setAuras(u, list) {   // keeps object identity where possible
    var old = u.auras, nw = [], k, j;
    for (k = 0; k < list.length; k++) {
      var r = list[k], ex = null;
      for (j = 0; j < old.length; j++) if (old[j].id === r[0]) { ex = old[j]; break; }
      var def = G.AURAS[r[0]]; if (!def) continue;
      if (!ex) ex = { id: r[0], name: def.name, kind: def.kind, cc: def.cc || null, vis: def.vis, icon: def.icon, def: def, tickT: 0 };
      ex.t = r[1]; ex.dur = r[2]; ex.src = units[r[3]] || null; ex.absorb = r[4];
      nw.push(ex);
    }
    u.auras = nw;
  }
  // Spoils of War snapshot: u = [[id, motion|0, state|0]...] (changed units near us), g = ids that went out of range,
  // me = own cooldowns etc., lo = own loadout when it changed, la/lr = loot added/removed, co = chests opened, sr = storm radius, tl = teams left
  function onSnapSpoils(m) {
    var i, r, u, q, st, wasSim = S.sim;
    S.sim = S.phase = m.ph; S.phaseT = m.pt; S.time = m.tm;
    S.winner = m.w == null ? null : (m.w < 0 ? -1 : T(m.w));
    if (m.sr != null) S.storm.r = m.sr;
    if (m.tl != null) S.teamsLeft = m.tl;
    for (i = 0; i < m.u.length; i++) {
      r = m.u[i]; u = units[r[0]]; if (!u) continue;
      q = r[1]; st = r[2];
      if (q) {
        u.sx = q[0]; u.sy = q[1]; u.sz = q[2];
        if (u !== me) { u.vx = q[3]; u.vy = q[4]; }
        u.aim = q[5]; u.dir = q[6];
        if (u.far) { u.far = false; u.x = u.sx; u.y = u.sy; u.z = u.sz; }
      }
      if (st) {
        u.hp = st[0]; u.maxHp = st[1];
        var alive = !!(st[3] & 1), gl = !!(st[3] & 8);
        if (u.alive && !alive) { u.deadT = 0; u.selected = false; }
        u.alive = alive; u.stealth = !!(st[3] & 2); u.dashing = !!(st[3] & 4); u.autoOn = !!(st[3] & 16);
        if (u.glide && !gl) { u.jz = 0; u.vz = 0; }
        u.glide = gl ? G.GLIDE.rate : 0;
        var an = ANIMS[st[4]] || 'idle';
        if (u === me && alive && (an === 'idle' || an === 'run')) { /* decided locally from real movement */ }
        else { if (an !== u.anim || Math.abs(u.animT - st[5]) > 0.25) u.animT = st[5]; u.anim = an; }
        u.attackDur = st[6]; u.animAb = st[13] || null;
        if (u !== me) u.target = units[st[7]] || null;
        u.tp = st[8];
        setCast(u, st[9]);
        setAuras(u, st[10]);
        if (u !== me) { if (st[11] > 0 && !(u.rollT > 0)) { u.rollT = st[11]; u.rollDur = C.DODGE_DUR; } u.rollYaw = st[12]; }
        if (st[14]) u.level = st[14];
        E.recomputeCC(u);
        u.absorb = st[2];
      }
    }
    if (m.g) for (i = 0; i < m.g.length; i++) { u = units[m.g[i]]; if (u && u !== me) { u.far = true; u.x = u.y = u.sx = u.sy = FAR; u.vx = u.vy = 0; u.target = null; u.cast = null; if (me.target === u) me.target = null; } }
    if (m.me && me) {
      q = m.me; me.gcd = q[0]; me.cds = q[1];
      me.dr.stun.n = q[2][0]; me.dr.incap.n = q[2][1]; me.dr.root.n = q[2][2];
      if (q[3] != null) me.stam = q[3];
      me.res = q[4]; me.level = q[5]; me.xp = q[6]; me.lvlMul = 1 + 0.05 * (q[5] - 1);
      if (m.lo) { me.loadout = m.lo[0]; me.ranks = m.lo[1] || {}; }
      me.loadVer = q[7];
    }
    if (m.la) for (i = 0; i < m.la.length; i++) {
      q = m.la[i];
      if (!loot[q[0]]) { loot[q[0]] = { id: q[0], ab: q[1], tier: G.Spoils ? G.Spoils.tierOf(q[1]) : 'common', x: q[2], y: q[3], t: q[4], dur: q[5] }; S.loot.push(loot[q[0]]); }
    }
    if (m.lr) for (i = 0; i < m.lr.length; i++) { q = loot[m.lr[i]]; if (q) { delete loot[m.lr[i]]; var li = S.loot.indexOf(q); if (li >= 0) S.loot.splice(li, 1); } }
    if (m.ca) for (i = 0; i < m.ca.length; i++) {             // chests that arrived mid-match (bornT drives the arrival animation)
      q = m.ca[i];
      for (var cj = 0; cj < S.chests.length; cj++) if (S.chests[cj].id === q[0]) break;
      if (cj === S.chests.length) S.chests.push({ id: q[0], x: q[1], y: q[2], kind: CHEST_KINDS[q[3]] || 'wooden', open: false, openT: 0, rot: q[4], bornT: S.t });
    }
    if (m.co) for (i = 0; i < m.co.length; i++) for (var ci = 0; ci < S.chests.length; ci++) if (S.chests[ci].id === m.co[i] && !S.chests[ci].open) { S.chests[ci].open = true; S.chests[ci].openT = S.t; }
    snapWorld(m);
    if (wasSim !== 'over' && S.sim === 'over') {
      S.done = true;
      try { if (G.Audio) { G.Audio.play(S.winner === 0 ? 'victory' : 'defeat'); if (S.winner === 0) G.Audio.play('cheer'); } } catch (e) { }
    }
  }

  function onSnap(m) {
    if (!S) return;
    if (S.mode) return onSnapSpoils(m);
    var i, a, u, k;
    var wasSim = S.sim;
    S.sim = S.phase = m.ph; S.phaseT = m.pt; S.time = m.tm; S.gate = m.g; S.dampening = m.d; G.mapT = S.time; if (m.dv) S.dev = m.dv;
    S.winner = m.w == null ? null : T(m.w);
    for (i = 0; i < m.u.length; i++) {
      a = m.u[i]; u = units[a[0]]; if (!u) continue;
      u.sx = a[1]; u.sy = a[2]; u.sz = a[3];
      if (u !== me) { u.vx = a[4]; u.vy = a[5]; }
      u.aim = a[6]; u.dir = a[7]; u.hp = a[8]; u.res = a[9];
      var alive = !!(a[11] & 1);
      if (u.alive && !alive) { u.deadT = 0; u.selected = false; }
      var wasStealth = u.stealth;
      u.alive = alive; u.stealth = !!(a[11] & 2); u.dashing = !!(a[11] & 4); u.autoOn = !!(a[11] & 16);
      void wasStealth;   // target stays locked through stealth; the server stops auto-attack
      var an = ANIMS[a[12]] || 'idle';
      if (u === me && alive && (an === 'idle' || an === 'run')) { /* decided locally from real movement */ }
      else { if (an !== u.anim || Math.abs(u.animT - a[13]) > 0.25) u.animT = a[13]; u.anim = an; }
      u.attackDur = a[14]; u.animAb = a[25] || null;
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
    snapWorld(m);
    if (wasSim !== 'over' && S.sim === 'over') {
      try { if (G.Audio) { G.Audio.play(S.winner === 0 ? 'victory' : 'defeat'); if (S.winner === 0) G.Audio.play('cheer'); } } catch (e) { }
    }
  }
  function snapWorld(m) {   // projectiles, zones and events (same in both snapshot formats; absent lists mean "none")
    var i, a, k, mp = m.p || [], mz = m.z || [], mev = m.e || [];
    // projectiles
    var seen = {}, list = [];
    for (i = 0; i < mp.length; i++) {
      a = mp[i]; var p = projs[a[0]];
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
    for (i = 0; i < mz.length; i++) {
      a = mz[i]; var z = zones[a[0]];
      if (!z) z = zones[a[0]] = { kind: 'trap', zid: a[0], x: a[1], y: a[2], r: a[3], src: null };
      z.t = a[4]; z.arm = a[5]; z.dur = a[6]; z.team = T(a[7]); z.armed = !!a[8]; z.ab = a[9]; z.x0 = a[10]; z.y0 = a[11];
      seen[a[0]] = 1; list.push(z);
    }
    for (k in zones) if (!seen[k]) delete zones[k];
    S.zones = list;
    for (i = 0; i < mev.length; i++) onEvent(mev[i]);
  }

  function collide(u) {
    var obs = G.OBSTACLES, i;
    for (i = 0; i < obs.length; i++) {
      var dx = u.x - obs[i].x, dy = u.y - obs[i].y, rr = obs[i].r + G.UNIT_R, d2 = dx * dx + dy * dy;
      if (d2 < rr * rr && G.solid(obs[i])) { var dl = Math.sqrt(d2) || 1; u.x = obs[i].x + dx / dl * rr; u.y = obs[i].y + dy / dl * rr; }
    }
    G.clampArena(u, G.UNIT_R + 4);
    if (S.sim === 'prep' && !S.mode) { if (u.sTeam === 0) u.x = Math.min(u.x, -G.map.penX); else u.x = Math.max(u.x, G.map.penX); }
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
      if (u.far) continue;                                         // not being sent to us right now (Spoils of War, out of range)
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
        if (S.mode) u.jz = Math.max(0, u.sz - G.groundH(u.x, u.y));
      }
    }
    if (me) {
      var cc = me.ccs, ox = me.x, oy = me.y;
      var ackTp0 = ackTp;
      if (me.gz == null) me.gz = G.groundH(me.x, me.y);
      var forced = !me.alive || me.dashing || cc.stun || cc.incap || cc.fear || me.tp !== ackTp;
      if (forced) {
        if (me.tp !== ackTp || me.dashing) { me.x = me.sx; me.y = me.sy; }
        else { var g = 1 - Math.exp(-dt * 14); me.x += (me.sx - me.x) * g; me.y += (me.sy - me.y) * g; }
        ackTp = me.tp; driftT = 0; me.roll = null;
        if (G.map.cliffs) { me.gz = G.surfH(me.x, me.y, me.sz); me.jz = me.dashing || me.tp !== ackTp0 ? Math.max(0, me.sz - me.gz) : me.jz; }
        else if (me.dashing) { me.jz = Math.max(0, me.sz - G.groundH(me.x, me.y)); }
      } else {
        var mx = me.move.x, my = me.move.y;
        if (cc.root) mx = my = 0;
        if (me.roll) {   // locally predicted dodge roll: fast burst along the roll direction
          var rl = me.roll; rl.t += dt;
          var rf = Math.min(1, rl.t / C.DODGE_DUR), re = 1 - (1 - rf) * (1 - rf), step = (re - rl.e) * C.DODGE_DIST; rl.e = re;
          me.x += rl.dx * step; me.y += rl.dy * step;
          if (rf >= 1) me.roll = null;
        } else if (me.glide) G.glideMove(me, mx, my, (me.speed || G.CLASSES[me.cls].speed) * 2.6, dt);
        else if (mx || my) { var sp = (me.speed || G.CLASSES[me.cls].speed) * cc.slow; me.x += mx * sp * dt; me.y += my * sp * dt; }
        collide(me);
        if (G.map.cliffs) G.cliffMove(me, ox, oy);            // ledges stop you and edges drop you, exactly as on the server
        var ddx = me.x - me.sx, ddy = me.y - me.sy;
        if (ddx * ddx + ddy * ddy > 200 * 200) { driftT += dt; if (driftT > 0.7) { me.x = me.sx; me.y = me.sy; driftT = 0; } } else driftT = 0;
      }
      if (me.glide) {                      // Spoils of War drop-in: steer freely, the server owns the descent
        var gz = Math.max(0, me.sz - G.groundH(me.sx, me.sy));
        me.jz = Math.max(0, me.jz - G.glideRate(me) * dt); me.vz = 0;
        me.jz += (gz - me.jz) * Math.min(1, dt * 3);          // ease toward the server's height instead of snapping
        if (Math.abs(me.jz - gz) > 160) me.jz = gz;
      } else if (!me.dashing && (me.jz > 0 || me.vz > 0)) { me.jz += me.vz * dt; me.vz -= 980 * dt; if (me.jz <= 0) { me.jz = 0; me.vz = 0; } }
      if (!G.map.cliffs) me.gz = G.groundH(me.x, me.y);
      me.z = me.gz + me.jz;
      if (dt > 0) { var nvx = (me.x - ox) / dt, nvy = (me.y - oy) / dt; me.vx += (nvx - me.vx) * Math.min(1, dt * 14); me.vy += (nvy - me.vy) * Math.min(1, dt * 14); }
      if (me.alive && (me.anim === 'idle' || me.anim === 'run')) {
        var want = Math.sqrt(me.vx * me.vx + me.vy * me.vy) > 30 ? 'run' : 'idle';
        if (want !== me.anim) { me.anim = want; me.animT = 0; }
      }
      if (me.target && (!me.target.alive || me.target.far || !C.visible(me, me.target))) me.target = null;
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
    if (S.loot) for (i = 0; i < S.loot.length; i++) S.loot[i].t += dt;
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
    if (result && result.mode === 'spoils') {   // already written from this player's point of view by the server (placement, own team, top rivals)
      result.online = true; result.autoReturn = 8;
      S.placement = result.placement || 0;
      try { if (G.UI) G.UI.showResult(result); } catch (e) { console.error(e); }
      return;
    }
    var b = S.bracket, rating = (G.profile && G.profile.rating[b]) || 1500;
    var r = {
      win: result.winner === myTeam, bracket: b, duration: result.duration, ratingBefore: rating, ratingAfter: rating,
      online: true, autoReturn: 8,
      units: result.units.map(function (x) { return { name: x.name, cls: x.cls, team: T(x.team), isPlayer: x.id === myId, dmg: x.dmg, heal: x.heal, cc: x.cc, kills: x.kills, alive: x.alive }; })
    };
    try { if (G.UI) G.UI.showResult(r); } catch (e) { console.error(e); }
  }

  /* ================= glue ================= */
  function install() {
    buildUI();
    var rematch0 = G.rematch, menu0 = G.toMenu;
    N._toMenu = menu0;
    // G.startMatch is untouched: solo matches start from the PLAY page, online ones from the room on the ONLINE page.
    G.rematch = function () {   // after an online match: back to the room lobby (still in the room), ready for the next START
      if (N.active || N.inRoom) { N.active = false; S = null; uiPage('online'); menu0(); renderLobby(); changed(); return; }
      return rematch0();
    };
    G.toMenu = function () {
      if (N.active || N.inRoom) { N.active = false; S = null; send({ t: 'leave' }); room = null; N.inRoom = false; try { history.replaceState(null, '', location.pathname); } catch (e) { } renderLobby(); changed(); }
      return menu0();
    };
    connect();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(install, 0); }); else setTimeout(install, 0);
})();
