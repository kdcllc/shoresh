import { describe, expect, it } from 'vitest';
import type { Binyan } from '../types';
import { buildStrong, makeForm, withShape } from './strong';
import { parseCells } from './letters';
import type { FormSlot } from './types';

const nfc = (s: string) => s.normalize('NFC');

/** The seven worked examples of the regular templates (nif'al future 1s is the אֶ- form). */
const EXPECTED: Record<Binyan, Partial<Record<FormSlot, string>>> = {
  paal: {
    infinitive: 'לִכְתּוֹב',
    presentMs: 'כּוֹתֵב',
    presentFs: 'כּוֹתֶבֶת',
    presentMp: 'כּוֹתְבִים',
    presentFp: 'כּוֹתְבוֹת',
    past1s: 'כָּתַבְתִּי',
    past2ms: 'כָּתַבְתָּ',
    past2fs: 'כָּתַבְתְּ',
    past3ms: 'כָּתַב',
    past3fs: 'כָּתְבָה',
    past1p: 'כָּתַבְנוּ',
    past2mp: 'כְּתַבְתֶּם',
    past2fp: 'כְּתַבְתֶּן',
    past3p: 'כָּתְבוּ',
    future1s: 'אֶכְתּוֹב',
    future2ms: 'תִּכְתּוֹב',
    future3fs: 'תִּכְתּוֹב',
    future2fs: 'תִּכְתְּבִי',
    future3ms: 'יִכְתּוֹב',
    future1p: 'נִכְתּוֹב',
    future2mp: 'תִּכְתְּבוּ',
    future3mp: 'יִכְתְּבוּ',
    future2fp: 'תִּכְתּוֹבְנָה',
    future3fp: 'תִּכְתּוֹבְנָה',
    imperativeMs: 'כְּתוֹב',
    imperativeFs: 'כִּתְבִי',
    imperativeP: 'כִּתְבוּ',
    imperativeFp: 'כְּתוֹבְנָה',
  },
  nifal: {
    infinitive: 'לְהִכָּנֵס',
    presentMs: 'נִכְנָס',
    presentFs: 'נִכְנֶסֶת',
    presentMp: 'נִכְנָסִים',
    presentFp: 'נִכְנָסוֹת',
    past1s: 'נִכְנַסְתִּי',
    past2ms: 'נִכְנַסְתָּ',
    past2fs: 'נִכְנַסְתְּ',
    past3ms: 'נִכְנַס',
    past3fs: 'נִכְנְסָה',
    past1p: 'נִכְנַסְנוּ',
    past2mp: 'נִכְנַסְתֶּם',
    past2fp: 'נִכְנַסְתֶּן',
    past3p: 'נִכְנְסוּ',
    future1s: 'אֶכָּנֵס',
    future2ms: 'תִּכָּנֵס',
    future3fs: 'תִּכָּנֵס',
    future2fs: 'תִּכָּנְסִי',
    future3ms: 'יִכָּנֵס',
    future1p: 'נִכָּנֵס',
    future2mp: 'תִּכָּנְסוּ',
    future3mp: 'יִכָּנְסוּ',
    future2fp: 'תִּכָּנַסְנָה',
    future3fp: 'תִּכָּנַסְנָה',
    imperativeMs: 'הִכָּנֵס',
    imperativeFs: 'הִכָּנְסִי',
    imperativeP: 'הִכָּנְסוּ',
    imperativeFp: 'הִכָּנַסְנָה',
  },
  piel: {
    infinitive: 'לְדַבֵּר',
    presentMs: 'מְדַבֵּר',
    presentFs: 'מְדַבֶּרֶת',
    presentMp: 'מְדַבְּרִים',
    presentFp: 'מְדַבְּרוֹת',
    past1s: 'דִּבַּרְתִּי',
    past2ms: 'דִּבַּרְתָּ',
    past2fs: 'דִּבַּרְתְּ',
    past3ms: 'דִּבֵּר',
    past3fs: 'דִּבְּרָה',
    past1p: 'דִּבַּרְנוּ',
    past2mp: 'דִּבַּרְתֶּם',
    past2fp: 'דִּבַּרְתֶּן',
    past3p: 'דִּבְּרוּ',
    future1s: 'אֲדַבֵּר',
    future2ms: 'תְּדַבֵּר',
    future3fs: 'תְּדַבֵּר',
    future2fs: 'תְּדַבְּרִי',
    future3ms: 'יְדַבֵּר',
    future1p: 'נְדַבֵּר',
    future2mp: 'תְּדַבְּרוּ',
    future3mp: 'יְדַבְּרוּ',
    future2fp: 'תְּדַבֵּרְנָה',
    future3fp: 'תְּדַבֵּרְנָה',
    imperativeMs: 'דַּבֵּר',
    imperativeFs: 'דַּבְּרִי',
    imperativeP: 'דַּבְּרוּ',
    imperativeFp: 'דַּבֵּרְנָה',
  },
  pual: {
    presentMs: 'מְסוּפָּר',
    presentFs: 'מְסוּפֶּרֶת',
    presentMp: 'מְסוּפָּרִים',
    presentFp: 'מְסוּפָּרוֹת',
    past1s: 'סוּפַּרְתִּי',
    past2ms: 'סוּפַּרְתָּ',
    past2fs: 'סוּפַּרְתְּ',
    past3ms: 'סוּפַּר',
    past3fs: 'סוּפְּרָה',
    past1p: 'סוּפַּרְנוּ',
    past2mp: 'סוּפַּרְתֶּם',
    past2fp: 'סוּפַּרְתֶּן',
    past3p: 'סוּפְּרוּ',
    future1s: 'אֲסוּפַּר',
    future2ms: 'תְּסוּפַּר',
    future3fs: 'תְּסוּפַּר',
    future2fs: 'תְּסוּפְּרִי',
    future3ms: 'יְסוּפַּר',
    future1p: 'נְסוּפַּר',
    future2mp: 'תְּסוּפְּרוּ',
    future3mp: 'יְסוּפְּרוּ',
    future2fp: 'תְּסוּפַּרְנָה',
    future3fp: 'תְּסוּפַּרְנָה',
  },
  hifil: {
    infinitive: 'לְהַרְגִּישׁ',
    presentMs: 'מַרְגִּישׁ',
    presentFs: 'מַרְגִּישָׁה',
    presentMp: 'מַרְגִּישִׁים',
    presentFp: 'מַרְגִּישׁוֹת',
    past1s: 'הִרְגַּשְׁתִּי',
    past2ms: 'הִרְגַּשְׁתָּ',
    past2fs: 'הִרְגַּשְׁתְּ',
    past3ms: 'הִרְגִּישׁ',
    past3fs: 'הִרְגִּישָׁה',
    past1p: 'הִרְגַּשְׁנוּ',
    past2mp: 'הִרְגַּשְׁתֶּם',
    past2fp: 'הִרְגַּשְׁתֶּן',
    past3p: 'הִרְגִּישׁוּ',
    future1s: 'אַרְגִּישׁ',
    future2ms: 'תַּרְגִּישׁ',
    future3fs: 'תַּרְגִּישׁ',
    future2fs: 'תַּרְגִּישִׁי',
    future3ms: 'יַרְגִּישׁ',
    future1p: 'נַרְגִּישׁ',
    future2mp: 'תַּרְגִּישׁוּ',
    future3mp: 'יַרְגִּישׁוּ',
    future2fp: 'תַּרְגֵּשְׁנָה',
    future3fp: 'תַּרְגֵּשְׁנָה',
    imperativeMs: 'הַרְגֵּשׁ',
    imperativeFs: 'הַרְגִּישִׁי',
    imperativeP: 'הַרְגִּישׁוּ',
    imperativeFp: 'הַרְגֵּשְׁנָה',
  },
  hufal: {
    presentMs: 'מוּרְגָּשׁ',
    presentFs: 'מוּרְגֶּשֶׁת',
    presentMp: 'מוּרְגָּשִׁים',
    presentFp: 'מוּרְגָּשׁוֹת',
    past1s: 'הוּרְגַּשְׁתִּי',
    past2ms: 'הוּרְגַּשְׁתָּ',
    past2fs: 'הוּרְגַּשְׁתְּ',
    past3ms: 'הוּרְגַּשׁ',
    past3fs: 'הוּרְגְּשָׁה',
    past1p: 'הוּרְגַּשְׁנוּ',
    past2mp: 'הוּרְגַּשְׁתֶּם',
    past2fp: 'הוּרְגַּשְׁתֶּן',
    past3p: 'הוּרְגְּשׁוּ',
    future1s: 'אוּרְגַּשׁ',
    future2ms: 'תּוּרְגַּשׁ',
    future3fs: 'תּוּרְגַּשׁ',
    future2fs: 'תּוּרְגְּשִׁי',
    future3ms: 'יוּרְגַּשׁ',
    future1p: 'נוּרְגַּשׁ',
    future2mp: 'תּוּרְגְּשׁוּ',
    future3mp: 'יוּרְגְּשׁוּ',
    future2fp: 'תּוּרְגַּשְׁנָה',
    future3fp: 'תּוּרְגַּשְׁנָה',
  },
  hitpael: {
    infinitive: 'לְהִתְלַבֵּשׁ',
    presentMs: 'מִתְלַבֵּשׁ',
    presentFs: 'מִתְלַבֶּשֶׁת',
    presentMp: 'מִתְלַבְּשִׁים',
    presentFp: 'מִתְלַבְּשׁוֹת',
    past1s: 'הִתְלַבַּשְׁתִּי',
    past2ms: 'הִתְלַבַּשְׁתָּ',
    past2fs: 'הִתְלַבַּשְׁתְּ',
    past3ms: 'הִתְלַבֵּשׁ',
    past3fs: 'הִתְלַבְּשָׁה',
    past1p: 'הִתְלַבַּשְׁנוּ',
    past2mp: 'הִתְלַבַּשְׁתֶּם',
    past2fp: 'הִתְלַבַּשְׁתֶּן',
    past3p: 'הִתְלַבְּשׁוּ',
    future1s: 'אֶתְלַבֵּשׁ',
    future2ms: 'תִּתְלַבֵּשׁ',
    future3fs: 'תִּתְלַבֵּשׁ',
    future2fs: 'תִּתְלַבְּשִׁי',
    future3ms: 'יִתְלַבֵּשׁ',
    future1p: 'נִתְלַבֵּשׁ',
    future2mp: 'תִּתְלַבְּשׁוּ',
    future3mp: 'יִתְלַבְּשׁוּ',
    future2fp: 'תִּתְלַבֵּשְׁנָה',
    future3fp: 'תִּתְלַבֵּשְׁנָה',
    imperativeMs: 'הִתְלַבֵּשׁ',
    imperativeFs: 'הִתְלַבְּשִׁי',
    imperativeP: 'הִתְלַבְּשׁוּ',
    imperativeFp: 'הִתְלַבֵּשְׁנָה',
  },
};

