import { afterEach, describe, expect, it, vi } from 'vitest';
import { isBusy, isBusyApart, setBusy, whenIdle } from './busy';

afterEach(() => {
  for (const key of ['a', 'b']) setBusy(key, false);
});

describe('busy', () => {
  it('asks whether anything is busy apart from one key', () => {
    expect(isBusyApart('a')).toBe(false);
    setBusy('a', true);
    expect(isBusy()).toBe(true);
    expect(isBusyApart('a')).toBe(false); // only itself
    expect(isBusyApart('b')).toBe(true);
    setBusy('b', true);
    expect(isBusyApart('a')).toBe(true);
    setBusy('b', false);
    expect(isBusyApart('a')).toBe(false);
  });

  it('tracks keys and is busy while any key is on', () => {
    expect(isBusy()).toBe(false);
    setBusy('a', true);
    setBusy('b', true);
    setBusy('a', false);
    expect(isBusy()).toBe(true);
    setBusy('b', false);
    expect(isBusy()).toBe(false);
  });

  it('runs the callback at once, but asynchronously, when nothing is busy', async () => {
    const callback = vi.fn();
    whenIdle(callback);
    expect(callback).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('waits for the last key to clear and then runs once', async () => {
    const callback = vi.fn();
    setBusy('a', true);
    setBusy('b', true);
    whenIdle(callback);
    await Promise.resolve();
    setBusy('a', false);
    await Promise.resolve();
    expect(callback).not.toHaveBeenCalled();
    setBusy('b', false);
    setBusy('b', false);
    await Promise.resolve();
    await Promise.resolve();
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('does not run a cancelled callback', async () => {
    const callback = vi.fn();
    setBusy('a', true);
    const cancel = whenIdle(callback);
    cancel();
    setBusy('a', false);
    await Promise.resolve();
    await Promise.resolve();
    expect(callback).not.toHaveBeenCalled();

    const second = vi.fn();
    const cancelSecond = whenIdle(second);
    cancelSecond();
    await Promise.resolve();
    expect(second).not.toHaveBeenCalled();
  });

  it('keeps waiting when it becomes busy again before the callback could run', async () => {
    const callback = vi.fn();
    setBusy('a', true);
    whenIdle(callback);
    setBusy('a', false);
    setBusy('b', true); // busy again in the same tick
    await Promise.resolve();
    await Promise.resolve();
    expect(callback).not.toHaveBeenCalled();
    setBusy('b', false);
    await Promise.resolve();
    await Promise.resolve();
    expect(callback).toHaveBeenCalledTimes(1);
  });
});
