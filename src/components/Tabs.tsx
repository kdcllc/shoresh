import type { KeyboardEvent, ReactNode } from 'react';

/** WAI-ARIA tabs with automatic activation. Tab id `${idBase}-tab-${id}`, panel id `${idBase}-panel-${id}`. */
export function Tabs<T extends string>({
  label,
  idBase,
  tabs,
  active,
  onChange,
}: {
  label: string;
  idBase: string;
  tabs: ReadonlyArray<{ id: T; label: string }>;
  active: T;
  onChange: (id: T) => void;
}) {
  function select(index: number) {
    const tab = tabs[index];
    if (!tab) return;
    onChange(tab.id);
    document.getElementById(`${idBase}-tab-${tab.id}`)?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const last = tabs.length - 1;
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
        next = index >= last ? 0 : index + 1;
        break;
      case 'ArrowLeft':
        next = index <= 0 ? last : index - 1;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = last;
        break;
      default:
        return;
    }
    event.preventDefault();
    select(next);
  }

  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((tab, index) => {
        const selected = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`${idBase}-tab-${tab.id}`}
            className="tab"
            aria-selected={selected}
            aria-controls={`${idBase}-panel-${tab.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

/** Always renders its element; an inactive panel is `hidden` and renders no children. */
export function TabPanel({
  idBase,
  id,
  active,
  children,
}: {
  idBase: string;
  id: string;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <div
      role="tabpanel"
      id={`${idBase}-panel-${id}`}
      aria-labelledby={`${idBase}-tab-${id}`}
      className="tab-panel"
      hidden={!active}
    >
      {active ? children : null}
    </div>
  );
}
