// The only way Shoresh renders Hebrew (docs/HEBREW.md, "Rendering"): one element with
// lang="he" dir="rtl" and class "he" (bidi isolation, Hebrew font), niqqud shown or
// hidden by the app setting, and optional highlighted substrings.

import type { ReactNode } from 'react';
import { stripNiqqud } from '../domain/hebrew';
import { useAppState } from '../state/AppState';

export type HebrewTag =
  | 'span'
  | 'p'
  | 'div'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'li'
  | 'dt'
  | 'dd'
  | 'strong'
  | 'em'
  | 'td'
  | 'th'
  | 'blockquote';

export interface HebrewTextProps {
  text: string;
  /** Element to render; default `span`. */
  as?: HebrewTag;
  className?: string;
  /** Exact substrings of `text` to wrap in `<mark>` (every occurrence). */
  marks?: string[];
}

interface Range {
  start: number;
  end: number;
}

/**
 * Finds every occurrence of each mark in `text`, longest marks first; an occurrence
 * that overlaps one already chosen is skipped. Returned ranges are sorted by start.
 */
function findMarkRanges(text: string, marks: readonly string[]): Range[] {
  const unique = Array.from(new Set(marks.filter((m) => m !== '')));
  unique.sort((a, b) => b.length - a.length);
  const chosen: Range[] = [];
  for (const mark of unique) {
    let from = 0;
    for (;;) {
      const start = text.indexOf(mark, from);
      if (start === -1) break;
      const end = start + mark.length;
      if (!chosen.some((r) => start < r.end && r.start < end)) chosen.push({ start, end });
      from = start + 1;
    }
  }
  return chosen.sort((a, b) => a.start - b.start);
}

function withMarks(text: string, marks: readonly string[]): ReactNode {
  const ranges = findMarkRanges(text, marks);
  if (ranges.length === 0) return text;
  const parts: ReactNode[] = [];
  let pos = 0;
  ranges.forEach((r, i) => {
    if (r.start > pos) parts.push(text.slice(pos, r.start));
    parts.push(<mark key={i}>{text.slice(r.start, r.end)}</mark>);
    pos = r.end;
  });
  if (pos < text.length) parts.push(text.slice(pos));
  return parts;
}

export function HebrewText({ text, as = 'span', className, marks }: HebrewTextProps) {
  const { showNiqqud } = useAppState();
  const Tag = as;
  const shown = showNiqqud ? text : stripNiqqud(text);
  const shownMarks = marks === undefined ? [] : showNiqqud ? marks : marks.map(stripNiqqud);
  return (
    <Tag lang="he" dir="rtl" className={className ? `he ${className}` : 'he'}>
      {withMarks(shown, shownMarks)}
    </Tag>
  );
}
