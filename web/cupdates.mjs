// Tournaments and the calendar (cups.mjs has the tournaments themselves):
//  - Reminders, for who pressed "Remind me" (push.mjs): before an online one goes on and when its room is
//    open, a day before an async one ends, and the result.
//  - The winner on Discord (discord.mjs createNews), for those open to all.
//  - The weekly one: an async tournament the site sets up by itself, one after another. Only with
//    <data>/cups/weekly.json, read at the start:
//      {"at": "sun 21:00", "owner": "<player id>"}
//    at: when one ends and the next begins (the server's clock). owner: who may strike out times, give
//    tries back and end it (their name isn't shown as its maker), and delete lines in any tournament's
//    chat (cupchat.mjs); it can be left out.
//    weekly-state.json next to it knows the number and the end of the one that is on, so one that was
//    deleted doesn't come back before the next week.
// What was sent is kept with the tournament (told), so a restart neither repeats nor forgets it.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanSetup } from './cups.mjs';
import { plain } from './discord.mjs';
import { TRACKS } from './lobby.mjs';

export const DATES = {
  tickMs: 20e3,
  beforeMs: 30 * 60e3,          // an online one goes on
  endMs: 24 * 3600e3,           // an async one ends ...
  longMs: 36 * 3600e3,          // ... if it was open for this long at least
  freshMs: 24 * 3600e3,         // a result older than this is no news
  retryMs: 5 * 60e3,            // Discord didn't take it
  minMs: 3 * 864e5,             // the first weekly one: open for this long at least
};
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const nth = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;

