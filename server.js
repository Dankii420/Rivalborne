/* Rivalborne — game server.
   Serves the game's static files and runs authoritative online matches over WebSockets (/ws).
   Each room runs the same combat engine + AI as the single-player game inside its own vm context. */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const TICK_MS = 33, SNAP_EVERY = 2;          // 30 Hz simulation, 15 Hz snapshots
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon' };
const CLASSES = ['vanguard', 'arcanist', 'shade', 'lightwarden', 'ranger', 'blightcaller', 'grovekeeper'];
const DPS = ['vanguard', 'arcanist', 'shade', 'ranger', 'blightcaller', 'grovekeeper'];
const ANIMS = ['idle', 'run', 'cast', 'attack', 'hit', 'stun', 'dead'];

/* ---------- leaderboard storage ----------
   Records are kept in memory and saved to a database when one is configured (Upstash Redis REST: set the
   UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN environment variables), otherwise to a local file,
   which hosts with temporary disks (e.g. free Render) wipe on every restart. */
const UP_URL = (process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/$/, ''), UP_TOK = process.env.UPSTASH_REDIS_REST_TOKEN || '';
const PERSISTENT = !!(UP_URL && UP_TOK) || !!process.env.LEADERBOARD_PERSISTENT_DISK;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data'), DATA_FILE = path.join(DATA_DIR, 'leaderboard.json'), DB_KEY = 'rivalborne:leaderboard';
let db = { players: {} }, dbReady = false, saveTimer = null;
const lastSolo = new Map(), lastSpoils = new Map();
const SPOILS_RATE_MS = Math.max(0, +process.env.SPOILS_RATE_MS || 60000);      // one offline Spoils report per uid per minute
async function dbLoad() {
  try {
    if (UP_URL && UP_TOK) {
      const r = await fetch(UP_URL + '/get/' + DB_KEY, { headers: { Authorization: 'Bearer ' + UP_TOK } });
      const j = await r.json();
      if (j && j.result) db = JSON.parse(j.result);
    } else if (fs.existsSync(DATA_FILE)) db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch (e) { console.error('leaderboard load failed', e.message); }
  if (!db || typeof db.players !== 'object') db = { players: {} };
  dbReady = true;
}
function dbSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    const body = JSON.stringify(db);
    try {
      if (UP_URL && UP_TOK) await fetch(UP_URL + '/set/' + DB_KEY, { method: 'POST', headers: { Authorization: 'Bearer ' + UP_TOK }, body });
      else { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(DATA_FILE, body); }
    } catch (e) { console.error('leaderboard save failed', e.message); }
  }, 1500);
}
const blank = () => ({ w: 0, l: 0 });
function record(uid, name, kind, key, win) {
  if (!dbReady || !/^[a-z0-9]{16,40}$/.test(String(uid || ''))) return;
  if (Object.keys(db.players).length > 20000 && !db.players[uid]) return;
  const p = db.players[uid] || (db.players[uid] = { name: 'Player', solo: { easy: blank(), normal: blank(), hard: blank() }, online: { 1: blank(), 2: blank(), 3: blank() } });
  p.name = cleanName(name); p.t = Date.now();
  const slot = p[kind] && p[kind][key]; if (!slot) return;
  if (win) slot.w++; else slot.l++;
  dbSave();
}
function board(kind, key, uid) {
  const rows = [];
  for (const id in db.players) { const p = db.players[id], s = p[kind] && p[kind][key]; if (s && s.w + s.l > 0) rows.push({ name: p.name, w: s.w, l: s.l, me: id === uid }); }
  rows.sort((a, b) => b.w - a.w || (b.w / (b.w + b.l)) - (a.w / (a.w + a.l)) || a.l - b.l);
  const top = rows.slice(0, 50), mine = rows.find(r => r.me);
  if (mine && top.indexOf(mine) < 0) top.push(mine);
  return top;
}
/* Spoils of War: per player, per team size (1 Solo, 2 Duos, 3 Trios, 4 Squads): g games, w wins (placement 1),
   p podiums (Solo: top 3; team modes: top 2), k kills, b best placement (0 = none yet). Older data has no `spoils`
   section on a player; it is created the first time they finish a Spoils match. */
