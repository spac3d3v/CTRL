import { useEffect, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { api } from './lib/api'
import { bytes } from './lib/format'
import { useLoad } from './lib/hooks'
import { AppIcon } from './components/AppIcon'
import logo from './assets/logo.svg'

export const WIDGET_NAMES: Record<string, string> = {
  clock: 'Clock', system: 'Processor and memory', network: 'Network', disks: 'Drives',
  volume: 'Volume', apps: 'Pinned apps', notes: 'Notes',
}
const NOTES = 'ctrl.notes'

const Bar = ({ label, percent, text }: { label: string; percent: number; text: string }) => (
  <div>
    <p className="mb-1 flex justify-between gap-2"><span className="truncate">{label}</span><span className="tabular-nums text-muted">{text}</span></p>
    <div className="h-1.5 rounded-full bg-strong/25"><div className="h-full rounded-full bg-accent transition-all" style={{ width: `${Math.min(100, percent)}%` }} /></div>
  </div>
)

function Clock() {
  const [now, setNow] = useState(new Date())
  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 1000); return () => window.clearInterval(t) }, [])
  return (
    <div className="text-center">
      <p className="text-4xl font-semibold tabular-nums">{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p>
      <p className="text-muted">{now.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</p>
    </div>
  )
}

function Readings({ kind }: { kind: string }) {
  const { data, error } = useLoad(api.metrics, 2000)
  if (!data) return <p className="text-muted">{error ?? 'Reading…'}</p>
  if (kind === 'network') return (
    <div className="grid grid-cols-2 text-center">
      <p><span className="block text-muted">Down</span><span className="text-lg tabular-nums">{bytes(data.download)}/s</span></p>
      <p><span className="block text-muted">Up</span><span className="text-lg tabular-nums">{bytes(data.upload)}/s</span></p>
    </div>
  )
  if (kind === 'disks') return (
    <div className="space-y-2">
      {data.disks.slice(0, 4).map(d => <Bar key={d.mount} label={d.mount} percent={(1 - d.free / d.total) * 100} text={`${bytes(d.free)} free`} />)}
    </div>
  )
  return (
    <div className="space-y-2">
      <Bar label="Processor" percent={data.cpu} text={`${Math.round(data.cpu)}%`} />
      <Bar label="Memory" percent={data.memoryUsed / data.memoryTotal * 100} text={`${bytes(data.memoryUsed)} of ${bytes(data.memoryTotal)}`} />
      {data.gpu !== null && <Bar label="Graphics" percent={data.gpu} text={`${Math.round(data.gpu)}%`} />}
    </div>
  )
}

function VolumeControl() {
  const { data, error, reload } = useLoad(api.volume, 2000)
  const [draft, setDraft] = useState<number>()
  if (!data) return <p className="text-muted">{error ?? 'Reading…'}</p>
  const level = draft ?? Math.round(data.level)
  const commit = async () => {
    if (draft === undefined) return
    await api.setVolume(draft).catch(() => {})
    await reload(); setDraft(undefined)
  }
  return (
    <div className="space-y-3">
      <input type="range" min={0} max={100} value={level} aria-label="Volume" className="w-full"
        onChange={e => setDraft(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} />
      <button type="button" className="w-full rounded-lg border border-line py-1.5 hover:bg-hover"
        onClick={() => api.setMute(!data.muted).then(reload, () => {})}>
        {data.muted ? 'Muted. Click to unmute' : `${level}%. Click to mute`}
      </button>
    </div>
  )
}

function Pinned({ pinned }: { pinned: string[] }) {
  const apps = useLoad(() => api.apps(false))
  const [error, setError] = useState<string>()
  const chosen = pinned.flatMap(id => apps.data?.find(a => a.id === id) ?? [])
  if (!pinned.length) return <p className="text-muted">Pin apps with the star on CTRL's Apps page.</p>
  return (
    <>
      <div className="grid grid-cols-4 gap-1">
        {chosen.slice(0, 12).map(a => (
          <button key={a.id} type="button" title={a.name} className="flex flex-col items-center gap-1 rounded-lg p-1.5 hover:bg-hover"
            onClick={() => api.launch(a.id).then(() => setError(undefined), e => setError(String(e)))}>
            <AppIcon app={a} /><span className="w-full truncate text-[11px]">{a.name}</span>
          </button>
        ))}
      </div>
      {(error ?? apps.error) && <p className="text-danger">{error ?? apps.error}</p>}
    </>
  )
}

/** The same notes as on the Tools page. */
function Notes() {
  const read = () => { try { return localStorage.getItem(NOTES) ?? '' } catch { return '' } }
  const [text, setText] = useState(read)
  useEffect(() => {
    const sync = () => setText(read())
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  return (
    <textarea className="h-full w-full resize-none rounded-lg bg-bg p-2 outline-none select-text" aria-label="Notes" placeholder="Type a note…" value={text}
      onChange={e => { setText(e.target.value); try { localStorage.setItem(NOTES, e.target.value) } catch { /* shown, not saved */ } }} />
  )
}

export default function Widget({ kind }: { kind: string }) {
  // Re-read so theme, accent and pins follow the main window.
  const { data: config } = useLoad(api.config, 3000)
  useEffect(() => {
    if (!config) return
    document.documentElement.dataset.theme = config.theme === 'system'
      ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : config.theme
    document.documentElement.dataset.accent = config.accent
  }, [config])
  const body: ReactNode = kind === 'clock' ? <Clock />
    : kind === 'volume' ? <VolumeControl />
    : kind === 'apps' ? <Pinned pinned={config?.pinned ?? []} />
    : kind === 'notes' ? <Notes />
    : <Readings kind={kind} />
  return (
    <main className="flex h-full flex-col border border-line bg-card">
      <header data-tauri-drag-region className="flex cursor-move items-center gap-2 px-2.5 py-1.5">
        <button type="button" aria-label="Open CTRL" title="Open CTRL" onClick={() => void api.showMain()}><img src={logo} alt="" className="size-4" /></button>
        <span data-tauri-drag-region className="flex-1 text-xs text-muted">{WIDGET_NAMES[kind]}</span>
        <button type="button" aria-label="Close widget" title="Close widget" className="text-muted hover:text-text" onClick={() => void api.setWidget(kind, false)}><X size={14} /></button>
      </header>
      <div className="min-h-0 flex-1 overflow-auto px-3 pb-3">{body}</div>
    </main>
  )
}
