/* 96-ranks.js — leaderboards: win/loss records vs each AI difficulty and for online 1v1 / 2v2 / 3v3, plus the
   Spoils of War boards (Solo / Duos / Trios / Squads: wins, podiums, games, kills, best placement).
   Records live on the game server (/api/...), so this only works on the hosted version. */
(function () {
  'use strict';
  var G = window.G, R = G.Ranks = {};
  var hosted = /^https?:$/.test(location.protocol);
  var uid = '', root = null, data = null, state = 'idle', tabA = 'normal', tabB = 2, tabC = 1;
  try { uid = localStorage.getItem('aca_uid') || ''; } catch (e) { }
  if (!/^[a-z0-9]{16,40}$/.test(uid)) {
    uid = ''; for (var i = 0; i < 24; i++) uid += 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)];
    try { localStorage.setItem('aca_uid', uid); } catch (e) { }
  }
  R.uid = uid;
  R.name = function () { var n = 'Player'; try { n = localStorage.getItem('aca_name') || 'Player'; } catch (e) { } return n; };
  function setName(n) { try { localStorage.setItem('aca_name', n); } catch (e) { } }

  R.reportSolo = function (difficulty, bracket, win) {
    if (!hosted) return;
    try {
      fetch('/api/solo', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: uid, name: R.name(), difficulty: difficulty, bracket: bracket, win: !!win }) }).catch(function () { });
    } catch (e) { }
  };

  /* Spoils of War result: teamSize 1-4, placement 1 = your team won, out of nTeams teams. */
  R.reportSpoils = function (teamSize, placement, nTeams, kills) {
    if (!hosted) return;
    try {
      var n = Math.round(+nTeams) || 0, p = Math.round(+placement) || 0, k = Math.round(+kills) || 0;
      if (p > n && n >= 2) p = n;
      fetch('/api/spoils', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: uid, name: R.name(), teamSize: Math.round(+teamSize) || 0, placement: p, nTeams: n, kills: Math.max(0, Math.min(60, k)) }) }).catch(function () { });
    } catch (e) { }
  };

  var CSS = [
    '.rk{max-width:74em;margin:0 auto;padding:.4em 0 2em;font-size:1em;color:#e8e0d0}',
    '.rk h3{font:700 1.25em Georgia,serif;letter-spacing:.16em;color:#e6c574;margin:0 0 .5em;text-transform:uppercase}',
    '.rk-grid{display:grid;grid-template-columns:1fr 1fr;gap:1.3em}',
    '@media(max-width:900px){.rk-grid{grid-template-columns:1fr}}',
    '.rk-card{background:linear-gradient(180deg,rgba(29,25,36,.94),rgba(18,16,23,.94));border:1px solid #6d5a2c;border-radius:5px;padding:1em 1.2em;min-height:20em}',
    '.rk-tabs{display:flex;gap:.4em;margin-bottom:.7em;flex-wrap:wrap}',
    '.rk-wide{margin-top:1.3em;min-height:0;overflow-x:auto}',
    '.rk-tabs button,.rk-top button{cursor:pointer;pointer-events:auto;background:#261f2e;border:1px solid #6d5a2c;color:#f2e8d2;border-radius:4px;padding:.45em .9em;font:600 .9em system-ui,sans-serif}',
    '.rk-tabs button.on{border-color:#ffe08a;background:#4a3a16;color:#fff3c4}',
    '.rk table{width:100%;border-collapse:collapse;font-size:.95em}',
    '.rk th{text-align:left;color:#a89c86;font-weight:600;font-size:.8em;letter-spacing:.1em;text-transform:uppercase;padding:.35em .4em;border-bottom:1px solid #3a3144}',
    '.rk td{padding:.4em .4em;border-bottom:1px solid #2a2431}',
    '.rk td.n,.rk th.n{text-align:right;font-variant-numeric:tabular-nums}',
    '.rk tr.me td{color:#ffe9a6;font-weight:700;background:rgba(201,162,74,.10)}',
    '.rk-empty{color:#8f8573;font-style:italic;padding:1.2em .4em}',
    '.rk-top{display:flex;gap:.8em;align-items:center;flex-wrap:wrap;margin-bottom:1.1em}',
    '.rk-top input{pointer-events:auto;background:#0d0b10;border:1px solid #5b4a25;color:#f2e8d2;border-radius:4px;padding:.5em .7em;font:1em system-ui,sans-serif;width:12em}',
    '.rk-note{color:#a89c86;font-size:.88em}',
    '.rk-warn{color:#ffb08a;font-size:.88em;margin-bottom:.9em}'
  ].join('\n');
  function h(tag, cls, parent, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; if (parent) parent.appendChild(e); return e; }

  function table(parent, rows) {
    if (!rows || !rows.length) { h('div', 'rk-empty', parent, 'No matches recorded yet. Be the first on the board.'); return; }
    var t = h('table', null, parent), hr = h('tr', null, h('thead', null, t));
    ['#', 'Player', 'Wins', 'Losses', 'Win rate'].forEach(function (x, i) { h('th', i === 1 ? null : 'n', hr, x); });
    var tb = h('tbody', null, t);
    rows.forEach(function (r, i) {
      var tr = h('tr', r.me ? 'me' : null, tb), tot = r.w + r.l;
      h('td', 'n', tr, String(i + 1)); h('td', null, tr, r.name + (r.me ? ' (you)' : ''));
      h('td', 'n', tr, String(r.w)); h('td', 'n', tr, String(r.l)); h('td', 'n', tr, tot ? Math.round(r.w / tot * 100) + '%' : '–');
    });
  }

  function spoilsTable(parent, rows) {
    if (!rows || !rows.length) { h('div', 'rk-empty', parent, 'No matches recorded yet. Be the first on the board.'); return; }
    var t = h('table', null, parent), hr = h('tr', null, h('thead', null, t));
    ['#', 'Name', 'Wins', 'Podiums', 'Games', 'Win %', 'Kills', 'Best'].forEach(function (x, i) { h('th', i === 1 ? null : 'n', hr, x); });
    var tb = h('tbody', null, t);
    rows.forEach(function (r, i) {
      var tr = h('tr', r.me ? 'me' : null, tb), g = r.games || 0;
      h('td', 'n', tr, String(i + 1)); h('td', null, tr, r.name + (r.me ? ' (you)' : ''));
      h('td', 'n', tr, String(r.wins || 0)); h('td', 'n', tr, String(r.podiums || 0)); h('td', 'n', tr, String(g));
      h('td', 'n', tr, g ? Math.round((r.wins || 0) / g * 100) + '%' : '–');
      h('td', 'n', tr, String(r.kills || 0)); h('td', 'n', tr, r.best ? '#' + r.best : '–');
    });
  }

  function render() {
    if (!root) return;
    root.textContent = '';
    var w = h('div', 'rk', root);
    if (!hosted) { h('h3', null, w, 'Leaderboards'); h('div', 'rk-empty', w, 'Leaderboards are kept on the game server, so they are only available on the hosted version of the game.'); return; }
    var top = h('div', 'rk-top', w);
    h('span', 'rk-note', top, 'Your name on the boards');
    var inp = h('input', null, top); inp.id = 'rk-name'; inp.maxLength = 14; inp.value = R.name();
    inp.addEventListener('input', function () { setName(inp.value); });
    inp.addEventListener('keydown', function (e) { e.stopPropagation(); });
    h('button', null, top, 'Refresh').addEventListener('click', function () { load(); });
    if (state === 'loading' && !data) { h('div', 'rk-empty', w, 'Loading…'); return; }
    if (state === 'error' && !data) { h('div', 'rk-empty', w, 'Could not reach the leaderboard server. Try Refresh.'); return; }
    if (data && !data.persistent) h('div', 'rk-warn', w, 'No database is connected to the server yet, so these records reset whenever the server restarts.');
    var grid = h('div', 'rk-grid', w);
    var a = h('div', 'rk-card', grid); h('h3', null, a, 'Versus AI');
    var ta = h('div', 'rk-tabs', a);
    [['easy', 'Recruit'], ['normal', 'Gladiator'], ['hard', 'Champion']].forEach(function (d) {
      h('button', tabA === d[0] ? 'on' : null, ta, d[1]).addEventListener('click', function () { tabA = d[0]; render(); });
    });
    table(a, data && data.solo ? data.solo[tabA] : []);
    var b = h('div', 'rk-card', grid); h('h3', null, b, 'Online');
    var tb = h('div', 'rk-tabs', b);
    [1, 2, 3].forEach(function (n) { h('button', tabB === n ? 'on' : null, tb, n + 'v' + n).addEventListener('click', function () { tabB = n; render(); }); });
    table(b, data && data.online ? data.online[tabB] : []);
    var c = h('div', 'rk-card rk-wide', w); h('h3', null, c, 'Spoils of War');
    var tc = h('div', 'rk-tabs', c);
    [[1, 'Solo'], [2, 'Duos'], [3, 'Trios'], [4, 'Squads']].forEach(function (d) {
      h('button', tabC === d[0] ? 'on' : null, tc, d[1]).addEventListener('click', function () { tabC = d[0]; render(); });
    });
    spoilsTable(c, data && data.spoils ? data.spoils[tabC] : []);
    h('div', 'rk-note', c, 'Podium: top 3 in Solo, top 2 in Duos, Trios and Squads. Best is your highest finish. Ranked by wins, then podiums, then kills.').style.marginTop = '.8em';
    h('div', 'rk-note', w, 'Versus AI counts solo matches of any bracket at that difficulty. Online counts every match played in an online room, including ones with AI filling empty slots.').style.marginTop = '1em';
  }

  function load() {
    if (!hosted) { render(); return; }
    state = 'loading'; render();
    fetch('/api/leaderboard?uid=' + encodeURIComponent(uid)).then(function (r) { return r.json(); }).then(function (d) { data = d; state = 'ok'; render(); })
      .catch(function () { state = 'error'; render(); });
  }
  R.show = function (el) {
    if (!R._css) { var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st); R._css = 1; }
    if (root !== el) { root = el; }
    load();
  };
})();
