# Data model

Shoresh keeps the learning data on the device in IndexedDB through Dexie. There is no
server and no account. Types are defined in `src/domain/types.ts`.

The only setting kept outside the database is the theme choice, in `localStorage` under the
key `shoresh-theme`: `light` or `dark`. With no key, the app follows the device. It is per
device, not per learner, and is not in the export file.

## Database

Dexie database name: `shoresh`, schema version `1`.

| Table      | Dexie schema string                                       | Row type      |
|------------|-----------------------------------------------------------|---------------|
| `learners` | `'id'`                                                    | `Learner`     |
| `words`    | `'id, learnerId, searchKey, root, [learnerId+root], updatedAt'` | `Word`  |
| `reviews`  | `'id, learnerId, wordId, dueAt, [learnerId+dueAt]'`       | `ReviewState` |
| `stories`  | `'id, learnerId, createdAt'`                              | `Story`       |
| `settings` | `'key'`                                                   | key/value row |

As Dexie code:

```ts
db.version(1).stores({
  learners: 'id',
  words: 'id, learnerId, searchKey, root, [learnerId+root], updatedAt',
  reviews: 'id, learnerId, wordId, dueAt, [learnerId+dueAt]',
  stories: 'id, learnerId, createdAt',
  settings: 'key',
});
```

Notes:

- Every `words`, `reviews` and `stories` row carries `learnerId`; each learner sees only
  their own rows.
- `ReviewState.id` is `${wordId}:${direction}`, so each word has at most one review row
  per direction (`he-en`, `en-he`).
- `Word.root` holds bare root letters (see `docs/HEBREW.md`); `[learnerId+root]` serves
  the root page.
- `[learnerId+dueAt]` serves the due-review query.
- Words added by **Import words** (see `docs/IMPORT.md`) store the source chosen on the
  import screen (`Pealim`, `Duolingo`, or the name typed for Other) in `Word.source`; with
  Other and no name, `source` is left unset. The import adds each word and its two review
  states like any other word; no extra fields or tables are used.
- Dates (`createdAt`, `updatedAt`, `dueAt`, `lastReviewedAt`, `exportedAt`) are ISO 8601
  strings.

## Export file (version 1)

Export writes one learner's data as a JSON file of type `ExportFile`:

```json
{
  "app": "shoresh",
  "version": 1,
  "exportedAt": "2026-12-11T12:00:00.000Z",
  "learner": { "id": "…", "name": "…", "createdAt": "…" },
  "words": [ /* Word[] */ ],
  "reviews": [ /* ReviewState[] */ ],
  "stories": [ /* Story[] */ ]
}
```

- `app` is always `"shoresh"` and `version` is always `1`.
- `words`, `reviews` and `stories` hold only rows whose `learnerId` is `learner.id`.

## Import rule

Importing an `ExportFile` creates the learner with the file's `learner.id`, or replaces
the existing learner with that id, and upserts (puts by `id`) every word, review and
story from the file.
