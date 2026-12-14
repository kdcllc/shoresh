// Fixed-window rate limits, one row per key in the `limits` table. Concurrent calls are safe: every change is an etag write.
import { createHash } from 'node:crypto';
import { ConflictError, type Deps } from './ports';

export const LIMITS_PARTITION = 'limit';
export const MAX_LIMIT_ATTEMPTS = 6;

export const MAX_PAUSE_MS = 50;
/** Replaceable so that tests never really wait. */
export const pauses = { wait: (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)) };

export type TakeResult = { ok: true } | { ok: false; retryAfterSeconds: number };

/** SHA-256 of a key, so that an email or a network address is never stored in clear. */
export function hashKey(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Counts one use of `key`. Refuses once `max` uses were counted in the current window of `windowSeconds`. */
export async function take(deps: Deps, key: string, max: number, windowSeconds: number): Promise<TakeResult> {
  const row = hashKey(key);
  for (let attempt = 0; attempt < MAX_LIMIT_ATTEMPTS; attempt += 1) {
    const now = deps.now().getTime();
    const current = await deps.store.get('limits', LIMITS_PARTITION, row);
    const start = typeof current?.windowStart === 'number' ? current.windowStart : undefined;
    const count = typeof current?.count === 'number' ? current.count : 0;
    const windowOpen = start !== undefined && now < start + windowSeconds * 1000 && now >= start;
    try {
      if (!current) {
        await deps.store.write('limits', { kind: 'insert', entity: { partition: LIMITS_PARTITION, row, windowStart: now, count: 1 } });
        return { ok: true };
      }
      if (!windowOpen) {
        await deps.store.write('limits', { kind: 'replace', entity: { partition: LIMITS_PARTITION, row, windowStart: now, count: 1, ...(current.etag !== undefined ? { etag: current.etag } : {}) } });
        return { ok: true };
      }
      if (count >= max) return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil(((start ?? now) + windowSeconds * 1000 - now) / 1000)) };
      await deps.store.write('limits', { kind: 'replace', entity: { partition: LIMITS_PARTITION, row, windowStart: start ?? now, count: count + 1, ...(current.etag !== undefined ? { etag: current.etag } : {}) } });
      return { ok: true };
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
    // A short random pause that grows a little with each retry, so that colliding callers drift apart.
    if (attempt < MAX_LIMIT_ATTEMPTS - 1) await pauses.wait(Math.random() * Math.min(MAX_PAUSE_MS, 10 * (attempt + 1)));
  }
  return { ok: false, retryAfterSeconds: 1 };
}
