// A tournament's chat on the page (the server's part is cupchat.mjs): a box of its own under or beside the
// tournament, on the main page's screen and on the small page behind the link. It asks for new lines by
// itself while it can be seen. What is being typed stays when the tournament above is drawn again.
import { el, flagged } from './names.js';

const FAST = 5e3, SLOW = 20e3, LIVELY = 3 * 60e3;        // how often it asks; quick while something was said lately
const day = (t) => new Date(t).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
const muted = () => { try { return new Set(JSON.parse(localStorage.getItem('nfs3.muted') || '[]')); } catch { return new Set(); } };

// o: { key(), name(): the player's (null, '': none yet), shown(): is its screen open,
//   ask(): before writing; false: not now (the page asks for a name), join: a node for who can't write here (no player yet) }
// -> show(id): the chat of that tournament; go(): the page scrolls to it
export function cupChat(box, o) {
  let id = '', chat = null, lines = [], next = 0, busy = false, lively = 0, down = true;
  const list = el('div', { className: 'clines' }); list.setAttribute('aria-live', 'polite'); list.tabIndex = 0; list.setAttribute('aria-label', 'Chat');
  const inp = el('input', { maxLength: 200, placeholder: 'Say something…', ariaLabel: 'Chat message', autocomplete: 'off' }), send = el('button', { className: 'small', textContent: 'Send' });
  const form = el('form', { className: 'csay' }, inp, send), note = el('p', { className: 'muted cnote', hidden: true });
  box.classList.add('cchat'); box.replaceChildren(list, form, note);
  const say = (text = '') => { note.textContent = text; note.hidden = !text; };
  list.addEventListener('scroll', () => { if (list.clientHeight) down = list.scrollTop + list.clientHeight >= list.scrollHeight - 8; });
  const end = () => { list.scrollTop = list.scrollHeight; };
  try { new ResizeObserver(() => { if (down && list.clientHeight) end(); }).observe(list); } catch {}

  async function post(body) {
    const r = await fetch('/__cup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ k: o.key() || undefined, id, ...body }) });
    return { status: r.status, ...(await r.json()) };
  }
  function take(c) {
    if (!c) return;
    const had = lines.at(-1)?.i, first = !chat; chat = { ...chat, ...c, closed: !!c.closed };
    if (!c.lines) return;
    lines = c.lines; if (!first && lines.at(-1)?.i !== had) lively = Date.now(); else if (first && lines.length) lively = lines.at(-1).at;
    draw();
  }
  function row(l, off) {
    const me = l.p === chat.me, quiet = off.has(l.n), t = new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const who = el('b', {}, flagged(l.n, l.cc)); if (!me) { who.title = quiet ? 'Muted: click to unmute' : 'Click to mute'; who.onclick = () => { const s = muted(); if (s.has(l.n)) s.delete(l.n); else s.add(l.n); try { localStorage.setItem('nfs3.muted', JSON.stringify([...s])); } catch {} draw(); }; }
    const x = me || chat.mod ? [el('button', { type: 'button', className: 'cdel', textContent: '✕', title: 'Delete this line', ariaLabel: `Delete the line from ${l.n}`, onclick: async () => { const r = await post({ do: 'unsay', line: l.i }).catch(() => null); if (r?.chat) take(r.chat); } })] : [];
    const name = (o.name() || '').toLowerCase(), called = !me && !quiet && name && l.text.toLowerCase().includes(name);
    return el('div', { className: `cl${me ? ' me' : ''}${quiet ? ' sys' : ''}${called ? ' mention' : ''}` }, el('time', { textContent: t }), who, ' ', el('span', { textContent: quiet ? '(muted)' : l.text }), ...x);
  }
  function draw() {
    const off = muted(), out = []; let d = day(Date.now());
    if (lines.length && day(lines[0].at) !== d) d = '';
    for (const l of lines) { const k = day(l.at); if (k !== d) { d = k; out.push(el('div', { className: 'cl sys', textContent: k })); } out.push(row(l, off)); }
    list.replaceChildren(...(out.length ? out : [el('p', { className: 'muted', textContent: chat?.closed ? 'Nobody wrote anything.' : 'Nobody has written here yet. Say hello.' })]));
    const no = chat?.closed ? 'This chat is closed: the tournament ended a week ago.' : !o.key() && o.join ? o.join : null;
    form.hidden = !!no; if (no) { note.replaceChildren(no); note.hidden = false; } else if (note.contains(o.join || null)) say();
    if (down) end();
  }
  async function load() {
    if (busy || !id) return; busy = true; const mine = id;
    try { const r = await post({ do: 'chat', v: chat?.v }); if (mine === id) { if (r.chat) take(r.chat); else if (r.status === 404) { lines = []; box.hidden = true; } } } catch {}
    busy = false; next = Date.now() + (Date.now() - lively < LIVELY ? FAST : SLOW);
  }
  form.onsubmit = async (e) => {
    e.preventDefault(); const text = inp.value.trim(); if (!text || (o.ask && !o.ask())) return;
    send.disabled = true;
    const r = await post({ do: 'say', text, n: o.name() || undefined }).catch(() => ({ text: 'The server did not answer. Try again in a moment.' }));
    send.disabled = false;
    if (r.ok) { inp.value = ''; say(); down = true; lively = Date.now(); take(r.chat); end(); o.said?.(r); } else say(r.text || 'That did not work.');
    inp.focus({ preventScroll: true });
  };
  setInterval(() => { if (id && Date.now() >= next && !document.hidden && o.shown()) load(); }, 1000);
  return { go() { box.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); if (!form.hidden) inp.focus({ preventScroll: true }); }, show(to) { if (to === id) return; id = to; chat = null; lines = []; lively = 0; next = 0; down = true; box.hidden = false; list.replaceChildren(); say(); if (id && o.shown()) load(); } };
}
