// A tournament's chat (cups.mjs has the tournaments): a file of its own next to the tournament's,
// <data>/cups/<id>.chat.json, the newest lines only. Everyone who can open the page reads it; writing
// needs a player. The same rules as in a room's chat (lobby.mjs chatLine: length, speed, words). A
// player can delete their own lines, the tournament's owner and the site's keeper (weekly.json, "owner")
// any. A week after the end nobody can write any more.
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { chatLine } from './lobby.mjs';

export const CHAT = { keep: 200, minute: 30, openMs: 7 * 864e5 };          // lines kept; lines a minute from one address; after the end

// now(); nameOf(line): the player's name today; same(a, b): the same player?; keeper(): a player's id or ''
export function createCupChat(dir, { now, nameOf, real, same, keeper = () => '', log = console.log }) {
  const chats = new Map(), pace = new Map(), byIp = new Map();
  const start = randomBytes(3).toString('hex');           // (a page that knows a state from before a restart gets all of it again)
  const file = (id) => join(dir, `${id}.chat.json`);
  function of(id) {
    let x = chats.get(id);
    if (!x) {
      let lines = []; try { const l = JSON.parse(readFileSync(file(id), 'utf8')); if (Array.isArray(l)) lines = l.filter((y) => y && typeof y.text === 'string' && typeof y.p === 'string'); } catch (e) { if (e.code !== 'ENOENT') log(`[cups] ${id}: its chat can't be read (${e.message})`); }
      chats.set(id, x = { n: 0, lines });
    }
    return x;
  }
  function save(id, x) { x.n++; try { writeFileSync(file(id) + '.tmp', JSON.stringify(x.lines)); renameSync(file(id) + '.tmp', file(id)); } catch (e) { log('[cups] chat not saved:', e.message); } }
  const closed = (c) => c.state === 'ended' && now() - c.ended > CHAT.openMs;
  const mod = (c, p) => !!p && (same(c.owner, p) || same(keeper(), p));
  // what a page gets; seen: the state it has already
  function view(c, p = '', seen = '') {
    const x = of(c.id), v = `${start}.${x.n}`;
    return { v, ...(closed(c) ? { closed: true } : {}), ...(p ? { me: real(p) } : {}), ...(mod(c, p) ? { mod: true } : {}), ...(seen === v ? {} : { lines: x.lines.map(({ p: q, ...l }) => ({ ...l, p: real(q), n: nameOf({ p: q, n: l.n }) })) }) };
  }
  function say(c, pl, text, ip, cc) {
    if (closed(c)) return { error: 'closed', text: 'This chat is closed: the tournament ended a week ago.' };
    const t = now(), of1 = (byIp.get(ip) || []).filter((x) => t - x < 60e3);
    if (pace.size > 5000) pace.clear(); if (byIp.size > 5000) byIp.clear();
    if (!pace.has(pl.p)) pace.set(pl.p, {});
    const w = Object.assign(pace.get(pl.p), { id: pl.p, name: pl.n }), line = of1.length < CHAT.minute ? chatLine(w, text, t) : null;
    if (!line) return { error: 'slow', text: 'Too fast, or the same line again: wait a moment.' };
    byIp.set(ip, [...of1, t]);
    const x = of(c.id); x.lines.push({ i: randomBytes(4).toString('hex'), p: pl.p, n: pl.n, ...(cc ? { cc } : {}), text: line.text, at: t });
    if (x.lines.length > CHAT.keep) x.lines.splice(0, x.lines.length - CHAT.keep);
    save(c.id, x); return { ok: true };
  }
  function unsay(c, pl, i) {
    const x = of(c.id), k = x.lines.findIndex((l) => l.i === i);
    if (k < 0) return { ok: true };
    if (!same(x.lines[k].p, pl.p) && !mod(c, pl.p)) return { error: 'owner', text: 'Only your own lines.' };
    x.lines.splice(k, 1); save(c.id, x); return { ok: true };
  }
  const drop = (id) => { chats.delete(id); try { unlinkSync(file(id)); } catch {} };
  return { view, say, unsay, drop, count: (id) => of(id).lines.length };
}
