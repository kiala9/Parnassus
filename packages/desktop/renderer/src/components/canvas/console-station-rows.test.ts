import { describe, it, expect } from 'vitest'
import { buildStations } from './build-stations'
import { deriveConsoleStationRows } from './console-station-rows'

describe('deriveConsoleStationRows', () => {
  it('marks the current station and labels roles', () => {
    const st = buildStations({ phase: 'writing' })
    const rows = deriveConsoleStationRows(st, 'writing', true)
    const write = rows.find((r) => r.id === 'write')!
    expect(write.state).toBe('current')
    expect(write.role).toBe('WRITER')
    expect(rows.find((r) => r.id === 'plan')!.state).toBe('done')
    expect(rows.find((r) => r.id === 'audit')!.state).toBe('pending')
    expect(rows.find((r) => r.id === 'audit')!.role).toBe('AUDITOR')
  })

  it('renders the 后处理 divider before the first postProcess station', () => {
    const rows = deriveConsoleStationRows(buildStations({ phase: 'writing' }), 'writing', true)
    expect(rows.find((r) => r.id === 'extract')!.postDivider).toBe(true)
    expect(rows.find((r) => r.id === 'reconcile')!.postDivider).toBe(false)
  })

  it('relabels 写作→修订 when the write station is returned', () => {
    const st = buildStations({ phase: 'auditing', costByPhase: { revising: 0.01 } })
    const rows = deriveConsoleStationRows(st, 'auditing', true, { revising: 0.01 })
    expect(rows.find((r) => r.id === 'write')!.label).toBe('修订')
    expect(rows.find((r) => r.id === 'write')!.role).toBe('WRITER')
  })

  it('sums per-station cost and em-dashes the unknown', () => {
    const st = buildStations({ phase: 'writing', costByPhase: { planning: 0.0021 } })
    const rows = deriveConsoleStationRows(st, 'writing', true, { planning: 0.0021 })
    expect(rows.find((r) => r.id === 'plan')!.cost).toBe('$0.0021')
    expect(rows.find((r) => r.id === 'audit')!.cost).toBe('—')
  })

  it('on a completed run (active=false) counts the current station as done', () => {
    const st = buildStations({ phase: 'completed' })
    const rows = deriveConsoleStationRows(st, 'completed', false)
    expect(rows.every((r) => r.state === 'done')).toBe(true)
  })
})
