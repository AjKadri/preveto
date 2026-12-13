import { $, h, api, fill, short, ago, day, ext, verdictCard, feedItem, checkForm, samples, attribution } from '/ui.js';

const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const onceVisible = (el, fn) => new IntersectionObserver(([e], o) => { if (e.isIntersecting) { o.disconnect(); fn(); } }, { threshold: 0.15 }).observe(el);

// Sections appear once as they are reached.
document.querySelectorAll('.reveal').forEach(el => { el.classList.add('reveal'); onceVisible(el, () => el.classList.add('in')); });

// Line-art isometric cubes; the middle one turns red.
const cube = (x, y, s) => {
  const w = s * 0.866, q = s / 2;
  return h('g', { class: 'cube' },
    h('path', { d: `M${x} ${y} l${w} ${q} l${-w} ${q} l${-w} ${-q} z` }),
    h('path', { d: `M${x - w} ${y + q} l${w} ${q} v${s} l${-w} ${-q} z` }),
    h('path', { d: `M${x + w} ${y + q} l${-w} ${q} v${s} l${w} ${-q} z` }));
};
const art = $('#cubes');
const cubes = [[62, 62, 42], [146, 100, 34], [232, 44, 52], [322, 98, 34], [398, 58, 42]].map(c => cube(...c));
const tag = h('g', { class: 'cube-chip' }, h('rect', { x: 190, y: 8, width: 84, height: 20 }), h('text', { class: 'cube-label', x: 232, y: 22, 'text-anchor': 'middle' }, 'DECLINED'));
art.append(...cubes, tag);
setTimeout(() => { cubes[2].classList.add('hit'); tag.classList.add('on'); }, still ? 0 : 900);

// Network diagram: the flag starts at one agent and reaches the rest.
const net = $('#network');
const centre = 220;
const agents = Array.from({ length: 9 }, (_, i) => {
  const a = (i / 9) * Math.PI * 2 - Math.PI / 2, r = i % 2 ? 130 : 180;
  return { x: centre + r * Math.cos(a), y: centre + r * Math.sin(a) };
});
const edges = agents.map(p => h('line', { class: 'edge', x1: centre, y1: centre, x2: p.x, y2: p.y }));
const nodes = agents.map(p => h('circle', { class: 'node', cx: p.x, cy: p.y, r: 8 }));
const hub = h('circle', { class: 'node', cx: centre, cy: centre, r: 22 });
net.append(...[60, 130, 180].map(r => h('circle', { class: 'ring', cx: centre, cy: centre, r })), ...edges, ...nodes, hub,
  h('text', { class: 'node-label', x: centre, y: centre + 40, 'text-anchor': 'middle' }, 'SHARED FLAGS'),
  h('text', { class: 'node-label', x: agents[0].x, y: agents[0].y - 16, 'text-anchor': 'middle' }, 'FIRST AGENT'));
onceVisible(net, () => {
  const light = (el, ms) => setTimeout(() => el.classList.add('on'), still ? 0 : ms);
  light(nodes[0], 100); light(edges[0], 400); light(hub, 800);
  agents.slice(1).forEach((_, i) => { light(edges[i + 1], 1200 + i * 90); light(nodes[i + 1], 1400 + i * 90); });
});

// The hero card and the worked example come from the real feed.
const feed = api('/api/feed?limit=40');
feed.then(async ({ items }) => {
  const pick = items.find(i => i.type === 'cannot_sell') ?? items[0];
  if (!pick) return $('#latest').replaceChildren(h('p', { class: 'mono muted' }, 'No declines recorded yet.'));
  const v = { verdict: 'DECLINE', mint: pick.mint, checks: pick.checks };
  $('#latest').replaceChildren(verdictCard(v, { note: `recorded ${ago(pick.flaggedAt)} by ${pick.detectedBy}` }));
  const pull = items.find(i => i.type === 'liquidity_pulled' && i.anchor);
  if (pull) $('#example').replaceChildren(h('div', { class: 'example' },
    h('p', { class: 'eyebrow' }, `Real catch · ${day(pull.flaggedAt)}`),
    h('p', {}, pull.checks[0].message.replace(/ from pool \S+$/, '')),
    h('p', { class: 'mono' }, ext(`https://solscan.io/token/${pull.mint}`, `token ${short(pull.mint)}`), ' · ', ext(pull.anchor.url, 'record on Solana'))));
}).catch(err => $('#latest').replaceChildren(h('p', { class: 'mono muted' }, `Feed unavailable: ${err.message}`)));

