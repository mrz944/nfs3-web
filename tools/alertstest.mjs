// Tests for the daily race's times (web/push.mjs) and the open rooms on Discord (web/discord.mjs).
// No network: Discord is a stand-in.   node tools/alertstest.mjs
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dailyRace } from '../web/push.mjs';
import { ALERT, alertText, createAlerts } from '../web/discord.mjs';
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
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
