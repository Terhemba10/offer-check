/** Sliding-window limiter held in memory (the app runs as a single instance). */
export function createLimiter(max: number, windowMs: number, now = Date.now) {
  const hits = new Map<string, number[]>();
  return (key: string): boolean => {
    const t = now();
    const recent = (hits.get(key) ?? []).filter((h) => t - h < windowMs);
    if (recent.length >= max) {
      hits.set(key, recent);
      return false;
    }
    recent.push(t);
    hits.set(key, recent);
    if (hits.size > 10_000) {
      for (const [k, v] of hits) if (v.every((h) => t - h >= windowMs)) hits.delete(k);
    }
    return true;
  };
}
