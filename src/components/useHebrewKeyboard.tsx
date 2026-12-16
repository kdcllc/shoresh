import { useCallback, useEffect, useId, useRef, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { HebrewKeyboard } from './HebrewKeyboard';
import { Icon } from './Icon';

// One keyboard is open at a time: the id of the open one lives here.
let openId: string | null = null;
const listeners = new Set<() => void>();

function setOpenId(id: string | null) {
  if (openId === id) return;
  openId = id;
  for (const l of [...listeners]) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A keyboard button and an on-screen Hebrew keyboard for one controlled text field. */
export function useHebrewKeyboard({
  fieldRef,
  value,
  onChange,
  label,
  multiline = false,
}: {
  fieldRef: RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
  value: string;
  onChange: (value: string) => void;
  label: string;
  multiline?: boolean;
}): { toggle: ReactNode; panel: ReactNode; inputMode: 'none' | undefined } {
  const id = useId();
  const panelId = `${id}-hebrew-keyboard`;
  const toggleRef = useRef<HTMLButtonElement>(null);
  const open = useSyncExternalStore(
    subscribe,
    () => openId === id,
    () => false,
  );

  // Nothing is left behind when an open keyboard unmounts.
  useEffect(
    () => () => {
      if (openId === id) setOpenId(null);
    },
    [id],
  );

  // Runs after the field has `inputMode="none"`: phones read it only when the field gets focus.
  useEffect(() => {
    if (!open) return;
    const field = fieldRef.current;
    if (!field) return;
    if (document.activeElement === field) field.blur();
    field.focus({ preventScroll: true });
  }, [open, fieldRef]);

  const close = useCallback(() => setOpenId(null), []);

  function toggleOpen() {
    if (open) {
      setOpenId(null);
      toggleRef.current?.focus({ preventScroll: true });
    } else {
      setOpenId(id);
    }
  }

  const toggle = (
    <button
      ref={toggleRef}
      type="button"
      className="quiet hk-toggle"
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      onClick={toggleOpen}
    >
      <Icon name="keyboard" />
      <span className="visually-hidden">Hebrew keyboard: {label}</span>
    </button>
  );

  const panel = open ? <HebrewKeyboard id={panelId} fieldRef={fieldRef} value={value} onChange={onChange} multiline={multiline} onClose={close} /> : null;

  return { toggle, panel, inputMode: open ? 'none' : undefined };
}
