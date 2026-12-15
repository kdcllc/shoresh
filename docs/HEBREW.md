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

## Rendering

- The interface is English (LTR). Hebrew is rendered **only** through the `HebrewText`
  component (`src/components/HebrewText.tsx`), which sets `lang="he" dir="rtl"` and
  applies `unicode-bidi: isolate` so Hebrew never reorders the English text around it.
- CSS uses logical properties (`margin-inline`, `padding-inline`, `inset-inline`,
  `text-align: start`/`end`) and never physical left/right on Hebrew blocks.

## Pealim and other dictionaries

- No content from Pealim, Duolingo or any dictionary site may be copied into the app,
  its seed data, its stories or its tests. Seed words and story frames are original.
- Pealim may be **linked**, with the root's bare letters as the query:
  `https://www.pealim.com/search/?q=<root>` (for example
  `https://www.pealim.com/search/?q=כתב`). Following the link is the user's action.
- A signed-in learner may look up a word they type. The app's API makes that one request
  to Pealim, stores nothing from it on the server, and only the entries the learner picks
  are saved, to their own list.
  A saved entry's Hebrew is kept exactly as Pealim gave it, niqqud included. Entries with
  the same letters and different niqqud are kept as separate words; a word without niqqud still matches
  (`src/data/importWords.ts`, `distinguishNiqqud`).
