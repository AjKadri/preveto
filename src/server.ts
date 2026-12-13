import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { ATTRIBUTION, SERVICE_NAME } from './config.ts';
import { BadRequest, createChecker } from './check.ts';
import { handleRpc } from './mcp.ts';
import { collect } from './collect.ts';
import { FlagStore, publicFlag } from './flags.ts';
import { anchorOnce, readAnchors } from './anchor.ts';
import { startScanner } from './scanner.ts';
import { loadKey, publicKeyOf, verifyVerdict } from './sign.ts';

export function createApp(key = loadKey(), check = createChecker(key, collect, Date.now, new FlagStore())) {
  const send = (res: ServerResponse, status: number, body?: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  const readJson = async (req: IncomingMessage) => {
    let raw = '';
    for await (const chunk of req) { raw += chunk; if (raw.length > 64_000) throw new BadRequest('request too large'); }
    try { return JSON.parse(raw); } catch { throw new BadRequest('body must be JSON'); }
  };
  return createServer(async (req, res) => {
    try {
      const route = `${req.method} ${(req.url ?? '').split('?')[0]}`;
      if (route === 'GET /health') return send(res, 200, { ok: true, service: SERVICE_NAME });
      if (route === 'GET /pubkey') return send(res, 200, { alg: 'ed25519', publicKey: publicKeyOf(key) });
      if (route === 'POST /check') return send(res, 200, await check(await readJson(req)));
      if (route === 'POST /verify') return send(res, 200, { valid: verifyVerdict(await readJson(req), key), attribution: ATTRIBUTION });
      if (route === 'GET /flags') {
        const { events } = check.store;
        return send(res, 200, { active: check.store.active(Date.now()).map(f => ({ ...publicFlag(f), mint: f.mint, checks: f.checks })), totalRaised: events.filter(e => e.kind === 'flag').length, totalCleared: events.filter(e => e.kind === 'clear').length, attribution: ATTRIBUTION });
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
  const key = loadKey(), check = createChecker(key, collect, Date.now, new FlagStore());
  createApp(key, check).listen(port, '127.0.0.1', () => console.log(`${SERVICE_NAME} on http://127.0.0.1:${port}`));
  if (process.env.SCANNER === '1') startScanner(check.store, { callsPerMin: Number(process.env.SCAN_CALLS_PER_MIN || 15) });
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
