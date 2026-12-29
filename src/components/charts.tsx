/** A ring gauge. The number is also given as text for screen readers. */
export function Ring({ value, label }: { value: number; label: string }) {
  const v = Math.min(100, Math.max(0, value))
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v)} className="relative size-24 shrink-0">
      <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden>
        <circle cx="50" cy="50" r="42" fill="none" stroke="var(--line)" strokeWidth="9" />
        <circle cx="50" cy="50" r="42" fill="none" stroke="var(--accent)" strokeWidth="9" strokeLinecap="round"
          pathLength="100" strokeDasharray={`${v} 100`} className="transition-[stroke-dasharray] duration-500" />
      </svg>
      <span className="absolute inset-0 grid place-items-center text-xl font-semibold tabular-nums">{Math.round(v)}%</span>
    </div>
  )
}

/** Recent history, scaled to `max` or to its own largest value. */
export function Spark({ values, max, className = '' }: { values: number[]; max?: number; className?: string }) {
  const top = max ?? Math.max(1, ...values)
  const points = values.map((v, i) => `${values.length > 1 ? (i / (values.length - 1)) * 100 : 100},${30 - (Math.min(v, top) / top) * 28}`)
  return (
    <svg viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden className={`h-8 w-full ${className}`}>
      {points.length > 1 && <>
        <polygon points={`0,32 ${points.join(' ')} 100,32`} fill="var(--accent)" opacity=".12" />
        <polyline points={points.join(' ')} fill="none" stroke="var(--accent)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
      </>}
    </svg>
  )
}
