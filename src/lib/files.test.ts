import { describe, expect, it } from 'vitest'
import { crumbs, isImage, mediaKind, runsCode, select, sortFiles, visibleRange } from './files'

const file = (name: string, size = 1, isDir = false) => ({ name, size, isDir, path: name, modified: 0, hidden: false })

describe('files', () => {
  it('builds breadcrumbs', () => {
    expect(crumbs('C:\\Users\\me').map(c => c.path)).toEqual(['C:\\', 'C:\\Users', 'C:\\Users\\me'])
    expect(crumbs('C:\\')).toHaveLength(1)
  })
  it('keeps folders first and sorts numbers naturally', () => {
    const names = sortFiles([file('a10'), file('a2'), file('z', 0, true)], 'name').map(f => f.name)
    expect(names).toEqual(['z', 'a2', 'a10'])
  })
  it('renders only the rows near the view', () => {
    expect(visibleRange(0, 360, 36, 50000)).toEqual([0, 15])
    expect(visibleRange(36000, 360, 36, 50000)).toEqual([995, 1015])
    expect(visibleRange(99999, 360, 36, 3)).toEqual([3, 3])
  })
  it('selects like Explorer', () => {
    const order = ['a', 'b', 'c', 'd']
    const one = select(order, new Set(), undefined, 'b', false, false)
    expect([...select(order, one.selected, one.anchor, 'd', false, true).selected]).toEqual(['b', 'c', 'd'])
    expect([...select(order, one.selected, one.anchor, 'd', true, false).selected]).toEqual(['b', 'd'])
    expect([...select(order, one.selected, one.anchor, 'b', true, false).selected]).toEqual([])
    expect(mediaKind('A.MP4')).toBe('video')
    expect(mediaKind('a.txt')).toBeNull()
  })
  it('recognises images and runnable files', () => {
    expect(isImage('A.JPG')).toBe(true)
    expect(runsCode('x.pdf.exe ')).toBe(true)
    expect(runsCode('x.pdf')).toBe(false)
  })
})
