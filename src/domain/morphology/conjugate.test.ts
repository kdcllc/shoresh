import { describe, expect, it } from 'vitest';
import { ROOT_FAMILIES } from '../seed/rootFamilies';
import type { Binyan } from '../types';
import { conjugate } from './conjugate';
import { classify, defaultFacts } from './rootClass';
import { RULE_NOTES } from './ruleNotes';
import { findVerbFacts } from './verbFacts';
import { FORM_SLOTS, type FormSlot, type VerbFacts, type VerbForm } from './types';

const nfc = (s: string) => s.normalize('NFC');

function table(root: string, binyan: Binyan, given?: Partial<VerbFacts>) {
  const r = conjugate(root, binyan, given);
  if (!r.ok) throw new Error(`${root}/${binyan}: ${r.reason}`);
  return r.conjugation;
}
const form = (root: string, binyan: Binyan, slot: FormSlot, given?: Partial<VerbFacts>) =>
  table(root, binyan, given).forms[slot]?.hebrew;

describe('the 48 built-in verbs', () => {
  const verbs = ROOT_FAMILIES.flatMap((f) =>
    f.words.filter((w) => w.partOfSpeech === 'verb').map((w) => ({ root: f.root, word: w })),
  );

  it('has 48 verbs to check', () => {
    expect(verbs).toHaveLength(48);
  });

  it.each(verbs.map((v) => [`${v.root}/${v.word.binyan}`, v] as const))('%s matches the seed', (_name, v) => {
    const binyan = v.word.binyan as Binyan;
    const t = table(v.root, binyan);
    expect(t.guessed).toEqual([]);
    const seed = v.word.forms ?? {};
    expect(t.forms.infinitive?.hebrew).toBe(nfc(seed.infinitive ?? ''));
    expect(t.forms.presentMs?.hebrew).toBe(nfc(seed.presentMs ?? ''));
    expect(t.forms.presentFs?.hebrew).toBe(nfc(seed.presentFs ?? ''));
    expect(t.forms.past3ms?.hebrew).toBe(nfc(v.word.hebrew));
  });
});

/** Reference rows for pa'al: infinitive | present | past | future | imperative (formal forms left out). */
const PAAL_TABLES: readonly (readonly [string, string])[] = [
  ['עבד', 'לַעֲבוֹד | עוֹבֵד עוֹבֶדֶת עוֹבְדִים עוֹבְדוֹת | עָבַדְתִּי עָבַדְתָּ עָבַדְתְּ עָבַד עָבְדָה עָבַדְנוּ עֲבַדְתֶּם עֲבַדְתֶּן עָבְדוּ | אֶעֱבוֹד תַּעֲבוֹד תַּעַבְדִי יַעֲבוֹד תַּעֲבוֹד נַעֲבוֹד תַּעַבְדוּ תַּעֲבוֹדְנָה יַעַבְדוּ | עֲבוֹד עִבְדִי עִבְדוּ'],
  ['אכל', 'לֶאֱכוֹל | אוֹכֵל אוֹכֶלֶת אוֹכְלִים אוֹכְלוֹת | אָכַלְתִּי אָכַלְתָּ אָכַלְתְּ אָכַל אָכְלָה אָכַלְנוּ אֲכַלְתֶּם אֲכַלְתֶּן אָכְלוּ | אוֹכַל תֹּאכַל תֹּאכְלִי יֹאכַל תֹּאכַל נֹאכַל תֹּאכְלוּ תֹּאכַלְנָה יֹאכְלוּ | אֱכוֹל אִכְלִי אִכְלוּ'],
  ['שאל', 'לִשְׁאוֹל | שׁוֹאֵל שׁוֹאֶלֶת שׁוֹאֲלִים שׁוֹאֲלוֹת | שָׁאַלְתִּי שָׁאַלְתָּ שָׁאַלְתְּ שָׁאַל שָׁאֲלָה שָׁאַלְנוּ שְׁאַלְתֶּם שְׁאַלְתֶּן שָׁאֲלוּ | אֶשְׁאַל תִּשְׁאַל תִּשְׁאֲלִי יִשְׁאַל תִּשְׁאַל נִשְׁאַל תִּשְׁאֲלוּ תִּשְׁאַלְנָה יִשְׁאֲלוּ | שְׁאַל שַׁאֲלִי שַׁאֲלוּ'],
  ['שמע', 'לִשְׁמוֹעַ | שׁוֹמֵעַ שׁוֹמַעַת שׁוֹמְעִים שׁוֹמְעוֹת | שָׁמַעְתִּי שָׁמַעְתָּ שָׁמַעְתְּ שָׁמַע שָׁמְעָה שָׁמַעְנוּ שְׁמַעְתֶּם שְׁמַעְתֶּן שָׁמְעוּ | אֶשְׁמַע תִּשְׁמַע תִּשְׁמְעִי יִשְׁמַע תִּשְׁמַע נִשְׁמַע תִּשְׁמְעוּ תִּשְׁמַעְנָה יִשְׁמְעוּ | שְׁמַע שִׁמְעִי שִׁמְעוּ'],
  ['בנה', 'לִבְנוֹת | בּוֹנֶה בּוֹנָה בּוֹנִים בּוֹנוֹת | בָּנִיתִי בָּנִיתָ בָּנִית בָּנָה בָּנְתָה בָּנִינוּ בְּנִיתֶם בְּנִיתֶן בָּנוּ | אֶבְנֶה תִּבְנֶה תִּבְנִי יִבְנֶה תִּבְנֶה נִבְנֶה תִּבְנוּ תִּבְנֶינָה יִבְנוּ | בְּנֵה בְּנִי בְּנוּ'],
  ['נסע', 'לִנְסוֹעַ | נוֹסֵעַ נוֹסַעַת נוֹסְעִים נוֹסְעוֹת | נָסַעְתִּי נָסַעְתָּ נָסַעְתְּ נָסַע נָסְעָה נָסַעְנוּ נְסַעְתֶּם נְסַעְתֶּן נָסְעוּ | אֶסַּע תִּסַּע תִּסְּעִי יִסַּע תִּסַּע נִסַּע תִּסְּעוּ תִּסַּעְנָה יִסְּעוּ | סַע סְעִי סְעוּ'],
  ['ישב', 'לָשֶׁבֶת | יוֹשֵׁב יוֹשֶׁבֶת יוֹשְׁבִים יוֹשְׁבוֹת | יָשַׁבְתִּי יָשַׁבְתָּ יָשַׁבְתְּ יָשַׁב יָשְׁבָה יָשַׁבְנוּ יְשַׁבְתֶּם יְשַׁבְתֶּן יָשְׁבוּ | אֵשֵׁב תֵּשֵׁב תֵּשְׁבִי יֵשֵׁב תֵּשֵׁב נֵשֵׁב תֵּשְׁבוּ תֵּשַׁבְנָה יֵשְׁבוּ | שֵׁב שְׁבִי שְׁבוּ'],
  ['גור', 'לָגוּר | גָּר גָּרָה גָּרִים גָּרוֹת | גַּרְתִּי גַּרְתָּ גַּרְתְּ גָּר גָּרָה גַּרְנוּ גַּרְתֶּם גַּרְתֶּן גָּרוּ | אָגוּר תָּגוּר תָּגוּרִי יָגוּר תָּגוּר נָגוּר תָּגוּרוּ תָּגוּרְנָה יָגוּרוּ | גּוּר גּוּרִי גּוּרוּ'],
];

const PAAL_PAST: FormSlot[] = ['past1s', 'past2ms', 'past2fs', 'past3ms', 'past3fs', 'past1p', 'past2mp', 'past2fp', 'past3p'];
const PAAL_FUTURE: (FormSlot | null)[] = ['future1s', 'future2ms', 'future2fs', 'future3ms', 'future3fs', 'future1p', 'future2mp', null, 'future3mp'];

describe("pa'al reference tables", () => {
  it.each(PAAL_TABLES.map(([root, text]) => [root, text] as const))('%s', (root, text) => {
    const [inf, pres, past, fut, imp] = text.split('|').map((p) => p.trim().split(/\s+/)) as [string[], string[], string[], string[], string[]];
    const expected: Partial<Record<FormSlot, string>> = { infinitive: inf[0] as string };
    (['presentMs', 'presentFs', 'presentMp', 'presentFp'] as const).forEach((s, i) => (expected[s] = pres[i] as string));
    PAAL_PAST.forEach((s, i) => (expected[s] = past[i] as string));
    PAAL_FUTURE.forEach((s, i) => {
      if (s) expected[s] = fut[i] as string;
    });
    (['imperativeMs', 'imperativeFs', 'imperativeP'] as const).forEach((s, i) => (expected[s] = imp[i] as string));
    const t = table(root, 'paal');
    for (const [slot, hebrew] of Object.entries(expected)) {
      expect(t.forms[slot as FormSlot]?.hebrew, `${root} ${slot}`).toBe(nfc(hebrew));
    }
  });

  it('keeps the dot of a merged first נ before a shva, and never puts patah under a last ח or ע in the 2fs past', () => {
    expect(form('נסע', 'paal', 'future3mp')).toBe(nfc('יִסְּעוּ'));
    expect(form('נסע', 'paal', 'future2mp')).toBe(nfc('תִּסְּעוּ'));
    expect(form('נסע', 'paal', 'future2fs')).toBe(nfc('תִּסְּעִי'));
    expect(form('נסע', 'paal', 'past2fs')).toBe(nfc('נָסַעְתְּ'));
    expect(form('שמע', 'paal', 'past2fs')).toBe(nfc('שָׁמַעְתְּ'));
  });
});

