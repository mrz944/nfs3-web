// The room as the race's lobby (docs/web-lobby-plan.md): the race the room's owner sets up, each
// player's car and Ready, the chat, the countdown and the choice of host. relay.mjs keeps the
// rooms and the sockets; this file keeps what the room says about the next race. No dependencies.
//
// Messages (on top of relay.mjs's):
//   -> {t:'race', race:{...}}          owner: change the race          <- {t:'race', race}
//   -> {t:'me', car, trans, color, ready, dl, mods}                     <- {t:'me', id, ...}
//      (Ready with the other Mods setting than the room's: not ready, a line to that player only)
//   -> {t:'chat', text}                                                 <- {t:'chat', line}
//   -> {t:'go'} / {t:'hold'}           owner: start now / stop or resume the countdown
//   -> {t:'pin', id}                   owner: this player hosts (null: the site picks)
//   -> {t:'kick', id}                  owner: out of the room for 10 minutes  <- {t:'kicked'} to them
//   -> {t:'name', name}                a new name (relay.mjs)            <- {t:'name', id, name}
//   -> {t:'auto', state, launch}       the game's autopilot (runtime/autopilot.c), for that launch  <- {t:'auto', id, state}
//   -> {t:'results', launch, players}  a player's game: the race's results        <- {t:'results', results}
//                                                                       <- {t:'phase', phase, left, held, launch}
//   welcome carries all of it as `lobby` (lobbyState()), with the room's Mods setting (mods:
//   true/false, null: any), which Ready needs.
//   -> {t:'cup', do, ...}              the room's tournament (cups.mjs act), who may: its owner, or whoever runs the room
//   -> {t:'lap', launch, lap, ticks, car}   a player's game, in a tournament's race: a lap finished
//                                                                       <- {t:'cup', cup}  its view, null: none any more
//                                                                       <- {t:'cuplive', live} / {t:'cupno', text}
// A room can drive a tournament (room.cup, a drive object from cups.mjs): then the race settings come
// from it, the countdown runs to the end of its breaks, and it hears of launches, results and leavers.

