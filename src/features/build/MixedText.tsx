// Plain text in which every run of Hebrew letters goes through `HebrewText`, so the browser never
// reorders letters and punctuation. A comma or a Latin word ends a run: "ב, כ" is two runs.

import { HebrewText } from '../../components/HebrewText';

const HEBREW_RUN = /([֐-׿]+(?:[ ־][֐-׿]+)*)/;

export function MixedText({ text }: { text: string }) {
  return (
    <>
      {text.split(HEBREW_RUN).map((part, i) => (i % 2 === 1 ? <HebrewText key={i} text={part} /> : part))}
    </>
  );
}