/** Own copy of the 36 verbs of the reference table: root, binyan, facts, then nine slots (`-` left out). */
const WEAK: readonly (readonly [string, Binyan, Partial<VerbFacts>, Partial<Record<FormSlot, string>>])[] = [
  ['לקח', 'paal', { irregular: 'lakach' }, { infinitive: 'לָקַחַת', presentMs: 'לוֹקֵחַ', presentFs: 'לוֹקַחַת', past1s: 'לָקַחְתִּי', past3ms: 'לָקַח', past3fs: 'לָקְחָה', future3ms: 'יִקַּח', future3mp: 'יִקְּחוּ', imperativeMs: 'קַח' }],
  ['אמר', 'paal', { irregular: 'amar' }, { infinitive: 'לוֹמַר', presentMs: 'אוֹמֵר', presentFs: 'אוֹמֶרֶת', past1s: 'אָמַרְתִּי', past3ms: 'אָמַר', past3fs: 'אָמְרָה', future3ms: 'יֹאמַר', future3mp: 'יֹאמְרוּ', imperativeMs: 'אֱמוֹר' }],
  ['היה', 'paal', { irregular: 'haya' }, { infinitive: 'לִהְיוֹת', past1s: 'הָיִיתִי', past3ms: 'הָיָה', past3fs: 'הָיְתָה', future3ms: 'יִהְיֶה', future3mp: 'יִהְיוּ', imperativeMs: 'הֱיֵה' }],
  ['יכל', 'paal', { irregular: 'yakhol' }, { presentMs: 'יָכוֹל', presentFs: 'יְכוֹלָה', past1s: 'יָכוֹלְתִּי', past3ms: 'יָכוֹל', past3fs: 'יָכְלָה', future3ms: 'יוּכַל', future3mp: 'יוּכְלוּ' }],
  ['הלכ', 'paal', { irregular: 'halakh' }, { infinitive: 'לָלֶכֶת', presentMs: 'הוֹלֵךְ', presentFs: 'הוֹלֶכֶת', past1s: 'הָלַכְתִּי', past3ms: 'הָלַךְ', past3fs: 'הָלְכָה', future3ms: 'יֵלֵךְ', future3mp: 'יֵלְכוּ', imperativeMs: 'לֵךְ' }],
  ['נתנ', 'paal', { irregular: 'natan' }, { infinitive: 'לָתֵת', presentMs: 'נוֹתֵן', presentFs: 'נוֹתֶנֶת', past1s: 'נָתַתִּי', past3ms: 'נָתַן', past3fs: 'נָתְנָה', future3ms: 'יִתֵּן', future3mp: 'יִתְּנוּ', imperativeMs: 'תֵּן' }],
  ['קרא', 'paal', {  }, { infinitive: 'לִקְרוֹא', presentMs: 'קוֹרֵא', presentFs: 'קוֹרֵאת', past1s: 'קָרָאתִי', past3ms: 'קָרָא', past3fs: 'קָרְאָה', future3ms: 'יִקְרָא', future3mp: 'יִקְרְאוּ', imperativeMs: 'קְרָא' }],
  ['מצא', 'nifal', {  }, { infinitive: 'לְהִמָּצֵא', presentMs: 'נִמְצָא', presentFs: 'נִמְצֵאת', past1s: 'נִמְצֵאתִי', past3ms: 'נִמְצָא', past3fs: 'נִמְצְאָה', future3ms: 'יִמָּצֵא', future3mp: 'יִמָּצְאוּ', imperativeMs: 'הִמָּצֵא' }],
  ['נפל', 'paal', { infinitive: 'merged' }, { infinitive: 'לִפּוֹל', presentMs: 'נוֹפֵל', presentFs: 'נוֹפֶלֶת', past1s: 'נָפַלְתִּי', past3ms: 'נָפַל', past3fs: 'נָפְלָה', future3ms: 'יִפּוֹל', future3mp: 'יִפְּלוּ', imperativeMs: 'נְפוֹל' }],
  ['נשא', 'paal', { infinitive: 'short', sin: [1] }, { infinitive: 'לָשֵׂאת', presentMs: 'נוֹשֵׂא', presentFs: 'נוֹשֵׂאת', past1s: 'נָשָׂאתִי', past3ms: 'נָשָׂא', past3fs: 'נָשְׂאָה', future3ms: 'יִשָּׂא', future3mp: 'יִשְּׂאוּ', imperativeMs: 'שָׂא' }],
  ['נגע', 'paal', { infinitive: 'short' }, { infinitive: 'לָגַעַת', presentMs: 'נוֹגֵעַ', presentFs: 'נוֹגַעַת', past1s: 'נָגַעְתִּי', past3ms: 'נָגַע', past3fs: 'נָגְעָה', future3ms: 'יִגַּע', future3mp: 'יִגְּעוּ', imperativeMs: 'גַּע' }],
  ['נכר', 'hifil', {  }, { infinitive: 'לְהַכִּיר', presentMs: 'מַכִּיר', presentFs: 'מַכִּירָה', past1s: 'הִכַּרְתִּי', past3ms: 'הִכִּיר', past3fs: 'הִכִּירָה', future3ms: 'יַכִּיר', future3mp: 'יַכִּירוּ', imperativeMs: 'הַכֵּר' }],
  ['בוא', 'paal', { middleVowel: 'o' }, { infinitive: 'לָבוֹא', presentMs: 'בָּא', presentFs: 'בָּאָה', past1s: 'בָּאתִי', past3ms: 'בָּא', past3fs: 'בָּאָה', future3ms: 'יָבוֹא', future3mp: 'יָבוֹאוּ', imperativeMs: 'בּוֹא' }],
  ['בוא', 'hifil', {  }, { infinitive: 'לְהָבִיא', presentMs: 'מֵבִיא', presentFs: 'מְבִיאָה', past1s: 'הֵבֵאתִי', past3ms: 'הֵבִיא', past3fs: 'הֵבִיאָה', future3ms: 'יָבִיא', future3mp: 'יָבִיאוּ', imperativeMs: 'הָבֵא' }],
  ['קומ', 'hifil', {  }, { infinitive: 'לְהָקִים', presentMs: 'מֵקִים', presentFs: 'מְקִימָה', past1s: 'הֵקַמְתִּי', past3ms: 'הֵקִים', past3fs: 'הֵקִימָה', future3ms: 'יָקִים', future3mp: 'יָקִימוּ', imperativeMs: 'הָקֵם' }],
  ['קומ', 'piel', { intensive: 'doubled' }, { infinitive: 'לְקַיֵּם', presentMs: 'מְקַיֵּם', presentFs: 'מְקַיֶּמֶת', past1s: 'קִיַּמְתִּי', past3ms: 'קִיֵּם', past3fs: 'קִיְּמָה', future3ms: 'יְקַיֵּם', future3mp: 'יְקַיְּמוּ', imperativeMs: 'קַיֵּם' }],
  ['חזר', 'paal', { firstGuttural: 'open' }, { infinitive: 'לַחֲזוֹר', presentMs: 'חוֹזֵר', presentFs: 'חוֹזֶרֶת', past1s: 'חָזַרְתִּי', past3ms: 'חָזַר', past3fs: 'חָזְרָה', future3ms: 'יַחֲזוֹר', future3mp: 'יַחַזְרוּ', imperativeMs: 'חֲזוֹר' }],
  ['עזר', 'nifal', {  }, { infinitive: 'לְהֵעָזֵר', presentMs: 'נֶעֱזָר', presentFs: 'נֶעֱזֶרֶת', past1s: 'נֶעֱזַרְתִּי', past3ms: 'נֶעֱזַר', past3fs: 'נֶעֶזְרָה', future3ms: 'יֵעָזֵר', future3mp: 'יֵעָזְרוּ', imperativeMs: 'הֵעָזֵר' }],
  ['רשמ', 'nifal', {  }, { infinitive: 'לְהֵרָשֵׁם', presentMs: 'נִרְשָׁם', presentFs: 'נִרְשֶׁמֶת', past1s: 'נִרְשַׁמְתִּי', past3ms: 'נִרְשַׁם', past3fs: 'נִרְשְׁמָה', future3ms: 'יֵרָשֵׁם', future3mp: 'יֵרָשְׁמוּ', imperativeMs: 'הֵרָשֵׁם' }],
  ['ישנ', 'paal', { firstLetter: 'stays', presentType: 'stativeE' }, { infinitive: 'לִישׁוֹן', presentMs: 'יָשֵׁן', presentFs: 'יְשֵׁנָה', past1s: 'יָשַׁנְתִּי', past3ms: 'יָשַׁן', past3fs: 'יָשְׁנָה', future3ms: 'יִישַׁן', future3mp: 'יִישְׁנוּ' }],
  ['ילד', 'nifal', {  }, { infinitive: 'לְהִוָּלֵד', presentMs: 'נוֹלָד', presentFs: 'נוֹלֶדֶת', past1s: 'נוֹלַדְתִּי', past3ms: 'נוֹלַד', past3fs: 'נוֹלְדָה', future3ms: 'יִוָּלֵד', future3mp: 'יִוָּלְדוּ', imperativeMs: 'הִוָּלֵד' }],
  ['יצג', 'hifil', { firstLetter: 'merges' }, { infinitive: 'לְהַצִּיג', presentMs: 'מַצִּיג', presentFs: 'מַצִּיגָה', past1s: 'הִצַּגְתִּי', past3ms: 'הִצִּיג', past3fs: 'הִצִּיגָה', future3ms: 'יַצִּיג', future3mp: 'יַצִּיגוּ', imperativeMs: 'הַצֵּג' }],
  ['ברכ', 'piel', {  }, { infinitive: 'לְבָרֵךְ', presentMs: 'מְבָרֵךְ', presentFs: 'מְבָרֶכֶת', past1s: 'בֵּרַכְתִּי', past3ms: 'בֵּרֵךְ', past3fs: 'בֵּרְכָה', future3ms: 'יְבָרֵךְ', future3mp: 'יְבָרְכוּ', imperativeMs: 'בָּרֵךְ' }],
  ['נקה', 'piel', {  }, { infinitive: 'לְנַקּוֹת', presentMs: 'מְנַקֶּה', presentFs: 'מְנַקָּה', past1s: 'נִקִּיתִי', past3ms: 'נִקָּה', past3fs: 'נִקְּתָה', future3ms: 'יְנַקֶּה', future3mp: 'יְנַקּוּ', imperativeMs: 'נַקֵּה' }],
  ['נסה', 'hitpael', {  }, { infinitive: 'לְהִתְנַסּוֹת', presentMs: 'מִתְנַסֶּה', presentFs: 'מִתְנַסָּה', past1s: 'הִתְנַסֵּיתִי', past3ms: 'הִתְנַסָּה', past3fs: 'הִתְנַסְּתָה', future3ms: 'יִתְנַסֶּה', future3mp: 'יִתְנַסּוּ', imperativeMs: 'הִתְנַסֵּה' }],
  ['מדד', 'paal', {  }, { infinitive: 'לִמְדּוֹד', presentMs: 'מוֹדֵד', presentFs: 'מוֹדֶדֶת', past1s: 'מָדַדְתִּי', past3ms: 'מָדַד', past3fs: 'מָדְדָה', future3ms: 'יִמְדּוֹד', future3mp: 'יִמְדְּדוּ', imperativeMs: 'מְדוֹד' }],
  ['קלל', 'hifil', {  }, { infinitive: 'לְהָקֵל', presentMs: 'מֵקֵל', presentFs: 'מְקִלָּה', past1s: 'הֵקַלְתִּי', past3ms: 'הֵקֵל', past3fs: 'הֵקֵלָּה', future3ms: 'יָקֵל', future3mp: 'יָקֵלּוּ', imperativeMs: 'הָקֵל' }],
  ['סבב', 'piel', { intensive: 'polel' }, { infinitive: 'לְסוֹבֵב', presentMs: 'מְסוֹבֵב', presentFs: 'מְסוֹבֶבֶת', past1s: 'סוֹבַבְתִּי', past3ms: 'סוֹבֵב', past3fs: 'סוֹבְבָה', future3ms: 'יְסוֹבֵב', future3mp: 'יְסוֹבְבוּ', imperativeMs: 'סוֹבֵב' }],
  ['תרגמ', 'piel', {  }, { infinitive: 'לְתַרְגֵּם', presentMs: 'מְתַרְגֵּם', presentFs: 'מְתַרְגֶּמֶת', past1s: 'תִּרְגַּמְתִּי', past3ms: 'תִּרְגֵּם', past3fs: 'תִּרְגְּמָה', future3ms: 'יְתַרְגֵּם', future3mp: 'יְתַרְגְּמוּ', imperativeMs: 'תַּרְגֵּם' }],
  ['אהב', 'paal', {  }, { infinitive: 'לֶאֱהוֹב', presentMs: 'אוֹהֵב', presentFs: 'אוֹהֶבֶת', past1s: 'אָהַבְתִּי', past3ms: 'אָהַב', past3fs: 'אָהֲבָה', future3ms: 'יֹאהַב', future3mp: 'יֹאהֲבוּ', imperativeMs: 'אֱהַב' }],
  ['בנה', 'nifal', {  }, { infinitive: 'לְהִבָּנוֹת', presentMs: 'נִבְנֶה', presentFs: 'נִבְנֵית', past1s: 'נִבְנֵיתִי', past3ms: 'נִבְנָה', past3fs: 'נִבְנְתָה', future3ms: 'יִבָּנֶה', future3mp: 'יִבָּנוּ', imperativeMs: 'הִבָּנֵה' }],
  ['קוה', 'piel', {  }, { infinitive: 'לְקַוּוֹת', presentMs: 'מְקַוֶּה', presentFs: 'מְקַוָּה', past1s: 'קִוִּיתִי', past3ms: 'קִוָּה', past3fs: 'קִוְּתָה', future3ms: 'יְקַוֶּה', future3mp: 'יְקַוּוּ', imperativeMs: 'קַוֵּה' }],
  ['נוח', 'paal', {  }, { infinitive: 'לָנוּחַ', presentMs: 'נָח', presentFs: 'נָחָה', past1s: 'נַחְתִּי', past3ms: 'נָח', past3fs: 'נָחָה', future3ms: 'יָנוּחַ', future3mp: 'יָנוּחוּ', imperativeMs: 'נוּחַ' }],
  ['חזק', 'paal', { futureVowel: 'a', presentType: 'stativeE' }, { infinitive: 'לַחֲזוֹק', presentMs: 'חָזֵק', presentFs: 'חֲזֵקָה', past1s: 'חָזַקְתִּי', past3ms: 'חָזַק', past3fs: 'חָזְקָה', future3ms: 'יֶחֱזַק', future3mp: 'יֶחֶזְקוּ', imperativeMs: 'חֲזַק' }],
  ['סוג', 'nifal', {  }, { infinitive: 'לְהִסּוֹג', presentMs: 'נָסוֹג', presentFs: 'נְסוֹגָה', past1s: 'נְסוּגוֹתִי', past3ms: 'נָסוֹג', past3fs: 'נָסוֹגָה', future3ms: 'יִסּוֹג', future3mp: 'יִסּוֹגוּ', imperativeMs: 'הִסּוֹג' }],
  ['כונ', 'nifal', {  }, { infinitive: 'לְהִכּוֹן', presentMs: 'נָכוֹן', presentFs: 'נְכוֹנָה', past1s: 'נְכוּנוֹתִי', past3ms: 'נָכוֹן', past3fs: 'נָכוֹנָה', future3ms: 'יִכּוֹן', future3mp: 'יִכּוֹנוּ', imperativeMs: 'הִכּוֹן' }],
];

