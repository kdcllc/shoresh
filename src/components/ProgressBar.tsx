/** A read-only progress bar; `max` of 0 renders an empty bar. */
export function ProgressBar({ label, value, max }: { label: string; value: number; max: number }) {
  const safeMax = max > 0 && Number.isFinite(max) ? max : 0;
  const now = safeMax === 0 || !Number.isFinite(value) ? 0 : Math.min(Math.max(value, 0), safeMax);
  const ratio = safeMax === 0 ? 0 : now / safeMax;
  return (
    <div
      className="progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={now}
    >
      <div className="progress-fill" style={{ transform: `scaleX(${ratio})` }} />
    </div>
  );
}
