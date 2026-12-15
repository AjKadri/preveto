import { liveFeed } from '/live.js';
import { $, h, api, fill, chip, ext, short, DECLINE_NOTICE, REVIEW_NOTICE, attribution, checkForm, samples, say, day, SOURCE_NAMES, CHECK_NAMES, TYPE_NAMES } from '/ui.js';

const linked = location.pathname.match(/^\/app\/v\/([A-Za-z0-9_-]{8,32})$/)?.[1];
const view = linked ? 'one' : location.pathname === '/app/feed' ? 'feed' : location.pathname === '/app/verify' ? 'verify' : 'check';
$(`#view-${view}`).hidden = false;
$(`nav .links a[href="${location.pathname}"]`)?.setAttribute('aria-current', 'page');

/** Every check with its value, threshold, source and time. */
function fullVerdict(v, ms) {
  const cell = (label, cls, ...content) => h('td', { 'data-label': label, class: cls }, ...content);
  const rows = v.checks.map(c => h('tr', {},
    h('td', {}, h('b', {}, CHECK_NAMES[c.id] ?? c.id), h('div', { class: 'muted wrapany' }, v.network ? say(c.message) : c.message)),
    h('td', {}, chip(c.status)),
    cell('Value', 'mono wrapany', c.value === null ? '–' : String(c.value)),
    cell('Threshold', 'mono', c.threshold === null ? '–' : String(c.threshold)),
    cell('Source', 'mono wrapany', c.source ?? '–'),
    cell('Fetched', 'mono', c.fetched_at ? c.fetched_at.slice(11, 19) : '–')));
  const summary = v.verdict === 'APPROVE' ? 'Every check passed or is explained below.' : `${v.verdict === 'DECLINE' ? 'Declined' : 'Hold and look'}: ${v.reasons.map(r => CHECK_NAMES[r] ?? r).join(', ').toLowerCase()}.`;
  const raw = JSON.stringify(v, null, 2);
  return [
    h('div', { class: 'panel' },
      h('div', { class: 'row' }, chip(v.verdict, 'big'), h('span', { class: 'mono wrapany' }, v.mint)),
      h('div', {}, h('p', {}, summary), (v.verdict === 'DECLINE' || v.verdict === 'REVIEW') && h('p', { class: 'muted' }, v.notice ?? (v.verdict === 'DECLINE' ? DECLINE_NOTICE : REVIEW_NOTICE))),
      h('div', { class: 'row' },
        h('span', { class: 'mono muted' }, v.network ? `Source: network · served from a flag raised by ${v.network.flags.map(f => `${SOURCE_NAMES[f.detectedBy]}, ${day(f.flaggedAt)}`).join('; ')}` : `Source: fresh${v.reraised ? ` · re-raised (${v.reraised.map(t => TYPE_NAMES[t] ?? t).join(', ')}: an expired warning, found again)` : ''} · $${v.amountUsd} · ${day(v.checkedAt)}${ms ? ` · ${ms} ms` : ''}`),
        attribution()),
      v.network && h('div', {}, v.network.flags.map(f => h('p', { class: 'mono muted' }, `${TYPE_NAMES[f.type]}: raised ${day(f.flaggedAt)} · last re-checked ${f.lastCheckedAt ? day(f.lastCheckedAt) : 'at the time it was raised'} · expires ${day(f.expiresAt)}`)),
        h('p', { class: 'muted' }, 'Expiry never approves a token: the next caller gets a full check.'))),
    h('div', { class: 'panel scroll' }, h('table', { class: 'checks' }, h('tr', {}, ['Check', 'Status', 'Value', 'Threshold', 'Source', 'Fetched (UTC)'].map(t => h('th', {}, t))), rows)),
    h('div', { class: 'panel' },
      h('div', { class: 'mono wrapany' }, `Signature (ed25519): ${v.signature.value}`),
      v.id && h('div', { class: 'mono wrapany' }, 'Link: ', h('a', { href: `/app/v/${v.id}` }, `${location.origin}/app/v/${v.id}`)),
      h('div', { class: 'row' },
        h('button', { class: 'btn small', type: 'button', onclick: () => { location.href = `/app/v/${v.id}`; } }, 'Open verdict page'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: e => navigator.clipboard.writeText(raw).then(() => (e.target.textContent = 'Copied')) }, 'Copy JSON'))),
  ];
}

