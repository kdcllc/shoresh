# Shoresh

Shoresh (שֹׁרֶשׁ, "root") is a small installable web app for learning Hebrew vocabulary. It keeps
your own word list, reviews it, shows how words are built from their roots, and turns the
words you know into short reading stories.

## What it does

- **Vocabulary**: add, edit, delete and search your own words. Only the Hebrew (niqqud
  optional and kept as typed) and the English meaning are needed; **Save and add another**
  lets you add several in a row. Under **More details** you can also set transliteration,
  part of speech, gender, root, binyan, source (for example "Duolingo unit 3"), tags and
  notes. Search ignores niqqud and final-letter forms. When cards are due, the **Words**
  screen shows how many, with a **Start review** button.
- **Hebrew keyboard**: an on-screen Hebrew keyboard for the Build words and Roots fields, the
  Words search, the Hebrew and Root fields of the word form, and the Pealim lookup box. Open it
  with the keyboard button beside the field. Its keys are in the standard Israeli order, and a
  **Niqqud** key shows the vowel signs. It works on phones, where the phone's own keyboard stays
  hidden while it is open, and it works offline.
- **Import words**: add many words at once by pasting a Pealim table or search results, a
  CSV or tab-separated file, or `hebrew - english` lines, with a preview first. When you are
  signed in, the **Look up words** tab fetches matches from Pealim through the Shoresh API for
  the English or Hebrew words you type, and keeps only the entries you pick. The app fetches
  nothing from Duolingo. A separate script can
  [look up English or Hebrew words on Pealim](docs/IMPORT.md#starting-from-english-or-hebrew-words) and
  write a file to import.
- **Review**: flashcards with spaced repetition (again / hard / good / easy), Hebrew to
  English and English to Hebrew. You see how far you are in the session, each grade button
  shows when the card will come back, and a summary ends the session.
- **Roots**: each root page lists your words with that root, the built-in root family when
  the root is in the seed list, and a link to search the root on Pealim.
- **Build words**: open it from **Roots** or from a root's page. Type a root and see its verbs
  (all seven binyanim; for a 4-letter root, pi'el, pu'al and hitpa'el), its nouns, and why
  each form looks the way it does. It works offline. Built-in words are marked; any other word
  is marked "Possible word, not confirmed" until it is found on Pealim. When a verb's English
  meaning is known, each form in its table has its English under the Hebrew ("I wrote", "he will
  write"). When you are signed in and online, Build words checks on Pealim, without a tap, the
  words on the screen that are not built in and not yet checked: the verb you open, and the
  nouns when you open the **Nouns** tab. **Check on Pealim** and **Check all** check the rest.
  A noun that is built in or found shows its English. A signed-in learner can add a word that is
  built-in or found. A built-in noun, or a noun found on Pealim, also opens its “book of” and
  “my book” forms, each with its reason and an Add button. For a found noun, Pealim confirms the noun, not
  each of these forms. When a word has more letters in everyday spelling, Build words shows that
  spelling too (דִּבּוּר is written דיבור).
- **Help**: short lessons on roots, binyanim, tenses, weak roots, noun patterns, “book of” and
  “my book”, what the labels mean, spelling without niqqud and typing Hebrew, with a step-by-step lesson that builds words
  from a root. Help opens from the question mark in the header of every screen once you are in,
  and Roots, a root's page and Build words link to the matching lesson.
- **Stories**: short Hebrew stories built from your own words, with English under each line
  and your learned words highlighted. The screen has three tabs: **Build**, **From AI chat**
  (copy a prompt for any AI chat and save the story you paste back) and **Saved**. On Build
  and From AI chat you choose which words to use, with a filter to find them.
- **Theme**: in **Settings** choose a light or dark theme, or follow your device.
- **Two learners**: separate profiles on one device, each with their own words, reviews and
  stories.
- **Account and sync**: sign in with an emailed code to keep your words in step across
  devices (see below).
- **Admin page**: for the person who runs Shoresh. It lists the accounts with totals, search by
  email and sorting, and a page for each account with its counts. It changes nothing. It opens
  from the **Admin** card in **Settings**, which only an admin sees (see
  [Admin access](docs/DEPLOY.md#admin-access)).

## Your data and your account

Your words live in your browser first, so the app keeps working without a connection. You sign
in with your email address: the app emails you a 6-digit code, and there is no password. The
session lasts 30 days. One account holds all the learners on a device. While you are signed in,
your words, reviews, stories and learners sync to it and stay in step on every device you
sign in on. The panel that opens from the learner's name at the top of every page shows the
email you signed in with. **Sign out**, there and in Settings, keeps the words on that device.
**Delete my account** removes your account and the copy kept on the server; the words on the
device stay.

The person who runs Shoresh can see your email address, when you joined, the last day you used
Shoresh, when your last change synced, how many sign-ins are active, and how many learners,
words, reviews and stories you have. The admin page does not show the words or stories
themselves.

You can also use **Settings → Export my words** to save a learner's words, reviews and stories
as a JSON file, and **Import** to load it on another device or browser. Settings such as the
theme are not in the file.

The first screen, before you sign in, explains what Shoresh does and what it keeps. Once you
are in, **Settings → Open the guide** shows six short steps, and **Settings → Open Help** opens
the lessons. **Settings → About** shows the version and a **Check for updates** button; a new
release also takes over by itself.

### Usage recording

Shoresh uses Microsoft Clarity to see how it is used. Clarity records the pages that are
opened, taps, pointer movement and scrolling, and details of your browser and device. All text
on the screen is hidden. Clarity sends this to Microsoft, and it can set cookies. The addresses
of pages and of tapped links are not hidden. They can contain a Hebrew root. The first screen
and **Settings → Usage recording** say this too, with a link to the
[Microsoft privacy statement](https://privacy.microsoft.com/privacystatement). Taps on the
on-screen Hebrew keyboard are not passed to Clarity.

The recording is always on in the published app, and there is no switch to turn it off. The admin
pages are not recorded, nor is the rest of a visit in a browser tab that has opened one. A copy
you run locally on `localhost` records nothing.

## Run it locally

Needs Node 22 (see `.nvmrc`) and Azure Functions Core Tools 4 (`func`). The app asks you to
sign in, so the API has to run too.

```bash
npm ci          # install the exact dependency versions
```

Then use three terminals:

1. Local Azure storage. The folder is outside the repository:
   `npx azurite --silent --location ~/.shoresh-azurite`
2. The API: `npm run api:local`. It builds the API, copies
   `api/local.settings.example.json` to `api/deploy/local.settings.json` only when that file is
   missing (later builds keep it), and starts `func` on port 7071. If port 7071 is taken, stop
   the older `func` host first.
3. The app: `npm run dev`, then open <http://localhost:5173>. Vite sends `/api` to port 7071.
   Until the API is running, a browser that has not signed in yet shows only the sign-in page.

Sign in with any email address. No mail is sent: the 6-digit code is printed in terminal 2 as
`Shoresh sign-in code: NNNNNN`. Use Chrome, Edge or Firefox, because WebKit drops the secure
cookie on `http://localhost`. To try two devices, use two browser profiles, or a normal and a
private window.

To be an admin locally, set `ADMIN_EMAILS` in `api/deploy/local.settings.json` to the address you
sign in with (the example file has `admin@example.com`), then restart the API. A copy of that
file made earlier lacks the line, because later builds keep the file; add it.

Pealim lookups call pealim.com for real. Tests never do.

```bash
npm run check   # lint, type-check, test, build the app and build the API
```

`npm run build` writes the production PWA (manifest and service worker included) to `dist/`.

## Install it as an app

Open <https://shoresh.moedim.dev> and sign in once, and it works offline.

- **iPhone / iPad (Safari)**: tap Share, then **Add to Home Screen**.
- **Android (Chrome)**: tap the menu, then **Install app** (or **Add to Home screen**).

## Documentation

- [docs/DEPLOY.md](docs/DEPLOY.md): how <https://shoresh.moedim.dev> is hosted on Azure
  Static Web Apps (Free plan) with its API, account storage and sign-in email, set up and
  deployed by Bicep and GitHub Actions, with costs, rollback and removal.
- [docs/HEBREW.md](docs/HEBREW.md): how Hebrew is stored, searched and displayed, and how
  words are built.
- [docs/DATA_MODEL.md](docs/DATA_MODEL.md): the on-device database, sync and account settings,
  and the export file.
- [docs/IMPORT.md](docs/IMPORT.md): importing words with the Pealim lookup tab or from pasted
  text or a file, including from Pealim and Duolingo.

## How it is developed

Development runs through the agent-kit orchestrator: features start with `/feature`, which
plans tasks and hands them to implementer and evaluator agents. See
[.claude/ORCHESTRATION.md](.claude/ORCHESTRATION.md).

## Credits

- Root search links point to [Pealim](https://www.pealim.com/). Pealim is linked, not
  copied: no Pealim content is included in this app. The lookup fetches from Pealim only when a
  signed-in learner asks. Build words fetches when they ask, and also by itself for the words on
  their screen that it has not checked. Both keep only the entries the learner picks. The forms
  in Build words come from the app's own rules and its own short
  list of irregular verbs; no conjugation table is copied. Seed words, root families and story
  frames are original.
- Hebrew text uses the Noto Sans Hebrew font (via Fontsource), bundled with the app.
