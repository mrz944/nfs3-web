// Replays for the lap records: the game's own replay of the race a best lap was driven in.
//
// At the end of every race that isn't online, the game writes replay.rp3 (f_004BD1E0): always
// 0x296f8 bytes, a copy of the race config (0x20f0 bytes, loaded at 0x6fbb40: track, direction,
// mirrored, night, weather, laps, the players and their cars and names) and then the recording.
// The page (main.js watchReplay) sees the file change after a race whose laps it sent, and
// uploads it here with the player key: POST /__replay?race=<id>. It is taken only when that
// race's laps are this player's and the file's settings are theirs, and kept gzipped in
// build/replays/<race>.rp3.gz. GET /__replay/<race>.rp3 gives it back; /__laps links it on
// that race's laps (laps.mjs). The game plays it from fedata/save/<name>.rp3 (Load > Replays),
// which is where the start page puts it.
// A replay that didn't go up when its race ended (its laps were refused, or the page closed)
// comes later, when the page opens: POST /__replay?race=late&at=<the file's time> (lateRace).
// Replays of races with no best lap on any board are deleted after an hour.
import { gunzipSync, gzipSync } from 'node:zlib';
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clientIp, notOurPage } from './relay.mjs';
import { TOKEN } from './players.mjs';
import { ASSISTS_SINCE, FLAG as LAP } from './laps.mjs';

export const REPLAY_SIZE = 0x296f8, CONFIG_SIZE = 0x20f0;
// race settings in the config copy at the start of the file (0x6fd4ac.. - 0x6fbb40, game.c):
// laps is the race's (a knockout round's 4 on Hometown, say), menuLaps the Single Race menu's,
// which builds before 2026-11-16 17:50 sent with their laps
const AT = { track: 0x196c, backward: 0x1980, mirrored: 0x1984, night: 0x1988, weather: 0x198c, laps: 0x1974, menuLaps: 0x1990 };
const FLAG = { backward: 1, mirrored: 2, night: 4, weather: 8 };
// the cheat codes typed in the menus (0x6fd4fc in the config, runtime/game.c): GOFAST 1, TDRIVE and
// GO<nn> 2, MONKEY 4, RUSHHOUR 8, BULLHORN 0x10, MADLAND 0x20. A race with any of them on but
// RUSHHOUR (more traffic) and BULLHORN (a sound) counts on the cheats & mods boards (laps.mjs).
export const CHEAT_AT = 0x19bc, CHEATS_UNFAIR = 0x27;
const CHEAT_NAMES = ['GOFAST', 'TDRIVE', 'MONKEY', 'RUSHHOUR', 'BULLHORN', 'MADLAND'];
export const cheatNames = (c) => CHEAT_NAMES.filter((_, i) => c & (1 << i)).join(' ');
// player 1's car (the one whose laps the page sends), from its race block (0x6fd52c in the config,
// runtime/game.c): the gearbox (+0x1c, 1 automatic; +0x3f 'G': the smarter automatic) and the
// Car Tuning's 7 floats (+0x40), as -100..100 % from the game's defaults and ranges (0x55d024,
// 0x55d040, 0x55d05c in nfs3.exe); tu is null when it's the defaults. f: as laps.mjs FLAG has them.
// Builds before 2026-12-08 marked it with "GEAR" at +0x08, which the file loses (the game puts the
// car's 16-byte key over +0x00..+0x0f): their replays drive the game's automatic when played, and a
// smarter automatic reads as the game's here. withGears puts the mark in those (laps driven with it
// have always said so themselves, FLAG.gears).
// The driving assists are words in the race config (braking 0x1934, collision recovery 0x1944,
// traction 0x1948, best line 0x193c, navigator 0x1940; 1 on): as, the bits laps.mjs keeps.
const ASSISTS_AT = [0x1934, 0x1944, 0x1948, 0x193c, 0x1940];
export const BLOCK_AT = 0x19ec, TUNE_AT = BLOCK_AT + 0x40, GEAR_AT = BLOCK_AT + 0x3f, GEAR_ON = 0x47;
const TUNE_DEF = [1, 0, 1, 1, 1, 1, 1], TUNE_HI = [2, 0.2, 1.2, 1.15, 1.5, 2, 2], TUNE_LO = [0, -0.2, 0.8, 0.85, 0.5, 0, 0];
export function replayCar(buf) {
  const v = TUNE_DEF.map((_, i) => buf.readFloatLE(TUNE_AT + 4 * i));
  const tu = v.every((x, i) => Math.abs(x - TUNE_DEF[i]) <= 1e-4) ? null : v.map((x, i) => {
    const d = x - TUNE_DEF[i], pct = Math.abs(d) <= 1e-4 ? 0 : d > 0 ? d / (TUNE_HI[i] - TUNE_DEF[i]) : d / (TUNE_DEF[i] - TUNE_LO[i]);
    return Math.round(Math.max(-1, Math.min(1, pct)) * 100) || 0;
  });
  const gb = buf.readUInt32LE(BLOCK_AT + 0x1c) !== 1 ? 512 : buf[GEAR_AT] === GEAR_ON ? 32 : 1024;
  const as = ASSISTS_AT.reduce((m, a, i) => m | (buf.readUInt32LE(a) ? 1 << i : 0), 0);
  return { f: gb | (tu ? 256 : 0) | (as ? 2048 : 0), ...(tu ? { tu } : {}), ...(as ? { as } : {}) };
}
// a replay of a race driven with the smarter automatic (its laps say so), with the mark in player
// 1's block (an automatic's, the padding byte still free); the same bytes when it's there or can't be
export function withGears(buf) {
  if (buf.length !== REPLAY_SIZE || buf[GEAR_AT] || buf.readUInt32LE(BLOCK_AT + 0x1c) !== 1) return buf;
  const out = Buffer.from(buf); out[GEAR_AT] = GEAR_ON;
  return out;
}
const PER_HOUR = 30;
const ID = /^[a-z0-9]{8,16}$/;

