// Regression tests for the online room as a lobby (web/lobby.mjs, web/relay.mjs, web/net.js):
// launches called off, a launch missed while reconnecting, Ready in a fresh room, Quick Race's
// choice of room, and the room's Mods setting. Dev only, no browser and no game:
//   node tools/lobbytest.mjs
// The relay runs in this process on a free local port; the players are plain WebSockets.
import { createServer } from 'node:http';
import { handleUpgrade, LIMIT, servedBuild } from '../web/relay.mjs';
import { LOBBY, AUTO_RACING } from '../web/lobby.mjs';
import { Net } from '../web/net.js';

LIMIT.perIp = 1000; LIMIT.clients = 1000;
// the relay takes only this site's page (relay.mjs notOurPage) and the game build it served
// (servedBuild): the players here look like that page, with that build
const BUILD = 'test:00000000';
servedBuild(BUILD);
const server = createServer().on('upgrade', (req, sock) => {
  req.headers.origin = `http://${req.headers.host}`; req.headers['user-agent'] = 'Mozilla/5.0 (lobbytest)';
  handleUpgrade(req, sock);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `ws://127.0.0.1:${server.address().port}/`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failed = 0, passed = 0;
const check = (ok, what) => { if (ok) passed++; else { failed++; console.log(`  FAIL ${what}`); } };

// a player: its socket, everything it was sent, and a way to wait for a message
async function player(name) {
  const ws = new WebSocket(url);
  const p = { name, ws, got: [], id: null, room: null, waiters: [] };
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data); p.got.push(m);
    for (const w of [...p.waiters]) if (w.test(m)) { p.waiters.splice(p.waiters.indexOf(w), 1); w.done(m); }
  };
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  p.send = (o) => ws.send(JSON.stringify(['create', 'hello', 'quick'].includes(o.t) && !('build' in o) ? { ...o, build: BUILD } : o));
  p.wait = (test, ms = 5000) => new Promise((done, fail) => {
    const old = p.got.find(test); if (old) return done(old);
    const w = { test, done: (m) => { clearTimeout(w.t); done(m); } };
    w.t = setTimeout(() => { p.waiters.splice(p.waiters.indexOf(w), 1); fail(new Error(`${name}: no message in ${ms} ms`)); }, ms);
    p.waiters.push(w);
  });
  p.since = () => { p.got = []; };
  p.welcome = async (msg) => { p.since(); p.send(msg); const w = await p.wait((m) => m.t === 'welcome' || m.t === 'error'); if (w.t === 'error') throw new Error(w.error); p.id = w.id; p.room = w.room; return w; };
  p.close = () => ws.close();
  return p;
}
const phase = (p, ph, ms) => p.wait((m) => m.t === 'phase' && m.phase === ph, ms);
const chatHas = (p, text, ms) => p.wait((m) => m.t === 'chat' && m.line?.text?.includes(text), ms);
// a room of the given players (the first makes it), everyone ready, the owner starts at once
async function launched(ps, opts = {}) {
  await ps[0].welcome({ t: 'create', room: { name: 'test', listed: opts.listed ?? false }, name: ps[0].name, mods: opts.mods });
  for (const p of ps.slice(1)) await p.welcome({ t: 'hello', room: ps[0].room, name: p.name, mustExist: true });
  if (opts.ready === false) return;
  for (const p of ps) { p.since(); p.send({ t: 'me', ready: true }); }
  await phase(ps[0], 'countdown');
  ps[0].send({ t: 'go' });
  return (await phase(ps[0], 'launch', 6000)).launch;
}
async function test(name, f) {
  console.log(name);
  const made = [];
  try { await f((n) => player(n).then((p) => (made.push(p), p))); } catch (e) { failed++; console.log(`  FAIL ${e.message}`); }
  for (const p of made) p.close();
  await sleep(100);
}

await test('a launch is racing once a game says its race is loaded, not when the game has loaded', async (mk) => {
  const [a, b] = [await mk('Anna'), await mk('Bert')];
  const l = await launched([a, b]);
  a.since(); a.send({ t: 'state', state: 'game' }); b.send({ t: 'state', state: 'game' });
  await sleep(300);
  check(!a.got.some((m) => m.t === 'phase' && m.phase === 'racing'), 'loading the game alone makes it racing');
  (l.host === a.id ? a : b).send({ t: 'auto', state: AUTO_RACING });
  await phase(a, 'racing');
  check(true, 'racing');
});

