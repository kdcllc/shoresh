// One root (`/roots/:root`, any form `parseRoot` accepts): the learner's words with it,
// the built-in family when the root is in the seed list, and a Pealim search link.

import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { HebrewText } from '../../components/HebrewText';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/Toast';
import { addWord, listWords, wordsByRoot } from '../../data/db';
import { sameWord } from '../../domain/hebrew';
import { BINYANIM, formatRoot, parseRoot, pealimSearchUrl } from '../../domain/roots';
import { findFamily } from '../../domain/seed';
import type { PartOfSpeech, SeedWord, VerbForms, Word, WordInput } from '../../domain/types';
import { useAppState } from '../../state/AppState';
import './roots.css';

const POS_LABEL: Readonly<Record<PartOfSpeech, string>> = {
  noun: 'Noun',
  verb: 'Verb',
  adjective: 'Adjective',
  adverb: 'Adverb',
  preposition: 'Preposition',
  pronoun: 'Pronoun',
  phrase: 'Phrase',
  other: 'Other',
};

const VERB_FORMS: ReadonlyArray<{ key: keyof VerbForms; label: string }> = [
  { key: 'infinitive', label: 'Infinitive' },
  { key: 'presentMs', label: 'Present, m.' },
  { key: 'presentFs', label: 'Present, f.' },
  { key: 'past3ms', label: 'Past, he' },
];

interface Loaded {
  learnerId: string;
  root: string;
  mine: Word[];
  /** The Hebrew of every word the learner has. */
  hebrews: string[];
}

/** The `WordInput` for adding a seed word to the learner's words, without empty fields. */
// eslint-disable-next-line react-refresh/only-export-components
export function seedInput(word: SeedWord, root: string): WordInput {
  const input: WordInput = {
    hebrew: word.hebrew,
    transliteration: word.transliteration,
    english: word.english,
    partOfSpeech: word.partOfSpeech,
    root,
    tags: [],
  };
  if (word.gender) input.gender = word.gender;
  if (word.binyan) input.binyan = word.binyan;
  if (word.pattern) input.pattern = word.pattern;
  if (word.forms) input.forms = { ...word.forms };
  if (word.englishPresent3s) input.englishPresent3s = word.englishPresent3s;
  return input;
}

