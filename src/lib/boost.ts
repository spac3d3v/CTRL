import type { Process } from './types'

/** Programs CTRL recognises. `safe` means closing one loses no work and Windows carries on. */
const KNOWN: Record<string, { name: string; note: string; safe: boolean }> = {}
const add = (safe: boolean, note: string, list: string) => {
  for (const entry of list.split(',')) {
    const [exe, name] = entry.split('=')
    KNOWN[exe] = { name, note, safe }
  }
}
add(true, 'Chat app. You stop getting messages until you reopen it.', 'discord.exe=Discord,slack.exe=Slack,ms-teams.exe=Microsoft Teams,teams.exe=Microsoft Teams,telegram.exe=Telegram,whatsapp.exe=WhatsApp,skype.exe=Skype')
add(true, 'Game launcher. Close it only if you are not playing one of its games.', 'steam.exe=Steam,epicgameslauncher.exe=Epic Games,eadesktop.exe=EA app,battle.net.exe=Battle.net,upc.exe=Ubisoft Connect,galaxyclient.exe=GOG Galaxy,riotclientservices.exe=Riot Client')
add(true, 'Music or video player.', 'spotify.exe=Spotify,itunes.exe=iTunes,applemusic.exe=Apple Music')
add(true, 'Cloud sync. Files stop syncing until you reopen it.', 'onedrive.exe=OneDrive,dropbox.exe=Dropbox,googledrivefs.exe=Google Drive,icloudservices.exe=iCloud')
add(true, 'Helper that runs in the background.', 'adobearm.exe=Adobe updater,creative cloud.exe=Adobe Creative Cloud,ccxprocess.exe=Adobe helper,cortana.exe=Cortana,yourphone.exe=Phone Link,phoneexperiencehost.exe=Phone Link')
add(false, 'Web browser. Unsent forms and some tabs can be lost.', 'chrome.exe=Google Chrome,msedge.exe=Microsoft Edge,firefox.exe=Firefox,brave.exe=Brave,opera.exe=Opera')
add(false, 'May hold unsaved work.', 'winword.exe=Word,excel.exe=Excel,powerpnt.exe=PowerPoint,code.exe=Visual Studio Code,photoshop.exe=Photoshop,obs64.exe=OBS Studio,notepad.exe=Notepad')

export interface AppGroup {
  key: string; name: string; note: string; safe: boolean
  memory: number; cpu: number
  targets: { pid: number; started: number }[]
}

/** One row per program, biggest first. Protected processes never appear. */
export function groupApps(processes: Process[]): AppGroup[] {
  const groups = new Map<string, AppGroup>()
  for (const p of processes) {
    if (p.protectedReason || !p.path) continue
    const key = p.path.toLowerCase()
    let g = groups.get(key)
    if (!g) {
      const known = KNOWN[p.name.toLowerCase()]
      g = { key, name: known?.name ?? p.description ?? p.name, note: known?.note ?? 'CTRL does not know this program. Close it only if you do.', safe: known?.safe ?? false, memory: 0, cpu: 0, targets: [] }
      groups.set(key, g)
    }
    g.memory += p.memory
    g.cpu += p.cpu
    g.targets.push({ pid: p.pid, started: p.started })
  }
  return [...groups.values()].sort((a, b) => b.memory - a.memory)
}

export interface Finding { title: string; advice: string; page?: string }

export interface Readings {
  cpu: number; memoryPercent: number; uptime: number
  disks: { mount: string; free: number; total: number }[]
  startupOn: number
  plan?: string
  busiest?: { name: string; cpu: number }
}

/** Ordinary causes of a slow PC that can be seen without guessing. */
export function speedCheck(r: Readings): Finding[] {
  const out: Finding[] = []
  if (r.memoryPercent >= 85) out.push({ title: `Memory is ${Math.round(r.memoryPercent)}% full`, advice: 'Close apps you are not using, below.' })
  if (r.busiest && r.busiest.cpu >= 25) out.push({ title: `${r.busiest.name} is using ${Math.round(r.busiest.cpu)}% of the processor`, advice: 'Slow it down or close it below, if you are not waiting for it.' })
  else if (r.cpu >= 80) out.push({ title: `Processor is ${Math.round(r.cpu)}% busy`, advice: 'Check the Performance page to see what is working.', page: 'performance' })
  for (const d of r.disks) {
    if (d.total && d.free / d.total < 0.1) out.push({ title: `Drive ${d.mount} is nearly full`, advice: 'Windows slows down without spare space. See what is taking it.', page: 'storage' })
  }
  if (r.startupOn > 6) out.push({ title: `${r.startupOn} programs start with Windows`, advice: 'Turn off the ones you do not need straight away.', page: 'automation' })
  if (r.plan && /saver/i.test(r.plan)) out.push({ title: 'Power saver is on', advice: 'It holds the processor back. Change the plan in Quick Controls.', page: 'controls' })
  if (r.uptime > 7 * 86400) out.push({ title: `This PC has been on for ${Math.floor(r.uptime / 86400)} days`, advice: 'Use Restart, not Shut down, to start completely fresh.' })
  return out
}
