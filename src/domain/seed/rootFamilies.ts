// Original beginner-level Hebrew root families shipped with Shoresh.
// Selection, glosses and transliterations are written for this app; nothing is copied
// from Pealim, Duolingo or any dictionary (see docs/HEBREW.md).
//
// Conventions:
// - `root` is bare letters in `parseRoot` form (no separators, no final forms).
// - Every Hebrew string carries full niqqud. Holam and shuruk are written with vav
//   (as in everyday spelling); other vowels follow standard pointed spelling.
// - Verbs are listed by their past 3rd-person masculine singular form, which is also
//   `forms.past3ms`. `pattern` is the binyan or mishkal template (C = root consonant).
// - Transliteration is a simple learner scheme: kh for ח and soft כ, ts for צ,
//   an apostrophe for a glottal stop between vowels.

import type { Binyan, Gender, RootFamily, SeedWord } from '../types';

interface VerbSpec {
  he: string;
  tr: string;
  en: string;
  binyan: Binyan;
  pattern: string;
  inf: string;
  ms: string;
  fs: string;
  en3s: string;
}

function verb(v: VerbSpec): SeedWord {
  return {
    hebrew: v.he,
    transliteration: v.tr,
    english: v.en,
    partOfSpeech: 'verb',
    binyan: v.binyan,
    pattern: v.pattern,
    forms: { infinitive: v.inf, presentMs: v.ms, presentFs: v.fs, past3ms: v.he },
    englishPresent3s: v.en3s,
  };
}

function noun(he: string, tr: string, en: string, gender: Gender, pattern?: string): SeedWord {
  return pattern === undefined
    ? { hebrew: he, transliteration: tr, english: en, partOfSpeech: 'noun', gender }
    : { hebrew: he, transliteration: tr, english: en, partOfSpeech: 'noun', gender, pattern };
}

function adjective(ms: string, fs: string, tr: string, en: string, pattern?: string): SeedWord {
  const word: SeedWord = {
    hebrew: ms,
    transliteration: tr,
    english: en,
    partOfSpeech: 'adjective',
    adjectiveForms: { ms, fs },
  };
  if (pattern !== undefined) word.pattern = pattern;
  return word;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}