if (view === 'check') {
  checkForm($('#form'), $('#result'), fullVerdict);
  samples($('#samples'), $('#form'));
  const q = new URLSearchParams(location.search);
  if (q.get('mint')) { $('#form').mint.value = q.get('mint'); if (q.get('amount')) $('#form').amount.value = q.get('amount'); $('#form').requestSubmit(); }
}

// What the flag records behind a verdict say on Solana.
const anchorLines = records => records.length
  ? records.map(r => h('p', { class: 'mono wrapany' }, `Flag record ${r.seq} (${TYPE_NAMES[r.type]}): `, r.anchor ? [`batch ${r.anchor.batch} on Solana, `, ext(r.anchor.url, 'view transaction')] : 'not yet written to Solana; batches go out every 10 minutes'))
  : [h('p', { class: 'muted' }, 'No network flag behind this verdict. Only flag records are written to Solana; this verdict rests on its signature.')];

async function stored(id) {
  const r = await api(`/api/verdicts/${id}`);
  const banner = h('div', { class: 'panel' },
    h('div', { class: 'row' }, h('span', { class: `chip big ${r.signatureValid ? 'APPROVE' : 'DECLINE'}` }, r.signatureValid ? 'Signature valid' : 'Invalid'),
      h('p', {}, r.signatureValid ? 'Unchanged since Preveto signed it.' : 'This verdict does not match its signature.')),
    h('div', {}, anchorLines(r.records)),
    r.verdict.payment && h('p', { class: 'mono wrapany' }, `Paid with x402: ${r.verdict.payment.amountUsdc} USDC from ${short(r.verdict.payment.payer)} on Solana, `, ext(`https://solscan.io/tx/${r.verdict.payment.signature}`, 'view payment transaction')));
  return [banner, ...(r.signatureValid ? fullVerdict(r.verdict) : [])];
}

if (view === 'one') fill($('#one'), () => stored(linked));

if (view === 'feed') {
  $('#type').append(...Object.entries(TYPE_NAMES).map(([value, name]) => h('option', { value }, name)));
  const wanted = new URLSearchParams(location.search).get('status');
  if (wanted) $('#status').value = wanted;
  $('#type').value = new URLSearchParams(location.search).get('type') ?? '';
  const feed = liveFeed({
    list: $('#feed'), status: $('#live'), limit: 30, more: $('#more'),
    filters: () => ({ type: $('#type').value, status: $('#status').value }),
    onCleared: () => { $('#status').value = 'cleared'; $('#type').value = ''; feed.reset(); },
  });
  $('#type').addEventListener('change', feed.reset);
  $('#status').addEventListener('change', feed.reset);
}

if (view === 'verify') {
  api('/pubkey').then(k => ($('#pubkey').textContent = k.publicKey)).catch(() => {});
  const run = () => fill($('#verified'), async () => {
    const text = $('#verdict').value.trim();
    // A link or a bare ID points at a stored verdict; anything else should be the JSON itself.
    const id = text.match(/^(?:\S*\/app\/v\/)?([A-Za-z0-9_-]{8,32})\/?$/)?.[1];
    if (id) return stored(id);
    let verdict;
    try { verdict = JSON.parse(text); } catch { return h('p', { class: 'accent' }, 'That is not a verdict link, an ID or valid JSON.'); }
    const r = await api('/api/verify', verdict);
    if (!r.signatureValid) return h('div', { class: 'panel' }, h('div', { class: 'row' }, h('span', { class: 'chip big DECLINE' }, 'Invalid'), h('p', {}, 'Signature does not match. This verdict was changed, or it did not come from Preveto.')));
    const records = await Promise.all(r.flags.filter(f => f.proof).map(f => api(f.proof)));
    return h('div', { class: 'panel' },
      h('div', { class: 'row' }, h('span', { class: 'chip big APPROVE' }, 'Signature valid'), h('p', {}, `This ${verdict.verdict} verdict is unchanged since it was signed.`)),
      h('div', {}, anchorLines(records.map(p => ({ seq: p.record.seq, type: p.record.type, anchor: p.anchor && { batch: p.anchor.batch, url: p.anchor.url } }))), attribution()));
  });
  $('#verify').addEventListener('click', run);
}
