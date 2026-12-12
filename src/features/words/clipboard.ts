// Clipboard helpers for the import screen. A table copied from a browser page (such as
// a Pealim dictionary table) arrives as HTML; this turns it into tab-separated text
// that the import parser reads as a table.

/** Collapses every whitespace run (newlines and tabs included) to one space, then trims. */
function cellText(cell: Element): string {
  return (cell.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Converts the first `<table>` in `html` to tab-separated text: one line per row,
 * each row's `th` and `td` cells joined by a tab. Returns null when `html` has no table.
 */
export function htmlTableToTsv(html: string): string | null {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const table = doc.querySelector('table');
  if (!table) return null;
  return Array.from(table.querySelectorAll('tr'))
    .map((tr) => Array.from(tr.querySelectorAll('th, td')).map(cellText).join('\t'))
    .join('\n');
}
