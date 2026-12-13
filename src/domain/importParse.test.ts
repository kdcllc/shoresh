import { describe, expect, it } from 'vitest';
import type { Binyan } from './types';
import { MAX_IMPORT_ROWS, parseImport } from './importParse';
import { parseRoot } from './roots';

// All fixtures are short and hand-written in the same layout as the sources;
// none is copied from Pealim, Duolingo or any dictionary site.

describe('parseImport: empty input', () => {
  it.each([[''], ['   '], ['\n\t \n  \r\n']])('returns no rows for %j', (text) => {
    expect(parseImport(text)).toEqual({ format: 'lines', rows: [], truncated: false });
  });

  it('treats input holding only invisible marks and 🔊 as empty', () => {
    expect(parseImport('\uFEFF🔊\uFE0F \u200F\n')).toEqual({ format: 'lines', rows: [], truncated: false });
  });
});

describe('parseImport: pealim-table', () => {
  it('reads a table with a Word/Root/Part of speech/Meaning header row', () => {
    const text = [
      'Word\tRoot\tPart of speech\tMeaning',
      'כָּתַב katav\tכ - ת - ב\tVerb – pa\'al\tto write',
      'מִכְתָּב mikhtav\tכ - ת - ב\tNoun – miktal pattern, masculine\tletter (mail)',
    ].join('\n');

    const result = parseImport(text);

    expect(result.format).toBe('pealim-table');
    expect(result.truncated).toBe(false);
    expect(result.rows).toEqual([
      {
        line: 2,
        hebrew: 'כָּתַב',
        transliteration: 'katav',
        root: 'כתב',
        partOfSpeech: 'verb',
        binyan: 'paal',
        english: 'to write',
      },
      {
        line: 3,
        hebrew: 'מִכְתָּב',
        transliteration: 'mikhtav',
        root: 'כתב',
        partOfSpeech: 'noun',
        pattern: 'miktal',
        gender: 'masculine',
        english: 'letter (mail)',
      },
    ]);
  });

  it('detects a Pealim header row as pealim-table, not tsv, though "Word" and "Root" are tsv headers', () => {
    const text = 'word\troot\tpart of speech\tmeaning\nסֵפֶר sefer\tס - פ - ר\tNoun – masculine\tbook';
    const result = parseImport(text);
    expect(result.format).toBe('pealim-table');
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ hebrew: 'סֵפֶר', english: 'book', root: 'ספר', gender: 'masculine' });
  });

  it('detects a header-less table by its root column and skips captions and blank rows', () => {
    const text = [
      'Verbs from today',
      'דִּבֵּר diber\tד - ב - ר\tVerb – pi\'el\tto speak',
      '',
      'הִזְמִין hizmin\tז - מ - ן\tVerb – hif\'il\tto invite; to order',
      '\t\t\t',
    ].join('\n');

    const result = parseImport(text);

    expect(result.format).toBe('pealim-table');
    expect(result.rows).toEqual([
      {
        line: 2,
        hebrew: 'דִּבֵּר',
        transliteration: 'diber',
        root: 'דבר',
        partOfSpeech: 'verb',
        binyan: 'piel',
        english: 'to speak',
      },
      {
        line: 4,
        hebrew: 'הִזְמִין',
        transliteration: 'hizmin',
        root: 'זמנ',
        partOfSpeech: 'verb',
        binyan: 'hifil',
        english: 'to invite; to order',
      },
    ]);
  });

  it('uses the first of two spellings joined by ~', () => {
    const text = 'Word\tRoot\tPart of speech\tMeaning\nחֹדֶשׁ ~ חוֹדֶשׁ chodesh\tח - ד - ש\tNoun – kotel pattern, masculine\tmonth';
    const [row] = parseImport(text).rows;
    expect(row).toMatchObject({ hebrew: 'חֹדֶשׁ', transliteration: 'chodesh', pattern: 'kotel', english: 'month' });
  });

  it('splits transliteration from Hebrew and keeps multi-word Hebrew whole', () => {
    const text = 'Word\tRoot\tPart of speech\tMeaning\nבֵּית סֵפֶר beit sefer\t-\tNoun – masculine\tschool';
    const [row] = parseImport(text).rows;
    expect(row?.hebrew).toBe('בֵּית סֵפֶר');
    expect(row?.transliteration).toBe('beit sefer');
    expect(row?.root).toBeUndefined();
    expect(row?.partOfSpeech).toBe('noun');
  });

  it('keeps inner maqaf and geresh, and leaves transliteration unset when there is none', () => {
    const text = 'Word\tRoot\tPart of speech\tMeaning\nבֵּית־סֵפֶר\t-\tNoun\tschool\nצ׳יפס chips\t-\tNoun\tfries';
    const rows = parseImport(text).rows;
    expect(rows[0]?.hebrew).toBe('בֵּית־סֵפֶר');
    expect(rows[0]).not.toHaveProperty('transliteration');
    expect(rows[1]?.hebrew).toBe('צ׳יפס');
    expect(rows[1]?.transliteration).toBe('chips');
  });

  it('removes the 🔊 mark from the word cell', () => {
    const text = 'Word\tRoot\tPart of speech\tMeaning\n🔊 גָּדוֹל gadol\tג - ד - ל\tAdjective – katol pattern\tbig';
    const [row] = parseImport(text).rows;
    expect(row).toMatchObject({ hebrew: 'גָּדוֹל', transliteration: 'gadol', partOfSpeech: 'adjective' });
  });

  it('marks rows that lack Hebrew or English as problems and still returns them', () => {
    const text = 'Word\tRoot\tPart of speech\tMeaning\nkelev\t-\tNoun\tdog\nכֶּלֶב kelev\tכ - ל - ב\tNoun\t ';
    const rows = parseImport(text).rows;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ hebrew: '', english: 'dog', problem: 'No Hebrew' });
    expect(rows[1]).toMatchObject({ hebrew: 'כֶּלֶב', english: '', problem: 'No English' });
  });
});