// The game's online race settings, as its lobby menus offer them (game/fedata/menus/mainmult.mnu,
// location.mnu, opponent.mnu, level.mnu; their lists in nfs3.exe's table at 0x5563e8, see
// runtime/autopilot.c, which puts them into the host's game). [value, label] pairs; the first is
// the default.
const ONOFF = [[0, 'Off'], [1, 'On']], ALLOW = [[1, 'Allowed'], [0, 'Not allowed']];
export const TRACKS = ['Hometown', 'Redrock Ridge', 'Atlantica', 'Rocky Pass', 'Country Woods', 'Lost Canyons', 'Aquatica', 'The Summit', 'Empire City'];
// The game's cheat cars, GO00 to GO20 (typed in its menus; runtime/cheats.c): the traffic's and the
// police's. A player's car is then "go12". room.js and main.js have the names too.
export const CHEAT_CARS = ['Mercedes-Benz SL 500 (R129)', 'Mazda MX-5 (NA)', 'Toyota Land Cruiser', 'Mercedes-Benz Unimog', 'BMW 5 Series (E34)', "Plymouth HEMI 'Cuda", 'Pickup Truck (1998)', 'Jeep Grand Cherokee', 'Van (1998)', 'Ford Mustang Convertible', 'Chevrolet C20 (Gen. 1)', 'Land Rover Discovery', 'GMC B-Series School Bus', 'Chevrolet Caprice (Taxi)', 'Chevrolet G30', 'Volvo 850', 'Audi 100 quattro', 'Ford Crown Victoria (Police)', 'Eagle Talon (Police)', 'Ford EL Falcon (Police)', 'Land Rover Discovery (Police)'];
const goCode = (i) => String(i).padStart(2, '0');
export const SPEC = [
  { key: 'type', label: 'Race', opts: [['single', 'Single Race'], ['pursuit', 'Hot Pursuit']] },   // Hot Pursuit: AI cops, no AI racers
  { key: 'track', label: 'Track', opts: TRACKS.map((t, i) => [i, t]) },
  { key: 'laps', label: 'Laps', opts: [[2, '2'], [4, '4'], [8, '8']] },              // the online game offers 2, 4, 8
  { key: 'dir', label: 'Direction', opts: [['fwd', 'Forward'], ['back', 'Backward']] },
  { key: 'mirror', label: 'Mirrored', opts: ONOFF },
  { key: 'night', label: 'Night', opts: ONOFF },
  { key: 'weather', label: 'Weather', opts: ONOFF },
  { key: 'cls', label: 'Car class', opts: [['any', 'Any class'], ['A', 'Class A'], ['B', 'Class B'], ['C', 'Class C']] },
  { key: 'opp', label: 'AI opponents', opts: [['none', 'None'], ['one', 'One'], ['full', 'Full grid']] },
  { key: 'oppSkill', label: 'AI skill', opts: [['normal', 'Normal'], ['aggressive', 'Aggressive']] },
  { key: 'oppCar', label: 'AI cars', opts: [['A', 'Class A'], ['B', 'Class B'], ['C', 'Class C']] },
  { key: 'traffic', label: 'Traffic', opts: [['off', 'Off'], ['on', 'On']] },
  // the room's rules (group: a box of their own on the page).
  // no game waits for another's packets (runtime/net.c, free running); off: the game's own way, all in step
  { key: 'free', group: 'rules', label: 'Smooth online', opts: [[1, 'On'], [0, 'Off']], hint: 'On: a bad connection never stops your game, the other cars catch up smoothly. Off: the way it was before, every game waits for the others.' },
  // the game's own online races stop at 8 cars in all; here the police and traffic come on top, up to 16
  // (runtime/autopilot.c, auto_grid, which also keeps them to what fits)
  { key: 'cops', group: 'rules', label: 'Police cars', opts: [[6, '6 (most)'], [5, '5'], [4, '4'], [3, '3'], [2, '2'], [1, '1'], [0, 'None']], hint: 'Hot Pursuit: how many police cars chase you, however many players race.' },
  { key: 'cars', group: 'rules', label: 'Traffic cars', opts: [[7, 'Most'], [4, '4'], [3, '3'], [2, '2'], [1, '1']], hint: 'With Traffic on: how many cars are on the road. Most: 7, in Hot Pursuit 4. A race has 16 cars at most, so 8 players with 6 police leave room for 2.' },
  { key: 'ghosts', group: 'rules', label: 'Ghost players', opts: ONOFF, hint: 'On: players see through each other\'s cars and drive through them. Police, traffic and AI racers stay solid.' },
  { key: 'gears', group: 'rules', label: 'AT+ gearbox', opts: ALLOW, hint: 'The smarter automatic from Options. Not allowed: everyone\'s automatic is the game\'s own.' },
  { key: 'tuning', group: 'rules', label: 'Speedrun tuning', opts: ALLOW, hint: 'The tuned car from Options, for players who have it on (needs Smooth online). Not allowed: every car drives as the game made it.' },
  { key: 'instant', group: 'rules', label: 'Instant steering', opts: ALLOW, hint: 'From Options. Not allowed: everyone steers the game\'s own way.' },
  // cheat codes (a box of their own): the game's own, which it switches off online (runtime/cheats.c)
  { key: 'gofast', group: 'cheats', label: 'GOFAST', opts: ONOFF, hint: 'The game\'s GOFAST code for every player: much stronger engines, a higher top speed and more grip.' },
  { key: 'cheatCars', group: 'cheats', label: 'Cheat cars', opts: [['off', 'Off'], ['pick', 'Players choose'], ...CHEAT_CARS.map((n, i) => [i, `Everyone: ${n} · GO${goCode(i)}`])], hint: 'The traffic and police cars from the game\'s GO codes. Players choose: they are in everyone\'s car list, in any class. Or one car for everyone.' },
  { key: 'aBrake', label: 'Braking assist', opts: ONOFF, assist: true },
  { key: 'aCollision', label: 'Collision recovery', opts: ONOFF, assist: true },
  { key: 'aTraction', label: 'Traction assist', opts: ONOFF, assist: true },
  { key: 'aLine', label: 'Best line', opts: ONOFF, assist: true },
  { key: 'aNav', label: 'Navigator', opts: ONOFF, assist: true },
];
// a tournament sets the first per race, the second for all its races (cups.mjs)
export const raceKeys = ['type', 'track', 'laps', 'dir', 'mirror', 'night', 'weather', 'cls', 'opp', 'oppSkill', 'oppCar', 'traffic', 'cops', 'cars'];
export const ruleKeys = SPEC.map((s) => s.key).filter((k) => !raceKeys.includes(k));
export const DEFAULT_RACE = Object.fromEntries(SPEC.map((s) => [s.key, s.opts[0][0]]));
const CAR = /^[a-z0-9]{2,8}$/;            // a car's folder name in gamedata/carmodel

