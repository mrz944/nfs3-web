// Web Push for the start page's "Notify me" button. No dependencies: VAPID (RFC 8292) and
// message encryption (aes128gcm, RFC 8291) are done with node:crypto.
//
// Keys and subscriptions live in <dir>/vapid.json and <dir>/subs.json (build/push/, never
// committed). Pushes go out when someone opens a listed room (at most one per 10 minutes)
// and for the daily race (--daily HH:MM in serve.mjs): 10 minutes before and at the start.
//
// A tournament has "Remind me" of its own (cupdates.mjs sends it): a subscription's cups are
// { <tournament>: <player id or ''> }, and one that wants nothing else has only: true.
import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const b64u = (b) => Buffer.from(b).toString('base64url');
// only real browser push services: the server POSTs to these URLs
const PUSH_HOSTS = /^(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|[\w-]+\.push\.apple\.com|[\w.-]+\.notify\.windows\.com)$/;

export function createPush(dir, { subject = 'https://nfs3.xyz/' } = {}) {
  mkdirSync(dir, { recursive: true });
  const keyFile = join(dir, 'vapid.json'), subFile = join(dir, 'subs.json');
  let vapid;
  try { vapid = JSON.parse(readFileSync(keyFile, 'utf8')); } catch {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = privateKey.export({ format: 'jwk' });
    vapid = { jwk, publicKey: b64u(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')])) };
    writeFileSync(keyFile, JSON.stringify(vapid), { mode: 0o600 });
  }
  const priv = createPrivateKey({ key: vapid.jwk, format: 'jwk' });
  const MAX_SUBS = 20000;
  let subs = [];
  try { subs = JSON.parse(readFileSync(subFile, 'utf8')); chmodSync(subFile, 0o600); } catch {}
  // subscriptions hold each browser's push keys: readable only by the server's user
  const save = () => { try { writeFileSync(subFile, JSON.stringify(subs), { mode: 0o600 }); } catch (e) { console.log('[push] save failed:', e.message); } };

  function valid(s) {
    try {
      const u = new URL(s.endpoint);
      return u.protocol === 'https:' && PUSH_HOSTS.test(u.hostname) && !u.port && !u.username && !u.password && s.endpoint.length < 1024 && Buffer.from(s.keys.p256dh, 'base64url').length === 65 && Buffer.from(s.keys.auth, 'base64url').length === 16;
    } catch { return false; }
  }
  function jwt(aud) {
    const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
    const body = b64u(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }));
    const sig = sign('sha256', Buffer.from(`${head}.${body}`), { key: priv, dsaEncoding: 'ieee-p1363' });
    return `${head}.${body}.${b64u(sig)}`;
  }
  // RFC 8291: one aes128gcm record
  function encrypt(sub, payload) {
    const ua = Buffer.from(sub.keys.p256dh, 'base64url'), auth = Buffer.from(sub.keys.auth, 'base64url');
    const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
    const as = ecdh.getPublicKey(), shared = ecdh.computeSecret(ua), salt = randomBytes(16);
    const ikm = Buffer.from(hkdfSync('sha256', shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32));
    const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
    const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
    const c = createCipheriv('aes-128-gcm', cek, nonce);
    const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
    const head = Buffer.alloc(21); salt.copy(head); head.writeUInt32BE(4096, 16); head[20] = 65;
    return Buffer.concat([head, as, body]);
  }
  async function sendOne(sub, msg) {
    const u = new URL(sub.endpoint);
    const r = await fetch(sub.endpoint, {
      method: 'POST', body: encrypt(sub, JSON.stringify({ ...msg, ttl: undefined })), redirect: 'error', signal: AbortSignal.timeout(15e3),
      headers: { TTL: String(msg.ttl || 3600), Urgency: 'normal', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
                 Authorization: `vapid t=${jwt(u.origin)}, k=${vapid.publicKey}` },
    });
    return r.status;
  }
  const notify = (msg) => send(subs.filter((s) => !s.only).map((s) => [s, msg]), msg.title);
  async function send(list, title) {
    if (!list.length) return;
    const gone = new Set();
    for (let i = 0; i < list.length; i += 32) {                       // 32 at a time
      await Promise.all(list.slice(i, i + 32).map(async ([s, msg]) => {
        try { const st = await sendOne(s, msg); if (st === 404 || st === 410) gone.add(s.endpoint); else if (st >= 400) console.log(`[push] ${new URL(s.endpoint).hostname}: HTTP ${st}`); }
        catch (e) { console.log('[push] send failed:', e.message); }
      }));
    }
    if (gone.size) { subs = subs.filter((s) => !gone.has(s.endpoint)); save(); }
    console.log(`[push] "${title}" -> ${list.length} subscriber(s)`);
  }
  // ---- a tournament's reminders. cups: { open(id): can it be reminded of, player(key): their id }
  let cups = null;
  // msgOf(player id): what this one gets, or null
  async function remind(id, msgOf) {
    const list = subs.filter((s) => s.cups && id in s.cups).map((s) => [s, msgOf(s.cups[id])]).filter(([, m]) => m);
    await send(list, list[0]?.[1].title);
  }
  const waiting = (id) => subs.some((s) => s.cups && id in s.cups);
  const drop = (s, id) => { delete s.cups[id]; if (!Object.keys(s.cups).length) { delete s.cups; if (s.only) subs = subs.filter((x) => x !== s); } };
  // over or deleted: nobody waits for it any more
  function forget(id) { let n = 0; for (const s of [...subs]) if (s.cups && id in s.cups) { drop(s, id); n++; } if (n) save(); }

  const readJson = (req, cb) => {
    let body = ''; req.setEncoding('utf8');
    req.on('data', (d) => { body += d; if (body.length > 4096) req.destroy(); });
    req.on('end', () => { try { cb(JSON.parse(body)); } catch { cb(null); } });
  };
  const ID = /^[a-z0-9]{8}$/, find = (o) => subs.find((s) => s.endpoint === o?.endpoint);
  const add = (o, more = {}) => { const s = { endpoint: o.endpoint, keys: { p256dh: o.keys.p256dh, auth: o.keys.auth }, t: Date.now(), ...more }; subs.push(s); save(); return s; };
  function handle(req, res, path) {
    const json = (code, o) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin' }); res.end(JSON.stringify(o)); };
    if (path === '__push/key') return json(200, { key: vapid.publicKey });
    if (req.method !== 'POST') return json(405, {});
    readJson(req, (o) => {
      if (path === '__push/subscribe') {
        if (!o || !valid(o)) return json(400, { error: 'bad subscription' });
        if (subs.length >= MAX_SUBS && !find(o)) return json(503, { error: 'full' });
        const s = find(o); if (!s) add(o); else if (s.only) { delete s.only; save(); }
        return json(200, { ok: true, subscribers: subs.length });
      }
      if (path === '__push/unsubscribe') {                             // keep: a tournament's reminders are still on
        const s = find(o); if (s?.cups && o.keep) s.only = true; else subs = subs.filter((x) => x !== s);
        if (s) save();
        return json(200, { ok: true, keep: !!s?.only });
      }
      if (path === '__push/state') {                                   // { endpoint, k: the player's key }
        const s = find(o), p = s?.cups && cups?.player(o.k); let ch = false;
        if (p) for (const id in s.cups) if (!s.cups[id]) { s.cups[id] = p; ch = true; }          // they became a player since
        if (ch) save();
        return json(200, { all: !!s && !s.only, cups: Object.keys(s?.cups || {}) });
      }
      if (path === '__push/cup') {                                     // { endpoint, keys, id, on, k: the player's key }
        if (!o || !cups || !ID.test(o.id || '')) return json(400, { error: 'bad' });
        let s = find(o);
        if (o.on === false) { if (s?.cups && o.id in s.cups) { drop(s, o.id); save(); } return json(200, { ok: true, left: subs.includes(s) }); }
        if (!valid(o)) return json(400, { error: 'bad subscription' });
        if (!cups.open(o.id)) return json(404, { error: 'gone' });
        if (!s) { if (subs.length >= MAX_SUBS) return json(503, { error: 'full' }); s = add(o, { only: true }); }
        if (!(o.id in (s.cups || {})) && Object.keys(s.cups || {}).length >= 20) return json(409, { error: 'many' });
        (s.cups ||= {})[o.id] = cups.player(o.k) || ''; save();
        return json(200, { ok: true });
      }
      json(404, {});
    });
  }

  // a listed room opened: tell everyone, at most once per 10 minutes
  let lastRoomPush = 0;
  function roomOpened(r) {
    if (Date.now() - lastRoomPush < 10 * 60e3) return;
    lastRoomPush = Date.now();
    notify({ title: 'Someone wants to race', body: `${r.host || 'A player'} opened "${r.name}". Join in!`, url: `/#room=${r.code}`, tag: 'room' });
  }
  return { handle, notify, roomOpened, encrypt, remind, waiting, forget, setCups: (c) => { cups = c; }, get count() { return subs.filter((s) => !s.only).length; } };
}

