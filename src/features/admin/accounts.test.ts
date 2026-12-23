import { afterEach, describe, expect, it } from 'vitest';
import type { AdminAccount } from '../../domain/api';
import {
  clampPage,
  filterAccounts,
  formatCount,
  formatDay,
  pageCount,
  pageOf,
  PAGE_SIZE,
  parsePage,
  parseSort,
  resultText,
  sortAccounts,
  sortColumn,
  totals,
} from './accounts';

const NOW = '2026-12-20T12:00:00.000Z';
const HOUR = 60 * 60 * 1000;

function account(id: string, over: Partial<AdminAccount> = {}): AdminAccount {
  return { accountId: id, email: `${id}@example.com`, joinedAt: null, lastActiveOn: null, items: 0, sessions: 0, deleting: false, ...over };
}

const ago = (ms: number) => new Date(Date.parse(NOW) - ms).toISOString();
const emails = (list: AdminAccount[]) => list.map((a) => a.email.split('@')[0]);

describe('totals', () => {
  it('counts "new" strictly inside 7 and 30 times 24 hours', () => {
    const list = [
      account('at7', { joinedAt: ago(7 * 24 * HOUR) }),
      account('in7', { joinedAt: ago(7 * 24 * HOUR - 1) }),
      account('at30', { joinedAt: ago(30 * 24 * HOUR) }),
      account('in30', { joinedAt: ago(30 * 24 * HOUR - 1) }),
      account('unknown'),
    ];
    expect(totals(list, NOW)).toStrictEqual({ accounts: 5, new7: 1, new30: 3, active7: 0 });
  });

  it('counts "active" for the 7 UTC days ending on the day of generatedAt', () => {
    const list = [
      account('today', { lastActiveOn: '2026-12-20' }),
      account('sixBack', { lastActiveOn: '2026-12-14' }),
      account('sevenBack', { lastActiveOn: '2026-12-13' }),
      account('tomorrow', { lastActiveOn: '2026-12-21' }),
      account('none'),
    ];
    // The day of generatedAt is a UTC day even when the clock time is late.
    expect(totals(list, '2026-12-20T23:59:59.999Z').active7).toBe(2);
    expect(totals(list, '2026-12-20T00:00:00.000Z').active7).toBe(2);
    // One day earlier the window is the 13th to the 19th: the two older days count, the later ones do not.
    expect(totals(list, '2026-12-19T12:00:00.000Z').active7).toBe(2);
  });

  it('leaves accounts being deleted out of every total', () => {
    const list = [
      account('a', { joinedAt: ago(HOUR), lastActiveOn: '2026-12-20' }),
      account('gone', { joinedAt: ago(HOUR), lastActiveOn: '2026-12-20', deleting: true }),
    ];
    expect(totals(list, NOW)).toStrictEqual({ accounts: 1, new7: 1, new30: 1, active7: 1 });
  });

  it('counts nothing as new or active when generatedAt cannot be read', () => {
    const list = [account('a', { joinedAt: ago(HOUR), lastActiveOn: '2026-12-20' })];
    expect(totals(list, 'nonsense')).toStrictEqual({ accounts: 1, new7: 0, new30: 0, active7: 0 });
  });
});

describe('sorting', () => {
  const list = [
    account('b', { joinedAt: '2026-01-02T00:00:00Z', lastActiveOn: '2026-12-01', items: 5 }),
    account('a', { joinedAt: '2026-01-02T00:00:00Z', lastActiveOn: '2026-12-01', items: 5 }),
    account('old', { joinedAt: '2025-01-01T00:00:00Z', lastActiveOn: '2026-11-01', items: 9 }),
    account('none'),
    account('new', { joinedAt: '2026-06-01T00:00:00Z', lastActiveOn: '2026-12-10', items: 1 }),
  ];

  it('orders each choice, unknowns last and ties by email', () => {
    expect(emails(sortAccounts(list, 'newest'))).toEqual(['new', 'a', 'b', 'old', 'none']);
    expect(emails(sortAccounts(list, 'oldest'))).toEqual(['old', 'a', 'b', 'new', 'none']);
    expect(emails(sortAccounts(list, 'active'))).toEqual(['new', 'a', 'b', 'old', 'none']);
    expect(emails(sortAccounts(list, 'inactive'))).toEqual(['old', 'a', 'b', 'new', 'none']);
    expect(emails(sortAccounts(list, 'most'))).toEqual(['old', 'a', 'b', 'new', 'none']);
    expect(emails(sortAccounts(list, 'fewest'))).toEqual(['none', 'new', 'a', 'b', 'old']);
  });

  it('does not change the list it is given', () => {
    const copy = [...list];
    sortAccounts(list, 'oldest');
    expect(list).toStrictEqual(copy);
  });

  it('orders ties by email regardless of letter case', () => {
    const tied = [account('x', { email: 'Zed@example.com' }), account('y', { email: 'amy@example.com' })];
    expect(sortAccounts(tied, 'newest').map((a) => a.email)).toEqual(['amy@example.com', 'Zed@example.com']);
  });

  it('names the sorted column and its direction', () => {
    expect(sortColumn('newest')).toStrictEqual({ column: 'joined', order: 'descending' });
    expect(sortColumn('oldest')).toStrictEqual({ column: 'joined', order: 'ascending' });
    expect(sortColumn('active')).toStrictEqual({ column: 'active', order: 'descending' });
    expect(sortColumn('fewest')).toStrictEqual({ column: 'items', order: 'ascending' });
  });
});

