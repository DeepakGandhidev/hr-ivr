/**
 * A screening score as a ring: green at or above the job's threshold, amber
 * below it. Decorative — callers put the number in text for screen readers.
 */
export default function ScoreRing({ score, ok, size = 38 }: { score: number; ok: boolean; size?: number }) {
  const r = 15.5;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, score));
  return (
    <span className={`score-ring ${ok ? "is-ok" : "is-warn"}`} aria-hidden="true" style={{ width: size, height: size }}>
      <svg viewBox="0 0 36 36" width={size} height={size}>
        <circle className="score-ring-track" cx="18" cy="18" r={r} />
        <circle className="score-ring-fill" cx="18" cy="18" r={r} strokeDasharray={`${c}`} strokeDashoffset={`${c * (1 - pct / 100)}`} />
      </svg>
      <b>{score}</b>
    </span>
  );
}
