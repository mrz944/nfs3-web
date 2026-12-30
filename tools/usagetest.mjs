// node tools/usagetest.mjs : the Stats screen's counting (web/usage.mjs) on made-up records
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os'; import { join } from 'node:path';
import { createUsage } from '../web/usage.mjs';
let ok = 0, bad = 0;
const is = (what, got, want) => { const g = JSON.stringify(got), w = JSON.stringify(want); if (g === w) ok++; else { bad++; console.log(`FAILED ${what}: ${g}, not ${w}`); } };
const H = 3600e3, now = Date.now(), hour = Math.floor(now / H) * H, at = (h, min = 0) => hour - h * H + min * 60e3;
const dir = mkdtempSync(join(tmpdir(), 'usage-')), month = (t) => new Date(t).toISOString().slice(0, 7);
const put = (kind, rows) => { const by = {}; for (const r of rows) (by[month(r.t)] ||= []).push(JSON.stringify(r)); for (const m in by) writeFileSync(join(dir, `${kind}-${m}.jsonl`), by[m].join('\n') + '\n'); };
const lap = (t, p, race, track = 0, n = 1) => ({ t, p, n: p, race, track, laps: 2, f: 0, lap: n, ticks: 64 * 60 });   // a lap of a minute
try {
  put('events', [
    { t: at(5, 10), e: 'first_frame', v: 'v1', s: 's1' }, { t: at(3, 10), e: 'end', v: 'v1', s: 's1', p: 'ann' },          // Ann got her id on the way: hours 5, 4 and 3
    { t: at(5, 20), e: 'view', v: 'v2', s: 's2' }, { t: at(5, 30), e: 'end', v: 'v2', s: 's2' },                             // only looked at the page
    { t: at(5, 20), e: 'first_frame', v: 'v3', s: 's3' },                                                                    // no name, and no word of leaving
    { t: at(300), e: 'first_frame', v: 'v4', s: 's4' }, { t: at(299), e: 'end', v: 'v4', s: 's4' },                          // too long ago
  ]);
  put('play', [{ t: at(2, 30), n: 'Ann', p: 'ann', s: 1200 }, { t: at(2, 30), n: 'Bob', p: 'bob2', s: 1200 }]);             // online from 10 to 30 past
  const laps = [lap(at(4, 20), 'ann', 'solo1'), lap(at(4, 21), 'ann', 'solo1', 0, 2),                                        // one race, two laps
    lap(at(2, 20), 'ann', 'on1'), lap(at(2, 20) + 9e3, 'bob', 'on2'),                                                        // one online race
    lap(at(2, 25), 'ann', 'on3'), lap(at(2, 25) + 9e3, 'bob', 'on4', 3),                                                     // other tracks: not one race
    lap(at(2, 21), 'cat', 'solo2'), lap(at(2, 21), 'dan', 'solo3')];                                                         // side by side, but not online
  const live = [], u = createUsage(dir, { lapsSince: (t) => laps.filter((l) => l.t >= t), liveGames: () => live, resolve: (p) => (p === 'bob2' ? 'bob' : p) });
  const h = u.summary(0).h24, ago = (a, n) => a[23 - n];
  is('columns', [h.players.length, h.from + 24 * H], [24, hour + H]);
  is('players 5 hours ago', ago(h.players, 5), 2); is('4', ago(h.players, 4), 1); is('3', ago(h.players, 3), 1);
  is('players 2 hours ago', ago(h.players, 2), 4); is('online then', ago(h.online, 2), 2);
  is('races 4 hours ago', [ago(h.races, 4), ago(h.racesOnline, 4)], [1, 0]);
  is('races 2 hours ago', [ago(h.races, 2), ago(h.racesOnline, 2)], [5, 3]);
  is('in all', h.total, { players: 5, online: 2, races: 6, racesOnline: 3 });
  const d = u.summary(0).d7; is('7 days', [d.players.length, d.total.players, d.total.races], [7, 5, 6]);
  for (const tz of [-60, 330, -825]) { const s = u.summary(tz); is(`time zone ${tz}`, [(s.h24.from / 60e3 - tz) % 60, (s.d7.from / 60e3 - tz) % 1440, s.d7.from + 7 * 24 * H > now], [0, 0, true]); }
  // told of new records, and who is in a game now (a fresh one: the records are kept a minute)
  const w = createUsage(dir, { lapsSince: () => [], liveGames: () => [{ n: 'Eve', p: 'eve', since: now - 60e3 }, { n: 'Fay', p: 'fay', since: now - 5e3 }] });
  w.event({ t: now, e: 'first_frame', v: 'v9', s: 's9' }); w.play({ t: now, n: 'Gus', p: 'gus', s: 30 });
  const n = w.summary(0).h24; is('now', [ago(n.players, 0) >= 3, n.total.online], [true, 4]);
} finally { rmSync(dir, { recursive: true, force: true }); }
console.log(`${ok} passed, ${bad} failed`); process.exit(bad ? 1 : 0);
