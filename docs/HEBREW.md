# Hebrew text rules

Ground truth for how Shoresh stores, searches and displays Hebrew. Code in
`src/domain/hebrew.ts`, `src/components/HebrewText.tsx` and every feature follows these
rules.

## Stored text

- Hebrew is stored exactly as the learner typed it. Niqqud and cantillation are **kept**
  in stored text (`Word.hebrew`, story lines, seed data).
- Niqqud (vowel points and related marks) means these code points:
  - U+05B0–U+05BD (sheva through meteg)
  - U+05BF (rafe)
  - U+05C1–U+05C2 (shin dot, sin dot)
  - U+05C4–U+05C5 (upper dot, lower dot)
  - U+05C7 (qamats qatan)
- Cantillation (te'amim) means U+0591–U+05AF.

## Search keys

Niqqud and cantillation are removed **only** when building a search key
(`Word.searchKey`, and the key built from a search query). A search key is built by:

1. Removing every niqqud and cantillation code point listed above.
2. Mapping final letters to their regular forms:
   ך → כ, ם → מ, ן → נ, ף → פ, ץ → צ.
3. Dropping maqaf (U+05BE `־`), geresh (U+05F3 `׳`) and gershayim (U+05F4 `״`).
4. Collapsing whitespace: every run of whitespace becomes one space, and leading and
   trailing whitespace is removed.

Search compares search keys, so a query matches a word whatever niqqud or final-letter
forms either one was typed with.

## Roots

- A root (`Word.root`, `RootFamily.root`) is stored as bare letters: 3 or 4 consonants,
  no separators, no niqqud, no final forms. Example: `כתב`.
- A root is displayed with maqaf (U+05BE) between its letters: `כ־ת־ב`.

## Binyanim

| Stored value | Display name | Hebrew name |
|--------------|--------------|-------------|
| `paal`       | Pa'al        | פָּעַל      |
| `nifal`      | Nif'al       | נִפְעַל     |
| `piel`       | Pi'el        | פִּעֵל      |
| `pual`       | Pu'al        | פֻּעַל      |
| `hifil`      | Hif'il       | הִפְעִיל    |
| `hufal`      | Huf'al       | הֻפְעַל     |
| `hitpael`    | Hitpa'el     | הִתְפַּעֵל  |

## Built words

The Build words screen shows verbs and nouns built by `src/domain/morphology/` from a root, a
binyan and facts about the verb (`types.ts`, `conjugate.ts`). Rules for the built Hebrew:

- A fact the engine has to guess is listed, and the learner can change it
  (`src/features/build/FactNotice.tsx`).
  The sound of ש (shin or sin) is such a fact. It is not part of the root: roots stay bare
  letters.
- Holam and shuruk are written with ו.
- Kubbutz is written as shuruk (סוּפַּר). The binyan table above keeps the traditional names.
- The futures of the אכל group take no ו (תֹּאכַל), except the "I" form (אוֹכַל).
- Irregular verbs come from a short fixed list (`irregular.ts`), not from rules.
- The formal -נָה forms are hidden by default (`src/features/build/ConjugationTable.tsx`).
- Known limits are the ones the Help page lists (`src/features/help/helpContent.tsx`, "What the
  rules do not cover").

**English of verb forms** (`verbFormEnglish`, `src/domain/morphology/verbEnglish.ts`): made from the verb's own English, like "I wrote" or
"he will write" from "to write". The meaning is the built-in verb's, or else the one Pealim
confirmed. With no known meaning, or one whose first sense does not start with "to ", a form gets
no English. No meaning is invented.

### Spelling without niqqud

`src/domain/morphology/plainSpelling.ts` turns a pointed word into its everyday spelling
(דִּבּוּר → דיבור). Build words shows it next to a built word when its letters differ
from the pointed word. When the learner hides niqqud, Build words shows this spelling alone. Pealim
searches use it too. Stored words are never changed.

- י is added for "i" in an open syllable or before a doubled letter (דיבור), not before a letter
  with shva (מכתב).
- ו is added for "o" and "u", also for the short "o" (כתובתי). In תאכל the silent א stands in for it.
- A consonant י or ו inside a word is doubled (בניין), except beside a vowel letter and, for י,
  before a final ה (היה); a י with a dagesh is still doubled there (ספרייה). The ending of a pair
  is יים (שעתיים), but מים keeps one י.
- "My books" and "your (f.) books" end in יי and ייך.
- `plainVerbSpelling` holds the three cases that depend on the binyan: nif'al (להיעזר, but אכנס),
  the past of hif'il (הכיר) and the past of pi'el (בירך).
- The short "o" is stored as an ordinary qamatz, so `plainNounSpelling` finds it by its place: a
  qamatz before a letter with shva (תוכנית).

The built forms were compared with Pealim on 2026-12-23. Known differences: Pealim writes גדלי and
רחבי for the "of" form of the plurals of גודל and רוחב, where the rule gives גודלי and רוחבי.

A word counts as **Learned** when the learner has it. "Book" and "book of" are often spelled the same
(סֵפֶר), so there the saved English must match too (`src/domain/learned.ts`).

### Labels

The label of a built word (`src/features/build/wordLabels.ts`, `WordStatus.tsx`) claims only
this much:

- **Built-in word**: the word is in Shoresh's own word list.
- **Found on Pealim**: Pealim has the word, spelled the same way: a verb with the same root and
  binyan, or a noun or adjective with the same root. For a verb this confirms the verb, not each
  form in the table.
- **Found on Pealim, spelled differently** (verbs only): Pealim has a verb with the same root
  and binyan, but spells it another way, so some forms in the table may be wrong.
- **Checking…**: a check is running.
- **Possible word, not confirmed**: nothing has confirmed the word yet. A word that Pealim did
  not return also gets **Not found on Pealim**. A word that was not found is never called wrong
  or non-existent.

### Forms of a noun

On the Nouns tab, a noun card can open the noun's construct form ("book of") and its forms with a
possessive ending ("my book"). `src/domain/morphology/nounForms.ts` builds them, and
`src/features/build/NounForms.tsx` shows them.

- **Slots** (`NOUN_FORM_SLOTS`): `s.` for the singular noun and `p.` for the plural noun, each with
  `construct` and ten owners (`1s`, `2ms`, `2fs`, `3ms`, `3fs`, `1p`, `2mp`, `2fp`, `3mp`, `3fp`).
  A form the noun lacks is left out.
- **English labels** (`nounFormEnglish`): made from the noun's own English, like "my book".
- **Which nouns**: a built-in noun, and a built noun after Pealim lists it as a noun. Adjectives and
  words that are not confirmed get no forms. A noun whose shape the engine has no rule for
  (`inflectNoun` returns null) gets no button.
- **What is claimed**: the forms are built by rule. For a noun found on Pealim, Pealim confirms the
  noun; its forms are not checked one by one, and the screen says so. Opening the forms sends
  nothing.
- **Add** saves one form as a word of its own (`noun`, the page's root, the noun's gender), with its
  own two review cards.

### Proofreading file

`tests/fixtures/conjugations.tsv` has one row per form. The owners proofread it (the last column
is empty or `yes`), and `tests/node/conjugations.test.ts` holds the engine to it. Its forms were
written from the project's research tables and standard grammar, not from the engine's output.
All of them were compared with Pealim on 2026-12-23 (one was wrong: the command form of מדד), and
no dictionary table is copied. That is not the owners' proofreading. To correct a form, fix the
file first, then the engine.

`tests/fixtures/noun-forms.tsv` does the same for the built-in nouns: the forms that show every
stem of a noun, held by `tests/node/nounForms.test.ts`. It was written from the engine
after its forms were compared with Pealim on 2026-12-23. Pealim has no noun page for גֵּר, הַקְטָנָה,
מְגוּרִים, מַרְאֶה, מְשׁוֹרֵר, עוֹבֵד, עוֹזֵר and קוֹרֵא. Their forms have the vowels of nouns of the same shape
that Pealim does list. It has only part of the forms of דּוֹבֵר, נָתוּן (as נְתוּנִים), מִקְרָא, מַעְבָּדָה and שִׂמְחָה.
The plurals מַרְאוֹת and מִקְרָאוֹת, which the shape does not give, follow the Hebrew Academy and Wiktionary.
Most possessive endings of these nouns are in no source, so they still need the owners' eye.
"Her" and "his" of a noun in ־ֶה follow Pealim (מִבְנוֹ, not the formal מִבְנֵהוּ).

## Rendering

- The interface is English (LTR). Hebrew is rendered **only** through the `HebrewText`
  component (`src/components/HebrewText.tsx`), which sets `lang="he" dir="rtl"` and
  applies `unicode-bidi: isolate` so Hebrew never reorders the English text around it.
  The exception is the key labels of the on-screen keyboard (`src/components/HebrewKeyboard.tsx`).
  They do not use `HebrewText`, because it removes the points when the learner hides niqqud. They
  set `lang`, `dir` and the class `he` themselves.
- CSS uses logical properties (`margin-inline`, `padding-inline`, `inset-inline`,
  `text-align: start`/`end`) and never physical left/right on Hebrew blocks.

## On-screen keyboard

The keyboard (`src/domain/hebrewKeyboard.ts`, `src/components/HebrewKeyboard.tsx`) types exactly
what its keys say and reorders nothing.

- A point is typed after its letter.
- Backspace removes one code point, so a point goes before its letter; with text selected it
  removes the selection.
- Final forms are keys of their own.
- The shin and sin dot keys show ש with the dot and type only the dot.

## Pealim and other dictionaries

- No content from Pealim, Duolingo or any dictionary site may be copied into the app,
  its seed data, its stories or its tests. Seed words and story frames are original.
- Pealim may be **linked**, with the root's bare letters as the query:
  `https://www.pealim.com/search/?q=<root>` (for example
  `https://www.pealim.com/search/?q=כתב`). Following the link is the user's action.
- A signed-in learner may look up a word they type, or a built word they choose to check. Build
  words also checks some words without a tap, when accounts are on, the learner is signed in and
  the browser is online: the words on the screen that are not built in and not yet checked (the
  open verb, or the nouns on the **Nouns** tab). Each is checked this way at most once for a root
  and its chosen details, and a failed word is not retried by itself. After a check stops with a message, no
  more checks start by themselves until the root or a chosen detail changes
  (`src/features/build/BuildPage.tsx`). With accounts off, nothing is sent without a tap. The
  app's API makes one request to Pealim for each search. A second spelling is tried only when
  the first finds nothing (`src/features/build/useWordCheck.ts`,
  `src/domain/morphology/pealimMatch.ts`). The API stores
  nothing from it on the server, and only the entries the learner picks are saved, to their own
  list. The results of a check are kept in memory only, until the page is left or the root or a
  chosen detail changes. A found word is saved as Pealim spells it, with the source `Pealim`
  (`src/features/build/BuildPage.tsx`, `onAdd`).
  A saved entry's Hebrew is kept exactly as Pealim gave it, niqqud included. Entries with
  the same letters and different niqqud are kept as separate words; a word without niqqud still matches
  (`src/data/importWords.ts`, `distinguishNiqqud`).
