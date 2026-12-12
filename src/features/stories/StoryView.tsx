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
}

export function StoryView({ story, headingLevel = 'h2' }: StoryViewProps) {
  const [hideEnglish, setHideEnglish] = useState(false);
  const toggleId = useId();
  const Heading = headingLevel;

  return (
    <article className="story-view" aria-label={`Story: ${story.title}`}>
      {hasHebrew(story.title) ? (
        <HebrewText as={headingLevel} text={story.title} className="story-title" />
      ) : (
        <Heading className="story-title">{story.title}</Heading>
      )}

      <div className="check-field story-toggle">
        <input
          id={toggleId}
          type="checkbox"
          checked={hideEnglish}
          onChange={(e) => setHideEnglish(e.target.checked)}
        />
        <label htmlFor={toggleId}>Hide English</label>
      </div>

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
