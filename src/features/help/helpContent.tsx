// The lessons of the Help page. Every example word is built by the engine (`conjugate`,
// `buildNouns`) from a built-in root or a root of the research table; nothing is typed by hand
// except binyan names, pattern names, roots, single letters, NOUN_FORM_EXAMPLES, PLAIN_EXAMPLE and the notes of RULE_NOTES.
// Hebrew goes through HebrewText (MixedText for text that mixes Hebrew and English).

import type { ReactNode } from 'react';
import { HebrewText } from '../../components/HebrewText';
import { conjugate } from '../../domain/morphology/conjugate';
import { buildNouns } from '../../domain/morphology/nouns';
import { plainNounSpelling } from '../../domain/morphology/plainSpelling';
import type { FormSlot } from '../../domain/morphology/types';
import { BINYANIM, formatRoot } from '../../domain/roots';
import type { Binyan } from '../../domain/types';
import { MixedText } from '../build/MixedText';

export interface HelpPart {
  id: string;
  /** A small heading for a part of a lesson with several parts. */
  title?: ReactNode;
  body: ReactNode;
}

export interface HelpLesson {
  id: string;
  title: string;
  parts: HelpPart[];
  /** True when each part's heading has an address of its own (/help#<part id>). */
  partAddresses?: boolean;
}

/** The longest a part of a lesson may be, in words. */
export const MAX_PART_WORDS = 80;

/** The word of the lesson on spelling without niqqud. */
export const PLAIN_EXAMPLE = 'דִּבּוּר';

/** The words of the lesson on noun forms, typed by hand: two of them are phrases, which the engine does not build. */
export const NOUN_FORM_EXAMPLES = {
  book: 'סֵפֶר',
  books: 'סְפָרִים',
  booksOf: 'סִפְרֵי',
  pupilsBooks: 'סִפְרֵי הַתַּלְמִיד',
  myBook: 'סִפְרִי',
  theBookOfMine: 'הַסֵּפֶר שֶׁלִּי',
  thing: 'דָּבָר',
  thingOf: 'דְּבַר',
} as const;

/** A form from the engine; empty when the engine has none. */
export function formOf(root: string, binyan: Binyan, slot: FormSlot): string {
  const result = conjugate(root, binyan);
  return result.ok ? (result.conjugation.forms[slot]?.hebrew ?? '') : '';
}

// eslint-disable-next-line react-refresh/only-export-components -- lesson data and its helper pieces live together
function Forms({ root, binyan, items }: { root: string; binyan: Binyan; items: Array<[FormSlot, string]> }) {
  return (
    <ul className="help-forms">
      {items.map(([slot, who]) => {
        const hebrew = formOf(root, binyan, slot);
        return hebrew === '' ? null : (
          <li key={slot}>
            <span className="help-who"><MixedText text={who} /></span> <HebrewText text={hebrew} />
          </li>
        );
      })}
    </ul>
  );
}

// eslint-disable-next-line react-refresh/only-export-components -- lesson data and its helper pieces live together
function Example({ children }: { children: ReactNode }) {
  return <p className="help-example">{children}</p>;
}

// eslint-disable-next-line react-refresh/only-export-components -- lesson data and its helper pieces live together
function Root({ root }: { root: string }) {
  return <HebrewText text={formatRoot(root)} />;
}

/** The singular of the first candidate a pattern builds for a root, or ''. */
function nounOf(root: string, patternId: string): string {
  return buildNouns(root).candidates.find((c) => c.pattern.id === patternId)?.singular ?? '';
}

