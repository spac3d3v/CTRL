import { useEffect, useRef, useState } from 'react'
import { File, Folder } from 'lucide-react'
import { api } from '../lib/api'
import { bytes } from '../lib/format'
import type { FileItem } from '../lib/types'
import { Thumb } from './Thumb'
import { Button } from './ui'

/** Space preview. Arrows move through the list; Space or Escape closes. */
export function QuickLook({ item, onMove, onOpen, onClose }: {
  item: FileItem; onMove: (step: number) => void; onOpen: () => void; onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [text, setText] = useState<{ path: string; body: string }>()

  useEffect(() => { dialog.current?.showModal(); dialog.current?.focus() }, [])
  useEffect(() => {
    if (item.isDir) return
    let live = true
    // A short delay avoids reading files that are only being arrowed past.
    const timer = window.setTimeout(() => {
      api.previewText(item.path).then(body => { if (live && body) setText({ path: item.path, body }) }, () => {})
    }, 80)
    return () => { live = false; window.clearTimeout(timer) }
  }, [item.path, item.isDir])

  const body = text?.path === item.path ? text.body : undefined
  const Icon = item.isDir ? Folder : File
  return (
    <dialog ref={dialog} tabIndex={-1} onCancel={e => { e.preventDefault(); onClose() }}
      onClick={e => { if (e.target === dialog.current) onClose() }}
      onKeyDown={e => {
        const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key]
        if (e.key === ' ') onClose()
        else if (e.key === 'Enter') onOpen()
        else if (step) onMove(step)
        else return
        e.preventDefault()
      }}
      aria-label={`Preview of ${item.name}`}
      className="quicklook m-auto w-[min(52rem,90vw)] rounded-2xl border border-line bg-card p-0 text-text shadow-2xl">
      <header className="flex items-center gap-3 border-b border-line px-4 py-2">
        <p className="min-w-0 flex-1 truncate font-semibold">{item.name}</p>
        <Button onClick={onOpen}>Open</Button>
        <Button variant="ghost" onClick={onClose} aria-label="Close preview">✕</Button>
      </header>
      <div key={item.path} className="page h-[60vh]">
        {body
          ? <pre className="h-full overflow-auto p-4 text-xs whitespace-pre-wrap select-text">{body}</pre>
          : <Thumb id={`p:${item.modified}:${item.path}`} load={() => api.thumbnail(item.path, item.modified, true)}
              fallback={<Icon size={96} className="text-muted" />} className="h-full w-full p-4" />}
      </div>
      <footer className="border-t border-line px-4 py-2 text-xs text-muted">
        {item.isDir ? 'Folder' : bytes(item.size)} · {new Date(item.modified * 1000).toLocaleString()}
      </footer>
    </dialog>
  )
}
