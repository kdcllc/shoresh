# Data model

Shoresh keeps the learning data on the device in IndexedDB through Dexie. Types are defined
in `src/domain/types.ts`. Every local change is also recorded in an outbox (below) so it can be
sent to the server when the learner signs in.

The only setting kept outside the database is the theme choice, in `localStorage` under the
key `shoresh-theme`: `light` or `dark`. With no key, the app follows the device. It is per
device, not per learner, and is not in the export file. Two more values live outside the
database, both in `sessionStorage`. When the app updates itself, a flag under
`shoresh.updated` carries the "updated" message across the reload and is read once
(`src/state/appUpdate.ts`). `shoresh.adminTab` says that this browser tab has opened an admin
page, so Microsoft Clarity stays off in it; it goes away when the tab is closed
(`src/state/clarity.ts`).

Browsers may clear a site's data when space runs low, and Safari also after a time without a
visit. Once the device holds a word, the app asks the browser to keep its data
(`src/data/keepStorage.ts`, `navigator.storage.persist()`), once per visit. The browser may ask
the learner, or say no; signing in or exporting is still the only real backup.

## Database

Dexie database name: `shoresh`, schema version `2`. Version 1 stays declared, so a database
created with version 1 upgrades with every row intact.

| Table      | Dexie schema string                                       | Row type      |
|------------|-----------------------------------------------------------|---------------|
| `learners` | `'id'`                                                    | `Learner`     |
| `words`    | `'id, learnerId, searchKey, root, [learnerId+root], updatedAt'` | `Word`  |
| `reviews`  | `'id, learnerId, wordId, dueAt, [learnerId+dueAt]'`       | `ReviewState` |
| `stories`  | `'id, learnerId, createdAt'`                              | `Story`       |
| `settings` | `'key'`                                                   | key/value row |
| `outbox`   | `'key'` (added in version 2)                              | `OutboxRow`   |

As Dexie code:

```ts
db.version(1).stores({
  learners: 'id',
  words: 'id, learnerId, searchKey, root, [learnerId+root], updatedAt',
  reviews: 'id, learnerId, wordId, dueAt, [learnerId+dueAt]',
  stories: 'id, learnerId, createdAt',
  settings: 'key',
});
db.version(2).stores({
  outbox: 'key',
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

## Outbox

Each row of `outbox` is `{ key: '<table>:<id>', table, id, changedAt }`, where `table` is
`learners`, `words`, `reviews` or `stories` (`SyncTable` in `src/domain/api.ts`). It says
"this row changed here and has not been pushed". The row's data is not copied: it is read
from the table when pushing, and a deletion is an outbox row whose data row no longer exists.

- Every function that adds, changes or deletes a row in the four tables writes its outbox
  rows in the same transaction (`ensureDefaultLearner`, `addLearner`, `renameLearner`,
  `addWord`, `updateWord`, `deleteWord`, `saveReview`, `saveStory`, `deleteStory`,
  `importLearner`, `saveImport`); if the write fails, no outbox row remains. `settings` are
  never recorded.
- `changedAt` is the current time, and always later than the `changedAt` already in the
  outbox for that key and than the newest `changedAt` this device pushed or applied (kept in
  `settings` under `syncClock`), so a device with a slow clock still sends edits the server
  accepts.
- Rows applied from the server (`applyRemote` in `src/data/syncStore.ts`) never write to the
  outbox. A server row replaces the local one unless the outbox holds a newer change.
- `src/data/syncStore.ts` holds the sync side: `readOutbox`, `clearPushed`, `applyRemote`,
  `removeOrphans`, `queueEverything`, `hasPending`, `onOutboxChange`, `wipeLearningData`.

## Settings keys

Sync and sign-in keep their state in `settings` rows (`{ key, value }`). They are per device
and are never recorded in the outbox or written to the export file.

| Key | Holds | Source |
|-----|-------|--------|
| `account` | The signed-in account: `accountId`, `email`, `sessionEndsAt`. Removed on sign-out | `src/state/account.ts` |
| `linkedAccountId`, `linkedEmail` | The account this device's rows are in step with. They stay after sign-out | `src/state/account.ts` |
| `pullPosition` | The `seq` of the last page applied from the linked account (0 when none) | `src/state/account.ts` |
| `syncClock` | The newest `changedAt` this device pushed or applied (see Outbox) | `src/data/db.ts`, `src/data/syncStore.ts` |
| `droppedLearners` | Empty local learners dropped during a sync, with the time, kept for 7 days so one that a screen still uses can be put back | `src/state/syncEngine.ts` |
| `reviewsToFetch` | Set when a sync creates blank reviews; cleared when the extra pull of real reviews has finished | `src/state/syncEngine.ts` |
| `firstSyncOwner` | The account (`accountId`, `email`) whose first sync has begun and not finished | `src/state/AccountState.tsx` |
| `pendingDeletion` | The account (`accountId`) whose deletion has not finished | `src/state/AccountState.tsx` |

## Server side

The server keeps each account's synced rows in the `items` table, one partition per account
(the partition is the account id). A row is stored as `<table>:<id>`, with its `changedAt`,
whether it is deleted, and its sequence number. A separate row, `!seq`, holds the last
sequence number and the count of live rows (`api/src/lib/items.ts`).

An account's row in the `accounts` table also holds `lastActiveOn`, the UTC day (`YYYY-MM-DD`)
it was last used. It is set when the account is created. After that `requireAccount`
(`api/src/lib/auth.ts`) writes it at most once a day, on the first signed-in request of the day.
The write is best effort and uses the row's etag, so it cannot bring back a removed row or clear
`deleting`; if it fails, the request goes on. Older accounts have none until their next use.

### Admin answers

`api/src/functions/manage.ts` answers three read-only requests. The route is `manage` and not
`admin` because the Functions host reserves `/api/admin`.

- `GET /api/manage/access`: for any signed-in account, whether it is an admin (`admin`).
- `GET /api/manage/accounts`: admins only. For each account `accountId`, `email`, `joinedAt`,
  `lastActiveOn`, `items`, `sessions` and `deleting`, with `generatedAt` and `truncated`.
- `GET /api/manage/account?id=`: admins only. The same facts for one account, with `counts` of
  live learners, words, reviews and stories and `lastChangeAt`, and `generatedAt`.

The requests for synced rows and sessions name the columns they need (`select`), so words,
stories and learner names are never read out of storage.

Limits:

- The list holds at most 2000 accounts (`MAX_ADMIN_ACCOUNTS` in `src/domain/api.ts`).
- Sessions are counted from at most 20 pages of 1000 session rows.
- The list sets `truncated` when either limit leaves something out. The account page has the
  same session limit but no flag.
- The list takes `items` (shown as "Synced items") from the account's `!seq` row; the account
  page counts the rows. The two can differ.

## Row times

`changedAt` is an ISO 8601 UTC string. When the existing rows are queued for the first time
(`queueEverything`), each gets its own time: `Word.updatedAt`, `ReviewState.lastReviewedAt`
or else its word's `createdAt`, `Story.createdAt`, `Learner.createdAt`; the current time
when that is not a valid date. An outbox row that exists is never replaced.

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
- The export file is unchanged by version 2 and holds no outbox rows. Importing a file
  records every imported row in the outbox.

## Import rule

Importing an `ExportFile` creates the learner with the file's `learner.id`, or replaces
the existing learner with that id, and upserts (puts by `id`) every word, review and
story from the file.
