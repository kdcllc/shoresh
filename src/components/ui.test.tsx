import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from './ConfirmDialog';
import { EmptyState } from './EmptyState';
import { Icon, type IconName } from './Icon';
import { ProgressBar } from './ProgressBar';
import { TabPanel, Tabs } from './Tabs';
import { ToastProvider, useToast } from './Toast';
import { useRecount } from './useRecount';

afterEach(() => {
  vi.useRealTimers();
});

describe('Icon', () => {
  it('is a decorative inline SVG with the default size', () => {
    const { container } = render(<Icon name="words" className="x" />);
    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute('viewBox', '0 0 24 24');
    expect(svg).toHaveAttribute('stroke', 'currentColor');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg).toHaveAttribute('focusable', 'false');
    expect(svg).toHaveAttribute('width', '24');
    expect(svg).toHaveClass('x');
    expect(svg?.querySelectorAll('path').length).toBeGreaterThan(0);
  });

  it('honours size and draws every named icon', () => {
    const names: IconName[] = [
      'words', 'review', 'roots', 'stories', 'settings', 'learner', 'add', 'import',
      'search', 'check', 'close', 'chevron', 'back', 'trash', 'edit', 'external',
    ];
    for (const name of names) {
      const { container, unmount } = render(<Icon name={name} size={16} />);
      expect(container.querySelector('svg')).toHaveAttribute('height', '16');
      expect(container.querySelectorAll('path').length).toBeGreaterThan(0);
      unmount();
    }
  });
});