function SeedWordDetails({ word }: { word: SeedWord }) {
  const binyan = word.binyan ? BINYANIM.find((b) => b.id === word.binyan) : undefined;
  const forms = word.partOfSpeech === 'verb' ? VERB_FORMS.filter(({ key }) => word.forms?.[key]) : [];
  return (
    <dl className="seed-details">
      <dt>Part of speech</dt>
      <dd>{POS_LABEL[word.partOfSpeech]}</dd>
      {binyan ? (
        <>
          <dt>Binyan</dt>
          <dd>
            {binyan.name} (<HebrewText text={binyan.hebrew} />)
          </dd>
        </>
      ) : (
        word.pattern && (
          <>
            <dt>Pattern</dt>
            <dd>{word.pattern}</dd>
          </>
        )
      )}
      {word.gender && (
        <>
          <dt>Gender</dt>
          <dd>{word.gender === 'masculine' ? 'Masculine' : 'Feminine'}</dd>
        </>
      )}
      {forms.map(({ key, label }) => (
        <div key={key} className="seed-details-row">
          <dt>{label}</dt>
          <dd>
            <HebrewText text={word.forms?.[key] ?? ''} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function RootPage() {
  const { root: param = '' } = useParams();
  const { learner, version } = useAppState();
  const learnerId = learner?.id;
  const root = parseRoot(param);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [reload, setReload] = useState(0);
  const [adding, setAdding] = useState<number | null>(null);
  const [addFailed, setAddFailed] = useState<number | null>(null);
  const toast = useToast();
  const statusRefs = useRef(new Map<number, HTMLElement>());
  const [focusAfter, setFocusAfter] = useState<number | null>(null);
  const focusDone = useRef(true);

  useEffect(() => {
    if (learnerId === undefined || root === null) return;
    let cancelled = false;
    void Promise.all([wordsByRoot(learnerId, root), listWords(learnerId)]).then(([mine, all]) => {
      if (!cancelled)
        setLoaded({
          learnerId,
          root,
          mine,
          hebrews: all.map((w) => w.hebrew),
        });
    });
    return () => {
      cancelled = true;
    };
  }, [learnerId, root, version, reload]);

  const family = root === null ? undefined : findFamily(root);
  useEffect(() => {
    if (focusAfter === null || focusDone.current || loaded === null) return;
    const hebrew = family?.words[focusAfter]?.hebrew ?? '';
    if (!loaded.hebrews.some((h) => sameWord(h, hebrew))) return;
    statusRefs.current.get(focusAfter)?.focus();
    focusDone.current = true;
  }, [focusAfter, loaded, family]);

  if (root === null) {
    return (
      <section className="root-page">
        <h1>Root</h1>
        <p className="error" role="alert">
          That is not a Hebrew root
        </p>
        <p>
          <Link to="/roots">Back to roots</Link>
        </p>
      </section>
    );
  }

  const ready = loaded !== null && loaded.learnerId === learnerId && loaded.root === root;

  async function onAdd(word: SeedWord, index: number, validRoot: string) {
    if (learnerId === undefined || adding !== null) return;
    setAdding(index);
    setAddFailed(null);
    try {
      const added = await addWord(learnerId, seedInput(word, validRoot));
      // Learned at once: until the list is read again, a second tap must not find the button.
      setLoaded((prev) =>
        prev?.learnerId === learnerId && prev.root === validRoot
          ? { ...prev, mine: [...prev.mine, added], hebrews: [...prev.hebrews, added.hebrew] }
          : prev,
      );
      focusDone.current = false;
      setFocusAfter(index);
      toast.show(
        <>
          Added <HebrewText text={word.hebrew} />
        </>,
      );
      setReload((n) => n + 1);
    } catch {
      setAddFailed(index);
    } finally {
      setAdding(null);
    }
  }

  return (
    <section className="root-page">
      <Link to="/roots" className="back-link">
        <Icon name="back" size={20} />
        All roots
      </Link>
      <div className="root-head">
        <h1 className="root-kicker">Root</h1>
        <HebrewText as="h2" text={formatRoot(root)} className="root-title" />
        {family && <p className="root-meaning-line">{family.meaning}</p>}
      </div>

      <p>
        <a
          href={pealimSearchUrl(root)}
          target="_blank"
          rel="noopener noreferrer"
          className="button"
          aria-describedby="pealim-new-tab"
        >
          Look up on Pealim
          <Icon name="external" size={18} />
        </a>
        <span id="pealim-new-tab" className="visually-hidden">
          Opens in a new tab
        </span>
      </p>

      <p>
        <Link to={`/build?root=${encodeURIComponent(root)}`} className="button">
          Build verbs and nouns
        </Link>
      </p>
      <p>
        <Link to="/help#build-a-word">How words are built from a root</Link>
      </p>

      <section aria-labelledby="your-words-heading">
        <h2 id="your-words-heading">Your words</h2>
        {!ready ? (
          <p role="status">Loading…</p>
        ) : loaded.mine.length === 0 ? (
          <p className="empty">None of your words has this root yet.</p>
        ) : (
          <ul className="word-list" aria-label="Your words">
            {loaded.mine.map((word) => (
              <li key={word.id} className="word-item">
                <Link to={`/words/${word.id}`} className="word-link">
                  <HebrewText text={word.hebrew} className="word-hebrew" />
                  {word.transliteration && <span className="word-translit">{word.transliteration}</span>}
                  <span className="word-english">{word.english}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="family-heading">
        <h2 id="family-heading">Words from this root</h2>
        {!family ? (
          <p className="empty">This root is not in the built-in root list.</p>
        ) : (
          <ul className="seed-list" aria-label="Words from this root">
            {family.words.map((word, i) => {
              const learned = ready && loaded.hebrews.some((h) => sameWord(h, word.hebrew));
              return (
                <li key={i} className="seed-item card">
                  <div className="seed-head">
                    <HebrewText text={word.hebrew} className="seed-hebrew" />
                    <span className="word-translit">{word.transliteration}</span>
                    <span className="seed-english">{word.english}</span>
                  </div>
                  <div
                    className="seed-status"
                    tabIndex={-1}
                    ref={(el) => {
                      if (el) statusRefs.current.set(i, el);
                      else statusRefs.current.delete(i);
                    }}
                  >
                    {learned ? (
                      <span className="badge seed-learned">Learned</span>
                    ) : (
                      ready && (
                        <button
                          type="button"
                          className="button seed-add"
                          disabled={adding !== null}
                          onClick={() => void onAdd(word, i, root)}
                        >
                          {adding === i ? 'Adding…' : 'Add to my words'}
                        </button>
                      )
                    )}
                  </div>
                  {addFailed === i && (
                    <p className="error" role="alert">
                      Could not add this word. Try again.
                    </p>
                  )}
                  <details>
                    <summary>Details</summary>
                    <SeedWordDetails word={word} />
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </section>
  );
}
