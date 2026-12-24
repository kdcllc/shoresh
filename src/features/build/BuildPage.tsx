// "Build words" (`/build?root=כתב&binyan=paal`): the verbs and nouns the engine builds from a root,
// why each form is built that way, and what Pealim confirms. When signed in, the words on screen whose
// meaning is unknown are checked on Pealim; other words are sent only after a tap.

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { HebrewText } from '../../components/HebrewText';
import { Icon } from '../../components/Icon';
import { useHebrewKeyboard } from '../../components/useHebrewKeyboard';
import { TabPanel, Tabs } from '../../components/Tabs';
import { useToast } from '../../components/Toast';
import { addWord, listWords } from '../../data/db';
import { planImport, saveImport, type ImportOptions } from '../../data/importWords';
import type { PealimResult } from '../../domain/api';
import { parseImport } from '../../domain/importParse';
import { isConstructOf, ownsNounForm, ownsWord, type OwnedWord } from '../../domain/learned';
import { conjugate } from '../../domain/morphology/conjugate';
import { defaultFacts } from '../../domain/morphology/rootClass';
import { buildNouns } from '../../domain/morphology/nouns';
import { matchNoun, matchVerb, nounQueries, sameSpelling, verbQueries } from '../../domain/morphology/pealimMatch';
import { nounFormEnglish, type NounFormSlot } from '../../domain/morphology/nounForms';
import { plainVerbSpelling } from '../../domain/morphology/plainSpelling';
import type { Conjugation, FactName, FormSlot, NounFacts, VerbFacts } from '../../domain/morphology/types';
import { toTsv } from '../../domain/pealim';
import { BINYANIM, formatRoot, parseRoot, pealimSearchUrl } from '../../domain/roots';
import { findFamily } from '../../domain/seed';
import type { Binyan, SeedWord } from '../../domain/types';
import { useAccount } from '../../state/AccountState';
import { useAppState } from '../../state/AppState';
import { seedInput } from '../roots/RootPage';
import { BinyanList, type BinyanItem } from './BinyanList';
import { BuiltHebrew, PlainLine } from './BuiltHebrew';
import { ConjugationTable } from './ConjugationTable';
import { FactNotice, type FactValue } from './FactNotice';
import { formsOfNoun, type InflectedNoun } from './NounForms';
import { NounList, type NounRow } from './NounList';
import { WordStatus } from './WordStatus';
import { bestMatch, labelOf, type Match, type View } from './wordLabels';
import { useWordCheck, type CheckItem } from './useWordCheck';
import './build.css';

type Tab = 'verbs' | 'nouns';
const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: 'verbs', label: 'Verbs' },
  { id: 'nouns', label: 'Nouns' },
];
const BAD_ROOT = 'Type a root of 3 or 4 Hebrew letters';
const NO_PATTERN = 'Shoresh cannot build this verb pattern for this root';
/** Details that apply to the whole root, on both tabs. */
const ROOT_WIDE: readonly FactName[] = ['sin', 'firstLetter'];
const NOUN_FACTS: readonly FactName[] = ['sin', 'firstLetter', 'middleVowel', 'intensive', 'lengthens'];

/** The form that names a verb, the infinitive or else the past "he", with its spelling without niqqud. */
function nameOf({ forms, facts }: Conjugation): { text: string; plain: string } {
  const slot = forms.infinitive ? 'infinitive' : 'past3ms';
  const text = forms[slot]?.hebrew ?? '';
  return { text, plain: plainVerbSpelling(text, slot, facts.binyan) };
}

interface Chosen {
  root: string;
  shared: Partial<VerbFacts>;
  byBinyan: Partial<Record<Binyan, Partial<VerbFacts>>>;
  nouns: Partial<VerbFacts>;
}
const emptyChosen = (root: string): Chosen => ({ root, shared: {}, byBinyan: {}, nouns: {} });