// the race a replay is of, from its config copy (null when it isn't one of the game's replays)
export function replayInfo(buf) {
  if (buf.length !== REPLAY_SIZE || buf.readUInt32LE(0) !== CONFIG_SIZE) return null;
  const u = (k) => buf.readUInt32LE(AT[k]);
  let f = 0;
  for (const k of Object.keys(FLAG)) if (u(k)) f |= FLAG[k];
  return { track: u('track'), flags: f, laps: u('laps'), menuLaps: u('menuLaps'), cheats: buf[CHEAT_AT] };
}

export function createReplays(dir, { players, laps }) {
  mkdirSync(dir, { recursive: true });
  const have = new Set(readdirSync(dir).filter((f) => /^[a-z0-9]+\.rp3\.gz$/.test(f)).map((f) => f.split('.')[0]));
  laps.hasReplay = (id) => have.has(id);
  const file = (id) => join(dir, `${id}.rp3.gz`);

  const recent = new Map();             // ip -> [uploads, hour]
  function send(res, code, o) {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(o));
  }
  function handlePost(req, res, url) {
    if (notOurPage(req)) { res.writeHead(403).end(); req.resume(); return; }
    const ip = clientIp(req), hour = Math.floor(Date.now() / 3600e3), c = recent.get(ip);
    if (c && c[1] === hour && c[0] >= PER_HOUR) { req.resume(); send(res, 429, { error: 'busy' }); return; }
    if (recent.size > 10000) recent.clear();
    recent.set(ip, [c && c[1] === hour ? c[0] + 1 : 1, hour]);
    const at = Number(url.searchParams.get('at')), key = String(req.headers['x-player-key'] || '');
    let race = url.searchParams.get('race') || '';
    const chunks = []; let size = 0;
    req.on('data', (d) => { size += d.length; if (size > REPLAY_SIZE) req.destroy(); else chunks.push(d); });
    req.on('end', () => {
      const late = race === 'late';
      if ((!late && !ID.test(race)) || (late && !(at > 0)) || !TOKEN.test(key)) { send(res, 400, { error: 'bad' }); return; }
      const pl = players.byToken(key);
      if (!pl) { send(res, 404, { error: 'unknown' }); return; }
      const buf = Buffer.concat(chunks), info = replayInfo(buf);
      if (!info) { send(res, 400, { error: 'not a replay' }); return; }
      const fits = (r) => info.track === r.track && info.flags === (r.f & 15) && (info.laps === r.laps || info.menuLaps === r.laps);
      if (late) race = lateRace(pl.p, info, at, fits);
      if (!race) { send(res, 404, { error: 'no such race' }); return; }
      const own = laps.lapsOfRace(race);
      if (!own.length || own.some((r) => laps.owner(r) !== pl.p)) { send(res, 404, { error: 'no such race' }); return; }
      const r = own[0];
      if (!fits(r)) { send(res, 409, { error: 'another race', info }); return; }
      // driven with a cheat code on: the race's laps go to the cheats & mods boards. The replay is
      // kept like any other: the game loads the codes with it (and the GO<nn> car's number), plays
      // the same race, and turns them off again when it's left (tested 2026-12-30)
      if (info.cheats & CHEATS_UNFAIR) {
        const why = 'cheat codes on: ' + cheatNames(info.cheats);
        if (laps.cheated(race, why)) console.log(`[replays] ${pl.n} (${pl.p}): race ${race}, ${why}: its laps go to the cheats & mods boards`);
      // the game flagged the laps, but no code is on in the file: it isn't these laps' replay
      } else if (own.some((l) => l.f & LAP.cheat)) { send(res, 409, { error: 'cheat', why: 'driven in a cheat car or with cheat codes on' }); return; }
      // the car's gearbox, tuning and driving assists, for laps from a build that didn't send them
      // (laps.mjs); laps that sent their tuning sent the rest but (before 2026-12-09) the assists.
      // None (as 0) is listed too: the replay may go, what it showed stays
      const car = replayCar(buf), as = car.as || 0, sent = own.every((l) => String(l.b || '') >= ASSISTS_SINCE);
      const set = own.some((l) => l.tu) ? (sent ? null : { f: as ? 2048 : 0, as }) : { ...car, as };
      if (set && laps.carSetup(race, set)) console.log(`[replays] ${pl.n} (${pl.p}): race ${race}, car setup from the replay: flags ${set.f}${set.tu ? `, tuning ${set.tu.join(' ')}` : ''}, assists ${set.as || 'none'}`);
      if (have.has(race)) { send(res, 200, { ok: true, had: true }); return; }
      try {
        writeFileSync(file(race) + '.tmp', gzipSync(buf, { level: 9 }));
        renameSync(file(race) + '.tmp', file(race));
      } catch (e) { console.log('[replays] write failed:', e.message); send(res, 500, { error: 'write' }); return; }
      have.add(race); laps.changed();
      console.log(`[replays] ${pl.n} (${pl.p}): race ${race}, track ${r.track}, ${own.length} lap(s)${late ? ', sent late' : ''}`);
      send(res, 200, { ok: true, race });
    });
  }
  // A replay the page didn't send when its race ended (POST /__replay?race=late&at=<the file's
  // time>): replay.rp3 stays in the browser until the next race, and the page offers it when it
  // opens. Its race: this player's race without a replay, with the file's settings, whose last
  // lap came closest to the file's time (15 minutes before it at most; laps put back from the
  // page logs carry times up to a few minutes late, and the clocks differ a little).
  function lateRace(p, info, at, fits) {
    let best = null, gap = Infinity;
    const end = new Map();                 // race -> its last lap's time
    for (const r of laps.lapsOf(p)) if (r.race && !have.has(r.race) && fits(r)) end.set(r.race, Math.max(end.get(r.race) || 0, r.t));
    for (const [id, t] of end) {
      const d = at - t;
      if (d < -10 * 60e3 || d > 15 * 60e3) continue;
      if (Math.abs(d) < gap) { gap = Math.abs(d); best = id; }
    }
    return best;
  }
  function handleGet(req, res, url) {
    const id = (/^\/__replay\/([a-z0-9]+)\.rp3$/.exec(url.pathname) || [])[1];
    if (!id || !have.has(id)) { res.writeHead(404).end('not found'); return; }
    let body;
    try { body = gunzipSync(readFileSync(file(id))); } catch { res.writeHead(404).end('not found'); return; }
    if (laps.lapsOfRace(id).some((r) => r.f & 32)) body = withGears(body);   // driven with the smarter automatic
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream', 'Content-Length': body.length, 'Cache-Control': 'public, max-age=86400',
      'Content-Disposition': `attachment; filename="nfs3-${id}.rp3"`, 'Cross-Origin-Resource-Policy': 'same-origin',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }
  // replays no board needs: gone an hour after they came (a race's laps all arrive before it)
  function prune() {
    const keep = laps.bestRaces();
    for (const id of cups?.replays() || []) keep.add(id);                   // and those of tournaments' times (cups.mjs)
    for (const id of [...have]) {
      if (keep.has(id)) continue;
      try { if (Date.now() - statSync(file(id)).mtimeMs < 3600e3) continue; unlinkSync(file(id)); } catch {}
      have.delete(id);
    }
    laps.changed();
  }
  setInterval(prune, 3600e3).unref();
  let cups = null;
  return { handlePost, handleGet, prune, setCups: (x) => { cups = x; }, has: (id) => have.has(id) };
}
