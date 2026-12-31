// The online room as the race's lobby (docs/web-lobby-plan.md; the server side is lobby.mjs):
// the race the owner sets up, each player's car, gearbox and colour, Ready and the countdown, the
// host, the chat (in the room and over the running game).
//
// The cars, their classes and colours come from the player's own game files (gamedata/carmodel
// in the browser's storage), so they follow the Mods switch and nothing from the game is in this
// file.

import { ASSISTS, CARS as CAR_NAMES, carName } from './names.js';
import { assistWords, drawCup, raceForm } from './cup.js';

const CLASS = ['A', 'B', 'C'];
const NOT_IN_PURSUIT = ['opp', 'oppSkill', 'oppCar'];    // Hot Pursuit: the players and AI cops, no AI racers
const GO_CAR = /^go(?:[01]\d|20)$/;                       // a cheat car: "go12" (runtime/cheats.c)
const GO_CARS = Object.keys(CAR_NAMES).filter((c) => GO_CAR.test(c)).sort();
const goName = (c) => `${CAR_NAMES[c]} · ${c.toUpperCase()}`;

// ---------------------------------------------------------------- the game's cars
// car.viv (a BIGF archive): carp.txt has "Car Classification" (0 = A, 1 = B, 2 = C, 3 = not a
// race car); car.fce has the paint colours (count at 0x7fc, then H, S, B, T as 32-bit values).
async function readViv(file, want) {
  const head = new DataView(await file.slice(0, 16).arrayBuffer());
  const n = head.getUint32(8), hlen = head.getUint32(12);
  const dir = new Uint8Array(await file.slice(16, Math.min(file.size, hlen + 16)).arrayBuffer());
  const dv = new DataView(dir.buffer), out = {};
  for (let i = 0, o = 0; i < n && o + 8 < dir.length; i++) {
    const off = dv.getUint32(o), len = dv.getUint32(o + 4); o += 8;
    let e = o; while (e < dir.length && dir[e]) e++;
    const name = String.fromCharCode(...dir.subarray(o, e)).toLowerCase(); o = e + 1;
    if (want.includes(name)) out[name] = file.slice(off, off + len);
  }
  return out;
}
const hsb = (h, s, v) => {
  h = (h / 255) * 360; s /= 255; v /= 255;
  const f = (n) => { const k = (n + h / 60) % 6; return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))); };
  return '#' + [f(5), f(3), f(1)].map((x) => x.toString(16).padStart(2, '0')).join('');
};
// { code: { cls: 'A'|'B'|'C', colors: ['#rrggbb', ...] } } from the game files, or null without them
export async function gameCars(gameDir) {
  let models;
  try { models = await (await (await gameDir()).getDirectoryHandle('gamedata')).getDirectoryHandle('carmodel'); } catch { return null; }
  const cars = {};
  for await (const [code, h] of models.entries()) {
    if (h.kind !== 'directory' || code === 'traffic') continue;
    try {
      const v = await readViv(await (await h.getFileHandle('car.viv')).getFile(), ['carp.txt', 'car.fce']);
      const lines = (await v['carp.txt'].text()).split(/\r?\n/);
      const k = lines.findIndex((l) => /^Car Classification/i.test(l));
      const cls = CLASS[Number(lines[k + 1])];
      if (!cls) continue;
      const colors = [];
      if (v['car.fce']) {
        const f = new DataView(await v['car.fce'].slice(0, 0x900).arrayBuffer());
        const n = f.byteLength >= 0x800 ? Math.min(16, f.getUint32(0x7fc, true)) : 0;
        for (let i = 0; i < n; i++) { const o = 0x800 + i * 16; colors.push(hsb(f.getUint32(o, true), f.getUint32(o + 4, true), f.getUint32(o + 8, true))); }
      }
      cars[code.toLowerCase()] = { cls, colors };
    } catch {}
  }
  return Object.keys(cars).length ? cars : null;
}