const SPOILS_SIZES = [1, 2, 3, 4];
const spoilsInt = (v, lo, hi) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
function spoilsValid(teamSize, placement, nTeams, kills) {
  return spoilsInt(teamSize, 1, 4) && spoilsInt(nTeams, 2, 12) && spoilsInt(placement, 1, nTeams) && spoilsInt(kills, 0, 60);
}
function recordSpoils(uid, name, teamSize, placement, nTeams, kills) {
  if (!dbReady || !/^[a-z0-9]{16,40}$/.test(String(uid || ''))) return false;
  if (!spoilsValid(teamSize, placement, nTeams, kills)) return false;
  if (Object.keys(db.players).length > 20000 && !db.players[uid]) return false;
  const p = db.players[uid] || (db.players[uid] = { name: 'Player', solo: { easy: blank(), normal: blank(), hard: blank() }, online: { 1: blank(), 2: blank(), 3: blank() } });
  p.name = cleanName(name); p.t = Date.now();
  if (!p.spoils || typeof p.spoils !== 'object') p.spoils = {};
  let s = p.spoils[teamSize];
  if (!s || typeof s !== 'object') s = p.spoils[teamSize] = { g: 0, w: 0, p: 0, k: 0, b: 0 };
  s.g = (s.g | 0) + 1; s.k = (s.k | 0) + kills;
  if (placement === 1) s.w = (s.w | 0) + 1;
  if (placement <= (teamSize === 1 ? 3 : 2)) s.p = (s.p | 0) + 1;
  if (!s.b || placement < s.b) s.b = placement;
  dbSave();
  return true;
}
function spoilsBoard(teamSize, uid) {
  const rows = [];
  for (const id in db.players) {
    const p = db.players[id], s = p.spoils && p.spoils[teamSize];
    if (s && s.g > 0) rows.push({ name: p.name, games: s.g, wins: s.w | 0, podiums: s.p | 0, kills: s.k | 0, best: s.b | 0, winRate: Math.round((s.w | 0) / s.g * 1000) / 10, me: id === uid });
  }
  rows.sort((a, b) => b.wins - a.wins || b.podiums - a.podiums || b.kills - a.kills || a.games - b.games);
  const top = rows.slice(0, 50), mine = rows.find(r => r.me);
  if (mine && top.indexOf(mine) < 0) top.push(mine);
  return top;
}
function api(req, res, url) {
  const json = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (url === '/api/leaderboard' && req.method === 'GET') {
    const uid = (/[?&]uid=([a-z0-9]{16,40})/.exec(req.url || '') || [])[1] || '';
    return json(200, { persistent: PERSISTENT,
      solo: { easy: board('solo', 'easy', uid), normal: board('solo', 'normal', uid), hard: board('solo', 'hard', uid) },
      online: { 1: board('online', 1, uid), 2: board('online', 2, uid), 3: board('online', 3, uid) },
      spoils: { 1: spoilsBoard(1, uid), 2: spoilsBoard(2, uid), 3: spoilsBoard(3, uid), 4: spoilsBoard(4, uid) } });
  }
  if (url === '/api/solo' && req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 2000) req.destroy(); });
    req.on('end', () => {
      let m; try { m = JSON.parse(body); } catch (e) { return json(400, { ok: false }); }
      if (!m || !['easy', 'normal', 'hard'].includes(m.difficulty) || ![1, 2, 3].includes(m.bracket)) return json(400, { ok: false });
      const now = Date.now(), last = lastSolo.get(m.uid) || 0;
      if (now - last < 8000) return json(429, { ok: false });      // a real match takes longer than this
      lastSolo.set(m.uid, now); if (lastSolo.size > 50000) lastSolo.clear();
      record(m.uid, m.name, 'solo', m.difficulty, !!m.win);
      json(200, { ok: true });
    });
    return;
  }
  if (url === '/api/spoils' && req.method === 'POST') {
    let body = '';
    req.on('data', c => { body += c; if (body.length > 2000) req.destroy(); });
    req.on('end', () => {
      let m; try { m = JSON.parse(body); } catch (e) { return json(400, { ok: false }); }
      if (!m || typeof m !== 'object' || typeof m.uid !== 'string' || !/^[a-z0-9]{16,40}$/.test(m.uid)) return json(400, { ok: false });
      if (!spoilsValid(m.teamSize, m.placement, m.nTeams, m.kills)) return json(400, { ok: false });
      const now = Date.now(), last = lastSpoils.get(m.uid) || 0;
      if (now - last < SPOILS_RATE_MS) return json(429, { ok: false });      // a real Spoils match takes minutes
      lastSpoils.set(m.uid, now); if (lastSpoils.size > 50000) lastSpoils.clear();
      recordSpoils(m.uid, m.name, m.teamSize, m.placement, m.nTeams, m.kills);
      json(200, { ok: true });
    });
    return;
  }
  json(404, { ok: false });
}

