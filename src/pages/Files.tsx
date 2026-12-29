import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowUp, File, Folder, HardDrive, RefreshCw } from 'lucide-react'
import { api } from '../lib/api'
import { bytes } from '../lib/format'
import { crumbs, isImage, runsCode, sortFiles, visibleRange, type FileSort } from '../lib/files'
import { useLoad } from '../lib/hooks'
import { useStore } from '../lib/store'
import type { FileItem, Listing } from '../lib/types'
import { Thumb } from '../components/Thumb'
import { QuickLook } from '../components/QuickLook'
import { Button, Card, State, inputClass } from '../components/ui'

/** Folders already visited open instantly, then refresh behind the scenes. */
const seen = new Map<string, Listing>()

export default function Files() {
  const { run, confirm } = useStore()
  const places = useLoad(api.duplicateFolders)
  const disks = useLoad(api.disks)
  const [path, setPath] = useState('')
  const [listing, setListing] = useState<Listing>()
  const [found, setFound] = useState<Listing>()
  const [error, setError] = useState<string>()
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<FileSort>('name')
  const [hidden, setHidden] = useState(false)
  const [selected, setSelected] = useState<FileItem>()
  const [looking, setLooking] = useState(false)
  const [searching, setSearching] = useState(false)
  const [scroll, setScroll] = useState(0)
  const [height, setHeight] = useState(400)
  const [back, setBack] = useState<string[]>([])
  const request = useRef(0)
  const list = useRef<HTMLDivElement>(null)

  // The list is inert while the preview is open, so focus it once the preview has gone.
  const wasLooking = useRef(false)
  useEffect(() => {
    if (wasLooking.current && !looking) list.current?.focus({ preventScroll: true })
    wasLooking.current = looking
  }, [looking])

  const top = () => { setScroll(0); list.current?.scrollTo(0, 0) }
  const go = async (target: string, remember = true) => {
    const id = ++request.current
    if (searching) void api.cancelSearch()
    if (remember && path && path !== target) setBack(b => [...b.slice(-49), path])
    if (target !== path) { setSelected(undefined); setQuery(''); top() }
    setPath(target); setListing(seen.get(target)); setFound(undefined); setError(undefined); setSearching(false)
    try {
      const result = await api.listDir(target)
      if (seen.size >= 40) seen.delete(seen.keys().next().value!)
      seen.set(target, result)
      if (id === request.current) setListing(result)
    } catch (e) {
      seen.delete(target)
      if (id === request.current) { setListing(undefined); setError(String(e)) }
    }
  }
  const goBack = () => {
    const previous = back[back.length - 1]
    if (!previous) return
    setBack(back.slice(0, -1))
    void go(previous, false)
  }

  // Start in the first of the user's folders, and stop any search on leaving.
  useEffect(() => {
    if (!path && places.data?.[0]) void go(places.data[0].path)
  }, [places.data])
  useEffect(() => () => { void api.cancelSearch() }, [])
  useEffect(() => {
    if (!list.current) return
    const watch = new ResizeObserver(([e]) => setHeight(e.contentRect.height))
    watch.observe(list.current)
    return () => watch.disconnect()
  }, [])

  const search = async () => {
    if (!query.trim() || searching) return
    const id = ++request.current
    setSearching(true); setSelected(undefined); top()
    await run(async () => {
      const result = await api.searchFiles(path, query)
      if (id === request.current) setFound(result)
    })
    if (id === request.current) setSearching(false)
  }

  const open = async (item: FileItem) => {
    if (item.isDir) return void go(item.path)
    const risky = runsCode(item.name)
    if (risky && !(await confirm('Run this file?', `${item.path}\n\nOpening it can run code on this PC. Only continue if you trust it.`, 'Open'))) return
    await run(() => api.openFile(item.path, risky))
  }
  const recycle = async (item: FileItem) => {
    if (!(await confirm('Move to the Recycle Bin?', item.path, 'Move to Recycle Bin'))) return
    if (await run(() => api.recycleFile(item.path), `Recycled ${item.name}`)) await go(path)
  }

  // Typing filters this folder at once; Enter searches the folders inside it too.
  const source = found ?? listing
  const needle = query.trim().toLowerCase()
  const items = useMemo(() => sortFiles(
    (source?.items ?? []).filter(i => (hidden || !i.hidden) && (!!found || i.name.toLowerCase().includes(needle))), sort),
    [source, found, hidden, needle, sort])
  const trail = crumbs(path)
  const icon = (i: FileItem) => (i.isDir ? <Folder size={18} className="text-accent" /> : <File size={18} className="text-muted" />)

  const rowHeight = found ? 48 : 36
  const [first, last] = visibleRange(scroll, height, rowHeight, items.length)
  const index = selected ? items.findIndex(i => i.path === selected.path) : -1
  const current = index >= 0 ? items[index] : undefined

  const select = (to: number) => {
    const next = Math.max(0, Math.min(items.length - 1, to))
    if (!items[next]) return
    setSelected(items[next])
    const box = list.current
    if (!box) return
    if (next * rowHeight < box.scrollTop) box.scrollTop = next * rowHeight
    else if ((next + 1) * rowHeight > box.scrollTop + box.clientHeight) box.scrollTop = (next + 1) * rowHeight - box.clientHeight
  }
  const keys = (e: React.KeyboardEvent) => {
    const page = Math.floor(height / rowHeight)
    if (e.key === 'ArrowDown') select(index + 1)
    else if (e.key === 'ArrowUp') select(index < 0 ? 0 : index - 1)
    else if (e.key === 'PageDown') select(index + page)
    else if (e.key === 'PageUp') select(index - page)
    else if (e.key === 'Home') select(0)
    else if (e.key === 'End') select(items.length - 1)
    else if (e.key === ' ' && current) setLooking(true)
    else if (e.key === 'Enter' && current) void open(current)
    else if (e.key === 'Backspace') goBack()
    else if (e.key === 'Delete' && current && !current.isDir) void recycle(current)
    else return
    e.preventDefault()
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-1">
        <Button variant="ghost" aria-label="Back" disabled={!back.length} onClick={goBack}><ArrowLeft size={15} /></Button>
        <Button variant="ghost" aria-label="Up one folder" disabled={trail.length < 2} onClick={() => go(trail[trail.length - 2].path)}><ArrowUp size={15} /></Button>
        <Button variant="ghost" aria-label="Refresh" disabled={!path} onClick={() => go(path)}><RefreshCw size={14} /></Button>
        <nav aria-label="Folder path" className="flex flex-wrap items-center">
          {trail.map(c => <Button key={c.path} variant="ghost" onClick={() => go(c.path)}>{c.label}</Button>)}
        </nav>
      </div>
      <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); void search() }}>
        <input className={`${inputClass} min-w-0 flex-1`} aria-label="Filter or search" placeholder="Type to filter. Press Enter to search inside folders."
          value={query} onChange={e => { setQuery(e.target.value); setFound(undefined); top() }} />
        {searching && <Button onClick={() => run(api.cancelSearch)}>Stop</Button>}
        <select className={inputClass} aria-label="Sort by" value={sort} onChange={e => setSort(e.target.value as FileSort)}>
          <option value="name">Name</option><option value="modified">Newest</option><option value="size">Largest</option><option value="type">Type</option>
        </select>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={hidden} onChange={e => setHidden(e.target.checked)} />Hidden</label>
      </form>

      <div className="flex items-start gap-3">
        <nav aria-label="Places" className="flex w-32 shrink-0 flex-col items-stretch gap-0.5">
          {places.data?.map(p => (
            <Button key={p.path} variant="ghost" className={`justify-start! ${path === p.path ? 'bg-hover text-text' : ''}`} onClick={() => go(p.path)}>
              <Folder size={14} aria-hidden />{p.name}
            </Button>
          ))}
          {disks.data?.map(d => (
            <Button key={d.mount} variant="ghost" className="justify-start!" onClick={() => go(d.mount)}><HardDrive size={14} aria-hidden />{d.mount}</Button>
          ))}
        </nav>
        <Card className="min-w-0 flex-1 p-2!">
          <div ref={list} tabIndex={0} role="listbox" aria-label="Files" onKeyDown={keys}
            aria-activedescendant={current && index >= first && index < last ? `file-${index}` : undefined}
            onScroll={e => setScroll(e.currentTarget.scrollTop)}
            className="h-[calc(100vh-19rem)] min-h-60 overflow-y-auto">
            <State loading={!!path && !listing && !error} error={error}
              empty={!!source && !items.length && (needle ? 'No matches.' : 'This folder is empty.')}>
              <div className="relative" style={{ height: items.length * rowHeight }}>
                {items.slice(first, last).map((i, n) => (
                  <div key={i.path} id={`file-${first + n}`} role="option" aria-selected={current?.path === i.path}
                    onClick={() => { setSelected(i); list.current?.focus() }} onDoubleClick={() => void open(i)}
                    style={{ top: (first + n) * rowHeight, height: rowHeight }}
                    className={`absolute inset-x-0 flex cursor-default items-center gap-3 rounded-md px-2 ${current?.path === i.path ? 'bg-strong text-white' : 'hover:bg-hover'}`}>
                    {isImage(i.name) && !i.isDir
                      ? <Thumb id={`t:${i.modified}:${i.path}`} load={() => api.thumbnail(i.path, i.modified, false)} fallback={icon(i)} className="size-7 rounded" />
                      : <span className="grid size-7 shrink-0 place-items-center">{icon(i)}</span>}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{i.name}</span>
                      {found && <span className="block truncate text-xs opacity-70">{i.path}</span>}
                    </span>
                    <span className="hidden text-xs opacity-70 lg:block">{new Date(i.modified * 1000).toLocaleDateString()}</span>
                    <span className="w-20 text-right text-xs tabular-nums opacity-70">{i.isDir ? '' : bytes(i.size)}</span>
                  </div>
                ))}
              </div>
            </State>
          </div>
          <footer className="flex flex-wrap items-center gap-2 border-t border-line pt-2 text-xs text-muted">
            <span role="status" className="mr-auto">
              {searching ? 'Searching…' : `${items.length} items`}{source?.truncated ? ' (not all shown)' : ''} · Space previews, Enter opens
            </span>
            {current && <>
              <Button onClick={() => setLooking(true)}>Preview</Button>
              <Button onClick={() => run(() => api.reveal(current.path))}>Show in Explorer</Button>
              <Button onClick={() => run(() => navigator.clipboard.writeText(current.path), 'Path copied')}>Copy path</Button>
              {!current.isDir && <Button onClick={() => run(async () => navigator.clipboard.writeText(await api.sha256(current.path)), 'SHA-256 copied')}>Copy SHA-256</Button>}
              {!current.isDir && <Button variant="danger" onClick={() => recycle(current)}>Recycle…</Button>}
            </>}
          </footer>
        </Card>
      </div>
      {looking && current && (
        <QuickLook item={current} onMove={step => select(index + step)} onClose={() => setLooking(false)}
          onOpen={() => { setLooking(false); void open(current) }} />
      )}
    </>
  )
}
