// Tests for tournaments (web/cups.mjs, with web/lobby.mjs and web/relay.mjs): points, standings, the
// online ones in real rooms, the async ones over a clock of their own, saving and the end of each.
// Dev only, no browser and no game:
//   node tools/cuptest.mjs [points|online|break|async|dates]      (without: all, one after another)
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleUpgrade, LIMIT, servedBuild, setCups, setPlayers } from '../web/relay.mjs';
import { AUTO_RACING, LOBBY } from '../web/lobby.mjs';
import { cleanSetup, createCups, CUP, placeRows, racePoints, standings } from '../web/cups.mjs';
import { createCupDates, weeklyAt } from '../web/cupdates.mjs';

const which = process.argv[2] || 'all';
const say = console.log; console.log = () => {};                  // the servers' own lines
let failed = 0, passed = 0;
const check = (ok, what) => { if (ok) passed++; else { failed++; say(`  FAIL ${what}`); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dirs = [], tmp = () => { const d = mkdtempSync(join(tmpdir(), 'cuptest-')); dirs.push(d); return d; };
// players as players.mjs has them: a key is a name's, an id "p-<name>"; gone: deleted ones
const gone = new Set(), alias = new Map(), names = new Map();
const fakePlayers = {
  version: 0,
  byToken: (k) => (k && names.has(k) ? { p: k, n: names.get(k) } : null),
  resolve: (p) => { p = alias.get(p) || p; return names.has(p) && !gone.has(p) ? p : null; },
  nameOf(p) { const r = this.resolve(p); return r ? names.get(r) : ''; },
  nameState: () => ({ state: 'free' }), session() {},
  use(k, n) { if (!k) return { error: 'unknown' }; if (!names.has(k)) names.set(k, n || 'Player'); return { pl: { p: k, n: names.get(k) } }; },
};
const race = (x = {}) => ({ type: 'single', track: 0, laps: 2, ...x });
const setup = (n, set = {}, x = {}) => ({ name: 'Test Cup', races: Array.from({ length: n }, (_, i) => race({ track: i % 9 })), set, ...x });

// ---------------------------------------------------------------- points
async function points() {
  say('points: tables, the same time, fastest lap, the last race double');
  const c = { mode: 'online', set: { pts: 'a', fl: 0, last2: false, drop: 0 }, races: [{}, {}, {}] };
  const rows = (o) => placeRows(Object.entries(o).map(([p, t]) => (t ? { p, done: 1, time: t, best: t / 2, laps: [] } : { p, done: 0, time: 0, laps: [] })));
  let r = rows({ a: 1000, b: 900, c: 0 });
  check(r.map((x) => `${x.p}${x.place}`).join() === 'b1,a2,c0', 'places by time, who did not finish has none');
  let p = racePoints(c, 0, r); check(p.get('b') === 10 && p.get('a') === 8 && p.get('c') === 0, 'points');
  p = racePoints({ ...c, set: { ...c.set, fl: 2 } }, 0, r); check(p.get('b') === 12, 'fastest lap');
  p = racePoints({ ...c, set: { ...c.set, last2: true } }, 2, r); check(p.get('b') === 20 && p.get('a') === 16, 'the last race double');
  p = racePoints({ ...c, set: { ...c.set, last2: true } }, 1, r); check(p.get('b') === 10, 'and only the last');
  r = placeRows([{ p: 'x', done: 1, time: 500, at: 9 }, { p: 'y', done: 1, time: 500, at: 5 }]); check(r[0].p === 'y', 'the same time: who drove it first');
  check([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].map((n) => { const o = {}; for (let i = 0; i < 16; i++) o['q' + i] = 100 + i; return racePoints({ ...c, set: { ...c.set, pts: 'c' } }, 0, rows(o)).get('q' + (n - 1)); }).join() === '25,20,16,13,11,10,9,8,7,6,5,4,3,2,1,0', '15 places');

  say('standings: missed races, races that do not count, ties');
  const D = (...rs) => rs.map((o, i) => ({ i, rows: rows(o) }));
  let s = standings(c, D({ a: 10, b: 20 }, { b: 20, z: 10 }), ['a', 'b', 'z']);
  check(s.map((e) => `${e.p}${e.total}`).join() === 'b16,a10,z10' && s[0].wins === 0 && s[1].gap === 6, 'a race missed is 0 points');
  s = standings({ ...c, set: { ...c.set, drop: 1 } }, D({ a: 10, b: 20 }, { b: 20, z: 10 }), ['a', 'b', 'z']);
  check(s[0].total === 10 && s.find((e) => e.p === 'b').total === 8 && s.find((e) => e.p === 'a').drop.join() === '1', 'the worst one goes, a missed race counts as one');
  s = standings({ ...c, set: { ...c.set, drop: 2 } }, D({ a: 10, b: 20 }, { b: 10, a: 20 }), ['a', 'b']);
  check(s[0].total === 18 && !s[0].drop.length, 'nothing goes before more races were driven');
  s = standings(c, D({ a: 10, b: 20, c: 30 }, { c: 10, b: 20, a: 30 }, { b: 5 }), ['a', 'b', 'c']);
  check(s[0].p === 'b' && s[0].total === 26, 'more points');
  s = standings(c, D({ a: 100, b: 200 }, { b: 100, a: 150 }), ['a', 'b']); check(s[0].p === 'a', 'level: the time over both races');
  s = standings({ ...c, races: [{}, {}, {}, {}] }, D({ a: 1, x: 2, b: 3 }, { x: 1, b: 2, a: 3 }), ['a', 'b', 'x']); check(s.map((e) => e.p).join() === 'x,a,b', 'order');
  s = standings({ ...c, set: { ...c.set, pts: 'b' } }, D({ a: 1, b: 2 }, { b: 1, a: 2 }, { a: 1 }, { b: 1 }), ['a', 'b']); check(s[0].total === s[1].total, 'level again');

  say('settings: what the page sends is made into something that can be driven');
  check(cleanSetup(setup(1)) === null && cleanSetup(null) === null && cleanSetup({ races: 'x' }) === null, '2 races at least');
  let q = cleanSetup({ name: '<b>  My\u0000 Cup ', races: Array(30).fill({ track: 99, laps: 3, car: 'nope', cls: 'B' }), set: { pts: 'zz', drop: 9, fl: 5, brk: 99, tries: 2 } });
  check(q.races.length === 20 && q.races[0].track === 0 && q.races[0].laps === 2 && q.races[0].car === '' && q.races[0].cls === 'B', 'races cleaned');
  check(q.name === 'b My Cup' && q.mode === 'online' && q.set.pts === 'a' && q.set.drop === 0 && q.set.brk === 2 && !('tries' in q.set) && q.set.join === true, `settings cleaned (${q.name})`);
  q = cleanSetup({ ...setup(2), mode: 'async' }, 1e12); check(q.set.tries === 1 && q.set.pts === 'c' && q.set.until === 1e12 + 7 * 864e5, 'async: 1 try, 7 days');
  q = cleanSetup({ ...setup(2, { tries: 0, until: 5 }), mode: 'async' }, 1e12); check(q.set.tries === 0 && q.set.until === 1e12 + 3600e3, 'async: as many tries as you like, an hour at least');
}

// ---------------------------------------------------------------- rooms
const BUILD = 'test:00000000';
let url = '', cups = null, cupDir = '';
const socks = [];
async function rooms() {
  if (url) return;
  LIMIT.perIp = 1000; LIMIT.clients = 1000; servedBuild(BUILD); setPlayers(fakePlayers);
  Object.assign(CUP, { minuteMs: 700, startMs: 300, readyMs: 300, lateMs: 300, againMs: 500, shortMs: 700, makePerHour: 1000, open: 1000 });
  const server = createServer().on('upgrade', (req, sock) => { socks.push(sock); req.headers.origin = `http://${req.headers.host}`; req.headers['user-agent'] = 'Mozilla/5.0 (cuptest)'; handleUpgrade(req, sock); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); url = `ws://127.0.0.1:${server.address().port}/`;
  cupDir = tmp(); cups = createCups(cupDir, { players: fakePlayers }); setCups(cups);
}
async function player(name, key = 'p' + name.toLowerCase()) {
  const ws = new WebSocket(url), p = { name, key, got: [], waiters: [], cup: undefined, lobby: null, no: '' };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data); p.got.push(m);
    if (m.t === 'cup') p.cup = m.cup; if (m.t === 'cupno') p.no = m.text; if (m.t === 'welcome') { p.lobby = m.lobby; p.cup = m.lobby.cup; p.race = m.lobby.race; p.phase = m.lobby.phase; }
    if (m.t === 'race') p.race = m.race; if (m.t === 'phase') { p.phase = m.phase; p.launch = m.launch; p.left = m.left; p.owner = m.owner; } if (m.t === 'cuplive') p.live = m.live;
    for (const w of [...p.waiters]) if (w.test(m)) { p.waiters.splice(p.waiters.indexOf(w), 1); w.done(m); }
  };
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  p.sock = socks.at(-1); p.drop = () => p.sock.destroy();
  // (Start a moment later: the others' Ready comes over connections of their own)
  p.send = (o) => (o.do === 'start' && !o.now ? setTimeout(p.send, 60, { ...o, now: 1 }) : raw(o));
  const raw = (o) => ws.send(JSON.stringify(['create', 'hello', 'quick'].includes(o.t) ? { build: BUILD, name, k: key, mods: false, ...o } : o));
  p.until = async (test, what, ms = 4000) => { const t = Date.now(); while (!test()) { if (Date.now() - t > ms) throw new Error(`${name}: ${what} (phase ${p.phase}, cup ${p.cup?.state}/${p.cup?.room?.mode})`); await sleep(10); } };
  p.welcome = async (msg) => { p.got = []; p.send(msg); await p.until(() => p.got.some((m) => m.t === 'welcome' || m.t === 'error'), 'no answer'); const w = p.got.find((m) => m.t === 'welcome' || m.t === 'error'); if (w.t === 'error') throw Object.assign(new Error(w.error), w); p.id = w.id; p.room = w.room; return w; };
  p.chat = (text) => p.got.some((m) => m.t === 'chat' && m.line?.text?.includes(text));
  p.close = () => ws.close();
  return p;
}
const cupOf = (p) => cups.get(p.cup.id);
const ready = (...ps) => { for (const p of ps) p.send({ t: 'me', ready: true }); };
// a tournament's room: the first makes it, the others come in
async function cupRoom(ps, n, set = {}, room = {}) {
  await ps[0].welcome({ t: 'create', room: { name: 'test', ...room }, cup: setup(n, set) });
  for (const p of ps.slice(1)) await p.welcome({ t: 'hello', room: ps[0].room, password: room.password, mustExist: true });
  await ps[0].until(() => ps[0].cup, 'no tournament');
}
// the race that is starting: everyone loads, drives and reports. times: seconds by name, 0 didn't finish,
// 'quit' leaves the room, 'mute' never reports, 'crash' drops without a word
async function drive(ps, times, opt = {}) {
  await ps[0].until(() => ps[0].phase === 'launch', 'no launch').catch((e) => { throw new Error(e.message + ' no: ' + ps[0].no + ' last: ' + JSON.stringify(ps[0].got.slice(-4)).slice(0, 700)); });
  const l = ps[0].launch, inIt = ps.filter((p) => l.seats.includes(p.id)), slots = [l.host, ...l.seats.filter((x) => x !== l.host)];
  for (const p of inIt) p.send({ t: 'state', state: 'game' });
  if (opt.noStart) { for (const p of inIt) p.close(); return l; }
  for (const p of inIt) p.send({ t: 'auto', state: AUTO_RACING, launch: l.id });
  await ps[0].until(() => ps[0].phase === 'racing' || ps[0].closed, 'not racing');
  await sleep(30);
  const laps = opt.laps || 2, T = (n) => (times[n] > 0 ? Math.round(times[n] * 64) : 0), rep = opt.names || {};
  for (const p of inIt) if (T(p.name) && !opt.noLaps) for (let k = 1; k <= laps; k++) p.send({ t: 'lap', launch: l.id, lap: k, ticks: k < laps ? Math.floor(T(p.name) / laps) : T(p.name) - (laps - 1) * Math.floor(T(p.name) / laps), car: 'diab' });
  await sleep(30);
  if (opt.during) await opt.during();
  for (const p of inIt) { if (times[p.name] === 'quit') { p.closed = true; p.close(); } if (times[p.name] === 'crash') p.drop(); }
  await sleep(30);
  const players = slots.map((id, slot) => { const p = inIt.find((x) => x.id === id), t = T(p.name); return { slot, name: rep[p.name] || p.name, car: 'diab', done: t ? 1 : times[p.name] === -1 ? -1 : 0, laps: t ? laps : 1, time: t, best: Math.floor(t / laps) }; });
  if (opt.ai) players.push({ slot: 7, name: '', car: 'fm50', done: 1, laps, time: 640, best: 300 });
  players.sort((a, b) => (b.done === 1) - (a.done === 1) || a.time - b.time);
  for (const p of inIt) {
    if (['quit', 'crash'].includes(times[p.name])) continue;
    const mine = opt.report?.[p.name] ? opt.report[p.name](players) : players;
    if (times[p.name] !== 'mute' && !(opt.mute || []).includes(p.name)) p.send({ t: 'results', launch: l.id, me: slots.indexOf(p.id), players: mine });
    p.send({ t: 'auto', state: 7, launch: l.id }); p.send({ t: 'state', state: 'lobby' });
  }
  return l;
}
const table = (c) => c.table.map((e) => `${c.players[e.p].n}${e.total}`).join();
const row = (c, i, n) => c.races[i].rows.find((r) => c.players[r.p].n === n);

async function test(name, f) {
  say(name); const made = [];
  try { await f((n, k) => player(n, k).then((p) => (made.push(p), p))); } catch (e) { failed++; say(`  FAIL ${e.message}`); }
  for (const p of made) p.close();
  await sleep(60);
}
async function online() {
  await rooms();
  await test('a tournament of three races by itself: set-up, breaks, places, points, the end', async (mk) => {
    const [a, b, c] = [await mk('Anna'), await mk('Bert'), await mk('Carla')];
    await cupRoom([a, b, c], 3, { fl: 1 });
    check(a.cup.state === 'setup' && a.cup.races.length === 3 && a.race.track === 0, 'set up in its room');
    a.send({ t: 'race', race: { track: 5 } }); b.send({ t: 'cup', do: 'start' }); b.send({ t: 'cup', do: 'set', cup: setup(5) }); await sleep(60);
    check(a.race.track === 0 && a.cup.state === 'setup' && a.cup.races.length === 3, 'the race is the tournament\'s; a guest can neither start nor change it');
    a.send({ t: 'cup', do: 'set', cup: setup(3, { fl: 1 }, { rules: { ghosts: 1 }, name: 'Spring Cup' }) }); await sleep(60);
    check(b.cup.name === 'Spring Cup' && b.race.ghosts === 1 && b.cup.set.mods === false, 'the owner changes it, everybody sees it');
    ready(a, b, c); await sleep(200); check(a.phase === 'waiting', 'Ready alone starts nothing before Start');
    a.send({ t: 'cup', do: 'start' }); await drive([a, b, c], { Anna: 100, Bert: 101.5, Carla: 103 });
    await a.until(() => a.cup.races[0].st === 'done' && a.cup.state === 'break', 'race 1 not counted');
    check(table(a.cup) === 'Anna11,Bert8,Carla6' && a.race.track === 1, `after race 1: ${table(a.cup)}`);
    check(row(a.cup, 0, 'Bert').laps.length === 2 && row(a.cup, 0, 'Bert').time === 101.5 * 64 && a.cup.races[0].fast === 'panna', 'laps and times');
    await a.until(() => a.phase === 'countdown', 'no break'); check(a.left > 500 && a.left <= 1400, `the break runs (${a.left})`);
    ready(a, b); await drive([a, b, c], { Anna: 105, Bert: 102 });                 // Carla isn't Ready in time
    await a.until(() => a.cup.races[1].st === 'done', 'race 2 not counted');
    check(table(a.cup) === 'Bert19,Anna19,Carla6' && a.cup.table[0].up === 1, `after race 2, one missed: ${table(a.cup)}`);
    ready(a, b, c); await drive([a, b, c], { Anna: 110, Bert: 109, Carla: 108 }, { ai: true });
    await a.until(() => a.cup.state === 'ended', 'not over');
    check(table(a.cup) === 'Bert27,Anna25,Carla17' && a.cup.how === 'all', `the end, AI cars left out: ${table(a.cup)}`);
    check(a.cup.awards.some((x) => x.k === 'close') && a.cup.stats.tracks.length === 3 && a.cup.stats.players.length === 3, 'awards and numbers');
    a.send({ t: 'race', race: { track: 5 } }); await sleep(60); check(a.race.track === 5, 'the room is a normal one again');
    ready(a, b); await a.until(() => a.phase === 'countdown', 'no countdown after it'); check(a.cup.state === 'ended', 'the result stays up');
  });
  await test('over, and the same room races on: the tournament stays over, the room goes on like any other', async (mk) => {
    const [a, b, c] = [await mk('Anna'), await mk('Bert'), await mk('Carla')];
    await cupRoom([a, b], 2, { join: false }); ready(a, b); a.send({ t: 'cup', do: 'start' });
    for (let i = 0; i < 2; i++) { await drive([a, b], { Anna: 100, Bert: 101 }); await a.until(() => a.cup.races[i].st === 'done', `race ${i + 1}`); ready(a, b); }
    await a.until(() => a.cup.state === 'ended', 'not over');
    const id = a.cup.id, end = a.cup.ended, points = table(a.cup), over = (when) => {
      const saved = JSON.parse(readFileSync(join(cupDir, `${id}.json`), 'utf8')), v = cups.view(cups.get(id));
      check(v.state === 'ended' && saved.state === 'ended' && v.how === 'all' && v.ended === end && table(v) === points, `${when}: still over, the same result (${v.state}, saved ${saved.state}, ${table(v)})`);
    };
    await c.welcome({ t: 'hello', room: a.room, mustExist: true });
    for (let i = 0; i < 2; i++) {
      ready(a, b, c); await a.until(() => a.phase === 'countdown', `extra race ${i + 1}: no countdown`); await sleep(60); a.send({ t: 'go' });
      const l = await drive([a, b, c], { Anna: 100, Bert: 90, Carla: 95 }, { during: async () => over(`during extra race ${i + 1}`) });
      check(l.seats.length === 3, `extra race ${i + 1}: also for who wasn't in the tournament`);
      await a.until(() => a.phase === 'waiting', `extra race ${i + 1}: not over`); await sleep(400); over(`after extra race ${i + 1}`);
      check(a.cup.state === 'ended' && a.cup.room?.mode !== 'results', 'the room shows the result');
    }
    for (const p of [a, b, c]) p.close(); await sleep(150); over('the room closed');
  });
  await test('results by car, not by name: same names, names moved up, a missing report, two games against one', async (mk) => {
    const [a, b, c, d] = [await mk('Anna'), await mk('Bert'), await mk('Carla'), await mk('Dora')];
    await cupRoom([a, b, c, d], 4); ready(a, b, c, d); a.send({ t: 'cup', do: 'start' });
    await drive([a, b, c, d], { Anna: 100, Bert: 101, Carla: 102, Dora: 103 }, { names: { Bert: 'Anna', Dora: 'Carla' } });
    await a.until(() => a.cup.races[0].st === 'done', 'race 1');
    check(a.cup.races[0].rows.map((r) => a.cup.players[r.p].n).join() === 'Anna,Bert,Carla,Dora', 'the wrong names on cars don\'t matter');
    ready(a, b, c, d); await drive([a, b, c, d], { Anna: 100, Bert: 101, Carla: 102, Dora: 103 }, { mute: ['Bert'] });
    await a.until(() => a.cup.races[1].st === 'done', 'race 2'); check(row(a.cup, 1, 'Bert').place === 2 && row(a.cup, 1, 'Bert').time === 101 * 64, 'no report, but every lap sent: finished');
    ready(a, b, c, d); await drive([a, b, c, d], { Anna: 100, Bert: 101, Carla: 102, Dora: 103 }, { report: { Dora: (ps) => ps.map((p) => (p.name === 'Dora' ? { ...p, time: 90 * 64 } : p)) } });
    await a.until(() => a.cup.races[2].st === 'done', 'race 3'); check(row(a.cup, 2, 'Dora').time === 103 * 64 && row(a.cup, 2, 'Dora').mark === 'others' && row(a.cup, 2, 'Dora').place === 4, 'the others\' games agree on another time: theirs counts');
    ready(a, b, c, d); await drive([a, b, c, d], { Anna: 100, Bert: -1, Carla: 0, Dora: 'quit' });
    await a.until(() => a.cup.races[3].st === 'done', 'race 4'); check(row(a.cup, 3, 'Bert').why === 'out' && row(a.cup, 3, 'Carla').why === 'dnf' && row(a.cup, 3, 'Dora').why === 'left' && row(a.cup, 3, 'Bert').pts === 0, 'out, not finished, left: 0 points');
    check(a.cup.state === 'ended' && a.cup.table.length === 4, 'all four in the standings');
  });
  await test('two players who differ: marked. The live order, a new name, a player who comes back', async (mk) => {
    const [a, b] = [await mk('Emil'), await mk('Fritz')];
    await cupRoom([a, b], 3); ready(a, b); a.send({ t: 'cup', do: 'start' });
    await drive([a, b], { Emil: 100, Fritz: 101 }, { report: { Emil: (ps) => ps.map((p) => (p.name === 'Fritz' ? { ...p, time: 105 * 64 } : p)) }, during: async () => {
      check(b.live?.seats.length === 2 && b.live.seats.every((s) => s.lap === 2), 'laps arrive live'); check(cups.view(cupOf(a)).room.live?.race === 0, 'the link shows them too');
    } });
    await a.until(() => a.cup.races[0].st === 'done', 'race 1'); check(row(a.cup, 0, 'Fritz').mark === 'differs' && row(a.cup, 0, 'Fritz').time === 101 * 64, 'marked, their own time counts');
    b.close(); names.set('pfritz', 'Fred'); fakePlayers.version++; const b2 = await mk('Fred', 'pfritz'); await b2.welcome({ t: 'hello', room: a.room, mustExist: true });
    ready(a, b2); await drive([a, b2], { Emil: 103, Fred: 101 });
    await a.until(() => a.cup.races[1].st === 'done', 'race 2'); check(table(a.cup) === 'Emil18,Fred18' || table(a.cup) === 'Fred18,Emil18', `one player, with the new name: ${table(a.cup)}`);
    check(a.cup.table.length === 2, 'not a third one');
  });
  await test('joining later: allowed, or only the players from the first race; Quick Race goes by it', async (mk) => {
    const [a, b, c, q] = [await mk('Gina'), await mk('Hugo'), await mk('Ida'), await mk('Quentin')];
    await cupRoom([a, b], 3, { join: false }); ready(a, b); a.send({ t: 'cup', do: 'start' }); await drive([a, b], { Gina: 100, Hugo: 101 });
    await a.until(() => a.cup.races[0].st === 'done', 'race 1');
    await c.welcome({ t: 'hello', room: a.room, mustExist: true }); ready(c); await sleep(80);
    check(c.chat('only for the players') && !c.got.some((m) => m.t === 'me' && m.id === c.id && m.ready), 'not Ready');
    const w = await q.welcome({ t: 'quick' }); check(w.room !== a.room, 'Quick Race goes elsewhere');
    a.send({ t: 'cup', do: 'pause' }); await a.until(() => a.cup.state === 'paused', 'not paused');
  });
}
async function broken() {
  await rooms();
  await test('nobody finishes: driven again by itself once, then the owner decides; the host who breaks two is not host again', async (mk) => {
    const [a, b, c] = [await mk('Anna'), await mk('Bert'), await mk('Carla')];
    await cupRoom([a, b, c], 3); a.send({ t: 'pin', id: a.id }); a.send({ t: 'pin', id: null });
    ready(a, b, c); a.send({ t: 'cup', do: 'start' });
    let l = await drive([a, b, c], { Anna: 0, Bert: 0, Carla: 0 }); await a.until(() => a.cup.races[0].again === 1, 'not noted');
    check(a.cup.races[0].st === 'todo' && a.chat('Nobody finished'), 'the race doesn\'t count');
    ready(a, b, c); await a.until(() => a.launch?.id !== l.id && a.phase === 'launch', 'not driven again'); l = await drive([a, b, c], { Anna: 0, Bert: 0, Carla: 0 });
    await a.until(() => a.cup.room?.stuck, 'no choice offered'); check(a.phase === 'waiting', 'and it waits');
    b.send({ t: 'cup', do: 'skip' }); await sleep(60); check(a.cup.races[0].st === 'todo', 'not a guest\'s choice');
    a.send({ t: 'cup', do: 'again' }); ready(a, b, c); await drive([a, b, c], { Anna: 100, Bert: 101, Carla: 99 });
    await a.until(() => a.cup.races[0].st === 'done', 'not counted'); check(a.cup.table[0].wins === 1 && a.cup.races[0].again === 2, 'the third time counts');
    a.send({ t: 'cup', do: 'skip' }); await a.until(() => a.cup.races[1].st === 'skip', 'not skipped'); check(a.race.track === 2, 'a race skipped: the next one is set');
  });
  await test('the host leaves in the middle: the race breaks off, and twice is enough for that player', async (mk) => {
    const [a, b, c] = [await mk('Otto'), await mk('Paul'), await mk('Rosa')];
    await cupRoom([a, b, c], 2); ready(a, b, c);
    const cup = cupOf(a); cup.broke = { potto: [1, 2] }; a.send({ t: 'cup', do: 'start' });
    await a.until(() => a.phase === 'launch', 'no launch'); check(a.launch.host !== a.id, 'broke two today: not host');
    await drive([a, b, c], { Otto: 100, Paul: 101, Rosa: 102 }); await a.until(() => a.cup.races[0].st === 'done', 'race 1');
  });
  await test('a launch that never gets going is no race; a tab closed while loading; three times: the owner decides', async (mk) => {
    const [a, b] = [await mk('Sven'), await mk('Tina')]; const was = LOBBY.launchMs; LOBBY.launchMs = 250;
    await cupRoom([a, b], 2, { brk: 1 });
    ready(a, b); a.send({ t: 'cup', do: 'start' });
    for (let k = 0; k < 3; k++) { await a.until(() => a.phase === 'launch', 'no launch ' + k); await a.until(() => a.phase !== 'launch', 'still launching'); if (k < 2) ready(a, b); await sleep(20); }
    await a.until(() => a.cup.room?.stuck, 'not asked'); check(!a.cup.races[0].again && a.cup.races[0].st === 'todo', 'no race counted');
    LOBBY.launchMs = was;
  });
  await test('fewer than two: it waits, then pauses; goes on when they are back; everybody leaves: paused, another day in a new room', async (mk) => {
    const [a, b] = [await mk('Uwe'), await mk('Vera')];
    await cupRoom([a, b], 4); ready(a, b); a.send({ t: 'cup', do: 'start' }); await drive([a, b], { Uwe: 100, Vera: 101 });
    await a.until(() => a.cup.races[0].st === 'done', 'race 1');
    await a.until(() => a.chat('Waiting for 2 players'), 'no word about waiting'); ready(a, b); await drive([a, b], { Uwe: 100, Vera: 99 }); await a.until(() => a.cup.races[1].st === 'done', 'race 2 after waiting');
    await a.until(() => a.cup.state === 'paused', 'not paused', 5000); check(a.phase === 'waiting', 'paused in its room');
    ready(a, b); await sleep(150); check(a.phase === 'waiting', 'Ready doesn\'t start a paused one'); a.send({ t: 'cup', do: 'start' });
    await drive([a, b], { Uwe: 98, Vera: 99 }); await a.until(() => a.cup.races[2].st === 'done', 'race 3'); check(a.cup.days.length === 2 && a.cup.races[2].day === 2, 'a second day');
    const id = a.cup.id; a.close(); b.close(); await sleep(150);
    check(cups.get(id).state === 'paused' && JSON.parse(readFileSync(join(cupDir, id + '.json'), 'utf8')).state === 'paused', 'everyone gone: paused and saved');
    const [c, d, e] = [await mk('Vera'), await mk('Uwe'), await mk('Willi')];
    let err = null; await c.welcome({ t: 'create', room: { name: 'day 2' }, cup: { id } }).catch((x) => { err = x; }); check(err?.code === 'cup' && /owner/.test(err.message), 'only its owner continues it');
    await d.welcome({ t: 'create', room: { name: 'day 2', password: 'x' }, cup: { id } }); await d.until(() => d.cup, 'no cup');
    err = null; const d2 = await mk('Uwe'); await d2.welcome({ t: 'create', room: {}, cup: { id } }).catch((x) => { err = x; }); check(err?.room === d.room, 'one room at a time: told which');
    check(d.cup.races.filter((r) => r.st === 'done').length === 3 && d.race.track === 3, 'the next race is set');
    await e.welcome({ t: 'hello', room: d.room, password: 'x', mustExist: true }); ready(d, e); d.send({ t: 'cup', do: 'start' }); await drive([d, e], { Uwe: 100, Willi: 90 });
    await d.until(() => d.cup.state === 'ended', 'not over'); check(table(d.cup) === 'Uwe36,Vera26,Willi10' && d.cup.races[3].day === 3, `other players on the last day: ${table(d.cup)}`);
  });
  await test('Pause and End from its owner, in a break and during a race', async (mk) => {
    const [a, b] = [await mk('Xaver'), await mk('Yuri')];
    await cupRoom([a, b], 6); ready(a, b); a.send({ t: 'cup', do: 'start' });
    await drive([a, b], { Xaver: 100, Yuri: 101 }, { during: async () => { a.send({ t: 'cup', do: 'pause', next: Date.now() + 864e5 }); await sleep(60); check(b.cup.room.pause, 'after this race'); } });
    await a.until(() => a.cup.state === 'paused', 'not paused after the race'); check(a.cup.races[0].st === 'done' && a.cup.next > Date.now(), 'the race counts, and when it goes on is known');
    ready(a, b); a.send({ t: 'cup', do: 'start' }); await a.until(() => a.phase === 'launch', 'not on'); check(!a.cup.next, 'on again');
    b.send({ t: 'cup', do: 'end' }); await drive([a, b], { Xaver: 100, Yuri: 99 }, { during: async () => { a.send({ t: 'cup', do: 'end' }); await sleep(60); check(a.cup.state === 'race', 'not yet'); } });
    await a.until(() => a.cup.state === 'ended', 'not ended'); check(a.cup.how === 'owner' && a.cup.races.filter((r) => r.st === 'done').length === 2 && a.cup.races[5].st === 'none', 'ended after 2 of 6');
    a.send({ t: 'cup', do: 'make', cup: setup(2, { last2: true }) }); await a.until(() => a.cup?.state === 'setup', 'no second one in the same room');
    ready(a, b); a.send({ t: 'cup', do: 'start' }); await drive([a, b], { Xaver: 100, Yuri: 99 }, { during: async () => { a.send({ t: 'cup', do: 'end', now: true }); } });
    await a.until(() => a.cup === null, 'still there'); check(true, 'ended before a result: gone');
  });
  await test('the owner leaves: the next one runs it; settings stay theirs; add, change and drop races', async (mk) => {
    const [a, b, c] = [await mk('Zoe'), await mk('Adam'), await mk('Bea')];
    await cupRoom([a, b, c], 3); ready(a, b, c); a.send({ t: 'cup', do: 'start' }); await drive([a, b, c], { Zoe: 100, Adam: 101, Bea: 102 });
    await a.until(() => a.cup.races[0].st === 'done', 'race 1');
    a.send({ t: 'cup', do: 'race', race: { track: 8, laps: 4, car: 'f355' } }); a.send({ t: 'cup', do: 'race', i: 1, race: { track: 7 } }); await a.until(() => a.cup.races.length === 4 && a.race.track === 7, 'not changed');
    check(a.cup.races[3].car === 'f355' && a.cup.races[3].laps === 4, 'added'); a.send({ t: 'cup', do: 'race', i: 0, race: { track: 6 } }); await sleep(50); check(a.cup.races[0].track === 0, 'a race driven stays');
    a.close(); await b.until(() => b.owner === b.id, 'no new owner'); b.send({ t: 'cup', do: 'race', i: 1, race: { track: 2 } }); b.send({ t: 'cup', do: 'end' }); await sleep(60); check(b.cup.races[1].track === 7 && b.cup.state !== 'ended', 'not theirs to change');
    ready(b, c); await drive([b, c], { Adam: 100, Bea: 99 }); await b.until(() => b.cup.races[1].st === 'done', 'race 2 without the owner'); b.send({ t: 'cup', do: 'pause' }); await b.until(() => b.cup.state === 'paused', 'can\'t pause');
  });
  await test('the server restarts in a race, a break and the set-up; a damaged file; settings that no longer exist', async (mk) => {
    const d = tmp(), one = createCups(d, { players: fakePlayers }), mkc = (n) => one.make(cleanSetup(setup(3, {}, { name: n })), { p: 'panna', n: 'Anna' }, true);
    const [x, y, z] = [mkc('x'), mkc('y'), mkc('z')]; x.state = 'race'; x.races[0].st = 'done'; x.races[0].rows = [{ p: 'panna', done: 1, time: 6400, best: 3000, place: 1, laps: [] }];
    const raw = (c, f) => writeFileSync(join(d, c.id + '.json'), f);
    const o = JSON.parse(JSON.stringify({ ...x, cache: undefined })); o.races[1].set.track = 77; o.rules.ghosts = 'maybe'; raw(x, JSON.stringify(o)); raw(y, '{"id": bro');
    const over = mkc('over'); raw(over, JSON.stringify({ ...over, cache: undefined, state: 'race', ended: 1e12, how: 'all', races: over.races.map((r) => ({ ...r, st: 'done', rows: o.races[0].rows })) }));
    const two = createCups(d, { players: fakePlayers });
    check(two.get(over.id).state === 'ended' && two.resume(over.id, 'panna').error, 'one that was over already is over, whatever its room did later');
    check(two.get(x.id).state === 'paused' && two.view(two.get(x.id)).table[0].total === 10 && two.get(z.id).state === 'paused', 'paused, with what was driven');
    check(two.get(x.id).races[1].set.track === 0 && two.get(x.id).rules.ghosts === 0, 'unknown settings fall back'); check(!two.get(y.id) && readFileSync(join(d, y.id + '.json'), 'utf8') === '{"id": bro', 'a damaged file is left alone');
    check(two.resume(x.id, 'panna').c && two.resume(x.id, 'pbert').error, 'Continue works at once');
  });
}

// ---------------------------------------------------------------- async, on its own clock
async function async_() {
  let t = Date.UTC(2027, 0, 4, 12); const H = 3600e3, D = 24 * H, clock = { now: () => t, set: () => 0, clear() {} };
  const dir = tmp(), reps = new Set(), c = createCups(dir, { players: fakePlayers, clock, hasReplay: (id) => reps.has(id) });
  CUP.makePerHour = 1000; CUP.open = 1000; CUP.day = 50;
  const post = (who, o) => c.act({ k: who, n: who.slice(1), ...o }, '127.0.0.1', 'PL');
  const make = (set = {}, x = {}, n = 3) => { const [s, r] = post('powner', { do: 'make', cup: { ...setup(n, set), mode: 'async', ...x } }); if (s !== 200) throw new Error(r.text || r.error); return r.id; };
  const view = (id, k) => { const [, r] = post(k || 'pnobody', { do: 'view', id }); return r; };
  // a try: secs of racing on the clock, the laps as the game reports them
  const lapsOf = (secs, n, car, f = 1024) => { const T = Math.round(secs * 64), one = Math.floor(T / n); return Array.from({ length: n }, (_, i) => ({ ticks: i < n - 1 ? one : T - one * (n - 1), f, car })); };
  function go(who, id, i, secs, o = {}) {
    const [s, r] = post(who, { do: 'drive', id, race: i }); if (s !== 200) return r;
    post(who, { do: 'go', id, try: r.try }); t += (o.took ?? secs) * 1000 + 4000;
    const laps = o.laps || lapsOf(secs, r.race.laps, o.car || 'diab', o.f ?? 1024);
    const [, e] = post(who, { do: 'end', id, try: r.try, how: o.how || 'done', time: laps.reduce((a, x) => a + x.ticks, 0), laps, track: r.race.track, of: r.race.laps, pace: o.pace ?? 100, rp: o.rp });
    return { ...e, try: r.try, drive: r };
  }
  names.set('pnobody', 'nobody');
  say('async: made, driven, places, points, replays');
  let id = make(); let v = view(id).cup;
  check(v.state === 'open' && v.set.tries === 1 && v.set.until === t + 7 * D && v.races[0].st === 'todo', 'open at once, 1 try, 7 days');
  let r = go('panna', id, 0, 100, { rp: 'replay00anna' }); check(r.ok && r.place === 1 && r.best && r.drive.race.track === 0 && r.drive.race.car === '', `driven: ${JSON.stringify(r)}`);
  r = go('pbert', id, 0, 99); check(r.place === 1, 'faster'); v = view(id).cup;
  check(v.races[0].rows.map((x) => x.p).join() === 'pbert,panna' && v.races[0].rows[0].pts === 25 && v.races[0].rows[1].rp === undefined, 'the standings as if it ended now');
  reps.add('replay00anna'); fakePlayers.version++; v = view(id).cup; check(v.races[0].rows[1].rp === 'replay00anna' && c.replays().has('replay00anna'), 'with its replay, which is kept');
  check(v.table.map((e) => e.total).join() === '25,20' && v.table[0].pts.join() === '25,,', 'points');
  say('async: one try, and only one');
  r = go('panna', id, 0, 90); check(r.error === 'tries', 'no second one'); check(view(id, 'panna').me.races[0].left === 0 && view(id, 'panna').me.races[1].left === 1, 'and the page knows');
  let [, d1] = post('panna', { do: 'drive', id, race: 1 }); check(d1.ok, 'a ticket'); let [, d2] = post('panna', { do: 'drive', id, race: 1 }); check(d2.ok && d2.try !== d1.try, 'not started: a new one is free');
  let [s0] = post('panna', { do: 'go', id, try: d1.try }); check(s0 === 409, 'the old ticket is gone'); post('panna', { do: 'go', id, try: d2.try });
  let [, d3] = post('panna', { do: 'drive', id, race: 2 }); check(d3.error === 'on', 'two windows at once: no');
  post('panna', { do: 'lap', id, try: d2.try, lap: 1 }); t += 5000; let [, e1] = post('panna', { do: 'end', id, try: d2.try, how: 'left' }); check(e1.state === 'quit', 'the page closed: used up');
  check(view(id, 'panna').me.races[1].left === 0 && view(id, 'pbert').me.races[1].left === 1, 'no tries left, others have theirs');
  const log = view(id, 'powner').me.log; check(log[0].why === 'left' && log[0].lap === 1 && !view(id, 'pbert').me.log, 'its owner sees what happened, nobody else');
  check(post('pbert', { do: 'back', id, try: d2.try })[0] === 403, 'only the owner gives a try back'); post('powner', { do: 'back', id, try: d2.try }); check(view(id, 'panna').me.races[1].left === 1 && view(id, 'panna').me.races[1].tries[0].back, 'given back, and shown');
  r = go('panna', id, 1, 100, { how: 'fail' }); check(r.state === 'quit' || r.state === 'fail', 'fail');
  say('async: before the start line, crashes, a try restarted');
  id = make(); let [, x1] = post('panna', { do: 'drive', id, race: 0 }); post('panna', { do: 'end', id, try: x1.try, how: 'fail' }); check(view(id, 'panna').me.races[0].left === 1, 'the game didn\'t load: no try used');
  r = go('panna', id, 0, 50, { how: 'crash' }); check(r.back && view(id, 'panna').me.races[0].left === 1, 'a crash gives it back'); r = go('panna', id, 0, 50, { how: 'crash' }); check(!r.back && view(id, 'panna').me.races[0].left === 0, 'once');
  r = go('panna', id, 1, 50, { how: 'restart' }); check(view(id, 'panna').me.races[1].left === 0, 'restarted: used up');
  say('async: what does not fit does not count');
  id = make({ tries: 0 }, { races: [race({ cls: 'B' }), race({ car: 'fm50' }), race({ night: 1, dir: 'back', laps: 4 }), race()], rules: { instant: 0, gears: 0, tuning: 0 } });
  const bad = (i, secs, o, why) => { const x = go('panna', id, i, secs, o); check(x.bad && x.bad.includes(why), `${why}: ${JSON.stringify(x)}`); };
  bad(0, 100, { car: 'diab' }, 'class'); bad(1, 100, { car: 'f355' }, 'another car'); bad(3, 100, { f: 1024 | 16 }, 'instant'); bad(3, 100, { f: 32 }, 'AT+'); bad(3, 100, { f: 1024 | 256 }, 'tuned'); bad(3, 100, { f: 1024 | 64 }, 'mods'); bad(3, 100, { f: 1024 | 128 }, 'cheat'); bad(2, 200, { f: 1024 }, 'another race');
  bad(3, 100, { car: 'go12' }, 'another car'); bad(3, 100, { laps: [{ ticks: 3000, f: 1024, car: 'diab', as: 1 }, { ticks: 3000, f: 1024, car: 'diab', as: 1 }] }, 'assists'); bad(3, 100, { took: 60 }, 'clock'); bad(3, 100, { laps: lapsOf(100, 1, 'diab') }, 'fit together');
  check(!view(id).cup.races[3].rows, 'none of them in the standings'); r = go('panna', id, 2, 240, { f: 1024 | 1 | 4 }); check(r.place === 1, 'night, backward, 4 laps: right'); r = go('panna', id, 1, 100, { car: 'fm50' }); check(r.place === 1, 'the one car for everyone');
  id = make({ mods: true }, { rules: { gofast: 1, cheatCars: 'pick', aBrake: 1 } }); r = go('panna', id, 0, 100, { f: 1024 | 64 | 128, car: 'go03' }); check(r.place === 1, 'mods and cheat cars where they are allowed');
  say('async: driving assists: off, on for everyone, up to each player');
  const aided = (as) => ({ laps: lapsOf(100, 2, 'diab', 1024 | (as ? 2048 : 0)).map((l) => ({ ...l, as })) });
  id = make({ tries: 0 }, { rules: { aBrake: 1, aTraction: 'pick', aLine: 'pick', aNav: 'maybe' } }); v = view(id).cup;
  check(v.rules.aBrake === 1 && v.rules.aTraction === 'pick' && v.rules.aCollision === 0 && v.rules.aNav === 0, 'kept as set');
  r = go('panna', id, 0, 100, aided(1 | 4)); check(r.place === 1 && r.drive.race.aTraction === 'pick', `with traction: ${JSON.stringify(r)}`); r = go('pbert', id, 0, 100, aided(1)); check(r.place === 2, 'without');
  v = view(id).cup; check(v.races[0].rows[0].as === 5 && v.races[0].rows[1].as === 1, 'the results say which'); r = go('pcarl', id, 0, 100, aided(4 | 2)); check(r.bad === 'driving assists', 'one that is off: doesn\'t count');
  check(createCups(dir, { players: fakePlayers }).get(id).rules.aTraction === 'pick', 'and after a restart');
  check(cleanSetup({ ...setup(3), mode: 'online', rules: { aTraction: 'pick', aBrake: 1 } }).rules.aTraction === 0, 'online: the same for everyone, so off or on only');
  say('async: best of several tries, the same time, a slow game');
  id = make({ tries: 3 }); go('panna', id, 0, 100); r = go('panna', id, 0, 98); check(r.best && r.was === 100 * 64, 'better'); r = go('panna', id, 0, 99); check(!r.best && view(id).cup.races[0].rows[0].time === 98 * 64, 'the best one counts'); check(c.get(id).tries.filter((x) => x.laps).length === 1, 'only its laps are kept');
  t += 1000; r = go('pbert', id, 0, 98, { pace: 80 }); v = view(id).cup; check(v.races[0].rows[0].p === 'panna' && v.races[0].rows[1].slow === 80, 'the same time: first come; a slow game is marked');
  say('async: a time struck out and put back');
  const tid = v.races[0].rows[0].id; post('powner', { do: 'strike', id, try: tid }); v = view(id).cup; check(v.races[0].rows[0].p === 'pbert' && v.races[0].rows[1].time === 99 * 64, 'the next best counts'); post('powner', { do: 'strike', id, try: tid, on: false }); check(view(id).cup.races[0].rows[0].p === 'panna', 'put back');
  say('async: more or fewer tries, never fewer than used; a later end');
  check(view(id, 'powner').me.most === 3 && post('powner', { do: 'tries', id, tries: 2 })[1].error === 'used' && post('powner', { do: 'tries', id, tries: 5 })[0] === 200 && post('powner', { do: 'tries', id, tries: 0 })[0] === 200 && post('powner', { do: 'tries', id, tries: 3 })[0] === 200 && post('powner', { do: 'tries', id, tries: 4 })[0] === 409, 'up, and back down to what was used');
  const until = view(id).cup.set.until; post('powner', { do: 'until', id, until: until + D }); check(view(id).cup.set.until === until + D, 'later'); check(post('panna', { do: 'until', id, until: until + 2 * D })[0] === 403, 'by its owner');
  say('async: the end date in the middle of a race, late results, results twice');
  id = make({}, {}, 2); go('panna', id, 0, 100); const end = view(id).cup.set.until; t = end - 60e3; let [, l1] = post('pbert', { do: 'drive', id, race: 0 }); post('pbert', { do: 'go', id, try: l1.try }); t = end + 5e3; c.sweep(); check(view(id).cup.state === 'open', 'somebody is still driving'); check(post('pcarl', { do: 'drive', id, race: 0 })[1].error === 'over', 'nobody starts any more');
  t = end + 40e3; const lb = lapsOf(95, 2, 'diab'), res = { do: 'end', id, try: l1.try, how: 'done', time: 95 * 64, laps: lb, track: 0, of: 2, pace: 100 }; let [, l2] = post('pbert', res); check(l2.place === 1, 'their time counts'); [, l2] = post('pbert', res); check(l2.ok && view(id).cup.races[0].rows.length === 2, 'sent twice: once'); c.sweep(); v = view(id).cup; check(v.state === 'ended' && v.how === 'date' && v.races[1].st === 'todo', 'then it is over');
  id = make({}, {}, 2); go('panna', id, 0, 100); let [, q1] = post('pbert', { do: 'drive', id, race: 0 }); post('pbert', { do: 'go', id, try: q1.try }); t += 10 * 60e3; c.sweep(); check(view(id, 'pbert').me.races[0].tries[0].state === 'lost', 'gone quiet: lost'); let [, q2] = post('pbert', { do: 'end', id, try: q1.try, how: 'done', time: 95 * 64, laps: lb, track: 0, of: 2, pace: 100 }); check(q2.place === 1, 'the internet was gone: the result still counts');
  say('async: ended by its owner, before and after a result; deleted; who is deleted or became one');
  names.set('panna2', 'Anna2'); id = make({ tries: 5 }); go('panna', id, 0, 100); go('panna2', id, 0, 90); go('pbert', id, 0, 95); alias.set('panna2', 'panna'); fakePlayers.version++; v = view(id).cup; check(v.races[0].rows.length === 2 && v.races[0].rows[0].p === 'panna', 'two keys, one player now'); gone.add('pbert'); fakePlayers.version++; check(view(id).cup.players[view(id).cup.races[0].rows[1].p].n === 'a player', 'a deleted player has no name'); gone.delete('pbert');
  check(post('powner', { do: 'finish', id })[0] === 200 && view(id).cup.state === 'ended' && view(id).cup.how === 'owner', 'ended'); check(post('pbert', { do: 'drive', id, race: 1 })[1].error === 'over', 'over is over'); check(post('powner', { do: 'back', id, try: 'x' })[0] === 409, 'and stays as it is');
  id = make(); const [, g] = post('powner', { do: 'finish', id }); check(g.gone && post('pbert', { do: 'view', id })[0] === 404, 'nothing driven: gone'); id = make(); go('panna', id, 0, 100); check(post('panna', { do: 'delete', id })[0] === 403 && post('powner', { do: 'delete', id })[0] === 200 && !c.get(id), 'deleted by its owner only');
  say('chat: who writes, who deletes, speed, words, a restart, the end');
  id = make(); const say1 = (who, text) => { t += 1500; return post(who, { do: 'say', id, text }); }, chat = (who, v) => post(who, { do: 'chat', id, v })[1].chat;
  check(chat('pnobody').lines.length === 0, 'empty'); let [cs, cr] = say1('panna', '  hello\u202e  all '); check(cs === 200 && cr.chat.lines[0].text === 'hello all' && cr.chat.lines[0].p === 'panna' && cr.chat.lines[0].cc === 'PL', 'written, cleaned: ' + JSON.stringify(cr));
  const seen = cr.chat.v; check(!chat('pbert', seen).lines && chat('pbert').lines.length === 1 && chat('pbert').me === 'pbert', 'only what is new'); say1('pbert', 'hi panna'); check(chat('panna', seen).lines.length === 2, 'something new: all of it');
  check(post('pbert', { do: 'say', id, text: 'at once' })[0] === 429, 'a line a second'); t += 1500; check(post('pbert', { do: 'say', id, text: 'hi panna' })[0] === 429, 'the same again'); check(post('pbert', { do: 'say', id, text: '   ' })[0] === 429, 'nothing'); check(/^\*+ you$/.test(say1('pcarl', 'n4zi you')[1].chat.lines.at(-1).text), 'words');
  const [l0, l1x] = chat('panna').lines; check(post('pbert', { do: 'unsay', id, line: l0.i })[0] === 403 && post('pbert', { do: 'unsay', id, line: l1x.i })[0] === 200 && chat('panna').lines.length === 2, 'only their own'); check(chat('powner').mod && !chat('panna').mod && post('powner', { do: 'unsay', id, line: l0.i })[1].chat.lines.length === 1, 'the owner: any');
  c.keeper('pbert'); check(chat('pbert').mod, 'the site\'s keeper too'); c.keeper('');
  check(createCups(dir, { players: fakePlayers, clock }).act({ do: 'chat', id }, '1.1.1.1', '')[1].chat.lines.length === 1 && view(id).cup.name, 'there after a restart'); check(c.brief(c.get(id)).chat === 1, 'counted in the lists');
  for (let k = 0; k < 215; k++) { t += 4000; post('panna', { do: 'say', id, text: 'line ' + k }); } check(chat('panna').lines.length === 200 && chat('panna').lines.at(-1).text === 'line 214', 'the newest 200');
  go('panna', id, 0, 100); post('powner', { do: 'finish', id }); check(say1('panna', 'well done')[0] === 200, 'after the end'); t += 8 * D; check(say1('panna', 'still?')[0] === 409 && chat('panna').closed, 'closed after a week'); check(existsSync(join(dir, id + '.chat.json')), 'a file of its own'); post('powner', { do: 'delete', id }); check(!existsSync(join(dir, id + '.chat.json')), 'deleted with it');
  say('limits: tries a day, tournaments at once and an hour; lists');
  CUP.day = 3; id = make({ tries: 0 }); for (let k = 0; k < 3; k++) go('panna', id, 0, 100 - k); check(go('panna', id, 0, 90).error === 'day', 'enough for today'); t += D; check(go('panna', id, 0, 90).ok, 'tomorrow again'); CUP.day = 50;
  CUP.open = c.cups.size; const [s1, m1] = post('powner', { do: 'make', cup: { ...setup(2), mode: 'async' } }); CUP.open = 2; const [s2, m2] = post('powner', { do: 'make', cup: { ...setup(2), mode: 'async' } }); check(s2 === 429 && /aren't over/.test(m2.text), `not too many at once (${s1})`); CUP.open = 1000;
  id = make({}, { listed: false }); go('panna', id, 0, 100); check(c.previewText(c.get(id)).index === false && c.get(id).listed === false, 'by link only: not listed'); id = make({}, { name: 'Shown' }); go('panna', id, 0, 100); check(/Shown: anna leads after 1 of 3/i.test(c.previewText(c.get(id)).title), c.previewText(c.get(id)).title);
  say('online ones nobody drives any more');
  const on = c.make(cleanSetup(setup(3), t), { p: 'powner', n: 'owner' }, true), on2 = c.make(cleanSetup(setup(3), t), { p: 'powner', n: 'owner' }, true); on2.state = 'paused'; on2.races[0] = { ...on2.races[0], st: 'done', rows: [{ p: 'panna', done: 1, time: 6400, place: 1, laps: [] }] };
  t += 3 * D; c.sweep(); check(!c.get(on.id) && c.get(on2.id).state === 'paused', 'never raced: gone after 2 days; the other waits'); t += 28 * D; c.sweep(); check(c.get(on2.id).state === 'ended' && c.get(on2.id).how === 'idle', '30 days without a race end it');
  const again = createCups(dir, { players: fakePlayers, clock }); check(again.cups.size === c.cups.size && JSON.stringify(again.view(again.get(on2.id))) === JSON.stringify(c.view(c.get(on2.id))), 'all of it is on disk');
}

// ---------------------------------------------------------------- dates: reminders, Discord, the weekly one
async function dates() {
  let t = new Date(2027, 0, 6, 12).getTime(); const H = 3600e3, D = 24 * H, clock = { now: () => t, set: () => 0, clear() {} };     // a Wednesday
  const dir = tmp(), c = createCups(dir, { players: fakePlayers, clock });
  CUP.makePerHour = 1000; CUP.open = 1000; CUP.day = 50;
  const post = (who, o) => c.act({ k: who, n: who.slice(1), ...o }, '127.0.0.1', 'PL');
  for (const n of ['owner', 'anna', 'bert', 'cid']) names.set('p' + n, n[0].toUpperCase() + n.slice(1));
  const go = (who, id, i, secs, o = {}) => {
    const [, r] = post(who, { do: 'drive', id, race: i }); if (!r.ok) return r;
    post(who, { do: 'go', id, try: r.try }); t += secs * 1000 + 4000;
    const T = secs * 64, laps = [T / 2, T / 2].map((ticks) => ({ ticks, f: 1024 | (r.race.dir === 'back' ? 1 : 0) | (r.race.mirror ? 2 : 0) | (r.race.night ? 4 : 0) | (r.race.weather ? 8 : 0), car: 'diab' }));
    return post(who, { do: 'end', id, try: r.try, how: o.how || 'done', time: T, laps, track: r.race.track, of: 2, pace: 100 })[1];
  };
  // push as push.mjs has it, with players' ids for the subscriptions
  const subs = new Map(); let sent = [], all = [], hooks = null;
  const push = { setCups: (x) => { hooks = x; }, waiting: (id) => (subs.get(id) || []).length > 0, forget: (id) => subs.delete(id), notify: (m) => all.push(m), remind: async (id, f) => { for (const p of subs.get(id) || []) { const m = f(p); if (m) sent.push([p, m.title, m.body, m.url]); } } };
  let news = [], up = true; const disc = { post: async (x) => { if (up) news.push(x); return up; } };
  const make2 = (more = {}) => createCupDates({ dir, cups: c, push, news: disc, now: () => t, log() {}, ...more });
  let d = make2();
  const make = (days, set = {}, x = {}) => post('powner', { do: 'make', cup: { ...setup(3, { until: t + days * D, ...set }), mode: 'async', ...x } })[1].id;
  const tick = async () => { sent = []; c.sweep(); await d.tick(); return sent.map((x) => x.slice(0, 3).join('|')).join('\n'); };

  say('dates: a day before an async one ends, once, with what each one has left');
  let id = make(7); subs.set(id, ['panna', 'pbert', 'pcid', '']); go('panna', id, 0, 100); for (const i of [0, 1, 2]) go('pbert', id, i, 90);
  check(hooks.open(id) && !hooks.open('zzzzzzzz') && hooks.player('panna') === 'panna' && hooks.player('x') === '', 'only for one that is on');
  check(await tick() === '', 'not yet'); t = c.get(id).set.until - 25 * H; check(await tick() === '', 'not a day before yet');
  t += H + 60e3; let s = await tick();
  check(/^panna\|Test Cup ends in 24 hours\|You have 2 of 3 races left to drive\.$/m.test(s) && !/pbert/.test(s) && /^pcid\|.*\|3 races to drive/m.test(s) && /^\|Test Cup ends in 24 hours\|3 races/m.test(s), `who gets what:\n${s}`);
  check(await tick() === '', 'once'); d = make2(); check(await tick() === '', 'also after a restart');
  post('powner', { do: 'until', id, until: t + 3 * D }); check(await tick() === '', 'moved: not now'); t = c.get(id).set.until - 23 * H; check(/ends in 23 hours/.test(await tick()), 'but a day before the new end');
  say('dates: the result, to everyone who waited and to Discord');
  go('pcid', id, 0, 95); news = []; up = false; t = c.get(id).set.until + 40 * 60e3; s = await tick();
  check(c.get(id).state === 'ended' && /^pbert\|You won Test Cup\|See every race/m.test(s) && /^panna\|Bert won Test Cup\|You came 3rd of 3 with 16 points\./m.test(s) && /^\|Bert won Test Cup\|See/m.test(s), `the result:\n${s}`);
  check(!news.length && !subs.has(id), 'Discord was away; nobody waits any more'); up = true; await tick(); check(!news.length, 'not again at once'); t += 6 * 60e3; s = await tick(); check(news.length === 1 && s === '', 'then Discord, once'); t += 6 * 60e3; await tick(); check(news.length === 1, 'really once');
  check(/\*\*Bert\*\* won \*\*Test Cup\*\* with 75 points/.test(news[0]) && /2\. Cid 20 · 3\. Anna 16 \(3 players, 3 races\)/.test(news[0]) && news[0].includes(`<https://nfs3.xyz/cup/${id}>`), `its text: ${news[0]}`);
  news = []; id = make(2, {}, { listed: false }); go('panna', id, 0, 100); go('pbert', id, 0, 99); t += 3 * D; await tick(); check(c.get(id).state === 'ended' && !news.length, 'by link only: not on Discord');
  id = make(2); go('panna', id, 0, 100); t += 3 * D; await tick(); check(c.get(id).state === 'ended' && !news.length, 'nor somebody alone');
  id = make(2, {}, { name: '@everyone [x](https://evil.example) **b**' }); names.set('pevil', '<@1> evil.example'); go('pevil', id, 0, 100); go('pbert', id, 0, 99); t += 3 * D; await tick(); check(news.length === 1 && !/@|evil\.example|\]\(|<@|\*\*b\*\*/.test(news[0]), `unsafe text: ${news[0]}`);
  id = make(1); subs.set(id, ['panna']); check(await tick() === '', 'open for a day only: no word of its end');
  id = make(7); go('panna', id, 0, 100); go('pbert', id, 0, 99); news = []; t = c.get(id).set.until + 3 * D; c.get(id).ended = 1; const cc = c.get(id); cc.state = 'ended'; cc.how = 'date'; cc.ended = t - 2 * D; await tick(); check(!news.length, 'an old result is no news');

  say('dates: an online one: its date, before it, its room');
  const on = c.make(cleanSetup(setup(3), t), { p: 'powner', n: 'Owner' }, true); subs.set(on.id, ['powner', 'panna']);
  check(post('panna', { do: 'next', id: on.id, next: t + 3 * D })[0] === 403 && post('powner', { do: 'next', id: on.id, next: t + 3 * D })[0] === 200 && c.view(on).next === t + 3 * D, 'its owner sets the date');
  check(c.act({ do: 'view', id: on.id }, '', '')[1].cup.next && (post('powner', { do: 'next', id: on.id, next: t + 99 * D }), c.view(on).next === undefined), 'not years ahead'); post('powner', { do: 'next', id: on.id, next: t + 3 * D });
  t = on.next - 31 * 60e3; check(await tick() === '' && c.get(on.id), 'waits for its date, 3 days without a race'); t += 2 * 60e3; s = await tick();
  check(/^powner\|Test Cup starts in 29 minutes\|Open its room/m.test(s) && /^panna\|Test Cup starts in 29 minutes\|3 races to go/m.test(s), `half an hour before:\n${s}`); check(await tick() === '', 'once');
  const room = { code: 'abcd', members: new Map(), max: 8, race: {} }, api = Object.fromEntries(['say', 'recount', 'setRace', 'stop', 'cup', 'live', 'free'].map((k) => [k, () => {}])), drv = c.attach(room, on, { ...api, ready: () => [] });
  s = await tick(); check(s === 'panna|Test Cup starts now|Its room is open, 3 races to go. Click to join.', `its room:\n${s}`); check(await tick() === '', 'once a room');
  drv.act({ p: 'powner', name: 'Owner', json() {} }, { do: 'next', next: t + 5 * D }); check(on.next === t + 5 * D, 'the date from the room'); drv.act({ p: 'panna', name: 'Anna', json() {} }, { do: 'next', next: t + 6 * D }); check(on.next === t + 5 * D, 'only its owner');
  drv.onGone(); t = on.next + 3 * D; await tick(); check(!c.get(on.id), 'never raced: gone 2 days after its date');

  say('dates: the weekly one');
  check(weeklyAt('sun 25:00') === null && weeklyAt('') === null && new Date(weeklyAt('sun 21:00')(new Date(2027, 0, 10, 21, 0, 1).getTime())).getDate() === 17, 'its time');
  check(await tick() === '' && !d.weekly(), 'none without weekly.json');
  writeFileSync(join(dir, 'weekly.json'), '{"at":"sun 21:00","owner":"powner"}'); t = new Date(2027, 3, 8, 12).getTime(); news = []; all = []; d = make2(); await tick();
  const w = d.weekly(), v = w && c.view(w); check(w && v.name === 'Weekly Cup 1' && v.weekly === 1 && v.owner.n === 'nfs3.xyz' && !v.owner.p && v.races.length === 4 && new Set(v.races.map((r) => r.track)).size === 4 && v.set.tries === 3 && v.rules.tuning === 0, 'made by itself');
  check(new Date(w.set.until).toString().startsWith('Sun Apr 11 2027 21:00'), `until Sunday evening: ${new Date(w.set.until)}`); check(all.length === 1 && all[0].url === `/#cup=${w.id}`, 'a push for everyone'); check(news.length === 1 && /Weekly Cup 1\*\* is open until <t:\d+:F>\. 4 races.*3 tries/.test(news[0]), `on Discord: ${news[0]}`);
  await tick(); d = make2(); await tick(); check([...c.cups.values()].filter((x) => x.weekly).length === 1 && news.length === 1, 'one, also after a restart'); const n0 = CUP.open; CUP.open = 1; check(c.mayMake('1.1.1.1', 'powner') === '' || [...c.cups.values()].some((x) => !x.weekly && x.state !== 'ended' && x.owner === 'powner'), 'it isn\'t one of its owner\'s five'); CUP.open = n0;
  check(post('powner', { do: 'view', id: w.id })[1].me.own && !post('panna', { do: 'view', id: w.id })[1].me.own, 'who looks after it'); go('panna', w.id, 0, 100); go('pbert', w.id, 1, 100);
  t = w.set.until + 5e3; news = []; await tick(); const w2 = d.weekly(); check(w.state === 'ended' && w2.name === 'Weekly Cup 2' && w2.set.until - w.set.until === 7 * D && news.length === 2 && w2.races.every((r) => r.set.cls === 'B' && !w.races.some((q) => q.set.track === r.set.track)), `then the next: ${news.join('\n')}`);
  post('powner', { do: 'delete', id: w2.id }); await tick(); check(!d.weekly(), 'deleted: not again this week'); t = w2.set.until + 5e3; await tick(); check(d.weekly()?.name === 'Weekly Cup 3', 'the next week again');
  t = new Date(2027, 2, 21, 21, 0, 5).getTime(); check(new Date(weeklyAt('sun 21:00')(t + 3 * D)).getHours() === 21, 'over the clock change');
}

const parts = { points, online, break: broken, async: async_, dates };
for (const [k, f] of Object.entries(parts)) if (which === 'all' || which === k) try { await f(); } catch (e) { failed++; say(`  FAIL ${e.stack}`); }
for (const d of dirs) rmSync(d, { recursive: true, force: true });
say(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
