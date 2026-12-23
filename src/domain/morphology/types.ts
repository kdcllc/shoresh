import type { Binyan, Gender } from '../types';

/** The 28 verb-form slots of a conjugation table, in display order. */
export const FORM_SLOTS = [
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
] as const;

/** One slot id of a conjugation table. */
export type FormSlot = (typeof FORM_SLOTS)[number];

/** The slots that are formal register only (feminine plural future and imperative). */
export const FORMAL_SLOTS = ['future2fp', 'future3fp', 'imperativeFp'] as const satisfies readonly FormSlot[];

/** Id of a verb the engine reads from a stored table instead of building. */
export type IrregularId = 'halakh' | 'natan' | 'lakach' | 'amar' | 'haya' | 'yakhol' | 'hera' | 'chaya';

/** A root plus its binyan and the optional facts that decide a form; every default comes from `defaultFacts`. */
export interface VerbFacts {
  /** The bare root letters. */
  root: string;
  /** The binyan to build in. */
  binyan: Binyan;
  /** Zero-based places in the root of a letter that is שׂ. */
  sin?: number[];
  /** The future vowel of a pa'al verb. */
  futureVowel?: 'o' | 'a' | 'e';
  /** The shape of a pa'al infinitive: `regular` (לִכְתּוֹב), `merged` (לִפּוֹל) or `short`, which covers both לָשֶׁבֶת and לָגַעַת. */
  infinitive?: 'regular' | 'merged' | 'short';
  /** The vowel of the infinitive. */
  infinitiveVowel?: 'o' | 'a';
  /** The present shape of a pa'al verb. */
  presentType?: 'active' | 'stativeE' | 'stativeO';
  /** What a first נ or י does: drops, stays or merges. */
  firstLetter?: 'drops' | 'stays' | 'merges';
  /** Whether a first guttural takes a hataf or a closed syllable in the future. */
  firstGuttural?: 'open' | 'closed';
  /** The middle vowel of a hollow root in the infinitive. */
  middleVowel?: 'u' | 'i' | 'o';
  /** How pi'el, pu'al and hitpa'el build hollow and doubled roots: `doubled` doubles the middle letter (קִיֵּם), `polel` repeats the last letter after a holam (סוֹבֵב), `vav` keeps a middle ו as a consonant (כִּוֵּן). */
  intensive?: 'doubled' | 'polel' | 'vav';
  /** Whether the vowel before an undoubled middle ח, ה or ע lengthens. */
  lengthens?: boolean;
  /** Set when the verb is read from a stored irregular table. */
  irregular?: IrregularId;
}

/** The name of a fact the caller may give or the engine may guess. */
export type FactName = Exclude<keyof VerbFacts, 'root' | 'binyan' | 'irregular'>;

/** Id of a "why this form?" rule note. */
export type RuleId =
  | 'strong.template'
  | 'paal.future.a'
  | 'paal.future.guttural_a'
  | 'paal.present.stative'
  | 'guttural.no_double'
  | 'guttural.hataf'
  | 'guttural.prefix_a'
  | 'furtive_patah'
  | 'final_alef.silent'
  | 'final_he.ending'
  | 'nun.assimilates'
  | 'yod.drops'
  | 'yod.to_o'
  | 'hollow.no_middle'
  | 'hollow.vowel_middle'
  | 'polel'
  | 'hitpael.swap'
  | 'hitpael.swap_change'
  | 'hitpael.merged'
  | 'doubled.merged'
  | 'hollow.yod_middle'
  | 'dagesh.after_closed'
  | 'dagesh.soft'
  | 'past.ending'
  | 'future.prefix'
  | 'fem_pl.formal'
  | 'past2pl.stress'
  | 'irregular.stored'
  | 'noun.action'
  | 'noun.pattern_hint'
  | 'noun.regular_action'
  | 'spelling.no_vav'
  | 'noun.construct'
  | 'noun.construct_t'
  | 'noun.construct_plural'
  | 'noun.owner'
  | 'noun.owner_plural'
  | 'noun.vowels_change'
  | 'noun.form_stored';

/** One built verb form with the rules that shaped it. */
export interface VerbForm {
  /** The pointed Hebrew form. */
  hebrew: string;
  /** The rules that shaped it; never empty. */
  rules: [RuleId, ...RuleId[]];
}

/** A full conjugation of one root in one binyan. */
export interface Conjugation {
  /** The facts used, with defaults filled in. */
  facts: VerbFacts;
  /** The built forms by slot; a slot the binyan lacks is absent. */
  forms: Partial<Record<FormSlot, VerbForm>>;
  /** Facts that were not given and could change a form for this root and binyan. */
  guessed: FactName[];
}

/** The outcome of a conjugation request. */
export type ConjugateResult =
  | { ok: true; conjugation: Conjugation }
  | { ok: false; reason: 'bad-root' | 'no-pattern' }; // `no-pattern`: a four-letter root in pa'al, nif'al, hif'il or huf'al

/** A noun, adjective or action-noun pattern the engine knows. */
export interface NounPattern {
  /** Stable id of the pattern. */
  id: string;
  /** The pattern written like `miCCaC`. */
  notation: string;
  /** The traditional Hebrew name of the pattern. */
  hebrewName: string;
  /** What kind of word the pattern makes. */
  kind: 'action' | 'noun' | 'adjective';
  /** The binyan an action pattern belongs to. */
  binyan?: Binyan;
  /** The usual grammatical gender. */
  gender: Gender;
  /** What the pattern usually means. */
  meaning: string;
  /** How far the pattern's meaning can be trusted. */
  reliability: 'regular' | 'hint' | 'irregular';
}

/** The verb facts that can change a noun candidate. */
export type NounFacts = Pick<VerbFacts, 'sin' | 'firstLetter' | 'middleVowel' | 'intensive' | 'lengthens'>;

/** One noun built from a root and a pattern. */
export interface NounCandidate {
  /** The bare root letters. */
  root: string;
  /** The pattern used. */
  pattern: NounPattern;
  /** The pointed singular. */
  singular: string;
  /** The pointed plural, when the engine builds one. */
  plural?: string;
  /** The rules that shaped the candidate. */
  rules: RuleId[];
}

/** The outcome of a noun lookup for a root. */
export interface NounResult {
  /** The nouns that could be built. */
  candidates: NounCandidate[];
  /** Patterns that fit the root but are not built. */
  notBuilt: NounPattern[];
  /** Noun facts that were not given, are not known from a built-in verb, and could change a candidate. */
  guessed: FactName[];
}
