# Importing words

Shoresh can add many words at once. Open **Words → Import words**. The screen has two
tabs: **Look up words** (type words and pick from Pealim's matches, described below) and
**Paste or file** (text you paste or a file you pick). The paste tab has two steps: **Add
your list** (paste or pick, then press **Preview**) and **Check the words** (look over the
list, then press **Import**).

This is not the same as **Settings → Import**, which loads a Shoresh export file (a
learner's whole data) on another device. See `docs/DATA_MODEL.md` for that.

## What Shoresh fetches

The **Paste or file** tab fetches nothing. It reads only the text you paste or type into
the box, or the file you pick. Shoresh never connects to Duolingo and cannot read your
Duolingo account.

Shoresh reaches Pealim in two places. In both, it does so only when you are signed in.
**Look up words** waits for you to ask. **Build words** also checks the words on the screen
by itself.

- **Look up words** (the tab of that name): when you press **Look up**, the words you typed are
  sent, one at a time, to the Shoresh API, which asks Pealim for each one.
- **Build words** (open it from **Roots**): when you are signed in and online, Shoresh checks,
  without a tap, the words on the screen that are not built in and not yet checked: the verb
  you open (and the next one when you open another binyan), and the built nouns when you open
  the **Nouns** tab. Each word is checked this way at most once for the same root and chosen
  details. A failed word is not tried again by itself; its **Check on Pealim** button stays.
  If a check stops with a message (for example, the daily limit), no more run by themselves
  until you change the root or a chosen detail. **Check on Pealim**, **Check all** and **Stop**
  work too. The words go one at a time, through the same API. For a verb Shoresh
  sends its infinitive (for pu'al and huf'al, the "he" past). For a noun it sends the singular.
  Both are written without niqqud. A second spelling is sent only when the first finds nothing.
  The limits below are the same, and each search counts toward the 300 a day. A word found on
  Pealim that you add from there gets the source **Pealim**, and the same rule for duplicates as
  the **Look up words** tab. A built-in word is added without asking Pealim and gets no source.

Only the words described above are sent, along with your sign-in, and only the entries you pick
are saved, to your own list. Imported words are part of your data: they sync to your account
like the rest.

## Look up words

1. On **Words → Import words**, stay on the **Look up words** tab.
2. Type English or Hebrew words in **Words to look up**, separated by commas or new lines
   (up to 20 at a time). Press **Look up**, or press Enter in the box.
3. Each word shows Pealim's matches. Several variations of one word can come back,
   including ones that differ only in niqqud. The best match is ticked for you; tick or
   untick any others, so you can pick several at once. **Other results** lists the
   rest of Pealim's results.
4. Press **Add N words**. Shoresh says "Added N words" with **Go to words** and **Start
   review**.

Words you already have show **Already have** and cannot be ticked. Two entries with the same
spelling cannot both be ticked. **Stop** ends a running lookup and **Look up the rest**
carries on with the words not yet looked up.

Limits, set by the API (`api/src/functions/pealim.ts`):

- One lookup a second for everyone together, and 300 lookups per account per day. The
  screen spaces its requests to fit and waits when the server asks it to.
- If Pealim answers with a 403 or 429, the lookup pauses for 10 minutes for everyone.
- Lookups work only when you are signed in.
- On **Build words**, opening a root's **Nouns** tab can send a lookup for each built noun not
  yet checked (two when the first finds nothing). These count toward the 300 a day.

Saved lookups are imported like pasted text, with the source **Pealim**.

## Step by step

This is the **Paste or file** tab.

1. On the **Words** page, press **Import words**, then open the **Paste or file** tab.
2. Under **Add your list**, paste your words into **Paste words**, or use **Or choose a
   file** to pick a `.csv`, `.tsv` or `.txt` file. A file's text is put into the box.
3. Choose the **Source**: Pealim, Duolingo or Other. With Other, type a **Source name**,
   such as `Duolingo unit 3` or `Hebrew class`. Every word in this import gets that
   source (with Other and no name, the words get no source).
4. Press **Preview**. Shoresh works out the format by itself and shows it ("Format:
   Pealim dictionary table", for example), with a count of new words, words you already
   have, and rows with problems.
5. Under **Check the words**, check the rows. On a phone each row is a card; on a wider
   screen the rows are a table. Each row shows Hebrew, English, root, part of speech and a
   status:
   - **New**: will be added. Untick its **Include** box to leave it out. **Include all**
     ticks every new row and **Include none** unticks them all.
   - **Already have**: skipped (see Duplicates below).
   - **No Hebrew** or **No English**: the row is missing one side and is skipped.
6. Press **Import N words**. Shoresh says "Added N words" with **Go to words** and **Start
   review**, and the paste box is emptied.

Words go to the learner whose name is in the header. If you are importing for the other
person, open the panel from that name and switch learner first; each learner's words stay
separate.

Each imported word gets two review cards (Hebrew to English and English to Hebrew), due
straight away, so the words show up on **Review**. Words with a root also show on
**Roots**. All the chosen words are saved together: if saving fails, none are added and
you can try again.

## The four formats

You do not pick the format; Shoresh recognises it. The examples below are short and made
up for this guide.

### 1. A Pealim dictionary table

A table with the columns **Word**, **Root**, **Part of speech** and **Meaning**, in that
order. When you copy it from a web page, the cells arrive separated by tabs:

```text
Word	Root	Part of speech	Meaning
חֶדֶר cheder	ח - ד - ר	Noun – masculine	room
רָקַד rakad	ר - ק - ד	Verb – pa'al	to dance
```

The transliteration after the Hebrew (`cheder`) goes into the word's transliteration,
not into its Hebrew. The part of speech gives the binyan of a verb (`pa'al`) and the
gender of a noun (`masculine`) when it names them. When the Word cell gives two
spellings joined by `~` (`חֹדֶשׁ ~ חוֹדֶשׁ chodesh`), only the first is kept. The header
row may be left out: a table whose rows have 4 tab-separated cells, and whose second
column holds a root on at least half of its rows, is still recognised.

### 2. Pealim search results

Results copied from a search page: for each word, a line with the Hebrew, then a
`Root:` line, a `Part of speech:` line and the meaning:

```text
חָזָק chazak
Root: ח - ז - ק
Part of speech: Adjective
strong
```

Lines such as "View all forms" or "View full conjugation" are ignored, and so are the
verb-form lines that sit under a label ending in a colon.

### 3. CSV or tab-separated file with a header row

The first row names the columns. Shoresh knows these headers (upper or lower case):

| Header | What it fills |
|--------|---------------|
| `Hebrew`, `Word` or `עברית` | Hebrew (required) |
| `English`, `Meaning` or `Translation` | English meaning (required) |
| `Transliteration` | Transliteration |
| `Root` | Root, written `חדר`, `ח.ד.ר`, `ח-ד-ר` or `ח ד ר` |
| `Part of speech` or `POS` | `noun`, `verb`, `adjective`, `adverb`, `preposition`, `pronoun`, `phrase` or `other` |
| `Gender` | `m`, `f`, `masculine` or `feminine` |
| `Binyan` | `paal`, `nifal`, `piel`, `pual`, `hifil`, `hufal` or `hitpael` (apostrophes allowed, e.g. `pi'el`) |
| `Pattern` | Pattern |
| `Notes` | Notes |
| `Tags` | Tags, separated by `;` or `\|` |

Other columns are ignored. In a CSV, put a cell in double quotes when it holds a comma:

```text
Hebrew,English,Root,Part of speech,Gender,Tags
חֶדֶר,room,חדר,noun,m,home
רָקַד,"to dance, to move to music",רקד,verb,,verbs;unit 3
```

A tab-separated file works the same way, with tabs between the cells instead of commas.
Spreadsheet programs can save either kind.

When a Hebrew cell has Latin transliteration after the Hebrew (`חֶדֶר cheder`), the
Latin part is split off into the transliteration, as in a Pealim table. A filled
`Transliteration` cell on the same row wins over it.

### 4. A plain word list

One word per line, Hebrew and English joined by ` - ` (space, hyphen, space), ` – `,
`=`, a comma, a colon or a tab. English may come first:

```text
חֶדֶר - room
strong = חָזָק
רָקַד, to dance
```

Shoresh tries the joiners in a fixed order: a tab, ` - `, ` – `, ` = `, `=`, a comma,
then a colon. It splits the line at the first one in that order that the line contains,
so use ` - ` when the meaning itself has commas: `רָקַד - to dance, to move`.

Latin transliteration after the Hebrew is split off the same way as in a Pealim table:
`שָׁלוֹם shalom - hello` gives the Hebrew `שָׁלוֹם`, the transliteration `shalom` and the
English `hello`.

## How to copy from Pealim

You copy the pages yourself in your browser, for your own study; the **Paste or file** tab only
reads what you paste.

- **A dictionary table**: on a Pealim page that lists words in a table, select from the
  **Word** heading down to the last row you want, copy (Ctrl+C, or Cmd+C on a Mac), and
  paste into **Paste words**. When the browser copies it as a table, Shoresh turns the
  table into rows by itself as you paste.
- **Search results**: search Pealim (each root page in Shoresh has a link that opens
  Pealim's search for that root), select the results, copy them and paste them.

Choose **Pealim** as the source.

### Starting from English or Hebrew words

With the source code on a computer (Node 22), a script looks English or Hebrew words up on
Pealim and writes a file to import. It is a separate command-line tool, and the app does
not use it.

```bash
npm run pealim -- book "ice cream" "to walk"
npm run pealim -- --file my-words.txt --out pealim-words-unit3.tsv
```

A list file has one word or phrase per line; lines starting with `#` are skipped. Then open
**Words → Import words**, choose the `.tsv` file and the source **Pealim**.

- Each word gets its closest match. The script prints the other matches; add `--all` to write
  them too and untick what you do not want in the preview.
- `to walk` finds only verbs; `walk` prefers a noun or adjective and falls back to the verb.
- A word that is not one of an entry's meanings is not written; the nearest results are printed.
- Lookups run one at a time, a second apart (`--delay-ms` changes this), and stop if Pealim
  refuses a request.
- The file is for your own study. Do not commit or publish it: `pealim-words*.tsv` is ignored
  by git.

## How to bring in Duolingo words

Duolingo has no way to export your word list, and its terms forbid scraping, so Shoresh
does not read Duolingo. Type the words you learned, or paste notes you keep, as a word
list:

```text
חֶדֶר - room
חָזָק - strong
```

Choose **Duolingo** as the source, or **Other** with a name such as `Duolingo unit 3`.
To give the words tags, use a CSV with a `Tags` column instead.

## What Shoresh fills in and keeps

- Hebrew is kept exactly as you pasted it, niqqud included. The speaker mark 🔊 and
  invisible direction marks are removed, and Latin transliteration after the Hebrew is
  moved to the transliteration.
- When a row has no root, part of speech, gender or binyan, and its Hebrew matches a
  word in Shoresh's built-in word list, the missing details are filled from that list.
  A row with no part of speech and no match is saved as "other".
- The chosen source is stored in each word's `source` field (see `docs/DATA_MODEL.md`).

## Duplicates

A row is **Already have** when its Hebrew matches a word this learner already has, or a
row earlier in the same paste. Matching ignores niqqud and final-letter forms (see
`docs/HEBREW.md`), so `חדר` matches `חֶדֶר`. Duplicates are skipped: an import never
changes or merges your existing words. Importing the same list twice adds nothing the
second time. If two different words are spelled the same, add the second one by hand
with **Add word**.

The **Look up words** tab treats niqqud differently: two words with the same letters whose
niqqud differs are kept as separate words, not duplicates. It is still **Already have**
when the niqqud is the same, or when either word has no niqqud (`חדר` and `חֶדֶר`). The
paste tab matches as described above.

## Limits

- **2,000 rows per import.** Longer input is cut to the first 2,000 rows, and the
  preview says "Showing the first 2,000 rows." Import the rest in another round.
- **1 MB per file.** A larger file is not read, and Shoresh says "That file is over
  1 MB." Split it into smaller files.

## For developers

- `src/domain/importParse.ts`: format detection and parsing (`parseImport`,
  `MAX_IMPORT_ROWS`).
- `src/data/importWords.ts`: duplicate check, seed fill-in and the one-transaction save
  (`planImport`, `saveImport`).
- `src/features/words/ImportPage.tsx` and `src/features/words/clipboard.ts`: the screen
  with its two tabs, the 1 MB file check, and turning a pasted HTML table into
  tab-separated text.
- `src/features/words/PealimLookup.tsx`: the **Look up words** tab (pacing, retries,
  ticking, saving).
- `src/features/build/useWordCheck.ts` and `src/domain/morphology/pealimMatch.ts`: the checks
  of built words on **Build words** (the searches sent, the second spelling, the match).
- `src/domain/pealim.ts`: reads a Pealim search page and ranks the matches (shared by the
  API and the script).
- `api/src/functions/pealim.ts`: the signed-in `GET /api/pealim?q=` lookup and its limits.
- `scripts/pealim-words.ts`: the English or Hebrew lookup script (not part of the app).
- `tests/importFlow.test.tsx`: the end-to-end import flow.
