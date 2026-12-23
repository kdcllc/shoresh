// Ports the Functions depend on: table storage, mail and the clock. Real adapters and the in-memory test store implement them.

export interface Entity { partition: string; row: string; etag?: string; [property: string]: string | number | boolean | undefined }
export type TableName = 'accounts' | 'codes' | 'sessions' | 'limits' | 'items';
export type WriteOp = { kind: 'insert' | 'replace' | 'upsert' | 'delete'; entity: Entity };
export class ConflictError extends Error {}
export interface TableStore {
  get(table: TableName, partition: string, row: string): Promise<Entity | undefined>;
  /** insert fails when the row exists; replace and delete fail when etag is given and differs: ConflictError. */
  write(table: TableName, op: WriteOp): Promise<void>;
  /** At most 100 operations in one partition, all or nothing. */
  transact(table: TableName, ops: WriteOp[]): Promise<void>;
  /** Rows of one partition, optionally only those whose numeric `seq` is above `seqAbove`, at most `limit` (default 500). `select` names the properties to return besides `partition` and `row` (absent: all); with it `etag` may be missing, so callers must not rely on it. */
  query(table: TableName, partition: string, options?: { seqAbove?: number; limit?: number; next?: string; select?: readonly string[] }): Promise<{ entities: Entity[]; next?: string }>;
}
export interface Mailer { sendCode(to: string, code: string): Promise<'sent' | 'busy' | 'failed'> }
/** `adminEmails`: lower-case addresses of the admins; absent means nobody is an admin. */
export interface Deps { store: TableStore; mailer: Mailer; now(): Date; baseUrl: string; fetch: typeof fetch; adminEmails?: ReadonlySet<string> }
