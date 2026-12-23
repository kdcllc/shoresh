// In-memory TableStore for tests only: mirrors Azure Tables semantics (etags, entity group transactions, paging).
// Never imported by a function.
import { ConflictError, type Entity, type TableName, type TableStore, type WriteOp } from './ports';

const MAX_TRANSACTION_OPS = 100;
const DEFAULT_LIMIT = 500;

type Tables = Map<TableName, Map<string, Map<string, Entity>>>;

function clean(entity: Entity): Entity {
  const copy: Entity = { partition: entity.partition, row: entity.row };
  for (const [key, value] of Object.entries(entity)) if (value !== undefined) copy[key] = value;
  return copy;
}

export class MemoryStore implements TableStore {
  private tables: Tables = new Map();
  private counter = 0;

  private partitionOf(table: TableName, partition: string, tables: Tables = this.tables): Map<string, Entity> {
    let rows = tables.get(table);
    if (!rows) tables.set(table, (rows = new Map()));
    let part = rows.get(partition);
    if (!part) rows.set(partition, (part = new Map()));
    return part;
  }

  private nextEtag(): string {
    this.counter += 1;
    return `W/"${this.counter}"`;
  }

  /** Applies one operation to the given tables; throws ConflictError and leaves them as they were for that operation. */
  private apply(tables: Tables, table: TableName, op: WriteOp): void {
    const { partition, row, etag } = op.entity;
    const part = this.partitionOf(table, partition, tables);
    const current = part.get(row);
    switch (op.kind) {
      case 'insert':
        if (current) throw new ConflictError(`${table}/${partition}/${row} exists`);
        part.set(row, { ...clean(op.entity), etag: this.nextEtag() });
        return;
      case 'replace':
        if (!current) throw new ConflictError(`${table}/${partition}/${row} not found`);
        if (etag !== undefined && etag !== current.etag) throw new ConflictError(`${table}/${partition}/${row} changed`);
        part.set(row, { ...clean(op.entity), etag: this.nextEtag() });
        return;
      case 'upsert':
        part.set(row, { ...clean(op.entity), etag: this.nextEtag() });
        return;
      case 'delete':
        if (!current) {
          if (etag !== undefined) throw new ConflictError(`${table}/${partition}/${row} not found`);
          return;
        }
        if (etag !== undefined && etag !== current.etag) throw new ConflictError(`${table}/${partition}/${row} changed`);
        part.delete(row);
        return;
    }
  }

  private cloneTables(): Tables {
    const copy: Tables = new Map();
    for (const [table, partitions] of this.tables) {
      const parts = new Map<string, Map<string, Entity>>();
      for (const [partition, rows] of partitions) parts.set(partition, new Map(rows));
      copy.set(table, parts);
    }
    return copy;
  }

  async get(table: TableName, partition: string, row: string): Promise<Entity | undefined> {
    const found = this.tables.get(table)?.get(partition)?.get(row);
    return found ? { ...found } : undefined;
  }

  async write(table: TableName, op: WriteOp): Promise<void> {
    this.apply(this.tables, table, op);
  }

  async transact(table: TableName, ops: WriteOp[]): Promise<void> {
    if (ops.length > MAX_TRANSACTION_OPS) throw new Error(`A transaction takes at most ${MAX_TRANSACTION_OPS} operations`);
    const first = ops[0];
    if (!first) return;
    const seen = new Set<string>();
    for (const op of ops) {
      if (op.entity.partition !== first.entity.partition) throw new Error('A transaction stays in one partition');
      if (seen.has(op.entity.row)) throw new Error('A transaction holds one operation per row');
      seen.add(op.entity.row);
    }
    const draft = this.cloneTables();
    for (const op of ops) {
      const { partition, row } = op.entity;
      if (op.kind === 'delete' && !this.partitionOf(table, partition, draft).has(row)) throw new ConflictError(`${table}/${partition}/${row} not found`);
      this.apply(draft, table, op);
    }
    this.tables = draft;
  }

  async query(
    table: TableName,
    partition: string,
    options: { seqAbove?: number; limit?: number; next?: string; select?: readonly string[] } = {},
  ): Promise<{ entities: Entity[]; next?: string }> {
    const limit = options.limit ?? DEFAULT_LIMIT;
    const rows = [...(this.tables.get(table)?.get(partition)?.values() ?? [])]
      .filter((entity) => {
        if (options.seqAbove === undefined) return true;
        return typeof entity.seq === 'number' && entity.seq > options.seqAbove;
      })
      .filter((entity) => options.next === undefined || entity.row > options.next)
      .sort((a, b) => (a.row < b.row ? -1 : a.row > b.row ? 1 : 0));
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const { select } = options;
    const shape = (entity: Entity): Entity => {
      if (select === undefined) return { ...entity };
      const picked: Entity = { partition: entity.partition, row: entity.row };
      for (const name of select) if (name !== 'partition' && name !== 'row' && name !== 'etag' && entity[name] !== undefined) picked[name] = entity[name];
      return picked;
    };
    return rows.length > limit && last ? { entities: page.map(shape), next: last.row } : { entities: page.map(shape) };
  }
}
