// Lap records driven with a cheat code on (GOFAST and the like, see runtime/game.c): finds them
// from the game's replays of the races (the cheat byte in the replay's config copy), and lists
// them in cheats.jsonl next to the laps: their laps go to the cheats & mods boards (web/laps.mjs).
//
//   node tools/lap-cheats.mjs [--data build]              show what it finds
//   node tools/lap-cheats.mjs --write                     list the races with a cheat in their replay
//   node tools/lap-cheats.mjs --write --unchecked         and the races without a replay of the players
//                                                         those were by (nothing to check them by)
//
// The server reads cheats.jsonl when it starts: restart it afterwards. To put a race back on the
// standard boards, delete its line from the file (and restart).
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { CHEAT_AT, CHEATS_UNFAIR, cheatNames, REPLAY_SIZE } from '../web/replays.mjs';

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const data = arg('--data') || 'build', write = process.argv.includes('--write'), unchecked = process.argv.includes('--unchecked');
const lapsDir = join(data, 'laps'), replayDir = join(data, 'replays'), cheatsFile = join(lapsDir, 'cheats.jsonl');

const laps = [];
for (const f of readdirSync(lapsDir).filter((f) => /^laps-.*\.jsonl$/.test(f)).sort())
  for (const line of readFileSync(join(lapsDir, f), 'utf8').split('\n')) { if (line) try { laps.push(JSON.parse(line)); } catch {} }
const races = new Map();
for (const r of laps) if (r.race) { if (!races.has(r.race)) races.set(r.race, []); races.get(r.race).push(r); }
const listed = new Set();
if (existsSync(cheatsFile)) for (const line of readFileSync(cheatsFile, 'utf8').split('\n')) { if (line) try { listed.add(JSON.parse(line).race); } catch {} }

const replay = new Map();             // race -> its cheat byte
for (const f of readdirSync(replayDir).filter((f) => /^[a-z0-9]+\.rp3\.gz$/.test(f))) {
  let b; try { b = gunzipSync(readFileSync(join(replayDir, f))); } catch { continue; }
  if (b.length === REPLAY_SIZE) replay.set(f.split('.')[0], b[CHEAT_AT]);
}
const time = (t) => `${Math.floor(t / 3840)}:${((t % 3840) / 64).toFixed(2).padStart(5, '0')}`;
const who = (ls) => `${ls[0].n}${ls[0].p ? ` (${ls[0].p})` : ''}`;
const out = [];                        // [race, why]
const cheaters = new Set();
for (const [race, c] of replay) {
  if (!(c & CHEATS_UNFAIR)) continue;
  const ls = races.get(race) || [];
  if (ls[0]?.p) cheaters.add(ls[0].p);
  out.push([race, 'cheat codes on: ' + cheatNames(c)]);
  console.log(`${race}  ${cheatNames(c).padEnd(8)} ${who(ls)}, track ${ls[0]?.track} f${ls[0]?.f} ${ls[0]?.car}, best ${ls.length ? time(Math.min(...ls.map((r) => r.ticks))) : '-'} (${ls.length} laps)`);
}
console.log(`${out.length} of ${replay.size} replays were raced with a cheat on, by ${cheaters.size} player(s)`);
if (unchecked) {
  let n = 0;
  for (const [race, ls] of races) {
    if (!cheaters.has(ls[0].p) || replay.has(race)) continue;
    out.push([race, 'no replay to check, by a player seen with cheat codes on']); n++;
  }
  console.log(`${n} race(s) of those players have no replay to check them by`);
}
const add = out.filter(([race]) => !listed.has(race));
if (!write) { console.log(`${add.length} race(s) not in ${cheatsFile} yet (--write adds them)`); process.exit(0); }
for (const [race, why] of add) appendFileSync(cheatsFile, JSON.stringify({ t: Date.now(), race, why }) + '\n');
console.log(`added ${add.length} race(s) to ${cheatsFile}: restart the server for the boards`);
