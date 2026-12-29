import { api } from '../lib/api'
import { useStore } from '../lib/store'
import type { App } from '../lib/types'
import { AppIcon } from './AppIcon'

export function AppTiles({ ids, apps }: { ids: string[]; apps: App[] }) {
  const { run, setConfig } = useStore()
  const launch = async (a: App) => {
    if (await run(() => api.launch(a.id), `Opened ${a.name}`)) await run(async () => setConfig(await api.config()))
  }
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-2">
      {ids.map(id => apps.find(a => a.id === id)).filter((a): a is App => !!a).map(a => (
        <button key={a.id} type="button" onClick={() => launch(a)} title={`Launch ${a.name}`}
          className="flex items-center gap-2 rounded-lg border border-line p-2 text-left transition hover:bg-hover">
          <AppIcon app={a} />
          <span className="truncate">{a.name}</span>
        </button>
      ))}
    </div>
  )
}