// a change from the owner: only known keys and allowed values; returns the labels of what changed
export function changeRace(race, patch) {
  const changed = [];
  if (!patch || typeof patch !== 'object') return changed;
  for (const s of SPEC) {
    if (!(s.key in patch)) continue;
    let v = patch[s.key];
    const ok = s.opts.some(([o]) => o === v) || (s.car && typeof v === 'string' && CAR.test(v));
    if (!ok || race[s.key] === v) continue;
    race[s.key] = v;
    changed.push(`${s.label}: ${s.opts.find(([o]) => o === v)?.[1] ?? v}`);
  }
  return changed;
}

// a player's own choices; only what was sent changes
export function changeMe(c, m) {
  const out = {};
  if (typeof m.car === 'string' && CAR.test(m.car)) out.car = m.car;
  if (m.trans === 'auto' || m.trans === 'manual') out.trans = m.trans;
  if (Number.isInteger(m.color) && m.color >= 0 && m.color < 16) out.color = m.color;
  if (typeof m.ready === 'boolean') out.ready = m.ready;
  if (m.dl === null || (Number.isInteger(m.dl) && m.dl >= 0 && m.dl <= 100)) out.dl = m.dl;
  if (typeof m.mods === 'boolean') out.mods = m.mods;
  // the game options the player races with (the page's Options): shown to the others in the room
  if (m.aids && typeof m.aids === 'object' && !Array.isArray(m.aids)) out.aids = { instant: m.aids.instant === true, gears: m.aids.gears === true, tuning: m.aids.tuning === true };
  Object.assign(c, out);
  return out;
}
export const memberView = (c) => ({ car: c.car || '', trans: c.trans || 'auto', color: c.color || 0, ready: !!c.ready, dl: c.dl ?? null, mods: !!c.mods, auto: c.auto || 0, aids: c.aids || null });

// ---------------------------------------------------------------- chat
const CHAT_KEEP = 50, CHAT_MAX = 200;
const BANNED = ['nigg', 'fagg', 'hitler', 'nazi', 'kike', 'retard', 'rape', 'pedo', 'cunt', 'whore', 'chink', 'spic'];
const leet = (s) => s.toLowerCase().replace(/[0@]/g, 'o').replace(/[1!|]/g, 'i').replace(/3/g, 'e').replace(/4/g, 'a').replace(/[5$]/g, 's').replace(/7/g, 't').replace(/[^a-z]/g, '');
export const mask = (t) => t.replace(/\S+/g, (w) => (BANNED.some((b) => leet(w).includes(b)) ? '*'.repeat(w.length) : w));
// a chat line from a member, or a reason it was dropped (limits: 1 a second, 20 a minute, no
// repeats within 10 s)
export function chatLine(c, text) {
  const t = String(text ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX);
  if (!t) return null;
  const now = Date.now();
  if (now - (c.chatLast || 0) < 1000) return null;
  c.chatTimes = (c.chatTimes || []).filter((x) => now - x < 60e3);
  if (c.chatTimes.length >= 20) return null;
  if (t === c.chatText && now - c.chatLast < 10e3) return null;
  c.chatLast = now; c.chatText = t; c.chatTimes.push(now);
  return { id: c.id, n: c.name, text: mask(t), ts: now };
}

