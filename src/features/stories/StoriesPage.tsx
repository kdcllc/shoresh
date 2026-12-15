// Stories screen: build a short story from the learner's own words (offline, from
// original sentence frames), save and reread stories, copy a prompt for any AI chat,
// and save a story pasted back from one. Nothing here makes a network call.

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { EmptyState } from '../../components/EmptyState';
import { HebrewText } from '../../components/HebrewText';
import { TabPanel, Tabs } from '../../components/Tabs';
import { useToast } from '../../components/Toast';
import { deleteStory, listStories, listWords, newId, saveStory } from '../../data/db';
import { hasHebrew, toSearchKey } from '../../domain/hebrew';
import { buildAiPrompt, buildStory, parsePastedStory } from '../../domain/stories';
import type { Story, Word } from '../../domain/types';
import { useAppState } from '../../state/AppState';
import { useBusy } from '../../state/appUpdate';
import { StoryView } from './StoryView';
import './stories.css';

/** How many of the most recent words start out selected. */
const PRESELECT_LIMIT = 12;

const NO_STORY_SELECT_MESSAGE = 'Select a few nouns, verbs or adjectives first, then build a story.';
const NO_PASTED_LINES = 'No Hebrew lines found. Paste a story with Hebrew lines, each followed by its English.';

function randomSeed(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

export interface StoriesPageProps {
  /** Seed source for "Build a story" and "Another version"; injectable for tests. */
  seedFn?: () => number;
}

interface Loaded {
  learnerId: string;
  /** Newest first by `createdAt`. */
  words: Word[];
  /** Newest first. */
  stories: Story[];
}

interface Selection {
  learnerId: string;
  ids: ReadonlySet<string>;
}

type CopyState = { status: 'idle' } | { status: 'copied' } | { status: 'failed'; prompt: string };

type Message = { kind: 'ok' | 'error' | 'alert'; text: string } | null;

function byCreatedDesc(a: Word, b: Word): number {
  return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;
}

function StoryTitle({ title }: { title: string }) {
  return hasHebrew(title) ? (
    <HebrewText text={title} className="story-item-title" />
  ) : (
    <span className="story-item-title">{title}</span>
  );
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(d);
}

type TabId = 'build' | 'ai' | 'saved';

const TABS: ReadonlyArray<{ id: TabId; label: string }> = [
  { id: 'build', label: 'Build' },
  { id: 'ai', label: 'From AI chat' },
  { id: 'saved', label: 'Saved' },
];

function tabFromParam(value: string | null): TabId {
  return value === 'ai' || value === 'saved' ? value : 'build';
}

/** The same matching as the Words search: niqqud and final letters ignored, English and transliteration by substring. */
function matchesFilter(w: Word, filter: string): boolean {
  const text = filter.trim().toLowerCase();
  if (text === '') return true;
  const key = toSearchKey(filter);
  return (
    (key !== '' && w.searchKey.includes(key)) ||
    w.english.toLowerCase().includes(text) ||
    (w.transliteration ?? '').toLowerCase().includes(text)
  );
}

function errorText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message !== '' ? `${fallback} (${err.message})` : fallback;
}

function NoWords() {
  return (
    <EmptyState
      title="You have no words yet."
      actions={
        <Link to="/words/new" className="button primary">
          Add a word
        </Link>
      }
    />
  );
}

function SeeSaved({ onFollow }: { onFollow: () => void }) {
  return (
    <Link
      to={{ search: '?tab=saved' }}
      replace
      preventScrollReset
      onClick={(e) => {
        // A modified or non-primary click opens elsewhere (or does nothing here): no heading to focus.
        if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        onFollow();
      }}
    >
      See saved stories
    </Link>
  );
}

interface PickerProps {
  words: Word[];
  selectedIds: ReadonlySet<string>;
  selectedCount: number;
  filter: string;
  onFilter: (value: string) => void;
  onToggle: (id: string, checked: boolean) => void;
  onSetMany: (ids: string[], checked: boolean) => void;
}

