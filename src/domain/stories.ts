// Story builder, AI prompt builder and pasted-story parser. Pure functions: time,
// ids and randomness come in as arguments (a seeded mulberry32 PRNG), and nothing
// here calls a network or AI service.
//
// The sentence frames below are original to Shoresh (see docs/HEBREW.md). Frame
// words carry full niqqud; learner words are inserted exactly as stored.

import type { Gender, Story, StoryLine, Word } from './types';
import { hasHebrew, toSearchKey } from './hebrew';
import { findSeedWord } from './seed';

// ---------------------------------------------------------------------------
// Seeded randomness

/** mulberry32: a small deterministic PRNG returning floats in [0, 1). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates shuffle into a new array. */
function shuffle<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const a = out[i] as T;
    out[i] = out[j] as T;
    out[j] = a;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Characters and frames

interface Character {
  /** Name with niqqud. */
  he: string;
  /** Name with the prefix לְ ("to/for"), used in "יֵשׁ לְ…" (… has). */
  heWithLe: string;
  en: string;
  gender: Gender;
  /** "happy" agreeing with the character. */
  happy: string;
}

const DAVID: Character = {
  he: 'דָּוִד',
  heWithLe: 'לְדָוִד',
  en: 'David',
  gender: 'masculine',
  happy: 'שָׂמֵחַ',
};

const RUTH: Character = {
  he: 'רוּת',
  heWithLe: 'לְרוּת',
  en: 'Ruth',
  gender: 'feminine',
  happy: 'שְׂמֵחָה',
};

/** The two story characters, exported for the UI and tests. */
export const STORY_CHARACTERS = { david: DAVID, ruth: RUTH } as const;

const FRAME = {
  /** זֶה סִפּוּר עַל … — "This is a story about …" */
  opening: (c: Character): string => `זֶה סִפּוּר עַל ${c.he}.`,
  /** יֵשׁ לְ… … — "… has a …" */
  has: (c: Character, noun: string): string => `יֵשׁ ${c.heWithLe} ${noun}.`,
  /** זֶה / זֹאת … … — "This is a … …" */
  describe: (gender: Gender, noun: string, adjective: string): string =>
    `${gender === 'feminine' ? 'זֹאת' : 'זֶה'} ${noun} ${adjective}.`,
  /** … … כָּל יוֹם — "… … every day." */
  everyDay: (c: Character, verb: string): string => `${c.he} ${verb} כָּל יוֹם.`,
  /** בַּסּוֹף, … שָׂמֵחַ / שְׂמֵחָה — "In the end, … is happy." */
  closing: (c: Character): string => `בַּסּוֹף, ${c.he} ${c.happy}.`,
};

// ---------------------------------------------------------------------------
// English helpers

/**
 * A gloss that reads naturally inside a sentence: the first sense only (text before
 * the first `;` or `,`), without a leading "to ", "a ", "an " or "the ".
 */
function sentenceGloss(english: string): string {
  const firstSense = (english.replace(/\s*\([^)]*\)/g, '').split(/[;,]/)[0] ?? '').trim();
  const bare = firstSense.replace(/^(?:to|a|an|the)\s+/i, '').trim();
  return bare || english.trim();
}

/** "a" or "an" for the word that follows. */
function article(next: string): string {
  return /^[aeiou]/i.test(next) ? 'an' : 'a';
}

// ---------------------------------------------------------------------------
// Usable words

interface UsableNoun {
  kind: 'noun';
  word: Word;
  surface: string;
  gender: Gender;
}

interface UsableVerb {
  kind: 'verb';
  word: Word;
  ms: string;
  fs: string;
  en3s: string;
}

interface UsableAdjective {
  kind: 'adjective';
  word: Word;
  ms: string;
  fs: string;
}

type Usable = UsableNoun | UsableVerb | UsableAdjective;

/**
 * Search keys of plural-only nouns (such as מְגוּרִים "housing"). The noun frame
 * ("… has a …") and the adjective frame (זֶה / זֹאת + a singular adjective) are
 * singular, so these nouns are not used in stories.
 */
const PLURAL_ONLY_NOUN_KEYS: ReadonlySet<string> = new Set(
  ['מְגוּרִים', 'מַיִם', 'שָׁמַיִם', 'פָּנִים', 'חַיִּים'].map(toSearchKey),
);

function nonEmpty(s: string | undefined): string | undefined {
  const t = s?.trim();
  return t ? t : undefined;
}

/**
 * Classifies a learner word for the story frames, filling a missing gender, verb
 * forms or English present from the matching seed word. Returns undefined when the
 * word cannot fill any frame.
 */
