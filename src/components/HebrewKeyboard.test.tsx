import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useHebrewKeyboard } from './useHebrewKeyboard';

function Field({ name, multiline = false, initial = '' }: { name: string; multiline?: boolean; initial?: string }) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const [value, setValue] = useState(initial);
  const { toggle, panel, inputMode } = useHebrewKeyboard({ fieldRef: ref, value, onChange: setValue, label: name, multiline });
  return (
    <div>
      {multiline ? (
        <textarea ref={ref} aria-label={name} value={value} inputMode={inputMode} onChange={(e) => setValue(e.target.value)} />
      ) : (
        <input ref={ref} type="search" aria-label={name} value={value} inputMode={inputMode} onChange={(e) => setValue(e.target.value)} />
      )}
      {toggle}
      {panel}
    </div>
  );
}

function Harness({ showA = true }: { showA?: boolean }) {
  return (
    <>
      {showA ? <Field name="Alpha" /> : null}
      <Field name="Beta" multiline />
    </>
  );
}

const toggleOf = (name: string) => screen.getByRole('button', { name: `Hebrew keyboard: ${name}` });
const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
const key = (name: string) => screen.getByRole('button', { name });
/** What a key shows: its face, without the hidden name. */
const face = (name: string) => key(name).querySelector('.he')?.textContent ?? key(name).textContent;
const keys = () => [...screen.getByRole('group', { name: 'Hebrew keyboard' }).querySelectorAll('button')];

afterEach(() => {
  vi.restoreAllMocks();
});

describe('toggle and panel (R2, R3)', () => {
  it('starts closed with a named button, and opens a named group', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const t = toggleOf('Alpha');
    expect(t).toHaveAttribute('type', 'button');
    expect(t).toHaveAttribute('aria-expanded', 'false');
    expect(t).not.toHaveAttribute('aria-controls');
    expect(screen.queryByRole('group', { name: 'Hebrew keyboard' })).toBeNull();
    await user.click(t);
    const panel = screen.getByRole('group', { name: 'Hebrew keyboard' });
    expect(t).toHaveAttribute('aria-expanded', 'true');
    expect(t).toHaveAttribute('aria-controls', panel.id);
  });

  it('keeps one keyboard open: opening one closes the other, and unmounting leaves nothing', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Harness />);
    await user.click(toggleOf('Alpha'));
    await user.click(toggleOf('Beta'));
    expect(screen.getAllByRole('group', { name: 'Hebrew keyboard' })).toHaveLength(1);
    expect(toggleOf('Alpha')).toHaveAttribute('aria-expanded', 'false');
    expect(field('Alpha')).not.toHaveAttribute('inputmode');
    await user.click(toggleOf('Alpha'));
    rerender(<Harness showA={false} />);
    expect(screen.queryByRole('group', { name: 'Hebrew keyboard' })).toBeNull();
    expect(toggleOf('Beta')).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggleOf('Beta'));
    expect(screen.getAllByRole('group', { name: 'Hebrew keyboard' })).toHaveLength(1);
  });
});

describe('focus and inputMode (R4)', () => {
  it('focuses the field without scrolling and hides the phone keyboard while open', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    await user.click(toggleOf('Alpha'));
    expect(field('Alpha')).toHaveFocus();
    expect(focus.mock.contexts).toContain(field('Alpha'));
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(field('Alpha')).toHaveAttribute('inputmode', 'none');
  });

  it('blurs and refocuses a field that had focus, with inputMode already applied, one right after the other', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const f = field('Alpha');
    const log: string[] = [];
    f.addEventListener('blur', () => log.push(`blur:${f.getAttribute('inputmode')}`));
    f.addEventListener('focus', () => log.push(`focus:${f.getAttribute('inputmode')}`));
    await user.click(f);
    log.length = 0;
    fireEvent.click(toggleOf('Alpha'));
    expect(log).toEqual(['blur:none', 'focus:none']);
    expect(f).toHaveFocus();
  });

  it('closing with the button restores inputMode and leaves focus on the button', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(toggleOf('Alpha'));
    await user.click(toggleOf('Alpha'));
    expect(field('Alpha')).not.toHaveAttribute('inputmode');
    expect(toggleOf('Alpha')).toHaveFocus();
    expect(screen.queryByRole('group', { name: 'Hebrew keyboard' })).toBeNull();
  });
});

