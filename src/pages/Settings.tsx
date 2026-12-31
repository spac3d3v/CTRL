import { api } from '../lib/api'
import { bytes, toggle } from '../lib/format'
import { useState } from 'react'
import { useLoad } from '../lib/hooks'
import { SETTINGS_PAGES } from '../lib/settings'
import { useStore } from '../lib/store'
import type { Config } from '../lib/types'
import { Button, Card, Note, State, inputClass } from '../components/ui'

const CARDS: Record<string, string> = { cpu: 'CPU', memory: 'Memory', gpu: 'GPU', network: 'Network', disk: 'Disk', power: 'Battery', uptime: 'Uptime' }
const START: Record<string, string> = { overview: 'Overview', controls: 'Quick Controls', apps: 'Apps', files: 'Files', performance: 'Performance', storage: 'Storage', automation: 'Automation', tools: 'Tools', desktop: 'Desktop', boost: 'Boost' }

function Updates() {
  const { run, confirm } = useStore()
  const [status, setStatus] = useState<string>()
  const [busy, setBusy] = useState(false)
  // Percent downloaded; null while the size is unknown.
  const [progress, setProgress] = useState<number | null>()
  const check = async () => {
    setBusy(true); setStatus('Checking GitHub…')
    let update = null as Awaited<ReturnType<typeof api.checkUpdate>>
    const ok = await run(async () => { update = await api.checkUpdate() })
    if (!ok) setStatus(undefined)
    else if (!update) setStatus('You have the latest version.')
    else {
      setStatus(`Version ${update.version} is available.`)
      if (await confirm(`Install CTRL ${update.version}?`, `${update.notes}\n\nCTRL will close, update and reopen.`, 'Install')) {
        setStatus('Downloading…'); setProgress(null)
        // Keep the reason on screen; a passing message is easy to miss.
        try {
          await api.installUpdate(p => {
            if (p.installing) { setProgress(100); setStatus('Downloaded. Installing now. CTRL will close and reopen.') }
            else if (p.total) {
              const percent = Math.min(100, Math.round(p.done / p.total * 100))
              setProgress(percent)
              setStatus(`Downloading… ${percent}% of ${bytes(p.total)}`)
            } else setStatus(`Downloading… ${bytes(p.done)}`)
          })
        } catch (e) {
          setProgress(undefined)
          setStatus(`Version ${update.version} was not installed. ${String(e)}`)
        }
      }
    }
    setBusy(false)
  }
  return (
    <Card title="Updates">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" disabled={busy} onClick={check}>Check for updates</Button>
        <span role="status" className="text-muted">{status ?? 'Contacts GitHub only when you press this.'}</span>
      </div>
      {progress !== undefined && (
        <div role="progressbar" aria-label="Update progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress ?? undefined}
          className="mt-3 h-2 overflow-hidden rounded-full bg-strong/25">
          <div className={`h-full rounded-full bg-accent transition-all ${progress === null ? 'w-1/3 animate-pulse' : ''}`}
            style={progress === null ? undefined : { width: `${progress}%` }} />
        </div>
      )}
    </Card>
  )
}

export default function Settings() {
  const { config, update, run, setConfig } = useStore()
  const autostart = useLoad(api.autostart)
  const diagnostics = useLoad(api.diagnostics)
  const check = (label: string, checked: boolean, onChange: () => void) => (
    <label key={label} className="flex items-center gap-2"><input type="checkbox" checked={checked} onChange={onChange} />{label}</label>
  )
  const select = (label: string, value: string | number, options: Record<string, string>, onChange: (v: string) => void) => (
    <label className="flex items-center gap-3"><span className="w-40">{label}</span>
      <select className={inputClass} value={value} onChange={e => onChange(e.target.value)}>
        {Object.entries(options).map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </label>
  )
  return (
    <>
      <Card title="Appearance and monitoring">
        <div className="space-y-3">
          {select('Theme', config.theme, { dark: 'Dark', light: 'Light', system: 'Match Windows' }, v => update({ theme: v as Config['theme'] }))}
          {select('Accent colour', config.accent, { violet: 'Violet', blue: 'Blue', teal: 'Teal', rose: 'Rose', amber: 'Amber' }, v => update({ accent: v }))}
          {select('Refresh interval', config.refreshMs, { 1000: '1 second', 2000: '2 seconds', 5000: '5 seconds', 10000: '10 seconds' }, v => update({ refreshMs: Number(v) }))}
        </div>
      </Card>
      <Card title="Startup">
        <div className="space-y-3">
          <State loading={autostart.loading} error={autostart.error}>
            {check('Start CTRL when I sign in', !!autostart.data, async () => { await run(() => api.setAutostart(!autostart.data)); await autostart.reload() })}
          </State>
          {check('Minimise when started at sign-in', config.startMinimized, () => update({ startMinimized: !config.startMinimized }))}
          {select('Opening page', config.startPage, START, v => update({ startPage: v }))}
        </div>
      </Card>
      <Card title="Dashboard">
        <p className="mb-2 text-muted">Cards</p>
        <div className="mb-4 flex flex-wrap gap-4">{Object.entries(CARDS).map(([id, label]) => check(label, config.cards.includes(id), () => update({ cards: toggle(config.cards, id) })))}</div>
        <p className="mb-2 text-muted">Quick actions</p>
        <div className="flex flex-wrap gap-4">{Object.entries(SETTINGS_PAGES).map(([id, label]) => check(label, config.quickActions.includes(id), () => update({ quickActions: toggle(config.quickActions, id) })))}</div>
      </Card>
      <Card title="Privacy">
        <div className="space-y-3">
          <Note>CTRL has no telemetry or accounts, and goes online only when you check for updates. Its data stays on this PC.</Note>
          {check('Remember apps launched from CTRL', config.trackRecent, () => update({ trackRecent: !config.trackRecent }))}
          <Button disabled={!config.recent.length} onClick={() => run(async () => setConfig(await api.clearRecent()), 'Launch history cleared')}>Clear launch history</Button>
        </div>
      </Card>
      <Updates />
      <Card title="About and diagnostics">
        <State loading={diagnostics.loading} error={diagnostics.error}>
          {diagnostics.data && (
            <dl className="grid grid-cols-[8rem_1fr] gap-y-1 select-text">
              <dt className="text-muted">Version</dt><dd>{diagnostics.data.version}</dd>
              <dt className="text-muted">System</dt><dd>{diagnostics.data.os}</dd>
              <dt className="text-muted">Data file</dt><dd className="break-all">{diagnostics.data.configPath}</dd>
            </dl>
          )}
          {diagnostics.data?.configWarning && <Note tone="warn">{diagnostics.data.configWarning}</Note>}
        </State>
      </Card>
    </>
  )
}