describe('parseImport: part-of-speech rules', () => {
  const table = (pos: string) => `Word\tRoot\tPart of speech\tMeaning\nמִלָּה mila\t-\t${pos}\tword`;

  it.each<[string, Binyan]>([
    ["Verb – pa'al", 'paal'],
    ['Verb – paal', 'paal'],
    ["Verb – nif'al", 'nifal'],
    ['Verb – nifal', 'nifal'],
    ["Verb – pi'el", 'piel'],
    ['Verb – piel', 'piel'],
    ["Verb – pu'al", 'pual'],
    ['Verb – pual', 'pual'],
    ["Verb – hif'il", 'hifil'],
    ['Verb – hifil', 'hifil'],
    ["Verb – huf'al", 'hufal'],
    ['Verb – hufal', 'hufal'],
    ["Verb – hitpa'el", 'hitpael'],
    ['Verb – hitpael', 'hitpael'],
    ['Verb – pi’el', 'piel'],
    ['Verb – hitpaʼel', 'hitpael'],
    ['VERB — HIF’IL', 'hifil'],
    ["verb - nif'al", 'nifal'],
  ])('maps %s to binyan %s', (pos, binyan) => {
    const [row] = parseImport(table(pos)).rows;
    expect(row?.partOfSpeech).toBe('verb');
    expect(row?.binyan).toBe(binyan);
  });

  it('leaves binyan unset for an unknown binyan name', () => {
    const [row] = parseImport(table('Verb – unknown')).rows;
    expect(row?.partOfSpeech).toBe('verb');
    expect(row).not.toHaveProperty('binyan');
  });

  it('reads a noun pattern and gender', () => {
    const [row] = parseImport(table('Noun – miktala pattern, feminine')).rows;
    expect(row).toMatchObject({ partOfSpeech: 'noun', pattern: 'miktala', gender: 'feminine' });
  });

  it('leaves pattern unset for a noun with no pattern', () => {
    const [row] = parseImport(table('Noun – masculine')).rows;
    expect(row).toMatchObject({ partOfSpeech: 'noun', gender: 'masculine' });
    expect(row).not.toHaveProperty('pattern');
  });

  it.each([
    ['Adjective – katol pattern', 'adjective'],
    ['Adverb', 'adverb'],
    ['Preposition', 'preposition'],
    ['Pronoun – masculine', 'pronoun'],
    ['Conjunction', 'other'],
    ['Particle', 'other'],
    ['Interjection', 'other'],
    ['Phrase', 'other'],
    ['Something else', 'other'],
  ])('maps %s to %s', (pos, partOfSpeech) => {
    const [row] = parseImport(table(pos)).rows;
    expect(row?.partOfSpeech).toBe(partOfSpeech);
  });

  it('sets gender from a gender word anywhere in the text', () => {
    const [row] = parseImport(table('Pronoun – feminine')).rows;
    expect(row?.gender).toBe('feminine');
  });
});