const ROOTS: Record<Binyan, string> = {
  paal: 'כתב',
  nifal: 'כנס',
  piel: 'דבר',
  pual: 'ספר',
  hifil: 'רגש',
  hufal: 'רגש',
  hitpael: 'לבש',
};

describe('buildStrong: the seven worked examples', () => {
  for (const binyan of Object.keys(EXPECTED) as Binyan[]) {
    it(`reproduces every form of ${ROOTS[binyan]} in ${binyan}`, () => {
      const conjugation = buildStrong({ root: ROOTS[binyan], binyan });
      const got = Object.fromEntries(
        Object.entries(conjugation.forms).map(([slot, form]) => [slot, form.hebrew]),
      );
      const want = Object.fromEntries(
        Object.entries(EXPECTED[binyan]).map(([slot, hebrew]) => [slot, nfc(hebrew as string)]),
      );
      expect(got).toEqual(want);
    });
  }

  it('writes every form in NFC, so equal words are equal strings', () => {
    for (const binyan of Object.keys(ROOTS) as Binyan[]) {
      for (const form of Object.values(buildStrong({ root: ROOTS[binyan], binyan }).forms)) {
        expect(form.hebrew).toBe(form.hebrew.normalize('NFC'));
      }
    }
  });
});

describe("buildStrong: pu'al and huf'al", () => {
  it.each(['pual', 'hufal'] as const)('%s has no infinitive and no imperative', (binyan) => {
    const forms = buildStrong({ root: 'ספר', binyan }).forms;
    for (const slot of ['infinitive', 'imperativeMs', 'imperativeFs', 'imperativeP', 'imperativeFp'] as const) {
      expect(forms[slot]).toBeUndefined();
    }
    expect(forms.presentMs).toBeDefined();
    expect(forms.future3ms).toBeDefined();
  });
});

