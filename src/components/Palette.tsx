import { useEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { api } from '../lib/api'
import { SETTINGS_PAGES } from '../lib/settings'
import { useStore } from '../lib/store'
import { rank } from '../lib/tools'
import type { App } from '../lib/types'

interface Command { id: string; label: string; kind: string; act: () => void }

/** Ctrl+K: jump to a page, open an app or settings, or run a routine. */
export function Palette({ pages, go, onClose }: { pages: { id: string; label: string }[]; go: (page: string) => void; onClose: () => void }) {
  const { config, run, setConfig } = useStore()
  const dialog = useRef<HTMLDialogElement>(null)
  const [apps, setApps] = useState<App[]>([])
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)

  useEffect(() => {
    dialog.current?.showModal()
    api.apps().then(setApps, () => {})
  }, [])

  const refresh = async () => setConfig(await api.config())
  const commands: Command[] = [
    ...pages.map(p => ({ id: `page:${p.id}`, label: p.label, kind: 'Page', act: () => go(p.id) })),
    ...config.routines.filter(r => r.apps.length || r.settings.length).map(r => ({
      id: `routine:${r.id}`, label: `Run ${r.name}`, kind: 'Routine',
      act: () => void run(async () => {
        const failed = (await api.runRoutine(r.id)).filter(s => s.error)
        await refresh()
        if (failed.length) throw new Error(`${r.name}: ${failed.map(s => `${s.label}: ${s.error}`).join('; ')}`)
      }, `${r.name} started`),
    })),
    ...apps.map(a => ({ id: `app:${a.id}`, label: a.name, kind: 'App', act: () => void run(async () => { await api.launch(a.id); await refresh() }, `Opened ${a.name}`) })),
    ...Object.entries(SETTINGS_PAGES).map(([id, label]) => ({ id: `settings:${id}`, label: `${label} settings`, kind: 'Windows', act: () => void run(() => api.openSettings(id)) })),
  ]
  const matches = rank(commands, query, c => c.label).slice(0, 8)
  const choose = (c?: Command) => { if (c) { onClose(); c.act() } }

  return (
    <dialog ref={dialog} aria-label="Command palette" onCancel={e => { e.preventDefault(); onClose() }}
      onClick={e => { if (e.target === dialog.current) onClose() }}
      className="palette mx-auto mt-[12vh] w-[min(36rem,90vw)] rounded-2xl border border-line bg-card p-0 text-text shadow-2xl">
      <label className="flex items-center gap-3 border-b border-line px-4 py-3">
        <Search size={17} className="text-muted" aria-hidden />
        <input autoFocus className="w-full bg-transparent text-base outline-none" placeholder="Search apps, pages and settings"
          role="combobox" aria-expanded aria-controls="commands" aria-activedescendant={matches[index] ? `command-${index}` : undefined}
          value={query} onChange={e => { setQuery(e.target.value); setIndex(0) }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') setIndex(Math.min(index + 1, matches.length - 1))
            else if (e.key === 'ArrowUp') setIndex(Math.max(index - 1, 0))
            else if (e.key === 'Enter') choose(matches[index])
            else return
            e.preventDefault()
          }} />
      </label>
      <ul id="commands" role="listbox" className="p-2">
        {matches.map((c, i) => (
          <li key={c.id} id={`command-${i}`} role="option" aria-selected={i === index} onClick={() => choose(c)} onMouseMove={() => setIndex(i)}
            className={`flex cursor-default items-center justify-between gap-3 rounded-lg px-3 py-2 ${i === index ? 'bg-strong text-white' : ''}`}>
            <span className="truncate">{c.label}</span><span className="text-xs opacity-60">{c.kind}</span>
          </li>
        ))}
        {!matches.length && <li className="px-3 py-2 text-muted">Nothing matches.</li>}
      </ul>
    </dialog>
  )
}
