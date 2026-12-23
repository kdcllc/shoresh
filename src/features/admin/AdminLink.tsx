// The Admin card of Settings. It shows only to an admin: the API says who is one, and anything but a
// clear "yes" (still asking, no, an error) shows nothing.

import { useEffect, useState } from 'react';
import { adminApi } from '../../data/adminApi';
import { useAccount } from '../../state/AccountState';

export function AdminLink() {
  const { mode, account } = useAccount();
  const accountId = account?.accountId ?? null;
  const asking = mode === 'required' && accountId !== null;
  const [admin, setAdmin] = useState<string | null>(null);

  useEffect(() => {
    if (!asking) return undefined;
    let current = true;
    adminApi.access().then(
      (answer) => current && setAdmin(answer.admin === true ? accountId : null),
      () => current && setAdmin(null),
    );
    return () => {
      current = false;
    };
  }, [asking, accountId]);

  // The answer belongs to the account that was asked about: another sign-in shows nothing until it answers.
  if (!asking || admin !== accountId) return null;

  return (
    <section className="card settings-card" aria-labelledby="settings-admin">
      <h2 id="settings-admin">Admin</h2>
      <p>You can see who has an account and how much they use Shoresh.</p>
      <div className="actions">
        {/* A plain link, so it loads the page afresh: a page where Microsoft Clarity already runs never shows admin data. */}
        <a className="button" href="/admin">
          See accounts
        </a>
      </div>
    </section>
  );
}
