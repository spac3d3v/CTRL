import { describe, expect, it } from 'vitest'
import { clock, password, rank } from './tools'

describe('tools', () => {
  it('makes passwords containing every chosen set', () => {
    for (let i = 0; i < 200; i++) {
      const p = password(8, ['lower', 'upper', 'digits', 'symbols'])
      expect(p).toHaveLength(8)
      for (const set of [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/]) expect(p).toMatch(set)
    }
    expect(password(12, ['digits'])).toMatch(/^[2-9]{12}$/)
    expect(password(12, [])).toBe('')
  })
  it('formats the timer', () => {
    expect(clock(25 * 60_000)).toBe('25:00')
    expect(clock(500)).toBe('0:01')
    expect(clock(-5)).toBe('0:00')
  })
  it('ranks matches that start with the query first', () => {
    expect(rank(['Open Sound', 'Soundtrap', 'Paint'], 'sound', s => s)).toEqual(['Soundtrap', 'Open Sound'])
    expect(rank(['Visual Studio Code', 'Studio'], 'studio code', s => s)).toEqual(['Visual Studio Code'])
  })
})