describe('the reference table of 36 weak verbs', () => {
  it('has 36 rows', () => {
    expect(WEAK).toHaveLength(36);
  });

  it.each(WEAK.map((r) => [`${r[0]}/${r[1]}`, r] as const))('%s', (_name, [root, binyan, facts, cells]) => {
    const t = table(root, binyan, facts);
    for (const [slot, hebrew] of Object.entries(cells)) {
      expect(t.forms[slot as FormSlot]?.hebrew, `${root}/${binyan} ${slot}`).toBe(nfc(hebrew));
    }
  });
});

describe('the entry point', () => {
  it('builds a four-letter root in pi\'el and says no-pattern in pa\'al', () => {
    expect(form('תרגמ', 'piel', 'past3ms')).toBe(nfc('תִּרְגֵּם'));
    expect(form('תרגמ', 'piel', 'presentMs')).toBe(nfc('מְתַרְגֵּם'));
    expect(form('תרגמ', 'piel', 'infinitive')).toBe(nfc('לְתַרְגֵּם'));
    expect(conjugate('תרגמ', 'paal')).toEqual({ ok: false, reason: 'no-pattern' });
    expect(conjugate('תרגמ', 'nifal')).toEqual({ ok: false, reason: 'no-pattern' });
  });

  it('says bad-root for a root that is not Hebrew letters', () => {
    expect(conjugate('abc', 'paal')).toEqual({ ok: false, reason: 'bad-root' });
    expect(conjugate('', 'paal')).toEqual({ ok: false, reason: 'bad-root' });
    expect(conjugate('כת', 'paal')).toEqual({ ok: false, reason: 'bad-root' });
  });

  it('returns a result without throwing for every three-letter root in every binyan', () => {
    const letters = Array.from('אבגדהוזחטיכלמנסעפצקרשת');
    const binyanim: Binyan[] = ['paal', 'nifal', 'piel', 'pual', 'hifil', 'hufal', 'hitpael'];
    let checked = 0;
    for (const a of letters) {
      for (const b of letters) {
        for (const c of letters) {
          for (const binyan of binyanim) {
            const r = conjugate(a + b + c, binyan);
            expect(r.ok, `${a}${b}${c}/${binyan}`).toBe(true);
            if (!r.ok) continue;
            for (const slot of FORM_SLOTS) {
              const f: VerbForm | undefined = r.conjugation.forms[slot];
              if (!f) continue;
              const first = f.hebrew.charAt(0);
              if (!(first >= 'א' && first <= 'ת') || f.rules.length < 1) {
                expect.fail(`${a}${b}${c}/${binyan} ${slot}: "${f.hebrew}" ${f.rules.length}`);
              }
            }
            checked += 1;
          }
        }
      }
    }
    expect(checked).toBe(22 ** 3 * 7);
  }, 300_000);

  it('never throws for any string', () => {
    for (const root of ['', ' ', 'שלום עולם', 'כתב', 'כ־ת־ב', 'ק.ר.א', 'אבגדה', '123', 'ךםןףץ', 'כתבתבת']) {
      for (const binyan of ['paal', 'piel', 'hitpael', 'nope'] as Binyan[]) {
        expect(() => conjugate(root, binyan)).not.toThrow();
      }
    }
  });

  it('uses given facts first, then the built-in verb, then the defaults', () => {
    expect(form('כתב', 'paal', 'future3ms')).toBe(nfc('יִכְתּוֹב'));
    expect(form('כתב', 'paal', 'future3ms', { futureVowel: 'a' })).toBe(nfc('יִכְתַּב'));
    expect(table('כתב', 'paal', { futureVowel: 'a' }).facts.futureVowel).toBe('a');
    expect(table('צעק', 'paal').facts.futureVowel).toBe('a');
  });

  it('leaves guessed empty for a built-in verb and names the relevant facts for others', () => {
    expect(table('שמח', 'nifal').guessed).toEqual([]);
    expect(table('כתב', 'paal').guessed).toEqual([]);
    expect(table('צעק', 'paal').guessed).toEqual(['futureVowel', 'infinitiveVowel', 'presentType']);
    expect(table('צעק', 'paal', { futureVowel: 'a', presentType: 'active' }).guessed).toEqual(['infinitiveVowel']);
    expect(table('גנב', 'piel').guessed).toEqual([]);
    expect(table('שבר', 'piel').guessed).toEqual(['sin']);
    expect(table('שבר', 'piel', { sin: [] }).guessed).toEqual([]);
    expect(table('גור', 'nifal').guessed).toEqual([]);
    expect(table('נפל', 'paal').guessed).toEqual(['futureVowel', 'infinitiveVowel', 'presentType', 'firstLetter', 'infinitive']);
    expect(table('קום', 'piel').guessed).toEqual(['intensive']);
    expect(table('בעט', 'piel').guessed).toEqual(['lengthens']);
  });

  it('takes the sin of a built-in verb of the same root in another binyan', () => {
    const t = table('שמח', 'nifal');
    expect(t.facts.sin).toEqual([0]);
    expect(t.guessed).not.toContain('sin');
  });
});