/** The word picker shared by Build and From AI chat. */
function WordPicker({ words, selectedIds, selectedCount, filter, onFilter, onToggle, onSetMany }: PickerProps) {
  const filterId = useId();
  const shown = words.filter((w) => matchesFilter(w, filter));
  const shownIds = shown.map((w) => w.id);
  return (
    <fieldset className="story-words">
      <legend>
        Words to use <span className="count">({selectedCount} selected)</span>
      </legend>
      <div className="story-picker-tools">
        <input
          id={filterId}
          type="search"
          className="story-filter"
          aria-label="Filter words"
          dir="auto"
          placeholder="Filter words…"
          value={filter}
          onChange={(e) => onFilter(e.target.value)}
        />
        <button type="button" onClick={() => onSetMany(shownIds, true)}>
          Select all
        </button>
        <button type="button" onClick={() => onSetMany(shownIds, false)}>
          Select none
        </button>
      </div>
      {shown.length === 0 ? (
        <p className="empty story-picker-empty">No words match your filter.</p>
      ) : (
        <div className="story-word-scroll">
          <ul className="story-word-list">
            {shown.map((w) => (
              <li key={w.id}>
                <label className="check-field story-word">
                  <input
                    type="checkbox"
                    checked={selectedIds.has(w.id)}
                    onChange={(e) => onToggle(w.id, e.target.checked)}
                  />
                  <span className="story-word-text">
                    <HebrewText text={w.hebrew} className="story-word-hebrew" />{' '}
                    <span className="story-word-english">{w.english}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      )}
    </fieldset>
  );
}

export function StoriesPage({ seedFn = randomSeed }: StoriesPageProps = {}) {
  const { learner, version } = useAppState();
  const learnerId = learner?.id;
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const tab = tabFromParam(params.get('tab'));

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [filter, setFilter] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const [draft, setDraft] = useState<Story | null>(null);
  const [savedDraftId, setSavedDraftId] = useState<string | null>(null);
  const [buildMessage, setBuildMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [copy, setCopy] = useState<CopyState>({ status: 'idle' });
  const [pasteText, setPasteText] = useState('');
  const [pasteMessage, setPasteMessage] = useState<Message>(null);

  const [openId, setOpenId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Story | null>(null);
  const [deleteError, setDeleteError] = useState<{ id: string; text: string } | null>(null);

  // Messages and open items belong to the learner they were made for.
  const [shownLearner, setShownLearner] = useState(learnerId);
  if (shownLearner !== learnerId) {
    setShownLearner(learnerId);
    setPasteMessage(null);
    setBuildMessage(null);
    setSaveError(null);
    setSavedDraftId(null);
    setDeleteError(null);
    setCopy({ status: 'idle' });
    setOpenId(null);
    setConfirming(null);
  }

  const pasteId = useId();
  const promptId = useId();
  const savedHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusSavedHeading = useRef(false);
  const deleting = useRef(false);
  const buildActionsRef = useRef<HTMLDivElement>(null);
  const [builds, setBuilds] = useState(0);

  useEffect(() => {
    if (learnerId === undefined) return;
    let cancelled = false;
    void Promise.all([listWords(learnerId), listStories(learnerId)]).then(([listed, stories]) => {
      if (cancelled) return;
      const words = [...listed].sort(byCreatedDesc);
      setLoaded({ learnerId, words, stories });
      setSelection((prev) => {
        if (prev !== null && prev.learnerId === learnerId) {
          const present = new Set(words.map((w) => w.id));
          return { learnerId, ids: new Set([...prev.ids].filter((id) => present.has(id))) };
        }
        return { learnerId, ids: new Set(words.slice(0, PRESELECT_LIMIT).map((w) => w.id)) };
      });
    });
    return () => {
      cancelled = true;
    };
  }, [learnerId, version, reloadKey]);

  // After a delete, once the list has refilled (and the dialog has given focus back), land on the heading.
  useLayoutEffect(() => {
    if (!focusSavedHeading.current || loaded === null) return;
    focusSavedHeading.current = false;
    savedHeadingRef.current?.focus();
  }, [loaded, tab]);

  // The result appears under the buttons, behind the bottom bar on a phone: bring both into view.
  useEffect(() => {
    if (builds > 0) buildActionsRef.current?.scrollIntoView?.({ block: 'start' });
  }, [builds]);

  const ready = loaded !== null && learnerId !== undefined && loaded.learnerId === learnerId;
  const words = ready ? loaded.words : [];
  const stories = ready ? loaded.stories : [];
  const selectedIds: ReadonlySet<string> =
    selection !== null && selection.learnerId === learnerId ? selection.ids : new Set<string>();
  const selectedWords = words.filter((w) => selectedIds.has(w.id));
  const shownDraft = draft !== null && draft.learnerId === learnerId ? draft : null;
  // Pasted text and a draft not yet saved: an update waits until they are saved or gone.
  useBusy('story-paste', pasteText.trim() !== '');
  useBusy('story-draft', shownDraft !== null && savedDraftId !== shownDraft.id);

  function changeTab(id: TabId) {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('tab', id);
        return next;
      },
      { replace: true, preventScrollReset: true },
    );
  }

  function focusSavedNext() {
    focusSavedHeading.current = true;
  }

  function toggleWord(id: string, checked: boolean) {
    setMany([id], checked);
  }

  function setMany(ids: string[], checked: boolean) {
    if (learnerId === undefined) return;
    setSelection((prev) => {
      const next = new Set(prev !== null && prev.learnerId === learnerId ? prev.ids : []);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return { learnerId, ids: next };
    });
  }

  function build() {
    if (learnerId === undefined) return;
    const story = buildStory(selectedWords, {
      seed: seedFn(),
      learnerId,
      now: new Date(),
      id: newId(),
    });
    setDraft(story);
    setSavedDraftId(null);
    setSaveError(null);
    setBuildMessage(story === null ? NO_STORY_SELECT_MESSAGE : null);
    setBuilds((n) => n + 1);
  }

  async function saveDraft() {
    if (shownDraft === null) return;
    setSaveError(null);
    try {
      await saveStory(shownDraft);
    } catch (err) {
      setSaveError(errorText(err, 'Could not save the story. Your draft is kept.'));
      return;
    }
    setSavedDraftId(shownDraft.id);
    setReloadKey((k) => k + 1);
  }

  async function copyPrompt() {
    const prompt = buildAiPrompt(selectedWords);
    try {
      const clipboard = (navigator as Partial<Navigator>).clipboard;
      if (clipboard === undefined) throw new Error('Clipboard unavailable');
      await clipboard.writeText(prompt);
      setCopy({ status: 'copied' });
    } catch {
      setCopy({ status: 'failed', prompt });
    }
  }

  async function savePasted() {
    if (learnerId === undefined) return;
    const story = parsePastedStory(pasteText, words, { id: newId(), learnerId, now: new Date() });
    if (story.lines.length === 0) {
      setPasteMessage({ kind: 'error', text: NO_PASTED_LINES });
      return;
    }
    try {
      await saveStory(story);
    } catch (err) {
      setPasteMessage({ kind: 'alert', text: errorText(err, 'Could not save the story. Your text is kept.') });
      return;
    }
    setPasteText('');
    setPasteMessage({ kind: 'ok', text: 'Pasted story saved.' });
    setOpenId(story.id);
    setReloadKey((k) => k + 1);
  }

  async function removeStory(story: Story) {
    if (deleting.current) return;
    deleting.current = true;
    setConfirming(null);
    setDeleteError(null);
    try {
      await deleteStory(story.id);
    } catch (err) {
      deleting.current = false;
      setDeleteError({ id: story.id, text: errorText(err, 'Could not delete the story.') });
      return;
    }
    deleting.current = false;
    if (openId === story.id) setOpenId(null);
    if (savedDraftId === story.id) setSavedDraftId(null);
    toast.show(
      <>
        Deleted {hasHebrew(story.title) ? <HebrewText text={story.title} /> : story.title}
      </>,
    );
    focusSavedHeading.current = true;
    setReloadKey((k) => k + 1);
  }

  const picker = (
    <WordPicker
      words={words}
      selectedIds={selectedIds}
      selectedCount={selectedWords.length}
      filter={filter}
      onFilter={setFilter}
      onToggle={toggleWord}
      onSetMany={setMany}
    />
  );

  return (
    <section className="stories-page">
      <h1>Stories</h1>
      {!ready ? (
        <p role="status">Loading…</p>
      ) : (
        <>
          <Tabs label="Stories" idBase="stories" tabs={TABS} active={tab} onChange={changeTab} />

          <TabPanel idBase="stories" id="build" active={tab === 'build'}>
            <h2>New story</h2>
            {words.length === 0 ? (
              <NoWords />
            ) : (
              <>
                {picker}
                <div className="actions" ref={buildActionsRef}>
                  <button type="button" className="primary" onClick={build}>
                    Build a story
                  </button>
                  {shownDraft !== null && (
                    <>
                      <button type="button" onClick={build}>
                        Another version
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveDraft()}
                        disabled={savedDraftId === shownDraft.id}
                      >
                        {savedDraftId === shownDraft.id ? 'Saved' : 'Save story'}
                      </button>
                    </>
                  )}
                </div>
                {saveError !== null && (
                  <p className="error" role="alert">
                    {saveError}
                  </p>
                )}
              </>
            )}
            {buildMessage !== null && (
              <p className="notice" role="status">
                {buildMessage}
              </p>
            )}
            {shownDraft !== null && savedDraftId === shownDraft.id && (
              <p className="notice" role="status">
                <span>Story saved.</span> <SeeSaved onFollow={focusSavedNext} />
              </p>
            )}
            {shownDraft !== null && <StoryView key={shownDraft.id} story={shownDraft} headingLevel="h3" />}
          </TabPanel>

          <TabPanel idBase="stories" id="ai" active={tab === 'ai'}>
            <h2>Use an AI chat</h2>
            <ol className="story-steps">
              <li>
                <p className="step-title">Choose your words</p>
                {words.length === 0 ? <NoWords /> : picker}
              </li>
              <li>
                <p className="step-title">Copy the prompt and paste it into any AI chat</p>
                <div className="actions step-actions">
                  <button type="button" onClick={() => void copyPrompt()} disabled={selectedWords.length === 0}>
                    Copy AI prompt
                  </button>
                </div>
                {copy.status === 'copied' && (
                  <p className="notice" role="status">
                    Prompt copied
                  </p>
                )}
                {copy.status === 'failed' && (
                  <div className="field">
                    <label htmlFor={promptId}>Copying failed. Copy the prompt from here:</label>
                    <textarea id={promptId} readOnly value={copy.prompt} rows={10} />
                  </div>
                )}
              </li>
              <li>
                <p className="step-title">Paste the story it writes, then save it</p>
                <div className="field">
                  <label htmlFor={pasteId}>Paste a story</label>
                  <textarea
                    id={pasteId}
                    rows={8}
                    className="story-paste"
                    value={pasteText}
                    onChange={(e) => {
                      setPasteText(e.target.value);
                      setPasteMessage(null);
                    }}
                  />
                </div>
                <div className="actions step-actions">
                  <button
                    type="button"
                    className="primary"
                    onClick={() => void savePasted()}
                    disabled={pasteText.trim() === ''}
                  >
                    Save pasted story
                  </button>
                </div>
                {pasteMessage !== null &&
                  (pasteMessage.kind === 'ok' ? (
                    <p className="notice" role="status">
                      <span>{pasteMessage.text}</span> <SeeSaved onFollow={focusSavedNext} />
                    </p>
                  ) : (
                    <p className="error" role={pasteMessage.kind === 'alert' ? 'alert' : 'status'}>
                      {pasteMessage.text}
                    </p>
                  ))}
              </li>
            </ol>
          </TabPanel>

          <TabPanel idBase="stories" id="saved" active={tab === 'saved'}>
            <h2 ref={savedHeadingRef} tabIndex={-1}>
              Saved stories
            </h2>
            {stories.length === 0 ? (
              <EmptyState
                title="No saved stories yet."
                actions={
                  <Link to={{ search: '?tab=build' }} replace preventScrollReset className="button primary">
                    Build a story
                  </Link>
                }
              />
            ) : (
              <ul className="story-list" aria-label="Saved stories">
                {stories.map((s) => (
                  <li key={s.id} className="story-item">
                    <div className="story-item-head">
                      <StoryTitle title={s.title} />
                      <span className="badge">{s.source === 'pasted' ? 'pasted' : 'built'}</span>
                      <span className="count">{formatDate(s.createdAt)}</span>
                    </div>
                    <div className="actions">
                      <button
                        type="button"
                        aria-expanded={openId === s.id}
                        onClick={() => setOpenId(openId === s.id ? null : s.id)}
                      >
                        {openId === s.id ? 'Close' : 'Open'}
                      </button>
                      <button type="button" className="danger" onClick={() => setConfirming(s)}>
                        Delete
                      </button>
                    </div>
                    {deleteError !== null && deleteError.id === s.id && (
                      <p className="error" role="alert">
                        {deleteError.text}
                      </p>
                    )}
                    {openId === s.id && <StoryView story={s} headingLevel="h3" compact />}
                  </li>
                ))}
              </ul>
            )}
          </TabPanel>

          <ConfirmDialog
            open={confirming !== null}
            title="Delete this story?"
            confirmLabel="Delete story"
            cancelLabel="Keep story"
            onConfirm={() => confirming !== null && void removeStory(confirming)}
            onCancel={() => setConfirming(null)}
          >
            {confirming !== null && (
              <p>
                {hasHebrew(confirming.title) ? <HebrewText text={confirming.title} /> : `“${confirming.title}”`} will
                be deleted.
              </p>
            )}
          </ConfirmDialog>
        </>
      )}
    </section>
  );
}
