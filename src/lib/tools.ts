const SETS = {
  lower: 'abcdefghijkmnopqrstuvwxyz', upper: 'ABCDEFGHJKLMNPQRSTUVWXYZ',
  digits: '23456789', symbols: '!@#$%^&*-_=+?',
}
export type CharSet = keyof typeof SETS

/** Unbiased random number below `n`, from the system's secure generator. */
function below(n: number): number {
  const limit = Math.floor(0x1_0000_0000 / n) * n
  const buffer = new Uint32Array(1)
  do crypto.getRandomValues(buffer)
  while (buffer[0] >= limit)
  return buffer[0] % n
}

/** At least one character from every chosen set. Look-alike characters are left out. */
export function password(length: number, sets: CharSet[]): string {
  if (!sets.length || length < sets.length || length > 128) return ''
  const pool = sets.map(s => SETS[s]).join('')
  const chars = sets.map(s => SETS[s][below(SETS[s].length)])
  while (chars.length < length) chars.push(pool[below(pool.length)])
  for (let i = chars.length - 1; i > 0; i--) {
    const j = below(i + 1)
    ;[chars[i], chars[j]] = [chars[j], chars[i]]
  }
  return chars.join('')
}

export const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Matches every typed word; names that start with the query come first. */
export function rank<T>(items: T[], query: string, name: (item: T) => string): T[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return items
  const score = (text: string) => (text.startsWith(words[0]) ? 0 : text.includes(` ${words[0]}`) ? 1 : 2)
  return items
    .map(item => ({ item, text: name(item).toLowerCase() }))
    .filter(x => words.every(w => x.text.includes(w)))
    .sort((a, b) => score(a.text) - score(b.text) || a.text.length - b.text.length)
    .map(x => x.item)
}