describe('search', () => {
  const list = [account('Ann'), account('bob'), account('joanna')];
  it('matches any part of the email, ignoring case and outer spaces', () => {
    expect(emails(filterAccounts(list, '  ANN '))).toEqual(['Ann', 'joanna']);
    expect(emails(filterAccounts(list, 'example.com'))).toHaveLength(3);
    expect(filterAccounts(list, 'zzz')).toStrictEqual([]);
  });
  it('keeps everyone for an empty or blank query', () => {
    expect(filterAccounts(list, '')).toHaveLength(3);
    expect(filterAccounts(list, '   ')).toHaveLength(3);
  });
  it('does not match inner spaces away', () => {
    expect(filterAccounts(list, 'a n')).toStrictEqual([]);
  });
});

describe('paging', () => {
  const many = Array.from({ length: 60 }, (_, i) => i);
  it('has 25 per page and clamps to the nearest page', () => {
    expect(PAGE_SIZE).toBe(25);
    expect(pageCount(0)).toBe(1);
    expect(pageCount(25)).toBe(1);
    expect(pageCount(26)).toBe(2);
    expect(clampPage(0, 60)).toBe(1);
    expect(clampPage(3, 60)).toBe(3);
    expect(clampPage(4, 60)).toBe(3);
    expect(pageOf(many, 3)).toHaveLength(10);
    expect(pageOf(many, 99)[0]).toBe(50);
    expect(pageOf(many, 2)[0]).toBe(25);
  });
  it('reads ?page= and ?sort= with defaults for anything unknown', () => {
    expect(parsePage(null)).toBe(1);
    expect(parsePage('x')).toBe(1);
    expect(parsePage('-2')).toBe(1);
    expect(parsePage('1.5')).toBe(1);
    expect(parsePage('0')).toBe(1);
    expect(parsePage('7')).toBe(7);
    expect(parseSort(null)).toBe('newest');
    expect(parseSort('bogus')).toBe('newest');
    expect(parseSort('fewest')).toBe('fewest');
  });
});

describe('text', () => {
  it('gives the result line', () => {
    expect(resultText(120, 120, false)).toBe('120 accounts');
    expect(resultText(1, 1, false)).toBe('1 account');
    expect(resultText(3, 120, true)).toBe('3 of 120 accounts');
    expect(resultText(1, 1, true)).toBe('1 of 1 account');
    expect(resultText(63, 63, false, 1)).toBe('63 accounts, 1 being deleted');
    expect(resultText(1, 1, false, 1)).toBe('1 account, 1 being deleted');
    expect(resultText(63, 63, false, 2)).toBe('63 accounts, 2 being deleted');
    expect(resultText(3, 120, true, 1)).toBe('3 of 120 accounts');
    expect(formatCount(1200)).toBe(new Intl.NumberFormat().format(1200));
  });

  describe('a UTC day', () => {
    const original = process.env.TZ;
    afterEach(() => {
      if (original === undefined) delete process.env.TZ;
      else process.env.TZ = original;
    });

    it('is the same calendar day in Los Angeles and in Jerusalem', () => {
      const instant = new Date('2026-12-20T00:00:00Z');
      process.env.TZ = 'America/Los_Angeles';
      const la = formatDay('2026-12-20');
      // The zone really applies: the same instant is the 19th there.
      expect(instant.getDate()).toBe(19);
      process.env.TZ = 'Asia/Jerusalem';
      const jerusalem = formatDay('2026-12-20');
      expect(instant.getDate()).toBe(20);
      expect(la).toBe(jerusalem);
      expect(la).toBe(new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(instant));
      expect(la).toContain('20');
    });

    it('is null when unknown or unreadable', () => {
      expect(formatDay(null)).toBeNull();
      expect(formatDay('soon')).toBeNull();
    });
  });
});
