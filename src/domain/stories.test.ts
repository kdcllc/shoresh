import { describe, expect, it } from 'vitest';
import { STORY_CHARACTERS, buildAiPrompt, buildStory, parsePastedStory } from './stories';
import { toSearchKey } from './hebrew';
import type { Story, Word, WordInput } from './types';

const NOW = new Date('2026-12-11T12:00:00.000Z');

function word(id: string, input: Partial<WordInput> & Pick<WordInput, 'hebrew' | 'english' | 'partOfSpeech'>): Word {
  return {
    id,
    learnerId: 'learner-1',
    searchKey: toSearchKey(input.hebrew),
    tags: [],
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
    ...input,
  };
}

// Learner words stored with full niqqud and their own data.
const BOOK = word('w-book', { hebrew: 'סֵפֶר', english: 'book', partOfSpeech: 'noun', gender: 'masculine' });
const LIBRARY = word('w-library', {
  hebrew: 'סִפְרִיָּה',
  english: 'library',
  partOfSpeech: 'noun',
  gender: 'feminine',
});
const BIG = word('w-big', { hebrew: 'גָּדוֹל', english: 'big, large', partOfSpeech: 'adjective' });
const SMALL = word('w-small', { hebrew: 'קָטָן', english: 'small', partOfSpeech: 'adjective' });
const WRITE = word('w-write', {
  hebrew: 'כָּתַב',
  english: 'to write',
  partOfSpeech: 'verb',
  forms: { presentMs: 'כּוֹתֵב', presentFs: 'כּוֹתֶבֶת' },
  englishPresent3s: 'writes',
});

const BASE = { learnerId: 'learner-1', now: NOW, id: 'story-1' };

function build(words: Word[], seed: number, maxLines?: number): Story {
  const story = buildStory(words, { ...BASE, seed, ...(maxLines === undefined ? {} : { maxLines }) });
  if (story === null) throw new Error('expected a story');
  return story;
}

/** The first seed in 0..999 whose story is about the given character. */
function seedFor(name: 'David' | 'Ruth'): number {
  for (let seed = 0; seed < 1000; seed += 1) {
    const story = buildStory([BOOK], { ...BASE, seed });
    if (story?.lines[1]?.english.startsWith(`${name} `)) return seed;
  }
  throw new Error(`no seed gives ${name}`);
}

const DAVID_SEED = seedFor('David');
const RUTH_SEED = seedFor('Ruth');
const CHARACTER_SEEDS = [
  { name: 'David', seed: DAVID_SEED },
  { name: 'Ruth', seed: RUTH_SEED },
] as const;

function contentLines(story: Story) {
  return story.lines.slice(1, -1);
}

