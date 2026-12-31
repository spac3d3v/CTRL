import { useCallback, useEffect, useRef, useState } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { Activity, AppWindow, FolderOpen, Gauge, HardDrive, MonitorSmartphone, Rocket, Search, Settings as Cog, SlidersHorizontal, Timer, Workflow, Wrench } from 'lucide-react'
import { api } from './lib/api'
import logo from './assets/logo.svg'
import { focusTimer, useTimer } from './lib/timer'
import { clock } from './lib/tools'
import { Palette } from './components/Palette'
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
import Tools from './pages/Tools'
import Desktop from './pages/Desktop'
import Boost from './pages/Boost'

const PAGES = [
  { id: 'overview', label: 'Home', about: 'Your PC at a glance', area: 'home', Icon: Gauge, View: Overview },
  { id: 'performance', label: 'Performance', about: 'What is using your PC', area: 'speed', Icon: Activity, View: Performance },
  { id: 'apps', label: 'Apps', about: 'Open, organise and control startup', area: 'clean', Icon: AppWindow, View: Apps },
  { id: 'files', label: 'Files', about: 'Copy, move, zip and preview. Right-click for actions', area: 'files', Icon: FolderOpen, View: Files },
  { id: 'storage', label: 'Storage', about: 'Drives, large files, cleanup and duplicates', area: 'clean', Icon: HardDrive, View: Storage },
  { id: 'controls', label: 'Quick Controls', about: 'Sound, brightness and power', area: 'control', Icon: SlidersHorizontal, View: Controls },
  { id: 'automation', label: 'Automation', about: 'Start several things with one click', area: 'control', Icon: Workflow, View: Automation },
  { id: 'tools', label: 'Tools', about: 'Handy extras that stay on your PC', area: 'control', Icon: Wrench, View: Tools },
  { id: 'boost', label: 'Boost', about: 'Speed check, game boost and closing apps you are not using', area: 'speed', Icon: Rocket, View: Boost },
  { id: 'desktop', label: 'Desktop', about: 'Widgets, phone view, shortcuts and Windows preferences', area: 'control', Icon: MonitorSmartphone, View: Desktop },
  { id: 'settings', label: 'Settings', about: 'Make CTRL yours', area: 'settings', Icon: Cog, View: SettingsPage },
]

// Six places in the sidebar; an area with several pages shows them as tabs.
const AREAS = [
  { id: 'home', label: 'Home', first: 'overview', Icon: Gauge },
  { id: 'files', label: 'Files', first: 'files', Icon: FolderOpen },
  { id: 'clean', label: 'Clean up', first: 'apps', Icon: HardDrive },
  { id: 'speed', label: 'Speed', first: 'boost', Icon: Rocket },
  { id: 'control', label: 'Control', first: 'controls', Icon: SlidersHorizontal },
  { id: 'settings', label: 'Settings', first: 'settings', Icon: Cog },
]

interface Ask { title: string; body: string; action: string; resolve: (ok: boolean) => void }

