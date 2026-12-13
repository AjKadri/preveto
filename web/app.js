import { $, h, api, fill, chip, ext, attribution, feedItem, checkForm, samples, CHECK_NAMES, TYPE_NAMES } from '/ui.js';

const view = location.pathname === '/app/feed' ? 'feed' : location.pathname === '/app/verify' ? 'verify' : 'check';
$(`#view-${view}`).hidden = false;
$(`nav .links a[href="${location.pathname}"]`)?.setAttribute('aria-current', 'page');

/** Every check with its value, threshold, source and time. */
function fullVerdict(v, ms) {
  const cell = (label, cls, ...content) => h('td', { 'data-label': label, class: cls }, ...content);
  const rows = v.checks.map(c => h('tr', {},
    h('td', {}, h('b', {}, CHECK_NAMES[c.id] ?? c.id), h('div', { class: 'muted wrapany' }, c.message)),
    h('td', {}, chip(c.status)),
    cell('Value', 'mono wrapany', c.value === null ? '–' : String(c.value)),
    cell('Threshold', 'mono', c.threshold === null ? '–' : String(c.threshold)),
    cell('Source', 'mono wrapany', c.source ?? '–'),
    cell('Fetched', 'mono', c.fetched_at ? c.fetched_at.slice(11, 19) : '–')));
  const summary = v.verdict === 'APPROVE' ? 'Every check passed or is explained below.' : `${v.verdict === 'DECLINE' ? 'Do not buy' : 'Hold and look'}: ${v.reasons.map(r => CHECK_NAMES[r] ?? r).join(', ').toLowerCase()}.`;
  const raw = JSON.stringify(v, null, 2);
  return [
    h('div', { class: 'panel' },
      h('div', { class: 'row' }, chip(v.verdict, 'big'), h('span', { class: 'mono wrapany' }, v.mint)),
      h('div', {}, h('p', {}, summary)),
      h('div', { class: 'row' },
        h('span', { class: 'mono muted' }, v.network ? `Served from a network flag raised by ${v.network.flags.map(f => f.detectedBy).join(', ')}` : `Fresh check · $${v.amountUsd}${ms ? ` · ${ms} ms` : ''}`),
        attribution())),
    h('div', { class: 'panel scroll' }, h('table', { class: 'checks' }, h('tr', {}, ['Check', 'Status', 'Value', 'Threshold', 'Source', 'Fetched (UTC)'].map(t => h('th', {}, t))), rows)),
    h('div', { class: 'panel' },
      h('div', { class: 'mono wrapany' }, `Signature (ed25519): ${v.signature.value}`),
      h('div', { class: 'row' },
        h('button', { class: 'btn small', type: 'button', onclick: () => { sessionStorage.setItem('verdict', raw); location.href = '/app/verify'; } }, 'Verify this verdict'),
        h('button', { class: 'btn small ghost', type: 'button', onclick: e => navigator.clipboard.writeText(raw).then(() => (e.target.textContent = 'Copied')) }, 'Copy JSON'))),
  ];
}

if (view === 'check') {
  checkForm($('#form'), $('#result'), fullVerdict);
  samples($('#samples'), $('#form'));
  const q = new URLSearchParams(location.search);
  if (q.get('mint')) { $('#form').mint.value = q.get('mint'); if (q.get('amount')) $('#form').amount.value = q.get('amount'); $('#form').requestSubmit(); }
}

if (view === 'feed') {
  $('#type').append(...Object.entries(TYPE_NAMES).map(([value, name]) => h('option', { value }, name)));
  let next = null;
  const load = async (more = false) => {
    const q = new URLSearchParams({ limit: '30', type: $('#type').value, status: $('#status').value, ...(more && next ? { before: next } : {}) });
    const page = await api(`/api/feed?${q}`);
    next = page.next;
    $('#more').hidden = !next;
    return page.items.length ? page.items.map(feedItem) : more ? [] : [h('p', { class: 'muted' }, 'Nothing matches yet.')];
  };
  const reload = () => fill($('#feed'), () => load());
  $('#type').addEventListener('change', reload);
  $('#status').addEventListener('change', reload);
  $('#more').addEventListener('click', async () => $('#feed').append(...await load(true)));
  reload();
}

if (view === 'verify') {
  $('#verdict').value = sessionStorage.getItem('verdict') ?? '';
  const run = () => fill($('#verified'), async () => {
    let verdict;
    try { verdict = JSON.parse($('#verdict').value); } catch { return h('p', { class: 'accent' }, 'That is not valid JSON.'); }
    const r = await api('/api/verify', verdict);
    if (!r.signatureValid) return h('div', { class: 'panel' }, h('div', { class: 'row' }, h('span', { class: 'chip big DECLINE' }, 'Invalid'), h('p', {}, 'Signature does not match. This verdict was changed, or it did not come from this service.')));
    const proofs = await Promise.all(r.flags.filter(f => f.proof).map(f => api(f.proof)));
    return [
      h('div', { class: 'panel' }, h('div', { class: 'row' }, h('span', { class: 'chip big APPROVE' }, 'Signature valid'), h('p', {}, `Signature is valid. This ${verdict.verdict} verdict is unchanged since it was signed.`)), h('div', {}, attribution())),
      ...proofs.map(p => verdictProof(p)),
      !r.flags.length && h('p', { class: 'muted' }, 'This was a fresh check, so it has no network record of its own.'),
    ].filter(Boolean);
  });
  const verdictProof = p => h('div', { class: 'panel' },
    h('div', { class: 'row' }, h('b', {}, `Network record ${p.record.seq}: ${TYPE_NAMES[p.record.type]}`), h('span', { class: 'mono muted' }, p.recordHashMatches ? 'record fingerprint matches' : 'record fingerprint DIFFERS')),
    h('div', { class: 'mono wrapany' }, p.anchor ? ['Batch ', String(p.anchor.batch), ' on Solana: ', ext(p.anchor.url, 'view transaction')] : 'Not yet written to Solana.'));
  $('#verify').addEventListener('click', run);
  if ($('#verdict').value) run();
}
