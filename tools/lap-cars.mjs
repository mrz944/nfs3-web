// The car of lap records from builds that didn't send it (before 2026-12-08): its gearbox (manual,
// the game's automatic, the smarter automatic) and its Car Tuning, from the game's replay of the
// race (player 1's race block in the replay's config copy, web/replays.mjs replayCar); and the
// driving assists of those before 2026-12-09. Lists them in cars.jsonl next to the laps; the
// boards tag those laps with them (web/laps.mjs): the tuning and assists always, the gearbox
// where the lap doesn't say (the smarter automatic reads as the game's in older replays).
//
//   node tools/lap-cars.mjs [--data build]      show what it finds
//   node tools/lap-cars.mjs --write             add the races not listed yet to cars.jsonl, and
//                                               the assists of the ones listed without them
//
// The server reads cars.jsonl when it starts: restart it afterwards. New replays are read as
// they come (replays.mjs), so this is needed once, for the replays already kept.
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { REPLAY_SIZE, replayCar } from '../web/replays.mjs';

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const data = arg('--data') || 'build', write = process.argv.includes('--write');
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

const out = [], count = { 512: 0, 1024: 0, 32: 0, tuned: 0, assists: 0, added: 0 };
for (const f of readdirSync(replayDir).filter((f) => /^[a-z0-9]+\.rp3\.gz$/.test(f))) {
  const race = f.split('.')[0], ls = races.get(race), had = listed.get(race);
  if (!ls || ls.some((r) => r.as) || had?.as) continue;              // its laps or its line say all
  const whole = !had && !ls.some((r) => r.tu);                       // else only its assists are news
  let b; try { b = gunzipSync(readFileSync(join(replayDir, f))); } catch { continue; }
  if (b.length !== REPLAY_SIZE) continue;
  const car = replayCar(b);
  if (whole) {
    count[car.f & (32 | 512 | 1024)]++; if (car.tu) count.tuned++; if (car.as) count.assists++;
    out.push({ race, ...car });
  } else if (car.as) {
    count.added++;
    const { t, ...was } = had || {};
    out.push({ ...was, race, f: (had?.f || 0) | 2048, as: car.as });
  }
}
console.log(`${out.length} line(s): ${out.length - count.added} race(s) to list (${count[512]} manual, ${count[1024]} automatic, ${count[32]} smarter automatic; ${count.tuned} tuned, ${count.assists} with assists), ${count.added} with assists to add`);
if (write && out.length) {
  appendFileSync(carsFile, out.map((c) => JSON.stringify({ t: Date.now(), ...c })).join('\n') + '\n');
  console.log(`added to ${carsFile}: restart the server`);
} else if (!write) console.log('(--write to add them)');