// ---------------------------------------------------------------- the room
// deps: net, $, el, flagged(name, cc), pingClass(ms), myName(), gameDir(), gameReady() (the files
// are here), modsOn() (async), gameRunning(), drivingAlone(), backToRoom() (from there), aids() (the game options raced with), optionTags(aids, manual)
// (the lap boards' tags for them), log(...), myId() (the player's id), cupForm(box, o) (tournaments.js form)
export function setupRoom(d) {
  const { net, $, el } = d;
  let cars = null;                    // gameCars()
  let mine = { car: '', trans: 'auto', color: 0 };
  try { Object.assign(mine, JSON.parse(localStorage.getItem('nfs3.car') || '{}')); } catch {}
  if (mine.pick === undefined && mine.car) { mine.pick = mine.car; mine.pickColor = mine.color; }   // the car the player chose (fixCar)
  const saveMine = () => { try { localStorage.setItem('nfs3.car', JSON.stringify(mine)); } catch {} };
  let mods = null;                     // this browser's Mods, for the room (null: not looked yet; the page sent it on the way in)
  let modsBusy = false;                // being switched on or off (mods.js): not Ready until it's done

  const L = () => net.lobby;
  const spec = (k) => L()?.spec?.find((s) => s.key === k);
  const optLabel = (k, v) => spec(k)?.opts.find(([o]) => o === v)?.[1] ?? (k === 'oppCar' ? carName(v) : String(v));
  const memberOf = (id) => L()?.members?.[id] || {};
  const nameOf = (id) => (id === net.id ? d.myName() || 'You' : net.peers.get(id)?.name || '?');
  const ids = () => [net.id, ...net.peers.keys()];
  const readyIds = () => ids().filter((id) => memberOf(id).ready);
  const driving = () => [...net.peers.keys()].filter((id) => net.peers.get(id).state === 'game');   // (while the room waits: on their own)
  const listNames = (list) => list.map(nameOf).join(', ').replace(/, ([^,]*)$/, ' and $1');

  // ---- my car: the cars the class allows
  function allowed(r = L()?.race) {
    const cls = r?.cls || 'any';
    const all = cars ? Object.keys(cars) : Object.keys(CAR_NAMES).filter((c) => !/cop$|^peln$|^knoc$/.test(c) && !GO_CAR.test(c));
    const key = (c) => carName(c).replace(/^\W+/, '');
    return all.filter((c) => cls === 'any' || !cars || cars[c].cls === cls).sort((a, b) => key(a).localeCompare(key(b)));
  }
  // Cheat cars, as the room has them (lobby.mjs cheatCars): the one everyone drives, or this player's
  // own (mine.cheat, kept for the next room that allows them). mine.car stays a normal car: the
  // game's own lobby knows only those (main.js, runtime/cheats.c)
  // (and a tournament's one car for everyone, a normal one: race.car, cups.mjs)
  const everyone = (r = L()?.race) => { const v = r?.cheatCars; return Number.isInteger(v) ? 'go' + String(v).padStart(2, '0') : r?.car || ''; };
  const nameAll = (c) => (GO_CAR.test(c) ? goName(c) : carName(c));
  const myCheat = (r = L()?.race) => (r?.cheatCars === 'pick' && GO_CAR.test(mine.cheat || '') ? mine.cheat : '');
  const sentCar = () => myCheat() || mine.car;
  // the car a member will drive (a cheat car the room doesn't allow any more: their page sends the normal one)
  const carOf = (m) => (m.car && everyone()) || m.car;
  // the car must be in the room's class (the owner can change it any time): else the player's own
  // pick when the class allows it again, else a default
  function fixCar(send = true) {
    const ok = allowed();
    let changed = false;
    if (!ok.includes(mine.car)) {
      const was = mine.car;
      mine.car = [mine.pick, 'diab', 'fm50', 'f355', 'corv', 'jxk8'].find((c) => c && ok.includes(c)) || ok[0] || '';
      mine.color = mine.car === mine.pick ? mine.pickColor || 0 : 0; changed = true;
      if (was && mine.car && was !== mine.car) d.log?.(`room: ${carName(was)} is not in ${optLabel('cls', L()?.race?.cls)}, racing the ${carName(mine.car)}`);
    } else if (mine.pick && mine.car !== mine.pick && ok.includes(mine.pick)) { mine.car = mine.pick; mine.color = mine.pickColor || 0; changed = true; }
    const n = cars?.[everyone() || mine.car]?.colors.length || 0;
    if (n && mine.color >= n) { mine.color = 0; changed = true; }
    if (changed) saveMine();
    if (send && (changed || memberOf(net.id).car !== sentCar())) net.setMe({ car: sentCar(), trans: mine.trans, color: mine.color });
  }
  async function loadCars() {
    cars = await gameCars(d.gameDir).catch(() => null);
    mods = await d.modsOn().catch(() => false);
    if (net.id) { fixCar(); net.setMe({ mods: !!mods, dl: d.gameReady() ? 100 : 0, aids: d.aids() }); draw(); }
  }

  // ---- drawing
  let rulesOpen = true;               // the Online rules box, open until the player shuts it
  // the game options a player has on, without the ones this room doesn't allow (the game leaves them out)
  const allowedAids = (a) => { const r = L()?.race || {}; return Object.fromEntries(Object.entries(a || {}).map(([k, v]) => [k, v && r[k] !== 0 && !(k === 'tuning' && r.free === 0)])); };    // (tuning: smooth online only, runtime/game.c)
  let assistsOpen = false;            // the race's Driving assists box, as the player left it
  let cheatsOpen = false;             // and the Cheat codes box
  const swatch = (c) => el('i', { className: 'swatch', style: `background:${c}` });
  // the cheat codes on in the room, in a few words
  const cheatNames = (r) => [r.gofast ? 'GOFAST' : '', r.cheatCars === 'pick' ? 'Cheat cars' : '', everyone() ? `${carName(everyone())} for everyone` : ''].filter(Boolean);
  function drawRace() {
    const l = L(); if (!l) return;
    const cup = cupOn(), own = !cup && net.isOwner && (l.phase === 'waiting' || l.phase === 'countdown');
    const r = l.race;
    $('race-track').textContent = optLabel('track', r.track);
    $('race-sub').textContent = [r.type === 'pursuit' ? 'Hot Pursuit' : '', `${r.laps} laps`, r.dir === 'back' ? 'Backward' : '', r.mirror ? 'Mirrored' : '', r.night ? 'Night' : '', r.weather ? 'Weather' : '', r.cls !== 'any' ? optLabel('cls', r.cls) : '', ...cheatNames(r)].filter(Boolean).join(' · ');
    const box = $('race-opts');
    $('make-cup').hidden = !own;
    if (cup) {                             // the tournament's race: its settings are in the card above
      const i = cup.races.findIndex((x) => x.st === 'todo');
      box.textContent = '';
      $('race-note').textContent = `${i >= 0 ? `Race ${i + 1} of ${cup.races.length} of ${cup.name}` : cup.name}: the tournament sets the race. ${everyone() ? `Everyone drives the same car: ${nameAll(everyone())}.` : 'You drive your own car.'}`;
      return;
    }
    // keep the open select (a redraw while choosing would close it)
    if (box.contains(document.activeElement) && document.activeElement.tagName === 'SELECT') return;
    box.textContent = '';
    const main = el('div', { className: 'ropts' }), rules = el('div', { className: 'ropts' }), assists = el('div', { className: 'ropts' }), cheats = el('div', { className: 'ropts' });
    for (const s of l.spec) {
      if (r.type === 'pursuit' ? NOT_IN_PURSUIT.includes(s.key) : s.key === 'cops') continue;
      if (s.key === 'cars' && r.traffic !== 'on') continue;
      let opts = s.opts;
      if (s.car) opts = [...s.opts, ...allowed().map((c) => [c, carName(c)])];
      const sel = el('select', { disabled: !own, title: own ? s.hint || '' : 'The room\'s owner sets up the race' });
      for (const [v, t] of opts) sel.append(el('option', { value: JSON.stringify(v), textContent: t, selected: v === r[s.key] }));
      sel.onchange = () => {
        const v = JSON.parse(sel.value);
        net.setRace({ [s.key]: v });
        // Quick Race makes rooms with it, but never with cheat codes on
        try { localStorage.setItem('nfs3.race', JSON.stringify({ ...r, [s.key]: v, gofast: undefined, cheatCars: undefined })); } catch {}
      };
      (s.assist ? assists : s.group === 'rules' ? rules : s.group === 'cheats' ? cheats : main).append(el('label', {}, el('span', { textContent: s.label, title: s.hint || '' }), sel));
    }
    // open or shut as the player left it: the box is drawn again at every change in the room
    const more = el('details', { className: 'assists', open: assistsOpen }, el('summary', { textContent: 'Driving assists' }), assists);
    more.ontoggle = () => { assistsOpen = more.open; };
    const ruleBox = el('details', { className: 'assists', open: rulesOpen }, el('summary', { textContent: 'Online rules' }), rules);
    ruleBox.ontoggle = () => { rulesOpen = ruleBox.open; };
    const on = cheatNames(r);
    const cheatBox = el('details', { className: 'assists', open: cheatsOpen }, el('summary', { textContent: `Cheat codes${on.length ? `: ${on.join(', ')}` : ''}` }), cheats,
      el('p', { className: 'muted', textContent: 'Laps with GOFAST or in a cheat car count on the Cheats & Mods boards.' }));
    cheatBox.ontoggle = () => { cheatsOpen = cheatBox.open; };
    box.append(main, ruleBox, cheatBox, more);
    const owner = l.owner === net.id ? 'You set up the race.' : `${nameOf(l.owner)} sets up the race.`;
    $('race-note').textContent = `${owner} The race starts by itself when the countdown ends${l.owner === net.id ? ' (not without you, unless you are away)' : ''}, with these settings and ${everyone() ? `everyone in the same car: ${nameAll(everyone())}` : 'each player\'s own car'}.`;
  }
  function drawCar() {
    const sel = $('my-car');
    if (document.activeElement !== sel) {
      sel.textContent = '';
      const all = everyone(), cheat = myCheat();
      sel.disabled = !!all; sel.title = all ? 'The room\'s owner picked this car for everyone' : '';
      if (all) sel.append(el('option', { value: all, textContent: nameAll(all), selected: true }));
      else for (const c of allowed()) sel.append(el('option', { value: c, textContent: `${carName(c)}${cars ? ` (${cars[c].cls})` : ''}`, selected: c === mine.car && !cheat }));
      if (!all && L()?.race?.cheatCars === 'pick') sel.append(el('optgroup', { label: 'Cheat cars' }, ...GO_CARS.map((c) => el('option', { value: c, textContent: goName(c), selected: c === cheat }))));
    }
    $('my-trans').value = mine.trans;
    const cols = cars?.[myCheat() || everyone() || mine.car]?.colors || [];     // (a cheat car has its own paint)
    $('my-colors').replaceChildren(...cols.map((c, i) => {
      const b = el('button', { type: 'button', className: 'sw' + (i === mine.color ? ' on' : ''), title: `Colour ${i + 1}`, ariaLabel: `Colour ${i + 1}`, ariaPressed: String(i === mine.color) }, swatch(c));
      b.onclick = () => { mine.color = i; if (mine.car === mine.pick) mine.pickColor = i; saveMine(); net.setMe({ color: i }); drawCar(); };
      return b;
    }));
    $('my-colors-none').hidden = cols.length > 0;
    $('car-note').hidden = !!cars;
  }
  function memberRow(id) {
    const me = id === net.id, m = memberOf(id), p = net.peers.get(id), l = L();
    const racing = l?.launch?.seats?.includes(id) && (l.phase === 'launch' || l.phase === 'racing');
    // during the start, what each player's game is doing (runtime/autopilot.c, the 'auto' state)
    const AUTO_ST = { 1: 'Starting the game…', 2: 'Race created', 3: 'Joined the race', 4: 'Ready in the game', 5: 'Racing', 9: 'Stuck: joining by hand' };
    const status = racing ? ['racing', m.auto === 7 ? 'Finished' : m.auto === 6 ? 'Out of the race' : l.phase === 'launch' || m.auto && m.auto < 5 ? AUTO_ST[m.auto] || 'Starting the game…' : 'Racing']
      : p?.state === 'game' ? ['racing', 'Driving alone'] : m.ready ? ['ready', 'Ready'] : m.dl != null && m.dl < 100 ? ['dl', 'No game files yet'] : ['wait', 'Not ready'];
    const who = el('span', { className: 'who' }, d.flagged(me ? `${nameOf(id)} (you)` : nameOf(id), me ? net.cc : p?.cc));
    if (l?.owner === id) who.append(el('span', { className: 'tag', textContent: 'owner', title: 'Sets up the race' }));
    if (l?.pin === id) who.append(el('span', { className: 'tag race', textContent: 'host', title: 'The owner picked this player to host' }));
    if (m.mods) who.append(el('span', { className: 'tag', textContent: 'mods', title: 'Mods are on in this browser' }));
    const drives = carOf(m), col = cars?.[drives]?.colors?.[m.color];
    // the game options this player races with (Options on the page), tagged as on the lap boards
    const car = el('span', { className: 'car' }, ...(col ? [swatch(col)] : []),
      el('span', { className: 'cn', textContent: drives ? carName(drives) : '…' }),
      ...(m.car ? d.optionTags(allowedAids(m.aids), m.trans === 'manual') : []));
    let link = '';
    if (me) link = net.relayRtt != null ? `server ${Math.round(net.relayRtt)} ms` : '';
    const ping = el('span', { className: 'ping' });
    if (!me && p) {
      const r = net.rttTo(p);
      ping.append(el('span', { className: r != null ? d.pingClass(r) : 'muted', textContent: r != null ? `${Math.round(r)} ms` : '…' }),
        el('span', { className: 'muted', textContent: ` ${p.direct ? (p.turn ? 'TURN' : 'direct') : 'server'}` }));
    } else ping.append(el('span', { className: 'muted', textContent: link }));
    const uneven = me ? net.links?.mine && net.links.show : !net.links?.mine && net.links?.slow.some((x) => x.id === id);
    if (uneven && d.gameReady()) ping.prepend(el('span', { className: 'uneven', textContent: 'unsteady ', title: me ? 'Your connection' : 'The connection between you and this player' }));
    const li = el('li', { className: `m-${status[0]}${me ? ' me' : ''}` },
      el('span', { className: 'light', title: status[1] }), who, el('span', { className: 'st', textContent: status[1] }), car, ping);
    if (net.isOwner && !me) {
      const menu = el('details', { className: 'mmenu' }, el('summary', { textContent: '⋯', title: 'Owner' }));
      const pin = el('button', { type: 'button', className: 'small secondary', textContent: l?.pin === id ? 'Let the site pick the host' : 'Make host' });
      pin.onclick = done(menu, () => net.pin(l?.pin === id ? null : id));
      const kick = el('button', { type: 'button', className: 'small secondary', textContent: 'Remove from room' });
      kick.onclick = done(menu, () => { if (confirm(`Remove ${nameOf(id)} from the room for 10 minutes?`)) net.kick(id); });
      menu.append(el('div', {}, pin, kick));
      li.append(menu);
    } else if (net.isOwner && me) {
      const menu = el('details', { className: 'mmenu' }, el('summary', { textContent: '⋯', title: 'Owner' }));
      const pin = el('button', { type: 'button', className: 'small secondary', textContent: l?.pin === id ? 'Let the site pick the host' : 'Make me host' });
      pin.onclick = done(menu, () => net.pin(l?.pin === id ? null : id));
      menu.append(el('div', {}, pin)); li.append(menu);
    }
    return li;
  }
  // An owner menu's action closes it: the list isn't redrawn while a menu is open or has the focus
  // (drawMembers), so the room's answer (the host tag, the button's new text) never showed and
  // "Make host" looked like it did nothing.
  function done(menu, act) {
    return () => { act(); menu.open = false; document.activeElement?.blur?.(); drawMembers(); };
  }
  function drawMembers() {
    const ul = $('members');
    if (ul.contains(document.activeElement) || ul.querySelector('details[open]')) return;   // an open owner menu stays open
    ul.replaceChildren(...ids().map(memberRow));
    if (!net.peers.size) ul.append(el('li', { className: 'empty' }, aloneNote()));
  }
  // Waiting alone in a room: others find it with Quick Race or the link. With the page out of
  // sight, the browser can say when someone comes in.
  const JOIN_NOTE = 'nfs3.joinNote';
  const joinNote = () => { try { return localStorage.getItem(JOIN_NOTE) === '1' && Notification.permission === 'granted'; } catch { return false; } };
  function aloneNote() {
    const box = el('div', { className: 'alone' }, el('span', { className: 'muted', textContent: 'Waiting for others: anyone who clicks Quick Race comes here, or send a friend the invite link.' }));
    if ('Notification' in window && Notification.permission !== 'denied') {
      const on = joinNote();
      const b = el('button', { type: 'button', className: 'small secondary', textContent: on ? '🔔 You\'ll be told when someone joins (click to stop)' : '🔔 Tell me when someone joins' });
      b.onclick = async () => {
        if (joinNote()) { try { localStorage.removeItem(JOIN_NOTE); } catch {} }
        else if ((await Notification.requestPermission()) === 'granted') { try { localStorage.setItem(JOIN_NOTE, '1'); } catch {} }
        drawMembers();
      };
      box.append(el('br'), b);
    }
    return box;
  }
  let knownPeers = null;                  // null: not in a room (the players already there when we come in aren't news)
  net.addEventListener('status', () => {
    if (!net.id) { knownPeers = null; return; }
    const now = new Set(net.peers.keys());
    if (knownPeers && document.hidden && joinNote()) for (const id of now) if (!knownPeers.has(id)) {
      try { new Notification(`${net.peers.get(id)?.name || 'Someone'} joined your room`, { body: 'Back to the page to race.', tag: 'nfs3-join', icon: 'icons/icon-192.png' }); } catch {}
    }
    knownPeers = now;
  });
  // the host the site would pick now (the server decides at the start, the same way)
  function hostGuess() {
    const l = L(); if (!l) return null;
    if (l.launch) return { id: l.launch.host, why: 'hosts this race' };
    if (l.pin) return { id: l.pin, why: 'picked by the owner' };
    const seats = readyIds().length >= 2 ? readyIds() : ids();
    if (seats.length < 2) return null;
    let best = null;
    for (const a of seats) {
      let worst = 0;
      for (const b of seats) if (a !== b) {
        const r = net.pingTable.get(a)?.[b] ?? net.pingTable.get(b)?.[a];
        const pa = a === net.id ? net.peers.get(b) : b === net.id ? net.peers.get(a) : null;
        const kind = pa ? (pa.direct ? (pa.turn ? 'turn' : 'direct') : 'relay') : null;
        worst = Math.max(worst, (r ?? 400) + (kind === 'turn' ? 80 : kind === 'relay' ? 40 : 0));
      }
      worst += net.hostCost(a);
      if (!best || worst < best.worst || (worst === best.worst && a < best.id)) best = { id: a, worst };   // ties as on the server
    }
    return best && { id: best.id, why: 'best connection to everyone' };
  }
  // An unsteady connection (net.js LinkWatch), told here before the race and over the game in it.
  // Not while the game files come in: that download is what fills the line.
  const late = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 10) * 10} ms`);
  const names = (l) => { const n = l.slow.map((x) => nameOf(x.id)); return n.length > 2 ? `${n[0]}, ${n[1]} and ${n.length - 2} more` : n.join(' and '); };
  const HELPS = 'a network cable or 5 GHz Wi-Fi, sitting closer to the router, and no downloads or streaming on the same network.';
  function drawLinks() {
    const l = net.links, note = $('net-note') || el('p'), host = L()?.launch?.host;
    const tell = !!l?.show && !!net.id && d.gameReady();
    note.hidden = !tell;
    if (tell) {
      const others = l.mine ? null : names(l);
      note.replaceChildren(el('b', { textContent: l.mine ? 'Your connection is unsteady right now' : `The connection to ${others} is unsteady right now` }),
        ` (delays up to ${late(l.ms)}): a race may stutter${l.mine && hostGuess()?.id === net.id ? ', for everyone if you host' : ''}. What helps${l.mine ? '' : ', for either of you'}: ${HELPS}`);
    }
    // over the running race: one short line, gone 10 s after the last delay
    if (!ov && !(tell && l.race && d.gameRunning())) return;
    const line = overlayBox().querySelector('#net-slow');
    line.hidden = !(tell && l.race && d.gameRunning());
    if (line.hidden) return;
    const me = host === net.id;
    line.textContent = l.mine ? `⚠ Your connection is slow (up to ${late(l.ms)})${me ? ': you host, so everyone feels it' : ''}`
      : me || !host ? `⚠ Slow connection to ${names(l)} (up to ${late(l.ms)})`
      : `⚠ Slow connection to ${nameOf(host)}, the host (up to ${late(l.slow.find((x) => x.id === host)?.ms ?? l.ms)})`;
  }
  // ---- a tournament in the room (cups.mjs): its card, drawn by cup.js as on its own page
  const cupOn = () => { const c = L()?.cup; return c && c.state !== 'ended' ? c : null; };
  let editing = null;                       // the set-up form or one race's, open in the card
  function drawCupCard() {
    const c = L()?.cup, box = $('cup-room');
    $('cup-card').hidden = !c;
    if (!c) { editing = null; box.replaceChildren(); return; }
    // (the room is drawn again every second: the card only when something in it changed, or clicks get lost)
    const bell = d.remind?.(c.id), key = [L().cupAt, L().cupLive, d.myId(), net.isOwner, bell?.on]; if (!editing && box._drawn?.every((x, i) => x === key[i]) && box.childNodes.length) return;
    box._drawn = key;
    $('cup-room-name').textContent = c.name;
    if (editing) { if (editing.ok(c)) return; editing = null; $('cup-edit').hidden = true; $('cup-edit').replaceChildren(); }
    drawCup(box, c, { me: d.myId(), mine: { own: c.owner.p === d.myId() }, at: L().cupAt, live: L().cupLive, room: true, remind: bell, act: (what, more) => net.cupDo(what, more), editAll, edit: editRace });
  }
  const shut = () => { editing = null; $('cup-edit').hidden = true; $('cup-edit').replaceChildren(); drawCupCard(); };
  function editAll() {
    const c = L().cup; editing = { ok: (x) => x.id === c.id && x.room?.mode === 'setup' };
    d.cupForm($('cup-edit'), { modes: ['online'], cup: c, mods: c.set.mods, shut, done: async (setup) => { net.cupDo('set', { cup: setup }); shut(); } });
  }
  function editRace(i) {
    const c = L().cup, races = c.races, spec = L().spec.map((s) => ({ ...s, race: s.key === 'cops' || s.key === 'cars' || (!s.group && !s.assist) }));
    editing = { ok: (x) => x.id === c.id && x.state !== 'ended' && (i < 0 || x.races[i]?.st === 'todo') };
    $('cup-edit').replaceChildren(raceForm(spec, races[i < 0 ? races.length - 1 : i], (r) => { if (r) net.cupDo('race', { race: r, ...(i < 0 ? {} : { i }) }); shut(); }, { title: i < 0 ? `Race ${races.length + 1}` : `Race ${i + 1}` }));
    $('cup-edit').hidden = false;
  }
  $('make-cup').onclick = () => { editing = { ok: () => true }; $('cup-card').hidden = false; $('cup-room-name').textContent = 'New tournament'; $('cup-room').replaceChildren();
    d.cupForm($('cup-edit'), { modes: ['online'], room: true, mods: L()?.mods ?? !!mods, shut, done: async (setup) => { net.cupDo('make', { cup: setup }); shut(); } }); };
  $('cup-start').onclick = () => net.cupDo('start');
  net.addEventListener('cup', () => { if (net.id && L()) drawCupCard(); });
  net.addEventListener('cupno', (e) => d.message?.(e.detail));
  function drawBar() {
    const l = L(); if (!l) return;
    const n = ids().length, r = readyIds().length, me = memberOf(net.id), cup = cupOn(), mode = cup?.room?.mode;
    const seat = l.launch?.seats?.includes(net.id);
    const left = Math.ceil(net.countdownLeft / 1000);
    let text;
    if (cup && l.phase === 'countdown' && !l.held) { const s = Math.ceil(net.countdownLeft / 1000); text = `Next race in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} · ${r} of ${n} ready`; }
    else if (cup && l.phase === 'waiting') text = cup.room?.stuck ? `Waiting for ${cup.owner.n}: drive the race again, or skip it?` : n < 2 ? 'Waiting for players' : mode === 'wait' && cup.state !== 'paused' ? `${r} of ${n} ready · it goes on when 2 are ready` : `${r} of ${n} ready · ${net.isOwner ? 'start when everyone is here' : `${nameOf(l.owner)} starts the tournament`}`;
    else if (l.phase === 'countdown') text = l.held ? `Countdown stopped by ${nameOf(l.owner)} · ${r} of ${n} ready`
      : l.wait ? (net.isOwner ? `${r} of ${n} ready · they wait for you` : `${r} of ${n} ready · waiting for ${nameOf(l.owner)}${left > 30 ? '' : `, ${left} s more`}`) : `Race in ${Math.ceil(net.countdownLeft / 1000)} s · ${r} of ${n} ready`;
    else if (l.phase === 'launch') text = `Starting: ${nameOf(l.launch.host)} hosts`;
    else if (l.phase === 'racing') text = `Racing (${l.launch.seats.length} players)${seat ? '' : ': you are in the next race'}`;
    else if (n > 1 && n - driving().length < 2) text = `Waiting for ${listNames(driving())}, driving alone`;
    else text = n < 2 ? 'Waiting for players' : `${r} of ${n} ready · the race starts when 2 are ready`;
    $('cd-text').textContent = text;
    $('cd-text').className = l.phase === 'countdown' && !l.held ? 'live' : '';
    const btn = $('ready-btn');
    const files = d.gameReady();
    // the room races with its Mods setting (lobby.mjs modsOk): the other one can't be Ready
    const modsWrong = l.mods != null && mods != null && !!mods !== l.mods;
    btn.disabled = !files || modsBusy || modsWrong || (seat && (l.phase === 'launch' || l.phase === 'racing'));
    btn.textContent = !files ? 'Download the game first' : modsBusy ? 'Mods are being set up…' : modsWrong ? `Mods ${l.mods ? 'on' : 'off'} in this room` : seat && l.phase !== 'waiting' && l.phase !== 'countdown' ? 'Racing…' : me.ready ? 'Ready ✓' : (l.phase === 'racing' ? 'Ready for the next race' : 'Ready');
    btn.classList.toggle('on', !!me.ready);
    btn.title = modsWrong ? `This room races with Mods ${l.mods ? 'on' : 'off'}. Turn them ${l.mods ? 'on' : 'off'} in Options to race here.` : me.ready ? 'Click to be not ready' : '';
    $('owner-ctl').hidden = !net.isOwner || !(l.phase === 'waiting' || l.phase === 'countdown');
    const start = !!cup && l.phase === 'waiting' && ['setup', 'wait'].includes(mode) && !cup.room?.stuck;      // a tournament begins (or goes on) with Start
    $('go-now').hidden = $('hold-cd').hidden = !!cup && l.phase !== 'countdown';
    if (start && cup.owner.p === d.myId()) $('owner-ctl').hidden = false;
    $('cup-start').hidden = !start; $('cup-start').disabled = r < 2; $('cup-start').textContent = cup?.races.some((x) => x.st === 'done') ? 'Continue the tournament' : 'Start the tournament';
    $('go-now').disabled = r < 2; $('go-now').textContent = l.phase === 'countdown' && l.wait ? 'Start without me' : 'Start now';
    $('hold-cd').disabled = l.phase !== 'countdown';
    $('hold-cd').textContent = l.held ? 'Resume' : 'Wait';
    const h = hostGuess();
    $('best-host').textContent = h ? `Host: ${h.id === net.id ? 'you' : nameOf(h.id)} (${h.why})` : '';
  }
  // The chat stays scrolled to its newest line unless the player scrolled up to read. Out of
  // sight (another screen, the game in front) the box has no size and forgets where it was, so
  // it scrolls down again once it has one.
  let chatDown = true;
  const chatBox = $('chat-lines');
  const chatEnd = () => { chatBox.scrollTop = chatBox.scrollHeight; };
  chatBox.addEventListener('scroll', () => {
    if (chatBox.clientHeight) chatDown = chatBox.scrollTop + chatBox.clientHeight >= chatBox.scrollHeight - 8;
  });
  try { new ResizeObserver(() => { if (chatDown && chatBox.clientHeight) chatEnd(); }).observe(chatBox); } catch {}
  function drawChat() {
    chatBox.replaceChildren(...(L()?.chat || []).map(chatLine));
    if (chatDown) chatEnd();
  }
  const muted = new Set(); try { for (const p of JSON.parse(localStorage.getItem('nfs3.muted') || '[]')) muted.add(p); } catch {}
  function chatLine(line) {
    const t = new Date(line.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (line.sys) return el('div', { className: 'cl sys' }, el('time', { textContent: t }), line.text);
    const toggle = () => { if (muted.has(line.n)) muted.delete(line.n); else muted.add(line.n); try { localStorage.setItem('nfs3.muted', JSON.stringify([...muted])); } catch {} drawChat(); };
    if (muted.has(line.n)) {                       // the name stays a way back: click to unmute
      const who = el('b', { textContent: line.n, title: 'Muted: click to unmute' }); who.onclick = toggle;
      return el('div', { className: 'cl sys' }, el('time', { textContent: t }), who, ': (muted)');
    }
    const me = line.id === net.id, mention = !me && d.myName() && line.text.toLowerCase().includes(d.myName().toLowerCase());
    const who = el('b', { textContent: line.n, title: me ? '' : 'Click to mute or unmute' });
    if (!me) who.onclick = toggle;
    return el('div', { className: `cl${me ? ' me' : ''}${mention ? ' mention' : ''}` }, el('time', { textContent: t }), who, ' ', line.text);
  }
  // the last race's results, as a player's game reported them (lobby.mjs raceResults; times in 1/64 s)
  const clock = (t) => `${Math.floor(t / 3840)}:${String(Math.floor(t / 64) % 60).padStart(2, '0')}.${String(Math.floor((t % 64) * 100 / 64)).padStart(2, '0')}`;
  function drawResults() {
    const res = L()?.results, box = $('results');
    box.hidden = !res?.players?.length;
    if (box.hidden) return;
    const r = res.race || {};
    $('res-sub').textContent = [optLabel('track', r.track), r.type === 'pursuit' ? 'Hot Pursuit' : '', r.laps ? `${r.laps} laps` : '', r.dir === 'back' ? 'Backward' : '', r.night ? 'Night' : ''].filter(Boolean).join(' · ');
    const lead = res.players.find((p) => p.done === 1)?.time;
    const me = (d.myName() || '').toLowerCase();
    $('res-rows').replaceChildren(...res.players.map((p, i) => {
      const t = p.done === 1 ? (i && lead ? `+${((p.time - lead) / 64).toFixed(2)} s` : clock(p.time)) : p.done < 0 ? 'Out' : `${p.laps} of ${r.laps || '?'} laps`;
      return el('tr', { className: p.name.toLowerCase() === me ? 'me' : '' },
        el('td', { className: 'pl', textContent: p.done === 1 ? String(p.place) : '–' }),
        el('td', {}, p.name || '?', el('small', { textContent: p.car ? carName(p.car) : '' })),
        el('td', { className: 't' }, t, el('small', { textContent: p.best ? `best lap ${clock(p.best)}` : '' })));
    }));
  }
  function draw() {
    const inRoom = !!net.id && !!L();
    $('room-grid').hidden = !inRoom; $('ready-bar').hidden = !inRoom;
    $('cup-card').hidden = !inRoom || (!L().cup && !editing);
    if (!inRoom) return;
    drawCupCard(); drawRace(); drawCar(); drawResults(); drawMembers(); drawBar(); drawLinks();
  }

  // ---- inputs
  $('my-car').onchange = () => {
    const v = $('my-car').value;
    if (GO_CAR.test(v)) { mine.cheat = v; saveMine(); net.setMe({ car: v }); drawCar(); return; }
    mine.cheat = ''; mine.car = mine.pick = v;  mine.color = mine.pickColor = 0; saveMine(); net.setMe({ car: mine.car, color: 0 }); drawCar();
  };
  $('my-trans').onchange = () => { mine.trans = $('my-trans').value; saveMine(); net.setMe({ trans: mine.trans }); };
  $('ready-btn').onclick = () => { const r = !memberOf(net.id).ready; fixCar(); net.setMe({ ready: r }); };
  $('go-now').onclick = () => net.goNow();
  $('hold-cd').onclick = () => net.hold();
  // the server takes 1 line a second and drops a repeat within 10 s: such a line stays in the box
  let sentAt = 0, sentText = '';
  function sendChat() {
    const inp = $('chat-in'), v = inp.value.trim();
    if (!v) return;
    const now = Date.now();
    if (now - sentAt < 1100 || (v === sentText && now - sentAt < 10e3)) {
      const note = $('chat-note');
      note.textContent = v === sentText ? 'That line was just sent: change it or wait a few seconds.' : 'One line a second: Enter again in a moment.';
      note.hidden = false; clearTimeout(sendChat.t); sendChat.t = setTimeout(() => { note.hidden = true; }, 2500);
      return;
    }
    $('chat-note').hidden = true;
    net.say(v); sentAt = now; sentText = v; inp.value = '';
    chatDown = true; chatEnd();
  }
  $('chat-form').addEventListener('submit', (e) => { e.preventDefault(); sendChat(); });
  $('chat-in').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendChat(); } });

  // a new class from the owner may rule out the car (the classes are known once the files are read)
  net.addEventListener('lobby', () => { if (net.id && (cars || !memberOf(net.id).car)) fixCar(); draw(); });
  net.addEventListener('status', draw);
  net.addEventListener('links', drawLinks);
  net.addEventListener('chat', (e) => { drawChat(); overlay(e.detail); });
  net.addEventListener('kicked', () => d.message?.('The room\'s owner removed you from the room.'));
  let wasIn = false;
  net.addEventListener('status', () => {
    if (net.id && !wasIn) { wasIn = true; fixCar(); net.setMe({ trans: mine.trans, color: mine.color, ...(mods == null ? {} : { mods }), dl: d.gameReady() ? 100 : 0 }); drawChat(); loadCars(); }
    if (!net.id) wasIn = false;
  });
  setInterval(() => { if (net.id && L()?.phase === 'countdown') drawBar(); }, 250);
  // the game files arriving (or going) changes Ready and the car list
  let had = d.gameReady();
  setInterval(() => { const h = d.gameReady(); if (h !== had) { had = h; loadCars(); drawBar(); } }, 2000);
  // Mods switched in Options: not Ready while they change (the files then are neither), and the
  // room hears the new setting once it's in (Ready may not stand with it)
  document.addEventListener('nfs3-mods-busy', () => { modsBusy = true; if (net.id && memberOf(net.id).ready) net.setMe({ ready: false }); drawBar(); });
  document.addEventListener('nfs3-mods', () => { modsBusy = false; loadCars(); drawBar(); });
  // the chat over the game is there as soon as the game runs online, not only once a line comes in
  net.addEventListener('status', () => { if (!ov && net.id && d.gameRunning()) overlayBox(); });

  // ---- this player drives alone and somebody is waiting in the room: said over the game, with a
  // way there. Keep driving puts it away until another player comes, or one of them is Ready
  const answered = new Set();
  const waitingFor = () => (net.id && d.drivingAlone() && ['waiting', 'countdown'].includes(L()?.phase) ? [...net.peers.keys()].filter((id) => net.peers.get(id).state !== 'game') : []);
  const word = (id) => `${id}${memberOf(id).ready ? ' ready' : ''}`;
  function drawCome() {
    const here = waitingFor(), show = here.some((id) => !answered.has(word(id)));
    if (!ov && !show) return;
    const box = overlayBox().querySelector('#ov-come'), rd = here.filter((id) => memberOf(id).ready), who = rd.length ? rd : here;
    box.hidden = !show;
    if (show) box.querySelector('b').textContent = `${listNames(who)} ${who.length > 1 ? 'are' : 'is'} ${rd.length ? 'ready to race' : 'in your room'}`;
  }
  net.addEventListener('status', drawCome);
  net.addEventListener('lobby', drawCome);
  window.addEventListener('keydown', (e) => {                        // (the mouse may be locked to the game)
    if (e.code !== 'F9' || e.repeat || !ov || ov.querySelector('#ov-come').hidden || !waitingFor().length) return;
    e.preventDefault(); e.stopImmediatePropagation(); d.backToRoom();
  }, true);

  // ---- the chat over the running game: new lines for 8 s; ` or the button opens the input
  let ov = null;
  function overlayBox() {
    if (ov) return ov;
    ov = el('div', { id: 'chat-ov' },
      el('div', { id: 'net-slow', hidden: true }),
      el('div', { id: 'ov-come', hidden: true }, el('b'), el('span', { textContent: 'Going to the room ends your race here.' }),
        el('div', {}, el('button', { type: 'button', className: 'go', textContent: matchMedia('(any-pointer: fine)').matches ? 'Go to the room (F9)' : 'Go to the room', onclick: () => d.backToRoom() }),
          el('button', { type: 'button', textContent: 'Keep driving', onclick: () => { for (const id of waitingFor()) answered.add(word(id)); drawCome(); } }))),
      el('div', { id: 'chat-ov-lines' }),
      el('form', { id: 'chat-ov-form', hidden: true }, el('input', { id: 'chat-ov-in', maxLength: 200, placeholder: 'Chat (Enter sends, Esc closes)', autocomplete: 'off' })),
      el('button', { id: 'chat-ov-btn', type: 'button', title: 'Chat (` key)', textContent: '💬' }, el('span', { id: 'chat-ov-n' })));
    document.body.append(ov);
    const inp = ov.querySelector('#chat-ov-in'), form = ov.querySelector('#chat-ov-form');
    const close = () => { form.hidden = true; inp.blur(); unread = 0; badge(); };
    const open = () => { window.dispatchEvent(new Event('blur')); form.hidden = false; inp.focus(); unread = 0; badge(); };
    ov.querySelector('#chat-ov-btn').onclick = () => (form.hidden ? open() : close());
    form.onsubmit = (e) => { e.preventDefault(); const v = inp.value.trim(); if (v) net.say(v); inp.value = ''; close(); };
    // the game never sees what is typed here
    inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); close(); } });
    inp.addEventListener('keyup', (e) => e.stopPropagation());
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Backquote' && d.gameRunning() && net.id && form.hidden) { e.preventDefault(); e.stopImmediatePropagation(); open(); }
    }, true);
    return ov;
  }
  let unread = 0;
  const badge = () => { const b = ov?.querySelector('#chat-ov-n'); if (b) b.textContent = unread ? String(unread) : ''; };
  function overlay(line) {
    if (!d.gameRunning() || !net.id) return;
    const box = overlayBox();
    box.hidden = false;
    const row = chatLine(line);
    box.querySelector('#chat-ov-lines').append(row);
    setTimeout(() => row.classList.add('fade'), 7000);
    setTimeout(() => row.remove(), 8000);
    if (box.querySelector('#chat-ov-form').hidden && !line.sys && line.id !== net.id) { unread++; badge(); }
  }
  // The car for a race driven alone in a tournament (tournaments.js): the same choice as in rooms, among
  // the cars that race allows. { node, get() -> what goes to the game }
  function picker(r) {
    const node = el('div'), all = everyone(r);
    const draw1 = () => {
      const ok = allowed(r), cheat = r.cheatCars === 'pick' && GO_CAR.test(mine.cheat || '') ? mine.cheat : '';
      if (!all && !ok.includes(mine.car)) { mine.car = [mine.pick, 'diab', 'fm50', 'f355', 'corv', 'jxk8'].find((c) => c && ok.includes(c)) || ok[0] || ''; mine.color = mine.car === mine.pick ? mine.pickColor || 0 : 0; }
      const sel = el('select', { disabled: !!all }), tr = el('select', {}, ...[['auto', 'Automatic'], ['manual', 'Manual']].map(([v, t]) => el('option', { value: v, textContent: t, selected: mine.trans === v })));
      if (all) sel.append(el('option', { value: all, textContent: `${nameAll(all)} (everyone)` })); else for (const c of ok) sel.append(el('option', { value: c, textContent: `${carName(c)}${cars ? ` (${cars[c].cls})` : ''}`, selected: c === mine.car && !cheat }));
      if (!all && r.cheatCars === 'pick') sel.append(el('optgroup', { label: 'Cheat cars' }, ...GO_CARS.map((c) => el('option', { value: c, textContent: goName(c), selected: c === cheat }))));
      sel.onchange = () => { const v = sel.value; if (GO_CAR.test(v)) mine.cheat = v; else { mine.cheat = ''; mine.car = mine.pick = v; mine.color = mine.pickColor = 0; } saveMine(); draw1(); };
      tr.onchange = () => { mine.trans = tr.value; saveMine(); };
      // the driving assists that are up to the player; the rest is the tournament's
      const aids = ASSISTS.filter(([k]) => r[k] === 'pick').map(([k, t]) => {
        const s = el('select', {}, ...[['', 'Off'], ['1', 'On']].map(([v, x]) => el('option', { value: v, textContent: x, selected: !!mine.assists?.[k] === !!v })));
        s.onchange = () => { mine.assists = { ...mine.assists, [k]: s.value ? 1 : 0 }; saveMine(); };
        return el('label', {}, el('span', { textContent: t }), s);
      });
      const cols = cars?.[all || cheat || mine.car]?.colors || []; if (cols.length && mine.color >= cols.length) mine.color = 0;
      node.replaceChildren(el('div', { className: 'ropts' }, el('label', {}, el('span', { textContent: 'Car' }), sel), el('label', {}, el('span', { textContent: 'Gearbox' }), tr), ...aids),
        ...(cols.length ? [el('div', { className: 'colors' }, el('span', { textContent: 'Colour' }), el('div', { className: 'swatches' }, ...cols.map((c, i) => el('button', { type: 'button', className: 'sw' + (i === mine.color ? ' on' : ''), title: `Colour ${i + 1}`, ariaLabel: `Colour ${i + 1}`, ariaPressed: String(i === mine.color), onclick: () => { mine.color = i; if (mine.car === mine.pick) mine.pickColor = i; saveMine(); draw1(); } }, swatch(c)))))] : []),
        ...(aids.length === ASSISTS.length ? [] : [el('p', { className: 'muted', textContent: aids.length ? `The other driving assists are ${ASSISTS.some(([k]) => r[k] && r[k] !== 'pick') ? 'the tournament\'s' : 'off'}.` : `Driving assists: ${assistWords(r)}. The game sets this by itself.` })]));
    };
    draw1();
    if (!cars) gameCars(d.gameDir).then((c) => { if (c) { cars = c; draw1(); } }).catch(() => {});
    return { node, get: () => ({ car: (r.cheatCars === 'pick' && GO_CAR.test(mine.cheat || '') ? mine.cheat : '') || mine.car, trans: mine.trans, color: mine.color, assists: { ...mine.assists } }) };
  }
  return {
    picker, draw, overlayOn: () => { if (net.id) overlayBox().hidden = false; }, carFor: () => ({ ...mine }),
    aidsChanged: () => { if (net.id) net.setMe({ aids: d.aids() }); },        // the game options changed (Options)
  };
}
