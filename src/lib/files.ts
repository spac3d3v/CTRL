import type { FileItem } from './types'

export type FileSort = 'name' | 'size' | 'modified' | 'type'

const extension = (name: string) => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '')
export const isImage = (name: string) => ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'heic', 'tif', 'tiff'].includes(extension(name))
const RUNS = ['exe', 'com', 'scr', 'bat', 'cmd', 'ps1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'hta', 'msi', 'msp', 'reg',
  'lnk', 'pif', 'cpl', 'jar', 'url', 'scf', 'inf', 'msc', 'appref-ms', 'application', 'gadget', 'msix', 'appx', 'iso', 'img']
/** Mirrors the backend rule, which enforces it. */
export const runsCode = (name: string) => RUNS.includes(extension(name.replace(/[. ]+$/, '')))

/** Folders always come first. */
export function sortFiles(items: FileItem[], sort: FileSort): FileItem[] {
  const by: Record<FileSort, (a: FileItem, b: FileItem) => number> = {
    name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }),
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