const families: RootFamily[] = [
  {
    root: 'כתב',
    meaning: 'writing',
    words: [
      verb({ he: 'כָּתַב', tr: 'katav', en: 'to write', binyan: 'paal', pattern: 'CaCaC', inf: 'לִכְתּוֹב', ms: 'כּוֹתֵב', fs: 'כּוֹתֶבֶת', en3s: 'writes' }),
      noun('כְּתָב', 'ktav', 'handwriting; script', 'masculine', 'CCaC'),
      noun('מִכְתָּב', 'mikhtav', 'letter (that you mail)', 'masculine', 'miCCaC'),
      noun('כַּתָּב', 'katav', 'reporter, correspondent', 'masculine', 'CaCCaC'),
      noun('כְּתוֹבֶת', 'ktovet', 'address', 'feminine', 'CCoCet'),
    ],
  },
  {
    root: 'קרא',
    meaning: 'reading; calling out',
    words: [
      verb({ he: 'קָרָא', tr: 'kara', en: 'to read; to call', binyan: 'paal', pattern: 'CaCaC', inf: 'לִקְרוֹא', ms: 'קוֹרֵא', fs: 'קוֹרֵאת', en3s: 'reads' }),
      noun('קְרִיאָה', "kri'a", 'reading (the act)', 'feminine', 'CCiCa'),
      noun('קוֹרֵא', 'kore', 'reader', 'masculine', 'CoCeC'),
      noun('מִקְרָא', 'mikra', 'Scripture, the Hebrew Bible', 'masculine', 'miCCaC'),
    ],
  },
  {
    root: 'למד',
    meaning: 'learning and teaching',
    words: [
      verb({ he: 'לָמַד', tr: 'lamad', en: 'to learn, to study', binyan: 'paal', pattern: 'CaCaC', inf: 'לִלְמוֹד', ms: 'לוֹמֵד', fs: 'לוֹמֶדֶת', en3s: 'learns' }),
      verb({ he: 'לִמֵּד', tr: 'limed', en: 'to teach', binyan: 'piel', pattern: 'CiCeC', inf: 'לְלַמֵּד', ms: 'מְלַמֵּד', fs: 'מְלַמֶּדֶת', en3s: 'teaches' }),
      noun('תַּלְמִיד', 'talmid', 'pupil, student', 'masculine', 'taCCiC'),
      noun('לִמּוּד', 'limud', 'study, learning', 'masculine', 'CiCCuC'),
    ],
  },
  {
    root: 'אכל',
    meaning: 'eating',
    words: [
      verb({ he: 'אָכַל', tr: 'akhal', en: 'to eat', binyan: 'paal', pattern: 'CaCaC', inf: 'לֶאֱכוֹל', ms: 'אוֹכֵל', fs: 'אוֹכֶלֶת', en3s: 'eats' }),
      noun('אוֹכֶל', 'okhel', 'food', 'masculine', 'CoCeC'),
      noun('מַאֲכָל', "ma'akhal", 'dish, kind of food', 'masculine', 'maCCaC'),
      verb({ he: 'הֶאֱכִיל', tr: "he'ekhil", en: 'to feed', binyan: 'hifil', pattern: 'hiCCiC', inf: 'לְהַאֲכִיל', ms: 'מַאֲכִיל', fs: 'מַאֲכִילָה', en3s: 'feeds' }),
    ],
  },
  {
    root: 'שתה',
    meaning: 'drinking',
    words: [
      verb({ he: 'שָׁתָה', tr: 'shata', en: 'to drink', binyan: 'paal', pattern: 'CaCaC', inf: 'לִשְׁתּוֹת', ms: 'שׁוֹתֶה', fs: 'שׁוֹתָה', en3s: 'drinks' }),
      noun('שְׁתִיָּה', 'shtiya', 'a drink; drinking', 'feminine', 'CCiya'),
      noun('מִשְׁתֶּה', 'mishte', 'feast, banquet', 'masculine', 'miCCe'),
      noun('שַׁתְיָן', 'shatyan', 'heavy drinker', 'masculine', 'CaCCan'),
    ],
  },
  {
    root: 'הלכ',
    meaning: 'walking, going',
    words: [
      verb({ he: 'הָלַךְ', tr: 'halakh', en: 'to go, to walk', binyan: 'paal', pattern: 'CaCaC', inf: 'לָלֶכֶת', ms: 'הוֹלֵךְ', fs: 'הוֹלֶכֶת', en3s: 'walks' }),
      noun('הֲלִיכָה', 'halikha', 'a walk; walking', 'feminine', 'CaCiCa'),
      noun('מַהֲלָךְ', 'mahalakh', 'move; course (of events)', 'masculine', 'maCCaC'),
      verb({ he: 'הִתְהַלֵּךְ', tr: 'hithalekh', en: 'to walk around, to stroll', binyan: 'hitpael', pattern: 'hitCaCeC', inf: 'לְהִתְהַלֵּךְ', ms: 'מִתְהַלֵּךְ', fs: 'מִתְהַלֶּכֶת', en3s: 'strolls' }),
    ],
  },
  {
    root: 'דבר',
    meaning: 'speech; things said',
    words: [
      verb({ he: 'דִּבֵּר', tr: 'diber', en: 'to speak, to talk', binyan: 'piel', pattern: 'CiCeC', inf: 'לְדַבֵּר', ms: 'מְדַבֵּר', fs: 'מְדַבֶּרֶת', en3s: 'speaks' }),
      noun('דָּבָר', 'davar', 'thing; word', 'masculine', 'CaCaC'),
      noun('דִּבּוּר', 'dibur', 'speech, speaking', 'masculine', 'CiCCuC'),
      noun('דּוֹבֵר', 'dover', 'spokesperson', 'masculine', 'CoCeC'),
    ],
  },
  {
    root: 'אהב',
    meaning: 'love',
    words: [
      verb({ he: 'אָהַב', tr: 'ahav', en: 'to love; to like', binyan: 'paal', pattern: 'CaCaC', inf: 'לֶאֱהוֹב', ms: 'אוֹהֵב', fs: 'אוֹהֶבֶת', en3s: 'loves' }),
      noun('אַהֲבָה', 'ahava', 'love', 'feminine', 'CaCaCa'),
      adjective('אָהוּב', 'אֲהוּבָה', 'ahuv', 'beloved, dear', 'CaCuC'),
      adjective('מְאוֹהָב', 'מְאוֹהֶבֶת', "me'ohav", 'in love', 'meCuCaC'),
    ],
  },
  {
    root: 'ישב',
    meaning: 'sitting; settling down',
    words: [
      verb({ he: 'יָשַׁב', tr: 'yashav', en: 'to sit', binyan: 'paal', pattern: 'CaCaC', inf: 'לָשֶׁבֶת', ms: 'יוֹשֵׁב', fs: 'יוֹשֶׁבֶת', en3s: 'sits' }),
      noun('יְשִׁיבָה', 'yeshiva', 'meeting; yeshiva', 'feminine', 'CCiCa'),
      noun('מוֹשָׁב', 'moshav', 'seat; farming village', 'masculine', 'moCaC'),
      noun('תּוֹשָׁב', 'toshav', 'resident', 'masculine', 'toCaC'),
      noun('יִשּׁוּב', 'yishuv', 'settlement, community', 'masculine', 'CiCCuC'),
    ],
  },
  {
    root: 'עבד',
    meaning: 'work',
    words: [
      verb({ he: 'עָבַד', tr: 'avad', en: 'to work', binyan: 'paal', pattern: 'CaCaC', inf: 'לַעֲבוֹד', ms: 'עוֹבֵד', fs: 'עוֹבֶדֶת', en3s: 'works' }),
      noun('עֲבוֹדָה', 'avoda', 'work; job', 'feminine', 'CaCoCa'),
      noun('עוֹבֵד', 'oved', 'worker, employee', 'masculine', 'CoCeC'),
      noun('מַעְבָּדָה', "ma'bada", 'laboratory', 'feminine', 'maCCaCa'),
    ],
  },
  {
    root: 'שמר',
    meaning: 'guarding, keeping',
    words: [
      verb({ he: 'שָׁמַר', tr: 'shamar', en: 'to guard, to keep', binyan: 'paal', pattern: 'CaCaC', inf: 'לִשְׁמוֹר', ms: 'שׁוֹמֵר', fs: 'שׁוֹמֶרֶת', en3s: 'guards' }),
      noun('שׁוֹמֵר', 'shomer', 'guard, watchman', 'masculine', 'CoCeC'),
      noun('מִשְׁמָר', 'mishmar', 'guard unit; watch (shift)', 'masculine', 'miCCaC'),
      noun('שִׁמּוּר', 'shimur', 'preservation, conservation', 'masculine', 'CiCCuC'),
    ],
  },
  {
    root: 'ספר',
    meaning: 'counting; telling; books',
    words: [
      verb({ he: 'סָפַר', tr: 'safar', en: 'to count', binyan: 'paal', pattern: 'CaCaC', inf: 'לִסְפּוֹר', ms: 'סוֹפֵר', fs: 'סוֹפֶרֶת', en3s: 'counts' }),
      verb({ he: 'סִפֵּר', tr: 'siper', en: 'to tell (a story)', binyan: 'piel', pattern: 'CiCeC', inf: 'לְסַפֵּר', ms: 'מְסַפֵּר', fs: 'מְסַפֶּרֶת', en3s: 'tells' }),
      noun('סֵפֶר', 'sefer', 'book', 'masculine', 'CeCeC'),
      noun('סִפּוּר', 'sipur', 'story', 'masculine', 'CiCCuC'),
      noun('סִפְרִיָּה', 'sifriya', 'library', 'feminine', 'CiCCiya'),
      noun('מִסְפָּר', 'mispar', 'number', 'masculine', 'miCCaC'),
    ],
  },
  {
    root: 'גדל',
    meaning: 'growing; size',
    words: [
      verb({ he: 'גָּדַל', tr: 'gadal', en: 'to grow (up)', binyan: 'paal', pattern: 'CaCaC', inf: 'לִגְדּוֹל', ms: 'גָּדֵל', fs: 'גְּדֵלָה', en3s: 'grows' }),
      verb({ he: 'גִּדֵּל', tr: 'gidel', en: 'to raise, to grow (something)', binyan: 'piel', pattern: 'CiCeC', inf: 'לְגַדֵּל', ms: 'מְגַדֵּל', fs: 'מְגַדֶּלֶת', en3s: 'raises' }),
      adjective('גָּדוֹל', 'גְּדוֹלָה', 'gadol', 'big, large', 'CaCoC'),
      noun('גּוֹדֶל', 'godel', 'size', 'masculine', 'CoCeC'),
      noun('מִגְדָּל', 'migdal', 'tower', 'masculine', 'miCCaC'),
    ],
  },
  {
    root: 'קטנ',
    meaning: 'smallness',
    words: [
      adjective('קָטָן', 'קְטַנָּה', 'katan', 'small, little', 'CaCaC'),
      adjective('קְטַנְטַן', 'קְטַנְטַנָּה', 'ktantan', 'tiny'),
      verb({ he: 'הִקְטִין', tr: 'hiktin', en: 'to make smaller, to reduce', binyan: 'hifil', pattern: 'hiCCiC', inf: 'לְהַקְטִין', ms: 'מַקְטִין', fs: 'מַקְטִינָה', en3s: 'reduces' }),
      noun('הַקְטָנָה', 'haktana', 'reduction', 'feminine', 'haCCaCa'),
    ],
  },
  {
    root: 'שמח',
    meaning: 'joy, gladness',
    words: [
      adjective('שָׂמֵחַ', 'שְׂמֵחָה', 'sameakh', 'happy, glad', 'CaCeC'),
      verb({ he: 'שָׂמַח', tr: 'samakh', en: 'to be glad, to rejoice', binyan: 'paal', pattern: 'CaCaC', inf: 'לִשְׂמוֹחַ', ms: 'שָׂמֵחַ', fs: 'שְׂמֵחָה', en3s: 'is glad' }),
      noun('שִׂמְחָה', 'simkha', 'joy; a celebration', 'feminine', 'CiCCa'),
      verb({ he: 'שִׂמֵּחַ', tr: 'simeakh', en: 'to make (someone) happy', binyan: 'piel', pattern: 'CiCeC', inf: 'לְשַׂמֵּחַ', ms: 'מְשַׂמֵּחַ', fs: 'מְשַׂמַּחַת', en3s: 'cheers up' }),
    ],
  },
  {
    root: 'ראה',
    meaning: 'seeing',
    words: [
      verb({ he: 'רָאָה', tr: "ra'a", en: 'to see', binyan: 'paal', pattern: 'CaCaC', inf: 'לִרְאוֹת', ms: 'רוֹאֶה', fs: 'רוֹאָה', en3s: 'sees' }),
      verb({ he: 'הֶרְאָה', tr: "her'a", en: 'to show', binyan: 'hifil', pattern: 'hiCCiC', inf: 'לְהַרְאוֹת', ms: 'מַרְאֶה', fs: 'מַרְאָה', en3s: 'shows' }),
      noun('מַרְאֶה', "mar'e", 'look, appearance; view', 'masculine', 'maCCe'),
      noun('מַרְאָה', "mar'a", 'mirror', 'feminine', 'maCCa'),
      noun('רְאִיָּה', "re'iya", 'eyesight, vision', 'feminine', 'CCiya'),
    ],
  },
  {
    root: 'ידע',
    meaning: 'knowing',
    words: [
      verb({ he: 'יָדַע', tr: 'yada', en: 'to know', binyan: 'paal', pattern: 'CaCaC', inf: 'לָדַעַת', ms: 'יוֹדֵעַ', fs: 'יוֹדַעַת', en3s: 'knows' }),
      noun('מֵידָע', 'meida', 'information', 'masculine', 'meCaC'),
      noun('מַדָּע', 'mada', 'science', 'masculine', 'maCaC'),
      noun('יְדִיעָה', "yedi'a", 'a piece of news; knowledge', 'feminine', 'CCiCa'),
      verb({ he: 'הוֹדִיעַ', tr: "hodi'a", en: 'to let know, to announce', binyan: 'hifil', pattern: 'hoCiC', inf: 'לְהוֹדִיעַ', ms: 'מוֹדִיעַ', fs: 'מוֹדִיעָה', en3s: 'announces' }),
    ],
  },
  {
    root: 'נתנ',
    meaning: 'giving',
    words: [
      verb({ he: 'נָתַן', tr: 'natan', en: 'to give', binyan: 'paal', pattern: 'CaCaC', inf: 'לָתֵת', ms: 'נוֹתֵן', fs: 'נוֹתֶנֶת', en3s: 'gives' }),
      noun('מַתָּנָה', 'matana', 'present, gift', 'feminine', 'maCaCa'),
      noun('נָתוּן', 'natun', 'a given fact; data point', 'masculine', 'CaCuC'),
      noun('מַתָּן', 'matan', 'the giving (of something)', 'masculine', 'maCaC'),
    ],
  },
  {
    root: 'חשב',
    meaning: 'thinking; calculating',
    words: [
      verb({ he: 'חָשַׁב', tr: 'khashav', en: 'to think', binyan: 'paal', pattern: 'CaCaC', inf: 'לַחְשׁוֹב', ms: 'חוֹשֵׁב', fs: 'חוֹשֶׁבֶת', en3s: 'thinks' }),
      verb({ he: 'חִשֵּׁב', tr: 'khishev', en: 'to calculate', binyan: 'piel', pattern: 'CiCeC', inf: 'לְחַשֵּׁב', ms: 'מְחַשֵּׁב', fs: 'מְחַשֶּׁבֶת', en3s: 'calculates' }),
      noun('מַחְשָׁבָה', 'makhshava', 'thought', 'feminine', 'maCCaCa'),
      noun('מַחְשֵׁב', 'makhshev', 'computer', 'masculine', 'maCCeC'),
      noun('חֶשְׁבּוֹן', 'kheshbon', 'bill; account; arithmetic', 'masculine', 'CeCCon'),
      adjective('חָשׁוּב', 'חֲשׁוּבָה', 'khashuv', 'important', 'CaCuC'),
    ],
  },
  {
    root: 'סגר',
    meaning: 'closing, shutting',
    words: [
      verb({ he: 'סָגַר', tr: 'sagar', en: 'to close, to shut', binyan: 'paal', pattern: 'CaCaC', inf: 'לִסְגּוֹר', ms: 'סוֹגֵר', fs: 'סוֹגֶרֶת', en3s: 'closes' }),
      verb({ he: 'נִסְגַּר', tr: 'nisgar', en: 'to close (by itself), to be shut', binyan: 'nifal', pattern: 'niCCaC', inf: 'לְהִסָּגֵר', ms: 'נִסְגָּר', fs: 'נִסְגֶּרֶת', en3s: 'shuts' }),
      adjective('סָגוּר', 'סְגוּרָה', 'sagur', 'closed, shut', 'CaCuC'),
      noun('סֶגֶר', 'seger', 'lockdown, closure', 'masculine', 'CeCeC'),
      noun('מִסְגֶּרֶת', 'misgeret', 'frame; framework', 'feminine', 'miCCeCet'),
    ],
  },
  {
    root: 'פתח',
    meaning: 'opening',
    words: [
      verb({ he: 'פָּתַח', tr: 'patakh', en: 'to open', binyan: 'paal', pattern: 'CaCaC', inf: 'לִפְתּוֹחַ', ms: 'פּוֹתֵחַ', fs: 'פּוֹתַחַת', en3s: 'opens' }),
      adjective('פָּתוּחַ', 'פְּתוּחָה', 'patuakh', 'open', 'CaCuC'),
      noun('מַפְתֵּחַ', "mafte'akh", 'key', 'masculine', 'maCCeC'),
      noun('פֶּתַח', 'petakh', 'opening, doorway', 'masculine', 'CeCaC'),
      noun('פְּתִיחָה', 'ptikha', 'opening (the act); start', 'feminine', 'CCiCa'),
    ],
  },
  {
    root: 'רצה',
    meaning: 'wanting, will',
    words: [
      verb({ he: 'רָצָה', tr: 'ratsa', en: 'to want', binyan: 'paal', pattern: 'CaCaC', inf: 'לִרְצוֹת', ms: 'רוֹצֶה', fs: 'רוֹצָה', en3s: 'wants' }),
      noun('רָצוֹן', 'ratson', 'will, wish', 'masculine', 'CaCon'),
      adjective('רָצוּי', 'רְצוּיָה', 'ratsuy', 'desirable, welcome', 'CaCuC'),
      adjective('מְרוּצֶּה', 'מְרוּצָּה', 'merutse', 'satisfied, pleased', 'meCuCe'),
    ],
  },
  {
    root: 'עזר',
    meaning: 'helping',
    words: [
      verb({ he: 'עָזַר', tr: 'azar', en: 'to help', binyan: 'paal', pattern: 'CaCaC', inf: 'לַעֲזוֹר', ms: 'עוֹזֵר', fs: 'עוֹזֶרֶת', en3s: 'helps' }),
      noun('עֶזְרָה', 'ezra', 'help, assistance', 'feminine', 'CeCCa'),
      noun('עוֹזֵר', 'ozer', 'assistant, helper', 'masculine', 'CoCeC'),
      verb({ he: 'נֶעֱזַר', tr: "ne'ezar", en: 'to get help (from), to make use of', binyan: 'nifal', pattern: 'niCCaC', inf: 'לְהֵעָזֵר', ms: 'נֶעֱזָר', fs: 'נֶעֱזֶרֶת', en3s: 'gets help' }),
    ],
  },
  {
    root: 'שאל',
    meaning: 'asking; borrowing',
    words: [
      verb({ he: 'שָׁאַל', tr: "sha'al", en: 'to ask; to borrow', binyan: 'paal', pattern: 'CaCaC', inf: 'לִשְׁאוֹל', ms: 'שׁוֹאֵל', fs: 'שׁוֹאֶלֶת', en3s: 'asks' }),
      noun('שְׁאֵלָה', "she'ela", 'question', 'feminine', 'CCeCa'),
      noun('שְׁאֵלוֹן', "she'elon", 'questionnaire', 'masculine', 'CCeCon'),
      verb({ he: 'הִשְׁאִיל', tr: "hish'il", en: 'to lend', binyan: 'hifil', pattern: 'hiCCiC', inf: 'לְהַשְׁאִיל', ms: 'מַשְׁאִיל', fs: 'מַשְׁאִילָה', en3s: 'lends' }),
    ],
  },
  {
    root: 'יצא',
    meaning: 'going out',
    words: [
      verb({ he: 'יָצָא', tr: 'yatsa', en: 'to go out, to leave', binyan: 'paal', pattern: 'CaCaC', inf: 'לָצֵאת', ms: 'יוֹצֵא', fs: 'יוֹצֵאת', en3s: 'goes out' }),
      noun('יְצִיאָה', "yetsi'a", 'exit; going out', 'feminine', 'CCiCa'),
      verb({ he: 'הוֹצִיא', tr: 'hotsi', en: 'to take out; to spend (money)', binyan: 'hifil', pattern: 'hoCiC', inf: 'לְהוֹצִיא', ms: 'מוֹצִיא', fs: 'מוֹצִיאָה', en3s: 'takes out' }),
      noun('הוֹצָאָה', "hotsa'a", 'expense; publishing house', 'feminine', 'hoCaCa'),
      noun('מוֹצָא', 'motsa', 'origin, background', 'masculine', 'moCaC'),
    ],
  },
  {
    root: 'בנה',
    meaning: 'building',
    words: [
      verb({ he: 'בָּנָה', tr: 'bana', en: 'to build', binyan: 'paal', pattern: 'CaCaC', inf: 'לִבְנוֹת', ms: 'בּוֹנֶה', fs: 'בּוֹנָה', en3s: 'builds' }),
      noun('בִּנְיָן', 'binyan', 'building; verb pattern (binyan)', 'masculine', 'CiCCan'),
      noun('מִבְנֶה', 'mivne', 'structure', 'masculine', 'miCCe'),
      noun('בַּנַּאי', 'banay', 'builder, construction worker', 'masculine', 'CaCCay'),
      adjective('בָּנוּי', 'בְּנוּיָה', 'banuy', 'built; made of', 'CaCuC'),
    ],
  },
  {
    root: 'גור',
    meaning: 'living somewhere, dwelling',
    words: [
      verb({ he: 'גָּר', tr: 'gar', en: 'to live (somewhere), to reside', binyan: 'paal', pattern: 'CaC', inf: 'לָגוּר', ms: 'גָּר', fs: 'גָּרָה', en3s: 'lives' }),
      noun('מְגוּרִים', 'megurim', 'housing, living quarters (plural)', 'masculine'),
      verb({ he: 'הִתְגּוֹרֵר', tr: 'hitgorer', en: 'to reside, to make one’s home', binyan: 'hitpael', pattern: 'hitCoCeC', inf: 'לְהִתְגּוֹרֵר', ms: 'מִתְגּוֹרֵר', fs: 'מִתְגּוֹרֶרֶת', en3s: 'resides' }),
      noun('גֵּר', 'ger', 'stranger, newcomer; convert', 'masculine'),
    ],
  },
  {
    root: 'שלמ',
    meaning: 'wholeness, peace; paying',
    words: [
      noun('שָׁלוֹם', 'shalom', 'peace; hello, goodbye', 'masculine', 'CaCoC'),
      adjective('שָׁלֵם', 'שְׁלֵמָה', 'shalem', 'whole, complete', 'CaCeC'),
      verb({ he: 'שִׁלֵּם', tr: 'shilem', en: 'to pay', binyan: 'piel', pattern: 'CiCeC', inf: 'לְשַׁלֵּם', ms: 'מְשַׁלֵּם', fs: 'מְשַׁלֶּמֶת', en3s: 'pays' }),
      noun('תַּשְׁלוּם', 'tashlum', 'payment', 'masculine', 'taCCuC'),
      verb({ he: 'הִשְׁלִים', tr: 'hishlim', en: 'to complete; to make peace', binyan: 'hifil', pattern: 'hiCCiC', inf: 'לְהַשְׁלִים', ms: 'מַשְׁלִים', fs: 'מַשְׁלִימָה', en3s: 'completes' }),
    ],
  },
  {
    root: 'טוב',
    meaning: 'goodness',
    words: [
      adjective('טוֹב', 'טוֹבָה', 'tov', 'good'),
      noun('טוֹבָה', 'tova', 'favor, kindness', 'feminine'),
      noun('טוּב', 'tuv', 'goodness, the best of', 'masculine'),
    ],
  },
  {
    root: 'יפה',
    meaning: 'beauty',
    words: [
      adjective('יָפֶה', 'יָפָה', 'yafe', 'beautiful, pretty; nice', 'CaCe'),
      noun('יוֹפִי', 'yofi', 'beauty', 'masculine', 'CoCi'),
      verb({ he: 'יִפָּה', tr: 'yipa', en: 'to make beautiful', binyan: 'piel', pattern: 'CiCeC', inf: 'לְיַפּוֹת', ms: 'מְיַפֶּה', fs: 'מְיַפָּה', en3s: 'beautifies' }),
    ],
  },
  {
    root: 'שמע',
    meaning: 'hearing',
    words: [
      verb({ he: 'שָׁמַע', tr: 'shama', en: 'to hear; to listen', binyan: 'paal', pattern: 'CaCaC', inf: 'לִשְׁמוֹעַ', ms: 'שׁוֹמֵעַ', fs: 'שׁוֹמַעַת', en3s: 'hears' }),
      noun('שְׁמוּעָה', "shmu'a", 'rumor', 'feminine', 'CCuCa'),
      noun('מַשְׁמָעוּת', "mashma'ut", 'meaning, significance', 'feminine', 'maCCaCut'),
      verb({ he: 'הִשְׁמִיעַ', tr: "hishmi'a", en: 'to play (a sound); to voice', binyan: 'hifil', pattern: 'hiCCiC', inf: 'לְהַשְׁמִיעַ', ms: 'מַשְׁמִיעַ', fs: 'מַשְׁמִיעָה', en3s: 'plays (a sound)' }),
    ],
  },
  {
    root: 'נסע',
    meaning: 'traveling',
    words: [
      verb({ he: 'נָסַע', tr: 'nasa', en: 'to travel, to ride', binyan: 'paal', pattern: 'CaCaC', inf: 'לִנְסוֹעַ', ms: 'נוֹסֵעַ', fs: 'נוֹסַעַת', en3s: 'travels' }),
      noun('נְסִיעָה', "nesi'a", 'trip, ride', 'feminine', 'CCiCa'),
      noun('נוֹסֵעַ', "nose'a", 'passenger', 'masculine', 'CoCeC'),
      noun('מַסָּע', 'masa', 'journey', 'masculine', 'maCaC'),
    ],
  },
  {
    root: 'שיר',
    meaning: 'song, singing',
    words: [
      verb({ he: 'שָׁר', tr: 'shar', en: 'to sing', binyan: 'paal', pattern: 'CaC', inf: 'לָשִׁיר', ms: 'שָׁר', fs: 'שָׁרָה', en3s: 'sings' }),
      noun('שִׁיר', 'shir', 'song; poem', 'masculine'),
      noun('שִׁירָה', 'shira', 'singing; poetry', 'feminine'),
      noun('מְשׁוֹרֵר', 'meshorer', 'poet', 'masculine', 'meCoCeC'),
    ],
  },
];

/** The built-in root families, in display order. Deeply frozen. */
export const ROOT_FAMILIES: readonly RootFamily[] = deepFreeze(families);
