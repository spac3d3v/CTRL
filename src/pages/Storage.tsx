import { useState } from 'react'
import { api } from '../lib/api'
import { bytes, percent, toggle } from '../lib/format'
import { useLoad } from '../lib/hooks'
import { useStore } from '../lib/store'
import Duplicates from './Duplicates'
import type { CleanupResult, CleanupScan, Entry, ScanReport } from '../lib/types'
import { Button, Card, Meter, Note, State, Tabs, inputClass } from '../components/ui'

function Explorer({ start }: { start: string }) {
  const { run } = useStore()
  const [path, setPath] = useState(start)
  const [report, setReport] = useState<ScanReport>()
  const [busy, setBusy] = useState(false)
  const scan = async (target: string) => {
    setBusy(true); setPath(target)
    await run(async () => setReport(await api.scanFolder(target)))
    setBusy(false)
  }
  const up = report?.path.replace(/\\[^\\]+\\?$/, '\\')
  const row = (e: Entry, showPath: boolean) => (
    <li key={e.path} className="flex items-center gap-2 py-1.5">
      <span className="min-w-0 flex-1 truncate" title={e.path}>{showPath ? e.path : e.name}{e.isDir && '\\'}</span>
      <span className="tabular-nums text-muted">{bytes(e.size)}</span>
      {e.isDir && <Button variant="ghost" disabled={busy} onClick={() => scan(e.path)}>Explore</Button>}
      <Button variant="ghost" onClick={() => run(() => api.reveal(e.path))}>Show</Button>
    </li>
  )
  return (
    <Card title="Find large files and folders">
      <form className="mb-3 flex gap-2" onSubmit={e => { e.preventDefault(); void scan(path) }}>
        <input className={`${inputClass} min-w-0 flex-1`} aria-label="Folder to scan" value={path} onChange={e => setPath(e.target.value)} />
        {busy
          ? <Button onClick={() => run(api.cancelScan)}>Stop</Button>
          : <Button type="submit" variant="primary">Scan</Button>}
        <Button disabled={busy || !report || up === report.path} onClick={() => scan(up!)}>Up</Button>
      </form>
      {busy && <Note>Scanning… large drives can take several minutes.</Note>}
      {!busy && !report && <Note>Scanning only reads names and sizes. Nothing is changed.</Note>}
      {!busy && report && (
        <>
          <p className="mb-2">{bytes(report.total)} in {report.path}</p>
          {report.truncated && <Note tone="warn">The scan stopped early, so totals are incomplete.</Note>}
          {report.skipped > 0 && <Note>{report.skipped} items skipped (links, cloud placeholders or no permission).</Note>}
          <ul className="max-h-80 divide-y divide-line overflow-y-auto">{report.children.map(e => row(e, false))}</ul>
          <h3 className="mt-4 mb-1 font-semibold">Largest files</h3>
          <ul className="divide-y divide-line">{report.largest.map(e => row(e, true))}</ul>
        </>
      )}
    </Card>
  )
}

