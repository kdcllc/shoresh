// The irregular verbs the engine reads from a fixed table instead of building.
// Each table lists every slot the verb uses; a verb with no present (היה) or no infinitive and
// imperative (יכול) simply has no entry for those slots.

import type { Binyan } from '../types';
import type { FormSlot, IrregularId, VerbForm } from './types';

/** Slot order of a table row: infinitive, present (4), past (9), future (10), imperative (4). */
const ORDER: readonly FormSlot[] = [
  'infinitive',
  'presentMs',
  'presentFs',
  'presentMp',
  'presentFp',
  'past1s',
  'past2ms',
  'past2fs',
  'past3ms',
  'past3fs',
  'past1p',
  'past2mp',
  'past2fp',
  'past3p',
  'future1s',
  'future2ms',
  'future2fs',
  'future3ms',
  'future3fs',
  'future1p',
  'future2mp',
  'future3mp',
  'future2fp',
  'future3fp',
  'imperativeMs',
  'imperativeFs',
  'imperativeP',
  'imperativeFp',
];

/** One stored verb: its binyan and its forms, `-` for a slot the verb does not use. */
interface Row {
  binyan: Binyan;
  forms: readonly string[];
}

const ROWS: Readonly<Record<IrregularId, Row>> = {
  halakh: {
    binyan: 'paal',
    forms: [
      'לָלֶכֶת',
      'הוֹלֵךְ', 'הוֹלֶכֶת', 'הוֹלְכִים', 'הוֹלְכוֹת',
      'הָלַכְתִּי', 'הָלַכְתָּ', 'הָלַכְתְּ', 'הָלַךְ', 'הָלְכָה', 'הָלַכְנוּ', 'הֲלַכְתֶּם', 'הֲלַכְתֶּן', 'הָלְכוּ',
      'אֵלֵךְ', 'תֵּלֵךְ', 'תֵּלְכִי', 'יֵלֵךְ', 'תֵּלֵךְ', 'נֵלֵךְ', 'תֵּלְכוּ', 'יֵלְכוּ', 'תֵּלַכְנָה', 'תֵּלַכְנָה',
      'לֵךְ', 'לְכִי', 'לְכוּ', 'לֵכְנָה',
    ],
  },
  natan: {
    binyan: 'paal',
    forms: [
      'לָתֵת',
      'נוֹתֵן', 'נוֹתֶנֶת', 'נוֹתְנִים', 'נוֹתְנוֹת',
      'נָתַתִּי', 'נָתַתָּ', 'נָתַתְּ', 'נָתַן', 'נָתְנָה', 'נָתַנּוּ', 'נְתַתֶּם', 'נְתַתֶּן', 'נָתְנוּ',
      'אֶתֵּן', 'תִּתֵּן', 'תִּתְּנִי', 'יִתֵּן', 'תִּתֵּן', 'נִתֵּן', 'תִּתְּנוּ', 'יִתְּנוּ', 'תִּתֵּנָּה', 'תִּתֵּנָּה',
      'תֵּן', 'תְּנִי', 'תְּנוּ', 'תֵּנָּה',
    ],
  },
  lakach: {
    binyan: 'paal',
    forms: [
      'לָקַחַת',
      'לוֹקֵחַ', 'לוֹקַחַת', 'לוֹקְחִים', 'לוֹקְחוֹת',
      'לָקַחְתִּי', 'לָקַחְתָּ', 'לָקַחְתְּ', 'לָקַח', 'לָקְחָה', 'לָקַחְנוּ', 'לְקַחְתֶּם', 'לְקַחְתֶּן', 'לָקְחוּ',
      'אֶקַּח', 'תִּקַּח', 'תִּקְּחִי', 'יִקַּח', 'תִּקַּח', 'נִקַּח', 'תִּקְּחוּ', 'יִקְּחוּ', 'תִּקַּחְנָה', 'תִּקַּחְנָה',
      'קַח', 'קְחִי', 'קְחוּ', 'קַחְנָה',
    ],
  },
  amar: {
    binyan: 'paal',
    forms: [
      'לוֹמַר',
      'אוֹמֵר', 'אוֹמֶרֶת', 'אוֹמְרִים', 'אוֹמְרוֹת',
      'אָמַרְתִּי', 'אָמַרְתָּ', 'אָמַרְתְּ', 'אָמַר', 'אָמְרָה', 'אָמַרְנוּ', 'אֲמַרְתֶּם', 'אֲמַרְתֶּן', 'אָמְרוּ',
      'אוֹמַר', 'תֹּאמַר', 'תֹּאמְרִי', 'יֹאמַר', 'תֹּאמַר', 'נֹאמַר', 'תֹּאמְרוּ', 'יֹאמְרוּ', 'תֹּאמַרְנָה', 'תֹּאמַרְנָה',
      'אֱמוֹר', 'אִמְרִי', 'אִמְרוּ', 'אֱמֹרְנָה',
    ],
  },
  haya: {
    binyan: 'paal',
    forms: [
      'לִהְיוֹת',
      '-', '-', '-', '-',
      'הָיִיתִי', 'הָיִיתָ', 'הָיִית', 'הָיָה', 'הָיְתָה', 'הָיִינוּ', 'הֱיִיתֶם', 'הֱיִיתֶן', 'הָיוּ',
      'אֶהְיֶה', 'תִּהְיֶה', 'תִּהְיִי', 'יִהְיֶה', 'תִּהְיֶה', 'נִהְיֶה', 'תִּהְיוּ', 'יִהְיוּ', 'תִּהְיֶינָה', 'תִּהְיֶינָה',
      'הֱיֵה', 'הֱיִי', 'הֱיוּ', 'הֱיֶינָה',
    ],
  },
  yakhol: {
    binyan: 'paal',
    forms: [
      '-',
      'יָכוֹל', 'יְכוֹלָה', 'יְכוֹלִים', 'יְכוֹלוֹת',
      'יָכוֹלְתִּי', 'יָכוֹלְתָּ', 'יָכוֹלְתְּ', 'יָכוֹל', 'יָכְלָה', 'יָכוֹלְנוּ', 'יְכוֹלְתֶּם', 'יְכוֹלְתֶּן', 'יָכְלוּ',
      'אוּכַל', 'תּוּכַל', 'תּוּכְלִי', 'יוּכַל', 'תּוּכַל', 'נוּכַל', 'תּוּכְלוּ', 'יוּכְלוּ', 'תּוּכַלְנָה', 'תּוּכַלְנָה',
      '-', '-', '-', '-',
    ],
  },
  chaya: {
    binyan: 'paal',
    forms: [
      'לִחְיוֹת',
      'חַי', 'חַיָּה', 'חַיִּים', 'חַיּוֹת',
      'חָיִיתִי', 'חָיִיתָ', 'חָיִית', 'חַי', 'חָיְתָה', 'חָיִינוּ', 'חֲיִיתֶם', 'חֲיִיתֶן', 'חָיוּ',
      'אֶחְיֶה', 'תִּחְיֶה', 'תִּחְיִי', 'יִחְיֶה', 'תִּחְיֶה', 'נִחְיֶה', 'תִּחְיוּ', 'יִחְיוּ', 'תִּחְיֶינָה', 'תִּחְיֶינָה',
      'חֲיֵה', 'חֲיִי', 'חֲיוּ', 'חֲיֶינָה',
    ],
  },
  hera: {
    binyan: 'hifil',
    forms: [
      'לְהַרְאוֹת',
      'מַרְאֶה', 'מַרְאָה', 'מַרְאִים', 'מַרְאוֹת',
      'הֶרְאֵיתִי', 'הֶרְאֵיתָ', 'הֶרְאֵית', 'הֶרְאָה', 'הֶרְאֲתָה', 'הֶרְאֵינוּ', 'הֶרְאֵיתֶם', 'הֶרְאֵיתֶן', 'הֶרְאוּ',
      'אַרְאֶה', 'תַּרְאֶה', 'תַּרְאִי', 'יַרְאֶה', 'תַּרְאֶה', 'נַרְאֶה', 'תַּרְאוּ', 'יַרְאוּ', 'תַּרְאֶינָה', 'תַּרְאֶינָה',
      'הַרְאֵה', 'הַרְאִי', 'הַרְאוּ', 'הַרְאֶינָה',
    ],
  },
};

