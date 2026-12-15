import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RULE_NOTES } from '../../domain/morphology/ruleNotes';
import { MixedText } from './MixedText';

const HEBREW = /[֐-׿]/;

/** Hebrew letters that are not inside an element marked as Hebrew. */
function loose(container: HTMLElement): string[] {
  const out: string[] = [];
  const walk = (node: Node) => {
    if (node instanceof HTMLElement && node.lang === 'he') return;
    if (node.nodeType === Node.TEXT_NODE && HEBREW.test(node.textContent ?? '')) out.push(node.textContent ?? '');
    node.childNodes.forEach(walk);
  };
  walk(container);
  return out;
}

describe('MixedText', () => {
  it('puts every run of Hebrew in its own element, with the comma outside', () => {
    const { container } = render(<MixedText text="The letters ב, כ and פ" />);
    const runs = Array.from(container.querySelectorAll('[lang="he"]')).map((e) => e.textContent);
    expect(runs).toEqual(['ב', 'כ', 'פ']);
    expect(container.textContent).toContain(', ');
  });

  it.each(['dagesh.soft', 'spelling.no_vav'] as const)('leaves no loose Hebrew in the title or text of %s', (id) => {
    const note = RULE_NOTES[id];
    const { container } = render(
      <p>
        <MixedText text={note.title} /> <MixedText text={note.text} />
      </p>,
    );
    expect(container.querySelectorAll('[lang="he"]').length).toBeGreaterThan(0);
    expect(loose(container)).toEqual([]);
  });
});