describe('parseImport: pealim-search', () => {
  const search = [
    'כָּתַב katav', //                                   1
    'Root: כ - ת - ב', //                                2
    "Part of speech: Verb – pa'al", //                   3
    'Present tense, plural:', //                         4 form line
    'writing (pl.)', //                                  5 line after a form line
    'to   write', //                                     6 meaning
    'View full conjugation', //                          7
    '', //                                               8
    'מִכְתָּב mikhtav', //                               9
    'Root: כ - ת - ב', //                               10
    'Part of speech: Noun – miktal pattern, masculine', // 11
    'letter (mail)', //                                 12
    'View all forms', //                                13
    'סֵפֶר sefer', //                                   14
    'Root: ס - פ - ר', //                               15
    'Part of speech: Noun – masculine', //              16
    'View all forms', //                                17
    'בֵּית סֵפֶר beit sefer', //                         18
    'Root: ס - פ - ר', //                               19
    'Part of speech: Noun – masculine', //              20
    'school', //                                        21
  ].join('\n');

  it('reads each Root: entry with its Hebrew line, part of speech and meaning', () => {
    const result = parseImport(search);
    expect(result.format).toBe('pealim-search');
    expect(result.rows).toHaveLength(4);
    expect(result.rows[0]).toEqual({
      line: 1,
      hebrew: 'כָּתַב',
      transliteration: 'katav',
      root: 'כתב',
      partOfSpeech: 'verb',
      binyan: 'paal',
      english: 'to write',
    });
    expect(result.rows[1]).toEqual({
      line: 9,
      hebrew: 'מִכְתָּב',
      transliteration: 'mikhtav',
      root: 'כתב',
      partOfSpeech: 'noun',
      pattern: 'miktal',
      gender: 'masculine',
      english: 'letter (mail)',
    });
  });

  it('skips form lines and the line right after them', () => {
    const [first] = parseImport(search).rows;
    expect(first?.english).toBe('to write');
    expect(first?.english).not.toBe('writing (pl.)');
  });

  it('gives No English to an entry with no meaning line before the next entry', () => {
    const rows = parseImport(search).rows;
    expect(rows[2]).toEqual({
      line: 14,
      hebrew: 'סֵפֶר',
      transliteration: 'sefer',
      root: 'ספר',
      partOfSpeech: 'noun',
      gender: 'masculine',
      english: '',
      problem: 'No English',
    });
  });

  it('keeps multi-word Hebrew whole with the transliteration after it', () => {
    const rows = parseImport(search).rows;
    expect(rows[3]).toMatchObject({ line: 18, hebrew: 'בֵּית סֵפֶר', transliteration: 'beit sefer', english: 'school' });
  });

  it('handles CRLF line endings and 🔊 marks', () => {
    const crlf = '🔊 כָּתַב katav\r\nRoot: כתב\r\nPart of speech: Verb – pa’al\r\nto write\r\n';
    const result = parseImport(crlf);
    expect(result.format).toBe('pealim-search');
    expect(result.rows).toEqual([
      {
        line: 1,
        hebrew: 'כָּתַב',
        transliteration: 'katav',
        root: 'כתב',
        partOfSpeech: 'verb',
        binyan: 'paal',
        english: 'to write',
      },
    ]);
  });
});