function RootForm({ initial, error, onSubmit }: { initial: string; error: boolean; onSubmit: (root: string) => void }) {
  const [typed, setTyped] = useState(initial);
  const [bad, setBad] = useState(error);
  const rootRef = useRef<HTMLInputElement>(null);
  const keyboard = useHebrewKeyboard({
    fieldRef: rootRef,
    value: typed,
    onChange: (value) => {
      setTyped(value);
      setBad(false);
    },
    label: 'Root',
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = parseRoot(typed);
    if (parsed === null) setBad(true);
    else onSubmit(parsed);
  }
  return (
    <form className="root-search" role="search" onSubmit={submit} noValidate>
      <label htmlFor="build-root">Root</label>
      <div className="inline-form">
        <input
          id="build-root"
          ref={rootRef}
          inputMode={keyboard.inputMode}
          type="text"
          lang="he"
          dir="rtl"
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            setBad(false);
          }}
          aria-invalid={bad}
          aria-describedby={bad ? 'build-root-help build-root-error' : 'build-root-help'}
        />
        {keyboard.toggle}
        <button type="submit" className="button primary">
          Build
        </button>
      </div>
      {keyboard.panel}
      <p id="build-root-help" className="root-help">
        Type 3 or 4 Hebrew letters, with or without dots, dashes or niqqud.
      </p>
      {bad && (
        <p id="build-root-error" className="error" role="alert">
          {BAD_ROOT}
        </p>
      )}
    </form>
  );
}

