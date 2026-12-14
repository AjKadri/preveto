// The live feed: polls, slides new rows in, and keeps a status line above the list.
import { h, api, short, ago, chip, ext, attribution, TYPE_NAMES, SOURCE_NAMES, say } from '/ui.js';

const EVERY_MS = 12_000;

export function feedItem(i) {
  const caught = `caught ${ago(i.flaggedAt)}`;
  return h('div', { class: 'item', 'data-seq': String(i.seq) },
    h('div', {}, chip(i.status)),
    h('div', {},
      h('p', {}, h('b', {}, TYPE_NAMES[i.type] ?? i.type), ' · ', ext(`https://solscan.io/token/${i.mint}`, short(i.mint))),
      h('p', { class: 'muted' }, `${i.checks.map(c => say(c.message)).join('; ')} · ${caught}`),
      i.status === 'cleared' && h('p', {}, `Cleared ${ago(i.clearedAt)}: a re-check found it no longer holds. It no longer blocks anyone.`)),
    h('div', { class: 'meta' },
      h('div', {}, `by ${SOURCE_NAMES[i.detectedBy] ?? i.detectedBy}`),
      h('div', {}, i.anchor ? ext(i.anchor.url, `batch ${i.anchor.batch} on Solana`) : 'not yet on Solana')));
}

/** filters() returns query fields. onCleared is called by the "n cleared" link. */
export function liveFeed({ list, status, limit, filters = () => ({}), onCleared, more }) {
  let items = new Map(), next = null, first = true, run = 0;

  const draw = fresh => {
    const rows = [...items.values()].sort((a, b) => b.seq - a.seq).map(i => {
      const row = feedItem(i);
      if (fresh.has(i.seq)) row.classList.add('new');
      return row;
    });
    list.replaceChildren(...(rows.length ? [...rows, attribution()] : [h('p', { class: 'muted' }, 'Nothing matches yet.')]));
  };

  const line = page => {
    const scan = page.scanner;
    const live = !!scan && Date.now() - Date.parse(scan.updatedAt) < 120_000;
    const counts = page.totals.byStatus;
    status.replaceChildren(
      h('span', {}, h('i', { class: `dot ${live ? 'live' : ''}` }), live ? 'Scanner live' : 'Scanner not running'),
      h('span', {}, scan ? `last scan ${ago(scan.updatedAt)} · ${scan.poolsWatched} pools watched` : 'no scan yet'),
      h('span', {}, `${counts.active ?? 0} active flags`),
      onCleared ? h('button', { type: 'button', onclick: onCleared }, `${counts.cleared ?? 0} cleared`) : h('a', { href: '/app/feed?status=cleared' }, `${counts.cleared ?? 0} cleared`));
  };

  async function load(older = false) {
    const mine = run;
    const q = new URLSearchParams({ limit: String(limit), ...filters(), ...(older && next ? { before: next } : {}) });
    try {
      const page = await api(`/api/feed?${q}`);
      if (mine !== run) return; // the filters changed while this was on its way
      const fresh = new Set(first || older ? [] : page.items.filter(i => !items.has(i.seq)).map(i => i.seq));
      for (const i of page.items) items.set(i.seq, i);
      if (!more) items = new Map([...items].sort((a, b) => b[0] - a[0]).slice(0, limit));
      if (older || first) next = page.next;
      if (more) more.hidden = !next;
      first = false;
      line(page);
      draw(fresh);
    } catch (err) {
      if (first) list.replaceChildren(h('p', { class: 'muted' }, `Could not load: ${err.message}`));
    }
  }

  more?.addEventListener('click', () => load(true));
  setInterval(() => { if (!document.hidden) load(); }, EVERY_MS);
  load();
  return { reset() { run++; items = new Map(); next = null; first = true; load(); } };
}
