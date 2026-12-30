import type { FileItem } from './types'

export type FileSort = 'name' | 'size' | 'modified' | 'type'

const extension = (name: string) => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '')
export const isImage = (name: string) => ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'heic', 'tif', 'tiff'].includes(extension(name))
const RUNS = ['exe', 'com', 'scr', 'bat', 'cmd', 'ps1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'hta', 'msi', 'msp', 'reg',
  'lnk', 'pif', 'cpl', 'jar', 'url', 'scf', 'inf', 'msc', 'appref-ms', 'application', 'gadget', 'msix', 'appx', 'iso', 'img']
/** Mirrors the backend rule, which enforces it. */
export const runsCode = (name: string) => RUNS.includes(extension(name.replace(/[. ]+$/, '')))

// One shared collator is far faster than localeCompare on large folders.
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** Which rows of a long list need to exist on screen. */
export function visibleRange(scrollTop: number, height: number, row: number, count: number): [number, number] {
  const start = Math.max(0, Math.min(count, Math.floor(scrollTop / row) - 5))
  return [start, Math.min(count, Math.ceil((scrollTop + height) / row) + 5)]
}

/** Folders always come first. */
export function sortFiles(items: FileItem[], sort: FileSort): FileItem[] {
  const by: Record<FileSort, (a: FileItem, b: FileItem) => number> = {
    name: (a, b) => names.compare(a.name, b.name),
    size: (a, b) => b.size - a.size,
    modified: (a, b) => b.modified - a.modified,
    type: (a, b) => extension(a.name).localeCompare(extension(b.name)),
  }
  return [...items].sort((a, b) => Number(b.isDir) - Number(a.isDir) || by[sort](a, b) || by.name(a, b))
}

/** "C:\\a\\b" becomes C:\\, C:\\a and C:\\a\\b. */
export function crumbs(path: string): { label: string; path: string }[] {
  const [drive, ...rest] = path.split('\\').filter(Boolean)
  if (!drive) return []
  const out = [{ label: drive, path: `${drive}\\` }]
  rest.forEach((label, i) => out.push({ label, path: `${drive}\\${rest.slice(0, i + 1).join('\\')}` }))
  return out
}

const AUDIO = ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac']
const VIDEO = ['mp4', 'webm', 'm4v', 'mov']
export const mediaKind = (name: string) =>
  VIDEO.includes(extension(name)) ? 'video' as const : AUDIO.includes(extension(name)) ? 'audio' as const : null
export const isZip = (name: string) => extension(name) === 'zip'

/** Click, Ctrl+click and Shift+click, as in Explorer. */
export function select(order: string[], selected: Set<string>, anchor: string | undefined, target: string, ctrl: boolean, shift: boolean) {
  const a = anchor ? order.indexOf(anchor) : -1
  const b = order.indexOf(target)
  if (shift && a >= 0 && b >= 0) {
    const range = order.slice(Math.min(a, b), Math.max(a, b) + 1)
    return { selected: new Set(ctrl ? [...selected, ...range] : range), anchor }
  }
  if (ctrl) {
    const next = new Set(selected)
    if (!next.delete(target)) next.add(target)
    return { selected: next, anchor: target }
  }
  return { selected: new Set([target]), anchor: target }
}
