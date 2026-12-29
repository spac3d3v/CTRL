import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { useLoad } from '../lib/hooks'
import { SETTINGS_PAGES } from '../lib/settings'
import { useStore } from '../lib/store'
import { Button, Card, Note, State, inputClass } from '../components/ui'

/** Shows the value while dragging and applies it on release. */
function Slider({ label, value, onCommit }: { label: string; value: number; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => { if (draft !== value) onCommit(draft) }
  return (
    <label className="flex items-center gap-3">
      <span className="w-40 shrink-0 truncate">{label}</span>
      <input type="range" min={0} max={100} value={draft} className="min-w-0 flex-1"
        onChange={e => setDraft(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} />
      <span className="w-10 text-right tabular-nums">{draft}%</span>
    </label>
  )
}

export default function Controls() {
  const { run } = useStore()
  // Polling picks up changes made with keyboard keys or in Windows itself.
  const { data, error, loading, reload } = useLoad(api.controls, 5000)
  // Re-read afterwards so the screen shows the real state, even after a failure.
  const apply = async (action: () => Promise<void>) => { await run(action); await reload() }

  return (
    <>
      <State loading={loading} error={error} />
      {data && (
        <>
          <Card title="Sound">
            {data.volume ? (
              <div className="space-y-3">
                <Slider label="Master volume" value={Math.round(data.volume.level)} onCommit={v => apply(() => api.setVolume(v))} />
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={data.volume.muted} onChange={e => apply(() => api.setMute(e.target.checked))} /> Muted
                </label>
              </div>
            ) : <Note>{data.volumeError}</Note>}
          </Card>
          <Card title="Brightness">
            {data.displays.length ? (
              <div className="space-y-3">
                {data.displays.map(d => (
                  <Slider key={d.id} label={d.name || 'Monitor'} value={d.level} onCommit={v => apply(() => api.setBrightness(d.id, v))} />
                ))}
              </div>
            ) : <Note>No display accepts software brightness control. External monitors need DDC/CI enabled in their own menu.</Note>}
          </Card>
          <Card title="Power">
            <div className="space-y-3">
              {data.powerPlans.length ? (
                <label className="flex items-center gap-3">
                  <span className="w-40 shrink-0">Power plan</span>
                  <select className={inputClass} value={data.powerPlans.find(p => p.active)?.id ?? ''}
                    onChange={e => apply(() => api.setPowerPlan(e.target.value))}>
                    {data.powerPlans.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
              ) : <Note>Windows reports no selectable power plans.</Note>}
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={data.keepAwake} onChange={e => apply(() => api.setKeepAwake(e.target.checked))} />
                Keep PC and screen awake while CTRL is open
              </label>
              <Note>The Windows 11 “Power mode” slider is separate from power plans. Change it in Power settings.</Note>
            </div>
          </Card>
        </>
      )}
      <Card title="Windows settings">
        <div className="flex flex-wrap gap-2">
          {['wifi', 'bluetooth', 'display', 'sound', 'notifications', 'nightlight', 'power'].map(id => (
            <Button key={id} onClick={() => run(() => api.openSettings(id))}>{SETTINGS_PAGES[id]}</Button>
          ))}
        </div>
        <p className="mt-3 text-xs text-muted">These open Windows Settings, where the current state is shown.</p>
      </Card>
    </>
  )
}