// ---------------------------------------------------------------- the room's lobby
export function lobbyInit(room) {
  Object.assign(room, {
    race: { ...DEFAULT_RACE }, chat: [], phase: 'waiting', ends: 0, started: 0, held: 0,
    pin: null, launch: null, timer: null, kicked: new Map(), ownerId: null,
    mods: null,              // the room's Mods setting, from its creator (null: any; relay.mjs)
  });
}
const others = (room) => [...room.members.values()];
const toRoom = (room, o) => { const s = JSON.stringify(o); for (const c of room.members.values()) c.sendText(s); };
export function say(room, text) {                       // a system line (made here, so it can't be faked)
  const line = { sys: true, text, ts: Date.now() };
  room.chat.push(line); if (room.chat.length > CHAT_KEEP) room.chat.shift();
  toRoom(room, { t: 'chat', line });
}
export function addChat(room, line) {
  room.chat.push(line); if (room.chat.length > CHAT_KEEP) room.chat.shift();
  toRoom(room, { t: 'chat', line });
}
const phaseMsg = (room) => ({
  t: 'phase', phase: room.phase, held: !!room.held, pin: room.pin, owner: room.ownerId,
  left: room.phase === 'countdown' ? Math.max(0, room.held || room.ends - Date.now()) : 0,
  wait: room.phase === 'countdown' && !!room.forOwner && !room.going,                  // for the owner to be ready
  launch: room.launch && { id: room.launch.id, host: room.launch.host, seats: room.launch.seats, race: room.launch.race },
});
export const sendPhase = (room) => toRoom(room, phaseMsg(room));
export function lobbyState(room) {
  const { t, ...p } = phaseMsg(room);
  return { ...p, mods: room.mods, race: room.race, chat: room.chat, spec: SPEC, results: room.results || null, cup: room.cup?.view() || null, members: Object.fromEntries(others(room).map((c) => [c.id, memberView(c)])) };
}
export const cheatsOn = (r) => !!r.gofast || (r.cheatCars ?? 'off') !== 'off';
// the browser's line about a room: the race, how many are ready, what's going on
export const roomRace = (room) => ({
  phase: room.phase, ready: others(room).filter((c) => c.ready).length, type: room.race.type,
  track: room.race.track, laps: room.race.laps, dir: room.race.dir, mirror: room.race.mirror, night: room.race.night, weather: room.race.weather, cls: room.race.cls,
  ...(cheatsOn(room.race) ? { cheats: true } : {}), ...(room.cup && room.cup.mode !== 'over' ? { cup: room.cup.raceNo() } : {}),
});
// the same in words, for the other games' pages, which don't know this game's tracks (others.mjs)
export const raceText = (g) => ({ track: TRACKS[g.track], laps: g.laps, pursuit: g.type === 'pursuit',
  more: [g.cup && `Tournament, race ${g.cup.i} of ${g.cup.n}`, g.dir === 'back' && 'Backward', g.mirror && 'Mirrored', g.night && 'Night', g.weather && 'Weather', g.cls && g.cls !== 'any' && `Class ${g.cls}`, g.cheats && 'Cheat codes'].filter(Boolean) });

