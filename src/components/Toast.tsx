import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Icon } from './Icon';

const TOAST_MS = 6000;

interface ToastApi {
  show: (message: ReactNode) => void;
}

const ToastContext = createContext<ToastApi>({ show: () => undefined });

/**
 * One persistent polite live region (no role="status": other tests look up a single status).
 * `show` replaces the current message; it hides itself after 6 seconds.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ id: number; message: ReactNode } | null>(null);

  const show = useCallback((message: ReactNode) => {
    setToast((current) => ({ id: (current?.id ?? 0) + 1, message }));
  }, []);

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const api = useMemo(() => ({ show }), [show]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-region" aria-live="polite">
        {toast ? (
          <div className="toast" key={toast.id}>
            <span>{toast.message}</span>
            <button type="button" className="quiet" aria-label="Dismiss" onClick={() => setToast(null)}>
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
