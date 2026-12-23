import { describe, expect, it } from 'vitest';
import { ROOT_FAMILIES } from '../seed/rootFamilies';
import { inflectNoun } from './nounForms';
import { buildNouns, NOUN_PATTERNS } from './nouns';
import { RULE_NOTES } from './ruleNotes';
import type { NounCandidate } from './types';

const nfc = (s: string) => s.normalize('NFC');

function find(root: string, id: string, facts?: Parameters<typeof buildNouns>[1]): NounCandidate | undefined {
  return buildNouns(root, facts).candidates.find((c) => c.pattern.id === id);
}
const sing = (root: string, id: string, facts?: Parameters<typeof buildNouns>[1]) => find(root, id, facts)?.singular;
const plur = (root: string, id: string) => find(root, id)?.plural;
const singulars = (root: string) => buildNouns(root).candidates.map((c) => c.singular);

describe('NOUN_PATTERNS', () => {
  it('has 21 patterns with unique ids, action nouns first and adjectives last', () => {
    expect(NOUN_PATTERNS).toHaveLength(21);
    expect(new Set(NOUN_PATTERNS.map((p) => p.id)).size).toBe(21);
    const kinds = NOUN_PATTERNS.map((p) => p.kind);
    expect(kinds.slice(0, 5)).toEqual(Array(5).fill('action'));
    expect(kinds.slice(-2)).toEqual(['adjective', 'adjective']);
  });

  it('gives the two CoCeC patterns different ids and Hebrew names', () => {
    const same = NOUN_PATTERNS.filter((p) => p.notation === 'CoCeC');
    expect(same).toHaveLength(2);
    expect(new Set(same.map((p) => p.id)).size).toBe(2);
    expect(new Set(same.map((p) => p.hebrewName)).size).toBe(2);
  });

  it('keeps every meaning to 12 words', () => {
    for (const p of NOUN_PATTERNS) expect(p.meaning.split(/\s+/).length).toBeLessThanOrEqual(12);
  });

  it('marks reliability by pattern', () => {
    const rel = (id: string) => NOUN_PATTERNS.find((p) => p.id === id)?.reliability;
    for (const id of ['piel.action', 'hifil.action', 'hitpael.action', 'cocec.doer']) expect(rel(id)).toBe('regular');
    expect(rel('segolate')).toBe('irregular');
    for (const id of ['paal.action', 'nifal.action', 'miccac', 'cacuc', 'heccec']) expect(rel(id)).toBe('hint');
  });
});

describe('buildNouns: the named examples', () => {
  it('builds the named examples', () => {
    expect(sing('כתב', 'miccac')).toBe(nfc('מִכְתָּב'));
    expect(sing('כתב', 'paal.action')).toBe(nfc('כְּתִיבָה'));
    expect(sing('ספר', 'piel.action')).toBe(nfc('סִפּוּר'));
    expect(sing('רגש', 'hifil.action')).toBe(nfc('הַרְגָּשָׁה'));
    expect(sing('לבש', 'hitpael.action')).toBe(nfc('הִתְלַבְּשׁוּת'));
    expect(sing('סגר', 'segolate')).toBe(nfc('סֶגֶר'));
    expect(sing('פתח', 'segolate')).toBe(nfc('פֶּתַח'));
  });

  it('knows the sin of a built-in root and guesses it for another', () => {
    const known = buildNouns('שמח');
    expect(known.guessed).not.toContain('sin');
    expect(known.candidates.find((c) => c.pattern.id === 'miccac')?.singular).toBe(nfc('מִשְׂמָח'));
    const guess = buildNouns('שער');
    expect(guess.guessed).toContain('sin');
    expect(sing('שער', 'miccac', { sin: [0] })).toBe(nfc('מִשְׂעָר'));
    expect(buildNouns('שער', { sin: [0] }).guessed).not.toContain('sin');
  });

  it('does not call the sound of ש a guess when the built-in verbs or words of the root settle it', () => {
    for (const root of ['שמר', 'ישב']) expect(buildNouns(root).guessed).not.toContain('sin');
    expect(buildNouns('שער').guessed).toContain('sin');
  });

  it('accepts any spelling of a root', () => {
    expect(sing('כ-ת-ב', 'miccac')).toBe(nfc('מִכְתָּב'));
    expect(sing('כתב', 'cocec.doer')).toBe(nfc('כּוֹתֵב'));
  });
});

