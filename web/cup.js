// Tournaments, page side (the server's is cups.mjs): what one looks like, in the room, on the main page's
// own screen (#cup=<id>) and on the small page behind its link (cup.html), and the form that sets one up.
//
//   drawCup(box, cup, o)    everything about one, drawn into box; o: see there. Drawn again at every
//                           change: what the visitor opened stays open
//   cupForm(o)              the set-up form, for a new one or one that hasn't started
//   cupList(box, list, o)   My and Recent Tournaments
// cup is the server's view (cups.mjs view()).
import { ASSISTS, CARS, carName, CLASS_CARS, clock, el, flagged, LAP_SECS, trackName, TRACKS } from './names.js';

const GO_CAR = /^go\d\d$/;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const secs = (ticks) => (ticks / 64).toFixed(2);
export const cupLink = (id) => `${location.origin}/cup/${id}`;
const day = (t) => new Date(t).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
export const when = (t) => new Date(t).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const mmss = (ms) => `${Math.floor(Math.max(0, ms) / 60e3)}:${String(Math.floor(Math.max(0, ms) / 1000) % 60).padStart(2, '0')}`;
const minutes = (s) => (s < 5400 ? `about ${Math.max(1, Math.round(s / 60))} minutes` : `about ${(s / 3600).toFixed(1).replace('.0', '')} hours`);
const and = (list) => list.join(', ').replace(/, ([^,]*)$/, ' and $1');