describe('panel layout (R5, R6)', () => {
  it('names keys by their spoken name, with Hebrew faces in isolated spans', async () => {
    render(<Harness />);
    fireEvent.click(toggleOf('Alpha'));
    expect(face('bet')).toBe('ב');
    expect(face('he')).toBe('ה');
    expect(face('qof')).toBe('ק');
    const span = key('bet').querySelector('.he');
    expect(span).toHaveAttribute('aria-hidden', 'true');
    expect(span).toHaveAttribute('lang', 'he');
    expect(span).toHaveAttribute('dir', 'rtl');
    expect(span).toHaveClass('he');
    expect(screen.getByRole('group', { name: 'Hebrew keyboard' })).toHaveAttribute('dir', 'ltr');
    expect(keys().every((k) => k.getAttribute('type') === 'button')).toBe(true);
    expect(keys()[0]).toBe(key('qof'));
    for (const n of ['space', 'backspace', 'maqaf']) expect(key(n)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'new line' })).toBeNull();
  });

  it('offers New line only in a multiline field', () => {
    render(<Harness />);
    fireEvent.click(toggleOf('Beta'));
    expect(key('new line')).toBeInTheDocument();
  });

  it('shows niqqud rows only when asked, below every other key, on a dotted circle', () => {
    render(<Harness />);
    fireEvent.click(toggleOf('Alpha'));
    const toggle = key('Niqqud');
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByRole('button', { name: 'patah' })).toBeNull();
    const before = keys().map((k) => k.textContent);
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const after = keys().map((k) => k.textContent);
    expect(after.slice(0, before.length)).toEqual(before);
    expect(face('patah')).toBe('◌ַ');
    expect(key('patah').querySelector('.he')).toHaveAttribute('lang', 'he');
  });
});

describe('editing (R7, R8)', () => {
  it('inserts at the caret and replaces a selection, caret after the text', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const f = field('Alpha');
    await user.type(f, 'abc');
    fireEvent.click(toggleOf('Alpha'));
    f.setSelectionRange(1, 2);
    await user.click(key('bet'));
    expect(f.value).toBe('aבc');
    expect([f.selectionStart, f.selectionEnd]).toEqual([2, 2]);
    expect(f).toHaveFocus();
  });

  it('moves the caret even when the value does not change', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const f = field('Alpha');
    await user.type(f, 'בגד');
    fireEvent.click(toggleOf('Alpha'));
    f.setSelectionRange(0, 1);
    fireEvent.click(key('bet'));
    expect(f.value).toBe('בגד');
    expect([f.selectionStart, f.selectionEnd]).toEqual([1, 1]);
  });

  it('types space, maqaf, a point and a new line, and backspaces', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    fireEvent.click(toggleOf('Beta'));
    const f = field('Beta');
    await user.click(f);
    await user.click(key('bet'));
    await user.click(key('Niqqud'));
    await user.click(key('patah'));
    await user.click(key('maqaf'));
    await user.click(key('space'));
    await user.click(key('new line'));
    expect(f.value).toBe('בַ־ \n');
    await user.click(key('backspace'));
    await user.click(key('backspace'));
    expect(f.value).toBe('בַ־');
    expect(f.value).not.toContain('◌');
  });

  it('keeps focus in the field on mouse down and does not break the click', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    fireEvent.click(toggleOf('Alpha'));
    expect(fireEvent.mouseDown(key('bet'))).toBe(false);
    expect(fireEvent.pointerDown(key('bet'))).toBe(false);
    await user.click(key('he'));
    expect(field('Alpha').value).toBe('ה');
    expect(field('Alpha')).toHaveFocus();
  });

  it('keeps focus on the key pressed from the keyboard, even if setting the selection focuses the field', async () => {
    const user = userEvent.setup();
    const original = HTMLInputElement.prototype.setSelectionRange;
    vi.spyOn(HTMLInputElement.prototype, 'setSelectionRange').mockImplementation(function (this: HTMLInputElement, ...args) {
      original.apply(this, args);
      this.focus();
    });
    render(<Harness />);
    fireEvent.click(toggleOf('Alpha'));
    key('bet').focus();
    await user.keyboard('{Enter}');
    expect(field('Alpha').value).toBe('ב');
    expect(key('bet')).toHaveFocus();
    await user.keyboard(' ');
    expect(field('Alpha').value).toBe('בב');
    expect(key('bet')).toHaveFocus();
  });
});