await test('the launch is off when its host leaves', async (mk) => {
  const [a, b, c] = [await mk('Anna'), await mk('Bert'), await mk('Carl')];
  const l = await launched([a, b, c]);
  const host = [a, b, c].find((p) => p.id === l.host), rest = [a, b, c].filter((p) => p !== host);
  for (const p of rest) p.send({ t: 'state', state: 'game' });
  rest[0].since(); host.close();
  await phase(rest[0], 'waiting');
  await chatHas(rest[0], 'its host left');
  const me = rest[0].got.filter((m) => m.t === 'me' && m.id === rest[0].id).at(-1);
  check(me && me.ready === false, 'its players are not ready any more');
});

await test('the launch is off with fewer than 2 players left in it', async (mk) => {
  const [a, b] = [await mk('Anna'), await mk('Bert')];
  const l = await launched([a, b]);
  const host = [a, b].find((p) => p.id === l.host), other = host === a ? b : a;
  host.send({ t: 'state', state: 'game' });
  host.since(); other.close();
  await phase(host, 'waiting');
  await chatHas(host, 'fewer than 2');
  check(true, 'called off');
});

await test('the launch is off when no race starts in time', async (mk) => {
  LOBBY.launchMs = 600;
  const [a, b] = [await mk('Anna'), await mk('Bert')];
  await launched([a, b]);
  a.send({ t: 'state', state: 'game' }); b.send({ t: 'state', state: 'game' });
  await phase(a, 'waiting', 3000);
  await chatHas(a, "didn't start");
  LOBBY.launchMs = 120e3;
  check(true, 'timed out');
});

await test('Ready does not come along into another room on the same socket', async (mk) => {
  const [a, b, c] = [await mk('Anna'), await mk('Bert'), await mk('Carl')];
  await a.welcome({ t: 'create', room: { name: 'A', listed: false }, name: 'Anna' });
  a.send({ t: 'me', ready: true }); await a.wait((m) => m.t === 'me' && m.id === a.id && m.ready);
  a.send({ t: 'leave' }); await sleep(100);
  await b.welcome({ t: 'create', room: { name: 'B', listed: false }, name: 'Bert' });
  b.send({ t: 'me', ready: true }); await sleep(100);
  const w = await a.welcome({ t: 'hello', room: b.room, name: 'Anna', mustExist: true });
  check(w.lobby.members[a.id]?.ready === false, 'ready in the new room without a click');
  b.since(); await sleep(400);
  check(!b.got.some((m) => m.t === 'phase' && m.phase === 'countdown'), 'a countdown started with the carried-over Ready');
  void c;
});

await test("Quick Race skips a room whose player is in the game from the game's own menus", async (mk) => {
  const [a, b, q] = [await mk('Anna'), await mk('Bert'), await mk('Quin')];
  await a.welcome({ t: 'create', room: { name: 'busy', listed: true }, name: 'Anna', mods: false });
  a.send({ t: 'state', state: 'game' });                         // Play, not the room's launch
  await b.welcome({ t: 'create', room: { name: 'open', listed: true }, name: 'Bert', mods: false });
  await sleep(100);
  const w = await q.welcome({ t: 'quick', name: 'Quin', mods: false });
  check(w.room === b.room, `Quick Race chose ${w.room === a.room ? 'the room with a game running' : 'a new room'}`);
  b.close(); await sleep(100);
  q.send({ t: 'leave' }); await sleep(100);
  const w2 = await q.welcome({ t: 'quick', name: 'Quin', mods: false });
  check(w2.room !== a.room, 'with no other room, Quick Race still chose the room with a game running');
});

