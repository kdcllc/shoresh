import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setBusy } from './busy';
import {
  APP_BUILD,
  APP_VERSION,
  CHECK_INTERVAL_MS,
  CHECK_THROTTLE_MS,
  UPDATED_KEY,
  VERSION_TEXT,
  consumeUpdated,
  createAppUpdater,
  type UpdateEnv,
} from './appUpdate';

class FakeContainer extends EventTarget {
  controller: object | null;
  update = vi.fn(() => Promise.resolve());
  registration: { update: () => Promise<void>; installing: object | null; waiting: object | null } | undefined;
  register = vi.fn(() => Promise.resolve(this.registration));
  getRegistration = vi.fn(() => Promise.resolve(this.registration));

  constructor(controller: object | null = {}) {
    super();
    this.controller = controller;
    this.registration = { update: this.update, installing: null, waiting: null };
  }
}

function makeEnv(container: FakeContainer | undefined, over: Partial<UpdateEnv> = {}) {
  const store = new Map<string, string>();
  const reload = vi.fn();
  const env: UpdateEnv = {
    container: container as unknown as ServiceWorkerContainer | undefined,
    production: true,
    reload,
    isOnline: () => true,
    storage: {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
      removeItem: (k) => void store.delete(k),
    },
    ...over,
  };
  return { env, reload, store };
}

async function flush() {
  await vi.advanceTimersByTimeAsync(0);
}

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

const stops: Array<() => void> = [];
function run(container: FakeContainer | undefined, over: Partial<UpdateEnv> = {}) {
  const made = makeEnv(container, over);
  const updater = createAppUpdater(made.env);
  stops.push(updater.start());
  return { ...made, updater };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  while (stops.length > 0) stops.pop()?.();
  setBusy('x', false);
  setBusy('y', false);
  Reflect.deleteProperty(document, 'visibilityState');
  vi.useRealTimers();
});

describe('the version', () => {
  it('names the version and the build', () => {
    expect(VERSION_TEXT).toBe(`Version ${APP_VERSION} (${APP_BUILD})`);
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });
});

describe('registering', () => {
  it('registers /sw.js itself in a production build, once', async () => {
    const c = new FakeContainer();
    run(c);
    await flush();
    expect(c.register).toHaveBeenCalledTimes(1);
    expect(c.register).toHaveBeenCalledWith('/sw.js');
  });

  it('registers nothing outside production', async () => {
    const c = new FakeContainer();
    run(c, { production: false });
    await flush();
    expect(c.register).not.toHaveBeenCalled();
  });

  it('does nothing and fails nothing in a browser without service workers', async () => {
    const { updater, reload } = run(undefined);
    expect(updater.supported).toBe(false);
    await expect(updater.check()).resolves.toBe('latest');
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS * 2);
    expect(reload).not.toHaveBeenCalled();
  });

  it('survives a registration that fails', async () => {
    const c = new FakeContainer();
    c.register.mockRejectedValueOnce(new Error('blocked'));
    expect(() => run(c)).not.toThrow();
    await flush();
  });
});

describe('looking for a new version', () => {
  it('asks at start', async () => {
    const c = new FakeContainer();
    run(c);
    await flush();
    expect(c.update).toHaveBeenCalledTimes(1);
  });

  it('asks again when the app becomes visible, at most once every 10 minutes', async () => {
    const c = new FakeContainer();
    run(c);
    await flush();
    c.update.mockClear();

    setVisibility('visible');
    await flush();
    expect(c.update).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS - 1000);
    setVisibility('visible');
    await flush();
    expect(c.update).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1000);
    setVisibility('hidden');
    await flush();
    expect(c.update).not.toHaveBeenCalled();
    setVisibility('visible');
    await flush();
    expect(c.update).toHaveBeenCalledTimes(1);

    setVisibility('visible');
    await flush();
    expect(c.update).toHaveBeenCalledTimes(1);
  });

  it('asks when the device comes online, under the same limit', async () => {
    const c = new FakeContainer();
    run(c);
    await flush();
    c.update.mockClear();

    window.dispatchEvent(new Event('online'));
    await flush();
    expect(c.update).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(CHECK_THROTTLE_MS);
    window.dispatchEvent(new Event('online'));
    await flush();
    expect(c.update).toHaveBeenCalledTimes(1);
  });

  it('asks every hour while the app is open', async () => {
    const c = new FakeContainer();
    run(c);
    await flush();
    c.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS * 3);
    expect(c.update).toHaveBeenCalledTimes(3);
  });

  it('stops asking once stopped', async () => {
    const c = new FakeContainer();
    const { env } = makeEnv(c);
    const stop = createAppUpdater(env).start();
    await flush();
    stop();
    c.update.mockClear();
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS * 2);
    setVisibility('visible');
    await flush();
    expect(c.update).not.toHaveBeenCalled();
  });
});

