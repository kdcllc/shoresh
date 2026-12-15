import { beforeEach, describe, expect, it, vi } from 'vitest';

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

import { CLARITY_PROJECT_ID, startClarity, type ClarityEnv } from './clarity';

function env(over: Partial<ClarityEnv> = {}): ClarityEnv & { replaced: [unknown, string][] } {
  const replaced: [unknown, string][] = [];
  return {
    production: true,
    hostname: 'shoresh.moedim.dev',
    href: 'https://shoresh.moedim.dev/words',
    state: null,
    replaceState: (s, u) => replaced.push([s, u]),
    replaced,
    ...over,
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
});
