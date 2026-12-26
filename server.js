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
const CLASSES = ['vanguard', 'arcanist', 'shade', 'lightwarden', 'ranger', 'blightcaller'];
const DPS = ['vanguard', 'arcanist', 'shade', 'ranger', 'blightcaller'];
const ANIMS = ['idle', 'run', 'cast', 'attack', 'hit', 'stun', 'dead'];

/* ---------- leaderboard storage ----------
   Records are kept in memory and saved to a database when one is configured (Upstash Redis REST: set the
   UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN environment variables), otherwise to a local file,
   which hosts with temporary disks (e.g. free Render) wipe on every restart. */
const UP_URL = (process.env.UPSTASH_REDIS_REST_URL || '').replace(/\/$/, ''), UP_TOK = process.env.UPSTASH_REDIS_REST_TOKEN || '';
const PERSISTENT = !!(UP_URL && UP_TOK) || !!process.env.LEADERBOARD_PERSISTENT_DISK;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data'), DATA_FILE = path.join(DATA_DIR, 'leaderboard.json'), DB_KEY = 'rivalborne:leaderboard';
let db = { players: {} }, dbReady = false, saveTimer = null;
const lastSolo = new Map();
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
function api(req, res, url) {
  const json = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (url === '/api/leaderboard' && req.method === 'GET') {
    const uid = (/[?&]uid=([a-z0-9]{16,40})/.exec(req.url || '') || [])[1] || '';
    return json(200, { persistent: PERSISTENT,
      solo: { easy: board('solo', 'easy', uid), normal: board('solo', 'normal', uid), hard: board('solo', 'hard', uid) },
      online: { 1: board('online', 1, uid), 2: board('online', 2, uid), 3: board('online', 3, uid) } });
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
function makeEngine(room) {
  const sb = { console, Math, Date, JSON, performance: { now: () => Date.now() }, setTimeout, clearTimeout };
  sb.window = sb;
  vm.createContext(sb);
  scripts.forEach(s => s.runInContext(sb));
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
  const S = G.Engine.newMatchCustom({ bracket: n, difficulty: room.difficulty, slots });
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
      (u.alive ? 1 : 0) | (u.stealth ? 2 : 0) | (u.dash ? 4 : 0), ANIMS.indexOf(u.anim), r2(u.animT), u.attackDur, u.target ? u.target.id : 0, r2(u.gcd), u.tp,
      u.cast ? [u.cast.ab, r2(u.cast.t), u.cast.dur, u.cast.target ? u.cast.target.id : 0] : 0, auras, cds, [u.dr.stun.n, u.dr.incap.n, u.dr.root.n], r2(u.rollT), r2(u.rollYaw), Math.round(u.stam), u.animAb || 0];
  });
  S.projectiles.forEach(p => { if (!p.pid) p.pid = room.pidn++; });
  S.zones.forEach(z => { if (!z.zid) z.zid = room.zid++; });
  return {
    t: 's', n: room.tick, ph: S.sim, pt: r2(S.phaseT), tm: r1(S.time), g: r2(S.gate), d: r2(S.dampening), w: S.winner, u: us,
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
          players: new Map(), G: null, timer: null, events: [] };
        rooms.set(r.code, r); r.players.set(p.pid, p); p.room = r;
        broadcastRoom(r); break;
      }
      case 'join': {
        const r = rooms.get(String(m.code || '').toUpperCase().trim());
        if (!r) return send(ws, { t: 'err', msg: 'No room with that code.' });
        if (r.players.size >= 6) return send(ws, { t: 'err', msg: 'That room is full.' });
        if (room) leave(p);
        p.name = cleanName(m.name); if (CLASSES.includes(m.cls)) p.cls = m.cls; p.uid = typeof m.uid === 'string' ? m.uid : '';
        p.team = teamCount(r, 0) <= teamCount(r, 1) && teamCount(r, 0) < 3 ? 0 : 1;
        r.players.set(p.pid, p); p.room = r;
        broadcastRoom(r); break;
      }
      case 'set': {
        if (!room || room.G) return;
        if (CLASSES.includes(m.cls)) p.cls = m.cls;
        if ((m.team === 0 || m.team === 1) && m.team !== p.team && teamCount(room, m.team) < 3) p.team = m.team;
        if (typeof m.name === 'string') p.name = cleanName(m.name);
        if (room.host === p.pid) {
          if ([1, 2, 3].includes(m.bracket)) room.bracket = m.bracket;
          if (['easy', 'normal', 'hard'].includes(m.difficulty)) room.difficulty = m.difficulty;
        }
        broadcastRoom(room); break;
      }
      case 'start': {
        if (!room || room.G || room.host !== p.pid) return;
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
      case 'atk': { const u = p.unit; if (u && room && room.G) room.G.Combat.startAttack(u); break; }
      case 'jump': { const u = p.unit; if (u && room && room.G) room.G.Combat.jump(u); break; }
    }
  });
});
// drop dead connections
setInterval(() => { wss.clients.forEach(ws => { ws.ping(); }); }, 20000);

dbLoad();
server.listen(PORT, () => console.log('Rivalborne server listening on port ' + PORT));
