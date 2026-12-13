// Small persisted counters for the public stats strip.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export function createStats(path: string | null = 'data/stats.json') {
  const saved = path && existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
  const data: { since: string; checks: number; networkDeclines: number; networkMs: number[] } = saved ?? { since: new Date().toISOString(), checks: 0, networkDeclines: 0, networkMs: [] };
  const save = () => { if (path) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, JSON.stringify(data)); } };
  return {
    record(fromNetwork: boolean, ms: number) {
      data.checks++;
      if (fromNetwork) { data.networkDeclines++; data.networkMs = [...data.networkMs.slice(-99), Number(ms.toFixed(1))]; }
      try { save(); } catch (err) { console.error('stats not saved:', (err as Error).message); }
    },
    summary() {
      const sorted = [...data.networkMs].sort((a, b) => a - b);
      return { since: data.since, checks: data.checks, networkDeclines: data.networkDeclines, networkMedianMs: sorted.length ? sorted[Math.floor(sorted.length / 2)] : null };
    },
  };
}
