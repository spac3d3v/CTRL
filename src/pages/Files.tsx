import { useEffect, useState } from 'react'
import { Columns2, Folder, HardDrive, Plus, Star, X } from 'lucide-react'
import { api } from '../lib/api'
import { useStored } from '../lib/fileStore'
import { useLoad } from '../lib/hooks'
import { FilePane, useDrop } from '../components/FilePane'
import { Button, State } from '../components/ui'

interface Tab { id: number; path: string }
const label = (path: string) => path.split('\\').filter(Boolean).at(-1) ?? path

export default function Files() {
  const places = useLoad(api.duplicateFolders)
  const disks = useLoad(api.disks)
  const drop = useDrop()
  const [tabs, setTabs] = useStored<Tab[]>('ctrl.tabs', [])
  const [active, setActive] = useStored('ctrl.tab', 0)
  const [second, setSecond] = useStored<string | null>('ctrl.split', null)
  const [favourites, setFavourites] = useStored<string[]>('ctrl.favourites', [])
  const [side, setSide] = useState(0)
  const tab = tabs.find(t => t.id === active) ?? tabs[0]
  const home = places.data?.[0]?.path

  // First visit: open the first of the user's folders.
  useEffect(() => {
    if (!tabs.length && home) { setTabs([{ id: 1, path: home }]); setActive(1) }
  }, [home, tabs.length])

  const newTab = (path = tab?.path) => {
    if (!path || tabs.length >= 12) return
    const id = Math.max(0, ...tabs.map(t => t.id)) + 1
    setTabs([...tabs, { id, path }]); setActive(id); setSide(0)
  }
  const closeTab = (id: number) => {
    if (tabs.length < 2) return
    const at = tabs.findIndex(t => t.id === id)
    const left = tabs.filter(t => t.id !== id)
    setTabs(left)
    if (id === tab?.id) setActive(left[Math.min(at, left.length - 1)].id)
  }
  const show = (path: string) => {
    if (side === 1 && second !== null) setSecond(path)
    else setTabs(tabs.map(t => (t.id === tab?.id ? { ...t, path } : t)))
  }
  const favourite = (path: string) => { if (!favourites.includes(path)) setFavourites([...favourites, path].slice(-20)) }

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (!e.ctrlKey || document.querySelector('dialog[open]')) return
      if (e.key.toLowerCase() === 't') newTab()
      else if (e.key.toLowerCase() === 'w' && tab) closeTab(tab.id)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })

  const place = (path: string, name: string, Icon: typeof Folder) => (
    <div key={path} {...drop(path)} className="group flex items-center">
      <Button variant="ghost" className="min-w-0 flex-1 justify-start!" title={path} onClick={() => show(path)}>
        <Icon size={14} aria-hidden className="shrink-0" /><span className="truncate">{name}</span>
      </Button>
    </div>
  )

  return (
    <State loading={places.loading && !tab} error={places.error} empty={!tab && 'No folders found.'}>
      {tab && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1">
            {tabs.map(t => (
              <span key={t.id} {...drop(t.path)} className={`flex items-center rounded-lg border ${t.id === tab.id ? 'border-accent bg-hover' : 'border-line'}`}>
                <button type="button" aria-pressed={t.id === tab.id} title={t.path} className="max-w-40 truncate px-3 py-1" onClick={() => { setActive(t.id); setSide(0) }}>{label(t.path)}</button>
                {tabs.length > 1 && <button type="button" aria-label={`Close ${label(t.path)}`} className="pr-2 text-muted hover:text-text" onClick={() => closeTab(t.id)}><X size={13} /></button>}
              </span>
            ))}
            <Button variant="ghost" aria-label="New tab" title="New tab (Ctrl+T)" onClick={() => newTab()}><Plus size={15} /></Button>
            <Button variant="ghost" className="ml-auto" aria-pressed={second !== null} onClick={() => { setSecond(second === null ? tab.path : null); setSide(0) }}>
              <Columns2 size={15} aria-hidden />{second === null ? 'Split view' : 'Single view'}
            </Button>
          </div>
          <div className="flex items-start gap-2">
            <nav aria-label="Places" className="flex w-32 shrink-0 flex-col gap-0.5">
              {places.data?.map(p => place(p.path, p.name, Folder))}
              {disks.data?.map(d => place(d.mount, d.mount, HardDrive))}
              {favourites.length > 0 && <p className="mt-2 px-3 text-[11px] tracking-wider text-muted uppercase">Favourites</p>}
              {favourites.map(f => (
                <div key={f} {...drop(f)} className="group flex items-center">
                  <Button variant="ghost" className="min-w-0 flex-1 justify-start!" title={f} onClick={() => show(f)}>
                    <Star size={14} aria-hidden className="shrink-0" /><span className="truncate">{label(f)}</span>
                  </Button>
                  <button type="button" aria-label={`Remove ${label(f)} from favourites`} className="text-muted opacity-0 group-hover:opacity-100 focus:opacity-100"
                    onClick={() => setFavourites(favourites.filter(x => x !== f))}><X size={13} /></button>
                </div>
              ))}
            </nav>
            <FilePane key={tab.id} path={tab.path} active={second === null || side === 0} onActivate={() => setSide(0)}
              onPath={path => setTabs(all => all.map(t => (t.id === tab.id ? { ...t, path } : t)))} onNewTab={newTab} onFavourite={favourite} />
            {second !== null && (
              <FilePane key="second" path={second} active={side === 1} onActivate={() => setSide(1)} onPath={setSecond} onNewTab={newTab} onFavourite={favourite} />
            )}
          </div>
        </div>
      )}
    </State>
  )
}
