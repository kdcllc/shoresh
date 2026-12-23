// The seven binyanim as buttons, each with its verb, its label and its meaning, so results stay in view.

import type { Binyan } from '../../domain/types';
import { BuiltHebrew } from './BuiltHebrew';

export interface BinyanItem {
  id: Binyan;
  name: string;
  /** The infinitive, or the past "he" when there is none; absent when the pattern cannot be built. */
  hebrew?: string;
  /** The same word as it is written without niqqud; given with `hebrew`. */
  plain?: string;
  label: string;
  english?: string;
}

export function BinyanList({ items, active, onPick }: { items: BinyanItem[]; active: Binyan; onPick: (id: Binyan) => void }) {
  return (
    <ul className="binyan-list" aria-label="Binyan">
      {items.map((item) => (
        <li key={item.id}>
          <button type="button" className="binyan-button" aria-pressed={item.id === active} onClick={() => onPick(item.id)}>
            <span className="binyan-name">{item.name}</span>
            {item.hebrew ? <BuiltHebrew text={item.hebrew} plain={item.plain ?? item.hebrew} className="binyan-hebrew" /> : null}
            <span className="binyan-label">{item.hebrew ? item.label : 'Cannot be built for this root'}</span>
            {item.english && <span className="binyan-english">{item.english}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}