const BINYAN_PARTS: Record<Binyan, ReactNode> = {
  paal: (
    <>
      <p>The plainest pattern and the most common. Many everyday verbs use it, such as writing, eating and going. It has more small variations than the other six, so Shoresh sometimes has to guess a detail.</p>
      <Forms root="כתב" binyan="paal" items={[['infinitive', 'to write'], ['past3ms', 'he wrote']]} />
    </>
  ),
  nifal: (
    <>
      <p>Starts with ni- in the past. It often means that something happens to the subject, like being closed, but not always: entering is a plain action.</p>
      <Forms root="כנס" binyan="nifal" items={[['infinitive', 'to enter'], ['past3ms', 'he entered']]} />
    </>
  ),
  piel: (
    <>
      <p>Common, and the pattern most used for new verbs. The past starts with the first root letter and an i sound. It can mean doing something with more effort, but very often it is a plain action.</p>
      <Forms root="דבר" binyan="piel" items={[['infinitive', 'to speak'], ['past3ms', 'he spoke']]} />
    </>
  ),
  pual: (
    <>
      <p>The passive partner of pi'el: the action is done to the subject. It has no infinitive (the "to ..." form, like "to write") and no command form. You mostly meet its present form, used like a describing word, such as "told".</p>
      <Forms root="ספר" binyan="pual" items={[['presentMs', 'told (present)'], ['past3ms', 'it was told']]} />
    </>
  ),
  hifil: (
    <>
      <p>Starts with hi- in the past and ma- in the present. It often means making something happen, but not always: feeling and beginning are not about causing.</p>
      <Forms root="רגש" binyan="hifil" items={[['infinitive', 'to feel'], ['past3ms', 'he felt']]} />
    </>
  ),
  hufal: (
    <>
      <p>The passive partner of hif'il, starting with hu- in the past and mu- in the present. Like pu'al, it has no infinitive and no command form, and it is less common.</p>
      <Forms root="רגש" binyan="hufal" items={[['presentMs', 'felt (present)'], ['past3ms', 'it was felt']]} />
    </>
  ),
  hitpael: (
    <>
      <p>Starts with hit- in the past. It often means doing something to yourself or to each other, like getting dressed, but some verbs just mean becoming something.</p>
      <Forms root="לבש" binyan="hitpael" items={[['infinitive', 'to get dressed'], ['past3ms', 'he got dressed']]} />
    </>
  ),
};