describe('defaultFacts and classify', () => {
  it('chooses the pa\'al future vowel by the first matching rule', () => {
    const fv = (root: string) => defaultFacts(root, 'paal').futureVowel;
    expect(fv('ישב')).toBe('e');
    expect(fv('ידע')).toBe('e');
    expect(fv('ישנ')).toBe('a');
    expect(fv('אכל')).toBe('a');
    expect(fv('אבד')).toBe('a');
    expect(fv('שאל')).toBe('a');
    expect(fv('שמע')).toBe('a');
    expect(fv('בנה')).toBe('o');
    expect(fv('אשה')).toBe('o');
    expect(fv('כתב')).toBe('o');
    expect(fv('יצג')).toBe('o');
  });

  it('chooses what a first נ or י does', () => {
    const fl = (root: string) => defaultFacts(root, 'paal').firstLetter;
    expect(fl('נפל')).toBe('merges');
    expect(fl('נהג')).toBe('stays');
    expect(fl('נחמ')).toBe('stays');
    expect(fl('נוח')).toBe('stays');
    expect(fl('ירד')).toBe('drops');
    expect(fl('יצג')).toBe('merges');
    expect(fl('יצת')).toBe('merges');
    expect(fl('ישנ')).toBe('stays');
    expect(defaultFacts('ישב', 'paal').infinitive).toBe('short');
    expect(defaultFacts('נפל', 'paal').infinitive).toBe('regular');
  });

  it('chooses the middle vowel and the intensive pattern', () => {
    expect(defaultFacts('שיר', 'paal').middleVowel).toBe('i');
    expect(defaultFacts('בוא', 'paal').middleVowel).toBe('o');
    expect(defaultFacts('גור', 'paal').middleVowel).toBe('u');
    expect(defaultFacts('גור', 'piel').intensive).toBe('polel');
    expect(defaultFacts('סבב', 'piel').intensive).toBe('doubled');
    expect(defaultFacts('קוה', 'piel').intensive).toBe('doubled');
  });

  it('sets the irregular marks', () => {
    for (const [root, id] of [['לקח', 'lakach'], ['אמר', 'amar'], ['היה', 'haya'], ['יכל', 'yakhol'], ['הלכ', 'halakh'], ['נתנ', 'natan']] as const) {
      expect(defaultFacts(root, 'paal').irregular).toBe(id);
      expect(defaultFacts(root, 'piel').irregular).toBeUndefined();
    }
    expect(defaultFacts('ראה', 'hifil').irregular).toBe('hera');
    expect(defaultFacts('ראה', 'paal').irregular).toBeUndefined();
  });

  it('classifies roots in the order first, middle, last', () => {
    expect(classify({ root: 'כתב' })).toEqual(['strong']);
    expect(classify({ root: 'נשא' })).toEqual(['firstNun', 'lastAlef']);
    expect(classify({ root: 'יצא' })).toEqual(['firstYod', 'lastAlef']);
    expect(classify({ root: 'ראה' })).toEqual(['firstResh', 'middleGuttural', 'lastHe']);
    expect(classify({ root: 'נוח' })).toEqual(['firstNun', 'hollow', 'lastGuttural']);
    expect(classify({ root: 'קוה' })).toEqual(['lastHe']);
    expect(classify({ root: 'מדד' })).toEqual(['doubled']);
    expect(classify({ root: 'עשה' })).toEqual(['firstGuttural', 'lastHe']);
    expect(classify({ root: 'תרגמ' })).toEqual(['fourLetter']);
  });
});

describe('weak-root rules', () => {
  it('keeps the dot of ב, כ and פ after a closed syllable before a last ה', () => {
    expect(form('בכה', 'paal', 'future3mp')).toBe(nfc('יִבְכּוּ'));
    expect(form('בכה', 'paal', 'future2fs')).toBe(nfc('תִּבְכִּי'));
    expect(form('צפה', 'paal', 'future3mp')).toBe(nfc('יִצְפּוּ'));
  });

  it('lists both rules of a root that is weak in two places', () => {
    const t = table('נשא', 'paal', { sin: [1], infinitive: 'short' });
    const f = t.forms.future3ms;
    expect(f?.hebrew).toBe(nfc('יִשָּׂא'));
    expect(f?.rules).toEqual(expect.arrayContaining(['nun.assimilates', 'final_alef.silent']));
    const h = table('יצא', 'hifil').forms.past3ms;
    expect(h?.hebrew).toBe(nfc('הוֹצִיא'));
    expect(h?.rules).toEqual(expect.arrayContaining(['yod.to_o', 'final_alef.silent']));
  });

  it("gives nif'al of עזר as נֶעֱזַר and לְהֵעָזֵר", () => {
    expect(form('עזר', 'nifal', 'past3ms')).toBe(nfc('נֶעֱזַר'));
    expect(form('עזר', 'nifal', 'infinitive')).toBe(nfc('לְהֵעָזֵר'));
  });

  it('puts the last-ה present feminine in ־ָה, and in ־ֵית for nif\'al and huf\'al', () => {
    expect(form('בנה', 'paal', 'presentFs')).toBe(nfc('בּוֹנָה'));
    expect(form('בנה', 'piel', 'presentFs')).toBe(nfc('מְבַנָּה'));
    expect(form('בנה', 'hifil', 'presentFs')).toBe(nfc('מַבְנָה'));
    expect(form('בנה', 'hitpael', 'presentFs')).toBe(nfc('מִתְבַּנָּה'));
    expect(form('בנה', 'nifal', 'presentFs')).toBe(nfc('נִבְנֵית'));
    expect(form('פנה', 'hufal', 'presentFs')).toBe(nfc('מוּפְנֵית'));
  });

  it("builds a doubled root like a strong one, except in hif'il, huf'al and polel", () => {
    expect(form('מדד', 'paal', 'past3ms')).toBe(nfc('מָדַד'));
    expect(form('מדד', 'paal', 'future3ms')).toBe(nfc('יִמְדּוֹד'));
    expect(form('קלל', 'hifil', 'past3ms')).toBe(nfc('הֵקֵל'));
    expect(form('קלל', 'hifil', 'past1s')).toBe(nfc('הֵקַלְתִּי'));
    expect(form('קלל', 'hufal', 'past3ms')).toBe(nfc('הוּקַל'));
    expect(form('סבב', 'piel', 'past3ms', { intensive: 'polel' })).toBe(nfc('סוֹבֵב'));
  });

  it("gives hollow nif'al a linking vowel in the first and second person past", () => {
    expect(form('סוג', 'nifal', 'past1s')).toBe(nfc('נְסוּגוֹתִי'));
    expect(form('סוג', 'nifal', 'past2ms')).toBe(nfc('נְסוּגוֹתָ'));
    expect(form('סוג', 'nifal', 'past2mp')).toBe(nfc('נְסוּגוֹתֶם'));
    expect(form('סוג', 'nifal', 'past3fs')).toBe(nfc('נָסוֹגָה'));
    expect(form('סוג', 'nifal', 'presentFs')).toBe(nfc('נְסוֹגָה'));
    expect(form('עור', 'nifal', 'future3ms')).toBe(nfc('יֵעוֹר'));
  });

  it('gives a first guttural the segol prefix with an a future', () => {
    expect(form('חזק', 'paal', 'future3ms', { futureVowel: 'a' })).toBe(nfc('יֶחֱזַק'));
    expect(form('חזק', 'paal', 'future3mp', { futureVowel: 'a' })).toBe(nfc('יֶחֶזְקוּ'));
    expect(form('חזק', 'paal', 'infinitive', { futureVowel: 'a' })).toBe(nfc('לַחֲזוֹק'));
  });

  it('keeps a first נ with an o future in the imperative and drops it with an a future', () => {
    expect(form('נפל', 'paal', 'imperativeMs')).toBe(nfc('נְפוֹל'));
    expect(form('נפל', 'paal', 'imperativeFs')).toBe(nfc('נִפְלִי'));
    expect(form('נסע', 'paal', 'imperativeMs')).toBe(nfc('סַע'));
  });

  it('attaches only rules that have a note, and at least one to every form of the reference verbs', () => {
    for (const [root, binyan] of [['נפל', 'paal'], ['עזר', 'nifal'], ['סוג', 'nifal'], ['קלל', 'hifil'], ['תרגמ', 'piel'], ['בנה', 'nifal']] as const) {
      for (const f of Object.values(table(root, binyan).forms)) {
        expect(f.rules.length).toBeGreaterThan(0);
        for (const id of f.rules) expect(RULE_NOTES[id]).toBeDefined();
      }
    }
  });

  it('stores the irregular tables with every slot the verb uses', () => {
    expect(Object.keys(table('היה', 'paal').forms).some((s) => s.startsWith('present'))).toBe(false);
    expect(table('היה', 'paal').forms.future3ms?.hebrew).toBe(nfc('יִהְיֶה'));
    const yakhol = table('יכל', 'paal').forms;
    expect(yakhol.infinitive).toBeUndefined();
    expect(yakhol.imperativeMs).toBeUndefined();
    expect(Object.keys(yakhol)).toHaveLength(28 - 5);
    for (const root of ['לקח', 'אמר', 'הלכ', 'נתנ']) expect(Object.keys(table(root, 'paal').forms)).toHaveLength(28);
    expect(Object.keys(table('היה', 'paal').forms)).toHaveLength(24);
    expect(table('ראה', 'hifil').forms.past3ms?.hebrew).toBe(nfc('הֶרְאָה'));
    expect(table('לקח', 'paal').forms.past3ms?.rules).toEqual(['irregular.stored']);
  });
});