// Daily race: every day at HH:MM server time, or at several times (HH:MM,HH:MM) for players in
// other parts of the world. next() = the next start (ms since epoch); live while it's under an
// hour old. starts() = the next start of each time, in the order given.
// /#race puts everyone who comes in the same room (main.js: Quick Race, by itself).
export function dailyRace(spec, notify, { now = Date.now, every = true } = {}) {
  const times = String(spec || '').split(',').map((s) => /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(s.trim()));
  if (!times.every(Boolean)) return null;
  const at = (m, t, days = 0) => { const d = new Date(t); d.setDate(d.getDate() + days); d.setHours(Number(m[1]), Number(m[2]), 0, 0); return d.getTime(); };
  // (yesterday's too: a race at 23:30 is still on after midnight)
  const nextOf = (m) => [-1, 0, 1].map((k) => at(m, now(), k)).find((t) => now() < t + 3600e3);
  const starts = () => times.map(nextOf), next = () => Math.min(...starts());
  const warned = new Set(), started = new Set();
  function tick() {
    for (const t of starts()) {
      const n = now();
      if (n >= t - 10 * 60e3 && n < t && !warned.has(t)) { warned.add(t); notify({ title: 'Daily race in 10 minutes', body: 'Click to join the room and get ready.', url: '/#race', tag: 'daily' }); }
      if (n >= t && n < t + 5 * 60e3 && !started.has(t)) { started.add(t); notify({ title: 'The daily race is on', body: 'Players are gathering now. Click to join in!', url: '/#race', tag: 'daily' }); }
    }
  }
  if (every) setInterval(tick, 30e3).unref();
  return { next, starts, tick, time: times.map((m) => m[0]).join(', ') };
}