describe('weak-class action nouns (Q10)', () => {
  it('follows the last-ה, hollow, first-י and first-נ changes', () => {
    expect(sing('בנה', 'paal.action')).toBe(nfc('בְּנִיָּה'));
    expect(sing('שנה', 'piel.action')).toBe(nfc('שִׁנּוּי'));
    expect(sing('ידע', 'hifil.action')).toBe(nfc('הוֹדָעָה'));
    expect(sing('קום', 'hifil.action')).toBe(nfc('הֲקָמָה'));
    expect(sing('נצל', 'hifil.action')).toBe(nfc('הַצָּלָה'));
    expect(sing('שיר', 'paal.action')).toBe(nfc('שִׁירָה'));
  });

  it('builds the intensive variants of hollow roots', () => {
    expect(sing('קום', 'piel.action', { intensive: 'doubled' })).toBe(nfc('קִיּוּם'));
    expect(sing('כונ', 'piel.action')).toBe(nfc('כִּוּוּן'));
    expect(sing('דוח', 'piel.action')).toBe(nfc('דִּוּוּחַ'));
    expect(sing('כונ', 'hitpael.action')).toBe(nfc('הִתְכַּוְּנוּת'));
    expect(sing('גור', 'hitpael.action')).toBe(nfc('הִתְגּוֹרְרוּת'));
    const polel = buildNouns('גור');
    expect(polel.notBuilt.map((p) => p.id)).toContain('piel.action');
    expect(polel.candidates.map((c) => c.pattern.id)).not.toContain('piel.action');
  });

  it('swaps or merges the ת of hitpa\'el action nouns like the verb', () => {
    expect(sing('שמש', 'hitpael.action')).toBe(nfc('הִשְׁתַּמְּשׁוּת'));
    expect(sing('זקנ', 'hitpael.action')).toBe(nfc('הִזְדַּקְּנוּת'));
    expect(sing('דבר', 'hitpael.action')).toBe(nfc('הִדַּבְּרוּת'));
  });

  it('uses the right rule ids', () => {
    const rules = (root: string, id: string) => find(root, id)?.rules ?? [];
    expect(rules('כתב', 'piel.action')[0]).toBe('noun.regular_action');
    expect(rules('כתב', 'hifil.action')[0]).toBe('noun.regular_action');
    expect(rules('כתב', 'hitpael.action')[0]).toBe('noun.regular_action');
    expect(rules('כתב', 'paal.action')[0]).toBe('noun.action');
    expect(rules('כתב', 'nifal.action')[0]).toBe('noun.action');
    expect(rules('כתב', 'miccac')[0]).toBe('noun.pattern_hint');
    expect(rules('שמש', 'hitpael.action')).toContain('hitpael.swap');
    for (const c of buildNouns('כתב').candidates) for (const r of c.rules) expect(RULE_NOTES[r]).toBeDefined();
  });

  it('builds hitpa\'el and pi\'el action nouns of a four-letter root, and nothing else', () => {
    const r = buildNouns('פרסמ');
    expect(r.candidates.map((c) => c.pattern.id)).toEqual(['piel.action', 'hitpael.action']);
    expect(r.candidates[0]?.singular).toBe(nfc('פִּרְסוּם'));
    expect(r.candidates[1]?.singular).toBe(nfc('הִתְפַּרְסְמוּת'));
    expect(r.notBuilt).toHaveLength(19);
  });
});