function Cleanup() {
  const { run, confirm } = useStore()
  const locations = useLoad(api.cleanupLocations)
  const [selected, setSelected] = useState<string[]>([])
  const [scan, setScan] = useState<CleanupScan>()
  const [files, setFiles] = useState<Set<number>>(new Set())
  const [result, setResult] = useState<CleanupResult>()
  const [busy, setBusy] = useState(false)
  const chosen = scan?.files.filter(f => files.has(f.id)) ?? []
  const size = chosen.reduce((n, f) => n + f.size, 0)

  const start = async () => {
    setBusy(true); setResult(undefined); setScan(undefined)
    await run(async () => {
      const s = await api.cleanupScan(selected)
      setScan(s); setFiles(new Set(s.files.map(f => f.id)))
    })
    setBusy(false)
  }
  const remove = async () => {
    if (!scan || !(await confirm('Permanently delete files?',
      `${chosen.length} files (${bytes(size)}) will be deleted. They do not go to the Recycle Bin.`, 'Delete files'))) return
    setBusy(true)
    await run(async () => { setResult(await api.cleanupDelete(scan.scanId, chosen.map(f => f.id))); setScan(undefined) })
    setBusy(false)
  }

  return (
    <Card title="Cleanup assistant">
      <State loading={locations.loading} error={locations.error} empty={!locations.data?.length && 'No cleanup locations found.'}>
        {locations.data?.map(l => (
          <label key={l.id} className="mb-2 flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={selected.includes(l.id)} onChange={() => setSelected(toggle(selected, l.id))} />
            <span><span className="block">{l.label}</span>
              <span className="text-xs break-all text-muted">{l.path} · files older than {l.minAgeDays} day{l.minAgeDays > 1 && 's'}</span></span>
          </label>
        ))}
        <Button variant="primary" disabled={!selected.length || busy} onClick={start}>{busy ? 'Working…' : 'Scan selected'}</Button>
      </State>
      {scan && (scan.files.length === 0 ? <div className="mt-3"><Note>Nothing old enough to remove.</Note></div> : (
        <div className="mt-4">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <p className="mr-auto">{chosen.length} of {scan.files.length} selected · <strong>{bytes(size)}</strong> of {bytes(scan.total)}</p>
            <Button onClick={() => setFiles(new Set(files.size ? [] : scan.files.map(f => f.id)))}>{files.size ? 'Clear' : 'Select all'}</Button>
            <Button variant="danger" disabled={!chosen.length || busy} onClick={remove}>Delete selected…</Button>
          </div>
          {scan.truncated && <Note tone="warn">Only the first 5,000 files are listed.</Note>}
          <ul className="max-h-72 overflow-y-auto rounded-lg border border-line p-1">
            {scan.files.map(f => (
              <li key={f.id}>
                <label className="flex items-center gap-2 rounded px-2 py-0.5 hover:bg-hover">
                  <input type="checkbox" checked={files.has(f.id)} onChange={() => {
                    const next = new Set(files); if (!next.delete(f.id)) next.add(f.id); setFiles(next)
                  }} />
                  <span className="min-w-0 flex-1 truncate text-xs" title={f.path}>{f.path}</span>
                  <span className="text-xs text-muted">{bytes(f.size)}</span>
                </label>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {result && (
        <div className="mt-4" role="status">
          <p>Deleted {result.deleted} files, freeing {bytes(result.freed)}.</p>
          {result.failed.length > 0 && (
            <details className="mt-1 text-muted">
              <summary>{result.failed.length} files were left in place (in use, changed or no permission)</summary>
              <ul className="max-h-40 overflow-y-auto text-xs">{result.failed.map(f => <li key={f.path}>{f.path}: {f.reason}</li>)}</ul>
            </details>
          )}
        </div>
      )}
    </Card>
  )
}

const TABS = ['Drives', 'Explorer', 'Cleanup', 'Duplicates'] as const
export default function Storage() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Drives')
  const [start, setStart] = useState('C:\\')
  const disks = useLoad(api.disks)
  return (
    <>
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'Drives' && (
        <State loading={disks.loading} error={disks.error} empty={!disks.data?.length && 'No drives reported.'}>
          {disks.data?.map(d => (
            <Card key={d.mount} title={`${d.label || (d.removable ? 'Removable drive' : 'Local disk')} (${d.mount})`}
              aside={<Button onClick={() => { setStart(d.mount); setTab('Explorer') }}>Explore</Button>}>
              <Meter value={percent(d.total - d.free, d.total)} label={`${d.mount} used`} />
              <p className="mt-2 text-muted">{bytes(d.free)} free of {bytes(d.total)} · {Math.round(percent(d.total - d.free, d.total))}% used · {d.fileSystem}</p>
            </Card>
          ))}
        </State>
      )}
      {tab === 'Explorer' && <Explorer start={start} />}
      {tab === 'Cleanup' && <Cleanup />}
      {tab === 'Duplicates' && <Duplicates />}
    </>
  )
}
