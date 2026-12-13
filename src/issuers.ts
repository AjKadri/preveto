import { readFileSync } from 'node:fs';
const { mints } = JSON.parse(readFileSync(new URL('./issuers.json', import.meta.url), 'utf8'));
export const issuerOf = (mint: string): string | null => (Object.hasOwn(mints, mint) ? mints[mint].issuer : null);