describe('parseImport: csv', () => {
  it('reads quoted commas, "" escapes and a line break inside quotes', () => {
    const text = [
      'Hebrew,English,Root,Tags,Notes',
      '"בַּיִת","house, home",ב.י.ת,home;basic,"say ""ba-yit"""',
      'שֻׁלְחָן,"table',
      '(furniture)",שלח,home|furniture,',
      'כִּסֵּא,chair,כסא,,',
    ].join('\n');

    const result = parseImport(text);

    expect(result.format).toBe('csv');
    expect(result.rows).toEqual([
      { line: 2, hebrew: 'בַּיִת', english: 'house, home', root: 'בית', tags: ['home', 'basic'], notes: 'say "ba-yit"' },
      { line: 3, hebrew: 'שֻׁלְחָן', english: 'table (furniture)', root: 'שלח', tags: ['home', 'furniture'] },
      { line: 5, hebrew: 'כִּסֵּא', english: 'chair', root: 'כסא' },
    ]);
  });

  it('maps every known header and ignores unknown columns', () => {
    const text = [
      'word,meaning,transliteration,root,pos,gender,binyan,pattern,notes,tags,source',
      "סִפְרִיָּה,library,sifriya,ספר,Noun,feminine,,miktala,a place for books,places,ignored",
      "הִתְלַבֵּשׁ,to get dressed,hitlabesh,לבש,verb,,hitpa'el,,,daily",
      'בֹּקֶר טוֹב,good morning,boker tov,,phrase,,,,,',
    ].join('\n');

    const rows = parseImport(text).rows;

    expect(rows[0]).toEqual({
      line: 2,
      hebrew: 'סִפְרִיָּה',
      english: 'library',
      transliteration: 'sifriya',
      root: 'ספר',
      partOfSpeech: 'noun',
      gender: 'feminine',
      pattern: 'miktala',
      notes: 'a place for books',
      tags: ['places'],
    });
    expect(rows[1]).toMatchObject({ partOfSpeech: 'verb', binyan: 'hitpael', root: 'לבש', tags: ['daily'] });
    expect(rows[2]).toMatchObject({ hebrew: 'בֹּקֶר טוֹב', partOfSpeech: 'phrase' });
    expect(rows[2]).not.toHaveProperty('root');
    expect(rows[0]).not.toHaveProperty('source');
  });

  it('accepts the Hebrew header עברית and a translation column', () => {
    const result = parseImport('עברית,translation\nתַּפּוּז,orange');
    expect(result.format).toBe('csv');
    expect(result.rows).toEqual([{ line: 2, hebrew: 'תַּפּוּז', english: 'orange' }]);
  });

  it('splits Latin transliteration off the Hebrew cell, and keeps a filled transliteration column', () => {
    const text = [
      'hebrew,english,transliteration',
      'שָׁלוֹם shalom,hello,',
      'תּוֹדָה toda,thanks,todah',
      'בֹּקֶר טוֹב,good morning,',
    ].join('\n');
    const result = parseImport(text);
    expect(result.format).toBe('csv');
    expect(result.rows).toEqual([
      { line: 2, hebrew: 'שָׁלוֹם', english: 'hello', transliteration: 'shalom' },
      { line: 3, hebrew: 'תּוֹדָה', english: 'thanks', transliteration: 'todah' },
      { line: 4, hebrew: 'בֹּקֶר טוֹב', english: 'good morning' },
    ]);
  });

  it('marks csv problem rows', () => {
    const rows = parseImport('hebrew,english\n,dog\nחָתוּל,').rows;
    expect(rows[0]).toMatchObject({ problem: 'No Hebrew' });
    expect(rows[1]).toMatchObject({ hebrew: 'חָתוּל', problem: 'No English' });
  });
});

describe('parseImport: tsv', () => {
  it('reads a tsv with a header row', () => {
    const text = 'english\thebrew\tpart of speech\nbig\tגָּדוֹל\tAdjective\nquickly\tמַהֵר\tAdverb';
    const result = parseImport(text);
    expect(result.format).toBe('tsv');
    expect(result.rows).toEqual([
      { line: 2, hebrew: 'גָּדוֹל', english: 'big', partOfSpeech: 'adjective' },
      { line: 3, hebrew: 'מַהֵר', english: 'quickly', partOfSpeech: 'adverb' },
    ]);
  });

  it('detects a 4-column tsv with header hebrew/root/english/notes as tsv, not pealim-table', () => {
    // Precondition: the second cell is a valid root, so only the header keeps this from being pealim-table.
    expect(parseRoot('שלם')).not.toBeNull();
    const text = 'hebrew\troot\tenglish\tnotes\nשָׁלוֹם\tשלם\thello; peace\tgreeting\nתּוֹדָה\tידה\tthanks\t';
    const result = parseImport(text);
    expect(result.format).toBe('tsv');
    expect(result.rows).toEqual([
      { line: 2, hebrew: 'שָׁלוֹם', root: 'שלמ', english: 'hello; peace', notes: 'greeting' },
      { line: 3, hebrew: 'תּוֹדָה', root: 'ידה', english: 'thanks' },
    ]);
  });

  it('splits Latin transliteration off a tsv Hebrew cell', () => {
    const [row] = parseImport('hebrew\tenglish\nמַיִם mayim\twater').rows;
    expect(row).toEqual({ line: 2, hebrew: 'מַיִם', english: 'water', transliteration: 'mayim' });
  });
});