// The countdown: it runs while 2 or more are ready. 20 s; +5 s for each new Ready (60 s at most
// from its start); 5 s once everyone in the room is ready. The owner can stop it (hold) or start
// at once (go: 3 s). It isn't for a race without the room's owner: while they aren't ready it runs
// LOBBY.ownerMs instead (forOwner), from the start again with whatever they do in the room, so it
// only runs out on an owner who is away. Until 2026-12-31 it was the same 20 s for everybody, and
// 51 of 891 races in two weeks left without the owner.
// Mods change the cars, so everyone in a race needs the room's setting
export const modsOk = (room, c) => room.mods == null || !!c.mods === room.mods;
export const ready = (room) => others(room).filter((c) => c.ready && c.state !== 'game' && modsOk(room, c) && (!room.cup || room.cup.seatOk(c)));
const ownerIn = (room, r) => !room.members.has(room.ownerId) || r.some((c) => c.id === room.ownerId);
export function recount(room, added = false) {
  if (room.phase === 'launch' || room.phase === 'racing') return;
  const now = Date.now(), r = ready(room);
  if (room.cup?.mode === 'break') { cupCount(room, r, now); return; }
  if (room.cup && room.cup.mode !== 'over') { stopCount(room); if (room.cup.mode === 'wait' && r.length > 1) room.cup.ready?.(); return; }
  if (r.length < 2) {
    if (room.phase === 'countdown') { clearTimeout(room.timer); room.phase = 'waiting'; room.held = 0; say(room, 'Countdown stopped: fewer than 2 players ready.'); sendPhase(room); }
    return;
  }
  const first = room.phase === 'waiting', wait = !ownerIn(room, r);
  if (first) { room.phase = 'countdown'; room.held = 0; room.going = false; }
  if (!room.going) {                                          // (going: the owner pressed Start now)
    const anew = first || wait !== room.forOwner;
    if (anew) { const ms = wait ? LOBBY.ownerMs : 20e3; room.forOwner = wait; room.started = now; room.ends = now + ms; if (room.held) room.held = ms; }
    else if (added && !room.held && !wait) room.ends = Math.min(room.started + 60e3, room.ends + 5e3);
    if (r.length === room.members.size && !room.held) room.ends = Math.min(room.ends, now + 5e3);
    if (anew && !room.held) say(room, wait ? `${r.length} players ready: the race waits for ${ownerName(room)}, who runs the room.` : `${r.length} players ready: the race starts in ${Math.round((room.ends - now) / 1000)} seconds.`);
  }
  schedule(room);
  sendPhase(room);
}
const ownerName = (room) => room.members.get(room.ownerId)?.name || 'the owner';
// the owner did something in the room (relay.mjs: the race, their car, the chat): not away
export function ownerHere(room, c) {
  if (c.id !== room.ownerId || room.phase !== 'countdown' || !room.forOwner || room.held || room.going) return;
  room.ends = Date.now() + LOBBY.ownerMs;
  schedule(room); sendPhase(room);
}
// a tournament's break: the countdown runs to its end, or 5 s once everyone in the room is ready
function cupCount(room, r, now) {
  const all = r.length > 1 && r.length === room.members.size, first = room.phase !== 'countdown';
  if (first) { room.phase = 'countdown'; room.started = now; room.held = 0; }
  room.forOwner = false;                                      // (its breaks are the same for everybody)
  if (!room.held && (first || all !== room.allReady)) room.ends = all ? Math.min(room.cup.breakEnds, now + 5e3) : Math.max(room.cup.breakEnds, now + 1e3);
  room.allReady = all;
  schedule(room);
  sendPhase(room);
}
export function stopCount(room) {
  if (room.phase !== 'countdown') return;
  clearTimeout(room.timer); room.phase = 'waiting'; room.held = 0; sendPhase(room);
}
function schedule(room) {
  clearTimeout(room.timer);
  if (room.phase !== 'countdown' || room.held) return;
  room.timer = setTimeout(() => launch(room), Math.max(0, room.ends - Date.now()));
  room.timer.unref?.();
}
export function hold(room, by) {
  if (room.phase !== 'countdown') return;
  if (room.held) { room.ends = Date.now() + room.held; room.held = 0; say(room, `${by} let the countdown run again.`); }
  else { room.held = Math.max(1000, room.ends - Date.now()); room.going = false; say(room, `${by} stopped the countdown.`); }
  schedule(room); sendPhase(room);
}
export function go(room, by) {
  if (ready(room).length < 2) return;
  if (room.phase === 'waiting') recount(room);
  if (room.phase !== 'countdown') return;
  room.held = 0; room.going = true; room.ends = Math.min(room.ends, Date.now() + 3e3);
  say(room, `${by} started the race.`);
  schedule(room); sendPhase(room);
}

