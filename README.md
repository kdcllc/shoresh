# Shoresh

Shoresh (שֹׁרֶשׁ, "root") is a small installable web app for learning Hebrew vocabulary. It keeps
your own word list, reviews it, shows how words are built from their roots, and turns the
words you know into short reading stories.

## What it does

- **Vocabulary**: add, edit, delete and search your own words: Hebrew (niqqud optional and
  kept as typed), transliteration, English meaning, part of speech, gender, root, binyan,
  tags and source (for example "Duolingo unit 3"). Search ignores niqqud and final-letter
  forms.
- **Import words**: add many words at once by pasting a Pealim table or search results, a
  CSV or tab-separated file, or `hebrew - english` lines, with a preview first; nothing is
  fetched from Pealim or Duolingo.
- **Review**: flashcards with spaced repetition (again / hard / good / easy), Hebrew to
  English and English to Hebrew.
- **Roots**: each root page lists your words with that root, the built-in root family when
  the root is in the seed list, and a link to search the root on Pealim.
- **Stories**: short Hebrew stories built from your own words, with English under each line
  and your learned words highlighted. You can also copy a prompt for any AI chat and save the
  story you paste back.
- **Two learners**: separate profiles on one device, each with their own words, reviews and
  stories.

## Your data stays on your device

Everything is stored in your browser (IndexedDB). There is no server and no account. Use
**Settings → Export my words** to save a learner's data as a JSON file, and **Import** to load it on
another device or browser.

## Run it locally

Needs Node 22 (see `.nvmrc`).

```bash
npm ci          # install the exact dependency versions
npm run dev     # start the dev server
npm run check   # lint, type-check, test and build
```

`npm run build` writes the production PWA (manifest and service worker included) to `dist/`.

## Install it as an app

Open <https://shoresh.moedim.dev> once and it works offline.

- **iPhone / iPad (Safari)**: tap Share, then **Add to Home Screen**.
- **Android (Chrome)**: tap the menu, then **Install app** (or **Add to Home screen**).

## Documentation

- [docs/DEPLOY.md](docs/DEPLOY.md): how <https://shoresh.moedim.dev> is hosted on Azure
  Static Web Apps (Free plan), set up and deployed by Bicep and GitHub Actions, with costs,
  rollback and removal.
- [docs/HEBREW.md](docs/HEBREW.md): how Hebrew is stored, searched and displayed.
- [docs/DATA_MODEL.md](docs/DATA_MODEL.md): the on-device database and the export file.
- [docs/IMPORT.md](docs/IMPORT.md): importing words from pasted text or a file, including
  from Pealim and Duolingo.

## How it is developed

Development runs through the agent-kit orchestrator: features start with `/feature`, which
plans tasks and hands them to implementer and evaluator agents. See
[.claude/ORCHESTRATION.md](.claude/ORCHESTRATION.md).

## Credits

- Root search links point to [Pealim](https://www.pealim.com/). Pealim is linked, not
  copied: no Pealim content is included in this app. Seed words, root families and story
  frames are original.
- Hebrew text uses the Noto Sans Hebrew font (via Fontsource), bundled with the app.
