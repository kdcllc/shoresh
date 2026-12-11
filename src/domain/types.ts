// Shared domain types for Shoresh. Type-only module: no runtime code.

export type PartOfSpeech =
  | 'noun'
  | 'verb'
  | 'adjective'
  | 'adverb'
  | 'preposition'
  | 'pronoun'
  | 'phrase'
  | 'other';

export type Gender = 'masculine' | 'feminine';

export type Binyan = 'paal' | 'nifal' | 'piel' | 'pual' | 'hifil' | 'hufal' | 'hitpael';

export interface VerbForms {
  infinitive?: string;
  presentMs?: string;
  presentFs?: string;
  presentMp?: string;
  presentFp?: string;
  past3ms?: string;
}

export interface Learner {
  id: string;
  name: string;
  createdAt: string;
}

export interface Word {
  id: string;
  learnerId: string;
  /** Hebrew as typed; niqqud and cantillation are kept. */
  hebrew: string;
  /** Normalized key for search (see docs/HEBREW.md). */
  searchKey: string;
  transliteration?: string;
  english: string;
  partOfSpeech: PartOfSpeech;
  gender?: Gender;
  /** Bare root consonants, no separators or final forms, e.g. `כתב`. */
  root?: string;
  binyan?: Binyan;
  pattern?: string;
  forms?: VerbForms;
  /** English 3rd-person-singular gloss used in stories, e.g. `writes`. */
  englishPresent3s?: string;
  source?: string;
  notes?: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export type WordInput = Omit<Word, 'id' | 'learnerId' | 'searchKey' | 'createdAt' | 'updatedAt'>;

export type ReviewDirection = 'he-en' | 'en-he';

export type ReviewGrade = 'again' | 'hard' | 'good' | 'easy';

export interface ReviewState {
  /** `${wordId}:${direction}` */
  id: string;
  learnerId: string;
  wordId: string;
  direction: ReviewDirection;
  ease: number;
  intervalDays: number;
  repetitions: number;
  lapses: number;
  dueAt: string;
  lastReviewedAt?: string;
}

export interface SeedWord {
  hebrew: string;
  transliteration: string;
  english: string;
  partOfSpeech: PartOfSpeech;
  gender?: Gender;
  binyan?: Binyan;
  pattern?: string;
  forms?: VerbForms;
  englishPresent3s?: string;
  adjectiveForms?: { ms: string; fs: string };
}

export interface RootFamily {
  root: string;
  meaning: string;
  words: SeedWord[];
}

export interface StoryLine {
  hebrew: string;
  english: string;
  wordIds: string[];
  /** Exact substrings of `hebrew` to highlight as learned words (inflected forms included). */
  marks: string[];
}

export interface Story {
  id: string;
  learnerId: string;
  title: string;
  lines: StoryLine[];
  wordIds: string[];
  source: 'template' | 'pasted';
  createdAt: string;
}

export interface ExportFile {
  app: 'shoresh';
  version: 1;
  exportedAt: string;
  learner: Learner;
  words: Word[];
  reviews: ReviewState[];
  stories: Story[];
}
