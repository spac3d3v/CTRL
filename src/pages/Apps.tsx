import { useRef, useState } from 'react'
import { FolderOpen, Play, Star, Trash2 } from 'lucide-react'
import { api } from '../lib/api'
import { search, toggle } from '../lib/format'
import { useLoad } from '../lib/hooks'
import { useStore } from '../lib/store'
import type { App, Group, StartupEntry } from '../lib/types'
import { AppTiles } from '../components/AppTiles'
import { AppIcon } from '../components/AppIcon'
import { AppPicker } from '../components/pickers'
import { Button, Card, Note, State, Tabs, inputClass } from '../components/ui'

function Installed() {
  const { config, update, run, setConfig } = useStore()
  const [query, setQuery] = useState('')
  const refresh = useRef(false)
  const apps = useLoad(() => api.apps(refresh.current))
  const list = search(apps.data ?? [], query, a => a.name)
  const launch = async (a: App) => {
    if (await run(() => api.launch(a.id), `Opened ${a.name}`)) await run(async () => setConfig(await api.config()))
  }
  return (
    <Card title="Installed applications" aside={
      <div className="flex gap-2">
        <Button onClick={() => { refresh.current = true; void apps.reload() }}>Refresh</Button>
        <Button onClick={() => run(() => api.openSettings('apps'))}><Trash2 size={14} aria-hidden />Uninstall in Windows</Button>
      </div>
    }>
      <input className={`${inputClass} mb-3 w-full`} aria-label="Search applications" placeholder="Search applications"
        value={query} onChange={e => setQuery(e.target.value)} />
      <State loading={apps.loading} error={apps.error} empty={!list.length && 'No matching applications.'}>
        <ul className="divide-y divide-line">
          {list.map(a => (
            <li key={a.id} className="flex items-center gap-2 py-1.5">
              <AppIcon app={a} />
              <span className="min-w-0 flex-1 truncate">{a.name}</span>
              <Button variant="ghost" aria-label={`Pin ${a.name}`} aria-pressed={config.pinned.includes(a.id)}
                onClick={() => update({ pinned: toggle(config.pinned, a.id) })}>
                <Star size={15} className={config.pinned.includes(a.id) ? 'fill-accent text-accent' : ''} />
              </Button>
              <Button variant="ghost" aria-label={`Open location of ${a.name}`} disabled={!a.location}
                title={a.location ?? 'Windows does not report a location for this app'}
                onClick={() => run(() => api.openLocation(a.id))}><FolderOpen size={15} /></Button>
              <Button onClick={() => launch(a)} aria-label={`Launch ${a.name}`}><Play size={13} aria-hidden />Open</Button>
            </li>
          ))}
        </ul>
      </State>
    </Card>
  )
}

function Groups() {
  const { config, update, confirm } = useStore()
  const apps = useLoad(() => api.apps())
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<string>()
  const change = (id: string, patch: Partial<Group>) =>
    update({ groups: config.groups.map(g => (g.id === id ? { ...g, ...patch } : g)) })
  return (
    <>
      <form className="flex gap-2" onSubmit={e => {
        e.preventDefault()
        if (!name.trim()) return
        const id = crypto.randomUUID()
        void update({ groups: [...config.groups, { id, name: name.trim(), apps: [] }] })
        setEditing(id); setName('')
      }}>
        <input className={inputClass} aria-label="New group name" placeholder="New group name" maxLength={40} value={name} onChange={e => setName(e.target.value)} />
        <Button type="submit" variant="primary">Create group</Button>
      </form>
      {!config.groups.length && <Note>Groups collect related apps in one place.</Note>}
      <State loading={apps.loading} error={apps.error} />
      {config.groups.map(g => (
        <Card key={g.id} title={g.name} aside={
          <div className="flex gap-2">
            <Button onClick={() => setEditing(editing === g.id ? undefined : g.id)}>{editing === g.id ? 'Done' : 'Edit apps'}</Button>
            <Button variant="danger" onClick={async () => {
              if (await confirm('Delete group?', `“${g.name}” will be removed. No applications are affected.`, 'Delete'))
                void update({ groups: config.groups.filter(x => x.id !== g.id) })
            }}>Delete</Button>
          </div>
        }>
          {editing === g.id
            ? <AppPicker apps={apps.data ?? []} selected={g.apps} onChange={ids => change(g.id, { apps: ids })} />
            : g.apps.length ? <AppTiles ids={g.apps} apps={apps.data ?? []} /> : <Note>No apps in this group.</Note>}
        </Card>
      ))}
    </>
  )
}

function Startup() {
  const { run, confirm } = useStore()
  const entries = useLoad(api.startup)
  const change = async (e: StartupEntry) => {
    if (e.enabled && !(await confirm('Disable startup entry?',
      `${e.name} will no longer start when you sign in. The entry is kept and can be re-enabled.\n\n${e.command}`, 'Disable'))) return
    await run(() => api.setStartup(e.id, !e.enabled), `${e.name} ${e.enabled ? 'disabled' : 'enabled'}`)
    await entries.reload()
  }
  return (
    <Card title="Startup applications" aside={<Button onClick={() => run(() => api.openSettings('startup'))}>Windows startup settings</Button>}>
      <State loading={entries.loading} error={entries.error} empty={!entries.data?.length && 'No startup entries found.'}>
        <ul className="divide-y divide-line">
          {entries.data?.map(e => (
            <li key={e.id} className="flex items-center gap-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate">{e.name}</p>
                <p className="truncate text-xs text-muted" title={e.command}>{e.source} · {e.command}</p>
              </div>
              <span className={e.enabled ? 'text-accent' : 'text-muted'}>{e.enabled ? 'Enabled' : 'Disabled'}</span>
              <Button disabled={!e.editable} title={e.editable ? undefined : 'Needs administrator rights'} onClick={() => change(e)}>
                {e.enabled ? 'Disable' : 'Enable'}
              </Button>
            </li>
          ))}
        </ul>
      </State>
      <p className="mt-3 text-xs text-muted">Store apps and scheduled tasks that start at sign-in are not listed here.</p>
    </Card>
  )
}

const TABS = ['Installed', 'Groups', 'Startup'] as const
export default function Apps() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Installed')
  return (
    <>
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'Installed' ? <Installed /> : tab === 'Groups' ? <Groups /> : <Startup />}
    </>
  )
}