/** Single forms stored for a root that is otherwise built by rule: `root/binyan` then slot. */
const STORED_FORMS: Readonly<Record<string, Partial<Record<FormSlot, string>>>> = {
  'הנה/nifal': { infinitive: 'לֵיהָנוֹת' },
  'מדד/paal': { imperativeMs: 'מוֹד', imperativeFs: 'מוֹדִּי', imperativeP: 'מוֹדּוּ' },
};

/** The stored single forms of a root in a binyan, if it has any. */
export function storedForms(root: string, binyan: Binyan): Partial<Record<FormSlot, VerbForm>> {
  const out: Partial<Record<FormSlot, VerbForm>> = {};
  for (const [slot, hebrew] of Object.entries(STORED_FORMS[`${root}/${binyan}`] ?? {})) {
    out[slot as FormSlot] = { hebrew: hebrew.normalize('NFC'), rules: ['irregular.stored'] };
  }
  return out;
}

/** The binyan an irregular table belongs to. */
export function irregularBinyan(id: IrregularId): Binyan {
  return ROWS[id].binyan;
}

/** The stored forms of an irregular verb, by slot; a slot the verb does not use is absent. */
export function irregularForms(id: IrregularId): Partial<Record<FormSlot, VerbForm>> {
  const out: Partial<Record<FormSlot, VerbForm>> = {};
  ROWS[id].forms.forEach((hebrew, i) => {
    const slot = ORDER[i];
    if (slot && hebrew !== '-') out[slot] = { hebrew: hebrew.normalize('NFC'), rules: ['irregular.stored'] };
  });
  return out;
}
