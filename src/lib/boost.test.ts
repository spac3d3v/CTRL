import { describe, expect, it } from 'vitest'
import { groupApps, speedCheck } from './boost'
import type { Process } from './types'

const p = (pid: number, name: string, memory: number, protectedReason: string | null = null) =>
  ({ pid, name, description: null, path: `C:\\a\\${name}`, cpu: 1, memory, started: 5, protectedReason }) as Process

describe('boost', () => {
  it('groups a program and leaves protected processes out', () => {
    const groups = groupApps([p(1, 'Discord.exe', 10), p(2, 'Discord.exe', 20), p(3, 'game.exe', 5), p(4, 'lsass.exe', 99, 'Critical')])
    expect(groups.map(g => [g.name, g.memory, g.targets.length, g.safe])).toEqual([['Discord', 30, 2, true], ['game.exe', 5, 1, false]])
  })
  it('reports only real problems', () => {
    const fine = { cpu: 10, memoryPercent: 40, uptime: 3600, disks: [{ mount: 'C:', free: 50, total: 100 }], startupOn: 2, plan: 'Balanced' }
    expect(speedCheck(fine)).toEqual([])
    expect(speedCheck({ ...fine, memoryPercent: 92, disks: [{ mount: 'C:', free: 5, total: 100 }], plan: 'Power saver' })).toHaveLength(3)
  })
})
