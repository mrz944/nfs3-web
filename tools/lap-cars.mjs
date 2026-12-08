// The car of lap records from builds that didn't send it (before 2026-12-08): its gearbox (manual,
// the game's automatic, the smarter automatic) and its Car Tuning, from the game's replay of the
// race (player 1's race block in the replay's config copy, web/replays.mjs replayCar). Lists them
// in cars.jsonl next to the laps; the boards tag those laps with them (web/laps.mjs): the tuning
// always, the gearbox where the lap doesn't say (the smarter automatic reads as the game's here).
//
//   node tools/lap-cars.mjs [--data build]      show what it finds
//   node tools/lap-cars.mjs --write             add the races not listed yet to cars.jsonl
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
const listed = new Set();
if (existsSync(carsFile)) for (const line of readFileSync(carsFile, 'utf8').split('\n')) { if (line) try { listed.add(JSON.parse(line).race); } catch {} }

const out = [], count = { 512: 0, 1024: 0, 32: 0, tuned: 0 };
for (const f of readdirSync(replayDir).filter((f) => /^[a-z0-9]+\.rp3\.gz$/.test(f))) {
  const race = f.split('.')[0], ls = races.get(race);
  if (!ls || listed.has(race) || ls.some((r) => r.tu)) continue;     // listed, or its laps say all
  let b; try { b = gunzipSync(readFileSync(join(replayDir, f))); } catch { continue; }
  if (b.length !== REPLAY_SIZE) continue;
  const car = replayCar(b);
  count[car.f & (32 | 512 | 1024)]++; if (car.tu) count.tuned++;
  out.push({ race, ...car });
}
console.log(`${out.length} race(s) to list: ${count[512]} manual, ${count[1024]} automatic, ${count[32]} smarter automatic; ${count.tuned} tuned`);
if (write && out.length) {
  appendFileSync(carsFile, out.map((c) => JSON.stringify({ t: Date.now(), ...c })).join('\n') + '\n');
  console.log(`added to ${carsFile}: restart the server`);
} else if (!write) console.log('(--write to add them)');