describe('guttural and weak roots in the other patterns', () => {
  it('repairs a first guttural (Q4)', () => {
    expect(sing('עבר', 'miccac')).toBe(nfc('מַעֲבָר'));
    expect(sing('חשב', 'maccec')).toBe(nfc('מַחְשֵׁב'));
    expect(sing('חבר', 'maccecet')).toBe(nfc('מַחְבֶּרֶת'));
  });

  it('repairs a last ח or ע', () => {
    expect(sing('קלח', 'maccecet')).toBe(nfc('מַקְלַחַת'));
    expect(sing('רבע', 'cocec.measure')).toBe(nfc('רוֹבַע'));
    expect(sing('פתח', 'maccec')).toBe(nfc('מַפְתֵּחַ'));
  });

  it('builds the last-ה cases and no other pattern', () => {
    const r = buildNouns('בנה');
    expect(r.candidates.map((c) => c.pattern.id)).toEqual([
      'paal.action',
      'nifal.action',
      'piel.action',
      'hitpael.action',
      'cocec.doer',
      'miccac',
      'cacuc',
    ]);
    expect(sing('בנה', 'miccac')).toBe(nfc('מִבְנֶה'));
    expect(sing('בנה', 'cacuc')).toBe(nfc('בָּנוּי'));
    expect(sing('בנה', 'cocec.doer')).toBe(nfc('בּוֹנֶה'));
    expect(r.notBuilt.map((p) => p.id)).toContain('maccec');
    for (const c of r.candidates) expect(c.plural).toBeUndefined();
  });

  it('builds the doer, CaCuC and CaCiC of a first-נ or first-י root like a strong root', () => {
    expect(sing('נסע', 'cocec.doer')).toBe(nfc('נוֹסֵעַ'));
    expect(sing('ישב', 'cocec.doer')).toBe(nfc('יוֹשֵׁב'));
    expect(sing('נתנ', 'cacuc')).toBe(nfc('נָתוּן'));
    expect(sing('ישב', 'cacic')).toBe(nfc('יָשִׁיב'));
    expect(buildNouns('נסע').notBuilt.map((p) => p.id)).toContain('miccac');
    expect(buildNouns('ישב').notBuilt.map((p) => p.id)).toContain('segolate');
  });

  it('gives the segolate the יֶלֶד shape, or none for a guttural middle or last א', () => {
    expect(sing('עבד', 'segolate')).toBe(nfc('עֶבֶד'));
    expect(sing('ילד', 'segolate')).toBeUndefined();
    for (const root of ['שאל', 'בחר', 'קרא']) {
      expect(buildNouns(root).notBuilt.map((p) => p.id)).toContain('segolate');
    }
    expect(NOUN_PATTERNS.find((p) => p.id === 'segolate')?.meaning).toContain('סֵפֶר');
  });
});

describe('plurals', () => {
  it('builds the listed plurals', () => {
    expect(plur('כתב', 'profession')).toBe(nfc('כַּתָּבִים'));
    expect(plur('ספר', 'piel.action')).toBe(nfc('סִפּוּרִים'));
    expect(plur('שחק', 'caccan')).toBe(nfc('שַׂחְקָנִים'));
    expect(plur('גדל', 'miccac')).toBe(nfc('מִגְדָּלִים'));
    expect(plur('כתב', 'cocec.doer')).toBe(nfc('כּוֹתְבִים'));
    expect(plur('סגר', 'cacuc')).toBe(nfc('סְגוּרִים'));
    expect(plur('שבר', 'cacic')).toBe(nfc('שְׁבִירִים'));
    expect(plur('ספר', 'segolate')).toBe(nfc('סְפָרִים'));
    expect(plur('רגש', 'hifil.action')).toBe(nfc('הַרְגָּשׁוֹת'));
    expect(plur('כתב', 'paal.action')).toBe(nfc('כְּתִיבוֹת'));
    expect(plur('לבש', 'hitpael.action')).toBe(nfc('הִתְלַבְּשׁוּיּוֹת'));
  });

  it('leaves the plural out for the patterns that have none', () => {
    const none = ['maccec', 'cicacon', 'maccecet', 'illness', 'ticcocet', 'cocec.measure', 'heccec'];
    for (const c of buildNouns('כתב').candidates) {
      if (none.includes(c.pattern.id)) expect(c.plural).toBeUndefined();
    }
    expect(find('כתב', 'miccac')?.plural).toBeDefined();
  });
});

