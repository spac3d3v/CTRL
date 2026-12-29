import { useState } from 'react'
import { search, toggle } from '../lib/format'
import type { App } from '../lib/types'
import { inputClass } from './ui'

export function AppPicker({ apps, selected, onChange }: { apps: App[]; selected: string[]; onChange: (ids: string[]) => void }) {
  const [query, setQuery] = useState('')
  return (
    <div>
      <input className={`${inputClass} mb-2 w-full`} aria-label="Search applications" placeholder="Search applications"
        value={query} onChange={e => setQuery(e.target.value)} />
      <div className="max-h-52 overflow-y-auto rounded-lg border border-line p-1">
        {search(apps, query, a => a.name).map(a => (
          <label key={a.id} className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-hover">
            <input type="checkbox" checked={selected.includes(a.id)} onChange={() => onChange(toggle(selected, a.id))} />
            <span className="truncate">{a.name}</span>
          </label>
        ))}
      </div>
    </div>
  )
}
