// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { ArchitectCodexEntriesSchema } from '@muses/writing-contracts'
import { deriveSecretFinalizationTasks } from './secret-finalization.js'

const characterData = {
  role: 'protagonist' as const,
  knownInfo: [],
  unknownInfo: [],
}

function secretData(overrides: Record<string, unknown>) {
  return {
    text: '真相',
    secretKind: 'culprit',
    status: 'hidden',
    clues: [],
    authorApproved: false,
    ...overrides,
  }
}

function parse(entries: unknown[]) {
  return ArchitectCodexEntriesSchema.parse(entries)
}

describe('deriveSecretFinalizationTasks', () => {
  it('flags missing schedule and not approved independently', () => {
    const entries = parse([
      { id: 's1', name: '两者都缺', kind: 'secret', data: secretData({}) },
      {
        id: 's2',
        name: '只缺确认',
        kind: 'secret',
        data: secretData({ revealSchedule: '卷二' }),
      },
    ])
    const tasks = deriveSecretFinalizationTasks(entries)
    expect(tasks).toHaveLength(2)
    expect(tasks[0]).toEqual({
      entryId: 's1',
      entryName: '两者都缺',
      reasons: ['missing_schedule', 'not_approved'],
    })
    expect(tasks[1]!.reasons).toEqual(['not_approved'])
  })

  it('defensively flags approved-but-blank-schedule data that bypasses the schema', () => {
    // contracts schema 已 fail-closed（approved 必须配非空 schedule），
    // 此路径仅防御 raw-cast/历史数据。
    const entries = parse([
      {
        id: 's3',
        name: '确认且有 schedule',
        kind: 'secret',
        data: secretData({ authorApproved: true, revealSchedule: '卷二' }),
      },
    ])
    const tampered = entries.map((e) =>
      e.kind === 'secret'
        ? { ...e, data: { ...e.data, revealSchedule: '  ' } }
        : e,
    )
    const tasks = deriveSecretFinalizationTasks(tampered)
    expect(tasks).toEqual([
      { entryId: 's3', entryName: '确认且有 schedule', reasons: ['missing_schedule'] },
    ])
  })

  it('produces no task for approved secrets with schedule or non-secret entries', () => {
    const entries = parse([
      {
        id: 's1',
        name: '已完备',
        kind: 'secret',
        data: secretData({ authorApproved: true, revealSchedule: '卷三' }),
      },
      { id: 'c1', name: '角色', kind: 'character', data: characterData },
    ])
    expect(deriveSecretFinalizationTasks(entries)).toEqual([])
  })
})
