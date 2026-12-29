import { describe, expect, it } from 'vitest'
import { bytes, duration, percent, search, toggle } from './format'

describe('format', () => {
  it('formats sizes and durations', () => {
    expect(bytes(0)).toBe('0 B')
    expect(bytes(1536)).toBe('1.5 KB')
    expect(bytes(16 * 1024 ** 3)).toBe('16.0 GB')
    expect(duration(59)).toBe('0m')
    expect(duration(3 * 86400 + 7200)).toBe('3d 2h')
  })
  it('never divides by zero', () => expect(percent(5, 0)).toBe(0))
  it('searches without case sensitivity and toggles membership', () => {
    expect(search(['Notepad', 'Paint'], ' pad ', s => s)).toEqual(['Notepad'])
    expect(toggle(toggle([], 'a'), 'a')).toEqual([])
  })
})