describe("buildStrong: hitpa'el with a first sibilant or dental", () => {
  it.each([
    ['סדר', 'הִסְתַּדֵּר', 'hitpael.swap'],
    ['שמש', 'הִשְׁתַּמֵּשׁ', 'hitpael.swap'],
    ['צלמ', 'הִצְטַלֵּם', 'hitpael.swap_change'],
    ['זקנ', 'הִזְדַּקֵּן', 'hitpael.swap_change'],
  ])('%s gives %s', (root, past3ms, rule) => {
    const forms = buildStrong({ root, binyan: 'hitpael' }).forms;
    expect(forms.past3ms?.hebrew).toBe(nfc(past3ms));
    expect(forms.past3ms?.rules[0]).toBe(rule);
  });

  it('swaps in the future, the present and the infinitive too', () => {
    const forms = buildStrong({ root: 'סדר', binyan: 'hitpael' }).forms;
    expect(forms.future3ms?.hebrew).toBe(nfc('יִסְתַּדֵּר'));
    expect(forms.presentMs?.hebrew).toBe(nfc('מִסְתַּדֵּר'));
    expect(forms.infinitive?.hebrew).toBe(nfc('לְהִסְתַּדֵּר'));
    expect(forms.imperativeMs?.hebrew).toBe(nfc('הִסְתַּדֵּר'));
  });

  it('writes the sin dot of a first שׂ that swaps', () => {
    const forms = buildStrong({ root: 'שמח', binyan: 'hitpael', sin: [0] }).forms;
    expect(forms.past3ms?.hebrew).toBe(nfc('הִשְׂתַּמֵּחַ'));
  });

  it('merges the ת into a first ט, ד or ת', () => {
    expect(buildStrong({ root: 'טבל', binyan: 'hitpael' }).forms.past3ms?.hebrew).toBe(nfc('הִטַּבֵּל'));
    expect(buildStrong({ root: 'דבר', binyan: 'hitpael' }).forms.past3ms?.hebrew).toBe(nfc('הִדַּבֵּר'));
    expect(buildStrong({ root: 'תפס', binyan: 'hitpael' }).forms.past3ms?.hebrew).toBe(nfc('הִתַּפֵּס'));
  });
});