describe('more action-noun shapes', () => {
  it("nif'al of a first guttural or ר takes tsere on ה", () => {
    expect(sing('עלמ', 'nifal.action')).toBe(nfc('הֵעָלְמוּת'));
    expect(sing('חלק', 'nifal.action')).toBe(nfc('הֵחָלְקוּת'));
    expect(sing('רדמ', 'nifal.action')).toBe(nfc('הֵרָדְמוּת'));
  });

  it("hif'il of a first י that drops or stays has holam, one that merges does not", () => {
    expect(sing('יסף', 'hifil.action')).toBe(nfc('הוֹסָפָה'));
    expect(sing('יפע', 'hifil.action')).toBe(nfc('הוֹפָעָה'));
    expect(sing('יכח', 'hifil.action')).toBe(nfc('הוֹכָחָה'));
    expect(sing('יצג', 'hifil.action')).toBe(nfc('הַצָּגָה'));
  });

  it("hif'il of a hollow or doubled root with a first guttural has segol", () => {
    expect(sing('אור', 'hifil.action')).toBe(nfc('הֶאָרָה'));
    expect(sing('ערר', 'hifil.action')).toBe(nfc('הֶעָרָה'));
    expect(sing('עזז', 'hifil.action')).toBe(nfc('הֶעָזָה'));
  });

  it("hif'il of a doubled root is built like a hollow one", () => {
    expect(sing('קלל', 'hifil.action')).toBe(nfc('הֲקָלָה'));
    expect(sing('גנן', 'hifil.action')).toBe(nfc('הֲגָנָה'));
  });

  it("pa'al of a doubled root is built like a strong one", () => {
    expect(sing('מדד', 'paal.action')).toBe(nfc('מְדִידָה'));
    expect(sing('גרר', 'paal.action')).toBe(nfc('גְּרִירָה'));
  });

  it('a four-letter root with a guttural second letter keeps a silent shva', () => {
    expect(sing('שחרר', 'piel.action')).toBe(nfc('שִׁחְרוּר'));
    expect(sing('זעזע', 'piel.action')).toBe(nfc('זִעְזוּעַ'));
    expect(sing('שחרר', 'hitpael.action')).toBe(nfc('הִשְׁתַּחְרְרוּת'));
  });

  it("hitpa'el and nif'al of a last-ה root drop the ה and double the middle", () => {
    expect(sing('נסה', 'hitpael.action')).toBe(nfc('הִתְנַסּוּת'));
    expect(sing('גלה', 'hitpael.action')).toBe(nfc('הִתְגַּלּוּת'));
    expect(sing('בנה', 'nifal.action')).toBe(nfc('הִבָּנוּת'));
    expect(sing('ראה', 'nifal.action')).toBe(nfc('הֵרָאוּת'));
    expect(plur('גלה', 'hitpael.action')).toBeUndefined();
    expect(buildNouns('בנה').notBuilt.map((p) => p.id)).toContain('hifil.action');
  });

  it('a first ח gives patah and a plain shva in miCCaC, miCCaCa and tiCCoCet', () => {
    expect(sing('חסנ', 'miccac')).toBe(nfc('מַחְסָן'));
    expect(sing('חשב', 'miccaca')).toBe(nfc('מַחְשָׁבָה'));
    expect(sing('חבש', 'ticcocet')).toBe(nfc('תַּחְבּוֹשֶׁת'));
  });
});

