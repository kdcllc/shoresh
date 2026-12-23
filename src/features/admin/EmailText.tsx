// An email address with the places a line may break: after "@" and after each ".", "-" and "_".
// <wbr> adds no character, so the text, the accessible name and a copy stay the exact address.

import { Fragment } from 'react';

/** After one of the four marks. A split never cuts at the very end, so a last mark gets no break. */
const BREAKS = /(?<=[@._-])/;

export function EmailText({ email }: { email: string }) {
  // One element: a flex parent (the list's link) would otherwise lay each part out as its own item.
  return (
    <span>
      {email.split(BREAKS).map((part, i) => (
        <Fragment key={i}>
          {i > 0 ? <wbr /> : null}
          {part}
        </Fragment>
      ))}
    </span>
  );
}