describe("buildStrong: pa'al facts", () => {
  it('builds יִלְמַד with לִלְמוֹד from futureVowel a and an o infinitive', () => {
    const { forms } = buildStrong({ root: 'למד', binyan: 'paal', futureVowel: 'a', infinitiveVowel: 'o' });
    expect(forms.future3ms?.hebrew).toBe(nfc('יִלְמַד'));
    expect(forms.infinitive?.hebrew).toBe(nfc('לִלְמוֹד'));
    expect(forms.imperativeMs?.hebrew).toBe(nfc('לְמַד'));
    expect(forms.future3ms?.rules[0]).toBe('paal.future.a');
  });

  it('builds an a infinitive when asked', () => {
    const { forms } = buildStrong({ root: 'שכב', binyan: 'paal', infinitiveVowel: 'a' });
    expect(forms.infinitive?.hebrew).toBe(nfc('לִשְׁכַּב'));
  });

  it('builds גָּדֵל with גְּדֵלָה from the stative present', () => {
    const { forms } = buildStrong({ root: 'גדל', binyan: 'paal', presentType: 'stativeE' });
    expect(forms.presentMs?.hebrew).toBe(nfc('גָּדֵל'));
    expect(forms.presentFs?.hebrew).toBe(nfc('גְּדֵלָה'));
    expect(forms.presentMp?.hebrew).toBe(nfc('גְּדֵלִים'));
    expect(forms.presentFp?.hebrew).toBe(nfc('גְּדֵלוֹת'));
    expect(forms.presentMs?.rules[0]).toBe('paal.present.stative');
  });

  it('builds the CaCoC stative present', () => {
    const { forms } = buildStrong({ root: 'גדל', binyan: 'paal', presentType: 'stativeO' });
    expect(forms.presentMs?.hebrew).toBe(nfc('גָּדוֹל'));
    expect(forms.presentFs?.hebrew).toBe(nfc('גְּדוֹלָה'));
  });

  it('fills the defaults and lists what was guessed', () => {
    const c = buildStrong({ root: 'כתב', binyan: 'paal' });
    expect(c.facts).toMatchObject({ futureVowel: 'o', infinitiveVowel: 'o', presentType: 'active' });
    expect(c.guessed).toEqual(['futureVowel', 'infinitiveVowel', 'presentType']);
    const given = buildStrong({ root: 'כתב', binyan: 'paal', futureVowel: 'o', infinitiveVowel: 'o', presentType: 'active' });
    expect(given.guessed).toEqual([]);
    expect(buildStrong({ root: 'דבר', binyan: 'piel' }).guessed).toEqual([]);
  });

  it('lists the sin dot as guessed for a root with ש that gave none', () => {
    expect(buildStrong({ root: 'שמר', binyan: 'paal', futureVowel: 'o', infinitiveVowel: 'o', presentType: 'active' }).guessed).toEqual(['sin']);
  });

  it('writes the sin dot where the facts say so', () => {
    const forms = buildStrong({ root: 'שמח', binyan: 'piel', sin: [0] }).forms;
    expect(forms.past3ms?.hebrew).toBe(nfc('שִׂמֵּחַ'));
  });

  it('rejects a root that is not three letters', () => {
    expect(() => buildStrong({ root: 'תרגמ', binyan: 'piel' })).toThrow(RangeError);
  });
});

