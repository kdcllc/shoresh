import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { LETTER_ROWS, MAQAF, NIQQUD_ROWS, deleteBackward, insertText, type KeyboardKey } from '../domain/hebrewKeyboard';
import './hebrewKeyboard.css';

type Field = HTMLInputElement | HTMLTextAreaElement;

/** Small line icons for the two keys that would not fit a word on a phone (Icon.tsx style). */
function glyph(paths: string[]): ReactNode {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width={20} height={20} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {paths.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

const BACKSPACE_ICON = glyph(['M9 6h11v12H9l-5-6z', 'M12 9.5l5 5', 'M17 9.5l-5 5']);
const NEW_LINE_ICON = glyph(['M20 5v7H5', 'M9 8l-4 4 4 4']);

const DOTTED_CIRCLE = '◌';
const SHIN = 'ש';
const SHIN_DOT = '\u05C1';
const SIN_DOT = '\u05C2';

/** Hebrew key face: its own isolated span (not HebrewText, which strips the points when niqqud is hidden). */
function face(text: string): ReactNode {
  return (
    <span lang="he" dir="rtl" className="he" aria-hidden="true">
      {text}
    </span>
  );
}

/**
 * Every event a usage recording (Microsoft Clarity) listens to on `document`, with whether the
 * listener may call preventDefault. While the panel is open each one aimed at the panel is stopped on
 * `window`, in the capture phase, so no tap on a key reaches a listener below it.
 */
const STOPPED: ReadonlyArray<readonly [string, boolean]> = [
  ['click', false],
  ['contextmenu', false],
  ['mousedown', false],
  ['mouseup', false],
  ['mousemove', true],
  ['wheel', true],
  ['dblclick', false],
  ['touchstart', true],
  ['touchend', true],
  ['touchmove', true],
  ['touchcancel', true],
  ['pointerdown', false],
  ['pointerup', false],
  ['pointermove', true],
];

interface Pending {
  start: number;
  end: number;
  restore: HTMLElement | null;
}

/** The on-screen Hebrew keyboard for one field. Opened and closed by `useHebrewKeyboard`. */
export function HebrewKeyboard({
  id,
  fieldRef,
  value,
  onChange,
  multiline,
  onClose,
}: {
  id: string;
  fieldRef: RefObject<Field | null>;
  value: string;
  onChange: (value: string) => void;
  multiline: boolean;
  onClose: () => void;
}) {
  const [niqqud, setNiqqud] = useState(false);
  const [, bump] = useState(0);
  const pending = useRef<Pending | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  /** The name of each key button, kept off the page: no attribute names a letter. */
  const names = useRef(new WeakMap<Element, string>());
  const handle = useRef<(event: Event) => void>(() => undefined);

  // The caret goes where the edit says once the new value is rendered. `bump` makes this run
  // even when the value did not change.
  useLayoutEffect(() => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    fieldRef.current?.setSelectionRange(p.start, p.end);
    // Some browsers move focus to the field when a selection is set: a key pressed from the
    // keyboard keeps it.
    if (p.restore && document.activeElement !== p.restore) p.restore.focus({ preventScroll: true });
  });

  /** What each key does, by name. Plain data: the click is handled once, on the group. */
  const actions = new Map<string, string | 'delete' | 'niqqud'>();
  for (const k of [...LETTER_ROWS.flat(), MAQAF, ...NIQQUD_ROWS.flat()]) actions.set(k.name, k.char);
  actions.set('space', ' ');
  actions.set('new line', '\n');
  actions.set('backspace', 'delete');
  actions.set('Niqqud', 'niqqud');

  function onClick(event: Event) {
    const target = (event.target as HTMLElement).closest('button');
    const action = target ? actions.get(names.current.get(target) ?? '') : undefined;
    if (!target || action === undefined) return;
    if (action === 'niqqud') {
      setNiqqud((on) => !on);
      return;
    }
    const field = fieldRef.current;
    if (!field) return;
    const sel = { value, start: field.selectionStart ?? value.length, end: field.selectionEnd ?? value.length };
    const next = action === 'delete' ? deleteBackward(sel) : insertText(sel, action);
    pending.current = { start: next.start, end: next.end, restore: document.activeElement === target ? target : null };
    onChange(next.value);
    bump((n) => n + 1);
  }

  // The newest handler, read by the window listeners below.
  useLayoutEffect(() => {
    handle.current = (event) => {
      const panel = panelRef.current;
      if (!panel || !(event.target instanceof Node) || !panel.contains(event.target)) return;
      event.stopPropagation();
      if (event.type === 'click') onClick(event);
      // Focus stays in the field: a press anywhere on the panel, gaps included, moves nothing.
      else if (event.type === 'mousedown') event.preventDefault();
      else if (event.type === 'pointerdown' && event.target instanceof Element && event.target.closest('button')) event.preventDefault();
    };
  });

  // Capture on `window` runs before any listener on `document`. Wheel and touch stay passive, so
  // the page still scrolls.
  useEffect(() => {
    const run = (event: Event) => handle.current(event);
    for (const [type, passive] of STOPPED) window.addEventListener(type, run, { capture: true, passive });
    return () => {
      for (const [type] of STOPPED) window.removeEventListener(type, run, true);
    };
  }, []);

  function key(name: string, content: ReactNode, opts: { letter?: boolean; wide?: boolean; mid?: boolean; point?: boolean; pressed?: boolean; named?: boolean } = {}) {
    const classes = ['hk-key', opts.letter ? 'hk-letter' : '', opts.wide ? 'hk-wide' : '', opts.mid ? 'hk-mid' : '', opts.point ? 'hk-point' : ''].filter(Boolean).join(' ');
    return (
      <button
        key={name}
        type="button"
        className={classes}
        ref={(el) => {
          if (el) names.current.set(el, name);
        }}
        aria-pressed={opts.pressed}
        tabIndex={name === 'qof' ? 0 : -1}
      >
        {opts.named === false ? null : <span className="visually-hidden">{name}</span>}
        {content}
      </button>
    );
  }

  const letterKey = (k: KeyboardKey) => key(k.name, face(k.char), { letter: true });
  // The shin and sin dots sit on a shin: on a dotted circle both look like one dot at the upper left.
  const pointKey = (k: KeyboardKey) =>
    key(k.name, face((k.char === SHIN_DOT || k.char === SIN_DOT ? SHIN : DOTTED_CIRCLE) + k.char), { letter: true, point: true });

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      // Closed first, so `inputMode` is cleared before the field gets focus.
      flushSync(onClose);
      fieldRef.current?.focus({ preventScroll: true });
      return;
    }
    const from = (event.target as HTMLElement).closest('button');
    const panel = panelRef.current;
    if (!from || !panel) return;
    const rows = [...panel.querySelectorAll<HTMLElement>('.hk-row')].map((r) => [...r.querySelectorAll<HTMLButtonElement>('button')]);
    const r = rows.findIndex((row) => row.includes(from));
    if (r < 0) return;
    const row = rows[r] as HTMLButtonElement[];
    const c = row.indexOf(from);
    let target: HTMLButtonElement | undefined;
    switch (event.key) {
      case 'ArrowRight':
        target = row[Math.min(c + 1, row.length - 1)];
        break;
      case 'ArrowLeft':
        target = row[Math.max(c - 1, 0)];
        break;
      case 'Home':
        target = row[0];
        break;
      case 'End':
        target = row[row.length - 1];
        break;
      case 'ArrowUp':
      case 'ArrowDown': {
        const other = rows[r + (event.key === 'ArrowUp' ? -1 : 1)];
        if (other) target = nearest(from, c, row.length, other);
        break;
      }
      default:
        return;
    }
    event.preventDefault();
    target?.focus();
  }

  return (
    <div ref={panelRef} id={id} role="group" aria-label="Hebrew keyboard" dir="ltr" className="hk-panel" onKeyDown={onKeyDown}>
      {LETTER_ROWS.map((row) => (
        <div key={row[0]?.name} className="hk-row">
          {row.map(letterKey)}
        </div>
      ))}
      <div className="hk-row">
        {key('Niqqud', 'Niqqud', { mid: true, pressed: niqqud, named: false })}
        {key(MAQAF.name, face(MAQAF.char))}
        {key('space', 'space', { wide: true, named: false })}
        {key('backspace', BACKSPACE_ICON)}
        {multiline ? key('new line', NEW_LINE_ICON) : null}
      </div>
      {niqqud
        ? NIQQUD_ROWS.map((row) => (
            <div key={row[0]?.name} className="hk-row">
              {row.map(pointKey)}
            </div>
          ))
        : null}
    </div>
  );
}

/** The key of `other` nearest to `from` across: by position where the page has a layout, else by index. */
function nearest(from: HTMLElement, index: number, size: number, other: HTMLButtonElement[]): HTMLButtonElement | undefined {
  const box = from.getBoundingClientRect();
  if (box.width > 0) {
    const x = box.left + box.width / 2;
    let best: HTMLButtonElement | undefined;
    let gap = Infinity;
    for (const b of other) {
      const r = b.getBoundingClientRect();
      const d = Math.abs(r.left + r.width / 2 - x);
      if (d < gap) {
        gap = d;
        best = b;
      }
    }
    return best;
  }
  return other[Math.min(index, other.length - 1)] ?? other[Math.round((index / Math.max(size - 1, 1)) * (other.length - 1))];
}
