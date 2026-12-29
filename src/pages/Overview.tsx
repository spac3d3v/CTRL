import { api } from '../lib/api'
import { bytes, duration, percent } from '../lib/format'
import { useLoad } from '../lib/hooks'
import { SETTINGS_PAGES } from '../lib/settings'
import { useStore } from '../lib/store'
import { AppTiles } from '../components/AppTiles'
import { Button, Card, Meter, Note, State } from '../components/ui'

function Stat({ title, value, detail, meter }: { title: string; value: string; detail?: string; meter?: number }) {
  return (
    <Card>
      <h2 className="text-muted">{title}</h2>
      <p className="my-1 text-2xl font-semibold tabular-nums">{value}</p>
      {meter !== undefined && <Meter value={meter} label={title} />}
      {detail && <p className="mt-2 truncate text-xs text-muted" title={detail}>{detail}</p>}
    </Card>
  )
}

export default function Overview() {
  const { config, run } = useStore()
  const metrics = useLoad(api.metrics, config.refreshMs)
  const apps = useLoad(() => api.apps())
  const m = metrics.data
  const shows = (id: string) => config.cards.includes(id)
  const system = m?.disks.find(d => d.mount.startsWith('C:')) ?? m?.disks[0]
  const b = m?.battery

  return (
    <>
      <State loading={metrics.loading} error={metrics.error} />
      {m && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3">
          {shows('cpu') && <Stat title="CPU" value={`${Math.round(m.cpu)}%`} meter={m.cpu} detail={m.cpuName} />}
          {shows('memory') && <Stat title="Memory" value={`${Math.round(percent(m.memoryUsed, m.memoryTotal))}%`}
            meter={percent(m.memoryUsed, m.memoryTotal)} detail={`${bytes(m.memoryUsed)} of ${bytes(m.memoryTotal)}`} />}
          {shows('gpu') && (m.gpu === null
            ? <Stat title="GPU" value="Unavailable" detail="No GPU counters reported" />
            : <Stat title="GPU" value={`${Math.round(m.gpu)}%`} meter={m.gpu} detail="Busiest GPU engine" />)}
          {shows('disk') && (system
            ? <Stat title={`Disk ${system.mount}`} value={`${Math.round(percent(system.total - system.free, system.total))}%`}
                meter={percent(system.total - system.free, system.total)} detail={`${bytes(system.free)} free`} />
            : <Stat title="Disk" value="Unavailable" />)}
          {shows('power') && (b
            ? <Stat title="Battery" value={b.percent === null ? 'Unknown' : `${b.percent}%`} meter={b.percent ?? undefined}
                detail={[b.charging ? 'Charging' : b.onAc ? 'Plugged in' : 'On battery',
                  b.secondsLeft ? `${duration(b.secondsLeft)} left` : '', b.saver ? 'Energy saver on' : ''].filter(Boolean).join(' · ')} />
            : <Stat title="Power" value="No battery" detail="None reported by Windows" />)}
          {shows('uptime') && <Stat title="Uptime" value={duration(m.uptime)} detail="Since last full start" />}
        </div>
      )}

      <Card title="Quick actions">
        <div className="flex flex-wrap gap-2">
          {config.quickActions.map(id => (
            <Button key={id} onClick={() => run(() => api.openSettings(id))}>{SETTINGS_PAGES[id]} settings</Button>
          ))}
          {!config.quickActions.length && <Note>Add quick actions in Settings.</Note>}
        </div>
      </Card>

      {(['pinned', 'recent'] as const).map(kind => (
        <Card key={kind} title={kind === 'pinned' ? 'Pinned apps' : 'Recently launched from CTRL'}>
          <State loading={apps.loading} error={apps.error}
            empty={!config[kind].length && (kind === 'pinned' ? 'Pin apps from the Apps page.'
              : config.trackRecent ? 'Nothing launched yet.' : 'Launch history is turned off.')}>
            <AppTiles ids={config[kind]} apps={apps.data ?? []} />
          </State>
        </Card>
      ))}
    </>
  )
}