export const HELP_LESSONS: readonly HelpLesson[] = [
  {
    id: 'what-is-a-root',
    title: 'What a root is',
    parts: [
      {
        id: 'root-1',
        body: (
          <>
            <p>
              Most Hebrew words grow from a root, usually three letters that carry a core idea. Letters get vowel signs, called niqqud, and other letters around them, but the root letters stay in order.
            </p>
            <Example>
              The root <Root root="כתב" /> is about writing. You find it in <HebrewText text={formOf('כתב', 'paal', 'past3ms')} /> (he wrote).
            </Example>
          </>
        ),
      },
    ],
  },
  {
    id: 'binyan',
    title: 'What a binyan is',
    parts: [
      {
        id: 'binyan-1',
        body: (
          <>
            <p>
              A binyan is a fixed shape that a root is poured into to make a verb. Each shape has its own vowels and sometimes extra letters at the front. There are seven. The meaning of a binyan is only a tendency, with exceptions, so you learn each verb with its binyan.
            </p>
            <Forms root="למד" binyan="paal" items={[['infinitive', 'to learn']]} />
            <Forms root="למד" binyan="piel" items={[['infinitive', 'to teach']]} />
          </>
        ),
      },
    ],
  },
  {
    id: 'seven-binyanim',
    title: 'The seven binyanim',
    partAddresses: true,
    parts: BINYANIM.map((b) => ({
      id: `binyan-${b.id}`,
      title: (
        <>
          {b.name} <HebrewText text={b.hebrew} />
        </>
      ),
      body: BINYAN_PARTS[b.id],
    })),
  },
  {
    id: 'build-a-word',
    title: 'Build a word, step by step',
    parts: [
      {
        id: 'build-1',
        title: '1. Start with the root',
        body: (
          <p>
            Every word in this lesson grows from one root, <Root root="כתב" />, which is about writing. A root is usually three letters that carry a core idea. Each word built from it keeps those three letters, in the same order.
          </p>
        ),
      },
      {
        id: 'build-2',
        title: '2. Pour it into a binyan',
        body: (
          <>
            <p>
              A binyan is a fixed verb shape. Pa'al is the plainest. Pour the root into it and no letter is added: only vowel signs and a dot inside the <HebrewText text="כ" /> are added. The three root letters stay in order.
            </p>
            <Forms root="כתב" binyan="paal" items={[['past3ms', 'he wrote']]} />
          </>
        ),
      },
      {
        id: 'build-3',
        title: '3. Change the ending',
        body: (
          <>
            <p>
              The past tense is about something that already happened. An ending says who did it. For "I", the ending -ti is added after the root: the letters <HebrewText text="ת" /> and <HebrewText text="י" />. The vowel signs change too, and the three root letters stay in order.
            </p>
            <Forms root="כתב" binyan="paal" items={[['past1s', 'I wrote']]} />
          </>
        ),
      },
      {
        id: 'build-4',
        title: '4. Change the front',
        body: (
          <>
            <p>
              The future tense is about something that has not happened yet. For "he", a <HebrewText text="י" /> is added in front, and a <HebrewText text="ו" /> is added after the second root letter. The vowel signs change, and the three root letters stay in order.
            </p>
            <Forms root="כתב" binyan="paal" items={[['future3ms', 'he will write']]} />
          </>
        ),
      },
      {
        id: 'build-5',
        title: '5. Change the binyan',
        body: (
          <>
            <p>
              The same three letters in another binyan give another meaning. Hif'il adds a <HebrewText text="ה" /> in front and a <HebrewText text="י" /> before the last root letter. Hitpa'el adds a <HebrewText text="ה" /> and a <HebrewText text="ת" /> in front. In both, the three root letters stay in order.
            </p>
            <Forms root="כתב" binyan="hifil" items={[['past3ms', 'he dictated']]} />
            <Forms root="כתב" binyan="hitpael" items={[['past3ms', 'he corresponded']]} />
          </>
        ),
      },
      {
        id: 'build-6',
        title: '6. Make a noun',
        body: (
          <>
            <p>
              Nouns are poured into shapes too. In the shape called miCCaC, each C stands for a root letter. It adds a <HebrewText text="מ" /> in front, plus new vowel signs. The three root letters stay in order.
            </p>
            <Example>
              <HebrewText text={nounOf('כתב', 'miccac')} /> (a letter that you mail)
            </Example>
          </>
        ),
      },
      {
        id: 'build-7',
        title: '7. Check it',
        body: (
          <p>
            A built shape may not be a real word: each root uses only some of the shapes. Shoresh shows a label on each verb pattern and each noun: a short note on how sure it is that the word exists. Read the label, and compare the word with Pealim, an online Hebrew dictionary, before you trust it.
          </p>
        ),
      },
    ],
  },
  {
    id: 'present',
    title: 'Present tense',
    parts: [
      {
        id: 'present-1',
        body: (
          <>
            <p>
              The present has four forms. They show whether the doer is a man or a woman, one or many, but not the person: "I write" and "he writes" look the same. The infinitive is the "to ..." form, like "to write".
            </p>
            <Forms
              root="כתב"
              binyan="paal"
              items={[['presentMs', 'one man'], ['presentFs', 'one woman'], ['presentMp', 'men, or a mixed group'], ['presentFp', 'women']]}
            />
          </>
        ),
      },
    ],
  },
  {
    id: 'past',
    title: 'Past tense',
    parts: [
      {
        id: 'past-1',
        body: (
          <>
            <p>In the past, an ending shows who did the action: -ti is "I", -ta is "you" (to a man), -nu is "we" and -u is "they". "He" has no ending.</p>
            <Forms
              root="כתב"
              binyan="paal"
              items={[['past1s', 'I wrote'], ['past2ms', 'you wrote (to a man)'], ['past3ms', 'he wrote'], ['past3fs', 'she wrote'], ['past1p', 'we wrote'], ['past3p', 'they wrote']]}
            />
          </>
        ),
      },
    ],
  },
  {
    id: 'future',
    title: 'Future tense and commands',
    parts: [
      {
        id: 'future-1',
        body: (
          <>
            <p>
              In the future, a letter at the front shows who: in pa'al, "e" for "I", "yi" for "he", "ni" for "we". In other binyanim its vowel can differ. In pa'al, a command, called the imperative, is shorter. Forms ending in -na are formal; Shoresh hides them until you ask.
            </p>
            <Forms
              root="כתב"
              binyan="paal"
              items={[['future1s', 'I will write'], ['future3ms', 'he will write'], ['future1p', 'we will write'], ['imperativeMs', 'write! (to a man)']]}
            />
          </>
        ),
      },
    ],
  },
  {
    id: 'weak-roots',
    title: 'Weak roots',
    parts: [
      {
        id: 'weak-1',
        body: (
          <>
            <p>
              Some root letters cannot follow the usual pattern. They may disappear, turn into a vowel, or refuse the dot that marks a doubled letter. Roots with such letters are called weak. Their verbs still follow rules, and Shoresh names the rule for each form.
            </p>
            <Forms root="ישב" binyan="paal" items={[['infinitive', 'to sit: the י is gone']]} />
            <Forms root="גור" binyan="paal" items={[['past3ms', 'he lived: the ו is gone']]} />
            <Forms root="בנה" binyan="paal" items={[['past1s', 'I built: the ה became י']]} />
          </>
        ),
      },
      {
        id: 'weak-2',
        body: (
          <p>
            Sometimes a weak root has more than one possible form, and the rules cannot tell which one the verb uses. Shoresh then says it guessed, and offers a choice so you can pick the right one.
          </p>
        ),
      },
      {
        id: 'weak-3',
        title: 'What the rules do not cover',
        body: (
          <p>
            <MixedText text={`The rules do not cover every verb. Some verbs with a middle ו that is said "v", a final ה that is really pronounced, a first י that stays in hif'il, or a root whose last two letters are the same can come out wrong. So can newer verbs from foreign words and some irregular verbs. Check a form on Pealim, an online Hebrew dictionary, before you trust it.`} />
          </p>
        ),
      },
    ],
  },
  {
    id: 'noun-patterns',
    title: 'Noun patterns',
    parts: [
      {
        id: 'nouns-1',
        body: (
          <>
            <p>
              Like verbs, many nouns pour a root into a fixed shape. Some shapes hint at a meaning: a place, a tool, a person who does something. It is a hint, not a promise, and many shapes built this way are not real words.
            </p>
            <Example>
              From <Root root="כתב" />: <HebrewText text={nounOf('כתב', 'miccac')} /> (a letter) and <HebrewText text={nounOf('כתב', 'cocec.doer')} /> (a writer).
            </Example>
          </>
        ),
      },
    ],
  },
  {
    id: 'noun-forms',
    title: '“Book of” and “my book”',
    parts: [
      {
        id: 'forms-1',
        title: '“Book of”',
        body: (
          <>
            <p>
              To say "the pupil's books", Hebrew puts two nouns in a row: "books of the pupil". The first noun changes to its "of" form, called the construct form. The word "the" goes only on the second noun.
            </p>
            <Example>
              <HebrewText text={NOUN_FORM_EXAMPLES.books} /> (books) becomes <HebrewText text={NOUN_FORM_EXAMPLES.booksOf} />, as in <HebrewText text={NOUN_FORM_EXAMPLES.pupilsBooks} /> (the pupil's books).
            </Example>
          </>
        ),
      },
      {
        id: 'forms-2',
        title: '“My book”',
        body: (
          <>
            <p>
              A short ending on a noun can say whose it is: my, your, his, her, our or their.
            </p>
            <Example>
              <HebrewText text={NOUN_FORM_EXAMPLES.book} /> (book) becomes <HebrewText text={NOUN_FORM_EXAMPLES.myBook} /> (my book).
            </Example>
            <p>
              You meet these endings mostly in writing. In everyday speech people often say <HebrewText text={NOUN_FORM_EXAMPLES.theBookOfMine} /> instead, which also means "my book".
            </p>
          </>
        ),
      },
      {
        id: 'forms-3',
        title: 'The vowels can change',
        body: (
          <>
            <p>
              In both kinds of forms the vowels inside the word often change, while the root letters stay. So learn the common ones as words of their own.
            </p>
            <Example>
              <HebrewText text={NOUN_FORM_EXAMPLES.thing} /> (thing) becomes <HebrewText text={NOUN_FORM_EXAMPLES.thingOf} /> (thing of).
            </Example>
          </>
        ),
      },
    ],
  },
  {
    id: 'labels',
    title: 'What the labels mean',
    parts: [
      {
        id: 'labels-1',
        body: (
          <ul className="help-labels">
            <li><strong>Built-in word</strong>: it is in Shoresh's own word list.</li>
            <li><strong>Found on Pealim</strong>: Pealim has this word, spelled the same way.</li>
            <li><strong>Found on Pealim, spelled differently</strong>: Pealim has the word, but with another spelling. A detail may have been guessed, so the table may be wrong.</li>
            <li><strong>Possible word, not confirmed</strong>: built by rule, or taken from a short list of irregular verbs. It has not been checked, or Pealim did not show it.</li>
            <li><strong>Not found on Pealim with this spelling</strong>: it may still exist.</li>
          </ul>
        ),
      },
      {
        id: 'labels-2',
        title: 'Why a possible word may not exist',
        body: (
          <p>
            Shoresh builds shapes from rules. A shape can be correct and still not be used: each root uses only some of the binyanim and noun shapes, and leaves the others unused. When you are signed in, Shoresh asks the website about the words on the screen that it has not checked: the verb you open, and the nouns when you open the Nouns tab. "Check on Pealim" and "Check all" ask about the rest.
          </p>
        ),
      },
    ],
  },
  {
    id: 'plain-spelling',
    title: 'Spelling without niqqud',
    parts: [
      {
        id: 'plain-1',
        body: (
          <>
            <p>
              Books, signs and messages in Hebrew mostly leave niqqud out. To keep words easy to read, they often add the letters <HebrewText text="ו" /> and <HebrewText text="י" /> for some of the missing vowels.
            </p>
            <Example>
              <HebrewText text={PLAIN_EXAMPLE} /> (speech) is written <HebrewText text={plainNounSpelling(PLAIN_EXAMPLE)} />.
            </Example>
            <p>
              Build words also shows this spelling next to a word when its letters differ. If you hide niqqud in Settings, Build words shows only this spelling.
            </p>
          </>
        ),
      },
    ],
  },
  {
    id: 'hebrew-keyboard',
    title: 'Typing Hebrew',
    parts: [
      {
        id: 'keyboard-1',
        body: (
          <>
            <p>
              The keyboard button beside a Hebrew field opens a Hebrew keyboard. Its keys are in the standard Israeli order. The Niqqud key shows the vowel signs; type a sign after its letter. Backspace removes one sign at a time.
            </p>
            <p>
              While the keyboard is open, your phone's own keyboard stays hidden. You do not need niqqud to search or to type a root.
            </p>
          </>
        ),
      },
      {
        id: 'keyboard-2',
        title: <>The two dots of <HebrewText text="ש" /></>,
        body: (
          <p>
            Two of the Niqqud keys show <HebrewText text="ש" /> with a dot. They add only the dot, not the letter. Type <HebrewText text="ש" /> first, then the dot: on the right for "sh", on the left for "s".
          </p>
        ),
      },
    ],
  },
];

/** The extra sections after the lessons: the full lists. */
export const HELP_REFERENCE = [
  { id: 'all-patterns', title: 'All noun patterns' },
  { id: 'all-notes', title: 'All "why this form?" notes' },
] as const;

export const RELIABILITY_TEXT = {
  regular: 'Usually reliable',
  hint: 'A hint only',
  irregular: 'No fixed meaning',
} as const;
