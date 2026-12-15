// Settings > About: which version is running, and a button that asks for a newer one.

import { useEffect, useRef, useState } from 'react';
import { useToast } from '../../components/Toast';
import { appUpdater, consumeUpdated, APP_BUILD, APP_VERSION, VERSION_TEXT, type CheckResult } from '../../state/appUpdate';

const RESULT_TEXT: Record<CheckResult, string> = {
  latest: 'You have the latest version.',
  updating: 'Updating…',
  offline: 'You are offline. Connect to the internet, then check again.',
};

export function AboutSection() {
  const updater = appUpdater();
  const [result, setResult] = useState<CheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const working = useRef(false);

  async function onCheck() {
    if (working.current) return;
    working.current = true;
    setChecking(true);
    setResult(null);
    try {
      setResult(await updater.check());
    } finally {
      working.current = false;
      setChecking(false);
    }
  }

  return (
    <section className="card settings-card" aria-labelledby="settings-about">
      <h2 id="settings-about">About</h2>
      <p>{VERSION_TEXT}</p>
      {updater.supported && (
        <div className="actions">
          <button type="button" onClick={() => void onCheck()} disabled={checking}>
            Check for updates
          </button>
        </div>
      )}
      {result !== null && (
        <p className="notice" role="status">
          {RESULT_TEXT[result]}
        </p>
      )}
    </section>
  );
}

/** Renders nothing; after an update reload it shows "Updated to version X" once. Put it inside a ToastProvider. */
export function UpdatedNotice() {
  const toast = useToast();
  useEffect(() => {
    if (consumeUpdated()) toast.show(`Updated to version ${APP_VERSION} (${APP_BUILD})`);
  }, [toast]);
  return null;
}
