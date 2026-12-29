import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp } from 'lucide-react'
import { api } from '../lib/api'
import { bytes, duration, percent } from '../lib/format'
import { useHistory, useLoad } from '../lib/hooks'
import { SETTINGS_PAGES } from '../lib/settings'
import { useStore } from '../lib/store'
import type { Metrics } from '../lib/types'
import { AppTiles } from '../components/AppTiles'
import { Ring, Spark } from '../components/charts'
import { Button, Card, Meter, Note, State } from '../components/ui'

function Gauge({ title, value, detail, history }: { title: string; value: number | null; detail: string; history: number[] }) {
  return (
    <Card>
      <div className="flex items-center gap-4">
        {value === null
          ? <div className="grid size-24 shrink-0 place-items-center rounded-full border-8 border-line text-xs text-muted">N/A</div>
          : <Ring value={value} label={title} />}
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">{title}</h2>
          <p className="truncate text-xs text-muted" title={detail}>{detail}</p>
          {value !== null && <Spark values={history} max={100} className="mt-2" />}
        </div>
      </div>
    </Card>
  )
}

function Stat({ title, value, detail, children }: { title: string; value: ReactNode; detail?: string; children?: ReactNode }) {
  return (
    <Card>
      <h2 className="text-muted">{title}</h2>
      <p className="my-1 text-xl font-semibold tabular-nums">{value}</p>
      {children}
      {detail && <p className="mt-2 truncate text-xs text-muted" title={detail}>{detail}</p>}
    </Card>
  )
}

const memoryPercent = (m: Metrics) => percent(m.memoryUsed, m.memoryTotal)

export default function Overview() {
  const { config, run } = useStore()
  const metrics = useLoad(api.metrics, config.refreshMs)
  const apps = useLoad(() => api.apps())
  const m = metrics.data
  const cpu = useHistory(m, x => x.cpu)
  const memory = useHistory(m, memoryPercent)
  const gpu = useHistory(m, x => x.gpu ?? 0)
  const shows = (id: string) => config.cards.includes(id)
  const system = m?.disks.find(d => d.mount.startsWith('C:')) ?? m?.disks[0]
  const b = m?.battery

  return (
    <>
      <State loading={metrics.loading} error={metrics.error} />
      {m && <>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-3">
          {shows('cpu') && <Gauge title="CPU" value={m.cpu} detail={m.cpuName} history={cpu} />}
          {shows('memory') && <Gauge title="Memory" value={memoryPercent(m)} detail={`${bytes(m.memoryUsed)} of ${bytes(m.memoryTotal)}`} history={memory} />}
          {shows('gpu') && <Gauge title="GPU" value={m.gpu} detail={m.gpu === null ? 'No GPU counters reported' : 'Busiest GPU engine'} history={gpu} />}
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3">
          {shows('network') && <Stat title="Network" value={<span className="flex items-center gap-1"><ArrowDown size={15} aria-label="Download" />{bytes(m.download)}/s</span>}
            detail="All adapters"><p className="flex items-center gap-1 text-muted tabular-nums"><ArrowUp size={13} aria-label="Upload" />{bytes(m.upload)}/s</p></Stat>}
          {shows('disk') && (system
            ? <Stat title={`Disk ${system.mount}`} value={`${Math.round(percent(system.total - system.free, system.total))}%`} detail={`${bytes(system.free)} free`}>
                <Meter value={percent(system.total - system.free, system.total)} label="Disk used" /></Stat>
            : <Stat title="Disk" value="Unavailable" />)}
          {shows('power') && (b
            ? <Stat title="Battery" value={b.percent === null ? 'Unknown' : `${b.percent}%`}
                detail={[b.charging ? 'Charging' : b.onAc ? 'Plugged in' : 'On battery',
                  b.secondsLeft ? `${duration(b.secondsLeft)} left` : '', b.saver ? 'Energy saver on' : ''].filter(Boolean).join(' · ')}>
                {b.percent !== null && <Meter value={b.percent} label="Battery" />}</Stat>
            : <Stat title="Power" value="No battery" detail="None reported by Windows" />)}
          {shows('uptime') && <Stat title="Uptime" value={duration(m.uptime)} detail="Since last full start" />}
        </div>
      </>}

      <Card title="Quick actions">
        <div className="flex flex-wrap gap-2">
          {config.quickActions.map(id => <Button key={id} onClick={() => run(() => api.openSettings(id))}>{SETTINGS_PAGES[id]} settings</Button>)}
          {!config.quickActions.length && <Note>Add quick actions in Settings.</Note>}
        </div>
      </Card>

      <div className="grid gap-3 lg:grid-cols-2">
        {(['pinned', 'recent'] as const).map(kind => (
          <Card key={kind} title={kind === 'pinned' ? 'Pinned apps' : 'Recently launched'}>
            <State loading={apps.loading} error={apps.error}
              empty={!config[kind].length && (kind === 'pinned' ? 'Pin apps from the Apps page.'
                : config.trackRecent ? 'Nothing launched yet.' : 'Launch history is turned off.')}>
              <AppTiles ids={config[kind]} apps={apps.data ?? []} />
            </State>
          </Card>
        ))}
      </div>
    </>
  )
}
