/* 50-ui.js — G.UI: DOM overlay (menu, HUD, result screen) + canvas nameplates.
   All CSS is injected from here; every class is prefixed `ac-`. HUD updates are diff-based. */
(function () {
  'use strict';
  var G = window.G = window.G || {};

  var FONT_D = "Georgia, 'Times New Roman', serif";
  var FONT_U = "system-ui, 'Segoe UI', Roboto, sans-serif";
  var TEAM = ['#4aa3ff', '#ff5a4a'];
  var TEAM_LIGHT = ['#9fd0ff', '#ff9a8e'];
  var BRACKETS = [
    { id: 1, tag: '1v1', name: 'Duel', sub: 'One on one. No excuses.' },
    { id: 2, tag: '2v2', name: 'Skirmish', sub: 'You and one ally.' },
    { id: 3, tag: '3v3', name: 'Warband', sub: 'A full three-fighter team.' }
  ];
  var DIFFS = ['easy', 'normal', 'hard'];
  var CC_LABEL = { stun: 'STUNNED', incap: 'INCAPACITATED', fear: 'FEARED', root: 'ROOTED', silence: 'SILENCED' };
  var CC_PRIO = { stun: 5, incap: 4, fear: 3, silence: 2, root: 1 };
  var STORE_KEY = 'ashen_crown_ui_v1';
  var MODE_SVG = '<svg viewBox="0 0 48 48" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">';
  var MODES = [                                 // the two games; PLAY is set up for one of them at a time
    { id: 'arena', sub: '1v1 \u00B7 2v2 \u00B7 3v3 with your class kit', svg: MODE_SVG + '<path d="M9 7l4 1 19 19-4 4L9 12z"/><path d="M39 7l-4 1-19 19 4 4L39 12z"/><path d="M11 30l7 7M37 30l-7 7M13 39l-4 3M35 39l4 3"/></svg>' },
    { id: 'spoils', sub: '12 fighters \u00B7 loot abilities \u00B7 last team standing', svg: MODE_SVG + '<path d="M7 22v17h34V22"/><path d="M7 22c0-8 5-12 12-12h10c7 0 12 4 12 12z"/><path d="M20 22v6h8v-6M15 10v12M33 10v12"/></svg>' }
  ];

  var root = null, inited = false;
  var sel = { bracket: 2, cls: 'vanguard', difficulty: 'normal', allies: ['auto', 'auto'], muted: false, page: 'play', volume: null, mode: 'arena' };   // mode: which game the PLAY page is set up for ('arena' | 'spoils')
  var PAGES = [['play', 'Play'], ['classes', 'Classes'], ['online', 'Online'], ['ranks', 'Leaderboards'], ['settings', 'Settings'], ['howto', 'How to Play']];
  var page = 'play', pageAsked = false;
  var M = null;      // menu refs
  var H = null;      // hud refs (rebuilt per match)
  var hudEl = null, menuEl = null, resultEl = null;

  /* ------------------------------------------------------------------ helpers */
  function el(tag, cls, parent, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function node(e) { return { el: e, v: undefined }; }          // one cached value per wrapper
  function sText(n, s) { if (n.v !== s) { n.v = s; n.el.textContent = s; } }
  function sScale(n, f) {
    f = f < 0 ? 0 : f > 1 ? 1 : f;
    var q = Math.round(f * 400);
    if (n.v !== q) { n.v = q; n.el.style.transform = 'scaleX(' + (q / 400) + ')'; }
  }
  function sClass(n, cls, on) { on = !!on; if (n.v !== on) { n.v = on; n.el.classList.toggle(cls, on); } }
  function sClassName(n, s) { if (n.v !== s) { n.v = s; n.el.className = s; } }
  function sBg(n, url) { if (n.v !== url) { n.v = url; n.el.style.backgroundImage = url ? 'url(' + url + ')' : 'none'; } }
  function sAbsorb(n, hpF, abF) {                              // absorb segment drawn after the hp fill
    if (abF > 1) abF = 1;
    var start = hpF + abF > 1 ? 1 - abF : hpF;
    var a = Math.round(start * 200), b = Math.round(abF * 200), key = a * 1000 + b;
    if (n.v !== key) {
      n.v = key;
      n.el.style.transform = 'translateX(' + (a / 2) + '%) scaleX(' + (b / 200) + ')';
    }
  }
  function fmt(n) {
    n = Math.round(n);
    if (n < 0) n = 0;
    if (n < 1000) return '' + n;
    if (n >= 1000000) return (n / 1000000).toFixed(2) + 'M';
    var r = n % 1000;
    return Math.floor(n / 1000) + ',' + (r < 10 ? '00' : r < 100 ? '0' : '') + r;
  }
  function mmss(s) {
    s = Math.max(0, Math.floor(s));
    var m = Math.floor(s / 60), r = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }
  function sfx(name) { try { if (G.Audio && G.Audio.play) G.Audio.play(name); } catch (e) { /* ignore */ } }
  function blurActive() { try { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); } catch (e) { /* ignore */ } }
  function clsOf(id) { return (G.CLASSES && G.CLASSES[id]) || { id: id, name: id || '?', color: '#aaaaaa', accent: '#ffffff', role: '', armor: '', difficulty: 1, blurb: '', hp: 0, resource: { name: 'Power', color: '#888888', max: 100 }, abilities: [] }; }
  function abOf(id) { return (G.ABILITIES && G.ABILITIES[id]) || null; }
  function abilitiesFor(cls) {
    try { if (G.abilitiesFor) return G.abilitiesFor(cls); } catch (e) { /* ignore */ }
    return clsOf(cls).abilities.concat(['unbound']);
  }
  var DEF_KEYS = ['1', '2', '3', '4', 'Q', 'E', 'F', 'R'];
  var DEF_ACT = { attack: 'T', target: 'Tab', jump: 'Space', ally1: 'F1', ally2: 'F2', ally3: 'F3' };
  var NOKEY = '\u2014';
  function keyFor(i) {                          // label of the key bound to action-bar slot i (follows G.Binds)
    try { if (G.Binds && G.Binds.label && i >= 0 && i < 8) return G.Binds.label('slot' + i) || NOKEY; } catch (e) { /* ignore */ }
    return (G.KEYS && G.KEYS[i]) || DEF_KEYS[i] || '';
  }
  function actKey(id) {                         // label of the key bound to a non-slot action ('attack', 'jump', 'target', 'ally1'..)
    try { if (G.Binds && G.Binds.label) return G.Binds.label(id) || NOKEY; } catch (e) { /* ignore */ }
    return DEF_ACT[id] || '';
  }
  function hasKey(k) { return !!k && k !== NOKEY; }
  function ratingOf(b) {
    var p = G.profile, r = p && p.rating && p.rating[b];
    return typeof r === 'number' && isFinite(r) ? Math.round(r) : 1500;
  }
  function recordOf(b) {
    var p = G.profile || {}, w = p.wins, l = p.losses;
    if (w && typeof w === 'object') w = w[b];
    if (l && typeof l === 'object') l = l[b];
    return { w: +w || 0, l: +l || 0 };
  }
  function cdLeft(u, id) {
    if (G.Combat && G.Combat.cdLeft) return G.Combat.cdLeft(u, id) || 0;
    return (u.cds && u.cds[id]) || 0;
  }
  function isVisible(p, u) {
    if (u.hidden) return false;                                // set by the engine each frame
    if (!p || u.team === p.team) return true;
    if (G.Combat && G.Combat.visible) return !!G.Combat.visible(p, u);
    return !u.stealth;
  }
  function ccAura(u) {                                          // strongest crowd-control aura on u, or null
    var as = u.auras, best = null, bp = 0, i, a, p;
    if (!as) return null;
    for (i = 0; i < as.length; i++) {
      a = as[i]; p = a.cc ? (CC_PRIO[a.cc] || 0) : 0;
      if (p > bp || (p === bp && p > 0 && a.t > best.t)) { best = a; bp = p; }
    }
    return best;
  }
  function timeKey(t) { return t >= 3 ? Math.ceil(t) * 10 : Math.ceil(t * 10); }
  function timeStr(k) { return k >= 30 ? '' + (k / 10) : (k / 10).toFixed(1); }

  /* ------------------------------------------------------------------ icons */
  var iconCache = {};
  function initials(name) {
    var parts = String(name).split(/[\s_:]+/), s = '';
    for (var i = 0; i < parts.length && s.length < 2; i++) if (parts[i]) s += parts[i].charAt(0).toUpperCase();
    return s || '?';
  }
  function fallbackIcon(id, size) {
    var c = document.createElement('canvas'); c.width = c.height = size;
    var x = c.getContext('2d'), col = '#c9a24a', label = initials(id);
    if (id.indexOf('cls:') === 0) { var k = clsOf(id.slice(4)); col = k.color; label = k.name.charAt(0).toUpperCase(); }
    else if (abOf(id)) { col = abOf(id).color || col; label = initials(abOf(id).name); }
    else if (G.AURAS && G.AURAS[id]) { label = initials(G.AURAS[id].name); }
    else if (id === 'dampening') { col = '#b46bff'; label = '\u25BC'; }
    else if (id === 'rating') { col = '#e2bf6a'; label = '\u2605'; }
    var g = x.createLinearGradient(0, 0, 0, size);
    g.addColorStop(0, '#2b2832'); g.addColorStop(1, '#0e0d12');
    x.fillStyle = g; x.fillRect(0, 0, size, size);
    var rg = x.createRadialGradient(size / 2, size * 0.42, 1, size / 2, size / 2, size * 0.62);
    rg.addColorStop(0, col); rg.addColorStop(1, 'rgba(0,0,0,0)');
    x.globalAlpha = 0.55; x.fillStyle = rg; x.fillRect(0, 0, size, size); x.globalAlpha = 1;
    x.strokeStyle = col; x.lineWidth = Math.max(2, size / 16); x.strokeRect(1, 1, size - 2, size - 2);
    x.fillStyle = '#ffffff'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = 'bold ' + Math.round(size * (label.length > 1 ? 0.4 : 0.52)) + 'px ' + FONT_D;
    x.lineWidth = Math.max(2, size / 14); x.strokeStyle = 'rgba(0,0,0,.75)'; x.lineJoin = 'round';
    x.strokeText(label, size / 2, size / 2 + size * 0.03); x.fillText(label, size / 2, size / 2 + size * 0.03);
    return c.toDataURL();
  }
  function icon(id, size) {
    size = size || 64;
    var key = id + '@' + size, u = iconCache[key];
    if (u) return u;
    try { if (G.Icons && G.Icons.url) u = G.Icons.url(id, size); } catch (e) { u = null; }
    if (!u) { try { u = fallbackIcon(String(id), size); } catch (e2) { u = ''; } }
    iconCache[key] = u;
    return u;
  }
  function setIcon(e, id, size) { var u = icon(id, size); if (u) e.style.backgroundImage = 'url(' + u + ')'; }

  var SVG_SOUND = '<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M16.5 8.5a5 5 0 010 7"/><path d="M19 6a8.5 8.5 0 010 12"/></svg>';
  var SVG_MUTE = '<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor"/><path d="M17 9l5 6M22 9l-5 6"/></svg>';

  /* ------------------------------------------------------------------ persistence / audio */
  function loadPrefs() {
    try {
      var raw = window.localStorage.getItem(STORE_KEY);
      if (!raw) return;
      var o = JSON.parse(raw);
      if (o.bracket === 1 || o.bracket === 2 || o.bracket === 3) sel.bracket = o.bracket;
      if (G.CLASSES && G.CLASSES[o.cls]) sel.cls = o.cls;
      if (DIFFS.indexOf(o.difficulty) >= 0) sel.difficulty = o.difficulty;
      if (o.allies && o.allies.length === 2) {
        sel.allies = o.allies.map(function (a) { return (G.CLASSES && G.CLASSES[a]) ? a : 'auto'; });
      }
      sel.muted = !!o.muted;
      if (typeof o.volume === 'number' && o.volume >= 0 && o.volume <= 1) sel.volume = o.volume;
      for (var pi = 0; pi < PAGES.length; pi++) if (PAGES[pi][0] === o.page) sel.page = o.page;
      if (o.mode === 'spoils' || o.mode === 'arena') sel.mode = o.mode;
      if (o.page === 'modes') { sel.page = 'play'; sel.mode = 'spoils'; }      // the old Game Modes tab now lives on PLAY
    } catch (e) { /* ignore */ }
  }
  function savePrefs() {
    try { window.localStorage.setItem(STORE_KEY, JSON.stringify(sel)); } catch (e) { /* ignore */ }
  }
  function isMuted() {
    try { if (G.Audio && G.Audio.isMuted) return !!G.Audio.isMuted(); } catch (e) { /* ignore */ }
    return sel.muted;
  }
  function setMuted(m) {
    sel.muted = !!m;
    try { if (G.Audio && G.Audio.setMuted) G.Audio.setMuted(sel.muted); } catch (e) { /* ignore */ }
    savePrefs(); refreshMute();
  }
  var muteBtns = [];
  function refreshMute() {
    var m = isMuted();
    for (var i = 0; i < muteBtns.length; i++) {
      if (!muteBtns[i].isConnected) { muteBtns.splice(i--, 1); continue; }
      muteBtns[i].innerHTML = m ? SVG_MUTE : SVG_SOUND;
      muteBtns[i].classList.toggle('ac-muted', m);
      muteBtns[i].title = m ? 'Sound off — click to unmute' : 'Sound on — click to mute';
    }
    refreshSettings();
  }
  function makeMuteBtn(parent) {
    var b = el('button', 'ac-icobtn', parent);
    b.type = 'button';
    b.addEventListener('click', function () { setMuted(!isMuted()); sfx('click'); b.blur(); });
    muteBtns.push(b); refreshMute();
    return b;
  }

  /* ------------------------------------------------------------------ CSS */
  function injectCss() {
    if (document.getElementById('ac-style')) return;
    var cg = 'linear-gradient(#e6c574,#e6c574)';
    var corners = [
      cg + ' top left/1em 2px no-repeat', cg + ' top left/2px 1em no-repeat',
      cg + ' top right/1em 2px no-repeat', cg + ' top right/2px 1em no-repeat',
      cg + ' bottom left/1em 2px no-repeat', cg + ' bottom left/2px 1em no-repeat',
      cg + ' bottom right/1em 2px no-repeat', cg + ' bottom right/2px 1em no-repeat'
    ].join(',');
    var css = [
      '.ac-root{pointer-events:none;font-family:' + FONT_U + ';font-size:clamp(9.5px,min(1.48vh,0.9vw),22px);color:#e9e2d0;line-height:1.25;overflow:hidden;-webkit-user-select:none;user-select:none;--gold:#c9a24a;--gold2:#e6c574;--t0:#4aa3ff;--t1:#ff5a4a}',
      '.ac-root *{box-sizing:border-box}',
      '.ac-root button{font:inherit;color:inherit;margin:0;outline:none}',
      '.ac-hide{display:none!important}',
      '.ac-layer{position:absolute;inset:0}',
      '.ac-panel{position:relative;background:linear-gradient(180deg,rgba(36,33,41,.94),rgba(15,14,19,.96));border:1px solid rgba(201,162,74,.48);border-radius:.2em;box-shadow:0 .5em 1.6em rgba(0,0,0,.55),inset 0 0 0 1px rgba(0,0,0,.65),inset 0 1px 0 1px rgba(255,236,180,.06)}',
      '.ac-panel::before{content:"";position:absolute;inset:-2px;pointer-events:none;background:' + corners + ';opacity:.95}',
      '.ac-h{font-family:' + FONT_D + ';font-size:1.02em;letter-spacing:.2em;text-transform:uppercase;color:#e6c574;display:flex;align-items:center;gap:.7em;white-space:nowrap}',
      '.ac-h::after{content:"";flex:1;height:1px;background:linear-gradient(90deg,rgba(201,162,74,.7),rgba(201,162,74,0))}',
      '.ac-h small{font-family:' + FONT_U + ';font-size:max(10px,.74em);letter-spacing:.06em;color:#a79f8d;text-transform:none;order:3}',
      '@keyframes ac-fade{from{opacity:0}to{opacity:1}}',
      '@keyframes ac-rise{from{opacity:0;transform:translateY(.8em)}to{opacity:1;transform:none}}',

      /* ---------- generic buttons ---------- */
      '.ac-btn{pointer-events:auto;cursor:pointer;border:1px solid rgba(201,162,74,.55);background:linear-gradient(180deg,#34303a,#1a181f);color:#eadfc2;padding:.55em 1.2em;border-radius:.2em;letter-spacing:.08em;transition:filter .15s,border-color .15s,transform .1s,box-shadow .15s;box-shadow:inset 0 1px 0 rgba(255,236,180,.1),0 .2em .5em rgba(0,0,0,.5)}',
      '.ac-btn:hover{filter:brightness(1.25);border-color:#e6c574}',
      '.ac-btn:active{transform:translateY(1px)}',
      '.ac-icobtn{pointer-events:auto;cursor:pointer;width:2.5em;height:2.5em;padding:.45em;border:1px solid rgba(201,162,74,.55);background:linear-gradient(180deg,#34303a,#1a181f);color:#e6c574;border-radius:.2em;transition:filter .15s,border-color .15s}',
      '.ac-icobtn:hover{filter:brightness(1.3);border-color:#e6c574}',
      '.ac-icobtn.ac-muted{color:#8b8577}',

      /* ---------- MENU: nav bar + pages ---------- */
      '.ac-menu{pointer-events:auto;display:flex;flex-direction:column;background:radial-gradient(ellipse 75% 70% at 50% 55%,rgba(9,8,13,.6) 0%,rgba(9,8,13,.8) 60%,rgba(5,4,8,.95) 100%);animation:ac-fade .45s ease-out}',
      '.ac-menu button:focus-visible,.ac-menu input:focus-visible{outline:2px solid #fff3c4;outline-offset:2px}',
      '.ac-nav{flex:none;position:relative;z-index:2;display:flex;align-items:stretch;gap:1.6em;height:4.8em;padding:0 1.8em;background:linear-gradient(180deg,rgba(18,16,23,.97),rgba(12,11,16,.9));border-bottom:1px solid rgba(201,162,74,.5);box-shadow:0 .4em 1.4em rgba(0,0,0,.55)}',
      '.ac-logo{flex:none;display:flex;flex-direction:column;justify-content:center;white-space:nowrap}',
      '.ac-title{font-family:' + FONT_D + ';font-size:1.75em;line-height:1.1;letter-spacing:.2em;font-weight:400;background:linear-gradient(180deg,#fff6d2 8%,#e6c574 45%,#9a6f26 92%);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 .05em .02em rgba(0,0,0,.9)) drop-shadow(0 0 .35em rgba(201,162,74,.3))}',
      '.ac-tag{font-family:' + FONT_D + ';font-style:italic;font-size:max(9.5px,.78em);color:#a79f8d;letter-spacing:.14em;margin-top:.1em}',
      '.ac-tabs{flex:1;min-width:0;display:flex;align-items:stretch;justify-content:center;gap:.3em}',
      '.ac-tab{pointer-events:auto;cursor:pointer;position:relative;display:flex;align-items:center;gap:.5em;background:none;border:none;padding:0 1.25em;white-space:nowrap;font-family:' + FONT_D + '!important;font-size:max(11.5px,1.08em)!important;letter-spacing:.2em;text-transform:uppercase;color:#a79f8d!important;transition:color .18s,background .18s}',
      '.ac-tab::after{content:"";position:absolute;left:.8em;right:.8em;bottom:-1px;height:3px;background:#e6c574;box-shadow:0 0 .8em rgba(230,197,116,.8);transform:scaleX(0);transition:transform .22s ease}',
      '.ac-tab:hover{color:#f3e2ae!important;background:linear-gradient(180deg,rgba(201,162,74,0),rgba(201,162,74,.1))}',
      '.ac-tab.ac-on{color:#fff3cf!important;background:linear-gradient(180deg,rgba(201,162,74,0),rgba(201,162,74,.16))}',
      '.ac-tab.ac-on::after{transform:none}',
      '.ac-badge{position:absolute;top:.4em;right:.1em;display:none;font-family:' + FONT_U + ';font-size:max(8px,.5em);font-weight:800;letter-spacing:.08em;line-height:1;color:#0d1a0f;background:#7fd98a;border-radius:1em;padding:.25em .55em;box-shadow:0 0 .7em rgba(127,217,138,.6);pointer-events:none}',
      '.ac-badge.ac-on{display:block}',
      '.ac-nav-r{flex:none;display:flex;align-items:center;gap:.5em}',
      '.ac-pages{flex:1;min-height:0;position:relative}',
      '.ac-page{position:absolute;inset:0;overflow:auto;padding:1.3em 1.8em 1.4em;opacity:0;visibility:hidden;transform:translateY(.9em);transition:opacity .26s ease,transform .26s ease,visibility 0s linear .26s;scrollbar-width:thin;scrollbar-color:rgba(201,162,74,.5) transparent}',
      '.ac-page.ac-on{opacity:1;visibility:visible;transform:none;transition:opacity .26s ease .05s,transform .26s ease .05s,visibility 0s}',
      '.ac-pg{width:100%;max-width:128em;margin:0 auto;height:100%}',
      '.ac-pg-play{display:grid;grid-template-columns:minmax(0,1fr) 40em;gap:1.3em;min-height:47em}',
      '.ac-pg-cls{display:grid;grid-template-columns:minmax(0,1fr) 52em;grid-template-rows:auto minmax(0,1fr);gap:1em 1.3em;min-height:50em}',
      '.ac-pg-narrow{max-width:82em;height:auto;min-height:100%;display:flex;flex-direction:column;justify-content:center}',
      '.ac-pg-how{max-width:118em;height:auto;min-height:100%;display:grid;grid-template-columns:40em minmax(0,1fr);gap:1.3em;align-content:center}',
      '.ac-col{min-height:0;min-width:0;display:flex;flex-direction:column;gap:.85em}',
      '.ac-scroll{overflow:auto;scrollbar-width:thin;scrollbar-color:rgba(201,162,74,.5) transparent}',
      '.ac-sec{padding:.85em 1em .95em;display:flex;flex-direction:column;gap:.6em;flex:none}',
      '.ac-spacer{flex:1;min-height:0}',
      '.ac-pg-play .ac-sec{padding:1em 1.1em 1.1em;gap:.7em}',
      '.ac-pg-play .ac-br{padding:.8em .8em}',
      '.ac-pg-play .ac-col{gap:1em}',
      '.ac-sum{flex:none;text-align:center;font-family:' + FONT_D + ';font-size:max(11.5px,1.05em);letter-spacing:.12em;color:#d9cfb6}',
      '.ac-sum b{font-weight:400;color:#fff3cf}',
      '.ac-sum small{display:block;margin-top:.35em;font-family:' + FONT_U + ';font-size:max(10px,.76em);letter-spacing:.04em;color:#9d9685}',
      '.ac-maps{display:flex;align-items:center;gap:.8em;padding:.7em 1em;font-size:max(10.5px,.88em);color:#cfc6b0;line-height:1.4}',
      '.ac-maps b{color:#f3e2ae;font-weight:600}',
      '.ac-maps i{flex:none;width:2.2em;height:2.2em;border:1px solid rgba(201,162,74,.6);border-radius:50%;display:flex;align-items:center;justify-content:center;font-style:normal;font-family:' + FONT_D + ';color:#e6c574;font-size:1.1em}',
      '.ac-prev-act{position:absolute;right:1.1em;top:1em;z-index:3}',
      '.ac-root .ac-btn.ac-big{font-family:' + FONT_D + ';font-size:max(12px,1.15em);letter-spacing:.2em;text-transform:uppercase;padding:.85em 1.6em;flex:none}',

      /* settings + how to play */
      '.ac-set-row{display:grid;grid-template-columns:13em minmax(0,1fr);gap:1em;align-items:center;min-height:2.8em}',
      '.ac-set-row>label,.ac-set-row>span.ac-set-l{font-size:max(10.5px,.9em);letter-spacing:.12em;text-transform:uppercase;color:#cfc6b0}',
      '.ac-set-c{display:flex;align-items:center;gap:.9em;flex-wrap:wrap;min-width:0}',
      '.ac-set-seg{display:flex;gap:.4em;flex-wrap:wrap}',
      '.ac-set-seg .ac-opt{font-family:' + FONT_D + ';letter-spacing:.1em;text-transform:uppercase;padding:0 1.2em;height:2.6em;font-size:max(10.5px,.92em)}',
      '.ac-set-seg .ac-opt.ac-on{background:linear-gradient(180deg,rgba(201,162,74,.38),rgba(201,162,74,.1));color:#fff3cf}',
      '.ac-val{min-width:3.2em;font-variant-numeric:tabular-nums;color:#fff3cf;font-weight:600}',
      '.ac-fps{font-family:' + FONT_D + ';font-size:1.7em;color:#fff3cf;font-variant-numeric:tabular-nums;min-width:2.2em}',
      '.ac-fps.ac-lowfps{color:#ff9488}',
      '.ac-gpu{font-size:max(10px,.84em);color:#b9b2a2;word-break:break-word;-webkit-user-select:text;user-select:text}',
      '.ac-warn{padding:.7em 1em;border:1px solid rgba(255,110,95,.55);background:rgba(190,50,40,.18);color:#ffb3a8;border-radius:.2em;font-size:max(10.5px,.9em);line-height:1.4}',
      '.ac-range{pointer-events:auto;cursor:pointer;-webkit-appearance:none;appearance:none;flex:1;min-width:8em;max-width:26em;height:.5em;border-radius:1em;background:linear-gradient(90deg,#e6c574 var(--f,50%),#2a2631 var(--f,50%));border:1px solid rgba(0,0,0,.8);box-shadow:0 0 0 1px rgba(201,162,74,.35);outline:none;margin:0}',
      '.ac-range::-webkit-slider-thumb{-webkit-appearance:none;width:1.4em;height:1.4em;border-radius:50%;background:radial-gradient(circle at 35% 30%,#fff6d2,#c9a24a 60%,#7a5a1c);border:1px solid #3d2a08;box-shadow:0 .1em .4em rgba(0,0,0,.7);cursor:pointer}',
      '.ac-range::-moz-range-thumb{width:1.4em;height:1.4em;border-radius:50%;background:#e6c574;border:1px solid #3d2a08;cursor:pointer}',
      '.ac-rules{display:grid;grid-template-columns:1fr 1fr;gap:.85em;align-content:start}',
      '.ac-rule{padding:.9em 1.1em 1em}',
      '.ac-rule h4{margin:0 0 .4em;font:400 max(12px,1.1em) ' + FONT_D + ';letter-spacing:.14em;text-transform:uppercase;color:#e6c574}',
      '.ac-rule p{margin:0;font-size:max(10.5px,.9em);line-height:1.45;color:#cfc6b0}',
      '.ac-rule p b{color:#fff3cf;font-weight:600}',
      '.ac-online{width:100%}',

      '.ac-br{pointer-events:auto;cursor:pointer;display:grid;grid-template-columns:4.3em 1fr auto;align-items:center;gap:.7em;padding:.5em .7em;text-align:left;border:1px solid rgba(255,255,255,.08);background:linear-gradient(90deg,rgba(255,255,255,.035),rgba(255,255,255,.01));border-radius:.2em;transition:background .18s,border-color .18s,box-shadow .18s,transform .12s;position:relative}',
      '.ac-br:hover{border-color:rgba(201,162,74,.6);transform:translateX(.15em)}',
      '.ac-br.ac-on{border-color:#e6c574;background:linear-gradient(90deg,rgba(201,162,74,.26),rgba(201,162,74,.05));box-shadow:inset .22em 0 0 #e6c574,0 0 1em rgba(201,162,74,.18)}',
      '.ac-br-tag{font-family:' + FONT_D + ';font-size:1.9em;color:#f3e2ae;letter-spacing:.02em;text-align:center}',
      '.ac-br-name{font-family:' + FONT_D + ';font-size:1.12em;letter-spacing:.12em;text-transform:uppercase;color:#efe6cf}',
      '.ac-br-sub{font-size:max(10px,.76em);color:#a39b89;margin-top:.1em}',
      '.ac-br-rate{text-align:right;line-height:1.1}',
      '.ac-br-rate b{display:flex;align-items:center;justify-content:flex-end;gap:.3em;font-size:1.35em;color:#f3e2ae;font-variant-numeric:tabular-nums}',
      '.ac-br-rate b i{width:.85em;height:.85em;background-size:cover;display:inline-block;border-radius:.1em}',
      '.ac-br-rate>span{font-size:max(9.5px,.7em);color:#9d9685;letter-spacing:.06em;font-variant-numeric:tabular-nums}',
      '.ac-br-rate>span em{font-style:normal;color:#7fd98a}.ac-br-rate>span u{text-decoration:none;color:#ef8a7f}',

      '.ac-ally{display:grid;grid-template-columns:auto 1fr;align-items:center;gap:.5em}',
      '.ac-ally label{white-space:nowrap;font-size:max(10px,.8em);color:#b9b09b;letter-spacing:.08em;text-transform:uppercase}',
      '.ac-ally-opts{display:flex;gap:.35em;align-items:center}',
      '.ac-opt{pointer-events:auto;cursor:pointer;height:2.5em;min-width:2.5em;border:1px solid rgba(255,255,255,.12);background:#17151b center/cover no-repeat;border-radius:.2em;padding:0 .7em;font-size:max(10px,.86em);letter-spacing:.06em;opacity:.62;transition:opacity .15s,border-color .15s,box-shadow .15s,transform .1s}',
      '.ac-opt.ac-crest{padding:0;width:2.9em;height:2.9em;font-size:1em}',
      '.ac-opt:hover{opacity:1;border-color:rgba(201,162,74,.7)}',
      '.ac-opt.ac-on{opacity:1;border-color:#e6c574;box-shadow:0 0 0 1px #e6c574,0 0 .8em rgba(230,197,116,.45)}',
      '.ac-note{font-size:max(10px,.76em);color:#9d9685;font-style:italic}',
      '.ac-seg{display:grid;grid-template-columns:repeat(3,1fr);gap:.4em}',
      '.ac-seg .ac-opt{font-size:max(10.5px,.92em);height:2.6em;font-family:' + FONT_D + ';letter-spacing:.1em;text-transform:uppercase;padding:0}',
      '.ac-seg .ac-opt.ac-on{background:linear-gradient(180deg,rgba(201,162,74,.38),rgba(201,162,74,.1));color:#fff3cf}',

      '.ac-keys{display:grid;grid-template-columns:auto 1fr;gap:.7em 1.1em;align-items:center;font-size:max(10.5px,.95em);color:#cfc6b0}',
      '.ac-keys div:nth-child(odd){display:flex;gap:.22em;white-space:nowrap}',
      '.ac-kbd{display:inline-block;min-width:1.7em;text-align:center;padding:.08em .38em;border:1px solid rgba(201,162,74,.5);border-bottom-width:2px;border-radius:.25em;background:#1b1920;color:#f0dfae;font-weight:600;font-size:.92em}',
      '.ac-grow{flex:1;min-height:0;overflow:hidden}',

      '.ac-cards{grid-column:1/-1;padding-top:.3em;display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:.45em}',
      '.ac-card{pointer-events:auto;cursor:pointer;position:relative;display:flex;flex-direction:column;align-items:center;gap:.22em;padding:.65em .3em .6em;text-align:center;border:1px solid rgba(201,162,74,.3);border-radius:.2em;background:linear-gradient(180deg,rgba(38,35,43,.93),rgba(15,14,19,.95));transition:transform .18s,border-color .18s,box-shadow .18s,filter .18s;filter:saturate(.75) brightness(.86);animation:ac-rise .5s ease-out both;overflow:hidden}',
      '.ac-card::before{content:"";position:absolute;left:0;right:0;top:0;height:.22em;background:var(--cc);opacity:.55;transition:opacity .18s}',
      '.ac-card:hover{transform:translateY(-.2em);filter:none;border-color:rgba(230,197,116,.75)}',
      '.ac-card.ac-on{filter:none;border-color:#e6c574;transform:translateY(-.3em);box-shadow:0 0 0 1px #e6c574,0 .5em 1.6em rgba(0,0,0,.6),0 0 1.5em color-mix(in srgb,var(--cc) 45%,transparent)}',
      '.ac-card.ac-on::before{opacity:1;height:.3em}',
      '.ac-card-ico{width:3.7em;height:3.7em;background:center/cover no-repeat;border-radius:.25em;border:1px solid rgba(0,0,0,.8);box-shadow:0 0 0 1px rgba(201,162,74,.45)}',
      '.ac-card-name{font-family:' + FONT_D + ';font-size:max(11.5px,1.08em);letter-spacing:.06em;color:var(--cc);margin-top:.15em;text-shadow:0 1px 2px #000}',
      '.ac-card-role{font-size:max(9.5px,.74em);color:#cbc2ad;line-height:1.15}',
      '.ac-card-arm{font-size:max(9.5px,.7em);color:#8e8778;letter-spacing:.1em;text-transform:uppercase}',
      '.ac-pips{display:flex;gap:.32em;align-items:center;justify-content:center;margin-top:.1em}',
      '.ac-pips i{width:.55em;height:.55em;transform:rotate(45deg);border:1px solid #8a7440;background:transparent}',
      '.ac-pips i.ac-on{background:#e6c574;border-color:#fff1c2;box-shadow:0 0 .3em rgba(230,197,116,.8)}',

      '.ac-prev{flex:1;min-height:0;position:relative;border-radius:.2em;border:1px solid rgba(201,162,74,.28);background:radial-gradient(ellipse 60% 55% at 50% 62%,color-mix(in srgb,var(--cc) 16%,transparent),rgba(10,9,14,.5) 70%),linear-gradient(180deg,rgba(14,13,18,.5),rgba(10,9,14,.72));overflow:hidden;animation:ac-rise .5s ease-out both}',
      '.ac-prev::before{content:"";position:absolute;inset:-1px;pointer-events:none;background:' + corners + ';z-index:2}',
      '.ac-prev canvas{position:absolute;inset:0;width:100%;height:100%;display:block}',
      '.ac-prev-head{position:absolute;left:1.2em;top:.9em;z-index:1;text-align:left}',
      '.ac-prev-name{font-family:' + FONT_D + ';font-size:2.5em;line-height:1;letter-spacing:.08em;color:var(--cc);text-shadow:0 .06em .1em #000,0 0 .6em rgba(0,0,0,.8)}',
      '.ac-prev-role{font-size:max(10.5px,.9em);letter-spacing:.2em;text-transform:uppercase;color:#d9cfb6;margin-top:.4em;text-shadow:0 1px 2px #000}',
      '.ac-prev-stats{position:absolute;right:1.1em;top:1em;z-index:1;display:flex;flex-direction:column;gap:.35em;align-items:flex-end}',
      '.ac-chip{display:flex;align-items:center;gap:.45em;padding:.22em .65em;border:1px solid rgba(201,162,74,.35);background:rgba(12,11,16,.78);border-radius:1em;font-size:max(10px,.8em);color:#d9cfb6;white-space:nowrap}',
      '.ac-chip b{color:#fff3cf;font-weight:600}',
      '.ac-chip i{width:.7em;height:.7em;border-radius:50%;display:inline-block;box-shadow:0 0 .4em currentColor}',
      '.ac-prev-blurb{position:absolute;left:0;right:0;bottom:0;z-index:1;padding:1.6em 1.3em .8em;background:linear-gradient(180deg,rgba(8,7,11,0),rgba(8,7,11,.9) 55%);font-family:' + FONT_D + ';font-style:italic;font-size:max(11px,1.02em);color:#e2d9c3;text-align:center;line-height:1.35}',

      '.ac-go{flex:none;pointer-events:auto;cursor:pointer;position:relative;border:1px solid #f1d58a;border-radius:.2em;font-family:' + FONT_D + ';font-size:1.45em;height:2.8em;letter-spacing:.3em;text-indent:.3em;color:#1b1206;font-weight:700;background:linear-gradient(180deg,#ffe9a6 0%,#e6c574 38%,#b0842f 100%);box-shadow:0 0 0 1px #3d2a08,0 .3em 1.2em rgba(0,0,0,.6),0 0 1.6em rgba(230,197,116,.35),inset 0 1px 0 rgba(255,255,255,.7);text-shadow:0 1px 0 rgba(255,240,190,.7);transition:filter .15s,transform .12s,box-shadow .2s;overflow:hidden}',
      '.ac-root button.ac-go{color:#1b1206;font-family:' + FONT_D + ';font-size:1.45em;font-weight:700}',
      '.ac-go::after{content:"";position:absolute;top:0;bottom:0;width:30%;left:-40%;background:linear-gradient(100deg,rgba(255,255,255,0),rgba(255,255,255,.55),rgba(255,255,255,0));animation:ac-sheen 3.4s ease-in-out infinite}',
      '@keyframes ac-sheen{0%,55%{left:-40%}100%{left:120%}}',
      '.ac-go:hover{filter:brightness(1.1);transform:translateY(-1px);box-shadow:0 0 0 1px #3d2a08,0 .4em 1.4em rgba(0,0,0,.6),0 0 2.4em rgba(255,214,120,.6),inset 0 1px 0 rgba(255,255,255,.7)}',
      '.ac-go:active{transform:translateY(1px);filter:brightness(.95)}',

      '.ac-abl{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:space-between;gap:.3em;overflow:auto;scrollbar-width:thin;scrollbar-color:rgba(201,162,74,.5) transparent;padding-right:.2em}',
      '.ac-abr{display:grid;grid-template-columns:3.5em minmax(0,1fr);gap:.75em;align-items:center;padding:.35em .6em;border-radius:.2em;border:1px solid transparent;background:linear-gradient(90deg,rgba(255,255,255,.035),rgba(255,255,255,0));transition:background .15s,border-color .15s;flex:none}',
      '.ac-abr:hover{border-color:rgba(201,162,74,.4);background:linear-gradient(90deg,rgba(201,162,74,.13),rgba(255,255,255,0))}',
      '.ac-abr.ac-ub{background:linear-gradient(90deg,rgba(201,162,74,.12),rgba(255,255,255,0))}',
      '.ac-abr-ico{position:relative;width:3.5em;height:3.5em;background:center/cover no-repeat;border-radius:.25em;border:1px solid #000;box-shadow:0 0 0 1px rgba(201,162,74,.55)}',
      '.ac-abr-ico span{position:absolute;right:-.35em;bottom:-.35em;min-width:1.5em;text-align:center;padding:0 .28em;font-size:max(10px,.82em);font-weight:700;background:#131116;border:1px solid #e6c574;border-radius:.25em;color:#f6e6b4}',
      '.ac-abr-top{display:flex;align-items:baseline;gap:.6em;flex-wrap:wrap}',
      '.ac-abr-name{font-family:' + FONT_D + ';font-size:max(12px,1.1em);color:#f3ead4;letter-spacing:.03em}',
      '.ac-abr-meta{font-size:max(9.5px,.74em);color:#b8a676;letter-spacing:.03em;overflow:hidden;text-overflow:ellipsis}',
      '.ac-abr-desc{font-size:max(10px,.8em);color:#b9b2a2;line-height:1.3;margin-top:.12em}',
      '.ac-abr-num{font-size:max(10px,.8em);color:#f0d68a;line-height:1.3;margin-top:.15em;font-variant-numeric:tabular-nums;letter-spacing:.02em}',
      '.ac-abr-num::before{content:"";display:inline-block;width:.45em;height:.45em;margin-right:.5em;transform:rotate(45deg) translateY(-.1em);background:#e6c574}',

      /* ---------- HUD ---------- */
      '.ac-hud{animation:ac-fade .4s ease-out}',
      '.ac-bar{position:relative;height:1.5em;background:#09080b;border:1px solid #000;border-radius:.12em;overflow:hidden;box-shadow:0 0 0 1px rgba(255,255,255,.06)}',
      '.ac-fill{position:absolute;inset:0;transform-origin:0 50%;will-change:transform;background:linear-gradient(180deg,#8ee59a 0%,#3aa954 45%,#1f7436 100%)}',
      '.ac-fill.ac-foe{background:linear-gradient(180deg,#ff9a86 0%,#d9412f 45%,#8f2015 100%)}',
      '.ac-abs{position:absolute;inset:0;transform-origin:0 50%;will-change:transform;transform:scaleX(0);background:repeating-linear-gradient(120deg,rgba(235,246,255,.7) 0 .22em,rgba(150,200,255,.42) .22em .44em);box-shadow:inset 0 0 0 1px rgba(255,255,255,.55)}',
      '.ac-gloss{position:absolute;left:0;right:0;top:0;height:45%;background:linear-gradient(180deg,rgba(255,255,255,.22),rgba(255,255,255,0));pointer-events:none}',
      '.ac-bartxt{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:max(9.5px,.82em);font-weight:700;color:#fff;text-shadow:0 1px 1px #000,0 0 3px #000,0 0 3px #000;font-variant-numeric:tabular-nums;white-space:nowrap}',
      '.ac-bar.ac-res{height:.9em}.ac-bar.ac-res .ac-bartxt{font-size:max(8.5px,.66em)}',
      '.ac-bar.ac-low .ac-fill{animation:ac-low .7s ease-in-out infinite alternate}',
      '@keyframes ac-low{from{filter:brightness(1)}to{filter:brightness(1.7) saturate(1.3)}}',
      '.ac-castbar{position:relative;height:1.45em;background:rgba(8,7,10,.9);border:1px solid rgba(201,162,74,.75);border-radius:.12em;overflow:hidden;opacity:0;transition:opacity .12s}',
      '.ac-castbar.ac-on{opacity:1}',
      '.ac-castfill{position:absolute;inset:0;transform-origin:0 50%;will-change:transform;transform:scaleX(0);background:linear-gradient(180deg,#ffe9a6,#d9a93c 55%,#9a6f1e)}',
      '.ac-casttxt{position:absolute;inset:0;display:flex;align-items:center;justify-content:space-between;padding:0 .55em;font-size:max(9.5px,.8em);font-weight:700;color:#fff;text-shadow:0 1px 1px #000,0 0 3px #000;white-space:nowrap;font-variant-numeric:tabular-nums}',

      '.ac-au{position:relative;width:2.15em;height:2.15em;flex:none;background:#111 center/cover no-repeat;border:1px solid #58c36a;border-radius:.15em;box-shadow:0 0 0 1px #000}',
      '.ac-au.ac-deb{border-color:#ef5b4c}',
      '.ac-au b{position:absolute;left:-.2em;right:-.2em;bottom:-.5em;text-align:center;font-size:max(9px,.72em);font-weight:700;color:#fff3cf;text-shadow:0 1px 1px #000,0 0 3px #000,0 0 3px #000;font-variant-numeric:tabular-nums}',

      /* unit frames */
      '.ac-uf{position:absolute;bottom:1.1em;width:25em;display:flex;flex-direction:column;gap:.35em;transition:opacity .15s}',
      '.ac-uf-p{right:calc(50% + 20.7em)}.ac-uf-t{left:calc(50% + 20.7em)}',
      '.ac-hud.ac-sp .ac-prep-n{font-size:5.5em;line-height:1.5}.ac-hud.ac-sp .ac-prep-h{margin-top:.6em}',
      '.ac-uf.ac-off{opacity:0}',
      '.ac-uf-auras{height:2.7em;display:flex;gap:.3em;align-items:flex-start}',
      '.ac-uf-t .ac-uf-auras{flex-direction:row-reverse}',
      '.ac-uf-main{height:6.3em;display:flex;gap:.65em;padding:.5em .6em;align-items:stretch}',
      '.ac-uf-t .ac-uf-main{flex-direction:row-reverse}',
      '.ac-uf-port{position:relative;width:5.2em;flex:none;border-radius:.2em;background:#111 center/cover no-repeat;border:1px solid #000;box-shadow:0 0 0 1px var(--tc,#c9a24a),0 0 .7em rgba(0,0,0,.7);overflow:hidden}',
      '.ac-uf-port canvas{position:absolute;inset:0;width:100%;height:100%}',
      '.ac-uf-body{flex:1;min-width:0;display:flex;flex-direction:column;justify-content:space-between}',
      '.ac-uf-top{display:flex;justify-content:space-between;align-items:baseline;gap:.6em;white-space:nowrap}',
      '.ac-uf-t .ac-uf-top{flex-direction:row-reverse}',
      '.ac-uf-name{font-family:' + FONT_D + ';font-size:max(12px,1.16em);color:#f6eeda;overflow:hidden;text-overflow:ellipsis;text-shadow:0 1px 2px #000}',
      '.ac-uf-cls{font-size:max(9.5px,.74em);letter-spacing:.14em;text-transform:uppercase}',

      /* party / arena frames */
      '.ac-party,.ac-arena{position:absolute;top:23vh;display:flex;flex-direction:column;gap:.7em}',
      '.ac-party{left:1.1em}.ac-arena{right:1.1em}',
      '.ac-pf{pointer-events:auto;cursor:pointer;position:relative;width:15.5em;display:flex;align-items:center;gap:.5em;padding:.42em .5em;transition:box-shadow .15s,border-color .15s,filter .2s,opacity .2s}',
      '.ac-pf::after{content:"";position:absolute;top:-1px;bottom:-1px;width:.22em;left:-1px;background:var(--t0);border-radius:.2em 0 0 .2em}',
      '.ac-ef{width:17.5em;flex-direction:row-reverse}.ac-ef::after{left:auto;right:-1px;background:var(--t1);border-radius:0 .2em .2em 0}',
      '.ac-pf:hover{border-color:#e6c574}',
      '.ac-pf.ac-sel{border-color:#fff1c2;box-shadow:0 0 0 1px #ffe9a8,0 0 1.1em rgba(255,222,140,.55),0 .5em 1.6em rgba(0,0,0,.55)}',
      '.ac-pf.ac-dead{filter:grayscale(1) brightness(.7);opacity:.75}',
      '.ac-pf-key{position:absolute;top:-.6em;left:.5em;z-index:1;font-size:max(9px,.68em);font-weight:700;padding:0 .4em;background:#17151b;border:1px solid rgba(201,162,74,.7);border-radius:.25em;color:#f0dfae;letter-spacing:.04em}',
      '.ac-pf-crest{position:relative;width:3em;height:3em;flex:none;background:#111 center/cover no-repeat;border-radius:.2em;border:1px solid #000;box-shadow:0 0 0 1px rgba(201,162,74,.5)}',
      '.ac-ef .ac-pf-crest{width:3.5em;height:3.5em}',
      '.ac-pf-q{position:absolute;inset:0;display:none;align-items:center;justify-content:center;font-family:' + FONT_D + ';font-size:2.2em;color:#d9cfe8;background:rgba(14,10,22,.82);border-radius:inherit}',
      '.ac-pf.ac-unseen .ac-pf-q{display:flex}',
      '.ac-pf.ac-unseen .ac-bar{opacity:.4}',
      '.ac-pf.ac-unseen .ac-pf-name{font-style:italic;opacity:.8}',
      '.ac-pf-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:.2em}',
      '.ac-pf-name{font-size:max(10.5px,.9em);font-weight:600;color:#f1e9d6;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:flex;justify-content:space-between;gap:.5em;text-shadow:0 1px 2px #000}',
      '.ac-pf-name span:last-child{font-weight:400;color:#bdb4a0;font-variant-numeric:tabular-nums;font-size:.92em}',
      '.ac-pf .ac-bar{height:1.05em}.ac-pf .ac-bar.ac-res{height:.5em}',
      '.ac-ef .ac-bar{height:1.2em}.ac-ef .ac-bar.ac-res{height:.5em}',
      '.ac-pf .ac-castbar{height:1.1em;border-color:rgba(201,162,74,.5)}',
      '.ac-pf .ac-casttxt{font-size:max(9px,.7em);padding:0 .4em}',
      '.ac-cc{position:absolute;top:50%;width:3.3em;height:3.3em;margin-top:-1.65em;background:#111 center/cover no-repeat;border-radius:.2em;border:2px solid #ffd76a;box-shadow:0 0 0 1px #000,0 0 1em rgba(255,200,80,.6);display:none;align-items:flex-end;justify-content:center}',
      '.ac-cc.ac-on{display:flex}',
      '.ac-cc b{font-size:max(10px,.95em);font-weight:800;color:#fff;text-shadow:0 1px 1px #000,0 0 4px #000,0 0 4px #000;font-variant-numeric:tabular-nums;margin-bottom:-.1em}',
      '.ac-party .ac-cc{left:100%;margin-left:.6em}',
      '.ac-arena .ac-cc{right:100%;margin-right:3.5em}',
      '.ac-trk{position:absolute;right:100%;margin-right:.55em;top:50%;width:2.4em;height:2.4em;margin-top:-1.2em;background:#111 center/cover no-repeat;border-radius:50%;border:1px solid #e6c574;box-shadow:0 0 0 1px #000,0 0 .6em rgba(230,197,116,.5);display:flex;align-items:center;justify-content:center;overflow:hidden}',
      '.ac-trk.ac-cd{border-color:#5b5546;box-shadow:0 0 0 1px #000}',
      '.ac-trk.ac-cd::before{content:"";position:absolute;inset:0;background:rgba(6,6,10,.72)}',
      '.ac-trk b{position:relative;font-size:max(9.5px,.86em);font-weight:700;color:#ffe9a8;text-shadow:0 1px 1px #000,0 0 3px #000;font-variant-numeric:tabular-nums}',
      '.ac-deadtxt{display:none;position:absolute;inset:0;align-items:center;justify-content:center;font-family:' + FONT_D + ';letter-spacing:.3em;font-size:.9em;color:#e8e0d0;text-shadow:0 1px 2px #000}',
      '.ac-pf.ac-dead .ac-deadtxt{display:flex}',

      /* top centre */
      '.ac-top{position:absolute;top:.8em;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:.3em}',
      '.ac-top-main{display:flex;align-items:center;gap:1.3em;padding:.35em 1.5em .4em}',
      '.ac-pipset{display:flex;gap:.55em;min-width:4.2em}',
      '.ac-pipset:first-child{justify-content:flex-end}',
      '.ac-pip{width:.95em;height:.95em;transform:rotate(45deg);border:1px solid rgba(255,255,255,.75);background:var(--pc);box-shadow:0 0 .55em var(--pc);transition:background .3s,box-shadow .3s,opacity .3s}',
      '.ac-pip.ac-out{background:#141217;box-shadow:none;border-color:rgba(255,255,255,.22)}',
      '.ac-timer{font-size:1.9em;font-weight:300;letter-spacing:.06em;color:#fff6dc;font-variant-numeric:tabular-nums;min-width:3.4em;text-align:center;text-shadow:0 1px 2px #000}',
      '.ac-top-sub{display:flex;align-items:center;gap:.9em;font-size:max(9.5px,.76em);letter-spacing:.26em;text-transform:uppercase;color:#e6c574;text-shadow:0 1px 2px #000,0 0 4px #000}',
      '.ac-damp{display:none;align-items:center;gap:.35em;letter-spacing:.04em;color:#d6b3ff;font-weight:700;padding:.1em .55em .1em .2em;background:rgba(14,10,22,.8);border:1px solid rgba(180,107,255,.6);border-radius:1em;text-transform:none}',
      '.ac-damp.ac-on{display:flex}',
      '.ac-damp i{width:1.35em;height:1.35em;background:center/cover no-repeat;border-radius:50%;display:inline-block}',
      '.ac-corner{position:absolute;top:.8em;right:1.1em;display:flex;gap:.5em;align-items:stretch}',
      '.ac-corner .ac-btn{font-size:max(10px,.82em);padding:0 1em;text-transform:uppercase}',

      /* centre messages */
      '.ac-ann{position:absolute;top:14.5vh;left:0;right:0;text-align:center;font-family:' + FONT_D + ';font-size:2.5em;letter-spacing:.16em;text-transform:uppercase;color:#f3e2ae;text-shadow:0 .05em .08em #000,0 0 .5em rgba(0,0,0,.9),0 0 1em rgba(0,0,0,.7);opacity:0;white-space:nowrap}',
      '.ac-ann.ac-a,.ac-ann.ac-b{animation:ac-ann-a 2s ease-out both}.ac-ann.ac-b{animation-name:ac-ann-b}',
      '@keyframes ac-ann-a{0%{opacity:0;transform:scale(1.35)}12%{opacity:1;transform:scale(1)}78%{opacity:1}100%{opacity:0;transform:translateY(-.3em)}}',
      '@keyframes ac-ann-b{0%{opacity:0;transform:scale(1.35)}12%{opacity:1;transform:scale(1)}78%{opacity:1}100%{opacity:0;transform:translateY(-.3em)}}',
      '.ac-ann.ac-k-good{color:#9df0a6}.ac-ann.ac-k-bad{color:#ff8a7c}.ac-ann.ac-k-cc{color:#ffd76a}',
      '.ac-prep{position:absolute;top:19vh;left:0;right:0;text-align:center;display:none}',
      '.ac-prep.ac-on{display:block}',
      '.ac-prep-l{font-family:' + FONT_D + ';font-style:italic;font-size:1.6em;letter-spacing:.14em;color:#e9dcb8;text-shadow:0 1px 3px #000,0 0 .6em #000}',
      '.ac-prep-n{font-family:' + FONT_D + ';font-size:10em;line-height:1.05;color:#ffe9a6;text-shadow:0 .04em .06em #000,0 0 .3em rgba(230,160,60,.65),0 0 .12em #000}',
      '.ac-prep-n.ac-a,.ac-prep-n.ac-b{animation:ac-num-a .9s ease-out both}.ac-prep-n.ac-b{animation-name:ac-num-b}',
      '@keyframes ac-num-a{0%{transform:scale(1.9);opacity:0}22%{transform:scale(1);opacity:1}100%{transform:scale(.92);opacity:.85}}',
      '@keyframes ac-num-b{0%{transform:scale(1.9);opacity:0}22%{transform:scale(1);opacity:1}100%{transform:scale(.92);opacity:.85}}',
      '.ac-fight{position:absolute;top:22vh;left:0;right:0;text-align:center;font-family:' + FONT_D + ';font-size:9em;letter-spacing:.14em;text-indent:.14em;color:#fff0c0;text-shadow:0 .04em .06em #000,0 0 .35em rgba(255,110,50,.85),0 0 .1em #000;display:none}',
      '.ac-fight.ac-on{display:block;animation:ac-fight 1.4s ease-out both}',
      '@keyframes ac-fight{0%{transform:scale(2.4);opacity:0}16%{transform:scale(1);opacity:1}70%{opacity:1}100%{transform:scale(1.08);opacity:0}}',
      '.ac-ccw{position:absolute;top:29vh;left:50%;transform:translateX(-50%);display:none;align-items:center;gap:.9em;padding:.55em 1.5em .55em .6em;background:linear-gradient(180deg,rgba(40,14,12,.9),rgba(16,8,10,.92));border:1px solid #ff8a5c;border-radius:.25em;box-shadow:0 0 1.6em rgba(255,90,60,.4),inset 0 0 0 1px #000}',
      '.ac-ccw.ac-on{display:flex;animation:ac-ccw .35s ease-out}',
      '@keyframes ac-ccw{from{transform:translateX(-50%) scale(1.25);opacity:0}to{transform:translateX(-50%) scale(1);opacity:1}}',
      '.ac-ccw-ico{width:3.6em;height:3.6em;background:#111 center/cover no-repeat;border-radius:.2em;border:1px solid #ffd76a;box-shadow:0 0 0 1px #000}',
      '.ac-ccw-t{font-family:' + FONT_D + ';font-size:1.9em;letter-spacing:.12em;color:#ffd9a0;text-shadow:0 1px 2px #000;white-space:nowrap}',
      '.ac-ccw-t b{font-family:' + FONT_U + ';font-weight:700;color:#fff;letter-spacing:0;font-variant-numeric:tabular-nums;margin-left:.3em}',
      '.ac-ccw-s{font-size:max(10.5px,.92em);color:#e9dcb8;letter-spacing:.06em;margin-top:.15em;white-space:nowrap}',
      '.ac-ccw-s.ac-ready{color:#9df0a6}',
      '.ac-err{position:absolute;bottom:15.2em;left:0;right:0;text-align:center;font-size:max(12px,1.2em);font-weight:700;color:#ff6a5a;letter-spacing:.05em;text-shadow:0 1px 1px #000,0 0 4px #000,0 0 6px #000;opacity:0}',
      '.ac-err.ac-a,.ac-err.ac-b{animation:ac-err-a 1.5s ease-out both}.ac-err.ac-b{animation-name:ac-err-b}',
      '@keyframes ac-err-a{0%{opacity:0;transform:translateY(.3em)}10%{opacity:1;transform:none}70%{opacity:1}100%{opacity:0}}',
      '@keyframes ac-err-b{0%{opacity:0;transform:translateY(.3em)}10%{opacity:1;transform:none}70%{opacity:1}100%{opacity:0}}',

      /* action bar */
      '.ac-ab{position:absolute;bottom:1.1em;left:50%;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:.7em}',
      '.ac-ab .ac-castbar{width:25em;height:1.7em}',
      '.ac-ab .ac-casttxt{font-size:max(10px,.88em)}',
      '.ac-ab-bar{display:flex;gap:.42em;padding:.55em .65em;pointer-events:auto}',
      '.ac-slot{pointer-events:auto;cursor:pointer;position:relative;width:4.3em;height:4.3em;background:#111 center/cover no-repeat;border-radius:.2em;border:1px solid #000;box-shadow:0 0 0 1px rgba(201,162,74,.6);overflow:hidden;transition:box-shadow .12s,transform .08s}',
      '.ac-slot:hover{box-shadow:0 0 0 1px #fff1c2,0 0 .8em rgba(255,222,140,.5)}',
      '.ac-slot:active{transform:scale(.94)}',
      '.ac-slot.ac-ubs{margin-left:.55em;box-shadow:0 0 0 1px #e6c574,0 0 .7em rgba(230,197,116,.35)}',
      '.ac-slot-tint{position:absolute;inset:0;opacity:0;transition:opacity .12s,background-color .12s}',
      '.ac-slot.ac-s-res .ac-slot-tint{opacity:1;background:rgba(40,62,110,.66)}',
      '.ac-slot.ac-s-range .ac-slot-tint{opacity:1;background:rgba(170,22,16,.44)}',
      '.ac-slot.ac-s-lock .ac-slot-tint{opacity:1;background:rgba(6,6,9,.82)}',
      '.ac-slot-cd{position:absolute;inset:-25%;display:none;background:conic-gradient(rgba(0,0,0,0) var(--a,0deg),rgba(5,5,9,.8) 0)}',
      '.ac-slot-cd.ac-on{display:block}',
      '.ac-slot-cd.ac-g{background:conic-gradient(rgba(0,0,0,0) var(--a,0deg),rgba(5,5,9,.52) 0)}',
      '.ac-slot-n{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:1.55em;font-weight:800;color:#fff3cf;text-shadow:0 1px 1px #000,0 0 4px #000,0 0 4px #000;font-variant-numeric:tabular-nums}',
      '.ac-slot-k{position:absolute;left:.15em;top:.05em;font-size:max(10px,.86em);font-weight:800;color:#fff;text-shadow:0 1px 1px #000,0 0 3px #000,0 0 3px #000}',
      '.ac-slot-q{position:absolute;inset:0;border:2px solid #fff1c2;box-shadow:inset 0 0 .8em rgba(255,226,140,.85);opacity:0;pointer-events:none;transition:opacity .1s}',
      '.ac-slot-q.ac-on{opacity:1}',
      '.ac-slot-fl{position:absolute;inset:0;background:radial-gradient(circle,rgba(255,255,255,.95),rgba(255,230,150,.5));opacity:0;pointer-events:none}',
      '.ac-slot[data-dnd=src]{opacity:.38}',
      '.ac-slot[data-dnd=over]{box-shadow:0 0 0 2px #fff1c2,0 0 1.1em rgba(255,226,140,.9);transform:scale(1.08);opacity:1}',
      '.ac-slot[data-dnd=pick]{box-shadow:0 0 0 2px #fff,0 0 0 4px #e6c574,0 0 1.2em rgba(255,226,140,.9);animation:ac-pickp 1s ease-in-out infinite}',
      '.ac-ab-bar[data-dnd] .ac-slot{cursor:grabbing}.ac-ab-bar[data-dnd] .ac-slot.ac-ubs{cursor:not-allowed;opacity:.5}',
      '.ac-ab-bar[data-dnd=pick] .ac-slot{cursor:pointer}.ac-ab-bar[data-dnd=pick] .ac-slot.ac-ubs{cursor:not-allowed}',
      '@keyframes ac-pickp{50%{transform:translateY(-.22em)}}',
      '.ac-dragghost{position:fixed;left:0;top:0;z-index:50;width:4.3em;height:4.3em;margin:-2.15em 0 0 -2.15em;border-radius:.2em;background:#111 center/cover no-repeat;border:1px solid #000;box-shadow:0 0 0 2px #e6c574,0 .5em 1.2em rgba(0,0,0,.7);opacity:.92;pointer-events:none;will-change:transform}',
      '.ac-tip-x{margin-top:.5em;font-size:max(10px,.8em);color:#e6c574;font-style:italic}',
      '.ac-keycap{pointer-events:auto;cursor:pointer;min-width:5.2em;height:2.4em;padding:0 .9em;font:inherit;font-weight:700;font-size:max(11px,1em);letter-spacing:.04em;color:#f0dfae;background:linear-gradient(180deg,#24212a,#17151b);border:1px solid rgba(201,162,74,.55);border-bottom-width:3px;border-radius:.3em;transition:border-color .12s,box-shadow .12s,color .12s}',
      '.ac-keycap:hover{border-color:#e6c574;box-shadow:0 0 .7em rgba(230,197,116,.35);color:#fff3cf}',
      '.ac-keycap.ac-cap{color:#fff;border-color:#fff1c2;box-shadow:0 0 0 1px #fff1c2,0 0 1em rgba(255,226,140,.6);animation:ac-capp 1s ease-in-out infinite}',
      '.ac-keycap.ac-unb{color:#ff9a8a;border-color:rgba(255,110,90,.75);background:linear-gradient(180deg,#2a1a1a,#1a1214)}',
      '@keyframes ac-capp{50%{box-shadow:0 0 0 1px #fff1c2,0 0 .3em rgba(255,226,140,.3)}}',
      '.ac-bind-msg{font-size:max(10px,.82em);color:#9d9685;font-style:italic}',
      '.ac-bind-msg.ac-bad{color:#ff9a8a;font-style:normal}.ac-bind-msg.ac-warnm{color:#ffcf7a;font-style:normal}',
      '.ac-bind-g{font-family:' + FONT_D + ';font-size:max(10.5px,.9em);letter-spacing:.16em;text-transform:uppercase;color:#e6c574;margin-top:.7em;padding-bottom:.25em;border-bottom:1px solid rgba(201,162,74,.25)}',
      '.ac-bind-rows .ac-set-row{min-height:2.7em;grid-template-columns:19em minmax(0,1fr)}',
      '.ac-bind-fix .ac-set-c{gap:.3em;color:#b9b2a2;font-size:max(10.5px,.9em)}',
      '.ac-slot-fl.ac-a,.ac-slot-fl.ac-b{animation:ac-fl-a .28s ease-out}.ac-slot-fl.ac-b{animation-name:ac-fl-b}',
      '@keyframes ac-fl-a{from{opacity:.85}to{opacity:0}}@keyframes ac-fl-b{from{opacity:.85}to{opacity:0}}',
      '.ac-tip{position:absolute;bottom:100%;margin-bottom:.9em;left:0;width:25em;padding:.75em .9em;display:none;z-index:5;text-align:left;pointer-events:none}',
      '.ac-tip.ac-on{display:block;animation:ac-fade .12s}',
      '.ac-tip-n{font-family:' + FONT_D + ';font-size:max(12.5px,1.2em);color:#fff3cf;display:flex;justify-content:space-between;gap:1em}',
      '.ac-tip-n span{font-family:' + FONT_U + ';font-size:.72em;color:#e6c574;border:1px solid rgba(201,162,74,.6);border-radius:.25em;padding:0 .45em;align-self:center}',
      '.ac-tip-m{font-size:max(10px,.82em);color:#d4bd7c;margin:.3em 0 .45em;letter-spacing:.02em}',
      '.ac-tip-d{font-size:max(10.5px,.9em);color:#d6cfbf;line-height:1.38}',

      /* ---------- RESULT ---------- */
      '.ac-result{pointer-events:auto;display:flex;align-items:center;justify-content:center;background:radial-gradient(ellipse at 50% 40%,rgba(8,7,12,.62),rgba(5,4,8,.9));animation:ac-fade .5s ease-out}',
      '.ac-res-box{width:66em;max-width:94vw;max-height:94vh;padding:1.5em 2em 1.6em;display:flex;flex-direction:column;align-items:center;gap:.9em;animation:ac-rise .6s ease-out both}',
      '.ac-res-title{font-family:' + FONT_D + ';font-size:5em;line-height:1;letter-spacing:.3em;margin-right:-.3em;background:linear-gradient(180deg,#fff6d2 8%,#e6c574 45%,#9a6f26 92%);-webkit-background-clip:text;background-clip:text;color:transparent;filter:drop-shadow(0 .04em .02em #000) drop-shadow(0 0 .3em rgba(230,197,116,.45));animation:ac-title .8s cubic-bezier(.2,1.4,.4,1) both}',
      '.ac-result.ac-loss .ac-res-title{background-image:linear-gradient(180deg,#ffc2b6 8%,#ff5a4a 45%,#8a1d14 92%);filter:drop-shadow(0 .04em .02em #000) drop-shadow(0 0 .3em rgba(255,90,74,.45))}',
      '@keyframes ac-title{from{opacity:0;transform:scale(1.6)}to{opacity:1;transform:none}}',
      '.ac-res-sub{font-size:max(10.5px,.92em);letter-spacing:.24em;text-transform:uppercase;color:#cfc5ac}',
      '.ac-res-rate{display:flex;align-items:center;gap:1em;padding:.5em 1.6em;border:1px solid rgba(201,162,74,.35);border-radius:.25em;background:rgba(0,0,0,.3)}',
      '.ac-res-rate i{width:2.8em;height:2.8em;background:center/cover no-repeat;border-radius:.2em}',
      '.ac-res-rl{font-size:max(9.5px,.74em);letter-spacing:.2em;text-transform:uppercase;color:#a79f8d}',
      '.ac-res-rn{font-size:2.5em;line-height:1;font-weight:300;color:#fff6dc;font-variant-numeric:tabular-nums}',
      '.ac-res-rd{font-size:1.35em;font-weight:700;padding:.1em .6em;border-radius:1em;font-variant-numeric:tabular-nums}',
      '.ac-res-rd.ac-up{color:#9df0a6;background:rgba(60,160,80,.18);border:1px solid rgba(120,220,140,.5)}',
      '.ac-res-rd.ac-dn{color:#ff9488;background:rgba(190,50,40,.18);border:1px solid rgba(255,110,95,.5)}',
      '.ac-sb{width:100%;display:grid;grid-template-columns:minmax(0,1fr) 7.5em 7.5em 4.5em 4.5em;row-gap:.22em;font-variant-numeric:tabular-nums}',
      '.ac-sb>div{display:contents}',
      '.ac-sb span{padding:.36em .7em;display:flex;align-items:center;justify-content:flex-end;white-space:nowrap;min-width:0}',
      '.ac-sb span:first-child{justify-content:flex-start;gap:.65em}',
      '.ac-sb-h span{font-size:max(9.5px,.72em);letter-spacing:.18em;text-transform:uppercase;color:#a79f8d;padding-bottom:.1em}',
      '.ac-sb-t span:first-child{grid-column:1/-1;font-family:' + FONT_D + ';letter-spacing:.2em;text-transform:uppercase;font-size:max(10.5px,.9em);color:var(--tc);border-bottom:1px solid var(--tc);padding:.55em .7em .25em;margin-bottom:.1em}',
      '.ac-sb-t em{font-style:normal;font-family:' + FONT_U + ';font-size:.8em;letter-spacing:.1em;color:#d8d0bd;margin-left:auto}',
      '.ac-sb-r span{background:rgba(255,255,255,.035);font-size:max(11px,1em);color:#ece4d1}',
      '.ac-sb-r.ac-me span{background:linear-gradient(180deg,rgba(201,162,74,.26),rgba(201,162,74,.12));color:#fff6dc;box-shadow:inset 0 1px 0 rgba(230,197,116,.5),inset 0 -1px 0 rgba(230,197,116,.5)}',
      '.ac-sb-r.ac-ko span:first-child b{opacity:.55;text-decoration:line-through}',
      '.ac-sb-r i{width:2em;height:2em;flex:none;background:center/cover no-repeat;border-radius:.15em;box-shadow:0 0 0 1px rgba(201,162,74,.5)}',
      '.ac-sb-r b{font-weight:600;overflow:hidden;text-overflow:ellipsis}',
      '.ac-sb-r small{font-size:max(9.5px,.74em);letter-spacing:.1em;text-transform:uppercase;opacity:.9}',
      '.ac-mvp{font-style:normal;font-size:max(9px,.66em);font-weight:800;letter-spacing:.14em;color:#1b1206;background:linear-gradient(180deg,#ffe9a6,#c9a24a);padding:.12em .5em;border-radius:.25em;box-shadow:0 0 .6em rgba(230,197,116,.6)}',
      '.ac-you{font-style:normal;font-size:max(9px,.66em);font-weight:700;letter-spacing:.14em;color:#e6c574;border:1px solid rgba(230,197,116,.7);padding:.05em .45em;border-radius:.25em}',
      '.ac-res-btns{display:flex;gap:1em;margin-top:.5em;flex-wrap:wrap;justify-content:center}',
      '.ac-res-auto{font-family:' + FONT_D + ';font-style:italic;font-size:max(11.5px,1.08em);color:#e2d9c3;letter-spacing:.06em;min-height:1.4em;text-align:center}',
      '.ac-res-auto b{font-style:normal;color:#fff3cf;font-size:1.25em;font-variant-numeric:tabular-nums;display:inline-block;min-width:1em;text-align:center}',
      '.ac-res-btns .ac-btn{font-family:' + FONT_D + ';font-size:max(12px,1.12em);padding:.7em 1.8em;text-transform:uppercase;letter-spacing:.16em}',
      '.ac-root .ac-btn.ac-prim{color:#1b1206;font-weight:700;border-color:#f1d58a;background:linear-gradient(180deg,#ffe9a6,#e6c574 40%,#b0842f);text-shadow:0 1px 0 rgba(255,240,190,.6)}',
      /* game modes page + Spoils of War hud */
      '.ac-modes-na{max-width:40em;margin:4em auto;text-align:center;color:#a79f8d;font-family:' + FONT_D + ';font-style:italic;font-size:1.2em}',
      /* PLAY page: mode chooser + per-mode setup */
      '.ac-pg-play{grid-template-rows:auto minmax(0,1fr)}',
      '.ac-modes{grid-column:1/-1;display:grid;grid-template-columns:1fr 1fr;gap:1em}',
      '.ac-mode{pointer-events:auto;cursor:pointer;position:relative;display:flex;align-items:center;gap:1.1em;text-align:left;padding:.6em 1.3em;border-radius:.2em;border:1px solid rgba(201,162,74,.32);background:linear-gradient(180deg,rgba(30,27,35,.9),rgba(13,12,17,.94));box-shadow:0 .3em 1em rgba(0,0,0,.5),inset 0 0 0 1px rgba(0,0,0,.6);transition:border-color .15s,box-shadow .15s,filter .15s,transform .1s}',
      '.ac-mode:hover{border-color:rgba(230,197,116,.8);filter:brightness(1.12)}',
      '.ac-mode:active{transform:translateY(1px)}',
      '.ac-mode.ac-on{border-color:#e6c574;background:linear-gradient(180deg,rgba(201,162,74,.3),rgba(201,162,74,.07) 70%),linear-gradient(180deg,rgba(30,27,35,.94),rgba(13,12,17,.96));box-shadow:0 0 0 1px #e6c574,0 0 1.4em rgba(230,197,116,.35),inset 0 1px 0 rgba(255,236,180,.18)}',
      '.ac-mode[disabled]{cursor:default;opacity:.45;filter:none}',
      '.ac-mode-ico{flex:none;width:3.3em;height:3.3em;color:#a79f8d;transition:color .15s}',
      '.ac-mode.ac-on .ac-mode-ico{color:#f3d98e}',
      '.ac-mode-tx{flex:1;min-width:0}',
      '.ac-mode-n{font-family:' + FONT_D + ';font-size:1.7em;line-height:1.1;letter-spacing:.2em;text-transform:uppercase;color:#cfc6b0}',
      '.ac-mode.ac-on .ac-mode-n{color:#fff3cf;text-shadow:0 0 .6em rgba(230,197,116,.45)}',
      '.ac-mode-s{margin-top:.3em;font-size:max(10.5px,.92em);letter-spacing:.08em;color:#a79f8d}',
      '.ac-mode.ac-on .ac-mode-s{color:#e2d9c3}',
      '.ac-mode-k{flex:none;font-family:' + FONT_D + ';font-size:max(10px,.8em);letter-spacing:.2em;text-transform:uppercase;color:#1b1206;background:linear-gradient(180deg,#ffe9a6,#c9a24a);padding:.25em .8em;border-radius:1em;visibility:hidden}',
      '.ac-mode.ac-on .ac-mode-k{visibility:visible}',
      '.ac-mpanel{flex:1}',
      '.ac-look{position:absolute;left:1.2em;top:5.6em;z-index:1;max-width:60%;font-size:max(10.5px,.9em);color:#e2d9c3;font-style:italic;padding:.3em .8em;margin-left:-.2em;background:rgba(10,9,14,.78);border:1px solid rgba(201,162,74,.3);border-radius:1em}',
      '.ac-seg4{grid-template-columns:repeat(4,1fr)}',
      '.ac-pg-play .ac-btn.ac-alt{flex:none;font-family:' + FONT_D + ';font-size:max(11px,1em);letter-spacing:.2em;text-transform:uppercase;padding:.7em 1em}',
      '.ac-root .ac-h .ac-btn.ac-hbtn{order:3;font-family:' + FONT_U + ';font-size:max(10px,.8em);letter-spacing:.08em;text-transform:none;padding:.3em .9em;color:#f3e2ae}',
      '.ac-pg-play .ac-sec{padding:.75em 1em .85em;gap:.6em}',
      '.ac-pg-play .ac-br{padding:.55em .8em}',
      '.ac-pg-play .ac-col{gap:.75em}',
      '.ac-root .ac-pg-play button.ac-go{height:2.5em}',
      '.ac-guide{position:absolute;inset:0;z-index:6;pointer-events:auto;display:flex;flex-direction:column;background:#08070b;animation:ac-fade .2s ease-out}',
      '.ac-guide-h{flex:none;display:flex;align-items:center;gap:1em;padding:.9em 1.8em;border-bottom:1px solid rgba(201,162,74,.4)}',
      '.ac-guide-h .ac-h{flex:1;font-size:1.3em}',
      '.ac-guide-b{flex:1;min-height:0;overflow:auto;padding:1.3em 1.8em 2em;scrollbar-width:thin;scrollbar-color:rgba(201,162,74,.5) transparent}',
      '.ac-guide-b>div{max-width:110em;margin:0 auto}',
      /* ONLINE intro + HOW TO PLAY sections */
      '.ac-intro{flex:none;text-align:center;margin-bottom:1em}',
      '.ac-intro h2{margin:0;font:400 1.9em ' + FONT_D + ';letter-spacing:.2em;text-transform:uppercase;color:#fff3cf}',
      '.ac-intro p{margin:.5em auto 0;max-width:52em;font-size:max(11px,1em);line-height:1.45;color:#cfc6b0}',
      '.ac-intro p b{color:#f3e2ae;font-weight:600}',
      '.ac-how-r{min-width:0;display:flex;flex-direction:column;gap:.85em}',
      '.ac-how-h{font-size:1.25em;margin-top:.2em}',
      '.ac-how-h small{font-style:italic}',
      '.ac-how-r .ac-rules{grid-template-columns:repeat(3,1fr)}',
      '.ac-how-cta{display:flex;gap:.8em;justify-content:flex-end;flex-wrap:wrap}',
      '@media (max-aspect-ratio:3/2){.ac-how-r .ac-rules{grid-template-columns:1fr 1fr}}',
      '.ac-pipset.ac-left{min-width:0;gap:.4em;align-items:baseline;white-space:nowrap}',
      '.ac-pipset.ac-left b{font-size:1.5em;font-weight:700;color:#ffb3a8;font-variant-numeric:tabular-nums;text-shadow:0 1px 2px #000}',
      '.ac-pipset.ac-left span{font-size:max(9.5px,.76em);letter-spacing:.16em;text-transform:uppercase;color:#cfc5ac}',
      '.ac-storm{letter-spacing:.12em;color:#e2d9c3;padding:.1em .7em;background:rgba(14,10,12,.8);border:1px solid rgba(201,162,74,.45);border-radius:1em;font-variant-numeric:tabular-nums}',
      '.ac-storm.ac-warn{color:#ffb38a;border-color:#ff8a4a;box-shadow:0 0 .8em rgba(255,110,50,.45);animation:ac-stormp 1.1s ease-in-out infinite alternate}',
      '@keyframes ac-stormp{from{filter:brightness(.9)}to{filter:brightness(1.35)}}',
      '.ac-stormw{position:absolute;top:6.6em;left:50%;transform:translateX(-50%);display:none;flex-direction:column;align-items:center;gap:.1em;padding:.5em 1.6em;white-space:nowrap;background:linear-gradient(180deg,rgba(70,16,8,.92),rgba(26,8,6,.94));border:1px solid #ff8a4a;border-radius:.25em;box-shadow:0 0 1.8em rgba(255,90,40,.55),inset 0 0 0 1px #000}',
      '.ac-stormw.ac-on{display:flex;animation:ac-stormw .7s ease-in-out infinite alternate}',
      '.ac-stormw b{font-family:' + FONT_D + ';font-size:1.5em;letter-spacing:.14em;color:#ffd9b0;text-shadow:0 1px 2px #000}',
      '.ac-stormw span{font-size:max(10px,.86em);letter-spacing:.2em;text-transform:uppercase;color:#ffb38a}',
      '@keyframes ac-stormw{from{box-shadow:0 0 .8em rgba(255,90,40,.35),inset 0 0 0 1px #000;filter:brightness(.92)}to{box-shadow:0 0 2.4em rgba(255,90,40,.85),inset 0 0 0 1px #000;filter:brightness(1.25)}}',
      '.ac-hud.ac-instorm .ac-ann{top:19.5vh}',
      '.ac-prep-m{font-family:' + FONT_D + ';font-size:max(13px,1.5em);letter-spacing:.2em;text-transform:uppercase;color:#f3e2ae;text-shadow:0 1px 3px #000,0 0 .6em #000;margin:.2em 0 .25em}',
      '.ac-prep-h{font-size:max(11px,1.05em);letter-spacing:.08em;color:#e9dcb8;text-shadow:0 1px 2px #000,0 0 .5em #000}',
      '.ac-xp{height:.34em;margin-top:-.2em;background:#0b0a0e;border:1px solid #000;border-radius:.2em;box-shadow:0 0 0 1px rgba(201,162,74,.45);overflow:hidden}',
      '.ac-xp i{display:block;height:100%;transform-origin:0 50%;transform:scaleX(0);background:linear-gradient(90deg,#8a5cd0,#d9a8ff);transition:transform .25s}',
      '.ac-ab-hint{display:none;font-size:max(10.5px,.92em);letter-spacing:.06em;color:#ffe9a6;padding:.3em 1em;background:rgba(14,12,18,.82);border:1px solid rgba(201,162,74,.45);border-radius:1em;text-shadow:0 1px 2px #000;white-space:nowrap}',
      '.ac-ab-hint.ac-on{display:block}',
      '.ac-slot.ac-empty{background:repeating-linear-gradient(135deg,#0c0b10 0 .5em,#121117 .5em 1em);box-shadow:0 0 0 1px rgba(120,112,96,.35);cursor:default;opacity:.62}',
      '.ac-slot.ac-empty:hover{box-shadow:0 0 0 1px rgba(160,150,128,.6)}.ac-slot.ac-empty:active{transform:none}',
      '.ac-slot.ac-empty .ac-slot-k{color:#8d8672}',
      '.ac-slot.ac-tier{box-shadow:0 0 0 2px var(--rc),0 0 .8em var(--rc)}',
      '.ac-slot.ac-tier:hover{box-shadow:0 0 0 2px #fff,0 0 1em var(--rc)}',
      '.ac-slot-r{position:absolute;right:.12em;bottom:0;font-family:' + FONT_D + ';font-size:max(10px,.9em);font-weight:700;color:#fff3cf;text-shadow:0 1px 1px #000,0 0 3px #000,0 0 3px #000;pointer-events:none}',
      '.ac-tip-t{font-size:max(10px,.84em);font-weight:700;letter-spacing:.14em;text-transform:uppercase;margin-top:.2em}',
      '.ac-mm{position:absolute;top:3.9em;right:1.1em;width:160px;height:160px;padding:0;overflow:hidden}',
      '.ac-mm canvas{display:block;width:100%;height:100%}'
    ].join('\n');
    var st = document.createElement('style');
    st.id = 'ac-style';
    st.textContent = css;
    document.head.appendChild(st);
  }

  /* ================================================================== MENU */
  function buildStage(parent, key) {            // animated class preview (one per page that shows it)
    var prev = el('div', 'ac-prev', parent);
    var st = { el: prev, canvas: el('canvas', null, prev), w: 0, h: 0 };
    var ph = el('div', 'ac-prev-head', prev);
    st.name = el('div', 'ac-prev-name', ph);
    st.role = el('div', 'ac-prev-role', ph);
    if (key === 'classes') st.stats = el('div', 'ac-prev-stats', prev);
    st.blurb = el('div', 'ac-prev-blurb', prev);
    M.stages[key] = st;
    return st;
  }
  function navBtn(parent, cls, text, to) {
    var b = el('button', cls, parent, text); b.type = 'button';
    b.addEventListener('click', function () { sfx('click'); showPage(to); });
    b.addEventListener('mouseenter', function () { sfx('hover'); });
    return b;
  }
  function stopKeys(inp) {                      // typing / sliding must never trigger game hotkeys or Enter-to-start
    inp.addEventListener('keydown', function (e) { e.stopPropagation(); });
    inp.addEventListener('keyup', function (e) { e.stopPropagation(); });
  }
  function setRow(parent, label, forId) {
    var row = el('div', 'ac-set-row', parent);
    var l = el(forId ? 'label' : 'span', forId ? null : 'ac-set-l', row, label);
    if (forId) l.htmlFor = forId;
    return { row: row, c: el('div', 'ac-set-c', row) };
  }
  function slider(parent, id, min, max, step, val, fmtFn, onInput) {
    var r = el('input', 'ac-range', parent); r.type = 'range'; r.id = id; r.min = min; r.max = max; r.step = step; r.value = val;
    var out = el('span', 'ac-val', parent);
    var paint = function () { var v = +r.value; r.style.setProperty('--f', ((v - min) / (max - min) * 100).toFixed(1) + '%'); out.textContent = fmtFn(v); };
    r.addEventListener('input', function () { paint(); onInput(+r.value); });
    stopKeys(r); paint();
    return { el: r, set: function (v) { r.value = v; paint(); } };
  }

  function buildMenu() {
    menuEl = el('div', 'ac-layer ac-menu ac-hide', root);
    M = { brBtns: [], brRate: [], brRec: [], cards: [], allyRows: [], allyOpts: [], diffBtns: [], stages: {}, tabs: {}, pages: {}, gfxBtns: [], modeBtns: {} };

    /* ---- navigation bar ---- */
    var nav = el('div', 'ac-nav', menuEl);
    var logo = el('div', 'ac-logo', nav);
    el('div', 'ac-title', logo, 'RIVALBORNE');
    el('div', 'ac-tag', logo, 'Blood on the sand. Glory in the ash.');
    var tabs = el('div', 'ac-tabs', nav); tabs.setAttribute('role', 'tablist');
    var pages = M.pagesEl = el('div', 'ac-pages', menuEl);
    PAGES.forEach(function (pg, i) {
      var t = el('button', 'ac-tab', tabs, pg[1]); t.type = 'button';
      t.setAttribute('role', 'tab'); t.id = 'ac-tab-' + pg[0];
      t.addEventListener('click', function () { sfx('click'); showPage(pg[0]); });
      t.addEventListener('mouseenter', function () { sfx('hover'); });
      t.addEventListener('keydown', function (e) {
        var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!d) return;
        var nx = PAGES[(i + d + PAGES.length) % PAGES.length][0];
        showPage(nx); M.tabs[nx].focus(); e.preventDefault();
      });
      M.tabs[pg[0]] = t;
      var p = el('div', 'ac-page', pages); p.setAttribute('role', 'tabpanel'); p.setAttribute('aria-labelledby', t.id);
      M.pages[pg[0]] = p;
    });
    M.badge = el('span', 'ac-badge', M.tabs.online, 'IN ROOM');
    var corner = el('div', 'ac-nav-r', nav);
    makeMuteBtn(corner);

    /* ================= PLAY: mode chooser on top, the chosen mode's setup below ================= */
    var play = el('div', 'ac-pg ac-pg-play', M.pages.play);
    var mrow = el('div', 'ac-modes', play); mrow.setAttribute('role', 'radiogroup'); mrow.setAttribute('aria-label', 'Game mode');
    MODES.forEach(function (md, mi) {
      var mb = el('button', 'ac-mode', mrow); mb.type = 'button'; mb.setAttribute('role', 'radio');
      el('div', 'ac-mode-ico', mb).innerHTML = md.svg;
      var mt = el('div', 'ac-mode-tx', mb);
      el('div', 'ac-mode-n', mt, modeName(md.id));
      el('div', 'ac-mode-s', mt, md.sub);
      el('div', 'ac-mode-k', mb, 'Selected');
      mb.addEventListener('click', function () { sfx('click'); setMode(md.id); });
      mb.addEventListener('mouseenter', function () { sfx('hover'); });
      mb.addEventListener('keydown', function (e) {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        var o = MODES[(mi + 1) % MODES.length].id;
        e.preventDefault(); setMode(o); if (sel.mode === o) M.modeBtns[o].focus();
      });
      M.modeBtns[md.id] = mb;
    });
    var pst = buildStage(play, 'play');
    M.look = el('div', 'ac-look ac-hide', pst.el, 'Your class is only your look in this mode: every ability is looted on the map.');
    navBtn(el('div', 'ac-prev-act', pst.el), 'ac-btn', 'Change class', 'classes');

    var rcol = el('div', 'ac-col', play);
    var right = el('div', 'ac-col ac-scroll ac-mpanel', rcol);
    M.arenaTop = el('div', null, right); M.arenaTop.style.display = 'contents';
    M.spoilsTop = el('div', null, right); M.spoilsTop.style.display = 'contents';
    var sb = el('div', 'ac-panel ac-sec', M.arenaTop);
    var hb = el('div', 'ac-h', sb, 'Bracket');
    M.recAll = el('small', null, hb);
    BRACKETS.forEach(function (b, i) {
      var bt = el('button', 'ac-br', sb); bt.type = 'button';
      el('div', 'ac-br-tag', bt, b.tag);
      var mid = el('div', null, bt);
      el('div', 'ac-br-name', mid, b.name);
      el('div', 'ac-br-sub', mid, b.sub);
      var rt = el('div', 'ac-br-rate', bt);
      var rb = el('b', null, rt);
      setIcon(el('i', null, rb), 'rating', 32);
      M.brRate[i] = el('span', null, rb);
      M.brRec[i] = el('span', null, rt);
      bt.addEventListener('click', function () { sel.bracket = b.id; sfx('click'); refreshMenu(); savePrefs(); });
      bt.addEventListener('mouseenter', function () { sfx('hover'); });
      M.brBtns[i] = bt;
    });

    var sa = el('div', 'ac-panel ac-sec', M.arenaTop);
    M.allyHead = el('div', 'ac-h', sa, 'Your Allies');
    for (var s = 0; s < 2; s++) (function (slot) {
      var row = el('div', 'ac-ally', sa);
      el('label', null, row, 'Ally ' + (slot + 1));
      var opts = el('div', 'ac-ally-opts', row);
      M.allyOpts[slot] = [];
      var mk = function (val, label) {
        var o = el('button', 'ac-opt' + (val === 'auto' ? '' : ' ac-crest'), opts, val === 'auto' ? 'Auto' : null);
        o.type = 'button'; o.title = label; o.setAttribute('aria-label', label);
        if (val !== 'auto') setIcon(o, 'cls:' + val, 64);
        o.addEventListener('click', function () { sel.allies[slot] = val; sfx('click'); refreshMenu(); savePrefs(); });
        M.allyOpts[slot].push({ el: o, val: val });
      };
      mk('auto', 'Let the arena master pick a fitting ally');
      (G.CLASS_ORDER || []).forEach(function (c) { mk(c, clsOf(c).name + ' \u2014 ' + clsOf(c).role); });
      M.allyRows[slot] = row;
    })(s);
    M.allyNote = el('div', 'ac-note', sa);

    var sd = el('div', 'ac-panel ac-sec', right);                  // one difficulty setting for both modes
    M.diffHead = el('div', 'ac-h', sd, 'Opposition');
    var seg = el('div', 'ac-seg', sd);
    DIFFS.forEach(function (d, i) {
      var lab = (G.DIFFICULTY && G.DIFFICULTY[d] && G.DIFFICULTY[d].label) || d;
      var o = el('button', 'ac-opt', seg, lab); o.type = 'button';
      o.addEventListener('click', function () { sel.difficulty = d; sfx('click'); refreshMenu(); savePrefs(); });
      M.diffBtns[i] = o;
    });

    M.arenaBot = el('div', null, right); M.arenaBot.style.display = 'contents';
    M.spoilsBot = el('div', null, right); M.spoilsBot.style.display = 'contents';
    var mp = el('div', 'ac-panel ac-maps', M.arenaBot);
    el('i', null, mp, '?');
    M.mapNote = el('div', null, mp);
    buildSpoilsSetup();
    el('div', 'ac-spacer', right);
    M.sum = el('div', 'ac-sum', rcol);
    var go = M.go = el('button', 'ac-go', rcol, 'ENTER THE ARENA'); go.type = 'button';
    go.addEventListener('click', startSelected);
    go.addEventListener('mouseenter', function () { sfx('hover'); });
    var alt = M.alt = el('button', 'ac-btn ac-alt', rcol, 'Play with friends online'); alt.type = 'button';
    alt.addEventListener('click', function () { alt.blur(); sfx('click'); playOnline(); });
    alt.addEventListener('mouseenter', function () { sfx('hover'); });

    /* ================= CLASSES ================= */
    var cp = el('div', 'ac-pg ac-pg-cls', M.pages.classes);
    var cards = el('div', 'ac-cards', cp);
    (G.CLASS_ORDER || []).forEach(function (c) {
      var k = clsOf(c);
      var card = el('button', 'ac-card', cards); card.type = 'button';
      card.style.setProperty('--cc', k.color);
      setIcon(el('div', 'ac-card-ico', card), 'cls:' + c, 64);
      el('div', 'ac-card-name', card, k.name);
      el('div', 'ac-card-role', card, k.role);
      el('div', 'ac-card-arm', card, k.armor);
      var pips = el('div', 'ac-pips', card);
      pips.title = 'Difficulty ' + k.difficulty + ' / 3';
      for (var p = 0; p < 3; p++) el('i', p < k.difficulty ? 'ac-on' : null, pips);
      card.addEventListener('click', function () { sfx('click'); setClass(c); });
      card.addEventListener('mouseenter', function () { sfx('hover'); });
      M.cards.push({ el: card, cls: c });
    });
    var ccol = el('div', 'ac-col', cp);
    buildStage(ccol, 'classes');
    var cact = el('div', null, ccol); cact.style.cssText = 'display:flex;gap:.8em;flex:none';
    M.playThis = navBtn(cact, 'ac-btn ac-prim ac-big', 'Play this class', 'play'); M.playThis.style.flex = '1';
    M.playOnline = navBtn(cact, 'ac-btn ac-big', 'Take it online', 'online');
    var sab = el('div', 'ac-panel ac-sec', cp);
    sab.style.minHeight = '0';
    var hab = el('div', 'ac-h', sab, 'Abilities');
    M.abHint = el('small', null, hab);
    M.abList = el('div', 'ac-abl', sab);

    /* ================= ONLINE ================= */
    var op = el('div', 'ac-pg ac-pg-narrow', M.pages.online);
    var oi = el('div', 'ac-intro', op);
    el('h2', null, oi, 'Play with friends');
    el('p', null, oi).innerHTML = 'Play <b>either mode</b> with friends: create a room, share the code, and the host picks <b>Arena</b> or <b>' + modeName('spoils') + '</b> on the Game row of the lobby. Your class comes from the Classes page.';
    M.onlineHost = el('div', 'ac-online', op);
    var fb = el('div', 'ac-panel ac-sec', M.onlineHost);            // shown only until the net module mounts its lobby here
    fb.style.cssText = 'align-items:center;padding:2.4em 2em;text-align:center';
    el('div', 'ac-h', fb, 'Online play');
    el('div', 'ac-note', fb, 'Online play needs the hosted version of the game. Solo play against AI gladiators works everywhere.');

    /* ================= SETTINGS ================= */
    buildSettings(el('div', 'ac-pg ac-pg-narrow', M.pages.settings));

    /* ================= HOW TO PLAY ================= */
    var hp = el('div', 'ac-pg ac-pg-how', M.pages.howto);
    var sk = el('div', 'ac-panel ac-sec', hp); sk.style.alignSelf = 'start';
    el('div', 'ac-h', sk, 'Controls');
    M.howKeys = el('div', 'ac-keys', sk);
    fillHowKeys();
    el('div', 'ac-note', sk, 'The same controls work in both modes. Moving cancels a spell you are casting. Ground abilities are aimed with the mouse.' + (G.Binds ? ' Keys can be changed under Settings \u2192 Key bindings.' : ''));
    var hr = el('div', 'ac-how-r', hp);
    var howSec = function (title, sub, list) {
      var h = el('div', 'ac-h ac-how-h', hr, title); el('small', null, h, sub);
      var rules = el('div', 'ac-rules', hr);
      list.forEach(function (r) {
        var c = el('div', 'ac-panel ac-rule', rules);
        el('h4', null, c, r[0]);
        el('p', null, c).innerHTML = r[1];
      });
    };
    howSec('Arena', '1v1 \u00B7 2v2 \u00B7 3v3 with your class kit', [
      ['Winning', 'Defeat every fighter on the other team. In 2v2 and 3v3, focus one enemy together and <b>save your interrupt</b> for their healer. Wins raise your rating for that bracket.'],
      ['Crowd control', 'Stuns, incapacitates, fears, roots and silences take a fighter out of the fight. <b>Diminishing returns:</b> each repeat of the same kind lasts half as long (100% \u2192 50% \u2192 25% \u2192 immune) and resets 16 seconds after the last one.'],
      ['Line of sight', '<b>Pillars and raised ground block</b> ranged attacks and heals. Step behind one to stop a big spell \u2014 or step out to land yours. A projectile already in the air still finds its target.'],
      ['Dampening', 'The longer a match runs, the weaker <b>healing and shields</b> become. No fight lasts forever: sooner or later somebody falls.'],
      ['Out of combat', 'Take <b>no damage for 6 seconds</b> and you leave combat. A Vanguard then regenerates <b>5% health every second</b>; a Shade slips back into <b>stealth</b>.'],
      ['Arenas', 'Every match is fought in an arena <b>picked at random</b>. Some are flat; others drop hundreds of feet into gorges and sinkholes, with bridges, ramps and towers on several levels.'],
      ['Cliffs, drops and bridges', 'A cliff <b>cannot be walked up</b>: use a ramp or a launcher. You can always <b>walk or jump off an edge</b> \u2014 or off the side of a <b>bridge</b> \u2014 and fall to whatever is below, unharmed. Bridges can be crossed on top or walked under. Higher or lower ground breaks line of sight, and melee cannot reach up or down a wall.'],
      ['Arena devices', '<b>Launchers</b> (steam vents, wind lifts) throw you up a level, then recharge. <b>Rune gates</b> carry you to their twin across the arena. <b>Storm pylons</b> rise and sink: cover only while they are up. Inside <b>reeds</b> you cannot be targeted from range.']
    ]);
    var spl = spoilsHow();
    if (spl) howSec(modeName('spoils'), '12 fighters \u00B7 loot abilities \u00B7 last team standing', spl);
    var cta = el('div', 'ac-how-cta', hr);
    navBtn(cta, 'ac-btn ac-prim ac-big', 'Go to Play', 'play');
  }

  function spoilsHow() {                        // HOW TO PLAY cards for Spoils of War; numbers come from the mode's own tables
    var SP = G.Spoils, pct = function (f) { return Math.round(f * 100) + '%'; };
    var mm = function (sec) { return Math.floor(sec / 60) + ':' + (sec % 60 < 10 ? '0' : '') + (sec % 60); };
    if (!SP) return null;
    try {
      var waves = (SP.CHEST_WAVES || []).map(function (w) { return SP.CHEST[w.kind].name + ' from ' + mm(w.from); }).join(', ');
      var glide = G.GLIDE ? 'about <b>' + Math.round(G.GLIDE.prep - 2) + ' seconds</b>' : 'a few seconds';
      return [
        ['Drop in', 'Everyone starts high above the map and glides down for ' + glide + '. <b>Steer with W A S D</b> to pick where you land; nobody can be hit in the air. You land with only a basic attack.'],
        ['Creatures', 'Creatures keep to their camps and <b>ignore you until you come close</b> or hit one. Once a camp is after you it <b>chases until one of you dies</b>. Each can drop an ability, and a kill heals you.'],
        ['Chests', '<b>' + SP.CHEST_START + ' wooden chests</b> are on the map when you land. Better ones arrive in waves inside the storm ring: ' + waves + '. Walk up to a chest to open it.'],
        ['Abilities, ranks, levels', 'Walk over a glowing orb to take the ability: <b>' + SP.SLOTS + ' slots</b>, no resource costs, only cooldowns. Extra copies rank it up to <b>rank ' + SP.MAX_RANK + '</b> (+' + pct(SP.RANK_BONUS) + ' each). Experience raises your level (up to ' + SP.MAX_LEVEL + '): +' + pct(SP.LEVEL_HP) + ' health and +' + pct(SP.LEVEL_DMG) + ' damage each.'],
        ['Your bar', '<b>Drag</b> an ability to another slot to rearrange. To <b>drop</b> one you do not want, drag it off the bar, or <b>right-click it and press Delete</b>.'],
        ['The storm', 'The Ashstorm starts closing after <b>' + SP.STORM.wait + ' seconds</b>. Outside the ring you burn, and in the end there is nowhere left to hide. The last team standing wins.']
      ];
    } catch (e) { return null; }
  }

  function fillHowKeys() {                      // the Controls list on How to Play; rebuilt whenever a key binding changes
    if (!M || !M.howKeys) return;
    var keys = M.howKeys;
    keys.textContent = '';
    [
      [['W', 'S'], 'Run forward / back'],
      [['A', 'D'], 'Strafe left / right'],
      [['Drag mouse'], 'Turn the camera'],
      [['Scroll'], 'Zoom in and out'],
      [[actKey('jump')], 'Jump'],
      [['Right-click'], 'Target an enemy and start auto-attacking'],
      [[actKey('attack')], 'Auto-attack on / off (also starts when you use an attack)'],
      [['Click', actKey('target')], 'Target an enemy. It stays locked until you click empty ground'],
      [[actKey('ally1'), actKey('ally2'), actKey('ally3')], 'Select a friendly (for heals)'],
      [[keyFor(0), keyFor(1), keyFor(2), keyFor(3), keyFor(4), keyFor(5)], 'Use your abilities'],
      [[keyFor(6)], 'Your class defensive'],
      [[keyFor(7)], 'Unbound \u2014 break crowd control'],
      [['Esc'], 'Clear target / cancel a cast']
    ].forEach(function (r) {
      var k = el('div', null, keys);
      r[0].forEach(function (x) { el('span', 'ac-kbd', k, x); });
      el('div', null, keys, r[1]);
    });
  }

  /* ---------------- key bindings (Settings) ---------------- */
  var bindHooked = false;
  function bindName(id) {
    var L = (G.Binds && G.Binds.list) || [], i;
    for (i = 0; i < L.length; i++) if (L[i].id === id) return L[i].name;
    return id;
  }
  function buildBinds(col) {
    var B = G.Binds;
    if (!B || !B.list || !B.set || !B.label) return;
    var pn = el('div', 'ac-panel ac-sec', col), groups = [], byG = {}, i;
    el('div', 'ac-h', pn, 'Key bindings');
    el('div', 'ac-note', pn, 'Click a key, then press the key you want instead. Backspace or Delete leaves the action without a key; Esc cancels. Saved in this browser.');
    M.binds = { rows: {}, cap: null, msg: {}, timer: 0 };
    for (i = 0; i < B.list.length; i++) {
      var d = B.list[i], gname = d.group || 'Other';
      if (!byG[gname]) { byG[gname] = []; groups.push(gname); }
      byG[gname].push(d);
    }
    var rows = el('div', 'ac-bind-rows', pn);
    groups.forEach(function (gname) {
      el('div', 'ac-bind-g', rows, gname);
      byG[gname].forEach(function (d) {
        var r = setRow(rows, d.name), b = el('button', 'ac-keycap', r.c); b.type = 'button';
        b.title = 'Click, then press a key';
        var m = el('span', 'ac-bind-msg', r.c);
        M.binds.rows[d.id] = { btn: b, msg: m, kv: null, mv: null };
        b.addEventListener('click', function () { sfx('click'); if (M.binds.cap === d.id) bindCapture(null); else bindCapture(d.id); });
        b.addEventListener('blur', function () { if (M && M.binds && M.binds.cap === d.id) bindCapture(null); });
      });
    });
    var rr = el('div', 'ac-set-c', pn); rr.style.marginTop = '.6em';
    var rs = el('button', 'ac-opt', rr, 'Reset to defaults'); rs.type = 'button'; rs.style.cssText = 'padding:0 1.2em;opacity:1';
    rs.addEventListener('click', function () {
      sfx('click'); rs.blur(); M.binds.cap = null; M.binds.msg = {};
      try { G.Binds.reset(); } catch (e) { /* ignore */ }
      refreshBinds();
    });
    el('div', 'ac-bind-g', pn, 'Fixed controls');
    var fx = el('div', 'ac-bind-rows ac-bind-fix', pn);
    [
      ['Move', ['W', 'A', 'S', 'D'], ''],
      ['Turn camera', [], 'Hold a mouse button and drag'],
      ['Target', ['Left-click'], ''],
      ['Attack', ['Right-click'], ''],
      ['Clear target / cancel cast', ['Esc'], ''],
      ['Zoom', ['Mouse wheel'], '']
    ].forEach(function (f) {
      var r = setRow(fx, f[0]);
      f[1].forEach(function (x) { el('span', 'ac-kbd', r.c, x); });
      if (f[2]) el('span', null, r.c, f[2]);
    });
    refreshBinds();
  }
  function bindMsg(id, text, kind, ms) {
    var Bn = M && M.binds; if (!Bn) return;
    Bn.msg[id] = { text: text, kind: kind || '' };
    if (ms) window.setTimeout(function () { if (M && M.binds === Bn && Bn.msg[id] && Bn.msg[id].text === text) { delete Bn.msg[id]; refreshBinds(); } }, ms);
  }
  function bindCapture(id) {                    // start (id) or stop (null) waiting for a key press
    var Bn = M && M.binds; if (!Bn) return;
    if (id) Bn.msg = {};
    Bn.cap = id || null;
    refreshBinds();
  }
  function refreshBinds() {
    var Bn = M && M.binds, B = G.Binds, id, r, code, txt, cls, m, mt, mk;
    if (!Bn || !B) return;
    for (id in Bn.rows) {
      r = Bn.rows[id]; code = ''; try { code = B.get(id); } catch (e) { code = ''; }
      txt = Bn.cap === id ? 'Press a key\u2026' : (code ? B.label(id) : NOKEY);
      cls = 'ac-keycap' + (Bn.cap === id ? ' ac-cap' : !code ? ' ac-unb' : '');
      if (r.kv !== txt + cls) { r.kv = txt + cls; r.btn.textContent = txt; r.btn.className = cls; }
      m = Bn.msg[id];
      mt = m ? m.text : (Bn.cap === id ? 'Esc cancels \u00B7 Backspace clears' : !code ? 'Not bound \u2014 click to choose a key' : '');
      mk = 'ac-bind-msg' + (m && m.kind ? ' ' + m.kind : (!m && !code && Bn.cap !== id ? ' ac-bad' : ''));
      if (r.mv !== mt + mk) { r.mv = mt + mk; r.msg.textContent = mt; r.msg.className = mk; }
    }
  }
  function bindKey(e) {                         // a key arrived while a row is waiting for one. Always swallowed.
    var Bn = M.binds, id = Bn.cap, code = e.code || '', res;
    if (e.repeat) return;
    if (code === 'Escape') { bindCapture(null); return; }
    if (code === 'Backspace' || code === 'Delete') {
      Bn.cap = null;
      try { G.Binds.clear(id); } catch (e1) { /* ignore */ }
      refreshBinds(); return;
    }
    if (!code) return;
    var ok = false; try { ok = G.Binds.canUse(code); } catch (e2) { ok = false; }
    if (!ok) { bindMsg(id, 'That key is reserved for movement / menus', 'ac-bad', 2600); refreshBinds(); sfx('error'); return; }
    res = false; try { res = G.Binds.set(id, code); } catch (e3) { res = false; }
    if (res === false) { bindMsg(id, 'That key is reserved for movement / menus', 'ac-bad', 2600); refreshBinds(); sfx('error'); return; }
    Bn.cap = null;
    if (typeof res === 'string') bindMsg(id, 'Was bound to ' + bindName(res) + ' \u2014 now unbound', 'ac-warnm');
    refreshBinds();
    try { Bn.rows[id].btn.blur(); } catch (e4) { /* ignore */ }
  }
  function onBindsChanged() {                   // G.Binds.onChange: everything that prints a key follows the bindings
    try { refreshBinds(); } catch (e) { /* ignore */ }
    try { fillHowKeys(); } catch (e1) { /* ignore */ }
    try { if (M && menuOpen()) refreshMenu(); } catch (e2) { /* ignore */ }
    try { hudKeyTexts(); } catch (e3) { /* ignore */ }
  }
  function hookBinds() {
    if (bindHooked || !G.Binds || !G.Binds.onChange) return;
    bindHooked = true;
    try { G.Binds.onChange(onBindsChanged); } catch (e) { /* ignore */ }
  }
  // One capture-phase key listener: swallows the key being bound in Settings, and lets Esc cancel a hotbar drag / pick-up
  function onKeyCapture(e) {
    if (M && M.binds && M.binds.cap) {
      e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      if (e.type === 'keydown') bindKey(e);
      return;
    }
    if (e.type === 'keydown' && (e.key === 'Delete' || e.key === 'Backspace') && PICK >= 0 && !DR) {      // a picked-up slot + Delete: throw the ability away
      var pk = PICK, okp = false; e.preventDefault(); e.stopPropagation(); dndCancel();
      try { okp = !!(G.Input && G.Input.dropSlot && G.Input.dropSlot(pk)); } catch (err) { okp = false; }
      sfx(okp ? 'click' : 'error'); if (okp && H && H.player) buildSlots(H.player);
      return;
    }
    if (e.type === 'keydown' && e.key === 'Escape' && (DR || PICK >= 0)) {
      e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      dndCancel();
    }
  }

  function buildSettings(pg) {
    var S = G.Settings || null, A = G.Audio || null, col = el('div', 'ac-col', pg);
    M.set = {};
    if (S && S.gfxNames && S.setGfx) {
      var g = el('div', 'ac-panel ac-sec', col);
      el('div', 'ac-h', g, 'Graphics');
      var r1 = setRow(g, 'Quality'), seg = el('div', 'ac-set-seg', r1.c);
      S.gfxNames.forEach(function (nm, i) {
        var o = el('button', 'ac-opt', seg, nm); o.type = 'button';
        o.addEventListener('click', function () { sfx('click'); try { G.Settings.setGfx(i); } catch (e) { /* ignore */ } refreshSettings(); });
        M.gfxBtns[i] = o;
      });
      var r2 = setRow(g, 'Frame rate');
      M.set.fps = el('span', 'ac-fps', r2.c, '\u2013');
      el('span', 'ac-note', r2.c, 'frames per second, measured right now. Lower the quality if this stays under 40.');
      var r3 = setRow(g, 'Renderer');
      M.set.gpu = el('span', 'ac-gpu', r3.c, '');
      M.set.warn = el('div', 'ac-warn ac-hide', g, 'Your browser is not using your graphics card \u2014 turn on graphics acceleration in browser settings, then restart the browser.');
    }
    if (A && A.setMuted) {
      var a = el('div', 'ac-panel ac-sec', col);
      el('div', 'ac-h', a, 'Sound');
      var s1 = setRow(a, 'Sound');
      M.set.mute = el('button', 'ac-opt', s1.c); M.set.mute.type = 'button'; M.set.mute.style.padding = '0 1.2em';
      M.set.mute.addEventListener('click', function () { setMuted(!isMuted()); sfx('click'); });
      if (A.setVolume) {
        var v0 = sel.volume != null ? sel.volume : (A.getVolume ? A.getVolume() : 1);
        var s2 = setRow(a, 'Master volume', 'ac-set-vol');
        M.set.vol = slider(s2.c, 'ac-set-vol', 0, 1, 0.05, v0, function (v) { return Math.round(v * 100) + '%'; }, function (v) {
          sel.volume = v; try { G.Audio.setVolume(v); } catch (e) { /* ignore */ } savePrefs();
        });
      }
    }
    if (S && S.getSens && S.setSens) {
      var m = el('div', 'ac-panel ac-sec', col);
      el('div', 'ac-h', m, 'Mouse');
      var m1 = setRow(m, 'Camera sensitivity', 'ac-set-sens');
      M.set.sens = slider(m1.c, 'ac-set-sens', 0.3, 3, 0.1, S.getSens(), function (v) { return v.toFixed(1) + '\u00D7'; }, function (v) {
        try { G.Settings.setSens(v); } catch (e) { /* ignore */ }
      });
      el('div', 'ac-note', m, 'How fast the camera turns when you drag the mouse. 1.0\u00D7 is the default.');
    }
    try { buildBinds(col); } catch (eB) { /* ignore */ }
    if (!col.firstChild) el('div', 'ac-note', el('div', 'ac-panel ac-sec', col), 'No settings are available in this build.');
  }
  var fpsTimer = 0;
  function refreshSettings() {
    if (!M || !M.set) return;
    var S = G.Settings, i;
    try {
      if (S && S.getGfx) { var g = S.getGfx(); for (i = 0; i < M.gfxBtns.length; i++) M.gfxBtns[i].classList.toggle('ac-on', i === g); }
      if (M.set.gpu && S && S.gpu) M.set.gpu.textContent = S.gpu();
      if (M.set.warn && S && S.software) M.set.warn.classList.toggle('ac-hide', !S.software());
      if (M.set.fps) { var f = Math.round(G.fps || 0); M.set.fps.textContent = f > 0 ? '' + f : '\u2013'; M.set.fps.classList.toggle('ac-lowfps', f > 0 && f < 30); }
      if (M.set.mute) { var mu = isMuted(); M.set.mute.textContent = mu ? 'Off \u2014 click to turn on' : 'On \u2014 click to mute'; M.set.mute.classList.toggle('ac-on', !mu); }
      if (M.set.sens && S && S.getSens && document.activeElement !== M.set.sens.el) M.set.sens.set(S.getSens());
    } catch (e) { /* ignore */ }
  }
  function menuOpen() { return !!(menuEl && !menuEl.classList.contains('ac-hide')); }
  function syncFpsTimer() {
    var want = menuOpen() && page === 'settings';
    if (want && !fpsTimer) fpsTimer = window.setInterval(refreshSettings, 500);
    else if (!want && fpsTimer) { window.clearInterval(fpsTimer); fpsTimer = 0; }
  }

  /* ---- pages ---- */
  function refreshNet() {
    if (!M) return;
    var N = G.Net;
    M.badge.classList.toggle('ac-on', !!(N && N.inRoom));
    if (N && !N.onChange) N.onChange = refreshNet;
    if (M.playOnline) M.playOnline.textContent = N && N.inRoom ? 'Back to the room' : 'Take it online';
  }
  /* ---- game mode of the PLAY page ---- */
  function spoilsOk() { return !!(G.Spoils && G.Spoils.buildTeam && G.Spoils.teamSize); }
  function modeName(id) { return id === 'spoils' ? ((G.Spoils && G.Spoils.NAME) || 'Spoils of War') : 'Arena'; }
  function spoilsApi() { return { showPage: showPage, getCls: function () { return sel.cls; }, getDifficulty: function () { return sel.difficulty; }, onChange: refreshMenu }; }
  function buildSpoilsSetup() {                 // Spoils of War half of the PLAY page; the mode module supplies the pieces
    if (!M || M.spoilsBuilt || !M.spoilsTop || !spoilsOk()) return;
    try {
      var st = el('div', 'ac-panel ac-sec', M.spoilsTop);
      el('div', 'ac-h', st, 'Team size');
      G.Spoils.buildTeam(st, spoilsApi());
      var sh = el('div', 'ac-panel ac-sec', M.spoilsBot);
      var hh = el('div', 'ac-h', sh, 'How it works');
      if (G.Spoils.buildGuide) {                               // the long reference (ability tiers, drop rates, chests) opens on demand
        var lk = el('button', 'ac-btn ac-hbtn', hh, 'Abilities & chests \u203A'); lk.type = 'button';
        lk.title = 'Loot guide: every ability by rarity, drop rates, and when each chest appears';
        lk.addEventListener('click', function () { lk.blur(); sfx('click'); openGuide(); });
        lk.addEventListener('mouseenter', function () { sfx('hover'); });
        M.guideBtn = lk;
      }
      G.Spoils.buildHow(sh);
      M.spoilsBuilt = true;
    } catch (e) { try { console.error('spoils setup', e); } catch (e2) { /* ignore */ } }
  }
  function setMode(m) {
    m = m === 'spoils' && spoilsOk() ? 'spoils' : 'arena';
    buildSpoilsSetup();
    if (m === 'spoils' && M && !M.spoilsBuilt) m = 'arena';
    if (sel.mode !== m) { sel.mode = m; savePrefs(); }
    if (M) { refreshMenu(); if (menuOpen() && page === 'play') window.requestAnimationFrame(sizePreview); }
  }
  function openGuide() {
    if (!M || !G.Spoils || !G.Spoils.buildGuide) return;
    if (!M.guide) {
      var g = el('div', 'ac-guide ac-hide', M.pagesEl); g.setAttribute('role', 'dialog'); g.setAttribute('aria-label', 'Loot guide');
      var gh = el('div', 'ac-guide-h', g);
      el('div', 'ac-h', gh, modeName('spoils') + ' \u00B7 Loot guide');
      var cl = el('button', 'ac-btn', gh, 'Close'); cl.type = 'button';
      cl.addEventListener('click', function () { sfx('click'); closeGuide(); });
      var gb = el('div', 'ac-guide-b', g);
      try { G.Spoils.buildGuide(gb); } catch (e) { try { console.error('loot guide', e); } catch (e2) { /* ignore */ } }
      M.guide = g; M.guideBody = gb; M.guideClose = cl;
    }
    M.guide.classList.remove('ac-hide'); M.guideBody.scrollTop = 0;
    try { M.guideClose.focus({ preventScroll: true }); } catch (e3) { /* ignore */ }
  }
  function guideOpen() { return !!(M && M.guide && !M.guide.classList.contains('ac-hide')); }
  function closeGuide() { if (guideOpen()) { M.guide.classList.add('ac-hide'); blurActive(); } }
  function playOnline() {                       // "Play with friends online": the room lobby, already set to the mode picked here
    var cfg = sel.mode === 'spoils' && spoilsOk() ? { mode: 'spoils', teamSize: G.Spoils.teamSize() } : null;
    try { if (cfg && G.Net && G.Net.openLobby) { G.Net.openLobby(cfg); return; } } catch (e) { /* ignore */ }
    showPage('online');
  }
  function showPage(name) {
    var ok = false, i;
    if (name === 'modes') { name = 'play'; setMode('spoils'); }  // the old GAME MODES tab: PLAY with Spoils of War picked
    closeGuide();
    for (i = 0; i < PAGES.length; i++) if (PAGES[i][0] === name) ok = true;
    if (!ok) name = 'play';
    var was = page; page = name;
    if (M && M.binds && M.binds.cap) bindCapture(null);
    if (was !== name && M) { try { G.Audio && G.Audio.play('tab', { vol: 0.5 }); } catch (e) {} }
    if (sel.page !== name) { sel.page = name; savePrefs(); }
    if (!M) return;
    if (name === 'ranks' && G.Ranks && G.Ranks.show) { try { G.Ranks.show(M.pages.ranks); } catch (e) { /* ignore */ } }
    for (i = 0; i < PAGES.length; i++) {
      var id = PAGES[i][0], on = id === name;
      M.tabs[id].classList.toggle('ac-on', on);
      M.tabs[id].setAttribute('aria-selected', on ? 'true' : 'false');
      M.pages[id].classList.toggle('ac-on', on);
      M.pages[id].setAttribute('aria-hidden', on ? 'false' : 'true');
    }
    if (was !== name) {
      try { if (document.activeElement && M.pages[was] && M.pages[was].contains(document.activeElement)) document.activeElement.blur(); } catch (e) { /* ignore */ }
      M.pages[name].scrollTop = 0;
    }
    if (name === 'settings') refreshSettings();
    if (name === 'online') { try { if (G.Net && G.Net.render) G.Net.render(); } catch (e2) { /* ignore */ } }
    refreshNet(); syncFpsTimer();
    if (menuOpen()) startPreview();
  }
  function setClass(c) {
    if (!G.CLASSES || !G.CLASSES[c]) return;
    if (sel.cls !== c) { sel.cls = c; savePrefs(); }
    refreshMenu();
    try { if (G.Net && G.Net.setClass) G.Net.setClass(c); } catch (e) { /* ignore */ }
  }

  function abilityMeta(a, k, free) {
    var parts = [];
    if (a.cost > 0 && !free) parts.push(a.cost + ' ' + k.resource.name);
    parts.push(a.cast > 0 ? a.cast + 's cast' : 'Instant');
    if (a.range > 0) parts.push(a.range <= (G.MELEE || 100) ? 'Melee' : Math.round(a.range / 16) + ' yd');
    if (a.cd > 0) parts.push(a.cd + 's cooldown');
    if (a.offGcd) parts.push('Off GCD');
    return parts.join('  \u00B7  ');
  }

  function refreshMenu() {
    if (!M) return;
    var i, j, k = clsOf(sel.cls);
    var tot = recordOf(0), perBracket = !!(G.profile && G.profile.wins && typeof G.profile.wins === 'object');
    M.recAll.textContent = perBracket ? '' : 'Record  ' + tot.w + ' W \u2013 ' + tot.l + ' L';
    for (i = 0; i < 3; i++) {
      M.brBtns[i].classList.toggle('ac-on', sel.bracket === BRACKETS[i].id);
      M.brRate[i].textContent = ratingOf(BRACKETS[i].id);
      if (perBracket) {
        var rc = recordOf(BRACKETS[i].id);
        M.brRec[i].innerHTML = '<em>' + rc.w + 'W</em> \u2013 <u>' + rc.l + 'L</u>';
      } else M.brRec[i].textContent = 'RATING';
    }
    var nAllies = sel.bracket - 1;
    M.allyHead.firstChild.nodeValue = nAllies > 1 ? 'Your Allies' : 'Your Ally';
    for (i = 0; i < 2; i++) {
      M.allyRows[i].classList.toggle('ac-hide', i >= nAllies);
      for (j = 0; j < M.allyOpts[i].length; j++) M.allyOpts[i][j].el.classList.toggle('ac-on', M.allyOpts[i][j].val === sel.allies[i]);
    }
    M.allyNote.textContent = nAllies === 0 ? 'A duel is fought alone. No allies enter the sand with you.'
      : 'Auto picks an ally that complements your class.';
    for (i = 0; i < 3; i++) M.diffBtns[i].classList.toggle('ac-on', sel.difficulty === DIFFS[i]);
    for (i = 0; i < M.cards.length; i++) M.cards[i].el.classList.toggle('ac-on', M.cards[i].cls === sel.cls);

    var bq = BRACKETS[sel.bracket - 1] || BRACKETS[0], dl = (G.DIFFICULTY && G.DIFFICULTY[sel.difficulty] && G.DIFFICULTY[sel.difficulty].label) || sel.difficulty;
    if (sel.mode === 'spoils' && !spoilsOk()) sel.mode = 'arena';
    var spm = sel.mode === 'spoils', tsz = null;
    if (spm) { try { tsz = G.Spoils.TEAM_SIZES[G.Spoils.teamSize() - 1]; } catch (eS) { tsz = null; } }
    MODES.forEach(function (md) {
      var mb = M.modeBtns[md.id], on = md.id === sel.mode;
      mb.classList.toggle('ac-on', on); mb.setAttribute('aria-checked', on ? 'true' : 'false'); mb.tabIndex = on ? 0 : -1;
      if (md.id === 'spoils') { mb.disabled = !spoilsOk(); mb.title = spoilsOk() ? '' : 'This mode is unavailable right now'; }
    });
    M.arenaTop.style.display = M.arenaBot.style.display = spm ? 'none' : 'contents';
    M.spoilsTop.style.display = M.spoilsBot.style.display = spm ? 'contents' : 'none';
    M.diffHead.firstChild.nodeValue = spm ? 'Bot difficulty' : 'Opposition';
    M.look.classList.toggle('ac-hide', !spm);
    var goTx = spm ? 'DROP IN' : 'ENTER THE ARENA';
    if (M.go.textContent !== goTx) M.go.textContent = goTx;
    var sumKey = sel.mode + bq.tag + k.name + dl + (tsz ? tsz.name : '');
    if (M.sumKey !== sumKey) {
      M.sumKey = sumKey; M.sum.textContent = '';
      var sb1 = el('b', null, M.sum, k.name); sb1.style.color = k.color;
      if (spm) {
        el('span', null, M.sum, '  \u00B7  '); el('b', null, M.sum, modeName('spoils') + (tsz ? ' \u00B7 ' + tsz.name : ''));
        el('span', null, M.sum, '  \u00B7  vs '); el('b', null, M.sum, dl + ' bots');
        el('small', null, M.sum, 'Press Enter or click below to drop in');
      } else {
        el('span', null, M.sum, '  \u00B7  '); el('b', null, M.sum, bq.tag + ' ' + bq.name);
        el('span', null, M.sum, '  \u00B7  vs '); el('b', null, M.sum, dl + ' AI');
        el('small', null, M.sum, 'Press Enter or click below to start');
      }
    }
    var names = (G.MAP_ORDER || []).map(function (id) { return G.MAPS && G.MAPS[id] && G.MAPS[id].name; }).filter(Boolean);
    var mk = names.join('|');
    if (M.mapKey !== mk) {
      M.mapKey = mk;
      M.mapNote.textContent = '';
      el('span', null, M.mapNote, names.length > 1 ? 'The arena is picked at random each match: ' : (names.length ? 'Arena: ' : 'The arena is picked at random each match.'));
      names.forEach(function (n, x) { if (x) el('span', null, M.mapNote, x === names.length - 1 ? ' or ' : ', '); el('b', null, M.mapNote, n); });
      if (names.length) el('span', null, M.mapNote, '.');
    }

    if (M.shownCls !== sel.cls) {
      M.shownCls = sel.cls;
      ['play', 'classes'].forEach(function (key) {
        var st = M.stages[key];
        st.el.style.setProperty('--cc', k.color);
        st.name.textContent = k.name;
        st.role.textContent = k.role + '  \u00B7  ' + k.armor;
        st.blurb.textContent = k.blurb;
        if (!st.stats) return;
        st.stats.textContent = '';
        var c1 = el('div', 'ac-chip', st.stats); el('span', null, c1, 'Health'); el('b', null, c1, fmt(k.hp));
        var c2 = el('div', 'ac-chip', st.stats);
        var dot = el('i', null, c2); dot.style.background = k.resource.color; dot.style.color = k.resource.color;
        el('span', null, c2, 'Resource'); el('b', null, c2, k.resource.name);
      });
      M.playThis.textContent = 'Play as ' + k.name;
      M.abHint.textContent = 'Six class abilities + Unbound';
      M.abList.textContent = '';
      abilitiesFor(sel.cls).forEach(function (id, idx) {
        var a = abOf(id) || { name: id, cost: 0, cast: 0, range: 0, cd: 0, desc: '' };
        var row = el('div', 'ac-abr' + (id === 'unbound' ? ' ac-ub' : ''), M.abList);
        var ic = el('div', 'ac-abr-ico', row); setIcon(ic, id, 64);
        el('span', null, ic, keyFor(idx));
        var tx = el('div', null, row); tx.style.minWidth = '0';
        var tp = el('div', 'ac-abr-top', tx);
        el('div', 'ac-abr-name', tp, a.name);
        el('div', 'ac-abr-meta', tp, abilityMeta(a, k));
        var d = String(a.desc || ''), mm = /^([\s\S]*?)\s*\[([^\]]+)\]\s*$/.exec(d);   // "Text. [exact numbers]" -> numbers on their own line
        el('div', 'ac-abr-desc', tx, mm ? mm[1] : d);
        if (mm) el('div', 'ac-abr-num', tx, mm[2]);
      });
      M.abList.scrollTop = 0;
      prevState.t0 = performance.now() / 1000;
    }
  }

  function resolveAllies() {
    var n = sel.bracket - 1, i, out = [], order = G.CLASS_ORDER || [];
    if (n <= 0) return null;
    var allAuto = true;
    for (i = 0; i < n; i++) if (sel.allies[i] !== 'auto') allAuto = false;
    if (allAuto) return null;
    var used = [sel.cls];
    for (i = 0; i < n; i++) if (sel.allies[i] !== 'auto') used.push(sel.allies[i]);
    for (i = 0; i < n; i++) {
      var c = sel.allies[i];
      if (c === 'auto') {
        if (used.indexOf('lightwarden') < 0 && G.CLASSES.lightwarden) c = 'lightwarden';
        else {
          var pool = order.filter(function (x) { return used.indexOf(x) < 0; });
          c = pool.length ? pool[Math.floor(Math.random() * pool.length)] : order[0];
        }
        used.push(c);
      }
      out.push(c);
    }
    return out;
  }

  function startMatch() {
    blurActive();                                              // never keep keyboard focus on a menu control
    try { if (G.Audio && G.Audio.init) G.Audio.init(); } catch (e) { /* ignore */ }
    if (sel.muted) { try { if (G.Audio && G.Audio.setMuted) G.Audio.setMuted(true); } catch (e2) { /* ignore */ } }
    sfx('start');
    savePrefs();
    var cfg = { bracket: sel.bracket, cls: sel.cls, difficulty: sel.difficulty, allies: resolveAllies(), enemies: null };
    if (G.startMatch) G.startMatch(cfg);
  }
  function startSpoils() {
    blurActive();
    try { if (G.Audio && G.Audio.init) G.Audio.init(); } catch (e) { /* ignore */ }
    if (sel.muted) { try { if (G.Audio && G.Audio.setMuted) G.Audio.setMuted(true); } catch (e2) { /* ignore */ } }
    sfx('start');
    savePrefs();
    if (G.Spoils.start) G.Spoils.start(spoilsApi());
    else if (G.startMatch) G.startMatch({ mode: 'spoils', teamSize: G.Spoils.teamSize(), cls: sel.cls, difficulty: sel.difficulty });
  }
  function startSelected() {                    // the big button and Enter on PLAY: start whichever mode is picked
    if (sel.mode === 'spoils' && spoilsOk()) startSpoils(); else startMatch();
  }

  /* ---- animated class preview ---- */
  var prevState = { raf: 0, t0: 0, broken: false };
  var prevUnit = { id: -1, team: 0, cls: 'vanguard', name: '', isPlayer: true, x: 0, y: 0, vx: 0, vy: 0, dir: 1, aim: 0, alive: true,
    hp: 1, maxHp: 1, res: 0, maxRes: 100, absorb: 0, anim: 'idle', animT: 0, attackDur: 0.45, cast: null, gcd: 0, gcdMax: 1,
    cds: {}, auras: [], ccs: { stun: false, incap: false, fear: false, root: false, silence: false, slow: 1 }, stealth: false,
    target: null, friend: null, flash: 0, selected: false, hover: false, scale: 4.5, deadT: 0, move: { x: 0, y: 0 },
    stats: { dmg: 0, heal: 0, cc: 0, kills: 0 }, dr: { stun: { n: 0, t: 0 }, incap: { n: 0, t: 0 }, root: { n: 0, t: 0 } } };
  var prevCast = { ab: null, t: 0, dur: 1.6, target: null };
  var PREV_SEQ = [['idle', 3.2], ['attack', 2.4], ['cast', 2.6], ['run', 3.0]];
  var PREV_TOTAL = 11.2;

  function curStage() { return M && M.stages ? (M.stages[page] || null) : null; }   // only PLAY and CLASSES show the preview
  function sizePreview() {
    var st = curStage();
    if (!st) return;
    var r = st.el.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.max(2, Math.round(r.width * dpr)), h = Math.max(2, Math.round(r.height * dpr));
    if (w !== st.w || h !== st.h) { st.canvas.width = st.w = w; st.canvas.height = st.h = h; }
  }
  function drawSilhouette(ctx, u, t) {
    var k = clsOf(u.cls), s = u.scale, bob = Math.sin(t * 2) * 1.2 * s;
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,.4)';
    ctx.beginPath(); ctx.ellipse(0, 0, 26 * s, 8 * s, 0, 0, 6.2832); ctx.fill();
    var g = ctx.createLinearGradient(0, -84 * s, 0, 0);
    g.addColorStop(0, k.color); g.addColorStop(1, '#15131a');
    ctx.fillStyle = g; ctx.strokeStyle = k.accent || '#fff'; ctx.lineWidth = 1.2 * s;
    ctx.beginPath();
    ctx.moveTo(-15 * s, 0); ctx.lineTo(-19 * s, -52 * s + bob); ctx.quadraticCurveTo(0, -66 * s + bob, 19 * s, -52 * s + bob); ctx.lineTo(15 * s, 0);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, -70 * s + bob, 11 * s, 0, 6.2832); ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  function previewFrame() {
    prevState.raf = 0;
    if (!menuEl || menuEl.classList.contains('ac-hide')) return;
    var st = curStage();
    if (!st) return;                                           // restarted by showPage when a page with a preview opens
    prevState.raf = window.requestAnimationFrame(previewFrame);
    var cv = st.canvas, w = st.w, h = st.h;
    if (w < 8 || h < 8) { sizePreview(); return; }
    var ctx = cv.getContext('2d'), t = performance.now() / 1000;
    var lt = (t - prevState.t0) % PREV_TOTAL, i = 0, u = prevUnit, k = clsOf(sel.cls);
    while (i < PREV_SEQ.length - 1 && lt >= PREV_SEQ[i][1]) { lt -= PREV_SEQ[i][1]; i++; }
    var mode = PREV_SEQ[i][0];
    u.cls = sel.cls; u.vx = 0; u.vy = 0; u.cast = null; u.anim = mode; u.animT = lt; u.flash = 0;
    if (mode === 'attack') { var at = lt % 1.2; if (at < 0.45) { u.animT = at; } else { u.anim = 'idle'; u.animT = at - 0.45; } }
    else if (mode === 'cast') {
      var cab = null, abs = k.abilities || [];
      for (var j = 0; j < abs.length; j++) { var a = abOf(abs[j]); if (a && a.cast > 0) { cab = abs[j]; break; } }
      prevCast.ab = cab || abs[0] || null; prevCast.dur = 2.6; prevCast.t = lt; u.cast = prevCast;
    } else if (mode === 'run') { u.vx = k.speed || 230; }

    // fit: the character (84 * 4.5 = 378 units tall) takes ~64% of the canvas height, feet at 83%
    var sc = Math.min(h / 640, w / 520);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.setTransform(sc, 0, 0, sc, w / 2, h * 0.83);
    ctx.save();                                                // dais under the feet
    var rg = ctx.createRadialGradient(0, 0, 10, 0, 0, 230);
    rg.addColorStop(0, 'rgba(255,255,255,.16)'); rg.addColorStop(0.5, 'rgba(255,255,255,.05)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.scale(1, 0.3); ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(0, 0, 230, 0, 6.2832); ctx.fill();
    ctx.strokeStyle = k.color; ctx.globalAlpha = 0.5; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, 168, 0, 6.2832); ctx.stroke();
    ctx.globalAlpha = 0.25; ctx.lineWidth = 2; ctx.setLineDash([10, 14]); ctx.lineDashOffset = -t * 14;
    ctx.beginPath(); ctx.arc(0, 0, 196, 0, 6.2832); ctx.stroke();
    ctx.restore();
    var ok = false;
    if (!prevState.broken && G.Chars && G.Chars.draw) {
      try { ctx.save(); G.Chars.draw(ctx, u, t, { alpha: 1 }); ctx.restore(); ok = true; }
      catch (e) { ctx.restore(); prevState.broken = true; if (window.console) console.warn('[UI] G.Chars.draw failed in preview:', e); }
    }
    if (!ok) drawSilhouette(ctx, u, t);
  }
  function startPreview() {
    sizePreview();
    if (!prevState.raf) prevState.raf = window.requestAnimationFrame(previewFrame);
  }

  /* ================================================================== HUD */
  function buildBar(parent, extra, foe) {
    var b = el('div', 'ac-bar' + (extra ? ' ' + extra : ''), parent);
    return { el: b, fill: node(el('div', 'ac-fill' + (foe ? ' ac-foe' : ''), b)), abs: null, txt: null, low: node(b) };
  }
  function buildCast(parent) {
    var c = el('div', 'ac-castbar', parent);
    var f = el('div', 'ac-castfill', c);
    var tx = el('div', 'ac-casttxt', c);
    return { on: node(c), fill: node(f), name: node(el('span', null, tx)), time: node(el('span', null, tx)) };
  }
  function buildAuras(parent, n) {
    var arr = [];
    for (var i = 0; i < n; i++) {
      var a = el('div', 'ac-au ac-hide', parent);
      arr.push({ el: a, show: false, id: null, kind: null, t: node(el('b', null, a)) });
    }
    return arr;
  }
  function updAuras(slots, u) {
    var as = u ? u.auras : null, n = as ? Math.min(as.length, slots.length) : 0, i, s, a, k;
    for (i = 0; i < slots.length; i++) {
      s = slots[i];
      if (i < n) {
        a = as[i];
        if (s.id !== a.id) { s.id = a.id; s.el.style.backgroundImage = 'url(' + icon(a.icon || a.id, 48) + ')'; }
        if (s.kind !== a.kind) { s.kind = a.kind; s.el.classList.toggle('ac-deb', a.kind === 'debuff'); }
        k = timeKey(a.t);
        if (s.t.v !== k) { s.t.v = k; s.t.el.textContent = timeStr(k); }
        if (!s.show) { s.show = true; s.el.classList.remove('ac-hide'); }
      } else if (s.show) { s.show = false; s.el.classList.add('ac-hide'); }
    }
  }
  function updCast(c, u) {
    var cast = u && u.alive ? u.cast : null;
    if (!cast) { sClass(c.on, 'ac-on', false); return; }
    var a = abOf(cast.ab);
    sClass(c.on, 'ac-on', true);
    sScale(c.fill, cast.dur > 0 ? cast.t / cast.dur : 1);
    sText(c.name, a ? a.name : String(cast.ab));
    var k = Math.ceil(Math.max(0, cast.dur - cast.t) * 10);
    if (c.time.v !== k) { c.time.v = k; c.time.el.textContent = (k / 10).toFixed(1); }
  }
  function drawPortrait(cv, cls) {
    var ctx = cv.getContext('2d'), ok = false;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
    if (G.Chars && G.Chars.drawPortrait) {
      try { ctx.save(); G.Chars.drawPortrait(ctx, cls, 0, 0, cv.width, 0); ctx.restore(); ok = true; } catch (e) { ctx.restore(); ok = false; }
    }
    if (!ok) {
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height);
      var img = new Image();
      img.onload = function () { ctx.drawImage(img, 0, 0, cv.width, cv.height); };
      img.src = icon('cls:' + cls, 128);
    }
  }

  function buildUnitFrame(side, sp) {
    var f = { unit: undefined, cls: null };
    var w = el('div', 'ac-uf ac-uf-' + side, hudEl);
    f.wrap = node(w);
    f.auras = buildAuras(el('div', 'ac-uf-auras', w), 9);
    if (side === 't') f.cast = buildCast(w);
    var main = el('div', 'ac-panel ac-uf-main', w);
    f.port = el('div', 'ac-uf-port', main);
    f.cv = el('canvas', null, f.port); f.cv.width = f.cv.height = 128;
    var body = el('div', 'ac-uf-body', main);
    var top = el('div', 'ac-uf-top', body);
    f.name = node(el('div', 'ac-uf-name', top));
    f.clsEl = el('div', 'ac-uf-cls', top); f.clsTxt = node(f.clsEl);
    f.hp = buildBar(body);
    f.hp.abs = node(el('div', 'ac-abs', f.hp.el));
    el('div', 'ac-gloss', f.hp.el);
    f.hp.txt = node(el('div', 'ac-bartxt', f.hp.el));
    f.res = buildBar(body, 'ac-res');
    el('div', 'ac-gloss', f.res.el);
    f.res.txt = node(el('div', 'ac-bartxt', f.res.el));
    f.foe = node(f.hp.fill.el);
    f.hpKey = -1; f.resKey = -1;
    if (sp) {
      f.sp = true; f.lvlKey = null;
      if (side === 'p') { var xp = el('div', 'ac-xp', w); xp.title = 'Experience'; f.xp = node(el('i', null, xp)); }
    }
    return f;
  }
  function bindUnitFrame(f, u) {
    f.unit = u;
    if (!u) { sClass(f.wrap, 'ac-off', true); return; }
    sClass(f.wrap, 'ac-off', false);
    var k = clsOf(u.cls);
    sText(f.name, u.name || k.name);
    if (f.sp) { f.lvlKey = null; f.clsEl.style.color = u.isMob ? (u.elite ? '#ffd76a' : '#cfc3a6') : '#e6c574'; }
    else { sText(f.clsTxt, k.name); f.clsEl.style.color = k.color; }
    f.port.style.setProperty('--tc', TEAM[u.team] || (f.sp ? (u.isMob ? '#b9a888' : '#ff5a4a') : '#c9a24a'));
    sClass(f.foe, 'ac-foe', u.team !== 0);
    f.res.fill.el.style.background = k.resource.color;
    f.res.el.style.display = u.free ? 'none' : '';      // Spoils of War: nothing costs a resource, so no resource bar
    if (f.cls !== u.cls) { f.cls = u.cls; drawPortrait(f.cv, u.cls); }
    f.hpKey = -1; f.resKey = -1;
  }
  function updUnitFrame(f, u) {
    if (f.unit !== u) bindUnitFrame(f, u);
    if (!u) return;
    var mh = u.maxHp || 1, hp = u.alive ? u.hp : 0, hf = hp / mh, ab = u.alive ? (u.absorb || 0) : 0;
    sScale(f.hp.fill, hf);
    sAbsorb(f.hp.abs, hf, ab / mh);
    sClass(f.hp.low, 'ac-low', u.alive && hf < 0.25);
    var hk = Math.round(hp) * 100000 + Math.round(ab);
    if (f.hpKey !== hk) {
      f.hpKey = hk;
      f.hp.txt.el.textContent = u.alive ? fmt(hp) + ' / ' + fmt(mh) + (ab > 0 ? '  (+' + fmt(ab) + ')' : '') : 'DEAD';
    }
    var mr = u.maxRes || 100, r = Math.round(u.res || 0);
    sScale(f.res.fill, (u.res || 0) / mr);
    if (f.resKey !== r) { f.resKey = r; f.res.txt.el.textContent = r + ' ' + clsOf(u.cls).resource.name; }
    updAuras(f.auras, u);
    if (f.cast) updCast(f.cast, u);
    if (f.sp) {
      var lk = u.isMob ? (u.elite ? -2 : -1) : (u.level || 1);
      if (f.lvlKey !== lk) { f.lvlKey = lk; sText(f.clsTxt, lk === -2 ? 'Elite creature' : lk === -1 ? 'Creature' : 'Level ' + lk); }
      if (f.xp) {
        var need = G.Spoils && G.Spoils.xpFor ? G.Spoils.xpFor(u.level || 1) : 0, maxL = (G.Spoils && G.Spoils.MAX_LEVEL) || 10;
        sScale(f.xp, (u.level || 1) >= maxL ? 1 : need > 0 ? (u.xp || 0) / need : 0);
      }
    }
  }

  function buildSmallFrame(parent, u, idx, enemy) {
    var k = clsOf(u.cls);
    var e = el('div', 'ac-panel ac-pf' + (enemy ? ' ac-ef' : ''), parent);
    var f = { unit: u, el: e, sel: node(e), dead: node(e), unseen: node(e), enemy: enemy, hpKey: -1 };
    if (!enemy) el('div', 'ac-pf-key', e, 'F' + (idx + 1));
    var crest = el('div', 'ac-pf-crest', e); setIcon(crest, 'cls:' + u.cls, 64);
    crest.title = k.name;
    if (enemy) el('div', 'ac-pf-q', crest, '?');
    var body = el('div', 'ac-pf-body', e);
    var nm = el('div', 'ac-pf-name', body);
    var n1 = el('span', null, nm, u.name || k.name); n1.style.color = enemy ? '#ffd9d3' : (u.isPlayer ? '#fff1c2' : '#dcecff');
    f.nameN = node(n1); f.nameN.v = n1.textContent;
    f.pct = node(el('span', null, nm));
    f.hp = buildBar(body, null, enemy);
    f.hp.abs = node(el('div', 'ac-abs', f.hp.el));
    el('div', 'ac-gloss', f.hp.el);
    el('div', 'ac-deadtxt', f.hp.el, 'DEAD');
    f.res = buildBar(body, 'ac-res');
    f.res.fill.el.style.background = k.resource.color;
    if (u.free) f.res.el.style.display = 'none';
    if (enemy) {
      f.cast = buildCast(body);
      var trk = el('div', 'ac-trk', e); setIcon(trk, 'unbound', 48);
      trk.title = 'Unbound (crowd-control break)';
      f.trk = node(trk); f.trkT = node(el('b', null, trk));
    }
    var cc = el('div', 'ac-cc', e);
    f.cc = node(cc); f.ccIco = node(cc); f.ccT = node(el('b', null, cc));
    e.addEventListener('click', function () {
      if (G.Input && G.Input.setTarget) G.Input.setTarget(f.unit);
      sfx('click');
    });
    return f;
  }
  function updSmallFrame(f, p) {
    var u = f.unit, mh = u.maxHp || 1, alive = !!u.alive;
    var seen = !f.enemy || !alive || isVisible(p, u);
    sClass(f.dead, 'ac-dead', !alive);
    sClass(f.unseen, 'ac-unseen', !seen);
    sClass(f.sel, 'ac-sel', alive && (f.enemy ? p.target === u : p.friend === u));
    if (!seen) {
      sText(f.pct, '');
      f.hpKey = -1;
      sText(f.nameN, 'Unseen');
      if (f.cast) sClass(f.cast.on, 'ac-on', false);
      sClass(f.cc, 'ac-on', false);
    } else {
      sText(f.nameN, u.name || clsOf(u.cls).name);
      var hp = alive ? u.hp : 0, hf = hp / mh;
      sScale(f.hp.fill, hf);
      sAbsorb(f.hp.abs, hf, alive ? (u.absorb || 0) / mh : 0);
      sClass(f.hp.low, 'ac-low', alive && hf < 0.25);
      var pc = alive ? Math.ceil(hf * 100) : 0;
      if (f.hpKey !== pc) { f.hpKey = pc; sText(f.pct, alive ? pc + '%' : ''); }
      sScale(f.res.fill, alive ? (u.res || 0) / (u.maxRes || 100) : 0);
      if (f.cast) updCast(f.cast, u);
      var a = alive ? ccAura(u) : null;
      if (a) {
        sClass(f.cc, 'ac-on', true);
        sBg(f.ccIco, icon(a.icon || a.id, 48));
        var k = timeKey(a.t);
        if (f.ccT.v !== k) { f.ccT.v = k; f.ccT.el.textContent = timeStr(k); }
      } else sClass(f.cc, 'ac-on', false);
    }
    if (f.trk) {
      var cd = alive ? cdLeft(u, 'unbound') : 0, ck = Math.ceil(cd);
      sClass(f.trk, 'ac-cd', cd > 0 || !alive);
      if (f.trkT.v !== ck) { f.trkT.v = ck; f.trkT.el.textContent = ck > 0 ? '' + ck : ''; }
    }
  }

  function buildSlot(parent, id, i) {
    var a = abOf(id) || { name: id, cd: 0 };
    var sp = !!(H && H.sp), pl = H && H.player, empty = sp && (id === 'empty_slot' || !!a.empty);
    var ti = null, rank = 1;
    if (sp && !empty) {
      try { ti = G.Spoils && G.Spoils.tierInfo ? G.Spoils.tierInfo(id) : null; } catch (e0) { ti = null; }
      rank = (pl && pl.ranks && pl.ranks[id]) || 1;
    }
    var e = el('div', 'ac-slot' + (id === 'unbound' ? ' ac-ubs' : '') + (empty ? ' ac-empty' : '') + (ti ? ' ac-tier' : ''), parent);
    if (!empty) setIcon(e, id, 64);
    if (ti) e.style.setProperty('--rc', ti.color);
    var s = { id: id, ab: a, base: e.className, el: e, state: node(e), empty: empty, tier: ti, rank: rank, tot: a.cd || 0 };
    if (pl && pl.free) { var mcd = a.cast > 0 ? 4 : 3; if (s.tot < mcd) s.tot = mcd; }   // the engine gives every ability a minimum cooldown when abilities are free
    s.state.v = s.base;
    el('div', 'ac-slot-tint', e);
    var cd = el('div', 'ac-slot-cd', e);
    s.cdEl = cd; s.cdOn = node(cd); s.cdG = node(cd); s.cdA = -1;
    s.num = node(el('div', 'ac-slot-n', e));
    s.kEl = el('div', 'ac-slot-k', e, keyFor(i));
    s.q = node(el('div', 'ac-slot-q', e));
    s.flashEl = el('div', 'ac-slot-fl', e); s.flashAlt = false;
    if (rank > 1) el('div', 'ac-slot-r', e, rank >= 3 ? 'III' : 'II');
    e.addEventListener('click', function (ev) {
      ev.stopPropagation();
      if (performance.now() < dndBlock) return;                // this click is the tail of a drag: never use the ability
      if (PICK >= 0) { dndPickDrop(i); return; }                // a slot is picked up (right-click): this click chooses where it goes
      if (s.empty) return;
      if (G.Input && G.Input.useSlot) G.Input.useSlot(i); else flashSlot(i);
    });
    if (sp) {                                                   // Spoils of War: the seven loadout slots can be rearranged
      e.addEventListener('pointerdown', function (ev) { ev.stopPropagation(); dndDown(ev, i, s); });
      e.addEventListener('contextmenu', function (ev) { ev.preventDefault(); ev.stopPropagation(); dndPick(i, s); });
    }
    e.addEventListener('mouseenter', function () { if (!DR || !DR.on) showTip(i); });
    e.addEventListener('mouseleave', function () { hideTip(); });
    return s;
  }
  function flashSlot(i) {
    if (!H || !H.slots[i]) return;
    var s = H.slots[i];
    s.flashAlt = !s.flashAlt;
    s.flashEl.className = 'ac-slot-fl ' + (s.flashAlt ? 'ac-a' : 'ac-b');
  }
  function showTip(i) {
    if (!H) return;
    var s = H.slots[i];
    if (!s) return;
    var a = s.ab, k = clsOf(H.player.cls), tip = H.tip;
    tip.textContent = '';
    var n = el('div', 'ac-tip-n', tip, s.empty ? 'Empty slot' : (a.name || s.id));
    el('span', null, n, keyFor(i));
    if (s.empty) {
      el('div', 'ac-tip-d', tip, 'Nothing here yet. Defeat creatures or open chests, then walk over the glowing orb they drop to put an ability on this key.');
    } else {
      if (s.tier) {
        var tl = el('div', 'ac-tip-t', tip, s.tier.name + (s.rank > 1 ? '  \u00B7  Rank ' + s.rank + ' (+' + Math.round(((G.Spoils && G.Spoils.RANK_BONUS) || 0.15) * 100 * (s.rank - 1)) + '% damage and healing)' : '  \u00B7  Rank 1'));
        tl.style.color = s.tier.color;
      }
      el('div', 'ac-tip-m', tip, abilityMeta({ cost: H.player.free ? 0 : (a.cost || 0), cast: a.cast || 0, range: a.range || 0, cd: H.sp ? s.tot : (a.cd || 0), offGcd: a.offGcd }, k));
      el('div', 'ac-tip-d', tip, a.desc || '');
      if (H.sp && i < DND_N) el('div', 'ac-tip-x', tip, 'Drag to another slot to rearrange, or drag it off the bar to drop it (right-click, then click a slot, also works)');
    }
    tip.classList.add('ac-on');
    var bar = H.bar, left = s.el.offsetLeft + s.el.offsetWidth / 2 - tip.offsetWidth / 2;
    left = Math.max(0, Math.min(bar.offsetWidth - tip.offsetWidth, left));
    tip.style.left = left + 'px';
  }
  function hideTip() { if (H && H.tip) H.tip.classList.remove('ac-on'); }

  /* ---------------- hotbar rearranging (Spoils of War) ----------------
     Drag one of the seven loadout slots onto another to swap them, or right-click a slot to pick it up and click where it goes.
     A press that never moves 8px stays an ordinary click. Nothing here runs per frame: rects are measured once per drag. */
  var DND_N = 7, DR = null, PICK = -1, dndBlock = 0, dndWired = false;
  function dndMark(i, v) { var s = H && H.slots[i]; if (s) { if (v) s.el.setAttribute('data-dnd', v); else s.el.removeAttribute('data-dnd'); } }
  function dndBarMark(v) { if (H && H.bar) { if (v) H.bar.setAttribute('data-dnd', v); else H.bar.removeAttribute('data-dnd'); } }
  function dndSwap(a, b) {
    var ok = false;
    try { ok = !!(G.Input && G.Input.swapSlots && G.Input.swapSlots(a, b)); } catch (e) { ok = false; }
    if (ok) { sfx('click'); if (H && H.player && H.loadVer !== H.player.loadVer) buildSlots(H.player); }
    else sfx('error');
    return ok;
  }
  function dndDown(ev, i, s) {
    if (!H || !H.sp || ev.button !== 0 || i >= DND_N || s.empty || PICK >= 0 || DR) return;
    if (ev.isPrimary === false) return;
    dndWire();
    DR = { from: i, pid: ev.pointerId, sx: ev.clientX, sy: ev.clientY, on: false, over: -1, ghost: null, rects: null, h: H };
  }
  function dndStart(ev) {
    var i, r, s = H.slots[DR.from];
    DR.on = true; DR.rects = [];
    for (i = 0; i < DND_N && i < H.slots.length; i++) { r = H.slots[i].el.getBoundingClientRect(); DR.rects.push({ l: r.left, t: r.top, r: r.right, b: r.bottom }); }
    hideTip();
    var g = el('div', 'ac-dragghost', hudEl);
    g.style.backgroundImage = s.el.style.backgroundImage;
    if (s.tier) g.style.boxShadow = '0 0 0 2px ' + s.tier.color + ',0 .5em 1.2em rgba(0,0,0,.7)';
    DR.ghost = g;
    dndMark(DR.from, 'src'); dndBarMark('drag');
  }
  function dndMove(ev) {
    if (!DR || ev.pointerId !== DR.pid) return;
    if (DR.h !== H) { dndCancel(); return; }
    if (!DR.on) {
      var dx = ev.clientX - DR.sx, dy = ev.clientY - DR.sy;
      if (dx * dx + dy * dy < 64) return;
      if (ev.buttons === 0) { DR = null; return; }               // the button was let go somewhere we could not see
      dndStart(ev);
    }
    ev.stopPropagation();
    DR.ghost.style.transform = 'translate(' + ev.clientX + 'px,' + ev.clientY + 'px)';
    var i, r, over = -1, pad = 6;
    for (i = 0; i < DR.rects.length; i++) { r = DR.rects[i]; if (ev.clientX >= r.l - pad && ev.clientX <= r.r + pad && ev.clientY >= r.t - pad * 3 && ev.clientY <= r.b + pad * 3) { over = i; break; } }
    if (over === DR.from) over = -1;
    if (over !== DR.over) {
      if (DR.over >= 0) dndMark(DR.over, null);
      DR.over = over;
      if (over >= 0) dndMark(over, 'over');
    }
  }
  function dndUp(ev) {
    if (!DR || ev.pointerId !== DR.pid) return;
    if (!DR.on) { DR = null; return; }                           // never moved: let the click through
    ev.stopPropagation();
    var from = DR.from, to = DR.over, same = DR.h === H, off = false, br;
    try { br = H && H.bar && H.bar.getBoundingClientRect(); off = !!br && to < 0 && (ev.clientY < br.top - 40 || ev.clientX < br.left - 60 || ev.clientX > br.right + 60); } catch (e) { off = false; }
    dndBlock = performance.now() + 350;
    dndCancel();
    if (same && to >= 0 && to !== from) dndSwap(from, to);
    else if (same && off) {            // dragged well clear of the bar: throw the ability away
      var okd = false; try { okd = !!(G.Input && G.Input.dropSlot && G.Input.dropSlot(from)); } catch (e2) { okd = false; }
      sfx(okd ? 'click' : 'error'); if (okd && H && H.player) buildSlots(H.player);
    }
  }
  function dndPick(i, s) {                                        // right-click: pick a slot up / put it back
    if (!H || !H.sp || DR) return;
    if (PICK >= 0) { dndCancel(); return; }
    if (i >= DND_N || s.empty) return;
    dndWire();
    PICK = i; hideTip(); sfx('click');
    dndMark(i, 'pick'); dndBarMark('pick');
  }
  function dndPickDrop(i) {                                       // left-click while a slot is picked up
    var from = PICK;
    dndCancel();
    if (i < DND_N && i !== from) dndSwap(from, i);
  }
  function dndCancel() {
    var i;
    if (DR) {
      if (DR.ghost && DR.ghost.parentNode) DR.ghost.parentNode.removeChild(DR.ghost);
      if (DR.on) dndBlock = Math.max(dndBlock, performance.now() + 350);
      DR = null;
    }
    PICK = -1;
    if (H) { for (i = 0; i < H.slots.length; i++) H.slots[i].el.removeAttribute('data-dnd'); dndBarMark(null); }
  }
  function dndWire() {                                            // window listeners, added once, the first time a slot is pressed
    if (dndWired) return;
    dndWired = true;
    window.addEventListener('pointermove', dndMove, true);
    window.addEventListener('pointerup', dndUp, true);
    window.addEventListener('pointercancel', function (ev) { if (DR && ev.pointerId === DR.pid) dndCancel(); }, true);
    window.addEventListener('blur', function () { if (DR) dndCancel(); });
    document.addEventListener('mouseleave', function () { if (DR) dndCancel(); });
    document.addEventListener('visibilitychange', function () { if (DR || PICK >= 0) dndCancel(); });
  }
  function atkHint(hasTarget) {
    var k = actKey('attack');
    if (!hasKey(k)) return hasTarget ? 'AUTO-ATTACK OFF \u00B7 RIGHT-CLICK AN ENEMY' : 'AUTO-ATTACK OFF';
    return hasTarget ? 'AUTO-ATTACK OFF \u00B7 PRESS ' + k.toUpperCase() + ' OR RIGHT-CLICK' : 'AUTO-ATTACK OFF \u00B7 ' + k.toUpperCase();
  }
  function hudKeyTexts() {                                        // (re)write every HUD text that names a key; called on build and when bindings change
    if (!H) return;
    var i, k = actKey('attack'), has = hasKey(k);
    for (i = 0; i < H.slots.length; i++) if (H.slots[i].kEl) H.slots[i].kEl.textContent = keyFor(i);
    if (H.hint) H.hint.el.textContent = 'Right-click a creature' + (has ? ' (or press ' + k + ')' : '') + ' to attack it. Defeat creatures or open chests, then walk over the glowing orbs to gain abilities';
    if (H.auto) { H.auto.el.title = 'Auto-attack. Starts when you right-click an enemy' + (has ? ', press ' + k + ',' : '') + ' or use an attack on your target.'; H.auto.hOn = atkHint(true); H.auto.hOff = atkHint(false); }
  }

  function buildHud(state) {
    hudEl.textContent = '';
    var p = state.player, i, u;
    H = { state: state, player: p, nUnits: state.units.length, frame: 0, prevPhase: state.phase, fightT: 0, slots: [],
      party: [], foes: [], pips: [[], []], annQ: [], annBusy: false, annAlt: false, errAlt: false, errAt: -1e9,
      pressT: p.pressed ? p.pressed.t : null };
    var sp = state.mode === 'spoils';
    H.sp = sp;
    if (hudEl && hudEl.classList) hudEl.classList.toggle('ac-sp', sp);

    /* top centre */
    var top = el('div', 'ac-top', hudEl);
    var tm = el('div', 'ac-panel ac-top-main', top);
    var p0 = el('div', 'ac-pipset', tm);
    H.timer = node(el('div', 'ac-timer', tm, '00:00'));
    var p1 = el('div', 'ac-pipset', tm);
    for (i = 0; i < state.units.length; i++) {
      u = state.units[i];
      if (sp && u.team !== 0) continue;                        // spoils: only your own team gets pips
      var pip = el('div', 'ac-pip', u.team === 0 ? p0 : p1);
      pip.style.setProperty('--pc', TEAM[u.team] || '#888');
      H.pips[u.team === 0 ? 0 : 1].push(node(pip));
    }
    var sub = el('div', 'ac-top-sub', top);
    var br = BRACKETS[(state.bracket || 1) - 1] || BRACKETS[0];
    if (sp) {
      p1.className = 'ac-pipset ac-left';
      H.left = node(el('b', null, p1)); H.leftL = node(el('span', null, p1)); H.leftK = -1;
      el('span', null, sub, (G.Spoils && G.Spoils.NAME) || 'Spoils of War');
      var stEl = el('span', 'ac-storm', sub);
      H.storm = node(stEl); H.stormC = node(stEl); H.stormK = null;
      H.stormW = node(el('div', 'ac-stormw', hudEl));
      H.inStorm = node(hudEl); hudEl.classList.remove('ac-instorm');
      el('b', null, H.stormW.el, 'YOU ARE IN THE ASHSTORM');
      el('span', null, H.stormW.el, 'get back inside the ring');
    } else el('span', null, sub, br.tag + ' ' + br.name);
    var damp = el('div', 'ac-damp', sub);
    damp.title = 'Dampening: healing and absorbs are reduced';
    setIcon(el('i', null, damp), 'dampening', 32);
    H.damp = node(damp); H.dampT = node(el('span', null, damp));
    H.alive = [-1, -1];

    /* corner */
    var corner = el('div', 'ac-corner', hudEl);
    makeMuteBtn(corner);
    var leave = el('button', 'ac-btn', corner, 'Leave match'); leave.type = 'button';
    leave.addEventListener('click', function () { leave.blur(); sfx('click'); if (G.toMenu) G.toMenu(); else showMenu(); });

    /* party + arena frames */
    var party = el('div', 'ac-party', hudEl), arena = el('div', 'ac-arena', hudEl), pi = 0, ei = 0;
    for (i = 0; i < state.units.length; i++) {
      u = state.units[i];
      if (u.team === 0) H.party.push(buildSmallFrame(party, u, pi++, false));
      else if (sp) continue;                                   // spoils: far too many hostiles for frames; the target frame covers it
      else H.foes.push(buildSmallFrame(arena, u, ei++, true));
    }

    /* centre messages */
    var prep = el('div', 'ac-prep', hudEl);
    el('div', 'ac-prep-l', prep, sp ? 'Dropping in\u2026' : 'The gates open in\u2026');
    H.prep = node(prep); H.prepN = node(el('div', 'ac-prep-n', prep)); H.prepAlt = false;
    if (sp) el('div', 'ac-prep-h', prep, 'Steer with WASD. Defeat creatures, open chests, walk over what they drop.');
    else {                                                  // arena: name the map, and say what is special about it
      var mp = G.map || {};
      if (mp.name) el('div', 'ac-prep-m', prep, mp.name);
      if (mp.blurb) el('div', 'ac-prep-h', prep, mp.blurb);
    }
    H.fight = node(el('div', 'ac-fight', hudEl, 'FIGHT!'));
    H.annEl = el('div', 'ac-ann', hudEl);
    var ccw = el('div', 'ac-ccw', hudEl);
    H.ccw = node(ccw); H.ccwIco = node(el('div', 'ac-ccw-ico', ccw));
    var cct = el('div', null, ccw), ccl = el('div', 'ac-ccw-t', cct);
    H.ccwL = node(el('span', null, ccl)); H.ccwT = node(el('b', null, ccl));
    var ccs = el('div', 'ac-ccw-s', cct);
    H.ccwS = node(ccs); H.ccwR = node(ccs);
    H.errEl = el('div', 'ac-err', hudEl);

    /* unit frames */
    H.pf = buildUnitFrame('p', sp);
    H.tf = buildUnitFrame('t', sp);
    bindUnitFrame(H.pf, p);
    bindUnitFrame(H.tf, null);

    /* action bar */
    var ab = el('div', 'ac-ab', hudEl);
    H.cast = buildCast(ab);
    if (sp) H.hint = node(el('div', 'ac-ab-hint', ab, ''));
    // auto-attack indicator: shows whether you are swinging, and doubles as a button (same as the T key)
    var pau = p.auto || clsOf(p.cls).auto;
    if (pau) {
      var aa = el('button', null, ab); aa.type = 'button';
      aa.style.cssText = 'pointer-events:auto;cursor:pointer;display:block;margin:0 auto .35em;padding:.28em .9em;font:inherit;font-size:max(10.5px,.82em);font-weight:800;letter-spacing:.14em;border-radius:.25em;border:1px solid #5b5240;background:rgba(10,9,12,.78);color:#9d957f;transition:color .12s,border-color .12s,box-shadow .12s';
      aa.addEventListener('click', function () { aa.blur(); if (G.Input && G.Input.attack) G.Input.attack(); });
      H.auto = { el: aa, v: null, range: pau.range, melee: pau.kind === 'melee', hOn: '', hOff: '' };
    }
    var bar = el('div', 'ac-panel ac-ab-bar', ab);
    H.bar = bar;
    // presses on the bar belong to the bar: the canvas (camera / targeting) never sees them
    bar.addEventListener('pointerdown', function (ev) { ev.stopPropagation(); });
    bar.addEventListener('contextmenu', function (ev) { ev.preventDefault(); ev.stopPropagation(); });
    H.tip = el('div', 'ac-panel ac-tip', bar);
    buildSlots(p);
    hookBinds();
    hudKeyTexts();

    /* minimap (spoils only) */
    if (sp) {
      var mm = el('div', 'ac-panel ac-mm', hudEl), mc = el('canvas', null, mm);
      mc.width = mc.height = 320;
      H.mm = mc; H.mmCtx = mc.getContext('2d'); H.mmT = 1;
    }
  }
  function loadoutIds(p) {
    var ids = null;
    try { if (G.loadoutOf) ids = G.loadoutOf(p); } catch (e) { ids = null; }
    return ids && ids.length ? ids : abilitiesFor(p.cls);
  }
  function buildSlots(p) {                      // (re)build just the action-bar slots; spoils calls this whenever the loadout changes
    var i, bar = H.bar, ids = loadoutIds(p), owned = 0;
    if (DR || PICK >= 0) dndCancel();           // the bar changed under a drag / pick-up: drop it cleanly
    hideTip();
    for (i = 0; i < H.slots.length; i++) if (H.slots[i].el.parentNode === bar) bar.removeChild(H.slots[i].el);
    H.slots = [];
    for (i = 0; i < ids.length; i++) {
      H.slots.push(buildSlot(bar, ids[i], i));
      if (ids[i] !== 'empty_slot' && ids[i] !== 'unbound') owned++;
    }
    bar.appendChild(H.tip);
    H.loadVer = p.loadVer;
    if (H.hint) sClass(H.hint, 'ac-on', owned === 0);
  }
  function drawMinimap(state, p) {
    var c = H.mmCtx, W = 320, HALF = (G.ARENA && G.ARENA.rx) || 4000, k = W / (HALF * 2), us = state.units, i, u, st = state.storm, x, y, r, d2, R2 = 900 * 900;
    if (!c) return;
    function mx(v) { return (v + HALF) * k; }
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#1b1a16'; c.fillRect(0, 0, W, W);
    if (st) {
      c.beginPath(); c.rect(0, 0, W, W); c.arc(mx(st.x), mx(st.y), Math.max(0, st.r * k), 0, Math.PI * 2, true);
      c.fillStyle = 'rgba(190,60,30,.42)'; c.fill('evenodd');
      c.beginPath(); c.arc(mx(st.x), mx(st.y), Math.max(0, st.r * k), 0, Math.PI * 2);
      c.lineWidth = 3; c.strokeStyle = '#ff8a4a'; c.stroke();
      if (st.r1 != null && st.r > st.r1 + 1) {
        c.beginPath(); c.arc(mx(st.x), mx(st.y), st.r1 * k, 0, Math.PI * 2);
        c.lineWidth = 1.5; c.strokeStyle = 'rgba(255,255,255,.4)'; c.setLineDash([5, 5]); c.stroke(); c.setLineDash([]);
      }
    }
    var ch = state.chests || [];
    for (i = 0; i < ch.length; i++) {
      if (ch[i].open) continue;
      x = mx(ch[i].x); y = mx(ch[i].y);
      c.fillStyle = '#000'; c.fillRect(x - 5, y - 5, 10, 10);
      var ck = ch[i].kind, cs = ck === 'radiant' ? 5.5 : ck === 'gilded' ? 4.5 : ck === 'iron' ? 4 : 3;      // rarer chests draw bigger and brighter
      c.fillStyle = ck === 'radiant' ? '#ffad33' : ck === 'gilded' ? '#c78bff' : ck === 'iron' ? '#6fb8ff' : '#a8824e'; c.fillRect(x - cs, y - cs, cs * 2, cs * 2);
      if (ck === 'radiant') { c.strokeStyle = '#fff3cf'; c.lineWidth = 1.5; c.strokeRect(x - cs, y - cs, cs * 2, cs * 2); }
    }
    var lo = state.loot || [];
    for (i = 0; i < lo.length; i++) {
      d2 = (lo[i].x - p.x) * (lo[i].x - p.x) + (lo[i].y - p.y) * (lo[i].y - p.y);
      if (d2 > R2) continue;
      var ti = null; try { ti = G.Spoils.tierInfo(lo[i].ab); } catch (e) { ti = null; }
      c.beginPath(); c.arc(mx(lo[i].x), mx(lo[i].y), 4.5, 0, Math.PI * 2);
      c.fillStyle = (ti && ti.color) || '#fff'; c.fill(); c.lineWidth = 1.5; c.strokeStyle = '#000'; c.stroke();
    }
    for (i = 0; i < us.length; i++) {
      u = us[i];
      if (!u.alive || u === p) continue;
      x = mx(u.x); y = mx(u.y);
      if (u.team === p.team) { r = 6; c.fillStyle = '#4aa3ff'; }
      else {
        d2 = (u.x - p.x) * (u.x - p.x) + (u.y - p.y) * (u.y - p.y);
        if (d2 > R2 || !isVisible(p, u)) continue;
        if (u.isMob) { r = u.elite ? 5.5 : 3; c.fillStyle = u.elite ? '#e6c574' : '#a9a294'; }
        else { r = 5.5; c.fillStyle = '#ff5a4a'; }
      }
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
      if (r > 4) { c.lineWidth = 1.5; c.strokeStyle = '#000'; c.stroke(); }
    }
    x = mx(p.x); y = mx(p.y);
    c.save(); c.translate(x, y); c.rotate(typeof p.aim === 'number' ? p.aim : 0);
    c.beginPath(); c.moveTo(11, 0); c.lineTo(-7, 7); c.lineTo(-3, 0); c.lineTo(-7, -7); c.closePath();
    c.fillStyle = p.alive ? '#7fe08a' : '#777'; c.fill(); c.lineWidth = 2; c.strokeStyle = '#04140a'; c.stroke();
    c.restore();
  }

  function updAuto(p) {
    var a = H.auto; if (!a) return;
    var tg = p.target && p.target.alive ? p.target : null, st, txt, col, bd, glow = 'none';
    if (!p.alive) { st = 0; txt = 'AUTO-ATTACK'; }
    else if (p.stealth) { st = 1; txt = 'HIDDEN \u00B7 AUTO-ATTACK OFF'; }
    else if (!p.autoOn) { st = 2; txt = tg ? (a.hOn || atkHint(true)) : (a.hOff || atkHint(false)); }
    else if (!tg) { st = 3; txt = 'AUTO-ATTACK \u00B7 NO TARGET'; }
    else {
      var dx = tg.x - p.x, dy = tg.y - p.y, far = dx * dx + dy * dy > (a.range + 6) * (a.range + 6);
      if (far) { st = 4; txt = 'AUTO-ATTACK \u00B7 ' + (a.melee ? 'GET CLOSER' : 'OUT OF RANGE'); }
      else { st = 5; txt = 'AUTO-ATTACKING'; }
    }
    if (a.v === st + txt) return;
    a.v = st + txt; a.el.textContent = txt;
    col = st === 5 ? '#fff1c2' : st === 4 ? '#ffb07a' : '#9d957f'; bd = st === 5 ? '#e6c574' : st === 4 ? '#c8703a' : '#5b5240';
    if (st === 5) glow = '0 0 .7em rgba(230,197,116,.45)';
    a.el.style.color = col; a.el.style.borderColor = bd; a.el.style.boxShadow = glow;
  }
  function updSlots(p, checkState) {
    var i, s, cd, tot, frac, isG, a, k, gcd = p.gcd || 0, gmax = p.gcdMax || 1, r, st;
    var q = p.queued ? p.queued.slot : -1;
    for (i = 0; i < H.slots.length; i++) {
      s = H.slots[i];
      if (s.empty) continue;
      cd = cdLeft(p, s.id);
      tot = s.tot;
      if (H.sp && !tot && cd > 0.02) tot = 3;
      isG = false; frac = 0;
      if (cd > 0.02 && tot > 0) frac = cd / tot;
      if (!s.ab.offGcd && gcd > 0.02 && gcd > cd) { frac = gcd / gmax; isG = true; }
      if (frac > 0) {
        if (frac > 1) frac = 1;
        sClass(s.cdOn, 'ac-on', true);
        sClass(s.cdG, 'ac-g', isG);
        a = Math.round((1 - frac) * 120) * 3;
        if (s.cdA !== a) { s.cdA = a; s.cdEl.style.setProperty('--a', a + 'deg'); }
      } else sClass(s.cdOn, 'ac-on', false);
      k = cd > 0.02 && !isG ? (cd < 1 ? Math.ceil(cd * 10) / 10 : Math.ceil(cd)) : 0;
      if (s.num.v !== k) { s.num.v = k; s.num.el.textContent = k ? (k < 1 ? k.toFixed(1) : '' + k) : ''; }
      sClass(s.q, 'ac-on', i === q);
      if (checkState) {
        r = null;
        if (G.Combat && G.Combat.canCast) { try { r = G.Combat.canCast(p, s.id); } catch (e) { r = null; } }
        st = s.base;
        if (r === 'res') { if (!p.free) st += ' ac-s-res'; }
        else if (r === 'range' || r === 'los' || r === 'notarget' || r === 'tooclose') st += ' ac-s-range';
        else if (r === 'cc' || r === 'silenced' || r === 'dead') st += ' ac-s-lock';
        sClassName(s.state, st);
      }
    }
  }

  function nextAnnounce() {
    if (!H || !H.annQ.length) { if (H) H.annBusy = false; return; }
    var a = H.annQ.shift(), h = H;
    h.annBusy = true; h.annAlt = !h.annAlt;
    h.annEl.textContent = a.text;
    h.annEl.className = 'ac-ann ac-k-' + a.kind + ' ' + (h.annAlt ? 'ac-a' : 'ac-b');
    window.setTimeout(function () { if (H === h) nextAnnounce(); }, h.annQ.length ? 1150 : 1900);
  }

  /* ---- public: per-frame HUD update ---- */
  function update(state, dt, t) {
    if (!H || !state || !state.player) return;
    if (H.player !== state.player || H.nUnits !== state.units.length) buildHud(state);
    var p = state.player, i, n, u, k;
    H.frame++;

    /* top bar */
    k = Math.floor(state.time || 0);
    if (H.timer.v !== k) { H.timer.v = k; H.timer.el.textContent = mmss(k); }
    var us = state.units, a0 = 0, a1 = 0;
    for (i = 0; i < us.length; i++) if (us[i].alive) { if (us[i].team === 0) a0++; else a1++; }
    if (H.sp) {
      a1 = 0;
      n = state.teamsLeft || 0;
      if (H.leftK !== n) { H.leftK = n; sText(H.left, '' + n); sText(H.leftL, (state.teamSize === 1 ? (n === 1 ? 'fighter' : 'fighters') : (n === 1 ? 'team' : 'teams')) + ' left'); }
      var stm = state.storm, sk = '', out = false;
      if (stm) {
        var wl = stm.wait - (state.time || 0);
        if (state.phase === 'prep' || wl > 0) { wl = Math.max(0, Math.ceil(wl)); sk = 'Ashstorm closes in ' + Math.floor(wl / 60) + ':' + (wl % 60 < 10 ? '0' : '') + (wl % 60); sClass(H.stormC, 'ac-warn', false); }
        else { sk = (state.time || 0) > stm.wait + stm.dur ? 'Ashstorm at its tightest' : 'Ashstorm closing'; sClass(H.stormC, 'ac-warn', true); }
        if (H.stormK !== sk) { H.stormK = sk; H.storm.el.textContent = sk; }
        out = !!p.alive && state.phase === 'fight' && Math.sqrt((p.x - stm.x) * (p.x - stm.x) + (p.y - stm.y) * (p.y - stm.y)) > stm.r;
      }
      sClass(H.stormW, 'ac-on', out);
      sClass(H.inStorm, 'ac-instorm', out);                    // moves announcements clear of the banner
      if (H.loadVer !== p.loadVer) buildSlots(p);
      H.mmT += dt || 0.016;
      if (H.mmT >= 0.1) { H.mmT = 0; try { drawMinimap(state, p); } catch (eM) { /* ignore */ } }
    }
    if (H.alive[0] !== a0) { H.alive[0] = a0; for (i = 0; i < H.pips[0].length; i++) sClass(H.pips[0][i], 'ac-out', H.pips[0].length - 1 - i >= a0); }
    if (H.alive[1] !== a1) { H.alive[1] = a1; for (i = 0; i < H.pips[1].length; i++) sClass(H.pips[1][i], 'ac-out', i >= a1); }
    k = Math.round((state.dampening || 0) * 100);
    sClass(H.damp, 'ac-on', k > 0);
    if (H.dampT.v !== k) { H.dampT.v = k; H.dampT.el.textContent = k + '% dampening'; }

    /* prep / fight */
    var prep = state.phase === 'prep';
    sClass(H.prep, 'ac-on', prep);
    if (prep) {
      n = Math.max(1, Math.ceil(state.phaseT || 0));
      if (H.prepN.v !== n) {
        H.prepN.v = n; H.prepAlt = !H.prepAlt;
        H.prepN.el.textContent = n;
        H.prepN.el.className = 'ac-prep-n ' + (H.prepAlt ? 'ac-a' : 'ac-b');
      }
    }
    if (H.prevPhase === 'prep' && state.phase === 'fight') H.fightT = 1.4;
    H.prevPhase = state.phase;
    if (H.fightT > 0) { H.fightT -= dt || 0.016; sClass(H.fight, 'ac-on', H.fightT > 0); }

    /* frames */
    updUnitFrame(H.pf, p);
    u = p.target || p.friend || null;
    if (u && u.team !== p.team && u.alive && !isVisible(p, u)) u = null;
    updUnitFrame(H.tf, u);
    for (i = 0; i < H.party.length; i++) updSmallFrame(H.party[i], p);
    for (i = 0; i < H.foes.length; i++) updSmallFrame(H.foes[i], p);

    /* action bar + cast bar */
    var pr = p.pressed;
    if (pr && pr.t !== H.pressT) { H.pressT = pr.t; flashSlot(pr.slot); }
    updSlots(p, (H.frame % 3) === 0);
    updAuto(p);
    updCast(H.cast, p);

    /* crowd-control warning */
    var a = p.alive ? ccAura(p) : null;
    if (a && state.phase === 'fight') {
      sClass(H.ccw, 'ac-on', true);
      sBg(H.ccwIco, icon(a.icon || a.id, 48));
      var selfCC = a.kind === 'buff';   // a freeze you chose (Hoarfrost Shell)
      sText(H.ccwL, selfCC ? String(a.name || 'Protected').toUpperCase() : (CC_LABEL[a.cc] || 'CONTROLLED'));
      k = Math.ceil(a.t * 10);
      if (H.ccwT.v !== k) { H.ccwT.v = k; H.ccwT.el.textContent = (k / 10).toFixed(1) + 's'; }
      var ucd = cdLeft(p, 'unbound'), ready = ucd <= 0;
      sClass(H.ccwR, 'ac-ready', ready);
      var bk = keyFor(selfCC ? 6 : 7);
      sText(H.ccwS, selfCC ? 'Immune to everything \u2014 ' + (hasKey(bk) ? 'press ' + bk : 'click the ability') + ' to break out early' : ready ? (hasKey(bk) ? 'Press ' + bk + ' to break free' : 'Click Unbound to break free') : 'Unbound ready in ' + Math.ceil(ucd) + 's');
    } else sClass(H.ccw, 'ac-on', false);
  }

  /* ================================================================== NAMEPLATES (canvas) */
  var npFont = { k: 0, big: '', small: '' };
  function drawWorld(ctx, state, t, view) {
    if (!state || !state.units) return;
    var us = state.units, p = state.player, i, u, vs = (view && view.scale) || 1;
    var k = vs < 0.82 ? 0.82 / vs : 1;                       // keep plates legible when zoomed far out
    if (npFont.k !== k) {
      npFont.k = k;
      npFont.big = '700 ' + (15 * k).toFixed(1) + 'px ' + FONT_U;
      npFont.small = '700 ' + (12 * k).toFixed(1) + 'px ' + FONT_U;
    }
    var bw = 78 * k, bh = 8 * k, o = 1.6 * k, sp = state.mode === 'spoils', nm;
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'round';
    for (i = 0; i < us.length; i++) {
      u = us[i];
      if (!u.alive || u.hidden) continue;
      var foe = p ? u.team !== p.team : false;
      if (foe && !isVisible(p, u)) continue;
      var s = u.scale || 1, x = u.x, y = u.y - 96 * s, mh = u.maxHp || 1;
      var hf = u.hp / mh, af = (u.absorb || 0) / mh, bx = x - bw / 2, by = y - bh;
      if (hf < 0) hf = 0; else if (hf > 1) hf = 1;
      if (af > 1) af = 1;
      ctx.globalAlpha = (!foe && u.stealth) ? 0.55 : 1;

      /* hp bar */
      ctx.fillStyle = u.selected ? '#fff3c4' : '#050407';
      ctx.fillRect(bx - o, by - o, bw + o * 2, bh + o * 2);
      ctx.fillStyle = '#17141a';
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = u.team === 0 ? (u.isPlayer ? '#5fd07a' : '#4aa3ff') : u.isMob ? (u.elite ? '#e0b64e' : '#b3a586') : '#ff5a4a';
      ctx.fillRect(bx, by, bw * hf, bh);
      ctx.fillStyle = 'rgba(255,255,255,.28)';
      ctx.fillRect(bx, by, bw * hf, bh * 0.4);
      if (af > 0) {
        var ax = hf + af > 1 ? 1 - af : hf;
        ctx.fillStyle = '#eaf6ff';
        ctx.fillRect(bx + bw * ax, by, bw * af, bh);
        ctx.fillStyle = 'rgba(120,180,255,.55)';
        ctx.fillRect(bx + bw * ax, by + bh * 0.55, bw * af, bh * 0.45);
      }
      var cy = by - 5 * k;

      /* name */
      ctx.font = npFont.big;
      ctx.lineWidth = 3.2 * k; ctx.strokeStyle = 'rgba(0,0,0,.88)';
      nm = u.name;
      if (u.isMob) { if (u.elite) nm = '\u2605 ' + nm; }
      else if (sp) {
        if (u._npL !== u.level || u._npB !== u.name) { u._npL = u.level; u._npB = u.name; u._npN = 'Lv ' + (u.level || 1) + ' ' + u.name; }
        nm = u._npN;
      }
      ctx.strokeText(nm, x, cy);
      ctx.fillStyle = u.isPlayer ? '#fff1c2' : u.isMob ? (u.elite ? '#ffd76a' : '#d6cab0') : TEAM_LIGHT[u.team === 0 ? 0 : 1];
      ctx.fillText(nm, x, cy);
      cy -= 19 * k;

      /* cast bar (your own is on the HUD) */
      if (u.cast && !u.isPlayer) {
        var a = abOf(u.cast.ab), cf = u.cast.dur > 0 ? u.cast.t / u.cast.dur : 1, ch = 6 * k;
        if (cf > 1) cf = 1;
        ctx.fillStyle = '#050407'; ctx.fillRect(bx - o, cy - ch - o, bw + o * 2, ch + o * 2);
        ctx.fillStyle = '#221c12'; ctx.fillRect(bx, cy - ch, bw, ch);
        ctx.fillStyle = (a && a.color) || '#e6c574'; ctx.fillRect(bx, cy - ch, bw * cf, ch);
        ctx.fillStyle = 'rgba(255,255,255,.3)'; ctx.fillRect(bx, cy - ch, bw * cf, ch * 0.4);
        cy -= ch + 4.5 * k;
        ctx.font = npFont.small; ctx.lineWidth = 2.8 * k;
        ctx.strokeText(a ? a.name : '', x, cy);
        ctx.fillStyle = '#ffeec2'; ctx.fillText(a ? a.name : '', x, cy);
        cy -= 15 * k;
      }

      /* crowd control */
      var cc = ccAura(u);
      if (cc) {
        var lab = (cc.kind === 'buff' ? String(cc.name || 'Protected').toUpperCase() : (CC_LABEL[cc.cc] || 'CONTROLLED')) + ' ' + (Math.ceil(cc.t * 10) / 10).toFixed(1);
        ctx.font = npFont.big; ctx.lineWidth = 3.4 * k; ctx.strokeStyle = 'rgba(40,10,0,.92)';
        ctx.strokeText(lab, x, cy);
        ctx.fillStyle = '#ffd76a'; ctx.fillText(lab, x, cy);
        cy -= 18 * k;
      }

      /* markers */
      if (u.selected) {
        var b = Math.sin(t * 6) * 2.5 * k, my = cy - 4 * k + b, mw = 11 * k, mhh = 10 * k;
        ctx.globalAlpha = 1;
        ctx.beginPath(); ctx.moveTo(x - mw, my - mhh); ctx.lineTo(x + mw, my - mhh); ctx.lineTo(x, my); ctx.closePath();
        ctx.lineWidth = 3 * k; ctx.strokeStyle = '#1a0d00'; ctx.stroke();
        ctx.fillStyle = '#ffe27a'; ctx.fill();
        ctx.beginPath(); ctx.moveTo(x - mw * 0.45, my - mhh * 0.82); ctx.lineTo(x + mw * 0.45, my - mhh * 0.82); ctx.lineTo(x, my - mhh * 0.36); ctx.closePath();
        ctx.fillStyle = '#ffffff'; ctx.fill();
      } else if (u.isPlayer) {
        var pb = Math.sin(t * 3) * 1.5 * k, py = cy - 3 * k + pb, pw = 6.5 * k, phh = 7 * k;
        ctx.beginPath(); ctx.moveTo(x - pw, py - phh); ctx.lineTo(x + pw, py - phh); ctx.lineTo(x, py); ctx.closePath();
        ctx.lineWidth = 2.6 * k; ctx.strokeStyle = '#06121f'; ctx.stroke();
        ctx.fillStyle = '#7fe08a'; ctx.fill();
      }
    }
    ctx.restore();
  }

  /* ================================================================== RESULT */
  var resAnim = 0, autoTimer = 0;
  function stopAuto() { if (autoTimer) { window.clearInterval(autoTimer); autoTimer = 0; } }
  function showResult(result) {
    if (!inited) return;
    result = result || {};
    window.cancelAnimationFrame(resAnim);
    blurActive();
    resultEl.textContent = '';
    resultEl.className = 'ac-layer ac-result' + (result.win ? '' : ' ac-loss');
    var box = el('div', 'ac-panel ac-res-box', resultEl);
    el('div', 'ac-res-title', box, result.title || (result.win ? 'VICTORY' : 'DEFEAT'));
    var br = BRACKETS[(result.bracket || 1) - 1] || BRACKETS[0];
    el('div', 'ac-res-sub', box, (result.sub != null ? String(result.sub) : br.tag + ' ' + br.name + '  \u00B7  ') + 'Match length ' + mmss(result.duration || 0));

    var before = Math.round(result.ratingBefore != null ? result.ratingBefore : ratingOf(br.id));
    var after = Math.round(result.ratingAfter != null ? result.ratingAfter : before), delta = after - before;
    if (!result.noRating) {
    var rate = el('div', 'ac-res-rate', box);
    setIcon(el('i', null, rate), 'rating', 64);
    var rc = el('div', null, rate);
    el('div', 'ac-res-rl', rc, br.name + ' rating');
    var rn = el('div', 'ac-res-rn', rc, '' + before);
    el('div', 'ac-res-rd ' + (delta >= 0 ? 'ac-up' : 'ac-dn'), rate, (delta >= 0 ? '+' : '\u2212') + Math.abs(delta));
    var t0 = performance.now() + 550;
    (function step() {
      var f = (performance.now() - t0) / 1300;
      if (f < 0) f = 0;
      if (f >= 1) { rn.textContent = '' + after; return; }
      rn.textContent = '' + Math.round(before + delta * (1 - Math.pow(1 - f, 3)));
      resAnim = window.requestAnimationFrame(step);
    })();
    }

    var units = result.units || [], best = -1, mvp = null;
    units.forEach(function (u) { var v = (u.dmg || 0) + (u.heal || 0); if (v > best) { best = v; mvp = u; } });
    var sb = el('div', 'ac-sb', box);
    var hd = el('div', 'ac-sb-h', sb);
    ['Combatant', 'Damage', 'Healing', 'CC', 'Kills'].forEach(function (h) { el('span', null, hd, h); });
    var winTeam = result.win ? 0 : 1;
    [0, 1].forEach(function (team) {
      var th = el('div', 'ac-sb-t', sb), ts = el('span', null, th, (result.teamNames && result.teamNames[team]) || (G.TEAM_NAMES && G.TEAM_NAMES[team]) || ('Team ' + (team + 1)));
      th.style.setProperty('--tc', TEAM[team]);
      var tag = result.teamTags && result.teamTags[team] != null ? String(result.teamTags[team]) : (team === winTeam ? 'Victorious' : 'Defeated');
      if (tag) el('em', null, ts, tag);
      units.forEach(function (u) {
        if (u.team !== team) return;
        var k = clsOf(u.cls);
        var r = el('div', 'ac-sb-r' + (u.isPlayer ? ' ac-me' : '') + (u.alive === false ? ' ac-ko' : ''), sb);
        var c = el('span', null, r);
        setIcon(el('i', null, c), 'cls:' + u.cls, 64);
        el('b', null, c, u.name || k.name);
        el('small', null, c, k.name).style.color = k.color;
        if (u.isPlayer) el('em', 'ac-you', c, 'YOU');
        if (u === mvp && best > 0) el('em', 'ac-mvp', c, 'MVP');
        el('span', null, r, fmt(u.dmg || 0));
        el('span', null, r, fmt(u.heal || 0));
        el('span', null, r, '' + (u.cc || 0));
        el('span', null, r, '' + (u.kills || 0));
      });
    });
    stopAuto();
    var btns;
    if (result.online) {
      // online match: count down, then go back to the room lobby (ONLINE page) on our own so the group can keep playing
      var left = Math.max(1, Math.round(result.autoReturn > 0 ? result.autoReturn : 8));
      var line = el('div', 'ac-res-auto', box);
      var paint = function () { line.innerHTML = 'Returning to the lobby in <b>' + left + '</b>\u2026'; };
      var goLobby = function () { stopAuto(); sfx('click'); if (G.rematch) G.rematch(); else { showPage('online'); showMenu(); } };
      paint();
      btns = el('div', 'ac-res-btns', box);
      var now = el('button', 'ac-btn ac-prim ac-res-now', btns, 'Back to lobby now'); now.type = 'button';
      now.addEventListener('click', function () { now.blur(); goLobby(); });
      var stay = el('button', 'ac-btn ac-res-stay', btns, 'Stay on results'); stay.type = 'button';
      stay.addEventListener('click', function () {
        stay.blur(); sfx('click'); stopAuto(); stay.classList.add('ac-hide');
        line.textContent = 'Staying on the results. Your room is still open \u2014 go back whenever you are ready.';
      });
      var quit = el('button', 'ac-btn', btns, 'Leave room'); quit.type = 'button';
      quit.addEventListener('click', function () { quit.blur(); sfx('click'); stopAuto(); showPage('play'); if (G.toMenu) G.toMenu(); else showMenu(); });
      autoTimer = window.setInterval(function () {
        left--;
        if (left <= 0) goLobby(); else paint();
      }, 1000);
    } else {
      btns = el('div', 'ac-res-btns', box);
      var spm = result.mode === 'spoils';
      var again = el('button', 'ac-btn ac-prim', btns, spm ? 'Drop in again' : 'Fight Again'); again.type = 'button';
      again.addEventListener('click', function () { again.blur(); sfx('click'); if (G.rematch) G.rematch(); });
      var back = el('button', 'ac-btn', btns, 'Back to menu'); back.type = 'button';
      back.addEventListener('click', function () { back.blur(); sfx('click'); setMode(spm ? 'spoils' : 'arena'); showPage('play'); if (G.toMenu) G.toMenu(); else showMenu(); });
    }
    hideTip();
  }

  /* ================================================================== public API */
  function init(rootEl) {
    if (inited) return;
    root = rootEl || document.body;
    inited = true;
    injectCss();
    root.classList.add('ac-root');
    root.style.pointerEvents = 'none';
    loadPrefs();
    if (!G.CLASSES || !G.CLASSES[sel.cls]) sel.cls = (G.CLASS_ORDER && G.CLASS_ORDER[0]) || 'vanguard';
    if (sel.muted) { try { if (G.Audio && G.Audio.setMuted) G.Audio.setMuted(true); } catch (e) { /* ignore */ } }
    if (sel.volume != null) { try { if (G.Audio && G.Audio.setVolume) G.Audio.setVolume(sel.volume); } catch (e3) { /* ignore */ } }
    if (!spoilsOk()) sel.mode = 'arena';
    if (!pageAsked) page = sel.page === 'online' ? 'play' : sel.page;   // never open on an empty lobby; invite links ask for it explicitly
    hudEl = el('div', 'ac-layer ac-hud ac-hide', root);
    buildMenu();
    resultEl = el('div', 'ac-layer ac-result ac-hide', root);
    window.addEventListener('resize', function () { if (menuEl && !menuEl.classList.contains('ac-hide')) sizePreview(); });
    hookBinds();
    window.addEventListener('keydown', onKeyCapture, true);    // key-binding capture + Esc for the hotbar drag; inert otherwise
    window.addEventListener('keyup', onKeyCapture, true);
    // Gameplay keys are owned by the integrator; the UI only binds Enter while the menu is open.
    window.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && menuOpen() && guideOpen()) { e.preventDefault(); closeGuide(); return; }
      if (e.repeat || e.key !== 'Enter' || !menuOpen() || page !== 'play' || guideOpen()) return;
      var ae = document.activeElement, tag = ae && ae.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      var kb = false; try { kb = tag === 'BUTTON' && menuEl.contains(ae) && ae.matches(':focus-visible'); } catch (er) { /* ignore */ }
      if (kb && !ae.classList.contains('ac-go')) return;       // a button reached with the keyboard: Enter activates that button instead
      e.preventDefault(); startSelected();
    });
  }
  function showMenu() {
    if (!inited) return;
    window.cancelAnimationFrame(resAnim);
    blurActive();
    hudEl.classList.add('ac-hide');
    resultEl.classList.add('ac-hide');
    stopAuto();
    menuEl.classList.remove('ac-hide');
    refreshMenu(); refreshMute();
    try { if (G.Net && G.Net.mount && !M.netMounted) { M.netMounted = true; G.Net.mount(M.onlineHost); } } catch (e) { /* ignore */ }
    showPage(page);
  }
  function showHud(state) {
    if (!inited) return;
    state = state || G.state;
    window.cancelAnimationFrame(resAnim);
    blurActive();
    stopAuto();
    menuEl.classList.add('ac-hide');
    closeGuide();
    if (state && !state.demo) {                                // the menu comes back on the mode that was just played
      var pm = state.mode === 'spoils' && spoilsOk() ? 'spoils' : 'arena';
      if (sel.mode !== pm) { sel.mode = pm; savePrefs(); }
    }
    syncFpsTimer();
    resultEl.classList.add('ac-hide');
    hudEl.classList.remove('ac-hide');
    if (state && state.player) buildHud(state);
    refreshMute();
  }
  function announce(text, kind) {
    if (!H || !text) return;
    if (kind !== 'good' && kind !== 'bad' && kind !== 'cc') kind = 'info';
    if (H.annQ.length >= 4) H.annQ.shift();
    H.annQ.push({ text: String(text), kind: kind });
    if (!H.annBusy) nextAnnounce();
  }
  function error(text) {
    if (!H || !text) return;
    var now = performance.now();
    if (now - H.errAt < 600) return;
    H.errAt = now; H.errAlt = !H.errAlt;
    H.errEl.textContent = String(text);
    H.errEl.className = 'ac-err ' + (H.errAlt ? 'ac-a' : 'ac-b');
    sfx('error');
  }

  G.UI = {
    init: init, showMenu: showMenu, showHud: showHud, update: update, drawWorld: drawWorld,
    announce: announce, error: error, showResult: showResult,
    showPage: function (name) { pageAsked = true; showPage(name); },   // 'play'|'classes'|'online'|'ranks'|'settings'|'howto' ('modes' = PLAY with Spoils of War picked); works while the menu is hidden too
    setMode: setMode, getMode: function () { return sel.mode; },       // game mode the PLAY page is set up for: 'arena' | 'spoils'
    getPage: function () { return page; },
    getSel: function () { return { cls: sel.cls, bracket: sel.bracket, difficulty: sel.difficulty, mode: sel.mode }; },
    setClass: setClass,                                                // shared class selection (solo + online)
    onlineEl: function () { if (M) M.netMounted = true; return M ? M.onlineHost : null; },  // container the net module renders its lobby into
    refreshNet: refreshNet
  };
})();
