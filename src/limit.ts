// Protects the upstream quota once the service is public.
export function createLimiter({ perMinute = 30, perDay = 5_000 } = {}, clock = Date.now) {
  const hits = new Map<string, number[]>();
  let day = 0, today = 0;
  return (who: string): 'ok' | 'too_fast' | 'daily_limit' => {
    const now = clock(), d = Math.floor(now / 86_400_000);
    if (d !== day) { day = d; today = 0; hits.clear(); }
    const recent = (hits.get(who) ?? []).filter(t => now - t < 60_000);
    if (recent.length >= perMinute) return 'too_fast';
    if (today >= perDay) return 'daily_limit';
    recent.push(now); hits.set(who, recent); today++;
    return 'ok';
  };
}
