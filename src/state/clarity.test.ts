import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const failing = vi.hoisted(() => ({ on: false }));
const init = vi.hoisted(() => vi.fn());
vi.mock('@microsoft/clarity', () => ({
  default: {
    init: (id: string) => {
      init(id);
      if (failing.on) throw new Error('blocked');
    },
  },
}));

import { ADMIN_TAB_KEY, CLARITY_PROJECT_ID, startClarity, type ClarityEnv } from './clarity';

function env(over: Partial<ClarityEnv> = {}): ClarityEnv & { replaced: [unknown, string][] } {
  const replaced: [unknown, string][] = [];
  const storage = memoryStorage();
  return {
    production: true,
    hostname: 'shoresh.moedim.dev',
    href: 'https://shoresh.moedim.dev/words',
    state: null,
    replaceState: (s, u) => replaced.push([s, u]),
    storage: () => storage,
    replaced,
    ...over,
  };
}

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  };
}

beforeEach(() => {
  init.mockReset();
  failing.on = false;
});

describe('startClarity', () => {
  it('starts once with the project id in production on a public host', () => {
    startClarity(env());
    expect(init).toHaveBeenCalledTimes(1);
    expect(init).toHaveBeenCalledWith(CLARITY_PROJECT_ID);
    expect(CLARITY_PROJECT_ID).toBe('ztlrflatwe');
  });

  it.each(['localhost', '127.0.0.1', '[::1]'])('sends nothing on %s', (hostname) => {
    startClarity(env({ hostname }));
    expect(init).not.toHaveBeenCalled();
  });

  it('sends nothing outside a production build', () => {
    startClarity(env({ production: false }));
    expect(init).not.toHaveBeenCalled();
  });

  it('swallows an exception from init', () => {
    failing.on = true;
    expect(() => startClarity(env())).not.toThrow();
    expect(init).toHaveBeenCalledTimes(1);
  });

  it('removes ?q= before init runs and keeps the other parameters, the hash and the state', () => {
    const order: string[] = [];
    init.mockImplementation(() => void order.push('init'));
    const e = env({ href: 'https://shoresh.moedim.dev/words?q=%D7%A9%D7%A8&tab=2#top', state: { k: 1 } });
    e.replaceState = (s, u) => order.push(`replace ${JSON.stringify(s)} ${u}`);
    startClarity(e);
    expect(order).toEqual(['replace {"k":1} /words?tab=2#top', 'init']);
  });

  it('removes ?q= on every path, also where nothing is recorded', () => {
    const e = env({ production: false, hostname: 'localhost', href: 'http://localhost/words?q=x' });
    startClarity(e);
    expect(e.replaced).toEqual([[null, '/words']]);
  });

  it('leaves an address without q alone', () => {
    const e = env({ href: 'https://shoresh.moedim.dev/words?tab=2#top' });
    startClarity(e);
    expect(e.replaced).toEqual([]);
  });

  it.each(['/admin', '/admin/', '/admin/accounts/x', '/Admin', '/admin?x=1', '/%61dmin', '/%41DMIN/accounts/x', '/admin/accounts/%ZZ'])('does not start on %s', (path) => {
    startClarity(env({ href: `https://shoresh.moedim.dev${path}` }));
    expect(init).not.toHaveBeenCalled();
  });

  it.each(['/', '/administer', '/words/admin'])('still starts on %s', (path) => {
    startClarity(env({ href: `https://shoresh.moedim.dev${path}` }));
    expect(init).toHaveBeenCalledTimes(1);
  });

  it('still drops ?q= on an admin path', () => {
    const e = env({ href: 'https://shoresh.moedim.dev/admin?q=x' });
    startClarity(e);
    expect(e.replaced).toEqual([[null, '/admin']]);
    expect(init).not.toHaveBeenCalled();
  });

  it('starts when the address cannot be read, as before', () => {
    startClarity(env({ href: 'not a url' }));
    expect(init).toHaveBeenCalledTimes(1);
  });
});

describe('startClarity in a tab that has opened an admin page', () => {
  const at = (path: string, storage: ReturnType<typeof memoryStorage>, over: Partial<ClarityEnv> = {}) =>
    env({ href: `https://shoresh.moedim.dev${path}`, storage: () => storage, ...over });

  it('records the admin load, with no address or account data', () => {
    const tab = memoryStorage();
    startClarity(at('/admin/accounts/a1', tab));
    expect([...tab.items]).toEqual([[ADMIN_TAB_KEY, '1']]);
  });

  it('does not start at another address once the record exists (reload, then Back)', () => {
    const tab = memoryStorage();
    tab.setItem(ADMIN_TAB_KEY, '1');
    startClarity(at('/words', tab));
    expect(init).not.toHaveBeenCalled();
  });

  it('carries over from the admin load to the next load in the same tab only', () => {
    const tab = memoryStorage();
    startClarity(at('/admin', tab));
    startClarity(at('/words', tab));
    expect(init).not.toHaveBeenCalled();
    startClarity(at('/words', memoryStorage()));
    expect(init).toHaveBeenCalledTimes(1);
  });

  it('leaves no record on a load elsewhere', () => {
    const tab = memoryStorage();
    startClarity(at('/words', tab));
    expect(init).toHaveBeenCalledTimes(1);
    expect(tab.items.size).toBe(0);
  });

  it.each([
    ['on localhost', { hostname: 'localhost' }],
    ['outside a production build', { production: false }],
  ])('leaves the record %s too', (_name, over) => {
    const tab = memoryStorage();
    startClarity(at('/admin', tab, over));
    expect(tab.items.get(ADMIN_TAB_KEY)).toBe('1');
  });

  const blocked = (): never => {
    throw new Error('SecurityError');
  };

  it.each<[string, ClarityEnv['storage']]>([
    ['reading the property throws', blocked],
    ['getItem and setItem throw', () => ({ getItem: blocked, setItem: blocked })],
    ['there is no sessionStorage', () => undefined],
  ])('when %s, throws nothing, stays off on /admin and starts elsewhere', (_name, storage) => {
    expect(() => startClarity(env({ href: 'https://shoresh.moedim.dev/admin', storage }))).not.toThrow();
    expect(init).not.toHaveBeenCalled();
    expect(() => startClarity(env({ storage }))).not.toThrow();
    expect(init).toHaveBeenCalledTimes(1);
  });

  describe('with the real page', () => {
    afterEach(() => {
      vi.restoreAllMocks();
      sessionStorage.clear();
      history.replaceState(null, '', '/');
    });

    it("records in the tab's sessionStorage", () => {
      history.replaceState(null, '', '/admin');
      startClarity();
      expect(sessionStorage.getItem(ADMIN_TAB_KEY)).toBe('1');
    });

    it('does not throw when reading window.sessionStorage throws', () => {
      const read = vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(blocked);
      history.replaceState(null, '', '/admin');
      expect(() => startClarity()).not.toThrow();
      expect(read).toHaveBeenCalled();
    });
  });
});