describe('buildStory', () => {
  it('returns null when no word can fill a frame', () => {
    expect(buildStory([], { ...BASE, seed: 1 })).toBeNull();
    const unusable = [
      word('w-1', { hebrew: 'מְאוֹד', english: 'very', partOfSpeech: 'adverb' }),
      word('w-2', { hebrew: 'קוּקוּ', english: 'cuckoo', partOfSpeech: 'noun' }), // no gender, no seed match
      word('w-3', { hebrew: 'זִמְזֵם', english: 'to hum', partOfSpeech: 'verb' }), // no forms, no seed match
      word('w-4', { hebrew: 'כָּחֹל', english: 'blue', partOfSpeech: 'adjective' }), // no seed forms
      word('w-5', {
        hebrew: 'רָץ',
        english: 'to run',
        partOfSpeech: 'verb',
        forms: { presentMs: 'רָץ' }, // presentFs and englishPresent3s missing
      }),
    ];
    for (let seed = 0; seed < 5; seed += 1) {
      expect(buildStory(unusable, { ...BASE, seed })).toBeNull();
    }
  });

  it('skips adjectives when there is no usable noun', () => {
    expect(buildStory([BIG, SMALL], { ...BASE, seed: 3 })).toBeNull();
    const story = build([BIG, WRITE], 3, 20);
    expect(story.wordIds).toEqual(['w-write']);
    expect(story.lines.some((l) => l.wordIds.includes('w-big'))).toBe(false);
  });

  it('is deterministic for the same seed and uses both characters across seeds', () => {
    const words = [BOOK, LIBRARY, BIG, SMALL, WRITE];
    for (let seed = 0; seed < 20; seed += 1) {
      expect(buildStory(words, { ...BASE, seed })).toEqual(buildStory(words, { ...BASE, seed }));
    }
    const names = new Set(
      Array.from({ length: 40 }, (_, seed) => build(words, seed).title.split(' ')[0]),
    );
    expect(names).toEqual(new Set(['David', 'Ruth']));
  });

  it('opens and closes with the character frames', () => {
    const david = build([BOOK], DAVID_SEED);
    expect(david.lines[0]).toEqual({
      hebrew: 'זֶה סִפּוּר עַל דָּוִד.',
      english: 'This is a story about David.',
      wordIds: [],
      marks: [],
    });
    expect(david.lines.at(-1)).toEqual({
      hebrew: 'בַּסּוֹף, דָּוִד שָׂמֵחַ.',
      english: 'In the end, David is happy.',
      wordIds: [],
      marks: [],
    });

    const ruth = build([BOOK], RUTH_SEED);
    expect(ruth.lines[0]?.hebrew).toBe('זֶה סִפּוּר עַל רוּת.');
    expect(ruth.lines[0]?.english).toBe('This is a story about Ruth.');
    expect(ruth.lines.at(-1)?.hebrew).toBe('בַּסּוֹף, רוּת שְׂמֵחָה.');
    expect(ruth.lines.at(-1)?.english).toBe('In the end, Ruth is happy.');
    expect(STORY_CHARACTERS.david.he).toBe('דָּוִד');
    expect(STORY_CHARACTERS.ruth.he).toBe('רוּת');
  });

  it('uses the correct לְ form in the noun frame for each character', () => {
    const david = build([BOOK], DAVID_SEED);
    expect(contentLines(david)).toEqual([
      { hebrew: 'יֵשׁ לְדָוִד סֵפֶר.', english: 'David has a book.', wordIds: ['w-book'], marks: ['סֵפֶר'] },
    ]);
    const ruth = build([LIBRARY], RUTH_SEED);
    expect(contentLines(ruth)).toEqual([
      {
        hebrew: 'יֵשׁ לְרוּת סִפְרִיָּה.',
        english: 'Ruth has a library.',
        wordIds: ['w-library'],
        marks: ['סִפְרִיָּה'],
      },
    ]);
  });

  describe.each(CHARACTER_SEEDS)('agreement in a story about $name', ({ name, seed }) => {
    it('inflects the verb for the character and marks the full present form', () => {
      const story = build([WRITE], seed);
      const verbLine = contentLines(story)[0];
      if (name === 'David') {
        expect(verbLine).toEqual({
          hebrew: 'דָּוִד כּוֹתֵב כָּל יוֹם.',
          english: 'David writes every day.',
          wordIds: ['w-write'],
          marks: ['כּוֹתֵב'],
        });
      } else {
        expect(verbLine).toEqual({
          hebrew: 'רוּת כּוֹתֶבֶת כָּל יוֹם.',
          english: 'Ruth writes every day.',
          wordIds: ['w-write'],
          marks: ['כּוֹתֶבֶת'],
        });
      }
    });

    it('uses זֶה and the masculine adjective with a masculine noun', () => {
      const story = build([BOOK, BIG], seed);
      expect(contentLines(story)[1]).toEqual({
        hebrew: 'זֶה סֵפֶר גָּדוֹל.',
        english: 'This is a big book.',
        wordIds: ['w-book', 'w-big'],
        marks: ['סֵפֶר', 'גָּדוֹל'],
      });
    });

    it('uses זֹאת and the full feminine adjective with a feminine noun', () => {
      const story = build([LIBRARY, BIG], seed);
      expect(contentLines(story)[1]).toEqual({
        hebrew: 'זֹאת סִפְרִיָּה גְּדוֹלָה.',
        english: 'This is a big library.',
        wordIds: ['w-library', 'w-big'],
        marks: ['סִפְרִיָּה', 'גְּדוֹלָה'],
      });
    });

    it('agrees every adjective with its own noun in a mixed story', () => {
      const story = build([BOOK, LIBRARY, BIG, SMALL, WRITE], seed, 20);
      const adjectiveLines = story.lines.filter((l) => l.wordIds.length === 2);
      expect(adjectiveLines).toHaveLength(2);
      for (const l of adjectiveLines) {
        const [nounId, adjId] = l.wordIds;
        const feminine = nounId === 'w-library';
        expect(l.hebrew.startsWith(feminine ? 'זֹאת ' : 'זֶה ')).toBe(true);
        const forms: Record<string, [string, string]> = {
          'w-big': ['גָּדוֹל', 'גְּדוֹלָה'],
          'w-small': ['קָטָן', 'קְטַנָּה'],
        };
        const [ms, fs] = forms[adjId ?? ''] ?? ['?', '?'];
        expect(l.marks[1]).toBe(feminine ? fs : ms);
        expect(l.hebrew.includes(l.marks[1] ?? '?')).toBe(true);
      }
      const verbLine = story.lines.find((l) => l.wordIds.includes('w-write'));
      expect(verbLine?.marks).toEqual([name === 'David' ? 'כּוֹתֵב' : 'כּוֹתֶבֶת']);
    });
  });

  it('keeps learner niqqud exactly as stored and every mark is a substring of its line', () => {
    const oddlyPointed = word('w-odd', {
      hebrew: 'מִגְדָּל',
      english: 'tower',
      partOfSpeech: 'noun',
      gender: 'masculine',
    });
    const unpointed = word('w-bare', { hebrew: 'מחשב', english: 'computer', partOfSpeech: 'noun' });
    const story = build([oddlyPointed, unpointed, BIG], 11, 20);
    const all = story.lines.map((l) => l.hebrew).join('\n');
    expect(all).toContain('מִגְדָּל');
    expect(all).toContain(' מחשב'); // inserted without the seed's niqqud
    expect(all).not.toContain('מַחְשֵׁב');
    for (const l of story.lines) for (const m of l.marks) expect(l.hebrew).toContain(m);
  });

  it('lists the word ids of each line and their union on the story', () => {
    const story = build([BOOK, LIBRARY, BIG, SMALL, WRITE], 5, 20);
    expect(story.lines).toHaveLength(7); // opening + 2 nouns + 2 adjectives + 1 verb + closing
    const fromLines = [...new Set(story.lines.flatMap((l) => l.wordIds))];
    expect(story.wordIds).toEqual(fromLines);
    expect([...story.wordIds].sort()).toEqual(['w-big', 'w-book', 'w-library', 'w-small', 'w-write']);
    for (const l of contentLines(story)) {
      expect(l.wordIds.length).toBeGreaterThan(0);
      expect(l.marks).toHaveLength(l.wordIds.length);
    }
    expect(story.source).toBe('template');
    expect(story.id).toBe('story-1');
    expect(story.learnerId).toBe('learner-1');
    expect(story.createdAt).toBe(NOW.toISOString());
  });

  it("titles the story '<name> and <first word's english>'", () => {
    const story = build([BOOK, WRITE], DAVID_SEED);
    const firstId = story.wordIds[0];
    expect(firstId).toBe('w-book');
    expect(story.title).toBe('David and book');
    expect(build([WRITE], RUTH_SEED).title).toBe('Ruth and write');
  });

  it('fills gender, verb forms and adjective forms from seed data for unpointed words', () => {
    const bareBook = word('w-bare-book', { hebrew: 'ספר', english: 'a book', partOfSpeech: 'noun' });
    const bareLibrary = word('w-bare-lib', { hebrew: 'ספריה', english: 'the library', partOfSpeech: 'noun' });
    const bareWrite = word('w-bare-write', { hebrew: 'כתב', english: 'to write', partOfSpeech: 'verb' });
    const bareBig = word('w-bare-big', { hebrew: 'גדול', english: 'big', partOfSpeech: 'adjective' });

    const ruth = build([bareLibrary, bareBig, bareWrite], RUTH_SEED);
    expect(contentLines(ruth).map((l) => [l.hebrew, l.english, l.marks])).toEqual([
      ['יֵשׁ לְרוּת ספריה.', 'Ruth has a library.', ['ספריה']],
      ['זֹאת ספריה גְּדוֹלָה.', 'This is a big library.', ['ספריה', 'גְּדוֹלָה']],
      ['רוּת כּוֹתֶבֶת כָּל יוֹם.', 'Ruth writes every day.', ['כּוֹתֶבֶת']],
    ]);

    const david = build([bareBook, bareBig, bareWrite], DAVID_SEED);
    expect(contentLines(david).map((l) => l.hebrew)).toEqual([
      'יֵשׁ לְדָוִד ספר.',
      'זֶה ספר גָּדוֹל.',
      'דָּוִד כּוֹתֵב כָּל יוֹם.',
    ]);
  });

  it('writes natural English: first sense, no leading to/a/the, and "an" before a vowel', () => {
    const address = word('w-address', {
      hebrew: 'כְּתוֹבֶת',
      english: 'an address; label',
      partOfSpeech: 'noun',
      gender: 'feminine',
    });
    const important = word('w-important', { hebrew: 'חָשׁוּב', english: 'important', partOfSpeech: 'adjective' });
    const story = build([address, important], DAVID_SEED);
    expect(contentLines(story).map((l) => l.english)).toEqual([
      'David has an address.',
      'This is an important address.',
    ]);
    expect(contentLines(story)[1]?.hebrew).toBe('זֹאת כְּתוֹבֶת חֲשׁוּבָה.');
  });

  it('drops parenthetical notes from noun glosses and verb English presents', () => {
    const opening = word('w-opening', {
      hebrew: 'פְּתִיחָה',
      english: 'opening (the act)',
      partOfSpeech: 'noun',
      gender: 'feminine',
    });
    // Stored without forms: presentMs/Fs and "plays (a sound)" come from the seed word.
    const play = word('w-play', { hebrew: 'השמיע', english: 'to play (a sound)', partOfSpeech: 'verb' });
    const david = build([opening, play], DAVID_SEED);
    expect(contentLines(david).map((l) => l.english)).toEqual(['David has an opening.', 'David plays every day.']);
    expect(david.title).toBe('David and opening');
    const ruth = build([play], RUTH_SEED);
    expect(contentLines(ruth).map((l) => l.english)).toEqual(['Ruth plays every day.']);
    for (const l of [...david.lines, ...ruth.lines]) expect(l.english).not.toMatch(/[()]/);
  });

  it('never uses a plural-only noun such as מגורים in a noun or adjective line', () => {
    // The seed gives מְגוּרִים a gender, but "יֵשׁ לְ… מגורים" / "זֶה מגורים טוֹב" would be wrong.
    const housing = word('w-housing', { hebrew: 'מגורים', english: 'housing', partOfSpeech: 'noun' });
    const housingPointed = word('w-housing-pointed', {
      hebrew: 'מְגוּרִים',
      english: 'housing, living quarters (plural)',
      partOfSpeech: 'noun',
      gender: 'masculine',
    });
    const good = word('w-good', { hebrew: 'טוֹב', english: 'good', partOfSpeech: 'adjective' });
    expect(buildStory([housing, good], { ...BASE, seed: 1 })).toBeNull();
    expect(buildStory([housingPointed, BIG], { ...BASE, seed: 2 })).toBeNull();
    for (let seed = 0; seed < 20; seed += 1) {
      const story = build([housing, housingPointed, BOOK, good, BIG, WRITE], seed, 20);
      for (const l of story.lines) {
        expect(l.wordIds).not.toContain('w-housing');
        expect(l.wordIds).not.toContain('w-housing-pointed');
        expect(l.hebrew).not.toContain('מגורים');
        expect(l.hebrew).not.toContain('מְגוּרִים');
        expect(l.english).not.toContain('housing');
      }
      expect(story.lines.some((l) => l.wordIds.includes('w-book'))).toBe(true);
    }
  });

  it('keeps to maxLines (default 6) including the opening and closing lines', () => {
    const many = [BOOK, LIBRARY, BIG, SMALL, WRITE];
    expect(build(many, 2).lines).toHaveLength(6);
    expect(build(many, 2, 4).lines).toHaveLength(4);
    expect(build(many, 2, 1).lines).toHaveLength(3);
    expect(build(many, 2, 50).lines).toHaveLength(7);
  });

  it('does not mutate the input words', () => {
    const words = [BOOK, LIBRARY, BIG, WRITE].map((w) => structuredClone(w));
    const snapshot = structuredClone(words);
    build(words, 9, 20);
    expect(words).toEqual(snapshot);
  });
});

