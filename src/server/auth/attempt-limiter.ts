export type AttemptLimiter = {
  isLimited(key: string): boolean;
  record(key: string): void;
  clear(key: string): void;
};

type AttemptLimiterOptions = {
  windowMs: number;
  maxAttempts: number;
  maxKeys: number;
  sweepIntervalMs?: number;
  now?: () => number;
  onSweep?: () => void;
};

export function createAttemptLimiter({
  windowMs,
  maxAttempts,
  maxKeys,
  sweepIntervalMs = 1_000,
  now,
  onSweep
}: AttemptLimiterOptions): AttemptLimiter {
  const currentTime = now ?? (() => Date.now());
  const attemptsByKey = new Map<string, number[]>();
  let lastSweepMs: number | null = null;

  const pruneKey = (key: string, nowMs: number): number[] => {
    const existing = attemptsByKey.get(key);
    if (!existing) {
      return [];
    }
    const attempts = existing.filter((time) => nowMs - time < windowMs);
    if (attempts.length === 0) {
      attemptsByKey.delete(key);
    } else {
      attemptsByKey.set(key, attempts);
    }
    return attempts;
  };

  const sweepExpiredKeys = (nowMs: number): void => {
    for (const key of Array.from(attemptsByKey.keys())) {
      pruneKey(key, nowMs);
    }
    lastSweepMs = nowMs;
    onSweep?.();
  };

  const sweepIfDue = (nowMs: number): void => {
    if (attemptsByKey.size >= maxKeys
      && (lastSweepMs === null || nowMs - lastSweepMs >= sweepIntervalMs)) {
      sweepExpiredKeys(nowMs);
    }
  };

  return {
    isLimited(key: string): boolean {
      const nowMs = currentTime();
      const attempts = pruneKey(key, nowMs);
      if (attempts.length >= maxAttempts) {
        return true;
      }
      if (!attemptsByKey.has(key) && attemptsByKey.size >= maxKeys) {
        sweepIfDue(nowMs);
        return attemptsByKey.size >= maxKeys;
      }
      return false;
    },

    record(key: string): void {
      const nowMs = currentTime();
      const attempts = pruneKey(key, nowMs);
      if (!attemptsByKey.has(key)) {
        if (attemptsByKey.size >= maxKeys) {
          sweepIfDue(nowMs);
        }
        if (attemptsByKey.size >= maxKeys) {
          return;
        }
      }
      if (attempts.length < maxAttempts) {
        attempts.push(nowMs);
      }
      attemptsByKey.set(key, attempts);
    },

    clear(key: string): void {
      attemptsByKey.delete(key);
    }
  };
}