// "sun 21:00" -> (t) => the first such moment at or after t; null: not a time
export function weeklyAt(spec) {
  const m = /^(sun|mon|tue|wed|thu|fri|sat)[a-z]* ([01]?\d|2[0-3]):([0-5]\d)$/i.exec(String(spec || '').trim());
  if (!m) return null;
  return (t) => {
    const d = new Date(t); d.setHours(Number(m[2]), Number(m[3]), 0, 0); d.setDate(d.getDate() + (DAYS.indexOf(m[1].toLowerCase()) - d.getDay() + 7) % 7);
    if (d.getTime() < t) d.setDate(d.getDate() + 7);
    return d.getTime();
  };
}
// the races of week n: four tracks that weren't in the last one; as it is, backward, at night, mirrored or in bad weather
const CLASSES = ['any', 'B', 'A', 'C'];
export function weeklyRaces(n, before = [], random = Math.random) {
  const mix = (l) => l.map((x) => [random(), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
  const all = TRACKS.map((_, i) => i), tracks = [...mix(all.filter((t) => !before.includes(t))), ...mix(all.filter((t) => before.includes(t)))].slice(0, 4);
  const cls = CLASSES[(n - 1) % CLASSES.length], twist = [{}, { dir: 'back' }, { night: 1 }, n % 2 ? { weather: 1 } : { mirror: 1 }];
  return tracks.map((track, i) => ({ type: 'single', laps: 2, traffic: 'off', cls, track, ...twist[i] }));
}

export function createCupDates({ dir, cups, push = null, news = null, site = 'https://nfs3.xyz/', game = 'NFS III', now = Date.now, log = console.log, random }) {
  const read = (f) => { try { return JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { return null; } };
  const url = (c) => `/#cup=${c.id}`, page = (c) => `${site}cup/${c.id}`;
  const over = (c) => c.state === 'ended';
  push?.setCups({ open: (id) => { const c = cups.get(id); return !!c && !over(c); }, player: (k) => cups.playerOf(k) });

  // ---------------------------------------------------------------- the weekly one
  const cfg = read('weekly.json'), at = cfg && weeklyAt(cfg.at);
  if (cfg && !at) log('[cups] weekly.json: "at" isn\'t like "sun 21:00", so there is no weekly tournament');
  cups.keeper(cfg?.owner);
  function nextWeekly() {
    if (!at) return;
    const s = read('weekly-state.json') || { n: 0, until: 0, tracks: [] };
    if (now() < s.until) return;
    const n = s.n + 1, until = at(now() + DATES.minMs), races = weeklyRaces(n, s.tracks, random);
    const setup = cleanSetup({ mode: 'async', name: `Weekly Cup ${n}`, races, set: { tries: 3, until }, rules: { tuning: 0 } }, now());
    // (the state first: a disk that can't be written must not make one every 20 s)
    try { writeFileSync(join(dir, 'weekly-state.json'), JSON.stringify({ n, until, tracks: races.map((r) => r.track) })); } catch (e) { log('[cups] weekly:', e.message); return; }
    const c = cups.make(setup, { p: cfg.owner || 'n:' + new URL(site).hostname, n: new URL(site).hostname }, true, { weekly: n });
    push?.notify({ title: `${c.name} is open`, body: `${plural(c.races.length, 'race')} against the clock: drive them alone, whenever you like.`, url: url(c), tag: 'weekly', ttl: 12 * 3600 });
  }
  const weekly = () => { let w = null; for (const c of cups.cups.values()) if (c.weekly && !over(c) && c.set.until > now() && (!w || c.weekly > w.weekly)) w = c; return w; };

  // ---------------------------------------------------------------- what is due
  const tries = new Map();                         // tournament -> when to try Discord again
  async function post(c, what, text) {
    if (!news || (tries.get(c.id) || 0) > now()) return;
    tries.set(c.id, now() + DATES.retryMs);
    if (await news.post(text)) { tries.delete(c.id); cups.tell(c, what); }
  }
  const word = (r) => [TRACKS[r.track], [r.dir === 'back' && 'backward', r.mirror && 'mirrored', r.night && 'night', r.weather && 'bad weather'].filter(Boolean).join(', ')].filter(Boolean).join(': ');
  function openText(c) {
    const cls = c.races[0].set.cls;
    return `🏁 **${game}**: **${plain(c.name)}** is open until <t:${Math.floor(c.set.until / 1000)}:F>. ${plural(c.races.length, 'race')}, each player drives alone, whenever they like: ${c.set.tries} tries a race, the best time counts.${cls === 'any' ? '' : ` Class ${cls} cars.`}\n${c.races.map((r) => word(r.set)).join(' · ')}\nDrive: <${page(c)}>`;
  }
  function wonText(c) {
    const v = cups.view(c), top = v.table.filter((e) => e.total > 0), n = (e) => plain(v.players[e.p].n);
    const rest = top.slice(1, 3).map((e) => `${e.pos}. ${n(e)} ${e.total}`), d = v.races.filter((r) => r.st === 'done').length;
    return `🏆 **${game}**: **${n(top[0])}** won **${plain(c.name, 'the tournament')}** with ${plural(top[0].total, 'point')}.\n${rest.join(' · ')} (${plural(v.table.length, 'player')}, ${plural(d, 'race')})\nEvery race and time: <${page(c)}>`;
  }
  async function result(c) {
    const told = c.told || {}, fresh = now() - c.ended < DATES.freshMs;
    if (!told.over) {
      cups.tell(c, 'over');
      if (push?.waiting(c.id)) {
        const v = cups.view(c), top = v.table.find((e) => e.total > 0);
        if (fresh && top) await push.remind(c.id, (p) => {
          const me = p && v.table.find((e) => e.p === cups.real(p) && e.total > 0), won = me && me.pos === 1;
          return { title: won ? `You won ${c.name}` : `${v.players[top.p].n} won ${c.name}`, body: `${me && !won ? `You came ${nth(me.pos)} of ${v.table.length} with ${plural(me.total, 'point')}. ` : ''}See every race and time.`, url: url(c), tag: 'cup-' + c.id, ttl: 12 * 3600 };
        });
        push.forget(c.id);
      }
    }
    if (!told.won && fresh && c.listed && c.how !== 'idle' && cups.view(c).table.filter((e) => e.total > 0).length > 1) await post(c, 'won', wonText(c));
  }
  async function async_(c) {
    if (c.weekly && !c.told?.open && now() - c.made < DATES.freshMs) await post(c, 'open', openText(c));
    const left = c.set.until - now();
    if (!push || left > DATES.endMs || left < 3600e3 || c.set.until - c.made < DATES.longMs || c.told?.end === c.set.until) return;
    cups.tell(c, 'end', c.set.until);
    const h = Math.round(left / 3600e3);
    await push.remind(c.id, (p) => {
      const t = cups.todo(c, p), n = c.races.length; if (t && !t.tries) return null;            // all driven, no tries left
      return { title: `${c.name} ends in ${plural(h, 'hour')}`, body: !t || t.races === n ? `${plural(n, 'race')} to drive, alone and whenever you like.` : t.races ? `You have ${t.races} of ${plural(n, 'race')} left to drive.` : 'All races driven, and you have tries left.', url: url(c), tag: 'cup-' + c.id, ttl: 6 * 3600 };
    });
  }
  async function online(c) {
    if (!push) return;
    const r = cups.room(c), n = c.races.filter((x) => x.st === 'todo').length, first = !c.races.some((x) => x.st === 'done');
    if (r) {                                       // its room is open: once per room
      if (c.told?.room === r.code) return;
      cups.tell(c, 'room', r.code);
      await push.remind(c.id, (p) => (cups.owns(c, p) ? null : { title: `${c.name} ${first ? 'starts' : 'goes on'} now`, body: `Its room is open, ${plural(n, 'race')} to go. Click to join.`, url: url(c), tag: 'cup-' + c.id }));
      return;
    }
    const left = (c.next || 0) - now();
    if (left <= 0 || left > DATES.beforeMs || c.told?.next === c.next) return;
    cups.tell(c, 'next', c.next);
    const m = Math.max(1, Math.round(left / 60e3));
    await push.remind(c.id, (p) => ({ title: `${c.name} ${first ? 'starts' : 'goes on'} in ${plural(m, 'minute')}`, body: cups.owns(c, p) ? 'Open its room, so the players can come.' : `${plural(n, 'race')} to go. The link leads to its room once it is open.`, url: url(c), tag: 'cup-' + c.id, ttl: Math.ceil(left / 1000) }));
  }
  let busy = false;
  async function tick() {
    if (busy) return; busy = true;
    try {
      nextWeekly();
      for (const c of [...cups.cups.values()]) await (over(c) ? result(c) : c.mode === 'async' ? async_(c) : online(c));
    } catch (e) { log('[cups] dates:', e.message); } finally { busy = false; }
  }
  return { tick, weekly, openText, wonText, start() { tick(); setInterval(tick, DATES.tickMs).unref(); return this; } };
}