describe('EmptyState', () => {
  it('shows the title, and the body and actions only when given', () => {
    const { container, rerender } = render(<EmptyState title="Nothing yet" />);
    expect(screen.getByText('Nothing yet')).toHaveClass('empty-title');
    expect(container.querySelectorAll('p')).toHaveLength(1);
    expect(container.querySelector('.actions')).toBeNull();

    rerender(
      <EmptyState title="Nothing yet" actions={<button type="button">Add</button>}>
        Add a word to begin.
      </EmptyState>,
    );
    expect(screen.getByText('Add a word to begin.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
  });
});

describe('ProgressBar', () => {
  it('exposes the progressbar role with its values and scales the fill', () => {
    const { container } = render(<ProgressBar label="Review progress" value={3} max={12} />);
    const bar = screen.getByRole('progressbar', { name: 'Review progress' });
    expect(bar).toHaveAttribute('aria-valuemin', '0');
    expect(bar).toHaveAttribute('aria-valuemax', '12');
    expect(bar).toHaveAttribute('aria-valuenow', '3');
    expect((container.querySelector('.progress-fill') as HTMLElement).style.transform).toBe('scaleX(0.25)');
  });

  it('renders an empty bar, never NaN, when max is 0', () => {
    const { container } = render(<ProgressBar label="p" value={0} max={0} />);
    const bar = screen.getByRole('progressbar');
    expect(bar).toHaveAttribute('aria-valuenow', '0');
    expect(bar).toHaveAttribute('aria-valuemax', '0');
    expect((container.querySelector('.progress-fill') as HTMLElement).style.transform).toBe('scaleX(0)');
    expect(container.innerHTML).not.toContain('NaN');
  });
});

describe('Tabs', () => {
  const TABS = [
    { id: 'a', label: 'Alpha' },
    { id: 'b', label: 'Beta' },
    { id: 'c', label: 'Gamma' },
  ] as const;
  type Id = (typeof TABS)[number]['id'];

  function Harness() {
    const [active, setActive] = useState<Id>('a');
    return (
      <>
        <Tabs label="Letters" idBase="t" tabs={TABS} active={active} onChange={setActive} />
        {TABS.map((tab) => (
          <TabPanel key={tab.id} idBase="t" id={tab.id} active={active === tab.id}>
            <p>{tab.label} content</p>
          </TabPanel>
        ))}
      </>
    );
  }

  it('wires ids, selection and a single tab stop', () => {
    render(<Harness />);
    expect(screen.getByRole('tablist', { name: 'Letters' })).toBeInTheDocument();
    const alpha = screen.getByRole('tab', { name: 'Alpha' });
    const beta = screen.getByRole('tab', { name: 'Beta' });
    expect(alpha).toHaveAttribute('id', 't-tab-a');
    expect(alpha).toHaveAttribute('aria-controls', 't-panel-a');
    expect(alpha).toHaveAttribute('aria-selected', 'true');
    expect(alpha).toHaveAttribute('tabindex', '0');
    expect(beta).toHaveAttribute('aria-selected', 'false');
    expect(beta).toHaveAttribute('tabindex', '-1');
    const panel = screen.getByRole('tabpanel');
    expect(panel).toHaveAttribute('id', 't-panel-a');
    expect(panel).toHaveAttribute('aria-labelledby', 't-tab-a');
    expect(screen.getByText('Alpha content')).toBeInTheDocument();
  });

  it('keeps inactive panels in the document, hidden and empty', () => {
    const { container } = render(<Harness />);
    const hidden = container.querySelector('#t-panel-b') as HTMLElement;
    expect(hidden).toHaveAttribute('hidden');
    expect(hidden.childElementCount).toBe(0);
    expect(screen.queryByText('Beta content')).toBeNull();
  });

  it('activates on click', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('tab', { name: 'Gamma' }));
    expect(screen.getByRole('tab', { name: 'Gamma' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Gamma content')).toBeInTheDocument();
  });

  it('moves with the arrow keys, wrapping at both ends, and focuses the new tab', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    screen.getByRole('tab', { name: 'Alpha' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Beta' })).toHaveFocus();
    expect(screen.getByRole('tab', { name: 'Beta' })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'Alpha' })).toHaveFocus();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: 'Gamma' })).toHaveFocus();
    expect(screen.getByText('Gamma content')).toBeInTheDocument();
  });

  it('ignores arrow keys held with Alt, Ctrl or Meta', () => {
    render(<Harness />);
    const alpha = screen.getByRole('tab', { name: 'Alpha' });
    alpha.focus();
    for (const mod of ['altKey', 'ctrlKey', 'metaKey']) {
      const notPrevented = fireEvent.keyDown(alpha, { key: 'ArrowLeft', [mod]: true });
      expect(notPrevented).toBe(true);
    }
    expect(alpha).toHaveAttribute('aria-selected', 'true');
    expect(alpha).toHaveFocus();
  });

  it('jumps with Home and End', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    screen.getByRole('tab', { name: 'Alpha' }).focus();
    await user.keyboard('{End}');
    expect(screen.getByRole('tab', { name: 'Gamma' })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Home}');
    expect(screen.getByRole('tab', { name: 'Alpha' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Alpha' })).toHaveFocus();
  });
});

describe('ToastProvider', () => {
  function Shower({ text = 'Saved' }: { text?: string }) {
    const { show } = useToast();
    return (
      <button type="button" onClick={() => show(text)}>
        Show {text}
      </button>
    );
  }

  it('keeps a polite live region without role="status"', () => {
    const { container } = render(
      <ToastProvider>
        <p>page</p>
      </ToastProvider>,
    );
    const region = container.querySelector('.toast-region');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).not.toHaveAttribute('role');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows a message, replaces it, and hides it after 6 seconds', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Shower text="One" />
        <Shower text="Two" />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show One' }));
    expect(screen.getByText('One')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show Two' }));
    expect(screen.queryByText('One')).toBeNull();
    expect(screen.getByText('Two')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(5999);
    });
    expect(screen.getByText('Two')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Two')).toBeNull();
  });

  it('restarts the timer when a new message arrives', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Shower text="One" />
        <Shower text="Two" />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show One' }));
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Show Two' }));
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByText('Two')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(screen.queryByText('Two')).toBeNull();
  });

  it('hides a message shown in the same batch in which the previous one expires', () => {
    vi.useFakeTimers();
    let showFn: ((message: string) => void) | undefined;
    function Capture() {
      showFn = useToast().show;
      return null;
    }
    render(
      <ToastProvider>
        <Capture />
      </ToastProvider>,
    );
    act(() => showFn?.('One'));
    act(() => {
      vi.advanceTimersByTime(6000);
      showFn?.('Two');
    });
    expect(screen.getByText('Two')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.queryByText('Two')).toBeNull();
  });

  it('has a Dismiss button that hides the toast', async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <Shower />
      </ToastProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Show Saved' }));
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Saved')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
  });

  it('clears its timer on unmount', () => {
    vi.useFakeTimers();
    const { unmount } = render(
      <ToastProvider>
        <Shower />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show Saved' }));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('useToast outside a provider returns a show that does nothing', () => {
    render(<Shower />);
    expect(() => fireEvent.click(screen.getByRole('button', { name: 'Show Saved' }))).not.toThrow();
    expect(screen.queryByText('Saved')).toBeNull();
  });
});

