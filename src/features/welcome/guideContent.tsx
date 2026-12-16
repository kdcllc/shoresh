// The six steps of the guide: what each is for, a small example and where to go. The examples
// are original (no word list copied); every Hebrew word goes through HebrewText.

import type { ReactNode } from 'react';
import { HebrewText } from '../../components/HebrewText';
import type { IconName } from '../../components/Icon';
import { formatRoot } from '../../domain/roots';

export interface GuideLink {
  to: string;
  label: string;
}

export interface GuideStep {
  id: string;
  title: string;
  icon: IconName;
  text: ReactNode;
  example: ReactNode;
  links: GuideLink[];
}

export const GUIDE_STEPS: readonly GuideStep[] = [
  {
    id: 'words',
    title: 'Add or look up words',
    icon: 'add',
    text: (
      <>
        Add one word with <strong>Add word</strong>. To add many, open <strong>Import words</strong>: <strong>Look up words</strong>{' '}
        finds up to 20 words on Pealim at a time, and <strong>Paste or file</strong> takes a list you paste or a file.
      </>
    ),
    example: (
      <p className="guide-example">
        Look up <q>book</q> and pick <HebrewText text="סֵפֶר" /> (sefer) from the matches.
      </p>
    ),
    links: [
      { to: '/words/new', label: 'Add word' },
      { to: '/words/import', label: 'Import words' },
    ],
  },
  {
    id: 'review',
    title: 'Review',
    icon: 'review',
    text: 'Review shows a card for each word that is due. Say the answer to yourself, then choose Show answer and grade how it went. Words you know well come back later; words you missed come back sooner.',
    example: (
      <p className="guide-example">
        <q>to write</q> → <HebrewText text="כָּתַב" /> (katav)
      </p>
    ),
    links: [{ to: '/review', label: 'Start review' }],
  },
  {
    id: 'roots',
    title: 'Roots',
    icon: 'roots',
    text: 'Most Hebrew words grow from a root of three letters. Roots show which of your words belong together, and which related words you could learn next.',
    example: (
      <p className="guide-example">
        <HebrewText text={formatRoot('כתב')} /> gives <HebrewText text="כָּתַב" /> (to write) and <HebrewText text="מִכְתָּב" /> (a letter).
      </p>
    ),
    links: [{ to: '/roots', label: 'Browse roots' }],
  },
  {
    id: 'build',
    title: 'Build words',
    icon: 'edit',
    text: 'Type a root and see the verbs and nouns Shoresh builds from it. Tap a verb form, or "Why this form?" on a noun, to see the reason.',
    example: (
      <p className="guide-example">
        Type <HebrewText text={formatRoot('כתב')} /> and see <HebrewText text="כָּתַב" /> (he wrote) among the verbs.
      </p>
    ),
    links: [
      { to: '/build', label: 'Build words' },
      { to: '/help#build-a-word', label: 'Learn how it works' },
    ],
  },
  {
    id: 'stories',
    title: 'Stories',
    icon: 'stories',
    text: 'Pick some of your words and Shoresh builds a short story from them, so you see the words in a sentence. You can save the stories you like.',
    example: (
      <p className="guide-example">
        <HebrewText text="הוּא כָּתַב מִכְתָּב." as="span" /> <span className="guide-translation">He wrote a letter.</span>
      </p>
    ),
    links: [{ to: '/stories', label: 'Make a story' }],
  },
  {
    id: 'install',
    title: 'Install the app and use it offline',
    icon: 'import',
    text: 'In your browser menu choose Install or Add to Home Screen. After you have opened Shoresh once, it works without a connection: you can review and add words on a plane. Your changes sync when you are back online.',
    example: (
      <p className="guide-example">Look for the install icon in the address bar, or Share, then Add to Home Screen on an iPhone.</p>
    ),
    links: [{ to: '/', label: 'Go to your words' }],
  },
];
