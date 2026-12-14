import { describe, expect, it } from 'vitest';
import { formatInterval } from './interval';

const FROM = new Date('2026-03-01T12:00:00.000Z');
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

function after(ms: number): string {
  return formatInterval(FROM, new Date(FROM.getTime() + ms).toISOString());
}

describe('formatInterval', () => {
  it('uses minutes under an hour', () => {
    expect(after(10 * MIN)).toBe('10 min');
    expect(after(59 * MIN)).toBe('59 min');
  });

  it('switches to hours at 60 minutes', () => {
    expect(after(60 * MIN)).toBe('1 hr');
    expect(after(23 * HOUR)).toBe('23 hr');
  });

  it('switches to days at 24 hours, with a singular day', () => {
    expect(after(24 * HOUR)).toBe('1 day');
    expect(after(2 * DAY)).toBe('2 days');
    expect(after(29 * DAY)).toBe('29 days');
  });

  it('switches to months at 30 days', () => {
    expect(after(30 * DAY)).toBe('1 mo');
    expect(after(45 * DAY)).toBe('2 mo');
    expect(after(364 * DAY)).toBe('12 mo');
  });

  it('switches to years at 365 days, with at most one decimal', () => {
    expect(after(365 * DAY)).toBe('1 yr');
    expect(after(548 * DAY)).toBe('1.5 yr');
    expect(after(730 * DAY)).toBe('2 yr');
  });

  it('never goes below zero', () => {
    expect(after(-5 * MIN)).toBe('1 min');
  });

  it('carries over just under each boundary instead of printing 60 min, 24 hr or 30 days', () => {
    expect(after(59.6 * MIN)).toBe('1 hr');
    expect(after(23.6 * HOUR)).toBe('1 day');
    expect(after(29.6 * DAY)).toBe('1 mo');
    expect(after(364.6 * DAY)).toBe('1 yr');
  });
});