// The host: the ready player whose slowest link to the others is the shortest, counting each
// member's reported round trips (net.js shareRtts), frame rate, and links that go through TURN or
// this server (they stall more: docs/netcode-two-paths-plan.md). The owner's pin wins.
// from: who may host, everyone in the race (seats) unless a tournament says otherwise
export function pickHost(room, from, seats = from) {
  if (room.pin && seats.includes(room.pin)) return room.pin;
  const info = (id) => room.members.get(id)?.info || {};
  let best = null;
  for (const a of from) {
    let worst = 0;
    for (const b of seats) if (a !== b) {
      const r = info(a).rtt?.[b] ?? info(b).rtt?.[a];
      const kind = info(a).links?.[b] ?? info(b).links?.[a];
      const cost = (r ?? 400) + (kind === 'turn' ? 80 : kind === 'relay' ? 40 : 0);
      worst = Math.max(worst, cost);
    }
    const fps = info(a).fps;
    worst += fps ? Math.max(0, 1000 / fps - 1000 / 60) * 4 : 0;
    if (!best || worst < best.worst || (worst === best.worst && a < best.id)) best = { id: a, worst };   // a tie: the same pick on every page
  }
  return best?.id ?? seats[0];
}
// launchMs: a launch without a race this long is off; lateMs: how long after the race began a seat
// that never said its race was loaded may still be on its way into it (tools/lobbytest.mjs shortens both)
// ownerMs: how long others who are ready wait for the room's owner to do something
// backMs: how long a room keeps its owner's place (owner, picked host) for that player to come back
export const LOBBY = { launchMs: 120e3, lateMs: 60e3, backMs: 90e3, ownerMs: 120e3 };
let launches = 0;
function launch(room) {
  const seats = ready(room).map((c) => c.id);
  if (seats.length < 2) { room.phase = 'waiting'; sendPhase(room); room.cup?.onShort(); return; }
  const host = pickHost(room, room.cup ? room.cup.hosts(seats) : seats, seats);
  room.launch = { id: `${Date.now().toString(36)}${(++launches).toString(36)}`, host, seats, race: { ...room.race }, at: Date.now() };
  room.raced = new Set();                                     // the seats whose game said its race was loaded
  if (room.forOwner && !room.going) say(room, `${ownerName(room)} seems to be away: the race starts without them.`);
  room.phase = 'launch'; room.forOwner = false; room.going = false;
  // the autopilot's word from the race before doesn't count for this one (racing, ready)
  for (const id of seats) { const c = room.members.get(id); if (c?.auto) { c.auto = 0; toRoom(room, { t: 'me', id, ...memberView(c) }); } }
  const name = room.members.get(host)?.name || 'someone';
  say(room, `The race is on: ${name} hosts, ${seats.length} players.`);
  room.cup?.onLaunch(room.launch);
  sendPhase(room);
  // the race never got going: back to waiting
  clearTimeout(room.timer);
  room.timer = setTimeout(() => { if (room.phase === 'launch') raceOver(room, 'The race didn\'t start.'); }, LOBBY.launchMs);
  room.timer.unref?.();
  room.onLaunch?.(room);
}
// A member's game started or stopped (relay.mjs 'state'), its autopilot moved on (relay.mjs
// 'auto'), its Mods changed (relay.mjs 'me'), or a member left. A game that started has only loaded: the race is on once the host's
// autopilot says its race is loaded (runtime/autopilot.c AUTO_RACING; the host's, since the
// others race only in its game). Until then the launch can fail: its host gone, fewer than 2
// players left, one of them with the other Mods setting now, or 2 minutes without a race (the timer in launch()). Then everyone in it is back
// in the room, not ready.
export const AUTO_RACING = 5, AUTO_FAILED = 9;
export function gameState(room) {
  const l = room.launch, seats = l?.seats || [];
  if (room.phase === 'launch') {
    if (!room.members.has(l.host)) return raceOver(room, 'The race is off: its host left.');
    if (seats.length < 2) return raceOver(room, 'The race is off: fewer than 2 players are left in it.');
    const odd = seats.map((id) => room.members.get(id)).find((c) => c && !modsOk(room, c));
    if (odd) return raceOver(room, `The race is off: ${odd.name} has Mods ${odd.mods ? 'on' : 'off'} now. Ready again to race.`);
    if (room.members.get(l.host).auto === AUTO_RACING) {
      room.phase = 'racing'; room.racingAt = Date.now(); clearTimeout(room.timer); sendPhase(room);
      // a seat that hasn't said its race was loaded by then isn't in it: look again
      room.timer = setTimeout(() => gameState(room), LOBBY.lateMs + 50); room.timer.unref?.();
    }
  } else if (room.phase === 'racing' && !seats.some((id) => inRace(room, id))) raceOver(room, 'Race over: back in the room.');
}
// Still in the race: a seat whose game said its race was loaded, until that game is back in the
// room. "In the game" alone isn't enough: a guest that didn't get into the race (the host started
// without it at the 45 s fallback, or its search found no game) sits in the game's menus, and the
// room would wait for it forever. One that hasn't said so (yet) counts for LOBBY.lateMs after the
// race began, a slow game or a word lost to a reconnect, unless its autopilot gave up.
function inRace(room, id) {
  const c = room.members.get(id);
  if (!c || c.state !== 'game') return false;
  if (room.raced?.has(id)) return true;
  return c.auto !== AUTO_FAILED && Date.now() - (room.racingAt || 0) < LOBBY.lateMs;
}
// a seat's autopilot moved on (relay.mjs 'auto', already checked to be about this launch)
export function autoWord(room, c, st) {
  if (st === AUTO_RACING) room.raced?.add(c.id);
  if (room.phase === 'launch' || room.phase === 'racing') gameState(room);
}
function raceOver(room, text) {
  const l = room.launch, started = room.phase === 'racing';
  clearTimeout(room.timer);
  for (const id of room.launch?.seats || []) { const c = room.members.get(id); if (c) { c.ready = false; toRoom(room, { t: 'me', id, ...memberView(c) }); } }
  room.lastLaunch = room.launch || room.lastLaunch; room.launch = null; room.phase = 'waiting';
  say(room, text);
  sendPhase(room);
  if (room.cup && l) room.cup.onOver(l, started);
  recount(room);
}
// The race's results, from a player's game (runtime/autopilot.c, Module.onRaceResults): every game
// in the race has the same cars, so any player's report will do. The room keeps the last race's,
// the report with the most players finished (a game that got to its results screen before the
// others had finished says less). Names are the ones in the game.
const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : lo);
export function raceResults(room, c, m) {
  const l = [room.launch, room.lastLaunch].find((x) => x && x.id === m.launch);
  if (!l || !l.seats.includes(c.id) || !Array.isArray(m.players)) return;
  room.cup?.onReport(c, l, m);
  const players = m.players.slice(0, 8).map((p, i) => ({
    name: String(p?.name ?? '').replace(/[^\x20-\x7e]/g, '').trim().slice(0, 16),
    car: typeof p?.car === 'string' && CAR.test(p.car.toLowerCase()) ? p.car.toLowerCase() : '',
    place: i + 1, done: [-1, 0, 1].includes(p?.done) ? p.done : 0,
    laps: int(p?.laps, 0, 8), time: int(p?.time, 0, 64 * 3600 * 4), best: int(p?.best, 0, 64 * 3600),
  }));
  if (!players.length) return;
  const fin = (ps) => ps.filter((p) => p.done === 1).length;
  if (room.results?.launch === l.id && fin(room.results.players) >= fin(players)) return;
  // a late report from the race before doesn't replace a newer race's results (it may still
  // replace those of the race before it: they stay up until the new race has its own)
  if (room.results && room.results.launch !== l.id && (room.resultsFrom || 0) > (l.at || 0)) return;
  const r = l.race || {};
  room.resultsFrom = l.at || 0;
  room.results = { launch: l.id, race: { type: r.type, track: r.track, laps: r.laps, dir: r.dir, mirror: r.mirror, night: r.night, weather: r.weather }, players, at: Date.now() };
  toRoom(room, { t: 'results', results: room.results });
}
// a member left: the owner moves on, the countdown is counted again, the race may be over
export function memberLeft(room, c) {
  // the owner (or the picked host) who leaves may only be reloading the page (to start the game
  // with other options, say): the same player back within LOBBY.backMs gets the place again
  if (c.p && (room.ownerId === c.id || room.pin === c.id)) room.away = { p: c.p, owner: room.ownerId === c.id, pin: room.pin === c.id, until: Date.now() + LOBBY.backMs };
  if (room.pin === c.id) room.pin = null;
  if (room.ownerId === c.id) {
    const next = room.members.values().next().value;
    room.ownerId = next?.id || null; room.owner = next?.name || '';
    if (next) say(room, `${next.name} runs the room now.`);
  }
  room.cup?.onLeft(c);
  if (room.launch) { room.launch.seats = room.launch.seats.filter((id) => id !== c.id); if (room.phase === 'racing' || room.phase === 'launch') gameState(room); }
  recount(room);
  if (room.members.size) sendPhase(room);
}
// a member came in: the owner or picked host back from a reload (memberLeft) has its place again
export function memberBack(room, c) {
  const a = room.away;
  if (!a || !c.p || a.p !== c.p) return;
  room.away = null;
  if (Date.now() > a.until) return;
  if (a.owner && room.ownerId !== c.id) { room.ownerId = c.id; room.owner = c.name; say(room, `${c.name} runs the room again.`); }
  if (a.pin && !room.pin) room.pin = c.id;
  if (room.phase === 'countdown') recount(room); else sendPhase(room);      // (it waits for the owner again)
}
export function stopTimers(room) { clearTimeout(room.timer); clearTimeout(room.setTimer); }
// the owner's changes to the race, as one chat line once they stop for a moment
export function raceChanged(room, by, changed) {
  room.setLines ||= new Map();
  for (const c of changed) room.setLines.set(c.split(':')[0], c);
  clearTimeout(room.setTimer);
  room.setTimer = setTimeout(() => { if (room.setLines.size) say(room, `${by} set ${[...room.setLines.values()].join(', ')}.`); room.setLines.clear(); }, 1500);
  room.setTimer.unref?.();
}
