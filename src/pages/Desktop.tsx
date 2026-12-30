import { api } from '../lib/api'
import { useLoad } from '../lib/hooks'
import { useStore } from '../lib/store'
import { WIDGET_NAMES } from '../Widget'
import { Button, Card, Note, State, inputClass } from '../components/ui'

const TWEAKS: Record<string, [string, string?]> = {
  darkApps: ['Dark mode for apps'],
  darkWindows: ['Dark mode for the taskbar and Start'],
  transparency: ['Transparency effects'],
  extensions: ['Show file name extensions'],
  hiddenFiles: ['Show hidden files in File Explorer'],
  taskbarLeft: ['Taskbar icons on the left'],
  taskView: ['Task view button on the taskbar'],
  seconds: ['Seconds in the taskbar clock', 'May need you to sign out and back in.'],
  endTask: ['“End task” when you right-click a taskbar app', 'Ending a task loses its unsaved work.'],
  clipboard: ['Clipboard history (Win+V)', 'Windows keeps what you copy until you turn this off or clear it.'],
}

export default function Desktop() {
  const { config, update, run, confirm, setConfig } = useStore()
  const tweaks = useLoad(api.tweaks, 5000)
  // Widgets can be closed from the desktop, so ask what is open now.
  const live = useLoad(api.config, 2000)
  const failed = useLoad(api.shortcutErrors, 3000)
  const open = live.data?.widgets ?? config.widgets
  const phone = useLoad(api.phoneLink, 3000)

  const widget = async (kind: string) => {
    await run(async () => setConfig({ ...config, widgets: await api.setWidget(kind, !open.includes(kind)) }))
    await live.reload()
  }
  const check = (label: string, checked: boolean, onChange: () => void, note?: string) => (
    <label key={label} className="flex items-start gap-2">
      <input type="checkbox" className="mt-1" checked={checked} onChange={onChange} />
      <span>{label}{note && <span className="block text-xs text-muted">{note}</span>}</span>
    </label>
  )
  const shortcut = (label: string, field: 'shortcutSearch' | 'shortcutWidgets' | 'shortcutMute', options: string[]) => (
    <label className="flex flex-wrap items-center gap-3">
      <span className="w-48">{label}</span>
      <select className={inputClass} value={config[field]} onChange={e => update({ [field]: e.target.value })}>
        {options.map(o => <option key={o} value={o}>{o || 'Off'}</option>)}
      </select>
      {failed.data?.includes(config[field]) && <span className="text-warn">Another program is using this.</span>}
    </label>
  )

  return (
    <>
      <Card title="Desktop widgets">
        <div className="mb-4 flex flex-wrap gap-2">
          {Object.entries(WIDGET_NAMES).map(([id, label]) => (
            <Button key={id} variant={open.includes(id) ? 'primary' : undefined} aria-pressed={open.includes(id)} onClick={() => widget(id)}>{label}</Button>
          ))}
        </div>
        {check('Keep widgets above other windows', config.widgetsOnTop, () => update({ widgetsOnTop: !config.widgetsOnTop }), 'Off keeps them on the desktop, behind your apps.')}
        <p className="mt-3 text-xs text-muted">Drag a widget by its top edge. Its place is remembered. While widgets are open, closing CTRL hides it next to the clock.</p>
      </Card>
      <Card title="Shortcuts that work everywhere">
        <div className="space-y-3">
          {shortcut('Search CTRL', 'shortcutSearch', ['Ctrl+Alt+Space', 'Alt+Shift+Space', 'Ctrl+Shift+Space', ''])}
          {shortcut('Show or hide widgets', 'shortcutWidgets', ['Ctrl+Alt+W', 'Ctrl+Shift+Alt+W', ''])}
          {shortcut('Mute or unmute', 'shortcutMute', ['Ctrl+Alt+M', 'Ctrl+Shift+Alt+M', ''])}
          {check('Ctrl+Shift+Alt+1 to 9 open your pinned apps', config.shortcutPinned, () => update({ shortcutPinned: !config.shortcutPinned }))}
          {check('Keep CTRL running next to the clock when I close it', config.closeToTray, () => update({ closeToTray: !config.closeToTray }), 'Shortcuts only work while CTRL is running. Quit from the icon by the clock.')}
        </div>
      </Card>
      <Card title="Watch this PC on your phone">
        {check('Turn on the phone view', config.phoneAccess, async () => { await update({ phoneAccess: !config.phoneAccess }); await phone.reload() },
          'View only: processor, memory, graphics, network, drives and battery.')}
        {config.phoneAccess && phone.data?.error && <p className="mt-2 text-danger">{phone.data.error}</p>}
        {config.phoneAccess && phone.data?.qr && phone.data.url && (
          <div className="mt-3 flex flex-wrap items-start gap-4">
            <img alt="QR code for the phone view" className="size-56 rounded-lg bg-white" src={`data:image/svg+xml,${encodeURIComponent(phone.data.qr)}`} />
            <div className="min-w-56 flex-1 space-y-2">
              <ol className="list-decimal pl-5">
                <li>Connect your phone to the same Wi-Fi as this PC.</li>
                <li>Scan the code with the phone camera.</li>
                <li>Use the browser menu, then “Add to Home screen”, to keep it like an app.</li>
              </ol>
              <p className="text-xs break-all text-muted select-text">{phone.data.url}</p>
              <p className="text-xs text-muted">If Windows Firewall asks, allow CTRL on private networks only. Use this on your own Wi-Fi: the connection is not encrypted, and anyone with the link can see these readings.</p>
              <div className="flex gap-2">
                <Button onClick={() => run(() => navigator.clipboard.writeText(phone.data!.url!), 'Link copied')}>Copy link</Button>
                <Button onClick={async () => { if (await confirm('Make a new link?', 'Phones using the old link will need to scan again.', 'New link')) { await run(api.newPhoneLink); await phone.reload() } }}>New link</Button>
              </div>
            </div>
          </div>
        )}
      </Card>
      <Card title="Windows preferences">
        <State loading={tweaks.loading} error={tweaks.error}>
          <div className="space-y-2">
            {tweaks.data?.map(t => TWEAKS[t.id] && check(TWEAKS[t.id][0], t.on,
              async () => { await run(() => api.setTweak(t.id, !t.on)); await tweaks.reload() }, TWEAKS[t.id][1]))}
          </div>
        </State>
        <div className="mt-3"><Note>These change your Windows account only, and you can switch them back here.</Note></div>
      </Card>
      <Card title="Quick actions">
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => run(() => api.systemAction('screenshot'))}>Screenshot</Button>
          <Button onClick={() => run(() => api.systemAction('lock'))}>Lock PC</Button>
          <Button onClick={async () => { if (await confirm('Put the PC to sleep?', 'Open apps stay as they are.', 'Sleep')) await run(() => api.systemAction('sleep')) }}>Sleep</Button>
          {Object.keys(config.pinned).length === 0 && <span className="self-center text-xs text-muted">Pin apps to use them in a widget or shortcut.</span>}
        </div>
      </Card>
    </>
  )
}
