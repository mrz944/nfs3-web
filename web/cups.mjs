// Tournaments: several races with points, kept on the server under a link of their own (/cup/<id>)
// that shows how it stands while it runs and keeps the result.
//
// Two modes. Online: everyone in one race, in a room; the room is only where it is being driven
// right now, so a tournament can pause and go on in another room days later. Async: each player
// drives alone (the game sets the race up by itself, runtime/autopilot.c role 4), with so many tries
// a race, until the end date.
//
// This file keeps the tournaments (one JSON file each in <data>/cups/, written whole after every
// change), their points and standings, and both ways of driving them:
//  - Online: attach() gives a room (lobby.mjs, relay.mjs) a "drive" object. The room's countdown,
//    launch and results go on as always and tell it what happened; it says when a break ends, who may
//    race and who may host.
//  - Async: POST /__cup {do: 'drive'} gives a ticket for one try, and the page says what became of it
//    (go, lap, end).
// What the page gets is view(): the settings, every race's result, the standings. cup.js draws it, in
// the room, on the main page and on the small page behind the link (cup.html).
//
//   GET  /cup/<id>            the small page (serve.mjs), with a title and text for link previews
//   GET  /__cup?id=<id>       view()
//   GET  /__cups              the recent ones that are open to all
//   POST /__cups {k}          the same, and the player's own
//   POST /__cup {do, id, k, ...}   see actions below; its chat (cupchat.mjs) too: {do: 'chat'|'say'|'unsay'}
// A player is their id (players.mjs), never their name; a room member without one is "n:<name>".
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanName, clientIp, notOurPage } from './relay.mjs';
import { DEFAULT_RACE, mask, raceKeys, ruleKeys, SPEC, TRACKS } from './lobby.mjs';
import { CAR_CLASS, FLAG } from './laps.mjs';
import { foldName } from './players.mjs';
import { createCupChat } from './cupchat.mjs';

