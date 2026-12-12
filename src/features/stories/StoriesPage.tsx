// Stories screen: build a short story from the learner's own words (offline, from
// original sentence frames), save and reread stories, copy a prompt for any AI chat,
// and save a story pasted back from one. Nothing here makes a network call.

import { useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { HebrewText } from '../../components/HebrewText';
import { deleteStory, listStories, listWords, newId, saveStory } from '../../data/db';
import { hasHebrew } from '../../domain/hebrew';
import { buildAiPrompt, buildStory, parsePastedStory } from '../../domain/stories';
import type { Story, Word } from '../../domain/types';
import { useAppState } from '../../state/AppState';
import { StoryView } from './StoryView';
import './stories.css';

/** How many of the most recent words start out selected. */
const PRESELECT_LIMIT = 12;

const NO_STORY_MESSAGE = 'Add a few nouns, verbs or adjectives first, then build a story.';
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

type Message = { kind: 'ok' | 'error'; text: string } | null;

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
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString();
}

export function StoriesPage({ seedFn = randomSeed }: StoriesPageProps = {}) {
  const { learner, version } = useAppState();
  const learnerId = learner?.id;

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [draft, setDraft] = useState<Story | null>(null);
  const [savedDraftId, setSavedDraftId] = useState<string | null>(null);
  const [buildMessage, setBuildMessage] = useState<string | null>(null);

  const [copy, setCopy] = useState<CopyState>({ status: 'idle' });
  const [pasteText, setPasteText] = useState('');
  const [pasteMessage, setPasteMessage] = useState<Message>(null);

  const [openId, setOpenId] = useState<string | null>(null);

  const pasteId = useId();
  const promptId = useId();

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

  const ready = loaded !== null && learnerId !== undefined && loaded.learnerId === learnerId;
  const words = ready ? loaded.words : [];
  const stories = ready ? loaded.stories : [];
  const selectedIds: ReadonlySet<string> =
    selection !== null && selection.learnerId === learnerId ? selection.ids : new Set<string>();
  const selectedWords = words.filter((w) => selectedIds.has(w.id));
  const shownDraft = draft !== null && draft.learnerId === learnerId ? draft : null;

  function toggleWord(id: string, checked: boolean) {
    if (learnerId === undefined) return;
    setSelection((prev) => {
      const ids = new Set(prev !== null && prev.learnerId === learnerId ? prev.ids : []);
      if (checked) ids.add(id);
      else ids.delete(id);
      return { learnerId, ids };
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
    setBuildMessage(story === null ? NO_STORY_MESSAGE : null);
  }

  async function saveDraft() {
    if (shownDraft === null) return;
    await saveStory(shownDraft);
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
    await saveStory(story);
    setPasteText('');
    setPasteMessage({ kind: 'ok', text: 'Pasted story saved.' });
    setOpenId(story.id);
    setReloadKey((k) => k + 1);
  }

  async function removeStory(story: Story) {
    if (!window.confirm(`Delete the story "${story.title}"?`)) return;
    await deleteStory(story.id);
    if (openId === story.id) setOpenId(null);
    setReloadKey((k) => k + 1);
  }

  return (
    <section className="stories-page">
      <h1>Stories</h1>
      {!ready ? (
        <p role="status">Loading…</p>
      ) : (
        <>
          <section className="stories-section" aria-labelledby="stories-new">
            <h2 id="stories-new">New story</h2>
            {words.length === 0 ? (
              <p className="empty">
                You have no words yet. <Link to="/words/new">Add a word</Link> to build a story.
              </p>
            ) : (
              <fieldset className="story-words">
                <legend>
                  Words to use <span className="count">({selectedWords.length} selected)</span>
                </legend>
                <ul className="story-word-list">
                  {words.map((w) => (
                    <li key={w.id}>
                      <label className="check-field story-word">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(w.id)}
                          onChange={(e) => toggleWord(w.id, e.target.checked)}
                        />
                        <HebrewText text={w.hebrew} className="story-word-hebrew" />
                        <span className="story-word-english">{w.english}</span>
                      </label>
                    </li>
                  ))}
                </ul>
              </fieldset>
            )}

            <div className="actions">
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

            {buildMessage !== null && (
              <p className="notice" role="status">
                {buildMessage}
              </p>
            )}
            {shownDraft !== null && savedDraftId === shownDraft.id && (
              <p className="notice" role="status">
                Story saved.
              </p>
            )}
            {shownDraft !== null && <StoryView key={shownDraft.id} story={shownDraft} headingLevel="h3" />}
          </section>

          <section className="stories-section" aria-labelledby="stories-ai">
            <h2 id="stories-ai">Use an AI chat</h2>
            <p>
              Copy a prompt with your selected words, paste it into any AI chat, then paste the story it
              writes below.
            </p>
            <div className="actions">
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

            <div className="field">
              <label htmlFor={pasteId}>Paste a story</label>
              <textarea
                id={pasteId}
                rows={8}
                value={pasteText}
                onChange={(e) => {
                  setPasteText(e.target.value);
                  setPasteMessage(null);
                }}
              />
            </div>
            <div className="actions">
              <button type="button" onClick={() => void savePasted()} disabled={pasteText.trim() === ''}>
                Save pasted story
              </button>
            </div>
            {pasteMessage !== null && (
              <p className={pasteMessage.kind === 'error' ? 'error' : 'notice'} role="status">
                {pasteMessage.text}
              </p>
            )}
          </section>

          <section className="stories-section" aria-labelledby="stories-saved">
            <h2 id="stories-saved">Saved stories</h2>
            {stories.length === 0 ? (
              <p className="empty">No saved stories yet.</p>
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
                      <button type="button" className="danger" onClick={() => void removeStory(s)}>
                        Delete
                      </button>
                    </div>
                    {openId === s.id && <StoryView story={s} headingLevel="h3" />}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </section>
  );
}
