import type { ReactNode } from 'react';

/** A friendly "nothing here yet" block: a title, an optional body and optional actions. */
export function EmptyState({
  title,
  children,
  actions,
}: {
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <p className="empty-title">{title}</p>
      {children === undefined || children === null || children === false ? null : <div>{children}</div>}
      {actions === undefined || actions === null ? null : <div className="actions">{actions}</div>}
    </div>
  );
}