describe('rules found by comparing many roots', () => {
  type Row = readonly [string, Binyan, Partial<Record<FormSlot, string>>, Partial<VerbFacts>?];
  const check = (rows: readonly Row[]) => {
    for (const [root, binyan, cells, given] of rows) {
      const t = table(root, binyan, given);
      for (const [slot, hebrew] of Object.entries(cells)) {
        expect(t.forms[slot as FormSlot]?.hebrew, `${root}/${binyan} ${slot}`).toBe(nfc(hebrew));
      }
    }
  };

  it('a last ה is a vowel letter also after a middle ה, ח or ע', () => {
    check([
      ['זהה', 'piel', { infinitive: 'לְזַהוֹת', presentMs: 'מְזַהֶה', presentFs: 'מְזַהָה', past3ms: 'זִהָה', past3fs: 'זִהֲתָה', past1s: 'זִהִיתִי', future3ms: 'יְזַהֶה', future3mp: 'יְזַהוּ' }],
      ['תהה', 'paal', { infinitive: 'לִתְהוֹת', presentMs: 'תּוֹהֶה', past3ms: 'תָּהָה', future3ms: 'יִתְהֶה' }],
      ['שהה', 'hifil', { past3ms: 'הִשְׁהָה' }],
    ]);
  });

  it('firstGuttural applies in nif\'al, hif\'il and huf\'al, closed for a first ח', () => {
    check([
      ['חשב', 'nifal', { past3ms: 'נֶחְשַׁב', past3fs: 'נֶחְשְׁבָה', presentMs: 'נֶחְשָׁב' }],
      ['חלט', 'hifil', { past3ms: 'הֶחְלִיט', presentMs: 'מַחְלִיט', infinitive: 'לְהַחְלִיט', future3ms: 'יַחְלִיט' }],
      ['חלט', 'hufal', { past3ms: 'הוּחְלַט', presentMs: 'מוּחְלָט' }],
      ['עבר', 'hifil', { past3ms: 'הֶעֱבִיר' }],
      ['עזר', 'nifal', { past3ms: 'נֶעֱזַר' }],
      ['חזר', 'hifil', { past3ms: 'הֶחֱזִיר' }, { firstGuttural: 'open' }],
    ]);
    expect(defaultFacts('חשב', 'nifal').firstGuttural).toBe('closed');
    expect(defaultFacts('עבר', 'hifil').firstGuttural).toBe('open');
    expect(defaultFacts('חשב', 'paal').firstGuttural).toBe('open');
    expect(table('חלט', 'hifil').guessed).toContain('firstGuttural');
    expect(table('חלט', 'hifil', { firstGuttural: 'closed' }).guessed).not.toContain('firstGuttural');
  });

  it('nif\'al of a first ע with a last ה takes patah in the past and present', () => {
    check([['עשה', 'nifal', { past3ms: 'נַעֲשָׂה', presentMs: 'נַעֲשֶׂה', presentFs: 'נַעֲשֵׂית', past1s: 'נַעֲשֵׂיתִי', past3fs: 'נֶעֶשְׂתָה' }, { sin: [1] }]]);
  });

  it('the ת of the past "she" of a last-ה root is soft', () => {
    check([
      ['עלה', 'hifil', { past3fs: 'הֶעֶלְתָה' }],
      ['הנה', 'nifal', { past3fs: 'נֶהֶנְתָה' }],
      ['בנה', 'paal', { past3fs: 'בָּנְתָה' }],
    ]);
  });

  it('two hataf vowels never stand side by side; first א with a middle guttural takes segol in the command', () => {
    check([
      ['אהב', 'nifal', { past3fs: 'נֶאֶהֲבָה' }],
      ['אהד', 'paal', { future2fs: 'תֶּאֶהֲדִי' }, { futureVowel: 'a' }],
      ['אהב', 'paal', { imperativeFs: 'אֶהֱבִי', imperativeP: 'אֶהֱבוּ' }],
      ['אחז', 'paal', { imperativeP: 'אֶחֱזוּ' }],
    ]);
  });

  it('pa\'al future of a first ה or ח with a last ה takes segol; חזה, חנה and a first ע keep patah', () => {
    check([
      ['הגה', 'paal', { future3ms: 'יֶהֱגֶה' }],
      ['חצה', 'paal', { future3ms: 'יֶחֱצֶה' }],
      ['חלה', 'paal', { future3ms: 'יֶחֱלֶה' }],
      ['חזה', 'paal', { future3ms: 'יַחֲזֶה' }],
      ['חנה', 'paal', { future3ms: 'יַחֲנֶה' }],
      ['עלה', 'paal', { future3ms: 'יַעֲלֶה' }],
    ]);
  });

  it('four-letter roots keep a silent shva after a guttural second letter, with ־ַחַת and tsere before א', () => {
    check([
      ['שחרר', 'piel', { past3ms: 'שִׁחְרֵר', infinitive: 'לְשַׁחְרֵר', past3fs: 'שִׁחְרְרָה' }],
      ['צחצח', 'piel', { past3ms: 'צִחְצֵחַ' }],
      ['שעבד', 'piel', { past3ms: 'שִׁעְבֵּד' }],
      ['אבטח', 'piel', { presentFs: 'מְאַבְטַחַת' }],
      ['שכנע', 'pual', { presentFs: 'מְשׁוּכְנַעַת' }],
      ['טאטא', 'piel', { past1s: 'טִאְטֵאתִי' }],
    ]);
    expect(form('שוח', 'hitpael', 'presentFs')).toBe(nfc('מִשְׁתּוֹחַחַת'));
  });

  it('a stative-e verb with a last א, a last ה or a hollow root', () => {
    check([
      ['צמא', 'paal', { past3ms: 'צָמֵא', presentMs: 'צָמֵא', past3fs: 'צָמְאָה', presentFs: 'צְמֵאָה', past1s: 'צָמֵאתִי' }],
      ['רזה', 'paal', { presentMs: 'רָזֶה', presentFs: 'רָזָה', presentMp: 'רָזִים' }],
      ['מות', 'paal', { presentMs: 'מֵת', presentFs: 'מֵתָה', presentMp: 'מֵתִים', past1s: 'מַתִּי', past2ms: 'מַתָּ' }],
    ]);
    for (const root of ['צמא', 'מלא', 'ירא', 'מות', 'רזה', 'כלה']) {
      expect(defaultFacts(root, 'paal').presentType, root).toBe('stativeE');
    }
  });

  it('שנא has the tsere past of a stative verb but the ordinary present', () => {
    check([['שנא', 'paal', { past3ms: 'שָׂנֵא', past3fs: 'שָׂנְאָה', past1s: 'שָׂנֵאתִי', presentMs: 'שׂוֹנֵא', presentFs: 'שׂוֹנֵאת', presentMp: 'שׂוֹנְאִים' }]]);
    expect(defaultFacts('שנא', 'paal').presentType).toBe('active');
    expect(form('כתא', 'paal', 'past3ms', { presentType: 'stativeE' })).toBe(nfc('כָּתֵא'));
    expect(form('כתא', 'paal', 'past3ms')).toBe(nfc('כָּתָא'));
  });

  it('nif\'al of הנה has the stored infinitive לֵיהָנוֹת', () => {
    const t = table('הנה', 'nifal');
    expect(t.forms.infinitive?.hebrew).toBe(nfc('לֵיהָנוֹת'));
    expect(t.forms.infinitive?.rules).toEqual(['irregular.stored']);
    expect(t.forms.past3ms?.hebrew).toBe(nfc('נֶהֱנָה'));
    expect(t.forms.past3fs?.hebrew).toBe(nfc('נֶהֶנְתָה'));
    expect(t.forms.future3ms?.hebrew).toBe(nfc('יֵהָנֶה'));
  });

  it('hif\'il of a hollow or doubled root with a first guttural, and a lengthened doubled ר', () => {
    check([
      ['אור', 'hifil', { past2mp: 'הַאַרְתֶּם' }],
      ['רעע', 'hifil', { past3ms: 'הֵרֵעַ', presentMs: 'מֵרֵעַ', presentFs: 'מְרֵעָה' }],
    ]);
  });

  it('sin defaults to the ש of עשה, נשא, שנא, שחק, שימ and שיח, and is still guessed', () => {
    expect(defaultFacts('עשה', 'paal').sin).toEqual([1]);
    expect(defaultFacts('נשא', 'paal').sin).toEqual([1]);
    expect(defaultFacts('שנא', 'paal').sin).toEqual([0]);
    expect(defaultFacts('שחק', 'paal').sin).toEqual([0]);
    expect(defaultFacts('שימ', 'paal').sin).toEqual([0]);
    expect(defaultFacts('שימ', 'paal').middleVowel).toBe('i');
    expect(form('עשה', 'paal', 'infinitive')).toBe(nfc('לַעֲשׂוֹת'));
    expect(table('עשה', 'paal').guessed).toContain('sin');
    expect(table('שמח', 'nifal').guessed).not.toContain('sin');
  });

  it('the pa\'al infinitive of a first י that merges has no shva under the י', () => {
    expect(form('יצר', 'paal', 'infinitive', { firstLetter: 'merges' })).toBe(nfc('לִיצוֹר'));
    expect(form('יצג', 'paal', 'infinitive')).toBe(nfc('לִיצוֹג'));
  });
});

