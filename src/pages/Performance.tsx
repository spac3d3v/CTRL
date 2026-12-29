import { useState } from 'react'
import { api } from '../lib/api'
import { bytes, percent, search } from '../lib/format'
import { useLoad } from '../lib/hooks'
import { useStore } from '../lib/store'
import type { Process } from '../lib/types'
import { Button, Card, Meter, State, inputClass } from '../components/ui'

type Sort = 'cpu' | 'memory' | 'name'

export default function Performance() {
  const { config, run, confirm } = useStore()
  const metrics = useLoad(api.metrics, config.refreshMs)
  const processes = useLoad(api.processes, Math.max(config.refreshMs, 2000))
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<Sort>('cpu')
  const [all, setAll] = useState(false)
  const m = metrics.data

  const rows = search(processes.data ?? [], query, p => `${p.name} ${p.description ?? ''} ${p.pid}`)
    .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name) : b[sort] - a[sort]))

  const end = async (p: Process) => {
    const ok = await confirm('End this process?',
      `${p.description ?? p.name} (PID ${p.pid})\n\nUnsaved work in it may be lost, and other programs that depend on it may misbehave.`, 'End process')
    if (!ok) return
    await run(() => api.terminate(p.pid, p.started), `Ended ${p.name}`)
    await processes.reload()
  }

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        {[['CPU', m?.cpu], ['Memory', m && percent(m.memoryUsed, m.memoryTotal)]].map(([label, v]) => (
          <Card key={label as string} title={label as string} aside={<span className="tabular-nums">{typeof v === 'number' ? `${Math.round(v)}%` : '—'}</span>}>
            <Meter value={typeof v === 'number' ? v : 0} label={label as string} />
          </Card>
        ))}
      </div>
      <Card title={`Processes${processes.data ? ` (${processes.data.length})` : ''}`} aside={
        <input className={inputClass} aria-label="Search processes" placeholder="Name or PID" value={query} onChange={e => setQuery(e.target.value)} />
      }>
        <State loading={processes.loading} error={processes.error} empty={!rows.length && 'No matching processes.'}>
          <table className="w-full table-fixed text-left">
            <thead className="text-xs text-muted">
              <tr>
                {([['name', 'Process', ''], [null, 'PID', 'w-16'], ['cpu', 'CPU', 'w-16'], ['memory', 'Memory', 'w-24']] as const).map(([key, label, width]) => (
                  <th key={label} className={`${width} py-1 font-medium`} aria-sort={key === sort ? (key === 'name' ? 'ascending' : 'descending') : undefined}>
                    {key ? <button type="button" className={sort === key ? 'text-accent' : ''} onClick={() => setSort(key)}>{label}</button> : label}
                  </th>
                ))}
                <th className="w-24"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {(all ? rows : rows.slice(0, 60)).map(p => (
                <tr key={p.pid} className="border-t border-line hover:bg-hover">
                  <td className="py-1.5 pr-2">
                    <p className="truncate">{p.description ?? p.name}</p>
                    <p className="truncate text-xs text-muted" title={p.path ?? undefined}>{p.name}</p>
                  </td>
                  <td className="tabular-nums">{p.pid}</td>
                  <td className="tabular-nums">{p.cpu.toFixed(1)}%</td>
                  <td className="tabular-nums">{bytes(p.memory)}</td>
                  <td className="text-right">
                    {p.protectedReason
                      ? <span className="text-xs text-muted" title={p.protectedReason}>Protected<span className="sr-only">: {p.protectedReason}</span></span>
                      : <Button variant="danger" onClick={() => end(p)} aria-label={`End ${p.name}`}>End</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > 60 && (
            <Button variant="ghost" className="mt-2 w-full" onClick={() => setAll(!all)}>{all ? 'Show top 60' : `Show all ${rows.length}`}</Button>
          )}
        </State>
      </Card>
    </>
  )
}
