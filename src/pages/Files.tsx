import { useEffect, useRef, useState } from 'react'
import { ArrowUp, File, Folder, RefreshCw } from 'lucide-react'
import { api } from '../lib/api'
import { bytes } from '../lib/format'
import { crumbs, isImage, runsCode, sortFiles, type FileSort } from '../lib/files'
import { useLoad } from '../lib/hooks'
import { useStore } from '../lib/store'
import type { FileItem, Listing } from '../lib/types'
import { Thumb } from '../components/Thumb'
import { Button, Card, Note, State, inputClass } from '../components/ui'

const PAGE = 200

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
  const [shown, setShown] = useState(PAGE)
  const [selected, setSelected] = useState<FileItem>()
  const [searching, setSearching] = useState(false)
  const request = useRef(0)

  const go = async (target: string) => {
    const id = ++request.current
    if (searching) void api.cancelSearch()
    setPath(target); setListing(undefined); setFound(undefined); setSelected(undefined)
    setError(undefined); setQuery(''); setShown(PAGE); setSearching(false)
    try {
      const result = await api.listDir(target)
      if (id === request.current) setListing(result)
    } catch (e) {
      if (id === request.current) setError(String(e))
    }
  }

  // Start in the first of the user's folders, and stop any search on leaving.
  useEffect(() => {
    if (!path && places.data?.[0]) void go(places.data[0].path)
  }, [places.data])
  useEffect(() => () => { void api.cancelSearch() }, [])

  const search = async () => {
    if (!query.trim() || searching) return
    const id = ++request.current
    setSearching(true); setSelected(undefined); setShown(PAGE)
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
  const items = sortFiles(
    (source?.items ?? []).filter(i => (hidden || !i.hidden) && (found || i.name.toLowerCase().includes(needle))), sort)
  const trail = crumbs(path)
  const icon = (i: FileItem) => (i.isDir ? <Folder size={18} className="text-accent" /> : <File size={18} className="text-muted" />)

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {places.data?.map(p => <Button key={p.path} onClick={() => go(p.path)}>{p.name}</Button>)}
        {disks.data?.map(d => <Button key={d.mount} onClick={() => go(d.mount)}>{d.mount}</Button>)}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Button variant="ghost" aria-label="Up one folder" disabled={trail.length < 2} onClick={() => go(trail[trail.length - 2].path)}><ArrowUp size={15} /></Button>
        <Button variant="ghost" aria-label="Refresh" disabled={!path} onClick={() => go(path)}><RefreshCw size={14} /></Button>
        <nav aria-label="Folder path" className="flex flex-wrap items-center">
          {trail.map(c => <Button key={c.path} variant="ghost" onClick={() => go(c.path)}>{c.label}</Button>)}
        </nav>
      </div>
      <form className="flex flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); void search() }}>
        <input className={`${inputClass} min-w-0 flex-1`} aria-label="Filter or search" placeholder="Type to filter. Press Enter to search inside folders."
          value={query} onChange={e => { setQuery(e.target.value); setFound(undefined); setShown(PAGE) }} />
        {searching && <Button onClick={() => run(api.cancelSearch)}>Stop</Button>}
        <select className={inputClass} aria-label="Sort by" value={sort} onChange={e => setSort(e.target.value as FileSort)}>
          <option value="name">Name</option><option value="modified">Newest</option><option value="size">Largest</option><option value="type">Type</option>
        </select>
        <label className="flex items-center gap-1.5"><input type="checkbox" checked={hidden} onChange={e => setHidden(e.target.checked)} />Hidden</label>
      </form>
      {searching && <Note>Searching…</Note>}
      {source?.truncated && <Note tone="warn">Not everything is shown. Narrow the search or open a smaller folder.</Note>}

      <div className="flex items-start gap-3">
        <Card className="min-w-0 flex-1">
          <State loading={!!path && !listing && !error} error={error}
            empty={!!source && !items.length && (needle ? 'No matches.' : 'This folder is empty.')}>
            <ul className="divide-y divide-line">
              {items.slice(0, shown).map(i => (
                <li key={i.path}>
                  <button type="button" onClick={() => (i.isDir ? go(i.path) : setSelected(i))} onDoubleClick={() => { if (!i.isDir) void open(i) }}
                    aria-pressed={selected?.path === i.path}
                    className={`flex w-full items-center gap-3 rounded-md px-1 py-1.5 text-left hover:bg-hover ${selected?.path === i.path ? 'bg-hover' : ''}`}>
                    {isImage(i.name) && !i.isDir
                      ? <Thumb id={`t:${i.modified}:${i.path}`} load={() => api.thumbnail(i.path, i.modified, false)} fallback={icon(i)} className="size-8 rounded" />
                      : <span className="grid size-8 shrink-0 place-items-center">{icon(i)}</span>}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{i.name}</span>
                      {found && <span className="block truncate text-xs text-muted">{i.path}</span>}
                    </span>
                    <span className="hidden text-xs text-muted lg:block">{new Date(i.modified * 1000).toLocaleDateString()}</span>
                    <span className="w-20 text-right text-xs text-muted tabular-nums">{i.isDir ? '' : bytes(i.size)}</span>
                  </button>
                </li>
              ))}
            </ul>
            {items.length > shown && <Button variant="ghost" className="mt-2 w-full" onClick={() => setShown(shown + PAGE)}>Show more ({items.length - shown})</Button>}
          </State>
        </Card>
        {selected && (
          <Card className="sticky top-0 w-64 shrink-0">
            <Thumb key={selected.path} id={`p:${selected.modified}:${selected.path}`} load={() => api.thumbnail(selected.path, selected.modified, true)}
              fallback={icon(selected)} className="mb-3 h-48 w-full rounded-lg bg-bg" />
            <p className="font-semibold break-words">{selected.name}</p>
            <p className="mb-3 text-xs text-muted">{bytes(selected.size)} · {new Date(selected.modified * 1000).toLocaleString()}</p>
            <div className="flex flex-col gap-2">
              <Button variant="primary" onClick={() => open(selected)}>Open</Button>
              <Button onClick={() => run(() => api.reveal(selected.path))}>Show in File Explorer</Button>
              <Button onClick={() => run(() => navigator.clipboard.writeText(selected.path), 'Path copied')}>Copy path</Button>
              <Button variant="danger" onClick={() => recycle(selected)}>Recycle…</Button>
            </div>
          </Card>
        )}
      </div>
    </>
  )
}