describe('buildAiPrompt', () => {
  it('asks for a modern Hebrew story with full niqqud and English lines, listing every word', () => {
    const prompt = buildAiPrompt([BOOK, LIBRARY, WRITE]);
    expect(prompt).toContain('modern Hebrew');
    expect(prompt).toContain('full niqqud');
    expect(prompt).toContain('beginner');
    expect(prompt).toContain('about 8 lines');
    expect(prompt).toMatch(/only the words listed below plus very common words/);
    expect(prompt).toMatch(/Under each Hebrew line, write its English translation/);
    for (const w of [BOOK, LIBRARY, WRITE]) {
      expect(prompt.split('\n')).toContain(`${w.hebrew} — ${w.english}`);
    }
  });

  it('takes the level and line count from options', () => {
    const prompt = buildAiPrompt([BOOK], { level: 'intermediate', lines: 5 });
    expect(prompt).toContain('intermediate');
    expect(prompt).toContain('about 5 lines');
    expect(prompt).not.toContain('beginner');
  });
});

describe('parsePastedStory', () => {
  const KING = word('w-king', { hebrew: 'מלך', english: 'king', partOfSpeech: 'noun' });
  const BIG_POINTED = word('w-big', { hebrew: 'גָּדוֹל', english: 'big', partOfSpeech: 'adjective' });
  const SEFER = word('w-sefer', { hebrew: 'ספר', english: 'book', partOfSpeech: 'noun' });
  const VAV = word('w-vav', { hebrew: 'ו', english: 'and', partOfSpeech: 'other' });
  const META = { id: 'pasted-1', learnerId: 'learner-1', now: NOW };

  const TEXT = [
    'Here is your story:',
    '',
    'הַמֶּלֶךְ גָּר בְּאַרְמוֹן גדול.',
    'The king lives in a big palace.',
    '',
    'הוּא אוֹהֵב סְפָרִים!',
    '',
    'He loves books.',
    'הַמַּלְכָּה שָׁרָה כָּל בֹּקֶר.',
    '',
  ].join('\r\n');

  it('pairs each Hebrew line with the next non-Hebrew line and ignores blank lines', () => {
    const story = parsePastedStory(TEXT, [KING, BIG_POINTED, SEFER, VAV], META);
    expect(story.lines.map((l) => [l.hebrew, l.english])).toEqual([
      ['הַמֶּלֶךְ גָּר בְּאַרְמוֹן גדול.', 'The king lives in a big palace.'],
      ['הוּא אוֹהֵב סְפָרִים!', 'He loves books.'],
      ['הַמַּלְכָּה שָׁרָה כָּל בֹּקֶר.', ''],
    ]);
    expect(story.source).toBe('pasted');
    expect(story.id).toBe('pasted-1');
    expect(story.learnerId).toBe('learner-1');
    expect(story.createdAt).toBe(NOW.toISOString());
  });

  it('matches learner words ignoring niqqud and final letters', () => {
    // wordIds follow the spec literally: any non-empty learner key found in the line's
    // key counts, so the one-letter ו matches; only marks ignore keys under 2 letters.
    const story = parsePastedStory(TEXT, [KING, BIG_POINTED, SEFER, VAV], META);
    expect(story.lines[0]?.wordIds).toEqual(['w-king', 'w-big', 'w-vav']);
    expect(story.lines[1]?.wordIds).toEqual(['w-sefer', 'w-vav']);
    expect(story.lines[2]?.wordIds).toEqual(['w-king']);
    expect(story.wordIds).toEqual(['w-king', 'w-big', 'w-vav', 'w-sefer']);
  });

  it('marks whole pasted words with their niqqud, trimming punctuation', () => {
    const story = parsePastedStory(TEXT, [KING, BIG_POINTED, SEFER, VAV], META);
    expect(story.lines[0]?.marks).toEqual(['הַמֶּלֶךְ', 'גדול']);
    expect(story.lines[1]?.marks).toEqual(['סְפָרִים']); // the one-letter ו is ignored for marks
    expect(story.lines[2]?.marks).toEqual(['הַמַּלְכָּה']);
    for (const l of story.lines) for (const m of l.marks) expect(l.hebrew).toContain(m);
  });

  it('marks learner מלך in pasted הַמֶּלֶךְ as הַמֶּלֶךְ', () => {
    const story = parsePastedStory('הַמֶּלֶךְ.', [KING], META);
    expect(story.lines).toEqual([{ hebrew: 'הַמֶּלֶךְ.', english: '', wordIds: ['w-king'], marks: ['הַמֶּלֶךְ'] }]);
  });

  it('titles the story with the first Hebrew line cut to 40 characters, unless a title is given', () => {
    const long = 'אֶתְמוֹל בַּבֹּקֶר הַיֶּלֶד הַקָּטָן הָלַךְ עִם אִמָּא שֶׁלּוֹ לַגַּן.';
    expect(long.length).toBeGreaterThan(40);
    const story = parsePastedStory(`${long}\nYesterday morning...`, [], META);
    expect(story.title).toBe(long.slice(0, 40));
    expect(story.title).toHaveLength(40);

    expect(parsePastedStory(TEXT, [], META).title).toBe('הַמֶּלֶךְ גָּר בְּאַרְמוֹן גדול.'.slice(0, 40));
    expect(parsePastedStory(TEXT, [], { ...META, title: 'The king' }).title).toBe('The king');
  });

  it('returns an empty story for text without Hebrew', () => {
    const story = parsePastedStory('No Hebrew here.\n\nNone at all.', [KING], META);
    expect(story.lines).toEqual([]);
    expect(story.wordIds).toEqual([]);
    expect(story.title).toBe('');
  });
});
