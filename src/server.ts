import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { ATTRIBUTION, SERVICE_NAME } from './config.ts';
import { BadRequest, createChecker } from './check.ts';
import { handleRpc } from './mcp.ts';
import { collect } from './collect.ts';
import { FlagStore, shownChecks } from './flags.ts';
import { createRefresher } from './refresh.ts';
import { anchorOnce, readAnchors } from './anchor.ts';
import { startScanner } from './scanner.ts';
import { feed, proof, related, scannerStats } from './feed.ts';
import { createVerdictStore } from './verdicts.ts';
import { createLimiter } from './limit.ts';
import { createStats } from './stats.ts';
import { serveStatic } from './static.ts';
import { createRenderer } from './render.ts';
import { networkStats } from './feed.ts';
import { loadKey, publicKeyOf, verifyVerdict } from './sign.ts';

export function createApp(key = loadKey(), check = createChecker(key, collect, Date.now, new FlagStore()), limit = createLimiter({ perMinute: Number(process.env.RATE_PER_MINUTE || 30), perDay: Number(process.env.CHECKS_PER_DAY || 5_000) }), stats = createStats(null)) {
  const send = (res: ServerResponse, status: number, body?: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  const readJson = async (req: IncomingMessage) => {
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 64_000) throw new BadRequest('request too large'); }
    try { return JSON.parse(raw); } catch { throw new BadRequest('body must be JSON'); }
  };
  const render = createRenderer(() => check.store.events, () => stats.summary());
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://local');
      const route = `${req.method} ${url.pathname}`;
      // Behind our own proxy the last forwarded address is the caller; otherwise the header cannot be trusted.
      const who = (process.env.TRUST_PROXY === '1' && String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1)!.trim()) || req.socket.remoteAddress || 'unknown';
      if (['POST /check', 'POST /recheck', 'POST /mcp'].includes(route)) {
        const allowed = limit(who);
        if (allowed !== 'ok') return send(res, 429, { error: allowed === 'too_fast' ? 'too many requests, try again in a minute' : 'daily check limit reached', verdict: 'REVIEW' });
      }
      if (route === 'GET /api/feed') {
        const q = url.searchParams;
        return send(res, 200, feed(check.store.events, { limit: Number(q.get('limit')) || undefined, before: Number(q.get('before')) || undefined, mint: q.get('mint') || undefined, type: q.get('type') || undefined, status: q.get('status') || undefined }, Date.now()));
      }
      const record = route.match(/^GET \/api\/records\/(\d{1,9})$/);
      if (record) {
        const found = proof(check.store.events, Number(record[1]));
        return found ? send(res, 200, found) : send(res, 404, { error: 'no such record' });
      }
      if (route === 'POST /api/verify') {
        const verdict = await readJson(req);
        const signatureValid = verifyVerdict(verdict, key);
        // Flag details are only looked up for a verdict that really is ours.
        const flags = signatureValid ? (verdict.network?.flags ?? []).map((f: any) => {
          const stored = check.store.events.find(e => e.kind === 'flag' && e.hash === f.recordHash);
          return { id: f.id, found: !!stored, proof: stored ? `/api/records/${stored.seq}` : null };
        }) : [];
        return send(res, 200, { signatureValid, publicKey: publicKeyOf(key), flags, attribution: ATTRIBUTION });
      }
      if (req.method === 'GET' && serveStatic(url.pathname, res, () => render(url.pathname, url.searchParams))) return;
      if (route === 'GET /api/stats') return send(res, 200, { ...networkStats(check.store.events, Date.now()), ...stats.summary(), scanner: scannerStats(), attribution: ATTRIBUTION });
      const kept = route.match(/^GET \/api\/verdicts\/([A-Za-z0-9_-]{8,32})$/);
      if (kept) {
        const verdict = check.verdicts.get(kept[1]);
        if (!verdict) return send(res, 404, { error: 'no verdict with that id' });
        return send(res, 200, { verdict, signatureValid: verifyVerdict(verdict, key), publicKey: publicKeyOf(key), records: related(verdict, check.store.events), attribution: ATTRIBUTION });
      }
      // MCP clients may probe for a stream; this server only answers POSTs.
      if (route === 'GET /mcp') return send(res, 405, { error: 'use POST' });
      if (route === 'GET /health') return send(res, 200, { ok: true, service: SERVICE_NAME });
      if (route === 'GET /pubkey') return send(res, 200, { alg: 'ed25519', publicKey: publicKeyOf(key) });
      if (route === 'POST /check') return send(res, 200, await check(await readJson(req)));
      if (route === 'POST /verify') return send(res, 200, { valid: verifyVerdict(await readJson(req), key), attribution: ATTRIBUTION });
      if (route === 'GET /flags') {
        const { events } = check.store;
        return send(res, 200, { active: check.store.active(Date.now()).map(f => ({ ...check.store.describe(f), mint: f.mint, checks: shownChecks(f) })), totalRaised: events.filter(e => e.kind === 'flag').length, totalCleared: events.filter(e => e.kind === 'clear').length, attribution: ATTRIBUTION });
      }
      if (route === 'GET /anchors') return send(res, 200, { anchors: readAnchors() });
      if (route === 'POST /recheck') return send(res, 200, await check.recheck(await readJson(req)));
      if (route === 'POST /mcp') {
        // Browsers send Origin; MCP clients do not. Rejecting it blocks DNS rebinding.
        if (req.headers.origin) return send(res, 403, { error: 'browser origins are not accepted' });
        const out = await handleRpc(await readJson(req), check);
        return out ? send(res, 200, out) : send(res, 202);
      }
      send(res, 404, { error: 'not found' });
    } catch (err) {
      if (err instanceof BadRequest) return send(res, 400, { error: err.message });
      console.error(err);
      send(res, 500, { error: 'internal error', verdict: 'REVIEW' });
    }
  });
}

if (import.meta.main) {
  const port = Number(process.env.PORT || 8787);
  const stats = createStats();
  const store = new FlagStore(), refresher = createRefresher(store);
  const key = loadKey(), check = createChecker(key, collect, Date.now, store, stats.record, createVerdictStore('data/verdicts'), flags => void refresher.served(flags));
  const host = process.env.HOST || '127.0.0.1';
  createApp(key, check, undefined, stats).listen(port, host, () => console.log(`${SERVICE_NAME} on http://${host}:${port}`));
  if (process.env.SCANNER === '1') {
    startScanner(check.store, { callsPerMin: Number(process.env.SCAN_CALLS_PER_MIN || 15) });
    let sweeping = false;
    const sweep = async () => {
      if (sweeping) return;
      sweeping = true;
      try { const n = await refresher.sweep(); if (n.cleared + n.still + n.unknown) console.log(`re-checked flags: ${n.still} still hold, ${n.cleared} cleared, ${n.unknown} unreadable`); }
      catch (err) { console.error('sweep failed:', (err as Error).message); }
      sweeping = false;
    };
    setTimeout(sweep, 30_000);
    setInterval(sweep, 5 * 60_000);
  }
  const wallet = process.env.SOLANA_KEYPAIR_PATH;
  if (wallet) {
    let busy = false;
    setInterval(async () => {
      if (busy) return;
      busy = true;
      try { const a = await anchorOnce(check.store, wallet); if (a) console.log(`anchored batch ${a.batch}: ${a.signature}`); }
      catch (err) { console.error('anchor failed, will retry:', (err as Error).message); }
      busy = false;
    }, Number(process.env.ANCHOR_MINUTES || 10) * 60_000);
  }
}