export const POINTS = {
  a: [10, 8, 6, 5, 4, 3, 2, 1],
  b: [15, 10, 7, 5, 4, 3, 2, 1],
  c: [25, 20, 16, 13, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
};
// min races 2; players: in the standings; open: not over yet, per owner; day: async tries a day
export const CUP = {
  races: 20, minRaces: 2, online: 32, async: 100, open: 5, day: 50, makePerHour: 10,
  minuteMs: 60e3,               // (tests shorten the times)
  startMs: 5e3,                 // from Start to the first race's launch
  readyMs: 20e3,                // from the second Ready, when the break was over already
  lateMs: 10e3,                 // a race is over: how long a missing report may still come
  againMs: 60e3,                // before a broken-off race starts again by itself, at most
  shortMs: 5 * 60e3,            // too few players after a break: then it pauses
  graceMs: 30 * 60e3,           // Async: a try begun before the end date may finish this long after it
  silentMs: 3 * 60e3,           // Async: nothing heard from a try this long: it's lost (a late result still counts)
  lateResultMs: 24 * 3600e3,    // ... for this long
  idleMs: 30 * 864e5,           // Online: no race for this long ends it
  emptyMs: 2 * 864e5,           // never raced: deleted after this
};
const BREAKS = [1, 2, 3, 5], TRIES = [1, 2, 3, 5, 10, 0], MAX_OPEN_MS = 90 * 864e5;
const ID_ABC = 'abcdefghjkmnpqrstuvwxyz23456789', ID = /^[a-z0-9]{8}$/;
const HALF = 32;                                 // half a second in the game's 1/64 s
const PACE = 96;                                 // a game slower than this (per cent of real time) is marked
const code = (n) => Array.from(randomBytes(n), (b) => ID_ABC[b % ID_ABC.length]).join('');
const int = (v, lo, hi, or) => (Number.isInteger(v) && v >= lo && v <= hi ? v : or);
const pick = (v, list, or) => (list.includes(v) ? v : or);
const goCar = (c) => (/^go(?:[01]\d|20)$/.test(c) ? Number(c.slice(2)) : -1);
export const carOk = (c) => typeof c === 'string' && (!!CAR_CLASS[c] || goCar(c) >= 0);

// ---------------------------------------------------------------- settings
// one race: the room's race settings but the rules, and "car", one car for everyone ('' the players')
export function cleanRace(r, base = {}) {
  const out = {};
  for (const s of SPEC) if (raceKeys.includes(s.key)) out[s.key] = s.opts.some(([v]) => v === r?.[s.key]) ? r[s.key] : s.opts.some(([v]) => v === base[s.key]) ? base[s.key] : DEFAULT_RACE[s.key];
  out.car = carOk(r?.car) ? r.car : '';
  return out;
}
// (alone: Async, where each player's game is their own, so a driving assist can also be up to the player: 'pick')
const ALONE = [['pick', 'Players choose']], optsOf = (s, alone) => (alone && s.assist ? [...s.opts, ...ALONE] : s.opts);
const cleanRules = (r, alone) => { const out = {}; for (const s of SPEC) if (ruleKeys.includes(s.key)) out[s.key] = optsOf(s, alone).some(([v]) => v === r?.[s.key]) ? r[s.key] : DEFAULT_RACE[s.key]; return out; };
// the whole set-up as the page sends it, made into something that can be driven; null: it can't
export function cleanSetup(m, now = Date.now()) {
  if (!m || typeof m !== 'object' || !Array.isArray(m.races)) return null;
  const mode = m.mode === 'async' ? 'async' : 'online', s = m.set || {}, a = mode === 'async';
  const races = m.races.slice(0, CUP.races).map((r) => cleanRace(r));
  if (races.length < CUP.minRaces) return null;
  return {
    mode, name: mask(String(m.name ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 32)) || 'Tournament',
    set: {
      pts: pick(s.pts, Object.keys(POINTS), a ? 'c' : 'a'), fl: int(s.fl, 0, 2, 0), last2: s.last2 === true, drop: int(s.drop, 0, 3, 0), mods: s.mods === true,
      ...(a ? { tries: pick(s.tries, TRIES, 1), until: Math.min(now + MAX_OPEN_MS, Math.max(now + 3600e3, Number.isFinite(s.until) ? s.until : now + 7 * 864e5)) }
        : { join: s.join !== false, brk: pick(s.brk, BREAKS, 2), cont: s.cont === 'any' ? 'any' : 'owner' }),
    },
    rules: cleanRules(m.rules, a), races,
  };
}
// a race's settings as a room or a game has them
// (car: one normal car for everyone; a cheat car goes as the room's own setting for that)
export function fullRace(cup, i) {
  const set = cup.races[i].set, go = goCar(set.car);
  return { ...DEFAULT_RACE, ...cup.rules, ...set, ...(set.car ? { cls: 'any' } : {}), ...(go >= 0 ? { car: '', cheatCars: go } : {}) };
}
// the settings list as the set-up form needs it: with the defaults, which ones are a race's own, and what only Async has
export const FORM = SPEC.map((s) => ({ ...s, def: DEFAULT_RACE[s.key], race: raceKeys.includes(s.key), ...(s.assist ? { alone: ALONE } : {}) }));

// ---------------------------------------------------------------- points and standings
// a race's rows (every player who drove or should have): done 1 with a time, else 0 points.
// Places by time; the same time: who has the smaller "at" (Async: drove it first) is ahead
export function placeRows(rows) {
  const fin = rows.filter((r) => r.done === 1 && r.time > 0).sort((a, b) => a.time - b.time || (a.at || 0) - (b.at || 0));
  fin.forEach((r, i) => { r.place = i + 1; });
  const rest = rows.filter((r) => !fin.includes(r)).sort((a, b) => (b.laps?.length || 0) - (a.laps?.length || 0));
  for (const r of rest) r.place = 0;
  return [...fin, ...rest];
}
const best = (r) => (r.best > 0 ? r.best : r.laps?.length ? Math.min(...r.laps) : 0);
// the points of one race: Map player -> points
export function racePoints(cup, i, rows) {
  const t = POINTS[cup.set.pts], twice = cup.set.last2 && i === cup.races.length - 1 ? 2 : 1, out = new Map();
  for (const r of rows) out.set(r.p, r.place ? (t[r.place - 1] || 0) * twice : 0);
  if (cup.set.fl) {
    let f = null; for (const r of rows) if (r.place && best(r) && (!f || best(r) < best(f))) f = r;
    if (f) out.set(f.p, out.get(f.p) + cup.set.fl);
  }
  return out;
}
// the standings after these races ([{i, rows}], driven ones only). A race missed is 0 points; with
// "races that don't count" each player's worst go, once more were driven than that. Same points: more
// wins, more second places and so on, then the time over the races that all of them finished
export function standings(cup, driven, players) {
  const t = new Map(players.map((p) => [p, { p, pts: {}, total: 0, places: [], wins: 0, driven: 0, time: 0, times: {}, drop: [] }]));
  for (const { i, rows } of driven) {
    const pts = racePoints(cup, i, rows);
    for (const e of t.values()) e.pts[i] = 0;
    for (const r of rows) {
      const e = t.get(r.p); if (!e) continue;
      e.pts[i] = pts.get(r.p) || 0; e.driven++;
      if (r.place) { e.places[r.place] = (e.places[r.place] || 0) + 1; e.time += r.time; e.times[i] = r.time; if (r.place === 1) e.wins++; }
    }
  }
  const off = driven.length > cup.set.drop ? cup.set.drop : 0;
  for (const e of t.values()) {
    if (off) e.drop = driven.map(({ i }) => i).sort((a, b) => e.pts[a] - e.pts[b] || b - a).slice(0, off);
    e.total = driven.reduce((n, { i }) => n + (e.drop.includes(i) ? 0 : e.pts[i]), 0);
  }
  const byPlaces = (a, b) => { for (let k = 1; k <= 100; k++) { const d = (b.places[k] || 0) - (a.places[k] || 0); if (d) return d; } return 0; };
  const list = [...t.values()].sort((a, b) => b.total - a.total || byPlaces(a, b));
  const out = [];
  for (let k = 0; k < list.length;) {                       // those still level, by time over the races all of them finished
    let n = k + 1; while (n < list.length && list[n].total === list[k].total && !byPlaces(list[k], list[n])) n++;
    const g = list.slice(k, n), both = driven.map(({ i }) => i).filter((i) => g.every((e) => e.times[i]));
    const sum = (e) => both.reduce((s, i) => s + e.times[i], 0);
    out.push(...g.sort((a, b) => sum(a) - sum(b)));
    k = n;
  }
  out.forEach((e, k) => { e.pos = k + 1; e.gap = k ? out[k - 1].total - e.total : 0; });
  return out;
}

// ---------------------------------------------------------------- the tournaments
// players: players.mjs (nameOf, resolve, use) or null (tests); has: replays.has; clock: tests
export function createCups(dir, { players = null, hasReplay = () => false, clock = null, log = console.log } = {}) {
  mkdirSync(dir, { recursive: true });
  const T = clock || { now: Date.now, set: (f, ms) => { const t = setTimeout(f, ms); t.unref?.(); return t; }, clear: clearTimeout };
  const now = () => T.now();
  const cups = new Map();                          // id -> tournament
  const drives = new Map();                        // id -> the room's drive object (attach)
  const file = (id) => join(dir, `${id}.json`);

  for (const f of readdirSync(dir)) {
    if (!/^[a-z0-9]{8}\.json$/.test(f)) continue;
    try {
      const c = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      if (c?.id !== f.slice(0, 8) || !Array.isArray(c.races) || !c.set || !c.players) throw new Error('not a tournament');
      if (['setup', 'break', 'race'].includes(c.state)) c.state = 'paused';       // the server restarted: Continue works at once
      if (c.ended) c.state = 'ended';                                             // (until 2027-01-01 another race in its room opened one again)
      // settings from an older version of the site: what no longer exists falls back to its default
      c.rules = cleanRules(c.rules, c.mode === 'async'); for (const r of c.races) r.set = cleanRace(r.set);
      c.rev = 1; cups.set(c.id, c);
    } catch (e) { log(`[cups] ${f} can't be read (${e.message}): left alone`); }
  }
  function save(c) {
    c.rev = (c.rev || 0) + 1;
    const { rev, cache, ...o } = c;
    try { writeFileSync(file(c.id) + '.tmp', JSON.stringify(o)); renameSync(file(c.id) + '.tmp', file(c.id)); } catch (e) { log('[cups] not saved:', e.message); }
  }
  function remove(c, why) {
    log(`[cups] ${c.id} "${c.name}": deleted (${why})`);
    drives.get(c.id)?.drop(); cups.delete(c.id);
    try { unlinkSync(file(c.id)); } catch {}
    chat.drop(c.id);
  }

  // ---- players: ids, their names now
  const real = (p) => (p.startsWith('n:') || !players ? p : players.resolve(p) || p);
  const nameOf = (c, p) => (p.startsWith('n:') || !players ? c.players[p]?.n || p.slice(2) : players.nameOf(real(p)) || (players.resolve(p) ? c.players[p]?.n : '') || 'a player');
  const same = (a, b) => !!a && !!b && real(a) === real(b);
  let keeper = '';                                 // the site's keeper (weekly.json), who may delete lines in any chat
  const chat = createCupChat(dir, { now, real, same, log, keeper: () => keeper, nameOf: (l) => nameOf({ players: { [l.p]: l } }, l.p) });
  const when = (t) => (Number.isFinite(t) && t > now() && t < now() + 60 * 864e5 ? t : 0);       // a date for an online one: 60 days ahead at most
  const inIt = (c, p) => Object.keys(c.players).some((x) => same(x, p));
  function enlist(c, p, n, cc) {
    const k = Object.keys(c.players).find((x) => same(x, p)) || p;
    if (!c.players[k]) { if (Object.keys(c.players).length >= (c.mode === 'async' ? CUP.async : CUP.online)) return false; c.players[k] = { n, at: now() }; }
    c.players[k].n = n; if (cc) c.players[k].cc = cc;
    return true;
  }
  const over = (c) => c.state === 'ended';
  const raced = (c) => (c.mode === 'async' ? c.tries.some((t) => counts(t)) : c.races.some((r) => r.st === 'done'));

  // more: what else belongs to it (cupdates.mjs: weekly)
  function make(setup, owner, listed, more = {}) {
    let id; do id = code(8); while (cups.has(id) || existsSync(file(id)));
    const c = {
      v: 1, id, owner: owner.p, listed: listed !== false, made: now(), moved: now(), ...setup,
      state: setup.mode === 'async' ? 'open' : 'setup', days: [], players: {},
      races: setup.races.map((set) => ({ set, st: 'todo' })), ...(setup.mode === 'async' ? { tries: [] } : {}), ...more, rev: 0,
    };
    c.ownerName = owner.n; if (owner.cc) c.ownerCc = owner.cc;
    cups.set(id, c); save(c);
    log(`[cups] ${id} "${c.name}": ${c.mode}, ${c.races.length} races, made by ${owner.n} (${owner.p})${c.listed ? '' : ', by link only'}`);
    return c;
  }
  const openOf = (p) => [...cups.values()].filter((c) => !over(c) && !c.weekly && same(c.owner, p)).length;
  // since when nobody has driven it (an online one with a date: not before that)
  const idle = (c) => now() - Math.max(c.moved || c.made, c.next || 0);
  // the site's own weekly one: the player who looks after it isn't shown as its maker
  const ownerOf = (c) => (c.weekly ? { p: '', n: c.ownerName } : { p: real(c.owner), n: nameOf({ players: { [c.owner]: { n: c.ownerName } } }, c.owner) });

  // ---- Async: which tries count
  const counts = (t) => t.state === 'done' && t.time > 0 && !t.struck && !t.bad;
  const usesTry = (t) => !t.back && !['ticket', 'fail'].includes(t.state) && !(t.state === 'crash' && t.free);
  const triesOf = (c, p, i) => c.tries.filter((t) => t.i === i && same(t.p, p));
  const left = (c, p, i) => (c.set.tries ? Math.max(0, c.set.tries - triesOf(c, p, i).filter(usesTry).length) : -1);
  // the most tries one player has used in one race: the number can't go below that
  function most(c) { const n = new Map(); for (const t of c.tries) if (usesTry(t)) { const k = `${t.i} ${real(t.p)}`; n.set(k, (n.get(k) || 0) + 1); } return Math.max(0, ...n.values()); }
  const running = (t) => (t.state === 'on' || t.state === 'lost') && now() - t.at < CUP.lateResultMs;

  // every race's rows, driven ones; Async: each player's best, as it stands
  function driven(c) {
    if (c.mode !== 'async') return c.races.map((r, i) => ({ i, rows: r.rows })).filter((x) => c.races[x.i].st === 'done').map(({ i, rows }) => ({ i, rows: merged(rows) }));
    return c.races.map((r, i) => {
      const by = new Map();
      for (const t of c.tries) {
        if (t.i !== i || !counts(t)) continue;
        const p = real(t.p), o = by.get(p);
        if (!o || t.time < o.time || (t.time === o.time && t.at < o.at)) by.set(p, { ...t, p });
      }
      return { i, rows: placeRows([...by.values()].map((t) => ({ p: t.p, done: 1, time: t.time, best: t.best, laps: t.laps, car: t.car, at: t.at, id: t.id, ...(t.as ? { as: t.as } : {}), ...(t.pace < PACE && t.pace ? { slow: t.pace } : {}), ...(t.rp ? { rp: t.rp } : {}) }))) };
    }).filter((x) => x.rows.length);
  }
  // two ids that became one player since: the better row stays
  function merged(rows) {
    const by = new Map();
    for (const r of rows) { const p = real(r.p), o = by.get(p); if (!o || (r.place || 99) < (o.place || 99)) by.set(p, { ...r, p }); }
    return [...by.values()].sort((a, b) => (a.place || 99) - (b.place || 99));
  }
  const everyone = (c) => [...new Set([...Object.keys(c.players).map(real), ...driven(c).flatMap((d) => d.rows.map((r) => r.p))])];

  // ---- what the page gets
  function view(c) {
    const names = players ? players.version ?? 0 : 0;
    if (c.cache && c.cache.rev === c.rev && c.cache.names === names && !drives.has(c.id)) return c.cache.v;
    const dr = driven(c), all = everyone(c), table = standings(c, dr, all);
    const before = dr.length > 1 && c.mode !== 'async' ? new Map(standings(c, dr.slice(0, -1), all).map((e) => [e.p, e.pos])) : null;
    const rowsOf = new Map(dr.map((d) => [d.i, d.rows])), d = drives.get(c.id);
    const v = {
      id: c.id, name: c.name, mode: c.mode, state: c.state, listed: c.listed, made: c.made, owner: ownerOf(c), ...(c.weekly ? { weekly: c.weekly } : {}),
      set: { ...c.set, points: POINTS[c.set.pts] }, rules: c.rules, days: c.days, tracks: TRACKS,
      races: c.races.map((r, i) => {
        const rows = rowsOf.get(i), pts = rows ? racePoints(c, i, rows) : null;
        let f = null; for (const x of rows || []) if (x.place && best(x) && (!f || best(x) < best(f))) f = x;
        return { ...r.set, st: c.mode === 'async' ? (rows ? 'done' : 'todo') : r.st, ...(r.day ? { day: r.day } : {}), ...(r.at ? { at: r.at } : {}), ...(r.again ? { again: r.again } : {}),
          ...(c.set.last2 && i === c.races.length - 1 ? { twice: true } : {}),
          ...(rows ? { rows: rows.map((x) => ({ p: x.p, place: x.place, done: x.done, time: x.time || 0, best: best(x), laps: x.laps || [], car: x.car || '', pts: pts.get(x.p) || 0, ...(x.why ? { why: x.why } : {}), ...(x.mark ? { mark: x.mark } : {}),
            ...(x.as ? { as: x.as } : {}), ...(x.slow ? { slow: x.slow } : {}), ...(x.id ? { id: x.id } : {}), ...(x.rp && hasReplay(x.rp) ? { rp: x.rp } : {}), ...(c.mode === 'async' && x.at ? { at: x.at } : {}) })), ...(f ? { fast: f.p } : {}) } : {}) };
      }),
      players: Object.fromEntries(all.map((p) => { const k = Object.keys(c.players).find((x) => real(x) === p); return [p, { n: nameOf(c, k || p), ...(c.players[k]?.cc ? { cc: c.players[k].cc } : {}) }]; })),
      table: table.map(({ places, times, ...e }) => ({ ...e, pts: c.races.map((_, i) => (rowsOf.has(i) ? e.pts[i] : null)), up: before ? before.get(e.p) - e.pos : 0, seconds: places[2] || 0, podiums: (places[1] || 0) + (places[2] || 0) + (places[3] || 0) })),
      ...(c.next ? { next: c.next } : {}), ...(over(c) ? { ended: c.ended, how: c.how } : {}), ...(c.mode === 'async' ? { on: c.tries.filter((t) => t.state === 'on').length } : {}),
      ...(c.mode !== 'async' && !over(c) ? { stale: Math.max(c.moved || c.made, c.next || 0) + CUP.idleMs } : {}),
      stats: stats(c, dr), ...(over(c) ? { awards: awards(c, dr, table) } : {}),
      ...(d ? { room: d.info() } : {}),
    };
    c.cache = { rev: c.rev, names, v };
    return v;
  }
  function stats(c, dr) {
    const by = new Map(), e = (p) => { if (!by.has(p)) by.set(p, { p, sum: 0, n: 0, led: 0, fast: 0 }); return by.get(p); }, tracks = {}, cars = {};
    let close = null;
    for (const { i, rows } of dr) {
      const fin = rows.filter((r) => r.place), set = c.races[i].set;
      let f = null;
      for (const r of rows) {
        if (r.car) cars[r.car] = (cars[r.car] || 0) + 1;
        if (r.place) { const x = e(r.p); x.sum += r.place; x.n++; }
        const b = best(r); if (!b) continue;
        if (r.place && (!f || b < best(f))) f = r;
        const key = `${set.track}${set.dir === 'back' ? 'b' : ''}`;
        if (!tracks[key] || b < tracks[key].time) tracks[key] = { track: set.track, ...(set.dir === 'back' ? { back: true } : {}), p: r.p, time: b, car: r.car, race: i };
      }
      if (f) e(f.p).fast++;
      if (fin.length > 1) { const gap = fin[1].time - fin[0].time; if (!close || gap < close.gap) close = { race: i, gap, p: [fin[0].p, fin[1].p] }; }
      if (c.mode !== 'async') {                                // laps led: first over the line at the end of each lap
        for (let l = 0; l < set.laps; l++) {
          const at = rows.filter((r) => r.laps?.length > l).map((r) => ({ p: r.p, t: r.laps.slice(0, l + 1).reduce((a, b) => a + b, 0) })).sort((a, b) => a.t - b.t);
          if (at.length) e(at[0].p).led++;
        }
      }
    }
    const car = Object.entries(cars).sort((a, b) => b[1] - a[1])[0];
    return { players: [...by.values()].map(({ sum, n, ...x }) => ({ ...x, avg: n ? Math.round(sum / n * 100) / 100 : 0 })), tracks: Object.values(tracks), ...(close ? { close } : {}), ...(car ? { car: { car: car[0], n: car[1] } } : {}) };
  }
  function awards(c, dr, table) {
    const s = stats(c, dr), out = [];
    const wins = table.filter((e) => e.wins).sort((a, b) => b.wins - a.wins);
    if (wins.length) out.push({ k: 'wins', p: wins.filter((e) => e.wins === wins[0].wins).map((e) => e.p), n: wins[0].wins });
    const fast = s.players.filter((x) => x.fast).sort((a, b) => b.fast - a.fast);
    if (fast.length) out.push({ k: 'fast', p: fast.filter((e) => e.fast === fast[0].fast).map((e) => e.p), n: fast[0].fast });
    if (s.close) out.push({ k: 'close', p: s.close.p, gap: s.close.gap, race: s.close.race });
    if (c.mode !== 'async' && dr.length > 2) {                 // the most places won from one race to the end
      let up = null;
      for (let n = 1; n < dr.length; n++) for (const e of standings(c, dr.slice(0, n), table.map((x) => x.p))) {
        const d = e.pos - table.find((x) => x.p === e.p).pos;
        if (d > 0 && (!up || d > up.n)) up = { k: 'climb', p: [e.p], n: d, race: dr[n - 1].i };
      }
      if (up) out.push(up);
    }
    return out;
  }
  // one line about it, for the lists, link previews and the room list
  function brief(c) {
    const v = view(c), n = c.races.length, d = c.mode === 'async' ? v.races.filter((r) => r.rows).length : c.races.filter((r) => r.st === 'done').length;
    const lead = v.table.find((e) => e.total > 0);
    return { id: c.id, name: c.name, mode: c.mode, state: c.state, races: n, driven: d, players: v.table.length, owner: v.owner, ...(lead ? { lead: { ...v.players[lead.p], p: lead.p, pts: lead.total } } : {}),
      ...(c.weekly ? { weekly: c.weekly } : {}), ...(c.set.until ? { until: c.set.until } : {}), ...(c.next ? { next: c.next } : {}), ...(over(c) ? { ended: c.ended } : {}), moved: c.moved, ...(chat.count(c.id) ? { chat: chat.count(c.id) } : {}), ...(drives.has(c.id) ? { room: drives.get(c.id).info() } : {}) };
  }
  function previewText(c) {
    const b = brief(c), who = b.lead?.n;
    const title = !who ? c.name : over(c) ? `${c.name}: ${who} won` : `${c.name}: ${who} leads after ${b.driven} of ${b.races} races`;
    const text = over(c) ? `${b.driven} race${b.driven === 1 ? '' : 's'}, ${b.players} player${b.players === 1 ? '' : 's'}. The final standings, every race and every time.`
      : c.mode === 'async' ? `${b.races} races, each player drives alone until ${new Date(c.set.until).toUTCString().slice(0, 16)}. ${b.players} player${b.players === 1 ? '' : 's'} so far.`
      : `${b.races} races, ${b.players} player${b.players === 1 ? '' : 's'}. How it stands, live.`;
    return { title, text, index: c.listed };
  }

  // ---- the end
  function finish(c, how) {
    if (over(c)) return;
    if (!raced(c)) { remove(c, `${how}, no race driven`); return; }
    if (c.mode !== 'async') for (const r of c.races) if (r.st === 'todo') r.st = 'none';
    c.state = 'ended'; c.ended = now(); c.how = how; c.moved = now(); delete c.next;
    if (c.mode === 'async') for (const t of c.tries) if (t.state === 'on' || t.state === 'ticket') t.state = 'lost';
    save(c);
    const b = brief(c);
    log(`[cups] ${c.id} "${c.name}": over (${how}) after ${b.driven} of ${b.races} races, ${b.players} players${b.lead ? `, won by ${b.lead.n}` : ''}`);
    drives.get(c.id)?.ended();
  }

  // ---------------------------------------------------------------- Online: the room's side
  const pid = (m) => m.p || 'n:' + foldName(m.name);
  // room: relay.mjs's; api: lobby.mjs's functions it needs (say, show, recount, setRace)
  function attach(room, c, api) {
    const seats = new Map();                       // this launch's players: member id -> {p, n, cc, laps, rep, left}
    let mode = c.state === 'setup' ? 'setup' : 'wait', breakEnds = 0, timer = 0, launchAt = 0, wantPause = null, wantEnd = false, tries = 0, launchId = '';
    const next = () => c.races.findIndex((r) => r.st === 'todo');
    const later = (ms, f) => { T.clear(timer); timer = T.set(f, ms); };
    const tell = () => api.cup(room, view(c));
    const num = (i) => `Race ${i + 1} of ${c.races.length}`;
    const owner = () => [...room.members.values()].find((m) => same(pid(m), c.owner));
    const drive = {
      get id() { return c.id; }, get mode() { return mode; }, get breakEnds() { return breakEnds; },
      // Quick Race and the room list
      open: (p) => mode === 'over' || c.set.join || !raced(c) || (!!p && inIt(c, p)), raceNo: () => ({ i: Math.max(0, next()) + 1, n: c.races.length }),
      view: () => view(c), info: () => ({ code: room.code, locked: !!room.pass, n: room.members.size, max: room.max, mode, race: next(), left: mode === 'break' && breakEnds ? Math.max(0, (room.held || room.ends - Date.now())) : 0, held: !!room.held, stuck: mode === 'stuck', ...(wantPause ? { pause: true } : {}), ...(launchAt ? { live: live() } : {}) }),
      // may this member be in the next race? (joining later not allowed: only who was in it from the start)
      seatOk: (m) => mode === 'over' || drive.open(pid(m)) && (inIt(c, pid(m)) || Object.keys(c.players).length < CUP.online),
      ready() { if (mode === 'wait' && c.state === 'break') { T.clear(timer); rest(CUP.readyMs); } },      // two are ready after all (onShort)
      // a player whose game broke off two races today doesn't host while somebody else can
      hosts: (ids) => { const day = c.days.length, ok = ids.filter((id) => { const b = c.broke?.[pid(room.members.get(id) || {})]; return !(b && b[0] === day && b[1] >= 2); }); return ok.length ? ok : ids; },
      onLaunch(l) {
        if (mode === 'over') return;                // the room's own race, after the tournament
        T.clear(timer); mode = 'race'; seats.clear(); launchId = l.id; launchAt = now(); c.state = 'race';
        for (const id of l.seats) { const m = room.members.get(id); seats.set(id, { p: pid(m), n: m.name, cc: m.cc, laps: [], host: id === l.host }); }
        tell();
      },
      onLap(m, x) {                                 // a player's own game: a lap finished (live only until the race is over)
        const s = seats.get(m.id); if (!s || x.launch !== launchId || !launchAt) return;
        const lap = int(x.lap, 1, 8, 0), t = int(x.ticks, 1, 64 * 3600, 0); if (!t || lap !== s.laps.length + 1) return;
        s.laps.push(t); s.at = now(); if (CAR_CLASS[x.car] || goCar(x.car || '') >= 0) s.car = x.car;
        api.live(room, live());
      },
      onReport(m, l, x) {                           // a player's own game: the race's results
        const s = seats.get(m.id); if (!s || l.id !== launchId || !Array.isArray(x.players)) return;
        const rows = x.players.slice(0, 16).map((r) => ({ slot: int(r?.slot, 0, 15, -1), n: String(r?.name ?? '').slice(0, 16), done: pick(r?.done, [-1, 0, 1], 0), laps: int(r?.laps, 0, 8, 0), time: int(r?.time, 0, 64 * 3600 * 4, 0), best: int(r?.best, 0, 64 * 3600, 0), car: String(r?.car || '').toLowerCase().slice(0, 4) }));
        s.rep = { me: int(x.me, 0, 15, -1), rows };
        if (mode === 'results' && [...seats.values()].every((q) => q.rep || q.left)) settle();
      },
      onLeft(m) { const s = seats.get(m.id); if (s && !s.rep) { s.left = true; if (mode === 'results' && [...seats.values()].every((q) => q.rep || q.left)) settle(); } },
      // the room's race is over (or never got going: started false)
      onOver(l, started) {
        if (!launchAt) return;
        if (!started && ![...seats.values()].some((s) => s.rep || s.laps.length)) {
          launchAt = 0; seats.clear(); c.state = 'break';
          if (++tries >= 3) { stuck('The race didn\'t start three times.'); return; }
          rest(c.set.brk * CUP.minuteMs); return;
        }
        mode = 'results';
        if ([...seats.values()].every((s) => s.rep || s.left)) settle(); else later(CUP.lateMs, settle);
      },
      onShort() {                                   // the break is over with fewer than 2 ready
        if (mode === 'over') return;
        mode = 'wait'; api.say(room, 'Waiting for 2 players to be ready. The tournament pauses in 5 minutes otherwise.');
        later(CUP.shortMs, () => { if (mode === 'wait') pause('Paused: fewer than 2 players were ready.'); });
        tell();
      },
      onGone() {                                    // the last player left: the room closes
        T.clear(timer);
        if (launchAt && [...seats.values()].some((s) => s.rep || s.laps.length)) settle(true);
        if (drives.get(c.id) !== drive) return;                    // (the settled race ended it)
        drives.delete(c.id); room.cup = null;
        if (!over(c)) { c.state = 'paused'; c.moved ||= now(); save(c); log(`[cups] ${c.id} "${c.name}": paused, the room closed`); }
      },
      ended() { T.clear(timer); mode = 'over'; launchAt = 0; plain(); tell(); },        // the room keeps the result up, and races on without it
      drop() { T.clear(timer); drives.delete(c.id); if (room.cup === drive) { room.cup = null; plain(); api.cup(room, null); api.free(room); } },
      // the owner's (and, for some, whoever runs the room) buttons in the room
      act(m, x) {
        const p = pid(m), own = same(p, c.owner), runs = own || room.ownerId === m.id, racing = mode === 'race' || mode === 'results';
        const no = (text) => { m.json({ t: 'cupno', text }); };
        switch (x.do) {
          case 'set': {                              // the whole set-up again, before the start
            if (!own || mode !== 'setup') return;
            const s = cleanSetup({ ...x.cup, mode: 'online' }, now()); if (!s) return no('A tournament has 2 to 20 races.');
            Object.assign(c, { name: s.name, set: { ...s.set, mods: c.set.mods }, rules: s.rules, races: s.races.map((set) => ({ set, st: 'todo' })) }); save(c); setRoom(); tell(); return;
          }
          case 'cancel': if (own && !raced(c) && !racing) { api.say(room, `${m.name} dropped the tournament.`); remove(c, 'dropped by its owner'); } return;
          case 'start': {
            if (!runs || !['setup', 'wait'].includes(mode)) return;
            const n = api.ready(room).length; if (n < 2) return no('Two players have to be ready first.');
            if (!c.days.length || newDay) { newDay = false; c.days.push(now()); }
            T.clear(timer); c.state = 'break'; delete c.next; save(c);
            api.say(room, `The tournament ${c.days.length > 1 ? 'goes on' : 'starts'}: ${c.name}.`);
            rest(CUP.startMs); return;
          }
          case 'pause': {
            if (!runs || mode === 'setup' || mode === 'over') return;
            const at = when(x.next);
            if (racing) { wantPause = wantPause && !x.next ? null : { at, by: m.name }; api.say(room, wantPause ? `${m.name} pauses the tournament after this race.` : `${m.name}: no pause after this race.`); tell(); return; }
            if (at) c.next = at; pause(`${m.name} paused the tournament.`); return;
          }
          case 'next': {                             // the date it goes on, or starts; none: no date
            if (!own || !['setup', 'wait'].includes(mode)) return;
            const at = when(x.next); if (at) c.next = at; else delete c.next; save(c);
            api.say(room, at ? `${m.name} set the date for the tournament, see above.` : `${m.name} took the tournament's date away.`); tell(); return;
          }
          case 'end': {
            if (!own || mode === 'setup' || mode === 'over') return;
            if (racing && !x.now) { wantEnd = !wantEnd; api.say(room, wantEnd ? `${m.name} ends the tournament after this race.` : `${m.name}: the tournament goes on.`); tell(); return; }
            api.say(room, `${m.name} ended the tournament.`); T.clear(timer); finish(c, 'owner'); return;
          }
          case 'again': if (!runs || mode !== 'stuck') return; api.say(room, `${m.name}: once more.`); tries = 0; rest(CUP.readyMs); return;
          case 'skip': {                             // the next race (or the one that keeps breaking off)
            const i = int(x.i, 0, c.races.length - 1, next()); if (!own || racing || mode === 'over' || c.races[i]?.st !== 'todo') return;
            if (i === next() && x.i === undefined && mode !== 'stuck' && mode !== 'break' && mode !== 'wait') return;
            c.races[i].st = 'skip'; api.say(room, `${m.name} skipped ${num(i).toLowerCase()}.`); save(c); after(); return;
          }
          case 'race': {                             // change a race that hasn't begun, or add one
            if (!own || mode === 'setup' || mode === 'over') return;
            const i = x.i === undefined ? c.races.length : int(x.i, 0, c.races.length - 1, -1);
            if (i < 0 || (x.i !== undefined && (c.races[i].st !== 'todo' || (racing && i === next())))) return;
            if (i >= CUP.races) return no(`${CUP.races} races at most.`);
            const set = cleanRace(x.race, c.races[Math.min(i, c.races.length - 1)].set);
            if (x.i === undefined) c.races.push({ set, st: 'todo' }); else c.races[i].set = set;
            api.say(room, `${m.name} ${x.i === undefined ? 'added' : 'changed'} race ${i + 1}: ${TRACKS[set.track]}.`); save(c); if (!racing) setRoom(); tell(); return;
          }
          default:
        }
      },
    };
    let newDay = c.state === 'paused' && c.days.length > 0;      // continued on another day (or after a pause): the next start opens it
    const live = () => ({ race: next(), since: launchAt, seats: [...seats.values()].map((s) => ({ p: real(s.p), n: s.n, lap: s.laps.length, at: s.at || 0, time: s.laps.reduce((a, b) => a + b, 0), ...(s.left ? { left: true } : {}), ...(s.rep ? { in: true } : {}) })) });
    function setRoom() { const i = next(); if (i >= 0) api.setRace(room, { ...fullRace(c, i) }); }
    const plain = () => api.setRace(room, { ...room.race, car: undefined });       // the car for everyone was the tournament's
    function rest(ms) {                             // a break: the countdown runs to its end (lobby.mjs recount)
      mode = 'break'; breakEnds = Date.now() + ms; setRoom(); api.recount(room); tell();
    }
    function pause(text) {
      T.clear(timer); wantPause = null; mode = 'wait'; newDay = true; c.state = 'paused'; c.moved = now(); save(c);
      api.say(room, `${text} It goes on from here, or another day from its link.`); api.stop(room); setRoom(); tell();
      log(`[cups] ${c.id} "${c.name}": paused after ${c.races.filter((r) => r.st === 'done').length} races`);
    }
    function stuck(text) {
      mode = 'stuck'; launchAt = 0; c.state = 'break'; save(c);
      api.say(room, `${text} ${owner()?.name || nameOf(c, c.owner)} chooses: drive it again, or skip it.`); api.stop(room); tell();
      later(CUP.shortMs, () => { if (mode === 'stuck') { tries = 0; pause('Paused: nobody chose how to go on.'); } });
    }
    // what comes after a race that counts, or one skipped
    function after() {
      const i = next();
      if (i < 0 || wantEnd) { wantEnd = false; T.clear(timer); finish(c, i < 0 ? 'all' : 'owner'); return; }
      if (wantPause) { const w = wantPause; wantPause = null; if (w.at) c.next = w.at; pause(`${w.by} paused the tournament.`); return; }
      c.state = 'break'; tries = 0; save(c);
      if (room.members.size) rest(c.set.brk * CUP.minuteMs);
    }
    // the race's result, once everyone's report is in (or the late ones' time is up)
    function settle(closing = false) {
      T.clear(timer); launchAt = 0;
      const i = next(); if (i < 0) return;
      const rows = raceRows([...seats.values()], c.races[i].set.laps), fin = rows.filter((r) => r.done === 1);
      const host = [...seats.values()].find((s) => s.host);
      log(`[cups] ${c.id} race ${i + 1}: ${rows.map((r) => `${r.p} ${r.done === 1 ? (r.time / 64).toFixed(2) : r.why}`).join(', ')}`);
      if (!fin.length) {                            // mostly the host's game was gone: driven again, once by itself
        const r = c.races[i]; r.again = (r.again || 0) + 1;
        if (host?.left || !host?.rep) { c.broke ||= {}; const b = c.broke[host.p], day = c.days.length; c.broke[host.p] = b && b[0] === day ? [day, b[1] + 1] : [day, 1]; }
        c.state = 'break'; save(c); if (closing) return;
        if (r.again === 1) { api.say(room, 'Nobody finished, so this race doesn\'t count. It starts again once everyone is ready.'); rest(CUP.againMs); } else stuck('Nobody finished again.');
        return;
      }
      for (const s of seats.values()) enlist(c, s.p, s.n, s.cc);
      Object.assign(c.races[i], { st: 'done', rows: placeRows(rows), at: now(), day: Math.max(1, c.days.length) }); c.moved = now();
      const pts = racePoints(c, i, c.races[i].rows), t = standings(c, driven(c), everyone(c));
      api.say(room, `${num(i)}: ${c.races[i].rows.filter((r) => r.place).slice(0, 3).map((r) => `${r.place}. ${nameOf(c, r.p)} +${pts.get(r.p)}`).join(', ')}. ${t[0] ? `${nameOf(c, t[0].p)} leads with ${t[0].total}.` : ''}`);
      after();
    }
    drives.set(c.id, drive); room.cup = drive; setRoom();
    return drive;
  }
  // The rows of a race from everyone's reports. Each player's own game tells their car (me) and their
  // time; the others' games check it: two of them agreeing on another time win over it, by more than
  // half a second. A player without a report (left, crashed) who sent every lap has finished all the
  // same: the race time is their laps' sum
  function raceRows(seats, laps) {
    for (const s of seats) s.slot = s.rep && s.rep.me >= 0 && s.rep.rows.some((r) => r.slot === s.rep.me) ? s.rep.me : -1;
    const taken = new Set(seats.map((s) => s.slot).filter((x) => x >= 0));
    for (const s of seats) if (s.slot < 0) {        // by the name in the others' games
      const slots = new Set(seats.filter((o) => o.rep).flatMap((o) => o.rep.rows.filter((r) => r.n && r.n.toLowerCase() === s.n.toLowerCase() && !taken.has(r.slot)).map((r) => r.slot)));
      if (slots.size === 1) { s.slot = [...slots][0]; taken.add(s.slot); }
    }
    return seats.map((s) => {
      const own = s.rep?.rows.find((r) => r.slot === s.slot), sum = s.laps.length >= laps ? s.laps.slice(0, laps).reduce((a, b) => a + b, 0) : 0;
      const seen = s.slot < 0 ? [] : seats.filter((o) => o !== s && o.rep).map((o) => o.rep.rows.find((r) => r.slot === s.slot)).filter((r) => r?.done === 1 && r.time);
      const car = own?.car || s.car || seen[0]?.car || '', row = { p: s.p, car: carOk(car) ? car : '', laps: s.laps.slice(0, laps) };
      let time = own?.done === 1 ? own.time : !s.rep ? sum : 0;
      if (time) {
        const off = seen.filter((r) => Math.abs(r.time - time) > HALF);
        if (off.length >= 2 && Math.abs(off[0].time - off[1].time) <= HALF) { row.mark = 'others'; time = off[0].time; }
        else if (off.length && seats.length === 2) row.mark = 'differs';
        return { ...row, done: 1, time, best: own?.best || (s.laps.length ? Math.min(...s.laps) : 0) };
      }
      return { ...row, done: own?.done === -1 ? -1 : 0, time: 0, best: own?.best || 0, why: own?.done === -1 ? 'out' : own && !s.left ? 'dnf' : 'left' };
    });
  }

  // ---------------------------------------------------------------- Async: one player's try
  // (a lap's assists: a bit each, in this order; "on" and up to the player are both fine with them)
  const ASSISTS = SPEC.filter((s) => s.assist).map((s) => s.key);
  // a lap against what the race allows: '' or what doesn't fit
  function lapFits(c, i, x) {
    const r = fullRace(c, i), f = int(x.f, 0, 4095, -1), car = String(x.car || '');
    if (f < 0 || x.track !== r.track || x.laps !== r.laps || (f & 15) !== ((r.dir === 'back' ? 1 : 0) | (r.mirror ? 2 : 0) | (r.night ? 4 : 0) | (r.weather ? 8 : 0))) return 'another race';
    if (f & FLAG.instant && !r.instant) return 'instant steering';
    if (f & FLAG.gears && !r.gears) return 'the AT+ gearbox';
    if (f & FLAG.tuned && !r.tuning) return 'a tuned car';
    if (!!(f & FLAG.mods) !== !!c.set.mods) return c.set.mods ? 'no mods' : 'mods';
    if (f & FLAG.cheat && !r.gofast && r.cheatCars === 'off') return 'cheat codes';
    if ((int(x.as, 0, 31, 0) & ~ASSISTS.reduce((m, k, b) => m | (r[k] ? 1 << b : 0), 0))) return 'driving assists';
    const go = goCar(car);
    if (r.car ? car !== r.car : go >= 0 ? r.cheatCars !== 'pick' && r.cheatCars !== go : Number.isInteger(r.cheatCars)) return 'another car';
    if (!r.car && go < 0 && (!CAR_CLASS[car] || (r.cls !== 'any' && CAR_CLASS[car] !== r.cls))) return 'another car class';
    return '';
  }
  function drive(c, pl, m) {
    const i = int(m.race, 0, c.races.length - 1, -1);
    if (c.mode !== 'async' || i < 0) return { error: 'bad' };
    if (c.state !== 'open' || now() >= c.set.until) return { error: 'over', text: 'This tournament is over.' };
    const mine = c.tries.filter((t) => same(t.p, pl.p)), on = mine.find((t) => t.state === 'on' && now() - (t.seen || t.at) < 60e3);
    if (on) return { error: 'on', text: 'You are driving a race of this tournament already, in another window.' };
    if (left(c, pl.p, i) === 0) return { error: 'tries', text: 'No tries left in this race.' };
    if (mine.filter((t) => now() - t.at < 864e5 && t.state !== 'ticket').length >= CUP.day) return { error: 'day', text: 'That was a lot of driving: go on tomorrow.' };
    if (!inIt(c, pl.p) && Object.keys(c.players).length >= CUP.async) return { error: 'full', text: `This tournament is full (${CUP.async} players).` };
    c.tries = c.tries.filter((t) => !(t.state === 'ticket' && same(t.p, pl.p)));          // one that never got to the start
    const t = { id: code(10), p: pl.p, i, at: now(), state: 'ticket' };
    c.tries.push(t);
    return { ok: true, try: t.id, race: fullRace(c, i), i, left: left(c, pl.p, i), mods: !!c.set.mods };
  }
  function tryWord(c, pl, m, ip, cc) {
    const t = c.tries?.find((x) => x.id === m.try && same(x.p, pl.p));
    if (!t) return { error: 'gone', text: 'This try is not known here any more.' };
    if (m.do === 'go') {                             // the race is loaded: the try counts from here
      if (t.state !== 'ticket') return { ok: true };
      if (c.state !== 'open') return { error: 'over', text: 'This tournament is over.' };
      t.state = 'on'; t.at = t.seen = now(); t.lap = 0;
      enlist(c, pl.p, pl.n, cc); save(c);
      return { ok: true };
    }
    if (m.do === 'beat' || m.do === 'lap') {
      if (t.state !== 'on' && t.state !== 'lost') return { error: 'gone' };
      if (t.state === 'lost') { t.state = 'on'; save(c); }
      t.seen = now(); if (m.do === 'lap' && int(m.lap, 1, 8, 0) > (t.lap || 0)) t.lap = m.lap;
      return { ok: true };
    }
    // the end: done, quit, restart, crash, fail (never got to the start), left (the page closed)
    if (['done', 'quit', 'crash', 'fail', 'bad'].includes(t.state)) return { ok: true, state: t.state };
    if (t.state === 'ticket') { if (m.how !== 'done') { t.state = 'fail'; return { ok: true, state: 'fail' }; } }
    if (now() - t.at > CUP.lateResultMs || (over(c) && now() - c.set.until > CUP.graceMs)) return { error: 'late', text: 'This result came too late.' };
    t.seen = now();
    if (m.how !== 'done') {
      t.state = m.how === 'crash' ? 'crash' : 'quit'; t.why = pick(m.how, ['quit', 'restart', 'crash', 'left', 'out'], 'quit');
      // the game crashed: the try comes back, once in a race
      if (t.state === 'crash' && !triesOf(c, pl.p, t.i).some((x) => x !== t && x.free)) t.free = true;
      save(c); return { ok: true, state: t.state, back: !!t.free };
    }
    const laps = Array.isArray(m.laps) ? m.laps.slice(0, 8) : [], r = c.races[t.i].set, ticks = laps.map((x) => int(x?.ticks, 1, 64 * 3600, 0));
    const as = laps.reduce((m, x) => m | int(x?.as, 0, 31, 0), 0);
    const sum = ticks.reduce((a, b) => a + b, 0), time = int(m.time, 1, 64 * 3600 * 4, 0);
    const bad = laps.length !== r.laps || ticks.includes(0) || Math.abs(sum - time) > r.laps * 2 ? 'the laps and the time don\'t fit together'
      : sum / 64 > (now() - t.at) / 1000 + 5 ? 'faster than the clock'
      : laps.map((x) => lapFits(c, t.i, { ...x, track: m.track, laps: m.of })).find(Boolean) || '';
    const was = driven(c).find((d) => d.i === t.i)?.rows.find((x) => x.p === real(pl.p));
    Object.assign(t, { state: 'done', time, best: Math.min(...ticks), laps: ticks, car: String(laps[0]?.car || '').slice(0, 4), pace: int(m.pace, 1, 1000, 0), ...(as ? { as } : {}), ...(/^[a-z0-9]{8,16}$/.test(m.rp || '') ? { rp: m.rp } : {}), ...(bad ? { bad } : {}), drove: now() });
    enlist(c, pl.p, pl.n, cc); c.moved = now();
    // only each player's best keeps its laps
    for (const x of c.tries) if (x.i === t.i && same(x.p, t.p) && x.laps && counts(x) && (counts(t) || x !== t)) { const b = driven(c).find((d) => d.i === t.i)?.rows.find((y) => y.p === real(t.p)); if (b && b.id !== x.id) { delete x.laps; } }
    save(c);
    const row = driven(c).find((d) => d.i === t.i)?.rows.find((x) => x.p === real(pl.p));
    log(`[cups] ${c.id} race ${t.i + 1}: ${pl.n} (${pl.p}) ${(time / 64).toFixed(2)} s in ${t.car}${bad ? `, doesn't count: ${bad}` : `, place ${row?.place}`}${t.pace && t.pace < PACE ? `, at ${t.pace} % speed` : ''}`);
    return { ok: true, state: 'done', time, ...(bad ? { bad } : { place: row?.place, best: row?.id === t.id, ...(was ? { was: was.time } : {}) }) };
  }

  // the player's own part of a view: is it theirs, their tries; and for the owner what happened to everyone's
  function mine(c, p) {
    const own = same(c.owner, p), room = drives.get(c.id);
    return {
      p: real(p), own, ...(c.mode === 'async' ? {
        races: c.races.map((_, i) => ({ left: c.state === 'open' && now() < c.set.until ? left(c, p, i) : 0, tries: triesOf(c, p, i).filter((t) => t.state !== 'ticket' && t.state !== 'fail').map((t) => ({ id: t.id, at: t.at, state: t.state, ...(t.time ? { time: t.time } : {}), ...(t.why ? { why: t.why } : {}), ...(t.bad ? { bad: t.bad } : {}), ...(t.struck ? { struck: true } : {}), ...(t.back || t.free ? { back: true } : {}), ...(t.lap ? { lap: t.lap } : {}) })) })),
        ...(own ? { most: most(c), log: c.tries.filter((t) => t.state !== 'ticket' && t.state !== 'fail').sort((a, b) => b.at - a.at).slice(0, 200).map((t) => ({ id: t.id, p: real(t.p), i: t.i, at: t.at, state: t.state, ...(t.time ? { time: t.time } : {}), ...(t.why ? { why: t.why } : {}), ...(t.bad ? { bad: t.bad } : {}), ...(t.struck ? { struck: true } : {}), ...(t.back || t.free ? { back: true } : {}), ...(t.lap ? { lap: t.lap } : {}), ...(t.pace && t.pace < PACE ? { slow: t.pace } : {}) })) } : {}),
      } : { cont: !room && !over(c) && (own || (c.set.cont === 'any' && inIt(c, p))) }),
    };
  }
  // may this player go on with it in a new room? the tournament, or why not
  function resume(id, p) {
    const c = cups.get(String(id || ''));
    if (!c || c.mode === 'async') return { error: 'This tournament is not here any more.' };
    if (over(c)) return { error: 'This tournament is over.' };
    if (drives.has(c.id)) return { error: 'This tournament is being driven right now.', room: drives.get(c.id).info().code };
    if (!same(c.owner, p) && !(c.set.cont === 'any' && inIt(c, p))) return { error: 'Only its owner can continue this tournament.' };
    return { c };
  }

  const made = new Map();                          // address -> [made, hour]
  function mayMake(ip, p) {
    const hour = Math.floor(now() / 3600e3), n = made.get(ip);
    if (n && n[1] === hour && n[0] >= CUP.makePerHour) return 'That was a lot of tournaments: try again in an hour.';
    if (openOf(p) >= CUP.open) return `You have ${CUP.open} tournaments that aren't over yet: end one first.`;
    if (made.size > 10000) made.clear();
    made.set(ip, [n && n[1] === hour ? n[0] + 1 : 1, hour]);
    return '';
  }

  // ---- HTTP
  const send = (res, status, o) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin' }); res.end(JSON.stringify(o)); };
  const recent = () => [...cups.values()].filter((c) => c.listed && (raced(c) || drives.has(c.id) || c.state === 'open' || c.next > now())).sort((a, b) => over(a) - over(b) || b.moved - a.moved).slice(0, 10).map(brief);
  function act(m, ip, cc) {
    const pl = players?.byToken(m.k);
    if (['go', 'beat', 'lap', 'end'].includes(m.do) && !pl) return [404, { error: 'unknown' }];
    const c = m.do === 'make' ? null : cups.get(String(m.id || ''));
    if (m.do !== 'make' && !c) return [404, { error: 'gone', text: 'This tournament is not here any more.' }];
    if (m.do === 'chat') return [200, { chat: chat.view(c, pl?.p, m.v) }];
    if (m.do === 'unsay') { if (!pl) return [404, { error: 'unknown' }]; const r = chat.unsay(c, pl, m.line); return [r.error ? 403 : 200, { ...r, chat: chat.view(c, pl.p) }]; }
    if (m.do === 'view') return [200, { cup: view(c), ...(pl ? { me: mine(c, pl.p) } : {}) }];
    if (['go', 'beat', 'lap', 'end'].includes(m.do)) { const r = tryWord(c, pl, m, ip, cc); return [r.error ? 409 : 200, r]; }
    if (['make', 'drive', 'say'].includes(m.do)) {        // these make the player if this is their first time here
      if (!players) return [503, { error: 'busy' }];
      const u = m.do === 'say' && pl ? { pl } : players.use(m.k, cleanName(m.n), ip);
      if (!u.pl || u.error) return [409, { error: u.error || 'unknown', text: u.error === 'taken' ? 'That name is another player\'s. Pick another one first.' : 'Enter your name first.' }];
      if (m.do === 'say') { const r = chat.say(c, u.pl, m.text, ip, cc); return [r.error ? (r.error === 'slow' ? 429 : 409) : 200, { ...r, p: u.pl.p, ...(r.ok ? { chat: chat.view(c, u.pl.p) } : {}) }]; }
      if (m.do === 'drive') { const r = drive(c, u.pl, m); return [r.error ? 409 : 200, r]; }
      const s = cleanSetup(m.cup, now()); if (!s) return [400, { error: 'bad', text: 'A tournament has 2 to 20 races.' }];
      if (s.mode !== 'async') return [400, { error: 'bad' }];
      const why = mayMake(ip, u.pl.p); if (why) return [429, { error: 'busy', text: why }];
      const made = make(s, { p: u.pl.p, n: u.pl.n, cc }, m.cup.listed !== false);
      return [200, { ok: true, id: made.id }];
    }
    if (!pl || !same(c.owner, pl.p)) return [403, { error: 'owner', text: 'Only the tournament\'s owner can do that.' }];
    const t = c.tries?.find((x) => x.id === m.try);
    switch (m.do) {
      case 'back': if (!t || over(c)) return [409, { error: 'over' }]; t.back = true; if (t.state === 'on') t.state = 'lost'; save(c); return [200, { ok: true }];
      case 'strike': if (!t || t.state !== 'done' || over(c)) return [409, { error: 'over' }]; t.struck = m.on !== false; save(c); return [200, { ok: true }];
      case 'until': {
        if (c.mode !== 'async' || over(c) || !Number.isFinite(m.until) || m.until < now() + 60e3) return [409, { error: 'bad' }];
        c.set.until = Math.min(c.made + MAX_OPEN_MS, m.until); c.state = 'open'; save(c); return [200, { ok: true }];
      }
      case 'tries': {
        if (c.mode !== 'async' || over(c) || !TRIES.includes(m.tries)) return [409, { error: 'bad' }];
        if (m.tries && m.tries < most(c)) return [409, { error: 'used', text: `A player has used ${most(c)} tries in a race already, so it can't be fewer.` }];
        c.set.tries = m.tries; save(c); return [200, { ok: true }];
      }
      case 'next': { if (c.mode === 'async' || over(c)) return [409, { error: 'bad' }]; const at = when(m.next); if (at) c.next = at; else delete c.next; save(c); return [200, { ok: true }]; }
      case 'finish': if (over(c) || drives.has(c.id)) return [409, { error: 'over', text: drives.has(c.id) ? 'It is being driven right now: end it in its room.' : '' }]; finish(c, 'owner'); return [200, { ok: true, gone: !cups.has(c.id) }];
      case 'delete': if (drives.has(c.id) && drives.get(c.id).mode !== 'over') return [409, { error: 'on', text: 'It is being driven right now.' }]; remove(c, 'by its owner'); return [200, { ok: true, gone: true }];
      default: return [400, { error: 'bad' }];
    }
  }
  function handle(req, res, url, cc = '') {
    if (req.method === 'POST') {
      if (notOurPage(req)) { res.writeHead(403).end(); req.resume(); return; }
      let body = ''; req.setEncoding('utf8');
      req.on('data', (d) => { body += d; if (body.length > 64 << 10) req.destroy(); });
      req.on('end', () => {
        let m; try { m = JSON.parse(body); } catch {}
        if (!m || typeof m !== 'object') { send(res, 400, { error: 'bad' }); return; }
        if (url.pathname === '/__cups') {
          const p = players?.byToken(m.k)?.p;
          send(res, 200, { recent: recent(), mine: p ? [...cups.values()].filter((c) => (!over(c) || now() - c.ended < 3 * 864e5) && (same(c.owner, p) || inIt(c, p))).sort((a, b) => over(a) - over(b) || b.moved - a.moved).slice(0, 20).map((c) => ({ ...brief(c), own: same(c.owner, p) })) : [] });
          return;
        }
        const [status, o] = act(m, clientIp(req), cc); send(res, status, o);
      });
      return;
    }
    if (url.pathname === '/__cups') { send(res, 200, { recent: recent() }); return; }
    if (url.searchParams.has('spec')) { send(res, 200, { spec: FORM }); return; }
    const c = cups.get(url.searchParams.get('id') || '');
    if (!c) { send(res, 404, { error: 'gone' }); return; }
    send(res, 200, { cup: view(c) });
  }

  // ---- the clock: end dates, tries that went quiet, tournaments nobody drives any more
  function sweep() {
    const t = now();
    for (const c of [...cups.values()]) {
      if (over(c)) continue;
      if (c.mode === 'async') {
        let ch = false;
        for (const x of c.tries) if (x.state === 'on' && t - (x.seen || x.at) > CUP.silentMs) { x.state = 'lost'; x.why = 'left'; ch = true; }
        if (ch) save(c);
        if (t >= c.set.until && (t >= c.set.until + CUP.graceMs || !c.tries.some((x) => x.state === 'on'))) finish(c, 'date');
      } else if (!drives.has(c.id)) {
        if (idle(c) > (raced(c) ? CUP.idleMs : CUP.emptyMs)) finish(c, 'idle');
      }
    }
  }
  if (!clock) setInterval(sweep, 15e3).unref();

  return {
    make, setup: (x) => cleanSetup({ ...x, mode: 'online' }, now()), mayMake, attach, resume, view, brief, mine, handle, act, sweep, previewText, pid, cups,
    get: (id) => (ID.test(id || '') ? cups.get(id) : null),
    keeper(p) { keeper = String(p || ''); },
    // for cupdates.mjs: what a player still has to drive (Async), and what was sent already, kept with it
    todo: (c, p) => { const r = p ? mine(c, p).races : null; return r && { races: r.filter((x) => !x.tries.some((t) => t.state === 'done' && !t.bad)).length, tries: r.some((x) => x.left !== 0) }; },
    tell(c, what, v = now()) { (c.told ||= {})[what] = v; if (cups.has(c.id)) save(c); },
    playerOf: (k) => (k && players?.byToken(k)?.p) || '', real, owns: (c, p) => same(c.owner, p), room: (c) => drives.get(c.id)?.info() || null,
    // replays that a time here needs (replays.mjs prune keeps them)
    replays: () => new Set([...cups.values()].flatMap((c) => (c.tries || []).filter((t) => t.rp && counts(t) && t.laps).map((t) => t.rp))),
  };
}
