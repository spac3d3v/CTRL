import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { bytes } from '../lib/format'
import { useHistory, useLoad } from '../lib/hooks'
import { useStore } from '../lib/store'
import { focusTimer, useTimer } from '../lib/timer'
import { clock, password, type CharSet } from '../lib/tools'
import { Spark } from '../components/charts'
import { Button, Card, Note, State, inputClass } from '../components/ui'

function Network() {
  const { config } = useStore()
  const metrics = useLoad(api.metrics, config.refreshMs)
  const down = useHistory(metrics.data, m => m.download)
  const up = useHistory(metrics.data, m => m.upload)
  return (
    <Card title="Network speed">
      <State loading={metrics.loading} error={metrics.error}>
        <div className="grid grid-cols-2 gap-4">
          {([['Download', down], ['Upload', up]] as const).map(([label, values]) => (
            <div key={label}>
              <p className="text-muted">{label}</p>
              <p className="text-xl font-semibold tabular-nums">{bytes(values.at(-1) ?? 0)}/s</p>
              <Spark values={values} />
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted">Current traffic across all adapters. This is not a speed test.</p>
      </State>
    </Card>
  )
}

function Timer() {
  const left = useTimer()
  return (
    <Card title="Focus timer">
      <p className="mb-3 text-4xl font-semibold tabular-nums">{left ? clock(left) : 'Ready'}</p>
      <div className="flex flex-wrap gap-2">
        {[5, 15, 25, 50].map(m => <Button key={m} onClick={() => focusTimer.start(m)}>{m} min</Button>)}
        <Button variant="danger" disabled={!left} onClick={focusTimer.stop}>Stop</Button>
      </div>
      <p className="mt-2 text-xs text-muted">Runs while CTRL is open and shows a message inside CTRL when it ends.</p>
    </Card>
  )
}

const SET_NAMES: Record<CharSet, string> = { lower: 'a-z', upper: 'A-Z', digits: '2-9', symbols: '!@#' }

function Passwords() {
  const { run } = useStore()
  const [length, setLength] = useState(20)
  const [sets, setSets] = useState<CharSet[]>(['lower', 'upper', 'digits', 'symbols'])
  const [value, setValue] = useState('')
  const make = () => setValue(password(length, sets))
  useEffect(make, [length, sets])
  return (
    <Card title="Password generator">
      <p className="mb-3 min-h-10 rounded-lg border border-line bg-bg px-3 py-2 font-mono break-all select-text">{value || 'Choose at least one set.'}</p>
      <label className="mb-2 flex items-center gap-3">Length
        <input type="range" min={8} max={64} value={length} onChange={e => setLength(Number(e.target.value))} className="flex-1" />
        <span className="w-6 tabular-nums">{length}</span>
      </label>
      <div className="mb-3 flex flex-wrap gap-4">
        {(Object.keys(SET_NAMES) as CharSet[]).map(s => (
          <label key={s} className="flex items-center gap-1.5">
            <input type="checkbox" checked={sets.includes(s)} onChange={() => setSets(sets.includes(s) ? sets.filter(x => x !== s) : [...sets, s])} />{SET_NAMES[s]}
          </label>
        ))}
      </div>
      <div className="flex gap-2">
        <Button variant="primary" disabled={!value} onClick={() => run(() => navigator.clipboard.writeText(value), 'Password copied')}>Copy</Button>
        <Button onClick={make}>New one</Button>
      </div>
      <p className="mt-2 text-xs text-muted">Made on this PC and not saved. Windows clipboard history may keep what you copy.</p>
    </Card>
  )
}

function Checksum() {
  const { run } = useStore()
  const [path, setPath] = useState('')
  const [expected, setExpected] = useState('')
  const [result, setResult] = useState<{ path: string; hash: string }>()
  const [busy, setBusy] = useState(false)
  const check = async () => {
    setBusy(true); setResult(undefined)
    // Explorer's "Copy as path" wraps the path in quotes.
    const target = path.trim().replace(/^"|"$/g, '')
    await run(async () => setResult({ path: target, hash: await api.sha256(target) }))
    setBusy(false)
  }
  const wanted = expected.trim().toLowerCase()
  return (
    <Card title="Check a download (SHA-256)">
      <form className="space-y-2" onSubmit={e => { e.preventDefault(); void check() }}>
        <input className={`${inputClass} w-full`} aria-label="File path" placeholder="Paste the file's path (in Explorer: Copy as path)" value={path} onChange={e => setPath(e.target.value)} />
        <input className={`${inputClass} w-full`} aria-label="Expected SHA-256" placeholder="Expected value (optional)" value={expected} onChange={e => setExpected(e.target.value)} />
        <Button type="submit" variant="primary" disabled={!path.trim() || busy}>{busy ? 'Reading…' : 'Calculate'}</Button>
      </form>
      {result && (
        <div className="mt-3" role="status">
          <p className="font-mono text-xs break-all select-text">{result.hash}</p>
          {wanted && (result.hash === wanted
            ? <p className="mt-1 text-good">Matches the expected value.</p>
            : <Note tone="danger">Does not match. Do not trust this file.</Note>)}
        </div>
      )}
    </Card>
  )
}

const NOTES = 'ctrl.notes'
function Notes() {
  const [text, setText] = useState(() => { try { return localStorage.getItem(NOTES) ?? '' } catch { return '' } })
  const [failed, setFailed] = useState(false)
  const change = (value: string) => {
    setText(value)
    try { localStorage.setItem(NOTES, value); setFailed(false) } catch { setFailed(true) }
  }
  return (
    <Card title="Quick notes" className="md:col-span-2">
      <textarea className={`${inputClass} h-40 w-full resize-y select-text`} aria-label="Quick notes" maxLength={20000}
        placeholder="Jot something down. It saves as you type, on this PC only." value={text} onChange={e => change(e.target.value)} />
      {failed && <Note tone="warn">These notes could not be saved.</Note>}
    </Card>
  )
}

export default function Tools() {
  return (
    <div className="grid items-start gap-3 md:grid-cols-2">
      <Network /><Timer /><Passwords /><Checksum /><Notes />
    </div>
  )
}
