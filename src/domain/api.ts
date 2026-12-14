// Shared shapes of the accounts and sync API, used by the client and the Functions app.
// Types and constants only: no runtime code.

export type SyncTable = 'learners' | 'words' | 'reviews' | 'stories';
/** One changed row. `row` is null for a deletion. `changedAt` is an ISO 8601 UTC time. */
export interface SyncChange { table: SyncTable; id: string; changedAt: string; row: unknown | null }
export interface AccountInfo { accountId: string; email: string; sessionEndsAt: string }
export interface PushResult { seq: number; rejected: Array<{ table: SyncTable; id: string; reason: 'too-large' | 'invalid' | 'quota' }> }
export interface PullPage { changes: SyncChange[]; seq: number; next?: string }
export interface PealimEntry { hebrew: string; transliteration: string; root: string; partOfSpeech: string; meaning: string }
export interface PealimResult { word: string; matches: PealimEntry[]; others: PealimEntry[] }
export type ApiErrorCode = 'offline' | 'bad-request' | 'forbidden' | 'signed-out' | 'wrong-code' | 'code-expired' | 'too-many' | 'too-large' | 'mail-failed' | 'pealim-refused' | 'pealim-failed' | 'not-configured' | 'not-found' | 'server-error';
export const CODE_LENGTH = 6;
export const MAX_PUSH_CHANGES = 99;
export const MAX_PUSH_BYTES = 2_000_000;
