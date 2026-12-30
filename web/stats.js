// The Stats screen (#stats): players, players online and races, by hour over the last 24 hours or
// by day over the last 7, as two plots of columns, with the same numbers in a table. The numbers
// come from the server (usage.mjs, GET /__usage), where it says what counts as what.
const $ = (id) => document.getElementById(id);
const SPANS = { h24: { each: 'per hour', all: 'in the last 24 hours' }, d7: { each: 'per day', all: 'in the last 7 days' } };
const PLOTS = [{ id: 'st-players', all: 'players', on: 'online', one: 'player', many: 'players' }, { id: 'st-races', all: 'races', on: 'racesOnline', one: 'race', many: 'races' }];
const n1 = (n) => n.toLocaleString('en');

// a column's time: "14:00–15:00", or "Mon 28 Dec"
const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const day = (t, o) => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', ...o });
const when = (d, span, i) => { const t = d.from + i * d.step; return span === 'd7' ? day(t, { day: 'numeric', month: 'short' }) : `${clock(t)}–${clock(t + d.step)}`; };
// the axis: at most four steps, in round numbers
function scale(max) {
  let s = 1;
  for (const k of [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000]) { s = k; if (max / k <= 4) break; }
  const top = Math.max(1, Math.ceil(max / s)) * s;
  return { top, ticks: Array.from({ length: top / s + 1 }, (_, i) => i * s) };
}

export function setupStats({ el, isOpen }) {
  let span = 'h24', data = null;

  function plot(p) {
    const d = data[span], all = d[p.all], on = d[p.on], last = all.length - 1, { top, ticks } = scale(Math.max(...all, 1)), peak = all.indexOf(Math.max(...all));
    const fig = $(p.id), box = fig.querySelector('.stbox');
    fig.querySelector('small').textContent = SPANS[span].each;
    const tip = el('div', { className: 'sttip', hidden: true });
    const cols = all.map((n, i) => {
      const t = new Date(d.from + i * d.step), h = t.getHours();
      const c = el('div', { className: 'stc' + (i === last ? ' now' : '') },
        el('div', { className: 'stb' }, ...(n - on[i] ? [el('i', { className: 'solo' })] : []), ...(on[i] ? [el('i', { className: 'on' })] : [])));
      const b = c.firstChild; b.style.height = `${n / top * 100}%`;
      for (const x of b.children) x.style.flexGrow = x.className === 'on' ? on[i] : n - on[i];
      if (n && (span === 'd7' || i === peak)) b.append(el('b', { textContent: n1(n) }));
      if (span === 'd7') c.append(el('span', { className: 'stx', textContent: day(t) }));
      else if (h % 3 === 0) c.append(el('span', { className: 'stx' + (h % 6 ? ' wide' : ''), textContent: t.toLocaleTimeString([], { hour: 'numeric' }) }));
      return c;
    });
    let at = -1;
    const show = (i) => {
      if (i === at) return;
      cols[at]?.classList.remove('hit'); at = i; tip.hidden = i < 0; if (i < 0) return;
      cols[i].classList.add('hit');
      const row = (k, n, name) => el('div', {}, el('i', { className: k }), el('b', { textContent: n1(n) }), ` ${name}`);
      tip.replaceChildren(el('div', { className: 'stt', textContent: when(d, span, i) + (i === last ? ', so far' : '') }),
        row('', all[i], all[i] === 1 ? p.one : p.many), row('on', on[i], 'online'), row('solo', all[i] - on[i], 'solo'));
      const w = box.clientWidth, x = cols[i].offsetLeft + cols[i].offsetWidth / 2, half = tip.offsetWidth / 2;
      tip.style.left = `${Math.max(half, Math.min(w - half, x))}px`;
    };
    const grid = ticks.map((v) => { const g = el('div', { className: 'stg' }, el('span', { textContent: n1(v) })); g.style.bottom = `${v / top * 100}%`; return g; });
    const row = el('div', { className: 'stcols' }, ...cols);
    box.replaceChildren(...grid, row, tip);
    box.setAttribute('aria-label', `${p.many} ${SPANS[span].each}, ${SPANS[span].all}: ${n1(d.total[p.all])} in all, ${n1(d.total[p.on])} of them online; most: ${n1(all[peak])}, ${when(d, span, peak)}. The table below has every number.`);
    const under = (e) => { const r = row.getBoundingClientRect(); return Math.max(0, Math.min(last, Math.floor((e.clientX - r.left) / r.width * all.length))); };
    box.onpointermove = box.onpointerdown = (e) => show(under(e));
    box.onpointerleave = (e) => { if (e.pointerType === 'mouse') show(-1); };
    box.onblur = () => show(-1);
    box.onkeydown = (e) => { const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (k) { e.preventDefault(); show(Math.max(0, Math.min(last, at < 0 ? last : at + k))); } else if (e.key === 'Escape') show(-1); };
  }

  function draw() {
    if (!data) return;
    const d = data[span];
    for (const [id, k] of [['st-n-players', 'players'], ['st-n-online', 'online'], ['st-n-races', 'races']])
      $(id).replaceChildren(...String(d.total[k]).padStart(3, '0').split('').map((c) => el('i', { textContent: c })));
    $('st-all').textContent = SPANS[span].all;
    PLOTS.forEach(plot);
    $('st-table').replaceChildren(el('tr', {}, ...[span === 'd7' ? 'Day' : 'Hour', 'Players', 'online', 'Races', 'online'].map((t) => el('th', { textContent: t }))),
      ...d.players.map((_, i) => el('tr', {}, el('td', { textContent: when(d, span, i) + (i === d.players.length - 1 ? ', so far' : '') }), ...['players', 'online', 'races', 'racesOnline'].map((k) => el('td', { textContent: n1(d[k][i]) })))).reverse());
  }

  async function refresh() {
    try {
      const r = await fetch(`__usage?tz=${new Date().getTimezoneOffset()}`, { cache: 'no-store' });
      if (!r.ok) throw Error(r.status);
      data = await r.json(); $('st-msg').hidden = true; $('st-body').hidden = false; draw();
    } catch { if (!data) { $('st-msg').textContent = 'The numbers didn\'t load. Trying again in a minute.'; $('st-msg').hidden = false; } }
  }
  $('st-range').onclick = (e) => {
    const s = e.target.dataset?.r; if (!s) return;
    span = s; for (const b of $('st-range').children) { b.classList.toggle('on', b === e.target); b.setAttribute('aria-pressed', b === e.target); }
    draw();
  };
  setInterval(() => { if (isOpen()) refresh(); }, 60e3);
  return { refresh };
}
