# Importing words

Shoresh can add many words at once from text you paste or a file you pick. Open
**Words → Import words**. The screen has two steps: **Add your list** (paste or pick,
then press **Preview**) and **Check the words** (look over the list, then press **Import**).

This is not the same as **Settings → Import**, which loads a Shoresh export file (a
learner's whole data) on another device. See `docs/DATA_MODEL.md` for that.

## Shoresh fetches nothing

Shoresh never connects to Pealim, Duolingo or any other site. It cannot read your
Duolingo account or download Pealim pages. It reads only the text you paste or type into
the box, or the file you pick. The words you import stay in this browser, like the rest of
your data.

## Step by step

1. On the **Words** page, press **Import words**.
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

Words go to the learner whose name is in the header. Switch learner first if you are
importing for the other person; each learner's words stay separate.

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

You copy the pages yourself in your browser, for your own study; Shoresh only reads what
you paste.

- **A dictionary table**: on a Pealim page that lists words in a table, select from the
  **Word** heading down to the last row you want, copy (Ctrl+C, or Cmd+C on a Mac), and
  paste into **Paste words**. When the browser copies it as a table, Shoresh turns the
  table into rows by itself as you paste.
- **Search results**: search Pealim (each root page in Shoresh has a link that opens
  Pealim's search for that root), select the results, copy them and paste them.

Choose **Pealim** as the source.

### Starting from English words

With the source code on a computer (Node 22), a script looks English words up on Pealim and
writes a file to import. It is a separate command-line tool; the app itself still fetches
nothing.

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
- `src/features/words/ImportPage.tsx` and `src/features/words/clipboard.ts`: the screen,
  the 1 MB file check, and turning a pasted HTML table into tab-separated text.
- `scripts/pealim-words.ts`: the English-to-Pealim lookup script (not part of the app).
- `tests/importFlow.test.tsx`: the end-to-end import flow.