describe('parseImport: lines', () => {
  it.each([
    ['כֶּלֶב\tdog', 'כֶּלֶב', 'dog'],
    ['dog\tכֶּלֶב', 'כֶּלֶב', 'dog'],
    ['חָתוּל - cat', 'חָתוּל', 'cat'],
    ['cat - חָתוּל', 'חָתוּל', 'cat'],
    ['סוּס – horse', 'סוּס', 'horse'],
    ['horse – סוּס', 'סוּס', 'horse'],
    ['צִפּוֹר = bird', 'צִפּוֹר', 'bird'],
    ['bird = צִפּוֹר', 'צִפּוֹר', 'bird'],
    ['דָּג=fish', 'דָּג', 'fish'],
    ['fish=דָּג', 'דָּג', 'fish'],
    ['פָּרָה, cow', 'פָּרָה', 'cow'],
    ['cow, פָּרָה', 'פָּרָה', 'cow'],
    ['עֵץ: tree', 'עֵץ', 'tree'],
    ['tree: עֵץ', 'עֵץ', 'tree'],
  ])('splits %j', (text, hebrew, english) => {
    const result = parseImport(text);
    expect(result.format).toBe('lines');
    expect(result.rows).toEqual([{ line: 1, hebrew, english }]);
  });

  it('splits on the highest-priority separator present, not the first in the line', () => {
    const [row] = parseImport('to write, to compose - לִכְתֹּב').rows;
    expect(row).toEqual({ line: 1, hebrew: 'לִכְתֹּב', english: 'to write, to compose' });
  });

  it.each([
    ['שָׁלוֹם shalom - hello', 'שָׁלוֹם', 'shalom', 'hello'],
    ['hello - שָׁלוֹם shalom', 'שָׁלוֹם', 'shalom', 'hello'],
    ['בֵּית סֵפֶר beit sefer\tschool', 'בֵּית סֵפֶר', 'beit sefer', 'school'],
  ])('splits Latin transliteration off the Hebrew side of %j', (text, hebrew, transliteration, english) => {
    const result = parseImport(text);
    expect(result.format).toBe('lines');
    expect(result.rows).toEqual([{ line: 1, hebrew, transliteration, english }]);
  });

  it('splits transliteration off a line with no English', () => {
    const [row] = parseImport('מַיִם mayim').rows;
    expect(row).toEqual({ line: 1, hebrew: 'מַיִם', transliteration: 'mayim', english: '', problem: 'No English' });
  });

  it('collapses English whitespace and keeps Hebrew as pasted', () => {
    const [row] = parseImport('  מַיִם   -   cold    water  ').rows;
    expect(row).toEqual({ line: 1, hebrew: 'מַיִם', english: 'cold water' });
  });

  it('gives Problem rows for a line without English and a line without Hebrew', () => {
    const rows = parseImport('מַיִם\n\njust   english').rows;
    expect(rows).toEqual([
      { line: 1, hebrew: 'מַיִם', english: '', problem: 'No English' },
      { line: 3, hebrew: '', english: 'just english', problem: 'No Hebrew' },
    ]);
  });

  it('removes 🔊, RLM, LRM and BOM, and handles CRLF and lone CR', () => {
    const text = '\uFEFF🔊 שָׁלוֹם\u200F - hello\r\n🔊\uFE0F מַיִם\u200E - water\rלֶחֶם - bread';
    const result = parseImport(text);
    expect(result.rows).toEqual([
      { line: 1, hebrew: 'שָׁלוֹם', english: 'hello' },
      { line: 2, hebrew: 'מַיִם', english: 'water' },
      { line: 3, hebrew: 'לֶחֶם', english: 'bread' },
    ]);
  });
});

describe('parseImport: row limit', () => {
  const linesOf = (count: number) => Array.from({ length: count }, (_, i) => `מִלָּה - word ${i + 1}`).join('\n');

  it('keeps exactly MAX_IMPORT_ROWS rows without truncating', () => {
    expect(MAX_IMPORT_ROWS).toBe(2000);
    const result = parseImport(linesOf(2000));
    expect(result.rows).toHaveLength(2000);
    expect(result.truncated).toBe(false);
  });

  it('cuts input with more than 2000 rows to the first 2000 and sets truncated', () => {
    const result = parseImport(linesOf(2001));
    expect(result.truncated).toBe(true);
    expect(result.rows).toHaveLength(2000);
    expect(result.rows[0]?.english).toBe('word 1');
    expect(result.rows[1999]?.english).toBe('word 2000');
  });
});