fill($('#feed'), async () => {
  const { items } = await feed;
  return items.length ? [...items.slice(0, 5).map(feedItem), attribution()] : h('p', { class: 'muted' }, 'No declines recorded yet.');
});

fill($('#anchors'), async () => {
  const { anchors } = await api('/anchors');
  if (!anchors.length) return h('p', { class: 'muted' }, 'No batches written yet.');
  return h('div', { class: 'panel scroll' }, h('table', {},
    h('tr', {}, ['Batch', 'Records', 'Written', 'Fingerprint', 'Transaction'].map(t => h('th', {}, t))),
    anchors.slice(-5).reverse().map(a => h('tr', {},
      h('td', { class: 'mono' }, String(a.batch)), h('td', { class: 'mono' }, `${a.fromSeq}–${a.toSeq}`), h('td', { class: 'mono' }, day(a.anchoredAt)),
      h('td', { class: 'mono' }, `${a.hash.slice(0, 16)}…`), h('td', { class: 'mono' }, ext(`https://solscan.io/tx/${a.signature}`, 'view on Solana'))))));
});

// Stats count up once, the first time they are seen.
api('/api/stats').then(s => {
  const set = (id, value, format, window) => {
    const el = $(`#${id}`);
    $(`#${id}-w`).textContent = window;
    if (value === null) return;
    const show = () => {
      if (still) return void (el.textContent = format(value));
      const t0 = performance.now();
      const step = t => { const k = Math.min(1, (t - t0) / 700); el.textContent = format(k === 1 ? value : value * k * (2 - k)); if (k < 1) requestAnimationFrame(step); };
      requestAnimationFrame(step);
    };
    onceVisible(el, show);
  };
  const whole = n => Math.round(n).toLocaleString('en-US');
  set('s-pulls', s.pulls, whole, s.pullsSince ? `since ${day(s.pullsSince)}` : 'none yet');
  set('s-value', s.pulledTrustedUsd, n => `$${whole(n)}`, s.pulledTrustedSince ? `measured since ${day(s.pulledTrustedSince)}` : 'measuring from the next pull');
  set('s-ms', s.networkMedianMs, n => `${n < 10 ? n.toFixed(1) : whole(n)} ms`, s.networkMedianMs === null ? 'no repeat check yet' : 'median, inside the service');
  set('s-checks', s.checks, whole, `since ${day(s.since)}`);
}).catch(() => {});

checkForm($('#form'), $('#result'), (v, ms) => [verdictCard(v, { note: `${v.network ? 'from the network' : 'fresh check'} · ${ms} ms` }),
  h('p', {}, h('a', { href: `/app?mint=${encodeURIComponent(v.mint)}&amount=${v.amountUsd}` }, 'See every check, source and signature'))]);
samples($('#samples'), $('#form'));

// Code samples use this site's own address.
$('#tab-mcp').textContent = JSON.stringify({ mcpServers: { preveto: { type: 'http', url: `${location.origin}/mcp` } } }, null, 2) + '\n\n# tool: preveto_check_trade';
$('#tab-http').textContent = `curl -s ${location.origin}/check \\\n  -d '{"mint":"JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN","amountUsd":100}'`;
document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('[data-tab]').forEach(o => { o.setAttribute('aria-selected', String(o === b)); $(`#tab-${o.dataset.tab}`).hidden = o !== b; });
}));