describe('buildStrong: rules of a form', () => {
  const forms = buildStrong({ root: 'כתב', binyan: 'paal' }).forms;

  it('lists strong.template alone only when no other rule applies', () => {
    expect(forms.past3ms?.rules).toEqual(['strong.template']);
    expect(forms.presentMs?.rules).toEqual(['strong.template']);
    for (const form of Object.values(forms)) {
      if (form.rules.length > 1) expect(form.rules).not.toContain('strong.template');
    }
  });

  it('names the ending, the prefix and the formal register', () => {
    expect(forms.past1s?.rules).toContain('past.ending');
    expect(forms.future3ms?.rules).toContain('future.prefix');
    expect(forms.future3fp?.rules[0]).toBe('fem_pl.formal');
    expect(forms.imperativeFp?.rules[0]).toBe('fem_pl.formal');
    expect(forms.past2mp?.rules[0]).toBe('past2pl.stress');
  });

  it('puts the specific spelling rules before the generic ones', () => {
    expect(forms.future2fs?.rules).toEqual(['future.prefix']);
    expect(forms.imperativeFs?.rules).toEqual(['dagesh.soft']);
    expect(forms.past2fs?.rules).toEqual(['past.ending']);
  });
});

describe('buildStrong: a last letter that meets the same letter of an ending', () => {
  it('writes one נ with dagesh before a נ ending (זמנ and קטנ in hif\'il)', () => {
    const z = buildStrong({ root: 'זמנ', binyan: 'hifil' }).forms;
    expect(z.past1p?.hebrew).toBe(nfc('הִזְמַנּוּ'));
    expect(z.past1s?.hebrew).toBe(nfc('הִזְמַנְתִּי'));
    expect(z.future3fp?.hebrew).toBe(nfc('תַּזְמֵנָּה'));
    expect(buildStrong({ root: 'קטנ', binyan: 'hifil' }).forms.past1p?.hebrew).toBe(nfc('הִקְטַנּוּ'));
  });

  it('writes one ת with dagesh before a ת ending (שבת in pa\'al)', () => {
    const f = buildStrong({ root: 'שבת', binyan: 'paal' }).forms;
    expect(f.past1s?.hebrew).toBe(nfc('שָׁבַתִּי'));
    expect(f.past2ms?.hebrew).toBe(nfc('שָׁבַתָּ'));
    expect(f.past2fs?.hebrew).toBe(nfc('שָׁבַתְּ'));
    expect(f.past2mp?.hebrew).toBe(nfc('שְׁבַתֶּם'));
    expect(f.past2fp?.hebrew).toBe(nfc('שְׁבַתֶּן'));
  });

  it('holds in every binyan that has the form', () => {
    expect(buildStrong({ root: 'דבנ', binyan: 'piel' }).forms.past1p?.hebrew).toBe(nfc('דִּבַּנּוּ'));
    const merged: Record<Binyan, string> = {
      paal: 'סָכַנּוּ',
      nifal: 'נִסְכַּנּוּ',
      piel: 'סִכַּנּוּ',
      pual: 'סוּכַּנּוּ',
      hifil: 'הִסְכַּנּוּ',
      hufal: 'הוּסְכַּנּוּ',
      hitpael: 'הִסְתַּכַּנּוּ',
    };
    for (const binyan of Object.keys(merged) as Binyan[]) {
      expect(buildStrong({ root: 'סכנ', binyan }).forms.past1p?.hebrew).toBe(nfc(merged[binyan]));
    }
  });
});

