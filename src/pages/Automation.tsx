import { useState } from 'react'
import { Play } from 'lucide-react'
import { api } from '../lib/api'
import { toggle } from '../lib/format'
import { useLoad } from '../lib/hooks'
import { SETTINGS_PAGES } from '../lib/settings'
import { useStore } from '../lib/store'
import type { Routine, Step } from '../lib/types'
import { AppPicker } from '../components/pickers'
import { Button, Card, State, inputClass } from '../components/ui'

export default function Automation() {
  const { config, update, confirm, run, setConfig } = useStore()
  const apps = useLoad(() => api.apps())
  const [draft, setDraft] = useState<Routine>()
  const [running, setRunning] = useState<string>()
  const [log, setLog] = useState<{ id: string; steps: Step[] }>()

  const start = async (r: Routine) => {
    setRunning(r.id); setLog(undefined)
    await run(async () => setLog({ id: r.id, steps: await api.runRoutine(r.id) }))
    await run(async () => setConfig(await api.config()))
    setRunning(undefined)
  }
  const save = async () => {
    if (!draft) return
    const exists = config.routines.some(r => r.id === draft.id)
    const saved = await update({ routines: exists ? config.routines.map(r => (r.id === draft.id ? draft : r)) : [...config.routines, draft] })
    if (saved) setDraft(undefined)
  }

  if (draft) return (
    <Card title="Edit routine">
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); void save() }}>
        <label className="block">Name
          <input className={`${inputClass} mt-1 block w-72`} required maxLength={40} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
        </label>
        <fieldset><legend className="mb-1">Apps to launch</legend>
          <State loading={apps.loading} error={apps.error}>
            <AppPicker apps={apps.data ?? []} selected={draft.apps} onChange={ids => setDraft({ ...draft, apps: ids })} />
          </State>
        </fieldset>
        <fieldset><legend className="mb-1">Settings pages to open</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {Object.entries(SETTINGS_PAGES).map(([id, label]) => (
              <label key={id} className="flex items-center gap-1.5">
                <input type="checkbox" checked={draft.settings.includes(id)} onChange={() => setDraft({ ...draft, settings: toggle(draft.settings, id) })} />{label}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex gap-2">
          <Button type="submit" variant="primary">Save routine</Button>
          <Button onClick={() => setDraft(undefined)}>Cancel</Button>
        </div>
      </form>
    </Card>
  )

  return (
    <>
      <Button variant="primary" onClick={() => setDraft({ id: crypto.randomUUID(), name: '', apps: [], settings: [] })}>New routine</Button>
      {!config.routines.length && <p className="text-muted">No routines yet.</p>}
      {config.routines.map(r => {
        const empty = !r.apps.length && !r.settings.length
        const names = [...r.apps.map(id => apps.data?.find(a => a.id === id)?.name ?? 'Missing app'), ...r.settings.map(s => `${SETTINGS_PAGES[s]} settings`)]
        return (
          <Card key={r.id} title={r.name} aside={
            <div className="flex gap-2">
              <Button variant="primary" disabled={empty || !!running} onClick={() => start(r)}><Play size={13} aria-hidden />{running === r.id ? 'Running…' : 'Run'}</Button>
              <Button onClick={() => setDraft(r)}>Edit</Button>
              <Button variant="danger" onClick={async () => {
                if (await confirm('Delete routine?', `“${r.name}” will be removed.`, 'Delete'))
                  void update({ routines: config.routines.filter(x => x.id !== r.id) })
              }}>Delete</Button>
            </div>
          }>
            <p className="text-muted">{empty ? 'Empty. Edit it to add apps or settings pages.' : names.join(' · ')}</p>
            {log?.id === r.id && (
              <ul className="mt-2" role="status">
                {log.steps.map((s, i) => <li key={i} className={s.error ? 'text-danger' : ''}>{s.label}: {s.error ?? 'started'}</li>)}
              </ul>
            )}
          </Card>
        )
      })}
    </>
  )
}
