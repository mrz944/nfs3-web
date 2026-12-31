// Notifications in this browser (web/push.mjs sends them, sw.js shows them). Two kinds share the browser's
// one subscription: everyone's (rooms that open, the daily race: "Notify me when people race") and a
// tournament's own ("Remind me"). The server knows which are on; this keeps the last answer.
const can = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const canNotify = () => can;
export const blocked = () => can && Notification.permission === 'denied';
const state = { sub: null, all: false, cups: new Set(), known: false };
const seen = new Set();                            // called when any of it changed
export const onNotify = (f) => { seen.add(f); if (state.known) f(); };
const changed = () => { for (const f of seen) f(); };
const reg = can ? navigator.serviceWorker.register('/sw.js').catch(() => null) : Promise.resolve(null);
const post = async (what, body) => {
  const r = await fetch('/__push/' + what, { method: 'POST', body: JSON.stringify(body) });
  if (!r.ok) throw new Error('the server did not take it');
  return r.json();
};
// key: the player's key, if there is one: a reminder can then say how many races they have left
export async function loadNotify(key = null) {
  if (!can) return;
  const r = await reg; state.sub = (await r?.pushManager.getSubscription().catch(() => null)) || null;
  state.all = !!state.sub; state.cups.clear();
  if (state.sub) try { const s = await post('state', { endpoint: state.sub.endpoint, k: key }); state.all = s.all; state.cups = new Set(s.cups); } catch {}
  state.known = true; changed();
}
async function subscribe() {
  if (state.sub) return state.sub;
  const r = await reg; if (!r) throw new Error('no service worker');
  const { key } = await (await fetch('/__push/key')).json();
  const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  return (state.sub = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw }));
}
const drop = async () => { const s = state.sub; state.sub = null; await s?.unsubscribe().catch(() => {}); };
export const allOn = () => state.all;
export async function setAll(on) {
  try {
    if (on) { await post('subscribe', (await subscribe()).toJSON()); state.all = true; }
    else if (state.sub) { const r = await post('unsubscribe', { endpoint: state.sub.endpoint, keep: true }); state.all = false; if (!r.keep) await drop(); }
  } finally { changed(); }
}
export const cupOn = (id) => state.cups.has(id);
export async function setCup(id, on, key = null) {
  try {
    if (on) { await post('cup', { ...(await subscribe()).toJSON(), id, on, k: key }); state.cups.add(id); }
    else if (state.sub) { const r = await post('cup', { endpoint: state.sub.endpoint, id, on }); state.cups.delete(id); if (!r.left) { state.all = false; await drop(); } }
  } finally { changed(); }
}
// what cup.js needs for its button (o.remind), or null: this browser can't
export const reminder = (id, key = () => null, failed = () => {}) => (can && state.known ? { on: cupOn(id), blocked: blocked(), set: (on) => setCup(id, on, key()).catch((e) => failed(e)) } : null);
