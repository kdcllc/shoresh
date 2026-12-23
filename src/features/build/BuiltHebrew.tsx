// A built word on screen. With niqqud shown it is the pointed word; with niqqud hidden it is the
// everyday spelling (דיבור), not the pointed letters without their signs (דבור).

import { HebrewText } from '../../components/HebrewText';
import { stripNiqqud } from '../../domain/hebrew';
import { useAppState } from '../../state/AppState';

export function BuiltHebrew({ text, plain, className }: { text: string; plain: string; className?: string }) {
  const { showNiqqud } = useAppState();
  return <HebrewText text={showNiqqud ? text : plain} {...(className ? { className } : {})} />;
}

/** The everyday spelling under a pointed word, only when it has other letters than the pointed word. */
export function PlainLine({ text, plain }: { text: string; plain: string }) {
  const { showNiqqud } = useAppState();
  if (!showNiqqud || plain === stripNiqqud(text)) return null;
  return (
    <span className="plain-line">
      <span className="visually-hidden">Without niqqud: </span>
      <HebrewText text={plain} />
    </span>
  );
}
