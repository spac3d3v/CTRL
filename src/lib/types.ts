export interface Disk { mount: string; label: string; fileSystem: string; total: number; free: number; removable: boolean }
export interface Battery { percent: number | null; onAc: boolean | null; charging: boolean; secondsLeft: number | null; saver: boolean }
export interface Metrics { cpu: number; cpuName: string; memoryUsed: number; memoryTotal: number; gpu: number | null; disks: Disk[]; battery: Battery | null; uptime: number; download: number; upload: number }
export interface Process { pid: number; name: string; description: string | null; path: string | null; cpu: number; memory: number; started: number; protectedReason: string | null }
export interface Group { id: string; name: string; apps: string[] }
export interface Routine { id: string; name: string; apps: string[]; settings: string[] }
export interface Config {
  revision: number; accent: string
  theme: 'dark' | 'light' | 'system'; refreshMs: number; trackRecent: boolean; startMinimized: boolean
  startPage: string; cards: string[]; quickActions: string[]; pinned: string[]; recent: string[]
  groups: Group[]; routines: Routine[]
  widgets: string[]; widgetsOnTop: boolean; closeToTray: boolean
  shortcutSearch: string; shortcutWidgets: string; shortcutMute: string; shortcutPinned: boolean
  phoneAccess: boolean
}
export interface PhoneLink { url: string | null; qr: string | null; error: string | null }
export interface UpdateProgress { done: number; total: number | null; installing: boolean }
export type ProcessAct = 'close' | 'forceEnd' | 'slowDown' | 'normalSpeed'
export interface Outcome { done: number; failed: string[] }
export interface BoostStatus { active: boolean; notes: string[] }
export interface Tweak { id: string; on: boolean }
export interface App { id: string; name: string; location: string | null }
export interface Step { label: string; error: string | null }
export interface StartupEntry { id: string; name: string; command: string; source: string; enabled: boolean; editable: boolean }
export interface Controls {
  volume: { level: number; muted: boolean } | null; volumeError: string | null
  displays: { id: string; name: string; level: number }[]
  powerPlans: { id: string; name: string; active: boolean }[]
  keepAwake: boolean
}
export interface Entry { name: string; path: string; size: number; isDir: boolean }
export interface ScanReport { path: string; total: number; children: Entry[]; largest: Entry[]; skipped: number; truncated: boolean }
export interface CleanupLocation { id: string; label: string; path: string; minAgeDays: number }
export interface CleanupScan { scanId: number; files: { id: number; path: string; size: number }[]; total: number; truncated: boolean }
export interface CleanupResult { deleted: number; freed: number; failed: { path: string; reason: string }[] }
export interface Diagnostics { version: string; os: string; configPath: string; configWarning: string | null }
export interface DuplicateFolder { name: string; path: string }
export interface DuplicateGroup { size: number; files: { id: number; path: string; modified: number }[] }
export interface DuplicateScan { scanId: number; groups: DuplicateGroup[]; checked: number; skipped: number; truncated: boolean }
export interface DuplicateOutcome { removed: number; failed: { path: string; reason: string }[] }
export interface FileItem { name: string; path: string; isDir: boolean; size: number; modified: number; hidden: boolean }
export interface Listing { items: FileItem[]; truncated: boolean }
export interface Update { version: string; notes: string }
