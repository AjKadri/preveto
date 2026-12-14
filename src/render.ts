// Fills the pages with current figures at request time, so they read correctly before (or without) scripts.
// The browser scripts draw the same things again and keep them live.
import { readAnchors } from './anchor.ts';
import { feed, networkStats, scannerStats } from './feed.ts';
import type { FlagEvent } from './flags.ts';
import { ago, day, say, short, SOURCE_NAMES, TYPE_NAMES } from '../web/ui.js';

const CACHE_MS = 30_000;
type Stats = { checks: number; since: string; networkMedianMs: number | null };
export type Values = Record<string, string>;

const esc = (v: unknown) => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const link = (href: string, text: string) => `<a href="${esc(href)}" rel="noopener" target="_blank">${esc(text)}</a>`;
const chip = (value: string, cls = '') => `<span class="chip ${esc(value)} ${cls}">${esc(value.replace('_', ' '))}</span>`;
const attribution = '<a class="attr" href="https://www.coingecko.com/en/api" rel="noopener" target="_blank">Powered by CoinGecko API</a>';
const whole = (n: number) => Math.round(n).toLocaleString('en-US');

type Item = ReturnType<typeof feed>['items'][number];

const row = (i: Item) => `<div class="item" data-seq="${i.seq}"><div>${chip(i.status)}</div><div><p><b>${esc(TYPE_NAMES[i.type as keyof typeof TYPE_NAMES] ?? i.type)}</b> · ${link(`https://solscan.io/token/${i.mint}`, short(i.mint))}</p><p class="muted">${esc(i.checks.map(c => say(c.message)).join('; '))} · caught ${esc(ago(i.flaggedAt))}</p>${i.status === 'cleared' ? `<p>Cleared ${esc(ago(i.clearedAt))}: a re-check found it no longer holds. It no longer blocks anyone.</p>` : ''}</div><div class="meta"><div>by ${esc(SOURCE_NAMES[i.detectedBy as keyof typeof SOURCE_NAMES] ?? i.detectedBy)}</div><div>${i.anchor ? link(i.anchor.url, `batch ${i.anchor.batch} on Solana`) : 'not yet on Solana'}</div></div></div>`;

function latest(i: Item | undefined) {
  if (!i) return '<p class="mono muted">No declines recorded yet.</p>';
  const reasons = i.checks.slice(0, 4).map(c => `<li>${chip(c.status)}<span>${esc(say(c.message))}</span></li>`).join('');
  return `<div class="panel"><div class="row">${chip('DECLINE', 'big')}<span class="mono">${esc(short(i.mint))}</span></div><ul class="reasons">${reasons}</ul><div class="row"><span class="mono muted">recorded · caught ${esc(ago(i.flaggedAt))} by ${esc(SOURCE_NAMES[i.detectedBy as keyof typeof SOURCE_NAMES])}</span>${attribution}</div></div>`;
}

function values(events: FlagEvent[], stats: Stats, filter: { status?: string; type?: string }, rows: number, now: number): Values {
  const anchors = readAnchors();
  const n = networkStats(events, now);
  const page = feed(events, { ...filter, limit: rows }, now, anchors);
  const all = feed(events, { limit: 200 }, now, anchors).items;
  const pull = all.find(i => i.type === 'liquidity_pulled' && i.anchor);
  const scan = scannerStats() as { updatedAt: string; poolsWatched: number } | null;
  const live = !!scan && now - Date.parse(scan.updatedAt) < 120_000;
  const counts = page.totals.byStatus;
  return {
    latest: latest(all.find(i => i.status === 'active') ?? all[0]),
    example: pull ? `<div class="example"><p class="eyebrow">Real catch · ${esc(day(pull.flaggedAt))}</p><p>${esc(say(pull.checks[0].message))} · caught ${esc(ago(pull.flaggedAt))}</p><p class="mono">${link(`https://solscan.io/token/${pull.mint}`, `token ${short(pull.mint)}`)} · ${link(pull.anchor!.url, 'record on Solana')}</p></div>` : '',
    s_pulls: whole(n.pulls), s_pulls_w: n.pullsSince ? `since ${day(n.pullsSince)}` : 'none yet',
    s_value: n.pulledTrustedUsd === null ? '–' : `$${whole(n.pulledTrustedUsd)}`, s_value_w: n.pulledTrustedSince ? `measured since ${day(n.pulledTrustedSince)}` : 'measuring from the next pull',
    s_ms: stats.networkMedianMs === null ? '–' : `${stats.networkMedianMs < 10 ? stats.networkMedianMs.toFixed(1) : whole(stats.networkMedianMs)} ms`, s_ms_w: stats.networkMedianMs === null ? 'no repeat check yet' : 'median, inside the service',
    s_checks: whole(stats.checks), s_checks_w: `since ${day(stats.since)}`,
    anchors: anchors.length ? `<div class="panel scroll"><table><tr><th>Batch</th><th>Records</th><th>Written</th><th>Fingerprint</th><th>Transaction</th></tr>${anchors.slice(-5).reverse().map(a => `<tr><td class="mono">${a.batch}</td><td class="mono">${a.fromSeq}–${a.toSeq}</td><td class="mono">${esc(day(a.anchoredAt))}</td><td class="mono">${esc(a.hash.slice(0, 16))}…</td><td class="mono">${link(`https://solscan.io/tx/${a.signature}`, 'view on Solana')}</td></tr>`).join('')}</table></div>` : '<p class="muted">No batches written yet.</p>',
    status: `<span><i class="dot ${live ? 'live' : ''}"></i>${live ? 'Scanner live' : 'Scanner not running'}</span><span>${scan ? `last scan ${esc(ago(scan.updatedAt))} · ${Number(scan.poolsWatched)} pools watched` : 'no scan yet'}</span><span>${counts.active ?? 0} active flags</span><a href="/app/feed?status=cleared">${counts.cleared ?? 0} cleared</a>`,
    feed: page.items.length ? page.items.map(row).join('') + attribution : '<p class="muted">Nothing matches yet.</p>',
  };
}

const TITLES: Record<string, string> = { '/app': 'Preveto: check a trade', '/app/feed': 'Preveto: network feed', '/app/verify': 'Preveto: verify a verdict', '/app/v': 'Preveto: a signed verdict' };

export function createRenderer(events: () => FlagEvent[], stats: () => Stats, clock = Date.now) {
  const cache = new Map<string, { at: number; values: Values }>();
  return (path: string, query: URLSearchParams): Values => {
    const app = path.startsWith('/app/v/') ? '/app/v' : path;
    if (app === '/docs') return {};
    // Only known filter values, so the cache cannot be grown by made-up queries.
    const status = ['active', 'cleared', 'expired'].find(s => app === '/app/feed' && s === query.get('status'));
    const type = Object.keys(TYPE_NAMES).find(t => app === '/app/feed' && t === query.get('type'));
    const landing = app === '/', key = `${landing ? '/' : '/app/feed'}|${status ?? ''}|${type ?? ''}`, now = clock();
    let hit = cache.get(key);
    if (!hit || now - hit.at >= CACHE_MS) cache.set(key, hit = { at: now, values: values(events(), stats(), { status, type }, landing ? 5 : 30, now) });
    if (landing) return hit.values;
    const view = app === '/app/v' ? 'one' : app === '/app/feed' ? 'feed' : app === '/app/verify' ? 'verify' : 'check';
    return { title: TITLES[app], [`hidden_${view}`]: '', ...(view === 'feed' ? { feed: hit.values.feed, status: hit.values.status } : {}) };
  };
}