/* ---------- static files ---------- */
const server = http.createServer((req, res) => {
  let url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url.indexOf('/api/') === 0) return api(req, res, url);
  if (url === '/healthz') { res.writeHead(200); return res.end('ok'); }
  if (url === '/favicon.ico') { res.writeHead(204); return res.end(); }
  if (url === '/') url = '/index.html';
  // files may live in src/ and lib/ or all flat next to server.js; only .html/.js game files are served
  const name = path.basename(url);
  const PRIVATE = { 'server.js': 1, 'package.json': 1, 'package-lock.json': 1 };
  let file = null;
  if (/^[\w.\-]+\.(html|js)$/.test(name) && !PRIVATE[name]) {
    for (const dir of ['', 'src', 'lib']) { const f = path.join(ROOT, dir, name); if (fs.existsSync(f)) { file = f; break; } }
  }
  if (!file) { res.writeHead(404); return res.end('Not found'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

/* ---------- engine sandbox ---------- */
const ENGINE_FILES = ['00-core.js', '10-data.js', '60-ai.js', '80-engine.js'];
const SRC = fs.existsSync(path.join(ROOT, 'src', '00-core.js')) ? path.join(ROOT, 'src') : ROOT;
const scripts = ENGINE_FILES.map(f => new vm.Script(fs.readFileSync(path.join(SRC, f), 'utf8'), { filename: f }));
function makeEngine(room, list) {
  const sb = { console, Math, Date, JSON, performance: { now: () => Date.now() }, setTimeout, clearTimeout };
  sb.window = sb;
  vm.createContext(sb);
  (list || scripts).forEach(s => s.runInContext(sb));
  const G = sb.G;
  const DROP = { cheer: 1, gasp: 1, victory: 1, defeat: 1, error: 1, start: 1 };
  G.Vfx = { emit: (n, d) => { room.events.push(['v', n, ser(d)]); } };
  G.Audio = {
    play: (n, o) => { if (!DROP[n]) room.events.push(['s', n, o && o.pan ? +o.pan.toFixed(2) : 0, o && o.vol != null ? o.vol : 1]); },
    ability: (ab, ph, o) => { room.events.push(['a', ab, ph, o && o.pan ? +o.pan.toFixed(2) : 0, (o && o.cls) || 0, o && o.vol != null ? o.vol : 1]); }
  };
  return G;
}
// serialise an event payload: units → ids, auras/zones → small records
function ser(d) {
  const o = {};
  for (const k in d) {
    const v = d[k];
    if (v && typeof v === 'object') {
      if (v.cls && v.id != null && v.stats) o[k] = { $u: v.id };
      else if (v.def) o[k] = { $a: v.id, t: +(+v.t).toFixed(2), dur: v.dur };
      else if (v.kind === 'trap') o[k] = { $z: v.zid, x: v.x, y: v.y, r: v.r, team: v.team, ab: v.ab };
      // anything else non-primitive is dropped
    } else if (typeof v === 'number') o[k] = Math.round(v * 10) / 10;
    else o[k] = v;
  }
  return o;
}

/* ---------- rooms ---------- */
const rooms = new Map();
let nextPid = 1;
function code4() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (;;) { let c = ''; for (let i = 0; i < 4; i++) c += A[Math.floor(Math.random() * A.length)]; if (!rooms.has(c)) return c; }
}
function send(ws, obj) { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function roomInfo(room) {
  return { t: 'room', code: room.code, host: room.host, bracket: room.bracket, difficulty: room.difficulty, playing: !!room.G,
    game: room.game || 'arena', teamSize: room.teamSize || 2, nTeams: room.game === 'spoils' ? spTeams(room.teamSize) : 2, spoils: SPOILS_OK,
    players: [...room.players.values()].map(p => ({ pid: p.pid, name: p.name, cls: p.cls, team: p.team })) };
}
function broadcastRoom(room) { const info = roomInfo(room); room.players.forEach(p => send(p.ws, Object.assign({ you: p.pid }, info))); }
function teamCount(room, team) { let n = 0; room.players.forEach(p => { if (p.team === team) n++; }); return n; }
function cleanName(s) { return String(s || 'Player').replace(/[^\w \-'.]/g, '').trim().slice(0, 14) || 'Player'; }

function leave(p) {
  const room = p.room;
  if (!room) return;
  p.room = null;
  room.players.delete(p.pid);
  if (room.G) { // hand their character to the AI
    const u = room.G.state.units.find(x => x.pid === p.pid);
    if (u && u.alive) room.G.Engine.makeAI(u, room.difficulty);
    if (u) u.pid = null;
  }
  if (room.players.size === 0) { stopMatch(room); rooms.delete(room.code); return; }
  if (room.host === p.pid) room.host = room.players.keys().next().value;
  broadcastRoom(room);
}

function startMatch(room) {
  const n = room.bracket, slots = [], names = {};
  const G = makeEngine(room);
  [0, 1].forEach(team => {
    const humans = [...room.players.values()].filter(p => p.team === team).slice(0, n);
    const picked = humans.map(p => p.cls);
    humans.forEach(p => slots.push({ team, cls: p.cls, name: p.name, human: true, pid: p.pid }));
    for (let i = humans.length; i < n; i++) {
      // fill with AI: a healer last if the team has none and it's a team bracket
      let cls;
      if (n > 1 && i === n - 1 && picked.indexOf('lightwarden') < 0) cls = 'lightwarden';
      else { const pool = DPS.filter(c => picked.indexOf(c) < 0); cls = (pool.length ? pool : DPS)[Math.floor(Math.random() * (pool.length || DPS.length))]; }
      picked.push(cls);
      const pool = G.NAMES[cls].filter(x => !names[x]); const nm = pool[Math.floor(Math.random() * pool.length)] || cls; names[nm] = 1;
      slots.push({ team, cls, name: nm, human: false });
    }
  });
  room.G = G; room.events = []; room.tick = 0; room.zid = 1; room.pidn = 1; room.ended = false;
  const S = G.Engine.newMatchCustom({ bracket: n, difficulty: room.difficulty, slots, map: process.env.RIV_TEST_MAP || undefined });
  room.players.forEach(p => {
    const u = S.units.find(x => x.pid === p.pid);
    p.unit = u || null; p.pos = null;
    send(p.ws, { t: 'start', you: u ? u.id : null, bracket: n, map: S.map,
      units: S.units.map(x => ({ id: x.id, team: x.team, cls: x.cls, name: x.name, maxHp: x.maxHp, maxRes: x.maxRes, human: x.human, x: x.x, y: x.y })) });
  });
  room.last = Date.now();
  room.timer = setInterval(() => tick(room), TICK_MS);
  broadcastRoom(room);
}
function stopMatch(room) { if (room.timer) clearInterval(room.timer); room.timer = null; room.G = null; room.players.forEach(p => { p.unit = null; }); }

const r1 = v => Math.round(v * 10) / 10, r2 = v => Math.round(v * 100) / 100;
function snapshot(room) {
  const S = room.G.state;
  const us = S.units.map(u => {
    const auras = u.auras.map(a => [a.id, r2(a.t), a.dur, a.src ? a.src.id : 0, a.absorb || 0]);
    const cds = {}; for (const k in u.cds) if (u.cds[k] > 0) cds[k] = r1(u.cds[k]);
    return [u.id, r1(u.x), r1(u.y), r1(u.z || 0), Math.round(u.vx), Math.round(u.vy), r2(u.aim), u.dir, Math.round(u.hp), r1(u.res), Math.round(u.absorb),
      (u.alive ? 1 : 0) | (u.stealth ? 2 : 0) | (u.dash ? 4 : 0) | (u.autoOn ? 16 : 0), ANIMS.indexOf(u.anim), r2(u.animT), u.attackDur, u.target ? u.target.id : 0, r2(u.gcd), u.tp,
      u.cast ? [u.cast.ab, r2(u.cast.t), u.cast.dur, u.cast.target ? u.cast.target.id : 0] : 0, auras, cds, [u.dr.stun.n, u.dr.incap.n, u.dr.root.n], r2(u.rollT), r2(u.rollYaw), Math.round(u.stam), u.animAb || 0];
  });
  S.projectiles.forEach(p => { if (!p.pid) p.pid = room.pidn++; });
  S.zones.forEach(z => { if (!z.zid) z.zid = room.zid++; });
  return {
    t: 's', n: room.tick, ph: S.sim, pt: r2(S.phaseT), tm: r1(S.time), g: r2(S.gate), d: r2(S.dampening), w: S.winner, dv: room.G.map.cliffs ? S.dev : undefined, u: us,
    p: S.projectiles.map(p => [p.pid, p.kind, p.ab, r1(p.x), r1(p.y), p.target ? p.target.id : 0, p.src ? p.src.id : 0, p.speed]),
    z: S.zones.map(z => [z.zid, r1(z.x), r1(z.y), z.r, r2(z.t), z.arm, z.dur, z.team, z.armed ? 1 : 0, z.ab, r1(z.x0 || z.x), r1(z.y0 || z.y)]),
    e: room.events
  };
}

function tick(room) {
  const G = room.G;
  if (!G) return;
  const S = G.state, now = Date.now();
  let dt = Math.min(0.1, (now - room.last) / 1000); room.last = now;
  try {
    // zones need ids before events referencing them are serialised
    G.Engine.update(dt);
    S.zones.forEach(z => { if (!z.zid) z.zid = room.zid++; });
    // client-reported positions (movement is client-predicted; the server keeps authority over forced movement and CC)
    room.players.forEach(p => {
      const u = p.unit, q = p.pos;
      if (!u || !q || !u.alive) return;
      const cc = u.ccs;
      if (q.ack !== u.tp || u.dash || cc.stun || cc.incap || cc.fear || cc.root) return;
      const dx = q.x - u.x, dy = q.y - u.y;
      if (dx * dx + dy * dy > 170 * 170 || !G.inArena(q.x, q.y, 10)) return;
      if (S.sim === 'prep' && (u.team === 0 ? q.x > -(G.map.penX - 5) : q.x < G.map.penX - 5)) return;
      u.x = q.x; u.y = q.y;
    });
  } catch (e) { console.error('tick error', e); }
  room.tick++;
  if (room.tick % SNAP_EVERY === 0) {
    const msg = JSON.stringify(snapshot(room));
    room.events = [];
    room.players.forEach(p => { if (p.ws.readyState === 1) p.ws.send(msg); });
  }
  if (S.sim === 'over' && !room.ended && S.phaseT > 3) {
    room.ended = true;
    const result = G.Engine.result();
    result.winner = S.winner;
    room.players.forEach(p => { if (p.unit && p.uid) record(p.uid, p.name, 'online', room.bracket, p.unit.team === S.winner); });
    room.players.forEach(p => send(p.ws, { t: 'end', result }));
    stopMatch(room);
    broadcastRoom(room);
  }
  if (S.time > 900) { stopMatch(room); broadcastRoom(room); }
}

/* ---------- Spoils of War rooms (separate game mode: up to 12 fighters on the big map, humans + bots) ----------
   Same room/lobby system as the arena. The match runs 85-spoils.js on top of the engine; because the map holds ~60 units,
   every client gets its own snapshot: only units near its fighter (plus team-mates), and only the parts of a unit that changed. */
const SPOILS_OK = fs.existsSync(path.join(SRC, '85-spoils.js'));
const TEST_HOOKS = !!process.env.RB_TEST;      // enables {t:'test'} messages for the automated online tests
const TEST_SPEED = TEST_HOOKS ? Math.min(20, Math.max(1, +process.env.RB_SPEED || 1)) : 1;   // tests may run Spoils matches faster than real time
const HEAR = { full: 420, max: 760, text: 560 };
const SP_IN2 = 1900 * 1900, SP_OUT2 = 2050 * 2050, SP_EV2 = 1500 * 1500;
let spScripts = null;
function spoilsScripts() {
  if (!spScripts) spScripts = ENGINE_FILES.concat(['85-spoils.js']).map(f => new vm.Script(fs.readFileSync(path.join(SRC, f), 'utf8'), { filename: f }));
  return spScripts;
}
const spTeams = size => Math.max(2, Math.floor(12 / size));
const roomCap = room => room.game === 'spoils' ? 12 : 6;
function spFreeTeam(room) { const n = spTeams(room.teamSize); for (let t = 0; t < n; t++) if (teamCount(room, t) < room.teamSize) return t; return -1; }
// after the host changes the game or the team size: seat everyone again in join order
function reseat(room) {
  const ps = [...room.players.values()];
  ps.forEach(p => { p.team = -1; });
  ps.forEach((p, i) => {
    if (room.game === 'spoils') p.team = Math.floor(i / room.teamSize);
    else p.team = teamCount(room, 0) <= teamCount(room, 1) && teamCount(room, 0) < 3 ? 0 : 1;
  });
}
function evPos(d) {
  const u = d.u || d.target || d.src || d.zone;
  if (u && typeof u.x === 'number' && typeof u.y === 'number') return u;
  if (typeof d.x === 'number' && typeof d.y === 'number') return d;
  return null;
}
function startSpoils(room) {
  const size = room.teamSize, nTeams = spTeams(size);
  const G = makeEngine(room, spoilsScripts());
  const DROP = { cheer: 1, gasp: 1, victory: 1, defeat: 1, error: 1, start: 1 }, GLOBAL = { fight: 1 };
  room.sev = []; room.lastPos = null;
  // world events carry a position so each client only hears/sees what happens near its fighter
  G.Vfx = { emit: (n, d) => {
    if (d.zone && !d.zone.zid) d.zone.zid = room.zid++;
    const q = evPos(d); if (q) room.lastPos = { x: q.x, y: q.y };
    room.sev.push({ x: q ? q.x : null, y: q ? q.y : 0, ev: ['v', n, ser(d)], txt: n === 'text' && d.u ? [d.u, d.src || null] : null });
  } };
  const snd = (ev, o) => { const q = (o && o.at) || room.lastPos; if (q) room.sev.push({ x: q.x, y: q.y, ev, snd: ev[0] === 's' ? 3 : 5 }); else if (GLOBAL[ev[1]]) room.sev.push({ x: null, y: 0, ev }); };
  G.Audio = {
    play: (n, o) => { if (!DROP[n]) snd(['s', n, 0, o && o.vol != null ? o.vol : 1], o); },
    ability: (ab, ph, o) => { snd(['a', ab, ph, 0, (o && o.cls) || 0, o && o.vol != null ? o.vol : 1], o); }
  };
  // pick-up / level-up / kill-feed lines and their sounds go only to the player they are about
  const owner = u => { const p = u && u.pid ? room.players.get(u.pid) : null; return p && p.unit === u && p.pev ? p : null; };
  G.Spoils.feedFor = (u, text, kind) => { const p = owner(u); if (p) p.pev.push(['f', String(text), kind || 'good']); };
  G.Spoils.sfxFor = (u, name, vol) => { const p = owner(u); if (p) p.pev.push(['s', name, 0, vol == null ? 1 : vol]); };
  const slots = [];
  room.players.forEach(p => { if (p.team >= 0 && p.team < nTeams) slots.push({ team: p.team, cls: p.cls, name: p.name, pid: p.pid }); });
  room.G = G; room.events = []; room.tick = 0; room.zid = 1; room.pidn = 1; room.ended = false;
  room.lootIds = new Set(); room.chestOpen = new Set(); room.overSeen = false;
  const S = G.Engine.newMatch({ mode: 'spoils', teamSize: size, difficulty: room.difficulty, noPlayer: true, slots }, false);
  const st = S.storm;
  const units = S.units.map(x => [x.id, x.team, x.cls, x.name, Math.round(x.maxHp), x.human ? 1 : 0, r1(x.x), r1(x.y), (x.isMob ? 1 : 0) | (x.elite ? 2 : 0), x.scale || 1, x.kind || 0, x.speed || 0, r1(x.jz || 0), r2(x.aim)]);
  const chestRec = c => [c.id, r1(c.x), r1(c.y), Math.max(0, G.Spoils.CHEST_KINDS.indexOf(c.kind)), r2(c.rot)];   // kind: 0 wooden, 1 iron, 2 gilded, 3 radiant
  const chests = S.chests.map(chestRec);
  room.chestRec = chestRec; room.chestSent = S.chests.length;
  const now = Date.now();
  room.players.forEach(p => {
    const u = S.units.find(x => x.pid === p.pid);
    p.unit = u || null; p.pos = null; p.seen = new Map(); p.pev = []; p.resultSent = false; p.outT = 0; p.loadVerSent = -1; p.streamUntil = 0; p.bytes = 0; p.bytesT = now;
    send(p.ws, { t: 'start', mode: 'spoils', you: u ? u.id : null, map: 'wilds', bracket: size, teamSize: size, nTeams,
      storm: { x: st.x, y: st.y, r: st.r, r0: st.r0, r1: st.r1, wait: st.wait, dur: st.dur }, chests, units });
  });
  room.last = now;
  room.timer = setInterval(() => tickSpoils(room), TICK_MS);
  broadcastRoom(room);
}
// one unit → [motion JSON, state JSON, state key]. Motion and state are sent separately and only when they differ from what
// that client last got; the key leaves out values that merely count up/down (the client advances those itself).
function spRec(S, u) {
  const fl = (u.alive ? 1 : 0) | (u.stealth ? 2 : 0) | (u.dash ? 4 : 0) | (u.glide ? 8 : 0) | (u.autoOn ? 16 : 0), an = ANIMS.indexOf(u.anim), loop = u.anim === 'idle' || u.anim === 'run' || u.anim === 'dead';
  const m = '[' + r1(u.x) + ',' + r1(u.y) + ',' + r1(u.z || 0) + ',' + Math.round(u.vx) + ',' + Math.round(u.vy) + ',' + r2(u.aim) + ',' + u.dir + ']';
  const hp = Math.round(u.hp), mhp = Math.round(u.maxHp), ab = Math.round(u.absorb), tg = u.target ? u.target.id : 0, c = u.cast, ctg = c && c.target ? c.target.id : 0;
  let ak = '';
  const auras = u.auras.map(a => { const src = a.src ? a.src.id : 0, abs = Math.round(a.absorb || 0); ak += a.id + ':' + Math.round((S.t + a.t) * 2) + ':' + a.dur + ':' + src + ':' + abs + ';'; return [a.id, r2(a.t), a.dur, src, abs]; });
  const s = JSON.stringify([hp, mhp, ab, fl, an, r2(u.animT), u.attackDur, tg, u.tp, c ? [c.ab, r2(c.t), c.dur, ctg] : 0, auras, r2(u.rollT), r2(u.rollYaw), u.animAb || 0, u.level || 0]);
  const k = hp + '|' + mhp + '|' + ab + '|' + fl + '|' + an + '|' + (loop ? 0 : Math.round((S.t - u.animT) * 4)) + '|' + u.attackDur + '|' + tg + '|' + u.tp + '|' + (c ? c.ab + ':' + c.dur + ':' + ctg + ':' + Math.round((S.t - c.t) * 4) : 0) + '|' + ak + '|' +
    (u.rollT > 0 ? Math.round((S.t + u.rollT) * 4) : 0) + '|' + (u.animAb || 0) + '|' + (u.level || 0);
  return [m, s, k];
}
function spSend(room) {
  const G = room.G, S = G.state, us = S.units, n = us.length;
  S.projectiles.forEach(p => { if (!p.pid) p.pid = room.pidn++; });
  S.zones.forEach(z => { if (!z.zid) z.zid = room.zid++; });
  // loot and chests change rarely: everyone gets the same small deltas
  let la, lr, co, ca;   // ca = chests that appeared since the last snapshot (later waves)
  if (S.chests.length > room.chestSent) { ca = S.chests.slice(room.chestSent).map(room.chestRec); room.chestSent = S.chests.length; }
  const cur = new Set();
  S.loot.forEach(L => { cur.add(L.id); if (!room.lootIds.has(L.id)) (la || (la = [])).push([L.id, L.ab, r1(L.x), r1(L.y), r1(L.t), L.dur]); });
  room.lootIds.forEach(id => { if (!cur.has(id)) (lr || (lr = [])).push(id); });
  room.lootIds = cur;
  S.chests.forEach(c => { if (c.open && !room.chestOpen.has(c.id)) { room.chestOpen.add(c.id); (co || (co = [])).push(c.id); } });
  const head = JSON.stringify({ t: 's', n: room.tick, ph: S.sim, pt: r2(S.phaseT), tm: r1(S.time), w: S.winner, sr: Math.round(S.storm.r), tl: S.teamsLeft, la, lr, co, ca }).slice(0, -1);
  const recs = new Array(n);
  for (let i = 0; i < n; i++) recs[i] = spRec(S, us[i]);
  const sev = room.sev;
  room.players.forEach(p => {
    const u = p.unit;
    if (!u || !p.seen) return;
    const seen = p.seen, parts = [], gone = [];
    for (let i = 0; i < n; i++) {
      const o = us[i], dx = o.x - u.x, dy = o.y - u.y, had = seen.get(o.id);
      if (!(o === u || o.team === u.team || dx * dx + dy * dy < (had ? SP_OUT2 : SP_IN2))) { if (had) { seen.delete(o.id); gone.push(o.id); } continue; }
      const c = had || { m: '', k: '' }, r = recs[i], mc = c.m !== r[0], sc = c.k !== r[2];
      if (!had) seen.set(o.id, c);
      if (!mc && !sc) continue;
      c.m = r[0]; c.k = r[2];
      parts.push('[' + o.id + ',' + (mc ? r[0] : 0) + ',' + (sc ? r[1] : 0) + ']');
    }
    const cds = {}; for (const k in u.cds) if (u.cds[k] > 0) cds[k] = r1(u.cds[k]);
    const me = [r2(u.gcd), cds, [u.dr.stun.n, u.dr.incap.n, u.dr.root.n], Math.round(u.stam), Math.round(u.res), u.level || 1, Math.round(u.xp || 0), u.loadVer || 0];
    let extra = '';
    if (p.loadVerSent !== (u.loadVer || 0)) { p.loadVerSent = u.loadVer || 0; extra += ',"lo":' + JSON.stringify([u.loadout, u.ranks || {}]); }
    if (gone.length) extra += ',"g":' + JSON.stringify(gone);
    const near = q => { const dx = q.x - u.x, dy = q.y - u.y; return dx * dx + dy * dy < SP_IN2; };
    const pr = S.projectiles.filter(near).map(q => [q.pid, q.kind, q.ab, r1(q.x), r1(q.y), q.target ? q.target.id : 0, q.src ? q.src.id : 0, q.speed]);
    const zs = S.zones.filter(near).map(z => [z.zid, r1(z.x), r1(z.y), z.r, r2(z.t), z.arm, z.dur, z.team, z.armed ? 1 : 0, z.ab, r1(z.x0 || z.x), r1(z.y0 || z.y)]);
    const ev = [];
    // sounds and combat numbers reach a player only from right beside them (or when they are part of it)
    for (let i = 0; i < sev.length; i++) { const e = sev[i]; if (e.x === null) { ev.push(e.ev); continue; }
      const dx = e.x - u.x, dy = e.y - u.y, d2 = dx * dx + dy * dy;
      if (e.snd) { const d = Math.sqrt(d2), g = d <= HEAR.full ? 1 : d >= HEAR.max ? 0 : 1 - (d - HEAR.full) / (HEAR.max - HEAR.full); if (g <= 0) continue;
        if (g >= 1) ev.push(e.ev); else { const c = e.ev.slice(); c[e.snd] = +(c[e.snd] * g).toFixed(2); ev.push(c); } }
      else if (e.txt) { if (e.txt[0] === u || e.txt[1] === u || d2 < HEAR.text * HEAR.text) ev.push(e.ev); }
      else if (d2 < SP_EV2) ev.push(e.ev); }
    for (let i = 0; i < p.pev.length; i++) ev.push(p.pev[i]);
    p.pev.length = 0;
    const msg = head + ',"u":[' + parts.join(',') + '],"me":' + JSON.stringify(me) + extra + (pr.length ? ',"p":' + JSON.stringify(pr) : '') + (zs.length ? ',"z":' + JSON.stringify(zs) : '') + (ev.length ? ',"e":' + JSON.stringify(ev) : '') + '}';
    p.bytes += msg.length;
    if (p.ws.readyState === 1) p.ws.send(msg);
  });
  room.sev = [];
}
function spResult(room, p) {
  const G = room.G, S = G.state, u = p.unit;
  let result;
  try { result = G.Spoils.result(S, u); } catch (e) { console.error('spoils result', e); result = { win: false, mode: 'spoils', bracket: 1, duration: S.time, placement: S.nTeams, teams: S.nTeams, units: [] }; }
  result.final = S.sim === 'over';
  p.resultSent = true; p.streamUntil = Date.now() + 10000;
  try { if (typeof recordSpoils === 'function' && p.uid) recordSpoils(p.uid, p.name, room.teamSize, result.placement, S.nTeams, u.stats.kills); } catch (e) { console.error('recordSpoils', e); }
  send(p.ws, { t: 'end', result });
}
function tickSpoils(room) {
  const G = room.G;
  if (!G) return;
  const S = G.state, now = Date.now();
  const dt = Math.min(0.1, (now - room.last) / 1000); room.last = now;
  room.lastPos = null;
  try {
    const keep = TEST_HOOKS ? () => { for (const x of S.units) if (x.testImmortal && x.alive) x.hp = x.maxHp; } : null;
    if (TEST_SPEED > 1) for (let i = 0; i < TEST_SPEED; i++) { if (keep) keep(); G.Engine.update(TICK_MS / 1000); } else { if (keep) keep(); G.Engine.update(dt); }
    // client-reported positions (own movement is client-predicted, as in the arena; the server keeps forced movement and CC)
    room.players.forEach(p => {
      const u = p.unit, q = p.pos;
      if (!u || !q || !u.alive || !u.human) return;
      const cc = u.ccs;
      if (q.ack !== u.tp || u.dash || cc.stun || cc.incap || cc.fear || cc.root) return;
      const dx = q.x - u.x, dy = q.y - u.y;
      if (dx * dx + dy * dy > 170 * 170 || !G.inArena(q.x, q.y, 10)) return;
      u.x = q.x; u.y = q.y;
    });
    room.tick++;
    if (S.sim === 'over' && !room.overSeen) { room.overSeen = true; if (S.winner > 0) room.sev.push({ x: null, y: 0, ev: ['v', 'victory', { team: S.winner }] }); }   // the engine only announces team 0's win
    if (room.tick % SNAP_EVERY === 0) spSend(room);
    // a human whose whole team is out gets their result straight away; the match goes on for everyone else
    const tp = S.teamPlace || {}, over = S.sim === 'over' && S.phaseT > 3;
    let active = 0;
    room.players.forEach(p => {
      if (!p.unit) return;
      if (p.resultSent) { if (now > p.streamUntil) p.unit = null; return; }
      const out = S.sim !== 'over' && tp[p.unit.team] > 1;
      if (out && !p.outT) p.outT = S.t;
      if (over || (out && S.t - p.outT > 2.5)) spResult(room, p); else active++;
    });
    if (over || active === 0 || S.time > 900) {
      room.ended = true;
      room.players.forEach(p => { if (p.unit && !p.resultSent) spResult(room, p); });
      stopMatch(room); broadcastRoom(room);
    }
  } catch (e) { console.error('spoils tick error', e); }
  const tk = Date.now() - now; room.tickSum = (room.tickSum || 0) + tk; room.tickN = (room.tickN || 0) + 1; if (tk > (room.tickMax || 0)) room.tickMax = tk;   // tick cost, read by the test hooks
}
// test-only helpers (RB_TEST=1): give an ability, drop loot at your feet, grant xp, move the clock, kill fighters, read byte counters
function testHook(p, m) {
  const room = p.room, u = p.unit;
  if (!room || !room.G || !u) return;
  const G = room.G, S = G.state;
  if (m.op === 'stats') return send(p.ws, { t: 'stats', tickMs: room.tickN ? room.tickSum / room.tickN : 0, tickMax: room.tickMax || 0, bytes: p.bytes || 0, secs: (Date.now() - (p.bytesT || Date.now())) / 1000, units: S.units.length, seen: p.seen ? p.seen.size : 0 });
  if (!S.mode) return;
  if (m.op === 'reset') { p.bytes = 0; p.bytesT = Date.now(); room.tickSum = room.tickN = room.tickMax = 0; }
  else if (m.op === 'give') G.Spoils.give(u, String(m.ab));
  else if (m.op === 'loot' && G.ABILITIES[m.ab] && G.Spoils.tierOf(m.ab)) S.loot.push({ id: S.lootId++, ab: m.ab, tier: G.Spoils.tierOf(m.ab), x: u.x, y: u.y, t: 0.4, dur: 75 });
  else if (m.op === 'xp') G.Spoils.addXp(S, u, +m.n || 100);
  else if (m.op === 'time') S.time = Math.max(S.time, +m.s || 0);
  else if (m.op === 'immortal') u.testImmortal = true;
  else if (m.op === 'land') S.units.forEach(x => { if (x.glide) x.jz = 1; });
  else if (m.op === 'kill' && (m.who === 'team' || m.who === 'rivals' || m.who === 'bots')) {
    const mine = m.who === 'team';     // 'team' = your own team, 'rivals' = every other fighter, 'bots' = rival teams without a human
    const humanTeams = {}; S.units.forEach(x => { if (x.human) humanTeams[x.team] = 1; });
    S.units.forEach(x => {
      if (x.isMob || !x.alive) return;
      if (mine ? x.team === u.team : (x.team !== u.team && (m.who !== 'bots' || !humanTeams[x.team]))) { x.noDrop = true; G.Engine.kill(x, m.who === 'rivals' || m.who === 'bots' ? u : null); }
    });
  }
}

/* ---------- sockets ---------- */
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8 * 1024 });
wss.on('connection', ws => {
  const p = { pid: nextPid++, ws, room: null, name: 'Player', cls: 'vanguard', team: 0, unit: null, pos: null, alive: true };
  ws.on('pong', () => { p.alive = true; });
  ws.on('close', () => leave(p));
  ws.on('error', () => { });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;
    const room = p.room;
    switch (m.t) {
      case 'create': {
        if (room) leave(p);
        p.name = cleanName(m.name); if (CLASSES.includes(m.cls)) p.cls = m.cls; p.team = 0; p.uid = typeof m.uid === 'string' ? m.uid : '';
        const r = { code: code4(), host: p.pid, bracket: [1, 2, 3].includes(m.bracket) ? m.bracket : 2, difficulty: ['easy', 'normal', 'hard'].includes(m.difficulty) ? m.difficulty : 'normal',
          players: new Map(), G: null, timer: null, events: [],
          game: m.game === 'spoils' && SPOILS_OK ? 'spoils' : 'arena', teamSize: [1, 2, 3, 4].includes(m.teamSize) ? m.teamSize : 2 };
        rooms.set(r.code, r); r.players.set(p.pid, p); p.room = r;
        broadcastRoom(r); break;
      }
      case 'join': {
        const r = rooms.get(String(m.code || '').toUpperCase().trim());
        if (!r) return send(ws, { t: 'err', msg: 'No room with that code.' });
        if (r.players.size >= roomCap(r) && !r.players.has(p.pid)) return send(ws, { t: 'err', msg: 'That room is full.' });
        if (room) leave(p);
        p.name = cleanName(m.name); if (CLASSES.includes(m.cls)) p.cls = m.cls; p.uid = typeof m.uid === 'string' ? m.uid : '';
        p.team = -1;
        if (r.game === 'spoils') p.team = Math.max(0, spFreeTeam(r));
        else p.team = teamCount(r, 0) <= teamCount(r, 1) && teamCount(r, 0) < 3 ? 0 : 1;
        r.players.set(p.pid, p); p.room = r;
        broadcastRoom(r); break;
      }
      case 'set': {
        if (!room || room.G) return;
        if (CLASSES.includes(m.cls)) p.cls = m.cls;
        if (room.game === 'spoils') { if (Number.isInteger(m.team) && m.team >= 0 && m.team < spTeams(room.teamSize) && m.team !== p.team && teamCount(room, m.team) < room.teamSize) p.team = m.team; }
        else if ((m.team === 0 || m.team === 1) && m.team !== p.team && teamCount(room, m.team) < 3) p.team = m.team;
        if (typeof m.name === 'string') p.name = cleanName(m.name);
        if (room.host === p.pid) {
          if ([1, 2, 3].includes(m.bracket)) room.bracket = m.bracket;
          if (['easy', 'normal', 'hard'].includes(m.difficulty)) room.difficulty = m.difficulty;
          // game mode: the arena (two teams) or Spoils of War (teams of 1-4, up to 12 players)
          const game = m.game === 'spoils' && SPOILS_OK ? 'spoils' : m.game === 'arena' ? 'arena' : room.game;
          const size = [1, 2, 3, 4].includes(m.teamSize) ? m.teamSize : room.teamSize;
          if (game !== room.game || (size !== room.teamSize && game === 'spoils')) {
            if (game === 'arena' && room.players.size > 6) { send(ws, { t: 'err', msg: 'The arena holds 6 players at most. This room has ' + room.players.size + '.' }); }
            else { room.game = game; room.teamSize = size; reseat(room); }
          } else room.teamSize = size;
        }
        broadcastRoom(room); break;
      }
      case 'start': {
        if (!room || room.G || room.host !== p.pid) return;
        if (room.game === 'spoils') {
          let bad = false; room.players.forEach(q => { if (!(q.team >= 0 && q.team < spTeams(room.teamSize)) || teamCount(room, q.team) > room.teamSize) bad = true; });
          if (bad) reseat(room);
          try { startSpoils(room); } catch (e) { console.error('spoils start error', e); stopMatch(room); send(ws, { t: 'err', msg: 'Could not start the match.' }); broadcastRoom(room); }
          break;
        }
        if (teamCount(room, 0) > room.bracket || teamCount(room, 1) > room.bracket)
          return send(ws, { t: 'err', msg: 'Too many players on one team for ' + room.bracket + 'v' + room.bracket + '. Pick a bigger bracket or switch teams.' });
        startMatch(room); break;
      }
      case 'leave': leave(p); send(ws, { t: 'left' }); break;
      case 'in': {
        const u = p.unit; if (!u || !room || !room.G) return;
        let mx = +m.mx || 0, my = +m.my || 0; const l = Math.hypot(mx, my); if (l > 1) { mx /= l; my /= l; }
        u.move.x = mx; u.move.y = my;
        if (typeof m.yaw === 'number') u.faceYaw = m.yaw;
        if (typeof m.x === 'number' && typeof m.y === 'number') p.pos = { x: m.x, y: m.y, ack: m.ack | 0 };
        const S = room.G.state;
        const tg = m.tg ? S.units.find(x => x.id === m.tg) : null;
        u.target = tg && tg.alive && tg.team !== u.team && room.G.Combat.visible(u, tg) ? tg : null;
        break;
      }
      case 'cast': {
        const u = p.unit; if (!u || !room || !room.G) return;
        const G = room.G, S = G.state, ab = G.ABILITIES[m.ab]; if (!ab) return;
        const tg = m.tg ? S.units.find(x => x.id === m.tg) : null;
        const pt = Array.isArray(m.pt) && isFinite(m.pt[0]) && isFinite(m.pt[1]) ? { x: +m.pt[0], y: +m.pt[1] } : null;
        if (tg && ab.target === 'enemy' && tg.team !== u.team) u.target = tg;
        try { G.Combat.cast(u, m.ab, tg || (ab.target === 'ally' ? u : null), pt); } catch (e) { console.error('cast error', e); }
        break;
      }
      case 'stop': { const u = p.unit; if (u && room && room.G) room.G.Combat.stopCast(u); break; }
      case 'atk': {
        const u = p.unit; if (!u || !room || !room.G) break;
        if (m.on === 0) { room.G.Combat.stopAttack(u); break; }
        if (m.tg) { const tg = room.G.state && room.G.state.units.find(x => x.id === (m.tg | 0)); if (tg && tg.alive && tg.team !== u.team && room.G.Combat.visible(u, tg)) u.target = tg; }
        room.G.Combat.startAttack(u); break;
      }
      case 'swap': {   // Spoils of War: move an ability to another hotbar key. The loadout is always re-sent, so a refused swap puts the client right again.
        const u = p.unit; if (!u || !room || !room.G || !room.G.Spoils || !room.G.state || room.G.state.mode !== 'spoils') break;
        if (Number.isInteger(m.a) && Number.isInteger(m.b) && m.a >= 0 && m.a <= 6 && m.b >= 0 && m.b <= 6) room.G.Spoils.swap(u, m.a, m.b);
        p.loadVerSent = -1; break;
      }
      case 'drop': {   // Spoils of War: throw an ability away (it becomes a loot orb at the fighter's feet)
        const u = p.unit; if (!u || !room || !room.G || !room.G.Spoils || !room.G.state || room.G.state.mode !== 'spoils') break;
        if (Number.isInteger(m.i) && m.i >= 0 && m.i <= 6 && room.G.Spoils.drop) room.G.Spoils.drop(u, m.i);
        p.loadVerSent = -1; break;
      }
      case 'jump': { const u = p.unit; if (u && room && room.G) room.G.Combat.jump(u); break; }
      case 'dodge': { /* the dodge roll was removed from the game; ignore the message */ break; }
      case 'test': { if (TEST_HOOKS) { try { testHook(p, m); } catch (e) { console.error('test hook error', e); } } break; }
    }
  });
});
// drop dead connections
setInterval(() => { wss.clients.forEach(ws => { ws.ping(); }); }, 20000);

dbLoad();
server.listen(PORT, () => console.log('Rivalborne server listening on port ' + PORT));
