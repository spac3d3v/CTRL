import { useEffect, useState } from 'react'

// Lives outside React so the countdown carries on while other pages are shown.
let endsAt = 0
let timeout: number | undefined
const listeners = new Set<() => void>()
const changed = () => listeners.forEach(f => f())
let onDone: () => void = () => {}

export const focusTimer = {
  start(minutes: number) {
    window.clearTimeout(timeout)
    endsAt = Date.now() + minutes * 60_000
    timeout = window.setTimeout(() => { endsAt = 0; changed(); onDone() }, minutes * 60_000)
    changed()
  },
  stop() { window.clearTimeout(timeout); endsAt = 0; changed() },
  whenDone(f: () => void) { onDone = f },
}

/** Milliseconds left, or 0 when no timer is running. */
export function useTimer(): number {
  const [, tick] = useState(0)
  useEffect(() => {
    const update = () => tick(n => n + 1)
    listeners.add(update)
    const every = window.setInterval(() => { if (endsAt) update() }, 500)
    return () => { listeners.delete(update); window.clearInterval(every) }
  }, [])
  return endsAt ? Math.max(0, endsAt - Date.now()) : 0
}