describe('check', () => {
  it('says the latest version is running', async () => {
    const c = new FakeContainer();
    const { updater } = run(c);
    await expect(updater.check()).resolves.toBe('latest');
  });

  it('says it is updating when a new worker is installing or waiting', async () => {
    const c = new FakeContainer();
    const { updater } = run(c);
    c.registration!.installing = {};
    await expect(updater.check()).resolves.toBe('updating');
    c.registration!.installing = null;
    c.registration!.waiting = {};
    await expect(updater.check()).resolves.toBe('updating');
  });

  it('says offline when the device has no connection, without asking the browser', async () => {
    const c = new FakeContainer();
    const { updater } = run(c, { isOnline: () => false });
    c.update.mockClear();
    await expect(updater.check()).resolves.toBe('offline');
    expect(c.update).not.toHaveBeenCalled();
  });

  it('says offline when the script cannot be fetched', async () => {
    const c = new FakeContainer();
    const { updater } = run(c);
    c.update.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(updater.check()).resolves.toBe('offline');
  });

  it('says latest when no worker is registered (development)', async () => {
    const c = new FakeContainer();
    c.registration = undefined;
    const { updater } = run(c, { production: false });
    await expect(updater.check()).resolves.toBe('latest');
  });
});

describe('a new release taking control', () => {
  it('reloads the page once, straight away when nothing is in progress, and remembers it for the message', async () => {
    const c = new FakeContainer();
    const { reload, store } = run(c);
    await flush();
    c.dispatchEvent(new Event('controllerchange'));
    expect(reload).not.toHaveBeenCalled();
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(store.get(UPDATED_KEY)).toBe('1');

    c.dispatchEvent(new Event('controllerchange'));
    c.dispatchEvent(new Event('controllerchange'));
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('never reloads for the very first install, but does for the release after it', async () => {
    const c = new FakeContainer(null);
    const { reload } = run(c);
    await flush();
    c.controller = {};
    c.dispatchEvent(new Event('controllerchange')); // the first worker claims the page
    await flush();
    expect(reload).not.toHaveBeenCalled();

    c.dispatchEvent(new Event('controllerchange')); // a later release
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('waits until the learner is done, then reloads once', async () => {
    const c = new FakeContainer();
    const { reload } = run(c);
    await flush();
    setBusy('x', true);
    setBusy('y', true);
    c.dispatchEvent(new Event('controllerchange'));
    await flush();
    expect(reload).not.toHaveBeenCalled();

    setBusy('x', false);
    await flush();
    expect(reload).not.toHaveBeenCalled();
    setBusy('y', false);
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload after it was stopped', async () => {
    const c = new FakeContainer();
    const { env, reload } = makeEnv(c);
    const stop = createAppUpdater(env).start();
    await flush();
    setBusy('x', true);
    c.dispatchEvent(new Event('controllerchange'));
    stop();
    setBusy('x', false);
    await flush();
    expect(reload).not.toHaveBeenCalled();
  });

  it('still reloads when the page cannot remember the update', async () => {
    const c = new FakeContainer();
    const { reload } = run(c, {
      storage: {
        getItem: () => null,
        setItem: () => {
          throw new Error('full');
        },
        removeItem: () => undefined,
      },
    });
    await flush();
    c.dispatchEvent(new Event('controllerchange'));
    await flush();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('the message after an update', () => {
  it('is given once', () => {
    const { env } = makeEnv(undefined);
    expect(consumeUpdated(env.storage)).toBe(false);
    env.storage?.setItem(UPDATED_KEY, '1');
    expect(consumeUpdated(env.storage)).toBe(true);
    expect(consumeUpdated(env.storage)).toBe(false);
  });
});