export function BuildPage() {
  const [params, setParams] = useSearchParams();
  const rawRoot = params.get('root') ?? '';
  const root = parseRoot(rawRoot);
  const binyan: Binyan =
    BINYANIM.find((b) => b.id === params.get('binyan'))?.id ?? (root !== null && Array.from(root).length === 4 ? 'piel' : 'paal');
  const { learner, version } = useAppState();
  const learnerId = learner?.id;
  const { mode, account } = useAccount();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('verbs');
  const [chosenState, setChosen] = useState<Chosen>(() => emptyChosen(root ?? ''));
  const chosen = chosenState.root === (root ?? '') ? chosenState : emptyChosen(root ?? '');
  const [selected, setSelected] = useState<{ binyan: Binyan; slot: FormSlot } | null>(null);
  const [showFormal, setShowFormal] = useState(false);
  const [owned, setOwned] = useState<{ learnerId: string; words: OwnedWord[] } | null>(null);
  const [reload, setReload] = useState(0);
  const [adding, setAdding] = useState<string | null>(null);
  const [addFailed, setAddFailed] = useState<string | null>(null);
  const focusAfter = useRef<string | null>(null);
  const focusRoot = useRef(false);

  const resetKey = JSON.stringify([root, chosen.shared, chosen.byBinyan, chosen.nouns]);
  const { checks, running, progress, stopMessage, check, stop } = useWordCheck(resetKey);

  useEffect(() => {
    if (learnerId === undefined) return;
    let cancelled = false;
    void listWords(learnerId).then((all) => {
      if (!cancelled) setOwned({ learnerId, words: all.map(({ hebrew, english }) => ({ hebrew, english })) });
    });
    return () => {
      cancelled = true;
    };
  }, [learnerId, version, reload]);

  // After a root is typed, focus goes to its heading.
  useEffect(() => {
    if (focusRoot.current && root !== null) {
      focusRoot.current = false;
      document.getElementById('build-root-head')?.focus();
    }
  }, [root]);

  useEffect(() => {
    const id = focusAfter.current;
    if (id === null || owned === null) return;
    const el = document.getElementById(`status-${id}`);
    if (el) {
      el.focus();
      focusAfter.current = null;
    }
  }, [owned]);

  const family = root === null ? undefined : findFamily(root);
  /** The built-in verb of a binyan, while the built table still has its spelling. */
  const seedVerb = (b: Binyan): SeedWord | undefined => {
    const seed = family?.words.find((w) => w.partOfSpeech === 'verb' && w.binyan === b);
    const c = conjugations.get(b);
    if (!seed || !c) return seed;
    return [c.forms.infinitive?.hebrew, c.forms.past3ms?.hebrew].some((f) => f !== undefined && sameSpelling(f, seed.hebrew)) ? seed : undefined;
  };

  const verbFacts = (b: Binyan): Partial<VerbFacts> => ({ ...chosen.shared, ...chosen.byBinyan[b] });
  const conjugations = (() => {
    const out = new Map<Binyan, Conjugation>();
    if (root === null) return out;
    for (const b of BINYANIM) {
      const r = conjugate(root, b.id, { ...chosen.shared, ...chosen.byBinyan[b.id] });
      if (r.ok) out.set(b.id, r.conjugation);
    }
    return out;
  })();
  const conj = conjugations.get(binyan);
  const nouns = (() => {
    if (root === null) return null;
    const facts: NounFacts = {};
    for (const [k, v] of Object.entries({ ...chosen.shared, ...chosen.nouns })) {
      if ((NOUN_FACTS as readonly string[]).includes(k) && v !== undefined) (facts as Record<string, unknown>)[k] = v;
    }
    return buildNouns(root, facts);
  })();

  const nounRows: NounRow[] = (() => {
    const rows: NounRow[] = [];
    const used = new Set<number>();
    (family?.words ?? [])
      .filter((w) => w.partOfSpeech === 'noun' || w.partOfSpeech === 'adjective')
      .forEach((seed, i) => {
        const at = (nouns?.candidates ?? []).findIndex((c, j) => !used.has(j) && sameSpelling(c.singular, seed.hebrew));
        if (at >= 0) used.add(at);
        const candidate = at >= 0 ? nouns?.candidates[at] : undefined;
        rows.push({ id: `n:seed${i}`, hebrew: seed.hebrew, builtIn: seed, ...(candidate ? { candidate, plural: candidate.plural } : {}) });
      });
    (nouns?.candidates ?? []).forEach((candidate, j) => {
      if (used.has(j)) return;
      rows.push({ id: `n:${j}:${candidate.pattern.id}`, hebrew: candidate.singular, candidate, ...(candidate.plural ? { plural: candidate.plural } : {}) });
    });
    return rows;
  })();

  const ownedWords = owned !== null && owned.learnerId === learnerId ? owned.words : [];

  function setFact(scope: 'verbs' | 'nouns', name: FactName, value: FactValue | undefined) {
    const put = (facts: Partial<VerbFacts>): Partial<VerbFacts> => {
      const next = { ...facts };
      if (value === undefined) delete next[name];
      else (next as Record<string, unknown>)[name] = value;
      return next;
    };
    setChosen((prev) => {
      const base = prev.root === (root ?? '') ? prev : emptyChosen(root ?? '');
      if (ROOT_WIDE.includes(name)) return { ...base, shared: put(base.shared) };
      if (scope === 'nouns') return { ...base, nouns: put(base.nouns) };
      return { ...base, byBinyan: { ...base.byBinyan, [binyan]: put(base.byBinyan[binyan] ?? {}) } };
    });
  }

  function go(next: Record<string, string>) {
    setParams(next);
  }

  // ---- checks ----
  const verbItem = (b: Binyan): CheckItem | null => {
    const c = conjugations.get(b);
    if (!c) return null;
    const queries = verbQueries(c);
    return queries.length === 0 ? null : { id: `v:${b}`, queries, matched: (r) => matchVerb(c, r) !== null };
  };
  const nounItem = (row: NounRow): CheckItem | null => {
    const candidate = row.candidate;
    if (!candidate || row.builtIn) return null;
    const queries = nounQueries(candidate);
    return queries.length === 0 ? null : { id: row.id, queries, matched: (r) => matchNoun(candidate, r) !== null };
  };
  const toCheck: CheckItem[] = (
    tab === 'verbs'
      ? BINYANIM.filter((b) => !seedVerb(b.id)).map((b) => verbItem(b.id))
      : nounRows.map(nounItem)
  ).filter((i): i is CheckItem => i !== null && (checks[i.id] === undefined || checks[i.id]?.state === 'failed'));
  /** The current or last run was for several words: the check bar speaks for all of them. */
  const manyChecked = progress.total > 1;

  // ---- checks Shoresh starts itself ----
  /** The words already sent for this root and these details, and whether a run stopped with a message. */
  const autoTried = useRef({ key: resetKey, ids: new Set<string>(), stopped: false });
  const triedNow = () => {
    if (autoTried.current.key !== resetKey) autoTried.current = { key: resetKey, ids: new Set(), stopped: false };
    return autoTried.current;
  };
  const runCheck = (items: CheckItem[]) => {
    // Whatever is sent once, by a tap too, is not sent again unasked: not after a failure or Stop.
    if (!running) for (const item of items) triedNow().ids.add(item.id);
    void check(items);
  };

  // No dependency list: the words on screen are worked out anew on every render, and `ids` stops repeats.
  useEffect(() => {
    const tried = triedNow();
    if (stopMessage !== null) tried.stopped = true;
    if (mode !== 'required' || account === null || navigator.onLine === false || running || tried.stopped) return;
    const onScreen = tab === 'nouns' ? nounRows.map(nounItem) : [seedVerb(binyan) ? null : verbItem(binyan)];
    const items = onScreen.filter((i): i is CheckItem => i !== null && checks[i.id] === undefined && !tried.ids.has(i.id));
    if (items.length === 0) return;
    let cancelled = false;
    // Sent a moment later: StrictMode's trial unmount would otherwise drop the answers of a run started on mount.
    queueMicrotask(() => {
      if (!cancelled) runCheck(items);
    });
    return () => {
      cancelled = true;
    };
  });

  /** Saves one word; `save` gives how many words were added. `id` names the status that shows the outcome. */
  async function saveOne(id: string, { hebrew, english }: OwnedWord, save: (learnerId: string) => Promise<number>) {
    if (learnerId === undefined || adding !== null) return;
    setAdding(id);
    setAddFailed(null);
    try {
      const added = await save(learnerId);
      focusAfter.current = id;
      // Learned at once: until the list is read again, a second tap must not find the button.
      if (added > 0) setOwned((prev) => (prev?.learnerId === learnerId ? { ...prev, words: [...prev.words, { hebrew, english }] } : prev));
      toast.show(
        added > 0 ? (
          <>
            Added <HebrewText text={hebrew} />
          </>
        ) : (
          'This word is already in your list.'
        ),
      );
      setReload((n) => n + 1);
    } catch {
      setAddFailed(id);
    } finally {
      setAdding(null);
    }
  }

  async function onAdd({ id, seed, match }: View) {
    if (root === null) return;
    if (seed) {
      await saveOne(id, seed, async (learner) => {
        await addWord(learner, seedInput(seed, root));
        return 1;
      });
    } else if (match) {
      const english = match.entry.meaning;
      await saveOne(id, { hebrew: match.entry.hebrew, english }, async (learner) => {
        // "Book of" can be saved before "book", spelled the same.
        const options: ImportOptions = { distinguishNiqqud: true, ignore: (word) => isConstructOf(word, english) };
        const rows = await planImport(learner, parseImport(toTsv([match.entry])).rows, options);
        return (await saveImport(learner, rows, 'Pealim', options)).added;
      });
    }
  }

  async function onAddForm(id: string, noun: InflectedNoun, slot: NounFormSlot) {
    const hebrew = noun.forms.forms[slot]?.hebrew;
    if (root === null || hebrew === undefined) return;
    const english = nounFormEnglish(slot, noun.english);
    await saveOne(id, { hebrew, english }, async (learner) => {
      await addWord(learner, { hebrew, english, partOfSpeech: 'noun', gender: noun.gender, root, tags: [] });
      return 1;
    });
  }

  /** Whether the learner's words have been read. */
  const ready = owned !== null && owned.learnerId === learnerId;
  const findNoun =
    (row: NounRow) =>
    (r: PealimResult): Match | null => {
      const entry = row.candidate ? matchNoun(row.candidate, r) : null;
      return entry ? { entry, spelling: 'same' } : null;
    };

  const status = (id: string, kind: 'verb' | 'noun', seed: SeedWord | undefined, find: (r: PealimResult) => Match | null, extra?: ReactNode): ReactNode => {
    const view: View = { id, match: bestMatch(checks[id], find), ...(seed ? { seed } : {}), ...(checks[id] ? { check: checks[id] } : {}) };
    const item = kind === 'verb' ? verbItem(id.slice(2) as Binyan) : nounRows.map(nounItem).find((i) => i?.id === id) ?? null;
    return (
      <WordStatus
        view={view}
        kind={kind}
        irregular={kind === 'verb' && conj?.facts.irregular !== undefined}
        ready={ready}
        owned={(hebrew, english) => ownsWord(ownedWords, hebrew, english)}
        adding={adding}
        addFailed={addFailed}
        running={running}
        extra={extra}
        choices={kind === 'verb' ? hasChoices : undefined}
        hideFailure={kind === 'verb' || manyChecked ? stopMessage : undefined}
        quiet={running && manyChecked}
        onCheck={() => {
          if (!item) return;
          // The button goes at once: focus moves to the status, which stays and is read out when it changes.
          document.getElementById(`status-${id}`)?.focus();
          runCheck([item]);
        }}
        onAdd={(v) => void onAdd(v)}
      />
    );
  };

  const verbView = (b: Binyan): View => {
    const c = conjugations.get(b);
    const seed = seedVerb(b);
    const check = checks[`v:${b}`];
    return { id: `v:${b}`, match: c ? bestMatch(check, (r) => matchVerb(c, r)) : null, ...(seed ? { seed } : {}), ...(check ? { check } : {}) };
  };
  const binyanItems: BinyanItem[] = BINYANIM.map((b) => {
    const c = conjugations.get(b.id);
    const view = verbView(b.id);
    const spelled = c && nameOf(c);
    const english = view.seed?.english ?? view.match?.entry.meaning;
    return { id: b.id, name: b.name, label: labelOf(view), ...(spelled?.text ? { hebrew: spelled.text, plain: spelled.plain } : {}), ...(english ? { english } : {}) };
  });
  const openView = verbView(binyan);
  const openEnglish = openView.seed?.english ?? openView.match?.entry.meaning;

  // After a check of one noun its card says why it failed; the bar does not say it a second time.
  const saidOnCard =
    tab === 'nouns' && !manyChecked && nounRows.some((r) => checks[r.id]?.state === 'failed' && checks[r.id]?.failure === stopMessage);
  const checkBar = (
    <div className="check-bar">
      {running ? (
        <>
          <p role="status">
            Checking {progress.done} of {progress.total}
          </p>
          <button type="button" className="button" onClick={stop}>
            Stop
          </button>
        </>
      ) : (
        <>
          <button type="button" className="button" disabled={toCheck.length === 0} onClick={() => runCheck(toCheck)}>
            Check all
          </button>
          <span className="root-help">
            {toCheck.length === 0
              ? 'No words left to check.'
              : `${toCheck.length === 1 ? '1 word' : `${toCheck.length} words`} will be sent to Pealim.`}
          </span>
        </>
      )}
      {stopMessage !== null && !saidOnCard && (
        <p className="error" role="alert">
          {stopMessage}
        </p>
      )}
    </div>
  );

  const slotOfOpen = selected?.binyan === binyan ? selected.slot : null;
  const setNames = (scope: 'verbs' | 'nouns'): FactName[] =>
    Object.keys(scope === 'verbs' ? verbFacts(binyan) : { ...chosen.shared, ...chosen.nouns }) as FactName[];
  const hasChoices = (conj?.guessed.length ?? 0) > 0 || setNames('verbs').length > 0;
  /** What the engine uses for each noun detail when none is chosen. */
  const nounDefaults: Partial<VerbFacts> | undefined =
    root === null
      ? undefined
      : (() => {
          const d = defaultFacts(root, 'paal');
          return { sin: d.sin ?? [], firstLetter: d.firstLetter ?? 'stays', middleVowel: d.middleVowel ?? 'u', intensive: d.intensive ?? 'doubled', lengthens: d.lengthens ?? false };
        })();

  return (
    <section className="build-page">
      <Link to="/roots" className="back-link">
        <Icon name="back" size={20} />
        All roots
      </Link>
      <h1>Build words</h1>
      <p className="root-help">
        Type a root to see the verbs and nouns Shoresh builds from it, and why. <Link to="/help">How this works</Link>
      </p>
      <RootForm
        key={rawRoot} initial={rawRoot} error={rawRoot !== '' && root === null} onSubmit={(r) => {
          if (r === root) document.getElementById('build-root-head')?.focus();
          else {
            focusRoot.current = true;
            go({ root: r });
          }
        }}
      />

      {root !== null && (
        <>
          <div className="root-head" id="build-root-head" tabIndex={-1}>
            <HebrewText as="h2" text={formatRoot(root)} className="root-title" />
            {family && <p className="root-meaning-line">{family.meaning}</p>}
          </div>
          <p>
            <a href={pealimSearchUrl(root)} target="_blank" rel="noopener noreferrer" className="button" aria-describedby="build-new-tab">
              Look up on Pealim
              <Icon name="external" size={18} />
            </a>
            <span id="build-new-tab" className="visually-hidden">
              Opens in a new tab
            </span>
          </p>
          <Tabs label="Words" idBase="build" tabs={TABS} active={tab} onChange={setTab} />
          <TabPanel idBase="build" id="verbs" active={tab === 'verbs'}>
            <BinyanList items={binyanItems} active={binyan} onPick={(id) => id !== binyan && go({ root, binyan: id })} />
            <p className="root-help">
              <Link to={`/help#binyan-${binyan}`}>About {BINYANIM.find((b) => b.id === binyan)?.name}</Link>
            </p>
            {checkBar}
            {conj === undefined ? (
              <p className="error" role="alert">
                {NO_PATTERN}
              </p>
            ) : (
              <>
                <ConjugationTable
                  conjugation={conj}
                  meaning={openEnglish}
                  showFormal={showFormal}
                  onShowFormal={setShowFormal}
                  selected={slotOfOpen}
                  onSelect={(slot) => setSelected(slotOfOpen === slot ? null : { binyan, slot })}
                  header={
                    <>
                      <p className="open-verb">
                        <BuiltHebrew {...nameOf(conj)} className="open-verb-hebrew" />
                        <PlainLine {...nameOf(conj)} />
                        {openEnglish && <span className="open-verb-english">{openEnglish}</span>}
                      </p>
                      {status(`v:${binyan}`, 'verb', seedVerb(binyan), (r) => matchVerb(conj, r))}
                    </>
                  }
                  notice={
                    <FactNotice
                      guessed={conj.guessed}
                      set={setNames('verbs')}
                      given={verbFacts(binyan)}
                      resolved={conj.facts}
                      root={root}
                      scope={`${root}:${binyan}`}
                      forceOpen={openView.match?.spelling === 'differs'}
                      subject="this verb"
                      helpLink={<Link to="/help#weak-roots">Why Shoresh guesses</Link>}
                      onChange={(n, v) => setFact('verbs', n, v)}
                    />
                  }
                />
              </>
            )}
          </TabPanel>
          <TabPanel idBase="build" id="nouns" active={tab === 'nouns'}>
            <p className="root-help">
              <Link to="/help#noun-patterns">How noun patterns work</Link> · <Link to="/help#plain-spelling">Spelling without niqqud</Link>
            </p>
            {checkBar}
            <FactNotice
              guessed={nouns?.guessed ?? []}
              set={setNames('nouns')}
              given={{ ...chosen.shared, ...chosen.nouns }}
              root={root}
              scope={`${root}:nouns`}
              resolved={nounDefaults}
              forceOpen={false}
              subject="these nouns"
              helpLink={<Link to="/help#weak-roots">Why Shoresh guesses</Link>}
              onChange={(n, v) => setFact('nouns', n, v)}
            />
            <NounList
              key={root}
              rows={nounRows.map((row) => {
                const english = row.builtIn?.english ?? bestMatch(checks[row.id], findNoun(row))?.entry.meaning;
                return english ? { ...row, english } : row;
              })}
              notBuilt={nouns?.notBuilt ?? []}
              status={(row, extra) => status(row.id, 'noun', row.builtIn, findNoun(row), extra)}
              formsOf={(row) => formsOfNoun(row, bestMatch(checks[row.id], findNoun(row))?.entry ?? null)}
              saving={{ ready, ownedForm: (noun, slot) => ownsNounForm(ownedWords, noun, slot), adding, addFailed, onAdd: (id, noun, slot) => void onAddForm(id, noun, slot) }}
            />
          </TabPanel>
        </>
      )}
    </section>
  );
}
