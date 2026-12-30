// The Stats screen's numbers (GET /__usage, stats.js): players, players online and races, by hour
// over the last 24 hours and by day over the last 7. Only counts leave the server: no names, no ids.
//
//   player   someone whose game ran then: from its first frame until they left the page
//            (analytics.mjs), and at every lap they finished. One person is their player id;
//            without a name yet it's the visitor id, which is a new one every day.
//   online   a player who was in an online race then (relay.mjs logPlay: 20 seconds or more)
//   race     a race somebody finished a lap in. Every player's page gives a race its own id, so an
//            online race is put together here: the same track, laps and direction, begun within
//            40 seconds, by players who were online then. (Checked against the page logs of a
//            week in December 2026: 494 online races here, 494 launches with a finished lap there.)
//
// The records of the last days are read once, when the server starts; after that it is told of
// each new one (event, play). The laps are laps.mjs's own.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const HOUR = 3600e3, DAY = 24 * HOUR, KEEP = 8 * DAY, FRESH = 60e3;
const SAME_START = 40e3;                                   // an online race's games begin this close together

export function createUsage(dir, { lapsSince, liveGames = () => [], resolve = (p) => p }) {
  const sessions = new Map();                              // a page's session -> {v, p, from, to}: its game ran
  let games = [];                                          // online: {who, from, to}
  const who = (r) => (r.p ? resolve(r.p) || r.p : r.v ? 'v:' + r.v : 'n:' + String(r.n || '').toLowerCase());

  function event(r) {
    if (!r.s) return;
    if (r.e === 'first_frame' && !sessions.has(r.s)) sessions.set(r.s, { v: r.v, p: r.p, from: r.t, to: r.t });
    const s = sessions.get(r.s); if (!s) return;
    if (r.p) s.p = r.p;
    if (r.e === 'end') s.to = Math.max(s.to, r.t);
  }
  const play = (r) => { games.push({ who: who(r), from: r.t - r.s * 1000, to: r.t }); };
  function prune(now) {
    for (const [k, s] of sessions) if (s.to < now - KEEP) sessions.delete(k);
    games = games.filter((g) => g.to >= now - KEEP);
  }

  const read = (kind, want, take) => {
    const since = Date.now() - KEEP, month = new Date(since).toISOString().slice(0, 7);
    for (const f of readdirSync(dir).filter((f) => f.startsWith(kind + '-') && f.slice(kind.length + 1) >= month).sort()) {
      for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
        if (!line || !want(line)) continue;
        try { const r = JSON.parse(line); if (r.t >= since) take(r); } catch {}
      }
    }
  };
  try {
    read('events', (l) => l.includes('"e":"first_frame"') || l.includes('"e":"end"'), event);
    read('play', () => true, play);
  } catch (e) { console.log('[usage] the records so far were not read:', e.message); }

  // every race of the last days: {t: its start, online}
  function races(laps, online) {
    const seen = new Set(), out = [], open = new Map();
    const starts = [];
    for (const r of laps) {
      if (!r.race || seen.has(r.race)) continue;
      seen.add(r.race);
      const p = who(r), at = online.get(p);
      starts.push({ t: r.t - r.lap * r.ticks * 1000 / 64, p, key: `${r.track}:${r.laps}:${r.f & 1}`, on: !!at?.some((g) => r.t >= g.from - 5e3 && r.t <= g.to + 20e3) });
    }
    starts.sort((a, b) => a.t - b.t);
    for (const s of starts) {
      if (!s.on) { out.push({ t: s.t, online: false }); continue; }
      const o = open.get(s.key);
      if (o && s.t - o.t < SAME_START && !o.in.has(s.p)) { o.in.add(s.p); continue; }
      open.set(s.key, { t: s.t, in: new Set([s.p]) }); out.push({ t: s.t, online: true });
    }
    return out;
  }

  let base = null;                                         // the records, the same for every time zone
  function records() {
    const now = Date.now(); prune(now);
    const all = [...games, ...liveGames().map((g) => ({ who: who(g), from: g.since, to: now })).filter((g) => now - g.from >= 20e3)];
    const online = new Map();
    for (const g of all) { if (!online.has(g.who)) online.set(g.who, []); online.get(g.who).push(g); }
    const laps = lapsSince(now - KEEP);
    return { now, all, raced: races(laps, online), laps: laps.map((r) => ({ t: r.t, who: who(r) })) };
  }

  // tz: minutes to add to local time for UTC (Date.getTimezoneOffset), so hours and days are the viewer's
  function summary(tz) {
    if (!base || Date.now() - base.now > FRESH) base = records();
    const { now, all, laps, raced } = base;
    const span = (step, n) => {
      const from = Math.floor((now - tz * 60e3) / step) * step + tz * 60e3 - (n - 1) * step;
      const sets = () => Array.from({ length: n + 1 }, () => new Set());                 // the last one: the whole time
      const P = sets(), O = sets(), R = Array(n + 1).fill(0), RO = Array(n + 1).fill(0);
      const mark = (S, w, a, b) => {
        if (b < from) return;
        for (let i = Math.max(0, Math.floor((a - from) / step)); i < n && from + i * step <= b; i++) S[i].add(w);
        S[n].add(w);
      };
      for (const s of sessions.values()) mark(P, who(s), s.from, s.to);
      for (const r of laps) mark(P, r.who, r.t, r.t);
      for (const g of all) { mark(P, g.who, g.from, g.to); mark(O, g.who, g.from, g.to); }
      for (const r of raced) { const i = Math.floor((r.t - from) / step); if (i < 0 || i >= n) continue; for (const k of [i, n]) { R[k]++; if (r.online) RO[k]++; } }
      const cut = (a) => a.slice(0, n), size = (S) => S.map((x) => x.size);
      return { from, step, players: cut(size(P)), online: cut(size(O)), races: cut(R), racesOnline: cut(RO),
        total: { players: P[n].size, online: O[n].size, races: R[n], racesOnline: RO[n] } };
    };
    return { now, h24: span(HOUR, 24), d7: span(DAY, 7) };
  }

  const cache = new Map();                                 // tz -> {t, body}
  function handle(req, res) {
    const q = Number(new URL(req.url, 'http://x').searchParams.get('tz')) || 0;
    const tz = Math.round(Math.max(-840, Math.min(840, q)) / 15) * 15;
    let c = cache.get(tz);
    if (!c || Date.now() - c.t > FRESH) { c = { t: Date.now(), body: JSON.stringify(summary(tz)) }; cache.set(tz, c); }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin' });
    res.end(c.body);
  }
  return { event, play, summary, handle };
}
