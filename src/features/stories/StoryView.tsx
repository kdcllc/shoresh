// One story: its title, then each line as Hebrew (with the learner's words marked)
// and its English translation under it. "Hide English" hides the translations so the
// learner can read the Hebrew alone.

import { useId, useState } from 'react';
import { HebrewText } from '../../components/HebrewText';
import { hasHebrew } from '../../domain/hebrew';
import type { Story } from '../../domain/types';

export interface StoryViewProps {
  story: Story;
  /** Heading element for the title; default `h2`. */
  headingLevel?: 'h2' | 'h3';
  /** Inside a card that already shows the title: hide the repeated title visually and drop the frame. */
  compact?: boolean;
}

export function StoryView({ story, headingLevel = 'h2', compact = false }: StoryViewProps) {
  const [hideEnglish, setHideEnglish] = useState(false);
  const Heading = headingLevel;
  const nameId = useId();
  const titleClass = compact ? 'story-title visually-hidden' : 'story-title';

  return (
    <article className={compact ? 'story-view story-view-compact' : 'story-view'} aria-labelledby={nameId}>
      <span id={nameId} hidden>
        Story: {story.title}
      </span>
      {hasHebrew(story.title) ? (
        <HebrewText as={headingLevel} text={story.title} className={titleClass} />
      ) : (
        <Heading className={titleClass}>{story.title}</Heading>
      )}

      <label className="check-field story-toggle">
        <input type="checkbox" checked={hideEnglish} onChange={(e) => setHideEnglish(e.target.checked)} />
        Hide English
      </label>

      <ol className="story-lines">
        {story.lines.map((line, i) => (
          <li key={i} className="story-line">
            <HebrewText as="p" text={line.hebrew} marks={line.marks} className="story-hebrew" />
            {!hideEnglish && line.english !== '' && <p className="story-english">{line.english}</p>}
          </li>
        ))}
      </ol>
    </article>
  );
}