describe('buildStrong: a last כ and the rules of a plain past', () => {
  it('gives the final ך its shva (מלכ in pa\'al)', () => {
    const { forms } = buildStrong({ root: 'מלכ', binyan: 'paal' });
    expect(forms.past3ms?.hebrew).toBe(nfc('מָלַךְ'));
    expect(forms.presentMs?.hebrew).toBe(nfc('מוֹלֵךְ'));
    expect(forms.imperativeP?.hebrew).toBe(nfc('מִלְכוּ'));
    expect(forms.imperativeP?.rules).toContain('dagesh.soft');
  });

  it('lists only past.ending for לָמַדְתִּי', () => {
    expect(buildStrong({ root: 'למד', binyan: 'paal' }).forms.past1s?.rules).toEqual(['past.ending']);
  });
});

describe('makeForm and withShape: rules from a builder', () => {
  const built = { cells: parseCells('כָּתַב'), rule: 'nun.assimilates', rules: ['final_alef.silent'] } as const;

  it('lists the rule and then the extra rules, in that order', () => {
    const form = makeForm('past3ms', { root: 'כתב', binyan: 'paal' }, { ...built, rules: [...built.rules] });
    expect(form.rules).toEqual(['nun.assimilates', 'final_alef.silent']);
  });

  it('keeps both when an ending is added', () => {
    const joined = withShape(() => ({ ...built, rules: [...built.rules] }), 'u');
    expect(joined.rule).toBe('nun.assimilates');
    expect(joined.rules).toEqual(['final_alef.silent']);
    const na = withShape(() => ({ ...built, rules: [...built.rules] }), 'na');
    expect(na.rule).toBe('nun.assimilates');
    expect(na.rules).toEqual(['final_alef.silent']);
  });
});
