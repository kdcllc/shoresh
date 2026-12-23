import type { RuleId } from './types';

/** One "why this form?" note: a short title, one plain explanation and a Hebrew example. */
export interface RuleNote {
  title: string;
  text: string;
  example: string;
}

/** The "why this form?" notes, one per rule id. */
export const RULE_NOTES: Record<RuleId, RuleNote> = {
  'strong.template': {
    title: 'Regular pattern',
    text: 'This verb follows the standard pattern for its binyan, and every root letter stays in the form.',
    example: 'כָּתַב',
  },
  'paal.future.a': {
    title: 'Future with "a"',
    text: 'This verb takes an "a" vowel in the future, where most verbs of this binyan take "o".',
    example: 'יִלְמַד',
  },
  'paal.future.guttural_a': {
    title: 'Throat letter changes the vowel',
    text: 'A throat letter, such as ח or ע, in the middle or at the end of the root turns the future "o" into "a".',
    example: 'יִשְׁמַע',
  },
  'paal.present.stative': {
    title: 'Verbs of state',
    text: 'Some verbs that describe a state, such as being big, use a different present shape.',
    example: 'גָּדֵל',
  },
  'guttural.no_double': {
    title: 'This letter is not doubled',
    text: 'The letters א, ה, ח, ע and ר are not doubled, so the vowel before them often gets longer.',
    example: 'מְבָרֵךְ',
  },
  'guttural.hataf': {
    title: 'Throat letter takes a short vowel',
    text: 'A throat letter (א, ה, ח or ע) is hard to say with no vowel, so it gets a very short one, usually "a" or "e".',
    example: 'שָׁאֲלָה',
  },
  'guttural.prefix_a': {
    title: 'Front vowel changes',
    text: 'Before a throat letter (א, ה, ח or ע), the vowel at the front of the form changes, usually to "a" or "e".',
    example: 'יַעֲבוֹד',
  },
  furtive_patah: {
    title: 'Extra "a" before the end',
    text: 'An extra short "a" sound is said before a final ח or ע; it is not a root letter.',
    example: 'שׁוֹמֵעַ',
  },
  'final_alef.silent': {
    title: 'Final א is usually silent',
    text: 'A final א is usually silent, and endings attach right after it.',
    example: 'קָרָאתִי',
  },
  'final_he.ending': {
    title: 'Final ה changes',
    text: 'A root ending in ה shows it only at the end of some forms; other forms use י, ת or just a vowel.',
    example: 'בָּנִיתִי',
  },
  'nun.assimilates': {
    title: 'First letter drops out',
    text: 'The first נ of the root (in a few verbs, a first י) is gone from this form. Usually the next letter gets a dot in its place.',
    example: 'יִסַּע',
  },
  'yod.drops': {
    title: 'First י disappears',
    text: 'The first י of the root is dropped in this form.',
    example: 'תֵּשֵׁב',
  },
  'yod.to_o': {
    title: 'First י becomes ו',
    text: 'The first י of the root turns into ו in this form. The ו is usually said "o", sometimes "u" or "v".',
    example: 'הוֹשִׁיב',
  },
  'hollow.no_middle': {
    title: 'Middle letter disappears',
    text: 'The middle root letter is gone from this form; it does not appear in the spelling at all.',
    example: 'גַּרְתִּי',
  },
  'hollow.vowel_middle': {
    title: 'Middle letter shows as a vowel',
    text: 'The middle root letter appears as a vowel, usually ו or י, instead of a consonant.',
    example: 'לָגוּר',
  },
  polel: {
    title: 'Last letter repeats',
    text: 'This form has an "o" sound, then the same root letter twice. Roots with ו or י in the middle often work this way.',
    example: 'הִתְגּוֹרֵר',
  },
  'hitpael.swap': {
    title: 'The ת swaps places',
    text: 'When the root starts with a hissing letter, the prefix ת moves after that letter.',
    example: 'הִשְׁתַּמֵּשׁ',
  },
  'hitpael.swap_change': {
    title: 'The ת swaps and changes',
    text: 'The prefix ת moves after the first letter and turns into ט or ד to match its sound.',
    example: 'הִצְטַלֵּם',
  },
  'hitpael.merged': {
    title: 'The ת joins the next letter',
    text: 'The prefix ת is not written before ד, ט or ת. The next letter gets a dot instead.',
    example: 'הִטַּהֵר',
  },
  'hollow.yod_middle': {
    title: 'Middle ו becomes י',
    text: 'The middle ו of the root becomes a י with a dot in this form.',
    example: 'קִיֵּם',
  },
  'doubled.merged': {
    title: 'Two equal letters become one',
    text: 'The last two root letters are the same, so this form writes them once. A dot often shows it before an ending.',
    example: 'הֵקֵלָּה',
  },
  'dagesh.after_closed': {
    title: 'Dot in ב, כ or פ',
    text: 'After a syllable that ends in a consonant, the letters ב, כ and פ get a dot and a hard sound.',
    example: 'יִשְׁבּוֹר',
  },
  'dagesh.soft': {
    title: 'No dot in this letter',
    text: 'The letters ב, כ and פ have no dot and a soft sound here, usually because they follow a vowel.',
    example: 'לָבַשׁ',
  },
  'past.ending': {
    title: 'Past ending',
    text: 'The ending added to a past form shows who did the action.',
    example: 'כָּתַבְנוּ',
  },
  'future.prefix': {
    title: 'Future prefix',
    text: 'The letter at the front of a future form helps show who will do the action.',
    example: 'נִכְתּוֹב',
  },
  'fem_pl.formal': {
    title: 'Formal "they" or "you" for women',
    text: 'This form is formal; everyday speech uses the matching form that ends in ו.',
    example: 'תִּכְתּוֹבְנָה',
  },
  'past2pl.stress': {
    title: 'Stress in the plural "you"',
    text: 'The spelling is as shown, but it is usually said with the stress one syllable earlier.',
    example: 'כְּתַבְתֶּם',
  },
  'irregular.stored': {
    title: 'Irregular verb',
    text: 'This verb does not follow a pattern, so the form comes from a fixed list in Shoresh.',
    example: 'לָלֶכֶת',
  },
  'noun.action': {
    title: 'Possible action noun',
    text: 'This is a possible noun for the action, but many verbs use a different noun instead.',
    example: 'כְּתִיבָה',
  },
  'noun.pattern_hint': {
    title: 'A hint, not a promise',
    text: 'Words of this shape often share a kind of meaning, such as a place, a tool, a person or a quality. It is a hint, not a guarantee.',
    example: 'מִסְעָדָה',
  },
  'noun.regular_action': {
    title: 'Usual action noun',
    text: 'Verbs of this binyan usually make their action noun this way, but some do not.',
    example: 'הַרְגָּשָׁה',
  },
  'spelling.no_vav': {
    title: 'Spelled without ו',
    text: 'A few verbs that start with א are spelled without ו in the future, so תֹּאכַל has no ו even though it is said "tokhal".',
    example: 'תֹּאכַל',
  },
  'noun.construct': {
    title: '"Book of"',
    text: 'This is the form of a noun that stands right before another noun: the first word in "book of stories". Many nouns do not change here.',
    example: 'סֵפֶר',
  },
  'noun.construct_t': {
    title: 'Final ה becomes ת',
    text: 'A noun that ends in ה with an "a" sound gets a ת in its place, before another noun and before an ending.',
    example: 'טוֹבָתִי',
  },
  'noun.construct_plural': {
    title: '"Books of"',
    text: 'Before another noun, the plural ending ־ִים becomes ־ֵי. The plural ending ־וֹת stays.',
    example: 'סִפְרֵי',
  },
  'noun.owner': {
    title: 'The ending shows the owner',
    text: 'A short ending on the noun says whose it is. Everyday speech often uses a separate word for this, such as שֶׁלִּי for "my".',
    example: 'סִפְרִי',
  },
  'noun.owner_plural': {
    title: 'The י shows more than one',
    text: 'After a plural noun, the endings are written with a י, so "my books" and "my book" do not sound the same.',
    example: 'סְפָרַי',
  },
  'noun.vowels_change': {
    title: 'Vowels inside change',
    text: 'The ending or the next noun takes the stress, so vowels earlier in the word get shorter or change.',
    example: 'דְּבָרִי',
  },
  'noun.form_stored': {
    title: 'From a fixed list',
    text: 'This noun does not fully follow the rules, so part of the form comes from a fixed list in Shoresh.',
    example: 'מַתְּנַת',
  },
};