describe('ToastProvider focus and holding', () => {
  function Shower({ text = 'Saved' }: { text?: string }) {
    const { show } = useToast();
    return (
      <button type="button" onClick={() => show(text)}>
        Show {text}
      </button>
    );
  }

  it('returns focus to the element it came from when the toast is dismissed', async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <main id="main" tabIndex={-1} />
        <Shower />
      </ToastProvider>,
    );
    const opener = screen.getByRole('button', { name: 'Show Saved' });
    await user.click(opener);
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('moves focus to #main when the element it came from is gone', () => {
    const outside = document.createElement('button');
    document.body.append(outside);
    render(
      <ToastProvider>
        <main id="main" tabIndex={-1} />
        <Shower />
      </ToastProvider>,
    );
    outside.focus();
    fireEvent.click(screen.getByRole('button', { name: 'Show Saved' }));
    const dismiss = screen.getByRole('button', { name: 'Dismiss' });
    act(() => dismiss.focus());
    outside.remove();
    fireEvent.click(dismiss);
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
    expect(document.getElementById('main')).toHaveFocus();
  });

  it('does not take focus when the toast did not hold it', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <main id="main" tabIndex={-1} />
        <Shower />
      </ToastProvider>,
    );
    const opener = screen.getByRole('button', { name: 'Show Saved' });
    opener.focus();
    fireEvent.click(opener);
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.queryByText('Saved')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('does not time out while focus is inside, and counts 6 seconds again after it leaves', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Shower />
        <button type="button">Elsewhere</button>
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show Saved' }));
    const dismiss = screen.getByRole('button', { name: 'Dismiss' });
    act(() => dismiss.focus());
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText('Saved')).toBeInTheDocument();
    act(() => dismiss.blur());
    act(() => {
      vi.advanceTimersByTime(5999);
    });
    expect(screen.getByText('Saved')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('does not time out while the pointer is inside, and counts 6 seconds again after it leaves', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Shower />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show Saved' }));
    const toast = screen.getByText('Saved').parentElement as HTMLElement;
    fireEvent.pointerEnter(toast);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText('Saved')).toBeInTheDocument();
    fireEvent.pointerLeave(toast);
    act(() => {
      vi.advanceTimersByTime(5999);
    });
    expect(screen.getByText('Saved')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('keeps focus in the toast when a new message replaces the old one', () => {
    render(
      <ToastProvider>
        <Shower text="One" />
        <Shower text="Two" />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show One' }));
    const dismiss = screen.getByRole('button', { name: 'Dismiss' });
    act(() => dismiss.focus());
    fireEvent.click(screen.getByRole('button', { name: 'Show Two' }));
    expect(screen.getByText('Two')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dismiss' })).toHaveFocus();
  });

  it('leaves nothing behind when a toast is dismissed with the pointer in it', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Shower text="One" />
        <Shower text="Two" />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show One' }));
    fireEvent.pointerEnter(screen.getByText('One').parentElement as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('One')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show Two' }));
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.queryByText('Two')).toBeNull();
  });

  it('waits until both focus and the pointer have left', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Shower />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show Saved' }));
    const toast = screen.getByText('Saved').parentElement as HTMLElement;
    const dismiss = screen.getByRole('button', { name: 'Dismiss' });
    act(() => dismiss.focus());
    fireEvent.pointerEnter(toast);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    fireEvent.pointerLeave(toast); // focus is still inside
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText('Saved')).toBeInTheDocument();
    fireEvent.pointerEnter(toast);
    act(() => dismiss.blur()); // the pointer is still inside
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText('Saved')).toBeInTheDocument();
    fireEvent.pointerLeave(toast);
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('does not scroll the page when it gives focus back', () => {
    render(
      <ToastProvider>
        <Shower />
      </ToastProvider>,
    );
    const opener = screen.getByRole('button', { name: 'Show Saved' });
    opener.focus();
    fireEvent.click(opener);
    const dismiss = screen.getByRole('button', { name: 'Dismiss' });
    act(() => dismiss.focus());
    const focus = vi.spyOn(opener, 'focus');
    fireEvent.click(dismiss);
    expect(opener).toHaveFocus();
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('adds a new node for every message, so the same text twice is announced twice', () => {
    render(
      <ToastProvider>
        <Shower />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show Saved' }));
    const first = screen.getByText('Saved');
    fireEvent.click(screen.getByRole('button', { name: 'Show Saved' }));
    expect(first).not.toBeInTheDocument();
    expect(screen.getByText('Saved')).toBeInTheDocument();
  });

  it('keeps focus in the toast when the focused link of the old message is replaced', () => {
    vi.useFakeTimers();
    function Linked() {
      const { show } = useToast();
      return (
        <button type="button" onClick={() => show(<a href="#word">Open the word</a>)}>
          Show link
        </button>
      );
    }
    render(
      <ToastProvider>
        <Linked />
        <Shower />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show link' }));
    act(() => screen.getByRole('link', { name: 'Open the word' }).focus());
    fireEvent.click(screen.getByRole('button', { name: 'Show Saved' }));
    const dismiss = screen.getByRole('button', { name: 'Dismiss' });
    expect(dismiss).toHaveFocus();
    act(() => dismiss.blur());
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('stays, and remembers where focus came from, while the learner is in another window', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <main id="main" tabIndex={-1} />
        <Shower />
      </ToastProvider>,
    );
    const opener = screen.getByRole('button', { name: 'Show Saved' });
    opener.focus();
    fireEvent.click(opener);
    const dismiss = screen.getByRole('button', { name: 'Dismiss' });
    act(() => dismiss.focus());
    // Leaving the window: the browser sends focusout but the element stays document.activeElement.
    fireEvent.focusOut(dismiss, { relatedTarget: null });
    expect(dismiss).toHaveFocus();
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText('Saved')).toBeInTheDocument();
    fireEvent.focusIn(dismiss, { relatedTarget: null });
    fireEvent.click(dismiss);
    expect(opener).toHaveFocus();
  });
});

describe('useRecount', () => {
  function setVisibility(state: 'visible' | 'hidden') {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
    document.dispatchEvent(new Event('visibilitychange'));
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('starts at 0 and rises every 60 seconds while visible', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useRecount());
    expect(result.current).toBe(0);
    act(() => {
      vi.advanceTimersByTime(59_999);
    });
    expect(result.current).toBe(0);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current).toBe(1);
    act(() => {
      vi.advanceTimersByTime(120_000);
    });
    expect(result.current).toBe(3);
  });

  it('does not count while hidden and rises by one when the page is visible again', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useRecount());
    act(() => setVisibility('hidden'));
    expect(result.current).toBe(0);
    act(() => {
      vi.advanceTimersByTime(600_000);
    });
    expect(result.current).toBe(0);
    act(() => setVisibility('visible'));
    expect(result.current).toBe(1);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current).toBe(2);
  });

  it('does not count when it starts while the page is hidden', () => {
    vi.useFakeTimers();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const { result } = renderHook(() => useRecount());
    expect(vi.getTimerCount()).toBe(0);
    act(() => {
      vi.advanceTimersByTime(300_000);
    });
    expect(result.current).toBe(0);
  });

  it('removes its listener and timer on unmount', () => {
    vi.useFakeTimers();
    const remove = vi.spyOn(document, 'removeEventListener');
    const { unmount } = renderHook(() => useRecount());
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(remove).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
  });
});

