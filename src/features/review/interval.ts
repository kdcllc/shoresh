// Human-readable "when does this card come back" text for the review grade buttons.

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** One decimal at most, no trailing ".0" (1.5, 2). */
function oneDecimal(n: number): string {
  return String(Math.round(n * 10) / 10);
}

/**
 * How long from `from` until `dueAt`: `<n> min` under an hour, `<n> hr` under a day,
 * `<n> day(s)` under 30 days, `<n> mo` (days / 30, rounded) under 365 days, else `<n> yr`.
 */
export function formatInterval(from: Date, dueAt: string): string {
  const ms = Math.max(0, Date.parse(dueAt) - from.getTime());
  // Round first, then pick the unit, so a value just under a boundary carries over ("60 min" never shows).
  const minutes = Math.max(1, Math.round(ms / MINUTE_MS));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(ms / HOUR_MS);
  if (hours < 24) return `${hours} hr`;
  const days = Math.round(ms / DAY_MS);
  if (days < 30) return days === 1 ? '1 day' : `${days} days`;
  if (days < 365) return `${Math.round(days / 30)} mo`;
  return `${oneDecimal(days / 365)} yr`;
}