describe('details by root type', () => {
  it('gives heCCeC a hataf segol under a first א, ה or ע, and a plain shva under ח', () => {
    expect(sing('עבד', 'heccec')).toBe(nfc('הֶעֱבֵד'));
    expect(sing('אכל', 'heccec')).toBe(nfc('הֶאֱכֵל'));
    expect(sing('חזר', 'heccec')).toBe(nfc('הֶחְזֵר'));
  });

  it('gives a last א in maCCeCet and Ca22eCet the ־ֵאת ending, and none in tiCCoCet', () => {
    expect(sing('קרא', 'maccecet')).toBe(nfc('מַקְרֵאת'));
    expect(sing('קרא', 'illness')).toBe(nfc('קָרֵאת'));
    expect(buildNouns('קרא').notBuilt.map((p) => p.id)).toContain('ticcocet');
  });

  it('writes a consonant ו with its own holam or shuruk with both', () => {
    expect(sing('צוה', 'piel.action')).toBe(nfc('צִוּוּי'));
    expect(sing('קוה', 'cacuc')).toBe(nfc('קָווּי'));
    expect(sing('ותר', 'cocec.doer')).toBe(nfc('ווֹתֵר'));
    expect(plur('ותר', 'cocec.doer')).toBe(nfc('ווֹתְרִים'));
  });

  it('shapes CaCCan by its middle letter and keeps the last letter soft', () => {
    expect(sing('כעס', 'caccan')).toBe(nfc('כַּעֲסָן'));
    expect(sing('שחק', 'caccan', { sin: [0] })).toBe(nfc('שַׂחְקָן'));
    expect(sing('רקד', 'caccan')).toBe(nfc('רַקְדָן'));
    expect(sing('פחד', 'caccan')).toBe(nfc('פַּחְדָן'));
    expect(sing('סרב', 'caccan')).toBe(nfc('סַרְבָן'));
    expect(plur('רקד', 'caccan')).toBe(nfc('רַקְדָנִים'));
  });

  it('gives the CoCeC noun a patah under a middle ה, ח or ע', () => {
    expect(sing('רחב', 'cocec.measure')).toBe(nfc('רוֹחַב'));
    expect(sing('נער', 'cocec.measure')).toBe(nfc('נוֹעַר'));
  });

  it('gives Ca22aC a segol before a middle ה or ח, and nothing for a middle א or ע', () => {
    expect(sing('נהג', 'profession')).toBe(nfc('נֶהָג'));
    expect(plur('נהג', 'profession')).toBe(nfc('נֶהָגִים'));
    expect(sing('פחם', 'profession')).toBe(nfc('פֶּחָם'));
    expect(sing('חרש', 'profession')).toBe(nfc('חָרָשׁ'));
    for (const root of ['שאל', 'שער']) expect(buildNouns(root).notBuilt.map((p) => p.id)).toContain('profession');
  });

  it('gives Ca22aC for a middle י, which is a full consonant, and nothing for a middle ו', () => {
    expect(sing('ציר', 'profession')).toBe(nfc('צַיָּר'));
    expect(plur('ציר', 'profession')).toBe(nfc('צַיָּרִים'));
    expect(sing('טיס', 'profession')).toBe(nfc('טַיָּס'));
    expect(sing('דיג', 'profession')).toBe(nfc('דַּיָּג'));
    expect(sing('חיט', 'profession')).toBe(nfc('חַיָּט'));
    expect(buildNouns('קומ').notBuilt.map((p) => p.id)).toContain('profession');
  });

  it('notes the hataf repair only where one happened, and gives תּוֹאַר', () => {
    const rules = (root: string, id: string) => find(root, id)?.rules ?? [];
    expect(rules('עבד', 'heccec')).toContain('guttural.hataf');
    expect(rules('כעס', 'caccan')).toContain('guttural.hataf');
    expect(rules('חזר', 'heccec')).not.toContain('guttural.hataf');
    expect(rules('שחק', 'caccan')).not.toContain('guttural.hataf');
    expect(sing('תאר', 'cocec.measure')).toBe(nfc('תּוֹאַר'));
  });

  it('names the rule that shaped a form', () => {
    const rules = (root: string, id: string, facts?: Parameters<typeof buildNouns>[1]) => find(root, id, facts)?.rules ?? [];
    expect(rules('ישב', 'hifil.action')).toContain('yod.to_o');
    expect(rules('ישב', 'hifil.action')).not.toContain('yod.drops');
    expect(rules('קום', 'piel.action', { intensive: 'doubled' })).toContain('hollow.yod_middle');
    expect(rules('כונ', 'piel.action')).not.toContain('hollow.yod_middle');
    expect(rules('שיר', 'piel.action', { intensive: 'doubled' })).not.toContain('hollow.yod_middle');
    expect(rules('יצג', 'hifil.action')).toContain('nun.assimilates');
    for (const [root, id] of [['עבר', 'miccac'], ['חשב', 'miccaca'], ['חבש', 'ticcocet'], ['אור', 'hifil.action']] as const) {
      expect(rules(root, id), `${root} ${id}`).toContain('guttural.prefix_a');
    }
    expect(rules('עבר', 'maccec')).not.toContain('guttural.prefix_a');
    expect(rules('כתב', 'miccac')).not.toContain('guttural.prefix_a');
  });

  it('writes the CoCeC measure name with a vav and no "morning" in its meaning', () => {
    const p = NOUN_PATTERNS.find((q) => q.id === 'cocec.measure');
    expect(p?.hebrewName).toBe(nfc('קוֹטֶל'));
    expect(p?.meaning).not.toContain('morning');
  });
});

