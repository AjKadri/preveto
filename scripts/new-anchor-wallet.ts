// Run this yourself. Creates the wallet that pays memo fees. Fund it with a little SOL only.
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { base58 } from '../src/solana.ts';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const seed = privateKey.export({ type: 'pkcs8', format: 'der' }).subarray(-32);
const pub = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32);
mkdirSync('data', { recursive: true });
writeFileSync('data/anchor-wallet.json', JSON.stringify([...seed, ...pub]), { mode: 0o600, flag: 'wx' }); // never overwrites
console.log(`Address: ${base58(pub)}\nAdd to .env: SOLANA_KEYPAIR_PATH=data/anchor-wallet.json`);
