// Signed verdicts kept by id, so each one has a link that can be checked later.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SignedVerdict } from './types.ts';

export const VERDICT_ID = /^[A-Za-z0-9_-]{8,32}$/;

export function createVerdictStore(dir: string | null = null) {
  const memory = new Map<string, SignedVerdict>();
  return {
    save(v: SignedVerdict) {
      try {
        if (!dir) memory.set(v.id, v);
        else { mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, `${v.id}.json`), JSON.stringify(v), { flag: 'wx' }); }
      } catch (err) { console.error('verdict not saved:', (err as Error).message); }
    },
    get(id: string): SignedVerdict | null {
      if (!VERDICT_ID.test(id)) return null;
      if (!dir) return memory.get(id) ?? null;
      const path = join(dir, `${id}.json`);
      return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
    },
  };
}