function toUsable(word: Word): Usable | undefined {
  const surface = word.hebrew.trim();
  if (!surface) return undefined;
  const seed = findSeedWord(word.hebrew, word.partOfSpeech)?.word;

  switch (word.partOfSpeech) {
    case 'noun': {
      if (PLURAL_ONLY_NOUN_KEYS.has(toSearchKey(surface))) return undefined;
      const gender = word.gender ?? seed?.gender;
      return gender ? { kind: 'noun', word, surface, gender } : undefined;
    }
    case 'verb': {
      const ms = nonEmpty(word.forms?.presentMs) ?? nonEmpty(seed?.forms?.presentMs);
      const fs = nonEmpty(word.forms?.presentFs) ?? nonEmpty(seed?.forms?.presentFs);
      const en3s = nonEmpty(word.englishPresent3s) ?? nonEmpty(seed?.englishPresent3s);
      return ms && fs && en3s ? { kind: 'verb', word, ms, fs, en3s } : undefined;
    }
    case 'adjective': {
      const ms = nonEmpty(seed?.adjectiveForms?.ms);
      const fs = nonEmpty(seed?.adjectiveForms?.fs);
      return ms && fs ? { kind: 'adjective', word, ms, fs } : undefined;
    }
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------------------
// Lines

function line(hebrew: string, english: string, wordIds: string[], marks: string[]): StoryLine {
  return { hebrew, english, wordIds, marks };
}

function nounLine(c: Character, n: UsableNoun): StoryLine {
  const gloss = sentenceGloss(n.word.english);
  return line(FRAME.has(c, n.surface), `${c.en} has ${article(gloss)} ${gloss}.`, [n.word.id], [
    n.surface,
  ]);
}

function adjectiveLine(n: UsableNoun, a: UsableAdjective): StoryLine {
  const form = n.gender === 'feminine' ? a.fs : a.ms;
  const adj = sentenceGloss(a.word.english);
  const noun = sentenceGloss(n.word.english);
  return line(
    FRAME.describe(n.gender, n.surface, form),
    `This is ${article(adj)} ${adj} ${noun}.`,
    [n.word.id, a.word.id],
    [n.surface, form],
  );
}

function verbLine(c: Character, v: UsableVerb): StoryLine {
  const form = c.gender === 'feminine' ? v.fs : v.ms;
  return line(FRAME.everyDay(c, form), `${c.en} ${v.en3s.replace(/\s*\([^)]*\)/g, '').trim()} every day.`, [v.word.id], [form]);
}

function union(lists: readonly string[][]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const id of list) {
      if (!seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// buildStory

export interface BuildStoryOptions {
  seed: number;
  /** Total lines, opening and closing included. Default 6; values below 3 count as 3. */
  maxLines?: number;
  learnerId: string;
  now: Date;
  id: string;
}

/**
 * Builds a short story about David or Ruth (picked by `seed`) from the learner's
 * words: an opening line, then noun ("… has a …"), noun + adjective ("This is a …")
 * and verb ("… every day") lines in rotation, then a closing line. The same seed and
 * words always give the same story. Returns null when no word can fill a frame.
 */
export function buildStory(words: Word[], opts: BuildStoryOptions): Story | null {
  const maxLines = Math.max(3, Math.floor(opts.maxLines ?? 6));
  const contentCap = maxLines - 2;

  const unique = new Map<string, Word>();
  for (const w of words) if (!unique.has(w.id)) unique.set(w.id, w);

  const usable: Usable[] = [];
  for (const w of unique.values()) {
    const u = toUsable(w);
    if (u) usable.push(u);
  }

  const rng = mulberry32(opts.seed);
  const character = rng() < 0.5 ? DAVID : RUTH;
  const nouns = shuffle(
    usable.filter((u): u is UsableNoun => u.kind === 'noun'),
    rng,
  );
  const verbs = shuffle(
    usable.filter((u): u is UsableVerb => u.kind === 'verb'),
    rng,
  );
  const adjectives = shuffle(
    usable.filter((u): u is UsableAdjective => u.kind === 'adjective'),
    rng,
  );

  const content: StoryLine[] = [];
  const introduced: UsableNoun[] = [];
  let ni = 0;
  let ai = 0;
  let vi = 0;
  while (content.length < contentCap) {
    let progressed = false;
    const noun = nouns[ni];
    if (noun && content.length < contentCap) {
      content.push(nounLine(character, noun));
      introduced.push(noun);
      ni += 1;
      progressed = true;
    }
    const adjective = adjectives[ai];
    const described = introduced[ai % Math.max(1, introduced.length)];
    if (adjective && described && content.length < contentCap) {
      content.push(adjectiveLine(described, adjective));
      ai += 1;
      progressed = true;
    }
    const verb = verbs[vi];
    if (verb && content.length < contentCap) {
      content.push(verbLine(character, verb));
      vi += 1;
      progressed = true;
    }
    if (!progressed) break;
  }

  if (content.length === 0) return null;

  const lines: StoryLine[] = [
    line(FRAME.opening(character), `This is a story about ${character.en}.`, [], []),
    ...content,
    line(FRAME.closing(character), `In the end, ${character.en} is happy.`, [], []),
  ];
  const wordIds = union(lines.map((l) => l.wordIds));
  const first = unique.get(wordIds[0] ?? '');

  return {
    id: opts.id,
    learnerId: opts.learnerId,
    title: `${character.en} and ${first ? sentenceGloss(first.english) : ''}`.trim(),
    lines,
    wordIds,
    source: 'template',
    createdAt: opts.now.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// buildAiPrompt

export interface AiPromptOptions {
  level?: 'beginner' | 'intermediate';
  lines?: number;
}

/**
 * A prompt to paste into any AI chat asking for a short modern-Hebrew story with
 * full niqqud that uses the given words, with an English line under each Hebrew line.
 */
export function buildAiPrompt(words: Word[], opts: AiPromptOptions = {}): string {
  const level = opts.level ?? 'beginner';
  const lines = opts.lines ?? 8;
  const list = words.map((w) => `${w.hebrew.trim()} — ${w.english.trim()}`);
  return [
    `Write a short story in modern Hebrew for a ${level} learner, about ${lines} lines long.`,
    'Write every Hebrew word with full niqqud (vowel points).',
    'Use only the words listed below plus very common words (such as pronouns, prepositions and simple connecting words).',
    'Under each Hebrew line, write its English translation on its own line.',
    'Reply with the story only: no title, notes or explanations.',
    '',
    'Words:',
    ...list,
  ].join('\n');
}

// ---------------------------------------------------------------------------
// parsePastedStory

/** Characters kept at the edges of a pasted word: letters, digits, niqqud and cantillation. */
const WORD_EDGE_TRIM =
  /^[^\p{L}\p{N}֑-ׇֽֿׁׂׅׄ]+|[^\p{L}\p{N}֑-ׇֽֿׁׂׅׄ]+$/gu;

function trimWordPunctuation(token: string): string {
  return token.replace(WORD_EDGE_TRIM, '');
}

export interface PastedStoryMeta {
  id: string;
  learnerId: string;
  now: Date;
  title?: string;
}

/**
 * Turns a pasted story (for example an AI chat's answer) into a Story. Lines with
 * Hebrew letters become story lines; the next non-Hebrew line becomes that line's
 * English. Learner words are matched by search key, so niqqud and final letters are
 * ignored, and each matching pasted word is marked exactly as pasted.
 */
export function parsePastedStory(text: string, words: Word[], meta: PastedStoryMeta): Story {
  const learnerKeys = words
    .map((w) => ({ id: w.id, key: toSearchKey(w.hebrew) }))
    .filter((k) => k.key !== '');
  const markKeys = learnerKeys.filter((k) => k.key.replace(/\s/g, '').length >= 2);

  const lines: StoryLine[] = [];
  let awaitingEnglish = false;
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (hasHebrew(trimmed)) {
      const lineKey = toSearchKey(trimmed);
      const wordIds = union([learnerKeys.filter((k) => lineKey.includes(k.key)).map((k) => k.id)]);
      const marks: string[] = [];
      for (const token of trimmed.split(/\s+/)) {
        const surface = trimWordPunctuation(token);
        if (!surface || marks.includes(surface)) continue;
        const tokenKey = toSearchKey(surface);
        if (markKeys.some((k) => tokenKey.includes(k.key))) marks.push(surface);
      }
      lines.push({ hebrew: trimmed, english: '', wordIds, marks });
      awaitingEnglish = true;
    } else if (awaitingEnglish) {
      const last = lines[lines.length - 1];
      if (last) last.english = trimmed;
      awaitingEnglish = false;
    }
  }

  const title = meta.title?.trim() || (lines[0]?.hebrew ?? '').slice(0, 40);

  return {
    id: meta.id,
    learnerId: meta.learnerId,
    title,
    lines,
    wordIds: union(lines.map((l) => l.wordIds)),
    source: 'pasted',
    createdAt: meta.now.toISOString(),
  };
}