describe('keyboard navigation (R9) and physical typing (R10)', () => {
  it('is one tab stop and moves with arrows, Home and End', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    fireEvent.click(toggleOf('Alpha'));
    expect(keys().filter((k) => k.tabIndex === 0)).toEqual([key('qof')]);
    key('qof').focus();
    await user.keyboard('{ArrowRight}');
    expect(key('resh')).toHaveFocus();
    expect(keys().filter((k) => k.tabIndex === 0)).toEqual([key('qof')]);
    await user.keyboard('{End}');
    expect(key('pe')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(key('qof')).toHaveFocus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(key('zayin')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(key('shin')).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(key('shin')).toHaveFocus();
  });

  it('closes on Escape and focuses the field', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    fireEvent.click(toggleOf('Alpha'));
    key('qof').focus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: 'Hebrew keyboard' })).toBeNull();
    expect(field('Alpha')).toHaveFocus();
    expect(field('Alpha')).not.toHaveAttribute('inputmode');
  });

  it('clears inputMode before the field gets focus on Escape', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    fireEvent.click(toggleOf('Alpha'));
    const f = field('Alpha');
    const seen: Array<string | null> = [];
    f.addEventListener('focus', () => seen.push(f.getAttribute('inputmode')));
    key('qof').focus();
    await user.keyboard('{Escape}');
    expect(seen).toEqual([null]);
  });

  it('keeps accessible names on the icon keys and the words on one line', () => {
    render(<Harness />);
    fireEvent.click(toggleOf('Beta'));
    expect(key('backspace').querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    // Only the hidden name: the icon has no text of its own.
    expect(key('new line').textContent).toBe('new line');
    expect(key('new line').querySelector('.visually-hidden')).not.toBeNull();
    expect(key('Niqqud').textContent).toBe('Niqqud');
    expect(key('space').textContent).toBe('space');
  });

  it('leaves physical typing alone, open or closed', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const f = field('Alpha');
    await user.type(f, 'ab');
    fireEvent.click(toggleOf('Alpha'));
    await user.type(f, 'שלום-q');
    expect(f.value).toBe('abשלום-q');
  });
});

const SEEN = [
  'click', 'contextmenu', 'mousedown', 'mouseup', 'mousemove', 'wheel', 'dblclick',
  'touchstart', 'touchend', 'touchmove', 'touchcancel', 'pointerdown', 'pointerup', 'pointermove',
];

/** Listens on `document` in the capture phase, as a usage recording does. */
function watchDocument() {
  const seen: Array<{ type: string; target: EventTarget | null }> = [];
  const on = (e: Event) => seen.push({ type: e.type, target: e.target });
  for (const type of SEEN) document.addEventListener(type, on, true);
  return {
    seen,
    stop: () => {
      for (const type of SEEN) document.removeEventListener(type, on, true);
    },
  };
}

const panelOf = () => screen.getByRole('group', { name: 'Hebrew keyboard' });