export default function App() {
  const [config, setConfig] = useState<Config>()
  const [page, setPage] = useState('overview')
  const [fatal, setFatal] = useState<string>()
  const [toast, setToast] = useState<{ text: string; bad: boolean }>()
  const [ask, setAsk] = useState<Ask>()
  const [palette, setPalette] = useState(false)
  const left = useTimer()
  const dialog = useRef<HTMLDialogElement>(null)
  const current = useRef<Config>(undefined)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  current.current = config

  // Only the main window is see-through; widgets keep their own look.
  useEffect(() => { document.documentElement.dataset.glass = '' }, [])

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

  useEffect(() => { document.documentElement.dataset.accent = config?.accent ?? 'violet' }, [config?.accent])

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      // Never open over another dialog, such as a confirmation or a preview.
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (!document.querySelector('dialog[open]')) setPalette(true)
      }
    }
    window.addEventListener('keydown', keys)
    // Sent by the system-wide shortcut and the tray menu.
    const search = () => { if (!document.querySelector('dialog[open]')) setPalette(true) }
    window.addEventListener('ctrl-search', search)
    const ignore = (e: DragEvent) => e.preventDefault()
    window.addEventListener('dragover', ignore)
    window.addEventListener('drop', ignore)
    focusTimer.whenDone(() => setToast({ text: 'Focus session finished.', bad: false }))
    return () => {
      window.removeEventListener('keydown', keys)
      window.removeEventListener('ctrl-search', search)
      window.removeEventListener('dragover', ignore)
      window.removeEventListener('drop', ignore)
    }
  }, [])

  if (fatal) return <main className="p-8"><Note tone="danger">CTRL could not start: {fatal}</Note></main>
  if (!config) return <main className="p-8"><Note>Starting CTRL…</Note></main>
  const view = PAGES.find(p => p.id === page) ?? PAGES[0]
  const tabs = PAGES.filter(p => p.area === view.area)

  return (
    <StoreContext.Provider value={{ config, update, setConfig, run, confirm }}>
      <div className="flex h-full">
        <nav aria-label="Main" className="flex w-16 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-line bg-side p-2 lg:w-56">
          <div className="mb-2 flex items-center gap-2.5 px-1.5 py-2">
            <img src={logo} alt="" className="size-8" />
            <span className="hidden text-base font-bold tracking-[0.22em] lg:inline">CTRL</span>
          </div>
          <button type="button" onClick={() => setPalette(true)} aria-label="Search (Control K)"
            className="mb-2 flex items-center gap-3 rounded-lg border border-line bg-bg px-3 py-2 text-muted transition hover:text-text">
            <Search size={15} aria-hidden /><span className="hidden flex-1 text-left lg:inline">Search</span>
            <kbd className="hidden text-[11px] lg:inline">Ctrl K</kbd>
          </button>
          {AREAS.map(({ id, label, Icon, first }) => (
            <button key={id} type="button" onClick={() => setPage(first)} aria-current={view.area === id ? 'page' : undefined} aria-label={label} title={label}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 transition ${view.area === id ? 'bg-strong text-white shadow-md' : 'text-muted hover:bg-hover hover:text-text'} ${id === 'settings' ? 'mt-auto' : ''}`}>
              <Icon size={18} aria-hidden /><span className="hidden lg:inline">{label}</span>
            </button>
          ))}
          {left > 0 && (
            <button type="button" onClick={() => setPage('tools')} className="flex items-center gap-3 rounded-lg px-3 py-2 text-good">
              <Timer size={16} aria-label="Focus timer" /><span className="hidden tabular-nums lg:inline">{clock(left)}</span>
            </button>
          )}
        </nav>
        <main className="glow min-w-0 flex-1 overflow-y-auto p-6">
          <div key={page} className={`page mx-auto space-y-4 ${page === 'files' ? 'max-w-none' : 'max-w-5xl'}`}>
            {tabs.length > 1 && (
              <nav aria-label="Section" className="flex w-fit flex-wrap gap-1 rounded-xl border border-line bg-side p-1">
                {tabs.map(t => (
                  <button key={t.id} type="button" onClick={() => setPage(t.id)} aria-current={page === t.id ? 'page' : undefined}
                    className={`rounded-lg px-3.5 py-1.5 transition ${page === t.id ? 'bg-card font-semibold shadow-sm' : 'text-muted hover:text-text'}`}>
                    {t.label}
                  </button>
                ))}
              </nav>
            )}
            <header>
              <h1 className="text-2xl font-semibold tracking-tight">{view.label}</h1>
              <p className="text-muted">{view.about}</p>
            </header>
            <view.View go={setPage} />
          </div>
        </main>
      </div>
      {palette && <Palette pages={PAGES} go={setPage} onClose={() => setPalette(false)} />}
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
