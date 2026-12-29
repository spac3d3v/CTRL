import { useCallback, useEffect, useRef, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Activity, AppWindow, FolderOpen, Gauge, HardDrive, Settings as Cog, SlidersHorizontal, Workflow } from 'lucide-react'
import { api } from './lib/api'
import { StoreContext, type Store } from './lib/store'
import type { Config } from './lib/types'
import { Button, Note } from './components/ui'
import Overview from './pages/Overview'
import Controls from './pages/Controls'
import Apps from './pages/Apps'
import Files from './pages/Files'
import Performance from './pages/Performance'
import Storage from './pages/Storage'
import Automation from './pages/Automation'
import SettingsPage from './pages/Settings'

const PAGES = [
  ['overview', 'Overview', Gauge, Overview],
  ['controls', 'Quick Controls', SlidersHorizontal, Controls],
  ['apps', 'Apps', AppWindow, Apps],
  ['files', 'Files', FolderOpen, Files],
  ['performance', 'Performance', Activity, Performance],
  ['storage', 'Storage', HardDrive, Storage],
  ['automation', 'Automation', Workflow, Automation],
  ['settings', 'Settings', Cog, SettingsPage],
] as const

interface Ask { title: string; body: string; action: string; resolve: (ok: boolean) => void }

export default function App() {
  const [config, setConfig] = useState<Config>()
  const [page, setPage] = useState('overview')
  const [fatal, setFatal] = useState<string>()
  const [toast, setToast] = useState<{ text: string; bad: boolean }>()
  const [ask, setAsk] = useState<Ask>()
  const dialog = useRef<HTMLDialogElement>(null)
  const current = useRef<Config>(undefined)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  current.current = config

  useEffect(() => {
    api.config().then(c => { setConfig(c); setPage(c.startPage) }, e => setFatal(String(e)))
  }, [])

  useEffect(() => {
    if (!config) return
    const media = window.matchMedia('(prefers-color-scheme: light)')
    const apply = () => {
      document.documentElement.dataset.theme = config.theme === 'system' ? (media.matches ? 'light' : 'dark') : config.theme
    }
    apply()
    // Keeps the native title bar in step; failure only affects its colour.
    void getCurrentWindow().setTheme(config.theme === 'system' ? null : config.theme).catch(() => {})
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [config?.theme])

  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(undefined), toast.bad ? 8000 : 3000)
    return () => window.clearTimeout(t)
  }, [toast])

  useEffect(() => { if (ask) dialog.current?.showModal() }, [ask])

  const run: Store['run'] = useCallback(async (action, success) => {
    try {
      await action()
      if (success) setToast({ text: success, bad: false })
      return true
    } catch (e) {
      setToast({ text: String(e), bad: true })
      return false
    }
  }, [])

  // Saves are queued so quick successive changes cannot overwrite each other.
  const update: Store['update'] = useCallback(patch => {
    const next = queue.current.then(() => run(async () => {
      const saved = await api.saveConfig({ ...current.current!, ...patch })
      current.current = saved
      setConfig(saved)
    }))
    queue.current = next
    return next
  }, [run])

  const confirm: Store['confirm'] = useCallback(
    (title, body, action) => new Promise(resolve => setAsk({ title, body, action, resolve })), [])

  const answer = (ok: boolean) => { ask?.resolve(ok); setAsk(undefined) }

  if (fatal) return <main className="p-8"><Note tone="danger">CTRL could not start: {fatal}</Note></main>
  if (!config) return <main className="p-8"><Note>Starting CTRL…</Note></main>
  const Current = PAGES.find(p => p[0] === page)?.[3] ?? Overview

  return (
    <StoreContext.Provider value={{ config, update, setConfig, run, confirm }}>
      <div className="flex h-full">
        <nav aria-label="Main" className="flex w-16 shrink-0 flex-col gap-1 border-r border-line bg-side p-2 lg:w-52">
          <div className="mb-3 px-2 py-2 text-lg font-bold tracking-[0.2em] text-accent">
            <span className="lg:hidden">C</span><span className="hidden lg:inline">CTRL</span>
          </div>
          {PAGES.map(([id, label, Icon]) => (
            <button key={id} type="button" onClick={() => setPage(id)} aria-current={page === id ? 'page' : undefined}
              aria-label={label} title={label}
              className={`flex items-center gap-3 rounded-lg px-3 py-2 transition ${page === id ? 'bg-hover text-text shadow-[inset_2px_0_0_var(--accent)]' : 'text-muted hover:bg-hover hover:text-text'} ${id === 'settings' ? 'mt-auto' : ''}`}>
              <Icon size={17} aria-hidden /><span className="hidden lg:inline">{label}</span>
            </button>
          ))}
        </nav>
        <main className="min-w-0 flex-1 overflow-y-auto p-6">
          <div key={page} className="page mx-auto max-w-5xl space-y-4">
            <h1 className="text-2xl font-semibold tracking-tight">{PAGES.find(p => p[0] === page)?.[1]}</h1>
            <Current />
          </div>
        </main>
      </div>
      {toast && (
        <div role="status" className={`fixed right-4 bottom-4 max-w-sm rounded-lg border border-line bg-card px-4 py-3 shadow-xl ${toast.bad ? 'text-danger' : ''}`}>
          {toast.text}
        </div>
      )}
      <dialog ref={dialog} onCancel={() => answer(false)} aria-labelledby="ask-title"
        className="m-auto w-[26rem] rounded-xl border border-line bg-card p-5 text-text">
        {ask && (
          <>
            <h2 id="ask-title" className="mb-2 text-base font-semibold">{ask.title}</h2>
            <p className="mb-5 break-words whitespace-pre-line text-muted">{ask.body}</p>
            <div className="flex justify-end gap-2">
              <Button autoFocus onClick={() => { dialog.current?.close(); answer(false) }}>Cancel</Button>
              <Button variant="primary" onClick={() => { dialog.current?.close(); answer(true) }}>{ask.action}</Button>
            </div>
          </>
        )}
      </dialog>
    </StoreContext.Provider>
  )
}