/** The sample of roots used to vary facts. */
const SAMPLE_ROOTS = [
  'כתב', 'פתח', 'שמע', 'שבר', 'צעק', 'בעט', 'ברכ', 'עבד', 'חזק', 'נגש', 'נהג', 'נזר', 'נשק', 'ינק', 'יבש', 'יצק', 'יסד',
  'נגע', 'נשא', 'מלא', 'קרא', 'בנה', 'עשה', 'חלה', 'רצה', 'זהה', 'קוה', 'סור', 'קומ', 'שיר', 'נוע', 'כונ', 'עור', 'רוח',
  'סבב', 'מדד', 'רעע', 'אהד', 'אסף', 'אבד', 'אפה', 'הגה', 'ירא', 'יצר', 'עלה', 'תרגמ', 'שחרר',
];

describe('rules of the command, the stored חיה and the merged forms', () => {
  type Row = readonly [string, Binyan, Partial<Record<FormSlot, string>>, Partial<VerbFacts>?];
  const check = (rows: readonly Row[]) => {
    for (const [root, binyan, cells, given] of rows) {
      const t = table(root, binyan, given);
      for (const [slot, hebrew] of Object.entries(cells)) {
        expect(t.forms[slot as FormSlot]?.hebrew, `${root}/${binyan} ${slot}`).toBe(nfc(hebrew));
      }
    }
  };

  it('before ־נָה a last א takes segol and a last ח or ע takes patah', () => {
    check([
      ['מצא', 'nifal', { future2fp: 'תִּמָּצֶאנָה' }],
      ['מצא', 'hifil', { future2fp: 'תַּמְצֶאנָה' }],
      ['מלא', 'piel', { future2fp: 'תְּמַלֶּאנָה' }],
      ['מלא', 'pual', { future3fp: 'תְּמוּלֶּאנָה' }],
      ['מצא', 'hufal', { future2fp: 'תּוּמְצֶאנָה' }],
      ['בוא', 'paal', { future2fp: 'תָּבוֹאנָה', imperativeFp: 'בּוֹאנָה' }],
      ['בוא', 'hifil', { future2fp: 'תָּבֶאנָה', imperativeFp: 'הָבֶאנָה' }],
      ['קיא', 'paal', { future2fp: 'תָּקֶאנָה' }],
      ['יצא', 'paal', { imperativeFp: 'צֶאנָה' }],
      ['טאטא', 'piel', { future2fp: 'תְּטַאְטֶאנָה' }],
      ['שמע', 'paal', { future2fp: 'תִּשְׁמַעְנָה' }],
      ['שלח', 'piel', { future2fp: 'תְּשַׁלַּחְנָה' }],
      ['פתח', 'hitpael', { future2fp: 'תִּתְפַּתַּחְנָה' }],
      ['ידע', 'hifil', { future2fp: 'תּוֹדַעְנָה' }],
      ['אבטח', 'piel', { future2fp: 'תְּאַבְטַחְנָה' }],
      ['נוח', 'paal', { future2fp: 'תָּנַחְנָה' }],
      ['נוח', 'hifil', { future2fp: 'תָּנַחְנָה' }],
      ['שוח', 'piel', { future2fp: 'תְּשׁוֹחַחְנָה' }],
    ]);
  });

  it('אפה and אבה have no holam in the command', () => {
    for (const root of ['אפה', 'אבה']) {
      const [a, b] = Array.from(root);
      check([[root, 'paal', { imperativeMs: `אֱ${b}ֵה`, imperativeFs: `אֱ${b}ִי`, imperativeP: `אֱ${b}וּ`, imperativeFp: `אֱ${b}ֶינָה` }]]);
      expect(a).toBe('א');
    }
  });

  it('חיה is a stored table and nothing about it is guessed', () => {
    const t = table('חיה', 'paal');
    expect(t.guessed).toEqual([]);
    expect(t.facts.irregular).toBe('chaya');
    check([
      [
        'חיה',
        'paal',
        {
          infinitive: 'לִחְיוֹת', presentMs: 'חַי', presentFs: 'חַיָּה', presentMp: 'חַיִּים', presentFp: 'חַיּוֹת',
          past1s: 'חָיִיתִי', past2ms: 'חָיִיתָ', past2fs: 'חָיִית', past3ms: 'חַי', past3fs: 'חָיְתָה', past1p: 'חָיִינוּ', past2mp: 'חֲיִיתֶם', past2fp: 'חֲיִיתֶן', past3p: 'חָיוּ',
          future1s: 'אֶחְיֶה', future2ms: 'תִּחְיֶה', future2fs: 'תִּחְיִי', future3ms: 'יִחְיֶה', future3fs: 'תִּחְיֶה', future1p: 'נִחְיֶה', future2mp: 'תִּחְיוּ', future3mp: 'יִחְיוּ', future2fp: 'תִּחְיֶינָה', future3fp: 'תִּחְיֶינָה',
          imperativeMs: 'חֲיֵה', imperativeFs: 'חֲיִי', imperativeP: 'חֲיוּ', imperativeFp: 'חֲיֶינָה',
        },
      ],
    ]);
    expect(Object.keys(t.forms)).toHaveLength(28);
  });

  it("nif'al of a first י that merges has merged present and past and no other slots", () => {
    check([
      ['יצב', 'nifal', { presentMs: 'נִצָּב', presentFs: 'נִצֶּבֶת', past1s: 'נִצַּבְתִּי', past3ms: 'נִצַּב', past3fs: 'נִצְּבָה' }],
      ['יצת', 'nifal', { past3ms: 'נִצַּת' }],
    ]);
    const forms = table('יצג', 'nifal').forms;
    for (const slot of FORM_SLOTS) {
      const wanted = slot.startsWith('present') || slot.startsWith('past');
      expect(forms[slot] !== undefined, slot).toBe(wanted);
    }
  });

  it('paal.future.a and paal.future.guttural_a follow the letters', () => {
    const rulesOf = (root: string, given: Partial<VerbFacts>) =>
      Object.values(table(root, 'paal', given).forms).flatMap((f) => f.rules);
    expect(rulesOf('בנה', { futureVowel: 'a' })).not.toContain('paal.future.a');
    expect(rulesOf('ראה', {})).not.toContain('paal.future.a');
    expect(rulesOf('ראה', {})).not.toContain('paal.future.guttural_a');
    expect(rulesOf('גבה', { futureVowel: 'a' })).not.toContain('paal.future.guttural_a');
    expect(rulesOf('מרד', { futureVowel: 'a' })).toContain('paal.future.a');
    expect(rulesOf('מרד', { futureVowel: 'a' })).not.toContain('paal.future.guttural_a');
    expect(rulesOf('פרר', { futureVowel: 'a' })).not.toContain('paal.future.guttural_a');
    expect(rulesOf('שמע', {})).toContain('paal.future.guttural_a');
    expect(rulesOf('שאל', {})).toContain('paal.future.guttural_a');
    expect(rulesOf('מהל', { futureVowel: 'a' })).toContain('paal.future.guttural_a');
  });

  it('a form that lost a root letter never carries strong.template', () => {
    const rules = (root: string, binyan: Binyan, slot: FormSlot, given?: Partial<VerbFacts>) => table(root, binyan, given).forms[slot]?.rules ?? [];
    expect(rules('ישב', 'paal', 'infinitive')).toContain('yod.drops');
    expect(rules('יצא', 'paal', 'infinitive')).toContain('yod.drops');
    expect(rules('נגע', 'paal', 'infinitive', { infinitive: 'short' })).toContain('nun.assimilates');
    expect(rules('נשא', 'paal', 'infinitive', { infinitive: 'short' })).toContain('nun.assimilates');
    expect(rules('קומ', 'hifil', 'imperativeMs')).toContain('hollow.no_middle');
    for (const binyan of ['hifil', 'hufal'] as const) {
      for (const f of Object.values(table('קלל', binyan).forms)) expect(f.rules).toContain('doubled.merged');
    }
    const letters = Array.from('אבגדהוזחטיכלמנסעפצקרשת');
    const roots = ['נשא', 'ישב', 'יצג', 'נפל', 'קומ', 'בוא', 'קלל', 'מדד', 'בנה', 'עשה', 'אכל', 'דבר', 'שמע', 'ראה', 'נוח', 'סבב', 'חזק'];
    for (const a of letters.filter((_, i) => i % 3 === 0)) roots.push(a + 'וי'.charAt(0) + 'ר', a + 'ל' + 'ל');
    for (const root of roots) {
      for (const binyan of ['paal', 'nifal', 'piel', 'pual', 'hifil', 'hufal', 'hitpael'] as Binyan[]) {
        const t = table(root, binyan);
        for (const [slot, f] of Object.entries(t.forms)) {
          if (!f.rules.includes('strong.template')) continue;
          const bare = f.hebrew.replace(/[֑-ׇ]/g, '').replace(/ך/g, 'כ').replace(/ם/g, 'מ').replace(/ן/g, 'נ').replace(/ף/g, 'פ').replace(/ץ/g, 'צ');
          let at = 0;
          for (const ch of Array.from(root)) {
            const k = bare.indexOf(ch, at);
            expect(k, `${root}/${binyan} ${slot} ${f.hebrew}`).toBeGreaterThanOrEqual(0);
            at = k + 1;
          }
        }
      }
    }
  });

  it("marks a hitpa'el whose ת merged with hitpael.merged", () => {
    expect(table('דבר', 'hitpael').forms.past3ms?.rules).toContain('hitpael.merged');
    expect(table('לבש', 'hitpael').forms.past3ms?.rules).not.toContain('hitpael.merged');
  });

  it('guessed names exactly the facts whose other values change a form', () => {
    const alts: Readonly<Record<string, readonly unknown[]>> = {
      futureVowel: ['o', 'a', 'e'],
      infinitive: ['regular', 'merged', 'short'],
      infinitiveVowel: ['o', 'a'],
      presentType: ['active', 'stativeE', 'stativeO'],
      firstLetter: ['drops', 'stays', 'merges'],
      firstGuttural: ['open', 'closed'],
      middleVowel: ['u', 'i', 'o'],
      intensive: ['doubled', 'polel', 'vav'],
      lengthens: [false, true],
    };
    const slotsOf = (r: ReturnType<typeof conjugate>) =>
      r.ok ? JSON.stringify(Object.entries(r.conjugation.forms).map(([k, v]) => [k, v.hebrew])) : 'none';
    const roots = SAMPLE_ROOTS;
    for (const root of roots) {
      for (const binyan of ['paal', 'nifal', 'piel', 'pual', 'hifil', 'hufal', 'hitpael'] as Binyan[]) {
        const base = conjugate(root, binyan);
        if (!base.ok || findVerbFacts(root, binyan)) continue;
        const f = base.conjugation.facts;
        const expected: string[] = [];
        for (const [name, values] of Object.entries(alts)) {
          if (values.some((v) => v !== (f as unknown as Record<string, unknown>)[name] && slotsOf(conjugate(root, binyan, { [name]: v } as Partial<VerbFacts>)) !== slotsOf(base))) expected.push(name);
        }
        const shin = Array.from(root).flatMap((c, i) => (c === 'ש' ? [i] : []));
        const sinAlt = (f.sin ?? []).length ? [] : shin;
        if (shin.length && slotsOf(conjugate(root, binyan, { sin: sinAlt })) !== slotsOf(base)) expected.push('sin');
        const guessed = base.conjugation.guessed;
        expect([...guessed].sort(), `${root}/${binyan}`).toEqual([...new Set(expected)].sort());
      }
    }
  }, 300_000);
});

