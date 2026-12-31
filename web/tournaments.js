// Tournaments on the main page (what one looks like is cup.js, the server's part cups.mjs): the lists
// and Create Tournament under Play Online, the screen of one (#cup=<id>, with &race=n: that race opened
// to drive), and the races driven alone (Async): the car before it, the ticket for a try from the server,
// the word that the race is on, each lap and the result, which waits in this browser if the internet
// is gone. The game sets such a race up by itself (runtime/autopilot.c, role 4).
import { cupForm, cupLink, cupList, drawCup } from './cup.js';
import { clock, el, trackName } from './names.js';
import { cupChat } from './cupchat.js';
import { onNotify, reminder } from './notify.js';

const SEND = 'nfs3.cupSend';                      // results on their way to the server: [{ id, try, ... }]
const load = () => { try { return JSON.parse(localStorage.getItem(SEND) || '[]'); } catch { return []; } };
const store = (l) => { try { if (l.length) localStorage.setItem(SEND, JSON.stringify(l.slice(-20))); else localStorage.removeItem(SEND); } catch {} };

// d: { net, $, log, track, key() the player key, name() their name, ready: the key is there (a promise),
//   needName(), message(text), modsHere() (async), gameReady(), busy() (a game is on), picker(race) (room.js),
//   driveAlone(race, car) (main.js: starts the game with it), join(code, locked), roomMade(w, password),
//   show(screen), replay(rp, name), playerIs(answer) }
export function setupTournaments(d) {
  const { net, $, log } = d;
  let spec = null, now = null;                    // now: the tournament on the screen { id, cup, me, at, race, note }
  let solo = null;                                // the race being driven: { id, try, i, race, laps, on, over }
  const post = async (path, body) => {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: r.status, ...(await r.json()) };
  };
  const cupPost = (body) => post('__cup', { k: d.key(), n: d.name(), ...body });
  const getSpec = async () => (spec ||= (await (await fetch('__cup?spec=1')).json()).spec);

  // ---------------------------------------------------------------- lists, and making one
  let listAt = -1e9;
  async function lists(force = false) {
    if (!force && performance.now() - listAt < 20e3) return;
    listAt = performance.now();
    try {
      await d.ready();
      const l = await post('__cups', { k: d.key() }), href = (id) => `#cup=${id}`, own = l.mine || [], rest = (l.recent || []).filter((b) => !own.some((m) => m.id === b.id));
      $('cups-mine-head').hidden = !own.length; $('cups-rest-head').hidden = !own.length || !rest.length;
      cupList($('cups-mine'), own, { href, own: true }); cupList($('cups-rest'), rest, { href });
      $('cups-none').hidden = own.length + rest.length > 0;
    } catch (e) { log('tournaments: no list', e.message); }
  }
  async function form(box, o) {
    try {
      const mods = o.mods ?? await d.modsHere();
      box.replaceChildren(cupForm({ spec: await getSpec(), mods, name: `${d.name()}'s Cup`, cancel: () => { box.hidden = true; box.replaceChildren(); o.shut?.(); }, ...o }));
      box.hidden = false; box.scrollIntoView?.({ block: 'nearest' }); box.querySelector('input')?.focus({ preventScroll: true });
    } catch { d.message('The online server did not answer. Try again in a moment.'); }
  }
  $('show-cup').onclick = () => {
    if (d.needName()) return;
    $('create-form').hidden = true;
    form($('cup-form'), { modes: ['online', 'async'], done: async (setup, room) => {
      d.message('');
      if (setup.mode === 'async') {
        const r = await cupPost({ do: 'make', cup: setup });
        if (!r.ok) throw new Error(r.text || 'The tournament could not be made.');
        d.track('cup_create', { mode: 'async', races: setup.races.length });
        $('cup-form').hidden = true; location.hash = `cup=${r.id}`;
      } else {
        const w = await net.create({ name: setup.name, password: room.password, max: room.max, listed: room.listed }, d.name(), await d.modsHere(), setup);
        d.track('cup_create', { mode: 'online', races: setup.races.length });
        $('cup-form').hidden = true; d.roomMade(w, room.password);
      }
      listAt = -1e9;
    } });
  };

  // ---------------------------------------------------------------- one on its screen
  const chat = cupChat($('cup-chat'), { key: d.key, name: d.name, shown: d.isOpen, ask: () => !d.needName(), said: d.playerIs });
  let timer = 0;
  const fromHash = () => { const q = new URLSearchParams(location.hash.slice(1)), id = (q.get('cup') || '').toLowerCase(); return /^[a-z0-9]{8}$/.test(id) ? { id, race: Math.max(0, Number(q.get('race')) || 0) } : null; };
  async function refresh(force = false) {
    clearTimeout(timer);
    const id = now?.id; if (!id || (!force && !d.isOpen())) return;
    let next = 60e3;
    try {
      await d.ready();
      const r = await cupPost({ do: 'view', id });
      if (now?.id !== id) return;
      $('cup-chat-panel').hidden = r.status === 404; if (r.status !== 404) chat.show(id);
      if (r.status === 404) { now.cup = null; $('cup-name').textContent = 'Tournament'; $('cup-kind').hidden = true; $('cup-box').replaceChildren(el('p', { textContent: 'This tournament is not here any more: its owner deleted it, or no race of it was ever driven.' })); return; }
      Object.assign(now, { cup: r.cup, me: r.me, at: performance.now() });
      if (now.race) { const i = now.race - 1; now.race = 0; if (r.cup.mode === 'async' && r.cup.races[i] && r.me?.races[i].left !== 0 && r.cup.state === 'open') now.pick = i; }
      draw();
      next = r.cup.state === 'ended' ? 0 : r.cup.room ? 5e3 : 30e3;
    } catch { next = 10e3; }
    if (next) timer = setTimeout(() => refresh(), next);
  }
  function draw(force = false) {
    const c = now?.cup; if (!c) return;
    $('cup-name').textContent = c.name; $('cup-kind').hidden = false; $('cup-kind').textContent = c.mode === 'async' ? 'Async' : 'Online';
    const busy = !!solo && !solo.over;
    drawCup($('cup-box'), c, {
      me: now.me?.p, mine: now.me, at: now.at, note: now.note, force,
      drive: busy ? null : (i) => { now.pick = i; now.note = null; draw(true); }, box: (i) => (now.pick === i && !busy && c.state === 'open' ? pickBox(c, i) : null),
      remind: remind(c.id, true), chat: () => chat.go(), join: (code, locked) => d.join(code, locked), cont: () => goOn(c), replay: (rp, name, i) => d.replay(rp, name, c.races[i].track),
      act: async (what, more = {}) => {
        const r = await cupPost({ do: what, id: c.id, ...more }).catch(() => ({ text: 'The server did not answer.' }));
        if (!r.ok) note(r.text || 'That did not work.', true);
        listAt = -1e9;
        if (r.gone) { location.hash = 'online'; return; }
        refresh();
      },
    });
  }
  const note = (text, bad = false, ...more) => { if (!now) return; now.note = el('div', { className: `csaid${bad ? ' bad' : ''}` }, ...(Array.isArray(text) ? text : [text]), ...more); draw(true); };
  // "Remind me" (here and in the room): said under the title if the browser says no
  function remind(id, here) { return reminder(id, d.key, (e) => { log('reminder:', e.message); if (here) note('Your browser did not allow notifications for this site.', true); else d.message('Your browser did not allow notifications for this site.'); }); }
  onNotify(() => { if (now?.cup && d.isOpen()) draw(); });
  // an online one, on another day: a new room for it
  async function goOn(c) {
    if (d.needName()) return;
    if (net.id) { note('You are in a room: leave it first.', true); return; }
    try {
      const w = await net.create({ name: c.name, max: 8, listed: c.listed }, d.name(), await d.modsHere(), { id: c.id });
      d.roomMade(w, '');
    } catch (e) { if (e.room) { d.join(e.room, false); return; } note(e.message, true); }
  }
  async function open(h) {
    d.show('cup');
    if (now?.id !== h.id) { now = { id: h.id, cup: null, race: h.race }; $('cup-name').textContent = 'Tournament'; $('cup-kind').hidden = true; $('cup-box').replaceChildren(el('p', { className: 'muted', textContent: '…' })); } else if (h.race) now.race = h.race;
    refresh();
  }
  const go = () => { const h = fromHash(); if (h) open(h); else if (location.hash === '#online') lists(); };
  window.addEventListener('hashchange', go);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && d.isOpen()) refresh(); });
  setInterval(() => { if (!document.hidden && d.listOpen()) lists(); }, 30e3);
  let inRoom = false;                             // out of a room again: what was driven there belongs in the lists at once
  net.addEventListener('status', () => { if (inRoom && !net.id) setTimeout(() => { if (d.listOpen()) lists(true); }, 700); inRoom = !!net.id; });

  // ---------------------------------------------------------------- a race driven alone
  // the car for it, and the button
  let picker = null;
  function pickBox(c, i) {
    const r = c.races[i], full = { ...c.rules, ...r, ...(/^go\d\d$/.test(r.car) ? { cheatCars: Number(r.car.slice(2)), car: '' } : {}) };
    if (picker?.key !== `${c.id} ${i}`) picker = { key: `${c.id} ${i}`, ...d.picker(full) };
    const left = now.me?.races[i].left, start = el('button', { type: 'button', className: 'mbtn go', textContent: 'Start Race' });
    const files = d.gameReady(), text = left < 0 ? 'Drive it as often as you like: your best time counts.' : `You have ${left} ${left === 1 ? 'try' : 'tries'}${now.me?.races[i].tries.length ? ' left' : ''}. From the start line it counts: leaving the race, or closing this page, uses it up.`;
    start.disabled = !files; if (!files) start.textContent = 'Download the game first';
    start.onclick = () => startRace(c, i, start);
    return el('div', { className: 'cdrive' }, picker.node, el('p', { className: 'muted', textContent: text }), start);
  }
  async function startRace(c, i, btn) {
    if (d.needName()) return;
    if (net.id) { note('You are in an online room: leave it first, then drive this race.', true); return; }
    if (d.busy()) { note('Your game is in a race: finish that one first.', true); return; }
    const mods = await d.modsHere();
    if (mods !== !!c.set.mods) { note(`This tournament is driven with Mods ${c.set.mods ? 'on' : 'off'}: turn them ${c.set.mods ? 'on' : 'off'} in Options, then come back.`, true); return; }
    btn.disabled = true;
    const car = picker.get();
    let r; try { r = await cupPost({ do: 'drive', id: c.id, race: i }); } catch { r = { text: 'The server did not answer. Try again in a moment.' }; }
    if (!r.ok) { note(r.text || 'This race can\'t be driven right now.', true); refresh(); return; }
    d.playerIs(r);
    solo = { id: c.id, try: r.try, i, race: r.race, laps: [], on: false, over: false, name: c.name };
    now.pick = -1; now.note = null;
    log(`tournament: ${c.id} race ${i + 1} alone, try ${r.try}`); d.track('cup_drive', { race: i + 1 });
    d.driveAlone(r.race, car);
  }
  const word = (body) => { const s = solo; return s ? post('__cup', { k: d.key(), id: s.id, try: s.try, ...body }).catch(() => null) : null; };
  // the end of a try, to the server for sure: it waits here until the server has answered
  function end(how, more = {}) {
    if (!solo || solo.over) return;
    solo.over = true; clearInterval(solo.beat);
    const item = { id: solo.id, try: solo.try, how, ...more };
    store([...load(), item]); log(`tournament: the try is over (${how})`);
    flush(item);
  }
  let flushing = false;
  async function flush(mine) {
    if (flushing) { setTimeout(() => flush(mine), 1000); return; }
    flushing = true;
    try {
      await d.ready();
      for (const x of load()) {
        const r = await post('__cup', { do: 'end', k: d.key(), ...x });
        store(load().filter((y) => y.try !== x.try));
        if (mine?.try === x.try || solo?.try === x.try) said(x, r);
      }
    } catch { said(mine, null); setTimeout(() => flush(mine), 10e3); } finally { flushing = false; }
  }
  // what became of it, on the tournament's screen
  function said(x, r) {
    if (!x || now?.id !== x.id) { if (r) refresh(); return; }
    const c = now.cup, i = solo?.i ?? 0, where = c ? trackName(c.races[i].track) : '';
    const next = () => { const k = c.races.findIndex((_, n) => n > i && now.me?.races[n].left !== 0 && !now.me?.races[n].tries.some((t) => t.state === 'done')); return k < 0 ? [] : [' ', el('button', { type: 'button', className: 'small gold', textContent: `Next: ${trackName(c.races[k].track)}`, onclick: () => { now.pick = k; now.note = null; draw(true); } })]; };
    if (!r) note(`Your result (${x.time ? clock(x.time) : 'no time'}) is kept here and goes to the server once the internet is back. Leave this page open, or come back later.`, true);
    else if (r.error) note(r.text || 'The server did not take this result.', true);
    else if (r.state === 'done' && r.bad) note([el('b', { textContent: `${clock(r.time)} on ${where} doesn't count` }), `: ${r.bad}.`], true, ...next());
    else if (r.state === 'done') note([el('b', { textContent: `${clock(r.time)} on ${where}` }), r.best ? `: place ${r.place}${r.was ? `, ${((r.was - r.time) / 64).toFixed(2)} s better than before` : ''}.` : `. Your best stays the one before, place ${r.place}.`], false, ...next());
    else if (r.state === 'fail') note('The race didn\'t start, so no try was used.', true);
    else if (r.state === 'crash') note(r.back ? 'The game crashed. This try came back: you can drive it again.' : 'The game crashed. Ask the tournament\'s owner to give this try back.', true);
    else note(`No time in this race${{ quit: ': you left it', restart: ': it was started again', out: ': busted' }[x.how] || ''}.`, true, ...next());
    refresh(true);                                // (the game may still be in front, on its results)
  }
  flush(null);

  // what the game says (main.js): the autopilot's states, laps, the result, and that it is gone
  const AUTO = { RACING: 5, LOBBY: 6, RESULTS: 7, RESTARTED: 8, FAILED: 9 };
  function state(s) {
    if (!solo || solo.over) return;
    if (s === AUTO.RACING && !solo.on) {
      solo.on = true;
      const say = () => word({ do: 'go' })?.then((r) => { if (!r && solo && !solo.over) setTimeout(say, 5e3); else if (r?.error) log('tournament:', r.text || r.error); }); say();
      solo.beat = setInterval(() => word({ do: 'beat' }), 30e3);
    } else if (s === AUTO.RESTARTED) end('restart');
    else if (s === AUTO.LOBBY) end(solo.on ? 'quit' : 'fail');
    else if (s === AUTO.FAILED) end('fail');
  }
  function lap(x) { if (!solo?.on || solo.over) return; if (x.lap === 1) solo.laps = []; solo.laps.push(x); word({ do: 'lap', lap: x.lap }); }
  function results(r) {
    if (!solo || solo.over) return;
    const mine = (r.players || []).find((p) => p.slot === r.me), s = solo;
    if (mine?.done === 1 && s.laps.length) end('done', { time: mine.time, laps: s.laps.map(({ ticks, f, car, as }) => ({ ticks, f, car, ...(as ? { as } : {}) })), track: r.track, of: r.laps, pace: r.pace || 0, rp: s.laps.at(-1).race });
    else end(mine?.done === -1 ? 'out' : 'quit');
  }
  addEventListener('pagehide', () => { if (solo?.on && !solo.over) { try { navigator.sendBeacon('__cup', new Blob([JSON.stringify({ do: 'end', k: d.key(), id: solo.id, try: solo.try, how: 'left' })], { type: 'application/json' })); } catch {} } });
  setTimeout(go, 0);
  return { state, lap, results, remind, replayIn: () => { if (solo?.over && now?.id === solo.id) refresh(true); }, crashed: () => end(solo?.on ? 'crash' : 'fail'), get driving() { return !!solo && !solo.over; }, get solo() { return solo; }, parked: () => { if (now) { d.show('cup'); draw(true); refresh(true); } }, form, lists, link: cupLink };
}
