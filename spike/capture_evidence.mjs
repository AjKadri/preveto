// Saves exact requests and responses for possible CoinGecko bug reports. Nothing is sent anywhere else.
import { writeFileSync } from 'node:fs';
const H = { 'x-cg-pro-api-key': process.env.COINGECKO_API_KEY };
const SOL = 'So11111111111111111111111111111111111111112', BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263';
const base = 'https://pro-api.coingecko.com/api/v3';
let out = `# CoinGecko observations (local notes, not sent)\n\nHeader on every request: x-cg-pro-api-key (redacted).\n`;
async function save(title, path, pick = b => b) {
  await new Promise(r => setTimeout(r, 300));
  const at = new Date().toISOString(); const r = await fetch(base + path, { headers: H }); const b = await r.json();
  out += `\n## ${title}\n\n- Time: ${at}\n- Request: GET ${base + path}\n- Status: ${r.status}\n\n\`\`\`json\n${JSON.stringify(pick(b), null, 1)}\n\`\`\`\n`;
  return b;
}
await save('1a. On-chain SOL price', `/onchain/simple/networks/solana/token_price/${SOL}?include_inactive_source=true`);
const slim = b => (b.data || []).slice(0, 4).map(p => ({ address: p.attributes.address, name: p.attributes.name, reserve_in_usd: p.attributes.reserve_in_usd, token_price_usd: p.attributes.token_price_usd, pool_created_at: p.attributes.pool_created_at, volume_usd_h24: p.attributes.volume_usd?.h24 }));
const pools = await save('1b. Top pools for SOL (first 4, trimmed fields): compare token_price_usd with 1a', `/onchain/networks/solana/tokens/${SOL}/pools`, slim);
const fake = pools.data.find(p => p.attributes.name.startsWith('MONERO'));
if (fake) await save('1c. Latest trade in that MONERO / SOL pool (compare time with last_trade_timestamp in 1a)', `/onchain/networks/solana/pools/${fake.attributes.address}/trades`, b => b.data?.slice(0, 1));
await save('1d. Aggregated coin price for comparison', '/simple/price?ids=solana&vs_currencies=usd&include_last_updated_at=true');
await save('2. is_honeypot "unknown" (BONK; also "unknown" on all 200 tokens of the 13 Dec scan)', `/onchain/networks/solana/tokens/${BONK}/info`, b => ({ address: b.data.attributes.address, is_honeypot: b.data.attributes.is_honeypot }));
await save('3. pool_created_at of 1 May 2026 (BONK pools)', `/onchain/networks/solana/tokens/${BONK}/pools`, slim);
writeFileSync('NOTES-coingecko.md', out);
console.log(out.slice(0, 2600));