describe('hollow formal forms and intensive vav', () => {
  const rulesOf = (root: string, binyan: Binyan, slot: FormSlot) => table(root, binyan).forms[slot]?.rules ?? [];

  it('hollow.no_middle on a pa\'al hollow formal form only when the vowel was replaced', () => {
    expect(rulesOf('נוח', 'paal', 'future2fp')).toContain('hollow.no_middle');
    expect(rulesOf('נוח', 'paal', 'future2fp')).not.toContain('hollow.vowel_middle');
    for (const [root, slot] of [['גור', 'future2fp'], ['גור', 'imperativeFp'], ['שיר', 'future3fp'], ['קומ', 'future2fp'], ['בוא', 'future2fp']] as const) {
      expect(rulesOf(root, 'paal', slot), `${root} ${slot}`).toContain('hollow.vowel_middle');
      expect(rulesOf(root, 'paal', slot), `${root} ${slot}`).not.toContain('hollow.no_middle');
    }
    expect(form('גור', 'paal', 'imperativeFp')).toBe(nfc('גּוּרְנָה'));
    expect(form('שיר', 'paal', 'future2fp')).toBe(nfc('תָּשִׁירְנָה'));
    expect(form('קומ', 'paal', 'future2fp')).toBe(nfc('תָּקוּמְנָה'));
  });

  it("huf'al of a hollow root with a last א", () => {
    const rows: Partial<Record<FormSlot, string>> = {
      past3ms: 'הוּבָא', future3ms: 'יוּבָא', presentMs: 'מוּבָא', presentFs: 'מוּבֵאת', past1s: 'הוּבֵאתִי', past2mp: 'הוּבֵאתֶם', past3fs: 'הוּבְאָה', past3p: 'הוּבְאוּ',
    };
    for (const [slot, hebrew] of Object.entries(rows)) expect(form('בוא', 'hufal', slot as FormSlot), slot).toBe(nfc(hebrew));
  });

  it("intensive 'vav' keeps a middle ו as a doubled consonant", () => {
    const rows: [string, Binyan, Partial<Record<FormSlot, string>>][] = [
      ['כונ', 'piel', { past3ms: 'כִּוֵּן', infinitive: 'לְכַוֵּן', presentMs: 'מְכַוֵּן', past1s: 'כִּוַּנְתִּי', past3fs: 'כִּוְּנָה' }],
      ['כונ', 'pual', { past3ms: 'כּוּוַּן' }],
      ['כונ', 'hitpael', { past3ms: 'הִתְכַּוֵּן', infinitive: 'לְהִתְכַּוֵּן' }],
      ['דוח', 'piel', { past3ms: 'דִּוֵּחַ', infinitive: 'לְדַוֵּחַ', past1s: 'דִּוַּחְתִּי' }],
    ];
    for (const [root, binyan, cells] of rows) {
      for (const [slot, hebrew] of Object.entries(cells)) expect(form(root, binyan, slot as FormSlot), `${root}/${binyan} ${slot}`).toBe(nfc(hebrew));
    }
    for (const root of ['כונ', 'דוח', 'שוק', 'תוכ', 'נוט', 'גונ', 'צות', 'עות', 'זוג', 'סוג', 'כוצ']) {
      expect(defaultFacts(root, 'piel').intensive, root).toBe('vav');
    }
    expect(defaultFacts('קומ', 'piel').intensive).toBe('polel');
    expect(form('קומ', 'piel', 'past3ms', { intensive: 'doubled' })).toBe(nfc('קִיֵּם'));
    expect(table('כונ', 'piel').guessed).toContain('intensive');
  });
});

