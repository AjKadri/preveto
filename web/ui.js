// Shared helpers. All data is written with textContent, never as markup.
export const $ = (s, root = document) => root.querySelector(s);

export function h(tag, attrs = {}, ...children) {
  const svg = ['svg', 'g', 'path', 'rect', 'circle', 'line', 'text'].includes(tag);
  const el = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter(c => c !== null && c !== undefined && c !== false));
  return el;
}

export async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) } : undefined);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `request failed (${r.status})`);
  return data;
}

export const short = m => `${m.slice(0, 4)}…${m.slice(-4)}`;
export const ago = iso => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  return s < 90 ? `${Math.round(s)}s ago` : s < 5400 ? `${Math.round(s / 60)}m ago` : s < 129600 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`;
};
export const day = iso => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC';

export const CHECK_NAMES = {
  token_data: 'Token data', mint_authority: 'Mint authority', freeze_authority: 'Freeze authority', depth_floor: 'Pool depth',
  trade_vs_depth: 'Trade vs depth', liquidity_pull: 'Liquidity pulled', price_impact: 'Price impact', market_price: 'Market price',
  quote_vs_market: 'Quote vs market', market_quote: 'Small quote vs market', sell_route: 'Sell back', honeypot: 'Honeypot flag',
  holder_concentration: 'Holder concentration', anomalous_trades: 'Unusual trades', token_age: 'Token age', internal_error: 'Check failed', tx_simulation: 'Transaction simulation', tx_receives_token: 'Token received', tx_amount_vs_quote: 'Amount vs quote', tx_outflow: 'Assets leaving wallet', flag_reraised: 'Warning re-raised', network_flags: 'Network warnings',
};
export const TYPE_NAMES = { liquidity_pulled: 'Liquidity pulled', drained_pool: 'Drained pool', cannot_sell: 'Cannot sell back', active_authority: 'Active authority', quote_above_market: 'Quote above market' };

export const SOURCE_NAMES = { check: 'agent', scanner: 'scanner' };
// Stored messages were written at the time of the catch; these read correctly later.
export const say = m => m.replace(/ in the last 60 minutes| within the last hour/, ' within an hour').replace(/ from pool \S+$/, '');

export const chip = (value, cls = '') => h('span', { class: `chip ${value} ${cls}` }, value.replace('_', ' '));
export const attribution = () => h('a', { class: 'attr', href: 'https://www.coingecko.com/en/api', rel: 'noopener', target: '_blank' }, 'Powered by CoinGecko API');
export const ext = (href, text) => h('a', { href, rel: 'noopener', target: '_blank' }, text);

/** The compact verdict card. */
export const DECLINE_NOTICE = 'Preveto advises against making this trade now. It doesn’t mean the token has rugged.';

export const REVIEW_NOTICE = 'Preveto can’t confirm this trade is safe to make automatically. It doesn’t mean the token has rugged. Each reason says what is missing.';

export function verdictCard(v, { note } = {}) {
  // Problems first; an approval leads with the checks that matter most to a buyer.
  const problems = v.checks.filter(c => c.status === 'decline' || c.status === 'review');
  const key = ['sell_route', 'quote_vs_market', 'price_impact', 'depth_floor'];
  const top = problems.length ? problems.slice(0, 4) : key.map(id => v.checks.find(c => c.id === id)).filter(Boolean);
  return h('div', { class: 'panel' },
    h('div', { class: 'row' }, chip(v.verdict, 'big'), h('span', { class: 'mono' }, short(v.mint))),
    (v.verdict === 'DECLINE' || v.verdict === 'REVIEW') && h('p', { class: 'muted notice' }, v.verdict === 'DECLINE' ? DECLINE_NOTICE : REVIEW_NOTICE),
    h('ul', { class: 'reasons' }, top.map(c => h('li', {}, chip(c.status), h('span', {}, v.network ? say(c.message) : c.message)))),
    h('div', { class: 'row' }, h('span', { class: 'mono muted' }, note ?? (v.network ? 'from the network, no new lookups' : 'fresh check')), attribution()),
    v.id && h('div', {}, h('a', { href: `/app/v/${v.id}` }, 'Permanent link to this verdict: every check, source and signature')));
}

export async function fill(el, load) {
  try { el.replaceChildren(...[await load()].flat()); }
  catch (err) { el.replaceChildren(h('p', { class: 'muted' }, `Could not load: ${err.message}`)); }
}

/** The check form, shared by the landing page and the app. */
export function checkForm(form, out, render) {
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    out.replaceChildren(h('p', { class: 'mono muted' }, 'Checking live data…'));
    const started = performance.now();
    try {
      const v = await api('/check', { mint: form.mint.value.trim(), amountUsd: Number(form.amount.value) });
      out.replaceChildren(...[render(v, Math.round(performance.now() - started))].flat());
    } catch (err) {
      out.replaceChildren(h('p', { class: 'mono accent' }, err.message));
    }
    button.disabled = false;
  });
}

export const SAMPLES = [
  ['SOL', 'So11111111111111111111111111111111111111112'],
  ['JUP', 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN'],
  ['BONK', 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'],
  ['UGR', '6VWFSyAPdsD2hMEiUQoQbmiR95r5QFakk3Fo6W4ojLh'],
];
export function samples(box, form) {
  box.append(h('span', { class: 'mono muted' }, 'Try:'), ...SAMPLES.map(([name, mint]) => h('button', { type: 'button', onclick: () => { form.mint.value = mint; form.requestSubmit(); } }, name)));
}
