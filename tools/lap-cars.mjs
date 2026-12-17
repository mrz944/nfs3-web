// The car of lap records from builds that didn't send it (before 2026-12-08): its gearbox (manual,
// the game's automatic, the smarter automatic) and its Car Tuning, from the game's replay of the
// race (player 1's race block in the replay's config copy, web/replays.mjs replayCar); and the
// driving assists of those before 2026-12-09, none included (as 0), so they stay known when the
// replay goes. Lists them in cars.jsonl next to the laps; the boards tag those laps with them
// (web/laps.mjs): the tuning and assists always, the gearbox where the lap doesn't say (the
// smarter automatic reads as the game's in older replays).
//
//   node tools/lap-cars.mjs [--data build]      show what it finds
//   node tools/lap-cars.mjs --write             add the races not listed yet to cars.jsonl, and
//                                               the assists of the ones listed without them
//   node tools/lap-cars.mjs --none <race> --write
//                                               a race whose replay is gone but was seen to have
//                                               no assists on: list it so
//
// The server reads cars.jsonl when it starts: restart it afterwards. New replays are read as
// they come (replays.mjs), so this is needed once, for the replays already kept.
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { REPLAY_SIZE, replayCar } from '../web/replays.mjs';
import { ASSISTS_SINCE, assistsRead } from '../web/laps.mjs';

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const data = arg('--data') || 'build', write = process.argv.includes('--write'), none = arg('--none');
const lapsDir = join(data, 'laps'), replayDir = join(data, 'replays'), carsFile = join(lapsDir, 'cars.jsonl');

const races = new Map();              // race -> its laps
for (const f of readdirSync(lapsDir).filter((f) => /^laps-.*\.jsonl$/.test(f)).sort())
  for (const line of readFileSync(join(lapsDir, f), 'utf8').split('\n')) {
    if (!line) continue;
    let r; try { r = JSON.parse(line); } catch { continue; }
    if (r.race) { if (!races.has(r.race)) races.set(r.race, []); races.get(r.race).push(r); }
  }
const listed = new Map();             // race -> its line (the last one)
if (existsSync(carsFile)) for (const line of readFileSync(carsFile, 'utf8').split('\n')) { if (line) try { const c = JSON.parse(line); listed.set(c.race, c); } catch {} }

const out = [], count = { 512: 0, 1024: 0, 32: 0, tuned: 0, assists: 0, added: 0, none: 0 };
// the assists of a race listed without them, as 0 for none
const withAssists = (race, had, as) => { const { t, ...was } = had || {}; return { f: 0, ...was, race, ...(as ? { f: (had?.f || 0) | 2048 } : {}), as }; };
const known = (race) => { const ls = races.get(race), had = listed.get(race);   // its laps or its line say
  return !ls || ls.every((r) => String(r.b || '') >= ASSISTS_SINCE) || (had && assistsRead(had)); };
if (none) {
  if (!races.has(none)) { console.log(`no laps of race ${none}`); process.exit(1); }
  if (known(none)) { console.log(`race ${none}: its assists are known already`); process.exit(0); }
  out.push(withAssists(none, listed.get(none), 0)); count.added++; count.none++;
} else for (const f of readdirSync(replayDir).filter((f) => /^[a-z0-9]+\.rp3\.gz$/.test(f))) {
  const race = f.split('.')[0], ls = races.get(race), had = listed.get(race);
  if (known(race)) continue;
  const whole = !had && !ls.some((r) => r.tu);                       // else only its assists are news
  let b; try { b = gunzipSync(readFileSync(join(replayDir, f))); } catch { continue; }
  if (b.length !== REPLAY_SIZE) continue;
  const car = replayCar(b);
  if (whole) {
    count[car.f & (32 | 512 | 1024)]++; if (car.tu) count.tuned++; if (car.as) count.assists++;
    out.push({ race, ...car, as: car.as || 0 });
  } else {
    count.added++; if (!car.as) count.none++;
    out.push(withAssists(race, had, car.as || 0));
  }
}
console.log(`${out.length} line(s): ${out.length - count.added} race(s) to list (${count[512]} manual, ${count[1024]} automatic, ${count[32]} smarter automatic; ${count.tuned} tuned, ${count.assists} with assists), ${count.added} with their assists to add (${count.none} none)`);
if (write && out.length) {
  appendFileSync(carsFile, out.map((c) => JSON.stringify({ t: Date.now(), ...c })).join('\n') + '\n');
  console.log(`added to ${carsFile}: restart the server`);
} else if (!write) console.log('(--write to add them)');