describe("nif'al of a last ח or ע and huf'al of a doubled root", () => {
  it("nif'al of a last ח or ע has tsere with the extra a, in the infinitive, future and command", () => {
    const rows: [string, Partial<Record<FormSlot, string>>][] = [
      ['פתח', { infinitive: 'לְהִפָּתֵחַ', future3ms: 'יִפָּתֵחַ', future1s: 'אֶפָּתֵחַ', imperativeMs: 'הִפָּתֵחַ', past3ms: 'נִפְתַּח', presentMs: 'נִפְתָּח', presentFs: 'נִפְתַּחַת', future2fp: 'תִּפָּתַחְנָה' }],
      ['שמע', { infinitive: 'לְהִשָּׁמֵעַ' }],
      ['ידע', { infinitive: 'לְהִוָּדֵעַ' }],
      ['קרע', { infinitive: 'לְהִקָּרֵעַ' }],
      ['רגע', { infinitive: 'לְהֵרָגֵעַ' }],
    ];
    for (const [root, cells] of rows) {
      for (const [slot, hebrew] of Object.entries(cells)) expect(form(root, 'nifal', slot as FormSlot), `${root} ${slot}`).toBe(nfc(hebrew));
    }
    expect(table('פתח', 'nifal').forms.infinitive?.rules).toContain('furtive_patah');
  });

  it("huf'al of a doubled root has patah before the dot", () => {
    const rows: Partial<Record<FormSlot, string>> = { presentMs: 'מוּסָב', presentFs: 'מוּסַבָּה', presentMp: 'מוּסַבִּים', presentFp: 'מוּסַבּוֹת', past3fs: 'הוּסַבָּה' };
    for (const [slot, hebrew] of Object.entries(rows)) expect(form('סבב', 'hufal', slot as FormSlot), slot).toBe(nfc(hebrew));
    expect(form('קלל', 'hifil', 'past3fs')).toBe(nfc('הֵקֵלָּה'));
    expect(form('קלל', 'hifil', 'presentFs')).toBe(nfc('מְקִלָּה'));
  });
});

describe('hollow yod_middle, lost root letters and the intensive default', () => {
  it('a middle ו that became a doubled י has hollow.yod_middle, a middle י does not', () => {
    for (const binyan of ['piel', 'pual', 'hitpael'] as const) {
      for (const f of Object.values(table('קומ', binyan, { intensive: 'doubled' }).forms)) {
        expect(f.rules, `קומ/${binyan} ${f.hebrew}`).toContain('hollow.yod_middle');
        expect(f.rules).not.toContain('strong.template');
      }
      for (const f of Object.values(table('ציר', binyan).forms)) expect(f.rules).not.toContain('hollow.yod_middle');
    }
    expect(table('קומ', 'piel', { intensive: 'doubled' }).forms.past3ms?.hebrew).toBe(nfc('קִיֵּם'));
    expect(RULE_NOTES['hollow.yod_middle'].example).toBe('קִיֵּם');
  });

  it('no form that lost a root letter carries strong.template, whatever facts are given', () => {
    const alts: Record<string, readonly unknown[]> = {
      futureVowel: ['o', 'a', 'e'], infinitive: ['regular', 'merged', 'short'], infinitiveVowel: ['o', 'a'],
      presentType: ['active', 'stativeE', 'stativeO'], firstLetter: ['drops', 'stays', 'merges'], firstGuttural: ['open', 'closed'],
      middleVowel: ['u', 'i', 'o'], intensive: ['doubled', 'polel', 'vav'], lengthens: [false, true],
    };
    const strip = (h: string) => h.replace(/[֑-ׇ]/g, '').replace(/ך/g, 'כ').replace(/ם/g, 'מ').replace(/ן/g, 'נ').replace(/ף/g, 'פ').replace(/ץ/g, 'צ');
    const lost = (root: string, hebrew: string) => {
      const bare = strip(hebrew);
      let at = 0;
      for (const ch of Array.from(strip(root))) {
        const k = bare.indexOf(ch, at);
        if (k < 0) return true;
        at = k + 1;
      }
      return false;
    };
    for (const root of SAMPLE_ROOTS) {
      for (const binyan of ['paal', 'nifal', 'piel', 'pual', 'hifil', 'hufal', 'hitpael'] as Binyan[]) {
        const variants: Partial<VerbFacts>[] = [{}];
        for (const [name, values] of Object.entries(alts)) for (const v of values) variants.push({ [name]: v } as Partial<VerbFacts>);
        for (const given of variants) {
          const r = conjugate(root, binyan, given);
          if (!r.ok) continue;
          for (const [slot, f] of Object.entries(r.conjugation.forms)) {
            if (f.rules.includes('strong.template') && lost(root, f.hebrew)) {
              expect.fail(`${root}/${binyan} ${JSON.stringify(given)} ${slot}: ${f.hebrew}`);
            }
          }
        }
      }
    }
  }, 300_000);

  it('intensive defaults to polel for שיר, בין, שיח and ליץ, to doubled for other middle י', () => {
    for (const root of ['ציר', 'סימ', 'טיל']) expect(defaultFacts(root, 'piel').intensive, root).toBe('doubled');
    for (const root of ['שיר', 'בינ', 'שיח', 'ליצ']) expect(defaultFacts(root, 'piel').intensive, root).toBe('polel');
    expect(defaultFacts('קומ', 'piel').intensive).toBe('polel');
    expect(defaultFacts('כונ', 'piel').intensive).toBe('vav');
    expect(form('ציר', 'piel', 'past3ms')).toBe(nfc('צִיֵּר'));
    expect(form('סימ', 'piel', 'past3ms')).toBe(nfc('סִיֵּם'));
    expect(form('שיר', 'piel', 'past3ms')).toBe(nfc('שׁוֹרֵר'));
    expect(form('שיח', 'piel', 'past3ms')).toBe(nfc('שׂוֹחֵחַ'));
    expect(form('בינ', 'hitpael', 'past3ms')).toBe(nfc('הִתְבּוֹנֵן'));
    expect(form('ליצ', 'hitpael', 'past3ms')).toBe(nfc('הִתְלוֹצֵץ'));
  });
});

describe('the note "Future with a"', () => {
  const NOTE = 'paal.future.a';
  const hasA = (hebrew: string) => /[\u05B2\u05B7\u05B8]/.test(hebrew.replace(/נָה$/, ''));

  it('is only on forms that carry the "a", also for the command אכל', () => {
    for (const root of ['אכל', 'למד', 'שכב', 'גדל', 'פתח', 'קרא', 'נשא', 'שמע']) {
      const forms = table(root, 'paal', { futureVowel: 'a' }).forms;
      for (const [slot, f] of Object.entries(forms)) {
        if (f?.rules.includes(NOTE)) expect(hasA(f.hebrew), `${root} ${slot} ${f.hebrew}`).toBe(true);
      }
    }
    for (const slot of ['imperativeMs', 'imperativeFs', 'imperativeP'] as const) {
      expect(table('אכל', 'paal').forms[slot]?.rules).not.toContain(NOTE);
    }
  });

  it('stays on the commands that have the "a"', () => {
    expect(table('למד', 'paal').forms.imperativeMs?.rules).toContain(NOTE);
    expect(table('שכב', 'paal', { futureVowel: 'a' }).forms.imperativeMs?.rules).toContain(NOTE);
    expect(table('למד', 'paal').forms.future3ms?.rules).toContain(NOTE);
  });
});

describe('the notes about the "a" of the future, listed by hand', () => {
  const slotsWith = (root: string, note: 'paal.future.a' | 'paal.future.guttural_a') =>
    Object.entries(table(root, 'paal').forms)
      .filter(([, f]) => f?.rules.includes(note))
      .map(([slot]) => slot)
      .sort();
  const both = {
    שמע: ['future1s', 'future2ms', 'future3ms', 'future3fs', 'future1p', 'future2fp', 'future3fp', 'imperativeMs', 'imperativeFp'],
    קרא: ['future1s', 'future2ms', 'future3ms', 'future3fs', 'future1p', 'imperativeMs'],
    נסע: ['future1s', 'future2ms', 'future3ms', 'future3fs', 'future1p', 'future2fp', 'future3fp', 'imperativeMs', 'imperativeFp'],
  };

  it('puts both notes only on the forms with the "a", and never on a plural or feminine form without it', () => {
    for (const [root, slots] of Object.entries(both)) {
      expect(slotsWith(root, 'paal.future.a'), root).toEqual([...slots].sort());
      expect(slotsWith(root, 'paal.future.guttural_a'), root).toEqual([...slots].sort());
    }
    expect(slotsWith('אכל', 'paal.future.a')).toEqual(
      ['future1s', 'future2ms', 'future3ms', 'future3fs', 'future1p', 'future2fp', 'future3fp'].sort(),
    );
    expect(slotsWith('אכל', 'paal.future.guttural_a')).toEqual([]);
  });

  it('does not count the "a" of the ending ־נָה', () => {
    expect(table('אכל', 'paal').forms.imperativeFp?.rules).not.toContain('paal.future.a');
    expect(table('אכל', 'paal').forms.imperativeFp?.hebrew).toBe(nfc('אֱכוֹלְנָה'));
  });
});

describe('a first י that drops, with a regular infinitive', () => {
  it('leaves no shva under the silent י', () => {
    const infinitive = (facts: Partial<VerbFacts>) => {
      const r = conjugate('ירש', 'paal', facts);
      return r.ok ? r.conjugation.forms.infinitive?.hebrew : undefined;
    };
    const expected = 'לִירוֹשׁ'.normalize('NFC');
    expect(infinitive({ firstLetter: 'drops', infinitive: 'regular' })).toBe(expected);
    expect(infinitive({ firstLetter: 'stays', infinitive: 'regular' })).toBe(expected);
    expect(infinitive({ firstLetter: 'drops', infinitive: 'short' })).toBe('לָרֶשֶׁת'.normalize('NFC'));
  });
});