describe('ConfirmDialog', () => {
  function setup(props: Partial<Parameters<typeof ConfirmDialog>[0]> = {}) {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const ui = (open: boolean) => (
      <>
        <button type="button">Opener</button>
        <ConfirmDialog
          open={open}
          title="Delete word?"
          confirmLabel="Delete"
          onConfirm={onConfirm}
          onCancel={onCancel}
          {...props}
        >
          This cannot be undone.
        </ConfirmDialog>
      </>
    );
    return { onConfirm, onCancel, ui };
  }

  it('renders nothing while closed', () => {
    const { ui } = setup();
    render(ui(false));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('has no description when it has no body', () => {
    render(
      <ConfirmDialog open title="Delete word?" confirmLabel="Delete" onConfirm={vi.fn()} onCancel={vi.fn()}>
        {null}
      </ConfirmDialog>,
    );
    expect(screen.getByRole('dialog')).not.toHaveAttribute('aria-describedby');
  });

  it('is a dialog named by its title and described by its body', () => {
    const { ui } = setup();
    render(ui(true));
    const dialog = screen.getByRole('dialog', { name: 'Delete word?' });
    expect(dialog.tagName).toBe('DIALOG');
    expect(dialog).toHaveClass('dialog');
    expect(dialog).toHaveAccessibleDescription('This cannot be undone.');
    expect(screen.getByRole('button', { name: 'Delete' })).toHaveClass('danger');
  });

  it('uses showModal when the browser has it', () => {
    const showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    });
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { value: showModal, configurable: true });
    try {
      const { ui } = setup();
      render(ui(true));
      expect(showModal).toHaveBeenCalledTimes(1);
    } finally {
      delete (HTMLDialogElement.prototype as { showModal?: unknown }).showModal;
    }
  });

  it('puts focus on Cancel and returns it to the opener on close', async () => {
    const user = userEvent.setup();
    const { ui } = setup();
    const { rerender } = render(ui(false));
    await user.click(screen.getByRole('button', { name: 'Opener' }));
    rerender(ui(true));
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    rerender(ui(false));
    expect(screen.getByRole('button', { name: 'Opener' })).toHaveFocus();
  });

  it('does not return focus to an element that left the document', () => {
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    const { ui } = setup();
    const { rerender } = render(ui(true));
    outside.remove();
    const focus = vi.spyOn(outside, 'focus');
    rerender(ui(false));
    expect(focus).not.toHaveBeenCalled();
  });

  it('returns focus to the opener under StrictMode when the dialog mounts already open', async () => {
    const user = userEvent.setup();
    const proto = HTMLDialogElement.prototype as unknown as Record<string, unknown>;
    Object.defineProperty(proto, 'showModal', {
      value: function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
      },
      configurable: true,
    });
    Object.defineProperty(proto, 'close', {
      value: function (this: HTMLDialogElement) {
        this.removeAttribute('open');
      },
      configurable: true,
    });
    try {
      function Host() {
        const [open, setOpen] = useState(false);
        return (
          <>
            <button type="button" onClick={() => setOpen(true)}>
              Opener
            </button>
            {open ? (
              <ConfirmDialog
                open
                title="Delete word?"
                confirmLabel="Delete"
                onConfirm={() => setOpen(false)}
                onCancel={() => setOpen(false)}
              />
            ) : null}
          </>
        );
      }
      render(
        <StrictMode>
          <Host />
        </StrictMode>,
      );
      const opener = screen.getByRole('button', { name: 'Opener' });
      // A browser refuses focus() while a modal dialog is open (the rest of the page is inert).
      const realFocus = opener.focus.bind(opener);
      opener.focus = () => {
        if (!document.querySelector('dialog[open]')) realFocus();
      };
      await user.click(opener);
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(opener).toHaveFocus();
    } finally {
      delete proto.showModal;
      delete proto.close;
    }
  });

  it('uses a custom cancel label and plain styling with danger={false}', () => {
    const { ui } = setup({ danger: false, cancelLabel: 'Keep' });
    render(ui(true));
    expect(screen.getByRole('button', { name: 'Keep' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete' })).not.toHaveClass('danger');
  });

  it('calls onConfirm and onCancel from its buttons', async () => {
    const user = userEvent.setup();
    const { ui, onConfirm, onCancel } = setup();
    render(ui(true));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('calls onCancel once on Escape (keydown)', async () => {
    const user = userEvent.setup();
    const { ui, onCancel } = setup();
    render(ui(true));
    await user.keyboard('{Escape}');
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('calls onCancel once for the cancel event, even when a keydown precedes it', () => {
    const { ui, onCancel } = setup();
    render(ui(true));
    const dialog = screen.getByRole('dialog');
    const cancel = new Event('cancel', { cancelable: true });
    fireEvent.keyDown(dialog, { key: 'Escape' });
    fireEvent(dialog, cancel);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(cancel.defaultPrevented).toBe(true);
  });

  it('calls onCancel for a lone cancel event', () => {
    const { ui, onCancel } = setup();
    render(ui(true));
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
