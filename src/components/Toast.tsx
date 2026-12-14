import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from './Icon';

const TOAST_MS = 6000;

interface ToastApi {
  show: (message: ReactNode) => void;
}

const ToastContext = createContext<ToastApi>({ show: () => undefined });

/**
 * One persistent polite live region (no role="status": other tests look up a single status).
 * `show` replaces the current message; it hides itself after 6 seconds, counted only while neither
 * focus nor the pointer is inside it. Dismissing a toast that holds focus returns focus to where
 * it came from (or to `#main`).
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ id: number; message: ReactNode } | null>(null);

  const show = useCallback((message: ReactNode) => {
    setToast((current) => ({ id: (current?.id ?? 0) + 1, message }));
  }, []);

  const toastRef = useRef<HTMLDivElement>(null);
  const dismissRef = useRef<HTMLButtonElement>(null);
  const pointerIn = useRef(false);
  const focusIn = useRef(false);
  const cameFrom = useRef<HTMLElement | null>(null);
  const [hold, setHold] = useState(false);

  const updateHold = () => setHold(pointerIn.current || focusIn.current);

  const close = useCallback(() => {
    const el = toastRef.current;
    if (el && el.contains(document.activeElement)) {
      const back = cameFrom.current;
      const target = back && back.isConnected ? back : document.getElementById('main');
      target?.focus({ preventScroll: true });
    }
    // React sends no leave event for an element that is removed: forget both here.
    pointerIn.current = false;
    focusIn.current = false;
    cameFrom.current = null;
    setHold(false);
    setToast(null);
  }, []);

  useEffect(() => {
    if (toast === null || hold) return undefined;
    const timer = window.setTimeout(close, TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast, hold, close]);

  // A new message replaces the old one's elements: if one of them had focus, keep it in the toast.
  useLayoutEffect(() => {
    if (focusIn.current && !toastRef.current?.contains(document.activeElement)) {
      dismissRef.current?.focus({ preventScroll: true });
    }
  }, [toast]);

  const api = useMemo(() => ({ show }), [show]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-region" aria-live="polite">
        {toast ? (
          <div
            className="toast"
            ref={toastRef}
            onPointerEnter={() => {
              pointerIn.current = true;
              updateHold();
            }}
            onPointerLeave={() => {
              pointerIn.current = false;
              updateHold();
            }}
            onFocus={(event) => {
              if (!focusIn.current) {
                const from = event.relatedTarget;
                cameFrom.current = from instanceof HTMLElement && !event.currentTarget.contains(from) ? from : null;
              }
              focusIn.current = true;
              updateHold();
            }}
            onBlur={(event) => {
              if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
              // The window lost focus, not the toast: the same element gets it back.
              if (event.currentTarget.contains(document.activeElement)) return;
              focusIn.current = false;
              updateHold();
            }}
          >
            {/* The key makes each message a new node, so a screen reader reads all of it, also the same text twice. */}
            <span key={toast.id}>{toast.message}</span>
            <button type="button" ref={dismissRef} className="quiet" aria-label="Dismiss" onClick={close}>
              <Icon name="close" size={18} />
            </button>
          </div>
        ) : null}
      </div>
    </ToastContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useToast(): ToastApi {
  return useContext(ToastContext);
}
