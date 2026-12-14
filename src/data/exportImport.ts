// JSON export and import of one learner's data (docs/DATA_MODEL.md, "Export file").

import { db, recordChanges } from './db';
import type { ExportFile, Learner, ReviewState, Story, Word } from '../domain/types';

const NOT_SHORESH = 'Not a Shoresh export file';
const UNSUPPORTED_VERSION = 'Unsupported export version';

/** Builds the export file for one learner: the learner row plus only that learner's words, reviews and stories. */
export async function exportLearner(learnerId: string): Promise<ExportFile> {
  return db.transaction('r', [db.learners, db.words, db.reviews, db.stories], async () => {
    const learner = await db.learners.get(learnerId);
    if (!learner) throw new Error(`Learner not found: ${learnerId}`);
    const [words, reviews, stories] = await Promise.all([
      db.words.where('learnerId').equals(learnerId).toArray(),
      db.reviews.where('learnerId').equals(learnerId).toArray(),
      db.stories.where('learnerId').equals(learnerId).toArray(),
    ]);
    return {
      app: 'shoresh',
      version: 1,
      exportedAt: new Date().toISOString(),
      learner,
      words,
      reviews,
      stories,
    };
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isLearner(value: unknown): value is Learner {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    value.id !== '' &&
    typeof value.name === 'string' &&
    typeof value.createdAt === 'string'
  );
}

/** Every item is an object with a non-empty string `id` that belongs to `learnerId`. */
function isRowArray(value: unknown, learnerId: string): value is Array<{ id: string; learnerId: string }> {
  return (
    Array.isArray(value) &&
    value.every(
      (row) => isRecord(row) && typeof row.id === 'string' && row.id !== '' && row.learnerId === learnerId,
    )
  );
}

/**
 * Validates an export file and upserts its learner, words, reviews and stories in one
 * transaction. Throws `Error('Not a Shoresh export file')` when `app` is not `'shoresh'`
 * or the learner/array fields are malformed, and `Error('Unsupported export version')`
 * when `version` is not 1.
 */
export async function importLearner(
  file: unknown,
): Promise<{ learner: Learner; words: number; reviews: number; stories: number }> {
  if (!isRecord(file) || file.app !== 'shoresh') throw new Error(NOT_SHORESH);
  if (file.version !== 1) throw new Error(UNSUPPORTED_VERSION);
  const learnerValue = file.learner;
  if (!isLearner(learnerValue)) throw new Error(NOT_SHORESH);
  const learner: Learner = { id: learnerValue.id, name: learnerValue.name, createdAt: learnerValue.createdAt };
  const { words, reviews, stories } = file;
  if (!isRowArray(words, learner.id) || !isRowArray(reviews, learner.id) || !isRowArray(stories, learner.id)) {
    throw new Error(NOT_SHORESH);
  }

  await db.transaction('rw', [db.learners, db.words, db.reviews, db.stories, db.outbox, db.settings], async () => {
    await db.learners.put(learner);
    await db.words.bulkPut(words as Word[]);
    await db.reviews.bulkPut(reviews as ReviewState[]);
    await db.stories.bulkPut(stories as Story[]);
    await recordChanges('learners', [learner.id]);
    await recordChanges('words', words.map((w) => w.id));
    await recordChanges('reviews', reviews.map((r) => r.id));
    await recordChanges('stories', stories.map((s) => s.id));
  });

  return { learner, words: words.length, reviews: reviews.length, stories: stories.length };
}
