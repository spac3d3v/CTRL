import { useState } from 'react'
import { api } from '../lib/api'
import { bytes, toggle } from '../lib/format'
import { useLoad } from '../lib/hooks'
import { useStore } from '../lib/store'
import type { DuplicateOutcome, DuplicateScan } from '../lib/types'
import { Button, Card, Note, State, inputClass } from '../components/ui'

export default function Duplicates() {
  const { run, confirm } = useStore()
  const folders = useLoad(api.duplicateFolders)
  const [chosen, setChosen] = useState<string[]>([])
  const [other, setOther] = useState('')
  const [scan, setScan] = useState<DuplicateScan>()
  const [ticked, setTicked] = useState<Set<number>>(new Set())
  const [outcome, setOutcome] = useState<DuplicateOutcome>()
  const [busy, setBusy] = useState<'scan' | 'remove'>()

  const paths = [...chosen, ...(other.trim() ? [other.trim()] : [])]
  const selected = scan?.groups.flatMap(g => g.files.filter(f => ticked.has(f.id)).map(() => g.size)) ?? []
  const size = selected.reduce((a, b) => a + b, 0)
  const emptied = scan?.groups.some(g => g.files.every(f => ticked.has(f.id)))

  const start = async () => {
    setBusy('scan'); setScan(undefined); setOutcome(undefined); setTicked(new Set())
    await run(async () => setScan(await api.duplicateScan(paths)))
    setBusy(undefined)
  }
  const remove = async () => {
    if (!scan || !(await confirm('Move copies to the Recycle Bin?',
      `${selected.length} files (${bytes(size)}) will be moved. At least one copy of each stays where it is.`, 'Move to Recycle Bin'))) return
    setBusy('remove')
    await run(async () => {
      setOutcome(await api.duplicateRemove(scan.scanId, [...ticked]))
      setScan(undefined); setTicked(new Set())
    })
    setBusy(undefined)
  }
  const flip = (id: number) => setTicked(old => {
    const next = new Set(old)
    if (!next.delete(id)) next.add(id)
    return next
  })

  return (
    <Card title="Duplicate cleaner">
      <State loading={folders.loading} error={folders.error}>
        <div className="mb-3 flex flex-wrap gap-4">
          {folders.data?.map(f => (
            <label key={f.path} className="flex items-center gap-2" title={f.path}>
              <input type="checkbox" checked={chosen.includes(f.path)} onChange={() => setChosen(toggle(chosen, f.path))} />{f.name}
            </label>
          ))}
        </div>
      </State>
      <input className={`${inputClass} mb-3 w-full`} aria-label="Another folder to search" placeholder="Another folder, for example D:\Photos"
        value={other} onChange={e => setOther(e.target.value)} />
      {busy === 'scan'
        ? <div className="flex items-center gap-3"><Button onClick={() => run(api.duplicateCancel)}>Stop</Button><Note>Comparing file contents…</Note></div>
        : <Button variant="primary" disabled={!paths.length || !!busy} onClick={start}>Find duplicates</Button>}
      <p className="mt-2 text-xs text-muted">System, application and cloud-synced files are skipped. Nothing is ticked for you.</p>

      {scan && (
        <div className="mt-4 space-y-3">
          <p>Checked {scan.checked} files and found {scan.groups.length} sets of duplicates. {scan.skipped > 0 && `${scan.skipped} items skipped.`}</p>
          {scan.truncated && <Note tone="warn">The results are incomplete: the scan was stopped or reached its limit.</Note>}
          {scan.groups.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <p className="mr-auto">{selected.length} ticked · <strong>{bytes(size)}</strong></p>
              <Button onClick={() => setTicked(new Set(scan.groups.flatMap(g => g.files.slice(1).map(f => f.id))))}>Tick all but the oldest</Button>
              <Button disabled={!ticked.size} onClick={() => setTicked(new Set())}>Clear</Button>
              <Button variant="danger" disabled={!selected.length || emptied || !!busy} onClick={remove}>
                {busy === 'remove' ? 'Moving…' : 'Move to Recycle Bin…'}
              </Button>
            </div>
          )}
          {emptied && <Note tone="warn">Untick one file in each set so a copy is kept.</Note>}
          <div className="max-h-96 space-y-2 overflow-y-auto">
            {scan.groups.map(g => (
              <fieldset key={g.files[0].id} className="rounded-lg border border-line p-2">
                <legend className="px-1 text-xs text-muted">{g.files.length} copies · {bytes(g.size)} each</legend>
                {g.files.map(f => (
                  <div key={f.id} className="flex items-center gap-2 py-0.5">
                    <label className="flex min-w-0 flex-1 items-center gap-2">
                      <input type="checkbox" checked={ticked.has(f.id)} onChange={() => flip(f.id)} />
                      <span className="truncate text-xs" title={f.path}>{f.path}</span>
                    </label>
                    <span className="text-xs text-muted">{new Date(f.modified * 1000).toLocaleDateString()}</span>
                    <Button variant="ghost" onClick={() => run(() => api.reveal(f.path))}>Show</Button>
                  </div>
                ))}
              </fieldset>
            ))}
          </div>
        </div>
      )}
      {outcome && (
        <div className="mt-4" role="status">
          <p>Moved {outcome.removed} files to the Recycle Bin. Space is freed when you empty it.</p>
          {outcome.failed.length > 0 && (
            <ul className="mt-1 max-h-40 overflow-y-auto text-xs text-warn">
              {outcome.failed.map(f => <li key={f.path}>{f.path}: {f.reason}</li>)}
            </ul>
          )}
        </div>
      )}
    </Card>
  )
}