await test("the room's Mods setting: Quick Race, Ready, and a change after Ready", async (mk) => {
  const [a, b, q] = [await mk('Anna'), await mk('Bert'), await mk('Quin')];
  await a.welcome({ t: 'create', room: { name: 'plain', listed: true }, name: 'Anna', mods: false });
  check((await a.wait((m) => m.t === 'welcome')).lobby.mods === false, 'the room has its creator\'s setting');
  const w = await q.welcome({ t: 'quick', name: 'Quin', mods: true });
  check(w.room !== a.room, 'Quick Race put a player with Mods on in a room with them off');
  await b.welcome({ t: 'hello', room: a.room, name: 'Bert', mustExist: true, mods: true });   // an invite link
  b.send({ t: 'me', mods: true }); b.since(); b.send({ t: 'me', ready: true });
  await chatHas(b, 'Mods off');
  await sleep(100);
  check(!b.got.some((m) => m.t === 'me' && m.id === b.id && m.ready), 'Ready with Mods on in a room with them off');
  b.send({ t: 'me', mods: false }); b.send({ t: 'me', ready: true });
  await b.wait((m) => m.t === 'me' && m.id === b.id && m.ready);
  b.since(); b.send({ t: 'me', mods: true });                    // Mods switched on after Ready
  await b.wait((m) => m.t === 'me' && m.id === b.id && m.ready === false);
  check(true, 'unready after switching Mods on');
});

await test('another game build is refused on Create, Join and Quick Race', async (mk) => {
  const [a, b] = [await mk('Anna'), await mk('Bert')];
  await a.welcome({ t: 'create', room: { name: 'ok', listed: true }, name: 'Anna', mods: false });
  for (const msg of [{ t: 'create', room: { name: 'x', listed: false }, name: 'Bert' }, { t: 'hello', room: a.room, name: 'Bert', mustExist: true }, { t: 'quick', name: 'Bert' }]) {
    b.since(); b.send({ ...msg, build: 'other:11111111' });
    const e = await b.wait((m) => m.t === 'error' || m.t === 'welcome');
    check(e.t === 'error' && e.code === 'version', `${msg.t} with another build: ${e.t} ${e.code || ''}`);
  }
});

// net.js: a launch reaches the page once, live or from the room a reconnect brings back
await test('a launch missed while reconnecting starts once, and one already handled does not again', async () => {
  const n = new Net(); n.send = () => {};
  const seen = [];
  n.addEventListener('launch', (e) => seen.push(e.detail.id));
  const lobby = (launch, ph = 'launch') => ({ phase: ph, launch, members: {}, chat: [], race: {} });
  const L = (id) => ({ id, host: 'h', seats: ['me', 'h'], race: {} });
  n.onMessage({ t: 'welcome', id: 'me', room: 'r', info: {}, token: 't', peers: [], lobby: lobby(null, 'waiting') });
  n.onMessage({ t: 'phase', phase: 'launch', launch: L('one') });
  n.onMessage({ t: 'phase', phase: 'launch', launch: L('one') });
  check(seen.join() === 'one', `live launch: ${seen.join() || 'none'}`);
  // away before the launch: the resumed room has it
  n.lostAt = Date.now() - 1000;
  n.onMessage({ t: 'welcome', resumed: true, id: 'me', token: 't2', info: {}, peers: [], lobby: lobby(L('two')) });
  check(seen.join() === 'one,two', `launch while away: ${seen.join()}`);
  // away after the launch was handled: nothing again
  n.lostAt = Date.now() - 1000;
  n.onMessage({ t: 'welcome', resumed: true, id: 'me', token: 't3', info: {}, peers: [], lobby: lobby(L('two')) });
  n.onMessage({ t: 'phase', phase: 'launch', launch: L('two') });
  check(seen.join() === 'one,two', `handled launch again: ${seen.join()}`);
  // a launch that is already racing when we're back: too late to join
  n.lostAt = Date.now() - 1000;
  n.onMessage({ t: 'welcome', resumed: true, id: 'me', token: 't4', info: {}, peers: [], lobby: lobby(L('three'), 'racing') });
  check(seen.join() === 'one,two', `racing launch started: ${seen.join()}`);
  // new in a room during a launch: not ours
  const m = new Net(); m.send = () => {}; let got = 0;
  m.addEventListener('launch', () => got++); m.addEventListener('launch-other', () => got++);
  m.onMessage({ t: 'welcome', id: 'me', room: 'r', info: {}, token: 't', peers: [], lobby: lobby(L('four')) });
  check(got === 0, 'a newcomer got the launch going on');
});

server.close();
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