// a race's settings in a few words (without the track)
export function raceWords(r) {
  return [r.type === 'pursuit' ? 'Hot Pursuit' : '', `${r.laps} laps`, r.dir === 'back' ? 'Backward' : '', r.mirror ? 'Mirrored' : '', r.night ? 'Night' : '', r.weather ? 'Weather' : '',
    r.car ? `Everyone: ${carName(r.car)}` : r.cls && r.cls !== 'any' ? `Class ${r.cls}` : '', r.type !== 'pursuit' && r.opp && r.opp !== 'none' ? (r.opp === 'full' ? 'AI grid' : '1 AI car') : '',
    r.traffic === 'on' ? 'Traffic' : '', r.type === 'pursuit' ? (r.cops ? plural(r.cops, 'police car') : 'no police') : ''].filter(Boolean).join(' · ');
}
// its driving assists, in words: "all off", "traction assist up to each player, the others off". The same for
// everyone but the ones left to the players ('pick', Async only)
export function assistWords(r) {
  const of = (f) => ASSISTS.filter(([k]) => f(r[k])).map(([, t]) => t.toLowerCase()), pick = of((v) => v === 'pick'), on = of((v) => v && v !== 'pick'), all = ASSISTS.length;
  if (!pick.length && !on.length) return 'all off';
  if (pick.length === all) return 'up to each player';
  if (on.length === all) return 'all on for everyone';
  return [on.length && `${and(on)} on for everyone`, pick.length && `${and(pick)} up to each player`, on.length + pick.length < all && 'the others off'].filter(Boolean).join(', ');
}
// the ones a player chose for a time (as: its laps' bits)
const chosen = (r, as) => ASSISTS.filter(([k], i) => as & (1 << i) && r[k] === 'pick').map(([, t]) => t);
// what the tournament's settings come to, in words
function setWords(c) {
  const s = c.set, r = c.rules, out = [`Points: ${s.points.slice(0, 8).join('-')}${s.points.length > 8 ? '…' : ''}`];
  if (s.fl) out.push(`fastest lap: ${plural(s.fl, 'point')} more`);
  if (s.last2) out.push('last race counts double');
  if (s.drop) out.push(`each player's ${s.drop === 1 ? 'worst race doesn\'t' : `${s.drop} worst races don't`} count`);
  if (c.mode === 'async') out.push(s.tries ? `${plural(s.tries, 'try').replace('trys', 'tries')} a race` : 'as many tries as you like');
  else if (!s.join) out.push('only for players in it from the first race');
  const off = [r.gears === 0 && 'AT+ gearbox', r.tuning === 0 && 'speedrun tuning', r.instant === 0 && 'instant steering'].filter(Boolean);
  if (off.length) out.push(`not allowed: ${and(off)}`);
  const on = [r.ghosts && c.mode !== 'async' && 'ghost players', r.gofast && 'GOFAST', r.cheatCars === 'pick' ? 'cheat cars' : Number.isInteger(r.cheatCars) ? `everyone drives a ${carName('go' + String(r.cheatCars).padStart(2, '0'))}` : '', s.mods && 'Mods on'].filter(Boolean);
  return [...out, ...on].join(' · ');
}
const why = { out: 'out', dnf: 'not finished', left: 'left' };
const TRY = { on: 'driving', done: '', quit: { quit: 'quit', restart: 'restarted', left: 'page closed', out: 'busted', crash: 'game crashed' }, crash: 'game crashed', lost: 'page closed or connection lost' };
const tryWords = (t) => (t.state === 'quit' ? TRY.quit[t.why] || 'quit' : TRY[t.state] || '') + (['quit', 'crash', 'lost', 'on'].includes(t.state) && t.lap ? ` after lap ${t.lap}` : '');

// ---------------------------------------------------------------- drawing one
// o: { me: the visitor's player id, mine: their part (cups.mjs mine()), at: when cup came (performance.now()),
//      room: drawn inside its room (compact, no way in), live: laps as they happen (room only),
//      drive(i): Async, drive race i (none: not here), driveHref(i): ... or a link to where it can be,
//      act(do, more): the owner's buttons, replay(rp, name, cup, i): put a replay in the game (none: a download),
//      join(code, locked) / joinHref(code), cont() / contHref: into its room, go on with it,
//      remind: { on, blocked, set(on) } this browser's reminders for it (notify.js), none: it can't,
//      chat(): to its chat (cupchat.js), further down on the page,
//      box(i): a node to put under race i (the main page's car picker), note: a node under the title }
export function drawCup(box, c, o = {}) {
  const st = (box._cup ||= { open: new Set(), id: '' });
  if (st.id !== c.id) { st.open.clear(); st.id = c.id; st.said = ''; st.ed = {}; }
  const focus = document.activeElement;
  if (box.contains(focus) && ['SELECT', 'INPUT'].includes(focus.tagName) && !o.force) { st.late = [c, o]; if (!st.wait) { st.wait = true; focus.addEventListener('blur', () => { st.wait = false; if (st.late) setTimeout(() => { const l = st.late; st.late = null; if (l) drawCup(box, ...l); }, 200); }, { once: true }); } return; }
  st.late = null;
  if (o.room && c.room?.mode === 'setup' && !st.shown && innerWidth > 700) { st.shown = true; st.open.add('all'); }       // the races, open until it starts
  if (st.shown === true && c.room?.mode !== 'setup') { st.shown = 1; st.open.delete('all'); }
  // a box that opens and stays open over redraws
  const fold = (key, sum, ...kids) => { const d = el('details', { open: st.open.has(key) }, sum, ...kids); d.ontoggle = () => { if (d.open) st.open.add(key); else st.open.delete(key); }; return d; };
  const async = c.mode === 'async', over = c.state === 'ended', done = c.races.filter((r) => r.st === 'done').length, n = c.races.length;
  const P = (p) => c.players[p] || { n: '?' }, name = (p) => P(p).n, who = (p, props) => flagged(P(p).n, P(p).cc, props);
  const next = c.races.findIndex((r) => r.st === 'todo'), live = o.live || c.room?.live, mine = o.mine;
  const btn = (text, f, cls = '', title = '') => el('button', { type: 'button', className: `small ${cls}`.trim(), textContent: text, title, onclick: f });
  const link = (text, href, cls = '') => el('a', { className: `cbtn ${cls}`.trim(), href, textContent: text });
  const act = o.act || (() => {});

  // ---- the top: what is going on, and what one can do
  const head = el('div', { className: 'chead' }), line = el('p', { className: 'cline' }), acts = el('div', { className: 'cacts' });
  const T = (i) => `${trackName(c.races[i].track)}${c.races[i].dir === 'back' ? ' backward' : ''}`;
  const left = c.room?.left ? c.room.left - (c.room.held ? 0 : performance.now() - (o.at || performance.now())) : 0;
  let says = '';
  if (over) says = c.how === 'date' ? 'It is over: the end date came.' : done < n || (async && c.races.some((r) => r.st !== 'done')) ? `Ended after ${done} of ${n} races.` : `Over: all ${n} races are driven.`;
  else if (async) says = '';
  else if (!c.room) says = done ? `Paused after ${done} of ${n} races.${due(c, 'goes on', 'go on')}${c.stale - Date.now() < 10 * 864e5 ? ` Without another race it ends by itself on ${day(c.stale)}.` : ''}` : `Not started yet.${due(c, 'starts', 'start')}`;
  else if (c.room.mode === 'setup') says = `${c.next > Date.now() ? `Starts ${when(c.next)}` : 'Starts soon'}: ${plural(n, 'race')}, ${minutes(lasts(c.races, c.set.brk))}.`;
  else if (c.room.mode === 'race' || c.room.mode === 'results') says = `Race ${next + 1} of ${n} is on · ${T(next)}`;
  else if (c.room.stuck) says = `Race ${next + 1} of ${n} (${T(next)}) broke off. ${c.owner.n} chooses how it goes on.`;
  else if (c.room.mode === 'break') says = o.room ? `Next: race ${next + 1} of ${n} · ${T(next)}` : null;                                         // (counts down, below)
  else if (c.room.mode === 'wait') says = c.state === 'paused' ? `Paused after ${done} of ${n} races.${due(c, 'goes on', 'go on')} Next: ${T(next)}` : `Waiting for 2 players to be ready. Next: race ${next + 1} of ${n} · ${T(next)}`;
  if (async && !over) line.append(el('b', { textContent: `Open until ${when(c.set.until)}` }), ` · ${plural(c.table.length, 'player')}${c.on ? ` · ${c.on} driving now` : ''}`, ...(mine ? [` · you have driven ${mine.races.filter((r) => r.tries.some((t) => t.state === 'done')).length} of ${n} races`] : []));
  else if (says === null) { line.append(`Next race ${c.room.held ? '(stopped) ' : ''}in `, el('b', { className: 'cleft', textContent: mmss(left) }), ` · race ${next + 1} of ${n} · ${T(next)}`); if (!c.room.held) line.querySelector('.cleft').dataset.end = String((o.at || performance.now()) + c.room.left); }
  else line.append(says);
  if (c.room?.pause) line.append(el('span', { className: 'muted', textContent: ' · pause after this race' }));
  if (!o.room && c.room && !over) {
    const full = c.room.n >= c.room.max, t = c.room.locked ? 'Join (password)' : 'Join';
    if (full) acts.append(el('span', { className: 'muted', textContent: `Its room is full (${c.room.n}/${c.room.max})` })); else acts.append(o.join ? btn(t, () => o.join(c.room.code, c.room.locked), 'gold') : link(t, o.joinHref?.(c.room.code) || '#', 'gold'));
  }
  if (!o.room && mine?.cont) acts.append(o.cont ? btn(done ? 'Continue' : 'Open its room', o.cont, 'gold', 'Opens a room for it, for the players to come to') : link(done ? 'Continue' : 'Open its room', o.contHref || '#', 'gold'));
  if (!c.copy) acts.append(copyButton(c.id));
  if (o.remind && !over && (!o.room || c.state === 'paused' || (c.room?.mode === 'setup' && c.next))) acts.append(remindButton(o.remind, async));
  const aids = el('p', { className: 'caids', title: 'The game sets this by itself for each race. Your own options come back afterwards.' }, el('b', { textContent: 'Driving assists: ' }), assistWords(c.rules));
  if (o.chat) acts.append(btn('💬 Chat', o.chat, 'secondary', 'This tournament\'s chat, further down'));
  head.append(line, aids, acts); if (o.note) head.append(o.note);

  // ---- the order on the road: at the last line each one crossed
  if (live && !over && live.race >= 0 && ['race', 'results'].includes(c.room?.mode)) {
    const laps = c.races[live.race]?.laps || 0;
    const seats = [...live.seats].sort((a, b) => b.lap - a.lap || a.time - b.time);
    head.append(el('ol', { className: 'clive' }, ...seats.map((s) => el('li', { className: s.p === o.me ? 'me' : '' }, el('b', { textContent: s.n }), el('span', { textContent: s.left ? 'left' : s.lap >= laps ? `finished ${clock(s.time)}` : s.lap ? `lap ${s.lap + 1} of ${laps} · ${clock(s.time)}` : 'lap 1' })))));
  }

  // ---- over: the podium and what else there was to win
  const podium = [];
  if (over && c.table.length) {
    const top = c.table.filter((e) => e.total > 0).slice(0, 3);
    podium.push(el('ol', { className: 'podium' }, ...top.map((e) => el('li', { className: `p${e.pos}` }, el('i', { textContent: String(e.pos) }), who(e.p, { className: 'pn' }), el('small', { textContent: plural(e.total, 'point') })))));
    const A = { wins: (a) => ['Most wins', `${and(a.p.map(name))}, ${a.n}`], fast: (a) => ['Fastest laps', `${and(a.p.map(name))}, in ${plural(a.n, 'race')}`],
      close: (a) => ['Closest finish', `${name(a.p[0])} ${secs(a.gap)} s before ${name(a.p[1])}, ${T(a.race)}`], climb: (a) => ['Biggest climb', `${name(a.p[0])}, ${plural(a.n, 'place')} up after race ${a.race + 1}`] };
    if (c.awards?.length) podium.push(el('ul', { className: 'awards' }, ...c.awards.filter((a) => A[a.k]).map((a) => { const [t, x] = A[a.k](a); return el('li', {}, el('b', { textContent: t }), ' ', x); })));
  }

  // ---- the standings
  const table = el('table', { className: `ctable${n > 12 ? ' many' : ''}` });
  if (c.table.length && done) {
    const cols = c.races.map((r, i) => i).filter((i) => c.races[i].st === 'done' || !over);
    table.append(el('thead', {}, el('tr', {}, el('th', { textContent: '' }), el('th', { textContent: 'Player' }), ...cols.map((i) => el('th', { className: 'cr', textContent: String(i + 1), title: `${T(i)} · ${raceWords(c.races[i])}` })), el('th', { className: 'num', textContent: 'Points' }), el('th', { className: 'num cw', textContent: 'Wins' }), el('th', { className: 'num cg', textContent: 'Gap' }))));
    table.append(el('tbody', {}, ...c.table.map((e) => {
      const move = e.up > 0 ? el('span', { className: 'up', textContent: `▲${e.up}`, title: 'up since the race before' }) : e.up < 0 ? el('span', { className: 'down', textContent: `▼${-e.up}`, title: 'down since the race before' }) : '';
      const tr = el('tr', { className: e.p === o.me ? 'me' : '' }, el('td', { className: 'pl', textContent: String(e.pos) }), el('td', { className: 'who' }, who(e.p), move ? ' ' : '', move),
        ...cols.map((i) => { const row = c.races[i].rows?.find((r) => r.p === e.p), off = e.drop?.includes(i); return el('td', { className: `cr${row?.place === 1 ? ' win' : ''}${off ? ' off' : ''}`, textContent: e.pts[i] == null ? '' : row || e.pts[i] ? String(e.pts[i]) : '–', title: row ? `${T(i)}: ${row.place ? `place ${row.place}, ${clock(row.time)}` : why[row.why] || 'not finished'}${off ? ' (doesn\'t count)' : ''}` : e.pts[i] == null ? '' : 'not driven' }); }),
        el('td', { className: 'num tot', textContent: String(e.total) }), el('td', { className: 'num cw', textContent: e.wins ? String(e.wins) : '' }), el('td', { className: 'num cg', textContent: e.gap ? `−${e.gap}` : '' }));
      return tr;
    })));
  }
  const board = c.table.length && done ? [el('h3', { className: 'minor', textContent: over ? 'Final standings' : async ? 'Standings now' : 'Standings' }), el('div', { className: 'tablewrap' }, table)] : [];

  // ---- the races
  const races = el('div', { className: 'craces' });
  let lastDay = 0;
  c.races.forEach((r, i) => {
    if (r.day && r.day !== lastDay && c.days.length > 1) { lastDay = r.day; races.append(el('p', { className: 'cday', textContent: `Day ${r.day} · ${day(c.days[r.day - 1])}` })); }
    const my = mine?.races?.[i], row = r.rows?.find((x) => x.p === o.me), win = r.rows?.[0];
    const state = r.st === 'done' && win ? [el('span', { className: 'cwin' }, async ? '' : '', who(win.p), ` ${win.time ? clock(win.time) : ''}`)]
      : r.st === 'skip' ? [el('span', { className: 'muted', textContent: 'skipped' })] : r.st === 'none' || over ? [el('span', { className: 'muted', textContent: 'not driven' })]
      : !async && i === next && c.room ? [el('span', { className: 'cnext', textContent: ['race', 'results'].includes(c.room.mode) ? 'on now' : 'next' })] : async ? [el('span', { className: 'muted', textContent: 'nobody yet' })] : [];
    const sum = el('summary', {}, el('span', { className: 'cno', textContent: String(i + 1) }), el('span', { className: 'ctrk' }, el('b', { textContent: trackName(r.track) }), el('small', { textContent: raceWords(r) + (r.twice ? ' · counts double' : '') + (r.again && r.st !== 'done' ? ' · broke off, driven again' : '') })), el('span', { className: 'cst' }, ...state,
      ...(async && my ? [el('small', { textContent: row ? `you: place ${row.place}, ${clock(row.time)}` : my.tries.some((t) => t.state === 'done' && t.bad) ? 'your time doesn\'t count' : my.tries.length ? 'no time from you' : '' })] : [])));
    const body = el('div', { className: 'cbody' });
    if (r.rows?.length) body.append(el('div', { className: 'tablewrap' }, el('table', { className: 'cres' }, el('tbody', {}, ...r.rows.map((x) => {
      const gap = x.place > 1 ? `+${secs(x.time - win.time)}` : '';
      return el('tr', { className: x.p === o.me ? 'me' : '' }, el('td', { className: 'pl', textContent: x.place ? String(x.place) : '–' }),
        el('td', {}, who(x.p), el('small', { textContent: x.car ? carName(x.car) : '' }, ...(chosen(c.rules, x.as).length ? [el('span', { className: 'tag', textContent: 'AID', title: `Driving assists on: ${chosen(c.rules, x.as).join(', ')}` })] : []))),
        el('td', { className: 't' }, x.place ? clock(x.time) : why[x.why] || 'not finished', el('small', { textContent: gap })),
        el('td', { className: 't cl' }, x.best ? `best ${clock(x.best)}` : '', ...(r.fast === x.p ? [el('span', { className: 'tag race', textContent: 'fastest', title: 'the fastest lap of this race' })] : []), el('small', { textContent: x.laps.length ? x.laps.map(clock).join(' · ') : '' })),
        el('td', { className: 't' }, el('b', { textContent: `+${x.pts}` }), ...(x.mark ? [el('small', { textContent: x.mark === 'others' ? 'time from the others\' games' : 'the other game saw another time' })] : []), ...(x.slow ? [el('small', { className: 'warn', textContent: `game at ${x.slow} % speed`, title: 'This game ran slower than real time: a slow computer, or slowed down on purpose' })] : []),
          ...(x.rp ? [el('a', { className: 'rpl', href: `/__replay/${x.rp}.rp3?v=2`, download: `${name(x.p)} race ${i + 1}.rp3`, textContent: '▶ replay', title: 'The game\'s own replay of this race', onclick: o.replay ? (e) => { e.preventDefault(); o.replay(x.rp, name(x.p), i); } : null })] : [])));
    })))));
    if (my?.tries.length) body.append(el('p', { className: 'ctries' }, 'Your tries: ', ...my.tries.flatMap((t, k) => [k ? ', ' : '', el('span', { className: t.bad || t.struck ? 'warn' : '', textContent: (t.time ? clock(t.time) : tryWords(t)) + (t.bad ? ` (doesn't count: ${t.bad})` : t.struck ? ' (struck out)' : t.back ? ' (given back)' : '') })])));
    const extra = o.box?.(i);
    if (extra) { body.append(extra); st.open.add('r' + i); }
    const canEdit = mine?.own && !async && r.st === 'todo' && !over && o.edit && !(i === next && ['race', 'results'].includes(c.room?.mode));
    if (canEdit) body.append(el('p', { className: 'cacts' }, btn('Change this race', () => o.edit(i), 'secondary'), btn('Skip it', () => act('skip', { i }), 'secondary')));
    const d = fold('r' + i, sum, body);
    if (!body.childNodes.length) { d.className = 'empty'; sum.onclick = (e) => { if (!d.open) e.preventDefault(); }; }
    // Async: drive it from here
    const rowbox = el('div', { className: `crow${!async && i === next && c.room ? ' now' : ''}` }, d);
    if (async && !over && !extra && (o.drive || o.driveHref)) {
      const none = my && my.left === 0, on = my?.tries.some((t) => t.state === 'on'), t = c.set.tries, l = my ? my.left : t;
      const text = none ? 'No tries left' : `Drive${t ? ` · ${l} ${l === 1 ? 'try' : 'tries'}${my?.tries.length ? ' left' : ''}` : ''}`;
      rowbox.append(o.drive ? Object.assign(btn(text, () => o.drive(i), none ? 'secondary' : 'gold'), { disabled: none || on }) : none ? el('span', { className: 'muted cnone', textContent: text }) : link(text, o.driveHref(i), 'gold'));
    }
    races.append(rowbox);
  });

  // ---- numbers
  const s = c.stats, stats = [];
  if (done && s.players.length) {
    const by = new Map(s.players.map((x) => [x.p, x])), led = s.players.some((x) => x.led);
    stats.push(el('div', { className: 'tablewrap' }, el('table', { className: 'cres cstat' }, el('thead', {}, el('tr', {}, ...['Player', 'Races', 'Average place', 'Podiums', 'Fastest laps', ...(led ? ['Laps led'] : [])].map((t, i) => el('th', { className: i ? 'num' : '', textContent: t })))),
      el('tbody', {}, ...c.table.filter((e) => e.driven).map((e) => { const x = by.get(e.p) || {}; return el('tr', { className: e.p === o.me ? 'me' : '' }, el('td', {}, who(e.p)), ...[e.driven, x.avg || '–', e.podiums || '–', x.fast || '–', ...(led ? [x.led || '–'] : [])].map((v) => el('td', { className: 'num', textContent: String(v) }))); })))));
    stats.push(el('div', { className: 'tablewrap' }, el('table', { className: 'cres cstat' }, el('thead', {}, el('tr', {}, el('th', { textContent: 'Fastest lap' }), el('th', { textContent: 'Player' }), el('th', { className: 'num', textContent: 'Time' }))),
      el('tbody', {}, ...s.tracks.map((x) => el('tr', { className: x.p === o.me ? 'me' : '' }, el('td', { textContent: `${trackName(x.track)}${x.back ? ' backward' : ''}` }), el('td', {}, who(x.p), el('small', { textContent: x.car ? carName(x.car) : '' })), el('td', { className: 'num', textContent: clock(x.time) })))))));
    const facts = [s.close && `Closest finish: ${name(s.close.p[0])} ${secs(s.close.gap)} s before ${name(s.close.p[1])}, race ${s.close.race + 1}.`, s.car && `Most used car: ${carName(s.car.car)}, ${plural(s.car.n, 'time')}.`].filter(Boolean);
    if (facts.length) stats.push(el('p', { className: 'muted', textContent: facts.join(' ') }));
  }

  // ---- its owner's part
  const own = [];
  if (mine?.own && o.act) {
    if (!async && !over && (!c.room || ['setup', 'wait'].includes(c.room.mode))) {         // the date, for the players and their reminders
      const at = el('input', { type: 'datetime-local', value: c.next ? local(c.next) : '', ariaLabel: 'Date' }); at.onchange = () => { const t = new Date(at.value).getTime(); if (!at.value || t > Date.now()) act('next', { next: at.value ? t : 0 }); };
      own.push(el('div', { className: 'ropts' }, el('label', { title: 'Shown on its page. Players with "Remind me" on get a notification 30 minutes before.' }, el('span', { textContent: done ? 'It goes on (if you know when)' : 'It starts (if not now)' }), at)));
    }
    const row = el('div', { className: 'cacts' }), ask = (q, d, more) => () => { if (confirm(q)) act(d, more); };
    const leads = c.table[0]?.total ? ` ${name(c.table[0].p)} wins with ${plural(c.table[0].total, 'point')}.` : '';
    if (o.room) {
      const m = c.room?.mode, racing = m === 'race' || m === 'results';
      if (m === 'setup') { if (o.editAll) row.append(btn('Change it', o.editAll, 'secondary')); row.append(btn('Drop the tournament', ask('Drop this tournament? The room stays.', 'cancel'), 'secondary')); }
      else if (!over) {
        if (c.room?.stuck) row.append(btn('Drive it again', () => act('again'), 'gold'), btn('Skip this race', () => act('skip'), 'secondary'));
        if (o.edit && n < 20) row.append(btn('Add a race', () => o.edit(-1), 'secondary'));
        if (c.state !== 'paused') row.append(btn(c.room?.pause ? 'No pause' : racing ? 'Pause after this race' : 'Pause', () => act('pause'), 'secondary', 'It goes on from here, or another day from its link'));
        row.append(btn('End the tournament', ask(done ? `End after ${done} of ${n} races?${leads}${racing ? ' The race that is on still counts.' : ''}` : 'End it before the first result? Then it is gone.', 'end'), 'secondary'));
      }
    } else if (async) {
      if (!over) {
        // (nothing changes before Save; what was picked stays over redraws)
        const ed = (st.ed ||= {}), save = btn('Save', async () => { const x = diff(); st.ed = {}; save.disabled = true; for (const k of Object.keys(x)) await act(k, { [k]: x[k] }); }, 'gold');
        const diff = () => ({ ...(ed.until && local(ed.until) !== local(c.set.until) ? { until: ed.until } : {}), ...(ed.tries !== undefined && ed.tries !== c.set.tries ? { tries: ed.tries } : {}) }), check = () => { save.disabled = !Object.keys(diff()).length; };
        const until = el('input', { type: 'datetime-local', value: local(ed.until || c.set.until), ariaLabel: 'End' }); until.onchange = () => { const t = new Date(until.value).getTime(); if (t > Date.now()) ed.until = t; else { delete ed.until; until.value = local(c.set.until); } check(); };
        const now = ed.tries ?? c.set.tries, sel = el('select', { ariaLabel: 'Tries per race' }, ...TRIES.filter((x) => !x || x >= (mine.most || 0) || x === c.set.tries).map((x) => el('option', { value: x, textContent: x ? String(x) : 'any number', selected: x === now })));
        sel.onchange = () => { ed.tries = Number(sel.value); check(); };
        check();
        own.push(el('div', { className: 'ropts' }, el('label', {}, el('span', { textContent: 'Open until' }), until), el('label', { title: 'Not fewer than a player has used already' }, el('span', { textContent: 'Tries per race' }), sel)));
        row.append(save);
        row.append(btn('End the tournament now', ask(done ? `End it now?${leads}` : 'End it before the first result? Then it is gone.', 'finish'), 'secondary'));
      }
    } else if (!over && !c.room && done) row.append(btn('End the tournament', ask(`End after ${done} of ${n} races?${leads}`, 'finish'), 'secondary'));
    if (!o.room && (!c.room || over)) row.append(btn('Delete it', () => { if (confirm(`Delete "${c.name}" for good, with all its results? Its link stops working.`) && confirm('Really delete it?')) act('delete'); }, 'secondary'));
    own.push(row);
    if (mine.log?.length) {
      const undo = (t) => (over ? '' : t.state === 'done' && !t.bad ? btn(t.struck ? 'Put back' : 'Strike out', () => act('strike', { try: t.id, on: !t.struck }), 'secondary', 'The page says so, and the player\'s next best time counts')
        : !t.back && t.state !== 'done' ? btn('Give back', () => act('back', { try: t.id }), 'secondary', 'The player gets this try again; the page shows that') : '');
      const rows = mine.log.map((t) => el('tr', { className: t.struck || t.bad ? 'dimmed' : '' },
        el('td', {}, name(t.p), el('small', { textContent: `Race ${t.i + 1} · ${when(t.at)}` })),
        el('td', {}, t.time ? clock(t.time) : tryWords(t), el('small', { className: t.bad || t.slow ? 'warn' : '', textContent: [t.bad && `doesn't count: ${t.bad}`, t.struck && 'struck out', t.back && 'given back', t.slow && `game at ${t.slow} % speed`].filter(Boolean).join(', ') })),
        el('td', { className: 't' }, undo(t))));
      own.push(fold('log', el('summary', { textContent: `Every try (${mine.log.length})` }), el('div', { className: 'tablewrap' }, el('table', { className: 'cres' }, el('tbody', {}, ...rows)))));
    }
  }

  if (own.length && !o.room) own.unshift(el('h3', { className: 'minor', textContent: 'Your settings as the owner' }), el('p', { className: 'muted cown', textContent: 'Only you see this part.' }));

  const list = o.room && !over ? [fold('all', el('summary', { textContent: done ? `All races · ${done} of ${n} driven` : `The ${n} races` }), races)] : [el('h3', { className: 'minor', textContent: 'Races' }), races];
  const kids = [head, ...podium, ...board, ...list,
    ...(stats.length ? [fold('stats', el('summary', { textContent: 'Numbers' }), ...stats)] : []),
    el('p', { className: 'cset muted', textContent: `${setWords(c)}. Set up by ${c.owner.n}${o.room ? '' : `, ${day(c.made)}`}.` }), ...own];
  const y = box.querySelector('.tablewrap')?.scrollLeft || 0;
  box.replaceChildren(...kids);
  if (y) box.querySelector('.tablewrap').scrollLeft = y;
  if (focus?.isConnected === false && focus.textContent) [...box.querySelectorAll('button')].find((b) => b.textContent === focus.textContent)?.focus({ preventScroll: true });
}
// " It goes on Fri 8 Jan, 20:00." or, once that has passed without it, that it was to
const due = (c, will, was) => (!c.next ? '' : c.next > Date.now() ? ` It ${will} ${when(c.next)}.` : ` It was to ${was} ${when(c.next)}.`);
function remindButton(r, async) {
  const b = el('button', { type: 'button', className: `small secondary remind${r.on ? ' on' : ''}`, ariaPressed: String(r.on), disabled: r.blocked, textContent: r.blocked ? 'Notifications are blocked' : r.on ? '🔔 Reminder on' : '🔔 Remind me',
    title: r.blocked ? 'This browser blocks notifications from this site' : `A notification in this browser ${async ? 'a day before it ends' : 'before it goes on and when its room is open'}, and one with the result${r.on ? '. Click to turn it off' : ''}` });
  b.onclick = () => { b.disabled = true; r.set(!r.on); };
  return b;
}
const TRIES = [1, 2, 3, 5, 10, 0];
const local = (t) => { const d = new Date(t - new Date(t).getTimezoneOffset() * 60e3); return d.toISOString().slice(0, 16); };
function copyButton(id) {
  const b = el('button', { type: 'button', className: 'small secondary', textContent: 'Copy link', title: 'The tournament\'s page: how it stands, live, and the result for good' });
  b.onclick = () => navigator.clipboard?.writeText(cupLink(id)).then(() => { b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy link'; }, 1200); });
  return b;
}
// the countdowns on the page, without drawing everything again
setInterval(() => { for (const b of document.querySelectorAll('.cleft[data-end]')) b.textContent = mmss(Number(b.dataset.end) - performance.now()); }, 500);
// how long these races take (seconds), with the breaks between them
export const lasts = (races, brk = 0) => races.reduce((s, r) => s + LAP_SECS[r.track] * r.laps + 40, 0) + Math.max(0, races.length - 1) * brk * 60;

// ---------------------------------------------------------------- lists
// list: cups.mjs brief(); o: { href(id), own: show what is theirs }
export function cupList(box, list, o = {}) {
  box.replaceChildren(...list.map((b) => {
    const state = b.state === 'ended' ? `over, ${b.driven} of ${b.races} races` : b.mode === 'async' ? `open until ${when(b.until)}` : b.room ? (b.room.mode === 'setup' ? (b.next > Date.now() ? `starts ${when(b.next)}` : 'starts soon') : `race ${b.room.race + 1} of ${b.races}, on now`) : b.driven ? `paused after ${b.driven} of ${b.races} races${b.next > Date.now() ? `, goes on ${when(b.next)}` : ''}` : b.next > Date.now() ? `starts ${when(b.next)}` : 'not started yet';
    return el('li', {}, el('a', { href: o.href(b.id) }, el('b', { textContent: b.name }), el('span', { className: `tag${b.room && b.state !== 'ended' ? ' race' : ''}`, textContent: b.weekly ? 'weekly' : b.mode === 'async' ? 'async' : 'online' }), ...(b.own && o.own ? [el('span', { className: 'tag', textContent: 'yours' })] : []),
      el('small', { textContent: `${state} · ${plural(b.players, 'player')}${b.chat ? ` · 💬 ${b.chat}` : ''}` }), ...(b.lead ? [el('span', { className: 'clead' }, b.state === 'ended' ? '🏆 ' : 'leads: ', flagged(b.lead.n, b.lead.cc), ` ${b.lead.pts}`)] : [])));
  }));
}

// ---------------------------------------------------------------- setting one up
const PRESETS = [
  ['quick', 'Quick Cup · 3 races', () => [0, 2, 8].map((t) => ({ track: t }))],
  ['classic', 'Classic · 4 races', () => [0, 1, 3, 7].map((t) => ({ track: t }))],
  ['grand', 'Grand Tour · all 9 tracks', () => TRACKS.map((_, t) => ({ track: t }))],
  ['pursuit', 'Pursuit Cup · 4 races', () => [1, 4, 6, 8].map((t) => ({ track: t, type: 'pursuit', traffic: 'on' }))],
  ['random', 'Random · 5 races', () => { const t = TRACKS.map((_, i) => i).sort(() => Math.random() - 0.5).slice(0, 5), coin = (p) => Math.random() < p; return t.map((x) => ({ track: x, dir: coin(0.3) ? 'back' : 'fwd', night: coin(0.25) ? 1 : 0, weather: coin(0.2) ? 1 : 0 })); }],
];
const DAYS = [1, 3, 7, 14, 30];
// one race's settings as a small form; done(race) or null (cancelled)
export function raceForm(spec, race, done, { title = 'Race', online = true } = {}) {
  const r = { ...race }, box = el('div', { className: 'card craceform' }, el('h4', { textContent: title }));
  const grid = el('div', { className: 'ropts' });
  const draw = () => grid.replaceChildren(...raceFields(spec, r, draw, online));
  draw();
  box.append(grid, el('div', { className: 'actions' }, el('button', { type: 'button', className: 'small', textContent: 'Save', onclick: () => done(r) }), el('button', { type: 'button', className: 'small secondary', textContent: 'Cancel', onclick: () => done(null) })));
  return box;
}
const option = (v, t, on) => el('option', { value: JSON.stringify(v), textContent: t, selected: on });
function field(label, opts, v, set, hint = '') {
  const sel = el('select', { title: hint }, ...opts.map(([o, t]) => option(o, t, o === v)));
  sel.onchange = () => set(JSON.parse(sel.value));
  return el('label', {}, el('span', { textContent: label, title: hint }), sel);
}
function raceFields(spec, r, draw, online, skip = []) {
  const out = [], pursuit = r.type === 'pursuit';
  for (const s of spec) {
    if (!s.race || skip.includes(s.key)) continue;
    if (pursuit ? ['opp', 'oppSkill', 'oppCar'].includes(s.key) : s.key === 'cops') continue;
    if (s.key === 'cars' && r.traffic !== 'on') continue;
    if (['oppSkill', 'oppCar'].includes(s.key) && (r.opp || 'none') === 'none') continue;
    if (s.key === 'cls' && r.car) continue;
    out.push(field(s.label, s.opts, r[s.key], (v) => { r[s.key] = v; draw(); }, s.hint || ''));
  }
  // one car for everyone
  const sel = el('select', {}, option('', 'Players choose', !r.car), ...Object.entries(CLASS_CARS).map(([k, l]) => el('optgroup', { label: `Everyone: class ${k}` }, ...l.split(' ').filter((c) => !/cop$|^peln$/.test(c)).map((c) => [c, CARS[c]]).sort((a, b) => a[1].localeCompare(b[1])).map(([c, t]) => option(c, t, r.car === c)))),
    el('optgroup', { label: 'Everyone: cheat car' }, ...Object.keys(CARS).filter((c) => GO_CAR.test(c)).map((c) => option(c, `${CARS[c]} · ${c.toUpperCase()}`, r.car === c))));
  sel.onchange = () => { r.car = JSON.parse(sel.value); draw(); };
  out.push(el('label', {}, el('span', { textContent: 'Car' }), sel));
  return out;
}
// The form. o: { spec (from /__cup?spec=1), cup: one that hasn't started (its set-up is changed) or null,
//   modes: ['online', 'async'], name, mods: this browser's Mods (one for the whole tournament),
//   room: true: for the room one is in (no password or room list there), done(setup, room) -> a promise, cancel() }
export function cupForm(o) {
  const spec = o.spec, KEY = 'nfs3.cup';
  const blank = (x = {}) => ({ ...Object.fromEntries(spec.filter((s) => s.race).map((s) => [s.key, s.def])), car: '', ...x });
  let saved = null; if (!o.cup) try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch {}
  const f = o.cup ? { mode: o.cup.mode, name: o.cup.name, set: { ...o.cup.set }, rules: { ...o.cup.rules }, races: o.cup.races.map((r) => { const x = blank(); for (const k of Object.keys(x)) if (k in r) x[k] = r[k]; return x; }) }
    : { mode: o.modes[0], name: '', set: { fl: 0, last2: false, drop: 0, join: true, brk: 2, cont: 'owner', tries: 1, days: 7, ...(saved?.set || {}) }, rules: { ...Object.fromEntries(spec.filter((s) => !s.race).map((s) => [s.key, s.def])), ...(saved?.rules || {}), gofast: 0, cheatCars: 'off' }, races: PRESETS[1][2]().map(blank) };
  if (!f.set.pts || !o.cup) f.set.pts = f.mode === 'async' ? 'c' : 'a';
  let preset = o.cup ? 'own' : 'classic', openRace = -1; const opened = new Set(), room = { listed: true, password: '', max: 8 };
  const form = el('form', { className: 'cform', autocomplete: 'off' }), err = el('p', { className: 'msg', hidden: true });
  const name = el('input', { maxLength: 32, value: f.name, placeholder: o.name || 'Spring Cup', ariaLabel: 'Name' }); name.oninput = () => { f.name = name.value; };
  const pass = el('input', { type: 'password', maxLength: 64, placeholder: 'none' }); pass.oninput = () => { room.password = pass.value; };
  const box = (key, title, kids, text = '') => { const d = el('details', { className: 'assists', open: opened.has(key) }, el('summary', { textContent: title }), el('div', { className: 'ropts' }, ...kids), ...(text ? [el('p', { className: 'muted', textContent: text })] : [])); d.ontoggle = () => { if (d.open) opened.add(key); else opened.delete(key); }; return d; };
  const go = el('button', { type: 'submit', className: 'small', textContent: o.cup ? 'Save' : 'Create' });
  function draw() {
    const a = f.mode === 'async', S = f.set, set = (k) => (v) => { S[k] = v; draw(); }, rule = (s) => {
      const opts = a && s.alone ? [...s.opts, ...s.alone] : s.opts; if (!opts.some(([v]) => v === f.rules[s.key])) f.rules[s.key] = s.def;      // (only Async has it)
      return field(s.label, opts, f.rules[s.key], (v) => { f.rules[s.key] = v; draw(); }, s.hint || '');
    };
    const seg = el('div', { className: 'cmodes' }, ...[['online', 'Online', 'Everyone in one race, in a room. It can go on another day.'], ['async', 'Async', 'Each player drives alone, whenever they like, until the end date.']].filter(([m]) => o.modes.includes(m)).map(([m, t, x]) => {
      const b = el('button', { type: 'button', className: f.mode === m ? 'on' : '', ariaPressed: String(f.mode === m), onclick: () => { if (f.mode !== m) { f.mode = m; S.pts = m === 'async' ? 'c' : 'a'; draw(); } } }, el('b', { textContent: t }), el('small', { textContent: x })); return b; }));
    const top = el('div', { className: 'ropts' }, el('label', {}, el('span', { textContent: 'Name' }), name),
      ...(o.cup ? [] : [field('Races', [...PRESETS.map(([k, t]) => [k, t]), ...(preset === 'own' ? [['own', `Your own · ${plural(f.races.length, 'race')}`]] : [])], preset, (v) => { const p = PRESETS.find(([k]) => k === v); if (!p) return; preset = v; f.races = p[2]().map(blank); openRace = -1; draw(); })]),
      ...(a ? [field('Tries per race', TRIES.map((x) => [x, x ? String(x) : 'As many as you like']), S.tries, set('tries'), 'How often each player may drive each race. The best time counts. You can change it later.'),
        field('Open for', DAYS.map((x) => [x, plural(x, 'day')]), S.days || 7, set('days'), 'The end can be moved later.')]
        : [field('Break between races', [1, 2, 3, 5].map((x) => [x, `${plural(x, 'minute')} at most`]), S.brk, set('brk'), 'The next race starts earlier once everyone is ready.')]));
    const list = el('ol', { className: 'cedit' }, ...f.races.map((r, i) => {
      const own = () => { preset = 'own'; }, small = (t, title, g, off) => el('button', { type: 'button', className: 'small secondary', textContent: t, title, ariaLabel: `${title}, race ${i + 1}`, disabled: off, onclick: () => { own(); g(); draw(); } });
      const trk = el('select', { ariaLabel: `Track of race ${i + 1}` }, ...TRACKS.map((t, k) => option(k, t, k === r.track))); trk.onchange = () => { r.track = JSON.parse(trk.value); own(); draw(); };
      const lap = el('select', { ariaLabel: `Laps of race ${i + 1}` }, ...spec.find((s) => s.key === 'laps').opts.map(([v, t]) => option(v, `${t} laps`, v === r.laps))); lap.onchange = () => { r.laps = JSON.parse(lap.value); own(); draw(); };
      const words = raceWords({ ...r, cops: r.type === 'pursuit' ? r.cops : 0 }).split(' · ').filter((w) => !/ laps$/.test(w)).join(' · ');
      const more = openRace === i ? el('div', { className: 'ropts' }, ...raceFields(spec, r, () => { own(); draw(); }, !a, ['track', 'laps'])) : '';
      return el('li', {}, el('div', { className: 'cer' }, el('span', { className: 'cno', textContent: String(i + 1) }), trk, lap,
        el('button', { type: 'button', className: 'small secondary cmore', textContent: openRace === i ? 'Less' : 'More', title: 'Direction, night, weather, car class, one car for everyone, traffic, police', ariaExpanded: String(openRace === i), onclick: () => { openRace = openRace === i ? -1 : i; draw(); } }),
        small('↑', 'Move up', () => { f.races.splice(i - 1, 0, ...f.races.splice(i, 1)); openRace = -1; }, !i), small('↓', 'Move down', () => { f.races.splice(i + 1, 0, ...f.races.splice(i, 1)); openRace = -1; }, i === f.races.length - 1), small('✕', 'Remove', () => { f.races.splice(i, 1); openRace = -1; }, f.races.length <= 2)),
        ...(words ? [el('small', { className: 'muted', textContent: words })] : []), more);
    }));
    const add = el('button', { type: 'button', className: 'small secondary', textContent: '+ Add a race', disabled: f.races.length >= 20, onclick: () => { preset = 'own'; const l = f.races.at(-1); f.races.push({ ...l, track: (l.track + 1) % TRACKS.length }); draw(); } });
    const time = lasts(f.races, a ? 0 : S.brk);
    const points = box('points', 'Points', [field('Points', [['a', '10-8-6-5-4-3-2-1'], ['b', '15-10-7-5-4-3-2-1'], ['c', '25-20-16-13-11-10-9…1 (15 places)']], S.pts, set('pts')), field('Fastest lap', [[0, 'No points'], [1, '1 point more'], [2, '2 points more']], S.fl, set('fl')),
      field('Last race', [[false, 'Counts like the others'], [true, 'Counts double']], S.last2, set('last2')), field('Races that don\'t count', [[0, 'None'], [1, 'Each player\'s worst'], [2, 'Each player\'s 2 worst'], [3, 'Each player\'s 3 worst']], S.drop, set('drop'), 'A race a player missed counts as one of their worst.')]);
    const G = (g) => spec.filter((s) => !s.race && s.group === g && !(a && ['ghosts', 'free'].includes(s.key))), on = a ? [] : [field('Joining later', [[true, 'Allowed, 0 points for races missed'], [false, 'Only who was in the first race']], S.join, set('join')), field('Who can continue it another day', [['owner', 'Only me'], ['any', 'Any player in it']], S.cont, set('cont'))];
    const rules = box('rules', 'Rules', [...on, ...G('rules').map(rule)]), assists = box('assists', 'Driving assists', spec.filter((s) => s.assist).map(rule), `Off or on for everyone: the game sets it for each race.${a ? ' Players choose: a switch next to the car, and times driven with one get the tag AID.' : ''}`), cheats = box('cheats', `Cheat codes${f.rules.gofast || f.rules.cheatCars !== 'off' ? ': on' : ''}`, G('cheats').map(rule));
    const listed = el('input', { type: 'checkbox', checked: room.listed }); listed.onchange = () => { room.listed = listed.checked; };
    const who = o.cup || o.room ? [] : [el('div', { className: 'ropts' }, ...(a ? [] : [el('label', {}, el('span', { textContent: 'Room password' }), pass), field('Players at once', [2, 3, 4, 5, 6, 7, 8].map((x) => [x, String(x)]), room.max, (v) => { room.max = v; })]), el('label', { className: 'check' }, listed, a ? ' Show it among the open tournaments' : ' Show it in the room list'))];
    form.replaceChildren(...(o.modes.length > 1 ? [seg] : []), top, list, el('div', { className: 'cacts' }, add, el('span', { className: 'muted', textContent: `${plural(f.races.length, 'race')}, ${minutes(time)}${a ? ' of driving' : ' with the breaks'}` })), points, rules, assists, cheats, ...who,
      ...(o.mods ? [el('p', { className: 'muted', textContent: 'Mods are on in this browser, so this tournament is driven with Mods on.' })] : []), err, el('div', { className: 'actions' }, go, el('button', { type: 'button', className: 'small secondary', textContent: 'Cancel', onclick: () => o.cancel() })));
  }
  form.onsubmit = async (e) => {
    e.preventDefault(); go.disabled = true; err.hidden = true;
    const { days, ...set } = f.set, setup = { mode: f.mode, name: f.name.trim() || o.name || '', listed: room.listed, set: { ...set, mods: !!o.mods, ...(f.mode === 'async' ? { until: Date.now() + (days || 7) * 864e5 } : {}) }, rules: f.rules, races: f.races };
    try { localStorage.setItem(KEY, JSON.stringify({ set: { ...f.set, pts: undefined }, rules: f.rules })); } catch {}
    try { await o.done(setup, { ...room }); } catch (x) { err.textContent = x.message; err.hidden = false; }
    go.disabled = false;
  };
  form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault(); });
  draw();
  return form;
}