describe('buildNouns: the lists', () => {
  it('puts every pattern in exactly one list, in the order action, noun, adjective', () => {
    for (const root of ['כתב', 'בנה', 'קום', 'סבב', 'נסע', 'ישב', 'קרא', 'שמע', 'פרסמ', 'גור', 'עשה', 'אכל']) {
      const r = buildNouns(root);
      const ids = [...r.candidates.map((c) => c.pattern.id), ...r.notBuilt.map((p) => p.id)];
      expect(ids.slice().sort(), root).toEqual(NOUN_PATTERNS.map((p) => p.id).sort());
      const order = { action: 0, noun: 1, adjective: 2 } as const;
      const ranks = r.candidates.map((c) => order[c.pattern.kind]);
      expect(ranks, root).toEqual(ranks.slice().sort());
    }
  });

  it('lists the unbuilt patterns of בנה and קום', () => {
    expect(buildNouns('בנה').notBuilt.map((p) => p.id)).toContain('maccec');
    expect(buildNouns('קום').notBuilt.map((p) => p.id)).toContain('miccac');
  });

  it('gives two empty lists for a bad root', () => {
    for (const bad of ['', 'א', 'abc', 'כתבבבב']) {
      expect(buildNouns(bad)).toEqual({ candidates: [], notBuilt: [], guessed: [] });
    }
  });

  it('does not list a fact that changes nothing', () => {
    expect(buildNouns('כתב').guessed).toEqual([]);
    expect(buildNouns('קום').guessed).toContain('intensive');
    expect(buildNouns('קום', { intensive: 'doubled' }).guessed).not.toContain('intensive');
  });
});

describe('the built-in nouns and adjectives', () => {
  it('rebuilds at least 15 of them exactly', () => {
    const hits: string[] = [];
    for (const family of ROOT_FAMILIES) {
      for (const w of family.words) {
        if (w.partOfSpeech === 'verb') continue;
        if (singulars(family.root).includes(nfc(w.hebrew))) hits.push(w.hebrew);
      }
    }
    expect(hits.length).toBeGreaterThanOrEqual(15);
  });
});

describe('a plural the shape does not give', () => {
  it('is the same on the card and in the forms: מִקְרָאוֹת', () => {
    const mikra = 'מִקְרָא'.normalize('NFC');
    const plural = buildNouns('קרא').candidates.find((c) => c.singular === mikra)?.plural;
    expect(plural).toBe('מִקְרָאוֹת'.normalize('NFC'));
    expect(inflectNoun({ hebrew: mikra, gender: 'masculine', plural: plural ?? '' })?.forms['p.construct']?.hebrew).toBe('מִקְרְאוֹת'.normalize('NFC'));
  });
});
