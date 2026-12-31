import { useState } from 'react'
import { api } from '../lib/api'
import { bytes, percent } from '../lib/format'
import { useLoad } from '../lib/hooks'
import { useStore } from '../lib/store'
import { groupApps, speedCheck, type AppGroup } from '../lib/boost'
import type { ProcessAct } from '../lib/types'
import { Button, Card, Note, State } from '../components/ui'

const SWITCHES: Record<string, [string, string]> = {
  gameMode: ['Game Mode', 'Windows puts the game you are playing first.'],
  recording: ['Background game recording', 'Turning it off can give games a few more frames.'],
  animations: ['Window animations', 'Turning them off makes windows appear at once.'],
  transparency: ['Transparency effects', 'Turning them off saves a little graphics work.'],
}

export default function Boost({ go }: { go: (page: string) => void }) {
  const { run, confirm } = useStore()
  const metrics = useLoad(api.metrics, 3000)
  const processes = useLoad(api.processes, 4000)
  const startup = useLoad(api.startup)
  const controls = useLoad(api.controls, 10000)
  const tweaks = useLoad(api.tweaks, 5000)
  const boost = useLoad(api.boostStatus, 5000)
  const [notes, setNotes] = useState<string[]>([])
  const [picked, setPicked] = useState<string[]>([])
  const [slowed, setSlowed] = useState<string[]>([])
  const [result, setResult] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [all, setAll] = useState(false)

  const groups = groupApps(processes.data ?? [])
  const chosen = groups.filter(g => picked.includes(g.key))
  const m = metrics.data
  const busiest = [...groups].sort((a, b) => b.cpu - a.cpu)[0]
  const findings = m && speedCheck({
    cpu: m.cpu, memoryPercent: percent(m.memoryUsed, m.memoryTotal), uptime: m.uptime, disks: m.disks,
    startupOn: startup.data?.filter(s => s.enabled).length ?? 0,
    plan: controls.data?.powerPlans.find(p => p.active)?.name,
    busiest,
  })

  const act = async (list: AppGroup[], what: ProcessAct, say: (done: number) => string) => {
    setBusy(true)
    await run(async () => {
      const out = await api.actOnProcesses(list.flatMap(g => g.targets), what)
      setResult([say(out.done), ...out.failed].join(' '))
    })
    await processes.reload()
    setBusy(false)
  }
  const names = () => chosen.map(g => g.name).join(', ')
  const close = async () => {
    if (!(await confirm('Ask these apps to close?', `${names()}\n\nThey can ask you to save first. Apps that only sit next to the clock may stay open.`, 'Close'))) return
    await act(chosen, 'close', n => n ? `Asked ${n} ${n === 1 ? 'window' : 'windows'} to close.` : 'These have no open window to close. Use Force close if you are sure.')
  }
  const force = async () => {
    if (!(await confirm('Force these apps to close?', `${names()}\n\nThey stop at once. Unsaved work in them is lost.`, 'Force close'))) return
    await act(chosen, 'forceEnd', n => `Ended ${n} ${n === 1 ? 'process' : 'processes'}.`)
    setPicked([])
  }
  const slow = async (g: AppGroup) => {
    const back = slowed.includes(g.key)
    await act([g], back ? 'normalSpeed' : 'slowDown', n => !n ? `${g.name} was left as it was.` : back ? `${g.name} is back to normal speed.` : `${g.name} now gives way to other programs.`)
    setSlowed(back ? slowed.filter(k => k !== g.key) : [...slowed, g.key])
  }
  const toggleBoost = async () => {
    setBusy(true)
    await run(async () => setNotes((await api.setBoost(!boost.data?.active)).notes))
    await Promise.all([boost.reload(), tweaks.reload(), controls.reload()])
    setBusy(false)
  }

  return (
    <>
      <Card title="Game boost">
        <p className="mb-3 text-muted">High performance power, Game Mode on, background recording off and no sleeping. Stop puts your settings back.</p>
        <Button variant="primary" disabled={busy || !boost.data} onClick={toggleBoost}>{boost.data?.active ? 'Stop boost' : 'Start boost'}</Button>
        {notes.length > 0 && <ul className="mt-3 list-disc pl-5" role="status">{notes.map(n => <li key={n}>{n}</li>)}</ul>}
      </Card>

      <Card title="Speed check">
        <State loading={!findings} error={metrics.error} empty={findings && !findings.length && 'Nothing obvious is slowing this PC.'}>
          <ul className="space-y-2">
            {findings?.map(f => (
              <li key={f.title} className="flex flex-wrap items-center justify-between gap-2">
                <span><span className="font-medium">{f.title}</span><span className="block text-muted">{f.advice}</span></span>
                {f.page && <Button onClick={() => go(f.page!)}>Open</Button>}
              </li>
            ))}
          </ul>
        </State>
      </Card>

      <Card title="Apps using your PC">
        <State loading={processes.loading} error={processes.error} empty={!groups.length && 'No apps to manage.'}>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <Button onClick={() => setPicked(groups.filter(g => g.safe).map(g => g.key))}>Tick suggested</Button>
            <Button variant="primary" disabled={busy || !chosen.length} onClick={close}>Close ticked</Button>
            <Button variant="danger" disabled={busy || !chosen.length} onClick={force}>Force close</Button>
            {chosen.length > 0 && <span className="text-muted">{bytes(chosen.reduce((n, g) => n + g.memory, 0))} of memory in use by these</span>}
          </div>
          {result && <p className="mb-2" role="status">{result}</p>}
          <ul>
            {(all ? groups : groups.slice(0, 15)).map(g => (
              <li key={g.key} className="flex items-center gap-3 border-t border-line py-2">
                <input type="checkbox" aria-label={`Select ${g.name}`} checked={picked.includes(g.key)}
                  onChange={() => setPicked(picked.includes(g.key) ? picked.filter(k => k !== g.key) : [...picked, g.key])} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2"><span className="truncate font-medium">{g.name}</span>{g.safe && <span className="rounded bg-hover px-1.5 text-xs text-accent">Suggested</span>}</span>
                  <span className="block truncate text-xs text-muted" title={g.note}>{g.note}</span>
                </span>
                <span className="w-14 text-right tabular-nums">{g.cpu.toFixed(0)}%</span>
                <span className="w-20 text-right tabular-nums">{bytes(g.memory)}</span>
                <Button variant="ghost" disabled={busy} onClick={() => slow(g)} title="Lowers its priority until it is restarted">
                  {slowed.includes(g.key) ? 'Restore' : 'Slow down'}
                </Button>
              </li>
            ))}
          </ul>
          {groups.length > 15 && <Button variant="ghost" className="mt-2 w-full" onClick={() => setAll(!all)}>{all ? 'Show top 15' : `Show all ${groups.length}`}</Button>}
        </State>
        <div className="mt-3"><Note>Windows, security and other users’ processes are not listed.</Note></div>
      </Card>

      <Card title="Speed switches">
        <State loading={tweaks.loading} error={tweaks.error}>
          <div className="space-y-2">
            {tweaks.data?.filter(t => SWITCHES[t.id]).map(t => (
              <label key={t.id} className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={t.on} onChange={async () => { await run(() => api.setTweak(t.id, !t.on)); await tweaks.reload() }} />
                <span>{SWITCHES[t.id][0]}<span className="block text-xs text-muted">{SWITCHES[t.id][1]}</span></span>
              </label>
            ))}
          </div>
        </State>
      </Card>
    </>
  )
}