describe('what the page around the keyboard sees (privacy)', () => {
  it('does not show a tap on a key or the panel to a listener on document, and still types', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(toggleOf('Alpha'));
    const watch = watchDocument();
    await user.click(key('bet'));
    await user.click(key('Niqqud'));
    await user.dblClick(key('patah'));
    for (const type of SEEN) fireEvent(panelOf(), new MouseEvent(type, { bubbles: true, cancelable: true }));
    expect(field('Alpha').value).toBe('בַַ');
    expect(watch.seen.filter((e) => panelOf().contains(e.target as Node))).toEqual([]);
    watch.stop();
  });

  it('still shows the button beside the field, and the field itself', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const watch = watchDocument();
    await user.click(toggleOf('Alpha'));
    expect(watch.seen.some((e) => e.type === 'click' && e.target === toggleOf('Alpha'))).toBe(true);
    await user.click(field('Alpha'));
    expect(watch.seen.some((e) => e.type === 'click' && e.target === field('Alpha'))).toBe(true);
    watch.stop();
  });

  it('does not show Enter on a key as a click either', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    fireEvent.click(toggleOf('Alpha'));
    const watch = watchDocument();
    key('bet').focus();
    await user.keyboard('{Enter}');
    expect(field('Alpha').value).toBe('ב');
    expect(watch.seen.filter((e) => e.type === 'click')).toEqual([]);
    watch.stop();
  });

  it('stops nothing any more once the keyboard is closed', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    fireEvent.click(toggleOf('Alpha'));
    const panel = panelOf();
    fireEvent.click(toggleOf('Alpha'));
    const watch = watchDocument();
    fireEvent(document.body, new MouseEvent('click', { bubbles: true }));
    fireEvent.click(field('Alpha'));
    expect(watch.seen.map((e) => e.type)).toEqual(['click', 'click']);
    expect(panel.isConnected).toBe(false);
    await user.click(toggleOf('Alpha'));
    watch.stop();
  });

  it('does not stop events outside the panel while it is open, and prevents mousedown in its gaps', () => {
    render(<Harness />);
    fireEvent.click(toggleOf('Alpha'));
    const watch = watchDocument();
    fireEvent.mouseDown(field('Alpha'));
    expect(watch.seen.map((e) => e.type)).toEqual(['mousedown']);
    expect(fireEvent.mouseDown(panelOf())).toBe(false);
    expect(fireEvent.mouseDown(field('Alpha'))).toBe(true);
    watch.stop();
  });

  it('keeps wheel and touch listeners passive', () => {
    const add = vi.spyOn(window, 'addEventListener');
    render(<Harness />);
    fireEvent.click(toggleOf('Alpha'));
    const options = (type: string) => add.mock.calls.filter(([t]) => t === type).map(([, , o]) => o);
    for (const type of ['wheel', 'touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      expect(options(type)).toEqual([{ capture: true, passive: true }]);
    }
  });

  it('writes no key name into an attribute', () => {
    render(<Harness />);
    fireEvent.click(toggleOf('Beta'));
    fireEvent.click(key('Niqqud'));
    const html = panelOf().outerHTML;
    expect(html).not.toMatch(/data-|title=/);
    // Only the group itself carries a fixed aria-label.
    expect(html.match(/aria-label/g)).toHaveLength(1);
    expect(key('bet')).toHaveAccessibleName('bet');
    expect(toggleOf('Beta')).toHaveAccessibleName('Hebrew keyboard: Beta');
  });

  it('changes no attribute inside the panel for a mouse tap, an arrow key or Enter on a letter key', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    fireEvent.click(toggleOf('Alpha'));
    const changes: string[] = [];
    const observer = new MutationObserver((list) => {
      for (const m of list) if (m.type === 'attributes') changes.push(`${m.attributeName}`);
    });
    observer.observe(panelOf(), { attributes: true, subtree: true });
    await user.click(key('bet'));
    key('qof').focus();
    await user.keyboard('{ArrowRight}');
    await user.keyboard('{Enter}');
    expect(field('Alpha').value).toBe('בר');
    for (const m of observer.takeRecords()) changes.push(`${m.attributeName}`);
    expect(changes).toEqual([]);
    observer.disconnect();
  });

  it('keeps one tab stop on qof, also after an arrow key; Tab leaves and Shift+Tab stops at qof', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    fireEvent.click(toggleOf('Alpha'));
    key('qof').focus();
    await user.keyboard('{ArrowRight}{ArrowDown}');
    expect(keys().filter((k) => k.tabIndex === 0)).toEqual([key('qof')]);
    await user.tab({ shift: true });
    expect(key('qof')).toHaveFocus();
    await user.tab();
    expect(panelOf().contains(document.activeElement)).toBe(false);
  });
});

describe('the shin dot and sin dot keys', () => {
  it('show a shin, type only their point, and all fourteen faces differ', () => {
    render(<Harness />);
    fireEvent.click(toggleOf('Alpha'));
    fireEvent.click(key('Niqqud'));
    fireEvent.click(key('shin dot'));
    fireEvent.click(key('sin dot'));
    expect(field('Alpha').value).toBe('\u05C1\u05C2');
    expect(face('shin dot')).toBe('ש\u05C1');
    expect(face('sin dot')).toBe('ש\u05C2');
    const points = [...panelOf().querySelectorAll('.hk-point .he')].map((e) => e.textContent);
    expect(points).toHaveLength(14);
    expect(new Set(points).size).toBe(14);
  });
});

describe('listeners on window', () => {
  const same = (calls: unknown[][], other: unknown[][]) =>
    calls.every(([type, fn, opt]) =>
      other.some(([t, f, o]) => t === type && f === fn && Boolean(typeof o === 'object' ? (o as { capture?: boolean }).capture : o) === Boolean(typeof opt === 'object' ? (opt as { capture?: boolean }).capture : opt)),
    );
  const ours = (calls: unknown[][]) => calls.filter(([t]) => SEEN.includes(t as string));

  it('are removed when the panel closes', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    render(<Harness />);
    fireEvent.click(toggleOf('Alpha'));
    expect(ours(add.mock.calls)).toHaveLength(SEEN.length);
    fireEvent.click(toggleOf('Alpha'));
    expect(ours(remove.mock.calls)).toHaveLength(SEEN.length);
    expect(same(ours(add.mock.calls), remove.mock.calls)).toBe(true);
  });

  it('are removed when the keyboard unmounts while open', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const { unmount } = render(<Harness />);
    fireEvent.click(toggleOf('Alpha'));
    unmount();
    expect(ours(add.mock.calls)).toHaveLength(SEEN.length);
    expect(same(ours(add.mock.calls), remove.mock.calls)).toBe(true);
  });
});
