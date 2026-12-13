import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { useBlocker } from 'react-router-dom';
import { ConfirmDialog } from './ConfirmDialog';

/**
 * While `dirty`, blocks navigation to another pathname behind a "Leave without saving?" box
 * and warns before the tab closes. Render `guard` in the page. Call `allowNext()` only
 * directly before a navigate() to another pathname (for example after saving).
 */
export function useUnsavedGuard(dirty: boolean): { guard: ReactNode; allowNext: () => void } {
  const allow = useRef(false);

  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (allow.current) {
      allow.current = false;
      return false;
    }
    return dirty && currentLocation.pathname !== nextLocation.pathname;
  });

  useEffect(() => {
    if (!dirty) return undefined;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const allowNext = useCallback(() => {
    allow.current = true;
  }, []);

  const guard = (
    <ConfirmDialog
      open={blocker.state === 'blocked'}
      title="Leave without saving?"
      confirmLabel="Leave"
      cancelLabel="Stay"
      onConfirm={() => blocker.proceed?.()}
      onCancel={() => blocker.reset?.()}
    >
      Your changes have not been saved.
    </ConfirmDialog>
  );

  return { guard, allowNext };
}
