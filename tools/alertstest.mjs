// Tests for the daily race's times and the notifications (web/push.mjs), and the open rooms and the
// tournaments' news on Discord (web/discord.mjs).
// No network: Discord is a stand-in.   node tools/alertstest.mjs
import { createECDH, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPush, dailyRace } from '../web/push.mjs';
import { ALERT, alertText, createAlerts, createNews, plain } from '../web/discord.mjs';
import { DEFAULT_RACE, SPEC } from '../web/lobby.mjs';

let failed = 0, passed = 0;
const check = (ok, what) => { if (ok) passed++; else { failed++; console.log(`  FAIL ${what}`); } };
const day = (h, m = 0, d = 10) => new Date(2027, 0, d, h, m).getTime();

{ // ---- the daily race
  let t = day(12); const sent = [], opt = { now: () => t, every: false };
  for (const bad of ['', '25:00', '20:60', '20:00,', 'x']) check(dailyRace(bad, null, opt) === null, `"${bad}" was taken`);
  const d = dailyRace('20:00,02:00', (m) => sent.push(m), opt);
  check(d.next() === day(20), 'at noon the evening race is next');
  check(d.starts()[1] === day(2, 0, 11), 'the night race is tomorrow');
  t = day(20, 30); check(d.next() === day(20), 'live for an hour');
  t = day(21, 1); check(d.next() === day(2, 0, 11), 'then the night race');
  for (t = day(12); t < day(12, 0, 11); t += 30e3) d.tick();
  check(sent.length === 4 && sent.every((m) => m.url === '/#race'), `a day sends 4 pushes: ${sent.length}`);
  const late = dailyRace('23:30', null, opt); t = day(0, 10, 11);
  check(late.next() === day(23, 30, 10), 'a race before midnight is still on after it');
}

