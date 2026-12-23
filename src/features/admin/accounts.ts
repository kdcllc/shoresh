// The admin list as plain functions: totals, search, sort, paging and date text. No React, no network.
import { ApiError } from '../../data/apiClient';
import type { AdminAccount } from '../../domain/api';

export const PAGE_SIZE = 25;
const DAY_MS = 24 * 60 * 60 * 1000;

export type SortKey = 'newest' | 'oldest' | 'active' | 'inactive' | 'most' | 'fewest';

export const SORTS: ReadonlyArray<{ key: SortKey; label: string }> = [
  { key: 'newest', label: 'Newest first' },
  { key: 'oldest', label: 'Oldest first' },
  { key: 'active', label: 'Recently active' },
  { key: 'inactive', label: 'Least recently active' },
  { key: 'most', label: 'Most items' },
  { key: 'fewest', label: 'Fewest items' },
];

export const DEFAULT_SORT: SortKey = 'newest';

/** An unknown or missing value is the default. */
export function parseSort(value: string | null): SortKey {
  return SORTS.find((s) => s.key === value)?.key ?? DEFAULT_SORT;
}

/** The `?page=` value as a whole number of 1 or more; anything else is page 1. */
export function parsePage(value: string | null): number {
  if (value === null || !/^\d{1,9}$/.test(value)) return 1;
  return Math.max(1, Number(value));
}

export function pageCount(total: number): number {
  return Math.max(1, Math.ceil(total / PAGE_SIZE));
}

/** The nearest page that exists. */
export function clampPage(page: number, total: number): number {
  return Math.min(Math.max(1, page), pageCount(total));
}

export function pageOf<T>(items: readonly T[], page: number): T[] {
  const at = (clampPage(page, items.length) - 1) * PAGE_SIZE;
  return items.slice(at, at + PAGE_SIZE);
}

export interface Totals {
  accounts: number;
  new7: number;
  new30: number;
  active7: number;
}

const timeOf = (iso: string | null): number | null => {
  if (iso === null) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
};

const dayNumber = (day: string | null): number | null => (day !== null && /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T00:00:00Z`) / DAY_MS : null);

/**
 * The four totals, relative to `generatedAt`. "New" is joined after `generatedAt` minus 7 or 30 times
 * 24 hours (exactly that long ago is not new). "Active" is a last-active UTC day among the 7 days
 * ending on the day of `generatedAt`. Accounts being deleted are in none of them.
 */
export function totals(accounts: readonly AdminAccount[], generatedAt: string): Totals {
  const now = timeOf(generatedAt);
  const today = now === null ? null : Math.floor(now / DAY_MS);
  const result: Totals = { accounts: 0, new7: 0, new30: 0, active7: 0 };
  for (const account of accounts) {
    if (account.deleting) continue;
    result.accounts += 1;
    const joined = timeOf(account.joinedAt);
    if (now !== null && joined !== null) {
      if (joined > now - 7 * DAY_MS) result.new7 += 1;
      if (joined > now - 30 * DAY_MS) result.new30 += 1;
    }
    const active = dayNumber(account.lastActiveOn);
    if (today !== null && active !== null && active <= today && active > today - 7) result.active7 += 1;
  }
  return result;
}

/** Accounts whose email holds `query` (outer spaces and letter case ignored). An empty query keeps all. */
export function filterAccounts(accounts: readonly AdminAccount[], query: string): AdminAccount[] {
  const needle = query.trim().toLowerCase();
  return needle === '' ? [...accounts] : accounts.filter((a) => a.email.toLowerCase().includes(needle));
}

const byEmail = (a: AdminAccount, b: AdminAccount): number => {
  const x = a.email.toLowerCase();
  const y = b.email.toLowerCase();
  if (x !== y) return x < y ? -1 : 1;
  return a.accountId < b.accountId ? -1 : a.accountId > b.accountId ? 1 : 0;
};

/** Compares two optional numbers: unknown ones come last in either direction. */
function compareKnown(a: number | null, b: number | null, direction: 1 | -1): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a === b ? 0 : (a - b) * direction;
}

/** A new list in the chosen order. Unknown dates sort last in every order; ties are ordered by email. */
export function sortAccounts(accounts: readonly AdminAccount[], sort: SortKey): AdminAccount[] {
  const value = (a: AdminAccount): number | null => {
    switch (sort) {
      case 'newest':
      case 'oldest':
        return timeOf(a.joinedAt);
      case 'active':
      case 'inactive':
        return dayNumber(a.lastActiveOn);
      default:
        return a.items;
    }
  };
  const direction: 1 | -1 = sort === 'oldest' || sort === 'inactive' || sort === 'fewest' ? 1 : -1;
  return [...accounts].sort((a, b) => compareKnown(value(a), value(b), direction) || byEmail(a, b));
}

/** The column a sort orders by and which way, for `aria-sort`. */
export function sortColumn(sort: SortKey): { column: 'joined' | 'active' | 'items'; order: 'ascending' | 'descending' } {
  switch (sort) {
    case 'newest':
      return { column: 'joined', order: 'descending' };
    case 'oldest':
      return { column: 'joined', order: 'ascending' };
    case 'active':
      return { column: 'active', order: 'descending' };
    case 'inactive':
      return { column: 'active', order: 'ascending' };
    case 'most':
      return { column: 'items', order: 'descending' };
    default:
      return { column: 'items', order: 'ascending' };
  }
}

// --- text ---

export function formatCount(n: number): string {
  return new Intl.NumberFormat().format(n);
}

/** A moment, in the reader's locale and time zone. Unknown or unreadable: null. */
export function formatMoment(iso: string | null, style: 'date' | 'datetime'): string | null {
  const t = timeOf(iso);
  if (t === null) return null;
  const options: Intl.DateTimeFormatOptions = style === 'date' ? { dateStyle: 'medium' } : { dateStyle: 'medium', timeStyle: 'short' };
  return new Intl.DateTimeFormat(undefined, options).format(new Date(t));
}

/** A UTC day (YYYY-MM-DD) is one calendar day for everyone: it is shown as that day in every time zone. */
export function formatDay(day: string | null): string | null {
  const n = dayNumber(day);
  if (n === null) return null;
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(n * DAY_MS));
}

/**
 * "3 of 120 accounts" while searching, "120 accounts" otherwise, "1 account". Without a search, accounts
 * being deleted are named: "63 accounts, 1 being deleted" (the Accounts total leaves them out).
 */
export function resultText(shown: number, all: number, searching: boolean, deleting = 0): string {
  const noun = (n: number) => `${formatCount(n)} ${n === 1 ? 'account' : 'accounts'}`;
  if (searching) return `${formatCount(shown)} of ${noun(all)}`;
  return deleting > 0 ? `${noun(all)}, ${formatCount(deleting)} being deleted` : noun(all);
}

// --- errors ---

export type ErrorKind = 'offline' | 'signed-out' | 'forbidden' | 'not-found' | 'other';

/** What an admin call failed with, from the API's own error code. */
export function errorKind(error: unknown): ErrorKind {
  if (!(error instanceof ApiError)) return 'other';
  if (error.code === 'offline') return 'offline';
  if (error.code === 'signed-out' || error.status === 401) return 'signed-out';
  if (error.code === 'forbidden') return 'forbidden';
  if (error.code === 'not-found') return 'not-found';
  return 'other';
}