const room = (code, o = {}) => ({ code, name: 'x', host: 'Ann', locked: false, max: 8, created: 0, racing: false, players: [{ name: 'Ann' }], race: { ...DEFAULT_RACE, phase: 'waiting' }, ...o });
{ // ---- the text can't carry a mention, a link or formatting
  const s = alertText(room('abc', { host: '@everyone [x](https://evil.example) **b** <@1>', name: 'https://evil.example' }), 'https://s/', 'GAME');
  check(!/@|evil\.example|\]\(|<@/.test(s), `unsafe text: ${s}`);
  check(s.includes('<https://s/#room=abc>') && s.includes('GAME') && s.includes(SPEC.find((x) => x.key === 'track').opts[0][1]) && s.includes('2 laps'), `link and track: ${s}`);
}
{ // ---- the message's life
  const dir = mkdtempSync(join(tmpdir(), 'alerts-'));
  writeFileSync(join(dir, 'token'), 'T'); writeFileSync(join(dir, 'alerts.json'), '{"channel":"123"}');
  let t = 1e6, rooms = [], calls = [], status = 200, id = 100;
  const fetchFn = async (url, o) => { calls.push([o.method, url.split('/messages')[1], o.body && JSON.parse(o.body)]); return { ok: status < 400, status, json: async () => ({ id: String(++id) }) }; };
  const make = () => createAlerts(dir, { site: 'https://s/', game: 'GAME', list: () => rooms, fetchFn, now: () => t, log() {} });
  const a = make(), step = async (ms = 0) => { t += ms; calls = []; await a.tick(); return calls.map((c) => c[0]).join(); };
  rooms = [room('r1', { created: t }), room('pw', { locked: true })];
  check(await step() === '', 'a room that just opened waits');
  check(await step(ALERT.waitMs) === 'POST' && calls[0][2].allowed_mentions.parse.length === 0, 'then it is posted');
  check(await step(15e3) === '', 'nothing changed, nothing sent');
  rooms[0].players.push({ name: 'Bob' }); check(await step(15e3) === 'PATCH', 'a player more');
  rooms[0].racing = true; check(await step(15e3) === 'PATCH' && /racing now/.test(calls[0][2].content), 'racing');
  const b = make(); calls = []; await b.tick(); check(calls[0]?.[0] === 'DELETE', 'a restarted server removes the old message');
  rooms = []; check(await step(15e3) === 'DELETE' && !existsSync(join(dir, 'alerts-live.json')), 'closed: removed');
  rooms = [room('r2', { created: t })]; check(await step(60e3) === '', 'not two in 10 minutes');
  check(await step(ALERT.gapMs) === 'POST', 'the next one after that');
  rooms = []; await step(1); rooms = [room('r3', { created: t })]; status = 429;
  check(await step(ALERT.gapMs) === 'POST', 'tried'); check(await step(15e3) === '', 'told to slow down: quiet');
  rmSync(dir, { recursive: true });
  const c = createAlerts('/nonexistent', { site: 'https://s/', game: 'GAME', list: () => [room('r4')], fetchFn, now: () => 1e9, log() {} });
  calls = []; await c.tick(); check(!c.on && calls.length === 0, 'without a token and a channel nothing is sent');
}
{ // ---- push: everyone's notifications and a tournament's reminders share a browser's subscription
  const dir = mkdtempSync(join(tmpdir(), 'push-')), log = console.log, real = globalThis.fetch; console.log = () => {};
  const sent = []; let status = 201;
  globalThis.fetch = async (url, o) => { sent.push([url, o.headers.TTL]); return { status }; };
  let p = createPush(dir); p.setCups({ open: (id) => id === 'cup00001' || id === 'cup00002', player: (k) => (k === 'key' ? 'panna' : '') });
  const ua = (n) => { const e = createECDH('prime256v1'); e.generateKeys(); return { endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, keys: { p256dh: e.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } }; };
  const ask = (what, body) => new Promise((ok) => { const r = Readable.from([JSON.stringify(body)]); r.method = 'POST'; let code = 0; p.handle(r, { writeHead: (c) => { code = c; }, end: (t) => ok([code, JSON.parse(t)]) }, '__push/' + what); });
  const a = ua('a'), b = ua('b'), end = (o) => ({ endpoint: o.endpoint }), who = async (f) => { sent.length = 0; await f(); return sent.map(([u]) => u.at(-1)).join(''); };
  await ask('subscribe', a); check((await ask('state', end(a)))[1].all && !(await ask('state', end(b)))[1].all, 'one is on');
  check((await ask('cup', { ...b, id: 'cup00001', on: true }))[0] === 200 && (await ask('cup', { ...a, id: 'cup00001', on: true, k: 'key' }))[0] === 200, 'reminders on');
  check((await ask('cup', { ...b, id: 'cup00009', on: true }))[0] === 404 && (await ask('cup', { ...b, id: '../x', on: true }))[0] === 400 && (await ask('cup', { endpoint: 'https://evil.example/x', keys: b.keys, id: 'cup00001', on: true }))[0] === 400, 'not for one that isn\'t there, nor to anywhere else');
  let s = (await ask('state', end(b)))[1]; check(!s.all && s.cups.join() === 'cup00001' && p.count === 1, 'only the reminders');
  check(await who(() => p.notify({ title: 'x' })) === 'a', 'a room: not to who wants the reminder only');
  const got = []; check(await who(() => p.remind('cup00001', (pl) => { got.push(pl); return { title: 'x', ttl: 77 }; })) === 'ba'.split('').sort().join('') && got.join() === 'panna,' && sent[0][1] === '77', 'the reminder to both, with who they are');
  check(await who(() => p.remind('cup00001', (pl) => (pl ? { title: 'x' } : null))) === 'a' && await who(() => p.remind('cup00002', () => ({ title: 'x' }))) === '', 'or to some');
  await ask('state', { ...end(b), k: 'key' }); got.length = 0; await who(() => p.remind('cup00001', (pl) => { got.push(pl); return null; })); check(got.join() === 'panna,panna', 'became a player since');
  check((await ask('unsubscribe', { ...end(a), keep: true }))[1].keep && await who(() => p.notify({ title: 'x' })) === '' && await who(() => p.remind('cup00001', () => ({ title: 'x' }))) === 'ab', 'the others off, the reminder stays');
  p = createPush(dir); p.setCups({ open: () => true, player: () => '' }); check(p.waiting('cup00001') && !p.waiting('cup00002') && p.count === 0, 'kept on disk');
  check(!(await ask('cup', { ...end(a), id: 'cup00001', on: false }))[1].left && await who(() => p.remind('cup00001', () => ({ title: 'x' }))) === 'b', 'off: the browser gives its subscription up');
  await ask('subscribe', b); p.forget('cup00001'); check(!p.waiting('cup00001') && p.count === 1, 'over: forgotten, the rest stays'); await ask('cup', { ...b, id: 'cup00001', on: true }); await ask('unsubscribe', end(b)); check(!p.waiting('cup00001') && p.count === 0, 'an old page that turns it off: all of it');
  await ask('cup', { ...b, id: 'cup00001', on: true }); status = 410; await p.remind('cup00001', () => ({ title: 'x' })); check(!p.waiting('cup00001'), 'a browser that is gone');
  globalThis.fetch = real; console.log = log; rmSync(dir, { recursive: true, force: true });
}
{ // ---- news on Discord (tournaments): where to, and when it can't
  const dir = mkdtempSync(join(tmpdir(), 'news-')); let calls = [], ok = true;
  const fetchFn = async (url, o) => { calls.push([url, JSON.parse(o.body)]); return { ok, status: ok ? 200 : 500 }; }, make = () => createNews(dir, { fetchFn, log() {} });
  writeFileSync(join(dir, 'token'), 'T'); writeFileSync(join(dir, 'alerts.json'), '{"channel":"123"}'); check(await make().post('x') && !calls.length && !make().on, 'no channel for it: only the log');
  writeFileSync(join(dir, 'alerts.json'), '{"channel":"123","cups":"456"}'); check(await make().post('x') && calls[0][0].includes('/channels/456/messages') && calls[0][1].allowed_mentions.parse.length === 0 && calls[0][1].flags === 4, 'to its own channel, nobody is pinged');
  ok = false; check(await make().post('x') === false, 'not taken: said'); rmSync(dir, { recursive: true, force: true });
  check(plain('Anna\'s Cup & Co') === 'Anna\'s Cup & Co' && !/@|\.e|\[|\(/.test(plain('@here [a](https://a.example)')) && plain('<@>') === 'A player', 'names');
}

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
